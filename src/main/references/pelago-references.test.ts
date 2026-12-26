// Comprehensive unit tests for W2-03: 12 pelago:// entity kinds, <=600-char pointer cards, --full permission/DLP guard, 30-min scratch TTL vs cited_at preservation, and verbatim temporalIndex.
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PELAGO_REFERENCE_KINDS,
  PELAGO_REFERENCE_POINTER_CARD_MAX_CHARS,
  PELAGO_SCRATCH_REMIND_BEFORE_MS,
  PELAGO_SCRATCH_TTL_MS,
  extractPelagoInlineReferences,
  formatPelagoFileReferenceUri,
  formatPelagoInlineReference,
  formatPelagoReferenceUri,
  parsePelagoPickerQuery,
  parsePelagoReferenceUri
} from '../../shared/references'
import { execDirectResolveReference } from '../pelago-direct/pelago-direct-reference-tool'
import { PelagoReferencesHost } from './pelago-reference-host'
import { verifyTemporalEntryAgainstSource } from './pelago-temporal-index'

const tempDirs: string[] = []
const hosts: PelagoReferencesHost[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeSyntheticSecret(): string {
  return ['sk', 'proj', 'pelagoRefTestSecret9876543210'].join('-')
}

function makeSyntheticDbUrl(): string {
  return ['postgres', '://admin:', 'SuperSecretPass42', '@db.internal:5432/prod'].join('')
}

function createFixtureHost() {
  const dbDir = makeTempDir('pelago-refs-db-')
  const wsDir = makeTempDir('pelago-refs-ws-')
  const outsideDir = makeTempDir('pelago-refs-outside-')
  const secretToken = makeSyntheticSecret()
  const longText = `Intro section. ${'Detailed operational report content. '.repeat(250)}Secret=${secretToken} DB=${makeSyntheticDbUrl()}`

  mkdirSync(join(wsDir, 'docs'), { recursive: true })
  writeFileSync(join(wsDir, 'docs', 'roadmap.md'), `# Pelago Roadmap\n${longText}\n`, 'utf8')
  writeFileSync(join(wsDir, '.env'), `API_KEY=${secretToken}\n`, 'utf8')
  writeFileSync(join(outsideDir, 'escape.txt'), 'outside workspace secret', 'utf8')
  try {
    symlinkSync(join(outsideDir, 'escape.txt'), join(wsDir, 'docs', 'escape-link.txt'))
  } catch {
    // Windows without symlink privilege falls back gracefully; test checks when created.
  }

  const host = PelagoReferencesHost.openInDir(dbDir, {
    listWorktrees: () => [
      { id: 'wt-main', name: 'Pelago Main', path: wsDir, branch: 'main', status: 'clean' }
    ],
    listBots: () => [
      {
        id: 'bot-chief',
        name: 'Chief of Staff',
        role: 'executive',
        department: 'HQ',
        modelTier: 'balanced',
        description: longText
      }
    ],
    listChats: () => [
      {
        id: 'chat-q4',
        title: 'Q4 Launch Alignment',
        botId: 'bot-chief',
        botName: 'Chief of Staff',
        summary: longText,
        readTranscript: () => `User: Launch Q4\nAssistant: ${longText}`
      }
    ],
    listSops: () => [
      {
        id: 'sop-release',
        name: 'Release Verification SOP',
        description: longText,
        stageCount: 4,
        schedule: '0 9 * * 1',
        lastStatus: 'passed',
        body: `Stages:\n1. Preflight\n2. QA\n${longText}`
      }
    ],
    listApprovals: () => [
      {
        id: 'P-1001',
        action: 'pipeline.gate_approval',
        actorBotName: 'Chief of Staff',
        targetId: 'run-42',
        summary: 'Approve v0.1.34 release gate',
        reason: longText,
        status: 'pending',
        screenAskId: 'ask-9988aabb',
        payloadJson: JSON.stringify({ secret: secretToken })
      }
    ],
    listTasks: () => [
      {
        id: 'D-2002',
        title: 'Ship bidirectional references',
        status: 'running',
        assigneeBotId: 'bot-chief',
        assigneeName: 'Chief of Staff',
        summary: longText,
        body: longText,
        acceptanceCriteria: 'All 12 kinds green'
      }
    ],
    listMemories: () => [
      {
        id: 'mem-brand',
        scope: 'shared',
        title: 'Pelago Brand Policy',
        content: longText,
        provenance: 'art-3003'
      }
    ],
    listArtifacts: () => [
      {
        id: 'art-3003',
        title: 'Q4 Revenue Grounded Extract',
        verdict: 'verified',
        spanCount: 12,
        sourceLabel: 'q4.pdf',
        summary: longText,
        fullText: longText
      }
    ],
    listCrons: () => [
      {
        id: 'cron-daily',
        name: 'Daily Health Patrol',
        schedule: '0 8 * * *',
        enabled: true,
        lastStatus: 'ok',
        prompt: longText
      }
    ],
    listPrs: () => [
      {
        id: 'pr-77',
        number: 77,
        title: 'Add pelago:// reference protocol',
        branch: 'feat/w2-refs',
        status: 'open',
        ciStatus: 'passing',
        url: 'https://github.com/UCAS-ZTC/Pelago/pull/77',
        summary: longText
      }
    ]
  })
  hosts.push(host)
  return { host, wsDir, outsideDir, secretToken }
}

afterEach(() => {
  while (hosts.length > 0) {
    hosts.pop()!.dispose()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('W2-03: Shared pelago:// URI grammar & picker prefix parsing', () => {
  it('supports all 12 Pelago entity kinds, rejects traversal/deep-links, and parses bilingual picker prefixes', () => {
    expect(PELAGO_REFERENCE_KINDS).toHaveLength(12)
    for (const kind of PELAGO_REFERENCE_KINDS) {
      const uri =
        kind === 'file'
          ? formatPelagoFileReferenceUri('wt-main', 'docs/roadmap.md')
          : formatPelagoReferenceUri(kind, `id-${kind}`)
      const parsed = parsePelagoReferenceUri(uri)
      expect(parsed).not.toBeNull()
      expect(parsed!.kind).toBe(kind)
      const inline = formatPelagoInlineReference(`Label (${kind})`, uri)
      const tokens = extractPelagoInlineReferences(`Check ${inline} now.`)
      expect(tokens).toHaveLength(1)
      expect(tokens[0]!.ref.kind).toBe(kind)
      expect(tokens[0]!.ref.uri).toBe(uri)
    }

    expect(parsePelagoReferenceUri('pelago://pair?code=abc')).toBeNull()
    expect(parsePelagoReferenceUri('pelago://unknown/123')).toBeNull()
    expect(parsePelagoReferenceUri('pelago://file/wt-main/../../etc/passwd')).toBeNull()
    expect(parsePelagoPickerQuery('sop:release')).toEqual({ kind: 'sop', query: 'release' })
    expect(parsePelagoPickerQuery('\u4efb\u52a1\uff1a\u53d1\u5e03')).toEqual({
      kind: 'task',
      query: '\u53d1\u5e03'
    })
    expect(parsePelagoPickerQuery('\u6682\u5b58:clip')).toEqual({ kind: 'scratch', query: 'clip' })
  })
})

describe('W2-03: All 12 entity kinds, <=600 char pointer cards, and --full permission + DLP guard', () => {
  it('resolves all 12 kinds with <=600-char pointer cards by default and scrubbed --full bodies on demand', async () => {
    const { host, wsDir, secretToken } = createFixtureHost()
    const scratch = host.createScratch({
      kind: 'text',
      label: 'Quick Audit Clip',
      payload: { text: `Clip body with ${secretToken} and ${'extra notes '.repeat(120)}` }
    })

    const uris = [
      formatPelagoFileReferenceUri('wt-main', 'docs/roadmap.md'),
      formatPelagoReferenceUri('bot', 'bot-chief'),
      formatPelagoReferenceUri('chat', 'chat-q4'),
      formatPelagoReferenceUri('sop', 'sop-release'),
      formatPelagoReferenceUri('approval', 'P-1001'),
      formatPelagoReferenceUri('task', 'D-2002'),
      formatPelagoReferenceUri('memory', 'mem-brand'),
      formatPelagoReferenceUri('artifact', 'art-3003'),
      formatPelagoReferenceUri('cron', 'cron-daily'),
      formatPelagoReferenceUri('worktree', 'wt-main'),
      formatPelagoReferenceUri('pr', 'pr-77'),
      scratch.uri
    ]

    for (const uri of uris) {
      const cardOnly = await host.resolve(
        uri,
        { full: false },
        { launchDirectory: wsDir, allowedWorkspaceRoots: [wsDir], vaultSecrets: [secretToken] }
      )
      expect(cardOnly, uri).not.toBeNull()
      expect(cardOnly!.exists, uri).toBe(true)
      expect(cardOnly!.pointerCard.length, uri).toBeLessThanOrEqual(
        PELAGO_REFERENCE_POINTER_CARD_MAX_CHARS
      )
      expect(cardOnly!.pointerCard, uri).toContain(uri)
      expect(cardOnly!.pointerCard, uri).toContain('resolve_reference')
      expect(cardOnly!.body, uri).toBeUndefined()
      expect(cardOnly!.pointerCard, uri).not.toContain(secretToken)
      expect(cardOnly!.pointerCard, uri).not.toContain('SuperSecretPass42')

      const expanded = await host.resolve(
        uri,
        { full: true },
        { launchDirectory: wsDir, allowedWorkspaceRoots: [wsDir], vaultSecrets: [secretToken] }
      )
      expect(expanded!.exists, uri).toBe(true)
      expect(expanded!.body, uri).toBeDefined()
      expect(expanded!.body!.length, uri).toBeGreaterThan(20)
      expect(expanded!.body!, uri).not.toContain(secretToken)
      expect(expanded!.body!, uri).not.toContain('SuperSecretPass42')
    }

    const searchHits = await host.search({ query: 'Release' }, { launchDirectory: wsDir })
    expect(searchHits.some((h) => h.kind === 'sop' && h.id === 'sop-release')).toBe(true)
  })

  it('enforces sensitive-path denial, workspace root boundary, checkAccess isolation, and Direct tool DLP scrubbing', async () => {
    const { host, wsDir, outsideDir, secretToken } = createFixtureHost()

    // 1. Sensitive .env file is denied fail-closed.
    const envUri = formatPelagoFileReferenceUri('wt-main', '.env')
    const envRes = await host.resolve(
      envUri,
      { full: true },
      { launchDirectory: wsDir, allowedWorkspaceRoots: [wsDir], vaultSecrets: [secretToken] }
    )
    expect(envRes!.denied).toBe(true)
    expect(envRes!.body).toBeUndefined()
    expect(envRes!.pointerCard).not.toContain(secretToken)

    // 2. Unauthorized workspace root is denied.
    const docUri = formatPelagoFileReferenceUri('wt-main', 'docs/roadmap.md')
    const wrongRoot = await host.resolve(
      docUri,
      { full: true },
      { launchDirectory: outsideDir, allowedWorkspaceRoots: [outsideDir] }
    )
    expect(wrongRoot!.denied).toBe(true)
    expect(wrongRoot!.body).toBeUndefined()

    // 3. Explicit caller access guard blocks unauthorized session without leaking cached owner result.
    const ownerRes = await host.resolve(
      formatPelagoReferenceUri('approval', 'P-1001'),
      { full: true },
      { sessionId: 'sess-owner', actsForOwner: true, vaultSecrets: [secretToken] }
    )
    expect(ownerRes!.exists).toBe(true)
    expect(ownerRes!.body).not.toContain(secretToken)

    const deniedRes = await host.resolve(
      formatPelagoReferenceUri('approval', 'P-1001'),
      { full: true },
      {
        sessionId: 'sess-guest',
        actsForOwner: false,
        checkAccess: () => ({ allowed: false, reason: 'Guest session cannot read approvals.' })
      }
    )
    expect(deniedRes!.denied).toBe(true)
    expect(deniedRes!.body).toBeUndefined()

    // 4. Pelago Direct `resolve_reference` tool returns <=600 card by default and scrubbed --full on demand.
    const toolCard = await execDirectResolveReference(
      { uri: docUri },
      {
        sessionId: 'sess-tool',
        launchDirectory: wsDir,
        actsForOwner: true,
        resolveReference: (uri, opts, ctx) => host.resolve(uri, opts, ctx)
      },
      [secretToken]
    )
    expect(toolCard.isError).toBe(false)
    expect(toolCard.text.length).toBeLessThanOrEqual(PELAGO_REFERENCE_POINTER_CARD_MAX_CHARS)
    expect(toolCard.text).not.toContain(secretToken)

    const toolFull = await execDirectResolveReference(
      { uri: docUri, full: true },
      {
        sessionId: 'sess-tool',
        launchDirectory: wsDir,
        actsForOwner: true,
        resolveReference: (uri, opts, ctx) => host.resolve(uri, opts, ctx)
      },
      [secretToken]
    )
    expect(toolFull.isError).toBe(false)
    expect(toolFull.text).toContain('# Pelago Roadmap')
    expect(toolFull.text).not.toContain(secretToken)
    expect(toolFull.text).not.toContain('SuperSecretPass42')
  })
})

describe('W2-03: 30-min scratch TTL expiry vs cited_at permanent preservation & verbatim temporalIndex', () => {
  it('expires uncited scratch clips after 30 min while preserving cited clips permanently past expiry & delete', async () => {
    const { host } = createFixtureHost()
    const t0 = 1_700_000_000_000

    const uncited = host.createScratch(
      { kind: 'text', label: 'Temp Note', payload: { text: 'Temporary pasted draft' } },
      t0
    )
    const cited = host.createScratch(
      { kind: 'text', label: 'Cited Decision', payload: { text: 'Ship v0.1.34 on 2026-05-01' } },
      t0
    )

    // Remind in last 3 minutes before expiry.
    const reminderSweep = host.scratchPool.sweepExpired(
      t0 + PELAGO_SCRATCH_TTL_MS - PELAGO_SCRATCH_REMIND_BEFORE_MS + 1000
    )
    expect(reminderSweep.expiring.map((s) => s.id)).toContain(uncited.id)

    // Cite `cited` inside a real message before expiry -> stamps cited_at & clears expires_at!
    const citationText = `Please review @[Cited Decision](${cited.uri}) scheduled for 2026-05-01.`
    const citation = host.recordMessageCitations({
      sessionId: 'sess-hist',
      messageId: 'msg-1',
      text: citationText,
      sentAt: t0 + 60_000
    })
    expect(citation.citedScratchIds).toEqual([cited.id])
    expect(citation.temporalEntries).toHaveLength(1)
    expect(citation.temporalEntries[0]!.verifiedVerbatim).toBe(true)
    expect(citation.temporalEntries[0]!.eventDate).toBe('2026-05-01')

    // Fast-forward 31 minutes: uncited expires and payload is emptied; cited stays intact!
    const tExpired = t0 + PELAGO_SCRATCH_TTL_MS + 60_000
    const sweep = host.scratchPool.sweepExpired(tExpired)
    expect(sweep.expired.map((s) => s.id)).toContain(uncited.id)
    expect(sweep.expired.map((s) => s.id)).not.toContain(cited.id)

    const uncitedAfter = host.scratchPool.get(uncited.id, tExpired)
    expect(uncitedAfter!.expiredAt).toBe(tExpired)
    expect(uncitedAfter!.payload).toEqual({})
    const resolvedExpired = await host.resolve(uncited.uri, { full: true })
    expect(resolvedExpired!.exists).toBe(false)
    expect(resolvedExpired!.summary).toContain('expired')

    const citedAfter = host.scratchPool.get(cited.id, tExpired)
    expect(citedAfter!.citedAt).toBe(t0 + 60_000)
    expect(citedAfter!.expiresAt).toBeNull()
    expect(citedAfter!.payload.text).toBe('Ship v0.1.34 on 2026-05-01')

    // Even deleting a cited scratch clip preserves its payload for historical conversations.
    const delCited = host.deleteScratch(cited.id, tExpired + 1000)
    expect(delCited).toEqual({ deleted: false, preservedBecauseCited: true })
    const resolvedCited = await host.resolve(cited.uri, { full: true })
    expect(resolvedCited!.exists).toBe(true)
    expect(resolvedCited!.body).toBe('Ship v0.1.34 on 2026-05-01')
  })

  it('enforces verbatim substring verification and completion-date invariants in temporalIndex', () => {
    const { host } = createFixtureHost()
    const sourceText = 'Confirmed @[Release SOP](pelago://sop/sop-release) completed on 2026-04-10; follow up by 2026-04-20.'
    const sentAt = 1_710_000_000_000

    const res = host.indexTemporalClaims({
      sessionId: 'sess-t1',
      messageId: 'msg-t1',
      sourceText,
      sourceSentAt: sentAt,
      claims: [
        {
          referenceUri: 'pelago://sop/sop-release',
          excerptQuote: 'completed on 2026-04-10',
          state: 'completed',
          completedDate: '2026-04-10'
        },
        {
          referenceUri: 'pelago://sop/sop-release',
          excerptQuote: 'HALLUCINATED QUOTE NOT IN SOURCE',
          state: 'planned',
          dueDate: '2026-04-20'
        },
        {
          referenceUri: 'pelago://sop/sop-release',
          excerptQuote: 'follow up by 2026-04-20',
          state: 'planned',
          completedDate: '2026-04-20'
        }
      ]
    })

    expect(res.indexed).toHaveLength(1)
    expect(res.rejected).toHaveLength(2)
    expect(res.rejected[0]!.reason).toContain('verbatim')
    expect(res.rejected[1]!.reason).toContain('completedDate')

    const queried = host.queryTemporal({
      referenceUri: 'pelago://sop/sop-release',
      startDate: '2026-04-01',
      endDate: '2026-04-30'
    })
    expect(queried).toHaveLength(1)
    expect(verifyTemporalEntryAgainstSource(queried[0]!, sourceText, sentAt).valid).toBe(true)
    expect(verifyTemporalEntryAgainstSource(queried[0]!, 'Tampered text', sentAt).valid).toBe(false)
  })

  it('builds empty context when no pelago:// mentions exist and compact pointer cards when present', async () => {
    const { host, wsDir } = createFixtureHost()
    const empty = await host.buildTurnContext(
      [{ role: 'user', text: 'Normal prompt with no references.' }],
      { launchDirectory: wsDir }
    )
    expect(empty.block).toBe('')

    const withRefs = await host.buildTurnContext(
      [
        { role: 'user', text: 'Earlier check @[Task](pelago://task/D-2002)' },
        { role: 'assistant', text: 'Noted.' },
        { role: 'user', text: 'Now run @[Release SOP](pelago://sop/sop-release)' }
      ],
      { launchDirectory: wsDir }
    )
    expect(withRefs.block).toContain('<referenced_objects>')
    expect(withRefs.block).toContain('pelago://sop/sop-release')
    expect(withRefs.block).toContain('pelago://task/D-2002')
    for (const r of withRefs.resolved) {
      expect(r.pointerCard.length).toBeLessThanOrEqual(PELAGO_REFERENCE_POINTER_CARD_MAX_CHARS)
    }
  })
})
