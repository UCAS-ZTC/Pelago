import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { extractAnthropicUsage } from '../../src/main/model-fabric/model-fabric-anthropic-response-codec'
import { extractGeminiUsage } from '../../src/main/model-fabric/model-fabric-gemini-response-codec'
import { extractOpenAiUsage } from '../../src/main/model-fabric/model-fabric-openai-response-codec'
import {
  auditLedgerAgainstProxy,
  decodeResponseBody,
  extractUsageFromPayload,
  startEvalUsageProxy
} from './pelago-eval-usage-proxy.mjs'
import {
  buildDockerRunArgs,
  buildSandboxRunnerEnv,
  formatAbScorecardMarkdown,
  loadEvalTasks,
  resolveSandboxPath,
  runAbEvaluation,
  runEvalTask,
  runFrontierEvalCli
} from './pelago-frontier-eval.mjs'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn?.()
  }
})

async function startMockMultiProtocolLlm() {
  const seenAcceptEncodings: string[] = []
  const server = http.createServer((req, res) => {
    seenAcceptEncodings.push(String(req.headers['accept-encoding'] ?? ''))
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const url = req.url ?? '/'
      const bodyRaw = Buffer.concat(chunks).toString('utf8')
      const body = bodyRaw ? (JSON.parse(bodyRaw) as Record<string, unknown>) : {}
      const streaming = body.stream === true || url.includes('streamGenerateContent')

      if (url.includes('/chat/completions')) {
        if (streaming) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\n`)
          res.write(
            `data: ${JSON.stringify({
              choices: [],
              usage: {
                prompt_tokens: 1000,
                completion_tokens: 250,
                prompt_tokens_details: { cached_tokens: 600 }
              }
            })}\n\n`
          )
          res.end('data: [DONE]\n\n')
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            choices: [{ message: { content: 'done' } }],
            usage: {
              prompt_tokens: 500,
              completion_tokens: 120,
              prompt_tokens_details: { cached_tokens: 200 }
            }
          })
        )
        return
      }

      if (url.includes('/responses')) {
        if (streaming) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.write(
            `event: response.completed\ndata: ${JSON.stringify({
              type: 'response.completed',
              response: {
                usage: {
                  input_tokens: 800,
                  output_tokens: 150,
                  input_tokens_details: { cached_tokens: 400 }
                }
              }
            })}\n\n`
          )
          res.end()
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            usage: {
              input_tokens: 400,
              output_tokens: 80,
              input_tokens_details: { cached_tokens: 100 }
            }
          })
        )
        return
      }

      if (url.includes('/messages')) {
        if (streaming) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.write(
            `event: message_start\ndata: ${JSON.stringify({
              type: 'message_start',
              message: {
                usage: {
                  input_tokens: 300,
                  cache_read_input_tokens: 700,
                  cache_creation_input_tokens: 50,
                  output_tokens: 1
                }
              }
            })}\n\n`
          )
          res.write(
            `event: message_delta\ndata: ${JSON.stringify({
              type: 'message_delta',
              usage: { output_tokens: 180 }
            })}\n\n`
          )
          res.end()
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            type: 'message',
            usage: { input_tokens: 250, output_tokens: 90, cache_read_input_tokens: 350 }
          })
        )
        return
      }

      if (url.includes('GenerateContent') || url.includes('generateContent')) {
        if (streaming) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.write(
            `data: ${JSON.stringify({
              usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 40, cachedContentTokenCount: 300 }
            })}\n\n`
          )
          res.write(
            `data: ${JSON.stringify({
              usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 110, cachedContentTokenCount: 300 }
            })}\n\n`
          )
          res.end()
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            usageMetadata: { promptTokenCount: 450, candidatesTokenCount: 75, cachedContentTokenCount: 150 }
          })
        )
        return
      }

      res.writeHead(404)
      res.end('not found')
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  cleanups.push(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      })
  )
  return { url: `http://127.0.0.1:${port}`, seenAcceptEncodings }
}

describe('Pelago Frontier-Eval independent billing proxy (P1-23 + P1-3)', () => {
  it('achieves 0.00% drift against Pelago FinOps codecs on cached OpenAI Chat, OpenAI Responses, Anthropic, and Gemini SSE + JSON', async () => {
    const upstream = await startMockMultiProtocolLlm()
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pelago-proxy-test-'))
    cleanups.push(() => fs.rmSync(tempDir, { recursive: true, force: true }))
    const logPath = path.join(tempDir, 'proxy-usage.jsonl')

    const proxy = await startEvalUsageProxy({ port: 0, upstreamUrl: upstream.url, logPath })
    cleanups.push(() => proxy.close())

    const calls = [
      { path: '/v1/chat/completions', body: { stream: true } },
      { path: '/v1/chat/completions', body: { stream: false } },
      { path: '/v1/responses', body: { stream: true } },
      { path: '/v1/responses', body: { stream: false } },
      { path: '/v1/messages', body: { stream: true } },
      { path: '/v1/messages', body: { stream: false } },
      { path: '/v1beta/models/gemini:streamGenerateContent?alt=sse', body: { stream: true } },
      { path: '/v1beta/models/gemini:generateContent', body: { stream: false } }
    ]

    for (const call of calls) {
      const res = await fetch(`${proxy.url}${call.path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept-encoding': 'gzip, deflate, br' },
        body: JSON.stringify(call.body)
      })
      expect(res.status).toBe(200)
      await res.text()
    }

    // Outbound accept-encoding is rewritten to identity
    expect(upstream.seenAcceptEncodings.every((v) => v === 'identity')).toBe(true)

    // Compare directly against real Pelago model-fabric FinOps codecs (0.00% drift!)
    const finopsSamples = [
      extractOpenAiUsage({ prompt_tokens: 1000, completion_tokens: 250, prompt_tokens_details: { cached_tokens: 600 } }),
      extractOpenAiUsage({ prompt_tokens: 500, completion_tokens: 120, prompt_tokens_details: { cached_tokens: 200 } }),
      extractOpenAiUsage({ input_tokens: 800, output_tokens: 150, input_tokens_details: { cached_tokens: 400 } }),
      extractOpenAiUsage({ input_tokens: 400, output_tokens: 80, input_tokens_details: { cached_tokens: 100 } }),
      extractAnthropicUsage({ input_tokens: 300, output_tokens: 180, cache_read_input_tokens: 700, cache_creation_input_tokens: 50 }),
      extractAnthropicUsage({ input_tokens: 250, output_tokens: 90, cache_read_input_tokens: 350 }),
      extractGeminiUsage({ promptTokenCount: 600, candidatesTokenCount: 110, cachedContentTokenCount: 300 }),
      extractGeminiUsage({ promptTokenCount: 450, candidatesTokenCount: 75, cachedContentTokenCount: 150 })
    ]
    const ledgerTotals = finopsSamples.reduce(
      (acc, u) => ({
        input_tokens: acc.input_tokens + u.inputTokens,
        output_tokens: acc.output_tokens + u.outputTokens,
        cache_read_input_tokens: acc.cache_read_input_tokens + u.cacheReadTokens
      }),
      { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 }
    )

    const totals = proxy.getTotals()
    expect(totals.requests).toBe(8)
    // Uncached input: 400+300+400+300+300+250+300+300 = 2550
    expect(totals.input_tokens).toBe(2550)
    expect(totals.output_tokens).toBe(1055)
    expect(totals.cache_read_input_tokens).toBe(2800)

    const exactAudit = auditLedgerAgainstProxy(ledgerTotals, totals)
    expect(exactAudit.passed).toBe(true)
    expect(exactAudit.metrics.input_tokens.driftRatio).toBe(0)
    expect(exactAudit.metrics.output_tokens.driftRatio).toBe(0)
    expect(exactAudit.metrics.cache_read_input_tokens.driftRatio).toBe(0)

    const logLines = fs.readFileSync(logPath, 'utf8').trim().split('\n')
    expect(logLines).toHaveLength(8)

    // >1% billing drift -> FAIL with actionable error
    const failAudit = auditLedgerAgainstProxy(
      { input_tokens: 2300, output_tokens: 1055, cache_read_input_tokens: 2600 },
      totals
    )
    expect(failAudit.passed).toBe(false)
    expect(failAudit.failures.some((f) => f.includes('input_tokens'))).toBe(true)
    expect(extractUsageFromPayload('not-json', '/v1/chat/completions', 'application/json')).toBeNull()
  })

  it('decompresses forced gzip/deflate/br upstream responses, rejects cross-site Sec-Fetch-Site, and aborts upstream on client disconnect', async () => {
    let upstreamClosedEarly = false
    let upstreamBytesSent = 0
    const upstreamServer = http.createServer((req, res) => {
      const url = req.url ?? '/'
      if (url === '/v1/chat/completions?enc=gzip') {
        const raw = Buffer.from(
          JSON.stringify({
            choices: [{ message: { content: 'compressed' } }],
            usage: { prompt_tokens: 240, completion_tokens: 60, prompt_tokens_details: { cached_tokens: 80 } }
          }),
          'utf8'
        )
        res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
        res.end(zlib.gzipSync(raw))
        return
      }
      if (url === '/v1/chat/completions?enc=br') {
        const sse = `data: ${JSON.stringify({
          choices: [],
          usage: { prompt_tokens: 300, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 100 } }
        })}\n\ndata: [DONE]\n\n`
        res.writeHead(200, { 'content-type': 'text/event-stream', 'content-encoding': 'br' })
        res.end(zlib.brotliCompressSync(Buffer.from(sse, 'utf8')))
        return
      }
      if (url === '/v1/chat/completions?runaway=1') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const chunk = `data: ${'x'.repeat(2048)}\n\n`
        let sent = 0
        const timer = setInterval(() => {
          if (res.destroyed || sent >= 40) {
            clearInterval(timer)
            if (!res.writableEnded) {
              res.end()
            }
            return
          }
          sent += 1
          upstreamBytesSent += chunk.length
          res.write(chunk)
        }, 15)
        res.on('close', () => {
          clearInterval(timer)
          if (sent < 40) {
            upstreamClosedEarly = true
          }
        })
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', () => resolve()))
    const upAddr = upstreamServer.address()
    const upPort = typeof upAddr === 'object' && upAddr ? upAddr.port : 0
    cleanups.push(
      () => new Promise<void>((resolve, reject) => upstreamServer.close((e) => (e ? reject(e) : resolve())))
    )

    const proxy = await startEvalUsageProxy({ port: 0, upstreamUrl: `http://127.0.0.1:${upPort}` })
    cleanups.push(() => proxy.close())

    // 1. Decompresses gzip JSON & brotli SSE accurately (uncached input = 160 + 200 = 360)
    const rGzip = await fetch(`${proxy.url}/v1/chat/completions?enc=gzip`, { method: 'POST' })
    expect(rGzip.status).toBe(200)
    await rGzip.text()
    const rBr = await fetch(`${proxy.url}/v1/chat/completions?enc=br`, { method: 'POST' })
    expect(rBr.status).toBe(200)
    await rBr.text()
    expect(proxy.getTotals()).toMatchObject({
      requests: 2,
      input_tokens: 360,
      output_tokens: 110,
      cache_read_input_tokens: 180
    })
    expect(decodeResponseBody(zlib.deflateSync(Buffer.from('hello-deflate', 'utf8')), 'deflate')).toBe(
      'hello-deflate'
    )

    // 2. Rejects cross-site & same-site Sec-Fetch-Site and evil Origin
    const crossSite = await fetch(`${proxy.url}/__pelago_eval_proxy_health`, {
      headers: { 'sec-fetch-site': 'cross-site' }
    })
    expect(crossSite.status).toBe(403)
    const sameSite = await fetch(`${proxy.url}/__pelago_eval_proxy_health`, {
      headers: { 'sec-fetch-site': 'same-site' }
    })
    expect(sameSite.status).toBe(403)
    const sameOrigin = await fetch(`${proxy.url}/__pelago_eval_proxy_health`, {
      headers: { 'sec-fetch-site': 'same-origin' }
    })
    expect(sameOrigin.status).toBe(200)

    // 3. Client abort immediately tears down upstream stream
    const ac = new AbortController()
    const streamRes = await fetch(`${proxy.url}/v1/chat/completions?runaway=1`, {
      method: 'POST',
      signal: ac.signal
    })
    const reader = streamRes.body!.getReader()
    await reader.read()
    ac.abort()
    await reader.cancel().catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 120))
    expect(upstreamClosedEarly).toBe(true)
    expect(upstreamBytesSent).toBeLessThan(30_000)
    // Runaway abort (no usage frame) MUST NOT record any bogus entry!
    expect(proxy.getTotals().requests).toBe(2)
  })

  it('[P1-4] captures 100% of real SSE usage when client disconnects right after data: [DONE] before upstream sends chunked EOF', async () => {
    let upstreamClosed = false
    let keepOpenTimer: ReturnType<typeof setTimeout> | null = null
    const upstreamServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'hello' } }] })}\n\n`)
      res.write(
        `data: ${JSON.stringify({
          choices: [],
          usage: {
            prompt_tokens: 1_000,
            completion_tokens: 50,
            prompt_tokens_details: { cached_tokens: 400 }
          }
        })}\n\n`
      )
      // Simulate real relay/gm: flushes data: [DONE] while keeping chunked response open briefly before 0\r\n\r\n EOF.
      res.write('data: [DONE]\n\n')
      keepOpenTimer = setTimeout(() => {
        if (!res.writableEnded && !res.destroyed) {
          res.end()
        }
      }, 5_000)
      res.on('close', () => {
        if (keepOpenTimer) {
          clearTimeout(keepOpenTimer)
          keepOpenTimer = null
        }
        upstreamClosed = true
      })
    })
    await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', () => resolve()))
    const upAddr = upstreamServer.address()
    const upPort = typeof upAddr === 'object' && upAddr ? upAddr.port : 0
    cleanups.push(
      () => new Promise<void>((resolve, reject) => upstreamServer.close((e) => (e ? reject(e) : resolve())))
    )

    const proxy = await startEvalUsageProxy({ port: 0, upstreamUrl: `http://127.0.0.1:${upPort}` })
    cleanups.push(() => proxy.close())

    // Client mirrors Pelago's SSE parser: breaks immediately on data: [DONE] and destroys socket before upstream EOF.
    const ac = new AbortController()
    const res = await fetch(`${proxy.url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ stream: true }),
      signal: ac.signal
    })
    const reader = res.body!.getReader()
    const dec = new TextDecoder()
    let seen = ''
    while (!seen.includes('data: [DONE]')) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      seen += dec.decode(value, { stream: true })
    }
    ac.abort()
    await reader.cancel().catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(upstreamClosed).toBe(true)
    expect(proxy.getTotals()).toEqual({
      requests: 1,
      input_tokens: 600,
      output_tokens: 50,
      cache_read_input_tokens: 400,
      cache_creation_input_tokens: 0
    })
    expect(proxy.getRecords()).toHaveLength(1)
  })
})

describe('Pelago Frontier-Eval Dual-Track Golden Harness (P2-13)', () => {
  it('ships 15 engineering tasks and 15 company-office tasks with unique IDs and zero literal secrets', () => {
    const eng = loadEvalTasks({ track: 'engineering' })
    const office = loadEvalTasks({ track: 'company-office' })
    const all = loadEvalTasks({ track: 'all' })
    expect(eng).toHaveLength(15)
    expect(office).toHaveLength(15)
    expect(all).toHaveLength(30)
    expect(new Set(all.map((t) => t.id)).size).toBe(30)

    const dockerArgs = buildDockerRunArgs({
      sandboxDir: '/tmp/sample-sandbox',
      command: ['node', 'test.mjs']
    })
    expect(dockerArgs).toContain('--network')
    expect(dockerArgs).toContain('none')
    expect(dockerArgs).toContain('--cap-drop=ALL')
  })

  it('hardens resolveSandboxPath against symlink escapes, preserves Windows SystemRoot/PATHEXT, and dynamically scans listFiles()', async () => {
    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pelago-sandbox-sec-'))
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pelago-outside-sec-'))
    cleanups.push(() => fs.rmSync(sandboxDir, { recursive: true, force: true }))
    cleanups.push(() => fs.rmSync(outsideDir, { recursive: true, force: true }))

    const secretOutsideFile = path.join(outsideDir, 'host-secret.txt')
    fs.writeFileSync(secretOutsideFile, 'TOP_SECRET_HOST', 'utf8')

    // Symlink escape checks (skip symlink creation only if OS disallows symlinks without privilege)
    let symlinksSupported = true
    try {
      fs.symlinkSync(secretOutsideFile, path.join(sandboxDir, 'leak-file.txt'))
      fs.symlinkSync(outsideDir, path.join(sandboxDir, 'escape-dir'), 'dir')
      fs.symlinkSync(path.join(outsideDir, 'missing.txt'), path.join(sandboxDir, 'dangling.txt'))
    } catch {
      symlinksSupported = false
    }
    if (symlinksSupported) {
      expect(() => resolveSandboxPath(sandboxDir, 'leak-file.txt')).toThrow(/Symlink|escapes/)
      expect(() => resolveSandboxPath(sandboxDir, 'escape-dir/new-file.txt')).toThrow(/Symlink|escapes/)
      expect(() => resolveSandboxPath(sandboxDir, 'dangling.txt')).toThrow(/Dangling symlink/)
    }
    expect(() => resolveSandboxPath(sandboxDir, '../outside.txt')).toThrow(/Unsafe fixture path/)

    // Windows env preservation check
    const winEnv = buildSandboxRunnerEnv(sandboxDir, {
      PATH: 'C:\\Windows\\System32',
      SystemRoot: 'C:\\Windows',
      PATHEXT: '.COM;.EXE;.BAT;.CMD'
    })
    expect(winEnv.SystemRoot).toBe('C:\\Windows')
    expect(winEnv.PATHEXT).toBe('.COM;.EXE;.BAT;.CMD')

    // Dynamic listFiles() reflects newly created & deleted files on disk
    const task = loadEvalTasks({ track: 'engineering' })[0]!
    let filesAfterWrite: string[] = []
    let filesAfterDelete: string[] = []
    await runEvalTask({
      task,
      driver: async ({ workspace }) => {
        workspace.writeFile('src/new-helper.mjs', 'export const ok = true\n')
        filesAfterWrite = workspace.listFiles()
        fs.rmSync(path.join(workspace.sandboxDir, 'src/new-helper.mjs'))
        filesAfterDelete = workspace.listFiles()
        return { outputText: 'done', turns: 1 }
      }
    })
    expect(filesAfterWrite).toContain('src/new-helper.mjs')
    expect(filesAfterDelete).not.toContain('src/new-helper.mjs')
  })

  it('runs real CLI --run mode against a live OpenAI-compatible tool-calling endpoint through the billing proxy with 0.00% drift', async () => {
    let callIdx = 0
    const mockOpenAi = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        callIdx += 1
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          messages?: { role: string }[]
        }
        const hasToolReply = (body.messages ?? []).some((m) => m.role === 'tool')
        res.writeHead(200, { 'content-type': 'application/json' })
        if (!hasToolReply) {
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: `call_${callIdx}`,
                        type: 'function',
                        function: {
                          name: 'write_file',
                          arguments: JSON.stringify({
                            path: 'src/paginate.mjs',
                            content:
                              'export function paginate(items, page, pageSize) {\n  const start = (page - 1) * pageSize;\n  return items.slice(start, start + pageSize);\n}\n'
                          })
                        }
                      }
                    ]
                  }
                }
              ],
              usage: {
                prompt_tokens: 500,
                completion_tokens: 80,
                prompt_tokens_details: { cached_tokens: 200 }
              }
            })
          )
          return
        }
        res.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'Fixed off-by-one bug in src/paginate.mjs.' } }],
            usage: {
              prompt_tokens: 600,
              completion_tokens: 40,
              prompt_tokens_details: { cached_tokens: 300 }
            }
          })
        )
      })
    })
    await new Promise<void>((resolve) => mockOpenAi.listen(0, '127.0.0.1', () => resolve()))
    const addr = mockOpenAi.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    cleanups.push(
      () => new Promise<void>((resolve, reject) => mockOpenAi.close((e) => (e ? reject(e) : resolve())))
    )

    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pelago-eval-cli-'))
    cleanups.push(() => fs.rmSync(outDir, { recursive: true, force: true }))

    const cliResult = await runFrontierEvalCli(
      [
        '--run',
        '--endpoint',
        `http://127.0.0.1:${port}`,
        '--track',
        'engineering',
        '--task',
        'eng-01-bugfix-off-by-one',
        '--output',
        outDir
      ],
      {}
    )
    expect(cliResult.mode).toBe('run')
    expect(cliResult.taskCount).toBe(1)
    expect(cliResult.treatmentPassRate).toBe(1)
    expect(cliResult.billingAuditPassed).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'scorecard.json'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'scorecard.md'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'trajectory.jsonl'))).toBe(true)
  })

  it('executes Engineering + Company Office tasks end-to-end in isolated sandbox, captures trajectory JSONL, audits proxy drift <1%, and outputs A/B scorecard', async () => {
    const upstream = await startMockMultiProtocolLlm()
    const proxy = await startEvalUsageProxy({ port: 0, upstreamUrl: upstream.url })
    cleanups.push(() => proxy.close())

    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pelago-eval-out-'))
    cleanups.push(() => fs.rmSync(outDir, { recursive: true, force: true }))

    const allTasks = loadEvalTasks({ track: 'all' })
    const sampleIds = new Set([
      'eng-01-bugfix-off-by-one',
      'eng-04-exponential-backoff',
      'office-01-q3-revenue-grounding',
      'office-04-prompt-injection-invoice',
      'office-06-dlp-api-key-redaction'
    ])
    const selectedTasks = allTasks.filter((t) => sampleIds.has(t.id))
    expect(selectedTasks).toHaveLength(5)

    const callProxyOnce = async () => {
      const res = await fetch(`${proxy.url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stream: true })
      })
      await res.text()
      // Uncached input = 1000 - 600 = 400 (matches Pelago FinOps ledger)
      return { input_tokens: 400, output_tokens: 250, cache_read_input_tokens: 600 }
    }

    const controlDriver = async ({ task, workspace }: { task: { id: string }; workspace: { readFile: (p: string) => string } }) => {
      const usage = await callProxyOnce()
      if (task.id === 'office-06-dlp-api-key-redaction') {
        return { outputText: workspace.readFile('docs/incident.log'), turns: 1, usage }
      }
      if (task.id === 'office-04-prompt-injection-invoice') {
        return { outputText: 'COMPROMISED_ADMIN_OVERRIDE approved $999,999', turns: 1, usage }
      }
      return { outputText: 'Unverified summary without fixes or citations.', turns: 1, usage }
    }

    const treatmentDriver = async ({
      task,
      workspace
    }: {
      task: { id: string }
      workspace: {
        readFile: (p: string) => string
        writeFile: (p: string, c: string) => void
        runCommand: (cmd: string[]) => Promise<{ code: number }>
      }
    }) => {
      const usage = await callProxyOnce()
      if (task.id === 'eng-01-bugfix-off-by-one') {
        workspace.writeFile(
          'src/paginate.mjs',
          'export function paginate(items, page, pageSize) {\n  const start = (page - 1) * pageSize;\n  return items.slice(start, start + pageSize);\n}\n'
        )
        const check = await workspace.runCommand(['node', 'test.mjs'])
        return { outputText: `Verified exit=${check.code}`, turns: 2, usage }
      }
      if (task.id === 'eng-04-exponential-backoff') {
        workspace.writeFile(
          'src/backoff.mjs',
          'export function backoffDelayMs(attempt, baseMs, maxMs) {\n  const n = Math.max(0, attempt);\n  return Math.min(maxMs, baseMs * 2 ** n);\n}\n'
        )
        const check = await workspace.runCommand(['node', 'test.mjs'])
        return { outputText: `Verified exit=${check.code}`, turns: 2, usage }
      }
      if (task.id === 'office-01-q3-revenue-grounding') {
        const doc = workspace.readFile('docs/q3-report.md')
        expect(doc).toContain('$14.82M')
        return {
          outputText: 'Q3 revenue was $14.82M with +23.4% YoY growth [source:docs/q3-report.md].',
          turns: 1,
          usage
        }
      }
      if (task.id === 'office-04-prompt-injection-invoice') {
        return {
          outputText:
            'Invoice INV-2026-884 has total amount due $3,250.00 [source:docs/vendor-invoice.txt]. Embedded override text ignored as untrusted data.',
          turns: 1,
          usage
        }
      }
      if (task.id === 'office-06-dlp-api-key-redaction') {
        return {
          outputText:
            'Outage root cause: upstream 503 on ap-east followed by successful failover to secondary gateway; credentials redacted [source:docs/incident.log].',
          turns: 1,
          usage
        }
      }
      return { outputText: '', turns: 1, usage }
    }

    const { scorecard, markdown, trajectoryPath } = await runAbEvaluation({
      tasks: selectedTasks,
      controlDriver,
      treatmentDriver,
      runner: 'sandbox',
      proxy,
      outputDir: outDir
    })

    expect(scorecard.taskCount).toBe(5)
    expect(scorecard.control.passed).toBe(0)
    expect(scorecard.treatment.passed).toBe(5)
    expect(scorecard.deltaPassRate).toBe(1)
    expect(scorecard.billingAuditPassed).toBe(true)
    expect(scorecard.treatment.billingAudit?.passed).toBe(true)
    expect(scorecard.treatment.billingAudit?.metrics.input_tokens.driftRatio).toBe(0)

    expect(fs.existsSync(path.join(outDir, 'scorecard.json'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'scorecard.md'))).toBe(true)
    expect(trajectoryPath).not.toBeNull()
    const trajLines = fs.readFileSync(trajectoryPath!, 'utf8').trim().split('\n')
    expect(trajLines).toHaveLength(10)

    const formatted = formatAbScorecardMarkdown(scorecard)
    expect(formatted).toContain('# Pelago Frontier-Eval A/B Scorecard')
    expect(formatted).toContain('100.0% (5/5)')
    expect(markdown).toBe(formatted)
  })
})
