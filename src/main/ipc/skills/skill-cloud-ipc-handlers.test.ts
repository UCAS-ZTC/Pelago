import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const senderStub = { isDestroyed: () => false }

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/pelago-test-user-data' },
  ipcMain: { handle: vi.fn() }
}))

vi.mock('../ui', () => ({
  getTrustedUIRendererWebContents: () => senderStub
}))

vi.mock('./skill-install-management-ipc-handlers', () => ({
  registerSkillInstallManagementIpcHandlers: vi.fn()
}))

import { withSkillIpcRegistrar } from './skill-ipc-main-window'
import { registerSkillCloudIpcHandlers } from './skill-cloud-ipc-handlers'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

const CLOUD_SKILL_CHANNELS = [
  'skills:prepareShare',
  'skills:publishShare',
  'skills:cancelShare',
  'skills:releaseShare',
  'skills:resolveShare',
  'skills:installShare',
  'skills:installBundleShare',
  'skills:installPackageVersion',
  'skills:installBundlePackageVersion',
  'skills:cancelInstall',
  'skills:getPackage',
  'skills:listOwnedShares',
  'skills:revokeShare',
  'skills:deletePackage'
] as const

const originalCloudCompatEnv = process.env.PELAGO_CLOUD_COMPAT

beforeEach(() => {
  delete process.env.PELAGO_CLOUD_COMPAT
})

afterEach(() => {
  if (originalCloudCompatEnv === undefined) {
    delete process.env.PELAGO_CLOUD_COMPAT
  } else {
    process.env.PELAGO_CLOUD_COMPAT = originalCloudCompatEnv
  }
})

describe('skill-cloud-ipc-handlers main-process cloud compatibility gate', () => {
  it('rejects every cloud skill IPC channel when pelagoCloudCompatEnabled is false', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    let cloudCompat = false
    const listOwnedSkillShares = vi.fn(async () => ({ status: 'ok', value: [] }))

    const runtime = {
      requireStore: () => ({
        getSettings: () => ({ pelagoCloudCompatEnabled: cloudCompat })
      }),
      listOwnedSkillShares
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

    for (const channel of CLOUD_SKILL_CHANNELS) {
      const handler = handlers.get(channel)
      expect(handler, `missing handler for ${channel}`).toBeDefined()
      expect(() => handler!({ sender: senderStub }, {})).toThrow(/Cloud Compatibility/i)
    }
    expect(listOwnedSkillShares).not.toHaveBeenCalled()

    cloudCompat = true
    const allowedResult = await handlers.get('skills:listOwnedShares')!({ sender: senderStub })
    expect(listOwnedSkillShares).toHaveBeenCalledTimes(1)
    expect(allowedResult).toEqual({ status: 'ok', value: [] })
  })
})
