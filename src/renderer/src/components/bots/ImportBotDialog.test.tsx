// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { ImportBotDialog, resolveImportBotLanguage } from './ImportBotDialog'

const createBotMock = vi.fn()
const openCreatedBotMock = vi.fn(async (..._args: unknown[]) => true)
let mockLocaleCode = ''

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (key: string, fallback: string) =>
    key === 'pelago.meta.localeCode' ? mockLocaleCode : fallback
}))

vi.mock('@/lib/bot-catalog', () => ({
  createBot: (...args: unknown[]) => createBotMock(...args),
  openBotHomeTab: vi.fn(),
  readHostBots: () => []
}))

vi.mock('./bot-create-open', () => ({
  openCreatedBot: (...args: unknown[]) => openCreatedBotMock(...args)
}))

vi.mock('./bot-create-hosts', () => ({
  useBotCreateHost: () => ({
    host: { hostId: 'local', label: 'This computer', blocked: false },
    reset: vi.fn()
  })
}))

vi.mock('./bot-import-sources', () => ({
  useBotImportSources: () => ({
    status: 'ready',
    sources: [
      {
        app: 'openclaw',
        home: '~/.openclaw',
        bots: [
          {
            agent: 'ops-bot',
            name: 'Ops Helper',
            path: '~/.openclaw/ops-bot',
            absolutePath: '/home/user/.openclaw/ops-bot'
          }
        ]
      }
    ]
  })
}))

vi.mock('./use-bot-agent-choices', () => ({
  useBotAgentMenu: () => ({
    model: null,
    choices: [{ agent: 'pelago-direct', label: 'Pelago Direct' }]
  })
}))

vi.mock('./use-bot-agent-setup', () => ({
  useBotAgentSetup: () => ({
    setup: { agent: 'pelago-direct' },
    setSetup: vi.fn(),
    intent: null,
    chatDefault: 'ask',
    dirty: false,
    reset: vi.fn()
  })
}))

vi.mock('./use-new-bot-picture', () => ({
  useNewBotHostLooks: () => [],
  useNewBotPicture: () => ({
    avatar: 'mascot',
    avatarColor: undefined,
    avatarOutfit: undefined,
    dirty: false,
    reset: vi.fn(),
    saveUpload: (bot: unknown) => Promise.resolve(bot)
  })
}))

vi.mock('./use-new-bot-generate-face', () => ({
  followedByPicture:
    () =>
    <T,>(promise: Promise<T>): Promise<T> =>
      promise,
  useNewBotDialogPicture: () => ({
    intake: { reading: false, dismiss: vi.fn() },
    face: { reset: vi.fn() }
  })
}))

vi.mock('@/components/new-workspace/type-ahead/manage-settings-navigation', () => ({
  useManageHostsSettingsAction: () => vi.fn()
}))

vi.mock('./NewBotPictureButton', () => ({
  NewBotPictureButton: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}))

vi.mock('./BotRunsOnPicker', () => ({
  BotRunsOnPicker: () => <div data-testid="runs-on-picker" />
}))

beforeEach(() => {
  mockLocaleCode = ''
  createBotMock.mockReset()
  createBotMock.mockResolvedValue({ id: 'bot-1', name: 'Ops Helper' })
  openCreatedBotMock.mockClear()
})

afterEach(() => {
  cleanup()
})

describe('resolveImportBotLanguage', () => {
  it('prefers pelago.meta.localeCode when active overlay defines it', () => {
    const tZh = (key: string, fallback: string) =>
      key === 'pelago.meta.localeCode' ? 'zh' : fallback
    const tZhHant = (key: string, fallback: string) =>
      key === 'pelago.meta.localeCode' ? 'zh-Hant' : fallback
    const tEn = (key: string, fallback: string) =>
      key === 'pelago.meta.localeCode' ? 'en' : fallback

    expect(resolveImportBotLanguage(tZh, 'en')).toBe('zh')
    expect(resolveImportBotLanguage(tZhHant, 'en')).toBe('zh-Hant')
    expect(resolveImportBotLanguage(tEn, 'zh')).toBe('en')
  })

  it('falls back to settings.uiLanguage when overlay localeCode is unavailable', () => {
    const tMissing = (_key: string, fallback: string) => fallback

    expect(resolveImportBotLanguage(tMissing, 'zh')).toBe('zh')
    expect(resolveImportBotLanguage(tMissing, 'zh-Hant')).toBe('zh-Hant')
    expect(resolveImportBotLanguage(tMissing, 'en')).toBe('en')
    expect(resolveImportBotLanguage(tMissing, undefined)).toBeUndefined()
    expect(resolveImportBotLanguage(tMissing, 'plugin:community.pack/ja')).toBeUndefined()
  })
})

describe('ImportBotDialog botLanguage propagation', () => {
  it('passes active Traditional Chinese botLanguage to createBot when importing', async () => {
    mockLocaleCode = 'zh-Hant'
    render(<ImportBotDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Import' }))

    await waitFor(() => {
      expect(createBotMock).toHaveBeenCalledTimes(1)
    })
    expect(createBotMock).toHaveBeenCalledWith(
      'local',
      expect.objectContaining({
        name: 'Ops Helper',
        botLanguage: 'zh-Hant',
        importFrom: expect.objectContaining({
          app: 'openclaw',
          agent: 'ops-bot'
        })
      })
    )
  })

  it('falls back to store settings.uiLanguage when overlay localeCode is empty', async () => {
    mockLocaleCode = ''
    useAppStore.setState((state) => ({
      settings: state.settings
        ? { ...state.settings, uiLanguage: 'zh' }
        : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
          ({ uiLanguage: 'zh' } as unknown as typeof state.settings)
    }))

    render(<ImportBotDialog open onOpenChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))

    await waitFor(() => {
      expect(createBotMock).toHaveBeenCalledTimes(1)
    })
    expect(createBotMock).toHaveBeenCalledWith(
      'local',
      expect.objectContaining({
        name: 'Ops Helper',
        botLanguage: 'zh'
      })
    )
  })
})
