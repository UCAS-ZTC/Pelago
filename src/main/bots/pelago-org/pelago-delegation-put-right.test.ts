// A manager puts a trifle right in the file it was handed: with the real edit tool, the real task store and its record of
// who changed which file.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { claimsMarkOfResult } from '../../../shared/ztc-bots/pelago-claims-mark'
import { createPelagoDirectExecutionGovernanceBridge } from '../../pelago-direct/pelago-direct-exec-governance'
import { PelagoDirectPromptRegistry } from '../../pelago-direct/pelago-direct-prompt-registry'
import { dispatchDirectToolCall } from '../../pelago-direct/pelago-direct-tool-dispatch'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { parseDeliverableChecksLedger } from './pelago-deliverable-checks-ledger'
import { createWholeJobHarness } from './pelago-teamwork-whole-job.test-fixture'

const TWICE = '\u8bfb\u4e66\u65e5\u5f00\u653e\u6d3b\u52a8\u4e3b\u6301\u4eba\u4e32\u8bcd\n\u8bfb\u4e66\u65e5\u5f00\u653e\u6d3b\u52a8 \u00b7 \u4e3b\u6301\u4eba\u4e32\u8bcd\n\n\u5927\u5bb6\u4e0b\u5348\u597d\u3002\n\n---\n\u5b57\u6570\u8bf4\u660e\uff0c\u4e0d\u5c5e\u4e8e\u6b63\u6587\n'
const ONCE = '\u5220\u6389\u4e86\u91cd\u590d\u7684\u6807\u9898\u548c\u6587\u672b\u8bf4\u660e'

let job: Awaited<ReturnType<typeof createWholeJobHarness>>
afterEach(() => job.dispose())

async function start(agent: 'pelago-direct' | 'antigravity' | 'codex') {
  job = await createWholeJobHarness({ agent, initialNow: Date.now() })
  const bot = (id: string) => job.bots.find((one) => one.id === id)!
  const folder = join(job.botsRoot, '_shared', 'deliverables')
  mkdirSync(folder, { recursive: true })
  const path = join(folder, '\u4e32\u8bcd.md')
  const org = {
    recordAudit: async (input: never) => job.getStore().appendAudit(input),
    listFileAudits: async (limit: number, name: string) => job.getStore().listFileAudits(limit, name),
    listDelegations: async (filter: never) => job.getStore().listDelegations(filter),
    findActiveDelegationForSession: async (id: string) => job.getStore().findActiveDelegationBySession(id),
    store: () => job.getStore()
  }
  const bridge = createPelagoDirectExecutionGovernanceBridge({
    bots: { enabled: () => true, list: () => job.bots },
    pelagoOrg: org,
    pelagoArtifacts: { list: async () => [] }
  } as unknown as OrcaRuntimeService)
  const edits = async (id: string, old_text: string, new_text: string) => {
    const outcome = await dispatchDirectToolCall(
      { callId: `c-${Math.random()}`, name: 'edit_file', argsJson: JSON.stringify({ path, old_text, new_text }) },
      {
        sessionId: `home-${id}`, turnId: 'turn-1', agent, botId: id, initialBotId: id, isBotHomeSession: true, hasBoundPersona: false,
        isStructuredWorkerSession: false, actsForOwner: true, launchDirectory: job.botHome(bot(id)), writableAllowedDirs: [folder],
        readonlyAllowedDirs: [], permissionMode: 'accept-edits', interactionMode: 'default', readOnlyMode: null, alwaysAllowed: new Set(),
        prompts: new PelagoDirectPromptRegistry(), sink: { appendItem: () => {}, appendTombstone: () => {}, publish: () => {} } as never,
        signal: new AbortController().signal, secrets: [], turnScope: AGENT_JOURNAL_THREAD_SCOPE,
        ...(agent === 'pelago-direct' ? {} : { invokedViaEmployeeCli: true as const }),
        pelagoDirectCollab: { readGovernancePolicy: async () => 'balanced', executionGovernance: bridge } as never
      }
    )
    expect(JSON.stringify(outcome)).not.toContain('"isError":true')
  }
  const gives = (title: string, body: string) =>
    job.getSupervisor().dispatch({ issuerBot: bot('lead'), issuerSessionId: 'home-lead', toBot: '\u5458\u5de5\u7532', title, body })
  const given = await gives('\u4e3b\u6301\u4eba\u4e32\u8bcd', '\u5199\u4e32\u8bcd')
  writeFileSync(path, TWICE)
  const handsIn = () =>
    job.getSupervisor().report({ callerBot: bot('emp1'), callerSessionId: given.assigneeSessionId!, delegationId: given.delegationId, summary: '\u5199\u597d\u4e86', deliverablePaths: [path] })
  await handsIn().catch(() => handsIn())
  return {
    path, edits, gives,
    task: () => job.getStore().getDelegation(given.delegationId)!,
    act: (action: 'accept' | 'reject', words: string) =>
      job.getSupervisor().actOnDelegation({ callerBot: bot('lead'), delegationId: given.delegationId, action, ...(action === 'accept' ? { note: words } : { feedback: words }) })
  }
}

