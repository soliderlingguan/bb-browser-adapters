import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { normalizeJikecgStatus } from '../src/contract.mjs';
import { isAllowedApiBase, resolveUploadHost } from '../src/auth.mjs';
import { recordMatchesTask } from '../src/commands-watch.mjs';
import { downloadSrtToFile } from '../src/upload.mjs';
import { buildJikecgRequest } from '../src/contract.mjs';
import { requestJikecg } from '../src/transport.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test('unobserved status values remain unknown', () => {
  assert.equal(normalizeJikecgStatus(5), 'unknown');
  assert.equal(normalizeJikecgStatus('canceled'), 'unknown');
});

test('watch never matches a record id as a task id', () => {
  assert.equal(recordMatchesTask({ id: 7 }, '7'), false);
  assert.equal(recordMatchesTask({ task_id: 'task-7' }, 'task-7'), true);
});

test('only official API or loopback mock is allowed', () => {
  assert.equal(isAllowedApiBase('https://api.jikecg.com/api/v1'), true);
  assert.equal(isAllowedApiBase('http://127.0.0.1:1234/api/v1'), true);
  assert.equal(isAllowedApiBase('https://attacker.example/api/v1'), false);
});

test('disallowed API base fails before a token-bearing fetch', async () => {
  let fetchCalls = 0;
  await assert.rejects(
    requestJikecg(buildJikecgRequest('logs'), {
      base: 'https://attacker.example/api/v1',
      token: 'secret-token',
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response('{}');
      },
    }),
    /JIKECG_BASE/,
  );
  assert.equal(fetchCalls, 0);
});

test('upload host must be explicit and valid', () => {
  assert.throws(() => resolveUploadHost(''), /upload host/i);
  assert.equal(resolveUploadHost('http://127.0.0.1:1234/'), 'http://127.0.0.1:1234/');
});

test('detail srt output uses an atomic local path', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'jikecg-srt-'));
  const target = path.join(dir, 'out.srt');
  const fetchImpl = async () => new Response('1\n00:00:00,000 --> 00:00:01,000\nhello');
  try {
    await downloadSrtToFile('https://objects.example/s.srt', target, { fetchImpl });
    assert.match(await readFile(target, 'utf8'), /hello/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('root entry is a thin module loader', async () => {
  const source = await readFile(path.join(ROOT, 'jikecg.mjs'), 'utf8');
  assert.doesNotMatch(source, /urlGetText|getContentExtLogList|FormData/);
});
