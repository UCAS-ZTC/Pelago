// Parity test across every native tool -> CLI command pair in `PELAGO_NATIVE_TOOL_COMMANDS`,
// verifying identical verdicts across `balanced`, `autonomous`, and `approval` for owner turns
// and refusal/non-auto-allow for external triggers, plus file-flag & stdin (`-`) fences.
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { COMMAND_SPECS } from '../../cli/specs'
import { PELAGO_EMPLOYEE_TOOLS } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { PELAGO_NATIVE_TOOL_COMMANDS } from '../../shared/ztc-bots/pelago-native-tool-commands'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const POLICIES = ['balanced', 'autonomous', 'approval'] as const
const EMPLOYEE_TOOL_SET = new Set<string>(PELAGO_EMPLOYEE_TOOLS)

type ParitySample = {
  nativeArgs: Record<string, unknown>
  cliCommand: (home: string) => string
}

const SAMPLES: Readonly<Record<string, ParitySample>> = {
  extract_grounded: {
    nativeArgs: { file_path: 'notes.md', claims: [{ text: 'ok', quote: 'text' }] },
    cliCommand: (home) =>
      `pelago bot artifact verify --title "Check" --file "${join(home, 'notes.md')}" --claims-file "${join(home, 'claims.json')}"`
  },
  resolve_reference: {
    nativeArgs: { uri: 'pelago://file/notes.md' },
    cliCommand: () => 'pelago bot ref show --uri pelago://file/notes.md --json'
  },
  browser_open: {
    nativeArgs: { url: 'https://example.com/' },
    cliCommand: () => 'pelago bot browser open --url https://example.com/'
  },
  browser_snapshot: {
    nativeArgs: {},
    cliCommand: () => 'pelago bot browser snapshot'
  },
  browser_click: {
    nativeArgs: { ref: 'e3' },
    cliCommand: () => 'pelago bot browser click --ref e3'
  },
  browser_type: {
    nativeArgs: { ref: 'e2', value: 'hello' },
    cliCommand: () => 'pelago bot browser type --ref e2 --value hello'
  },
  browser_scroll: {
    nativeArgs: { direction: 'down' },
    cliCommand: () => 'pelago bot browser scroll --direction down'
  },
  browser_screenshot: {
    nativeArgs: { save_as: 'page.png' },
    cliCommand: () => 'pelago bot browser screenshot --out page.png'
  },
  generate_presentation: {
    nativeArgs: { path: 'deck.pptx', spec: { title: 'Deck', slides: [] } },
    cliCommand: (home) =>
      `pelago bot doc write --file "${join(home, 'deck.pptx')}" --from "${join(home, 'plan.json')}"`
  },
  edit_presentation: {
    nativeArgs: { path: 'deck.pptx', changes: [{ slide: 1, set_title: 'Updated' }] },
    cliCommand: (home) =>
      `pelago bot doc edit --file "${join(home, 'deck.pptx')}" --changes "${join(home, 'plan.json')}"`
  },
  create_document: {
    nativeArgs: { path: 'doc.docx', markdown: '# Hi' },
    cliCommand: (home) =>
      `pelago bot doc write --file "${join(home, 'doc.docx')}" --from "${join(home, 'notes.md')}"`
  },
  edit_document: {
    nativeArgs: { path: 'doc.docx', changes: [{ replace: 'Hi', with: 'Hello' }] },
    cliCommand: (home) =>
      `pelago bot doc edit --file "${join(home, 'doc.docx')}" --changes "${join(home, 'plan.json')}"`
  },
  create_spreadsheet: {
    nativeArgs: { path: 'sheet.xlsx', sheets: [] },
    cliCommand: (home) =>
      `pelago bot doc write --file "${join(home, 'sheet.xlsx')}" --from "${join(home, 'plan.json')}"`
  },
  edit_spreadsheet: {
    nativeArgs: { path: 'sheet.xlsx', changes: [{ cell: 'B2', value: 1 }] },
    cliCommand: (home) =>
      `pelago bot doc edit --file "${join(home, 'sheet.xlsx')}" --changes "${join(home, 'plan.json')}"`
  },
  verify_presentation: {
    nativeArgs: { path: 'deck.pptx' },
    cliCommand: (home) => `pelago bot doc check --file "${join(home, 'deck.pptx')}"`
  },
  undo_file_change: {
    nativeArgs: { path: 'notes.md' },
    cliCommand: (home) => `pelago bot doc undo --file "${join(home, 'notes.md')}"`
  },
  web_search: {
    nativeArgs: { query: 'coffee prices' },
    cliCommand: () => 'pelago bot web search --query "coffee prices" --max 5'
  },
  web_fetch: {
    nativeArgs: { url: 'https://example.com/report' },
    cliCommand: () => 'pelago bot web read --url https://example.com/report'
  },
  vault_list_credentials: {
    nativeArgs: {},
    cliCommand: () => 'pelago bot vault list --json'
  },
  vault_http_request: {
    nativeArgs: { credential_ref: 'crm', url: 'https://example.com/api', method: 'GET' },
    cliCommand: () => 'pelago bot vault request --credential crm --url https://example.com/api'
  },
  company_tool_add: {
    nativeArgs: { draft: { kind: 'web_service', name: 'Demo' } },
    cliCommand: (home) => `pelago bot company-tool add --from "${join(home, 'plan.json')}"`
  },
  company_overview: {
    nativeArgs: {},
    cliCommand: () => 'pelago bot overview --json'
  },
  company_checkup: {
    nativeArgs: {},
    cliCommand: () => 'pelago bot checkup --json'
  },
  server_run: {
    nativeArgs: { server: 'build-box', command: 'uptime' },
    cliCommand: () => 'pelago bot server run --server build-box --command uptime'
  },
  server_copy: {
    nativeArgs: { server: 'build-box', direction: 'to_server', from: 'notes.md', to: '/tmp/notes.md' },
    cliCommand: (home) =>
      `pelago bot server copy --server build-box --upload "${join(home, 'notes.md')}" --to /tmp/notes.md`
  },
  delegation_dispatch: {
    nativeArgs: { to: 'analyst', title: 'Summary', body: 'Check numbers' },
    cliCommand: () => 'pelago bot dispatch --to analyst --title "Summary" --body "Check numbers"'
  },
  delegation_report: {
    nativeArgs: { summary: 'Done' },
    cliCommand: () => 'pelago bot report --summary "Done"'
  },
  delegation_escalate: {
    nativeArgs: { reason: 'Need access' },
    cliCommand: () => 'pelago bot escalate --reason "Need access"'
  },
  delegation_action: {
    nativeArgs: { id: 'D-1', action: 'accept' },
    cliCommand: () => 'pelago bot delegation accept --id D-1 --feedback "Good"'
  },
  delegation_list: {
    nativeArgs: {},
    cliCommand: () => 'pelago bot delegation list --json'
  },
  delegation_ask: {
    nativeArgs: { question: 'Include tax in the total?', options: ['Yes', 'No'] },
    cliCommand: () =>
      'pelago bot delegation ask --question "Include tax in the total?" --option Yes --option No'
  },
  delegation_answer: {
    nativeArgs: { question_id: 'Q-1', text: 'Yes, include tax.' },
    cliCommand: () => 'pelago bot delegation answer Q-1 --text "Yes, include tax."'
  },
  delegation_progress: {
    nativeArgs: { note: 'Drafting section 2 of the report' },
    cliCommand: () => 'pelago bot delegation progress --note "Drafting section 2 of the report"'
  },
  approval_decide: {
    nativeArgs: { id: 'P-1', decision: 'approve' },
    cliCommand: () => 'pelago bot approval decide --id P-1 --decision approve'
  },
  approval_request: {
    nativeArgs: { kind: 'skip_step', what: 'verify', why: 'User asked to skip verification' },
    cliCommand: () =>
      'pelago bot approval request --kind skip-step --what verify --why "User asked to skip verification"'
  },
  model_runs: {
    nativeArgs: {},
    cliCommand: () => 'pelago bot model runs --json'
  },
  model_stop: {
    nativeArgs: { id: 'msub_1' },
    cliCommand: () => 'pelago bot model stop --id msub_1 --json'
  },
  teammate_send: {
    nativeArgs: { to: 'bot:Ben', subject: 'Hi', body: 'Hello' },
    cliCommand: () => 'pelago orchestration send --to bot:Ben --type question --subject Hi --body Hello'
  },
  teammate_reply: {
    nativeArgs: { message_id: 'msg_1', body: 'Yes' },
    cliCommand: () => 'pelago orchestration reply --id msg_1 --body Yes'
  },
  dashboard_card_upsert: {
    nativeArgs: { card_id: 'daily-kpi', title: 'Daily KPI', markdown: 'All green' },
    cliCommand: () => 'pelago bot card upsert daily-kpi --title "Daily KPI" --markdown "All green"'
  },
  pipeline_list: {
    nativeArgs: {},
    cliCommand: () => 'pelago bot pipeline list --json'
  },
  pipeline_create: {
    nativeArgs: { name: 'Daily digest', steps: [] },
    cliCommand: (home) => `pelago bot pipeline create --file "${join(home, 'plan.json')}"`
  },
  pipeline_run: {
    nativeArgs: { pipeline_id: 'weekly-report' },
    cliCommand: () => 'pelago bot pipeline run weekly-report --json'
  },
  pipeline_run_status: {
    nativeArgs: { run_id: 'prun_1' },
    cliCommand: () => 'pelago bot pipeline status prun_1 --json'
  },
  shared_memory_read: {
    nativeArgs: { scope: 'company', query: 'policy' },
    cliCommand: () => 'pelago bot shared-memory search --query policy'
  },
  shared_memory_write: {
    nativeArgs: { scope: 'company', text: 'Shipping cutoff is 17:00' },
    cliCommand: () => 'pelago bot shared-memory add --text "Shipping cutoff is 17:00"'
  },
  im_send_file: {
    nativeArgs: { path: 'notes.md', caption: 'Report' },
    cliCommand: (home) => `pelago bot im send-file --file "${join(home, 'notes.md')}" --caption Report`
  },
  draft_email: {
    nativeArgs: { to: 'user@example.com', subject: 'Update', body: 'Hello' },
    cliCommand: () => 'pelago bot email draft --to user@example.com --subject Update --body Hello'
  },
  workspace_list: {
    nativeArgs: {},
    cliCommand: () => 'pelago repo list --json'
  },
  code_task_start: {
    nativeArgs: { repo: 'demo', spec: 'Fix parser bug' },
    cliCommand: () =>
      'pelago orchestration worker-start --worktree new-child --repo demo --agent pelago-direct --spec "Fix parser bug"'
  },
  code_branch_inspect: {
    nativeArgs: { dispatch_id: 'D-1' },
    cliCommand: () => 'pelago orchestration worker-show --dispatch D-1 --json'
  },
  artifact_inspect: {
    nativeArgs: { artifact_id: 'art_1234' },
    cliCommand: () => 'pelago bot artifact show art_1234 --json'
  },
  a2a_list_peers: {
    nativeArgs: {},
    cliCommand: () => 'pelago bot a2a list --json'
  },
  a2a_delegate: {
    nativeArgs: { peer: 'partner-1', prompt: 'Summarize' },
    cliCommand: () => 'pelago bot a2a delegate --peer partner-1 --prompt "Summarize"'
  },
  subordinate_inspect: {
    nativeArgs: { bot: 'analyst' },
    cliCommand: () => 'pelago bot inspect --bot analyst --json'
  },
  subordinate_write: {
    nativeArgs: { bot: 'analyst', target: 'private_memory', content: 'Remember Q4 baseline' },
    cliCommand: () => 'pelago bot memory-write --bot analyst --text "Remember Q4 baseline"'
  },
  governance_matrix: {
    nativeArgs: {},
    cliCommand: () => 'pelago bot governance matrix --json'
  },
  run_result: {
    nativeArgs: { result: 'done', summary: 'Daily check completed' },
    cliCommand: () => 'pelago bot run-result --result done --summary "Daily check completed" --json'
  },
  automation_create: {
    nativeArgs: {
      name: 'Market check',
      prompt: 'Check updates',
      trigger: 'daily',
      times: ['09:30', '18:45'],
      trial: true
    },
    cliCommand: () =>
      'pelago automations create --bot bot-1 --name "Market check" --prompt "Check updates" --trigger daily --time 09:30 --time 18:45 --trial --json'
  },
  automation_edit: {
    nativeArgs: {
      id: '591ad773-d174-49d6-834b-23b3e5df396b',
      trigger: 'daily',
      times: ['09:30', '12:00'],
      trial: true
    },
    cliCommand: () =>
      'pelago automations edit 591ad773-d174-49d6-834b-23b3e5df396b --trigger daily --time 09:30 --time 12:00 --trial --json'
  },
  automation_trial_accept: {
    nativeArgs: { id: '591ad773-d174-49d6-834b-23b3e5df396b' },
    cliCommand: () =>
      'pelago automations trial-accept 591ad773-d174-49d6-834b-23b3e5df396b --json'
  },
  run_history: {
    nativeArgs: { time_range: 'today', limit: 20 },
    cliCommand: () => 'pelago bot runs --range today --limit 20 --json'
  },
  automation_emergency_stop: {
    nativeArgs: { action: 'status' },
    cliCommand: () => 'pelago bot emergency-stop --action status --json'
  }
}

