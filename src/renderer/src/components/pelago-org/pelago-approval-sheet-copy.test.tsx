// @vitest-environment happy-dom
// Trilingual copy snapshots, 4-line sheet structure, collapsed raw command, and legacy sheet compatibility.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import pelagoEn from '../../../../shared/i18n/pelago-en.json'
import pelagoZhHant from '../../../../shared/i18n/pelago-zh-Hant.json'
import pelagoZh from '../../../../shared/i18n/pelago-zh.json'
import {
  PELAGO_APPROVAL_BOUNDARIES,
  type PelagoApprovalBoundary,
  type PelagoApprovalBoundaryDetail
} from '../../../../shared/ztc-bots/pelago-approval-boundary'
import {
  formatApprovalFourLinesForLocale,
  type ApprovalCopyLocale
} from '../../../../shared/ztc-bots/pelago-approval-boundary-copy'
import { BOUNDARY_HEADLINE_WORDS, BOUNDARY_SHEET_WORDS } from '../../../../shared/ztc-bots/pelago-approval-boundary-words'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { describeWebFormEntries } from '../../../../shared/ztc-bots/pelago-web-form-entries'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { sensitiveReadProposal } from './pelago-approval-fixture'

const FORBIDDEN_TITLES = [
  'wants to run a command',
  '想运行一条命令',
  '想執行一條命令',
  'Orca',
  'Magpie',
  'Model Fabric',
  '模型织网',
  '模型织物'
]

function makeBoundaryProposal(input: {
  boundary: PelagoApprovalBoundary
  boundaryDetail: PelagoApprovalBoundaryDetail
  boundaryTarget?: string
  matterTitle?: string
  matterScope?: string
  command?: string
  purpose?: string
  cwd?: string
}): PelagoGovernanceProposalRecord {
  return sensitiveReadProposal({
    proposalId: 'P-bnd-1',
    actorBotName: 'Ops Lead',
    action: 'exec.shell',
    targetId: input.boundaryTarget ?? 'target',
    summary: 'Backend summary',
    reason: 'Backend impact',
    payloadJson: JSON.stringify({
      kind: 'exec_approval',
      action: 'exec.shell',
      toolName: 'run_shell',
      command: input.command ?? 'git push origin main',
      cwd: input.cwd ?? '/work/site',
      ...(input.purpose ? { purpose: input.purpose } : {}),
      irreversible: true,
      boundary: input.boundary,
      ...(input.boundaryTarget ? { boundaryTarget: input.boundaryTarget } : {}),
      boundaryDetail: input.boundaryDetail,
      ...(input.matterTitle ? { matterTitle: input.matterTitle } : {}),
      ...(input.matterScope ? { matterScope: input.matterScope } : {})
    })
  })
}

function lookupCatalog(catalog: Record<string, unknown>, key: string): string | undefined {
  let cur: unknown = catalog
  for (const part of key.split('.')) {
    cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[part] : undefined
  }
  return typeof cur === 'string' ? cur : undefined
}

afterEach(cleanup)

