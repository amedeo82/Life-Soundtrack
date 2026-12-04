---
number: 112
title: "Story 4.2: il lookup MusicBrainz (issue #245)"
date: 2026-12-04
state: 🟢
merged: true
merged_commit: "fa9f8f5ca4b3c8686c493ab237052b162bb95f8e"
merged_date: "2026-12-04T16:39:21Z"
branch: feat/245-story-4-2-musicbrainz-lookup
pr: 341
claim: kilo-hp-elitebook-a0ba
tags: [enrichment, musicbrainz, dedup, metadata, csp]
---

# Sessione 112 — Story 4.2: il lookup MusicBrainz (issue #245)

> **Issue di tracking**: **#245** (implementazione della Story 4.2)
> **Branch**: `feat/245-story-4-2-musicbrainz-lookup`
> **Numero di sessione**: **112** — il massimo su `origin/main` era 111 (Sessione 111, ratifica della spec).

## Sintesi

La Story 4.2 è implementata: il catalogo impara a riconoscere i propri brani per
**recording MBID**, **ISRC**, **release MBID** e **generi**, con un provider che
cerca per titolo + artista e **non sceglie** quando i candidati sono ambigui.

Il contratto è quello ratificato nella Sessione 111 (`docs/28-MUSICBRAINZ-LOOKUP.md`
v1.0 🟢 APPROVED): le **quattordici decisioni** D-MB.1…D-MB.14 sono state
implementate **alla lettera**, e i dodici acceptance criteria sono coperti dai
**42 test** nuovi (più i 730 preesistenti del core, verdi).

La parte che la spec non poteva scrivere è stata **misurata sul codice**, e ha
prodotto **tre scostamenti dichiarati** (tutti nello state file della story):

1. **Il client HTTP sta nel core, non in `apps/web`** (T4.2.9). Le app non
   possono importare i tipi del core: i `types` del subpath risolvono su
   `dist/`, e il `typecheck` di `@ls/web` gira **prima** del `build` del core
   (in `turbo.json` solo `build` ha `dependsOn: ["^build"]`). Il limite che la
   spec voleva — *il provider non chiama `fetch`* — è rispettato: il provider
   chiama la porta `HttpClient`, e la porta è implementata a parte
   (`packages/core/src/enrichment/http-client.ts`), dove vivono già le chiamate
   `fetch` degli adapter.
2. **`MusicBrainzQuery` ha un campo `albumName` opzionale**. La spec sceglie il
   release per **titolo** (`28§7.2`), e il titolo dell'album ce l'ha solo chi
   chiama il provider: il campo è **solo locale** e **non entra mai nella
   query** — il nome dell'album non esce dal dispositivo (`28§11.1`).
3. **La persistenza verifica da sé la corrispondenza del titolo** dell'album
   prima di scrivere `Album.mbid`. La difesa è in profondità: il provider ha
   già scelto il release, ma è **lì** che il dato viene scritto, e meglio
   nessun dato che un dato inventato.

Una quarta cosa è cambiata per via delle conseguenze: **`rekey()` promuove
anche dalle chiavi `mbid:`** (D-MB.10). Prima una track con l'MBID che
riceveva l'ISRC dal lookup restava in DEDUP-2 pur avendo l'ISRC.

## Decisioni

Le 14 D-MB.1…D-MB.14 sono in `docs/28-MUSICBRAINZ-LOOKUP.md` §3. Le scelte
**di implementazione** che la spec lasciava aperte, e che sono qui:

| Scelta | Perché |
|--------|--------|
| Il filtro è **lato client** e il punteggio è solo una soglia | `score=100` per tre recording diversi della stessa query (misurato): il punteggio non disambigua |
| La query a **due clausole** con fallback a **una** | la clausola `artist` azzera i risultati per artisti con accenti o artisti joinati (misurato) |
| Il fallback scatta **solo** a zero risultati | una richiesta in più solo quando è servita |
| La durata si confronta **solo** se entrambe è nota e affidabile | `02§5`: alcune fonti hanno durata non affidabile |
| Il folding dei **diacritici** sta nel confronto, non in `normalizeName()` | changing `normalizeName()` cambierebbe i `canonicalKey` già scritti |
| Il **cursore** sta in `settings` (`musicbrainz.cursor`), non in `searchQueries` | `searchQueries` non ha un modello di esito né un TTL (`28§2.9`) |
| La **fingerprint** è `sha1` dei nomi normalizzati, 16 hex | non è la query: `09§4` vieta di persisterla |
| Il **conflitto** non scrive nulla e va nel log | due track con lo stesso MBID renderebbero la dedup incoerente (D-MB.14) |
| Il job ha **budget 5 min/giorno**, concurrency 1, toggle come primo accesso | `05§6.1`, `21§10.4` |

