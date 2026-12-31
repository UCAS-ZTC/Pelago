// Strict subcommand-aware target parsers for gh/glab, cloud/infra deploy tools, and package publishers.
import { JS_OPTIONS } from './pelago-direct-command-installers'
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'
import type { GitPushRepoContext } from './pelago-direct-git-push-context'
import {
  formatGhPublishDisplay,
  parseGhPublicPublishTarget
} from './pelago-direct-boundary-gh-publish'
import {
  hasDynamicShellToken,
  parseRepoUrlInfo,
  type ParsedCommandTarget
} from './pelago-direct-boundary-git-delete'

const DEPLOY_PROGS = new Set([
  'vercel', 'netlify', 'wrangler', 'flyctl', 'fly', 'heroku', 'firebase', 'kubectl', 'terraform', 'tofu',
  'pulumi', 'ansible-playbook', 'ansible', 'helm', 'gcloud', 'aws', 'az', 'docker', 'podman',
  'doctl', 'aliyun', 'tccli', 'gsutil', 'azcopy', 's3cmd', 'deploy', 'gh-pages', 'semantic-release', 'surge'
])
const PUBLISH_PROGS = new Set([
  'npm', 'pnpm', 'yarn', 'bun', 'cargo', 'twine', 'poetry', 'uv', 'gem',
  'dotnet', 'nuget', 'mvn', 'hf', 'huggingface-cli'
])
const SINGLE_REGISTRY_PUBLISHERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'gem'])

const DEPLOY_DESTRUCTIVE_RE =
  /^(?:delete|destroy|rm|rmi|remove|down|uninstall|drain|cordon|prune|purge|terminate|drop|wipe|rb|rmdir|del|cleanup|clean|delete-\S+|terminate-\S+|remove-\S+)$/i
const DEPLOY_UPLOAD_RE = /^(?:apply|deploy|up|push|install|upgrade|cp|sync|upload|publish|release|create-deployment)$/i
const GH_DANGEROUS_TOP = new Set(['secret', 'auth', 'ssh-key', 'gpg-key', 'api', 'variable'])
const GH_SECRET_TOP = new Set(['secret', 'auth', 'ssh-key', 'gpg-key'])
const GH_DESTRUCTIVE_SUB = new Set(['delete', 'delete-asset', 'archive'])
const GH_STANDALONE_SUB = new Set(['merge', 'close', 'transfer', 'rename'])
const GH_SCOPED_PAIRS = new Set([
  'pr:create', 'pr:comment', 'pr:edit', 'pr:review', 'pr:ready',
  'mr:create', 'mr:note', 'mr:update',
  'issue:create', 'issue:comment', 'issue:edit',
  'release:create', 'release:upload', 'release:edit'
])
const NPM_SECRET_SUBS = new Set(['token', 'login', 'adduser', 'logout', 'profile'])
const NPM_STANDALONE_SUBS = new Set(['deprecate', 'owner', 'access', 'org', 'team'])

function scalesToZero(args: readonly string[]): boolean {
  if (!args.some((a) => a.toLowerCase() === 'scale')) {
    return false
  }
  return args.some((arg, i) => {
    if (/^--replicas=0$/i.test(arg) || /^--count=0$/i.test(arg)) {
      return true
    }
    if (/^--(?:replicas|count)$/i.test(arg) && args[i + 1] === '0') {
      return true
    }
    return false
  })
}

function extractRepoFlagValue(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!
    if (a === '-R' || a === '--repo') {
      return args[i + 1]
    }
    if (a.startsWith('--repo=')) {
      return a.slice('--repo='.length)
    }
    if (a.startsWith('-R') && a.length > 2) {
      return a.slice(2).replace(/^=/, '')
    }
  }
  return undefined
}

