import type { CopyTranslate } from '../i18n/english-translate'
import type { Repo } from './repo-types'

export function getRepoKind(repo: Pick<Repo, 'kind'>): 'git' | 'folder' {
  return repo.kind === 'folder' ? 'folder' : 'git'
}

export function isFolderRepo(repo: Pick<Repo, 'kind'>): boolean {
  return getRepoKind(repo) === 'folder'
}

export function isGitRepoKind(repo: Pick<Repo, 'kind'>): boolean {
  return getRepoKind(repo) === 'git'
}

export function getRepoKindLabel(repo: Pick<Repo, 'kind'>, t?: CopyTranslate): string {
  if (isFolderRepo(repo)) {
    return t ? t('pelago.repoKind.folder', 'Folder') : 'Folder'
  }
  return t ? t('pelago.repoKind.git', 'Git') : 'Git'
}

export function getLocalizedRepoKindLabel(repo: Pick<Repo, 'kind'>, t: CopyTranslate): string {
  return getRepoKindLabel(repo, t)
}
