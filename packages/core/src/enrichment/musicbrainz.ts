/**
 * Il lookup MusicBrainz — `28-MUSICBRAINZ-LOOKUP.md` v1.0 🟢 APPROVED
 * (Story 4.2, D-MB.1…D-MB.14).
 *
 * Due richieste per brano (D-MB.2):
 *
 * ```
 * ① GET /ws/2/recording?query=recording:"<titolo>" AND artist:"<artista>"
 * ② GET /ws/2/recording/<mbid>?inc=genres+isrcs+artist-credits+releases
 * ```
 *
 * La ② avviene **solo** dopo un match univoco: un lookup su un brano
 * sbagliato è una richiesta sprecata.
 *
 * Il **filtro decisionale è lato client** (D-MB.4): il punteggio della search
 * non disambigua (misurato il 2026-12-04: `score=100` per tre recording
 * diversi della stessa query). Sopravvivono solo i candidati con titolo
 * normalizzato identico ∧ artista normalizzato identico ∧ durata entro ±2 s
 * ∧ `score ≥ 95`; se ne sopravvive **più di uno** l'esito è `ambiguous` e
 * **non si sceglie** (`28§6.4`): un identificativo errato è permanente, un
 * match mancato è recuperabile.
 */

import { normalizeName } from '../adapters/dedup';
import type {
  Clock,
  HttpClient,
  Logger,
  MusicBrainzCandidate,
  MusicBrainzLookupProvider,
  MusicBrainzLookupResult,
  MusicBrainzMatch,
  MusicBrainzQuery,
  MusicBrainzReleaseMatch,
  RateLimiter,
} from './types';
import { parseRetryAfterMs } from './rateLimiter';

/** La base dell'API MusicBrainz (D-MB.1: il dominio nudo, non un sottodom). */
export const MUSICBRAINZ_API_BASE = 'https://musicbrainz.org/ws/2';

/** Il limite di risultati per pagina della search (il massimo dell'API). */
export const MUSICBRAINZ_SEARCH_LIMIT = 100;

/** La soglia di punteggio sotto la quale il candidato è scartato (D-MB.4). */
export const MUSICBRAINZ_MIN_SCORE = 95;

/** La tolleranza sulla durata, in ms (il bucket di 2 s di DEDUP-3, `02§5`). */
export const MUSICBRAINZ_DURATION_TOLERANCE_MS = 2000;

/** Il minimo di voti per considerare un genere (D-MB.7). */
export const MUSICBRAINZ_DEFAULT_MIN_GENRE_VOTES = 2;

/**
 * I caratteri speciali di Lucene, da escapare dentro una frase quotata.
 *
 * La barra è il caso reale (i titoli contengono «AC/DC»): misurato il
 * 2026-12-04, la query `"AC/DC"` funziona (7592 risultati) e la forma
 * non quotata dà risultati diversi.
 */
