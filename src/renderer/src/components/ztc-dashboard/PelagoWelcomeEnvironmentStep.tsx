// Step 1 of Pelago's unified onboarding wizard: CLI detection status, UI language switcher, and workflow focus picker.
import { useRef, useState, type KeyboardEvent } from 'react'
import {
  Bot,
  Check,
  Code2,
  Globe,
  KeyRound,
  Loader2,
  RefreshCw,
  Sparkles,
  Terminal
} from 'lucide-react'
import { PelagoModelFabricAddDialog } from '@/components/settings/bots/ztc-shared/PelagoModelFabricAddDialog'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import {
  UI_LANGUAGE_CHINESE,
  UI_LANGUAGE_CHINESE_TRADITIONAL,
  UI_LANGUAGE_ENGLISH,
  UI_LANGUAGE_SYSTEM,
  type BuiltInUiLanguage
} from '../../../../shared/i18n/ui-language'
import type { PelagoPrimaryFocus } from './pelago-onboarding-preferences'

const FOCUS_ORDER: readonly PelagoPrimaryFocus[] = ['both', 'team', 'code']
const LANGUAGE_CHOICES: readonly { id: BuiltInUiLanguage; label: string }[] = [
  { id: UI_LANGUAGE_CHINESE, label: '简体中文' },
  { id: UI_LANGUAGE_CHINESE_TRADITIONAL, label: '繁體中文' },
  { id: UI_LANGUAGE_ENGLISH, label: 'English' }
]

