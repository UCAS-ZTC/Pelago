// Takes one fact out of a department's MEMORY.md; called under the department's memory lock.
import { dropBotMemoryFact } from '../../../shared/bot-memory-lines'
import { readPelagoDepartmentMemory, writePelagoDepartmentMemory } from './pelago-department-memory'
import { departmentMemorySnapshot } from './pelago-department-memory-snapshot'
import type { FoundMemoryFact } from './pelago-memory-forget-match'

export type ForgottenDepartmentFact = {
  fact: FoundMemoryFact | null
  before: ReturnType<typeof departmentMemorySnapshot>
  after: ReturnType<typeof departmentMemorySnapshot>
}

/** `find` names the fact in the file as it is now; null leaves the file alone. */
export async function forgetDepartmentMemoryFact(
  deptId: string,
  find: (memory: string) => FoundMemoryFact | null
): Promise<ForgottenDepartmentFact> {
  const memory = await readPelagoDepartmentMemory(deptId)
  const before = departmentMemorySnapshot(deptId, memory)
  const fact = find(memory)
  if (!fact) {
    return { fact, before, after: before }
  }
  const saved = await writePelagoDepartmentMemory(deptId, dropBotMemoryFact(memory, fact.raw).text)
  return { fact, before, after: departmentMemorySnapshot(deptId, saved) }
}
