// Unit and local HTTP mock integration tests for config/scripts/release/verify-release-feed.mjs.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  parseArgs,
  parseLatestYml,
  parseSha256Sums,
  verifyReleaseFeed
} from './verify-release-feed.mjs'

const execFileAsync = promisify(execFile)
const SCRIPT_PATH = resolve(import.meta.dirname, 'verify-release-feed.mjs')

type MockAsset = {
  body: Buffer
  advertisedContentLength?: number | null
  ignoreRange?: boolean
  redirectTo?: string
  transientFailuresRemaining?: number
  transientStatus?: number
}

type MockServerHandle = {
  baseUrl: string
  requests: { method: string; url: string; authorization: string | undefined }[]
  close: () => Promise<void>
}

const activeServers: MockServerHandle[] = []

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop()
    if (server) {
      await server.close()
    }
  }
})

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

function sha512Base64(buf: Buffer): string {
  return createHash('sha512').update(buf).digest('base64')
}

function buildValidReleaseFixture(version = '0.1.32'): {
  setupExeName: string
  blockmapName: string
  setupBytes: Buffer
  blockmapBytes: Buffer
  latestYmlBytes: Buffer
  sha256SumsBytes: Buffer
} {
  const setupExeName = `Pelago-${version}-windows-setup.exe`
  const blockmapName = `${setupExeName}.blockmap`
  const setupBytes = Buffer.from('MZ-PELAGO-MOCK-INSTALLER-PAYLOAD-'.repeat(64), 'utf8')
  const blockmapBytes = Buffer.from('PELAGO-MOCK-BLOCKMAP-DATA-'.repeat(16), 'utf8')
  const setupSha512 = sha512Base64(setupBytes)
  const latestYmlText = [
    `version: ${version}`,
    'files:',
    `  - url: ${setupExeName}`,
    `    sha512: ${setupSha512}`,
    `    size: ${setupBytes.byteLength}`,
    `path: ${setupExeName}`,
    `sha512: ${setupSha512}`,
    "releaseDate: '2026-12-25T15:12:44.186Z'",
    ''
  ].join('\n')
  const latestYmlBytes = Buffer.from(latestYmlText, 'utf8')
  const sha256SumsText = [
    `${sha256Hex(setupBytes)}  ${setupExeName}`,
    `${sha256Hex(blockmapBytes)}  ${blockmapName}`,
    `${sha256Hex(latestYmlBytes)}  latest.yml`,
    ''
  ].join('\n')
  const sha256SumsBytes = Buffer.from(sha256SumsText, 'utf8')
  return {
    setupExeName,
    blockmapName,
    setupBytes,
    blockmapBytes,
    latestYmlBytes,
    sha256SumsBytes
  }
}

async function startMockReleaseServer(routes: Map<string, MockAsset>): Promise<MockServerHandle> {
  const requests: MockServerHandle['requests'] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? 'GET'
    const urlPath = req.url ?? '/'
    requests.push({
      method,
      url: urlPath,
      authorization: req.headers.authorization
    })

    const asset = routes.get(urlPath)
    if (!asset) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('Not Found')
      return
    }

    if (asset.redirectTo) {
      res.writeHead(302, { location: asset.redirectTo })
      res.end()
      return
    }

    if ((asset.transientFailuresRemaining ?? 0) > 0) {
      asset.transientFailuresRemaining = (asset.transientFailuresRemaining ?? 1) - 1
      res.writeHead(asset.transientStatus ?? 503, { 'content-type': 'text/plain' })
      res.end('Transient CDN propagation delay')
      return
    }

    const advertisedLen =
      asset.advertisedContentLength !== undefined
        ? asset.advertisedContentLength
        : asset.body.byteLength
    const headers: Record<string, string> = {
      'content-type': 'application/octet-stream'
    }
    if (advertisedLen !== null) {
      headers['content-length'] = String(advertisedLen)
    }

    if (method === 'HEAD') {
      res.writeHead(200, headers)
      res.end()
      return
    }

    if (req.headers.range === 'bytes=0-0') {
      if (asset.ignoreRange) {
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': String(asset.body.byteLength)
        })
        res.end(asset.body)
        return
      }
      res.writeHead(206, {
        'content-type': 'application/octet-stream',
        'content-range': `bytes 0-0/${asset.body.byteLength}`,
        'content-length': '1'
      })
      res.end(asset.body.subarray(0, 1))
      return
    }

    res.writeHead(200, headers)
    res.end(asset.body)
  })

  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectPromise)
      resolvePromise()
    })
  })

  const address = server.address() as AddressInfo
  const handle: MockServerHandle = {
    baseUrl: `http://127.0.0.1:${address.port}/releases/download/v0.1.32`,
    requests,
    close: () =>
      new Promise<void>((resolvePromise, rejectPromise) => {
        server.closeAllConnections()
        server.close((err) => (err ? rejectPromise(err) : resolvePromise()))
      })
  }
  activeServers.push(handle)
  return handle
}

