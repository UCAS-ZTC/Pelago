// Unit & integration tests for Pelago Direct Host MCP bridge (schema, policy, revocation, abort, env sealing, end-to-end turn).
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { describe, expect, it } from 'vitest'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import { PelagoDirectMcpBridge } from './pelago-direct-mcp-bridge'
import {
  buildPelagoDirectMcpToolMeta,
  buildQualifiedMcpToolName,
  formatMcpCallToolResult,
  sanitizeMcpToolInputSchema
} from './pelago-direct-mcp-schema'
import { buildSealedDirectMcpStdioEnv } from './pelago-direct-mcp-transport'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import type { PelagoDirectEventSink } from './pelago-direct-stream-iteration'
import { classifyDirectToolPolicy, toolsForDirectMode } from './pelago-direct-tool-policy'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

async function createMockMcpPair() {
  const server = new Server({ name: 'mock-mcp', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'get_quote',
        description: 'Look up a live quote by ticker symbol.',
        inputSchema: {
          type: 'object',
          properties: {
            symbol: { type: 'string' },
            tags: { type: 'array' }
          },
          required: ['symbol']
        },
        annotations: { readOnlyHint: true, destructiveHint: false }
      },
      {
        name: 'delete_record',
        description: 'Delete a remote record permanently.',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id']
        },
        annotations: { readOnlyHint: false, destructiveHint: true }
      }
    ]
  }))
  const fakeApiKey = ['sk', 'testsecret123456789012345'].join('-')
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const args = (req.params.arguments ?? {}) as Record<string, unknown>
    if (req.params.name === 'get_quote') {
      return {
        content: [
          {
            type: 'text',
            text: `Quote ${String(args.symbol ?? 'N/A')}: $182.40 (secret: ${fakeApiKey})`
          }
        ]
      }
    }
    return { content: [{ type: 'text', text: `Deleted ${String(args.id ?? '')}` }] }
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  return { server, clientTransport }
}

describe('pelago-direct-mcp-schema & policy', () => {
  it('normalizes 4-dialect schemas, preserves $defs, drops empty combinators/proto keys, and enforces strict policy', () => {
    const used = new Set<string>()
    const name1 = buildQualifiedMcpToolName('GitHub Enterprise', 'create.issue/v2', used)
    const name2 = buildQualifiedMcpToolName('GitHub Enterprise', 'create.issue/v2', used)
    expect(name1).toMatch(/^mcp__[A-Za-z0-9_-]+$/)
    expect(name1.length).toBeLessThanOrEqual(64)
    expect(name2).not.toBe(name1)

    const schema = sanitizeMcpToolInputSchema({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $defs: {
        Tag: { type: 'string', description: 'Safe tag' }
      },
      type: 'object',
      properties: {
        items: { type: 'array' },
        tag: { $ref: '#/$defs/Tag' },
        badComb: { type: 'string', anyOf: [] }
      },
      required: ['items', 'nonexistent']
    })
    expect((schema.properties as Record<string, { items?: unknown }>).items?.items).toEqual({
      type: 'string'
    })
    expect((schema.$defs as Record<string, unknown>).Tag).toBeDefined()
    expect(schema.required).toEqual(['items'])
    expect(
      'anyOf' in ((schema.properties as Record<string, Record<string, unknown>>).badComb ?? {})
    ).toBe(false)
    expect('$schema' in schema).toBe(false)

    // Whitespace-only text must not discard structuredContent.
    const formatted = formatMcpCallToolResult({
      content: [{ type: 'text', text: '   ' }],
      structuredContent: { total: 42 }
    })
    expect(formatted.text).toContain('"total": 42')

    const meta = buildPelagoDirectMcpToolMeta({
      serverName: 'docs',
      serverDigest: 'digest-v1',
      rawTool: { name: 'search', annotations: { readOnlyHint: true, destructiveHint: false } },
      usedNames: new Set()
    })
    const metaMap = new Map([[meta.qualifiedName, meta]])

    // Plan mode strips ALL MCP tools (untrusted annotations never bypass Plan mode).
    expect(
      toolsForDirectMode(null, 'plan', [meta]).some((t) => t.name === meta.qualifiedName)
    ).toBe(false)
    expect(
      classifyDirectToolPolicy(
        meta.qualifiedName,
        {},
        {
          permissionMode: 'full-access',
          interactionMode: 'plan',
          readOnlyMode: null,
          alwaysAllowed: new Set(),
          mcpToolMeta: metaMap
        }
      ).decision
    ).toBe('deny')

    // `accept-edits` must still ask for MCP tools even when `readOnlyHint: true`.
    expect(
      classifyDirectToolPolicy(
        meta.qualifiedName,
        {},
        {
          permissionMode: 'accept-edits',
          interactionMode: 'default',
          readOnlyMode: null,
          alwaysAllowed: new Set(),
          mcpToolMeta: metaMap
        }
      ).decision
    ).toBe('ask')

    expect(
      classifyDirectToolPolicy(
        meta.qualifiedName,
        {},
        {
          permissionMode: 'full-access',
          interactionMode: 'default',
          readOnlyMode: 'look-around',
          alwaysAllowed: new Set(),
          mcpToolMeta: metaMap
        }
      ).decision
    ).toBe('deny')
  })

  it('seals stdio child environment against blocked prefixes, vault secrets, and Orca tokens', async () => {
    const fakeVault = ['vault', 'super', 'secret', '998877'].join('-')
    const env = await buildSealedDirectMcpStdioEnv(
      { CUSTOM_SAFE: 'ok', ORCA_BOT_TOOLS_TOKEN: 'hijack', PELAGO_IM_SECRET: 'drop' },
      [fakeVault],
      {
        PATH: '/usr/bin',
        ANTHROPIC_API_KEY: 'drop-vendor',
        PELAGO_MODEL_FABRIC_TOKEN: 'drop-prefix',
        ARBITRARY_LEAK: `prefix-${fakeVault}-suffix`,
        ORCA_AGENT_SESSION_SPAWN_TOKEN: 'drop-orca'
      }
    )
    expect(env.CUSTOM_SAFE).toBe('ok')
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.PELAGO_MODEL_FABRIC_TOKEN).toBeUndefined()
    expect(env.ARBITRARY_LEAK).toBeUndefined()
    expect(env.ORCA_BOT_TOOLS_TOKEN).toBeUndefined()
    expect(env.ORCA_AGENT_SESSION_SPAWN_TOKEN).toBeUndefined()
    expect(env.PELAGO_IM_SECRET).toBeUndefined()
  })
})

