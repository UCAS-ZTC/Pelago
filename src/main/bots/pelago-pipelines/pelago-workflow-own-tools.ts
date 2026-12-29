// The tools an owner added themselves, as they are really installed for one employee, and the check of what a
// plan names of them. What a server says about itself is shown to the owner, never taken as an instruction.
import { basename, dirname } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoWorkflowOwnTool,
  PelagoWorkflowOwnToolOperation
} from '../../../shared/ztc-bots/pelago-workflow-plan'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import { mcpMatterKey } from '../../pelago-direct/pelago-direct-matter-scope'
import { PelagoDirectMcpBridge } from '../../pelago-direct/pelago-direct-mcp-bridge'
import { defaultLoadDirectMcpLaunchServers } from '../../pelago-direct/pelago-direct-mcp-registry'
import {
  sanitizeMcpSingleLineLabel,
  type PelagoDirectMcpToolMeta
} from '../../pelago-direct/pelago-direct-mcp-schema'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { discoverPelagoDirectSkills } from '../../pelago-direct/pelago-direct-skills'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botHomeFolder } from '../bot-home'
import type { WorkflowToolGrant } from './pelago-pipeline-draft-store'

type InstalledOperation = PelagoWorkflowOwnToolOperation & {
  key: string
  readOnly: boolean
  /** The server itself says it cannot be undone: asked for every time, whatever the plan says. */
  destructive: boolean
}

export type InstalledOwnTools = {
  servers: { name: string; operations: InstalledOperation[] }[]
  /** Configured, but did not start or answer. */
  unreachable: string[]
  skills: { name: string; does: string }[]
}

/** What an employee asks for; the rest is filled in here. */
export type OwnToolRequest = {
  kind?: PelagoWorkflowOwnTool['kind']
  name: string
  purpose: string
  operations: string[]
  mustUse?: boolean
}

export type ResolvedOwnTools = {
  ownTools: PelagoWorkflowOwnTool[]
  /** For this step; its node is known only once the workflow is built. */
  grants: Omit<WorkflowToolGrant, 'nodeId'>[]
  /** `server / operation` of each that is asked for every time. */
  alwaysAsked: string[]
}

const MAX_DOES_CHARS = 160
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

function operationOf(meta: PelagoDirectMcpToolMeta): InstalledOperation {
  return {
    name: meta.rawToolName,
    does: sanitizeMcpSingleLineLabel(
      meta.description.replace(/^\[MCP:[^\]]*\]\s*/, ''),
      MAX_DOES_CHARS
    ),
    // No hint, or a hint it contradicts itself: it may change things.
    changesThings: !meta.readOnlyHint || meta.destructiveHint,
    key: mcpMatterKey(meta),
    readOnly: meta.readOnlyHint,
    destructive: meta.destructiveHint
  }
}

/** Starts the employee's tool servers once, asks each what it can do, and lets go of them again. */
export async function readInstalledOwnTools(
  runtime: OrcaRuntimeService,
  bot: Bot
): Promise<InstalledOwnTools> {
  const bridge = new PelagoDirectMcpBridge({
    initialBotId: bot.id,
    loadLaunchServers: (args) => defaultLoadDirectMcpLaunchServers({ ...args, agent: bot.agent })
  })
  try {
    const [turn, found] = await Promise.all([
      bridge.prepareForTurn({
        bot,
        readBot: () => runtime.bots.list().find((entry) => entry.id === bot.id) ?? null,
        actsForOwner: true,
        listDepartments: () => runtime.pelagoOrg.listDepartments(),
        worktreeId: null,
        readOnlyMode: null,
        vaultSecrets: await collectActiveModelFabricVaultSecrets().catch(() => [])
      }),
      discoverPelagoDirectSkills({
        launchDirectory: botHomeFolder(bot),
        initialBot: bot,
        linkedProjects: []
      }).catch(() => ({ skills: [] }))
    ])
    const servers = new Map<string, InstalledOperation[]>()
    for (const meta of turn.tools) {
      servers.set(meta.serverName, [...(servers.get(meta.serverName) ?? []), operationOf(meta)])
    }
    return {
      servers: [...servers].map(([name, operations]) => ({ name, operations })),
      unreachable: [...turn.failedServers],
      skills: found.skills.map((skill) => ({
        name: basename(dirname(skill.skillFile)) || skill.name,
        does: sanitizeMcpSingleLineLabel(skill.description, MAX_DOES_CHARS)
      }))
    }
  } finally {
    await bridge.close()
  }
}

/** The servers this employee has, by name; none of them is started for it. */
export async function configuredServerNames(bot: Bot): Promise<readonly string[]> {
  const launch = await defaultLoadDirectMcpLaunchServers({
    bot,
    worktreeId: null,
    agent: bot.agent
  }).catch(() => null)
  return launch?.servers.map((server) => server.name) ?? []
}

