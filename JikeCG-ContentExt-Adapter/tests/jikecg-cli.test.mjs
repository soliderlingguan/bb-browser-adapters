import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLI = path.join(ROOT, 'jikecg.mjs');
function json(res, payload, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readRequest(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  const contentType = String(req.headers['content-type'] || '');
  return {
    method: req.method,
    path: new URL(req.url, 'http://localhost').pathname,
    query: Object.fromEntries(new URL(req.url, 'http://localhost').searchParams),
    headers: req.headers,
    body: contentType.includes('application/json') && text ? JSON.parse(text) : null,
    rawBody: contentType.includes('application/json') ? '' : text,
  };
}

async function withMockServer(handler, callback) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    try {
      const request = await readRequest(req);
      requests.push(request);
      await handler(request, res, requests);
    } catch (error) {
      json(res, { code: 500, msg: error.message }, 500);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await callback(`http://127.0.0.1:${port}`, requests);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runCli(args, { base = 'http://127.0.0.1:1', token = 'mock-token', uploadHost = '' } = {}) {
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    env: {
      ...process.env,
      JIKECG_BASE: base,
      JIKECG_TOKEN: token,
      JIKECG_UPLOAD_HOST: uploadHost,
      JIKECG_REQUEST_TIMEOUT_MS: '1500',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const code = await new Promise((resolve) => child.on('close', resolve));
  const lines = stdout.trim() ? stdout.trim().split(/\r?\n/) : [];
  return { code, stdout, stderr, stdoutLines: lines, json: lines.length ? JSON.parse(lines.at(-1)) : null };
}

test('routes is local-only and does not require authentication or network', async () => {
  const result = await runCli(['routes'], { base: 'http://127.0.0.1:1', token: '' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdoutLines.length, 1);
  assert.equal(result.json.command, 'jikecg routes');
});

test('standalone help lists only the JikeCG adapter commands', async () => {
  const result = await runCli(['help'], { token: '' });
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.json.commands.every((command) => command.startsWith('jikecg ')));
  assert.ok(result.json.commands.some((command) => command.startsWith('jikecg watch ')));
  assert.ok(result.json.commands.some((command) => command.includes('--upload-host URL')));
});

test('submit-url defaults to an awaiting confirmation preview', async () => {
  const result = await runCli(['submit-url', '--url', 'https://example.test/video']);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.json, {
    status: 'awaiting_user_confirmation',
    command: 'jikecg submit-url',
    safety: 'W2',
    source_url_present: true,
    confirmation: 're-run with --confirm',
  });
});

test('logs uses the observed query and redacts sensitive fields', async () => {
  await withMockServer(async (request, res) => {
    assert.equal(request.method, 'GET');
    assert.equal(request.path, '/text/getContentExtLogList');
    assert.deepEqual(request.query, { kw: 'demo', page: '2', size: '20', mode: '1' });
    assert.equal(request.headers.token, 'mock-token');
    json(res, { code: 200, data: { total: 1, list: [{ id: 7, userId: 8, url: 'https://source.test/x', mode: 1, status: 1, content: 'safe' }] } });
  }, async (base) => {
    const result = await runCli(['logs', '--kw', 'demo', '--page', '2', '--size', '20', '--mode', '1'], { base });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json.items, [{ id: 7, mode: 1, status: 1, state: 'succeeded', has_source_url: true, has_content: true, has_srt: false }]);
    assert.equal(JSON.stringify(result.json).includes('source.test'), false);
    assert.equal(JSON.stringify(result.json).includes('mock-token'), false);
  });
});

test('confirmed delete sends only after explicit confirmation', async () => {
  await withMockServer(async (request, res) => {
    assert.equal(request.method, 'POST');
    assert.equal(request.path, '/text/deleteContentExtLog/7');
    json(res, { code: 200, data: {} });
  }, async (base, requests) => {
    const preview = await runCli(['delete', '--id', '7'], { base });
    assert.equal(preview.json.status, 'awaiting_user_confirmation');
    assert.equal(requests.length, 0);
    const result = await runCli(['delete', '--id', '7', '--confirm'], { base });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json.status, 'completed');
    assert.equal(result.json.deleted, true);
    assert.equal(requests.length, 1);
  });
});

test('confirmed URL submission exposes only a safe task result', async () => {
  await withMockServer(async (request, res) => {
    assert.equal(request.method, 'POST');
    assert.equal(request.path, '/text/urlGetText');
    assert.deepEqual(request.body, { url: 'https://example.test/video' });
    json(res, { code: 200, data: { taskId: 'task-7', url: 'https://temporary.example/x' } });
  }, async (base) => {
    const result = await runCli(['submit-url', '--url', 'prefix https://example.test/video', '--confirm'], { base });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json, {
      status: 'completed',
      command: 'jikecg submit-url',
      task_state: 'queued',
      task_id: 'task-7',
    });
    assert.equal(JSON.stringify(result.json).includes('temporary.example'), false);
  });
});

