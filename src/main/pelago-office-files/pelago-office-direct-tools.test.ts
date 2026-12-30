import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCompactToolController } from '../pelago-direct/pelago-direct-compact-tools'
import { classifyExecutionGovernanceGate } from '../pelago-direct/pelago-direct-governance-policy'
import { PelagoDirectPromptRegistry } from '../pelago-direct/pelago-direct-prompt-registry'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import {
  classifyDirectToolPolicy,
  toolsForDirectMode
} from '../pelago-direct/pelago-direct-tool-policy'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { buildPreApprovalFileDiffPreview } from '../pelago-direct/pelago-direct-tool-exec-audit-preview'
import { healDirectToolCall } from '../pelago-direct/pelago-direct-tool-schema-repair'

const folders: string[] = []
function makeFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'pelago-office-'))
  folders.push(folder)
  return folder
}
afterEach(() => {
  while (folders.length > 0) {
    rmSync(folders.pop()!, { recursive: true, force: true })
  }
})

const SHEETS = [
  {
    name: 'Sales',
    rows: [
      ['Shop', 'Sales'],
      ['North', 120],
      ['Total', '=SUM(B2:B2)']
    ]
  }
]
const TOOLS = [
  ['create_document', 'a.docx', { markdown: '# Hi' }],
  ['create_spreadsheet', 'a.xlsx', { sheets: SHEETS }]
] as const
const APPROVAL_TOOLS = [
  ['create_document', 'a.docx', { markdown: '# Hi' }, 'Write'],
  ['edit_document', 'a.docx', { changes: [{ replace: 'Hi', with: 'Hello' }] }, 'Edit'],
  ['create_spreadsheet', 'a.xlsx', { sheets: SHEETS }, 'Write']
] as const

describe('create_document and create_spreadsheet', () => {
  it('write files that read_file can read, in new folders, and replace them', async () => {
    const ctx = { launchDirectory: makeFolder(), sessionId: 'office-1' }
    const made = await executeDirectSandboxedTool(
      'create_document',
      { path: 'out/每日清单.docx', markdown: '# 清单\n\n- [ ] 开灯\n\n[x](file:///a)' },
      ctx
    )
    expect(made).toMatchObject({ isError: false })
    expect(made.text).toContain('Created the Word document out/每日清单.docx')
    expect(made.text).toContain('1 link became plain text')
    const read = await executeDirectSandboxedTool('read_file', { path: 'out/每日清单.docx' }, ctx)
    expect(read.text).toContain('开灯')

    const sheet = { path: 'out/b.xlsx', sheets: SHEETS }
    expect((await executeDirectSandboxedTool('create_spreadsheet', sheet, ctx)).text).toMatch(
      /^Created the Excel workbook out\/b\.xlsx .*"Sales" 3 rows x 2 columns.*\nCalculated values.*\nB3 \[Total\] = 120/
    )
    expect((await executeDirectSandboxedTool('create_spreadsheet', sheet, ctx)).text).toMatch(
      /^Replaced/
    )
    expect(
      (await executeDirectSandboxedTool('read_file', { path: 'out/b.xlsx' }, ctx)).text
    ).toContain('Total\t120')
    expect(readdirSync(join(ctx.launchDirectory, 'out')).toSorted()).toEqual(
      ['b.xlsx', '每日清单.docx'].toSorted()
    )
  })

  it('warns about errors and about amounts sent as text', async () => {
    const out = await executeDirectSandboxedTool(
      'create_spreadsheet',
      {
        path: 'a.xlsx',
        sheets: [
          {
            name: 'S',
            rows: [
              ['a', 'b'],
              ['x', '5'],
              ['sum', '=SUM(B2)', '=1/0']
            ]
          }
        ]
      },
      { launchDirectory: makeFolder(), sessionId: 'office-2' }
    )
    expect(out.isError).toBe(false)
    expect(out.text).toContain('1 formula gives an error: S!C3 #DIV/0!')
    expect(out.text).toContain('numbers as text, which the formulas leave out: S!B2')
  })

  it('refuse other file types, links, protected places and places outside', async () => {
    const root = makeFolder()
    const elsewhere = makeFolder()
    symlinkSync(elsewhere, join(root, 'link'), 'junction')
    mkdirSync(join(root, '.git'))
    const ctx = { launchDirectory: root, sessionId: 'office-3' }
    for (const [tool, name, args] of TOOLS) {
      for (const path of [
        'a.txt',
        'a.docm',
        'a',
        '',
        `../${name}`,
        join(elsewhere, name),
        `link/${name}`,
        `.git/hooks/${name}`
      ]) {
        const out = await executeDirectSandboxedTool(tool, { ...args, path }, ctx)
        expect([path, out.isError]).toEqual([path, true])
      }
    }
    expect(readdirSync(elsewhere)).toEqual([])
    expect(readdirSync(root).toSorted()).toEqual(['.git', 'link'])
  })

  it('leave the old file alone when the content is refused', async () => {
    const root = makeFolder()
    writeFileSync(join(root, 'a.xlsx'), 'old')
    const out = await executeDirectSandboxedTool(
      'create_spreadsheet',
      { path: 'a.xlsx', sheets: [{ name: 'S', rows: [['=WEBSERVICE("https://example.com")']] }] },
      { launchDirectory: root, sessionId: 'office-4' }
    )
    expect(out).toMatchObject({ isError: true })
    expect(readFileSync(join(root, 'a.xlsx'), 'utf8')).toBe('old')
  })

  it('are what write_file points to for an Office name', async () => {
    const ctx = { launchDirectory: makeFolder(), sessionId: 'office-5' }
    const out = await executeDirectSandboxedTool(
      'write_file',
      { path: 'a.XLSX', content: 'a,b' },
      ctx
    )
    expect(out.isError).toBe(true)
    expect(out.text).toContain('create_spreadsheet')
    expect(existsSync(join(ctx.launchDirectory, 'a.XLSX'))).toBe(false)
  })
})

