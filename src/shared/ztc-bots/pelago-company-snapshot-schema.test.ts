import { describe, expect, it } from 'vitest'
import { parseBotMemoryFacts } from '../bot-memory-lines'
import {
  PELAGO_SNAPSHOT_MAX_BYTES,
  PELAGO_SNAPSHOT_SCHEMA_VERSION,
  computePelagoSnapshotDiff,
  parsePelagoCompanySnapshot,
  redactPelagoCompanySnapshot,
  scanPelagoSnapshotSecrets,
  serializePelagoCompanySnapshot,
  type PelagoCompanySnapshot
} from './pelago-company-snapshot-schema'
import {
  ZTC_SHARED_MEMORY_SEED,
  ZTC_SHARED_SOUL_SEED,
  buildLocalizedSharedMemorySeed,
  buildLocalizedSharedSoulSeed,
  isDefaultZtcSharedMemory,
  isDefaultZtcSharedSoul,
  normalizeSharedSeedLocale
} from './ztc-shared-bot-contract'

function validSnapshot(overrides: Partial<PelagoCompanySnapshot> = {}): PelagoCompanySnapshot {
  return {
    schemaVersion: PELAGO_SNAPSHOT_SCHEMA_VERSION,
    exportedAt: 1_700_000_000_000,
    governancePolicy: 'balanced',
    defaultDelegationTimeoutMinutes: 30,
    chiefGroupTriage: true,
    departments: [
      {
        deptId: 'eng',
        name: 'Engineering',
        kind: 'division',
        parentDeptId: null,
        accentToken: 'primary',
        sortOrder: 10,
        charter: 'Build reliably.'
      },
      {
        deptId: 'fe',
        name: 'Frontend',
        kind: 'squad',
        parentDeptId: 'eng',
        accentToken: 'chart-1',
        sortOrder: 20
      }
    ],
    sharedSoul: '# Team Rules\nKeep diffs small.\n',
    ...overrides
  }
}

