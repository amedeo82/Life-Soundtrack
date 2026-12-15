import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../i18n';
import { AppShell } from '../AppShell';

describe('AppShell — Impostazioni e About raggiungibili (Story 5.1)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('it');
  });

  afterEach(() => {
    cleanup();
  });

  it('monta About dalle Impostazioni e vi può tornare', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AppShell />
      </I18nextProvider>,
    );

    expect(screen.queryByTestId('about-screen')).toBeNull();
    fireEvent.click(screen.getByTestId('nav-settings'));
    expect(screen.getByTestId('settings-screen')).toBeTruthy();
    expect(screen.getByTestId('nav-settings').getAttribute('aria-current')).toBe('page');

    fireEvent.click(screen.getByTestId('settings-about-link'));
    expect(screen.getByTestId('about-screen')).toBeTruthy();
    expect(screen.getByTestId('about-source-offer')).toBeTruthy();
    expect(screen.queryByTestId('analysis-screen')).toBeNull();

    fireEvent.click(screen.getByTestId('about-close'));
    expect(screen.getByTestId('settings-screen')).toBeTruthy();
    expect(screen.queryByTestId('about-screen')).toBeNull();
  });
});
