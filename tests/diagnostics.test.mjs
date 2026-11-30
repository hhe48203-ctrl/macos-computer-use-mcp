import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bridge } from '../src/bridge.mjs';
import { createDiagnostics, traceNative } from '../src/diagnostics.mjs';
import { CuaRepl } from '../src/repl.mjs';
import { startBroker, token } from './broker-fixture.mjs';

function directory(t) {
  const path = mkdtempSync(join(tmpdir(), 'cu-diagnostics-test-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
function readLogs(path) {
  return readdirSync(path).filter(name => name.endsWith('.jsonl'))
    .flatMap(name => readFileSync(join(path, name), 'utf8').trim().split('\n').map(JSON.parse));
}

test('logging is disabled without a setting and sends no diagnostic request', async () => {
  const log = createDiagnostics({ directory: '' });
  assert.equal(log, null);
  assert.equal(await traceNative(log, {}, 'status', {}, options => {
    assert.equal(options, undefined);
    return Promise.resolve('original result');
  }), 'original result');
});

test('logging records a crossing on a successful operation and filters invalid values', async t => {
  const path = directory(t);
  const log = createDiagnostics({ directory: path });
  for (const [windowOrderChange, order] of [
    ['existing-window', {crossing:'existing-window', beforeIndex:2, afterIndex:1}],
    ['new-window', undefined],
    ['PRIVATE_UNRECOGNIZED_VALUE', undefined]
  ]) {
    const result = {ok:true, windowOrderChange};
    assert.deepEqual(await traceNative(log, {}, 'click', {}, async ({onDiagnostics}) => {
      if (order) onDiagnostics({order});
      return result;
    }), result);
  }
  const finishes = readLogs(path).filter(row => row.event === 'operation.finish');
  assert.equal(finishes[0].outcome, 'ok');
  assert.deepEqual(finishes[0].response.order, {crossing:'existing-window', beforeIndex:2, afterIndex:1});
  assert.deepEqual(finishes[1].response.order, {crossing:'new-window'});
  assert.equal(finishes[2].response.order, undefined);
  assert.doesNotMatch(JSON.stringify(finishes), /PRIVATE_/);
});

test('the REPL links operation failures and native metadata without logging content', async t => {
  const path = directory(t);
  const executable = join(path, 'fixture');
  writeFileSync(executable, `#!${process.execPath}
const input = require('node:readline').createInterface({input:process.stdin});
input.on('line', line => {
  const {id, diagnostics} = JSON.parse(line);
  console.log(JSON.stringify({id,error:{code:'BACKGROUND_WINDOW_REORDERED',message:'PRIVATE_NATIVE_MESSAGE'},
    ...(diagnostics ? {diagnostics:{route:'pointer-click',dispatchAttempted:true,
      target:{pid:42,windowId:18,bundleId:'com.google.Chrome',title:'PRIVATE_WINDOW_TITLE'},
      order:{beforeIndex:2,afterIndex:0,beforeForegroundPID:81,afterForegroundPID:81},
      cursor:{visibilityReason:'occluded-or-outside',visible:false,history:['PRIVATE_CURSOR_HISTORY']}}} : {})}));
});`, { mode: 0o700 });
  const log = createDiagnostics({ directory: path });
  const repl = new CuaRepl(new Bridge({ executable }), { diagnostics: log });
  try {
    const result = await repl.execute('nodeRepl.write("PRIVATE_REPL_OUTPUT"); await cua.status({emit:false});');
    assert.equal(result.structuredContent.error.code, 'BACKGROUND_WINDOW_REORDERED');
    await repl.reset();
  } finally { await repl.close(); }
  const rows = readLogs(path);
  const start = rows.find(row => row.event === 'execution.start');
  const dispatch = rows.find(row => row.event === 'operation.start');
  const finish = rows.find(row => row.event === 'operation.finish');
  assert.equal(start.execution, dispatch.execution);
  assert.equal(dispatch.operation, finish.operation);
  assert.equal(finish.errorCode, 'BACKGROUND_WINDOW_REORDERED');
  assert.equal(finish.response.route, 'pointer-click');
  assert.equal(finish.response.dispatchAttempted, true);
  assert.equal(finish.response.order.afterIndex, 0);
  assert.equal(finish.response.cursor.visibilityReason, 'occluded-or-outside');
  assert.equal(rows.find(row => row.event === 'session.invalidate').errorCode, 'REPL_RESET');
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE_/);
});

test('the host broker logs an older helper result without recording request or result payloads', async t => {
  const path = directory(t);
  const diagnostics = createDiagnostics({ directory: path, component: 'broker' });
  const fixture = await startBroker({ diagnostics });
  const client = fixture.client();
  try {
    await client.request('type_text', { pid: 9, windowId: 3, text: 'PRIVATE_TYPED_TEXT' });
  } finally { client.close(); await fixture.close(); }
  const rows = readLogs(path);
  const start = rows.find(row => row.event === 'broker.session.start');
  const finish = rows.find(row => row.event === 'operation.finish');
  assert.equal(finish.session, start.session);
  assert.equal(finish.method, 'type_text');
  assert.equal(finish.outcome, 'ok');
  assert.ok(rows.some(row => row.event === 'broker.session.end'));
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE_TYPED_TEXT/);
  assert.ok(!JSON.stringify(rows).includes(token));
});

test('snapshots keep only references and capture metadata', async t => {
  const path = directory(t);
  const log = createDiagnostics({ directory: path });
  const snapshotId = '550e8400-e29b-41d4-a716-446655440000';
  const result = { snapshotId, nodes: [{ value: 'PRIVATE_AX_CONTENT' }], screenshot: { width: 10, height: 20, data: 'PRIVATE_IMAGE_DATA' } };
  try {
    assert.equal(await traceNative(log, {}, 'snapshot', { pid: 1, windowId: 2, screenshot: true }, ({ onDiagnostics }) => {
      onDiagnostics({ rendererAccessibility: 'ready', rawRendererTree: 'PRIVATE_RENDERER_CONTENT' });
      return Promise.resolve(result);
    }), result);
  } finally { log.close(); }
  const finish = readLogs(path).find(row => row.event === 'operation.finish');
  assert.equal(finish.response.snapshotId, snapshotId);
  assert.equal(finish.response.nodeCount, 1);
  assert.equal(finish.response.rendererAccessibility, 'ready');
  assert.deepEqual(finish.response.screenshot, { width: 10, height: 20 });
  assert.doesNotMatch(JSON.stringify(finish), /PRIVATE_/);
});

test('logs rotate within a size bound and a write failure leaves operations usable', async t => {
  const parent = directory(t);
  const path = join(parent, 'logs');
  const log = createDiagnostics({ directory: path, maxBytes: 512 });
  for (let index = 0; index < 20; index++) log.record('test', { index });
  log.close();
  const files = readdirSync(path);
  assert.equal(files.length, 2);
  assert.equal(statSync(path).mode & 0o777, 0o700);
  for (const file of files) {
    const stat = statSync(join(path, file));
    assert.equal(stat.mode & 0o777, 0o600);
    assert.ok(stat.size <= 512);
  }
  const indexes = readLogs(path).map(row => row.index);
  assert.ok(!indexes.includes(0));
  assert.ok(indexes.includes(19));

  const occupied = join(parent, 'cannot-create-file');
  const broken = createDiagnostics({ directory: occupied });
  rmSync(occupied, { recursive: true });
  writeFileSync(occupied, 'file occupying the log directory');
  const result = await traceNative(broken, {}, 'status', {}, () => Promise.resolve({ ok: true }));
  assert.deepEqual(result, { ok: true });
});
