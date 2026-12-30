// Positive full-clause grammar parser for owner's own words (Items 1, 2, 4, 5).
// A clause counts ONLY when 100% consumed by [prefix] [manner] [object] <verb> [dest] [tail] with zero leftover content words.
import { QUOTED_PLACEHOLDER } from './pelago-owner-said-so-clauses'
import {
  ACTION_VERB_RES,
  BA_RE,
  BRANCH_TOKEN_RE,
  DEFAULT_REMOTE_TOKEN_RE,
  DEL_LEAD_RE,
  deletesContentsInsideFile,
  DEST_PREP_RE,
  EN_DEL_VERB_RE,
  EXTRA_FILE_TOKEN_RE,
  GENERIC_OBJ_EN_RE,
  GENERIC_OBJ_ZH_RE,
  GH_SUBACTION_VERB_RES,
  LIST_SEP_RE,
  MANNER_RE,
  PRE_DEST_PREP_RE,
  PREFIX_COMPLETION_NO_OBJ_RE,
  PREFIX_COMPLETION_WITH_OBJ_RE,
  PREFIX_SEQUENCE_RE,
  TAIL_RE,
  TARGET_SUFFIX_RE,
  TARGET_TOKEN_RE,
  tokenizeTargetsInClause,
  ZH_DEL_MOD_RE,
  ZH_DEL_VERB_RE
} from './pelago-owner-said-so-grammar-tokens'
import type { OwnerSaidSoActionRequest } from './pelago-owner-said-so-rules'

export { hasUniqueEarlierOutwardDestination } from './pelago-owner-said-so-grammar-tokens'

export type ClauseMatchResult = {
  matchedTargetIds: ReadonlySet<number>
  matchedBranch: boolean
  hasExplicitDestination: boolean
}

function consumeDeleteTargetList(input: string): string | null {
  let s = input.trimStart()
  let count = 0
  while (s.length > 0) {
    const tMatch = TARGET_TOKEN_RE.exec(s)
    if (tMatch) {
      s = s.slice(tMatch[0].length).trimStart()
      count += 1
    } else {
      const extra = EXTRA_FILE_TOKEN_RE.exec(s)
      if (!extra) {
        break
      }
      s = s.slice(extra[0].length).trimStart()
      count += 1
    }
    const sep = LIST_SEP_RE.exec(s)
    if (!sep) {
      break
    }
    s = s.slice(sep[0].length).trimStart()
  }
  return count > 0 ? s : null
}

/** Item 4: Strict complete-clause delete grammar ("\u628a/\u5c06 X(\u548c Y)\u5220\u6389", "\u5220\u9664/\u5220\u6389 X(\u548c Y)", "delete X (and Y)"). */
export function parseStrictDeleteClause(clause: string, request: OwnerSaidSoActionRequest): ClauseMatchResult | null {
  if (clause.includes(QUOTED_PLACEHOLDER)) {
    return null
  }
  const allNames = [
    request.destination,
    ...(request.destinationAliases ?? []),
    ...(request.requiredDestinations ?? []).flatMap((d) => [d.primary, ...(d.aliases ?? []), ...(d.fileName ? [d.fileName] : [])])
  ].filter((v): v is string => Boolean(v && v.trim()))
  if (allNames.some((name) => deletesContentsInsideFile(clause, name))) {
    return null
  }
  const tok = tokenizeTargetsInClause(clause, request)
  let s = tok.text
  for (let i = 0; i < 4; i += 1) {
    const lead = DEL_LEAD_RE.exec(s)
    if (!lead) {
      break
    }
    s = s.slice(lead[0].length).trimStart()
  }
  const ba = BA_RE.exec(s)
  if (ba) {
    const afterTargets = consumeDeleteTargetList(s.slice(ba[0].length))
    if (afterTargets === null) {
      return null
    }
    s = afterTargets
    for (let i = 0; i < 3; i += 1) {
      const mod = ZH_DEL_MOD_RE.exec(s)
      if (!mod) {
        break
      }
      s = s.slice(mod[0].length).trimStart()
    }
    const verb = ZH_DEL_VERB_RE.exec(s)
    if (!verb) {
      return null
    }
    s = s.slice(verb[0].length).trimStart()
  } else {
    for (let i = 0; i < 2; i += 1) {
      const mod = ZH_DEL_MOD_RE.exec(s)
      if (!mod) {
        break
      }
      s = s.slice(mod[0].length).trimStart()
    }
    const verb = ZH_DEL_VERB_RE.exec(s) ?? EN_DEL_VERB_RE.exec(s)
    if (!verb) {
      return null
    }
    const afterTargets = consumeDeleteTargetList(s.slice(verb[0].length))
    if (afterTargets === null) {
      return null
    }
    s = afterTargets
  }
  for (let i = 0; i < 3; i += 1) {
    const tail = TAIL_RE.exec(s)
    if (!tail) {
      break
    }
    s = s.slice(tail[0].length).trimStart()
  }
  if (s.replace(/[\s.,!~\u3002\uff01]+$/g, '').length > 0) {
    return null
  }
  return { matchedTargetIds: tok.matchedTargetIds, matchedBranch: false, hasExplicitDestination: tok.hasExplicitDestination }
}

