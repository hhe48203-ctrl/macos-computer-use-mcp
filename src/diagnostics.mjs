import { closeSync, mkdirSync, openSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tools } from './tools.mjs';

const methods = new Set([...tools.map(tool => tool.method), 'cursor', 'cursor_state', 'cursor_hide']);
const choices = values => new Set(values.split(' '));
const routes = choices('ax-press ax-table ax-tab ax-action ax-selection ax-text ax-key-selection unicode-event visual-text pointer-click pointer-scroll pointer-drag process-key foreground-focus chrome-pointer-refused discord-pointer-refused');
const scriptErrors = choices('Error ReferenceError SyntaxError TypeError RangeError EvalError URIError AggregateError CANCELLED JS_TIMEOUT SESSION_CHANGED OUTPUT_LIMIT REPL_RESET REPL_CLOSED WORKER_ERROR WORKER_EXITED');
const lifecycleErrors = /^[A-Z][A-Z0-9_]{0,63}$/;
const elementPattern = /^e\d{1,6}$/;
const snapshotPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const mode = choices('foreground background');
const visibility = choices('visible clipped occluded-or-outside target-unavailable always inactive');
const strategies = choices('auto ax event appkit');
const buttons = choices('left middle right');
const actions = choices('press focus setValue showMenu increment decrement confirm scrollToVisible');
const specialKeys = choices('up down left right tab enter return escape esc space home end pageup pagedown backspace delete');
const visibilityModes = choices('target always');
const rendererStates = choices('requested unavailable ready');
const windowCrossings = choices('existing-window new-window');
const value = (candidate, options) => options.has(candidate) ? candidate : undefined;
const number = candidate => Number.isFinite(candidate) ? candidate : undefined;
const flag = candidate => typeof candidate === 'boolean' ? candidate : undefined;
const match = (candidate, pattern) => typeof candidate === 'string' && pattern.test(candidate) ? candidate : undefined;
const pick = (source, keys, convert) => Object.fromEntries(keys.map(key => [key, convert(source?.[key])]));

/** An opt-in, per-process JSONL file with one retained rotation. */
export function createDiagnostics({ directory = process.env.CU_DIAGNOSTIC_LOG_DIR, component = 'mcp', maxBytes = 4 * 1024 * 1024 } = {}) {
  if (!directory) return null;
  const run = randomUUID();
  const file = join(directory, `${Date.now()}-${component}-${process.pid}-${run}.jsonl`);
  let fd, bytes = 0, sequence = 0, operation = 0, closed = false;
  function close() {
    closed = true;
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* Diagnostics are best effort. */ }
      fd = undefined;
    }
  }
  function record(event, fields = {}) {
    if (closed) return;
    try {
      const line = JSON.stringify({ v: 1, time: new Date().toISOString(), run, component, sequence: ++sequence, event, ...fields }) + '\n';
      const size = Buffer.byteLength(line);
      if (size > maxBytes) return;
      if (bytes + size > maxBytes) {
        closeSync(fd);
        fd = undefined;
        renameSync(file, file.replace(/\.jsonl$/, '.previous.jsonl'));
        bytes = 0;
      }
      fd ??= openSync(file, 'ax', 0o600);
      writeFileSync(fd, line);
      bytes += size;
    } catch {
      close();
      process.stderr.write('[computer-use] Diagnostic logging disabled because the log could not be written.\n');
    }
  }
  try { mkdirSync(directory, { recursive: true, mode: 0o700 }); }
  catch {
    process.stderr.write('[computer-use] Diagnostic logging disabled because the log directory is unavailable.\n');
    return null;
  }
  return { record, close, nextOperation: () => ++operation };
}

function requestDetails(p) {
  const metadata = pick(p, ['pid', 'windowId', 'displayId', 'x', 'y', 'fromX', 'fromY', 'toX', 'toY', 'deltaX', 'deltaY', 'count', 'durationMs', 'duration', 'maxDepth', 'maxNodes', 'maxDimension'], number);
  return {
    ...metadata,
    mode: value(p?.mode, mode),
    strategy: value(p?.strategy, strategies),
    button: value(p?.button, buttons),
    action: value(p?.action, actions),
    snapshotId: match(p?.snapshotId, snapshotPattern),
    elementId: match(p?.elementId, elementPattern),
    screenshot: flag(p?.screenshot),
    includeAgentCursor: flag(p?.includeAgentCursor),
    visualCheck: p?.visualCheck ? true : undefined,
    replaceAll: typeof p?.replaceAll === 'string' ? true : undefined,
    key: typeof p?.key === 'string' ? value(p.key.toLowerCase(), specialKeys) ?? 'other' : undefined
  };
}

