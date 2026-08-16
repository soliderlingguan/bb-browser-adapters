# bb-browser adapters

This repository contains standalone site adapters for bb-browser.

Each website lives in its own directory and owns its CLI, contract specification, tests, and observation notes. Adapters must not import or route through another website adapter.

## Adapters

- `JikeCG-ContentExt-Adapter/` - `jikecg.com/home/contentExt`
- `Baidu-Yijing-Adapter/` - `yijing.baidu.com`

## Validate the JikeCG adapter

```powershell
Set-Location .\JikeCG-ContentExt-Adapter
npm test
node .\jikecg.mjs routes
```

## Validate the Baidu Yijing adapter

```powershell
Set-Location .\Baidu-Yijing-Adapter
npm install
npm test
node .\baidu-yijing.mjs site routes
```
