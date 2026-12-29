/**
 * Schermata Impostazioni (⑬) — Story 5.1 (privacy, pagina dati, manutenzione)
 * e Story 5.2 (sezione Dati: export, purge e cancellazione totale).
 *
 * Espone tutti i campi di `PrivacySettings`, la pagina «Come trattiamo i tuoi
 * dati» in cinque blocchi, la scelta della lingua e la manutenzione reale del
 * database. Export, purge e cancellazione totale vivono in `DataPanel`.
 */
import { useCallback, useState } from 'react';
import type { PrivacySettings, ScrobbleHubId } from '@core/schema';
import { openDb, purgeScrobbleQueue } from '@core/db';
import { useLanguage, useT, setLanguage } from '../i18n';
import {
  DEFAULT_PRIVACY,
  loadPrivacy,
  resetPrivacy,
  savePrivacy,
} from '../onboarding/PrivacySettings';
import { DataPanel } from '../components/DataPanel';
import { MaintenancePanel } from '../components/MaintenancePanel';
import { useDbHealth } from '../hooks/useDbHealth';
import type { AppLanguage } from '../i18n/detector';

export interface SettingsScreenProps {
  /** Database locale su cui operare (default: quello dell'utente). */
  readonly dbName?: string | undefined;
  /** Apre Informazioni, licenza e offerta del sorgente. */
  readonly onOpenAbout: () => void;
  /**
   * Notifica la shell che i dati sono stati cancellati (Story 5.2, 27§C):
   * l'app torna allo stato vuoto (⑭). In demo mode la shell non lo passa.
   */
  readonly onDataErased?: (() => void) | undefined;
}

type BooleanPrivacyKey = Exclude<keyof PrivacySettings, 'scrobbleHubs'>;

const BOOLEAN_TOGGLES: readonly {
  readonly key: BooleanPrivacyKey;
  readonly label: string;
  readonly description: string;
}[] = [
  {
    key: 'retainIp',
    label: 'settings.privacy.retainIp',
    description: 'settings.privacy.retainIpDesc',
  },
  {
    key: 'retainCountry',
    label: 'settings.privacy.retainCountry',
    description: 'settings.privacy.retainCountryDesc',
  },
  {
    key: 'retainCity',
    label: 'settings.privacy.retainCity',
    description: 'settings.privacy.retainCityDesc',
  },
  {
    key: 'retainDeviceType',
    label: 'settings.privacy.retainDeviceType',
    description: 'settings.privacy.retainDeviceTypeDesc',
  },
  {
    key: 'retainDeviceDetail',
    label: 'settings.privacy.retainDeviceDetail',
    description: 'settings.privacy.retainDeviceDetailDesc',
  },
  {
    key: 'deriveContext',
    label: 'settings.privacy.deriveContext',
    description: 'settings.privacy.deriveContextDesc',
  },
  {
    key: 'enrichMetadata',
    label: 'settings.privacy.enrich',
    description: 'settings.privacy.enrichDesc',
  },
  {
    key: 'carDetectionConsent',
    label: 'settings.privacy.carDetection',
    description: 'settings.privacy.carDetectionDesc',
  },
  {
    key: 'syncCloud',
    label: 'settings.privacy.syncCloud',
    description: 'settings.privacy.syncCloudDesc',
  },
];

const HUBS: readonly ScrobbleHubId[] = ['lastfm', 'listenbrainz'];
const PRIVACY_BLOCKS = ['local', 'scrobbling', 'lifecycle', 'code', 'notDone'] as const;

