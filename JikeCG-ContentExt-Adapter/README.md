# JikeCG contentExt 多模块 CLI

本目录是 `jikecg.com/home/contentExt` 的独立 CLI 适配器，使用 `bb-browser` 的页面快照、源码和网络证据建立契约，不依赖或注册到其它网站适配器。

## 使用

```powershell
node .\jikecg.mjs routes
node .\jikecg.mjs help
node .\jikecg.mjs capability
node .\jikecg.mjs logs --page 1 --size 10
node .\jikecg.mjs logs --kw 关键词 --mode 1
node .\jikecg.mjs detail --id ID
node .\jikecg.mjs detail --id ID --srt-out .\output.srt
node .\jikecg.mjs submit-url --url URL
node .\jikecg.mjs submit-url --url URL --confirm
node .\jikecg.mjs submit-file --file .\input.mp3
node .\jikecg.mjs submit-file --file .\input.mp3 --upload-host https://configured-upload-host.example --confirm
node .\jikecg.mjs watch --task-id TASK_ID --timeout-seconds 180 --interval-seconds 3
node .\jikecg.mjs delete --id ID
node .\jikecg.mjs delete --id ID --confirm
```

`submit-url`、`submit-file`、`delete` 必须显式追加 `--confirm` 才会执行写操作。文件提交还必须通过 `--upload-host` 或 `JIKECG_UPLOAD_HOST` 显式配置上传 host；非 loopback host 必须使用 HTTPS。

认证来源优先级：显式 `--token`/`--token-file`、`JIKECG_TOKEN_FILE`、`JIKECG_TOKEN`。Token、Cookie、上传凭证和临时 URL 不会写入输出、日志或测试夹具。

## 模块

```text
jikecg.mjs                 薄入口
src/constants.mjs          常量与限制
src/errors.mjs             错误和脱敏
src/args.mjs               参数解析
src/contract.mjs           请求/响应纯契约
src/auth.mjs               认证与目标 allowlist
src/transport.mjs          HTTP 与 timeout
src/upload.mjs              文件、Qiniu 凭证、multipart、SRT
src/commands-read.mjs       读取命令
src/commands-write.mjs      写命令与确认
src/commands-watch.mjs      有界任务观察
src/cli.mjs                 dispatch 与单行 JSON 输出
```

## 验证

```powershell
npm test
Get-ChildItem -Recurse -Filter '*.mjs' | ForEach-Object { node --check $_.FullName }
node .\jikecg.mjs routes
```

详细接口、状态机、证据和 `spec.md` 优化建议见：

- `spec.md`
- `docs\jikecg-content-ext-observation.md`
- `docs\superpowers\specs\2026-08-17-jikecg-modular-cli-design.md`
