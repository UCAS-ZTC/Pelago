import { formatCardUpsertValidationError } from '../../../../shared/ztc-cards/ztc-card-validation-error'
import { getCompiledSchema } from '../../../schema-validation/zod-schema-compilation'
import {
  formatZodError,
  type RpcAnyMethodDeclaration,
  type RpcEnvelopeMeta,
  type RpcRequest,
  type RpcResponse
} from '../core'
import { invalidArgumentResponse } from '../responses/dispatcher-error-response'

export function parseRpcRequestParams(
  request: RpcRequest,
  method: RpcAnyMethodDeclaration,
  meta: RpcEnvelopeMeta
): { value: unknown; error?: undefined } | { value?: undefined; error: RpcResponse } {
  if (method.params === null) {
    return { value: undefined }
  }
  const rawParams = request.params ?? {}
  const result = getCompiledSchema(method.params).safeParse(rawParams)
  if (!result.success) {
    const message =
      request.method === 'bots.cards.upsert'
        ? formatCardUpsertValidationError(result.error, rawParams)
        : (method.describeParamsError ?? formatZodError)(result.error)
    return {
      error: invalidArgumentResponse(request, meta, message)
    }
  }
  return { value: result.data }
}
