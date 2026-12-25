import { describe, expect, it } from 'vitest'
import { gitGraphActionMessage } from '@/components/editor/git-graph/git-graph-commit-action-copy'
import type { Translate } from '@/i18n/use-translate'
import { formatPelagoUiError } from './pelago-user-error'
import { translateRemotePairingFailureDescription } from './remote-pairing/remote-pairing-copy'

const identityTranslate = ((_key: string, fallback: string, options?: Record<string, unknown>) => {
  if (!options) {
    return fallback
  }
  return fallback.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options[name] ?? ''))
}) as Translate

describe('renderer Pelago error and remote-pairing copy boundaries', () => {
  it('sanitizes Orca, Model Fabric, and Magpie in formatPelagoUiError while keeping technical tokens', () => {
    expect(
      formatPelagoUiError(
        new Error('Orca failed to connect to Model Fabric via local Magpie (magpie/copilot/gpt-4o)'),
        identityTranslate
      )
    ).toBe(
      'Pelago failed to connect to Model Routing Center via Model Routing Center (Local) (magpie/copilot/gpt-4o)'
    )
    expect(
      formatPelagoUiError(null, identityTranslate, 'Orca could not open Model Fabric.')
    ).toBe('Pelago could not open Model Routing Center.')
  })

  it('uses Pelago fallback endpoint in remote pairing descriptions when endpoint is null', () => {
    const mismatch = translateRemotePairingFailureDescription(
      'host-identity-mismatch',
      null,
      identityTranslate
    )
    expect(mismatch).toContain('Pelago')
    expect(mismatch).not.toContain('reached Orca')

    const unreachable = translateRemotePairingFailureDescription(
      'host-unreachable',
      null,
      identityTranslate
    )
    expect(unreachable).toContain('reach Pelago.')
    expect(unreachable).not.toContain('reach Orca.')
  })

  it('matches both legacy Orca and sanitized Pelago create-branch failure sentinels', () => {
    const legacy = gitGraphActionMessage({
      outcome: 'refused',
      message: "Orca couldn't create the branch. Check this repository in a terminal, then try again."
    })
    const sanitized = gitGraphActionMessage({
      outcome: 'refused',
      message:
        "Pelago couldn't create the branch. Check this repository in a terminal, then try again."
    })
    expect(sanitized).toBe(legacy)
  })
})
