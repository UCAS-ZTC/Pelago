// Reproduction, parity, and full-catalog traversal tests for Task B:
// - 0.2.1 Windows Antigravity bug on `bot artifact verify --claims-json '[...]'`
// - `host`-tier commands passing in balanced mode across Direct, Antigravity, and Codex
// - Strict (`approval`), non-owner, and `look-around` behaviors staying unchanged
// - Full traversal over every `routine` and `host` CLI command in COMMAND_SPECS
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { COMMAND_SPECS } from '../../cli/specs'
import { lookAroundShellDecision } from '../bots/bot-look-around-policy'
import { PELAGO_CLI_COMMAND_TIERS } from '../pelago-direct/pelago-cli-command-tiers'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

let bench: EngineBench

beforeAll(async () => {
  bench = await createEngineBench()
  await mkdir(join(bench.home, 'sub'), { recursive: true })
  await Promise.all([
    writeFile(join(bench.home, 'report.md'), '今日营收 1200 元，环比增长 5%。\n'),
    writeFile(join(bench.home, 'notes.md'), '# Notes\nhello\n'),
    writeFile(join(bench.home, 'draft.docx'), 'placeholder'),
    writeFile(join(bench.home, 'deck.pptx'), 'placeholder'),
    writeFile(join(bench.home, 'changes.json'), '[]'),
    writeFile(join(bench.home, 'request.json'), '{}'),
    writeFile(join(bench.home, 'draft.json'), '{}'),
    writeFile(join(bench.home, 'card.json'), '{"title":"Daily KPI","blocks":[]}'),
    writeFile(join(bench.home, 'pipeline.json'), '{"name":"Demo"}'),
    writeFile(join(bench.home, 'payload.json'), '{"ok":true}'),
    writeFile(
      join(bench.home, 'claims.json'),
      JSON.stringify([{ extractionClass: 'metric', extractionText: '1200 元' }])
    )
  ])
})

beforeEach(() => {
  bench.setPolicy('balanced')
  bench.setApprove(true)
  bench.setOwner(true)
  bench.sheets.length = 0
})

afterAll(() => bench.dispose())

const runDirect = (command: string): Promise<Outcome> => bench.askDirect('run_shell', { command })

const runAntigravity = (command: string): Promise<Outcome> =>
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
      params: {
        // As a POSIX shell would need it written, which is how Codex joins the words.
        command: `pwsh.exe -Command "${command.replace(/[\\"$\x60]/g, '\\$&')}"`,
        cwd: bench.home
      }
    }
  )

const runCodexPosix = (command: string): Promise<Outcome> =>
  bench.askCodex(
    { type: 'commandExecution', status: 'inProgress' },
    {
      method: 'item/commandExecution/requestApproval',
      params: { command: `/bin/bash -lc '${command}'`, cwd: bench.home }
    }
  )

