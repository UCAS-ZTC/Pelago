// Security & governance tests for W2-09 Safe De-Toxified PTC (`run_batch_script`).
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PelagoDirectPromptRegistry } from '../pelago-direct-prompt-registry'
import { dispatchDirectToolCall } from '../pelago-direct-tool-dispatch'
import { runPelagoPtcBatchScript } from './pelago-direct-ptc-runner'
import { PTC_TOOL_NAME, validatePtcScriptSource } from './pelago-direct-ptc-types'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

function makeSink() {
  return {
    appendItem: vi.fn(),
    bindLiveText: vi.fn(() => () => undefined),
    publishLiveText: vi.fn(() => ({ accepted: true as const })),
    setContextUsage: vi.fn(),
    publish: vi.fn(() => ({ accepted: true as const }))
  }
}

describe('W2-09 De-Toxified PTC sandbox escape prevention & bounds', () => {
  it('rejects require, process, fs, net, fetch, sh, execSync, eval, and constructor escapes statically', () => {
    const blockedScripts = [
      "const fs = require('node:fs'); return fs.readdirSync('.');",
      'return process.env;',
      "const cp = require('child_process'); return cp.execSync('whoami');",
      "return await sh('ls -la');",
      "return await fetch('https://example.com');",
      "return new Function('return process')();",
      "return eval('1+1');",
      "return ({}).constructor.constructor('return process')();",
      'return globalThis;'
    ]
    for (const script of blockedScripts) {
      const check = validatePtcScriptSource(script)
      expect(check.ok, `expected static rejection for: ${script}`).toBe(false)
    }
  })

  it('blocks obfuscated VM escapes at runtime (codeGeneration: strings=false & VM-realm wrappers)', async () => {
    const invokeTool = vi.fn(async () => ({ text: 'ok', isError: false }))

    // Obfuscated string-concatenation attempt to access Function constructor via pelagoTool.
    const escapeAttempt = await runPelagoPtcBatchScript({
      script: `
        const k = 'const' + 'ructor';
        const fnCtor = pelagoTool[k][k];
        const leaked = fnCtor('return 1+1')();
        return leaked;
      `,
      invokeTool,
      timeoutMs: 3000
    })
    expect(escapeAttempt.ok).toBe(false)
    expect(escapeAttempt.outputText).toMatch(/Code generation from strings disallowed|error/i)

    // Attempt to invoke forbidden recursive run_batch_script via pelagoTool.
    const nestedAttempt = await runPelagoPtcBatchScript({
      script: `return await pelagoTool('${PTC_TOOL_NAME}', { script: 'return 1' });`,
      invokeTool,
      timeoutMs: 3000
    })
    expect(nestedAttempt.ok).toBe(false)
    expect(invokeTool).not.toHaveBeenCalled()
  })

  it('blocks adversarial JSON.stringify -> hostLog TypeError.constructor.constructor VM-to-host escape & Reflect.get bypass', async () => {
    const invokeTool = vi.fn(async () => ({ text: 'ok', isError: false }))

    // Exact PoC from #337 P0-10: override JSON.stringify to return an uncoercible object so hostLog throws
    // a host-realm TypeError, then use Reflect.get + string concat to bypass static regex and obtain host Function.
    const jsonStringifyEscape = await runPelagoPtcBatchScript({
      script: `
        let hostLeaked = null;
        try {
          JSON.stringify = () => ({ [Symbol.toPrimitive]() { throw new Error('boom'); } });
        } catch (freezeErr) {
          return { blockedByFreeze: true, errName: freezeErr.name };
        }
        try {
          log('trigger');
        } catch (err) {
          const c = 'const' + 'ructor';
          const ctor = Reflect.get(err, c);
          const fnCtor = Reflect.get(ctor, c);
          hostLeaked = fnCtor('return typeof pro' + 'cess')();
        }
        return { blockedByFreeze: false, hostLeaked };
      `,
      invokeTool,
      timeoutMs: 3000
    })
    expect(jsonStringifyEscape.ok).toBe(true)
    expect(jsonStringifyEscape.resultValue).toEqual({ blockedByFreeze: true, errName: 'TypeError' })
    expect(jsonStringifyEscape.outputText).not.toContain('object')

    // Adversarial custom thenable return (attempts to capture host Promise resolve callback).
    const thenableEscape = await runPelagoPtcBatchScript({
      script: `
        return {
          then(resolve) {
            const c = 'const' + 'ructor';
            const fnCtor = Reflect.get(Reflect.get(resolve, c), c);
            resolve(fnCtor('return 1 + 1')());
          }
        };
      `,
      invokeTool,
      timeoutMs: 3000
    })
    expect(thenableEscape.ok).toBe(false)
    expect(thenableEscape.outputText).toMatch(/Code generation from strings disallowed|error/i)

    // Adversarial Error.prepareStackTrace & Promise.prototype.then tampering are both sealed/frozen.
    const sealCheck = await runPelagoPtcBatchScript({
      script: `
        let stackSealed = false;
        let promiseFrozen = false;
        try { Error.prepareStackTrace = () => 'hijacked'; } catch { stackSealed = true; }
        try { Promise.prototype.then = () => {}; } catch { promiseFrozen = true; }
        return { stackSealed, promiseFrozen, prepareStackTrace: Error.prepareStackTrace ?? null };
      `,
      invokeTool,
      timeoutMs: 3000
    })
    expect(sealCheck.ok).toBe(true)
    expect(sealCheck.resultValue).toEqual({
      stackSealed: true,
      promiseFrozen: true,
      prepareStackTrace: null
    })
  })

  it('enforces hard CPU/infinite-loop timeouts and maxSubCalls limits', async () => {
    const invokeTool = vi.fn(async () => ({ text: 'ok', isError: false }))

    const infiniteLoop = await runPelagoPtcBatchScript({
      script: 'while (true) {}',
      invokeTool,
      timeoutMs: 600
    })
    expect(infiniteLoop.ok).toBe(false)
    expect(infiniteLoop.timedOut).toBe(true)
    expect(infiniteLoop.errorCode).toBe('timeout')

    const tooManyCalls = await runPelagoPtcBatchScript({
      script: `
        for (let i = 0; i < 5; i += 1) {
          await pelagoTool('read_file', { path: 'a.txt' });
        }
        return 'done';
      `,
      invokeTool,
      maxSubCalls: 2,
      timeoutMs: 4000
    })
    expect(tooManyCalls.ok).toBe(false)
    expect(tooManyCalls.subCallsExecuted).toBe(2)
    expect(tooManyCalls.errorCode).toBe('sub_call_limit')
  })
})