export function SettingsScreen({ dbName, onOpenAbout, onDataErased }: SettingsScreenProps) {
  const t = useT();
  const language = useLanguage();
  const [privacy, setPrivacy] = useState<PrivacySettings>(() => loadPrivacy());
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'error'>('idle');
  const dbHealth = useDbHealth(dbName);

  /**
   * Cancellazione totale (Story 5.2, 27§C): oltre alle tabelle del database,
   * la cancellazione azzera anche le impostazioni privacy in localStorage
   * (`09§6.1`: wipe IndexedDB + localStorage) — dopo la cancellazione l'app
   * torna allo stato vuoto e l'onboarding riparte dai default.
   *
   * In demo mode `onDataErased` non arriva (la shell non lo passa): le
   * impostazioni privacy dell'utente non si toccano, il database demo è
   * usa-e-getta.
   */
  const handleDataErased = useCallback(() => {
    if (!onDataErased) return;
    resetPrivacy();
    setPrivacy({ ...DEFAULT_PRIVACY });
    onDataErased();
  }, [onDataErased]);

  const persist = (next: PrivacySettings) => {
    setPrivacy(next);
    setSaveState(savePrivacy(next) ? 'saved' : 'error');
  };

  const updateBoolean = (key: BooleanPrivacyKey, value: boolean) => {
    persist({ ...privacy, [key]: value });
  };

  const updateHub = async (hub: ScrobbleHubId, enabled: boolean) => {
    const scrobbleHubs = enabled
      ? [...new Set([...privacy.scrobbleHubs, hub])]
      : privacy.scrobbleHubs.filter((current) => current !== hub);
    persist({ ...privacy, scrobbleHubs });
    if (enabled) return;

    try {
      const database = await openDb(dbName);
      try {
        await purgeScrobbleQueue(database, hub);
      } finally {
        database.close();
      }
    } catch {
      setSaveState('error');
    }
  };

  return (
    <main className="screen settings" data-testid="settings-screen">
      <h1>{t('settings.title')}</h1>

      <section className="settings__section" aria-labelledby="settings-privacy-title">
        <h2 id="settings-privacy-title">{t('settings.privacy')}</h2>
        <div className="settings__toggles">
          {BOOLEAN_TOGGLES.map((toggle) => {
            const inputId = `settings-privacy-${toggle.key}`;
            const descriptionId = `${inputId}-description`;
            return (
              <div className="settings__toggle" key={toggle.key}>
                <label htmlFor={inputId}>
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={privacy[toggle.key]}
                    aria-describedby={descriptionId}
                    data-testid={`privacy-toggle-${toggle.key}`}
                    onChange={(event) => updateBoolean(toggle.key, event.target.checked)}
                  />
                  <span>{t(toggle.label)}</span>
                </label>
                <p id={descriptionId}>{t(toggle.description)}</p>
              </div>
            );
          })}
        </div>

        <fieldset className="settings__hubs">
          <legend>{t('settings.scrobble.title')}</legend>
          <p>{t('settings.scrobble.hint')}</p>
          {HUBS.map((hub) => {
            const inputId = `settings-scrobble-${hub}`;
            const descriptionId = `${inputId}-description`;
            const hubName = t(
              hub === 'lastfm'
                ? 'settings.scrobble.hubLastfm'
                : 'settings.scrobble.hubListenbrainz',
            );
            return (
              <div className="settings__toggle" key={hub}>
                <label htmlFor={inputId}>
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={privacy.scrobbleHubs.includes(hub)}
                    aria-describedby={descriptionId}
                    data-testid={`privacy-hub-${hub}`}
                    onChange={(event) => {
                      void updateHub(hub, event.target.checked);
                    }}
                  />
                  <span>{hubName}</span>
                </label>
                <p id={descriptionId}>{t('settings.privacy.scrobbleHubDesc', { hub: hubName })}</p>
              </div>
            );
          })}
        </fieldset>
        <div aria-live="polite" role="status" data-testid="privacy-save-state">
          {saveState === 'saved' && t('settings.privacy.saved')}
          {saveState === 'error' && <span role="alert">{t('settings.privacy.saveError')}</span>}
        </div>
      </section>

      <DataPanel dbName={dbName} onDataErased={onDataErased ? handleDataErased : undefined} />

      <section className="settings__section" aria-labelledby="settings-privacy-page-title">
        <h2 id="settings-privacy-page-title">{t('settings.privacyPage.title')}</h2>
        <p>{t('settings.privacyPage.intro')}</p>
        <div className="settings__privacy-page">
          {PRIVACY_BLOCKS.map((block) => (
            <article key={block} data-testid={`privacy-data-block-${block}`}>
              <h3>{t(`settings.privacyPage.blocks.${block}.title`)}</h3>
              <p>{t(`settings.privacyPage.blocks.${block}.body`)}</p>
              {block === 'code' && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  data-testid="settings-about-link"
                  onClick={onOpenAbout}
                >
                  {t('settings.privacyPage.aboutLink')}
                </button>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="settings__section" aria-labelledby="settings-preferences-title">
        <h2 id="settings-preferences-title">{t('settings.preferences')}</h2>
        <label htmlFor="settings-language">{t('settings.prefs.language')}</label>
        <select
          id="settings-language"
          value={language}
          onChange={(event) => {
            void setLanguage(event.target.value as AppLanguage);
          }}
        >
          <option value="it">Italiano</option>
          <option value="en">English</option>
        </select>
      </section>

      <MaintenancePanel
        health={dbHealth}
        runHealthCheck={dbHealth.runHealthCheck}
        dbName={dbName}
      />
    </main>
  );
}