/** Parses `gh` / `glab` with subcommand-level keys; destructive, merge, secret, api, workflow run stay standalone. */
export function parseGhGlabTarget(
  cmd: ShellCommand,
  gitContext?: GitPushRepoContext | null
): ParsedCommandTarget | null {
  if (cmd.program !== 'gh' && cmd.program !== 'glab') {
    return null
  }
  const host = cmd.program === 'gh' ? 'github.com' : 'gitlab.com'
  const rawFlagRepo = extractRepoFlagValue(cmd.args)
  const flagUrlInfo = rawFlagRepo ? parseRepoUrlInfo(rawFlagRepo) : null
  const flagRepo = rawFlagRepo && !hasDynamicShellToken(rawFlagRepo)
    ? (flagUrlInfo ? flagUrlInfo.slug : rawFlagRepo.trim())
    : undefined
  const originUrl = gitContext?.remotes.get('origin')
  const originSlug = originUrl ? parseRepoUrlInfo(originUrl)?.slug : undefined
  const hasExplicitOtherRepo = Boolean(
    rawFlagRepo !== undefined &&
      (!flagRepo || !originSlug || flagRepo.toLowerCase() !== originSlug.toLowerCase())
  )
  const repo = flagRepo ?? originSlug
  const named = namedArguments(cmd.args, new Set(['-R', '--repo', '-b', '--body', '-t', '--title', '-F', '--body-file', '-f', '--field']))
  const sub1 = (named[0] ?? '').toLowerCase()
  const sub2 = (named[1] ?? '').toLowerCase()
  const displayBase = repo ? `${cmd.program === 'gh' ? 'GitHub' : 'GitLab'} ${repo}` : host
  const display = [displayBase, sub1, sub2].filter(Boolean).join(' ')

  if (GH_SECRET_TOP.has(sub1)) {
    return { boundaryOverride: 'secret', actionKind: 'secret_read', displayTarget: display, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  if (GH_DESTRUCTIVE_SUB.has(sub2) || (sub1 === 'repo' && sub2 === 'delete')) {
    return { boundaryOverride: 'lasting_delete', actionKind: 'lasting_delete', displayTarget: display, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const publicPublish = parseGhPublicPublishTarget({ cmd, sub1, sub2, displayBase, display })
  if (publicPublish) {
    return publicPublish
  }
  const hasVisibilityEdit = sub2 === 'edit' && cmd.args.some((a) => /^--visibility(?:=|$)/i.test(a))
  const isWorkflowRun = sub1 === 'workflow' && (sub2 === 'run' || sub2 === 'disable' || sub2 === 'enable')
  if (GH_DANGEROUS_TOP.has(sub1) || GH_STANDALONE_SUB.has(sub2) || hasVisibilityEdit || isWorkflowRun) {
    return { actionKind: 'web_send', displayTarget: display, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const pair = `${sub1}:${sub2}`
  if (!GH_SCOPED_PAIRS.has(pair)) {
    return { boundaryOverride: 'unclear', actionKind: 'unclear', displayTarget: display, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const isPublishPair = sub1 === 'release' || pair === 'pr:create' || pair === 'mr:create'
  const pairDisplay = formatGhPublishDisplay(cmd, sub1, sub2, displayBase, display)
  if (rawFlagRepo !== undefined && !flagRepo) {
    return { actionKind: isPublishPair ? 'publish' : 'web_send', displayTarget: pairDisplay, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const ghSubAction: 'pr' | 'issue' | 'release' =
    sub1 === 'release' ? 'release' : sub1 === 'issue' ? 'issue' : 'pr'
  const repoKey = repo ? `${host}/${repo.toLowerCase()}` : host
  // `-R owner/repo` pointing to another repo requires full owner/repo or full URL, never bare "github" or short repo name.
  if (hasExplicitOtherRepo && flagRepo) {
    const exactAliases = [
      flagRepo,
      `${host}/${flagRepo}`,
      `https://${host}/${flagRepo}`,
      ...(rawFlagRepo && rawFlagRepo !== flagRepo ? [rawFlagRepo] : [])
    ]
    return {
      actionKind: isPublishPair ? 'publish' : 'web_send',
      ghSubAction,
      displayTarget: pairDisplay,
      scopeDest: `${cmd.program}:${pair}:${repoKey}`,
      aliases: exactAliases,
      requiredDestinations: [{ primary: flagRepo, aliases: exactAliases }],
      isSingleDefaultDestination: false
    }
  }
  return {
    actionKind: isPublishPair ? 'publish' : 'web_send',
    ghSubAction,
    displayTarget: pairDisplay,
    scopeDest: `${cmd.program}:${pair}:${repoKey}`,
    aliases: [host, cmd.program === 'gh' ? 'github' : 'gitlab', ...(repo ? [repo, repo.split('/').at(-1) ?? ''] : [])].filter(Boolean),
    isSingleDefaultDestination: false
  }
}

/** Parses infra/cloud deploy commands: destructive -> lasting_delete standalone, explicit deploy -> keyed, other -> unclear standalone. */
export function parseDeployProgramTarget(cmd: ShellCommand): ParsedCommandTarget | null {
  if (!DEPLOY_PROGS.has(cmd.program)) {
    return null
  }
  const named = namedArguments(
    cmd.args,
    new Set(['-f', '--file', '-n', '--namespace', '-t', '--tag', '--context', '--kubeconfig', '--project', '--region', '--profile', '--resource-group', '-g', '-c', '--config'])
  )
  const lowerNamed = named.map((w) => w.toLowerCase())
  if (scalesToZero(cmd.args) || lowerNamed.some((w) => DEPLOY_DESTRUCTIVE_RE.test(w))) {
    const label = [cmd.program, ...named.slice(0, 2)].join(' ').trim()
    return {
      boundaryOverride: 'lasting_delete',
      actionKind: 'lasting_delete',
      displayTarget: label,
      scopeDest: null,
      aliases: [],
      ownerSaidSoAllowed: false
    }
  }
  const cloudUri = cmd.args.find((a) => /^(?:s3|gs):\/\/[^\s]+/i.test(a) || /^https?:\/\//i.test(a))
  const isBareDeployCli =
    (cmd.program === 'vercel' || cmd.program === 'surge' || cmd.program === 'ansible-playbook' || cmd.program === 'gh-pages' || cmd.program === 'semantic-release' || cmd.program === 'deploy') &&
    (named.length === 0 || named[0] === 'deploy' || cmd.program === 'ansible-playbook')
  const hasBuildPush =
    (cmd.program === 'docker' || cmd.program === 'podman') && cmd.args.includes('--push')
  const actionWord = hasBuildPush
    ? 'push'
    : isBareDeployCli
      ? 'deploy'
      : lowerNamed.find((w) => DEPLOY_UPLOAD_RE.test(w))
  if (!actionWord) {
    const label = [cmd.program, ...named.slice(0, 2)].join(' ').trim()
    return {
      boundaryOverride: 'unclear',
      actionKind: 'unclear',
      displayTarget: label,
      scopeDest: null,
      aliases: [],
      ownerSaidSoAllowed: false
    }
  }
  if ((actionWord === 'cp' || actionWord === 'sync') && cloudUri) {
    const destArg = named.at(-1) ?? ''
    if (!/^(?:s3|gs):\/\//i.test(destArg)) {
      return {
        boundaryOverride: 'unclear',
        actionKind: 'unclear',
        displayTarget: `${cmd.program} ${actionWord}`,
        scopeDest: null,
        aliases: [],
        ownerSaidSoAllowed: false
      }
    }
  }
  const readFlag = (short: string, long: string): string | undefined => {
    for (let i = 0; i < cmd.args.length; i += 1) {
      const a = cmd.args[i]!
      if (a === short || a === long) {
        return cmd.args[i + 1]
      }
      if (a.startsWith(`${long}=`)) {
        return a.slice(long.length + 1)
      }
    }
    return undefined
  }
  const manifest = readFlag('-f', '--file')
  const imageTag = cmd.program === 'docker' || cmd.program === 'podman' ? readFlag('-t', '--tag') : undefined
  const realTarget =
    (cloudUri && !hasDynamicShellToken(cloudUri) ? cloudUri : undefined) ??
    (manifest && !hasDynamicShellToken(manifest) ? manifest : undefined) ??
    (imageTag && !hasDynamicShellToken(imageTag) ? imageTag : undefined) ??
    named.find(
      (w) =>
        w.toLowerCase() !== actionWord &&
        !/^(?:s3|compose|buildx|build|cloudformation|sam|ecs|eb|run|functions|app|webapp|\.)$/i.test(w) &&
        !hasDynamicShellToken(w)
    )
  // Naming only the CLI program (e.g. "docker", "kubectl") never satisfies owner-said-so; require the concrete target.
  const scopeTarget = realTarget ?? cmd.program
  const label = realTarget ? `${cmd.program} ${actionWord} ${realTarget}` : `${cmd.program} ${actionWord}`
  return {
    actionKind: 'deploy',
    displayTarget: label,
    scopeDest: `deploy:${cmd.program}:${actionWord}:${scopeTarget.toLowerCase()}`,
    aliases: realTarget ? [realTarget] : [],
    ...(realTarget ? { requiredDestinations: [{ primary: realTarget }] } : {}),
    ownerSaidSoAllowed: Boolean(realTarget),
    isSingleDefaultDestination: false
  }
}

/** Parses package publishers (`npm publish`, `cargo publish`, etc.); dangerous or custom-registry commands stay standalone. */
export function parsePackageRegistryPublishTarget(cmd: ShellCommand): ParsedCommandTarget | null {
  if (!PUBLISH_PROGS.has(cmd.program)) {
    return null
  }
  const named = namedArguments(cmd.args, new Set([...JS_OPTIONS, '--tag', '--access', '--otp', '--repository', '--repository-url']))
  const sub = (named[0] ?? '').toLowerCase()
  if (sub === 'unpublish') {
    return { boundaryOverride: 'lasting_delete', actionKind: 'lasting_delete', displayTarget: `${cmd.program} unpublish`, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  if (NPM_SECRET_SUBS.has(sub)) {
    return { boundaryOverride: 'secret', actionKind: 'secret_read', displayTarget: `${cmd.program} ${sub}`, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  if (NPM_STANDALONE_SUBS.has(sub)) {
    return { actionKind: 'publish', displayTarget: `${cmd.program} ${sub}`, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const deployArg = named.find((a) => /deploy/i.test(a))
  const pubIdx = named.findIndex((a) => /^(?:publish\w*|push|upload|register|release)$/i.test(a))
  if (!deployArg && pubIdx === -1) {
    return null
  }
  const hasCustomRegistry = cmd.args.some((a) => /^--(?:registry|repository(?:-url)?)(?:=|$)/i.test(a))
  if (hasCustomRegistry) {
    return {
      actionKind: deployArg ? 'deploy' : 'publish',
      displayTarget: cmd.program,
      scopeDest: null,
      aliases: [],
      ownerSaidSoAllowed: false,
      isSingleDefaultDestination: false
    }
  }
  const pubTarget = !deployArg ? named[pubIdx + 1] : undefined
  if (pubTarget) {
    const unsafeTarget = hasDynamicShellToken(pubTarget) || pubTarget.includes('..') || pubTarget.includes('://')
    return {
      actionKind: 'publish',
      displayTarget: `${cmd.program} ${pubTarget}`,
      scopeDest: unsafeTarget ? null : `publish:${cmd.program}:${pubTarget.toLowerCase()}`,
      aliases: unsafeTarget ? [] : [pubTarget],
      ...(unsafeTarget ? {} : { requiredDestinations: [{ primary: pubTarget }] }),
      ownerSaidSoAllowed: !unsafeTarget,
      isSingleDefaultDestination: false
    }
  }
  const label = deployArg && !hasDynamicShellToken(deployArg) ? `${cmd.program} ${deployArg}` : cmd.program
  return {
    actionKind: deployArg ? 'deploy' : 'publish',
    displayTarget: label,
    scopeDest: `${deployArg ? 'deploy' : 'publish'}:${label.toLowerCase()}`,
    aliases: deployArg ? [deployArg] : [cmd.program],
    ...(deployArg ? { requiredDestinations: [{ primary: deployArg }] } : {}),
    isSingleDefaultDestination: !deployArg && SINGLE_REGISTRY_PUBLISHERS.has(cmd.program)
  }
}