function consumeDestItem(input: string, allowBranch: boolean): string | null {
  let s = input.trimStart()
  const t = TARGET_TOKEN_RE.exec(s)
  if (t) {
    s = s.slice(t[0].length)
    const suf = TARGET_SUFFIX_RE.exec(s)
    if (suf) {
      s = s.slice(suf[0].length)
    }
    s = s.trimStart()
    if (allowBranch) {
      const optOf = s.startsWith('\u7684') ? s.slice(1).trimStart() : s
      const br = BRANCH_TOKEN_RE.exec(optOf)
      if (br) {
        s = optOf.slice(br[0].length).trimStart()
      }
    }
    return s
  }
  const br = allowBranch ? BRANCH_TOKEN_RE.exec(s) : null
  if (br) {
    return s.slice(br[0].length).trimStart()
  }
  const dr = DEFAULT_REMOTE_TOKEN_RE.exec(s)
  return dr ? s.slice(dr[0].length).trimStart() : null
}

function consumeDestList(input: string, allowBranch: boolean): string | null {
  let s = consumeDestItem(input, allowBranch)
  if (s === null) {
    return null
  }
  while (s.length > 0) {
    const sep = LIST_SEP_RE.exec(s)
    if (!sep) {
      break
    }
    const next = consumeDestItem(s.slice(sep[0].length), allowBranch)
    if (next === null) {
      break
    }
    s = next
  }
  return s
}

function consumeObjectExpr(input: string, allowBranch: boolean): string | null {
  const dest = consumeDestList(input, allowBranch)
  if (dest !== null) {
    return dest
  }
  const zh = GENERIC_OBJ_ZH_RE.exec(input)
  if (zh) {
    return input.slice(zh[0].length).trimStart()
  }
  const en = GENERIC_OBJ_EN_RE.exec(input)
  return en ? input.slice(en[0].length).trimStart() : null
}

/** Items 1 & 5: Full-consumption positive grammar for non-delete boundary actions. */
export function parsePositiveOrderClause(clause: string, request: OwnerSaidSoActionRequest): ClauseMatchResult | null {
  if (clause.includes(QUOTED_PLACEHOLDER)) {
    return null
  }
  const verbRe = request.ghSubAction ? GH_SUBACTION_VERB_RES[request.ghSubAction] : ACTION_VERB_RES[request.actionKind]
  if (!verbRe) {
    return null
  }
  const tok = tokenizeTargetsInClause(clause, request)
  const allowBranch = request.actionKind === 'git_push'
  let s = tok.text

  for (let i = 0; i < 3; i += 1) {
    const p = PREFIX_COMPLETION_WITH_OBJ_RE.exec(s) ?? PREFIX_COMPLETION_NO_OBJ_RE.exec(s) ?? PREFIX_SEQUENCE_RE.exec(s)
    if (!p) {
      break
    }
    s = s.slice(p[0].length).trimStart()
  }
  for (let i = 0; i < 4; i += 1) {
    const m = MANNER_RE.exec(s)
    if (!m) {
      break
    }
    s = s.slice(m[0].length).trimStart()
  }
  for (let pass = 0; pass < 2; pass += 1) {
    const ba = BA_RE.exec(s)
    if (ba) {
      const afterObj = consumeObjectExpr(s.slice(ba[0].length), allowBranch)
      if (afterObj === null) {
        return null
      }
      s = afterObj
      for (let i = 0; i < 3; i += 1) {
        const m = MANNER_RE.exec(s)
        if (!m) {
          break
        }
        s = s.slice(m[0].length).trimStart()
      }
      continue
    }
    const prep = PRE_DEST_PREP_RE.exec(s)
    if (prep) {
      const afterDest = consumeDestList(s.slice(prep[0].length), allowBranch)
      if (afterDest === null) {
        return null
      }
      s = afterDest.replace(/^(?:\u4e0a|\u91cc|\u88e1)\s*/, '')
      for (let i = 0; i < 3; i += 1) {
        const m = MANNER_RE.exec(s)
        if (!m) {
          break
        }
        s = s.slice(m[0].length).trimStart()
      }
      continue
    }
    break
  }
  const verb = verbRe.exec(s)
  if (!verb) {
    return null
  }
  s = s.slice(verb[0].length).trimStart()
  for (let pass = 0; pass < 3; pass += 1) {
    const prep = DEST_PREP_RE.exec(s)
    if (prep) {
      const afterDest = consumeDestList(s.slice(prep[0].length), allowBranch)
      if (afterDest === null) {
        return null
      }
      s = afterDest
      continue
    }
    const obj = consumeObjectExpr(s, allowBranch)
    if (obj !== null) {
      s = obj
      continue
    }
    break
  }
  for (let i = 0; i < 4; i += 1) {
    const t = TAIL_RE.exec(s)
    if (!t) {
      break
    }
    s = s.slice(t[0].length).trimStart()
  }
  if (s.replace(/[\s.,!~\u3002\uff01]+$/g, '').length > 0) {
    return null
  }
  return {
    matchedTargetIds: tok.matchedTargetIds,
    matchedBranch: tok.matchedBranch,
    hasExplicitDestination: tok.hasExplicitDestination
  }
}
