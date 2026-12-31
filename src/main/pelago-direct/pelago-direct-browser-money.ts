// Whether a click or a page has to do with money. What a page says is untrusted: a word about money only ever makes
// the check stricter, and a page without one proves nothing about the button, which is judged by itself as well.
import type { ControlledBrowserTargetPeek } from './pelago-direct-browser-port'

const EN_PAYS =
  'pay|pays|paying|payments?|check\\s?out|purchase[sd]?|buy|buying|(?<!sort )(?<!in )orders?(?! by)|ordering|' +
  'subscribe|billing|charge|transfer|wire|remit|withdraw|refund|donate|donation|book|booking|bid|top\\s?up|' +
  'recharge|sponsor'
const ZH_PAYS =
  '\\u4ed8\\u6b3e|\\u652f\\u4ed8|\\u7acb\\u5373\\u4ed8\\u6b3e|\\u7acb\\u5373\\u62a2\\u8d2d|\\u7acb\\u5373\\u6436\\u8cfc|\\u62a2\\u8d2d|' +
  '\\u6436\\u8cfc|\\u53bb\\u4ed8\\u6b3e|\\u7ed3\\u7b97|\\u7d50\\u7b97|\\u7ed3\\u8d26|\\u7d50\\u5e33|' +
  '\\u7ed3\\u5e10|\\u4e0b\\u5355|\\u4e0b\\u55ae|\\u8ba2\\u8d2d|\\u8a02\\u8cfc|\\u63d0\\u4ea4\\u8ba2\\u5355|' +
  '\\u63d0\\u4ea4\\u8a02\\u55ae|\\u786e\\u8ba4\\u4e0b\\u5355|\\u78ba\\u8a8d\\u4e0b\\u55ae|\\u8d2d\\u4e70|\\u8cfc\\u8cb7|\\u5145\\u503c|' +
  '\\u7eed\\u8d39|\\u7e8c\\u8cbb|\\u8f6c\\u8d26|\\u8f49\\u5e33|\\u6c47\\u6b3e|\\u532f\\u6b3e|' +
  '\\u63d0\\u73b0|\\u63d0\\u73fe|\\u9000\\u6b3e|\\u4e70\\u5355|\\u8cb7\\u55ae|\\u51fa\\u4ef7|' +
  '\\u51fa\\u50f9|\\u5f00\\u901a|\\u958b\\u901a|\\u6350\\u6b3e|\\u6350\\u8d60|\\u6350\\u8d08|' +
  '\\u6253\\u8d4f|\\u6253\\u8cde|\\u9884\\u8ba2|\\u9810\\u8a02|\\u8ba2\\u9605|\\u8a02\\u95b1|' +
  '\\u7f34\\u8d39|\\u7e73\\u8cbb|\\u4ed8\\u8d39|\\u4ed8\\u8cbb|\\u79df\\u8d41|\\u79df\\u8cc3|' +
  '\\u62cd\\u4e0b|\\u8ba4\\u8d2d|\\u8a8d\\u8cfc|\\u6295\\u4fdd|\\u7eed\\u8ba2|\\u7e8c\\u8a02|' +
  '\\u7acb\\u5373\\u4e70|\\u7acb\\u5373\\u8cb7|\\u7acb\\u5373\\u8d2d|\\u7acb\\u5373\\u8cfc|\\u7acb\\u5373\\u8ba2|\\u7acb\\u5373\\u8a02|' +
  '\\u53bb\\u8d2d|\\u53bb\\u8cfc|\\u6211\\u8981\\u4e70|\\u6211\\u8981\\u8cb7|\\u8d5e\\u52a9|\\u8d0a\\u52a9'
/** The button itself buys, pays, orders, books, subscribes or donates. */
const PAYS_RE = new RegExp(`\\b(?:${EN_PAYS})\\b|${ZH_PAYS}`, 'i')

/** One sign for "pay", "buy", "order", "rent" or "donate" anywhere in a label, a price, or something sold by the month. */
const MAY_PAY_RE = new RegExp(
  '[\u4ed8\u8d2d\u8cfc\u4e70\u8cb7\u8ba2\u8a02\u7f34\u7e73\u6350\u79df]|' +
    '[$\\u20ac\\u00a3\\u00a5\\u20b9]\\s?\\d|\\d\\s?(?:\\u5143|usd|eur|gbp|cny|rmb|\\u20ac)|' +
    '\\b(?:cart|basket|premium|membership|plan|trial|renew|upgrade|reserve|reservation|rent|deposit|invest)\\b',
  'i'
)

const PLACE_WORDS =
  'check[\\s_-]?outs?|carts?|baskets?|payments?|billing|invoices?|(?<!sort )(?<!in )orders?(?! by)|' +
  'credit\\s+card|card\\s+number|grand\\s+total|subtotal|shipping\\s+address'
