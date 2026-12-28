import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0139_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.39',
  tag: 'v0.1.39',
  titleZh: '修复升级后无法派活，审批按事项进行，定时任务失败有人跟进',
  titleZhHant: '修復升級後無法派工，審批按事項進行，定時任務失敗有人跟進',
  titleEn: 'Delegation Works Again After Upgrading, Approvals per Matter & Followed-Up Scheduled Tasks',
  descriptionZh:
    '修复从 v0.1.37 或更早版本升级后派活、汇报和验收全部报错的问题；员工读写普通文件不再逐次请示，需要审批时一件事只问一次，并用大白话说明谁要做什么；下属汇报后上级会被叫醒；定时任务失败会显示在首页，也可以交给指定员工排查，并记录真实原因与花费；写入共享大脑前先检查密钥。',
  descriptionZhHant:
    '修復從 v0.1.37 或更早版本升級後派工、回報和驗收全部報錯的問題；員工讀寫普通檔案不再逐次請示，需要審批時一件事只問一次，並用白話說明誰要做什麼；下屬回報後上級會被叫醒；定時任務失敗會顯示在首頁，也可以交給指定員工排查，並記錄真實原因與花費；寫入共享大腦前先檢查金鑰。',
  descriptionEn:
    'Fixes delegation, reports and reviews failing for everyone who upgraded from v0.1.37 or earlier. Employees no longer ask before each ordinary read or write; when approval is needed, one answer covers the whole matter and the card says in plain words who wants to do what. Managers are woken when a report arrives. Failed scheduled tasks are shown on the home page and go to the employee you choose, with the real reason and the cost. Shared Brain writes are checked for secrets first.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.39`,
  highlights: [
    {
      titleZh: '第一次使用更容易，定时任务一眼就能找到',
      titleZhHant: '第一次使用更容易，定時任務一眼就能找到',
      titleEn: 'Easier first use, and scheduled tasks are easy to find',
      summaryZh:
        '首页会提示怎么接入 AI 模型，并给出创建密钥的网页链接；填好后立即检查能不能用，不能用时说明原因，改好保存就会重新检查。各页面的说明换成了大白话，“bot”统一叫“员工”。左侧“自动化”打开的就是定时任务，新建时默认交给员工，并有早上的待办清单、每日资讯简报、每周工作总结和整理文件四个模板。',
      summaryZhHant:
        '首頁會提示怎麼接入 AI 模型，並給出建立金鑰的網頁連結；填好後立即檢查能不能用，不能用時說明原因，改好儲存就會重新檢查。各頁面的說明換成了白話，「bot」統一叫「員工」。左側「自動化」打開的就是定時任務，新建時預設交給員工，並有早上的待辦清單、每日資訊簡報、每週工作總結和整理檔案四個範本。',
      summaryEn:
        'Home shows how to connect an AI model, with a link to the page where you create a key. The key is checked at once, and if it does not work you are told why and can correct it on the spot. Page texts are rewritten in plain words. Automations now opens scheduled tasks. A new task goes to an employee by default, with four templates: morning to-do list, daily news, weekly summary and tidying files.'
    },
    {
      titleZh: '升级后派活恢复正常，汇报会送达上级',
      titleZhHant: '升級後派工恢復正常，回報會送達上級',
      titleEn: 'Delegation works after upgrading, and reports reach the manager',
      summaryZh:
        '首次启动会自动升级组织数据库，不再出现 no such column: revision_history_json；之前派活失败留下的记录会标为停滞，不会自动重跑。下属汇报后上级会被叫醒并继续验收，汇报可以附带共享交付目录里的文件。',
      summaryZhHant:
        '首次啟動會自動升級組織資料庫，不再出現 no such column: revision_history_json；之前派工失敗留下的記錄會標為停滯，不會自動重跑。下屬回報後上級會被叫醒並繼續驗收，回報可以附帶共享交付目錄裡的檔案。',
      summaryEn:
        'The organisation database is upgraded on first start, so "no such column: revision_history_json" is gone. Records left by failed attempts are marked stalled and are not run again. A manager is woken when a subordinate reports and can review at once, and reports can attach files from the shared deliverables folder.'
    },
    {
      titleZh: '审批按事项，不再一步一问',
      titleZhHant: '審批按事項，不再一步一問',
      titleEn: 'One approval per matter instead of one per step',
      summaryZh:
        '读写普通文件不需要审批，密钥、凭据和其他员工的私人目录仍受保护。需要审批时，卡片会写明谁要做什么、为什么，同一件事只需同意一次；识别到删除、发布、联网这类操作仍会单独问你。审批卡片直接出现在聊天里，当场就能同意或拒绝。聊天权限为“完全访问”时，执行命令和使用外部工具不会询问。',
      summaryZhHant:
        '讀寫普通檔案不需要審批，金鑰、憑證和其他員工的私人目錄仍受保護。需要審批時，卡片會寫明誰要做什麼、為什麼，同一件事只需同意一次；識別到刪除、發布、連網這類操作仍會單獨問你。審批卡片直接出現在聊天裡，當場就能同意或拒絕。聊天權限為「完整存取權」時，執行命令和使用外部工具不會詢問。',
      summaryEn:
        'Ordinary reads and writes need no approval; keys, credentials and other employees\u2019 private folders stay protected. When approval is needed, the card says who wants to do what and why, and one answer covers the matter, except commands recognised as deleting, publishing or using the network. The card appears in the chat, so you can answer on the spot. With chat permission set to full access, commands and external tools run without asking.'
    },
    {
      titleZh: '定时任务失败有人排查，花费看得见',
      titleZhHant: '定時任務失敗有人排查，花費看得見',
      titleEn: 'Failed scheduled tasks are followed up, and costs are visible',
      summaryZh:
        '定时任务没有完成时，首页会直接告诉你是哪一个、为什么。可以一键设置由哪位员工排查失败，失败原因按实际错误记录，不会循环触发。关机期间错过的定时任务会错开补跑，每次运行都记录用量和估算费用。',
      summaryZhHant:
        '定時任務沒有完成時，首頁會直接告訴你是哪一個、為什麼。可以一鍵設定由哪位員工排查失敗，失敗原因按實際錯誤記錄，不會循環觸發。關機期間錯過的定時任務會錯開補跑，每次執行都記錄用量和估算費用。',
      summaryEn:
        'The home page tells you which scheduled task did not finish, and why. Choose with one click which employee looks into failures. The real error is recorded, and a failure does not trigger itself again. Scheduled tasks missed while Pelago was closed are run one after another, and every run records its usage and estimated cost.'
    },
    {
      titleZh: '模型不稳定时说清楚，共享大脑先查密钥',
      titleZhHant: '模型不穩定時說清楚，共享大腦先查金鑰',
      titleEn: 'Clear notices when a model is unstable, and secret checks for Shared Brain',
      summaryZh:
        '模型中途断开会自动重试，换用其他模型回答时会说明；切换模型后若有聊天没跟上，会指出是哪些并可单独重试；自动摘要没有保存时会提醒。写入共享大脑和部门记忆前会检查密钥，发现后拒绝写入。',
      summaryZhHant:
        '模型中途斷開會自動重試，換用其他模型回答時會說明；切換模型後若有聊天沒跟上，會指出是哪些並可單獨重試；自動摘要沒有儲存時會提醒。寫入共享大腦和部門記憶前會檢查金鑰，發現後拒絕寫入。',
      summaryEn:
        'A dropped model call is retried, and the chat says when another model answers. After a model switch, chats that did not follow are named and can be retried one by one. You are told when an automatic summary was not saved. Writes to Shared Brain and department memory are refused if they contain a secret.'
    }
  ]
}
