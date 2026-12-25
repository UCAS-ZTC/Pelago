// Registry-driven on-demand live diagnostics runner for IM Bridge channels (trilingual).
import type { ImChannelDiagnosticReport } from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import {
  defaultImChannelAdapterRegistry,
  type ImChannelAdapterRegistry
} from './im-bridge-adapter-registry'
import type { ImBridgeConfigStore } from './im-bridge-config-store'
import type { ImBridgeLocale } from './im-bridge-i18n'
import { withTotalTimeoutSignal } from './im-bridge-multipart'

const DIAGNOSE_TIMEOUT_MS = 20_000

export async function runImBridgeChannelDiagnostic(
  deps: {
    configStore: ImBridgeConfigStore
    getLocale: () => ImBridgeLocale
    onTelegramCommandSync?: (sync: { ok: boolean; count: number; error?: string }) => void
    registry?: ImChannelAdapterRegistry
  },
  channel: string
): Promise<ImChannelDiagnosticReport> {
  const registry = deps.registry ?? defaultImChannelAdapterRegistry
  const adapter = registry.require(channel)
  const [channelConfig, secret] = await Promise.all([
    deps.configStore.readChannelConfig(channel),
    deps.configStore.readChannelSecret(channel).catch(() => null)
  ])
  const bounded = withTotalTimeoutSignal(undefined, DIAGNOSE_TIMEOUT_MS)
  try {
    return await adapter.diagnose({
      config: channelConfig,
      secret,
      locale: deps.getLocale(),
      checkedAt: Date.now(),
      signal: bounded.signal,
      onTelegramCommandSync: deps.onTelegramCommandSync
    })
  } finally {
    bounded.dispose()
  }
}
