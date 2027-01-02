// Balanced companion quick-links card paired with Org Pulse on Pelago Home before FinOps usage accumulates.
import { ArrowRight, BookOpen, Compass, Layers, Sparkles, Workflow } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { showPelagoPlace } from '@/pelago-shell/pelago-page-places'

export function PelagoHomeQuickLinksCard({
  onOpenOrg,
  onOpenModelRegistry
}: {
  onOpenOrg: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const quickLinks = [
    {
      id: 'shared-brain',
      icon: BookOpen,
      wellClass: 'bg-primary/10 text-primary',
      title: t('pelago.nav.policies', 'Policies & Knowledge'),
      desc: t('pelago.home.bento.quickBrainDesc', 'Company policies, memory and approval rules'),
      onClick: () => showPelagoPlace('policies')
    },
    {
      id: 'model-routing',
      icon: Layers,
      wellClass: 'bg-ztc-chart-2/12 text-ztc-chart-2',
      title: t('pelago.home.bento.quickModelsTitle', 'Model Routing Center'),
      desc: t('pelago.home.bento.quickModelsDesc', 'Connect AI models and see the cost'),
      onClick: onOpenModelRegistry
    },
    {
      id: 'pipelines',
      icon: Workflow,
      wellClass: 'bg-ztc-chart-3/12 text-ztc-chart-3',
      title: t('pelago.home.bento.quickPipelinesTitle', 'Workflows'),
      desc: t('pelago.home.bento.quickPipelinesDesc', 'Save work you repeat as fixed steps'),
      onClick: () => onOpenOrg('pipelines')
    }
  ]

  return (
    <section
      aria-label={t('pelago.home.bento.quickLinksTitle', 'Company Controls')}
      className="pelago-surface-card flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Sparkles className="size-3.5 text-primary" aria-hidden />
          <span>{t('pelago.home.bento.quickLinksTitle', 'Company Controls')}</span>
        </div>
        <span className="text-3xs text-muted-foreground">
          {t('pelago.home.bento.quickLinksHint', 'Ready to configure')}
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        {quickLinks.map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="group flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-border/70 bg-muted/25 px-2.5 py-2 text-left transition-colors hover:border-primary/35 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none"
            >
              <span
                className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${item.wellClass}`}
                aria-hidden
              >
                <Icon className="size-3.5" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-xs font-medium text-foreground">{item.title}</span>
                <span className="truncate text-3xs text-muted-foreground">{item.desc}</span>
              </span>
              <ArrowRight
                className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none"
                aria-hidden
              />
            </button>
          )
        })}
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.home.bento.quickPlaybooksHint', 'Need starter automations?')}
        </span>
        <Button size="xs" variant="ghost" onClick={() => onOpenOrg('guide')}>
          <Compass className="size-3" aria-hidden />
          <span>{t('pelago.nav.playbooks', 'Playbooks')}</span>
          <ArrowRight className="size-3" aria-hidden />
        </Button>
      </div>
    </section>
  )
}
