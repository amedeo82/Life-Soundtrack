import type { HttpClient, HttpRequestInit, HttpResponse } from './types';

/**
 * Il client HTTP su `fetch` — l'implementazione della porta `HttpClient`
 * (`types.ts`).
 *
 * Il **provider non chiama `fetch`**: chiama la porta, e questa
 * implementazione la realizza. È il modo in cui il lookup MusicBrainz
 * raggiunge la rete (`28§13.3`, T4.2.9).
 *
 * Sta nel **core** e non in `apps/web` come diceva la specifica: le app non
 * possono importare i tipi del core (i `types` del subpath risolvono su
 * `dist/`, e il `typecheck` di `@ls/web` gira **prima** del `build` del core
 * — il grafo turbo ha `dependsOn: ["^build"]` solo per `build`). Il core
 * contiene già le chiamate `fetch` degli adapter: qui il limite è il
 * provider, non il package.
 *
 * Due dettagli non negoziabili:
 *
 * - gli header della risposta sono **in minuscolo**: il contratto della porta
 *   lo dichiara, e `parseRetryAfterMs` legge `headers['retry-after']`;
 * - un errore di rete **propaga** come eccezione: è il provider a tradurlo
 *   in `error: 'network'` (`28§12.3`).
 */

/** Le opzioni del client. */
export interface FetchHttpClientOptions {
  /** L'implementazione di `fetch` (sovrascrivibile per i test). */
  readonly fetchImpl?: typeof fetch;
}

/**
 * Crea il client HTTP su `fetch`.
 *
 * @param options - le opzioni.
 * @returns il client.
 */
export function createFetchHttpClient(options: FetchHttpClientOptions = {}): HttpClient {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== 'function') {
    throw new Error('createFetchHttpClient: nessun fetch disponibile');
  }

  return {
    async request(url: string, init?: HttpRequestInit): Promise<HttpResponse> {
      const response = await doFetch(url, {
        method: init?.method ?? 'GET',
        ...(init?.headers ? { headers: init.headers } : {}),
        ...(init?.body ? { body: init.body } : {}),
        ...(init?.signal ? { signal: init.signal } : {}),
      });

      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });

      if (init?.responseType === 'binary') {
        const bytes = await response.arrayBuffer();
        return { status: response.status, headers, body: '', bytes };
      }

      const body = await response.text();
      return { status: response.status, headers, body };
    },
  };
}
