# The real PowerPoint called every deck made by an employee damaged

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2026-12-29` |
| **Severity**         | `P0` |
| **Subsystem**        | Pelago Presentations / `generate_presentation` |
| **Fix Commit(s)**    | the commit that adds this file |
| **Regression Fence** | `pelago-pptx-real-powerpoint.test.ts` |

## 1. Symptom

Microsoft PowerPoint refused to open any `.pptx` written by `generate_presentation` ("The file or directory is corrupted and unreadable", `0x80070570`), with every layout and theme. LibreOffice opened the same files without a word. All releases with `generate_presentation` up to 0.2.0 are affected.

## 2. Root Cause

The notes master and the slide master both pointed to `ppt/theme/theme1.xml`. PowerPoint wants a theme part of its own for every master. The package was valid as a ZIP and as XML, so our own reader, the tests and the visual check (all built on LibreOffice or our parser) had nothing to say.

Found by changing one thing at a time in a refused deck: without notes it opens; with a second theme part for the notes master it opens; other suspects (`type="screen16x9"`) make no difference.

## 3. Real Code Fix

- `pelago-pptx-package-builder.ts` writes `ppt/theme/theme2.xml` for the notes master, with its content type and relationship.
- Seen in the same check and fixed with it: pictures were squeezed into a fixed box, photos were stored under the wrong type, captions were dropped, and a picture on a layout without a place for it disappeared silently (now `media_not_shown`).

**Invariant**: no two masters share a theme part, and an Office file counts as working only when the real Word, Excel or PowerPoint has opened it.

## 4. Permanent Regression Fence

`pelago-pptx-real-powerpoint.test.ts`: every master has its own theme part, every part has a content type, no relationship points to a missing part, pictures keep their proportion and caption.

## 5. Verification

`node_modules/.bin/vitest run --config config/vitest.config.ts src/main/pelago-presentations`

Real PowerPoint, hidden: one deck per layout, chart type and kind of picture, and all slides together in three themes and two proportions. All opened, and every slide was drawn and looked at.
