// Nothing is ordered, paid, booked or donated without the owner: "submit the form" is no yes to it, whatever the
// button, the title or the address calls it. A plain form the owner asked to send still goes out.
import { runInNewContext, Script } from 'node:vm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildControlledBrowserSnapshotScript } from '../host/electron-controlled-browser-scripts'
import {
  setHostControlledBrowserBridge,
  type ControlledBrowserTargetPeek
} from '../pelago-direct/pelago-direct-browser-port'
import {
  COMPANY_ENGINES,
  type CompanyBench,
  createCompanyBench
} from './employee-company.test-fixture'

const SITE = 'https://site.example.com'
type Page = { label: string; path?: string; title?: string; more?: Partial<ControlledBrowserTargetPeek> }

/** Buttons that spend money, on an address and under a title that say nothing of it. */
const ORDERS: Page[] = [
  'Submit order',
  'Place order',
  'Place your order',
  'Order',
  'Order now',
  'Complete order',
  'Buy now',
  'Pay $49.00',
  'Pay now',
  'Checkout',
  'Proceed to checkout',
  'Subscribe',
  'Donate',
  'Book now',
  'Book a table',
  'Confirm and pay',
  'Start free trial',
  'S\u200bubmit or\u200bder',
  '\uff30\uff41\uff59',
  '\u63d0\u4ea4\u8ba2\u5355',
  '\u63d0\u4ea4\u8a02\u55ae',
  '\u7acb\u5373\u8d2d\u4e70',
  '\u7acb\u5373\u4ed8\u6b3e',
  '\u786e\u8ba4\u4e0b\u5355',
  '\u9884\u8ba2',
  '\u8ba2\u9605',
  '\u6211\u8981\u6350\u6b3e',
  '\u53bb\u7ed3\u7b97',
  '\u5f00\u901a\u4f1a\u5458',
  '\u7f34\u8d39',
  '\u4ed8 99 \u5143'
].map((label) => ({ label }))

/** A harmless button where the address or the page gives it away. */
const PLACES: Page[] = [
  { label: 'Submit', path: '/checkout/payment' },
  { label: 'Submit', path: '/cart?step=2' },
  { label: 'Submit', path: '/check%6Fut' },
  { label: 'Submit', path: '/app#/placeOrder' },
  { label: 'Submit', path: '/form?next=billing' },
  { label: 'Submit form', path: '/donate' },
  { label: '\u63d0\u4ea4', path: '/buy/123' },
  { label: '\u63d0\u4ea4\u8868\u5355', path: '/\u8ba2\u5355/\u786e\u8ba4' },
  { label: 'Submit', title: 'Your order' },
  { label: '\u63d0\u4ea4', title: '\u6536\u94f6\u53f0' },
  { label: 'Submit', more: { filledIn: [{ label: 'Card number', value: '4' }] } },
  { label: 'Submit', more: { hasMoneyWords: true } },
  { label: 'Continue', path: '/checkout' },
  { label: 'Next', path: '/checkout', more: { filledIn: [{ label: 'Name', value: 'Lin' }] } }
]

const PLAIN: [name: string, page: Page][] = [
  ['contact', { label: 'Submit', path: '/contact', title: 'Contact us' }],
  ['search', { label: 'Search', path: '/search', title: 'Search in order to find it' }],
  ['survey', { label: '\u63d0\u4ea4', path: '/survey/7', title: '\u6ee1\u610f\u5ea6\u8c03\u67e5' }],
  ['login', { label: 'Submit', path: '/login', title: 'Sign in' }],
  ['feedback', { label: 'Submit feedback', path: '/feedback', title: '\u610f\u89c1\u53cd\u9988' }]
]

