// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import {
  ACCOUNT_DELETION_EMAIL_SLOT,
  renderHighlightedEmailCopy
} from './DeleteAccountDialogContent'

afterEach(() => {
  cleanup()
})

describe('renderHighlightedEmailCopy', () => {
  it('routes dialog copy through translate() brand sanitization and highlights the email verbatim', () => {
    const template = translate(
      'settings.deleteAccount.dialogDescription',
      'This permanently deletes your Pelago account (<email>{{email}}</email>) and its cloud data. You can’t undo it.',
      { email: ACCOUNT_DELETION_EMAIL_SLOT }
    )
    const { container } = render(<p>{renderHighlightedEmailCopy(template, 'alex@orca.example')}</p>)

    expect(container.textContent).toContain('Pelago account (alex@orca.example)')
    expect(container.textContent).not.toContain('Orca account')
    const highlighted = container.querySelector('span.font-medium')
    expect(highlighted?.textContent).toBe('alex@orca.example')
  })

  it('handles translations without <email> wrapper tags', () => {
    const { container } = render(
      <p>
        {renderHighlightedEmailCopy(
          `Type ${ACCOUNT_DELETION_EMAIL_SLOT} to confirm`,
          'dev@example.com'
        )}
      </p>
    )

    expect(container.textContent).toBe('Type dev@example.com to confirm')
    expect(container.querySelector('span.font-medium')?.textContent).toBe('dev@example.com')
  })
})
