import { BOT_CHAT_ID_PREFIX } from '../../bots/bot-chat-row'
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
  triedSearchWeb: 'Tried to search the web',
  readingRecord: 'Looking in the chat record',
  readRecord: 'Looked in the chat record',
  triedReadRecord: 'Tried to look in the chat record'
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

export const HANDWRITTEN_LINE_LABEL_TOOLS = ['webfetch'] as const

function applyCardLineLabel(
  spec: Exclude<PelagoToolLineLabelSpec, { kind: 'category_default' }>,
  input: unknown,
  fallbackTarget: string,
  filePath: string | null,
  phase: { running: boolean; completed: boolean; failed: boolean }
): { verb: NativeChatToolRowVerb | null; target: string; title: string } {
  switch (spec.kind) {
    case 'vault_http': {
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
    case 'server_command': {
      const server = nativeChatToolInputText(input, spec.serverKey) ?? ''
      const cmd = nativeChatToolInputText(input, spec.commandKey) ?? ''
      const target = `${server}: ${summarizeToolInput(cmd)}`
      return { verb: phaseVerb(phase, spec.verbs), target, title: target }
    }
    case 'stripped_url': {
      const url = nativeChatToolInputText(input, spec.urlKey) ?? fallbackTarget
      const target = url.replace(/^[a-z][a-z\d+.-]*:\/\//i, '')
      return { verb: phaseVerb(phase, spec.verbs), target, title: url }
    }
    case 'static_target':
      return { verb: phaseVerb(phase, spec.verbs), target: spec.target, title: spec.target }
    case 'prefixed_field': {
      if (spec.missingBehavior === 'fallback_target') {
        const val = nativeChatToolInputText(input, spec.key) ?? fallbackTarget
        const target = `${spec.prefix} ${val}`
        return { verb: phaseVerb(phase, spec.verbs), target, title: target }
      }
      if (spec.missingBehavior === 'prefix_only') {
        const val = nativeChatToolInputText(input, spec.key) ?? ''
        const target = val ? `${spec.prefix} ${val}` : spec.prefix
        return { verb: phaseVerb(phase, spec.verbs), target, title: target }
      }
      const primary = nativeChatToolInputText(input, spec.key)
      const fallback =
        (spec.fallbackKey ? nativeChatToolInputText(input, spec.fallbackKey) : null) ??
        spec.defaultValue ??
        ''
      const target = primary ? `${spec.prefix} ${primary}` : `${spec.prefix} ${fallback}`
      return { verb: phaseVerb(phase, spec.verbs), target, title: target }
    }
    case 'optional_labeled': {
      const label = nativeChatToolInputText(input, spec.key)
      const target = label ? `${spec.labeledPrefix} (${label})` : spec.fallbackTarget
      return { verb: phaseVerb(phase, spec.verbs), target, title: target }
    }
    case 'server_copy': {
      const server = nativeChatToolInputText(input, spec.serverKey) ?? ''
      const from = nativeChatToolInputText(input, spec.fromKey) ?? ''
      const to = nativeChatToolInputText(input, spec.toKey) ?? ''
      const work = `${from} \u2192 ${to}`
      const target = `${server}: ${summarizeToolInput(work)}`
      return { verb: phaseVerb(phase, spec.verbs), target, title: target }
    }
    case 'basename_channel': {
      const rawPath = nativeChatToolInputText(input, spec.pathKey) ?? filePath ?? ''
      const base = rawPath.split(/[\\/]/).findLast((part) => part.length > 0) || spec.fallbackName
      const ch = nativeChatToolInputText(input, spec.channelKey)
      const chLabel =
        ch && Object.hasOwn(spec.channelLabels, ch)
          ? spec.channelLabels[ch]!
          : spec.defaultChannelLabel
      const target = `${base} \u2192 ${chLabel}`
      return { verb: phaseVerb(phase, spec.verbs), target, title: target }
    }
    case 'peer_skill': {
      const inputObj =
        input && typeof input === 'object' ? (input as Record<string, unknown>) : null
      const rawPeer =
        inputObj && Object.hasOwn(inputObj, spec.peerKey) ? inputObj[spec.peerKey] : undefined
      const rawSkill =
        inputObj && Object.hasOwn(inputObj, spec.skillKey) ? inputObj[spec.skillKey] : undefined
      const peerId = typeof rawPeer === 'string' ? rawPeer.trim() : ''
      const skillId = typeof rawSkill === 'string' ? rawSkill.trim() : ''
      const target = peerId
        ? skillId
          ? `${spec.prefix} ${peerId} (${skillId})`
          : `${spec.prefix} ${peerId}`
        : fallbackTarget
      return { verb: phaseVerb(phase, spec.verbs), target, title: target }
    }
  }
}

/** What was looked for in the record of a chat, in words: the title of the matter, or the words of a search. */
function chatRecordTarget(path: string, result: NativeChatToolResultBlock | undefined): string {
  const words = /^chat:(?:[0-9a-f-]{8,}\/)?(?:find|search)\s+(.+)$/is.exec(path)?.[1]
  return words?.trim() ?? /^(?:\d+: )?[MT]\d+ \u00b7 (.+)$/m.exec(result?.output ?? '')?.[1]?.trim() ?? ''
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
    // `chat:M12` is the record of a chat and opens no file.
    !display.filePath.startsWith(BOT_CHAT_ID_PREFIX) &&
    !(call.name === 'Diff' && isNativeChatFileCountPath(display.filePath))
      ? display.filePath
      : null

  const cardLineLabel = SHARED_TOOL_CARD_BY_NAME.get(call.name.trim().toLowerCase())?.display
    .lineLabel
  if (cardLineLabel && cardLineLabel.kind !== 'category_default') {
    const applied = applyCardLineLabel(cardLineLabel, call.input, target, filePath, phase)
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
  } else if (category === 'read' && display.filePath?.startsWith(BOT_CHAT_ID_PREFIX)) {
    verb = phaseVerb(phase, { running: 'readingRecord', completed: 'readRecord', failed: 'triedReadRecord' })
    target = chatRecordTarget(display.filePath, result)
    title = target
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
    verb = 'subagent'
    target = nativeChatToolInputText(call.input, 'description') ?? target
    title = target
  } else if (category === 'search') {
    verb = phaseVerb(phase, { running: 'searching', completed: 'searched', failed: 'triedSearch' })
  } else if (category === 'listFiles') {
    verb = phaseVerb(phase, { running: 'listing', completed: 'listed', failed: 'triedList' })
  } else if (category === 'webSearch') {
    const lowerName = call.name.trim().toLowerCase()
    if (lowerName === 'webfetch') {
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
  }
  return { verb, target, title, command, filePath, fullCommand, commandDetail, commandLanguage }
}