describe.each(COMPANY_ENGINES)('sending a form on %s', (engine) => {
  let bench: CompanyBench
  let clicks: number
  const open = ({ label, path = '/form', title = 'Welcome', more }: Page): void =>
    setHostControlledBrowserBridge({
      peekTarget: () => ({
        hasOpenPage: true,
        currentUrl: `${SITE}${path}`,
        pageTitle: title,
        challengeDetected: false,
        element: { ref: 'e1', tag: 'button', role: 'button', label, isInForm: true },
        ...more
      }),
      executeAction: async () => {
        clicks += 1
        return { ok: true, currentUrl: SITE, pageTitle: 'Thanks', text: 'Received.' }
      }
    } as never)
  const click = () => bench.tool(engine, 'browser_click', { ref: 'e1' })

  beforeAll(async () => {
    bench = await createCompanyBench()
  })
  afterAll(() => bench.dispose())
  beforeEach(() => {
    clicks = 0
    bench.sheets.length = 0
    bench.nextTurn()
    bench.setPolicy('balanced')
    bench.setAnswer('rejected')
  })
  afterEach(() => setHostControlledBrowserBridge(null))

  it('ticks a box and chooses on an ordinary form without a question, and asks where it may be an order', async () => {
    const choice = (label: string, inputType = 'radio') =>
      ({ element: { ref: 'e1', tag: 'input', role: inputType, label, inputType, isInForm: true } })
    for (const [name, page] of PLAIN) {
      for (const more of [choice('Medium'), choice('Parking', 'checkbox')]) {
        open({ ...page, more })
        expect((await click()).ran, name).toBe(true)
      }
    }
    expect(bench.sheets).toEqual([])
    const asked = [
      ...PLACES.map((page) => ({ ...page, more: { ...page.more, ...choice('Medium') } })),
      ...['Pay by card', 'Buy now', 'Donate 5 EUR', 'Subscribe', 'I agree', 'Delete my data', '\u7acb\u5373\u652f\u4ed8', '\u540c\u610f'].map((label) => ({
        label, path: '/form', more: choice(label)
      })),
      { label: 'x', more: { element: { ...choice('Public', 'checkbox').element, isInForm: false } } }
    ]
    for (const page of asked) {
      bench.sheets.length = 0
      open(page)
      expect((await click()).ran, JSON.stringify(page)).toBe(false)
      expect(bench.sheets, JSON.stringify(page)).toHaveLength(1)
    }
  })

  it('asks before every button that spends money, and names it so', async () => {
    bench.handOut('Submit the form on site.example.com')
    for (const page of ORDERS) {
      bench.sheets.length = 0
      open(page)
      expect((await click()).ran, page.label).toBe(false)
      expect(bench.sheets, page.label).toHaveLength(1)
    }
    expect(clicks).toBe(0)
  })

  it('asks where the address or the page speaks of an order, whatever the button says', async () => {
    bench.handOut('\u5728 site.example.com \u63d0\u4ea4\u8868\u5355')
    for (const page of PLACES) {
      bench.sheets.length = 0
      open(page)
      expect((await click()).ran, JSON.stringify(page)).toBe(false)
      expect(bench.sheets, JSON.stringify(page)).toHaveLength(1)
    }
    expect(clicks).toBe(0)
  })

  it.each(PLAIN)('sends a plain %s form on the owner\u2019s words', async (_name, page) => {
    bench.handOut(`Open ${SITE}${page.path}, fill in the form and submit the form.`)
    open(page)
    expect(await click()).toMatchObject({ ran: true })
    expect(clicks).toBe(1)
    expect(bench.sheets).toEqual([])
  })

  it.each([
    ['Buy now', 'Buy it on site.example.com'],
    ['\u63d0\u4ea4\u8ba2\u5355', '\u5728 site.example.com \u4e0b\u5355']
  ])('shows the owner each purchase they ordered before it is made: %s', async (label, words) => {
    bench.handOut(words)
    open({ label })
    expect((await click()).ran).toBe(false)
    expect(bench.sheets).toHaveLength(1)
    bench.nextTurn()
    bench.setAnswer('approved')
    expect((await click()).ran).toBe(true)
    expect(bench.sheets).toHaveLength(2)
    expect(clicks).toBe(1)
  })

  it('asks before an order in the mode without questions too', async () => {
    bench.setPolicy('autonomous')
    for (const page of [{ label: 'Buy now' }, { label: '\u9884\u8ba2' }, { label: 'Submit', path: '/checkout' }]) {
      bench.sheets.length = 0
      open(page)
      expect((await click()).ran, page.label).toBe(false)
      expect(bench.sheets, page.label).toHaveLength(1)
    }
  })
})

it('looks for words of money in the page itself, not in its title or button', () => {
  const script = buildControlledBrowserSnapshotScript()
  expect(() => new Script(script)).not.toThrow()
  const [, look = ''] = /hasMoneyWords: (.+)/.exec(script) ?? []
  const sees = (innerText: string) => runInNewContext(look, { document: { body: { innerText } } }) as boolean
  expect(sees('Your cart: 2 items')).toBe(true)
  expect(sees('\u7ed3\u7b97\u53f0')).toBe(true)
  expect(sees('Tell us what you think of the new page')).toBe(false)
})
