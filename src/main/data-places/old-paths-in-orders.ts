// What an employee asks for after the data folder has moved, still under the old name. A file named to one of
// Pelago's own tools is looked for at its present place, before any rule sees it. A command, and a file that
// another engine opens by itself, cannot be changed on the way: they come back with the new place named.
import type { EmployeeAction, EmployeeActionAnswer } from '../employee-actions/employee-action'
import { oldPelagoPathsIn, pelagoDataPlaces, toCurrentPelagoPath } from './data-places-in-force'

/** Names under which the tools take files and folders. What stands under any other name is text. */
const PATH_ARGUMENT_RE =
  /^(?:path|file_path|output_path|cwd|shared_files|deliverable_paths|source_files)$/
/** Their paths lie on another computer. */
const TOOLS_OF_OTHER_COMPUTERS = new Set(['server_run', 'server_copy'])
const DEEPEST = 4

function withCurrentPaths(value: unknown, isPath: boolean, depth: number): unknown {
  if (typeof value === 'string') {
    return isPath ? toCurrentPelagoPath(value) : value
  }
  if (typeof value !== 'object' || value === null || depth > DEEPEST) {
    return value
  }
  if (Array.isArray(value)) {
    return value.map((entry) => withCurrentPaths(entry, isPath, depth + 1))
  }
  return Object.fromEntries(
    Object.entries(value).map(([name, entry]) => [
      name,
      withCurrentPaths(entry, PATH_ARGUMENT_RE.test(name), depth + 1)
    ])
  )
}

/** The arguments of one of Pelago's own tools with every path at its present place. */
export function toolArgumentsAtCurrentPlaces(
  tool: string,
  args: Record<string, unknown>
): Record<string, unknown> {
  return pelagoDataPlaces().pair === 'old' || TOOLS_OF_OTHER_COMPUTERS.has(tool)
    ? args
    : (withCurrentPaths(args, false, 0) as Record<string, unknown>)
}

type ParsedArguments =
  | { ok: true; value: Record<string, unknown>; repaired?: boolean }
  | { ok: false; error: string }

/** The same for a call as it came; what goes to somebody else's tool server is left as it is. */
export const parsedAtCurrentPlaces = (
  tool: string,
  given: ParsedArguments,
  { mcpToolMeta }: { mcpToolMeta?: ReadonlyMap<string, unknown> }
): ParsedArguments =>
  given.ok && !mcpToolMeta?.has(tool)
    ? { ...given, value: toolArgumentsAtCurrentPlaces(tool, given.value) }
    : given

const MOST_NAMED = 3
type Moved = { old: string; current: string }

const placesInWords = (moved: readonly Moved[]): string =>
  moved
    .slice(0, MOST_NAMED)
    .map(({ old, current }) => `\`${old}\` is now \`${current}\`.`)
    .join(' ')

const movedCommandWords = (moved: readonly Moved[]): string | null =>
  moved.length === 0
    ? null
    : `${placesInWords(moved)} The command was not run. Write it again with the new path.`

const movedPaths = (paths: readonly string[]): Moved[] =>
  paths
    .map((old) => ({ old, current: toCurrentPelagoPath(old) }))
    .filter(({ old, current }) => old !== current)

/** Null when the command names no old place. */
export const movedPlaceWords = (command: unknown): string | null =>
  typeof command === 'string' ? movedCommandWords(oldPelagoPathsIn(command)) : null

/** What a command of Pelago Direct gets instead of being run; null when it names no old place. */
export function movedCommandAnswer(
  tool: string,
  { command }: Record<string, unknown>
): { text: string; isError: true } | null {
  const text = tool === 'run_shell' ? movedPlaceWords(command) : null
  return text === null ? null : { text, isError: true }
}

function movedPlaceWordsOfAction(action: EmployeeAction): string | null {
  switch (action.kind) {
    case 'command':
      return (
        movedPlaceWords(action.command) ??
        movedCommandWords(movedPaths(action.cwd ? [action.cwd] : []))
      )
    case 'read':
    case 'write':
    case 'delete': {
      const moved = movedPaths(action.paths)
      return moved.length === 0
        ? null
        : `${placesInWords(moved)} The file was not opened or changed. Use the new path.`
    }
    case 'several':
      for (const part of action.actions) {
        const words = movedPlaceWordsOfAction(part)
        if (words) {
          return words
        }
      }
      return null
    default:
      return null
  }
}

/** The same for what an employee on another engine is about to do by itself; null for anybody else. */
export function movedPlaceAnswer(
  { sessionId, action }: { sessionId: string; action: EmployeeAction },
  { employeeOf }: { employeeOf: (sessionId: string) => unknown }
): Promise<EmployeeActionAnswer> | null {
  const reason = movedPlaceWordsOfAction(action)
  return reason !== null && employeeOf(sessionId)
    ? Promise.resolve({ kind: 'refuse', reason })
    : null
}
