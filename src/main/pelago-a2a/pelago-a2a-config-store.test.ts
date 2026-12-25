import { describe, expect, it } from 'vitest'
import { createDefaultPelagoA2aConfig } from './pelago-a2a-config-store'

describe('[R1-52] Pelago A2A default config', () => {
  it('defaults A2A companyDescription to empty string instead of generic boilerplate', () => {
    const cfg = createDefaultPelagoA2aConfig()
    expect(cfg.server.companyDescription).toBe('')
  })
})