function buildStandardRoutes(fixture: ReturnType<typeof buildValidReleaseFixture>) {
  const prefix = '/releases/download/v0.1.32'
  return new Map<string, MockAsset>([
    [`${prefix}/${fixture.setupExeName}`, { body: fixture.setupBytes }],
    [`${prefix}/${fixture.blockmapName}`, { body: fixture.blockmapBytes }],
    [`${prefix}/latest.yml`, { body: fixture.latestYmlBytes }],
    [`${prefix}/SHA256SUMS.txt`, { body: fixture.sha256SumsBytes }]
  ])
}

describe('verify-release-feed CLI parsing and parsers', () => {
  it('parses --version, --tag, --repo, --base-url, --retries, and rejects conflicting flags', () => {
    expect(parseArgs(['--version', '0.1.32'])).toMatchObject({
      version: '0.1.32',
      tag: 'v0.1.32',
      repo: 'UCAS-ZTC/Pelago',
      baseUrl: null
    })
    expect(
      parseArgs([
        '--tag=v0.2.0',
        '--repo',
        'acme/pelago-fork',
        '--base-url=http://127.0.0.1:9999',
        '--retries',
        '3',
        '--retry-delay-ms=250'
      ])
    ).toMatchObject({
      version: '0.2.0',
      tag: 'v0.2.0',
      repo: 'acme/pelago-fork',
      baseUrl: 'http://127.0.0.1:9999',
      retries: 3,
      retryDelayMs: 250
    })

    expect(() => parseArgs([])).toThrow(/required/i)
    expect(() => parseArgs(['--version', '0.1.32', '--tag', 'v0.1.33'])).toThrow(/Conflicting/i)
    expect(() => parseArgs(['--version', 'not-semver'])).toThrow(/Invalid release version/i)
  })

  it('rejects missing SHA256SUMS entries, malformed latest.yml, and ignores releaseNotes bullets', () => {
    const badYml = parseLatestYml('version: 0.1.32\nfiles: []\n', '0.1.32')
    expect(badYml.ok).toBe(false)
    expect(badYml.errors.some((e) => e.includes('missing required field: path'))).toBe(true)

    const invalidSyntax = parseLatestYml('version: "unterminated\n', '0.1.32')
    expect(invalidSyntax.ok).toBe(false)
    expect(invalidSyntax.errors[0]).toContain('not valid YAML')

    const fixture = buildValidReleaseFixture('0.1.32')
    const ymlWithReleaseNotes = `${fixture.latestYmlBytes.toString('utf8')}releaseNotes: |\n  - url: fake-not-an-artifact.exe\n    size: 1\n`
    const parsedWithNotes = parseLatestYml(ymlWithReleaseNotes, '0.1.32')
    expect(parsedWithNotes.ok).toBe(true)
    expect(parsedWithNotes.size).toBe(fixture.setupBytes.byteLength)

    // P2-7: trailing `#` comments on single-quoted and double-quoted YAML scalars are supported.
    const setupSha512 = sha512Base64(fixture.setupBytes)
    const commentedQuotedYml = [
      "version: '0.1.32' # release version",
      'files:',
      `  - url: "${fixture.setupExeName}" # primary installer`,
      `    sha512: '${setupSha512}' # digest`,
      `    size: ${fixture.setupBytes.byteLength} # bytes`,
      `path: "${fixture.setupExeName}"   # duplicate path`,
      `sha512: "${setupSha512}" # top-level digest`,
      "releaseDate: '2026-12-25T15:12:44.186Z' # utc # extra",
      "note: 'hash # inside quotes' # trailing comment",
      ''
    ].join('\n')
    const parsedQuotedComments = parseLatestYml(commentedQuotedYml, '0.1.32')
    expect(parsedQuotedComments.ok).toBe(true)
    expect(parsedQuotedComments.version).toBe('0.1.32')
    expect(parsedQuotedComments.size).toBe(fixture.setupBytes.byteLength)

    // Non-comment trailing garbage after quoted scalar is still rejected.
    const badTrailing = parseLatestYml("version: '0.1.32' junk\n", '0.1.32')
    expect(badTrailing.ok).toBe(false)
    expect(badTrailing.errors[0]).toContain('not valid YAML')

    const partialSums = parseSha256Sums(
      `${'a'.repeat(64)}  Pelago-0.1.32-windows-setup.exe\n`,
      '0.1.32'
    )
    expect(partialSums.ok).toBe(false)
    expect(partialSums.errors.some((e) => e.includes('.blockmap'))).toBe(true)
    expect(partialSums.errors.some((e) => e.includes('latest.yml'))).toBe(true)
  })
})

