import { describe, expect, it } from 'vitest'
import { computePelagoBaseVisibility } from './pelago-ide-shell-visibility'

describe('[R1-38] computePelagoBaseVisibility Settings sidebar auto-hide', () => {
  const baseInput = {
    isEngineeringMode: false,
    narrowMode: false,
    projectsTreeOpen: false,
    hasContextEntity: false,
    contextDrawerOpen: false,
    activeWorktreeId: null,
    hasBotOrGroup: false,
    showVaultRightSidebar: false,
    sidebarMode: 'expanded'
  }

  it('auto-hides desktop sidebar while activeView is settings and restores it on exit', () => {
    const inSettings = computePelagoBaseVisibility({
      ...baseInput,
      layout: {
        activeView: 'settings',
        zenMode: false,
        sidebarOpen: true,
        creationLayoutActive: false
      }
    })
    expect(inSettings.showDesktopSidebar).toBe(false)

    const inCompany = computePelagoBaseVisibility({
      ...baseInput,
      layout: {
        activeView: 'ztc-dashboard',
        zenMode: false,
        sidebarOpen: true,
        creationLayoutActive: false
      }
    })
    expect(inCompany.showDesktopSidebar).toBe(true)
  })
})
