// Shared pure-data description fragments and keyword lists reused across multiple tool cards.

export const OFFICE_CREATE_PATH_DESCRIPTION =
  'path, relative to the workspace or absolute inside an authorized Shared Deliverable Workspace, an owner-named file, or a new file inside an owner-named folder. Folders are created as needed; an existing file is replaced (other non-forbidden paths ask the owner once).'

export const OFFICE_EDIT_EXISTING_PATH_SUFFIX =
  '(workspace-relative, authorized folder, or any file the owner named in this chat\u2014editable in place with automatic backup).'

export const SPREADSHEET_EXAMPLE =
  '{"name":"Sales","title":"Dec Daily Sales","rows":[["Date","Revenue"],["2026-12-01",1200],["2026-12-02",1500],["Total","=SUM(B3:B4)"]],"filter":true,"total_rows":1,"number_formats":[{"column":"A","format":"yyyy-mm-dd"},{"column":"B","format":"#,##0.00"}],"charts":[{"type":"line","title":"Trend","categories":"A3:A4","series":[{"name":"Revenue","values":"B3:B4"}]}]}'

export const EDIT_SPREADSHEET_EXAMPLE =
  '[{"insert_column":"D","header":"Note","values":["By bag"]},{"append_rows":[["2026-12-30",1200,10,"New"]]},{"cell":"B5","value":1350}]'

export const SPREADSHEET_KEYWORDS = [
  'excel',
  'xlsx',
  'xls',
  'openpyxl',
  'spreadsheet',
  'workbook',
  '\u8868\u683c',
  '\u7535\u5b50\u8868',
  '\u96fb\u5b50\u8868',
  '\u8a66\u7b97\u8868'
] as const

export const SERVER_NAME_FIELD_DESCRIPTION =
  'Name, alias or id of the server from vault_list_credentials.'

export const SUBORDINATE_BOT_FIELD_DESCRIPTION = 'Subordinate employee name or bot ID.'

export const AUTOMATION_LIMIT_REASON_DESCRIPTION =
  'Optional reason when requesting limit changes.'

export const PRESENTATION_KEYWORDS = [
  'powerpoint',
  'pptx',
  'ppt',
  'slides',
  '\u5e7b\u706f\u7247',
  '\u6f14\u793a\u6587\u7a3f',
  '\u7c21\u5831',
  '\u6295\u5f71\u7247'
] as const
