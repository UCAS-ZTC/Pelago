import { expect, it } from 'vitest'
import { translateZh as t } from '@/i18n/catalog-translate.test-fixture'
import en from '../../../../shared/i18n/pelago-en.json'
import { withReadableExamples } from './pelago-pipeline-blueprint-inputs'
import { PELAGO_PIPELINE_BLUEPRINTS } from './pelago-pipeline-blueprints'

/** Written for a program, not for a reader. */
const SETTINGS = new Set(['', 'auto'])

it('gives every example input of the ready-made templates a Chinese text', () => {
  for (const { id, defaultState } of PELAGO_PIPELINE_BLUEPRINTS) {
    for (const [key, value] of Object.entries(withReadableExamples(defaultState, t) ?? {})) {
      if (!SETTINGS.has(String(value))) {
        expect(value, `${id}.${key}`).toMatch(/[\u4e00-\u9fff]/)
      }
    }
  }
})

it('keeps the English examples in English and whatever a person wrote', () => {
  const examples = new Map(Object.entries(en.pelago.pipelines.bpInput))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: called with a key and a default only.
  const english = ((key: string) => examples.get(key.split('.').at(-1)!)) as typeof t
  for (const { defaultState } of PELAGO_PIPELINE_BLUEPRINTS) {
    expect(withReadableExamples(defaultState, english)).toEqual(defaultState)
  }
  expect(withReadableExamples({ topic: '我的主题', n: 3 }, t)).toEqual({ topic: '我的主题', n: 3 })
  expect(withReadableExamples(undefined, t)).toBeUndefined()
})