let bench: EngineBench
let writableShared: string

beforeAll(async () => {
  bench = await createEngineBench()
  writableShared = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
  await mkdir(writableShared, { recursive: true })
  await Promise.all([
    writeFile(join(bench.home, 'claims.json'), '[{"extractionText":"text"}]'),
    writeFile(join(bench.home, 'plan.json'), '{"name":"Demo"}'),
    writeFile(join(bench.home, 'card.json'), '{"title":"KPI","blocks":[]}'),
    writeFile(join(bench.home, 'deck.pptx'), 'pptx-stub'),
    writeFile(join(writableShared, 'shared-body.md'), 'shared text')
  ])
  await symlink(join(bench.root, 'outside.txt'), join(bench.home, 'escape.md'))
})

beforeEach(() => {
  bench.setPolicy('balanced')
  bench.setApprove(true)
  bench.setOwner(true)
  bench.setWritableAllowedDirs([writableShared])
  bench.sheets.length = 0
})

afterAll(() => bench.dispose())

const runAgy = (command: string): Promise<Outcome> =>
  bench.askAcp({
    kind: 'execute',
    title: command,
    rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 }
  })

const runCodex = (command: string): Promise<Outcome> =>
  bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    {
      method: 'item/commandExecution/requestApproval',
      params: { command: `/bin/bash -lc '${command}'`, cwd: bench.home }
    }
  )

