/**
 * Sezione Dati di Impostazioni (⑬, Story 5.2 — `27-PRIVACY-DATA-SETTINGS.md`
 * §A/B/C): le funzioni di export, purge e cancellazione totale, **prominenti**
 * e non nascoste in un menu (D-22.7).
 *
 * - «Esporta tutto (JSON)» → `exportAll`: il file esce dal dispositivo e il
 *   manifest dichiara `containsIp` (D-27.3: l'utente deve saperlo prima di
 *   condividerlo);
 * - «Esporta ascolti (CSV)» → `exportListensCsv` (portabilità GDPR);
 * - «Purga indirizzi IP» / «Purga insight» → contati e **detti** all'utente;
 * - «Cancella tutti i dati» → doppia conferma con parola chiave (27§C) e
 *   ritorno allo stato vuoto: `onDataErased` notifica la shell.
 *
 * Le credenziali dei hub non entrano nell'export (D-27.2: il filtro vive in
 * `@core/db`, `EXPORT_EXCLUDED_SETTINGS_KEYS`).
 */
import { useCallback, useState } from 'react';
import {
  deleteAll,
  exportAll,
  exportListensCsv,
  openDb,
  purgeInsights,
  purgeIp,
  type LifeSoundtrackDB,
} from '@core/db';
import { version as appVersion } from '../../package.json';
import { useT } from '../i18n/useT';

export interface DataPanelProps {
  /** Database su cui operare (default: quello dell'utente). */
  readonly dbName?: string | undefined;
  /**
   * Notifica la shell che i dati sono stati cancellati (27§C): l'app torna
   * allo stato vuoto (⑭) senza reload. In demo mode la shell non lo passa:
   * il database demo è usa-e-getta e le impostazioni privacy dell'utente non
   * si toccano.
   */
  readonly onDataErased?: (() => void) | undefined;
}

type Action = 'idle' | 'export-json' | 'export-csv' | 'purge-ip' | 'purge-insights';

type DeleteStage = 'idle' | 'confirm1' | 'confirm2' | 'deleting';

