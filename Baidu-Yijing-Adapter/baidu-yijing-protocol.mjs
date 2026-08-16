import { createHash } from 'node:crypto';

export const SCRIPT_ENDPOINTS = Object.freeze({
  calculatePrice: '/ai_video/b_platform/video/calculate_price',
  create: '/ai_video/b_platform/video/gen_script/v2/create',
  refresh: '/ai_video/b_platform/video/gen_script/v2/refresh',
  list: '/ai_video/b_platform/video/gen_script/v2/list',
  update: '/ai_video/b_platform/video/gen_script/v2/update',
  parseExcel: '/ai_video/b_platform/video/gen_script/v2/parse_excel',
  batchRefresh: '/ai_video/b_platform/video/gen_script/v2/batch_refresh',
  candidateSelect: '/ai_video/b_platform/video/gen_script/v2/candidate/select',
});

export const SCRIPT_STATUS = Object.freeze({
  PROCESSING: 1,
  SUCCESS: 2,
  FAILED: 3,
  TIMEOUT: 4,
  WAITING: 5,
});

export const SCRIPT_SOURCE = Object.freeze({
  SEPARATE_ENTRANCE: 1,
  CUSTOM_MAKE: 2,
  LIVE_CLIP: 3,
  EXCEL_SEPARATE_ENTRANCE: 4,
});

export const SCRIPT_LIMITS = Object.freeze({
  minWordCount: 500,
  maxWordCount: 3000,
  maxTitleLength: 50,
  maxSupplementContentLength: 500,
  maxReferenceScriptLength: 3000,
  maxExtContentLength: 100,
  maxTaskCount: 150,
});

const BENEFIT_ID = 1012;
const MIN_WORD_COUNT = SCRIPT_LIMITS.minWordCount;
const MAX_WORD_COUNT = SCRIPT_LIMITS.maxWordCount;
const MAX_TITLE_LENGTH = SCRIPT_LIMITS.maxTitleLength;
const MAX_SUPPLEMENT_CONTENT_LENGTH = SCRIPT_LIMITS.maxSupplementContentLength;
const MAX_REFERENCE_SCRIPT_LENGTH = SCRIPT_LIMITS.maxReferenceScriptLength;
const MAX_EXT_CONTENT_LENGTH = SCRIPT_LIMITS.maxExtContentLength;
const MAX_TASK_COUNT = SCRIPT_LIMITS.maxTaskCount;

function asString(value) {
  return value == null ? '' : String(value);
}

function asFiniteInteger(value, name) {
  const number = Number(value);
  if (!Number.isInteger(number)) throw new TypeError(`${name} must be an integer`);
  return number;
}

function validateText(value, name, { required = false, maxLength = Infinity } = {}) {
  const text = asString(value).trim();
  if (required && !text) throw new TypeError(`${name} is required`);
  if (text.length > maxLength) throw new RangeError(`${name} exceeds ${maxLength} characters`);
  return text;
}

function validateRawOptionalText(value, name, { required = false, maxLength = Infinity } = {}) {
  const text = asString(value);
  if (required && !text.trim()) throw new TypeError(`${name} is required`);
  if (text.length > maxLength) throw new RangeError(`${name} exceeds ${maxLength} characters`);
  return text.trim() ? text : '';
}

export function buildScriptTask({
  title,
  supplementContent = '',
  words = 1000,
  extContent = '',
  otherRequirements,
  referenceScript = '',
  outline,
  topicCategory = '',
} = {}) {
  const topicTitle = validateText(title, 'title', { required: true, maxLength: MAX_TITLE_LENGTH });
  const topicContent = validateRawOptionalText(supplementContent, 'supplementContent', {
    maxLength: MAX_SUPPLEMENT_CONTENT_LENGTH,
  });
  const legacyReference = validateRawOptionalText(outline, 'outline', { maxLength: MAX_REFERENCE_SCRIPT_LENGTH });
  const explicitReference = validateRawOptionalText(referenceScript, 'referenceScript', {
    maxLength: MAX_REFERENCE_SCRIPT_LENGTH,
  });
  if (legacyReference && explicitReference && legacyReference !== explicitReference) {
    throw new TypeError('outline and referenceScript must match when both are provided');
  }
  const wordCount = asFiniteInteger(words, 'words');
  if (wordCount < MIN_WORD_COUNT || wordCount > MAX_WORD_COUNT) {
    throw new RangeError(`words must be between ${MIN_WORD_COUNT} and ${MAX_WORD_COUNT}`);
  }
  const otherContent = otherRequirements == null ? extContent : otherRequirements;
  return {
    topic_title: topicTitle,
    topic_content: topicContent,
    topic_content_origin: '',
    topic_content_source: 1,
    topic_category: validateText(topicCategory, 'topicCategory'),
    word_count: wordCount,
    ext_content: validateRawOptionalText(otherContent, 'extContent', { maxLength: MAX_EXT_CONTENT_LENGTH }),
    reference_script: explicitReference || legacyReference,
  };
}

