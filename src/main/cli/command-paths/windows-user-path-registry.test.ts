import { describe, expect, it } from 'vitest'
import { WindowsUserPathRegistryReader } from './windows-user-path-registry'

describe('WindowsUserPathRegistryReader Pelago diagnostics', () => {
  it('reports Pelago-branded errors when registry key or value cannot be read', async () => {
    const missingKeyReader = new WindowsUserPathRegistryReader({
      platform: 'win32',
      registryLoader: async () =>
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal mock for missing key branch.
        ({ HK: { CU: 0 }, getRegistryKey: () => null }) as never
    })
    expect(await missingKeyReader.readFresh()).toEqual({
      state: 'unknown',
      code: 'registry_key_unreadable',
      detail: 'Pelago could not read the Windows user PATH registry key.'
    })

    const throwingReader = new WindowsUserPathRegistryReader({
      platform: 'win32',
      registryLoader: async () => {
        throw new Error('access denied')
      }
    })
    expect(await throwingReader.readFresh()).toEqual({
      state: 'unknown',
      code: 'registry_value_unreadable',
      detail: 'Pelago could not read the Windows user PATH registry value.'
    })
  })
})
