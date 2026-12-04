import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LifeSoundtrackDB } from '../../db/db';
import { rekey } from '../../db/rekey';
import {
  loadMusicBrainzCursor,
  upsertMusicBrainzCursorEntry,
  type MusicBrainzCursor,
} from '../../db/settings';
import type { Album, Artist, Track } from '../../schema';
import { runMusicBrainzJob } from '../musicbrainz-job';
import {
  mergeMusicBrainzGenres,
  musicBrainzFingerprint,
  persistMusicBrainzMatch,
} from '../musicbrainz-store';
import type {
  EnrichmentPolicy,
  Logger,
  MusicBrainzLookupProvider,
  MusicBrainzLookupResult,
} from '../types';

/**
 * La persistenza, il cursore e il job del lookup MusicBrainz —
 * `28-MUSICBRAINZ-LOOKUP.md` v1.0 🟢 §16.2 (Story 4.2).
 *
 * I test girano su un **Dexie in memoria** (`fake-indexeddb`): la scrittura
 * è read-merge-write, e una finta non mostrerebbe i campi persi.
 */

let db: LifeSoundtrackDB;
let counter = 0;

beforeEach(() => {
  counter += 1;
  db = new LifeSoundtrackDB(`mb-test-${counter}`);
});

afterEach(async () => {
  await db.delete();
  db.close();
});

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    canonicalKey: 'fuzzy:track-1',
    name: 'Northern Sky',
    artistId: 'artist-1',
    albumId: null,
    durationMs: 330_000,
    isrc: null,
    mbid: null,
    explicit: null,
    genres: [],
    artworkUrl: null,
    platformIds: {},
    firstSeenAt: 0,
    lastSeenAt: 0,
    listenCount: 0,
    ...overrides,
  };
}

function makeArtist(overrides: Partial<Artist> = {}): Artist {
  return {
    id: 'artist-1',
    name: 'The Midnight Echo',
    mbid: null,
    genres: [],
    platformIds: {},
    listenCount: 0,
    ...overrides,
  };
}

function makeAlbum(overrides: Partial<Album> = {}): Album {
  return {
    id: 'album-1',
    name: 'Northern Lights',
    artistId: 'artist-1',
    mbid: null,
    upc: null,
    releaseDate: null,
    artworkUrl: null,
    platformIds: {},
    ...overrides,
  };
}

const MATCH = {
  recordingMbid: '11111111-1111-4111-8111-111111111111',
  artistMbid: '22222222-2222-4222-8222-222222222222',
  isrc: 'XXAAA1234567',
  genres: ['post-rock', 'shoegaze'],
  release: {
    releaseMbid: '33333333-3333-4333-8333-333333333333',
    title: 'Northern Lights',
    date: '2021-04-09',
    status: 'Official',
  },
};

