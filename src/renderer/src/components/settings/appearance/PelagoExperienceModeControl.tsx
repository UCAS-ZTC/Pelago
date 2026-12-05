// Settings selector for Pelago progressive-disclosure experience modes (Simple / Pro / Zen).
import { useRef, type KeyboardEvent } from 'react'
import { Focus, Layers, Sparkles } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  setPelagoExperienceMode,
  usePelagoExperienceMode,
  type PelagoExperienceMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'

const MODE_ORDER: readonly PelagoExperienceMode[] = ['simple', 'pro', 'zen']

export function getPelagoExperienceModeSearchEntry(t: Translate = translate) {
  return {
    title: t('ztc.mode.groupTitle', 'Experience mode'),
    description: t('ztc.mode.groupDesc', 'Adjust interface density without removing any features.'),
    keywords: [
      'simple',
      'pro',
      'zen',
      'mode',
      'focus',
      'status bar',
      'worktree',
      '简洁模式',
      '专业模式',
      '禅模式',
      '专注模式',
      '状态栏',
      '体验模式',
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
  const activeMode = usePelagoExperienceMode()
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])

  const options: Record<
    PelagoExperienceMode,
    { label: string; badge?: string; desc: string; icon: React.JSX.Element }
  > = {
    simple: {
      label: t('ztc.mode.simpleTitle', 'Simple'),
      badge: t('ztc.mode.recommended', 'Default'),
      desc: t(
        'ztc.mode.simpleDesc',
        'Flat Projects → Sessions sidebar and a serene 3-pill status bar. All capabilities stay 100% available.'
      ),
      icon: <Sparkles className="size-3.5 shrink-0" aria-hidden />
    },
    pro: {
      label: t('ztc.mode.proTitle', 'Pro'),
      desc: t(
        'ztc.mode.proDesc',
        'Full multi-Worktree tree, sidebar options, and all customizable status bar monitors.'
      ),
      icon: <Layers className="size-3.5 shrink-0" aria-hidden />
    },
    zen: {
      label: t('ztc.mode.zenTitle', 'Zen Focus'),
      desc: t(
        'ztc.mode.zenDesc',
        'Hides the navigation rail, sidebar, and status bar for distraction-free focus. Exit anytime from the bottom-right pill or Command Palette.'
      ),
      icon: <Focus className="size-3.5 shrink-0" aria-hidden />
    }
  }

  const handleRadioKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % MODE_ORDER.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + MODE_ORDER.length) % MODE_ORDER.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = MODE_ORDER.length - 1
    }
    if (nextIndex === null) {
      return
    }
    event.preventDefault()
    setPelagoExperienceMode(MODE_ORDER[nextIndex])
    radioRefs.current[nextIndex]?.focus()
  }

  return (
    <SettingsGroup
      title={t('ztc.mode.groupTitle', 'Experience mode')}
      description={t(
        'ztc.mode.groupDesc',
        'Adjust interface density without removing any features.'
      )}
    >
      <SearchableSetting
        title={t('ztc.mode.groupTitle', 'Experience mode')}
        description={t(
          'ztc.mode.groupDesc',
          'Adjust interface density without removing any features.'
        )}
        keywords={getPelagoExperienceModeSearchEntry(t).keywords}
        className="py-3.5"
      >
        <div
          role="radiogroup"
          aria-label={t('ztc.mode.groupTitle', 'Experience mode')}
          data-pelago-experience-mode-picker=""
          className="grid grid-cols-1 gap-2 sm:grid-cols-3"
        >
          {MODE_ORDER.map((mode, index) => {
            const opt = options[mode]
            const selected = activeMode === mode
            return (
              <button
                key={mode}
                ref={(el) => {
                  radioRefs.current[index] = el
                }}
                type="button"
                role="radio"
                tabIndex={selected ? 0 : -1}
                aria-checked={selected}
                onKeyDown={(event) => handleRadioKeyDown(event, index)}
                onClick={() => setPelagoExperienceMode(mode)}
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
      </SearchableSetting>
    </SettingsGroup>
  )
}
