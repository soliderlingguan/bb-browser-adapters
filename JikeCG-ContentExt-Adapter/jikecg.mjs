import { readFile, stat, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildJikecgRequest,
  jikecgCommandHelp,
  normalizeJikecgStatus,
  normalizeJikecgTaskId,
  sanitizeJikecgData,
  summarizeJikecgResponse,
  summarizeJikecgSubmission,
  validateJikecgMediaFile,
  JIKECG_ROUTES,
} from './jikecg-site.mjs';

const SITE_URL = 'https://jikecg.com';
const DEFAULT_BASE = 'https://api.jikecg.com/api/v1';
const DEFAULT_UPLOAD_HOST = 'https://upload-z2.qiniup.com/';
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export class JikecgCliError extends Error {
  constructor(message, { exitCode = 1, type = 'runtime', endpoint = '' } = {}) {
    super(message);
    this.name = 'JikecgCliError';
    this.exitCode = exitCode;
    this.type = type;
    this.endpoint = endpoint;
  }
}

export function parseArgs(argv = []) {
  const result = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = String(argv[index]);
    if (!token.startsWith('--')) {
      result._.push(token);
      continue;
    }
    const key = token.slice(2);
    if (!key) continue;
    const next = argv[index + 1];
    if (next != null && !String(next).startsWith('--')) {
      result[key] = String(next);
      index += 1;
    } else {
      result[key] = true;
    }
  }
  return result;
}

function commandName(command) {
  return `jikecg ${command}`;
}

function envNumber(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function safeEndpoint(endpoint) {
  return String(endpoint || '').replace(/[\r\n]/g, '').slice(0, 160);
}

function safeMessage(message) {
  return String(message || 'error')
    .replace(/https?:\/\/[^\s]+/gi, '[redacted-url]')
    .replace(/(?:token|password|cookie|authorization|secret|signature)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .slice(0, 240);
}

function ensureHttpBase(value) {
  const raw = String(value || DEFAULT_BASE).trim();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new JikecgCliError('invalid JIKECG_BASE', { exitCode: 2, type: 'argument' });
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new JikecgCliError('JIKECG_BASE must use http or https', { exitCode: 2, type: 'argument' });
  }
  return raw.replace(/\/$/u, '');
}

async function readTokenFile(tokenFile) {
  let raw;
  try {
    raw = await readFile(tokenFile, 'utf8');
  } catch {
    throw new JikecgCliError('authentication token file is unavailable', { type: 'auth' });
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.token === 'string') return parsed.token.trim();
  } catch {
    // Plain-text token files are accepted below.
  }
  return raw.trim();
}

export async function resolveJikecgToken(args = {}) {
  if (args.token && args.token !== true) return String(args.token).trim();
  const tokenFile = args['token-file'] || process.env.JIKECG_TOKEN_FILE;
  if (tokenFile) {
    const token = await readTokenFile(path.resolve(String(tokenFile)));
    if (token) return token;
  }
  const token = String(process.env.JIKECG_TOKEN || '').trim();
  if (token) return token;
  throw new JikecgCliError('authentication token is required', { type: 'auth' });
}

async function readJsonResponse(response, endpoint) {
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
    throw new JikecgCliError('response exceeded the safe size limit', { type: 'protocol', endpoint });
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new JikecgCliError('service returned non-JSON data', { type: 'protocol', endpoint });
  }
}

