@echo off
setlocal
set "SCRIPT_DIR=%~dp0"
set "LAUNCHER=%SCRIPT_DIR%orca.exe"

if not exist "%LAUNCHER%" (
  echo Unable to locate the native Orca CLI launcher at "%LAUNCHER%" 1>&2
  exit /b 1
)

REM Why: cmd.exe reparses %%* and can execute/truncate embedded newlines or metacharacters.
REM Scan all arguments (global flags like --json or --environment can precede the subcommand)
REM without tilde-unquoting, and require calling the native orca.exe launcher directly for
REM orchestration messaging and bot delegation/reporting commands. Note: SHIFT does not modify %%*.
set "SAW_ORCH="
set "SAW_BOT="
:scan_args
if [%1]==[] goto :scan_done
if defined SAW_ORCH if /I [%1]==[send] goto :unsafe_body
if defined SAW_ORCH if /I [%1]==["send"] goto :unsafe_body
if defined SAW_ORCH if /I [%1]==[reply] goto :unsafe_body
if defined SAW_ORCH if /I [%1]==["reply"] goto :unsafe_body
if defined SAW_ORCH if /I [%1]==[ask] goto :unsafe_body
if defined SAW_ORCH if /I [%1]==["ask"] goto :unsafe_body
if defined SAW_BOT if /I [%1]==[report] goto :unsafe_body
if defined SAW_BOT if /I [%1]==["report"] goto :unsafe_body
if defined SAW_BOT if /I [%1]==[escalate] goto :unsafe_body
if defined SAW_BOT if /I [%1]==["escalate"] goto :unsafe_body
if defined SAW_BOT if /I [%1]==[dispatch] goto :unsafe_body
if defined SAW_BOT if /I [%1]==["dispatch"] goto :unsafe_body
if defined SAW_BOT if /I [%1]==[delegation] goto :unsafe_body
if defined SAW_BOT if /I [%1]==["delegation"] goto :unsafe_body
if /I [%1]==[orchestration] set "SAW_ORCH=1"
if /I [%1]==["orchestration"] set "SAW_ORCH=1"
if /I [%1]==[bot] set "SAW_BOT=1"
if /I [%1]==["bot"] set "SAW_BOT=1"
shift
goto :scan_args
:scan_done

"%LAUNCHER%" %*
exit /b %ERRORLEVEL%

:unsafe_body
echo orca.cmd cannot safely forward orchestration message bodies. Use "%LAUNCHER%" instead (also required for bot report/delegation commands). 1>&2
exit /b 2
