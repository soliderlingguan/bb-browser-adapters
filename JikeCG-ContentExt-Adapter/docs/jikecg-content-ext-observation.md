# JikeCG `contentExt` 观测记录

> 观测日期：2026-08-17（Asia/Shanghai）
> 目标：`https://jikecg.com/home/contentExt`
> 工具：本机 `bb-browser` CLI（当前帮助显示 `open/snap/click/eval/network/source`）
> 证据类型：页面快照、DOM 属性、已加载 JavaScript、XHR/Fetch 请求；未保存浏览器会话、Cookie、Token、用户 ID、真实来源 URL、真实文案或临时上传 URL。

## 1. 页面交互状态

`bb-browser open` 返回页面标题“极客工具箱 - 文案提取”。初始页面快照显示：

- 主导航：站点主页、配音大师、素材解析、文案提取、电脑软件、个人中心、帮助文档；
- 功能页签：`contentExt`（文案提取）和 `log`（提取记录）；
- 文案提取页：链接文本框、粘贴按钮、解析并提取文案按钮、文件拖拽/上传区；
- 上传提示：MP3、MP4、WAV、MOV，文件不超过 300MB；
- 套餐信息入口和“点击购买”入口存在，但购买/续费不纳入 CLI。

切换到 `log` 后，DOM 快照显示：

- 关键词搜索框；
- “提取方式”自定义下拉框，源码明确 `链接提取=1`、`文件上传=2`；
- 自动刷新开关，文本为“自动刷新/手动刷新”，默认开启；
- 手动刷新按钮；
- 表格列 `# / 模式 / 状态 / 链接 / 时间 / 操作`；
- 每行“新窗口打开链接、查看文案、删除”；
- 分页与下一页按钮。

CLI 映射：

| 页面入口 | CLI | 安全级别 | 备注 |
|---|---|---|---|
| 文案提取链接输入 | `jikecg submit-url --url ...` | W2 | 默认只返回确认预览 |
| 文件拖拽/上传 | `jikecg submit-file --file ...` | W2 | 默认只做本地文件校验和确认预览 |
| 套餐信息 | `jikecg capability` | R1 | 只读取 `contentExt` 套餐 |
| 记录搜索/筛选/分页/刷新 | `jikecg logs` | R1 | `--kw/--mode/--page/--size` |
| 查看文案 | `jikecg detail --id ...` | R1 | 默认输出限长正文 |
| SRT 导出 | `jikecg detail --id ... --srt-out PATH` | W1 | 显式本地文件写入 |
| 删除记录 | `jikecg delete --id ... --confirm` | W3 | 页面有二次确认，CLI 有显式确认闸门 |

## 2. XHR/Fetch 与源码证据

页面网络记录确认 API origin 为 `https://api.jikecg.com`，请求使用 `token` header。为避免凭据出现在证据中，只记录结构和字段，不记录请求头值。

已确认接口：

| 功能 | 方法 | URL/endpoint | 参数/body |
|---|---|---|---|
| 能力额度 | GET | `/api/v1/user/getUserFunctionPackage` | `functionCode=contentExt` |
| 记录列表 | GET | `/api/v1/text/getContentExtLogList` | `kw/page/size`，可选 `mode` |
| 记录详情 | GET | `/api/v1/text/getContentExtLogDetail/:id` | 路径 ID |
| 链接提交 | POST | `/api/v1/text/urlGetText` | `{url}` |
| 上传凭证 | POST | `/api/v1/common/getQiniuUploadToken` | query `suffix` |
| 文件提交 | POST | `/api/v1/text/uploadFileGetText` | `{url}` |
| 删除记录 | POST | `/api/v1/text/deleteContentExtLog/:id` | 无 body |

`bb-browser source grep/eval` 对已加载 `contentExt` chunk 的确认：

1. `It(p)` 包装链接提交，调用 `/api/v1/text/urlGetText`；
2. `St(p)` 包装记录列表，调用 `/api/v1/text/getContentExtLogList`；
3. `$t(p)` 包装详情，调用 `/api/v1/text/getContentExtLogDetail/${p}`；
4. `Ft(p)` 包装删除，调用 `/api/v1/text/deleteContentExtLog/${p}`；
5. common chunk 的 `Ct(a)` 调用 `/api/v1/common/getQiniuUploadToken`，参数为 `suffix`；
6. 文件流程从凭证取 `uploadToken/key/domain`，调用 Qiniu SDK 完成 multipart 上传，再将对象 URL提交到 `/api/v1/text/uploadFileGetText`；
7. 代码根据 `code=405/402/406` 分别显示处理中、购买/续费、绑定提示；成功后提示进入提取记录，而不是把提交响应当成最终文案。

页面初始还读取 `systemVIP1` 套餐信息；CLI 只保留目标功能所需的 `contentExt` 额度接口，避免把其它功能混入独立适配器。

## 3. 状态与刷新逻辑

源码中的状态表为：

| 原始 status | 页面文本 | CLI state |
|---:|---|---|
| 0 | 解析中... | `processing` |
| 1 | 成功 | `succeeded` |
| 2 | 失败 | `failed` |
| 3 | 下载中...，可显示进度 | `processing` |
| 4 | 转译中... | `processing` |
| 其它 | 执行中兜底文本 | `unknown`，CLI 不臆造具体状态 |

源码设置记录页自动刷新定时器为约 3 秒，并在正在加载或静默刷新时抑制并发请求。CLI 不复制页面的无界自动刷新：`logs` 一次性读取，`watch` 才进行有界轮询。

点击“查看文案”时，页面按记录 ID 延迟读取详情并缓存；没有正文时显示“暂无提取结果”。CLI 只有匹配精确 `taskId/task_id` 且状态成功、有正文时才读取详情。

## 4. CLI 多模块实现

```text
jikecg.mjs                 薄入口
src/constants.mjs          常量与限制
src/errors.mjs             错误和脱敏
src/args.mjs               参数解析
src/contract.mjs           请求/响应纯契约
src/auth.mjs               Token 与目标 allowlist
src/transport.mjs          HTTP 与 timeout
src/upload.mjs              文件、凭证、multipart、SRT
src/commands-read.mjs       读取命令
src/commands-write.mjs      写命令与确认
src/commands-watch.mjs      有界任务观察
src/cli.mjs                 dispatch 与单行 JSON 输出
```

实现/测试证据：

- `routes/help` 不读取 Token、不发网络；
- 写命令未带 `--confirm` 时请求数为零；
- status 未观察值为 `unknown`；
- API base 只允许官方 HTTPS 或 loopback mock；
- upload host 必须通过 `--upload-host` 或 `JIKECG_UPLOAD_HOST` 显式配置，不固定某次观察到的 Qiniu 区域；
- `watch` 不再用记录 ID 冒充 task ID；
- SRT 只在显式 `--srt-out` 下原子写入，临时文件失败会清理；
- 列表、详情、凭证和临时 URL均经过白名单/脱敏，不进入 stdout 或测试夹具。

## 5. 只读与未执行边界

真实站点只读观测执行了页面打开、页签切换、记录列表加载、DOM/source/network 检查。未在真实站点执行链接提交、文件上传或删除；这些写路径仅由 loopback mock contract 测试验证。

建议的真实只读 smoke 命令仍限于：

```powershell
node jikecg.mjs routes
node jikecg.mjs capability
node jikecg.mjs logs --page 1 --size 10
node jikecg.mjs detail --id <record-id>
```

真实 Token、Cookie、用户 ID、来源链接、文案正文和临时凭证不得保存到仓库、日志或测试数据。
