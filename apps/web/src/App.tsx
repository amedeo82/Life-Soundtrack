import { useEffect, useState } from 'react';
import { AppShell } from './screens/AppShell';
import { OnboardingRouter } from './onboarding/OnboardingRouter';
import { countListens, openDb } from '@core/db';
import './onboarding/onboarding.css';

/**
 * Radice dell'app — Story 3.1.
 *
 * La scelta fra **onboarding** e **app** è legata ai **dati**, non a un flag:
 * se il database contiene ascolti l'utente ha già importato e l'app si apre
 * su Home (⑥); altrimenti parte l'onboarding. Un flag in `localStorage`
 * mentirebbe dopo una cancellazione dei dati o un import su un altro
 * dispositivo.
 *
 * La stessa legatura ai dati governa il ritorno allo stato vuoto dopo la
 * cancellazione totale (Story 5.2, `27§C`): `deleteAll` svuota le tabelle e
 * `onDataErased` porta `mode` a `'onboarding'` senza reload.
 */
export function App() {
  const [mode, setMode] = useState<'checking' | 'onboarding' | 'app'>('checking');

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const db = await openDb();
        const listens = await countListens(db);
        if (!cancelled) setMode(listens > 0 ? 'app' : 'onboarding');
      } catch {
        if (!cancelled) setMode('onboarding');
      }
    };
    void check();
    return () => {
      cancelled = true;
    };
  }, []);

  if (mode === 'checking') {
    return <main className="onboarding-shell" aria-busy="true" />;
  }

  if (mode === 'app') {
    return <AppShell onDataErased={() => setMode('onboarding')} />;
  }

  return <OnboardingRouter onComplete={() => setMode('app')} />;
}
