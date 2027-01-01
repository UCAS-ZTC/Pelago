// Main-process 4-line approval formatting across Manager prompt, IM Bridge cards, and Owner OS notices.
import { describe, expect, it } from 'vitest'
import { readApprovalNotice } from '../../../shared/ztc-bots/pelago-approval-notice-text'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { buildGovernanceProposalCard } from '../../im-bridge/im-bridge-prompt-cards'
import { pelagoApprovalOwnerNotice } from './pelago-approval-owner-notice'
import { buildApprovalRequestPrompt } from './pelago-approval-request-prompt'

function makeProposal(payload: Record<string, unknown>): PelagoGovernanceProposalRecord {
  return {
    proposalId: 'P-bnd-1',
    actorBotId: 'bot-7',
    actorBotName: 'Ops Lead',
    authorizedByBotId: null,
    delegationId: 'D-1',
    action: 'exec.shell',
    targetId: 'GitHub acme/site',
    summary: 'Backend summary',
    reason: 'Backend impact',
    payloadJson: JSON.stringify({
      kind: 'exec_approval',
      action: 'exec.shell',
      toolName: 'run_shell',
      irreversible: true,
      ...payload
    }),
    status: 'pending',
    decisionNote: null,
    decidedAt: null,
    createdAt: 1
  }
}

describe('4-line approval formatting across Manager prompt, IM Bridge, and Owner notices', () => {
  it('uses the same 4 lines in Manager prompt and IM Bridge cards across en/zh/zh-Hant without raw commands on IM', () => {
    const proposal = makeProposal({
      command: 'git push origin main',
      cwd: '/work/site',
      purpose: '上线最新版首页',
      boundary: 'outward',
      boundaryTarget: 'GitHub acme/site',
      boundaryDetail: { actionKind: 'git_push', target: 'GitHub acme/site', branch: 'main', fileCount: 3 },
      matterTitle: '发布首页改版'
    })

    const prompt = buildApprovalRequestPrompt(proposal, '发布首页改版')
    expect(prompt).toContain('Who: Ops Lead')
    expect(prompt).toContain('For: 发布首页改版')
    expect(prompt).toContain('Wants to cross: Push 3 files to GitHub acme/site (main)')
    expect(prompt).toContain("Employee's reason: Employee says: 上线最新版首页")
    expect(readApprovalNotice(prompt)).toMatchObject({ kind: 'approval', names: ['Ops Lead'] })

    const zhCard = buildGovernanceProposalCard({ proposal, secrets: [], locale: 'zh' })
    expect(zhCard.markdown).toContain('**谁**: Ops Lead')
    expect(zhCard.markdown).toContain('**为了哪件事**: 发布首页改版')
    expect(zhCard.markdown).toContain('**想越过什么**: 把 3 个文件推送到 GitHub acme/site（main 分支）')
    expect(zhCard.markdown).toContain('**员工说的理由**: 员工称：上线最新版首页')
    expect(zhCard.markdown).not.toContain('git push origin main')
    expect(zhCard.markdown).not.toContain('exec.shell')

    const zhHantCard = buildGovernanceProposalCard({ proposal, secrets: [], locale: 'zh-Hant' })
    expect(zhHantCard.markdown).toContain('**誰**: Ops Lead')
    expect(zhHantCard.markdown).toContain('**為了哪件事**: 发布首页改版')
    expect(zhHantCard.markdown).toContain('**想越過什麼**: 把 3 個檔案推送到 GitHub acme/site（main 分支）')

    const enCard = buildGovernanceProposalCard({ proposal, secrets: [], locale: 'en' })
    expect(enCard.markdown).toContain('**Who**: Ops Lead')
    expect(enCard.markdown).toContain('**Wants to cross**: Push 3 files to GitHub acme/site (main)')
    expect(enCard.markdown).toContain('**Approval covers**: This time only.')

    const matterCard = buildGovernanceProposalCard({
      proposal: makeProposal({
        command: 'git push origin dev2',
        boundary: 'outward',
        boundaryTarget: 'GitHub acme/site',
        boundaryDetail: { actionKind: 'git_push', target: 'GitHub acme/site', branch: 'dev2' },
        matterScope: 'outward',
        matterTitle: '发布首页改版'
      }),
      secrets: [],
      locale: 'zh'
    })
    expect(matterCard.markdown).toContain('**批准范围**: 批准后，这件事里再推送到 GitHub acme/site（dev2 分支）不再问')

    const serverCard = buildGovernanceProposalCard({
      proposal: makeProposal({
        action: 'exec.server',
        toolName: 'server_run',
        command: 'systemctl restart app',
        boundaryTarget: 'prod-web',
        boundaryDetail: { actionKind: 'server_change', target: 'prod-web' },
        matterScope: 'server',
        matterTitle: '重启线上服务'
      }),
      secrets: [],
      locale: 'zh'
    })
    expect(serverCard.markdown).toContain('在服务器 prod-web 上做改动')
    expect(serverCard.markdown).not.toContain('使用权限之外的工具')

    const ownerNotice = pelagoApprovalOwnerNotice({ kind: 'created', proposal })
    expect(ownerNotice?.body).toBe('Ops Lead wants to publish or send something outside the company')
    expect(JSON.stringify(ownerNotice)).not.toContain('git push')
  })

  it('keeps legacy proposals without boundary fields working in Manager prompt, IM Bridge, and Owner notice', () => {
    const legacy = makeProposal({
      command: 'npm run build',
      cwd: '/srv/legacy'
    })
    expect(buildApprovalRequestPrompt(legacy, 'Legacy build')).toContain('npm run build')
    expect(buildGovernanceProposalCard({ proposal: legacy, secrets: [] }).markdown).toContain('npm run build')
    const ownerNotice = pelagoApprovalOwnerNotice({ kind: 'created', proposal: legacy })
    expect(ownerNotice?.body).toBe('Ops Lead asks to go ahead with a step')
    expect(ownerNotice?.body).not.toContain('wants to run a command')
  })
})
