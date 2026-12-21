// Step 1 of Pelago's unified 4-step onboarding wizard: instant visual theme & language picker (built-in Nebula Aura Light/Violet + optional variants).
import { useMemo, useRef, type KeyboardEvent } from 'react'
import { Check, Globe, Monitor, Palette } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useSystemPrefersDark } from '@/hooks/theme/use-system-prefers-dark'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { usePluginTerminalThemes, usePluginThemes } from '@/store/plugins/appearance/plugin-themes'
import {
  UI_LANGUAGE_CHINESE,
  UI_LANGUAGE_CHINESE_TRADITIONAL,
  UI_LANGUAGE_ENGLISH,
  UI_LANGUAGE_SYSTEM,
  type BuiltInUiLanguage
} from '../../../../shared/i18n/ui-language'
import { MATCH_TERMINAL_APP_THEME } from '../../../../shared/plugins/appearance/plugin-theme-settings'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import {
  buildThemeLooks,
  builtInThemeLookId,
  type ThemeLook,
  type ThemeLookBase
} from '../onboarding/onboarding-theme-looks'
import {
  selectedThemeLookId,
  themeLookSettingsUpdate,
  type ThemeLookSettings
} from '../onboarding/onboarding-theme-look-settings'

const NEBULA_PLUGIN_KEY = 'stablyai.orca-nebula-aura-theme'
const BUILT_IN_NEBULA_SLUGS = new Set(['nebula-aura-light', 'nebula-aura-violet'])
const NEBULA_ORDER: readonly string[] = ['nebula-aura-dark', 'nebula-aura-midnight']
const FALLBACK_BUILTIN_PALETTES: readonly string[] = [
  'Catppuccin Latte',
  'Rose Pine Dawn',
  'Catppuccin Mocha',
  'Tokyo Night'
]

const LANGUAGE_CHOICES: readonly { id: BuiltInUiLanguage; label: string }[] = [
  { id: UI_LANGUAGE_CHINESE, label: '简体中文' },
  { id: UI_LANGUAGE_CHINESE_TRADITIONAL, label: '繁體中文' },
  { id: UI_LANGUAGE_ENGLISH, label: 'English' }
]

function isBuiltInNebulaVariant(id: string): boolean {
  for (const slug of BUILT_IN_NEBULA_SLUGS) {
    if (id === slug || id.endsWith(`:${slug}`) || id.endsWith(`/${slug}`)) {
      return true
    }
  }
  return false
}

function nebulaSortRank(id: string): number {
  const idx = NEBULA_ORDER.findIndex(
    (slug) => id === slug || id.endsWith(`:${slug}`) || id.endsWith(`/${slug}`)
  )
  return idx === -1 ? 99 : idx
}

export function resolveActiveThemeSummaryLabel(
  settings: GlobalSettings | null,
  t: ReturnType<typeof useTranslate>,
  pluginThemes: readonly { id: string; label: string }[],
  systemPrefersDark: boolean
): string {
  if (!settings) {
    return t('ztc.onboarding.theme.pelagoIvory', 'Nebula Aura Light')
  }
  const prefersDark =
    settings.theme === 'dark' || (settings.theme === 'system' && systemPrefersDark)
  const activePluginId = prefersDark ? settings.pluginAppThemeDark : settings.pluginAppThemeLight
  if (activePluginId === MATCH_TERMINAL_APP_THEME) {
    return prefersDark || !settings.terminalUseSeparateLightTheme
      ? settings.terminalThemeDark
      : settings.terminalThemeLight
  }
  if (activePluginId) {
    const match = pluginThemes.find((item) => item.id === activePluginId)
    if (match) {
      return match.label
    }
  }
  return prefersDark
    ? t('ztc.onboarding.theme.pelagoSlate', 'Nebula Aura Violet')
    : t('ztc.onboarding.theme.pelagoIvory', 'Nebula Aura Light')
}

