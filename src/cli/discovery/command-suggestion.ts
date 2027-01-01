import { specPaths, type CommandSpec } from './command-spec'
import { levenshtein } from '../../shared/text/edit-distance'
import { isTerminalHandle } from '../../shared/terminal/terminal-handle-prefix'
import { resolveInvokedCliCommand } from '../orchestration/recovery/runtime-compatibility'

const SUGGESTION_THRESHOLD = 3
const MAX_SUGGESTIONS = 3

// Distance 1 recovers remov→remove without suggesting deletion for move.
const DESTRUCTIVE_INTENT_THRESHOLD = 1

function finalToken(path: string[]): string {
  return path.at(-1) ?? ''
}

// Aliases join destructive verb families without admitting unrelated verbs.
function destructiveVerbFamilies(specs: CommandSpec[]): Map<string, Set<string>> {
  const families = new Map<string, Set<string>>()
  for (const spec of specs) {
    if (!spec.destructive) {
      continue
    }
    const verbs = specPaths(spec).map(finalToken)
    const family = new Set(verbs.flatMap((verb) => [...(families.get(verb) ?? [verb])]))
    for (const verb of family) {
      families.set(verb, family)
    }
  }
  return families
}

function intendsDestruction(inputToken: string, verbs: Set<string> | undefined): boolean {
  for (const verb of verbs ?? []) {
    if (
      Math.abs(inputToken.length - verb.length) <= DESTRUCTIVE_INTENT_THRESHOLD &&
      levenshtein(inputToken, verb) <= DESTRUCTIVE_INTENT_THRESHOLD
    ) {
      return true
    }
  }
  return false
}

export type CommandErrorData = {
  suggestions: string[]
  nextSteps: string[]
}

function rankByDistance(scored: { label: string; distance: number }[]): string[] {
  return scored
    .filter((entry) => entry.distance > 0 && entry.distance <= SUGGESTION_THRESHOLD)
    .sort((a, b) => a.distance - b.distance || a.label.localeCompare(b.label))
    .slice(0, MAX_SUGGESTIONS)
    .map((entry) => entry.label)
}

function suggestNestedSubcommands(
  specs: CommandSpec[],
  commandPath: string[],
  families: Map<string, Set<string>>
): { label: string; distance: number }[] {
  if (commandPath.length === 0) {
    return []
  }
  const input = commandPath.join(' ')
  const seen = new Set<string>()
  const scored: { label: string; distance: number }[] = []
  const record = (label: string, distance: number): void => {
    if (seen.has(label)) {
      return
    }
    seen.add(label)
    scored.push({ label, distance })
  }

  for (const spec of specs) {
    if (spec.hidden) {
      continue
    }
    if (
      spec.destructive &&
      !intendsDestruction(finalToken(commandPath), families.get(finalToken(spec.path)))
    ) {
      continue
    }
    for (const path of specPaths(spec)) {
      // Recover omitted parent group, e.g. `pelago org` -> `bot org`, `pelago pipeline run` -> `bot pipeline run`.
      if (path.length > commandPath.length) {
        const shifted = path.slice(1, 1 + commandPath.length)
        if (shifted.length === commandPath.length) {
          const shiftedJoined = shifted.join(' ')
          if (shiftedJoined === input) {
            record(path.slice(0, 1 + commandPath.length).join(' '), 0)
          } else if (
            commandPath.length === 1 &&
            input.length >= 4 &&
            Math.abs(input.length - shiftedJoined.length) <= 1 &&
            levenshtein(input, shiftedJoined) <= 1
          ) {
            record(path.slice(0, 2).join(' '), 1)
          }
        }
        // Recover typos in nested group names sharing the same root, e.g. `pelago event rule` -> `event rules`.
        if (commandPath.length >= 2 && path[0] === commandPath[0]) {
          const prefix = path.slice(0, commandPath.length).join(' ')
          if (Math.abs(input.length - prefix.length) <= SUGGESTION_THRESHOLD) {
            const distance = levenshtein(input, prefix)
            if (distance > 0 && distance <= SUGGESTION_THRESHOLD) {
              record(prefix, distance)
            }
          }
        }
      }
      // Recover an extra `bot` prefix before top-level groups like `pelago bot event` -> `event`.
      if (commandPath[0] === 'bot' && commandPath.length >= 2) {
        const stripped = commandPath.slice(1)
        if (
          path.length >= stripped.length &&
          path.slice(0, stripped.length).join(' ') === stripped.join(' ')
        ) {
          record(path.slice(0, stripped.length).join(' '), 0)
        }
      }
    }
  }
  return scored
}

