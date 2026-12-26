// Zero-dependency parsers for Pelago Windows release feed metadata (latest.yml & SHA256SUMS.txt).
const SHA256_LINE_RE = /^([a-f0-9]{64})\s+\*?(.+)$/i

export function expectedAssetNames(version) {
  const setupExe = `Pelago-${version}-windows-setup.exe`
  const blockmap = `${setupExe}.blockmap`
  return {
    setupExe,
    blockmap,
    latestYml: 'latest.yml',
    sha256Sums: 'SHA256SUMS.txt',
    hashedFiles: [setupExe, blockmap, 'latest.yml'],
    allAssets: [setupExe, blockmap, 'latest.yml', 'SHA256SUMS.txt']
  }
}

function isValidBase64Sha512(value) {
  if (typeof value !== 'string') {
    return false
  }
  const trimmed = value.trim()
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) || trimmed.length % 4 !== 0) {
    return false
  }
  return Buffer.from(trimmed, 'base64').byteLength === 64
}

function parseSingleQuotedScalar(trimmed) {
  let out = ''
  for (let i = 1; i < trimmed.length; i += 1) {
    if (trimmed[i] === "'") {
      if (trimmed[i + 1] === "'") {
        out += "'"
        i += 1
        continue
      }
      const trailing = trimmed.slice(i + 1)
      if (trailing.length === 0 || /^\s+#.*$/.test(trailing)) {
        return out
      }
      throw new Error(`unexpected trailing content after single-quoted YAML scalar: ${trimmed}`)
    }
    out += trimmed[i]
  }
  throw new Error(`unterminated single-quoted YAML scalar: ${trimmed}`)
}