test('watch polls the bounded log surface and fetches detail only after success', async () => {
  await withMockServer(async (request, res) => {
    if (request.path === '/text/getContentExtLogList') {
      assert.equal(request.method, 'GET');
      assert.deepEqual(request.query, { kw: '', page: '1', size: '100' });
      json(res, { code: 200, data: { total: 1, list: [{ id: 7, taskId: 'task-7', status: 1, hasContent: true }] } });
      return;
    }
    if (request.path === '/text/getContentExtLogDetail/7') {
      assert.equal(request.method, 'GET');
      json(res, { code: 200, data: { id: 7, status: 1, content: '完成文案' } });
      return;
    }
    json(res, { code: 404, msg: 'unexpected endpoint' }, 404);
  }, async (base) => {
    const result = await runCli(['watch', '--task-id', 'task-7', '--timeout-seconds', '1', '--interval-seconds', '1'], { base });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json.status, 'completed');
    assert.equal(result.json.task_state, 'succeeded');
    assert.equal(result.json.detail.content, '完成文案');
  });
});

test('detail returns bounded content and never emits srt URL', async () => {
  await withMockServer(async (request, res) => {
    assert.equal(request.method, 'GET');
    assert.equal(request.path, '/text/getContentExtLogDetail/7');
    json(res, { code: 200, data: { id: 7, status: 1, content: '正文', srtUrl: 'https://temporary.example/subtitle.srt' } });
  }, async (base) => {
    const result = await runCli(['detail', '--id', '7'], { base });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json.detail.content, '正文');
    assert.equal(result.json.detail.has_srt, true);
    assert.equal('srtUrl' in result.json.detail, false);
  });
});

test('file submission rejects unsupported extension before confirmation or network', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'jikecg-cli-'));
  const file = path.join(dir, 'input.txt');
  try {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, 'not media', 'utf8');
    const result = await runCli(['submit-file', '--file', file]);
    assert.equal(result.code, 2);
    assert.equal(result.json.status, 'failed');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('confirmed file submission requires an explicit upload host before any request', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'jikecg-cli-upload-host-'));
  const file = path.join(dir, 'input.mp3');
  try {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, Buffer.from('fake-audio'), 'binary');
    await withMockServer(async (_request, _res) => {
      throw new Error('upload host validation should happen before network');
    }, async (base, requests) => {
      const result = await runCli(['submit-file', '--file', file, '--confirm'], { base, uploadHost: '' });
      assert.equal(result.code, 2);
      assert.match(result.json.error.message, /upload host/i);
      assert.equal(requests.length, 0);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('confirmed file submission keeps upload credentials internal and submits the object URL', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'jikecg-cli-upload-'));
  const file = path.join(dir, 'input.mp3');
  try {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, Buffer.from('fake-audio'), 'binary');
    await withMockServer(async (request, res) => {
      if (request.path === '/common/getQiniuUploadToken') {
        assert.equal(request.method, 'POST');
        assert.equal(request.query.suffix, 'mp3');
        json(res, { code: 200, data: { uploadToken: 'upload-secret', key: 'object-key', domain: 'https://objects.example.test' } });
        return;
      }
      if (request.path === '/') {
        assert.equal(request.method, 'POST');
        assert.match(request.headers['content-type'], /^multipart\/form-data/);
        assert.match(request.rawBody, /upload-secret/);
        assert.match(request.rawBody, /object-key/);
        json(res, { key: 'object-key' });
        return;
      }
      if (request.path === '/text/uploadFileGetText') {
        assert.equal(request.method, 'POST');
        assert.equal(request.body.url, 'https://objects.example.test/object-key');
        json(res, { code: 200, data: { taskId: 'file-task-7' } });
        return;
      }
      json(res, { code: 404, msg: 'unexpected endpoint' }, 404);
    }, async (base) => {
      const result = await runCli(['submit-file', '--file', file, '--confirm'], { base, uploadHost: base });
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(result.json, {
        status: 'completed',
        command: 'jikecg submit-file',
        task_state: 'queued',
        task_id: 'file-task-7',
      });
      assert.equal(JSON.stringify(result.json).includes('upload-secret'), false);
      assert.equal(JSON.stringify(result.json).includes('objects.example.test'), false);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
