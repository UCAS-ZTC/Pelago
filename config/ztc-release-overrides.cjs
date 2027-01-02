// Pelago (Built on Orca) cross-platform packaging overrides for releases published to UCAS-ZTC/Pelago.
// Activated only when ZTC_ORCA_RELEASE=1 so upstream scripts and local dev builds stay unaffected.

const { resolve } = require('node:path')
const { isWindowsArm64Build } = require('./windows-package-architecture.cjs')
const {
  PELAGO_MACOS_FOLDER_USAGE_DESCRIPTIONS
} = require('./scripts/desktop-distribution/macos/macos-folder-usage-descriptions.cjs')

const ZTC_RELEASE_OWNER = process.env.ZTC_RELEASE_OWNER?.trim() || 'UCAS-ZTC'
const ZTC_RELEASE_REPO = process.env.ZTC_RELEASE_REPO?.trim() || 'Pelago'

const PELAGO_PRODUCT_NAME = 'Pelago'
const PELAGO_COPYRIGHT = 'Copyright © 2026 Pelago Contributors'
const PELAGO_DESCRIPTION = 'Pelago — AI Company OS & Focused Coding Workspace'
const PELAGO_AUTHOR = 'Pelago Contributors'
// Matches INSTALL_BUNDLE_IDS in src/main/uninstall/orca-install-identity.ts.
const PELAGO_MAC_APP_ID = 'com.pelago.app'
// Own identity since 0.2.25, so that Pelago and an original Orca no longer replace each other. The
// installer takes over from Orca.exe / com.stablyai.orca: config/nsis/pelago-former-install.nsh.
// Keep the appId in sync with BASE_APP_USER_MODEL_ID in
// src/main/startup/profile-startup/dev-instance-identity.ts, or notifications lose their name.
const PELAGO_WIN_APP_ID = 'com.ucasztc.pelago'
const PELAGO_WIN_EXECUTABLE_NAME = 'Pelago'
const PELAGO_MAC_ARTIFACT_NAME = 'Pelago-${version}-${arch}.${ext}'
const PELAGO_LINUX_ARTIFACT_NAME = 'Pelago-${version}-${arch}.${ext}'

function getPelagoWindowsInstallerArtifactName(env = process.env) {
  return isWindowsArm64Build(env)
    ? 'Pelago-${version}-windows-setup-arm64.${ext}'
    : 'Pelago-${version}-windows-setup.${ext}'
}

function resolvePelagoReleaseTarget(
  argv = process.argv,
  platform = process.platform,
  env = process.env
) {
  const winFlags = new Set(['--win', '-w', '--windows'])
  const macFlags = new Set(['--mac', '-m', '-o', '--macos'])
  const linuxFlags = new Set(['--linux', '-l'])
  const hasWin = argv.some((arg) => winFlags.has(arg))
  const hasMac = argv.some((arg) => macFlags.has(arg))
  const hasLinux = argv.some((arg) => linuxFlags.has(arg))

  if (hasWin) {
    return 'win32'
  }
  if (hasMac && !hasLinux) {
    return 'darwin'
  }
  if (hasLinux) {
    return 'linux'
  }

  const envTarget = env?.PELAGO_RELEASE_TARGET?.trim().toLowerCase()
  if (envTarget === 'win' || envTarget === 'win32' || envTarget === 'windows') {
    return 'win32'
  }
  if (envTarget === 'mac' || envTarget === 'macos' || envTarget === 'darwin') {
    return 'darwin'
  }
  if (envTarget === 'linux') {
    return 'linux'
  }

  if (platform === 'win32' || platform === 'darwin' || platform === 'linux') {
    return platform
  }
  return 'linux'
}

function buildPelagoMacExtendInfo(baseExtendInfo = {}) {
  const next = {}
  for (const [key, value] of Object.entries(baseExtendInfo ?? {})) {
    next[key] = typeof value === 'string' ? value.replace(/\bOrca\b/g, PELAGO_PRODUCT_NAME) : value
  }
  return {
    ...next,
    NSAppleEventsUsageDescription:
      next.NSAppleEventsUsageDescription ??
      'Pelago allows terminal-launched developer tools to automate local apps when you request it.',
    NSCameraUsageDescription:
      'Pelago requests access to your camera for video, image capture, and QR workflows when you request it.',
    NSMicrophoneUsageDescription:
      'Pelago requests access to your microphone for voice dictation and audio input when you request it.',
    ...PELAGO_MACOS_FOLDER_USAGE_DESCRIPTIONS
  }
}

