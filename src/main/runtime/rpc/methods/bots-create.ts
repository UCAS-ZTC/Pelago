// `bots.create`: the owner's New bot (desktop/phone/CLI) or a governance-authorized subordinate creation.
import type { Bot } from '../../../../shared/bot-types'
import { PelagoBotCreateParams } from '../../../../shared/ztc-bots/pelago-org-rpc-params'
import { listSubtreeBotIds, normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { botFirstKickoff } from '../../../../shared/bots/bot-import'
import { botMadeForWorkspacesKickoff } from '../../../../shared/bots/bot-made-for-workspaces'
import { runtimeBotChats } from '../../../bots/bot-chat-session'
import { deleteBotWithSecurityCleanup } from '../../../bots/bot-delete-cleanup'
import {
  assertBotManagementOwner,
  assertNonBrowserNonPluginCaller
} from './bots-caller-gates'
import { createBotFromShare } from '../../../bots/sharing/bot-share-create'
import { botTemplateCreation, createBotFromTemplate } from '../../../bots/bot-template-create'
import { applyDepartmentMemberAssign } from '../../../bots/pelago-org/pelago-department-mutations'
import { assertBotConfiguredModelAllowed } from '../../../bots/pelago-org/pelago-department-policy-guard'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { botShareCreateDeps } from './bots-share-create-deps'
import { defineMethod, InvalidArgumentError } from '../core'

export const BOT_CREATE_METHOD = defineMethod({
  name: 'bots.create',
  permission: 'workspace',
  params: PelagoBotCreateParams,
  handler: async (
    {
      handOff,
      takingOver,
      fromOffer,
      fromShare,
      fromTemplate,
      departmentId: rawDepartmentId,
      callerSessionId,
      botToken,
      reason,
      ...params
    },
    context
  ) => {
    const { runtime } = context
    runtime.bots.assertEnabled()
    assertNonBrowserNonPluginCaller(
      context,
      'Browser-paired clients, plugins, and unidentified callers are not permitted to create bots.'
    )
    let departmentId = rawDepartmentId ?? params.org?.departmentId ?? undefined

    const hasOwnerOnlyFlow = Boolean(
      fromShare || fromOffer || fromTemplate || handOff || takingOver || params.importFrom
    )
    if (hasOwnerOnlyFlow) {
      assertBotManagementOwner(
        context,
        'A bot can’t create a bot from a share, offer, template, hand-off, or import. Propose one with `orca bot create --offer`; your owner creates it from the card.'
      )
    }

    const isAgentCaller = Boolean(
      getContextBotCliAuth(context) ||
        context.callerScope?.kind === 'bot-cli' ||
        isAgentRpcCaller(context.caller)
    )
    if (!isAgentCaller) {
      assertBotManagementOwner(context, 'Only the owner or an authorized employee may create bots.')
    }
    let botGate: Extract<
      Awaited<ReturnType<typeof authorizePelagoGovernance>>,
      { actorKind: 'bot' }
    > | null = null
    let effectiveParams = params

    if (isAgentCaller) {
      const touchesPrivilegePolicy = Boolean(
        params.org?.role === 'chief' ||
          params.org?.authority !== undefined ||
          params.modelFabric !== undefined ||
          params.permissionMode === 'full-access' ||
          params.google === true ||
          params.hostMcpServers === true ||
          params.webAccessEnabled === true
      )
      const gate = await authorizePelagoGovernance(
        context,
        { callerSessionId, botToken },
        { action: 'bot.create', touchesPrivilegePolicy }
      )
      if (gate.actorKind === 'bot') {
        if (touchesPrivilegePolicy) {
          throw new InvalidArgumentError(
            'Bots cannot assign role "chief", authority overrides, modelFabric, or full-access when creating subordinates.'
          )
        }
        botGate = gate
        const actorBot = gate.actorBot
        const actorOrg = normalizeBotOrg(actorBot)
        const bots = runtime.bots.list()
        const departments = await runtime.pelagoOrg.listDepartments()
        if (departmentId && !departments.some((entry) => entry.deptId === departmentId)) {
          throw new InvalidArgumentError(`Department not found: ${departmentId}`)
        }
        const role = params.org?.role ?? 'member'
        const managerBotId =
          params.org?.managerBotId !== undefined ? params.org.managerBotId : actorBot.id
        if (actorOrg.role !== 'chief') {
          if (role !== 'member') {
            throw new InvalidArgumentError(
              `${actorBot.name} can only create "member" subordinates.`
            )
          }
          const ownSubtree = new Set([
            actorBot.id,
            ...listSubtreeBotIds(bots, actorBot.id, departments)
          ])
          if (!managerBotId || !ownSubtree.has(managerBotId)) {
            throw new InvalidArgumentError(
              `${actorBot.name} may only create subordinates reporting inside its own subtree.`
            )
          }
          if (departmentId && departmentId !== actorOrg.departmentId) {
            throw new InvalidArgumentError(
              `${actorBot.name} may only assign newly created subordinates to its own department.`
            )
          }
          if (!departmentId && actorOrg.departmentId) {
            departmentId = actorOrg.departmentId
          }
        }
        const normalizedOrg = {
          ...params.org,
          role,
          managerBotId,
          ...(departmentId ? { departmentId } : {})
        }
        effectiveParams = { ...params, org: normalizedOrg }
        const requestedAgent = params.agent ?? 'pelago-direct'
        await assertBotConfiguredModelAllowed(
          runtime,
          {
            id: '__pending_subordinate__',
            name: params.name,
            agent: requestedAgent,
            org: normalizedOrg
          } as Bot,
          requestedAgent,
          params.launch?.model
        )
        if (gate.verdict === 'propose') {
          const proposalPayload = {
            ...effectiveParams,
            ...(departmentId ? { departmentId } : {})
          }
          const proposal = await runtime.pelagoOrg.createProposal({
            actorBotId: actorBot.id,
            actorBotName: actorBot.name,
            authorizedByBotId: gate.authorizedByBotId,
            delegationId: gate.delegationId,
            action: 'bot.create',
            targetId: params.name,
            summary: `Create subordinate bot "${params.name}"${departmentId ? ` (${departmentId})` : ''}`,
            reason: reason ?? null,
            payloadJson: JSON.stringify(proposalPayload)
          })
          return { pendingApproval: true as const, proposal }
        }
      }
    }

    if (departmentId && effectiveParams.org?.role === 'chief') {
      throw new InvalidArgumentError(
        `Cannot assign Chief "${effectiveParams.name}" as a regular department member.`
      )
    }

    if (departmentId && !botGate) {
      const departments = await runtime.pelagoOrg.listDepartments()
      if (!departments.some((entry) => entry.deptId === departmentId)) {
        throw new InvalidArgumentError(`Department not found: ${departmentId}`)
      }
    }

    let bot
    if (fromShare) {
      bot = await createBotFromShare(botShareCreateDeps(runtime), {
        ...effectiveParams,
        fromShare
      })
    } else if (fromOffer) {
      if (!runtime.bots.list().some((entry) => entry.id === fromOffer.botId)) {
        throw new InvalidArgumentError('The bot that proposed this bot is gone.')
      }
      // A template offer is still made once per card, its package installed in that same step.
      const template = fromTemplate
        ? botTemplateCreation(botShareCreateDeps(runtime), { ...effectiveParams, fromTemplate })
        : null
      const made = await runtime.bots.createFromOffer(
        { ...(template?.params ?? effectiveParams), fromOffer },
        template?.origin,
        template?.finish
      )
      if (made.existing) {
        // Already created from this card (another window, or Create and Edit at once): that bot,
        // with no second first turn.
        if (!made.bot) {
          throw new InvalidArgumentError('A bot was already created from that card, then deleted.')
        }
        return { bot: made.bot }
      }
      bot = made.bot!
    } else if (fromTemplate) {
      bot = await createBotFromTemplate(botShareCreateDeps(runtime), {
        ...effectiveParams,
        fromTemplate
      })
    } else {
      bot = await runtime.bots.create(effectiveParams)
    }
    if (departmentId) {
      // Assign department & sync reporting line / channel BEFORE first-run kickoff so turn 1 sees the charter & vault ACL.
      try {
        const followDepartmentLine = !params.org?.managerBotId
        await applyDepartmentMemberAssign(runtime, departmentId, [bot.id], followDepartmentLine)
      } catch (error) {
        try {
          await deleteBotWithSecurityCleanup(
            runtime,
            { botId: bot.id, deleteFolder: true },
            { checkUnsavedDrafts: false }
          )
        } catch {
          await runtime.bots.delete({ botId: bot.id, deleteFolder: true }).catch(() => {})
        }
        throw error
      }
      bot = runtime.bots.list().find((entry) => entry.id === bot.id) ?? bot
    }
    if (botGate) {
      await runtime.pelagoOrg.recordAudit({
        actorKind: 'bot',
        actorBotId: botGate.actorBot.id,
        actorBotName: botGate.actorBot.name,
        authorizedByBotId: botGate.authorizedByBotId,
        delegationId: botGate.delegationId,
        action: 'bot.create',
        targetId: bot.id,
        summary: `Created subordinate bot "${bot.name}"${departmentId ? ` (${departmentId})` : ''}`,
        reason: reason ?? null,
        beforeJson: JSON.stringify({ existed: false }),
        afterJson: JSON.stringify({
          botId: bot.id,
          name: bot.name,
          ...(departmentId ? { departmentId } : {})
        })
      })
    }
    // Made in Hand to bot or blueprint starter scaffolding: skip automatic first-turn greeting.
    if (takingOver || effectiveParams.skipFirstRun) {
      return { bot }
    }
    // The bot speaks first: its first-run rules turn this into a greeting. Made for workspaces, it then
    // offers to take them over; made from another app's bot, its first turn brings that bot over; made
    // from a link, it says whose; made from a template, it says which.
    const first = runtimeBotChats(runtime).sendToChat(
      bot.id,
      handOff
        ? botMadeForWorkspacesKickoff(handOff)
        : botFirstKickoff(bot, {
            locale: effectiveParams.botLanguage,
            shownName: effectiveParams.templateNameShown
          }),
      'bot-created'
    )
    first.catch((error: unknown) => console.warn('[bots] first-run kickoff failed:', error))
    return { bot }
  }
})
