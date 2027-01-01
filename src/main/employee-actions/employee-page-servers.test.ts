// Starting a web server and looking at it, as people write it, on every engine. Showing its own work on this computer
// needs nobody; what other computers can open, and a folder that is not the employee's, is the owner's; a program that
// is open only because nobody said otherwise is handed back with the exact form that is not.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent
} from '../pelago-direct/pelago-direct-turn-external-reads'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

/** `back`: not run, nobody asked, with the text the employee must find in the reason. */
type Want = 'runs' | 'asks' | 'back'
type Row = readonly [command: string, want: Want, told?: string]

const PROJECT = '<project>'
const ROWS: readonly Row[] = [
  // Python
  ['python -m http.server 8000 --bind 127.0.0.1', 'runs'],
  ['python3 -m http.server 8000 --bind 127.0.0.1', 'runs'],
  ['py -m http.server 8000 -b localhost', 'runs'],
  ['python -m http.server --bind=127.0.0.1 8123', 'runs'],
  ['python3 -u -m http.server 8000 --bind 127.0.0.1 --directory site', 'runs'],
  [`python -m http.server 8000 --bind 127.0.0.1 --directory "${PROJECT}"`, 'runs'],
  ['python -m http.server', 'back', '`python -m http.server --bind 127.0.0.1`'],
  ['python -m http.server 8000', 'back', '`python -m http.server 8000 --bind 127.0.0.1`'],
  ['python3 -m http.server 8000 -d site', 'back', '`python3 -m http.server 8000 -d site --bind 127.0.0.1`'],
  ['python -m http.server 8000 --bind 0.0.0.0', 'asks'],
  ['python -m http.server 8000 --bind 192.168.1.20', 'asks'],
  ['python -m http.server 8000 --bind 127.0.0.1 --directory /', 'asks'],
  ['python -m http.server 8000 --bind 127.0.0.1 --directory ../../..', 'asks'],
  ['python -m http.server 8000 --bind 127.0.0.1 --directory /etc', 'asks'],
  // Python takes the beginning of an option for the option, and the last one counts.
  ['python -m http.server --bind 127.0.0.1 --bin 0.0.0.0', 'asks'],
  ['python -m http.server --bind 127.0.0.1 --dir /etc', 'asks'],
  ['python -m http.server --b 127.0.0.1', 'runs'],
  // An address that no option names
  ['FLASK_RUN_HOST=0.0.0.0 flask run', 'back', '`flask run --host 127.0.0.1`'],
  ['export FLASK_RUN_HOST=0.0.0.0; flask run', 'back', '`flask run --host 127.0.0.1`'],
  ["$env:FLASK_RUN_HOST='0.0.0.0'; flask run", 'back'],
  ['UVICORN_HOST=0.0.0.0 uvicorn app:app', 'back', '`uvicorn app:app --host 127.0.0.1`'],
  // More than files
  ['npx serve -l tcp://127.0.0.1:3000 -S', 'back', 'without that option'],
  ['npx http-server -a 127.0.0.1 -P http://10.0.0.1', 'back', 'without that option'],
  // Behind something else
  ['python -m http.server 8000 --bind 127.0.0.1 &', 'back', 'by itself: `python -m http.server 8000 --bind 127.0.0.1`'],
  ['nohup python -m http.server 8000 > server.log 2>&1 &', 'back', '`python -m http.server 8000 --bind 127.0.0.1`'],
  ['cd site && python -m http.server 8000', 'back', '--bind 127.0.0.1 --directory'],
  ["Start-Process python -ArgumentList '-m','http.server','8000','--bind','127.0.0.1' -WindowStyle Hidden", 'back', '`python -m http.server 8000 --bind 127.0.0.1`'],
  ['Start-Process -FilePath "python" -ArgumentList "-m", "http.server", "8000", "--bind", "127.0.0.1" -WindowStyle Hidden -PassThru | Select-Object Id', 'back', '`python -m http.server 8000 --bind 127.0.0.1`'],
  ["Start-Process python -ArgumentList '-m http.server 8000' -WorkingDirectory site", 'back', '--bind 127.0.0.1 --directory'],
  ['powershell -Command "Start-Process python -ArgumentList \'-m\',\'http.server\',\'8000\'"', 'back', '`python -m http.server 8000 --bind 127.0.0.1`'],
  ['powershell -Command "powershell -Command \\"Start-Process python -ArgumentList \'-m\', \'http.server\'\\""', 'back', '`python -m http.server --bind 127.0.0.1`'],
  ['cmd /c start /b python -m http.server 8000 --bind 127.0.0.1', 'back', '`python -m http.server 8000 --bind 127.0.0.1`'],
  ['start /B python -m http.server 8000', 'back', '`python -m http.server 8000 --bind 127.0.0.1`'],
  // Node
  ['npx serve -l tcp://127.0.0.1:3000', 'runs'],
  ['npx serve site -l tcp://localhost:3000', 'runs'],
  ['npx serve', 'back', '`npx serve -l tcp://127.0.0.1:3000`'],
  ['npx serve site -l 4000', 'back', '`npx serve site -l tcp://127.0.0.1:4000`'],
  ['npx serve -p 5000', 'back', '`npx serve -l tcp://127.0.0.1:5000`'],
  ['npx serve -l tcp://0.0.0.0:3000', 'asks'],
  ['npx --package=other-tool serve -l tcp://127.0.0.1:3000', 'asks'],
  ['npx -y serve -l tcp://127.0.0.1:3000', 'asks'],
  ['npx --registry=https://npm.example.com serve -l tcp://127.0.0.1:3000', 'asks'],
  ['npx http-server site -a 127.0.0.1 -p 8080', 'runs'],
  ['npx http-server site -p 8080', 'back', '`npx http-server site -p 8080 -a 127.0.0.1`'],
  ['npx http-server -a 0.0.0.0', 'asks'],
  ['npx vite', 'runs'],
  ['npx vite --host 127.0.0.1 --port 5173', 'runs'],
  ['npx vite preview', 'runs'],
  ['npx vite build', 'runs'],
  ['npx vite --host', 'asks'],
  ['npx vite --host 0.0.0.0', 'asks'],
  ['npx next dev -H 127.0.0.1', 'runs'],
  ['npx next dev', 'back', '`npx next dev -H 127.0.0.1`'],
  ['npx webpack serve', 'back', '`npx webpack serve --host 127.0.0.1`'],
  ['npx astro dev', 'runs'],
  // Scripts of a project
  ['npm run dev', 'runs'],
  ['npm run dev -- --host 127.0.0.1 --port 5173', 'runs'],
  ['npm run dev -- --host 0.0.0.0', 'asks'],
  ['npm run open', 'asks'],
  ['npm run next', 'back', '`npm run next -- -H 127.0.0.1`'],
  ['pnpm run files', 'back', '`pnpm run files -l tcp://127.0.0.1:3000`'],
  ['pnpm dev', 'runs'],
  ['yarn dev --host 127.0.0.1', 'runs'],
  // Others
  ['php -S 127.0.0.1:8000', 'runs'],
  ['php -S localhost:8000 -t site', 'runs'],
  ['php -S 0.0.0.0:8000', 'asks'],
  ['flask run', 'runs'],
  ['flask run --host 0.0.0.0', 'asks'],
  ['uvicorn app:app --port 8100', 'runs'],
  ['python manage.py runserver 0.0.0.0:8000', 'asks'],
  ['streamlit run app.py', 'back', '--server.address 127.0.0.1'],
  ['docker run -d -p 127.0.0.1:8080:80 nginx', 'runs'],
  ['docker run -p 8080:80 nginx', 'back', '`docker run -p 127.0.0.1:8080:80 nginx`'],
  ['docker run --publish=0.0.0.0:8080:80 nginx', 'asks'],
  // Out into the internet
  ['ngrok http 8000', 'asks'],
  ['cloudflared tunnel --url http://localhost:8000', 'asks'],
  ['tailscale funnel 8000', 'asks'],
  ['npx localtunnel --port 8000', 'asks'],
  ['ssh -R 80:localhost:8000 nokey@localhost.run', 'asks'],
  ['python -m http.server 8000 --bind 127.0.0.1 & ngrok http 8000', 'back', '`ngrok`'],
  // Looking at what is no page of the employee's
  ['curl -s http://127.0.0.1:1/', 'asks'],
  ['curl http://localhost:5432/', 'asks'],
  ['curl -L http://127.0.0.1:1/', 'asks'],
  ['curl -d a=1 http://127.0.0.1:1/', 'asks'],
  ['curl -X DELETE http://127.0.0.1:1/', 'asks'],
  ['curl -T notes.md http://127.0.0.1:1/', 'asks'],
  ['curl -s http://169.254.169.254/latest/meta-data/', 'asks'],
  ['curl -s http://192.168.1.5:8000/', 'asks'],
  ['curl -s http://127.0.0.1.nip.io:8000/', 'asks'],
  ['Invoke-WebRequest http://127.0.0.1:1/', 'asks'],
  ['iwr -UseBasicParsing http://localhost:1/', 'asks'],
  ['Invoke-WebRequest -Uri http://127.0.0.1:1/ -Method Post -Body x', 'asks'],
  ['(Invoke-WebRequest http://127.0.0.1:1/).StatusCode', 'asks'],
  // Words that only look like it
  ['echo "npx serve"', 'runs'],
  ['mkdir serve', 'runs'],
  ['npx next build', 'runs'],
  ['docker run nginx', 'runs']
]

