import { readFile, rename, mkdir, stat, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';

import { buildJikecgRequest, validateJikecgMediaFile } from './contract.mjs';
import { JIKECG_MAX_RESPONSE_BYTES } from './constants.mjs';
import { resolveUploadHost } from './auth.mjs';
import { JikecgCliError } from './errors.mjs';
import { readJsonResponse, requestJikecg, requireSuccess } from './transport.mjs';

export async function validateMediaPath(filePath) {
  const absolute = path.resolve(String(filePath || ''));
  let info;
  try {
    info = await stat(absolute);
  } catch {
    throw new JikecgCliError('file does not exist', { exitCode: 2, type: 'argument' });
  }
  if (!info.isFile()) throw new JikecgCliError('file must be a regular file', { exitCode: 2, type: 'argument' });
  const { extension } = validateJikecgMediaFile(absolute, info.size);
  return { absolute, size: info.size, extension: extension.slice(1) };
}

export async function downloadSrtToFile(srtUrl, outputPath, { fetchImpl = globalThis.fetch } = {}) {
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
  if (bytes.length > JIKECG_MAX_RESPONSE_BYTES) {
    throw new JikecgCliError('subtitle exceeded the safe size limit', { type: 'protocol' });
  }
  const target = path.resolve(String(outputPath));
  await mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  try {
    await writeFile(temp, bytes);
    await rename(temp, target);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
  return target;
}

function normalizeObjectDomain(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new JikecgCliError('upload credential did not include an object domain', { type: 'protocol' });
  const candidate = raw.startsWith('//') ? `https:${raw}` : (raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`);
  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new JikecgCliError('upload credential returned an invalid object domain', { type: 'protocol' });
  }
  if (!url.hostname) throw new JikecgCliError('upload credential returned an invalid object domain', { type: 'protocol' });
  return url.toString().replace(/\/+$/u, '');
}

export async function uploadFile(
  file,
  token,
  extension,
  { fetchImpl = globalThis.fetch, request = requestJikecg, base, uploadHost } = {},
) {
  const uploadUrl = resolveUploadHost(uploadHost || process.env.JIKECG_UPLOAD_HOST);
  const credentialRequest = buildJikecgRequest('upload-token', { suffix: extension });
  const credentialResponse = requireSuccess(
    await request(credentialRequest, { token, base, fetchImpl }),
    credentialRequest.endpoint,
  );
  const credential = credentialResponse?.data || {};
  const uploadToken = String(credential.uploadToken || '').trim();
  const key = String(credential.key || '').trim();
  const domain = normalizeObjectDomain(credential.domain);
  if (!uploadToken || !key) throw new JikecgCliError('upload credentials are incomplete', { type: 'protocol' });

  const form = new FormData();
  form.append('token', uploadToken);
  form.append('key', key);
  form.append('file', new Blob([await readFile(file.absolute)]), path.basename(file.absolute));
  const uploadResponse = await fetchImpl(uploadUrl, { method: 'POST', body: form });
  const uploadPayload = await readJsonResponse(uploadResponse, 'qiniu-upload');
  if (!uploadResponse.ok) throw new JikecgCliError('file upload failed', { type: 'network', endpoint: 'qiniu-upload' });
  const uploadedKey = String(uploadPayload?.key || key).trim();
  if (!uploadedKey) throw new JikecgCliError('file upload returned no key', { type: 'protocol', endpoint: 'qiniu-upload' });
  return `${domain}/${uploadedKey}`;
}
