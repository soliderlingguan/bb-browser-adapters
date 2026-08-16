# JikeCG contentExt 独立适配器

本目录只包含 `jikecg.com/home/contentExt` 的 CLI 适配器，不依赖、也不注册到其他网站适配器。

## 使用

```powershell
node .\jikecg.mjs routes
node .\jikecg.mjs capability
node .\jikecg.mjs logs --page 1 --size 10
node .\jikecg.mjs detail --id ID
node .\jikecg.mjs submit-url --url URL
node .\jikecg.mjs submit-file --file PATH
node .\jikecg.mjs watch --task-id ID
node .\jikecg.mjs delete --id ID
```

`submit-url`、`submit-file`、`delete` 必须显式追加 `--confirm` 才会执行写操作。认证通过 `JIKECG_TOKEN_FILE` 或 `JIKECG_TOKEN` 提供；Token 不写入输出和测试夹具。

## 验证

```powershell
npm test
```

详细契约见同目录 `spec.md`，浏览器证据见 `docs\jikecg-content-ext-observation.md`。
