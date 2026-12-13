# iii-rivet-worker

An [iii](https://iii.dev) worker that exposes a **Rivet** actor as iii functions.

Same function names and payloads as [iii-jido-worker](https://github.com/WeiYiAcc/iii-jido-worker)
— only the prefix differs — so the two are an A/B pair: swap `jido::` for `rivet::` and compare
routing, latency, storage and resume behaviour without touching the caller.

## Functions

| Function | Payload | Actor action |
|---|---|---|
| `rivet::health` | `{}` | `memory.health()` |
| `rivet::memory::remember` | `{ summary }` | `memory.remember({summary})` |
| `rivet::memory::recall` | `{ query?, limit? }` | `memory.recall({query, limit})` |
| `rivet::runner::run` | `{ task }` | `agent.prompt(task)` — Pi Durable |

## Where the actors live

The registry that serves `agent` and `memory` is its own repository,
[`WeiYiAcc/rivet-actors`](https://github.com/WeiYiAcc/rivet-actors). This worker only adapts
`rivet::*` onto it. Start that repository (`node actors.mjs`) before the worker: `rivet::health`
and `rivet::memory::*` need a registry behind the engine, and `rivet::runner::run` needs the
`agent` actor, which only that registry registers.

## Pi Durable (the reason Rivet is in this A/B)

State lives in the actor's SQLite (`db({onMigrate})`), so a crashed run resumes from what was
committed, but a tool call is **not** replayed: an interrupted tool returns to the model as
`<harness>[error] Tool bash was interrupted and may have partially run</harness>`
(`pi.tool-result` with `isError: true`) and the model decides what to do next. The work runs
outside the actor - in a sandbox container for the coding tools - so it may outlive a crash or die
with it; the earlier "continued from step 4" observation was the loop surviving as an orphan
process. See `WeiYiAcc/rivet-actors` for the discriminator run.

### Configuring a custom OpenAI-compatible provider

Four things bite, in this order:

1. `api: "openai-completions"` on the provider, or the actor refuses to open
   (`no "api" specified`).
2. Model id and provider name must compose to the reference you pass:
   provider `magpie` + model id `group/adaptive` → `magpie/group/adaptive`.
3. **Every model needs `cost`** (`{ input, output, cacheRead, cacheWrite, imageOutput, tiers }`).
   Without it the SDK throws `Cannot read properties of undefined (reading 'tiers')` and surfaces
   it only as `reason: model_error` — no log line anywhere.
4. **Tools come from `@earendil-works/pi-durable/tools`, not from hand-written tools.** Pi Durable
   ships the `coding-tools` extension (`read`, `write`, `edit`, `bash`) and its own docstring says
   "nothing installs it automatically": install it with `createRegistry()` +
   `registry.install(CodingTools)`, and give it an execution environment through `sandbox:`,
   which `@rivet-dev/pi` wires to the sandbox adapter's `sandboxEnv`. Without the registry the
   conversation resolves to `tools: []` and the model may still answer - by inventing the result.
   A `pi-coding-agent` `ToolDefinition` cannot be dropped into `pi({ tools })`: it is a different
   type family from Pi Durable's `ToolRegistration`. See `WeiYiAcc/rivet-actors` for the working
   configuration and the two WSL/podman gotchas that look like broken tools.

```js
export const agent = pi({
  model: "magpie/group/adaptive",
  providers: {
    magpie: {
      id: "magpie",
      baseUrl: process.env.MAGPIE_OPENAI_URL ?? "http://10.144.144.2:3425/v1",
      api: "openai-completions",
      apiKey: process.env.OPENAI_API_KEY,
      models: [
        {
          id: "group/adaptive",
          contextWindow: 1048576,
          maxTokens: 384000,
          reasoning: true,
          input: ["text", "image"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, imageOutput: 0, tiers: [] },
        },
      ],
    },
  },
  apiKeys: { magpie: process.env.OPENAI_API_KEY },
  registry: (() => { const r = createRegistry(); r.install(CodingTools); return r; })(),
  sandbox: dockerProvider({ image: "ubuntu:24.04", cwd: "/tmp", network: "none" }),
});
```

## Configuration

| Env | Default | Meaning |
|---|---|---|
| `RIVET_ENDPOINT` | `http://127.0.0.1:6420` | rivetkit registry (client endpoint, **not** 6421) |
| `RIVET_PI_MODEL` | `group/adaptive` | model id inside the `magpie` provider |
| `MAGPIE_OPENAI_URL` | `http://10.144.144.2:3425/v1` | OpenAI-compatible base URL |
| `III_URL` | `ws://localhost:49134` | iii engine websocket |

## Run it

```bash
npm install
npm run start          # the worker
# the registry lives in WeiYiAcc/rivet-actors: npm install && node actors.mjs there
```

> Compose containers do not inherit your shell PATH. If node/npm come from a version manager,
> set `environment.PATH` on the container entry, otherwise the worker exits with
> `npm: command not found`.

## Licence

Apache-2.0.