describe('pelago-company-snapshot-schema', () => {
  it('round-trips a valid snapshot cleanly with zero secret findings', () => {
    const snap = validSnapshot()
    const json = serializePelagoCompanySnapshot(snap)
    const parsed = parsePelagoCompanySnapshot(json)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.snapshot).toEqual(snap)
      expect(parsed.secretFindings).toEqual([])
    }
  })

  it('fails closed on unsupported versions, unknown keys, prototype pollution, cycles, depth > 5, and oversize payloads', () => {
    expect(parsePelagoCompanySnapshot('{"schemaVersion":3,"exportedAt":1}').ok).toBe(false)
    // Backwards-compatible v1 snapshots remain valid alongside v2.
    expect(parsePelagoCompanySnapshot('{"schemaVersion":1,"exportedAt":1}').ok).toBe(true)
    expect(
      parsePelagoCompanySnapshot(
        '{"schemaVersion":2,"exportedAt":1,"sharedTopics":[{"name":"arch.md","content":"# Arch"}],"bots":[{"name":"Chief","agent":"pelago-direct","role":"chief"}]}'
      ).ok
    ).toBe(true)
    expect(
      parsePelagoCompanySnapshot('{"schemaVersion":1,"exportedAt":1,"unexpectedField":true}').ok
    ).toBe(false)
    expect(
      parsePelagoCompanySnapshot('{"schemaVersion":1,"exportedAt":1,"__proto__":{"polluted":true}}')
        .ok
    ).toBe(false)

    // Cycle
    const cyclic = validSnapshot({
      departments: [
        {
          deptId: 'a',
          name: 'A',
          kind: 'division',
          parentDeptId: 'b',
          accentToken: 'primary',
          sortOrder: 10
        },
        {
          deptId: 'b',
          name: 'B',
          kind: 'division',
          parentDeptId: 'a',
          accentToken: 'primary',
          sortOrder: 20
        }
      ]
    })
    expect(parsePelagoCompanySnapshot(JSON.stringify(cyclic)).ok).toBe(false)

    // Depth 6 (> max 5)
    const tooDeep = validSnapshot({
      departments: Array.from({ length: 6 }, (_, i) => ({
        deptId: `d${i}`,
        name: `Dept ${i}`,
        kind: 'squad' as const,
        parentDeptId: i === 0 ? null : `d${i - 1}`,
        accentToken: 'chart-1' as const,
        sortOrder: (i + 1) * 10
      }))
    })
    expect(parsePelagoCompanySnapshot(JSON.stringify(tooDeep)).ok).toBe(false)

    // Oversize
    expect(parsePelagoCompanySnapshot(' '.repeat(PELAGO_SNAPSHOT_MAX_BYTES + 1)).ok).toBe(false)

    // Nesting past depth 24 fails closed (prevents deep __proto__ / secret scan bypass)
    let deep: unknown = 'leaf'
    for (let i = 0; i < 30; i += 1) {
      deep = { next: deep }
    }
    const deepPayload = validSnapshot({
      eventRules: [
        {
          id: 'r-deep',
          name: 'Deep',
          eventTypes: ['worker.done'],
          routes: [
            {
              id: 'rt1',
              name: 'emit',
              action: { kind: 'emit_event', eventType: 'bot.x', payloadTemplate: { deep } }
            }
          ]
        }
      ]
    })
    expect(parsePelagoCompanySnapshot(JSON.stringify(deepPayload)).ok).toBe(false)

    // Department RPC parity: name > 48 and negative sortOrder fail closed at parse time
    expect(
      parsePelagoCompanySnapshot(
        JSON.stringify(
          validSnapshot({
            departments: [
              {
                deptId: 'eng',
                name: 'x'.repeat(49),
                kind: 'division',
                parentDeptId: null,
                accentToken: 'primary',
                sortOrder: 0
              }
            ]
          })
        )
      ).ok
    ).toBe(false)
    expect(
      parsePelagoCompanySnapshot(
        JSON.stringify(
          validSnapshot({
            departments: [
              {
                deptId: 'eng',
                name: 'Eng',
                kind: 'division',
                parentDeptId: null,
                accentToken: 'primary',
                sortOrder: -1
              }
            ]
          })
        )
      ).ok
    ).toBe(false)
  })

  it('detects and redacts API keys, PEM headers, bearer tokens, credentialed URLs, and home paths', () => {
    const leaky = validSnapshot({
      sharedSoul: [
        'key=sk-proj-abc1234567890XYZ987654', // ztc-privacy-allow
        'gh=ghp_1234567890abcdefghij123456',
        'auth=Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
        'url=https://alice:supersecret@example.com/hook',
        'win=C:\\Users\\Alice\\secret-repo',
        'mac=/Users/alice/private',
        'winfwd=C:/Users/Alice/work',
        'wsl=/mnt/c/Users/Alice/repo',
        'slack=https://hooks.slack.com/services/T000/B000/secret123456', // ztc-privacy-allow
        'stripe=sk_live_abcdefghijklmnopqrstuv',
        'header=x-api-key: supersecretvalue123',
        'query=https://example.com/cb?token=abcdef123456',
        '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----' // ztc-privacy-allow
      ].join('\n'),
      // Short length-capped fields stay valid after redaction (no ZodError overflow).
      departments: [
        {
          deptId: 'sk-proj-abc1234567890xyz',
          name: 'ftp://a:b@host',
          kind: 'division',
          kindLabel: 'ftp://a:b@short',
          parentDeptId: null,
          accentToken: 'primary',
          sortOrder: 0
        }
      ]
    })

    const findings = scanPelagoSnapshotSecrets(leaky)
    expect(new Set(findings.map((f) => f.kind))).toEqual(
      new Set([
        'api_key',
        'bearer_token',
        'webhook_url',
        'credentialed_url',
        'home_path',
        'private_key'
      ])
    )
    expect(findings.every((f) => !f.maskedPreview.includes('supersecret'))).toBe(true)

    const redacted = redactPelagoCompanySnapshot(leaky)
    expect(scanPelagoSnapshotSecrets(redacted)).toEqual([])
    expect(redacted.sharedSoul).toContain('[REDACTED_SECRET]')
    expect(redacted.sharedSoul).toContain('https://[REDACTED_WEBHOOK]')
    expect(redacted.sharedSoul).toContain('https://[REDACTED]@example.com/hook')
    expect(redacted.sharedSoul).toContain('<HOME>')
    expect(redacted.sharedSoul).toContain('[REDACTED_PRIVATE_KEY]')
    expect(redacted.departments?.[0]?.deptId).toBe('sk-proj-abc1234567890xyz')
  })

  it('computes accurate merge vs replace dry-run diffs and gates run_command rules by default', () => {
    const snap = validSnapshot({
      eventRules: [
        {
          id: 'r-shell',
          name: 'Shell hook',
          eventTypes: ['worker.done'],
          routes: [{ id: 'rt1', name: 'run', action: { kind: 'run_command', command: 'echo hi' } }]
        },
        {
          id: 'r-wake',
          name: 'Notify',
          eventTypes: ['worker.failed'],
          routes: [
            { id: 'rt2', name: 'emit', action: { kind: 'emit_event', eventType: 'bot.custom' } }
          ]
        }
      ]
    })

    const live = {
      departmentIds: new Set(['eng']),
      departmentNamesLower: new Set(['engineering']),
      ruleIds: new Set<string>(),
      ruleNamesLower: new Set<string>(),
      hasCustomSoul: true,
      hasMemoryFacts: false,
      hasCompanyPolicy: false
    }

    expect(computePelagoSnapshotDiff(snap, live, 'merge', false)).toMatchObject({
      departmentsToAdd: 1,
      departmentsToUpdate: 0,
      departmentsToSkip: 1,
      rulesToAdd: 1,
      rulesToSkip: 1,
      shellCommandRuleCount: 1,
      willUpdateSoul: false,
      willUpdateGovernance: false,
      willUpdateDefaults: false
    })

    expect(computePelagoSnapshotDiff(snap, live, 'replace', true)).toMatchObject({
      departmentsToAdd: 1,
      departmentsToUpdate: 1,
      departmentsToSkip: 0,
      rulesToAdd: 2,
      rulesToSkip: 0,
      willUpdateSoul: true,
      willUpdateGovernance: true
    })
  })

  it('builds localized shared SOUL/MEMORY seeds whose intro lines are never parsed as memory facts', () => {
    expect(buildLocalizedSharedSoulSeed('en')).toBe(ZTC_SHARED_SOUL_SEED)
    expect(buildLocalizedSharedMemorySeed(undefined)).toBe(ZTC_SHARED_MEMORY_SEED)
    expect(buildLocalizedSharedSoulSeed('zh-CN')).toContain('团队共享指令')
    expect(buildLocalizedSharedMemorySeed('zh')).toContain('团队共享记忆')
    expect(buildLocalizedSharedSoulSeed('zh-TW')).toContain('團隊共享指令')
    expect(buildLocalizedSharedMemorySeed('zh-Hant')).toContain('團隊共享記憶')
    expect(normalizeSharedSeedLocale('zh-Hant-x-orcapk-0123456789abcdef0123456789abcdef')).toBe(
      'zh-Hant'
    )
    for (const loc of ['en', 'zh', 'zh-Hant'] as const) {
      expect(isDefaultZtcSharedSoul(buildLocalizedSharedSoulSeed(loc))).toBe(true)
      expect(isDefaultZtcSharedMemory(buildLocalizedSharedMemorySeed(loc))).toBe(true)
      expect(parseBotMemoryFacts(buildLocalizedSharedMemorySeed(loc))).toEqual([])
    }
  })

  it('enforces Snapshot v2 topic/bot case-insensitive uniqueness, Windows reserved names, size caps, write_file gating & chief/soul diff flags', () => {
    // Reject case-insensitive duplicate topics & Windows reserved names
    expect(
      parsePelagoCompanySnapshot(
        JSON.stringify(
          validSnapshot({
            sharedTopics: [
              { name: 'Arch.md', content: '# A' },
              { name: 'arch.md', content: '# B' }
            ]
          })
        )
      ).ok
    ).toBe(false)
    expect(
      parsePelagoCompanySnapshot(
        JSON.stringify(validSnapshot({ sharedTopics: [{ name: 'con.md', content: '# Reserved' }] }))
      ).ok
    ).toBe(false)
    // Reject case-insensitive duplicate bots & title > 48
    expect(
      parsePelagoCompanySnapshot(
        JSON.stringify(
          validSnapshot({
            bots: [
              { name: 'Chief', agent: 'pelago-direct', role: 'chief' },
              { name: 'chief', agent: 'pelago-direct', role: 'member' }
            ]
          })
        )
      ).ok
    ).toBe(false)
    expect(
      parsePelagoCompanySnapshot(
        JSON.stringify(
          validSnapshot({
            bots: [{ name: 'Eng', agent: 'pelago-direct', role: 'member', title: 'T'.repeat(49) }]
          })
        )
      ).ok
    ).toBe(false)
    // Accept 150k-char topic (<= 200k parity) & redact secrets inside v2 bots/topics without breaking schema
    const v2Snap = validSnapshot({
      sharedTopics: [
        {
          name: 'handbook.md',
          content: `${'x'.repeat(150_000)}\nkey=sk-proj-abc1234567890XYZ987654` // ztc-privacy-allow
        }
      ],
      bots: [
        {
          name: 'Chief',
          agent: 'pelago-direct',
          role: 'chief',
          title: 'CEO',
          soul: 'path=C:\\Users\\Alice\\repo'
        }
      ],
      pipelines: [
        {
          pipelineId: 'pipe-writer',
          name: 'Writer SOP',
          rootNode: {
            id: 'root',
            kind: 'sequence',
            steps: [
              {
                id: 'r1',
                kind: 'agent_step',
                title: 'Write',
                botTarget: 'Chief',
                promptTemplate: 'go',
                sinks: [
                  {
                    kind: 'write_file',
                    pathTemplate: 'out/report.md',
                    contentTemplate: '{{output.text}}',
                    mode: 'overwrite'
                  }
                ]
              }
            ]
          }
        }
      ]
    })
    const parsedV2 = parsePelagoCompanySnapshot(JSON.stringify(v2Snap))
    expect(parsedV2.ok).toBe(true)
    const redactedV2 = redactPelagoCompanySnapshot(v2Snap)
    expect(scanPelagoSnapshotSecrets(redactedV2)).toEqual([])
    expect(redactedV2.sharedTopics?.[0]?.content).toContain('[REDACTED_SECRET]')
    expect(redactedV2.bots?.[0]?.soul).toContain('<HOME>')

    const diffV2 = computePelagoSnapshotDiff(
      v2Snap,
      {
        departmentIds: new Set(),
        departmentNamesLower: new Set(),
        ruleIds: new Set(),
        ruleNamesLower: new Set(),
        hasCustomSoul: false,
        hasMemoryFacts: false,
        hasCompanyPolicy: false
      },
      'merge',
      false
    )
    expect(diffV2.botsChiefOrSoulCount).toBe(1)
    expect(diffV2.shellGatePipelineCount).toBe(1)
    expect(diffV2.pipelinesToSkip).toBe(1)
  })
})
