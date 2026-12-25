import { defineMethod, InvalidArgumentError } from '../../core'
import { defineLayoutWriteMethod } from '../../layout-write-method'
import { isAgentRpcCaller } from '../../callers/rpc-caller-identity'
import { isBrowserEngineSidecarLaunch } from '../../callers/browser-engine-sidecar-launch'
import { getContextBotCliAuth } from '../../server/bot-cli-auth-tokens'
import {
  assertHostDesktopOwner,
  assertNonBrowserNonPluginCaller,
  assertNonBrowserNonPluginNonBotCaller,
  type CallerIdentityContext
} from '../bots-caller-gates'
import { ProfileCreate } from '../../../../../shared/rpc-contract/browser/browser-identity-params'
import {
  ProfileDelete,
  ProfileClearCookies,
  ProfileClearGoogleCookies,
  ProfileImportFromBrowser,
  TabProfileClone,
  TabSetProfile,
  TabShow
} from '../../../../../shared/rpc-contract/browser/browser-params'

const COOKIE_CLEAR_REFUSAL =
  "Agents can't clear a browser profile's cookies. Clear them from Settings › Browser in Orca."
const PROFILE_MUTATION_REFUSAL =
  'Only the owner or local CLI can create or delete browser profiles.'
const PROFILE_IMPORT_REFUSAL =
  'Only the desktop owner can import cookies from external browsers on this computer.'

/** Clearing a profile's cookies signs the person out everywhere; only their own click in Settings may. */
export function refuseAgentCookieClear(context: CallerIdentityContext): void {
  // An orcad's browser engine hears only from that orcad, which refused agents before forwarding.
  if (isBrowserEngineSidecarLaunch()) {
    return
  }
  assertNonBrowserNonPluginCaller(context, COOKIE_CLEAR_REFUSAL)
  if (getContextBotCliAuth(context) !== null || isAgentRpcCaller(context.caller)) {
    throw new InvalidArgumentError(COOKIE_CLEAR_REFUSAL)
  }
}

function assertBrowserProfileMutationCaller(context: CallerIdentityContext): void {
  if (!isBrowserEngineSidecarLaunch()) {
    assertNonBrowserNonPluginNonBotCaller(context, PROFILE_MUTATION_REFUSAL)
  }
}

function assertBrowserProfileImportCaller(context: CallerIdentityContext): void {
  if (!isBrowserEngineSidecarLaunch()) {
    assertHostDesktopOwner(context, PROFILE_IMPORT_REFUSAL)
  }
}

export const BROWSER_PROFILE_METHODS = [
  defineLayoutWriteMethod({
    name: 'browser.tabSetProfile',
    permission: 'workspace',
    params: TabSetProfile,
    handler: async (params, { runtime }) => runtime.browserTabSetProfile(params)
  }),
  defineMethod({
    name: 'browser.tabProfileShow',
    permission: 'workspace',
    params: TabShow,
    handler: async (params, { runtime }) => runtime.browserTabProfileShow(params)
  }),
  defineLayoutWriteMethod({
    name: 'browser.tabProfileClone',
    permission: 'workspace',
    params: TabProfileClone,
    handler: async (params, { runtime }) => runtime.browserTabProfileClone(params)
  }),
  defineMethod({
    name: 'browser.profileList',
    permission: 'workspace',
    params: null,
    handler: async (_params, { runtime }) => runtime.browserProfileList()
  }),
  defineMethod({
    name: 'browser.profileCreate',
    permission: 'workspace',
    params: ProfileCreate,
    handler: async (params, context) => {
      assertBrowserProfileMutationCaller(context)
      return context.runtime.browserProfileCreate(params)
    }
  }),
  defineLayoutWriteMethod({
    name: 'browser.profileDelete',
    permission: 'workspace',
    params: ProfileDelete,
    handler: async (params, context) => {
      assertBrowserProfileMutationCaller(context)
      return context.runtime.browserProfileDelete(params)
    }
  }),
  defineMethod({
    name: 'browser.profileDetectBrowsers',
    permission: 'workspace',
    params: null,
    handler: async (_params, { runtime }) => runtime.browserProfileDetectBrowsers()
  }),
  defineMethod({
    name: 'browser.profileImportFromBrowser',
    permission: 'workspace',
    params: ProfileImportFromBrowser,
    handler: async (params, context) => {
      assertBrowserProfileImportCaller(context)
      return context.runtime.browserProfileImportFromBrowser(params)
    }
  }),
  defineMethod({
    name: 'browser.profileClearGoogleCookies',
    permission: 'workspace',
    params: ProfileClearGoogleCookies,
    handler: async (params, context) => {
      refuseAgentCookieClear(context)
      return context.runtime.browserProfileClearGoogleCookies(params)
    }
  }),
  defineMethod({
    name: 'browser.profileClearDefaultCookies',
    permission: 'workspace',
    params: null,
    handler: async (_params, context) => {
      refuseAgentCookieClear(context)
      return context.runtime.browserProfileClearDefaultCookies()
    }
  }),
  defineMethod({
    name: 'browser.profileClearCookies',
    permission: 'workspace',
    params: ProfileClearCookies,
    handler: async (params, context) => {
      refuseAgentCookieClear(context)
      return context.runtime.browserProfileClearCookies(params)
    }
  })
]
