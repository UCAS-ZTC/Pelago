// Shared RPC contracts for Windows Explorer "Open with Pelago" folder context menu (HKCU-only).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PelagoWindowsExplorerContextMenuStatusParams = lazyZodSchema(() =>
  z.object({}).strict()
)

export const PelagoWindowsExplorerContextMenuSetEnabledParams = lazyZodSchema(() =>
  z
    .object({
      enabled: z.boolean(),
      locale: z.string().max(32).optional()
    })
    .strict()
)

export type PelagoWindowsExplorerContextMenuStatus = {
  supported: boolean
  enabled: boolean
  directoryMenuRegistered: boolean
  backgroundMenuRegistered: boolean
  executablePath: string | null
  reason?: 'non-windows' | 'unpackaged-or-missing-exe' | 'registry-unavailable'
}
