import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { countListens, openDb, type LifeSoundtrackDB } from '@core/db';
import type { ListenEvent } from '@core/schema';
import { i18n } from '../../i18n';
import { SettingsScreen } from '../SettingsScreen';

/**
 * Test della sezione Dati di Impostazioni (Story 5.2,
 * `27-PRIVACY-DATA-SETTINGS.md` §Test): i pulsanti di export/purge/delete
 * sono presenti e **prominenti**; il download produce un file; dopo
 * `deleteAll` l'app è nello stato vuoto (`onDataErased` notifica la shell).
 */

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  };
}

let listenSeq = 0;

function makeListenEvent(overrides: Partial<ListenEvent> = {}): ListenEvent {
  listenSeq += 1;
  return {
    id: `le-test-${listenSeq}`,
    eventKey: `spotify:ek-test-${listenSeq}`,
    platform: 'spotify',
    importId: 'imp-test',
    timestamp: 1710523800000 + listenSeq * 1000,
    startedAt: 1710523555000 + listenSeq * 1000,
    durationMs: 245000,
    trackId: 'track-test-1',
    completed: true,
    skipped: false,
    shuffle: null,
    offline: null,
    incognito: null,
    reasonStart: null,
    reasonEnd: null,
    deviceType: 'mobile',
    deviceDetail: null,
    ip: null,
    country: 'IT',
    city: null,
    citySource: null,
    cityConfidence: null,
    day: '2024-03-15',
    ...overrides,
  };
}

const openDbs: LifeSoundtrackDB[] = [];

async function seedDb(name: string, listens: ListenEvent[]): Promise<LifeSoundtrackDB> {
  const db = await openDb(name);
  openDbs.push(db);
  if (listens.length > 0) {
    await db.listens.bulkPut(listens);
  }
  return db;
}

async function deleteAllTestDbs(): Promise<void> {
  await Promise.all(openDbs.splice(0).map((db) => db.delete()));
}

