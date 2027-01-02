import { PelagoPageTabs } from '@/pelago-shell/PelagoPageTabs'
import { useAppStore } from '@/store/index'
import { PluginsSettingsSection } from './list/PluginsSettingsSection'

/** The Plugins tab of "Models & Tools": Settings > Plugins' content in the rail-page frame. */
export default function PluginsPage(): React.JSX.Element | null {
  const settings = useAppStore((s) => s.settings)
  const updateSettingsOrThrow = useAppStore((s) => s.updateSettingsOrThrow)
  const closePluginsPage = useAppStore((s) => s.closePluginsPage)
  if (!settings) {
    return null
  }
  return (
    <div className="flex h-full min-h-0 flex-col [--rail-page-gutter:24px]">
      <PelagoPageTabs />
      <div className="min-h-0 flex-1">
        <PluginsSettingsSection
          mounted
          settings={settings}
          updateSettings={updateSettingsOrThrow}
          railPage={{ onClose: closePluginsPage }}
        />
      </div>
    </div>
  )
}
