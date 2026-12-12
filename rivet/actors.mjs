import { actor, setup } from "rivetkit";
import { db } from "rivetkit/db";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

/**
 * Rivet side on WSL: same pi CLI and the same magpie env that Jido uses,
 * so the only variable between the two is the runtime.
 */
const WORKSPACE = process.env.RIVET_WORKSPACE || "/home/weiyiacc/assembly-workspace";

function piEnv() {
  let key = process.env.OPENAI_API_KEY;
  if (!key) {
    try {
      key = readFileSync("/tmp/mkey.txt", "utf8").trim();
    } catch {
      key = "";
    }
  }
  return {
    ...process.env,
    PATH: `${process.env.HOME}/.nix-profile/bin:${process.env.HOME}/.local/share/mise/shims:${process.env.PATH}`,
    OPENAI_API_KEY: key,
    MAGPIE_KEY: key,
    MAGPIE_OPENAI_URL: process.env.MAGPIE_OPENAI_URL || "http://10.144.144.2:3425/v1",
    MAGPIE_URL: process.env.MAGPIE_URL || "http://10.144.144.2:3425",
  };
}

function runPi(prompt, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn("pi", ["-p", prompt], { cwd, env: piEnv() });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout: stdout.slice(-4000), stderr: stderr.slice(-2000) });
    });
  });
}

export const task = actor({
  db: db({
    onMigrate: async (d) => {
      await d.execute(`CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task TEXT NOT NULL,
        status TEXT NOT NULL,
        exit_code INTEGER,
        output TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT
      )`);
    },
  }),
  actions: {
    health: async () => ({
      ok: true,
      backend: "rivet-pi",
      workspace: WORKSPACE,
      endpoint: `ws://127.0.0.1:6420`,
    }),
    run: async (c, input) => {
      const text = input?.task;
      if (typeof text !== "string" || text.length === 0) throw new Error("task is required");
      const cwd = input?.cwd || WORKSPACE;
      const timeoutMs = Number.isFinite(input?.timeoutMs) ? input.timeoutMs : 300_000;
      const startedAt = new Date().toISOString();

      await c.db.execute(
        "INSERT INTO runs (task, status, started_at) VALUES (?, ?, ?)",
        text,
        "running",
        startedAt,
      );

      const result = await runPi(text, cwd, timeoutMs);

      await c.db.execute(
        "UPDATE runs SET status = ?, exit_code = ?, output = ?, finished_at = ? WHERE id = (SELECT MAX(id) FROM runs)",
        result.code === 0 ? "done" : "failed",
        result.code,
        (result.stdout + (result.stderr ? "\n[stderr] " + result.stderr : "")).slice(0, 8000),
        new Date().toISOString(),
      );

      return {
        ok: result.code === 0,
        exit_code: result.code,
        output: result.stdout.slice(-2000),
        stderr: result.stderr.slice(-800),
        cwd,
      };
    },
    history: async (c) => {
      const rows = await c.db.execute("SELECT id, task, status, exit_code, started_at, finished_at FROM runs ORDER BY id DESC LIMIT 10");
      return rows;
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
    health: async () => ({ ok: true, backend: "rivet", version: "0.1.0" }),
    remember: async (c, input) => {
      const summary = input?.summary;
      if (typeof summary !== "string" || summary.length === 0) throw new Error("summary is required");
      await c.db.execute("INSERT INTO memories (summary, inserted_at) VALUES (?, ?)", summary, new Date().toISOString());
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

export const registry = setup({ use: { task, memory } });
registry.start();
console.log("rivet (WSL) registry started: task + memory actors");