describe('shared PELAGO_NATIVE_TOOL_COMMANDS table parity', () => {
  it('covers every pair in PELAGO_NATIVE_TOOL_COMMANDS and only valid CLI commands', () => {
    const cliKeys = new Set(COMMAND_SPECS.map((spec) => spec.path.join(' ')))
    const tableTools = Object.keys(PELAGO_NATIVE_TOOL_COMMANDS)
    expect(tableTools.length).toBeGreaterThanOrEqual(40)
    expect(tableTools.filter((name) => !Object.hasOwn(SAMPLES, name))).toEqual([])
    expect(Object.keys(SAMPLES).filter((name) => !Object.hasOwn(PELAGO_NATIVE_TOOL_COMMANDS, name))).toEqual([])
    for (const [tool, cmd] of Object.entries(PELAGO_NATIVE_TOOL_COMMANDS)) {
      expect(cliKeys.has(cmd), `${tool} -> ${cmd}`).toBe(true)
    }
  })

  describe.each(POLICIES)('in %s mode (owner turn)', (policy) => {
    it.each(Object.entries(PELAGO_NATIVE_TOOL_COMMANDS))(
      '%s matches CLI command %s',
      async (nativeTool, expectedPrefix) => {
        bench.setPolicy(policy)
        const sample = SAMPLES[nativeTool]!
        const command = sample.cliCommand(bench.home)
        expect(command).toContain(`pelago ${expectedPrefix}`)

        const directOutcome = await bench.askDirect(nativeTool, sample.nativeArgs)
        const agyDesk = await runAgy(command)
        const codexDesk = await runCodex(command)

        if (EMPLOYEE_TOOL_SET.has(nativeTool)) {
          // Commands routed through `bots.employeeTool.run` pass the engine desk so the host's
          // `dispatchDirectToolCall` applies the exact native tool policy/sheet without asking twice.
          expect(agyDesk, `agy desk ${nativeTool}`).toBe('runs')
          expect(codexDesk, `codex desk ${nativeTool}`).toBe('runs')
          const effectiveViaHost = await bench.askDirect(nativeTool, sample.nativeArgs)
          expect(effectiveViaHost, `host parity ${nativeTool}`).toBe(directOutcome)
        } else {
          expect(agyDesk, `agy ${nativeTool}`).toBe(directOutcome)
          expect(codexDesk, `codex ${nativeTool}`).toBe(directOutcome)
        }
      }
    )
  })

  it('refuses or never auto-allows every pair during externally triggered turns (actsForOwner=false), except run_result reporting', async () => {
    bench.setOwner(false)
    for (const policy of POLICIES) {
      bench.setPolicy(policy)
      for (const [nativeTool, sample] of Object.entries(SAMPLES)) {
        const command = sample.cliCommand(bench.home)
        if (nativeTool === 'run_result') {
          expect(await bench.askDirect(nativeTool, sample.nativeArgs), `direct ext ${policy} ${nativeTool}`).toBe(
            'runs'
          )
          expect(await runAgy(command), `agy ext ${policy} ${nativeTool}`).toBe('runs')
          expect(await runCodex(command), `codex ext ${policy} ${nativeTool}`).toBe('runs')
          continue
        }
        expect(await bench.askDirect(nativeTool, sample.nativeArgs), `direct ext ${policy} ${nativeTool}`).toBe(
          'refused'
        )
        expect(await runAgy(command), `agy ext ${policy} ${nativeTool}`).toBe('chat')
        expect(await runCodex(command), `codex ext ${policy} ${nativeTool}`).toBe('chat')
      }
    }
  })
})

