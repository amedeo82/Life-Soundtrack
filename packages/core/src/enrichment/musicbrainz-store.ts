/**
 * La persistenza del lookup MusicBrainz — `28-MUSICBRAINZ-LOOKUP.md` v1.0 🟢
 * (Story 4.2, D-MB.9, §9).
 *
 * Regole non negoziabili:
 *
 * - **read-merge-write**: `putTracks()` è un `bulkPut` e scrive **l'intera
 *   riga**; una scrittura con un oggetto parziale perderebbe `platformIds`,
 *   `listenCount`, `firstSeenAt`/`lastSeenAt`. Si legge, si fondono, si
 *   scrive;
 * - **mai sovrascrivere**: un campo già valorizzato non viene cambiato
 *   (l'ISRC nativo di ListenBrainz vale più di quello del lookup);
 * - **i generi si uniscono**: l'adapter può averli già messi (`28§8.3`);
 * - **il conflitto non si scrive**: se un'altra track ha già quel recording
 *   MBID, il MBID **non** viene scritto e il conflitto va nel log (D-MB.14).
 */

import { sha1Hex } from '../adapters/crypto';
import type { LifeSoundtrackDB } from '../db/db';
import {
  getAlbum,
  getArtist,
  getTrack,
  listTracksByMbid,
  putAlbums,
  putArtists,
  putTracks,
} from '../db/repositories';
import type { Album, Artist, Track } from '../schema';
import { normalizeForComparison } from './musicbrainz';

/**
 * La fingerprint a senso unico di un brano (`28§10.2`).
 *
 * Non è la query: è l'hash dei nomi **normalizzati**, che non contiene né
 * il titolo né l'artista in chiaro (`09§4`). Sopravvive a un `rekey()`
 * (che cambia `canonicalKey` e `id`).
 *
 * @param trackName - il nome del brano.
 * @param artistName - il nome dell'artista.
 * @returns i primi 16 caratteri esadecimali dello SHA-1.
 */
export async function musicBrainzFingerprint(
  trackName: string,
  artistName: string,
): Promise<string> {
  const material = `${normalizeForComparison(trackName)}|${normalizeForComparison(
    artistName,
  )}`;
  const digest = await sha1Hex(material);
  return digest.slice(0, 16);
}

/**
 * Unisce i generi del lookup con quelli già presenti (`28§8.3`).
 *
 * I generi già presenti vengono **prima** e nel loro ordine; i nuovi
 * seguono in ordine alfabetico. Il risultato è deterministico e senza
 * duplicati (confronto case-insensitive).
 *
 * @param existing - i generi già presenti.
 * @param incoming - i generi del lookup.
 * @returns i generi uniti.
 */
export function mergeMusicBrainzGenres(
  existing: readonly string[],
  incoming: readonly string[],
): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const genre of existing) {
    const trimmed = genre.trim();
    const key = trimmed.toLowerCase();
    if (trimmed.length === 0 || seen.has(key)) continue;
    seen.add(key);
    merged.push(trimmed);
  }
  const additions = [...incoming]
    .map((genre) => genre.trim())
    .filter((genre) => genre.length > 0)
    .filter((genre) => !seen.has(genre.toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
  for (const genre of additions) {
    const key = genre.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(genre);
  }
  return merged;
}

/** Il bersaglio della persistenza: il brano e i suoi vicini. */
export interface MusicBrainzPersistTarget {
  /** Il brano da arricchire. */
  readonly track: Track;
  /** L'artista del brano (per l'ID artista). */
  readonly artist: Artist | null;
  /** L'album del brano (per il release). */
  readonly album: Album | null;
}

/** L'esito della persistenza. */
export interface MusicBrainzPersistResult {
  /** Il brano è stato scritto. */
  readonly trackUpdated: boolean;
  /** L'artista è stato scritto. */
  readonly artistUpdated: boolean;
  /** L'album è stato scritto. */
  readonly albumUpdated: boolean;
  /** Il conflitto: un'altra track ha già quel recording MBID (D-MB.14). */
  readonly conflict: boolean;
  /** L'MBID del recording in conflitto (null se nessun conflitto). */
  readonly conflictMbid: string | null;
}

/**
 * Persiste il risultato di un lookup (read-merge-write).
 *
 * @param db - il database Dexie.
 * @param target - il brano e i suoi vicini.
 * @param match - il risultato del lookup.
 * @returns l'esito della persistenza.
 */
export async function persistMusicBrainzMatch(
  db: LifeSoundtrackDB,
  target: MusicBrainzPersistTarget,
  match: {
    readonly recordingMbid: string;
    readonly artistMbid: string | null;
    readonly isrc: string | null;
    readonly genres: readonly string[];
    readonly release: {
      readonly releaseMbid: string;
      readonly title: string;
      readonly date: string | null;
      readonly status: string | null;
    } | null;
  },
): Promise<MusicBrainzPersistResult> {
  const conflictTracks = await listTracksByMbid(db, match.recordingMbid);
  const conflicting = conflictTracks.find(
    (candidate) => candidate.canonicalKey !== target.track.canonicalKey,
  );
  if (conflicting) {
    return {
      trackUpdated: false,
      artistUpdated: false,
      albumUpdated: false,
      conflict: true,
      conflictMbid: match.recordingMbid,
    };
  }

  // --- Track ---
  const currentTrack = (await getTrack(db, target.track.canonicalKey)) ?? target.track;
  const nextGenres = mergeMusicBrainzGenres(currentTrack.genres ?? [], match.genres);
  const nextTrack: Track = {
    ...currentTrack,
    mbid: currentTrack.mbid ?? match.recordingMbid,
    isrc: currentTrack.isrc ?? match.isrc,
    genres: nextGenres,
  };
  const trackUpdated =
    nextTrack.mbid !== currentTrack.mbid ||
    nextTrack.isrc !== currentTrack.isrc ||
    nextTrack.genres.length !== (currentTrack.genres?.length ?? 0);

  // --- Artist ---
  let artistUpdated = false;
  if (target.artist && match.artistMbid && !target.artist.mbid) {
    const currentArtist =
      (await getArtist(db, target.artist.id)) ?? target.artist;
    await putArtists(db, [{ ...currentArtist, mbid: match.artistMbid }]);
    artistUpdated = true;
  }

  // --- Album ---
  let albumUpdated = false;
  if (target.album && match.release && !target.album.mbid) {
    const currentAlbum = (await getAlbum(db, target.album.id)) ?? target.album;
    // Difesa in profondità: il release deve **corrispondere per titolo**
    // all'album locale (`28§7.2`). Il provider ha già scelto il release
    // confrontando il nome dell'album, ma è qui che il dato viene scritto:
    // meglio nessun dato che un dato inventato.
    const titleMatches =
      normalizeForComparison(match.release.title) ===
      normalizeForComparison(currentAlbum.name);
    if (titleMatches) {
      await putAlbums(db, [
        {
          ...currentAlbum,
          mbid: match.release.releaseMbid,
          releaseDate: currentAlbum.releaseDate ?? match.release.date,
        },
      ]);
      albumUpdated = true;
    }
  }

  if (trackUpdated) {
    await putTracks(db, [nextTrack]);
  }

  return {
    trackUpdated,
    artistUpdated,
    albumUpdated,
    conflict: false,
    conflictMbid: null,
  };
}
