import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../i18n';
import { DEFAULT_PRIVACY } from '../../onboarding/PrivacySettings';
import { SettingsScreen } from '../SettingsScreen';

const BOOLEAN_KEYS = [
  'retainIp',
  'retainCountry',
  'retainCity',
  'retainDeviceType',
  'retainDeviceDetail',
  'deriveContext',
  'enrichMetadata',
  'carDetectionConsent',
  'syncCloud',
] as const;
const HUBS = ['lastfm', 'listenbrainz'] as const;
const PRIVACY_BLOCKS = ['local', 'scrobbling', 'lifecycle', 'code', 'notDone'] as const;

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

describe('SettingsScreen — privacy e pagina dati (Story 5.1)', () => {
  beforeEach(async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    await i18n.changeLanguage('it');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    cleanup();
  });

  it('espone tutti i toggle di PrivacySettings con una descrizione', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <SettingsScreen onOpenAbout={vi.fn()} />
      </I18nextProvider>,
    );

    for (const key of BOOLEAN_KEYS) {
      const input = screen.getByTestId(`privacy-toggle-${key}`);
      const descriptionId = input.getAttribute('aria-describedby');
      expect(descriptionId).toBeTruthy();
      expect(document.getElementById(descriptionId!)).toBeTruthy();
    }

    for (const hub of HUBS) {
      const input = screen.getByTestId(`privacy-hub-${hub}`);
      const descriptionId = input.getAttribute('aria-describedby');
      expect(descriptionId).toBeTruthy();
      expect(document.getElementById(descriptionId!)).toBeTruthy();
    }
  });

  it('applica i default del contratto privacy', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <SettingsScreen onOpenAbout={vi.fn()} />
      </I18nextProvider>,
    );

    for (const key of BOOLEAN_KEYS) {
      expect((screen.getByTestId(`privacy-toggle-${key}`) as HTMLInputElement).checked).toBe(
        DEFAULT_PRIVACY[key],
      );
    }
    for (const hub of HUBS) {
      expect((screen.getByTestId(`privacy-hub-${hub}`) as HTMLInputElement).checked).toBe(false);
    }
  });

  it('persiste il cambio di un toggle senza resettare gli altri campi', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <SettingsScreen onOpenAbout={vi.fn()} />
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByTestId('privacy-toggle-retainIp'));
    fireEvent.click(screen.getByTestId('privacy-hub-lastfm'));

    const stored = JSON.parse(localStorage.getItem('ls:privacy') ?? '{}');
    expect(stored.retainIp).toBe(true);
    expect(stored.retainCountry).toBe(true);
    expect(stored.scrobbleHubs).toEqual(['lastfm']);
    expect(screen.getByTestId('privacy-save-state').textContent).toMatch(/salvata/i);
  });

  it('mostra i cinque blocchi della pagina dati e raggiunge About', () => {
    const onOpenAbout = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <SettingsScreen onOpenAbout={onOpenAbout} />
      </I18nextProvider>,
    );

    for (const block of PRIVACY_BLOCKS) {
      expect(screen.getByTestId(`privacy-data-block-${block}`)).toBeTruthy();
    }
    fireEvent.click(screen.getByTestId('settings-about-link'));
    expect(onOpenAbout).toHaveBeenCalledTimes(1);
  });
});
