// CLI handlers for `pelago browser status|tabs|open|snapshot|click|type|screenshot|stop`.
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CommandHandler } from '../dispatch/dispatch'
import {
  getBooleanFlag,
  getOptionalImageFormatFlag,
  getOptionalMouseButtonFlag,
  getOptionalStringFlag,
  getRequiredStringFlag,
  getRequiredStringFlagAllowingEmpty
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'

type Mv3StatusResponse = {
  running: boolean
  port: number | null
  connected: boolean
  stoppedByUser: boolean
  extensionId: string | null
  allowedExtensionIds: string[]
  attachedTabs: number[]
  pelagoGroups: { title: string; tabCount: number }[]
  pendingTakeovers: { id: string; category: string; url: string }[]
}

type Mv3TabsResponse = {
  tabs: {
    id: number
    title: string
    url: string
    active: boolean
    pelagoOwned: boolean
    attached: boolean
    groupTitle: string | null
  }[]
}

type Mv3OpenResponse = { tabId: number; url: string; title: string; active: boolean }
type Mv3SnapshotResponse = { tabId: number; url: string; title: string; text: string; count: number; interactive: number }
type Mv3ScreenshotResponse = {
  ok: boolean
  tabId: number
  format: 'png' | 'jpeg'
  dataBase64: string
  width: number
  height: number
  recoveredViaScreencast?: boolean
  url: string
  title: string
}
type Mv3StopResponse = { stopped: boolean; tabIds: number[] }

function parseOptionalTabId(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined
  }
  const match = /^t?(\d+)$/i.exec(raw.trim())
  if (!match) {
    throw new RuntimeClientError('invalid_argument', `--tab must be a numeric tab ID (e.g. 123 or t123)`)
  }
  return Number.parseInt(match[1]!, 10)
}

function parseOptionalPositiveInt(raw: string | undefined, flag: string): number | undefined {
  if (!raw) {
    return undefined
  }
  const num = Number.parseInt(raw, 10)
  if (!Number.isFinite(num) || num <= 0) {
    throw new RuntimeClientError('invalid_argument', `--${flag} must be a positive integer`)
  }
  return num
}

