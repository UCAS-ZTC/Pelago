// Trilingual (en / zh / zh-Hant) plain-language tables for host-side post-restart self-check copy.
// Keeps Chief / manager overviews aligned with pelago-{en,zh,zh-Hant}.json (`pelago.restartCheck.*`)
// while remaining 100% Electron-free for headless `orcad` and CLI runtimes.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type {
  PelagoRestartCheckKind,
  PelagoRestartCheckSourceName
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ExtraRestartCheckFindingKind } from './pelago-restart-check-host-readiness-tables'
import type { PelagoStorageDatabaseCategory } from '../../../shared/ztc-bots/pelago-storage-reclaim-contract'

export type RestartCheckHostActionKey =
  | 'event_rule'
  | 'automation'
  | 'workflow'
  | 'workflow_run'
  | 'delegation'
  | 'approval'
  | 'org_department'
  | 'org_employee'
  | 'storage_settings'

export type RestartCheckHostSubjectKey =
  | 'eventRule'
  | 'automation'
  | 'scheduledTask'
  | 'workflow'
  | 'workflowRun'
  | 'department'
  | 'employee'
  | 'delegation'
  | 'approval'

type BaseHostSource = Exclude<
  PelagoRestartCheckSourceName,
  'databases' | 'model_routing' | 'employee_readiness' | 'company_tools'
>
type BaseHostKind = Exclude<PelagoRestartCheckKind, ExtraRestartCheckFindingKind>

export type RestartCheckHostCopyTable = {
  unnamed: string
  someStep: string
  dbAreas: Readonly<Record<PelagoStorageDatabaseCategory, string>>
  uncheckedSources: Readonly<Record<BaseHostSource, string>>
  actionHints: Readonly<Record<RestartCheckHostActionKey, string>>
  subjects: Readonly<Record<RestartCheckHostSubjectKey, string>>
  problems: Readonly<Record<BaseHostKind, string>>
}

const EN: RestartCheckHostCopyTable = {
  unnamed: 'Unnamed item',
  someStep: 'a step',
  dbAreas: {
    'company-org': 'Company and team records',
    pipelines: 'Workflow records',
    artifacts: 'Deliverable records',
    cards: 'Home card records',
    'model-routing': 'Model usage records',
    'search-index': 'History search index',
    'session-journal': 'Chat history',
    'profile-state': 'App settings data',
    orchestration: 'Task coordination records',
    'bot-runtime': 'Employee activity records',
    other: 'Local data file'
  },
  uncheckedSources: {
    bots: 'employee list',
    departments: 'department list',
    event_rules: 'event rules',
    automations: 'automations',
    workflows: 'workflows',
    delegations: 'delegated tasks',
    workflow_runs: 'workflow runs',
    approvals: 'pending approvals'
  },
  actionHints: {
    event_rule: 'open this rule in Events to fix',
    automation: 'open this task in Automations to fix',
    workflow_run: 'open this run in Workflows to handle',
    workflow: 'open this workflow in Workflows to fix',
    delegation: 'handle this task in Organization -> Needs your action',
    approval: 'handle this approval in Organization -> Needs your action',
    org_department: 'open this department in Organization to update',
    org_employee: 'open this employee in Organization to update',
    storage_settings: 'check backup and repair in Settings -> Advanced'
  },
  subjects: {
    eventRule: 'Event rule "{{name}}"',
    automation: 'Automation "{{name}}"',
    scheduledTask: 'Scheduled task "{{name}}"',
    workflow: 'Workflow "{{name}}"',
    workflowRun: 'Workflow run "{{name}}"',
    department: 'Department "{{name}}"',
    employee: 'Employee "{{name}}"',
    delegation: 'Delegated task "{{name}}"',
    approval: 'Approval request "{{name}}"'
  },
  problems: {
    event_rule_missing_employee: 'the assigned employee is gone, so nobody will handle it when triggered',
    event_rule_missing_department: 'the target department is gone, so it cannot route to anyone when triggered',
    event_rule_missing_workflow: 'the workflow it starts is gone, so triggering it will fail',
    event_rule_missing_automation: 'the scheduled task it starts is gone, so triggering it will fail',
    automation_missing_employee: 'the employee assigned to run it is gone, so it will not run',
    scheduled_task_missing_employee: 'the employee assigned to run it is gone, so it will not run on schedule',
    workflow_step_missing_employee: 'step "{{step}}" points to an employee who is gone, so the workflow will stop there',
    workflow_step_missing_department: 'step "{{step}}" points to a department that is gone, so the workflow will stop there',
    workflow_step_missing_workflow: 'step "{{step}}" calls a sub-workflow that is gone, so the workflow will fail there',
    workflow_owner_missing_employee: 'the workflow owner is gone, so automatic runs may fail to start',
    department_missing_head: 'its department head is gone, so reports and approvals will no longer go to them',
    department_missing_parent: 'its parent department is gone, so the team structure needs to be updated',
    reporting_missing_manager: 'their manager is gone, so reports and approvals will come straight to you instead',
    reporting_missing_department: 'their department is gone, so they need to be assigned to another department',
    stuck_delegation_missing_session: 'still marked in progress, but its chat is gone, so it will not move forward on its own',
    stuck_delegation_missing_employee: 'still marked in progress, but the assigned employee was deleted and it needs to be closed or reassigned',
    stuck_delegation_paused_employee: 'still marked in progress, but "{{employee}}" is paused and will not continue until resumed',
    stuck_workflow_run: 'still marked running, but nothing is driving it after this restart and it needs manual handling',
    stale_workflow_gate_approval: 'this workflow has already ended, so approving this request will have no effect',
    db_integrity_failed: 'some saved records appear damaged and may fail to open or save; back up soon',
    db_foreign_key_failed: 'some linked records no longer match up, so certain lists or actions may fail',
    db_schema_newer: 'this data was created by a newer version of Pelago and may not work properly until you update'
  }
}

