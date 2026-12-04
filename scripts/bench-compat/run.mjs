import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { Bridge } from '../../src/bridge.mjs';
import { startBackgroundFixture } from '../background-fixture.mjs';
import { acquireFixtureLease } from '../fixture-lease.mjs';
import { runBasic } from './basic-run.mjs';
import { openDriver, runE2e } from './driver.mjs';
import { serveFixture, waitFor } from './fixture-server.mjs';
import { checkHosts, launchHost, prepareHosts } from './hosts.mjs';
import { basicCatalog, e2eCatalog, hostNames, selectCases, upstreamCommit } from './matrix.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = parseArgs({ options: {
  help: { type: 'boolean' }, run: { type: 'boolean' }, prepare: { type: 'boolean' },
  suite: { type: 'string', default: 'all' }, host: { type: 'string' },
  match: { type: 'string' }, delivery: { type: 'string' }, limit: { type: 'string' },
  out: { type: 'string' }, resume: { type: 'string' }
} }).values;

if (args.help) {
  console.log('npm run bench:compat -- [--prepare | --run] [--suite all|basic|e2e] [--host electron,tauri,wkwebview] [--match REGEXP] [--delivery background|foreground] [--limit N] [--out DIR | --resume SUMMARY_JSON]');
  process.exit(0);
}
assert(!(args.run && args.prepare), 'Select either --prepare or --run');
assert(!args.resume || (args.run && !args.out), '--resume requires --run and replaces --out');
assert(['all', 'basic', 'e2e'].includes(args.suite), 'Invalid --suite');
assert(!args.delivery || ['background', 'foreground'].includes(args.delivery), 'Invalid --delivery');
const hosts = args.host && new Set(args.host.split(','));
assert(!hosts || [...hosts].every(host => hostNames.includes(host)), 'Invalid --host');
const limit = args.limit === undefined ? undefined : Number(args.limit);
assert(limit === undefined || (Number.isSafeInteger(limit) && limit > 0), 'Invalid --limit');
const catalog = [...(args.suite === 'e2e' ? [] : basicCatalog()), ...e2eCatalog()];
const cases = selectCases(catalog, { suite: args.suite, hosts, delivery: args.delivery,
  match: args.match && new RegExp(args.match), limit });
const requirements = new Set(cases.map(test => test.host));
const basic = cases.some(test => test.suite === 'basic');

if (!args.run && !args.prepare) {
  console.log(JSON.stringify({ upstreamCommit, cases }, null, 2));
} else {
  assert(process.platform === 'darwin', 'The compatibility fixture runners require macOS');
  if (args.prepare) {
    prepareHosts(requirements, { basic });
  } else {
    checkHosts(requirements, { basic });
    await run();
  }
}

