// Looking around on a web page never asks; acting on the site does, and the sheet says what goes out.
import { afterEach, describe, expect, it } from 'vitest'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { classifyBrowserActionGovernanceGate } from './pelago-direct-browser-governance'
import { classifyBrowserDirectToolPolicy } from './pelago-direct-browser-policy'
import {
  setHostControlledBrowserBridge,
  type ControlledBrowserElementPreview,
  type ControlledBrowserFilledField
} from './pelago-direct-browser-port'

const PAGE = 'https://shop.example.com/list?page=1'

function show(element: Partial<ControlledBrowserElementPreview>, filledIn: ControlledBrowserFilledField[] = []): void {
  setHostControlledBrowserBridge({
    peekTarget: () => ({
      hasOpenPage: true,
      currentUrl: PAGE,
      pageTitle: 'Shop',
      challengeDetected: false,
      element: { ref: 'e1', tag: 'button', role: 'button', label: '', ...element },
      filledIn
    })
  } as never)
}

const gate = (toolName: string, args: Record<string, unknown> = {}, governancePolicy: PelagoGovernancePolicy = 'balanced') =>
  classifyBrowserActionGovernanceGate({
    toolName,
    args: { ref: 'e1', ...args },
    sessionId: 's',
    governancePolicy,
    actsForOwner: true,
    webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: ['blocked.example.org'] }
  })
const link = (label: string, href: string): Partial<ControlledBrowserElementPreview> => ({ tag: 'a', role: 'link', label, href })

afterEach(() => setHostControlledBrowserBridge(null))

describe('clicks on a web page', () => {
  it.each([
    ['Next \u2192', '/list?page=2'],
    ['A guide to paying less and cancelling early', '/blog/how-to-cancel-an-order'],
    ['\u652f\u4ed8\u5b9d\u53d1\u5e03\u4e86\u65b0\u7684\u5e74\u5ea6\u62a5\u544a', 'https://news.example.com/a/1'],
    ['Orders', '/orders'],
    ['Login', '/login']
  ])('a link that opens another page is free: %s', (label, href) => {
    show(link(label, href))
    expect(gate('browser_click')?.mode).toBe('pass')
    expect(gate('browser_click', {}, 'autonomous')?.mode).toBe('pass')
    expect(gate('browser_click', {}, 'approval')?.mode).toBe('governance_proposal')
  })

  it.each([
    ['Delete', '/items/3'],
    ['Log out', '/bye'],
    ['\u5220\u9664', '/items/3'],
    ['\u9000\u51fa\u767b\u5f55', '/x'],
    ['\u00d7', '/cart/remove/3'],
    ['3', '/vote?item=3&action=up'],
    ['here', '/items/3/delete_item.php'],
    ['Settings', '#'],
    ['Settings', '#save'],
    ['Elsewhere', 'https://blocked.example.org/a'],
    ['Router', 'http://192.168.1.1/'],
    ['Mail', 'mailto:a@example.com']
  ])('a link that does something, or goes where it may not, asks: %s %s', (label, href) => {
    show(link(label, href))
    expect(gate('browser_click')?.mode).toBe('governance_proposal')
  })

  it('a button that turns the page or searches is free, any other asks', () => {
    for (const label of ['Next', 'Show more', '\u4e0b\u4e00\u9875', 'Search']) {
      show({ label })
      expect(gate('browser_click')?.mode, label).toBe('pass')
    }
    for (const label of ['Save', 'OK', 'Post', 'Pay now', 'Submit']) {
      show({ label })
      expect(gate('browser_click')?.mode, label).toBe('governance_proposal')
    }
  })

  it('"Next" below a filled-in form asks, "Search" does not', () => {
    const filled = [{ label: 'Name', value: 'Lin' }]
    show({ label: 'Next' }, filled)
    expect(gate('browser_click')?.mode).toBe('governance_proposal')
    show({ label: 'Search' }, filled)
    expect(gate('browser_click')?.mode).toBe('pass')
  })
})

describe('filling in a form', () => {
  it('is free until it is sent', () => {
    for (const element of [
      { tag: 'input', role: 'textbox', label: 'Username', inputType: 'text' },
      { tag: 'textarea', role: 'textbox', label: 'Message' },
      { tag: 'select', role: 'combobox', label: 'Country', isInForm: true },
      { tag: 'input', role: 'checkbox', label: 'Newsletter', inputType: 'checkbox', isInForm: true }
    ]) {
      show(element)
      expect(gate('browser_type', { value: 'x' })?.mode, element.label).toBe('pass')
      expect(gate('browser_type', { value: 'x' }, 'approval')?.mode, element.label).toBe('governance_proposal')
      if (element.tag !== 'select') {
        expect(gate('browser_type', { value: 'x', submit: true })?.mode).toBe('governance_proposal')
      }
    }
  })

  it('asks for what works at once: switches outside a form and rich text editors', () => {
    show({ tag: 'input', role: 'switch', label: 'Public', inputType: 'checkbox' })
    expect(gate('browser_type', { value: 'true' })?.mode).toBe('governance_proposal')
    show({ tag: 'div', role: 'textbox', label: 'Page' })
    expect(gate('browser_type', { value: 'x' })?.mode).toBe('governance_proposal')
  })

  it('a search box may be sent', () => {
    show({ tag: 'input', role: 'searchbox', label: 'Products', inputType: 'search' })
    expect(gate('browser_type', { value: 'cups', submit: true })?.mode).toBe('pass')
  })

  it('still refuses passwords', () => {
    show({ tag: 'input', role: 'textbox', label: 'Password', inputType: 'password', isPassword: true })
    expect(gate('browser_type', { value: 'x' })?.mode).toBe('deny')
  })

  it('the sheet for sending lists every entry, or says how many are left out', () => {
    show({ label: 'Submit' }, [
      { label: 'Name: *', value: 'Lin' },
      { label: 'Message', value: 'Two boxes, please.' }
    ])
    const sheet = gate('browser_click')
    expect(sheet).toMatchObject({
      preview: expect.stringContaining('Filled in:\n- Name: Lin\n- Message: Two boxes, please.')
    })
    show({ label: 'Submit' }, Array.from({ length: 40 }, (_, i) => ({ label: `Field ${i}`, value: 'v'.repeat(80) })))
    const long = gate('browser_click')
    const preview = long?.mode === 'governance_proposal' ? (long.preview ?? '') : ''
    const shown = preview.split('\n').filter((line) => line.startsWith('- ')).length
    expect(shown).toBeGreaterThan(3)
    expect(preview).toContain(`(+${40 - shown} more)`)
    expect(preview.length).toBeLessThan(1200)
  })
})

it('an employee that asks for each action does not ask for a look either', () => {
  const verdict = (): string | undefined =>
    classifyBrowserDirectToolPolicy('browser_click', { ref: 'e1' }, {
      permissionMode: 'ask',
      interactionMode: 'default',
      alwaysAllowed: new Set(),
      sessionId: 's',
      isBotSession: true,
      actsForOwner: true
    })?.decision
  show(link('Next', '/list?page=2'))
  expect(verdict()).toBe('allow')
  show({ label: 'Save' })
  expect(verdict()).toBe('ask')
})
