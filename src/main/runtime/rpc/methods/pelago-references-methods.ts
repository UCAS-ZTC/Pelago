// Runtime RPC methods for Pelago `@` Bidirectional References (`pelago.references.*`) & Thread Briefs (`pelago.threadBrief.*`).
import {
  PelagoReferencesResolveParams,
  PelagoReferencesSearchParams,
  PelagoScratchCiteParams,
  PelagoScratchCreateParams,
  PelagoScratchDeleteParams,
  PelagoScratchListParams,
  PelagoTemporalQueryParams,
  PelagoThreadBriefGetParams,
  PelagoThreadBriefProposalDismissParams,
  PelagoThreadBriefProposalListParams,
  PelagoThreadBriefProposalReviseParams,
  PelagoThreadBriefReviseParams
} from '../../../../shared/references/pelago-reference-contracts'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../../pelago-direct/pelago-direct-output-sanitizer'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'

export const PELAGO_REFERENCES_METHODS = [
  defineMethod({
    name: 'pelago.references.search',
    permission: 'workspace',
    params: PelagoReferencesSearchParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can search Pelago references.')
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      const candidates = await context.runtime.pelagoReferences.references().search(
        {
          query: params.query,
          kinds: params.kinds,
          limit: params.limit
        },
        {
          sessionId: params.sessionId ?? null,
          workspaceId: params.workspaceId ?? null,
          actsForOwner: true,
          vaultSecrets
        }
      )
      return { candidates }
    }
  }),

  defineMethod({
    name: 'pelago.references.resolve',
    permission: 'workspace',
    params: PelagoReferencesResolveParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can resolve Pelago references.')
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      const resolved = await context.runtime.pelagoReferences.references().resolve(
        params.uri,
        { full: params.full === true },
        {
          sessionId: params.sessionId ?? null,
          workspaceId: params.workspaceId ?? null,
          actsForOwner: true,
          vaultSecrets
        }
      )
      return { resolved }
    }
  }),

  defineMethod({
    name: 'pelago.references.scratchCreate',
    permission: 'workspace',
    params: PelagoScratchCreateParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can create scratch references.')
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      try {
        const scratch = context.runtime.pelagoReferences.references().createScratch({
          kind: params.kind,
          label: params.label ?? null,
          payload: {
            text: params.text,
            url: params.url,
            title: params.title,
            fileUri: params.fileUri,
            filename: params.filename,
            mediaType: params.mediaType
          },
          sessionId: params.sessionId ?? null,
          workspaceId: params.workspaceId ?? null
        })
        return { scratch }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        throw new InvalidArgumentError(scrubDirectToolText(msg, vaultSecrets))
      }
    }
  }),

  defineMethod({
    name: 'pelago.references.scratchList',
    permission: 'workspace',
    params: PelagoScratchListParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can list scratch references.')
      const items = context.runtime.pelagoReferences.references().listScratch({
        includeExpired: params.includeExpired === true,
        limit: params.limit
      })
      return { items }
    }
  }),

  defineMethod({
    name: 'pelago.references.scratchDelete',
    permission: 'workspace',
    params: PelagoScratchDeleteParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can delete scratch references.')
      return context.runtime.pelagoReferences.references().deleteScratch(params.id)
    }
  }),

  defineMethod({
    name: 'pelago.references.scratchCite',
    permission: 'workspace',
    params: PelagoScratchCiteParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can cite scratch references.')
      const scratch = context.runtime.pelagoReferences
        .references()
        .markScratchCited(params.uriOrId, params.sessionId, Date.now(), params.messageId)
      return { scratch }
    }
  }),

  defineMethod({
    name: 'pelago.references.temporalQuery',
    permission: 'workspace',
    params: PelagoTemporalQueryParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can query the temporal index.')
      const entries = context.runtime.pelagoReferences.references().queryTemporal({
        referenceUri: params.referenceUri,
        sessionId: params.sessionId,
        startDate: params.startDate,
        endDate: params.endDate,
        limit: params.limit
      })
      return { entries }
    }
  }),

  defineMethod({
    name: 'pelago.threadBrief.get',
    permission: 'workspace',
    params: PelagoThreadBriefGetParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can read thread briefs.')
      const brief = context.runtime.pelagoReferences.threadBrief().getBrief(params.threadId)
      return { brief }
    }
  }),

  defineMethod({
    name: 'pelago.threadBrief.revise',
    permission: 'workspace',
    params: PelagoThreadBriefReviseParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can revise thread briefs.')
      const brief = await context.runtime.pelagoReferences
        .threadBrief()
        .reviseBrief(params.threadId, params.feedback)
      return { brief }
    }
  }),

  defineMethod({
    name: 'pelago.threadBrief.listProposals',
    permission: 'workspace',
    params: PelagoThreadBriefProposalListParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can list topic proposals.')
      const proposals = context.runtime.pelagoReferences.threadBrief().listProposals({
        status: params.status,
        limit: params.limit
      })
      return { proposals }
    }
  }),

  defineMethod({
    name: 'pelago.threadBrief.reviseProposal',
    permission: 'workspace',
    params: PelagoThreadBriefProposalReviseParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can revise topic proposals.')
      const proposal = await context.runtime.pelagoReferences
        .threadBrief()
        .reviseProposal(params.proposalId, params.feedback)
      return { proposal }
    }
  }),

  defineMethod({
    name: 'pelago.threadBrief.dismissProposal',
    permission: 'workspace',
    params: PelagoThreadBriefProposalDismissParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, 'Only the desktop owner can dismiss topic proposals.')
      const proposal = context.runtime.pelagoReferences
        .threadBrief()
        .dismissProposal(params.proposalId)
      return { proposal }
    }
  })
] as const
