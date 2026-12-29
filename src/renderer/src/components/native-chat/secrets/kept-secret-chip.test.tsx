// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { findSecretsInAnyLength } from '@/lib/kept-secrets/find-secrets-in-any-length'
import {
  secretsOf,
  splitKeptSecretMarks,
  textWithoutSecrets
} from '@/lib/kept-secrets/kept-secret-mark'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'

const MARK = '\u3014\u5bc6\u7801 k3f9a2b7\u3015'
const WORD = ['Tr1al', 'Only', '9931'].join('-')

afterEach(cleanup)

it('draws a code as a small sign whose text is still the code', () => {
  const { container } = render(<NativeChatMarkdown content={`root, ${MARK}, port 22`} variant="document" />)
  const chip = container.querySelector('[data-pelago-kept-secret="k3f9a2b7"]')
  expect(chip?.textContent).toBe(MARK)
  expect(chip?.querySelector('svg')).toBeTruthy()
  expect(container.textContent?.trim()).toBe(`root, ${MARK}, port 22`)
})

it('takes only real codes for signs', () => {
  expect(splitKeptSecretMarks('\u3014\u9644\u4ef6 1\u3015')).toEqual(['\u3014\u9644\u4ef6 1\u3015'])
  expect(splitKeptSecretMarks(`a${MARK}`)).toEqual([
    'a',
    { word: '\u5bc6\u7801', ref: 'k3f9a2b7', text: MARK }
  ])
})

it('finds a secret at the end of a very long text, and gives the rest back unchanged', () => {
  const text = `${'one line of a log\n'.repeat(20_000)}password: ${WORD}\n`
  const found = findSecretsInAnyLength(text)
  expect(secretsOf(found)).toEqual([{ kind: 'password', value: WORD }])
  expect(textWithoutSecrets(found, () => undefined)).toBe(text)
})
