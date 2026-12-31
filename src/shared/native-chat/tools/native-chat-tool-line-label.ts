import { SHARED_TOOL_CARD_BY_NAME, type PelagoToolLineLabelSpec } from '../../pelago-tools'
import { nativeChatCommandLanguage } from './native-chat-command-language'
import { isNativeChatFileCountPath } from './native-chat-edit-patch-files'
import { nativeChatToolCategory } from './native-chat-tool-icon'
import {
  nativeChatFullCommand,
  nativeChatPlainCommandInput,
  nativeChatToolInputText
} from './native-chat-tool-input-text'
import { createToolInputDisplay, summarizeToolInput } from './native-chat-tool-summary'
import type { NativeChatToolCallBlock, NativeChatToolResultBlock } from '../native-chat-types'

/** Shared desktop/mobile tool verbs; desktop translates the English record. */
export const NATIVE_CHAT_TOOL_ROW_VERB_COPY = {
  running: 'Running',
  ran: 'Ran',
  reading: 'Reading',
  read: 'Read',
  triedRead: 'Tried to read',
  editing: 'Editing',
  edited: 'Edited',
  triedEdit: 'Tried to edit',
  added: 'Added',
  deleted: 'Deleted',
  renamed: 'Renamed',
  subagent: 'Subagent',
  searching: 'Searching',
  searched: 'Searched',
  triedSearch: 'Tried to search',
  listing: 'Listing',
  listed: 'Listed',
  triedList: 'Tried to list',
  fetching: 'Fetching',
  fetched: 'Fetched',
  triedFetch: 'Tried to fetch',
  searchingWeb: 'Searching the web',
  searchedWeb: 'Searched the web',
  triedSearchWeb: 'Tried to search the web'
} as const

export type NativeChatToolRowVerb = keyof typeof NATIVE_CHAT_TOOL_ROW_VERB_COPY

export type NativeChatToolLineLabel = {
  verb: NativeChatToolRowVerb | null
  target: string
  title: string
  command: boolean
  filePath: string | null
  /** The whole command a command row ran; null when its input names none. */
  fullCommand: string | null
  /** The whole command, when the row had to shorten it. */
  commandDetail: string | null
  /** Grammar of `commandDetail`; null when the row holds no command text. */
  commandLanguage: string | null
}

function phaseVerb<T extends NativeChatToolRowVerb>(
  phase: { running: boolean; completed: boolean; failed: boolean },
  verbs: { running: T; completed: T; failed: T }
): T | null {
  if (phase.running) {
    return verbs.running
  }
  if (phase.completed) {
    return verbs.completed
  }
  return phase.failed ? verbs.failed : null
}

export const HANDWRITTEN_LINE_LABEL_TOOLS = [
  'a2a_delegate',
  'a2a_list_peers',
  'server_copy',
  'vault_list_credentials',
  'im_send_file',
  'webfetch',
  'web_fetch',
  'browser_open',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_scroll',
  'browser_screenshot'
] as const