function makeRequestUrl(base, endpoint, query) {
  const url = new URL(`${base}${endpoint}`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url;
}

export async function requestJikecg(request, { token, base, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new JikecgCliError('fetch is unavailable', { type: 'runtime' });
  const endpoint = safeEndpoint(request.endpoint);
  const root = ensureHttpBase(base || process.env.JIKECG_BASE || DEFAULT_BASE);
  const url = makeRequestUrl(root, request.endpoint, request.query);
  const headers = {
    accept: 'application/json, text/plain, */*',
    origin: SITE_URL,
    referer: `${SITE_URL}/home/contentExt`,
  };
  if (token) headers.token = token;
  let body;
  if (request.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(request.body);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), envNumber('JIKECG_REQUEST_TIMEOUT_MS', DEFAULT_TIMEOUT_MS));
  let response;
  try {
    response = await fetchImpl(url, { method: request.method || 'GET', headers, body, signal: controller.signal });
  } catch (error) {
    const message = error?.name === 'AbortError' ? 'request timed out' : 'network request failed';
    throw new JikecgCliError(message, { type: error?.name === 'AbortError' ? 'timeout' : 'network', endpoint });
  } finally {
    clearTimeout(timeout);
  }
  const payload = await readJsonResponse(response, endpoint);
  return { ...payload, __http_status: response.status };
}

function requireSuccess(payload, endpoint) {
  if (Number(payload?.code) === 200) return payload;
  const code = Number.isFinite(Number(payload?.code)) ? Number(payload.code) : Number(payload?.__http_status) || 0;
  throw new JikecgCliError(`remote business failure (${code || 'unknown'})`, { type: 'business', endpoint });
}

function preview(command, fields = {}) {
  return {
    status: 'awaiting_user_confirmation',
    command: commandName(command),
    ...fields,
    confirmation: 're-run with --confirm',
  };
}

function taskResult(command, payload) {
  return { command: commandName(command), ...summarizeJikecgSubmission(payload) };
}

async function commandCapability(args) {
  const token = await resolveJikecgToken(args);
  const request = buildJikecgRequest('capability', args);
  const response = requireSuccess(await requestJikecg(request, { token }), request.endpoint);
  return { status: 'completed', command: commandName('capability'), capability: summarizeJikecgResponse('capability', response) };
}

async function commandLogs(args) {
  const token = await resolveJikecgToken(args);
  const request = buildJikecgRequest('logs', args);
  const response = requireSuccess(await requestJikecg(request, { token }), request.endpoint);
  return { status: 'completed', command: commandName('logs'), ...summarizeJikecgResponse('logs', response) };
}

async function downloadSrt(srtUrl, outputPath, { fetchImpl = globalThis.fetch } = {}) {
  let parsed;
  try {
    parsed = new URL(String(srtUrl || ''));
  } catch {
    throw new JikecgCliError('service returned an invalid subtitle URL', { type: 'protocol' });
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new JikecgCliError('service returned an invalid subtitle URL', { type: 'protocol' });
  }
  const response = await fetchImpl(parsed, { headers: { accept: 'text/plain, application/octet-stream' } });
  if (!response.ok) throw new JikecgCliError('subtitle download failed', { type: 'network' });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_RESPONSE_BYTES) throw new JikecgCliError('subtitle exceeded the safe size limit', { type: 'protocol' });
  const target = path.resolve(String(outputPath));
  await mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp-${process.pid}`;
  await writeFile(temp, bytes);
  await rename(temp, target);
  return target;
}

async function commandDetail(args) {
  const token = await resolveJikecgToken(args);
  const request = buildJikecgRequest('detail', args);
  const response = requireSuccess(await requestJikecg(request, { token }), request.endpoint);
  const result = { status: 'completed', command: commandName('detail'), detail: summarizeJikecgResponse('detail', response) };
  if (args['srt-out']) {
    const srtUrl = response?.data?.srtUrl || response?.data?.srt_url;
    if (!srtUrl) {
      result.srt_downloaded = false;
    } else {
      result.srt_path = await downloadSrt(srtUrl, args['srt-out']);
      result.srt_downloaded = true;
    }
  }
  return result;
}

async function commandDelete(args) {
  const request = buildJikecgRequest('delete', args);
  if (args.confirm !== true) return preview('delete', { safety: 'W3', record_id: String(args.id) });
  const token = await resolveJikecgToken(args);
  const response = requireSuccess(await requestJikecg(request, { token }), request.endpoint);
  return { status: 'completed', command: commandName('delete'), deleted: true };
}

async function commandSubmitUrl(args) {
  const request = buildJikecgRequest('submit-url', args);
  if (args.confirm !== true) return preview('submit-url', { safety: 'W2', source_url_present: true });
  const token = await resolveJikecgToken(args);
  const response = await requestJikecg(request, { token });
  return taskResult('submit-url', response);
}

async function validateMediaPath(filePath) {
  const absolute = path.resolve(String(filePath || ''));
  let info;
  try {
    info = await stat(absolute);
  } catch {
    throw new JikecgCliError('file does not exist', { exitCode: 2, type: 'argument' });
  }
  if (!info.isFile()) throw new JikecgCliError('file must be a regular file', { exitCode: 2, type: 'argument' });
  validateJikecgMediaFile(absolute, info.size);
  return { absolute, size: info.size, extension: path.extname(absolute).slice(1).toLowerCase() };
}

function normalizeUploadHost(value) {
  const raw = String(value || DEFAULT_UPLOAD_HOST).trim();
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol)) throw new JikecgCliError('invalid upload host', { exitCode: 2, type: 'argument' });
  return url.toString();
}

function normalizeObjectDomain(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new JikecgCliError('upload credential did not include an object domain', { type: 'protocol' });
  const candidate = raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`;
  const url = new URL(candidate);
  if (!url.hostname) throw new JikecgCliError('upload credential returned an invalid object domain', { type: 'protocol' });
  return url.toString().replace(/\/$/u, '');
}

