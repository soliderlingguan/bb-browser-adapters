# JikeCG 多模块 CLI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 JikeCG contentExt CLI 拆分为可独立测试的多模块，同时保持现有命令、JSON 结构和确认边界，并修复本次运行时审计发现的规范漏洞。

**Architecture:** `jikecg.mjs` 变成薄进程入口；`src/contract.mjs` 负责纯契约/汇总，`src/auth.mjs` 负责认证与目标 allowlist，`src/transport.mjs` 负责 HTTP，`src/upload.mjs` 负责文件与临时凭证，三个 command 模块负责读/写/watch 编排，`src/cli.mjs` 负责 dispatch 与唯一 stdout 输出。根部 `jikecg-site.mjs` 只保留兼容 re-export。

**Tech Stack:** Node.js >=22、ESM、Node built-in `fetch/FormData/Blob`、`node:test`、loopback HTTP mock。

## Global Constraints

- 目标页面：`https://jikecg.com/home/contentExt`。
- API base：生产只允许 `https://api.jikecg.com/api/v1`；测试只允许 loopback HTTP。
- 所有进程 stdout 输出必须是单行 JSON；Token、Cookie、用户 ID、签名、上传凭证、临时对象 URL 不得输出或写入测试夹具。
- `submit-url`、`submit-file`、`delete` 必须显式 `--confirm` 才能读 Token 或发请求。
- status 只允许 `0/3/4 -> processing`、`1 -> succeeded`、`2 -> failed`；其它值为 `unknown`。
- 文件扩展名只允许 `.mp3/.mp4/.wav/.mov`，大小不超过 300 MiB。
- 不执行真实提交、上传或删除；真实站点只做只读观察。

## File Map

- Create: `src/constants.mjs` — endpoints、routes、limits、默认/官方 origin、命令契约常量。
- Create: `src/errors.mjs` — `JikecgCliError`、安全 endpoint/message、失败状态和错误 payload。
- Create: `src/args.mjs` — `parseArgs`、命令名、正数参数边界。
- Create: `src/contract.mjs` — 纯请求构造、输入校验、status/task 规范化、字段白名单、help。
- Create: `src/auth.mjs` — Token 文件/环境/显式参数解析、API base 与 upload host allowlist。
- Create: `src/transport.mjs` — URL 组装、认证请求、timeout、JSON/响应大小限制。
- Create: `src/upload.mjs` — 本地文件验证、Qiniu credential exchange、multipart upload、原子 SRT 下载。
- Create: `src/commands-read.mjs` — routes/help/capability/logs/detail。
- Create: `src/commands-write.mjs` — submit-url/submit-file/delete。
- Create: `src/commands-watch.mjs` — bounded watch 与成功后 detail。
- Create: `src/cli.mjs` — dispatch、stdout 单点输出、main module 检测。
- Modify: `jikecg.mjs` — 变为 `src/cli.mjs` 薄入口。
- Modify: `jikecg-site.mjs` — re-export contract API 兼容门面。
- Modify: `tests/jikecg-site.test.mjs` — 测试新 contract 模块和安全修复。
- Modify: `tests/jikecg-cli.test.mjs` — 测试 base/upload host、精确 task、SRT 路径和模块化入口。
- Modify: `spec.md` — 写回运行时证据和规范修复。
- Modify: `docs/jikecg-content-ext-observation.md` — 更新观测日期、源码证据、筛选/刷新/上传状态机。
- Create: `tests/jikecg-modules.test.mjs` — 纯模块边界测试。

### Task 1: Add failing module-boundary and safety tests

**Files:**
- Create: `tests/jikecg-modules.test.mjs`
- Modify: `tests/jikecg-site.test.mjs`
- Modify: `tests/jikecg-cli.test.mjs`

**Interfaces:**
- Tests import `src/contract.mjs`, `src/auth.mjs`, `src/args.mjs` directly.
- Expected new functions: `isAllowedApiBase`, `resolveUploadHost`, `recordMatchesTask`, `downloadSrtToFile`.

- [ ] **Step 1: Write failing tests for strict unknown status and exact task matching**

