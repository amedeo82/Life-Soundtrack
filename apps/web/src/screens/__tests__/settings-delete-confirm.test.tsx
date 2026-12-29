import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { countListens, openDb, type LifeSoundtrackDB } from '@core/db';
import type { ListenEvent } from '@core/schema';
import { i18n } from '../../i18n';
import { SettingsScreen } from '../SettingsScreen';

/**
 * Test della doppia conferma della cancellazione totale (Story 5.2,
 * `27§C` e §Test): la parola chiave sbagliata **non** cancella; quella
 * giusta cancella e riporta l'app allo stato vuoto.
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
    id: `le-confirm-${listenSeq}`,
    eventKey: `spotify:ek-confirm-${listenSeq}`,
    platform: 'spotify',
    importId: 'imp-confirm',
    timestamp: 1710523800000 + listenSeq * 1000,
    startedAt: 1710523555000 + listenSeq * 1000,
    durationMs: 245000,
    trackId: 'track-confirm-1',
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

describe('SettingsScreen — doppia conferma della cancellazione (Story 5.2)', () => {
  let dbName: string;
  let onDataErased: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    await i18n.changeLanguage('it');
    listenSeq = 0;
    onDataErased = vi.fn();
    dbName = `ls-test-confirm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const db = await openDb(dbName);
    openDbs.push(db);
    await db.listens.bulkPut([makeListenEvent(), makeListenEvent()]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cleanup();
    await Promise.all(openDbs.splice(0).map((db) => db.delete()));
  });

  function renderScreen() {
    return render(
      <I18nextProvider i18n={i18n}>
        <SettingsScreen dbName={dbName} onOpenAbout={vi.fn()} onDataErased={onDataErased} />
      </I18nextProvider>,
    );
  }

  /** Arriva al passo della parola chiave (modal 1 → Continua). */
  function openKeywordStep() {
    fireEvent.click(screen.getByTestId('data-delete-all'));
    expect(screen.getByTestId('data-delete-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('data-delete-continue'));
    expect(screen.getByTestId('data-delete-keyword')).toBeInTheDocument();
  }

  async function countListensInDb(): Promise<number> {
    const db = await openDb(dbName);
    openDbs.push(db);
    return countListens(db);
  }

  it('il modal 1 chiede la conferma e si può annullare senza toccare i dati', async () => {
    renderScreen();
    fireEvent.click(screen.getByTestId('data-delete-all'));

    expect(screen.getByTestId('data-delete-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('data-delete-cancel'));

    expect(screen.queryByTestId('data-delete-modal')).not.toBeInTheDocument();
    expect(await countListensInDb()).toBe(2);
    expect(onDataErased).not.toHaveBeenCalled();
  });

  it('la parola chiave sbagliata NON cancella', async () => {
    renderScreen();
    openKeywordStep();

    fireEvent.change(screen.getByTestId('data-delete-keyword'), {
      target: { value: 'ELIMINAAA' },
    });
    fireEvent.click(screen.getByTestId('data-delete-confirm'));

    // Nessun dato cancellato, nessun ritorno allo stato vuoto.
    await waitFor(() =>
      expect(screen.getByTestId('data-delete-wrong-keyword')).toBeInTheDocument(),
    );
    expect(await countListensInDb()).toBe(2);
    expect(onDataErased).not.toHaveBeenCalled();
  });

  it('la parola chiave giusta cancella tutto e notifica la shell', async () => {
    renderScreen();
    openKeywordStep();

    fireEvent.change(screen.getByTestId('data-delete-keyword'), {
      target: { value: 'ELIMINA' },
    });
    fireEvent.click(screen.getByTestId('data-delete-confirm'));

    await waitFor(() => expect(onDataErased).toHaveBeenCalledTimes(1));
    expect(await countListensInDb()).toBe(0);
    expect(screen.getByTestId('data-status-info')).toHaveTextContent(
      'Tutti i dati sono stati cancellati',
    );
  });

  it('annullare al passo della parola chiave non cancella nulla', async () => {
    renderScreen();
    openKeywordStep();

    fireEvent.click(screen.getByTestId('data-delete-cancel'));

    expect(screen.queryByTestId('data-delete-modal')).not.toBeInTheDocument();
    expect(await countListensInDb()).toBe(2);
    expect(onDataErased).not.toHaveBeenCalled();
  });
});