async function uploadFile(file, token, extension, { fetchImpl = globalThis.fetch } = {}) {
  const credentialRequest = buildJikecgRequest('upload-token', { suffix: extension });
  const credentialResponse = requireSuccess(await requestJikecg(credentialRequest, { token, fetchImpl }), credentialRequest.endpoint);
  const credential = credentialResponse?.data || {};
  const uploadToken = String(credential.uploadToken || '').trim();
  const key = String(credential.key || '').trim();
  const domain = normalizeObjectDomain(credential.domain);
  if (!uploadToken || !key) throw new JikecgCliError('upload credentials are incomplete', { type: 'protocol' });

  const form = new FormData();
  form.append('token', uploadToken);
  form.append('key', key);
  form.append('file', new Blob([await readFile(file.absolute)]), path.basename(file.absolute));
  const uploadResponse = await fetchImpl(normalizeUploadHost(process.env.JIKECG_UPLOAD_HOST), {
    method: 'POST',
    body: form,
  });
  const uploadPayload = await readJsonResponse(uploadResponse, 'qiniu-upload');
  if (!uploadResponse.ok) throw new JikecgCliError('file upload failed', { type: 'network', endpoint: 'qiniu-upload' });
  const uploadedKey = String(uploadPayload?.key || key).trim();
  if (!uploadedKey) throw new JikecgCliError('file upload returned no key', { type: 'protocol', endpoint: 'qiniu-upload' });
  return `${domain}/${uploadedKey}`;
}

async function commandSubmitFile(args) {
  const file = await validateMediaPath(args.file);
  if (args.confirm !== true) {
    return preview('submit-file', { safety: 'W2', file_extension: `.${file.extension}`, file_size_bytes: file.size });
  }
  const token = await resolveJikecgToken(args);
  const uploadedUrl = await uploadFile(file, token, file.extension);
  const request = buildJikecgRequest('submit-file', { uploadedUrl });
  const response = await requestJikecg(request, { token });
  return taskResult('submit-file', response);
}

function extractRecords(payload) {
  return Array.isArray(payload?.data?.list) ? payload.data.list : [];
}

function recordMatchesTask(record, taskId) {
  const target = String(taskId);
  return ['taskId', 'task_id', 'requestId', 'request_id', 'recordId', 'record_id', 'id']
    .some((key) => String(record?.[key] ?? '') === target);
}