describe('approval', () => {
  const HOME = 'C:/Users/owner/.orca/bots/secretary'
  type PolicyContext = Parameters<typeof classifyDirectToolPolicy>[2]
  function verdict(tool: string, args: Record<string, unknown>, over: Partial<PolicyContext> = {}) {
    return classifyDirectToolPolicy(tool, args, {
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      isBotSession: true,
      actsForOwner: true,
      launchDirectory: HOME,
      ...over
    })
  }

  it.each(APPROVAL_TOOLS)('%s asks exactly when write_file asks', (tool, name, args, verb) => {
    const paths = [
      name,
      `drafts/${name}`,
      `${HOME}/${name}`,
      `C:/work/${name}`,
      `../other/${name}`,
      `.git/${name}`
    ]
    const situations: Partial<PolicyContext>[] = [
      {},
      { actsForOwner: false },
      { isBotSession: false },
      { launchDirectory: 'C:/work/project' },
      { interactionMode: 'plan' },
      { interactionMode: 'ask' },
      { readOnlyMode: 'look-around' },
      { readOnlyMode: 'reply-only' },
      { permissionMode: 'accept-edits' },
      { isAuthorizedSharedDeliverableWrite: true }
    ]
    for (const path of paths) {
      for (const over of situations) {
        expect([path, over, verdict(tool, { ...args, path }, over).decision]).toEqual([
          path,
          over,
          verdict('write_file', { path, content: 'x' }, over).decision
        ])
      }
    }
    expect(verdict(tool, { ...args, path: name }).decision).toBe('allow')
    expect(verdict(tool, { ...args, path: `C:/work/${name}` })).toMatchObject({
      decision: 'ask',
      title: `${verb} file: C:/work/${name}`
    })
    expect(verdict(tool, { ...args, path: name }, { interactionMode: 'plan' }).decision).toBe(
      'deny'
    )
  })

  it.each(APPROVAL_TOOLS)('%s passes the company rules like write_file', (tool, name, args, verb) => {
    const gate = (toolName: string, over: object) =>
      classifyExecutionGovernanceGate({
        toolName,
        args: { ...args, content: 'x', path: name },
        governancePolicy: 'balanced',
        permissionMode: 'ask',
        isCompanyBot: true,
        isStructuredWorkerSession: false,
        actsForOwner: true,
        isAuthorizedSharedDeliverableWrite: false,
        ...over
      })
    expect(gate(tool, {})).toEqual({ mode: 'pass' })
    expect(gate(tool, { governancePolicy: 'approval' })).toMatchObject({
      mode: 'governance_proposal',
      action: 'exec.file_write',
      summary: `${verb} file ${name}`
    })
    expect(gate(tool, { actsForOwner: false }).mode).toBe('deny')
  })

  it('shows the content to whoever has to approve', async () => {
    const [document, editedDoc, workbook] = await Promise.all([
      buildPreApprovalFileDiffPreview('create_document', { markdown: '# Hi' }, '/x/a.docx', 'a.docx'),
      buildPreApprovalFileDiffPreview(
        'edit_document',
        { path: 'a.docx', changes: [{ replace: 'Hi', with: 'Hello' }, { picture: 1, width: '7cm' }] },
        '/x/a.docx',
        'a.docx'
      ),
      buildPreApprovalFileDiffPreview('create_spreadsheet', { sheets: SHEETS }, '/x/a.xlsx', 'a.xlsx')
    ])
    expect(document).toContain('+# Hi')
    expect(editedDoc).toContain('+1. Replace "Hi" -> "Hello"')
    expect(editedDoc).toContain('+2. Picture 1: width=7cm')
    expect(workbook).toContain('+North\t120')
  })

  it.each(TOOLS)('%s is snapshotted and recorded for undo', async (tool, name, args) => {
    const root = makeFolder()
    writeFileSync(join(root, name), 'old')
    const before = { existed: true }
    const governance = {
      isBotActive: () => true,
      capturePreFileSnapshot: vi.fn(async () => before),
      recordFileAudit: vi.fn(async () => undefined)
    }
    const notifyWorkspaceFileChanged = vi.fn()
    const result = await dispatchDirectToolCall(
      { callId: 'c1', name: tool, argsJson: JSON.stringify({ ...args, path: name }) },
      {
        sessionId: `office-audit-${tool}`,
        agent: 'pelago-direct',
        botId: 'secretary',
        launchDirectory: root,
        turnScope: { kind: 'turn', turnItemId: 't-1' },
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set<string>(),
        secrets: [],
        prompts: new PelagoDirectPromptRegistry(),
        sink: { appendItem: vi.fn(), publish: vi.fn() } as never,
        signal: new AbortController().signal,
        isBotHomeSession: true,
        actsForOwner: true,
        pelagoDirectCollab: {
          readGovernancePolicy: async () => 'balanced',
          executionGovernance: governance,
          notifyWorkspaceFileChanged
        } as never
      }
    )
    expect(result).toMatchObject({ kind: 'result', part: { isError: false } })
    expect(governance.capturePreFileSnapshot).toHaveBeenCalledTimes(1)
    expect(governance.recordFileAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'exec.file_write',
        op: 'overwrite',
        displayPath: name,
        before
      })
    )
    expect(notifyWorkspaceFileChanged).toHaveBeenCalledWith(expect.objectContaining({ path: name }))
  })
})

