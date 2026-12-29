// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setPelagoAvatarStyle } from '@/pelago-shell/pelago-atelier-preferences'
import { BotAvatar } from './BotAvatar'
import { BOT_MASCOT_URLS } from './bot-mascots'

vi.mock('@/pelago-shell/pelago-topbar-context', () => ({ usePelagoCompanyDeskMounted: () => true }))

const MASCOT = Object.keys(BOT_MASCOT_URLS)[0]!
const employee = (avatar: string | null) =>
  ({ id: 'ada', name: 'Ada', hostId: 'local', avatar, avatarColor: null, avatarOutfit: null }) as never
const shown = (avatar: string | null) => {
  const { container } = render(<BotAvatar bot={employee(avatar)} />)
  const picture = container.querySelector('img')?.getAttribute('src') ?? null
  const letter = container.querySelector('[data-pelago-monogram]')?.textContent ?? null
  cleanup()
  return { picture, letter }
}

describe('the face of an employee', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => {
    setPelagoAvatarStyle('mascot')
    cleanup()
  })

  it('is the picture chosen when hiring', () => {
    expect(shown(`mascot:${MASCOT}`)).toEqual({
      picture: BOT_MASCOT_URLS[MASCOT as keyof typeof BOT_MASCOT_URLS],
      letter: null
    })
  })

  it('is a letter for one hired without a picture, or when the owner prefers letters', () => {
    expect(shown(null)).toEqual({ picture: null, letter: 'A' })
    setPelagoAvatarStyle('monogram')
    expect(shown(`mascot:${MASCOT}`)).toEqual({ picture: null, letter: 'A' })
  })
})
