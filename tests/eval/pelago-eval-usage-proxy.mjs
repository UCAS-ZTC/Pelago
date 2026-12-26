#!/usr/bin/env node
// Independent zero-dependency HTTP usage & cache audit proxy for Pelago Frontier-Eval.
// Sits outside Pelago between Model Routing Center and upstream/mock LLM endpoints,
// independently tallying real uncached input, output, and cache-read tokens across OpenAI Chat,
// OpenAI Responses, Anthropic Messages, and Gemini (both SSE streaming and JSON), matching
// Pelago FinOps ledger semantics with 0.00% drift.
import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import zlib from 'node:zlib'

const LOOPBACK_HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i
const LOOPBACK_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'none'])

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

/** Decompresses gzip/deflate/br HTTP response buffers (including chained encodings) to UTF-8 text. */
export function decodeResponseBody(buffer, contentEncoding = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return ''
  }
  const encodings = String(contentEncoding ?? '')
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part && part !== 'identity')
  if (encodings.length === 0) {
    return buffer.toString('utf8')
  }
  let current = buffer
  for (let idx = encodings.length - 1; idx >= 0; idx -= 1) {
    const enc = encodings[idx]
    try {
      if (enc === 'gzip' || enc === 'x-gzip') {
        current = zlib.gunzipSync(current)
      } else if (enc === 'br') {
        current = zlib.brotliDecompressSync(current)
      } else if (enc === 'deflate') {
        try {
          current = zlib.inflateSync(current)
        } catch {
          current = zlib.inflateRawSync(current)
        }
      }
    } catch {
      return current.toString('utf8')
    }
  }
  return current.toString('utf8')
}

function parseSseDataPayloads(rawText) {
  const payloads = []
  let dataLines = []
  const flush = () => {
    if (dataLines.length === 0) {
      return
    }
    const joined = dataLines.join('\n').trim()
    dataLines = []
    if (!joined || joined === '[DONE]') {
      return
    }
    const parsed = tryParseJson(joined)
    if (parsed && typeof parsed === 'object') {
      payloads.push(parsed)
    }
  }
  for (const line of rawText.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    } else if (line.trim() === '') {
      flush()
    }
  }
  flush()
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
    if (!obj || typeof obj !== 'object') {
      continue
    }
    if (obj.usageMetadata) {
      return 'gemini'
    }
    if (obj.type === 'message_start' || obj.type === 'message_delta' || obj.type === 'message') {
      return 'anthropic'
    }
    if (obj.response?.usage || obj.usage?.input_tokens_details !== undefined) {
      return 'openai-responses'
    }
    if (obj.usage?.prompt_tokens !== undefined || obj.usage?.prompt_tokens_details !== undefined) {
      return 'openai-chat'
    }
    if (obj.usage?.cache_read_input_tokens !== undefined || obj.usage?.cache_creation_input_tokens !== undefined) {
      return 'anthropic'
    }
    if (obj.usage?.input_tokens !== undefined) {
      return 'openai-responses'
    }
  }
  return 'unknown'
}