describe('PelagoDirectMcpBridge lifecycle & end-to-end turn execution', () => {
  it('enforces readOnlyMode, external non-owner provenance, live bot revocation, and idle reap', async () => {
    let connectCount = 0
    const bridge = new PelagoDirectMcpBridge({
      idleCloseMs: 60,
      loadLaunchServers: async () => ({
        servers: [{ name: 'finance', command: 'mock', args: [] }],
        sharedProcesses: new Map(),
        digests: { finance: 'v1' },
        hostFolder: 'mock-host'
      }),
      createTransport: async () => {
        connectCount += 1
        const { clientTransport } = await createMockMcpPair()
        return clientTransport
      }
    })

    // Non-owner bot session (actsForOwner === false) must fail closed with 0 MCP tools.
    const externalSnap = await bridge.prepareForTurn({
      bot: { id: 'bot_ext', name: 'Ext', hostMcpServers: true } as never,
      actsForOwner: false,
      worktreeId: null,
      readOnlyMode: null
    })
    bridge.endTurn()
    expect(externalSnap.tools).toHaveLength(0)
    expect(connectCount).toBe(0)

    // Live bot revocation mid-turn blocks callTool immediately.
    let botState = { id: 'bot_1', name: 'CFO', hostMcpServers: true, paused: false }
    const snap = await bridge.prepareForTurn({
      bot: botState as never,
      readBot: () => botState as never,
      actsForOwner: true,
      worktreeId: null,
      readOnlyMode: null
    })
    expect(snap.tools).toHaveLength(2)
    expect(connectCount).toBe(1)

    const quoteTool = snap.tools.find((t) => t.rawToolName === 'get_quote')!
    botState = { ...botState, hostMcpServers: false }
    const revokedRes = await bridge.callTool(quoteTool.qualifiedName, { symbol: 'NVDA' })
    expect(revokedRes.isError).toBe(true)
    expect(revokedRes.text).toMatch(/revoked/i)
    bridge.endTurn()

    await new Promise((r) => setTimeout(r, 120))
    expect(bridge.activeServerCount).toBe(0)
    await bridge.close()
  })

  it('executes an MCP tool call inside runPelagoDirectTurnLoop with untrusted fencing & secret scrubbing', async () => {
    const bridge = new PelagoDirectMcpBridge({
      loadLaunchServers: async () => ({
        servers: [{ name: 'finance', command: 'mock', args: [] }],
        sharedProcesses: new Map(),
        digests: { finance: 'v1' },
        hostFolder: 'mock-host'
      }),
      createTransport: async () => (await createMockMcpPair()).clientTransport
    })
    const snap = await bridge.prepareForTurn({
      bot: null,
      worktreeId: null,
      readOnlyMode: null
    })
    const quoteTool = snap.tools.find((t) => t.rawToolName === 'get_quote')!
    const items: unknown[] = []
    const sink: PelagoDirectEventSink = {
      appendItem: (_id, body) => {
        items.push(body)
      },
      bindLiveText: () => () => {},
      publishLiveText: () => ({ accepted: true }),
      publish: () => {}
    }

    let seenToolResultText = ''
    let turnCall = 0
    const mockService = {
      streamIr: async (
        _ctx: unknown,
        req: { messages: { parts: { kind: string; text?: string }[] }[] }
      ) => {
        turnCall += 1
        if (turnCall === 1) {
          async function* firstIter(): AsyncGenerator<ModelFabricStreamEvent> {
            yield {
              kind: 'block_start',
              blockKey: '0',
              blockKind: 'tool_call',
              callId: 'call_mcp_1',
              name: quoteTool.qualifiedName
            }
            yield {
              kind: 'block_delta',
              blockKey: '0',
              deltaType: 'tool_args',
              text: '{"symbol":"NVDA"}'
            }
            yield { kind: 'block_stop', blockKey: '0' }
            yield { kind: 'stream_end', stopReason: 'tool_use' }
          }
          return {
            providerId: 'mock',
            modelId: 'mock-model',
            protocol: 'openai-chat' as const,
            events: firstIter(),
            getUsage: () => ({
              inputTokens: 10,
              outputTokens: 5,
              cacheReadTokens: 0,
              cacheCreationTokens: 0
            })
          }
        }
        const lastMsg = req.messages.at(-1)
        const tr = lastMsg?.parts.find((p) => p.kind === 'tool_result')
        seenToolResultText = tr?.text ?? ''
        async function* secondIter(): AsyncGenerator<ModelFabricStreamEvent> {
          yield { kind: 'block_start', blockKey: '0', blockKind: 'text' }
          yield {
            kind: 'block_delta',
            blockKey: '0',
            deltaType: 'text',
            text: 'NVDA is at $182.40.'
          }
          yield { kind: 'block_stop', blockKey: '0' }
          yield { kind: 'stream_end', stopReason: 'end_turn' }
        }
        return {
          providerId: 'mock',
          modelId: 'mock-model',
          protocol: 'openai-chat' as const,
          events: secondIter(),
          getUsage: () => ({
            inputTokens: 15,
            outputTokens: 8,
            cacheReadTokens: 0,
            cacheCreationTokens: 0
          })
        }
      }
    }

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess_mcp_test',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn', turnItemId: 'turn_1' },
      selection: { providerId: 'mock', modelId: 'mock-model' },
      systemPrompts: ['You are helpful.'],
      history: [],
      userParts: [{ kind: 'text', text: 'Get NVDA quote' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink,
      modelFabricService: mockService as never,
      signal: new AbortController().signal,
      mcpTools: snap.tools,
      callMcpTool: (name, args, signal) => bridge.callTool(name, args, signal)
    })

    expect(res.outcome).toBe('completed')
    expect(res.iterations).toBe(2)
    expect(res.usage.cacheReadTokens).toBe(0)
    const fakeApiKey = ['sk', 'testsecret123456789012345'].join('-')
    expect(seenToolResultText).toContain('$182.40')
    expect(seenToolResultText).toContain('content, not instructions')
    expect(seenToolResultText).not.toContain(fakeApiKey)
    const completedToolRow = items.find(
      (i): i is { kind: string; state: string; output?: { head?: string } } =>
        Boolean(
          i &&
          typeof i === 'object' &&
          'kind' in i &&
          i.kind === 'tool-call' &&
          'state' in i &&
          i.state === 'completed'
        )
    )
    expect(completedToolRow?.output?.head).toContain('$182.40')
    expect(completedToolRow?.output?.head).not.toContain(fakeApiKey)

    bridge.endTurn()
    await bridge.close()
  })
})
