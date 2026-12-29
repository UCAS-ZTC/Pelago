// Pelago Direct's built-in tools as commands: answering a request, sending a file, saved passwords, Office files, the web.
import { resolve } from 'node:path'
import {
  PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
  type PelagoEmployeeTool,
  type PelagoEmployeeToolRunResult
} from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { OWNER_ANSWER_TIMEOUT_MS } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

type Flags = HandlerContext['flags']

const invalid = (message: string): RuntimeClientError =>
  new RuntimeClientError('invalid_argument', message)

function text(flags: Flags, name: string): string | undefined {
  return getOptionalStringFlag(flags, name)?.trim() || undefined
}

function required(flags: Flags, name: string): string {
  const value = text(flags, name)
  if (value === undefined) {
    throw invalid(`Required: --${name}`)
  }
  return value
}

function whole(flags: Flags, name: string): number | undefined {
  const value = text(flags, name)
  if (value !== undefined && !/^\d{1,6}$/.test(value)) {
    throw invalid(`--${name} must be a whole number.`)
  }
  return value === undefined ? undefined : Number(value)
}

function listed(value: string | undefined): string[] | undefined {
  return value
    ?.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function jsonObject(flags: Flags, name: string): Record<string, unknown> | undefined {
  const raw = text(flags, name)
  if (raw === undefined) {
    return undefined
  }
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: checked to be a plain object.
      return value as Record<string, unknown>
    }
  } catch {
    // Said below.
  }
  throw invalid(`--${name} must be a JSON object. A longer request goes into a file, given with --from.`)
}

async function run(
  { client, cwd, flags, json }: HandlerContext,
  tool: PelagoEmployeeTool,
  args: Record<string, unknown>
): Promise<void> {
  const from = text(flags, 'from')
  const response = await client.call<PelagoEmployeeToolRunResult>(
    PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
    {
      tool,
      args: Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined)),
      ...(from ? { from: resolve(cwd, from) } : {}),
      ...pelagoCliBotCaller()
    },
    { timeoutMs: OWNER_ANSWER_TIMEOUT_MS }
  )
  if (response.result.isError) {
    throw new RuntimeClientError('invalid_argument', response.result.text)
  }
  printResult(response, json, (value) => value.text)
}

const OFFICE_TOOLS: ReadonlyMap<string, readonly [PelagoEmployeeTool, 'path' | 'output_path']> =
  new Map([
    ['.docx', ['create_document', 'path']],
    ['.xlsx', ['create_spreadsheet', 'path']],
    ['.pptx', ['generate_presentation', 'output_path']]
  ])

const DECISIONS: ReadonlyMap<string, string> = new Map([
  ['approve', 'approve'],
  ['reject', 'reject'],
  ['pass-up', 'pass_up'],
  ['pass_up', 'pass_up']
])

