import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  calculateScriptPrice,
  fetchVoiceLists,
  listGeneratedScripts,
  postJson,
  postWithoutJsonBody,
  resetBaiduYijingDependencies,
  resolveTtsOptions,
  setBaiduYijingDependencies,
  synthesizeTts,
} from '../baidu-yijing.mjs';

function response(payload, status = 200, headers = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    async text() {
      return body;
    },
  };
}

function validMp3() {
  return Buffer.concat([Buffer.from('ID3'), Buffer.alloc(1021, 7)]);
}

function fakeSocketClass({ audio = validMp3(), failAttempts = 0, onStart } = {}) {
  return class FakeWebSocket extends EventEmitter {
    static attempts = 0;

    constructor(url, protocols, options) {
      super();
      this.url = url;
      this.protocols = protocols;
      this.options = options;
      queueMicrotask(() => this.emit('open'));
    }

    send(payload) {
      const attempt = ++this.constructor.attempts;
      onStart?.(JSON.parse(String(payload)), attempt);
      queueMicrotask(() => {
        if (attempt <= failAttempts) {
          this.emit('error', new Error('fixture Cookie=fixture-cookie https://fixture.invalid/path?sign=fixture-sign'));
          return;
        }
        this.emit('message', audio, true);
        this.emit('close');
      });
    }

    close() {}
  };
}

