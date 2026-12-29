import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ORCAD_TEMPLATE_TARGETS } from '../../../../src/shared/node-runtime/node-runtime-pin.ts'
import { MATRIX_SLOTS } from './build-orcad-prebuilds.mjs'

const WORKFLOW = join(
  import.meta.dirname,
  '../../../../.github/workflows/pelago-release-windows.yml'
)

describe('slots of the Windows release', () => {
  it('are the same in the workflow, the prebuild matrix and the packaged template', () => {
    const workflow = readFileSync(WORKFLOW, 'utf8')
    const built = [...workflow.matchAll(/^\s*- slot: (\S+)\s*$/gm)].map((match) => match[1])
    expect(built.toSorted()).toEqual([...MATRIX_SLOTS].toSorted())
    expect([...ORCAD_TEMPLATE_TARGETS].toSorted()).toEqual([...MATRIX_SLOTS].toSorted())
  })

  it('wait for no macOS machine', () => {
    expect(readFileSync(WORKFLOW, 'utf8')).not.toMatch(/^\s*(?:os|runs-on): macos/m)
  })
})
