// Trilingual ('en' | 'zh' | 'zh-Hant') copy helpers for Feishu & Telegram live diagnostic reports.
import type { ImBridgeLocale } from './im-bridge-i18n'

export type ImDiagnosticsCopy = {
  feishuMissingCredsSummary: string
  feishuMissingCredsDetail: string
  telegramMissingTokenSummary: string
  telegramMissingTokenDetail: string
  checkCredentials: string
  checkBotCapability: string
  checkImScopes: string
  checkWsConnection: string
  checkOwnerPairing: string
  checkBotToken: string
  checkWebhook: string
  checkCommandsSync: string
  feishuBotInactive: (status: number) => string
  feishuBotActive: (name: string) => string
  feishuBotReachable: string
  feishuImScopesPass: (scopes: string) => string
  feishuImScopesUnpairedWarn: (scopes: string) => string
  feishuWsReady: (serviceId: number) => string
  feishuPairedDetail: (owner: string, scopes: string) => string
  feishuUnpairedDetail: (scopes: string) => string
  feishuMissingScopesSummary: (scopes: string) => string
  feishuFailedSummary: string
  feishuHealthyPaired: string
  feishuHealthyUnpaired: string
  telegramTokenVerified: (identity: string | undefined, id: number) => string
  telegramWebhookConflict: (url: string) => string
  telegramWebhookClear: string
  telegramCommandsSynced: (count: number) => string
  telegramCommandsPresent: (count: number) => string
  telegramCommandsMissing: (count: number) => string
  telegramCommandsDrift: (missing: string) => string
  telegramPairedDetail: (owner: string) => string
  telegramUnpairedDetail: string
  telegramFailedSummary: string
  telegramHealthyPaired: string
  telegramHealthyUnpaired: string
}

