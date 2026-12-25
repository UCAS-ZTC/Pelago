// Detection rules for Pelago pre-push & CI privacy guard.
// Strictly targets secrets, tokens, private keys, machine-local paths, private LAN IPs, and forbidden binaries/env files.
// Never flags public author names/emails or localhost/127.0.0.1.
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const PLACEHOLDER_RE =
  /(?:example|dummy|placeholder|sample|your[_-]|test[_-]|fake|mock|redacted|changeme|xxxxxx|00000000|\$\{|\{\{|<[A-Z0-9_-]+>)/i

export const FORBIDDEN_TRACKED_FILE_RULES = [
  {
    id: 'env-file',
    reason: 'Local environment file may contain secrets',
    test: (filePath) =>
      /(?:^|\/)\.env(?:\..+)?$/i.test(filePath) &&
      !/(?:^|\/)\.env\.(?:example|sample|template)$/i.test(filePath)
  },
  {
    id: 'private-key-file',
    reason: 'Private key, SSH identity, or certificate keystore file',
    test: (filePath) =>
      /\.(?:pem|key|p12|pfx|jks|keystore|ppk|kdbx|ovpn)$/i.test(filePath) ||
      /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)(?:\.priv)?$/i.test(filePath)
  },
  {
    id: 'credential-json',
    reason: 'Cloud credential, runtime token, or OAuth client secret JSON file',
    test: (filePath) =>
      /(?:^|\/)(?:[^/]*credentials[^/]*|[^/]*service[-_]?account[^/]*|client_secret[^/]*|orca-runtime|ztc-local-webhook|auth)\.json$/i.test(
        filePath
      ) && !/\.test\.|fixtures?\//i.test(filePath)
  },
  {
    id: 'database-file',
    reason: 'Local SQLite database or WAL/SHM artifact',
    test: (filePath) => /\.(?:sqlite|sqlite3|db)(?:-(?:wal|shm|journal))?$/i.test(filePath)
  },
  {
    id: 'installer-binary',
    reason: 'Compiled desktop installer or update blockmap binary',
    test: (filePath) => /\.(?:exe|msi|dmg|blockmap)$/i.test(filePath)
  },
  {
    id: 'local-build-artifact',
    reason: 'Local unredacted build directory or local privacy denylist must never be tracked',
    test: (filePath) =>
      /^(?:\.ztc-local-builds\/|\.ztc-privacy-local-denylist\.txt$)/.test(filePath)
  }
]

// High-confidence secret patterns checked on all non-ignored files (even tests unless allowlisted).
export const SECRET_LINE_RULES = [
  {
    id: 'pem-private-key',
    reason: 'PEM or PGP private key header',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/
  },
  {
    id: 'openai-key',
    reason: 'OpenAI API key',
    regex: /\bsk-(?:proj-|live-|svcacct-)?[A-Za-z0-9_-]{24,}\b/
  },
  {
    id: 'anthropic-key',
    reason: 'Anthropic API key',
    regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/
  },
  {
    id: 'github-token',
    reason: 'GitHub personal access or fine-grained token',
    regex: /\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/
  },
  {
    id: 'google-api-key',
    reason: 'Google API key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/
  },
  {
    id: 'aws-access-key',
    reason: 'AWS access key ID',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/
  },
  {
    id: 'slack-token',
    reason: 'Slack API token or webhook URL',
    regex:
      /\bxox[bapreos]-[0-9A-Za-z-]{12,}\b|https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/
  },
  {
    id: 'package-registry-token',
    reason: 'npm, PyPI, HuggingFace, or Linear API token',
    regex:
      /\b(?:npm_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{40,}|hf_[A-Za-z0-9]{30,}|lin_api_[A-Za-z0-9]{30,})\b/
  },
  {
    id: 'jwt-token',
    reason: 'Hardcoded JWT bearer token',
    regex: /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\b/
  },
  {
    id: 'url-embedded-credentials',
    reason: 'Credentials embedded directly inside a URL',
    regex:
      /\b(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^/\s:@"'`]{2,48}:[^/\s@"'`]{8,96}@(?!localhost\b|127\.0\.0\.1\b)[A-Za-z0-9.-]+/i
  },
  {
    id: 'hardcoded-secret-assignment',
    reason: 'Hardcoded API key, password, or secret literal',
    regex:
      /\b(?:api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|private[_-]?key|db[_-]?password|auth[_-]?secret)\s*[:=]\s*["'`][A-Za-z0-9/+_.-]{20,}["'`]/i
  }
]

// Contextual heuristics skipped on test/fixture files (which frequently construct synthetic paths & LAN IPs).
export const CONTEXTUAL_LINE_RULES = [
  {
    id: 'windows-local-path',
    reason: 'Machine-local Windows or WSL absolute path',
    regex:
      /(?:\b[A-Za-z]:[\\/]{1,2}|\/mnt\/[a-z]\/)(?:Users[\\/]{1,2}(?!(?:<|your|example|alice|bob|user\b|username\b|test\b|dev\b|runneradmin\b))[A-Za-z0-9._-]+[\\/]{1,2}|Desktop[\\/]{1,2})/i
  },
  {
    id: 'unix-local-home-path',
    reason: 'Machine-local Unix home directory path',
    regex:
      /(?:^|[\s"'`(])\/(?:Users|home)\/(?!(?:<|your|example|[Aa]lice|[Bb]ob|user\b|username\b|test\b|dev\b|runner\b|ubuntu\b|vscode\b|node\b|orca\b|claude\b|codex\b|linuxbrew\b|you\b|me\b|foo\b))[A-Za-z0-9._-]+\//
  },
  {
    id: 'private-lan-ip',
    reason: 'Private LAN IPv4 address (use 127.0.0.1 / localhost instead)',
    regex:
      /\b(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/
  }
]

export function loadPrivacyAllowlist(repoRoot) {
  const filePath = resolve(repoRoot, 'config/ztc-privacy-allowlist.json')
  if (!existsSync(filePath)) {
    return { ignorePaths: new Set(), ignorePathPrefixes: [], skipHeuristicRegexes: [] }
  }
  const raw = JSON.parse(readFileSync(filePath, 'utf8'))
  return {
    ignorePaths: new Set(raw.ignorePaths ?? []),
    ignorePathPrefixes: raw.ignorePathPrefixes ?? [],
    skipHeuristicRegexes: (raw.skipHeuristicFilePatterns ?? []).map((p) => new RegExp(p, 'i'))
  }
}

export function loadLocalDenylist(repoRoot) {
  const filePath = resolve(repoRoot, '.ztc-privacy-local-denylist.txt')
  if (!existsSync(filePath)) {
    return []
  }
  return readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 3 && !line.startsWith('#'))
}

/** Exact file allowlist (used only for verified upstream fixture/rule files). */
export function isIgnoredPath(filePath, allowlist) {
  const normalized = filePath.replaceAll('\\', '/')
  return allowlist.ignorePaths.has(normalized)
}

/** Heuristic-only skip (docs, locales, tests): STILL runs SECRET_LINE_RULES, FORBIDDEN_TRACKED_FILE_RULES & localDenylist. */
export function isHeuristicSkippedPath(filePath, allowlist) {
  const normalized = filePath.replaceAll('\\', '/')
  if (allowlist.ignorePathPrefixes.some((prefix) => normalized.startsWith(prefix))) {
    return true
  }
  return allowlist.skipHeuristicRegexes.some((re) => re.test(normalized))
}

export function isForbiddenTrackedPath(filePath) {
  const normalized = filePath.replaceAll('\\', '/')
  for (const rule of FORBIDDEN_TRACKED_FILE_RULES) {
    if (rule.test(normalized)) {
      return { id: rule.id, reason: rule.reason }
    }
  }
  return null
}

function maskSecretMatch(text) {
  const trimmed = text.trim()
  if (trimmed.length <= 10) {
    return `${trimmed.slice(0, 3)}***`
  }
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-3)}`
}

export function scanLineForLeaks(line, { filePath, lineNumber, skipHeuristics, localDenylist }) {
  const findings = []
  // User-local denylist can never be suppressed by an inline comment.
  if (localDenylist.length > 0) {
    const lower = line.toLowerCase()
    for (const term of localDenylist) {
      if (lower.includes(term.toLowerCase())) {
        findings.push({
          filePath,
          lineNumber,
          ruleId: 'local-denylist',
          reason: 'Matched user-local privacy denylist entry',
          preview: maskSecretMatch(term)
        })
      }
    }
  }

  if (line.includes('ztc-privacy-allow')) {
    return findings
  }

  const rules = skipHeuristics
    ? SECRET_LINE_RULES
    : [...SECRET_LINE_RULES, ...CONTEXTUAL_LINE_RULES]

  for (const rule of rules) {
    const match = rule.regex.exec(line)
    if (!match) {
      continue
    }
    if (
      (rule.id === 'hardcoded-secret-assignment' ||
        rule.id === 'url-embedded-credentials' ||
        rule.id === 'openai-key' ||
        rule.id === 'jwt-token') &&
      PLACEHOLDER_RE.test(match[0])
    ) {
      continue
    }
    findings.push({
      filePath,
      lineNumber,
      ruleId: rule.id,
      reason: rule.reason,
      preview: maskSecretMatch(match[0])
    })
  }

  return findings
}
