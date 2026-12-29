// A newly hired employee has no permission of their own, so their chats start in Ask. Their notes, memory and
// work must not make the owner click for every change all the same.
import { describe, expect, it } from 'vitest'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

const HOME = 'C:/Users/owner/.orca/bots/secretary'

const command = (text: string, over: Partial<Parameters<typeof classifyDirectToolPolicy>[2]> = {}) =>
  classifyDirectToolPolicy(
    'run_shell',
    { command: text },
    {
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      isBotSession: true,
      actsForOwner: true,
      launchDirectory: HOME,
      ...over
    }
  ).decision

function decision(
  path: string,
  over: Partial<Parameters<typeof classifyDirectToolPolicy>[2]> = {},
  tool = 'edit_file'
): string {
  return classifyDirectToolPolicy(
    tool,
    { path, content: 'x', old_text: 'a', new_text: 'b' },
    {
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      isBotSession: true,
      actsForOwner: true,
      launchDirectory: HOME,
      ...over
    }
  ).decision
}

describe('an employee in Ask mode', () => {
  it('writes notes, memory and work without asking', () => {
    for (const path of ['MEMORY.md', 'memory/clients.md', 'drafts/mail.md', `${HOME}/report.csv`]) {
      expect([path, decision(path), decision(path, {}, 'write_file')]).toEqual([path, 'allow', 'allow'])
    }
  })

  it('still asks before changing who they are, secrets, and what lies elsewhere', () => {
    for (const path of ['SOUL.md', 'AGENTS.md', 'CLAUDE.md', 'bot.json', '.env', '.git/config', 'C:/work/a.md', '../other/a.md']) {
      expect([path, decision(path)]).not.toEqual([path, 'allow'])
    }
  })

  it('looks at the clock and at what git shows without asking, and still asks to change things', () => {
    for (const text of ['date +"%Y-%m-%dT%H:%M:%S%z"', 'Get-Date', 'git status', 'git diff --stat']) {
      expect([text, command(text), command(text, { isBotSession: false })]).toEqual([text, 'allow', 'allow'])
      expect([text, command(text, { actsForOwner: false })]).not.toEqual([text, 'allow'])
    }
    for (const text of ['date -s 12:00', 'date; whoami', 'git commit -m x', 'npm install']) {
      expect([text, command(text)]).not.toEqual([text, 'allow'])
    }
  })

  it('covers only an employee at work for the owner in their own folder', () => {
    expect(decision('a.md', { actsForOwner: false })).not.toBe('allow')
    expect(decision('a.md', { isBotSession: false })).toBe('ask')
    expect(decision('a.md', { launchDirectory: 'C:/work/project' })).toBe('ask')
  })
})
