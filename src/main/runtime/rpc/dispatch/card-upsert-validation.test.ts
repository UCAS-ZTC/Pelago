import { expect, it } from 'vitest'
import { ZTC_BOTS_CARDS_METHODS } from '../methods/ztc-bots-cards'
import { parseRpcRequestParams } from './dispatcher-request-parsing'

it('names the exact place of a wrong card field over RPC too', () => {
  const method = ZTC_BOTS_CARDS_METHODS.find(({ name }) => name === 'bots.cards.upsert')!
  const answer = parseRpcRequestParams(
    {
      id: 'req-1',
      authToken: 'tok',
      method: 'bots.cards.upsert',
      params: {
        cardId: 'ops-kpi',
        title: 'Ops KPI',
        blocks: [
          { type: 'chart', chartType: 'line', series: [{ id: 's1', name: 'Latency', data: [] }] }
        ]
      }
    },
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `params` is read.
    method as never,
    { runtimeId: 'rt-1' }
  )
  const text = JSON.stringify(answer.error)
  expect(text).toContain('blocks[0].series[0]')
  expect(text).toContain('data')
})
