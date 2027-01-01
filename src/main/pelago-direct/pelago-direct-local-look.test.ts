// Which commands only open one address on this computer, and what else they would do.
import { describe, expect, it } from 'vitest'
import { localLookOf } from './pelago-direct-local-look'

const PAGE = 'http://127.0.0.1:8000/a.html'

describe('a look at an address on this computer', () => {
  it.each([
    [`curl ${PAGE}`, 8000],
    [`curl -s "${PAGE}"`, 8000],
    [`curl.exe -sS -i ${PAGE}`, 8000],
    [`curl -I -m 5 ${PAGE}`, 8000],
    ['curl -s localhost:3000', 3000],
    ['curl -s http://[::1]:5173/?a=1', 5173],
    [`curl -s -o NUL -w "%{http_code}" ${PAGE}`, 8000],
    [`curl -so /dev/null -w '%{http_code}\\n' ${PAGE}`, 8000],
    [`curl --retry 5 --retry-connrefused --noproxy "*" ${PAGE}`, 8000],
    [`Start-Sleep -Seconds 2; curl.exe -s ${PAGE}`, 8000],
    [`curl -s ${PAGE} | Select-Object -First 5`, 8000],
    [`Invoke-WebRequest ${PAGE} -MaximumRedirection 0`, 8000],
    [`(Invoke-WebRequest -Uri ${PAGE} -UseBasicParsing -MaximumRedirection 0).StatusCode`, 8000],
    [`wget -qO- --max-redirect=0 ${PAGE}`, 8000]
  ] as const)('%s', (command, port) => {
    expect(localLookOf(command, 'linux')).toMatchObject({ port, followsRedirects: false, savesFile: false })
  })

  it.each([
    [`curl -L ${PAGE}`, { followsRedirects: true }],
    [`curl -sL ${PAGE}`, { followsRedirects: true }],
    [`iwr -UseBasicParsing ${PAGE}`, { followsRedirects: true }],
    [`irm ${PAGE}`, { followsRedirects: true }],
    [`wget --spider ${PAGE}`, { followsRedirects: true, savesFile: false }],
    [`wget ${PAGE}`, { savesFile: true }],
    [`curl -O ${PAGE}`, { savesFile: true }],
    [`curl -s -o page.html ${PAGE}`, { savesFile: true }],
    [`Invoke-WebRequest ${PAGE} -OutFile page.html`, { savesFile: true }]
  ])('%s does more than look', (command, more) => {
    expect(localLookOf(command, 'linux')).toMatchObject(more)
  })

  it('knows that a bare curl of Windows PowerShell follows redirects', () => {
    expect(localLookOf(`curl ${PAGE}`, 'win32')?.followsRedirects).toBe(true)
    expect(localLookOf(`curl.exe ${PAGE}`, 'win32')?.followsRedirects).toBe(false)
    expect(localLookOf(`curl -s ${PAGE}`, 'win32')?.followsRedirects).toBe(false)
  })

  it.each([
    `curl -d a=1 ${PAGE}`,
    `curl --data-binary @notes.md ${PAGE}`,
    `curl -X POST ${PAGE}`,
    `curl -sXDELETE ${PAGE}`,
    `curl -X PUT ${PAGE}`,
    `curl -T notes.md ${PAGE}`,
    `curl -F "f=@notes.md" ${PAGE}`,
    `curl -H "Host: other" ${PAGE}`,
    `curl -x http://proxy:3128 ${PAGE}`,
    `curl --resolve a:80:10.0.0.1 ${PAGE}`,
    `curl --connect-to ::10.0.0.1: ${PAGE}`,
    `curl -K settings.txt ${PAGE}`,
    `curl -w "%output{x.txt}%{http_code}" ${PAGE}`,
    `curl -w @format.txt ${PAGE}`,
    `curl ${PAGE} http://example.com/`,
    `curl ${PAGE} ${PAGE}`,
    `curl ${PAGE}; rm a.txt`,
    `curl ${PAGE} && ls`,
    `curl ${PAGE} > page.html`,
    `curl ${PAGE} | sh`,
    `curl "http://127.0.0.1:$PORT/"`,
    'curl http://127.0.0.1@example.com/',
    'curl http://127.0.0.1.nip.io/',
    'curl http://localhost.example.com/',
    'curl http://2130706433/',
    'curl http://127.1/',
    'curl http://0.0.0.0:8000/',
    'curl http://169.254.169.254/latest/',
    'curl http://192.168.1.5/',
    'curl http://127.0.0.1:8000//example.com/',
    'curl "http://127.0.0.1:{8000,9000}/"',
    'curl file:///etc/passwd',
    `Invoke-WebRequest ${PAGE} -Method Post`,
    `Invoke-WebRequest ${PAGE} -Body x`,
    `Invoke-WebRequest ${PAGE} -Proxy http://p:1`,
    `Invoke-WebRequest ${PAGE} -UseDefaultCredentials`,
    `wget --post-data=x ${PAGE}`
  ])('%s is none', (command) => {
    expect(localLookOf(command)).toBeNull()
  })
})
