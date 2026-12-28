import { expect, it } from 'vitest'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { savedYoloPermissions } from './use-onboarding-yolo-permissions'

it('shows a new installation that agents ask first, and an older profile what it has', () => {
  const fresh = getDefaultSettings('/home/new')
  expect(savedYoloPermissions(null)).toBe(false)
  expect(savedYoloPermissions(fresh)).toBe(false)
  expect(savedYoloPermissions({ ...fresh, agentPermissionDefault: 'full-access' })).toBe(true)
})
