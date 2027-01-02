// The details of a server while they are read, or why they could not be.
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'

export function McpServerLaunchLoading({
  title,
  error,
  loading,
  onRetry
}: {
  title: string
  error: string | null
  loading: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsGroup title={title}>
      {error ? (
        <div
          data-settings-row=""
          className="flex flex-wrap items-center justify-between gap-3 py-3"
        >
          <p className="min-w-0 flex-1 text-sm text-destructive" role="alert">
            {error}
          </p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw />
            {t('settings.mcpServers.retry', 'Retry')}
          </Button>
        </div>
      ) : loading ? (
        <div
          data-settings-row=""
          className="flex items-center gap-2 py-3 text-sm text-muted-foreground"
          role="status"
        >
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          <span>{t('settings.mcpServers.launch.loading', 'Reading server details…')}</span>
        </div>
      ) : null}
    </SettingsGroup>
  )
}
