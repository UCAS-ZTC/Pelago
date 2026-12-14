import { beforeEach, describe, expect, it, vi } from 'vitest'

const electronMocks = vi.hoisted(() => ({
  buildFromTemplate: vi.fn((template: Electron.MenuItemConstructorOptions[]) => ({ template })),
  setApplicationMenu: vi.fn()
}))

vi.mock('electron', () => ({
  app: { name: 'Pelago' },
  BrowserWindow: { getFocusedWindow: vi.fn(() => null) },
  MenuItem: class {
    click = vi.fn()
  },
  Menu: {
    buildFromTemplate: electronMocks.buildFromTemplate,
    setApplicationMenu: electronMocks.setApplicationMenu,
    sendActionToFirstResponder: vi.fn()
  }
}))

import { registerAppMenu } from './register-app-menu'

describe('registerAppMenu appearance submenu', () => {
  beforeEach(() => {
    electronMocks.buildFromTemplate.mockClear()
    electronMocks.setApplicationMenu.mockClear()
  })

  it('keeps working sidebar/status-bar items and omits dead classic rail toggles', () => {
    const onToggleAppearance = vi.fn()
    registerAppMenu({
      onOpenSettings: vi.fn(),
      onOpenWorktreePalette: vi.fn(),
      onOpenSetupGuide: vi.fn(),
      onOpenFeatureTour: vi.fn(),
      onOpenCrashReport: vi.fn(),
      onCheckForUpdates: vi.fn(),
      onZoomIn: vi.fn(),
      onZoomOut: vi.fn(),
      onZoomReset: vi.fn(),
      onToggleLeftSidebar: vi.fn(),
      onToggleRightSidebar: vi.fn(),
      onToggleAppearance,
      getAppearanceState: () => ({
        showTasksButton: true,
        showAutomationsButton: true,
        showMobileButton: false,
        showTitlebarAppName: true,
        statusBarVisible: true
      }),
      onQuit: vi.fn(),
      onForceQuit: vi.fn()
    } as Parameters<typeof registerAppMenu>[0])

    expect(electronMocks.buildFromTemplate).toHaveBeenCalledTimes(1)
    const template = electronMocks.buildFromTemplate.mock.calls[0][0]
    const viewMenu = template.find((item) => item.label === 'View')
    expect(viewMenu).toBeDefined()
    const viewSubmenu = (viewMenu?.submenu ?? []) as Electron.MenuItemConstructorOptions[]
    const appearanceMenu = viewSubmenu.find((item) => item.label === 'Appearance')
    expect(appearanceMenu).toBeDefined()

    const appearanceItems = (appearanceMenu?.submenu ?? []) as Electron.MenuItemConstructorOptions[]
    const labels = appearanceItems.map((item) => item.label ?? '')

    expect(labels.some((label) => label.startsWith('Toggle Left Sidebar'))).toBe(true)
    expect(labels.some((label) => label.startsWith('Toggle Right Sidebar'))).toBe(true)
    expect(labels).toContain('Show Status Bar')

    expect(labels).not.toContain('Show Tasks Button')
    expect(labels).not.toContain('Show Automations Button')
    expect(labels).not.toContain('Show Pelago Mobile Button')
    expect(labels).not.toContain('Show Titlebar App Name')

    const statusBarItem = appearanceItems.find((item) => item.label === 'Show Status Bar')
    statusBarItem?.click?.({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent)
    expect(onToggleAppearance).toHaveBeenCalledWith('statusBarVisible')
  })
})
