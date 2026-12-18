# @duckpage/famulus-pi

The agent harness of a [Famulus](https://github.com/duckpage/famulus) agent: every prompt runs as a session of the
[pi](https://pi.dev) coding agent, in the working directory Famulus gives it, against the model in the `ai`
section (Malleus or any OpenAI-compatible server).

## Install

`famulus init` adds it to a new project. In an existing one:

```sh
npx famulus add @duckpage/famulus-pi
```

It has no config section: it reads `ai` (`model_name`, `api_key`, `thinking_level`) and pi's profile in
`PI_CODING_AGENT_DIR` (`models.json`, written by the core from `ai.openai_*`).

## Documentation

| | |
|---|---|
| [Usage](docs/usage.md) | what the harness does with a prompt, the model, the profile, the events |
| [Development](docs/development.md) | build, tests, an end-to-end run, the source files, the release |

## License

Apache-2.0 ([LICENSE](LICENSE)).
