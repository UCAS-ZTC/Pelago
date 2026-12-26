// Self-contained isolated worker_threads + locked-down vm sandbox source for De-Toxified PTC.
// Works identically across Vitest, Electron main bundles, and headless orcad with zero external worker files.

export const PTC_ISOLATED_WORKER_SOURCE = `'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const vm = require('node:vm');
if (!parentPort) { process.exit(1); }

// Seal Error.prepareStackTrace in the host worker realm to block CallSite stack inspection.
try {
  Object.defineProperty(Error, 'prepareStackTrace', { value: undefined, writable: false, configurable: false });
} catch {}

const hostJsonParse = JSON.parse;
const hostJsonStringify = JSON.stringify;
const hostArrayIsArray = Array.isArray;
const hostPostMessage = parentPort.postMessage.bind(parentPort);
const scriptSource = String(workerData && workerData.script ? workerData.script : '');
const timeoutMs = Math.max(500, Math.min(30000, Number(workerData && workerData.timeoutMs) || 15000));
const maxLogLines = Math.max(1, Math.min(128, Number(workerData && workerData.maxLogLines) || 64));

let logCount = 0;
let finished = false;
let vmDeliverToolResult = null;

parentPort.on('message', (msg) => {
  try {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'tool_result' && typeof vmDeliverToolResult === 'function') {
      const id = typeof msg.id === 'number' && Number.isInteger(msg.id) ? msg.id : -1;
      if (id <= 0) return;
      if (msg.error) { vmDeliverToolResult(id, String(msg.error), ''); }
      else { vmDeliverToolResult(id, '', hostJsonStringify({ text: String(msg.text || ''), isError: Boolean(msg.isError) })); }
    }
  } catch {}
});

// Host boundary: strict primitive-only inputs, zero untrusted coercion, total try/catch, primitive-only return.
function hostToolCall(callId, payloadJson) {
  try {
    if (typeof callId !== 'number' || !Number.isInteger(callId) || callId <= 0) return 'Invalid pelagoTool call id.';
    if (typeof payloadJson !== 'string') return 'Invalid pelagoTool payload type.';
    let parsed;
    try { parsed = hostJsonParse(payloadJson); } catch { return 'Invalid pelagoTool payload JSON.'; }
    if (!parsed || typeof parsed !== 'object' || hostArrayIsArray(parsed)) return 'Invalid pelagoTool payload shape.';
    const name = typeof parsed.name === 'string' ? parsed.name : '';
    const args = parsed.args && typeof parsed.args === 'object' && !hostArrayIsArray(parsed.args) ? parsed.args : {};
    hostPostMessage({ type: 'tool_call', id: callId, name, args });
    return '';
  } catch { return 'PTC host tool call failed.'; }
}

function hostLog(lineJson) {
  try {
    if (typeof lineJson !== 'string' || logCount >= maxLogLines) return;
    logCount += 1;
    let line = lineJson;
    try {
      const parts = hostJsonParse(lineJson);
      if (hostArrayIsArray(parts)) {
        const safeParts = [];
        for (let i = 0; i < parts.length; i += 1) {
          const p = parts[i];
          safeParts.push(typeof p === 'string' ? p : hostJsonStringify(p));
        }
        line = safeParts.join(' ');
      }
    } catch { line = lineJson; }
    hostPostMessage({ type: 'log', line: line.slice(0, 2048) });
  } catch {}
}

function hostFinish(ok, payloadStr) {
  try {
    if (finished) return;
    finished = true;
    if (ok === true && typeof payloadStr === 'string') {
      let result = null;
      if (payloadStr.length > 0) {
        try { result = hostJsonParse(payloadStr); } catch { result = payloadStr; }
      }
      hostPostMessage({ type: 'done', result });
      return;
    }
    const errMsg = typeof payloadStr === 'string' && payloadStr.length > 0 ? payloadStr.slice(0, 4096) : 'PTC script runtime error.';
    hostPostMessage({ type: 'error', message: errMsg });
  } catch {
    try { hostPostMessage({ type: 'error', message: 'PTC host completion error.' }); } catch {}
  }
}

// Null-prototype VM context with string code-generation and WASM strictly disabled.
const context = vm.createContext(Object.create(null), {
  name: 'pelago-ptc-sandbox',
  codeGeneration: { strings: false, wasm: false }
});

// Bootstrap inside the VM realm: capture & freeze all core intrinsics BEFORE user code runs,
// seal VM Error.prepareStackTrace, and settle userFn inside the VM so no host Error/Promise leaks.
const bootstrapScript = new vm.Script(\`
  'use strict';
  (function(__hostCall, __hostLog, __hostFinish) {
    const _freeze = Object.freeze;
    const _defineProperty = Object.defineProperty;
    const _jsonStringify = JSON.stringify;
    const _jsonParse = JSON.parse;
    const _Promise = Promise;
    const _promiseThen = Promise.prototype.then;
    const _apply = Reflect.apply;
    const _arrayIsArray = Array.isArray;
    const _arrayPush = Array.prototype.push;
    const _arrayJoin = Array.prototype.join;
    const _string = String;
    const _stringTrim = String.prototype.trim;
    const _Error = Error;
    const _Map = Map;
    const _mapGet = Map.prototype.get;
    const _mapSet = Map.prototype.set;
    const _mapDelete = Map.prototype.delete;

    try { _defineProperty(_Error, 'prepareStackTrace', { value: undefined, writable: false, configurable: false }); } catch (_) {}
    const intrinsics = [
      JSON, Promise, Promise.prototype, Array, Array.prototype, Object, Object.prototype,
      Function, Function.prototype, String, String.prototype, Error, Error.prototype,
      TypeError, TypeError.prototype, Reflect
    ];
    for (let i = 0; i < intrinsics.length; i += 1) { try { _freeze(intrinsics[i]); } catch (_) {} }

    let nextCallId = 0;
    const pending = new _Map();

    const deliverToolResult = _freeze(function deliverToolResult(id, errStr, resJson) {
      if (typeof id !== 'number') return;
      const entry = _apply(_mapGet, pending, [id]);
      if (!entry) return;
      _apply(_mapDelete, pending, [id]);
      if (typeof errStr === 'string' && errStr.length > 0) { entry.reject(new _Error(errStr)); return; }
      try { entry.resolve(_jsonParse(typeof resJson === 'string' ? resJson : '{}')); }
      catch (_) { entry.reject(new _Error('Failed to parse pelagoTool response.')); }
    });

    const pelagoTool = _freeze(async function pelagoTool(name, args) {
      if (typeof name !== 'string') throw new _Error('pelagoTool(name, args) requires a non-empty tool name.');
      const trimmedName = _apply(_stringTrim, name, []);
      if (!trimmedName) throw new _Error('pelagoTool(name, args) requires a non-empty tool name.');
      const safeArgs = args === undefined || args === null ? {} : args;
      if (typeof safeArgs !== 'object' || _arrayIsArray(safeArgs)) {
        throw new _Error('pelagoTool(name, args) requires args to be a plain object.');
      }
      const payload = _jsonStringify({ name: trimmedName, args: safeArgs });
      if (typeof payload !== 'string') throw new _Error('Failed to serialize pelagoTool arguments.');
      const callId = ++nextCallId;
      return await new _Promise((resolve, reject) => {
        _apply(_mapSet, pending, [callId, { resolve, reject }]);
        const err = __hostCall(callId, payload);
        if (typeof err === 'string' && err.length > 0) { _apply(_mapDelete, pending, [callId]); reject(new _Error(err)); }
      });
    });

    const log = _freeze(function log() {
      const serialized = [];
      for (let i = 0; i < arguments.length; i += 1) {
        const item = arguments[i];
        if (typeof item === 'string') { _apply(_arrayPush, serialized, [item]); continue; }
        try {
          const s = _jsonStringify(item);
          _apply(_arrayPush, serialized, [typeof s === 'string' ? s : _string(item)]);
        } catch (_) {
          try { _apply(_arrayPush, serialized, [_string(item)]); } catch (_2) { _apply(_arrayPush, serialized, ['[unserializable]']); }
        }
      }
      let encoded = '';
      try { encoded = _jsonStringify(serialized); } catch (_) { encoded = _jsonStringify([_apply(_arrayJoin, serialized, [' '])]); }
      if (typeof encoded === 'string') __hostLog(encoded);
    });

    const safeConsole = _freeze({ log, info: log, warn: log, error: log });
    const safeErr = function safeErr(err) {
      try { return err && typeof err === 'object' && 'message' in err ? _string(err.message) : _string(err); }
      catch (_) { return 'PTC script runtime error.'; }
    };

    const runUser = _freeze(function runUser(userFn) {
      try {
        const promise = userFn(pelagoTool, log, safeConsole);
        _apply(_promiseThen, promise, [
          function onOk(value) {
            if (value === undefined) { __hostFinish(true, 'null'); return; }
            let encoded;
            try { encoded = _jsonStringify(value); }
            catch (_) {
              try { encoded = _jsonStringify(_string(value)); } catch (_2) { encoded = _jsonStringify('[unserializable]'); }
            }
            __hostFinish(true, typeof encoded === 'string' ? encoded : 'null');
          },
          function onErr(err) { __hostFinish(false, safeErr(err)); }
        ]);
      } catch (err) { __hostFinish(false, safeErr(err)); }
    });

    return _freeze({ runUser, deliverToolResult });
  })
\`, { filename: 'pelago-ptc-bootstrap.js' });

const userWrapperScript = new vm.Script(
  '(async function(pelagoTool, log, console) {\\n"use strict";\\n' + scriptSource + '\\n})',
  { filename: 'pelago-ptc-user-script.js' }
);

try {
  const makeRealmBridge = bootstrapScript.runInContext(context, { timeout: Math.min(2000, timeoutMs) });
  const bridge = makeRealmBridge(hostToolCall, hostLog, hostFinish);
  vmDeliverToolResult = bridge.deliverToolResult;
  const userFn = userWrapperScript.runInContext(context, { timeout: Math.min(2000, timeoutMs) });
  bridge.runUser(userFn);
} catch (err) {
  let msg = 'PTC script runtime error.';
  try { msg = err && typeof err === 'object' && typeof err.message === 'string' ? err.message : msg; } catch {}
  hostFinish(false, msg);
}
`
