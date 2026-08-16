/**
 * Contract and response normalization for the JikeCG content extraction page.
 *
 * The endpoint/method shapes below are derived from the live contentExt page
 * observed with bb-browser. This module deliberately does not handle tokens,
 * cookies, or transport; jikecg.mjs owns those runtime concerns.
 */

export const JIKECG_ROUTES = Object.freeze([
  {
    id: 'content-ext',
    label: '文案提取',
    url: 'https://jikecg.com/home/contentExt',
    shell: 'spa',
    visible_entry: '文案提取',
  },
  {
    id: 'extract-input',
    label: '提取输入',
    url: 'https://jikecg.com/home/contentExt',
    shell: 'spa',
    visible_entry: '分享链接 / 文件上传',
  },
  {
    id: 'extract-logs',
    label: '提取记录',
    url: 'https://jikecg.com/home/contentExt',
    shell: 'spa',
    visible_entry: '提取记录',
  },
]);

export const JIKECG_ENDPOINTS = Object.freeze({
  capability: '/user/getUserFunctionPackage',
  logs: '/text/getContentExtLogList',
  detail: '/text/getContentExtLogDetail',
  deleteLog: '/text/deleteContentExtLog',
  submitUrl: '/text/urlGetText',
  uploadToken: '/common/getQiniuUploadToken',
  submitFile: '/text/uploadFileGetText',
});

export const JIKECG_ALLOWED_EXTENSIONS = Object.freeze(['.mp3', '.mp4', '.wav', '.mov']);
export const JIKECG_MAX_FILE_BYTES = 300 * 1024 * 1024;
export const JIKECG_MAX_PAGE = 10000;
export const JIKECG_MAX_PAGE_SIZE = 100;
export const JIKECG_MAX_CONTENT_CHARS = 100000;

function integer(value, name, { min = 1, max = JIKECG_MAX_PAGE } = {}) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new RangeError(`${name} must be an integer between ${min} and ${max}`);
  }
  return number;
}

function optionalString(value) {
  return value == null || value === true ? '' : String(value);
}

function optionalInteger(value, fallback, name, options) {
  return value == null || value === true || value === ''
    ? fallback
    : integer(value, name, options);
}

function safeId(value) {
  const id = String(value ?? '').trim();
  if (!/^[1-9]\d{0,11}$/.test(id)) throw new RangeError('id must be a positive integer');
  return id;
}

export function normalizeJikecgUrl(value) {
  const matches = String(value ?? '').match(/https?:\/\/[^\s]+/gi) || [];
  const candidate = matches[0]?.replace(/[，。！？；：、）》】]+$/u, '') || '';
  if (!candidate) throw new TypeError('url must contain an http(s) URL');
  return candidate;
}

export function normalizeJikecgStatus(value) {
  switch (String(value ?? '')) {
    case '0':
    case '3':
    case '4':
      return 'processing';
    case '1':
      return 'succeeded';
    case '2':
    case '5':
    case '6':
      return 'failed';
    case 'canceled':
    case 'cancelled':
      return 'canceled';
    case 'queued':
      return 'queued';
    case 'success':
    case 'completed':
    case 'complete':
      return 'succeeded';
    case 'failure':
    case 'error':
      return 'failed';
    default:
      return 'unknown';
  }
}

export function normalizeJikecgTaskId(value) {
  const taskId = String(value ?? '').trim();
  return taskId && taskId.length <= 128 && /^[\w:.\-]+$/u.test(taskId) ? taskId : '';
}

export function validateJikecgMediaFile(filePath, sizeBytes) {
  const value = String(filePath ?? '').trim();
  const extension = value.includes('.') ? value.slice(value.lastIndexOf('.')).toLowerCase() : '';
  if (!JIKECG_ALLOWED_EXTENSIONS.includes(extension)) {
    throw new TypeError(`file extension must be one of ${JIKECG_ALLOWED_EXTENSIONS.join(', ')}`);
  }
  if (!Number.isFinite(Number(sizeBytes)) || Number(sizeBytes) < 0) {
    throw new TypeError('file size is unavailable');
  }
  if (Number(sizeBytes) > JIKECG_MAX_FILE_BYTES) {
    throw new RangeError('file size must not exceed 300 MiB');
  }
  return { extension, sizeBytes: Number(sizeBytes) };
}

