// @vitest-environment happy-dom
// The update card tells what is new in the reader's language when the release has it.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const language = vi.hoisted(() => ({ current: 'en' }))
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ i18n: { language: language.current } })
}))

import { UpdateAvailableRichContent } from './UpdateAvailableCardContent'
import { UpdateDownloadingContent } from './UpdateDownloadCardContent'

const release = {
  title: 'Faster chats',
  description: 'Chats open sooner.',
  chinese: {
    'zh-Hans': { title: '聊天更快', description: '聊天打开得更快。' },
    'zh-Hant': { title: '聊天更快速', description: '聊天開啟得更快。' }
  },
  releaseNotesUrl: 'https://example.com/notes'
}
const media = {
  prefersReducedMotion: false,
  mediaFailed: false,
  mediaLoaded: false,
  onMediaError: vi.fn(),
  onMediaLoad: vi.fn()
}

function renderBoth(shown: Omit<typeof release, 'chinese'>): void {
  render(
    <>
      <UpdateAvailableRichContent
        release={shown}
        releasesBehind={null}
        onUpdate={vi.fn()}
        onClose={vi.fn()}
        {...media}
      />
      <UpdateDownloadingContent
        version="9.9.9"
        percent={10}
        changelog={{ release: shown, releasesBehind: null }}
        onCollapse={vi.fn()}
        showReleaseNotes={false}
        {...media}
      />
    </>
  )
}

afterEach(cleanup)

describe('update card language', () => {
  it.each([
    ['zh', '聊天更快', '聊天打开得更快。'],
    ['zh-Hant', '聊天更快速', '聊天開啟得更快。'],
    ['en', 'Faster chats', 'Chats open sooner.']
  ])('%s', (lang, title, description) => {
    language.current = lang
    renderBoth(release)
    expect(screen.getAllByRole('heading').map((h) => h.textContent?.endsWith(title))).toEqual([
      true,
      true
    ])
    expect(screen.getAllByText(description)).toHaveLength(2)
  })

  it('shows the release as published when it carries no Chinese', () => {
    language.current = 'zh'
    renderBoth({ ...release, chinese: undefined } as never)
    expect(screen.getAllByText('Chats open sooner.')).toHaveLength(2)
  })
})
