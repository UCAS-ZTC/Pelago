// What the owner reads after a company tool was saved and tried, in the language of the app. The words of a server
// tried over SSH are those of `pelago-computer-words.ts`, which the app translates itself.
import type { PelagoCompanyToolKind } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'

export type CompanyToolLocale = PelagoDigestLocale

type Words = {
  /** The one line of the sheet. */
  save: (kind: PelagoCompanyToolKind, name: string) => string
  change: (kind: PelagoCompanyToolKind, name: string) => string
  works: (status: number) => string
  answered: (status: number) => string
  reached: (address: string, status: number) => string
  refused: (status: number) => string
  notFound: string
  serviceDown: (status: number) => string
  noConnection: (why: string) => string
  tools: (count: number, names: string) => string
  noTools: string
  signIn: string
  /** In the chat whose employee waited for it. */
  signedIn: (name: string) => string
  /** In the chat whose employee waited for it to start. */
  started: (name: string) => string
  didNotStart: (name: string) => string
  serverFailed: (why: string) => string
  gone: string
}

const KINDS: Readonly<Record<CompanyToolLocale, Record<PelagoCompanyToolKind, string>>> = {
  zh: { computer: '服务器', web_service: '网络服务', tool_server: '工具服务' },
  'zh-Hant': { computer: '伺服器', web_service: '網路服務', tool_server: '工具服務' },
  en: { computer: 'server', web_service: 'web service', tool_server: 'tool server' }
}

export const COMPANY_TOOL_WORDS: Readonly<Record<CompanyToolLocale, Words>> = {
  zh: {
    save: (kind, name) => `添加公司工具「${name}」（${KINDS.zh[kind]}）`,
    change: (kind, name) => `修改公司工具「${name}」（${KINDS.zh[kind]}）`,
    works: (status) => `试用成功：服务有回应，密钥有效（${status}）。`,
    answered: (status) =>
      `服务有回应，也没有拒绝这个密钥（${status}）。单独打开这个地址还缺参数，员工使用时会带上。`,
    reached: (address, status) =>
      `网址能连上，也没有拒绝这个密钥（${status}）。没有真正调用 ${address}，因为那可能会花钱或改动数据。`,
    refused: (status) => `网址能连上，但拒绝了这个密钥（${status}）。请检查密钥，以及密钥的发送方式。`,
    notFound: '网址能连上，但没有这个地址（404）。请核对服务的说明文档。',
    serviceDown: (status) => `服务自己出错了（${status}），请稍后再试。`,
    noConnection: (why) => `连不上这个网址：${why}`,
    tools: (count, names) => `试用成功，有 ${count} 个工具：${names}`,
    noTools: '能连上，但它没有提供任何工具。',
    signIn: '它要求你先登录。请打开「自动化 → 工具与集成 → 连接的工具」，在这一项点登录。',
    signedIn: (name) => `${name} 已登录，可以用了。`,
    started: (name) => `${name} 已启动，可以使用。`,
    didNotStart: (name) => `${name} 启动失败。`,
    serverFailed: (why) => `没能启动或连上：${why}`,
    gone: '这个工具已经被修改或删除。'
  },
  'zh-Hant': {
    save: (kind, name) => `新增公司工具「${name}」（${KINDS['zh-Hant'][kind]}）`,
    change: (kind, name) => `修改公司工具「${name}」（${KINDS['zh-Hant'][kind]}）`,
    works: (status) => `試用成功：服務有回應，金鑰有效（${status}）。`,
    answered: (status) =>
      `服務有回應，也沒有拒絕這個金鑰（${status}）。單獨開啟這個位址還缺參數，員工使用時會帶上。`,
    reached: (address, status) =>
      `網址能連上，也沒有拒絕這個金鑰（${status}）。沒有真正呼叫 ${address}，因為那可能會花錢或改動資料。`,
    refused: (status) => `網址能連上，但拒絕了這個金鑰（${status}）。請檢查金鑰，以及金鑰的傳送方式。`,
    notFound: '網址能連上，但沒有這個位址（404）。請核對服務的說明文件。',
    serviceDown: (status) => `服務自己出錯了（${status}），請稍後再試。`,
    noConnection: (why) => `連不上這個網址：${why}`,
    tools: (count, names) => `試用成功，有 ${count} 個工具：${names}`,
    noTools: '能連上，但它沒有提供任何工具。',
    signIn: '它要求你先登入。請開啟「自動化 → 工具與整合 → 連接的工具」，在這一項點登入。',
    signedIn: (name) => `${name} 已登入，可以用了。`,
    started: (name) => `${name} 已啟動，可以使用。`,
    didNotStart: (name) => `${name} 啟動失敗。`,
    serverFailed: (why) => `沒能啟動或連上：${why}`,
    gone: '這個工具已經被修改或刪除。'
  },
  en: {
    save: (kind, name) => `Add the ${KINDS.en[kind]} "${name}" for the company`,
    change: (kind, name) => `Change the ${KINDS.en[kind]} "${name}" of the company`,
    works: (status) => `It works: the service answered and accepted the key (${status}).`,
    answered: (status) =>
      `The service answered and did not refuse the key (${status}). By itself the address lacks parameters, which employees add when they use it.`,
    reached: (address, status) =>
      `The website answers and did not refuse the key (${status}). ${address} itself was not called, because that could cost money or change something.`,
    refused: (status) =>
      `The website answers but refused the key (${status}). Check the key and the way it is sent.`,
    notFound: 'The website answers, but has nothing at this address (404). Compare it with the documentation of the service.',
    serviceDown: (status) => `The service itself has a problem (${status}). Try again later.`,
    noConnection: (why) => `The website could not be reached: ${why}`,
    tools: (count, names) => `It works and has ${count} ${count === 1 ? 'tool' : 'tools'}: ${names}`,
    noTools: 'It can be reached, but offers no tools.',
    signIn: 'It asks you to sign in first. Open Automation, Tools & integrations, Connected tools, and sign in there.',
    signedIn: (name) => `You signed in to ${name}. It can be used now.`,
    started: (name) => `${name} has started. It can be used now.`,
    didNotStart: (name) => `${name} could not start.`,
    serverFailed: (why) => `It could not be started or reached: ${why}`,
    gone: 'This tool was changed or removed meanwhile.'
  }
}
