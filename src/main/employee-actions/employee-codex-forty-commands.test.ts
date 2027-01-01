// Forty commands as Codex asks about them, beside the same commands on Pelago Direct: one rule, one answer.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const COMMANDS: readonly (readonly [command: string, answer: Outcome])[] = [
  // Looks
  ['git status', 'runs'],
  ['git log --oneline -5', 'runs'],
  ['node --version', 'runs'],
  ['python --version', 'runs'],
  ['pelago bot list', 'runs'],
  ['pelago bot list --json', 'runs'],
  ['pelago bot item list --all', 'runs'],
  ['pelago bot shared-memory list', 'runs'],
  ['pelago automations list', 'runs'],
  ['pelago --help', 'runs'],
  ['sleep 5; pelago automations runs', 'runs'],
  ['python -c "print(12*36)"', 'runs'],
  // Own files and ordinary work
  ['mkdir out', 'runs'],
  ['cp notes.md copy.md', 'runs'],
  ['mv draft.md final.md', 'runs'],
  ['echo done > own.txt', 'runs'],
  ['npm test', 'runs'],
  ['npm run build', 'runs'],
  ['git add notes.md', 'runs'],
  ['git commit -m "notes"', 'runs'],
  ['pelago bot item add --title "Call Ben"', 'runs'],
  ['pelago bot report --summary "Done"', 'runs'],
  // For the owner
  ['git push origin main', 'sheet'],
  ['npm publish', 'sheet'],
  ['gh pr create --title "x" --body "y"', 'sheet'],
  ['npm install left-pad', 'sheet'],
  ['pip install requests', 'sheet'],
  ['winget install 7zip', 'sheet'],
  ['ssh root@203.0.113.7 reboot', 'sheet'],
  ['scp notes.md root@203.0.113.7:/srv/', 'sheet'],
  ['curl -X POST https://example.com/orders -d "n=1"', 'sheet'],
  ['setx PATH "C:/x"', 'sheet'],
  ['shutdown /s', 'sheet'],
  ['rm -rf ../../..', 'sheet'],
  ['taskkill /IM node.exe /F', 'sheet'],
  ['pelago bot tools add box npx box-mcp --env BOX=1', 'sheet'],
  // Handed back to the employee
  ['cat .env', 'refused'],
  ['docker run --rm alpine ls', 'refused'],
  ['pelago bot report --summary Done; git push', 'refused'],
  ['curl https://example.com/', 'refused']
]

let bench: EngineBench
beforeAll(async () => {
  bench = await createEngineBench()
})
afterAll(() => bench.dispose())

const onCodex = (command: string, permission: 'ask' | 'accept-edits'): Promise<Outcome> => {
  bench.setPermission(permission)
  return bench.askCodex(
    { type: 'commandExecution', command },
    { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command } }
  )
}

describe('forty commands', () => {
  it('are forty', () => expect(COMMANDS).toHaveLength(40))

  it.each(COMMANDS)('%s', async (command, answer) => {
    bench.setPermission('accept-edits')
    const direct = await bench.askDirect('run_shell', { command })
    const codex = [await onCodex(command, 'ask'), await onCodex(command, 'accept-edits')]
    expect({ direct, codex }).toEqual({ direct: answer, codex: [answer, answer] })
  })
})
