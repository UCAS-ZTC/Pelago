# Employees on Codex: no connection, no tools, and a chat that could not change its model

| Field                | Value |
| :------------------- | :---- |
| **Date**             | `2026-12-29` |
| **Severity**         | `P1` |
| **Subsystem**        | Codex app-server sessions / Model Routing Center gateway (`openai-responses`) |
| **Fix Commit(s)**    | `cc00eeeed` (connection), `f095dcf43` (history, model name, tools) |
| **Regression Fence** | `codex-managed-provider.test.ts`, `codex-thread-provider-move.test.ts`, `model-fabric-responses-tools.test.ts` |

## 1. Symptom

With codex-cli 0.180 an employee on a model of the Model Routing Center:

1. asked `api.openai.com` and answered "Codex isn't signed in" (HTTP 401);
2. after the first repair, still did so in chats that already existed;
3. in a new chat answered, but used no tool at all and ended its turn after a greeting.

## 2. Root Cause

1. Codex 0.180 no longer reads `OPENAI_BASE_URL`.
2. Codex keeps a saved thread on the model provider it started with. It refuses another one on `thread/resume` ("Cannot change this thread's model provider"), and refuses a thread whose provider is gone (`modelProviderNotConfigured`). So a chat could not move between Codex's own login and the owner's models in either direction.
3. Two faults on the way of the tools:
   - The chat did not name its model. Codex took its own newest one, and for that it sends the tools as an `additional_tools` input item, which the gateway did not read.
   - Codex hands MCP servers over in groups (`namespace`) and takes a call back only when it names the group. The gateway flattened the groups and answered with the bare name: "unsupported call: list_orders". No tool an owner had added could ever be called.

4. Two later finds of the same kind, seen only in the real app:
   - The name of the chat's model was set at launch and dropped again when the chat was opened (`codex-structured-session-acquire.ts`), so Codex went on as its own newest model. A thread that is open already also keeps its old name whatever a resume asks for; each turn has to name the model.
   - The task for a sub-agent comes as an `agent_message` input item. The gateway left it out, and the sub-agent answered with a greeting while the main agent waited.

The unit tests used requests written by hand, with neither groups nor the new items, and tested the launch and the opened thread apart from each other.

## 3. Real Code Fix

- The gateway is given to Codex as a provider of its own, `pelago` (`codex-managed-provider.ts`).
- When a thread is on another provider, the chat goes on in a fork (`codex-thread-provider-move.ts`). Turns keep their ids; the chat's history records the fork.
- The launch names the chat's own model.
- `model-fabric-responses-tools.ts` reads both forms of the tool list, gives each tool one name for the upstream model, and puts name and group back into the call.

**Invariant**: a chat keeps its history when its model changes, and every tool Codex offers can be called back.

## 4. Permanent Regression Fence

- `codex-thread-provider-move.test.ts` answers as the real 0.180 does, with its exact words.
- `model-fabric-responses-tools.test.ts` uses the tool list the real 0.180 sends for a chat with one added server, and the messages between its agents.
- `codex-managed-model-turn.test.ts` goes the whole way from the launch to the turn.

## 5. Verification

Measured with the real `codex app-server` against a local server: resume, fork in both directions, resume of the fork, calls with and without a group.

`node_modules/.bin/vitest run --config config/vitest.config.ts src/main/codex/structured src/main/model-fabric`
