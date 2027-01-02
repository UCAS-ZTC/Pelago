// Pelago Direct's built-in tools as commands: answering a request, sending a file, saved passwords, Office files, browser, web.
import { resolve } from 'node:path'
import { BOT_CHAT_ID_PREFIX } from '../../shared/bots/bot-chat-row'
import type { PelagoEmployeeTool } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { getBooleanFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { PELAGO_EMPLOYEE_BROWSER_TOOL_HANDLERS } from './pelago-employee-browser-tools'
import { PELAGO_EMPLOYEE_RUNS_TOOL_HANDLERS } from './pelago-employee-runs-tools'
import {
  flagCsvList as listed,
  flagJsonObject as jsonObject,
  flagText as text,
  flagWhole as whole,
  invalidEmployeeToolArg as invalid,
  requiredFlagText as required,
  runEmployeeToolCli as run
} from './pelago-employee-tool-cli-helpers'

const OFFICE_TOOLS: ReadonlyMap<string, readonly [PelagoEmployeeTool, 'path' | 'output_path']> =
  new Map([
    ['.docx', ['create_document', 'path']],
    ['.xlsx', ['create_spreadsheet', 'path']],
    ['.pptx', ['generate_presentation', 'output_path']]
  ])

/** The tool that changes a file of this kind, for `pelago bot doc edit`. */
export const OFFICE_EDIT_TOOLS = new Map<string, PelagoEmployeeTool>([
  ['.docx', 'edit_document'],
  ['.xlsx', 'edit_spreadsheet'],
  ['.pptx', 'edit_presentation']
])

const DECISIONS: ReadonlyMap<string, string> = new Map([
  ['approve', 'approve'],
  ['reject', 'reject'],
  ['pass-up', 'pass_up'],
  ['pass_up', 'pass_up']
])

export const PELAGO_EMPLOYEE_TOOL_HANDLERS: Record<string, CommandHandler> = {
  ...PELAGO_EMPLOYEE_BROWSER_TOOL_HANDLERS,
  ...PELAGO_EMPLOYEE_RUNS_TOOL_HANDLERS,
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
  'bot approval request': async (context) => {
    const { flags } = context
    const kind = required(flags, 'kind').toLowerCase().replace(/_/g, '-')
    if (kind !== 'skip-step' && kind !== 'use-tool') {
      throw invalid('--kind must be skip-step or use-tool.')
    }
    await run(context, 'approval_request', {
      kind,
      what: required(flags, 'what'),
      why: required(flags, 'why')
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
  'bot checkup': async (context) => {
    await run(context, 'company_checkup', {
      refresh: getBooleanFlag(context.flags, 'refresh') ? true : undefined
    })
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
  'bot doc read': async (context) => {
    const { cwd, flags } = context
    const file = required(flags, 'file')
    await run(context, 'read_file', {
      // `chat:M12` names the record of a chat, not a file in this folder.
      path: file.startsWith(BOT_CHAT_ID_PREFIX) ? file : resolve(cwd, file),
      start_page: whole(flags, 'start-page'),
      end_page: whole(flags, 'end-page'),
      sheet_name: text(flags, 'sheet-name'),
      start_line: whole(flags, 'start-line'),
      end_line: whole(flags, 'end-line'),
      outline_only: getBooleanFlag(flags, 'outline-only') ? true : undefined,
      exact_pages: getBooleanFlag(flags, 'exact-pages') ? true : undefined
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
  'bot doc edit': async (context) => {
    const { cwd, flags } = context
    const file = required(flags, 'file')
    const ext = /\.[a-z]+$/i.exec(file)?.[0].toLowerCase() ?? ''
    if (
      ext === '.docm' ||
      ext === '.xlsm' ||
      ext === '.pptm' ||
      ext === '.potm' ||
      ext === '.ppsm' ||
      ext === '.ppam'
    ) {
      const safeExt = ext === '.docm' ? '.docx' : ext === '.xlsm' ? '.xlsx' : '.pptx'
      throw invalid(`Macro-enabled files (${ext}) cannot be edited safely. Save as ${safeExt} first.`)
    }
    const tool = OFFICE_EDIT_TOOLS.get(ext)
    if (!tool) {
      throw invalid('--file must end in .docx, .xlsx or .pptx.')
    }
    required(flags, 'changes')
    const saveAs = text(flags, 'save-as')
    await run(
      context,
      tool,
      {
        path: resolve(cwd, file),
        ...(saveAs ? { save_as: resolve(cwd, saveAs) } : {})
      },
      { fromFlag: 'changes' }
    )
  },
  'bot doc check': async (context) => {
    const { cwd, flags } = context
    await run(context, 'verify_presentation', {
      path: resolve(cwd, required(flags, 'file')),
      artifact_ids: listed(text(flags, 'artifacts')),
      source_files: listed(text(flags, 'sources'))?.map((entry) => resolve(cwd, entry)),
      run_visual_qa: getBooleanFlag(flags, 'visual-qa') ? true : undefined
    })
  },
  'bot doc undo': async (context) => {
    const { cwd, flags } = context
    const steps = whole(flags, 'steps')
    if (steps !== undefined && steps < 1) {
      throw invalid('--steps must be a whole number >= 1.')
    }
    await run(context, 'undo_file_change', {
      path: resolve(cwd, required(flags, 'file')),
      steps,
      list: getBooleanFlag(flags, 'list') ? true : undefined,
      redo: getBooleanFlag(flags, 'redo') ? true : undefined,
      even_if_changed: getBooleanFlag(flags, 'even-if-changed') ? true : undefined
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
      body: text(flags, 'body'),
      in_reply_to: text(flags, 'in-reply-to'),
      source_email_id: text(flags, 'source-email-id')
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
    const contextJson = jsonObject(flags, 'context-json')
    await run(context, 'a2a_delegate', {
      peer_id: required(flags, 'peer'),
      prompt: text(flags, 'prompt'),
      skill_id: text(flags, 'skill'),
      context_json: contextJson ? JSON.stringify(contextJson) : undefined,
      timeout_seconds: whole(flags, 'timeout')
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
      sheet_name: text(flags, 'sheet-name'),
      render_js: getBooleanFlag(flags, 'render') ? true : undefined,
      save_evidence: getBooleanFlag(flags, 'no-save-evidence') ? false : undefined
    })
  }
}