export function PelagoWelcomeEnvironmentStep({
  detectedAgents,
  detectingAgents,
  detectionFailed,
  onRetryDetect,
  uiLanguage,
  onSelectLanguage,
  hideLanguageBar = false,
  focus,
  onSelectFocus,
  hasReadyFabric = false,
  fabricProviderIds,
  fabricTarget,
  onFabricProviderAdded
}: {
  detectedAgents: readonly TuiAgent[]
  detectingAgents: boolean
  detectionFailed: boolean
  onRetryDetect: () => void
  uiLanguage: string | undefined
  onSelectLanguage: (lang: BuiltInUiLanguage) => void
  hideLanguageBar?: boolean
  focus: PelagoPrimaryFocus
  onSelectFocus: (next: PelagoPrimaryFocus) => void
  hasReadyFabric?: boolean
  fabricProviderIds?: ReadonlySet<string>
  fabricTarget?: ZtcSharedRuntimeTarget
  onFabricProviderAdded?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [addFabricOpen, setAddFabricOpen] = useState(false)
  const activeLanguage =
    !uiLanguage || uiLanguage === UI_LANGUAGE_SYSTEM ? i18n.language : uiLanguage
  const readyEngineCount = detectedAgents.length + (hasReadyFabric ? 1 : 0)

  const focusMeta: Record<
    PelagoPrimaryFocus,
    { title: string; desc: string; badge?: string; icon: React.JSX.Element }
  > = {
    both: {
      title: t('ztc.onboarding.focus.bothTitle', 'Both (Teams + Code)'),
      badge: t('ztc.mode.recommended', 'Default'),
      desc: t(
        'ztc.onboarding.focus.bothDesc',
        'Start on Pelago Home with Ask Chief, unified Needs-You inbox, live cards, and quick switch to Code.'
      ),
      icon: <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
    },
    team: {
      title: t('ztc.onboarding.focus.teamTitle', 'Multi-Bot Teams'),
      desc: t(
        'ztc.onboarding.focus.teamDesc',
        'Your Chief of Staff shares out the work among the teams and reports back when it is done. Everyone uses the same team notes.'
      ),
      icon: <Bot className="size-4 shrink-0 text-ztc-chart-3" aria-hidden />
    },
    code: {
      title: t('ztc.onboarding.focus.codeTitle', 'Parallel AI Coding'),
      desc: t(
        'ztc.onboarding.focus.codeDesc',
        'Jump straight into the flat Projects → Sessions workbench (switchable to Worktree tree anytime).'
      ),
      icon: <Code2 className="size-4 shrink-0 text-ztc-chart-2" aria-hidden />
    }
  }

  const handleRadioKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % FOCUS_ORDER.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + FOCUS_ORDER.length) % FOCUS_ORDER.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = FOCUS_ORDER.length - 1
    }
    if (nextIndex === null) {
      return
    }
    event.preventDefault()
    onSelectFocus(FOCUS_ORDER[nextIndex])
    radioRefs.current[nextIndex]?.focus()
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        data-pelago-onboarding-direct-card=""
        className="flex flex-col gap-2.5 rounded-lg border border-primary/30 bg-primary/[0.04] p-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
            <KeyRound className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="font-semibold text-foreground">
              {t('pelago.onboarding.directTitle', 'Built-in Pelago Direct (BYOK / Ollama)')}
            </span>
            {hasReadyFabric ? (
              <Badge variant="success">
                {t('ztc.onboarding.step1.cliCount', '{{count}} ready', {
                  count: readyEngineCount
                })}
              </Badge>
            ) : (
              <Badge variant="secondary">
                {t('ztc.mode.recommended', 'Default')}
              </Badge>
            )}
          </div>
          <Button
            type="button"
            size="xs"
            variant={hasReadyFabric ? 'outline' : 'default'}
            onClick={() => setAddFabricOpen(true)}
          >
            <KeyRound className="size-3" aria-hidden />
            <span>
              {hasReadyFabric
                ? t('pelago.onboarding.addAnotherProvider', 'Add Another Provider')
                : t('pelago.onboarding.connectApiKeyOrOllama', 'Connect API Key / Ollama')}
            </span>
          </Button>
        </div>
        <p className="text-2xs leading-relaxed text-muted-foreground">
          {hasReadyFabric
            ? t(
                'pelago.onboarding.directReadySummary',
                'Model Routing Center is ready. You can add backup API keys, custom endpoints, or local Ollama models anytime.'
              )
            : t(
                'pelago.onboarding.directZeroCliNote',
                'Zero external CLI required — connect an API key or Ollama here or anytime in Settings → Models & Keys.'
              )}
        </p>

        <details
          open={detectedAgents.length > 0 || detectingAgents || detectionFailed}
          data-pelago-onboarding-external-clis=""
          className="border-t border-border/60 pt-2"
        >
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground select-none hover:text-foreground">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Terminal className="size-3 shrink-0" aria-hidden />
              <span>{t('ztc.onboarding.step1.cliTitle', 'Detected Agent CLIs')}</span>
            </span>
            <span aria-live="polite" className="inline-flex items-center gap-1.5">
              {detectingAgents ? (
                <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                  <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
                  <span>{t('ztc.onboarding.step1.cliScanning', 'Scanning…')}</span>
                </span>
              ) : detectionFailed ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={(e) => {
                    e.preventDefault()
                    onRetryDetect()
                  }}
                >
                  <RefreshCw className="size-3" />
                  <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
                </Button>
              ) : detectedAgents.length > 0 ? (
                <Badge variant="secondary">
                  {t('ztc.onboarding.step1.cliCount', '{{count}} ready', {
                    count: readyEngineCount
                  })}
                </Badge>
              ) : (
                <span className="text-3xs text-muted-foreground">
                  {t('pelago.onboarding.externalCliOptional', 'Optional · enable anytime in Settings')}
                </span>
              )}
            </span>
          </summary>

          <div className="mt-2">
            {detectedAgents.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {detectedAgents.slice(0, 8).map((agentId) => (
                  <span
                    key={agentId}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-2xs font-medium text-foreground"
                  >
                    <Check className="size-3 text-ztc-chart-2" aria-hidden />
                    <span>{getAgentLabel(agentId)}</span>
                  </span>
                ))}
                {detectedAgents.length > 8 ? (
                  <span className="inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 text-2xs text-muted-foreground">
                    +{detectedAgents.length - 8}
                  </span>
                ) : null}
              </div>
            ) : !detectingAgents && detectionFailed ? (
              <p className="text-2xs text-muted-foreground">
                {t(
                  'ztc.onboarding.step1.cliScanFailed',
                  'Could not inspect agent CLIs on this host right now. Retry or check your connection in Settings → Agents.'
                )}
              </p>
            ) : !detectingAgents ? (
              <p className="text-2xs text-muted-foreground">
                {t(
                  'ztc.onboarding.step1.cliEmpty',
                  'No external coding CLI detected on PATH. Pelago Direct works out of the box with your API key or Ollama; external CLIs can be opted in anytime under Settings → Agents.'
                )}
              </p>
            ) : null}
          </div>
        </details>
      </div>

      <PelagoModelFabricAddDialog
        open={addFabricOpen}
        initialPresetId="openai"
        existingIds={fabricProviderIds ?? new Set()}
        target={fabricTarget}
        onOpenChange={setAddFabricOpen}
        onPartialSave={() => onFabricProviderAdded?.()}
        onCreated={() => onFabricProviderAdded?.()}
      />

      {!hideLanguageBar ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Globe className="size-3.5 text-muted-foreground" aria-hidden />
            <span>{t('ztc.onboarding.step1.langLabel', 'Interface language')}</span>
          </div>
          <div
            role="group"
            aria-label={t('ztc.onboarding.step1.langLabel', 'Interface language')}
            className="flex flex-wrap items-center gap-1"
          >
            {LANGUAGE_CHOICES.map((choice) => {
              const active = activeLanguage === choice.id
              return (
                <Button
                  key={choice.id}
                  type="button"
                  size="xs"
                  variant={active ? 'secondary' : 'ghost'}
                  aria-pressed={active}
                  onClick={() => onSelectLanguage(choice.id)}
                >
                  {choice.label}
                </Button>
              )
            })}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-foreground">
          {t('ztc.onboarding.step1.focusHeading', 'What is your primary goal?')}
        </p>
        <div
          role="radiogroup"
          aria-label={t('ztc.onboarding.step1.focusHeading', 'What is your primary goal?')}
          className="grid grid-cols-1 gap-2 sm:grid-cols-3"
        >
          {FOCUS_ORDER.map((item, index) => {
            const meta = focusMeta[item]
            const selected = focus === item
            return (
              <button
                key={item}
                ref={(el) => {
                  radioRefs.current[index] = el
                }}
                type="button"
                role="radio"
                tabIndex={selected ? 0 : -1}
                aria-checked={selected}
                onKeyDown={(e) => handleRadioKeyDown(e, index)}
                onClick={() => onSelectFocus(item)}
                className={cn(
                  'flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  selected
                    ? 'border-primary bg-primary/8 text-foreground shadow-xs ring-1 ring-primary/20'
                    : 'border-border bg-card text-foreground hover:bg-accent/50'
                )}
              >
                <span className="flex w-full flex-wrap items-center gap-1.5 text-xs font-semibold">
                  {meta.icon}
                  <span className="min-w-0 flex-1 leading-snug">{meta.title}</span>
                  {meta.badge ? (
                    <span className="shrink-0 rounded-full border border-border bg-background px-1.5 py-0.5 text-3xs font-medium text-foreground">
                      {meta.badge}
                    </span>
                  ) : null}
                </span>
                <span
                  className={cn(
                    'block text-2xs leading-relaxed',
                    selected ? 'text-foreground/80' : 'text-muted-foreground'
                  )}
                >
                  {meta.desc}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