## Analisi di avanzamento

L'EPIC 4 ha ora la sua ultima story implementata: con il lookup MusicBrainz il
catalogo smette di essere un elenco di stringhe. La catena si chiude:
`Track.mbid` (recording) e `Track.isrc` fanno salire la dedup da `fuzzy:` a
`isrc:`/`mbid:` (`02§5`), il ramo **AcousticBrainz** della pipeline audio ha
finalmente il suo prerequisite (`21§7.1`), e `Track.genres` dà alla firma delle
ere una distribuzione di generi (`04§5`).

Restano **fuori perimetro**, tracciati e non implementati: **#337** (il ramo
Cover Art Archive riceve un *recording* MBID dove serve un *release*: il dato
giusto ora esiste in `Album.mbid`, ma la correzione del codice è un'altra
issue) e **#338** (`caa_release_mbid` scartato da ListenBrainz, che
risparmierebbe metà delle richieste per i brani che vengono da lì).

Salute tecnica: `pnpm verify` verde su lint, typecheck e build; **730 test**
del core verdi (più i 2 di performance) e 216/224 del web — gli 8 falliti sono
i test del `localStorage`, **preesistenti** e riprodotti anche senza le
modifiche di questa sessione: su Node 26 il `globalThis.localStorage`
sperimentale (che vale `undefined` senza `--localstorage-file`) **ombreggia**
quello di jsdom, mentre la CI gira su Node 24.

## Lesson learned

- **Una specifica ratificata può essere sbagliata nel presupposto, non nel
  contratto**: la spec diceva che il client HTTP stava in `apps/web` e il
  presupposto — *le app possono importare i tipi del core* — era falso: i
  `types` del subpath risolvono su `dist/` e il `typecheck` gira prima del
  `build`. La regola che salva è la stessa che vale per le premesse di
  MusicBrainz: **un fatto che viene da un altro sistema si misura, non si
  deduce**. Il presupposto si misura guardando `turbo.json` e il `package.json`
  del package: due secondi, e la decisione è takes due minuti.
- **La difesa in profondità va dove il dato viene scritto**: il provider
  sceglieva già il release giusto, ma la verifica del titolo è stata rimessa
  nella persistenza, perché è lì che il dato finisce sul disco. Un controllo
  solo a monte è un controllo che una seconda implementazione può dimenticare.
- **Un test che non copre l'ambiente non copre il codice**: i test del
  `localStorage` sono falliti per la versione di Node, non per una regressione.
  Verificarlo **con le modifiche in stash** (i fallimenti restano identici)
  distingue un artefatto dell'ambiente da un danno vero — e il messaggio
  «preesistente, non mio» va scritto nella PR, non pensato.

## Documenti aggiornati

- `packages/core/src/enrichment/types.ts` — i tipi del provider (T4.2.1)
- `packages/core/src/enrichment/musicbrainz.ts` — il provider (T4.2.2)
- `packages/core/src/enrichment/musicbrainz-store.ts` — la persistenza e la fingerprint (T4.2.3)
- `packages/core/src/enrichment/musicbrainz-job.ts` — il job (T4.2.6)
- `packages/core/src/enrichment/http-client.ts` — l'implementazione della porta `HttpClient` (T4.2.9)
- `packages/core/src/enrichment/index.ts` — il barrel
- `packages/core/src/db/settings.ts` — il cursore `musicbrainz.cursor` (T4.2.4)
- `packages/core/src/db/rekey.ts` — la promozione `mbid:` → `isrc:` (T4.2.5)
- `packages/core/src/enrichment/__tests__/musicbrainz.test.ts` — i test del provider
- `packages/core/src/enrichment/__tests__/musicbrainz-persistence.test.ts` — i test di persistenza, cursore, rekey e job
- `fixtures/api-mocks/musicbrainz/` — i sette mock delle API esterne (T4.2.7)
- `apps/web/src/i18n/locales/it.json`, `en.json` — le sei chiavi `enrichment.musicbrainz.*` (T4.2.10)
- `apps/web/src/__tests__/enrichment-i18n.test.ts` — il test del namespace
- `docs/state/stories/4.2-musicbrainz-lookup.md` — lo stato della story (👀 in review)
- `docs/state/sessions/112-musicbrainz-lookup.md` — questo file
- `docs/18-DEV-LOG.md` — entry §63 + changelog 2.46
- `docs/11-BACKLOG.md` — la sezione Story 4.2 e il changelog 1.6.41
- `docs/INDEX.md` — il «Prossimo passo tecnico»
- `scripts/generate-bundle.ps1` + `docs/BUNDLE.md` — `$files` e bundle rigenerato

---

**Claim**: `kilo-hp-elitebook-a0ba` (UTC 2026-12-04)
