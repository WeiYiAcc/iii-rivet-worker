import { registerWorker } from 'iii-sdk';
import type { RegisterFunctionFormat } from 'iii-sdk/protocol';
import { createClient } from 'rivetkit/client';

/**
 * rivet worker — the A/B twin of the jido worker.
 *
 * Same four function names and payloads (only the prefix differs), so a caller
 * swaps `jido::` for `rivet::` and compares routing, latency and resume
 * behaviour. The backend is a rivetkit actor kept in SQLite, not a JS object.
 */
const ENDPOINT = process.env.RIVET_ENDPOINT ?? 'http://127.0.0.1:6420';
const client = createClient(ENDPOINT, { namespace: 'default' });
const memory = () => client.memory.getOrCreate(['shared']);

const worker = registerWorker(process.env.III_URL ?? 'ws://localhost:49134', {
  workerName: 'rivet',
});

worker.registerFunction(
  'rivet::health',
  async () => ({ ...(await memory().health()), endpoint: ENDPOINT }),
  {
    description: 'Probe the Rivet actor registry behind this worker.',
    response_format: {
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
    },
  },
);

worker.registerFunction(
  'rivet::memory::remember',
  async (payload: { summary: string }) => memory().remember({ summary: payload.summary }),
  {
    description: 'Store one durable fact in the Rivet memory actor.',
    request_format: {
      type: 'object',
      properties: { summary: { type: 'string', description: 'One self-contained sentence.' } },
      required: ['summary'],
    },
  },
);

worker.registerFunction(
  'rivet::memory::recall',
  async (payload: { query?: string; limit?: number }) =>
    memory().recall({ query: payload?.query, limit: payload?.limit ?? 5 }),
  {
    description: 'Recall memories from the Rivet actor, newest first.',
    request_format: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Substring filter.' },
        limit: { type: 'number', description: 'How many to return (default 5).' },
      },
    },
  },
);

worker.registerFunction(
  'rivet::runner::run',
  async () => ({
    ok: false,
    reason: 'not_implemented',
    detail:
      'Rivet has no harness layer: a task runner needs one actor per task. See /home/weiyiacc/rivet-runner/runner-pi.mjs for the pattern.',
  }),
  {
    description: 'Placeholder: Rivet-side coding runs are one actor per task (not yet built).',
    request_format: { type: 'object', properties: { task: { type: 'string' } } },
  },
);

console.log(`rivet worker started (endpoint=${ENDPOINT})`);
