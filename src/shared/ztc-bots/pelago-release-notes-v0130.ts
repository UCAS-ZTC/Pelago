import { PELAGO_RELEASES_URL, type PelagoReleaseNoteEntry } from './pelago-release-notes-archive'

export const PELAGO_V0130_RELEASE_NOTE: PelagoReleaseNoteEntry = {
  version: '0.1.30',
  tag: 'v0.1.30',
  titleZh: '第二波架构补全收官：全协议凭据代理、受控内置浏览器、IM 深度加固与手机语音指挥',
  titleZhHant: '第二波架構補全收官：全協議憑證代理、受控內建瀏覽器、IM 深度加固與手機語音指揮',
  titleEn:
    'Wave 2 Complete: Full-Protocol Credential Proxy, Controlled Built-In Browser, IM Hardening & Mobile Voice Commands',
  descriptionZh:
    '完整交付第二波三大核心里程碑（R2-1 ～ R2-3）及 12 项前序深度加固：凭据零明文代理支持 OAuth2/双秘密/文件上传下载/GraphQL 与一键测活；内置员工配备隔离受控浏览器穿透影子 DOM/同源 iframe/新标签页并支持对话内一键接管登录；IM 指挥桥新增飞书/Telegram 一键权限诊断、压缩 Office/PDF/图片真解压密文查杀审计与手机语音远程派单闭环。',
  descriptionZhHant:
    '完整交付第二波三大核心里程碑（R2-1 ～ R2-3）及 12 項前序深度加固：憑證零明文代理支援 OAuth2／雙秘密／檔案上傳下載／GraphQL 與一鍵測活；內建員工配備隔離受控瀏覽器穿透影子 DOM／同源 iframe／新分頁並支援對話內一鍵接管登入；IM 指揮橋新增飛書／Telegram 一鍵權限診斷、壓縮 Office／PDF／圖片真解壓密文查殺稽核與手機語音遠端派單閉環。',
  descriptionEn:
    'Completes all three Wave 2 milestones (R2-1 through R2-3) plus 12 retrospective hardening upgrades: full-protocol zero-plaintext Credential Vault proxy (OAuth2, dual secrets, multipart/binary I/O, GraphQL, live connectivity tests); isolated Controlled Built-In Browser with open Shadow DOM, same-origin iframe, popup following, and 1-click chat login takeover; and IM Bridge protocol diagnostics, compressed Office/PDF/image secret-leak interception with audit trails, and end-to-end mobile voice commands.',
  releaseNotesUrl: `${PELAGO_RELEASES_URL}/tag/v0.1.30`,
  highlights: [
    {
      titleZh: '全协议零明文凭据代理与一键连通性测活（R2-1）',
      titleZhHant: '全協議零明文憑證代理與一鍵連通性測活（R2-1）',
      titleEn: 'Full-protocol Credential Vault proxy & live connectivity tests',
      summaryZh:
        '支持 OAuth2 自动换取与令牌轮换持久化、双秘密组合、多段文件上传、二进制下载归档、白名单重定向与 GraphQL；提供主流企业服务预设与一键在线测活，全程零明文暴露密钥。',
      summaryZhHant:
        '支援 OAuth2 自動換取與權杖輪換持久化、雙秘密組合、多段檔案上傳、二進位下載歸檔、白名單重新導向與 GraphQL；提供主流企業服務預設與一鍵線上測活，全程零明文暴露金鑰。',
      summaryEn:
        'Adds OAuth2 token exchange/rotation persistence, dual-secret signing, multipart uploads, binary downloads, allowlisted redirects, GraphQL support, provider presets, and 1-click connectivity probes without ever exposing raw secrets.'
    },
    {
      titleZh: '受控内置浏览器自动化与对话内一键接管登录（R2-2）',
      titleZhHant: '受控內建瀏覽器自動化與對話內一鍵接管登入（R2-2）',
      titleEn: 'Isolated Controlled Built-In Browser & 1-click owner login takeover',
      summaryZh:
        '在独立隔离沙箱中打通复杂企业后台（开放 Shadow DOM、同源 iframe 填表提交、富文本与新标签页跟随）与多模态视觉截图核验；遇登录墙在对话下方直出「打开受控浏览器由我登录」横幅，严守模式 C 写操作审批与审计留痕。',
      summaryZhHant:
        '在獨立隔離沙箱中打通複雜企業後台（開放 Shadow DOM、同源 iframe 填表提交、富文字與新分頁跟隨）與多模態視覺截圖核驗；遇登入牆於對話下方直出「開啟受控瀏覽器由我登入」橫幅，嚴守模式 C 寫入審批與稽核留痕。',
      summaryEn:
        'Automates authenticated internal portals in an isolated browser partition across open Shadow DOM, same-origin iframes, rich text editors, and target="_blank" popups with multimodal visual verification, inline 1-click owner login banners, Mode C write approvals, and audit trails.'
    },
    {
      titleZh: 'IM 一键自检、压缩文档真解压扫密与手机语音指挥（R2-3）',
      titleZhHant: 'IM 一鍵自檢、壓縮文件真解壓掃密與手機語音指揮（R2-3）',
      titleEn: 'IM protocol diagnostics, compressed doc secret scanning & mobile voice commands',
      summaryZh:
        '飞书/Telegram 新增实时权限与连接一键自检（标出缺失权限与后台入口）、慢回调报错回执、卡片纯文本降级与指令菜单同步徽章；出站 Word/Excel/PPT/PDF/图片真解压查杀跨标签与压缩流密文并写入治理审计；手机私聊发语音自动转写回显、保留桌面气泡语音标注并直驱员工执行。',
      summaryZhHant:
        '飛書／Telegram 新增即時權限與連線一鍵自檢（標出缺失權限與後台入口）、慢回呼報錯回執、卡片純文字降級與指令選單同步徽章；出站 Word／Excel／PPT／PDF／圖片真解壓查殺跨標籤與壓縮流密文並寫入治理稽核；手機私聊發語音自動轉寫回顯、保留桌面氣泡語音標註並直驅員工執行。',
      summaryEn:
        'Adds live Feishu/Telegram diagnostics (highlighting missing scopes with direct console links), late-callback error notices, card-to-text fallback, and Telegram command-menu telemetry; decompresses outbound Office/PDF/image files to block split or compressed vault secrets with governance audit trails; and enables mobile voice commands with instant transcript echo and desktop voice badges.'
    }
  ]
}
