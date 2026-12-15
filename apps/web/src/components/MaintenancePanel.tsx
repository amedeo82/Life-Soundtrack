/**
 * Pannello di manutenzione DB (Settings → Manutenzione, 05-ARCHITECTURE §12.3).
 *
 * Esegue le funzioni reali `rekey()`, `orphanCleanup()`, `recount()`,
 * `fastCheck()` e `quotaCheck()` e mostra il loro report (Story 5.1).
 */
import { useCallback, useState } from 'react';
import {
  openDb,
  orphanCleanup,
  recount,
  rekey,
  type DbHealthState,
  type OrphanCleanupReport,
  type RekeyReport,
} from '@core/db';
import { useT } from '../i18n/useT';

export interface MaintenancePanelProps {
  readonly health: DbHealthState | null;
  readonly runHealthCheck: () => Promise<DbHealthState>;
  /** Database su cui operare (default: quello dell'utente). */
  readonly dbName?: string | undefined;
}

interface MaintenanceReport {
  readonly rekey: RekeyReport;
  readonly orphanCleanup: OrphanCleanupReport;
  readonly health: DbHealthState;
}

export function MaintenancePanel({ health, runHealthCheck, dbName }: MaintenancePanelProps) {
  const t = useT();
  const [running, setRunning] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState<string>('');
  const [report, setReport] = useState<MaintenanceReport | null>(null);

  const isCritical = health?.status === 'critical';
  const fastCheck = health?.fastCheck ?? null;
  const quotaCheck = health?.quotaCheck ?? null;

  const runMaintenance = useCallback(async () => {
    setRunning('running');
    setMessage('');
    setReport(null);
    let database;
    try {
      database = await openDb(dbName);
      const rekeyReport = await rekey(database);
      const orphanReport = await orphanCleanup(database);
      await recount(database);
      const nextHealth = await runHealthCheck();
      setReport({ rekey: rekeyReport, orphanCleanup: orphanReport, health: nextHealth });
      setRunning('done');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
      setRunning('error');
    } finally {
      database?.close();
    }
  }, [dbName, runHealthCheck]);

  const retryHealthCheck = useCallback(async () => {
    setMessage('');
    try {
      await runHealthCheck();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }, [runHealthCheck]);

  return (
    <section
      className="settings__section"
      data-testid="maintenance-panel"
      aria-labelledby="maintenance-title"
    >
      <h2 id="maintenance-title" data-testid="maintenance-title">
        {t('settings.maintenance.title')}
      </h2>
      <div data-testid="maintenance-status">
        {health &&
          (isCritical ? (
            <span data-testid="maintenance-critical" role="status" aria-live="polite">
              {t('settings.maintenance.statusCritical')}
            </span>
          ) : (
            <span data-testid="maintenance-ok">{t('settings.maintenance.statusOk')}</span>
          ))}
      </div>
      {fastCheck && (
        <div data-testid="maintenance-fastcheck">
          {t('settings.maintenance.lastFastCheck', {
            ok: fastCheck.ok
              ? t('settings.maintenance.statusOk')
              : t('settings.maintenance.statusCritical'),
            version: fastCheck.schemaVersion ?? 'n/d',
            ms: fastCheck.durationMs.toFixed(0),
          })}
          {fastCheck.error && (
            <span data-testid="maintenance-fastcheck-error">{fastCheck.error}</span>
          )}
        </div>
      )}
      {quotaCheck?.warning && (
        <div data-testid="maintenance-quota-warning">{quotaCheck.warning}</div>
      )}
      <div className="settings__actions" data-testid="maintenance-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            void runMaintenance();
          }}
          disabled={running === 'running'}
          data-testid="maintenance-run"
        >
          {running === 'running'
            ? t('settings.maintenance.running')
            : t('settings.maintenance.runButton')}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            void retryHealthCheck();
          }}
          data-testid="maintenance-retry"
        >
          {t('settings.maintenance.retryButton')}
        </button>
      </div>
      {message && (
        <p role="alert" data-testid="maintenance-error">
          {message}
        </p>
      )}
      {report && (
        <dl className="settings__report" data-testid="maintenance-result">
          <div data-testid="maintenance-report-rekey">
            <dt>rekey</dt>
            <dd>
              {t('settings.maintenance.reportRekey', {
                scanned: report.rekey.tracksScanned,
                promoted: report.rekey.promoted,
                merged: report.rekey.merged,
              })}
            </dd>
          </div>
          <div data-testid="maintenance-report-orphans">
            <dt>orphanCleanup</dt>
            <dd>
              {t('settings.maintenance.reportOrphans', {
                tracks: report.orphanCleanup.tracksRemoved,
                artists: report.orphanCleanup.artistsRemoved,
              })}
            </dd>
          </div>
          <div data-testid="maintenance-report-recount">
            <dt>recount</dt>
            <dd>{t('settings.maintenance.reportRecount')}</dd>
          </div>
          <div data-testid="maintenance-report-fastcheck">
            <dt>fastCheck</dt>
            <dd>
              {t('settings.maintenance.reportFastCheck', {
                ok: report.health.fastCheck?.ok
                  ? t('settings.maintenance.statusOk')
                  : t('settings.maintenance.statusCritical'),
                version: report.health.fastCheck?.schemaVersion ?? 'n/d',
                ms: report.health.fastCheck?.durationMs.toFixed(0) ?? '0',
              })}
            </dd>
          </div>
          <div data-testid="maintenance-report-quota">
            <dt>quotaCheck</dt>
            <dd>
              {report.health.quotaCheck?.fillRatio != null
                ? t('settings.maintenance.reportQuota', {
                    percent: Math.round(report.health.quotaCheck.fillRatio * 100),
                  })
                : t('settings.maintenance.reportQuotaUnavailable')}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
