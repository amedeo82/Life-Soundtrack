import { afterEach, describe, expect, it } from 'vitest';
import {
  EXPORT_APP_VERSION,
  EXPORT_FORMAT,
  EXPORT_TABLES,
  EXPORT_VERSION,
  exportAll,
  exportListensCsv,
  type ExportPayload,
} from '../dataExport';
import { LASTFM_SETTINGS_KEY, LISTENBRAINZ_SETTINGS_KEY, setSetting } from '../settings';
import { putAlbums, putArtists, putListens, putTracks } from '../repositories';
import { closeAllDbs, freshDb, makeAlbum, makeArtist, makeListen, makeTrack } from './helpers';

/**
 * Test dell'export (Story 5.2, `27-PRIVACY-DATA-SETTINGS.md` §B e §Test):
 * `exportAll` contiene **tutte** le tabelle e un manifest coerente;
 * `exportListensCsv` produce CSV RFC 4180 con BOM UTF-8.
 */

async function parseExport(blob: Blob): Promise<ExportPayload> {
  return JSON.parse(await blob.text()) as ExportPayload;
}

describe('exportAll (27§B.1-2, D-27.2, D-27.3)', () => {
  afterEach(closeAllDbs);

  it('contiene tutte le 15 tabelle e un manifest coerente', async () => {
    const db = freshDb('ls-export-all');
    const track = makeTrack({ id: 'track-uuid-1', name: 'Brano di prova' });
    const artist = makeArtist({ id: 'artist-1', name: 'Artista di prova' });
    const album = makeAlbum({ id: 'album-1', name: 'Album di prova', artistId: 'artist-1' });
    await putListens(db, [
      makeListen({ eventKey: 'ek-1', ip: '203.0.113.7' }),
      makeListen({ eventKey: 'ek-2', ip: null }),
    ]);
    await putTracks(db, [track]);
    await putArtists(db, [artist]);
    await putAlbums(db, [album]);
    await setSetting(db, 'app.timezone', 'Europe/Rome');

    const blob = await exportAll(db);
    expect(blob.type).toBe('application/json');

    // Il JSON è ri-parsabile (27§Test).
    const payload = await parseExport(blob);
    const { manifest, tables } = payload;

    expect(manifest.format).toBe(EXPORT_FORMAT);
    expect(manifest.version).toBe(EXPORT_VERSION);
    expect(manifest.exportedAt).toBeGreaterThan(0);
    expect(manifest.schemaVersion).toBe(db.verno);
    expect(manifest.appVersion).toBe(EXPORT_APP_VERSION);

    // Una sezione per ciascuna delle 15 tabelle (27§B.1).
    expect(Object.keys(tables).sort()).toEqual([...EXPORT_TABLES].sort());

    // counts = righe reali presenti nel file.
    for (const name of EXPORT_TABLES) {
      expect(manifest.counts[name]).toBe(tables[name]?.length);
    }
    expect(manifest.counts['listens']).toBe(2);
    expect(manifest.counts['tracks']).toBe(1);
    expect(manifest.counts['artists']).toBe(1);
    expect(manifest.counts['albums']).toBe(1);
    expect(manifest.counts['settings']).toBe(1);

    // D-27.3: un ascolto ha l'IP → containsIp true.
    expect(manifest.containsIp).toBe(true);
  });

  it("dichiara containsIp false quando nessun ascolto ha l'IP", async () => {
    const db = freshDb('ls-export-noip');
    await putListens(db, [makeListen({ eventKey: 'ek-1', ip: null })]);

    const payload = await parseExport(await exportAll(db));
    expect(payload.manifest.containsIp).toBe(false);
  });

  it("esclude le credenziali dei hub dall'export (D-27.2)", async () => {
    const db = freshDb('ls-export-creds');
    await setSetting(db, LASTFM_SETTINGS_KEY, {
      proxyBaseUrl: 'https://proxy.example',
      apiKey: 'api-key-segreto',
      username: 'utente',
      sharedSecret: 'secret',
      sessionKey: 'sk',
      proxyMode: 'read-only',
    });
    await setSetting(db, LISTENBRAINZ_SETTINGS_KEY, { token: 'user-token-segreto' });
    await setSetting(db, 'app.timezone', 'Europe/Rome');

    const payload = await parseExport(await exportAll(db));
    const settings = payload.tables['settings'] ?? [];
    const keys = settings.map((row) => (row as { key: string }).key);

    expect(keys).toContain('app.timezone');
    expect(keys).not.toContain(LASTFM_SETTINGS_KEY);
    expect(keys).not.toContain(LISTENBRAINZ_SETTINGS_KEY);
    // Il manifest descrive il file: settings conta solo la riga esportata.
    expect(payload.manifest.counts['settings']).toBe(1);
    // Nessun segreto nel file, nemmeno annidato.
    const text = await (await exportAll(db)).text();
    expect(text).not.toContain('api-key-segreto');
    expect(text).not.toContain('user-token-segreto');
  });

  it("usa la versione dell'app passata (default EXPORT_APP_VERSION)", async () => {
    const db = freshDb('ls-export-version');
    const custom = await parseExport(await exportAll(db, '9.9.9'));
    expect(custom.manifest.appVersion).toBe('9.9.9');
    const def = await parseExport(await exportAll(db));
    expect(def.manifest.appVersion).toBe(EXPORT_APP_VERSION);
  });
});

