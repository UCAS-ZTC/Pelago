// Regression test for D076:
// Turning off Cloud Compatibility mid-flight must still allow local cancel/cleanup IPC channels
// (skills:cancelShare, skills:releaseShare, skills:cancelInstall) to abort work and free temp dirs.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  userDataDir: '',
  senderStub: { isDestroyed: () => false }
}))

vi.mock('electron', () => ({
  app: { getPath: () => state.userDataDir },
  ipcMain: { handle: vi.fn() }
}))
vi.mock('../ui', () => ({
  getTrustedUIRendererWebContents: () => state.senderStub
}))
vi.mock('./skill-install-management-ipc-handlers', () => ({
  registerSkillInstallManagementIpcHandlers: vi.fn()
}))

import { withSkillIpcRegistrar } from './skill-ipc-main-window'
import { registerSkillCloudIpcHandlers } from './skill-cloud-ipc-handlers'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

const originalCloudCompatEnv = process.env.PELAGO_CLOUD_COMPAT

beforeEach(() => {
  delete process.env.PELAGO_CLOUD_COMPAT
  state.userDataDir = mkdtempSync(join(tmpdir(), 'pelago-skill-cancel-'))
})

afterEach(() => {
  if (originalCloudCompatEnv === undefined) {
    delete process.env.PELAGO_CLOUD_COMPAT
  } else {
    process.env.PELAGO_CLOUD_COMPAT = originalCloudCompatEnv
  }
  if (state.userDataDir) {
    rmSync(state.userDataDir, { recursive: true, force: true })
  }
})

describe('local skill share/install cancel and cleanup channels when Cloud Compatibility is off (D076)', () => {
  it('allows skills:cancelShare, skills:releaseShare, and skills:cancelInstall locally even after Cloud Compatibility is turned off', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const cancelSharedSkillInstall = vi.fn(() => true)
    const runtime = {
      requireStore: () => ({
        getSettings: () => ({ pelagoCloudCompatEnabled: false })
      }),
      cancelSharedSkillInstall
    } as unknown as OrcaRuntimeService

    withSkillIpcRegistrar(
      {
        handle: (channel, handler) => {
          handlers.set(channel, handler as (event: unknown, ...args: unknown[]) => unknown)
        }
      },
      () =>
        registerSkillCloudIpcHandlers(runtime, async () => ({
          skills: [],
          issues: [],
          sources: [],
          scannedAt: 0
        }))
    )

    const validUuid = '11111111-2222-4333-8444-555555555555'
    await expect(
      Promise.resolve(handlers.get('skills:cancelShare')!({ sender: state.senderStub }, validUuid))
    ).resolves.toBeUndefined()
    await expect(
      Promise.resolve(handlers.get('skills:releaseShare')!({ sender: state.senderStub }, validUuid))
    ).resolves.toBeUndefined()
    await expect(
      Promise.resolve(
        handlers.get('skills:cancelInstall')!({ sender: state.senderStub }, { operationId: 'op-1' })
      )
    ).resolves.toEqual({ cancelled: true })
    expect(cancelSharedSkillInstall).toHaveBeenCalledWith('op-1')

    // Outbound cloud calls remain blocked when Cloud Compatibility is off.
    expect(() =>
      handlers.get('skills:listOwnedShares')!({ sender: state.senderStub })
    ).toThrow(/Cloud Compatibility/i)
  })
})
