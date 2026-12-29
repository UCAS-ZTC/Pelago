// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setPelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import type { CommentMarkdownLinkClickHandler } from '@/components/comment-markdown/comment-markdown-element-renderers'
import { NativeChatFileLinkExistenceContext } from '../links/actions/native-chat-file-link-existence'
import { NativeChatLinkClickContext } from '../links/actions/native-chat-link-click-context'
import { NativeChatBotAnswerContext } from '../messages/rows/native-chat-bot-answer-context'
import type { NativeChatFileLinkExistence } from '../../../../../shared/native-chat/file-access/native-chat-file-link-existence'
import { NativeChatMarkdown } from './NativeChatMarkdown'

const WIN_FILE = 'D:\\Desktop\\company\\_departments\\dept-86fb9eb2\\deliverables\\报价说明.docx'
const POSIX_FILE = '/Users/alice/company/deliverables/report.pdf'
const WIN_FOLDER = 'D:\\Desktop\\company\\deliverables'
const WIN_FOLDER_SLASH = 'D:\\Desktop\\company\\deliverables\\'
const RELATIVE_FILE = 'deliverables/报价说明.docx'
const MISSING_FILE = 'D:\\Desktop\\company\\deliverables\\missing.docx'

function makeExistence(
  existing: ReadonlySet<string>,
  windowsHost: boolean
): NativeChatFileLinkExistence {
  const check = (link: { pathText: string; displayText: string }) =>
    existing.has(link.pathText) || existing.has(link.displayText)
  const snapshot = { check, peek: check }
  return {
    windowsHost,
    watch: () => ({
      subscribe: () => () => {},
      getSnapshot: () => snapshot
    }),
    recheck: () => {}
  }
}

function renderReply({
  content,
  mode,
  inBotChat,
  existing = new Set([WIN_FILE, POSIX_FILE, WIN_FOLDER, WIN_FOLDER_SLASH, RELATIVE_FILE]),
  windowsHost = true,
  onLinkClick = vi.fn<CommentMarkdownLinkClickHandler>()
}: {
  content: string
  mode: 'simple' | 'pro'
  inBotChat: boolean
  existing?: ReadonlySet<string>
  windowsHost?: boolean
  onLinkClick?: ReturnType<typeof vi.fn<CommentMarkdownLinkClickHandler>>
}) {
  setPelagoExperienceMode(mode, { syncCodeSidebar: false })
  const existence = makeExistence(existing, windowsHost)
  const view = render(
    <NativeChatBotAnswerContext.Provider value={inBotChat}>
      <NativeChatLinkClickContext.Provider value={onLinkClick}>
        <NativeChatFileLinkExistenceContext.Provider value={existence}>
          <NativeChatMarkdown content={content} variant="document" linkifyFilePaths />
        </NativeChatFileLinkExistenceContext.Provider>
      </NativeChatLinkClickContext.Provider>
    </NativeChatBotAnswerContext.Provider>
  )
  return { ...view, onLinkClick }
}

beforeEach(() => {
  setPelagoExperienceMode('simple', { syncCodeSidebar: false })
})

afterEach(() => {
  cleanup()
  setPelagoExperienceMode('simple', { syncCodeSidebar: false })
  vi.restoreAllMocks()
})

describe('shortening inline absolute file paths in company mode employee replies', () => {
  it('shows the file name, keeps full path in tooltip/aria/copy, and keeps click behavior', () => {
    const { container, onLinkClick } = renderReply({
      content: `已保存为 \`${WIN_FILE}\`，请查收。`,
      mode: 'simple',
      inBotChat: true
    })

    const link = container.querySelector('a')
    expect(link).not.toBeNull()
    const code = link!.querySelector('code')
    expect(code?.textContent).toBe('报价说明.docx')
    expect(link!.getAttribute('title')).toBe(WIN_FILE)
    expect(link!.getAttribute('aria-label')).toContain('报价说明.docx')
    expect(link!.getAttribute('aria-label')).toContain(WIN_FILE)

    fireEvent.click(link!)
    expect(onLinkClick).toHaveBeenCalledTimes(1)
    expect(onLinkClick.mock.calls[0]?.[1]).toContain('#orca-native-chat-file=')

    // Copying a selection covering the link yields the full path.
    const selection = document.getSelection()!
    const range = document.createRange()
    range.selectNodeContents(container.querySelector('p')!)
    selection.removeAllRanges()
    selection.addRange(range)
    const copied: Record<string, string> = {}
    fireEvent.copy(container.querySelector('.native-chat-markdown')!, {
      clipboardData: {
        setData: (type: string, value: string) => {
          copied[type] = value
        }
      }
    })
    expect(copied['text/plain']).toBe(`已保存为 ${WIN_FILE}，请查收。`)

    // Selecting only the shortened file-name chip itself also copies the full path.
    const chipRange = document.createRange()
    chipRange.selectNodeContents(code!)
    selection.removeAllRanges()
    selection.addRange(chipRange)
    const chipCopied: Record<string, string> = {}
    fireEvent.copy(container.querySelector('.native-chat-markdown')!, {
      clipboardData: {
        setData: (type: string, value: string) => {
          chipCopied[type] = value
        }
      }
    })
    expect(chipCopied['text/plain']).toBe(WIN_FILE)
  })

  it('shortens POSIX absolute file paths in company mode employee chats', () => {
    const { container } = renderReply({
      content: `See \`${POSIX_FILE}\`.`,
      mode: 'simple',
      inBotChat: true,
      windowsHost: false
    })
    const link = container.querySelector('a')
    expect(link?.querySelector('code')?.textContent).toBe('report.pdf')
    expect(link?.getAttribute('title')).toBe(POSIX_FILE)
  })

  it('does not shorten paths in Engineering Mode or outside employee chats', () => {
    const pro = renderReply({
      content: `Saved \`${WIN_FILE}\`.`,
      mode: 'pro',
      inBotChat: true
    })
    expect(pro.container.querySelector('a code')?.textContent).toBe(WIN_FILE)
    cleanup()

    const nonBot = renderReply({
      content: `Saved \`${WIN_FILE}\`.`,
      mode: 'simple',
      inBotChat: false
    })
    expect(nonBot.container.querySelector('a code')?.textContent).toBe(WIN_FILE)
  })

  it('leaves code blocks, relative paths, commands, folder paths, and non-openable paths unchanged', () => {
    const { container } = renderReply({
      content: [
        `Relative \`${RELATIVE_FILE}\``,
        `Folder \`${WIN_FOLDER}\` and \`${WIN_FOLDER_SLASH}\``,
        `Command \`python ${WIN_FILE}\``,
        `Missing \`${MISSING_FILE}\``,
        '',
        '```text',
        WIN_FILE,
        '```'
      ].join('\n\n'),
      mode: 'simple',
      inBotChat: true
    })

    const codes = [...container.querySelectorAll('code')].map((el) => el.textContent?.trim())
    expect(codes).toContain(RELATIVE_FILE)
    expect(codes).toContain(WIN_FOLDER)
    expect(codes).toContain(WIN_FOLDER_SLASH)
    expect(codes).toContain(`python ${WIN_FILE}`)
    expect(codes).toContain(MISSING_FILE)
    expect(container.querySelector('pre code')?.textContent?.trim()).toBe(WIN_FILE)
  })
})