describe.each(['pelago-direct', 'antigravity', 'codex'] as const)('a trifle the manager puts right, on %s', (agent) => {
  it('is accepted as the file stands, and its maker hears of it when it gets the file again', async () => {
    const work = await start(agent)
    expect(claimsMarkOfResult(work.task().resultJson)).toMatchObject({ unfit: [{ what: 'note' }] })
    await work.edits('lead', '\u8bfb\u4e66\u65e5\u5f00\u653e\u6d3b\u52a8\u4e3b\u6301\u4eba\u4e32\u8bcd\n', '')
    await work.edits('lead', '\n---\n\u5b57\u6570\u8bf4\u660e\uff0c\u4e0d\u5c5e\u4e8e\u6b63\u6587\n', '')
    await work.act('accept', ONCE)
    const ledger = parseDeliverableChecksLedger(work.task().resultJson)!
    expect(ledger.acceptances[0]).toMatchObject({ note: ONCE, putRight: [work.path] })
    expect(Object.values(ledger.acceptances[0]!.fileHashes)).toEqual([ledger.fileFacts[0]!.sha256])
    expect(ledger.fileFacts[0]!.text).toMatchObject({ note: null })
    // The owner is no longer told of a note that is gone.
    expect(claimsMarkOfResult(work.task().resultJson)).toBeNull()

    await work.gives('\u4e32\u8bcd\u6539\u6210 60 \u4eba', '\u628a \u4e32\u8bcd.md \u91cc\u7684\u4eba\u6570\u6539\u6210 60\u3002')
    expect(job.started.at(-1)!.prompt).toContain(`\u4e32\u8bcd.md (your work on "\u4e3b\u6301\u4eba\u4e32\u8bcd"), put right by \u4e1a\u52a1\u4e3b\u7ba1: ${ONCE}`)
    await work.gives('\u522b\u7684\u4e8b', '\u6574\u7406\u7269\u54c1\u3002')
    expect(job.started.at(-1)!.prompt).not.toContain('put right by')
  })

  it('is told with the work when it comes back all the same', async () => {
    const work = await start(agent)
    await work.edits('lead', '\u5927\u5bb6\u4e0b\u5348\u597d', '\u5404\u4f4d\u4e0b\u5348\u597d')
    await work.act('reject', '\u8fd8\u5c11\u5408\u5f71\u4e00\u6bb5\u3002')
    expect(job.woken.at(-1)!.prompt).toContain('\u4e1a\u52a1\u4e3b\u7ba1 changed \u4e32\u8bcd.md since you handed it in')
  })
})

it('does not take a change for the manager\u2019s that somebody else made', async () => {
  const work = await start('codex')
  writeFileSync(work.path, `${readFileSync(work.path, 'utf8')}\u5c3e\u5df4`)
  await work.act('accept', '\u53ef\u4ee5')
  const [acceptance] = parseDeliverableChecksLedger(work.task().resultJson)!.acceptances
  expect(acceptance!.putRight).toBeUndefined()
})
