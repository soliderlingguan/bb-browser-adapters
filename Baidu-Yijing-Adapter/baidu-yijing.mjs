#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

import {
  SCRIPT_ENDPOINTS,
  buildCreateBody,
  buildCreateConfirmation,
  buildPriceBody,
  buildScriptTask,
  isCreateConfirmed,
  resolveScriptResult,
  summarizeScripts,
} from './baidu-yijing-protocol.mjs';
import {
  SITE_ROUTES,
  buildSiteRequests,
  siteCommandHelp,
  summarizeSiteResponse,
} from './baidu-yijing-site.mjs';

const DEFAULT_BASE = 'https://yijing.baidu.com';
const BASE = (process.env.BAIDU_YIJING_BASE || DEFAULT_BASE).replace(/\/$/, '');
// Static signing material observed in the public browser bundle; these are protocol constants, not user credentials.
const BROWSER_PROTOCOL_KEY_ID = 'huibo_fe';
const BROWSER_PROTOCOL_KEY_MATERIAL = '123qaz_huibo_fe_321plm';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';
const COOKIE_FILE = process.env.BAIDU_COOKIE_FILE
  || path.join(path.dirname(fileURLToPath(import.meta.url)), '.workflow', 'baidu-cookies.json');
const POLL_INTERVAL_MS = positiveNumber(process.env.BAIDU_POLL_INTERVAL_MS, 5000);
const REQUEST_TIMEOUT_MS = positiveNumber(process.env.BAIDU_REQUEST_TIMEOUT_MS, 30000);
const DEFAULT_GENERATE_WAIT_SECONDS = 300;
const DEFAULT_TTS_MID = 'randahuangzhixiang';
const DEFAULT_TTS_TIMEOUT_SECONDS = 300;
// The batch adapter exposes the existing TTS implementation; keep this
// protocol limit public so callers can audit the unchanged retry ceiling.
export const MAX_TTS_RETRIES = 1;
export const MIN_MP3_BYTES = 1024;

// Network and WebSocket dependencies are kept behind a tiny runtime seam.  The
// CLI uses the real implementations, while batch callers and tests can inject
// mocks without touching global fetch or opening a real connection.
const runtimeDependencies = {
  postJson: null,
  postWithoutJsonBody: null,
  fetchImpl: null,
  WebSocket: null,
};

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function parseArgs(argv) {
  const result = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      result._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next == null || next.startsWith('--')) result[key] = true;
    else {
      result[key] = next;
      index += 1;
    }
  }
  return result;
}

function output(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function loadCookie() {
  if (!fs.existsSync(COOKIE_FILE)) {
    throw new Error(`百度一境认证文件不存在：${COOKIE_FILE}`);
  }
  const raw = fs.readFileSync(COOKIE_FILE, 'utf8').trim();
  if (!raw) throw new Error('百度一境认证文件为空');
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  if (typeof data === 'string' && data.trim()) return data.trim();
  if (typeof data?.cookie === 'string' && data.cookie.trim()) return data.cookie.trim();
  if (Array.isArray(data?.cookies)) {
    const cookie = data.cookies
      .filter((item) => item && item.name != null && item.value != null)
      .map((item) => `${item.name}=${item.value}`)
      .join('; ');
    if (cookie) return cookie;
  }
  throw new Error('百度一境认证文件不包含可用 cookie');
}

function signedQuery(requestPath, serializedBody) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const params = new URLSearchParams({ timestamp, ak: BROWSER_PROTOCOL_KEY_ID });
  params.sort();
  const sorted = params.toString();
  const sign = crypto
    .createHash('md5')
    .update(`${BROWSER_PROTOCOL_KEY_ID}${BROWSER_PROTOCOL_KEY_MATERIAL}${timestamp}${requestPath}${sorted}${serializedBody}`)
    .digest('hex');
  return `${sorted}&sign=${sign}`;
}

const DEPENDENCY_KEYS = new Set([
  'fetch', 'fetchImpl', 'postJson', 'postWithoutJsonBody', 'WebSocket', 'webSocket',
  'cookie', 'skipCookie', 'timeoutMs', 'parseJson',
]);

function isDependencyOptions(value) {
  return Boolean(value && typeof value === 'object'
    && Object.keys(value).some((key) => DEPENDENCY_KEYS.has(key)));
}

