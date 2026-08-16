# 百度一镜 CLI 化规范

> 状态：已完成只读核心功能 CLI 化；写入型功能保持显式未实现边界。  
> 观测日期：2026-08-16（Asia/Shanghai）  
> 实现入口：`baidu-yijing.mjs`  
> 只读契约：`baidu-yijing-site.mjs`  

仓库原先没有根目录 `spec.md`；本文件以 `docs/superpowers/specs/2026-08-16-project-optimization-design.md` 为基线，将其中的 JSON stdout、兼容性、安全确认和禁止泄露约束落成可验收的站点 CLI 规范，并记录本轮反向检视结果。

## 1. 目标与证据范围

本规范把百度一镜网页的核心导航、列表、筛选、查询和订阅查看能力转换为稳定的 JSON CLI。抓取阶段使用已安装的 `bb-browser`，通过真实浏览器页面完成：

1. 打开实际链接目标 `https://yijing.baidu.com/#/home`；
2. 使用页面快照确认可见导航、表单、筛选器和按钮；
3. 点击只读导航，记录路由变化；
4. 使用 network 记录和页面内 `fetch` 观察只读请求的 endpoint、方法、默认 body 与响应字段；
5. 未点击购买、提交生成、上传、删除或克隆确认按钮。

用户消息中的 Markdown 显示文字是 `chatgpt.com`，但实际 href 是 `https://yijing.baidu.com/#/home`。本次实现以实际 href 为准；若目标应为 ChatGPT，必须另行建立独立 spec，不能复用本文件的路由或接口。

## 2. 观测到的两个 Web Shell

### 2.1 旧版 hash Shell

| 页面功能 | 实际路由 | CLI 只读命令 |
|---|---|---|
| 首页 | `/#/home` | `site home`、`site routes` |
| 直播间 | `/#/script` | `site live-rooms` |
| 互动配置 | `/#/faq` | `site qa`、`site qa-types`、`site qa-recommend`、`site qa-total` |
| 知识库 | `/#/knowledge` | `site knowledge` |
| 视频工具 | `/#/video/tools` | `site video-tools` |
| 视频作品 | `/#/video/works` | `site video-works` |
| 我的订阅 | `/#/coin-center?coin_tab=benefit` | `site subscription` |

旧版首页还显示星币余额、客服、服务协议、隐私政策和医疗数字人规则。订阅页包含权益包、星币充值、订单管理、充值购买和协议勾选；CLI 仅读取权益、充值包、协议状态和商品列表，不执行购买。

### 2.2 `/domesticvideo` Shell

| 页面功能 | 实际路由 | 观测到的交互 |
|---|---|---|
| 智能视频创作 | `/domesticvideo` | 内容编辑区、`电商`、`快速模式`、`设置`、`素材`、工具入口 |
| 万能 Agent | `/domesticvideo/agent` | 内容编辑区、模式、设置、素材、示例提示词 |
| 剧本写作 | `/domesticvideo/drama` | `剧本海外化` / `小说转剧本`、文件上传、改编想法、目标受众、开始生成 |
| 数字人 | `/domesticvideo/digital-human` | `我的形象` / `公共库`、点击克隆 |
| 声音 | `/domesticvideo/voice` | `我的音色` / `公共库`、点击克隆 |
| 我的 | `/domesticvideo/mine` | 我的创作、我的素材、Agent 草稿/成片、工具视频、短剧、收藏、搜索、时间倒序 |
| 工具入口 | `/domesticvideo/tools/*` | 视频参考、商品图生视频、视频翻译、数字人口播对口型、视频生成 |

剧本写作的实测输入约束为：中文剧本或中英文小说，支持 `doc/docx/txt`，文件小于 10MB；剧本模式提示总字符小于 20 万，小说模式提示总字符小于 200 万。CLI 当前只提供 `site drama-projects` 读取项目列表，不伪造生成或上传协议。

## 3. CLI 命令契约

入口统一为：

```powershell
node baidu-yijing.mjs site <command> [options]
```

### 3.1 本地只读命令

```powershell
node baidu-yijing.mjs site routes
```

`site routes` 不读取 Cookie、不访问网络，返回基于 bb-browser 观测固化的路由目录。

### 3.2 只读数据命令