describe('SettingsScreen — sezione Dati (Story 5.2)', () => {
  let dbName: string;
  let capturedBlob: Blob | null;
  let capturedAnchor: HTMLAnchorElement | null;
  let onDataErased: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    await i18n.changeLanguage('it');
    listenSeq = 0;
    capturedBlob = null;
    capturedAnchor = null;
    onDataErased = vi.fn();
    dbName = `ls-test-data-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // jsdom non implementa object URL né la navigazione dell'anchor: li
    // intercettiamo e catturiamo blob e attributo `download`.
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn((blob: Blob) => {
          capturedBlob = blob;
          return 'blob:mock-url';
        }),
        revokeObjectURL: vi.fn(),
      }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      // Al momento del click l'anchor è ancora nel DOM (viene rimosso dopo):
      // è l'unico `a[download]` del documento, quindi si cattura da lì.
      capturedAnchor = document.querySelector<HTMLAnchorElement>('a[download]');
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cleanup();
    await deleteAllTestDbs();
  });

  function renderScreen() {
    return render(
      <I18nextProvider i18n={i18n}>
        <SettingsScreen dbName={dbName} onOpenAbout={vi.fn()} onDataErased={onDataErased} />
      </I18nextProvider>,
    );
  }

  it('espone i cinque pulsanti di export/purge/delete in modo prominente', () => {
    renderScreen();

    const panel = screen.getByTestId('data-panel');
    for (const testId of [
      'data-export-json',
      'data-export-csv',
      'data-purge-ip',
      'data-purge-insights',
      'data-delete-all',
    ]) {
      const button = screen.getByTestId(testId);
      expect(button.closest('[data-testid="data-panel"]')).toBe(panel);
      expect(button).toBeEnabled();
    }
  });

  it('«Esporta tutto (JSON)» produce un file JSON e avvisa se contiene IP', async () => {
    await seedDb(dbName, [makeListenEvent({ ip: '203.0.113.7' }), makeListenEvent({ ip: null })]);
    renderScreen();

    fireEvent.click(screen.getByTestId('data-export-json'));

    // Il download produce un file (27§Test): il Blob è JSON e il nome segue
    // il contratto `life-soundtrack-export-<data>.json`. Il contenuto del
    // file (tabelle + manifest) è coperto dai test core in ambiente node.
    await waitFor(() => expect(screen.getByTestId('data-status-warning')).toBeInTheDocument());
    expect(capturedBlob?.type).toBe('application/json');
    expect(capturedBlob!.size).toBeGreaterThan(0);
    expect(capturedAnchor?.download).toMatch(/^life-soundtrack-export-\d{4}-\d{2}-\d{2}\.json$/);
    // D-27.3: l'utente sa che il file contiene IP prima di condividerlo.
  });

  it('«Esporta tutto (JSON)» senza IP non mostra il warning', async () => {
    await seedDb(dbName, [makeListenEvent({ ip: null })]);
    renderScreen();

    fireEvent.click(screen.getByTestId('data-export-json'));

    await waitFor(() => expect(screen.getByTestId('data-status-info')).toBeInTheDocument());
    expect(capturedBlob?.type).toBe('application/json');
    expect(screen.queryByTestId('data-status-warning')).not.toBeInTheDocument();
  });

  it('«Esporta ascolti (CSV)» produce un file CSV', async () => {
    await seedDb(dbName, [makeListenEvent()]);
    renderScreen();

    fireEvent.click(screen.getByTestId('data-export-csv'));

    await waitFor(() => expect(capturedBlob).not.toBeNull());
    expect(capturedBlob?.type).toBe('text/csv');
    expect(capturedBlob!.size).toBeGreaterThan(0);
    expect(capturedAnchor?.download).toMatch(/^life-soundtrack-listens-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it('«Purga indirizzi IP» dice quante righe ha toccato', async () => {
    await seedDb(dbName, [
      makeListenEvent({ ip: '203.0.113.7' }),
      makeListenEvent({ ip: '198.51.100.4' }),
      makeListenEvent({ ip: null }),
    ]);
    renderScreen();

    fireEvent.click(screen.getByTestId('data-purge-ip'));

    await waitFor(() => expect(screen.getByTestId('data-status-info')).toBeInTheDocument());
    expect(screen.getByTestId('data-status-info')).toHaveTextContent('2 ascolti bonificati');

    const db = await openDb(dbName);
    openDbs.push(db);
    const ips = await db.listens.toArray();
    expect(ips.every((listen) => listen.ip === null)).toBe(true);
  });

  it('«Purga insight» dice quanti insight ha eliminato', async () => {
    const db = await seedDb(dbName, []);
    await db.insights.bulkPut([
      {
        id: 'ins-1',
        type: 'mood_day',
        periodStart: 1710460800000,
        periodEnd: 1710547200000,
        payload: { kind: 'mood', mood: 'happy', avgValence: 0.6, avgEnergy: 0.5, eventCount: 3 },
        confidence: 0.8,
        derivedVersion: 'test',
        status: 'confirmed',
        userNote: null,
        createdAt: 1710547200000,
      },
    ]);
    renderScreen();

    fireEvent.click(screen.getByTestId('data-purge-insights'));

    await waitFor(() => expect(screen.getByTestId('data-status-info')).toBeInTheDocument());
    expect(screen.getByTestId('data-status-info')).toHaveTextContent('1 insight eliminato');
  });

  it("dopo la cancellazione con parola chiave l'app è nello stato vuoto", async () => {
    await seedDb(dbName, [makeListenEvent(), makeListenEvent()]);
    renderScreen();

    fireEvent.click(screen.getByTestId('data-delete-all'));
    fireEvent.click(screen.getByTestId('data-delete-continue'));
    fireEvent.change(screen.getByTestId('data-delete-keyword'), {
      target: { value: 'ELIMINA' },
    });
    fireEvent.click(screen.getByTestId('data-delete-confirm'));

    // Ritorno allo stato vuoto (⑭): la shell viene notificata, senza reload.
    await waitFor(() => expect(onDataErased).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('data-status-info')).toHaveTextContent(
      'Tutti i dati sono stati cancellati',
    );

    const db = await openDb(dbName);
    openDbs.push(db);
    expect(await countListens(db)).toBe(0);
    expect(db.isOpen()).toBe(true);
  });
});
