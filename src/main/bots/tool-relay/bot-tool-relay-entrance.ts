// Pelago's own tools on the relay: the same doorkeeping as any relayed tool (address, token, limits), but the host
// answers itself instead of passing the call on.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { toolEntranceKeyOf } from '../../pelago-tools/entrance/tool-entrance-keys'
import type { RelayAdmission, RelayCall } from './bot-tool-relay-admission'
import { MCP_HOST_LIST_RELAY_OWNER } from './bot-tool-relay-grants'
import type { KeptRelayGrants } from './bot-tool-relay-kept-grants'
import { readBody, RelayRefusal } from './bot-tool-relay-requests'

export type RelayedToolEntrance = {
  handle: (request: {
    key: string
    botId: string
    req: IncomingMessage
    res: ServerResponse
    body: Buffer | undefined
    signal: AbortSignal
  }) => Promise<boolean>
}

const ADMISSION_KEY = 'employee-tools'

/** Called after the relay checked Host and Origin. False: the path is not the entrance's. */
export async function serveToolEntrance(
  relay: {
    entrance: RelayedToolEntrance | null
    kept: Pick<KeptRelayGrants, 'bearer' | 'admitThroughFront'>
    admission: RelayAdmission
  },
  req: IncomingMessage,
  res: ServerResponse,
  agentLeft: symbol,
  onAdmitted?: (call: RelayCall, label: string) => void
): Promise<boolean> {
  const key = toolEntranceKeyOf(req.url ?? '')
  if (key === null) {
    return false
  }
  const grant = await relay.kept.bearer(req)
  if (!grant || grant.owner === MCP_HOST_LIST_RELAY_OWNER) {
    throw new RelayRefusal(401, 'These tools need the employee\u2019s token.')
  }
  if (!relay.entrance) {
    throw new RelayRefusal(404, 'Not found.')
  }
  const method = req.method ?? ''
  if (method !== 'POST') {
    // Engines ask for an event stream first; there is none, and they go on without it.
    res.writeHead(405, { 'content-type': 'application/json', allow: 'POST' })
    res.end(JSON.stringify({ error: 'Method not allowed.' }))
    return true
  }
  const call = relay.kept.admitThroughFront(req, res, () =>
    relay.admission.admit(grant.owner, method, ADMISSION_KEY)
  )
  if (!call) {
    throw new RelayRefusal(429, 'Too many tool calls at once.')
  }
  onAdmitted?.(call, `${grant.owner} ${ADMISSION_KEY} ${method}`)
  try {
    res.on('close', () => {
      if (!res.writableFinished) {
        call.abort.abort(agentLeft)
      }
    })
    const body = await readBody(req)
    const { signal } = call.abort
    if (!(await relay.entrance.handle({ key, botId: grant.owner, req, res, body, signal }))) {
      throw new RelayRefusal(404, 'Not found.')
    }
  } finally {
    relay.admission.release(call)
  }
  return true
}
