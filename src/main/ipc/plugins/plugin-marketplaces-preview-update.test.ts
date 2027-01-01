// Regression test for D117:
// plugins:previewMarketplaceUpdate when pelagoCloudCompatEnabled is false must:
// 1) throw an explicit cloud-disabled error for official/community cloud catalogs (never silently
//    preview stale cached data), and
// 2) still refresh user-added private/custom Git catalogs before previewing.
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

describe('plugins:previewMarketplaceUpdate with Cloud Compatibility disabled (D117)', () => {
  it('refreshes private Git catalogs and rejects official cloud catalogs clearly when Cloud Compat is off', async () => {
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
    const refreshSourceShared = vi.fn(async () => privateSource)
    const previewInstalledUpdate = vi.fn(async (pluginKey: string) => ({
      pluginKey,
      latestVersion: '2.0.0'
    }))

    registerPluginMarketplaceHandlers(
      { getDiscovered: () => [], findValidPlugin: () => null } as never,
      {
        marketplace: {
          listSources: vi.fn(async () => [officialSource, privateSource]),
          refreshSourceShared,
          refreshSource: vi.fn(),
          refreshAll: vi.fn(),
          listCachedPlugins: vi.fn(async () => []),
          listPlugins: vi.fn(async () => []),
          seedOfficialSource: vi.fn(),
          seedCommunitySource: vi.fn()
        } as never,
        installer: {
          readInstallLockfile: vi.fn(async () => ({
            version: 1,
            plugins: {
              'corp.private-plugin': {
                source: {
                  kind: 'marketplace',
                  marketplace: privateSource.source,
                  plugin: { url: 'https://git.corp.example/plugins/private.git' }
                }
              },
              'official.cloud-plugin': {
                source: {
                  kind: 'marketplace',
                  marketplace: officialSource.source,
                  plugin: { url: 'https://github.com/stablyai/orca-plugins.git' }
                }
              }
            }
          })),
          previewInstalledUpdate
        } as never
      },
      () => ({ pelagoCloudCompatEnabled: false, pluginSystemEnabled: true }) as never,
      vi.fn(async () => {}),
      {
        handle: (channel, fn) => {
          handlers.set(channel, fn as (event: unknown, ...args: unknown[]) => Promise<unknown>)
        }
      }
    )

    const preview = handlers.get('plugins:previewMarketplaceUpdate')!
    const mainEvent = makeMainEvent()

    // 1. Official cloud plugin update preview must fail explicitly instead of showing stale cache.
    await expect(
      preview(mainEvent, { pluginKey: 'official.cloud-plugin' })
    ).rejects.toThrow(/Cloud Compatibility/i)
    expect(previewInstalledUpdate).not.toHaveBeenCalledWith('official.cloud-plugin')

    // 2. Private Git catalog plugin must still refresh its catalog before previewing.
    const result = await preview(mainEvent, { pluginKey: 'corp.private-plugin' })
    expect(refreshSourceShared).toHaveBeenCalledWith(privateId)
    expect(previewInstalledUpdate).toHaveBeenCalledWith('corp.private-plugin')
    expect(result).toEqual({ pluginKey: 'corp.private-plugin', latestVersion: '2.0.0' })
  })
})
