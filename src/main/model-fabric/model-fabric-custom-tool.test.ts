import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { formatCustomToolDescription, unwrapCustomToolInput } from './model-fabric-custom-tool'
import { ModelFabricLoopbackGateway } from './model-fabric-loopback-gateway'
import { createModelFabricProviderStore } from './model-fabric-provider-store'

const LARK_GRAMMAR = [
  'start: begin_patch hunk+ end_patch',
  'begin_patch: "*** Begin Patch" LF',
  'end_patch: "*** End Patch" LF?',
  'hunk: add_hunk | delete_hunk | update_hunk'
].join('\r\n')

const CODEX_APPLY_PATCH_TOOL = {
  type: 'custom',
  name: 'apply_patch',
  description:
    'The `apply_patch` tool can be used to edit files. This is a FREEFORM tool, so do not wrap the patch in JSON.',
  format: {
    type: 'grammar',
    syntax: 'lark',
    definition: LARK_GRAMMAR
  }
}

const RICH_PATCH = [
  '*** Begin Patch',
  '*** Add File: sub dir\\中文 文件.txt',
  '+第一行 hello',
  '+第二行 with spaces & C:\\temp\\path',
  '*** Update File: notes\\doc 1.md',
  '@@',
  ' 保留上下文',
  '-旧内容',
  '+新内容',
  '*** End Patch'
].join('\r\n')

const MARKDOWN_CONTENT_PATCH = [
  '*** Begin Patch',
  '*** Add File: README.md',
  '+```ts',
  '+const cfg = {"input": "keep me"}',
  '+```',
  '*** End Patch'
].join('\n')

function parseSseFrames(raw: string): { event: string; data: string }[] {
  const frames: { event: string; data: string }[] = []
  for (const chunk of raw.split(/\r?\n\r?\n/)) {
    if (!chunk.trim()) {
      continue
    }
    let event = 'message'
    const dataLines: string[] = []
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart())
      }
    }
    if (dataLines.length > 0) {
      frames.push({ event, data: dataLines.join('\n') })
    }
  }
  return frames
}

async function startMockUpstream(
  handler: (req: IncomingMessage, body: string, res: ServerResponse) => void
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => handler(req, Buffer.concat(chunks).toString('utf8'), res))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind mock upstream')
  }
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

describe('custom tool description and shell stripping helpers', () => {
  it('includes grammar definition and replaces conflicting no-JSON wording for function protocols', () => {
    const desc = formatCustomToolDescription({
      name: 'apply_patch',
      kind: 'custom',
      description: CODEX_APPLY_PATCH_TOOL.description,
      inputSchema: { type: 'object', properties: { input: { type: 'string' } }, required: ['input'] },
      customFormat: CODEX_APPLY_PATCH_TOOL.format
    })
    expect(desc).toContain('*** Begin Patch')
    expect(desc).toContain('lark grammar')
    expect(desc).toContain('`input`')
    expect(desc).not.toContain('do not wrap the patch in JSON')
  })

  it('preserves multiline, Chinese, CRLF, backslashes, spaces, and strips outer JSON or markdown fences', () => {
    expect(unwrapCustomToolInput(JSON.stringify({ input: RICH_PATCH }), 'apply_patch')).toBe(
      RICH_PATCH
    )
    expect(
      unwrapCustomToolInput(
        JSON.stringify({ input: `\`\`\`patch\r\n${RICH_PATCH}\r\n\`\`\`` }),
        'apply_patch'
      )
    ).toBe(RICH_PATCH)
    expect(
      unwrapCustomToolInput(
        JSON.stringify({ input: JSON.stringify({ patch: RICH_PATCH }) }),
        'apply_patch'
      )
    ).toBe(RICH_PATCH)
    expect(
      unwrapCustomToolInput(
        `\`\`\`json\n${JSON.stringify({ input: RICH_PATCH })}\n\`\`\``,
        'apply_patch'
      )
    ).toBe(RICH_PATCH)
    expect(
      unwrapCustomToolInput(JSON.stringify({ input: MARKDOWN_CONTENT_PATCH }), 'apply_patch')
    ).toBe(MARKDOWN_CONTENT_PATCH)
    expect(unwrapCustomToolInput(MARKDOWN_CONTENT_PATCH, 'apply_patch')).toBe(
      MARKDOWN_CONTENT_PATCH
    )
  })
})

