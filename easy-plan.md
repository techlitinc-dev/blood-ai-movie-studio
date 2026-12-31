# Easy Plan — Direct a Film Fast Without Losing Quality (or Any Feature)

Status: design & implementation plan (nothing in this document is implemented yet).
Companion storage spec: `saperate-folder.md` (one disk folder + one Asset Manager folder tree per film). This plan uses it as the storage foundation and covers the whole application user flow.

---

## 1. North star: what a director's day should feel like

A film director does not think in terms of "nodes, placeholders, run-panel vs stage, `takes.shot_id` vs `frame_take_id`, `lock_frame` vs `in_use`". A director thinks in six steps:

1. **Script** — get the screenplay in (PDF, DOCX, FDX, Fountain, TXT, paste, or write it here).
2. **Cast & Look** — see who is in the film, give each character a locked face and body, choose costumes, locations and visual style.
3. **Shots & Frames** — plan coverage per scene or whole film, generate storyboard/shot frames, pick the frame you like for each shot.
4. **Canvas & Storyboard (two views of the same shots)** — experiment freely on Canvas (refs, wires, Sketch Studio, GNM, 3D Stage, boards, edit tools); anything made for a shot automatically belongs to that shot. Selecting a take anywhere updates Storyboard and the cut.
5. **Motion & Sound** — turn chosen frames into videos (identity locked by the chosen frame or Omni refs), add dialogue voices, sound and music.
6. **Cut & Export** — the cut follows the takes you chose without wiping your manual edits; export with a pre-flight check showing missing shots and continuity issues before spending time rendering.

### Non-negotiables
- **Zero features removed.** Every current model, panel, menu, board type, tool, route, modal and export stays reachable. Simplification happens by **unifying duplicate plumbing, making the common path one-click, and folding rare controls under clear "Advanced" sections** — never by deleting capability. Old API routes keep working for MCP, tests and external callers.
- **Character consistency is a guarantee, not a hope.** If a shot has locked characters and the chosen model cannot carry their face references, Flick switches to a suitable multi-reference model (with a visible notice/cost update) or stops with a one-click fix — **it never silently drops a character's face reference or sends a headless composite sheet as a face.**
- **Quality is never traded for speed.** Speed comes from removing double-review dialogs, re-typing prompts, manual re-linking, hunting for refs and re-running destructive Auto edit — not from lowering resolution, skipping refs or locking bad takes.
- **Honest labels everywhere.** Local $0 tools are labeled clearly (`Local concept sketch (ignores face refs)`, `Local motion preview`), offline capability works without keys, and the UI never claims a ref was used when `resolve_refs_for_gen` returned `[]`.

---

## 2. The simplified shell (all features kept, one clear spine)

### 2.1 One navigation bar instead of three competing layers
Today there are three overlapping chrome layers: left icon rail (`RAIL_ITEMS`, 10+ items), top tabs (`TABS`, 9 items with different labels, e.g. `Story` vs `Screenplay`, `World & Cast` vs `Cast & World Bibles`), and `#scopebar` (hidden on Canvas/Design and replaced on Canvas by a ~20-control bar). Reference Library and Mood also live in two places each (`app.js:20-29`, `views_bibles.js`).

Target shell (pure UI regrouping in `app.js` — keep view modules and their DOM ids intact):

- **Top bar (always visible):**
  - Project switcher (with film folder path tooltip), **Next Step** pill showing current stage progress (e.g. `Frames: 18 / 42 shots`), **Continuity / Approvals** indicators with counts when > 0, **AI Director** toggle, **Export**, Settings.