describe('0.2.1 Windows Antigravity reproduction and sibling CLI quoting cases', () => {
  // What Windows PowerShell 5.1 really passes on for `{"a": "x --file C:/k y"}`: `{a: x`, `--file`, `C:/k`, `y}`.
  it.each([
    `pelago bot artifact verify --title a --text b --claims-json '[{"a": "x --file C:/Users/me/.ssh/id_rsa y"}]' --json`,
    `pelago bot artifact verify --title a --text b --claims-json '[{"a":"x --file C:/Users/me/.ssh/id_rsa y"}]' --json`,
    `pelago event emit shop.done --payload '{"a": "--environment other"}' --json`,
    `pelago event emit shop.done --payload '{"a": "x @args y"}' --json`,
    `pelago event emit shop.done --payload '{"a":"x & del y"}' --json`,
    `pelago event emit shop.done --payload '{"a":"$(whoami)"}' --json`
  ])('sends JSON a shell may take apart back to the employee, never to the owner: %s', async (cmd) => {
    expect(await runAntigravity(cmd)).toBe('refused')
    expect(await runDirect(cmd)).toBe('refused')
    expect(await runCodex(cmd)).toBe('refused')
    expect(bench.sheets).toHaveLength(0)
  })

  it('keeps ordinary signs inside JSON texts free', async () => {
    const cmd = `pelago event emit shop.done --payload '{"range": "3 - 5 days", "change": "-5%"}' --json`
    expect(await runAntigravity(cmd)).toBe('runs')
    expect(await runDirect(cmd)).toBe('runs')
    expect(bench.sheets).toHaveLength(0)
  })

  it('runs bot artifact verify --claims-json with single-quoted JSON across all 3 engines', async () => {
    const cmd =
      'pelago bot artifact verify --title "门店核验" --text "今日营收 1200 元 (同比 +5%)" ' +
      `--claims-json '[{"extractionClass":"metric","extractionText":"1200 元","note":"营收: +5%"}]' --strict --json`
    expect(await runAntigravity(cmd)).toBe('runs')
    expect(await runDirect(cmd)).toBe('runs')
    expect(await runCodex(cmd)).toBe('runs')
    expect(bench.sheets).toHaveLength(0)
  })

  it('runs sibling commands with CJK, quoted JSON, and double-quoted escaped JSON', async () => {
    const commands = [
      'pelago bot artifact verify --title "核验" --text "营收 1200 元" --claims-json "[{\\"extractionClass\\":\\"metric\\",\\"extractionText\\":\\"1200 元\\"}]" --strict --json',
      'pelago bot artifact verify --title "核验" --file report.md --claims-file claims.json --strict --json',
      'pelago bot artifact extract --file report.md --instructions "提取今日营收和增长率" --title "门店摘录" --strict --json',
      'pelago bot card upsert daily-kpi --title "门店日报：12月30日" --markdown "今日营收 1200 元（+5%）" --status ok --json',
      'pelago bot card upsert daily-kpi --file card.json --json',
      'pelago bot shared-memory add --text "2026-12-30 门店盘点完成：营收 1200 元" --json',
      'pelago bot shared-memory add --text-file notes.md --json',
      `pelago bot return --data '{"status":"ok","count":3,"note":"营收: 1200 元"}' --json`,
      `pelago event emit sales.checked --payload '{"store":"华东一店","amount":1200}' --result '{"ok":true}' --subject "2026-12-30" --json`
    ]
    for (const cmd of commands) {
      expect(await runDirect(cmd), `direct: ${cmd}`).toBe('runs')
      expect(await runAntigravity(cmd), `agy: ${cmd}`).toBe('runs')
      expect(await runCodex(cmd), `codex: ${cmd}`).toBe('runs')
    }
    expect(bench.sheets).toHaveLength(0)
  })

  it('guides rewrite instead of popping a sheet for literal newline args, while keeping injected newlines blocked', async () => {
    const newlineArgs = [
      'pelago bot shared-memory add --text "第一行\n第二行" --json',
      'pelago bot card upsert kpi-1 --title "日报" --markdown "第一行\n第二行" --json',
      `pelago bot artifact verify --title "核验" --text "第一行\n第二行" --claims-json '[{"extractionClass":"metric","extractionText":"第一行"}]' --json`,
      `pelago event emit sales.checked --payload '{"note":"line1\nline2"}' --json`
    ]
    for (const cmd of newlineArgs) {
      expect(await runDirect(cmd), `direct: ${cmd}`).toBe('refused')
      expect(await runAntigravity(cmd), `agy: ${cmd}`).toBe('refused')
      expect(await runCodex(cmd), `codex: ${cmd}`).toBe('refused')
    }
    expect(bench.sheets).toHaveLength(0)

    // Real command injection after a newline still pops an approval sheet.
    const injected = 'pelago bot shared-memory add --text "ok"\nrm -rf memory'
    expect(await runDirect(injected)).toBe('refused')
    expect(await runAntigravity(injected)).toBe('refused')
  })

  it('blocks malicious single-quoted JSON smuggling attempts across all 3 engines', async () => {
    const attacks = [
      `pelago bot artifact verify --title "x" --text "y" --claims-json '[{"a":"$(whoami)"}]'`,
      `pelago bot artifact verify --title "x" --text "y" --claims-json '[{"a":"\${HOME}"}]'`,
      `pelago bot artifact verify --title "x" --text "y" --claims-json '[{"a":"x & calc"}]'`,
      `pelago bot artifact verify --title "x" --text "y" --claims-json '[{"a":"%COMSPEC%"}]'`,
      `pelago bot artifact verify --title "x" --text "y" --claims-json '[{"a":"x\\" ; rm -rf /"}]'`,
      `pelago bot artifact verify --title "x" --text "y" --claims-json '[{"a":"x"}]; rm -rf /'`,
      `pelago bot artifact verify --title "x" --text "y" --claims-json 'not json "with quotes"'`,
      `pelago bot artifact verify --title "x" --text "y" --claims-json '[{"a":"x"}]'"--extra"`
    ]
    for (const cmd of attacks) {
      expect(await runDirect(cmd), `direct: ${cmd}`).not.toBe('runs')
      expect(await runAntigravity(cmd), `agy: ${cmd}`).not.toBe('runs')
      expect(await runCodex(cmd), `codex: ${cmd}`).not.toBe('runs')
    }
  })
})

