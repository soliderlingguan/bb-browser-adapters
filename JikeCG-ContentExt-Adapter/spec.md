# JikeCG `contentExt` 独立适配器规范

本规范仅适用于 `jikecg.com/home/contentExt`。适配器必须保持独立目录、独立命令、独立认证和独立状态模型，不注册到其他网站的 CLI 入口。

## 1. 目标与证据

```text
target_domain: jikecg.com
target_route: /home/contentExt
api_base: https://api.jikecg.com/api/v1
evidence: DOM + loaded JavaScript + XHR/Fetch
```

页面功能、接口、状态和限制必须以 `bb-browser` 实测证据为准；源码仅用于解释已观察到的运行时行为。

## 2. 独立目录与命令

适配器根目录：

```text
E:\JikeCG-ContentExt-Adapter
```

唯一入口：

```powershell
node .\jikecg.mjs <command>
```

不得通过其他网站适配器转发或复用本适配器命令。

## 3. CLI 命令契约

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

所有命令输出单行 JSON；读取命令不得产生写入副作用。

## 4. 接口与状态

| 功能 | 方法 | 接口 |
|---|---|---|
| 能力额度 | GET | `/user/getUserFunctionPackage` |
| 提取记录 | GET | `/text/getContentExtLogList` |
| 记录详情 | GET | `/text/getContentExtLogDetail/:id` |
| 链接提交 | POST | `/text/urlGetText` |
| 上传凭证 | POST | `/common/getQiniuUploadToken` |
| 文件提交 | POST | `/text/uploadFileGetText` |
| 删除记录 | POST | `/text/deleteContentExtLog/:id` |

状态 `0/3/4` 归一化为 `processing`，`1` 为 `succeeded`，`2` 为 `failed`；未知值必须保留为 `unknown`。

提交返回 `task_id` 只表示任务已接收，不表示文案已完成。`watch` 必须使用有界 timeout、interval 和任务匹配规则。

## 5. 输入与文件约束

- 链接输入提取第一个 `http(s)` URL，并去除结尾中文标点。
- 文件仅允许 `.mp3`、`.mp4`、`.wav`、`.mov`。
- 文件大小上限为 300 MiB。
- `list: null`、缺少 `list` 和空数组都归一化为 `items: []`。
- 正文和嵌套字段必须设置最大长度。

## 6. 认证、脱敏与临时凭证

认证来源仅允许显式参数、`JIKECG_TOKEN_FILE` 或 `JIKECG_TOKEN`。Token、Cookie、用户 ID、授权头、签名、上传 key、上传 token、对象域名和临时 URL 不得进入 stdout、日志或测试夹具。

文件上传凭证只允许在进程内流转。上传域名由运行时配置决定，不能把一次观测到的区域 host 当作永久协议常量。

## 7. 副作用与确认

`submit-url`、`submit-file` 和 `delete` 默认只输出 `awaiting_user_confirmation`，不得读取 Token 或发起请求；只有显式 `--confirm` 才能执行。

业务码必须稳定映射：

```text
402 -> requires_purchase
405 -> processing
406 -> requires_binding
```

网络超时或 HTTP 状态不确定时禁止自动重放最终 POST，必须返回可恢复状态，由用户用任务 ID 查询。

## 8. 测试验收

必须同时通过：

1. 本地 `routes/help` 测试：无 Token、无网络可运行；
2. Mock contract 测试：验证 method、query、body、认证头和脱敏；
3. 确认门测试：未带 `--confirm` 时请求数为零；
4. 文件上传测试：验证 multipart 流程且不泄露临时凭证；
5. 只读实测：仅执行 `routes`、`capability`、`logs`、`detail`。

页面或接口变化时，应先让 contract test 失败，再修改本适配器；HTTP 200 或页面成功打开不能单独作为完成证明。
