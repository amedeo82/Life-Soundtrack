---
number: 109
title: "Lookup MusicBrainz: la specifica della Story 4.2 (issue #331)"
date: 2026-12-04
state: 🟢
merged: true
merged_commit: "79453a898a58cd95839946b063bc3a5e28af7e63"
merged_date: "2026-12-04T14:56:49Z"
branch: feat/331-docs-specifica-musicbrainz-lookup-story
pr: 334
claim: kilo-hp-elitebook-a0ba
tags: [enrichment, musicbrainz, spec, metadata, dedup]
---

# Sessione 109 — Lookup MusicBrainz: la specifica della Story 4.2 (issue #331)

> **Issue di tracking**: **#331** (specifica, `agent-ready` → `in-progress`) · **#245** (implementazione della Story 4.2, `needs-spec` fino alla ratifica)
> **Branch**: `feat/331-docs-specifica-musicbrainz-lookup-story`

## Sintesi

La Story 4.2 («MusicBrainz lookup») aveva **tre** acceptance criteria generici e
**nessuna** specifica: «lookup per track name + artist», «cache locale MBID»,
«rispetto rate limit MB». Il progetto aveva già consegnato tutto il resto
dell'infrastruttura (il pacchetto `packages/core/src/enrichment/` della Story
4.1, il limiter MusicBrainz a 1 req/s, la CSP che ammette già
`https://*.musicbrainz.org`), ma **non** il contratto del lookup.

Questa sessione scrive **`docs/28-MUSICBRAINZ-LOOKUP.md` v0.1 🟡 DRAFT**: il
contratto `MusicBrainzLookupProvider`, la query e la sequenza di richieste, il
criterio di matching, la cache, la persistenza, i generi, gli errori, la
privacy, l'integrazione con la pipeline, i test e gli **12 acceptance criteria
riscritti** della Story 4.2. Le **14 decisioni D-MB.1…D-MB.14** sono chiuse
come **proposte**: la ratifica (il merge della PR di ratifica, come per `21`,
`20` e `24`) le rende vincolanti e rende `#245` `agent-ready`.

Le premesse sono **fatti misurati** il 2026-12-04 contro l'API pubblica e
contro il codice, non opinioni:

- `musicbrainz.org/ws/2` risponde 200 e porta `Access-Control-Allow-Origin: *`
  ⇒ **nessun proxy serve** (l'host `api.musicbrainz.org` dichiarato oggi nella
  CSP risponde 500 e non è un endpoint);
- il rifiuto per eccesso di richieste è un **503** con `Retry-After`, non un 429;
- la `User-Agent` non è impostabile dal browser: è un **limite dichiarato**, non
  aggirato (e un proxy per-utente contraddirebbe `ADR-0002`);
- la search **non** restituisce ISRC né generi ⇒ **due richieste** per brano
  (search + lookup), con il lookup solo dopo un match univoco;
- **`score=100` per tre recording diversi** ⇒ il punteggio non disambigua: il
  filtro decisivo è **lato client** (titolo ∧ artista ∧ durata ±2 s ∧
  `score ≥ 95`), e in ambiguità **non si sceglie**;
- la clausola `artist` della query può **azzerare** i risultati anche per brani
  reali (misurato) ⇒ il fallback a una sola clausola è **necessario**, non
  opzionale.

