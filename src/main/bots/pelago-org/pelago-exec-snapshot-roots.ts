// Authorized rollback directory resolution for execution-layer audit snapshot restoration.
import { lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { PelagoExecFileBeforeSnapshot } from '../../../shared/ztc-bots/pelago-governance-contract'
import { isDescendantOrEqual } from '../../filesystem/local-file-io/filesystem-path-containment'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { BotGroupStore } from '../bot-group-store'
import { botHomeFolder, botsRootFolder } from '../bot-home'
import { isForbiddenOwnerNamedWritePath } from '../owner-named-places/owner-named-write-policy'
import {
  pelagoCompanyDeliverablesDir,
  pelagoCompanyExportsDir,
  pelagoDepartmentDeliverablesDir
} from '../pelago-shared-deliverables'
import { normalizeSnapshotWorktreeId } from './pelago-exec-snapshot-blobs'

export async function collectAuthorizedRollbackRoots(
  runtime: OrcaRuntimeService,
  before: PelagoExecFileBeforeSnapshot,
  actorBotId?: string | null
): Promise<string[]> {
  const roots: string[] = []
  const addReal = async (candidate: string | null | undefined) => {
    if (!candidate) {
      return
    }
    const real = await realpath(windowsFsPath(candidate)).catch(() =>
      resolve(windowsFsPath(candidate))
    )
    roots.push(real)
  }
  if (before.zoneKind === 'worktree') {
    const wtId = normalizeSnapshotWorktreeId(before.worktreeId)
    if (!wtId) {
      throw new InvalidArgumentError(
        'Worktree file rollback requires a recorded managed worktreeId.'
      )
    }
    const wt = await runtime.showManagedWorktree(`id:${wtId}`).catch(() => null)
    if (!wt || wt.isArchived) {
      throw new InvalidArgumentError(
        'Target worktree is no longer active; cannot safely roll back file.'
      )
    }
    if (wt.isMainWorktree) {
      throw new InvalidArgumentError('Refusing automatic file rollback inside a main worktree.')
    }
    await addReal(wt.path)
    return roots
  }
  if (before.zoneKind === 'company_exports') {
    await addReal(pelagoCompanyExportsDir())
    return roots
  }
  if (before.zoneKind === 'shared_deliverable') {
    await addReal(pelagoCompanyDeliverablesDir())
    const depts = await runtime.pelagoOrg.listDepartments().catch(() => [])
    for (const dept of depts) {
      const dir = pelagoDepartmentDeliverablesDir(dept.deptId)
      if (dir) {
        await addReal(dir)
      }
    }
    const orch = runtime.getExistingOrchestrationDb?.()
    const groups = orch ? new BotGroupStore(orch).list() : []
    const rootDirReal = await realpath(windowsFsPath(botsRootFolder())).catch(() =>
      resolve(windowsFsPath(botsRootFolder()))
    )
    for (const group of groups) {
      if (group.folder) {
        const candidate = isAbsolute(group.folder)
          ? group.folder
          : join(rootDirReal, group.folder)
        const candReal = await realpath(windowsFsPath(candidate)).catch(() => null)
        if (candReal && isDescendantOrEqual(candReal, rootDirReal) && candReal !== rootDirReal) {
          roots.push(candReal)
        }
      }
    }
    return roots
  }
  if (before.zoneKind === 'bot_workspace') {
    const ownerBotId = before.workspaceBotId ?? actorBotId
    if (!ownerBotId || !runtime.bots.enabled()) {
      return roots
    }
    const actorBot = runtime.bots.list().find((entry) => entry.id === ownerBotId)
    if (actorBot) {
      await addReal(botHomeFolder(actorBot))
    }
    return roots
  }
  if (before.zoneKind === 'owner_named_place') {
    const rawTarget = resolve(windowsFsPath(before.path))
    if (!isAbsolute(rawTarget) || isForbiddenOwnerNamedWritePath(rawTarget)) {
      return roots
    }
    const parent = resolve(dirname(rawTarget))
    const parentStat = await lstat(windowsFsPath(parent)).catch(() => null)
    if (!parentStat || parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
      return roots
    }
    const realParent = await realpath(windowsFsPath(parent)).catch(() => null)
    if (!realParent) {
      return roots
    }
    const sameParent =
      process.platform === 'win32'
        ? realParent.toLowerCase() === parent.toLowerCase()
        : realParent === parent
    if (sameParent && !isForbiddenOwnerNamedWritePath(realParent)) {
      roots.push(realParent)
    }
    return roots
  }
  return roots
}
