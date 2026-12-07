// Visual 3-card Quota Bar style selector, visibility timing, and quiet-meta switch for Settings -> Appearance.
import { useRef } from 'react'
import { Check } from 'lucide-react'
import {
  setPelagoExperienceMode,
  usePelagoExperienceMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import {
  SettingsRow,
  SettingsSegmentedControl
} from '@/components/settings/form-controls/SettingsFormControls'
import { SearchableSetting } from '@/components/settings/section-layout/SearchableSetting'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import {
  setPelagoStatusBarQuietMeta,
  setPelagoStatusBarStyle,
  usePelagoStatusBarQuietMeta,
  usePelagoStatusBarStyle,
  type PelagoStatusBarStyle
} from './pelago-atelier-preferences'
import {
  setPelagoShellVariant,
  setPelagoStatusBarMode,
  usePelagoShellVariant,
  usePelagoStatusBarMode,
  type PelagoStatusBarMode
} from './pelago-shell-preferences'

const STYLE_ORDER: readonly PelagoStatusBarStyle[] = ['dock', 'floating', 'compact']

function StyleMiniPreview({ kind, selected }: { kind: PelagoStatusBarStyle; selected: boolean }) {
  return (
    <div
      aria-hidden
      className={cn(
        'relative flex h-16 w-full flex-col justify-end overflow-hidden rounded-lg border bg-sidebar p-1.5',
        selected ? 'border-primary/50' : 'border-border'
      )}
    >
      <div
        className={cn(
          'w-full flex-1 rounded-md border border-border/80 bg-background',
          kind === 'dock' ? 'mb-1.5' : kind === 'compact' ? 'mb-1 rounded-b-none' : ''
        )}
      />
      {kind === 'dock' ? (
        <div className="flex items-center gap-1">
          <span className="h-2.5 w-4 rounded-full bg-primary" />
          <span className="h-2.5 flex-1 rounded-full border border-border bg-card" />
          <span className="h-2.5 flex-1 rounded-full border border-border bg-card" />
          <span className="h-2.5 flex-1 rounded-full border border-border bg-card" />
        </div>
      ) : kind === 'floating' ? (
        <div className="absolute bottom-2.5 left-2.5 flex h-3 w-14 items-center gap-1 rounded-full border border-border bg-card/95 px-1 shadow-xs">
          <span className="size-1.5 rounded-full bg-primary" />
          <span className="h-1 flex-1 rounded-full bg-muted-foreground/45" />
        </div>
      ) : (
        <div className="flex h-2 w-full items-center gap-1 border-t border-border bg-card px-1">
          <span className="h-1 w-10 rounded-full bg-primary/80" />
          <span className="ml-auto h-1 w-4 rounded-full bg-muted-foreground/40" />
        </div>
      )}
    </div>
  )
}

export function PelagoQuotaBarConfigurator(): React.JSX.Element {
  const t = useTranslate()
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])
  const style = usePelagoStatusBarStyle()
  const mode = usePelagoStatusBarMode()
  const quietMeta = usePelagoStatusBarQuietMeta()
  const shellVariant = usePelagoShellVariant()
  const experienceMode = usePelagoExperienceMode()
  const styleAppliesLive = shellVariant === 'company-desk' && experienceMode === 'simple'

  const styleTitle = t('pelago.quotaBar.styleTitle', 'Quota bar style')
  const styleDesc = t(
    'pelago.quotaBar.styleDesc',
    'Choose how the 12-provider model quota strip sits inside Company Desk (dock tray, floating capsule, or compact bar).'
  )
  const modeTitle = t('pelago.statusBarMode.title', 'Model quota status bar')
  const modeDesc = t(
    'pelago.statusBarMode.description',
    'Show remaining quotas for all 12 AI model providers always, only in Projects, or hide behind the sidebar Quotas pill.'
  )
  const quietTitle = t('pelago.quotaBar.quietTitle', 'Collapse idle status items')
  const quietDesc = t(
    'pelago.quotaBar.quietDesc',
    'Hide local host and idle all-clear badges in Dock mode when nothing needs your attention.'
  )

  const handleModeChange = (next: PelagoStatusBarMode) => {
    setPelagoStatusBarMode(next)
    if (next !== 'hidden') {
      if (experienceMode === 'zen') {
        setPelagoExperienceMode('simple')
      }
      if (!useAppStore.getState().statusBarVisible) {
        useAppStore.getState().setStatusBarVisible(true)
      }
    }
  }

  const handleStyleChange = (next: PelagoStatusBarStyle) => {
    setPelagoStatusBarStyle(next)
    if (shellVariant !== 'company-desk') {
      setPelagoShellVariant('company-desk')
    }
    if (experienceMode !== 'simple') {
      setPelagoExperienceMode('simple')
    }
    if (mode === 'hidden') {
      setPelagoStatusBarMode('always')
    }
    if (!useAppStore.getState().statusBarVisible) {
      useAppStore.getState().setStatusBarVisible(true)
    }
  }

  const onRadioKeyDown = (event: React.KeyboardEvent, index: number) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % STYLE_ORDER.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + STYLE_ORDER.length) % STYLE_ORDER.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = STYLE_ORDER.length - 1
    }
    if (nextIndex === null) {
      return
    }
    event.preventDefault()
    handleStyleChange(STYLE_ORDER[nextIndex]!)
    radioRefs.current[nextIndex]?.focus()
  }

  const styleCards: {
    value: PelagoStatusBarStyle
    title: string
    badge: string
  }[] = [
    {
      value: 'dock',
      title: t('pelago.quotaBar.styleDock', 'Capsule Dock'),
      badge: t('pelago.quotaBar.badgeRecommended', 'Default')
    },
    {
      value: 'floating',
      title: t('pelago.quotaBar.styleFloating', 'Floating Pill'),
      badge: t('pelago.quotaBar.badgeCompactHeight', '0px bar')
    },
    {
      value: 'compact',
      title: t('pelago.quotaBar.styleCompact', 'Compact Bar'),
      badge: t('pelago.quotaBar.badgeDense', 'Dense')
    }
  ]

  return (
    <>
      <SearchableSetting
        title={styleTitle}
        description={styleDesc}
        keywords={[
          'quota',
          'dock',
          'floating',
          'capsule',
          'compact',
          'style',
          'status bar',
          '额度',
          '形态',
          '胶囊',
          '悬浮',
          '紧凑',
          '状态栏'
        ]}
      >
        <div className="@container space-y-2.5 py-2">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-foreground">{styleTitle}</div>
            <p className="text-xs text-muted-foreground">{styleDesc}</p>
            {!styleAppliesLive ? (
              <p className="pt-0.5 text-2xs text-muted-foreground">
                {t(
                  'pelago.quotaBar.inactiveHint',
                  'Selecting a style activates Company Desk & Simple mode so changes appear immediately.'
                )}
              </p>
            ) : null}
          </div>
          <div
            role="radiogroup"
            aria-label={styleTitle}
            data-pelago-quota-style-picker=""
            className="grid grid-cols-1 gap-2.5 @md:grid-cols-3"
          >
            {styleCards.map((card, index) => {
              const selected = style === card.value
              return (
                <button
                  key={card.value}
                  ref={(el) => {
                    radioRefs.current[index] = el
                  }}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  data-pelago-quota-style-card={card.value}
                  onClick={() => handleStyleChange(card.value)}
                  onKeyDown={(event) => onRadioKeyDown(event, index)}
                  className={cn(
                    'flex min-w-0 cursor-pointer flex-col gap-2 overflow-hidden rounded-xl border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected
                      ? 'border-primary bg-accent/75 shadow-2xs ring-1 ring-primary/35'
                      : 'border-border bg-card hover:bg-accent/35'
                  )}
                >
                  <div className="relative w-full">
                    <StyleMiniPreview kind={card.value} selected={selected} />
                    <span
                      aria-hidden
                      className={cn(
                        'absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full border',
                        selected
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-foreground/35 bg-card/95'
                      )}
                    >
                      {selected ? <Check className="size-2.5" /> : null}
                    </span>
                  </div>
                  <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-1">
                    <span className="min-w-0 truncate text-xs font-semibold text-foreground">
                      {card.title}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-1.5 py-0.5 text-3xs font-medium',
                        selected
                          ? 'bg-primary/15 text-foreground'
                          : 'border border-border bg-muted/60 text-muted-foreground'
                      )}
                    >
                      {card.badge}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      </SearchableSetting>

      <SearchableSetting
        title={modeTitle}
        description={modeDesc}
        keywords={[
          'status bar',
          'quota',
          'usage',
          'remaining',
          'always',
          'projects',
          'hidden',
          '状态栏',
          '额度',
          '隐藏',
          '始终显示'
        ]}
      >
        <SettingsRow
          label={modeTitle}
          description={modeDesc}
          control={
            <SettingsSegmentedControl<PelagoStatusBarMode>
              ariaLabel={modeTitle}
              value={mode}
              onChange={handleModeChange}
              options={[
                { value: 'always', label: t('pelago.statusBarMode.always', 'Always show') },
                {
                  value: 'projects-only',
                  label: t('pelago.statusBarMode.projectsOnly', 'Projects only')
                },
                { value: 'hidden', label: t('pelago.statusBarMode.hidden', 'Hidden') }
              ]}
            />
          }
        />
      </SearchableSetting>

      <SearchableSetting
        title={quietTitle}
        description={quietDesc}
        keywords={[
          'quiet',
          'ssh',
          'all clear',
          'noise',
          'dock',
          'status bar',
          '折叠',
          '噪点',
          '空闲'
        ]}
      >
        <SettingsRow
          label={quietTitle}
          description={quietDesc}
          control={
            <Switch
              checked={quietMeta}
              disabled={!styleAppliesLive || style !== 'dock'}
              onCheckedChange={setPelagoStatusBarQuietMeta}
              aria-label={quietTitle}
            />
          }
        />
      </SearchableSetting>
    </>
  )
}
