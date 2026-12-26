// Infrastructure & model-layer deterministic triage patterns (3 locales, ASCII-safe regexes).
import type { SupportFailureCategory } from '../../shared/support/pelago-support-contract'

export type LocalizedTriageCardCopy = {
  title: string
  rootCause: string
  steps: string[]
  settingsHint?: string
  readonlyCommand?: string
}

export type FailureCatalogEntry = {
  category: SupportFailureCategory
  severity: 'info' | 'warn' | 'error'
  pattern: RegExp
  en: LocalizedTriageCardCopy
  zh: LocalizedTriageCardCopy
  'zh-Hant': LocalizedTriageCardCopy
}

export const INFRA_FAILURE_CATALOG: readonly FailureCatalogEntry[] = [
  {
    category: 'ollama_unreachable',
    severity: 'error',
    pattern:
      /ollama|11434|127\.0\.0\.1:11434|localhost:11434|\u672c\u5730\u6a21\u578b.*\u8fde\u4e0d\u4e0a|\u672c\u6a5f\u6a21\u578b.*\u9023\u4e0d\u4e0a|ollama.*(?:down|refused|unreachable|fail|timeout)/i,
    en: {
      title: 'Local Ollama Endpoint Unreachable',
      rootCause:
        'Pelago Model Routing Center could not reach the local Ollama server (default http://127.0.0.1:11434) or private-network loopback access is disabled.',
      steps: [
        'Confirm the Ollama service is running on your machine and listening on port 11434.',
        'Open Settings -> Models -> Model Routing Center and verify the provider Base URL matches your local Ollama host.',
        'Enable "Allow Private Network / Loopback" on that local provider if connecting to 127.0.0.1 or LAN.',
        'Click Probe / Sync Models on the provider row to confirm available local models.'
      ],
      settingsHint: 'Settings -> Models -> Model Routing Center',
      readonlyCommand: 'pelago status'
    },
    zh: {
      title: '本地 Ollama 服务不可达',
      rootCause:
        '模型路由中心无法连接到本机 Ollama 服务（默认 http://127.0.0.1:11434），或该 Provider 未开启本地回环/内网访问。',
      steps: [
        '确认本机 Ollama 服务已启动并正在监听 11434 端口。',
        '打开 设置 -> 模型 -> 模型路由中心，核对 Ollama Provider 的 Base URL 是否与本机端口一致。',
        '在该 Provider 配置中开启「允许本地回环/内网访问」选项。',
        '点击该 Provider 行的「探测 / 同步模型」按钮，确认能拉取到本地模型列表。'
      ],
      settingsHint: '设置 -> 模型 -> 模型路由中心',
      readonlyCommand: 'pelago status'
    },
    'zh-Hant': {
      title: '本機 Ollama 服務無法連線',
      rootCause:
        '模型路由中心無法連線至本機 Ollama 服務（預設 http://127.0.0.1:11434），或該 Provider 未開啟本機迴環／內網存取。',
      steps: [
        '確認本機 Ollama 服務已啟動並正在監聽 11434 連接埠。',
        '開啟 設定 -> 模型 -> 模型路由中心，核對 Ollama Provider 的 Base URL 是否與本機連接埠一致。',
        '在該 Provider 設定中啟用「允許本機迴環／內網存取」選項。',
        '點擊該 Provider 列的「探測／同步模型」按鈕，確認可拉取本機模型清單。'
      ],
      settingsHint: '設定 -> 模型 -> 模型路由中心',
      readonlyCommand: 'pelago status'
    }
  },
  {
    category: 'missing_api_key',
    severity: 'error',
    pattern:
      /api\s*key|401|unauthorized|invalid[_\s]?key|missing[_\s]?key|no\s+active\s+key|\u5bc6\u94a5|\u91d1\u9470|\u6a21\u578b\u5217\u8868\u4e3a\u7a7a|\u6a21\u578b\u6e05\u55ae\u70ba\u7a7a|\u6ca1\u6709\u53ef\u7528\u6a21\u578b|\u6c92\u6709\u53ef\u7528\u6a21\u578b|\u6a21\u578b\u63a5\u4e0d\u4e0a/i,
    en: {
      title: 'Missing or Invalid Provider API Key',
      rootCause:
        'The selected Model Routing Center provider has no active key, its key was revoked/expired (HTTP 401), or keys were cleared after a Base URL/protocol change.',
      steps: [
        'Open Settings -> Models -> Model Routing Center and check whether the provider row is Enabled with at least 1 active key.',
        'Never paste raw API keys into this chat. Update or add the key directly inside Model Routing Center so it stays sealed in the OS Credential Vault.',
        'If you changed Base URL or Protocol recently, re-add the key for the new origin (Pelago purges prior keys on origin change for zero-trust safety).',
        'Click Probe on the provider row to confirm authentication succeeds.'
      ],
      settingsHint: 'Settings -> Models -> Model Routing Center'
    },
    zh: {
      title: 'Provider API Key 缺失或认证失败',
      rootCause:
        '模型路由中心对应 Provider 未配置可用 Key、Key 已失效（HTTP 401）或更改地址后旧 Key 已按安全策略自动清空。',
      steps: [
        '打开 设置 -> 模型 -> 模型路由中心，检查目标 Provider 是否已启用且至少包含 1 个启用状态的 Key。',
        '切勿把真实 API Key 粘贴到当前对话中；请直接在模型路由中心里重新添加，系统会通过操作系统凭据保险库加密保存。',
        '如果最近修改过 Base URL 或协议，出于安全防泄露机制原有 Key 会被清空，需要重新绑定新地址对应的 Key。',
        '点击 Provider 行的「探测」或「同步模型」确认认证已恢复。'
      ],
      settingsHint: '设置 -> 模型 -> 模型路由中心'
    },
    'zh-Hant': {
      title: 'Provider API Key 缺失或驗證失敗',
      rootCause:
        '模型路由中心對應的 Provider 尚未設定可用 Key、Key 已失效（HTTP 401），或變更位址後舊 Key 已依安全策略自動清除。',
      steps: [
        '開啟 設定 -> 模型 -> 模型路由中心，檢查目標 Provider 是否已啟用且至少有 1 組啟用中的 Key。',
        '切勿將真實 API Key 貼到目前對話中；請直接在模型路由中心重新新增，系統會透過作業系統憑證保險庫加密保存。',
        '若近期修改過 Base URL 或協定，基於安全防外洩機制原有 Key 會被清空，需重新綁定新位址的 Key。',
        '點擊 Provider 列的「探測」或「同步模型」確認驗證恢復正常。'
      ],
      settingsHint: '設定 -> 模型 -> 模型路由中心'
    }
  },
  {
    category: 'proxy_tls',
    severity: 'error',
    pattern:
      /proxy|tls|ssl|cert_|unable_to_verify|self_signed|http2|err_http2|econnreset|etimedout|timeout|fetch\s+failed|econnrefused|\u4ee3\u7406|\u8bc1\u4e66|\u6191\u8b49|\u8d85\u65f6|\u903e\u6642|\u8fde\u63a5\u5931\u8d25|\u9023\u7dda\u5931\u6557/i,
    en: {
      title: 'Proxy, TLS, or HTTP/2 Network Mismatch',
      rootCause:
        'Outbound traffic is failing TLS verification, hitting a stale system proxy, or breaking on HTTP/2 behind a corporate VPN/proxy.',
      steps: [
        'Open Settings -> Advanced -> Network and inspect your HTTP/HTTPS proxy settings; test with proxy temporarily bypassed if direct access is available.',
        'If behind a corporate VPN or proxy showing HTTP/2 errors, enable "HTTP/1.1 Compatibility" under Settings -> Advanced and restart Pelago.',
        'Verify your OS clock is accurate (clock skew breaks TLS handshakes).',
        'Probe a second provider or local Ollama endpoint to isolate whether the issue is global or single-upstream.'
      ],
      settingsHint: 'Settings -> Advanced -> Network & HTTP/1.1 Compatibility'
    },
    zh: {
      title: '代理、TLS 证书或 HTTP/2 网络不匹配',
      rootCause:
        '请求被失效的系统代理拦截、企业 VPN/抓包代理导致 TLS 校验失败，或在代理环境下触发 HTTP/2 协议异常。',
      steps: [
        '打开 设置 -> 高级 -> 网络，检查代理地址与端口是否仍在运行；若可直连可先临时关闭代理做对照测试。',
        '若处于企业 VPN 或代理环境中出现 HTTP/2 报错，可在 设置 -> 高级 中开启「HTTP/1.1 兼容模式」并重启 Pelago。',
        '核对操作系统时间是否准确（时间偏差过大会导致 TLS 握手失败）。',
        '切换探测另一个 Provider，以区分是单个上游故障还是全局网络异常。'
      ],
      settingsHint: '设置 -> 高级 -> 网络 / HTTP/1.1 兼容模式'
    },
    'zh-Hant': {
      title: '代理、TLS 憑證或 HTTP/2 網路不相符',
      rootCause:
        '請求遭失效的系統代理攔截、企業 VPN／代理導致 TLS 驗證失敗，或在代理環境下觸發 HTTP/2 協定異常。',
      steps: [
        '開啟 設定 -> 進階 -> 網路，檢查代理位址與連接埠是否仍在運作；若可直連可先暫時關閉代理對照測試。',
        '若在企業 VPN 或代理環境中出現 HTTP/2 錯誤，請在 設定 -> 進階 開啟「HTTP/1.1 相容模式」並重新啟動 Pelago。',
        '確認作業系統時間是否正確（時間偏差過大會導致 TLS 交握失敗）。',
        '切換探測另一個 Provider，以區分是單一上游異常或全域網路問題。'
      ],
      settingsHint: '設定 -> 進階 -> 網路／HTTP/1.1 相容模式'
    }
  },
  {
    category: 'windows_openssh_stall',
    severity: 'warn',
    pattern:
      /openssh|ssh.*(?:stall|hang|timeout|fail|freeze|key)|host\s*key|channel\s+open\s+timeout|conpty|\u8fdc\u7a0b\u8fde\u63a5|\u9060\u7aef\u9023\u7dda|ssh.*\u5361\u4f4f|ssh.*\u8d85\u65f6/i,
    en: {
      title: 'Windows OpenSSH / SSH Host Connection Stall',
      rootCause:
        'OpenSSH stalled waiting for an interactive host-key prompt, passphrase, stale ControlMaster socket, or conflicting Windows OpenSSH binaries.',
      steps: [
        'Open Settings -> SSH and confirm host address, port, and username match your ~/.ssh/config entry.',
        'Check whether the remote host requires first-time host-key confirmation or an SSH passphrase prompt.',
        'On Windows, verify which ssh.exe is first on PATH (System32 OpenSSH vs Git OpenSSH) and avoid mixing incompatible ssh-agent pipes.',
        'Clear stale ControlMaster sockets and retry connecting.'
      ],
      settingsHint: 'Settings -> SSH'
    },
    zh: {
      title: 'Windows OpenSSH / SSH 主机连接卡顿或超时',
      rootCause:
        'OpenSSH 在等待交互式主机指纹确认、私钥口令、失效的 ControlMaster 复用连接，或 Windows 上 System32 与 Git OpenSSH 混用冲突。',
      steps: [
        '打开 设置 -> SSH，确认目标主机地址、端口和用户名与 ~/.ssh/config 一致。',
        '检查是否因首次连接等待主机指纹确认或私钥密码弹窗而阻塞。',
        '在 Windows 上确认 PATH 中优先命中的 ssh.exe 版本，避免 System32 OpenSSH 与 Git OpenSSH 的 ssh-agent 通道混用。',
        '清理失效的 SSH 复用连接后重新发起连接。'
      ],
      settingsHint: '设置 -> SSH'
    },
    'zh-Hant': {
      title: 'Windows OpenSSH／SSH 主機連線卡頓或逾時',
      rootCause:
        'OpenSSH 正在等待互動式主機指紋確認、私鑰密碼、失效的 ControlMaster 連線，或 Windows 上 System32 與 Git OpenSSH 混用衝突。',
      steps: [
        '開啟 設定 -> SSH，確認目標主機位址、連接埠與使用者名稱與 ~/.ssh/config 一致。',
        '檢查是否因首次連線等待主機指紋確認或私鑰密碼提示而阻塞。',
        '在 Windows 上確認 PATH 優先命中的 ssh.exe 版本，避免 System32 OpenSSH 與 Git OpenSSH 的 ssh-agent 通道混用。',
        '清除失效的 SSH 複用連線後重新連線。'
      ],
      settingsHint: '設定 -> SSH'
    }
  }
] as const
