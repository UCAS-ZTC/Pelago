import { afterEach, describe, expect, it } from 'vitest'
import { getDiagnosticsStatus } from './index'

const ORIGINAL_TOKEN_URL = process.env.ORCA_DIAGNOSTICS_TOKEN_URL
const ORIGINAL_BUILD_URL = (globalThis as { ORCA_DIAGNOSTICS_TOKEN_URL?: string | null })
  .ORCA_DIAGNOSTICS_TOKEN_URL
const ORIGINAL_BUILD_ID = (globalThis as { ORCA_BUILD_IDENTITY?: 'stable' | 'rc' | null })
  .ORCA_BUILD_IDENTITY

afterEach(() => {
  if (ORIGINAL_TOKEN_URL === undefined) {
    delete process.env.ORCA_DIAGNOSTICS_TOKEN_URL
  } else {
    process.env.ORCA_DIAGNOSTICS_TOKEN_URL = ORIGINAL_TOKEN_URL
  }
  ;(globalThis as { ORCA_DIAGNOSTICS_TOKEN_URL?: string | null }).ORCA_DIAGNOSTICS_TOKEN_URL =
    ORIGINAL_BUILD_URL
  ;(globalThis as { ORCA_BUILD_IDENTITY?: 'stable' | 'rc' | null }).ORCA_BUILD_IDENTITY =
    ORIGINAL_BUILD_ID
})

describe('getDiagnosticsStatus uploadConfigured', () => {
  it('reports uploadConfigured as false when no diagnostics token endpoint is configured', () => {
    delete process.env.ORCA_DIAGNOSTICS_TOKEN_URL
    ;(globalThis as { ORCA_DIAGNOSTICS_TOKEN_URL?: string | null }).ORCA_DIAGNOSTICS_TOKEN_URL =
      null
    ;(globalThis as { ORCA_BUILD_IDENTITY?: 'stable' | 'rc' | null }).ORCA_BUILD_IDENTITY = null

    const status = getDiagnosticsStatus() as ReturnType<typeof getDiagnosticsStatus> & {
      uploadConfigured?: boolean
    }
    expect(status.uploadConfigured).toBe(false)
  })

  it('reports uploadConfigured as true when ORCA_DIAGNOSTICS_TOKEN_URL is configured', () => {
    process.env.ORCA_DIAGNOSTICS_TOKEN_URL = 'https://diagnostics.example.test/token'
    ;(globalThis as { ORCA_BUILD_IDENTITY?: 'stable' | 'rc' | null }).ORCA_BUILD_IDENTITY = null

    const status = getDiagnosticsStatus() as ReturnType<typeof getDiagnosticsStatus> & {
      uploadConfigured?: boolean
    }
    expect(status.uploadConfigured).toBe(true)
  })
})