```js
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { normalizeJikecgStatus } from '../src/contract.mjs';
import { recordMatchesTask } from '../src/commands-watch.mjs';

test('unobserved status values remain unknown', () => {
  assert.equal(normalizeJikecgStatus(5), 'unknown');
  assert.equal(normalizeJikecgStatus('canceled'), 'unknown');
});

test('watch never matches a record id as a task id', () => {
  assert.equal(recordMatchesTask({ id: 7 }, '7'), false);
  assert.equal(recordMatchesTask({ task_id: 'task-7' }, 'task-7'), true);
});
```

- [ ] **Step 2: Write failing tests for base and upload-host allowlists**

```js
import { isAllowedApiBase, resolveUploadHost } from '../src/auth.mjs';

test('only official API or loopback mock is allowed', () => {
  assert.equal(isAllowedApiBase('https://api.jikecg.com/api/v1'), true);
  assert.equal(isAllowedApiBase('http://127.0.0.1:1234/api/v1'), true);
  assert.equal(isAllowedApiBase('https://attacker.example/api/v1'), false);
});

test('upload host must be explicit and valid', () => {
  assert.throws(() => resolveUploadHost(''), /upload host/i);
  assert.equal(resolveUploadHost('http://127.0.0.1:1234/'), 'http://127.0.0.1:1234/');
});
```

- [ ] **Step 3: Write failing tests for explicit SRT output and module entry**

```js
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';

test('detail srt output uses an atomic local path', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'jikecg-srt-'));
  const target = path.join(dir, 'out.srt');
  const fetchImpl = async () => new Response('1\\n00:00:00,000 --> 00:00:01,000\\nhello');
  await downloadSrtToFile('https://objects.example/s.srt', target, { fetchImpl });
  assert.match(await readFile(target, 'utf8'), /hello/);
  await rm(dir, { recursive: true, force: true });
});
```

- [ ] **Step 4: Run tests and verify they fail for missing modules/functions**

Run: `node --test tests/jikecg-modules.test.mjs tests/jikecg-site.test.mjs`

Expected: FAIL because `src/*.mjs` and new exported functions do not exist yet, not because of a test syntax error.

### Task 2: Extract constants, errors, args, contract, and compatibility façade

**Files:**
- Create: `src/constants.mjs`
- Create: `src/errors.mjs`
- Create: `src/args.mjs`
- Create: `src/contract.mjs`
- Modify: `jikecg-site.mjs`
- Test: `tests/jikecg-modules.test.mjs`, `tests/jikecg-site.test.mjs`

**Interfaces:**
- `src/contract.mjs` exports `JIKECG_ROUTES`, `JIKECG_ENDPOINTS`, limits, `buildJikecgRequest`, `normalizeJikecgUrl`, `normalizeJikecgStatus`, `normalizeJikecgTaskId`, `validateJikecgMediaFile`, `sanitizeJikecgData`, `summarizeJikecgResponse`, `summarizeJikecgSubmission`, `jikecgCommandHelp`.
- `jikecg-site.mjs` re-exports `export * from './src/contract.mjs'` and constants required by old consumers.

- [ ] **Step 1: Move pure constants and helpers without changing behavior except tested strict status**

```js
export const JIKECG_ENDPOINTS = Object.freeze({
  capability: '/user/getUserFunctionPackage',
  logs: '/text/getContentExtLogList',
  detail: '/text/getContentExtLogDetail',
  deleteLog: '/text/deleteContentExtLog',
  submitUrl: '/text/urlGetText',
  uploadToken: '/common/getQiniuUploadToken',
  submitFile: '/text/uploadFileGetText',
});
```

- [ ] **Step 2: Keep old imports working through `jikecg-site.mjs`**

```js
export * from './src/contract.mjs';
```

- [ ] **Step 3: Run focused tests and verify they pass**

Run: `node --test tests/jikecg-modules.test.mjs tests/jikecg-site.test.mjs`

Expected: PASS for pure contract, existing route/request/status/sanitization assertions.

### Task 3: Add authentication and transport modules

**Files:**
- Create: `src/auth.mjs`
- Create: `src/transport.mjs`
- Modify: `tests/jikecg-modules.test.mjs`
- Modify: `tests/jikecg-cli.test.mjs`

