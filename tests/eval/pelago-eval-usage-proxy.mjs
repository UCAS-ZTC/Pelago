#!/usr/bin/env node
// Independent zero-dependency HTTP usage & cache audit proxy for Pelago Frontier-Eval.
// Sits outside Pelago between Model Routing Center and upstream/mock LLM endpoints,
// independently tallying real input/output/cache-read tokens across OpenAI Chat,
// OpenAI Responses, Anthropic Messages, and Gemini (both SSE streaming and JSON).
import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const LOOPBACK_HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i

function toNonNegInt(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null
}

function tryParseJson(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function parseSseDataPayloads(rawText) {
  const payloads = []
  let dataLines = []
  for (const line of rawText.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    } else if (line.trim() === '' && dataLines.length > 0) {
      const joined = dataLines.join('\n').trim()
      dataLines = []
      if (joined && joined !== '[DONE]') {
        const parsed = tryParseJson(joined)
        if (parsed && typeof parsed === 'object') {
          payloads.push(parsed)
        }
      }
    }
  }
  if (dataLines.length > 0) {
    const joined = dataLines.join('\n').trim()
    if (joined && joined !== '[DONE]') {
      const parsed = tryParseJson(joined)
      if (parsed && typeof parsed === 'object') {
        payloads.push(parsed)
      }
    }
  }
  return payloads
}

function detectProtocol(urlPath, objects) {
  if (/\/messages\b/i.test(urlPath)) {
    return 'anthropic'
  }
  if (/generateContent|streamGenerateContent/i.test(urlPath)) {
    return 'gemini'
  }
  if (/\/responses\b/i.test(urlPath)) {
    return 'openai-responses'
  }
  if (/chat\/completions\b/i.test(urlPath)) {
    return 'openai-chat'
  }
  for (const obj of objects) {
    if (obj && typeof obj === 'object') {
      if (obj.usageMetadata) {
        return 'gemini'
      }
      if (obj.type === 'message_start' || obj.type === 'message_delta' || obj.type === 'message') {
        return 'anthropic'
      }
      if (obj.response?.usage || obj.usage?.input_tokens !== undefined) {
        return 'openai-responses'
      }
      if (obj.usage?.prompt_tokens !== undefined) {
        return 'openai-chat'
      }
    }
  }
  return 'unknown'
}

/** Extracts normalized real token & cache usage from an SSE or JSON LLM response body. */
export function extractUsageFromPayload(rawText, urlPath = '', contentType = '') {
  const isSse = /text\/event-stream/i.test(contentType) || /(?:^|\n)data:/m.test(rawText)
  const objects = isSse
    ? parseSseDataPayloads(rawText)
    : (() => {
        const single = tryParseJson(rawText.trim())
        return single && typeof single === 'object' ? [single] : []
      })()
  const protocol = detectProtocol(urlPath, objects)
  let inputTokens = null
  let outputTokens = null
  let cacheReadTokens = 0
  let cacheCreationTokens = 0

  for (const obj of objects) {
    if (!obj || typeof obj !== 'object') {
      continue
    }
    if (obj.usageMetadata && typeof obj.usageMetadata === 'object') {
      const meta = obj.usageMetadata
      const prompt = toNonNegInt(meta.promptTokenCount)
      const cand = toNonNegInt(meta.candidatesTokenCount)
      const cached = toNonNegInt(meta.cachedContentTokenCount)
      if (prompt !== null) {
        inputTokens = prompt
      }
      if (cand !== null) {
        outputTokens = cand
      }
      if (cached !== null) {
        cacheReadTokens = cached
      }
      continue
    }
    if (obj.type === 'message_start' && obj.message?.usage) {
      const u = obj.message.usage
      const inp = toNonNegInt(u.input_tokens)
      const out = toNonNegInt(u.output_tokens)
      const cRead = toNonNegInt(u.cache_read_input_tokens)
      const cCreate = toNonNegInt(u.cache_creation_input_tokens)
      if (inp !== null) {
        inputTokens = inp
      }
      if (out !== null) {
        outputTokens = out
      }
      if (cRead !== null) {
        cacheReadTokens = cRead
      }
      if (cCreate !== null) {
        cacheCreationTokens = cCreate
      }
      continue
    }
    const usage = obj.response?.usage ?? obj.usage
    if (!usage || typeof usage !== 'object') {
      continue
    }
    const inp = toNonNegInt(usage.prompt_tokens) ?? toNonNegInt(usage.input_tokens)
    const out = toNonNegInt(usage.completion_tokens) ?? toNonNegInt(usage.output_tokens)
    const cRead =
      toNonNegInt(usage.cache_read_input_tokens) ??
      toNonNegInt(usage.prompt_tokens_details?.cached_tokens) ??
      toNonNegInt(usage.input_tokens_details?.cached_tokens)
    const cCreate = toNonNegInt(usage.cache_creation_input_tokens)
    if (inp !== null) {
      inputTokens = inp
    }
    if (out !== null) {
      outputTokens = out
    }
    if (cRead !== null) {
      cacheReadTokens = cRead
    }
    if (cCreate !== null) {
      cacheCreationTokens = cCreate
    }
  }

  if (inputTokens === null && outputTokens === null) {
    return null
  }
  return {
    protocol,
    streaming: isSse,
    input_tokens: inputTokens ?? 0,
    output_tokens: outputTokens ?? 0,
    cache_read_input_tokens: cacheReadTokens,
    cache_creation_input_tokens: cacheCreationTokens
  }
}

