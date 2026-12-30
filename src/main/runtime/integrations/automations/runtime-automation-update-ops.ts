// Update path helper extracted from RuntimeAutomationController to keep file budgets clean.
import type {
  Automation,
  AutomationUpdateInput
} from '../../../../shared/automations/automation-definition'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { AutomationUpdatePreconditions } from '../../../../shared/automations/ownership/automation-owner-precondition'
import type { Repo } from '../../../../shared/repository/repo-types'
import { hostQualifiedRepoSelector } from '../../workspaces/catalog/runtime-repo-selector'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import type { RuntimeAutomationController } from './runtime-automation-controller'
import type { RuntimeAutomationUpdateInput } from './runtime-automation-run-context'
import type { RuntimeAutomationTargetResolvers } from './runtime-automation-target'

export async function updateRuntimeAutomation(
  controller: RuntimeAutomationController,
  store: RuntimeStore | null,
  resolvers: RuntimeAutomationTargetResolvers,
  id: string,
  updates: RuntimeAutomationUpdateInput,
  options?: AutomationUpdatePreconditions
): Promise<Automation> {
  if (!store?.updateAutomation) {
    throw new Error('runtime_unavailable')
  }
  const updateAutomation = store.updateAutomation.bind(store)
  const current = controller.show(id)
  const [
    { copyRuntimeAutomationPatchValues, hasRuntimeAutomationUpdateValue },
    { assertAutomationBotAtWrite, assertThreadReplies, resolveRuntimeAutomationTarget },
    { assertAutomationRunContextMatchesTarget },
    { assertBotPlacesUnchanged },
    { patchBotAutomationUpdate }
  ] = await Promise.all([
    import('./runtime-automation-update-value'),
    import('./runtime-automation-target'),
    import('./runtime-automation-run-context'),
    import('../../../automations/bot-automation-place-refs'),
    import('./runtime-automation-bot-update')
  ])
  const patch: AutomationUpdateInput = {}
  copyRuntimeAutomationPatchValues(updates, patch)
  const targetChanged =
    hasRuntimeAutomationUpdateValue(updates, 'repo') ||
    hasRuntimeAutomationUpdateValue(updates, 'workspace') ||
    hasRuntimeAutomationUpdateValue(updates, 'workspaceMode')
  const botChanged = hasRuntimeAutomationUpdateValue(updates, 'bot')
  if (current.bot ? targetChanged : botChanged) {
    throw new Error('An automation cannot move between a bot and a project.')
  }
  assertThreadReplies(controller.takesThreadReplies, updates.bot, current)
  if (current.bot) {
    await patchBotAutomationUpdate(controller, store, { ...current, bot: current.bot }, updates, patch)
  }
  let resolvedRepo: Repo | undefined
  if (targetChanged) {
    const target = await resolveRuntimeAutomationTarget(resolvers, updates, current)
    resolvedRepo = target.repo ?? undefined
    assertAutomationRunContextMatchesTarget(updates.runContext, target.repo)
    if (patch.reuseSession === true && target.workspaceMode !== 'existing') {
      throw new Error('Session reuse requires an existing workspace target.')
    }
    patch.projectId = target.projectId
    patch.workspaceMode = target.workspaceMode
    patch.workspaceId = target.workspaceId
    if (target.workspaceMode !== 'existing') {
      patch.reuseSession = false
    }
  }
  if (
    !targetChanged &&
    hasRuntimeAutomationUpdateValue(updates, 'runContext') &&
    current.projectId
  ) {
    const host = parseExecutionHostId(updates.runContext?.hostId ?? current.runContext?.hostId)
    const repo = await resolvers.showRepo(
      hostQualifiedRepoSelector(
        `id:${current.projectId}`,
        host?.kind === 'runtime' ? 'local' : host?.id
      )
    )
    assertAutomationRunContextMatchesTarget(updates.runContext, repo)
  }
  if (!targetChanged && patch.reuseSession && current.workspaceMode !== 'existing') {
    throw new Error('Session reuse requires an existing workspace target.')
  }
  const owner = current.bot ? { botId: current.bot.botId, current } : null
  return await controller.webhooks.save(owner, patch.on, async (on) => {
    // Checked with the write, so a pass that read it earlier never overwrites a newer edit.
    assertBotPlacesUnchanged(controller.show(id), options?.unchangedSince)
    assertAutomationBotAtWrite(store, updates.bot)
    const automation = updateAutomation(id, on ? { ...patch, on } : patch, {
      ...options,
      resolvedRepo
    })
    await store.flushPendingOrThrowAsync?.({ drainToStableGeneration: false })
    return automation
  })
}
