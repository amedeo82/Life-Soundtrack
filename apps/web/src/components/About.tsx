/**
 * Schermata "Informazioni / About" — issue #202 (AGPL-3.0 §13).
 *
 * Offre in-product la licenza, l'offerta del sorgente corrispondente e le
 * attribuzioni di terze parti. È montata dalla shell come sottopagina delle
 * Impostazioni (Story 5.1), quindi l'offerta è raggiungibile nell'app reale.
 */

import { useT } from '../i18n';
import { version as appVersion } from '../../package.json';

export interface AboutProps {
  /** Ritorna alle Impostazioni. */
  readonly onClose?: (() => void) | undefined;
}

const LICENSE_URL = 'https://github.com/amedeo82/Life-Soundtrack/blob/main/LICENSE';
const NOTICE_URL = 'https://github.com/amedeo82/Life-Soundtrack/blob/main/NOTICE';

export function About({ onClose }: AboutProps) {
  const t = useT();
  return (
    <main
      className="screen about"
      role="document"
      aria-label={t('about.title')}
      data-testid="about-screen"
    >
      <div className="about__card">
        <h1>{t('about.title')}</h1>
        <p className="mono small">{t('about.version', { version: appVersion })}</p>

        <section className="settings__section">
          <h2>{t('about.license')}</h2>
          <p>{t('about.licenseText')}</p>
          <p>
            {t('about.fullLicense')}{' '}
            <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer">
              LICENSE
            </a>{' '}
            (GNU Affero General Public License v3.0).
          </p>
        </section>

        <section className="settings__section">
          <h2>{t('about.sourceOffer')}</h2>
          <p data-testid="about-source-offer">{t('about.sourceOfferText')}</p>
          <p>
            Repository:{' '}
            <a
              href="https://github.com/amedeo82/Life-Soundtrack"
              target="_blank"
              rel="noopener noreferrer"
            >
              https://github.com/amedeo82/Life-Soundtrack
            </a>{' '}
            {t('about.releaseSource')}
          </p>
        </section>

        <section className="settings__section">
          <h2>{t('about.notice')}</h2>
          <p>{t('about.noticeText')}</p>
          <p>
            {t('about.file')}{' '}
            <a href={NOTICE_URL} target="_blank" rel="noopener noreferrer">
              NOTICE
            </a>
            .
          </p>
        </section>

        <div className="onboarding-actions">
          <button
            type="button"
            className="btn btn-ghost"
            data-testid="about-close"
            onClick={onClose}
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </main>
  );
}
