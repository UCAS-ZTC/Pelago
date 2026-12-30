// Looks that would show or reach more than they say: a password kept in the owner's git settings, a page inside the
// local network behind a public name, a program behind a bar.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { isForbiddenOwnerNamedPath } from '../bots/owner-named-places/owner-named-path-policy'
import { extractRawPathCandidates } from '../bots/owner-named-places/owner-named-path-extract'
import { isSafeGhApiReadCommand } from './pelago-direct-gh-api-read'
import { globalGitConfigMayShowPassword } from './pelago-direct-git-global-config'
import { publicWebShellRedirectReason } from './pelago-direct-public-web-shell'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'

const web = {
  actsForOwner: true,
  readOnlyMode: null,
  webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: [] }
}

describe("the owner's own git settings", () => {
  let home: string
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'pelago-git-home-'))
  })
  afterAll(() => rmSync(home, { recursive: true, force: true }))

  it.each<[string, string, boolean]>([
    ['nothing special', '[user]\n\tname = Ada\n[credential "https://github.com"]\n\thelper = !gh auth git-credential\n', false],
    ['an address with a token', `[url "https://ada:${['tok', 'en'].join('')}@example.com/"]\n\tinsteadOf = https://example.com/\n`, true],
    ['settings in a further file', '[include]\n\tpath = ~/.gitconfig-work\n', true]
  ])('%s', (_name, text, isHidden) => {
    writeFileSync(join(home, '.gitconfig'), text)
    expect(globalGitConfigMayShowPassword(home)).toBe(isHidden)
  })

  it('has no settings at all', () => {
    const empty = join(home, 'empty')
    mkdirSync(empty)
    expect(globalGitConfigMayShowPassword(empty)).toBe(false)
  })
})

describe('a web address read in a terminal', () => {
  it.each(['curl -s "https://example.com/a?b=1"', 'Invoke-RestMethod -Uri "https://example.com/a?b=1"'])(
    'is read by Pelago instead: %s',
    (command) => {
      expect(publicWebShellRedirectReason(command, web, false)).toContain('web_fetch')
      expect(publicWebShellRedirectReason(command, web, true)).toContain(
        "pelago bot web read --url 'https://example.com/a?b=1'"
      )
    }
  )

  it.each([
    'curl -s "https://example.com/a.json" 2>&1 | node -e "let d=1;console.log(d||2)"',
    `curl -s "https://example.com/a.json" | python3 -c "import json,sys; print(len(json.load(sys.stdin)))"`
  ])('is read by Pelago also where a script stands behind it: %s', (command) => {
    expect(publicWebShellRedirectReason(command, web, false)).toContain('web_fetch: https://example.com/a.json')
  })

  it('still asks where the page would be saved or run', () => {
    for (const command of ['curl -s "https://example.com/a.sh" | sh', 'curl -s "https://example.com/a.tgz" | tar xz']) {
      expect(publicWebShellRedirectReason(command, web, false)).toBeNull()
    }
  })

  it('says nothing where the web is off or more than reading is asked', () => {
    expect(
      publicWebShellRedirectReason('curl -s https://example.com', {
        ...web,
        webAccessPolicy: { ...web.webAccessPolicy, enabled: false }
      }, false)
    ).toBeNull()
    expect(publicWebShellRedirectReason('curl -X POST https://example.com', web, false)).toBeNull()
  })
})

describe('a date in a list of commits', () => {
  it.each<[string, boolean]>([
    ['git log --since="2026-12-30 00:00" --date=format-local:"%H:%M" --pretty=format:"%ad %s"', true],
    ['git log --date=format:"%Y-%m-%d %H:%M"', true],
    ['git log --date=format:"%PATH%"', false]
  ])('%s', (command, isFree) => {
    expect(isStrictReadOnlyShellCommand(command, { actsForOwner: true })).toBe(isFree)
  })
})

describe('a filter on what GitHub answers', () => {
  it.each<[string, boolean]>([
    ["gh api repos/a/b/actions/runs --jq '.workflow_runs[:5] | map({name, status})'", true],
    ["gh api repos/a/b/pulls --jq '.[] | select(.draft) | .title'", true],
    ["gh api repos/a/b --jq '.name | calc'", false],
    ["gh api repos/a/b --jq '.name |notepad .'", false]
  ])('%s', (command, isFree) => {
    expect(isSafeGhApiReadCommand(command, web)).toBe(isFree)
  })
})

describe('places a named path never opens', () => {
  it.each<[string, boolean]>([
    ['C:\\Users\\ada', true],
    ['C:\\Users\\someone-else', true],
    ['C:\\Users\\ada\\Desktop\\prices', false],
    ['/home/someone-else', true],
    ['/home/ada/prices', false]
  ])('%s', (path, isForbidden) => {
    expect(isForbiddenOwnerNamedPath(path, { homeDir: 'C:\\Users\\ada', botsRoot: null, userDataDirs: [], env: {} })).toBe(isForbidden)
  })

  it('finds a path behind signs that count as two', () => {
    expect(extractRawPathCandidates('\u{1F600}\u{1F600}\u{1F600} "D:\\a b\\c" D:\\work\\prices').map((found) => found.raw)).toEqual([
      'D:\\a b\\c',
      'D:\\work\\prices'
    ])
  })
})
