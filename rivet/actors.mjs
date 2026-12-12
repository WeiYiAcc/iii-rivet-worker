import { actor, setup } from "rivetkit";
import { db } from "rivetkit/db";
import { pi } from "@rivet-dev/pi";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";

/**
 * Rivet side of the A/B, done the way Rivet intends: pi runs INSIDE the actor
 * via @rivet-dev/pi (Pi Durable), so a crashed run resumes on the recovery
 * wake instead of dying with a subprocess.
 *
 * Spawning the pi CLI from an action does NOT work here: Rivet times an action
 * out at 60s, and a CLI subprocess has no durable state to resume from.
 */

// --- debug: log model requests/responses so a silent `model_error` is visible
if (!globalThis.__fetchWrapped) {
  globalThis.__fetchWrapped = true;
  const _fetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url;
    const res = await _fetch(input, init);
    if (url && url.includes("/chat/completions")) {
      const clone = res.clone();
      clone.text().then((t) => {
        console.log("[model] " + url + " -> " + res.status + " " + t.slice(0, 400));
      }).catch(() => {});
    }
    return res;
  };
}

const WORKSPACE = process.env.RIVET_WORKSPACE || "/home/weiyiacc/assembly-workspace";
const MAGPIE_URL = process.env.MAGPIE_OPENAI_URL || "http://10.144.144.2:3425/v1";

function key() {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  try {
    return readFileSync("/tmp/mkey.txt", "utf8").trim();
  } catch {
    return "";
  }
}

function piEnv() {
  return {
    ...process.env,
    PATH: `${process.env.HOME}/.nix-profile/bin:${process.env.HOME}/.local/share/mise/shims:${process.env.PATH}`,
    OPENAI_API_KEY: key(),
    MAGPIE_KEY: key(),
    MAGPIE_OPENAI_URL: MAGPIE_URL,
    MAGPIE_URL: process.env.MAGPIE_URL || "http://10.144.144.2:3425",
  };
}

const MODELS = [
  { id: "group/adaptive", name: "Adaptive", maxTokens: 384000 },
  { id: "group/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", maxTokens: 32000 },
  { id: "group/glm-5.3-flash-ready", name: "GLM 5.3 Flash", maxTokens: 32000 },
];
const MODEL = process.env.RIVET_PI_MODEL || "group/adaptive";

// Mirrors the working ~/.pi/agent/models.json on this machine: provider-level
// apiKey, input as an array, real contextWindow/maxTokens.

function runShell(command) {
  return new Promise((resolve) => {
    const child = spawn("bash", ["-lc", command], { cwd: WORKSPACE, env: piEnv() });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out: out.slice(-4000), err: err.slice(-1500) });
    });
  });
}

export const agent = pi({
  model: `magpie/${MODEL}`,
  scopedModels: MODELS.map((m) => `magpie/${m.id}`),
  providers: {
    magpie: {
      id: "magpie",
      name: "Magpie",
      baseUrl: MAGPIE_URL,
      api: "openai-completions",
      apiKey: key(),
      compat: { sendSessionAffinityHeaders: true },
      models: MODELS.map((m) => ({
        id: m.id,
        name: m.name,
        contextWindow: 1048576,
        maxTokens: m.maxTokens,
        reasoning: true,
        input: ["text", "image"],
        // pi merges cost fields from the catalog; a model without `cost`
        // throws "Cannot read properties of undefined (reading 'tiers')".
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, imageOutput: 0, tiers: [] },
      })),
    },
  },
  apiKeys: { magpie: key() },
  // Pi Durable ships no file/shell tools: the host hands pi its own.
  tools: {
    bash: {
      description: "Run a bash command inside the workspace and return stdout/stderr.",
      parameters: {
        type: "object",
        properties: { command: { type: "string", description: "Command to run." } },
        required: ["command"],
      },
      execute: async (_c, args) => {
        const r = await runShell(args.command);
        return {
          output: [{ type: "text", text: `exit=${r.code}
stdout:
${r.out}
stderr:
${r.err}` }],
          isError: r.code !== 0,
        };
      },
    },
  },
});

export const memory = actor({
  db: db({
    onMigrate: async (d) => {
      await d.execute(`CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        summary TEXT NOT NULL,
        inserted_at TEXT NOT NULL
      )`);
    },
  }),
  actions: {
    health: async () => ({ ok: true, backend: "rivet-pi-durable", model: MODEL, workspace: WORKSPACE }),
    remember: async (c, input) => {
      const s = input?.summary;
      if (typeof s !== "string" || s.length === 0) throw new Error("summary is required");
      await c.db.execute("INSERT INTO memories (summary, inserted_at) VALUES (?, ?)", s, new Date().toISOString());
      return { ok: true, stored: true };
    },
    recall: async (c, input) => {
      const limit = Number.isFinite(input?.limit) ? Math.min(Number(input.limit), 50) : 5;
      const q = typeof input?.query === "string" && input.query.length > 0 ? input.query : null;
      const rows = q
        ? await c.db.execute("SELECT summary FROM memories WHERE summary LIKE ? ORDER BY id DESC LIMIT ?", `%${q}%`, limit)
        : await c.db.execute("SELECT summary FROM memories ORDER BY id DESC LIMIT ?", limit);
      return { ok: true, count: rows.length, memories: rows.map((r) => r.summary) };
    },
  },
});

export const registry = setup({ use: { agent, memory } });
registry.start();
console.log(`rivet (WSL) registry started: agent(pi-durable, ${MODEL}) + memory`);
