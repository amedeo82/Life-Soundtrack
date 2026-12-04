---
number: 111
title: "La ratifica della spec del lookup MusicBrainz (issue #339)"
date: 2026-12-04
state: 🟢
merged: true
merged_commit: "eefe9728d8c21854bd3fdba76cd5005a01025f20"
merged_date: "2026-12-04T15:34:46Z"
branch: feat/339-ratifica-della-spec-28-musicbrainz-looku
pr: 340
claim: kilo-hp-elitebook-a0ba
tags: [enrichment, musicbrainz, spec, dedup, ratifica]
---

# Sessione 111 — La ratifica della spec del lookup MusicBrainz (issue #339)

> **Issue di tracking**: **#339** (ratifica della spec) · **#245** (implementazione della Story 4.2, diventa `agent-ready`)
> **Branch**: `feat/339-ratifica-della-spec-28-musicbrainz-looku`
> **Numero di sessione**: **111** — il massimo su `origin/main` era 110 (Sessione 110, issue #335).

## Sintesi

La Story 4.2 aveva una spec **v0.1 🟡 DRAFT** (`docs/28-MUSICBRAINZ-LOOKUP.md`,
Sessione 109, issue #331) con le **quattordici decisioni D-MB.1…D-MB.14** chiuse
come proposte. Questa sessione **ratifica** la spec: `🟡 DRAFT v0.1` →
**`🟢 APPROVED v1.0`**, le decisioni diventano **vincolanti**, i **12
acceptance criteria** riscritti sostituiscono i tre originali (non verificabili),
e l'issue di implementazione **#245** passa da `needs-spec` a **`agent-ready`**.

Il testo normativo della spec **non è stato riscritto**: la ratifica chiude le
decisioni. Sono state invece allineate le **sette sezioni legacy** che la spec
toccava, e sono state trovate e corrette **tre cose che la stesura aveva
dichiarato male**:

1. **Il conteggio degli AC**: la §17 ha **12** bullet, e il numero dichiarato
   in cinque documenti era **11** (verificato meccanicamente contando i bullet,
   non a occhio);
2. **La premessa sulla CSP** (§2.10): la v0.1 diceva che
   `https://*.musicbrainz.org` coprisse `https://musicbrainz.org` — ma per la
   grammatica CSP il wildcard **non** copre il dominio nudo, e l'host che non è
   un endpoint era dichiarato al suo posto. Quindi l'host canonico **non era
   ammesso** e ogni chiamata di lookup sarebbe stata **bloccata**: un difetto
   che avrebbe fatto fallire l'intera story al primo test reale;
3. **La riga 0.8 del changelog di `09-PRIVACY-SECURITY.md`** era spezzata da
   quattro caratteri **CR sciolti** che avevano sostituito la sequenza `` `r ``
   di `retainDeviceType`/`retainDeviceDetail`/`retainIp`/`retainCountry`: la
   riga della tabella non era renderizzabile, e nessun gate lo segnalava.

## Decisioni

Le 14 decisioni sono in `docs/28-MUSICBRAINZ-LOOKUP.md` §3 (ciascuna con
l'alternativa scartata) e sono **ratificate**: host canonico
`musicbrainz.org/ws/2` · due richieste per brano · query a due clausole con
fallback · matching lato client e «in ambiguità nessun match» · normalizzazione
unica con folding dei diacritici · ISRC che non sovrascrive · generi dal
recording con soglia di voti · `Album.mbid` = release per corrispondenza di
titolo · nessuna tabella nuova · delta di `rekey()` · rete diretta senza proxy ·
1 req/s e 503 rispettato · il lookup prima del ramo AcousticBrainz · guardia
sul conflitto di MBID.

## Analisi di avanzamento

La ratifica chiude l'ultimo anello documentale dell'EPIC 4: la Story 4.2 è ora
**implementabile da parte di un agente** con un contratto vincolante (la porta
del provider, il criterio di matching, i 12 AC e i 10 deliverable sono
specifici, non suggestioni). Il ramo AcousticBrainz della pipeline audio resta
con condizionato all'MBID e **non parte finché la 4.2 non è implementata**:
`21§7.1` ora lo dice senza ambiguità («la specifica è approvata, l'implementazione
no»), ed è la formula esatta che userà chi prenderà #245. Restano, fuori
perimetro e tracciate: **#337** (il ramo Cover Art Archive riceve un recording
MBID dove serve un release) e **#338** (`caa_release_mbid` scartato da
ListenBrainz). Salute tecnica: nessun codice applicativo toccato in questa
sessione (è una ratifica documentale); i gate di protocollo verdi.

## Lesson learned

- **Una premessa non verificata è un difetto che aspetta il momento peggiore**:
  la v0.1 affermava che il wildcard CSP coprisse il dominio nudo, e l'affermazione
  era falsa. Non l'avevo misurata, l'avevo dedotta, e la deduzione era
  sbagliata — il wildcard CSP copre i **sottodomini**. Il costo dell'errore
  sarebbe stato una story interamente bloccata dal primo test, cioè tardi.
  Regola: **un fatto che viene da un altro sistema si misura, non si deduce**.
- **Un conteggio dichiarato in più posti va verificato meccanicamente**:
  «12 AC» ripetuto in cinque documenti, con il numero sbagliato in tutti e
  cinque, perché il numero era stato copiato a mano dalla sezione. Contare i
  bullet dello spec costa un comando e chiude la classe di errore.
- **Un carattere di controllo dentro una parola è invisibile alla revisione**:
  i quattro CR sciolti di `09` non si vedono nel diff di una riga lunga, ma
  rendono la riga non renderizzabile. Sono la stessa classe della doppia
  codifica: il gate di encoding li segnala solo se cerca il pattern del
  mojibake, e un CR sciolto non è mojibake.

## Documenti aggiornati

- `docs/28-MUSICBRAINZ-LOOKUP.md` — **v1.0 🟢 APPROVED** (+ premessa §2.10 sulla CSP, §11.5 riscritta, §19 aggiornata, changelog 1.0)
- `docs/02-DATA-SCHEMA.md` — **v1.9**: semantica dei tre MBID in §3.3, promozione `rekey()` anche da `mbid:` in §5, changelog 1.9
- `docs/05-ARCHITECTURE.md` — **v1.7**: §6.4 (il ramo metadati) e la tabella dei tre rami in §6.3, changelog 1.7
- `docs/09-PRIVACY-SECURITY.md` — **v0.9**: §3.3 (cosa esce) e §4 (la fingerprint al posto della query), **riparata la riga 0.8** spezzata dai CR sciolti, changelog 0.9
- `docs/12-DEVOPS.md` — **v1.10**: §2.1 (la CSP dichiarata: `https://musicbrainz.org` esplicito e senza wildcard), changelog 1.10
- `docs/14-GLOSSARY.md` — **v1.2**: voci Recording MBID / Artist MBID / Release MBID, changelog 1.2
- `docs/21-AUDIO-FEATURES.md` — **v1.3**: §7.1 e la cascata (§7.2) dicono che il prerequisito è approvato ma non ancora implementato, changelog 1.3
- `docs/11-BACKLOG.md` — **v1.6.40**: la Story 4.2 passa a **implementabile** con i 12 AC ratificati, la voce #19 della priorità, changelog 1.6.40
- `docs/INDEX.md` — riga `28` 🟢 APPROVED v1.0, conteggi legacy, "Prossimo passo tecnico"
- `docs/state/stories/4.2-musicbrainz-lookup.md` — **nuovo** (stato `todo`: la story è implementabile, non implementata)
- `docs/state/sessions/111-ratifica-spec-28-musicbrainz.md` — questo file
- `docs/18-DEV-LOG.md` — entry §62 + changelog 2.45
- `apps/web/src/security/hosts.ts` — la costante `MUSICBRAINZ_HOST` (l'host canonico, dominio nudo)
- `apps/web/src/security/csp.ts` + `apps/web/index.html` — la `connect-src` applicata allineata alla dichiarazione (il test `csp.test.ts` fallisce se divergono)
- `apps/web/src/security/__tests__/csp.test.ts` — le aspettative allineate e un caso che verifica che il wildcard e l'host inesistente non siano ammessi
- `scripts/generate-bundle.ps1` + `docs/BUNDLE.md` — `$files` e bundle rigenerato
- issue **#245** — `needs-spec` → **`agent-ready`**, body riallineato alla spec v1.0 e ai 12 AC

---

**Claim**: `kilo-hp-elitebook-a0ba` (UTC 2026-12-04)