export function buildPriceBody({ wordCount = 1000, taskCount = 1 } = {}) {
  const words = asFiniteInteger(wordCount, 'wordCount');
  const count = asFiniteInteger(taskCount, 'taskCount');
  if (words < MIN_WORD_COUNT || words > MAX_WORD_COUNT) {
    throw new RangeError(`wordCount must be between ${MIN_WORD_COUNT} and ${MAX_WORD_COUNT}`);
  }
  if (count < 1 || count > MAX_TASK_COUNT) {
    throw new RangeError(`taskCount must be between 1 and ${MAX_TASK_COUNT}`);
  }
  return {
    benefits: Array.from({ length: count }, () => ({
      benefits_id: BENEFIT_ID,
      fee_attribute: { word_count: words },
    })),
  };
}

export function buildCreateBody({ source = SCRIPT_SOURCE.SEPARATE_ENTRANCE, tasks, cost } = {}) {
  const requestSource = asFiniteInteger(source, 'source');
  if (!Array.isArray(tasks) || tasks.length === 0) throw new TypeError('tasks must be a non-empty array');
  if (tasks.length > MAX_TASK_COUNT) throw new RangeError(`tasks must contain at most ${MAX_TASK_COUNT} items`);
  if (!cost || typeof cost !== 'object' || !cost.cost_total) throw new TypeError('complete calculated cost is required');
  const body = { source: requestSource, tasks, cost };
  if (requestSource <= SCRIPT_SOURCE.LIVE_CLIP && tasks.length === 1) body.version = '2.2';
  return body;
}

function normalizePriceNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative finite number`);
  }
  return value;
}

function normalizeCostTriple(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object`);
  }
  return {
    coin_total: normalizePriceNumber(value.coin_total, `${name}.coin_total`),
    duration: normalizePriceNumber(value.duration, `${name}.duration`),
    quota: normalizePriceNumber(value.quota, `${name}.quota`),
  };
}

/**
 * Return a detached, strictly numeric price object suitable for persistence or comparison.
 * Only fields needed to reproduce the create body are retained; server envelopes and
 * transport metadata (for example log ids, times and URLs) are intentionally discarded.
 */
export function normalizePriceData(priceData) {
  if (!priceData || typeof priceData !== 'object' || Array.isArray(priceData)) {
    throw new TypeError('priceData must be an object');
  }
  if (!Array.isArray(priceData.cost_breakdown)) {
    throw new TypeError('priceData.cost_breakdown must be an array');
  }
  const costBreakdown = priceData.cost_breakdown.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError(`cost_breakdown[${index}] must be an object`);
    }
    if (!Object.prototype.hasOwnProperty.call(entry, 'benefits_id')
      && !Object.prototype.hasOwnProperty.call(entry, 'benefit_id')) {
      throw new TypeError(`cost_breakdown[${index}] requires benefits_id or benefit_id`);
    }
    if (!entry.fee_attribute || typeof entry.fee_attribute !== 'object' || Array.isArray(entry.fee_attribute)) {
      throw new TypeError(`cost_breakdown[${index}].fee_attribute must be an object`);
    }
    if (!Object.prototype.hasOwnProperty.call(entry.fee_attribute, 'word_count')) {
      throw new TypeError(`cost_breakdown[${index}].fee_attribute.word_count is required`);
    }
    const normalizedEntry = {};
    if (Object.prototype.hasOwnProperty.call(entry, 'benefits_id')) normalizedEntry.benefits_id = entry.benefits_id;
    if (Object.prototype.hasOwnProperty.call(entry, 'benefit_id')) normalizedEntry.benefit_id = entry.benefit_id;
    normalizedEntry.fee_attribute = {
      word_count: normalizePriceNumber(entry.fee_attribute.word_count, `cost_breakdown[${index}].fee_attribute.word_count`),
    };
    // The live API derives and returns quantity (for example 2 units for a
    // 1000-word script), and create validates the exact cached quote including
    // this field. It is safe business data, not transport metadata.
    if (Object.prototype.hasOwnProperty.call(entry.fee_attribute, 'quantity')) {
      normalizedEntry.fee_attribute.quantity = normalizePriceNumber(
        entry.fee_attribute.quantity,
        `cost_breakdown[${index}].fee_attribute.quantity`,
      );
    }
    normalizedEntry.cost = normalizeCostTriple(entry.cost, `cost_breakdown[${index}].cost`);
    return normalizedEntry;
  });
  return {
    cost_breakdown: costBreakdown,
    cost_total: normalizeCostTriple(priceData.cost_total, 'cost_total'),
  };
}

