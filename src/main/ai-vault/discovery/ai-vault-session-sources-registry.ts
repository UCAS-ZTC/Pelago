// Zero-dependency registry so runtime construction and lazy IPC registration can configure
// AI Vault session sources without eagerly importing scanner modules at startup.
import type { PelagoAgentVisibilitySettings } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'

export type AiVaultSessionSources = {
  getAdditionalCodexHomePaths?: () => readonly string[]
  getFolderWorkspacePathsById?: () => Readonly<Record<string, string>>
  getAgentVisibilitySettings?: () => PelagoAgentVisibilitySettings | null | undefined
}

let sources: AiVaultSessionSources = {}

export function configureAiVaultSessionSources(next: AiVaultSessionSources): void {
  sources = {
    ...sources,
    ...next,
    ...(next.getAgentVisibilitySettings === undefined && sources.getAgentVisibilitySettings
      ? { getAgentVisibilitySettings: sources.getAgentVisibilitySettings }
      : {})
  }
}

export function getAiVaultSessionSources(): AiVaultSessionSources {
  return sources
}

export function resetAiVaultSessionSourcesForTests(): void {
  sources = {}
}

export function folderWorkspacePathsFromList(
  workspaces: readonly { id: string; folderPath: string }[]
): Record<string, string> {
  const paths: Record<string, string> = {}
  for (const workspace of workspaces) {
    if (!workspace.folderPath) {
      continue
    }
    paths[workspace.id] = workspace.folderPath
    paths[`folder:${workspace.id}`] = workspace.folderPath
  }
  return paths
}

export function configureRuntimeAiVaultSessionSources(
  store: {
    getFolderWorkspaces?: () => readonly { id: string; folderPath: string }[]
    getSettings?: () => PelagoAgentVisibilitySettings | null | undefined
  } | null,
  getAdditionalCodexHomePaths?: () => readonly string[]
): void {
  const getFolderWorkspacePathsById = store?.getFolderWorkspaces
    ? () => folderWorkspacePathsFromList(store.getFolderWorkspaces?.() ?? [])
    : undefined
  const getAgentVisibilitySettings = store?.getSettings ? () => store.getSettings?.() : undefined
  if (getAdditionalCodexHomePaths || getFolderWorkspacePathsById || getAgentVisibilitySettings) {
    configureAiVaultSessionSources({
      getAdditionalCodexHomePaths,
      getFolderWorkspacePathsById,
      getAgentVisibilitySettings
    })
  }
}
