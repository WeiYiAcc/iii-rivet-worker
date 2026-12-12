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

## Pi Durable (the reason Rivet is in this A/B)

State lives in the actor's SQLite (`db({onMigrate})`), so a crashed run resumes from what was
committed. Measured on this project: a 10-step bash loop was killed after step 3 with `kill -9`
on the whole engine, restarted, and continued from step 4 to step 10 with no duplicates.

### Configuring a custom OpenAI-compatible provider

Four things bite, in this order:

1. `api: "openai-completions"` on the provider, or the actor refuses to open
   (`no "api" specified`).
2. Model id and provider name must compose to the reference you pass:
   provider `magpie` + model id `group/adaptive` → `magpie/group/adaptive`.
3. **Every model needs `cost`** (`{ input, output, cacheRead, cacheWrite, imageOutput, tiers }`).
   Without it the SDK throws `Cannot read properties of undefined (reading 'tiers')` and surfaces
   it only as `reason: model_error` — no log line anywhere.
4. **Pi Durable ships no file or shell tools.** The host injects them via `pi({ tools })`; this
   repository gives a single `bash` tool running in the workspace with the provider env.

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
  tools: { bash: { /* execute(c, {command}) */ } },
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
node rivet/actors.mjs  # the registry + actors (engine on 127.0.0.1:6420)
```

> Compose containers do not inherit your shell PATH. If node/npm come from a version manager,
> set `environment.PATH` on the container entry, otherwise the worker exits with
> `npm: command not found`.

## Licence

Apache-2.0.
