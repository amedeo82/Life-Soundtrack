---
number: 113
title: "apply-merge-state.mjs: la data di merge delle story era vuota (issue #342)"
date: 2026-12-04
state: 🟢
merged: true
merged_commit: "3d3a495dbdc655c76fc252459bff44bce0ca4ea6"
merged_date: "2026-12-04T17:19:19Z"
branch: feat/342-apply-merge-state-mjs-scrive-merged-date
pr: 343
claim: kilo-hp-elitebook-a0ba
tags: [devops, protocol, ci, testing]
---

# Sessione 113 — apply-merge-state.mjs: la data di merge delle story era vuota (issue #342)

> **Issue di tracking**: **#342**
> **Branch**: `feat/342-apply-merge-state-mjs-scrive-merged-date`
> **Numero di sessione**: **113** — il massimo su `origin/main` era 112 (Sessione 112, il lookup MusicBrainz).

## Sintesi

Dopo il merge della PR #341 (Story 4.2 — il lookup MusicBrainz) la **CI su `main` è
diventata rossa**: il job `gates-docs` e l'aggregatore `quality` fallivano con

```
[FAIL] 4.2-musicbrainz-lookup.md: `merged_date` non coincide con la data di merge della PR #341
       (dichiarato: "(vuoto)", reale: "2026-12-04T16:39:21Z")
```

La causa non era lo state file: era **il writer**. `scripts/apply-merge-state.mjs`
calcolava la data delle story **a livello di modulo**:

```js
const mergedDate = mergedAt ? mergedAt.slice(0, 10) : '';
```

La riga viene valutata **quando il modulo viene caricato**, e in quel momento
`mergedAt` è ancora `null`: il valore della data arriva dopo, dalla API, dentro
`ensurePrData()`. Nel percorso di produzione — il workflow chiama il writer
**senza** `--sha`/`--date` — la data delle story era quindi **sempre vuota**. Le
**sessioni** non ne risentono: leggono `mergedAt` al momento della scrittura.

Il fix è una riga di sostanza: la data delle story è ora **letta al momento della
scrittura** (`storyMergedDate()`), dopo `ensurePrData()`. Il valore dipende da
*quando* la PR è stata letta, non da *quando* il modulo è stato valutato.

## Il perché la suite non lo aveva visto

Gli scenari di `scripts/test-apply-merge-state.mjs` invocavano il writer con
`--sha SHA --date DATE`: con la data **da riga di comando**, `mergedAt` è
valorizzata al caricamento e la data delle story risultava corretta. Il
**percorso di produzione non era mai stato esercitato**.

Ora lo è: il nuovo scenario **T10** gira il writer **senza** `--sha`/`--date`
contro un **server HTTP finto** che fa da API, e lo story file deve ricevere una
`merged_date` **non vuota**. La suite passa da 36 a **37 assert**.

Lo scenario, alla prima esecuzione, si è bloccato: e il sintomo sembrava un
altro bug. La causa era nel **test**: `execFileSync` **blocca** il process loop
del padre — che è il server — e il figlio non veniva mai servito (deadlock: il
figlio aspetta la connessione, il padre non accetta finché il figlio non
esce). Il test ora esegue il writer in modo asincrono (`spawn`).

## Decisioni

| Scelta | Perché |
|--------|--------|
| Leggere la data **al momento della scrittura** invece di correggere l'ordine di inizializzazione | Il modulo non deve conoscere il momento in cui la PR verrà letta: la dipendenza è implicita e fragile |
| Non cambiare il **formato** (`YYYY-MM-DD` per le story, ISO-8601 per le sessioni) | È lo schema (`docs/state/_index.md`): il bug era il *valore*, non il formato |
| Aggiungere il caso di regressione con una **API finta** | Un test che simula solo la riga di comando non copre il percorso che il workflow usa davvero |
| Sanare anche lo **state file** della 4.2 (rimuovere il campo `merged:`, che lo schema delle story non prevede) | Io avevo copiato i campi in stile *sessione*: il drift veniva da lì, e il gate l'ha segnalato correttamente |

## Analisi di avanzamento

Il protocollo è tornato **verde su `main`** e, più importante, il writer ha un
test che copre il percorso che il workflow usa davvero. La lezione che resta
non è sul writer ma sul **metodo**: la suite passava perché simulava
l'invocazione che le faceva comodo, non quella che il protocollo usa.

Salute tecnica: `node scripts/test-apply-merge-state.mjs` → 37 assert, 0
falliti; `check-merge-state.mjs` → 0 falliti; `check-protocol-consistency.mjs` →
6 check; `check-encoding.mjs` → 0 errori; bundle in sync.

## Lesson learned

- **Un test che simula solo il modo felice dell'invocazione non copre il
  percorso di produzione**: il writer ha due modi di imparare il merge commit e la
  data (riga di comando o API) e la suite ne esercitava uno solo.
- **Un deadlock fra processo padre e figlio si presenta come un bug nel
  prodotto**: il sintomo («il writer è appeso») puntava al writer, la causa
  era nel test. Quando un test si blocca, la prima domanda è *dove si blocca*,
  non *chi è buggato*.
- **Il gate che segnala il drift ha ragione**: il `check-merge-state.mjs` ha
  visto che la data dichiarata non coincideva con quella reale, e la causa era
  il writer. La regola del protocollo («se un gate segnala un drift, il drift si
  corregge nel file che il gate indica — non nel gate») ha indicato il file
  giusto.

## Documenti aggiornati

- `scripts/apply-merge-state.mjs` — la data delle story letta al momento della scrittura
- `scripts/test-apply-merge-state.mjs` — lo scenario **T10** (percorso di produzione, API finta) e l'esecuzione asincrona
- `docs/state/stories/4.2-musicbrainz-lookup.md` — il drift sanato (`merged_date` reale, campo `merged:` rimosso)
- `docs/11-BACKLOG.md` — la Story 4.2 passa a **✅ DONE** e la riga dell'EPIC 4 nella tabella delle roadmap, changelog 1.6.42
- `docs/INDEX.md` — il «Prossimo passo tecnico» e la versione del DEV-LOG
- `docs/18-DEV-LOG.md` — entry §64 + changelog 2.47
- `docs/state/sessions/113-apply-merge-state-merged-date.md` — questo file
- `scripts/generate-bundle.ps1` + `docs/BUNDLE.md` — `$files` e bundle rigenerato

---

**Claim**: `kilo-hp-elitebook-a0ba` (UTC 2026-12-04)
