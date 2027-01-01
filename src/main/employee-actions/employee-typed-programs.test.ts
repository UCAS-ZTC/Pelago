// Starts of programs on Antigravity: one that waits for typing comes back with the plain way, one that has its work with
// it keeps its rules. Asked through the real desk, as agy asks.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { typedProgramOf } from './employee-typed-programs'

const WAITS = [
  'python',
  'winpty -Xallow-non-tty python',
  'python3 -i',
  'python -i a.py',
  'python -u -',
  'python -v',
  'py -3',
  'python -m pdb a.py',
  'python > out.txt',
  'C:\\Python312\\python.exe',
  '& "C:\\Program Files\\Python312\\python.exe"',
  '/usr/bin/python3.11 -q',
  'cd sub && python',
  'PYTHONUNBUFFERED=1 python',
  'env A=1 python -u',
  'nohup bash',
  'script -q /dev/null python',
  'script -qc "bash -i" log.txt',
  'node',
  'node -i',
  'node inspect a.js',
  'npx tsx',
  'uv run python',
  'bash',
  'bash -i',
  'bash -l -s',
  'sh',
  'zsh -l',
  'cmd',
  'cmd.exe /k dir',
  'cmd /c python',
  'cmd /c "cd sub && node"',
  'powershell',
  'pwsh -NoProfile -ExecutionPolicy Bypass',
  'powershell -NoExit -Command "cd sub"',
  'powershell -Command -',
  'irb',
  'php -a',
  'sqlite3 my.db',
  'sqlite3',
  'psql -h db.invalid -U me shop',
  'mysql -h db.invalid -u root -p shop',
  'redis-cli -h db.invalid',
  'mongosh',
  'ssh me@server.invalid',
  'ssh -i key -p 2222 me@server.invalid',
  'ssh -t me@server.invalid bash',
  'sudo -i',
  'sudo su -',
  'ftp server.invalid',
  'telnet server.invalid 23',
  'docker exec -it web sh',
  'docker exec -i web python',
  'docker run -it --rm -v x:/y ubuntu bash',
  'docker compose exec web bash',
  'kubectl exec -it pod-1 -- /bin/sh',
  'wsl',
  'wsl -d Ubuntu',
  'wsl -d Ubuntu -- bash',
  'winpty ssh me@server.invalid'
]

const HAS_WORK = [
  'python a.py',
  'python a.py -i',
  'python -u a.py --name -',
  'python -c "print(6*7)"',
  'python -m http.server 8000',
  'python -m pip install ./x',
  'python --version',
  'python -V',
  'py -3 -m pytest',
  'winpty python a.py',
  'cat data.csv | python -',
  'echo 1 | python a.py',
  'python < a.py',
  "python - <<'EOF'\nprint(1)\nEOF",
  'nohup python a.py > out.log 2>&1 &',
  'uv run a.py',
  'conda install numpy',
  'node build.js',
  'node -e "console.log(1)"',
  'node --version',
  'node --test',
  'npx tsx a.ts',
  'npm run dev',
  'npm init -y',
  'npx vite --port 5173',
  'bun install',
  'deno run a.ts',
  'bash x.sh',
  'bash -c "ls -la"',
  'bash -lc "npm test"',
  './run.sh',
  'cmd /c dir',
  'cmd /d /s /c "npm run build"',
  'powershell -File x.ps1',
  'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem"',
  'powershell ./x.ps1',
  'php -S localhost:8000',
  'php artisan migrate',
  'ruby -e "puts 1"',
  'sqlite3 my.db "select 1"',
  'sqlite3 my.db ".tables"',
  'psql -h db.invalid -c "select 1"',
  'psql -lqt',
  'mysql -u root -e "show tables" shop',
  'mysql shop < dump.sql',
  'redis-cli -h db.invalid ping',
  'ssh me@server.invalid "ls -la"',
  'ssh -i key me@server.invalid uptime',
  'ssh -N -L 8080:localhost:80 me@server.invalid',
  'ssh -T git@github.com',
  'ssh -V',
  'sudo apt list',
  'docker exec web ls /',
  'docker exec -it web sh -c "ls /"',
  'docker run --rm -p 80:80 nginx',
  'docker compose up -d',
  'docker ps',
  'kubectl exec pod-1 -- ls',
  'wsl -l -v',
  'wsl -d Ubuntu -- ls',
  'where python',
  'command -v python',
  'Get-Command python; python --version',
  'git commit -m "python"',
  'grep -rn bash docs',
  'taskkill /im node.exe'
]

describe('whether a start waits for typing', () => {
  it.each(WAITS)('waits: %s', (line) => expect(typedProgramOf(line)).not.toBeNull())
  it.each(HAS_WORK)('has its work with it: %s', (line) => expect(typedProgramOf(line)).toBeNull())
})

describe('the desk', () => {
  let bench: EngineBench
  beforeAll(async () => {
    bench = await createEngineBench()
  })
  afterAll(() => bench.dispose())
  beforeEach(() => {
    bench.sheets.length = 0
    bench.told.length = 0
    bench.setPolicy('balanced')
    bench.setApprove(true)
  })
  const onAntigravity = (command: string) =>
    bench.askAcp({ kind: 'execute', title: command, rawInput: { CommandLine: command, WaitMsBeforeAsync: 500 } })

  it.each(['approval', 'balanced', 'autonomous'] as const)('hands a start that waits back under %s', async (policy) => {
    bench.setPolicy(policy)
    for (const line of WAITS) {
      expect([line, await onAntigravity(line)]).toEqual([line, 'refused'])
    }
    expect(bench.sheets).toEqual([])
    expect(bench.told[1]).toContain('python work.py')
  })

  it('leaves every other start to the answer it gets on an engine that cannot type', async () => {
    for (const line of HAS_WORK) {
      bench.sheets.length = 0
      const here = await onAntigravity(line)
      const sheets = bench.sheets.length
      bench.sheets.length = 0
      const there = await bench.askCodex(
        { type: 'commandExecution', command: line, cwd: bench.home },
        { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command: line, cwd: bench.home } }
      )
      expect([line, here, sheets]).toEqual([line, there, bench.sheets.length])
    }
  })
})
