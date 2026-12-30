// Strict subcommand-aware target parsers for gh/glab, cloud/infra deploy tools, and package publishers.
import { JS_OPTIONS } from './pelago-direct-command-installers'
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'
import type { GitPushRepoContext } from './pelago-direct-git-push-context'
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

/** Parses `gh` / `glab` with subcommand-level keys; destructive, merge, secret, api, workflow run stay standalone. */
export function parseGhGlabTarget(
  cmd: ShellCommand,
  gitContext?: GitPushRepoContext | null
): ParsedCommandTarget | null {
  if (cmd.program !== 'gh' && cmd.program !== 'glab') {
    return null
  }
  const host = cmd.program === 'gh' ? 'github.com' : 'gitlab.com'
  const repoFlagIdx = cmd.args.findIndex((a) => a === '-R' || a === '--repo')
  const flagRepo = repoFlagIdx !== -1 ? cmd.args[repoFlagIdx + 1] : undefined
  const originUrl = gitContext?.remotes.get('origin')
  const originSlug = originUrl ? parseRepoUrlInfo(originUrl)?.slug : undefined
  const repo = flagRepo && !hasDynamicShellToken(flagRepo) ? flagRepo : originSlug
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
  const hasVisibilityEdit = sub2 === 'edit' && cmd.args.some((a) => /^--visibility(?:=|$)/i.test(a))
  const isWorkflowRun = sub1 === 'workflow' && (sub2 === 'run' || sub2 === 'disable' || sub2 === 'enable')
  if (GH_DANGEROUS_TOP.has(sub1) || GH_STANDALONE_SUB.has(sub2) || hasVisibilityEdit || isWorkflowRun) {
    return { actionKind: 'web_send', displayTarget: display, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const pair = `${sub1}:${sub2}`
  if (!GH_SCOPED_PAIRS.has(pair)) {
    return { boundaryOverride: 'unclear', actionKind: 'unclear', displayTarget: display, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const repoKey = repo ? `${host}/${repo.toLowerCase()}` : host
  return {
    actionKind: sub1 === 'release' ? 'publish' : 'web_send',
    displayTarget: display,
    scopeDest: `${cmd.program}:${pair}:${repoKey}`,
    aliases: [host, cmd.program === 'gh' ? 'github' : 'gitlab', ...(repo ? [repo, repo.split('/').at(-1) ?? ''] : [])],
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
    new Set(['-f', '--file', '-n', '--namespace', '--context', '--kubeconfig', '--project', '--region', '--profile', '--resource-group', '-g', '-c', '--config'])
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
  // Bare deploy-only CLIs (`vercel`, `vercel --prod`, `surge`, `ansible-playbook site.yml`, `gh-pages`, `semantic-release`).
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
  // For `aws s3 cp/sync` or `gsutil cp/rsync`, ensure we only classify uploads (destination is cloud URI) as deploy.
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
  const fileFlagIdx = cmd.args.findIndex((a) => a === '-f' || a === '--file')
  const manifest = fileFlagIdx !== -1 ? cmd.args[fileFlagIdx + 1] : undefined
  const rawTarget =
    (cloudUri && !hasDynamicShellToken(cloudUri) ? cloudUri : undefined) ??
    (manifest && !hasDynamicShellToken(manifest) ? manifest : undefined) ??
    named.find((w) => w.toLowerCase() !== actionWord && !/^(?:s3|compose|buildx|build|cloudformation|sam|ecs|eb|run|functions|app|webapp)$/i.test(w) && !hasDynamicShellToken(w)) ??
    cmd.program
  const label = rawTarget === cmd.program ? `${cmd.program} ${actionWord}` : `${cmd.program} ${actionWord} ${rawTarget}`
  return {
    actionKind: 'deploy',
    displayTarget: label,
    scopeDest: `deploy:${cmd.program}:${actionWord}:${rawTarget.toLowerCase()}`,
    aliases: [cmd.program, rawTarget],
    isSingleDefaultDestination: false
  }
}

/** Parses package publishers (`npm publish`, `cargo publish`, etc.); dangerous registry commands stay standalone. */
export function parsePackageRegistryPublishTarget(cmd: ShellCommand): ParsedCommandTarget | null {
  if (!PUBLISH_PROGS.has(cmd.program)) {
    return null
  }
  const named = namedArguments(cmd.args, new Set(JS_OPTIONS))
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
  const isPub = named.some((a) => /^(?:publish\w*|push|upload|register|release)$/i.test(a))
  if (!deployArg && !isPub) {
    return null
  }
  const label = deployArg && !hasDynamicShellToken(deployArg) ? `${cmd.program} ${deployArg}` : cmd.program
  const hasCustomRegistry = cmd.args.some((a) => /^--(?:registry|repository(?:-url)?)(?:=|$)/i.test(a))
  return {
    actionKind: deployArg ? 'deploy' : 'publish',
    displayTarget: label,
    scopeDest: `${deployArg ? 'deploy' : 'publish'}:${label.toLowerCase()}`,
    aliases: [cmd.program, ...(deployArg ? [deployArg] : [])],
    isSingleDefaultDestination: !deployArg && !hasCustomRegistry && SINGLE_REGISTRY_PUBLISHERS.has(cmd.program)
  }
}
