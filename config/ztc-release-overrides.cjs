// Pelago (Built on Orca) packaging overrides for unsigned Windows self-builds published to UCAS-ZTC/Pelago.
// Activated only when ZTC_ORCA_RELEASE=1 so upstream scripts and local dev builds stay unaffected.

const { resolve } = require('node:path')
const { isWindowsArm64Build } = require('./windows-package-architecture.cjs')

const ZTC_RELEASE_OWNER = process.env.ZTC_RELEASE_OWNER?.trim() || 'UCAS-ZTC'
const ZTC_RELEASE_REPO = process.env.ZTC_RELEASE_REPO?.trim() || 'Pelago'

function getPelagoWindowsInstallerArtifactName(env = process.env) {
  return isWindowsArm64Build(env)
    ? 'Pelago-${version}-windows-setup-arm64.${ext}'
    : 'Pelago-${version}-windows-setup.${ext}'
}

function isWindowsReleaseBrandingTarget(argv = process.argv, platform = process.platform) {
  const winFlags = new Set(['--win', '-w', '--windows'])
  const nonWinFlags = new Set(['--mac', '-m', '-o', '--macos', '--linux', '-l'])
  const hasWin = argv.some((arg) => winFlags.has(arg))
  const hasNonWin = argv.some((arg) => nonWinFlags.has(arg))
  if (hasNonWin) {
    return false
  }
  if (hasWin) {
    return true
  }
  return platform === 'win32'
}

function applyZtcElectronBuilderOverrides(config) {
  if (process.env.ZTC_ORCA_RELEASE !== '1') {
    return config
  }

  const ztcBuildVersion = process.env.ZTC_BUILD_VERSION?.trim() || undefined
  const applyWinProductName = isWindowsReleaseBrandingTarget(process.argv, process.platform)
  const existingSigntoolOptions = config.win?.signtoolOptions
    ? { ...config.win.signtoolOptions }
    : {}
  // Unsigned fork builds must omit SignPath publisherName and disable Authenticode signature verification
  // so subsequent ZTC fork releases can auto-update cleanly via electron-updater.
  delete existingSigntoolOptions.publisherName

  const pelagoDescription = 'Pelago — AI Company OS & Focused Coding Workspace'
  const pelagoAuthor = 'Pelago Contributors'

  // Keep appId, win.executableName ('Orca'), and omit extraMetadata.productName so
  // existing installs upgrade in place without drifting %APPDATA%\Orca or breaking moved-dir updates.
  return {
    ...config,
    compression: 'maximum',
    copyright: 'Copyright © 2026 Pelago Contributors',
    protocols: [{ name: 'Pelago', schemes: ['pelago', 'orca'] }],
    ...(applyWinProductName ? { productName: 'Pelago' } : {}),
    extraMetadata: {
      ...config.extraMetadata,
      description: pelagoDescription,
      author: pelagoAuthor,
      ...(ztcBuildVersion ? { version: ztcBuildVersion } : {})
    },
    win: {
      ...config.win,
      signtoolOptions: existingSigntoolOptions,
      verifyUpdateCodeSignature: false
    },
    nsis: {
      ...config.nsis,
      ...(applyWinProductName && process.platform === 'win32'
        ? { include: resolve(__dirname, 'nsis', 'pelago-installer.nsh') }
        : {}),
      artifactName: getPelagoWindowsInstallerArtifactName(process.env),
      shortcutName: 'Pelago',
      uninstallDisplayName: 'Pelago'
    },
    publish: {
      ...(typeof config.publish === 'object' && !Array.isArray(config.publish)
        ? config.publish
        : {}),
      provider: 'github',
      owner: ZTC_RELEASE_OWNER,
      repo: ZTC_RELEASE_REPO,
      releaseType: 'release'
    }
  }
}

module.exports = {
  ZTC_RELEASE_OWNER,
  ZTC_RELEASE_REPO,
  getPelagoWindowsInstallerArtifactName,
  applyZtcElectronBuilderOverrides
}
