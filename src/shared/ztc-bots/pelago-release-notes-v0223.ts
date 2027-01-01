import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0223_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.2.23',
  tag: 'v0.2.23',
  titleZh: '首页三张卡，审批只问五种事',
  titleZhHant: '首頁三張卡，審批只問五種事',
  titleEn: 'Home in Three Cards, Approvals for Five Things',
  descriptionZh:
    '新的首页，更少的审批，工具不可用时说明原因，并修复两处安全问题。',
  descriptionZhHant:
    '新的首頁，更少的審批，工具不可用時說明原因，並修復兩處安全問題。',
  descriptionEn:
    'A new home page, fewer approvals, reasons for unavailable tools, and two security fixes.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.2.23`,
  highlights: [
    {
      titleZh: '首页改为三张卡',
      titleZhHant: '首頁改為三張卡',
      titleEn: 'Home is three cards',
      summaryZh:
        '等我拍板、昨天至今、花费与异常。派活的输入条浮在底部，可拖动；任务交回时提醒一次，可直接验收。',
      summaryZhHant:
        '等我拍板、昨天至今、花費與異常。派活的輸入條浮在底部，可拖動；任務交回時提醒一次，可直接驗收。',
      summaryEn:
        'What needs your decision, results since yesterday, and spending. The bar for giving work floats at the bottom and can be moved. You are told once when a task is handed in.'
    },
    {
      titleZh: '审批只问五种事',
      titleZhHant: '審批只問五種事',
      titleEn: 'Approvals ask about five things',
      summaryZh:
        '对外发布、花钱、删改别人的东西、改服务器或系统、使用没有分配的工具或权限。你明确要求过的事不再问，网页上的付款每次都问。',
      summaryZhHant:
        '對外發布、花錢、刪改別人的東西、改伺服器或系統、使用沒有分配的工具或權限。你明確要求過的事不再問，網頁上的付款每次都問。',
      summaryEn:
        'Publishing, spending, changing what belongs to others, servers and system settings, and tools or rights that were not given. What you clearly asked for is not asked again; payments on web pages always are.'
    },
    {
      titleZh: '工具不可用时说明原因',
      titleZhHant: '工具不可用時說明原因',
      titleEn: 'Unavailable tools say why',
      summaryZh:
        '需要登录的给出登录按钮，登录后员工接着做。启动慢的工具稍后自动接上。',
      summaryZhHant:
        '需要登入的給出登入按鈕，登入後員工接著做。啟動慢的工具稍後自動接上。',
      summaryEn:
        'A tool that needs a sign-in shows a button, and the employee goes on afterwards. Slow tools join by themselves.'
    },
    {
      titleZh: '同事的回复引用在提问处',
      titleZhHant: '同事的回覆引用在提問處',
      titleEn: 'Replies are quoted where they were asked for',
      summaryZh:
        '员工之间问答不再分成两条消息。员工的聊天单独成页，七天无人使用的自动归档。',
      summaryZhHant:
        '員工之間問答不再分成兩則訊息。員工的聊天單獨成頁，七天無人使用的自動封存。',
      summaryEn:
        'A question between employees and its answer stay together. Chats have a page of their own, and idle finished ones are archived after seven days.'
    },
    {
      titleZh: '安全修复',
      titleZhHant: '安全修復',
      titleEn: 'Security fixes',
      summaryZh:
        '员工不能再借 sqlite3 命令读写本机其他文件；升级了有已知漏洞的网络组件。',
      summaryZhHant:
        '員工不能再借 sqlite3 命令讀寫本機其他檔案；升級了有已知漏洞的網路元件。',
      summaryEn:
        'Employees can no longer reach other files on this computer through sqlite3, and network components with known vulnerabilities are updated.'
    }
  ]
}