```powershell
node baidu-yijing.mjs site home
node baidu-yijing.mjs site account
node baidu-yijing.mjs site live-rooms --page 1 --size 20 --start-date 2026-08-16 --end-date 2026-08-16
node baidu-yijing.mjs site qa --type-id 612098
node baidu-yijing.mjs site qa --recommend --type-id 612098 --page 1 --size 4
node baidu-yijing.mjs site qa-types
node baidu-yijing.mjs site qa-total
node baidu-yijing.mjs site knowledge --page 1 --size 20
node baidu-yijing.mjs site video-works --page 1 --size 70 --title ""
node baidu-yijing.mjs site video-tools
node baidu-yijing.mjs site drama-projects --page 1 --size 16
node baidu-yijing.mjs site voices-catalog --page 1 --size 24
node baidu-yijing.mjs site subscription
```

默认请求契约：

| 命令 | endpoint | 默认 body 语义 |
|---|---|---|
| `live-rooms` | `/ai_anchor/script/get_list` | `without_content=true`、第 1 页、20 条、全部频道 |
| `qa` | `/ai_anchor/qa/v2/list` | `question_type_id=612098` |
| `qa-recommend` | `/ai_anchor/qa/v2/recommend/list` | `page=1,size=20,question_type_id=612098` |
| `qa-types` | `/ai_anchor/qa/v2/question_type/list` | `{}` |
| `qa-total` | `/ai_anchor/qa/v2/ai_answer/total_num` | `{}` |
| `knowledge` | `/ai_anchor/script/ai/knowledge/list` | `page=1,num=20,mtime 降序` |
| `video-works` | `/ai_video/b_platform/video/list` | `pn=1,rn=70,title="",type=1,version=4` |
| `video-tools` | `/ai_anchor/agility/get_template` | `request_resource=9,show_type=1` |
| `drama-projects` | `/wizvideo/drama/project/list` | `page_num=1,page_size=16` |
| `voices-catalog` | `/wizvideo/tts/private/search` 等 | 私有音色第 1 页 24 条，并附标签和语言 |

`page` 范围为 1–10000，`size` 范围为 1–100；超出范围在本地拒绝，不发请求。

### 3.3 既有命令兼容性

以下命令保持原有行为和确认门槛：

```powershell
node baidu-yijing.mjs scripts
node baidu-yijing.mjs script-result --script-id <id>
node baidu-yijing.mjs gen-script ...
node baidu-yijing.mjs voices [query]
node baidu-yijing.mjs drafts
node baidu-yijing.mjs tts <text> ...
```

`gen-script` 仍必须先完成实时价格预检，并使用精确的创建、价格和替换确认；未知创建结果不得自动重 POST。

## 4. 输出规范

### 4.1 stdout

每次 CLI 调用 stdout 只输出一行 JSON。成功输出至少包含：

```json
{
  "status": "completed",
  "command": "site video-works",
  "count": 0,
  "items": []
}
```

列表命令统一使用 `count` 和 `items`；分类、余额、协议状态等对象使用明确的命名字段。不得把远端完整 envelope、请求头、Cookie、Token、签名、临时 URL 或原始响应体透传到 stdout。

### 4.2 stderr 与退出码

- 正常完成：退出码 0；
- 参数类型或范围错误：退出码 2，stdout 仍为安全错误 JSON；
- 网络、认证或远端业务失败：退出码 1，错误只保留 endpoint 路径和业务分类；
- 需要用户确认的既有写入命令：使用 `awaiting_user_confirmation`，不得隐式执行。

### 4.3 字段白名单

`baidu-yijing-site.mjs` 对列表记录采用字段白名单：知识库保留 `knowledge_id/name/status/mtime/file_type` 等；视频作品保留 `id/title/status/type/version/time` 等；权益和充值包只保留名称、价格、数量和产品代码等业务字段。URL、上传 key、Cookie、Token、secret、password、authorization、session、签名字段一律丢弃。

## 5. 写入边界

以下网页动作已观测到，但本轮不宣称已 CLI 化，因为尚未完成可重放、幂等、确认和失败恢复契约：

1. 直播间创建、开始制作和直播配置提交；
2. 问答库创建、AI 生成、手动添加、Excel 导入、编辑和删除；
3. 知识上传、编辑、删除和商品绑定；
4. Agent 视频生成、素材上传和工具视频生成；
5. 剧本上传、海外化/小说转剧本生成和文件下载；
6. 数字人形象克隆、音色克隆；
7. 充值、权益购买、订单支付。

