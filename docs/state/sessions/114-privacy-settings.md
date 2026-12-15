---
number: 114
title: "Story 5.1 — Impostazioni, pagina dati e manutenzione"
date: 2026-12-15
state: 🟢
merged: true
merged_commit: "3d7515c21463cf7d0958cdc1eff214eddb70972a"
merged_date: "2026-12-15T17:35:36Z"
branch: feat/244-story-5-1---privacy-spec-finale
pr: 344
claim: kilo-hp-elitebook-bdac
---

## Sintesi

Implementata la issue #244, Story 5.1 della spec `docs/27-PRIVACY-DATA-SETTINGS.md`. La nuova `SettingsScreen` è raggiungibile dalla shell e contiene tutti i toggle di `PrivacySettings`, i due hub scrobble, la pagina «Come trattiamo i tuoi dati» in cinque blocchi, la scelta della lingua e la sezione Manutenzione collegata alle funzioni reali del core.

La schermata About non è più dead code: è montata dalla shell, ha un percorso di chiusura e viene raggiunta dal blocco AGPL §13 della pagina dati. Il drift `EXPECTED_SCHEMA_VERSION` di `useDbHealth` è corretto da 4 a 6 e il report di manutenzione verifica lo schema reale.

## Decisioni

| ID | Motivazione |
|----|-------------|
| D-114.1 | La issue #244 è perimetro esclusivo della Story 5.1: export, purge e cancellazione totale restano alla 5.2 e non sono stati implementati. |
| D-114.2 | I toggle di `PrivacySettings` sono tutti esposti con descrizione; la revoca di un hub svuota la sua coda prima del ritorno alla schermata. |
| D-114.3 | La manutenzione invoca `rekey`, `orphanCleanup`, `recount`, `fastCheck` e `quotaCheck` in sequenza e mostra il report; lo stato di salute resta nel core, non nella UI. |
| D-114.4 | `useDbHealth` tiene la connessione in un ref e chiude la connessione allo smontaggio: evita la riapertura ciclica introdotta dal primo wiring e il leak nella navigazione. |

## Analisi di avanzamento

La Fase 6 ha ora una superficie utente reale per privacy, dati e manutenzione: il contratto `PrivacySettings` è leggibile e reversibile dall'utente, la pagina traduce la promessa privacy in cinque blocchi verificabili e About completa l'obbligo AGPL §13. Restano fuori perimetro le azioni export/purge della 5.2 e la sincronizzazione cloud di Fase 2. Il core non cambia schema; la modifica è concentrata nella web app, con allineamento delle chiavi i18n e dei documenti operativi.

## Lesson learned

| # | Osservazione |
|---|--------------|
| 114-1 | Un hook usato da una schermata deve essere verificato nel ciclo di mount/unmount, non solo nel typecheck: la prima forma di `useDbHealth` riniziava l'apertura del DB ogni volta che lo state impostato cambiava la dipendenza dell'effect. |
| 114-2 | Node 26 ombra il `localStorage` di jsdom; i test introdotti usano uno stub esplicito per non ereditare il fallimento preesistente della suite i18n. |
| 114-3 | Una schermata precedentemente non montata può nascondere hardcoded e accessibilità non esercitati: l'About aveva testi italiani fissi e nessun percorso di chiusura. |

## Documenti aggiornati

- `docs/08-COPY-I18N.md`
- `docs/11-BACKLOG.md`
- `docs/16-OPERATIONS.md`
- `docs/18-DEV-LOG.md`
- `docs/INDEX.md`
- `docs/state/stories/5.1-privacy-spec-finale.md`
- `scripts/generate-bundle.ps1`
- `docs/BUNDLE.md`
