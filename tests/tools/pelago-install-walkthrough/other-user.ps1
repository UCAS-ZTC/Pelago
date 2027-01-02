# Runs inside the account that other-user.mjs has made. Takes what it needs from start.json beside it and
# leaves output.log and exit.txt there. ASCII only: this PowerShell reads a file without a mark as ANSI.
$ErrorActionPreference = 'Stop'
$folder = $PSScriptRoot
foreach ($name in 'OTHER_USER_PASSWORD', 'GH_TOKEN', 'GITHUB_TOKEN') {
  Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
}
try {
  $start = [IO.File]::ReadAllText("$folder\start.json", [Text.Encoding]::UTF8) | ConvertFrom-Json
  foreach ($entry in $start.env.PSObject.Properties) { Set-Item -LiteralPath "Env:$($entry.Name)" $entry.Value }
  $env:USERPROFILE = [Environment]::GetFolderPath('UserProfile')
  $env:APPDATA = [Environment]::GetFolderPath('ApplicationData')
  $env:LOCALAPPDATA = [Environment]::GetFolderPath('LocalApplicationData')
  $env:USERNAME = [Environment]::UserName
  $env:HOMEDRIVE = $env:USERPROFILE.Substring(0, 2)
  $env:HOMEPATH = $env:USERPROFILE.Substring(2)
  $env:TEMP = "$env:LOCALAPPDATA\Temp"
  $env:TMP = $env:TEMP
  New-Item -ItemType Directory -Force $env:TEMP | Out-Null
  Set-Location $start.folder
  # Written by node itself, so that Chinese names stay whole.
  & $start.node "$($start.script)"
  [IO.File]::WriteAllText("$folder\exit.txt", "$LASTEXITCODE")
} catch {
  [IO.File]::AppendAllText("$folder\output.log", "$_`n$($_.ScriptStackTrace)`n")
  [IO.File]::WriteAllText("$folder\exit.txt", '99')
}
