// Security tests for R1-10: Controlled Browser Mode A/B/C & ask governance, payment/OTP hard blocks & profile partition isolation.
import { afterEach, describe, expect, it } from 'vitest'
import {
  normalizeControlledBrowserProfileId,
  resolveControlledBrowserPartition
} from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { buildControlledBrowserTypeScript } from '../host/electron-controlled-browser-action-scripts'
import { buildControlledBrowserSnapshotScript } from '../host/electron-controlled-browser-scripts'
import { classifyBrowserActionGovernanceGate } from './pelago-direct-browser-governance'
import { isHighRiskIrreversibleBrowserAction } from './pelago-direct-browser-look'
import {
  classifyBrowserDirectToolPolicy,
  isOtpFieldDescriptor,
  isPaymentFieldDescriptor
} from './pelago-direct-browser-policy'
import {
  setHostControlledBrowserBridge,
  type ControlledBrowserElementPreview,
  type ControlledBrowserTargetPeek
} from './pelago-direct-browser-port'

function installPeekDriver(element: ControlledBrowserElementPreview | null, url = 'https://erp.example.com/checkout'): void {
  const peek: ControlledBrowserTargetPeek = {
    hasOpenPage: true,
    currentUrl: url,
    pageTitle: 'ERP Checkout',
    challengeDetected: false,
    element
  }
  setHostControlledBrowserBridge({
    executeAction: async () => { throw new Error('not invoked in policy tests') },
    peekTarget: () => peek,
    closeSession: async () => {},
    destroyAll: async () => {},
    openOwnerLoginWindow: async () => ({ ok: true, openedUrl: '', alreadyOpen: false }),
    clearSession: async () => ({ ok: true, clearedDomains: 0, closedBotPages: 0 }),
    getStatus: async () => ({ available: true, partitionName: 'pelago-bot-browser', signedInDomainCount: 0, signedInDomains: [], activeBotPages: 0, loginWindowOpen: false })
  })
}

afterEach(() => {
  setHostControlledBrowserBridge(null)
})

