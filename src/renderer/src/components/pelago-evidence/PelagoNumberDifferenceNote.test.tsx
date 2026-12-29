// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import en from '../../../../shared/i18n/pelago-en.json'
import zhHant from '../../../../shared/i18n/pelago-zh-Hant.json'
import zh from '../../../../shared/i18n/pelago-zh.json'
import { PelagoNumberDifferenceNote, PelagoUngroundedClaimList } from './PelagoNumberDifferenceNote'

afterEach(cleanup)

describe('PelagoNumberDifferenceNote', () => {
  it('names the number in the claim and the one in the source', () => {
    const { container } = render(
      <PelagoNumberDifferenceNote difference={{ claimNumber: '5', sourceNumber: '1' }} />
    )
    expect(container.textContent).toMatch(/5.*1/)
  })

  it('renders nothing without a difference and lists each refused claim with its own', () => {
    expect(render(<PelagoNumberDifferenceNote difference={undefined} />).container.innerHTML).toBe(
      ''
    )
    const { container } = render(
      <PelagoUngroundedClaimList
        texts={['five engineers', 'nine cats']}
        mismatches={[{ claimText: 'five engineers', claimNumber: 'five', sourceNumber: 'three' }]}
      />
    )
    const items = [...container.querySelectorAll('li')].map((item) => item.textContent)
    expect(items[0]).toContain('three')
    expect(items[1]).toBe('nine cats')
  })

  it('speaks of a word, not of a number, when a negation is only in the claim', () => {
    const { container } = render(
      <PelagoNumberDifferenceNote
        difference={{ kind: 'wording', claimNumber: 'never', sourceNumber: null }}
      />
    )
    expect(container.textContent).toContain('never')
    expect(container.textContent).not.toContain('number')
  })

  it('has its text in all three languages', () => {
    for (const catalog of [en, zh, zhHant]) {
      const texts = catalog.pelago.evidence
      expect(texts.numberDiffers).toMatch(/\{\{claim\}\}.*\{\{source\}\}/)
      expect(texts.wordNotInSource).toContain('{{claim}}')
      expect(texts.numberNotInSource).toContain('{{claim}}')
      expect(texts.numberLeftOut).toContain('{{source}}')
    }
  })
})
