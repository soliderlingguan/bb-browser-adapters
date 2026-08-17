# JikeCG `contentExt` 独立多模块 CLI 规范（v2）

本规范仅适用于 `jikecg.com/home/contentExt`。适配器必须保持独立目录、独立命令、独立认证和独立状态模型，不注册到其他网站的 CLI 入口。

## 1. 目标、范围与证据

```text
target_domain: jikecg.com
target_route: /home/contentExt
api_base: https://api.jikecg.com/api/v1
evidence: bb-browser page snapshot + DOM + loaded JavaScript + XHR/Fetch
```

仓库适配器目录为 `JikeCG-ContentExt-Adapter/`，唯一进程入口为 `jikecg.mjs`；业务实现位于 `src/`，不得由根入口复制业务逻辑。

本 CLI 覆盖：能力额度、记录列表、记录详情、SRT 导出、链接提交、文件上传提交、任务观察和记录删除。不覆盖购买/续费、个人中心、其它页面导航。

证据状态必须区分：

```text
observed       = bb-browser 运行时或已加载 JS 直接观察到
implemented    = 当前 CLI 已实现
mock_verified  = loopback contract 测试已验证
live_verified  = 真实站点只读命令已验证
```

HTTP 200、页面成功打开或提交接口返回 task ID 都不能单独证明最终业务完成。

## 2. 模块与职责

```text
jikecg.mjs                 进程薄入口，只调用 src/cli.mjs
src/constants.mjs          站点、API、endpoint、限制常量
src/errors.mjs             错误类型、敏感信息脱敏和退出码
src/args.mjs               argv 解析、命令名、轮询参数边界
src/contract.mjs           纯请求构造、输入校验、状态归一化和响应白名单
src/auth.mjs               Token 来源、API base 和 upload host allowlist
src/transport.mjs          HTTP、timeout、JSON 大小上限；不重试 POST
src/upload.mjs             本地文件、凭证交换、multipart 上传、SRT 原子写入
src/commands-read.mjs      capability/logs/detail
src/commands-write.mjs     submit-url/submit-file/delete 与确认闸门
src/commands-watch.mjs     精确 taskId 轮询和成功后详情读取
src/cli.mjs                dispatch 和唯一 stdout 输出点
jikecg-site.mjs            旧消费者兼容的 contract re-export 门面
```

`contract.mjs` 不读取环境、不读写文件、不发网络请求；认证、传输、上传和命令编排边界不得互相泄漏临时凭证。

## 3. CLI 命令契约

```text
jikecg routes
jikecg capability
jikecg logs [--kw TEXT --mode 1|2 --page N --size N]
jikecg detail --id ID [--srt-out PATH]
jikecg submit-url --url URL [--confirm]
jikecg submit-file --file PATH [--upload-host URL --confirm]
jikecg watch --task-id ID [--timeout-seconds N --interval-seconds N]
jikecg delete --id ID [--confirm]
```

所有命令必须输出单行 JSON。`routes` 和 `help` 不得读取 Token、不发网络请求。读取命令不改变远端业务状态；`detail --srt-out` 是用户显式指定后的本地 W1 文件写入，不应再笼统归入“完全无写入副作用”。

### 3.1 命令矩阵

| 命令 | 可见入口 | 安全级别 | 请求 | 关键输入 | 输出允许字段/状态 |
|---|---|---|---|---|---|
| `routes` | 页面/功能路由 | R0 | 无 | 无 | 路由元数据 |
| `capability` | 套餐信息 | R1 | `GET /user/getUserFunctionPackage`，`functionCode=contentExt` | Token | `billingMode/expireTime/remainingCount/getType/available/remainingDays` |
| `logs` | 提取记录 | R1 | `GET /text/getContentExtLogList` | `kw/page/size/mode` | `count/items/has_more`；禁止 `userId/url/srtUrl` |
| `detail` | 查看文案 | R1 | `GET /text/getContentExtLogDetail/:id` | 正整数 `id` | 白名单详情和限长正文 |
| `detail --srt-out` | SRT 导出 | W1 | 详情后按服务返回 URL `GET` | 显式本地路径 | `srt_path/srt_downloaded`；临时 URL 不输出 |
| `submit-url` | 解析并提取文案 | W2 | `POST /text/urlGetText`，body `{url}` | 第一个 http(s) URL | 预览或 `task_state/task_id` |
| `submit-file` | 文件上传 | W2 | 凭证 POST → multipart → `POST /text/uploadFileGetText` | 合法媒体文件、运行时 upload host | 预览或 `task_state/task_id` |
| `watch` | 自动刷新/记录查询 | R1 | 有界重复 `logs`，成功后 `detail` | 精确 `taskId` | `completed/timeout/failed` |
| `delete` | 删除记录 | W3 | `POST /text/deleteContentExtLog/:id` | 正整数 `id` | `deleted=true` |

