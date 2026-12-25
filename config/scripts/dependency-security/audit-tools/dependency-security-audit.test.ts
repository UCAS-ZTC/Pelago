// Expiry hygiene, lockfile patch integrity, and strict enforcement tests for dependency security waivers.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  evaluateSecurityAudit,
  resolvePresentAuditWorkspaces,
  securityExceptions,
  validateSecurityExceptionsHygiene
} from './dependency-security-audit.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const EXCEPTIONS_PATH = join(REPO_ROOT, 'config/dependency-security-exceptions.json')

function loadRepoExceptions() {
  return securityExceptions.parse(JSON.parse(readFileSync(EXCEPTIONS_PATH, 'utf8')))
}

function makeSampleAudit(packageName: string, version: string, advisory: string, severity = 'high') {
  return {
    advisories: {
      '1001': {
        module_name: packageName,
        github_advisory_id: advisory,
        severity,
        url: `https://github.com/advisories/${advisory}`,
        findings: [{ version, paths: [`.>${packageName}`] }]
      }
    },
    metadata: {
      vulnerabilities: {
        info: 0,
        low: 0,
        moderate: 0,
        high: severity === 'high' ? 1 : 0,
        critical: severity === 'critical' ? 1 : 0
      }
    }
  }
}

describe('dependency security exceptions hygiene', () => {
  it('has zero expired waivers, zero orphaned workspaces, and 100% locked verified patches', () => {
    const exceptions = loadRepoExceptions()
    const issues = validateSecurityExceptionsHygiene(exceptions, {
      root: REPO_ROOT,
      maxExpiryDays: 90
    })
    expect(issues).toEqual([])
    expect(exceptions.some((entry) => entry.workspace === 'docs/site')).toBe(false)
  })

  it('skips optional absent docs/site workspace while retaining all present audit workspaces', () => {
    const { present, skipped } = resolvePresentAuditWorkspaces(REPO_ROOT)
    expect(present).toEqual(['.', 'mobile', 'cloud', 'config/audit-tools'])
    expect(skipped).toEqual(['docs/site'])
  })

  it('flags expired waivers and unbounded far-future expiries', () => {
    const [first] = loadRepoExceptions()
    expect(first).toBeDefined()
    const expired = [{ ...first!, expires: '2026-12-20' }]
    const expiredIssues = validateSecurityExceptionsHygiene(expired, {
      root: REPO_ROOT,
      today: '2026-12-25'
    })
    expect(expiredIssues.some((msg) => msg.includes('Expired waiver'))).toBe(true)

    const farFuture = [{ ...first!, expires: '2030-01-01' }]
    const farFutureIssues = validateSecurityExceptionsHygiene(farFuture, {
      root: REPO_ROOT,
      today: '2026-12-25',
      maxExpiryDays: 90
    })
    expect(farFutureIssues.some((msg) => msg.includes('Unbounded waiver expiry'))).toBe(true)
  })

  it('keeps high-severity advisories blocking when an exception is expired, and verifies patches when active', () => {
    const exceptions = loadRepoExceptions()
    const rootPicomatch = exceptions.find(
      (entry) => entry.workspace === '.' && entry.package === 'picomatch'
    )
    expect(rootPicomatch).toBeDefined()
    const audit = makeSampleAudit(
      rootPicomatch!.package,
      rootPicomatch!.version,
      rootPicomatch!.advisory
    )

    // Expired exception MUST remain blocking (never silently exempt).
    const blocked = evaluateSecurityAudit(audit, '.', [{ ...rootPicomatch!, expires: '2026-12-20' }], {
      root: REPO_ROOT,
      today: '2026-12-25'
    })
    expect(blocked).toHaveLength(1)
    expect(blocked[0]?.blocking).toBe(true)
    expect(blocked[0]?.exception).toBeUndefined()

    // Active exception with verified locked patch marks finding non-blocking.
    const patched = evaluateSecurityAudit(audit, '.', [rootPicomatch!], {
      root: REPO_ROOT,
      today: '2026-12-25'
    })
    expect(patched).toHaveLength(1)
    expect(patched[0]?.blocking).toBe(false)
    expect(patched[0]?.exception?.advisory).toBe(rootPicomatch!.advisory)

    // Tampered patch sha256 MUST fail hard.
    const tampered = {
      ...rootPicomatch!,
      patch: { ...rootPicomatch!.patch, sha256: '0'.repeat(64) }
    }
    expect(() =>
      evaluateSecurityAudit(audit, '.', [tampered], {
        root: REPO_ROOT,
        today: '2026-12-25'
      })
    ).toThrow(/Reviewed patch is not locked/)
  })
})
