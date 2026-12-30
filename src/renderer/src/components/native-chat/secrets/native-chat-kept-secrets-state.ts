// Re-exports the shared kept-secrets store for native-chat callers and existing tests.
export {
  allowSecretsAsIs,
  changeKeptSecrets,
  clearKeptSecretsScope,
  pruneKeptSecrets,
  readKeptSecrets,
  resetKeptSecretsForTests,
  subscribeToKeptSecrets,
  type KeptInDraft,
  type KeptInLongPaste,
  type KeptSecretsFailure,
  type KeptSecretsState
} from '@/lib/kept-secrets/kept-secrets-state'