const DIAG_COPY: Record<ImBridgeLocale, ImDiagnosticsCopy> = {
  en: {
    feishuMissingCredsSummary: 'Feishu App ID and App Secret must be saved before running diagnostics.',
    feishuMissingCredsDetail: 'Missing Feishu App ID or App Secret.',
    telegramMissingTokenSummary: 'Telegram Bot Token must be saved before running diagnostics.',
    telegramMissingTokenDetail: 'Missing Telegram Bot Token.',
    checkCredentials: 'App credentials & tenant token',
    checkBotCapability: 'Bot capability & status',
    checkImScopes: 'IM messaging & resource scopes',
    checkWsConnection: 'WebSocket long connection',
    checkOwnerPairing: 'Owner DM pairing & required scopes',
    checkBotToken: 'Bot token & identity',
    checkWebhook: 'Polling vs. webhook conflict',
    checkCommandsSync: 'Slash command menu sync',
    feishuBotInactive: (s) => `Bot is not active (activate_status=${s}). Enable Bot capability and publish a version in Feishu Console.`,
    feishuBotActive: (name) => `Bot active: ${name}`,
    feishuBotReachable: 'Bot endpoint reachable.',
    feishuImScopesPass: (sc) => `IM API reachable. Send/resource scopes (${sc}) are verified on owner DM delivery.`,
    feishuImScopesUnpairedWarn: (sc) => `IM read check passed, but send/resource scopes (${sc}) cannot be fully verified until paired with an owner DM.`,
    feishuWsReady: (sid) => `Service #${sid} ready (no public webhook needed).`,
    feishuPairedDetail: (o, sc) => `Paired to ${o}. Required scopes: ${sc}.`,
    feishuUnpairedDetail: (sc) => `Not paired yet. Generate a pairing code and ensure scopes are published: ${sc}.`,
    feishuMissingScopesSummary: (sc) => `Missing Feishu scopes: ${sc}`,
    feishuFailedSummary: 'Feishu diagnostic checks failed.',
    feishuHealthyPaired: 'Feishu credentials, bot capability, and long connection are healthy.',
    feishuHealthyUnpaired: 'Feishu connection is healthy; complete owner DM pairing to start remote control.',
    telegramTokenVerified: (id, num) => (id ? `Verified as ${id} (id ${num}).` : `Verified (id ${num}).`),
    telegramWebhookConflict: (url) => `An external webhook is active (${url}). Pelago clears it on connect, or delete it if another bot server is running.`,
    telegramWebhookClear: 'No conflicting webhook active; long-polling is clear.',
    telegramCommandsSynced: (n) => `Registered ${n} bot commands.`,
    telegramCommandsPresent: (n) => `${n} bot commands currently registered on Telegram.`,
    telegramCommandsMissing: (n) => `Only ${n} commands registered on Telegram; enable the channel to sync the full command menu.`,
    telegramCommandsDrift: (missing) => `Telegram command menu is out of sync (missing or outdated: ${missing}). Enable the channel to sync the full command menu.`,
    telegramPairedDetail: (o) => `Paired to ${o}.`,
    telegramUnpairedDetail: 'Not paired yet. Generate a pairing code and send /pair <code> in a private chat.',
    telegramFailedSummary: 'Telegram diagnostic checks failed.',
    telegramHealthyPaired: 'Telegram token, polling mode, and command menu are healthy.',
    telegramHealthyUnpaired: 'Telegram bot is healthy; pair your private chat to start remote control.'
  },
  zh: {
    feishuMissingCredsSummary: '请先保存飞书 App ID 和 App Secret 后再运行一键自检。',
    feishuMissingCredsDetail: '缺少飞书 App ID 或 App Secret。',
    telegramMissingTokenSummary: '请先保存 Telegram Bot Token 后再运行一键自检。',
    telegramMissingTokenDetail: '缺少 Telegram Bot Token。',
    checkCredentials: '应用凭证与租户令牌',
    checkBotCapability: '机器人能力与状态',
    checkImScopes: 'IM 消息与媒体权限实测',
    checkWsConnection: 'WebSocket 长连接通道',
    checkOwnerPairing: '所有者私聊配对与必备权限',
    checkBotToken: 'Bot Token 与身份验证',
    checkWebhook: '长轮询与 Webhook 冲突检测',
    checkCommandsSync: '斜杠指令菜单同步',
    feishuBotInactive: (s) => `机器人尚未启用（activate_status=${s}）。请在飞书开发者后台开启机器人能力并发布应用版本。`,
    feishuBotActive: (name) => `机器人已启用：${name}`,
    feishuBotReachable: '机器人接口可达。',
    feishuImScopesPass: (sc) => `IM 会话接口权限已通过；发送与媒体下载权限（${sc}）将在私聊收发时进一步校验。`,
    feishuImScopesUnpairedWarn: (sc) => `IM 基础接口可达，但发送与媒体权限（${sc}）需完成所有者私聊配对后才能完整验证。`,
    feishuWsReady: (sid) => `长连接服务 #${sid} 就绪（无需公网 Webhook）。`,
    feishuPairedDetail: (o, sc) => `已配对所有者：${o}。必备权限：${sc}。`,
    feishuUnpairedDetail: (sc) => `尚未配对所有者私聊。请生成配对码并确保已发布权限：${sc}。`,
    feishuMissingScopesSummary: (sc) => `缺少飞书应用权限：${sc}`,
    feishuFailedSummary: '飞书通道自检未通过。',
    feishuHealthyPaired: '飞书应用凭证、机器人能力与长连接通道均正常。',
    feishuHealthyUnpaired: '飞书通道连接正常；完成所有者私聊配对后即可开始远程指挥。',
    telegramTokenVerified: (id, num) => (id ? `身份验证通过：${id}（ID ${num}）。` : `身份验证通过（ID ${num}）。`),
    telegramWebhookConflict: (url) => `检测到外部 Webhook 正在生效（${url}）。Pelago 连接时会自动清除，若另有机器人服务运行请先停用。`,
    telegramWebhookClear: '未检测到冲突 Webhook，长轮询通道畅通。',
    telegramCommandsSynced: (n) => `已同步注册 ${n} 条斜杠指令。`,
    telegramCommandsPresent: (n) => `当前 Telegram 端已注册 ${n} 条斜杠指令。`,
    telegramCommandsMissing: (n) => `当前仅检测到 ${n} 条指令；启用通道后将自动同步完整斜杠指令菜单。`,
    telegramCommandsDrift: (missing) => `Telegram 指令菜单未与当前版本一致（缺失或已过期：${missing}），请启用通道以自动同步完整斜杠指令菜单。`,
    telegramPairedDetail: (o) => `已配对所有者：${o}。`,
    telegramUnpairedDetail: '尚未配对私聊。请生成配对码并在机器人私聊发送 /pair <配对码>。',
    telegramFailedSummary: 'Telegram 通道自检未通过。',
    telegramHealthyPaired: 'Telegram 凭证、长轮询模式与斜杠指令菜单均正常。',
    telegramHealthyUnpaired: 'Telegram 机器人状态正常；完成私聊配对后即可开始远程指挥。'
  },
  'zh-Hant': {
    feishuMissingCredsSummary: '請先儲存飛書 App ID 與 App Secret 後再執行一鍵自檢。',
    feishuMissingCredsDetail: '缺少飛書 App ID 或 App Secret。',
    telegramMissingTokenSummary: '請先儲存 Telegram Bot Token 後再執行一鍵自檢。',
    telegramMissingTokenDetail: '缺少 Telegram Bot Token。',
    checkCredentials: '應用憑證與租戶權杖',
    checkBotCapability: '機器人能力與狀態',
    checkImScopes: 'IM 訊息與媒體權限實測',
    checkWsConnection: 'WebSocket 長連線通道',
    checkOwnerPairing: '擁有者私訊配對與必備權限',
    checkBotToken: 'Bot Token 與身分驗證',
    checkWebhook: '長輪詢與 Webhook 衝突檢測',
    checkCommandsSync: '斜線指令選單同步',
    feishuBotInactive: (s) => `機器人尚未啟用（activate_status=${s}）。請至飛書開發者後台開啟機器人能力並發布版本。`,
    feishuBotActive: (name) => `機器人已啟用：${name}`,
    feishuBotReachable: '機器人端點可連線。',
    feishuImScopesPass: (sc) => `IM 會話介面權限已通過；傳送與媒體下載權限（${sc}）將於私訊收發時進一步驗證。`,
    feishuImScopesUnpairedWarn: (sc) => `IM 基礎介面可連線，但傳送與媒體權限（${sc}）需完成擁有者私訊配對後才能完整驗證。`,
    feishuWsReady: (sid) => `長連線服務 #${sid} 就緒（免公網 Webhook）。`,
    feishuPairedDetail: (o, sc) => `已配對擁有者：${o}。必備權限：${sc}。`,
    feishuUnpairedDetail: (sc) => `尚未配對擁有者私訊。請產生配對碼並確認已發布權限：${sc}。`,
    feishuMissingScopesSummary: (sc) => `缺少飛書應用權限：${sc}`,
    feishuFailedSummary: '飛書通道自檢未通過。',
    feishuHealthyPaired: '飛書應用憑證、機器人能力與長連線通道均正常。',
    feishuHealthyUnpaired: '飛書通道連線正常；完成擁有者私訊配對後即可開始遠端指揮。',
    telegramTokenVerified: (id, num) => (id ? `身分驗證通過：${id}（ID ${num}）。` : `身分驗證通過（ID ${num}）。`),
    telegramWebhookConflict: (url) => `偵測到外部 Webhook 正在運作（${url}）。Pelago 連線時將自動清除，若另有機器人服務請先停用。`,
    telegramWebhookClear: '未偵測到衝突 Webhook，長輪詢通道暢通。',
    telegramCommandsSynced: (n) => `已同步註冊 ${n} 則斜線指令。`,
    telegramCommandsPresent: (n) => `目前 Telegram 端已註冊 ${n} 則斜線指令。`,
    telegramCommandsMissing: (n) => `目前僅偵測到 ${n} 則指令；啟用通道後將自動同步完整斜線指令選單。`,
    telegramCommandsDrift: (missing) => `Telegram 指令選單與目前版本不一致（缺少或已過時：${missing}），請啟用通道以自動同步完整斜線指令選單。`,
    telegramPairedDetail: (o) => `已配對擁有者：${o}。`,
    telegramUnpairedDetail: '尚未配對私訊。請產生配對碼並在機器人私訊傳送 /pair <配對碼>。',
    telegramFailedSummary: 'Telegram 通道自檢未通過。',
    telegramHealthyPaired: 'Telegram 憑證、長輪詢模式與斜線指令選單均正常。',
    telegramHealthyUnpaired: 'Telegram 機器人狀態正常；完成私訊配對後即可開始遠端指揮。'
  }
}

export function imDiagCopy(locale: ImBridgeLocale = 'en'): ImDiagnosticsCopy {
  return DIAG_COPY[locale] ?? DIAG_COPY.en
}