Due difetti emersi leggendo il codice sono **fuori perimetro** e dichiarati:
`artwork.ts` passa un *recording* MBID a `/release/{mbid}` (che vuole un
*release*) — issue **#337** — e `rekey()` promuove solo le chiavi `fuzzy:` (una
track già `mbid:` che riceve l'ISRC non sale a `isrc:`). Il secondo diventa un
deliverable della 4.2; il primo è tracciato a parte. Anche il
`caa_release_mbid` scartato da ListenBrainz è tracciato (issue **#338**).

## Decisioni

Le 14 decisioni sono in `docs/28-MUSICBRAINZ-LOOKUP.md` §3, ciascuna con
l'alternativa scartata. In sintesi: **D-MB.1** host canonico · **D-MB.2** due
richieste · **D-MB.3** query a due clausole con fallback · **D-MB.4** matching
lato client, in ambiguità nessun match · **D-MB.5** normalizzazione unica
(`dedup.normalizeName`) con folding dei diacritici · **D-MB.6** ISRC che non
sovrascrive · **D-MB.7** generi dal recording con soglia di voti · **D-MB.8**
`Album.mbid` = release, scelto per titolo · **D-MB.9** nessuna tabella nuova ·
**D-MB.10** delta di `rekey()` · **D-MB.11** rete diretta, nessun proxy ·
**D-MB.12** 1 req/s e 503 rispettato · **D-MB.13** il lookup precede il ramo
AcousticBrainz · **D-MB.14** guardia sul conflitto di MBID.

## Analisi di avanzamento

Il percorso dell'app è completo end-to-end (EPIC 3 chiuso nella Sessione 107
con l'artwork). Nell'EPIC 4 manca solo la **4.2**, che è l'ultimo anello
«percettivo» del catalogo: senza MBID e ISRC la dedup resta su `fuzzy:`, il
ramo AcousticBrainz della pipeline audio non parte mai (`21§7.1`) e le firme
delle ere restano prive di genere (`04§5`). Con la spec scritta, la catena
residua è: ratifica → implementazione (#245) → `5.2/5.1` (export e purge, il
gate per testare con dati personali reali) → `6.1`. Salute tecnica: nessun
codice applicativo toccato in questa sessione, i gate documentali verdi, il
claim di #331 riacquisito con `-Stale` (era scaduto da ~338 h, TTL 12 h) e
l'ownership della worktree verificato.

## Lesson learned

- **Un punteggio alto non è un'identità**: `score=100` per tre recording
  diversi della stessa query. Il segnale «quanto è simile» e il segnale «è
  questo» sono due cose diverse: il primo lo dà l'indice, il secondo solo il
  confronto dei campi.
- **La stringa esatta è fragile**: la clausola `artist` di una query Lucene
  azzera i risultati per artisti il cui credit locale differisce di un accento
  o di una "&". Il fallback a una clausola più larga, con il filtro spostato
  lato client, recupera quei brani senza perdere l'esattezza.
- **Un identificativo sbagliato è peggio di un identificativo assente**: il
  primo è permanente e inquinante (dedup, copertine, genere dell'era), il
  secondo è recuperabile. Da qui la regola asimmetrica: in ambiguità non si
  sceglie.
- **La cache positiva non è una cache**: è lo stato del brano. Una tabella
  parallela lo duplicherebbe; e il cursore negativo, che serve solo a non
  ritentare, sta in `settings` come ha fatto `artwork.cursor`.

## Documenti aggiornati

- `docs/28-MUSICBRAINZ-LOOKUP.md` — **nuovo**, v0.1 🟡 DRAFT
- `docs/11-BACKLOG.md` — sezione Story 4.2 (`**Stato**:` 🟡, `**Descrizione**`, `**Spec**`, `**Issue**`), voce #19 della lista di priorità, changelog 1.6.39
- `docs/INDEX.md` — riga `28` nella tabella dei documenti, conteggio legacy dei DRAFT, "Prossimo passo tecnico"
- `docs/18-DEV-LOG.md` — entry §60 + changelog 2.43
- `docs/state/sessions/109-musicbrainz-lookup-spec.md` — questo file
- `scripts/generate-bundle.ps1` — `$files` += la spec e la sessione 109
- `docs/BUNDLE.md` — rigenerato
- issue fuori perimetro aperte: **#337** (il ramo artwork usa un recording MBID dove serve un release) e **#338** (`caa_release_mbid` scartato da ListenBrainz)

---

**Claim**: `kilo-hp-elitebook-a0ba` (UTC 2026-12-04)
