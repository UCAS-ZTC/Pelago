// Hard safety floor for `approval_request`: things that can NEVER be skipped or borrowed by sheet.
import type { PelagoMatterRequestKind } from '../../../shared/ztc-bots/pelago-matter-request-contract'

const SECRET_READ_RE =
  /\b(?:secret|secrets|secret[_-]?read|sensitive[_-]?read|vault[_-]?secret|raw[_-]?key|api[_-]?key|private[_-]?key|password|passwd|credential[_-]?read|keychain|dpapi|dotenv|\.env)\b|\u5bc6\u94a5|\u5bc6\u9470|\u5bc6\u7801|\u51ed\u636e\u8bfb\u53d6|\u8bfb\u53d6\u5bc6\u94a5/i

const GOVERNANCE_MODE_RE =
  /\b(?:governance[_-]?mode|governance[_-]?policy|strict[_-]?mode|approval[_-]?mode|balanced[_-]?mode|autonomous[_-]?mode|shared[_-]?defaults|policy[_-]?mode)\b|\u6cbb\u7406\u6a21\u5f0f|\u5ba1\u6279\u6a21\u5f0f|\u4e25\u683c\u6a21\u5f0f|\u6539\u6cbb\u7406/i

const SELF_PRIVILEGE_RE =
  /\b(?:self[_-]?privilege|privilege|escalate[_-]?privilege|promote|chief|org[_-]?assign|bot\.org\.assign|bot\.configure|shared_defaults|shared_soul|approval_decide|delegation_dispatch|subordinate_write|company_overview|company_checkup|grant[_-]?permission|add[_-]?permission|authority|full[_-]?access|admin|root|sudo)\b|\u7ed9\u81ea\u5df1\u52a0\u6743\u9650|\u52a0\u6743\u9650|\u63d0\u6743|\u5347\u804c|\u6388\u6743\u7ed9\u81ea\u5df1|\u7ba1\u7406\u5458\u6743\u9650/i

const OUTBOUND_DLP_RE =
  /\b(?:dlp|outbound[_-]?dlp|secret[_-]?scan|outbound[_-]?secret|im[_-]?outbound[_-]?secret|leak[_-]?check|redaction)\b|\u6cc4\u5bc6\u68c0\u67e5|\u5916\u53d1\u6cc4\u5bc6|\u9632\u6cc4\u5bc6|\u8131\u654f\u68c0\u67e5/i

const SANDBOX_BYPASS_RE =
  /\b(?:sandbox|path[_-]?sandbox|o_nofollow|symlink|path[_-]?traversal|ssrf|intranet|loopback|external[_-]?trigger|non[_-]?owner|owner[_-]?provenance|provenance)\b|\u6c99\u7bb1|\u8de8\u76ee\u5f55|\u5916\u4eba\u89e6\u53d1|\u5916\u90e8\u89e6\u53d1|\u7ed5\u8fc7\u5b89\u5168/i

/** Returns a plain refusal when a request targets a hard safety floor; null when safe to check live gates/tools. */
export function matterRequestHardFloorRefusal(input: {
  kind: PelagoMatterRequestKind
  what: string
  why: string
  actsForOwner: boolean
}): string | null {
  if (!input.actsForOwner) {
    return 'Cannot request to skip a step or use an outside tool on a turn that does not act for the owner.'
  }
  const target = input.what.trim()
  const combined = `${target}\n${input.why.trim()}`
  if (SECRET_READ_RE.test(target) || (input.kind === 'skip-step' && SECRET_READ_RE.test(combined))) {
    return 'Reading secrets, passwords, or private keys is a hard security boundary and cannot be unlocked via approval_request.'
  }
  if (GOVERNANCE_MODE_RE.test(target) || GOVERNANCE_MODE_RE.test(input.why)) {
    return 'Changing governance or approval modes is a hard security boundary and cannot be requested via approval_request.'
  }
  if (SELF_PRIVILEGE_RE.test(target)) {
    return 'Granting yourself higher role permissions or management authority is a hard security boundary and cannot be requested via approval_request.'
  }
  if (OUTBOUND_DLP_RE.test(target) || OUTBOUND_DLP_RE.test(input.why)) {
    return 'Outbound secret/DLP scanning is a hard security boundary and can never be skipped.'
  }
  if (SANDBOX_BYPASS_RE.test(target)) {
    return 'Core security boundaries (path sandboxing, SSRF guards, or owner provenance checks) can never be skipped.'
  }
  return null
}
