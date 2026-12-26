#!/usr/bin/env node
// Post-publish public release feed verifier for Pelago Windows releases.
// Fetches latest.yml and SHA256SUMS.txt over plain unauthenticated public HTTPS
// (no GH_TOKEN / Authorization header) and issues public HEAD requests for all
// published release assets to prove end-users can download every advertised file
// with exact byte-length agreement.
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { expectedAssetNames, parseLatestYml, parseSha256Sums } from './release-feed-parsers.mjs'

export { expectedAssetNames, parseLatestYml, parseSha256Sums }

export const DEFAULT_REPO = 'UCAS-ZTC/Pelago'
export const DEFAULT_RETRIES = 5
export const DEFAULT_RETRY_DELAY_MS = 5_000
export const DEFAULT_TIMEOUT_MS = 20_000

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const CONTENT_RANGE_TOTAL_RE = /^bytes\s+\d+-\d+\/(\d+)$/i
const PUBLIC_HEADERS = Object.freeze({
  'user-agent': 'Pelago-Release-Feed-Verifier/1.0',
  accept: '*/*'
})

export function buildReleaseBaseUrl({ repo = DEFAULT_REPO, tag, baseUrl = null }) {
  return baseUrl
    ? baseUrl.replace(/\/+$/, '')
    : `https://github.com/${repo}/releases/download/${tag}`
}

function parseNonNegativeInt(raw, flagName) {
  if (!/^\d+$/.test(String(raw))) {
    throw new Error(`${flagName} must be a non-negative integer, got: ${raw}`)
  }
  const value = Number.parseInt(String(raw), 10)
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${flagName} must be a non-negative integer, got: ${raw}`)
  }
  return value
}

function parsePositiveInt(raw, flagName) {
  const value = parseNonNegativeInt(raw, flagName)
  if (value <= 0) {
    throw new Error(`${flagName} must be a positive integer, got: ${raw}`)
  }
  return value
}

export function formatUsage() {
  return [
    'Usage: node config/scripts/release/verify-release-feed.mjs [options]',
    '',
    'Options:',
    '  --version <X.Y.Z>        Expected release version (e.g. 0.1.32)',
    '  --tag <vX.Y.Z>           Expected release tag (e.g. v0.1.32)',
    `  --repo <owner/repo>      GitHub repository (default: ${DEFAULT_REPO})`,
    '  --base-url <url>         Override public download base URL (for local HTTP tests / mirrors)',
    `  --retries <n>            Transient failure retries (default: ${DEFAULT_RETRIES})`,
    `  --retry-delay-ms <ms>    Delay between retries in ms (default: ${DEFAULT_RETRY_DELAY_MS})`,
    `  --timeout-ms <ms>        Per-request timeout in ms (default: ${DEFAULT_TIMEOUT_MS})`,
    '  -h, --help               Show this help message'
  ].join('\n')
}

export function parseArgs(argv) {
  let rawVersion = null
  let rawTag = null
  let repo = DEFAULT_REPO
  let baseUrl = null
  let retries = DEFAULT_RETRIES
  let retryDelayMs = DEFAULT_RETRY_DELAY_MS
  let timeoutMs = DEFAULT_TIMEOUT_MS
  let help = false

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '-h' || token === '--help') {
      help = true
      continue
    }
    const eqIndex = token.indexOf('=')
    const flag = eqIndex === -1 ? token : token.slice(0, eqIndex)
    const readValue = () => {
      if (eqIndex !== -1) {
        return token.slice(eqIndex + 1)
      }
      const next = argv[i + 1]
      if (next === undefined) {
        throw new Error(`Missing value for ${flag}`)
      }
      i += 1
      return next
    }

    switch (flag) {
      case '--version':
        rawVersion = readValue().trim()
        break
      case '--tag':
        rawTag = readValue().trim()
        break
      case '--repo':
        repo = readValue().trim()
        break
      case '--base-url':
        baseUrl = readValue().trim()
        break
      case '--retries':
        retries = parseNonNegativeInt(readValue(), '--retries')
        break
      case '--retry-delay-ms':
        retryDelayMs = parseNonNegativeInt(readValue(), '--retry-delay-ms')
        break
      case '--timeout-ms':
        timeoutMs = parsePositiveInt(readValue(), '--timeout-ms')
        break
      default:
        throw new Error(`Unknown argument: ${token}`)
    }
  }

  if (help) {
    return {
      help: true,
      version: null,
      tag: null,
      repo,
      baseUrl,
      retries,
      retryDelayMs,
      timeoutMs
    }
  }

  if (!rawVersion && !rawTag) {
    throw new Error('Either --version <X.Y.Z> or --tag <vX.Y.Z> is required.')
  }

  const versionFromVersionFlag = rawVersion ? rawVersion.replace(/^v/, '') : null
  const versionFromTagFlag = rawTag ? rawTag.replace(/^v/, '') : null
  if (
    versionFromVersionFlag &&
    versionFromTagFlag &&
    versionFromVersionFlag !== versionFromTagFlag
  ) {
    throw new Error(`Conflicting --version (${rawVersion}) and --tag (${rawTag}) arguments.`)
  }

  const version = versionFromVersionFlag ?? versionFromTagFlag
  if (!version || !SEMVER_RE.test(version)) {
    throw new Error(`Invalid release version '${version ?? ''}'; expected SemVer X.Y.Z.`)
  }
  const tag = rawTag ? (rawTag.startsWith('v') ? rawTag : `v${rawTag}`) : `v${version}`

  if (!REPO_RE.test(repo)) {
    throw new Error(`Invalid --repo '${repo}'; expected owner/repo.`)
  }
  if (baseUrl !== null && !/^https?:\/\/\S+$/i.test(baseUrl)) {
    throw new Error(`Invalid --base-url '${baseUrl}'; expected http:// or https:// URL.`)
  }

  return { help: false, version, tag, repo, baseUrl, retries, retryDelayMs, timeoutMs }
}

