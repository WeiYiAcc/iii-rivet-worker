# iii-rivet-worker

An [iii](https://iii.dev) worker that exposes a **Rivet** actor as iii functions.

Same function names and payloads as [iii-jido-worker](https://github.com/WeiYiAcc/iii-jido-worker)
— only the prefix differs — so the two are an A/B pair: swap `jido::` for `rivet::` and
compare routing, latency, storage and resume behaviour without touching the caller.

## Functions

| Function | Payload | Actor action |
|---|---|---|
| `rivet::health` | `{}` | `memory.health()` |
| `rivet::memory::remember` | `{ summary }` | `memory.remember({summary})` |
| `rivet::memory::recall` | `{ query?, limit? }` | `memory.recall({query, limit})` |
| `rivet::runner::run` | `{ task }` | `task.run({task})` — one actor per task |

State lives in the actor's own SQLite (`db({onMigrate})`), not in a JS object, so a crashed
run resumes from what was committed. Rivet has no harness layer: the runner action spawns
the same `pi` CLI that Jido drives, with the same `MAGPIE_*` environment, so the only
variable between the two workers is the runtime.

## Configuration

| Env | Default | Meaning |
|---|---|---|
| `RIVET_ENDPOINT` | `http://127.0.0.1:6420` | rivetkit registry (client endpoint, **not** 6421) |
| `III_URL` | `ws://localhost:49134` | iii engine websocket |

## Rivet side

The actor definitions live next to the registry script (`actors.mjs`):

```js
import { actor, setup } from "rivetkit";
import { db } from "rivetkit/db";

const memory = actor({ db: db({ onMigrate }), actions: { remember, recall } });
const registry = setup({ use: { memory, task } });
registry.start();     // engine on 127.0.0.1:6420
```

Start it with `node actors.mjs`; clients use `createClient("http://127.0.0.1:6420")`.
The client endpoint is the `public_url` (6420), never `peer_url` (6421).

## Run it

```bash
npm install
npm run start
```

> Compose containers do not inherit your shell PATH. If node/npm come from a version
> manager, set `environment.PATH` on the container entry, otherwise the worker exits with
> `npm: command not found`.

## Licence

Apache-2.0.
