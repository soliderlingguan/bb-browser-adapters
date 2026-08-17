import { buildJikecgRequest, summarizeJikecgResponse } from './contract.mjs';
import { commandName } from './args.mjs';
import { resolveJikecgToken } from './auth.mjs';
import { downloadSrtToFile } from './upload.mjs';
import { requestJikecg, requireSuccess } from './transport.mjs';

export async function commandCapability(args, {
  resolveToken = resolveJikecgToken,
  request = requestJikecg,
} = {}) {
  const token = await resolveToken(args);
  const requestSpec = buildJikecgRequest('capability', args);
  const response = requireSuccess(await request(requestSpec, { token }), requestSpec.endpoint);
  return {
    status: 'completed',
    command: commandName('capability'),
    capability: summarizeJikecgResponse('capability', response),
  };
}

export async function commandLogs(args, {
  resolveToken = resolveJikecgToken,
  request = requestJikecg,
} = {}) {
  const token = await resolveToken(args);
  const requestSpec = buildJikecgRequest('logs', args);
  const response = requireSuccess(await request(requestSpec, { token }), requestSpec.endpoint);
  return {
    status: 'completed',
    command: commandName('logs'),
    ...summarizeJikecgResponse('logs', response),
  };
}

export async function commandDetail(args, {
  resolveToken = resolveJikecgToken,
  request = requestJikecg,
  downloadSrt = downloadSrtToFile,
} = {}) {
  if (args['srt-out'] === true) throw new TypeError('srt-out requires a file path');
  const token = await resolveToken(args);
  const requestSpec = buildJikecgRequest('detail', args);
  const response = requireSuccess(await request(requestSpec, { token }), requestSpec.endpoint);
  const result = {
    status: 'completed',
    command: commandName('detail'),
    detail: summarizeJikecgResponse('detail', response),
  };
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
