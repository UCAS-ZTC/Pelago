// Regression test for D074:
// plugins:refreshMarketplaces validates args, refreshes user-added private Git sources even when
// Cloud Compatibility is off (returning a 1-element array), and surfaces an error instead of
// silently returning empty/cached sources when refreshing official cloud catalogs while off.
import { pathToFileURL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OFFICIAL_MARKETPLACE_GIT_SOURCE } from '../../../shared/plugins/catalog/plugin-marketplace'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() }
}))
vi.mock('../ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => sender.id === 1
}))
vi.mock('../../window/desktop-bundle-paths', () => ({
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))
vi.mock('../../window/workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: () => false
}))
vi.mock('../../window/dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: () => false
}))

import { registerPluginMarketplaceHandlers } from './plugin-marketplaces'

function makeMainEvent() {
  const filePath =
    process.platform === 'win32'
      ? 'C:\\app\\out\\renderer\\index.html'
      : '/app/out/renderer/index.html'
  const url = pathToFileURL(filePath).href
  const mainFrame = { url }
  return {
    sender: {
      id: 1,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => url,
      mainFrame
    },
    senderFrame: mainFrame
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('plugins:refreshMarketplaces behavior when Cloud Compatibility is disabled (D074)', () => {
  it('validates schema, refreshes private Git sources with single-element return, and reports cloud-disabled clearly for official catalogs', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
    const privateId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const officialId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    const privateSource = {
      id: privateId,
      source: { kind: 'git', url: 'https://git.corp.example/plugins/catalog.git', ref: 'main' },
      addedAt: 1_700_000_000_000,
      marketplace: null
    }
    const officialSource = {
      id: officialId,
      source: OFFICIAL_MARKETPLACE_GIT_SOURCE,
      addedAt: 1_700_000_000_000,
      marketplace: null
    }
    let currentSources = [officialSource, privateSource]
    const refreshSource = vi.fn(async (id: string) => {
      const found = currentSources.find((s) => s.id === id)
      if (!found) {
        throw new Error(`unknown marketplace source: ${id}`)
      }
      return { ...found, refreshed: true }
    })
    const refreshAll = vi.fn(async () => currentSources)
    const listSources = vi.fn(async () => currentSources)

    registerPluginMarketplaceHandlers(
      { getDiscovered: () => [], findValidPlugin: () => null } as never,
      {
        marketplace: {
          listSources,
          refreshSource,
          refreshAll,
          listCachedPlugins: vi.fn(async () => []),
          listPlugins: vi.fn(async () => []),
          seedOfficialSource: vi.fn(async () => officialSource),
          seedCommunitySource: vi.fn(async () => undefined)
        } as never,
        installer: {} as never
      },
      () => ({ pelagoCloudCompatEnabled: false, pluginSystemEnabled: true }) as never,
      vi.fn(async () => {}),
      {
        handle: (channel, fn) => {
          handlers.set(channel, fn as (event: unknown, ...args: unknown[]) => Promise<unknown>)
        }
      }
    )

    const refresh = handlers.get('plugins:refreshMarketplaces')!
    const mainEvent = makeMainEvent()

    // 1. Invalid args are rejected by schema even when Cloud Compatibility is off.
    await expect(refresh(mainEvent, { sourceId: '../bad/id' })).rejects.toThrow()

    // 2. Refreshing a user-added private Git source runs refreshSource and returns a 1-element array.
    const single = await refresh(mainEvent, { sourceId: privateId })
    expect(refreshSource).toHaveBeenCalledWith(privateId)
    expect(single).toEqual([{ ...privateSource, refreshed: true }])

    // 3. Refreshing an official cloud source while Cloud Compatibility is off throws an explicit error.
    await expect(refresh(mainEvent, { sourceId: officialId })).rejects.toThrow(/Cloud Compatibility/i)

    // 4. Refreshing all when only official/no sources exist and Cloud Compatibility is off surfaces an error instead of silently returning cached empty list.
    currentSources = []
    await expect(refresh(mainEvent, {})).rejects.toThrow(/Cloud Compatibility/i)
  })
})
