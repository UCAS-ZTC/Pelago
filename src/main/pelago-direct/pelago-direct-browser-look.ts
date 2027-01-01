// Tells looking around on a web page (turning a page, following a link, filling a field that is not sent yet) from
// acting on the site. Opening an address never asks, so a click that does no more than that does not either.
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { isHarmlessBrowserControl } from './pelago-direct-browser-boundary'
import { isMoneyPlace, labelPays } from './pelago-direct-browser-money'
import { assertControlledBrowserUrlSyntactic } from './pelago-direct-browser-guard'
import type {
  ControlledBrowserElementPreview,
  ControlledBrowserTargetPeek
} from './pelago-direct-browser-port'

const HIGH_RISK_ACTION_RE =
  /(?:\b(?:pay|pay\s+now|checkout|purchase|place\s+order|confirm\s+order|confirm\s+payment|approve\s+payment|transfer|wire\s+transfer|remit|withdraw|refund|delete\s+account|close\s+account|deactivate\s+account|terminate\s+account|destroy|publish\s+release)\b|\u652f\u4ed8|\u4ed8\u6b3e|\u7acb\u5373\u4ed8\u6b3e|\u786e\u8ba4\u4e0b\u5355|\u786e\u8ba4\u652f\u4ed8|\u8f6c\u8d26|\u6c47\u6b3e|\u63d0\u73b0|\u6ce8\u9500|\u5220\u9664\u8d26\u53f7|\u6c38\u4e45\u5220\u9664)/i

const ACTION_WORDS: ReadonlySet<string> = new Set(
  (
    'accept activate add agree approve authorize ban bid block book buy cancel checkout clear close confirm create ' +
    'deactivate decline delete deny destroy disable donate downvote enable erase follow invite join leave like logout ' +
    'merge order pay post publish purchase purge refund register reject remove renew report reset resolve restore ' +
    'retweet revoke rsvp save send share signout star submit subscribe terminate transfer unfollow unlike unsubscribe ' +
    'unsub update upgrade upload upvote vote withdraw'
  ).split(' ')
)

// Simplified and Traditional: pay, order, buy, top up, delete, sign out, cancel, confirm, submit, publish, send, like...
const ACTION_WORDS_ZH_RE =
  /\u4ed8\u6b3e|\u652f\u4ed8(?![\u5b9d\u5bf6])|\u7ed3\u7b97|\u7d50\u7b97|\u7ed3\u8d26|\u7d50\u5e33|\u4e0b\u5355|\u4e0b\u55ae|\u8d2d\u4e70|\u8cfc\u8cb7|\u62a2\u8d2d|\u6436\u8cfc|\u5145\u503c|\u7eed\u8d39|\u7e8c\u8cbb|\u8f6c\u8d26|\u8f49\u5e33|\u63d0\u73b0|\u63d0\u73fe|\u9000\u6b3e|\u8d2d\u7269\u8f66|\u8cfc\u7269\u8eca|\u5220\u9664|\u522a\u9664|\u79fb\u9664|\u6e05\u7a7a|\u6ce8\u9500|\u8a3b\u92b7|\u9000\u51fa|\u767b\u51fa|\u53d6\u6d88|\u786e\u8ba4|\u78ba\u8a8d|\u786e\u5b9a|\u78ba\u5b9a|\u63d0\u4ea4|\u53d1\u5e03|\u767c\u5e03|\u767c\u4f48|\u53d1\u8868|\u767c\u8868|\u53d1\u9001|\u767c\u9001|\u50b3\u9001|\u8f6c\u53d1|\u8f49\u767c|\u5206\u4eab|\u70b9\u8d5e|\u9ede\u8b9a|\u6309\u8b9a|\u5173\u6ce8|\u95dc\u6ce8|\u8ffd\u8e64|\u6536\u85cf|\u8ba2\u9605|\u8a02\u95b1|\u9000\u8ba2|\u9000\u8a02|\u540c\u610f|\u62d2\u7edd|\u62d2\u7d55|\u6279\u51c6|\u6295\u7968|\u62a5\u540d|\u5831\u540d|\u9884\u7ea6|\u9810\u7d04|\u4fdd\u5b58|\u5132\u5b58|\u5f00\u901a|\u958b\u901a|\u4e3e\u62a5|\u6aa2\u8209/

const SEARCH_LABEL_RE =
  /^\W*(?:search|find|filters?|sort(?:\s+by)?|\u641c\u7d22|\u641c\u5c0b|\u67e5\u627e|\u68c0\u7d22|\u6aa2\u7d22|\u7b5b\u9009|\u7be9\u9078|\u8fc7\u6ee4|\u904e\u6ffe|\u6392\u5e8f)\W*$/i

const LONGEST_BUTTON_LIKE_LABEL = 24
const LONGEST_BUTTON_LIKE_LABEL_ZH = 8
const LONGEST_KNOWN_ADDRESS = 1900

/** True when a mutating browser call submits a form or triggers a high-risk financial/account/destructive action. */
export function isHighRiskIrreversibleBrowserAction(input: {
  toolName: string
  args: Record<string, unknown>
  elementLabel?: string
  elementRole?: string
}): boolean {
  if (input.toolName === 'browser_type' && input.args.submit === true) {
    return true
  }
  const combined = `${input.elementLabel ?? ''} ${input.elementRole ?? ''}`.trim()
  return combined.length > 0 && (HIGH_RISK_ACTION_RE.test(combined) || labelPays(combined))
}

