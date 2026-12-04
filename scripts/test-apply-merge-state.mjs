#!/usr/bin/env node
/**
 * Test di `scripts/apply-merge-state.mjs` (issue #275, issue #297).
 *
 * Il caso che ha motivato il fix #275: una PR puo' consegnare **piu' file di
 * sessione** (una sola issue, piu' blocchi di lavoro distinti). La versione
 * precedente abortava e nessuna delle sessioni riceveva `merged: true`: i
 * blocchi aggregati mostravano «non ancora mergiato (PR #N)» per sempre — il
 * drift che il gate `check-merge-state.mjs` esiste per intercettare.
 *
 * Il caso che ha motivato il fix #297: le **story** hanno un frontmatter
 * diverso (`status: done` invece di `state: <chiuso>` + `merged: true`) e non
 * erano coperte dal writer: una story mergiata restava `status: in-review`
 * per sempre, con la CI verde (il caso reale e' la Story 2.5, PR #295).
 *
 * Ogni scenario costruisce una directory con `docs/state/sessions/` e
 * `docs/state/stories/` e verifica l'uscita e il contenuto dei file. Lo SHA e
 * la data sono passati come argomenti: il test non tocca la rete.
 *
 * Uso: node scripts/test-apply-merge-state.mjs
 * Exit code: 0 = tutti gli scenari passano, 1 = almeno uno fallisce.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const TOOL = join(HERE, 'apply-merge-state.mjs');
const SHA = '89573176e80ef24b4f4015ab03fbd954de823b15';
const DATE = '2026-11-02T11:42:46Z';

let failures = 0;
let checks = 0;

function ok(message) {
  console.log(`[OK] ${message}`);
}

function fail(message) {
  console.error(`[FAIL] ${message}`);
  failures++;
}

function assert(condition, message) {
  checks++;
  if (condition) ok(message);
  else fail(message);
}

const dirs = [];
function cleanup() {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
}
process.on('exit', cleanup);

function makeRepo(sessionFiles, storyFiles = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ls-merge-state-'));
  for (const [name, content] of Object.entries(sessionFiles)) {
    const full = join(dir, 'docs', 'state', 'sessions', name);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  for (const [name, content] of Object.entries(storyFiles)) {
    const full = join(dir, 'docs', 'state', 'stories', name);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

function runTool(dir, prNumber) {
  try {
    const stdout = execFileSync(
      'node',
      [TOOL, '--pr', String(prNumber), '--sha', SHA, '--date', DATE, '--root', dir],
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
    );
    return { code: 0, stdout };
  } catch (err) {
    return {
      code: err.status ?? 2,
      stdout: `${err.stdout ?? ''}${err.stderr ?? ''}`,
    };
  }
}

/**
 * Esegue il writer **senza** `--sha`/`--date` (il percorso di produzione: i
 * dati arrivano dalla API), con un server HTTP finto.
 *
 * Asincrona per una ragione precisa: `execFileSync` **bloccherebbe** il
 * process loop del padre — che è il server — e il figlio non verrebbe mai
 * servito (deadlock: il figlio aspetta la connessione, il padre non accetta
 * finche' il figlio non esce).
 */
