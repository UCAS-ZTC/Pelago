// Lightweight transport-proven caller identity gates (zero heavy bot/session/tunnel imports).
import { isHeadlessRuntimeHost as isHeadlessHostSurface } from '../../construction/runtime-desktop-surface'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'

/** True on headless Node/WSL/SSH `orcad` hosts where no Electron desktop renderer surface is installed. */
export function isHeadlessRuntimeHost(): boolean {
  return isHeadlessHostSurface()
}

export type CallerIdentityContext = Pick<
  RpcContext,
  'caller' | 'plugin' | 'pairedDeviceId' | 'callerScope'
>

/** True only for direct local Electron IPC calls from the desktop owner (never paired, CLI, plugin, or bot-cli). */
export function isLocalDesktopOwner(context: CallerIdentityContext): boolean {
  return (
    context.caller?.kind === 'desktop' &&
    !context.plugin &&
    context.pairedDeviceId === undefined &&
    getContextBotCliAuth(context) === null &&
    (!context.callerScope || context.callerScope.kind === 'owner')
  )
}

/** True when the caller is a browser-paired runtime client (never receives host-admin or privileged governance writes). */
export function isPairedBrowserCaller(context: CallerIdentityContext): boolean {
  return context.callerScope?.kind === 'runtime-paired' && context.callerScope.browser === true
}

/** True only for cryptographically paired native desktop clients (never browser, mobile, agent, CLI, bot-cli, or plugin). */
export function isAuthenticatedPairedDesktop(context: CallerIdentityContext): boolean {
  return (
    context.caller?.kind === 'paired-device' &&
    !context.caller.agent &&
    !context.plugin &&
    getContextBotCliAuth(context) === null &&
    context.callerScope?.kind === 'runtime-paired' &&
    context.callerScope.browser !== true
  )
}

/** Host-aware desktop owner predicate: strict local-only on Electron desktop hosts; allows paired desktop on headless WSL/SSH `orcad`. */
export function isHostDesktopOwner(context: CallerIdentityContext): boolean {
  if (isLocalDesktopOwner(context)) {
    return true
  }
  return isHeadlessRuntimeHost() && isAuthenticatedPairedDesktop(context)
}

/** Fail-closed local desktop owner gate: rejects CLI, plugins, paired remote devices, non-owner scopes, and missing callers. */
export function localDesktopOwnerOnly(context: CallerIdentityContext, refusal: string): void {
  if (!isLocalDesktopOwner(context)) {
    throw new InvalidArgumentError(refusal)
  }
}

export const assertLocalDesktopOwner = localDesktopOwnerOnly

/** Host-aware desktop owner gate: enforces strict local-only on Electron desktop hosts (with `local_desktop_only` token) and allows authenticated paired desktop on headless `orcad`. */
export function assertHostDesktopOwner(context: CallerIdentityContext, refusal: string): void {
  if (isHostDesktopOwner(context)) {
    return
  }
  if (!isHeadlessRuntimeHost() && isAuthenticatedPairedDesktop(context)) {
    throw new InvalidArgumentError(
      refusal.includes('local_desktop_only') ? refusal : `${refusal} [local_desktop_only]`
    )
  }
  throw new InvalidArgumentError(refusal)
}

/** Allows local desktop owner and authenticated human paired desktop/mobile clients; rejects browser, agent, local-cli, bot-cli, and plugins. */
export function assertHumanOwner(context: CallerIdentityContext, refusal: string): void {
  if (isLocalDesktopOwner(context) || isAuthenticatedPairedDesktop(context)) {
    return
  }
  const isPairedMobileOwner =
    context.caller?.kind === 'paired-device' &&
    !context.caller.agent &&
    !context.plugin &&
    getContextBotCliAuth(context) === null &&
    context.callerScope?.kind === 'mobile'
  if (!isPairedMobileOwner) {
    throw new InvalidArgumentError(refusal)
  }
}

/** Fail-closed gate for owner-or-self-bot RPCs: rejects missing callers, plugins, and paired browser clients. */
export function assertNonBrowserNonPluginCaller(
  context: CallerIdentityContext,
  refusal: string
): void {
  if (
    !context.caller ||
    Boolean(context.plugin) ||
    context.callerScope?.kind === 'plugin' ||
    isPairedBrowserCaller(context)
  ) {
    throw new InvalidArgumentError(refusal)
  }
}

/** Rejects missing callers, plugins, browser-paired clients, bot-cli sessions, and paired remote agents; allows desktop, paired desktop/mobile, and human local CLI. */
export function assertNonBrowserNonPluginNonBotCaller(
  context: CallerIdentityContext,
  refusal: string
): void {
  assertNonBrowserNonPluginCaller(context, refusal)
  if (
    getContextBotCliAuth(context) !== null ||
    context.callerScope?.kind === 'bot-cli' ||
    (context.caller?.kind === 'paired-device' && context.caller.agent === true)
  ) {
    throw new InvalidArgumentError(refusal)
  }
}

/** Rejects missing callers, agent/bot-cli, plugin, and browser-paired callers while allowing desktop, authenticated paired desktop (incl. headless orcad), and paired mobile owners. */
export function assertBotManagementOwner(context: CallerIdentityContext, refusal: string): void {
  if (
    getContextBotCliAuth(context) !== null ||
    context.callerScope?.kind === 'bot-cli' ||
    isAgentRpcCaller(context.caller)
  ) {
    throw new InvalidArgumentError(refusal)
  }
  assertNonBrowserNonPluginCaller(context, refusal)
}
