// Host-only browser element sensitivity classifier (trilingual en/zh/zh-Hant, ASCII \uXXXX escapes).
// Payment, order, delete, authorize, send/publish/submit buttons and unreadable element labels always stand alone.
import type {
  PelagoApprovalBoundary,
  PelagoApprovalBoundaryDetail
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { MatterScope } from './pelago-direct-matter-scope'

const PAY_ORDER_RE =
  /(?:\b(?:pay(?:\s+now)?|checkout|purchase|buy(?:\s+now)?|place\s+order|confirm\s+order|confirm\s+payment|approve\s+payment|subscribe|billing|charge|transfer|wire|remit|withdraw|refund)\b|\u4ed8\u6b3e|\u652f\u4ed8|\u7acb\u5373\u4ed8\u6b3e|\u7acb\u5373\u652f\u4ed8|\u53bb\u4ed8\u6b3e|\u53bb\u652f\u4ed8|\u7ed3\u7b97|\u7d50\u7b97|\u7ed3\u8d26|\u7d50\u5e33|\u4e0b\u5355|\u4e0b\u55ae|\u63d0\u4ea4\u8ba2\u5355|\u63d0\u4ea4\u8a02\u55ae|\u786e\u8ba4\u4e0b\u5355|\u78ba\u8a8d\u4e0b\u55ae|\u786e\u8ba4\u652f\u4ed8|\u78ba\u8a8d\u652f\u4ed8|\u8d2d\u4e70|\u8cfc\u8cb7|\u5145\u503c|\u7eed\u8d39|\u7e8c\u8cbb|\u8f6c\u8d26|\u8f49\u5e33|\u6c47\u6b3e|\u532f\u6b3e|\u63d0\u73b0|\u63d0\u73fe|\u9000\u6b3e|\u4e70\u5355|\u8cb7\u55ae)/i

const DELETE_RE =
  /(?:\b(?:delete|remove|destroy|erase|purge|deactivate|close\s+account|terminate|revoke)\b|\u5220\u9664|\u522a\u9664|\u6c38\u4e45\u5220\u9664|\u6c38\u4e45\u522a\u9664|\u6ce8\u9500|\u8a3b\u92b7|\u9500\u6bc1|\u92b7\u6bc0|\u6e05\u7a7a|\u79fb\u9664)/i

const AUTHORIZE_RE =
  /(?:\b(?:authorize|authorise|grant|allow\s+access|consent|approve|trust|connect\s+account|oauth)\b|\u6388\u6743|\u6388\u6b0a|\u5141\u8bb8\u8bbf\u95ee|\u5141\u8a31\u5b58\u53d6|\u540c\u610f\u6388\u6743|\u540c\u610f\u6388\u6b0a|\u786e\u8ba4\u6388\u6743|\u78ba\u8a8d\u6388\u6b0a|\u6279\u51c6)/i

const SEND_SUBMIT_RE =
  /(?:\b(?:send|submit|post|publish|reply|share|broadcast|invite)\b|\u53d1\u9001|\u767c\u9001|\u50b3\u9001|\u53d1\u51fa|\u767c\u51fa|\u63d0\u4ea4|\u53d1\u5e03|\u767c\u5e03|\u53d1\u8868|\u767c\u8868|\u53d1\u90ae\u4ef6|\u767c\u90f5\u4ef6|\u56de\u590d|\u56de\u8986|\u7fa4\u53d1|\u7fa4\u767c|\u9080\u8bf7|\u9080\u8acb)/i

export function classifyBrowserBoundary(input: {
  toolName: string
  args?: Record<string, unknown>
  domain?: string
  elementLabel?: string
  elementRole?: string
  balanced: boolean
}): {
  boundary: PelagoApprovalBoundary
  boundaryTarget?: string
  boundaryDetail: PelagoApprovalBoundaryDetail
  matterScope: MatterScope | null
} {
  const domain = input.domain?.trim().toLowerCase()
  const label = input.elementLabel?.trim() ?? ''
  const role = input.elementRole?.trim() ?? ''
  const combined = `${label} ${role}`.trim()
  const displayTarget = label && domain ? `${domain} (${label})` : domain || label || undefined

  // Unreadable / blank element text: fail closed to standalone unclear approval.
  if (!label) {
    return {
      boundary: 'unclear',
      ...(displayTarget ? { boundaryTarget: displayTarget } : {}),
      boundaryDetail: { actionKind: 'unclear', ...(displayTarget ? { target: displayTarget } : {}) },
      matterScope: null
    }
  }
  if (PAY_ORDER_RE.test(combined)) {
    return {
      boundary: 'outward',
      ...(displayTarget ? { boundaryTarget: displayTarget } : {}),
      boundaryDetail: { actionKind: 'pay', ...(displayTarget ? { target: displayTarget } : {}) },
      matterScope: null
    }
  }
  if (DELETE_RE.test(combined)) {
    return {
      boundary: 'lasting_delete',
      ...(displayTarget ? { boundaryTarget: displayTarget } : {}),
      boundaryDetail: { actionKind: 'lasting_delete', ...(displayTarget ? { target: displayTarget } : {}) },
      matterScope: null
    }
  }
  const isSubmit = input.toolName === 'browser_type' && input.args?.submit === true
  if (isSubmit || AUTHORIZE_RE.test(combined) || SEND_SUBMIT_RE.test(combined)) {
    return {
      boundary: 'outward',
      ...(displayTarget ? { boundaryTarget: displayTarget } : {}),
      boundaryDetail: { actionKind: 'browser_act', ...(displayTarget ? { target: displayTarget } : {}) },
      matterScope: null
    }
  }
  return {
    boundary: 'outward',
    ...(domain ? { boundaryTarget: domain } : {}),
    boundaryDetail: { actionKind: 'browser_act', ...(domain ? { target: domain } : {}) },
    matterScope: input.balanced && domain ? { kind: 'outward', key: `outward:browser:${domain}` } : null
  }
}
