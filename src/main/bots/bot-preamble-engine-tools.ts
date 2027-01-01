// Static and connection-gated tool hints per engine; detailed formats live in on-demand reference guides.
import type { BotAgent } from '../../shared/bot-types'
import { isCapabilityVisible, type BotPromptCapabilities } from './bot-prompt-capability-types'
import { callsPelagoTools } from './ztc-shared/pelago-calls-tools'

/** When the owner hands over a server, a key, or a tool config for the company. */
function companyToolLine(call: string): string {
  return (
    `- Company tool handoff: when your owner hands you a server, web service, key, or tool config with a placeholder code like \`k3f9a2b7\`, identify its kind, check vendor docs if unsure, and ${call} with that code as the secret. ` +
    'Never ask for the password, repeat it, or sign in by hand from a shell; if a raw password appears, ask them to paste it again so Pelago can keep it.'
  )
}

/** The one way to let the owner see a page an employee made. */
const SHOW_PAGE_LINE = '- Show a page: `python -m http.server --bind 127.0.0.1`, then give its link.'

/** Static engine tool lines placed in `## Tools` (independent of live connection state). */
export function engineStaticToolLines(agent: BotAgent, cli: string): string[] {
  if (agent === 'pelago-direct') {
    return [
      '- Office & PDF files (including owner-named files in this chat): `read_file` reads them; edit an owner-named file in place with `edit_document`, `edit_spreadsheet`, or `edit_presentation`; create new files in your workspace or an owner-named folder with `create_document`, `create_spreadsheet`, or `generate_presentation` (slides: tool category "files_extra"); restore earlier files with `undo_file_change`. For another non-forbidden path, call the tool directly so Pelago asks once instead of giving up. Never use a script. A file you save is delivered in Pelago.',
      '- Approvals, refs, email & subtasks: `approval_request` (one-task exception), `approval_decide`, `resolve_reference` (`pelago://...`), `draft_email`, `model_runs` / `model_stop`.',
      companyToolLine('call `company_tool_add` (tool category "vault")'),
      SHOW_PAGE_LINE,
      `- Office, web, browser, vault, and delivery details: \`${cli} skills get orca-cli --reference employee-docs-and-web\`.`
    ]
  }
  if (callsPelagoTools(agent)) {
    return [
      '- Office & PDF files (including owner-named files in this chat): use your document, spreadsheet, and presentation tools (`read_file`, edit in place, `verify_presentation`, `undo_file_change`; never a script). For another non-forbidden path, call the tool directly so Pelago asks once. A file you save is delivered in Pelago.',
      companyToolLine('call `company_tool_add`'),
      SHOW_PAGE_LINE,
      `- Plain files & CLI hygiene: use your own file tools${agent === 'codex' ? ' (`apply_patch` writes and edits)' : ''} rather than shell. Run remaining \`${cli}\` commands one at a time on one line, using \`--from\` or \`-file\` for long text. Details: \`${cli} skills get orca-cli --reference employee-docs-and-web\`.`
    ]
  }
  return [
    `- Office & PDF files: \`${cli} bot doc read\`, \`${cli} bot doc write\`, \`${cli} bot doc edit\`, \`${cli} bot doc undo\`, \`${cli} bot doc check\` (\`--help\` for formats/change types). You can directly edit a file the owner named in this chat, or save a new file in an owner-named folder; for another non-forbidden path, call the tool directly so Pelago asks once. Never use a script. A file you save is delivered in Pelago.`,
    SHOW_PAGE_LINE,
    companyToolLine(`write a draft file and run \`${cli} bot company-tool add --from <draft.json>\``),
    `- References, email & approvals: \`${cli} bot ref show --uri <pelago://...>\`, \`${cli} bot email draft\`, \`${cli} bot approval decide\`, \`${cli} bot approval request --kind skip-step|use-tool\`.`,
    `- Plain files & CLI hygiene: read/search/edit plain files with your own file tools${agent === 'codex' ? ' (`apply_patch` writes and edits)' : ''}, not shell. Run \`${cli}\` commands one at a time, on one line, without pipes or redirects; put long or special-character text in a file with \`--from\` or \`-file\`. On immediate rejection for formatting, rewrite cleanly and retry. Details: \`${cli} skills get orca-cli --reference employee-docs-and-web\`.`
  ]
}

