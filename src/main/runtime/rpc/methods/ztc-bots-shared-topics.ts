// Shared topic document RPC methods (`bots.shared.topic.read`, `bots.shared.topic.write`).
import {
  ZtcSharedTopicReadParams,
  ZtcSharedTopicWriteParams
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import {
  readZtcSharedTopic,
  writeZtcSharedTopic
} from '../../../bots/ztc-shared/ztc-shared-bot-store'
import { defineMethod, InvalidArgumentError } from '../core'

const topicWriteChains = new Map<string, Promise<void>>()

async function serializedTopicWrite(name: string, content: string): Promise<void> {
  const prev = topicWriteChains.get(name) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(() => writeZtcSharedTopic(name, content))
  topicWriteChains.set(name, next)
  try {
    await next
  } finally {
    if (topicWriteChains.get(name) === next) {
      topicWriteChains.delete(name)
    }
  }
}

export const ZTC_BOTS_SHARED_TOPIC_METHODS = [
  defineMethod({
    name: 'bots.shared.topic.read',
    permission: 'workspace',
    params: ZtcSharedTopicReadParams,
    handler: async (params) => ({
      name: params.name,
      content: await readZtcSharedTopic(params.name)
    })
  }),
  defineMethod({
    name: 'bots.shared.topic.write',
    permission: 'workspace',
    params: ZtcSharedTopicWriteParams,
    handler: async (params, context) => {
      const gate = await authorizePelagoGovernance(context, params, { action: 'shared_soul.set' })
      if (gate.verdict === 'propose') {
        throw new InvalidArgumentError(
          'Approval mode is active; ask your owner to update shared topic documents.'
        )
      }
      await serializedTopicWrite(params.name, params.content)
      return { saved: params.name }
    }
  })
] as const
