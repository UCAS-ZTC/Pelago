// Reads the claims of `bot artifact verify` and names the wrong field in the wrong claim before anything is sent.
import { readFile } from 'node:fs/promises'
import type { PelagoClaimInput } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoClaimInputSchema } from '../../shared/ztc-bots/pelago-verified-artifact-rpc-params'
import { readStdin } from '../arguments/flag-or-stdin-payload'
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'
import { CLAIMS_FORMAT_NOTES } from './pelago-artifact-claims-format'

// Names people and models write instead of the real ones.
const LIKELY_FIELD: Readonly<Record<string, string>> = {
  class: 'extractionClass',
  type: 'extractionClass',
  category: 'extractionClass',
  extraction_class: 'extractionClass',
  text: 'extractionText',
  claim: 'extractionText',
  statement: 'extractionText',
  quote: 'extractionText',
  extraction_text: 'extractionText'
}
const REQUIRED_FIELDS = ['extractionClass', 'extractionText']
const MAX_LISTED_CLAIMS = 5

function invalidClaims(problems: readonly string[]): RuntimeClientError {
  return new RuntimeClientError(
    'invalid_argument',
    ['The claims were not checked.', ...problems, ...CLAIMS_FORMAT_NOTES].join('\n')
  )
}

function describeClaim(claim: unknown): string[] {
  const parsed = PelagoClaimInputSchema.safeParse(claim)
  if (parsed.success) {
    return []
  }
  if (typeof claim !== 'object' || claim === null || Array.isArray(claim)) {
    return ['must be an object with "extractionClass" and "extractionText"']
  }
  const missing = REQUIRED_FIELDS.filter((field) => !(field in claim))
  const others = parsed.error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => {
        const likely = LIKELY_FIELD[key]
        return `unknown field "${key}"${likely ? ` (use "${likely}")` : ''}`
      })
    }
    const field = issue.path.map(String).join('.')
    return missing.includes(field) ? [] : [`"${field}": ${issue.message}`]
  })
  return [...missing.map((field) => `missing "${field}"`), ...others]
}

/** The claims as the runtime takes them, or an error that lists each wrong claim. */
export function parseClaims(raw: string): PelagoClaimInput[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw invalidClaims([
      `The claims are not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    ])
  }
  const list =
    parsed && typeof parsed === 'object' && 'claims' in parsed
      ? parsed.claims
      : parsed && typeof parsed === 'object' && 'extractions' in parsed
        ? parsed.extractions
        : parsed
  if (!Array.isArray(list) || list.length === 0) {
    throw invalidClaims(['Expected a JSON array with at least one claim.'])
  }
  const wrong = list.flatMap((claim: unknown, index) => {
    const problems = describeClaim(claim)
    return problems.length > 0 ? [`Claim ${index + 1}: ${problems.join('; ')}.`] : []
  })
  if (wrong.length > 0) {
    const rest = wrong.length - MAX_LISTED_CLAIMS
    throw invalidClaims([
      ...wrong.slice(0, MAX_LISTED_CLAIMS),
      ...(rest > 0
        ? [`${rest} more claim${rest === 1 ? ' is' : 's are'} wrong in the same list.`]
        : [])
    ])
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every entry passed PelagoClaimInputSchema above.
  return list as PelagoClaimInput[]
}

/** Claims from `--claims-file <path|->` or `--claims-json <json>`. */
export async function readClaimsFlags(
  flags: Map<string, string | boolean>
): Promise<PelagoClaimInput[]> {
  const claimsFile = getOptionalStringFlag(flags, 'claims-file')?.trim()
  const claimsJson = getOptionalStringFlag(flags, 'claims-json')?.trim()
  if (claimsFile && claimsJson) {
    throw new RuntimeClientError('invalid_argument', 'Pass either --claims-file or --claims-json.')
  }
  if (claimsJson) {
    return parseClaims(claimsJson)
  }
  if (!claimsFile) {
    throw new RuntimeClientError(
      'invalid_argument',
      ['Missing --claims-file <path|-> or --claims-json <json>.', ...CLAIMS_FORMAT_NOTES].join('\n')
    )
  }
  if (claimsFile === '-') {
    return parseClaims(
      await readStdin(
        'claims',
        'Pipe the claims JSON into this command, or use --claims-file <path> or --claims-json <json>.'
      )
    )
  }
  try {
    return parseClaims(await readFile(claimsFile, 'utf8'))
  } catch (error) {
    if (error instanceof RuntimeClientError) {
      throw error
    }
    throw new RuntimeClientError(
      'invalid_argument',
      `Could not read --claims-file "${claimsFile}": ${error instanceof Error ? error.message : String(error)}`
    )
  }
}
