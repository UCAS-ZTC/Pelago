// Per-channel SHA-1 isolated Windows serve-host pool & WinRT PNG OCR fallback helper for DesktopScriptProviderClient.
import {
  runWindowsWinRtOcrFromPngBuffer,
  shouldTriggerOcrFallback
} from '../../computer-use/ocr-visual-fallback'
import { IsolatedChannelPool } from '../../computer-use/session-pipe-isolation'
import type { DesktopScriptPlatform } from './desktop-script-provider-paths'
import type { BridgeRequest, BridgeResponse } from './desktop-script-provider-types'
import { DesktopScriptRuntimeHost } from './runtime-host/desktop-script-runtime-host'

const DEFAULT_ISOLATED_HOST_IDLE_TTL_MS = 120_000

export type DesktopScriptIsolatedHostPoolOptions = {
  idleTtlMs?: number
  now?: () => number
}

/**
 * Manages SHA-1 isolated Windows `DesktopScriptRuntimeHost` instances keyed by `channelKey`
 * so concurrent sessions never share or collide on a single PowerShell serve pipe.
 */
export class DesktopScriptIsolatedHostPool {
  private readonly idleTtlMs: number
  private readonly pool: IsolatedChannelPool<DesktopScriptRuntimeHost>

  constructor(
    private readonly scriptPath: string,
    options: DesktopScriptIsolatedHostPoolOptions = {}
  ) {
    this.idleTtlMs = options.idleTtlMs ?? DEFAULT_ISOLATED_HOST_IDLE_TTL_MS
    this.pool = new IsolatedChannelPool<DesktopScriptRuntimeHost>({
      platform: 'win32',
      ...(options.now ? { now: options.now } : {}),
      onDispose: (entry) => entry.connection.dispose()
    })
  }

  resolveHost(channelKey: string): DesktopScriptRuntimeHost {
    this.pool.evictIdle(this.idleTtlMs)
    return this.pool.acquire({ channelId: channelKey }, () => {
      return new DesktopScriptRuntimeHost(this.scriptPath, { channelKey })
    }).connection
  }

  evictIdle(maxIdleMs: number = this.idleTtlMs): number {
    return this.pool.evictIdle(maxIdleMs)
  }

  disposeChannel(channelKey: string): boolean {
    return this.pool.disposeChannel({ channelId: channelKey })
  }

  size(): number {
    return this.pool.size()
  }

  disposeAll(): void {
    this.pool.disposeAll()
  }
}

/**
 * Populates `visualRefs` via graceful Windows WinRT PNG OCR when the bridge returned a screenshot
 * with sparse/empty accessibility elements and no inline OCR refs yet.
 */
export async function maybeEnrichWindowsVisualRefs(
  platform: DesktopScriptPlatform,
  response: BridgeResponse,
  params: Record<string, unknown>
): Promise<BridgeResponse> {
  if (platform !== 'windows' || !response.snapshot) {
    return response
  }
  const snap = response.snapshot
  if (snap.ocrUsed === true) {
    return response
  }
  if (Array.isArray(snap.visualRefs) && snap.visualRefs.length > 0) {
    return response
  }
  if (!snap.screenshotBase64 || typeof snap.screenshotBase64 !== 'string') {
    return response
  }
  const ocrFlag = typeof params.ocr === 'boolean' ? params.ocr : undefined
  const shouldOcr = shouldTriggerOcrFallback({
    ocr: ocrFlag,
    elementCount: Array.isArray(snap.elements) ? snap.elements.length : 0
  })
  if (!shouldOcr) {
    return response
  }
  const languages = Array.isArray(params.ocrLanguages)
    ? params.ocrLanguages.filter((l): l is string => typeof l === 'string' && l.length > 0)
    : undefined
  const coordinateScale =
    typeof snap.screenshotScale === 'number' &&
    Number.isFinite(snap.screenshotScale) &&
    snap.screenshotScale > 0 &&
    snap.screenshotScale < 1
      ? 1 / snap.screenshotScale
      : undefined
  const visualRefs = await runWindowsWinRtOcrFromPngBuffer(
    Buffer.from(snap.screenshotBase64, 'base64'),
    {
      languages,
      ...(coordinateScale !== undefined ? { coordinateScale } : {})
    }
  )
  if (visualRefs.length === 0) {
    return response
  }
  return {
    ...response,
    snapshot: {
      ...snap,
      ocrUsed: true,
      visualRefs
    }
  }
}

export function resolveRequestHost(
  defaultHost: DesktopScriptRuntimeHost | null,
  isolatedPool: DesktopScriptIsolatedHostPool | null,
  request: BridgeRequest
): DesktopScriptRuntimeHost | null {
  if (isolatedPool && request.channelKey) {
    return isolatedPool.resolveHost(request.channelKey)
  }
  return defaultHost
}