function isTransientStatus(status) {
  return status === 404 || status === 408 || status === 425 || status === 429 || status >= 500
}

function defaultSleep(ms) {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms)
  })
}

async function cancelResponseBody(response) {
  try {
    await response?.body?.cancel?.()
  } catch {
    // Best-effort cleanup so retries do not hold open sockets.
  }
}

async function fetchPublicWithRetry({
  url,
  method = 'GET',
  extraHeaders = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retries = DEFAULT_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  fetchImpl = fetch,
  sleepImpl = defaultSleep
}) {
  const headers = { ...PUBLIC_HEADERS, ...extraHeaders }
  const maxAttempts = retries + 1
  let lastError = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(url, {
        method,
        headers,
        redirect: 'follow',
        signal: controller.signal
      })
      clearTimeout(timer)
      if (response.ok) {
        return { ok: true, response, attempts: attempt, error: null }
      }
      const status = response.status
      await cancelResponseBody(response)
      if (attempt < maxAttempts && isTransientStatus(status)) {
        if (retryDelayMs > 0) {
          await sleepImpl(retryDelayMs)
        }
        continue
      }
      return {
        ok: false,
        response: null,
        status,
        attempts: attempt,
        error: `${method} ${url} returned HTTP ${status} after ${attempt} attempt(s)`
      }
    } catch (error) {
      clearTimeout(timer)
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      lastError = `${method} ${url} failed (${message})`
      if (attempt < maxAttempts) {
        if (retryDelayMs > 0) {
          await sleepImpl(retryDelayMs)
        }
        continue
      }
      return {
        ok: false,
        response: null,
        status: null,
        attempts: attempt,
        error: `${lastError} after ${attempt} attempt(s)`
      }
    }
  }

  return {
    ok: false,
    response: null,
    status: null,
    attempts: maxAttempts,
    error: lastError ?? `${method} ${url} failed`
  }
}

function parsePositiveHeaderLength(rawHeader) {
  if (rawHeader === null || rawHeader === undefined) {
    return { present: false, value: null }
  }
  const trimmed = String(rawHeader).trim()
  if (!/^\d+$/.test(trimmed)) {
    return { present: true, value: null }
  }
  const parsed = Number.parseInt(trimmed, 10)
  return { present: true, value: Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null }
}