describe('full apply_patch custom tool round-trip across openai-chat, anthropic, and responses', () => {
  let dir: string
  let gateway: ModelFabricLoopbackGateway | null = null
  const closers: (() => Promise<void>)[] = []
  const fakeKey = ['sk', 'unit', 'patch', '0001'].join('-')

  beforeEach(() => {
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (text: string) => Buffer.from(text, 'utf8'),
      decryptString: (buf: Buffer) => buf.toString('utf8'),
      describeProtectionGap: () => null
    })
    dir = mkdtempSync(join(tmpdir(), 'pmf-apply-patch-'))
  })

  afterEach(async () => {
    gateway?.close()
    gateway = null
    while (closers.length > 0) {
      await closers.pop()!()
    }
    _resetSecretStoreForTests()
    rmSync(dir, { recursive: true, force: true })
  })

  it('round-trips apply_patch over openai-chat (streaming SSE) with grammar and fenced patch unwrapping', async () => {
    let seenReq: Record<string, unknown> | null = null
    const fenced = `\`\`\`patch\r\n${RICH_PATCH}\r\n\`\`\``
    const serializedArgs = JSON.stringify({ input: fenced })
    const splitAt = Math.floor(serializedArgs.length / 2)

    const upstream = await startMockUpstream((_req, body, res) => {
      seenReq = JSON.parse(body)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunks = [
        {
          id: 'chatcmpl_p1',
          model: 'ds-chat',
          choices: [
            {
              index: 0,
              delta: {
                role: 'assistant',
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_chat_patch',
                    type: 'function',
                    function: { name: 'apply_patch', arguments: serializedArgs.slice(0, splitAt) }
                  }
                ]
              }
            }
          ]
        },
        {
          id: 'chatcmpl_p1',
          model: 'ds-chat',
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [{ index: 0, function: { arguments: serializedArgs.slice(splitAt) } }]
              },
              finish_reason: 'tool_calls'
            }
          ],
          usage: { prompt_tokens: 20, completion_tokens: 10 }
        }
      ]
      for (const c of chunks) {
        res.write(`data: ${JSON.stringify(c)}\n\n`)
      }
      res.write('data: [DONE]\n\n')
      res.end()
    })
    closers.push(upstream.close)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'chat-up',
      label: 'Chat Up',
      presetId: 'custom',
      protocol: 'openai-chat',
      baseUrl: `${upstream.url}/v1`,
      authHeaderMode: 'bearer',
      enabled: true
    })
    await store.addProviderKey('chat-up', { label: 'k', secret: fakeKey })
    gateway = new ModelFabricLoopbackGateway(store)
    const grant = await gateway.grantSession({
      sessionId: 's-chat',
      agent: 'codex',
      providerId: 'chat-up',
      modelId: 'ds-chat'
    })

    const res = await fetch(`${grant.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${grant.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'ds-chat',
        store: false,
        stream: true,
        input: [{ role: 'user', content: 'apply patch' }],
        tools: [CODEX_APPLY_PATCH_TOOL]
      })
    })
    expect(res.status).toBe(200)
    const sentTools = (seenReq as { tools?: { function?: { name: string; description?: string } }[] } | null)?.tools
    expect(sentTools?.[0]?.function?.name).toBe('apply_patch')
    expect(sentTools?.[0]?.function?.description).toContain('*** Begin Patch')

    const frames = parseSseFrames(await res.text())
    const doneInput = frames.find((f) => f.event === 'response.custom_tool_call_input.done')
    expect(JSON.parse(doneInput!.data).input).toBe(RICH_PATCH)
    const completed = JSON.parse(frames.find((f) => f.event === 'response.completed')!.data)
    expect(completed.response.output[0]).toMatchObject({
      type: 'custom_tool_call',
      call_id: 'call_chat_patch',
      name: 'apply_patch',
      input: RICH_PATCH
    })
  })

  it('round-trips apply_patch over anthropic-messages (streaming SSE) with grammar and nested JSON unwrapping', async () => {
    let seenReq: Record<string, unknown> | null = null
    const nested = JSON.stringify({ input: JSON.stringify({ patch: RICH_PATCH }) })

    const upstream = await startMockUpstream((_req, body, res) => {
      seenReq = JSON.parse(body)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(
        `event: message_start\ndata: ${JSON.stringify({
          type: 'message_start',
          message: { id: 'msg_p1', model: 'claude-sonnet', usage: { input_tokens: 30 } }
        })}\n\n`
      )
      res.write(
        `event: content_block_start\ndata: ${JSON.stringify({
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'toolu_p1', name: 'apply_patch', input: {} }
        })}\n\n`
      )
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: nested }
        })}\n\n`
      )
      res.write(
        `event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}\n\n`
      )
      res.write(
        `event: message_delta\ndata: ${JSON.stringify({
          type: 'message_delta',
          delta: { stop_reason: 'tool_use' },
          usage: { output_tokens: 15 }
        })}\n\n`
      )
      res.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`)
      res.end()
    })
    closers.push(upstream.close)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'anth-up',
      label: 'Anthropic Up',
      presetId: 'anthropic',
      protocol: 'anthropic-messages',
      baseUrl: upstream.url,
      authHeaderMode: 'x-api-key',
      enabled: true
    })
    await store.addProviderKey('anth-up', { label: 'k', secret: fakeKey })
    gateway = new ModelFabricLoopbackGateway(store)
    const grant = await gateway.grantSession({
      sessionId: 's-anth',
      agent: 'codex',
      providerId: 'anth-up',
      modelId: 'claude-sonnet'
    })

    const res = await fetch(`${grant.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${grant.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet',
        store: false,
        stream: true,
        input: [{ role: 'user', content: 'apply patch' }],
        tools: [CODEX_APPLY_PATCH_TOOL]
      })
    })
    expect(res.status).toBe(200)
    const sentTools = (seenReq as { tools?: { name: string; description?: string }[] } | null)?.tools
    expect(sentTools?.[0]?.name).toBe('apply_patch')
    expect(sentTools?.[0]?.description).toContain('*** Begin Patch')

    const frames = parseSseFrames(await res.text())
    const doneInput = frames.find((f) => f.event === 'response.custom_tool_call_input.done')
    expect(JSON.parse(doneInput!.data).input).toBe(RICH_PATCH)
    const completed = JSON.parse(frames.find((f) => f.event === 'response.completed')!.data)
    expect(completed.response.output[0]).toMatchObject({
      type: 'custom_tool_call',
      call_id: 'toolu_p1',
      name: 'apply_patch',
      input: RICH_PATCH
    })
  })

  it('round-trips apply_patch over openai-responses (SSE and JSON) keeping grammar and stripping outer fences/JSON', async () => {
    const seenReqs: Record<string, unknown>[] = []
    const wrapped = `\`\`\`diff\r\n${RICH_PATCH}\r\n\`\`\``
    const upstream = await startMockUpstream((_req, body, res) => {
      const parsed = JSON.parse(body) as Record<string, unknown>
      seenReqs.push(parsed)
      if (parsed.stream === true) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const send = (ev: Record<string, unknown>) =>
          res.write(`event: ${String(ev.type)}\ndata: ${JSON.stringify(ev)}\n\n`)
        send({ type: 'response.created', response: { id: 'resp_1', status: 'in_progress' } })
        send({
          type: 'response.output_item.added',
          output_index: 0,
          item: {
            id: 'ctc_1',
            type: 'custom_tool_call',
            status: 'in_progress',
            call_id: 'call_resp_sse',
            name: 'apply_patch',
            input: ''
          }
        })
        send({
          type: 'response.custom_tool_call_input.delta',
          item_id: 'ctc_1',
          output_index: 0,
          delta: wrapped
        })
        send({
          type: 'response.custom_tool_call_input.done',
          item_id: 'ctc_1',
          output_index: 0,
          input: wrapped
        })
        send({
          type: 'response.output_item.done',
          output_index: 0,
          item: {
            id: 'ctc_1',
            type: 'custom_tool_call',
            status: 'completed',
            call_id: 'call_resp_sse',
            name: 'apply_patch',
            input: wrapped
          }
        })
        send({
          type: 'response.completed',
          response: {
            id: 'resp_1',
            status: 'completed',
            output: [
              {
                id: 'ctc_1',
                type: 'custom_tool_call',
                status: 'completed',
                call_id: 'call_resp_sse',
                name: 'apply_patch',
                input: wrapped
              }
            ],
            usage: { input_tokens: 10, output_tokens: 8 }
          }
        })
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          id: 'resp_2',
          object: 'response',
          status: 'completed',
          model: 'resp-model',
          output: [
            {
              id: 'ctc_2',
              type: 'custom_tool_call',
              status: 'completed',
              call_id: 'call_resp_json',
              name: 'apply_patch',
              input: JSON.stringify({ input: RICH_PATCH })
            }
          ],
          usage: { input_tokens: 10, output_tokens: 8 }
        })
      )
    })
    closers.push(upstream.close)

    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'resp-up',
      label: 'Resp Up',
      presetId: 'custom',
      protocol: 'openai-responses',
      baseUrl: `${upstream.url}/v1`,
      authHeaderMode: 'bearer',
      enabled: true
    })
    await store.addProviderKey('resp-up', { label: 'k', secret: fakeKey })
    gateway = new ModelFabricLoopbackGateway(store)
    const grant = await gateway.grantSession({
      sessionId: 's-resp',
      agent: 'codex',
      providerId: 'resp-up',
      modelId: 'resp-model'
    })

    const sseRes = await fetch(`${grant.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${grant.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'resp-model',
        store: false,
        stream: true,
        input: [{ role: 'user', content: 'apply patch' }],
        tools: [CODEX_APPLY_PATCH_TOOL]
      })
    })
    expect(sseRes.status).toBe(200)
    const sentTools = (seenReqs[0] as { tools?: { format?: { definition?: string } }[] }).tools
    expect(sentTools?.[0]?.format?.definition).toContain('*** Begin Patch')

    const frames = parseSseFrames(await sseRes.text())
    const doneItem = JSON.parse(frames.find((f) => f.event === 'response.output_item.done')!.data)
    expect(doneItem.item).toMatchObject({
      type: 'custom_tool_call',
      call_id: 'call_resp_sse',
      name: 'apply_patch',
      input: RICH_PATCH
    })
    const completed = JSON.parse(frames.find((f) => f.event === 'response.completed')!.data)
    expect(completed.response.output[0].input).toBe(RICH_PATCH)

    const jsonRes = await fetch(`${grant.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${grant.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'resp-model',
        store: false,
        stream: false,
        input: [{ role: 'user', content: 'apply patch' }],
        tools: [CODEX_APPLY_PATCH_TOOL]
      })
    })
    expect(jsonRes.status).toBe(200)
    const jsonPayload = (await jsonRes.json()) as { output: Record<string, unknown>[] }
    expect(jsonPayload.output[0]).toMatchObject({
      type: 'custom_tool_call',
      call_id: 'call_resp_json',
      name: 'apply_patch',
      input: RICH_PATCH
    })
  })
})
