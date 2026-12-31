// Code inside a command or a script that deletes or reaches the network.
export const INLINE_DELETE_RE =
  /\brmtree\b|\brmsync\b|\brmdirsync\b|\bunlinksync\b|\bos\.(?:remove|unlink|rmdir)|\bfs\.(?:promises\.)?rm|\.unlink\s*\(|\.delete\s*\(\s*\)|::delete\s*\(|\s-delete\b|\brobocopy\b[^;&|\n]*\s\/(?:mir|purge|mov|move)\b|\bdrop\s+(?:table|database|schema)\b|\bdelete\s+from\b/i
export const INLINE_NET_RE =
  /\bnet\.webclient\b|\bhttpclient\b|\bdownload(?:file|string|data)\s*\(|\burlopen\b|\burlretrieve\b|\bfetch\s*\(|\b(?:requests|httpx)\.(?:get|post|put|patch|delete|request|stream|session|client)\b|\bhttps?['"]?\)?\.(?:get|request)\s*\(|\b(?:smtplib|paramiko|ftplib|imaplib|poplib|aiohttp|pycurl|nodemailer|ssh2|websockets|urllib3|urllib\.request|http\.client|xmlrpc\.client)\b|\bnew\s+WebSocket\s*\(|\bwebbrowser\.open\b|\b(?:socket|dns)(?:\.promises)?\.(?:gethostby\w+|getaddrinfo|create_connection|lookup|resolve\w*)\b/i
