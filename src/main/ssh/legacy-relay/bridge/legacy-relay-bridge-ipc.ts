/**
 * The bridge's own IPC channels; the desktop adapter for the legacy relay bridge.
 * COMPAT(legacy-relay-bridge): revisit 2027-01-15.
 */
import { ipcMain } from 'electron'
import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { LEGACY_RELAY_BRIDGE_CHANNELS as CHANNELS } from '../../../../shared/remote-runtime/relay/legacy-relay-bridge-contract'
import { createTrustedIpcRegistrar } from '../../../ipc/renderer-requests/main-renderer-sender-trust'
import type { OrcaRuntimeService } from '../../../runtime/orca-runtime'
import {
  attachLegacyRelayPane,
  closeLegacyRelayPane,
  detachLegacyRelayPane,
  legacyRelayBridgedPanes,
  resizeLegacyRelayPane,
  setLegacyRelayOutputPaused,
  writeLegacyRelayPane
} from './legacy-relay-bridge-registry'

const PtyIdSchema = lazyZodSchema(() => z.string().min(1).max(4096))
const SizeSchema = lazyZodSchema(() => z.number().int().positive().max(10_000))
const PaneArgsSchema = lazyZodSchema(() => z.object({ ptyId: PtyIdSchema }))
const DetachArgsSchema = lazyZodSchema(() =>
  z.object({ ptyId: PtyIdSchema, acquisitionId: z.number().int() })
)
const AttachArgsSchema = lazyZodSchema(() =>
  z.object({ ptyId: PtyIdSchema, replayInStream: z.boolean().optional() })
)
const WriteArgsSchema = lazyZodSchema(() => z.object({ ptyId: PtyIdSchema, data: z.string() }))
const PausedArgsSchema = lazyZodSchema(() =>
  z.object({
    ptyId: PtyIdSchema,
    paused: z.boolean(),
    replayNeeded: z.boolean().optional()
  })
)
const ResizeArgsSchema = lazyZodSchema(() =>
  z.object({ ptyId: PtyIdSchema, cols: SizeSchema, rows: SizeSchema })
)

export function registerLegacyRelayBridgeIpc(args: {
  runtime?: () => OrcaRuntimeService | null
}): void {
  const runtime = args.runtime
  ipcMain.removeHandler(CHANNELS.listPanes)
  ipcMain.removeHandler(CHANNELS.attach)
  ipcMain.removeHandler(CHANNELS.close)
  for (const channel of [
    CHANNELS.write,
    CHANNELS.resize,
    CHANNELS.setOutputPaused,
    CHANNELS.detach
  ]) {
    ipcMain.removeAllListeners(channel)
  }
  const trustedIpc = createTrustedIpcRegistrar(ipcMain)
  trustedIpc.handle(CHANNELS.listPanes, 'main-only', () => legacyRelayBridgedPanes())
  trustedIpc.handle(CHANNELS.attach, 'main-only', async (_event, payload: unknown) => {
    const args = AttachArgsSchema.safeParse(payload)
    return args.success
      ? attachLegacyRelayPane(args.data.ptyId, args.data.replayInStream === true)
      : { status: 'not-bridged' }
  })
  trustedIpc.handle(CHANNELS.close, 'main-only', async (_event, payload: unknown) => {
    const args = PaneArgsSchema.safeParse(payload)
    if (!args.success) {
      return { status: 'not-bridged' }
    }
    // A deliberate close, as the kill routes record, so its exit reads as an operator close.
    runtime?.()?.markPtyStopRequested(args.data.ptyId)
    return closeLegacyRelayPane(args.data.ptyId)
  })
  trustedIpc.on(CHANNELS.write, 'main-only', (_event, payload: unknown) => {
    const args = WriteArgsSchema.safeParse(payload)
    if (args.success) {
      writeLegacyRelayPane(args.data.ptyId, args.data.data)
    }
  })
  trustedIpc.on(CHANNELS.resize, 'main-only', (_event, payload: unknown) => {
    const args = ResizeArgsSchema.safeParse(payload)
    if (args.success) {
      resizeLegacyRelayPane(args.data.ptyId, args.data.cols, args.data.rows)
    }
  })
  trustedIpc.on(CHANNELS.setOutputPaused, 'main-only', (_event, payload: unknown) => {
    const args = PausedArgsSchema.safeParse(payload)
    if (args.success) {
      setLegacyRelayOutputPaused(args.data.ptyId, args.data.paused, args.data.replayNeeded)
    }
  })
  trustedIpc.on(CHANNELS.detach, 'main-only', (_event, payload: unknown) => {
    const args = DetachArgsSchema.safeParse(payload)
    if (args.success) {
      detachLegacyRelayPane(args.data.ptyId, args.data.acquisitionId)
    }
  })
}
