// Whom company skills are meant for, in a `.pelago.json` snapshot: named by the snapshot's own departments and employees.
import { saveZtcSharedDefaults } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotImportMode,
  PelagoSnapshotSharedSkillFile
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { audienceOfSkill, type SkillAudience } from '../../../../shared/ztc-bots/pelago-skill-audience'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

/** Undefined while every skill in the snapshot is for the whole company. */
export function exportSnapshotSkillAudiences(
  audiences: readonly SkillAudience[] | undefined,
  snapshot: Pick<PelagoCompanySnapshot, 'departments' | 'bots' | 'sharedSkills'>
): PelagoCompanySnapshot['skillAudiences'] {
  const departments = new Set(snapshot.departments?.map((dept) => dept.deptId))
  const employees = new Set(snapshot.bots?.map((bot) => bot.snapshotBotId))
  const names = new Set(snapshot.sharedSkills?.map((file) => file.skillName))
  const kept = [...names].flatMap((skillName) => {
    const audience = audienceOfSkill(audiences ?? [], skillName)
    const departmentIds = audience?.departmentIds.filter((id) => departments.has(id)) ?? []
    const employeeIds = audience?.employeeIds.filter((id) => employees.has(id)) ?? []
    return departmentIds.length + employeeIds.length > 0
      ? [{ skillName, departmentIds, employeeIds }]
      : []
  })
  return kept.length > 0 ? kept : undefined
}

/** After its departments, employees and skills are there. Merging leaves skills that were there before as they are. */
export async function importSnapshotSkillAudiences(args: {
  incoming: Pick<PelagoCompanySnapshot, 'skillAudiences'>
  liveSkills: readonly PelagoSnapshotSharedSkillFile[]
  departmentIdMap: ReadonlyMap<string, string>
  botIdMap: ReadonlyMap<string, string>
  mode: PelagoSnapshotImportMode
  target: PelagoOrgRpcTarget
}): Promise<void> {
  const before = new Set(args.liveSkills.map((file) => file.skillName.toLowerCase()))
  const mapped = (ids: readonly string[], map: ReadonlyMap<string, string>): string[] =>
    ids.flatMap((id) => map.get(id) ?? [])
  const skillAudiences = (args.incoming.skillAudiences ?? [])
    .filter(({ skillName }) => args.mode === 'replace' || !before.has(skillName.toLowerCase()))
    .map(({ skillName, departmentIds, employeeIds }) => ({
      skill: skillName,
      departmentIds: mapped(departmentIds, args.departmentIdMap),
      employeeIds: mapped(employeeIds, args.botIdMap)
    }))
    .filter((entry) => entry.departmentIds.length + entry.employeeIds.length > 0)
  if (skillAudiences.length > 0) {
    await saveZtcSharedDefaults({ skillAudiences }, args.target)
  }
}