function addCostTriples(entries) {
  const total = { coin_total: 0, duration: 0, quota: 0 };
  for (const entry of entries) {
    total.coin_total += entry.cost.coin_total;
    total.duration += entry.cost.duration;
    total.quota += entry.cost.quota;
  }
  for (const [name, value] of Object.entries(total)) {
    normalizePriceNumber(value, `cost_total.${name}`);
  }
  return total;
}

/**
 * Partition an aggregate quote by task sizes while preserving server breakdown order.
 */
export function partitionPriceData(priceData, batchSizes) {
  const normalized = normalizePriceData(priceData);
  if (!Array.isArray(batchSizes) || batchSizes.length === 0) {
    throw new TypeError('batchSizes must be a non-empty array');
  }
  const sizes = batchSizes.map((size, index) => {
    const count = asFiniteInteger(size, `batchSizes[${index}]`);
    if (count < 1 || count > MAX_TASK_COUNT) {
      throw new RangeError(`batchSizes[${index}] must be between 1 and ${MAX_TASK_COUNT}`);
    }
    return count;
  });
  const expectedCount = sizes.reduce((sum, size) => sum + size, 0);
  if (expectedCount !== normalized.cost_breakdown.length) {
    throw new RangeError(
      `batch sizes total ${expectedCount} does not match cost_breakdown ${normalized.cost_breakdown.length}`,
    );
  }

  const batches = [];
  let offset = 0;
  for (const size of sizes) {
    const costBreakdown = normalized.cost_breakdown.slice(offset, offset + size);
    offset += size;
    batches.push({
      cost_breakdown: costBreakdown,
      cost_total: addCostTriples(costBreakdown),
    });
  }
  return batches;
}

function fingerprintField(task, names) {
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(task, name) && task[name] != null) return task[name];
  }
  return '';
}

function normalizeFingerprintText(value) {
  return asString(value).normalize('NFC').replace(/\r\n?/g, '\n').trim();
}

/**
 * Build a stable SHA-256 over the normalized title/supplement/reference tuple.
 */
export function buildTaskFingerprint(task = {}) {
  if (Array.isArray(task)) return assertUniqueTaskFingerprints(task);
  if (!task || typeof task !== 'object') throw new TypeError('task must be an object');
  const title = normalizeFingerprintText(fingerprintField(task, ['title', 'topic_title', 'topicTitle', 'original_topic']));
  if (!title) throw new TypeError('task title is required for fingerprint');
  const supplement = normalizeFingerprintText(fingerprintField(task, [
    'supplementContent',
    'supplement_content',
    'topic_content',
    'topicContent',
  ]));
  const reference = normalizeFingerprintText(fingerprintField(task, [
    'referenceScript',
    'reference_script',
    'outline',
  ]));
  return createHash('sha256').update(JSON.stringify([title, supplement, reference])).digest('hex');
}

export function assertUniqueTaskFingerprints(tasks) {
  if (!Array.isArray(tasks)) throw new TypeError('tasks must be an array');
  const fingerprints = [];
  const seen = new Map();
  for (let index = 0; index < tasks.length; index += 1) {
    const fingerprint = buildTaskFingerprint(tasks[index]);
    if (seen.has(fingerprint)) {
      throw new RangeError(
        `duplicate task fingerprint at indexes ${seen.get(fingerprint)} and ${index}: ${fingerprint}`,
      );
    }
    seen.set(fingerprint, index);
    fingerprints.push(fingerprint);
  }
  return fingerprints;
}

