// Host-only browser element classifier using a strict positive allowlist (trilingual en/zh/zh-Hant, ASCII \uXXXX escapes).
// Only explicitly harmless navigation/view/UI controls may share a site-level matter approval; everything else stands alone.
import type {
  PelagoApprovalBoundary,
  PelagoApprovalBoundaryDetail
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so'
import type { MatterScope } from './pelago-direct-matter-scope'

const PAY_ORDER_RE =
  /(?:\b(?:pay(?:\s+now)?|checkout|purchase|buy(?:\s+now)?|place\s+(?:your\s+)?order|confirm\s+(?:your\s+)?order|complete\s+(?:your\s+)?order|order\s+now|confirm\s+payment|approve\s+payment|subscribe|billing|charge|transfer|wire|remit|withdraw|refund|donate|book\s+now|bid)\b|\u4ed8\u6b3e|\u652f\u4ed8|\u7acb\u5373\u4ed8\u6b3e|\u7acb\u5373\u652f\u4ed8|\u7acb\u5373\u62a2\u8d2d|\u7acb\u5373\u6436\u8cfc|\u62a2\u8d2d|\u6436\u8cfc|\u53bb\u4ed8\u6b3e|\u53bb\u652f\u4ed8|\u7ed3\u7b97|\u7d50\u7b97|\u7ed3\u8d26|\u7d50\u5e33|\u4e0b\u5355|\u4e0b\u55ae|\u8ba2\u8d2d|\u8a02\u8cfc|\u63d0\u4ea4\u8ba2\u5355|\u63d0\u4ea4\u8a02\u55ae|\u786e\u8ba4\u4e0b\u5355|\u78ba\u8a8d\u4e0b\u55ae|\u786e\u8ba4\u652f\u4ed8|\u78ba\u8a8d\u652f\u4ed8|\u8d2d\u4e70|\u8cfc\u8cb7|\u5145\u503c|\u7eed\u8d39|\u7e8c\u8cbb|\u8f6c\u8d26|\u8f49\u5e33|\u6c47\u6b3e|\u532f\u6b3e|\u63d0\u73b0|\u63d0\u73fe|\u9000\u6b3e|\u4e70\u5355|\u8cb7\u55ae|\u51fa\u4ef7|\u51fa\u50f9|\u5f00\u901a|\u958b\u901a|\u6350\u6b3e)/i

const FORM_SUBMIT_LABEL_RE =
  /^(?:submit(?:\s+(?:form|order|request|application|feedback|entry|response))?|send\s+form|\u63d0\u4ea4(?:\u8868\u5355|\u8868\u55ae)?|\u9012\u4ea4|\u905e\u4ea4)$/i

/** On a shop's checkout "Submit order" spends money, whatever the owner said about filling in a form. */
const CHECKOUT_PAGE_RE = /\b(?:checkout|cart|basket|pay|payment|payments|billing|purchase|order|orders)\b/i

function submitsOrderAtCheckout(elementLabel: string | undefined, url: string | undefined): boolean {
  return /\border\b/i.test(elementLabel ?? '') && CHECKOUT_PAGE_RE.test(url ?? '')
}

const DELETE_RE =
  /(?:\b(?:delete|remove|destroy|erase|purge|deactivate|close\s+account|terminate|revoke)\b|\u5220\u9664|\u522a\u9664|\u6c38\u4e45\u5220\u9664|\u6c38\u4e45\u522a\u9664|\u6ce8\u9500|\u8a3b\u92b7|\u9500\u6bc1|\u92b7\u6bc0|\u6e05\u7a7a|\u79fb\u9664)/i

// Strict positive allowlist: entire normalized button label MUST match one of these harmless UI/view controls.
const HARMLESS_BROWSER_LABEL_RE = new RegExp(
  `^(?:${[
    // Next / previous page
    'next(?:\\s+page)?|prev(?:ious)?(?:\\s+page)?|page\\s+\\d+|\\u4e0b\\u4e00\\u9875|\\u4e0b\\u4e00\\u9801|\\u4e0b\\u9875|\\u4e0b\\u9801|\\u4e0a\\u4e00\\u9875|\\u4e0a\\u4e00\\u9801|\\u4e0a\\u9875|\\u4e0a\\u9801|\\u7ffb\\u9875|\\u7ffb\\u9801|\\u540e\\u4e00\\u9875|\\u5f8c\\u4e00\\u9801|\\u524d\\u4e00\\u9875|\\u524d\\u4e00\\u9801',
    // Expand / collapse / load more
    'expand(?:\\s+all)?|collapse(?:\\s+all)?|show\\s+more|show\\s+less|read\\s+more|see\\s+more|see\\s+less|view\\s+more|view\\s+less|load\\s+more|unfold|fold|\\u5c55\\u5f00(?:\\u5168\\u90e8)?|\\u5c55\\u958b(?:\\u5168\\u90e8)?|\\u6536\\u8d77(?:\\u5168\\u90e8|\\u8be6\\u60c5|\\u8a73\\u60c5)?|\\u6298\\u53e0|\\u647a\\u758a|\\u663e\\u793a\\u66f4\\u591a|\\u986f\\u793a\\u66f4\\u591a|\\u52a0\\u8f7d\\u66f4\\u591a|\\u8f09\\u5165\\u66f4\\u591a|\\u67e5\\u770b\\u66f4\\u591a',
    // More
    'more(?:\\s+(?:options|info|items))?|\\u66f4\\u591a(?:\\u9009\\u9879|\\u9078\\u9805)?',
    // Search / filter / sort
    'search|find|filters?|sort(?:\\s+by)?|\\u641c\\u7d22|\\u641c\\u5c0b|\\u67e5\\u627e|\\u68c0\\u7d22|\\u6aa2\\u7d22|\\u7b5b\\u9009|\\u7be9\\u9078|\\u8fc7\\u6ee4|\\u904e\\u6ffe|\\u6392\\u5e8f|\\u5347\\u5e8f|\\u964d\\u5e8f',
    // Tabs / menu / navigation
    'tabs?|menu|open\\s+menu|close\\s+menu|toggle\\s+menu|navigation|nav|sidebar|\\u6807\\u7b7e\\u9875|\\u6a19\\u7c64\\u9801|\\u5207\\u6362\\u6807\\u7b7e|\\u5207\\u63db\\u6a19\\u7c64|\\u83dc\\u5355|\\u83dc\\u55ae|\\u9009\\u5355|\\u9078\\u55ae|\\u76ee\\u5f55|\\u76ee\\u9304|\\u5bfc\\u822a|\\u5c0e\\u822a|\\u4fa7\\u8fb9\\u680f|\\u5074\\u908a\\u6b04|\\u6253\\u5f00\\u83dc\\u5355|\\u6253\\u958b\\u83dc\\u55ae|\\u6536\\u8d77\\u83dc\\u5355|\\u6536\\u8d77\\u83dc\\u55ae',
    // Close modal / popup / dismiss (never bare "Close" / "关闭")
    'close\\s+(?:modal|dialog|popup|drawer|panel|banner|overlay|preview|lightbox|window|tip|notice)|dismiss|\\u5173\\u95ed\\u5f39\\u7a97|\\u95dc\\u9589\\u5f48\\u7a97|\\u5173\\u95ed\\u5f39\\u6846|\\u95dc\\u9589\\u5f48\\u6846|\\u5173\\u95ed\\u63d0\\u793a|\\u95dc\\u9589\\u63d0\\u793a|\\u5173\\u95ed\\u6d6e\\u5c42|\\u95dc\\u9589\\u6d6e\\u5c64|\\u5173\\u95ed\\u9884\\u89c8|\\u95dc\\u9589\\u9810\\u89bd|\\u6536\\u8d77\\u5f39\\u7a97|\\u6536\\u8d77\\u5f48\\u7a97',
    // Back / return
    'back|go\\s+back|return|\\u8fd4\\u56de(?:\\u4e0a\\u4e00\\u9875|\\u4e0a\\u4e00\\u9801)?|\\u540e\\u9000|\\u5f8c\\u9000|\\u56de\\u9000',
    // View details / preview
    '(?:view|see|show)\\s+details?|details?|preview|overview|\\u67e5\\u770b\\u8be6\\u60c5|\\u67e5\\u770b\\u8a73\\u60c5|\\u8be6\\u60c5|\\u8a73\\u60c5|\\u67e5\\u770b\\u5b8c\\u6574|\\u9884\\u89c8|\\u9810\\u89bd|\\u67e5\\u770b\\u5168\\u90e8',
    // Media playback controls
    'play|pause|mute|unmute|fullscreen|exit\\s+fullscreen|volume|captions?|subtitles?|\\u64ad\\u653e|\\u6682\\u505c|\\u9759\\u97f3|\\u975c\\u97f3|\\u53d6\\u6d88\\u9759\\u97f3|\\u53d6\\u6d88\\u975c\\u97f3|\\u5168\\u5c4f|\\u5168\\u87a2\\u5e55|\\u9000\\u51fa\\u5168\\u5c4f|\\u9000\\u51fa\\u5168\\u87a2\\u5e55|\\u5b57\\u5e55',
    // Language / theme / scroll top
    '(?:switch|change)\\s+language|language|english|\\u4e2d\\u6587|\\u7b80\\u4f53\\u4e2d\\u6587|\\u7e41\\u9ad4\\u4e2d\\u6587|\\u5207\\u6362\\u8bed\\u8a00|\\u5207\\u63db\\u8a9e\\u8a00|\\u8bed\\u8a00\\u5207\\u6362|\\u8a9e\\u8a00\\u5207\\u63db|\\u8bed\\u8a00|\\u8a9e\\u8a00|(?:dark|light)\\s+mode|\\u5207\\u6362\\u4e3b\\u9898|\\u5207\\u63db\\u4e3b\\u984c|\\u6df1\\u8272\\u6a21\\u5f0f|\\u6d45\\u8272\\u6a21\\u5f0f|\\u6dfa\\u8272\\u6a21\\u5f0f|back\\s+to\\s+top|scroll\\s+to\\s+top|\\u56de\\u5230\\u9876\\u90e8|\\u56de\\u5230\\u9802\\u90e8|\\u8fd4\\u56de\\u9876\\u90e8|\\u8fd4\\u56de\\u9802\\u90e8'
  ].join('|')})$`,
  'i'
)

const DECORATIVE_EDGE_RE =
  /^[\s<>\u00ab\u00bb\u2039\u203a\u2192\u2190\u2191\u2193\u00d7\u2715\u2716+\u00b7\u2022\u2026.,:;!?-]+|[\s<>\u00ab\u00bb\u2039\u203a\u2192\u2190\u2191\u2193\u00d7\u2715\u2716+\u00b7\u2022\u2026.,:;!?-]+$/g

export function isHarmlessBrowserControl(input: {
  toolName: string
  args?: Record<string, unknown>
  elementLabel?: string
}): boolean {
  if (input.toolName === 'browser_type' && input.args?.submit === true) {
    return false
  }
  const raw = input.elementLabel?.trim() ?? ''
  if (!raw || raw.length > 40) {
    return false
  }
  const normalized = raw.replace(DECORATIVE_EDGE_RE, '').replace(/\s+/g, ' ').trim()
  if (!normalized) {
    return false
  }
  return HARMLESS_BROWSER_LABEL_RE.test(normalized)
}

export function isFormSubmitBrowserButton(elementLabel: string | undefined): boolean {
  const raw = elementLabel?.trim() ?? ''
  if (!raw || raw.length > 48) {
    return false
  }
  const normalized = raw.replace(DECORATIVE_EDGE_RE, '').replace(/\s+/g, ' ').trim()
  return (
    Boolean(normalized) &&
    FORM_SUBMIT_LABEL_RE.test(normalized) &&
    !PAY_ORDER_RE.test(normalized) &&
    !DELETE_RE.test(normalized)
  )
}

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
  if (isHarmlessBrowserControl({ toolName: input.toolName, args: input.args, elementLabel: label })) {
    return {
      boundary: 'outward',
      ...(domain ? { boundaryTarget: domain } : {}),
      boundaryDetail: { actionKind: 'browser_act', ...(domain ? { target: domain } : {}) },
      matterScope: input.balanced && domain ? { kind: 'outward', key: `outward:browser:${domain}` } : null
    }
  }
  return {
    boundary: 'outward',
    ...(displayTarget ? { boundaryTarget: displayTarget } : {}),
    boundaryDetail: { actionKind: 'browser_act', ...(displayTarget ? { target: displayTarget } : {}) },
    matterScope: null
  }
}