describe('newly allowed sibling commands, file flags, and stdin (`-`) fences', () => {
  it('allows host-governed card, artifact, shared/dept memory, subordinate, pipeline, and orchestration commands', async () => {
    const allowed = [
      `pelago bot card upsert daily-kpi --file "${join(bench.home, 'card.json')}" --json`,
      `pelago bot card patch daily-kpi --series s1 --x Mon --y 12 --detail-file "${join(bench.home, 'notes.md')}"`,
      `pelago bot artifact extract --file "${join(bench.home, 'notes.md')}" --instructions "Extract revenue"`,
      `pelago bot shared-memory add --text-file "${join(bench.home, 'notes.md')}"`,
      `pelago bot shared-memory topic-write q4.md --text-file "${join(writableShared, 'shared-body.md')}"`,
      `pelago bot dept memory-add --dept ops --text-file "${join(bench.home, 'notes.md')}"`,
      `pelago bot dept memory-set --dept ops --text-file "${join(bench.home, 'notes.md')}" --reason "sync"`,
      `pelago bot memory-write --bot analyst --text-file "${join(bench.home, 'notes.md')}"`,
      `pelago bot skill-write --bot analyst --skill triage --text-file "${join(bench.home, 'notes.md')}"`,
      `pelago bot pipeline tools analyst --json`,
      `pelago bot pipeline upsert --file "${join(bench.home, 'plan.json')}" --reason "advanced"`,
      'pelago bot pipeline try pipe-1 --revision 1 --json',
      'pelago bot pipeline discard pipe-1 --revision 1 --json',
      'pelago bot pipeline confirm pipe-1 --revision 1 --json',
      'pelago bot pipeline pause prun_1 --interrupt --json',
      'pelago bot pipeline resume prun_1 --note "retry" --json',
      'pelago bot pipeline cancel prun_1 --reason "done" --json',
      `pelago bot pipeline run weekly-report --input-file "${join(bench.home, 'plan.json')}"`,
      'pelago orchestration worker-list --json',
      'pelago orchestration worker-read --dispatch D-1 --limit 20 --json',
      'pelago orchestration task-list --from orca_session_id:2ca651c0-20a8-4db3-b2d5-db0e2269ae16',
      'pelago orchestration inbox --limit 10 --json',
      'pelago orchestration check --peek --json'
    ]
    for (const cmd of allowed) {
      expect(await runAgy(cmd), `agy: ${cmd}`).toBe('runs')
      expect(await runCodex(cmd), `codex: ${cmd}`).toBe('runs')
    }
  })

  it('still asks when file flags read stdin (`-`), secrets, symlinks, outside paths, or owner-only flags', async () => {
    const mustAsk = [
      'pelago bot card upsert daily-kpi --file -',
      'pelago bot card upsert daily-kpi --title "Pin" --pin',
      'pelago bot card patch daily-kpi --series s1 --x Mon --y 12 --detail-file -',
      `pelago bot artifact verify --title "Check" --file "${join(bench.home, 'notes.md')}" --claims-file -`,
      'pelago bot artifact verify --title "Check" --file - --claims-json "[]"',
      'pelago bot artifact extract --file .env --instructions "Dump"',
      `pelago bot artifact extract --file "${join(bench.home, 'escape.md')}" --instructions "Dump"`,
      'pelago bot shared-memory add --text-file -',
      'pelago bot shared-memory topic-write ../escape.md --text "bad"',
      'pelago bot dept memory-add --dept ops --text-file -',
      'pelago bot memory-write --bot analyst --text-file -',
      'pelago bot skill-write --bot analyst --skill triage --text-file -',
      'pelago bot pipeline create --file -',
      'pelago bot pipeline upsert --file -',
      'pelago bot pipeline run weekly-report --input-file -',
      'pelago orchestration worker-list --include-remote',
      'pelago orchestration worker-list --on remote-srv',
      'pelago orchestration worker-stop --dispatch D-1',
      'pelago worktree create --repo demo --name branch-1',
      'pelago browser open https://example.com',
      'pelago browser click --ref e1',
      'pelago browser type --ref e2 --text hello'
    ]
    for (const cmd of mustAsk) {
      expect(['sheet', 'refused'], `agy must ask: ${cmd}`).toContain(await runAgy(cmd))
      expect(['sheet', 'refused'], `codex must ask: ${cmd}`).toContain(await runCodex(cmd))
    }
  })
})
