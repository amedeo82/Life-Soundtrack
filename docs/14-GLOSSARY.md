# 14 — Glossario di Dominio

> Status: 🟢 APPROVED · Versione 1.2 · Sessione 111 (2026-12-04, issue #339)
> Definizioni univoche. In caso di conflitto tra un documento e questo glossario, vale questo glossario (finché non viene aggiornato).

## Termini di dominio

| Termine | Definizione |
|---------|-------------|
| **Listen Event** | Un singolo evento di ascolto: brano, istante, durata, contesto. Atomo del sistema (`ListenEvent`) |
| **Scrobble** | La registrazione automatica di un ascolto verso un hub esterno (Last.fm, ListenBrainz, Maloja) |
| **Sessione di ascolto** | Sequenza continua di listen event separati da pause inferiori al gap threshold (default 30 min) |
| **Era musicale** | Periodo prolungato (settimane/mesi) con caratteristiche musicali ed emotive coerenti, rilevato per clustering |
| **Mood** | Stato emotivo prevalente di un periodo, derivato da valence/energy. Valori: sad, angry, neutral, calm, happy, excited |
| **Ricordo (Memory)** | Insight di tipo memoriale: on_this_day, first_time, milestone, return, seasonal |
| **Evento (Event)** | Anomalia rilevata nei pattern di ascolto che suggerisce un cambiamento significativo (picco, crollo, esplorazione, silenzio) |
| **Insight** | Risultato derivato dell'analysis engine, persistito con verdetto utente (pending/confirmed/corrected/dismissed) |
| **Valence** | Punteggio 0..1 di positività emotiva percepita del brano |
| **Energy** | Punteggio 0..1 di intensità/attivazione del brano |
| **Danceability** | Punteggio 0..1 di attitudine al ballo del brano |
| **Audio features** | Caratteristiche musicali di un brano (valence, energy, danceability, BPM, tonalità…): **misurate** (calcolate dal segnale audio), **derivate** (ricavate da altri predittori, es. le classi `mood_*` di AcousticBrainz) o **stimate** (euristica dai soli metadata). Solo le misurate e le derivate alimentano il mood tracker (`21-AUDIO-FEATURES.md` §12) |

## Identificatori

| Termine | Definizione |
|---------|-------------|
| **ISRC** | International Standard Recording Code: identificativo univoco di una *registrazione* (12 caratteri) |
| **MBID** | MusicBrainz Identifier: UUID di un'entità MusicBrainz (recording, artist, release) — vedi le tre voci seguenti: **non sono interscambiabili** |
| **Recording MBID** | MBID di un **recording** (la registrazione del brano): è il dato che identifica `Track.mbid` e che AcousticBrainz usa come chiave di lookup (`28§7`) |
| **Artist MBID** | MBID di un **artista**: identifica `Artist.mbid` (`28§7`) |
| **Release MBID** | MBID di un **release** (l'edizione dell'album): è il dato che il ramo Cover Art Archive chiama (`GET https://coverartarchive.org/release/{mbid}`). **Un recording MBID non identifica un release**: la richiesta riceve un 404. Da non confondere con il **release-group** (l'insieme delle edizioni) (`02§3.3`, `28§7`, `24§2`) |
| **UPC** | Codice univoco di un *prodotto* (album/release) |
| **canonicalKey** | Chiave di deduplicazione traccia: ISRC → MBID → fuzzy hash (regole DEDUP) |
| **eventKey** | Chiave di idempotenza di un listen event (platform + sourceEventId o hash) |
| **platformIds** | Mappa degli identificatori originali dello stesso brano sulle varie piattaforme |

## Architettura

| Termine | Definizione |
|---------|-------------|
| **Adapter** | Modulo che converte il formato di una piattaforma nel formato unificato |
| **Formato unificato** | Schema di `ListenEvent` e entità collegate (02-DATA-SCHEMA) |
| **Local-first** | I dati vivono sul dispositivo; il cloud è opzionale e aggiuntivo |
| **Privacy-first** | Nessuna PII esce dal dispositivo senza toggle esplicito dell'utente |
| **derivedVersion** | Hash del set di parametri che ha generato sessioni/insight; abilita ricalcolo coerente |
| **Fixture** | Dataset sintetico di test in `fixtures/synthetic-history/` |
| **ADR** | Architecture Decision Record: decisione architetturale registrata in `docs/13-ADR/` |

## Processo

| Termine | Definizione |
|---------|-------------|
| **agent-ready** | Label di issue la cui specifica è APPROVED: un agente può lavorarci |
| **needs-spec** | Label di issue bloccata in attesa di specifica |
| **APPROVED / DRAFT** | Stato di un documento: vincolante per gli agenti / in discussione |
| **Boss** | Project owner (@amedeo82), unica autorità di approvazione |

---

## Changelog

| Versione | Data | Modifiche |
|----------|------|-----------|
| 0.1 | Sessione 1 | Prima versione |
| 1.0 | Sessione 1 | 🟢 APPROVED · Versione 1.0 · Sessione 1 |
| 1.1 | 2026-10-28 (issue #187) | **§"Termini di dominio" — voce `Audio features`**: la ratifica della spec `21-AUDIO-FEATURES.md` (v1.0 🟢 APPROVED) introduce la distinzione che il glossario non aveva: una feature è **misurata** (calcolata dal segnale audio), **derivata** (ricavata da altri predittori, es. le classi `mood_*` di AcousticBrainz) o **stimata** (euristica dai soli metadata). Solo le misurate e le derivate alimentano il mood tracker (`21§12`, D-AF.4): il fallback euristico copre il catalogo per la UI, ma è un segnale inventato e non entra nell'analisi. Header allineato (era fermo a v1.0 dalla Sessione 1) |
| 1.2 | 2026-12-04 (issue #339) | **§"Identificatori" — i tre MBID distinti**: la ratifica della spec `28-MUSICBRAINZ-LOOKUP.md` (v1.0 🟢 APPROVED) rende necessaria la distinzione che il glossario non aveva: **recording** (la registrazione del brano → `Track.mbid`, la chiave di lookup di AcousticBrainz), **artist** (→ `Artist.mbid`) e **release** (l'edizione dell'album → `Album.mbid`, il dato che il ramo Cover Art Archive chiama con `/release/{mbid}`). I tre **non sono interscambiabili**: un recording MBID passato a quel endpoint riceve un 404 (`02§3.3`, `28§2.7`, `28§7`, `24§2`). La voce «MBID» ora rinvia alle tre voci specifiche |