describe('la persistenza', () => {
  it('T-MB.13 — scrive recording MBID, ISRC e generi', async () => {
    const track = makeTrack();
    await db.tracks.put(track);

    const result = await persistMusicBrainzMatch(
      db,
      { track, artist: null, album: null },
      MATCH,
    );

    expect(result.trackUpdated).toBe(true);
    const stored = await db.tracks.get('fuzzy:track-1');
    expect(stored?.mbid).toBe(MATCH.recordingMbid);
    expect(stored?.isrc).toBe('XXAAA1234567');
    expect(stored?.genres).toEqual(['post-rock', 'shoegaze']);
  });

  it('non sovrascrive un MBID già presente', async () => {
    const track = makeTrack({ mbid: '99999999-9999-4999-8999-999999999999' });
    await db.tracks.put(track);

    await persistMusicBrainzMatch(db, { track, artist: null, album: null }, MATCH);

    const stored = await db.tracks.get('fuzzy:track-1');
    expect(stored?.mbid).toBe('99999999-9999-4999-8999-999999999999');
    expect(stored?.isrc).toBe('XXAAA1234567');
  });

  it('T-MB.14 — un conflitto di MBID non scrive e viene segnalato', async () => {
    const other = makeTrack({
      id: 'track-2',
      canonicalKey: 'fuzzy:track-2',
      mbid: MATCH.recordingMbid,
    });
    await db.tracks.put(other);
    const track = makeTrack();
    await db.tracks.put(track);

    const result = await persistMusicBrainzMatch(
      db,
      { track, artist: null, album: null },
      MATCH,
    );

    expect(result.conflict).toBe(true);
    expect(result.conflictMbid).toBe(MATCH.recordingMbid);
    const stored = await db.tracks.get('fuzzy:track-1');
    expect(stored?.mbid).toBeNull();
  });

  it('T-MB.16 — unisce i generi senza sovrascrivere quelli dell’adapter', () => {
    expect(mergeMusicBrainzGenres(['Shoegaze', 'Dream Pop'], ['post-rock', 'shoegaze'])).toEqual([
      'Shoegaze',
      'Dream Pop',
      'post-rock',
    ]);
  });

  it('T-MB.18 — scrive il release MBID e la data sull’album', async () => {
    const artist = makeArtist();
    const album = makeAlbum();
    const track = makeTrack({ albumId: album.id });
    await db.tracks.put(track);
    await db.artists.put(artist);
    await db.albums.put(album);

    const result = await persistMusicBrainzMatch(db, { track, artist, album }, MATCH);

    expect(result.artistUpdated).toBe(true);
    expect(result.albumUpdated).toBe(true);
    const storedAlbum = await db.albums.get(album.id);
    expect(storedAlbum?.mbid).toBe(MATCH.release.releaseMbid);
    expect(storedAlbum?.releaseDate).toBe('2021-04-09');
    const storedArtist = await db.artists.get(artist.id);
    expect(storedArtist?.mbid).toBe(MATCH.artistMbid);
  });

  it('T-MB.17 — senza corrispondenza di titolo l’album resta senza MBID', async () => {
    const album = makeAlbum({ name: 'Un altro album' });
    const track = makeTrack({ albumId: album.id });
    await db.tracks.put(track);
    await db.albums.put(album);

    const result = await persistMusicBrainzMatch(
      db,
      { track, artist: null, album },
      MATCH,
    );

    expect(result.albumUpdated).toBe(false);
    const stored = await db.albums.get(album.id);
    expect(stored?.mbid).toBeNull();
  });

  it('T-MB.20 — due esecuzioni producono lo stesso stato', async () => {
    const track = makeTrack();
    await db.tracks.put(track);

    await persistMusicBrainzMatch(db, { track, artist: null, album: null }, MATCH);
    const first = await db.tracks.get('fuzzy:track-1');
    await persistMusicBrainzMatch(db, { track, artist: null, album: null }, MATCH);
    const second = await db.tracks.get('fuzzy:track-1');

    expect(second?.mbid).toBe(first?.mbid);
    expect(second?.genres).toEqual(first?.genres);
  });
});

describe('il cursore dei tentativi', () => {
  it('T-MB.22 — la fingerprint non contiene il titolo né l’artista', async () => {
    const fingerprint = await musicBrainzFingerprint('Northern Sky', 'The Midnight Echo');
    expect(fingerprint).toHaveLength(16);
    expect(fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprint).not.toContain('northern');
  });

  it('purga le voci scadute e limita il numero di voci', () => {
    const now = 1_700_000_000_000;
    let cursor: MusicBrainzCursor = { version: 1, entries: {} };
    cursor = upsertMusicBrainzCursorEntry(cursor, 'aaa', 'not-found', now);
    cursor = upsertMusicBrainzCursorEntry(cursor, 'bbb', 'ambiguous', now + 1000);
    expect(Object.keys(cursor.entries)).toHaveLength(2);

    const later = now + 31 * 24 * 60 * 60 * 1000;
    const purged = upsertMusicBrainzCursorEntry(cursor, 'ccc', 'not-found', later);
    expect(Object.keys(purged.entries)).toEqual(['ccc']);
  });

  it('vive in settings e non contiene la query', async () => {
    const cursor = upsertMusicBrainzCursorEntry(
      { version: 1, entries: {} },
      'abcdef0123456789',
      'not-found',
      1_700_000_000_000,
    );
    await db.settings.put({
      key: 'musicbrainz.cursor',
      value: cursor,
      updatedAt: 1_700_000_000_000,
    });

    const loaded = await loadMusicBrainzCursor(db);
    expect(Object.keys(loaded.entries)).toEqual(['abcdef0123456789']);
    const raw = JSON.stringify(loaded);
    expect(raw).not.toContain('Northern');
    expect(raw).not.toContain('Midnight');
  });
});

