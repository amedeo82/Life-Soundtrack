import type { LifeSoundtrackDB } from './db';
import { LASTFM_SETTINGS_KEY, LISTENBRAINZ_SETTINGS_KEY } from './settings';

/**
 * Export e purge dei dati (Story 5.2, `docs/27-PRIVACY-DATA-SETTINGS.md` §B).
 *
 * Le quattro funzioni obbligatorie di `09-PRIVACY-SECURITY.md` §6.1:
 *
 * - `exportAll` — JSON completo di tutte le 15 tabelle + manifest
 *   (portabilità GDPR, art. 20);
 * - `exportListensCsv` — CSV RFC 4180 con BOM UTF-8 degli ascolti;
 * - `purgeInsights` — svuota solo le inferenze derivate;
 * - `deleteAll` — una transazione che svuota tutte le tabelle (D-27.1:
 *   **non** `db.delete()`: l'app resta viva e l'utente vede lo stato vuoto).
 *
 * `purgeIp` vive in `./repositories` ed è ri-esportata qui: la spec la
 * colloca fra le funzioni di questo modulo e restituisce il numero di righe
 * toccate (la UI dice «N ascolti bonificati»).
 *
 * **Privacy (D-27.2)**: l'export **non include** le credenziali dei hub
 * (`lastfm.config`, `listenbrainz.config`): un file di export che contiene
 * i token è un file che va perso con le chiavi. **D-27.3**: il manifest
 * dichiara `containsIp` — l'export è l'unico momento in cui i dati escono
 * dal dispositivo e l'utente deve saperlo prima di condividerlo.
 */

/** Format dichiarato dal manifest. */
export const EXPORT_FORMAT = 'life-soundtrack-export';

/** Versione del formato di export. */
export const EXPORT_VERSION = 1;

/**
 * Versione dell'app che ha prodotto l'export.
 *
 * Default del layer core: la web app passa la propria versione
 * (`apps/web/package.json`) come secondo argomento di `exportAll`.
 */
export const EXPORT_APP_VERSION = '0.1.0';

/**
 * Le 15 tabelle del database (`02-DATA-SCHEMA.md` §6, schema Dexie v6).
 * `deleteAll` le svuota tutte in una sola transazione.
 */
export const EXPORT_TABLES = [
  'listens',
  'tracks',
  'artists',
  'albums',
  'features',
  'sessions',
  'insights',
  'imports',
  'library',
  'playlists',
  'playlistItems',
  'searchQueries',
  'settings',
  'scrobbleOutbox',
  'contexts',
] as const;

/** Il nome di una tabella esportata. */
export type ExportTableName = (typeof EXPORT_TABLES)[number];

/**
 * Chiavi della tabella `settings` **escluse** dall'export (D-27.2):
 * le credenziali dei hub di scrobbling non lasciano mai il dispositivo,
 * nemmeno dentro un file di export.
 */
export const EXPORT_EXCLUDED_SETTINGS_KEYS: readonly string[] = [
  LASTFM_SETTINGS_KEY,
  LISTENBRAINZ_SETTINGS_KEY,
];

/**
 * Il manifest dell'export (`27§B`): chi legge il file deve sapere cosa
 * contiene **prima** di condividerlo.
 */
export interface ExportManifest {
  /** Format dichiarato: `life-soundtrack-export`. */
  readonly format: 'life-soundtrack-export';
  /** Versione del formato di export. */
  readonly version: 1;
  /** Quando l'export è stato prodotto (unix ms). */
  readonly exportedAt: number;
  /** Versione dello schema Dexie del database da cui proviene. */
  readonly schemaVersion: number;
  /** Righe per tabella — **quelle presenti nel file** (la `settings`
   * esclusa le credenziali dei hub, D-27.2: il manifest descrive il file,
   * non il database grezzo). */
  readonly counts: Record<string, number>;
  /** True se qualche ascolto del file ha ancora l'IP (D-27.3). */
  readonly containsIp: boolean;
  /** Versione dell'app che ha prodotto l'export. */
  readonly appVersion: string;
}

/** Il payload completo dell'export: manifest + una sezione per tabella. */
export interface ExportPayload {
  readonly manifest: ExportManifest;
  readonly tables: Record<string, unknown[]>;
}

/** Le colonne del CSV degli ascolti (`27§B.3`). */
const CSV_COLUMNS = [
  'eventKey',
  'timestamp',
  'startedAt',
  'durationMs',
  'trackName',
  'artistName',
  'albumName',
  'platform',
  'deviceType',
  'city',
  'country',
] as const;

/**
 * Quoting RFC 4180: un campo contenente virgola, doppi apici, CR o LF è
 * racchiuso fra doppi apici e i doppi apici interni sono raddoppiati.
 */
