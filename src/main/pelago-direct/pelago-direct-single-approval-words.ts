// Shared word/pattern list for operations that always require standalone approval (never auto-allowed).
import { CERTUTIL_BEYOND_HASH_RE } from './pelago-direct-file-hash-command'

/** The name anywhere it stands as a word of its own, also after a folder path or inside quotes. */
const anywhere = (names: string): RegExp =>
  new RegExp(
    String.raw`(?:^|[\s;&|("'\x60/\\{=])(?:${names})(?:\.(?:exe|cmd|bat|ps1|com))?(?=$|[\s;&|)"'\x60}])`,
    'i'
  )

/**
 * Words that delete, publish, reach the network, change the system, or hide what runs, wherever they stand.
 * Together with the programs in `pelago-direct-command-programs` this recognizes known forms only; script files
 * are inspected separately by `pelago-direct-script-inspect`.
 */
export const SINGLE_APPROVAL_WORDS: readonly RegExp[] = [
  // Deleting
  anywhere('rm|rmdir|del|remove-item|rimraf|shred|unlink|clear-content'),
  /\brmtree\b|\brmsync\b|\brmdirsync\b|\bunlinksync\b|\bos\.(?:remove|unlink|rmdir|removedirs)|\bfs\.(?:promises\.)?rm|\.unlink\s*\(|\.delete\s*\(\s*\)|::delete\s*\(|\s-delete\b/i,
  /\brobocopy\b[^;&|\n]*\s\/(?:mir|purge|mov|move)\b/i,
  /\bdrop\s+(?:table|database|schema)\b|\bdelete\s+from\b/i,
  // Process spawning inside inline scripts
  /\b(?:os\.(?:system|popen|exec\w*|spawn\w*)|subprocess\.(?:run|Popen|call|check_call|check_output|getoutput|getstatusoutput)|child_process)\b/,
  // System and other processes
  anywhere('mkfs[.\\w]*|diskpart|sudo|doas|runas|regedit|schtasks|crontab|systemctl|launchctl|setx|netsh|mklink'),
  anywhere('icacls|takeown|chown|pkill|killall|taskkill|stop-process|set-executionpolicy'),
  anywhere('new-service|register-scheduledtask|restart-computer|stop-computer|start-process|invoke-command|set-alias|new-alias|set-itemproperty|remove-itemproperty|start-job'),
  /\bsetenvironmentvariable\s*\(|\bhk(?:cu|lm|cr|u|ey_\w+):?\\/i,
  // PowerShell .NET / COM / reflection / file-delete / process-launch escapes
  /\[(?:system\.)?net\.[\w.]+\]/i,
  /\[(?:system\.)?diagnostics\.process\]/i,
  /\[(?:system\.)?io\.(?:file|directory)\]::(?:delete|move|copy|replace)\b/i,
  /\[(?:system\.)?reflection\.[\w.]+\]/i,
  /\bnew-object\b[^;&|\n]*(?:net\.|system\.net|webclient|httpclient|tcpclient|udpclient|-comobject\b|wscript\.|shell\.application|msxml|xmlhttp|adodb|scripting\.filesystemobject)/i,
  // Publishing, billing, and remote state
  /\bgit\s+push\b/i,
  anywhere('kubectl|terraform|pulumi|ansible-playbook|gcloud|vercel|netlify|wrangler|flyctl|heroku|firebase|stripe|doctl|aliyun|tccli|gsutil|azcopy|s3cmd'),
  // Network and outbound sending
  anywhere('curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|bitsadmin|xh|httpie|wscat|websocat|grpcurl'),
  CERTUTIL_BEYOND_HASH_RE,
  anywhere('scp|sftp|rsync|rclone|ncat|netcat|socat|telnet|sendmail|send-mailmessage|mailx|mutt|msmtp'),
  /\bnet\.webclient\b|\bhttpclient\b|\bdownload(?:file|string|data)\s*\(|\burlopen\b|\burlretrieve\b|\bfetch\s*\(/i,
  /\b(?:requests|httpx)\.(?:get|post|put|patch|delete|request|stream|session|client)\b|\bhttps?['"]?\)?\.(?:get|request)\s*\(/i,
  /\b(?:smtplib|paramiko|ftplib|imaplib|poplib|aiohttp|pycurl|nodemailer|ssh2|websockets|urllib3|urllib\.request)\b/i,
  /\b(?:import\s+(?:[\w.,\s]+,\s*)?socket\b|from\s+socket\s+import\b|socket\.(?:socket|create_connection|create_server|connect|sendto)\b|__import__\s*\(\s*['"](?:socket|smtplib|paramiko|ftplib|http|urllib)['"])/i,
  /\b(?:http\.client|xmlrpc\.client|(?:net|tls)['"]?\)?\.(?:connect|createConnection)\s*\(|dgram['"]?\)?\.createSocket\s*\(|new\s+WebSocket\s*\(|webbrowser\.open)\b/i,
  anywhere('install-module|install-package|install-script'),
  // The names that tell Pelago which employee is calling. Without them a command counts as the owner's own.
  /\b(?:ORCA|PELAGO)_(?!CLI_COMMAND\b)[A-Z][A-Z_]{2,}\b/,
  /\b(?:ANTIGRAVITY_CONVERSATION_ID|CODEX_THREAD_ID)\b/,
  /\benv\s+(?:\S+\s+)*?(?:-\w*[iu]\w*|--ignore-environment|--unset(?:=\S*)?|-)(?=\s)/,
  /-UseNewEnvironment\b/i,
  // Hidden or generated commands
  anywhere('iex|invoke-expression|mshta|rundll32|regsvr32'),
  // Loading one of these libraries of Windows runs nothing; Add-Type with source text compiles and runs it.
  /(?:^|[\s;&|("'\x60{=])add-type(?!\s+-assemblyname\s+["']?(?:system\.drawing|system\.io\.compression(?:\.filesystem)?|system\.web|system\.xml\.linq)["']?\s*(?:[;)}\r\n]|$))/i,
  /\b(?:diagnostics\.)?process\]::start\b/i,
  // `-Encoding utf8` of a cmdlet inside the command is not the switch for an encoded command.
  /\b(?:powershell|pwsh)\b[^;&|\n]*\s[-/]e(?!ncoding\b)(?:c|n\w*)?\s/i,
  /\bfrombase64string\b|\bbase64\b[^|\n]*\s(?:-d|--decode)\b/i,
  // Secrets
  anywhere('printenv|cmdkey|get-credential|convertfrom-securestring'),
  /(?:^|[\s"'`(=,;])env:(?=$|[\w\\*;|)])|\/proc\/[^\s/]+\/environ\b/i,
  /\$env:\w*(?:api_?key|token|secret|passw(?:or)?d|credential)/i,
  /\$\{?[A-Z0-9_]*(?:API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)(?![A-Za-z])/
]