## 4. 接口与请求约束

| 功能 | 方法 | 接口 | 参数/body | 证据 |
|---|---|---|---|---|
| 能力额度 | GET | `/user/getUserFunctionPackage` | query `functionCode=contentExt` | observed/implemented |
| 提取记录 | GET | `/text/getContentExtLogList` | query `kw,page,size`，`mode=1/2` 可选 | observed/implemented |
| 记录详情 | GET | `/text/getContentExtLogDetail/:id` | 路径正整数 ID | observed/implemented |
| 链接提交 | POST | `/text/urlGetText` | JSON `{url}` | observed/implemented |
| 上传凭证 | POST | `/common/getQiniuUploadToken` | query `suffix=mp3|mp4|wav|mov` | loaded JS/implemented |
| 文件上传 | POST | 运行时配置 upload host | multipart `token/key/file` | loaded JS/implemented |
| 文件提交 | POST | `/text/uploadFileGetText` | JSON `{url}` | loaded JS/implemented |
| 删除记录 | POST | `/text/deleteContentExtLog/:id` | 无 body | loaded JS/implemented |

API 请求使用 `token` header、`Origin: https://jikecg.com` 和 contentExt referer。CLI 不从浏览器 localStorage/Cookie 自动读取 Token。

## 5. 状态和异步模型

### 5.1 记录 status

只能按已观察值归一化：

| 原始值 | CLI state | 页面含义 |
|---:|---|---|
| `0` | `processing` | 解析中 |
| `1` | `succeeded` | 成功 |
| `2` | `failed` | 失败 |
| `3` | `processing` | 下载中，可带进度 |
| `4` | `processing` | 转译中 |
| 其它值 | `unknown` | 不得臆造 |

### 5.2 提交与 watch

提交返回 `taskId` 只表示任务已接收。CLI 必须返回 `task_state=queued`，不能把它标成 `succeeded`。

`watch` 的规则：

- `taskId` 必须通过白名单字符校验；
- 只匹配列表项的 `taskId` 或 `task_id`；禁止用记录 `id`、`recordId` 等字段猜测任务；
- 每次只读取 `page=1,size=100,kw=''` 的记录面；
- 默认 timeout=180 秒、interval=3 秒，timeout 最大 3600 秒、interval 最大 60 秒；
- 只有匹配记录为 `succeeded` 且有正文时才读取详情；
- 失败返回 `failed`；到达 deadline、没有匹配 taskId 或状态未知返回 `timeout/unknown`；
- GET 轮询可重复，最终 POST 在 HTTP/网络不确定时禁止自动重放。

页面的自动刷新是记录页 UI 行为，实测约 3 秒一次；CLI 默认不复制无界自动刷新，只有显式 `watch` 才轮询。

## 6. 输入、文件、输出与脱敏

- 链接文本提取第一个 `http(s)` URL，并移除结尾中文标点。
- 文件必须是普通文件，扩展名为 `.mp3`、`.mp4`、`.wav` 或 `.mov`，大小不超过 300 MiB。
- `list: null`、缺少 `list` 和空数组统一为 `items: []`；`total` 缺失时使用实际列表长度。
- 正文最大 100000 字符；单个字符串字段也必须限长。
- 列表/详情只输出字段白名单和 `has_source_url/has_content/has_srt` 布尔值，不输出 `userId`、来源 URL、SRT URL、Cookie、Token、授权头、签名或上传凭证。
- 正文中的 URL、`token=...`、`cookie=...`、`authorization=...`、`signature=...` 等敏感模式必须二次脱敏。
- SRT 下载必须显式给出本地路径，响应大小受限，使用临时文件后原子 rename；失败时清理临时文件。

