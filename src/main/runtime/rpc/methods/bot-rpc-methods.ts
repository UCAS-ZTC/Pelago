import { BOT_GROUP_METHODS } from './bot-groups'
import { BOT_METHODS } from './bots'
import { BOT_TAKE_OVER_METHOD } from './bots-take-over'
import { BOT_RUN_SEND_AGAIN_METHOD } from './bots-run-send-again'
import { BOT_RECENT_FILES_METHOD } from './bots-recent-files'
import { BOT_EMPLOYEE_TOOL_METHOD } from './bots-employee-tool'
import { BOT_ACCESS_METHODS } from './bots-access'
import { BOT_SLACK_METHODS } from './bots-slack'
import { BOT_LINEAR_METHODS } from './bots-linear'
import { BOT_GITHUB_METHODS } from './bots-github'
import { BOT_CONNECT_METHODS } from './bots-connect'
import { BOT_LOOK_AROUND_METHODS } from './bots-look-around'
import { BOT_TIDY_UP_METHODS } from './bots-tidy-up'
import { BOT_WORK_METHODS } from './bots-work'
import { BOT_ITEMS_METHODS } from './bots-items'
import { BOT_CONNECTOR_OFFER_METHOD } from './bots-connector-offer'
import { GOOGLE_SETUP_METHODS } from './bots-google-setup'
import { GOOGLE_SETUP_SAVED_KEY_METHODS } from './bots-google-setup-saved-key'
import { BOT_REQUEST_OUTCOME_METHOD } from './bots-request-outcome'
import { WORKTREE_RELEASE_BOT_HOME_METHOD } from './bots-home-release'
import { BOT_CREATE_OFFER_METHOD } from './bots-create-offer'
import { BOT_REMOTE_OFFER_METHODS } from './bots-remote-offers'
import { BOT_OFFER_ANSWER_METHOD } from './bots-offer-answer'
import { BOT_TEMPLATE_METHODS } from './bots-templates'
import { BOT_IMPORT_METHODS } from './bots-import'
import { BOT_SHARE_METHODS } from './bots-share'
import { BOT_SHARE_RECEIVE_METHODS } from './bots-share-receive'
import { BOT_CONNECTORS_METHOD } from './bots-connectors'
import { BOT_TOOLS_METHODS } from './bots-tools'
import { BOT_TOOLS_HOST_MCP_METHODS } from './bots-tools-host-mcp'
import { BOT_TOOLS_OWNED_SIGN_IN_METHODS } from './bots-tools-owned-sign-in'
import { MCP_SERVER_METHODS } from './mcp-servers'
import { MCP_SERVER_SIGN_IN_METHODS } from './mcp-servers-sign-in'
import { MCP_SERVER_PASTE_METHODS } from './mcp-servers-paste'
import { BOT_COMPOSIO_METHODS } from './bots-composio'
import { BOT_COMPOSIO_EVENTS_METHODS } from './bots-composio-events'
import { WEBHOOK_METHODS } from './webhooks'
import { ZTC_BOTS_CARDS_METHODS } from './ztc-bots-cards'
import { ZTC_BOTS_SHARED_METHODS } from './ztc-bots-shared'
import { ZTC_EVENTS_METHODS } from './ztc-events'
import { PELAGO_ORG_METHODS } from './pelago-org-methods'
import { PELAGO_OWNER_WAITING_METHODS } from './pelago-owner-waiting-methods'
import { PELAGO_MATTER_METHODS } from './pelago-matter-methods'
import { PELAGO_DIGEST_METHODS } from './pelago-digest-methods'
import { PELAGO_DELEGATION_METHODS } from './pelago-delegation-methods'
import { PELAGO_MODEL_FABRIC_METHODS } from './pelago-model-fabric-methods'
import { PELAGO_MODEL_ROUTING_METHODS } from './pelago-model-routing-methods'
import { PELAGO_IM_BRIDGE_METHODS } from './pelago-im-bridge-methods'
import { PELAGO_TTS_METHODS } from './pelago-tts-methods'
import { PELAGO_ARTIFACTS_METHODS } from './pelago-artifacts-methods'
import { PELAGO_PRESENTATIONS_METHODS } from './pelago-presentations-methods'
import { PELAGO_PIPELINE_METHODS } from './pelago-pipeline-methods'
import { PELAGO_A2A_METHODS } from './pelago-a2a-methods'
import { PELAGO_COMPANY_TOOL_METHODS } from './pelago-company-tool-methods'
import { PELAGO_CREDENTIAL_VAULT_METHODS } from './pelago-credential-vault-methods'
import { PELAGO_STANDING_PERMISSION_METHODS } from './pelago-standing-permission-methods'
import { PELAGO_WEB_SEARCH_METHODS } from './pelago-web-search-methods'
import { PELAGO_CONTROLLED_BROWSER_METHODS } from './pelago-controlled-browser-methods'
import { PELAGO_DATA_MOVE_METHODS } from './pelago-data-move-methods'
import { PELAGO_STORAGE_METHODS } from './pelago-storage-methods'
import { PELAGO_SUPPORT_METHODS } from './pelago-support-methods'
import { PELAGO_WINDOWS_METHODS } from './pelago-windows-methods'
import { PELAGO_REFERENCES_METHODS } from './pelago-references-methods'
import { PELAGO_RESTART_CHECK_METHODS } from './pelago-restart-check-methods'

