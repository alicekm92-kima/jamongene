// LLM calls go through the Codex CLI (`codex exec`) using the Mac mini's ChatGPT login.
// Only for unstructured input (new product titles, receipts, daycare notices, voice).
// Every answer is cached by (task, prompt version, input) so the same thing is never asked twice.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UserError } from './errors.mjs';

const CODEX = process.env.CODEX_BIN || '/opt/homebrew/bin/codex';
const TIMEOUT_MS = Number(process.env.FAMILY_OS_LLM_TIMEOUT_MS || 180_000);

/** Runs one `codex exec` with a JSON schema; resolves { output, model }. */
export async function codexRunner({ prompt, schema, images = [], timeoutMs = TIMEOUT_MS }) {
  const dir = await mkdtemp(join(tmpdir(), 'family-os-llm-'));
  try {
    const schemaFile = join(dir, 'schema.json');
    const outFile = join(dir, 'out.json');
    await writeFile(schemaFile, JSON.stringify(schema));
    const args = ['exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only',
      '--output-schema', schemaFile, '-o', outFile, ...images.flatMap(i => ['-i', i]),
      // `-i` takes several values, so `--` keeps the prompt from being read as another image.
      '--', prompt];
    const log = await new Promise((resolve, reject) => {
      // stdin must be closed: with an open stdin codex waits for more input forever.
      const child = spawn(CODEX, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
      let text = '';
      child.stdout.on('data', b => { text += b; });
      child.stderr.on('data', b => { text += b; });
      const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
      child.on('error', reject);
      child.on('close', code => {
        clearTimeout(timer);
        code === 0 ? resolve(text) : reject(new Error(`codex exited ${code}: ${text.slice(-400)}`));
      });
    });
    const output = JSON.parse(await readFile(outFile, 'utf8'));
    return { output, model: log.match(/^model:\s*(\S+)/m)?.[1] ?? null };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function createLlm(db, { runner = codexRunner, enabled = process.env.FAMILY_OS_LLM !== 'off' } = {}) {
  let queue = Promise.resolve();
  const inflight = new Map();

  /**
   * ask({ task, version, input, prompt, schema, images, imageHashes })
   * input: the canonical thing being analysed (string or JSON) — it is the cache key.
   */
  function ask({ task, version, input, prompt, schema, images = [], imageHashes = [] }) {
    const inputText = typeof input === 'string' ? input : JSON.stringify(input);
    const key = createHash('sha256').update(JSON.stringify([task, version, inputText, imageHashes])).digest('hex');
    const hit = db.prepare('SELECT output, model FROM llm_cache WHERE key = ? AND output IS NOT NULL').get(key);
    if (hit) return Promise.resolve({ key, output: JSON.parse(hit.output), model: hit.model, cached: true });
    if (!enabled) return Promise.reject(new UserError(503, 'AI 분석이 꺼져 있어요. 직접 입력해 주세요.'));
    if (inflight.has(key)) return inflight.get(key);

    const job = queue.then(async () => {
      const started = Date.now();
      try {
        const { output, model } = await runner({ prompt, schema, images });
        db.prepare(`INSERT OR REPLACE INTO llm_cache (key, task, prompt_version, input, output, model, duration_ms)
                    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(key, task, version, inputText, JSON.stringify(output), model, Date.now() - started);
        return { key, output, model, cached: false };
      } catch (failure) {
        db.prepare(`INSERT OR REPLACE INTO llm_cache (key, task, prompt_version, input, error, duration_ms)
                    VALUES (?, ?, ?, ?, ?, ?)`).run(key, task, version, inputText, String(failure.message).slice(0, 1000), Date.now() - started);
        throw new UserError(502, 'AI 분석에 실패했어요. 잠시 뒤 다시 시도하거나 직접 입력해 주세요.');
      } finally {
        inflight.delete(key);
      }
    });
    queue = job.catch(() => {}); // one codex process at a time
    inflight.set(key, job);
    return job;
  }
  return { ask };
}
