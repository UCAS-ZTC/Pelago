// What came back from "try it once", in plain words: which of key, name, address or text to look at.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoVaultAuthScheme } from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoVaultTestConnectivityResult } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'

const NO_KEY_ARRIVED_RE =
  /missing|not (?:been )?(?:provided|supplied|found|present)|no (?:api[- ]?key|token|auth)|required|provide (?:an?|your)/i

export type TryResultWords = { isOk: boolean; title: string; advice: string | null; answer: string | null }

export function explainTryResult(
  result: PelagoVaultTestConnectivityResult,
  sent: { scheme: PelagoVaultAuthScheme; keyName: string },
  t: Translate
): TryResultWords {
  const { status } = result
  const answer = result.snippet?.trim() || null
  const failed = (title: string, advice: string | null): TryResultWords => ({
    isOk: false,
    title,
    advice,
    answer
  })
  if (result.ok) {
    return { isOk: true, title: t('pelago.vault.try.ok', 'It works. The service answered:'), advice: null, answer }
  }
  if (status === null) {
    return {
      ...failed(
        t('pelago.vault.try.unreachable', 'The service could not be reached'),
        t('pelago.vault.try.unreachableAdvice', 'Check the address and your internet connection.')
      ),
      answer: result.error?.trim() || null
    }
  }
  if (status === 401 || status === 403) {
    const name = sent.scheme === 'bearer' ? 'Authorization' : sent.keyName
    return NO_KEY_ARRIVED_RE.test(answer ?? '') && !/invalid|incorrect|wrong/i.test(answer ?? '')
      ? failed(
          t('pelago.vault.try.noKey', 'The service did not find a key'),
          t(
            'pelago.vault.try.noKeyAdvice',
            'The key was sent as {{name}}. Check under "How the key is sent" what the service calls it.',
            { name }
          )
        )
      : failed(
          t('pelago.vault.try.wrongKey', 'The service did not accept the key'),
          t(
            'pelago.vault.try.wrongKeyAdvice',
            'Check that the key is complete and still valid. If it is, the name may be wrong: it was sent as {{name}}.',
            { name }
          )
        )
  }
  if (status === 404 || status === 410) {
    return failed(
      t('pelago.vault.try.wrongAddress', 'There is nothing at this address'),
      t('pelago.vault.try.wrongAddressAdvice', 'Compare the address with the one in the service\u2019s documentation, letter by letter.')
    )
  }
  if (status === 405) {
    return failed(
      t('pelago.vault.try.wrongMethod', 'The address is right, but it is used another way'),
      t('pelago.vault.try.wrongMethodAdvice', 'Switch between "Send a request" and "Read only" next to the address.')
    )
  }
  if (status === 402 || status === 429) {
    return failed(
      t('pelago.vault.try.limit', 'The key works, but the service says it has been used too much'),
      t('pelago.vault.try.limitAdvice', 'Wait a little, or check your plan and credit with the service.')
    )
  }
  if (status >= 500) {
    return failed(
      t('pelago.vault.try.serviceDown', 'The service has a problem of its own (HTTP {{status}})', { status }),
      t('pelago.vault.try.serviceDownAdvice', 'Try again later. Your settings may be right.')
    )
  }
  if (status >= 400) {
    return failed(
      t('pelago.vault.try.wrongSample', 'The service answered, but it did not understand the sample text'),
      t('pelago.vault.try.wrongSampleAdvice', 'Address and key seem right. Change the sample text to what the service expects.')
    )
  }
  return failed(t('pelago.vault.try.otherAnswer', 'The service sent an unexpected answer (HTTP {{status}})', { status }), null)
}
