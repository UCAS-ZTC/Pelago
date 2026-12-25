import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse, parseAllDocuments } from 'yaml'
import { z } from 'zod'

export const AUDIT_WORKSPACES = ['.', 'mobile', 'cloud', 'docs/site', 'config/audit-tools']
export const OPTIONAL_AUDIT_WORKSPACES = new Set(['docs/site'])
const MS_PER_DAY = 24 * 60 * 60 * 1000
const text = z.string().trim().min(1)
const severities = ['info', 'low', 'moderate', 'high', 'critical']
export const securityExceptions = z.array(
  z.strictObject({
    workspace: z.enum(AUDIT_WORKSPACES),
    package: text,
    version: text,
    advisory: z.string().regex(/^GHSA-[-a-z0-9]+$/),
    owner: text,
    reason: text,
    expires: z.iso.date(),
    patch: z.strictObject({ path: text, sha256: z.string().regex(/^[a-f0-9]{64}$/) })
  })
)
const auditSchema = z.object({
  advisories: z.record(
    text,
    z.object({
      module_name: text,
      github_advisory_id: text,
      severity: z.enum(severities),
      url: z.url(),
      findings: z.array(z.object({ version: text, paths: z.array(text).min(1) })).min(1)
    })
  ),
  metadata: z.object({
    vulnerabilities: z.object(
      Object.fromEntries(severities.map((level) => [level, z.int().min(0)]))
    )
  })
})

function patchDigestMatches(patchBytes, expectedSha256) {
  const rawSha = createHash('sha256').update(patchBytes).digest('hex')
  if (rawSha === expectedSha256) {
    return true
  }
  // pnpm hashes unified patch diffs with LF normalization; Windows checkouts without -text may expand LF -> CRLF.
  if (process.platform === 'win32' && patchBytes.includes(0x0d)) {
    const lfBytes = Buffer.from(patchBytes.toString('utf8').replaceAll('\r\n', '\n'), 'utf8')
    return createHash('sha256').update(lfBytes).digest('hex') === expectedSha256
  }
  return false
}

export function resolvePresentAuditWorkspaces(root, workspaces = AUDIT_WORKSPACES) {
  const present = []
  const skipped = []
  for (const workspace of workspaces) {
    const dir = join(root, workspace)
    if (existsSync(join(dir, 'pnpm-lock.yaml'))) {
      present.push(workspace)
    } else if (OPTIONAL_AUDIT_WORKSPACES.has(workspace)) {
      skipped.push(workspace)
    } else {
      throw new Error(`Required dependency audit workspace is missing: ${workspace}`)
    }
  }
  return { present, skipped }
}

export function verifyPatch(root, exception) {
  const cwd = join(root, exception.workspace)
  const specifier = `${exception.package}@${exception.version}`
  const policy = parse(readFileSync(join(cwd, 'pnpm-workspace.yaml'), 'utf8'))
  const documents = parseAllDocuments(readFileSync(join(cwd, 'pnpm-lock.yaml'), 'utf8'))
  for (const document of documents) {
    if (document.errors.length) {
      throw document.errors[0]
    }
  }
  const mergedLock = Object.assign(
    {},
    ...documents.map((document) => document.toJS()).filter(Boolean)
  )
  const snapshots = Object.keys(mergedLock?.snapshots ?? {}).filter(
    (key) => key === specifier || key.startsWith(`${specifier}(`)
  )
  const patchPath = join(cwd, exception.patch.path)
  if (
    policy.patchedDependencies?.[specifier] !== exception.patch.path ||
    mergedLock?.patchedDependencies?.[specifier] !== exception.patch.sha256 ||
    snapshots.length === 0 ||
    snapshots.some((key) => !key.includes(`(patch_hash=${exception.patch.sha256})`)) ||
    !existsSync(patchPath) ||
    !patchDigestMatches(readFileSync(patchPath), exception.patch.sha256)
  ) {
    throw new Error(`Reviewed patch is not locked: ${exception.workspace} ${specifier}`)
  }
}

export function validateSecurityExceptionsHygiene(
  exceptions,
  { root, today = new Date().toISOString().slice(0, 10), maxExpiryDays = 90 } = {}
) {
  const parsed = securityExceptions.parse(exceptions)
  const issues = []
  const todayMs = Date.parse(`${today}T00:00:00Z`)
  for (const entry of parsed) {
    const label = `${entry.workspace} ${entry.package}@${entry.version} (${entry.advisory})`
    if (root && !existsSync(join(root, entry.workspace, 'pnpm-lock.yaml'))) {
      issues.push(`Orphaned waiver targets absent workspace: ${label}`)
      continue
    }
    if (entry.expires <= today) {
      issues.push(`Expired waiver (${entry.expires} <= ${today}): ${label}`)
    } else if (Number.isFinite(todayMs)) {
      const expiresMs = Date.parse(`${entry.expires}T00:00:00Z`)
      const daysAhead = Math.round((expiresMs - todayMs) / MS_PER_DAY)
      if (daysAhead > maxExpiryDays) {
        issues.push(`Unbounded waiver expiry (${daysAhead}d > ${maxExpiryDays}d): ${label}`)
      }
    }
    if (root) {
      try {
        verifyPatch(root, entry)
      } catch (error) {
        issues.push(error instanceof Error ? error.message : String(error))
      }
    }
  }
  return issues
}

export function evaluateSecurityAudit(
  value,
  workspace,
  exceptions,
  { root, today = new Date().toISOString().slice(0, 10) } = {}
) {
  const audit = auditSchema.parse(value)
  const count = Object.values(audit.metadata.vulnerabilities).reduce((sum, n) => sum + n, 0)
  const reportedCount = Object.keys(audit.advisories).length
  const findings = []
  if (count !== reportedCount) {
    const policy = root
      ? parse(readFileSync(join(root, workspace, 'pnpm-workspace.yaml'), 'utf8'))
      : null
    const ignoreGhsas = new Set(policy?.auditConfig?.ignoreGhsas ?? [])
    const ignoredExceptions = exceptions.filter(
      (entry) =>
        entry.workspace === workspace &&
        entry.expires > today &&
        ignoreGhsas.has(entry.advisory) &&
        !Object.values(audit.advisories).some(
          (advisory) => advisory.github_advisory_id === entry.advisory
        )
    )
    const ignoredAdvisoryCount = new Set(ignoredExceptions.map((entry) => entry.advisory)).size
    if (count !== reportedCount + ignoredAdvisoryCount) {
      throw new Error('Incomplete vulnerability report')
    }
    for (const exception of ignoredExceptions) {
      verifyPatch(root, exception)
      findings.push({
        package: exception.package,
        version: exception.version,
        advisory: exception.advisory,
        severity: 'high',
        url: `https://github.com/advisories/${exception.advisory}`,
        blocking: false,
        exception
      })
    }
  }
  for (const advisory of Object.values(audit.advisories)) {
    for (const finding of advisory.findings) {
      const item = {
        package: advisory.module_name,
        version: finding.version,
        advisory: advisory.github_advisory_id,
        severity: advisory.severity,
        url: advisory.url,
        blocking: ['high', 'critical'].includes(advisory.severity)
      }
      const exception = exceptions.find(
        (entry) =>
          entry.workspace === workspace &&
          entry.package === item.package &&
          entry.version === item.version &&
          entry.advisory === item.advisory
      )
      if (item.blocking && exception && exception.expires > today) {
        verifyPatch(root, exception)
        item.exception = exception
        item.blocking = false
      }
      findings.push(item)
    }
  }
  return findings
}