**Interfaces:**
- `resolveJikecgToken(args)` returns a token or throws a typed auth error; sources are explicit `--token`, `--token-file`, `JIKECG_TOKEN_FILE`, `JIKECG_TOKEN` in that order.
- `isAllowedApiBase(value)` returns boolean; `ensureApiBase(value)` throws an argument error for disallowed origins.
- `resolveUploadHost(value)` requires explicit `--upload-host`/`JIKECG_UPLOAD_HOST`, accepts HTTPS configured hosts and loopback HTTP mocks.
- `requestJikecg(request, options)` returns parsed JSON plus `__http_status`, and never retries POST.

- [ ] **Step 1: Add failing subprocess test proving disallowed base never receives a token**

```js
test('disallowed API base fails before fetch', async () => {
  const result = await runCli(['logs'], { base: 'https://attacker.example/api/v1' });
  assert.equal(result.code, 2);
  assert.match(result.json.error.message, /base|origin|allowed/i);
});
```

- [ ] **Step 2: Run the focused test and verify it fails against current arbitrary-base behavior**

Run: `node --test tests/jikecg-cli.test.mjs --test-name-pattern="disallowed API base"`

Expected: FAIL because current code accepts arbitrary HTTPS base.

- [ ] **Step 3: Implement auth and transport modules**

Use the official origin comparison plus loopback detection; build headers with `token` only after base validation; use `AbortController` and a bounded response body.

- [ ] **Step 4: Run focused tests and verify they pass**

Run: `node --test tests/jikecg-modules.test.mjs tests/jikecg-cli.test.mjs`

Expected: PASS with no token in stdout/stderr.

### Task 4: Extract upload and read/write/watch command modules

**Files:**
- Create: `src/upload.mjs`
- Create: `src/commands-read.mjs`
- Create: `src/commands-write.mjs`
- Create: `src/commands-watch.mjs`
- Modify: `tests/jikecg-modules.test.mjs`
- Modify: `tests/jikecg-cli.test.mjs`

**Interfaces:**
- `downloadSrtToFile(url, outputPath, {fetchImpl})` validates URL, enforces response size, writes temp then renames.
- `commandCapability(args, deps)`, `commandLogs(args, deps)`, `commandDetail(args, deps)` are read command functions.
- `commandSubmitUrl(args, deps)`, `commandSubmitFile(args, deps)`, `commandDelete(args, deps)` are gated write functions.
- `recordMatchesTask(record, taskId)` checks only `taskId` and `task_id`.
- `commandWatch(args, deps)` polls only `logs`, stops at deadline, and fetches detail after a matched succeeded record with content.

- [ ] **Step 1: Add failing tests for explicit upload host and exact watch behavior**

```js
test('confirmed file submission requires an upload host', async () => {
  const result = await runCli(['submit-file', '--file', file, '--confirm'], { base, uploadHost: '' });
  assert.equal(result.code, 2);
  assert.match(result.json.error.message, /upload host/i);
});
```

- [ ] **Step 2: Run focused tests and verify failure**

Run: `node --test tests/jikecg-cli.test.mjs --test-name-pattern="upload host|task id"`

Expected: FAIL because current code has a hardcoded Qiniu host and matches record `id`.

- [ ] **Step 3: Implement upload and command modules using dependency injection**

```js
const deps = { resolveToken, request, downloadSrt, uploadFile, sleep };
return commandLogs(args, deps);
```

Keep credentials and generated object URL local to `commandSubmitFile`; return only the existing `task_state` and sanitized `task_id`.

- [ ] **Step 4: Run the complete CLI contract tests**

Run: `node --test tests/jikecg-cli.test.mjs tests/jikecg-modules.test.mjs`

Expected: PASS for previews, confirmed mocks, upload multipart, watch timeout/success, redaction, and SRT output.

### Task 5: Replace the root entry with thin CLI dispatcher

**Files:**
- Create: `src/cli.mjs`
- Modify: `jikecg.mjs`
- Modify: `package.json`
- Test: `tests/jikecg-cli.test.mjs`

