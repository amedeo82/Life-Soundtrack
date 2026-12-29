import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContextPeriod, Insight } from '../../schema';
import { deleteAll, purgeInsights } from '../dataExport';
import { countListens, purgeIp, putListens } from '../repositories';
import { setSetting } from '../settings';
import { closeAllDbs, freshDb, makeListen } from './helpers';

/**
 * Test dei purge e della cancellazione totale (Story 5.2,
 * `27-PRIVACY-DATA-SETTINGS.md` §B.4-6 e §Test): `purgeIp` azzera tutti gli
 * IP e restituisce il conteggio; `purgeInsights` svuota la tabella;
 * `deleteAll` svuota **tutte** le 15 tabelle in una transazione, e un errore
 * a metà non lascia dati parziali.
 */

function makeInsight(id: string): Insight {
  return {
    id,
    type: 'mood_day',
    periodStart: 1710460800000,
    periodEnd: 1710547200000,
    payload: {
      kind: 'mood',
      mood: 'happy',
      avgValence: 0.6,
      avgEnergy: 0.5,
      eventCount: 12,
    },
    confidence: 0.8,
    derivedVersion: 'test-1',
    status: 'confirmed',
    userNote: null,
    createdAt: 1710547200000,
  };
}

function makeContext(id: string): ContextPeriod {
  return {
    id,
    startTime: 1710460800000,
    endTime: 1710547200000,
    kind: 'home',
    country: 'IT',
    city: null,
    eventCount: 12,
    deviceTypes: ['mobile'],
    confidence: 0.9,
    derivedVersion: 'test-1',
    status: 'confirmed',
    userLabel: null,
    createdAt: 1710547200000,
  };
}

describe('purgeIp con conteggio (27§B.4)', () => {
  afterEach(closeAllDbs);

  it('azzera tutti gli IP e restituisce quante righe ha toccato', async () => {
    const db = freshDb('ls-purge-ip');
    await putListens(db, [
      makeListen({ eventKey: 'ek-1', ip: '203.0.113.7', country: 'DE' }),
      makeListen({ eventKey: 'ek-2', ip: '198.51.100.4', country: 'FR' }),
      makeListen({ eventKey: 'ek-3', ip: null, country: 'IT' }),
    ]);

    const touched = await purgeIp(db);

    expect(touched).toBe(2);
    const first = await db.listens.get('ek-1');
    const third = await db.listens.get('ek-3');
    // Il country derivato resta conservato (privacy-by-design, 02§3.8).
    expect(first?.ip).toBeNull();
    expect(first?.country).toBe('DE');
    expect(third?.ip).toBeNull();
  });

  it('restituisce 0 quando non ci sono IP da bonificare', async () => {
    const db = freshDb('ls-purge-ip-none');
    await putListens(db, [makeListen({ eventKey: 'ek-1', ip: null })]);
    expect(await purgeIp(db)).toBe(0);
  });
});

describe('purgeInsights (27§B.5)', () => {
  afterEach(closeAllDbs);

  it('svuota la tabella insights e restituisce il conteggio', async () => {
    const db = freshDb('ls-purge-insights');
    await db.insights.bulkPut([makeInsight('ins-1'), makeInsight('ins-2')]);

    const removed = await purgeInsights(db);

    expect(removed).toBe(2);
    expect(await db.insights.count()).toBe(0);
  });

  it('non tocca le tabelle dei dati di ascolto', async () => {
    const db = freshDb('ls-purge-insights-keeps');
    await putListens(db, [makeListen({ eventKey: 'ek-1' })]);
    await db.insights.bulkPut([makeInsight('ins-1')]);

    await purgeInsights(db);

    expect(await countListens(db)).toBe(1);
  });
});

describe('deleteAll (27§B.6, D-27.1)', () => {
  afterEach(closeAllDbs);

  it('svuota tutte le 15 tabelle in una transazione', async () => {
    const db = freshDb('ls-delete-all');
    await putListens(db, [makeListen({ eventKey: 'ek-1' }), makeListen({ eventKey: 'ek-2' })]);
    await setSetting(db, 'app.timezone', 'Europe/Rome');
    await db.insights.bulkPut([makeInsight('ins-1')]);
    await db.contexts.bulkPut([makeContext('ctx-1')]);

    await deleteAll(db);

    // Dopo deleteAll: countListens === 0 (AC 27§Acceptance) e ogni tabella vuota.
    expect(await countListens(db)).toBe(0);
    for (const table of db.tables) {
      expect(await table.count()).toBe(0);
    }
    // L'app resta viva: il database esiste ed è utilizzabile (non db.delete()).
    expect(db.isOpen()).toBe(true);
  });

  it('un errore a metà transazione non lascia dati parziali', async () => {
    const db = freshDb('ls-delete-all-atomic');
    await putListens(db, [makeListen({ eventKey: 'ek-1' }), makeListen({ eventKey: 'ek-2' })]);
    await db.insights.bulkPut([makeInsight('ins-1')]);

    // `contexts` è l'ultima tabella dello schema: le 14 precedenti vengono
    // svuotate dentro la transazione, poi il fallimento la fa abortire.
    // IndexedDB fa rollback: nessun dato parziale deve restare.
    // Lo spy va sull'istanza di `db.tables` (Dexie tiene cache distinte tra
    // `db.contexts` e `db._allTables`, e `deleteAll` itera `db.tables`).
    const contextsTable = db.tables.find((table) => table.name === 'contexts');
    vi.spyOn(contextsTable!, 'clear').mockRejectedValue(new Error('failure iniettata'));

    await expect(deleteAll(db)).rejects.toThrow('failure iniettata');

    expect(await countListens(db)).toBe(2);
    expect(await db.insights.count()).toBe(1);
  });
});
