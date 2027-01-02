// What an owner reads when something failed: never words written for machines, in a window that is Chinese.
import { afterEach, describe, expect, it } from 'vitest'
import { i18n, translate } from '@/i18n/i18n'
import { automationRunErrorOriginal, automationRunErrorText } from '@/components/automations/runs/automation-run-error-copy'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import { pelagoQuotaEndText } from '../../../../shared/ztc-bots/pelago-system-note'
import { plainFailureReason } from './pelago-failure-reason'

const BUSY =
  "The bots DB worker didn't answer org.readAutomationEmergencyStop: previous worker still exiting"

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('reasons in a Chinese window', () => {
  it('says known ones in Chinese wherever they pass', async () => {
    await i18n.changeLanguage('zh')
    expect(automationRunErrorText({ error: 'The agent hit its usage limit.' })).toBe('账号额度已用完。')
    expect(automationRunErrorText({ error: 'Antigravity hit its usage limit.' })).toBe('Antigravity 的额度已用完。')
    expect(formatPelagoUiError(new Error(BUSY))).toBe('暂时无法读取记录，请稍后重试。')
    const at = new Date(2027, 0, 2, 5, 31).getTime()
    expect(automationRunErrorText({ error: pelagoQuotaEndText('Codex', 'fixed', at) })).toBe(
      'Codex 的额度已用完，2027-01-02 05:31 恢复。按设置不更换模型，可在模型路由中心或员工设置中修改。'
    )
  })

  it('gives a plain sentence for an unknown one and keeps the original for the details', async () => {
    await i18n.changeLanguage('zh')
    const raw = 'ENGINE_STATE_MISMATCH at frame 7'
    expect(plainFailureReason(translate, raw)).toEqual({ text: '执行失败，原始信息见详情。', original: raw })
    expect(automationRunErrorOriginal({ error: raw })).toBe(raw)
    expect(automationRunErrorOriginal({ error: 'The agent hit its usage limit.' })).toBeNull()
  })

  it('leaves words of an employee and an English window alone', async () => {
    expect(plainFailureReason(translate, 'ENGINE_STATE_MISMATCH')).toEqual({ text: 'ENGINE_STATE_MISMATCH', original: null })
    await i18n.changeLanguage('zh')
    expect(plainFailureReason(translate, '老板没给 API 地址')).toEqual({ text: '老板没给 API 地址', original: null })
  })
})