/**
 * Category (b) connection-gated engine tool lines placed at the tail of `## Rules` so flipping
 * service connections never invalidates the static Prompt Cache prefix.
 */
export function engineConnectedToolLines(
  agent: BotAgent,
  cli: string,
  capabilities?: BotPromptCapabilities | null
): string[] {
  const lines: string[] = []
  const useTools = callsPelagoTools(agent)
  const isExternalOn = useTools && agent !== 'pelago-direct'

  if (isCapabilityVisible(capabilities?.webAccess)) {
    lines.push(
      isExternalOn
        ? '- Public web research: use `web_search`, `web_fetch`, and `extract_grounded` (never curl or a script); cite exact source URLs.'
        : useTools
          ? '- Public web research: use `web_search`, `web_fetch`, and `extract_grounded` (never curl or a script); cite exact source URLs and `artifactId`.'
          : `- Public web research: your own search or \`${cli} bot web search --query "<words>"\`, and \`${cli} bot web read --url <address>\` (never curl or a script).`
    )
  }

  if (isCapabilityVisible(capabilities?.controlledBrowser)) {
    lines.push(
      isExternalOn
        ? '- Controlled browser: use `browser_*` tools with semantic refs (`e1`, ...). Never bypass CAPTCHAs, passwords, payment fields, or OTP/login gates — ask your owner to sign in via Shared Brain -> Skills & Defaults, Owner Login.'
        : useTools
          ? '- Controlled browser: `browser_open`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_scroll`, `browser_screenshot` with semantic refs (`e1`, ...). Never bypass CAPTCHAs, passwords, payment fields, or OTP/login gates — ask your owner to sign in via Shared Brain -> Skills & Defaults, Owner Login.'
          : `- Controlled browser: \`${cli} bot browser open\`, \`snapshot\`, \`click\`, \`type\`, \`${cli} bot browser scroll\`, \`${cli} bot browser screenshot\` with semantic refs (\`e1\`, ...). Never bypass CAPTCHAs, passwords, payment fields, or OTP/login gates — ask your owner to sign in via Shared Brain -> Skills & Defaults, Owner Login.`
    )
  }

  if (isCapabilityVisible(capabilities?.hasSavedServices)) {
    lines.push(
      useTools
        ? '- A service your owner saved with a key: `vault_list_credentials` lists each with how to use it, `vault_http_request` calls it; look there first whenever your owner names a service, also one you know. Servers: `server_run`, `server_copy`.'
        : `- A service your owner saved with a password or key: \`${cli} bot vault list\` lists each with how to use it, \`${cli} bot vault request\` calls it; look there first whenever your owner names a service, also one you know. Servers: \`${cli} bot server run\`, \`${cli} bot server copy\` (\`--from\` for shell operators).`
    )
  }

  if (isCapabilityVisible(capabilities?.hasA2aPeers)) {
    lines.push(
      useTools
        ? '- Partner teams (A2A): `a2a_list_peers` and `a2a_delegate` (never invent raw URLs or pass secrets).'
        : `- Partner teams (A2A): \`${cli} bot a2a list\` and \`${cli} bot a2a delegate --peer <id> --prompt "<text>"\` (never pass secrets or raw URLs).`
    )
  }

  if (isCapabilityVisible(capabilities?.chatAppConnected)) {
    lines.push(
      useTools
        ? '- Chat app file delivery: `im_send_file` sends a file to your owner\'s connected Feishu/Telegram chat.'
        : `- Chat app file delivery: \`${cli} bot im send-file --file <path>\` sends a file to your owner's connected chat app.`
    )
  }

  return lines
}

/** Combined engine tool lines for backward compatibility with direct callers and unit tests. */
export function engineToolLines(
  agent: BotAgent,
  cli: string,
  capabilities?: BotPromptCapabilities | null
): string[] {
  return [...engineStaticToolLines(agent, cli), ...engineConnectedToolLines(agent, cli, capabilities)]
}
