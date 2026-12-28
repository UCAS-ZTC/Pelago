// The step still missing before employees can work: connecting an AI model. Gone once a usable one exists.
import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoConnectModelStep({
  waitingCount,
  onConnect
}: {
  waitingCount: number
  onConnect: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (waitingCount === 0) {
    return null
  }
  return (
    <section
      data-pelago-connect-model-step=""
      aria-label={t('pelago.connectModel.title', 'One step left: connect an AI model')}
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/[0.04] px-4 py-3 pelago-surface-card"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <KeyRound className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-xs font-semibold text-foreground">
            {t('pelago.connectModel.title', 'One step left: connect an AI model')}
          </h3>
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.connectModel.desc',
              'Employees think with an AI model. Choose a provider and enter its API key, or use Ollama on this computer.'
            )}
          </p>
        </div>
      </div>
      <Button type="button" size="sm" className="shrink-0" onClick={onConnect}>
        {t('pelago.connectModel.action', 'Connect a model')}
      </Button>
    </section>
  )
}
