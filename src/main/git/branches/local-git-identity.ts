// Repo-local Git author/committer identity setup for Company Mode code acceptance.
import type { SetLocalGitIdentityResult } from '../../../shared/git/local-branch-merge-types'
import { hasGitCommitterIdentity, runGitRaw } from './local-branch-merge-helpers'

const MAX_LOCAL_GIT_IDENTITY_NAME_LENGTH = 80

export class LocalGitIdentityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalGitIdentityError'
  }
}

export function sanitizeLocalGitIdentityName(raw: string): string {
  const cleaned = raw.replace(/[\r\n<>\0]/g, '').trim()
  if (!cleaned) {
    throw new LocalGitIdentityError('Git identity name cannot be empty.')
  }
  if (cleaned.length > MAX_LOCAL_GIT_IDENTITY_NAME_LENGTH) {
    throw new LocalGitIdentityError(
      `Git identity name must be at most ${MAX_LOCAL_GIT_IDENTITY_NAME_LENGTH} characters.`
    )
  }
  return cleaned
}

export function buildLocalGitIdentityEmail(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${slug || 'owner'}@localhost`
}

// Writes only to repo-local `.git/config` and refuses to overwrite an existing identity.
export async function setLocalGitIdentity(
  repoPath: string,
  rawName: string
): Promise<SetLocalGitIdentityResult> {
  const name = sanitizeLocalGitIdentityName(rawName)
  if (await hasGitCommitterIdentity(repoPath)) {
    throw new LocalGitIdentityError('Git identity is already configured for this repository.')
  }
  const email = buildLocalGitIdentityEmail(name)
  const setName = await runGitRaw(repoPath, ['config', '--local', '--', 'user.name', name])
  if (!setName.ok) {
    throw new Error(setName.stderr.trim() || 'Could not save local Git user.name.')
  }
  const setEmail = await runGitRaw(repoPath, ['config', '--local', '--', 'user.email', email])
  if (!setEmail.ok) {
    throw new Error(setEmail.stderr.trim() || 'Could not save local Git user.email.')
  }
  return { ok: true, name, email }
}