describe('finding the tools', () => {
  const full = toolsForDirectMode(null, 'default')

  it('has them ready in compact mode, with the whole contract', () => {
    const active = createCompactToolController(full).getActiveTools()
    const workbook = active.find((tool) => tool.name === 'create_spreadsheet')!
    expect(active.some((tool) => tool.name === 'create_document')).toBe(true)
    expect(workbook.description).toMatch(/Excel.*no Python/)
    expect(JSON.stringify(workbook.inputSchema)).toContain('number_formats')
  })

  it.each([
    ['spreadsheet xlsx excel create table', 'create_spreadsheet'],
    ['python openpyxl make excel', 'create_spreadsheet'],
    ['\u751f\u6210Excel\u8868\u683c', 'create_spreadsheet'],
    ['write a word file', 'create_document'],
    ['\u5236\u4f5c Word \u6587\u6863', 'create_document']
  ])('answers the search %s', (query, tool) => {
    const found = createCompactToolController(full).expand({ query })
    expect([...found.alreadyActive, ...found.activated]).toContain(tool)
    expect(found.text).toContain(tool)
  })

  it('enables the slide tools for their Chinese name, and nothing for a password', () => {
    expect(
      createCompactToolController(full).expand({ query: '\u505a\u5e7b\u706f\u7247' }).activated
    ).toEqual(['generate_presentation', 'edit_presentation'])
    expect(
      createCompactToolController(full).expand({ query: 'reset password xyz' }).alreadyActive
    ).toEqual([])
  })

  it('understands usual slips in the name and the arguments', () => {
    const healed = healDirectToolCall(
      {
        name: 'create_excel',
        argsJson: JSON.stringify({ path: 'a.xlsx', sheets: JSON.stringify(SHEETS) })
      },
      full
    )
    expect(healed.name).toBe('create_spreadsheet')
    expect(healed.args?.sheets).toEqual(SHEETS)
    expect(
      healDirectToolCall(
        { name: 'create_document', argsJson: JSON.stringify({ path: 'a.docx', content: '# Hi' }) },
        full
      ).args
    ).toEqual({ path: 'a.docx', markdown: '# Hi' })
    expect(
      healDirectToolCall(
        { name: 'edit_excel', argsJson: JSON.stringify({ path: 'a.xlsx', changes: '[{"cell":"A1","value":1}]' }) },
        full
      )
    ).toMatchObject({ name: 'edit_spreadsheet', args: { path: 'a.xlsx', changes: [{ cell: 'A1', value: 1 }] } })
  })
})

