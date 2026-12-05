// Lightweight first-launch Pelago welcome dialog explaining Hierarchy, Shared Brain, Live Cards, and Event Engine.
import { useState } from 'react'
import { BarChart3, Brain, GitBranch, Loader2, Sparkles, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import { buildZtcDemoCardPayload } from './ztc-sample-card'
import { upsertZtcCard, type ZtcCardsRuntimeTarget } from './ztc-cards-client'

export const PELAGO_ONBOARDING_VERSION = '1.2'

export function PelagoWelcomeDialog({
  open,
  target,
  onOpenChange
}: {
  open: boolean
  target?: ZtcCardsRuntimeTarget
  onOpenChange: (next: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const updateSettings = useAppStore((s) => s.updateSettings)
  const openZtcDashboardPage = useAppStore((s) => s.openZtcDashboardPage)
  const [seeding, setSeeding] = useState(false)

  const markSeenAndClose = () => {
    void updateSettings({ pelagoOnboardingSeenVersion: PELAGO_ONBOARDING_VERSION })
    onOpenChange(false)
  }

  const handleOpenGuide = () => {
    markSeenAndClose()
    openZtcDashboardPage('guide')
  }

  const handleSeedDemo = async () => {
    setSeeding(true)
    await runWithFinally(
      async () => {
        try {
          await upsertZtcCard(buildZtcDemoCardPayload(t), target ?? ownBotHost().target)
          markSeenAndClose()
          openZtcDashboardPage('cards')
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.commandCenter.loadDemoFailed', 'Failed to load demo card.')
          )
        }
      },
      () => setSeeding(false)
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !seeding) {
          markSeenAndClose()
        }
      }}
    >
      <DialogContent scrollable busy={seeding} className="sm:max-w-2xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Badge variant="secondary">
              <Sparkles className="size-3" />
              <span>{t('ztc.commandCenter.onboarding.badge', 'Pelago Tour')}</span>
            </Badge>
          </div>
          <DialogTitle>{t('ztc.commandCenter.onboarding.title', 'Welcome to Pelago')}</DialogTitle>
          <DialogDescription>
            {t(
              'ztc.commandCenter.onboarding.subtitle',
              'Hierarchical Multi-Bot Teams, Shared Brain, Hark Live Cards, and Zero-Token Event Automation — unified in one Command Center.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/25 p-3">
            <GitBranch className="size-4 text-ztc-chart-3" />
            <div className="text-xs font-semibold text-foreground">
              {t('ztc.commandCenter.onboarding.card4Title', 'Hierarchical Teams & Chief of Staff')}
            </div>
            <div className="text-2xs text-muted-foreground">
              {t(
                'ztc.commandCenter.onboarding.card4Desc',
                'Assign a Chief of Staff with Mode A/B/C governance, dispatch directives downward, and auto-harvest completions or crashes with zero polling tokens.'
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/25 p-3">
            <Brain className="size-4 text-ztc-chart-2" />
            <div className="text-xs font-semibold text-foreground">
              {t('ztc.commandCenter.onboarding.card1Title', 'Shared Brain & Tools')}
            </div>
            <div className="text-2xs text-muted-foreground">
              {t(
                'ztc.commandCenter.onboarding.card1Desc',
                'Global instructions, shared memory, skills, host MCP, and Google are inherited by default.'
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/25 p-3">
            <BarChart3 className="size-4 text-primary" />
            <div className="text-xs font-semibold text-foreground">
              {t('ztc.commandCenter.onboarding.card2Title', 'Hark-Style Live Cards')}
            </div>
            <div className="text-2xs text-muted-foreground">
              {t(
                'ztc.commandCenter.onboarding.card2Desc',
                'Bots update interactive charts and tables anytime; click any point to drill down.'
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/25 p-3">
            <Zap className="size-4 text-ztc-chart-1" />
            <div className="text-xs font-semibold text-foreground">
              {t('ztc.commandCenter.onboarding.card3Title', 'Return-Value Events')}
            </div>
            <div className="text-2xs text-muted-foreground">
              {t(
                'ztc.commandCenter.onboarding.card3Desc',
                'Route task results to bots or 0-token chart patches with simple rule blocks and local webhooks.'
              )}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button size="sm" variant="ghost" disabled={seeding} onClick={markSeenAndClose}>
            {t('ztc.commandCenter.onboarding.laterAction', 'Maybe Later')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={seeding}
            onClick={() => void handleSeedDemo()}
          >
            {seeding ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            <span>{t('ztc.commandCenter.onboarding.demoAction', 'Load Demo Card')}</span>
          </Button>
          <Button size="sm" disabled={seeding} onClick={handleOpenGuide}>
            {t('ztc.commandCenter.onboarding.primaryAction', 'Open Command Center & Playbooks')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function PelagoAutoWelcomeMount(): React.JSX.Element | null {
  const settings = useAppStore((s) => s.settings)
  const onboardingVisible = useAppStore((s) => s.contextualToursOnboardingVisible)
  const [dismissedLocally, setDismissedLocally] = useState(false)

  const shouldOpen =
    !dismissedLocally &&
    settings !== null &&
    !onboardingVisible &&
    settings.pelagoOnboardingSeenVersion !== PELAGO_ONBOARDING_VERSION

  if (!shouldOpen) {
    return null
  }
  return (
    <PelagoWelcomeDialog
      open={shouldOpen}
      onOpenChange={(next) => {
        if (!next) {
          setDismissedLocally(true)
        }
      }}
    />
  )
}