describe('R1-10 Controlled Browser governance gates, payment/OTP hard deny & profile isolation', () => {
  it('requires Founder governance_proposal for mutating browser tools in Mode A (balanced) and Mode C (approval), while read-only passes', () => {
    installPeekDriver({
      ref: 'e1',
      tag: 'button',
      role: 'button',
      label: 'Save Draft'
    })

    for (const policy of ['balanced', 'approval'] as const) {
      const clickDecision = classifyBrowserActionGovernanceGate({
        toolName: 'browser_click',
        args: { ref: 'e1' },
        sessionId: 'sess-1',
        governancePolicy: policy,
        actsForOwner: true
      })
      expect(clickDecision?.mode, `click in ${policy}`).toBe('governance_proposal')
      if (clickDecision?.mode === 'governance_proposal') {
        expect(clickDecision.irreversible).toBe(true)
      }

      const typeDecision = classifyBrowserActionGovernanceGate({
        toolName: 'browser_type',
        args: { ref: 'e1', value: 'Quarterly update' },
        sessionId: 'sess-1',
        governancePolicy: policy,
        actsForOwner: true
      })
      expect(typeDecision?.mode, `type in ${policy}`).toBe('governance_proposal')

      const openDecision = classifyBrowserActionGovernanceGate({
        toolName: 'browser_open',
        args: { url: 'https://erp.example.com/reports' },
        sessionId: 'sess-1',
        governancePolicy: policy,
        actsForOwner: true
      })
      expect(openDecision?.mode, `open in ${policy}`).toBe('pass')

      const snapDecision = classifyBrowserActionGovernanceGate({
        toolName: 'browser_snapshot',
        args: {},
        sessionId: 'sess-1',
        governancePolicy: policy,
        actsForOwner: true
      })
      expect(snapDecision?.mode, `snapshot in ${policy}`).toBe('pass')
    }
  })

  it('still forces governance approval in Mode B (autonomous) for submit:true and high-risk pay/transfer/delete actions, and respects bot permissionMode=ask', () => {
    installPeekDriver({ ref: 'e2', tag: 'input', role: 'textbox', label: 'Search Box' })

    // Benign click in autonomous Mode B passes governance.
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_click',
        args: { ref: 'e2' },
        sessionId: 'sess-1',
        governancePolicy: 'autonomous',
        actsForOwner: true
      })?.mode
    ).toBe('pass')

    // submit: true forces approval even in Mode B (autonomous)!
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_type',
        args: { ref: 'e2', value: 'hello', submit: true },
        sessionId: 'sess-1',
        governancePolicy: 'autonomous',
        actsForOwner: true
      })?.mode
    ).toBe('governance_proposal')

    // High-risk financial / account buttons force approval even in Mode B!
    for (const label of ['Pay Now', 'Confirm Payment', 'Wire Transfer', 'Delete Account', '立即付款', '确认支付', '转账', '注销账号']) {
      installPeekDriver({ ref: 'e3', tag: 'button', role: 'button', label })
      expect(isHighRiskIrreversibleBrowserAction({ toolName: 'browser_click', args: { ref: 'e3' }, elementLabel: label })).toBe(true)
      expect(
        classifyBrowserActionGovernanceGate({
          toolName: 'browser_click',
          args: { ref: 'e3' },
          sessionId: 'sess-1',
          governancePolicy: 'autonomous',
          actsForOwner: true
        })?.mode,
        label
      ).toBe('governance_proposal')
    }

    // Employee permissionMode === 'ask' MUST NOT auto-allow mutating browser calls!
    installPeekDriver({ ref: 'e4', tag: 'button', role: 'button', label: 'Apply Filter' })
    const askVerdict = classifyBrowserDirectToolPolicy(
      'browser_click',
      { ref: 'e4' },
      {
        permissionMode: 'ask',
        interactionMode: 'default',
        alwaysAllowed: new Set<string>(),
        sessionId: 'sess-1',
        isBotSession: true,
        actsForOwner: true
      }
    )
    expect(askVerdict?.decision).toBe('ask')
  })

  it('hard-denies payment (cc-number/cc-csc/cc-exp/CVV) and OTP (one-time-code/2FA/SMS) fields in both policy layer and isolated DOM scripts', () => {
    expect(isPaymentFieldDescriptor('autocomplete=cc-number card number')).toBe(true)
    expect(isPaymentFieldDescriptor('cc-csc CVV security')).toBe(true)
    expect(isPaymentFieldDescriptor('银行卡号')).toBe(true)
    expect(isPaymentFieldDescriptor('Search query')).toBe(false)

    expect(isOtpFieldDescriptor('autocomplete=one-time-code')).toBe(true)
    expect(isOtpFieldDescriptor('2FA verification code')).toBe(true)
    expect(isOtpFieldDescriptor('短信验证码')).toBe(true)
    expect(isOtpFieldDescriptor('Project title')).toBe(false)

    const sensitiveElements: ControlledBrowserElementPreview[] = [
      { ref: 'e10', tag: 'input', role: 'textbox', label: 'Card Number', isPaymentField: true },
      { ref: 'e11', tag: 'input', role: 'textbox', label: 'cc-csc CVV' },
      { ref: 'e12', tag: 'input', role: 'textbox', label: 'One-Time Code', isOtpField: true },
      { ref: 'e13', tag: 'input', role: 'textbox', label: '短信验证码' }
    ]

    for (const el of sensitiveElements) {
      installPeekDriver(el)
      const gov = classifyBrowserActionGovernanceGate({
        toolName: 'browser_type',
        args: { ref: el.ref, value: '123456' },
        sessionId: 'sess-1',
        governancePolicy: 'autonomous',
        actsForOwner: true
      })
      expect(gov?.mode, el.label).toBe('deny')

      const direct = classifyBrowserDirectToolPolicy(
        'browser_type',
        { ref: el.ref, value: '123456' },
        {
          permissionMode: 'full-access',
          interactionMode: 'default',
          alwaysAllowed: new Set<string>(),
          sessionId: 'sess-1',
          isBotSession: true,
          actsForOwner: true
        }
      )
      expect(direct?.decision, el.label).toBe('deny')
    }

    // Verify isolated-world snapshot & action scripts enforce runtime DOM payment/OTP guards too.
    const snapScript = buildControlledBrowserSnapshotScript()
    const actionScript = buildControlledBrowserTypeScript({ ref: 'e10', value: '4111', submit: false, clearFirst: true })
    expect(snapScript).toContain('isPaymentControl')
    expect(snapScript).toContain('isOtpControl')
    expect(snapScript).toContain('cc-number')
    expect(snapScript).toContain('one-time-code')
    expect(actionScript).toContain('isPaymentControl')
    expect(actionScript).toContain('isOtpControl')
    expect(actionScript).toContain('Refused to type into payment/card input')
    expect(actionScript).toContain('Refused to type into OTP/2FA verification input')
  })

  it('isolates browser Session partitions per department/bot profile so departments never share cookies', () => {
    const deptA = resolveControlledBrowserPartition('dept:finance')
    const deptB = resolveControlledBrowserPartition('dept:engineering')
    const bot1 = resolveControlledBrowserPartition('bot:bot-alice')
    const bot2 = resolveControlledBrowserPartition('bot:bot-bob')
    const fallback = resolveControlledBrowserPartition(undefined)

    expect(deptA).toBe('persist:pelago-bot-browser:dept-finance')
    expect(deptB).toBe('persist:pelago-bot-browser:dept-engineering')
    expect(bot1).toBe('persist:pelago-bot-browser:bot-bot-alice')
    expect(bot2).toBe('persist:pelago-bot-browser:bot-bot-bob')
    expect(new Set([deptA, deptB, bot1, bot2, fallback]).size).toBe(5)

    // Path traversal / punctuation in profileId is normalized strictly.
    expect(normalizeControlledBrowserProfileId('dept:../evil/../../root')).toMatch(/^dept-[a-z0-9._-]+$/)
    expect(normalizeControlledBrowserProfileId('dept:../evil')).not.toContain('..')
    expect(normalizeControlledBrowserProfileId('dept:../evil')).not.toContain('/')
  })
})
