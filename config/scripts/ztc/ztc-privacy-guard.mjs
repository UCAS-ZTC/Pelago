#!/usr/bin/env node
// Pelago remote-push & CI privacy guard.
// Usage:
//   node config/scripts/ztc/ztc-privacy-guard.mjs --all
//   node config/scripts/ztc/ztc-privacy-guard.mjs --range <base..head>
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

function runGit(repoRoot, args) {
  return execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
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
  let currentFile = ''
  let currentLine = 0
  let ignored = false
  let skipHeuristics = false

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice(6).replaceAll('\\', '/')
      ignored = isIgnoredPath(currentFile, allowlist)
      skipHeuristics = isHeuristicSkippedPath(currentFile, allowlist)
      if (!ignored) {
        const forbidden = isForbiddenTrackedPath(currentFile)
        if (forbidden) {
          findings.push({
            filePath: currentFile,
            lineNumber: 0,
            ruleId: forbidden.id,
            reason: forbidden.reason,
            preview: currentFile
          })
        }
      }
      continue
    }
    if (rawLine.startsWith('@@ ')) {
      const match = /\+(\d+)/.exec(rawLine)
      currentLine = match ? Number.parseInt(match[1], 10) : 0
      continue
    }
    if (!currentFile || ignored) {
      continue
    }
    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      const hits = scanLineForLeaks(rawLine.slice(1), {
        filePath: currentFile,
        lineNumber: currentLine,
        skipHeuristics,
        localDenylist
      })
      if (hits.length > 0) {
        findings.push(...hits)
      }
      currentLine += 1
    } else if (!rawLine.startsWith('-')) {
      currentLine += 1
    }
  }
  return findings
}

function scanAllTrackedFiles(repoRoot, options) {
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

function scanGitRange(repoRoot, rangeSpec, options) {
  const findings = []
  // Check all touched paths (catches 0-byte forbidden files omitted from unified diff hunks).
  const names = runGit(repoRoot, [
    'log',
    '--format=',
    '--name-only',
    '--diff-filter=AMCR',
    rangeSpec
  ])
    .split(/\r?\n/)
    .map((entry) => entry.trim().replaceAll('\\', '/'))
    .filter((entry) => entry.length > 0)
  const seenForbidden = new Set()
  for (const filePath of names) {
    if (seenForbidden.has(filePath) || isIgnoredPath(filePath, options.allowlist)) {
      continue
    }
    const forbidden = isForbiddenTrackedPath(filePath)
    if (forbidden) {
      seenForbidden.add(filePath)
      findings.push({
        filePath,
        lineNumber: 0,
        ruleId: forbidden.id,
        reason: forbidden.reason,
        preview: filePath
      })
    }
  }
  // Scan every commit's added lines in the range (catches secrets added then deleted before tip).
  const diff = runGit(repoRoot, ['log', '-p', '--unified=0', '--no-color', '--format=', rangeSpec])
  findings.push(...scanUnifiedDiff(diff, options))
  return findings
}

function scanPrePushFromStdin(repoRoot, stdinText, options) {
  const lines = stdinText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  if (lines.length === 0) {
    return []
  }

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
      if (hasCommonAncestor) {
        findings.push(...scanGitRange(repoRoot, `${remoteSha}..${localSha}`, options))
      } else {
        findings.push(...scanAllTrackedFiles(repoRoot, options))
      }
      continue
    }
    // New branch or tag push: diff against merge-base with tracking/upstream branches when available.
    let baseSha = ''
    for (const candidate of ['origin/main', 'main', 'upstream/main', 'origin/ztc']) {
      try {
        baseSha = runGit(repoRoot, ['merge-base', candidate, localSha]).trim()
        if (baseSha) {
          break
        }
      } catch {
        // Candidate ref absent; try next fallback.
      }
    }
    if (baseSha && baseSha !== localSha) {
      findings.push(...scanGitRange(repoRoot, `${baseSha}..${localSha}`, options))
    } else if (!baseSha) {
      findings.push(...scanAllTrackedFiles(repoRoot, options))
    }
  }
  return findings
}

function printFindings(findings) {
  console.error('\n[Pelago Privacy Guard] Push / CI blocked: potential sensitive data detected:\n')
  for (const item of findings) {
    const loc = item.lineNumber > 0 ? `${item.filePath}:${item.lineNumber}` : item.filePath
    console.error(`  - [${item.ruleId}] ${loc} — ${item.reason} (${item.preview})`)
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

  let findings = []
  if (args.includes('--pre-push')) {
    const stdinText = readFileSync(0, 'utf8')
    findings = scanPrePushFromStdin(repoRoot, stdinText, options)
  } else if (args.includes('--range')) {
    const idx = args.indexOf('--range')
    const rangeSpec = args[idx + 1]
    if (!rangeSpec) {
      console.error('Missing git range after --range')
      process.exit(2)
    }
    findings = scanGitRange(repoRoot, rangeSpec, options)
  } else {
    findings = scanAllTrackedFiles(repoRoot, options)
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