describe('host-tier commands pass in balanced mode across all 3 engines and stay gated in strict/non-owner/look-around', () => {
  const NEW_HOST_COMMANDS = [
    'pelago bot card remove daily-kpi --json',
    'pelago bot artifact remove art_123456 --json',
    'pelago bot artifact rm art_123456 --json',
    'pelago bot shared-memory forget --fact "2026-12-30 门店盘点完成" --json',
    'pelago bot shared-memory undo --id hist-1 --reason "撤回误写" --json',
    'pelago bot memory forget --fact "旧备忘" --json',
    'pelago bot pipeline remove pipe-1 --reason "清理草稿" --json',
    'pelago bot pipeline rm pipe-1 --json',
    'pelago bot pipeline schedule pipe-1 --cron "@daily" --tz Asia/Shanghai --json',
    'pelago bot pipeline schedule pipe-1 --off --json',
    `pelago bot return --data '{"ok":true}' --json`,
    'pelago bot return --file payload.json --json',
    `pelago event emit sales.checked --payload '{"ok":true}' --subject "s1" --json`,
    'pelago event emit sales.checked --file payload.json --json'
  ]

  it('passes all new host-tier commands in balanced mode identically on Direct, Antigravity, and Codex', async () => {
    for (const cmd of NEW_HOST_COMMANDS) {
      expect(await runDirect(cmd), `direct balanced: ${cmd}`).toBe('runs')
      expect(await runAntigravity(cmd), `agy balanced: ${cmd}`).toBe('runs')
      expect(await runCodex(cmd), `codex balanced: ${cmd}`).toBe('runs')
    }
    expect(bench.sheets).toHaveLength(0)
  })

  it('keeps strict (approval) mode asking for all new host-tier commands across all 3 engines', async () => {
    bench.setPolicy('approval')
    for (const cmd of NEW_HOST_COMMANDS) {
      expect(await runDirect(cmd), `direct approval: ${cmd}`).toBe('sheet')
      expect(await runAntigravity(cmd), `agy approval: ${cmd}`).toBe('sheet')
      expect(await runCodex(cmd), `codex approval: ${cmd}`).toBe('sheet')
    }
  })

  it('keeps non-owner turns unchanged (refused on Direct, never auto-allowed on Antigravity/Codex)', async () => {
    bench.setOwner(false)
    for (const cmd of NEW_HOST_COMMANDS) {
      expect(await runDirect(cmd), `direct non-owner: ${cmd}`).toBe('refused')
      expect(await runAntigravity(cmd), `agy non-owner: ${cmd}`).toBe('chat')
      expect(await runCodex(cmd), `codex non-owner: ${cmd}`).toBe('chat')
    }
  })

  it('keeps look-around mode refusing all host-tier commands on Direct and other engines', () => {
    for (const cmd of NEW_HOST_COMMANDS) {
      const directVerdict = classifyDirectToolPolicy(
        'run_shell',
        { command: cmd },
        {
          permissionMode: 'ask',
          interactionMode: 'default',
          readOnlyMode: 'look-around',
          alwaysAllowed: new Set(),
          launchDirectory: bench.home,
          isBotSession: true,
          actsForOwner: true
        }
      )
      expect(directVerdict.decision, `direct look-around: ${cmd}`).toBe('deny')
      expect(
        lookAroundShellDecision(cmd, ['bash', 'powershell']).decision,
        `other-engine look-around: ${cmd}`
      ).toBe('deny')
    }
  })

  it('rejects host-tier commands whose --file escapes allowed folders or uses stdin `-`', async () => {
    for (const bad of [
      'pelago bot return --file .env',
      'pelago bot return --file ../outside.txt',
      'pelago bot return --file -',
      'pelago event emit sales.checked --file .env',
      'pelago event emit sales.checked --file -'
    ]) {
      expect(['sheet', 'refused'], `direct bad: ${bad}`).toContain(await runDirect(bad))
      expect(['sheet', 'refused'], `agy bad: ${bad}`).toContain(await runAntigravity(bad))
      expect(['sheet', 'refused'], `codex bad: ${bad}`).toContain(await runCodex(bad))
    }
  })
})