export const BOT_RPC_METHODS = [
  ...BOT_METHODS,
  BOT_TAKE_OVER_METHOD,
  BOT_RUN_SEND_AGAIN_METHOD,
  BOT_RECENT_FILES_METHOD,
  BOT_EMPLOYEE_TOOL_METHOD,
  ...BOT_GROUP_METHODS,
  ...BOT_ACCESS_METHODS,
  ...BOT_SLACK_METHODS,
  ...BOT_LINEAR_METHODS,
  ...BOT_GITHUB_METHODS,
  ...BOT_CONNECT_METHODS,
  ...BOT_LOOK_AROUND_METHODS,
  ...BOT_TIDY_UP_METHODS,
  ...BOT_WORK_METHODS,
  ...BOT_ITEMS_METHODS,
  BOT_CONNECTOR_OFFER_METHOD,
  ...GOOGLE_SETUP_METHODS,
  ...GOOGLE_SETUP_SAVED_KEY_METHODS,
  BOT_REQUEST_OUTCOME_METHOD,
  WORKTREE_RELEASE_BOT_HOME_METHOD,
  BOT_CREATE_OFFER_METHOD,
  ...BOT_REMOTE_OFFER_METHODS,
  BOT_OFFER_ANSWER_METHOD,
  ...BOT_TEMPLATE_METHODS,
  ...BOT_IMPORT_METHODS,
  ...BOT_SHARE_METHODS,
  ...BOT_SHARE_RECEIVE_METHODS,
  BOT_CONNECTORS_METHOD,
  ...BOT_TOOLS_METHODS,
  ...BOT_TOOLS_HOST_MCP_METHODS,
  ...BOT_TOOLS_OWNED_SIGN_IN_METHODS,
  ...MCP_SERVER_METHODS,
  ...MCP_SERVER_SIGN_IN_METHODS,
  ...MCP_SERVER_PASTE_METHODS,
  ...BOT_COMPOSIO_METHODS,
  ...BOT_COMPOSIO_EVENTS_METHODS,
  ...WEBHOOK_METHODS,
  ...ZTC_BOTS_CARDS_METHODS,
  ...ZTC_BOTS_SHARED_METHODS,
  ...ZTC_EVENTS_METHODS,
  ...PELAGO_ORG_METHODS,
  ...PELAGO_OWNER_WAITING_METHODS,
  ...PELAGO_MATTER_METHODS,
  ...PELAGO_DIGEST_METHODS,
  ...PELAGO_DELEGATION_METHODS,
  ...PELAGO_MODEL_ROUTING_METHODS,
  ...PELAGO_MODEL_FABRIC_METHODS,
  ...PELAGO_IM_BRIDGE_METHODS,
  ...PELAGO_TTS_METHODS,
  ...PELAGO_ARTIFACTS_METHODS,
  ...PELAGO_PRESENTATIONS_METHODS,
  ...PELAGO_PIPELINE_METHODS,
  ...PELAGO_A2A_METHODS,
  ...PELAGO_CREDENTIAL_VAULT_METHODS,
  ...PELAGO_STANDING_PERMISSION_METHODS,
  ...PELAGO_COMPANY_TOOL_METHODS,
  ...PELAGO_WEB_SEARCH_METHODS,
  ...PELAGO_CONTROLLED_BROWSER_METHODS,
  ...PELAGO_DATA_MOVE_METHODS,
  ...PELAGO_STORAGE_METHODS,
  ...PELAGO_SUPPORT_METHODS,
  ...PELAGO_WINDOWS_METHODS,
  ...PELAGO_REFERENCES_METHODS,
  ...PELAGO_RESTART_CHECK_METHODS
] as const
