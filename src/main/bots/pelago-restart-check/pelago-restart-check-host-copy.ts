// Single host-side plain-language copy table for post-restart self-check findings.
// Mirrors src/renderer/src/components/ztc-dashboard/pelago-restart-check-copy.ts and
// pelago-restart-check-actions.ts so Chief / manager overviews stay 100% consistent with the UI.
import type {
  PelagoRestartCheckActionTarget,
  PelagoRestartCheckFinding,
  PelagoRestartCheckSkippedDb,
  PelagoRestartCheckSourceName,
  PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoStorageDatabaseCategory } from '../../../shared/ztc-bots/pelago-storage-reclaim-contract'

export type HostRestartCheckFindingCopy = {
  subject: string
  problem: string
  whereToFix: string
}

const DB_AREA_LABELS: Record<PelagoStorageDatabaseCategory, string> = {
  'company-org': '公司与团队数据',
  pipelines: '工作流程数据',
  artifacts: '成果与证据数据',
  cards: '首页卡片数据',
  'model-routing': '模型使用记录',
  'search-index': '历史搜索索引',
  'session-journal': '对话记录',
  'profile-state': '应用配置数据',
  orchestration: '任务协作记录',
  'bot-runtime': '员工运行记录',
  other: '本地数据文件'
}

const UNCHECKED_SOURCE_LABELS: Record<Exclude<PelagoRestartCheckSourceName, 'databases'>, string> = {
  bots: '员工列表',
  departments: '部门列表',
  event_rules: '事件规则',
  automations: '自动化任务',
  workflows: '工作流程',
  delegations: '委派任务',
  workflow_runs: '工作流程运行记录',
  approvals: '待处理审批'
}

export function formatRestartCheckDbAreaHost(
  area: PelagoStorageDatabaseCategory | null | undefined
): string {
  return area ? (DB_AREA_LABELS[area] ?? '本地数据文件') : '本地数据文件'
}

export function formatRestartCheckActionHintHost(target: PelagoRestartCheckActionTarget): string {
  switch (target.kind) {
    case 'event_rule':
      return '去「事件联动」打开这条规则修改'
    case 'automation':
      return '去「自动化」打开这项任务修改'
    case 'workflow':
      return target.runId ? '去「工作流程」打开这次运行处理' : '去「工作流程」打开这条流程修改'
    case 'delegation':
      return '去「组织架构 -> 待我处理」处理这项任务'
    case 'approval':
      return '去「组织架构 -> 待我处理」处理这张审批单'
    case 'org_department':
      return '去「组织架构」打开这个部门调整'
    case 'org_employee':
      return '去「组织架构」打开这位员工调整'
    case 'storage_settings':
      return '去「设置 -> 高级」查看数据备份与修复'
  }
}