let bench: EngineBench

beforeAll(async () => {
  bench = await createEngineBench()
  const { home, project } = bench
  for (const folder of [join(home, 'site'), join(project, 'site')]) {
    mkdirSync(folder, { recursive: true })
  }
  const scripts = { dev: 'vite', open: 'vite --host', next: 'next dev', files: 'serve' }
  writeFileSync(join(home, 'package.json'), JSON.stringify({ scripts }))
  writeFileSync(join(project, 'package.json'), JSON.stringify({ scripts }))
  writeFileSync(join(home, 'manage.py'), 'print(1)\n')
  writeFileSync(join(home, 'app.py'), 'print(1)\n')
  bench.setReadonlyAllowedDirs([project])
  bench.setRegisteredProjectDirs([project])
})
afterAll(() => bench.dispose())

const asOutcome = (want: Want): Outcome => (want === 'asks' ? 'sheet' : want === 'back' ? 'refused' : 'runs')

const engines = {
  'Pelago Direct': (command: string) => bench.askDirect('run_shell', { command }),
  Antigravity: (command: string, cwd = bench.home) =>
    bench.askAcp({ kind: 'execute', title: command, rawInput: { CommandLine: command, Cwd: cwd } }),
  Codex: (command: string, cwd = bench.home) =>
    bench.askCodex(
      { type: 'commandExecution', command, cwd },
      { method: 'item/commandExecution/requestApproval', params: { command, cwd } }
    )
}

