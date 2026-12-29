// The commands a look's prompt names must be commands the look may run, on every platform and for
// every kind of employee. From v0.1.20 to v0.1.39 they were not, so no look could suggest anything.
import { afterEach, describe, expect, it, vi } from 'vitest'

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!

async function on(platform: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { ...realPlatform, value: platform })
  vi.resetModules()
  const [{ lookAroundPrompt }, policy, direct, { BOT_ORCA_CLI: cli }] = await Promise.all([
    import('./bot-look-around-prompt'),
    import('./bot-look-around-policy'),
    import('../pelago-direct/pelago-direct-tool-policy'),
    import('./bot-cli-command')
  ])
  const prompt = lookAroundPrompt({ focus: '', history: { open: [], started: [], dismissed: [] } })
  const directDecision = (command: string, actsForOwner = true): string =>
    direct.classifyDirectToolPolicy(
      'run_shell',
      { command },
      {
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: 'look-around',
        alwaysAllowed: new Set<string>(),
        platform,
        actsForOwner
      }
    ).decision
  return { prompt, policy, directDecision, cli }
}

/** `x bot item list|show` names two commands. */
function namedCommands(prompt: string, cli: string): string[] {
  return [...prompt.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1] ?? '')
    .filter((text) => text.startsWith(`${cli} `) && !/<|\.\.\./.test(text))
    .flatMap((text) => {
      const words = text.split(' ')
      return (words.pop() ?? '').split('|').map((last) => [...words, last].join(' '))
    })
}

afterEach(() => {
  Object.defineProperty(process, 'platform', realPlatform)
  vi.resetModules()
})

describe.each(['win32', 'linux', 'darwin'] as const)('a look on %s', (platform) => {
  it('may run every command its prompt names', async () => {
    const { prompt, policy, directDecision, cli } = await on(platform)
    const commands = namedCommands(prompt, cli)
    expect(commands).toContain(`${cli} bot item list`)
    expect(commands.length).toBeGreaterThan(10)
    for (const command of commands) {
      expect([command, policy.lookAroundToolDecision('Bash', { command }).decision]).toEqual([
        command,
        'allow'
      ])
      expect([command, directDecision(command)]).toEqual([command, 'allow'])
    }
  })

  it('may suggest, in the words of its owner', async () => {
    const { policy, directDecision, cli } = await on(platform)
    const command = `${cli} bot suggest --title '补发周末提醒' --why '15 小时前没有送达' --ask '请重新发送一次周末提醒'`
    expect(policy.lookAroundToolDecision('Bash', { command }).decision).toBe('allow')
    expect(directDecision(command)).toBe('allow')
  })

  it('still changes nothing, whatever the CLI is called', async () => {
    const { policy, directDecision, cli } = await on(platform)
    for (const command of [
      `${cli} bot item add --title x`,
      `${cli} automations delete 7`,
      'pelago bot update --name x',
      'pelagox bot list',
      './pelago bot list',
      `${cli} bot list && rm -rf x`,
      `${cli} bot list; git show HEAD:.env`,
      `${cli} bot list; git push`,
      `sh -c '${cli} bot list'`,
      `${cli} bot list > out.txt`,
      `${cli} bot list | sh`,
      'pelago bot list --pairing-code=x',
      'gh pr merge 1',
      'gh api repos/x/y -X POST',
      'gh'
    ]) {
      expect([command, directDecision(command)]).toEqual([command, 'deny'])
      // For Claude and Codex a wrapper is looked into, not refused.
      if (!command.startsWith('sh -c')) {
        expect([command, policy.lookAroundToolDecision('Bash', { command }).decision]).toEqual([
          command,
          'deny'
        ])
      }
    }
  })

  it('runs no Pelago command for someone who is not the owner', async () => {
    const { directDecision, cli } = await on(platform)
    expect(directDecision(`${cli} bot chats`, false)).toBe('deny')
    expect(directDecision('gh pr list', false)).toBe('deny')
  })
})