async function run() {
  const directory = args.resume ? path.dirname(path.resolve(args.resume)) : args.out
    ? path.resolve(args.out)
    : path.join(root, 'artifacts', 'bench-compat-' + Date.now());
  if (!args.resume) {
    await mkdir(path.dirname(directory), { recursive: true });
    await mkdir(directory);
  }
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const report = args.resume ? JSON.parse(await readFile(args.resume, 'utf8')) : { upstreamCommit, commit,
    system: { platform: process.platform, release: os.release(), node: process.versions.node },
    planned: cases.length, results: [] };
  const results = report.results;
  const plan = cases.map(test => test.id);
  if (args.resume) {
    assert(report.upstreamCommit === upstreamCommit && report.planned === cases.length &&
      results.every((result, i) => result.id === plan[i]) &&
      (report.plan ? JSON.stringify(report.plan) === JSON.stringify(plan) : cases.length === 188),
      'Resume requires the same complete plan and prior results in plan order');
    assert.equal(report.system.release, os.release(), 'Resume requires the same macOS build');
    assert.match(report.commit, /^[0-9a-f]{40}$/);
    execFileSync('git', ['diff', '--quiet', report.commit, '--', 'src', 'native',
      'tests/fixtures/cua-compat', 'scripts/bench-compat/hosts', 'scripts/bench-compat/basic.py',
      'scripts/bench-compat/basic-run.mjs', 'scripts/bench-compat/fixture-server.mjs',
      'scripts/bench-compat/driver.mjs', 'scripts/bench-compat/matrix.mjs', 'scripts/bench-compat/mcp.mjs'], { cwd: root });
  }
  report.plan = plan;
  report.runnerCommits = [...new Set([...(report.runnerCommits ?? [report.commit]), commit])];
  const save = () => writeFile(path.join(directory, 'summary.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  const env = { ...process.env, CU_ENABLE_FOREGROUND: '1', CU_ENABLE_CLIPBOARD: '0' };
  delete env.CU_ALLOWED_BUNDLE_IDS;
  const observer = new Bridge({ env, timeoutMs: 10000 });
  const release = acquireFixtureLease(path.join(root, '.build'));
  let witness;
  let interrupted = false;
  const stop = () => { interrupted = true; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    await save();
    const status = await observer.request('status');
    assert(status.permissions?.accessibility && status.permissions?.screenRecording,
      'Accessibility and Screen Recording are both required. Check npm run doctor.');
    report.system.macOS = status.osVersion;
    const remaining = cases.slice(results.length);
    if (remaining.some(test => test.delivery === 'background')) {
      const witnessDir = args.resume ? `witness-${Date.now()}` : 'witness';
      witness = await startBackgroundFixture(path.join(directory, witnessDir), { roles: ['cover'], background: false });
    }
    const shared = basic && cases.every(test => test.suite === 'basic')
      ? null : await readFile(new URL('../../tests/fixtures/cua-compat/e2e.html', import.meta.url), 'utf8');
    for (const test of remaining) {
      if (interrupted || existsSync(path.join(directory, 'STOP'))) { interrupted = true; break; }
      const result = await runCase(test, observer, witness, shared, directory);
      results.push(result);
      await save();
      console.log(`${result.status.padEnd(17)} ${test.id}${result.error ? ': ' + result.error : ''}`);
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    try {
      try { observer.close(); await observer.retiring; }
      finally { await witness?.closeAndWait(); }
    } finally { release(); }
    report.interrupted = interrupted;
    report.totals = Object.fromEntries(['pass','fail','interference','infrastructure'].map(status => [
      status, results.filter(entry => entry.status === status).length
    ]));
    await save();
    console.log(directory + '/summary.json');
    process.exitCode = Number(interrupted || results.length !== cases.length || results.some(result => result.status !== 'pass'));
  }
}

async function runCase(test, observer, witness, shared, output) {
  const evidenceDir = existsSync(path.join(output, test.id)) ? `${test.id}-retry-${Date.now()}` : test.id;
  const dir = path.join(output, evidenceDir);
  await mkdir(dir);
  const stderr = createWriteStream(path.join(dir, 'host.stderr'), { mode: 0o600 });
  const result = { ...test, status: 'infrastructure', evidenceDir };
  const started = performance.now();
  const background = test.delivery === 'background';
  let fixture, host, driver, target, before, witnessBefore;
  let basicReads;
  let actionStarted = false;
  const windowState = () => {
    const cover = witness.apps.cover;
    return JSON.parse(witness.run(witness.driver, ['occlusion', String(target.pid), String(target.windowId), String(cover.windowId)]));
  };
  const launch = async ({ html, width, height }) => {
    fixture = await serveFixture(html, { basic: test.suite === 'basic' });
    const title = 'CUA Compatibility ' + test.id;
    host = await launchHost(test.host, { url: fixture.url, title, width, height,
      profile: path.join(dir, 'profile'), stderr });
    const window = await waitFor(async () => {
      if (host.child.exitCode !== null || host.child.signalCode !== null) throw new Error('Owned fixture host exited');
      const { windows } = await observer.request('windows', { pid: host.pid });
      const visible = windows.filter(entry => entry.pid === host.pid && entry.layer === 0 && entry.onScreen);
      return visible.find(entry => entry.title === title) || (visible.length === 1 && visible[0]);
    }, 'Owned fixture window was not found', 12000);
    target = { pid: host.pid, windowId: window.windowId };
    await fixture.ready();
    if (background) {
      const cover = witness.apps.cover;
      await observer.request('focus', { pid: cover.pid, windowId: cover.windowId });
      before = await waitFor(() => {
        const observed = windowState();
        return observed.fullyCovered && observed.frontPid === cover.pid && observed;
      }, 'Witness did not fully cover the target while owning foreground focus', 2500);
      before.sampleEpoch = Date.now() / 1000;
      witnessBefore = witness.read('cover');
    } else {
      await observer.request('focus', target);
    }
    actionStarted = true;
    driver = await openDriver(target, test.delivery);
    return { driver, fixture };
  };
  try {
    if (test.suite === 'basic') {
      const data = await runBasic(test, launch);
      result.score = data.score;
      basicReads = data.reads;
      result.taskPassed = data.score.every(score => score === 1);
      const clean = !data.solve_error;
      result.status = result.taskPassed && clean ? 'pass' : 'fail';
      if (!clean) result.error = data.solve_error;
      else if (!result.taskPassed) result.error = 'Upstream evaluator did not award full credit';
    } else {
      await launch({ html: shared, width: 780, height: 690 });
      result.taskPassed = await runE2e(test, driver, fixture);
      result.status = 'pass';
    }
  } catch (error) {
    result.status = actionStarted ? 'fail' : 'infrastructure';
    result.taskPassed = false;
    result.error = error.message;
  } finally {
    try {
      if (before) {
        await delay(220);
        const after = windowState();
        const withinTrial = sample => witnessBefore.epoch + sample.t >= before.sampleEpoch;
        const samples = witness.read('cover', 'samples').filter(withinTrial);
        if (!samples.length) throw new Error('No independent foreground samples for this trial');
        const nowCover = witness.read('cover');
        const leakedKeys = witness.read('cover', 'events').filter(event => withinTrial(event) && [10, 11].includes(event.type));
        const calls = driver?.calls ?? [];
        const nativeOrder = calls.flatMap(call => call.result?.windowOrderChange ? [call.result.windowOrderChange] : []);
        result.witness = {
          before, after, observedWindowCrossings: nativeOrder,
          focusPreserved: after.frontPid === before.frontPid && samples.every(sample => sample.frontPid === before.frontPid),
          coverPreserved: Boolean(after.fullyCovered) && !nativeOrder.length,
          pointerPreserved: before.pointerX === after.pointerX && before.pointerY === after.pointerY &&
            samples.every(sample => sample.x === before.pointerX && sample.y === before.pointerY),
          inputPreserved: nowCover.input === witnessBefore.input && !leakedKeys.length,
          samples: samples.length
        };
        if (!result.witness.focusPreserved || !result.witness.coverPreserved ||
            !result.witness.pointerPreserved || !result.witness.inputPreserved) result.status = 'interference';
      }
    } catch (error) {
      result.status = 'infrastructure';
      result.witnessError = error.message;
    } finally {
      try {
        await writeFile(path.join(dir, 'evidence.json'), JSON.stringify({
          target, calls: driver?.calls, journal: fixture?.journal(), basicReads
        }, null, 2) + '\n', { mode: 0o600 });
      } finally {
        try { await driver?.close(); }
        finally {
          try { await host?.stop(); }
          finally { await fixture?.close(); stderr.end(); }
        }
      }
    }
    result.elapsedMs = Math.round(performance.now() - started);
  }
  return result;
}
