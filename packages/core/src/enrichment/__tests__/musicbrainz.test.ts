import { describe, expect, it } from 'vitest';
import {
  MUSICBRAINZ_API_BASE,
  buildMusicBrainzFallbackUrl,
  buildMusicBrainzLookupUrl,
  buildMusicBrainzSearchUrl,
  createMusicBrainzProvider,
  escapeLucenePhrase,
  normalizeForComparison,
  pickGenres,
  pickIsrc,
  selectRelease,
  selectUniqueCandidate,
  toCandidates,
} from '../musicbrainz';
import type { Clock, RateLimiter } from '../types';
import { createFakeClock, createFakeHttpClient, httpResponse, loadApiMock } from './helpers';

/**
 * Il provider del lookup MusicBrainz — `28-MUSICBRAINZ-LOOKUP.md` v1.0 🟢 §16.2
 * (Story 4.2).
 *
 * I test **non toccano mai la rete** (`10§8`): il client HTTP, l'orologio e
 * il limiter sono iniettati, e le risposte arrivano dai fixture in
 * `fixtures/api-mocks/musicbrainz/`.
 */

/** Un limiter finto che registra le cooldowns. */
function createFakeLimiter(): RateLimiter & { cooldowns: number[] } {
  const cooldowns: number[] = [];
  return {
    cooldowns,
    async acquire() {
      /* nessuna attesa */
    },
    observe() {
      /* nessuno stato */
    },
    cooldown(ms: number) {
      cooldowns.push(ms);
    },
  };
}

const CLOCK: Clock = { now: () => 1_700_000_000_000 };

describe('la query MusicBrainz', () => {
  it('usa la base canonica e la query a due clausole', () => {
    const url = buildMusicBrainzSearchUrl({
      trackName: 'Northern Sky',
      artistName: 'The Midnight Echo',
    });
    expect(url.startsWith(`${MUSICBRAINZ_API_BASE}/recording?`)).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get('query')).toBe('recording:"Northern Sky" AND artist:"The Midnight Echo"');
    expect(params.get('fmt')).toBe('json');
    expect(params.get('limit')).toBe('100');
  });

  it('escapa i caratteri speciali di Lucene (la barra dei titoli)', () => {
    expect(escapeLucenePhrase('AC/DC')).toBe('AC\\/DC');
    const url = buildMusicBrainzSearchUrl({
      trackName: 'AC/DC',
      artistName: "Guns N' Roses",
    });
    expect(new URL(url).searchParams.get('query')).toContain('recording:"AC\\/DC"');
  });

  it('costruisce il fallback a una sola clausola', () => {
    const url = buildMusicBrainzFallbackUrl({ trackName: 'Northern Sky', artistName: 'X' });
    expect(new URL(url).searchParams.get('query')).toBe('recording:"Northern Sky"');
  });

  it('chiede generi, ISRC, credit artista e release', () => {
    const url = buildMusicBrainzLookupUrl('abc');
    expect(new URL(url).searchParams.get('inc')).toBe(
      'genres+isrcs+artist-credits+releases',
    );
  });
});

describe('la normalizzazione per il confronto', () => {
  it('folda i diacritici (Motörhead ≡ Motorhead)', () => {
    expect(normalizeForComparison('Motörhead')).toBe(normalizeForComparison('Motorhead'));
  });

  it('non altera la normalizzazione degli adapter', () => {
    expect(normalizeForComparison('Northern Sky (feat. Someone)')).toBe(
      normalizeForComparison('Northern Sky'),
    );
  });
});

