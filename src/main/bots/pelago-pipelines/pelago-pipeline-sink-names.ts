// How a workflow's results are named: after the workflow and the step they come from.
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import {
  readSafeJsonPath,
  renderSafeJsonTemplate
} from '../../../shared/ztc-events/ztc-json-path-evaluator'

/** `{{pipeline.name}}` and `{{step.title}}`, so a result is named after the work it comes from. */
export function withWorkflowNames(
  evalRoot: Record<string, unknown>,
  name: string,
  title: string
): Record<string, unknown> {
  return { ...evalRoot, pipeline: { name }, step: { title } }
}

/** People name workflows freely ("Q3: sales/ads"); a file or folder can't have every character. */
function fileNameText(text: unknown): string {
  const safe = String(text ?? '')
    .replace(/[/\\:*?"<>|\p{Cc}]/gu, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[. ]+|[. ]+$/g, '')
  return sliceAtCodeUnitLimit(safe, 80) || 'workflow'
}

/** A file path with its details filled in. The names of the workflow and the step are made fit for a
 *  path; any other detail with a folder in it is refused. */
export function renderSafeSinkPathTemplate(
  template: string,
  evalRoot: Record<string, unknown>,
  now: number
): string {
  const { pipeline, step } = evalRoot
  const inPath = withWorkflowNames(
    evalRoot,
    fileNameText(readSafeJsonPath({ pipeline }, 'pipeline.name')),
    fileNameText(readSafeJsonPath({ step }, 'step.title'))
  )
  // Reject directory separators, drive colons, `..`, or control chars inside interpolated template values.
  return template
    .replace(/\{\{([^}]+)\}\}/g, (_match, expr: string) => {
      const rendered = renderSafeJsonTemplate(`{{${expr}}}`, inPath, now).trim()
      if (/[/\\:]|\.\.|[\p{Cc}]/u.test(rendered)) {
        throw new Error(
          `Pipeline write_file sink path placeholder "{{${expr.trim()}}}" produced unsafe path characters.`
        )
      }
      return rendered
    })
    .trim()
}