**Interfaces:**
- `runJikecg(args)` dispatches only known commands.
- `output(value)` is the only stdout writer.
- `jikecg.mjs` imports `parseArgs`, `runJikecg`, and `output` and contains no endpoint or business logic.

- [ ] **Step 1: Add a test asserting the entry has no endpoint implementation**

```js
test('root entry is a thin module loader', async () => {
  const source = await readFile(CLI, 'utf8');
  assert.doesNotMatch(source, /urlGetText|getContentExtLogList|FormData/);
});
```

- [ ] **Step 2: Run it and verify the current monolith fails**

Run: `node --test tests/jikecg-cli.test.mjs --test-name-pattern="thin module loader"`

Expected: FAIL because current `jikecg.mjs` contains endpoint and upload implementation.

- [ ] **Step 3: Implement `src/cli.mjs` and thin `jikecg.mjs`**

```js
import { isMainModule, output, parseArgs, runJikecg } from './src/cli.mjs';
if (isMainModule(import.meta.url, process.argv[1])) {
  try { output(await runJikecg(parseArgs(process.argv.slice(2)))); }
  catch (error) { output(errorPayload(error)); process.exitCode = exitCode(error); }
}
```

- [ ] **Step 4: Run CLI help/routes and all tests**

Run: `npm test; node --check jikecg.mjs; node --check src/cli.mjs; node jikecg.mjs routes`

Expected: all tests pass, `routes` emits exactly one JSON line with no Token/network.

### Task 6: Update spec and evidence docs from implementation review

**Files:**
- Modify: `spec.md`
- Modify: `docs/jikecg-content-ext-observation.md`

- [ ] **Step 1: Add a contract matrix to `spec.md`**

For every command document `visible_entry`, `safety`, request method, endpoint, query/body schema, response allowlist, async state behavior, confirmation rule, and whether it writes files.

- [ ] **Step 2: Record concrete implementation corrections**

Add: strict unknown status, API/upload host allowlist, explicit SRT side effect, exact task ID matching, no POST replay after uncertain response, auto-refresh is a page behavior not a default CLI loop, and `list` null/missing/empty normalization.

- [ ] **Step 3: Update observation evidence without secrets**

Include the live source facts: mode labels 1/2, 3-second page refresh, upload token endpoint, Qiniu credential fields, post-submit “go to records” flow, and details fetched lazily after clicking “查看文案”. Keep all token, user ID, source URL, content, and temporary URLs redacted.

- [ ] **Step 4: Run document and implementation checks**

Run:

```powershell
npm test
Get-ChildItem -Recurse -Filter '*.mjs' | ForEach-Object { node --check $_.FullName }
node jikecg.mjs routes
Select-String -Path spec.md,docs\jikecg-content-ext-observation.md -Pattern 'TBD|TODO|真实token|upload-z2.qiniup.com'
```

Expected: tests/checks pass; final search has no placeholders or leaked secrets/hardcoded observed upload host.

### Task 7: Final verification and branch review

**Files:**
- No additional production files.

- [ ] **Step 1: Run full verification from a clean CLI environment**

```powershell
Remove-Item Env:JIKECG_TOKEN,Env:JIKECG_TOKEN_FILE -ErrorAction SilentlyContinue
npm test
node jikecg.mjs routes
node jikecg.mjs help
```

- [ ] **Step 2: Inspect exact diff and status**

```powershell
git status --short
git diff --stat HEAD~6..HEAD
git diff --check
```

- [ ] **Step 3: Verify no unrelated adapter changes are staged**

```powershell
git diff --name-only main...HEAD
```

Expected: only `JikeCG-ContentExt-Adapter/**` and the worktree-ignore commit already on main; no other adapter directory changes.

- [ ] **Step 4: Commit implementation and documentation in focused commits**

```powershell
git add JikeCG-ContentExt-Adapter/src JikeCG-ContentExt-Adapter/jikecg.mjs JikeCG-ContentExt-Adapter/jikecg-site.mjs JikeCG-ContentExt-Adapter/tests
 git commit -m "refactor: split JikeCG CLI into modules"
git add JikeCG-ContentExt-Adapter/spec.md JikeCG-ContentExt-Adapter/docs
 git commit -m "docs: harden JikeCG content extraction contract"
```