function applyCardLineLabel(
  spec: Exclude<PelagoToolLineLabelSpec, { kind: 'category_default' }>,
  input: unknown,
  fallbackTarget: string,
  phase: { running: boolean; completed: boolean; failed: boolean }
): { verb: NativeChatToolRowVerb | null; target: string; title: string } {
  if (spec.kind === 'vault_http') {
    const rawUrl = nativeChatToolInputText(input, spec.urlKey) ?? fallbackTarget
    const ref = nativeChatToolInputText(input, spec.refKey)
    const method = (nativeChatToolInputText(input, spec.methodKey) ?? 'GET').toUpperCase()
    let safeUrl =
      (rawUrl.replace(/^[a-z][a-z\d+.-]*:\/\//i, '').split(/[?#]/)[0] ?? rawUrl).replace(
        /^[^/]*@/,
        ''
      )
    try {
      const parsed = new URL(rawUrl)
      safeUrl = `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
    } catch {
      // Keep stripped fallback when URL is partial.
    }
    const obj = input && typeof input === 'object' ? (input as Record<string, unknown>) : null
    const uploads = obj?.[spec.uploadFilesKey]
    const hasUploads = Array.isArray(uploads) && uploads.length > 0
    const saveVal = obj?.[spec.saveToKey]
    const hasDownload = typeof saveVal === 'string' && saveVal.trim().length > 0
    const suffix = `${hasUploads ? ' [upload]' : ''}${hasDownload ? ' [download]' : ''}`
    const target = ref ? `${method} ${safeUrl}${suffix} (${ref})` : `${method} ${safeUrl}${suffix}`
    return { verb: phaseVerb(phase, spec.verbs), target, title: safeUrl }
  }
  const server = nativeChatToolInputText(input, spec.serverKey) ?? ''
  const cmd = nativeChatToolInputText(input, spec.commandKey) ?? ''
  const target = `${server}: ${summarizeToolInput(cmd)}`
  return { verb: phaseVerb(phase, spec.verbs), target, title: target }
}

/** What a tool row says: the verb for its category and state, and the target it names. */
export function nativeChatToolLineLabel(
  call: NativeChatToolCallBlock,
  result?: NativeChatToolResultBlock
): NativeChatToolLineLabel {
  const display = createToolInputDisplay(call.input)
  const category = nativeChatToolCategory(call.name, call.mcpIdentity)
  const command = category === 'unknown'
  const running = call.state === 'running'
  const completed =
    call.state !== 'failed' &&
    !result?.isError &&
    (call.state === 'completed' || result !== undefined)
  const failed = call.state === 'failed' || result?.isError === true
  const phase = { running, completed, failed }
  let fullCommand: string | null = null
  let commandDetail: string | null = null
  let commandLanguage: string | null = null
  let verb: NativeChatToolRowVerb | null = null
  let target = display.label
  let title = display.filePath ?? target
  // Only reads/edits target files; Codex Diff’s N files summary names no openable path.
  const filePath =
    (category === 'read' || category === 'fileChange') &&
    display.filePath !== null &&
    !(call.name === 'Diff' && isNativeChatFileCountPath(display.filePath))
      ? display.filePath
      : null

  const cardLineLabel = SHARED_TOOL_CARD_BY_NAME.get(call.name.trim().toLowerCase())?.display
    .lineLabel
  if (cardLineLabel && cardLineLabel.kind !== 'category_default') {
    const applied = applyCardLineLabel(cardLineLabel, call.input, target, phase)
    return {
      verb: applied.verb,
      target: applied.target,
      title: applied.title,
      command,
      filePath,
      fullCommand,
      commandDetail,
      commandLanguage
    }
  }

  if (command) {
    fullCommand = nativeChatFullCommand(call.input)
    target = fullCommand === null ? target : summarizeToolInput(fullCommand)
    title = fullCommand ?? target
    if (fullCommand !== null) {
      commandLanguage = nativeChatCommandLanguage(call.name, call.input)
      const plainCommand = nativeChatPlainCommandInput(call.input)
      if (plainCommand?.trim() === fullCommand) {
        commandDetail = plainCommand === target ? null : plainCommand
      }
    }
    if (running) {
      verb = 'running'
    } else if (completed || result !== undefined || call.exitCode !== undefined) {
      verb = 'ran'
    }
  } else if (category === 'read' || category === 'fileChange') {
    const read = category === 'read'
    if (running) {
      verb = read ? 'reading' : 'editing'
    } else if (failed) {
      verb = read ? 'triedRead' : 'triedEdit'
    } else if (completed) {
      verb = read ? 'read' : 'edited'
    }
    target = filePath?.split(/[\\/]/).findLast((part) => part.length > 0) ?? target
  } else if (category === 'subAgentActivity') {
    const lowerName = call.name.trim().toLowerCase()
    if (lowerName === 'a2a_delegate') {
      const inputObj =
        call.input && typeof call.input === 'object' ? (call.input as Record<string, unknown>) : null
      const peerId = typeof inputObj?.peer_id === 'string' ? inputObj.peer_id.trim() : ''
      const skillId = typeof inputObj?.skill_id === 'string' ? inputObj.skill_id.trim() : ''
      target = peerId
        ? skillId
          ? `A2A · ${peerId} (${skillId})`
          : `A2A · ${peerId}`
        : target
      title = target
      verb = phaseVerb(phase, { running: 'running', completed: 'ran', failed: 'triedEdit' })
    } else {
      verb = 'subagent'
      target = nativeChatToolInputText(call.input, 'description') ?? target
      title = target
    }
  } else if (category === 'search') {
    verb = phaseVerb(phase, { running: 'searching', completed: 'searched', failed: 'triedSearch' })
  } else if (category === 'listFiles') {
    if (call.name.trim().toLowerCase() === 'a2a_list_peers') {
      target = 'External A2A Peers'
      title = target
    }
    verb = phaseVerb(phase, { running: 'listing', completed: 'listed', failed: 'triedList' })
  } else if (category === 'mcpToolCall') {
    const lowerName = call.name.trim().toLowerCase()
    if (lowerName === 'server_copy') {
      const text = (key: 'server' | 'from' | 'to'): string =>
        nativeChatToolInputText(call.input, key) ?? ''
      const work = `${text('from')} \u2192 ${text('to')}`
      target = `${text('server')}: ${summarizeToolInput(work)}`
      title = target
      verb = phaseVerb(phase, { running: 'running', completed: 'ran', failed: 'triedEdit' })
    } else if (lowerName === 'vault_list_credentials') {
      target = 'Credential Archive'
      title = 'Credential Archive'
      verb = phaseVerb(phase, { running: 'listing', completed: 'listed', failed: 'triedList' })
    } else if (lowerName === 'im_send_file') {
      const rawPath = nativeChatToolInputText(call.input, 'path') ?? filePath ?? ''
      const base = rawPath.split(/[\\/]/).findLast((part) => part.length > 0) || 'file'
      const ch = nativeChatToolInputText(call.input, 'channel')
      const chLabel = ch === 'feishu' ? 'Feishu' : ch === 'telegram' ? 'Telegram' : 'IM'
      target = `${base} → ${chLabel}`
      title = target
      verb = phaseVerb(phase, { running: 'running', completed: 'ran', failed: 'triedEdit' })
    }
  } else if (category === 'webSearch') {
    const lowerName = call.name.trim().toLowerCase()
    if (lowerName === 'webfetch' || lowerName === 'web_fetch') {
      const url = nativeChatToolInputText(call.input, 'url') ?? target
      target = url.replace(/^[a-z][a-z\d+.-]*:\/\//i, '')
      title = url
      verb = phaseVerb(phase, { running: 'fetching', completed: 'fetched', failed: 'triedFetch' })
    } else {
      verb = phaseVerb(phase, {
        running: 'searchingWeb',
        completed: 'searchedWeb',
        failed: 'triedSearchWeb'
      })
    }
  } else if (category === 'browser') {
    const lowerName = call.name.trim().toLowerCase()
    if (lowerName === 'browser_open') {
      const url = nativeChatToolInputText(call.input, 'url') ?? target
      target = url.replace(/^[a-z][a-z\d+.-]*:\/\//i, '')
      title = url
      verb = phaseVerb(phase, { running: 'fetching', completed: 'fetched', failed: 'triedFetch' })
    } else if (lowerName === 'browser_snapshot') {
      target = 'Page structure'
      title = 'Page structure'
      verb = phaseVerb(phase, { running: 'reading', completed: 'read', failed: 'triedRead' })
    } else if (lowerName === 'browser_click') {
      const ref = nativeChatToolInputText(call.input, 'ref') ?? target
      target = `browser click ${ref}`
      title = target
      verb = phaseVerb(phase, { running: 'running', completed: 'ran', failed: 'triedEdit' })
    } else if (lowerName === 'browser_type') {
      const ref = nativeChatToolInputText(call.input, 'ref') ?? ''
      target = ref ? `browser field ${ref}` : 'browser field'
      title = target
      verb = phaseVerb(phase, { running: 'editing', completed: 'edited', failed: 'triedEdit' })
    } else if (lowerName === 'browser_scroll') {
      const dir = nativeChatToolInputText(call.input, 'direction') ?? 'down'
      const ref = nativeChatToolInputText(call.input, 'ref')
      target = ref ? `browser scroll ${ref}` : `browser scroll ${dir}`
      title = target
      verb = phaseVerb(phase, { running: 'running', completed: 'ran', failed: 'triedRead' })
    } else if (lowerName === 'browser_screenshot') {
      const label = nativeChatToolInputText(call.input, 'label')
      target = label ? `Screenshot (${label})` : 'Viewport screenshot'
      title = target
      verb = phaseVerb(phase, { running: 'reading', completed: 'read', failed: 'triedRead' })
    }
  }
  return { verb, target, title, command, filePath, fullCommand, commandDetail, commandLanguage }
}
