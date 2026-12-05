import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pruneLocalBuildDirs } from './ztc-local-build.mjs'
import { scanFileContent, scanUnifiedDiff } from './ztc-privacy-guard.mjs'

const EMPTY_ALLOWLIST = {
  ignorePaths: new Set(),
  ignorePathPrefixes: [],
  skipHeuristicRegexes: []
}

describe('Pelago privacy guard', () => {
  it('blocks real API keys, private keys, machine-local paths, LAN IPs, and forbidden files', () => {
    const sample = [
      'const key = "sk-proj-1234567890abcdefghijklmnop"',
      'const gh = "ghp_1234567890abcdefghijklmnopqrstuvwxyz"',
      'const pem = "-----BEGIN PRIVATE KEY-----"',
      'const winPath = "C:\\\\Users\\\\johndoe\\\\Documents\\\\secrets.txt"',
      'const lan = "http://192.168.1.42:8080/api"'
    ].join('\n')

    const hits = scanFileContent('src/demo/leak.ts', sample, {
      allowlist: EMPTY_ALLOWLIST,
      localDenylist: []
    })
    const ids = new Set(hits.map((h) => h.ruleId))
    expect(ids.has('openai-key')).toBe(true)
    expect(ids.has('github-token')).toBe(true)
    expect(ids.has('pem-private-key')).toBe(true)
    expect(ids.has('windows-local-path')).toBe(true)
    expect(ids.has('private-lan-ip')).toBe(true)

    const envHits = scanFileContent('.env.local', 'PORT=3000', {
      allowlist: EMPTY_ALLOWLIST,
      localDenylist: []
    })
    expect(envHits.some((h) => h.ruleId === 'env-file')).toBe(true)

    const walHits = scanFileContent('pelago-org.sqlite-wal', '', {
      allowlist: EMPTY_ALLOWLIST,
      localDenylist: []
    })
    expect(walHits.some((h) => h.ruleId === 'database-file')).toBe(true)

    // Heuristic-skipped prefixes (e.g. docs/assets/) MUST still catch high-confidence secrets & local denylist.
    const prefixAllowlist = {
      ignorePaths: new Set(),
      ignorePathPrefixes: ['docs/assets/'],
      skipHeuristicRegexes: []
    }
    const secretInDocs = scanFileContent(
      'docs/assets/note.md',
      'token=ghp_1234567890abcdefghijklmnopqrstuvwxyz\nMY_SECRET_HOST ztc-privacy-allow',
      { allowlist: prefixAllowlist, localDenylist: ['MY_SECRET_HOST'] }
    )
    expect(secretInDocs.some((h) => h.ruleId === 'github-token')).toBe(true)
    expect(secretInDocs.some((h) => h.ruleId === 'local-denylist')).toBe(true)
  })

  it('allows public author identity, public emails, localhost loopback, and .env.example', () => {
    const safe = [
      '// Author: Zhang Tiancong <zhangtiancong23@mails.ucas.ac.cn>',
      'const webhook = "http://127.0.0.1:48791/events/custom"',
      'const placeholder = "C:\\\\Users\\\\<user>\\\\project"'
    ].join('\n')

    const hits = scanFileContent('.env.example', safe, {
      allowlist: EMPTY_ALLOWLIST,
      localDenylist: []
    })
    expect(hits).toEqual([])
  })

  it('scans only added lines in unified diffs for pre-push checks', () => {
    const diff = [
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,2 +1,2 @@',
      '-const oldKey = "ghp_000000000000000000000000000000000000"',
      '+const ok = "http://127.0.0.1:48791"'
    ].join('\n')

    const clean = scanUnifiedDiff(diff, { allowlist: EMPTY_ALLOWLIST, localDenylist: [] })
    expect(clean).toEqual([])
  })
})

describe('pruneLocalBuildDirs', () => {
  it('retains strictly the latest 2 local test installer directories', () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-local-builds-'))
    try {
      const dirs = [
        '20261201-100000-0.0.1-local.1',
        '20261202-100000-0.0.1-local.2',
        '20261203-100000-0.0.1-local.3',
        '20261204-100000-0.0.1-local.4'
      ]
      for (const name of dirs) {
        mkdirSync(join(root, name))
      }
      const { kept, removed } = pruneLocalBuildDirs(root, 2)
      expect(kept).toEqual(['20261204-100000-0.0.1-local.4', '20261203-100000-0.0.1-local.3'])
      expect(removed).toEqual(['20261202-100000-0.0.1-local.2', '20261201-100000-0.0.1-local.1'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