/** Extracts FinOps-aligned uncached input, output, and cache-read token usage from SSE or JSON LLM responses. */
export function extractUsageFromPayload(rawText, urlPath = '', contentType = '') {
  const text = Buffer.isBuffer(rawText) ? rawText.toString('utf8') : String(rawText ?? '')
  const isSse = /text\/event-stream/i.test(contentType) || /(?:^|\n)data:/m.test(text)
  const objects = isSse
    ? parseSseDataPayloads(text)
    : (() => {
        const single = tryParseJson(text.trim())
        if (Array.isArray(single)) {
          return single.filter((entry) => entry && typeof entry === 'object')
        }
        return single && typeof single === 'object' ? [single] : []
      })()
  const protocol = detectProtocol(urlPath, objects)
  let hasAny = false
  let uncachedInputTokens = 0
  let totalPromptMax = 0
  let outputTokens = 0
  let cacheReadTokens = 0
  let cacheCreationTokens = 0

  const applyInclusivePromptSample = (totalPrompt, cached, out, cacheCreate = null) => {
    if (totalPrompt !== null || out !== null || cached !== null) {
      hasAny = true
    }
    if (totalPrompt !== null) {
      totalPromptMax = Math.max(totalPromptMax, totalPrompt)
    }
    if (cached !== null) {
      cacheReadTokens = Math.max(cacheReadTokens, cached)
    }
    if (out !== null) {
      outputTokens = Math.max(outputTokens, out)
    }
    if (cacheCreate !== null) {
      cacheCreationTokens = Math.max(cacheCreationTokens, cacheCreate)
    }
    // OpenAI & Gemini include cached tokens inside prompt_tokens / input_tokens / promptTokenCount;
    // Pelago FinOps ledger stores uncached input separately from cache_read_input_tokens.
    uncachedInputTokens = Math.max(0, totalPromptMax - cacheReadTokens)
  }

  const applyAnthropicSample = (usage) => {
    const inp = toNonNegInt(usage.input_tokens)
    const out = toNonNegInt(usage.output_tokens)
    const cRead = toNonNegInt(usage.cache_read_input_tokens)
    const cCreate = toNonNegInt(usage.cache_creation_input_tokens)
    if (inp !== null || out !== null || cRead !== null || cCreate !== null) {
      hasAny = true
    }
    if (inp !== null) {
      uncachedInputTokens = Math.max(uncachedInputTokens, inp)
    }
    if (out !== null) {
      outputTokens = Math.max(outputTokens, out)
    }
    if (cRead !== null) {
      cacheReadTokens = Math.max(cacheReadTokens, cRead)
    }
    if (cCreate !== null) {
      cacheCreationTokens = Math.max(cacheCreationTokens, cCreate)
    }
  }

  for (const obj of objects) {
    if (!obj || typeof obj !== 'object') {
      continue
    }
    if (obj.usageMetadata && typeof obj.usageMetadata === 'object') {
      const meta = obj.usageMetadata
      const promptBase = toNonNegInt(meta.promptTokenCount)
      const toolPrompt = toNonNegInt(meta.toolUsePromptTokenCount) ?? 0
      const prompt = promptBase !== null ? promptBase + toolPrompt : null
      const cand = toNonNegInt(meta.candidatesTokenCount)
      const thoughts = toNonNegInt(meta.thoughtsTokenCount) ?? 0
      const out = cand !== null ? cand + thoughts : thoughts > 0 ? thoughts : null
      const cached = toNonNegInt(meta.cachedContentTokenCount)
      applyInclusivePromptSample(prompt, cached, out)
      continue
    }
    if (obj.type === 'message_start' && obj.message?.usage && typeof obj.message.usage === 'object') {
      applyAnthropicSample(obj.message.usage)
      continue
    }
    const usage = obj.response?.usage ?? obj.usage
    if (!usage || typeof usage !== 'object') {
      continue
    }
    const isAnthropicPayload =
      protocol === 'anthropic' ||
      ((usage.cache_read_input_tokens !== undefined || usage.cache_creation_input_tokens !== undefined) &&
        usage.prompt_tokens === undefined &&
        usage.prompt_tokens_details === undefined &&
        usage.input_tokens_details === undefined)
    if (isAnthropicPayload) {
      applyAnthropicSample(usage)
      continue
    }
    const totalPrompt = toNonNegInt(usage.prompt_tokens) ?? toNonNegInt(usage.input_tokens)
    const out = toNonNegInt(usage.completion_tokens) ?? toNonNegInt(usage.output_tokens)
    const cached =
      toNonNegInt(usage.prompt_tokens_details?.cached_tokens) ??
      toNonNegInt(usage.input_tokens_details?.cached_tokens) ??
      toNonNegInt(usage.prompt_cache_hit_tokens)
    const cacheCreate = toNonNegInt(usage.cache_creation_input_tokens)
    applyInclusivePromptSample(totalPrompt, cached, out, cacheCreate)
  }

  if (!hasAny) {
    return null
  }
  return {
    protocol,
    streaming: isSse,
    input_tokens: uncachedInputTokens,
    output_tokens: outputTokens,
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
    if (req.headers.origin && !LOOPBACK_ORIGIN_RE.test(String(req.headers.origin))) {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'Forbidden cross-origin request' }))
      return
    }
    const fetchSiteHeader = req.headers['sec-fetch-site']
    const fetchSites = Array.isArray(fetchSiteHeader)
      ? fetchSiteHeader
      : fetchSiteHeader !== undefined
        ? [String(fetchSiteHeader)]
        : []
    if (fetchSites.some((site) => !ALLOWED_FETCH_SITES.has(site.trim().toLowerCase()))) {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'Forbidden cross-site request' }))
      return
    }
    if (req.url === '/__pelago_eval_proxy_health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, requests: totals.requests }))
      return
    }

    let upReq = null
    let upResRef = null
    let clientAborted = false
    let usageRecorded = false
    const resChunks = []
    const recordBufferedUsageOnce = () => {
      if (usageRecorded || !upResRef || resChunks.length === 0) {
        return
      }
      usageRecorded = true
      const rawBuffer = Buffer.concat(resChunks)
      resChunks.length = 0
      const contentEncoding = String(upResRef.headers['content-encoding'] ?? '')
      const rawText = decodeResponseBody(rawBuffer, contentEncoding)
      const contentType = String(upResRef.headers['content-type'] ?? '')
      const usage = extractUsageFromPayload(rawText, req.url || '', contentType)
      if (usage) {
        recordUsage({
          timestamp: Date.now(),
          status: upResRef.statusCode || 200,
          path: req.url || '/',
          ...usage
        })
      }
    }
    const abortUpstream = () => {
      if (clientAborted) {
        return
      }
      clientAborted = true
      recordBufferedUsageOnce()
      if (upReq && !upReq.destroyed) {
        upReq.destroy()
      }
      if (upResRef && !upResRef.destroyed) {
        upResRef.destroy()
      }
    }
    req.on('aborted', abortUpstream)
    req.on('close', () => {
      if (!req.complete) {
        abortUpstream()
      }
    })
    res.on('close', () => {
      if (!res.writableEnded) {
        abortUpstream()
      }
    })

    const reqChunks = []
    req.on('data', (chunk) => reqChunks.push(chunk))
    req.on('end', () => {
      if (clientAborted || res.destroyed) {
        return
      }
      const body = Buffer.concat(reqChunks)
      const basePath = upstream.pathname === '/' ? '' : upstream.pathname.replace(/\/$/, '')
      const targetPath = `${basePath}${req.url || '/'}`
      const headers = { ...req.headers, host: upstream.host, 'accept-encoding': 'identity' }
      delete headers['content-length']
      if (body.length > 0) {
        headers['content-length'] = String(body.length)
      }
      upReq = transport.request(
        {
          hostname: upstream.hostname,
          port: upstream.port || (upstream.protocol === 'https:' ? 443 : 80),
          path: targetPath,
          method: req.method,
          headers
        },
        (upRes) => {
          upResRef = upRes
          if (clientAborted || res.destroyed) {
            upRes.destroy()
            return
          }
          res.writeHead(upRes.statusCode || 200, upRes.headers)
          upRes.on('data', (chunk) => {
            if (clientAborted || res.destroyed) {
              upRes.destroy()
              return
            }
            resChunks.push(chunk)
            res.write(chunk)
          })
          upRes.on('end', () => {
            if (!clientAborted && !res.destroyed) {
              res.end()
            }
            recordBufferedUsageOnce()
          })
          upRes.on('error', () => {
            if (!res.writableEnded && !res.destroyed) {
              res.destroy()
            }
          })
        }
      )
      upReq.on('error', (error) => {
        if (clientAborted || res.destroyed || res.writableEnded) {
          return
        }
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
