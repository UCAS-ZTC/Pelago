import {
  callComputerSidecarAction,
  callComputerSidecarCapabilities,
  callComputerSidecarLaunchApp,
  callComputerSidecarListApps,
  callComputerSidecarListWindows,
  callComputerSidecarSnapshot
} from '../../../../computer/sidecar-transport/sidecar-client'
import {
  assertComputerUseCallerAuthorized,
  assertLocalComputerUseEnabled
} from '../../../../computer/computer-team-policy'
import { defineMethod, type RpcContext } from '../../core'
import {
  Click,
  ComputerObserveTarget,
  ComputerPermissions,
  Drag,
  Hotkey,
  LaunchApp,
  ListApps,
  ListWindows,
  PasteText,
  PerformSecondaryAction,
  PressKey,
  Scroll,
  SetValue,
  TypeText
} from '../../../../../shared/rpc-contract/computer/computer-schemas-params'
import {
  ComputerCapabilitiesParams,
  ComputerPermissionsStatusParams
} from '../../../../../shared/rpc-contract/computer/computer-params'

function readRuntimeSettingsForComputerUse(ctx: RpcContext): unknown {
  try {
    const runtime = ctx.runtime as
      | { requireStore?: () => { getSettings?: () => unknown } }
      | undefined
    return runtime?.requireStore?.()?.getSettings?.()
  } catch {
    return undefined
  }
}

function assertComputerUseAccess(ctx: RpcContext): void {
  assertComputerUseCallerAuthorized(ctx)
  assertLocalComputerUseEnabled(readRuntimeSettingsForComputerUse(ctx))
}

export const COMPUTER_METHODS = [
  defineMethod({
    name: 'computer.capabilities',
    permission: 'workspace',
    params: ComputerCapabilitiesParams,
    handler: async () => {
      return await callComputerSidecarCapabilities()
    }
  }),
  defineMethod({
    name: 'computer.listApps',
    permission: 'desktop-control',
    params: ListApps,
    handler: async (_params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarListApps()
    }
  }),
  defineMethod({
    name: 'computer.permissions',
    permission: 'desktop-control',
    params: ComputerPermissions,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      const { openComputerUsePermissions } =
        await import('../../../../computer/macos-permissions/macos-computer-use-permissions')
      return openComputerUsePermissions(params.id, { skipGranted: params.skipGranted === true })
    }
  }),
  defineMethod({
    name: 'computer.permissionsStatus',
    permission: 'workspace',
    params: ComputerPermissionsStatusParams,
    handler: async () => {
      const { computerUsePermissionStatusGate } =
        await import('../../../../computer/macos-permissions/macos-computer-use-permission-status-gate')
      return computerUsePermissionStatusGate.read()
    }
  }),
  defineMethod({
    name: 'computer.launchApp',
    permission: 'desktop-control',
    params: LaunchApp,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarLaunchApp(params)
    }
  }),
  defineMethod({
    name: 'computer.listWindows',
    permission: 'desktop-control',
    params: ListWindows,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarListWindows(params)
    }
  }),
  defineMethod({
    name: 'computer.getAppState',
    permission: 'desktop-control',
    params: ComputerObserveTarget,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarSnapshot(params)
    }
  }),
  defineMethod({
    name: 'computer.click',
    permission: 'desktop-control',
    params: Click,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarAction('click', params)
    }
  }),
  defineMethod({
    name: 'computer.performSecondaryAction',
    permission: 'desktop-control',
    params: PerformSecondaryAction,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarAction('performSecondaryAction', params)
    }
  }),
  defineMethod({
    name: 'computer.scroll',
    permission: 'desktop-control',
    params: Scroll,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarAction('scroll', params)
    }
  }),
  defineMethod({
    name: 'computer.drag',
    permission: 'desktop-control',
    params: Drag,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarAction('drag', params)
    }
  }),
  defineMethod({
    name: 'computer.typeText',
    permission: 'desktop-control',
    params: TypeText,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarAction('typeText', params)
    }
  }),
  defineMethod({
    name: 'computer.pressKey',
    permission: 'desktop-control',
    params: PressKey,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarAction('pressKey', params)
    }
  }),
  defineMethod({
    name: 'computer.hotkey',
    permission: 'desktop-control',
    params: Hotkey,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarAction('hotkey', params)
    }
  }),
  defineMethod({
    name: 'computer.pasteText',
    permission: 'desktop-control',
    params: PasteText,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarAction('pasteText', params)
    }
  }),
  defineMethod({
    name: 'computer.setValue',
    permission: 'desktop-control',
    params: SetValue,
    handler: async (params, ctx) => {
      assertComputerUseAccess(ctx)
      return await callComputerSidecarAction('setValue', params)
    }
  })
]
