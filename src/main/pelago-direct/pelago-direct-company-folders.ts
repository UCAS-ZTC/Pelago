// The places below Pelago's data folder that an employee may use, told by their path: homes and shared folders.
// All of these open something, so they know only the folder in force.
import { folderInForcePattern } from '../data-places/folder-in-force-pattern'

/** The home of one employee. */
export const botHomeRootRe = folderInForcePattern(
  (dir) => new RegExp(String.raw`(?:^|\/)${dir}\/bots\/[^/]+$`, 'i')
)

/** Read-only grants also list whole registered projects, so only the company's own folders count here. */
export const sharedReadonlyFolderRe = folderInForcePattern(
  (dir) =>
    new RegExp(
      String.raw`(?:^|\/)${dir}\/bots\/(?:_shared\/(?:deliverables|exports|skills)|_departments\/[^/]+\/deliverables)(?:\/[^/]+)*$`,
      'i'
    )
)

/** The part of a path behind the folder of all employees. */
export const insideBotsRe = folderInForcePattern(
  (dir) => new RegExp(String.raw`\/${dir}\/bots\/(.+)$`, 'i')
)

/** The folder of shared skills may itself be a link. */
export const sharedSkillsRe = folderInForcePattern(
  (dir) => new RegExp(String.raw`(?:^|[\\/])${dir}[\\/]bots[\\/]_shared[\\/]skills(?:[\\/]|$)`, 'i')
)
