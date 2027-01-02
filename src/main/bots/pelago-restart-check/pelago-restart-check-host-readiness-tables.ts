// Host-side trilingual plain-language copy for employee readiness, company tools, and schedule/model check-up findings.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'

export type ExtraRestartCheckFindingKind =
  | 'automation_missing_model'
  | 'automation_invalid_next_run'
  | 'workflow_step_missing_model'
  | 'workflow_invalid_next_run'
  | 'paused_employee_blocks_work'
  | 'employee_program_missing'
  | 'employee_not_signed_in'
  | 'employee_model_missing'
  | 'employee_provider_no_key'
  | 'company_tool_mcp_failed'
  | 'company_tool_api_failed'
  | 'company_tool_server_failed'
  | 'company_tool_google_disconnected'
  | 'employee_tool_sign_in_required'

export type ExtraRestartCheckActionKey =
  | 'agents_settings'
  | 'accounts_settings'
  | 'model_routing'
  | 'employee_settings'
  | 'company_tools_mcp'
  | 'company_tools_providers'
  | 'company_tools_vault'

export type ReadinessProblemKey =
  | ExtraRestartCheckFindingKind
  | 'employee_program_missing_many'
  | 'employee_not_signed_in_many'
  | 'employee_model_missing_many'
  | 'employee_provider_no_key_many'
  | 'employee_tool_sign_in_required_unnamed'
  | 'company_tool_mcp_rests'

export type ReadinessCopyTable = {
  unnamed: string
  aStep: string
  actionHints: Readonly<Record<ExtraRestartCheckActionKey, string>>
  uncheckedSources: Readonly<Record<'model_routing' | 'employee_readiness' | 'company_tools', string>>
  subjects: Readonly<
    Record<'task' | 'workflow' | 'employee' | 'tool' | 'webService' | 'server' | 'modelRouting', string>
  >
  problems: Readonly<Record<ReadinessProblemKey, string>>
  /** The report the chief employee reads. */
  report: Readonly<
    Record<
      'title' | 'neverChecked' | 'clear' | 'summary' | 'issues' | 'dismissed' | 'unchecked' | 'line',
      string
    >
  >
}