function runToolAgainstApi(dir, prNumber, apiUrl) {
  return new Promise((resolve) => {
    const child = spawn(
      'node',
      [TOOL, '--pr', String(prNumber), '--root', dir, '--api', apiUrl],
      { env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (code) => resolve({ code, stdout: `${stdout}${stderr}` }));
  });
}

const session = (number, pr) =>
  [
    '---',
    `number: ${number}`,
    'title: "Sessione di test"',
    'date: 2026-11-02',
    'state: 🟡',
    'merged: false',
    'branch: feat/test',
    `pr: ${pr}`,
    '---',
    '',
    '# Sessione di test',
    '',
  ].join('\n');

const story = (id, pr, status = 'in_review', branch = 'feat/test-story') =>
  [
    '---',
    `id: "${id}"`,
    'title: "Story di test"',
    'phase: 2',
    'area: analysis',
    `status: ${status}`,
    'priority: B',
    `branch: ${branch}`,
    `pr: ${pr}`,
    '---',
    '',
    '# Story di test',
    '',
  ].join('\n');

// --- T1: una sessione con pr: N ---------------------------------------------
{
  const dir = makeRepo({ '10-unica.md': session(10, 273) });
  dirs.push(dir);
  const res = runTool(dir, 273);
  assert(res.code === 0, `T1: una sessione -> exit 0 (ottenuto ${res.code})`);
  const content = readFileSync(join(dir, 'docs', 'state', 'sessions', '10-unica.md'), 'utf8');
  assert(content.includes('merged: true'), 'T1: merged: true applicato');
  assert(content.includes(SHA), 'T1: merged_commit applicato');
  assert(content.includes(DATE), 'T1: merged_date applicato');
  assert(content.includes('state: 🟢'), 'T1: stato chiuso (🟢)');
}

// --- T2: DUE sessioni con lo stesso pr: N (il caso dell'issue #275) ----------
{
  const dir = makeRepo({
    '11-prima.md': session(11, 273),
    '12-seconda.md': session(12, 273),
  });
  dirs.push(dir);
  const res = runTool(dir, 273);
  assert(res.code === 0, `T2: due sessioni -> exit 0, nessun abort (ottenuto ${res.code})`);
  for (const name of ['11-prima.md', '12-seconda.md']) {
    const content = readFileSync(join(dir, 'docs', 'state', 'sessions', name), 'utf8');
    assert(content.includes('merged: true'), `T2: ${name}: merged: true applicato`);
    assert(content.includes(SHA), `T2: ${name}: merged_commit applicato`);
  }
  assert(
    res.stdout.includes('lo stato di merge e\' stato applicato a tutti'),
    'T2: il log dichiara l\'applicazione a tutte le sessioni',
  );
}

// --- T3: nessuna sessione per la PR -> WARN, exit 0 -------------------------
{
  const dir = makeRepo({ '13-altra.md': session(13, 999) });
  dirs.push(dir);
  const res = runTool(dir, 273);
  assert(res.code === 0, `T3: nessuna sessione -> exit 0 (ottenuto ${res.code})`);
  assert(res.stdout.includes('[WARN]'), 'T3: l\'assenza e\' un WARN, non un errore');
}

// --- T4: una story con pr: N -> status: done + merged_commit + merged_date --
{
  const dir = makeRepo({}, { '2.5-analysis-pipeline-link.md': story('2.5', 295) });
  dirs.push(dir);
  const res = runTool(dir, 295);
  assert(res.code === 0, `T4: una story -> exit 0 (ottenuto ${res.code})`);
  const content = readFileSync(
    join(dir, 'docs', 'state', 'stories', '2.5-analysis-pipeline-link.md'),
    'utf8',
  );
  assert(content.includes('status: done'), 'T4: status: done applicato');
  assert(content.includes(`merged_commit: "${SHA}"`), 'T4: merged_commit applicato');
  assert(content.includes('merged_date: 2026-11-02'), 'T4: merged_date applicata (YYYY-MM-DD)');
  assert(content.includes('# Story di test'), 'T4: il corpo del file resta intatto');
}

// --- T5: la story e' gia' `done` ma mancano i fatti del merge ----------------
{
  const dir = makeRepo({}, { '3.1-home-timeline.md': story('3.1', 234, 'done') });
  dirs.push(dir);
  const res = runTool(dir, 234);
  assert(res.code === 0, `T5: story gia' done -> exit 0 (ottenuto ${res.code})`);
  const content = readFileSync(join(dir, 'docs', 'state', 'stories', '3.1-home-timeline.md'), 'utf8');
  assert(content.includes(`merged_commit: "${SHA}"`), 'T5: merged_commit applicato');
  assert(content.includes('merged_date: 2026-11-02'), 'T5: merged_date applicata');
  assert(content.includes('status: done'), 'T5: lo status resta done');
}

// --- T6: stato terminale dichiarato (blocked) -> non sovrascritto ------------
{
  const dir = makeRepo({}, { '2.1-mood-tracker.md': story('2.1', 192, 'blocked') });
  dirs.push(dir);
  const res = runTool(dir, 192);
  assert(res.code === 0, `T6: stato terminale -> exit 0 (ottenuto ${res.code})`);
  const content = readFileSync(join(dir, 'docs', 'state', 'stories', '2.1-mood-tracker.md'), 'utf8');
  assert(content.includes('status: blocked'), 'T6: lo stato terminale non e\' stato sovrascritto');
  assert(!content.includes('status: done'), 'T6: la story non e\' diventata done');
}

// --- T7: sessione e story della stessa PR -> entrambe allineate --------------
{
  const dir = makeRepo(
    { '96-sessione.md': session(96, 297) },
    { '2.5-analysis-pipeline-link.md': story('2.5', 297) },
  );
  dirs.push(dir);
  const res = runTool(dir, 297);
  assert(res.code === 0, `T7: sessione + story -> exit 0 (ottenuto ${res.code})`);
  const sessionContent = readFileSync(join(dir, 'docs', 'state', 'sessions', '96-sessione.md'), 'utf8');
  assert(sessionContent.includes('merged: true'), 'T7: la sessione riceve merged: true');
  const storyContent = readFileSync(
    join(dir, 'docs', 'state', 'stories', '2.5-analysis-pipeline-link.md'),
    'utf8',
  );
  assert(storyContent.includes('status: done'), 'T7: la story riceve status: done');
}

// --- T8: nessun file di stato per la PR (ne' sessione ne' story) -> WARN ------
{
  const dir = makeRepo({ '13-altra.md': session(13, 999) });
  dirs.push(dir);
  const res = runTool(dir, 273);
  assert(res.code === 0, `T8: nessun file di stato -> exit 0 (ottenuto ${res.code})`);
  assert(res.stdout.includes('[WARN]'), 'T8: l\'assenza e\' un WARN, non un errore');
}

// --- T9: il writer e' idempotente ------------------------------------------
{
  const dir = makeRepo({}, { '2.5-analysis-pipeline-link.md': story('2.5', 295) });
  dirs.push(dir);
  runTool(dir, 295);
  const first = readFileSync(
    join(dir, 'docs', 'state', 'stories', '2.5-analysis-pipeline-link.md'),
    'utf8',
  );
  const res = runTool(dir, 295);
  const second = readFileSync(
    join(dir, 'docs', 'state', 'stories', '2.5-analysis-pipeline-link.md'),
    'utf8',
  );
  assert(res.code === 0, `T9: seconda esecuzione -> exit 0 (ottenuto ${res.code})`);
  assert(first === second, 'T9: la seconda esecuzione non cambia il file (idempotente)');
  assert(res.stdout.includes('gia\' in sync'), 'T9: il log dichiara lo stato gia\' in sync');
}

// --- T10: il percorso di PRODUZIONE: la data arriva dalla API --------------
// Il workflow chiama il writer **senza** `--sha`/`--date`: i dati della PR
// arrivano dalla API, DOPO la valutazione del modulo. Prima del fix la story
// riceveva una `merged_date` **vuota** (issue #342): la CI su `main` restava
// rossa perche' il gate `check-merge-state.mjs` confronta la data dichiarata
// con quella reale della PR.
//
// Gli scenari precedenti passavano `--date` e quindi non esercitavano mai
// questo percorso: il bug era invisibile alla suite.
{
  const server = createServer((req, res) => {
    // `Connection: close` — senza, il keep-alive di undici tiene vivo il
    // processo del writer (che non esce) e il test si blocca.
    res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(
      JSON.stringify({
        number: 341,
        merged_at: DATE,
        merge_commit_sha: SHA,
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const dir = makeRepo({}, { '4.2-musicbrainz-lookup.md': story('4.2', 341) });
  dirs.push(dir);
  const res = await runToolAgainstApi(dir, 341, `http://127.0.0.1:${port}`);
  server.close();

  assert(res.code === 0, `T10: percorso API -> exit 0 (ottenuto ${res.code}: ${res.stdout.slice(0, 200)})`);
  const content = readFileSync(
    join(dir, 'docs', 'state', 'stories', '4.2-musicbrainz-lookup.md'),
    'utf8',
  );
  assert(content.includes('status: done'), 'T10: status: done applicato');
  assert(content.includes(`merged_commit: "${SHA}"`), 'T10: merged_commit applicato');
  assert(
    content.includes('merged_date: 2026-11-02'),
    'T10: merged_date NON vuota (la data arriva dalla API, non da --date)',
  );
}

console.log('');
if (failures === 0) {
  console.log(`[OK] test-apply-merge-state: ${checks} assert, 0 falliti`);
  process.exit(0);
}
console.log(`[INFO] test-apply-merge-state: ${checks} assert, ${failures} falliti`);
process.exit(1);
