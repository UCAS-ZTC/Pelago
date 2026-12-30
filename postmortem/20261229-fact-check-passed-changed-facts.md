# The fact check passed claims with a changed number, unit or negation

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2026-12-29` |
| **Severity**         | `P1` |
| **Subsystem**        | Verified artifacts / fact check without a model (`src/main/pelago-grounding/`) |
| **Fix Commit(s)**    | `72b7db807` (`fix(fact-check): a changed number never passes; ...`) for numbers; the commit that adds this file for negations, opposites and units |
| **Regression Fence** | `pelago-grounding-number-gate.test.ts`, `pelago-grounding-polarity.test.ts`, `pelago-grounding-true-claims.test.ts`, `pelago-pipeline-grounding-gate-numbers.test.ts` |

## 1. Symptom

`pelago bot artifact verify` reported claims as grounded although they stated something else than the source. `verdict` was `verified` and the rate 100%, in the default and in the strict mode. Found by a user's employee on 2026-12-29 in 0.2.0:

| Source | Claim | Confidence |
| :----- | :---- | :--------- |
| 工程中心有一名专员 | 工程中心有五名专员 | 0.8 |
| 十分钟 | 一分钟 | 0.787 |
| 3 小时 | 3 分钟 | 0.7 |

Measured in the same code while the numbers were being repaired:

| Source | Claim | Confidence |
| :----- | :---- | :--------- |
| 该项目没完成最终验收 | 该项目完成最终验收 | 0.92 |
| 客户不同意该项变更方案 | 客户同意该项变更方案 | 0.92 |
| The vendor rarely meets the delivery deadline | The vendor meets the delivery deadline | 0.92 |
| 项目预算为5000元 | 项目预算为5000公斤 | 0.675 |
| 货物重量为5 kg | 货物重量为5 g | 0.771 |

The same matcher serves `artifact extract`, the `extract_grounded` tool of Pelago Direct and the grounding gate of pipelines, so a pipeline could pass a step on such a claim.

## 2. Root Cause

The aligner accepts a passage when 75% of the claim's words occur in it in order. One changed character in a sentence of nine stays above that. Separate checks were meant to catch changed facts, and each had gaps:

- `extractChineseNumerals` counted a single Chinese numeral only before a short list of characters. 名, 点 and 条 were not in it. English number words, months and Roman numerals were not read at all.
- `hasNumericIntegrity` asked whether the claim's numbers occur in the source. Numbers left out and numbers in another order passed.
- `NEGATION_MARKER_REGEX` knew 没有 but not 没. `ZH_NON_NEGATING_COMPOUNDS_REGEX` removed 不同, 不少 and 未必 before the check, and with them 不同意, 不少于 and 未必接受. Words such as rarely, refused and 拒绝, and pairs such as above/below, were in no list.
- `UNIT_MARKER_REGEX` listed currencies and data sizes. Most units of weight, length and time were missing, and a unit missing from the claim was accepted for kg, lb and ms.
- The tests used the words that were in the lists, so they could not show the gaps.

## 3. Real Code Fix

- `pelago-grounding-quantities.ts` reads every number as a value with its unit. `pelago-grounding-number-gate.ts` compares both in order. Equal values and units in another spelling agree; units are never converted.
- `pelago-grounding-polarity.ts` reads negations and opposites with their position, including a negation of the same clause in front of the passage. The words are in `pelago-grounding-polarity-words-zh.ts` and `-en.ts`, together with the words that only look like a negation (不仅, 未来, 无锡, 区别).
- `pelago-grounding-fact-gate.ts` is the one gate for every kind of match.
- `pelago-word-aligner-contradiction.ts` refuses a claim about B that matched a similar statement about A while the statement about B says otherwise.
- The result names both words (`numberDifference` on a span, `numberMismatches` in the summary) in the CLI, the tool, the pipeline gate and the app.

**Invariant**: a passage grounds a claim only when numbers, units, negations and opposites are the same in both. When unsure, the claim is refused.

## 4. Permanent Regression Fence

- `pelago-grounding-number-gate.test.ts`: changed, missing, extra and swapped numbers, and every pair of 18 values in several spellings.
- `pelago-grounding-polarity.test.ts`: pairs of opposite sentences, each checked in both directions and both modes, the units, and all cases the employee measured.
- `pelago-grounding-true-claims.test.ts`: 42 exact quotes that must pass, and 42 light paraphrases with the refused ones listed by name. It fails when the gate starts to refuse true claims.
- `pelago-pipeline-grounding-gate-numbers.test.ts`: the pipeline gate fails on each kind and reports both words.

## 5. Verification

`node_modules/.bin/vitest run --config config/vitest.config.ts src/main/pelago-grounding src/main/bots/pelago-pipelines src/main/bots/pelago-artifacts src/cli`

Not covered:

- Opposites that are in no list pass when the rest of the sentence is the same.
- A changed name (`Anna` for `Maria`) is not a number, unit or negation and can still pass as a close match.
- Results stored before the fix keep their old verdict.