async function withTempDir(callback) {
  const dir = await mkdtemp(path.join(tmpdir(), 'yijing-tts-'));
  try {
    return await callback(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

afterEach(() => {
  resetBaiduYijingDependencies();
});

test('HTTP helpers and read-only API functions accept injected mocks', async () => {
  const calls = [];
  const injectedPostJson = async (endpoint, body) => {
    calls.push({ endpoint, body });
    if (endpoint.endsWith('/list')) return { data: { scripts: [{ id: 1 }] } };
    if (endpoint.endsWith('/calculate_price')) return {
      data: {
        cost_breakdown: [
          { benefits_id: 1012, cost: { coin_total: 2, quota: 0 } },
          { benefits_id: 1012, cost: { coin_total: 2, quota: 0 } },
        ],
        cost_total: { coin_total: 4, quota: 0, duration: 0 },
      },
    };
    return { data: { list: [{ id: 9, tts_mid: 'fixture-voice' }] } };
  };
  setBaiduYijingDependencies({ postJson: injectedPostJson });

  assert.deepEqual(await listGeneratedScripts(4), [{ id: 1 }]);
  assert.equal((await calculateScriptPrice(1000, 2)).cost_total.coin_total, 4);
  assert.deepEqual(await fetchVoiceLists(), [{ id: 9, tts_mid: 'fixture-voice' }]);
  assert.deepEqual(calls.slice(0, 2), [
    { endpoint: '/ai_video/b_platform/video/gen_script/v2/list', body: { source: 4 } },
    {
      endpoint: '/ai_video/b_platform/video/calculate_price',
      body: { benefits: [
        { benefits_id: 1012, fee_attribute: { word_count: 1000 } },
        { benefits_id: 1012, fee_attribute: { word_count: 1000 } },
      ] },
    },
  ]);

  const noBody = await new Promise((resolve, reject) => {
    const fetchImpl = async (url, init) => {
      try {
        resolve({ url: String(url), init });
        return response({ errno: 0, data: { ok: true } });
      } catch (error) {
        reject(error);
        throw error;
      }
    };
    postWithoutJsonBody('/fixture/no-body', undefined, {}, { fetchImpl }).catch(reject);
  });
  assert.match(noBody.url, /\/fixture\/no-body\?/);
  assert.equal(noBody.init.body, undefined);
});

test('source=4 list treats the live empty-state scripts:null as an empty list', async () => {
  setBaiduYijingDependencies({ postJson: async () => ({ data: { scripts: null } }) });
  assert.deepEqual(await listGeneratedScripts(4), []);
});

test('HTTP errors expose only a safe endpoint and status', async () => {
  let error;
  try {
    await postJson(
      '/fixture/private?sign=fixture-sign&token=fixture-token',
      { value: 'fixture' },
      {},
      {
        fetchImpl: async () => response(
          'raw response Cookie=fixture-cookie Authorization: Bearer fixture-bearer',
          500,
        ),
      },
    );
    assert.fail('expected HTTP failure');
  } catch (caught) {
    error = caught;
  }
  assert.match(error.message, /HTTP 500/);
  assert.match(error.message, /\/fixture\/private/);
  assert.doesNotMatch(error.message, /fixture-sign|fixture-token|fixture-cookie|fixture-bearer|raw response/);
  assert.doesNotMatch(error.message, /\?/);
});

test('application errno failures are classified as confirmed API rejections without an envelope', async () => {
  let error;
  try {
    await postJson('/fixture/create', {}, {}, {
      fetchImpl: async () => response({ errno: 10, errmsg: '价格信息不对', data: { secret: 'do-not-attach' } }),
    });
    assert.fail('expected application rejection');
  } catch (caught) { error = caught; }
  assert.equal(error.apiRejected, true);
  assert.equal(error.errno, 10);
  assert.equal(error.endpoint, '/fixture/create');
  assert.match(error.message, /价格信息不对/);
  assert.doesNotMatch(JSON.stringify(error), /do-not-attach/);
});

test('transport failures carry an explicit retriable marker', async () => {
  let error;
  try {
    await postJson('/fixture/network', {}, {}, {
      fetchImpl: async () => {
        throw new Error('fixture network unavailable');
      },
    });
    assert.fail('expected transport failure');
  } catch (caught) {
    error = caught;
  }
  assert.equal(error.retriable, true);
});

test('direct TTS options fill every protocol default', async () => {
  const options = await resolveTtsOptions({ text: 'fixture正文' });
  assert.equal(options.per, 7007);
  assert.equal(options.pdt, 10159);
  assert.equal(options.spd, 5);
  assert.equal(options.pit, 5);
  assert.equal(options.vol, 5);
  assert.equal(options.mid, 'randahuangzhixiang');
});

test('TTS escapes XML, writes atomically, validates MP3, and returns SHA-256', async () => {
  await withTempDir(async (dir) => {
    const output = path.join(dir, '001-fixture.mp3');
    let startMessage;
    const FakeWebSocket = fakeSocketClass({ onStart: (message) => { startMessage = message; } });
    const result = await synthesizeTts({
      text: '&<>"\'',
      mid: 'fixture-voice',
      output,
      postJson: async (endpoint) => {
        assert.equal(endpoint, '/ai_anchor/tts/check_auth');
        return { data: { auth: 'fixture-auth' } };
      },
      WebSocket: FakeWebSocket,
    });

    assert.equal(startMessage.data.tex, '<speak>&amp;&lt;&gt;&quot;&apos;</speak>');
    assert.equal(result.status, 'completed');
    assert.equal(result.path, output);
    assert.equal(result.bytes, (await stat(output)).size);
    assert.equal(result.sha256, createHash('sha256').update(await readFile(output)).digest('hex'));
    assert.equal('auth' in result, false);
    await assert.rejects(access(`${output}.part`));
  });
});

test('TTS retries the same item at most once after a transport failure', async () => {
  await withTempDir(async (dir) => {
    const output = path.join(dir, 'retry.mp3');
    const FakeWebSocket = fakeSocketClass({ failAttempts: 1 });
    const result = await synthesizeTts({
      text: 'fixture正文',
      mid: 'fixture-voice',
      output,
      postJson: async () => ({ data: { auth: 'fixture-auth' } }),
      WebSocket: FakeWebSocket,
    });
    assert.equal(FakeWebSocket.attempts, 2);
    assert.equal(result.status, 'completed');
  });
});

test('TTS rejects invalid or undersized audio and cleans the part file', async () => {
  await withTempDir(async (dir) => {
    const output = path.join(dir, 'invalid.mp3');
    const FakeWebSocket = fakeSocketClass({ audio: Buffer.from('not-an-mp3') });
    await assert.rejects(synthesizeTts({
      text: 'fixture正文',
      mid: 'fixture-voice',
      output,
      postJson: async () => ({ data: { auth: 'fixture-auth' } }),
      WebSocket: FakeWebSocket,
    }), /MP3|audio/i);
    assert.equal(FakeWebSocket.attempts, 1);
    await assert.rejects(access(`${output}.part`));
    await assert.rejects(access(output));
  });
});

test('check_auth network errors marked retriable retry once before opening WebSocket', async () => {
  await withTempDir(async (dir) => {
    const output = path.join(dir, 'auth-retry.mp3');
    let authCalls = 0;
    const FakeWebSocket = fakeSocketClass();
    const result = await synthesizeTts({
      text: 'fixture正文',
      output,
      postJson: async () => {
        authCalls += 1;
        if (authCalls === 1) {
          const error = new Error('fixture network unavailable');
          error.retriable = true;
          throw error;
        }
        return { data: { auth: 'fixture-auth' } };
      },
      WebSocket: FakeWebSocket,
    });
    assert.equal(authCalls, 2);
    assert.equal(FakeWebSocket.attempts, 1);
    assert.equal(result.bytes, 1024);
  });
});

test('voice-id and mid are mutually exclusive before any request', async () => {
  let called = false;
  await assert.rejects(synthesizeTts({
    text: 'fixture正文',
    voiceId: 9,
    mid: 'fixture-voice',
    postJson: async () => {
      called = true;
      return { data: { auth: 'fixture-auth' } };
    },
    WebSocket: fakeSocketClass(),
  }), /mutually exclusive|互斥/i);
  assert.equal(called, false);
});
