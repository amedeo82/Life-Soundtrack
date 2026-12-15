import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { openDb, runHealthCheck, type LifeSoundtrackDB } from '@core/db';
import { i18n } from '../../i18n';
import { MaintenancePanel } from '../MaintenancePanel';

describe('MaintenancePanel — funzioni reali di manutenzione (Story 5.1)', () => {
  let database: LifeSoundtrackDB;
  let dbName: string;

  beforeEach(async () => {
    dbName = `ls-maintenance-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    database = await openDb(dbName);
    await i18n.changeLanguage('it');
  });

  afterEach(async () => {
    cleanup();
    await database.delete();
  });

  it('esegue rekey, orphanCleanup, recount, fastCheck e quotaCheck', async () => {
    const runHealthCheckOnTestDb = () => runHealthCheck(database, 6);

    render(
      <I18nextProvider i18n={i18n}>
        <MaintenancePanel
          health={null}
          runHealthCheck={runHealthCheckOnTestDb}
          dbName={dbName}
        />
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByTestId('maintenance-run'));

    await waitFor(() => expect(screen.getByTestId('maintenance-result')).toBeTruthy());
    expect(screen.getByTestId('maintenance-report-rekey').textContent).toMatch(/0 brani/);
    expect(screen.getByTestId('maintenance-report-orphans').textContent).toMatch(/0 brani/);
    expect(screen.getByTestId('maintenance-report-recount').textContent).toMatch(/ricalcolati/i);
    expect(screen.getByTestId('maintenance-report-fastcheck').textContent).toMatch(/schema v6/);
    expect(screen.getByTestId('maintenance-report-quota').textContent).toMatch(/disponibile/i);
  });
});
