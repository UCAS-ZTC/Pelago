// `pelago bot tools`: a bot's own tools (MCP servers) beside the ones it gets from its owner's agent.
import { createInterface } from 'node:readline'
import { BOTS_TOOLS_OWNED_SIGN_IN_RUNTIME_CAPABILITY } from '../../shared/bot-runtime-capabilities'
import type { BotOwnTool, BotToolBrought, BotToolProblem, BotTools } from '../../shared/bot-tools'
import { TOOL_COMES_NEXT_TURN, toolReachEnglish, toolReachInList, toolReachNextStep } from '../../shared/ztc-bots/pelago-tool-reach'
import {
  botToolSignInFailureWords,
  botToolSignInPastedQuery,
  type BotToolSignInAttemptView
} from '../../shared/bot-tool-sign-in'
import type { HostAccountSignInPhase } from '../../shared/agent-accounts/host-account-sign-in-types'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { type AuthInterruptSource, processInterrupts } from '../accounts/auth-interrupts'
import { callBots, findBot } from './bot'
import { ZTC_BOT_HOST_MCP_HANDLERS } from './ztc-bot-host-mcp'
import { assertHostCapability, driveHostSignInAs } from '../accounts/host-sign-in-driver'

const AGENT_NAMES: Readonly<Record<string, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  opencode2: 'OpenCode',
  pi: 'Pi',
  cursor: 'Cursor',
  grok: 'Grok',
  droid: 'Droid',
  copilot: 'GitHub Copilot',
  antigravity: 'Antigravity',
  gemini: 'Gemini'
}

async function target(context: Pick<HandlerContext, 'flags' | 'client'>) {
  const selector = getOptionalStringFlag(context.flags, 'bot')
  return {
    ...callerChat(),
    ...(selector ? { botId: (await findBot(context.client, selector)).id } : {})
  }
}

const problemText = (problem: BotToolProblem): string =>
  problem.kind === 'sign-in'
    ? 'needs sign-in: `pelago bot tools connect <name>`'
    : problem.kind === 'unconfirmed'
      ? 'native connection not confirmed'
      : `won't start${problem.detail ? `: ${problem.detail}` : ''}`

export function formatBotTools(
  tools: BotTools,
  problems: Readonly<Record<string, BotToolProblem>> = {}
): string {
  const hostActive = (tools.hostShared ?? []).filter((tool) => !tool.disabled)
  const hostMuted = (tools.hostShared ?? []).filter((tool) => tool.disabled)
  const own = tools.own.map((tool: BotOwnTool) => {
    const problem = problems[tool.name]
    const doing = problem ? problemText(problem) : toolReachInList(tool)
    return `${tool.name}  ${tool.detail}${doing ? `  (${doing})` : ''}`
  })
  const agent = AGENT_NAMES[tools.agent] ?? tools.agent
  const lines: string[] = []
  if (tools.hostMcpServers !== false && (hostActive.length > 0 || hostMuted.length > 0)) {
    lines.push('Shared from host (Automations -> Integrations -> Connected Tools):')
    for (const tool of hostActive) {
      lines.push(`  ${tool.name}  ${tool.detail}${tool.reach ? `  (${toolReachInList(tool)})` : ''}`)
    }
    if (hostMuted.length > 0) {
      lines.push(`  Muted on this bot: ${hostMuted.map((tool) => tool.name).join(', ')}`)
    }
  }
  if (own.length > 0) {
    if (lines.length > 0) {
      lines.push('Bot-specific tools:')
      lines.push(...own.map((line) => `  ${line}`))
    } else {
      lines.push(...own)
    }
  } else if (lines.length === 0) {
    lines.push('No tools of its own yet.')
  }
  if (tools.inherited.length > 0 || tools.agent === 'claude' || tools.agent === 'codex') {
    lines.push(
      `${tools.inherited.length} more from your ${agent}${
        tools.inherited.length > 0 ? `: ${tools.inherited.map((tool) => tool.name).join(', ')}` : ''
      }`
    )
  }
  return lines.join('\n')
}