// Match depth to avoid suggesting parent groups or unrelated commands, while recovering omitted parent prefixes like `bot`.
export function suggestCommands(specs: CommandSpec[], commandPath: string[]): string[] {
  const input = commandPath.join(' ')
  const families = destructiveVerbFamilies(specs)
  const nested = suggestNestedSubcommands(specs, commandPath, families)
  const exactNested = nested
    .filter((entry) => entry.distance === 0)
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((entry) => entry.label)

  const seen = new Set<string>(exactNested)
  const scored: { label: string; distance: number }[] = []
  for (const entry of nested) {
    if (entry.distance > 0 && !seen.has(entry.label)) {
      seen.add(entry.label)
      scored.push(entry)
    }
  }
  for (const spec of specs) {
    if (spec.hidden) {
      continue
    }
    if (
      spec.destructive &&
      !intendsDestruction(finalToken(commandPath), families.get(finalToken(spec.path)))
    ) {
      continue
    }
    const candidates = specPaths(spec).map((path) =>
      commandPath.length === 1 ? path.slice(0, 1) : path
    )
    for (const candidate of candidates) {
      if (candidate.length !== commandPath.length) {
        continue
      }
      const joined = candidate.join(' ')
      if (seen.has(joined)) {
        continue
      }
      seen.add(joined)
      if (Math.abs(input.length - joined.length) <= SUGGESTION_THRESHOLD) {
        scored.push({ label: joined, distance: levenshtein(input, joined) })
      }
    }
  }
  return [...exactNested, ...rankByDistance(scored)].slice(0, MAX_SUGGESTIONS)
}

// A positional terminal handle lands in the command path; point at the flag form instead.
function terminalFlagSuggestion(specs: CommandSpec[], commandPath: string[]): string[] {
  const handleIndex = commandPath.findIndex(isTerminalHandle)
  if (handleIndex < 1) {
    return []
  }
  const parent = commandPath.slice(0, handleIndex).join(' ')
  const spec = specs.find(
    (candidate) =>
      !candidate.hidden && specPaths(candidate).some((path) => path.join(' ') === parent)
  )
  return spec?.allowedFlags.includes('terminal') && spec.identityFlagRoles?.terminal !== 'caller'
    ? [`${parent} --terminal <handle>`]
    : []
}

export function unknownCommandData(specs: CommandSpec[], commandPath: string[]): CommandErrorData {
  const suggestions = [
    ...terminalFlagSuggestion(specs, commandPath),
    ...suggestCommands(specs, commandPath)
  ].slice(0, MAX_SUGGESTIONS)
  const command = resolveInvokedCliCommand()
  const nextSteps = suggestions.length
    ? [`Did you mean: ${suggestions.map((path) => `${command} ${path}`).join(', ')}`]
    : []
  return { suggestions, nextSteps }
}

export type FlagErrorData = {
  validFlags: string[]
  suggestions: string[]
  nextSteps: string[]
}

// Recover renamed flags only when the typed flag is rejected and its synonym is accepted.
const FLAG_SYNONYMS: Readonly<Record<string, string>> = { from: 'terminal' }

function suggestFlags(flag: string, validFlags: string[]): string[] {
  const synonym = FLAG_SYNONYMS[flag]
  const scored: { label: string; distance: number }[] = []
  for (const candidate of validFlags) {
    if (Math.abs(flag.length - candidate.length) <= SUGGESTION_THRESHOLD) {
      scored.push({ label: candidate, distance: levenshtein(flag, candidate) })
    }
  }
  const ranked = rankByDistance(scored)
  return synonym && validFlags.includes(synonym)
    ? [synonym, ...ranked.filter((name) => name !== synonym)].slice(0, MAX_SUGGESTIONS)
    : ranked
}

export function unknownFlagData(flag: string, validFlags: string[], usage?: string): FlagErrorData {
  const sortedValid = [...validFlags].sort((a, b) => a.localeCompare(b))
  const suggestions = suggestFlags(flag, sortedValid)
  const nextSteps: string[] = []
  if (suggestions.length > 0) {
    nextSteps.push(`Did you mean: ${suggestions.map((name) => `--${name}`).join(', ')}`)
  }
  nextSteps.push(`Valid flags: ${sortedValid.map((name) => `--${name}`).join(', ')}`)
  if (usage) {
    nextSteps.push(`Usage: ${usage}`)
  }
  return { validFlags: sortedValid, suggestions, nextSteps }
}
