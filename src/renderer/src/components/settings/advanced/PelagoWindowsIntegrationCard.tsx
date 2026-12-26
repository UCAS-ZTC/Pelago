// Nebula-Aura-themed Settings -> Advanced Windows Explorer context menu toggle (HKCU-only).
import { useCallback, useEffect, useState } from 'react'
import { FolderOpen, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useMountedRef } from '@/hooks/useMountedRef'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoWindowsExplorerContextMenuStatus } from '../../../../../shared/ztc-bots/pelago-windows-explorer-context-menu-contract'

export function PelagoWindowsIntegrationCard(): React.JSX.Element | null {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const isWebClient = isWebClientLocation()
  const isWindows = isWindowsUserAgent()
  const [status, setStatus] = useState<PelagoWindowsExplorerContextMenuStatus | null>(null)
  const [loading, setLoading] = useState(!isWebClient && isWindows)
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadStatus = useCallback(async () => {
    if (isWebClient || !isWindows) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const next = await callRuntimeRpc<PelagoWindowsExplorerContextMenuStatus>(
        ownBotHost().target,
        'pelago.windows.explorerContextMenu.status',
        {}
      )
      if (mountedRef.current) {
        setStatus(next)
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : translate(
                'pelago.windowsIntegration.loadError',
                'Could not read Windows Explorer integration status.'
              )
        )
      }
    }
    if (mountedRef.current) {
      setLoading(false)
    }
  }, [isWebClient, isWindows, mountedRef])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  if (isWebClient || !isWindows) {
    return null
  }

  const handleToggle = async (checked: boolean): Promise<void> => {
    if (updating || loading || status?.supported === false) {
      return
    }
    setUpdating(true)
    setError(null)
    try {
      const next = await callRuntimeRpc<PelagoWindowsExplorerContextMenuStatus>(
        ownBotHost().target,
        'pelago.windows.explorerContextMenu.setEnabled',
        { enabled: checked, locale: getIntlLocale() }
      )
      if (mountedRef.current) {
        setStatus(next)
        toast.success(
          next.enabled
            ? t(
                'pelago.windowsIntegration.enabledToast',
                'Added "Open with Pelago" to Windows Explorer folder context menus.'
              )
            : t(
                'pelago.windowsIntegration.disabledToast',
                'Removed "Open with Pelago" from Windows Explorer folder context menus.'
              )
        )
      }
    } catch (err) {
      if (mountedRef.current) {
        const msg =
          err instanceof Error
            ? err.message
            : t(
                'pelago.windowsIntegration.updateError',
                'Could not update Windows Explorer folder context menu.'
              )
        setError(msg)
        toast.error(msg)
      }
    }
    if (mountedRef.current) {
      setUpdating(false)
    }
  }

  const toggleDisabled = loading || updating || status?.supported === false

  return (
    <div
      data-pelago-windows-integration-card=""
      className="space-y-2.5 rounded-lg border border-border/60 bg-card/60 p-4"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-border/60 bg-primary/10 text-primary">
            <FolderOpen className="size-4" aria-hidden />
          </div>
          <div className="min-w-0 space-y-0.5">
            <Label id="advanced-windows-explorer-context-menu-label">
              {t(
                'pelago.windowsIntegration.explorerMenuTitle',
                'Add "Open with Pelago" to folder context menu'
              )}
            </Label>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'pelago.windowsIntegration.explorerMenuDesc',
                'Registers a per-user Windows Explorer right-click entry (HKCU only, never touches file associations) so any folder or drive can be opened directly in Pelago. Automatically cleaned up on uninstall.'
              )}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          {loading || updating ? (
            <Loader2
              className="size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-hidden
            />
          ) : null}
          <Switch
            data-pelago-explorer-context-menu-switch=""
            checked={status?.enabled === true}
            disabled={toggleDisabled}
            onCheckedChange={(checked) => void handleToggle(checked)}
            aria-labelledby="advanced-windows-explorer-context-menu-label"
          />
        </div>
      </div>

      {status && !status.supported ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'pelago.windowsIntegration.unsupportedHint',
            'Explorer context menu integration requires the installed Pelago Windows desktop app.'
          )}
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
