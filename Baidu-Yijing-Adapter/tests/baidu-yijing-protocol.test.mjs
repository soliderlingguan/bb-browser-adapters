import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SCRIPT_ENDPOINTS,
  SCRIPT_SOURCE,
  SCRIPT_STATUS,
  buildCreateBody,
  buildCreateConfirmation,
  buildPriceBody,
  buildScriptTask,
  classifyScript,
  isCreateConfirmed,
  resolveScriptResult,
  summarizeScripts,
} from '../baidu-yijing-protocol.mjs';

test('current v2 endpoint and status constants match the yijing bundle', () => {
  assert.deepEqual(SCRIPT_ENDPOINTS, {
    calculatePrice: '/ai_video/b_platform/video/calculate_price',
    create: '/ai_video/b_platform/video/gen_script/v2/create',
    refresh: '/ai_video/b_platform/video/gen_script/v2/refresh',
    list: '/ai_video/b_platform/video/gen_script/v2/list',
    update: '/ai_video/b_platform/video/gen_script/v2/update',
    parseExcel: '/ai_video/b_platform/video/gen_script/v2/parse_excel',
    batchRefresh: '/ai_video/b_platform/video/gen_script/v2/batch_refresh',
    candidateSelect: '/ai_video/b_platform/video/gen_script/v2/candidate/select',
  });
  assert.equal(SCRIPT_SOURCE.EXCEL_SEPARATE_ENTRANCE, 4);
  assert.deepEqual(SCRIPT_STATUS, {
    PROCESSING: 1,
    SUCCESS: 2,
    FAILED: 3,
    TIMEOUT: 4,
    WAITING: 5,
  });
});

test('buildScriptTask maps supplement content to topic_content and legacy outline to reference_script', () => {
  assert.deepEqual(buildScriptTask({
    title: '秋天树叶为什么会变色',
    supplementContent: '补充：从叶绿素分解切入',
    outline: '参考：按时间顺序解释',
    words: 1000,
  }), {
    topic_title: '秋天树叶为什么会变色',
    topic_content: '补充：从叶绿素分解切入',
    topic_content_origin: '',
    topic_content_source: 1,
    topic_category: '',
    word_count: 1000,
    ext_content: '',
    reference_script: '参考：按时间顺序解释',
  });
});

test('buildPriceBody repeats benefit 1012 for every task', () => {
  assert.deepEqual(buildPriceBody({ wordCount: 1000, taskCount: 2 }), {
    benefits: [
      { benefits_id: 1012, fee_attribute: { word_count: 1000 } },
      { benefits_id: 1012, fee_attribute: { word_count: 1000 } },
    ],
  });
});

test('single standalone create preserves complete cost and requests candidate version 2.2', () => {
  const task = buildScriptTask({ title: '测试主题', outline: '', words: 1000 });
  const cost = {
    cost_breakdown: [{ benefits_id: 1012, cost: { coin_total: 2, quota: 0 } }],
    cost_total: { coin_total: 2, duration: 0, quota: 0 },
  };
  assert.deepEqual(buildCreateBody({ source: 1, tasks: [task], cost }), {
    source: 1,
    tasks: [task],
    cost,
    version: '2.2',
  });
});

test('classifyScript handles all current states and rejects unknown old magic values', () => {
  assert.equal(classifyScript({ status: 1 }).kind, 'processing');
  assert.equal(classifyScript({ status: 5 }).kind, 'processing');
  assert.equal(classifyScript({ status: 2 }).kind, 'completed');
  assert.equal(classifyScript({ status: 3 }).kind, 'failed');
  assert.equal(classifyScript({ status: 4 }).kind, 'timeout');
  assert.equal(classifyScript({ status: 12 }).kind, 'protocol_error');
  assert.equal(classifyScript(null).kind, 'not_found');
});

test('resolveScriptResult returns a normal successful script without inventing gen_task_id', () => {
  const result = resolveScriptResult({
    id: 986992,
    status: 2,
    script_title: '正式标题',
    script_content: '正式正文',
    topic_title: '输入主题',
    version: '2.1',
  });
  assert.deepEqual(result, {
    status: 'completed',
    script_id: 986992,
    task_status: 2,
    title: '正式标题',
    body: '正式正文',
    version: '2.1',
    reused: true,
  });
  assert.equal('gen_task_id' in result, false);
});

test('candidate scripts pause until an exact server candidate index is supplied', () => {
  const script = {
    id: 123,
    status: 2,
    topic_title: '候选主题',
    candidate_count: 2,
    selected_index: 0,
    version: '2.2',
    candidates: [
      { index: 4, script_title: '版本甲', script_content: '正文甲' },
      { index: 9, script_title: '版本乙', script_content: '正文乙' },
    ],
  };
  const paused = resolveScriptResult(script);
  assert.equal(paused.status, 'awaiting_user_choice');
  assert.equal(paused.script_id, 123);
  assert.deepEqual(paused.options.map((option) => option.candidate_index), [4, 9]);
  assert.equal(paused.resume.command, 'script-result');

  const selected = resolveScriptResult(script, { candidateIndex: 9 });
  assert.equal(selected.status, 'completed');
  assert.equal(selected.candidate_index, 9);
  assert.equal(selected.title, '版本乙');
  assert.equal(selected.body, '正文乙');

  const invalid = resolveScriptResult(script, { candidateIndex: 1 });
  assert.equal(invalid.status, 'invalid_candidate');
  assert.deepEqual(invalid.available_candidate_indexes, [4, 9]);

  const incomplete = resolveScriptResult({
    ...script,
    candidates: [script.candidates[0]],
  });
  assert.equal(incomplete.status, 'protocol_error');
  assert.match(incomplete.error, /candidate_count/);
});

test('summarizeScripts excludes full bodies but preserves identifiers and state', () => {
  assert.deepEqual(summarizeScripts([{
    id: 986992,
    status: 2,
    script_title: '正式标题',
    topic_title: '主题',
    script_content: '12345',
    candidate_count: 0,
    version: '2.1',
  }]), [{
    id: 986992,
    status: 2,
    status_kind: 'completed',
    script_title: '正式标题',
    topic_title: '主题',
    script_length: 5,
    candidate_count: 0,
    version: '2.1',
  }]);
});

test('create confirmation requires exact charge and replacement acknowledgements', () => {
  const confirmation = buildCreateConfirmation({
    priceData: {
      cost_total: { coin_total: 2, duration: 0, quota: 0 },
      cost_breakdown: [],
    },
    existingScripts: [{ id: 986992, status: 2, script_title: '已有脚本' }],
  });
  assert.equal(confirmation.coin_total, 2);
  assert.equal(confirmation.will_replace_existing, true);
  assert.deepEqual(confirmation.required_args, [
    '--confirm-create',
    '--confirm-cost',
    '2',
    '--confirm-replace',
  ]);

  assert.equal(isCreateConfirmed(confirmation, {}).ok, false);
  assert.equal(isCreateConfirmed(confirmation, {
    confirmCreate: true,
    confirmCost: 1,
    confirmReplace: true,
  }).ok, false);
  assert.deepEqual(isCreateConfirmed(confirmation, {
    confirmCreate: true,
    confirmCost: 2,
    confirmReplace: true,
  }), { ok: true, missing: [] });
});

test('malformed or negative price totals fail closed before confirmation', () => {
  assert.throws(() => buildCreateConfirmation({
    priceData: { cost_total: { coin_total: 'unknown', quota: 0 } },
  }), /coin_total/);
  assert.throws(() => buildCreateConfirmation({
    priceData: { cost_total: { coin_total: -1, quota: 0 } },
  }), /coin_total/);
});