/** Compares Model Routing Center FinOps ledger totals against independent proxy totals (default <= 1% drift). */
export function auditLedgerAgainstProxy(ledgerTotals, proxyTotals, options = {}) {
  const maxDriftRatio = typeof options.maxDriftRatio === 'number' ? options.maxDriftRatio : 0.01
  const keys = ['input_tokens', 'output_tokens', 'cache_read_input_tokens']
  const metrics = {}
  const failures = []

  for (const key of keys) {
    const ledger = Number(ledgerTotals?.[key] ?? 0)
    const proxy = Number(proxyTotals?.[key] ?? 0)
    const delta = Math.abs(ledger - proxy)
    const denominator = Math.max(1, proxy, ledger)
    const driftRatio = ledger === proxy ? 0 : delta / denominator
    const passed = driftRatio <= maxDriftRatio
    metrics[key] = { ledger, proxy, delta, driftRatio, passed }
    if (!passed) {
      failures.push(
        `${key} drift ${(driftRatio * 100).toFixed(2)}% exceeds ${(maxDriftRatio * 100).toFixed(2)}% limit (ledger=${ledger}, proxy=${proxy})`
      )
    }
  }
  return { passed: failures.length === 0, maxDriftRatio, metrics, failures }
}

/** Starts the independent local loopback usage audit proxy forwarding to `upstreamUrl`. */
export async function startEvalUsageProxy({
  port = 0,
  host = '127.0.0.1',
  upstreamUrl,
  logPath = null
}) {
  const upstream = new URL(upstreamUrl)
  const transport = upstream.protocol === 'https:' ? https : http
  const records = []
  const totals = {
    requests: 0,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0
  }

  const recordUsage = (entry) => {
    records.push(entry)
    totals.requests += 1
    totals.input_tokens += entry.input_tokens ?? 0
    totals.output_tokens += entry.output_tokens ?? 0
    totals.cache_read_input_tokens += entry.cache_read_input_tokens ?? 0
    totals.cache_creation_input_tokens += entry.cache_creation_input_tokens ?? 0
    if (logPath) {
      fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`, 'utf8')
    }
  }

  const server = http.createServer((req, res) => {
    const reqHost = String(req.headers.host ?? '')
    if (!LOOPBACK_HOST_RE.test(reqHost)) {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'Forbidden host header' }))
      return
    }
    if (req.headers.origin && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(String(req.headers.origin))) {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'Forbidden cross-origin request' }))
      return
    }
    if (req.url === '/__pelago_eval_proxy_health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, requests: totals.requests }))
      return
    }
    const reqChunks = []
    req.on('data', (chunk) => reqChunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(reqChunks)
      const basePath = upstream.pathname === '/' ? '' : upstream.pathname.replace(/\/$/, '')
      const targetPath = `${basePath}${req.url || '/'}`
      const headers = { ...req.headers, host: upstream.host }
      delete headers['content-length']
      if (body.length > 0) {
        headers['content-length'] = String(body.length)
      }
      const upReq = transport.request(
        {
          hostname: upstream.hostname,
          port: upstream.port || (upstream.protocol === 'https:' ? 443 : 80),
          path: targetPath,
          method: req.method,
          headers
        },
        (upRes) => {
          res.writeHead(upRes.statusCode || 200, upRes.headers)
          const resChunks = []
          upRes.on('data', (chunk) => {
            resChunks.push(chunk)
            res.write(chunk)
          })
          upRes.on('end', () => {
            res.end()
            const rawText = Buffer.concat(resChunks).toString('utf8')
            const contentType = String(upRes.headers['content-type'] ?? '')
            const usage = extractUsageFromPayload(rawText, req.url || '', contentType)
            if (usage) {
              recordUsage({ timestamp: Date.now(), status: upRes.statusCode || 200, path: req.url || '/', ...usage })
            }
          })
        }
      )
      upReq.on('error', (error) => {
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'application/json' })
        }
        res.end(JSON.stringify({ error: String(error) }))
      })
      if (body.length > 0) {
        upReq.write(body)
      }
      upReq.end()
    })
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const addr = server.address()
  const actualPort = typeof addr === 'object' && addr ? addr.port : port
  return {
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    getTotals: () => ({ ...totals }),
    getRecords: () => [...records],
    reset: () => {
      records.length = 0
      totals.requests = 0
      totals.input_tokens = 0
      totals.output_tokens = 0
      totals.cache_read_input_tokens = 0
      totals.cache_creation_input_tokens = 0
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const flag = (name, fallback) => {
    const idx = args.indexOf(`--${name}`)
    return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : fallback
  }
  const proxy = await startEvalUsageProxy({
    port: Number.parseInt(flag('port', '8899'), 10),
    upstreamUrl: flag('upstream', 'http://127.0.0.1:9000'),
    logPath: flag('log', 'pelago-eval-usage.jsonl')
  })
  console.log(`pelago-eval-usage-proxy listening at ${proxy.url}`)
}
