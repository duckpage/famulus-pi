# Usage

## A prompt

Every `ctx.ai.analyze(prompt, { cwd })` of a task, and every session the core opens, becomes one pi session:

1. a pi session runtime in `cwd` (the project of the request), with the core's system prompt in place of pi's
   default (pi still reads the `AGENTS.md` and the skills it finds there);
2. the prompt, with its images if any;
3. the session runs until pi is idle (tool calls included, retries included);
4. the answer is the text of the last assistant message; a model error is an error, not an empty answer;
5. the session is disposed.

Sessions do not share their history: two prompts to the same project are two sessions.

## The model

`ai.model_name` (`<provider>/<model>`, e.g. `malleus/qwen3-32b`) picks the model in pi's catalog; empty, the first
model pi can use. `ai.api_key` (or `OPENAI_API_KEY`) is the key of the OpenAI-compatible provider.
`ai.thinking_level` (default `medium`) is passed to pi.

## The profile

pi reads `models.json`, `auth.json` and its settings from `ai.agent_dir`, else `PI_CODING_AGENT_DIR`, else
`~/.pi/agent`. The core writes `models.json` from `ai.openai_*` when the container starts.

## Events

While a session runs, the harness reports to the core: text as it streams (`text`), each tool call (`tool_start`,
`tool_end`), the end (`end`) or the model's error (`error`).
