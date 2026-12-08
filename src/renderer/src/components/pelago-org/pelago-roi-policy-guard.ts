// Narrow runtime guard confirming a fetched policy payload matches PelagoModelPolicy without type assertions.
import {
  PelagoModelPolicySchema,
  type PelagoModelPolicy
} from '../../../../shared/ztc-bots/pelago-model-registry-schema'

export type { PelagoModelPolicy }

export function isPelagoModelPolicy(value: unknown): value is PelagoModelPolicy {
  return value !== null && value !== undefined && PelagoModelPolicySchema.safeParse(value).success
}
