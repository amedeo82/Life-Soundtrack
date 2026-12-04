/**
 * Il job del lookup MusicBrainz — `28-MUSICBRAINZ-LOOKUP.md` v1.0 🟢 §13
 * (Story 4.2, D-MB.13).
 *
 * Il job è **un ramo a sé** della pipeline di arricchimento: ha i tre
 * trigger della coda (`on-import`, `on-demand`, `scheduled`), concurrency 1,
 * budget 5 min/giorno e **non blocca mai l'import** (`05§6.1`, D-AF.7).
 *
 * Va eseguito **prima** della cascata audio: il ramo AcousticBrainz ha
 * bisogno di un recording MBID e senza l'MBID non parte mai (`21§7.1`).
 *
 * Con il toggle spento il job non fa **zero uscite, zero scritture e zero
 * letture della cache** (`21§10.4`, `28§11.2`): il controllo è il primo
 * accesso, prima del cursore.
 */

import type { LifeSoundtrackDB } from '../db/db';
import { getAlbum, getArtist } from '../db/repositories';
import {
  isMusicBrainzCursorFresh,
  loadMusicBrainzCursor,
  saveMusicBrainzCursor,
  upsertMusicBrainzCursorEntry,
  type MusicBrainzCursor,
} from '../db/settings';
import type { Track } from '../schema';
import { DEFAULT_DAILY_BUDGET_MS } from './queue';
import type {
  Clock,
  EnrichmentPolicy,
  EnrichmentTrigger,
  Logger,
  MusicBrainzLookupProvider,
} from './types';
import { musicBrainzFingerprint, persistMusicBrainzMatch } from './musicbrainz-store';

/** Perché il job si è fermato. */
export type MusicBrainzJobStopReason = 'finished' | 'budget' | 'toggle-off' | 'empty';

/** L'esito di un giro di job. */
export interface MusicBrainzJobReport {
  /** Il trigger che ha lanciato il giro. */
  readonly trigger: EnrichmentTrigger;
  /** Perché il job si è fermato. */
  readonly stopped: MusicBrainzJobStopReason;
  /** I brani considerati. */
  readonly scanned: number;
  /** I brani arricchiti. */
  readonly matched: number;
  /** I brani senza match (scritti nel cursore). */
  readonly noMatch: number;
  /** I brani saltati (già arricchiti, o cursore fresco). */
  readonly skipped: number;
  /** Gli errori (non scrivono il cursore). */
  readonly errors: number;
  /** I conflitti di MBID (D-MB.14). */
  readonly conflicts: number;
}

/** Le dipendenze del job. */
export interface MusicBrainzJobDeps {
  /** Il database Dexie. */
  readonly db: LifeSoundtrackDB;
  /** Il provider di lookup. */
  readonly provider: MusicBrainzLookupProvider;
  /** La policy di arricchimento: `isEnabled()` è il toggle (`21§10.4`). */
  readonly policy: EnrichmentPolicy;
  /** L'orologio iniettato. */
  readonly clock: Clock;
  /** Il logger (codici, mai PII). */
  readonly logger?: Logger;
  /** Il budget giornaliero in ms (default 5 minuti, `05§6.1`). */
  readonly budgetMs?: number;
  /** I brani da considerare (default: tutti quelli del catalogo). */
  readonly tracks?: readonly Track[];
}

/**
 * Esegue un giro del job di lookup.
 *
 * @param deps - le dipendenze.
 * @param trigger - il trigger che lancia il giro.
 * @returns l'esito del giro.
 */
export async function runMusicBrainzJob(
  deps: MusicBrainzJobDeps,
  trigger: EnrichmentTrigger,
): Promise<MusicBrainzJobReport> {
  const report: {
    scanned: number;
    matched: number;
    noMatch: number;
    skipped: number;
    errors: number;
    conflicts: number;
  } = { scanned: 0, matched: 0, noMatch: 0, skipped: 0, errors: 0, conflicts: 0 };

  // 0. Toggle spento ⇒ zero uscite, zero scritture, zero letture della cache
  const enabled = await deps.policy.isEnabled();
  if (!enabled) {
    return {
      trigger,
      stopped: 'toggle-off',
      scanned: 0,
      matched: 0,
      noMatch: 0,
      skipped: 0,
      errors: 0,
      conflicts: 0,
    };
  }

  const tracks = deps.tracks ?? (await deps.db.tracks.toArray());
  if (tracks.length === 0) {
    return { trigger, stopped: 'empty', ...report };
  }

  const budgetMs = deps.budgetMs ?? DEFAULT_DAILY_BUDGET_MS;
  const startedAt = deps.clock.now();
  let cursor: MusicBrainzCursor = await loadMusicBrainzCursor(deps.db);
  let cursorChanged = false;

  for (const track of tracks) {
    if (deps.clock.now() - startedAt >= budgetMs) {
      deps.logger?.info('MusicBrainz: budget giornaliero esaurito');
      await saveMusicBrainzCursor(deps.db, cursor);
      return { trigger, stopped: 'budget', ...report };
    }

    // Il risultato positivo vive già nei campi: nessuna richiesta (28§10.1)
    if (track.mbid) {
      report.skipped += 1;
      continue;
    }

    const artist = track.artistId ? await getArtist(deps.db, track.artistId) : undefined;
    const album = track.albumId ? await getAlbum(deps.db, track.albumId) : undefined;
    const artistName = artist?.name ?? '';
    if (artistName.length === 0) {
      report.skipped += 1;
      continue;
    }

    const fingerprint = await musicBrainzFingerprint(track.name, artistName);
    if (isMusicBrainzCursorFresh(cursor, fingerprint, deps.clock.now())) {
      report.skipped += 1;
      continue;
    }

    report.scanned += 1;
    const result = await deps.provider.lookup({
      trackName: track.name,
      artistName,
      durationMs: track.durationMs && track.durationMs > 0 ? track.durationMs : null,
      albumName: album?.name ?? null,
    });

    if (result.status === 'error') {
      // Gli errori **non** scrivono il cursore: un errore di rete non è un
      // verdetto (28§10.3, E-MB.6/E-MB.7/E-MB.8/E-MB.9)
      report.errors += 1;
      deps.logger?.warn('MusicBrainz: errore di lookup', { code: result.code });
      continue;
    }

    if (result.status === 'no-match') {
      cursor = upsertMusicBrainzCursorEntry(
        cursor,
        fingerprint,
        result.reason,
        deps.clock.now(),
      );
      cursorChanged = true;
      report.noMatch += 1;
      continue;
    }

    const persisted = await persistMusicBrainzMatch(deps.db, {
      track,
      artist: artist ?? null,
      album: album ?? null,
    }, result.match);
    if (persisted.conflict) {
      report.conflicts += 1;
      deps.logger?.warn('MusicBrainz: conflitto di MBID, nessuna scrittura', {
        mbid: persisted.conflictMbid,
      });
      continue;
    }
    if (persisted.trackUpdated) report.matched += 1;
  }

  if (cursorChanged) {
    await saveMusicBrainzCursor(deps.db, cursor);
  }

  return { trigger, stopped: 'finished', ...report };
}
