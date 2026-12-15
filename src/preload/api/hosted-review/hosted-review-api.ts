import type {
  BitbucketConnectArgs,
  BitbucketConnectResult,
  BitbucketConnectionStatus
} from '../../../shared/bitbucket/bitbucket-credentials'
import type {
  CreateHostedReviewArgs,
  CreateHostedReviewResult,
  CreateStackedHostedReviewArgs,
  CreateStackedHostedReviewResult,
  HostedReviewCreationEligibility,
  HostedReviewCreationEligibilityArgs,
  HostedReviewForBranchArgs,
  HostedReviewForBranchReply,
  HostedReviewInfo
} from '../../../shared/source-control/hosted-review/hosted-review-contracts'

export type HostedReviewApi = {
  forBranch: {
    (
      args: HostedReviewForBranchArgs & { reportReadOutcome?: false }
    ): Promise<HostedReviewInfo | null>
    (args: HostedReviewForBranchArgs): Promise<HostedReviewForBranchReply>
  }
  getCreationEligibility: (
    args: HostedReviewCreationEligibilityArgs
  ) => Promise<HostedReviewCreationEligibility>
  create: (args: CreateHostedReviewArgs) => Promise<CreateHostedReviewResult>
  createStacked: (args: CreateStackedHostedReviewArgs) => Promise<CreateStackedHostedReviewResult>
}

export type BitbucketApi = {
  connect: (args: BitbucketConnectArgs) => Promise<BitbucketConnectResult>
  disconnect: () => Promise<void>
  status: () => Promise<BitbucketConnectionStatus>
}

export type AzureDevOpsCredentialSaveArgs = {
  pat?: string | null
  accessToken?: string | null
  apiBaseUrl?: string | null
  username?: string | null
}

export type AzureDevOpsCredentialStatus = {
  configured: boolean
  hasStoredCredential: boolean
  hasPat: boolean
  hasAccessToken: boolean
  apiBaseUrl: string | null
  username: string | null
  source: 'environment' | 'stored' | 'none'
}

export type GiteaCredentialSaveArgs = {
  token?: string | null
  apiBaseUrl?: string | null
}

export type GiteaCredentialStatus = {
  configured: boolean
  hasStoredCredential: boolean
  hasToken: boolean
  apiBaseUrl: string | null
  source: 'environment' | 'stored' | 'none'
}

export type AzureDevOpsApi = {
  saveCredential: (
    args: AzureDevOpsCredentialSaveArgs
  ) => Promise<{ ok: true; status: AzureDevOpsCredentialStatus } | { ok: false; error: string }>
  clearCredential: () => Promise<void>
  credentialStatus: () => Promise<AzureDevOpsCredentialStatus>
}

export type GiteaApi = {
  saveCredential: (
    args: GiteaCredentialSaveArgs
  ) => Promise<{ ok: true; status: GiteaCredentialStatus } | { ok: false; error: string }>
  clearCredential: () => Promise<void>
  credentialStatus: () => Promise<GiteaCredentialStatus>
}
