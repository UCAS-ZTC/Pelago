// Commands that only let time pass. An employee whose request is open sometimes waits with them; the owner would then
// be asked about "wait 5 seconds", and the turn that has to end for the result to arrive stays open.
const WAIT_RE =
  /^(?:timeout(?:\.exe)?(?:\s+\/(?:t|nobreak))*\s+\d+(?:\s+\/nobreak)?|sleep\s+[\d.]+[smh]?|start-sleep(?:\s+-\w+)?\s+[\d.]+|ping\s+-n\s+\d+\s+(?:127\.0\.0\.1|localhost))$/i
const SAY_RE = /^(?:echo|write-host|write-output)\b[^<>`$()]*$/i
const TO_NOWHERE_RE = /\s*\d?>\s*(?:nul|\/dev\/null|\$null)\s*$/i

export function isWaitOnlyCommand(command: string): boolean {
  const steps = command
    .split(/&&|\|\||[;&\n]/)
    .map((step) => step.replace(TO_NOWHERE_RE, '').trim())
    .filter(Boolean)
  return (
    steps.some((step) => WAIT_RE.test(step)) &&
    steps.every((step) => WAIT_RE.test(step) || SAY_RE.test(step))
  )
}
