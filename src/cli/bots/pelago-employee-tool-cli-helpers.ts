// Shared flag parsers and RPC runner for Pelago employee native-tool CLI wrappers.
import { resolve } from 'node:path'
import {
  PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
  type PelagoEmployeeTool,
  type PelagoEmployeeToolRunResult
} from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { getOptionalStringFlag } from '../arguments/flags'
import type { HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { OWNER_ANSWER_TIMEOUT_MS } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

export type EmployeeToolFlags = HandlerContext['flags']

export const invalidEmployeeToolArg = (message: string): RuntimeClientError =>
  new RuntimeClientError('invalid_argument', message)

export function flagText(flags: EmployeeToolFlags, name: string): string | undefined {
  return getOptionalStringFlag(flags, name)?.trim() || undefined
}

export function requiredFlagText(flags: EmployeeToolFlags, name: string): string {
  const value = flagText(flags, name)
  if (value === undefined) {
    throw invalidEmployeeToolArg(`Required: --${name}`)
  }
  return value
}

export function flagWhole(flags: EmployeeToolFlags, name: string): number | undefined {
  const value = flagText(flags, name)
  if (value !== undefined && !/^\d{1,6}$/.test(value)) {
    throw invalidEmployeeToolArg(`--${name} must be a whole number.`)
  }
  return value === undefined ? undefined : Number(value)
}

export function flagCsvList(value: string | undefined): string[] | undefined {
  return value
    ?.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export function flagJsonObject(
  flags: EmployeeToolFlags,
  name: string
): Record<string, unknown> | undefined {
  const raw = flagText(flags, name)
  if (raw === undefined) {
    return undefined
  }
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: checked to be a plain object.
      return value as Record<string, unknown>
    }
  } catch {
    // Reported below.
  }
  throw invalidEmployeeToolArg(
    `--${name} must be a JSON object. A longer request goes into a file, given with --from.`
  )
}

export async function runEmployeeToolCli(
  { client, cwd, flags, json }: HandlerContext,
  tool: PelagoEmployeeTool,
  args: Record<string, unknown>,
  options?: { fromFlag?: string }
): Promise<void> {
  const from = flagText(flags, options?.fromFlag ?? 'from')
  const response = await client.call<PelagoEmployeeToolRunResult>(
    PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
    {
      tool,
      args: Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined)),
      ...(from ? { from: resolve(cwd, from) } : {}),
      ...pelagoCliBotCaller()
    },
    { timeoutMs: OWNER_ANSWER_TIMEOUT_MS }
  )
  if (response.result.isError) {
    throw new RuntimeClientError('invalid_argument', response.result.text)
  }
  printResult(response, json, (value) => value.text)
}
