// Each way a connection check can fail has its own plain sentence and way out.
import { describe, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import type { ModelFabricProvider } from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { describeModelFabricCheck } from './pelago-model-fabric-check'

const provider: ModelFabricProvider = {
  id: 'p',
  label: 'Example',
  presetId: 'openai',
  protocol: 'openai-chat',
  baseUrl: 'https://api.example.com/v1',
  authHeaderMode: 'bearer',
  enabled: true,
  keys: [],
  models: [{ id: 'm', enabled: true }],
  failover: { cooldownMs: 60_000, maxAttempts: 2 },
  createdAt: 1,
  updatedAt: 1
}

describe('describeModelFabricCheck', () => {
  it.each([
    [401, 'HTTP 401: {"error":{"message":"Incorrect API key provided"}}', 'keyRefused'],
    [400, 'HTTP 400: API key not valid. Please pass a valid API key.', 'keyRefused'],
    [402, 'HTTP 402: {"error":{"message":"Insufficient Balance"}}', 'noQuota'],
    [429, 'HTTP 429: {"error":{"code":"insufficient_quota"}}', 'noQuota'],
    [429, 'HTTP 429: {"error":{"type":"rate_limit_error"}}', 'busy'],
    [403, 'HTTP 403: Country, region, or territory not supported', 'region'],
    [503, 'HTTP 503: Service Unavailable', 'serverError'],
    [404, 'HTTP 404: not found', 'wrongAddress'],
    [undefined, 'fetch failed', 'unreachable'],
    [undefined, 'No active API keys configured for this provider.', 'noKey']
  ] as const)('HTTP %s "%s" reads as %s', (statusCode, error, issue) => {
    const check = describeModelFabricCheck(translate, provider, { ok: false, statusCode, error })
    expect(check.issue).toBe(issue)
    expect(check.text).toContain('Example')
    expect(check.text).not.toMatch(/HTTP|\{|\d{3}/)
    expect(check.detail).toBe(error)
  })

  it('does not call a connected provider usable while it has no model', () => {
    const ok = { ok: true }
    expect(describeModelFabricCheck(translate, provider, ok).issue).toBeNull()
    expect(describeModelFabricCheck(translate, { ...provider, models: [] }, ok).issue).toBe(
      'noModels'
    )
  })
})