## 7. 认证、目标与临时凭证

Token 来源优先级：显式 `--token`/`--token-file`，其次 `JIKECG_TOKEN_FILE`，最后 `JIKECG_TOKEN`。Token 只在进程内构造请求，不进入 stdout、stderr、日志或测试夹具。

API base 只允许：

```text
https://api.jikecg.com/api/v1
http(s)://localhost/...       # 仅 loopback mock
http(s)://127.0.0.1/...
http(s)://[::1]/...
```

非 loopback 配置必须使用 HTTPS；禁止将 API Token 发送到任意 host。上传 host 不得固定为一次观察到的区域 host，必须通过 `--upload-host` 或 `JIKECG_UPLOAD_HOST` 显式提供；非 loopback upload host 必须使用 HTTPS。上传 token、key、对象域名和临时 URL只在进程内流转。

## 8. 副作用与业务码

`submit-url`、`submit-file`、`delete` 在没有 `--confirm` 时：

```json
{"status":"awaiting_user_confirmation","confirmation":"re-run with --confirm"}
```

此阶段允许本地 URL/文件校验，但不得解析 Token、交换凭证、上传、提交或删除。

业务码稳定映射：

```text
200 -> task accepted / completed only for read or delete
402 -> requires_purchase
405 -> processing
406 -> requires_binding
```

响应状态、业务码或最终 POST 结果不确定时，返回可恢复错误；不得自动再次提交。用户可使用返回的 task ID 手动执行 `watch`。

## 9. 测试验收

必须同时通过：

1. `routes/help` 无 Token、无网络、单行 JSON；
2. contract 测试验证 method、query、body、认证头、字段白名单、严格 unknown status；
3. 确认门测试验证未带 `--confirm` 的请求数为零；
4. API base 和 upload host allowlist 测试验证拒绝前不调用 fetch；
5. 文件上传测试验证 multipart、凭证不出 stdout、upload host 无默认观测常量；
6. watch 测试验证精确 taskId、边界 timeout、成功后才 detail；
7. SRT 测试验证显式路径、大小上限、原子写入和临时文件清理；
8. 真实站点只读 smoke 仅执行 `routes`、`capability`、`logs`、`detail`，不提交、不上传、不删除。

## 10. 本次反向检视得到的规范优化建议

### P0：已在 v2 中修正

- 将“所有读取命令无写入副作用”改为副作用矩阵，单独标记 `detail --srt-out` 的显式 W1 文件写入。
- 将“未知 status”从宽松兼容改为严格 unknown，避免把未观察状态伪装成成功/失败。
- 将上传域名从实现常量改为显式运行时配置，并要求非 loopback 使用 HTTPS。
- 增加 API base allowlist，避免可配置 base 把认证头发送到非目标主机。
- 明确 task ID 与 record ID 不可互换，避免 watch 错配记录。

### P1：建议继续完善服务端/适配器协定

- 上传凭证响应应显式返回 `uploadEndpoint` 或 `region`；当前页面由 Qiniu SDK 运行时解析，CLI 不应猜测区域。
- 提交接口建议返回幂等键/服务端 request ID，并在规范中定义“HTTP 超时但服务端可能已接收”的恢复查询方式。
- 记录列表应稳定返回 `taskId`/`task_id`，否则提交后的 `watch` 无法只靠列表面精确关联。
- 为 `detail`、SRT 响应和 `content` 定义版本化 schema 与最大响应大小，而不是只描述“返回文案”。

### P2：可运维性增强

- 增加契约版本、观测时间和 API drift 指纹；页面或 JS endpoint 变化时先让 contract test 失败。
- 为每个命令补充 `observed/implemented/mock_verified/live_verified` 状态，避免把 mock 通过误写成真实站点完成。
- 把页面自动刷新间隔、分页上限、正文上限和上传限制集中为机器可读元数据，供 CLI help 和测试共同生成。
