// In no version: old Pelago data there, the new pair missing, and an empty company without a word.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { decidePelagoDataPlaces } from '../data-places/data-places-in-force'
import { put } from './data-move-company.test-fixture'
import { findUnmovedCompany } from './data-move-finder'

let homeDir = ''
beforeEach(() => {
  homeDir = mkdtempSync(join(tmpdir(), 'pelago-finder-'))
})
afterEach(() => rmSync(homeDir, { recursive: true, force: true }))

const t = (_key: string, fallback: string, values?: Record<string, string | number>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name]))

it.each([
  ['.orca/bots/_shared/MEMORY.md'],
  ['.orca/pelago-credential-vault.enc'],
  ['AppData/Roaming/Orca/pelago-org.sqlite'],
  ['AppData/Roaming/Orca/profiles/default/profile-state.db']
])('a company that is known only by %s', (place) => {
  const appDataDir = join(homeDir, 'AppData', 'Roaming')
  mkdirSync(appDataDir, { recursive: true })
  put(join(homeDir, place))
  for (const turnedOn of [true, false]) {
    const decision = decidePelagoDataPlaces({ platform: 'win32', homeDir, appDataDir, turnedOn })
    // With the mover, the old folders stay in force until they are copied.
    expect(decision.pair).toBe('old')
    expect(findUnmovedCompany(decision, t, true)).toBeNull()
  }
  // Without the mover, later: it says so and names the version that can do it.
  const later = decidePelagoDataPlaces({ platform: 'win32', homeDir, appDataDir, turnedOn: true })
  const found = findUnmovedCompany(later, t, false)
  expect(found?.text).toContain('0.2.25')
  expect(found?.url).toMatch(/^https:\/\/github\.com\/UCAS-ZTC\/Pelago\/releases\/tag\/v0\.2\.25$/)
})

it('says nothing on a fresh computer and after the move', () => {
  for (const reason of ['fresh', 'mark', 'not-used'] as const) {
    expect(findUnmovedCompany({ reason }, t, false)).toBeNull()
  }
})
