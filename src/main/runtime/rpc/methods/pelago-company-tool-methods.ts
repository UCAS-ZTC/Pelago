// Company tools for the owner's own window: keeping passwords out of a pasted text, saving a tool, trying it again.
import {
  PELAGO_COMPANY_TOOL_LIST_METHOD,
  PELAGO_COMPANY_TOOL_SAVE_METHOD,
  PELAGO_COMPANY_TOOL_SET_FACTS_METHOD,
  PELAGO_COMPANY_TOOL_TRY_METHOD,
  PELAGO_DROP_KEPT_SECRETS_METHOD,
  PELAGO_KEEP_SECRETS_METHOD,
  PelagoCompanyToolListParams,
  PelagoCompanyToolSaveParams,
  PelagoCompanyToolSetFactsParams,
  PelagoCompanyToolTryParams,
  PelagoDropKeptSecretsParams,
  PelagoKeepSecretsParams
} from '../../../../shared/ztc-bots/pelago-company-tool'
import { companyToolContext } from '../../../bots/pelago-company-tools/pelago-company-tool-context'
import { PelagoCompanyToolError } from '../../../bots/pelago-company-tools/pelago-company-tool-error'
import { setToolServerFacts } from '../../../bots/pelago-company-tools/pelago-company-tool-facts'
import { readCompanyTools } from '../../../bots/pelago-company-tools/pelago-company-tool-list'
import { saveCompanyToolOnce } from '../../../bots/pelago-company-tools/pelago-company-tool-save'
import { tryCompanyTool } from '../../../bots/pelago-company-tools/pelago-company-tool-try'
import {
  getHostPelagoCredentialVaultStore,
  PelagoCredentialVaultError
} from '../../../bots/pelago-vault/pelago-credential-vault-store'
import { defineMethod, InvalidArgumentError } from '../core'
import { localDesktopOwnerOnly } from './bots-caller-gates'

const REFUSAL = 'Only the local desktop owner can keep passwords and add company tools.'

/** Words of ours are passed on; anything else could repeat what was sent. */
async function told<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    const isOurs =
      error instanceof PelagoCompanyToolError ||
      error instanceof PelagoCredentialVaultError ||
      error instanceof InvalidArgumentError
    throw new InvalidArgumentError(isOurs ? error.message : 'That could not be done.')
  }
}

export const PELAGO_COMPANY_TOOL_METHODS = [
  defineMethod({
    name: PELAGO_COMPANY_TOOL_LIST_METHOD,
    permission: 'workspace',
    params: PelagoCompanyToolListParams,
    handler: async (_params, context) => {
      localDesktopOwnerOnly(context, REFUSAL)
      return told(() => readCompanyTools(context.runtime))
    }
  }),
  defineMethod({
    name: PELAGO_KEEP_SECRETS_METHOD,
    permission: 'workspace',
    params: PelagoKeepSecretsParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(context, REFUSAL)
      return { refs: await told(() => getHostPelagoCredentialVaultStore().keepSecrets(params)) }
    }
  }),
  defineMethod({
    name: PELAGO_DROP_KEPT_SECRETS_METHOD,
    permission: 'workspace',
    params: PelagoDropKeptSecretsParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(context, REFUSAL)
      return { dropped: await told(() => getHostPelagoCredentialVaultStore().dropKeptSecrets(params.refs)) }
    }
  }),
  defineMethod({
    name: PELAGO_COMPANY_TOOL_SAVE_METHOD,
    permission: 'workspace',
    params: PelagoCompanyToolSaveParams,
    handler: async ({ draft, again }, context) => {
      localDesktopOwnerOnly(context, REFUSAL)
      const tools = companyToolContext(context.runtime, context.signal)
      return { tool: await told(() => saveCompanyToolOnce(draft, tools, again)) }
    }
  }),
  defineMethod({
    name: PELAGO_COMPANY_TOOL_SET_FACTS_METHOD,
    permission: 'workspace',
    params: PelagoCompanyToolSetFactsParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(context, REFUSAL)
      await told(() => setToolServerFacts(params, companyToolContext(context.runtime)))
      return { changed: params.id }
    }
  }),
  defineMethod({
    name: PELAGO_COMPANY_TOOL_TRY_METHOD,
    permission: 'workspace',
    params: PelagoCompanyToolTryParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(context, REFUSAL)
      return { tried: await told(() => tryCompanyTool(params, companyToolContext(context.runtime, context.signal))) }
    }
  })
] as const