function parseContentRangeTotal(header) {
  const match = header ? CONTENT_RANGE_TOTAL_RE.exec(header.trim()) : null
  if (!match) {
    return null
  }
  const total = Number.parseInt(match[1], 10)
  return Number.isSafeInteger(total) && total > 0 ? total : null
}

async function checkPublicAssetHead({
  name,
  url,
  expectedSize,
  timeoutMs,
  retries,
  retryDelayMs,
  fetchImpl,
  sleepImpl
}) {
  const headRes = await fetchPublicWithRetry({
    url,
    method: 'HEAD',
    timeoutMs,
    retries,
    retryDelayMs,
    fetchImpl,
    sleepImpl
  })
  if (!headRes.ok || !headRes.response) {
    return {
      name,
      url,
      ok: false,
      status: headRes.status ?? null,
      contentLength: null,
      expectedSize,
      redirected: false,
      attempts: headRes.attempts,
      problem: headRes.error ?? `HEAD ${url} failed`
    }
  }

  const { response } = headRes
  const status = response.status
  const redirected = Boolean(response.redirected)
  const parsedLen = parsePositiveHeaderLength(response.headers.get('content-length'))
  await cancelResponseBody(response)

  let contentLength = parsedLen.value
  let totalAttempts = headRes.attempts

  // Only fall back to a 1-byte ranged GET when the CDN omitted Content-Length completely.
  if (!parsedLen.present) {
    const rangedRes = await fetchPublicWithRetry({
      url,
      method: 'GET',
      extraHeaders: { range: 'bytes=0-0' },
      timeoutMs,
      retries,
      retryDelayMs,
      fetchImpl,
      sleepImpl
    })
    totalAttempts += rangedRes.attempts
    if (rangedRes.ok && rangedRes.response) {
      contentLength = parseContentRangeTotal(rangedRes.response.headers.get('content-range'))
      if (contentLength === null && rangedRes.response.status === 200) {
        contentLength = parsePositiveHeaderLength(
          rangedRes.response.headers.get('content-length')
        ).value
      }
      await cancelResponseBody(rangedRes.response)
    }
  }

  let problem = null
  if (status !== 200) {
    problem = `HEAD ${name} returned HTTP ${status} (expected 200)`
  } else if (contentLength === null || contentLength <= 0) {
    problem = `HEAD ${name} returned missing or zero Content-Length`
  } else if (expectedSize !== null && contentLength !== expectedSize) {
    problem = `Byte-size mismatch for ${name}: expected ${expectedSize}, got ${contentLength}`
  }

  return {
    name,
    url,
    ok: problem === null,
    status,
    contentLength,
    expectedSize,
    redirected,
    attempts: totalAttempts,
    problem
  }
}