export const RESTART_CHECK_READINESS_COPY: Readonly<Record<PelagoDigestLocale, ReadinessCopyTable>> = {
  en: {
    unnamed: 'Unnamed item',
    aStep: 'a step',
    actionHints: {
      agents_settings: 'install or check this program in Settings -> Agents',
      accounts_settings: 'sign in under Settings -> AI Provider Accounts',
      model_routing: 'open Model Routing Center to fix',
      employee_settings: 'open this employee settings to update',
      company_tools_mcp: 'open Automations -> Integrations -> Connected Tools to fix',
      company_tools_providers: 'open Automations -> Integrations -> Online Services to reconnect',
      company_tools_vault: 'open Shared Brain -> Tools and keys to update'
    },
    uncheckedSources: {
      model_routing: 'Model Routing Center',
      employee_readiness: 'local employee readiness',
      company_tools: 'shared external tools'
    },
    subjects: {
      task: 'Scheduled task "{{name}}"',
      workflow: 'Workflow "{{name}}"',
      employee: 'Employee "{{name}}"',
      tool: 'Tool "{{name}}"',
      webService: 'Web service "{{name}}"',
      server: 'Server "{{name}}"',
      modelRouting: 'Model Routing Center'
    },
    problems: {
      automation_missing_model: 'selected model is disabled or missing in Model Routing Center, so it will fail',
      automation_invalid_next_run: 'next run time cannot be calculated, so it will not start',
      workflow_step_missing_model: 'step "{{step}}" uses a disabled or missing model in Model Routing Center, so it will fail there',
      workflow_invalid_next_run: 'next scheduled time cannot be calculated, so it will not auto-start',
      paused_employee_blocks_work: 'is paused, so {{count}} scheduled task(s) or workflow(s) will not run',
      employee_program_missing: 'not installed, so "{{who}}" cannot start',
      employee_program_missing_many: 'not installed, affecting {{count}} employees',
      employee_not_signed_in: 'not signed in, so "{{who}}" cannot work',
      employee_not_signed_in_many: 'not signed in, affecting {{count}} employees',
      employee_model_missing: 'model disabled or removed, so "{{who}}" cannot run',
      employee_model_missing_many: 'model disabled or removed, affecting {{count}} employees',
      employee_provider_no_key: 'no usable key, so "{{who}}" cannot send requests',
      employee_provider_no_key_many: 'no usable key, affecting {{count}} employees',
      company_tool_mcp_failed: 'failed its check or needs sign-in, so employees cannot use it',
      company_tool_mcp_rests: 'nobody could reach it for a week and nobody used it; sign in to it or switch it off',
      company_tool_api_failed: 'missing key or failed its last check, so calls will fail',
      company_tool_server_failed: 'missing login or failed its last check, so employees cannot connect',
      company_tool_google_disconnected: 'account disconnected; sign in again so employees can use it',
      employee_tool_sign_in_required: 'external tool "{{tool}}" needs sign-in before it can run',
      employee_tool_sign_in_required_unnamed: 'an external tool needs sign-in before it can run'
    },
    report: {
      title: 'Company Pre-Work Check-up (checked: {{when}})',
      neverChecked: 'not checked yet',
      clear: 'All clear. No active issues found.',
      summary: 'Found {{issues}} issue(s) and {{unchecked}} unchecked area(s).',
      issues: 'Needs attention:',
      dismissed: '({{count}} previously acknowledged item(s) hidden.)',
      unchecked: 'Unchecked (you must tell the owner these areas could not be checked):',
      line: '- {{subject}}: {{problem}} ({{fix}})'
    }
  },
  zh: {
    unnamed: '未命名项',
    aStep: '某个步骤',
    actionHints: {
      agents_settings: '去「设置 -> AI 程序」安装或查看',
      accounts_settings: '去「设置 -> AI 提供商账户」重新登录',
      model_routing: '去「模型路由中心」修改',
      employee_settings: '打开这位员工的设置修改',
      company_tools_mcp: '去「自动化 -> 工具与集成 -> 连接的工具」查看',
      company_tools_providers: '去「自动化 -> 工具与集成 -> 在线服务」重新登录',
      company_tools_vault: '去「共享大脑 -> 工具和密钥」修改'
    },
    uncheckedSources: {
      model_routing: '模型路由中心',
      employee_readiness: '本机员工状态',
      company_tools: '共用外部工具'
    },
    subjects: {
      task: '定时任务「{{name}}」',
      workflow: '工作流程「{{name}}」',
      employee: '员工「{{name}}」',
      tool: '外部工具「{{name}}」',
      webService: '共用接口「{{name}}」',
      server: '共用服务器「{{name}}」',
      modelRouting: '模型路由中心'
    },
    problems: {
      automation_missing_model: '选用的模型已停用或不在模型路由中心，到点会失败',
      automation_invalid_next_run: '算不出下次执行时间，到点不会启动',
      workflow_step_missing_model: '步骤「{{step}}」选用的模型已停用或不在模型路由中心，跑到这里会失败',
      workflow_invalid_next_run: '算不出下次定时时间，不会按计划启动',
      paused_employee_blocks_work: '已暂停，名下 {{count}} 项定时任务或工作流暂时不会跑',
      employee_program_missing: '没安装，员工「{{who}}」无法工作',
      employee_program_missing_many: '没安装，影响 {{count}} 位员工工作',
      employee_not_signed_in: '没登录，员工「{{who}}」无法工作',
      employee_not_signed_in_many: '没登录，影响 {{count}} 位员工',
      employee_model_missing: '模型已停用或删除，员工「{{who}}」无法工作',
      employee_model_missing_many: '模型已停用或删除，影响 {{count}} 位员工',
      employee_provider_no_key: '没有可用密钥，员工「{{who}}」发不出请求',
      employee_provider_no_key_many: '没有可用密钥，影响 {{count}} 位员工',
      company_tool_mcp_failed: '上次检查失败或需要重新登录，员工暂时用不了',
      company_tool_mcp_rests: '一周以来连不上，也没人用过；登录它，或者停用',
      company_tool_api_failed: '缺少密钥或上次检查失败，员工调不通',
      company_tool_server_failed: '缺少登录信息或上次连接失败，员工连不上',
      company_tool_google_disconnected: '账号已断开，重新登录后员工才能继续用',
      employee_tool_sign_in_required: '外部工具「{{tool}}」需要重新登录，目前用不了',
      employee_tool_sign_in_required_unnamed: '绑定的外部工具需要重新登录，目前用不了'
    },
    report: {
      title: '开工前体检（检查时间：{{when}}）',
      neverChecked: '尚未检查',
      clear: '全部正常，目前没有发现需要处理的问题。',
      summary: '发现 {{issues}} 处问题，{{unchecked}} 项没查成。',
      issues: '需要处理：',
      dismissed: '另有 {{count}} 条已点“知道了”的提醒暂未显示。',
      unchecked: '没查成的项目（回复老板时必须明确告诉老板以下内容没能检查）：',
      line: '- {{subject}}：{{problem}}（{{fix}}）'
    }
  },
  'zh-Hant': {
    unnamed: '未命名項',
    aStep: '某個步驟',
    actionHints: {
      agents_settings: '去「設定 -> AI 程式」安裝或查看',
      accounts_settings: '去「設定 -> AI 供應商帳戶」重新登入',
      model_routing: '去「模型路由中心」修改',
      employee_settings: '打開這位員工的設定修改',
      company_tools_mcp: '去「自動化 -> 工具與整合 -> 連接的工具」查看',
      company_tools_providers: '去「自動化 -> 工具與整合 -> 線上服務」重新登入',
      company_tools_vault: '去「共享大腦 -> 工具和金鑰」修改'
    },
    uncheckedSources: {
      model_routing: '模型路由中心',
      employee_readiness: '本機員工狀態',
      company_tools: '共用外部工具'
    },
    subjects: {
      task: '定時任務「{{name}}」',
      workflow: '工作流程「{{name}}」',
      employee: '員工「{{name}}」',
      tool: '外部工具「{{name}}」',
      webService: '共用介面「{{name}}」',
      server: '共用伺服器「{{name}}」',
      modelRouting: '模型路由中心'
    },
    problems: {
      automation_missing_model: '選用的模型已停用或不在模型路由中心，到點會失敗',
      automation_invalid_next_run: '算不出下次執行時間，到點不會啟動',
      workflow_step_missing_model: '步驟「{{step}}」選用的模型已停用或不在模型路由中心，執行到這裡會失敗',
      workflow_invalid_next_run: '算不出下次定時時間，不會按計畫啟動',
      paused_employee_blocks_work: '已暫停，名下 {{count}} 項定時任務或工作流暫時不會跑',
      employee_program_missing: '沒安裝，員工「{{who}}」無法工作',
      employee_program_missing_many: '沒安裝，影響 {{count}} 位員工工作',
      employee_not_signed_in: '沒登入，員工「{{who}}」無法工作',
      employee_not_signed_in_many: '沒登入，影響 {{count}} 位員工',
      employee_model_missing: '模型已停用或刪除，員工「{{who}}」無法工作',
      employee_model_missing_many: '模型已停用或刪除，影響 {{count}} 位員工',
      employee_provider_no_key: '沒有可用金鑰，員工「{{who}}」發不出請求',
      employee_provider_no_key_many: '沒有可用金鑰，影響 {{count}} 位員工',
      company_tool_mcp_failed: '上次檢查失敗或需要重新登入，員工暫時用不了',
      company_tool_mcp_rests: '一週以來連不上，也沒人用過；登入它，或者停用',
      company_tool_api_failed: '缺少金鑰或上次檢查失敗，員工呼叫會失敗',
      company_tool_server_failed: '缺少登入資訊或上次連線失敗，員工連不上',
      company_tool_google_disconnected: '帳號已斷開，重新登入後員工才能繼續用',
      employee_tool_sign_in_required: '外部工具「{{tool}}」需要重新登入，目前用不了',
      employee_tool_sign_in_required_unnamed: '綁定的外部工具需要重新登入，目前用不了'
    },
    report: {
      title: '開工前體檢（檢查時間：{{when}}）',
      neverChecked: '尚未檢查',
      clear: '全部正常，目前沒有發現需要處理的問題。',
      summary: '發現 {{issues}} 處問題，{{unchecked}} 項沒查成。',
      issues: '需要處理：',
      dismissed: '另有 {{count}} 條已點「知道了」的提醒暫未顯示。',
      unchecked: '沒查成的項目（回覆老闆時必須明確告訴老闆以下內容沒能檢查）：',
      line: '- {{subject}}：{{problem}}（{{fix}}）'
    }
  }
}