function parseDoubleQuotedScalar(trimmed) {
  let escaped = false
  for (let i = 1; i < trimmed.length; i += 1) {
    const ch = trimmed[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (ch === '"') {
      const trailing = trimmed.slice(i + 1)
      if (trailing.length === 0 || /^\s+#.*$/.test(trailing)) {
        return JSON.parse(trimmed.slice(0, i + 1))
      }
      throw new Error(`unexpected trailing content after double-quoted YAML scalar: ${trimmed}`)
    }
  }
  throw new Error(`unterminated double-quoted YAML scalar: ${trimmed}`)
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return ''
  }
  if (trimmed.startsWith("'")) {
    return parseSingleQuotedScalar(trimmed)
  }
  if (trimmed.startsWith('"')) {
    return parseDoubleQuotedScalar(trimmed)
  }
  return trimmed.replace(/\s+#.*$/, '').trim()
}

function parseYamlScalarValue(raw) {
  const value = unquoteYamlScalar(raw)
  return /^\d+$/.test(value) ? Number.parseInt(value, 10) : value
}

function splitYamlKeyValue(content) {
  const match = /^([A-Za-z0-9_-]+)\s*:(?:\s+(.*)|\s*)$/.exec(content)
  return match ? { key: match[1], rawValue: match[2] ?? '' } : null
}

/**
 * Structural YAML parser for electron-builder `latest*.yml` feeds.
 * Tracks indentation so block scalars (such as `releaseNotes: |` containing
 * `- url:` markdown bullets) or nested sections like `vendor:` are never
 * misparsed as `files:` artifacts.
 */
function parseLatestYamlDocument(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const doc = { files: [] }
  let seenAnyKey = false
  let activeSection = null
  let blockScalarIndent = null
  let filesItemIndent = null
  let currentFileEntry = null

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx]
    if (rawLine.includes('\t')) {
      throw new Error(`tab indentation is not allowed in YAML (line ${idx + 1})`)
    }
    const trimmed = rawLine.trim()
    if (trimmed.length === 0) {
      continue
    }
    const indent = rawLine.length - rawLine.trimStart().length

    if (blockScalarIndent !== null) {
      if (indent > blockScalarIndent) {
        continue
      }
      blockScalarIndent = null
    }

    if (trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') {
      continue
    }

    if (indent === 0) {
      activeSection = null
      filesItemIndent = null
      currentFileEntry = null
      if (trimmed.startsWith('-')) {
        throw new Error(`latest.yml root must be a YAML mapping (line ${idx + 1})`)
      }
      const kv = splitYamlKeyValue(trimmed)
      if (!kv) {
        throw new Error(`invalid YAML mapping entry at line ${idx + 1}: ${trimmed}`)
      }
      seenAnyKey = true
      const rawVal = kv.rawValue.trim()
      if (/^[|>][+-]?\d*(?:\s+#.*)?$/.test(rawVal)) {
        blockScalarIndent = indent
        continue
      }
      if (kv.key === 'files') {
        activeSection = 'files'
        if (rawVal === '[]') {
          doc.files = []
          activeSection = null
        } else if (rawVal.length > 0) {
          throw new Error(`unexpected inline value for files at line ${idx + 1}: ${rawVal}`)
        }
        continue
      }
      if (rawVal.length === 0) {
        activeSection = kv.key
        continue
      }
      doc[kv.key] = unquoteYamlScalar(rawVal)
      continue
    }

    if (activeSection !== 'files') {
      continue
    }

    if (trimmed.startsWith('-')) {
      if (filesItemIndent === null) {
        filesItemIndent = indent
      }
      if (indent !== filesItemIndent) {
        continue
      }
      const afterDash = trimmed.slice(1).trim()
      currentFileEntry = {}
      doc.files.push(currentFileEntry)
      if (afterDash.length > 0) {
        const kv = splitYamlKeyValue(afterDash)
        if (!kv) {
          throw new Error(`invalid files[] item at line ${idx + 1}: ${trimmed}`)
        }
        currentFileEntry[kv.key] = parseYamlScalarValue(kv.rawValue)
      }
      continue
    }

    if (currentFileEntry && filesItemIndent !== null && indent > filesItemIndent) {
      const kv = splitYamlKeyValue(trimmed)
      if (!kv) {
        throw new Error(`invalid files[] property at line ${idx + 1}: ${trimmed}`)
      }
      if (/^[|>][+-]?\d*(?:\s+#.*)?$/.test(kv.rawValue.trim())) {
        blockScalarIndent = indent
        continue
      }
      currentFileEntry[kv.key] = parseYamlScalarValue(kv.rawValue)
    }
  }

  if (!seenAnyKey) {
    throw new Error('latest.yml is empty or has no top-level YAML keys')
  }
  return doc
}

export function parseLatestYml(text, expectedVersion) {
  const errors = []
  let raw
  try {
    raw = parseLatestYamlDocument(text)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      version: null,
      path: null,
      size: null,
      sha512: null,
      errors: [`latest.yml is not valid YAML: ${message}`]
    }
  }

  const { setupExe } = expectedAssetNames(expectedVersion)
  const version = typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : null
  const feedPath = typeof raw.path === 'string' && raw.path.trim() ? raw.path.trim() : null
  const sha512 = typeof raw.sha512 === 'string' && raw.sha512.trim() ? raw.sha512.trim() : null

  if (!version) {
    errors.push('latest.yml is missing required field: version')
  } else if (version !== expectedVersion) {
    errors.push(`latest.yml version mismatch: expected ${expectedVersion}, got ${version}`)
  }

  if (!feedPath) {
    errors.push('latest.yml is missing required field: path')
  } else if (feedPath !== setupExe) {
    errors.push(`latest.yml path mismatch: expected ${setupExe}, got ${feedPath}`)
  }

  if (!sha512) {
    errors.push('latest.yml is missing required field: sha512')
  } else if (!isValidBase64Sha512(sha512)) {
    errors.push('latest.yml sha512 is not a valid base64-encoded 512-bit digest')
  }

  const files = Array.isArray(raw.files) ? raw.files : []
  const matchedFile = files.find(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      typeof entry.url === 'string' &&
      entry.url.trim() === setupExe
  )

  let size = null
  if (!matchedFile) {
    errors.push(`latest.yml files[] does not contain expected entry for ${setupExe}`)
  } else {
    const rawSize = matchedFile.size
    if (typeof rawSize !== 'number' || !Number.isSafeInteger(rawSize) || rawSize <= 0) {
      errors.push(`latest.yml files[] entry for ${setupExe} has invalid size: ${String(rawSize)}`)
    } else {
      size = rawSize
    }
    const fileSha512 =
      typeof matchedFile.sha512 === 'string' && matchedFile.sha512.trim()
        ? matchedFile.sha512.trim()
        : null
    if (!fileSha512) {
      errors.push(`latest.yml files[] entry for ${setupExe} is missing sha512`)
    } else if (sha512 && fileSha512 !== sha512) {
      errors.push(`latest.yml files[] sha512 for ${setupExe} disagrees with top-level sha512`)
    }
  }

  return { ok: errors.length === 0, version, path: feedPath, size, sha512, errors }
}

export function parseSha256Sums(text, expectedVersion) {
  const errors = []
  const entries = new Map()
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  if (lines.length === 0) {
    return { ok: false, entries, errors: ['SHA256SUMS.txt is empty'] }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const match = SHA256_LINE_RE.exec(lines[i])
    if (!match) {
      errors.push(`SHA256SUMS.txt line ${i + 1} has invalid format: ${lines[i]}`)
      continue
    }
    const digest = match[1].toLowerCase()
    const filename = match[2].trim()
    const existing = entries.get(filename)
    if (existing && existing !== digest) {
      errors.push(`SHA256SUMS.txt has conflicting digests for ${filename}`)
      continue
    }
    entries.set(filename, digest)
  }

  const { hashedFiles } = expectedAssetNames(expectedVersion)
  for (const requiredFile of hashedFiles) {
    if (!entries.has(requiredFile)) {
      errors.push(`SHA256SUMS.txt is missing required entry: ${requiredFile}`)
    }
  }

  return { ok: errors.length === 0, entries, errors }
}