export function classifyBrowserActionApprovalBoundary(input: {
  toolName: string
  args?: Record<string, unknown>
  domain?: string
  url?: string
  elementLabel?: string
  elementRole?: string
  balanced: boolean
}): {
  boundary: PelagoApprovalBoundary
  boundaryTarget?: string
  boundaryDetail: PelagoApprovalBoundaryDetail
  matterScope: MatterScope | null
  ownerSaidSoRequest: OwnerSaidSoActionRequest | null
} {
  const domain = input.domain?.trim().toLowerCase()
  const res = classifyBrowserBoundary({
    toolName: input.toolName,
    args: input.args,
    domain,
    elementLabel: input.elementLabel,
    elementRole: input.elementRole,
    balanced: input.balanced
  })
  const allowOwnerSaidSo =
    input.balanced &&
    res.boundary === 'outward' &&
    res.boundaryDetail.actionKind === 'browser_act' &&
    Boolean(domain) &&
    isFormSubmitBrowserButton(input.elementLabel) &&
    !submitsOrderAtCheckout(input.elementLabel, input.url)
  return {
    ...res,
    ownerSaidSoRequest:
      allowOwnerSaidSo && domain
        ? {
            boundary: 'outward',
            actionKind: 'browser_act',
            destination: domain,
            destinationAliases: [domain, ...(input.url ? [input.url] : [])],
            requiredDestinations: [{ primary: domain, aliases: input.url ? [input.url] : [] }],
            isSingleDefaultDestination: false
          }
        : null
  }
}
