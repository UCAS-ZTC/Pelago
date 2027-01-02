// Stands in for github.com, so that the installed Pelago's own updater finds, downloads and starts our installer.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:https'
import path from 'node:path'

const RELEASES = '/UCAS-ZTC/Pelago/releases'

/** `version` is what the feed offers: a test build sorts below the published one and would not be taken. */
export async function startUpdateFeed({ setup, version, workDir }) {
  const [key, cert] = makeCertificate(workDir)
  const installer = `Pelago-${version}-windows-setup.exe`
  const sha512 = await sha512Of(setup)
  const size = statSync(setup).size
  const manifest =
    `version: ${version}\nfiles:\n  - url: ${installer}\n    sha512: ${sha512}\n    size: ${size}\n` +
    `path: ${installer}\nsha512: ${sha512}\nreleaseDate: '2027-01-02T00:00:00.000Z'\n`
  const atom =
    '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><entry>' +
    `<id>tag:github.com,2008:Repository/1/v${version}</id><updated>2027-01-02T00:00:00Z</updated>` +
    `<link rel="alternate" type="text/html" href="https://github.com${RELEASES}/tag/v${version}"/>` +
    `<title>Pelago v${version}</title><content type="html">test</content></entry></feed>`
  const asked = []

  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (request, response) => {
    const { pathname } = new URL(request.url, 'https://github.com')
    const name = path.posix.basename(pathname)
    asked.push(`${request.method} ${request.headers.host}${pathname}`)
    const text = pathname === `${RELEASES}.atom` ? atom : name === 'latest.yml' ? manifest : null
    if (text !== null) {
      response.writeHead(200, { 'content-length': Buffer.byteLength(text), 'content-type': 'text/plain' })
      response.end(request.method === 'HEAD' ? undefined : text)
    } else if (name === installer) {
      response.writeHead(200, { 'content-length': size, 'content-type': 'application/octet-stream' })
      if (request.method === 'HEAD') {
        response.end()
      } else {
        createReadStream(setup).pipe(response)
      }
    } else {
      response.writeHead(404).end()
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    version,
    asked,
    /** Chromium switches that lead the app here; the certificate is our own. */
    appArguments: [
      `--host-resolver-rules=MAP github.com:443 127.0.0.1:${port}, MAP api.github.com:443 127.0.0.1:${port}`,
      '--ignore-certificate-errors'
    ],
    close: () => server.close()
  }
}

async function sha512Of(file) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk)
  }
  return hash.digest('base64')
}

function makeCertificate(workDir) {
  const key = path.join(workDir, 'feed.key')
  const cert = path.join(workDir, 'feed.crt')
  if (!existsSync(cert)) {
    // Part of Git for Windows, which every GitHub machine has.
    const openssl = ['C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe'].find(
      (file) => existsSync(file)
    )
    const request =
      'req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=github.com ' +
      '-addext subjectAltName=DNS:github.com,DNS:api.github.com'
    execFileSync(openssl ?? 'openssl', [...request.split(' '), '-keyout', key, '-out', cert], {
      env: { ...process.env, MSYS_NO_PATHCONV: '1' },
      stdio: 'pipe'
    })
  }
  return [key, cert]
}

/** Lets the running app find, download and install the offered version, as its update card does. */
export async function updateThroughTheApp(app, feed) {
  const status = () => app.evaluate('window.api.updater.getStatus()')
  const reach = async (states, minutes) => {
    const deadline = Date.now() + minutes * 60_000
    let last = null
    while (Date.now() < deadline) {
      last = await status()
      if (states.includes(last.state)) {
        return last.state
      }
      if (last.state === 'error') {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    throw new Error(
      `The updater did not reach "${states[0]}": ${JSON.stringify(last)}\nIt asked for:\n${feed.asked.join('\n')}`
    )
  }
  await app.evaluate('window.api.updater.check({ ignoreUpdateDelay: true })')
  // It may go on by itself.
  const offered = await reach(['available', 'downloading', 'downloaded'], 2)
  await app.shot('update-offered')
  if (offered === 'available') {
    await app.evaluate('window.api.updater.download()')
  }
  await reach(['downloaded'], 5)
  await app.shot('update-downloaded')
  console.log(`ok: the app found and downloaded ${feed.version}`)
  // The window goes away in the middle of the call.
  await app.evaluate('void window.api.updater.quitAndInstall()').catch(() => {})
}