const LUCENE_SPECIALS = /([\\"/+\-!(){}[\]^~*?:])/g;

/**
 * Escapa una frase per la query Lucene.
 *
 * @param value - il testo da quotare.
 * @returns il testo con i caratteri speciali preceduti da `\`.
 */
export function escapeLucenePhrase(value: string): string {
  return value.replace(LUCENE_SPECIALS, '\\$1');
}

/**
 * Normalizza un nome per il **confronto** (non per la persistenza).
 *
 * Usa `normalizeName()` degli adapter — la stessa normalizzazione che
 * produce il `canonicalKey` (DEDUP-3, `02§5`) — e aggiunge il **folding dei
 * diacritici** (D-MB.5): `Motörhead` ≡ `Motorhead`. Il folding serve al
 * confronto: nei campi si scrive la forma originale.
 *
 * `normalizeName()` **non** folda i diacritici e non va modificata: il
 * `canonicalKey` ne dipende e cambiarne il comportamento cambierebbe le
 * chiavi già scritte nel catalogo.
 *
 * @param value - il testo da normalizzare.
 * @returns il testo normalizzato e senza diacritici.
 */
export function normalizeForComparison(value: string): string {
  return normalizeName(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Costruisce l'URL della search a due clausole.
 *
 * @param query - il brano da cercare.
 * @param apiBase - la base dell'API.
 * @returns l'URL completo della ricerca.
 */
export function buildMusicBrainzSearchUrl(
  query: MusicBrainzQuery,
  apiBase: string = MUSICBRAINZ_API_BASE,
): string {
  const title = escapeLucenePhrase(query.trackName.trim());
  const artist = escapeLucenePhrase(query.artistName.trim());
  const search = `recording:"${title}" AND artist:"${artist}"`;
  const params = new URLSearchParams({
    query: search,
    fmt: 'json',
    limit: String(MUSICBRAINZ_SEARCH_LIMIT),
    offset: '0',
  });
  return `${apiBase}/recording?${params.toString()}`;
}

/**
 * Costruisce l'URL della search **di fallback**, a una sola clausola.
 *
 * Serve quando la query a due clausole dà zero risultati: la clausola
 * `artist` è una stringa esatta sull'artista accreditato e un accento, una
 * `&` o un artista joinato la fanno fallire (D-MB.3, misurato il 2026-12-04:
 * `recording:"Sleepwalking" AND artist:"Motörhead"` → 0 risultati, mentre
 * `recording:"Sleepwalking"` → 1087).
 *
 * @param query - il brano da cercare.
 * @param apiBase - la base dell'API.
 * @returns l'URL completo della ricerca di fallback.
 */
export function buildMusicBrainzFallbackUrl(
  query: MusicBrainzQuery,
  apiBase: string = MUSICBRAINZ_API_BASE,
): string {
  const title = escapeLucenePhrase(query.trackName.trim());
  const params = new URLSearchParams({
    query: `recording:"${title}"`,
    fmt: 'json',
    limit: String(MUSICBRAINZ_SEARCH_LIMIT),
    offset: '0',
  });
  return `${apiBase}/recording?${params.toString()}`;
}

/**
 * Costruisce l'URL del lookup di un recording.
 *
 * @param recordingMbid - l'MBID del recording.
 * @param apiBase - la base dell'API.
 * @returns l'URL completo del lookup.
 */
export function buildMusicBrainzLookupUrl(
  recordingMbid: string,
  apiBase: string = MUSICBRAINZ_API_BASE,
): string {
  const params = new URLSearchParams({
    inc: 'genres+isrcs+artist-credits+releases',
    fmt: 'json',
  });
  return `${apiBase}/recording/${recordingMbid}?${params.toString()}`;
}

/** Un recording nella risposta della search. */
interface SearchRecording {
  readonly id?: string;
  readonly title?: string;
  readonly score?: number;
  readonly length?: number;
  readonly 'artist-credit'?: ReadonlyArray<{
    readonly name?: string;
    readonly artist?: { readonly id?: string; readonly name?: string };
  }>;
}

/** La risposta della search. */
interface SearchResponse {
  readonly count?: number;
  readonly recordings?: readonly SearchRecording[];
}

/** Un release nella risposta del lookup. */
interface LookupRelease {
  readonly id?: string;
  readonly title?: string;
  readonly date?: string | null;
  readonly status?: string | null;
}

/** La risposta del lookup di un recording. */
interface LookupResponse {
  readonly id?: string;
  readonly title?: string;
  readonly length?: number;
  readonly isrcs?: readonly string[];
  readonly genres?: ReadonlyArray<{ readonly name?: string; readonly count?: number }>;
  readonly 'artist-credit'?: ReadonlyArray<{
    readonly name?: string;
    readonly artist?: { readonly id?: string; readonly name?: string };
  }>;
  readonly releases?: readonly LookupRelease[];
}

/**
 * Trasforma i recording della search in candidati.
 *
 * @param recordings - i recording della risposta.
 * @returns i candidati utilizzabili.
 */
export function toCandidates(
  recordings: readonly SearchRecording[] | undefined,
): MusicBrainzCandidate[] {
  const candidates: MusicBrainzCandidate[] = [];
  for (const recording of recordings ?? []) {
    if (!recording.id || typeof recording.title !== 'string') continue;
    const artistCredit = recording['artist-credit']?.[0]?.name;
    if (typeof artistCredit !== 'string' || artistCredit.length === 0) continue;
    candidates.push({
      recordingMbid: recording.id,
      title: recording.title,
      artistCredit,
      lengthMs: typeof recording.length === 'number' ? recording.length : null,
      score: typeof recording.score === 'number' ? recording.score : 0,
    });
  }
  return candidates;
}

/**
 * Un candidato soddisfa i quattro predicati di `28§6.2`?
 *
 * @param candidate - il candidato da valutare.
 * @param query - la domanda originale.
 * @returns true se il candidato sopravvive al filtro.
 */
export function isSurvivingCandidate(
  candidate: MusicBrainzCandidate,
  query: MusicBrainzQuery,
): boolean {
  if (candidate.score < MUSICBRAINZ_MIN_SCORE) return false;
  if (
    normalizeForComparison(candidate.title) !== normalizeForComparison(query.trackName)
  ) {
    return false;
  }
  if (
    normalizeForComparison(candidate.artistCredit) !==
    normalizeForComparison(query.artistName)
  ) {
    return false;
  }
  // La durata si confronta solo se **entrambe** sono note e affidabili
  // (`28§6.3`): una durata locale 0 o assente non scarta nulla.
  const localDuration = query.durationMs ?? null;
  const candidateDuration = candidate.lengthMs ?? null;
  if (
    typeof localDuration === 'number' &&
    localDuration > 0 &&
    typeof candidateDuration === 'number' &&
    candidateDuration > 0
  ) {
    if (Math.abs(candidateDuration - localDuration) > MUSICBRAINZ_DURATION_TOLERANCE_MS) {
      return false;
    }
  }
  return true;
}

/**
 * Sceglie il candidato univoco, se c'è.
 *
 * @param candidates - i candidati della search.
 * @param query - la domanda originale.
 * @returns il candidato scelto, `null` se nessuno, `'ambiguous'` se più di uno.
 */
export function selectUniqueCandidate(
  candidates: readonly MusicBrainzCandidate[],
  query: MusicBrainzQuery,
): MusicBrainzCandidate | null | 'ambiguous' {
  const survivors = candidates.filter((candidate) =>
    isSurvivingCandidate(candidate, query),
  );
  if (survivors.length === 0) return null;
  if (survivors.length > 1) return 'ambiguous';
  return survivors[0]!;
}

/**
 * Sceglie il release da associare all'album (D-MB.8, `28§7.2`).
 *
 * I candidati sono i release del **titolo** corrispondente all'album locale;
 * a parità di titolo si preferisce lo stato `Official` e poi la data più
 * antica. Senza corrispondenza — o con date ignote e MBID distinti — il
 * release **non** viene scelto: meglio nessun dato che un dato inventato.
 *
 * @param releases - i release restituiti dal lookup.
 * @param albumName - il nome dell'album locale (può essere `null`).
 * @returns il release scelto, o `null`.
 */
export function selectRelease(
  releases: readonly LookupRelease[] | undefined,
  albumName: string | null | undefined,
): MusicBrainzReleaseMatch | null {
  if (!albumName || albumName.trim().length === 0) return null;
  const normalizedAlbum = normalizeForComparison(albumName);
  const candidates = (releases ?? []).filter(
    (release) =>
      typeof release.id === 'string' &&
      release.id.length > 0 &&
      typeof release.title === 'string' &&
      normalizeForComparison(release.title) === normalizedAlbum,
  );
  if (candidates.length === 0) return null;

  const dated = candidates.filter(
    (release) => typeof release.date === 'string' && release.date.length > 0,
  );
  const pool = dated.length > 0 ? dated : candidates;
  const official = pool.filter((release) => release.status === 'Official');
  const chosen = official.length > 0 ? official : pool;

  const sorted = [...chosen].sort((a, b) => {
    const dateA = typeof a.date === 'string' ? a.date : '9999';
    const dateB = typeof b.date === 'string' ? b.date : '9999';
    if (dateA !== dateB) return dateA < dateB ? -1 : 1;
    return String(a.id).localeCompare(String(b.id));
  });

  const best = sorted[0]!;
  // Più release distinti con lo stesso titolo e date ignote: ambiguo, non si
  // sceglie (il caso misurato: due release "Live Killers", uno senza data).
  if (dated.length === 0) {
    const distinct = new Set(sorted.map((release) => release.id));
    if (distinct.size > 1) return null;
  }
  return {
    releaseMbid: String(best.id),
    title: String(best.title),
    date: typeof best.date === 'string' && best.date.length > 0 ? best.date : null,
    status: typeof best.status === 'string' ? best.status : null,
  };
}

/**
 * Normalizza un genere: minuscolo, spazi compattati (D-MB.7).
 *
 * @param value - il genere come lo restituisce MusicBrainz.
 * @returns il genere normalizzato.
 */
export function normalizeGenreName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Le dipendenze del provider.
 */
export interface MusicBrainzProviderOptions {
  /** Il client HTTP iniettato (il core non chiama `fetch`). */
  readonly http: HttpClient;
  /** Il limiter: 1 req/s (D-MB.12). */
  readonly limiter: RateLimiter;
  /** L'orologio iniettato. */
  readonly clock: Clock;
  /** Il logger (codici, mai PII). */
  readonly logger?: Logger;
  /** La base dell'API (sovrascrivibile per i test). */
  readonly apiBase?: string;
  /** Il minimo di voti per un genere (default 2, D-MB.7). */
  readonly minGenreVotes?: number;
}

/**
 * Crea il provider di lookup MusicBrainz.
 *
 * @param options - le dipendenze.
 * @returns il provider.
 */
export function createMusicBrainzProvider(
  options: MusicBrainzProviderOptions,
): MusicBrainzLookupProvider {
  const apiBase = options.apiBase ?? MUSICBRAINZ_API_BASE;
  const minGenreVotes = options.minGenreVotes ?? MUSICBRAINZ_DEFAULT_MIN_GENRE_VOTES;

  /**
   * Esegue una richiesta e classifica l'esito.
   *
   * @param url - l'URL da chiamare.
   * @param signal - il segnale di abort.
   * @returns la risposta, o il codice d'errore.
   */
  async function request(
    url: string,
    signal?: AbortSignal,
  ): Promise<
    | { readonly ok: true; readonly body: unknown }
    | { readonly ok: false; readonly code: 'throttled' | 'http-error' | 'network' | 'invalid-response' }
  > {
    await options.limiter.acquire();
    let response;
    try {
      response = await options.http.request(url, {
        method: 'GET',
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      options.logger?.warn('MusicBrainz: richiesta fallita', {
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return { ok: false, code: 'network' };
    }
    options.limiter.observe(response.headers);

    if (response.status === 503 || response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers, options.clock.now());
      if (retryAfterMs > 0) options.limiter.cooldown(retryAfterMs);
      options.logger?.warn('MusicBrainz: rate limit raggiunto', {
        status: response.status,
      });
      return { ok: false, code: 'throttled' };
    }
    if (response.status < 200 || response.status >= 300) {
      options.logger?.debug('MusicBrainz: risposta non OK', {
        status: response.status,
      });
      return { ok: false, code: 'http-error' };
    }
    try {
      return { ok: true, body: JSON.parse(response.body) as unknown };
    } catch {
      options.logger?.warn('MusicBrainz: risposta non JSON');
      return { ok: false, code: 'invalid-response' };
    }
  }

  /**
   * La search, con il fallback a una clausola se la prima non dà nulla.
   *
   * @param query - la domanda.
   * @param signal - il segnale di abort.
   * @returns i candidati, o il codice d'errore.
   */
  async function search(
    query: MusicBrainzQuery,
    signal?: AbortSignal,
  ): Promise<
    | { readonly ok: true; readonly candidates: MusicBrainzCandidate[] }
    | { readonly ok: false; readonly code: 'throttled' | 'http-error' | 'network' | 'invalid-response' }
  > {
    const first = await request(
      buildMusicBrainzSearchUrl(query, apiBase),
      signal,
    );
    if (!first.ok) return first;

    let candidates = toCandidates((first.body as SearchResponse).recordings);
    if (candidates.length === 0) {
      const fallback = await request(
        buildMusicBrainzFallbackUrl(query, apiBase),
        signal,
      );
      if (!fallback.ok) return fallback;
      candidates = toCandidates((fallback.body as SearchResponse).recordings);
    }
    return { ok: true, candidates };
  }

  return {
    id: 'musicbrainz',

    async lookup(
      query: MusicBrainzQuery,
      lookupOptions?: { readonly signal?: AbortSignal },
    ): Promise<MusicBrainzLookupResult> {
      const title = query.trackName.trim();
      const artist = query.artistName.trim();
      if (
        title.length === 0 ||
        artist.length === 0 ||
        artist.toLowerCase() === 'unknown'
      ) {
        return { status: 'no-match', reason: 'not-found' };
      }

      const found = await search(query, lookupOptions?.signal);
      if (!found.ok) return { status: 'error', code: found.code };

      const selected = selectUniqueCandidate(found.candidates, query);
      if (selected === 'ambiguous') {
        options.logger?.info('MusicBrainz: candidati ambigui, nessuna scelta');
        return { status: 'no-match', reason: 'ambiguous' };
      }
      if (selected === null) {
        options.logger?.debug('MusicBrainz: nessun match');
        return { status: 'no-match', reason: 'not-found' };
      }

      const detail = await request(
        buildMusicBrainzLookupUrl(selected.recordingMbid, apiBase),
        lookupOptions?.signal,
      );
      if (!detail.ok) return { status: 'error', code: detail.code };

      const payload = detail.body as LookupResponse;
      const match: MusicBrainzMatch = {
        recordingMbid: payload.id ?? selected.recordingMbid,
        artistMbid: payload['artist-credit']?.[0]?.artist?.id ?? null,
        isrc: pickIsrc(payload.isrcs),
        genres: pickGenres(payload.genres, minGenreVotes),
        release: selectRelease(payload.releases, query.albumName),
      };
      return { status: 'matched', match };
    },
  };
}

/**
 * Sceglie l'ISRC del recording, normalizzato in maiuscolo (D-MB.6).
 *
 * @param isrcs - gli ISRC restituiti dal lookup.
 * @returns l'ISRC, o `null`.
 */
export function pickIsrc(isrcs: readonly string[] | undefined): string | null {
  for (const isrc of isrcs ?? []) {
    const trimmed = isrc.trim();
    if (trimmed.length > 0) return trimmed.toUpperCase();
  }
  return null;
}

/**
 * Sceglie i generi del recording sopra la soglia di voti (D-MB.7).
 *
 * @param genres - i generi restituiti dal lookup.
 * @param minVotes - il minimo di voti.
 * @returns i generi normalizzati, senza duplicati.
 */
export function pickGenres(
  genres: ReadonlyArray<{ readonly name?: string; readonly count?: number }> | undefined,
  minVotes: number,
): string[] {
  const picked: string[] = [];
  const seen = new Set<string>();
  for (const genre of genres ?? []) {
    if (typeof genre.name !== 'string') continue;
    if (typeof genre.count === 'number' && genre.count < minVotes) continue;
    const normalized = normalizeGenreName(genre.name);
    if (normalized.length === 0 || seen.has(normalized)) continue;
    seen.add(normalized);
    picked.push(normalized);
  }
  return picked;
}
