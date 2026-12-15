import { ipcRenderer } from 'electron'
import type {
  AzureDevOpsApi,
  AzureDevOpsCredentialSaveArgs,
  GiteaApi,
  GiteaCredentialSaveArgs
} from './hosted-review-api'

export const azureDevOpsApi = {
  saveCredential: (args: AzureDevOpsCredentialSaveArgs) =>
    ipcRenderer.invoke('azureDevOps:saveCredential', args),
  clearCredential: (): Promise<void> => ipcRenderer.invoke('azureDevOps:clearCredential'),
  credentialStatus: () => ipcRenderer.invoke('azureDevOps:credentialStatus')
} satisfies AzureDevOpsApi

export const giteaApi = {
  saveCredential: (args: GiteaCredentialSaveArgs) =>
    ipcRenderer.invoke('gitea:saveCredential', args),
  clearCredential: (): Promise<void> => ipcRenderer.invoke('gitea:clearCredential'),
  credentialStatus: () => ipcRenderer.invoke('gitea:credentialStatus')
} satisfies GiteaApi
