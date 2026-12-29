---
number: 115
title: "Story 5.2 — Export e purge"
date: 2026-12-27
state: 🟢
merged: true
merged_commit: "665bf16e0f47593dfb04ad81fad7b27b6dd85450"
merged_date: "2026-12-29T17:18:57Z"
branch: feat/246-story-5-2---export-e-purge
pr: 345
claim: kilo-HP-ELITEBOOK-eahn
---

## Sintesi

Implementata la issue #246, Story 5.2 della spec `docs/27-PRIVACY-DATA-SETTINGS.md`: le quattro funzioni obbligatorie di `09-PRIVACY-SECURITY.md` §6.1 ora esistono tutte e sono esposte in **Impostazioni → Dati** con pulsanti prominenti (D-22.7).

Nel core (`packages/core/src/db/dataExport.ts`): `exportAll` (JSON con tutte le 15 tabelle + manifest `counts`/`containsIp`/`schemaVersion`/`appVersion`, D-27.3), `exportListensCsv` (RFC 4180 con BOM UTF-8), `purgeInsights` (transazionale) e `deleteAll` (una transazione che svuota tutte le tabelle, D-27.1: non `db.delete()`); `purgeIp` restituisce il numero di righe bonificate. Le credenziali dei hub restano fuori dall'export (D-27.2).

Nella web app: `DataPanel` con export JSON/CSV (download via anchor temporaneo), purge con conteggio detto all'utente, cancellazione totale con **doppia conferma** a parola chiave (`ELIMINA`/`DELETE`) e ritorno allo stato vuoto senza reload (`onDataErased` porta `App` a onboarding); la cancellazione azzera anche le impostazioni privacy in localStorage (`09§6.1`). 15 nuove chiavi i18n in it/en.

## Decisioni

| ID | Motivazione |
|----|-------------|
| D-115.1 | `purgeIp` conta solo le righe che avevano davvero un IP (filtro `.and()` sulla collection): «N ascolti bonificati» non deve mentire sulle righe già pulite. |
| D-115.2 | Il manifest conta le righe **presenti nel file** (la `settings` esclusa le credenziali): il manifest descrive il file che esce, non il database grezzo. |
| D-115.3 | `DataPanel` calcola `containsIp` con query al DB (stesso predicato del manifest) invece di ri-serializzare il blob: il warning D-27.3 non dipende da `Blob.text()` (assente in jsdom) e costa una query, non un export doppio. |
| D-115.4 | La doppia conferma confronta la parola chiave tradotta (`settings.delete.keyword`): la friction è nella lingua dell'utente, non in una costante italiana. |
| D-115.5 | In demo mode la shell non passa `onDataErased`: il database demo è usa-e-getta e le impostazioni privacy dell'utente non si toccano. |

## Analisi di avanzamento

L'EPIC 5 è ora completo su entrambe le storie: la 5.1 (Sessione 114) ha dato all'app la superficie utente di privacy e manutenzione, la 5.2 chiude il cerchio della promessa — export (art. 15/20 GDPR), purge selettivi e cancellazione totale (art. 17) — rendendo la privacy **eseguibile** dall'utente invece che dichiarativa. Il gate «test con dati personali reali» della matrice di testabilità (5.2) è ora sbloccabile: un utente reale può esportare il proprio diario e cancellarlo. Resta la 6.1 (upgrade toolchain, post-implementazione) come unico step del catalogo non fatto.

## Lesson learned

| # | Osservazione |
|---|--------------|
| 115-1 | Il `Blob` di jsdom 25 non implementa `text()`/`arrayBuffer()`: i test UI non ispezionano il contenuto dei file generati (coperto dai test core in ambiente node) e il codice di produzione non deve dipendere da quei metodi. |
| 115-2 | `waitFor` su un side effect (blob catturato) non basta ad aspettare lo stato UI: il render segue la query asincrona. Bisogna aspettare l'elemento, non l'artefatto. |
| 115-3 | Dexie tiene istanze di `Table` distinte tra `db.contexts` e `db.tables`: uno spy sull'accessore della classe non intercetta le chiamate di un codice che itera `db.tables`. |
| 115-4 | Il testo copiato dall'output di PowerShell 5.1 arriva con mojibake (l'em-dash «—» diventa la firma di doppia codifica descritta in `AGENTS.md` §F9-ter): i file si leggono con il tool read (UTF-8 corretto) e il gate `check-encoding.mjs` va eseguito prima del commit, non solo in CI. |

## Documenti aggiornati

- `docs/08-COPY-I18N.md`
- `docs/09-PRIVACY-SECURITY.md`
- `docs/11-BACKLOG.md`
- `docs/18-DEV-LOG.md`
- `docs/INDEX.md`
- `docs/state/stories/5.2-export-purge.md`
- `README.md`
- `scripts/generate-bundle.ps1`
- `docs/BUNDLE.md`