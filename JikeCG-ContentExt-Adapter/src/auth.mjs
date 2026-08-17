import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { JIKECG_API_BASE, JIKECG_API_ORIGIN } from './constants.mjs';
import { JikecgCliError } from './errors.mjs';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function parseUrl(value, name) {
  try {
    return new URL(String(value));
  } catch {
    throw new JikecgCliError(`invalid ${name}`, { exitCode: 2, type: 'argument' });
  }
}

function isLoopback(url) {
  return LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
}

export function isAllowedApiBase(value) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    return false;
  }
  const path = url.pathname.replace(/\/+$/u, '');
  const official = url.protocol === 'https:'
    && url.origin === JIKECG_API_ORIGIN
    && path === '/api/v1'
    && !url.username
    && !url.password
    && !url.search
    && !url.hash;
  const mock = isLoopback(url)
    && ['http:', 'https:'].includes(url.protocol)
    && !url.username
    && !url.password
    && !url.search
    && !url.hash;
  return official || mock;
}

export function ensureApiBase(value = process.env.JIKECG_BASE || JIKECG_API_BASE) {
  const raw = String(value).trim().replace(/\/+$/u, '');
  if (!isAllowedApiBase(raw)) {
    throw new JikecgCliError('JIKECG_BASE must be the official API base or a loopback mock', {
      exitCode: 2,
      type: 'argument',
    });
  }
  return raw;
}

export function resolveUploadHost(value = process.env.JIKECG_UPLOAD_HOST) {
  const raw = String(value || '').trim();
  if (!raw) {
    throw new JikecgCliError('upload host must be provided with --upload-host or JIKECG_UPLOAD_HOST', {
      exitCode: 2,
      type: 'argument',
    });
  }
  const url = parseUrl(raw, 'upload host');
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) {
    throw new JikecgCliError('upload host must be a clean HTTP(S) origin/path', { exitCode: 2, type: 'argument' });
  }
  if (url.protocol === 'http:' && !isLoopback(url)) {
    throw new JikecgCliError('non-loopback upload host must use HTTPS', { exitCode: 2, type: 'argument' });
  }
  return url.toString();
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