const ZH: RestartCheckHostCopyTable = {
  unnamed: '未命名项',
  someStep: '某个步骤',
  dbAreas: {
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
  },
  uncheckedSources: {
    bots: '员工列表',
    departments: '部门列表',
    event_rules: '事件规则',
    automations: '自动化任务',
    workflows: '工作流程',
    delegations: '委派任务',
    workflow_runs: '工作流程运行记录',
    approvals: '待处理审批'
  },
  actionHints: {
    event_rule: '去「事件联动」打开这条规则修改',
    automation: '去「自动化」打开这项任务修改',
    workflow_run: '去「工作流程」打开这次运行处理',
    workflow: '去「工作流程」打开这条流程修改',
    delegation: '去「组织架构 -> 待我处理」处理这项任务',
    approval: '去「组织架构 -> 待我处理」处理这张审批单',
    org_department: '去「组织架构」打开这个部门调整',
    org_employee: '去「组织架构」打开这位员工调整',
    storage_settings: '去「设置 -> 高级」查看数据备份与修复'
  },
  subjects: {
    eventRule: '事件规则「{{name}}」',
    automation: '自动化「{{name}}」',
    scheduledTask: '定时任务「{{name}}」',
    workflow: '工作流程「{{name}}」',
    workflowRun: '工作流程运行「{{name}}」',
    department: '部门「{{name}}」',
    employee: '员工「{{name}}」',
    delegation: '委派任务「{{name}}」',
    approval: '审批单「{{name}}」'
  },
  problems: {
    event_rule_missing_employee: '指派的员工已不在，触发时不会有人处理',
    event_rule_missing_department: '指向的部门已不在，触发时找不到人接手',
    event_rule_missing_workflow: '要启动的工作流程已不在，触发时会失败',
    event_rule_missing_automation: '要启动的定时任务已不在，触发时会失败',
    automation_missing_employee: '负责执行的员工已不在，触发时不会运行',
    scheduled_task_missing_employee: '负责执行的员工已不在，到点不会自动运行',
    workflow_step_missing_employee: '步骤「{{step}}」指派的员工已不在，跑到这一步会卡住',
    workflow_step_missing_department: '步骤「{{step}}」指向的部门已不在，跑到这一步会卡住',
    workflow_step_missing_workflow: '步骤「{{step}}」引用的子流程已不在，跑到这一步会失败',
    workflow_owner_missing_employee: '指定的负责人已不在，自动运行时可能启动不了',
    department_missing_head: '部门负责人已不在，汇报和审批不会再转给该负责人',
    department_missing_parent: '上级部门已不在，需要重新设置归属关系',
    reporting_missing_manager: '汇报的上级已不在，之后的汇报和审批会直接转给你',
    reporting_missing_department: '所属部门已不在，需要重新分配部门',
    stuck_delegation_missing_session: '仍显示进行中，但原对话已不在，任务不会再自己推进',
    stuck_delegation_missing_employee: '仍显示进行中，但负责的员工已删除，需要关闭或改派',
    stuck_delegation_paused_employee: '仍显示进行中，但员工「{{employee}}」已暂停，恢复前不会继续',
    stuck_workflow_run: '仍显示运行中，但重启后没有程序在推进它，需要手动处理',
    stale_workflow_gate_approval: '这个流程已经结束，这张审批批了也没用',
    db_integrity_failed: '检测到数据损坏，部分记录可能读不出来或存不进去，建议尽快备份',
    db_foreign_key_failed: '部分关联记录对不上，个别列表或操作可能会出错',
    db_schema_newer: '这份数据来自更新版本的 Pelago，当前版本可能没法正常读写，建议升级后再用'
  }
}