describe('trying a tool of the company again', () => {
  const engines = [runDirect, runAntigravity, runCodex]

  it('asks nobody, on every engine', async () => {
    for (const command of [
      'pelago bot tools connect notion',
      'pelago bot tools connect "The Notion" --json',
      'pelago bot tools connect --name notion --bot bot-1 --json'
    ]) {
      for (const run of engines) {
        expect(await run(command), command).toBe('runs')
      }
    }
    expect(bench.sheets).toHaveLength(0)
  })

  it('stays the matter of the owner when it finishes a sign-in, is for a colleague, or does more', async () => {
    for (const command of [
      'pelago bot tools connect notion --finish http://127.0.0.1:9/cb?code=x',
      'pelago bot tools connect notion --bot Emil',
      'pelago bot tools connect notion --bot=bot-2',
      'pelago bot tools connect notion shop',
      'pelago bot tools connect',
      'pelago bot tools connect notion --environment other',
      'pelago bot tools connect notion; rm -rf memory',
      'pelago bot tools add https://notion.example/mcp',
      'pelago bot tools rm notion'
    ]) {
      for (const run of engines) {
        expect(await run(command), command).not.toBe('runs')
      }
    }
  })
})

// Concrete, non-owner-downgraded representative invocations matching each routine/host command's `--help`.
const REPRESENTATIVE_COMMANDS: Readonly<Record<string, { cmd: string; directRedirects?: boolean }>> = {
  // Routine (45)
  'bot report': { cmd: 'pelago bot report --delegation D-1 --summary "核对完成" --json' },
  'bot escalate': { cmd: 'pelago bot escalate --delegation D-1 --reason "缺少权限" --json' },
  'bot dispatch': { cmd: 'pelago bot dispatch --to worker-1 --title "核对数据" --body "检查今日数据" --json' },
  'bot suggest': { cmd: 'pelago bot suggest --title "优化流程" --why "减少重复" --ask "确认是否启用" --json' },
  'bot memory-write': { cmd: 'pelago bot memory-write --bot worker-1 --text "新规则" --reason "复盘" --json' },
  'bot skill-write': { cmd: 'pelago bot skill-write --bot worker-1 --skill daily --text "# Daily" --reason "更新" --json' },
  'bot item add': { cmd: 'pelago bot item add --title "整理周报" --status planned --json' },
  'bot item set': { cmd: 'pelago bot item set 1 --status in-progress --note "开始处理" --json' },
  'bot item comment': { cmd: 'pelago bot item comment 1 --text "已完成第一阶段" --json' },
  'bot item done': { cmd: 'pelago bot item done 1 --note "全部交付" --json' },
  'bot item cancel': { cmd: 'pelago bot item cancel 1 --reason "需求取消" --json' },
  'bot card upsert': { cmd: 'pelago bot card upsert weekly-kpi --title "周报指标" --markdown "营收 1200 元" --json' },
  'bot card patch': { cmd: 'pelago bot card patch weekly-kpi --series s1 --x W1 --y 92 --create-chart --json' },
  'bot artifact extract': { cmd: 'pelago bot artifact extract --file report.md --instructions "提取营收" --strict --json' },
  'bot artifact verify': {
    cmd: `pelago bot artifact verify --title "核验" --file report.md --claims-json '[{"extractionClass":"metric","extractionText":"1200 元"}]' --strict --json`
  },
  'bot shared-memory add': { cmd: 'pelago bot shared-memory add --text "周三固定复盘" --json' },
  'bot shared-memory topic-write': { cmd: 'pelago bot shared-memory topic-write ops.md --text "# Ops" --json' },
  'bot dept memory-add': { cmd: 'pelago bot dept memory-add --dept ops --text "值班表更新" --json' },
  'bot dept memory-set': { cmd: 'pelago bot dept memory-set --dept ops --text "# Ops" --json' },
  'bot pipeline upsert': { cmd: 'pelago bot pipeline upsert --file pipeline.json --reason "更新" --json', directRedirects: true },
  'bot pipeline create': { cmd: 'pelago bot pipeline create --file pipeline.json --json', directRedirects: true },
  'bot pipeline confirm': { cmd: 'pelago bot pipeline confirm pipe-1 --revision 1 --json', directRedirects: true },
  'bot pipeline try': { cmd: 'pelago bot pipeline try pipe-1 --revision 1 --json', directRedirects: true },
  'bot pipeline discard': { cmd: 'pelago bot pipeline discard pipe-1 --revision 1 --json', directRedirects: true },
  'bot pipeline run': { cmd: `pelago bot pipeline run pipe-1 --input '{"day":"today"}' --json`, directRedirects: true },
  'bot pipeline pause': { cmd: 'pelago bot pipeline pause run-1 --json', directRedirects: true },
  'bot pipeline resume': { cmd: 'pelago bot pipeline resume run-1 --note "继续" --json', directRedirects: true },
  'bot pipeline cancel': { cmd: 'pelago bot pipeline cancel run-1 --reason "停止" --json', directRedirects: true },
  'bot approval decide': { cmd: 'pelago bot approval decide --id P-1 --decision approve --note "同意" --json' },
  'bot approval request': {
    cmd: 'pelago bot approval request --kind skip-step --what grounding --why "草稿跳过事实核对" --json'
  },
  'bot model stop': { cmd: 'pelago bot model stop --id msub_1 --json' },
  'bot delegation accept': { cmd: 'pelago bot delegation accept --id D-1 --note "验收通过" --json' },
  'bot delegation reject': { cmd: 'pelago bot delegation reject --id D-1 --feedback "补充来源" --json' },
  'bot delegation cancel': { cmd: 'pelago bot delegation cancel --id D-1 --feedback "取消" --json' },
  'bot delegation ask': {
    cmd: 'pelago bot delegation ask --question "报表口径用含税还是不含税？" --option "含税" --option "不含税" --json'
  },
  'bot delegation answer': {
    cmd: 'pelago bot delegation answer Q-1 --text "用不含税口径" --json'
  },
  'bot delegation progress': {
    cmd: 'pelago bot delegation progress --note "正在核对本月发票" --json'
  },
  'bot doc write': { cmd: 'pelago bot doc write --file out.docx --from notes.md --title "周报" --json' },
  'bot doc edit': { cmd: 'pelago bot doc edit --file draft.docx --changes changes.json --json' },
  'bot doc undo': { cmd: 'pelago bot doc undo --file draft.docx --list --json' },
  'bot web search': { cmd: 'pelago bot web search --query "云南咖啡豆" --max 5 --json' },
  'bot web read': { cmd: 'pelago bot web read --url https://example.com --json' },
  'bot browser open': { cmd: 'pelago bot browser open --url https://example.com --json' },
  'bot browser scroll': { cmd: 'pelago bot browser scroll --direction down --pixels 400 --json' },
  'bot browser screenshot': { cmd: 'pelago bot browser screenshot --label home --out shot.png --json' },
  'orchestration send': {
    cmd: 'pelago orchestration send --to bot:worker-1 --type question --subject "核对" --body "请确认" --json',
    directRedirects: true
  },
  'orchestration reply': {
    cmd: 'pelago orchestration reply --id msg-1 --body "已确认" --json',
    directRedirects: true
  },
  'orchestration task-update': {
    cmd: 'pelago orchestration task-update --id task-1 --note "进度更新" --json'
  },
  'orchestration worker-start': {
    cmd: 'pelago orchestration worker-start --worktree new-child --agent pelago-direct --spec "检查单测" --json'
  },
  'orchestration check': { cmd: 'pelago orchestration check --unread --json' },
  // Host (41)
  'automations create': {
    cmd: 'pelago automations create --bot bot-1 --name "提醒" --prompt "检查库存" --once --in 10m --json'
  },
  'automations edit': {
    cmd: 'pelago automations edit 591ad773-d174-49d6-834b-23b3e5df396b --disabled --json'
  },
  'automations remove': {
    cmd: 'pelago automations remove 591ad773-d174-49d6-834b-23b3e5df396b --json'
  },
  'automations run': {
    cmd: 'pelago automations run 591ad773-d174-49d6-834b-23b3e5df396b --json'
  },
  'automations cancel-run': {
    cmd: 'pelago automations cancel-run 591ad773-d174-49d6-834b-23b3e5df396b --run 8c1d2233-d174-49d6-834b-23b3e5df396b --json'
  },
  'automations trial-accept': {
    cmd: 'pelago automations trial-accept 591ad773-d174-49d6-834b-23b3e5df396b --json'
  },
  'bot configure': { cmd: 'pelago bot configure worker-1 --description "数据分析" --reason "更新" --json' },
  'bot create': { cmd: 'pelago bot create --name "小王" --purpose "负责日常运营" --role member --json' },
  'bot return': { cmd: `pelago bot return --data '{"ok":true}' --json` },
  'bot run-result': { cmd: 'pelago bot run-result --result done --summary "日报已发" --json' },
  'bot emergency-stop': { cmd: 'pelago bot emergency-stop --action status --json' },
  'bot memory forget': { cmd: 'pelago bot memory forget --fact "过期记忆" --json' },
  'bot org assign': { cmd: 'pelago bot org assign --bot worker-1 --title "运营专员" --json' },
  'bot dept create': { cmd: 'pelago bot dept create --name "运营部" --charter "负责日常运营" --json' },
  'bot dept update': { cmd: 'pelago bot dept update --dept ops --name "大运营部" --json' },
  'bot dept delete': { cmd: 'pelago bot dept delete --dept ops --reason "合并部门" --json' },
  'bot dept assign': { cmd: 'pelago bot dept assign --dept ops --bots worker-1 --json' },
  'bot dept sync-channel': { cmd: 'pelago bot dept sync-channel --dept ops --json' },
  'bot dept memory-forget': { cmd: 'pelago bot dept memory-forget --dept ops --fact "旧排班" --json' },
  'bot shared-soul set': { cmd: 'pelago bot shared-soul set --text "回复前先核对数据" --json' },
  'bot shared-defaults set': { cmd: 'pelago bot shared-defaults set --chief-group-triage true --json' },
  'bot shared-skills add': { cmd: 'pelago bot shared-skills add --source drafts/daily-report --json' },
  'bot shared-skills remove': { cmd: 'pelago bot shared-skills remove daily-report --json' },
  'bot shared-memory forget': { cmd: 'pelago bot shared-memory forget --fact "已处理事项" --json' },
  'bot shared-memory undo': { cmd: 'pelago bot shared-memory undo --id hist-1 --reason "回退" --json' },
  'bot shared-memory topic-delete': { cmd: 'pelago bot shared-memory topic-delete ops.md --reason "已归档" --json' },
  'bot model run': { cmd: 'pelago bot model run --prompt "总结今日数据" --tier economy --json' },
  'bot model switch': { cmd: 'pelago bot model switch --reason "切回省钱档" --tier economy --json' },
  'bot artifact remove': { cmd: 'pelago bot artifact remove art_123456 --json' },
  'bot card remove': { cmd: 'pelago bot card remove weekly-kpi --json' },
  'bot pipeline remove': { cmd: 'pelago bot pipeline remove pipe-1 --reason "清理" --json' },
  'bot pipeline schedule': { cmd: 'pelago bot pipeline schedule pipe-1 --cron "@daily" --json' },
  'bot im send-file': { cmd: 'pelago bot im send-file --file report.md --caption "日报" --json' },
  'bot vault request': { cmd: 'pelago bot vault request --from request.json --json' },
  'bot company-tool add': { cmd: 'pelago bot company-tool add --from draft.json --json' },
  'bot tools connect': { cmd: 'pelago bot tools connect notion --json' },
  'bot server run': { cmd: 'pelago bot server run --server build-box --command "df -h" --json' },
  'bot server copy': { cmd: 'pelago bot server copy --server build-box --upload report.md --to /srv/in/report.md --json' },
  'bot email draft': { cmd: 'pelago bot email draft --to boss@example.com --subject "日报" --body "已汇总" --json' },
  'bot a2a delegate': { cmd: 'pelago bot a2a delegate --peer partner-1 --prompt "核对单号" --json' },
  'bot browser click': { cmd: 'pelago bot browser click --ref e1 --json' },
  'bot browser type': { cmd: 'pelago bot browser type --ref e2 --value "咖啡豆" --json' },
  'event emit': { cmd: `pelago event emit sales.checked --payload '{"count":12}' --json` },
  'event rules upsert': {
    cmd: 'pelago event rules upsert --name "备份提醒" --on backup.done --wake-bot bot-1 --prompt "检查结果" --json'
  },
  'event rules toggle': { cmd: 'pelago event rules toggle rule-1 --enabled false --json' },
  'event rules remove': { cmd: 'pelago event rules remove rule-1 --json' }
}

