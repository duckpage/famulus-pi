# Agent instructions

This repository is `@duckpage/famulus-pi`, the agent harness that runs Famulus' prompts as
[pi](https://pi.dev) sessions: a module of [Famulus](https://github.com/duckpage/famulus). The rules of the core's
[AGENTS.md](https://github.com/duckpage/famulus/blob/main/AGENTS.md) apply here too: English everywhere, issue →
branch → pull request (`Closes #NN`), never merge or push to `main`, signed-off commits (`git commit -s`) with no
agent attribution, short comments that say why, the same labels.

## Layout

```
src/             TypeScript sources
test/            tests, run against the built dist/ (npm test)
docs/            the documentation, one page per topic
.github/         the release workflow (to add: see docs/development.md)
```

`@duckpage/famulus` is a peer dependency: at runtime the module always gets the running core. The harness
implements the core's `AgentHarness` and nothing else; anything pi-specific stays in this package.

## Documentation

The README is the landing page: what the module does, the install, a table of `docs/`. Everything else goes in
`docs/`; a change that changes behaviour updates its page in the same pull request.

## Checks

`npm install && npm run build` (TypeScript strict) and `npm test`, then the end-to-end run in
[docs/development.md](docs/development.md). A change in how sessions run is also tried against a real model server.

## Local by design

The module opens no connection the user did not configure: pi talks only to the model server of the `ai` section. pi's
version is pinned here and bumped in a dedicated pull request.
