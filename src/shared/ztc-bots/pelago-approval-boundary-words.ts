// Trilingual (en / zh / zh-Hant) copy tables for host-inferred approval boundaries and 4-line sheets.
import {
  PELAGO_BOUNDARY_HEADLINE_COPY,
  type PelagoApprovalBoundary,
  type PelagoBoundaryActionKind
} from './pelago-approval-boundary'

export type TrilingualEntry = readonly [en: string, zh: string, zhHant: string]

export const BOUNDARY_HEADLINE_WORDS: Record<PelagoApprovalBoundary, TrilingualEntry> = {
  outward: [
    PELAGO_BOUNDARY_HEADLINE_COPY.outward,
    '{{actor}} 想公开发布或发给公司外的人',
    '{{actor}} 想公開發布或傳給公司外的人'
  ],
  lasting_delete: [
    PELAGO_BOUNDARY_HEADLINE_COPY.lasting_delete,
    '{{actor}} 想删掉或改动别人的东西，或删掉找不回来的东西',
    '{{actor}} 想刪掉或改動別人的東西，或刪掉找不回來的東西'
  ],
  outside_folder: [
    PELAGO_BOUNDARY_HEADLINE_COPY.outside_folder,
    '{{actor}} 想用没分配给它的文件夹',
    '{{actor}} 想用沒分配給它的資料夾'
  ],
  outside_tool: [
    PELAGO_BOUNDARY_HEADLINE_COPY.outside_tool,
    '{{actor}} 想用没分配给它的工具或权限',
    '{{actor}} 想用沒分配給它的工具或權限'
  ],
  system: [
    PELAGO_BOUNDARY_HEADLINE_COPY.system,
    '{{actor}} 想在电脑上装软件或改系统设置',
    '{{actor}} 想在電腦上裝軟體或改系統設定'
  ],
  secret: [
    PELAGO_BOUNDARY_HEADLINE_COPY.secret,
    '{{actor}} 想读取受保护的敏感信息',
    '{{actor}} 想讀取受保護的敏感資訊'
  ],
  skip_step: [
    PELAGO_BOUNDARY_HEADLINE_COPY.skip_step,
    '{{actor}} 想跳过一个规定环节',
    '{{actor}} 想跳過一個規定環節'
  ],
  unclear: [
    PELAGO_BOUNDARY_HEADLINE_COPY.unclear,
    '{{actor}} 想做一件 Pelago 看不清的操作',
    '{{actor}} 想做一件 Pelago 看不清的操作'
  ]
}

