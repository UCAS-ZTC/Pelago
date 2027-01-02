// The list of departments decides whether a spending limit is in force: without it every model call is refused. So when the
// thread of the records gives no answer, the file itself is read, and only when that fails too is the thread waited for.
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { readPelagoDirectHostDepartments } from '../../pelago-direct/pelago-direct-host-departments'
import { isNotAnswered, readAgain } from '../db-worker/bots-db-read-again'

export async function readDepartments(
  path: string,
  read: () => Promise<PelagoDepartmentRecord[]>,
  waits?: readonly number[]
): Promise<PelagoDepartmentRecord[]> {
  try {
    return await read()
  } catch (error) {
    if (!isNotAnswered(error)) {
      throw error
    }
  }
  const file = await readPelagoDirectHostDepartments({ dbPath: path })
  return file.unavailable ? readAgain(read, waits) : file.departments
}
