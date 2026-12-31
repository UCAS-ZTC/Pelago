// Search index entries for the Settings > Model Routing Center (Model Fabric) pane.
import type { SettingsSearchEntry } from '@/components/settings/search/settings-search'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export function getModelsPaneSearchEntries(t: Translate = translate): SettingsSearchEntry[] {
  return [
    {
      title: t('pelago.settings.models.searchProviders', 'API Keys & Custom Providers'),
      description: t(
        'pelago.settings.models.searchProvidersDesc',
        'Add encrypted API keys for OpenAI, Anthropic, Gemini, DeepSeek, Ollama, OpenRouter, or a local compatible gateway.'
      ),
      keywords: [
        'api key',
        'byok',
        'provider',
        'openai',
        'anthropic',
        'gemini',
        'deepseek',
        'ollama',
        'model routing center',
        '密钥',
        '模型'
      ]
    },
    {
      title: t('pelago.settings.models.searchRouteGroups', 'Model Route Groups & Failover'),
      description: t(
        'pelago.settings.models.searchRouteGroupsDesc',
        'Combine multiple models and keys with Order, Rotate, Smart, Cheapest, or Pace routing.'
      ),
      keywords: [
        'route group',
        'routing',
        'failover',
        'load balance',
        'default model',
        '路由组',
        '故障转移'
      ]
    }
  ]
}