const ZH_HANT: RestartCheckHostCopyTable = {
  unnamed: '未命名項',
  someStep: '某個步驟',
  dbAreas: {
    'company-org': '公司與團隊資料',
    pipelines: '工作流程資料',
    artifacts: '成果與證據資料',
    cards: '首頁卡片資料',
    'model-routing': '模型使用紀錄',
    'search-index': '歷史搜尋索引',
    'session-journal': '對話紀錄',
    'profile-state': '應用程式設定資料',
    orchestration: '任務協作紀錄',
    'bot-runtime': '員工執行紀錄',
    other: '本機資料檔案'
  },
  uncheckedSources: {
    bots: '員工清單',
    departments: '部門清單',
    event_rules: '事件規則',
    automations: '自動化任務',
    workflows: '工作流程',
    delegations: '委派任務',
    workflow_runs: '工作流程執行紀錄',
    approvals: '待處理審批'
  },
  actionHints: {
    event_rule: '去「事件聯動」打開這條規則修改',
    automation: '去「自動化」打開這項任務修改',
    workflow_run: '去「工作流程」打開這次執行處理',
    workflow: '去「工作流程」打開這條流程修改',
    delegation: '去「組織架構 -> 待我處理」處理這項任務',
    approval: '去「組織架構 -> 待我處理」處理這張審批單',
    org_department: '去「組織架構」打開這個部門調整',
    org_employee: '去「組織架構」打開這位員工調整',
    storage_settings: '去「設定 -> 進階」查看資料備份與修復'
  },
  subjects: {
    eventRule: '事件規則「{{name}}」',
    automation: '自動化「{{name}}」',
    scheduledTask: '定時任務「{{name}}」',
    workflow: '工作流程「{{name}}」',
    workflowRun: '工作流程執行「{{name}}」',
    department: '部門「{{name}}」',
    employee: '員工「{{name}}」',
    delegation: '委派任務「{{name}}」',
    approval: '審批單「{{name}}」'
  },
  problems: {
    event_rule_missing_employee: '指派的員工已不在，觸發時不會有人處理',
    event_rule_missing_department: '指向的部門已不在，觸發時找不到人接手',
    event_rule_missing_workflow: '要啟動的工作流程已不在，觸發時會失敗',
    event_rule_missing_automation: '要啟動的定時任務已不在，觸發時會失敗',
    automation_missing_employee: '負責執行的員工已不在，觸發時不會執行',
    scheduled_task_missing_employee: '負責執行的員工已不在，到點不會自動執行',
    workflow_step_missing_employee: '步驟「{{step}}」指派的員工已不在，執行到這一步會卡住',
    workflow_step_missing_department: '步驟「{{step}}」指向的部門已不在，執行到這一步會卡住',
    workflow_step_missing_workflow: '步驟「{{step}}」引用的子流程已不在，執行到這一步會失敗',
    workflow_owner_missing_employee: '指定的負責人已不在，自動執行時可能無法啟動',
    department_missing_head: '部門負責人已不在，彙報和審批不會再轉給該負責人',
    department_missing_parent: '上級部門已不在，需要重新設定歸屬關係',
    reporting_missing_manager: '彙報的上級已不在，之後的彙報和審批會直接轉給你',
    reporting_missing_department: '所屬部門已不在，需要重新分配部門',
    stuck_delegation_missing_session: '仍顯示進行中，但原對話已不在，任務不會再自行推進',
    stuck_delegation_missing_employee: '仍顯示進行中，但負責的員工已刪除，需要關閉或改派',
    stuck_delegation_paused_employee: '仍顯示進行中，但員工「{{employee}}」已暫停，恢復前不會繼續',
    stuck_workflow_run: '仍顯示進行中，但重啟後沒有程式在推進它，需要手動處理',
    stale_workflow_gate_approval: '這個流程已經結束，這張審批批了也沒用',
    db_integrity_failed: '偵測到資料損壞，部分紀錄可能無法讀取或儲存，建議儘快備份',
    db_foreign_key_failed: '部分關聯紀錄對不上，個別清單或操作可能會出錯',
    db_schema_newer: '這份資料來自更新版本的 Pelago，目前版本可能無法正常讀寫，建議升級後再用'
  }
}

export const RESTART_CHECK_HOST_COPY: Readonly<Record<PelagoDigestLocale, RestartCheckHostCopyTable>> = {
  en: EN,
  zh: ZH,
  'zh-Hant': ZH_HANT
}
