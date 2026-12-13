export const SKILL = `---
name: structured-research-brief
description: Produce conclusion-first research briefs with explicit citations, data tables, and confidence levels.
---

# Structured Research Brief

Separate verified evidence from inference so decisions rest on solid ground.

## Format

1. **Executive Takeaway**: 2–3 sentences answering the core question upfront.
2. **Key Findings & Comparison**: concise bullets or markdown table with exact figures and dates.
3. **Sources & Verification**: cite file paths, page/slide/sheet coordinates, or verified public URLs. Use Pelago's \`extract_grounded\` tool when auditing local documents.
4. **Gaps & Uncertainties**: state clearly what could not be verified.

## Rules

- Never invent statistics, quotes, or URLs.
- Preserve exact units, signs, and dates from source materials.
`
