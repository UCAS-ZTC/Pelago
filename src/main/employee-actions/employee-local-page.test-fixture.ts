// Ports and programs of this computer for tests about pages that an employee shows.
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

const addressOf = (server: Server): number => (server.address() as AddressInfo).port

const listen = (server: Server, port: number): Promise<void> =>
  new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', done)
  })

const close = (server: Server): Promise<void> =>
  new Promise((done) => {
    server.closeAllConnections()
    server.close(() => done())
  })

export async function freePort(): Promise<number> {
  const server = createServer()
  await listen(server, 0)
  const port = addressOf(server)
  await close(server)
  return port
}

/** Another program of the owner's, in this process: what it is asked is kept. */
export async function otherProgram(port = 0) {
  const asked: string[] = []
  const server = createServer((request: IncomingMessage, response) => {
    asked.push(`${request.method} ${request.url}`)
    response.end('another program')
  })
  await listen(server, port)
  return { port: addressOf(server), asked, close: () => close(server) }
}