function normalizeHeaderAndOptions(extraHeaders, options) {
  let headers = extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {};
  let requestOptions = options && typeof options === 'object' ? options : {};
  if (Object.keys(requestOptions).length === 0 && isDependencyOptions(headers)) {
    requestOptions = headers;
    headers = {};
  }
  return { headers, requestOptions };
}

function safeEndpoint(requestPath) {
  const raw = String(requestPath ?? '');
  try {
    return new URL(raw, `${BASE}/`).pathname || '/';
  } catch {
    return raw.split(/[?#]/, 1)[0] || '/';
  }
}

function redactText(value) {
  let text = String(value ?? '');
  text = text.replace(/https?:\/\/[^\s"'<>]+/gi, (url) => safeEndpoint(url));
  text = text.replace(/(?:cookie|authorization|proxy-authorization|password|secret|token|signature|sign|headers?)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1=[redacted]');
  text = text.replace(/\bbearer\s+[^\s,;]+/gi, 'Bearer [redacted]');
  text = text.replace(/[?&][^\s)]+/g, '');
  return text.slice(0, 240);
}

function safeBusinessError(value) {
  const text = redactText(value).trim();
  return text || 'remote request failed';
}

function makeError(message, { retriable = false } = {}) {
  const error = new Error(message);
  error.retriable = retriable;
  return error;
}

function asRetriableError(error, fallback = 'TTS transport failed') {
  if (error?.retriable === true) return error;
  return makeError(safeBusinessError(error?.message || fallback), { retriable: true });
}

function responseErrorMessage(text) {
  try {
    const payload = text ? JSON.parse(text) : null;
    if (payload && typeof payload === 'object') {
      return payload.errmsg || payload.message || payload.error || '';
    }
  } catch {
    // Never include an unparsed response body in an error.
  }
  return '';
}

async function performPost(requestPath, {
  jsonBody,
  rawBody,
  hasJsonBody = true,
  extraHeaders = {},
  options = {},
} = {}) {
  const endpoint = safeEndpoint(requestPath);
  let body;
  if (hasJsonBody) body = JSON.stringify(jsonBody ?? {});
  else if (rawBody != null) {
    if (typeof rawBody === 'string' || Buffer.isBuffer(rawBody) || rawBody instanceof Uint8Array) {
      body = rawBody;
    } else if (rawBody instanceof ArrayBuffer) {
      body = Buffer.from(rawBody);
    } else {
      throw new TypeError('postWithoutJsonBody body must be raw text or bytes');
    }
  }
  const serializedBody = body == null ? '' : String(body);
  const url = new URL(requestPath, `${BASE}/`);
  url.search = signedQuery(endpoint, serializedBody);
  const fetchImpl = options.fetchImpl || options.fetch || runtimeDependencies.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw makeError(`请求失败：${endpoint}`);
  const controller = new AbortController();
  const timeoutMs = positiveNumber(options.timeoutMs, REQUEST_TIMEOUT_MS);
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    accept: 'application/json, text/plain, */*',
    'user-agent': USER_AGENT,
    referer: `${BASE}/#/home`,
    'hbx-platform-type-header': '1',
    'hbx-platform-version-header': '2',
    ...extraHeaders,
  };
  if (hasJsonBody) headers['content-type'] = 'application/json';
  const hasInjectedTransport = Boolean(options.fetchImpl || options.fetch || runtimeDependencies.fetchImpl);
  if (!Object.prototype.hasOwnProperty.call(headers, 'cookie') && !options.skipCookie) {
    // Mock transports should not force callers to create a credential fixture.
    if (!hasInjectedTransport) headers.cookie = loadCookie();
    else if (options.cookie != null) headers.cookie = String(options.cookie);
  }
  if (options.cookie != null) headers.cookie = String(options.cookie);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      ...(body == null ? {} : { body }),
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw makeError(`请求超时：${endpoint}`, { retriable: true });
    throw makeError(`请求失败：${endpoint}（${safeBusinessError(error?.message)}）`, { retriable: true });
  } finally {
    clearTimeout(timeout);
  }
  let text;
  try {
    text = await response.text();
  } catch {
    throw makeError(`读取响应失败：${endpoint}`, { retriable: true });
  }
  if (!response?.ok) {
    const detail = safeBusinessError(responseErrorMessage(text));
    throw new Error(`HTTP ${Number(response?.status) || 0}：${endpoint}${detail === 'remote request failed' ? '' : `（${detail}）`}`);
  }
  let payload;
  if (options.parseJson === false) return text;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`接口返回非 JSON：${endpoint}`);
  }
  if (payload?.errno != null && Number(payload.errno) !== 0) {
    const errno = Number(payload.errno);
    const detail = safeBusinessError(payload.errmsg || payload.message || payload.error);
    const error = new Error(`${endpoint}: ${detail} (errno ${errno})`);
    // This is a confirmed application-level rejection, not an ambiguous
    // transport outcome. Keep only safe classification metadata; never attach
    // the response envelope.
    error.apiRejected = true;
    error.errno = errno;
    error.endpoint = endpoint;
    throw error;
  }
  return payload;
}

