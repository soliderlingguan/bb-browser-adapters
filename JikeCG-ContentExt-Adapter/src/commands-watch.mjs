import {
  buildJikecgRequest,
  normalizeJikecgStatus,
  normalizeJikecgTaskId,
  summarizeJikecgResponse,
} from './contract.mjs';
import { commandName, positiveSeconds } from './args.mjs';
import {
  JIKECG_DEFAULT_WATCH_INTERVAL_SECONDS,
  JIKECG_DEFAULT_WATCH_TIMEOUT_SECONDS,
  JIKECG_MAX_WATCH_INTERVAL_SECONDS,
  JIKECG_MAX_WATCH_TIMEOUT_SECONDS,
} from './constants.mjs';
import { resolveJikecgToken } from './auth.mjs';
import { requestJikecg, requireSuccess } from './transport.mjs';

function extractRecords(payload) {
  return Array.isArray(payload?.data?.list) ? payload.data.list : [];
}

export function recordMatchesTask(record, taskId) {
  const target = String(taskId);
  return ['taskId', 'task_id'].some((key) => String(record?.[key] ?? '') === target);
}

export async function commandWatch(args, {
  resolveToken = resolveJikecgToken,
  request = requestJikecg,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const taskId = normalizeJikecgTaskId(args['task-id']);
  if (!taskId) throw new TypeError('task-id is required');
  const timeoutSeconds = positiveSeconds(
    args['timeout-seconds'],
    JIKECG_DEFAULT_WATCH_TIMEOUT_SECONDS,
    'timeout-seconds',
    JIKECG_MAX_WATCH_TIMEOUT_SECONDS,
  );
  const intervalSeconds = positiveSeconds(
    args['interval-seconds'],
    JIKECG_DEFAULT_WATCH_INTERVAL_SECONDS,
    'interval-seconds',
    JIKECG_MAX_WATCH_INTERVAL_SECONDS,
  );
  const token = await resolveToken(args);
  const deadline = Date.now() + timeoutSeconds * 1000;
  let lastState = 'unknown';
  while (Date.now() < deadline) {
    const requestSpec = buildJikecgRequest('logs', { page: 1, size: 100, kw: '' });
    const response = requireSuccess(await request(requestSpec, { token }), requestSpec.endpoint);
    const record = extractRecords(response).find((item) => recordMatchesTask(item, taskId));
    if (record) {
      lastState = normalizeJikecgStatus(record.status);
      if (lastState === 'failed') {
        return { status: 'failed', command: commandName('watch'), task_id: taskId, task_state: lastState };
      }
      if (lastState === 'succeeded' && (record.content || record.hasContent)) {
        const id = record.id;
        if (id == null) {
          return { status: 'timeout', command: commandName('watch'), task_id: taskId, task_state: 'unknown' };
        }
        const detailRequest = buildJikecgRequest('detail', { id });
        const detail = requireSuccess(await request(detailRequest, { token }), detailRequest.endpoint);
        return {
          status: 'completed',
          command: commandName('watch'),
          task_id: taskId,
          task_state: 'succeeded',
          detail: summarizeJikecgResponse('detail', detail),
        };
      }
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalSeconds * 1000, Math.max(100, remaining)));
  }
  return { status: 'timeout', command: commandName('watch'), task_id: taskId, task_state: lastState };
}