describe('verify-release-feed against local ephemeral HTTP server', () => {
  it('passes end-to-end with zero Authorization headers, valid latest.yml, SHA256SUMS.txt, and exact HEAD lengths', async () => {
    const fixture = buildValidReleaseFixture('0.1.32')
    const server = await startMockReleaseServer(buildStandardRoutes(fixture))

    const result = await verifyReleaseFeed({
      version: '0.1.32',
      baseUrl: server.baseUrl,
      retries: 0,
      retryDelayMs: 5
    })

    expect(result.ok).toBe(true)
    expect(result.failures).toEqual([])
    expect(result.latestYml?.version).toBe('0.1.32')
    expect(result.latestYml?.size).toBe(fixture.setupBytes.byteLength)
    expect(result.assetChecks).toHaveLength(4)
    expect(result.assetChecks.every((c) => c.ok && c.status === 200)).toBe(true)
    expect(server.requests.every((r) => r.authorization === undefined)).toBe(true)

    // Verify CLI invocation asynchronously so the in-process mock server keeps serving requests.
    const { stdout: cliStdout } = await execFileAsync(
      process.execPath,
      [SCRIPT_PATH, '--version', '0.1.32', '--base-url', server.baseUrl, '--retries', '0'],
      { encoding: 'utf8' }
    )
    expect(cliStdout).toContain('PASSED')
  })

  it('fails loudly when latest.yml reports a mismatched version', async () => {
    const fixture = buildValidReleaseFixture('0.1.31')
    const routes = new Map<string, MockAsset>([
      ['/releases/download/v0.1.32/Pelago-0.1.32-windows-setup.exe', { body: fixture.setupBytes }],
      [
        '/releases/download/v0.1.32/Pelago-0.1.32-windows-setup.exe.blockmap',
        { body: fixture.blockmapBytes }
      ],
      ['/releases/download/v0.1.32/latest.yml', { body: fixture.latestYmlBytes }],
      ['/releases/download/v0.1.32/SHA256SUMS.txt', { body: fixture.sha256SumsBytes }]
    ])
    const server = await startMockReleaseServer(routes)

    const result = await verifyReleaseFeed({
      version: '0.1.32',
      baseUrl: server.baseUrl,
      retries: 0,
      retryDelayMs: 5
    })

    expect(result.ok).toBe(false)
    expect(result.failures.some((f) => f.includes('latest.yml version mismatch'))).toBe(true)
  })

  it('fails when any required release asset returns 404', async () => {
    const fixture = buildValidReleaseFixture('0.1.32')
    const routes = buildStandardRoutes(fixture)
    routes.delete(`/releases/download/v0.1.32/${fixture.blockmapName}`)
    const server = await startMockReleaseServer(routes)

    const result = await verifyReleaseFeed({
      version: '0.1.32',
      baseUrl: server.baseUrl,
      retries: 1,
      retryDelayMs: 5
    })

    expect(result.ok).toBe(false)
    expect(
      result.failures.some((f) => f.includes(fixture.blockmapName) && f.includes('HTTP 404'))
    ).toBe(true)
  })

  it('fails on byte-size drift between latest.yml size and public HEAD Content-Length', async () => {
    const fixture = buildValidReleaseFixture('0.1.32')
    const routes = buildStandardRoutes(fixture)
    const setupRoute = routes.get(`/releases/download/v0.1.32/${fixture.setupExeName}`)
    if (setupRoute) {
      setupRoute.advertisedContentLength = fixture.setupBytes.byteLength - 17
    }
    const server = await startMockReleaseServer(routes)

    const result = await verifyReleaseFeed({
      version: '0.1.32',
      baseUrl: server.baseUrl,
      retries: 0,
      retryDelayMs: 5
    })

    expect(result.ok).toBe(false)
    expect(
      result.failures.some(
        (f) => f.includes('Byte-size mismatch') && f.includes(fixture.setupExeName)
      )
    ).toBe(true)
  })

  it('follows HTTP 302 redirects and recovers from transient CDN 404/503 responses within retry budget', async () => {
    const fixture = buildValidReleaseFixture('0.1.32')
    const prefix = '/releases/download/v0.1.32'
    const routes = new Map<string, MockAsset>([
      [
        `${prefix}/${fixture.setupExeName}`,
        { body: Buffer.alloc(0), redirectTo: `/cdn/${fixture.setupExeName}` }
      ],
      [
        `/cdn/${fixture.setupExeName}`,
        { body: fixture.setupBytes, transientFailuresRemaining: 2, transientStatus: 503 }
      ],
      [
        `${prefix}/${fixture.blockmapName}`,
        { body: Buffer.alloc(0), redirectTo: `/cdn/${fixture.blockmapName}` }
      ],
      [
        `/cdn/${fixture.blockmapName}`,
        { body: fixture.blockmapBytes, transientFailuresRemaining: 1, transientStatus: 404 }
      ],
      [
        `${prefix}/latest.yml`,
        { body: fixture.latestYmlBytes, transientFailuresRemaining: 1, transientStatus: 404 }
      ],
      [`${prefix}/SHA256SUMS.txt`, { body: fixture.sha256SumsBytes }]
    ])
    const server = await startMockReleaseServer(routes)

    const result = await verifyReleaseFeed({
      version: '0.1.32',
      baseUrl: server.baseUrl,
      retries: 3,
      retryDelayMs: 10
    })

    expect(result.ok).toBe(true)
    expect(result.failures).toEqual([])
    const exeCheck = result.assetChecks.find((c) => c.name === fixture.setupExeName)
    expect(exeCheck?.ok).toBe(true)
    expect(exeCheck?.redirected).toBe(true)
    expect(exeCheck?.attempts).toBe(3)
    const blockmapCheck = result.assetChecks.find((c) => c.name === fixture.blockmapName)
    expect(blockmapCheck?.ok).toBe(true)
    expect(blockmapCheck?.redirected).toBe(true)
    expect(blockmapCheck?.attempts).toBe(2)
  })

  it('falls back to Range GET when CDN omits Content-Length on HEAD, and fails on latest.yml SHA256SUMS mismatch', async () => {
    const fixture = buildValidReleaseFixture('0.1.32')
    const routes = buildStandardRoutes(fixture)
    const exeRoute = routes.get(`/releases/download/v0.1.32/${fixture.setupExeName}`)
    if (exeRoute) {
      exeRoute.advertisedContentLength = null
    }
    const server = await startMockReleaseServer(routes)

    const passRes = await verifyReleaseFeed({
      version: '0.1.32',
      baseUrl: server.baseUrl,
      retries: 0,
      retryDelayMs: 5
    })
    expect(passRes.ok).toBe(true)
    const exeCheck = passRes.assetChecks.find((c) => c.name === fixture.setupExeName)
    expect(exeCheck?.contentLength).toBe(fixture.setupBytes.byteLength)

    // Tamper with latest.yml's SHA-256 inside SHA256SUMS.txt and assert failure.
    const tamperedSums = fixture.sha256SumsBytes
      .toString('utf8')
      .replace(/^[a-f0-9]{64}(\s+latest\.yml)$/m, `${'0'.repeat(64)}$1`)
    routes.set('/releases/download/v0.1.32/SHA256SUMS.txt', {
      body: Buffer.from(tamperedSums, 'utf8')
    })
    const failRes = await verifyReleaseFeed({
      version: '0.1.32',
      baseUrl: server.baseUrl,
      retries: 0,
      retryDelayMs: 5
    })
    expect(failRes.ok).toBe(false)
    expect(failRes.failures.some((f) => f.includes('SHA256SUMS.txt digest mismatch'))).toBe(true)
  })

  it('accepts HTTP 200 Content-Length fallback when ranged GET ignores Range header', async () => {
    const fixture = buildValidReleaseFixture('0.1.32')
    const routes = buildStandardRoutes(fixture)
    const exeRoute = routes.get(`/releases/download/v0.1.32/${fixture.setupExeName}`)
    if (exeRoute) {
      exeRoute.advertisedContentLength = null
      exeRoute.ignoreRange = true
    }
    const server = await startMockReleaseServer(routes)

    const result = await verifyReleaseFeed({
      version: '0.1.32',
      baseUrl: server.baseUrl,
      retries: 0,
      retryDelayMs: 5
    })
    expect(result.ok).toBe(true)
    expect(result.failures).toEqual([])
    const exeCheck = result.assetChecks.find((c) => c.name === fixture.setupExeName)
    expect(exeCheck?.contentLength).toBe(fixture.setupBytes.byteLength)
  })
})
