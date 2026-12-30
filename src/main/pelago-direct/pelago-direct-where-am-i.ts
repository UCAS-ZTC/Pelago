// `cd /d "%USERPROFILE%" & echo %CD%`: an employee that looks where it is. It reads no file and changes nothing, and the
// next command starts in the employee's own folder again, yet the owner was asked, as for a password.

// Only names whose value is a folder: `cd $env:API_KEY` prints the key in its error message.
const FOLDER_VARIABLE = String.raw`(?:%(?:cd|userprofile|homedrive|homepath|appdata|localappdata|temp|tmp)%|\$(?:env:)?(?:home|pwd|userprofile|appdata|localappdata|temp|tmp|tmpdir)\b)`
// No share of another computer (`\\host\x`): going there signs in to it.
const FOLDER = String.raw`(?!["']?(?:\\\\|\/\/))(?:"(?:${FOLDER_VARIABLE}|[^"%$\x60()&|;<>])*"|'[^'%$\x60()&|;<>]*'|(?:${FOLDER_VARIABLE}|[^\s"'%$\x60()&|;<>])+)`
const HERE = String.raw`(?:%cd%|\$pwd(?:\.path)?|\$\((?:pwd|get-location)\))`
const STEP_RE = new RegExp(
  `^(?:${[
    String.raw`(?:cd|chdir|pushd|sl|set-location)(?:\s+\/d)?(?:\s+-(?:literal)?path)?(?:\s+${FOLDER})?`,
    'popd|pwd|get-location|gl',
    String.raw`(?:echo|write-output|write-host)\s+(?:"${HERE}"|${HERE})`
  ].join('|')})$`,
  'i'
)
const QUIET_RE = /\s*(?:[12]?>\s*(?:nul|\/dev\/null|\$null)|2>&1)(?=[\s;&|]|$)/gi

/** Every part of the line goes to a folder or says which one it is in; anything else, or any doubt, is false. */
export function onlyLooksWhereItIs(command: string): boolean {
  const parts = command
    .replace(QUIET_RE, '')
    .split(/&&|\|\||[&;\n]/)
    .map((part) => part.trim())
  return parts.every((part) => STEP_RE.test(part))
}
