import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseArgs, commandName } from './args.mjs';
import { JikecgCliError, errorExitCode, errorPayload, shouldFail } from './errors.mjs';
import { JIKECG_ROUTES, jikecgCommandHelp } from './contract.mjs';
import { commandCapability, commandDetail, commandLogs } from './commands-read.mjs';
import { commandDelete, commandSubmitFile, commandSubmitUrl } from './commands-write.mjs';
import { commandWatch } from './commands-watch.mjs';

export async function runJikecg(args = {}) {
  const command = args._?.[0] || 'help';
  if (command === 'help' || args.help === true) {
    return { status: 'completed', command: commandName('help'), ...jikecgCommandHelp() };
  }
  if (command === 'routes') {
    return { status: 'completed', command: commandName('routes'), source: 'bb-browser observation', routes: JIKECG_ROUTES };
  }
  if (command === 'capability') return commandCapability(args);
  if (command === 'logs') return commandLogs(args);
  if (command === 'detail') return commandDetail(args);
  if (command === 'delete') return commandDelete(args);
  if (command === 'submit-url') return commandSubmitUrl(args);
  if (command === 'submit-file') return commandSubmitFile(args);
  if (command === 'watch') return commandWatch(args);
  throw new JikecgCliError(`unknown command: ${command}`, { exitCode: 2, type: 'argument' });
}

export function output(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

export function isMainModule(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return path.resolve(fileURLToPath(importMetaUrl)) === path.resolve(argv1);
  } catch {
    return false;
  }
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const result = await runJikecg(parseArgs(argv));
    output(result);
    if (shouldFail(result)) process.exitCode = 1;
    return result;
  } catch (error) {
    output(errorPayload(error));
    process.exitCode = errorExitCode(error);
    return null;
  }
}