export const buildTaskFingerprints = assertUniqueTaskFingerprints;
export const ensureUniqueTaskFingerprints = assertUniqueTaskFingerprints;

const BUSINESS_SUMMARY_FIELDS = Object.freeze([
  'id',
  'script_id',
  'script_job_id',
  'status',
  'task_status',
  'status_kind',
  'topic_title',
  'topic_content',
  'supplement_content',
  'reference_script',
  'script_title',
  'script_content',
  'candidate_count',
  'candidate_index',
  'selected_index',
  'version',
  'word_count',
  'ext_content',
  'source',
  'fingerprint',
]);

const BUSINESS_CANDIDATE_FIELDS = Object.freeze([
  'index',
  'candidate_index',
  'script_title',
  'script_content',
]);

function summarizeCandidate(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
  const summary = {};
  for (const field of BUSINESS_CANDIDATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(candidate, field) && candidate[field] !== undefined) {
      summary[field] = candidate[field];
    }
  }
  return summary;
}

/**
 * Whitelist only business fields for source=4 backups; credentials, transport metadata,
 * server timestamps and temporary URLs are intentionally not copied.
 */
export function sanitizeBusinessSummary(value) {
  if (Array.isArray(value)) return value.map((item) => sanitizeBusinessSummary(item));
  if (!value || typeof value !== 'object') return {};
  const summary = {};
  for (const field of BUSINESS_SUMMARY_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(value, field) && value[field] !== undefined) {
      summary[field] = value[field];
    }
  }
  if (Array.isArray(value.candidates)) {
    summary.candidates = value.candidates.map(summarizeCandidate).filter(Boolean);
  }
  if (Array.isArray(value.scripts)) {
    summary.scripts = value.scripts.map((item) => sanitizeBusinessSummary(item));
  }
  return summary;
}

export const sanitizeBusinessData = sanitizeBusinessSummary;
export const summarizeBusinessData = sanitizeBusinessSummary;
export const summarizeBusinessRecord = sanitizeBusinessSummary;

export function classifyScript(script) {
  if (!script || typeof script !== 'object') return { kind: 'not_found', terminal: true };
  const status = Number(script.status);
  if (status === SCRIPT_STATUS.PROCESSING || status === SCRIPT_STATUS.WAITING) {
    return { kind: 'processing', terminal: false, status };
  }
  if (status === SCRIPT_STATUS.SUCCESS) return { kind: 'completed', terminal: true, status };
  if (status === SCRIPT_STATUS.FAILED) return { kind: 'failed', terminal: true, status };
  if (status === SCRIPT_STATUS.TIMEOUT) return { kind: 'timeout', terminal: true, status };
  return { kind: 'protocol_error', terminal: true, status: script.status };
}

function candidateOptions(script) {
  const candidates = Array.isArray(script?.candidates) ? script.candidates : [];
  return candidates.map((candidate, index) => ({
    candidate_index: candidate.index,
    label: `版本${index + 1}：${candidate.script_title || script.script_title || script.topic_title || '未命名脚本'}`,
    title: candidate.script_title || script.script_title || script.topic_title || '',
    body: candidate.script_content || '',
    body_length: asString(candidate.script_content).length,
  }));
}

