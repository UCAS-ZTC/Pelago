// Codex tells every model that it is GPT, or lets it guess. On a model of the owner the answer to "which model are
// you?" would be wrong, also in a chat that began on another one. So each request names the model it goes to.

const CLAIM_RE = /^You are Codex, (?:an?|the) (?:coding )?agent based on [^.\n]{1,40}\./

export function withOwnersModelNamed(
  body: Record<string, unknown>,
  modelId: string
): Record<string, unknown> {
  const said = typeof body.instructions === 'string' ? body.instructions : ''
  const model = JSON.stringify(modelId)
  const instructions = said.replace(CLAIM_RE, `You are Codex, an agent that runs here on the model ${model}.`)
  // The same words each time, so that a provider can keep the start of the request in its cache.
  const note = `The model that answers in this chat is ${model}, chosen by the owner. Asked which model you are, name that one, whatever your training or an earlier answer in this chat says.`
  return { ...body, instructions: instructions.trim() ? `${instructions}\n\n${note}` : note }
}
