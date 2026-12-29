// @vitest-environment happy-dom
// Unit tests for Windows PowerShell local webhook snippets, default port alignment, preset matching & patch_card input deduplication.
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildLocalWebhookCurlSnippet,
  buildZtcEventPresets,
  ZTC_LOCAL_WEBHOOK_DEFAULT_PORT,
  ZTC_LOCAL_WEBHOOK_DEFAULT_TOPIC
} from './ZtcEventRulePresets'
import { ZtcEventRouteActionFields } from './ZtcEventRouteActionFields'

const identityT = (_key: string, fallback: string) => fallback

afterEach(cleanup)

describe('ZTC Local Webhook snippet formatting, preset matching & route action fields', () => {
  it('uses unified default port 47831 and topic local.webhook', () => {
    expect(ZTC_LOCAL_WEBHOOK_DEFAULT_PORT).toBe(47831)
    expect(ZTC_LOCAL_WEBHOOK_DEFAULT_TOPIC).toBe('local.webhook')
  })

  it('describes the actual summary card action and does not promise a chart', () => {
    const preset = buildZtcEventPresets('bot-1', identityT as never)[0]!
    const route = preset.draft.routes[0]!
    expect(route.action.kind).toBe('upsert_card')
    expect(preset.label + preset.draft.description + route.name).not.toMatch(/chart|append/i)
    expect(route.name).toMatch(/score on a Home card/i)
  })

  it('formats a PowerShell-native Invoke-RestMethod command on win32 with single-quote escaping', () => {
    const cmd = buildLocalWebhookCurlSnippet({
      endpoint: 'http://127.0.0.1:47831/events/local.webhook',
      token: 'tok-secret-123',
      body: { ok: true, source: "dev's-pc" },
      platform: 'win32'
    })
    expect(cmd).toBe(
      `Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:47831/events/local.webhook" -Headers @{ Authorization = "Bearer tok-secret-123" } -ContentType "application/json" -Body '{"ok":true,"source":"dev''s-pc"}'`
    )
    expect(cmd).not.toContain('\n')
    expect(cmd).not.toContain('curl.exe')
  })

  it('formats a POSIX multi-line curl command on darwin/linux', () => {
    const cmd = buildLocalWebhookCurlSnippet({
      endpoint: 'http://127.0.0.1:47831/events/local.webhook',
      token: 'tok-secret-123',
      body: { ok: true, source: 'local' },
      platform: 'darwin'
    })
    expect(cmd).toContain('curl -X POST "http://127.0.0.1:47831/events/local.webhook" \\')
    expect(cmd).toContain(`-d '{"ok":true,"source":"local"}'`)
  })

  it('aligns Local Webhook -> Live Card preset strictly to trusted local.webhook namespace', () => {
    const presets = buildZtcEventPresets('bot-1', identityT as never)
    const webhookPreset = presets.find((p) => p.label.includes('Another program sends data'))
    expect(webhookPreset).toBeDefined()
    expect(webhookPreset?.draft.eventTypes).toEqual(['local.webhook', 'local.webhook.*'])
  })

  it('falls back to <TOKEN> when token is nullish without crashing', () => {
    const cmd = buildLocalWebhookCurlSnippet({
      endpoint: 'http://127.0.0.1:47831/events/local.webhook',
      token: null,
      body: { ok: true },
      platform: 'win32'
    })
    expect(cmd).toContain('Authorization = "Bearer <TOKEN>"')
  })

  it('renders only one Chart seriesId input in patch_card when cards exist without chart series', () => {
    render(
      createElement(ZtcEventRouteActionFields, {
        action: {
          kind: 'patch_card',
          cardId: 'card-md-only',
          seriesId: 'accuracy',
          xTemplate: '{{payload.runId}}',
          yPath: 'result.score'
        },
        bots: [],
        cards: [
          {
            cardId: 'card-md-only',
            ownerBotId: 'shared',
            title: 'Markdown Card',
            subtitle: null,
            status: 'ok',
            span: 1,
            tags: [],
            pinned: false,
            sortOrder: 0,
            version: 1,
            blocks: [{ type: 'markdown', content: 'No chart block' }],
            actions: [],
            updatedByBotId: null,
            createdAt: 0,
            updatedAt: 0,
            expiresAt: null
          }
        ],
        automations: [],
        onChange: vi.fn()
      })
    )
    fireEvent.click(screen.getByRole('button', { name: 'More settings' }))
    expect(screen.getAllByLabelText('Chart seriesId')).toHaveLength(1)
  })

  it('replaces dead ztc-demo-command-metrics presets with upsert_card and removes duplicate $manager wake on delegation failure', () => {
    const presets = buildZtcEventPresets('$chief', identityT as never)
    const allJson = JSON.stringify(presets)
    expect(allJson).not.toContain('ztc-demo-command-metrics')

    const delegationPreset = presets.find((p) =>
      p.draft.eventTypes.includes('delegation.failed')
    )
    expect(delegationPreset).toBeTruthy()
    expect(delegationPreset!.draft.routes.some((r) => r.action.kind === 'wake_bot')).toBe(false)
    expect(delegationPreset!.draft.routes.some((r) => r.action.kind === 'upsert_card')).toBe(true)
  })
})
