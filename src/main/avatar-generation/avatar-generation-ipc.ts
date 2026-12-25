// Window-only: generate avatar options with a local image-capable agent. Desktop only, so no
// paired client or runtime RPC reaches this; the picked image saves through the normal upload.
import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../ipc/renderer-requests/main-renderer-sender-trust'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  AVATAR_IMAGE_AGENTS,
  MAX_AVATAR_DESCRIPTION_CHARS,
  type AvatarGenerationCapability,
  type AvatarGenerationResult,
  type AvatarImageAgent
} from '../../shared/avatar-generation/avatar-generation-contract'
import { avatarGenerationPrompt } from '../../shared/avatar-generation/avatar-generation-prompt'
import {
  prepareLocalCommitMessageAgentEnv,
  type CommitMessageAgentEnvironmentResolvers
} from '../text-generation/execution/commit-message-agent-environment'
import {
  probeAvatarGenerationCapability,
  type AvatarAgentEnv
} from './avatar-generation-capability'
import { abortWhenOwnerDocumentEnds } from './avatar-run-owner-lifetime'
import { runAvatarImageAgent } from './avatar-image-agent-run'

const ACCEPTED_AVATAR_IMAGE_AGENTS = [...AVATAR_IMAGE_AGENTS, 'pelago-direct'] as const

const GenerateArgs = lazyZodSchema(() =>
  z.object({
    requestId: z.string().min(1).max(128),
    description: z.string().trim().min(1).max(MAX_AVATAR_DESCRIPTION_CHARS),
    agent: z.enum(ACCEPTED_AVATAR_IMAGE_AGENTS)
  })
)
const CancelArgs = lazyZodSchema(() => z.object({ requestId: z.string().min(1).max(128) }))

// Sign-in can change while the picker is open, so a probe is reused only briefly.
const CAPABILITY_TTL_MS = 30_000

export function registerAvatarGenerationHandlers(
  agentEnvironment: () => CommitMessageAgentEnvironmentResolvers | undefined,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const runs = new Map<string, AbortController>()
  let cached: { at: number; value: Promise<AvatarGenerationCapability> } | null = null

  // Never fall back to the default account when the selected one fails to prepare.
  const envFor: AvatarAgentEnv = async (agent) => {
    const prepared = await prepareLocalCommitMessageAgentEnv(agent, agentEnvironment())
    return prepared.ok ? prepared.env : null
  }
  const capability = (): Promise<AvatarGenerationCapability> => {
    if (!cached || Date.now() - cached.at > CAPABILITY_TTL_MS) {
      cached = { at: Date.now(), value: probeAvatarGenerationCapability(envFor) }
      // A failed probe must not stick for the whole TTL.
      cached.value.catch(() => {
        cached = null
      })
    }
    return cached.value
  }

  if (ipc === ipcMain) {
    ipcMain.removeHandler('avatarGeneration:capability')
    ipcMain.removeHandler('avatarGeneration:generate')
    ipcMain.removeHandler('avatarGeneration:cancel')
  }
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('avatarGeneration:capability', 'main-only', () =>
    capability().catch((error: unknown) => {
      console.error('[avatar-generation] Capability probe failed:', error)
      return { agents: [] } satisfies AvatarGenerationCapability
    })
  )

  trustedIpc.handle(
    'avatarGeneration:generate',
    'main-only',
    async (event, raw: unknown): Promise<AvatarGenerationResult> => {
      const { requestId, description, agent } = GenerateArgs.parse(raw)
      // Registered before any await, so a cancel during the probe still lands.
      runs.get(requestId)?.abort()
      const controller = new AbortController()
      runs.set(requestId, controller)
      const releaseOwner = abortWhenOwnerDocumentEnds(event.sender, controller)
      // The picker offers only agents the probe found; a stale pick is refused, not swapped.
      const agentId = agent as AvatarImageAgent
      const found = (await capability().catch(() => null))?.agents.find(
        (entry) => entry.agent === agentId
      )
      if (!found || found.status === 'signed-out') {
        releaseOwner()
        if (runs.get(requestId) === controller) {
          runs.delete(requestId)
        }
        if (found) {
          // The next click probes again, so signing in elsewhere takes effect at once.
          cached = null
          return { ok: false, error: 'signed-out', agent: agentId }
        }
        return { ok: false, error: 'unavailable', agent: agentId }
      }
      try {
        const env = agent === 'pelago-direct' ? undefined : await envFor(agent)
        if (controller.signal.aborted) {
          return { ok: false, error: 'canceled', agent: agentId }
        }
        if (env === null) {
          return { ok: false, error: 'failed', agent: agentId }
        }
        const prompt = avatarGenerationPrompt(description)
        const outcome = await runAvatarImageAgent({
          agent,
          prompt,
          env,
          signal: controller.signal
        })
        if (controller.signal.aborted) {
          return { ok: false, error: 'canceled', agent: agentId }
        }
        if (outcome.ok) {
          return { ok: true, agent: agentId, image: outcome.image }
        }
        if (outcome.error === 'signed-out') {
          cached = null
        }
        return { ok: false, error: outcome.error, agent: agentId }
      } finally {
        releaseOwner()
        if (runs.get(requestId) === controller) {
          runs.delete(requestId)
        }
      }
    }
  )

  trustedIpc.handle('avatarGeneration:cancel', 'main-only', (_event, raw: unknown): void => {
    const { requestId } = CancelArgs.parse(raw)
    runs.get(requestId)?.abort()
  })
}
