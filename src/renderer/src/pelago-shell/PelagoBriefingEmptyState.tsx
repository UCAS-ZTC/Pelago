// Full-canvas adaptive Executive Workspace Launcher shown on Briefing when 0 AI employees exist.
import {
  ArrowRight,
  Brain,
  CheckCircle2,
  Compass,
  Crown,
  FolderPlus,
  Layers,
  SlidersHorizontal,
  UserPlus
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import logo from '../../../../resources/logo.svg'

export function PelagoBriefingEmptyState({
  onHireEmployee,
  onOpenBlueprints,
  onOpenFolder,
  onOpenOrg,
  onOpenSharedBrain,
  onOpenPipelines,
  onOpenModelRegistry
}: {
  onHireEmployee: () => void
  onOpenBlueprints: () => void
  onOpenFolder: () => void
  onOpenOrg?: () => void
  onOpenSharedBrain?: () => void
  onOpenPipelines?: () => void
  onOpenModelRegistry?: () => void
}): React.JSX.Element {
  const t = useTranslate()

  const launchSteps = [
    {
      num: '01',
      icon: SlidersHorizontal,
      title: t('pelago.briefing.stepModelsTitle', 'Configure Model Routing'),
      desc: t(
        'pelago.briefing.stepModelsDesc',
        'Add API keys or a local compatible gateway and set Economy / Balanced / Frontier tiers.'
      ),
      onClick: onOpenModelRegistry ?? onOpenSharedBrain ?? onHireEmployee
    },
    {
      num: '02',
      icon: UserPlus,
      title: t('pelago.briefing.stepHireTitle', 'Hire Chief / First Employee'),
      desc: t(
        'pelago.briefing.stepHireDesc',
        'Pick a ready-made role template or create a custom specialist with persistent memory.'
      ),
      onClick: onHireEmployee
    },
    {
      num: '03',
      icon: Brain,
      title: t('pelago.briefing.stepBrainTitle', 'Set Company Charter & Shared Memory'),
      desc: t(
        'pelago.briefing.stepBrainDesc',
        'Write down company rules and facts. Every employee uses them from the next reply on.'
      ),
      onClick: onOpenSharedBrain ?? onHireEmployee
    },
    {
      num: '04',
      icon: Compass,
      title: t('pelago.briefing.stepBlueprintTitle', 'Deploy a Blueprint or Mount a Repo'),
      desc: t(
        'pelago.briefing.stepBlueprintDesc',
        'Launch a multi-department blueprint or attach a local workspace for coding tasks.'
      ),
      onClick: onOpenBlueprints
    }
  ]

  const capabilities = [
    {
      id: 'team',
      icon: Crown,
      wellClass: 'bg-primary/10 text-primary',
      title: t('pelago.briefing.capTeamTitle', 'AI Team & Chief'),
      desc: t(
        'pelago.briefing.capTeamDesc',
        'Organize departments under a Chief who delegates objectives and supervises results.'
      ),
      bullets: [
        t('pelago.briefing.capTeamBullet1', 'L0 Founder -> L1 Chief -> L2 Departments hierarchy'),
        t('pelago.briefing.capTeamBullet2', 'Mode A/B/C governance approvals & audit rollback'),
        t('pelago.briefing.capTeamBullet3', 'Department war rooms with scoped @mention routing')
      ],
      cta: t('pelago.briefing.capTeamCta', 'Open Org Chart'),
      onClick: onOpenOrg ?? onHireEmployee
    },
    {
      id: 'brain',
      icon: Brain,
      wellClass: 'bg-ztc-chart-2/12 text-ztc-chart-2',
      title: t('pelago.briefing.capBrainTitle', 'Shared Brain & Memory'),
      desc: t(
        'pelago.briefing.capBrainDesc',
        'Company rules, memory and finished files that every employee can use.'
      ),
      bullets: [
        t('pelago.briefing.capBrainBullet1', 'Company rules (SOUL.md) apply to everyone from the next reply on'),
        t('pelago.briefing.capBrainBullet2', 'Isolated per-department MEMORY.md to cut noise'),
        t('pelago.briefing.capBrainBullet3', 'OS-encrypted local Credential Vault with ACLs')
      ],
      cta: t('pelago.briefing.capBrainCta', 'Open Shared Brain'),
      onClick: onOpenSharedBrain ?? onHireEmployee
    },
    {
      id: 'pipelines',
      icon: Layers,
      wellClass: 'bg-ztc-chart-3/12 text-ztc-chart-3',
      title: t('pelago.briefing.capPipelinesTitle', 'SOP Pipelines & Model Routing'),
      desc: t(
        'pelago.briefing.capPipelinesDesc',
        'Run repeatable workflows while routing calls across Economy, Balanced, and Frontier tiers.'
      ),
      bullets: [
        t('pelago.briefing.capPipelinesBullet1', 'Each step can be checked and is redone if it does not pass'),
        t('pelago.briefing.capPipelinesBullet2', 'One finished job can start the next, and other programs on your computer can send notices'),
        t('pelago.briefing.capPipelinesBullet3', 'Connect several model providers and see the cost of the last 7 days')
      ],
      cta: t('pelago.briefing.capPipelinesCta', 'See SOP Pipelines'),
      onClick: onOpenPipelines ?? onOpenBlueprints
    }
  ]

  return (
    <div
      data-pelago-briefing-empty=""
      className="@container flex min-h-0 w-full flex-1 flex-col gap-4"
    >
      <div className="grid shrink-0 grid-cols-1 gap-4 @[54rem]:min-h-0 @[54rem]:flex-[1.05] @[54rem]:grid-cols-[minmax(0,1.35fr)_minmax(21rem,1fr)] @[54rem]:items-stretch">
        <section className="pelago-hero-card pelago-empty-stage flex flex-col justify-between gap-6 rounded-2xl border border-primary/20 p-6 sm:p-8">
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-3.5">
              <div className="flex size-13 shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-foreground text-background shadow-sm ring-4 ring-primary/10">
                <img src={logo} alt="" aria-hidden className="size-7 dark:invert" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <span className="text-3xs font-semibold tracking-wider text-primary uppercase">
                  {t('pelago.briefing.heroEyebrow', 'Pelago Company Workspace')}
                </span>
                <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.7rem]">
                  {t('pelago.briefing.emptyTitle', 'Start your AI company')}
                </h2>
              </div>
            </div>

            <p className="max-w-[58ch] text-sm leading-relaxed text-muted-foreground">
              {t(
                'pelago.briefing.emptyDesc',
                'Hire persistent AI employees who share your team memory and switch losslessly across 24 models. Real reports and decisions will appear here automatically.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <Button type="button" size="sm" onClick={onHireEmployee}>
              <UserPlus className="size-3.5" aria-hidden />
              <span>{t('pelago.briefing.ctaHire', 'Hire Chief / First Employee')}</span>
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onOpenBlueprints}>
              <Compass className="size-3.5" aria-hidden />
              <span>{t('pelago.briefing.ctaBlueprint', 'Choose Blueprint')}</span>
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onOpenFolder}>
              <FolderPlus className="size-3.5" aria-hidden />
              <span>{t('pelago.briefing.ctaFolder', 'Open Code Folder')}</span>
            </Button>
          </div>
        </section>

        <section className="pelago-surface-card flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold tracking-tight text-foreground">
              {t('pelago.briefing.checklistTitle', 'Quick Launch Checklist')}
            </h3>
            <span className="text-3xs text-muted-foreground">
              {t('pelago.briefing.checklistHint', '4 steps to go live')}
            </span>
          </div>
          <div className="flex flex-1 flex-col justify-between gap-2">
            {launchSteps.map((step) => {
              const StepIcon = step.icon
              return (
                <button
                  key={step.num}
                  type="button"
                  onClick={step.onClick}
                  className="pelago-inset-well group flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:border-primary/35 hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="font-mono text-3xs font-semibold text-primary/80 tabular-nums">
                    {step.num}
                  </span>
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground shadow-2xs transition-colors group-hover:text-primary">
                    <StepIcon className="size-3.5" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">
                      {step.title}
                    </span>
                    <span className="block truncate text-3xs text-muted-foreground">
                      {step.desc}
                    </span>
                  </span>
                  <ArrowRight
                    className="size-3.5 shrink-0 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                    aria-hidden
                  />
                </button>
              )
            })}
          </div>
        </section>
      </div>

      <div className="grid shrink-0 grid-cols-1 gap-4 @[44rem]:grid-cols-3 @[54rem]:min-h-0 @[54rem]:flex-1">
        {capabilities.map((cap) => {
          const Icon = cap.icon
          return (
            <section
              key={cap.id}
              className="pelago-surface-card flex flex-col justify-between gap-4 rounded-2xl border border-border/85 bg-card p-5"
            >
              <div className="flex flex-1 flex-col gap-3.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${cap.wellClass}`}
                    aria-hidden
                  >
                    <Icon className="size-4.5" />
                  </span>
                  <h3 className="text-sm font-semibold tracking-tight text-foreground">
                    {cap.title}
                  </h3>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{cap.desc}</p>
                <ul className="flex flex-1 flex-col justify-center gap-2 border-t border-border/60 pt-3">
                  {cap.bullets.map((line) => (
                    <li
                      key={line}
                      className="pelago-inset-well flex items-center gap-2.5 rounded-xl px-3 py-2 text-2xs leading-relaxed text-foreground/85"
                    >
                      <CheckCircle2
                        className="size-3.5 shrink-0 text-primary/80"
                        aria-hidden
                      />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="pt-1">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="w-full justify-between"
                  onClick={cap.onClick}
                >
                  <span>{cap.cta}</span>
                  <ArrowRight className="size-3" aria-hidden />
                </Button>
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