function focusDetails(focus) {
  if (!focus) return undefined;
  const sample = x => pick(x, ['foregroundPID', 'keyboardPID', 'accessibilityFocusedPID', 'queryError'], number);
  return {
    before: sample(focus.before), after: sample(focus.after),
    ...pick(focus, ['sampleCount', 'unresolvedSampleCount', 'maxSampleGapMs'], number),
    ...pick(focus, ['keyboardFocusObserved', 'targetGainedKeyboardFocus', 'unexpectedKeyboardRecipient', 'experimentalTypingRouteChanged'], flag),
    transitions: Array.isArray(focus.transitions) ? focus.transitions.slice(0, 8).map(x => ({ ...sample(x), t: number(x?.t) })) : undefined
  };
}

function cursorDetails(cursor) {
  if (!cursor) return undefined;
  return {
    ...pick(cursor, ['enabled', 'visible', 'moving'], flag),
    ...pick(cursor, ['targetPID', 'targetWindowId', 'occluderCount', 'sequence'], number),
    relative: cursor.relative ? pick(cursor.relative, ['x', 'y'], number) : undefined,
    visibilityMode: value(cursor.visibilityMode, visibilityModes),
    visibilityReason: value(cursor.visibilityReason, visibility)
  };
}

function responseDetails(result, native) {
  const frame = native?.target?.frame;
  const crossing = value(native?.order?.crossing ?? result?.windowOrderChange, windowCrossings);
  return {
    helperPID: number(native?.helperPID),
    rendererAccessibility: value(native?.rendererAccessibility, rendererStates),
    route: value(native?.route, routes),
    dispatchAttempted: flag(native?.dispatchAttempted),
    target: native?.target ? {
      ...pick(native.target, ['pid', 'windowId'], number),
      bundleId: match(native.target.bundleId, /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9_-]+){1,12}$/),
      frame: frame ? pick(frame, ['x', 'y', 'width', 'height'], number) : undefined
    } : undefined,
    order: native?.order || crossing ? {
      ...pick(native?.order, ['beforeIndex', 'afterIndex', 'beforeForegroundPID', 'afterForegroundPID'], number),
      crossing
    } : undefined,
    focus: focusDetails(native?.focus ?? result?.inputFocusObservation ?? (result?.inputFocus ? { after: result.inputFocus } : undefined)),
    cursor: cursorDetails(native?.cursor ?? (result?.visibilityReason ? result : undefined)),
    permissions: result?.permissions ? pick(result.permissions, ['accessibility', 'screenRecording'], flag) : undefined,
    policy: result?.background ? {
      ...pick(result.background, ['publicAPIOnly', 'experimentalAppKitFocus', 'windowLocationSPIAvailable'], flag),
      foregroundEnabled: flag(result.foregroundEnabled)
    } : undefined,
    ...pick(result, ['ok', 'verified', 'valueVerified', 'visualVerified', 'verificationRequired', 'truncated'], flag),
    snapshotId: match(result?.snapshotId, snapshotPattern),
    nodeCount: Array.isArray(result?.nodes) ? result.nodes.length : undefined,
    screenshot: result?.screenshot ? pick(result.screenshot, ['width', 'height', 'scaleX', 'scaleY'], number) : undefined,
    screenshotError: match(result?.screenshotError?.code, lifecycleErrors)
  };
}

export function executionError(code) {
  return code === undefined ? undefined : value(code, scriptErrors) ?? 'SCRIPT_ERROR';
}

export function traceNative(log, context, method, params, request) {
  if (!log) return request();
  const operation = log.nextOperation();
  const header = { ...context, operation, method: value(method, methods) ?? 'unknown' };
  const start = performance.now();
  let native;
  log.record('operation.start', { ...header, request: requestDetails(params) });
  const finish = fields => log.record('operation.finish', { ...header, durationMs: Math.round(performance.now() - start), ...fields });
  return request({ onDiagnostics: details => { native = details; } }).then(result => {
    finish({ outcome: 'ok', response: responseDetails(result, native) });
    return result;
  }, error => {
    finish({ outcome: 'error', errorCode: match(error?.code, lifecycleErrors) ?? 'NATIVE_ERROR', response: responseDetails(undefined, native) });
    throw error;
  });
}
