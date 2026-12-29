// What a ready-made workflow asks its employees for is written in the code and in three word files, and the word
// files win. For a while eight of them were older than the code: the places a user had typed in were never used.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import en from '../../../../shared/i18n/pelago-en.json'
import zhHant from '../../../../shared/i18n/pelago-zh-Hant.json'
import zh from '../../../../shared/i18n/pelago-zh.json'

const PROMPT_RE = /\bt\(\s*'(pelago\.pipelines\.bp\.[\w.]*Prompt)',\s*'((?:[^'\\]|\\.)*)'/g

function wordOf(words: unknown, key: string): string {
  const found = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], words)
  return typeof found === 'string' ? found : ''
}

const prompts = readdirSync(import.meta.dirname)
  .filter((name) => /blueprint.*\.ts$/.test(name) && !name.includes('.test.'))
  .flatMap((name) => [...readFileSync(join(import.meta.dirname, name), 'utf8').matchAll(PROMPT_RE)])
  .map(([, key, text]): [string, string] => [key!, text!.replace(/\\n/g, '\n').replace(/\\'/g, "'")])

/** The places filled in from the run, and the fields of the answer that later steps read. */
const needs = (text: string): string[] =>
  [...text.matchAll(/\{\{[^}]+\}\}|"[a-zA-Z]+"(?=:)/g)].map(([part]) => part).toSorted()

describe('the prompts of the ready-made workflows', () => {
  it('are found', () => {
    expect(prompts.length).toBeGreaterThan(12)
  })

  it.each(prompts)('%s is the same in English and asks for the same in every language', (key, text) => {
    expect(wordOf(en, key)).toBe(text)
    expect(needs(wordOf(zh, key))).toEqual(needs(text))
    expect(needs(wordOf(zhHant, key))).toEqual(needs(text))
  })
})
