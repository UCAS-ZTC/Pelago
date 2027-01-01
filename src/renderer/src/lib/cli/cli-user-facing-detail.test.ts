// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { applyPelagoLocaleOverlay } from '../../../../shared/i18n/pelago-locale-overlay'
import { formatCliUserFacingDetail } from './cli-user-facing-detail'

describe('[R2-23] formatCliUserFacingDetail Windows PATH registry error localization', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('localizes all 3 structured Windows PATH error codes and legacy English details in zh and zh-Hant with zero English leaks', async () => {
    applyPelagoLocaleOverlay(i18n, 'en')
    applyPelagoLocaleOverlay(i18n, 'zh')
    applyPelagoLocaleOverlay(i18n, 'zh-Hant')

    const inputs = [
      {
        raw: '[windows_path_registry_key_unreadable] Pelago could not read the Windows user PATH registry key.',
        zhContains: '无法读取 Windows 用户 PATH 注册表项',
        hantContains: '無法讀取 Windows 使用者 PATH 登錄機碼'
      },
      {
        raw: '[windows_path_registry_value_unsupported] The Windows user PATH registry value has an unsupported format. No PATH changes were made.',
        zhContains: 'Windows 用户 PATH 注册表值类型不受支持',
        hantContains: 'Windows 使用者 PATH 登錄值類型不受支援'
      },
      {
        raw: "Error invoking remote method 'cli:install': Error: [windows_path_registry_value_unreadable] Pelago could not read the Windows user PATH registry value. No PATH changes were made.",
        zhContains: '无法读取 Windows 用户 PATH 注册表值',
        hantContains: '無法讀取 Windows 使用者 PATH 登錄值'
      },
      {
        raw: 'Pelago could not read the Windows user PATH registry value.',
        zhContains: '无法读取 Windows 用户 PATH 注册表值',
        hantContains: '無法讀取 Windows 使用者 PATH 登錄值'
      }
    ]

    await i18n.changeLanguage('zh')
    for (const item of inputs) {
      const formatted = formatCliUserFacingDetail(item.raw)
      expect(formatted).toContain(item.zhContains)
      expect(formatted).not.toContain('could not read')
      expect(formatted).not.toContain('[windows_path_')
    }

    await i18n.changeLanguage('zh-Hant')
    for (const item of inputs) {
      const formatted = formatCliUserFacingDetail(item.raw)
      expect(formatted).toContain(item.hantContains)
      expect(formatted).not.toContain('could not read')
      expect(formatted).not.toContain('[windows_path_')
    }
  })

  it('uses pelago (not orca) as fallback command token and brand name when register path or readlink path is empty', () => {
    const emptyRegister = formatCliUserFacingDetail('Register  to use Pelago from the terminal.')
    expect(emptyRegister).toContain('pelago')
    expect(emptyRegister.toLowerCase()).not.toContain('orca')

    const readlinkErr = formatCliUserFacingDetail("EACCES: permission denied, readlink '/usr/local/bin/pelago'")
    expect(readlinkErr).toContain('Pelago')
    expect(readlinkErr).not.toContain('Orca')
  })
})
