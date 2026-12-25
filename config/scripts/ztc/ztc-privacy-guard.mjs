#!/usr/bin/env node
// Pelago remote-push & CI privacy guard.
// Usage:
//   node config/scripts/ztc/ztc-privacy-guard.mjs --all
//   node config/scripts/ztc/ztc-privacy-guard.mjs --staged
//   node config/scripts/ztc/ztc-privacy-guard.mjs --commit-range <base>..<head>
//   node config/scripts/ztc/ztc-privacy-guard.mjs --range <base>..<head>
//   node config/scripts/ztc/ztc-privacy-guard.mjs --pre-push   (reads git pre-push refs on stdin)
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  isForbiddenTrackedPath,
  isHeuristicSkippedPath,
  isIgnoredPath,
  loadLocalDenylist,
  loadPrivacyAllowlist,
  scanLineForLeaks
} from './ztc-privacy-rules.mjs'

const MAX_SCAN_FILE_BYTES = 1_500_000
const ZERO_SHA = '0'.repeat(40)
const FULL_HEX_SHA_RE = /^[0-9a-f]{40}$/i
const COMMIT_HEADER_RE = /^commit ([0-9a-f]{40})$/i
const HUNK_HEADER_RE = /^(@{2,})\s+.*?\+(\d+)/
const FALLBACK_MAX_COMMITS = 50

