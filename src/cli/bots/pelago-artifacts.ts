// CLI handlers for `bot artifact extract|verify|list|show|remove`.
import { readFile } from 'node:fs/promises'
import type {
  PelagoClaimInput,
  PelagoVerifiedArtifact,
  PelagoVerifiedArtifactSummary
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { readStdin } from '../arguments/flag-or-stdin-payload'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

function parseCsvList(raw: string | undefined): string[] | undefined {
  if (!raw?.trim()) {
    return undefined
  }
  const items = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  return items.length > 0 ? items : undefined
}

async function parseClaimsPayload(
  flags: Map<string, string | boolean>
): Promise<PelagoClaimInput[]> {
  const claimsFile = getOptionalStringFlag(flags, 'claims-file')?.trim()
  const claimsJson = getOptionalStringFlag(flags, 'claims-json')?.trim()
  if (claimsFile && claimsJson) {
    throw new RuntimeClientError('invalid_argument', 'Pass either --claims-file or --claims-json.')
  }
  if (!claimsFile && !claimsJson) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Missing --claims-file <path|-> or --claims-json <json>.'
    )
  }
  let raw: string
  if (claimsFile) {
    if (claimsFile === '-') {
      raw = await readStdin('claims')
    } else {
      try {
        raw = await readFile(claimsFile, 'utf8')
      } catch (error) {
        throw new RuntimeClientError(
          'invalid_argument',
          `Could not read --claims-file "${claimsFile}": ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
  } else {
    raw = claimsJson!
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid claims JSON: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && 'claims' in parsed && Array.isArray(parsed.claims)
      ? parsed.claims
      : parsed &&
          typeof parsed === 'object' &&
          'extractions' in parsed &&
          Array.isArray(parsed.extractions)
        ? parsed.extractions
        : null
  if (!arr || arr.length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Claims JSON must be a non-empty array of claims.'
    )
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: RPC schema validates every claim field strictly.
  return arr as PelagoClaimInput[]
}

function formatArtifactLine(
  artifact: PelagoVerifiedArtifact | PelagoVerifiedArtifactSummary
): string {
  const v = artifact.verification
  const pct = Math.round(v.groundingRate * 100)
  return `${artifact.artifactId} [${v.verdict}] ${v.groundedCount}/${v.totalClaims} grounded (${pct}%) — ${artifact.title}`
}

export const PELAGO_ARTIFACT_HANDLERS: Record<string, CommandHandler> = {
  'bot artifact extract': async ({ flags, client, json }) => {
    const filePath = getOptionalStringFlag(flags, 'file')?.trim()
    const text = getOptionalStringFlag(flags, 'text')
    const instructions = getOptionalStringFlag(flags, 'instructions')?.trim()
    if (!instructions) {
      throw new RuntimeClientError('invalid_argument', 'Missing --instructions <prompt>.')
    }
    if (filePath && text) {
      throw new RuntimeClientError('invalid_argument', 'Pass either --file or --text, not both.')
    }
    if (!filePath && !text) {
      throw new RuntimeClientError('invalid_argument', 'Pass either --file <path> or --text <str>.')
    }
    const passesRaw = getOptionalStringFlag(flags, 'passes')?.trim()
    let passes: 1 | 2 | undefined
    if (passesRaw !== undefined) {
      if (passesRaw === '1') {
        passes = 1
      } else if (passesRaw === '2') {
        passes = 2
      } else {
        throw new RuntimeClientError('invalid_argument', '--passes must be 1 or 2.')
      }
    }
    const res = await callBots<{ artifact: PelagoVerifiedArtifact }>(
      client,
      'pelago.artifacts.extract',
      {
        ...(filePath ? { filePath } : {}),
        ...(text ? { text } : {}),
        instructions,
        ...(getOptionalStringFlag(flags, 'title')?.trim()
          ? { title: getOptionalStringFlag(flags, 'title')!.trim() }
          : {}),
        ...(getOptionalStringFlag(flags, 'source-label')?.trim()
          ? { sourceLabel: getOptionalStringFlag(flags, 'source-label')!.trim() }
          : {}),
        ...(parseCsvList(getOptionalStringFlag(flags, 'classes'))
          ? { classes: parseCsvList(getOptionalStringFlag(flags, 'classes')) }
          : {}),
        ...(getBooleanFlag(flags, 'strict') ? { groundingPolicy: 'strict' } : {}),
        ...(passes ? { passes } : {}),
        ...(getOptionalStringFlag(flags, 'model')?.trim()
          ? { modelSpec: getOptionalStringFlag(flags, 'model')!.trim() }
          : {}),
        ...(getOptionalStringFlag(flags, 'worktree')?.trim()
          ? { worktreeId: getOptionalStringFlag(flags, 'worktree')!.trim() }
          : {}),
        ...(getOptionalStringFlag(flags, 'task')?.trim()
          ? { taskId: getOptionalStringFlag(flags, 'task')!.trim() }
          : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, ({ artifact }) => formatArtifactLine(artifact))
  },

  'bot artifact verify': async ({ flags, client, json }) => {
    const title = getOptionalStringFlag(flags, 'title')?.trim()
    const filePath = getOptionalStringFlag(flags, 'file')?.trim()
    const text = getOptionalStringFlag(flags, 'text')
    if (!title) {
      throw new RuntimeClientError('invalid_argument', 'Missing --title <str>.')
    }
    if (filePath && text) {
      throw new RuntimeClientError('invalid_argument', 'Pass either --file or --text, not both.')
    }
    if (!filePath && !text) {
      throw new RuntimeClientError('invalid_argument', 'Pass either --file <path> or --text <str>.')
    }
    const claims = await parseClaimsPayload(flags)
    const res = await callBots<{ artifact: PelagoVerifiedArtifact }>(
      client,
      'pelago.artifacts.verify',
      {
        title,
        ...(filePath ? { filePath } : {}),
        ...(text ? { text } : {}),
        ...(getOptionalStringFlag(flags, 'source-label')?.trim()
          ? { sourceLabel: getOptionalStringFlag(flags, 'source-label')!.trim() }
          : {}),
        claims,
        ...(getBooleanFlag(flags, 'strict') ? { groundingPolicy: 'strict' } : {}),
        ...(getOptionalStringFlag(flags, 'summary')?.trim()
          ? { summaryText: getOptionalStringFlag(flags, 'summary')!.trim() }
          : {}),
        ...(getOptionalStringFlag(flags, 'worktree')?.trim()
          ? { worktreeId: getOptionalStringFlag(flags, 'worktree')!.trim() }
          : {}),
        ...(getOptionalStringFlag(flags, 'task')?.trim()
          ? { taskId: getOptionalStringFlag(flags, 'task')!.trim() }
          : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, ({ artifact }) => formatArtifactLine(artifact))
  },

  'bot artifact list': async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'bot')?.trim()
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const taskId = getOptionalStringFlag(flags, 'task')?.trim()
    const verdict = getOptionalStringFlag(flags, 'verdict')?.trim()
    const limitRaw = getOptionalStringFlag(flags, 'limit')?.trim()
    let limit: number | undefined
    if (limitRaw !== undefined) {
      if (!/^\d+$/.test(limitRaw)) {
        throw new RuntimeClientError(
          'invalid_argument',
          '--limit must be an integer between 1 and 200.'
        )
      }
      limit = Number.parseInt(limitRaw, 10)
      if (limit < 1 || limit > 200) {
        throw new RuntimeClientError('invalid_argument', '--limit must be between 1 and 200.')
      }
    }
    const res = await callBots<{ artifacts: PelagoVerifiedArtifactSummary[] }>(
      client,
      'pelago.artifacts.list',
      {
        ...(botId ? { botId } : {}),
        ...(taskId ? { taskId } : {}),
        ...(verdict ? { verdict } : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, ({ artifacts }) =>
      artifacts.length === 0
        ? 'No verified artifacts found.'
        : artifacts.map(formatArtifactLine).join('\n')
    )
  },

  'bot artifact show': async ({ flags, client, json }) => {
    const artifactId = getOptionalStringFlag(flags, 'artifact-id')?.trim()
    if (!artifactId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <artifact-id>.')
    }
    const res = await callBots<{
      artifact: PelagoVerifiedArtifact | null
      freshness: { sourceIndex: number; status: string }[]
    }>(client, 'pelago.artifacts.get', {
      artifactId,
      includeSnapshot: !getBooleanFlag(flags, 'no-snapshot'),
      checkSourceFreshness: getBooleanFlag(flags, 'freshness'),
      ...pelagoCliBotCaller()
    })
    if (!res.result.artifact) {
      throw new RuntimeClientError('not_found', `Verified artifact not found: ${artifactId}`)
    }
    printResult(res, json, ({ artifact, freshness }) => {
      if (!artifact) {
        return 'Not found.'
      }
      const lines = [formatArtifactLine(artifact)]
      if (Array.isArray(freshness) && freshness.length > 0) {
        for (const item of freshness) {
          const label = artifact.sources[item.sourceIndex]?.label ?? `source#${item.sourceIndex}`
          lines.push(`  source[${item.sourceIndex}] ${label}: ${item.status}`)
        }
      }
      for (const span of artifact.spans) {
        const loc = span.lineStart !== null ? `L${span.lineStart}` : 'ungrounded'
        lines.push(
          `  [${span.spanId}] (${span.alignmentStatus}, ${loc}) ${span.extractionClass}: ${span.extractionText}`
        )
      }
      return lines.join('\n')
    })
  },

  'bot artifact remove': async ({ flags, client, json }) => {
    const artifactId = getOptionalStringFlag(flags, 'artifact-id')?.trim()
    if (!artifactId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <artifact-id>.')
    }
    const res = await callBots<{ removed: boolean }>(client, 'pelago.artifacts.remove', {
      artifactId,
      ...pelagoCliBotCaller()
    })
    printResult(res, json, ({ removed }) =>
      removed ? `Removed artifact ${artifactId}.` : `Artifact not found: ${artifactId}.`
    )
  }
}