export const PELAGO_EMPLOYEE_TOOL_HANDLERS: Record<string, CommandHandler> = {
  'bot approval decide': async (context) => {
    const { flags } = context
    const decision = DECISIONS.get(required(flags, 'decision'))
    if (!decision) {
      throw invalid('--decision must be approve, reject or pass-up.')
    }
    const keep = text(flags, 'keep')
    if (keep !== undefined && !/^\d+(?:\s*,\s*\d+)*$/.test(keep)) {
      throw invalid('--keep must be the numbers of the notes to keep, such as 1,3.')
    }
    await run(context, 'approval_decide', {
      proposal_id: required(flags, 'id'),
      decision,
      keep: keep?.split(',').map(Number),
      whole_task: getBooleanFlag(flags, 'whole-task') ? true : undefined,
      note: text(flags, 'note')
    })
  },
  'bot im send-file': async (context) => {
    await run(context, 'im_send_file', {
      path: resolve(context.cwd, required(context.flags, 'file')),
      caption: text(context.flags, 'caption'),
      channel: text(context.flags, 'channel')
    })
  },
  'bot vault list': async (context) => {
    await run(context, 'vault_list_credentials', {})
  },
  'bot overview': async (context) => {
    await run(context, 'company_overview', {})
  },
  'bot vault request': async (context) => {
    const { flags } = context
    if (!text(flags, 'from')) {
      required(flags, 'credential')
      required(flags, 'url')
    }
    const saveTo = text(flags, 'save-to')
    await run(context, 'vault_http_request', {
      credential_ref: text(flags, 'credential'),
      url: text(flags, 'url'),
      method: text(flags, 'method')?.toUpperCase() ?? (text(flags, 'from') ? undefined : 'GET'),
      body: text(flags, 'body'),
      headers: jsonObject(flags, 'headers-json'),
      save_response_to: saveTo && resolve(context.cwd, saveTo)
    })
  },
  'bot company-tool add': async (context) => {
    required(context.flags, 'from')
    await run(context, 'company_tool_add', {})
  },
  'bot server run': async (context) => {
    const { flags } = context
    if (!text(flags, 'from')) {
      required(flags, 'server')
      required(flags, 'command')
    }
    await run(context, 'server_run', {
      server: text(flags, 'server'),
      command: text(flags, 'command'),
      folder: text(flags, 'folder'),
      timeout_seconds: whole(flags, 'timeout')
    })
  },
  'bot server copy': async (context) => {
    const { cwd, flags } = context
    const [upload, download] = [text(flags, 'upload'), text(flags, 'download')]
    if (!text(flags, 'from')) {
      required(flags, 'server')
      required(flags, 'to')
      if ((upload === undefined) === (download === undefined)) {
        throw invalid('Give either --upload <your file> or --download <path on the server>.')
      }
    }
    const to = text(flags, 'to')
    await run(context, 'server_copy', {
      server: text(flags, 'server'),
      ...(upload ? { direction: 'to_server', from: resolve(cwd, upload), to } : {}),
      // A slash at the end means "under its own name" and would be lost.
      ...(download && to
        ? { direction: 'from_server', from: download, to: `${resolve(cwd, to)}${/[\\/]$/.test(to) ? '/' : ''}` }
        : {})
    })
  },
  'bot doc write': async (context) => {
    const { flags } = context
    const file = required(flags, 'file')
    const office = OFFICE_TOOLS.get(/\.[a-z]+$/i.exec(file)?.[0].toLowerCase() ?? '')
    if (!office) {
      throw invalid('--file must end in .docx, .xlsx or .pptx.')
    }
    required(flags, 'from')
    const [tool, pathArgument] = office
    await run(context, tool, {
      [pathArgument]: resolve(context.cwd, file),
      ...(tool === 'create_document' ? { title: text(flags, 'title') } : {})
    })
  },
  'bot doc check': async (context) => {
    await run(context, 'verify_presentation', {
      path: resolve(context.cwd, required(context.flags, 'file'))
    })
  },
  'bot email draft': async (context) => {
    const { flags } = context
    if (!text(flags, 'from')) {
      required(flags, 'body')
    }
    await run(context, 'draft_email', {
      to: listed(required(flags, 'to')),
      cc: listed(text(flags, 'cc')),
      subject: required(flags, 'subject'),
      body: text(flags, 'body')
    })
  },
  'bot a2a list': async (context) => {
    await run(context, 'a2a_list_peers', { refresh_peer_id: text(context.flags, 'refresh') })
  },
  'bot a2a delegate': async (context) => {
    const { flags } = context
    if (!text(flags, 'from')) {
      required(flags, 'prompt')
    }
    await run(context, 'a2a_delegate', {
      peer_id: required(flags, 'peer'),
      prompt: text(flags, 'prompt'),
      skill_id: text(flags, 'skill')
    })
  },
  'bot web search': async (context) => {
    const { flags } = context
    if (!text(flags, 'from')) {
      required(flags, 'query')
    }
    await run(context, 'web_search', {
      query: text(flags, 'query'),
      domains: listed(text(flags, 'domain')),
      max_results: whole(flags, 'max')
    })
  },
  'bot web read': async (context) => {
    const { flags } = context
    if (!text(flags, 'from')) {
      required(flags, 'url')
    }
    await run(context, 'web_fetch', {
      url: text(flags, 'url'),
      max_chars: whole(flags, 'max-chars'),
      start_page: whole(flags, 'start-page'),
      end_page: whole(flags, 'end-page'),
      render_js: getBooleanFlag(flags, 'render') ? true : undefined
    })
  }
}
