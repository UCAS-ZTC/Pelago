import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0201_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.2.1',
  tag: 'v0.2.1',
  titleZh: '直接改你电脑上的文件，审批更少，成品自己送到你手上',
  titleZhHant: '直接改你電腦上的檔案，審批更少，成品自己送到你手上',
  titleEn: 'Your Own Files Changed in Place, Fewer Approvals & Finished Work That Comes to You',
  descriptionZh:
    '告诉员工文件在哪，它就在原文件上改，说“撤销”就恢复。看文件、算数不再问你。几个人一起做的活会自己收尾，把成品交给你。以前做的 PPT 打不开的问题也修好了。',
  descriptionZhHant:
    '告訴員工檔案在哪，它就在原檔案上改，說「撤銷」就恢復。看檔案、算數不再問你。幾個人一起做的活會自己收尾，把成品交給你。以前做的 PPT 打不開的問題也修好了。',
  descriptionEn:
    'Tell an employee where a file is and it changes that very file; say "undo that" and it is back. Looking and calculating no longer ask. Work shared by several people finishes by itself and comes to you. Decks that PowerPoint refused to open are fixed.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.2.1`,
  highlights: [
    {
      titleZh: '直接改你电脑上的文件，说“撤销”就恢复',
      titleZhHant: '直接改你電腦上的檔案，說「撤銷」就恢復',
      titleEn: 'Your own files changed in place, and "undo that" brings them back',
      summaryZh:
        '告诉员工文件在哪，它就在原文件上改，Word、Excel、PowerPoint 都行，没让改的地方原样不动。说“撤销”会恢复成改之前的那个文件。以前做的 PPT 用微软 PowerPoint 打不开的问题也修好了，旧文件让员工随便改一处就能打开。',
      summaryZhHant:
        '告訴員工檔案在哪，它就在原檔案上改，Word、Excel、PowerPoint 都行，沒讓改的地方原樣不動。說「撤銷」會恢復成改之前的那個檔案。以前做的 PPT 用微軟 PowerPoint 打不開的問題也修好了，舊檔案讓員工隨便改一處就能打開。',
      summaryEn:
        'Tell an employee where a file is and it changes that very file: Word, Excel or PowerPoint, with everything else left as it was. Say "undo that" and the earlier file is back. Decks that Microsoft PowerPoint refused to open are fixed too; any small change by an employee mends an old one.'
    },
    {
      titleZh: '审批又少了很多',
      titleZhHant: '審批又少了很多',
      titleEn: 'Far fewer approvals again',
      summaryZh:
        '查资料、看文件、算数、数字数、整理自己的文件都不再问你。你说出的位置直接就能看，别的位置批一次，这个对话里就不再问。发送、发布、付款、密码、删了找不回的事仍然每次都问。',
      summaryZhHant:
        '查資料、看檔案、算數、數字數、整理自己的檔案都不再問你。你說出的位置直接就能看，別的位置批一次，這個對話裡就不再問。發送、發布、付款、密碼、刪了找不回的事仍然每次都問。',
      summaryEn:
        'Looking things up, reading files, calculating, counting and tidying own files never ask. A place you name can be looked at right away; any other place needs one yes per chat. Sending, publishing, paying, passwords and deleting for good still ask every time.'
    },
    {
      titleZh: '一句话交代，成品自己送到你手上',
      titleZhHant: '一句話交代，成品自己送到你手上',
      titleEn: 'Say it once, and the finished work comes to you',
      summaryZh:
        '几个人一起做的活，数据只查一次，任务里提到的文件会跟着过去，谁先做完就先检查谁的。退回重做、有人暂停或者重启过，任务也能自己收尾。员工做大任务不再有步数限制，中断后会自己接着做。',
      summaryZhHant:
        '幾個人一起做的活，資料只查一次，任務裡提到的檔案會跟著過去，誰先做完就先檢查誰的。退回重做、有人暫停或者重新啟動過，任務也能自己收尾。員工做大任務不再有步數限制，中斷後會自己接著做。',
      summaryEn:
        'When several people share a job, data is gathered once, the files a task names come along, and whoever finishes first is checked first. Work sent back, a paused colleague or a restart no longer leaves a task hanging. Big jobs have no step limit, and interrupted work goes on by itself.'
    },
    {
      titleZh: '公司的工具，交一次就行',
      titleZhHant: '公司的工具，交一次就行',
      titleEn: 'Company tools: hand them over once',
      summaryZh:
        '把服务器登录信息、接口地址或工具配置贴进来，或者直接发给幕僚长，所有员工就都能用。密码在发出前就被收进保险库。所有工具在一张表里，看得到是否正常。',
      summaryZhHant:
        '把伺服器登入資訊、介面位址或工具設定貼進來，或者直接傳給幕僚長，所有員工就都能用。密碼在送出前就被收進保險庫。所有工具在一張表裡，看得到是否正常。',
      summaryEn:
        'Paste a server login, a web service or a tool setting, or simply send it to your chief employee, and everyone can use it. Passwords go into the vault before anything is sent. One table shows every tool and whether it works.'
    },
    {
      titleZh: '用什么程序都一样',
      titleZhHant: '用什麼程式都一樣',
      titleEn: 'The same whichever program an employee runs on',
      summaryZh:
        '员工用 Pelago 自带的、反重力（Antigravity）还是 Codex，能做的事、审批的规则和撤销都一致，Codex 也可以用你自己的密钥。员工就是你选的那个模型，不会悄悄换掉；你选的模型停用时会在聊天里说明。',
      summaryZhHant:
        '員工用 Pelago 自帶的、反重力（Antigravity）還是 Codex，能做的事、審批的規則和復原都一致，Codex 也可以用你自己的金鑰。員工就是你選的那個模型，不會悄悄換掉；你選的模型停用時會在聊天裡說明。',
      summaryEn:
        'Whether an employee runs on Pelago, Antigravity or Codex, what it can do, what it asks and how it undoes are the same, and Codex can use your own key. An employee is the model you chose and is never swapped silently; if that model is switched off, the chat says so.'
    }
  ]
}
