import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0125_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.25',
  tag: 'v0.1.25',
  titleZh: '新版 Windows 安装界面与异常恢复修复',
  titleZhHant: '新版 Windows 安裝介面與異常復原修正',
  titleEn: 'New Windows setup and recovery fixes',
  descriptionZh: '安装时可以查看当前步骤和耗时。升级会保留待审批事项，修复历史审批记录，并减少外部任务重复执行。全局记忆输入与公司宪章草稿现在使用系统密钥保护。',
  descriptionZhHant: '安裝時可以查看目前步驟和耗時。升級會保留待審批事項，修正歷史審批記錄，並減少外部工作重複執行。全域記憶輸入與公司憲章草稿現在使用系統金鑰保護。',
  descriptionEn: 'See the current step and elapsed time during setup. Updates preserve pending approvals, repair approval history and reduce duplicate external tasks. Global memory input and company charter drafts use OS-backed protection.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.25`,
  highlights: [
    {
      titleZh: '看得懂的安装进度',
      titleZhHant: '一目瞭然的安裝進度',
      titleEn: 'Follow setup as it happens',
      summaryZh: '帆船动画随系统动画偏好显示。安装窗口可移动和最小化，准备、文件写入与完成设置分别显示，静默更新不弹窗。',
      summaryZhHant: '帆船動畫遵循系統動畫偏好。安裝視窗可移動及最小化，分別顯示準備、檔案寫入與完成設定，靜默更新不彈窗。',
      summaryEn: 'The new sailing scene respects Windows animation preferences. Move or minimize the window as setup prepares, installs files and finishes. Silent updates stay silent.'
    },
    {
      titleZh: '中断后的审批、任务与草稿',
      titleZhHant: '中斷後的審批、工作與草稿',
      titleEn: 'Keep decisions and edits across restarts',
      summaryZh: '修复定时重复补跑、审批状态矛盾以及全局记忆输入/公司宪章草稿意外丢失（专题知识与部门记忆暂不支持跨重启草稿）。系统密钥不可用时请按提示手动保存。外部请求结果不明时，请先核对对端执行记录再重试。',
      summaryZhHant: '修正排程重複補跑、審批狀態矛盾以及全域記憶輸入/公司憲章草稿意外遺失（專題知識與部門記憶暫不支援跨重啟草稿）。系統金鑰無法使用時請依提示手動儲存。外部請求結果不明時，請先核對對端執行記錄再重試。',
      summaryEn: 'Fixes repeated catch-up runs, inconsistent approval states and lost global memory input / company charter drafts (topic and department editors do not yet persist drafts across restarts). Save manually if the OS key store is unavailable. Check the remote task before retrying an unconfirmed submission.'
    }
  ]
}
