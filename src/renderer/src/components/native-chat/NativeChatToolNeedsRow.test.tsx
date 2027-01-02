// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { translateZh as t } from '@/i18n/catalog-translate.test-fixture'
import { readToolNeeds, TOOL_NEEDS_FRAME_KIND } from '../../../../shared/ztc-bots/pelago-tool-needs-row'

const page = vi.hoisted(() => ({
  servers: [] as unknown[],
  open: vi.fn(),
  dialog: vi.fn()
}))
vi.mock('@/i18n/use-translate', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useTranslate: () => t
}))
vi.mock('@/components/settings/mcp-servers/use-mcp-servers', () => ({
  useStableMcpTarget: (target: unknown) => target,
  useMcpServers: () => ({ list: { servers: page.servers } })
}))
vi.mock('@/components/settings/mcp-servers/McpServerSignInDialog', () => ({
  McpServerSignInDialog: ({ server }: { server: unknown }) => {
    page.dialog(server)
    return null
  }
}))
vi.mock('@/components/settings/navigation/open-tools-page', () => ({ openToolsPage: page.open }))
vi.mock('@/components/settings/host-scope/use-host-setting', () => ({ useSettingsHostLabel: () => 'PC' }))

import { NativeChatToolNeedsRow } from './NativeChatToolNeedsRow'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const show = (need: string, detail?: string) => {
  const needs = readToolNeeds({
    providerFrame: {
      provider: 'orca',
      kind: TOOL_NEEDS_FRAME_KIND,
      payload: {
        head: JSON.stringify({ serverId: 'tool-1', name: 'Notion', need, ...(detail ? { detail } : {}) }),
        byteLength: 1,
        digest: '',
        truncated: false
      }
    }
  })
  return render(<NativeChatToolNeedsRow needs={needs!} timestamp={null} />)
}
const server = (state: string) => ({ id: 'tool-1', name: 'notion', detail: 'https://notion.example/mcp', signIn: { state } })

it('offers the sign-in, and nothing more once the owner has signed in', () => {
  page.servers = [server('signed-out')]
  const { unmount } = show('sign_in_needed')
  expect(screen.getByText('Notion 需要登录。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '去登录' }))
  expect(page.dialog).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'tool-1', name: 'notion' }))
  unmount()
  page.servers = [server('signed-in')]
  show('sign_in_needed')
  expect(screen.getByText('Notion 已登录。')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})

it('keeps the plug beside its words, however narrow the chat is', () => {
  const { container } = show('does_not_start', "Error: Cannot find the settings file 'components.json'")
  const line = container.querySelector('svg')!.parentElement!
  expect(line.textContent).toContain('Notion 启动不了')
  expect(line.className.split(' ')).toContain('flex')
  expect(line.className.split(' ')).not.toContain('flex-wrap')
  // Only what comes after the words may go to a line of its own.
  expect(line.contains(screen.getByRole('button', { name: '打开工具' }))).toBe(false)
})

it.each([
  ['network_blocked', undefined, 'Notion 的地址在本机或内网里。请在设置里打开「允许访问局域网或内网地址」。'],
  ['program_missing', 'shop-mcp', '这台电脑上找不到 Notion 的程序：shop-mcp'],
  ['folder_missing', undefined, 'Notion 要在一个文件夹里启动，但这个文件夹找不到或不能用。'],
  ['address_refused', undefined, 'Notion 的地址不能用，请换一个。']
])('words the reasons of Pelago itself in the language of the window: %s', (need, detail, words) => {
  show(need, detail)
  expect(screen.getByText(words)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '打开工具' }))
  expect(page.open).toHaveBeenCalledWith({ target: expect.anything(), toolId: 'tool-1' })
})

it('says what comes by itself without a button, and leads to the settings otherwise', () => {
  const { unmount } = show('not_running')
  expect(screen.getByText('Notion 没有打开，打开后会自动接上。')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
  unmount()
  show('does_not_start', 'command not found')
  expect(screen.getByText('Notion 启动不了：command not found')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '打开工具' }))
  expect(page.open).toHaveBeenCalledWith({ target: expect.anything(), toolId: 'tool-1' })
})
