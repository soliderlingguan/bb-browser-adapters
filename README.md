# bb-browser adapters

This repository contains standalone site adapters for bb-browser.

Each website lives in its own directory and owns its CLI, contract specification, tests, and observation notes. Adapters must not import or route through another website adapter.

## Adapters

- `JikeCG-ContentExt-Adapter/` - `jikecg.com/home/contentExt`

## Validate the JikeCG adapter

```powershell
Set-Location .\JikeCG-ContentExt-Adapter
npm test
node .\jikecg.mjs routes
```
