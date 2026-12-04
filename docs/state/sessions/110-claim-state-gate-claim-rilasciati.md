---
number: 110
title: "check-claim-state.mjs: il claim vincente ignora i claim rilasciati (issue #335)"
date: 2026-12-04
state: 🟢
merged: true
merged_commit: "ed5ca6c4488d598210db0ff9bd836f543768fa3d"
merged_date: "2026-12-04T14:45:25Z"
branch: feat/335-check-claim-state-mjs-non-filtra-i-claim
pr: 336
claim: kilo-hp-elitebook-a0ba
tags: [devops, protocol, ci, testing]
---

# Sessione 110 — check-claim-state.mjs: il claim vincente ignora i claim rilasciati (issue #335)

> **Issue di tracking**: **#335**
> **Branch**: `feat/335-check-claim-state-mjs-non-filtra-i-claim`
> **Numero di sessione**: **110** — il **109** è occupato dalla Sessione 109 (issue #331, spec MusicBrainz), che è **aperta** ma non ancora mergiata: la procedura di `docs/state/_index.md` calcola il massimo su `origin/main` (108), ma 109 è già impegnato da una PR aperta, e due file con lo stesso `number:` renderebbero il blocco aggregato formalmente in sync e semanticamente falso (fail-open, issue #105).

## Sintesi

Il takeover di un claim scaduto produceva una PR **non mergeabile**: il job
`gates-protocol` era rosso su C6 e la ruleset `main-protection` richiede
`quality` verde.

La causa non era la PR, ma un **difetto del gate**: tre script calcolavano il
claim vincente in modo diverso.

| Dove | Come calcola il vincente | Onora i claim rilasciati? |
|------|---------------------------|----------------------------|
| `scripts/agent-claim.ps1` (`Test-ClaimReleased`, `Get-ActiveClaimWinner`) | id più basso fra i claim **non rilasciati** | ✅ |
| `scripts/check-worktree-ownership.mjs` (`isReleased`, `winningClaim`, Sessione 105) | id più basso fra i claim **non rilasciati** | ✅ |
| `scripts/check-claim-state.mjs` (C3/C6, Sessione 81) | id più basso fra **tutti** i `claim:` | ❌ |

Il claim rilasciato ha **sempre** l'id più basso (è il più vecchio): dopo un
`-Stale` il gate dichiarava vincitore **l'agente che aveva già rilasciato**, e
C6 concludeva «doppio lavoro» sulla PR di chi subentra. Misurato sulla PR #334
(issue #331, claim scaduto da ~338 h):

```
[FAIL] C6: il body dichiara l'agente "kilo-hp-elitebook-a0ba" ma il claim vincente
dell'issue #331 e' di "kilo-HP-EliteBook-35hg7" (commento 6850305280) — doppio lavoro
```

mentre il gate della proprietà della worktree diceva il contrario (`[OK] … il
claim vincente (commento 7217873285)`): **due gate dello stesso protocollo in
disaccordo**.

Il fix è un **porting**: `claimAgent()` e `isReleased()` sono portati in
`check-claim-state.mjs` con la semantica **già** di `agent-claim.ps1` e
`check-worktree-ownership.mjs`. Nessun controllo è indebolito: il filtro
rende il gate **più fedele** alla regola dichiarata in `AGENTS.md`
§"Mantenere il claim" («vince chi ha commentato per primo **tra i claim non
ancora rilasciati**»), e un caso in più è fall-closed (nessun claim attivo ⇒
fallimento, non silenzio).

## Deliverable

- `scripts/check-claim-state.mjs`: `claimAgent()`, `isReleased()`, il claim
  vincente ricalcolato fra i **non rilasciati**, il messaggio di C3 che dice
  quanti claim ci sono e quanti sono attivi, e il fallimento esplicito quando
  **nessun** claim è attivo.
- `scripts/test-claim-state.sh`: tre scenari nuovi (**T17**, **T18**, **T19**) —
  takeover (claim vecchio rilasciato → vince il successivo), tutti rilasciati
  (nessun claim attivo ⇒ fallimento), rilascio **precedente** al claim (il
  claim resta attivo). Da 16 a **19** scenari, tutti verdi.
- `docs/state/sessions/110-claim-state-gate-claim-rilasciati.md` (nuovo) ·
  `docs/18-DEV-LOG.md` §61 · `scripts/generate-bundle.ps1` `$files` ·
  `docs/BUNDLE.md` rigenerato.

## Analisi di avanzamento

Il protocollo è diventato **eseguibile** nella sua parte più difficile: prima
d'ora la procedura `-Stale` di `agent-claim.ps1` poteva dichiarare un claim
vinto e la sua PR risultare **non mergeabile** — l'unico percorso che aggirava
il difetto era non fare il takeover, cioè lasciare l'issue bloccata. Ora il
takeover produce una PR che la CI valuta correttamente. La lezione è di
coerenza fra gate: due gate che implementano la stessa regola in due modi
diversi non sono due gate, sono un gate e un its opposite — e il secondo parla
solo quando il primo tace. Salute tecnica: nessun codice applicativo toccato,
19/19 scenari del gate verdi in locale (Git Bash), i gate di protocollo verdi.

## Lesson learned

- **Un gate che applica la regola a metà è peggio di un gate assente**: il
  filtro dei claim rilasciati mancava proprio nel gate più vecchio, e la sua
  assenza non si vedeva finché nessun takeover era mai avvenuto. Un percorso
  del protocollo mai eseguito è un percorso **non testato**: la copertura dei
  gate deve includere il caso raro, non solo il caso felice.
- **Tre implementazioni della stessa regola sono tre fonti di verità**: la
  semantica del claim vincente era in tre posti (`agent-claim.ps1`,
  `check-worktree-ownership.mjs`, `check-claim-state.mjs`) e due erano
  allineati, il terzo no. Il porting non basta: il mantenimento è il punto.

## Documenti aggiornati

- `scripts/check-claim-state.mjs` — il gate
- `scripts/test-claim-state.sh` — T17, T18, T19
- `docs/state/sessions/110-claim-state-gate-claim-rilasciati.md` — questo file
- `docs/18-DEV-LOG.md` — entry §61 + changelog 2.43
- `docs/INDEX.md` — la versione del DEV-LOG nella sezione legacy
- `scripts/generate-bundle.ps1` + `docs/BUNDLE.md` — `$files` e bundle rigenerato
