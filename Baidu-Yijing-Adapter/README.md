# 百度一镜独立适配器

这是 `yijing.baidu.com` 的独立 bb-browser 适配器目录，不依赖其他网站适配器。

## 文件

- `baidu-yijing-adapter.mjs`：适配器公开协议面
- `baidu-yijing.mjs`：百度一镜 CLI 与传输实现
- `baidu-yijing-protocol.mjs`：脚本协议、字段和状态契约
- `baidu-yijing-site.mjs`：只读站点路由和请求契约
- `spec.md`：百度一镜专属规范

## 验证

```powershell
npm install
npm test
node .\baidu-yijing.mjs site routes
```

认证文件通过环境变量配置，禁止把 Cookie 或 Token 提交到仓库。
