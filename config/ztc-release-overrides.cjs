// Pelago (Built on Orca) packaging overrides for unsigned Windows self-builds published to UCAS-ZTC/Pelago.
// Activated only when ZTC_ORCA_RELEASE=1 so upstream scripts and local dev builds stay unaffected.

const ZTC_RELEASE_OWNER = process.env.ZTC_RELEASE_OWNER?.trim() || 'UCAS-ZTC'
const ZTC_RELEASE_REPO = process.env.ZTC_RELEASE_REPO?.trim() || 'Pelago'

function applyZtcElectronBuilderOverrides(config) {
  if (process.env.ZTC_ORCA_RELEASE !== '1') {
    return config
  }

  const ztcBuildVersion = process.env.ZTC_BUILD_VERSION?.trim() || undefined
  const existingSigntoolOptions = config.win?.signtoolOptions
    ? { ...config.win.signtoolOptions }
    : {}
  // Unsigned fork builds must omit SignPath publisherName and disable Authenticode signature verification
  // so subsequent ZTC fork releases can auto-update cleanly via electron-updater.
  delete existingSigntoolOptions.publisherName

  return {
    ...config,
    ...(ztcBuildVersion
      ? {
          extraMetadata: {
            ...config.extraMetadata,
            version: ztcBuildVersion
          }
        }
      : {}),
    win: {
      ...config.win,
      signtoolOptions: existingSigntoolOptions,
      verifyUpdateCodeSignature: false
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
  applyZtcElectronBuilderOverrides
}