export const BOUNDARY_SHEET_WORDS: Record<string, TrilingualEntry> = {
  'ztc.org.approvalAsk.shell': [
    '{{actor}} asks to go ahead with a step',
    '{{actor}} 请你确认一步操作',
    '{{actor}} 請你確認一步操作'
  ],
  'ztc.org.boundaryAsk.serverChange': ['{{actor}} wants to change a server', '{{actor}} 想改服务器', '{{actor}} 想改伺服器'],
  'ztc.org.boundaryAsk.localProgram': ['{{actor}} wants to use another program on this computer', '{{actor}} 想用这台电脑上的另一个程序', '{{actor}} 想用這台電腦上的另一個程式'],
  'ztc.org.boundaryAsk.serveOthers': ['{{actor}} wants to let other computers open a page on this one', '{{actor}} 想让其他电脑也能打开这台电脑上的网页', '{{actor}} 想讓其他電腦也能打開這台電腦上的網頁'],
  'ztc.org.boundaryAsk.pay': ['{{actor}} wants to spend money', '{{actor}} 想花钱', '{{actor}} 想花錢'],
  'ztc.org.approvalSheet.who': ['Who', '谁', '誰'],
  'ztc.org.approvalSheet.matter': ['For', '为了哪件事', '為了哪件事'],
  'ztc.org.approvalSheet.crossing': ['Wants to cross', '想越过什么', '想越過什麼'],
  'ztc.org.approvalSheet.employeeReason': ["Employee's reason", '员工说的理由', '員工說的理由'],
  'ztc.org.approvalSheet.employeeClaims': [
    'Employee says: {{reason}}',
    '员工称：{{reason}}',
    '員工稱：{{reason}}'
  ],
  'ztc.org.approvalSheet.noEmployeeReason': [
    'The employee did not give a reason.',
    '员工未填写理由。',
    '員工未填寫理由。'
  ],
  'ztc.org.approvalSheet.currentChat': ['This chat', '本次对话', '本次對話'],
  'ztc.org.approvalSheet.scope': ['Approval covers', '批准范围', '批准範圍'],
  'ztc.org.approvalSheet.onceOnly': ['This time only.', '只管这一次。', '只管這一次。'],
  'ztc.org.matter.request': [
    'Only this one step or tool, and only until this task ends.',
    '只管这一个环节或工具，这件事结束就失效。',
    '只管這一個環節或工具，這件事結束就失效。'
  ],
  'ztc.org.matter.gitPushBranch': [
    'Once approved, pushing to {{target}} ({{branch}}) again in this matter will not ask. Another branch or repo still asks.',
    '批准后，这件事里再推送到 {{target}}（{{branch}} 分支）不再问；换了分支或仓库仍会问你。',
    '批准後，這件事裡再推送到 {{target}}（{{branch}} 分支）不再問；換了分支或儲存庫仍會問你。'
  ],
  'ztc.org.matter.outwardTarget': [
    'More sends or pushes to {{target}} in this matter run without asking. A different destination still asks.',
    '这件事里再发往 {{target}} 时不再反复询问；换了目标仍会问你。',
    '這件事裡再傳送到 {{target}} 時不再反覆詢問；換了目標仍會問你。'
  ],
  'ztc.org.matter.lasting_deleteTarget': [
    'Deleting {{target}} again in this matter runs without asking. A different path still asks.',
    '这件事里再删除 {{target}} 时不再反复询问；换了路径仍会问你。',
    '這件事裡再刪除 {{target}} 時不再反覆詢問；換了路徑仍會問你。'
  ],
  'ztc.org.matter.outside_folderTarget': [
    'More access to {{target}} in this matter runs without asking. A different folder still asks.',
    '这件事里再访问 {{target}} 时不再反复询问；换了位置仍会问你。',
    '這件事裡再存取 {{target}} 時不再反覆詢問；換了位置仍會問你。'
  ],
  'ztc.org.matter.outside_toolTarget': [
    'More calls to {{target}} in this matter run without asking. A different tool still asks.',
    '这件事里再调用 {{target}} 时不再反复询问；换了工具仍会问你。',
    '這件事裡再呼叫 {{target}} 時不再反覆詢問；換了工具仍會問你。'
  ],
  'ztc.org.matter.systemTarget': [
    'Installing or changing {{target}} again in this matter runs without asking. Anything else still asks.',
    '这件事里再安装或改动 {{target}} 时不再反复询问；其他改动仍会问你。',
    '這件事裡再安裝或改動 {{target}} 時不再反覆詢問；其他改動仍會問你。'
  ],
  'ztc.org.matter.script': [
    'Running this exact script again in this matter will not ask. If the script changes, it will ask again.',
    '在这件事里再运行同一份脚本不再问，脚本内容一改就会再问。',
    '在這件事裡再執行同一份腳本不再問，腳本內容一改就會再問。'
  ],
  'ztc.org.matter.scriptTarget': [
    'Running {{target}} again with the same contents in this matter will not ask. If it changes, it will ask again.',
    '在这件事里再运行同一份 {{target}} 不再问，内容一改就会再问。',
    '在這件事裡再執行同一份 {{target}} 不再問，內容一改就會再問。'
  ],
  'ztc.org.matter.server': [
    'More commands and file copies on this server run without asking.',
    '在这台服务器上执行其他命令、传输文件时不再询问。',
    '在這台伺服器上執行其他命令、傳輸檔案時不再詢問。'
  ],
  'ztc.org.boundaryCross.gitPushFilesBranch': [
    'Push {{count}} files to {{target}} ({{branch}})',
    '把 {{count}} 个文件推送到 {{target}}（{{branch}} 分支）',
    '把 {{count}} 個檔案推送到 {{target}}（{{branch}} 分支）'
  ],
  'ztc.org.boundaryCross.gitPushFiles': [
    'Push {{count}} files to {{target}}',
    '把 {{count}} 个文件推送到 {{target}}',
    '把 {{count}} 個檔案推送到 {{target}}'
  ],
  'ztc.org.boundaryCross.gitPushBranch': [
    'Push changes to {{target}} ({{branch}})',
    '把改动推送到 {{target}}（{{branch}} 分支）',
    '把改動推送到 {{target}}（{{branch}} 分支）'
  ],
  'ztc.org.boundaryCross.gitPushTarget': [
    'Push changes to {{target}}',
    '把改动推送到 {{target}}',
    '把改動推送到 {{target}}'
  ],
  'ztc.org.boundaryCross.gitPush': [
    'Push code to a remote repository',
    '把代码推送到远端仓库',
    '把程式碼推送到遠端儲存庫'
  ],
  'ztc.org.boundaryCross.publishTarget': ['Publish to {{target}}', '对外发布到 {{target}}', '對外發布到 {{target}}'],
  'ztc.org.boundaryCross.publish': ['Publish outside the workspace', '对外发布内容', '對外發布內容'],
  'ztc.org.boundaryCross.deployTarget': ['Deploy to {{target}}', '部署上线到 {{target}}', '部署上線到 {{target}}'],
  'ztc.org.boundaryCross.deploy': ['Deploy to an external environment', '部署到外部环境', '部署到外部環境'],
  'ztc.org.boundaryCross.sendMailTarget': ['Send email to {{target}}', '向 {{target}} 发送邮件', '向 {{target}} 傳送郵件'],
  'ztc.org.boundaryCross.sendMail': ['Send an external email', '对外发送邮件', '對外傳送郵件'],
  'ztc.org.boundaryCross.sendImTarget': ['Send to {{target}}', '发送到聊天软件 {{target}}', '傳送到聊天軟體 {{target}}'],
  'ztc.org.boundaryCross.sendIm': ['Send a message or file to a chat app', '发送消息或文件到聊天软件', '傳送訊息或檔案到聊天軟體'],
  'ztc.org.boundaryCross.webSendTarget': ['Send an external request to {{target}}', '向外部地址 {{target}} 发送请求', '向外部位址 {{target}} 傳送請求'],
  'ztc.org.boundaryCross.webLocalTarget': ['Send a request to a program on this computer: {{target}}', '向这台电脑上的一个程序发送请求：{{target}}', '向這台電腦上的一個程式傳送請求：{{target}}'],
  'ztc.org.boundaryCross.webSend': ['Send a request to an external site', '向外部网站发送请求', '向外部網站傳送請求'],
  'ztc.org.boundaryCross.browserActTarget': ['Click or submit on {{target}}', '在网页 {{target}} 上点击或提交', '在網頁 {{target}} 上點擊或提交'],
  'ztc.org.boundaryCross.browserAct': ['Click or submit on an external web page', '在外部网页上点击或提交', '在外部網頁上點擊或提交'],
  'ztc.org.boundaryCross.a2aSendTarget': ['Send work to external team {{target}}', '向外部团队 {{target}} 发出任务', '向外部團隊 {{target}} 發出任務'],
  'ztc.org.boundaryCross.a2aSend': ['Send work to an external team', '向外部团队发出任务', '向外部團隊發出任務'],
  'ztc.org.boundaryCross.serviceCallTarget': ['Call external service {{target}}', '调用外部服务 {{target}}', '呼叫外部服務 {{target}}'],
  'ztc.org.boundaryCross.serviceCall': ['Call an external service with a saved credential', '用已保存的凭据调用外部服务', '用已儲存的憑證呼叫外部服務'],
  'ztc.org.boundaryCross.serverChangeTarget': ['Make changes on server {{target}}', '在服务器 {{target}} 上做改动', '在伺服器 {{target}} 上做改動'],
  'ztc.org.boundaryCross.serverChange': ['Make changes on a saved server', '在已保存的服务器上做改动', '在已儲存的伺服器上做改動'],
  'ztc.org.boundaryCross.payTarget': ['Make a paid or billable action on {{target}}', '在 {{target}} 发起付费或计费操作', '在 {{target}} 發起付費或計費操作'],
  'ztc.org.boundaryCross.pay': ['Make a paid or billable external action', '发起付费或计费的外部操作', '發起付費或計費的外部操作'],
  'ztc.org.boundaryCross.lastingDeleteTarget': ['Delete or change: {{target}}', '删掉或改动：{{target}}', '刪掉或改動：{{target}}'],
  'ztc.org.boundaryCross.publishFileTarget': ['Publish the file {{detail}} on {{target}} (anyone can see it)', '把文件 {{detail}} 公开发布到 {{target}}（任何人都能看）', '把檔案 {{detail}} 公開發布到 {{target}}（任何人都能看）'],
  'ztc.org.boundaryCross.serverSendTarget': ['Put {{detail}} on the server {{target}}; a file of the same name there is replaced', '把 {{detail}} 放到服务器 {{target}}，同名文件会被替换', '把 {{detail}} 放到伺服器 {{target}}，同名檔案會被取代'],
  'ztc.org.boundaryCross.lastingDelete': ['Delete permanently (cannot be restored)', '永久删除内容（删掉后找不回来）', '永久刪除內容（刪掉後找不回來）'],
  'ztc.org.boundaryCross.outsideFolderReadTarget': ['View outside workspace (read-only): {{target}}', '查看工作目录之外的文件：{{target}}', '查看工作目錄之外的檔案：{{target}}'],
  'ztc.org.boundaryCross.outsideFolderRead': ['View files outside the workspace (read-only)', '查看工作目录之外的文件', '查看工作目錄之外的檔案'],
  'ztc.org.boundaryCross.outsideFolderWriteTarget': ['Edit outside workspace: {{target}}', '修改工作目录之外的文件：{{target}}', '修改工作目錄之外的檔案：{{target}}'],
  'ztc.org.boundaryCross.outsideFolderWrite': ['Edit files outside the workspace', '修改工作目录之外的文件', '修改工作目錄之外的檔案'],
  'ztc.org.boundaryCross.outsideToolTarget': ['Use tool outside permissions: {{target}}', '使用权限之外的工具：{{target}}', '使用權限之外的工具：{{target}}'],
  'ztc.org.boundaryCross.outsideTool': ['Use a tool outside permissions', '使用权限之外的工具', '使用權限之外的工具'],
  'ztc.org.outsideTool.web': ['Web access', '联网', '聯網'],
  'ztc.org.boundaryCross.installPackageTarget': ['Install software package: {{target}}', '安装软件包：{{target}}', '安裝套件：{{target}}'],
  'ztc.org.boundaryCross.installPackage': ['Install a new software package', '安装新的软件包', '安裝新的套件'],
  'ztc.org.boundaryCross.systemChangeTarget': ['Change system settings or other processes: {{target}}', '改动系统设置或其他进程：{{target}}', '改動系統設定或其他行程：{{target}}'],
  'ztc.org.boundaryCross.systemChange': ['Change system settings or other processes', '改动系统设置或其他进程', '改動系統設定或其他行程'],
  'ztc.org.boundaryCross.serveOthersTarget': ['Let other computers in the network open the page from the folder {{target}}', '让同一网络里的其他电脑也能打开文件夹 {{target}} 里的网页', '讓同一網路裡的其他電腦也能打開資料夾 {{target}} 裡的網頁'],
  'ztc.org.boundaryCross.serveOthers': ['Let other computers open a page on this one', '让其他电脑也能打开这台电脑上的网页', '讓其他電腦也能打開這台電腦上的網頁'],
  'ztc.org.boundaryCross.serveOthersWithTarget': ['Let other computers open a page on this one, with {{detail}}', '用 {{detail}} 让其他电脑也能打开这台电脑上的网页', '用 {{detail}} 讓其他電腦也能打開這台電腦上的網頁'],
  'ztc.org.boundaryCross.serveFolderTarget': ['Show the folder {{target}} as a page in the browser; everything in it can be opened there', '把文件夹 {{target}} 当网页在浏览器里打开，里面的文件都能看到', '把資料夾 {{target}} 當網頁在瀏覽器裡打開，裡面的檔案都看得到'],
  'ztc.org.boundaryCross.serveFolder': ['Show a folder as a page in the browser', '把一个文件夹当网页在浏览器里打开', '把一個資料夾當網頁在瀏覽器裡打開'],
  'ztc.org.boundaryCross.secretReadTarget': ['Read protected sensitive data: {{target}}', '读取受保护的敏感内容：{{target}}', '讀取受保護的敏感內容：{{target}}'],
  'ztc.org.boundaryCross.secretRead': ['Read protected sensitive data', '读取受保护的敏感内容', '讀取受保護的敏感內容'],
  'ztc.org.boundaryCross.skipStepTarget': ['Skip required step: {{target}}', '跳过规定环节：{{target}}', '跳過規定環節：{{target}}'],
  'ztc.org.boundaryCross.skipStep': ['Skip a required step', '跳过一个规定环节', '跳過一個規定環節'],
  'ztc.org.boundaryCross.unclearTarget': ['Action Pelago cannot fully check: {{target}}', 'Pelago 无法完全看清的操作：{{target}}', 'Pelago 無法完全看清的操作：{{target}}'],
  'ztc.org.boundaryCross.unclear': ['Run an action Pelago cannot fully check', '执行一项 Pelago 无法完全看清的操作', '執行一項 Pelago 無法完全看清的操作'],
  'ztc.org.boundaryCross.workspaceWorkTarget': ['Go ahead with step: {{target}}', '继续执行这一步：{{target}}', '繼續執行這一步：{{target}}'],
  'ztc.org.boundaryCross.workspaceWork': ['Go ahead with this step', '继续执行这一步', '繼續執行這一步']
}

