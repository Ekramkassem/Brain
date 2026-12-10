# OrderFlow Brain Studio

Standalone NinjaTrader 8 OrderFlow Context Brain (C# indicators running outside NT8) with an interactive 40-Range Volumetric Footprint chart, Signal Lab, Combination Lab, risk-management backtester and a Chart Signal Creator.

Full history and architecture: [PROJECT-DOCUMENTATION.md](PROJECT-DOCUMENTATION.md) · previous handoff: [Brain-Handoff.md](Brain-Handoff.md), [CONTINUE-HERE.md](CONTINUE-HERE.md).

## Mode A — Standalone desktop (Windows)

```powershell
dotnet build BrainStandaloneHost/BrainStandaloneHost.csproj -c Release --no-restore
node nq-brain-server.cjs        # UI on http://127.0.0.1:4190, NT8 bridge on 127.0.0.1:4191
```

Session data lives in `.brain-cache/` (not in git). Rebuild it from your raw NQ tick exports with `nq-run-standalone.cjs` (see Brain-Handoff.md).

## Mode B — Edit in Google AI Studio, stream data from your PC

The `app/` folder is plain HTML/CSS/JS, so it can be edited and previewed anywhere. The heavy engine and your live NT8 feed stay on your PC:

1. On your PC run `node nq-brain-server.cjs` (CORS is enabled).
2. Expose it: `cloudflared tunnel --url http://127.0.0.1:4190` (or ngrok) and copy the https URL.
3. Open the UI hosted in AI Studio with `?api=<that-url>` once. It is saved in `localStorage.ofb_apiBase`; use `?api=` to clear it.

`app/apibase.js` rewrites every `/api/*` fetch and the live SSE stream to that base. With no base set, everything stays same-origin (desktop mode).

## Back to desktop

`git pull` the edited files; no conversion needed.

## Not in git (too large / machine-specific)

`.brain-cache/`, `reports/`, `nq-*-data.js` bundles, raw tick files, `BrainStandaloneHost/bin|obj`. Regenerate them locally.
