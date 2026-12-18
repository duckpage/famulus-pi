# @duckpage/famulus-pi

The agent harness of a [Famulus](https://github.com/duckpage/famulus) agent: every prompt runs as a session of the
[pi](https://pi.dev) coding agent, in the working directory Famulus gives it, against the model in the `ai`
section (Malleus or any OpenAI-compatible server).

## Install

`famulus init` adds it to a new project. In an existing one:

```sh
npx famulus add @duckpage/famulus-pi
```

It reads the model from `ai` (`openai_base_url`, `openai_model_id`, `api_key`, ...) and registers it in pi in
memory, with no `models.json`; the optional `pi:` section sets the timeouts. pi's state stays in the agent's data
directory, never in `~/.pi`.

## Documentation

| | |
|---|---|
| [Usage](docs/usage.md) | what the harness does with a prompt, the model, the profile, the events |
| [Development](docs/development.md) | build, tests, an end-to-end run, the source files, the release |

## License

Apache-2.0 ([LICENSE](LICENSE)).
