import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { findRunnerDrift, TEST_RUNNERS } from './check-test-file-runners.mjs'

const ROOT = path.resolve(import.meta.dirname, '../../../..')

describe('check-test-file-runners Pelago workflow wiring', () => {
  it('verifies Pelago CI workflows (pelago-ci, pelago-installer-ci, pelago-privacy-check) with zero runner drift', () => {
    const problems = findRunnerDrift(TEST_RUNNERS, (relPath) => {
      try {
        return readFileSync(path.join(ROOT, relPath), 'utf8')
      } catch {
        return null
      }
    })
    expect(problems).toEqual([])

    const unitRunner = TEST_RUNNERS.find((runner) => runner.name === 'unit (config/vitest.config.ts)')
    expect(unitRunner?.sources).toEqual([
      '.github/workflows/pelago-ci.yml',
      '.github/workflows/pelago-installer-ci.yml',
      '.github/workflows/pelago-privacy-check.yml'
    ])
  })
})
