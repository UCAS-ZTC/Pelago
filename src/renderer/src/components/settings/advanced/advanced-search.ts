import type { SettingsSearchEntry } from '../search/settings-search'
import { getAdvancedNetworkSearchEntries } from './network/advanced-network-search'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getAdvancedSearchEntry = createLocalizedCatalog(
  () =>
    ({
      cloudCompatibility: {
        title: translate('pelago.settings.cloudCompatTitle', 'Cloud Compatibility'),
        description: translate(
          'pelago.settings.cloudCompatDesc',
          'Off by default for zero background cloud connections. Enable only if you need legacy cloud relay, connector, push gateway, or plugin marketplace sync. Applies immediately without restart.'
        ),
        keywords: [
          'cloud',
          'compatibility',
          'relay',
          'connector',
          'push',
          'marketplace',
          'offline',
          'slim',
          '云端兼容',
          '中继',
          '推送',
          '插件市场',
          '雲端相容',
          '中繼',
          '推播',
          '外掛市集'
        ]
      },
      http1Compatibility: {
        title: translate(
          'auto.components.settings.advanced.search.11eea3da72',
          'HTTP/1.1 Compatibility'
        ),
        description: translate(
          'auto.components.settings.advanced.search.585f56fae0',
          'Use HTTP/1.1 for Electron networking when HTTP/2 fails behind a proxy.'
        ),
        keywords: [
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.e04e9db503',
            'advanced'
          ),
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.2b4d26d11e',
            'networking'
          ),
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.4d44352eea',
            'network'
          ),
          ...translateSearchKeyword('auto.components.settings.advanced.search.48a1c8f534', 'http'),
          ...translateSearchKeyword('auto.components.settings.advanced.search.4b4ae4345a', 'http2'),
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.a0f71bd909',
            'http/2'
          ),
          ...translateSearchKeyword('auto.components.settings.advanced.search.f8ff125ebe', 'http1'),
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.621233008b',
            'http/1.1'
          ),
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.65bf6af262',
            'compatibility'
          ),
          ...translateSearchKeyword('auto.components.settings.advanced.search.f98a60af11', 'proxy'),
          ...translateSearchKeyword('auto.components.settings.advanced.search.4383251647', 'vpn'),
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.79e0947e95',
            'support'
          ),
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.6576fce4d2',
            'troubleshooting'
          ),
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.e61ed8ab33',
            'updates'
          ),
          ...translateSearchKeyword(
            'auto.components.settings.advanced.search.a7002e1ac4',
            'updater'
          )
        ]
      },
      companySnapshot: {
        title: translate('pelago.snapshot.settingsGroupTitle', 'Company Snapshot'),
        description: translate(
          'pelago.snapshot.settingsGroupDesc',
          'Back up or migrate redacted local host company configurations (.pelago.json) without keys, tokens, or private chat history. For remote servers, open Organization → Approval settings.'
        ),
        keywords: [
          ...translateSearchKeyword('pelago.snapshot.keywords.snapshot', 'snapshot'),
          ...translateSearchKeyword('pelago.snapshot.keywords.export', 'export'),
          ...translateSearchKeyword('pelago.snapshot.keywords.import', 'import'),
          ...translateSearchKeyword('pelago.snapshot.keywords.backup', 'backup'),
          ...translateSearchKeyword('pelago.snapshot.keywords.pelagoJson', '.pelago.json')
        ]
      },
      troubleshootingSupport: {
        title: translate('pelago.support.settingsGroupTitle', 'Troubleshooting & diagnostics'),
        description: translate(
          'pelago.support.settingsGroupDesc',
          'Describe a problem and the assistant helps you find the cause. It also works offline and without a model.'
        ),
        keywords: [
          ...translateSearchKeyword('pelago.support.keywords.support', 'support'),
          ...translateSearchKeyword('pelago.support.keywords.troubleshoot', 'troubleshoot'),
          ...translateSearchKeyword('pelago.support.keywords.diagnostics', 'diagnostics'),
          ...translateSearchKeyword('pelago.support.keywords.bundle', 'diagnostic bundle'),
          ...translateSearchKeyword('pelago.support.keywords.offline', 'offline triage')
        ]
      },
      storageReclaim: {
        title: translate('pelago.storage.settingsGroupTitle', 'Storage & Data'),
        description: translate(
          'pelago.storage.settingsGroupDesc',
          'See how much disk space Pelago\'s records, search index and model usage history take on this computer, and free unused space safely.'
        ),
        keywords: [
          ...translateSearchKeyword('pelago.storage.keywords.storage', 'storage'),
          ...translateSearchKeyword('pelago.storage.keywords.disk', 'disk'),
          ...translateSearchKeyword('pelago.storage.keywords.reclaim', 'reclaim space'),
          ...translateSearchKeyword('pelago.storage.keywords.sqlite', 'sqlite'),
          ...translateSearchKeyword('pelago.storage.keywords.vacuum', 'vacuum')
        ]
      },
      windowsExplorerContextMenu: {
        title: translate(
          'pelago.windowsIntegration.explorerMenuTitle',
          'Add "Open with Pelago" to folder context menu'
        ),
        description: translate(
          'pelago.windowsIntegration.explorerMenuDesc',
          'Registers a per-user Windows Explorer right-click entry (HKCU only, never touches file associations) so any folder or drive can be opened directly in Pelago. Automatically cleaned up on uninstall.'
        ),
        keywords: [
          ...translateSearchKeyword('pelago.windowsIntegration.keywords.explorer', 'explorer'),
          ...translateSearchKeyword(
            'pelago.windowsIntegration.keywords.contextMenu',
            'context menu'
          ),
          ...translateSearchKeyword('pelago.windowsIntegration.keywords.openWith', 'open with'),
          ...translateSearchKeyword('pelago.windowsIntegration.keywords.folder', 'folder')
        ]
      },
      uninstall: {
        title: translate('settings.uninstall.title', 'Uninstall Orca'),
        description: translate(
          'settings.uninstall.searchDescription',
          'Remove agent hooks, the orca command, the orca serve server and hooks on SSH hosts.'
        ),
        keywords: [
          ...translateSearchKeyword('settings.uninstall.keywords.uninstall', 'uninstall'),
          ...translateSearchKeyword('settings.uninstall.keywords.remove', 'remove'),
          ...translateSearchKeyword('settings.uninstall.keywords.delete', 'delete'),
          ...translateSearchKeyword('settings.uninstall.keywords.cleanup', 'cleanup'),
          ...translateSearchKeyword('settings.uninstall.keywords.hooks', 'hooks')
        ]
      },
      deleteAccount: {
        title: translate('settings.deleteAccount.title', 'Delete Orca account'),
        description: translate(
          'settings.deleteAccount.description',
          'Permanently deletes your Orca account and its cloud data.'
        ),
        keywords: [
          ...translateSearchKeyword(
            'settings.deleteAccount.keywords.deleteAccount',
            'delete account'
          ),
          ...translateSearchKeyword(
            'settings.deleteAccount.keywords.removeAccount',
            'remove account'
          ),
          ...translateSearchKeyword('settings.deleteAccount.keywords.erase', 'erase'),
          ...translateSearchKeyword(
            'settings.deleteAccount.keywords.closeAccount',
            'close account'
          ),
          ...translateSearchKeyword('settings.deleteAccount.keywords.gdpr', 'GDPR')
        ]
      }
    }) satisfies Record<string, SettingsSearchEntry>
)

export function getAdvancedPaneSearchEntries(
  options: { includeDeleteAccount?: boolean } = {}
): SettingsSearchEntry[] {
  return [
    ...getAdvancedNetworkSearchEntries(),
    getAdvancedSearchEntry().cloudCompatibility,
    getAdvancedSearchEntry().http1Compatibility,
    getAdvancedSearchEntry().companySnapshot,
    getAdvancedSearchEntry().troubleshootingSupport,
    getAdvancedSearchEntry().storageReclaim,
    getAdvancedSearchEntry().windowsExplorerContextMenu,
    getAdvancedSearchEntry().uninstall,
    ...(options.includeDeleteAccount ? [getAdvancedSearchEntry().deleteAccount] : [])
  ]
}
