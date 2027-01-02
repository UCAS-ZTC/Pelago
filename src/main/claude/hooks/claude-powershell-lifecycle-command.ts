import { win32 } from 'node:path'
import { dataDirNameOfHookScript } from '../../agent-hooks/installation/scripts/managed-hook-script-path'
import { quotePowerShellLiteral } from '../../../shared/shell/launch/powershell-native-argument'

/** Finds the script below the user's profile when it runs, so that the command stays free of the full path. */
export function getWindowsPowerShellLifecycleCommand(scriptPath: string): string {
  const scriptFileName = win32.basename(scriptPath)
  const quotedRelativePath = quotePowerShellLiteral(
    `${dataDirNameOfHookScript(scriptPath)}\\agent-hooks\\${scriptFileName}`
  )
  return (
    `$scriptPath = Join-Path $env:USERPROFILE ${quotedRelativePath}; ` +
    'if (Test-Path -LiteralPath $scriptPath -PathType Leaf) { & $scriptPath; exit $LASTEXITCODE }; ' +
    "[Console]::In.ReadToEnd() | Out-Null; Write-Output '{}'; exit 0"
  )
}
