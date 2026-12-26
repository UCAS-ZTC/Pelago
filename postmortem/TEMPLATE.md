# <Short Descriptive Incident Title>

| Field                | Value                                                        |
| :------------------- | :----------------------------------------------------------- |
| **Date**             | `YYYY-MM-DD`                                                 |
| **Severity**         | `P0` / `P1`                                                  |
| **Subsystem**        | `<e.g. Packaging / Model Routing Center / Privacy Guard>`    |
| **Fix Commit(s)**    | `<short-sha>` (`<commit subject>`)                           |
| **Regression Fence** | `<path/to/test-or-ratchet>` (`<specific test name or gate>`) |

## 1. Symptom

What failed, how it manifested to users or CI, and what impact it caused (or would have caused on release).

## 2. Root Cause

The exact technical mechanism behind the failure, citing specific file paths and symbols.

## 3. Real Code Fix

Concise summary of the production code change and the invariant it now enforces.

## 4. Permanent Regression Fence

Exact automated test(s), static ratchet(s), or CI step(s) that permanently block reintroduction of this defect.

## 5. Verification

Commands run to confirm the fix and fence, plus any explicit scope boundaries ("Not covered").
