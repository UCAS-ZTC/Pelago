// Reusable Chief/Project setup and density controls for Pelago's unified 4-step onboarding wizard.
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { CheckCircle2, Crown, FolderPlus, Layers, Loader2, Sparkles } from 'lucide-react'
import type { PelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import {
  BOT_NAME_MAX_LENGTH,
  type Bot as BotRecord,
  type BotAgent
} from '../../../../shared/bot-types'
import type { PelagoPrimaryFocus } from './pelago-onboarding-preferences'

const DENSITY_ORDER: readonly ('simple' | 'pro')[] = ['simple', 'pro']

export function PelagoWelcomeChiefStep({
  focus,
  chiefLabel,
  bots,
  chiefBot,
  repoCount,
  defaultBotAgent,
  chiefName,
  onChiefNameChange,
  busy,
  error,
  onCreateChief,
  onPromoteChief,
  onBrowseTemplates,
  onAddProject
}: {
  focus: PelagoPrimaryFocus
  chiefLabel?: string
  bots: readonly BotRecord[]
  chiefBot: BotRecord | null
  repoCount: number
  defaultBotAgent: BotAgent | undefined
  chiefName: string
  onChiefNameChange: (value: string) => void
  busy: boolean
  error: string | null
  onCreateChief: () => void
  onPromoteChief: (botId: string) => void
  onBrowseTemplates: () => void
  onAddProject: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const resolvedChiefLabel =
    chiefLabel?.trim() || t('ztc.onboarding.step2.defaultChiefName', 'Chief of Staff')
  const hadChiefRef = useRef(chiefBot !== null)
  const readyBannerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (chiefBot !== null && !hadChiefRef.current) {
      readyBannerRef.current?.focus()
    }
    hadChiefRef.current = chiefBot !== null
  }, [chiefBot])

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/20 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Crown className="size-4 text-ztc-chart-3" aria-hidden />
            <span>
              {t('ztc.onboarding.step2.chiefTitleNamed', 'Create or assign your {{chief}}', {
                chief: resolvedChiefLabel
              })}
            </span>
          </div>
          {defaultBotAgent ? (
            <Badge variant="outline">
              {t('ztc.onboarding.step2.engineBadge', 'Engine: {{name}}', {
                name: getAgentLabel(defaultBotAgent)
              })}
            </Badge>
          ) : null}
        </div>
        <p className="text-2xs leading-relaxed text-muted-foreground">
          {t(
            'ztc.onboarding.step2.chiefDesc',
            'Automatically inherits host MCP servers, Google connections, and shared team memory. Give orders in plain language to coordinate specialist bots.'
          )}
        </p>

        {chiefBot ? (
          <div
            ref={readyBannerRef}
            role="status"
            tabIndex={-1}
            className="flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CheckCircle2 className="size-4 shrink-0 text-ztc-chart-2" aria-hidden />
            <span className="min-w-0 flex-1 break-words font-medium">
              {t('ztc.onboarding.step2.chiefReadyNamed', 'Ready — {{chief}}: {{name}}', {
                chief: resolvedChiefLabel,
                name: chiefBot.name
              })}
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {bots.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-2xs text-muted-foreground">
                  {t('ztc.onboarding.step2.promoteExisting', 'Or assign an existing bot:')}
                </span>
                {bots.slice(0, 4).map((bot) => (
                  <Button
                    key={bot.id}
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => onPromoteChief(bot.id)}
                  >
                    <Crown className="size-3 shrink-0" />
                    <span className="max-w-44 truncate">{bot.name}</span>
                  </Button>
                ))}
              </div>
            ) : null}

            <form
              onSubmit={(event) => {
                event.preventDefault()
                if (!busy && chiefName.trim().length > 0) {
                  onCreateChief()
                }
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <Input
                value={chiefName}
                maxLength={BOT_NAME_MAX_LENGTH}
                onChange={(e) => onChiefNameChange(e.target.value)}
                disabled={busy}
                aria-label={t('ztc.onboarding.step2.nameLabelNamed', '{{chief}} name', {
                  chief: resolvedChiefLabel
                })}
                placeholder={resolvedChiefLabel}
                className="h-8 min-w-44 flex-1"
              />
              <Button type="submit" size="sm" disabled={busy || chiefName.trim().length === 0}>
                {busy ? (
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                ) : (
                  <Sparkles className="size-3.5" />
                )}
                <span>{t('ztc.onboarding.step2.createBtn', 'Create in 1 Click')}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={onBrowseTemplates}
              >
                <span>{t('ztc.home.askChief.browseTemplates', 'Bot Templates')}</span>
              </Button>
            </form>
          </div>
        )}

        {error ? (
          <p role="alert" className="text-2xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>

      {focus === 'code' || focus === 'both' ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 p-3.5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-foreground">
              <FolderPlus className="size-4 text-ztc-chart-2" aria-hidden />
              <span>
                {t('ztc.onboarding.step2.projectTitle', 'Open a local project or folder')}
              </span>
              {repoCount > 0 ? (
                <Badge variant="secondary">
                  {t('ztc.onboarding.step2.projectCount', '{{count}} added', { count: repoCount })}
                </Badge>
              ) : null}
            </div>
            <p className="text-2xs text-muted-foreground">
              {t(
                'ztc.onboarding.step2.projectDesc',
                'Works with both Git repositories and regular workspace folders.'
              )}
            </p>
          </div>
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={onAddProject}>
            <FolderPlus className="size-3.5" />
            <span>{t('ztc.onboarding.step2.addProjectBtn', 'Add Project')}</span>
          </Button>
        </div>
      ) : null}
    </div>
  )
}