export function setBaiduYijingDependencies(overrides = {}) {
  if (!overrides || typeof overrides !== 'object') throw new TypeError('dependencies must be an object');
  for (const key of ['postJson', 'postWithoutJsonBody', 'fetchImpl', 'WebSocket']) {
    if (Object.prototype.hasOwnProperty.call(overrides, key)) {
      if (overrides[key] != null && typeof overrides[key] !== 'function' && key !== 'WebSocket') {
        throw new TypeError(`${key} dependency must be callable`);
      }
      runtimeDependencies[key] = overrides[key] ?? null;
    }
  }
  return resetBaiduYijingDependencies;
}

export function resetBaiduYijingDependencies() {
  runtimeDependencies.postJson = null;
  runtimeDependencies.postWithoutJsonBody = null;
  runtimeDependencies.fetchImpl = null;
  runtimeDependencies.WebSocket = null;
}

export const configureBaiduYijing = setBaiduYijingDependencies;
export const injectBaiduYijingDependencies = setBaiduYijingDependencies;
export const setBaiduYijingMocks = setBaiduYijingDependencies;

export async function postJson(requestPath, body = {}, extraHeaders = {}, options = {}) {
  const normalized = normalizeHeaderAndOptions(extraHeaders, options);
  const injected = normalized.requestOptions.postJson || runtimeDependencies.postJson;
  if (injected && injected !== postJson) {
    return injected(requestPath, body, normalized.headers, normalized.requestOptions);
  }
  return performPost(requestPath, {
    jsonBody: body,
    extraHeaders: normalized.headers,
    options: normalized.requestOptions,
  });
}

export async function postWithoutJsonBody(requestPath, rawBody, extraHeaders = {}, options = {}) {
  let body = rawBody;
  let requestOptions = options && typeof options === 'object' ? options : {};
  let headers = extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {};
  if (Object.keys(requestOptions).length === 0 && isDependencyOptions(body)) {
    requestOptions = body;
    body = undefined;
  }
  if (Object.keys(requestOptions).length === 0 && isDependencyOptions(headers)) {
    requestOptions = headers;
    headers = {};
  }
  const injected = requestOptions.postWithoutJsonBody || runtimeDependencies.postWithoutJsonBody;
  if (injected && injected !== postWithoutJsonBody) {
    return injected(requestPath, body, headers, requestOptions);
  }
  return performPost(requestPath, {
    rawBody: body,
    hasJsonBody: false,
    extraHeaders: headers,
    options: requestOptions,
  });
}

function callPostJson(requestPath, body, options = {}) {
  const injected = options.postJson || runtimeDependencies.postJson;
  if (injected && injected !== postJson) return injected(requestPath, body, {}, options);
  return postJson(requestPath, body, {}, options);
}

export async function listGeneratedScripts(sourceOrOptions = 1, maybeOptions = {}, dependencies = {}) {
  let source = sourceOrOptions;
  let options = { ...(maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {}),
    ...(dependencies && typeof dependencies === 'object' ? dependencies : {}) };
  if (sourceOrOptions && typeof sourceOrOptions === 'object') {
    options = {
      ...sourceOrOptions,
      ...(dependencies && typeof dependencies === 'object' ? dependencies : {}),
    };
    source = options.source == null ? 1 : options.source;
  }
  const response = await callPostJson(SCRIPT_ENDPOINTS.list, { source }, options);
  const scripts = response?.data?.scripts;
  // The live API returns null, not [], when source=4 has no scripts yet.
  if (scripts == null) return [];
  if (!Array.isArray(scripts)) throw new Error('v2/list 响应缺少 data.scripts');
  return scripts;
}