describe('4-line approval sheet across Desktop UI, Manager prompt, IM Bridge, and Owner notice', () => {
  it('renders fixed 4 lines in Desktop UI, hides raw command by default, and reveals it under Inspect', () => {
    const proposal = makeBoundaryProposal({
      boundary: 'outward',
      boundaryTarget: 'github.com/acme/site',
      boundaryDetail: { actionKind: 'git_push', target: 'github.com/acme/site', branch: 'main', fileCount: 3 },
      matterTitle: 'Release landing page',
      matterScope: 'outward',
      command: 'git push origin main',
      purpose: 'Publish the approved landing page changes'
    })
    const { container } = render(
      <PelagoApprovalRequestRow
        item={proposal}
        taskTitle="Release landing page"
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    const text = container.textContent ?? ''
    expect(screen.getByText('Ops Lead wants to publish or send something outside the company')).toBeTruthy()
    expect(text).toContain('Who')
    expect(text).toContain('Ops Lead')
    expect(text).toContain('For')
    expect(text).toContain('Release landing page')
    expect(text).toContain('Wants to cross')
    expect(text).toContain('Push 3 files to github.com/acme/site (main)')
    expect(text).toContain("Employee's reason")
    expect(text).toContain('Employee says: Publish the approved landing page changes')
    expect(text).toContain('Once approved, pushing to github.com/acme/site (main) again in this matter will not ask.')
    // Raw command is collapsed by default.
    expect(container.querySelector('pre')).toBeNull()
    expect(text).not.toContain('git push origin main')
    for (const forbidden of FORBIDDEN_TITLES) {
      expect(text).not.toContain(forbidden)
    }
    // Clicking Inspect reveals Original command and folder.
    fireEvent.click(screen.getByRole('button', { name: /Inspect/i }))
    expect(container.querySelector('[data-pelago-approval-details] pre')?.textContent).toBe('git push origin main')
    expect(container.textContent).toContain('/work/site')
  })

  it('lists what a web form holds without opening the details', () => {
    const proposal = sensitiveReadProposal({
      proposalId: 'P-form-1',
      actorBotName: 'Ops Lead',
      action: 'exec.browser_action',
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        action: 'exec.browser_action',
        toolName: 'browser_click',
        argsPreview: `Click [e13] button "Submit"\nURL: https://example.com/form${describeWebFormEntries([
          { label: 'Name', value: 'Lin' },
          { label: 'Message', value: 'Two boxes, please.' }
        ])}`,
        irreversible: true,
        boundary: 'outward',
        boundaryDetail: { actionKind: 'browser_act', target: 'example.com (Submit)' }
      })
    })
    const { container } = render(
      <PelagoApprovalRequestRow
        item={proposal}
        taskTitle={null}
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    const entries = container.querySelectorAll('[data-pelago-approval-filled-in] li')
    expect([...entries].map((entry) => entry.textContent)).toEqual(['Name: Lin', 'Message: Two boxes, please.'])
  })

  it('shows server change wording instead of outside_tool and states "This time only." for standalone approvals', () => {
    const serverProposal = sensitiveReadProposal({
      proposalId: 'P-srv-1',
      actorBotName: 'Ops Lead',
      action: 'exec.server',
      targetId: 'prod-web',
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        action: 'exec.server',
        toolName: 'server_run',
        command: 'systemctl restart app',
        irreversible: true,
        boundaryTarget: 'prod-web',
        boundaryDetail: { actionKind: 'server_change', target: 'prod-web' },
        matterScope: 'server',
        matterTitle: 'Restart web server'
      })
    })
    const srv = render(
      <PelagoApprovalRequestRow
        item={serverProposal}
        taskTitle="Restart web server"
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    expect(srv.container.textContent).toContain('Make changes on server prod-web')
    expect(srv.container.textContent).not.toContain('outside its permissions')
    cleanup()

    const standalone = makeBoundaryProposal({
      boundary: 'unclear',
      boundaryDetail: { actionKind: 'unclear' },
      matterTitle: 'Risky step',
      command: 'eval "$X"'
    })
    const oneShot = render(
      <PelagoApprovalRequestRow
        item={standalone}
        taskTitle="Risky step"
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    expect(oneShot.container.textContent).toContain('Approval covers')
    expect(oneShot.container.textContent).toContain('This time only.')
  })

  it('produces exact trilingual snapshots for every boundary kind without forbidden titles', () => {
    const samples: Record<PelagoApprovalBoundary, PelagoApprovalBoundaryDetail> = {
      outward: { actionKind: 'git_push', target: 'github.com/acme/site', branch: 'main', fileCount: 3 },
      lasting_delete: { actionKind: 'lasting_delete', target: 'build/out' },
      outside_folder: { actionKind: 'outside_folder_read', target: '/Users/boss/Reports' },
      outside_tool: { actionKind: 'outside_tool', target: 'shop-orders/list_orders' },
      system: { actionKind: 'install_package', target: 'dayjs' },
      secret: { actionKind: 'secret_read', target: '.env' },
      skip_step: { actionKind: 'skip_step', target: 'QA sign-off' },
      unclear: { actionKind: 'unclear' }
    }
    const locales: ApprovalCopyLocale[] = ['en', 'zh', 'zh-Hant']
    const snapshots: Record<string, Record<string, unknown>> = {}
    for (const locale of locales) {
      snapshots[locale] = {}
      for (const boundary of PELAGO_APPROVAL_BOUNDARIES) {
        const lines = formatApprovalFourLinesForLocale(
          {
            actorName: 'Ops Lead',
            payload: {
              boundary,
              boundaryTarget: samples[boundary].target,
              boundaryDetail: samples[boundary],
              matterTitle: 'Q4 Launch',
              purpose: 'Finish launch checklist'
            }
          },
          locale
        )
        expect(lines, `${locale}:${boundary}`).not.toBeNull()
        const combined = JSON.stringify(lines)
        for (const forbidden of FORBIDDEN_TITLES) {
          expect(combined, `${locale}:${boundary}`).not.toContain(forbidden)
        }
        snapshots[locale]![boundary] = lines
      }
    }
    expect(snapshots).toMatchInlineSnapshot(`
      {
        "en": {
          "lasting_delete": {
            "crossing": "Delete or change: build/out",
            "crossingLabel": "Wants to cross",
            "hasEmployeeReason": true,
            "headline": "Ops Lead wants to delete or change what belongs to others or cannot be brought back",
            "matter": "Q4 Launch",
            "matterLabel": "For",
            "reason": "Employee says: Finish launch checklist",
            "reasonLabel": "Employee's reason",
            "scope": "This time only.",
            "scopeLabel": "Approval covers",
            "who": "Ops Lead",
            "whoLabel": "Who",
          },
          "outside_folder": {
            "crossing": "View outside workspace (read-only): /Users/boss/Reports",
            "crossingLabel": "Wants to cross",
            "hasEmployeeReason": true,
            "headline": "Ops Lead wants to use a folder it was not given",
            "matter": "Q4 Launch",
            "matterLabel": "For",
            "reason": "Employee says: Finish launch checklist",
            "reasonLabel": "Employee's reason",
            "scope": "This time only.",
            "scopeLabel": "Approval covers",
            "who": "Ops Lead",
            "whoLabel": "Who",
          },
          "outside_tool": {
            "crossing": "Use tool outside permissions: shop-orders/list_orders",
            "crossingLabel": "Wants to cross",
            "hasEmployeeReason": true,
            "headline": "Ops Lead wants to use a tool or right it was not given",
            "matter": "Q4 Launch",
            "matterLabel": "For",
            "reason": "Employee says: Finish launch checklist",
            "reasonLabel": "Employee's reason",
            "scope": "This time only.",
            "scopeLabel": "Approval covers",
            "who": "Ops Lead",
            "whoLabel": "Who",
          },
          "outward": {
            "crossing": "Push 3 files to github.com/acme/site (main)",
            "crossingLabel": "Wants to cross",
            "hasEmployeeReason": true,
            "headline": "Ops Lead wants to publish or send something outside the company",
            "matter": "Q4 Launch",
            "matterLabel": "For",
            "reason": "Employee says: Finish launch checklist",
            "reasonLabel": "Employee's reason",
            "scope": "This time only.",
            "scopeLabel": "Approval covers",
            "who": "Ops Lead",
            "whoLabel": "Who",
          },
          "secret": {
            "crossing": "Read protected sensitive data: .env",
            "crossingLabel": "Wants to cross",
            "hasEmployeeReason": true,
            "headline": "Ops Lead wants to read protected sensitive data",
            "matter": "Q4 Launch",
            "matterLabel": "For",
            "reason": "Employee says: Finish launch checklist",
            "reasonLabel": "Employee's reason",
            "scope": "This time only.",
            "scopeLabel": "Approval covers",
            "who": "Ops Lead",
            "whoLabel": "Who",
          },
          "skip_step": {
            "crossing": "Skip required step: QA sign-off",
            "crossingLabel": "Wants to cross",
            "hasEmployeeReason": true,
            "headline": "Ops Lead wants to skip a required step",
            "matter": "Q4 Launch",
            "matterLabel": "For",
            "reason": "Employee says: Finish launch checklist",
            "reasonLabel": "Employee's reason",
            "scope": "This time only.",
            "scopeLabel": "Approval covers",
            "who": "Ops Lead",
            "whoLabel": "Who",
          },
          "system": {
            "crossing": "Install software package: dayjs",
            "crossingLabel": "Wants to cross",
            "hasEmployeeReason": true,
            "headline": "Ops Lead wants to install software or change system settings",
            "matter": "Q4 Launch",
            "matterLabel": "For",
            "reason": "Employee says: Finish launch checklist",
            "reasonLabel": "Employee's reason",
            "scope": "This time only.",
            "scopeLabel": "Approval covers",
            "who": "Ops Lead",
            "whoLabel": "Who",
          },
          "unclear": {
            "crossing": "Run an action Pelago cannot fully check",
            "crossingLabel": "Wants to cross",
            "hasEmployeeReason": true,
            "headline": "Ops Lead wants to run an action Pelago cannot fully check",
            "matter": "Q4 Launch",
            "matterLabel": "For",
            "reason": "Employee says: Finish launch checklist",
            "reasonLabel": "Employee's reason",
            "scope": "This time only.",
            "scopeLabel": "Approval covers",
            "who": "Ops Lead",
            "whoLabel": "Who",
          },
        },
        "zh": {
          "lasting_delete": {
            "crossing": "删掉或改动：build/out",
            "crossingLabel": "想越过什么",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想删掉或改动别人的东西，或删掉找不回来的东西",
            "matter": "Q4 Launch",
            "matterLabel": "为了哪件事",
            "reason": "员工称：Finish launch checklist",
            "reasonLabel": "员工说的理由",
            "scope": "只管这一次。",
            "scopeLabel": "批准范围",
            "who": "Ops Lead",
            "whoLabel": "谁",
          },
          "outside_folder": {
            "crossing": "查看工作目录之外的文件：/Users/boss/Reports",
            "crossingLabel": "想越过什么",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想用没分配给它的文件夹",
            "matter": "Q4 Launch",
            "matterLabel": "为了哪件事",
            "reason": "员工称：Finish launch checklist",
            "reasonLabel": "员工说的理由",
            "scope": "只管这一次。",
            "scopeLabel": "批准范围",
            "who": "Ops Lead",
            "whoLabel": "谁",
          },
          "outside_tool": {
            "crossing": "使用权限之外的工具：shop-orders/list_orders",
            "crossingLabel": "想越过什么",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想用没分配给它的工具或权限",
            "matter": "Q4 Launch",
            "matterLabel": "为了哪件事",
            "reason": "员工称：Finish launch checklist",
            "reasonLabel": "员工说的理由",
            "scope": "只管这一次。",
            "scopeLabel": "批准范围",
            "who": "Ops Lead",
            "whoLabel": "谁",
          },
          "outward": {
            "crossing": "把 3 个文件推送到 github.com/acme/site（main 分支）",
            "crossingLabel": "想越过什么",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想公开发布或发给公司外的人",
            "matter": "Q4 Launch",
            "matterLabel": "为了哪件事",
            "reason": "员工称：Finish launch checklist",
            "reasonLabel": "员工说的理由",
            "scope": "只管这一次。",
            "scopeLabel": "批准范围",
            "who": "Ops Lead",
            "whoLabel": "谁",
          },
          "secret": {
            "crossing": "读取受保护的敏感内容：.env",
            "crossingLabel": "想越过什么",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想读取受保护的敏感信息",
            "matter": "Q4 Launch",
            "matterLabel": "为了哪件事",
            "reason": "员工称：Finish launch checklist",
            "reasonLabel": "员工说的理由",
            "scope": "只管这一次。",
            "scopeLabel": "批准范围",
            "who": "Ops Lead",
            "whoLabel": "谁",
          },
          "skip_step": {
            "crossing": "跳过规定环节：QA sign-off",
            "crossingLabel": "想越过什么",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想跳过一个规定环节",
            "matter": "Q4 Launch",
            "matterLabel": "为了哪件事",
            "reason": "员工称：Finish launch checklist",
            "reasonLabel": "员工说的理由",
            "scope": "只管这一次。",
            "scopeLabel": "批准范围",
            "who": "Ops Lead",
            "whoLabel": "谁",
          },
          "system": {
            "crossing": "安装软件包：dayjs",
            "crossingLabel": "想越过什么",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想在电脑上装软件或改系统设置",
            "matter": "Q4 Launch",
            "matterLabel": "为了哪件事",
            "reason": "员工称：Finish launch checklist",
            "reasonLabel": "员工说的理由",
            "scope": "只管这一次。",
            "scopeLabel": "批准范围",
            "who": "Ops Lead",
            "whoLabel": "谁",
          },
          "unclear": {
            "crossing": "执行一项 Pelago 无法完全看清的操作",
            "crossingLabel": "想越过什么",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想做一件 Pelago 看不清的操作",
            "matter": "Q4 Launch",
            "matterLabel": "为了哪件事",
            "reason": "员工称：Finish launch checklist",
            "reasonLabel": "员工说的理由",
            "scope": "只管这一次。",
            "scopeLabel": "批准范围",
            "who": "Ops Lead",
            "whoLabel": "谁",
          },
        },
        "zh-Hant": {
          "lasting_delete": {
            "crossing": "刪掉或改動：build/out",
            "crossingLabel": "想越過什麼",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想刪掉或改動別人的東西，或刪掉找不回來的東西",
            "matter": "Q4 Launch",
            "matterLabel": "為了哪件事",
            "reason": "員工稱：Finish launch checklist",
            "reasonLabel": "員工說的理由",
            "scope": "只管這一次。",
            "scopeLabel": "批准範圍",
            "who": "Ops Lead",
            "whoLabel": "誰",
          },
          "outside_folder": {
            "crossing": "查看工作目錄之外的檔案：/Users/boss/Reports",
            "crossingLabel": "想越過什麼",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想用沒分配給它的資料夾",
            "matter": "Q4 Launch",
            "matterLabel": "為了哪件事",
            "reason": "員工稱：Finish launch checklist",
            "reasonLabel": "員工說的理由",
            "scope": "只管這一次。",
            "scopeLabel": "批准範圍",
            "who": "Ops Lead",
            "whoLabel": "誰",
          },
          "outside_tool": {
            "crossing": "使用權限之外的工具：shop-orders/list_orders",
            "crossingLabel": "想越過什麼",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想用沒分配給它的工具或權限",
            "matter": "Q4 Launch",
            "matterLabel": "為了哪件事",
            "reason": "員工稱：Finish launch checklist",
            "reasonLabel": "員工說的理由",
            "scope": "只管這一次。",
            "scopeLabel": "批准範圍",
            "who": "Ops Lead",
            "whoLabel": "誰",
          },
          "outward": {
            "crossing": "把 3 個檔案推送到 github.com/acme/site（main 分支）",
            "crossingLabel": "想越過什麼",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想公開發布或傳給公司外的人",
            "matter": "Q4 Launch",
            "matterLabel": "為了哪件事",
            "reason": "員工稱：Finish launch checklist",
            "reasonLabel": "員工說的理由",
            "scope": "只管這一次。",
            "scopeLabel": "批准範圍",
            "who": "Ops Lead",
            "whoLabel": "誰",
          },
          "secret": {
            "crossing": "讀取受保護的敏感內容：.env",
            "crossingLabel": "想越過什麼",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想讀取受保護的敏感資訊",
            "matter": "Q4 Launch",
            "matterLabel": "為了哪件事",
            "reason": "員工稱：Finish launch checklist",
            "reasonLabel": "員工說的理由",
            "scope": "只管這一次。",
            "scopeLabel": "批准範圍",
            "who": "Ops Lead",
            "whoLabel": "誰",
          },
          "skip_step": {
            "crossing": "跳過規定環節：QA sign-off",
            "crossingLabel": "想越過什麼",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想跳過一個規定環節",
            "matter": "Q4 Launch",
            "matterLabel": "為了哪件事",
            "reason": "員工稱：Finish launch checklist",
            "reasonLabel": "員工說的理由",
            "scope": "只管這一次。",
            "scopeLabel": "批准範圍",
            "who": "Ops Lead",
            "whoLabel": "誰",
          },
          "system": {
            "crossing": "安裝套件：dayjs",
            "crossingLabel": "想越過什麼",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想在電腦上裝軟體或改系統設定",
            "matter": "Q4 Launch",
            "matterLabel": "為了哪件事",
            "reason": "員工稱：Finish launch checklist",
            "reasonLabel": "員工說的理由",
            "scope": "只管這一次。",
            "scopeLabel": "批准範圍",
            "who": "Ops Lead",
            "whoLabel": "誰",
          },
          "unclear": {
            "crossing": "執行一項 Pelago 無法完全看清的操作",
            "crossingLabel": "想越過什麼",
            "hasEmployeeReason": true,
            "headline": "Ops Lead 想做一件 Pelago 看不清的操作",
            "matter": "Q4 Launch",
            "matterLabel": "為了哪件事",
            "reason": "員工稱：Finish launch checklist",
            "reasonLabel": "員工說的理由",
            "scope": "只管這一次。",
            "scopeLabel": "批准範圍",
            "who": "Ops Lead",
            "whoLabel": "誰",
          },
        },
      }
    `)
  })

  it('keeps legacy proposals without boundary fields displaying normally across UI, Manager, and IM', () => {
    const legacy = sensitiveReadProposal({
      action: 'exec.shell',
      targetId: 'npm run build',
      summary: 'Run terminal command: npm run build',
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        action: 'exec.shell',
        toolName: 'run_shell',
        command: 'npm run build',
        cwd: '/srv/legacy',
        irreversible: true
      })
    })
    const { container } = render(
      <PelagoApprovalRequestRow
        item={legacy}
        taskTitle="Legacy build"
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    expect(screen.getByText('Ops Lead asks to go ahead with a step')).toBeTruthy()
    expect(container.querySelector('pre')?.textContent).toBe('npm run build')
  })

  it('keeps en/zh/zh-Hant i18n JSON catalogs 100% aligned with built-in boundary copy tables', () => {
    const catalogs = [
      pelagoEn as unknown as Record<string, unknown>,
      pelagoZh as unknown as Record<string, unknown>,
      pelagoZhHant as unknown as Record<string, unknown>
    ]
    for (const boundary of PELAGO_APPROVAL_BOUNDARIES) {
      const expected = BOUNDARY_HEADLINE_WORDS[boundary]
      catalogs.forEach((cat, idx) => {
        expect(lookupCatalog(cat, `ztc.org.boundaryAsk.${boundary}`)).toBe(expected[idx])
      })
    }
    for (const [key, expected] of Object.entries(BOUNDARY_SHEET_WORDS)) {
      catalogs.forEach((cat, idx) => {
        expect(lookupCatalog(cat, key), `${key}[${idx}]`).toBe(expected[idx])
      })
    }
  })
})
