// Host-side trilingual plain-language copy for employee readiness, company tools, and schedule/model check-up findings.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { PelagoRestartCheckActionTarget, PelagoRestartCheckFinding } from '../../../shared/ztc-bots/pelago-restart-check-contract'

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

const EXTRA_ACTION_HINTS: Readonly<Record<PelagoDigestLocale, Readonly<Record<ExtraRestartCheckActionKey, string>>>> = {
  en: {
    agents_settings: 'install or check this program in Settings -> Agents',
    accounts_settings: 'sign in under Settings -> Accounts',
    model_routing: 'open Model Routing Center to fix',
    employee_settings: 'open this employee settings to update',
    company_tools_mcp: 'open Integrations -> MCP to fix',
    company_tools_providers: 'open Integrations -> Services to reconnect',
    company_tools_vault: 'open Shared Hub -> Shared Tools to update'
  },
  zh: {
    agents_settings: '去「设置 -> 员工程序」安装或查看',
    accounts_settings: '去「设置 -> 账号」重新登录',
    model_routing: '去「模型路由中心」修改',
    employee_settings: '打开这位员工的设置修改',
    company_tools_mcp: '去「集成 -> 工具服务」查看',
    company_tools_providers: '去「集成 -> 外部服务」重新登录',
    company_tools_vault: '去「公司共享 -> 共用工具」修改'
  },
  'zh-Hant': {
    agents_settings: '去「設定 -> 員工程式」安裝或查看',
    accounts_settings: '去「設定 -> 帳號」重新登入',
    model_routing: '去「模型路由中心」修改',
    employee_settings: '打開這位員工的設定修改',
    company_tools_mcp: '去「整合 -> 工具服務」查看',
    company_tools_providers: '去「整合 -> 外部服務」重新登入',
    company_tools_vault: '去「公司共享 -> 共用工具」修改'
  }
}

export const EXTRA_UNCHECKED_SOURCES: Readonly<
  Record<PelagoDigestLocale, Readonly<Record<'model_routing' | 'employee_readiness' | 'company_tools', string>>>
> = {
  en: {
    model_routing: 'Model Routing Center',
    employee_readiness: 'local employee readiness',
    company_tools: 'shared external tools'
  },
  zh: {
    model_routing: '模型路由中心',
    employee_readiness: '本机员工状态',
    company_tools: '共用外部工具'
  },
  'zh-Hant': {
    model_routing: '模型路由中心',
    employee_readiness: '本機員工狀態',
    company_tools: '共用外部工具'
  }
}

export function formatExtraActionHintHost(
  target: Extract<
    PelagoRestartCheckActionTarget,
    { kind: 'agents_settings' | 'accounts_settings' | 'model_routing' | 'employee_settings' | 'company_tools' }
  >,
  locale: PelagoDigestLocale
): string {
  const table = EXTRA_ACTION_HINTS[locale]
  if (target.kind === 'company_tools') {
    return target.subTab === 'vault'
      ? table.company_tools_vault
      : target.subTab === 'providers'
        ? table.company_tools_providers
        : table.company_tools_mcp
  }
  return table[target.kind]
}