export async function calculateScriptPrice(wordCountOrOptions, taskCount = 1, maybeOptions = {}, dependencies = {}) {
  let wordCount = wordCountOrOptions;
  let options = {
    ...(maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {}),
    ...(dependencies && typeof dependencies === 'object' ? dependencies : {}),
  };
  if (wordCountOrOptions && typeof wordCountOrOptions === 'object') {
    wordCount = wordCountOrOptions.wordCount;
    taskCount = wordCountOrOptions.taskCount == null ? 1 : wordCountOrOptions.taskCount;
    options = {
      ...wordCountOrOptions,
      ...(dependencies && typeof dependencies === 'object' ? dependencies : {}),
    };
  }
  const response = await callPostJson(
    SCRIPT_ENDPOINTS.calculatePrice,
    buildPriceBody({ wordCount, taskCount }),
    options,
  );
  if (!response?.data?.cost_total) throw new Error('calculate_price 响应缺少 data.cost_total');
  return response.data;
}

function findScriptById(scripts, scriptId) {
  return scripts.find((script) => String(script?.id) === String(scriptId));
}

async function waitForExistingScript(scriptId, waitSeconds, candidateIndex) {
  const deadline = Date.now() + Math.max(0, Number(waitSeconds || 0)) * 1000;
  let last = null;
  do {
    const scripts = await listGeneratedScripts();
    const script = findScriptById(scripts, scriptId);
    last = resolveScriptResult(script, { candidateIndex });
    if (last.status !== 'processing' && last.status !== 'not_found') return last;
    if (Date.now() >= deadline) return last;
    await sleep(POLL_INTERVAL_MS);
  } while (true);
}

function findCreatedScript(scripts, previousIds, topicTitle) {
  const created = scripts.filter((script) => !previousIds.has(String(script?.id)));
  const exactMatches = created.filter((script) => script?.topic_title === topicTitle);
  if (exactMatches.length === 1) return { script: exactMatches[0] };
  if (exactMatches.length > 1) {
    return { error: `ambiguous created scripts: ${exactMatches.length} new scripts share the requested topic` };
  }
  if (created.length === 1) return { script: created[0] };
  if (created.length > 1) {
    return { error: `ambiguous created scripts: ${created.length} new scripts appeared without an exact topic match` };
  }
  return { script: null };
}

async function waitForCreatedScript(previousScripts, task, waitSeconds) {
  const previousIds = new Set(previousScripts.map((script) => String(script?.id)));
  const deadline = Date.now() + Math.max(0, Number(waitSeconds || 0)) * 1000;
  let last = null;
  let lastScript = null;
  do {
    const scripts = await listGeneratedScripts();
    const match = findCreatedScript(scripts, previousIds, task.topic_title);
    if (match.error) {
      return { result: { status: 'protocol_error', error: match.error }, script: null };
    }
    const script = match.script;
    if (script) {
      lastScript = script;
      last = resolveScriptResult(script);
      if (last.status !== 'processing') return { result: last, script };
    }
    if (Date.now() >= deadline) {
      return { result: last || { status: 'processing' }, script: lastScript };
    }
    await sleep(POLL_INTERVAL_MS);
  } while (true);
}

function originalGenerateArgs(args, task) {
  const values = ['--title', task.topic_title];
  if (task.topic_content) values.push('--supplement-content', task.topic_content);
  if (task.reference_script) values.push('--reference-script', task.reference_script);
  values.push('--words', String(task.word_count));
  if (task.ext_content) values.push('--ext-content', task.ext_content);
  if (args.wait != null && args.wait !== true) values.push('--wait', String(args.wait));
  return values;
}

async function commandScripts() {
  const scripts = await listGeneratedScripts();
  return {
    status: 'completed',
    count: scripts.length,
    scripts: summarizeScripts(scripts),
  };
}

