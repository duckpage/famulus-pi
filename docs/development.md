# Development

```sh
npm install && npm run build
npm test
```

`@duckpage/famulus` is a peer dependency: at runtime it is always the running core. For the build it is a development
dependency from npm. To build against a core you are changing, install it from a built checkout instead:

```sh
npm install --no-save ../famulus     # the core's checkout, built with npm run build
npm run build
```

There is no `package-lock.json`: a module is a library, and the project that uses it pins the versions.

To try it, load the build from a core build with `modules:` in the config (or a project's `famulus.modules`), and
check that it starts:

```yaml
modules:
  - /path/to/famulus-pi
```

| file | what it holds |
|---|---|
| `src/harness.ts` | `PiHarness` (the core's `AgentHarness`): loads pi's SDK, registers the model of `ai` in memory, one file-backed pi session per Famulus session with the core's tools, pi's events as the core's |
| `src/index.ts` | the module: offers the harness as its `harness` member |

## End to end

A run with no model server: a fake OpenAI-compatible server on loopback and a `FamulusAgent` with this package in
`modules:`, its model in `ai.openai_*`. It checks the answer, the system prompt and the working directory sent to
the model; a core tool called by the model; a session resumed from its file; the shell timeout of the `pi:` section.
No real pi profile is read or written. A change in how sessions run is then tried against Malleus.

## Release

A GitHub release publishes the package: [.github/workflows/release.yml](../.github/workflows/release.yml) runs
when a release is **published**, takes the version from the tag (`v0.2.0` → `0.2.0`), builds against
`@duckpage/famulus` from npm and publishes `@duckpage/famulus-pi` with provenance. A *pre-release* goes to the
npm tag `next`.

- To release: *Releases → Draft a new release*, a new tag `v0.2.0` on `main`, the title `v0.2.0`, *Publish release*.
- Versions follow the core's minor. A minor release (`0.4.0`) comes out for the core and every official module
  together, right after the core: `famulus init` writes the official modules at the core's minor version (core
  `0.4.3` → `^0.4.0`). Patches (`0.4.x`) are released when this module changes, without waiting for the core.
  Nothing has to change on `main` first.
- Release the core first when this version needs a newer one, and wait a few minutes for npm to serve it: the build
  installs the core from npm.
- One-time setup: the secret `NPM_TOKEN`, an npm token that can publish to the `@duckpage` scope (see the core's
  [release guide](https://github.com/duckpage/famulus/blob/main/docs/release.md)).
