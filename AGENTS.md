# FLICKLONG Studio

Feature-film AI director's studio written in **Blood 0.0.25** (backend, SQL store, migrations, prompt compilers, shot planner, continuity checks, procedural cinema concept renderer, RunPod/OpenAI/Gemini HTTP adapters, local + LLM Director agent, timeline & ffmpeg MP4 master export) with a zero-build vanilla ES-module browser UI served from `server/web_static/`.

## Layout

- `workspace.blood` — workspace manifest (`core`, `server`). `package.lock` is committed/locked.
- `core/` — pure film domain types, image/motion prompt compilers, continuity math (`core/continuity.blood`), Fountain parser, film-literate shot planner (`core/planner.blood`) + VM tests (`core/core_tests.blood`).
- `server/` — Blood HTTP server (`api*.blood`, `StudioApp.Root`), SQLite migrations & repositories (`schema.blood`, `store_*.blood`), generation jobs & approvals (`gen_jobs.blood`, `gen_providers*.blood`), procedural art renderer (`art*.blood`), audio processing (`audio_proc.blood`), timeline & export (`timeline_svc.blood`, `export_worker.blood`), agent brain (`agent_director.blood`, `agent_craft.blood`), demo seed (`seed.blood`), native tests (`integration_tests.blood`).
- `server/web_static/` — browser SPA (`index.html`, `styles.css`, `js/*.js` ES modules, no bundler needed).

## Commands (run from repo root)

Toolchain PATH on this machine:
```bash
export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"
```

Finish gates (all must pass):
```bash
blood test          # full workspace tests (native SQL/render/export tests + VM core tests)
blood check .       # type & effect check across all definitions (including uncalled helpers)
blood lint .        # exits 0 on advice-only output; blood-lint.json configures allowed rules
mkdir -p bin && blood build server.main -o bin/flicklong-server
```

Run the studio (SQLite DB defaults to `data/flicklong.db`; first start on an empty DB seeds the demo film *The Last Ferry*):
```bash
./bin/flicklong-server                 # http://127.0.0.1:8080
FLICK_PORT=8090 FLICK_DB_PATH=data/test.db ./bin/flicklong-server
```

## Blood v0.0.25 gotchas to respect when editing

- `let` (mutable by default — never `let mut`), no semicolons, no ternary, no `+` string concat (use `"${a}"`), no `as`.
- Copy `.clone()` strings in struct literals and loop/vector values; `.len()` returns `u64`; format integers with `"${n}"` (not `.to_str()`).
- `std.sys.argv_command` sets `stdout = Stream.Null`; use `std.sys.command(...)` + `std.sys.arg(...)` when stdout must be captured.
- `sql` raw `BEGIN/COMMIT` fails — batch `sql.Query` lists through `run_queries_tx` (`sql.tx_write`).
- Tests with SQLite (`sql.sqlite.Memory`/`Open`) require native engine; `render_local_take_now` / `advance_jobs` need `http.Client` in scope (`http.Client.Stub(http.ClientStubConfig.empty())` works offline for local jobs).

## Local vs cloud generation honesty

- **Offline out of the box ($0):** Studio Concept Art painter (RGBA pixel renderer → JPEG via `image` package) and Studio Motion Clip (`ffmpeg` Ken-Burns/motion MP4 at 1280×536 24fps) plus `ffmpeg` master MP4 export with CMX3600 EDL and CSV sidecars. UI labels these `Studio Concept Art (Local)` and `Studio Motion Clip (Local MP4)`.
- **Cloud adapters (need user keys in Settings):** RunPod Serverless ComfyUI workflows (`build_flux_api_workflow`, `build_wan_api_workflow`, `/run` + `/status` polling, S3/base64 output ingest), OpenAI Images API, Gemini image API, and OpenAI-compatible `/chat/completions` LLM brain for the Director agent. Keys live in `settings_kv` (`gen_keys`).