async function commandScriptResult(args) {
  if (!args['script-id'] || args['script-id'] === true) {
    throw new TypeError('--script-id is required');
  }
  return waitForExistingScript(
    args['script-id'],
    args.wait === true ? 0 : Number(args.wait || 0),
    args['candidate-index'] === true ? undefined : args['candidate-index'],
  );
}

function argumentText(args, key) {
  if (args[key] == null || args[key] === true) return '';
  return String(args[key]);
}

function buildCliScriptTask(args) {
  const legacyOutlineProvided = Object.prototype.hasOwnProperty.call(args, 'outline');
  if (legacyOutlineProvided) {
    process.stderr.write('警告：--outline 已弃用，现仅作为 --reference-script 的别名。\n');
  }
  const extContent = Object.prototype.hasOwnProperty.call(args, 'ext-content')
    ? argumentText(args, 'ext-content')
    : argumentText(args, 'other-requirements');
  return buildScriptTask({
    title: argumentText(args, 'title'),
    supplementContent: argumentText(args, 'supplement-content'),
    referenceScript: argumentText(args, 'reference-script'),
    outline: legacyOutlineProvided ? argumentText(args, 'outline') : undefined,
    extContent,
    words: args.words === true || args.words == null ? 1000 : Number(args.words),
  });
}

async function commandGenerateScript(args) {
  const task = buildCliScriptTask(args);
  const existingScripts = await listGeneratedScripts();
  const priceData = await calculateScriptPrice(task.word_count, 1);
  const confirmation = buildCreateConfirmation({ priceData, existingScripts });
  const confirmed = isCreateConfirmed(confirmation, {
    confirmCreate: args['confirm-create'] === true,
    confirmCost: args['confirm-cost'] === true ? undefined : args['confirm-cost'],
    confirmReplace: args['confirm-replace'] === true,
  });
  if (!confirmed.ok) {
    return {
      status: 'awaiting_user_confirmation',
      confirmation,
      missing_confirmations: confirmed.missing,
      resume: {
        command: 'gen-script',
        args: [...originalGenerateArgs(args, task), ...confirmation.required_args],
      },
    };
  }

  const requestBody = buildCreateBody({
    source: 1,
    tasks: [task],
    cost: priceData,
  });
  await postJson(SCRIPT_ENDPOINTS.create, requestBody);
  const waitSeconds = args.wait === true
    ? DEFAULT_GENERATE_WAIT_SECONDS
    : Number(args.wait || DEFAULT_GENERATE_WAIT_SECONDS);
  const { result, script } = await waitForCreatedScript(existingScripts, task, waitSeconds);
  if (result.status === 'processing') {
    return {
      ...result,
      script_id: script?.id,
      task_status: script?.status,
      reused: false,
      resume: script?.id ? { command: 'script-result', script_id: script.id } : undefined,
    };
  }
  return { ...result, reused: false };
}

export async function fetchVoiceLists(options = {}) {
  const [liveResponse, videoResponse] = await Promise.all([
    callPostJson('/ai_anchor/tts/tts_list', {}, options),
    callPostJson('/ai_anchor/tts/tts_list', {
      category_list: [],
      is_collection: false,
      key_words: '',
      user_type: 1,
    }, options),
  ]);
  const merged = new Map();
  for (const response of [liveResponse, videoResponse]) {
    const list = response?.data?.list || [];
    if (!Array.isArray(list)) continue;
    for (const voice of list) {
      if (voice?.id != null) merged.set(String(voice.id), voice);
    }
  }
  return [...merged.values()];
}

async function commandVoices(args) {
  const query = args._.slice(1).join(' ');
  const voices = await fetchVoiceLists();
  const hits = query
    ? voices.filter((voice) => JSON.stringify(voice).includes(query))
    : voices.slice(0, 30);
  return {
    status: 'completed',
    count: voices.length,
    voices: hits.map((voice) => ({
      id: voice.id,
      name: voice.display_name,
      desc: voice.description,
      category: voice.category_list,
      mid: voice.tts_mid,
      per: voice.tts_per,
      pdt: voice.tts_pdt,
      userType: voice.user_type,
    })),
  };
}

async function commandDrafts() {
  const response = await callPostJson('/ai_anchor/ai_video_tool/draft/list', {});
  return { status: 'completed', drafts: response?.data?.list || response?.data || [] };
}

