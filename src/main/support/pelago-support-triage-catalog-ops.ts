// IM Bridge, SQLite storage, hook/budget gates, Controlled Browser, and WSL triage patterns (3 locales, ASCII-safe regexes).
import type { FailureCatalogEntry } from './pelago-support-triage-catalog-infra'

export const OPS_FAILURE_CATALOG: readonly FailureCatalogEntry[] = [
  {
    category: 'im_token_expired',
    severity: 'error',
    pattern:
      /im\s*bridge|feishu|lark|telegram|99991663|pairing|\u98de\u4e66|\u98db\u66f8|\u7535\u62a5|\u96fb\u5831|\u673a\u5668\u4eba\u65ad\u8fde|\u6a5f\u5668\u4eba\u65b7\u7dda|bot\s+token/i,
    en: {
      title: 'IM Bridge Token Expired or Disconnected',
      rootCause:
        'Feishu or Telegram bot credentials expired/revoked, channel pairing was cleared, or outbound WebSocket/polling cannot reach the IM endpoint.',
      steps: [
        'Open IM Bridge settings and check the Feishu / Telegram channel connection badge and last error summary.',
        'Do not paste bot tokens or App Secrets here; rotate and re-save them directly in the IM Bridge panel.',
        'Run the built-in IM Bridge Diagnostics check and click Reconnect.',
        'If pairing expired, start a fresh owner pairing code from the IM Bridge panel.'
      ],
      settingsHint: 'Automations -> Integrations -> Chat Apps'
    },
    zh: {
      title: 'IM 桥接 Token 失效或通道断连',
      rootCause:
        '飞书或 Telegram 机器人凭据过期/被吊销、绑定配对已失效，或代理环境阻断了长连接/轮询。',
      steps: [
        '打开 IM 桥接配置页，查看飞书 / Telegram 通道状态与最近报错摘要。',
        '切勿把 Bot Token 或 App Secret 贴到此处；请直接在 IM 桥接配置页中更新并保存凭据。',
        '点击 IM 桥接页内置的「诊断」与「重新连接」验证通道连通性。',
        '如配对已过期，在界面中重新发起一次主人配对。'
      ],
      settingsHint: '自动化 -> 工具与集成 -> 聊天软件'
    },
    'zh-Hant': {
      title: 'IM 橋接 Token 失效或通道斷線',
      rootCause:
        '飛書或 Telegram 機器人憑證過期／遭撤銷、擁有者配對失效，或代理環境阻斷長連線／輪詢。',
      steps: [
        '開啟 IM 橋接設定頁，檢視飛書／Telegram 通道狀態與最近錯誤摘要。',
        '切勿將 Bot Token 或 App Secret 貼到此處；請直接在 IM 橋接設定頁更新並儲存憑證。',
        '點擊 IM 橋接頁內建的「診斷」與「重新連線」驗證通道連通性。',
        '若配對已過期，請在介面中重新啟動擁有者配對。'
      ],
      settingsHint: '自動化 -> 工具與整合 -> 聊天軟體'
    }
  },
  {
    category: 'disk_sqlite_bloat',
    severity: 'warn',
    pattern:
      /sqlite|wal\b|enospc|disk\s*space|database\s+is\s+locked|reclaim|vacuum|bloat|\u78c1\u76d8|\u78c1\u789f|\u5b58\u50a8\u7a7a\u95f4|\u5132\u5b58\u7a7a\u9593|\u6570\u636e\u5e93\u81a8\u80c0|\u8cc7\u6599\u5eab\u81a8\u8139/i,
    en: {
      title: 'Low Disk Space or SQLite WAL Bloat',
      rootCause:
        'Local SQLite databases accumulated uncheckpointed WAL pages or freelist bloat, or free disk space dropped below the safe threshold.',
      steps: [
        'Open Settings -> Advanced -> Storage & Data to inspect total SQLite, WAL, and reclaimable footprint.',
        'Wait for active tasks to settle, then click "Reclaim Space" to checkpoint WAL files and run safe incremental vacuum.',
        'Ensure the drive hosting your Pelago data directory has at least 5 GiB of free space.',
        'Avoid manually deleting .db-wal or .db-shm files while Pelago is running.'
      ],
      settingsHint: 'Settings -> Advanced -> Storage & Data'
    },
    zh: {
      title: '磁盘空间偏低或 SQLite WAL 膨胀',
      rootCause:
        '本机 SQLite 数据库积累了较多未收缩的 WAL 或空闲页，或 Pelago 数据目录所在磁盘剩余空间不足。',
      steps: [
        '打开 设置 -> 高级 -> 存储与数据，查看各数据库、WAL 与可回收空间大小。',
        '等待当前任务完成后，点击「回收空间」安全执行 WAL checkpoint 与增量压缩。',
        '确认 Pelago 数据目录所在磁盘至少保留 5 GiB 以上可用空间。',
        '运行期间切勿手动删除 .db-wal 或 .db-shm 文件，以免损坏数据库。'
      ],
      settingsHint: '设置 -> 高级 -> 存储与数据'
    },
    'zh-Hant': {
      title: '磁碟空間偏低或 SQLite WAL 膨脹',
      rootCause:
        '本機 SQLite 資料庫累積了較多未收縮的 WAL 或閒置頁，或 Pelago 資料目錄所在磁碟剩餘空間不足。',
      steps: [
        '開啟 設定 -> 進階 -> 儲存與資料，檢視各資料庫、WAL 與可回收空間大小。',
        '待目前任務完成後，點擊「回收空間」安全執行 WAL checkpoint 與增量壓縮。',
        '確認 Pelago 資料目錄所在磁碟至少保留 5 GiB 以上可用空間。',
        '執行期間切勿手動刪除 .db-wal 或 .db-shm 檔案，以免損壞資料庫。'
      ],
      settingsHint: '設定 -> 進階 -> 儲存與資料'
    }
  },
  {
    category: 'hook_gate_blocked',
    severity: 'warn',
    pattern:
      /hook|gate\s*blocked|governance|approval|budget\s*(?:lock|hard\s*cap|cap)|rate\s*limit|429|cooldown|\u94a9\u5b50|\u9264\u5b50|\u62e6\u622a|\u6514\u622a|\u9884\u7b97\u9501|\u9810\u7b97\u9396|\u9650\u6d41|\u51b7\u5374/i,
    en: {
      title: 'Hook Gate, Governance Policy, or Budget / Rate-Limit Block',
      rootCause:
        'Execution was intentionally paused by a workspace hook, governance approval gate, hard budget cap, or upstream 429 key cooldown.',
      steps: [
        'Check whether an active approval card or governance gate is waiting for your confirmation.',
        'Open Model Routing Center to check for active key cooldowns (HTTP 429) or company/department budget hard caps.',
        'Review any workspace hook output in the failed run to see which rule rejected the action.',
        'Adjust the budget threshold or add a secondary failover key/provider if hitting upstream rate limits.'
      ],
      settingsHint: 'Model Routing Center, Organization -> Approval settings'
    },
    zh: {
      title: 'Hook 门禁、治理策略或预算 / 限流拦截',
      rootCause:
        '请求被工作区 Hook 门禁、治理审批规则、公司/部门硬预算上限，或上游 429 限流冷却机制主动拦截。',
      steps: [
        '检查是否有待你确认的治理审批请求或门禁提示。',
        '打开 模型路由中心，查看是否触发了公司/部门预算硬上限或 Key 限流冷却（HTTP 429）。',
        '查看触发拦截的 Hook 输出信息，核对被拒绝的规则条件。',
        '若频繁触发上游限流，可在模型路由中心为同一 Provider 添加备用 Key 或配置故障转移路由组。'
      ],
      settingsHint: '模型路由中心；组织架构 -> 审批设置'
    },
    'zh-Hant': {
      title: 'Hook 門禁、治理策略或預算／限流攔截',
      rootCause:
        '請求遭工作區 Hook 門禁、治理審批規則、公司／部門硬預算上限，或上游 429 限流冷卻機制主動攔截。',
      steps: [
        '檢查是否有待您確認的治理審批請求或門禁提示。',
        '開啟 模型路由中心，檢視是否觸發公司／部門預算硬上限或 Key 限流冷卻（HTTP 429）。',
        '檢視觸發攔截的 Hook 輸出訊息，核對被拒絕的規則條件。',
        '若頻繁觸發上游限流，可在模型路由中心為同一 Provider 新增備用 Key 或設定故障轉移路由群組。'
      ],
      settingsHint: '模型路由中心；組織架構 -> 審批設定'
    }
  },
  {
    category: 'browser_readiness',
    severity: 'info',
    pattern:
      /controlled\s*browser|browser\s*(?:login|session|ready|profile|blocked)|captcha|\u53d7\u63a7\u6d4f\u89c8\u5668|\u53d7\u63a7\u700f\u89bd\u5668|\u6d4f\u89c8\u5668\u767b\u5f55|\u700f\u89bd\u5668\u767b\u5165/i,
    en: {
      title: 'Controlled Browser Session or Login Gate',
      rootCause:
        'The Built-in Controlled Browser profile has no active login session, hit a CAPTCHA/login gate (which Pelago intentionally hands off to the owner), or the domain is outside policy.',
      steps: [
        'Open the Controlled Browser Owner Login window to complete sign-in, OTP, or CAPTCHA verification manually.',
        'Check web domain allowlist/blocklist settings if the target domain was blocked.',
        'Verify you selected the expected Personal/Department/Employee browser profile.'
      ],
      settingsHint: 'Settings -> Browser & Controlled Browser Profiles'
    },
    zh: {
      title: '受控浏览器登录态或人机校验暂停',
      rootCause:
        '内置受控浏览器尚未登录、触发了登录/OTP/人机校验（Pelago 出于安全与合规不会自动绕过），或目标域名不在允许策略内。',
      steps: [
        '打开受控浏览器的「主人登录」窗口，亲自完成登录、验证码或人机校验。',
        '如提示域名被策略拒绝，请检查网页访问域名白名单/黑名单配置。',
        '确认当前使用的是正确的个人、部门或员工浏览器隔离配置。'
      ],
      settingsHint: '设置 -> 浏览器 / 受控浏览器配置'
    },
    'zh-Hant': {
      title: '受控瀏覽器登入狀態或人機驗證暫停',
      rootCause:
        '內建受控瀏覽器尚未登入、觸發了登入／OTP／人機驗證（Pelago 基於安全與合規絕不自動繞過），或目標網域不在允許策略內。',
      steps: [
        '開啟受控瀏覽器的「擁有者登入」視窗，親自完成登入、驗證碼或人機驗證。',
        '若提示網域遭策略拒絕，請檢查網頁存取網域白名單／黑名單設定。',
        '確認目前使用的是正確的個人、部門或員工瀏覽器隔離設定檔。'
      ],
      settingsHint: '設定 -> 瀏覽器／受控瀏覽器設定檔'
    }
  },
  {
    category: 'wsl_readiness',
    severity: 'info',
    pattern: /\bwsl\b|wsl2|distro\s*(?:stopped|missing|not\s+running)|interop/i,
    en: {
      title: 'WSL Distro Stopped or Interop Disabled',
      rootCause:
        'No running WSL distribution was detected, or Windows-WSL interop registration is disabled inside the target distro.',
      steps: [
        'Start your target WSL distribution before launching a WSL workspace terminal (Pelago avoids silently booting stopped distros).',
        'Check /etc/wsl.conf inside the distro if Windows interop commands fail.',
        'Inspect Settings -> Experimental -> WSL hosts to confirm the expected distribution is detected.'
      ],
      settingsHint: 'Settings -> Experimental -> WSL hosts'
    },
    zh: {
      title: 'WSL 发行版未运行或 Interop 未启用',
      rootCause:
        '未检测到正在运行的 WSL 发行版，或目标发行版内部禁用了 Windows Interop 互操作支持。',
      steps: [
        '先手动启动目标 WSL 发行版再打开对应工作区终端（Pelago 不会在后台擅自唤醒已停止的发行版）。',
        '若 WSL 内调用 Windows 命令失败，请检查发行版内的 /etc/wsl.conf 中 interop 配置。',
        '打开 设置 -> 实验性 -> WSL 主机 确认目标发行版已被正确识别。'
      ],
      settingsHint: '设置 -> 实验性 -> WSL 主机'
    },
    'zh-Hant': {
      title: 'WSL 發行版未執行或 Interop 未啟用',
      rootCause:
        '未偵測到執行中的 WSL 發行版，或目標發行版內部停用了 Windows Interop 互操作支援。',
      steps: [
        '請先啟動目標 WSL 發行版再開啟對應工作區終端機（Pelago 不會在背景擅自喚醒已停止的發行版）。',
        '若 WSL 內呼叫 Windows 命令失敗，請檢查發行版內的 /etc/wsl.conf 中 interop 設定。',
        '開啟 設定 -> 實驗性 -> WSL 主機 確認目標發行版已被正確識別。'
      ],
      settingsHint: '設定 -> 實驗性 -> WSL 主機'
    }
  }
] as const