function positiveSeconds(value, fallback, name, max = 3600) {
  const number = Number(value ?? fallback);
  if (!Number.isFinite(number) || number <= 0 || number > max) {
    throw new RangeError(`${name} must be greater than 0 and at most ${max}`);
  }
  return number;
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function commandWatch(args) {
  const taskId = normalizeJikecgTaskId(args['task-id']);
  if (!taskId) throw new JikecgCliError('task-id is required', { exitCode: 2, type: 'argument' });
  const timeoutSeconds = positiveSeconds(args['timeout-seconds'], 180, 'timeout-seconds');
  const intervalSeconds = positiveSeconds(args['interval-seconds'], 3, 'interval-seconds', 60);
  const token = await resolveJikecgToken(args);
  const deadline = Date.now() + timeoutSeconds * 1000;
  let lastState = 'unknown';
  while (Date.now() < deadline) {
    const request = buildJikecgRequest('logs', { page: 1, size: 100, kw: '' });
    const response = requireSuccess(await requestJikecg(request, { token }), request.endpoint);
    const record = extractRecords(response).find((item) => recordMatchesTask(item, taskId));
    if (record) {
      lastState = normalizeJikecgStatus(record.status);
      if (lastState === 'failed' || lastState === 'canceled') {
        return { status: 'failed', command: commandName('watch'), task_id: taskId, task_state: lastState };
      }
      if (lastState === 'succeeded' && (record.content || record.hasContent)) {
        const id = record.id ?? record.recordId;
        let detail = record;
        if (id != null) {
          const detailRequest = buildJikecgRequest('detail', { id });
          detail = requireSuccess(await requestJikecg(detailRequest, { token }), detailRequest.endpoint);
        }
        return {
          status: 'completed',
          command: commandName('watch'),
          task_id: taskId,
          task_state: 'succeeded',
          detail: summarizeJikecgResponse('detail', detail),
        };
      }
    }
    await sleep(Math.min(intervalSeconds * 1000, Math.max(100, deadline - Date.now())));
  }
  return { status: 'timeout', command: commandName('watch'), task_id: taskId, task_state: lastState };
}

export async function runJikecg(args = {}) {
  const command = args._?.[0] || 'help';
  if (command === 'help' || args.help === true) return { status: 'completed', command: commandName('help'), ...jikecgCommandHelp() };
  if (command === 'routes') return { status: 'completed', command: commandName('routes'), source: 'bb-browser observation', routes: JIKECG_ROUTES };
  if (command === 'capability') return commandCapability(args);
  if (command === 'logs') return commandLogs(args);
  if (command === 'detail') return commandDetail(args);
  if (command === 'delete') return commandDelete(args);
  if (command === 'submit-url') return commandSubmitUrl(args);
  if (command === 'submit-file') return commandSubmitFile(args);
  if (command === 'watch') return commandWatch(args);
  throw new JikecgCliError(`unknown command: ${command}`, { exitCode: 2, type: 'argument' });
}

function shouldFail(result) {
  return ['failed', 'processing', 'timeout', 'requires_purchase', 'requires_binding', 'unknown'].includes(result?.status);
}

function output(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
  } catch {
    return false;
  }
}

export { output };

if (isMainModule()) {
  try {
    const result = await runJikecg(parseArgs(process.argv.slice(2)));
    output(result);
    if (shouldFail(result)) process.exitCode = 1;
  } catch (error) {
    const isArgumentError = error instanceof TypeError || error instanceof RangeError;
    const payload = {
      status: 'failed',
      error: {
        type: error?.type || (isArgumentError ? 'argument' : 'runtime'),
        ...(error?.endpoint ? { endpoint: safeEndpoint(error.endpoint) } : {}),
        message: safeMessage(error?.message),
      },
    };
    output(payload);
    process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : (isArgumentError ? 2 : 1);
  }
}