function parseTtsOptions(args) {
  const midExplicit = Object.prototype.hasOwnProperty.call(args, 'mid');
  const voiceId = args['voice-id'] === true ? undefined : args['voice-id'];
  if (midExplicit && args.mid === true) throw new TypeError('--mid requires a value');
  if (midExplicit && voiceId != null) throw new TypeError('--voice-id and --mid are mutually exclusive');
  const defaultOutput = path.join(path.dirname(fileURLToPath(import.meta.url)), 'audio', 'tts-out.mp3');
  return {
    text: args._.slice(1).join(' '),
    mid: midExplicit ? String(args.mid) : undefined,
    midExplicit,
    per: Number(args.per === true ? 7007 : (args.per || 7007)),
    pdt: Number(args.pdt === true ? 10159 : (args.pdt || 10159)),
    spd: Number(args.spd === true ? 5 : (args.spd || 5)),
    pit: Number(args.pit === true ? 5 : (args.pit || 5)),
    vol: Number(args.vol === true ? 5 : (args.vol || 5)),
    voiceId,
    output: path.resolve(args.out === true ? defaultOutput : (args.out || defaultOutput)),
    timeoutSeconds: positiveNumber(args.timeout, DEFAULT_TTS_TIMEOUT_SECONDS),
    maxRetries: MAX_TTS_RETRIES,
  };
}

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function validateMp3Buffer(audio) {
  const bytes = Buffer.isBuffer(audio) ? audio : Buffer.from(audio || []);
  if (bytes.length < MIN_MP3_BYTES) {
    throw new Error(`TTS MP3 audio is too small (${bytes.length} bytes)`);
  }
  const hasId3Header = bytes.subarray(0, 3).toString('ascii') === 'ID3';
  const hasMpegFrame = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  if (!hasId3Header && !hasMpegFrame) throw new Error('TTS audio is not a valid MP3');
  return bytes;
}

function atomicWriteMp3(output, audio) {
  const target = path.resolve(output);
  const part = `${target}.part`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.rmSync(part, { force: true });
  try {
    fs.writeFileSync(part, audio);
    const onDisk = fs.readFileSync(part);
    validateMp3Buffer(onDisk);
    const bytes = fs.statSync(part).size;
    if (!bytes) throw new Error('TTS MP3 audio is empty');
    const sha256 = crypto.createHash('sha256').update(onDisk).digest('hex');
    // rename is the only operation that publishes a completed audio file.
    fs.renameSync(part, target);
    return { path: target, bytes, sha256 };
  } catch (error) {
    fs.rmSync(part, { force: true });
    throw error;
  }
}

export async function resolveTtsOptions(options = {}) {
  const requestedRetries = Number(options.maxRetries ?? MAX_TTS_RETRIES);
  const maxRetries = Number.isFinite(requestedRetries)
    ? Math.min(MAX_TTS_RETRIES, Math.max(0, Math.floor(requestedRetries)))
    : MAX_TTS_RETRIES;
  const normalized = {
    ...options,
    text: String(options.text ?? ''),
    per: finiteNumber(options.per ?? 7007, 7007),
    pdt: finiteNumber(options.pdt ?? 10159, 10159),
    spd: finiteNumber(options.spd ?? 5, 5),
    pit: finiteNumber(options.pit ?? 5, 5),
    vol: finiteNumber(options.vol ?? 5, 5),
    timeoutSeconds: positiveNumber(options.timeoutSeconds, DEFAULT_TTS_TIMEOUT_SECONDS),
    maxRetries,
  };
  if (!normalized.text.trim()) throw new TypeError('TTS text is required');
  if (normalized.voiceId != null && (normalized.mid != null || normalized.midExplicit)) {
    throw new TypeError('--voice-id and --mid are mutually exclusive');
  }
  if (normalized.voiceId != null) {
    const voices = await fetchVoiceLists({ postJson: normalized.postJson });
    const voice = voices.find((item) => Number(item.id) === Number(normalized.voiceId));
    if (!voice) throw new TypeError(`voice-id not found: ${String(normalized.voiceId)}`);
    normalized.mid = voice.tts_mid || DEFAULT_TTS_MID;
    if (voice.tts_per != null) normalized.per = Number(voice.tts_per);
    if (voice.tts_pdt != null) normalized.pdt = Number(voice.tts_pdt);
  }
  normalized.mid = String(normalized.mid || DEFAULT_TTS_MID);
  normalized.output = path.resolve(normalized.output || path.join(
    path.dirname(fileURLToPath(import.meta.url)), 'audio', 'tts-out.mp3',
  ));
  return normalized;
}

