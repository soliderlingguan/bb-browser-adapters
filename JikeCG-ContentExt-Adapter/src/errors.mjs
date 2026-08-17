export class JikecgCliError extends Error {
  constructor(message, { exitCode = 1, type = 'runtime', endpoint = '' } = {}) {
    super(message);
    this.name = 'JikecgCliError';
    this.exitCode = exitCode;
    this.type = type;
    this.endpoint = endpoint;
  }
}

export function safeEndpoint(endpoint) {
  return String(endpoint || '').replace(/[\r\n]/g, '').slice(0, 160);
}

export function safeMessage(message) {
  return String(message || 'error')
    .replace(/https?:\/\/[^\s]+/gi, '[redacted-url]')
    .replace(/(?:token|password|cookie|authorization|secret|signature)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .slice(0, 240);
}

export function isArgumentError(error) {
  return error instanceof TypeError || error instanceof RangeError;
}

export function errorPayload(error) {
  return {
    status: 'failed',
    error: {
      type: error?.type || (isArgumentError(error) ? 'argument' : 'runtime'),
      ...(error?.endpoint ? { endpoint: safeEndpoint(error.endpoint) } : {}),
      message: safeMessage(error?.message),
    },
  };
}

export function errorExitCode(error) {
  return Number.isInteger(error?.exitCode) ? error.exitCode : (isArgumentError(error) ? 2 : 1);
}

export function shouldFail(result) {
  return ['failed', 'processing', 'timeout', 'requires_purchase', 'requires_binding', 'unknown']
    .includes(result?.status);
}