describe('edit_spreadsheet direct tool', () => {
  it('edits in-place and with save_as, supports readonlyAllowedDirs + save_as, and refuses bad paths/extensions', async () => {
    const root = makeFolder()
    const readonlyDir = makeFolder()
    const ctx = { launchDirectory: root, sessionId: 'office-edit-1', readonlyAllowedDirs: [readonlyDir] }
    const created = await executeDirectSandboxedTool(
      'create_spreadsheet',
      { path: 'book.xlsx', sheets: SHEETS },
      ctx
    )
    expect(created.isError).toBe(false)

    // In-place edit updates file and recalculates formula.
    const updated = await executeDirectSandboxedTool(
      'edit_spreadsheet',
      { path: 'book.xlsx', changes: [{ cell: 'B2', value: 250 }] },
      ctx
    )
    expect(updated.isError).toBe(false)
    expect(updated.text).toContain('Updated the Excel workbook book.xlsx')
    expect(updated.text).toContain('B3 [Total] = 250')
    expect((await executeDirectSandboxedTool('read_file', { path: 'book.xlsx' }, ctx)).text).toContain('Total\t250')

    // save_as preserves original untouched and writes new copy.
    const copyBytesBefore = readFileSync(join(root, 'book.xlsx'))
    const savedAs = await executeDirectSandboxedTool(
      'edit_spreadsheet',
      { path: 'book.xlsx', save_as: 'out/book-v2.xlsx', changes: [{ append_rows: [['South', 150]] }] },
      ctx
    )
    expect(savedAs.isError).toBe(false)
    expect(savedAs.text).toContain('Saved edited Excel workbook to out/book-v2.xlsx')
    expect(savedAs.text).toContain('B4 [Total] = 400')
    expect(Buffer.compare(readFileSync(join(root, 'book.xlsx')), copyBytesBefore)).toBe(0)

    // Read from readonlyAllowedDirs + save_as inside workspace works cleanly.
    writeFileSync(join(readonlyDir, 'src.xlsx'), copyBytesBefore)
    const fromRo = await executeDirectSandboxedTool(
      'edit_spreadsheet',
      { path: join(readonlyDir, 'src.xlsx'), save_as: 'copy.xlsx', changes: [{ cell: 'B2', value: 999 }] },
      ctx
    )
    expect(fromRo.isError).toBe(false)
    expect(fromRo.text).toContain('999')

    // Refuses .xlsm, missing files, outside paths, and bad save_as extensions.
    for (const badArgs of [
      { path: 'book.xlsm', changes: [{ cell: 'A1', value: 1 }] },
      { path: 'missing.xlsx', changes: [{ cell: 'A1', value: 1 }] },
      { path: 'book.xlsx', save_as: '../escape.xlsx', changes: [{ cell: 'A1', value: 1 }] },
      { path: 'book.xlsx', save_as: 'bad.xlsm', changes: [{ cell: 'A1', value: 1 }] }
    ]) {
      expect((await executeDirectSandboxedTool('edit_spreadsheet', badArgs, ctx)).isError).toBe(true)
    }
  })

  it('matches write_file approval policy (targeting save_as when given), snapshots target for undo, and is searchable', async () => {
    const HOME = 'C:/Users/owner/.orca/bots/secretary'
    const baseCtx = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      isBotSession: true,
      actsForOwner: true,
      launchDirectory: HOME
    }
    expect(
      classifyDirectToolPolicy('edit_spreadsheet', { path: 'a.xlsx', changes: [{ cell: 'A1', value: 1 }] }, baseCtx).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy('edit_spreadsheet', { path: 'a.xlsx', save_as: 'C:/work/out.xlsx', changes: [] }, baseCtx)
    ).toMatchObject({ decision: 'ask', title: 'Edit file: C:/work/out.xlsx' })
    expect(
      classifyDirectToolPolicy('edit_spreadsheet', { path: 'a.xlsx', changes: [] }, { ...baseCtx, interactionMode: 'plan' }).decision
    ).toBe('deny')

    const preview = await buildPreApprovalFileDiffPreview(
      'edit_spreadsheet',
      { path: 'a.xlsx', save_as: 'b.xlsx', changes: [{ cell: 'C5', value: 42 }] },
      '/x/b.xlsx',
      'b.xlsx'
    )
    expect(preview).toContain('Edit a.xlsx -> b.xlsx')
    expect(preview).toContain('"C5"')

    const root = makeFolder()
    await executeDirectSandboxedTool('create_spreadsheet', { path: 'a.xlsx', sheets: SHEETS }, { launchDirectory: root, sessionId: 's-init' })
    const before = { existed: true }
    const governance = {
      isBotActive: () => true,
      capturePreFileSnapshot: vi.fn(async () => before),
      recordFileAudit: vi.fn(async () => undefined)
    }
    const notifyWorkspaceFileChanged = vi.fn()
    const dispatched = await dispatchDirectToolCall(
      { callId: 'ce1', name: 'edit_spreadsheet', argsJson: JSON.stringify({ path: 'a.xlsx', changes: [{ cell: 'B2', value: 300 }] }) },
      {
        sessionId: 'office-edit-audit',
        agent: 'pelago-direct',
        botId: 'secretary',
        launchDirectory: root,
        turnScope: { kind: 'turn', turnItemId: 't-e1' },
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set<string>(),
        secrets: [],
        prompts: new PelagoDirectPromptRegistry(),
        sink: { appendItem: vi.fn(), publish: vi.fn() } as never,
        signal: new AbortController().signal,
        isBotHomeSession: true,
        actsForOwner: true,
        pelagoDirectCollab: {
          readGovernancePolicy: async () => 'balanced',
          executionGovernance: governance,
          notifyWorkspaceFileChanged
        } as never
      }
    )
    expect(dispatched).toMatchObject({ kind: 'result', part: { isError: false } })
    expect(governance.capturePreFileSnapshot).toHaveBeenCalledTimes(1)
    expect(governance.recordFileAudit).toHaveBeenCalledWith(expect.objectContaining({ displayPath: 'a.xlsx', before }))
    expect(notifyWorkspaceFileChanged).toHaveBeenCalledWith(expect.objectContaining({ path: 'a.xlsx' }))

    const full = toolsForDirectMode(null, 'default')
    expect(createCompactToolController(full).getActiveTools().some((t) => t.name === 'edit_spreadsheet')).toBe(true)
    expect(createCompactToolController(full).expand({ query: '\u4fee\u6539Excel\u8868\u683c' }).alreadyActive).toContain('edit_spreadsheet')
  })
})
