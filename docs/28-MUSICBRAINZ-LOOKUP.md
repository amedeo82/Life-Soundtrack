# 28 — Lookup MusicBrainz (query, matching, cache, persistenza)

> Status: 🟢 **APPROVED** · Versione 1.0 · **Ratificata** dal project owner il 2026-12-04 (Sessione 111, issue #339) · Prima stesura: Sessione 109 (2026-12-04, issue #331)
> Issue: **#331** (stesura, chiusa) · **#339** (ratifica) · **#245** (implementazione della Story 4.2, `agent-ready` dal 2026-12-04)
> Story: **4.2 — MusicBrainz lookup** (`11-BACKLOG.md`)
> Spec collegata a: `02-DATA-SCHEMA.md` §3.3, §5, §6 · `05-ARCHITECTURE.md` §6, §6.1, §6.2 · `09-PRIVACY-SECURITY.md` §3.1, §3.3, §4 · `10-TESTING.md` §2, §8 · `12-DEVOPS.md` §2.1 · `14-GLOSSARY.md` · `21-AUDIO-FEATURES.md` §7.1, §7.2, §10, §11 · `24-ARTWORK-ENRICHMENT.md` · `03-ADAPTERS/lastfm.md`, `03-ADAPTERS/listenbrainz.md`
> Precedente di struttura: `21-AUDIO-FEATURES.md` (una pipeline di arricchimento), `24-ARTWORK-ENRICHMENT.md` (una cascata con fonti esterne)
> **Decisioni ratificate**: **D-MB.1 … D-MB.14** (§3) — ratificate dal project owner il 2026-12-04 (Sessione 111, issue #339): da questo momento sono **vincolanti** per l'implementazione della Story 4.2

---

## 1. Il problema e il perimetro

La Story 4.2 ha **tre** acceptance criteria, tutti generici:

```
- [ ] Lookup per track name + artist
- [ ] Cache locale MBID
- [ ] Rispetto rate limit MB (1 req/s)
```

Dietro quelle tre righe manca tutto ciò che rende un lookup **utilizzabile**: il
provider, la forma della query, il criterio che decide se un risultato è *il
brano giusto*, la cache (positiva **e** negativa), la persistenza, i generi,
gli errori, l'integrazione con la pipeline, i test.

La ragione per cui la story esiste è che **senza identificativi MusicBrainz il
catalogo resta un elenco di stringhe**:

| Conseguenza | Dove si vede |
|-------------|--------------|
| La dedup non può salire da `fuzzy:` a `isrc:`/`mbid:` | `02§5` (DEDUP-1/2) |
| Il ramo AcousticBrainz della pipeline audio non parte mai | `21§7.1` («la Story 4.2 è il prerequisito») |
| `track.genres` resta vuoto: le firme delle ere sono prive di genere | `04§5` (EraDetector) |
| Il ramo MusicBrainz Cover Art Archive dell'artwork non parte | `24` §2 (il codice, però, gli passa un MBID sbagliato: §2.7) |

**Perimetro di questa spec**: il contratto del provider di lookup, la query e
la sequenza di richieste, il criterio di matching, la cache, la persistenza
(`Track.mbid`, `Track.isrc`, `Track.genres`, `Artist.mbid`, `Album.mbid`), i
generi, il rate limiting e gli errori, la privacy e la rete, l'integrazione con
la pipeline esistente, i test e i fixture, e gli acceptance criteria
**riscritti** della Story 4.2.

**Fuori perimetro** (dichiarato, non dimenticato):

- **la UI**: le schermate di arricchimento sono materia delle tranche UI; qui
  si dichiarano solo gli stati e le chiavi i18n (§15);
- **il proxy**: nessun server opzionale (contro `ADR-0002`, local-first);
- **il `User-Agent`**: il browser non può impostarlo (§11.4) — il limite è
  dichiarato, non aggirato;
- **il release-group**: l'identificatore del *gruppo* di album non serve a
  nessun consumo del progetto;
- **l'UPC**: la risposta del lookup non lo contiene (§7.3);
- **i generi dell'artista**: «Queen» non è un genere, e un genere di artista
  entrerebbe nella firma dell'era come se fosse il genere dei brani (§8.2);
- **la correzione del codice dell'artwork**: è un difetto separato (§2.7, issue **#337**), che
  questa spec rende sanabile ma non corregge da sola;
- **i mood-by-genere**: non esistono (`21§8.2`, D-A.6) — i generi servono
  all'EraDetector e alla tab «Generi» di Esplora, **non** al mood tracker.

---

## 2. Le premesse: fatti verificati, non opinioni

Le premesse sono state misurate **il 2026-12-04** contro l'API pubblica
(`https://musicbrainz.org/ws/2`) e lette nel codice del repository. Ogni
decisione di §3 poggia su una di queste.

### 2.1 L'host canonico è `musicbrainz.org/ws/2`

| Host | Risposta misurata | Verdetto |
|------|-------------------|----------|
| `https://musicbrainz.org/ws/2/recording?...` | `200`, `Content-Type: application/json` | ✅ host canonico (è la radice dichiarata dalla documentazione ufficiale) |
| `https://api.musicbrainz.org/ws/2/recording?...` | `500`, `Content-Type: text/plain`, body vuoto, **nessun header CORS** | ❌ non è un endpoint API |

`12§2.1` dichiara oggi `connect-src` con `https://api.musicbrainz.org` **e**
`https://*.musicbrainz.org`: il primo è un host che non serve a nulla (D-MB.1).

### 2.2 La CORS è aperta: il browser può chiamare l'API senza proxy

La risposta di `musicbrainz.org` porta `Access-Control-Allow-Origin: *`. Il
client della PWA può quindi interrogare l'API direttamente: **nessun proxy
serve** (D-MB.11). È la differenza fra Last.fm (che non emette header CORS e
ha costretto il progetto a un proxy per-utente, `03-ADAPTERS/lastfm.md` §2) e
MusicBrainz.

### 2.3 Il throttling è **503 + `Retry-After`**, non 429

La risposta misurata quando il limite per IP è superato:

```
HTTP/1.1 503 Service Temporarily Unavailable
Retry-After: 1
X-RateLimit-Zone: global
X-MB-Rate-Limiter: lua
```

La documentazione ufficiale conferma: il rifiuto è un **503**, e il client
deve onorare `Retry-After`. Il codice del progetto ha già il parsers
`parseRetryAfterMs()` (`packages/core/src/enrichment/rateLimiter.ts`) e il
limiter a intervallo fisso da 1 s (`MUSICBRAINZ_MIN_INTERVAL_MS`), consegnato
con la Story 4.1 (D-AF.6): **il limiter non va riscritto, va usato**.

### 2.4 La `User-Agent` non è impostabile dal browser

MusicBrainz pretende una `User-Agent` significativa («`Application name/version
( contact-url )`»). Nel browser l'header `User-Agent` è **forbidden**: il
client non può impostarlo. È un limite reale, dichiarato in §11.4 (D-MB.11).

### 2.5 La search non restituisce né ISRC né generi

Confrontando le due risposte per lo stesso recording:

| Dato | Search | Lookup (`inc=genres+isrcs+artist-credits+releases`) |
|------|--------|--------------------------------------------------------|
| `id`, `title`, `score`, `length`, `artist-credit`, `first-release-date` | ✅ | ✅ |
| `isrcs` | ❌ (array vuoto / assente) | ✅ |
| `genres` | ❌ (nella search compaiono al massimo i **tag** degli utenti, non i generi) | ✅ (`[{name, count}]`) |
| `releases[]` | ✅ ma **senza id affidabile** | ✅ con `id`, `title`, `date`, `status` |
| `artist-credit[].artist.id` | — | ✅ (l'MBID dell'artista) |

Conseguenza: **servono due richieste per brano** (D-MB.2), e il release MBID si
può prendere solo dal **lookup** (D-MB.8).

### 2.6 Il punteggio non disambigua: `score=100` per tre recording diversi

La query `recording:"We Will Rock You" AND artist:"Queen"` (misurata) restituisce
`count=377` e i **primi tre risultati hanno tutti `score=100`**: sono tre
registrazioni diverse (la versione da studio, quella live di *Live Killers*,
quella del tour del 1979). `score=100` significa «i termini della query
corrispondono esattamente», **non** «è questo il brano dell'utente».

Il filtro decisivo deve quindi essere **lato client**, e non può essere il
punteggio (D-MB.4).

### 2.7 Il codice dell'artwork usa un recording MBID dove serve un release MBID

`Track.mbid` è dichiarato come **MusicBrainz Recording ID** (`02§3.3`, e
`packages/core/src/schema/index.ts`), ma il resolver dell'artwork chiama
`GET https://coverartarchive.org/release/{mbid}` usando il campo `mbid` della
richiesta, e il test integrato (`packages/core/src/enrichment/__tests__/artwork-persistence.test.ts`)
costruisce la richiesta con `mbid: track.mbid`. **Un recording MBID non
identifica un release**: il ramo Cover Art Archive riceve un 404 e si cade al
placeholder. È un difetto **del codice**, non della documentazione (`24` §2
chiede esplicitamente un *release* MBID): questa spec non lo corregge, ma
declara il significato di `Album.mbid` in modo che la correzione abbia una
sede (D-MB.8, issue **#337**).

### 2.8 `rekey()` promuove solo le chiavi `fuzzy:`

`packages/core/src/db/rekey.ts` seleziona i record con `canonicalKey` che
inizia per `fuzzy:`. Una track che ha già `mbid:` (per esempio importata da
ListenBrainz, `03-ADAPTERS/listenbrainz.md` §3.1.2) e che riceve l'ISRC dal
lookup **non** viene promossa a `isrc:`: resta in DEDUP-2 anche avendo l'ISRC.
La 4.2 chiude il buco (D-MB.10).

### 2.9 `searchQueries` non è una cache, e `09§4` vieta di persistere la query

| Contenitore | Verdetto |
|-------------|----------|
| `searchQueries` | Non idonea: `SearchQuery` ha `platform` (e `PlatformId` **non** include MusicBrainz), `query`, `normalized`, `timestamp`, `resultCount`, `context`: **nessun** esito, nessun MBID, nessun TTL, nessuna chiave `trackId` |
| `settings` | Idonea: chiave/valore JSON (`02§6.1`), già usata per `artwork.cursor` (D-24.3) |
| `Track` / `Artist` / `Album` | Idonei per il **risultato positivo**: `mbid`, `isrc`, `genres`, `upc`, `releaseDate` ci sono già (`02§3.3`) |

`09§4` dichiara oggi che le query di ricerca dell'arricchimento **non sono
persistenti** («No — solo nel log di rete, senza PII»). La cache della 4.2
quindi **non contiene la query**: al massimo una **fingerprint** (hash a senso
unico), mai il titolo né l'artista in chiaro (D-MB.9).

---

### 2.10 La CSP dichiarata **non** ammette l'host canonico

`12§2.1` (e il codice applicato, `apps/web/src/security/csp.ts`) dichiarano
`connect-src` con `https://api.musicbrainz.org` e `https://*.musicbrainz.org`.
Entrambe le voci sono sbagliate per l'host canonico:

- `https://api.musicbrainz.org` **non è un endpoint** (§2.1);
- `https://*.musicbrainz.org`, per la grammatica CSP, **non copre il dominio
  nudo**: il wildcard matcha i **sottodomini**, non `musicbrainz.org`.

Quindi `GET https://musicbrainz.org/ws/2/recording` — l'unica chiamata che la
4.2 deve fare — sarebbe **bloccata** dalla CSP così com'è. La dichiarazione
corretta è `https://musicbrainz.org` **esplicito e senza wildcard**: l'API è
servita dal dominio nudo, e il minor privilegio dice di non aprire tutti i
sottodomini (D-MB.1, §11.5).

## 3. Le decisioni ratificate (D-MB.1 … D-MB.14)

Sono **ratificate** (Sessione 111, issue #339): il merge della PR di ratifica le rende
vincolanti, come per `21` §3, `20` §2.1 e `24` §3. Ogni riga dichiara anche
l'alternativa scartata: una decisione senza alternative dichiarate è una
decisione non pensata.

| # | Decisione | Scelta proposta | Motivazione | Alternativa scartata |
|---|-----------|-----------------|-------------|-----------------------|
| **D-MB.1** | **L'host** | `https://musicbrainz.org/ws/2` (base) | È la radice ufficiale e l'unica che risponde 200 con CORS (§2.1, §2.2) | `api.musicbrainz.org`: risponde 500 e non è un endpoint (§2.1) |
| **D-MB.2** | **Quante richieste** | **Due**: search (candidati) → lookup (`inc=genres+isrcs+artist-credits+releases`), **solo** se il match è univoco | La search non dà ISRC né generi (§2.5); il lookup su un brano sbagliato è una richiesta sprecata | Una richiesta sola: renuncerebbe a generi, ISRC e release MBID |
| **D-MB.3** | **La query** | `recording:"<titolo>" AND artist:"<artista>"`; **se la risposta è vuota**, un tentativo con la sola clausola `recording:"<titolo>"` (fino a 100 candidati) e filtro lato client | La clausola `artist` può **azzerare** i risultati anche per brani reali (misurato: `recording:"Sleepwalking" AND artist:"Motörhead"` → 0 risultati, mentre `recording:"Sleepwalking"` → 1087) | Fidarsi della query a due clausole: lascia fuori brani esistenti, e il fallback sul solo titolo èrumoroso |
| **D-MB.4** | **Il criterio di match** | Lato client: **titolo normalizzato identico** ∧ **artista normalizzato identico** ∧ **durata entro ±2 s** (se nota da entrambe le parti) ∧ `score ≥ 95`. Se sopravvive **un solo** candidato → match; se ne sopravvivono **più** → **nessun match** | `score=100` per tre recording diversi: il punteggio non disambigua (§2.6). Il bucket di 2 s è lo stesso di DEDUP-3 (`02§5`) | «Primo risultato»: un MBID sbagliato inquina DEDUP-2 per sempre, e un genero sbagliato la firma dell'era |
| **D-MB.5** | **La normalizzazione** | `normalizeName()` di `packages/core/src/adapters/dedup` (la stessa di DEDUP-3), **con folding dei diacritici** (NFD → rimozione dei caratteri combinanti) per il confronto lato client | Una sola normalizzazione per tutto il progetto: la stessa che produce il `canonicalKey` | `itunes.normalizeMatchText()`: semantica diversa, non confrontabile con la dedup |
| **D-MB.6** | **L'ISRC** | Preso dal lookup, **normalizzato in maiuscolo** (`02§5`, DEDUP-1); **non sovrascrive** un ISRC già presente | L'ISRC è la chiave più forte della dedup; sovrascrivere un dato già noto sarebbe perdere informazione | Sovrascrittura: perderebbe l'ISRC nativo di ListenBrainz (`03-ADAPTERS/listenbrainz.md` §3.1.2) |
| **D-MB.7** | **I generi** | Presi dal **recording** (`inc=genres`), con **soglia di voti `count ≥ 2`**, normalizzati (minuscolo, spazi collassati) e **uniti** a quelli già presenti (mai sovrascritti) | Il `count` è la metrica di confidenza di MusicBrainz: un genere votato una volta sola è rumore. L'unione conserva ciò che l'adapter ha già dato (Last.fm tags, Apple `Genre`) | Generi dell'artista: «Queen» non è un genere (§8.2). Release-group: non descrive il brano. Nessuna soglia: il catalogo si riempie di rumore |
| **D-MB.8** | **Il release MBID** | `Album.mbid` = **release** MBID (non release-group), scelto **per corrispondenza di titolo** con l'album locale; in assenza di corrispondenza `Album.mbid` resta `null`. `Album.releaseDate` viene preso dallo stesso release | Il ramo Cover Art Archive vuole un **release** (§2.7); scegliere un release arbitrario metterebbe la copertina di un altro album sull'album locale | «Primo release ufficiale»: dato non verificato, copertina potenzialmente sbagliata. `Album.upc`: non è nella risposta (§2.5) |
| **D-MB.9** | **La cache** | **Nessuna tabella nuova**: il risultato **positivo** vive nei campi esistenti (`Track.mbid`, `Track.isrc`, `Track.genres`, `Artist.mbid`, `Album.mbid`); il **negativo** in un cursore in `settings` (`musicbrainz.cursor`: fingerprint → `{at, reason}`), TTL 30 giorni, cap 5.000 voci, eviction FIFO | La cache positiva **è** lo stato del brano: una tabella parallela la duplicherebbe. Il cursore in `settings` è il precedente di `artwork.cursor` (D-24.3) e non richiede migrazione | Tabella Dexie v7: una migrazione dello schema per un dato che già vive nei record. `searchQueries`: non ha un modello di esito (§2.9) |
| **D-MB.10** | **Il delta di `rekey()`** | `rekey()` promuove anche **`mbid:` → `isrc:`** quando l'ISRC è noto | Oggi una track con `mbid:` che riceve l'ISRC resta in DEDUP-2 (§2.8) | Non toccare `rekey()`: l'ISRC scoprirebbe più chiavi di dedup di quante la dedup ne sfrutti |
| **D-MB.11** | **La rete** | Chiamata **diretta** dal browser a `musicbrainz.org` (CORS aperta, §2.2), senza proxy; `User-Agent` non impostabile: limite dichiarato (§11.4) | Un proxy per-utente è un server opzionale (contro `ADR-0002`) e per Last.fm servì solo perché l'API non emette CORS | Proxy per-utente: costo infrastrutturale per un API che non lo richiede |
| **D-MB.12** | **Il rate limit e gli errori** | 1 req/s con il limiter già consegnato (`createMusicBrainzLimiter`); il **503** con `Retry-After` è un errore **recuperabile**: si attende `Retry-After` e **non** si scrive il cursore negativo; budget 5 min/giorno, concurrency 1 | Il limite è noto e pubblicato (D-AF.6); il 503 è la forma di rifiuto documentata (§2.3) | Scrivere il «nessun match» anche sui 503: un errore di rete diventerebbe un verdetto permanente e falso |
| **D-MB.13** | **L'integrazione** | Il lookup **precede** il ramo AcousticBrainz nella cascata audio (che richiede l'MBID, `21§7.1`) ed è un **job a sé** con i tre trigger di `05§6.1`, concurrency 1, budget 5 min/giorno, **mai bloccante** per l'import | Lo stesso contratto di `05§6.1` e `21` (D-AF.7): l'arricchimento non blocca mai l'import | Accedere a MusicBrainz dalla cascata audio: la cascata è per brano e senza stato, il lookup ha bisogno di persistenza e di budget proprio |
| **D-MB.14** | **Il conflitto** | Se un'altra track del catalogo ha già quel **recording MBID**, il lookup **non scrive** il MBID sulla track corrente: il conflitto va nel log strutturato (codice, senza PII) | Due track con lo stesso MBID renderebbero la dedup incoerente; la fusione è compito di `rekey()` | Sovrascrivere: due track con lo stesso MBID resterebbero due track |

---

## 4. Il contratto: `MusicBrainzLookupProvider`

Il provider è una **porta**, come `AudioFeatureProvider` (`21§4.1`): sta in
`packages/core/src/enrichment/` **senza React** (D-AF.5), non ha credenziali,
non produce `ListenEvent` e **non scrive sul DB** (la persistenza è compito
del chiamante, §9).

```ts
/** Una domanda di lookup: il minimo che serve per cercare un brano. */
export interface MusicBrainzQuery {
  /** Nome del brano, come lo conosce l'utente (non vuoto). */
  readonly trackName: string;
  /** Nome dell'artista, come lo conosce l'utente (non vuoto, non "Unknown"). */
  readonly artistName: string;
  /** Durata del brano in ms, se nota e *affidabile* (§6.3). */
  readonly durationMs?: number | null;
}

/** Un candidato, prima del filtro: ciò che la search restituisce. */
export interface MusicBrainzCandidate {
  /** MBID del recording. */
  readonly recordingMbid: string;
  /** Titolo, come lo restituisce MusicBrainz. */
  readonly title: string;
  /** Credito artista, come lo restituisce MusicBrainz. */
  readonly artistCredit: string;
  /** Durata in ms, se la search la espone. */
  readonly lengthMs?: number | null;
  /** Punteggio della search (0..100). */
  readonly score: number;
}

/** Il risultato definitivo di un lookup, con i dati che si persistono. */
export interface MusicBrainzMatch {
  /** MBID del **recording** → `Track.mbid`. */
  readonly recordingMbid: string;
  /** MBID dell'artista → `Artist.mbid` (null se non disponibile). */
  readonly artistMbid: string | null;
  /** ISRC del recording, normalizzato in maiuscolo → `Track.isrc`. */
  readonly isrc: string | null;
  /** Generi del recording, normalizzati → `Track.genres`. */
  readonly genres: readonly string[];
  /** Il release scelto → `Album.mbid` / `Album.releaseDate`. */
  readonly release: MusicBrainzReleaseMatch | null;
}

/** Il release associato al recording, scelto per titolo (§8). */
export interface MusicBrainzReleaseMatch {
  readonly releaseMbid: string;
  readonly title: string;
  /** Data di release, se nota ('YYYY' | 'YYYY-MM' | 'YYYY-MM-DD'). */
  readonly date: string | null;
  /** Stato del release in MusicBrainz (es. 'Official'). */
  readonly status: string | null;
}

/** L'esito del lookup: tre stati, mai uno ambiguo. */
export type MusicBrainzLookupResult =
  | { readonly status: 'matched'; readonly match: MusicBrainzMatch }
  | { readonly status: 'no-match'; readonly reason: 'not-found' | 'ambiguous' }
  | { readonly status: 'error'; readonly code: MusicBrainzErrorCode };

/** I codici d'errore: mai PII, mai testo libero. */
export type MusicBrainzErrorCode =
  | 'throttled'      // 503 (o 429): il limite per IP è superato (§2.3)
  | 'http-error'     // altro status non 2xx
  | 'network'        // rete assente, DNS, timeout
  | 'invalid-response'; // 2xx con corpo non JSON o senza i campi attesi

/** Il provider di lookup. */
export interface MusicBrainzLookupProvider {
  /** Identificatore stabile del provider. */
  readonly id: 'musicbrainz';
  /**
   * Cerca il brano e ne restituisce i dati.
   *
   * Non scrive sul DB e non conosce il toggle: il chiamante verifica
   * `enrichMetadata` **prima** di chiamare (§11.2), come fa la cascata
   * (`21§10.4`).
   */
  lookup(
    query: MusicBrainzQuery,
    options?: { readonly signal?: AbortSignal },
  ): Promise<MusicBrainzLookupResult>;
}
```

**Il toggle non è dentro il provider.** La regola `21§10.4` è categorica: con
il toggle spento **zero uscite, zero scritture, zero letture della cache**. Il
controllo sta nel chiamante, prima di ogni accesso, ed è testato come tale.

---

## 5. L'endpoint, la query e la sequenza di richieste

### 5.1 Le due richieste

```
① GET https://musicbrainz.org/ws/2/recording
        ?query=<query1>
        &fmt=json
        &limit=100
        &offset=0

② GET https://musicbrainz.org/ws/2/recording/<recordingMbid>
        ?inc=genres+isrcs+artist-credits+releases
        &fmt=json
```

`limit=100` è il massimo ammesso dall'API: con il fallback a una sola clausola
(D-MB.3) il numero di candidati da esaminare può essere grande (misurato:
`recording:"Sleepwalking"` → 1087 risultati), e il filtro lato client (§6) è
ciò che decide. `offset` esiste per la paginazione: **la v1 non pagina** (una
sola pagina per brano): oltre, il brano resta senza match, che è un esito
onesto.

### 5.2 La costruzione della query

```
query1 = recording:"<titolo>" AND artist:"<artista>"
query2 = recording:"<titolo>"                // fallback, D-MB.3
```

- il titolo e l'artista sono **ripuliti** prima: si rimuovono i suffissi
  («feat. X», «Remastered», «- Live») e la punteggiatura, con la stessa
  normalizzazione del §6.1;
- i caratteri speciali di Lucene (`\ / + - ! ( ) { } [ ] ^ " ~ * ? :`) sono
  **escapati** con `\` dentro la frase; la barra (es. «AC/DC») è un caso
  reale ed è misurato: la query `"AC/DC"` funziona e restituisce 7592
  risultati (§2.6);
- il quoting è **esatto**: una frase, non termini sciolti. Il matching
  aproximado porterebbe a scegliere la registrazione sbagliata.

### 5.3 Il fallback a una clausola (D-MB.3)

Se `query1` restituisce **zero** recording, il client esegue `query2` (il solo
titolo) e applica il filtro lato client a quei candidati. La richiesta
fallback è **condizionata** (solo su zero risultati) e non ripete mai una
richiesta già fatta.

Il motivo è misurato: la clausola `artist` è una **stringa esatta** sull'artista
accreditato, e un brano il cui credit locale differisce (accenti, «&» vs «and»,
artista joinato) sparisce dai risultati. Il fallback è l'unico modo per non
perdere quei brani senza rinunciare al filtro esatto.

### 5.4 Quando il lookup **non** avviene

| Condizione | Esito |
|------------|-------|
| titolo vuoto o artista vuoto/«Unknown» | nessuna richiesta: `no-match` (E-MB.1) |
| la track ha già un `mbid` | nessuna richiesta: la cache positiva è già nel record (§10) |
| il toggle `enrichMetadata` è spento | nessuna richiesta, nessuna scrittura, nessuna lettura (§11.2) |

---

## 6. Il criterio di match

### 6.1 La normalizzazione

Si usa `normalizeName()` di `packages/core/src/adapters/dedup` — la stessa che
produce il `canonicalKey` (DEDUP-3, `02§5`): minuscolo, rimozione di
`feat.`/`ft.`/`with`, rimozione del contenuto tra parentesi quadre e tonde,
rimozione della punteggiatura, spazi collassati. **In più**, per il solo
confronto lato client, il **folding dei diacritici**: NFD + rimozione dei
caratteri combinanti (`Motörhead` ≡ `Motorhead`). Il folding serve al confronto,
non alla persistenza: nei campi si scrive la forma originale.

### 6.2 I quattro predicati (D-MB.4)

Un candidato **sopravvive** se valgono tutti questi predicati:

| # | Predicato | Nota |
|---|-----------|------|
| 1 | `normalizeName(title) === normalizeName(trackName)` | il titolo deve coincidere |
| 2 | `normalizeName(artistCredit) === normalizeName(artistName)` | l'artista deve coincidere |
| 3 | `\|length − durationMs\| ≤ 2000 ms`, **se** entrambe le durate sono note e affidabili | il bucket di 2 s di DEDUP-3 (`02§5`) |
| 4 | `score ≥ 95` | soglia dichiarata, non un "meglio di" |

Esito:

| Candidati sopravvisti | Esito |
|-----------------------|-------|
| esattamente 1 | **`matched`** |
| 0 | `no-match` (`not-found`) |
| ≥ 2 | `no-match` (`ambiguous`) — **non si sceglie** |

### 6.3 La durata «affidabile»

`02§5` dichiara che alcune fonti hanno una durata **non affidabile** (ListenBrainz,
Last.fm: durata assente o opzionale) e che per quelle il bucket DEDUP-3 è
sempre 0. Il criterio di durata vale quindi **solo** se la durata locale è
> 0 e la durata del candidato è nota. Con durata locale 0 (o non affidabile)
il predicato 3 **non si applica**: i candidati superstiti si contano con gli
altri tre predicati, e se sono più di uno l'esito è `ambiguous` (E-MB.4).

### 6.4 Perché non «primo risultato»

Un MBID errato non è un errore visibile: è un **identificativo falso** che
promuove una `canonicalKey` a `mbid:<id>` sbagliato (`02§5`), che poi unisce
due brani diversi e propaga il genere sbagliato nella firma dell'era
(`04§5`). Il costo di un mancato match è un brano senza MBID — recuperabile
con un lookup futuro; il costo di un match errato è **permanente**. La
regola è quindi asimmetrica per costruzione: *nessun match* è un esito
legittimo, *un match sbagliato* no.

---

## 7. Il release: `Album.mbid`

### 7.1 Perché serve un release e non un recording

`GET https://coverartarchive.org/release/{mbid}` (`24` §2)vuole il MBID di un
**release** (l'album). `Track.mbid` è un **recording** (il brano). Il codice
attuale li confonde (§2.7): questa spec assegna a `Album.mbid` il significato
di **release MBID** e vieta l'uso di un recording MBID su quell'endpoint.

### 7.2 La scelta del release (D-MB.8)

I release arrivano **dal lookup** (§2.5: nella search non ci sono id affidabili).
La scelta è per **corrispondenza di titolo** con l'album locale:

1. si normalizzano i titoli dei release (D-MB.5) e si confrontano con
   `Album.name` normalizzato;
2. fra i candidati con titolo corrispondente si preferisce `status ===
   'Official'`;
3. a parità di status, si preferisce la **data più antica** (l'edizione
   originale): il dato è deterministico e non dipende dall'ordine della
   risposta;
4. se i candidati hanno **date ignote** e più MBID distinti → `Album.mbid`
   resta `null`: non si indovina.

Se l'utente non ha un album locale, o nessun release corrisponde →
`Album.mbid` resta `null` e `Album.releaseDate` non viene toccato. Il ramo
Cover Art Archive è **opzionale** per costruzione (`24`, AC «il ramo è
opzionale»): senza release MBID l'artwork continua a usare iTunes o il
placeholder.

### 7.3 Cosa **non** si popola

`Album.upc` **non** viene popolato dalla 4.2: la risposta del recording lookup
non contiene l'UPC del release (§2.5) e un'ulteriore richiesta sul release non
giustifica il costo (§12.1). Il campo resta com'è.

---

## 8. I generi

### 8.1 Da dove arrivano

Dal **recording** (`inc=genres`), mai dall'artista e mai dal release-group
(D-MB.7). Ogni genere è `{ name, count }`: il `count` è il numero di voti
della community, ed è l'unico segnale di qualità che l'API offre.

**Soglia**: `count ≥ 2`. Un genere votato una sola volta è rumore: «arena
rock» con un voto finisce nella firma dell'era (`04§5`) come se fosse una
caratteristica del brano. La soglia è un **parametro** del provider
(`minGenreVotes`), così può essere cambiata senza riscrivere il contratto.

### 8.2 Perché i generi dell'artista sono esclusi

Un genere d'artista descrive l'artista, non il brano: «Queen» ha il genere
«rock», ma il singolo brano è un genere specifico. Nel `EraPayload`
(`04§5`) i generi sono la **firma** del periodo: un genere di artista falserebbe
la firma di tutte le ere che contengono quell'artista. Escluso, e dichiarato.

### 8.3 L'unione con i generi già presenti

I generi dell'adapter (Apple `Genre`, tag di Last.fm) **non vengono
sovrascritti**: il lookup **unisce**. La regola:

- normalizzazione: minuscolo, spazi collassati, trim;
- deduplicazione case-insensitive (l'unione non crea duplicati);
- ordine: **prima** i generi già presenti (nell'ordine in cui erano), **poi** i
  nuovi (in ordine alfabetico): il risultato è deterministico e la provenienza
  resta leggibile.

### 8.4 A cosa servono i generi (e a cosa **no**)

| Consumatore | Usa i generi? | Nota |
|-------------|---------------|------|
| EraDetector (`04§5`) | ✅ | la firma dell'era è la distribuzione dei generi: senza generi le ere sono solo temporali |
| Esplora, tab «Generi» (`06§2.9`) | ✅ | ricerca fra i propri dati |
| Mood tracker (`21§12`) | ❌ | i generi **non** sono feature: nessuna mappa genere→valence/energy è ratificata (D-A.6, `21§8.2`) |

---

## 9. La persistenza

### 9.1 I campi

| Entità | Campo | Regola |
|---------|-------|--------|
| `Track` | `mbid` | recording MBID; **scritto solo se assente**; mai sovrascritto |
| `Track` | `isrc` | ISRC normalizzato in maiuscolo; **scritto solo se assente** (D-MB.6) |
| `Track` | `genres` | **unione** con i generi esistenti (§8.3) |
| `Artist` | `mbid` | artist MBID; **scritto solo se assente** |
| `Artist` | `genres` | **non popolata** dalla 4.2 (§8.2) |
| `Album` | `mbid` | release MBID; **scritto solo se assente** e solo se c'è corrispondenza di titolo (§7.2) |
| `Album` | `releaseDate` | la data del release scelto; **scritta solo se assente** |
| `Album` | `upc` | **non popolata** (§7.3) |

### 9.2 Il modo di scrivere: **read-merge-write**

`putTracks()` è un `bulkPut`: scrive **l'intera riga**. Una scrittura con un
oggetto parziale perderebbe `platformIds`, `listenCount`, `firstSeenAt`/
`lastSeenAt`, `artworkUrl`. La regola è quindi: **leggere, fondere, scrivere**,
in una transazione (MIG-1, `02§7`).

### 9.3 Il conflitto (D-MB.14)

Prima di scrivere un recording MBID il client verifica se **un'altra** track
del catalogo ha già quel MBID (`getTrackByMbid` esiste già in
`packages/core/src/db/repositories.ts`). Se sì: **non scrive** e registra il
conflitto nel log strutturato (codice + `trackId`, senza PII). Due track con lo
stesso MBID renderebbero incoerente la dedup; la fusione è compito di
`rekey()`.

### 9.4 Il delta di `rekey()` (D-MB.10)

`rekey()` oggi seleziona solo le chiavi `fuzzy:`. La 4.2 estende la selezione
a **`mbid:`**, così una track che ha già l'MBID e riceve l'ISRC viene promossa
a `isrc:` (DEDUP-1 ha la priorità su DEDUP-2, `02§5`). La modifica tocca
`02§5`, che è APPROVED: **la ratifica deve allinearlo** (§19).

---

## 10. La cache

### 10.1 Il positivo è nei record (D-MB.9)

Un brano già arricchito si riconosce dai propri campi: `Track.mbid` valorizzato
⇒ **nessuna richiesta**. Non serve una cache parallela: è la stessa
informazione, già indicizzata (`tracks.mbid` è un indice, `02§6`).

### 10.2 Il negativo è un cursore in `settings`

Il cursore vive in `settings` con la chiave `musicbrainz.cursor` (il
precedente è `artwork.cursor`, D-24.3):

```jsonc
{
  "version": 1,
  "entries": {
    // fingerprint a senso unico del brano (mai il titolo in chiaro)
    "3f7a1c9e2b4d5e6f": { "at": 1764940000000, "reason": "not-found" }
  }
}
```

| Proprietà | Valore | Motivo |
|-----------|--------|--------|
| **Chiave** | `sha1(normalizeName(titolo) + "\|" + normalizeName(artista))`, primi 16 caratteri hex | una **fingerprint**: non è la query, non è reversibile, e sopravvive a un `rekey()` (che cambia `canonicalKey` e `id`) |
| **TTL** | 30 giorni | dopo un mese il catalogo è cambiato: il brano va ritentato |
| **Cap** | 5.000 voci | un cursore che cresce senza limite è un leak |
| **Eviction** | FIFO sulla `at` | deterministico |
| **Ragione** | `not-found` \| `ambiguous` | il motivo è utile al diagnostico e non contiene PII |

La **fingerprint non è la query**: `09§4` dichiara che le query di ricerca non
sono persistenti, e questa struttura lo rispetta — non c'è nessun titolo né
artista in chiaro sul disco (§11.3).

### 10.3 Cosa **non** finisce nel cursore

Gli **errori** non sono «nessun match»: un 503, un timeout o una risposta non
parsabile **non** scrivono il cursore. Il brano verrà ritentato al prossimo
trigger, che è il comportamento giusto per un errore transitorio (D-MB.12).

### 10.4 Il toggle e la cache

Con `enrichMetadata` spento il cursore **non è neppure letto** (`21§10.4`):
nessuna uscita, nessuna scrittura, nessuna lettura.

---

## 11. Privacy e rete

### 11.1 Cosa esce

| Dato | Destinazione | Contenuto inviato |
|------|--------------|--------------------|
| Nome brano | `musicbrainz.org` | la stringa del titolo |
| Nome artista | `musicbrainz.org` | la stringa dell'artista |
| MBID / ISRC / generi / release | — | **non escono**: sono la risposta |

Non escono mai: la cronologia di ascolto, i timestamp, l'IP, il dispositivo,
il nome dell'album locale, gli insight (`09§3.2`).

### 11.2 Il toggle

`PrivacySettings.enrichMetadata` (default **false**, `02§3.8`) governa tutto
(`21§10.4`): **zero uscite**, **zero scritture**, **zero letture della cache**.
Il controllo è il primo accesso del job, prima di qualunque altra operazione.

### 11.3 La persistenza locale

Sul disco restano: gli identificativi (MBID, ISRC), i generi e la fingerprint
del cursore. Sono **metadati del brano**, non dati dell'utente: non
identificano nessuno e non ricostruiscono un ascolto. La riga di `09§4` sulle
query di ricerca resta vera (la query non è persistita) e va estesa con la
fingerprint alla ratifica (§19).

### 11.4 Il limite dichiarato: la `User-Agent`

MusicBrainz pretende una `User-Agent` significativa e la applica al
throttling: un client anonimo viene limitato più duramente. **Il browser non
può impostare l'header** (`User-Agent` è forbidden): il client della PWA non
può soddisfare la richiesta. Le conseguenze sono dichiarate qui, non nascoste:

- il client invia `Accept: application/json` e usa la `User-Agent` di default
  del browser;
- il tasso è limitato a **1 req/s** (il limite per IP che MusicBrainz
  applica comunque), con concurrency 1 e budget giornaliero;
- un rifiuto per `User-Agent` arriva come **503**: il client lo tratta come
  errore recuperabile (attesa di `Retry-After`), **non** come verdetto;
- **nessun proxy** nella v1 (D-MB.11): un proxy per-utente è un server
  opzionale, e `ADR-0002` (local-first) è vincolante;
- se il throttling anonimo rendesse il ramo inutilizzabile in pratica, la
  soluzione è un'**issue separata** che valuti il proxy (rinviata, §20).

### 11.5 La CSP

`connect-src` deve ammettere **un solo** host: `https://musicbrainz.org`, in
forma **esplicita e senza wildcard**. La dichiarazione corrente
(`12§2.1`) elenca `https://api.musicbrainz.org` (che non è un endpoint,
§2.1) e `https://*.musicbrainz.org` (che **non** copre il dominio nudo,
§2.10): l'host canonico **non era ammesso**, e ogni chiamata di lookup sarebbe
stata bloccata. Il codice applicato (`apps/web/src/security/csp.ts`) va
allineato nella Story 4.2 (T4.2.9), con il test della CSP: vale la lezione
imparata con la issue #196 — **la CSP applicata e la specifica devono dire la
stessa cosa**.

Nessun altro host entra: nessun proxy, nessun CDN, nessun tracker.

Il **codice applicato** (`apps/web/src/security/csp.ts`, `apps/web/index.html`) è
stato allineato nella **Sessione 111**, insieme alla dichiarazione: il test
`csp.test.ts` confronta la `connect-src` applicata con quella dichiarata in
`12§2.1` e **fallisce se divergono** (la lezione imparata con la issue #196).
Non si può correggere la dichiarazione da sola: l'host canonico era ammesso in
nessuno dei due posti.

---

## 12. Rate limiting, errori e budget

### 12.1 Il costo reale

Due richieste per brano (D-MB.2), a 1 req/s: **~2 s per brano**. Per 1.000
brani sono ~33 minuti di richieste: il budget di 5 min/giorno (`05§6.1`) fa
sì che il backfill completo sia un lavoro **di fondo**, non un'operazione
unica. Il numero reale va **misurato** in implementazione, non promesso qui
(come per il costo di Essentia, `21§19` punto 3).

### 12.2 Il limiter

Si riusa `createMusicBrainzLimiter(clock, sleep)` (`rateLimiter.ts`,
`MUSICBRAINZ_MIN_INTERVAL_MS = 1000`): intervallo fisso, acquisizioni
serializzate. Nessuna costante nuova, nessun valore hard-coded da aggiungere.

### 12.3 Gli errori

| Situazione | Risposta | Effetto |
|------------|----------|--------|
| **503** con `Retry-After` | `error: 'throttled'`; `limiter.cooldown(parseRetryAfterMs(headers))`; **nessun** cursore | il brano verrà ritentato |
| 429 | `error: 'throttled'` (stessa via) | idem |
| altro status non 2xx | `error: 'http-error'` | nessun cursore |
| rete assente / timeout | `error: 'network'` | nessun cursore |
| 2xx con corpo non JSON o senza `id`/`title` | `error: 'invalid-response'` | nessun cursore |
| `AbortSignal` | il chiamante annulla: nessuna scrittura | il brano resta com'è |

Il `503` è la forma documentata del rifiuto (§2.3): **non** è un errore del
client e non deve essere trattato come «nessun risultato».

### 12.4 Il budget

Concurrency 1, budget 5 min/giorno, interrotibile: le stesse regole della
coda audio (`05§6.1`, D-AF.7). Il lookup **non blocca mai l'import**: il job
parte dopo l'import, in coda.

---

## 13. L'integrazione con la pipeline esistente

### 13.1 La posizione nella cascata audio

La cascata di `21§5.1` è `cache → Essentia → AcousticBrainz → euristico`. Il
ramo AcousticBrainz **richiede un recording MBID** (`21§7.1`): senza, non
parte mai. Quindi il lookup deve **precederlo**:

```
cache → Essentia → [ lookup MusicBrainz → AcousticBrainz ] → euristico
```

Il lookup è **un ramo a sé**, non un `AudioFeatureProvider`: produce
identificativi e generi, non feature. La cascata audio resta con i suoi
quattro provider (`21§4.1`) e il lookup è un passo **prima** di lei, che può
far saltare il ramo AcousticBrainz (prima: sempre saltato; dopo: eseguito
quando c'è un MBID).

### 13.2 Il job

Il lookup è un **job parallelo** alla coda audio, con la stessa disciplina:

| Proprietà | Valore | Fonte |
|-----------|--------|--------|
| Trigger | `on-import`, `on-demand`, `scheduled` | `05§6.1` |
| Concurrency | 1 | `05§6.1`, D-AF.7 |
| Budget | 5 min/giorno | `05§6.1` |
| Bloccante per l'import | **no** | `05§6.1` |
| Toggle | `enrichMetadata` al primo accesso | `21§10.4` |

### 13.3 Il client HTTP

Il provider è nel **core** e riceve l'`HttpClient` iniettata (`21§15.2`,
D-AF.5): il core non chiama `fetch`. L'implementazione HTTP (fetch) vive in
`apps/web`, come per gli altri provider.

### 13.4 Che cosa **non** cambia

- l'artwork (`24`) **non** è toccato dalla 4.2: il suo difetto (§2.7) è
  un'altra issue; la 4.2 rende disponibile il dato che gli serve
  (`Album.mbid` = release) e nulla di più;
- gli adapter **non** cambiano: `ListenBrainz` scarta ancora
  `caa_release_mbid` (`03-ADAPTERS/listenbrainz.md`), e i suoi MBID nativi
  restano la fonte prioritaria (D-MB.6);
- la pipeline di analisi **non** cambia: i generi arrivano ai consumatori
  attraverso `Track.genres`, che è già il suo contratto (`04§5`).

---

## 14. Edge case

| # | Caso | Comportamento |
|---|------|---------------|
| **E-MB.1** | Titolo vuoto, artista vuoto o «Unknown» | nessuna richiesta; `no-match: not-found` |
| **E-MB.2** | Zero candidati | `no-match: not-found`; il cursore negativo viene scritto |
| **E-MB.3** | ≥ 2 candidati sopravvissuti | `no-match: ambiguous`; il cursore negativo viene scritto con la ragione `ambiguous` |
| **E-MB.4** | Durata locale 0 o non affidabile | il predicato di durata non si applica (§6.3): se resta un solo candidato è un match, altrimenti `ambiguous` |
| **E-MB.5** | La track ha già un `mbid` | nessuna richiesta: il positivo è in cache (§10.1) |
| **E-MB.6** | 503 con `Retry-After` | `error: throttled`; attesa di `Retry-After`; **nessun** cursore; nessun errore propagato al chiamante |
| **E-MB.7** | 400 (query malformata) | `error: http-error`; nessun cursore; nessun loop di ritentativi |
| **E-MB.8** | 200 con corpo non JSON | `error: invalid-response`; nessun cursore |
| **E-MB.9** | Rete assente | `error: network`; nessun cursore; il job prosegue con il brano successivo |
| **E-MB.10** | Il toggle passa da ON a OFF a metà job | il job **si ferma** al brano successivo; nessuna nuova uscita (`21§13` E11) |
| **E-MB.11** | Il recording ha più artisti accreditati (artist joinato) | si prende il **primo** credit, come già fatto per i MBID artista di ListenBrainz (`03-ADAPTERS/listenbrainz.md` §3.1.2) |
| **E-MB.12** | Nessun album locale | `Album.mbid` non viene popolato; il ramo Cover Art Archive resta inattivo (è opzionale, `24`) |
| **E-MB.13** | Album locale senza corrispondenza di titolo | `Album.mbid` resta `null`; nessun dato inventato |
| **E-MB.14** | Un'altra track ha già quel recording MBID | non si scrive; il conflitto va nel log strutturato (D-MB.14) |
| **E-MB.15** | Genere con `count < 2` | scartato (D-MB.7) |
| **E-MB.16** | Il recording non ha ISRC | `Track.isrc` resta com'è |
| **E-MB.17** | Il brano è già stato cercato (cursore negativo) | nessuna richiesta finché il TTL (30 giorni) non scade |
| **E-MB.18** | Due trigger concorrono sullo stesso brano | il job è **per brano**: il secondo trigger vede il brano già in coda e lo salta (`21§13` E9) |

---

## 15. UI e i18n

La UI dell'arricchimento è materia delle tranche UI; la spec fissa però gli
**stati** che il backend deve poter descrivere, e i testi sono **chiavi i18n**
(`21§14`, D-AF.4: nessuna stringa nel core).

| Chiave | Uso |
|--------|-----|
| `enrichment.musicbrainz.status.matched` | brano arricchito (con il numero di generi trovati) |
| `enrichment.musicbrainz.status.no_match` | nessun brano corrispondente in MusicBrainz |
| `enrichment.musicbrainz.status.ambiguous` | più candidati equivalenti: **non** scelto |
| `enrichment.musicbrainz.status.throttled` | limite di MusicBrainz raggiunto: si riprova dopo |
| `enrichment.musicbrainz.status.error` | errore non recuperabile (dettaglio in Settings) |
| `enrichment.musicbrainz.status.disabled` | toggle spento |

Il namespace è `enrichment.musicbrainz.*`, sotto il namespace `enrichment.*`
già dichiarato in `08§2.17`: **le chiavi si materializzano in `it`/`en` nella
implementazione**, non in questa spec.

---

## 16. Test e fixture

### 16.1 I fixture

`10§8` prescrive «Mai chiamate reali in CI» e dichiara già la directory:

```
fixtures/api-mocks/
├── musicbrainz/search-<case>.json        # la risposta della search
├── musicbrainz/recording-<case>.json      # la risposta del lookup
└── musicbrainz/headers-throttled.json     # 503 + Retry-After
```

I fixture sono **sintetici**: nomi di brani e artisti inventati, MBID e ISRC
fittizi ma ben formati (UUID, 12 caratteri). Il gate `check-fixtures-privacy`
verifica che non contengano dati reali.

### 16.2 I casi minimi

| # | Caso | Asserzione |
|---|------|-----------|
| **T-MB.1** | match univoco | `matched`; `recordingMbid`, `artistMbid`, `isrc`, `genres` presenti |
| **T-MB.2** | due candidati con `score=100` | il filtro lato client sceglie quello con titolo+artista+durata; `matched` |
| **T-MB.3** | due candidati indistinguibili | `no-match: ambiguous`; **nessuna** scrittura |
| **T-MB.4** | la query a due clausole dà 0 risultati | parte il fallback a una clausola; il filtro lato client sceglie |
| **T-MB.5** | il fallback dà 0 candidati | `no-match: not-found` |
| **T-MB.6** | titolo e artista con accenti e punteggiatura diversa | il folding lato client riconosce l'uguaglianza |
| **T-MB.7** | durata locale 0 | il predicato di durata non si applica; un solo candidato ⇒ `matched` |
| **T-MB.8** | durata fuori dal bucket di 2 s | il candidato è scartato; nessun match |
| **T-MB.9** | toggle spento | **zero** richieste, **zero** scritture, **zero** letture del cursore |
| **T-MB.10** | 503 con `Retry-After: 1` | `error: throttled`; il limiter è messo in cooldown; nessun cursore scritto |
| **T-MB.11** | errore di rete | `error: network`; nessun cursore; il job prosegue |
| **T-MB.12** | JSON non valido | `error: invalid-response`; nessun cursore |
| **T-MB.13** | scrittura su track con `mbid` già valorizzato | il valore **non** viene sovrascritto |
| **T-MB.14** | un'altra track ha già quel MBID | nessuna scrittura; il conflitto è loggato |
| **T-MB.15** | generi con `count` 1 e 3 | resta solo il genere con `count ≥ 2` |
| **T-MB.16** | la track ha già dei generi dall'adapter | l'unione contiene entrambi, senza duplicati |
| **T-MB.17** | album locale senza corrispondenza | `Album.mbid` resta `null` |
| **T-MB.18** | album locale corrispondente | `Album.mbid` = release MBID; `Album.releaseDate` valorizzata |
| **T-MB.19** | `rekey()` su una track `mbid:` con ISRC | la chiave diventa `isrc:<ISRC>` |
| **T-MB.20** | idempotenza | due esecuzioni producono lo stesso stato del DB |
| **T-MB.21** | il limite di 1 req/s | due richieste consecutive sono separate da ≥ 1000 ms (orologio iniettato) |
| **T-MB.22** | il cursore | la fingerprint non contiene il titolo né l'artista in chiaro |

### 16.3 I gate

- coverage di `packages/core/src/enrichment/*` **≥ 75%** (`10§2`);
- `pnpm run lint`, `typecheck`, `test`, `build` verdi;
- **mai** chiamate reali in CI (`10§8`): l'`HttpClient` è iniettata.

---

## 17. I criteri di accettazione della Story 4.2 (riscritti e ratificati)

Gli AC originali sono tre e non verificabili. La versione riscritta:

- [ ] Il lookup cerca per **titolo + artista** e sceglie il brano solo con
      **criterio lato client** (titolo normalizzato identico ∧ artista
      normalizzato identico ∧ durata ±2 s ∧ `score ≥ 95`); in caso di
      **ambiguità non sceglie** e dichiara `ambiguous` (§6)
- [ ] La query a due clausole ha il **fallback** a una sola clausola quando la
      risposta è vuota; il fallback è condizionato e non ripete richieste
      (§5.3, D-MB.3)
- [ ] `Track.mbid` (recording), `Artist.mbid` e `Track.isrc` sono persistiti
      **solo** a match univoco, e **non sovrascrivono** valori già presenti
      (§9.1)
- [ ] `Track.genres` è popolato dai generi del **recording** con soglia di
      voti, **unito** ai generi esistenti e senza sovrascriverli (§8)
- [ ] `Album.mbid` è un **release** MBID, scelto per corrispondenza di titolo;
      resta `null` quando non c'è corrispondenza (§7)
- [ ] `rekey()` promuove anche **`mbid:` → `isrc:`** (§9.4, D-MB.10)
- [ ] **Nessuna tabella nuova**: il positivo sta nei campi, il negativo in un
      cursore in `settings` con TTL e cap; **nessuna query persistita** (§10)
- [ ] Il rate limit è **1 req/s** (limiter già consegnato); il **503** con
      `Retry-After` è rispettato e non scrive il cursore negativo (§12)
- [ ] `PrivacySettings.enrichMetadata` è rispettato in tutte le forme: zero
      uscite, zero scritture, **zero letture** della cache (§11.2)
- [ ] Il consumo di rete è limitato all'host dichiarato
      (`https://musicbrainz.org`): nessun altro host, nessun proxy (§11.5)
- [ ] Il ramo AcousticBrainz riceve l'MBID quando il lookup ha prodotto un
      match (`21§7.1`) (§13.1)
- [ ] I test coprono almeno i **22 casi minimi** con i mock delle API esterne,
      **mai** chiamate reali (§16)

---

## 18. I deliverable di implementazione

| # | Deliverable | Dove |
|---|-------------|------|
| **T4.2.1** | Il tipo `MusicBrainzLookupProvider` e i tipi della risposta | `packages/core/src/enrichment/types.ts` |
| **T4.2.2** | Il provider MusicBrainz: query builder, search, filtro lato client, lookup, mapping | `packages/core/src/enrichment/musicbrainz.ts` |
| **T4.2.3** | La persistenza read-merge-write su `Track`/`Artist`/`Album` + guardia sul conflitto | `packages/core/src/db/` (o `enrichment/`, se lo stato è del provider) |
| **T4.2.4** | Il cursore `musicbrainz.cursor` in `settings` (TTL, cap, eviction) | `packages/core/src/db/settings.ts` |
| **T4.2.5** | Il delta di `rekey()` (`mbid:` → `isrc:`) | `packages/core/src/db/rekey.ts` |
| **T4.2.6** | L'integrazione: il ramo lookup prima di AcousticBrainz + il job con i tre trigger | `packages/core/src/enrichment/` |
| **T4.2.7** | I mock e i fixture delle API esterne | `fixtures/api-mocks/musicbrainz/` |
| **T4.2.8** | I test (unit, integrazione, property-based sul matching) | `packages/core/src/enrichment/__tests__/` |
| **T4.2.9** | L'implementazione HTTP del client (fetch). La **CSP è già allineata** (Sessione 111: `connect-src` con `https://musicbrainz.org` esplicito e senza wildcard, in `csp.ts`, `index.html` e nel test): il deliverable residuo è **non introdurre altri host** — il test `csp.test.ts` confronta la `connect-src` applicata con quella dichiarata in `12§2.1` | `apps/web/src/` |
| **T4.2.10** | Le chiavi i18n `enrichment.musicbrainz.*` in `it`/`en` | `apps/web/src/i18n/locales/` |

---

## 19. L'impatto sui documenti

| Documento | Cosa cambia | Quando |
|-----------|-------------|--------|
| `docs/28-MUSICBRAINZ-LOOKUP.md` | questo documento: v0.1 🟡 → **v1.0 🟢 APPROVED** | **Ratificata** (Sessione 111) |
| `docs/11-BACKLOG.md` | Sezione Story 4.2: `**Stato**:` 🟡, `**Spec**:` nuova, gli **AC riscritti** (§17) al posto dei tre originali | **Ratificata** (Sessione 111) |
| `docs/02-DATA-SCHEMA.md` | §3.3: il significato di `Album.mbid` = **release** MBID; `Album.upc` non popolato dalla 4.2. §5: il delta di `rekey()` (`mbid:` → `isrc:`) | **Ratificata** (Sessione 111) |
| `docs/05-ARCHITECTURE.md` | §6: il ramo «lookup MusicBrainz» nella pipeline di arricchimento, prima del ramo AcousticBrainz | **Ratificata** (Sessione 111) |
| `docs/09-PRIVACY-SECURITY.md` | §3.3 e §4: cosa esce (titolo + artista), la **fingerprint** del cursore come dato locale, la riga sulle query di ricerca | **Ratificata** (Sessione 111) |
| `docs/12-DEVOPS.md` | §2.1: la CSP dichiarata perde `https://api.musicbrainz.org` (host non usato, §2.1) **e** il wildcard `https://*.musicbrainz.org` (non copre il dominio nudo, §2.10) e dichiara `https://musicbrainz.org` esplicito | **Ratificata** (Sessione 111) |
| `docs/14-GLOSSARY.md` | Voce «Release MBID» (distinguere recording, release, release-group) | **Ratificata** (Sessione 111) |
| `docs/21-AUDIO-FEATURES.md` | §7.1: la riga «la Story 4.2 è il prerequisito» diventa un fatto (il ramo AcousticBrainz ha un fornitore) | **Ratificata** (Sessione 111) |
| `docs/10-TESTING.md` | §8: **nessuna modifica** — la riga «MusicBrainz: mock con risposte predefinite da `fixtures/api-mocks/musicbrainz/`» è già vera e la directory nasce nell'implementazione | — |
| `docs/24-ARTWORK-ENRICHMENT.md` | §2: la nota che il ramo Cover Art Archive vuole un **release** MBID (è già dichiarata) | — |
| `docs/03-ADAPTERS/listenbrainz.md` | il `caa_release_mbid` resta scartato: fuori perimetro, tracciato come issue **#338** | — |
| `docs/INDEX.md` | riga `28` (documento DRAFT) e il conteggio legacy dei documenti DRAFT | **Sessione 109 (PR #334)** |
| `docs/18-DEV-LOG.md` | §60: la entry della sessione | **Sessione 109 (PR #334)** |
| `docs/state/sessions/109-musicbrainz-lookup-spec.md` | il file di sessione | **Sessione 109 (PR #334)** |
| `scripts/generate-bundle.ps1` + `docs/BUNDLE.md` | `$files` += la spec e la sessione; bundle rigenerato | **Sessione 109 (PR #334)** |

---

## 20. I punti aperti (rinviati)

1. **La `User-Agent`**: il browser non può impostarla (§11.4). Se il
   throttling anonimo rendesse il ramo inutilizzabile in pratica, la
   soluzione (proxy per-utente) va valutata in una **issue separata**: è
   un server opzionale e contraddice `ADR-0002`.
2. **Il costo reale**: ~2 s per brano è una stima (2 richieste a 1 req/s). Va
   **misurato** in implementazione e riportato in questo documento, come
   fatto per Essentia (`21§19`).
3. **Il difetto dell'artwork**: `artwork.ts` passa un recording MBID a
   `/release/{mbid}` (§2.7). È un bug **del codice**, tracciato come issue
   **#337**: la 4.2 rende disponibile `Album.mbid` = release, ma la correzione
   non avviene qui.
4. **`caa_release_mbid` di ListenBrainz**: l'adapter lo scarta. Popolarlo
   eliminerebbe metà delle richieste di lookup per i brani che vengono da
   ListenBrainz (issue **#338**): fuori perimetro.
5. **L'UPC**: non popolato (§7.3).
6. **Il release-group**: escluso (§1).
7. **I mood-by-genere**: non esistono e non sono introdotti qui (`21§8.2`).
8. **La `rekey()` e i documenti APPROVED**: il delta `mbid:` → `isrc:` tocca
   `02§5`, che è APPROVED: la ratifica deve allinearlo (§9.4, §19).

---

## Changelog

| Versione | Data | Modifiche |
|----------|------|-----------|
| 1.0 | 2026-12-04 (issue #339, Sessione 111) | **Ratifica**: `🟡 DRAFT v0.1` → **`🟢 APPROVED v1.0`**. Le **quattordici decisioni D-MB.1…D-MB.14** (§3) sono **ratificate** dal project owner e diventano vincolanti per l'implementazione della Story 4.2; i **12 acceptance criteria** (§17) sono ratificati. Il testo normativo della spec (contratto, query, matching, cache, persistenza, generi, errori, privacy, integrazione, edge case, test) è **invariato rispetto alla v0.1**: la ratifica chiude le decisioni, non le riscrive. **Correzioni rispetto alla v0.1**, entrambe da un errore di fatto: (a) il conteggio degli AC nella riga 0.1 (12, non 11: i bullet della §17 erano 12 fin dalla prima stesura); (b) **la premessa sulla CSP**: la v0.1 diceva che `https://*.musicbrainz.org` coprisse `https://musicbrainz.org`, ma per la grammatica CSP il wildcard **non** copre il dominio nudo — l'host canonico **non era ammesso** e ogni chiamata sarebbe stata bloccata (§2.10, §11.5): la dichiarazione corretta è `https://musicbrainz.org` esplicito e senza wildcard, e **il codice applicato è stato allineato nella stessa sessione** (`csp.ts`, `index.html`, test della CSP: il test confronta la `connect-src` applicata con quella dichiarata e **fallisce se divergono** — la lezione della issue #196); per l'implementazione resta il vincolo di **non introdurre altri host** (T4.2.9). La tabella §19 (impatto sui documenti) passa da «alla ratifica» a «ratificata», con i documenti allineati nella stessa sessione: `02` (semantica di `Album.mbid` = release MBID e delta di `rekey()`), `05` (§6.4, il ramo lookup prima di AcousticBrainz), `09` (cosa esce e la fingerprint del cursore), `12` (la CSP dichiarata), `14` (voce «Release MBID»), `21` (§7.1: il prerequisito diventa un fatto), `11-BACKLOG.md` (la Story 4.2 diventa implementabile con i 12 AC) e `docs/INDEX.md` |
| 0.1 | 2026-12-04 (issue #331) | **Prima stesura** 🟡 DRAFT. Il contratto `MusicBrainzLookupProvider`, la query a due clausole con fallback a una clausola (misurata: la clausola `artist` può azzerare i risultati), il criterio di matching lato client (titolo ∧ artista ∧ durata ±2 s ∧ `score ≥ 95`, con `score=100` per tre recording diversi misurati come non disambiguante), la release MBID in `Album.mbid` scelta per corrispondenza di titolo, i generi dal recording con soglia di voti, la cache senza tabelle nuove (positivo nei campi, negativo in `settings`), il delta di `rekey()` (`mbid:` → `isrc:`), l'integrazione prima del ramo AcousticBrainz, il rate limit 1 req/s con il 503 di MusicBrainz e il limite dichiarato sulla `User-Agent`, 18 edge case, 22 casi di test minimi e gli 12 AC riscritti della Story 4.2. Le **14 decisioni** D-MB.1…D-MB.14 sono chiuse come proposte e da ratificare |