/** A tool of the computer's list was tried again: it is there, or the owner was asked in the chat. */
const broughtText = ({ name, reach, told, isToldWhenReady }: BotToolBrought): string =>
  reach.state === 'works'
    ? `${name} works${isToldWhenReady ? `, but it became ready after this turn had begun, so its tools are not in this turn. ${TOOL_COMES_NEXT_TURN}` : '. Its tools are there with your next message at the latest.'}`
    : `${name}: ${toolReachEnglish(reach)}. ${toolReachNextStep(reach, { isOwnerTold: told, isToldWhenReady })}`

type HostSignIn = {
  flowId: string
  revision: number
  phase: HostAccountSignInPhase
  error?: string
  view: BotToolSignInAttemptView
}

/** The host's attempt in the driver's words; a failure is said as the host would. */
function hostSignIn(view: BotToolSignInAttemptView, host: string): HostSignIn {
  const phase: HostAccountSignInPhase =
    view.state === 'done'
      ? 'signedIn'
      : view.state === 'failed'
        ? view.code === 'cancelled'
          ? 'cancelled'
          : 'failed'
        : 'waiting'
  return {
    flowId: view.flowId,
    revision: view.revision,
    phase,
    ...(view.state === 'failed' ? { error: botToolSignInFailureWords(view.code, host) } : {}),
    view
  }
}

/** Sends the first pasted address that is this sign-in's; a refused one prints why and keeps listening. */
function relayPastedAddresses(
  ctx: HandlerContext,
  waiting: Extract<BotToolSignInAttemptView, { state: 'waiting' }>,
  input: NodeJS.ReadableStream
): () => void {
  if (!input.readable) {
    return () => {}
  }
  const lines = createInterface({ input, terminal: false })
  let sent = false
  lines.on('line', (line) => {
    if (sent || !line.trim()) {
      return
    }
    const query = botToolSignInPastedQuery(line, waiting)
    if (query === null) {
      process.stderr.write(
        'That address isn’t from this sign-in. Paste the address you landed on.\n'
      )
      return
    }
    sent = true
    process.stderr.write('Finishing sign-in…\n')
    void ctx.client
      .call('bots.tools.signIn.finish', { flowId: waiting.flowId, query })
      .catch((error: unknown) => {
        sent = false
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      })
  })
  return () => lines.close()
}

/**
 * Signs a paired server's bot in to an app Orca signs in to: the server runs it, this terminal shows
 * the page, and the address the browser lands on is pasted back here.
 */
export async function runRemoteBotToolSignIn(
  ctx: HandlerContext,
  target: { botId?: string },
  name: string,
  interrupts: AuthInterruptSource = processInterrupts,
  input: NodeJS.ReadableStream = process.stdin
): Promise<void> {
  const status = await ctx.client.call<{ machineName?: string }>('status.get')
  const host = status.result.machineName ?? 'the server'
  await assertHostCapability(
    ctx,
    BOTS_TOOLS_OWNED_SIGN_IN_RUNTIME_CAPABILITY,
    `Update Pelago on ${host} to sign in to apps.`
  )
  const started = await ctx.client.call<BotToolSignInAttemptView>('bots.tools.signIn.start', {
    ...target,
    name,
    mode: 'paste'
  })
  const done = await driveHostSignInAs(ctx, {
    flow: hostSignIn(started.result, host),
    read: (answer: BotToolSignInAttemptView) => hostSignIn(answer, host),
    methods: { wait: 'bots.tools.signIn.wait', cancel: 'bots.tools.signIn.cancel' },
    interrupts,
    onWaiting: async ({ view }) => {
      if (view.state !== 'waiting') {
        return
      }
      process.stderr.write(
        [
          `Open this page in a browser on any device and sign in to ${name}:`,
          '',
          `  ${view.authorizationUrl}`,
          '',
          'Then paste the address you landed on here.',
          'Waiting… (Ctrl+C to cancel)',
          ''
        ].join('\n')
      )
      return relayPastedAddresses(ctx, view, input)
    },
    interrupted: {
      finished: `Interrupted, but ${name} had already signed in. See it with \`pelago bot tools\`.`,
      unconfirmed: `Interrupted, and ${host} didn't confirm the sign-in stopped. Run \`pelago bot tools\` to check.`
    }
  })
  if (done.phase !== 'signedIn') {
    throw new RuntimeClientError(
      'sign_in_failed',
      done.error ?? (done.phase === 'cancelled' ? 'The sign-in was cancelled.' : 'Sign-in failed.')
    )
  }
  printResult({ ...started, result: { signedIn: name } }, ctx.json, () => `Signed in to ${name}.`)
}

