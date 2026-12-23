// Shared contracts, partition constant & owner-only RPC schemas for Controlled Built-in Browser (R2-2).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** Dedicated persistent Electron partition for built-in employee browser automation (isolated from user's `persist:orca-browser`). */
export const PELAGO_BOT_BROWSER_PARTITION = 'persist:pelago-bot-browser'

export const PELAGO_CONTROLLED_BROWSER_TOOL_NAMES = [
  'browser_open',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_scroll',
  'browser_screenshot'
] as const

export type PelagoControlledBrowserToolName =
  (typeof PELAGO_CONTROLLED_BROWSER_TOOL_NAMES)[number]

const CONTROLLED_BROWSER_TOOL_SET: ReadonlySet<string> = new Set(
  PELAGO_CONTROLLED_BROWSER_TOOL_NAMES
)

const CONTROLLED_BROWSER_MUTATING_TOOL_SET: ReadonlySet<string> = new Set([
  'browser_click',
  'browser_type'
])

export function isPelagoControlledBrowserToolName(
  name: string
): name is PelagoControlledBrowserToolName {
  return CONTROLLED_BROWSER_TOOL_SET.has(name)
}

export function isPelagoControlledBrowserMutatingTool(name: string): boolean {
  return CONTROLLED_BROWSER_MUTATING_TOOL_SET.has(name)
}

export type PelagoControlledBrowserSessionStatus = {
  available: boolean
  partitionName: string
  signedInDomainCount: number
  signedInDomains: string[]
  activeBotPages: number
  loginWindowOpen: boolean
}

export type PelagoControlledBrowserOpenLoginResult = {
  ok: boolean
  openedUrl: string
  alreadyOpen: boolean
  error?: string
}

export type PelagoControlledBrowserClearResult = {
  ok: boolean
  clearedDomains: number
  closedBotPages: number
}

export const PelagoBrowserStatusParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoBrowserOpenLoginParams = lazyZodSchema(() =>
  z.strictObject({
    url: z.string().trim().max(2048).optional()
  })
)

export const PelagoBrowserClearSessionParams = lazyZodSchema(() => z.strictObject({}))
