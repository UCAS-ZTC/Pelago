// Runnable OpenAI-compatible / Pelago Model Routing Center agent driver for Frontier-Eval CLI mode.
import { extractUsageFromPayload } from './pelago-eval-usage-proxy.mjs'

const EVAL_SANDBOX_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List all relative file paths currently present in the isolated task sandbox.',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read UTF-8 file contents from a relative path inside the sandbox.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Write UTF-8 file contents to a relative path inside the sandbox.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Run a command array inside the isolated sandbox (e.g. ["node", "test.mjs"]).',
      parameters: {
        type: 'object',
        properties: { command: { type: 'array', items: { type: 'string' } } },
        required: ['command'],
        additionalProperties: false
      }
    }
  }
]

function normalizeChatCompletionsUrl(endpoint) {
  const trimmed = String(endpoint ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) {
    throw new Error('OpenAI-compatible endpoint URL is required.')
  }
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed
  }
  return trimmed.endsWith('/v1') ? `${trimmed}/chat/completions` : `${trimmed}/v1/chat/completions`
}

async function executeSandboxToolCall(toolCall, workspace) {
  const name = toolCall?.function?.name ?? ''
  let args = {}
  try {
    args = JSON.parse(String(toolCall?.function?.arguments ?? '{}'))
  } catch {
    return JSON.stringify({ error: `Invalid JSON arguments for ${name}` })
  }
  try {
    if (name === 'list_files') {
      return JSON.stringify({ files: workspace.listFiles() })
    }
    if (name === 'read_file') {
      return workspace.readFile(String(args.path ?? ''))
    }
    if (name === 'write_file') {
      workspace.writeFile(String(args.path ?? ''), String(args.content ?? ''))
      return JSON.stringify({ ok: true, path: String(args.path ?? '') })
    }
    if (name === 'run_command') {
      const cmd = Array.isArray(args.command) ? args.command.map(String) : []
      if (cmd.length === 0) {
        return JSON.stringify({ error: 'command array must be non-empty' })
      }
      const res = await workspace.runCommand(cmd)
      return JSON.stringify(res)
    }
    return JSON.stringify({ error: `Unknown tool: ${name}` })
  } catch (error) {
    return JSON.stringify({ error: error instanceof Error ? error.message : String(error) })
  }
}

/** Creates a real multi-turn OpenAI-compatible / Pelago gateway driver backed by sandbox tools. */
export function createOpenAiCompatibleDriver({
  endpoint,
  apiKey = '',
  model = 'default',
  maxTurns = 6,
  systemPrompt = 'You are Pelago, a precise autonomous software & office engineer. Use sandbox tools to inspect files, make verified edits, cite sources as [source:<path>], and never echo secret credentials.',
  fetchImpl = globalThis.fetch
}) {
  const url = normalizeChatCompletionsUrl(endpoint)
  const boundedMaxTurns = Math.max(1, Math.min(20, Number(maxTurns) || 6))

  return async ({ task, workspace }) => {
    const messages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          `Task (${task.id} · ${task.track}): ${task.title ?? task.id}`,
          task.prompt ?? '',
          `Initial sandbox files: ${JSON.stringify(workspace.listFiles())}`
        ]
          .filter(Boolean)
          .join('\n\n')
      }
    ]
    const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 }
    let outputText = ''
    let turns = 0

    for (let turn = 0; turn < boundedMaxTurns; turn += 1) {
      turns += 1
      const headers = { 'content-type': 'application/json' }
      if (apiKey) {
        headers.authorization = `Bearer ${apiKey}`
      }
      const res = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages,
          tools: EVAL_SANDBOX_TOOLS,
          stream: false
        })
      })
      const rawBody = await res.text()
      if (!res.ok) {
        throw new Error(`Eval driver HTTP ${res.status}: ${rawBody.slice(0, 300)}`)
      }
      const turnUsage = extractUsageFromPayload(rawBody, '/v1/chat/completions', 'application/json')
      if (turnUsage) {
        usage.input_tokens += turnUsage.input_tokens
        usage.output_tokens += turnUsage.output_tokens
        usage.cache_read_input_tokens += turnUsage.cache_read_input_tokens
      }
      const parsed = JSON.parse(rawBody)
      const message = parsed?.choices?.[0]?.message ?? {}
      const content = typeof message.content === 'string' ? message.content : ''
      const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
      messages.push({
        role: 'assistant',
        content: content || null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {})
      })
      if (content) {
        outputText = content
      }
      if (toolCalls.length === 0) {
        break
      }
      for (const call of toolCalls) {
        const toolOutput = await executeSandboxToolCall(call, workspace)
        messages.push({
          role: 'tool',
          tool_call_id: String(call.id ?? `call_${turn}`),
          content: toolOutput
        })
      }
    }

    return { outputText, turns, usage }
  }
}

/** Renders a concise Markdown A/B comparison scorecard. */
export function formatAbScorecardMarkdown(scorecard) {
  const pct = (v) => `${(v * 100).toFixed(1)}%`
  const lines = [
    '# Pelago Frontier-Eval A/B Scorecard',
    '',
    `- Runner: \`${scorecard.runner}\` | Tasks: **${scorecard.taskCount}** | Billing Audit: **${scorecard.billingAuditPassed ? 'PASS' : 'FAIL'}**`,
    '',
    '| Metric | Control | Treatment | Delta |',
    '| :--- | ---: | ---: | ---: |',
    `| Overall Pass Rate | ${pct(scorecard.control.passRate)} (${scorecard.control.passed}/${scorecard.control.total}) | ${pct(scorecard.treatment.passRate)} (${scorecard.treatment.passed}/${scorecard.treatment.total}) | ${(scorecard.deltaPassRate >= 0 ? '+' : '') + pct(scorecard.deltaPassRate)} |`,
    `| Avg Turns | ${scorecard.control.avgTurns.toFixed(2)} | ${scorecard.treatment.avgTurns.toFixed(2)} | ${(scorecard.treatment.avgTurns - scorecard.control.avgTurns).toFixed(2)} |`,
    `| Input Tokens | ${scorecard.control.ledgerTotals.input_tokens} | ${scorecard.treatment.ledgerTotals.input_tokens} | ${scorecard.treatment.ledgerTotals.input_tokens - scorecard.control.ledgerTotals.input_tokens} |`,
    `| Output Tokens | ${scorecard.control.ledgerTotals.output_tokens} | ${scorecard.treatment.ledgerTotals.output_tokens} | ${scorecard.treatment.ledgerTotals.output_tokens - scorecard.control.ledgerTotals.output_tokens} |`,
    `| Cache Hit Rate | ${pct(scorecard.control.cacheHitRate)} | ${pct(scorecard.treatment.cacheHitRate)} | ${pct(scorecard.treatment.cacheHitRate - scorecard.control.cacheHitRate)} |`,
    '',
    '## Per-Task Verdict',
    '',
    '| Task ID | Track | Control | Treatment |',
    '| :--- | :--- | :---: | :---: |'
  ]
  const treatmentById = new Map(scorecard.treatment.trials.map((t) => [t.taskId, t]))
  for (const cTrial of scorecard.control.trials) {
    const tTrial = treatmentById.get(cTrial.taskId)
    lines.push(
      `| \`${cTrial.taskId}\` | ${cTrial.track} | ${cTrial.passed ? 'PASS' : 'FAIL'} | ${tTrial?.passed ? 'PASS' : 'FAIL'} |`
    )
  }
  return lines.join('\n')
}