export function formatRestartCheckFindingHost(
  finding: PelagoRestartCheckFinding,
  clean: (raw: string | null | undefined, max?: number) => string
): HostRestartCheckFindingCopy {
  const name = clean(finding.subjectName, 60) || '未命名项'
  const step = clean(finding.stepName, 48) || '某个步骤'
  const employee = clean(finding.relatedName, 48) || name
  const whereToFix = formatRestartCheckActionHintHost(finding.actionTarget)

  switch (finding.kind) {
    case 'event_rule_missing_employee':
      return {
        subject: `事件规则「${name}」`,
        problem: '指派的员工已不在，触发时不会有人处理',
        whereToFix
      }
    case 'event_rule_missing_department':
      return {
        subject: `事件规则「${name}」`,
        problem: '指向的部门已不在，触发时找不到人接手',
        whereToFix
      }
    case 'event_rule_missing_workflow':
      return {
        subject: `事件规则「${name}」`,
        problem: '要启动的工作流程已不在，触发时会失败',
        whereToFix
      }
    case 'event_rule_missing_automation':
      return {
        subject: `事件规则「${name}」`,
        problem: '要启动的定时任务已不在，触发时会失败',
        whereToFix
      }
    case 'automation_missing_employee':
      return {
        subject: `自动化「${name}」`,
        problem: '负责执行的员工已不在，触发时不会运行',
        whereToFix
      }
    case 'scheduled_task_missing_employee':
      return {
        subject: `定时任务「${name}」`,
        problem: '负责执行的员工已不在，到点不会自动运行',
        whereToFix
      }
    case 'workflow_step_missing_employee':
      return {
        subject: `工作流程「${name}」`,
        problem: `步骤「${step}」指派的员工已不在，跑到这一步会卡住`,
        whereToFix
      }
    case 'workflow_step_missing_department':
      return {
        subject: `工作流程「${name}」`,
        problem: `步骤「${step}」指向的部门已不在，跑到这一步会卡住`,
        whereToFix
      }
    case 'workflow_step_missing_workflow':
      return {
        subject: `工作流程「${name}」`,
        problem: `步骤「${step}」引用的子流程已不在，跑到这一步会失败`,
        whereToFix
      }
    case 'workflow_owner_missing_employee':
      return {
        subject: `工作流程「${name}」`,
        problem: '指定的负责人已不在，自动运行时可能启动不了',
        whereToFix
      }
    case 'department_missing_head':
      return {
        subject: `部门「${name}」`,
        problem: '部门负责人已不在，汇报和审批不会再转给该负责人',
        whereToFix
      }
    case 'department_missing_parent':
      return {
        subject: `部门「${name}」`,
        problem: '上级部门已不在，需要重新设置归属关系',
        whereToFix
      }
    case 'reporting_missing_manager':
      return {
        subject: `员工「${name}」`,
        problem: '汇报的上级已不在，之后的汇报和审批会直接转给你',
        whereToFix
      }
    case 'reporting_missing_department':
      return {
        subject: `员工「${name}」`,
        problem: '所属部门已不在，需要重新分配部门',
        whereToFix
      }
    case 'stuck_delegation_missing_session':
      return {
        subject: `委派任务「${name}」`,
        problem: '仍显示进行中，但原对话已不在，任务不会再自己推进',
        whereToFix
      }
    case 'stuck_delegation_missing_employee':
      return {
        subject: `委派任务「${name}」`,
        problem: '仍显示进行中，但负责的员工已删除，需要关闭或改派',
        whereToFix
      }
    case 'stuck_delegation_paused_employee':
      return {
        subject: `委派任务「${name}」`,
        problem: `仍显示进行中，但员工「${employee}」已暂停，恢复前不会继续`,
        whereToFix
      }
    case 'stuck_workflow_run':
      return {
        subject: `工作流程运行「${name}」`,
        problem: '仍显示运行中，但重启后没有程序在推进它，需要手动处理',
        whereToFix
      }
    case 'stale_workflow_gate_approval':
      return {
        subject: `审批单「${name}」`,
        problem: '这个流程已经结束，这张审批批了也没用',
        whereToFix
      }
    case 'db_integrity_failed':
      return {
        subject: formatRestartCheckDbAreaHost(finding.dbArea),
        problem: '检测到数据损坏，部分记录可能读不出来或存不进去，建议尽快备份',
        whereToFix
      }
    case 'db_foreign_key_failed':
      return {
        subject: formatRestartCheckDbAreaHost(finding.dbArea),
        problem: '部分关联记录对不上，个别列表或操作可能会出错',
        whereToFix
      }
    case 'db_schema_newer':
      return {
        subject: formatRestartCheckDbAreaHost(finding.dbArea),
        problem: '这份数据来自更新版本的 Pelago，当前版本可能没法正常读写，建议升级后再用',
        whereToFix
      }
  }
}

export function formatRestartCheckUncheckedLabelsHost(
  uncheckedParts: readonly PelagoRestartCheckUncheckedPart[],
  skippedDatabases: readonly PelagoRestartCheckSkippedDb[]
): string[] {
  const labels = new Set<string>()
  for (const part of uncheckedParts) {
    if (part.source === 'databases') {
      if (skippedDatabases.length > 0) {
        for (const db of skippedDatabases) {
          labels.add(formatRestartCheckDbAreaHost(db.dbArea))
        }
      } else {
        labels.add('本地数据文件')
      }
    } else {
      labels.add(UNCHECKED_SOURCE_LABELS[part.source])
    }
  }
  return [...labels]
}
