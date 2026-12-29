import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0200_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.2.0',
  tag: 'v0.2.0',
  titleZh: '审批少了很多，一句话建好工作流程，界面换成大白话',
  titleZhHant: '審批少了很多，一句話建好工作流程，介面換成白話',
  titleEn: 'Far Fewer Approvals, Workflows From One Sentence & Everyday Words Throughout',
  descriptionZh:
    '查看资料、读文件不再问你，同一件事只出一张审批单，部门主管也能批。告诉员工你想要什么，它就能建好工作流程并定时运行。员工可以直接写出 Word 和 Excel 文件。汇报和系统提醒不再显示成你说的话。整个界面换成了大白话。原来的员工、聊天、任务和设置都会保留。',
  descriptionZhHant:
    '查看資料、讀檔案不再問你，同一件事只出一張審批單，部門主管也能批。告訴員工你想要什麼，它就能建好工作流程並定時執行。員工可以直接寫出 Word 和 Excel 檔案。回報和系統提醒不再顯示成你說的話。整個介面換成了白話。原來的員工、聊天、任務和設定都會保留。',
  descriptionEn:
    'Looking things up and reading files no longer asks you, one matter needs one answer, and department heads can approve too. Tell an employee what you want and it builds the workflow and runs it on time. Employees write Word and Excel files directly. Reports and system notes no longer appear as your own words. Texts are rewritten in everyday words. Your employees, chats, tasks and settings stay as they are.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.2.0`,
  highlights: [
    {
      titleZh: '审批少了很多，主管也能批',
      titleZhHant: '審批少了很多，主管也能批',
      titleEn: 'Far fewer approvals, and managers can approve',
      summaryZh:
        '查看资料、读文件、看帮助都不再问你。同一件事只出一张审批单，写明谁要做什么、为什么。部门主管能批自己下属的申请，处理不了才转给你。你亲口要的提醒、规则和流程直接做好。新安装时，员工运行命令前会先问你；升级的用户保持原来的选择。',
      summaryZhHant:
        '查看資料、讀檔案、看說明都不再問你。同一件事只出一張審批單，寫明誰要做什麼、為什麼。部門主管能批自己下屬的申請，處理不了才轉給你。你親口要的提醒、規則和流程直接做好。新安裝時，員工執行命令前會先問你；升級的使用者保持原來的選擇。',
      summaryEn:
        'Looking things up, reading files and reading help never ask. One matter needs one answer, and the card says who wants to do what and why. A department head can approve what their own people ask for, and passes on what they cannot decide. Reminders, rules and workflows you ask for in a chat are simply made. A new installation asks before employees run commands; if you update, your choice stays.'
    },
    {
      titleZh: '一句话建好工作流程，自动运行的事都在一处',
      titleZhHant: '一句話建好工作流程，自動執行的事都在一處',
      titleEn: 'Workflows from one sentence, and one place for everything that runs by itself',
      summaryZh:
        '告诉员工你想要什么，它就会建好流程：谁来做、谁检查、不合格最多重做几次，还能定时运行并把结果告诉你。定时任务、工作流程、事件规则和一次性提醒都在“自动化”里，用一个按钮新建。',
      summaryZhHant:
        '告訴員工你想要什麼，它就會建好流程：誰來做、誰檢查、不合格最多重做幾次，還能定時執行並把結果告訴你。定時任務、工作流程、事件規則和一次性提醒都在「自動化」裡，用一個按鈕新建。',
      summaryEn:
        'Tell an employee what you want and it builds the workflow: who does what, who checks, and how often to redo a step. It can run it on a schedule and tell you the result. Scheduled tasks, workflows, event rules and one-time reminders are all under Automations, with one button to add any of them.'
    },
    {
      titleZh: '直接写出 Word 和 Excel，代码改动点一下就采用',
      titleZhHant: '直接寫出 Word 和 Excel，程式碼改動點一下就採用',
      titleEn: 'Word and Excel files directly, and code changes used with one click',
      summaryZh:
        '员工不需要任何额外软件就能写 Word 文档和 Excel 表格，公式会先检查再计算，改错了可以撤销。员工改完代码后，在任务或流程里点一下就能放进你的项目。',
      summaryZhHant:
        '員工不需要任何額外軟體就能寫 Word 文件和 Excel 表格，公式會先檢查再計算，改錯了可以復原。員工改完程式碼後，在任務或流程裡點一下就能放進你的專案。',
      summaryEn:
        'Employees write Word documents and Excel sheets without any extra software; formulas are checked and calculated, and a wrong change can be undone. When an employee has changed code, one click in the task or workflow brings it into your project.'
    },
    {
      titleZh: '聊天更可信，让它忘记就真的忘记',
      titleZhHant: '聊天更可信，讓它忘記就真的忘記',
      titleEn: 'Chats you can trust, and forgetting that lasts',
      summaryZh:
        '员工的汇报和系统提醒不再显示成你说的话。连接断开时，如果还没有显示回答，会自动重来；按下停止，模型那边也真的停下。你要求删掉的记忆不会再被写回来。',
      summaryZhHant:
        '員工的回報和系統提醒不再顯示成你說的話。連線中斷時，如果還沒有顯示回答，會自動重來；按下停止，模型那邊也真的停下。你要求刪掉的記憶不會再被寫回來。',
      summaryEn:
        'Reports from employees and system notes no longer appear as your own words. If the connection breaks before any answer is shown, the request starts again by itself, and Stop now really stops the model. A memory you asked to remove is not written back.'
    },
    {
      titleZh: '第一次使用更顺，整个界面说大白话',
      titleZhHant: '第一次使用更順，整個介面說白話',
      titleEn: 'An easier start, and everyday words throughout',
      summaryZh:
        '常见的 AI 服务排在前面，招聘窗口只问名字、职责和部门，员工默认显示招聘时选的图片。首页会显示员工的建议，点一下就能让它去做。各页面去掉了英文、编号和只有开发者才懂的说法。暂时不能在远程 Mac 上工作；使用 Claude、Codex 等外部程序的员工这一版没有专门测试。',
      summaryZhHant:
        '常見的 AI 服務排在前面，招聘視窗只問名字、職責和部門，員工預設顯示招聘時選的圖片。首頁會顯示員工的建議，點一下就能讓它去做。各頁面去掉了英文、編號和只有開發者才懂的說法。暫時不能在遠端 Mac 上工作；使用 Claude、Codex 等外部程式的員工這一版沒有專門測試。',
      summaryEn:
        'Common AI services come first, hiring asks only for a name, a job and a department, and employees show the picture you chose. Home shows what employees suggest, and one click lets them do it. Codes, numbers and developer terms are gone from the pages. Working on a remote Mac is not possible for now, and employees that run on other programs such as Claude or Codex were not specially tested in this version.'
    }
  ]
}