export function PelagoWelcomeReadyStep({
  focus,
  mode,
  onSelectMode,
  chiefName,
  chiefLabel,
  repoCount,
  hideSummaryTiles = false
}: {
  focus: PelagoPrimaryFocus
  mode: PelagoExperienceMode
  onSelectMode: (next: 'simple' | 'pro') => void
  chiefName: string | null
  chiefLabel?: string
  repoCount: number
  hideSummaryTiles?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const resolvedChiefLabel =
    chiefLabel?.trim() || t('ztc.onboarding.step3.summaryChief', 'Chief of Staff')
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])
  const destinationLabel =
    focus === 'code'
      ? t('ztc.rail.code', 'Code')
      : focus === 'team'
        ? t('ztc.rail.team', 'Team')
        : t('ztc.rail.home', 'Home')

  const handleDensityKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % DENSITY_ORDER.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + DENSITY_ORDER.length) % DENSITY_ORDER.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = DENSITY_ORDER.length - 1
    }
    if (nextIndex === null) {
      return
    }
    event.preventDefault()
    onSelectMode(DENSITY_ORDER[nextIndex])
    radioRefs.current[nextIndex]?.focus()
  }

  const cards: { id: 'simple' | 'pro'; title: string; badge?: string; hint: string }[] = [
    {
      id: 'simple',
      title: t('ztc.mode.simpleTitle', 'Company Mode'),
      badge: t('ztc.mode.recommended', 'Default'),
      hint: t(
        'ztc.onboarding.step3.simpleHint',
        'Company Desk sidebar + Pelago Model Routing Center cost & quota workspace.'
      )
    },
    {
      id: 'pro',
      title: t('ztc.mode.proTitle', 'Engineering Mode'),
      hint: t(
        'ztc.onboarding.step3.proHint',
        'Cursor-style 4-pane coding IDE: file tree, code editor, integrated terminal, and AI coding assistant.'
      )
    }
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Layers className="size-4 text-primary" aria-hidden />
          <span>{t('ztc.onboarding.step3.densityTitle', 'Choose interface density')}</span>
        </div>
        <div
          role="radiogroup"
          aria-label={t('ztc.onboarding.step3.densityTitle', 'Choose interface density')}
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        >
          {cards.map((card, index) => {
            const selected = mode === card.id
            const tabStop = selected || (mode === 'zen' && index === 0)
            return (
              <button
                key={card.id}
                ref={(el) => {
                  radioRefs.current[index] = el
                }}
                type="button"
                role="radio"
                tabIndex={tabStop ? 0 : -1}
                aria-checked={selected}
                onKeyDown={(e) => handleDensityKeyDown(e, index)}
                onClick={() => onSelectMode(card.id)}
                className={cn(
                  'flex flex-col gap-1 rounded-xl border p-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  selected
                    ? 'border-primary bg-primary/8 text-foreground shadow-xs ring-1 ring-primary/20'
                    : 'border-border bg-card text-foreground hover:bg-accent/50'
                )}
              >
                <span className="flex w-full items-center justify-between gap-1.5 text-xs font-medium">
                  <span>{card.title}</span>
                  {card.badge ? (
                    <span className="shrink-0 rounded-full border border-border bg-background px-1.5 py-0.5 text-3xs text-foreground">
                      {card.badge}
                    </span>
                  ) : null}
                </span>
                <span
                  className={cn(
                    'block text-2xs',
                    selected ? 'text-foreground/80' : 'text-muted-foreground'
                  )}
                >
                  {card.hint}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {!hideSummaryTiles ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="min-w-0 rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-3xs text-muted-foreground">
              {t('ztc.onboarding.step3.summaryStart', 'Starting space')}
            </div>
            <div className="mt-0.5 text-xs font-semibold break-words text-foreground">
              {destinationLabel}
            </div>
          </div>
          <div className="min-w-0 rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-3xs text-muted-foreground">{resolvedChiefLabel}</div>
            <div className="mt-0.5 text-xs font-semibold break-words text-foreground">
              {chiefName ?? t('ztc.onboarding.step3.notSetYet', 'Set up anytime')}
            </div>
          </div>
          <div className="min-w-0 rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-3xs text-muted-foreground">
              {t('ztc.onboarding.step3.summaryProjects', 'Projects')}
            </div>
            <div className="mt-0.5 text-xs font-semibold text-foreground">{repoCount}</div>
          </div>
        </div>
      ) : null}

      <p className="text-2xs text-muted-foreground">
        {t(
          'pelago.onboarding.step3.briefingAndOrgNoteNamed',
          'Start from Briefing to give orders to your {{chief}}, and open Organization anytime to inspect departments, approvals, and FinOps.',
          { chief: resolvedChiefLabel }
        )}
      </p>
    </div>
  )
}
