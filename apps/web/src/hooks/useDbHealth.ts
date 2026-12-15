/**
 * Hook React per la salute del DB locale (05-ARCHITECTURE.md §5, §12.1).
 *
 * Esegue `fastCheck()` ad ogni mount: se il DB non è apribile, lo schema
 * è sotto la versione attesa o gli indici non funzionano, il chiamante mostra
 * lo stato critico. Espone anche `quotaCheck()` e un comando per ritentare.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DbHealthState } from '@core/db';
import { openDb, runHealthCheck as checkDbHealth, type LifeSoundtrackDB } from '@core/db';

const EXPECTED_SCHEMA_VERSION = 6; // 02-DATA-SCHEMA.md §6.3 (contexts, Story 1.6)

export interface UseDbHealthResult extends DbHealthState {
  /** Ri-esegue fastCheck + quotaCheck e restituisce il report aggiornato. */
  runHealthCheck: () => Promise<DbHealthState>;
  /** Il DB è aperto (anche se in critical). */
  readonly dbOpen: boolean;
}

export function useDbHealth(dbName?: string): UseDbHealthResult {
  const [health, setHealth] = useState<DbHealthState | null>(null);
  const [dbOpen, setDbOpen] = useState(false);
  const dbRef = useRef<LifeSoundtrackDB | null>(null);
  const mountedRef = useRef(false);

  const runHealthCheck = useCallback(async (): Promise<DbHealthState> => {
    let result: DbHealthState;
    let opened = false;
    try {
      const database = dbRef.current ?? (await openDb(dbName));
      dbRef.current = database;
      opened = true;
      result = await checkDbHealth(database, EXPECTED_SCHEMA_VERSION);
    } catch (err) {
      result = {
        fastCheck: {
          ok: false,
          schemaVersion: null,
          error: err instanceof Error ? err.message : String(err),
          durationMs: 0,
        },
        quotaCheck: null,
        status: 'critical',
      };
    }

    if (mountedRef.current) {
      setHealth(result);
      setDbOpen(opened);
    }
    return result;
  }, [dbName]);

  useEffect(() => {
    mountedRef.current = true;
    void runHealthCheck();
    return () => {
      mountedRef.current = false;
      dbRef.current?.close();
      dbRef.current = null;
    };
  }, [runHealthCheck]);

  return {
    fastCheck: health?.fastCheck ?? null,
    quotaCheck: health?.quotaCheck ?? null,
    status: health?.status ?? 'ok',
    dbOpen,
    runHealthCheck,
  };
}
