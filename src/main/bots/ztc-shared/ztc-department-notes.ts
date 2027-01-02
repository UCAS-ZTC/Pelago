// What each department has written down, by the subjects of its notes: for whoever may read those memories, to know where
// a price, a name or a rule stands and whom to ask about it.
import type { Bot } from '../../../shared/bot-types'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { memorySubjects } from '../../../shared/ztc-bots/pelago-memory-subjects'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'
import { readPelagoDepartmentMemory } from '../pelago-org/pelago-department-memory'
import { departmentsOpenTo } from '../pelago-org/pelago-kept-notes'
import { collectAllPelagoCredentialVaultSecrets } from '../pelago-vault/pelago-credential-vault-store'

/** By department id: its name and the subjects of its notes in one line. Its own department is not among them: the
 *  notes themselves stand in the employee's instructions. */
export type DepartmentNotes = Map<string, { name: string; subjects: string }>

export async function departmentNotesFor(
  bot: Bot,
  departments: readonly PelagoDepartmentRecord[],
  fs: Pick<BotHomeFilesystem, 'readText'> = localBotHomeFilesystem,
  botsRoot?: string
): Promise<DepartmentNotes> {
  const ownId =
    normalizeBotOrg(bot).departmentId ?? departments.find((dept) => dept.headBotId === bot.id)?.deptId
  const others = departmentsOpenTo(bot, departments).filter((dept) => dept.deptId !== ownId)
  const notes: DepartmentNotes = new Map()
  if (others.length === 0) {
    return notes
  }
  const secrets = await collectAllPelagoCredentialVaultSecrets().catch(() => [])
  for (const { deptId, name } of others) {
    const text = await readPelagoDepartmentMemory(deptId, fs, botsRoot).catch(() => '')
    const { subjects, left } = memorySubjects(redactSecretLike(text))
    if (subjects.length > 0) {
      const named = subjects.map((subject) => inlineUntrusted(scrubDirectToolText(subject, secrets)))
      notes.set(deptId, {
        name,
        subjects: [...named, ...(left > 0 ? [`and ${left} older ones`] : [])].join('; ')
      })
    }
  }
  return notes
}