const ZH_PLACE_WORDS =
  '\\u8ba2\\u5355|\\u8a02\\u55ae|\\u8d2d\\u7269\\u8f66|\\u8cfc\\u7269\\u8eca|\\u8d2d\\u7269\\u888b|\\u8cfc\\u7269\\u888b|' +
  '\\u6536\\u94f6\\u53f0|\\u6536\\u9280\\u53f0|\\u8d26\\u5355|\\u5e33\\u55ae|\\u7ed3\\u7b97|\\u7d50\\u7b97|' +
  '\\u4ed8\\u6b3e|\\u652f\\u4ed8\\u65b9\\u5f0f|\\u652f\\u4ed8\\u91d1\\u989d|\\u652f\\u4ed8\\u91d1\\u984d|\\u5e94\\u4ed8|\\u61c9\\u4ed8|' +
  '\\u5408\\u8ba1|\\u5408\\u8a08|\\u603b\\u4ef7|\\u7e3d\\u50f9|\\u4fe1\\u7528\\u5361|\\u94f6\\u884c\\u5361|' +
  '\\u9280\\u884c\\u5361|\\u4f18\\u60e0\\u5238|\\u512a\\u60e0\\u5238|\\u6536\\u8d27\\u5730\\u5740|\\u6536\\u8ca8\\u5730\\u5740'
const whole = (words: string): string => `(?<![a-z])(?:${words})(?![a-z])`

/** On a page that says one of these, every form that is sent may be the order. As text, for use inside the page too. */
export const MONEY_PAGE_SOURCE = `${whole(PLACE_WORDS)}|${ZH_PLACE_WORDS}`
const MONEY_PAGE_RE = new RegExp(MONEY_PAGE_SOURCE, 'i')
const MONEY_ADDRESS_RE = new RegExp(
  `${whole(`${PLACE_WORDS}|${EN_PAYS}|subscriptions?|bookings?|donations?`)}|${ZH_PLACE_WORDS}|${ZH_PAYS}`,
  'i'
)
/** Whoever takes the money often does so in a frame of their own. */
const PAY_FRAME_RE = /stripe|paypal|braintree|adyen|klarna|alipay|wechatpay|unionpay|checkout|squareup/i

/** What people see: full-width letters, letters with invisible signs between them and dressed-up edges are one word. */
export function plainLabel(text: string): string {
  return text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim()
}

/** `/check%6Fut`, `/placeOrder`, `?step=payment`, `#/cart`. */
function wordsOfAddress(url: string): string {
  let text = url
  try {
    text = decodeURIComponent(url)
  } catch {
    // Not an encoded address: read as it is.
  }
  return plainLabel(text)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\W\d]+/g, (gap) => (/[\u0080-\uffff]/.test(gap) ? gap : ' '))
}

export const labelPays = (label: string): boolean => PAYS_RE.test(plainLabel(label))
export const labelMayPay = (label: string): boolean =>
  labelPays(label) || MAY_PAY_RE.test(plainLabel(label))
export const addressSpeaksOfMoney = (url: string): boolean =>
  MONEY_ADDRESS_RE.test(wordsOfAddress(url))

/** From what the page shows: its text, its buttons and fields, and the frames of others in it. */
export function pageSpeaksOfMoney(texts: readonly string[], frames: readonly string[] = []): boolean {
  return (
    texts.some((text) => MONEY_PAGE_RE.test(plainLabel(text))) ||
    frames.some((frame) => PAY_FRAME_RE.test(frame))
  )
}

const TYPED_IN_RE = /^(?:text|search|email|tel|url|number|date|time|month|week|datetime-local|checkbox|radio|password|file|range|color)$/

/** Whether this call may send the order: it presses something on such a page, not a field or a link. */
export function maySendOrder(
  toolName: string,
  args: Record<string, unknown>,
  peek: ControlledBrowserTargetPeek
): boolean {
  const { element } = peek
  const isPressed =
    toolName === 'browser_type'
      ? args.submit === true
      : element !== null &&
        !(element.tag === 'a' && element.role === 'link' && Boolean(element.href)) &&
        !/^(?:textarea|select)$/.test(element.tag) &&
        !(element.tag === 'input' && TYPED_IN_RE.test(element.inputType ?? 'text'))
  return isPressed && isMoneyPlace(peek)
}

/** Whether the address or anything on the open page speaks of an order or a payment. */
export function isMoneyPlace(
  peek: Pick<ControlledBrowserTargetPeek, 'currentUrl' | 'pageTitle' | 'filledIn' | 'hasMoneyWords'>
): boolean {
  return (
    peek.hasMoneyWords === true ||
    addressSpeaksOfMoney(peek.currentUrl) ||
    pageSpeaksOfMoney([peek.pageTitle, ...(peek.filledIn ?? []).map(({ label }) => label)])
  )
}