export function resolveScriptResult(script, { candidateIndex } = {}) {
  const classified = classifyScript(script);
  const base = {
    script_id: script?.id,
    task_status: script?.status,
  };
  if (classified.kind === 'not_found') return { status: 'not_found', ...base };
  if (classified.kind === 'processing') {
    return { status: 'processing', ...base, waiting: Number(script.status) === SCRIPT_STATUS.WAITING };
  }
  if (classified.kind === 'failed') {
    return { status: 'failed', ...base, error: script.task_failure_reason || script.failure_reason || 'script generation failed' };
  }
  if (classified.kind === 'timeout') return { status: 'timeout', ...base, error: 'script generation timed out' };
  if (classified.kind === 'protocol_error') {
    return { status: 'protocol_error', ...base, error: `unknown script status: ${String(script.status)}` };
  }

  const options = candidateOptions(script);
  const declaredCandidateCount = Number(script.candidate_count || 0);
  const hasCandidates = declaredCandidateCount > 1 || options.length > 1;
  if (hasCandidates) {
    if (!options.length || (declaredCandidateCount > 1 && options.length !== declaredCandidateCount)) {
      return {
        status: 'protocol_error',
        ...base,
        error: `candidate_count ${declaredCandidateCount} does not match candidates ${options.length}`,
      };
    }
    if (candidateIndex == null || candidateIndex === '') {
      return {
        status: 'awaiting_user_choice',
        ...base,
        question: `脚本已生成 ${options.length} 个版本，请明确选择 candidate_index。`,
        options,
        resume: {
          command: 'script-result',
          script_id: script.id,
          required_arg: '--candidate-index',
        },
      };
    }
    const selected = options.find((option) => String(option.candidate_index) === String(candidateIndex));
    if (!selected) {
      return {
        status: 'invalid_candidate',
        ...base,
        requested_candidate_index: candidateIndex,
        available_candidate_indexes: options.map((option) => option.candidate_index),
      };
    }
    if (!selected.body) return { status: 'protocol_error', ...base, error: 'selected candidate body is empty' };
    return {
      status: 'completed',
      ...base,
      candidate_index: selected.candidate_index,
      title: selected.title,
      body: selected.body,
      version: script.version,
      reused: true,
    };
  }

  const body = asString(script.script_content);
  if (!body) return { status: 'protocol_error', ...base, error: 'successful script body is empty' };
  return {
    status: 'completed',
    ...base,
    title: script.script_title || script.topic_title || '',
    body,
    version: script.version,
    reused: true,
  };
}

export function summarizeScripts(scripts) {
  if (!Array.isArray(scripts)) return [];
  return scripts.filter(Boolean).map((script) => ({
    id: script.id,
    status: script.status,
    status_kind: classifyScript(script).kind,
    script_title: script.script_title || '',
    topic_title: script.topic_title || '',
    script_length: asString(script.script_content).length,
    candidate_count: Number(script.candidate_count || 0),
    version: script.version,
  }));
}

export function buildCreateConfirmation({ priceData, existingScripts = [] } = {}) {
  if (!priceData || typeof priceData !== 'object' || !priceData.cost_total) {
    throw new TypeError('priceData with cost_total is required');
  }
  const rawCoinTotal = priceData.cost_total.coin_total;
  const coinTotal = Number(rawCoinTotal);
  if (rawCoinTotal == null || rawCoinTotal === '' || !Number.isFinite(coinTotal) || coinTotal < 0) {
    throw new TypeError('priceData.cost_total.coin_total must be a non-negative finite number');
  }
  const quota = Number(priceData.cost_total.quota || 0);
  const existing = summarizeScripts(existingScripts);
  const willReplaceExisting = existing.length > 0;
  const requiredArgs = ['--confirm-create'];
  if (coinTotal > 0) requiredArgs.push('--confirm-cost', String(coinTotal));
  if (willReplaceExisting) requiredArgs.push('--confirm-replace');
  const effects = ['创建新的百度一境脚本任务'];
  if (coinTotal > 0) effects.push(`预计扣除 ${coinTotal} 星币`);
  if (willReplaceExisting) effects.push(`可能清空或替换当前 ${existing.length} 个未保存生成结果`);
  return {
    operation: 'create_script',
    coin_total: coinTotal,
    quota,
    will_replace_existing: willReplaceExisting,
    existing_scripts: existing,
    effects,
    required_args: requiredArgs,
    cost: priceData,
  };
}

export function isCreateConfirmed(confirmation, {
  confirmCreate = false,
  confirmCost,
  confirmReplace = false,
} = {}) {
  const missing = [];
  if (!confirmCreate) missing.push('--confirm-create');
  if (Number(confirmation?.coin_total || 0) > 0 && Number(confirmCost) !== Number(confirmation.coin_total)) {
    missing.push(`--confirm-cost ${confirmation.coin_total}`);
  }
  if (confirmation?.will_replace_existing && !confirmReplace) missing.push('--confirm-replace');
  return { ok: missing.length === 0, missing };
}
