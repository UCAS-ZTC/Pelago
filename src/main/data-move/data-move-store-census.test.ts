// Nobody adds a place for data without a decision about the move: this test reads the source of the
// product, finds every table and every name below the two folders, and looks them up.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  COMPANY_DATABASES,
  isCompanyDatabaseName,
  isInternalTable
} from './data-move-database-table'
import { treatmentOf } from './data-move-file-table'
import {
  COMPUTED_PLACES,
  COPIED_FILES,
  COPIED_FOLDERS,
  INNER_PLACES,
  LEFT_OUT_PLACES,
  MIXED_FOLDERS,
  MUST_FILES,
  PLACES_ELSEWHERE,
  SEALED_FILES
} from './data-move-named-places'

const SOURCE = join(process.cwd(), 'src')
const NOT_PRODUCT_RE =
  /\.test\.|\.spec\.|fixture|test-(?:harness|support|helpers|database)|\/testing\//
let files: { name: string; text: string }[] = []

beforeAll(() => {
  files = ['main', 'shared', 'cli'].flatMap((part) =>
    readdirSync(join(SOURCE, part), { recursive: true, withFileTypes: true }).flatMap((entry) => {
      const path = join(entry.parentPath, entry.name)
      const name = relative(SOURCE, path).replaceAll('\\', '/')
      return entry.isFile() &&
        name.endsWith('.ts') &&
        !NOT_PRODUCT_RE.test(name) &&
        !name.startsWith('main/data-move/')
        ? [{ name, text: readFileSync(path, 'utf8') }]
        : []
    })
  )
}, 60_000)

/** Value of `const NAME = '...'`, in the same file or exported by another one. */
function valueOf(name: string, text: string): string | null {
  const found = (source: string) =>
    new RegExp(`(?:const|let) ${name}\\b[^=\\n]*=\\s*['\`]([^'\`]+)['\`]`).exec(source)?.[1]
  return (
    found(text) ??
    files.map((file) => (file.text.includes(name) ? found(file.text) : undefined)).find(Boolean) ??
    null
  )
}

const DATABASES_OF_OTHERS: Readonly<Record<string, string>> = {
  'main/ai-vault-search/': 'search index below ai-vault, left out',
  'main/ai-vault/parse-cache/': 'index below ai-vault, left out',
  'main/browser/cookies/': 'a temporary file while cookies are imported',
  'main/native-chat/agent-session-journal/history-import/': 'a temporary database'
}

