// The built main program carries only the translations whose keys its source names. Notes of tasks build theirs at run
// time, so all of them were missing in the installed app while every test on the full catalogs was green.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createMainLocaleSubsetPlugin } from '../../../config/build-plugins/main-locale-subset'
import { PELAGO_SYSTEM_NOTE_KEY } from '../../shared/ztc-bots/pelago-system-note'
import full from '../../shared/i18n/pelago-zh.json'

type Entries = { [key: string]: Entries | string }
const at = (catalog: unknown, key: string): Entries =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a catalog is nested objects of strings.
  key.split('.').reduce((entries, name) => entries[name] as Entries, catalog as Entries)

describe('the translations of the built main program', () => {
  it('hold every note of a task', { timeout: 60_000 }, async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the two hooks the build calls, without its context.
    const plugin = createMainLocaleSubsetPlugin() as unknown as {
      buildStart: (this: { meta: { watchMode: boolean } }) => Promise<void>
      load: (id: string) => Promise<string | null>
    }
    await plugin.buildStart.call({ meta: { watchMode: false } })
    const built: unknown = JSON.parse((await plugin.load(resolve('src/shared/i18n/pelago-zh.json')))!)
    expect(at(built, PELAGO_SYSTEM_NOTE_KEY)).toEqual(at(full, PELAGO_SYSTEM_NOTE_KEY))
  })
})
