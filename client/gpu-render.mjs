#!/usr/bin/env node
// Send a job folder to the GPU render endpoint, stream logs, and save the output files.
// Usage: node gpu-render.mjs <jobDir> --cmd "<bash command>" --out <file> [--out <file>...] [--timeout 900]
//        node gpu-render.mjs --probe
// Needs RUNPOD_RENDER_KEY (or RUNPOD_API_KEY) and RUNPOD_RENDER_ENDPOINT in the environment
// or in the file named by RUNPOD_RENDER_ENV (KEY=VALUE lines). No dependencies besides `tar`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const argv = process.argv.slice(2), outs = [];
let dir, cmd, timeout = 900, probe = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--cmd') cmd = argv[++i];
  else if (a === '--out') outs.push(argv[++i]);
  else if (a === '--timeout') timeout = +argv[++i];
  else if (a === '--probe') probe = true;
  else dir = a;
}
const envFile = process.env.RUNPOD_RENDER_ENV;
if (envFile && existsSync(envFile))
  for (const l of readFileSync(envFile, 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim(); }
const key = process.env.RUNPOD_RENDER_KEY || process.env.RUNPOD_API_KEY, ep = process.env.RUNPOD_RENDER_ENDPOINT;
if (!key || !ep) { console.error('missing RUNPOD_RENDER_KEY / RUNPOD_RENDER_ENDPOINT'); process.exit(2); }
if (!probe && (!dir || !cmd)) { console.error('usage: gpu-render.mjs <jobDir> --cmd "..." --out file'); process.exit(2); }

const api = (path, body) => fetch(`https://api.runpod.ai/v2/${ep}/${path}`, {
  method: body ? 'POST' : 'GET',
  headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
  body: body && JSON.stringify(body),
}).then(async r => { const t = await r.text(); if (!r.ok) throw new Error(`${path} ${r.status} ${t.slice(0, 300)}`); return JSON.parse(t); });

const input = probe ? { probe: true } : {
  bundle: execFileSync('tar', ['-czf', '-', '-C', resolve(dir), '.'], { maxBuffer: 1 << 30 }).toString('base64'),
  cmd, outputs: outs, timeout,
};
if (input.bundle && input.bundle.length > 9.5e6) { console.error(`bundle too big: ${(input.bundle.length / 1e6).toFixed(1)} MB base64 (limit 10)`); process.exit(2); }

const t0 = Date.now(), { id } = await api('run', { input, policy: { executionTimeout: (timeout + 120) * 1000, ttl: (timeout + 900) * 1000 } });
console.log(`job ${id}${input.bundle ? ` bundle ${(input.bundle.length / 1e6).toFixed(2)} MB` : ''}`);
const files = {};
let done = null, status = 'IN_QUEUE';
while (!done) {
  const s = await api(`stream/${id}`);
  status = s.status;
  for (const { output: o } of s.stream || []) {
    if (o.log) console.log(o.log);
    if (o.file) ((files[o.file] ||= { n: o.n, sha: o.sha256, parts: [] }).parts[o.i] = Buffer.from(o.data, 'base64'));
    if (o.done) done = o;
  }
  if (!done && ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'].includes(status)) break;
  if (!done && !(s.stream || []).length) await new Promise(r => setTimeout(r, 1500));
}
let bad = 0;
for (const [rel, f] of Object.entries(files)) {
  const buf = Buffer.concat(f.parts.filter(Boolean)), ok = f.parts.filter(Boolean).length === f.n && createHash('sha256').update(buf).digest('hex') === f.sha;
  const to = probe ? rel : join(resolve(dir), rel);
  if (ok) { mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, buf); }
  console.log(`${ok ? 'saved' : 'CORRUPT'} ${rel} ${(buf.length / 1e6).toFixed(2)} MB`); bad += !ok;
}
console.log(`status ${status} rc ${done?.rc} worker ${done?.secs ?? '?'}s total ${((Date.now() - t0) / 1000).toFixed(1)}s`);
process.exit(done && done.rc === 0 && !bad ? 0 : 1);
