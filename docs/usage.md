# Usage

## A prompt

Every run of the core (a module's request, or a task's `ctx.ai.analyze(prompt, { cwd })`) becomes one pi session:

1. a pi session runtime in `cwd` (the run's workspace), with the core's system prompt in place of pi's default, pi's
   tools and the core's tools for the session (`tools`). pi reads the `AGENTS.md` and the skills it finds in `cwd`,
   and the core's skills in place: the modules' skills and the owner's `SKILLS_DIR` (`ctx.skillsDirs`);
2. the prompt, with its images if any;
3. the session runs until pi is idle (tool calls included, retries included);
4. the answer is the text of the last assistant message; a model error is an error, not an empty answer;
5. the session is disposed.

Sessions do not share their history: two prompts to the same project are two sessions, unless the second resumes
the first.

## Resuming a session

pi keeps each session's transcript in its working directory, under `.famulus/sessions/`. `resumeRef` is that file;
`openSession({ cwd, resume })` reopens it and the conversation carries on, also after a restart. An unknown file
starts a new session (with a warning).

## Core tools

The tools the core passes for a session (name, description, JSON schema of the arguments) become pi tools next to
pi's own (`read`, `bash`, `edit`, `write`); their text goes back to the model as the tool result.

## The model

The model of the `ai` section is registered in pi's catalog in memory, with no `models.json`: the OpenAI-compatible
server `openai_base_url`, the model `openai_model_id` under the provider `openai_provider_id` (default `llama`), the
key `api_key` (or `OPENAI_API_KEY`). The context window and image support come from `openai_context_window` and
`openai_supports_images`, else from the server's `/models` (llama.cpp and Malleus report them), else 128K and text
only. `openai_reasoning`, `openai_thinking_format`, `openai_thinking_level_map` and `openai_max_tokens` are passed
as they are.

`ai.model_name` (`<provider>/<model>`) picks another model of pi's catalog; empty, the model above.
`ai.thinking_level` (default `medium`) is passed to pi.

## Settings

The optional `pi:` section:

| key | default | |
|---|---|---|
| `bash_timeout_s` | 900 | timeout of the agent's shell commands when the model sets none: pi's has none, a hung command would block the session |
| `http_idle_timeout_ms` | 1800000 | max wait without bytes from the model (0 = never) |
| `provider_timeout_ms` | 3600000 | timeout of one request to the model |

The section is described with JSON Schema (`configSection`): the CLI and the app edit it through the core's API
(`PUT /api/v1/config/pi`), validated.

pi's defaults (a few minutes) are too short for slow local models. Install telemetry is off.

## The profile

pi's own state (`auth.json`, global skills and extensions) lives in the agent's data, `DATA_DIR/harness/pi`; the
harness never reads or writes `~/.pi` nor `PI_CODING_AGENT_DIR`.

## Events

While a session runs, the harness reports to the core: text as it streams (`text`), each whole assistant message
(`message`), each tool call (`tool_start`, `tool_end`), the end (`end`) or the model's error (`error`).
