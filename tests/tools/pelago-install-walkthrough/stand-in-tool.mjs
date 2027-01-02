// Company tools on the same machine that answer only to their keys. `opened` counts the connections made
// with the right key: an app keeps one open, so a new one means that it read the saved key again.
// Keys are made at run time and never printed.
import { createHash, randomBytes } from 'node:crypto'
import http from 'node:http'

export const madeUpKey = () => randomBytes(18).toString('hex')
export const bearerHash = (key) => createHash('sha256').update(`Bearer ${key}`).digest('hex')

/** One address per name in `names`, each with a key of its own. */
export async function startStandInTools(names) {
  const tools = Object.fromEntries(names.map((name) => [name, { key: madeUpKey(), opened: 0, wrong: 0 }]))
  const server = http.createServer(async (request, response) => {
    const tool = tools[request.url.slice(1)]
    const body = await readJson(request)
    if (!tool) {
      return answer(response, 404)
    }
    if (request.headers.authorization !== `Bearer ${tool.key}`) {
      tool.wrong += 1
      return answer(response, 401)
    }
    if (body.method === 'initialize') {
      tool.opened += 1
    }
    if (request.method !== 'POST') {
      return answer(response, 405)
    }
    if (body.id === undefined) {
      return answer(response, 202)
    }
    return answer(response, 200, { jsonrpc: '2.0', id: body.id, result: resultOf(body) })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  for (const name of names) {
    tools[name].url = `http://127.0.0.1:${port}/${name}`
  }
  return tools
}

function resultOf({ method, params }) {
  if (method === 'initialize') {
    return {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'stand-in', version: '1.0.0' }
    }
  }
  if (method === 'tools/list') {
    return {
      tools: [
        { name: 'lookup', description: 'Looks up a customer.', inputSchema: { type: 'object', properties: {} } }
      ]
    }
  }
  return method === 'tools/call' ? { content: [{ type: 'text', text: 'found' }] } : {}
}

async function readJson(request) {
  const chunks = []
  for await (const chunk of request) {
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return {}
  }
}

function answer(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(body ? JSON.stringify(body) : undefined)
}
