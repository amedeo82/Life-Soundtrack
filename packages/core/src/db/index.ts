/**
 * Database locale Life-Soundtrack — layer Dexie (11-BACKLOG Story 0.2).
 *
 * Entry point `@ls/core/db`: classe Dexie, schema dichiarato e repository
 * di accesso ai dati. Lo schema rispecchia `02-DATA-SCHEMA.md` §6 (v1.1).
 */
export {
  DB_NAME,
  DB_SCHEMA_V1,
  DB_SCHEMA_V2,
  DB_SCHEMA_V3,
  DB_SCHEMA_V4,
  DB_SCHEMA_V5,
  DB_SCHEMA_V6,
  LifeSoundtrackDB,
  openDb,
} from './db';

/**
 * Impostazioni locali (Story 1.3): proxy Last.fm, `api_key`, username.
 * Storage locale (Dexie), mai nel bundle, mai nei log.
 */
export {
  APP_TIMEZONE_SETTINGS_KEY,
  EMPTY_LASTFM_CONFIG,
  EMPTY_LISTENBRAINZ_CONFIG,
  EMPTY_SCROBBLE_CURSOR,
  LASTFM_SETTINGS_KEY,
  LISTENBRAINZ_SETTINGS_KEY,
  SCROBBLE_CURSOR_LISTENBRAINZ_KEY,
  getSetting,
  isLastfmConfigured,
  isLastfmWriteConfigured,
  isListenbrainzWriteConfigured,
  loadLastfmConfig,
  loadListenbrainzConfig,
  loadScrobbleCursor,
  loadUserTimezone,
  saveLastfmConfig,
  saveListenbrainzConfig,
  saveScrobbleCursor,
  saveUserTimezone,
  setSetting,
  type AppSetting,
  type LastfmConfig,
  type LastfmProxyMode,
  type ListenbrainzConfig,
  type ScrobbleCursor,
} from './settings';

/**
 * Coda di invio degli scrobble (Story 1.5): stato, transizioni e backoff.
 * Idempotenza per costruzione (PK `hub|eventKey`, G-SH.1).
 */
export {
  SCROBBLE_MAX_ATTEMPTS,
  SCROBBLE_RETRY_BASE_MS,
  SCROBBLE_RETRY_CAP_MS,
  claimScrobbles,
  computeRetryDelayMs,
  countScrobbleQueue,
  enqueueScrobble,
  listScrobbleQueue,
  listStuckScrobbles,
  markScrobbleFailed,
  markScrobbleSent,
  purgeScrobbleQueue,
  releaseStuckScrobbles,
  scrobbleIdempotencyKey,
  type ScrobbleOutboxError,
  type ScrobbleOutboxRow,
  type ScrobbleOutboxStatus,
} from './scrobbleOutbox';

/**
 * Export e purge dei dati (Story 5.2, `27-PRIVACY-DATA-SETTINGS.md` §B):
 * export JSON/CSV completo (portabilità GDPR), purge selettivi e
 * cancellazione totale transazionale. `purgeIp` è esportato dal barrel dei
 * repository (restituisce il numero di righe toccate).
 */
export {
  deleteAll,
  EXPORT_APP_VERSION,
  EXPORT_EXCLUDED_SETTINGS_KEYS,
  EXPORT_FORMAT,
  EXPORT_TABLES,
  EXPORT_VERSION,
  exportAll,
  exportListensCsv,
  type ExportManifest,
  type ExportPayload,
  type ExportTableName,
  purgeInsights,
} from './dataExport';

/**
 * Repository di accesso ai dati — CRUD e query base (11-BACKLOG T0.2.3).
 */
export {
  countListens,
  getAlbum,
  getArtist,
  getFeatures,
  getListen,
  getTrack,
  listAlbumsByArtist,
  listArtistsByName,
  listArtistsByMbid,
  listFeaturesBySource,
  listListensByDay,
  listListensByImport,
  listListensByPlatform,
  listListensByTrack,
  listListensInRange,
  listTracksByAlbum,
  listTracksByArtist,
  listTracksByIsrc,
  listTracksByMbid,
  listTracksByName,
  purgeIp,
  putAlbums,
  putArtists,
  putFeatures,
  putListens,
  putTracks,
} from './repositories';

/**
 * Insight derivati (Story 2.4): persistenza, `derivedVersion` e rilevamento
 * degli insight `stale` (MIG-3, 02§7).
 */
export {
  deleteInsightsById,
  listInsightsByType,
  listInsightsByTypeAndVersion,
  listStaleInsights,
  putInsights,
  replaceAllInsightsOfType,
  replaceInsights,
  replaceInsightsOfType,
  setInsightStatus,
  setInsightUserNote,
  type InsightUserNote,
  type ReplaceAllInsightsOfTypeOptions,
  type ReplaceInsightsOfTypeOptions,
  type ReplaceInsightsOptions,
  type ReplaceInsightsReport,
} from './insights';

/**
 * Ricalcolo contatori denormalizzati `listenCount` (11-BACKLOG T0.2.4, 02§7 MIG-4).
 */
export { recount } from './recount';

/**
 * Loader del fixture **demo** (Story 3.5, `docs/26-ONBOARDING-DEMO.md` v1.0):
 * il database demo è separato da quello dell'utente e si cancella con un
 * click.
 */
export {
  DEMO_DB_NAME,
  clearDemoDatabase,
  hasDemoData,
  seedDemoDatabase,
  type DemoFixture,
  type DemoSeedOptions,
  type DemoSeedReport,
} from './demoSeed';

/**
 * Promozione `canonicalKey` da `fuzzy:` a `isrc:`/`mbid:` e unione duplicati
 * (11-BACKLOG T0.7.3, Story 1.4 Dedup promozione).
 */
export { rekey, type RekeyReport } from './rekey';

/**
 * Rimozione track e artisti orfani non referenziati da `listens` né da `library`
 * (11-BACKLOG T0.7.3, 05§12.1).
 */
export { orphanCleanup, type OrphanCleanupReport } from './orphan-cleanup';

/**
 * Smoke test DB al boot (`fastCheck`) e controllo quota (`quotaCheck`)
 * (11-BACKLOG T0.7.4, 05§12.1, §5 read-only mode).
 */
export {
  fastCheck,
  quotaCheck,
  runHealthCheck,
  type FastCheckResult,
  type QuotaCheckResult,
  type DbHealthState,
} from './health';
