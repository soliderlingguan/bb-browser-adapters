import {
  JIKECG_DEFAULT_WATCH_INTERVAL_SECONDS,
  JIKECG_DEFAULT_WATCH_TIMEOUT_SECONDS,
  JIKECG_MAX_WATCH_INTERVAL_SECONDS,
  JIKECG_MAX_WATCH_TIMEOUT_SECONDS,
} from './constants.mjs';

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

export function commandName(command) {
  return `jikecg ${command}`;
}

export function positiveSeconds(value, fallback, name, max) {
  const upperBound = max ?? JIKECG_MAX_WATCH_TIMEOUT_SECONDS;
  const number = Number(value ?? fallback);
  if (!Number.isFinite(number) || number <= 0 || number > upperBound) {
    throw new RangeError(`${name} must be greater than 0 and at most ${upperBound}`);
  }
  return number;
}

export function watchOptions(args = {}) {
  return {
    timeoutSeconds: positiveSeconds(
      args['timeout-seconds'],
      JIKECG_DEFAULT_WATCH_TIMEOUT_SECONDS,
      'timeout-seconds',
      JIKECG_MAX_WATCH_TIMEOUT_SECONDS,
    ),
    intervalSeconds: positiveSeconds(
      args['interval-seconds'],
      JIKECG_DEFAULT_WATCH_INTERVAL_SECONDS,
      'interval-seconds',
      JIKECG_MAX_WATCH_INTERVAL_SECONDS,
    ),
  };
}
