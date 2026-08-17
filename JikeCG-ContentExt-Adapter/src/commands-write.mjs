import { buildJikecgRequest, summarizeJikecgSubmission } from './contract.mjs';
import { commandName } from './args.mjs';
import { resolveJikecgToken } from './auth.mjs';
import { validateMediaPath, uploadFile } from './upload.mjs';
import { requestJikecg, requireSuccess } from './transport.mjs';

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

export async function commandDelete(args, {
  resolveToken = resolveJikecgToken,
  request = requestJikecg,
} = {}) {
  const requestSpec = buildJikecgRequest('delete', args);
  if (args.confirm !== true) return preview('delete', { safety: 'W3', record_id: String(args.id) });
  const token = await resolveToken(args);
  requireSuccess(await request(requestSpec, { token }), requestSpec.endpoint);
  return { status: 'completed', command: commandName('delete'), deleted: true };
}

export async function commandSubmitUrl(args, {
  resolveToken = resolveJikecgToken,
  request = requestJikecg,
} = {}) {
  const requestSpec = buildJikecgRequest('submit-url', args);
  if (args.confirm !== true) return preview('submit-url', { safety: 'W2', source_url_present: true });
  const token = await resolveToken(args);
  const response = await request(requestSpec, { token });
  return taskResult('submit-url', response);
}

export async function commandSubmitFile(args, {
  resolveToken = resolveJikecgToken,
  request = requestJikecg,
  upload = uploadFile,
} = {}) {
  const file = await validateMediaPath(args.file);
  if (args.confirm !== true) {
    return preview('submit-file', {
      safety: 'W2',
      file_extension: `.${file.extension}`,
      file_size_bytes: file.size,
    });
  }
  const token = await resolveToken(args);
  const uploadedUrl = await upload(file, token, file.extension, {
    base: args.base,
    uploadHost: args['upload-host'],
    request,
  });
  const requestSpec = buildJikecgRequest('submit-file', { uploadedUrl });
  const response = await request(requestSpec, { token });
  return taskResult('submit-file', response);
}

export { preview };
