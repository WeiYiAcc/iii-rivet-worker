import { registerWorker } from 'iii-sdk';
import type { RegisterFunctionFormat } from 'iii-sdk/protocol';
import { createClient } from 'rivetkit/client';

/**
 * rivet worker — the A/B twin of the jido worker.
 *
 * Same four function names and payloads (only the prefix differs), so a caller
 * swaps `jido::` for `rivet::` and compares routing, latency and resume
 * behaviour. The backend is a rivetkit registry whose `agent` actor runs Pi
 * Durable (@rivet-dev/pi): a crashed run resumes from the actor's SQLite.
 */
const ENDPOINT = process.env.RIVET_ENDPOINT ?? 'http://127.0.0.1:6420';
const client = createClient(ENDPOINT, { namespace: 'default' });

const memory = () => client.memory.getOrCreate(['shared']);
const agent = (conversation?: string) => client.agent.getOrCreate([conversation ?? 'shared']);

const worker = registerWorker(process.env.III_URL ?? 'ws://localhost:49134', {
  workerName: 'rivet',
});

worker.registerFunction(
  'rivet::health',
  async () => ({ ...(await memory().health()), endpoint: ENDPOINT }),
  {
    description: 'Probe the Rivet registry and its memory actor.',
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
  async (payload: { task: string; conversation?: string }) => {
    const conversation = payload.conversation ?? 'shared';
    const result = await agent(conversation).prompt(payload.task);

    // Same envelope shape as jido::runner::run, so an A/B caller can compare
    // the two without adapting: `ok`, `status`, `output`, `backend`,
    // `conversation`, plus the Rivet-specific submission id.
    return {
      ok: result?.status === 'done',
      status: result?.status,
      output: result?.text,
      text: result?.text,
      backend: 'rivet',
      conversation,
      submission_id: result?.submissionId,
    };
  },
  {
    description:
      'Run a coding task on Pi Durable inside the Rivet actor. Waits for the run; the actor keeps state in SQLite, so a crash resumes the run rather than losing it.',
    request_format: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Self-contained coding task.' },
        conversation: { type: 'string', description: 'Conversation key; defaults to "shared".' },
      },
      required: ['task'],
    },
  },
);

console.log(`rivet worker started (endpoint=${ENDPOINT})`);
