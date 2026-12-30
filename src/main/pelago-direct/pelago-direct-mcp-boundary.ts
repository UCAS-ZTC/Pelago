// Host-only boundary classifier for MCP tool calls (secret, outward send/pay/publish with full recipient set, lasting_delete, outside_tool).
import type {
  PelagoApprovalBoundary,
  PelagoApprovalBoundaryDetail
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so-rules'
import {
  isSecretReadingMcpTool,
  isSensitiveOrDestructiveMcpTool,
  splitToolNameWords
} from './pelago-direct-mcp-readonly'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { mcpMatterKey, type MatterScope } from './pelago-direct-matter-scope'

const MCP_MAIL_WORDS = new Set(['email', 'emails', 'mail', 'mails', 'gmail', 'smtp'])
const MCP_PAY_WORDS = new Set(['pay', 'charge', 'purchase', 'buy', 'checkout', 'bill', 'invoice', 'transfer'])
const MCP_PUBLISH_WORDS = new Set(['publish', 'release', 'deploy', 'upload'])
const MCP_SEND_WORDS = new Set(['send', 'post', 'notify', 'message', 'forward', 'deliver', 'submit'])

function extractStringList(val: unknown): string[] {
  if (typeof val === 'string') {
    return val
      .split(/[,;]/)
      .map((part) => part.trim())
      .filter(Boolean)
  }
  if (Array.isArray(val)) {
    return val
      .flatMap((entry) => (typeof entry === 'string' ? entry.split(/[,;]/) : []))
      .map((part) => part.trim())
      .filter(Boolean)
  }
  return []
}

function readMcpDestinations(
  args: Record<string, unknown> | undefined,
  isMail: boolean
): { display: string; targets: string[]; keyPart: string } | null {
  if (!args) {
    return null
  }
  if (isMail) {
    const all: string[] = []
    for (const key of ['to', 'recipient', 'recipients', 'email', 'cc', 'bcc']) {
      all.push(...extractStringList(args[key]))
    }
    const unique = [...new Set(all.map((v) => v.toLowerCase()))].sort()
    if (unique.length === 0) {
      return null
    }
    return {
      display: all.join(', '),
      targets: unique,
      keyPart: unique.join(',')
    }
  }
  for (const key of ['to', 'recipient', 'recipients', 'email', 'channel', 'channel_id', 'target', 'url']) {
    const list = extractStringList(args[key])
    if (list.length > 0) {
      const unique = [...new Set(list.map((v) => v.toLowerCase()))].sort()
      return {
        display: list.join(', '),
        targets: unique,
        keyPart: unique.join(',')
      }
    }
  }
  return null
}

export function classifyMcpApprovalBoundary(input: {
  mcpMeta: PelagoDirectMcpToolMeta
  args?: Record<string, unknown>
  actsForOwner: boolean
  balanced: boolean
}): {
  boundary: PelagoApprovalBoundary
  boundaryTarget?: string
  boundaryDetail: PelagoApprovalBoundaryDetail
  matterScope: MatterScope | null
  ownerSaidSoRequest: OwnerSaidSoActionRequest | null
} {
  const { mcpMeta, args, actsForOwner, balanced } = input
  const label = `${mcpMeta.serverName}/${mcpMeta.displayToolName}`
  if (isSecretReadingMcpTool(mcpMeta.rawToolName)) {
    return {
      boundary: 'secret',
      boundaryTarget: label,
      boundaryDetail: { actionKind: 'secret_read', target: label },
      matterScope: null,
      ownerSaidSoRequest: null
    }
  }
  const sensitive = isSensitiveOrDestructiveMcpTool(mcpMeta)
  const words = splitToolNameWords(`${mcpMeta.serverName}_${mcpMeta.rawToolName}`)
  const isPay = words.some((w) => MCP_PAY_WORDS.has(w))
  const isMail = words.some((w) => MCP_MAIL_WORDS.has(w)) && words.some((w) => MCP_SEND_WORDS.has(w))
  const isPub = words.some((w) => MCP_PUBLISH_WORDS.has(w))
  const isSend = words.some((w) => MCP_SEND_WORDS.has(w))
  const destInfo = readMcpDestinations(args, isMail)
  if (isPay || isMail || isPub || isSend) {
    const actionKind = isPay ? 'pay' : isMail ? 'send_mail' : isPub ? 'publish' : 'send_im'
    const target = destInfo?.display ?? label
    const destKey = destInfo
      ? `outward:mcp:${mcpMeta.serverDigest}:${mcpMeta.serverName}:${mcpMeta.rawToolName}:${destInfo.keyPart}`
      : null
    return {
      boundary: 'outward',
      boundaryTarget: target,
      boundaryDetail: { actionKind, target },
      matterScope: balanced && destKey ? { kind: 'outward', key: destKey } : null,
      ownerSaidSoRequest:
        balanced && destInfo
          ? {
              boundary: 'outward',
              actionKind,
              destination: destInfo.display,
              destinationAliases: [...destInfo.targets, label],
              requiredDestinations: destInfo.targets.map((t) => ({ primary: t })),
              ...(isPay ? { isPayment: true } : {})
            }
          : null
    }
  }
  return {
    boundary: sensitive ? 'lasting_delete' : 'outside_tool',
    boundaryTarget: label,
    boundaryDetail: { actionKind: sensitive ? 'lasting_delete' : 'outside_tool', target: label },
    matterScope: !sensitive && actsForOwner ? { kind: 'tool', key: mcpMatterKey(mcpMeta) } : null,
    ownerSaidSoRequest: null
  }
}