describe('il delta di rekey()', () => {
  it('T-MB.19 — una track `mbid:` con ISRC viene promossa a `isrc:`', async () => {
    await db.tracks.put(
      makeTrack({
        canonicalKey: 'mbid:11111111-1111-4111-8111-111111111111',
        mbid: '11111111-1111-4111-8111-111111111111',
        isrc: 'XXAAA1234567',
      }),
    );

    const report = await rekey(db);

    expect(report.promoted).toBe(1);
    const promoted = await db.tracks.get('isrc:XXAAA1234567');
    expect(promoted?.mbid).toBe('11111111-1111-4111-8111-111111111111');
  });
});

describe('il job', () => {
  const policy = (enabled: boolean): EnrichmentPolicy => ({
    isEnabled: () => enabled,
  });

  const provider = (
    result: MusicBrainzLookupResult,
    calls: string[] = [],
  ): MusicBrainzLookupProvider => ({
    id: 'musicbrainz',
    lookup: async (query) => {
      calls.push(query.trackName);
      return result;
    },
  });

  const noopLogger: Logger = {
    debug() {},
    info() {},
    warn() {},
    error() {},
  };

  it('T-MB.9 — con il toggle spento non interroga l’API e non scrive', async () => {
    const calls: string[] = [];
    const track = makeTrack();
    await db.tracks.put(track);
    const artist = makeArtist();
    await db.artists.put(artist);

    const report = await runMusicBrainzJob(
      {
        db,
        provider: provider({ status: 'matched', match: MATCH }, calls),
        policy: policy(false),
        clock: { now: () => 1_700_000_000_000 },
        logger: noopLogger,
        tracks: [track],
      },
      'on-import',
    );

    expect(report.stopped).toBe('toggle-off');
    expect(calls).toEqual([]);
    const stored = await db.tracks.get('fuzzy:track-1');
    expect(stored?.mbid).toBeNull();
    expect(await loadMusicBrainzCursor(db)).toEqual({ version: 1, entries: {} });
  });

  it('arricchisce il brano e scrive il cursore sui senza match', async () => {
    const track = makeTrack();
    await db.tracks.put(track);
    const artist = makeArtist();
    await db.artists.put(artist);

    const matched = await runMusicBrainzJob(
      {
        db,
        provider: provider({ status: 'matched', match: MATCH }),
        policy: policy(true),
        clock: { now: () => 1_700_000_000_000 },
        logger: noopLogger,
        tracks: [track],
      },
      'on-import',
    );
    expect(matched.matched).toBe(1);
    expect((await db.tracks.get('fuzzy:track-1'))?.mbid).toBe(MATCH.recordingMbid);

    const second = makeTrack({ id: 'track-2', canonicalKey: 'fuzzy:track-2', name: 'Altro brano' });
    await db.tracks.put(second);
    const noMatch = await runMusicBrainzJob(
      {
        db,
        provider: provider({ status: 'no-match', reason: 'not-found' }),
        policy: policy(true),
        clock: { now: () => 1_700_000_000_000 },
        logger: noopLogger,
        tracks: [second],
      },
      'on-import',
    );
    expect(noMatch.noMatch).toBe(1);
    const cursor = await loadMusicBrainzCursor(db);
    expect(Object.keys(cursor.entries)).toHaveLength(1);
  });

  it('un errore non scrive il cursore (il brano verrà ritentato)', async () => {
    const track = makeTrack();
    await db.tracks.put(track);
    const artist = makeArtist();
    await db.artists.put(artist);

    const report = await runMusicBrainzJob(
      {
        db,
        provider: provider({ status: 'error', code: 'network' }),
        policy: policy(true),
        clock: { now: () => 1_700_000_000_000 },
        logger: noopLogger,
        tracks: [track],
      },
      'on-import',
    );

    expect(report.errors).toBe(1);
    expect(await loadMusicBrainzCursor(db)).toEqual({ version: 1, entries: {} });
  });

  it('salta i brani già arricchiti (il positivo è nei campi)', async () => {
    const calls: string[] = [];
    const track = makeTrack({ mbid: MATCH.recordingMbid });
    await db.tracks.put(track);

    const report = await runMusicBrainzJob(
      {
        db,
        provider: provider({ status: 'matched', match: MATCH }, calls),
        policy: policy(true),
        clock: { now: () => 1_700_000_000_000 },
        logger: noopLogger,
        tracks: [track],
      },
      'on-import',
    );

    expect(report.skipped).toBe(1);
    expect(calls).toEqual([]);
  });
});