这些功能不能因为按钮存在就直接猜测 API body。下一阶段必须先为每个动作补充：预检 endpoint、精确 body schema、确认 token/状态、异步任务 ID、轮询终态、重试边界、幂等键、取消/恢复行为和本地清理规则。

## 6. 对原 spec.md 的具体优化建议

### P0：明确真实目标和版本证据

- 将“显示文字”和“实际 href”分成两个字段，禁止把 `chatgpt.com` 标签误当成目标域名。
- 每次逆向记录观测日期、页面路由、CLI 版本、浏览器版本和证据类型（DOM、network、source、runtime）。
- 当前 `bb-browser` 实际 CLI 为 `0.14.2`：帮助中使用 `snap` 而不是文档中的 `snapshot`，且当前帮助未提供 `fetch`、`wait` 子命令。spec 应要求启动时做能力探测，并规定降级路径，避免文档命令与运行时不一致。

### P0：把“核心功能”拆成可验收矩阵

对每个网页功能增加以下字段：

```text
route
visible_entry
read_commands
write_commands
request_endpoint
request_method
request_body_schema
response_allowlist
async_state_machine
confirmation_gate
replay_test
```

没有 request schema、终态和 replay test 的功能只能标记为“已观测”，不能标记为“已实现”。

### P0：增加读写和副作用分级

建议固定为：`R0 本地`、`R1 远端只读`、`W1 可逆草稿`、`W2 计费/生成`、`W3 删除/发布`。默认只允许 R0/R1；W2/W3 必须提供预检 JSON、精确确认参数和用户可见的二次确认。订阅页的“去购买”、生成按钮和删除按钮不能进入默认自动化路径。

### P1：统一分页、筛选和空状态

原网页同时使用 `page/rn`、`pn/rn`、`page/num`、`page_num/page_size`，并出现 `list: null` 与空数组两种空状态。spec 应定义 CLI 统一参数 `--page/--size`，适配器负责映射，并把所有空状态归一为 `items: []`，同时保留 `count` 和 `has_more`（若服务端提供）。

### P1：补充安全字段策略

不能只规定“不要输出 Cookie”。还应给出递归字段黑名单、临时 URL 处理、原始 envelope 禁止项、上传临时文件生命周期、日志脱敏规则和错误消息长度上限。本实现将这些约束放在响应汇总层，而不是依赖调用者自觉过滤。

### P1：补充异步任务规范

剧本、Agent 视频、数字人和音色克隆都可能是异步任务。spec 应强制定义：`queued/processing/succeeded/failed/canceled/unknown`，轮询间隔和超时，网络失败是否可重试，未知 POST 结果是否禁止重放，以及恢复命令必须使用服务端任务 ID。

### P1：补充文件上传规范

剧本与 Excel 导入必须定义扩展名、大小、字符数、编码、临时文件目录、原子发布、失败清理和重复提交策略；不能只把网页的 placeholder 文案复制到 CLI help。

### P2：增加自动化验收和漂移检测

- `site routes` 必须在无 Cookie、无网络环境下通过；
- 所有 read command 使用 mock server 验证 endpoint、方法、body 和白名单；
- 每次真实 bb-browser 侦察只保存脱敏后的 route/endpoint/schema 摘要，不保存请求头、Cookie 或原始响应；
- 当网页路由、endpoint 或字段发生变化时，先失败在 schema/contract test，再进入实现修改；
- 运行 `node --test tests/*.test.mjs`、`node --check` 和一次受控 live read-only smoke test。

## 7. 本轮交付与限制

已交付：

- `baidu-yijing-site.mjs`：路由目录、只读 request builder、字段白名单和响应汇总；
- `baidu-yijing.mjs`：新增 `site` 命名空间，保留既有脚本/TTS 命令；
- `tests/baidu-yijing-site.test.mjs`：路由、范围、脱敏、mock endpoint 和本地-only 验证；
- 本 `spec.md`：交互证据、CLI 规范、写入边界和优化建议。

限制：

- 本轮没有调用任何写入型网页动作；
- `site` 命令覆盖的是已证实的只读核心功能，不把尚未完成的上传、生成、购买或删除包装成“已支持”；
- 真实运行仍需要浏览器登录态对应的本地认证配置，认证材料不进入输出或测试 fixture。
