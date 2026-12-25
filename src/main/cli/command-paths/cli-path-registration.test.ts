import { describe, expect, it } from 'vitest'
import { CliPathRegistration } from './cli-path-registration'
import type { WindowsUserPathReadResult } from './windows-user-path-registry'

class TestCliPathRegistration extends CliPathRegistration {
  probe(pathDirectory: string) {
    return this.probePathConfiguration(pathDirectory)
  }

  readForMutation() {
    return this.readWindowsUserPathForMutation()
  }
}

function createRegistration(result: WindowsUserPathReadResult): TestCliPathRegistration {
  return new TestCliPathRegistration({
    platform: 'win32',
    isPackaged: true,
    userDataPath: 'C:\\tmp\\pelago-user-data',
    appPath: 'C:\\tmp\\pelago-app',
    userPathReader: async () => result,
    userPathMutationReader: async () => result
  })
}

describe('[R2-23] CliPathRegistration structured Windows PATH error codes', () => {
  it('propagates [windows_path_<code>] for probePathConfiguration and readWindowsUserPathForMutation', async () => {
    const cases: {
      code: 'registry_key_unreadable' | 'registry_value_unsupported' | 'registry_value_unreadable'
      detail: string
    }[] = [
      {
        code: 'registry_key_unreadable',
        detail: 'Pelago could not read the Windows user PATH registry key.'
      },
      {
        code: 'registry_value_unsupported',
        detail: 'The Windows user PATH registry value has an unsupported format.'
      },
      {
        code: 'registry_value_unreadable',
        detail: 'Pelago could not read the Windows user PATH registry value.'
      }
    ]

    for (const item of cases) {
      const reg = createRegistration({ state: 'unknown', code: item.code, detail: item.detail })
      const probe = await reg.probe('C:\\Users\\test\\AppData\\Local\\Programs\\Pelago\\bin')
      expect(probe.configured).toBeNull()
      expect(probe.detail).toBe(`[windows_path_${item.code}] ${item.detail}`)

      await expect(reg.readForMutation()).rejects.toThrow(
        `[windows_path_${item.code}] ${item.detail} No PATH changes were made.`
      )
    }
  })
})
