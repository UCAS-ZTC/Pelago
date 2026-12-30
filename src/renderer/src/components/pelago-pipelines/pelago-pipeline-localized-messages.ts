// Localized UI formatters for workflow gate reasons, run errors, and blueprint import errors.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoBlueprintParseErrorCode } from '../../../../shared/ztc-bots/pelago-pipeline-blueprint-memory'

export { formatLocalizedGateReason } from './pelago-pipeline-gate-reason-messages'
export { formatLocalizedPipelineRunError } from '../../../../shared/ztc-bots/pelago-pipeline-run-error-messages'

/** Localizes blueprint JSON parse/validation errors in the Import dialog while preserving backend error details. */
export function formatLocalizedBlueprintError(
  t: Translate,
  parsed: { error: string; errorCode?: PelagoBlueprintParseErrorCode; errorDetail?: string }
): string {
  const detail = parsed.errorDetail ?? parsed.error
  switch (parsed.errorCode) {
    case 'too_large':
      return t('pelago.pipelines.importTooLarge', 'The file is larger than 256 KB and cannot be imported.')
    case 'invalid_json':
      return t(
        'pelago.pipelines.importErrorInvalidJson',
        'Invalid JSON syntax in workflow blueprint.'
      )
    case 'not_object':
      return t(
        'pelago.pipelines.importErrorNotObject',
        'Workflow blueprint root must be a JSON object.'
      )
    case 'forbidden_keys':
      return t(
        'pelago.pipelines.importErrorForbiddenKeys',
        'Workflow blueprint contains forbidden prototype keys or exceeds max nesting depth.'
      )
    case 'schema_invalid':
      return t(
        'pelago.pipelines.importErrorSchemaInvalid',
        'Invalid workflow blueprint format: {{detail}}',
        { detail }
      )
    case 'redaction_invalid':
      return t(
        'pelago.pipelines.importErrorRedactionInvalid',
        'Invalid blueprint after redaction: {{detail}}',
        { detail }
      )
    case 'ast_invalid':
      return t('pelago.pipelines.importErrorAstInvalid', 'Invalid workflow structure: {{detail}}', {
        detail
      })
    default:
      return parsed.error
  }
}
