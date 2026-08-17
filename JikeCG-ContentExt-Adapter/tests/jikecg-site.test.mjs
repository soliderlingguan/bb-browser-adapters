import test from 'node:test';
import assert from 'node:assert/strict';

import {
  JIKECG_ENDPOINTS,
  JIKECG_ROUTES,
  buildJikecgRequest,
  normalizeJikecgStatus,
  sanitizeJikecgData,
  summarizeJikecgResponse,
} from '../jikecg-site.mjs';

test('JikeCG routes describe the observed content extraction shell', () => {
  assert.equal(JIKECG_ROUTES.find((route) => route.id === 'content-ext')?.url, 'https://jikecg.com/home/contentExt');
  assert.ok(JIKECG_ROUTES.some((route) => route.id === 'extract-logs'));
});

test('JikeCG request builders map observed methods, query, and body', () => {
  assert.deepEqual(buildJikecgRequest('capability'), {
    method: 'GET',
    endpoint: JIKECG_ENDPOINTS.capability,
    query: { functionCode: 'contentExt' },
    safety: 'R1',
  });
  assert.deepEqual(buildJikecgRequest('logs', { page: '2', size: '20', kw: 'demo', mode: '2' }), {
    method: 'GET',
    endpoint: JIKECG_ENDPOINTS.logs,
    query: { kw: 'demo', page: 2, size: 20, mode: 2 },
    safety: 'R1',
  });
  assert.deepEqual(buildJikecgRequest('submit-url', { url: 'prefix https://example.test/video' }), {
    method: 'POST',
    endpoint: JIKECG_ENDPOINTS.submitUrl,
    body: { url: 'https://example.test/video' },
    safety: 'W2',
  });
  assert.throws(() => buildJikecgRequest('logs', { page: '0' }), /page/);
  assert.throws(() => buildJikecgRequest('detail', { id: 'not-an-id' }), /id/);
});

test('JikeCG status mapping preserves observed phases and unknown values', () => {
  assert.equal(normalizeJikecgStatus(0), 'processing');
  assert.equal(normalizeJikecgStatus(1), 'succeeded');
  assert.equal(normalizeJikecgStatus(2), 'failed');
  assert.equal(normalizeJikecgStatus(3), 'processing');
  assert.equal(normalizeJikecgStatus(4), 'processing');
  assert.equal(normalizeJikecgStatus(99), 'unknown');
});

test('JikeCG sanitization removes account identifiers, URLs, and secrets', () => {
  assert.deepEqual(sanitizeJikecgData('log', {
    id: 7,
    userId: 10830,
    url: 'https://temporary.example/video?token=secret',
    mode: 1,
    status: 1,
    content: '正文 https://source.example/video',
    srtUrl: 'https://temporary.example/subtitle.srt',
    cookie: 'must-not-leak',
    token: 'must-not-leak',
  }), {
    id: 7,
    mode: 1,
    status: 1,
    state: 'succeeded',
    has_source_url: true,
    has_content: true,
    has_srt: true,
  });
});

test('JikeCG summaries normalize null lists and preserve total count', () => {
  assert.deepEqual(summarizeJikecgResponse('logs', {
    code: 200,
    data: { list: null, total: 43 },
  }), { count: 43, items: [], has_more: true });
  assert.deepEqual(summarizeJikecgResponse('detail', {
    code: 200,
    data: {
      id: 7,
      mode: 2,
      status: 0,
      content: 'line 1\nline 2',
      srtUrl: 'https://temporary.example/subtitle.srt',
    },
  }), {
    id: 7,
    mode: 2,
    status: 0,
    state: 'processing',
    has_source_url: false,
    has_content: true,
    has_srt: true,
    content: 'line 1\nline 2',
  });
});

test('JikeCG detail content redacts credential-like text', () => {
  const detail = summarizeJikecgResponse('detail', {
    code: 200,
    data: {
      id: 7,
      status: 1,
      content: 'token=secret-value authorization: bearer-value signature=abc',
    },
  });
  assert.equal(detail.content.includes('secret-value'), false);
  assert.equal(detail.content.includes('bearer-value'), false);
  assert.equal(detail.content.includes('abc'), false);
});
