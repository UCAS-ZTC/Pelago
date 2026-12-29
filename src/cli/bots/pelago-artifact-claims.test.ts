import { describe, expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { formatHelp } from '../discovery/help'
import { PELAGO_ARTIFACT_COMMAND_SPECS } from '../specs/pelago-artifacts'
import { parseClaims } from './pelago-artifact-claims'
import { PELAGO_ARTIFACT_HANDLERS } from './pelago-artifacts'

function errorOf(claims: unknown): string {
  try {
    parseClaims(typeof claims === 'string' ? claims : JSON.stringify(claims))
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return 'accepted'
}

const GOOD = { extractionClass: 'headcount', extractionText: 'The team has five engineers' }

describe('claims of `bot artifact verify`', () => {
  it('accepts a bare array and the claims/extractions wrappers', () => {
    expect(parseClaims(JSON.stringify([GOOD]))).toEqual([GOOD])
    expect(parseClaims(JSON.stringify({ claims: [GOOD] }))).toEqual([GOOD])
    expect(parseClaims(JSON.stringify({ extractions: [GOOD] }))).toEqual([GOOD])
  })

  it('names the wrong field and the wrong claim, and shows the format', () => {
    const message = errorOf([GOOD, { extractionClass: 'a', text: 'b' }, { claim: 'c' }, 'd'])
    expect(message).not.toContain('Claim 1:')
    expect(message).toContain(
      'Claim 2: missing "extractionText"; unknown field "text" (use "extractionText").'
    )
    expect(message).toContain(
      'Claim 3: missing "extractionClass"; missing "extractionText"; unknown field "claim" (use "extractionText").'
    )
    expect(message).toContain('Claim 4: must be an object')
    expect(message).toMatch(
      /Example: \[\{"extractionClass":"headcount","extractionText":"[^"]+"\}\]/
    )
  })

  it('explains a wrong value, broken JSON, an empty list and a long list of mistakes', () => {
    expect(errorOf([{ ...GOOD, extractionText: 5 }])).toMatch(/Claim 1: "extractionText": \S/)
    expect(errorOf([{ ...GOOD, extractionClass: '' }])).toMatch(/Claim 1: "extractionClass": \S/)
    expect(errorOf('[{')).toContain('not valid JSON')
    expect(errorOf([])).toContain('at least one claim')
    expect(errorOf(Array.from({ length: 9 }, () => ({})))).toContain('4 more claims are wrong')
  })

  it('shows the format and an example in the help', () => {
    const help = formatHelp(PELAGO_ARTIFACT_COMMAND_SPECS, ['bot', 'artifact', 'verify'])
    expect(help).toContain('"extractionClass"')
    expect(help).toContain('"extractionText"')
    expect(help).toContain('Example: [{')
  })

  it('prints which claim was refused and both numbers', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const verification = {
      totalClaims: 2,
      groundedCount: 0,
      groundingRate: 0,
      ungroundedCount: 2,
      verdict: 'ungrounded',
      ungroundedTexts: ['five engineers', 'nine cats'],
      numberMismatches: [
        { claimText: 'five engineers', claimNumber: 'five', sourceNumber: 'three' }
      ]
    }
    const call = vi.fn(async () => ({
      result: { artifact: { artifactId: 'art_1', title: 'Facts', verification, spans: [] } }
    }))
    await PELAGO_ARTIFACT_HANDLERS['bot artifact verify']!({
      flags: new Map([
        ['title', 'Facts'],
        ['text', 'three engineers'],
        ['claims-json', JSON.stringify([GOOD])]
      ]),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler only uses client.call.
      client: { call } as unknown as HandlerContext['client'],
      json: false,
      cwd: '.',
      rawArgs: []
    })
    const printed = log.mock.calls.flat().join('\n')
    log.mockRestore()
    expect(printed).toContain(
      'Not grounded: five engineers (the claim says "five", the source says "three")'
    )
    expect(printed).toContain('Not grounded: nine cats (not found in the source)')
  })
})
