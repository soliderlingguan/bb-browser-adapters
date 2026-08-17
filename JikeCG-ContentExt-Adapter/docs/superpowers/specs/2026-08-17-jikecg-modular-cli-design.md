# JikeCG 多模块 CLI 设计

## 目标

将 `JikeCG-ContentExt-Adapter` 从两个大文件重构为职责清晰的多模块 CLI，同时保持现有命令名、确认闸门、单行 JSON 输出和主要字段兼容，并把本次 `bb-browser` 运行时观察反映到实现与 `spec.md`。

## 运行时边界

只覆盖 `https://jikecg.com/home/contentExt` 的文案提取核心功能：能力额度、记录列表、详情/SRT 导出、链接提交、文件上传提交、任务观察、删除记录。真实站点只做只读验证；写操作只在显式 `--confirm` 后执行。

## 模块划分

```text
jikecg.mjs                         进程入口；只负责 main-module 检测与调用
src/
  constants.mjs                    站点、API、路由、限制、命令契约常量
  errors.mjs                       CLI 错误类型、错误脱敏、退出状态
  args.mjs                         argv 解析、命令命名、数值边界工具
  contract.mjs                     请求构造、URL/ID/文件校验、状态归一化、响应白名单与汇总
  auth.mjs                         Token 来源解析、API base allowlist、上传 host 配置
  transport.mjs                    HTTP 请求、超时、JSON 解析、响应大小限制
  upload.mjs                       文件 stat、Qiniu 凭证交换、multipart 上传、临时凭证内存流转
  commands-read.mjs                routes/help/capability/logs/detail 读取命令
  commands-write.mjs               submit-url/submit-file/delete 写命令与确认闸门
  commands-watch.mjs               有界任务轮询、精确 taskId 匹配、成功后详情读取
  cli.mjs                          dispatch、输出、主错误映射
jikecg-site.mjs                    兼容门面：re-export src/contract.mjs 的公共契约 API
```

### 边界规则

- `contract.mjs` 不读取环境变量、不读取文件、不发请求。
- `auth.mjs` 不发请求，只解析认证和允许的目标 origin。
- `transport.mjs` 不解释业务码，只返回带 `__http_status` 的 JSON envelope。
- `upload.mjs` 不决定 CLI 输出；对象 URL、upload token、key 只在模块内存中流转。
- command modules 只编排业务流程；输出字段由 contract 汇总函数统一控制。
- `cli.mjs` 是唯一进程输出点，保证 stdout 每次只输出一行 JSON。

## 兼容契约

保留：

```text
jikecg routes
jikecg capability
jikecg logs [--kw TEXT --mode 1|2 --page N --size N]
jikecg detail --id ID [--srt-out PATH]
jikecg submit-url --url URL [--confirm]
jikecg submit-file --file PATH [--confirm]
jikecg watch --task-id ID [--timeout-seconds N --interval-seconds N]
jikecg delete --id ID [--confirm]
```

读取命令默认远程只读；`detail --srt-out` 只有显式传入路径时才写文件。写命令没有 `--confirm` 时在本地完成参数/文件校验后返回 `awaiting_user_confirmation`，不得解析 Token 或发起网络请求。

## 关键修复

1. 原始 status 只把 `0/3/4` 映射为 `processing`、`1` 映射为 `succeeded`、`2` 映射为 `failed`；其它值统一为 `unknown`。
2. API base 只允许官方 `https://api.jikecg.com/api/v1`，或 loopback HTTP mock；禁止把 Token 发送到任意配置主机。
3. 上传 host 不再默认绑定一次观测到的区域；必须由 `--upload-host` 或 `JIKECG_UPLOAD_HOST` 提供，并只允许 HTTPS 官方/配置 host 或 loopback mock。
4. watch 只匹配 `taskId`/`task_id`，不再用记录 `id` 作为 task ID 的隐式回退；列表未返回 task ID 时返回有界 timeout/unknown。
5. 详情/SRT 导出与读取副作用在规范中分开；SRT 下载采用显式路径、大小上限和原子替换。
6. 详情正文继续白名单输出并限制长度，URL、token、cookie、authorization、signature 等敏感模式做二次脱敏。

## 测试策略

- 保留现有 subprocess CLI contract 测试，改为覆盖薄入口和模块边界。
- 先写失败测试：严格未知状态、base/上传 host allowlist、精确 taskId、显式 SRT 写入和凭证不出 stdout。
- 每个新模块添加纯函数测试；HTTP 流程继续使用 loopback mock server。
- 完成后运行 `npm test`、`node --check`（所有 `.mjs`）、`node jikecg.mjs routes`，并检查当前 worktree 只含 JikeCG 重构文件与必要文档。

## 不在范围内

不实现购买/续费、第三方登录、浏览器 localStorage 自动读取、真实写操作 smoke test、其它 JikeCG 页面和其它适配器。
