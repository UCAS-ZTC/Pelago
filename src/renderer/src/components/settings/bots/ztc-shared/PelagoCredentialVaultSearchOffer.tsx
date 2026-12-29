// Exa and Tavily can be the search service of everybody instead: then web search uses it without any question.
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoWebSearchConfigSnapshot } from '../../../../../../shared/ztc-bots/pelago-web-search-config'

export function PelagoCredentialVaultSearchOffer({
  provider,
  serviceName,
  apiKey,
  onDone
}: {
  provider: 'exa' | 'tavily'
  serviceName: string
  /** What the owner typed; it goes to the search settings only when they press the button. */
  apiKey: string
  onDone: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [isSaving, setIsSaving] = useState(false)
  const save = async (): Promise<void> => {
    setIsSaving(true)
    await runWithFinally(
      async () => {
        try {
          await callRuntimeRpc<PelagoWebSearchConfigSnapshot>(
            ownBotHost().target,
            'pelago.webSearch.saveConfig',
            { provider, keyProvider: provider, apiKey: apiKey.trim() }
          )
          toast.success(
            t('pelago.vault.searchOffer.done', 'All employees now search the web with {{service}}.', {
              service: serviceName
            })
          )
          onDone()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.webAccess.saveFailed', 'Failed to save search engine configuration')
          )
        }
      },
      () => setIsSaving(false)
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
      <span className="min-w-0 flex-1 basis-48">
        {t(
          'pelago.vault.searchOffer.text',
          'Only for searching the web? Make {{service}} the search service of all employees instead; then nobody asks you, and nothing is saved here.',
          { service: serviceName }
        )}
      </span>
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={isSaving || !apiKey.trim()}
        title={apiKey.trim() ? undefined : t('pelago.vault.searchOffer.needsKey', 'Enter the key first.')}
        onClick={() => void save()}
      >
        {t('pelago.vault.searchOffer.button', 'Use it for web search')}
      </Button>
    </div>
  )
}