/** Whether a text names a tool as a word of its own; a name of one or two letters says nothing. */
export function speaksOf(text: string, name: string): boolean {
  const word = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return name.trim().length > 2 && new RegExp(`(?<![A-Za-z0-9_-])${word}(?![A-Za-z0-9_-])`, 'i').test(text)
}

/** A plan that speaks of the owner's tool and does not list it would ask at each call, and nobody would see
 *  whether the tool was really used. */
export function unnamedToolText(
  at: string,
  names: readonly string[],
  installed: InstalledOwnTools
): string {
  const listed = names.map((name) => `"${name}"`).join(', ')
  return `"${at}" speaks of ${listed}, but "${at}.own_tools" does not list it. Add it with "name", "purpose" and the "operations" this part calls, so that the owner's yes covers them and Pelago can check that they were used. When this part does not call it, leave its name out of the text. ${installedText(installed)}`
}

function installedText({ servers, skills, unreachable }: InstalledOwnTools): string {
  const parts = [
    ...servers.map(
      ({ name, operations }) => `"${name}" (${operations.map((entry) => entry.name).join(', ')})`
    ),
    ...(skills.length > 0
      ? [`skills: ${skills.map((skill) => `"${skill.name}"`).join(', ')}`]
      : []),
    ...(unreachable.length > 0
      ? [`not answering now: ${unreachable.map((name) => `"${name}"`).join(', ')}`]
      : [])
  ]
  return parts.length > 0 ? `Installed: ${parts.join('; ')}.` : 'Nothing is installed for them.'
}

/** Checks one step's own tools against what is there. Throws with the real names when one is not. */
export async function resolveOwnTools(input: {
  employee: Pick<Bot, 'name'>
  /** Where they stand in the request, for the refusal. */
  at: string
  requested: readonly OwnToolRequest[]
  installed: InstalledOwnTools
  /** The step's own words: a tool they speak of has to be used. */
  words: string
}): Promise<ResolvedOwnTools> {
  const { employee, at, installed, words } = input
  const resolved: ResolvedOwnTools = { ownTools: [], grants: [], alwaysAsked: [] }
  for (const [index, asked] of input.requested.entries()) {
    const refuse = (what: string): never => {
      throw new Error(`"${at}[${index}]": ${what} ${installedText(installed)}`)
    }
    const spoken = (name: string): boolean => words.toLowerCase().includes(name.toLowerCase())
    const server =
      asked.kind === undefined || asked.kind === 'mcp'
        ? installed.servers.find((entry) => same(entry.name, asked.name))
        : undefined
    const skill =
      asked.kind === undefined || asked.kind === 'skill'
        ? installed.skills.find((entry) => same(entry.name, asked.name))
        : undefined
    if (server) {
      if (asked.operations.length === 0) {
        refuse(`say in "operations" what the step may do with "${server.name}".`)
      }
      const operations = asked.operations.map(
        (name) =>
          server.operations.find((entry) => entry.name === name) ??
          server.operations.find((entry) => same(entry.name, name)) ??
          refuse(`"${server.name}" has no operation "${name}".`)
      )
      resolved.ownTools.push({
        kind: 'mcp',
        name: server.name,
        purpose: asked.purpose,
        operations: operations.map(({ name, does, changesThings }) => ({
          name,
          does,
          changesThings
        })),
        mustUse:
          asked.mustUse ??
          (spoken(server.name) || operations.some((operation) => spoken(operation.name)))
      })
      for (const { name, key, readOnly, destructive } of operations) {
        if (destructive) {
          resolved.alwaysAsked.push(`${server.name} / ${name}`)
        } else {
          resolved.grants.push({ key, readOnly })
        }
      }
      continue
    }
    if (skill) {
      resolved.ownTools.push({
        kind: 'skill',
        name: skill.name,
        purpose: asked.purpose,
        operations: [],
        mustUse: asked.mustUse ?? spoken(skill.name)
      })
      continue
    }
    if (asked.kind === 'program' && /^[\w.+-]{1,80}$/.test(asked.name)) {
      const program = asked.name.replace(/\.(?:exe|cmd|bat|ps1)$/i, '')
      if (await resolveCommandOnLocalPath(program).catch(() => null)) {
        resolved.ownTools.push({
          kind: 'program',
          name: program,
          purpose: asked.purpose,
          operations: [],
          mustUse: asked.mustUse ?? spoken(program)
        })
        continue
      }
      refuse(`there is no program "${program}" on this computer.`)
    }
    refuse(`${employee.name} has no tool "${asked.name}".`)
  }
  return resolved
}
