import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLI = path.join(ROOT, 'baidu-yijing.mjs');

function json(res, payload, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readRequest(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  let body = null;
  if (text) body = JSON.parse(text);
  return {
    method: req.method,
    path: new URL(req.url, 'http://localhost').pathname,
    body,
    headers: req.headers,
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

async function runCli(args, { base, cookieFile = '', extraEnv = {} } = {}) {
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    env: {
      ...process.env,
      BAIDU_YIJING_BASE: base || 'http://127.0.0.1:1',
      BAIDU_COOKIE_FILE: cookieFile,
      BAIDU_POLL_INTERVAL_MS: '5',
      BAIDU_REQUEST_TIMEOUT_MS: '2000',
      ...extraEnv,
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
  let parsed = null;
  if (stdout.trim()) parsed = JSON.parse(stdout.trim());
  return { code, stdout, stderr, json: parsed };
}

async function withCookie(callback) {
  const dir = await mkdtemp(path.join(tmpdir(), 'yijing-cli-'));
  const cookieFile = path.join(dir, 'cookies.json');
  await writeFile(cookieFile, JSON.stringify({ cookie: 'mock_session=redacted' }), 'utf8');
  try {
    return await callback(cookieFile);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const existingScript = {
  id: 986992,
  status: 2,
  script_title: '秋天树叶变色不是冻的！一场精心策划的断舍离',
  topic_title: '为什么秋天叶子会变色？',
  script_content: '这是已存在的脚本正文。',
  candidate_count: 0,
  version: '2.1',
};

const listResponse = (scripts = [existingScript]) => ({
  errno: 0,
  errmsg: 'success',
  data: { scripts },
});

const priceData = {
  cost_breakdown: [{ benefits_id: 1012, cost: { coin_total: 2, quota: 0 } }],
  cost_total: { coin_total: 2, duration: 0, quota: 0 },
};

test('--help does not read credentials or access the network', async () => {
  const result = await runCli(['--help']);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /script-result/);
});

test('importing the CLI module is side-effect free', async () => {
  const child = spawn(process.execPath, [
    '--input-type=module',
    '-e',
    `await import(${JSON.stringify(pathToFileURL(CLI).href)})`,
  ], {
    cwd: ROOT,
    env: {
      ...process.env,
      BAIDU_COOKIE_FILE: path.join(ROOT, '.workflow', 'must-not-be-read.json'),
      BAIDU_YIJING_BASE: 'http://127.0.0.1:1',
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
  assert.equal(code, 0);
  assert.equal(stdout, '');
  assert.equal(stderr, '');
});

test('scripts uses only current yijing v2/list and exact source body', async () => {
  await withCookie(async (cookieFile) => withMockServer(async (request, res) => {
    assert.equal(request.path, '/ai_video/b_platform/video/gen_script/v2/list');
    json(res, listResponse());
  }, async (base, requests) => {
    const result = await runCli(['scripts'], { base, cookieFile });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json.status, 'completed');
    assert.equal(result.json.scripts[0].id, 986992);
    assert.deepEqual(requests.map(({ method, path: p, body }) => ({ method, path: p, body })), [{
      method: 'POST',
      path: '/ai_video/b_platform/video/gen_script/v2/list',
      body: { source: 1 },
    }]);
    assert.equal(requests[0].headers['hbx-platform-type-header'], '1');
    assert.equal(requests[0].headers['hbx-platform-version-header'], '2');
  }));
});

test('script-result reuses an exact existing ID without any mutation endpoint', async () => {
  await withCookie(async (cookieFile) => withMockServer(async (request, res) => {
    json(res, listResponse());
  }, async (base, requests) => {
    const result = await runCli(['script-result', '--script-id', '986992'], { base, cookieFile });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json.status, 'completed');
    assert.equal(result.json.script_id, 986992);
    assert.equal(result.json.title, existingScript.script_title);
    assert.equal(result.json.body, existingScript.script_content);
    assert.equal(result.json.reused, true);
    assert.deepEqual(requests.map((request) => request.path), [
      '/ai_video/b_platform/video/gen_script/v2/list',
    ]);
  }));
});

test('script-result pauses for candidates and resumes only with exact server index', async () => {
  const candidateScript = {
    id: 123,
    status: 2,
    topic_title: '候选主题',
    candidate_count: 2,
    candidates: [
      { index: 4, script_title: '版本甲', script_content: '正文甲' },
      { index: 9, script_title: '版本乙', script_content: '正文乙' },
    ],
    version: '2.2',
  };
  await withCookie(async (cookieFile) => withMockServer(async (request, res) => {
    json(res, listResponse([candidateScript]));
  }, async (base, requests) => {
    const paused = await runCli(['script-result', '--script-id', '123'], { base, cookieFile });
    assert.equal(paused.code, 0, paused.stderr);
    assert.equal(paused.json.status, 'awaiting_user_choice');
    assert.deepEqual(paused.json.options.map((option) => option.candidate_index), [4, 9]);

    const selected = await runCli([
      'script-result', '--script-id', '123', '--candidate-index', '9',
    ], { base, cookieFile });
    assert.equal(selected.code, 0, selected.stderr);
    assert.equal(selected.json.status, 'completed');
    assert.equal(selected.json.candidate_index, 9);
    assert.equal(selected.json.body, '正文乙');
    assert.deepEqual(requests.map((request) => request.path), [
      '/ai_video/b_platform/video/gen_script/v2/list',
      '/ai_video/b_platform/video/gen_script/v2/list',
    ]);
  }));
});

test('script-result requires an ID before making a request', async () => {
  const result = await runCli(['script-result']);
  assert.notEqual(result.code, 0);
  assert.equal(result.json.status, 'failed');
  assert.match(result.json.error, /script-id/);
});

test('gen-script performs list and price preflight but never creates without exact confirmation', async () => {
  await withCookie(async (cookieFile) => withMockServer(async (request, res) => {
    if (request.path.endsWith('/list')) return json(res, listResponse());
    if (request.path.endsWith('/calculate_price')) return json(res, { errno: 0, data: priceData });
    assert.fail(`unexpected mutation endpoint: ${request.path}`);
  }, async (base, requests) => {
    const result = await runCli([
      'gen-script', '--title', '测试主题', '--supplement-content', '测试补充内容', '--words', '1000',
    ], { base, cookieFile });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json.status, 'awaiting_user_confirmation');
    assert.equal(result.json.confirmation.coin_total, 2);
    assert.equal(result.json.confirmation.will_replace_existing, true);
    assert.deepEqual(result.json.confirmation.required_args, [
      '--confirm-create', '--confirm-cost', '2', '--confirm-replace',
    ]);
    assert.deepEqual(requests.map((request) => request.path), [
      '/ai_video/b_platform/video/gen_script/v2/list',
      '/ai_video/b_platform/video/calculate_price',
    ]);
  }));
});

test('legacy outline is treated as reference script and resume uses the new flag', async () => {
  await withCookie(async (cookieFile) => withMockServer(async (request, res) => {
    if (request.path.endsWith('/list')) return json(res, listResponse([]));
    if (request.path.endsWith('/calculate_price')) return json(res, { errno: 0, data: {
      ...priceData,
      cost_breakdown: [{ benefits_id: 1012, cost: { coin_total: 0, quota: 0 } }],
      cost_total: { coin_total: 0, duration: 0, quota: 0 },
    } });
    assert.fail(`unexpected mutation endpoint: ${request.path}`);
  }, async (base, requests) => {
    const result = await runCli([
      'gen-script', '--title', '兼容主题', '--outline', '旧参考脚本', '--words', '1000',
    ], { base, cookieFile });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json.status, 'awaiting_user_confirmation');
    assert.deepEqual(result.json.resume.args.slice(0, 6), [
      '--title', '兼容主题', '--reference-script', '旧参考脚本', '--words', '1000',
    ]);
    assert.doesNotMatch(result.json.resume.args.join(' '), /--outline/);
    assert.match(result.stderr, /deprecated|弃用/i);
    assert.deepEqual(requests.map((request) => request.path), [
      '/ai_video/b_platform/video/gen_script/v2/list',
      '/ai_video/b_platform/video/calculate_price',
    ]);
  }));
});

test('a stale or wrong cost confirmation does not create', async () => {
  await withCookie(async (cookieFile) => withMockServer(async (request, res) => {
    if (request.path.endsWith('/list')) return json(res, listResponse());
    if (request.path.endsWith('/calculate_price')) return json(res, { errno: 0, data: priceData });
    assert.fail(`unexpected mutation endpoint: ${request.path}`);
  }, async (base, requests) => {
    const result = await runCli([
      'gen-script', '--title', '测试主题', '--words', '1000',
      '--confirm-create', '--confirm-cost', '1', '--confirm-replace',
    ], { base, cookieFile });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json.status, 'awaiting_user_confirmation');
    assert.deepEqual(result.json.missing_confirmations, ['--confirm-cost 2']);
    assert.equal(requests.some((request) => request.path.endsWith('/create')), false);
  }));
});

test('exact local-only confirmation creates with current body and polls only v2/list', async () => {
  await withCookie(async (cookieFile) => {
    let listCalls = 0;
    return withMockServer(async (request, res) => {
      if (request.path.endsWith('/calculate_price')) return json(res, { errno: 0, data: priceData });
      if (request.path.endsWith('/list')) {
        listCalls += 1;
        if (listCalls === 1) return json(res, listResponse([existingScript]));
        if (listCalls === 2) {
          return json(res, listResponse([{
            id: 2001,
            status: 1,
            topic_title: '测试主题',
            script_content: '',
            candidate_count: 0,
            version: '2.2',
          }]));
        }
        return json(res, listResponse([{
          id: 2001,
          status: 2,
          topic_title: '测试主题',
          script_title: '生成后的正式标题',
          script_content: '生成后的正文',
          candidate_count: 0,
          version: '2.2',
        }]));
      }
      if (request.path.endsWith('/create')) {
        assert.deepEqual(request.body, {
          source: 1,
          tasks: [{
            topic_title: '测试主题',
            topic_content: '测试补充内容',
            topic_content_origin: '',
            topic_content_source: 1,
            topic_category: '',
            word_count: 1000,
            ext_content: '',
            reference_script: '',
          }],
          cost: priceData,
          version: '2.2',
        });
        return json(res, { errno: 0, data: null });
      }
      assert.fail(`unexpected endpoint: ${request.path}`);
    }, async (base, requests) => {
      const result = await runCli([
        'gen-script', '--title', '测试主题', '--supplement-content', '测试补充内容', '--words', '1000',
        '--confirm-create', '--confirm-cost', '2', '--confirm-replace', '--wait', '2',
      ], { base, cookieFile });
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.json.status, 'completed');
      assert.equal(result.json.script_id, 2001);
      assert.equal(result.json.title, '生成后的正式标题');
      assert.equal(result.json.body, '生成后的正文');
      assert.equal(result.json.reused, false);
      assert.deepEqual(requests.map((request) => request.path), [
        '/ai_video/b_platform/video/gen_script/v2/list',
        '/ai_video/b_platform/video/calculate_price',
        '/ai_video/b_platform/video/gen_script/v2/create',
        '/ai_video/b_platform/video/gen_script/v2/list',
        '/ai_video/b_platform/video/gen_script/v2/list',
      ]);
      assert.equal(requests.some((request) => request.path.includes('/v3/')), false);
    });
  });
});

test('created processing script keeps its ID and a read-only resume after poll timeout', async () => {
  let listCalls = 0;
  await withCookie(async (cookieFile) => withMockServer(async (request, res) => {
    if (request.path.endsWith('/calculate_price')) return json(res, { errno: 0, data: priceData });
    if (request.path.endsWith('/create')) return json(res, { errno: 0, data: null });
    if (request.path.endsWith('/list')) {
      listCalls += 1;
      return json(res, listResponse(listCalls === 1 ? [] : [{
        id: 3001,
        status: 1,
        topic_title: '慢任务',
        script_content: '',
        candidate_count: 0,
        version: '2.2',
      }]));
    }
    assert.fail(`unexpected endpoint: ${request.path}`);
  }, async (base) => {
    const result = await runCli([
      'gen-script', '--title', '慢任务', '--words', '1000',
      '--confirm-create', '--confirm-cost', '2', '--wait', '0.03',
    ], { base, cookieFile });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json.status, 'processing');
    assert.equal(result.json.script_id, 3001);
    assert.deepEqual(result.json.resume, { command: 'script-result', script_id: 3001 });
  }));
});

test('multiple new scripts with the same topic fail closed instead of guessing one', async () => {
  await withCookie(async (cookieFile) => {
    let listCalls = 0;
    return withMockServer(async (request, res) => {
      if (request.path.endsWith('/calculate_price')) return json(res, { errno: 0, data: priceData });
      if (request.path.endsWith('/create')) return json(res, { errno: 0, data: null });
      if (request.path.endsWith('/list')) {
        listCalls += 1;
        if (listCalls === 1) return json(res, listResponse([]));
        return json(res, listResponse([
          { id: 4001, status: 2, topic_title: '同名任务', script_title: '甲', script_content: '正文甲' },
          { id: 4002, status: 2, topic_title: '同名任务', script_title: '乙', script_content: '正文乙' },
        ]));
      }
      assert.fail(`unexpected endpoint: ${request.path}`);
    }, async (base) => {
      const result = await runCli([
        'gen-script', '--title', '同名任务', '--words', '1000',
        '--confirm-create', '--confirm-cost', '2', '--wait', '0.03',
      ], { base, cookieFile });
      assert.notEqual(result.code, 0);
      assert.equal(result.json.status, 'protocol_error');
      assert.match(result.json.error, /ambiguous/i);
      assert.equal('body' in result.json, false);
    });
  });
});
