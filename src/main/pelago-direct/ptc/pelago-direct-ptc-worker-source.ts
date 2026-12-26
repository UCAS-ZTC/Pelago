// Self-contained isolated worker_threads + locked-down vm sandbox source for De-Toxified PTC.
// Works identically across Vitest, Electron main bundles, and headless orcad with zero external worker files.

export const PTC_ISOLATED_WORKER_SOURCE = `'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const vm = require('node:vm');

if (!parentPort) {
  process.exit(1);
}

const scriptSource = String(workerData && workerData.script ? workerData.script : '');
const timeoutMs = Math.max(500, Math.min(30000, Number(workerData && workerData.timeoutMs) || 15000));
const maxLogLines = Math.max(1, Math.min(128, Number(workerData && workerData.maxLogLines) || 64));

let nextCallSeq = 0;
let logCount = 0;
const pendingCalls = new Map();

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'tool_result') {
    const entry = pendingCalls.get(msg.id);
    if (!entry) return;
    pendingCalls.delete(msg.id);
    if (msg.error) {
      entry.callback(String(msg.error), '');
    } else {
      entry.callback('', JSON.stringify({ text: String(msg.text || ''), isError: Boolean(msg.isError) }));
    }
  }
});

function hostToolCall(payloadJson, callback) {
  let parsed;
  try {
    parsed = JSON.parse(String(payloadJson));
  } catch {
    callback('Invalid pelagoTool payload JSON.', '');
    return;
  }
  const id = ++nextCallSeq;
  pendingCalls.set(id, { callback });
  parentPort.postMessage({
    type: 'tool_call',
    id,
    name: typeof parsed.name === 'string' ? parsed.name : '',
    args: parsed.args && typeof parsed.args === 'object' && !Array.isArray(parsed.args) ? parsed.args : {}
  });
}

function hostLog(lineJson) {
  if (logCount >= maxLogLines) return;
  logCount += 1;
  try {
    const parts = JSON.parse(String(lineJson));
    const line = Array.isArray(parts) ? parts.map((p) => String(p)).join(' ') : String(lineJson);
    parentPort.postMessage({ type: 'log', line: line.slice(0, 2048) });
  } catch {
    parentPort.postMessage({ type: 'log', line: String(lineJson).slice(0, 2048) });
  }
}

// Create a null-prototype VM context with string code-generation and WASM strictly disabled.
// No require, process, fs, net, fetch, child_process, sh, timers, or host globals are exposed.
const sandbox = Object.create(null);
const context = vm.createContext(sandbox, {
  name: 'pelago-ptc-sandbox',
  codeGeneration: { strings: false, wasm: false }
});

// Bootstrap strictly inside the VM realm so user code NEVER touches a host-realm Function/Object/Error.
const bootstrapScript = new vm.Script(\`
  'use strict';
  (function(__hostCall, __hostLog) {
    const pelagoTool = async function pelagoTool(name, args) {
      if (typeof name !== 'string' || !name.trim()) {
        throw new Error('pelagoTool(name, args) requires a non-empty tool name.');
      }
      const safeArgs = args === undefined || args === null ? {} : args;
      if (typeof safeArgs !== 'object' || Array.isArray(safeArgs)) {
        throw new Error('pelagoTool(name, args) requires args to be a plain object.');
      }
      const payload = JSON.stringify({ name: name.trim(), args: safeArgs });
      return await new Promise((resolve, reject) => {
        __hostCall(payload, (errStr, resJson) => {
          if (errStr) {
            reject(new Error(String(errStr)));
            return;
          }
          try {
            resolve(JSON.parse(String(resJson)));
          } catch {
            reject(new Error('Failed to parse pelagoTool response.'));
          }
        });
      });
    };
    const log = function log(...items) {
      const serialized = items.map((item) => {
        if (typeof item === 'string') return item;
        try { return JSON.stringify(item); } catch { return String(item); }
      });
      __hostLog(JSON.stringify(serialized));
    };
    const safeConsole = Object.freeze({ log, info: log, warn: log, error: log });
    Object.freeze(pelagoTool);
    Object.freeze(log);
    return { pelagoTool, log, safeConsole };
  })
\`, { filename: 'pelago-ptc-bootstrap.js' });

const userWrapperScript = new vm.Script(
  '(async function(pelagoTool, log, console) {\\n"use strict";\\n' + scriptSource + '\\n})',
  { filename: 'pelago-ptc-user-script.js' }
);

(async () => {
  try {
    const makeRealmBridge = bootstrapScript.runInContext(context, { timeout: Math.min(2000, timeoutMs) });
    const bridge = makeRealmBridge(hostToolCall, hostLog);
    const userFn = userWrapperScript.runInContext(context, { timeout: Math.min(2000, timeoutMs) });
    const value = await userFn(bridge.pelagoTool, bridge.log, bridge.safeConsole);
    let serializedResult;
    try {
      serializedResult = value === undefined ? null : JSON.parse(JSON.stringify(value));
    } catch {
      serializedResult = String(value);
    }
    parentPort.postMessage({ type: 'done', result: serializedResult });
  } catch (err) {
    const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
    parentPort.postMessage({ type: 'error', message: msg });
  }
})();
`
