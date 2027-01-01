// Commands for what Pelago's own engine has as built-in tools. They work in an employee's chat only.
import { PRESENTATION_SPEC_GUIDE } from '../../shared/pelago-presentations/pelago-presentation-spec-guide'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

const spec = (
  path: string,
  summary: string,
  usage: string,
  flags: string,
  switches: string[] = [],
  notes: string[] = []
): CommandSpec => ({
  path: ['bot', ...path.split(' ')],
  summary,
  usage: `pelago bot ${path} ${usage}[--json]`,
  allowedFlags: [...GLOBAL_FLAGS, ...flags.split(' ').filter(Boolean), ...switches],
  ...(switches.length > 0 ? { booleanFlags: switches } : {}),
  ...(notes.length > 0 ? { notes } : {})
})

export const PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS: CommandSpec[] = [
  spec(
    'approval decide',
    'Answer an approval request of an employee below you that Pelago sent you',
    '--id <P-xxx> --decision approve|reject|pass-up [--keep <1,3>] [--whole-task] [--note <why>] ',
    'id decision keep note',
    ['whole-task']
  ),
  spec(
    'approval request',
    'Ask your manager (or the owner) to skip a blocking step or use a blocked tool for this task only',
    '--kind skip-step|use-tool --what <step-or-tool> --why <reason> ',
    'kind what why'
  ),
  spec(
    'im send-file',
    'Send a file to the owner in the connected chat app',
    '--file <path> [--caption <str>] [--channel feishu|telegram] ',
    'file caption channel'
  ),
  spec(
    'vault list',
    'List the services and servers your owner saved with a password or key and how to use each; keys are never shown',
    '',
    ''
  ),
  spec(
    'overview',
    'Show a single concise status overview of the company or your team (for Chief of Staff and managers with subordinates)',
    '',
    ''
  ),
  spec(
    'checkup',
    'Read or refresh the local company pre-work check-up report (Chief of Staff only, read-only, zero model quota)',
    '[--refresh] ',
    '',
    ['refresh']
  ),
  spec(
    'runs',
    'Show the unified read-only history of automatic runs (scheduled tasks, event triggers, workflows, and delegated tasks) visible to your role',
    '[--kind <scheduled,event,workflow,delegation>] [--bot <botId>] [--outcome <done,nothing_to_do,needs_owner,failed,running,unspecified,trial>] [--range <all|today|24h|7d|30d>] [--query <text>] [--limit <1..100>] [--cursor <token>] ',
    'kind bot outcome range query limit cursor'
  ),
  spec(
    'emergency-stop',
    'Check, stop, or resume all automatic runs (Chief of Staff may stop; resume requires the owner asking directly in chat; other employees must ask the Chief of Staff)',
    '--action status|stop|resume [--keep-running] [--held sequential|discard] [--reason <text>] ',
    'action held reason',
    ['keep-running']
  ),
  spec(
    'vault request',
    'Call a web service with a saved password or key; Pelago adds it and never shows it',
    '--credential <alias> --url <url> [--method GET|HEAD|POST|PUT|PATCH|DELETE] [--body <text>] [--headers-json <json>] [--save-to <path>] | --from <request.json> ',
    'credential url method body headers-json save-to from',
    [],
    [
      'request.json: {"credential_ref":"crm","url":"https://...","method":"POST","headers":{...},"body":"..."}. Use it for an address or text with & | < > ^ ! $ % or quotes in it.'
    ]
  ),
  spec(
    'company-tool add',
    'Save a server, web service or tool server your owner gave you, so that the company can use it; the owner is asked once, then it is saved and tried',
    '--from <draft.json> ',
    'from',
    [],
    [
      'draft.json is one of the following. "k3f9a2b7" is the code that stands in the owner\'s text in place of a password or key; pass it, never the password.',
      'A server over SSH: {"kind":"computer","name":"Build server","forWhom":{"who":"everyone"},"host":"203.0.113.7","port":22,"user":"root","signIn":"password","use":"free","secretRef":"k3f9a2b7","howToUse":"For builds and long jobs."}. signIn is password or key; use is free (nobody is asked) or ask (changes ask the owner).',
      'A web address with a key: {"kind":"web_service","name":"Example search","forWhom":{"who":"departments","departmentIds":["Research"]},"method":"POST","address":"https://api.example.com/search","keyGoes":{"as":"header","name":"x-api-key"},"secretRef":"k3f9a2b7","withoutAsking":true,"howToUse":"Body: {\\"query\\":\\"...\\"}"}. keyGoes is also {"as":"bearer"}, {"as":"query","name":"api_key"} or {"as":"basic","account":"..."}.',
      'A tool server (MCP): {"kind":"tool_server","name":"Example tools","forWhom":{"who":"everyone"},"run":{"by":"command","command":"npx","args":["-y","@example/mcp"],"env":{"API_KEY":"k3f9a2b7"}}}; or "run":{"by":"url","url":"https://mcp.example.com/mcp","headers":{"Authorization":"Bearer k3f9a2b7"}}.',
      'To change a tool, add its "id". Departments and employees may be given by name.'
    ]
  ),
  spec(
    'server run',
    'Run a command on a server your owner saved; Pelago signs in itself',
    '--server <name> --command <text> [--folder <path on the server>] [--timeout <seconds, 120, at most 600>] | --from <request.json> ',
    'server command folder timeout from',
    [],
    [
      'request.json: {"server":"build box","command":"df -h | tail -5","folder":"/srv","timeout_seconds":300,"input":"..."}. Use it for a command with & | < > ^ ! $ % or quotes in it, and for text the command reads as its input.',
      'Longer than 600 seconds: start it in the background (nohup ... > job.log 2>&1 &) and look at the log later.'
    ]
  ),
  spec(
    'server copy',
    'Copy one file (at most 100 MB) to or from a server your owner saved',
    '--server <name> (--upload <your file> --to <path on the server> | --download <path on the server> --to <your new file>) | --from <request.json> ',
    'server upload download to from',
    [],
    [
      'request.json: {"server":"build box","direction":"to_server","from":"report.csv","to":"/srv/in/"}. Use it when your shell changes a path on the server.'
    ]
  ),
  spec(
    'doc read',
    'Read a local PDF, Word, Excel, PowerPoint, image (PNG/JPG/GIF/WebP size & orientation) or text file (works on your workspace, owner-named places, or any non-forbidden path after asking the owner once; shows Word page/word counts and Excel addresses, formulas and values—check them directly without a script; pass --exact-pages for a .docx to count real pages with local Word; supports page/slide ranges, sheets, lines, and outline)',
    '--file <path> [--start-page <n>] [--end-page <n>] [--sheet-name <name>] [--start-line <n>] [--end-line <n>] [--outline-only] [--exact-pages] ',
    'file start-page end-page sheet-name start-line end-line',
    ['outline-only', 'exact-pages']
  ),
  spec(
    'doc write',
    'Write a real Word, Excel or PowerPoint file in your workspace, an authorized shared folder, or as a new file inside a folder the owner named in this chat (other non-forbidden paths ask once); the ending of --file decides which',
    '--file <x.docx|x.xlsx|x.pptx> --from <text.md|sheets.json|slides.json> [--title <str>] ',
    'file from title',
    [],
    [
      'Word: --from is Markdown (headings, lists, tables, links, quotes, local PNG/JPG images ![caption](path) or ![caption](path){width=8cm} (at most half a page high by themselves; a phone photo is turned upright and made smaller for you), <!-- pagebreak -->). Optional top --- block for layout: font_size (pt, 8-36), line_spacing (1-3), space_after (pt, 0-72), first_line_indent (chars, 0-8), align (left|center|right|justify), heading_align (left|center), margins (cm, 0.5-6), page (A4|Letter portrait|landscape), header, footer, page_numbers (true|false). Example: ---\\nfont_size: 12\\nline_spacing: 1.5\\nspace_after: 6\\npage_numbers: true\\n---\\n# Title. To change only layout, add or edit the top settings on the same Markdown and rewrite—the wording stays unchanged. Returns layout, page estimate, page fill ratio, and word counts.',
      'Excel: --from is a JSON list of sheets (options: name, title, rows, header, filter, total_rows, number_formats, column_widths, wrap_columns, charts). Amounts are numbers without quotes; date strings in a date-formatted column (yyyy-mm-dd, yyyy\u5e74m\u6708d\u65e5, m/d) become real Excel dates; "=" starts a formula (common Excel functions work); formulas and chart ranges use final Excel row numbers (1 title line -> header row 2, first data row 3). Example: [{"name":"Sales","title":"Dec Daily Sales","rows":[["Date","Revenue"],["2026-12-01",1200],["2026-12-02",1500],["Total","=SUM(B3:B4)"]],"filter":true,"total_rows":1,"number_formats":[{"column":"A","format":"yyyy-mm-dd"},{"column":"B","format":"#,##0.00"}],"charts":[{"type":"line","title":"Trend","categories":"A3:A4","series":[{"name":"Revenue","values":"B3:B4"}]}]}]. Returns row layout, filter/chart summary, calculated values, and ref warnings (check files with bot doc read, no script needed).',
      `PowerPoint: --from is JSON: ${PRESENTATION_SPEC_GUIDE}`
    ]
  ),
  spec(
    'doc edit',
    'Edit an existing Word (.docx), Excel (.xlsx) or PowerPoint (.pptx) file in place (including any file the owner named in this chat, with automatic backup; other non-forbidden paths ask once), or save to a new path with --save-as; the ending of --file decides which',
    '--file <x.docx|x.xlsx|x.pptx> --changes <changes.json> [--save-as <out.docx|out.xlsx|out.pptx>] ',
    'file changes save-as',
    [],
    [
      'Word (.docx): --changes is a JSON array applied in order (all validated before writing once; untouched parts stay byte-identical): {"replace":"old","with":"new","all":true?} (cross-run, preserves style, **bold** allowed), {"delete":"unique text"} (paragraph or table row), {"insert_after":"unique text"|"start"|"end","markdown":"..."}, {"picture":1|"name/alt","width":"7cm"|"height":"5cm"|"replace_with":"img.jpg"|"delete":true}, {"layout":{font_size,line_spacing,space_after,first_line_indent,align,heading_align,margins,page,header,footer,page_numbers}}. Check picture numbers and sizes with bot doc read first.',
      'Excel (.xlsx): --changes is a JSON array applied in order: {"sheet":"Days" (only when there are several),"cell":"B5","value":12|"text"|"=B3*2"|null}, {"range":"A5","values":[[...],[...]]}, {"append_rows":[["2026-12-30",5]]} (goes in before a total row), {"insert_rows":4,"values":[[...]]}, {"delete_rows":[5,6]}, {"insert_column":"F","header":"Note","values":["..."],"width":20}, {"delete_column":"D"}, {"rename_sheet":"Old","to":"New"}, {"add_sheet":{as in doc write}}, {"number_format":{"column":"B","format":"#,##0.00"}}, {"column_width":{"column":"D","width":20}}, {"title":"..."}. Formulas, totals, filters, charts and named areas move along and are calculated again. A deletion that would break a formula is refused.',
      'PowerPoint (.pptx): --changes JSON array applied atomically (untouched parts stay byte-identical): {"slide":3?,"replace":"old","with":"new","all":true?}, {"add_slide":{"after":5|"end","title":"...","bullets":[...]?,"notes":"..."?,"layout":"..."?}}, {"delete_slide":5}, {"move_slide":5,"to":2}, {"duplicate_slide":2}, {"slide":3,"add_picture":"img.jpg","place":"right"|"left"|"bottom"|"full"|"center"?,"alt":"..."?}, {"slide":3,"picture":1|"name","replace_with":"img.jpg","fit":"crop"|"contain"?|"delete":true}, {"slide":3,"set_title":"..."}, {"slide":3,"bullets":[...]}, {"slide":3,"notes":"..."}, {"slide":3,"table":1,"cell":"B2","value":"..."}, {"slide":4,"chart":1,"set":{"Series":{"Dec":1400}}|"categories":[...],"series":[...]}. Check slides, pictures, tables and charts with bot doc read first.'
    ]
  ),
  spec(
    'doc check',
    'Check a PowerPoint file: is it whole, what stands on each slide, and verify numbers against sources',
    '--file <x.pptx> [--artifacts <id1,id2>] [--sources <file1,file2>] [--visual-qa] ',
    'file artifacts sources',
    ['visual-qa']
  ),
  spec(
    'doc undo',
    'Undo changes to a file and restore the real earlier bytes from Pelago snapshot storage (instead of manually re-editing text)',
    '--file <path> [--steps <n>] [--list] [--redo] [--even-if-changed] ',
    'file steps',
    ['list', 'redo', 'even-if-changed'],
    [
      'Without --steps, restores the file to before the latest owner-message batch of changes in this chat; run again it goes one step further back, and --redo brings back what was undone. Pass --steps N to revert the last N changes, or --list to view undoable changes without modifying disk.',
      'Refuses to overwrite a newer edit made by someone else or another chat; ask the owner first and only pass --even-if-changed after they explicitly agree (the newer version is backed up first).'
    ]
  ),
  spec(
    'email draft',
    'Put an email draft before the owner, who sends it themself',
    '--to <a@b.c,...> [--cc <...>] --subject <str> (--body <text> | --from <body.txt>) [--in-reply-to <msg-id>] [--source-email-id <id>] ',
    'to cc subject body from in-reply-to source-email-id'
  ),
  spec('a2a list', "List the owner's partner teams outside this company", '[--refresh <peer id>] ', 'refresh'),
  spec(
    'a2a delegate',
    'Hand a request to a partner team outside this company',
    '--peer <id> (--prompt <text> | --from <file>) [--skill <id>] [--context-json <json>] [--timeout <5..180>] ',
    'peer prompt from skill context-json timeout'
  ),
  spec(
    'web search',
    "Search the public web, held to the owner's web rules",
    '(--query <words> | --from <file>) [--domain <a.com,b.com>] [--max <1..8>] ',
    'query domain max from'
  ),
  spec(
    'web read',
    "Read a public web page or document, held to the owner's web rules",
    '(--url <url> | --from <file with the address>) [--max-chars <500..24000>] [--start-page <n>] [--end-page <n>] [--sheet-name <name>] [--render] [--no-save-evidence] ',
    'url from max-chars start-page end-page sheet-name',
    ['render', 'no-save-evidence']
  ),
  spec(
    'browser open',
    "Open a public webpage in Pelago's isolated controlled browser and return element refs (e1, e2, ...)",
    '(--url <url> | --from <file with the address>) [--wait-ms <150..4000>] ',
    'url from wait-ms'
  ),
  spec(
    'browser snapshot',
    "Read the current page's live text and element refs (e1, e2, ...) in Pelago's isolated controlled browser",
    '[--max-chars <1500..28000>] ',
    'max-chars'
  ),
  spec(
    'browser click',
    "Click a semantic element ref (e.g. e3) in Pelago's isolated controlled browser (asks the owner where required)",
    '--ref <e1> [--wait-ms <150..4000>] ',
    'ref wait-ms'
  ),
  spec(
    'browser type',
    "Fill or select a semantic element ref (e.g. e2) in Pelago's isolated controlled browser (asks the owner where required)",
    '--ref <e1> (--value <text> | --from <file>) [--submit] [--no-clear] [--wait-ms <150..4000>] ',
    'ref value from wait-ms',
    ['submit', 'no-clear']
  ),
  spec(
    'browser scroll',
    "Scroll the page or bring a semantic element ref into view in Pelago's isolated controlled browser",
    '[--direction down|up|top|bottom] [--pixels <n>] [--ref <e1>] [--wait-ms <150..4000>] ',
    'direction pixels ref wait-ms'
  ),
  spec(
    'browser screenshot',
    "Capture a screenshot of Pelago's isolated controlled browser (pass --out <path> to save the PNG in your folder)",
    '[--label <str>] [--out <path>] ',
    'label out'
  ),
  spec(
    'ref show',
    'Resolve a pelago://<kind>/<id> reference URI into a pointer card (or full scrubbed body with --full)',
    '--uri <pelago://kind/id> [--full] ',
    'uri',
    ['full']
  )
]