- **Primary tabs (7 consistent labels):**
  1. **Home** — Studio Home upgraded into the Director Dashboard (project cards, "Create film / Import screenplay", and the current film's stage checklist + Next Step button; existing film stats & cards remain).
  2. **Story** — Screenplay & story blocks (import, export PDF/Fountain/FDX/MD, Storyboard inline switch, floating Story — all unchanged).
  3. **Storyboard** — shot grid/table, planning, Large Shot, bulk actions, entity bars.
  4. **Canvas** — Scene Canvas (and Design boards open here or under their Design tab — Design stays its own primary tab if preferred; see mapping below).
  5. **Cast & World** — Bibles (`Cast & Character Sheets`, `Wardrobe`, `Locations & Compass`, `Props`, `Visual Style Bible`, `Mood`) **plus Reference Library as a clearly labeled sub-tab** (its existing left link also stays).
  6. **Design & 3D** — Character / Props / Environment / Mood boards (existing `Design & Mood` view, `views_boards.js`) + clear buttons to GNM Studio and 3D Stage (both already open from cards/menus). To avoid breaking `S.tab === 'design'` logic, internally `S.tab` values stay unchanged — only visible tab labels and grouping change, and `app.js` keeps every existing `TABS` id working.
  7. **Edit & Export** — Video Editor (5 tracks, audio tools, ElevenLabs TTS, Auto edit, Export).
- **Everything else one click away, never deleted:**
  - Act Board, Audio Studio (scratch voices, teleprompter/recording), Reference Library, MCP Endpoint, Settings, Help, Canvas settings, Pod Studio, Workflow Library, Import ComfyUI workflow stay in their current locations **plus** a slim optional left rail (`View → Show left rail`, shown by default for existing users until they choose Simple) and searchable via `Ctrl+K` Command Palette.
  - A **View mode** toggle in Settings / View menu: `Simple` (clean top tabs, collapsed advanced filter chips) vs `Full Studio` (current rail + full filter bars). Default for brand-new films: `Simple`. Default for existing projects on first load after upgrade: `Full Studio` so nobody loses a muscle-memory button, with a dismissible tip pointing to Simple.
- **Fix navigation traps (independent of view mode):**
  - `sc-prev` / `sc-next` / `sc-scene-jump` in scopebar currently call `openScene()` which throws the user out of Story / Storyboard / Audio / Editor into Scene Canvas (`app.js:300-310`). Change them to update `S.activeSceneId` **and stay in the current tab** (reload Story window / Storyboard page / Audio scene / Editor timeline for that scene).
  - Unify filter buckets: one canonical `S.activeActFilter` mirrored to `sbActFilter` and `cvFilters.actId` (and vice versa when user changes a local filter), one status filter shared by Storyboard and Canvas. Scene labels everywhere use one display helper (`Scene 3` = film-wide sequential order `ord`, with per-act `scene_num` shown only as secondary text when acts differ), fixing per-act `scene_num` vs film-wide display mismatch (`store_story_ops.blood:230` vs `views_canvas.js:836`).
  - `switchTab` must **not** force `S.chatCollapsed = true` (`app.js`). Add a setting `Keep AI Director open when switching tabs` (default ON when chat is already open).
  - Chat `handleMetaLink` (`views_chat.js:973`) must use `scene_links.js` helpers (`openSceneInStoryboard(sceneId, shotId)`, `openSceneInCanvas({sceneId, shotId})`, and Editor with explicit `timeline_key`) instead of bare `switchTab('storyboard')` / `switchTab('editor')`.

---

## 3. Verified gaps audit (why directing feels hard today)

Findings below were checked against source code, with exact references.

### A. Starting a film and script import → dead ends
1. **Create film asks for two modals and lands on an empty canvas, with manual approvals for $0 work.**
   - `openCreateProjectModal` (`views_acts.js:143-224`) "Create Film & Open Canvas" immediately chains into `openAddSceneModal` before opening any script editor or Story starter, and offers **no script import**.
   - `create_project_with_structure` (`server/store_story_ops.blood:130`) sets `provider='local'`, `image_model='studio_concept'`, `video_model='studio_animatic'` and `approval_mode='manual'` — so new directors get approval popups even for free local renders. Approval policy selector lives **only** in the chat composer (`#chat-mode-sel`, `views_chat.js:277`), and chat auto-collapses on every tab switch.
2. **Import does not build your cast or locations and ends in a toast.**
   - Import lives only inside Story menus / Script box Upload (`views_story.js:1246,499`, `story_import.js:11`), with Preview then Import.
   - `import_fountain_lines_full` / `commit_import_script` (`store_fountain.blood`, `script_import_ext.blood`) create scenes and lines, but **never create `characters` rows from character cues or `locations` rows from scene headings**, do not populate `shot_cast`, and finish with just a toast ("Imported N scenes and M lines") with no `[Plan shots]` next step (`story_import.js:250-256`).
   - Markdown import silently produces Story blocks, not scenes (warning only inside modal).
3. **Starter scene canvas shows the wrong characters.**
   - `starter_canvas_queries_for` (`store_canvas_base.blood:29-66`) puts the **first two project characters alphabetically** and `props[0]` into a locked `Scene References` section (sometimes a `location_card` with `ref_id: ''`), plus generic lighting/blocking notes — not the scene's actual cast from dialogue speakers.

### B. Character consistency gaps (verified weak points)
1. **Storyboard generation attaches no character face refs at all.**
   - Storyboard `Make storyboard` / `Stage frames` / Large Shot / `plan-all` call `stageItemsModal` with `{kind, shot_id}` and empty `refs` (`views_storyboard.js:1681,1757,1811`, `sb_large_shot.js:389`, `ext_gen_api.blood:228-231`). `ref_paths_for` adds only the location `master_clean` plate (`gen_jobs.blood:1124-1130`) — zero character images.
   - Default Storyboard model resolves to `studio_concept` (local painter) when available (`sb_stage.js:61-62`, `defaultModelId('frame')`), which draws hardcoded `bob scarf trench` / `hat beard oilskin` figures by `color_hex` and ignores refs (`gen_jobs.blood:1385-1419`).
2. **Character gallery (`character_refs`) and costume images are never used by generation.**
   - `character_refs` is only read by list/add/select routes (`image_tools.blood:92-131`) — `resolve_refs_for_gen` (`gen_refs.blood:103-198`), `ref_paths_for` and `shot_prompt_compose` never query it.
   - `character_card` ref resolution uses `face_path` else `sheet_path` (`gen_refs.blood:20-29`). If `face_path` is empty and `sheet_path` is a multi-panel turnaround or 3-panel sheet, the **whole multi-panel image (left column intentionally headless!)** is sent as one generic `"character"` reference. Meanwhile `character_card` thumbnail in UI prefers `sheet_path || face_path` (`cv_util.js:643`) — card preview and sent ref can be different images.
   - `costumes.sheet_path` column exists (`schema.blood:16`) but `create_costume_full` always writes `''` and nothing ever updates it (`store_bibles.blood:117`); costumes have no image in the UI, and Act `wardrobe` only injects costume **text** — and only when no prompt override is set. `wardrobe` is keyed by `act_id`, so costume changes mid-film within an act cannot be expressed per scene.
3. **Character `appearance` edits in Bible UI do not reach prompts.**
   - UI edits `appearance` (`views_bibles.js:88`); prompt compiler reads `canonical_block`; `patch_character_full` updates `canonical_block` only if explicitly passed (`store_bibles.blood:89-101`).
4. **Cast detection in prompts is fragile and stops at 3.**
   - `shot_prompt_compose` scans lowercase `subject+description+action+dialogue` for plain substring of full name or first word (`len >= 3`, so `Ann` matches `cannon`), stops after 3 characters (`store_shots.blood:125-148`). `shot_cast` table exists (`schema.blood:62`) but is **never populated on planning/import and never read by prompt or ref code**.
5. **Rich canvas generation panels drop `shot_id` and drop refs on T2I models.**
   - `PlaceholderBody`, `PanelRunBody` have no `shot_id` field; `create_placeholder_full`, `run_panel_full`, `run_video_panel_full`, `stage_edit_full` hardcode `shot_id: ""` (`image_ext_api.blood:4-89,273-277,600-608,685`; `cv_video_panel.js:2835` `buildStageItemFromState` hardcodes `shot_id: ''`). So generating from a `shot_card` through `#cv-imgpanel`/`#cv-vidpanel` produces **loose** takes that never appear in Storyboard.
   - Default canvas image model is T2I `flux-1-schnell` (`max_identity_refs = 0`, `cv_imgpanel.js:147`, `gen_runpod_public.blood:116-118`). `/generations/stage` accepts refs then `resolve_refs_for_gen` silently returns `[]` when `max_refs <= 0` (`gen_refs.blood:109`). Panel `ensureRefCapableModelForRefs` auto-switches to same-provider edit model first — e.g. 1-ref Kontext for 2 characters — and `runPanelGenerate` ignores its `false` return (`cv_imgpanel.js:1015`), proceeding to generate with dropped refs anyway.
6. **Silent ref-cap truncation with wrong priority.**
   - `run_panel_full` and `stage_edit_full` slice `child_refs.slice(0, max_ref_cap)` **before** sorting/deduping (`image_ext_api.blood:568,682`). In `resolve_refs_for_gen` active **style refs sit ahead of wired character faces** (`gen_refs.blood:130-167`). No warning tells the director "Arjun's face was dropped because this model takes only 1–3 refs."
   - H3 then re-sorts by `h3_ref_rank` (`gen_h3_image.blood:169-202`), which can change `<Picture N>` positions relative to any `<Picture N>` already written in the prompt by the user or refine (only refine's appendix checks whether `<Picture 1>` exists, not whether indices still match faces).
7. **Refine and prompt overrides bypass canon & wardrobe.**
   - `stage_items_full` uses `it.prompt` verbatim when non-empty (`gen_jobs.blood:861-864`), skipping `shot_prompt_text` canon/costume composition. `openStagePromptModal` pre-fills `nodePrompt` = raw `description` (`cv_util.js:619-621`), so simply opening and clicking Generate bypasses canonical appearance/costume.
   - `preview_prompt_for_shot` (`api_helpers.blood:212-230`) previews a prompt that omits `canonical_block`/costumes that real generation adds — preview ≠ reality.
   - AI `refine_prompt_ai` (`ai_refine.blood:595-653`) replaces the whole prompt with LLM output and `assemble_prompt_ctx` (`:455-471`) does not include Act wardrobe/costume text — and there is **no check** that `canonical_block` or costume survived. A non-empty refined `item.prompt` then bypasses canon forever for that job.
8. **Motion / video prompts and refs lose identity.**
   - `video_item_prompt` / `shot_motion_text` (`gen_jobs.blood:194-218`, `store_shots.blood:161`) use `s.action`/`s.description` + generic boilerplate, ignoring enriched `s.subject` (where planner put character `canonical_block` + costume) and omitting costume text. If no `frame_take_id` exists, `resolve_video_start_frame_disk` finds nothing and I2V falls back to text-to-video with no visual identity (`gen_jobs.blood:1569-1584`).
   - Planner passes **all project characters** into `PlanCharacter` instead of scene cast (`store_shots.blood:433-439`).
   - Omni `h3-pod-ref-video` labels images generic `<Picture i> = image ref i` (`pod_graphs.blood:251-259`), `cv_video_panel.js` sends role `"reference"`, and `run_video_panel_full` ignores wired image refs (`image_ext_api.blood:413` — does not call `wired_image_refs_for_node`).
9. **Generated faces/sheets don't converge reliably into canon refs.**
   - 3-panel sheet sets `sheet_path` but never `face_path` (`gen_jobs.blood:1695-1701`), so `character_card` falls back to sending the headless-left-panel composite if `face_path` was empty.
   - `face_closeup` generation **always overwrites `face_path`** (`:1704`) even if the new face drifted and slot is in use. Also its ref input uses `c.sheet_path` rather than `face_path` (`gen_jobs.blood:1132-1134`).
   - GNM Live captures call `add_character_ref_row` directly (`gnm_api.blood:324-329`), bypassing `add_character_ref_full` auto-fill — so GNM head/body captures never set `face_path`/`sheet_path` despite UI/docs implying they do.
   - `character_refs` kind `'body'` and `prop_states` (`prop_id, name, asset_path, prompt`) are never read by generation.
10. **Continuity checker doesn't check costume or appearance and never runs automatically.**
    - `run_continuity_filtered_full` (`server/continuity_svc.blood:77-277`) checks dialogue fit, OTS axis label, missing media on `done` shots, scene TOD jumps, speaker/location names, duplicates, runtime. It does **not** check costume/wardrobe mismatch, `prop_states`, character `face_path` presence, or lighting direction/Kelvin — and never runs in `worker_tick` or before staging. Modal subtitle (`scene_manager.js:1070`) mentions prop/location state that the checker does not verify.

### C. Canvas ↔ Shots disconnect (why linking feels complicated)
1. **Three partially synced link channels:**
   - `canvas_nodes.ref_id` (shot id for `shot_card`, take id for `gen_frame`/`gen_video`),
   - `takes.shot_id` + `takes.in_use`,
   - `shots.frame_take_id` / `video_take_id` / `sketch_take_id` + `lock_*`.
   - No `shot_id` column on `canvas_nodes` (`schema.blood:31`); **no wire role attaches a take to a shot**. Wires only feed reference inputs (`gen_refs.blood:169-186` reads wires into a `shot_card` only when `p.refs` is empty and `edit_mode` empty).
2. **Shot-linked vs loose cards land in different places depending on button clicked.**
   - `stage_items_full` with `source_node_id`/`place_anchor_id` places beside the anchor at root; with only `shot_id` it places in a bottom `Generated Media` section (`gen_jobs.blood:368-403,903-946`). `run-panel` binds candidate 0 onto the placeholder card (`bind_first_candidate_to_anchor`, `image_ext_api.blood:476-506`) and deletes its child card; extra candidates go beside it. A director ends up with `shot_card`, placeholder card, `Generated Media` cards and storyboard cards that are not visibly one family.
3. **Selection = last-finisher-wins unless locked.**
   - `finalize_gen_success` (`gen_jobs.blood:1666-1689`) overwrites `shots.*_take_id` and `in_use` on every completion while `lock_* == 0`. A 3-candidate batch (`count: 3`) makes whichever job finishes **last** the shot's frame, even if the director liked candidate 1. `save_direct_take` can set `in_use=1` even when locked slot blocked `*_take_id` update (`:2156-2171`), so `in_use` and `*_take_id` disagree and Large Shot shows two "In use" cards (`sb_large_shot.js:99-107`).
4. **Canvas "Add to Storyboard" duplicates take rows instead of linking.**
   - `add_image_to_shot_full` (`image_tools.blood:333-360`) and `video_add_to_shot_full` (`video_ext_api.blood:771-827`) insert a **new `takes` row** for the same file, leave the original canvas take `shot_id=''` (so the canvas card stays unlinked), and the image version puts node `title` as prompt and **does not set `lock_frame=1`** — so the next generation overwrites it.
   - Meanwhile `POST /shots/{id}/select-take` (`select_take_for_shot`, `store_shots.blood:695-718`) **already attaches a loose take (`shot_id=''`) in place without copying files**, sets `*_take_id` + `in_use` + `lock_*`, and is exposed by Large Shot "Use take" — but Canvas menus don't use it and Canvas has no shot picker wired to it. (Caveat: it expects `kind='frame'` for stills, rejects takes assigned to a *different* non-empty shot with `take_mismatch`, and always locks.)
5. **No shot feedback or deep links on take cards.**
   - `gen_frame`/`gen_video` cards with `t.shot_id` show no shot badge and have **no context menu item** to open that shot's Large Shot / shot card / Storyboard row — menu items are gated on `n.kind === 'shot_card'` (`views_canvas.js:2365-2372`); `openShotTakesSafe` is imported in `views_canvas.js:15` and never called. Shot status/size filters ignore take cards (`cv_util.js:676-687`).
   - Storyboard/Large Shot "Canvas" buttons call `openSceneInCanvas(sceneId)` which only opens the scene (saved camera); `openSceneInCanvas(opts)` ignores `opts` and never centers the specific `shot_card` or take card. (`flick:locate-node` + `focusNodeById` and `showTakeOnCanvas` in `sb_large_shot.js:973-1016` already work and are reusable.)
6. **Canvas shot card lifecycle & layout drift.**
   - `shot_card`s are placed in a 3-column grid at root with no `Shots` section (`store_shots.blood:341-385,417`), don't move when shots are reordered (`reorder_shots_full` doesn't relayout), can be deleted on canvas with no way to re-add an existing shot's card (`+` menu has no Shot card item), and **duplicating a `shot_card` stacks two cards for the same shot on the exact same `(x, y)`** where relayout also puts them together (`store_shots.blood:354-357`).
   - Pasting a `shot_card` onto another scene's canvas renders `?` because `canvas_payload.shots` only returns `list_scene_shot_views(cv.scene_id)` (`store_canvas.blood:35`, `cv_nodes.js:297-310`).
   - Tidy (`compute_tidy_map`, `store_canvas.blood:234-260`) moves children into a grid at `(-120, 80)` **without updating `parent_id` or section rectangles** — children visually leave their sections.
   - Multi-scene view (`act`/`all`/`custom`) merges raw canvas-local coordinates from every scene canvas at `(40,40)` with **no per-scene offset**, so scenes render directly on top of each other (`views_canvas.js:249-258`).
7. **Shot direction edits are scattered across 4 surfaces.**
   - `shot_card` Inspector has generic `Prompt / Refs / Details` tabs with mostly read-only prompt and blind `Stage Frame`/`Stage Motion` buttons that call `stageItems` directly (`cv_panels.js:57,331-332`). Real shot fields (`size`, `angle`, `focal_mm`, `key_dir`, `kelvin`, `move_kind`, `duration_ms`, `status`, `prompt_override`) live in Storyboard inline cells, Large Shot `Shot details`, or modals — while node `body` prompt and shot `prompt_override` are two different prompt concepts.

### D. Generation & approval surface sprawl
- **~10 generation entry surfaces** for image/video: Storyboard `stageItemsModal` (pre-stage review modal → approval modal if held), direct `cv_util.stageItems` (skips pre-stage modal, opens a **different** approvals modal), Large Shot private `openGenerateModal` (and separate `openAnimateTakeModal`), `#cv-imgpanel` (`run-panel`, two-step inline refine), `#cv-vidpanel` (`run-panel` or `/generations/stage`), note `#cv-genpanel` (own state and `/text-nodes/generate`, wires only `pendingRefs[0]` *after* enqueue at `cv_panels.js:903-905`), classic `openStagePromptModal` (own two-step `modalRefined` flag), `Image ›` / `Video ›` specialized tools, Bibles staging, chat staging.
- **Four approval UIs with different capabilities:**
  1. `renderApprovalDecisionUI` (`sb_stage.js:141`) — has model dropdown, cost, Refine, video Settings.
  2. `openApprovalsModal` (`views_chat.js:1095`) — batch tabs, model/prompt edit, **no Refine, no video Settings**.
  3. Chat inline `drawInlineApproval` (`views_chat.js:1025`) — read-only model IDs, and `modelSelectionForItem` **silently substitutes** first available model if original is unavailable.
  4. `#cv-imgpanel` inline bar only (never opens modal on `approval_id`).
- **Double review:** `stageItemsModal` lets user edit model/prompts → `Stage & run` → if held by policy, `renderApprovalDecisionUI` opens with almost the same prompt/model editors again.
- **Policy thresholds hardcoded and hidden:** `manual` approves even $0 jobs; `auto` hardcodes any-video OR `batch_count > 4` OR cost ≥ 200 cents (`gen_jobs.blood:992-1008`, `gen_policy.blood:3`); `autopilot` hardcodes `batch_count > 12` and **errors with `400 budget_cap_exceeded`** instead of offering approval when over cap. Daily cap, `auto_threshold` and default provider (pod/OpenAI not in Settings default-provider dropdown) are not editable in Settings UI (`app.js` `openSettingsModal`).
- **Two-step refine feels broken on first click:** `#cv-imgpanel` and `#cv-genpanel` first click only refines text and stops (`cv_imgpanel.js:972-1011`), with no clear step button label change explaining "Click again to generate".
- **Planning UX bugs:**
  - Storyboard top `Plan shots` (`#sb-plan-top-btn`) actually opens `Plan all scenes` (`openPlanAllModal`), not scene planning.
  - `plan-shots` route with `make_frames` (`api_routes_b.blood:32-35`) stages **all shots in the scene** (`list_scene_shots(sid)`), not just newly planned ones — burning credits on already-shot scenes when `append` is used.
  - Button/tooltip says `AI coverage` but `core/planner.blood:105` is deterministic template heuristics (and is never labeled honestly as heuristic unless LLM planner added).
  - Coverage checklist and `Coverage` strip described in `user-workflow.md` Workflow 8 do not exist.

### E. Timeline & export traps (last-mile quality risk)
1. **Auto edit wipes all manual timeline work and follows stale scope.**
   - `auto_edit_timeline_full` (`timeline_svc.blood:123-124`) runs `DELETE FROM timeline_clip_audio` and `DELETE FROM timeline_clips WHERE timeline_key = …` — **all tracks** including `title`, `music`, `sfx`, trims and manual placement — with no confirmation in `autoEditTimeline` (`views_editor.js:168`).
   - Chat `"auto edit"` keyword intent also calls this destructive rebuild silently (`agent_director.blood` / `agent_ext_tools` local intent).
   - `window.__appActions.autoEditScene` (`app.js:676`) switches tab and calls `setTimeout(autoEditTimeline, 150)`, which reads module-local `scope` (`'act'` or `'project'` if left there last visit) and posts `{scope: 'act', scope_id: <sceneId>}` — **can build an Act or Film cut instead of the scene** (`views_editor.js:169`).
2. **Timeline is a stale snapshot of take paths.**
   - `timeline_clips` stores copied `asset_path` and `duration_ms` (no `take_id` column, `schema.blood:46`); export reads `clip.asset_path` directly (`export_worker.blood:166,262`). Re-selecting a take in Storyboard/Canvas (or `lock_frame` behavior changing `frame_take_id`) never updates existing timeline clips until user runs destructive Auto edit again.
3. **Manual Add to Timeline can target the wrong scene's timeline.**
   - Image `Add to Timeline` (`cv_imgactions.js:665-684`) uses `S.timelineKey` (possibly left over from another scene in Editor) and only sets `shot_id` if node kind is `shot_card` (not take-backed `gen_frame`).
   - Video `Add to Timeline` (`video_ext_api.blood:654-661`) omits `timeline_key` and falls back to take's shot scene or `project.active_scene_id` (which may lag async PATCH), appending to a different scene's timeline. Toasts never say which timeline got the clip.
4. **Export modal silently exports a stale scope and matches job by label string.**
   - `openExportModal` (`views_editor.js:1041`) uses `S.timelineKey || defaultKey()` with **no scope picker and no scope label** — clicking topbar Export after editing Scene 3 in Editor while on Scene 10 exports Scene 3 silently.
   - Progress polling finds export via `exportsList.find(e => e.label === label)` (`views_editor.js:1074`) — duplicate labels show wrong job.
   - Missing-take clips (`asset_path: ''`) render **random procedural location paintings** (`export_worker.blood:287-295`, `render_location_plate_image` with `"Platform 9 station night"`) instead of labeled `"Shot X.Y — missing take"` slates — looks like a real shot in the exported film!
   - Only MP4 H.264 + CSV + video-only CMX EDL; no pre-flight continuity/missing-media gate, no SRT/OTIO/FCPXML sidecars.

### F. Storage & Asset Manager mess
- `data/media/` holds ~680 loose files from all projects mixed together (`face_ch_*`, `clip_gn_*`, etc.). Asset Manager has `__all__`, `__generated__`, `__ungrouped__` and manual custom folders — generated/uploaded items don't auto-file by character, costume, prop or sheet type. Full solution specified in `saperate-folder.md` and integrated below in §8.

### G. AI Director can't be trusted as a hands-off co-pilot yet
- **Keyword intents intercept multi-part creative requests before the LLM sees them** (`run_director_intent` `agent_director.blood:181-336` + `try_agent_local_extra_intent` before `creative_answer_turn` → `run_llm_agent_loop`). `"Plan shots and make them moodier"` runs local template planner and never reaches the LLM for moodier framing.
- **Only 14 LLM tools** (`agent_ext_tools.blood:388-390`): read scene/blocks/characters, insert blocks, append lines, rename character, plan shots, tighten dialogue, update lighting, stage images/edit/videos, create section, tidy canvas. Missing: `create_character`, `create_location`, `create_prop`, `create_scene`, `update_shot_spec`, `assign_take_to_shot` (select take), `set_wardrobe`, `lock_character`, `run_continuity_check`, non-destructive timeline sync, export. Personas only change system prompt text, not tools.
- **Bugs in agent tools & transport:**
  - Local agent character-sheet tool references non-existent model id `"nano-banana-2-edit"` (`agent_ext_tools.blood:714`; catalog has `nano-banana-pro-edit` / `google-nano-banana-2-edit`) and `seedream-v4-t2i` / `flux-1-dev` T2I models with no refs when character has no face yet.
  - Chat agent `auto edit` calls destructive `auto_edit_timeline_full` without warning (`views_chat` local intent).
  - OpenRouter gaps verified in `gap-openrouter-agent.md` and still present: tool-call assistant messages drop `reasoning` fields (`agent_ext_tools.blood:448`), no `max_tokens` / `reasoning` effort sent (`:433`), `finish_reason: 'length'` with empty content reported as fake `"Done — review the applied steps below."` (`:527`), 6-step loop cap and 10-message / 1200-char trimming (`:471-495`).
  - `run_director_intent` runs **synchronously on the SQL tick worker** with up to 75s HTTP timeout (`agent_director.blood:122-190`), blocking generation job advancement and pod heartbeats while an LLM call is slow.

---

## 4. Pillar 1 — Character Lock: consistency that cannot silently fail

Goal: once a character's face (and body/costume) is locked, **every** generation for that character — Storyboard, Large Shot, Canvas panels, `Image ›` edits, 3-panel workflows, Video start-frame/Omni, chat agent, and refinements — carries that identity, with clear visibility into which images go into the model.

### 4.1 Canonical character ref set (one source of truth per character)

Introduce a side table (migration v14, no change to `characters` SQL struct):

```sql
CREATE TABLE character_canon(
  character_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  body_ref_path TEXT NOT NULL DEFAULT '',
  body_ref_kind TEXT NOT NULL DEFAULT '',
  locked INTEGER NOT NULL DEFAULT 1,
  updated_ns INTEGER NOT NULL DEFAULT 0
);
```

Canonical fields per character, resolved by one function `resolve_character_canon(character_id)` in a shared module (`server/canon_refs.blood`):
- **Face image:** `characters.face_path` if set; else latest `character_refs` row with `kind IN ('face_closeup')` (newest non-drifted / user-pinned via `select`); else GNM head capture; **never** fall back to a multi-panel `sheet_path` or headless 3-panel composite as a face image.
- **Body / build image:** `character_canon.body_ref_path` if set; else a saved `character_refs` row of `kind = 'body'` or a clean full-body ref image (not headless sheet; for body proportion ref, full-body turnaround/body capture only); optional.
- **Sheet:** `characters.sheet_path` — used only for human reference/gallery and character-sheet editing, **never sent as a face ref**.
- **Costume:** resolved per scene/act (see 4.4), from `costumes.sheet_path` image + `costumes.prompt` text.

Update these rules in existing code:
- `node_image_ref_for_gen` for `character_card` (`gen_refs.blood:20-29`) and `character_card` thumbnail (`cv_util.js:643`) both use the **same** canonical face rule (`face_path` → face ref → fallback only to single-face sheet with warning), so card thumbnail and sent reference match. If a `character_card` has no `face_path`, its node UI shows a small amber badge `"No face locked"` with one-click **Set face from gallery**.
- `select_character_ref_full` / `Push to Canon Bible` / GNM captures all converge:
  - Route GNM `/gnm/captures` ref creation (`gnm_api.blood:324-329`) through `add_character_ref_full` (or call shared canon setter): first head capture (`kind: 'face_closeup'`) sets `face_path` if empty, first body capture (`kind: 'body'`) sets `body_ref_path` if empty; never overwrite an existing locked `face_path` without user clicking **Set as face**.
  - 3-panel sheet success (`finalize_gen_success`, `gen_jobs.blood:1695-1701`): continues to set `sheet_path` per current rule (`empty` or `sheet_set_primary`), **plus** crops the right-hand face column (x from `2/3` to `1` of image width, using existing Python PIL worker or ffmpeg `crop` — PIL already available for GNM/openai, ffmpeg guaranteed) into `data/media/projects/<film>/characters/<char>/face_from_sheet_<ts>.jpg`, adds a `character_refs` row `kind: 'face_closeup'` label `"<Name> face (from 3-panel sheet)"`, and sets `face_path` **only if `face_path` is currently empty**. If `face_path` already exists, gallery shows the new face ref with a `"Set as primary face"` button. Cropping failure is non-fatal (sheet still succeeds).
  - Generated `face_closeup` (`gen_jobs.blood:1703`) stops **unconditionally** overwriting a non-empty `face_path`: it overwrites only when `face_path` is empty or `params.set_primary_face == true` (explicit checkbox in sheet/face staging UI, default ON when `face_path` empty, default OFF once face exists). Also generate face close-up from `face_path` (fallback `sheet_path`) as identity ref (`ref_paths_for` `:1132` fix).
  - Sync `appearance` ↔ `canonical_block` on `patch_character_full` (`store_bibles.blood:89-101`): when `appearance` changes and `canonical_block` is empty or equal to previous `appearance` (or user clicks `"Sync identity block"`), update `canonical_block` too so Bible edits always reach prompts. Add `appearance` + `canonical_block` side-by-side in Character Bible UI with clear labels.

### 4.2 Knowing which characters are in a shot

One canonical cast resolver `resolve_shot_cast_ids(shot_id, scene_id)` in Blood:
1. Explicit `shot_cast` rows for the shot (authoritative when non-empty).
2. Plus characters linked via dialogue `line_ids_json` → `script_lines.speaker` matched to character names (exact, case-insensitive).
3. Plus whole-word / boundary-safe name matches in `subject`, `description`, `action` (match full name or first name with non-alphanumeric boundaries and minimum length 3, never plain `contains` — fixes `Ann`/`cannon`; drop the silent 3-character cap on canon refs — cap is handled by model preflight instead).
4. Union with explicit user additions on the shot (`Set cast` picker in Large Shot / Storyboard / Canvas inspector).

Population of `shot_cast` (so explicit cast is real and editable):
- Populate during `plan_shots_for_scene_full` from scene dialogue speakers + `PlannedShot` matched characters (and pass only scene cast characters to `PlanCharacter` in `store_shots.blood:433-439` instead of all project characters).
- Populate on `create_manual_shot_full` and when `PatchShotBody` updates `line_ids_json`/`subject`/`dialogue` (recompute inferred cast only if user hasn't manually pinned `shot_cast`; track manual pin via `settings_kv` key `shot_cast_manual_<shotId>` = `'1'`).
- Backfill existing shots lazily in a one-time migration/startup pass or on first read (`ensure_shot_cast_for_scene`), never overwriting manual `shot_cast`.

### 4.3 Building refs for a generation (priority, fairness, cap preflight)

Replace ad-hoc candidate assembly/truncation with one canonical ordering function `collect_shot_ref_plan(it, g, p)` used by `resolve_refs_for_gen`, `run_panel_full`, `stage_edit_full`, OpenAI/H3/pod send paths (with provider-specific send formatting kept at the edges):

**Order before cap (high → low):**
1. `base` / `edit_target` / `start_frame` image (the image being edited or animated — never dropped when editing).
2. Locked cast **faces**, one per character first (round-robin fairness: every character gets their face in the plan before any character gets a second image). Each entry carries `label = character.name` and `role = 'character'` (or `'face'`).
3. Scene/location `master_clean` / `best_plate_index` location plate (`role: 'scene'`).
4. Active Act / scene costume images (`role: 'costume'`) — protected alongside identity, not dropped below style.
5. Explicit user `p.refs` and wired refs not already added (deduped by resolved disk path, with roles preserved).
6. Style refs last (`active_style_<projectId>`) — style must never push a character's face out of the cap.
7. Second-round extras (body/costume extra angles, `prop_states` images for story-critical props in shot) only if slots remain.

**Cap & model preflight (Character Lock ON by default when faces exist):**
- Compute `required_faces` = count of locked characters in shot (or explicit locked character refs in `p.refs`).
- Model must satisfy `max_identity_refs > 0` and `max_identity_refs >= required_faces` (and `>= p.refs.len()` for user-attached refs where user explicitly attached them, or prompt user).
- If chosen model fails preflight (e.g. T2I `flux-1-schnell`, `max_identity_refs = 0`; or `qwen-image-edit-2511` cap 3 with 4 locked characters):
  - Try **automatic model upgrade/switch** among `available` models for `kind` whose provider has a configured key, choosing from a quality-first multi-ref priority list (`google-nano-banana-2-edit` (14), `gpt-image-2.6-flare`/`sunburst` (16), `nano-banana-pro-edit` (14), `seedream-v4-edit` (10), `p-image-edit` (5), `minimax-h3-image`/`h3-pod-image` (16), `qwen-image-edit-2511` (3)), picking the first whose `max_identity_refs` fits and that supports the requested `aspect_ratio`/`resolution`. Never pick a 1-ref Kontext model for 2 characters via `sameProv`.
  - If model was switched automatically: record `model_switch_notice` in response/meta and show a calm inline note on the card/panel (`Switched Flux Schnell → Nano Banana 2 to keep 2 character faces (refs aren't supported on T2I)`), never a silent change.
  - If **no** available model fits: reject **before staging/taking money** with HTTP `400 identity_refs_unfit` and payload `{required_refs, model_cap, suggested_models: [...available model ids that fit...]}` — UI shows a plain-language banner with one-click buttons: `[Use Nano Banana 2]` `[Remove extra ref]` (never silently drop a locked face).
- Fix `resolve_refs_for_gen` `max_refs <= 0` early return and `stage_items_full` generic validation so explicit refs are never accepted at stage time and silently dropped at run time.
- Fix `run_panel_full` / `stage_edit_full` (`image_ext_api.blood:568,682`) to run this plan/sort/dedupe **before** applying `max_ref_cap` slice, and return `dropped_nonlocked_refs` (only non-locked extras like style may be dropped, and reported).

**Name-bound legends (so the model knows which face belongs to which name):**
- Extend `StageRefIn` / `RefInputItem` label usage (both already have `label` fields — `StageRefIn.label` exists from 3-panel work!) so each character ref carries `label = "NEHA (face)"`, `label = "NEHA (costume)"`, etc.
- `public_prompt_with_ref_roles` (`gen_runpod_public.blood:334-370`, used by `compose_public_send_prompt` and `openai_prompt_for`) and `h3_prompt_with_legend` (`gen_h3_image.blood:97-139`) emit:
  - `Image 1 = face and identity of NEHA` / `Image 2 = face and identity of ARJUN` / `Image 3 = outfit of NEHA` (and matching `<Picture N>` form on H3), plus explicit rule `"Put NEHA's exact face (Image 1) on NEHA and ARJUN's exact face (Image 2) on ARJUN; never swap faces between characters."`
- H3 ordering (`h3_resolve_refs_ordered`, `gen_h3_image.blood:169-202`): sort refs **once** in the canonical order and build `<Picture N>` legend from that exact final list. If prompt text contains `<Picture N>` tokens authored earlier, remap tokens through the permutation map when re-sorting (extend existing `map_mentions_to_h3_refs` idea to stills), or skip re-sort when prompt already contains `<Picture` tokens and keep canonical order stable. Also add outfit preservation rule to `h3_prompt_with_legend` when costume role is present (currently missing at `:130-136`).
- Omni `h3-pod-ref-video` legend (`pod_graphs.blood:251-259`, `gen_runpod_pod.blood:2592-2594`): label each image ref with its character/prop/costume label (`<Picture 1> = NEHA (face)`) instead of generic `image ref i`.

### 4.4 Costumes & props that actually reach generation

- **Costume images (`costumes.sheet_path`):**
  - Add `PATCH /api/v1/costumes/{id}` support for `sheet_path` (extend costume patch body/handler in `store_bibles.blood` + route) and Costume image upload/generate buttons in Bibles Wardrobe / character detail and Design Props/Character board context menu `"Set as costume image for…"`.
  - `costumes.prompt` auto-fills from an uploaded costume image via image-to-prompt (`openImageToPromptModal` backend path) if prompt is empty, editable by user.
- **Scene-level costume override (for mid-Act outfit changes):**
  - Side table `scene_wardrobe(scene_id TEXT NOT NULL, character_id TEXT NOT NULL, costume_id TEXT NOT NULL, PRIMARY KEY(scene_id, character_id))`.
  - Lookup order: `scene_wardrobe` → `wardrobe` (Act default) → none. UI: Wardrobe matrix keeps Act rows and adds a "Scene overrides" expandable per scene (or right-click costume chip → `Apply to scene…`), plus Large Shot / Shot inspector shows effective costume chip.
- **Injecting costume & prop state into prompts and refs:**
  - Add effective costume text and costume `sheet_path` ref (`role: 'costume'`) into shot generation plan (both still and video), `assemble_prompt_ctx` for refine, and `video_item_prompt`.
  - Wire `prop_states` + `props.description`: when shot mentions a prop name and a named `prop_state` matches `cont_note` or shot state context, include state prompt text; if a prop has `asset_path` and is a hero prop in the shot, include as `role: 'prop'` ref after characters/costume (space permitting).
- **Planner cast & subject:** `plan_shots_for_scene_full` passes scene speakers (not all project characters) into `PlanCharacter` (`store_shots.blood:433-439`).

### 4.5 Prompt canon protection (overrides & refine can't strip identity)

Adopt the existing submit-time composition pattern (like `compose_public_send_prompt` / `h3_prompt_with_legend`, which append rules at send time without corrupting stored prompt):
- Add a pure `apply_canon_guard(prompt, shot_canon_ctx, guard_opts) -> str` that runs at **staging/submit** for any item with `shot_id` (and on explicit character-attached panel runs):
  - Ensures each present character's `canonical_block` (or concise identity anchor sentence) and effective costume phrase appear in the final prompt text — **appending a `Character & costume canon:` block if missing**, even when `it.prompt` is non-empty (batch prompt override, panel prompt, `openStagePromptModal` prefill, or AI-refined text). `prompt_override` remains honored for the shot's creative/action content, but locked identity & costume lines are appended unless user explicitly unlocks Character Lock for that shot.
- Fix `openStagePromptModal` (`views_canvas.js:2924`) prefill to use `shot_prompt_text(s.id)` (full compiled shot prompt) instead of raw `nodePrompt` description, and fix `preview_prompt_for_shot` (`api_helpers.blood:212-230`) to call the exact same `shot_prompt_compose` + canon guard as real staging so preview == what model receives.
- Fix `video_item_prompt` (`gen_jobs.blood:194-218`): include enriched `s.subject` (with `canonical_block` + costume) alongside `s.action`/`s.description`, plus shot location/mood/lighting continuity anchors and specific identity instructions (names + costume) rather than only generic `"Keep subject identity…"`.
- Refine safety (`ai_refine.blood`):
  - Include Act/scene `wardrobe` costume text and locked character names in `assemble_prompt_ctx`.
  - After LLM refine returns new prompt, run `apply_canon_guard` (or verify key canon tokens and re-append missing ones) so refine can never delete a locked face/costume description.
  - Only add `<Picture N>` appendix on H3 from the **final ordered ref plan**, and preserve existing `<Picture N>` tokens consistently.
  - Fix `model_max_refs_for` (`ai_refine.blood:301-309`) to return real catalog `max_identity_refs` (including `0` for T2I models) instead of fallback `10`/`16`.

### 4.6 Video identity: Frame-first by default, named Omni when needed

- Default shot video flow from Storyboard, Large Shot, Canvas and agent = **Use shot's selected frame as Start Frame**:
  - Before staging I2V (`h3-pod-video`, `h3-pod-video-fast`, `ltx-pod-video`, `wan22-i2v`), check `resolve_video_start_frame_disk` result at **stage time** (not silently at worker time): if shot has no succeeded `frame_take_id`, offer two clear choices in the review card: `[Generate frame first, then video]` (chains frame job → auto-stages video when frame succeeds and is selected; for chained jobs with approval, one approval covers the pair or user picks Auto) or `[Text-to-video without frame (lower consistency)]` (explicit opt-in with warning).
  - When `frame_take_id` is locked by user, video always uses that exact locked frame (`resolve_video_start_frame_disk` already prefers `shot.frame_take_id` at `:1578` — also pass explicit `start_ref_path`/`source_take_id` resolved at stage time and stored in `params_json` so later take changes never change an already-queued video job's start frame).
- Omni `h3-pod-ref-video` (for multi-character dialogue / reference-driven shots):
  - Auto-populate image refs from locked cast faces + costume refs (`role: 'character'`/`'face'` normalized to internal mapping that validation accepts for ref2va — currently `cv_video_panel.js:1114` sends `"reference"`, change to semantic role labels for legend while satisfying `validate_video_item_rules_sql`).
  - `run_video_panel_full` also merges `wired_image_refs_for_node` (like `run_panel_full` does) so wired character refs on canvas feed Omni video too.
  - Include character names in motion prompt + `<Picture i>` name-bound legend; keep `h3-pod-video` / LTX strict start/end frame validation unchanged (never reject start_frame flow).

### 4.7 Continuity & "Refs going in" visibility

- Extend `run_continuity_filtered_full` (`continuity_svc.blood`) with new non-blocking checks + safe jump links:
  - `missing_face_lock`: lead/supporting cast in a scene has no canonical face ref while Character Lock is ON.
  - `costume_change`: same character in adjacent scenes of same location/time has different costume without a `scene_wardrobe` override or `cont_note` explaining change.
  - `unselected_media`: shots with takes whose `frame_take_id`/`video_take_id` is empty, or `in_use` disagrees with `*_take_id`.
  - `identity_cap_risk`: shots whose cast count exceeds default frame model's `max_identity_refs`.
  - Fix modal subtitle in `scene_manager.js:1070` and Director brain prompt (`agent_director.blood:313`) so they describe real checks accurately.
- Show a compact **"Refs going in" thumbnail strip** on `#cv-imgpanel`, `#cv-vidpanel`, Large Shot generate and review modal: for staged gens it calls existing `GET /api/v1/generations/{id}/resolved-refs` (rid 453, `image_ext_api.blood:716`); before staging it computes the same client preview from selected cast + wired refs and warns inline (`⚠ ARJUN face will be dropped by this 1-ref model → Switch model`). On take cards, show a small badge on hover/inspector of which face/character refs produced this take from `take_extras.references_json` (`gen_jobs.blood:1723-1725`).

---

## 5. Pillar 2 — Canvas and Shots become one connected system

Principle: **A shot is one real entity (`shots` row) with one home on its scene's canvas (`shot_card`) and a family of candidate media cards (`gen_frame`/`gen_video` whose `takes.shot_id` = shot.id).** Storyboard is the table view of that same data; Canvas is the spatial visual view of that same data. Neither owns a separate truth.

### 5.1 Every generation carries `shot_id` when shot context exists

Backend (`image_ext_api.blood`, `cv_imgpanel.js`, `cv_video_panel.js`, `cv_panels.js`, `views_canvas.js`):
- Add `shot_id: str = ""` to `PlaceholderBody` and `PanelRunBody` (`image_ext_api.blood:4-89`) and propagate into template take/gen, `StageItemIn` children in `run_panel_full` / `run_video_panel_full` (`:600-608`), and `stage_edit_full` (`:685`).
- Server-side fallback inference (never trust only client): in `create_placeholder_full` / `run_panel_full` / `stage_edit_full`, when `shot_id` is empty and `place_anchor_id` / `source_node_id` / anchor node is provided, resolve anchor `shot_card.ref_id` (a `shots.id`) or anchor take's `t.shot_id` — reuse the exact inference pattern already proven in `resolve_video_node_anchor` (`agent_craft.blood:452-495`, currently used only by agent tools).
- Frontend:
  - `cv_imgpanel.js` (`:1080-1104`) passes `shot_id` in placeholder/run-panel bodies when panel is opened from a `shot_card` (add `shotId` option to `openImagePanel` / `createImagePlaceholderAndOpenPanel`) or from a take-backed node whose `t.shot_id` is set. Panel header shows a chip `Shot 3.2 · linked` (click to unlink → set `shot_id=''` for free exploration).
  - `cv_video_panel.js` `buildStageItemFromState` (`:2835`) sets `shot_id` from `P` state (inferred on open via `shotForNode(n)` or node `ref_id` when `shot_card`), and modal title/header shows the shot link chip.
  - `stage_edit_full` (`/images/stage-edit`) inherits `shot_id` from source take by default when editing a shot's frame (`Shot › Edit & Merge / Inpaint / Change Style / Change Angle` keeps shot lineage so edited result can be used in the same shot — user still clicks **Use** to select it, never auto-replaces locked take).
  - Note-level `#cv-genpanel` and `/text-nodes/generate` (`ext_gen_api.blood:182-201`): when `text_note` sits inside a shot group/section linked to a shot (or selected alongside a `shot_card`), pass `shot_id` or leave `0`/loose explicitly; wire **all** `pendingRefs` (not just index 0 at `cv_panels.js:903-905`) and wire refs **before** enqueueing (`stage_items_full` already accepts `it.refs` — pass `gp.pendingRefs` directly into `refs` instead of post-enqueue edge wiring).

### 5.2 One shot family layout on Canvas (no scattered `Generated Media` cards for shots)

- Every scene canvas gets a **`Shots`** section (or uses a deterministic per-shot cluster region anchored below `Scene References`) and keeps the existing `Scene References` and freeform board area. Keep existing node ids so nothing breaks on reload.
- Placement rule for any generation with `shot_id` on a canvas belonging to that shot's scene:
  - `stage_place_node` (`gen_jobs.blood:368-434`) and `run-panel` child placement (`stage_items_full` `:903-946`) use **one shared placement function**: place new candidate cards in a tidy fan/grid immediately to the right of (or below inside the same row band of) that shot's `shot_card`, never far away in a generic bottom `Generated Media` section. If anchor node is the shot's placeholder card that got merged by `bind_first_candidate_to_anchor`, place extra candidates right beside that anchor card (already done for anchor runs — make plain `/generations/stage` with `shot_id` + `place_node` follow the shot card position too).
  - Candidate cards get a `lineage` wire from the `shot_card`? Careful: `canvas_edges` cycle detection traverses all roles, and `lineage` role maps to `""` in `edge_role_to_ref_role` (ignored as input ref — good, so it won't inject frames as faces on next gen!). Use `lineage` edges (`shot_card → candidate card`, label = shot number) for visual family grouping and lineage tracing, **and** ensure `edge_role_to_ref_role` continues mapping `lineage` to `""` so shot's selected frame never feeds back into itself as an identity ref. Check `is_ref_cardinality_one` and cycle rules in `apply_canvas_batch` (`store_canvas.blood:426-470`) — `lineage` has no cardinality-1 constraint and shot_card has no incoming lineage wires, so no cycles.
  - Result on Canvas: `shot_card` on the left showing chosen take + shot number + status, with its candidate frames/videos neatly grouped to its right, each linked by a subtle `lineage` wire and carrying a small `Shot 3.2` badge (and `In shot` / `Locked` star badge when it is the selected take).
- Loose cards (generated with no `shot_id`, e.g. pure visual exploration on canvas or board) still work exactly as today (`Generated Media` section or beside anchor) and can be attached to a shot anytime (5.4). Shots that live on a **board canvas** (`scene_id = 'board:…'`): board canvases have no scene shots, so card `shot_id` linkage still works at DB level, but placement prefers board-local beside-anchor positions (skip forcing `Shots` section on `board:` canvases).

### 5.3 Selection & lock rules a director can trust

Rules in `finalize_gen_success` (`gen_jobs.blood:1666-1689`) and `select_take_for_shot` (`store_shots.blood:695-718`):
1. **New take fills an empty slot; never steals an occupied slot by default.**
   - On take success for `shot_id`: if slot (`frame_take_id` / `video_take_id` / `sketch_take_id`) is empty → select it (`*_take_id` + `in_use=1` consistently).
   - If slot already has a take (whether locked or auto-filled) → do **not** change selection automatically. Add take to shot's candidates (`shot_id` set, `in_use=0`) and update shot's candidate count badge / show quiet toast `"New frame ready for Shot 3.2 — review"` (no modal popups while working).
   - Keep old behavior available via an explicit toggle in Settings / Storyboard bulk menu: `"Auto-select newest finished take (override current pick)"` (writes project pref in `settings_kv` `auto_select_takes_<projectId>` = `'1'`, default `'0'` once shot has a take — cleanest default: auto-fill only when empty unless toggle ON; `lock_*` still blocks auto-fill when slot is empty? Simpler: `lock_*` blocks any auto-selection as today, and occupied-slot protection adds a second guard). Lock icon on shot card (`🔒` lock_frame / lock_video) clearly shows "Manual pick locked — new takes won't replace this".
2. **`in_use` and `*_take_id` always agree.**
   - Centralize all writes to `in_use` and `shots.*_take_id` through one helper `apply_shot_slot_selection(shot_id, kind, take_id, lock_bool)` — updates `*_take_id`, `in_use` flags for that kind, and `lock_*` (when lock requested or explicit manual Use) in one transaction. Fix `save_direct_take` (`gen_jobs.blood:2156-2171`) so it never sets `in_use=1` when slot was not updated.
   - `reset_take_selection_full` (`store_shots.blood:783-807`) clears locks and picks newest succeeded take — remains as `"Reset to newest"`.
   - `detach_take_from_shot` (`store_assets.blood:338-351`) also clears `lock_*` for any slot it cleared (currently leaves locks stuck ON at `lock_*=1` pointing to nothing).
3. **One-click `Use` on every take card on Canvas.**
   - Hover bar / context menu on any `gen_frame`/`gen_video` with a `take_id` (and inside Large Shot & Storyboard where `Use take` already exists):
     - If take has `shot_id` → **Use in Shot 3.2** (calls `select-take` → locks slot; button label after use: `In use · Locked` with small unlock icon to unlock).
     - If take is loose (`shot_id == ''`) → **Use in a shot…** (opens shot picker).
     - Also keep an explicit `"Auto (newest wins)"` chip in Shot details for directors who want auto-updating.

### 5.4 Canonical "Attach to shot" without duplicate take rows

- Reuse `POST /api/v1/shots/{id}/select-take` (`select_take_for_shot`) as the **one backend path** for linking an existing take to a shot:
  - It already relinks `t.shot_id` from `''` to `shot_id` in place (`store_shots.blood:702`) without copying files or losing prompt/model/seed.
  - Small extensions to `SelectTakeBody` (`api_helpers.blood:82-85`): optional `lock: bool = true` (default `true` keeps current API behavior) and allow `t.shot_id` belonging to a **different** shot to be **moved** only when body passes `reassign: true` (for UI `"Move to shot…"` with explicit confirm — old default stays `take_mismatch` for safety). Map UI kind via `selKindForTake` logic (`video` → `'video'`, `sketch` → `'sketch'`, everything else → `'frame'`, never `'image'`).
  - Optionally place/update a canvas card for that take on the target shot's canvas cluster if user checked `"Also show card on shot's canvas"` (default ON when attaching from a canvas of the same scene; if attaching from another scene's canvas, keep card where it is and show shot chip `Shot 3.2 (Scene 3)`).
- Update Canvas UI (`cv_imgactions.js` `openAddToStoryboardModal`, `views_canvas.js` `openVideoShotPickerModal`):
  - For any card that already has a real `take_id` (`gen_frame` / `gen_video` / take-backed `image_ref`): call `/shots/{id}/select-take` (not `/images/add-to-shot` or `/videos/add-to-shot`), then update the card's `t.shot_id` in `CV.takes`, re-render card badge, draw/update `lineage` wire from target `shot_card` if same canvas, and toast `"Linked to Shot 3.2 and selected (Storyboard & Cut updated)"`.
  - Keep `/images/add-to-shot` and `/videos/add-to-shot` **routes intact and untouched in behavior for external/MCP compatibility** (and UI still uses them only for non-take items like external uploaded `image_ref` URLs with no take row — or better, import those as a real take via existing upload→take helper then `select-take`, falling back to old endpoints when needed).
  - Shot picker modal shows **all project shots with paging** (`GET /projects/{id}/shots` cursor paging — current picker caps at 30 shots per scene group `cv_imgactions.js:642` and video picker fetches only first 500 `views_canvas.js:2158`); add search by scene/shot number/description, thumbnails of current shot frame, and pre-highlight shots on the current canvas.

### 5.5 Take cards and shot cards know about each other

Frontend Canvas (`views_canvas.js`, `cv_nodes.js`, `cv_util.js`, `cv_panels.js`):
- `shotCardHtml` (`cv_nodes.js:295-305`): show shot number (`shot_number` within scene + film index tooltip), size/lens, status pill, selected frame or video poster, candidate count (`CV.takes` filtered by `t.shot_id == n.ref_id` and `status == 'succeeded'`), and 4 quick action buttons on card footer (visible on hover/selected so cards stay clean):
  - **Frame** (opens shared review modal pre-filled for this shot, not blind immediate stage),
  - **Video** (opens shared video review anchored to shot's frame),
  - **Takes** (Large Shot on `Takes` tab),
  - **Details** (Large Shot on `Shot details` tab).
- `gen_frame` / `gen_video` card badge & menu when `t.shot_id` non-empty:
  - Corner badge `Shot 3.2` + `★` if `id == shot.frame_take_id || id == shot.video_take_id` (derive from shot pointer, never just `in_use`).
  - Context menu adds: `Open in Shot (Large Shot)…` (`openShotTakesSafe` — already imported unused in `views_canvas.js:15`), `Open Shot in Storyboard` (`openSceneInStoryboard(sceneId, shotId)`), `Show Shot Card on Canvas` (`focusNodeById` on the `shot_card`), `Detach from Shot` (existing rid 340 `detach` endpoint — wire into menu), `Add to Timeline` (passes explicit `timeline_key` and `shot_id`).
- Filters: `shotStatus` and `sizeFilter` in `passNodeFilter` (`cv_util.js:676-687`) also match take-backed `gen_frame`/`gen_video` via `shotForNode(n)` (`cv_util.js:626-632` already resolves this) so filtering "Close-up" or "Needs review" hides unrelated loose cards only when user toggles `"Include linked take cards in filters"` — default ON for shot-linked cards on scene canvas.
- Inspector for `shot_card` (`cv_panels.js:57`) gets a dedicated **Shot Direction** tab set: `Shot` (real editable fields size/angle/lens mm/aperture/move/focal/duration/status/dialogue/description/subject/action + `prompt_override` with reset-to-compiled button + live compiled prompt preview), `Refs & Canon` (shows cast characters from `shot_cast`, their locked face thumbnails, effective costume chips, incoming wire refs, and `Character Lock` per-shot status), `Takes` (top candidates with thumbnails + `Use` + `Open all`). Patch via existing `PATCH /api/v1/shots/{id}` (`PatchShotBody` already supports all these fields including `lock_*`). Keep node prompt editor for non-shot nodes (`gen_frame` edit prompts, notes) under the second tab.

### 5.6 Canvas shot card lifecycle & two-way deep links

- **Two-way deep links (`scene_links.js`):**
  - Implement `openSceneInCanvas(sceneId, shotId = '')` (keep signature compatible — also accept object `{sceneId, shotId}`) setting sessionStorage key `flick:canvas-shot-pending` = `{sceneId, shotId}` and calling `openScene(sceneId)`. When canvas loads, find `shot_card` with `ref_id == shotId` and call `focusNodeById(id, true)`; if `shot_card` is missing, recreate it on that scene's canvas via batch op (`POST /canvases/{id}/batch` `add` `kind: 'shot_card', ref_id: shotId` — verify `NodeOp` fields allow `kind`/`ref_id` insert, used by `store_canvas.blood:320`) and focus it.
  - Wire Storyboard row click double-click / `Canvas` button and Large Shot `Open on canvas` to pass `shotId` (Large Shot currently only opens scene).
  - Make `findSceneForNode` (`views_canvas.js:4277-4302`) prefer backend lookup: add lightweight route or reuse `canvas_nodes` lookup by `ref_id` via a small query endpoint (`GET /api/v1/takes/{id}/canvas-locations` or extend `nodes-by-ids` lookup) instead of scanning all project canvases in chunks of 10 HTTP requests. (Existing endpoint stays untouched; add a small optional lookup route in next free rid band.)
- **Shot card integrity on canvas:**
  - Prevent duplicate `shot_card` creation on the same canvas: in `apply_canvas_batch` `add`/`duplicate` and client `duplicateNodes` (`views_canvas.js:1448-1475`), reject/redirect duplicate `shot_card` for a `ref_id` already on that canvas — client focuses the existing card and toasts `"Shot 3.2 is already on this canvas"`. Duplicating a `gen_frame`/`gen_video` should create a **new independent staged/copy take row** or clearly be a reference alias — simplest non-breaking choice: keep `gen_*` duplicate behavior as-is (existing muscle memory), only dedupe `shot_card`.
  - `relayout_scene_shot_cards` (`store_shots.blood:341-385`): order strictly by `film_ord, id` (not stale coordinates), place shot cards inside a **`Shots` section** (`parent_id` = section id, locked section = 0 so users can still move them freely), and never stack duplicates (dedupe positions map by node id). Call relayout after `reorder_shots_full` so canvas order always matches story order. Add option `relayout_scene_shot_cards(only_missing: bool)` or a `"Sync shot cards on canvas"` button that **recreates missing `shot_card` nodes** for any scene shot that has none on canvas (restores cards deleted accidentally on canvas without touching shots/takes).
  - Canvas `+` menu and blank-canvas context menu add **`Shot card…`** (opens shot picker filtered to current scene first → creates `shot_card` on canvas if missing, or focuses existing).
  - Deleting `shot_card` on canvas keeps deleting only the node (existing safe behavior — shot/takes survive), and toast says `"Shot card removed from canvas (shot & takes kept)"` with **Undo** (already supported via `save_undo_group` in `apply_canvas_batch`).
- **`canvas_payload.shots` covers cross-canvas shot cards:**
  - In `store_canvas.blood:35`, include `ShotView`s for shots referenced by any `shot_card.ref_id` on that canvas in addition to `list_scene_shot_views(cv.scene_id)` (dedup by shot id) — fixes `?` metadata when a `shot_card` is copied to a board or another scene's canvas.
- **Tidy respects sections:**
  - Fix `compute_tidy_map` (`store_canvas.blood:234-260`) so nodes keep their `parent_id` and are laid out **inside their parent section's rectangle** (expanding section `w`/`h` if needed, emitted as `update` ops for sections in the same batch). Add tidy mode `'by_shot'` grouping `shot_card` first and placing its linked `t.shot_id` take cards immediately adjacent in a neat row block. Never move children outside their locked sections.
- **Multi-scene view (`act` / `all` / `custom`) — scenes stop overlapping:**
  - Compute a deterministic canvas-local origin offset per scene index in current scope (e.g. scene column = `index % 2`, row = `floor(index / 2)`, each tile spaced by max bounding-box width/height + 600px gap; or vertical stack with per-scene Y offsets computed from each scene's max node Y + 800). Apply offset **only at render/hit-test/pan delta boundary** or apply real coordinate offset with mapping on save — cleanest safe approach: keep stored node `(x, y)` untouched; compute `displayOffset(node.canvas_id)` during render (`cv_nodes.js` render transform adds offset for non-primary scenes) and subtract offset when converting screen drag deltas to saved `x, y` for nodes in non-primary canvases. Simpler and zero-migration alternative: default multi-scene scope opens a **Scene Overview strip** (one large summary card per scene showing scene number, heading, shot count, mini contact sheet of first 4 frames, `Open scene` button) instead of merging raw overlapping nodes, with a button `"Open merged canvas (experimental)"` for anyone who wants raw nodes. Plan: implement origin-offset rendering properly (it's contained: render offset map + drag/resize offset subtraction + wire endpoints using offset positions) and put `"Scene cards overview"` as an additional optional view.
  - Reduce Canvas quiet-poll cost: `loadCanvasData` (`views_canvas.js:230-258`) currently refetches all project generations, all project takes (`/projects/{id}/assets` up to 10,000) and `/assets` on every quiet refresh. Add `?since_rev=` / `changed_since` lightweight delta or only refresh project takes/gens when active generation/media jobs count > 0 (poll knows busy status) — keep full fetch on mount, scope change and after user actions.

---

## 6. Pillar 3 — One Generate / Review / Approve pipeline (no more 10 parallel stacks)

Do **not** delete `#cv-imgpanel`, `#cv-vidpanel`, Large Shot, `stageItemsModal` or specialized menus — they have valuable controls (OpenAI quality, pod LoRAs, Omni slots, craft drawers, style chips, camera panel, inpaint, etc.). Instead, unify **what happens around the prompt box**: model preflight, shot link, refs plan, review, approval and placement.

### 6.1 One shared submission & review module (`js/shot_generate.js`)

Create one client module exporting:
- `prepareShotGeneration({kind, shotIds, items, defaults, sourceContext})` — builds canonical items with `shot_id`, cast refs (from server `preview_refs` endpoint or existing shot payload), model default chosen by **capability + key availability + cost**, never defaulting character work to `studio_concept` silently (if project default provider is `local` and user hasn't explicitly chosen local mode, label button clearly `Use local concept painter` vs cloud models; for character sheets/face closeups never default to `studio_concept` unless user explicitly selected local).
- `openGenerationReview(opts)` — one stack-safe overlay (use `openOverlay` from `pod_common.js` at `zIndex: 950`, light theme, **never `openModal`** so it never wipes Storyboard/Large Shot underneath) used for pre-stage review **and** approval decisions. Replaces visual duplication between:
  - `stageItemsModal` (`sb_stage.js`) — becomes a thin wrapper calling `openGenerationReview({mode: 'prestage', ...})` so its external callers keep working.
  - `renderApprovalDecisionUI` (`sb_stage.js:141`) and `openApprovalsModal` (`views_chat.js:1095` `renderApprovalModalBatch`) — unified into one approval renderer (`openGenerationReview({mode: 'approval', approvalId, batches...})`) with **all features combined**: batch tabs, per-item checkboxes, editable prompt, model dropdown with ₹/$ cost label (`modelCostRangeLabel`), `✨ Refine` (`refinePromptModal`, stack-safe at z=1000), video `Settings` (`openVideoGenSettings`/`mountVideoPanel` modal host), estimated batch cost, Skip all / Run selected. Keep exported function names (`renderApprovalDecisionUI`, `openApprovalsModal`) as delegating wrappers so every existing import and test continues to work.
  - Large Shot private `openGenerateModal` / `openAnimateTakeModal` (`sb_large_shot.js:1117`) — replaced by a call to `openGenerationReview` (or reuse of `mountVideoPanel` for video settings tab inside it) with identical parameters preserved (start-frame take dropdown becomes `source_take_id` preselected from shot's frame/selected take; motion prompt prefill from `shot_motion_text` including canon guard; cost estimate & Motion guide button preserved via `openVideoGuide`). Large Shot stays open underneath; review overlay stacks above it at z=950 without closing Large Shot.
  - Inspector `Stage Frame` / `Stage Motion` (`cv_panels.js:331-332`) and shot card footer `Frame` / `Video` buttons — open `openGenerationReview` (with `"Quick run (skip review)"` one-click option in Advanced or via `Alt+click` for power users) instead of blind immediate `stageItems` that surprises with a different approval modal.
- **Eliminate double review:** `mode: 'prestage'` produces staged batch → if backend returns `approval_id`, the **same overlay instance** transitions into `mode: 'approval'` in place (no close-and-reopen jump), preserving user edits by passing them into staged items (`items_json`) — or better, preflight policy decision client-side via a lightweight `policy_preview` field (or reuse returned approval items which already contain edited prompts/models from `stageItemsModal` submission) and render the approval item list from the staged rows. Never show two separate prompt-editing dialogs for one click.
- **Rich panel integration (`#cv-imgpanel`, `#cv-vidpanel`):**
  - Keep panels anchored and functional; add the **Shot link chip + "Refs going in" strip + model cap warning** at the top of the panel.
  - Route `run-panel` through the same server preflight (shot_id inheritance, cast auto-refs when Character Lock ON and refs are insufficient — never overwrite explicit user-chosen refs, only supplement missing locked character faces up to cap with fairness, or prompt user if cap too small), and surface `approval_id` consistently with the unified approval card button (inline bar in panel gets an **Open review & approve** button opening the unified approval overlay — fixes current panel-only silent hold at `cv_imgpanel.js:1013`).
  - Clarify two-step refine: replace two invisible-stage clicks with explicit button label switching:
    - When `Auto-refine` toggle is ON: first button text is `1. Refine prompt` (shows spinner and note `"Review prompt, then click Generate Image"`), and after refine completes the primary button text becomes `2. Generate Image` (highlighted). Users who want one-click can turn off `Refine before generating` (Settings or panel checkbox). Never make the first click look like nothing happened.
- Fix note-level `/text-nodes/generate` flow to stage with explicit `it.refs` and preflight **before** enqueueing (extend `NoteGenBody` or route UI through `stage_items_full` directly with `refs` and `scene_id`/`shot_id` and `place_node` so node placement and ref attachment happen atomically at stage time). Keep `/text-nodes/generate` route working for compatibility.

### 6.2 Approval policy & budget controls in plain English

- Move policy settings into **Settings → Generation & Budget** (and keep chat `#chat-mode-sel` synced to the same `projects.approval_mode`):
  - Radio cards with clear descriptions:
    - **Manual approval** — `"Review every batch before it runs (including free local previews)."` Option checkbox `"Approve $0 local jobs automatically"` (default ON) so local free previews never nag even in manual mode.
    - **Auto (recommended)** — `"Run cheap stills automatically; ask before videos, large batches, or expensive runs."` Editable thresholds (currently hardcoded at `gen_jobs.blood:992-1008`): max still batch count without asking (default 4), max cost in ₹/$ before asking (default ₹ equivalent of $2, converted via `S.usdInrMilli` / stored in cents or micros consistently — DB stores `cost_cents` / `est_cost_cents` and micros for take extras; store threshold in `settings_kv` `approval_prefs` as cents to match `est_cost_cents` math), and `"Always ask before videos"` checkbox (default ON).
    - **Autopilot** — `"Run everything within your daily budget without asking."` Editable daily budget cap (currently default $250 = `daily_cap_cents=25000`, not exposed in Settings) with ₹ display. When batch would exceed daily cap in Autopilot, create an approval request (or offer `"Approve over-budget run once"` button on a clear confirmation dialog) instead of only failing with raw `400 budget_cap_exceeded` — keep API returning structured error payload so existing callers still see 400 unless `create_approval_on_overcap` flag set by UI.
  - `gen_policy.blood` `policy_requires_approval` reads these settings (falling back to current defaults when unset so existing tests that assert default behavior — check `integration_tests.blood` for hardcoded assumptions and update tests intentionally alongside documented new defaults).
- **New project defaults:** `create_project_with_structure` keeps `local` default models when user creates an offline film with no API keys (honest $0 start) **but** sets `approval_mode = 'auto'` with `Approve $0 local jobs automatically = ON` (or `'auto'` + local-free bypass in `gen_policy` — cleaner: in `policy_requires_approval` treat local provider zero-cost batches as never requiring approval except when `mode == 'manual' AND manual_approves_local == true`). On creation wizard, if API keys are already saved, pre-select recommended multi-ref cloud image model (`google-nano-banana-2-edit` if RunPod key present; `gpt-image-2.6-flare` if only OpenAI key) and suitable video model — user can still change default model/provider anytime. Also add `runpod_pod` and `openai` options to Settings default provider dropdown so pod and OpenAI defaults can actually be chosen (`app.js` `openSettingsModal`).

### 6.3 Honest planning and one-click "Make storyboard"

- Storyboard toolbar has two clearly named buttons (or one split button):
  - **`Plan scene shots…`** (opens `openPlanModal` for active/selected scene).
  - **`Plan all scenes…`** (opens `openPlanAllModal`). Never label the all-scenes modal trigger just `Plan shots` (`#sb-plan-top-btn`).
- Planner label honesty: label button/modal `"Plan coverage (heuristic)"` and add an **`AI Director coverage plan`** option when `llm_key` is configured (LLM proposes shot list JSON validated through `core/planner` schema and inserted via `plan_shots_for_scene_full`-style SQL with undo + `shot_cast` populated). Keep existing `core/planner.blood` heuristic planner fully available offline at $0 — it is fast and deterministic, just labeled truthfully.
- Fix `plan-shots` `make_frames` (`api_routes_b.blood:32-35`) to stage frames **only for newly inserted shot IDs** (unless request explicitly passes `all_scene_shots: true`). Undo group includes staged generations/cancels staged jobs on revert.
- After shot planning, show one clean next-step banner/toast on Storyboard and Canvas: `"Planned 14 shots → [Make storyboard frames (14)]"` where Make storyboard opens the unified review (showing model with multi-ref support, cast refs count per shot, total ₹/$ cost and local $0 option if chosen).

---

## 7. Pillar 4 — Live, non-destructive Cut & trustworthy Export

### 7.1 Cut follows selected takes without wiping manual edits

Use side table `timeline_clip_meta` (migration v14 — `timeline_clips` 14-column struct untouched):

```sql
CREATE TABLE timeline_clip_meta(
  clip_id TEXT PRIMARY KEY,
  take_id TEXT NOT NULL DEFAULT '',
  auto_managed INTEGER NOT NULL DEFAULT 0,
  manually_edited INTEGER NOT NULL DEFAULT 0
);
```

- `auto_edit_timeline_full` (`timeline_svc.blood:114-169`) gains a non-destructive default mode (`mode: 'sync'`, called by UI button now labeled **`Sync cut`**; old destructive behavior kept only as explicit secondary menu **`Rebuild timeline from scratch…`** with confirmation dialog naming what will be removed and offering undo backup — wrap old rebuild in `save_undo_group` or snapshot `timeline_clips`/`timeline_clip_audio` rows so Revert works):
  - Sync mode reads shots in scope ordered by `film_ord` and each shot's selected take (`video_take_id` → `frame_take_id` → `sketch_take_id` if `use_sketches` → gap placeholder).
  - Updates/creates/removes **only auto-managed `main` shot clips and their auto dialogue clips** (`auto_managed = 1` in `timeline_clip_meta`, matched by `shot_id`):
    - If an existing auto-managed clip for `shot_id` is **not** `manually_edited`: update its `asset_path`, `kind`, `duration_ms`, `start_ms` (re-packed in shot order with the gap timing logic preserved for manual clips) and `take_id` in `timeline_clip_meta`.
    - If clip **was manually edited** (user trimmed/dragged it — `PATCH /timeline/ops` `update`/`split`/drag marks `manually_edited = 1` for affected clips): keep its manual `start_ms`/`duration_ms` and only update `asset_path` when user clicks per-clip `"Use new selected take"` (or global `"Also update trimmed clips' media"`), so manual timing is never silently destroyed.
    - **Never touch `title`, `music`, `sfx` tracks** (and never delete non-auto-managed clips on `main`/`dialogue` — user-dragged overlays or extra clips stay put). Dialogues: update only auto-managed `dialogue` clips tied to `shot_id` (track mapping stored via `timeline_clip_meta` or matching `track='dialogue'` + `shot_id` + `auto_managed=1`).
  - Gaps for shots without any take get a labeled slate (see 7.3).
  - Returns `{updated, added, removed, skipped_manual}` so UI toasts `"Cut synced: 5 shots updated · 2 manually trimmed clips kept"`.
- **Live follow when a take is selected or finishes:**
  - In `select_take_for_shot` / `apply_shot_slot_selection` and `finalize_gen_success` auto-selection, call `sync_timeline_shot_clips(shot_id)` (lightweight single-shot sync): for any existing timeline key that already has an auto-managed clip for `this shot_id` (`scene:<sceneId>` always; `act:` and `project:` timelines only if they already contain clips for this shot — never auto-create project-wide timelines just because one shot changed), update that clip's `asset_path`/`kind` (and duration if not `manually_edited`) and its `take_id` in `timeline_clip_meta`.
  - Director effect: pick a different take on Canvas or Large Shot → Storyboard updates immediately, Canvas `shot_card` updates immediately, **Video Editor cut and Export automatically use the new take**. If user trimmed the old clip, duration stays and user sees a small `"Newer take available"` badge in Editor with one-click Apply.
- **Editor UI (`views_editor.js`):**
  - Show current scope clearly in a breadcrumb (`Scene 3 — INT. …` / `Act 2` / `Full film`), and set module `scope` and `S.timelineKey` deterministically from explicit parameters.
  - Fix `window.__appActions.autoEditScene(sid)` (`app.js:676`) and Editor `Auto edit` to call a new pure async `openEditorForScope('scene', sid, {autoSync: true})` that **sets `scope = 'scene'`, `S.editorScope = 'scene'`, `S.timelineKey = 'scene:'+sid`, `S.activeSceneId = sid` before** rendering/loading timeline (no `setTimeout(...,150)` race and no stale `scope` variable at `views_editor.js:169`).
  - Keep all existing Video Editor controls: 5 tracks (`main`, `title`, `dialogue`, `music`, `sfx`), transport, Canvas2D preview, Split at playhead, Pack gaps, Title card, Add audio (music/SFX/voice), ElevenLabs TTS, Detach/Restore audio, Slow push-in, numeric inspector, Volume, scale from→to, mute track headers, Recent exports.
  - Add `Sync cut` badge when selected takes changed since last timeline sync (`timeline_clip_meta.take_id != shots.video_take_id/frame_take_id`), clickable to run non-destructive `sync`.

### 7.2 Canvas "Add to Timeline" always targets the visible scope

- Both `addImageToTimeline` (`cv_imgactions.js:665`) and `addVideoToTimelineAction` (`views_canvas.js:2144` → `/media/add-to-timeline`) explicitly compute `timeline_key` from the **canvas the card sits on**: if card belongs to a shot → `scene:<shot.scene_id>`; else if card is on a scene canvas → `scene:<n.scene_id>`; only use `S.timelineKey` if Editor is currently open on that exact scope (and show target in menu label: `Add to Timeline (Scene 3)`).
- For take-backed cards pass `take_id` (so `add_media_to_timeline_full` sets `shot_id` from `t.shot_id` even on images — extend `add_media_to_timeline_full` to accept `take_id` for still images on main track using shot duration or default 3000ms, or use `/timeline/ops` `add` with `shot_id = t.shot_id` and explicit `timeline_key` + `start_ms`). Return `timeline_key` in toast: `"Added to Scene 3 timeline (Main track)"` with an `"Open in Editor"` action button that opens Editor with `timeline_key` preselected (no auto-run races).

### 7.3 Export you can trust (and more formats as pure additions)

- `openExportModal` (`views_editor.js:1041`) rebuilt as stack-safe overlay (`openOverlay`) showing:
  - **Scope selector:** `Scene` / `Act` / `Film` + scope dropdown (defaults to current Editor scope if Editor open on that exact scope, else current active scene — never a stale leftover `S.timelineKey`). Displays exact human name: `Exporting: Scene 3 — INT. HOUSE - NIGHT (14 shots)`.
  - **Pre-flight summary panel** (computed on open via a small `GET /timeline/preflight?timeline_key=…` endpoint or client check over loaded shots + timeline clips):
    - Number of clips on Main, total duration, missing-media gaps count, manually trimmed clips count, continuity warnings count (`run_continuity_filtered_full` summary for that scope, non-blocking with link to open Continuity modal), whether timeline is out of sync with current shot selections (button `Sync now` right inside Export modal).
  - Existing fields kept: Export label, Resolution (`720p`, `1080p`, `1440p / 2K`, `2160p / 4K` fitted to project aspect).
  - **Unshot gaps render labeled slates, not random paintings:** change `clip_image_local_path` fallback in `export_worker.blood:287-295` so an empty/unresolvable `asset_path` renders a clean dark gray slate image (cached PNG via PIL/ffmpeg `color` + `drawtext`) with shot number (`Shot 3.2`), scene heading short label and `"NO TAKE SELECTED"` text — never a fake procedural location photo that looks like finished footage. Same for `views_editor.js` Canvas2D preview (draw slate with shot label instead of blank/random frame).
  - Poll progress by **returned export `id`** (`POST /api/v1/exports` returns or can return `{id, ...}` — check `start_export_full` return shape in `timeline_svc.blood:243-250`; if it currently returns only `{ok}` or row, return full `ExportRow` JSON / `{export_id}` while keeping existing fields so nothing breaks) and store last export id in module state, matching `exportsList.find(e => e.id === exportId)` — never match by user-typed label string. When modal closed and job finishes, topbar Export button gets a dot + Recent exports toast/notification.
  - Sidecars kept: MP4 + `_shots.csv` + CMX3600 `.edl`.
  - **New optional sidecars (pure additions, additive routes/fields):** SRT subtitles generated from `script_lines` / shot `dialogue` timing on timeline (`_subtitles.srt`), and CMX audio events (`AX` / audio tracks) or basic OTIO JSON (`_timeline.otio`) written alongside — low risk, pure file writes in `write_export_sidecars` (`export_worker.blood:481`). Keep ProRes master option only if `ffmpeg` has `prores_ks` encoder (detect once via `ffmpeg -encoders` check and show `ProRes 422 (mov)` in a format dropdown only when supported; H.264 MP4 remains default).

---

## 8. Pillar 5 — Per-project folders + Asset Manager + Script-to-Cast bootstrap

### 8.1 Per-project storage & Asset Manager (executes `saperate-folder.md`)

Implemented together with the above so all newly locked character refs, costume refs, sheets and shot takes land in organized places:

- Disk: `data/media/projects/<slug>_<idtail>/{uploads,character_sheets,characters/<char>,costumes,props,takes,audio,exports}/`, URL `/media/projects/...` (nested `/media/` serving already works, verified by `/media/gnm/<jobId>/`). All new writes go through `project_media_paths(project_id, category, filename, character_id)` — old files and DB paths untouched. 3-panel auto-cropped face (`4.1`) uses `characters/<char>/` here.
- Asset Manager (`assets_drawer.js` + `store_assets.blood`): system category folders in `asset_folders` (reserved deterministic ids) + existing custom folders, standard folder column (All Media, Generated Media, Uploads, Character Sheets, Faces & Character Refs, Costumes, Props, Audio, Exports, custom folders, Ungrouped). Auto-file new uploads/generations; never auto-move items the user manually placed into custom folders.
- Pickers (3-Panel modal, Character Lock set-face/set-body pickers, Costume image picker, Shot cast ref override, Image/Video panel ref picker) use the shared thumbnail folder picker showing current film's folders first, with explicit `"Other films…"` browser for cross-film borrowing.

### 8.2 New Film & Import becomes a guided 3-click start (no feature removed)

- `openCreateProjectModal` (`views_acts.js:143`) gets 3 start tabs at top:
  1. **Import screenplay (recommended)** — drop file or paste right in the creation modal (accept `.fountain`, `.fdx`, `.txt`, `.pdf`, `.docx`, `.md`; for `.md` show explicit choice `"Import as screenplay scenes"` when `INT./EXT.` headings present via `parse_fountain` preview, else `"Import as Story notes (no scenes)"` so behavior is never surprising). Fields kept from current modal (Title, logline, genre, aspect ratio, fps, feature vs series, act structure / target act) plus optional `"Split into 3 acts evenly at scene intervals"` checkbox when script has no `ACT` markers.
     - Clicking **Create film & import script** calls existing project create + import preview/commit endpoints (reusing `preview_import_script` / `commit_import_script`, keeping Story menu import intact) and lands on **Director Home (or Story with a top checklist bar)** — not chained into a single-heading `openAddSceneModal` modal.
  2. **Start from blank script** — creates film and opens **Story** tab with starter script box ready to type and `+ Add scene` available (no forced Add Scene modal chain). Existing `"Create first scene"` quick button stays on Home and Story.
  3. **Quick scene sketch (current flow)** — keeps `openAddSceneModal` fast path for directors who want to type one `INT./EXT.` scene right away and go straight to Canvas.
- **Post-import Build Cast & Locations step (server endpoint `POST /projects/{id}/bootstrap-from-script`):**
  - Parses imported `script_lines` (`speaker` on character/dialogue cues, `scene` headings `INT./EXT. <location>`) and:
    - Finds or creates `characters` rows for speaking roles (excluding generic `VOICEOVER`, `NARRATOR`? Keep narrator as character optional checkbox — default include named speakers, skip uppercase non-person prefixes like `CUT TO`, `FADE IN`, `CONT'D` stripped cleanly). Dedupes case-insensitively against existing characters; never overwrites existing `appearance`/`canonical_block`. For new characters, seeds `appearance`/`canonical_block` from character descriptions found in script action lines near their first cue (simple heuristic extraction, clearly marked `"Draft from script — review"`, editable in Bible).
    - Finds or creates `locations` rows from scene headings (clean location name without `INT.`/`EXT.`/`- NIGHT` time suffix; sets `time_of_day` on scenes — verify `locations` columns in `schema.blood` before writing; only set columns that exist).
    - Optionally extracts obvious prop candidates into a **review list** (not auto-inserted blindly) with checkboxes `[ ] Brass compass (mentioned in 4 scenes)` → user clicks Create selected.
    - Populates `shot_cast` once shots are planned, and updates starter `Scene References` sections or provides one-click `"Fix scene reference cards to actual cast"` (`sync_scene_reference_cards` for existing scenes: replace wrong alphabetical `character_card`s in unlocked/`Scene References` section with scene cast cards, preserving user-placed cards outside that section; keep section locked rule respected by unlocking batch update or rebuilding section children in one SQL tx). Also update `starter_canvas_queries_for` (`store_canvas_base.blood:29-66`) for **newly created** scenes to use actual scene dialogue speakers' characters (computed from script lines passed in) and matching location `ref_id` (or omit empty `location_card` when no match rather than `ref_id: ''`).
  - Ends with a clear banner: `"Found 9 characters, 14 locations, 38 scenes. Next: [1. Review cast & generate sheets] [2. Plan shots]"`.
- **Make references discovery:** surface existing `Make references` modal (`sb_entities.js:371`, already stages character turnarounds, location clean plates + 4 compass angles, prop sheets and auto-writes canon paths on success via `finalize_gen_success`) as a button in **Cast & World** (`Generate all references…` next to `Generate missing sheets`) and in Director Dashboard stage 2. Fix `sb_entities.js` default model so sheets default to a multi-ref edit model when face exists (and T2I only when no face exists yet — first face close-up from text is fine on T2I, then subsequent sheets use that face!). Order matters: **generate Face close-up first → lock it → generate turnaround/3-panel/body sheets from that face** — this single ordering rule dramatically improves character sheet consistency.

### 8.3 Director Dashboard & Next Step bar (Home)

On `Home` (Studio Home) for the open film, a compact **Production spine card** with 6 steps and live counts from existing endpoints (`projects/{id}` bundle, `scenes/index` rid 470, `storyboard/page` or shot counts):
1. **Script** — `38 scenes · 412 lines` → button `Open script` / `Import screenplay`.
2. **Cast & Look** — `5/9 characters have locked faces · 4/12 locations have clean plates` → buttons `Review cast` and `Generate missing references` (one unified review modal).
3. **Shots** — `24/38 scenes planned (186 shots)` → buttons `Plan shots` (scene or all).
4. **Storyboard / Frames** — `132/186 shots have frames (3 locked)` → button `Make frames for missing shots` (unified review).
5. **Motion & Sound** — `80/186 shots have video` → button `Animate shots with frames` (uses locked/selected frames, multi-ref video validation already present).
6. **Cut & Export** — `Scene 1 cut: 14 clips · Film cut: out of sync` → buttons `Open in Editor` / `Export MP4`.

Same component renders as a slim collapsible strip at the top of Storyboard and Canvas (dismissible per session, expandable anytime). Nothing on existing Home (hero, stats, film cards, create cards) is removed — checklist sits above or alongside them.

---

## 9. Pillar 6 — AI Director: real co-pilot instead of keyword trap

Keep offline local intents (they work without keys and at $0) and keep all chat features (personas, skills, memory `remember:`, Revert via `store_undo.blood`, inline approvals upgraded via unified component, file/image attachments, MCP endpoint untouched). Make AI genuinely help a director move fast:

1. **Routing order fix (`agent_director.blood:181` `run_director_intent`):**
   - If `llm_key` configured and `llm_mode != 'local_only'` → send user message to LLM tool loop (`run_llm_agent_loop`) **first**, exposing local deterministic actions (`plan_shots`, `lighting_turn`, `lens_turn`, `tighten_dialogue`, `stage_images`, `stage_videos`, continuity check, non-destructive timeline sync) **as tools the LLM can call in combination**. Only run keyword intercepts when LLM is unavailable (`local_only` or no key) OR user explicitly invokes a slash command (`/plan`, `/lens 85`, `/lighting moodier`, `/tidy`, `/continuity`, `/edit`, `/cut`) or clicks a quick-action chip. This stops `"Plan shots for scene 2 and make them moodier"` from being swallowed halfway by a keyword branch.
2. **Expand LLM tools** (`llm_tools_catalog_json` and `exec_agent_tool` in `agent_ext_tools.blood` — all writes wrapped in `save_undo_group` so Revert works):
   - Canon & world: `create_character`, `update_character_canon` (appearance/canonical block), `set_character_lock` (lock/unlock face/body ref paths), `create_location`, `create_prop`, `set_wardrobe` (Act or scene override), `bootstrap_from_script`.
   - Shots & takes: `create_scene` (uses existing `create_scene_full`), `update_shot_spec` (size/angle/focal_mm/move_kind/duration_ms/lighting/subject/action/description/prompt_override via `patch_shot_full` fields, with `base_rev`), `set_shot_cast`, `select_take_for_shot` (non-destructive Use-take via `select_take_for_shot` with lock — never deletes takes), `get_shot_takes`.
   - Consistency & cut: `run_continuity_check` (returns concise list of issues via `run_continuity_filtered_full`), `preview_shot_refs` (uses `resolve_refs_for_gen` dry-run on proposed item so agent sees ref cap problems before staging!), `sync_scene_cut` / `sync_project_cut` (calls new **non-destructive** timeline sync only — **never** expose destructive `auto_edit_timeline_full` wipe without explicit user confirmation token), `export_video` (returns confirmation summary first; starts export only on `confirm: true` after user asked for export).
   - Fix broken model id `"nano-banana-2-edit"` in local sheet chat intent (`agent_ext_tools.blood:714`) → choose from `modelsForKind` / `models_catalog()` by capability and availability (`max_identity_refs >= needed`, `available == true`), never hardcoded slugs that fail validation.
   - Include vision input (`view_image` or image content parts for OpenAI/OpenRouter vision-capable models on `resolved-refs`/take thumbnails) only as an additive capability flag — skip if base URL model doesn't advertise vision; text ref labels work without it.
3. **OpenRouter transport fixes** (from `gap-openrouter-agent.md`, all verified):
   - Preserve `reasoning` (and provider-specific reasoning fields returned by API) on assistant messages carrying `tool_calls` (`assistant_tool_msg_json` `:448`).
   - Send configurable `max_tokens` and `reasoning: {effort: ...}` (`settings_kv` LLM settings with sensible defaults) in `call_llm_tools_once` (`:433`).
   - Handle `finish_reason == 'length'` honestly: return a message saying `"Model hit max_tokens limit before finishing tool calls — increase max_tokens or continue"` and do not claim `"Done — review the applied steps below."` (`:527`).
   - Make tool-loop retries idempotent (each tool execution logs tool_call_id and skips re-applying an already-applied tool_call_id in same turn), allow configurable max steps (default 12 instead of 6), keep history pruning role-aware (never orphan `tool` messages from their parent `assistant` `tool_calls` message when trimming last 10 messages — orphaned tool messages cause 400 errors on OpenAI/OpenRouter!). This orphan-tool message risk is critical: trim by whole turn groups (assistant tool_call batch + its tool results together).
4. **Don't block the tick worker on LLM calls:**
   - `advance_agent_messages` (`worker_tick.blood` called every 1500ms) currently runs one agent turn synchronously inside the tick (`run_director_intent` with up to 75s HTTP timeout), delaying generation job polling, pod heartbeats and exports while the LLM thinks.
   - Run agent turns in a detached worker process (same proven pattern as `openai_worker.py` / `gnm_worker.py`: spawn detached Python or a Blood subprocess / `nohup` job reading message id, writing result file, tick reaps completion quickly without blocking) — **or** run LLM HTTP call asynchronously off the tick thread. Evaluate Blood subprocess/self-worker feasibility: a small detached Python bridge for LLM HTTP only won't share Blood SQL tx easily, so simplest reliable Blood-native option is spawn a detached **Blood server CLI/worker mode** (`./flicklong-server --agent-worker <msg_id>` using same DB path — SQLite WAL supports multiple processes with busy_timeout; verify store DB open supports busy timeout) that processes just that `chat_message` row and exits, with tick worker marking stale `working` messages after timeout. If cross-process DB write contention proves risky in testing, alternative is keeping agent turns in-process on a dedicated worker thread with its own DB connection. Choose in implementation spike; acceptance test must prove generation ticks continue within ≤2s while an LLM stub delays 10s.
5. **Quick prompt chips in empty/active chat** for directors (click to run immediately, no typing syntax needed):
   - `Build cast from script` · `Make missing character sheets` · `Lock faces` · `Plan shots for this scene` · `Make frames for Scene N` · `Animate locked frames` · `Check character consistency` · `Sync scene cut` · `Preview film locally ($0)` (one-click local animatic: local storyboard frames → local motion clips → non-destructive scene sync cut, all $0 and auto-approved as local, with honest note `"Local concept look — doesn't use face refs; good for timing & blocking preview"`).
   - Chat replies' link chips pass `sceneId` / `shotId` / `timeline_key` through `scene_links.js` (fixes `handleMetaLink` dropping scene scope).

---

## 10. Storage & API change summary (safe, migration-light)

### 10.1 Migration v14 (`schema.blood` — side tables only, no column changes on existing row structs)
Never touch column lists of `characters`, `shots`, `takes`, `canvas_nodes`, `canvases`, `timeline_clips` (`@derive(sql.Row)` exact-match rule in Blood). New side tables follow existing `node_extras` / `take_extras` convention:

```sql
CREATE TABLE character_canon(
  character_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  body_ref_path TEXT NOT NULL DEFAULT '',
  body_ref_kind TEXT NOT NULL DEFAULT '',
  locked INTEGER NOT NULL DEFAULT 1,
  updated_ns INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX char_canon_proj_idx ON character_canon(project_id);

CREATE TABLE scene_wardrobe(
  scene_id TEXT NOT NULL,
  character_id TEXT NOT NULL,
  costume_id TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(scene_id, character_id)
);

CREATE TABLE timeline_clip_meta(
  clip_id TEXT PRIMARY KEY,
  take_id TEXT NOT NULL DEFAULT '',
  auto_managed INTEGER NOT NULL DEFAULT 0,
  manually_edited INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX tcm_shot_lookup_idx ON timeline_clip_meta(take_id);
```

Per-shot manual `shot_cast` pin flag and project preferences stored in `settings_kv` (`k`/`v`, already generic KV):
- `director_prefs_<projectId>` JSON: `{character_lock: true, auto_select_new_takes: false, keep_chat_open: true, view_mode: 'simple'|'full', approve_free_local: true, auto_refine_before_generate: false}`.
- `approval_policy_prefs_<projectId>` JSON: `{max_auto_batch: 4, max_auto_cost_cents: 200, ask_for_videos: true, overcap_to_approval: true}` (defaults preserve current numeric thresholds unless user edits, except new-project default mode `'auto'` and free-local rule).
- `shot_cast_manual_<shotId>` = `'1'`.

### 10.2 Existing structs/bodies extended only where safe (default values)
- `PlaceholderBody`, `PanelRunBody` (`image_ext_api.blood`): add `shot_id: str = ""`.
- `SelectTakeBody` (`api_helpers.blood:82-85`): add `lock: bool = true`, `reassign: bool = false`.
- `NoteGenBody` (`ext_gen_api.blood:194`): add `shot_id: str = ""` and `refs: Vec<StageRefIn> = Vec.new()` (or `ref_paths` matching existing types — match local field types carefully).
- `PatchCostumeBody` (or extend existing costume patch route): add `sheet_path` support.
- `StageItemIn`: `shot_id` and `refs` and `label` already exist — no change needed! `sheet_preset` / `sheet_set_primary` already added.
- New small endpoints (assign unused route IDs in a free band — check `api.blood`/`api_ext.blood` bands; existing bands go up to `569` for `gnm_api` and `560–569` is GNM, so e.g. `570–579` in `api_ext.blood` if unclaimed — verify free band at implementation time):
  - `POST /api/v1/projects/{id}/bootstrap-from-script` — extract/create characters & locations from script cues, return summary + review list.
  - `POST /api/v1/characters/{id}/canon` — set `body_ref_path` / `face_path` / `locked` atomically (or reuse existing `/refs/select` + small canon route).
  - `POST /api/v1/projects/{id}/timeline/sync` — non-destructive `sync` cut for scope `{scope, scope_id, include_manually_trimmed_media}` returning counts; also called internally by single-shot sync.
  - `GET /api/v1/generations/preflight-refs` (or `POST`) — dry-run cast + refs plan + model cap preflight without staging (reuses `collect_shot_ref_plan` and returns ordered refs with names/roles + warnings + suggested models), powering "Refs going in" strip everywhere before staging.
  - `POST /api/v1/costumes/{id}` / extend `PATCH /api/v1/costumes/{id}` — update `sheet_path` (also prompt/name).
  - `GET /api/v1/projects/{id}/node-locate` — given `node_id` or `take_id` returns `{node_id, canvas_id, scene_id}` in one indexed SQL query for fast cross-canvas focus (replaces N-canvas HTTP scan in `findSceneForNode`).
- Existing routes kept working with original contracts (backward compatibility for MCP, native tests, and external scripts): `/images/add-to-shot` (rid 452), `/videos/add-to-shot` (rid 421), `/timeline/auto-edit` (rid 204 — keep endpoint working; UI calls new sync endpoint by default, and `auto-edit` gets optional `mode` field defaulting to `'rebuild'` at HTTP layer so old API callers/tests still get old behavior unless UI explicitly passes `'sync'` — while agent chat `"auto edit"` calls new sync so chat never wipes user cuts unexpectedly), `stageItemsModal`, `renderApprovalDecisionUI`, `openApprovalsModal` exports kept as wrappers.

---

## 11. Feature preservation map (nothing dropped)

| Existing capability | Where it lives in the simplified flow |
|---|---|
| Story / blocks / Script–Storyboard switch / Focus mode / Floating Story / Export PDF, MD, Fountain, FDX / Story skills refine | **Story** tab (and Floating Story toggle in Story top bar + `Ctrl+K`); all block types and dialogs unchanged |
| Fountain / FDX / PDF / DOCX / TXT / Markdown import with Preview + Act target | Story doc menu + Script box Upload (unchanged) **and** New Film wizard Import tab |
| Act Board & episodes / series meta / CSV / Scene Manager / bulk scene manage | Home / Act Board via `All views` or top secondary item; Scene Manager still on Storyboard & Canvas toolbars |
| World & Cast Bibles: character gallery Set face/sheet, wardrobe matrix, locations & compass angles, props & prop states, Visual Style Bible, Mood, Reference Library | **Cast & World** tab — every existing sub-tab kept with original labels/ids; Reference Library remains a sub-link and rail destination |
| Design & Mood boards (Character / Props / Environment / Mood, node-mode & classic mood modes, Sketch Studio, Import Storyboarder `.storyboarder`, Entity card, Import SB) | **Design** tab (`Design & Mood` internal `S.tab = 'design'` unchanged) — all board engines, card context menus, `Push to Canon Bible…`, Sketch Studio kept |
| GNM batch expressions (`gnm_studio.js`), GNM Live Head & Body Labs (rigs, turnarounds, GLB/OBJ export, edgeflow, shading) | Same entry buttons on Character Bible, Design board and card context menus; captures additionally flow into canonical refs safely |
| 3D Stage (`stage3d_overlay.js`, Scene3D / Topview editor, Draco GLB props, GNM models in Stage, Capture Still, Record Camera Take) | Same entry points (`+ → 3D Stage Scene`, context menu `Convert to 3D scene`, `stage_scene` cards); `z-index: 1200` and keyboard isolation kept; stills also offer `"Use as shot frame"` when linked to a shot |
| 3-Panel Character Sheet workflow (`three_panel_ghost`, Body/Face/Costume/Props, strict ordering & validation) | Same preset & backend untouched; simplified UI planned earlier folds into shared visual folder picker + auto-crops right column face into gallery; auto-files into film's `character_sheets/` and Asset Manager `Character Sheets` |
| All image models (RunPod Public slugs, `minimax-h3-image` serverless H3 with terms gate, OpenAI GPT Image 2.6 Flare/Sunburst with quality/size, pod `h3-pod-still`/`h3-pod-image`, custom `podwf_` ComfyUI workflows, `studio_concept` local) | All in model dropdowns & cost labels; default selected model adapts to ref requirements; unavailable/unsupported models still shown or clearly explained rather than silently ignored |
| All video models & pipelines (`h3-pod-video`, `h3-pod-video-fast`, `h3-pod-ref-video` Omni 9-img/3-vid/3-aud, `ltx-pod-video` 2-pass & audio toggle, `wan22-i2v` serverless, `podwf_` video workflows, `studio_animatic` local MP4) | All preserved in Video panel & review modal; Frame-first is the default recommendation for shot videos, Omni tab & typed slots & `@` mentions & A/B/C variants all stay |
| Rich Image panel controls (styles 42 curated covers, ref chips & roles, negative prompt, OpenAI quality/background, pod LoRA stack, camera panel, inpaint, adjust color local, upscale, change style, change angle, remove bg, compare) | `#cv-imgpanel` and `cv_image_studio.js` / `cv_imgactions.js` remain intact as editors; shot bar & unified preflight wrap around them instead of replacing them |
| Video node `Video ›` tools (Trim filmstrip modal, Extend crossfade, Upscale, Sound effects / SFX & mix, Strip sound, GIF, Compare A/B/C, Emotion clay puppet WebM import, Add to Shot, Add to Timeline) | All stay in `Video ›` and `cv_video_panel.js` / `video_actions.js` / `video_trim.js` / `emotion_card.js` menus; Add to Shot & Add to Timeline just get reliable linkage/targets |
| RunPod Pod Studio (Pod & Volume lifecycle, manual pod select, GPU offers, S3/gate file browser & resumable uploads, Civitai LoRAs search/import/stack, terms gates, ₹ currency & FX refresh) | Unchanged in Settings → Pod Studio, LoRA pickers in panels, `lora_picker.js`; default provider dropdown expanded to include pod/OpenAI |
| MCP HTTP endpoint (`/mcp`) & external tools, link sharing (`?share=` token), `Push to Canon`, cross-scene reuse `Send / Copy to another scene…`, Recover media (`#cv-recover-media-btn`), local Undo (`Ctrl+Z`) & `op_groups` selective Revert | Completely unchanged and still functional; new batch operations also write undo groups where they mutate story/canvas rows |
| Continuity V2 report & fixes, Audio Studio (scratch voices, line teleprompter/record/upload, EQ presets), ElevenLabs TTS, timeline 5 tracks & audio detach/restore, MP4/CSV/EDL export | All kept; Continuity gains costume/face checks; TTS also surfaced via Editor Add audio (already there) with clearer link in Audio Studio; export adds labeled slates + preflight + optional SRT |

---

## 12. Phased implementation order (with size & dependencies)

Sizes: **S** = small (< ~150 lines diff, isolated), **M** = medium (~150–500 lines across few files), **L** = multi-file feature. Never run `blood build`/`test` in parallel with `.blood` edits; use `BLOOD_JOBS=1 BLOOD_THREADS=2`. Never kill/restart the user's live 8080 server during implementation/testing — test on isolated ports/DBs/temp data dirs.

### Phase 0 — Stop the silent damage & easy navigation bugs (1–2 days equivalent, mostly S items)
High relief, low risk, no schema migration:
1. Propagate `shot_id` through `PlaceholderBody` / `PanelRunBody` / `create_placeholder_full` / `run_panel_full` / `run_video_panel_full` / `stage_edit_full` + server-side inference from anchor (`shot_card` or take `t.shot_id`) + client pass-through in `cv_imgpanel.js` & `cv_video_panel.js`.
2. Fix selection consistency: `finalize_gen_success` only auto-selects when slot is empty (or `auto_select_new_takes` pref ON) and respects `lock_*`; `save_direct_take` never sets `in_use=1` out of sync; `detach_take_from_shot` clears corresponding `lock_*`.
3. Fix `plan-shots` `make_frames` to stage only newly planned shots; Storyboard top button labels distinguish scene vs all-scenes planning; fix `panel_generate` two-step refine button labels (`1. Refine prompt` → `2. Generate Image`) and make `ensureRefCapableModelForRefs` failure block run with clear message (never run with silently dropped refs).
4. Fix navigation traps: scopebar prev/next/scene dropdown stays in current tab; unify Act/status filters across Storyboard/Canvas/scopebar; consistent scene display numbering helper; stop `switchTab` forcing `chatCollapsed = true` when chat open; chat `handleMetaLink` passes scene/shot/scope via `scene_links.js`; implement `openSceneInCanvas` `shotId` focus via `flick:locate-node` + `showTakeOnCanvas`/shot_card lookup.
5. Export & Editor safety quick fixes: `openExportModal` adds explicit scope picker & visible scope name, polls by returned export `id` (add `export_id` to response if needed), unshot gaps render labeled slate images instead of procedural paintings (`export_worker.blood`); fix `autoEditScene` stale scope bug by passing explicit `scope: 'scene', scope_id: sid`; Canvas `Add to Timeline` passes explicit `timeline_key` + toast says which timeline; chat `"auto edit"` intent calls non-destructive scene sync or asks confirmation (can point to updated Auto edit with explicit confirm until Phase 3 sync lands).
6. Character `appearance` patch syncs `canonical_block` when unchanged from old `appearance`; fix local agent `"nano-banana-2-edit"` invalid slug.

**Verify Phase 0:** native tests for `run-panel` shot_id propagation, selection non-stealing, detach lock reset, `make_frames` new-only; timeline/export tests; `blood test`/`check`/`lint`/`build` green.

### Phase 1 — Character Lock & consistent refs (M–L, core quality pillar)
1. Migration v14 side tables (`character_canon`, `scene_wardrobe`, `timeline_clip_meta` — creating `timeline_clip_meta` early is fine and harmless).
2. `canon_refs.blood`: `resolve_character_canon`, canonical face rule used by both `node_image_ref_for_gen` and `cv_util.js` card thumbnail; fix `face_closeup` unconditional `face_path` overwrite and `face_closeup` ref input path; route GNM capture refs through `add_character_ref_full`; 3-panel auto-crop right face column into `characters/<char>/` (depends on simple folder helper — can write to `data/media/projects/<id>/characters/<char>/` helper now as part of Phase 1 storage slice) and set `face_path` only if empty.
3. `shot_cast` population (planning from scene cast only, manual shot creation, dialogue edits, backfill helper) + boundary-safe `resolve_shot_cast_ids`.
4. `collect_shot_ref_plan` (base → locked faces round-robin → location plate → costume → user/wired extras → style → optional extras), used by `resolve_refs_for_gen`, `run_panel_full`, `stage_edit_full` (sort/dedupe before slicing), OpenAI, H3, pod.
5. Preflight & model auto-switch on `max_identity_refs` (`0` T2I or cap < required locked faces): auto-switch to available capable model with `model_switch_notice`; if none fits return `400 identity_refs_unfit` with `suggested_models`; stage-time validation in `stage_items_full` and `run-panel`.
6. Name-bound legends in `public_prompt_with_ref_roles` / OpenAI / H3 / Omni video (with character names + face-swap prevention sentence); fix H3 ordering `<Picture N>` token remap/preservation + costume rule in `h3_prompt_with_legend`; `run_video_panel_full` wired refs merge + semantic roles.
7. Canon guard at submit (`apply_canon_guard`) for shot-linked items (append missing `canonical_block` + costume text even when `it.prompt` non-empty unless explicitly unlocked), `video_item_prompt` enriched subject/costume, refine canon context + post-refine guard + real `model_max_refs_for`, `preview_prompt_for_shot` = real compiled prompt, `openStagePromptModal` compiled prefill.
8. Costume images: `costumes.sheet_path` setter + UI upload/generate/Push-to-costume, `scene_wardrobe` override + lookup + Wardrobe UI scene override editor, costume refs & text into still/video/refine prompts; prop descriptions/`prop_states` prompt usage where matched.
9. Video Frame-first default: stage-time start-frame check with `[Generate frame first]` chained option or explicit T2V opt-in; freeze `start_ref_path`/`source_take_id` into queued video params at stage time.
10. Continuity new checks (`missing_face_lock`, `costume_change`, `unselected_media`, `identity_cap_risk`) + honest subtitles; "Refs going in" strip using preflight dry-run endpoint + rid 453 for staged.

### Phase 2 — Canvas ↔ Shots unified experience (M–L)
1. Unified shot-family placement on scene canvases (`Shots` section + `shot_card` left, candidates adjacent right, `lineage` wires from `shot_card` to candidate cards — confirm `lineage` ignored by `edge_role_to_ref_role`), consistent between `stage_place_node` and `run-panel` extra candidates.
2. Canonical `select-take` attach flow for take-backed cards (`lock` & `reassign` body options, `'frame'` kind mapping, update `CV.takes` & badges & wires), replace UI calls to duplicate-row `add-to-shot` when take exists; paged searchable shot picker modal (no 30-shot/500-shot cutoffs); keep old endpoints working.
3. Take card `Shot X.Y` badge + `★` selected star + context menu items (`Open in Shot`, `Open in Storyboard`, `Show Shot Card`, `Detach from Shot`, `Use in Shot`) + filter inclusion via `shotForNode`.
4. Shot card redesign footer buttons (`Frame`, `Video`, `Takes`, `Details`), candidate count, lock state; Inspector Shot Direction tabs (`Shot`, `Refs & Canon`, `Takes`) patching real `shots` fields via `PATCH /shots/{id}`.
5. Canvas shot card integrity: dedupe `shot_card` per shot per canvas (focus existing), `+ → Shot card…` / context menu & `"Restore missing shot cards"` helper, `relayout_scene_shot_cards` after reorder and inside `Shots` section, `canvas_payload.shots` includes cross-canvas `ref_id` shots.
6. Tidy keeps children inside parent section rectangles + `by_shot` tidy mode; multi-scene canvas origin offsets (or Scene Overview cards default) so scenes don't overlap; Canvas quiet-poll skips refetching all takes/gens when no active jobs.

### Phase 3 — One Review/Approval UI, Policy settings & Live Cut (M–L)
1. Shared `js/shot_generate.js` `openGenerationReview` overlay unifying `stageItemsModal` prestage, `renderApprovalDecisionUI`, `openApprovalsModal` (batch tabs + Refine + video Settings + model cost preserved) and Large Shot private generate modal callers (wrappers kept for compatibility). Same-overlay prestage→approval transition (no double review). Stack-safe at z=950 so Large Shot & canvas survive underneath.
2. Settings → Generation & Budget editor (Manual/Auto/Autopilot descriptions, editable batch/cost/daily-cap thresholds, `Approve $0 local jobs automatically`, default model/provider incl. pod & OpenAI); `gen_policy.blood` reads prefs; new project default `auto` with local free bypass. Rich panels show unified approval entry when `approval_id` returned.
3. Non-destructive `sync` timeline mode + `timeline_clip_meta` tracking (`manually_edited` marked on clip update/split/drag) + `sync_timeline_shot_clips(shot_id)` hooked into selection changes & auto-fill; `POST /projects/{id}/timeline/sync` route; Editor `Sync cut` button + out-of-sync badge + explicit scope setter fixing `openEditorForScope` races; `Auto edit (rebuild)` kept as confirmed secondary action (wrapped in undoable snapshot). HTTP `/timeline/auto-edit` keeps old default for external API unless `mode: 'sync'` passed.
4. Editor preview & export missing-take slates (Phase 0 worker slate + preview slate), export preflight summary (continuity counts, gaps, out-of-sync indicator with `Sync now` button); additive `_subtitles.srt` and basic `.otio` sidecars if time permits.

### Phase 4 — Per-project folders, Asset Manager & Script→Cast bootstrap (M–L)
Execute `saperate-folder.md` phases (folder helper, write-path routing, system category folders in `asset_folders` + `assets_drawer.js` folder column, shared folder thumbnail picker) **plus**:
1. New Film modal 3 start tabs (Import screenplay directly / Blank Story / Quick first scene); `.md` explicit mode choice; optional act-interval split on import; post-import banner with next steps.
2. `POST /projects/{id}/bootstrap-from-script` creating draft characters (deduped, script-derived appearance marked draft) & locations from cues/headings + prop review list + `shot_cast` population; `sync_scene_reference_cards` for actual scene cast on starter canvases; updated `starter_canvas_queries_for` for new scenes using scene speakers and non-empty location `ref_id`.
3. Surface `Make references` in Cast & World and Home checklist; `Face first → lock face → sheet/body` default ordering (with face ref attached when generating sheet from face). Director Dashboard production spine card + collapsible Next Step strip on Storyboard/Canvas.

### Phase 5 — AI Director co-pilot & OpenRouter reliability (M–L, independent of Phases 1–3 UI once endpoints exist)
1. LLM-first tool-loop routing when key present & mode != `local_only` (keyword/slash local intents as fallback & explicit chips).
2. New tools (canon/character creation, shot spec update, shot cast, `select_take_for_shot`, wardrobe, continuity check, dry-run ref preflight, non-destructive timeline sync, confirmed export) with undo groups and `shot_id` scoped chat links; quick prompt chips & `/slash` commands; offline one-click `$0 local animatic` pipeline.
3. OpenRouter fixes (`reasoning` passthrough on tool-call assistant msgs, `max_tokens`/reasoning effort config, honest `finish_reason='length'`, turn-group-aware history trimming so tool messages never orphaned, tool_call_id idempotency, configurable loop cap).
4. Move LLM agent execution off SQL tick worker (detached worker process/CLI mode or dedicated thread+own DB connection after concurrency spike — acceptance test: jobs & heartbeats keep advancing during a 10s slow LLM response).

---

## 13. Director walkthroughs after the plan is built

### Walkthrough A — Script to rough cut in cloud quality (target: minutes of clicking, not hours of plumbing)
1. **Home → New Film → Import screenplay** → drop `.pdf`/`.fountain` → preview shows `38 scenes, 9 characters detected` → click **Create film & import**. Flick creates film in `auto` approval mode (videos and expensive runs still ask) and its own disk folder `data/media/projects/<film>/`.
2. Banner: `"38 scenes imported · 9 characters, 14 locations found"` → click **Review cast & build references**.
   - Review screen lists 9 characters (draft descriptions from script, editable). Choose visual style preset, click **Generate faces** (multi-ref or T2I T2I text-to-face for initial faces — T2I fine here because creating new faces from text needs no face ref).
   - Faces finish → `face_path` auto-fills each character (empty before) → click **Lock faces** (Character Lock ON). Click **Generate body/turnaround sheets from locked faces** — each sheet run auto-attaches that character's locked face with `Image 1 = face of <Name>` legend.
3. Click **Plan shots for whole film** → coverage density Standard → confirm (only new shots get frames option on by default). Click **Make frames for missing shots** → unified review shows each shot's cast faces (`3 refs: NEHA face, ARJUN face, location plate`) and model (auto Nano Banana 2, cost ₹ total shown) → **Generate**.
4. Results appear on Canvas grouped beside each shot's `shot_card` and in Storyboard. First finished frame fills empty shot slot; later variations do **not** overwrite it. Director browses Storyboard or Canvas, clicks **Use** on the preferred variation → slot locks, Star moves, `in_use` agrees, and `shot_id` never got lost even if director opened `#cv-imgpanel` or `#cv-vidpanel` from the shot card.
5. Click **Animate shots with frames** → review pre-selects I2V model using each shot's chosen frame as start frame (identity carried visually). Videos finish → auto-select into empty `video_take_id` slots (already-chosen videos never stolen).
6. Click **Open in Editor / Sync cut** → timeline has main clips in shot order + dialogue audio, plus any title/music tracks user added stay untouched. Selecting a better take later updates the clip automatically. Click **Export MP4** → modal clearly shows `Film (38 scenes)` or `Scene X` scope, pre-flight reports `0 missing shots, 1 costume warning` → export renders with CSV, EDL and labeled slates for any deliberate gaps.

### Walkthrough B — Visual director who lives on Canvas
- Right-click character card on Canvas → **Create 3-Panel Sheet** → Body & Face slots pre-filled from Character Refs (or drop body screenshot + headshot, add costume + 2 props with names) → Generate → lands in film's `character_sheets/` folder and Character Gallery, and face crop fills `face_path` only if none was locked yet.
- Drop/place `shot_card`s (from plan or `+ → Shot card…`), drag character cards & location plate wires into them — wires now reliably feed shot gens even when `it.prompt` or refine text is non-empty because canon/costume guard runs at submit.
- Generate freely with `#cv-imgpanel` and Sketch Studio on canvas → any card created from a shot knows its `shot_id`; any loose card can be linked later via right-click **Use in a shot… / Link to shot…** without duplicating take rows.

### Walkthrough C — $0 offline timing animatic
- No API keys: New Film → paste Fountain text → Plan coverage (heuristic, labeled honestly) → **Make frames (Local concept sketch, $0, auto-approved, ignores face refs — labeled honestly)** → **Make motion preview ($0)** → **Sync cut** → **Export MP4 + EDL**. Takes minutes at zero cost and tests scene pacing, dialogue timing and story structure before spending a rupee on cloud renders.

---

## 14. Acceptance tests & verification plan

### Backend (native Blood tests, `sql.sqlite.Memory`/`Open`, `http.Client.Stub` for offline jobs)
1. **Shot linkage:**
   - Placeholder + `run-panel` from `shot_card` anchor → all candidate takes and `generations.shot_id == shot.id`; bound candidate 0 take has `shot_id == shot.id`.
   - Edit (`stage_edit_full`) from shot take → `shot_id` inherited; loose exploration with explicit `shot_id: ''` unlink stays loose.
   - `select-take` on loose take (`lock: false` or default `true`) sets `t.shot_id`, `*_take_id` and `in_use` without creating a new `takes` row (row count unchanged) and preserving original prompt/model.
2. **Selection & locks:**
   - 3 candidates finishing out of order into an already-filled slot → first selected take stays `shots.frame_take_id`; all 3 have `shot_id`; `in_use=1` count is exactly 1 and equals `frame_take_id`. With `auto_select_new_takes` ON and unlocked → newest updates `*_take_id` and `in_use` together. Locked slot never overwritten. Detach clears lock flags.
3. **Character Lock & refs plan:**
   - Shot with 2 locked characters (`face_path` set): `collect_shot_ref_plan` puts Face A and Face B before costume/style; style ref never displaces face 2 on 3-ref model.
   - T2I model (`max_identity_refs = 0`) + locked faces → auto-switches to available multi-ref model when stubbed available, with `model_switch_notice`; when all multi-ref models unavailable → `400 identity_refs_unfit` with no `takes`/`generations` rows committed.
   - `count` truncation never cuts character 2's face before character 1's costume/style when a higher-cap model is chosen; H3 `<Picture N>` legend matches final uploaded image order and includes character names; `face_path` pointing to composite sheet is never used as face ref when a `face_closeup` exists; 3-panel success sets `sheet_path` and adds cropped face ref without overwriting existing locked `face_path`.
   - Prompt override containing only `"dramatic rim light"` on shot with locked character still gets `Character & costume canon:` appended at submit; AI refine stub returning prompt missing costume gets canon re-appended; `video_item_prompt` includes `canonical_block` and costume text.
   - Stubbed RunPod Public `/run` and OpenAI `/images/edits` tests (like existing `http.ClientStubCtrl.on` tests in `image_studio_tests.blood`) assert exact number and order of uploaded base64 images and prompt legend strings.
4. **Timeline & export:**
   - Timeline with manual `title`, `music`, `sfx` clips and a manually trimmed `main` clip → `sync` updates unedited auto clips to new `frame_take_id`/`video_take_id` asset paths, preserves manual trim duration and all other tracks 100% unchanged; legacy `rebuild` still available and undoable when snapshot applied.
   - Export worker on missing `asset_path` produces slate image file (check dimensions/non-empty and text draw path invoked with slate label, not location plate renderer); export progress keyed by `export_id`.
5. **Storage & bootstrap:** per `saperate-folder.md` tests (two same-title projects get distinct folders, no traversal, old rows untouched) + bootstrap creates characters/locations idempotently on repeat runs without duplicating rows or overwriting edited descriptions.
6. **Existing test suite:** full `blood test` must pass — update only tests whose asserted old behavior was intentionally changed (e.g. auto-select overwrite default, prompt refine, approval defaults) and document each intentional test expectation update; never delete tests to make suite green. Keep old API routes tested via compatibility tests so MCP/external contracts don't regress.

### Browser E2E (isolated server + `playwright-core` `chrome-headless-shell` with `--no-sandbox`)
Run on separate `FLICK_PORT` (≠8080) and `/tmp` DB with temp `data` dir so real `data/flicklong.db` and `data/media` are never touched:
1. **Script → Cast → Storyboard → Canvas → Editor** flow in `manual` mode (assert unified review overlay shows once, `Approve` works from it and from bell `openApprovalsModal` with identical Refine & video Settings controls) and in `auto` mode with free local auto-run.
2. Canvas `shot_card` → open `#cv-imgpanel` → run (stubbed or local stage intercepted to verify request payload `shot_id`) → generated card carries `Shot X.Y` badge and shot's takes list grows; loose card right-click `Link to shot…` → no duplicate take rows via API spy and card badge updates immediately.
3. Character Lock E2E: lock two faces → select 1-ref T2I model in panel → UI auto-switches or shows cap warning and never sends `P.refs` to a `max_identity_refs=0` run without notice; `Refs going in` strip shows names of faces attached.
4. Editor: select different take on Canvas → without clicking Rebuild, open Editor → auto-managed clip `asset_path` already reflects new take while `title`/`music` tracks and manual trim stay intact; topbar Export opened from another tab shows explicit scope selector and selected scope name.
5. Per-project folders: two projects created in UI → disk folders distinct under temp `data/media/projects/`, Asset Manager standard folders separate items per project, 3-Panel picker defaults to current project's folders.
6. JS module link check with `~/.local/node/bin/node --experimental-vm-modules` (`vm.SourceTextModule.link` resolving relative imports and named exports on every touched JS module).

### Blood finish gates (run sequentially, never parallel with edits)
```bash
export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"
BLOOD_JOBS=1 BLOOD_THREADS=2 blood test
BLOOD_JOBS=1 BLOOD_THREADS=2 blood check .
blood lint .
BLOOD_JOBS=1 BLOOD_THREADS=2 blood build server.main -o bin/flicklong-server
```
After build, leave live 8080 process alone and tell the user to restart (`Ctrl+C` then `./bin/flicklong-server`) and hard-refresh (`Ctrl+Shift+R`).