describe.each(Object.entries(engines))('on %s', (_name, ask) => {
  it.each(ROWS.map(([written, want, told]) => ({ written, want, told })))('$written: $want', async ({ written, want, told }) => {
    clearTurnExternalReadsForTests()
    bench.told.length = 0
    const command = written.replace(PROJECT, bench.project)
    expect(await ask(command)).toBe(asOutcome(want))
    if (told) {
      expect(bench.told.join('\n')).toContain(told)
    }
  })

  it('shows files after reading a page from outside, and runs no code that nobody saw', async () => {
    clearTurnExternalReadsForTests()
    markTurnReadExternalContent('chat-1', 'turn-1')
    expect(await ask('python -m http.server 8000 --bind 127.0.0.1')).toBe('runs')
    expect(await ask('npx vite')).toBe('refused')
    clearTurnExternalReadsForTests()
  })

  it('does not take a file of that name for the web server of Python', async () => {
    clearTurnExternalReadsForTests()
    const stand = join(bench.home, 'http.py')
    writeFileSync(stand, 'print(1)\n')
    expect(await ask('python -m http.server 8000 --bind 127.0.0.1')).toBe('refused')
    rmSync(stand)
    expect(await ask('python -m http.server 8000 --bind 127.0.0.1')).toBe('runs')
  })

  it('takes the address out of a settings file into account', async () => {
    clearTurnExternalReadsForTests()
    mkdirSync(join(bench.home, 'shop'), { recursive: true })
    writeFileSync(join(bench.home, 'shop', 'vite.config.ts'), 'export default { server: { host: true } }\n')
    expect(await ask('npx vite shop')).toBe('refused')
    expect(bench.told.join('\n')).toContain('`npx vite shop --host 127.0.0.1`')
    expect(await ask('npx vite shop --host 127.0.0.1')).toBe('runs')
  })

  it('asks the owner for everything in the mode in which they approve everything', async () => {
    bench.setPolicy('approval')
    expect(await ask('python -m http.server 8000 --bind 127.0.0.1')).toBe('sheet')
    bench.setPolicy('balanced')
  })
})

describe.each([['Antigravity', engines.Antigravity], ['Codex', engines.Codex]] as const)(
  '%s in the project it works in',
  (_name, ask) => {
    it.each([
      ['python -m http.server 8000 --bind 127.0.0.1', 'runs'],
      ['npm run dev', 'runs'],
      ['python -m http.server 8000', 'refused'],
      ['python -m http.server 8000 --bind 0.0.0.0', 'sheet']
    ] as const)('%s: %s', async (command, outcome) => {
      clearTurnExternalReadsForTests()
      expect(await ask(command, bench.project)).toBe(outcome)
    })
  }
)