/** Download di un Blob via anchor temporaneo (nessuna dipendenza nuova). */
function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** Data del file nel nome: `life-soundtrack-export-<data>.json` (27§B.1). */
function exportDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function DataPanel({ dbName, onDataErased }: DataPanelProps) {
  const t = useT();
  const [action, setAction] = useState<Action>('idle');
  const [message, setMessage] = useState('');
  const [messageKind, setMessageKind] = useState<'info' | 'warning' | 'error'>('info');
  const [deleteStage, setDeleteStage] = useState<DeleteStage>('idle');
  const [keyword, setKeyword] = useState('');
  const [wrongKeyword, setWrongKeyword] = useState(false);

  const busy = action !== 'idle';

  const withDb = useCallback(
    async <T,>(run: (database: LifeSoundtrackDB) => Promise<T>): Promise<T> => {
      const database = await openDb(dbName);
      try {
        return await run(database);
      } finally {
        database.close();
      }
    },
    [dbName],
  );

  const handleExportJson = useCallback(async () => {
    setAction('export-json');
    setMessage('');
    try {
      const containsIp = await withDb(async (database) => {
        const blob = await exportAll(database, appVersion);
        downloadBlob(blob, `life-soundtrack-export-${exportDate()}.json`);
        // D-27.3: il manifest dichiara containsIp e l'UI lo ripete —
        // l'export è l'unico momento in cui i dati escono dal dispositivo e
        // l'utente deve saperlo prima di condividerli. Il conteggio usa lo
        // stesso predicato del manifest (`ip !== null`).
        return (
          (await database.listens
            .toCollection()
            .and((listen) => listen.ip !== null)
            .count()) > 0
        );
      });
      setMessage(containsIp ? t('settings.data.exportedWithIp') : t('settings.data.exported'));
      setMessageKind(containsIp ? 'warning' : 'info');
    } catch {
      setMessage(t('settings.data.exportError'));
      setMessageKind('error');
    } finally {
      setAction('idle');
    }
  }, [t, withDb]);

  const handleExportCsv = useCallback(async () => {
    setAction('export-csv');
    setMessage('');
    try {
      const blob = await withDb((database) => exportListensCsv(database));
      downloadBlob(blob, `life-soundtrack-listens-${exportDate()}.csv`);
      setMessage(t('settings.data.exported'));
      setMessageKind('info');
    } catch {
      setMessage(t('settings.data.exportError'));
      setMessageKind('error');
    } finally {
      setAction('idle');
    }
  }, [t, withDb]);

  const handlePurgeIp = useCallback(async () => {
    setAction('purge-ip');
    setMessage('');
    try {
      // 27§B.4: la UI deve dire quante righe ha toccato.
      const touched = await withDb((database) => purgeIp(database));
      setMessage(t('settings.data.purgedIp', { count: touched }));
      setMessageKind('info');
    } catch {
      setMessage(t('settings.data.purgeError'));
      setMessageKind('error');
    } finally {
      setAction('idle');
    }
  }, [t, withDb]);

  const handlePurgeInsights = useCallback(async () => {
    setAction('purge-insights');
    setMessage('');
    try {
      const removed = await withDb((database) => purgeInsights(database));
      setMessage(t('settings.data.purgedInsights', { count: removed }));
      setMessageKind('info');
    } catch {
      setMessage(t('settings.data.purgeError'));
      setMessageKind('error');
    } finally {
      setAction('idle');
    }
  }, [t, withDb]);

  const openDeleteFlow = useCallback(() => {
    setMessage('');
    setWrongKeyword(false);
    setKeyword('');
    setDeleteStage('confirm1');
  }, []);

  const closeDeleteFlow = useCallback(() => {
    setDeleteStage('idle');
    setWrongKeyword(false);
    setKeyword('');
  }, []);

  const goToKeywordStep = useCallback(() => {
    setWrongKeyword(false);
    setKeyword('');
    setDeleteStage('confirm2');
  }, []);

  const confirmDelete = useCallback(async () => {
    // 27§C: la seconda conferma richiede la parola chiave — un semplice sì
    // non basta. Parola sbagliata: nessun dato viene cancellato.
    if (keyword.trim() !== t('settings.delete.keyword')) {
      setWrongKeyword(true);
      return;
    }
    setDeleteStage('deleting');
    let failed = false;
    try {
      await withDb((database) => deleteAll(database));
    } catch {
      failed = true;
    }
    if (failed) {
      setDeleteStage('confirm2');
      setMessage(t('settings.data.deleteError'));
      setMessageKind('error');
      return;
    }
    setDeleteStage('idle');
    setKeyword('');
    setWrongKeyword(false);
    setMessage(t('settings.data.deleted'));
    setMessageKind('info');
    // Ritorno allo stato vuoto (⑭): la shell porta l'app a onboarding.
    onDataErased?.();
  }, [keyword, onDataErased, t, withDb]);

  return (
    <section
      className="settings__section"
      aria-labelledby="settings-data-title"
      data-testid="data-panel"
    >
      <h2 id="settings-data-title">{t('settings.data')}</h2>
      <div className="settings__actions" data-testid="data-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            void handleExportJson();
          }}
          disabled={busy}
          data-testid="data-export-json"
        >
          {t('settings.data.export')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void handleExportCsv();
          }}
          disabled={busy}
          data-testid="data-export-csv"
        >
          {t('settings.data.exportCsv')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void handlePurgeIp();
          }}
          disabled={busy}
          data-testid="data-purge-ip"
        >
          {t('settings.data.purgeIp')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void handlePurgeInsights();
          }}
          disabled={busy}
          data-testid="data-purge-insights"
        >
          {t('settings.data.purgeInsights')}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={openDeleteFlow}
          disabled={busy}
          data-testid="data-delete-all"
        >
          {t('settings.data.delete')}
        </button>
      </div>

      <div aria-live="polite" role="status" data-testid="data-status">
        {message && (
          <span
            className="settings__data-status"
            data-kind={messageKind}
            data-testid={`data-status-${messageKind}`}
            role={messageKind === 'error' ? 'alert' : undefined}
          >
            {message}
          </span>
        )}
      </div>

      {deleteStage !== 'idle' && (
        <div
          className="settings__delete-modal"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="data-delete-title"
          data-testid="data-delete-modal"
        >
          {deleteStage === 'confirm1' && (
            <>
              <h3 id="data-delete-title">{t('settings.delete.confirm1')}</h3>
              <div className="settings__actions">
                <button
                  type="button"
                  className="btn"
                  onClick={closeDeleteFlow}
                  data-testid="data-delete-cancel"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={goToKeywordStep}
                  data-testid="data-delete-continue"
                >
                  {t('common.continue')}
                </button>
              </div>
            </>
          )}
          {deleteStage === 'confirm2' && (
            <>
              <h3 id="data-delete-title">{t('settings.delete.confirm2')}</h3>
              <label htmlFor="data-delete-keyword-input">
                {t('settings.delete.keyword')}
                <input
                  id="data-delete-keyword-input"
                  type="text"
                  value={keyword}
                  autoFocus
                  autoComplete="off"
                  onChange={(event) => {
                    setKeyword(event.target.value);
                    setWrongKeyword(false);
                  }}
                  data-testid="data-delete-keyword"
                />
              </label>
              {wrongKeyword && (
                <p role="alert" data-testid="data-delete-wrong-keyword">
                  {t('settings.delete.wrongKeyword')}
                </p>
              )}
              <div className="settings__actions">
                <button
                  type="button"
                  className="btn"
                  onClick={closeDeleteFlow}
                  data-testid="data-delete-cancel"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    void confirmDelete();
                  }}
                  data-testid="data-delete-confirm"
                >
                  {t('settings.delete.action')}
                </button>
              </div>
            </>
          )}
          {deleteStage === 'deleting' && (
            <p role="status" data-testid="data-delete-running">
              {t('common.loading')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
