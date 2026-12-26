import {
  normalizeVisualRefId,
  normalizeVisualRefs,
  resolveVisualRefClickPoint
} from '../../computer-use/ocr-visual-fallback'
import { computeChannelIsolationHash } from '../../computer-use/session-pipe-isolation'
import { RuntimeClientError } from '../runtime-client-error'
import type { BridgeRequest, BridgeSnapshot, NativeActionMethod } from './desktop-script-provider-types'

export function stringParam(params: Record<string, unknown>, key: string): string {
  const value = params[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new RuntimeClientError('invalid_argument', `missing ${key}`)
  }
  return value
}

export function optionalStringParam(
  params: Record<string, unknown>,
  key: string
): string | undefined {
  const value = params[key]
  return typeof value === 'string' ? value : undefined
}

export function optionalNumberParam(
  params: Record<string, unknown>,
  key: string
): number | undefined {
  const value = params[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function screenshotRequestParams(
  params: Record<string, unknown>
): Pick<
  BridgeRequest,
  'noScreenshot' | 'screenshotFormat' | 'screenshotScale' | 'screenshotMaxEdge'
> {
  return {
    noScreenshot: params.noScreenshot === true,
    screenshotFormat: params.screenshotFormat === 'jpeg' ? 'jpeg' : undefined,
    screenshotScale: optionalNumberParam(params, 'screenshotScale'),
    screenshotMaxEdge: optionalNumberParam(params, 'screenshotMaxEdge')
  }
}

export function ocrRequestParams(
  params: Record<string, unknown>
): Pick<BridgeRequest, 'ocr' | 'ocrLanguages'> {
  const ocr = typeof params.ocr === 'boolean' ? params.ocr : undefined
  const ocrLanguages = Array.isArray(params.ocrLanguages)
    ? params.ocrLanguages.filter((lang): lang is string => typeof lang === 'string' && lang.length > 0)
    : undefined
  return {
    ...(ocr !== undefined ? { ocr } : {}),
    ...(ocrLanguages && ocrLanguages.length > 0 ? { ocrLanguages } : {})
  }
}

export function channelIsolationParam(
  params: Record<string, unknown>
): Pick<BridgeRequest, 'channelKey'> {
  const sessionId = optionalStringParam(params, 'session')
  const workspaceId = optionalStringParam(params, 'worktree')
  if (!sessionId && !workspaceId) {
    return {}
  }
  return { channelKey: computeChannelIsolationHash({ sessionId, workspaceId }).shortHash }
}

export function visualClickTargetParams(
  method: NativeActionMethod,
  params: Record<string, unknown>,
  current: BridgeSnapshot | null
): Pick<BridgeRequest, 'visualRef' | 'x' | 'y'> {
  const visualRef = method === 'click' ? normalizeVisualRefId(params.visualRef) : undefined
  if (!visualRef) {
    return { x: optionalNumberParam(params, 'x'), y: optionalNumberParam(params, 'y') }
  }
  const target = resolveVisualRefClickPoint(normalizeVisualRefs(current?.visualRefs), visualRef)
  return { visualRef, x: target.x, y: target.y }
}

export function observeExtraRequestParams(
  params: Record<string, unknown>
): Pick<
  BridgeRequest,
  'noScreenshot' | 'screenshotFormat' | 'screenshotScale' | 'screenshotMaxEdge' | 'ocr' | 'ocrLanguages' | 'channelKey' | 'restoreWindow'
> {
  return {
    ...screenshotRequestParams(params),
    ...ocrRequestParams(params),
    ...channelIsolationParam(params),
    restoreWindow: params.restoreWindow === true
  }
}
