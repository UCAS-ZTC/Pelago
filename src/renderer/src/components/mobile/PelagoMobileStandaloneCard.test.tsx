// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImBridgeSnapshot } from '../../../../shared/im-bridge/im-bridge-schemas'

vi.mock('@/components/status-bar/composition/StatusBarVisibilityMenu', () => ({
  StatusBarVisibilityMenu: () => null
}))

import { PelagoSidebarDockCard } from '@/pelago-shell/PelagoSidebarDockCard'
import { PelagoMobileImBridgeAside, StandaloneMobileIntro } from './PelagoMobileStandaloneCard'

afterEach(() => {
  cleanup()
})

describe('[R1-51] Mobile standalone page single CTA, copyable commands & compact dock label', () => {
  it('shows a single primary Configure IM CTA and live status + copyable 0-token commands in the aside', () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const imSnapshot = {
      statuses: {
        feishu: { state: 'connected' },
        telegram: { state: 'disabled' }
      }
    } as unknown as ImBridgeSnapshot

    const onOpenImChannels = vi.fn()
    render(
      <div>
        <StandaloneMobileIntro
          imSnapshot={imSnapshot}
          onOpenImChannels={onOpenImChannels}
          onOpenAdvancedSettings={vi.fn()}
        />
        <PelagoMobileImBridgeAside imSnapshot={imSnapshot} />
      </div>
    )

    const primaryButtons = screen.getAllByRole('button', {
      name: /Connect Feishu or Telegram/i
    })
    expect(primaryButtons).toHaveLength(1)
    fireEvent.click(primaryButtons[0]!)
    expect(onOpenImChannels).toHaveBeenCalledTimes(1)

    expect(screen.getByText('Connection status')).toBeTruthy()
    expect(screen.getByText('Connected')).toBeTruthy()
    expect(screen.getByText('Not configured')).toBeTruthy()
    expect(screen.queryByText(/WebSocket|Long Polling|IM Bridge/i)).toBeNull()

    const briefingBtn = screen.getByRole('button', { name: /\/briefing/i })
    fireEvent.click(briefingBtn)
    expect(writeText).toHaveBeenCalledWith('/briefing')
  })

  it('uses compact "Models" label on PelagoSidebarDockCard with full tooltip title', () => {
    render(
      <PelagoSidebarDockCard
        controller={{
          showFloatingTerminalToggle: false,
          showFloatingWorkspaceAttentionDot: false,
          onToggleFloatingTerminal: vi.fn(),
          isCompact: false,
          menuOpen: false,
          setMenuOpen: vi.fn(),
          menuPoint: { x: 0, y: 0 },
          setStatusBarVisible: vi.fn()
        } as never}
        quietMeta
        onContextMenuCapture={vi.fn()}
      />
    )
    const pill = document.querySelector('[data-pelago-model-fabric-pill]') as HTMLButtonElement
    expect(pill).not.toBeNull()
    expect(pill.textContent?.trim()).toBe('Models')
    expect(pill.title).toContain('Model Routing')
  })

  it('uses plain human wording on the mobile page without networking jargon while preserving pairing security meaning', () => {
    const readMobile = (file: string) =>
      (JSON.parse(readFileSync(resolve(process.cwd(), file), 'utf8')) as {
        pelago: { mobile: Record<string, string> }
      }).pelago.mobile
    const zh = readMobile('src/shared/i18n/pelago-zh.json')
    const zhHant = readMobile('src/shared/i18n/pelago-zh-Hant.json')

    const zhKeys = [
      zh.badgeZeroPublicIp,
      zh.badgeLocalAllowlist,
      zh.chipImBridge,
      zh.liveStatusTitle,
      zh.protocolFeishu,
      zh.protocolTelegram,
      zh.cloudCompatNoteTitle,
      zh.cloudCompatNoteBody
    ].join('\n')
    for (const jargon of [
      '零公网 IP',
      '主动出站长连接',
      '会话白名单',
      'IM 桥接',
      'IM 通道实时连接状态',
      'WebSocket',
      'Bot API',
      '原生手机 App'
    ]) {
      expect(zhKeys).not.toContain(jargon)
    }
    expect(zh.badgeZeroPublicIp).toContain('不用公网地址')
    expect(zh.badgeLocalAllowlist).toContain('6 位数字配对')
    expect(zh.badgeLocalAllowlist).toContain('没配对的聊天不能指挥')
    expect(zh.liveStatusTitle).toBe('连接状态')

    expect(zhHant.badgeZeroPublicIp).toContain('不用公網位址')
    expect(zhHant.badgeLocalAllowlist).toContain('6 位數字配對')
    expect(zhHant.badgeLocalAllowlist).toContain('沒配對的聊天不能指揮')
    expect(zhHant.liveStatusTitle).toBe('連線狀態')
  })
})