/** Whether Orca signs the bot in to the tool itself, as the host lists it. */
async function signsInItself(
  ctx: HandlerContext,
  target: { botId?: string },
  name: string
): Promise<boolean> {
  const { result } = await callBots<BotTools>(ctx.client, 'bots.tools.list', target)
  return 'own' in result && result.own.some((tool) => tool.name === name && tool.signIn)
}

export const BOT_TOOLS_HANDLERS: Record<string, CommandHandler> = {
  'bot tools': async ({ flags, client, json }) => {
    const params = await target({ flags, client })
    const listed = await callBots<BotTools>(client, 'bots.tools.list', params)
    let problems: Record<string, BotToolProblem> = {}
    try {
      const { result: checked } = await callBots<{ problems: Record<string, BotToolProblem> }>(
        client,
        'bots.tools.problems',
        params
      )
      problems = checked.problems
    } catch (error) {
      // Cross-bot --bot inspection by a manager is strictly read-only: bots.tools.list succeeded,
      // while bots.tools.problems remains locked to owner/self.
      const isCrossBotReadOnly =
        params.botId !== undefined &&
        error instanceof Error &&
        /only manage its own tools/i.test(error.message)
      if (!isCrossBotReadOnly) {
        throw error
      }
    }
    printResult(
      { ...listed, result: { ...listed.result, problems } },
      json,
      (value) => formatBotTools(value, value.problems)
    )
  },
  'bot tools add': async ({ flags, client, json }) => {
    const name = getOptionalStringFlag(flags, 'name')
    const result = await callBots<{ tool: BotOwnTool }>(client, 'bots.tools.add', {
      ...(await target({ flags, client })),
      source: getRequiredStringFlag(flags, 'source'),
      ...(name ? { name } : {})
    })
    printResult(result, json, ({ tool }) =>
      tool.remote
        ? `Added ${tool.name}. If it needs a sign-in: \`pelago bot tools connect ${tool.name}\`.`
        : `Added ${tool.name}.`
    )
  },
  'bot tools rm': async ({ flags, client, json }) => {
    const result = await callBots<{ removed: string }>(client, 'bots.tools.remove', {
      ...(await target({ flags, client })),
      name: getRequiredStringFlag(flags, 'name')
    })
    printResult(result, json, ({ removed }) => `Removed ${removed}.`)
  },
  'bot tools connect': async (ctx) => {
    const { flags, client, json } = ctx
    const name = getRequiredStringFlag(flags, 'name')
    const finish = getOptionalStringFlag(flags, 'finish')
    // A paired server signs in for this device; its page's address is pasted back while this waits.
    if (client.isRemote) {
      const bot = await target({ flags, client })
      if (await signsInItself(ctx, bot, name)) {
        if (finish) {
          throw new RuntimeClientError(
            'invalid_argument',
            `Run \`pelago bot tools connect ${name}\` and paste the address when it asks.`
          )
        }
        await runRemoteBotToolSignIn(ctx, bot, name)
        return
      }
    }
    if (finish) {
      const finished = await callBots<{ finished: string }>(client, 'bots.tools.finishSignIn', {
        ...(await target({ flags, client })),
        name,
        address: finish
      })
      printResult(finished, json, () => `Signed in to ${name}.`)
      return
    }
    const result = await callBots<{ authorizationUrl: string | null; brought?: BotToolBrought }>(
      client,
      'bots.tools.connect',
      {
        ...(await target({ flags, client })),
        name
      }
    )
    printResult(result, json, ({ authorizationUrl, brought }) =>
      brought
        ? broughtText(brought)
        : authorizationUrl
        ? `Ask your owner to open this page and sign in to ${name}:\n${authorizationUrl}\nIf their browser then shows a page that can't load, finish with \`pelago bot tools connect ${name} --finish <that address>\`.`
        : `The sign-in page for ${name} opened in the browser.`
    )
  },
  ...ZTC_BOT_HOST_MCP_HANDLERS
}
