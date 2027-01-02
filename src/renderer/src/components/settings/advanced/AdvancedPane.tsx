import { useRef, useState } from 'react'
import { FileJson, Info, Loader2, RotateCw } from 'lucide-react'
import { isOrcaAccountSelfDeleteAvailable } from '../../../../../shared/orca-profiles/account-deletion'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useOrcaProfileAuthStatusRefresh } from '@/components/orca-profiles/use-orca-profile-auth-status-refresh'
import { useMountedRef } from '@/hooks/useMountedRef'
import { Button } from '../../ui/button'
import { Label } from '../../ui/label'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../ui/tooltip'
import { AdvancedNetworkSettingsSection } from './network/AdvancedNetworkSettingsSection'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { Switch } from '@/components/ui/switch'
import { getAdvancedSearchEntry } from './advanced-search'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { matchesSettingsSearch } from '../search/settings-search'
import { useAppStore } from '../../../store/index'
import { OrcaUninstallSection } from './uninstall/OrcaUninstallSection'
import { PelagoCompanySnapshotDialog } from '@/components/pelago-org/PelagoCompanySnapshotDialog'
import { PelagoDataFolderCard } from './PelagoDataFolderCard'
import { PelagoStorageDiagnosticsCard } from './PelagoStorageDiagnosticsCard'
import { PelagoSupportSettingsCard } from '@/components/pelago-support/PelagoSupportSettingsCard'
import { PelagoWindowsIntegrationCard } from './PelagoWindowsIntegrationCard'
import { ownBotHost } from '@/lib/bot-hosts'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { DeleteAccountSection } from './account-deletion/DeleteAccountSection'

type AdvancedPaneProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function AdvancedPane({ settings, updateSettings }: AdvancedPaneProps): React.JSX.Element {
  const t = useTranslate()
  const searchQuery = useAppStore((s) => s.settingsSearchQuery)
  const authStatus = useAppStore((s) => s.orcaProfileAuthStatus)
  const cloudCompatEnabled = settings.pelagoCloudCompatEnabled === true
  const showWindowsIntegration = isWindowsUserAgent() && !isWebClientLocation()
  const showAccountDeletion =
    cloudCompatEnabled && !isWebClientLocation() && isOrcaAccountSelfDeleteAvailable(authStatus)
  useOrcaProfileAuthStatusRefresh(cloudCompatEnabled)
  const mountedRef = useMountedRef()
  const http1CompatibilityInitialRef = useRef(Boolean(settings.electronHttp1CompatibilityMode))
  const [http1CompatibilityRelaunching, setHttp1CompatibilityRelaunching] = useState(false)
  const [snapshotOpen, setSnapshotOpen] = useState(false)
  const http1CompatibilityEnabled = Boolean(settings.electronHttp1CompatibilityMode)
  const http1CompatibilityRestartRequired =
    http1CompatibilityEnabled !== http1CompatibilityInitialRef.current

  const toggleCloudCompat = (checked: boolean): void => {
    updateSettings({ pelagoCloudCompatEnabled: checked })
  }

  const toggleHttp1CompatibilityMode = (): void => {
    updateSettings({ electronHttp1CompatibilityMode: !http1CompatibilityEnabled })
  }

  const handleHttp1CompatibilityRelaunch = (): void => {
    setHttp1CompatibilityRelaunching(true)
    void window.api.app.relaunch().catch((error) => {
      console.error('[settings] failed to relaunch for HTTP/1.1 compatibility:', error)
      if (mountedRef.current) {
        setHttp1CompatibilityRelaunching(false)
      }
    })
  }

  return (
    <div className="space-y-8">
      <SettingsGroup
        title={t('auto.components.settings.AdvancedPane.8d8d8ac599', 'Compatibility')}
        description={t(
          'auto.components.settings.AdvancedPane.8b7a8df299',
          'Low-level workarounds for support troubleshooting.'
        )}
      >
        <SearchableSetting
          title={getAdvancedSearchEntry().cloudCompatibility.title}
          description={getAdvancedSearchEntry().cloudCompatibility.description}
          keywords={getAdvancedSearchEntry().cloudCompatibility.keywords}
          className="space-y-1.5 py-2.5"
          id="advanced-cloud-compatibility"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-0.5">
              <Label id="advanced-cloud-compatibility-label">
                {t('pelago.settings.cloudCompatTitle', 'Cloud Compatibility')}
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  'pelago.settings.cloudCompatDesc',
                  'Off by default for zero background cloud connections. Enable only if you need legacy cloud relay, connector, push gateway, or plugin marketplace sync. Applies immediately without restart.'
                )}
              </p>
            </div>
            <Switch
              data-pelago-cloud-compat-switch=""
              checked={cloudCompatEnabled}
              onCheckedChange={toggleCloudCompat}
              aria-labelledby="advanced-cloud-compatibility-label"
            />
          </div>
        </SearchableSetting>

        <SearchableSetting
          title={getAdvancedSearchEntry().http1Compatibility.title}
          description={getAdvancedSearchEntry().http1Compatibility.description}
          keywords={getAdvancedSearchEntry().http1Compatibility.keywords}
          className="space-y-2 py-2"
          id="advanced-http1-compatibility"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 shrink">
              <div className="flex items-center gap-1.5">
                <Label id="advanced-http1-compatibility-label">
                  {t('auto.components.settings.AdvancedPane.e9506d3377', 'HTTP/1.1 Compatibility')}
                </Label>
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={t(
                          'auto.components.settings.AdvancedPane.6627e75c92',
                          'Explain HTTP/1.1 compatibility'
                        )}
                        className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        <Info className="size-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={6} className="max-w-[280px]">
                      {t(
                        'auto.components.settings.AdvancedPane.b3ad629640',
                        'Use only when a corporate VPN or proxy breaks update downloads with HTTP/2 protocol errors. It affects all Electron networking after restart.'
                      )}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
            </div>
            <Switch
              checked={http1CompatibilityEnabled}
              onCheckedChange={toggleHttp1CompatibilityMode}
              aria-labelledby="advanced-http1-compatibility-label"
            />
          </div>

          {http1CompatibilityRestartRequired ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-border/50 bg-muted/30 px-3 py-2">
              <div className="min-w-0">
                <p className="text-xs font-medium">
                  {t('auto.components.settings.AdvancedPane.89958d7edf', 'Restart required')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'auto.components.settings.AdvancedPane.87a2cb2ac8',
                    'Pelago applies this networking mode at startup.'
                  )}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={handleHttp1CompatibilityRelaunch}
                disabled={http1CompatibilityRelaunching}
                className="shrink-0"
              >
                {http1CompatibilityRelaunching ? (
                  <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
                ) : (
                  <RotateCw className="size-3.5" />
                )}
                {t('auto.components.settings.AdvancedPane.40b29e0bf3', 'Restart')}
              </Button>
            </div>
          ) : null}
        </SearchableSetting>
      </SettingsGroup>

      <SettingsGroup
        title={t('pelago.snapshot.settingsGroupTitle', 'Company Snapshot')}
        description={t(
          'pelago.snapshot.settingsGroupDesc',
          'Back up or migrate redacted local host company configurations (.pelago.json) without keys, tokens, or private chat history. For remote servers, open Organization → Approval settings.'
        )}
      >
        <SearchableSetting {...getAdvancedSearchEntry().companySnapshot}>
          <div
            data-settings-row=""
            className="flex flex-wrap items-center justify-between gap-4 py-2"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-medium text-foreground">
                {t('pelago.snapshot.sectionTitle', 'Redacted Company Snapshot (.pelago.json)')}
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  'pelago.snapshot.sectionDescLocal',
                  'Export or import local host departments, governance, model overrides, shared SOUL/MEMORY, and event rules without secrets.'
                )}
              </p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => setSnapshotOpen(true)}>
              <FileJson className="size-3.5" aria-hidden />
              <span>{t('pelago.snapshot.openBtn', 'Export / Import')}</span>
            </Button>
          </div>
        </SearchableSetting>
      </SettingsGroup>
      <PelagoCompanySnapshotDialog
        open={snapshotOpen}
        target={ownBotHost().target}
        onOpenChange={setSnapshotOpen}
        onImported={() => emitBotsChangedWindowEvent(ownBotHost().hostId)}
      />

      <SettingsGroup
        title={t('pelago.support.settingsGroupTitle', 'Troubleshooting & diagnostics')}
        description={t(
          'pelago.support.settingsGroupDesc',
          'Describe a problem and the assistant helps you find the cause. It also works offline and without a model.'
        )}
      >
        <SearchableSetting {...getAdvancedSearchEntry().troubleshootingSupport} id="advanced-troubleshooting-support">
          <PelagoSupportSettingsCard />
        </SearchableSetting>
      </SettingsGroup>

      <SettingsGroup
        title={t('pelago.storage.settingsGroupTitle', 'Storage & Data')}
        description={t(
          'pelago.storage.settingsGroupDesc',
          'See how much disk space Pelago\'s records, search index and model usage history take on this computer, and free unused space safely.'
        )}
      >
        <SearchableSetting {...getAdvancedSearchEntry().storageReclaim} id="advanced-storage-reclaim">
          <PelagoStorageDiagnosticsCard />
          <PelagoDataFolderCard />
        </SearchableSetting>
      </SettingsGroup>

      {showWindowsIntegration ? (
        <SettingsGroup
          title={t('pelago.windowsIntegration.settingsGroupTitle', 'Windows Integration')}
          description={t(
            'pelago.windowsIntegration.settingsGroupDesc',
            'Optional per-user Windows Explorer integration without administrator privileges.'
          )}
        >
          <SearchableSetting
            {...getAdvancedSearchEntry().windowsExplorerContextMenu}
            id="advanced-windows-explorer-context-menu"
          >
            <PelagoWindowsIntegrationCard />
          </SearchableSetting>
        </SettingsGroup>
      ) : null}

      <SettingsGroup
        title={t('auto.components.settings.AdvancedPane.network', 'Network')}
        description={t(
          'auto.components.settings.AdvancedPane.networkDescription',
          'App-level network routing for proxies and corporate environments.'
        )}
      >
        <AdvancedNetworkSettingsSection settings={settings} updateSettings={updateSettings} />
      </SettingsGroup>

      {/* Hidden, not unmounted, so filtering mid-run keeps the run's progress. */}
      <SettingsGroup
        id="advanced-uninstall"
        title={t('settings.uninstall.groupTitle', 'Uninstall')}
        className={
          matchesSettingsSearch(searchQuery, [getAdvancedSearchEntry().uninstall])
            ? undefined
            : 'hidden'
        }
      >
        <OrcaUninstallSection />
      </SettingsGroup>

      {showAccountDeletion ? (
        <SettingsGroup
          id="advanced-orca-account"
          title={t('settings.deleteAccount.groupTitle', 'Cloud account')}
          className={
            matchesSettingsSearch(searchQuery, [getAdvancedSearchEntry().deleteAccount])
              ? undefined
              : 'hidden'
          }
        >
          <DeleteAccountSection />
        </SettingsGroup>
      ) : null}
    </div>
  )
}