function applyZtcElectronBuilderOverrides(config, options = {}) {
  const env = options.env ?? process.env
  const argv = options.argv ?? process.argv
  const platform = options.platform ?? process.platform

  if (env.ZTC_ORCA_RELEASE !== '1') {
    return config
  }

  const ztcBuildVersion = env.ZTC_BUILD_VERSION?.trim() || undefined
  const targetPlatform = resolvePelagoReleaseTarget(argv, platform, env)
  const isWinTarget = targetPlatform === 'win32'
  const isMacTarget = targetPlatform === 'darwin'
  const pelagoMacAppId = env.PELAGO_MAC_APP_ID?.trim() || PELAGO_MAC_APP_ID
  const releaseOwner = env.ZTC_RELEASE_OWNER?.trim() || 'UCAS-ZTC'
  const releaseRepo = env.ZTC_RELEASE_REPO?.trim() || 'Pelago'

  const pelagoWinSignPublisher = env.PELAGO_WIN_SIGN_PUBLISHER?.trim() || undefined
  const existingSigntoolOptions = config.win?.signtoolOptions
    ? { ...config.win.signtoolOptions }
    : {}
  if (pelagoWinSignPublisher) {
    existingSigntoolOptions.publisherName = pelagoWinSignPublisher
  } else {
    // Unsigned fork builds must omit SignPath publisherName and disable Authenticode signature verification
    // so subsequent ZTC fork releases can auto-update cleanly via electron-updater.
    delete existingSigntoolOptions.publisherName
  }
  const verifyUpdateCodeSignature = Boolean(pelagoWinSignPublisher)

  // extraMetadata.productName stays unset: it would move the data folder of every Windows installation.
  return {
    ...config,
    appId: isMacTarget ? pelagoMacAppId : isWinTarget ? PELAGO_WIN_APP_ID : config.appId,
    productName: PELAGO_PRODUCT_NAME,
    compression: 'maximum',
    copyright: PELAGO_COPYRIGHT,
    protocols: [{ name: PELAGO_PRODUCT_NAME, schemes: ['pelago', 'orca'] }],
    extraMetadata: {
      ...config.extraMetadata,
      description: PELAGO_DESCRIPTION,
      author: PELAGO_AUTHOR,
      ...(ztcBuildVersion ? { version: ztcBuildVersion } : {})
    },
    win: {
      ...config.win,
      executableName: PELAGO_WIN_EXECUTABLE_NAME,
      signtoolOptions: existingSigntoolOptions,
      verifyUpdateCodeSignature
    },
    nsis: {
      ...config.nsis,
      ...(isWinTarget ? { include: resolve(__dirname, 'nsis', 'pelago-installer.nsh') } : {}),
      artifactName: getPelagoWindowsInstallerArtifactName(env),
      shortcutName: PELAGO_PRODUCT_NAME,
      uninstallDisplayName: PELAGO_PRODUCT_NAME
    },
    mac: {
      ...config.mac,
      appId: pelagoMacAppId,
      artifactName: PELAGO_MAC_ARTIFACT_NAME,
      extendInfo: buildPelagoMacExtendInfo(config.mac?.extendInfo)
    },
    dmg: {
      ...config.dmg,
      title: `${PELAGO_PRODUCT_NAME} \${version}`,
      artifactName: PELAGO_MAC_ARTIFACT_NAME
    },
    linux: {
      ...config.linux,
      maintainer: PELAGO_AUTHOR,
      vendor: PELAGO_AUTHOR,
      description: PELAGO_DESCRIPTION,
      desktop: {
        ...config.linux?.desktop,
        entry: {
          ...config.linux?.desktop?.entry,
          Name: PELAGO_PRODUCT_NAME,
          Comment: PELAGO_DESCRIPTION
        }
      }
    },
    appImage: {
      ...config.appImage,
      artifactName: PELAGO_LINUX_ARTIFACT_NAME
    },
    deb: {
      ...config.deb,
      maintainer: PELAGO_AUTHOR,
      vendor: PELAGO_AUTHOR,
      artifactName: PELAGO_LINUX_ARTIFACT_NAME
    },
    rpm: {
      ...config.rpm,
      maintainer: PELAGO_AUTHOR,
      vendor: PELAGO_AUTHOR,
      artifactName: PELAGO_LINUX_ARTIFACT_NAME
    },
    publish: {
      ...(typeof config.publish === 'object' && !Array.isArray(config.publish)
        ? config.publish
        : {}),
      provider: 'github',
      owner: releaseOwner,
      repo: releaseRepo,
      releaseType: 'draft'
    }
  }
}

module.exports = {
  ZTC_RELEASE_OWNER,
  ZTC_RELEASE_REPO,
  PELAGO_PRODUCT_NAME,
  PELAGO_COPYRIGHT,
  PELAGO_DESCRIPTION,
  PELAGO_AUTHOR,
  PELAGO_MAC_APP_ID,
  PELAGO_WIN_APP_ID,
  PELAGO_WIN_EXECUTABLE_NAME,
  PELAGO_MAC_ARTIFACT_NAME,
  PELAGO_LINUX_ARTIFACT_NAME,
  getPelagoWindowsInstallerArtifactName,
  resolvePelagoReleaseTarget,
  buildPelagoMacExtendInfo,
  applyZtcElectronBuilderOverrides
}
