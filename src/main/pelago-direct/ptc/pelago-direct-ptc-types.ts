// Contracts, strict bounds, formatting, and static pre-execution sandbox guards for De-Toxified PTC (`run_batch_script`).
import { boundUtf8HeadTail, scrubDirectToolText } from '../pelago-direct-output-sanitizer'

export const PTC_TOOL_NAME = 'run_batch_script' as const
export const PTC_DEFAULT_TIMEOUT_MS = 15_000
export const PTC_MAX_TIMEOUT_MS = 30_000
export const PTC_DEFAULT_MAX_SUB_CALLS = 16
export const PTC_MAX_SUB_CALLS = 32
export const PTC_MAX_SCRIPT_BYTES = 16 * 1024
export const PTC_MAX_OUTPUT_BYTES = 24 * 1024
export const PTC_MAX_LOG_LINES = 64
export const PTC_MAX_SINGLE_SUB_CALL_ARGS_BYTES = 64 * 1024

export type PtcSubToolCallRequest = {
  name: string
  args: Record<string, unknown>
}

export type PtcSubToolCallResponse = {
  text: string
  isError: boolean
}

export type PtcSubToolInvoker = (
  req: PtcSubToolCallRequest,
  signal: AbortSignal
) => Promise<PtcSubToolCallResponse>

export type RunPtcBatchScriptOptions = {
  script: string
  invokeTool: PtcSubToolInvoker
  allowedToolNames?: ReadonlySet<string>
  timeoutMs?: number
  maxSubCalls?: number
  maxOutputBytes?: number
  vaultSecrets?: readonly string[]
  signal?: AbortSignal
}

export type RunPtcBatchScriptResult = {
  ok: boolean
  outputText: string
  resultValue?: unknown
  logs: string[]
  subCallsExecuted: number
  subCallTrace: { name: string; isError: boolean }[]
  timedOut: boolean
  aborted: boolean
  errorCode?:
    | 'invalid_script'
    | 'forbidden_syntax'
    | 'timeout'
    | 'aborted'
    | 'sub_call_limit'
    | 'runtime_error'
    | 'worker_error'
}

const FORBIDDEN_PTC_PATTERNS: readonly { code: string; pattern: RegExp }[] = [
  { code: 'require', pattern: /\brequire\s*\(/ },
  { code: 'dynamic_import', pattern: /\bimport\s*\(/ },
  { code: 'import_meta', pattern: /\bimport\s*\.\s*meta\b/ },
  { code: 'process', pattern: /\bprocess\b/ },
  { code: 'child_process', pattern: /\bchild_process\b/ },
  { code: 'execSync', pattern: /\bexecSync\b|\bspawnSync\b|\bexecFile\b|\bexecFileSync\b/ },
  { code: 'raw_sh', pattern: /\bsh\s*\(/ },
  { code: 'node_fs', pattern: /\b(?:node:)?fs\b|\breadFileSync\b|\bwriteFileSync\b/ },
  { code: 'node_net', pattern: /\b(?:node:)?(?:net|tls|http|https|dgram|dns)\b/ },
  { code: 'raw_fetch', pattern: /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/ },
  { code: 'worker_threads', pattern: /\bworker_threads\b/ },
  { code: 'vm_module', pattern: /\bnode:vm\b/ },
  { code: 'code_gen', pattern: /\beval\s*\(|\bnew\s+Function\b/ },
  { code: 'proto_escape', pattern: /\b__proto__\b|\bconstructor\s*\.\s*constructor\b|\[\s*['"]constructor['"]\s*\]/ },
  { code: 'global_escape', pattern: /\bglobalThis\b|\bglobal\b/ }
]

/**
 * Defense-in-depth static pre-check on PTC scripts before spinning up the isolated Worker + VM sandbox.
 * Even if bypassed by obfuscation, the Worker VM enforces `codeGeneration: { strings: false, wasm: false }`
 * and provides zero host-realm references (`require`/`process`/`fs`/`net`/`fetch`/`sh`).
 */
export function validatePtcScriptSource(
  script: string
): { ok: true; script: string } | { ok: false; reason: string; code: 'invalid_script' | 'forbidden_syntax' } {
  if (typeof script !== 'string' || script.trim().length === 0) {
    return { ok: false, code: 'invalid_script', reason: 'PTC script must be a non-empty string.' }
  }
  const byteLength = Buffer.byteLength(script, 'utf8')
  if (byteLength > PTC_MAX_SCRIPT_BYTES) {
    return {
      ok: false,
      code: 'invalid_script',
      reason: `PTC script exceeds ${PTC_MAX_SCRIPT_BYTES} byte limit (${byteLength} bytes).`
    }
  }
  for (const rule of FORBIDDEN_PTC_PATTERNS) {
    if (rule.pattern.test(script)) {
      return {
        ok: false,
        code: 'forbidden_syntax',
        reason: `PTC sandbox rejected forbidden token/API (${rule.code}). Only pure JS orchestration and await pelagoTool(name, args) are permitted.`
      }
    }
  }
  return { ok: true, script }
}

export function clampPtcInt(raw: number | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return fallback
  }
  return Math.max(min, Math.min(max, Math.floor(raw)))
}

export function formatPtcBatchOutput(input: {
  ok: boolean
  resultValue?: unknown
  errorMessage?: string
  logs: readonly string[]
  subCallTrace: readonly { name: string; isError: boolean }[]
  secrets: readonly string[]
  maxOutputBytes: number
}): string {
  const sections: string[] = []
  if (input.logs.length > 0) {
    sections.push(`[logs]\n${input.logs.join('\n')}`)
  }
  if (input.ok) {
    const body =
      input.resultValue === undefined || input.resultValue === null
        ? '(completed with no return value)'
        : typeof input.resultValue === 'string'
          ? input.resultValue
          : JSON.stringify(input.resultValue, null, 2)
    sections.push(`[result]\n${body}`)
  } else {
    sections.push(`[error]\n${input.errorMessage ?? 'PTC batch script failed.'}`)
  }
  const traceSummary =
    input.subCallTrace.length > 0
      ? input.subCallTrace.map((t) => `${t.name}${t.isError ? '(err)' : '(ok)'}`).join(', ')
      : 'none'
  sections.push(`[ptc_meta] sub_calls=${input.subCallTrace.length} trace=${traceSummary}`)
  const scrubbed = scrubDirectToolText(sections.join('\n\n'), input.secrets)
  return boundUtf8HeadTail(scrubbed, input.maxOutputBytes).text
}
