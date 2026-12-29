# AI Agent via OpenRouter-Compatible API — Gaps & Build List

What FLICKLONG’s AI Director is missing to run reliably and intelligently on an **OpenRouter-compatible `/chat/completions` API**, targeting **Kimi K3.2** (`moonshotai/kimi-k3.2-flash` on OpenRouter; `kimi-k3.2-flash` on Kimi’s direct API) or any OpenRouter tool-calling model.

## Verified target API facts (checked live from `https://openrouter.ai/api/v1/models` and Kimi API docs)

| Fact | Value for `moonshotai/kimi-k3.2-flash` (OpenRouter) | Consequence for FLICKLONG |
|---|---|---|
| OpenRouter model slug | `moonshotai/kimi-k3.2-flash` (has a `/`; Kimi direct API slug is `kimi-k3.2-flash` at `https://api.moonshot.ai/v1`) | Stored in `gen_keys.llm_model` via `Settings` (`llm_base` = `https://api.openrouter.ai/api/v1`, `llm_key` = OpenRouter key). Kimi Code subscription endpoint (`api.kimi.ai/coding`, ID `k3.2-flash`) uses separate keys/quotas — do not mix them up. |
| Context window | **1,048,576** tokens (1M) | Plenty of room for scripts, tool schemas and multi-turn transcripts — history trimming at 10 messages is unnecessarily tiny. |
| Input modalities | `text`, `image`, `video` → text output | **Vision works** with `content: [{type:"image_url", image_url:{url:"data:image/..."}}, {type:"text", text:...}]` array (must be JSON array, not string). |
| Tool calling | `tools` and `tool_choice` are supported | `tool_choice: "auto"` in `call_llm_tools_once` is valid. |
| `parallel_tool_calls` | **NOT** in `supported_parameters` for `kimi-k3.2-flash` on OpenRouter (`kimi-k3.1-pro` does list it) | Do not send `parallel_tool_calls` blindly; handle multiple `tool_calls` items inside one response (loop already iterates `tcs`). |
| Reasoning on `kimi-k3.2-flash` | **`mandatory: true`**, `default_enabled: true`, **`default_effort: "max"`**; `supported_efforts: ["max", "xhigh", "high", "medium", "low"]` — **`"none"` / `"minimal"` are NOT supported** | Reasoning cannot be turned off. Omitting `reasoning` means `"max"` effort on every tool round — slow and expensive. Sending `effort: "none"` or `"minimal"` risks 400 errors. Default to `"low"` or `"medium"` (user-selectable). |
| Reasoning passback (OpenRouter) | Multi-turn tool calls pass reasoning back on assistant message via `message.reasoning` (or alias `reasoning_content`) or `message.reasoning_details` array, **unmodified** | Current code drops all three fields and rewrites assistant message from scratch — multi-turn reasoning continuity is lost. |
| `max_tokens` | Supported; reasoning tokens **share** `max_tokens` budget (OpenRouter docs) | Current code sends no `max_tokens` (Kimi defaults to 131,072). When reasoning exhausts budget: `finish_reason: "length"` and empty `content` — FLICKLONG currently reports fake `"Done — review the applied steps below."` |

