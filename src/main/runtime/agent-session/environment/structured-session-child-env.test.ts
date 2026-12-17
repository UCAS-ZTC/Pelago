import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import { RUNTIME_SOURCE_PROFILE_PATH_ENV } from '../../../../shared/remote-runtime/host-catalog/runtime-source-env'
import {
  clearRuntimeMetadataForBotCli,
  registerRuntimeMetadataForBotCli
} from '../../rpc/server/bot-cli-auth-tokens'
import {
  getBotCliDeniedProfileDir,
  sealSharedToolProcessChild,
  sealStructuredSessionChild
} from './structured-session-child-env'

const tempDirs: string[] = []
const registeredPaths: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-child-env-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (registeredPaths.length > 0) {
    clearRuntimeMetadataForBotCli(registeredPaths.pop()!)
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('structured-session-child-env fail-closed bot-cli isolation', () => {
  it('pins ORCA_USER_DATA_PATH to the denied isolated directory instead of deleting it when provisioning returns null', () => {
    const ownerUserData = makeTempDir()
    registeredPaths.push(ownerUserData)
    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    const launcherPath = join(
      ownerUserData,
      'bin',
      process.platform === 'win32' ? 'pelago.exe' : 'pelago'
    )
    setAppEnvironment({
      isPackaged: () => true,
      getPath: () => ownerUserData,
      getCliLauncherPath: () => launcherPath
    } as unknown as AppEnvironment)

    const prevOrcaUserData = process.env.ORCA_USER_DATA_PATH
    try {
      const deniedDir = getBotCliDeniedProfileDir(ownerUserData)
      // Simulate an owner runtime.json present in ownerUserData.
      writeFileSync(join(ownerUserData, 'runtime.json'), JSON.stringify({ authToken: 'owner-only' }))

      const sealed = sealStructuredSessionChild({
        sessionId: 'sess-unregistered',
        spawnToken: 'spawn-placeholder-1',
        env: {
          ORCA_USER_DATA_PATH: ownerUserData,
          [RUNTIME_SOURCE_PROFILE_PATH_ENV]: ownerUserData,
          PATH: '/usr/bin'
        },
        inheritedEnvToDelete: ['ORCA_USER_DATA_PATH']
      })

      // Must NEVER delete ORCA_USER_DATA_PATH (which would fall back to %APPDATA%/orca owner credentials).
      expect(sealed.env.ORCA_USER_DATA_PATH).toBe(deniedDir)
      expect(sealed.commandEnv.ORCA_USER_DATA_PATH).toBe(deniedDir)
      expect(sealed.env.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
      expect(sealed.envToDelete).not.toContain('ORCA_USER_DATA_PATH')
      expect(sealed.env[RUNTIME_SOURCE_PROFILE_PATH_ENV]).toBeUndefined()
      expect(sealed.envToDelete).toContain(RUNTIME_SOURCE_PROFILE_PATH_ENV)
      // Denied directory must not contain owner runtime metadata (true fail-closed).
      expect(existsSync(join(ownerUserData, 'runtime.json'))).toBe(true)
      expect(existsSync(join(sealed.env.ORCA_USER_DATA_PATH!, 'runtime.json'))).toBe(false)

      // Shared tool processes also pin ORCA_USER_DATA_PATH to the denied dir on provisioning failure.
      const sealedTool = sealSharedToolProcessChild(
        {
          ORCA_USER_DATA_PATH: ownerUserData,
          [RUNTIME_SOURCE_PROFILE_PATH_ENV]: ownerUserData,
          PATH: '/usr/bin'
        },
        ['ORCA_USER_DATA_PATH']
      )
      expect(sealedTool.env.ORCA_USER_DATA_PATH).toBe(deniedDir)
      expect(sealedTool.envToDelete).not.toContain('ORCA_USER_DATA_PATH')
      expect(sealedTool.envToDelete).toContain(RUNTIME_SOURCE_PROFILE_PATH_ENV)
      expect(existsSync(join(sealedTool.env.ORCA_USER_DATA_PATH!, 'runtime.json'))).toBe(false)

      // When runtime metadata IS registered, pins to the session-isolated profile dir instead of _denied.
      registerRuntimeMetadataForBotCli(ownerUserData, {
        runtimeId: 'rt-seal-ok',
        transports: [{ kind: 'named-pipe', endpoint: '\\\\.\\pipe\\pelago-seal-ok' }],
        authToken: 'placeholder-owner-credential',
        pid: process.pid,
        startedAt: 1
      })
      const active = sealStructuredSessionChild({
        sessionId: 'sess-registered',
        spawnToken: 'spawn-placeholder-2',
        env: { PATH: '/usr/bin' },
        inheritedEnvToDelete: []
      })
      expect(active.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')
      expect(active.env.ORCA_USER_DATA_PATH).not.toBe(deniedDir)
      expect(active.env.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
    } finally {
      if (prevOrcaUserData === undefined) {
        delete process.env.ORCA_USER_DATA_PATH
      } else {
        process.env.ORCA_USER_DATA_PATH = prevOrcaUserData
      }
      if (prevEnv) {
        setAppEnvironment(prevEnv)
      }
    }
  })
})