export function PelagoWelcomeThemeStep({
  settings,
  baseline,
  busy,
  onApplySettings,
  onSelectLanguage
}: {
  settings: GlobalSettings | null
  baseline: ThemeLookSettings | null
  busy: boolean
  onApplySettings: (patch: Partial<GlobalSettings>) => void
  onSelectLanguage: (lang: BuiltInUiLanguage) => void
}): React.JSX.Element {
  const t = useTranslate()
  const pluginThemes = usePluginThemes()
  const pluginTerminalThemes = usePluginTerminalThemes()
  const systemPrefersDark = useSystemPrefersDark()
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([])

  const activeLanguage =
    !settings?.uiLanguage || settings.uiLanguage === UI_LANGUAGE_SYSTEM
      ? i18n.language
      : settings.uiLanguage

  const { curatedLooks, hasNebulaLooks } = useMemo<{
    curatedLooks: ThemeLook[]
    hasNebulaLooks: boolean
  }>(() => {
    if (!settings) {
      return { curatedLooks: [], hasNebulaLooks: false }
    }
    const lookBaseline: GlobalSettings = baseline ? { ...settings, ...baseline } : settings
    const labels = {
      orca: t('ztc.onboarding.theme.sourceSignature', 'Pelago Default'),
      community: t('components.onboarding.theme.looks.sourceCommunity', 'Terminal palette'),
      builtIn: (base: ThemeLookBase) =>
        base === 'dark'
          ? t('ztc.onboarding.theme.pelagoSlate', 'Nebula Aura Violet')
          : t('ztc.onboarding.theme.pelagoIvory', 'Nebula Aura Light')
    }
    const lightLooks = buildThemeLooks(
      { base: 'light', pluginThemes, pluginTerminalThemes, baseline: lookBaseline, labels },
      t
    )
    const darkLooks = buildThemeLooks(
      { base: 'dark', pluginThemes, pluginTerminalThemes, baseline: lookBaseline, labels },
      t
    )
    const builtInLight = lightLooks.find((l) => l.id === builtInThemeLookId('light'))
    const builtInDark = darkLooks.find((l) => l.id === builtInThemeLookId('dark'))
    // Exclude Light & Violet from plugin cards since both are built into Pelago as defaults.
    const nebulaLooks = [...lightLooks, ...darkLooks]
      .filter(
        (l) =>
          l.kind === 'plugin' &&
          l.theme.pluginKey === NEBULA_PLUGIN_KEY &&
          !isBuiltInNebulaVariant(l.id)
      )
      .toSorted((a, b) => nebulaSortRank(a.id) - nebulaSortRank(b.id))
    const fallbackPalettes =
      nebulaLooks.length > 0
        ? []
        : FALLBACK_BUILTIN_PALETTES.map((name) =>
            [...lightLooks, ...darkLooks].find(
              (l) => l.kind === 'terminal' && l.terminalThemeName === name
            )
          ).filter((entry): entry is ThemeLook => entry !== undefined)
    const looks = [
      builtInLight,
      builtInDark,
      ...(nebulaLooks.length > 0 ? nebulaLooks : fallbackPalettes)
    ].filter((entry): entry is ThemeLook => entry !== undefined)
    return { curatedLooks: looks, hasNebulaLooks: nebulaLooks.length > 0 }
  }, [baseline, pluginTerminalThemes, pluginThemes, settings, t])

  const effectiveBase: ThemeLookBase =
    settings?.theme === 'dark' || (settings?.theme === 'system' && systemPrefersDark)
      ? 'dark'
      : 'light'

  const activeId = useMemo(() => {
    if (!settings) {
      return null
    }
    const slotLooks = curatedLooks.filter((l) => l.base === effectiveBase)
    return selectedThemeLookId(settings, effectiveBase, slotLooks)
  }, [curatedLooks, effectiveBase, settings])

  const applyLook = (look: ThemeLook) => {
    if (!settings || !baseline || busy) {
      return
    }
    const patch = themeLookSettingsUpdate(look, settings, baseline, pluginTerminalThemes)
    onApplySettings({ ...patch, theme: look.base })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (curatedLooks.length === 0) {
      return
    }
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % curatedLooks.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + curatedLooks.length) % curatedLooks.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = curatedLooks.length - 1
    }
    if (nextIndex === null) {
      return
    }
    event.preventDefault()
    applyLook(curatedLooks[nextIndex]!)
    radioRefs.current[nextIndex]?.focus()
  }

  return (
    <div className="flex flex-col gap-3.5">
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
                disabled={busy}
                onClick={() => onSelectLanguage(choice.id)}
              >
                {choice.label}
              </Button>
            )
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Palette className="size-3.5 text-primary" aria-hidden />
          <span>{t('ztc.onboarding.theme.heading', 'Choose your workspace theme')}</span>
        </div>
        {settings ? (
          <Button
            type="button"
            size="xs"
            variant={settings.theme === 'system' ? 'secondary' : 'ghost'}
            aria-pressed={settings.theme === 'system'}
            disabled={busy}
            onClick={() =>
              onApplySettings({ theme: settings.theme === 'system' ? effectiveBase : 'system' })
            }
          >
            <Monitor className="size-3" aria-hidden />
            <span>{t('ztc.onboarding.theme.followSystem', 'Follow System')}</span>
          </Button>
        ) : null}
      </div>

      <div
        role="radiogroup"
        aria-label={t('ztc.onboarding.theme.heading', 'Choose your workspace theme')}
        className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3"
      >
        {curatedLooks.map((look, index) => {
          const selected = activeId === look.id
          const tabStop = selected || (activeId === null && index === 0)
          const p = look.palette
          return (
            <button
              key={look.id}
              ref={(el) => {
                radioRefs.current[index] = el
              }}
              type="button"
              role="radio"
              tabIndex={tabStop ? 0 : -1}
              aria-checked={selected}
              disabled={busy}
              onKeyDown={(e) => handleKeyDown(e, index)}
              onClick={() => applyLook(look)}
              className={cn(
                'flex flex-col gap-2 rounded-xl border p-2.5 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                selected
                  ? 'border-primary bg-accent/55 shadow-xs ring-1 ring-primary/35'
                  : 'border-border bg-card hover:border-foreground/25 hover:bg-accent/30'
              )}
            >
              <span
                className="flex h-16 w-full overflow-hidden rounded-lg border"
                style={{ backgroundColor: p.background, borderColor: p.border }}
                aria-hidden
              >
                <span
                  className="flex w-7 shrink-0 flex-col gap-1.5 border-r p-1.5"
                  style={{ backgroundColor: p.sidebar, borderColor: p.border }}
                >
                  <span className="h-1.5 w-3 rounded-full" style={{ backgroundColor: p.primary }} />
                  <span
                    className="h-1 w-4 rounded-full opacity-40"
                    style={{ backgroundColor: p.mutedForeground }}
                  />
                  <span
                    className="h-1 w-3 rounded-full opacity-30"
                    style={{ backgroundColor: p.mutedForeground }}
                  />
                </span>
                <span className="flex flex-1 flex-col justify-between p-2">
                  <span className="flex items-center justify-between gap-1">
                    <span
                      className="h-1.5 w-12 rounded-full"
                      style={{ backgroundColor: p.foreground, opacity: 0.85 }}
                    />
                    <span
                      className="h-2.5 w-6 rounded-full"
                      style={{ backgroundColor: p.primary }}
                    />
                  </span>
                  <span className="grid grid-cols-3 gap-1">
                    <span
                      className="col-span-2 h-5 rounded-sm border"
                      style={{ backgroundColor: p.accent, borderColor: p.border }}
                    />
                    <span
                      className="h-5 rounded-sm border"
                      style={{ backgroundColor: p.sidebar, borderColor: p.border }}
                    />
                  </span>
                </span>
              </span>

              <span className="flex w-full items-start justify-between gap-1.5">
                <span className="block min-w-0">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <span className="truncate">{look.label}</span>
                  </span>
                  <span className="block truncate text-3xs text-muted-foreground">
                    {look.kind === 'built-in'
                      ? t('ztc.onboarding.theme.sourceSignature', 'Pelago Default')
                      : look.source}
                  </span>
                </span>
                {selected ? (
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <Check className="size-3" aria-hidden />
                  </span>
                ) : (
                  <Badge variant="outline">
                    {look.base === 'dark'
                      ? t('ztc.onboarding.theme.modeDark', 'Dark')
                      : t('ztc.onboarding.theme.modeLight', 'Light')}
                  </Badge>
                )}
              </span>
            </button>
          )
        })}
      </div>

      <p className="text-2xs text-muted-foreground">
        {hasNebulaLooks
          ? t(
              'ztc.onboarding.theme.hint',
              'Nebula Aura Light and Violet are built in as Pelago’s default themes, with optional bundled Dark and Midnight variants. Customize anytime in Settings → Appearance.'
            )
          : t(
              'pelago.onboarding.theme.hintBuiltIn',
              'Nebula Aura Light and Violet are built in as Pelago’s default light and dark themes — no plugin marketplace required. Customize anytime in Settings → Appearance.'
            )}
      </p>
    </div>
  )
}
