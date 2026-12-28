import { describe, expect, it } from 'vitest'
import { extractUpstreamErrorMessage } from './model-fabric-gateway-errors'

describe('extractUpstreamErrorMessage', () => {
  it('turns a proxy error page into one sentence', () => {
    const page =
      '<html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body><center><h1>502 Bad Gateway</h1></center><hr>nginx</body></html>'
    expect(extractUpstreamErrorMessage(page, 502)).toBe(
      'Upstream request failed with HTTP 502 (502 Bad Gateway).'
    )
    expect(extractUpstreamErrorMessage('<!DOCTYPE html><body>x</body>', 504)).toBe(
      'Upstream request failed with HTTP 504.'
    )
  })

  it('keeps plain text and JSON messages', () => {
    expect(extractUpstreamErrorMessage('model overloaded', 500)).toBe('model overloaded')
    expect(extractUpstreamErrorMessage('{"error":{"message":"bad key"}}', 401)).toBe('bad key')
  })
})