export function formatExtraRestartCheckFindingHost(
  finding: PelagoRestartCheckFinding,
  clean: (raw: string | null | undefined, max?: number) => string,
  locale: PelagoDigestLocale
): { subject: string; problem: string } | null {
  const name = clean(finding.subjectName, 60) || (locale === 'en' ? 'Unnamed item' : '未命名项')
  const rel = clean(finding.relatedName, 48)
  const step = clean(finding.stepName, 48) || (locale === 'en' ? 'a step' : '某个步骤')
  const count = Math.max(1, finding.affectedCount ?? 1)
  const isZh = locale === 'zh'
  const isHant = locale === 'zh-Hant'

  switch (finding.kind) {
    case 'automation_missing_model':
      return {
        subject: isZh ? `定时任务「${name}」` : isHant ? `定時任務「${name}」` : `Scheduled task "${name}"`,
        problem: isZh
          ? '选用的模型已停用或不在模型路由中心，到点会失败'
          : isHant
            ? '選用的模型已停用或不在模型路由中心，到點會失敗'
            : 'selected model is disabled or missing in Model Routing Center, so it will fail'
      }
    case 'automation_invalid_next_run':
      return {
        subject: isZh ? `定时任务「${name}」` : isHant ? `定時任務「${name}」` : `Scheduled task "${name}"`,
        problem: isZh
          ? '算不出下次执行时间，到点不会启动'
          : isHant
            ? '算不出下次執行時間，到點不會啟動'
            : 'next run time cannot be calculated, so it will not start'
      }
    case 'workflow_step_missing_model':
      return {
        subject: isZh ? `工作流程「${name}」` : isHant ? `工作流程「${name}」` : `Workflow "${name}"`,
        problem: isZh
          ? `步骤「${step}」选用的模型已停用或不在模型路由中心，跑到这里会失败`
          : isHant
            ? `步驟「${step}」選用的模型已停用或不在模型路由中心，執行到這裡會失敗`
            : `step "${step}" uses a disabled or missing model in Model Routing Center, so it will fail there`
      }
    case 'workflow_invalid_next_run':
      return {
        subject: isZh ? `工作流程「${name}」` : isHant ? `工作流程「${name}」` : `Workflow "${name}"`,
        problem: isZh
          ? '算不出下次定时时间，不会按计划启动'
          : isHant
            ? '算不出下次定時時間，不會按計畫啟動'
            : 'next scheduled time cannot be calculated, so it will not auto-start'
      }
    case 'paused_employee_blocks_work':
      return {
        subject: isZh ? `员工「${name}」` : isHant ? `員工「${name}」` : `Employee "${name}"`,
        problem: isZh
          ? `已暂停，名下 ${count} 项定时任务或工作流暂时不会跑`
          : isHant
            ? `已暫停，名下 ${count} 項定時任務或工作流暫時不會跑`
            : `is paused, so ${count} scheduled task(s) or workflow(s) will not run`
      }
    case 'employee_program_missing':
      return {
        subject: name,
        problem: count > 1
          ? isZh ? `没安装，影响 ${count} 位员工干活` : isHant ? `沒安裝，影響 ${count} 位員工工作` : `not installed, affecting ${count} employees`
          : isZh ? `没安装，员工「${rel || name}」没法干活` : isHant ? `沒安裝，員工「${rel || name}」無法工作` : `not installed, so "${rel || name}" cannot start`
      }
    case 'employee_not_signed_in':
      return {
        subject: name,
        problem: count > 1
          ? isZh ? `没登录，影响 ${count} 位员工` : isHant ? `沒登入，影響 ${count} 位員工` : `not signed in, affecting ${count} employees`
          : isZh ? `没登录，员工「${rel || name}」没法干活` : isHant ? `沒登入，員工「${rel || name}」無法工作` : `not signed in, so "${rel || name}" cannot work`
      }
    case 'employee_model_missing':
      return {
        subject: name,
        problem: count > 1
          ? isZh ? `模型已停用或删除，影响 ${count} 位员工` : isHant ? `模型已停用或刪除，影響 ${count} 位員工` : `model disabled or removed, affecting ${count} employees`
          : isZh ? `模型已停用或删除，员工「${rel || name}」没法干活` : isHant ? `模型已停用或刪除，員工「${rel || name}」無法工作` : `model disabled or removed, so "${rel || name}" cannot run`
      }
    case 'employee_provider_no_key':
      return {
        subject: name === 'Model Routing Center' ? (isZh || isHant ? '模型路由中心' : name) : name,
        problem: count > 1
          ? isZh ? `没有可用密钥，影响 ${count} 位员工` : isHant ? `沒有可用金鑰，影響 ${count} 位員工` : `no usable key, affecting ${count} employees`
          : isZh ? `没有可用密钥，员工「${rel || name}」发不出请求` : isHant ? `沒有可用金鑰，員工「${rel || name}」發不出請求` : `no usable key, so "${rel || name}" cannot send requests`
      }
    case 'company_tool_mcp_failed':
      return {
        subject: isZh ? `外部工具「${name}」` : isHant ? `外部工具「${name}」` : `Tool "${name}"`,
        problem: isZh ? '上次检查失败或需要重新登录，员工暂时用不了' : isHant ? '上次檢查失敗或需要重新登入，員工暫時用不了' : 'failed its check or needs sign-in, so employees cannot use it'
      }
    case 'company_tool_api_failed':
      return {
        subject: isZh ? `共用接口「${name}」` : isHant ? `共用介面「${name}」` : `Web service "${name}"`,
        problem: isZh ? '缺少密钥或上次检查失败，员工调不通' : isHant ? '缺少金鑰或上次檢查失敗，員工呼叫會失敗' : 'missing key or failed its last check, so calls will fail'
      }
    case 'company_tool_server_failed':
      return {
        subject: isZh ? `共用服务器「${name}」` : isHant ? `共用伺服器「${name}」` : `Server "${name}"`,
        problem: isZh ? '缺少登录信息或上次连接失败，员工连不上' : isHant ? '缺少登入資訊或上次連線失敗，員工連不上' : 'missing login or failed its last check, so employees cannot connect'
      }
    case 'company_tool_google_disconnected':
      return {
        subject: 'Google',
        problem: isZh ? '账号已断开，重新登录后员工才能继续用' : isHant ? '帳號已斷開，重新登入後員工才能繼續用' : 'account disconnected; sign in again so employees can use it'
      }
    case 'employee_tool_sign_in_required':
      return {
        subject: isZh ? `员工「${name}」` : isHant ? `員工「${name}」` : `Employee "${name}"`,
        problem: rel
          ? isZh ? `外部工具「${rel}」需要重新登录，目前用不了` : isHant ? `外部工具「${rel}」需要重新登入，目前用不了` : `external tool "${rel}" needs sign-in before it can run`
          : isZh ? '绑定的外部工具需要重新登录，目前用不了' : isHant ? '綁定的外部工具需要重新登入，目前用不了' : 'an external tool needs sign-in before it can run'
      }
    default:
      return null
  }
}
