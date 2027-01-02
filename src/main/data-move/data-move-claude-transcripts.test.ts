// The chats of employees with Claude go on after the move: the transcript is found under the new name.
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { encodeClaudeProjectPath } from '../ai-vault/scanners/claude/claude-project-dir-encoding'
import { carryClaudeTranscripts, claudeProjectFolders } from './data-move-claude-transcripts'
import { put } from './data-move-company.test-fixture'
import { dataMovePlan } from './data-move-plan'

let home = ''
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'claude-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const plan = () =>
  dataMovePlan({
    fromHome: join(home, '.orca'),
    fromData: join(home, 'Orca'),
    toHome: join(home, '.pelago'),
    toData: join(home, 'Pelago')
  })

it('gives the transcripts of employees a second name and leaves everybody else alone', async () => {
  const projects = join(home, '.claude', 'projects')
  const bucket = (folder: string) => join(projects, encodeClaudeProjectPath(join(home, folder)))
  put(join(bucket('.orca/bots/lin'), 'chat.jsonl'), '{"turn":1}\n')
  put(join(bucket('.orca/bots/lin'), 'chat', 'subagents', 'a.jsonl'), '{}\n')
  put(join(bucket('.orca/bots/lin/work'), 'other.jsonl'), '{}\n')
  put(join(bucket('.orca-remote/x'), 'server.jsonl'), '{}\n')
  put(join(bucket('code'), 'mine.jsonl'), '{}\n')
  const before = readdirSync(projects)
  // The accounts inside Pelago share the same folder by a link.
  mkdirSync(join(home, 'Pelago', 'claude-profiles', 'a', 'home'), { recursive: true })
  symlinkSync(projects, join(home, 'Pelago', 'claude-profiles', 'a', 'home', 'projects'))

  const folders = claudeProjectFolders(home, {})
  expect(await carryClaudeTranscripts(plan(), folders)).toEqual({
    folders: 2,
    files: 3,
    cutNames: [],
    failed: []
  })
  const moved = bucket('.pelago/bots/lin')
  expect(readFileSync(join(moved, 'chat.jsonl'), 'utf8')).toBe('{"turn":1}\n')
  expect(readdirSync(join(moved, 'chat', 'subagents'))).toEqual(['a.jsonl'])
  expect(readdirSync(projects)).toHaveLength(before.length + 2)
  // Going on under the new name is seen under the old one: the earlier version can go on as well.
  appendFileSync(join(moved, 'chat.jsonl'), '{"turn":2}\n')
  expect(readFileSync(join(bucket('.orca/bots/lin'), 'chat.jsonl'), 'utf8')).toContain('"turn":2')
  // A second run finds everything done.
  expect((await carryClaudeTranscripts(plan(), folders)).files).toBe(0)
})

it('names a folder whose name Claude cut short', async () => {
  const long = encodeClaudeProjectPath(join(home, '.orca', 'bots', 'x'.repeat(230)))
  put(join(home, '.claude', 'projects', `${long.slice(0, 200)}-abc123`, 'chat.jsonl'))
  const carried = await carryClaudeTranscripts(plan(), claudeProjectFolders(home, {}))
  expect(carried.cutNames).toHaveLength(1)
  expect(carried.files).toBe(0)
})
