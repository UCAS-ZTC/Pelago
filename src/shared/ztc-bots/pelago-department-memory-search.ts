// One search over the MEMORY.md of every department a caller may read (`bot shared-memory search --departments`).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'

export type PelagoDepartmentMemoryMatch = {
  departmentId: string
  department: string
  line: string
}

export type PelagoDepartmentMemorySearchResult = {
  matches: PelagoDepartmentMemoryMatch[]
  /** Names of the departments that were searched, and of those whose file could not be read. */
  searched: string[]
  unreadable: string[]
}

export const PelagoDepartmentMemorySearchParams = lazyZodSchema(() =>
  z.strictObject({
    query: z.string().trim().min(1, 'Missing search query').max(500),
    ...pelagoBotCallerFields()
  })
)
