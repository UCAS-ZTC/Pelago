import { describe, expect, it } from 'vitest'
import { withJsonBodyType } from './pelago-direct-vault-http-guard'

describe('the type of a body sent with a saved key', () => {
  it('is JSON when it is JSON and nobody said otherwise', () => {
    expect(withJsonBodyType({ accept: '*/*' }, '{"query":"x"}')).toEqual({
      accept: '*/*',
      'content-type': 'application/json'
    })
    expect(withJsonBodyType({}, ' [1]')).toEqual({ 'content-type': 'application/json' })
  })

  it.each([
    [{ 'Content-Type': 'text/plain' }, '{"query":"x"}'],
    [{ 'content-type': 'application/vnd.api+json' }, '{"query":"x"}'],
    [{}, 'a=1&b=2'],
    [{}, '{broken'],
    [{}, '"text"']
  ])('stays as it is for %j with %s', (headers, body) => {
    expect(withJsonBodyType(headers as Record<string, string>, body)).toBe(headers)
  })
})
