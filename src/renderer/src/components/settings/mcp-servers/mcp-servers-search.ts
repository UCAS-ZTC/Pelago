import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { searchKeywordTranslator } from '../search/settings-search-keywords'

export function getMcpServersPaneSearchEntries(t: Translate = translate): SettingsSearchEntry[] {
  const keyword = searchKeywordTranslator(t)
  return [
    {
      title: t('settings.mcpServers.title', 'Connected tools (MCP)'),
      description: t(
        'settings.mcpServers.description',
        'External tools (MCP) your employees and AI apps can use. Changes apply to new chats.'
      ),
      keywords: [
        ...keyword('settings.mcpServers.search.mcp', 'mcp'),
        ...keyword('settings.mcpServers.search.protocol', 'model context protocol'),
        ...keyword('settings.mcpServers.search.tools', 'tools'),
        ...keyword('settings.mcpServers.search.servers', 'servers')
      ]
    }
  ]
}
