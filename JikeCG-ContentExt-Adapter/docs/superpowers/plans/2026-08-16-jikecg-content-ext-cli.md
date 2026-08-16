# JikeCG Content Extraction CLI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `https://jikecg.com/home/contentExt` 的已验证核心能力转换为安全、可复现的 Node.js CLI，并把实现过程中发现的契约缺口反映回 `spec.md`。

**Architecture:** 新增独立的 `jikecg.mjs` CLI 与 `jikecg-site.mjs` 契约模块，不改动现有 Baidu Yijing CLI。契约模块负责路由、请求构造、响应白名单、状态归一化和脱敏；CLI 负责参数解析、认证注入、只读请求，以及带显式确认的异步提交/文件上传。所有 stdout 只输出单行 JSON，凭证和临时 URL 只存在于进程内。

**Tech Stack:** Node.js >=22、内置 `fetch`/`FormData`、`node:test`、本地 HTTP mock server、`bb-browser` 观测证据。

## Global Constraints

- `site routes` 必须是无 Cookie、无网络的本地命令。
- 默认只允许 R0 本地和 R1 远程只读；提交、上传和删除必须显式 `--confirm`，不允许隐式重放。
- stdout 每次只输出一行 JSON；stderr 只输出诊断；成功退出码 0，参数错误 2，网络/认证/业务失败 1。
- 任何响应都必须经过字段白名单；不得输出 `token`、`password`、`cookie`、`authorization`、`userId`、临时 URL、原始 envelope 或原始请求头。
- 远程请求只使用已观察到的 `api.jikecg.com/api/v1` endpoint、方法和参数；未知 endpoint 不得猜测。
- 分页统一为 `--page`/`--size`，本地校验范围 `1..10000` / `1..100`；后端字段映射由适配器负责。
- 异步状态统一为 `queued/processing/succeeded/failed/canceled/unknown`，保留原始状态码仅在允许字段中映射。
- 真实站点验证只做只读 smoke test；不在验证中创建提取任务、上传文件或删除记录。

---

### Task 1: Freeze the observed JikeCG contract

**Files:**
- Create: `jikecg-site.mjs`
- Test: `tests/jikecg-site.test.mjs`
- Modify: `spec.md` only after implementation evidence is available

**Interfaces:**
- Produces `JIKECG_ROUTES`, `JIKECG_ENDPOINTS`, `buildJikecgRequest(command, args)`, `buildJikecgRequests(command, args)`, `sanitizeJikecgData(kind, value)`, `summarizeJikecgResponse(kind, response)`, `normalizeJikecgStatus(value)`, and `jikecgCommandHelp()`.
- `buildJikecgRequest` must return `{method, endpoint, query?, body?, safety}` and reject unknown commands or out-of-range pagination.

- [ ] **Step 1: Write failing tests for route and request contracts**

```js
test('content-ext request builders map observed methods and bodies', () => {
  assert.deepEqual(buildJikecgRequest('logs', {page: '2', size: '20', kw: 'demo'}), {
    method: 'GET', endpoint: JIKECG_ENDPOINTS.logs,
    query: {kw: 'demo', page: 2, size: 20}, safety: 'R1',
  });
  assert.deepEqual(buildJikecgRequest('submit-url', {url: 'https://example.test/video'}), {
    method: 'POST', endpoint: JIKECG_ENDPOINTS.submitUrl,
    body: {url: 'https://example.test/video'}, safety: 'W2',
  });
});
```

- [ ] **Step 2: Run the focused test and verify it fails because the module is absent**

Run: `node --test tests/jikecg-site.test.mjs`

Expected: FAIL with an import/module error, not a syntax error in the test.

- [ ] **Step 3: Implement the constants and request builders**

Observed endpoints: `GET /user/getUserFunctionPackage?functionCode=contentExt`, `GET /text/getContentExtLogList`, `GET /text/getContentExtLogDetail/:id`, `POST /text/deleteContentExtLog/:id`, `POST /text/urlGetText`, `POST /common/getQiniuUploadToken?suffix=:ext`, and `POST /text/uploadFileGetText`.

- [ ] **Step 4: Add recursive allowlist sanitization and status normalization**

Allowed log fields are limited to `id`, `mode`, `status`, `createTime`, `updateTime`, `hasContent`, `hasSrt`, `downloadProgress`, `downloadedBytes`, and `totalBytes`; detail output may add bounded `content` and `srtAvailable`. Source URLs and account identifiers are represented only as booleans or omitted.

- [ ] **Step 5: Run the focused test and verify it passes**

Run: `node --test tests/jikecg-site.test.mjs`

Expected: PASS with route, request, range, status, empty-list, and sanitization assertions.

---

### Task 2: Implement the CLI read surface

**Files:**
- Create: `jikecg.mjs`
- Modify: `package.json` only if a convenience script is useful
- Test: `tests/jikecg-cli.test.mjs`

**Interfaces:**
- Commands: `jikecg routes`, `jikecg capability`, `jikecg logs`, `jikecg detail --id`, and `jikecg help`.
- Authentication is supplied by `JIKECG_TOKEN` or a caller-provided token file path; the token is never serialized to stdout/stderr.
- `routes` and `help` must not initialize network or read authentication.