describe('exportListensCsv (27§B.3)', () => {
  afterEach(closeAllDbs);

  it('produce header esatto, BOM UTF-8 e righe in ordine di timestamp', async () => {
    const db = freshDb('ls-export-csv');
    const track = makeTrack({
      id: 'track-uuid-1',
      name: 'Brano',
      artistId: 'artist-1',
      albumId: 'album-1',
    });
    await putArtists(db, [makeArtist({ id: 'artist-1', name: 'Artista' })]);
    await putAlbums(db, [makeAlbum({ id: 'album-1', name: 'Album', artistId: 'artist-1' })]);
    await putTracks(db, [track]);
    await putListens(db, [
      makeListen({
        eventKey: 'ek-tarde',
        timestamp: 1710523800000,
        startedAt: 1710523555000,
        ip: '203.0.113.7',
        city: 'Roma',
        country: 'IT',
      }),
      makeListen({
        eventKey: 'ek-mattina',
        timestamp: 1710437400000,
        startedAt: null,
        city: null,
        country: null,
      }),
    ]);

    const blob = await exportListensCsv(db);
    expect(blob.type).toBe('text/csv');

    // BOM UTF-8 (EF BB BF): senza, Excel corrompe i nomi con accenti.
    // `Blob.text()` scarta il BOM (spec WHATWG): i byte si verificano con
    // `arrayBuffer()`.
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);

    const body = await blob.text();
    const lines = body.split('\r\n');
    expect(lines[0]).toBe(
      'eventKey,timestamp,startedAt,durationMs,trackName,artistName,albumName,platform,deviceType,city,country',
    );
    // Ordine di timestamp: mattina prima, tarde dopo.
    expect(lines[1]?.startsWith('ek-mattina,')).toBe(true);
    expect(lines[2]?.startsWith('ek-tarde,')).toBe(true);
    // startedAt null → campo vuoto; city/country risolti.
    expect(lines[1]).toBe('ek-mattina,1710437400000,,245000,Brano,Artista,Album,spotify,mobile,,');
    expect(lines[2]).toBe(
      'ek-tarde,1710523800000,1710523555000,245000,Brano,Artista,Album,spotify,mobile,Roma,IT',
    );
    // Terminazione CRLF (RFC 4180).
    expect(body.endsWith('\r\n')).toBe(true);
  });

  it('applica il quoting RFC 4180 a virgole, apici e newline', async () => {
    const db = freshDb('ls-export-csv-quote');
    const tricky = 'Brano, con "virgole" e\nnewline';
    await putArtists(db, [makeArtist({ id: 'artist-1', name: 'Artista, "complessivo"' })]);
    await putAlbums(db, [makeAlbum({ id: 'album-1', name: 'Album' })]);
    await putTracks(db, [
      makeTrack({ id: 'track-uuid-1', name: tricky, artistId: 'artist-1', albumId: 'album-1' }),
    ]);
    await putListens(db, [makeListen({ eventKey: 'ek-1' })]);

    const csv = await (await exportListensCsv(db)).text();
    const field = `"${tricky.replace(/"/g, '""')}"`;
    expect(csv).toContain(field);
    // L'artista con virgola e apici è quotato a sua volta.
    expect(csv).toContain('"Artista, ""complessivo"""');
  });

  it('senza ascolti produce solo header (con BOM)', async () => {
    const db = freshDb('ls-export-csv-empty');
    const blob = await exportListensCsv(db);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    // `text()` scarta il BOM: resta header + terminatore CRLF.
    expect(await blob.text()).toBe(
      'eventKey,timestamp,startedAt,durationMs,trackName,artistName,albumName,platform,deviceType,city,country\r\n',
    );
  });
});
