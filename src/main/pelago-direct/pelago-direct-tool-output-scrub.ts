// Secret scrubbing helper for Pelago Direct sandboxed tool outputs.
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { DirectToolExecutionOutput } from './pelago-direct-tool-runner'

export function scrubDirectToolOutput(
  out: DirectToolExecutionOutput,
  secrets: readonly string[]
): DirectToolExecutionOutput {
  return {
    ...out,
    text: scrubDirectToolText(out.text, secrets),
    ...(out.untrustedSourceLabel
      ? { untrustedSourceLabel: scrubDirectToolText(out.untrustedSourceLabel, secrets) }
      : {}),
    ...(out.webSearchResults
      ? {
          webSearchResults: out.webSearchResults.map((r) => ({
            ...r,
            ...(r.title ? { title: scrubDirectToolText(r.title, secrets) } : {}),
            url: scrubDirectToolText(r.url, secrets)
          }))
        }
      : {}),
    ...(out.diff
      ? {
          diff: {
            path: scrubDirectToolText(out.diff.path, secrets),
            patch: scrubDirectToolText(out.diff.patch, secrets)
          }
        }
      : {})
  }
}