async function synthesizeTtsOnce(options) {
  const device = crypto.randomBytes(16).toString('hex');
  const time = String(Date.now());
  const sn = `huibo-ttsvc_${options.mid}-pc-${device}-${time}`;
  const params = {
    sn,
    ctp: 10,
    pdt: options.pdt,
    multiplex: 1,
    tex: `<speak>${escapeXml(options.text)}</speak>`,
    cuid: `pc-${device}`,
    lip: 0,
    spd: options.spd,
    pit: options.pit,
    vol: options.vol,
    per: options.per,
    aue: 3,
    ver: '3.5.7.eba3e85c',
    rate: 64,
    lan: 'ZH',
    xml: 1,
    mode: 0,
    text_ctrl: JSON.stringify({ llm_nlu: 1 }),
    time,
    audio_ctrl: JSON.stringify({ mid: options.mid }),
  };
  const authResponse = await callPostJson('/ai_anchor/tts/check_auth', params, {
    postJson: options.postJson,
  });
  const auth = authResponse?.data?.auth;
  if (!auth) throw new Error('TTS check_auth 未返回 auth');
  const chunks = [];
  const WebSocketCtor = options.WebSocket || options.webSocket || runtimeDependencies.WebSocket || WebSocket;
  await new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const wsCookie = options.cookie != null
      ? String(options.cookie)
      : (WebSocketCtor === WebSocket ? loadCookie() : '');
    const headers = { 'User-Agent': USER_AGENT, Origin: BASE };
    if (wsCookie) headers.Cookie = wsCookie;
    let ws;
    try {
      ws = new WebSocketCtor(
        `wss://tts.baidu.com/opentts?sn=${encodeURIComponent(sn)}`,
        ['websocket'],
        { headers },
      );
    } catch (error) {
      reject(asRetriableError(error));
      return;
    }
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (error) reject(error);
      else resolve();
    };
    timer = setTimeout(() => finish(
      makeError('TTS WebSocket timeout', { retriable: true }),
    ), options.timeoutSeconds * 1000);
    ws.on('open', () => {
      try {
        ws.send(JSON.stringify({
          type: 'START',
          data: { ...params, paragraph: 1, auth },
        }));
      } catch (error) {
        finish(asRetriableError(error));
      }
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        chunks.push(Buffer.from(data));
        return;
      }
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
      if (!text.trim().startsWith('{')) {
        chunks.push(Buffer.from(text, 'base64'));
        return;
      }
      try {
        const message = JSON.parse(text);
        if (Number(message.err_no) === 0) finish();
        else if (Number(message.err_no) > 0) {
          finish(new Error(safeBusinessError(message.err_detail || message.err_msg || 'TTS failed')));
        }
      } catch {
        // Non-protocol messages are ignored; final MP3 validation remains mandatory.
      }
    });
    ws.on('error', (error) => finish(asRetriableError(error)));
    ws.on('close', () => {
      if (!settled) {
        finish(chunks.length
          ? undefined
          : makeError('TTS WebSocket closed without audio', { retriable: true }));
      }
    });
  });
  if (!chunks.length) throw new Error('TTS 未返回音频数据');
  const audio = Buffer.concat(chunks);
  const published = atomicWriteMp3(options.output, audio);
  return {
    status: 'completed',
    ok: true,
    ...published,
    mid: options.mid,
  };
}

export async function synthesizeTts(options = {}, dependencies = {}) {
  const normalized = await resolveTtsOptions({
    ...options,
    ...(dependencies && typeof dependencies === 'object' ? dependencies : {}),
  });
  const retries = Math.min(MAX_TTS_RETRIES, Math.max(0, Number(normalized.maxRetries ?? MAX_TTS_RETRIES)));
  let lastError;
  let attemptsUsed = 0;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    attemptsUsed = attempt + 1;
    try {
      return await synthesizeTtsOnce(normalized);
    } catch (error) {
      lastError = error;
      if (error?.retriable !== true || attempt >= retries) break;
    }
  }
  throw makeError(
    `TTS failed after ${attemptsUsed} attempt(s): ${safeBusinessError(lastError?.message)}`,
  );
}

