// Settings UI section for Global Floating Quick Chat ("Ask Chief"), Foreground Context opt-in, and PiP Monitor.
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import {
  DEFAULT_QUICK_CHAT_SHORTCUT,
  type QuickChatShortcutStatus
} from '../../../../../shared/window-surfaces/quick-chat-types'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'

const SHORTCUT_PRESETS = [
  'CommandOrControl+Shift+Space',
  'CommandOrControl+Alt+Space',
  'Alt+Shift+Space'
] as const

export function GeneralQuickChatSection({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const enabled = settings.quickChatEnabled !== false
  const currentShortcut = settings.quickChatShortcut || DEFAULT_QUICK_CHAT_SHORTCUT
  const foregroundOptIn = settings.quickChatForegroundContextEnabled === true
  const pipEnabled = settings.pipMonitorEnabled !== false
  const [shortcutDraftOverride, setShortcutDraftOverride] = useState<string | null>(null)
  const shortcutDraft = shortcutDraftOverride ?? currentShortcut
  const [status, setStatus] = useState<QuickChatShortcutStatus | null>(null)

  useEffect(() => {
    let active = true
    void window.api.quickChat
      ?.getShortcutStatus()
      .then((next) => {
        if (active) {
          setStatus(next)
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [enabled, currentShortcut])

  const applyShortcut = (nextValue: string): void => {
    const trimmed = nextValue.trim()
    setShortcutDraftOverride(null)
    if (!trimmed) {
      return
    }
    updateSettings({ quickChatShortcut: trimmed })
  }

  return (
    <SettingsGroup
      title={t('pelago.settings.quickChat.sectionTitle', 'Quick Chat & Agent Monitor')}
    >
      <SearchableSetting
        title={t('pelago.settings.quickChat.enableTitle', 'Global Quick Chat (Ask Chief)')}
        description={t(
          'pelago.settings.quickChat.enableDesc',
          'Summon a floating Ask Chief bar from anywhere using a global keyboard shortcut.'
        )}
        keywords={['quick chat', 'ask chief', 'global shortcut', 'floating', 'spotlight']}
      >
        <SettingsSwitchRow
          label={t('pelago.settings.quickChat.enableTitle', 'Global Quick Chat (Ask Chief)')}
          description={t(
            'pelago.settings.quickChat.enableDesc',
            'Summon a floating Ask Chief bar from anywhere using a global keyboard shortcut.'
          )}
          checked={enabled}
          onChange={() => updateSettings({ quickChatEnabled: !enabled })}
        />
      </SearchableSetting>

      {enabled ? (
        <SearchableSetting
          title={t('pelago.settings.quickChat.shortcutTitle', 'Global Quick Chat shortcut')}
          description={t(
            'pelago.settings.quickChat.shortcutDesc',
            'Electron accelerator (e.g. CommandOrControl+Shift+Space). Conflicts are never overwritten.'
          )}
          keywords={['shortcut', 'hotkey', 'accelerator', 'quick chat']}
        >
          <div className="flex flex-col gap-2 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">
                  {t('pelago.settings.quickChat.shortcutTitle', 'Global Quick Chat shortcut')}
                </div>
                <div className="text-xs text-muted-foreground">
                  {status && !status.registered && status.conflictReason
                    ? t(
                        'pelago.settings.quickChat.shortcutConflict',
                        'Shortcut unavailable or already claimed by another app — try another preset.'
                      )
                    : t(
                        'pelago.settings.quickChat.shortcutDesc',
                        'Electron accelerator (e.g. CommandOrControl+Shift+Space). Conflicts are never overwritten.'
                      )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={shortcutDraft}
                  onChange={(event) => setShortcutDraftOverride(event.target.value)}
                  onBlur={() => applyShortcut(shortcutDraft)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      applyShortcut(shortcutDraft)
                    }
                  }}
                  aria-label={t(
                    'pelago.settings.quickChat.shortcutTitle',
                    'Global Quick Chat shortcut'
                  )}
                  className="h-8 w-56 rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => void window.api.quickChat?.open()}
                >
                  {t('pelago.settings.quickChat.openNow', 'Open')}
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {SHORTCUT_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  size="xs"
                  variant={currentShortcut === preset ? 'secondary' : 'ghost'}
                  onClick={() => applyShortcut(preset)}
                >
                  {preset}
                </Button>
              ))}
            </div>
          </div>
        </SearchableSetting>
      ) : null}

      <SearchableSetting
        title={t(
          'pelago.settings.quickChat.foregroundContextTitle',
          'Include active window title chip (opt-in)'
        )}
        description={t(
          'pelago.settings.quickChat.foregroundContextDesc',
          'Disabled by default for privacy. When enabled, captures only the active app name and window title as a removable chip — never screen recording.'
        )}
        keywords={['privacy', 'foreground', 'context chip', 'window title', 'quick chat']}
      >
        <SettingsSwitchRow
          label={t(
            'pelago.settings.quickChat.foregroundContextTitle',
            'Include active window title chip (opt-in)'
          )}
          description={t(
            'pelago.settings.quickChat.foregroundContextDesc',
            'Disabled by default for privacy. When enabled, captures only the active app name and window title as a removable chip — never screen recording.'
          )}
          checked={foregroundOptIn}
          onChange={() =>
            updateSettings({ quickChatForegroundContextEnabled: !foregroundOptIn })
          }
        />
      </SearchableSetting>

      <SearchableSetting
        title={t('pelago.settings.pip.enableTitle', 'Non-stealing PiP employee monitor')}
        description={t(
          'pelago.settings.pip.enableDesc',
          'Show compact bottom-right live previews with Emergency Stop and Take Over controls while an AI employee automates a browser or desktop task.'
        )}
        keywords={['pip', 'picture in picture', 'monitor', 'emergency stop', 'takeover']}
      >
        <SettingsSwitchRow
          label={t('pelago.settings.pip.enableTitle', 'Non-stealing PiP employee monitor')}
          description={t(
            'pelago.settings.pip.enableDesc',
            'Show compact bottom-right live previews with Emergency Stop and Take Over controls while an AI employee automates a browser or desktop task.'
          )}
          checked={pipEnabled}
          onChange={() => updateSettings({ pipMonitorEnabled: !pipEnabled })}
        />
      </SearchableSetting>
    </SettingsGroup>
  )
}
