import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  SCRIPT_SOURCE,
  assertUniqueTaskFingerprints,
  buildCreateBody,
  buildPriceBody,
  buildScriptTask,
  buildTaskFingerprint,
  normalizePriceData,
  partitionPriceData,
  sanitizeBusinessSummary,
} from '../baidu-yijing-protocol.mjs';

const baseCost = (coinTotal, duration = 0, quota = 0) => ({
  benefits_id: 1012,
  cost: { coin_total: coinTotal, duration, quota },
  fee_attribute: { word_count: 1000 },
});

test('Excel task fields use supplementContent for topic_content and referenceScript for reference_script', () => {
  const task = buildScriptTask({
    title: '  主题  ',
    supplementContent: '  Excel补充\n ',
    referenceScript: '\tDeepSeek大纲\n',
    extContent: '  其他要求  ',
    words: 1000,
  });
  assert.equal(task.topic_title, '主题');
  assert.equal(task.topic_content, '  Excel补充\n ');
  assert.equal(task.reference_script, '\tDeepSeek大纲\n');
  assert.equal(task.ext_content, '  其他要求  ');
  assert.equal(buildScriptTask({ title: '主题', outline: '  旧大纲\n ', words: 1000 }).reference_script, '  旧大纲\n ');
});

test('optional text limits use original string length rather than trimmed length', () => {
  assert.throws(() => buildScriptTask({
    title: '主题',
    supplementContent: `${'a'.repeat(500)} `,
    words: 1000,
  }), /supplementContent.*500/);
  assert.throws(() => buildScriptTask({
    title: '主题',
    referenceScript: `${'a'.repeat(3000)} `,
    words: 1000,
  }), /referenceScript.*3000/);
  assert.throws(() => buildScriptTask({
    title: '主题',
    extContent: `${'a'.repeat(100)} `,
    words: 1000,
  }), /extContent.*100/);
});

test('legacy outline is only a reference-script alias and conflicts fail closed', () => {
  assert.equal(buildScriptTask({
    title: '主题',
    outline: '旧大纲',
    words: 1000,
  }).reference_script, '旧大纲');
  assert.equal(buildScriptTask({
    title: '主题',
    outline: '同一份参考',
    referenceScript: '同一份参考',
    words: 1000,
  }).reference_script, '同一份参考');
  assert.throws(() => buildScriptTask({
    title: '主题',
    outline: '旧大纲',
    referenceScript: '新参考',
    words: 1000,
  }), /outline.*referenceScript|referenceScript.*outline/i);
});

test('all Excel protocol field limits and word-count bounds are enforced', () => {
  assert.throws(() => buildScriptTask({ title: 'a'.repeat(51), words: 1000 }), /title.*50/);
  assert.throws(() => buildScriptTask({ title: '主题', supplementContent: 'a'.repeat(501), words: 1000 }), /supplementContent.*500/);
  assert.throws(() => buildScriptTask({ title: '主题', referenceScript: 'a'.repeat(3001), words: 1000 }), /referenceScript.*3000/);
  assert.throws(() => buildScriptTask({ title: '主题', extContent: 'a'.repeat(101), words: 1000 }), /extContent.*100/);
  assert.throws(() => buildScriptTask({ title: '主题', words: 499 }), /words.*between/);
  assert.throws(() => buildScriptTask({ title: '主题', words: 3001 }), /words.*between/);
});

test('Excel source is 4, supports 150 benefits, and does not add standalone version', () => {
  assert.equal(SCRIPT_SOURCE.EXCEL_SEPARATE_ENTRANCE, 4);
  assert.equal(buildPriceBody({ wordCount: 1000, taskCount: 150 }).benefits.length, 150);
  assert.throws(() => buildPriceBody({ wordCount: 1000, taskCount: 151 }), /taskCount.*between 1 and 150/);

  const task = buildScriptTask({ title: '批量主题', supplementContent: '', words: 1000 });
  const cost = {
    cost_breakdown: [baseCost(2)],
    cost_total: { coin_total: 2, duration: 0, quota: 0 },
  };
  assert.deepEqual(buildCreateBody({ source: SCRIPT_SOURCE.EXCEL_SEPARATE_ENTRANCE, tasks: [task], cost }), {
    source: 4,
    tasks: [task],
    cost,
  });
  assert.equal(buildCreateBody({ source: 1, tasks: [task], cost }).version, '2.2');
});

