// Regression tests for G-04: bare-origin A2A peer registration normalization & /.well-known/agent-card.json fallback discovery.
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { probePelagoA2aPeerCard } from './pelago-a2a-client'
import { createPelagoA2aConfigStore } from './pelago-a2a-config-store'
import { probePelagoA2aPeer, upsertPelagoA2aPeer } from './pelago-a2a-peer-ops'
import type { PelagoA2aSecretVault } from './pelago-a2a-vault'

const tempDirs: string[] = []
const closers: (() => Promise<void>)[] = []

afterEach(async () => {
  while (closers.length > 0) {
    await closers.pop()?.()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeMemoryVault(): PelagoA2aSecretVault {
  const peerTokens = new Map<string, string>()
  return {
    getServerToken: async () => null,
    setServerToken: async () => undefined,
    deleteServerToken: async () => undefined,
    getPeerToken: async (id) => peerTokens.get(id) ?? null,
    setPeerToken: async (id, tok) => {
      peerTokens.set(id, tok)
    },
    deletePeerToken: async (id) => {
      peerTokens.delete(id)
    },
    listAllSecrets: async () => [...peerTokens.values()],
    protection: async () => 'sealed'
  }
}

async function startCardServer(rootMode: '404' | 'html'): Promise<{ port: number; requestedPaths: string[] }> {
  const requestedPaths: string[] = []
  const server = createServer((req, res) => {
    const path = req.url ?? '/'
    requestedPaths.push(path)
    if (path === '/.well-known/agent-card.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          name: 'External QA Team',
          description: 'Mock A2A peer',
          url: `http://127.0.0.1:${(server.address() as { port: number }).port}/a2a`,
          version: '1.0.0',
          capabilities: { streaming: true },
          skills: [{ id: 'audit', name: 'Audit', description: 'Run audit' }]
        })
      )
      return
    }
    if (rootMode === 'html') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<!doctype html><html><body>Landing page</body></html>')
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not found' }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  closers.push(() => new Promise<void>((r) => server.close(() => r())))
  return { port: (server.address() as { port: number }).port, requestedPaths }
}

describe('A2A bare-origin registration & well-known discovery fallback (G-04)', () => {
  it('normalizes bare origin cardUrl to /.well-known/agent-card.json during peer upsert and probes cleanly', async () => {
    const { port, requestedPaths } = await startCardServer('404')
    const dir = mkdtempSync(join(tmpdir(), 'pelago-a2a-bare-origin-'))
    tempDirs.push(dir)
    const deps = {
      configStore: createPelagoA2aConfigStore(join(dir, 'a2a.json')),
      vault: makeMemoryVault(),
      notifyChanged: () => undefined
    }

    const peer = await upsertPelagoA2aPeer(deps, {
      name: 'Local Peer',
      cardUrl: `http://127.0.0.1:${port}`,
      allowPrivateNetwork: true
    })
    expect(peer.cardUrl).toBe(`http://127.0.0.1:${port}/.well-known/agent-card.json`)
    expect(peer.endpointUrl).toBe(`http://127.0.0.1:${port}/a2a`)

    const probed = await probePelagoA2aPeer(deps, peer.peerId)
    expect(probed.lastProbeError).toBeNull()
    expect(probed.cachedCard?.name).toBe('External QA Team')
    expect(probed.cachedCard?.skills.map((s) => s.id)).toEqual(['audit'])
    expect(requestedPaths).toEqual(['/.well-known/agent-card.json'])
  })

  it('falls back to /.well-known/agent-card.json when probing a bare origin that returns 404 or HTML', async () => {
    const srv404 = await startCardServer('404')
    const card404 = await probePelagoA2aPeerCard({
      cardUrl: `http://127.0.0.1:${srv404.port}/`,
      allowPrivateNetwork: true
    })
    expect(card404.name).toBe('External QA Team')
    expect(srv404.requestedPaths).toEqual(['/', '/.well-known/agent-card.json'])

    const srvHtml = await startCardServer('html')
    const cardHtml = await probePelagoA2aPeerCard({
      cardUrl: `http://127.0.0.1:${srvHtml.port}/`,
      allowPrivateNetwork: true
    })
    expect(cardHtml.name).toBe('External QA Team')
    expect(srvHtml.requestedPaths).toEqual(['/', '/.well-known/agent-card.json'])
  })
})