- [ ] **Step 1: Write failing tests for local routes and JSON/error contracts**

```js
test('routes is local-only and emits one JSON line without auth', async () => {
  const result = await runCli(['routes'], {env: {JIKECG_TOKEN: ''}});
  assert.equal(result.code, 0);
  assert.equal(result.stdoutLines.length, 1);
  assert.equal(result.json.command, 'jikecg routes');
});
```

- [ ] **Step 2: Run the focused test and verify the expected missing-entry failure**

Run: `node --test tests/jikecg-cli.test.mjs`

- [ ] **Step 3: Implement argument parsing, auth injection, request timeout, and safe error mapping**

Remote requests use the observed `token` header. Network and authentication failures must not include headers, token values, raw bodies, or source URLs in the error JSON.

- [ ] **Step 4: Implement `logs`, `detail`, and `capability` using the contract module**

Normalize `data.list === null` and missing lists to `items: []`; preserve `count`/`total` and `has_more` when the service provides enough information. `detail` returns bounded content only when explicitly requested.

- [ ] **Step 5: Run the focused test and verify it passes**

Run: `node --test tests/jikecg-cli.test.mjs`

---

### Task 3: Add explicitly gated submission and file-upload flows

**Files:**
- Modify: `jikecg-site.mjs`
- Modify: `jikecg.mjs`
- Test: `tests/jikecg-cli.test.mjs`

**Interfaces:**
- `submit-url --url <url>` and `submit-file --file <path>` default to a JSON `awaiting_user_confirmation` preview and do not make a write request.
- `--confirm` is required to submit; `--confirm` must not be accepted without the required input.
- File validation: `.mp3/.mp4/.wav/.mov`, size <= 300 MiB, regular file, and no directory traversal in generated local output paths.

- [ ] **Step 1: Write failing tests for confirmation gating and file validation**

```js
test('submit-url preview never calls the mock server', async () => {
  const result = await runCli(['submit-url', '--url', 'https://example.test/video']);
  assert.equal(result.code, 0);
  assert.equal(result.json.status, 'awaiting_user_confirmation');
  assert.equal(result.requestCount, 0);
});
```

- [ ] **Step 2: Run the focused test and verify it fails before the gated commands exist**

Run: `node --test tests/jikecg-cli.test.mjs`

- [ ] **Step 3: Implement link submission with observed URL normalization**

Extract the first `http(s)` URL from the supplied text, submit `{url}`, map observed codes `200/405/402/406`, and return only a task-created boolean plus a non-sensitive task-presence flag. Do not print the task ID unless the user explicitly requests a local follow-up query and the field is allowed by the final spec.

- [ ] **Step 4: Implement Qiniu credential exchange, multipart upload, and file submission**

Keep the upload token, upload key, upload URL, and response envelope in memory only. Submit the resulting URL internally to `/text/uploadFileGetText`; never print it.

- [ ] **Step 5: Add bounded task watch using read-only logs**

Default behavior remains one-shot; optional `--watch --timeout-seconds --interval-seconds` polls logs with a hard timeout and maps status values. No automatic replay after an uncertain POST.

- [ ] **Step 6: Run focused tests and verify preview, confirmed mock submission, upload validation, and timeout behavior**

Run: `node --test tests/jikecg-cli.test.mjs`

---

### Task 4: Complete verification and reverse-update the specification

**Files:**
- Modify: `spec.md`
- Create: `docs/jikecg-content-ext-observation.md`
- Test: `tests/jikecg-site.test.mjs`, `tests/jikecg-cli.test.mjs`

- [ ] **Step 1: Record only redacted observation evidence**

Document route, UI labels, endpoint/method/query/body shape, status mapping, upload constraints, auto-refresh interval, confirmation boundaries, and evidence type. Do not copy real user IDs, source URLs, content, tokens, cookies, or temporary upload URLs.

- [ ] **Step 2: Add the JikeCG contract matrix to `spec.md`**

For each feature require `route`, `visible_entry`, `read_commands`, `write_commands`, `request_endpoint`, `request_method`, `request_body_schema`, `response_allowlist`, `async_state_machine`, `confirmation_gate`, `replay_test`, and `evidence_timestamp`.

- [ ] **Step 3: Add concrete P0/P1/P2 fixes discovered by implementation**

Clarify token source precedence, URL redaction, `taskId` handling, unknown status behavior, repeated GET suppression, POST uncertainty handling, multipart temporary-file cleanup, detail-content size limits, and the distinction between “task accepted” and “task finished”.

- [ ] **Step 4: Run the complete verification set**

Run:

```powershell
$env:PYTHONUTF8='1'
npm test
node --check jikecg.mjs
node --check jikecg-site.mjs
node jikecg.mjs routes
```

Expected: existing tests and new tests pass; `routes` succeeds without a token or network.

- [ ] **Step 5: Run one live read-only smoke test with a real browser session**

Use `bb-browser` only to re-confirm the page route and read-only log/capability request shape. Do not create a task, upload a file, or delete a record. Save no session artifacts.

