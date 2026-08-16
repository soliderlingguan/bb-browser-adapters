import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import {
  SITE_ENDPOINTS,
  SITE_ROUTES,
  buildSiteRequest,
  sanitizeSiteData,
  summarizeSiteResponse,
} from '../baidu-yijing-site.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLI = path.join(ROOT, 'baidu-yijing.mjs');

function json(res, payload, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readRequest(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  return {
    path: new URL(req.url, 'http://localhost').pathname,
    body: text ? JSON.parse(text) : null,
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
      json(res, { errno: 500, errmsg: error.message }, 500);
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

async function runCli(args, { base, cookieFile } = {}) {
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    env: {
      ...process.env,
      BAIDU_YIJING_BASE: base,
      BAIDU_COOKIE_FILE: cookieFile,
      BAIDU_REQUEST_TIMEOUT_MS: '2000',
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
  return { code, stderr, json: stdout.trim() ? JSON.parse(stdout.trim()) : null };
}

async function withCookie(callback) {
  const dir = await mkdtemp(path.join(tmpdir(), 'yijing-site-'));
  const cookieFile = path.join(dir, 'cookies.json');
  await writeFile(cookieFile, JSON.stringify({ cookie: 'mock_session=redacted' }), 'utf8');
  try {
    return await callback(cookieFile);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('site route catalog matches the observed legacy and domesticvideo entrypoints', () => {
  assert.equal(SITE_ROUTES.find((route) => route.id === 'qa').url, 'https://yijing.baidu.com/#/faq');
  assert.equal(SITE_ROUTES.find((route) => route.id === 'drama').url, 'https://yijing.baidu.com/domesticvideo/drama');
  assert.equal(SITE_ROUTES.find((route) => route.id === 'mine').url, 'https://yijing.baidu.com/domesticvideo/mine');
  assert.equal(SITE_ROUTES.find((route) => route.id === 'tool-generate-video').url, 'https://yijing.baidu.com/domesticvideo/tools/generate_video');
  assert.ok(SITE_ROUTES.some((route) => route.id === 'subscription'));
});

test('site routes is local-only and does not require a cookie file', async () => {
  const result = await runCli(['site', 'routes'], {
    base: 'http://127.0.0.1:1',
    cookieFile: path.join(ROOT, '.workflow', 'must-not-be-read.json'),
  });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.json.command, 'site routes');
  assert.equal(result.json.routes.length, SITE_ROUTES.length);
});

test('site request builders use bounded read-only payloads', () => {
  assert.deepEqual(buildSiteRequest('knowledge', { page: '2', size: '30' }), {
    endpoint: SITE_ENDPOINTS.knowledge,
    body: { page: 2, num: 30, sorts: [{ field_name: 'mtime', sort_type: 2 }] },
  });
  assert.deepEqual(buildSiteRequest('qa-recommend', { 'type-id': '612099', page: '3', size: '5' }), {
    endpoint: SITE_ENDPOINTS.qaRecommend,
    body: { page: 3, size: 5, question_type_id: 612099 },
  });
  assert.throws(() => buildSiteRequest('knowledge', { page: '0' }), /page/);
});

test('site sanitization drops credentials, URLs, and unknown fields', () => {
  const result = sanitizeSiteData('knowledge', {
    knowledge_id: 'k-1',
    name: '商品知识',
    knowledge_status: 2,
    mtime: '2026-08-16 12:00:00',
    url: 'https://temporary.example/file?token=secret',
    cookie: 'must-not-leak',
    secret: 'must-not-leak',
  });
  assert.deepEqual(result, {
    knowledge_id: 'k-1',
    name: '商品知识',
    knowledge_status: 2,
    mtime: '2026-08-16 12:00:00',
  });
});

test('site response summaries preserve list counts and safe item fields', () => {
  const result = summarizeSiteResponse('video-works', {
    errno: 0,
    data: {
      count: 1,
      list: [{ id: 7, title: '成片', status: 2, url: 'https://temporary.example/x' }],
    },
  });
  assert.deepEqual(result, {
    count: 1,
    items: [{ id: 7, title: '成片', status: 2 }],
  });
});

test('site response summaries preserve the observed video-tool flag only', () => {
  assert.deepEqual(summarizeSiteResponse('video-tools', {
    errno: 0,
    data: { isPop: true, url: 'https://temporary.example/x', token: 'must-not-leak' },
  }), { isPop: true });
});

test('site sanitization bounds nested fields recursively', () => {
  const result = sanitizeSiteData('knowledge', {
    knowledge_id: 'k-1',
    name: { label: '商品知识', nested: { deep: { cookie: 'must-not-leak' } } },
  });
  assert.deepEqual(result, {
    knowledge_id: 'k-1',
    name: { label: '商品知识', nested: { deep: {} } },
  });
});

test('site video-works command sends the observed read-only request and JSON output', async () => {
  await withCookie(async (cookieFile) => withMockServer(async (request, res) => {
    assert.equal(request.path, '/ai_video/b_platform/video/list');
    assert.deepEqual(request.body, { pn: 1, rn: 70, title: '', type: 1, version: 4 });
    json(res, { errno: 0, errmsg: 'success', data: { count: 1, list: [{ id: 7, title: '成片', status: 2 }] } });
  }, async (base) => {
    const result = await runCli(['site', 'video-works'], { base, cookieFile });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json, {
      status: 'completed',
      command: 'site video-works',
      count: 1,
      items: [{ id: 7, title: '成片', status: 2 }],
    });
  }));
});

test('site voices-catalog keeps the tag and language sections distinct', async () => {
  await withCookie(async (cookieFile) => withMockServer(async (request, res) => {
    if (request.path === '/wizvideo/tts/private/search') {
      json(res, { errno: 0, data: { count: 1, list: [{ id: 11, display_name: '测试音色', tts_mid: 'safe-mid' }] } });
      return;
    }
    if (request.path === '/wizvideo/tts/tag/list') {
      json(res, { errno: 0, data: { tag_age: ['青年'], tag_gender: ['女'] } });
      return;
    }
    if (request.path === '/wizvideo/video/agent/chat_language/list') {
      json(res, { errno: 0, data: { language_list: ['zh-CN'] } });
      return;
    }
    json(res, { errno: 404, errmsg: 'unexpected endpoint' }, 404);
  }, async (base) => {
    const result = await runCli(['site', 'voices-catalog', '--page', '1', '--size', '1'], { base, cookieFile });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json.private, { count: 1, items: [{ id: 11, display_name: '测试音色', tts_mid: 'safe-mid' }] });
    assert.deepEqual(result.json.tags, { tag_age: ['青年'], tag_gender: ['女'] });
    assert.deepEqual(result.json.languages, { language_list: ['zh-CN'] });
  }));
});