async function commandTts(args) {
  const options = parseTtsOptions(args);
  return synthesizeTts(options);
}

async function commandSite(args) {
  const requested = args._[1] || 'help';
  if (requested === 'help' || args.help === true) {
    return { status: 'completed', command: 'site help', ...siteCommandHelp() };
  }
  if (requested === 'routes') {
    return {
      status: 'completed',
      command: 'site routes',
      source: 'bb-browser observation',
      routes: SITE_ROUTES,
    };
  }

  const command = requested === 'qa' && args.recommend === true ? 'qa-recommend' : requested;
  const requests = buildSiteRequests(command, args);
  const results = [];
  for (const request of requests) {
    const response = await postJson(request.endpoint, request.body);
    const resultName = request.name || command;
    const summaryKind = resultName === 'tags' ? 'voice-tags'
      : resultName === 'languages' ? 'chat-languages'
        : resultName;
    results.push({ name: resultName, data: summarizeSiteResponse(summaryKind, response) });
  }

  if (command === 'home') {
    return {
      status: 'completed',
      command: 'site home',
      routes: SITE_ROUTES,
      balance: results[0]?.data || {},
    };
  }
  if (command === 'account') {
    return {
      status: 'completed',
      command: 'site account',
      account: results.find((item) => item.name === 'account')?.data || {},
      balance: results.find((item) => item.name === 'balance')?.data || {},
    };
  }
  if (command === 'subscription') {
    return {
      status: 'completed',
      command: 'site subscription',
      benefits: results.find((item) => item.name === 'benefits')?.data || {},
      recharge_packages: results.find((item) => item.name === 'rechargePackages')?.data || {},
      agreement: results.find((item) => item.name === 'agreement')?.data || {},
      products: results.find((item) => item.name === 'products')?.data || {},
    };
  }
  if (command === 'voices-catalog') {
    return {
      status: 'completed',
      command: 'site voices-catalog',
      private: results.find((item) => item.name === 'private')?.data || {},
      tags: results.find((item) => item.name === 'tags')?.data || {},
      languages: results.find((item) => item.name === 'languages')?.data || {},
    };
  }
  return { status: 'completed', command: `site ${command}`, ...results[0].data };
}

function help() {
  return {
    usage: 'node baidu-yijing.mjs scripts|script-result|gen-script|voices|drafts|tts|site <command>',
    safe_examples: [
      'node baidu-yijing.mjs scripts',
      'node baidu-yijing.mjs script-result --script-id 986992',
      'node baidu-yijing.mjs gen-script --title 标题 --supplement-content 补充 --reference-script 参考 --words 1000',
      'node baidu-yijing.mjs tts 文稿 --voice-id 3598 --out audio/result.mp3',
    ],
    note: 'gen-script first returns awaiting_user_confirmation; it will not create without exact confirmation arguments. --outline is a deprecated alias for --reference-script.',
  };
}

function shouldFail(result) {
  return ['failed', 'timeout', 'protocol_error', 'not_found', 'invalid_candidate'].includes(result?.status);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  if (!command || command === 'help' || args.help === true) return help();
  if (command === 'scripts') return commandScripts(args);
  if (command === 'script-result') return commandScriptResult(args);
  if (command === 'gen-script') return commandGenerateScript(args);
  if (command === 'voices') return commandVoices(args);
  if (command === 'drafts') return commandDrafts(args);
  if (command === 'tts') return commandTts(args);
  if (command === 'site') return commandSite(args);
  throw new TypeError(`unknown command: ${command}`);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
  } catch {
    return false;
  }
}

export { main, parseArgs };

if (isMainModule()) {
  try {
    const result = await main();
    output(result);
    if (shouldFail(result)) process.exitCode = 1;
  } catch (error) {
    output({ status: 'failed', error: safeBusinessError(error?.message) });
    process.exitCode = error instanceof TypeError || error instanceof RangeError ? 2 : 1;
  }
}
