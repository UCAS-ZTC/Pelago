// The department part of `bot shared-memory search --departments`.
import type { PelagoDepartmentMemorySearchResult } from '../../shared/ztc-bots/pelago-department-memory-search'
import type { HandlerContext } from '../dispatch/dispatch'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-cli-bot-caller'

export async function searchDepartmentMemories(
  client: HandlerContext['client'],
  query: string
): Promise<PelagoDepartmentMemorySearchResult> {
  const { result } = await callBots<PelagoDepartmentMemorySearchResult>(
    client,
    'bots.org.departments.memory.search',
    { query, ...pelagoCliBotCaller() }
  )
  return result
}

export function formatDepartmentMatches(found: PelagoDepartmentMemorySearchResult): string {
  return [
    ...found.matches.map(({ department, line }) => `[dept:${department}] ${line}`),
    found.searched.length > 0
      ? `Departments searched: ${found.searched.join(', ')}${found.matches.length === 0 ? ' (no matches)' : ''}.`
      : 'There is no department memory you may read.',
    ...(found.unreadable.length > 0
      ? [`Departments that could not be read: ${found.unreadable.join(', ')}.`]
      : [])
  ].join('\n')
}
