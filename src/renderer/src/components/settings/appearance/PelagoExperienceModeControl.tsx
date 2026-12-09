// Settings selector for Pelago's Two-Tier Experience Switch (Company Mode vs Engineering Mode) plus independent Zen Focus.
import { useRef, type KeyboardEvent } from 'react'
import { Focus, Layers, Sparkles } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  setPelagoWorkspaceTier,
  togglePelagoZenMode,
  usePelagoExperienceMode,
  usePelagoWorkspaceTier,
  type PelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { Switch } from '@/components/ui/switch'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'

const TIER_ORDER: readonly PelagoWorkspaceTier[] = ['simple', 'pro']

export function getPelagoExperienceModeSearchEntry(t: Translate = translate) {
  return {
    title: t('ztc.mode.groupTitle', 'Experience mode'),
    description: t(
      'ztc.mode.groupDesc',
      'Switch between lean Company Mode and full Engineering Mode without losing any capability.'
    ),
    keywords: [
      'company',
      'engineering',
      'lean',
      'simple',
      'pro',
      'zen',
      'mode',
      'focus',
      'status bar',
      'worktree',
      '公司模式',
      '工程模式',
      '精简模式',
      '简洁模式',
      '专业模式',
      '禅模式',
      '专注模式',
      '状态栏',
      '体验模式',
      '精簡模式',
      '簡潔模式',
      '專業模式',
      '禪模式',
      '專注模式',
      '狀態列',
      '體驗模式'
    ]
  }
}

export function PelagoExperienceModeControl(): React.JSX.Element {
  const t = useTranslate()
  const isZen = usePelagoExperienceMode() === 'zen'
  const activeTier = usePelagoWorkspaceTier()
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])

  const options: Record<
    PelagoWorkspaceTier,
    { label: string; badge?: string; desc: string; icon: React.JSX.Element }
  > = {
    simple: {
      label: t('ztc.mode.simpleTitle', 'Company Mode'),
      badge: t('ztc.mode.recommended', 'Default'),
      desc: t(
        'ztc.mode.simpleDesc',
        'Focused Company Desk for Employees, Briefing, Shared Brain, and IM Bridge with a clean 3-pill quota dock.'
      ),
      icon: <Sparkles className="size-3.5 shrink-0" aria-hidden />
    },
    pro: {
      label: t('ztc.mode.proTitle', 'Engineering Mode'),
      desc: t(
        'ztc.mode.proDesc',
        'Full Git & Worktree sidebar tree, all IDE Settings sections, right sidebar tools, and all status bar monitors.'
      ),
      icon: <Layers className="size-3.5 shrink-0" aria-hidden />
    }
  }

  const handleRadioKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % TIER_ORDER.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + TIER_ORDER.length) % TIER_ORDER.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = TIER_ORDER.length - 1
    }
    if (nextIndex === null) {
      return
    }
    event.preventDefault()
    const nextTier = TIER_ORDER[nextIndex]
    if (nextTier !== activeTier) {
      setPelagoWorkspaceTier(nextTier)
    }
    radioRefs.current[nextIndex]?.focus()
  }

  const groupTitle = t('ztc.mode.groupTitle', 'Experience mode')
  const groupDesc = t(
    'ztc.mode.groupDesc',
    'Switch between lean Company Mode and full Engineering Mode without losing any capability.'
  )

  return (
    <SettingsGroup title={groupTitle} description={groupDesc}>
      <SearchableSetting
        title={groupTitle}
        description={groupDesc}
        keywords={getPelagoExperienceModeSearchEntry(t).keywords}
        className="space-y-3 py-3.5"
      >
        <div
          role="radiogroup"
          aria-label={groupTitle}
          data-pelago-experience-mode-picker=""
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        >
          {TIER_ORDER.map((tier, index) => {
            const opt = options[tier]
            const selected = activeTier === tier
            return (
              <button
                key={tier}
                ref={(el) => {
                  radioRefs.current[index] = el
                }}
                type="button"
                role="radio"
                tabIndex={selected ? 0 : -1}
                aria-checked={selected}
                data-pelago-mode-option={tier}
                onKeyDown={(event) => handleRadioKeyDown(event, index)}
                onClick={() => {
                  if (tier !== activeTier) {
                    setPelagoWorkspaceTier(tier)
                  }
                }}
                className={cn(
                  'flex flex-col items-start gap-1.5 rounded-lg border px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  selected
                    ? 'border-foreground/45 bg-accent text-accent-foreground shadow-xs ring-1 ring-foreground/15'
                    : 'border-border bg-background text-foreground hover:bg-accent/50'
                )}
              >
                <div className="flex w-full items-center gap-1.5 text-sm font-medium">
                  {opt.icon}
                  <span className="truncate">{opt.label}</span>
                  {opt.badge ? (
                    <span className="ml-auto shrink-0 rounded-full border border-border bg-background px-1.5 py-0.5 text-2xs font-medium text-foreground">
                      {opt.badge}
                    </span>
                  ) : null}
                </div>
                <p
                  className={cn(
                    'text-xs leading-relaxed',
                    selected ? 'text-accent-foreground/80' : 'text-muted-foreground'
                  )}
                >
                  {opt.desc}
                </p>
              </button>
            )
          })}
        </div>

        <div
          data-pelago-zen-focus-row=""
          className="flex items-center justify-between gap-4 rounded-lg border border-border/80 bg-muted/20 px-3 py-2.5"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <Focus className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-medium text-foreground">
                {t('ztc.mode.zenTitle', 'Zen Focus')}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  'ztc.mode.zenDesc',
                  'Viewport focus only: hides the sidebar and status bar without changing your Company or Engineering tier.'
                )}
              </p>
            </div>
          </div>
          <Switch
            checked={isZen}
            onCheckedChange={() => togglePelagoZenMode()}
            aria-label={t('ztc.mode.zenTitle', 'Zen Focus')}
          />
        </div>
      </SearchableSetting>
    </SettingsGroup>
  )
}