function csvField(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Export completo del diario in JSON (portabilità GDPR, art. 20):
 * manifest + una sezione per ciascuna delle 15 tabelle.
 *
 * Le credenziali dei hub (`lastfm.config`, `listenbrainz.config`) sono
 * **escluse** (D-27.2). Il manifest dichiara `containsIp` (D-27.3).
 *
 * @param db - il database Dexie.
 * @param appVersion - versione dell'app che produce l'export (default:
 *   `EXPORT_APP_VERSION`; la web app passa la propria).
 * @returns il file JSON (`application/json`).
 */
export async function exportAll(
  db: LifeSoundtrackDB,
  appVersion: string = EXPORT_APP_VERSION,
): Promise<Blob> {
  const tables: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  for (const name of EXPORT_TABLES) {
    let rows: unknown[] = await db.table(name).toArray();
    if (name === 'settings') {
      rows = rows.filter(
        (row) => !EXPORT_EXCLUDED_SETTINGS_KEYS.includes((row as { key?: unknown }).key as string),
      );
    }
    tables[name] = rows;
    counts[name] = rows.length;
  }
  const containsIp = (tables['listens'] ?? []).some(
    (listen) => typeof (listen as { ip?: unknown }).ip === 'string',
  );
  const manifest: ExportManifest = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: Date.now(),
    schemaVersion: db.verno,
    counts,
    containsIp,
    appVersion,
  };
  const payload: ExportPayload = { manifest, tables };
  return new Blob([JSON.stringify(payload)], { type: 'application/json' });
}

/**
 * Export degli ascolti in CSV (RFC 4180, BOM UTF-8 per Excel): una riga per
 * ascolto, in ordine di `timestamp`, con i nomi risolti dal catalogo
 * (`trackId` → brano → artista/album).
 *
 * @param db - il database Dexie.
 * @returns il file CSV (`text/csv`, con BOM UTF-8 iniziale).
 */
export async function exportListensCsv(db: LifeSoundtrackDB): Promise<Blob> {
  const [listens, tracks, artists, albums] = await Promise.all([
    db.listens.orderBy('timestamp').toArray(),
    db.tracks.toArray(),
    db.artists.toArray(),
    db.albums.toArray(),
  ]);
  const trackById = new Map(tracks.map((track) => [track.id, track]));
  const artistById = new Map(artists.map((artist) => [artist.id, artist]));
  const albumById = new Map(albums.map((album) => [album.id, album]));

  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const listen of listens) {
    const track = trackById.get(listen.trackId);
    const artist = track ? artistById.get(track.artistId ?? '') : undefined;
    const album = track?.albumId ? albumById.get(track.albumId) : undefined;
    lines.push(
      [
        listen.eventKey,
        listen.timestamp,
        listen.startedAt,
        listen.durationMs,
        track?.name ?? '',
        artist?.name ?? '',
        album?.name ?? '',
        listen.platform,
        listen.deviceType,
        listen.city,
        listen.country,
      ]
        .map(csvField)
        .join(','),
    );
  }
  // BOM UTF-8 (EF BB BF): senza, Excel apre il file con la code page locale
  // e i nomi con accenti si corrompono (27§B.3).
  const csv = `\uFEFF${lines.join('\r\n')}\r\n`;
  return new Blob([csv], { type: 'text/csv' });
}

/**
 * Azzera tutti gli indirizzi IP conservati e **restituisce quante righe ha
 * toccato** (la UI deve dirlo: «N ascolti bonificati», `27§B.4`).
 * Il `country` derivato resta conservato (privacy-by-design, 02§3.8).
 *
 * @param db - il database Dexie.
 * @returns il numero di ascolti bonificati.
 */
export { purgeIp } from './repositories';

/**
 * Svuota la tabella `insights`: cancella **solo le inferenze derivate**
 * (ricordi, mood, ere, eventi), non i dati di ascolto (`27§B.5`).
 * Operazione transazionale: o spunta tutta, o non spunta niente.
 *
 * @param db - il database Dexie.
 * @returns il numero di insight eliminati.
 */
export async function purgeInsights(db: LifeSoundtrackDB): Promise<number> {
  return db.transaction('rw', db.insights, async () => {
    const count = await db.insights.count();
    await db.insights.clear();
    return count;
  });
}

/**
 * Cancellazione totale (art. 17): **una sola transazione** che svuota tutte
 * le 15 tabelle (D-27.1). Non è `db.delete()`: l'app deve restare viva e
 * l'utente deve vedere lo stato vuoto (⑭), non un reload.
 *
 * L'atomicità è quella di IndexedDB: se la transazione fallisce a metà,
 * nessun dato parziale resta nel database.
 *
 * @param db - il database Dexie.
 */
export async function deleteAll(db: LifeSoundtrackDB): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
    }
  });
}
