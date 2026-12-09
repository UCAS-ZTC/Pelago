import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { i18n, setRendererPluginLanguagePacks, setRendererUiLanguage } from '@/i18n/i18n'
import { scoreSettingsSearch } from '../search/settings-search'
import { getChatBehaviorEntriesByKey } from './chat-behavior-search'

const QUERIES = ['промпт', 'следующий промпт', 'следующий запрос', 'next prompt']
const ZH_QUERIES = ['提示', 'next prompt']
const RU_PLUGIN_PACK_ID = 'plugin:test.russian/ru' as const

describe('Suggested prompts settings search with bundled Chinese catalog and aliases', () => {
  beforeAll(async () => {
    await setRendererUiLanguage('zh')
  })

  afterAll(async () => {
    await setRendererUiLanguage('en')
  })

  it.each([...QUERIES, ...ZH_QUERIES])('finds the setting for %s', (query) => {
    const entry = getChatBehaviorEntriesByKey().promptSuggestions
    expect(scoreSettingsSearch(query, entry, { firstEntryIsPane: false })).toBeGreaterThan(0)
  })
})

describe('Suggested prompts settings search with a Russian plugin language pack', () => {
  beforeAll(async () => {
    setRendererPluginLanguagePacks([
      {
        id: RU_PLUGIN_PACK_ID,
        pluginKey: 'test.russian',
        locale: 'ru',
        displayName: 'Русский',
        resourceLanguage: 'ru-x-test',
        coverage: 100,
        catalog: {
          components: {
            settings: {
              nativeChat: {
                promptSuggestionsTitle: 'Предлагаемые запросы',
                promptSuggestionsSearchNext: 'следующий запрос'
              }
            }
          }
        }
      }
    ])
    await setRendererUiLanguage(RU_PLUGIN_PACK_ID)
  })

  afterAll(async () => {
    setRendererPluginLanguagePacks([])
    await setRendererUiLanguage('en')
    expect(i18n.language).toBe('en')
  })

  it.each(QUERIES)('finds the setting for %s', (query) => {
    const entry = getChatBehaviorEntriesByKey().promptSuggestions
    expect(entry.title).toBe('Предлагаемые запросы')
    expect(scoreSettingsSearch(query, entry, { firstEntryIsPane: false })).toBeGreaterThan(0)
  })
})
