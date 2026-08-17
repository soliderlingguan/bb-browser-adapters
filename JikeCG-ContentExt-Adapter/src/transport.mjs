import {
  JIKECG_API_BASE,
  JIKECG_DEFAULT_TIMEOUT_MS,
  JIKECG_MAX_RESPONSE_BYTES,
  JIKECG_SITE_URL,
} from './constants.mjs';
import { JikecgCliError, safeEndpoint } from './errors.mjs';
import { ensureApiBase } from './auth.mjs';

function envNumber(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function makeRequestUrl(base, endpoint, query) {
  const url = new URL(`${base}${endpoint}`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url;
}

export async function readJsonResponse(response, endpoint, { maxBytes = JIKECG_MAX_RESPONSE_BYTES } = {}) {
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new JikecgCliError('response exceeded the safe size limit', { type: 'protocol', endpoint });
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new JikecgCliError('service returned non-JSON data', { type: 'protocol', endpoint });
  }
}

export async function requestJikecg(
  request,
  { token, base, fetchImpl = globalThis.fetch } = {},
) {
  if (typeof fetchImpl !== 'function') throw new JikecgCliError('fetch is unavailable', { type: 'runtime' });
  const endpoint = safeEndpoint(request.endpoint);
  const root = ensureApiBase(base || process.env.JIKECG_BASE || JIKECG_API_BASE);
  const url = makeRequestUrl(root, request.endpoint, request.query);
  const headers = {
    accept: 'application/json, text/plain, */*',
    origin: JIKECG_SITE_URL,
    referer: `${JIKECG_SITE_URL}/home/contentExt`,
  };
  if (token) headers.token = token;
  let body;
  if (request.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(request.body);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), envNumber('JIKECG_REQUEST_TIMEOUT_MS', JIKECG_DEFAULT_TIMEOUT_MS));
  let response;
  try {
    response = await fetchImpl(url, {
      method: request.method || 'GET',
      headers,
      body,
      signal: controller.signal,
    });
  } catch (error) {
    const message = error?.name === 'AbortError' ? 'request timed out' : 'network request failed';
    throw new JikecgCliError(message, {
      type: error?.name === 'AbortError' ? 'timeout' : 'network',
      endpoint,
    });
  } finally {
    clearTimeout(timeout);
  }
  const payload = await readJsonResponse(response, endpoint);
  return { ...payload, __http_status: response.status };
}

export function requireSuccess(payload, endpoint) {
  if (Number(payload?.code) === 200) return payload;
  const code = Number.isFinite(Number(payload?.code)) ? Number(payload.code) : Number(payload?.__http_status) || 0;
  throw new JikecgCliError(`remote business failure (${code || 'unknown'})`, { type: 'business', endpoint });
}