export const BROWSER_MV3_HANDLERS: Record<string, CommandHandler> = {
  'browser status': async ({ client, json }) => {
    const result = await client.call<Mv3StatusResponse>('browser.mv3.status', {})
    printResult(result, json, (value) => {
      const lines = [
        `Bridge: ${value.running ? `listening on 127.0.0.1:${value.port}` : 'stopped'}`,
        `Extension: ${value.connected ? `connected (${value.extensionId ?? 'unknown'})` : 'disconnected'}${value.stoppedByUser ? ' [USER_STOPPED]' : ''}`,
        `Pelago Tab Groups: ${value.pelagoGroups.length > 0 ? value.pelagoGroups.map((g) => `${g.title} (${g.tabCount})`).join(', ') : 'none'}`,
        `Attached Tabs: ${value.attachedTabs.length}`,
        `Pending Human Takeovers: ${value.pendingTakeovers.length}`
      ]
      return lines.join('\n')
    })
  },

  'browser tabs': async ({ flags, client, json }) => {
    const session = getOptionalStringFlag(flags, 'session')
    const result = await client.call<Mv3TabsResponse>(
      'browser.mv3.tabs',
      session ? { session } : {}
    )
    printResult(result, json, (value) => {
      if (value.tabs.length === 0) {
        return 'No open browser tabs.'
      }
      return value.tabs
        .map((tab) => {
          const mark = tab.pelagoOwned ? 'P' : tab.active ? '*' : ' '
          const group = tab.groupTitle ? ` [${tab.groupTitle}]` : ''
          return `${mark} t${tab.id}${group} ${tab.title || '(untitled)'} — ${tab.url}`
        })
        .join('\n')
    })
  },

  'browser open': async ({ flags, client, json }) => {
    const url = getRequiredStringFlag(flags, 'url')
    const session = getOptionalStringFlag(flags, 'session')
    const result = await client.call<Mv3OpenResponse>('browser.mv3.open', {
      url,
      ...(session ? { session } : {})
    })
    printResult(result, json, (value) => `Opened background Pelago tab t${value.tabId}: ${value.url}`)
  },

  'browser snapshot': async ({ flags, client, json }) => {
    const tab = parseOptionalTabId(getOptionalStringFlag(flags, 'tab'))
    const ref = getOptionalStringFlag(flags, 'ref')
    const session = getOptionalStringFlag(flags, 'session')
    const maxChars = parseOptionalPositiveInt(getOptionalStringFlag(flags, 'max-chars'), 'max-chars')
    const interactive = getBooleanFlag(flags, 'interactive')
    const result = await client.call<Mv3SnapshotResponse>('browser.mv3.snapshot', {
      ...(tab !== undefined ? { tab } : {}),
      ...(ref ? { ref } : {}),
      ...(maxChars !== undefined ? { maxChars } : {}),
      ...(interactive ? { interactive: true } : {}),
      ...(session ? { session } : {})
    })
    printResult(result, json, (value) => {
      return `Tab t${value.tabId}: ${value.title || '(untitled)'} — ${value.url}\n${value.count} refs (${value.interactive} interactive)\n\n${value.text}`
    })
  },

  'browser click': async ({ flags, client, json }) => {
    const ref = getRequiredStringFlag(flags, 'ref')
    const tab = parseOptionalTabId(getOptionalStringFlag(flags, 'tab'))
    const button = getOptionalMouseButtonFlag(flags, 'button')
    const double = getBooleanFlag(flags, 'double')
    const session = getOptionalStringFlag(flags, 'session')
    const result = await client.call<{ ok: boolean; tabId: number; ref: string }>('browser.mv3.click', {
      ref,
      ...(tab !== undefined ? { tab } : {}),
      ...(button ? { button } : {}),
      ...(double ? { double: true } : {}),
      ...(session ? { session } : {})
    })
    printResult(result, json, (value) => `Clicked ${value.ref} in Pelago tab t${value.tabId}.`)
  },

  'browser type': async ({ flags, client, json }) => {
    const ref = getRequiredStringFlag(flags, 'ref')
    const text = getRequiredStringFlagAllowingEmpty(flags, 'text')
    const tab = parseOptionalTabId(getOptionalStringFlag(flags, 'tab'))
    const clear = getBooleanFlag(flags, 'clear')
    const submit = getBooleanFlag(flags, 'submit')
    const session = getOptionalStringFlag(flags, 'session')
    const result = await client.call<{ ok: boolean; tabId: number; ref: string }>('browser.mv3.type', {
      ref,
      text,
      ...(tab !== undefined ? { tab } : {}),
      ...(clear ? { clear: true } : {}),
      ...(submit ? { submit: true } : {}),
      ...(session ? { session } : {})
    })
    printResult(result, json, (value) => `Typed into ${value.ref} in Pelago tab t${value.tabId}.`)
  },

  'browser scroll': async ({ flags, client, json }) => {
    const tab = parseOptionalTabId(getOptionalStringFlag(flags, 'tab'))
    const rawDirection = getOptionalStringFlag(flags, 'direction')?.trim().toLowerCase()
    if (rawDirection && !['down', 'up', 'top', 'bottom'].includes(rawDirection)) {
      throw new RuntimeClientError('invalid_argument', '--direction must be down, up, top, or bottom')
    }
    const pixels = parseOptionalPositiveInt(getOptionalStringFlag(flags, 'pixels'), 'pixels')
    const ref = getOptionalStringFlag(flags, 'ref')
    const session = getOptionalStringFlag(flags, 'session')
    const result = await client.call<{ ok: boolean; tabId: number; direction?: string; ref?: string }>(
      'browser.mv3.scroll',
      {
        ...(rawDirection ? { direction: rawDirection } : {}),
        ...(pixels !== undefined ? { pixels } : {}),
        ...(ref ? { ref } : {}),
        ...(tab !== undefined ? { tab } : {}),
        ...(session ? { session } : {})
      }
    )
    printResult(result, json, (value) =>
      value.ref
        ? `Scrolled ${value.ref} into view in Pelago tab t${value.tabId}.`
        : `Scrolled ${value.direction ?? 'down'} in Pelago tab t${value.tabId}.`
    )
  },

  'browser screenshot': async ({ flags, client, cwd, json }) => {
    const tab = parseOptionalTabId(getOptionalStringFlag(flags, 'tab'))
    const format = getOptionalImageFormatFlag(flags, 'format')
    const fullPage = getBooleanFlag(flags, 'full-page')
    const ref = getOptionalStringFlag(flags, 'ref')
    const outPath = getOptionalStringFlag(flags, 'out')
    const session = getOptionalStringFlag(flags, 'session')
    const result = await client.call<Mv3ScreenshotResponse>('browser.mv3.screenshot', {
      ...(tab !== undefined ? { tab } : {}),
      ...(format ? { format } : {}),
      ...(fullPage ? { fullPage: true } : {}),
      ...(ref ? { ref } : {}),
      ...(session ? { session } : {})
    })
    let savedPath: string | null = null
    if (outPath && result.result.dataBase64) {
      savedPath = path.isAbsolute(outPath) ? outPath : path.resolve(cwd, outPath)
      await writeFile(savedPath, Buffer.from(result.result.dataBase64, 'base64'))
    }
    printResult(result, json, (value) =>
      savedPath
        ? `Saved ${value.format.toUpperCase()} screenshot of t${value.tabId} (${value.width}x${value.height}) to ${savedPath}`
        : `Captured ${value.format.toUpperCase()} screenshot of t${value.tabId} (${value.width}x${value.height}, ${value.dataBase64.length} base64 chars)`
    )
  },

  'browser stop': async ({ flags, client, json }) => {
    const tabId = parseOptionalTabId(getOptionalStringFlag(flags, 'tab'))
    const result = await client.call<Mv3StopResponse>(
      'browser.mv3.stop',
      tabId !== undefined ? { tabId } : {}
    )
    printResult(result, json, (value) =>
      value.tabIds.length > 0
        ? `Stopped Pelago Browser automation on tab(s): ${value.tabIds.map((id) => `t${id}`).join(', ')}.`
        : 'Stopped Pelago Browser automation (USER_STOPPED).'
    )
  }
}