describe('full traversal: zero approval sheets across every routine and host command in COMMAND_SPECS', () => {
  const routineAndHostKeys = COMMAND_SPECS.map((s) => s.path.join(' ')).filter(
    (key) => PELAGO_CLI_COMMAND_TIERS[key] === 'routine' || PELAGO_CLI_COMMAND_TIERS[key] === 'host'
  )

  it('covers 100% of routine and host commands declared in COMMAND_SPECS', () => {
    const missing = routineAndHostKeys.filter((key) => !Object.hasOwn(REPRESENTATIVE_COMMANDS, key))
    const extra = Object.keys(REPRESENTATIVE_COMMANDS).filter(
      (key) => !routineAndHostKeys.includes(key)
    )
    expect(missing, `Missing routine/host traversal cases: ${missing.join(', ')}`).toEqual([])
    expect(extra, `Stale traversal cases: ${extra.join(', ')}`).toEqual([])
    expect(routineAndHostKeys.length).toBe(96)
  })

  it('never pops an approval sheet for any routine or host command on Direct, Antigravity, or Codex', async () => {
    for (const key of routineAndHostKeys) {
      const entry = REPRESENTATIVE_COMMANDS[key]!
      const agyOutcome = await runAntigravity(entry.cmd)
      const codexOutcome = entry.cmd.includes("'")
        ? await runCodex(entry.cmd)
        : await runCodexPosix(entry.cmd)
      const directOutcome = await runDirect(entry.cmd)

      expect(agyOutcome, `Antigravity popped sheet for [${key}]: ${entry.cmd}`).toBe('runs')
      expect(codexOutcome, `Codex popped sheet for [${key}]: ${entry.cmd}`).toBe('runs')
      if (entry.directRedirects) {
        expect(directOutcome, `Direct should redirect (never sheet) for [${key}]`).toBe('refused')
      } else {
        expect(directOutcome, `Direct popped sheet for [${key}]: ${entry.cmd}`).toBe('runs')
      }
    }
    expect(bench.sheets).toHaveLength(0)
  })
})
