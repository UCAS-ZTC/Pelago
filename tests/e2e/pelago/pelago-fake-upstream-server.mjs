#!/usr/bin/env node
// Deterministic zero-cost Fake Upstream HTTP server for Pelago E2E & CI smoke suites.
import { createHash } from 'node:crypto'
import http from 'node:http'

const MAX_BODY_BYTES = 2 * 1024 * 1024
const NON_REASONING_MODELS = new Set([
  'gpt-4o',
  'gpt-4.1',
  'deepseek-chat',
  'gemini-2.0-flash',
  'fake-chat'
])

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    req.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw.trim()) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(raw))
      } catch {
        resolve({ raw })
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body)
  })
  res.end(body)
}

function extractLastUserMessage(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : []
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]
    if (msg?.role !== 'user') {
      continue
    }
    if (typeof msg.content === 'string') {
      return msg.content
    }
    if (Array.isArray(msg.content)) {
      return msg.content
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join(' ')
    }
  }
  return ''
}

function writeOpenAiSse(res, model, replyText, abortMidStream) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive'
  })
  const id = `chatcmpl-fake-${Date.now()}`
  const created = Math.floor(Date.now() / 1000)
  const mid = Math.max(1, Math.floor(replyText.length / 2))
  const chunks = [replyText.slice(0, mid), replyText.slice(mid)]
  const firstFrame = {
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [{ index: 0, delta: { role: 'assistant', content: chunks[0] }, finish_reason: null }]
  }
  res.write(`data: ${JSON.stringify(firstFrame)}\n\n`)
  if (abortMidStream) {
    setTimeout(() => res.destroy(), 30)
    return
  }
  const secondFrame = {
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [{ index: 0, delta: { content: chunks[1] }, finish_reason: 'stop' }],
    usage: {
      prompt_tokens: 120,
      completion_tokens: 45,
      total_tokens: 165,
      prompt_tokens_details: { cached_tokens: 30 }
    }
  }
  res.write(`data: ${JSON.stringify(secondFrame)}\n\n`)
  res.write('data: [DONE]\n\n')
  res.end()
}

export function createPelagoFakeUpstreamServer() {
  const state = {
    mode: 'ok',
    rejectEffortOnNonReasoning: true,
    replyPrefix: '[Pelago-Fake-LLM]',
    requests: []
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, mode: state.mode, requestCount: state.requests.length })
      return
    }
    if (req.method === 'GET' && url.pathname === '/__requests') {
      sendJson(res, 200, { requests: state.requests })
      return
    }
    if (req.method === 'POST' && url.pathname === '/__reset') {
      state.mode = 'ok'
      state.rejectEffortOnNonReasoning = true
      state.replyPrefix = '[Pelago-Fake-LLM]'
      state.requests.length = 0
      sendJson(res, 200, { ok: true })
      return
    }
    if (req.method === 'POST' && url.pathname === '/__control') {
      const body = await readJsonBody(req)
      if (typeof body.mode === 'string') {
        state.mode = body.mode
      }
      if (typeof body.rejectEffortOnNonReasoning === 'boolean') {
        state.rejectEffortOnNonReasoning = body.rejectEffortOnNonReasoning
      }
      if (typeof body.replyPrefix === 'string') {
        state.replyPrefix = body.replyPrefix
      }
      sendJson(res, 200, { ok: true, state: { ...state, requestCount: state.requests.length } })
      return
    }

    const body = await readJsonBody(req)
    state.requests.push({
      ts: Date.now(),
      method: req.method,
      path: url.pathname,
      authHeaderPresent: Boolean(req.headers.authorization || req.headers['x-api-key']),
      // Tells whether the saved key arrived, without keeping it.
      authHeaderHash: createHash('sha256').update(req.headers.authorization ?? '').digest('hex'),
      model: typeof body.model === 'string' ? body.model : null,
      hasReasoningEffort: body.reasoning_effort !== undefined || body.reasoning !== undefined,
      hasThinking: body.thinking !== undefined,
      messageCount: Array.isArray(body.messages) ? body.messages.length : 0
    })

    if (url.pathname === '/v1/models') {
      sendJson(res, 200, {
        object: 'list',
        data: [
          { id: 'fake-chat', object: 'model' },
          { id: 'gpt-4o', object: 'model' },
          { id: 'deepseek-reasoner', object: 'model' }
        ]
      })
      return
    }

    if (url.pathname === '/v1/chat/completions') {
      const model = typeof body.model === 'string' ? body.model : 'fake-chat'
      if (state.mode === 'rate_limit_once') {
        state.mode = 'ok'
        sendJson(res, 429, {
          error: { message: 'Rate limit exceeded', type: 'rate_limit_error' }
        })
        return
      }
      if (state.mode === 'auth_fail_once') {
        state.mode = 'ok'
        sendJson(res, 401, {
          error: { message: 'Invalid API key on first slot', type: 'auth_error' }
        })
        return
      }
      if (
        state.rejectEffortOnNonReasoning &&
        NON_REASONING_MODELS.has(model) &&
        body.reasoning_effort !== undefined
      ) {
        sendJson(res, 400, {
          error: {
            message: `Model "${model}" does not support parameter reasoning_effort`,
            type: 'invalid_request_error'
          }
        })
        return
      }

      const lastUser = extractLastUserMessage(body).slice(0, 120)
      const reply = `${state.replyPrefix} model=${model} received: ${lastUser || 'empty'}`
      if (body.stream === true) {
        writeOpenAiSse(res, model, reply, state.mode === 'abort_mid_stream')
        if (state.mode === 'abort_mid_stream') {
          state.mode = 'ok'
        }
        return
      }
      sendJson(res, 200, {
        id: `chatcmpl-fake-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 120,
          completion_tokens: 45,
          total_tokens: 165,
          prompt_tokens_details: { cached_tokens: 30 }
        }
      })
      return
    }

    if (url.pathname === '/v1/images/generations') {
      const tinyPng =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
      sendJson(res, 200, { created: Math.floor(Date.now() / 1000), data: [{ b64_json: tinyPng }] })
      return
    }

    if (url.pathname === '/v1/audio/transcriptions') {
      sendJson(res, 200, { text: 'Simulated audio transcription result.' })
      return
    }

    sendJson(res, 404, { error: { message: `Unhandled fake endpoint: ${url.pathname}` } })
  })

  return { server, state }
}
