// Host-only browser element classifier using a strict positive allowlist (trilingual en/zh/zh-Hant, ASCII \uXXXX escapes).
// Only explicitly harmless navigation/view/UI controls may share a site-level matter approval; everything else stands alone.
import type {
  PelagoApprovalBoundary,
  PelagoApprovalBoundaryDetail
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so'
import { addressSpeaksOfMoney, labelMayPay, labelPays } from './pelago-direct-browser-money'
import type { MatterScope } from './pelago-direct-matter-scope'

/** What sends an ordinary form. The whole button has to say just that; an order is none of them. */
const FORM_SUBMIT_LABEL_RE =
  /^(?:submit(?:\s+(?:form|request|application|feedback|entry|response))?|send\s+form|\u63d0\u4ea4(?:\u8868\u5355|\u8868\u55ae)?|\u9012\u4ea4|\u905e\u4ea4)$/i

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
    !labelMayPay(normalized) &&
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
  if (labelPays(combined)) {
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

/** The owner's words for sending a form are no yes to an order. One that spends money is always asked about: only the
 *  sheet shows the owner what stands on the page, such as the price. */
export function classifyBrowserActionApprovalBoundary(input: {
  toolName: string
  args?: Record<string, unknown>
  domain?: string
  url?: string
  elementLabel?: string
  elementRole?: string
  /** Something else on the open page speaks of an order or a payment. */
  isMoneyPlace?: boolean
  balanced: boolean
}): {
  boundary: PelagoApprovalBoundary
  boundaryTarget?: string
  boundaryDetail: PelagoApprovalBoundaryDetail
  matterScope: MatterScope | null
  ownerSaidSoRequest: OwnerSaidSoActionRequest | null
} {
  const domain = input.domain?.trim().toLowerCase()
  const byLabel = classifyBrowserBoundary({
    toolName: input.toolName,
    args: input.args,
    domain,
    elementLabel: input.elementLabel,
    elementRole: input.elementRole,
    balanced: input.balanced
  })
  const isMoneyPlace = input.isMoneyPlace === true || addressSpeaksOfMoney(input.url ?? '')
  // One yes for turning the pages of a site does not hold where the next page may be the order.
  const res = isMoneyPlace ? { ...byLabel, matterScope: null } : byLabel
  const isAsked = input.balanced && res.boundary === 'outward' && Boolean(domain)
  const isPlainForm =
    res.boundaryDetail.actionKind === 'browser_act' &&
    isFormSubmitBrowserButton(input.elementLabel) &&
    !isMoneyPlace
  if (!isAsked || !domain || !isPlainForm) {
    return { ...res, ownerSaidSoRequest: null }
  }
  const aliases = input.url ? [input.url] : []
  return {
    ...res,
    ownerSaidSoRequest: {
      boundary: 'outward',
      actionKind: 'browser_act',
      destination: domain,
      destinationAliases: [domain, ...aliases],
      requiredDestinations: [{ primary: domain, aliases }],
      isSingleDefaultDestination: false
    }
  }
}