export function buildJikecgRequest(command, args = {}) {
  const normalized = String(command || '');
  if (normalized === 'capability') {
    return {
      method: 'GET',
      endpoint: JIKECG_ENDPOINTS.capability,
      query: { functionCode: 'contentExt' },
      safety: 'R1',
    };
  }
  if (normalized === 'logs') {
    const page = optionalInteger(args.page, 1, 'page', { max: JIKECG_MAX_PAGE });
    const size = optionalInteger(args.size, 10, 'size', { max: JIKECG_MAX_PAGE_SIZE });
    const mode = args.mode == null || args.mode === true || args.mode === ''
      ? undefined
      : integer(args.mode, 'mode', { min: 1, max: 2 });
    return {
      method: 'GET',
      endpoint: JIKECG_ENDPOINTS.logs,
      query: {
        kw: optionalString(args.kw),
        page,
        size,
        ...(mode == null ? {} : { mode }),
      },
      safety: 'R1',
    };
  }
  if (normalized === 'detail') {
    return {
      method: 'GET',
      endpoint: `${JIKECG_ENDPOINTS.detail}/${encodeURIComponent(safeId(args.id))}`,
      safety: 'R1',
    };
  }
  if (normalized === 'delete') {
    return {
      method: 'POST',
      endpoint: `${JIKECG_ENDPOINTS.deleteLog}/${encodeURIComponent(safeId(args.id))}`,
      safety: 'W3',
    };
  }
  if (normalized === 'submit-url') {
    return {
      method: 'POST',
      endpoint: JIKECG_ENDPOINTS.submitUrl,
      body: { url: normalizeJikecgUrl(args.url) },
      safety: 'W2',
    };
  }
  if (normalized === 'upload-token') {
    const suffix = optionalString(args.suffix).replace(/^\./u, '').toLowerCase();
    if (!['mp3', 'mp4', 'wav', 'mov'].includes(suffix)) throw new TypeError('suffix is not supported');
    return {
      method: 'POST',
      endpoint: JIKECG_ENDPOINTS.uploadToken,
      query: { suffix },
      safety: 'W2',
    };
  }
  if (normalized === 'submit-file') {
    const uploadedUrl = String(args.uploadedUrl ?? '').trim();
    if (!/^https?:\/\/[^\s]+$/iu.test(uploadedUrl)) throw new TypeError('uploadedUrl must be an http(s) URL');
    return {
      method: 'POST',
      endpoint: JIKECG_ENDPOINTS.submitFile,
      body: { url: uploadedUrl },
      safety: 'W2',
    };
  }
  throw new TypeError(`unknown JikeCG command: ${normalized}`);
}

function redactText(value, maxChars = JIKECG_MAX_CONTENT_CHARS) {
  return String(value ?? '')
    .replace(/https?:\/\/[^\s<]+/gi, '[redacted-url]')
    .slice(0, maxChars);
}

function safePrimitive(value) {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return redactText(value, 1000);
  return undefined;
}

function copyAllowed(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const output = {};
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(value, field)) continue;
    const safe = safePrimitive(value[field]);
    if (safe !== undefined) output[field] = safe;
  }
  return output;
}

function logRecord(value, { includeContent = false } = {}) {
  const output = copyAllowed(value, [
    'id', 'mode', 'status', 'createTime', 'updateTime',
    'downloadProgress', 'downloadedBytes', 'totalBytes',
  ]);
  if (Object.prototype.hasOwnProperty.call(value || {}, 'status')) output.state = normalizeJikecgStatus(value.status);
  output.has_source_url = Boolean(value?.url || value?.sourceUrl || value?.source_url);
  output.has_content = Boolean(value?.hasContent || String(value?.content || '').trim());
  output.has_srt = Boolean(value?.hasSrt || value?.srtUrl || value?.srt_url);
  if (includeContent && output.has_content) output.content = redactText(value?.content);
  return output;
}

export function sanitizeJikecgData(kind, value) {
  if (kind === 'capability') {
    return copyAllowed(value, ['billingMode', 'expireTime', 'remainingCount', 'getType', 'available', 'remainingDays']);
  }
  if (kind === 'detail') return logRecord(value, { includeContent: true });
  if (kind === 'log') return logRecord(value);
  if (kind === 'submission') {
    const output = {};
    const taskId = normalizeJikecgTaskId(value?.taskId);
    if (taskId) output.task_id = taskId;
    return output;
  }
  return {};
}

function responseData(response) {
  return response?.data && typeof response.data === 'object' ? response.data : {};
}

export function summarizeJikecgResponse(kind, response) {
  const data = responseData(response);
  if (kind === 'capability') return sanitizeJikecgData('capability', data);
  if (kind === 'detail') return sanitizeJikecgData('detail', data);
  if (kind === 'logs') {
    const list = Array.isArray(data.list) ? data.list : [];
    const count = Number.isFinite(Number(data.total)) ? Number(data.total) : list.length;
    return {
      count,
      items: list.map((item) => sanitizeJikecgData('log', item)),
      has_more: count > list.length,
    };
  }
  return {};
}

export function summarizeJikecgSubmission(response) {
  const code = Number(response?.code);
  if (code === 200) {
    const taskId = normalizeJikecgTaskId(responseData(response).taskId);
    return {
      status: 'completed',
      task_state: 'queued',
      ...(taskId ? { task_id: taskId } : {}),
    };
  }
  if (code === 405) return { status: 'processing', task_state: 'processing', retryable: false };
  if (code === 402) return { status: 'requires_purchase', task_state: 'unknown' };
  if (code === 406) return { status: 'requires_binding', task_state: 'unknown' };
  return { status: 'failed', task_state: 'unknown' };
}

export function jikecgCommandHelp() {
  return {
    commands: [
      'jikecg routes',
      'jikecg capability',
      'jikecg logs [--kw TEXT --mode 1|2 --page N --size N]',
      'jikecg detail --id ID [--srt-out PATH]',
      'jikecg submit-url --url URL [--confirm]',
      'jikecg submit-file --file PATH [--confirm]',
      'jikecg delete --id ID [--confirm]',
      'jikecg watch --task-id ID [--timeout-seconds N --interval-seconds N]',
    ],
    note: 'read commands are remote read-only; submit/upload/delete are explicitly gated W2/W3 operations.',
  };
}