describe('tables', () => {
  const named = new Set(COMPANY_DATABASES.flatMap((database) => Object.keys(database.tables)))

  it('every table the product creates is in the table of places', () => {
    const missing = files.flatMap(({ name, text }) => {
      if (Object.keys(DATABASES_OF_OTHERS).some((folder) => name.startsWith(folder))) {
        return []
      }
      return [
        ...text.matchAll(
          /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:\$\{(\w+)\}|["`]?(\w+)["`]?)\s*\(/g
        )
      ].flatMap(([, constant, literal]) => {
        const table = constant ? valueOf(constant, text) : literal
        // Made while a table is rebuilt, and gone again when that is done.
        const final = (table ?? '').replace(/_(?:next|new|v\d+)$/, '')
        return named.has(final) || isInternalTable(final) ? [] : [`${table ?? constant} in ${name}`]
      })
    })
    expect(missing).toEqual([])
  })

  it('no table has two lines, and every line names something the product knows', () => {
    const all = files.map((file) => file.text).join('\n')
    const gone = [...named].filter(
      // Codex makes this one itself.
      (table) => table !== 'threads' && !all.includes(table)
    )
    expect(gone).toEqual([])
    for (const database of COMPANY_DATABASES) {
      for (const [table, treatment] of Object.entries(database.tables)) {
        expect(treatment.why, `${database.name}.${table}`).not.toBe('')
      }
    }
  })

  it('every database file the product names is known', () => {
    const theirs =
      /^(?:cookies|db|index|session-search|sessions|state|store|backup|profile|snapshot|journal|openbot|opencode|opencode-next|TCC|Thumbs|thumbs|ehthumbs|ehthumbs_vista|work|aiVault\.parseCache|pelago\.storage\.keywords)\.(?:db|sqlite)$/
    const names = new Set(
      files.flatMap(({ text }) =>
        [...text.matchAll(/['"`/]([\w.-]+\.(?:db|sqlite))['"`]/g)].map((match) => match[1])
      )
    )
    const unknown = [...names].filter((name) => !isCompanyDatabaseName(name) && !theirs.test(name))
    expect(unknown).toEqual([])
  })
})

describe('files and folders', () => {
  const FOLDER_SOURCE =
    String.raw`(?:[\w.]*[uU]serData(?:Path|Dir|Folder)?(?:\(\))?` +
    String.raw`|[\w.]*getPath\('userData'\)|get(?:Canonical|Profile|Orca)UserDataPath\(\)` +
    String.raw`|(?:args\.)?dataRoot|stateDirectory|defaultModelFabricDataDir\(\)|pelagoHomeFolder\(\w*\))`
  const PLACE_RE = new RegExp(
    String.raw`(?:join|resolve)\(\s*(?:[\w.]+\s*\?\?\s*)?${FOLDER_SOURCE}\s*,\s*` +
      String.raw`(?:'([^']+)'|(\.{0,3}[\w.]+)(?:\([^)]*\))?|\x60([^\x60]+)\x60)`,
    'g'
  )
  const known = new Set([
    ...MUST_FILES,
    ...SEALED_FILES,
    ...COPIED_FILES,
    ...COPIED_FOLDERS,
    ...MIXED_FOLDERS,
    ...LEFT_OUT_PLACES,
    ...INNER_PLACES,
    ...PLACES_ELSEWHERE
  ])

  it('every name below the two folders is in the list of places', () => {
    const missing = new Set<string>()
    for (const { name, text } of files) {
      for (const [, literal, constant, template] of text.matchAll(PLACE_RE)) {
        const bare = (constant ?? '').replace(/^\.+/, '')
        // A lower-case word is a parameter: its value is named where the call is.
        if (bare && !/^[A-Z][A-Z_0-9]+$/.test(bare) && !(bare in COMPUTED_PLACES)) {
          continue
        }
        const place = literal ?? (constant ? valueOf(bare, text) : template) ?? bare
        const first = place.split('/')[0]
        const isComputed = [bare, place].some((word) =>
          Object.keys(COMPUTED_PLACES).some((key) => word === key || word.includes(key))
        )
        if (!known.has(first) && !isComputed && !isCompanyDatabaseName(first)) {
          missing.add(`${place} in ${name}`)
        }
      }
    }
    expect([...missing]).toEqual([])
  })

  it('the file table does what the list says', () => {
    const both = ['home', 'data'] as const
    const ways = (names: readonly string[]) =>
      names.map((name) => `${name} ${treatmentOf(both, name).way}`)
    expect(ways(MUST_FILES)).toEqual(MUST_FILES.map((name) => `${name} text`))
    for (const names of [SEALED_FILES, COPIED_FILES, COPIED_FOLDERS]) {
      // `home` and `data` together put identities under the rule of the home folder first.
      const copied = names.map((name) => `${name} ${treatmentOf(['data'], name).way}`)
      expect(copied).toEqual(names.map((name) => `${name} copy`))
    }
    expect(ways(LEFT_OUT_PLACES)).toEqual(LEFT_OUT_PLACES.map((name) => `${name} left-out`))
  })

  it.each([
    ['bots/lin/uv.lock', 'copy'],
    ['bots/lin/logs/a.log', 'copy'],
    ['bots/lin/daemon/x', 'copy'],
    ['bots/lin/settings.json', 'copy'],
    ['bots/lin/work/SOUL.md', 'copy'],
    ['bots/lin/pelago-org.sqlite', 'copy'],
    ['bots/lin/.orca/bot-tools.json', 'text'],
    ['bots/lin/SOUL.md', 'text'],
    ['bots/_shared/pelago-model-ledger.sqlite', 'database'],
    ['bots/_shared/skills/a/notes.json', 'copy'],
    ['profiles/a/profile-state.db', 'database'],
    ['profiles/a/profile-state.db.backup.1700000000000-x.db', 'database'],
    ['profiles/a/profile-state-corrupt-1-x/profile-state.db', 'copy'],
    ['profiles/a/orca-data.json.bak.1', 'text'],
    ['profiles/a/orca-data.json.sqlite-export.7.json', 'text'],
    ['orca-profile-index.json.bak', 'text'],
    ['pelago-model-fabric-keys.enc.bak', 'copy'],
    ['pelago-model-providers.json.bad-1700000000000', 'copy'],
    ['bots/lin/work/plan.json.bak', 'copy'],
    ['plugins/a/package.json', 'copy'],
    ['something nobody knows/x.json', 'copy'],
    ['ai-vault/session-search.sqlite', 'left-out'],
    ['Partitions/mail/Cookies', 'copy'],
    ['Partitions/mail/Cache/data_1', 'left-out'],
    ['codex-accounts/a/home/auth.json', 'copy'],
    ['codex-accounts/a/home/config.toml', 'text'],
    ['codex-accounts/a/home/sessions/2026/r.jsonl', 'copy']
  ])('%s: %s', (path, way) => {
    expect(treatmentOf(['home', 'data'], path).way).toBe(way)
  })
})
