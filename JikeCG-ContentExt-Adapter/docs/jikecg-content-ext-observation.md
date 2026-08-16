# JikeCG `contentExt` 观测记录

> 观测日期：2026-08-16（Asia/Shanghai）  
> 目标：`https://jikecg.com/home/contentExt`  
> 工具：`bb-browser 0.14.2`  
> 证据类型：页面快照、DOM 属性、已加载 JS、XHR/Fetch 请求；未保存浏览器会话、Cookie、Token、用户 ID、真实来源 URL、真实文案或临时上传 URL。

## 1. 页面与可见交互

页面标题为“极客工具箱 - 文案提取”，主导航包含“站点主页、配音大师、素材解析、文案提取、电脑软件、个人中心、帮助文档”。当前功能区有两个模式：

| 可见入口 | DOM/交互 | CLI 映射 | 安全级别 |
|---|---|---|---|
| 文案提取 | 文本输入、粘贴、解析并提取文案 | `jikecg submit-url --url ...` | W2，默认预览 |
| 文案提取 | 文件选择/拖拽；`.mp3/.mp4/.wav/.mov`，不超过 300MB | `jikecg submit-file --file ...` | W2，默认预览 |
| 提取记录 | 关键词搜索、提取方式筛选、分页、手动刷新、自动刷新 | `jikecg logs` | R1 |
| 提取记录 | 查看文案、导出 `.SRT` | `jikecg detail --id ... [--srt-out ...]` | R1/W1 |
| 提取记录 | 删除记录，页面要求二次确认 | `jikecg delete --id ... --confirm` | W3 |
| 套餐信息 | 剩余天数、剩余次数、购买入口 | `jikecg capability` | R1；购买不 CLI 化 |

页面初始加载会读取 `systemVIP1` 和 `contentExt` 套餐状态；`contentExt` 响应字段已确认包括 `billingMode`、`expireTime`、`remainingCount`、`getType`、`available`、`remainingDays`。CLI 只保留这些业务字段，不复制页面缓存中的认证信息。

## 2. 已确认请求契约

API base 为 `https://api.jikecg.com/api/v1`。页面的请求拦截器从浏览器用户信息中读取 Token，并以 `token` 请求头发送；CLI 使用 `JIKECG_TOKEN` 或 `JIKECG_TOKEN_FILE`，不读取或写入浏览器 localStorage。

| 功能 | 方法 | endpoint | 参数/body | 观测结论 |
|---|---|---|---|---|
| 套餐状态 | GET | `/user/getUserFunctionPackage` | query `functionCode=contentExt` | 只读 |
| 记录列表 | GET | `/text/getContentExtLogList` | query `kw,page,size`，可选 `mode=1/2` | 默认 `page=1,size=10` |
| 记录详情 | GET | `/text/getContentExtLogDetail/:id` | 路径 ID | 返回文案和可选 SRT 地址 |
| 记录删除 | POST | `/text/deleteContentExtLog/:id` | 无 body | 页面二次确认；CLI 必须 `--confirm` |
| 链接提交 | POST | `/text/urlGetText` | `{url}` | 返回任务 ID；属于 W2 |
| 上传凭证 | POST | `/common/getQiniuUploadToken` | query `suffix=mp3/mp4/wav/mov` | 临时凭证，仅进程内使用 |
| 文件提交 | POST | `/text/uploadFileGetText` | `{url: uploadedObjectUrl}` | 上传后提交；属于 W2 |

分享链接输入在页面脚本中被归一化为输入文本中的第一个 `http(s)` URL；CLI 保留该行为，并去掉末尾中文句号/括号等复制文本标点。

## 3. 记录状态与异步逻辑

页面状态映射：

| 原始 status | 页面含义 | CLI state |
|---:|---|---|
| 0 | 解析中 | `processing` |
| 1 | 成功 | `succeeded` |
| 2 | 失败 | `failed` |
| 3 | 下载中 | `processing` |
| 4 | 转译中 | `processing` |
| 其他 | 未知 | `unknown` |

记录列表字段观测到 `id/userId/url/mode/content/srtUrl/status/hasContent/hasSrt/createTime/updateTime/downloadProgress/downloadedBytes/totalBytes`。CLI 不输出 `userId`、`url`、`srtUrl` 或任意认证/临时字段，只输出 `has_source_url`、`has_content`、`has_srt` 布尔值；详情文案中的 URL 会被替换为 `[redacted-url]` 并限制长度。

页面在“自动刷新”打开且处于记录页时约每 3 秒请求一次记录列表；CLI 默认只请求一次，`watch` 才允许轮询，并要求明确超时和间隔上限，避免把页面自动刷新无界复制到脚本。

## 4. CLI 实现与验收边界

实现文件：

- `jikecg-site.mjs`：路由、请求构造、状态归一化、字段白名单、响应汇总。
- `jikecg.mjs`：认证、请求、上传、显式确认、轮询和单行 JSON 输出。
- `jikecg.mjs`：独立 CLI 入口，不依赖其他网站适配器。
- `tests/jikecg-site.test.mjs`、`tests/jikecg-cli.test.mjs`：契约、mock endpoint、确认闸门、脱敏和上传流程测试。

可复现示例：

```powershell
node jikecg.mjs routes
node jikecg.mjs routes
node jikecg.mjs logs --page 1 --size 10
node jikecg.mjs detail --id <record-id>
node jikecg.mjs submit-url --url <video-url>       # 只输出 awaiting_user_confirmation
node jikecg.mjs submit-url --url <video-url> --confirm
node jikecg.mjs submit-file --file <media-file>    # 只输出 awaiting_user_confirmation
node jikecg.mjs delete --id <record-id>            # 只输出 awaiting_user_confirmation
```

真实写入、上传和删除未在本次浏览器观测中执行；这些路径由本地 mock 测试验证，并在 CLI 中保留显式 `--confirm`。真实站点 smoke test 只允许 `routes`、`capability`、`logs`、`detail` 等只读命令。