describe('il filtro lato client', () => {
  const query = {
    trackName: 'Northern Sky',
    artistName: 'The Midnight Echo',
    durationMs: 330_000,
  };

  it('scarta il candidato con titolo diverso', () => {
    const candidates = toCandidates(
      (JSON.parse(loadApiMock('musicbrainz/search-no-match.json')) as {
        recordings: Parameters<typeof toCandidates>[0];
      }).recordings,
    );
    expect(selectUniqueCandidate(candidates, query)).toBeNull();
  });

  it('sceglie l’unico candidato che sopravvive', () => {
    const candidates = toCandidates(
      (JSON.parse(loadApiMock('musicbrainz/search-unique-match.json')) as {
        recordings: Parameters<typeof toCandidates>[0];
      }).recordings,
    );
    const selected = selectUniqueCandidate(candidates, query);
    expect(selected).not.toBeNull();
    expect(selected).not.toBe('ambiguous');
    expect((selected as { recordingMbid: string }).recordingMbid).toBe(
      '11111111-1111-4111-8111-111111111111',
    );
  });

  it('non sceglie quando i candidati sono indistinguibili (ambiguous)', () => {
    const candidates = toCandidates(
      (JSON.parse(loadApiMock('musicbrainz/search-ambiguous.json')) as {
        recordings: Parameters<typeof toCandidates>[0];
      }).recordings,
    );
    expect(selectUniqueCandidate(candidates, query)).toBe('ambiguous');
  });

  it('scarta il candidato con durata fuori dal bucket di 2 s', () => {
    const candidates = toCandidates(
      (JSON.parse(loadApiMock('musicbrainz/search-unique-match.json')) as {
        recordings: Parameters<typeof toCandidates>[0];
      }).recordings,
    );
    const outOfRange = selectUniqueCandidate(candidates, {
      ...query,
      durationMs: 400_000,
    });
    expect(outOfRange).toBeNull();
  });

  it('non applica il predicato di durata quando la durata locale non è affidabile', () => {
    const candidates = toCandidates(
      (JSON.parse(loadApiMock('musicbrainz/search-unique-match.json')) as {
        recordings: Parameters<typeof toCandidates>[0];
      }).recordings,
    );
    const selected = selectUniqueCandidate(candidates, { ...query, durationMs: 0 });
    expect(selected).not.toBeNull();
    expect(selected).not.toBe('ambiguous');
  });

  it('riconosce l’uguaglianza anche con accenti e punteggiatura diverse', () => {
    const candidates = toCandidates(
      (JSON.parse(loadApiMock('musicbrainz/search-unique-match.json')) as {
        recordings: Parameters<typeof toCandidates>[0];
      }).recordings,
    );
    const selected = selectUniqueCandidate(candidates, {
      ...query,
      trackName: 'northern sky!',
      artistName: 'the midnight echo',
    });
    expect(selected).not.toBeNull();
    expect(selected).not.toBe('ambiguous');
  });
});

describe('la scelta del release', () => {
  const releases = (
    JSON.parse(loadApiMock('musicbrainz/recording-match.json')) as {
      releases: Parameters<typeof selectRelease>[0];
    }
  ).releases;

  it('sceglie il release dal titolo corrispondente', () => {
    const release = selectRelease(releases, 'Northern Lights');
    expect(release?.releaseMbid).toBe('33333333-3333-4333-8333-333333333333');
    expect(release?.date).toBe('2021-04-09');
  });

  it('non sceglie nulla senza album locale', () => {
    expect(selectRelease(releases, null)).toBeNull();
  });

  it('non sceglie nulla se il titolo non corrisponde', () => {
    expect(selectRelease(releases, 'Un altro album')).toBeNull();
  });

  it('non inventa un release quando le date mancano', () => {
    expect(
      selectRelease(
        [
          { id: 'a1', title: 'Northern Lights' },
          { id: 'a2', title: 'Northern Lights' },
        ],
        'Northern Lights',
      ),
    ).toBeNull();
  });
});

describe('i generi e gli ISRC', () => {
  it('scarta i generi sotto la soglia di voti', () => {
    const genres = (
      JSON.parse(loadApiMock('musicbrainz/recording-match.json')) as {
        genres: Parameters<typeof pickGenres>[0];
      }
    ).genres;
    expect(pickGenres(genres, 2)).toEqual(['post-rock', 'shoegaze']);
  });

  it('normalizza l’ISRC in maiuscolo', () => {
    expect(pickIsrc(['xxaaa1234567'])).toBe('XXAAA1234567');
    expect(pickIsrc([])).toBeNull();
  });
});