/** A label that names something to do, not something to read. Headlines are longer and may use the same words. */
function namesAnAction(label: string): boolean {
  if (ACTION_WORDS_ZH_RE.test(label) || (/[\u0080-\uffff]/.test(label) && labelPays(label))) {
    return label.replace(/\s/g, '').length <= LONGEST_BUTTON_LIKE_LABEL_ZH
  }
  if (label.length > LONGEST_BUTTON_LIKE_LABEL) {
    return false
  }
  const words = label.toLowerCase().match(/[a-z]+/g) ?? []
  const isLeaving = /\b(?:log|sign)\s*(?:out|off|up)\b/i.test(label)
  return isLeaving || words.some((word) => ACTION_WORDS.has(word))
}

/** `/items/3/delete`, `?action=remove`, `/delete_item`; a longer slug such as `/how-to-cancel-an-order` is a title. */
function addressNamesAnAction(url: URL): boolean {
  const parts = [...url.pathname.split('/'), ...url.searchParams.keys(), ...url.searchParams.values()]
  return parts.some((part) => {
    const whole = part.toLowerCase().replace(/\.[a-z]{2,5}$/, '')
    const words = whole.split(/[^a-z]+/).filter(Boolean)
    return (
      words.length <= 2 &&
      (ACTION_WORDS.has(words.join('')) || words.some((word) => ACTION_WORDS.has(word)))
    )
  })
}

function opensAnotherPage(
  element: ControlledBrowserElementPreview,
  currentUrl: string,
  policy: { webAccessPolicy?: PelagoWebAccessPolicy; vaultSecrets?: readonly string[] }
): boolean {
  const href = element.href?.trim() ?? ''
  if (element.tag !== 'a' || element.role !== 'link' || !href || href.length > LONGEST_KNOWN_ADDRESS) {
    return false
  }
  try {
    const here = new URL(currentUrl)
    const url = new URL(href, here)
    // An address that stays on the page is a script's button.
    if (url.href.split('#')[0] === here.href.split('#')[0] && href.includes('#')) {
      return false
    }
    assertControlledBrowserUrlSyntactic(url.href, {
      domainPolicy: policy.webAccessPolicy,
      enforceDomainPolicy: true,
      strictSecretPatterns: true,
      vaultSecrets: policy.vaultSecrets
    })
    return !addressNamesAnAction(url)
  } catch {
    return false
  }
}

const isSwitch = ({ tag, inputType }: ControlledBrowserElementPreview): boolean =>
  tag === 'input' && (inputType === 'checkbox' || inputType === 'radio')

/** Many pages do these the moment the box is ticked, without anything being sent. */
const WORKS_AT_ONCE_RE =
  /\b(?:delete|remove|erase|clear|reset|close|deactivate|disable|enable|activate|publish|share|post|revoke|transfer|invite|unsubscribe|log\s*out|sign\s*out)\b|\u5220\u9664|\u522a\u9664|\u79fb\u9664|\u6e05\u7a7a|\u6ce8\u9500|\u8a3b\u92b7|\u505c\u7528|\u542f\u7528|\u555f\u7528|\u5f00\u542f|\u958b\u555f|\u5173\u95ed|\u95dc\u9589|\u516c\u5f00|\u516c\u958b|\u53d1\u5e03|\u767c\u4f48|\u767c\u5e03|\u5206\u4eab|\u9000\u51fa|\u767b\u51fa/i

/** Nothing leaves the page until it is sent; switches outside a form usually work at once. Choosing one of several or
 *  ticking a box costs nothing by itself, also in an order: the sheet for sending lists it. */
function onlyFillsIn(element: ControlledBrowserElementPreview): boolean {
  if (isSwitch(element)) {
    return element.isInForm === true && element.label.trim() !== '' && !WORKS_AT_ONCE_RE.test(element.label)
  }
  if (element.tag === 'textarea' || element.tag === 'input') {
    return true
  }
  return element.tag === 'select' && element.isInForm === true
}

/** True when the call only looks around or prepares a form. The caller has refused passwords, CAPTCHAs and the like. */
export function isBrowserLook(input: {
  toolName: string
  args: Record<string, unknown>
  peek: ControlledBrowserTargetPeek
  webAccessPolicy?: PelagoWebAccessPolicy
  vaultSecrets?: readonly string[]
}): boolean {
  const { element, currentUrl, filledIn } = input.peek
  if (!element) {
    return false
  }
  // Every form may be the order there, also one that calls itself a search.
  const isAtCheckout = isMoneyPlace(input.peek)
  if (input.toolName === 'browser_type') {
    const isSearchBox = element.inputType === 'search' || element.role === 'searchbox'
    return input.args.submit === true ? isSearchBox && !isAtCheckout : onlyFillsIn(element)
  }
  if (input.toolName === 'browser_click' && isSwitch(element)) {
    return onlyFillsIn(element)
  }
  const label = element.label.trim()
  if (input.toolName !== 'browser_click' || !label || namesAnAction(label)) {
    return false
  }
  if (opensAnotherPage(element, currentUrl, input)) {
    return true
  }
  // "Next" below a filled-in form sends it.
  return (
    !(isAtCheckout && element.isInForm === true) &&
    isHarmlessBrowserControl({ toolName: input.toolName, args: input.args, elementLabel: label }) &&
    (!filledIn?.length || SEARCH_LABEL_RE.test(label))
  )
}
