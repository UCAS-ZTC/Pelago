import { expect, it } from 'vitest'
import type { ModelFabricProvider } from '../../../shared/model-fabric/model-fabric-schemas'
import { evaluateModelRoutingSelection } from './pelago-restart-check-model-validation'

const provider = (more: Partial<ModelFabricProvider>): ModelFabricProvider =>
  ({ id: 'fuse', label: 'fuse', enabled: true, models: [], ...more }) as unknown as ModelFabricProvider

const labelOf = (entry: ModelFabricProvider | null, modelId = 'group/coding'): string =>
  evaluateModelRoutingSelection(
    { providerId: 'fuse', modelId },
    new Map(entry ? [[entry.id, entry]] : []),
    []
  ).label

it('names a model as the chats do, not by its service and path', () => {
  expect(labelOf(provider({}))).toBe('coding')
  expect(labelOf(null)).toBe('coding')
  expect(
    labelOf(
      provider({ models: [{ id: 'group/coding', displayName: 'Coding' }] as ModelFabricProvider['models'] })
    )
  ).toBe('Coding')
  expect(labelOf(provider({}), '')).toBe('fuse')
})
