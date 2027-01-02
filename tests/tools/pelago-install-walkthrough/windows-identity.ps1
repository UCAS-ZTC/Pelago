# What Windows knows about Pelago and about an original Orca, as one JSON document. Changes nothing.
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$apps = foreach ($hive in 'HKCU', 'HKLM') {
  Get-ItemProperty "${hive}:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" |
    Where-Object { $_.DisplayName -match '^(Pelago|Orca)' } |
    ForEach-Object {
      [pscustomobject]@{
        hive = $hive; key = $_.PSChildName; name = $_.DisplayName; version = $_.DisplayVersion
        uninstall = $_.UninstallString; quiet = $_.QuietUninstallString
      }
    }
}

$shell = New-Object -ComObject WScript.Shell
$explorer = New-Object -ComObject Shell.Application
$folders = [ordered]@{
  desktop = [Environment]::GetFolderPath('Desktop')
  startMenu = [Environment]::GetFolderPath('Programs')
  taskbar = "$env:APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"
  commonStartMenu = [Environment]::GetFolderPath('CommonPrograms')
}
$links = foreach ($place in $folders.Keys) {
  Get-ChildItem -LiteralPath $folders[$place] -Filter '*.lnk' | ForEach-Object {
    $link = $shell.CreateShortcut($_.FullName)
    if ($link.TargetPath -match '\\(Pelago|Orca)\.exe$') {
      $item = $explorer.NameSpace($folders[$place]).ParseName($_.Name)
      [pscustomobject]@{
        place = $place; name = $_.BaseName; target = $link.TargetPath; arguments = $link.Arguments
        folder = $link.WorkingDirectory; appId = [string]$item.ExtendedProperty('System.AppUserModel.ID')
      }
    }
  }
}

function Default-Of($key) {
  $item = Get-Item -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\$key"
  if ($item) { [string]$item.GetValue('') } else { '' }
}
$types = foreach ($extension in '.md', '.markdown', '.mdx', '.csv', '.tsv') {
  $key = Get-Item -LiteralPath "Registry::HKEY_CURRENT_USER\Software\Classes\$extension\OpenWithProgids"
  if ($key) { $key.GetValueNames() | Where-Object { $_ } | ForEach-Object { "$extension $_" } }
}

[pscustomobject]@{
  apps = @($apps)
  links = @($links)
  commands = [pscustomobject]@{
    pelago = Default-Of 'pelago\shell\open\command'
    orca = Default-Of 'orca\shell\open\command'
    pelagoMarkdown = Default-Of 'Pelago.Markdown\shell\open\command'
    pelagoTabular = Default-Of 'Pelago.Tabular\shell\open\command'
    orcaMarkdown = Default-Of 'Orca.Markdown\shell\open\command'
    orcaTabular = Default-Of 'Orca.Tabular\shell\open\command'
    explorerMenu = Default-Of 'Directory\shell\Pelago\command'
  }
  types = @($types)
  path = [string](Get-Item 'Registry::HKEY_CURRENT_USER\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')
  startApps = @(Get-StartApps | Where-Object { $_.Name -match 'Pelago|Orca' -or $_.AppID -match 'pelago|orca' } |
    ForEach-Object { [pscustomobject]@{ name = $_.Name; appId = $_.AppID } })
  processes = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(Pelago|Orca)\.exe$' } |
    ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; path = $_.ExecutablePath; command = $_.CommandLine } })
} | ConvertTo-Json -Depth 5 -Compress