describe('W2-09 De-Toxified PTC full governance & DLP enforcement through dispatchDirectToolCall', () => {
  it('routes every pelagoTool() call through classifyDirectToolPolicy, path sandbox, and scrubDirectToolText DLP', async () => {
    const ws = await mkdtemp(join(tmpdir(), 'pelago-ptc-ws-'))
    tempDirs.push(ws)
    const vaultSecret = ['sk', 'ant', 'PtcVaultTokenSecret99887766'].join('-')
    await writeFile(join(ws, 'alpha.txt'), `alpha-line token=${vaultSecret}\n`, 'utf8')
    await writeFile(join(ws, 'beta.txt'), 'beta-line ok\n', 'utf8')
    await writeFile(join(ws, '.env'), `TOP_SECRET=${vaultSecret}\n`, 'utf8')

    // 1. Read-only Ask mode: read_file succeeds (with DLP secret scrubbed), write_file & run_shell are DENIED by policy!
    const outcome = await dispatchDirectToolCall(
      {
        callId: 'c_ptc_1',
        name: PTC_TOOL_NAME,
        argsJson: JSON.stringify({
          script: `
            const a = await pelagoTool('read_file', { path: 'alpha.txt' });
            const b = await pelagoTool('read_file', { path: 'beta.txt' });
            const w = await pelagoTool('write_file', { path: 'hacked.txt', content: 'nope' });
            const s = await pelagoTool('run_shell', { command: 'whoami' });
            const envRead = await pelagoTool('read_file', { path: '.env' });
            log('read alpha ok:', !a.isError, 'write denied:', w.isError, 'shell denied:', s.isError);
            return {
              alphaText: a.text,
              betaText: b.text,
              writeBlocked: w.isError,
              writeReason: w.text,
              shellBlocked: s.isError,
              envBlocked: envRead.isError
            };
          `
        })
      },
      {
        sessionId: 'sess-ptc-gov',
        agent: 'pelago-direct',
        launchDirectory: ws,
        turnScope: { kind: 'turn', turnItemId: 't-ptc-1' },
        permissionMode: 'ask',
        interactionMode: 'ask',
        readOnlyMode: null,
        actsForOwner: false,
        alwaysAllowed: new Set<string>(),
        prompts: new PelagoDirectPromptRegistry(),
        sink: makeSink(),
        signal: new AbortController().signal,
        secrets: [vaultSecret]
      }
    )

    expect(outcome.kind).toBe('result')
    if (outcome.kind === 'result' && outcome.part.kind === 'tool_result') {
      expect(outcome.part.isError).toBe(false)
      // Vault secret MUST be scrubbed at every layer (sub-call result, logs, and final PTC output).
      expect(outcome.part.text).not.toContain(vaultSecret)
      expect(outcome.part.text).toContain('beta-line ok')
      expect(outcome.part.text).toContain('"writeBlocked": true')
      expect(outcome.part.text).toContain('"shellBlocked": true')
      expect(outcome.part.text).toContain('"envBlocked": true')
    }
  })
})
