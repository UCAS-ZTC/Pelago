// Atomic client Bearer token minting & revocation for Pelago A2A Server.
import { randomBytes, randomUUID } from 'node:crypto'
import {
  PELAGO_A2A_MAX_TOKENS,
  type PelagoA2aClientTokenMeta
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoA2aConfigStore } from './pelago-a2a-config-store'
import { maskA2aTokenTail, type PelagoA2aSecretVault } from './pelago-a2a-vault'

export async function createPelagoA2aClientToken(
  deps: {
    configStore: PelagoA2aConfigStore
    vault: PelagoA2aSecretVault
    onCreated: (tokenId: string) => void
  },
  input: {
    label: string
    allowedSkillIds: string[]
    maxRequestsPerHour?: number
    maxCostUsdPerRun?: number
  }
): Promise<{ token: PelagoA2aClientTokenMeta; rawToken: string }> {
  const tokenId = `a2atok_${randomUUID().replace(/-/g, '').slice(0, 10)}`
  const rawToken = `plg_a2a_${randomBytes(24).toString('hex')}`
  const meta: PelagoA2aClientTokenMeta = {
    tokenId,
    label: input.label.trim(),
    tokenTail: maskA2aTokenTail(rawToken),
    allowedSkillIds: [...new Set(input.allowedSkillIds)],
    maxRequestsPerHour: input.maxRequestsPerHour ?? 60,
    maxCostUsdPerRun: input.maxCostUsdPerRun ?? 1,
    enabled: true,
    createdAt: Date.now(),
    lastUsedAt: null
  }
  await deps.vault.setServerToken(tokenId, rawToken)
  try {
    await deps.configStore.mutate((cfg) => {
      if (cfg.server.tokens.length >= PELAGO_A2A_MAX_TOKENS) {
        throw new Error(`Maximum A2A client tokens (${PELAGO_A2A_MAX_TOKENS}) reached.`)
      }
      return { ...cfg, server: { ...cfg.server, tokens: [...cfg.server.tokens, meta] } }
    })
  } catch (error) {
    await deps.vault.deleteServerToken(tokenId).catch(() => undefined)
    throw error
  }
  deps.onCreated(tokenId)
  return { token: meta, rawToken }
}

export async function revokePelagoA2aClientToken(
  deps: {
    configStore: PelagoA2aConfigStore
    vault: PelagoA2aSecretVault
    onRevoked: (tokenId: string, removed: boolean) => void
  },
  tokenId: string
): Promise<{ removed: boolean }> {
  let removed = false
  await deps.configStore.mutate(async (cfg) => {
    const nextTokens = cfg.server.tokens.filter((t) => t.tokenId !== tokenId)
    removed = nextTokens.length !== cfg.server.tokens.length
    await deps.vault.deleteServerToken(tokenId).catch(() => undefined)
    return { ...cfg, server: { ...cfg.server, tokens: nextTokens } }
  })
  deps.onRevoked(tokenId, removed)
  return { removed }
}
