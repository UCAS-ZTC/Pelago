// Collapsible advanced network options (custom base URL, system proxy & private LAN) for Feishu/Lark card.
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoImFeishuAdvancedFields(props: {
  showAdvanced: boolean
  disabled: boolean
  customBaseUrl: string
  allowPrivateNetwork: boolean
  useSystemProxy: boolean
  onToggleShow: () => void
  onCustomBaseUrlChange: (value: string) => void
  onAllowPrivateChange: (checked: boolean) => void
  onUseSystemProxyChange: (checked: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const allowPrivateLabel = t(
    'pelago.imBridge.common.allowPrivateNetLabel',
    'Allow private LAN / localhost endpoint'
  )
  const useProxyLabel = t(
    'pelago.imBridge.common.useSystemProxyLabel',
    'Use system / app HTTP proxy (for WebSocket and API)'
  )

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={props.onToggleShow}
        aria-expanded={props.showAdvanced}
        className="inline-flex w-fit items-center gap-1 rounded-sm text-2xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {props.showAdvanced ? (
          <ChevronDown className="size-3.5" aria-hidden />
        ) : (
          <ChevronRight className="size-3.5" aria-hidden />
        )}
        <span>{t('pelago.imBridge.common.advancedNetwork', 'Advanced endpoint options')}</span>
      </button>

      {props.showAdvanced ? (
        <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/20 p-3">
          <div className="flex min-w-0 flex-col gap-1">
            <label
              className="text-2xs font-medium text-muted-foreground"
              htmlFor="im-feishu-baseurl"
            >
              {t('pelago.imBridge.common.customBaseUrlLabel', 'Custom API Base URL (optional)')}
            </label>
            <Input
              id="im-feishu-baseurl"
              density="compact"
              disabled={props.disabled}
              value={props.customBaseUrl}
              onChange={(e) => props.onCustomBaseUrlChange(e.target.value)}
              placeholder="https://open.feishu.cn"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-2xs text-muted-foreground" htmlFor="im-feishu-use-proxy">
              {useProxyLabel}
            </label>
            <Switch
              id="im-feishu-use-proxy"
              checked={props.useSystemProxy}
              disabled={props.disabled}
              onCheckedChange={props.onUseSystemProxyChange}
              aria-label={useProxyLabel}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="text-2xs text-muted-foreground" htmlFor="im-feishu-allow-private">
              {allowPrivateLabel}
            </label>
            <Switch
              id="im-feishu-allow-private"
              checked={props.allowPrivateNetwork}
              disabled={props.disabled}
              onCheckedChange={props.onAllowPrivateChange}
              aria-label={allowPrivateLabel}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}
