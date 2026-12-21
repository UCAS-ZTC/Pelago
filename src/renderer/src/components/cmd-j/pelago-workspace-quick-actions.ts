// Cmd+K / Cmd+J quick actions for Cursor-style Local & Remote workspace opening/creation.
import { FolderOpen, FolderPlus, Globe, Server, type LucideIcon } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { CmdJQuickAction } from './quick-actions'

function makeHubAction(
  id: string,
  kind: 'open' | 'create' | 'clone' | 'remote',
  titleKey: string,
  titleDefault: string,
  descKey: string,
  descDefault: string,
  icon: LucideIcon,
  keywords: string
): CmdJQuickAction {
  return {
    id,
    kind: 'action',
    title: translate(titleKey, titleDefault),
    description: translate(descKey, descDefault),
    icon,
    verbKeywords: keywords.split(' '),
    isAvailable: () => ({ available: true }),
    run: async () => {
      const state = useAppStore.getState()
      state.openModal('add-repo', {
        entryRequest: {
          id: Date.now(),
          kind,
          hostId: state.activeWorkspaceExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
        }
      })
      return { status: 'ok' }
    }
  }
}

export function getPelagoWorkspaceQuickActions(): CmdJQuickAction[] {
  return [
    makeHubAction(
      'pelago-open-folder',
      'open',
      'pelago.workspaceHub.cmdOpenFolderTitle',
      'Open Folder / Project',
      'pelago.workspaceHub.cmdOpenFolderDesc',
      'Open a local Git repo or folder, or switch to Remote / Online workspaces.',
      FolderOpen,
      'open folder project workspace local 打开 文件夹 项目 工作区 開啟 資料夾 專案'
    ),
    makeHubAction(
      'pelago-new-local-project',
      'create',
      'pelago.workspaceHub.cmdNewProjectTitle',
      'New Local Folder / Project',
      'pelago.workspaceHub.cmdNewProjectDesc',
      'Create a new Git repository or plain local workspace folder.',
      FolderPlus,
      'new create folder project local 新建 创建 文件夹 项目 建立 資料夾'
    ),
    makeHubAction(
      'pelago-clone-repo',
      'clone',
      'pelago.workspaceHub.cmdCloneTitle',
      'Clone Repository from URL',
      'pelago.workspaceHub.cmdCloneDesc',
      'Clone a remote Git repository into a local or remote server folder.',
      Globe,
      'clone git repo url remote 克隆 仓库 遠端 儲存庫'
    ),
    makeHubAction(
      'pelago-connect-remote',
      'remote',
      'pelago.workspaceHub.cmdRemoteTitle',
      'Connect Remote (SSH / Server)',
      'pelago.workspaceHub.cmdRemoteDesc',
      'Connect an SSH host, remote Pelago server, or WSL 2 distro.',
      Server,
      'remote ssh server wsl online connect 远程 连接 主机 线上 遠端 連線'
    )
  ]
}
