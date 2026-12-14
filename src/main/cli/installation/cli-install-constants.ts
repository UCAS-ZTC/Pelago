export const PRIMARY_CLI_COMMAND_NAME = 'pelago'
export const LEGACY_CLI_COMMAND_NAME = 'orca'
export const ALL_CLI_COMMAND_NAMES = [PRIMARY_CLI_COMMAND_NAME, LEGACY_CLI_COMMAND_NAME] as const
export const DEFAULT_MAC_COMMAND_PATH = '/usr/local/bin/pelago'
export const DEV_COMMAND_NAME = 'orca-dev'
export const LEGACY_LINUX_COMMAND_NAME = 'orca'
export const DEV_LAUNCHER_DIR = ['cli', 'bin'] as const
// Cold PowerShell start plus the WM_SETTINGCHANGE broadcast exceeded 5 s on low-spec machines.
export const WINDOWS_PATH_WRITE_TIMEOUT_MS = 15_000