function runGit(repoRoot, args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

function commitExists(repoRoot, ref) {
  if (!ref || ref === ZERO_SHA) {
    return false
  }
  try {
    runGit(repoRoot, ['cat-file', '-e', `${ref}^{commit}`])
    return true
  } catch {
    return false
  }
}

function isShallowRepo(repoRoot) {
  try {
    return runGit(repoRoot, ['rev-parse', '--is-shallow-repository']).trim() === 'true'
  } catch {
    return false
  }
}

function findFallbackMergeBase(repoRoot, headRef) {
  for (const candidate of ['origin/main', 'main', 'upstream/main', 'origin/ztc']) {
    try {
      const base = runGit(repoRoot, ['merge-base', candidate, headRef]).trim()
      if (base) {
        return base
      }
    } catch {
      // Candidate ref absent; try next fallback.
    }
  }
  return ''
}

function normalizeDiffPath(rawPath) {
  const unquoted =
    rawPath.startsWith('"') && rawPath.endsWith('"') ? rawPath.slice(1, -1) : rawPath
  return unquoted.replace(/^b\//, '').replaceAll('\\', '/')
}

export function scanFileContent(filePath, content, { allowlist, localDenylist }) {
  const normalized = filePath.replaceAll('\\', '/')
  if (isIgnoredPath(normalized, allowlist)) {
    return []
  }
  const findings = []
  const forbidden = isForbiddenTrackedPath(normalized)
  if (forbidden) {
    findings.push({
      filePath: normalized,
      lineNumber: 0,
      ruleId: forbidden.id,
      reason: forbidden.reason,
      preview: normalized
    })
  }
  if (content.includes('\0')) {
    return findings
  }
  const skipHeuristics = isHeuristicSkippedPath(normalized, allowlist)
  const lines = content.split(/\r?\n/)
  for (let idx = 0; idx < lines.length; idx++) {
    const lineHits = scanLineForLeaks(lines[idx], {
      filePath: normalized,
      lineNumber: idx + 1,
      skipHeuristics,
      localDenylist
    })
    if (lineHits.length > 0) {
      findings.push(...lineHits)
    }
  }
  return findings
}

export function scanUnifiedDiff(diffText, { allowlist, localDenylist }) {
  const findings = []
  let currentCommit = ''
  let currentFile = ''
  let currentLine = 0
  let diffColumns = 1
  let ignored = false
  let skipHeuristics = false

  const pushHits = (hits) => {
    for (const hit of hits) {
      findings.push(currentCommit ? { ...hit, commitSha: currentCommit } : hit)
    }
  }

  for (const rawLine of diffText.split(/\r?\n/)) {
    const commitMatch = COMMIT_HEADER_RE.exec(rawLine)
    if (commitMatch) {
      currentCommit = commitMatch[1]
      currentFile = ''
      continue
    }
    if (rawLine.startsWith('diff --git ') || rawLine.startsWith('diff --cc ')) {
      currentFile = ''
      diffColumns = 1
      continue
    }
    if (rawLine.startsWith('+++ ')) {
      const target = rawLine.slice(4).trim()
      if (target === '/dev/null') {
        currentFile = ''
        continue
      }
      currentFile = normalizeDiffPath(target)
      ignored = isIgnoredPath(currentFile, allowlist)
      skipHeuristics = isHeuristicSkippedPath(currentFile, allowlist)
      if (!ignored) {
        const forbidden = isForbiddenTrackedPath(currentFile)
        if (forbidden) {
          pushHits([
            {
              filePath: currentFile,
              lineNumber: 0,
              ruleId: forbidden.id,
              reason: forbidden.reason,
              preview: currentFile
            }
          ])
        }
      }
      continue
    }
    const hunkMatch = HUNK_HEADER_RE.exec(rawLine)
    if (hunkMatch) {
      diffColumns = Math.max(1, hunkMatch[1].length - 1)
      currentLine = Number.parseInt(hunkMatch[2], 10)
      continue
    }
    if (!currentFile || ignored || rawLine === '\\ No newline at end of file') {
      continue
    }
    if (diffColumns === 1) {
      if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
        pushHits(
          scanLineForLeaks(rawLine.slice(1), {
            filePath: currentFile,
            lineNumber: currentLine,
            skipHeuristics,
            localDenylist
          })
        )
        currentLine += 1
      } else if (!rawLine.startsWith('-')) {
        currentLine += 1
      }
    } else if (rawLine.length >= diffColumns) {
      const prefix = rawLine.slice(0, diffColumns)
      if (prefix.includes('+') && !prefix.includes('-')) {
        pushHits(
          scanLineForLeaks(rawLine.slice(diffColumns), {
            filePath: currentFile,
            lineNumber: currentLine,
            skipHeuristics,
            localDenylist
          })
        )
        currentLine += 1
      } else if (!prefix.includes('-')) {
        currentLine += 1
      }
    }
  }
  return findings
}

export function scanAllTrackedFiles(repoRoot, options) {
  const tracked = runGit(repoRoot, ['ls-files', '-z'])
    .split('\0')
    .filter((entry) => entry.length > 0)
  const findings = []
  for (const relPath of tracked) {
    const normalized = relPath.replaceAll('\\', '/')
    if (isIgnoredPath(normalized, options.allowlist)) {
      continue
    }
    const forbidden = isForbiddenTrackedPath(normalized)
    if (forbidden) {
      findings.push({
        filePath: normalized,
        lineNumber: 0,
        ruleId: forbidden.id,
        reason: forbidden.reason,
        preview: normalized
      })
      continue
    }
    const absPath = resolve(repoRoot, relPath)
    if (!existsSync(absPath)) {
      continue
    }
    const stat = statSync(absPath)
    if (!stat.isFile() || stat.size > MAX_SCAN_FILE_BYTES) {
      continue
    }
    const buf = readFileSync(absPath)
    if (buf.subarray(0, 4096).includes(0)) {
      continue
    }
    findings.push(...scanFileContent(normalized, buf.toString('utf8'), options))
  }
  return findings
}

function collectForbiddenPathFindings(filePaths, allowlist) {
  const findings = []
  const seen = new Set()
  for (const raw of filePaths) {
    const filePath = raw.trim().replaceAll('\\', '/')
    if (!filePath || seen.has(filePath) || isIgnoredPath(filePath, allowlist)) {
      continue
    }
    const forbidden = isForbiddenTrackedPath(filePath)
    if (forbidden) {
      seen.add(filePath)
      findings.push({
        filePath,
        lineNumber: 0,
        ruleId: forbidden.id,
        reason: forbidden.reason,
        preview: filePath
      })
    }
  }
  return findings
}

export function scanStagedChanges(repoRoot, options) {
  const names = runGit(repoRoot, ['diff', '--cached', '--name-only', '--diff-filter=AMCR']).split(
    /\r?\n/
  )
  const findings = collectForbiddenPathFindings(names, options.allowlist)
  const diff = runGit(repoRoot, ['diff', '--cached', '--unified=0', '--no-color'])
  findings.push(...scanUnifiedDiff(diff, options))
  return findings
}

export function resolveCommitRangeArgs(repoRoot, rangeSpec) {
  const trimmed = String(rangeSpec ?? '').trim()
  if (!trimmed) {
    throw new Error('Empty git commit range.')
  }
  const rangeMatch = /^(.+?)(\.\.\.|\.\.)(.+)$/.exec(trimmed)
  if (!rangeMatch) {
    if (!commitExists(repoRoot, trimmed)) {
      throw new Error(`Invalid commit revision: ${trimmed}`)
    }
    return { gitArgs: [trimmed], note: null }
  }
  const [, rawBase, sep, rawHead] = rangeMatch
  const base = rawBase.trim()
  const head = rawHead.trim()
  if (!commitExists(repoRoot, head)) {
    throw new Error(`Target head commit not found in git history: ${head}`)
  }
  if (base !== ZERO_SHA && commitExists(repoRoot, base)) {
    return { gitArgs: [`${base}${sep}${head}`], note: null }
  }
  const shallow = isShallowRepo(repoRoot)
  if (base !== ZERO_SHA && !FULL_HEX_SHA_RE.test(base) && !shallow) {
    throw new Error(`Base revision not found in git history: ${base}`)
  }
  const headSha = runGit(repoRoot, ['rev-parse', head]).trim()
  const mergeBase = findFallbackMergeBase(repoRoot, headSha)
  if (mergeBase && mergeBase !== headSha) {
    return {
      gitArgs: [`${mergeBase}..${headSha}`],
      note: `Base ${base} unavailable; scanning ${mergeBase.slice(0, 12)}..${headSha.slice(0, 12)}`
    }
  }
  const fallbackArgs = shallow ? [headSha] : ['-n', String(FALLBACK_MAX_COMMITS), headSha]
  return {
    gitArgs: fallbackArgs,
    note: `Base ${base} unavailable (${shallow ? 'shallow clone' : 'new branch / rewritten history'}); scanning reachable commits from ${headSha.slice(0, 12)}`
  }
}

export function scanGitRange(repoRoot, rangeSpec, options) {
  const { gitArgs, note } = resolveCommitRangeArgs(repoRoot, rangeSpec)
  if (note) {
    console.error(`[Pelago Privacy Guard] Note: ${note}`)
  }
  const names = runGit(repoRoot, [
    'log',
    '--format=',
    '--name-only',
    '--root',
    '--cc',
    '--diff-filter=AMCR',
    ...gitArgs
  ]).split(/\r?\n/)
  const findings = collectForbiddenPathFindings(names, options.allowlist)
  // Scan every commit's added lines (including root & merge conflict resolutions) in the range.
  const diff = runGit(repoRoot, [
    'log',
    '-p',
    '--root',
    '--cc',
    '--unified=0',
    '--no-color',
    '--format=commit %H',
    ...gitArgs
  ])
  findings.push(...scanUnifiedDiff(diff, options))
  return findings
}

function scanPrePushFromStdin(repoRoot, stdinText, options) {
  const lines = stdinText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const findings = []
  for (const line of lines) {
    const [_localRef, localSha, _remoteRef, remoteSha] = line.split(/\s+/)
    if (!localSha || localSha === ZERO_SHA) {
      continue
    }
    if (remoteSha && remoteSha !== ZERO_SHA) {
      let hasCommonAncestor = false
      try {
        hasCommonAncestor = runGit(repoRoot, ['merge-base', remoteSha, localSha]).trim().length > 0
      } catch {
        hasCommonAncestor = false
      }
      findings.push(
        ...(hasCommonAncestor
          ? scanGitRange(repoRoot, `${remoteSha}..${localSha}`, options)
          : scanAllTrackedFiles(repoRoot, options))
      )
      continue
    }
    const baseSha = findFallbackMergeBase(repoRoot, localSha)
    if (baseSha && baseSha !== localSha) {
      findings.push(...scanGitRange(repoRoot, `${baseSha}..${localSha}`, options))
    } else if (!baseSha) {
      findings.push(...scanAllTrackedFiles(repoRoot, options))
    }
  }
  return findings
}

function readFlagValue(args, flagNames) {
  for (const flag of flagNames) {
    const eqPrefix = `${flag}=`
    const eqArg = args.find((arg) => arg.startsWith(eqPrefix))
    if (eqArg) {
      return { present: true, value: eqArg.slice(eqPrefix.length) }
    }
    const idx = args.indexOf(flag)
    if (idx !== -1) {
      return { present: true, value: args[idx + 1] ?? '' }
    }
  }
  return { present: false, value: '' }
}

function printFindings(findings) {
  console.error('\n[Pelago Privacy Guard] Push / CI blocked: potential sensitive data detected:\n')
  for (const item of findings) {
    const commitPrefix = item.commitSha ? `[${item.commitSha.slice(0, 10)}] ` : ''
    const loc = item.lineNumber > 0 ? `${item.filePath}:${item.lineNumber}` : item.filePath
    console.error(`  - [${item.ruleId}] ${commitPrefix}${loc} — ${item.reason} (${item.preview})`)
  }
  console.error(
    '\nFix: remove the secret/local path before pushing, or add an intentional non-sensitive exception to config/ztc-privacy-allowlist.json (or inline comment "ztc-privacy-allow").\n'
  )
}

function main() {
  const args = process.argv.slice(2)
  const repoRoot = process.cwd()
  const options = {
    allowlist: loadPrivacyAllowlist(repoRoot),
    localDenylist: loadLocalDenylist(repoRoot)
  }
  const rangeFlag = readFlagValue(args, ['--commit-range', '--range'])
  let findings = []
  try {
    if (args.includes('--pre-push')) {
      findings = scanPrePushFromStdin(repoRoot, readFileSync(0, 'utf8'), options)
    } else if (rangeFlag.present) {
      if (!rangeFlag.value) {
        console.error('Missing git range after --commit-range / --range')
        process.exit(2)
      }
      findings = scanGitRange(repoRoot, rangeFlag.value, options)
    } else if (args.includes('--staged')) {
      findings = scanStagedChanges(repoRoot, options)
    } else {
      findings = scanAllTrackedFiles(repoRoot, options)
    }
  } catch (error) {
    console.error(`[Pelago Privacy Guard] Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(2)
  }

  if (findings.length > 0) {
    printFindings(findings)
    process.exit(1)
  }
  console.log('[Pelago Privacy Guard] Passed with 0 sensitive leaks.')
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isEntrypoint) {
  main()
}