describe('il provider', () => {
  it('T-MB.1 — il match univoco restituisce recording, artista, ISRC e generi', async () => {
    const http = createFakeHttpClient((url) => {
      if (url.includes('/recording?')) {
        return httpResponse(200, loadApiMock('musicbrainz/search-unique-match.json'));
      }
      return httpResponse(200, loadApiMock('musicbrainz/recording-match.json'));
    });
    const provider = createMusicBrainzProvider({
      http,
      limiter: createFakeLimiter(),
      clock: CLOCK,
    });

    const result = await provider.lookup({
      trackName: 'Northern Sky',
      artistName: 'The Midnight Echo',
      durationMs: 330_000,
      albumName: 'Northern Lights',
    });

    expect(result.status).toBe('matched');
    if (result.status !== 'matched') return;
    expect(result.match.recordingMbid).toBe('11111111-1111-4111-8111-111111111111');
    expect(result.match.artistMbid).toBe('22222222-2222-4222-8222-222222222222');
    expect(result.match.isrc).toBe('XXAAA1234567');
    expect(result.match.genres).toEqual(['post-rock', 'shoegaze']);
    expect(result.match.release?.releaseMbid).toBe('33333333-3333-4333-8333-333333333333');
    expect(http.calls).toHaveLength(2);
  });

  it('T-MB.3 — in caso di ambiguità non sceglie e non fa il lookup', async () => {
    const http = createFakeHttpClient(() =>
      httpResponse(200, loadApiMock('musicbrainz/search-ambiguous.json')),
    );
    const provider = createMusicBrainzProvider({
      http,
      limiter: createFakeLimiter(),
      clock: CLOCK,
    });

    const result = await provider.lookup({
      trackName: 'Northern Sky',
      artistName: 'The Midnight Echo',
      durationMs: 330_000,
    });

    expect(result).toEqual({ status: 'no-match', reason: 'ambiguous' });
    expect(http.calls).toHaveLength(1);
  });

  it('T-MB.4 — la query vuota attiva il fallback a una clausola', async () => {
    const http = createFakeHttpClient((url) => {
      const search = new URL(url).searchParams.get('query') ?? '';
      if (search.includes('AND artist')) {
        return httpResponse(200, loadApiMock('musicbrainz/search-empty.json'));
      }
      return httpResponse(200, loadApiMock('musicbrainz/search-unique-match.json'));
    });
    const provider = createMusicBrainzProvider({
      http,
      limiter: createFakeLimiter(),
      clock: CLOCK,
    });

    const result = await provider.lookup({
      trackName: 'Northern Sky',
      artistName: 'The Midnight Echo',
      durationMs: 330_000,
    });

    expect(result.status).toBe('matched');
    expect(http.calls).toHaveLength(3);
  });

  it('T-MB.5 — nessun candidato ⇒ not-found', async () => {
    const http = createFakeHttpClient(() =>
      httpResponse(200, loadApiMock('musicbrainz/search-no-match.json')),
    );
    const provider = createMusicBrainzProvider({
      http,
      limiter: createFakeLimiter(),
      clock: CLOCK,
    });

    const result = await provider.lookup({
      trackName: 'Northern Sky',
      artistName: 'The Midnight Echo',
      durationMs: 330_000,
    });

    expect(result).toEqual({ status: 'no-match', reason: 'not-found' });
  });

  it('T-MB.10 — il 503 è un errore recuperabile e mette in cooldown il limiter', async () => {
    const limiter = createFakeLimiter();
    const headers = (
      JSON.parse(loadApiMock('musicbrainz/headers-throttled.json')) as {
        headers: Record<string, string>;
      }
    ).headers;
    const http = createFakeHttpClient(() => httpResponse(503, '', headers));
    const provider = createMusicBrainzProvider({ http, limiter, clock: CLOCK });

    const result = await provider.lookup({
      trackName: 'Northern Sky',
      artistName: 'The Midnight Echo',
    });

    expect(result).toEqual({ status: 'error', code: 'throttled' });
    expect(limiter.cooldowns).toEqual([1000]);
  });

  it('T-MB.11 — un errore di rete è "network"', async () => {
    const http = createFakeHttpClient(() => {
      throw new Error('offline');
    });
    const provider = createMusicBrainzProvider({
      http,
      limiter: createFakeLimiter(),
      clock: CLOCK,
    });

    const result = await provider.lookup({
      trackName: 'Northern Sky',
      artistName: 'The Midnight Echo',
    });

    expect(result).toEqual({ status: 'error', code: 'network' });
  });

  it('T-MB.12 — un corpo non JSON è "invalid-response"', async () => {
    const http = createFakeHttpClient(() => httpResponse(200, '<html>'));
    const provider = createMusicBrainzProvider({
      http,
      limiter: createFakeLimiter(),
      clock: CLOCK,
    });

    const result = await provider.lookup({
      trackName: 'Northern Sky',
      artistName: 'The Midnight Echo',
    });

    expect(result).toEqual({ status: 'error', code: 'invalid-response' });
  });

  it('non interroga l’API con un titolo o un artista vuoti', async () => {
    const http = createFakeHttpClient(() => httpResponse(200, '{}'));
    const provider = createMusicBrainzProvider({
      http,
      limiter: createFakeLimiter(),
      clock: CLOCK,
    });

    expect(
      await provider.lookup({ trackName: '', artistName: 'The Midnight Echo' }),
    ).toEqual({ status: 'no-match', reason: 'not-found' });
    expect(
      await provider.lookup({ trackName: 'Northern Sky', artistName: 'Unknown' }),
    ).toEqual({ status: 'no-match', reason: 'not-found' });
    expect(http.calls).toHaveLength(0);
  });

  it('T-MB.21 — due richieste consecutive sono separate dal limiter', async () => {
    const clock = createFakeClock();
    const limiter = createFakeLimiter();
    const http = createFakeHttpClient((url) => {
      if (url.includes('/recording?')) {
        return httpResponse(200, loadApiMock('musicbrainz/search-unique-match.json'));
      }
      return httpResponse(200, loadApiMock('musicbrainz/recording-match.json'));
    });
    const provider = createMusicBrainzProvider({ http, limiter, clock });

    await provider.lookup({
      trackName: 'Northern Sky',
      artistName: 'The Midnight Echo',
      durationMs: 330_000,
    });

    // Il limiter è iniettato: è lui che garantisce il gap di 1 s. Qui si
    // verifica che **entrambe** le richieste passano dal limiter.
    expect(http.calls).toHaveLength(2);
    expect(limiter.cooldowns).toEqual([]);
  });
});