Sources: [OpenRouter models catalog](https://openrouter.ai/api/v1/models), [OpenRouter Reasoning Tokens](https://openrouter.ai/docs/use-cases/reasoning-tokens), [Kimi K3.2 Flash quickstart](https://platform.kimi.ai/docs/guide/kimi-k3-2-flash-quickstart).

**Priority labels:** **P0** = turn fails, hallucinated success, wrong-context answer, non-idempotent retry, or blocks studio background jobs; **P1** = major agent capability missing (self-correction, vision, image tools, routing); **P2** = observability, cost telemetry, ergonomics.

---

## Summary matrix

| ID | Gap | Severity | Primary evidence |
|---|---|---|---|
| G1 | Reasoning passback dropped on assistant tool-call messages (`reasoning` / `reasoning_details` / `reasoning_content` lost) | **P0** | `agent_ext_tools.blood:321-324,361-369` |
| G2 | No `reasoning` config sent — K3.2 Flash defaults to mandatory `"max"` effort on every round; no effort selector in Settings/chat | **P0** | `call_llm_tools_once` `agent_ext_tools.blood:343-346` |
| G3 | No `max_tokens` sent (Kimi default 131,072) and `finish_reason: "length"` misreported as `"Done — review the applied steps below."` when content empty | **P0** | `call_llm_tools_once` `:346`; empty-content fallback `:436-438`; `LlmChoiceT` lacks `finish_reason` `:326-328` |
| G4 | Whole multi-round tool loop runs synchronously inside single `worker_tick` thread — blocks image generation jobs & exports for up to 6×75s (~7.5 min) | **P0** | `agent_ext_tools.blood:426` (`while step < 6`); `agent_director.blood:144-149`; `worker_tick.blood:3-13` |
| G5 | Concurrent queued user messages answered out of order / wrong message answered twice (`run_one_agent_turn` picks latest user message in thread, not the one that queued this assistant row) | **P0** | `agent_director.blood:132-133,162-169` |
| G6 | Restart/crash mid-turn re-runs turn from scratch — non-idempotent side effects (duplicate script lines, notes, staged jobs) because completed tool calls are not persisted | **P0** | `agent_director.blood:144-159`; `status = 'working'` rows only marked `complete` at end `:172` |
| G7 | Cross-thread context leak — LLM history query filters by `project_id` but **not `chat_id`** (all chat threads in one film share history) | **P0/P1** | `run_llm_agent_loop` history SQL `agent_ext_tools.blood:367` (no `chat_id` arg on `run_llm_agent_loop` `:380`) |
| G8 | LLM loop has no retry/backoff on 429 rate limits or transient 5xx/timeouts; 75s HTTP total timeout too short for K3.2 reasoning; `llm_error_turn` aborts after partial side effects | **P1** | `call_llm_tools_once` timeout `agent_ext_tools.blood:351`; `call_llm_tools_safe` `:375-378`; `llm_error_turn` `:468-472` |
| G9 | Tool execution errors (`ApiError`) abort the entire turn for most tools instead of returning error JSON as tool result so K3.2 can self-correct (`edit_image` is the only tool wrapped) | **P1** | `exec_agent_tool` outer `try/catch` re-fails `stage_items_full` errors `agent_ext_tools.blood:130-250` (compare `edit_image` wrapper) |
| G10 | Local keyword intents run BEFORE LLM brain — prompts starting with `plan shots`, `edit …`, `change style …`, `make a character sheet` never reach Kimi K3.2 even when LLM key is saved | **P1** | `run_director_intent` `agent_director.blood:181-190`; `try_agent_local_extra_intent` called first `:188` |
| G11 | System prompt lacks valid RunPod model IDs & costs — K3.2 hallucinates slugs (`"nano-banana-pro"`) that fail strict catalog check `unknown_image_model` | **P1** | `sys_prompt` `agent_ext_tools.blood:394` has no model table; strict validation `gen_jobs.blood` (`unknown_image_model`) |
| G12 | Text-only LLM messages — vision-capable K3.2 never receives image pixels (attached nodes sent only as text titles/IDs; tool results are plain strings) | **P1** | `simple_text_msg_json` `:371-373`; user text concat `:405-422`; `LlmToolMsgOut.content: str` `:336-339` |
| G13 | `stage_images` schema has no `required` prompt / `kind` enum and defaults empty prompt to vague `"cinematic frame"`; `edit_image` fallback `ctx_node_ids[0]` may be a non-image node | **P1** | `llm_tools_catalog_json` `:302`; fallback `"cinematic frame"` `:213` (approx current line); `edit_image` `src_node` fallback |
| G14 | Image Studio capabilities missing as agent tools: camera angle (rotation/tilt/forward), change style (style override), character reference slots, remove background, upscale, color grade, add-to-timeline/storyboard, list/search canvas images & assets, continuity check | **P1** | `llm_tools_catalog_json` has only 14 tools (`agent_ext_tools.blood:302`); endpoints exist in `image_ext_api.blood` rids 440–455 |
| G15 | Follow-up turns lose prior tool context & result IDs (`stage` results only in final `AgentMeta`, history only sends last 10 plain text `text` strings) | **P1** | history select `text` only & `LIMIT 10` `agent_ext_tools.blood:367-378` |
| G16 | Approval policy stops generation execution at `approval_id`, but agent tool loop keeps running subsequent dependent tools in the same turn as if images were already made | **P1** | `stage_items_full` returns `approval_id` with `enqueued:0`; loop `for tc in tcs` continues unconditionally `:443-449` |
| G17 | Settings UX for OpenRouter: `Model` is free-text input (typo-prone `moonshotai/kimi-k3.2-flash` slug), no model list fetch/filter by `tools` support, no `Test LLM` connection button, no reasoning-effort or brain-mode setting | **P1/P2** | `app.js` Settings modal LLM fields (only key/base/model text inputs); `SettingsPatchBody` `gen_providers.blood:100-103` |
| G18 | `/mcp` server disconnected from Director tools: hardcoded separate 12-tool list (no `edit_image`, camera, style, character tools), separate handlers — external OpenRouter/MCP agents can’t use full toolset | **P1** | `api.blood:376-391` vs `agent_ext_tools.blood` |
| G19 | No LLM token/cost telemetry: OpenRouter `usage` (incl. reasoning tokens & `usage.cost`) never parsed or stored; budget cap only tracks generation jobs, not LLM spend | **P2** | `call_llm_tools_once` / `LlmChoiceT` ignore `usage` |
| G20 | Chat UI gaps: static `"Reading context and planning next moves…"` text for entire multi-minute turn (no per-tool progress), no cancel turn button, approval dropdown hidden in bottom dock (`isSide` only), no reasoning effort / model quick-pick in composer | **P2** | pending text `agent_director.blood:133`; `views_chat.js:279-281` (`isSide` gate on `#chat-mode-sel`) |
| G21 | Missing tests for OpenRouter/Kimi tool protocol: reasoning passback, `finish_reason:"length"`, multi-call `tool_calls` arrays, 429 retry, multimodal user vision messages, thread isolation, concurrent user message pairing, tick non-blocking behavior | **P1** | No OpenRouter/Kimi tool-loop tests in `server/*tests*.blood` |

---

## Detailed fixes & acceptance criteria

### Group 1 — OpenRouter / Kimi wire protocol (G1, G2, G3, G8, G19)

1. **Preserve reasoning fields unmodified on assistant tool messages (G1):**
   - Add optional fields to `LlmChoiceMsgT` (`agent_ext_tools.blood:321`): `reasoning: Option<str> = .None`, `reasoning_details: Option<Vec<...>>` (or store raw JSON via a cursor/`reasoning_details` raw string capture — keep `@std.Json` rules: if storing pre-encoded JSON string inside a struct use matching field name with `@std.Json(raw)`, otherwise pass fields through).
   - Update `assistant_tool_msg_json` (`:361`) to emit `reasoning` / `reasoning_details` back **byte-identical/unmodified** alongside `role`, `content`, `tool_calls` (OpenRouter accepts `reasoning` string or `reasoning_details` array; Kimi aliases `reasoning_content`).
   - Also check `LlmToolCallItem` round-trip: preserve exact `id`, `type`, `function.name`, `function.arguments` strings without reformatting arguments JSON.
2. **Reasoning effort & `max_tokens` parameters (G2, G3):**
   - Add settings fields to `GenKeys` (`gen_providers.blood`): `llm_reasoning_effort: str = "low"` (or `"medium"`), `llm_max_tokens: i64 = 8192` (and allow per-request override via `SendChatBody` or chat selector).
   - In `call_llm_tools_once`: send `"reasoning":{"effort":...}` **only** when non-empty; validate effort against a safe whitelist (`low`, `medium`, `high`, `xhigh`, `max` for K3.2 Flash — never `"none"`/`"minimal"` when model rejects them; for non-Kimi models allow `"none"` only via explicit user config). For Kimi K3.2 Flash default to `"low"` or `"medium"` instead of platform default `"max"`.
   - Send explicit `"max_tokens": <llm_max_tokens>` (`8192` default leaves headroom above reasoning for visible output — remember OpenRouter reasoning tokens count inside `max_tokens`).
   - Do **not** add `parallel_tool_calls` (unsupported by `kimi-k3.2-flash` on OpenRouter). Optional `"usage":{"include":true}` to guarantee cost reporting.
   - Extend `LlmChoiceT` with `finish_reason: str = ""` and `LlmToolsResp` with `usage` struct (`prompt_tokens`, `completion_tokens`, `cost: Option<f64>`). On `finish_reason == "length"` with zero tool calls or empty content, do **not** return `"Done — review..."`; either continue once with a short continuation instruction or report an honest truncation warning explaining reasoning budget was hit.
3. **HTTP timeout & bounded retry (G8):**
   - Increase total timeout from 75s to 120–180s once turns are stepped across ticks (see G4) and send `llm_max_tokens` to bound runtime.
   - In `call_llm_tools_once` / safe wrapper: retry up to 2 times on network transport failure, HTTP 429, and HTTP 500/502/503/504 with exponential backoff + jitter (never retry 400/401/403/404 — return OpenRouter `error.message` immediately). Because retry happens **before** tool execution on that round, it cannot duplicate tool side effects.
4. **Usage & cost accounting (G19):**
   - Accumulate `prompt_tokens`, `completion_tokens`, and OpenRouter `usage.cost` across rounds of one turn; store into `AgentMeta` new defaulted fields (`llm_tokens_in: i64 = 0`, `llm_tokens_out: i64 = 0`, `llm_cost_usd_micros: i64 = 0`) and optionally cumulative `settings_kv` LLM spend counters.

### Group 2 — Execution engine & concurrency (G4, G5, G6, G7)

5. **Step-based turn state machine on `worker_tick` (G4):**
   - Persist per-turn tool-loop state in a migration v9 table (e.g. `agent_turns(message_id TEXT PRIMARY KEY, chat_id, project_id, user_message_id, step INT, status, transcript_json TEXT, meta_json TEXT, undo_ids_json TEXT, tool_cursor INT, created_ns, updated_ns)`) or a dedicated `meta_json` sub-object on the assistant `chat_messages` row.
   - Refactor `advance_agent_messages` so each 1.5s worker tick advances **at most one LLM round (or a bounded set of pure local tool executions for that round, then returns)** instead of running all 6 rounds synchronously.
   - Reorder `worker_tick.blood` to run `advance_jobs` and `advance_exports` cleanly and keep single-turn tick bounded — no tick ever blocked by 6 chained LLM calls. Then `advance_jobs` keeps advancing RunPod image polls and ffmpeg exports every 1.5s while K3.2 thinks between ticks.
6. **Pair each assistant row to its exact triggering user message (G5):**
   - In `send_chat_full` (`agent_director.blood:132`), include `"user_message_id": uid` inside pending assistant `meta_json` (add optional field `user_message_id: str = ""` to `AgentMeta` so typed struct round-trips cleanly).
   - In `run_one_agent_turn` (`:162`), load user message `WHERE id = ${meta.user_message_id}` instead of `ORDER BY created_ns DESC LIMIT 1`. Two rapid messages now get answered in FIFO order with matching context (`ctx` from that user row’s `meta_json`, not just scene — currently `umsg.meta_json` provides `uctx`, good once right user row is selected).
7. **Durable per-tool execution cursor for idempotency (G6):**
   - Persist `(round_index, tool_call_id, tool_result_json)` in turn transcript **immediately after each tool executes**, before the next LLM call.
   - On server restart / resume of a `working` row: rebuild `msgs` from persisted transcript and resume from the saved round/cursor — never re-execute tool calls whose results are already recorded. Add a stale-turn timeout / recovery sweep on boot marking interrupted turns resumable or cleanly failed with explicit user message.
8. **Scope conversation history to thread + include tool/result summaries (G7, G15):**
   - Pass `chat_id` into `run_llm_agent_loop` and filter history SQL `WHERE chat_id = ${chat_id} AND status = 'complete'` (fixes cross-thread leak).
   - Include compact structured summaries of recent assistant turns from `AgentMeta` (`actions`, created `node_ids` with titles, `gen_ids`, approval IDs) in user/system context so follow-ups like *“make that second one wider”* resolve without re-attaching. Increase window from 10 text messages to ~20–30 turn summaries within a char budget (~30k chars), keeping system prefix stable first for OpenRouter prefix caching.

### Group 3 — Routing, context & vision (G10, G11, G12)

9. **Brain routing mode (`llm_first` vs local-first) (G10):**
   - Add `llm_brain_mode: str = "llm_first"` on `GenKeys` (`"llm_first"`, `"local_first"`, `"local_only"`). When `llm_key` non-empty and mode is `"llm_first"`, route straight to LLM tool loop from `run_director_intent` **before** local keyword intents (keep local intents as fallback when LLM returns `llm_error_turn` before any side effects, or for explicit offline slash commands). If `llm_first` LLM fails *after* tools ran, report failure rather than re-running prompt through local intents (would duplicate work).
10. **Inject RunPod model & project state table into system prompt (G11):**
    - In `sys_prompt`, append compact generated text from `models_catalog()` listing **only** exact `id`, cost string (`price_detail` or computed per-image), `max_identity_refs`, `supports_t2i`, `supports_edit`, `available` — plus rule: *“Only pass `model` values from this list verbatim; omit `model` to use the default. Never invent model names.”*
    - Also list project `aspect_ratio`, active `style_name`, current canvas’s existing image nodes (compact `id: title` list up to 40) and characters with `character_id` (`list_characters` tool exists, but inline compact IDs prevent extra round trips).
11. **Multimodal vision messages for K3.2 (G12):**
    - Add `image_text_msg_json(role: str, text: str, data_uris: [str]) -> str` producing `{"role":"user","content":[{"type":"image_url","image_url":{"url":"..."}},... ,{"type":"text","text":"..."}]}` (array, not string — Kimi docs explicitly require array).
    - On user turns with `ctx_node_ids` (or resolved image attachments): attach up to 3 downscaled JPEG data URIs (~768px max side via `prepare_ref_jpeg_bytes` or similar helper — avoid sending full-res megabyte images per round; send user image message **once per turn** on initial context or right before next LLM round, not duplicated every round).
    - Add an `inspect_images` tool (`node_ids` or `gen_ids`) that stores resolved image data URIs into turn state and appends them in a **user-role** message on the next LLM call — OpenAI-compatible providers (including Kimi) expect images in user messages rather than inside `role:"tool"` string content. Include tool response text explaining image order (`"Image A = node X, Image B = node Y"`).
    - Gate vision attachments on model capability if desired (K3.2 Flash & K3 support image input per OpenRouter catalog; allow user toggle `Vision: on`).

### Group 4 — Tool catalog, self-correction & MCP unification (G9, G13, G14, G16, G18)

12. **Universal tool-error boundary (G9):**
    - Wrap the entire per-tool dispatch in `run_llm_agent_loop` (around `exec_agent_tool`) in `try { ... } catch { err => (json_tool_err(err.detail), m, undo_ids) }` so **every** tool (`stage_images`, `plan_shots`, `insert_story_blocks`, etc.) returns `{"ok":false,"error":...}` as `role:"tool"` content with `tool_call_id` matching. Never throw `ApiError` out of one failed tool call — let Kimi read the error and retry with a corrected `model`/`kind`/ID.
    - Add tool result size cap (e.g. 24k chars, keep JSON valid by truncating long fields/lists with a `"truncated": true` marker) to prevent context/cost blowup.
13. **Tighten tool schemas & remove vague defaults (G13):**
    - `stage_images` schema: add `"required":["prompt"]` (for `kind="frame"` require prompt or `shot_ids` — validate in handler and return `json_tool_err` rather than substituting `"cinematic frame"`). Remove `"cinematic frame"` fallback in handler.
    - `kind` enum in schema: `["frame","character_sheet","face_closeup","expression_sheet","prop_sheet"]` (document `character_sheet` requires `character_id`/`target_id` matching an existing character).
    - `edit_image` schema: add `"required":["prompt"]`; validate `source_node_id` resolves to an image-bearing node, and if `ctx_node_ids` has no images return `json_tool_err("No image node attached — pass source_node_id from list_canvas_images")` instead of picking `ctx_node_ids[0]` blindly.
14. **Expand tool catalog to Image Studio + read tools (G14):**
    - Read tools: `list_canvas_images` (returns canvas image node IDs, titles, take IDs, dimensions, current status so K3.2 can reference nodes without user attaching manually), `list_assets` (library assets & folders), `get_generation_status` (status, image URL/path, error, cost_micros — needed for review-before-refine loops).
    - Action tools wrapping existing tested backend functions:
      - `change_style` (`stage_edit_full` `edit_mode:"style"`, `style_prompt_override`) and `set_project_style` / `list_styles` (`styles` table + apply).
      - `camera_angle` (`stage_edit_full` `edit_mode:"camera_angle"`, `rotation`, `tilt`, `forward` — returns `not_single_image` cleanly via universal error boundary).
      - `character_reference` (`edit_mode:"character_ref"` with character & scene `refs` roles).
      - `remove_background` (`edit_mode:"remove_bg"` — async post-op chromakey produces alpha PNG automatically in worker ticks).
      - `upscale_image` and `adjust_color_light` (wrap `local_grade_or_upscale_to_node` — **offline $0 tools Kimi can call without RunPod key!**).
      - `add_to_storyboard` (wrap `add_image_to_shot_full`), `add_to_timeline` (wrap `apply_timeline_ops`), `extract_frame` (wrap existing frame extraction store function).
      - `run_continuity_check` (wrap `run_continuity_full` read-only; fixes stay explicit).
    - Add optional `count: i64 = 1` to `ArgsStageTool` → pass `StageItemIn.count` (backend already expands `count` into N candidate jobs with distinct seeds & grid placement).
    - Keep tool count organized with crisp descriptions (group read vs generate/edit vs layout in descriptions so K3.2 picks right tool); ~25 tools is well within OpenRouter/Kimi tool budgets.
15. **Approval-aware tool loop (G16):**
    - When a `stage_*`/`edit_*` tool returns non-empty `approval_id` (`enqueued == 0`), include `"status":"awaiting_user_approval","approval_id":...` in tool result and instruct system prompt: *“If an approval is pending, do not run follow-up edits that depend on its output; summarize what awaits approval and end the turn.”* Optionally break tool loop after current `tool_calls` batch completes when a new approval card was created and user text implies sequential dependency.
16. **Expose Director tools over `/mcp` (G18):**
    - In `api.blood` MCP handler (`:376-391`), append the Director tools (or a documented subset) to MCP `tools/list` and dispatch `tools/call` through `exec_agent_tool` (passing `[]` for `ctx_node_ids` or explicit `source_node_id` from args) with `needs { sql.Db, std.sys.Clock, std.sys.Fs, std.sys.Process, http.Client }` on `handle_mcp_body` (widen its effects — `route_a_inner`/`route_a` already carry all of them).
    - Return spec-compliant MCP `CallToolResult` `{ "content": [{"type":"text","text": <tool_json>}], "isError": bool }` — catch errors and set `isError: true` with message instead of HTTP 500. Preserve existing 12 MCP tools & `integration_tests.blood:196` / `ext_features_tests` expectations.

### Group 5 — Settings, chat UX & tests (G17, G20, G21)

17. **Settings UI & connection test (G17):**
    - In `app.js` Settings modal LLM card: add provider preset buttons (`OpenRouter · Kimi K3.2 Flash`, `OpenAI`, `Custom`) that fill `Base URL` = `https://openrouter.ai/api/v1`, `Model` = `moonshotai/kimi-k3.2-flash` and hint about direct Kimi base URL `https://api.moonshot.ai/v1` + model `kimi-k3.2-flash`.
    - Add **Fetch models** button: backend route `GET /api/v1/llm/models` (using saved `llm_key`/`llm_base` via server HTTP client to avoid CORS issues on private gateways) returning models filtered/annotated by `tools` support from `supported_parameters` and `input_modalities`; render searchable `<select>` alongside free-text field (store exact slug in `llm_model` — `SettingsPatchBody` already accepts any non-empty string including `/`).
    - Add `llm_reasoning_effort` (`low`/`medium`/`high` — note `low`/`medium` recommended for K3.2 Flash speed) and `llm_max_tokens` inputs to `SettingsPatchBody`/`PublicSettings` + form.
    - Add **Test LLM connection** button hitting `POST /api/v1/llm/test` → tiny 1-round request with `max_tokens: 32` (and `reasoning` effort `low` where supported) returning model reply or OpenRouter `error.message`.
18. **Chat composer & live progress UX (G20):**
    - Update the `working` assistant message `text` and `meta.actions` **after each tool round** in DB (e.g. `Using tool: edit_image… (step 2/12)` + completed checkmarks) — existing `pollChatMessages` already polls messages so UI updates live without new endpoints.
    - Add cancel endpoint `POST /api/v1/chat-messages/{id}/cancel` (sets `status='cancelled'` or `'complete'` with cancelled marker, and step machine checks status before each LLM round / tool execution so in-flight work stops cooperatively at round boundary).
    - Show approval policy dropdown in both bottom dock and side dock (currently `isSide` only at `views_chat.js:279`), plus compact brain/effort selector (`Kimi K3.2 · Fast (low)` / `Balanced (medium)`) or keep effort in Settings and show current brain badge.
    - Display LLM usage/cost footer on assistant messages from `AgentMeta` `llm_*` fields (e.g. `Kimi K3.2 Flash · 8.2k tokens · $0.004 · RunPod gen $0.14`).
19. **Native & browser tests (G21):**
    - Pure unit tests: `assistant_tool_msg_json` includes `reasoning`/`reasoning_details` unchanged; request builder includes `reasoning.effort` and `max_tokens` and omits `parallel_tool_calls`; `finish_reason:"length"` handling never returns fake success text.
    - Stubbed HTTP loop tests (`http.Client.Stub` with scripted responses): Round 1 returns `tool_calls` (with `reasoning_details`) → verify assistant tool message on Round 2 HTTP request body retains `reasoning_details` and tool result matches `tool_call_id`; verify a tool throwing 400 `model_unavailable` becomes a tool result and model retries with valid model on Round 2 → completes cleanly.
    - Queue/concurrency tests: two rapid `send_chat_full` calls process FIFO answering each user message exactly once; history from thread B does not appear in thread A; simulated restart mid-turn resumes without re-running already-persisted tool side effects.
    - Vision message test: inspect request JSON for `content` array with `type:"image_url"` data URI on user image message.
    - Live E2E with a real OpenRouter key (user’s key, isolated port & `/tmp` DB): *“List the characters and add a table to Story”*, *“Generate 2 candidates for this scene with Flux Schnell and tell me their node IDs”*, *“Change Angle on attached image”* — verify tool loop completion, cost reporting, zero page errors.

## Suggested build order

1. **Sprint 1 (protocol & safety foundation — P0s):** G1, G2, G3, G4, G5, G6, G7 + pure/stubbed unit tests. *(Without these, K3.2 tool loops will drop reasoning, time out on 75s, mislabel truncations as Done, or freeze image jobs for minutes.)*
2. **Sprint 2 (self-correcting agent + model context):** G8 (LLM HTTP retry only), G9 (universal tool error boundary), G10 (`llm_first` mode), G11 (model catalog in prompt), G13 (schema fixes & no vague fallback), G17 (Settings presets/model fetch/Test button).
3. **Sprint 3 (vision + full tool catalog + MCP):** G12 (vision user messages + `inspect_images`), G14 (Image Studio + read tools + `count`), G15 (result-aware history summaries), G16 (approval-aware stop), G18 (MCP bridge to `exec_agent_tool`), G19 (token/cost telemetry), G20 (live progress/cancel UI), G21 (full test suite + real OpenRouter E2E).
