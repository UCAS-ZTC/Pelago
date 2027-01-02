// What a matter already did that stopping it does not undo, read from the audit records with the same rules that decide
// what is asked about. Only what is certain is named: a look, a draft or a command nobody can place is left out.
import type { PelagoBoundaryActionKind } from '../../../shared/ztc-bots/pelago-approval-boundary'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { MatterOutsideEffect } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { classifyApprovalBoundary } from '../../pelago-direct/pelago-direct-approval-boundary'
import { isHighRiskIrreversibleBrowserAction } from '../../pelago-direct/pelago-direct-browser-look'
import { isFormSubmitBrowserButton } from '../../pelago-direct/pelago-direct-browser-boundary'
import { serverWorkKind } from '../../pelago-direct/pelago-direct-server-looks'

type Found = Pick<MatterOutsideEffect, 'kind' | 'target'>

const KIND_OF: Partial<Record<PelagoBoundaryActionKind, MatterOutsideEffect['kind']>> = {
  git_push: 'published',
  publish: 'published',
  deploy: 'published',
  send_mail: 'sent',
  send_im: 'sent',
  web_send: 'sent',
  a2a_send: 'sent',
  pay: 'paid'
}
/** Services are often asked with a POST that changes nothing. */
const ASKS_ONLY_RE = /(?:search|query|lookup|find|list|complet|embedding|chat|message_count|graphql)/i
/** A command that reaches out may only fetch; asked about all the same, but nothing left the house. */
const SENDS_RE =
  /(?:^|\s)(?:-[dFT]\b|--(?:data|form|upload|json|post)|-X\s*(?:POST|PUT|PATCH|DELETE)\b|scp\b|rsync\b|sftp\b|ftp\b)|\b(?:POST|PUT|PATCH|DELETE)\b/
const THIS_COMPUTER_RE = /^(?:127\.0\.0\.1|localhost|\[?::1\]?)(?::\d+)?$/
const MAX_TARGET_CHARS = 120

function detailsOf(audit: PelagoGovernanceAuditRecord): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(audit.afterJson ?? '{}')
    return value && typeof value === 'object' ? { ...value } : {}
  } catch {
    return {}
  }
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function effectOfCall(audit: PelagoGovernanceAuditRecord, details: Record<string, unknown>): Found | null {
  const tool = textOf(details.tool)
  const isImFile = tool === 'im_send_file'
  const server = textOf(details.server)
  const { boundaryDetail } = classifyApprovalBoundary({
    toolName: audit.action === 'exec.shell' ? 'run_shell' : tool,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only exec.* records are read here.
    action: audit.action as Parameters<typeof classifyApprovalBoundary>[0]['action'],
    command: textOf(details.command),
    channel: textOf(details.channel),
    browserElementLabel: textOf(details.elementLabel),
    domain: textOf(details.domain),
    url: textOf(details.url),
    peerName: audit.targetId,
    ...(audit.action === 'exec.mcp_tool' && !isImFile
      ? {
          // Only its name is on record, and only a name that says so counts.
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rule reads these fields alone.
          mcpMeta: {
            serverName: server,
            rawToolName: tool,
            displayToolName: tool,
            serverDigest: '',
            readOnlyHint: false,
            destructiveHint: false
          } as Parameters<typeof classifyApprovalBoundary>[0]['mcpMeta']
        }
      : {}),
    filePath: null,
    fileIrreversible: false,
    // What an action is, not whether it may be done: with this one the rule looks at no file and no folder.
    governancePolicy: 'autonomous',
    scope: { actsForOwner: true, launchDirectory: textOf(details.cwd) || '.' }
  })
  const kind = KIND_OF[boundaryDetail.actionKind]
  const isLook = boundaryDetail.actionKind === 'web_send' && !SENDS_RE.test(textOf(details.command))
  if (isLook || THIS_COMPUTER_RE.test(boundaryDetail.target ?? '')) {
    return null
  }
  const target = [boundaryDetail.target ?? audit.targetId, boundaryDetail.branch].filter(Boolean).join('/')
  return kind ? { kind, target } : null
}

function effectOf(audit: PelagoGovernanceAuditRecord): Found | null {
  const details = detailsOf(audit)
  const hasRun = details.isError !== true
  switch (audit.action) {
    case 'exec.server':
      // A line that ended in an error may have changed something before it did.
      return (hasRun || typeof details.exitCode === 'number') &&
        (serverWorkKind(textOf(details.command)) === 'change' || textOf(details.command).startsWith('send '))
        ? { kind: 'server', target: textOf(details.vaultEntryLabel) || audit.targetId }
        : null
    case 'exec.vault_proxy': {
      const method = textOf(details.httpMethod).toUpperCase()
      const isChange = /^(?:PUT|PATCH|DELETE)$/.test(method) || (method === 'POST' && !ASKS_ONLY_RE.test(textOf(details.url)))
      return hasRun && isChange
        ? { kind: 'service', target: textOf(details.vaultEntryLabel) || textOf(details.domain) || audit.targetId }
        : null
    }
    case 'exec.browser_action': {
      const label = textOf(details.elementLabel)
      const isSending =
        textOf(details.tool) === 'browser_click' &&
        (isFormSubmitBrowserButton(label) ||
          isHighRiskIrreversibleBrowserAction({ toolName: 'browser_click', args: {}, elementLabel: label }))
      if (!hasRun || !isSending) {
        return null
      }
      return (
        effectOfCall(audit, details) ?? { kind: 'sent', target: [textOf(details.domain), label].filter(Boolean).join(' \u00b7 ') }
      )
    }
    default:
      return hasRun ? effectOfCall(audit, details) : null
  }
}

/** One line per place and kind, with the last time it happened. */
export function outsideEffectsOf(
  audits: readonly PelagoGovernanceAuditRecord[]
): MatterOutsideEffect[] {
  const found = new Map<string, MatterOutsideEffect>()
  for (const audit of audits) {
    let effect: Found | null = null
    try {
      effect = effectOf(audit)
    } catch (error) {
      // One record nobody can place must not hide the others.
      console.warn(`[pelago-org] audit ${audit.auditId} could not be placed:`, error)
    }
    if (effect) {
      const target = effect.target.replace(/\s+/g, ' ').trim().slice(0, MAX_TARGET_CHARS)
      found.set(`${effect.kind}:${target}`, {
        kind: effect.kind,
        target,
        ...(audit.actorBotName ? { who: audit.actorBotName } : {}),
        at: audit.createdAt
      })
    }
  }
  return [...found.values()]
}