export const BOUNDARY_ACTION_KEYS: Record<
  Exclude<PelagoBoundaryActionKind, 'git_push'>,
  readonly [withTarget: string, withoutTarget: string]
> = {
  publish: ['ztc.org.boundaryCross.publishTarget', 'ztc.org.boundaryCross.publish'],
  deploy: ['ztc.org.boundaryCross.deployTarget', 'ztc.org.boundaryCross.deploy'],
  send_mail: ['ztc.org.boundaryCross.sendMailTarget', 'ztc.org.boundaryCross.sendMail'],
  send_im: ['ztc.org.boundaryCross.sendImTarget', 'ztc.org.boundaryCross.sendIm'],
  web_send: ['ztc.org.boundaryCross.webSendTarget', 'ztc.org.boundaryCross.webSend'],
  browser_act: ['ztc.org.boundaryCross.browserActTarget', 'ztc.org.boundaryCross.browserAct'],
  a2a_send: ['ztc.org.boundaryCross.a2aSendTarget', 'ztc.org.boundaryCross.a2aSend'],
  service_call: ['ztc.org.boundaryCross.serviceCallTarget', 'ztc.org.boundaryCross.serviceCall'],
  server_change: ['ztc.org.boundaryCross.serverChangeTarget', 'ztc.org.boundaryCross.serverChange'],
  pay: ['ztc.org.boundaryCross.payTarget', 'ztc.org.boundaryCross.pay'],
  lasting_delete: ['ztc.org.boundaryCross.lastingDeleteTarget', 'ztc.org.boundaryCross.lastingDelete'],
  outside_folder_read: ['ztc.org.boundaryCross.outsideFolderReadTarget', 'ztc.org.boundaryCross.outsideFolderRead'],
  outside_folder_write: ['ztc.org.boundaryCross.outsideFolderWriteTarget', 'ztc.org.boundaryCross.outsideFolderWrite'],
  outside_tool: ['ztc.org.boundaryCross.outsideToolTarget', 'ztc.org.boundaryCross.outsideTool'],
  install_package: ['ztc.org.boundaryCross.installPackageTarget', 'ztc.org.boundaryCross.installPackage'],
  system_change: ['ztc.org.boundaryCross.systemChangeTarget', 'ztc.org.boundaryCross.systemChange'],
  serve_others: ['ztc.org.boundaryCross.serveOthersTarget', 'ztc.org.boundaryCross.serveOthers'],
  serve_folder: ['ztc.org.boundaryCross.serveFolderTarget', 'ztc.org.boundaryCross.serveFolder'],
  secret_read: ['ztc.org.boundaryCross.secretReadTarget', 'ztc.org.boundaryCross.secretRead'],
  skip_step: ['ztc.org.boundaryCross.skipStepTarget', 'ztc.org.boundaryCross.skipStep'],
  unclear: ['ztc.org.boundaryCross.unclearTarget', 'ztc.org.boundaryCross.unclear'],
  workspace_work: ['ztc.org.boundaryCross.workspaceWorkTarget', 'ztc.org.boundaryCross.workspaceWork']
}

/** For an action whose file is known besides the place it goes to. */
export const BOUNDARY_DETAIL_KEYS: Partial<Record<PelagoBoundaryActionKind, string>> = {
  publish: 'ztc.org.boundaryCross.publishFileTarget',
  server_change: 'ztc.org.boundaryCross.serverSendTarget',
  serve_others: 'ztc.org.boundaryCross.serveOthersWithTarget'
}

/** Headlines named by what is done, where the boundary alone says too little. */
export const ACTION_HEADLINE_KEYS: Partial<Record<PelagoBoundaryActionKind, string>> = {
  server_change: 'ztc.org.boundaryAsk.serverChange',
  pay: 'ztc.org.boundaryAsk.pay',
  serve_others: 'ztc.org.boundaryAsk.serveOthers'
}
