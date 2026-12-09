const { chmodSync, existsSync } = require('node:fs')
const { join } = require('node:path')

// Keep all relay platforms when PELAGO_BUNDLE_ALL_RIPGREP=1; slim builds ship only host (+ linux-x64 on Windows for WSL).
const BUNDLED_RIPGREP_PLATFORMS = [
  'linux-x64',
  'linux-arm64',
  'darwin-x64',
  'darwin-arm64',
  'win32-x64',
  'win32-arm64'
]
const RIPGREP_PACKAGE_BIN_DIR = 'node_modules/@vscode/ripgrep-universal/bin'
const RIPGREP_RESOURCE_DIR = 'ripgrep'

function ripgrepBinaryName(platform) {
  return platform.startsWith('win32-') ? 'rg.exe' : 'rg'
}

function getBundledRipgrepPlatforms(
  targetPlatform = process.platform,
  targetArch = process.arch,
  env = process.env
) {
  if (env.PELAGO_BUNDLE_ALL_RIPGREP === '1') {
    return [...BUNDLED_RIPGREP_PLATFORMS]
  }
  const arch = targetArch === 'arm64' || targetArch === 3 ? 'arm64' : 'x64'
  if (targetPlatform === 'win32') {
    return [`win32-${arch}`, `linux-${arch}`]
  }
  if (targetPlatform === 'darwin') {
    return [`darwin-${arch}`]
  }
  if (targetPlatform === 'linux') {
    return [`linux-${arch}`]
  }
  return [...BUNDLED_RIPGREP_PLATFORMS]
}

// Uses electron-builder's ${arch} macro so multi-arch and CLI-selected arch builds always match context.arch in beforePack/afterPack.
function createTargetArchRipgrepExtraResources(targetPlatform, env = process.env) {
  if (env.PELAGO_BUNDLE_ALL_RIPGREP === '1') {
    return [
      {
        from: RIPGREP_PACKAGE_BIN_DIR,
        to: RIPGREP_RESOURCE_DIR,
        filter: BUNDLED_RIPGREP_PLATFORMS.map((platform) => `${platform}/**`)
      },
      { from: 'resources/licenses/ripgrep', to: `${RIPGREP_RESOURCE_DIR}/licenses` }
    ]
  }
  const entries = [
    {
      from: `${RIPGREP_PACKAGE_BIN_DIR}/${targetPlatform}-\${arch}`,
      to: `${RIPGREP_RESOURCE_DIR}/${targetPlatform}-\${arch}`
    }
  ]
  if (targetPlatform === 'win32') {
    entries.push({
      from: `${RIPGREP_PACKAGE_BIN_DIR}/linux-\${arch}`,
      to: `${RIPGREP_RESOURCE_DIR}/linux-\${arch}`
    })
  }
  entries.push({ from: 'resources/licenses/ripgrep', to: `${RIPGREP_RESOURCE_DIR}/licenses` })
  return entries
}

function createBundledRipgrepExtraResources(
  targetPlatform = process.platform,
  targetArch = process.arch,
  env = process.env
) {
  const platforms = getBundledRipgrepPlatforms(targetPlatform, targetArch, env)
  return [
    {
      from: RIPGREP_PACKAGE_BIN_DIR,
      to: RIPGREP_RESOURCE_DIR,
      filter: platforms.map((platform) => `${platform}/**`)
    },
    // Static PCRE2/musl/jemalloc/LLVM libunwind require redistribution notices; copy the whole directory to include future notices.
    { from: 'resources/licenses/ripgrep', to: `${RIPGREP_RESOURCE_DIR}/licenses` }
  ]
}

const bundledRipgrepExtraResources = createBundledRipgrepExtraResources()

// Why: afterPack signs Resources/ripgrep/darwin-* before orcad reseal, and linux/win32 binaries are inert data on macOS.
const bundledRipgrepMacSignIgnore = ['/Contents/Resources/ripgrep/', '/ripgrep/(linux|win32)-']

// Why: electron-builder only warns on a missing extraResources source.
function assertBundledRipgrepInstalled(
  projectDir = join(__dirname, '..'),
  targetPlatform = process.platform,
  targetArch = process.arch,
  env = process.env
) {
  const platforms = getBundledRipgrepPlatforms(targetPlatform, targetArch, env)
  const missing = platforms.filter(
    (platform) =>
      !existsSync(join(projectDir, RIPGREP_PACKAGE_BIN_DIR, platform, ripgrepBinaryName(platform)))
  )
  if (missing.length > 0) {
    throw new Error(
      `@vscode/ripgrep-universal is missing binaries for ${missing.join(', ')}; run pnpm install.`
    )
  }
}

function finalizePackagedRipgrep(
  resourcesDir,
  targetPlatform = process.platform,
  targetArch = process.arch,
  env = process.env
) {
  const platforms = getBundledRipgrepPlatforms(targetPlatform, targetArch, env)
  for (const platform of platforms) {
    const binaryPath = join(
      resourcesDir,
      RIPGREP_RESOURCE_DIR,
      platform,
      ripgrepBinaryName(platform)
    )
    if (!existsSync(binaryPath)) {
      throw new Error(`Packaged app is missing bundled ripgrep: ${binaryPath}`)
    }
    // Why: the upstream tarball's exec bits are not guaranteed after copying.
    chmodSync(binaryPath, 0o755)
  }
}

module.exports = {
  BUNDLED_RIPGREP_PLATFORMS,
  RIPGREP_PACKAGE_BIN_DIR,
  RIPGREP_RESOURCE_DIR,
  ripgrepBinaryName,
  getBundledRipgrepPlatforms,
  createBundledRipgrepExtraResources,
  createTargetArchRipgrepExtraResources,
  assertBundledRipgrepInstalled,
  bundledRipgrepExtraResources,
  bundledRipgrepMacSignIgnore,
  finalizePackagedRipgrep
}