test('normalizePriceData keeps only the safe price whitelist and strips transport metadata', () => {
  const priceData = {
    logid: 'do-not-copy',
    time: 123,
    url: 'https://temporary.invalid/quote',
    cost_breakdown: [{
      benefits_id: 1012,
      benefit_id: 1012,
      fee_attribute: { word_count: 1000, quantity: 2, url: 'https://temporary.invalid/fee' },
      cost: { coin_total: 2, duration: 0, quota: 0, logid: 'do-not-copy' },
      unknown: 'do-not-copy',
    }],
    cost_total: { coin_total: 2, duration: 0, quota: 0, time: 123, url: 'https://temporary.invalid/total' },
  };
  assert.deepEqual(normalizePriceData(priceData), {
    cost_breakdown: [{
      benefits_id: 1012,
      benefit_id: 1012,
      fee_attribute: { word_count: 1000, quantity: 2 },
      cost: { coin_total: 2, duration: 0, quota: 0 },
    }],
    cost_total: { coin_total: 2, duration: 0, quota: 0 },
  });
  assert.throws(() => normalizePriceData({
    cost_breakdown: [{ ...baseCost(1), fee_attribute: { word_count: 1000, quantity: -1 } }],
    cost_total: { coin_total: 1, duration: 0, quota: 0 },
  }), /quantity.*non-negative/);
  for (const invalid of [
    { coin_total: -1, duration: 0, quota: 0 },
    { coin_total: Number.NaN, duration: 0, quota: 0 },
    { coin_total: Number.POSITIVE_INFINITY, duration: 0, quota: 0 },
    { coin_total: 1, duration: -1, quota: 0 },
    { coin_total: 1, duration: 0, quota: '0' },
  ]) {
    assert.throws(() => normalizePriceData({
      cost_breakdown: [{ ...baseCost(1), cost: invalid }],
      cost_total: { coin_total: 1, duration: 0, quota: 0 },
    }), /finite|non-negative|number/);
  }
});

test('partitionPriceData slices breakdowns in order and recomputes each batch total', () => {
  const priceData = {
    cost_breakdown: [baseCost(2, 1, 0), baseCost(3, 2, 1), baseCost(5, 4, 2)],
    cost_total: { coin_total: 10, duration: 7, quota: 3 },
  };
  assert.deepEqual(partitionPriceData(priceData, [1, 2]), [
    {
      cost_breakdown: [baseCost(2, 1, 0)],
      cost_total: { coin_total: 2, duration: 1, quota: 0 },
    },
    {
      cost_breakdown: [baseCost(3, 2, 1), baseCost(5, 4, 2)],
      cost_total: { coin_total: 8, duration: 6, quota: 3 },
    },
  ]);
  assert.throws(() => partitionPriceData(priceData, [2]), /breakdown|batch/i);
  assert.throws(() => partitionPriceData(priceData, [1, 3]), /breakdown|batch/i);
});

test('task fingerprints normalize edge whitespace and newlines without collapsing distinct references', () => {
  const fingerprint = buildTaskFingerprint({
    title: '  主题\r\n',
    supplementContent: '补充\r内容',
    referenceScript: '参考\r\n大纲  ',
  });
  const expected = createHash('sha256')
    .update(JSON.stringify(['主题', '补充\n内容', '参考\n大纲']))
    .digest('hex');
  assert.equal(fingerprint, expected);

  const first = { title: '主题', supplementContent: '补充', referenceScript: '参考甲' };
  const second = { title: '主题', supplementContent: '补充', referenceScript: '参考乙' };
  assert.notEqual(buildTaskFingerprint(first), buildTaskFingerprint(second));
  assert.equal(
    buildTaskFingerprint({ title: 'Café', supplementContent: '补充', referenceScript: '参考' }),
    buildTaskFingerprint({ title: 'Cafe\u0301', supplementContent: '补充', referenceScript: '参考' }),
    'NFC-equivalent text must have the same cross-language fingerprint',
  );
  assert.throws(() => assertUniqueTaskFingerprints([first, { ...first }]), /duplicate|重复/i);
  assert.deepEqual(assertUniqueTaskFingerprints([first, second]), [
    buildTaskFingerprint(first),
    buildTaskFingerprint(second),
  ]);
});

test('business summaries keep allow-listed fields and remove credentials, headers, URLs, and server times', () => {
  assert.deepEqual(sanitizeBusinessSummary({
    id: 7,
    status: 2,
    topic_title: '主题',
    topic_content: '补充',
    reference_script: '参考',
    script_title: '标题',
    script_content: '正文',
    candidate_count: 0,
    created_at: '2026-08-14T22:00:00+08:00',
    url: 'https://temporary.invalid/object',
    token: 'do-not-copy',
    request_headers: { authorization: 'do-not-copy' },
    signature: 'do-not-copy',
  }), {
    id: 7,
    status: 2,
    topic_title: '主题',
    topic_content: '补充',
    reference_script: '参考',
    script_title: '标题',
    script_content: '正文',
    candidate_count: 0,
  });
});