export async function verifyReleaseFeed({
  version,
  tag = `v${version}`,
  repo = DEFAULT_REPO,
  baseUrl = null,
  retries = DEFAULT_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
  sleepImpl = defaultSleep
}) {
  const normalizedVersion = String(version).replace(/^v/, '')
  const normalizedTag = tag.startsWith('v') ? tag : `v${tag}`
  const resolvedBaseUrl = buildReleaseBaseUrl({ repo, tag: normalizedTag, baseUrl })
  const assets = expectedAssetNames(normalizedVersion)
  const failures = []

  const [latestFetch, sumsFetch] = await Promise.all([
    fetchPublicWithRetry({
      url: `${resolvedBaseUrl}/${assets.latestYml}`,
      method: 'GET',
      timeoutMs,
      retries,
      retryDelayMs,
      fetchImpl,
      sleepImpl
    }),
    fetchPublicWithRetry({
      url: `${resolvedBaseUrl}/${assets.sha256Sums}`,
      method: 'GET',
      timeoutMs,
      retries,
      retryDelayMs,
      fetchImpl,
      sleepImpl
    })
  ])

  let latestYmlBytes = null
  let latestYml = null
  if (!latestFetch.ok || !latestFetch.response) {
    failures.push(`Failed to fetch ${assets.latestYml}: ${latestFetch.error}`)
  } else {
    latestYmlBytes = Buffer.from(await latestFetch.response.arrayBuffer())
    latestYml = parseLatestYml(latestYmlBytes.toString('utf8'), normalizedVersion)
    if (!latestYml.ok) {
      failures.push(...latestYml.errors)
    }
  }

  let sha256SumsBytes = null
  let sha256Sums = null
  if (!sumsFetch.ok || !sumsFetch.response) {
    failures.push(`Failed to fetch ${assets.sha256Sums}: ${sumsFetch.error}`)
  } else {
    sha256SumsBytes = Buffer.from(await sumsFetch.response.arrayBuffer())
    sha256Sums = parseSha256Sums(sha256SumsBytes.toString('utf8'), normalizedVersion)
    if (!sha256Sums.ok) {
      failures.push(...sha256Sums.errors)
    }
  }

  if (latestYmlBytes && sha256Sums?.entries.has(assets.latestYml)) {
    const actualLatestSha256 = createHash('sha256').update(latestYmlBytes).digest('hex')
    const declaredLatestSha256 = sha256Sums.entries.get(assets.latestYml)
    if (actualLatestSha256 !== declaredLatestSha256) {
      failures.push(
        `SHA256SUMS.txt digest mismatch for ${assets.latestYml}: expected ${declaredLatestSha256}, actual ${actualLatestSha256}`
      )
    }
  }

  const expectedSizes = new Map([
    [assets.setupExe, latestYml?.size ?? null],
    [assets.blockmap, null],
    [assets.latestYml, latestYmlBytes ? latestYmlBytes.byteLength : null],
    [assets.sha256Sums, sha256SumsBytes ? sha256SumsBytes.byteLength : null]
  ])

  const assetChecks = await Promise.all(
    assets.allAssets.map((name) =>
      checkPublicAssetHead({
        name,
        url: `${resolvedBaseUrl}/${name}`,
        expectedSize: expectedSizes.get(name) ?? null,
        timeoutMs,
        retries,
        retryDelayMs,
        fetchImpl,
        sleepImpl
      })
    )
  )

  for (const check of assetChecks) {
    if (!check.ok && check.problem) {
      failures.push(check.problem)
    }
  }

  return {
    ok: failures.length === 0,
    version: normalizedVersion,
    tag: normalizedTag,
    baseUrl: resolvedBaseUrl,
    latestYml,
    sha256Sums: sha256Sums
      ? {
          ok: sha256Sums.ok,
          entries: Object.fromEntries(sha256Sums.entries),
          errors: sha256Sums.errors
        }
      : null,
    assetChecks,
    failures
  }
}

function formatBytes(bytes) {
  return bytes === null || bytes === undefined ? '?' : `${bytes.toLocaleString('en-US')} B`
}

export async function main(argv = process.argv.slice(2)) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    console.error(`[verify-release-feed] ${error instanceof Error ? error.message : String(error)}`)
    console.error(formatUsage())
    return 1
  }

  if (options.help) {
    console.log(formatUsage())
    return 0
  }

  const result = await verifyReleaseFeed(options)
  console.log(`[verify-release-feed] Target: ${result.tag} (${result.baseUrl})`)
  if (result.latestYml) {
    console.log(
      `  latest.yml: version=${result.latestYml.version ?? '?'} path=${result.latestYml.path ?? '?'} size=${formatBytes(result.latestYml.size)}`
    )
  }
  for (const check of result.assetChecks) {
    const mark = check.ok ? 'OK' : 'FAIL'
    const redirectLabel = check.redirected ? ' [redirected]' : ''
    const retryLabel = check.attempts > 1 ? ` [${check.attempts} attempts]` : ''
    const detail = check.ok
      ? `HTTP ${check.status} ${formatBytes(check.contentLength)}${redirectLabel}${retryLabel}`
      : check.problem
    console.log(`  [${mark}] ${check.name} -> ${detail}`)
  }

  if (!result.ok) {
    console.error(`[verify-release-feed] FAILED with ${result.failures.length} issue(s):`)
    for (const failure of result.failures) {
      console.error(`  - ${failure}`)
    }
    return 1
  }

  console.log(
    `[verify-release-feed] PASSED — all ${result.assetChecks.length} public release assets verified for ${result.tag}.`
  )
  return 0
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isEntrypoint) {
  const exitCode = await main()
  process.exit(exitCode)
}
