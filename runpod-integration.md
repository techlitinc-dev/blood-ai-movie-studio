# MiniMax H3 on RunPod Pods — Auto-Provision, Network Volume, Idle Auto-Delete Integration

Design for FLICKLONG to run **MiniMax H3** image and video generation on **its own auto-managed RunPod Pod**, modeled directly on how [IV Studio (`hollisorg/iv-studio`)](https://github.com/hollisorg/iv-studio) does it:

1. **First time, automatically:** a RunPod **network volume** is created and a GPU **pod** is created and attached to it — no manual server/pod wizard step needed.
2. **First boot:** ComfyUI (pinned `v0.44.1`), its Python venv, and one tiny custom node pack are installed **on the network volume**, and the MiniMax H3 model weights are downloaded **onto the network volume once** (resumable `.part` files + SHA-256 verification).
3. **Generate images and videos from this pod — and use your own ComfyUI workflows seamlessly:** built-in MiniMax H3 graphs and **user-imported ComfyUI workflows** run through the exact same model dropdowns, placeholder settings panel, refs, takes/storyboard, approvals, and chat agent. Blood submits graphs over HTTP to the pod’s token-authenticated gate, polls `/history/{id}` (no WebSockets), and saves finished images/MP4s locally into `data/media/` so they survive pod deletion.
4. **Delete pod automatically when not active:** when no jobs are running, no model download is active, and no real pod traffic has occurred for an idle timeout (default **5 minutes**), the **pod is terminated (`DELETE /v2/pods/{id}`)** — never merely stopped — while the **network volume and all downloaded models stay**. The next H3 job later auto-creates a fresh pod on the same volume, skipping install and model download and reaching ready in **~2–5 minutes**.

Reference source: `hollisorg/iv-studio` commit [`1b0daad7975a421348933f0baa2fe17961616cf0`](https://github.com/hollisorg/iv-studio/tree/1b0daad7975a421348933f0baa2fe17961616cf0) (cloned during analysis; permalinks below use that SHA). RunPod API contracts below are cross-checked against RunPod’s official [REST v2 OpenAPI specs](https://docs.runpod.io/api-reference-v2/pods/create-a-pod) — both IV Studio’s tests and official v2 docs agree.

---

## 1. Read these constraints before running or shipping

### 1.1 MiniMax H3 licence restrictions (product-level blockers, not fine print)

From IV Studio’s bundled `resources/licenses/MiniMax-H3-LICENSE.txt` and `src/service/terms.js` (link: `https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE`):

- **Excluded Territories for H3 video weights (`fl2va`, `ref2va`):** MiniMax H3 Community License §I.5 defines Excluded Territories as the **European Union, the United Kingdom, the Republic of Korea, and the United States of America**. §V.4 restricts use/outputs to the Applicable Territory. IV Studio notes that even its `h3` video-frame still graph uses the H3 video model and therefore carries this exclusion (`src/service/images.js:271`).
- **Commercial revenue ceiling:** §IV.1 requires prior written authorization (`api@minimax.io`) for commercial products/services exceeding **$20M USD yearly revenue**.
- **UI attribution:** §IV.2 requires prominently displaying **`MiniMax H3`** on the UI of a commercial product. FLICKLONG’s model labels and canvas panel already can display `MiniMax H3 …` — keep that exact text visible in the model dropdown/labels, never hide it behind generic "Pod Model".
- **Hosted-service terms binding & safeguards:** §V.2 / §V.5 require binding users to terms at least as protective and technical safeguards before offering hosted access. Implement IV Studio’s equivalent **one-time in-app H3 terms gate** (`terms.js` version `2026-11-10`): before the first pod setup/download or H3 job, FLICKLONG must show the licence notice + link, explicit acknowledgement of territory eligibility and restrictions, and store acceptance version in `settings_kv` (e.g. `h3_terms_version = "2026-11-10"`). Block pod creation & model downloads until accepted (`400 h3_terms_required`).
- **MiniMax H3 Image is a separate model:** `MiniMax H3 Image` (`MiniMaxH3ImageConditioning`, `MiniMax-H3-Image` repo) is governed by **`MiniMax-H3-Image Community License`** (`src/service/terms.js:38-46` explicitly separates it from H3 video terms). Review its licence file (`resources/licenses/`) separately and show its own terms checkbox if it differs; do not assume the video licence covers it or vice versa.

### 1.2 Real costs and timing (be honest in UI — pod costs are hourly, not per image)

- **GPU billing while pod exists:** Secure Cloud GPU billed by the second from pod creation through boot, model download, idle time, and renders. `DELETE /v2/pods/{id}` (terminate) is what stops GPU and container disk billing; **stopping a pod (`stop` / `desiredStatus = EXITED`) still leaves a pod record and container storage billing and can hold placement — IV Studio never uses stop and neither should we.**
- **Indicative Secure Cloud GPU prices** from IV Studio’s rate card (`runpod.js:46-53`, 2026-11-03/06 — **always read live `g.price.secure` from `/v2/catalog/gpus`**):

| RunPod `gpu.id` (exact string) | VRAM | IV Studio list $/hr | Role for MiniMax H3 |
|---|---:|---:|---|
| `NVIDIA L40S` | 48 GB | $1.09 | **Default / recommended** — fits ~40 GB resident H3 weights comfortably |
| `NVIDIA RTX 6000 Ada Generation` | 48 GB | $0.99 | Same VRAM, slightly slower — cheap fallback |
| `NVIDIA GeForce RTX 5090` | 32 GB | $1.19 | Newer Blackwell card (cu128), some CPU offload; often scarce |
| `NVIDIA GeForce RTX 4090` | 24 GB | $0.89 | Cheapest — streams most of H3 from RAM (IV Studio measured 0.4 MP 8-step take ~43 s, finish much slower) |
| `NVIDIA A100 80GB PCIe` | 80 GB | $1.79 | Extra headroom for long sequences / 2 MP passes — only if user picks it |
| `NVIDIA H100 80GB HBM3` | 80 GB | $3.99 | Fastest, expensive — only if user picks it |

  Fallback rule copied from IV Studio (`runpod.js:223-229`): only fall back to GPUs whose **live price ≤ user’s max hourly price cap** (never let an L40S silently become an A100 or H100 — IV Studio had a real bug when a taken L40S turned into a $2.09 A100). Default max cap = **$1.20/hr** (covers L40S, RTX 6000 Ada, RTX 4090; optionally RTX 5090 if user raises cap to ≥$1.19).
- **Network volume monthly billing persists after pod deletion:**
  - IV Studio’s recorded prices (`runpod.js:20-22`): **$0.09/GB-month** for `STANDARD` and **$0.14/GB-month** for `HIGH_PERFORMANCE` (`HPS`) — a volume’s `type` tier is **immutable after creation** (RunPod OpenAPI). Data center’s default tier is used if `type` omitted.
  - Recommended FLICKLONG volume: **120 GB** (`STANDARD` default) ≈ **$10.80/month** ($16.80/mo if HPS) **for as long as the volume exists**, even with zero pods running. Never auto-delete the volume on idle; provide an explicit user-confirmed delete button.
- **Expected timing from IV Studio (`setupprogress.js:15-24`, `README.md:1385`):**
  - First-ever setup: pod provision 1–3 min + ComfyUI/venv install ~10–15 min (measured ~913 s) + model download 3–10 min (IV Studio’s ~61 GB measured ~209 s at ~390 MB/s on EU-RO-1; our core set is ~39.7 GB) + first ComfyUI import/start ~5 min (measured ~290 s). Budget **~20–35 minutes** wall time on first setup.
  - Subsequent wakes on populated volume (no model download, `stamp` matches): **~2–5 minutes**.
  - Show this clearly on first-run card so user doesn’t think a 15-minute download is frozen.

### 1.3 Relationship to FLICKLONG’s existing RunPod Public Endpoints

Currently FLICKLONG cloud images run **only** on RunPod Public Endpoints (Model APIs, `provider: "runpod"`), and video runs on local ffmpeg or private ComfyUI serverless (`runpod_vid_ep`).

This design adds a **third, separate provider `runpod_pod`** for MiniMax H3 pod models (`h3-video`, `h3-image`, `h3-still`). Because they use a distinct `provider` string, RunPod Public Endpoints stay untouched and can coexist (or H3 Pod can be set as the default model). It does **not** route H3 pod jobs through `api.runpod.ai/v2/{slug}/run` (that is Public Endpoints, not Pods). A pod’s ComfyUI is called directly over **HTTP to `https://<podId>-8189.proxy.runpod.net/...`** (through our gate), not the serverless job API.

---

## 2. How IV Studio does it (verified map to reference files)

All paths below are relative to `/tmp/iv-studio` at commit `1b0daad7` (browse on GitHub with `/blob/1b0daad7975a421348933f0baa2fe17961616cf0/`):

| Concern | IV Studio implementation | Key facts to reuse (and what to improve for FLICKLONG) |
|---|---|---|
| RunPod transport | `src/service/runpod.js:14,67-97` | REST **v2** only at `https://api.runpod.io/v2` (`rest.runpod.io/v1` is retired). Bearer key; 30 s timeout on `GET` only. **Improvement:** set bounded timeouts on **every** Blood HTTP call (reads 30 s, creates/deletes 60 s) so a hung create can’t stall `worker_tick`. |
| Volume find/create | `src/service/runpod.js:162-168` (`ensureVolume`) | `GET /network-volumes` find by exact `name` (`iv-studio`); create `POST /network-volumes` `{name, size: 100, dataCenter}` (singular `dataCenter`, not `dataCenterId`). Never deletes volume. |
| Data center & GPU stock | `runpod.js:107-159` | `GET /catalog/datacenters?include=GPU_AVAILABILITY` filtered to `networkVolumeTypes.length > 0`; `GET /catalog/gpus?include=AVAILABILITY&product=POD&cloud=SECURE&minCudaVersion=12.8` for live `price.secure`. Volume pins pod DC (`dataCenterIds: [volume.dataCenter]`). |
| Pod body & GPU fallback | `runpod.js:195-209, 223-258` | `POST /pods` v2 `podBody` with `mounts.network`, `ports: ["8189/http"]`, `IV_BUNDLE` base64 tar in `env`, `cmd` unpacks and runs `runpod_boot.py`. Fallback only on 4xx capacity/stock errors and price ≤ cap. |
| Bundle shipping without custom Docker image | `runpod.js:170-192`, `src/main/index.js:2223` | Packs small scripts into `tar.gz` → base64 → `IV_BUNDLE` env → pod `cmd` unpacks to `/opt/iv` on ephemeral container disk. **No custom Docker Hub build needed.** |
| Boot, install & model download | `resources/cloud/runpod_boot.py:54-200`, `resources/cloud/ivcloud.py:34-332` | Starts `gate.py` immediately, writes `/tmp/iv-status.json` stages `booting → installing → models → starting → ready` (or `error` with gate kept alive). Volume `install.lock` + `stamp` skip reinstall on next pod. Models on volume with `.part` range resume and SHA-256. |
| Auth gate & ComfyUI isolation | `resources/cloud/gate.py:209-246, 336` | ComfyUI on loopback `127.0.0.1:8188` only. Gate on `0.0.0.0:8189` checks `Authorization: Bearer <token>`, strips `authorization`/`origin`/`referer` before proxying to ComfyUI, supports `/prompt`, `/history`, `/queue`, `/view` streaming, WebSocket proxying, and `/iv/upload` 64 MiB chunks. |
| Gate model fetch on demand | `gate.py:175-206`, `runpod.js:337-349` | `POST /iv/fetch {ids}` starts background download thread (409 if running); `GET /iv/fetch` returns progress state `running/done/error`. |
| Idle timer & pod self-delete | `gate.py:56, 209-218, 249-304` | Default `IV_IDLE_SECONDS=300` (5 min). `/iv/health` never updates `last_seen`; `X-IV-Peek: 1` requests never update `last_seen`. Every 30 s checks idle + `/queue` empty + no fetch running → `delete_self()`. |
| Self-delete methods | `gate.py:249-277` | `runpodctl remove pod <RUNPOD_POD_ID>` → `DELETE https://api.runpod.io/v2/pods/<id>` → GraphQL `podTerminate`. Depends on RunPod-injected `RUNPOD_API_KEY` or `runpodctl` creds — if absent it returns False and keeps retrying. **FLICKLONG makes server-side `DELETE /v2/pods/{id}` the primary idle deleter so it never depends on a key inside the pod.** |
| Desktop wake & reconcile | `src/main/index.js:2213-2229, 2338-2348, 2525-2611` | Single-flight wake; checks saved URL health → booting pod → `pods()[0]` → `createPod`; deletes all on manual shutdown. **Caveats IV Studio has that we fix:** `pods()[0]` can adopt a pod with a different token; quitting desktop app relies solely on gate idle timer; manual multi-pod leftovers possible. |
| ComfyUI submit & poll | `src/service/comfy.js:166, 231-259, 286-300`; `src/service/studio.js:2796-2944` | `POST /prompt {prompt, client_id, extra_data}`; polls `/history/{id}` and `/queue` every 4 s from main process (`index.js:517`); **cloud WebSocket intentionally disabled** (`studio.js:3223-3226`) so sockets never hold pod open; model-family switch calls `POST /free {unload_models:true, free_memory:true}`; lost jobs rescued from volume `/view` by expected filenames (`volumerescue.js`). |
| H3 graph templates | `resources/workflows/iv_studio_api.json`, `src/service/graph.js`, `src/service/plan.js`, `src/service/images.js:228-274, 372-390, 502-523` | Group-pruned template for video modes; clean per-family API graphs for stills (`h3` micro-clip frame and `h3image` native checkpoint). Details & simplified graphs in §8 below. |

---

## 3. Target FLICKLONG architecture

```text
 Browser SPA (Scene Canvas / Image › / Storyboard / Settings)
   - MiniMax H3 Pod models in model dropdowns (hourly rate + est per job)
   - H3 terms modal (once) + Pod status banner + idle countdown + Shut down pod now
        |
        v  /api/v1/... (existing Blood HTTP server on port 8080)
 Blood backend
   - models_catalog() adds provider: "runpod_pod" models (h3-video, h3-image, h3-still, h3-ref-video)
   - stage_items_full() / run-panel / stage-edit allow provider "runpod_pod"
   - worker_tick (every 1.5 s on server, non-blocking one-step-per-tick):
       1. advance_jobs() -> H3 jobs step via step_runpod_pod_gen(g) (state machine, NO sleeps)
       2. advance_exports()
       3. advance_pod_lifecycle() -> reconcile pod_state, wake if pending jobs, idle -> DELETE pod
       4. advance_agent_messages()
        |                                   |
        | RunPod REST v2                    | HTTPS + Bearer <gate token>
        | https://api.runpod.io/v2/*        | https://<podId>-8189.proxy.runpod.net
        v                                   v
 RunPod Cloud                      Python Gate (gate.py on 0.0.0.0:8189 inside pod)
 - POST /network-volumes             - checks FLK_TOKEN; X-FLK-Peek skips idle reset
 - POST /pods                        - /flk/health (public, never resets idle)
 - GET  /pods / DELETE /pods/{id}    - /flk/fetch (resumable model downloads)
 - GET  /catalog/...                 - reverse proxy -> ComfyUI 127.0.0.1:8188 ONLY
                                     - idle_watch + self-delete backstop
                                            |
                                            v  loopback HTTP
                                     ComfyUI v0.44.1 (127.0.0.1:8188)
                                       --input-directory /workspace/flicklong/data/input
                                       --output-directory /workspace/flicklong/data/output
                                       --extra-model-paths-config .../extra_model_paths.yaml
                                            |
                                            v
 Network volume mounted at /workspace (persists across ALL pod deletions):
   /workspace/models/{diffusion_models,text_encoders,vae,loras,...}
   /workspace/flicklong/{comfy, venv, stamp, install.lock, data/input, data/output}
```

**Why a gate on port 8189 instead of exposing bare ComfyUI `8188/http`:**
- Bare ComfyUI has **no authentication** — anyone who guesses/scans `<podId>-8188.proxy.runpod.net` can submit unlimited jobs on the user’s GPU bill. Our gate requires a 24-byte random bearer token stored only on FLICKLONG’s server and in the pod env.
- Gate gives us boot stage reporting (`installing` / `models` with % / `starting` / `ready` / `error`) before ComfyUI even starts — bare ComfyUI simply 502s during the 20–30 min first install.
- Gate owns resumable model downloads (`/flk/fetch`) on demand for lazy packs and a `last_seen` activity clock with peek-header protection.
- ComfyUI stays bound to loopback `127.0.0.1` and never reachable from the internet.

**Why HTTP polling (no WebSocket to pod):** matches IV Studio’s deliberate choice (`studio.js:3223-3226` — open sockets keep idle systems pinned and add reconnect complexity), and fits FLICKLONG’s existing non-blocking `worker_tick` loop naturally.

---

## 4. RunPod REST v2 API contract (verified against official OpenAPI + IV Studio)

Base URL: **`https://api.runpod.io/v2`** — never `rest.runpod.io/v1` and not GraphQL for provisioning.

Authentication: `Authorization: Bearer <RUNPOD_API_KEY>` (reuse `GenKeys.runpod_key` from `settings_kv` key `gen_keys`). `Content-Type: application/json` when sending a JSON body.

**API key permissions needed:** RunPod v2 OpenAPI marks scopes on operations — creating/terminating pods needs **`pods:write`**, creating/deleting network volumes needs **`volumes:write`** (plus corresponding read access for catalog/volumes/pods — recommend telling user to give the key **Read & Write** for Pods and Volumes in RunPod Settings → API Keys). In Settings UI note this explicitly next to the RunPod key field so a read-only key doesn’t fail later with opaque 403s.

Blood client calls (`http.ClientRequest` methods confirmed available in Blood v0.0.25): `http.ClientRequest.get(url)`, `.post(url)`, `.patch(url)`, `.put(url)`, `.delete(url)` chained with `with_bearer(key)?`, `with_json_body(json_str)` or `with_text_body` + `Content-Type`, and `.with_timeout(...)` then `http.Client.execute(req)?`. Use timeouts **on every call**: GET 30 s (`connect_ms: 10000, headers_ms: 20000, total_ms: 30000, idle_ms: 15000`), POST/PATCH/DELETE 60 s.

### 4.1 Exact endpoints and bodies

| Operation | Method & URL | Body / response notes |
|---|---|---|
| List volumes | `GET https://api.runpod.io/v2/network-volumes` | Response may be bare array or wrapped (`networkVolumes` / `items` / `data` — normalize with helper checking each key). Fields: `id`, `name`, `size` (GB), `dataCenter`, `type` (`STANDARD` or `HIGH_PERFORMANCE`). |
| Create volume | `POST https://api.runpod.io/v2/network-volumes` | `CreateNetworkVolumeRequest` has **`additionalProperties: false`** and required **`name`, `size`, `dataCenter`** — do not send extra keys. Optional `type` (`STANDARD` or `HIGH_PERFORMANCE`; omit to use DC default tier). Body: `{"name":"flicklong-h3","size":120,"dataCenter":"US-NC-1"}` (`size` int GB, allowed 10–4096). |
| Grow volume | `PATCH https://api.runpod.io/v2/network-volumes/{id}` | `{"size": 150}` — RunPod volumes can only **increase**, never shrink. |
| Delete volume (manual only, user-confirmed) | `DELETE https://api.runpod.io/v2/network-volumes/{id}` | Never called automatically. RunPod refuses delete while attached to a running pod — UI must shut down pod first and confirm by typing volume name. |
| List data centers + GPU availability | `GET https://api.runpod.io/v2/catalog/datacenters?include=GPU_AVAILABILITY` | Filter `networkVolumeTypes` non-empty (array containing `STANDARD` and/or `HIGH_PERFORMANCE`); free GPUs from `gpuAvailability` where `availability != "NONE"`. |
| GPU catalog + live prices | `GET https://api.runpod.io/v2/catalog/gpus?include=AVAILABILITY&product=POD&cloud=SECURE&minCudaVersion=12.8` | Live `g.price.secure` ($/hr) and `g.cudaVersions` for fallback list. |
| List pods | `GET https://api.runpod.io/v2/pods` | Filter `name` starts with `"flicklong-h3-"` and `status` not in `["EXITED", "TERMINATED"]` (normalize response array or `{pods:[...]}`). |
| Create pod | `POST https://api.runpod.io/v2/pods` | Body in §4.2. Returns `id` immediately; save `pod_id` to DB **before** polling anything. |
| Terminate / delete pod | `DELETE https://api.runpod.io/v2/pods/{podId}` | Official endpoint: *"Terminate a pod — permanently terminate a Runpod Pod, release its compute"*, scope `pods:write`. No body. Network volume and container-less persistent data on volume are unaffected. **Never call `/stop` or GraphQL `podStop`.** |

### 4.2 Exact `POST /v2/pods` body for FLICKLONG

Verified v2 schema rules (RunPod OpenAPI `CreatePodRequest` / `ContainerConfig` / `CreateGpuConfig` / `Mounts` and IV Studio `podBody`):

- Required: `name`, `image` (unless `templateId`), and `gpu` (or `cpu`).
- `mounts.persistent` (container volume disk) is **mutually exclusive** with `mounts.network` (`400` if combined). Use top-level `"disk": 40` for container disk + `mounts: {network: [...]}` only.
- `minCudaVersion` (`"12.8"`, format `^\d+\.\d+$`) is mutually exclusive with a non-empty `allowedCudaVersions` — send only `minCudaVersion`.
- Every network volume must be in the pod’s data center — always pass `dataCenterIds: [volume.dataCenter]`.
- **Forbidden legacy v1 keys** (rejected by v2 per `iv-studio/test/training-runpod.mjs:144`): `cloudType`, `computeType`, `gpuTypeIds`, `gpuCount`, `containerDiskInGb`, `networkVolumeId`, `volumeMountPath`, `dockerEntrypoint`, `dockerStartCmd`. Do not use them.
- Do not enable SSH (`startSsh` false, no `PUBLIC_KEY`, no `22/tcp` port) — gate HTTPS proxy is the only network surface.

```json
{
  "name": "flicklong-h3-m4k2x9",
  "image": "runpod/pytorch:1.0.2-cu1281-torch280-ubuntu2404",
  "cloud": "SECURE",
  "gpu": { "id": "NVIDIA L40S", "count": 1, "minCudaVersion": "12.8" },
  "dataCenterIds": ["US-NC-1"],
  "disk": 40,
  "mounts": { "network": [ { "volumeId": "agv6w2qcg7", "path": "/workspace" } ] },
  "ports": ["8189/http"],
  "env": {
    "FLK_TOKEN": "24-byte-random-base64url-gate-token",
    "FLK_IDLE_SECONDS": "300",
    "FLK_SETUP_LIMIT_SECONDS": "10800",
    "FLK_BUNDLE": "<base64 of tar.gz of server/pod_cloud files>"
  },
  "entrypoint": ["bash", "-c"],
  "cmd": ["mkdir -p /opt/flick && echo \"$FLK_BUNDLE\" | base64 -d | tar -xz -C /opt/flick && exec python3 /opt/flick/pod_boot.py"]
}
```

Optional `HF_TOKEN` in `env` only if user sets a Hugging Face token (needed only for gated optional repos — **H3 base weights and `MiniMax-H3-Image` URLs below are public and do not require `HF_TOKEN`**). Never pass the user’s RunPod master API key into pod `env` just for self-deletion (see §9).

**Bundle size gotcha (Linux env `MAX_ARG_STRLEN` ≈ 128 KiB per single env string):** our minimal `FLK_BUNDLE` contains only 5 small text files (`pod_boot.py`, `gate.py`, `h3_download.py`, `cloud.json`, `extra_model_paths.yaml` — total < 60 KB raw → ~15 KB gzipped → **~20 KB base64**). It stays far below 128 KiB. Do not put model files or large custom node packs inside `FLK_BUNDLE`; packs download on the pod directly from GitHub/registry into the volume.

**Blood bundle creation:** keep bundle sources in repo at `server/pod_cloud/`. At pod-create time Blood writes them to a temp staging dir (or uses `server/pod_cloud` directly), runs `tar -czf <tmp_path> -C server/pod_cloud pod_boot.py gate.py h3_download.py cloud.json extra_model_paths.yaml` via `run_cmd_args` (the project’s proven `std.sys.argv_command` wrapper), reads bytes with `std.sys.Fs.read`, encodes base64 with `b64_encode`, and removes the temp `.tgz`. Rebuilt per pod creation so bundle updates ship immediately without rebuilding Docker images.

**Pod proxy URL & body limits:**
- URL: `https://<podId>-8189.proxy.runpod.net` (IV Studio `runpod.js:27, 213` format for port `PORT` exposed as `8189/http`).
- RunPod’s HTTPS proxy refuses request bodies **over ~100 MB** (`runpod.js:28`). Our `/prompt` graphs are ~5–30 KB JSON and resized reference image uploads are ~200–600 KB JPEG — nowhere near the limit.

---

## 5. Network volume layout & first-boot install

### 5.1 Directory layout on the persistent network volume (mounted at `/workspace`)

All long-lived state lives on the volume so deleting the pod loses **nothing** needed to render:

```text
/workspace/
  models/
    diffusion_models/
      Minimax H3/                                 # note case: "Minimax" lowercase m (exact manifest folder)
        minimax_h3_fl2va_pruned_int8_convrot.safetensors
        minimax_h3_fl2va_pruned_int8_convrot.safetensors.sha256   # sidecar written after verification
        minimax_h3_ref2va_pruned_int8_convrot.safetensors         # lazy pack (ref-video)
      minimax_h3_image_pruned_int8_convrot.safetensors            # lazy pack h3image -> ROOT of diffusion_models
    text_encoders/
      qwen3vl_32b_minimax_h3_int4_convrot.safetensors
    vae/
      minimax_h3_video_vae_int8_convrot.safetensors
      minimax_h3_audio_vae_fp32.safetensors
      minimax_h3_image_vae_fp16.safetensors                       # lazy pack h3image_vae
    loras/
      MiniMax H3/Turbo/                           # note case: "MiniMax" uppercase M in this folder!
        minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors
  flicklong/
    comfy/                       # git clone --depth 1 --branch v0.44.1 https://github.com/Comfy-Org/ComfyUI
      custom_nodes/
        ComfyUI-VideoHelperSuite/   # the ONE custom node pack needed by our graphs
    venv/                        # Python 3.12 uv venv with torch cu128
    stamp                        # 16-char sha256 of cloud.json + node pack pins (skip install if matches)
    install.lock                 # O_CREAT|O_EXCL lock containing RUNPOD_POD_ID; stale >3600 s broken
    data/
      input/                     # ComfyUI input dir (--input-directory) — persists uploaded refs
      output/                    # ComfyUI output dir (--output-directory) — persists renders on volume
```

**Linux filename case gotcha (causes ComfyUI `"value not in list"` errors):**
- `fl2va` / `ref2va` live in folder `diffusion_models/Minimax H3` → `UNETLoader` `unet_name` must be `"Minimax H3/minimax_h3_fl2va_pruned_int8_convrot.safetensors"` (`Minimax` with lowercase `m`).
- `dmad` LoRA lives in folder `loras/MiniMax H3/Turbo` → `LoraLoaderModelOnly` `lora_name` must be `"MiniMax H3/Turbo/minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors"` (`MiniMax` with uppercase `M`).
- Always use **forward slashes `/`** in ComfyUI filename strings (IV Studio runs `posixModelNames` converting `\` → `/` in `comfy.js:213-225`).

### 5.2 `extra_model_paths.yaml` (shipped in bundle)

Pass via `--extra-model-paths-config` pointing at unpacked bundle path `/opt/flick/extra_model_paths.yaml`:

```yaml
flicklong_h3_volume:
  base_path: /workspace/models
  checkpoints: checkpoints
  diffusion_models: diffusion_models
  unet: diffusion_models
  text_encoders: text_encoders
  clip: text_encoders
  vae: vae
  loras: loras
  clip_vision: clip_vision
  controlnet: controlnet
  embeddings: embeddings
  latent_upscale_models: latent_upscale_models
  upscale_models: upscale_models
  vae_approx: vae_approx
  style_models: style_models
  model_patches: model_patches
  audio_encoders: audio_encoders
```

Because ComfyUI is launched with `--extra-model-paths-config`, we do **not** need `/models` symlinks — absolute `base_path: /workspace/models` is direct and unambiguous. Mapping both `diffusion_models` + `unet` and `text_encoders` + `clip` makes both older and newer ComfyUI loader classes find the same weights on the volume; `checkpoints`, `controlnet`, `clip_vision` etc. are included from the start so imported non-H3 workflows (SDXL `CheckpointLoaderSimple`, Flux `UNETLoader`, ControlNet, etc.) resolve files without rewriting the YAML later (§16).

### 5.3 Boot sequence (`pod_boot.py` — stdlib-only until venv created)

Adapted from `runpod_boot.py` with FLICKLONG naming (`/workspace/flicklong`, status file `/tmp/flk-status.json`, env `FLK_TOKEN`, `FLK_IDLE_SECONDS`, `FLK_SETUP_LIMIT_SECONDS`):

1. `status("booting", "starting gate")` and spawn `gate.py` immediately with system `python3` (install `aiohttp` via `pip install -q --break-system-packages aiohttp` if missing) so `https://<pod>-8189.proxy.runpod.net/flk/health` is reachable **within seconds** of container start and reports every install/download stage.
2. `system_packages()`: if `ffmpeg` or `unzip` missing → `apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ffmpeg unzip libgl1 libglib2.0-0` (`git` is present in RunPod PyTorch image; check `shutil.which("git")` and include `git` in apt list if absent).
3. `install()` under volume lock `/workspace/flicklong/install.lock`:
   - Compute `stamp = sha256(cloud.json bytes + json.dumps(pack_pins, sort_keys=True))[:16]`.
   - If `/workspace/flicklong/stamp` equals `stamp` and `venv/bin/python` and `comfy/main.py` exist → skip install entirely (fast wake path).
   - Otherwise acquire `install.lock` (`os.open(..., O_CREAT|O_EXCL)` — if locked by another pod and lock age < 3600 s, report `"installing: another pod is installing"` and sleep 20 s loop; if > 3600 s stale, unlink and acquire). Double-check `stamp` after acquiring lock.
   - `pip install -q --break-system-packages uv` if `uv` missing.
   - Fresh `uv venv /workspace/flicklong/venv --python 3.12 --seed`.
   - `uv pip install --python <venv>/bin/python torch==2.11.0 torchvision==0.26.0 torchaudio==2.11.0 --index-url https://download.pytorch.org/whl/cu128` (pinned values from IV Studio `cloud.json:4` — cu128 supports both L40S Ada and RTX 5090 Blackwell).
   - `git clone --depth 1 --branch v0.44.1 https://github.com/Comfy-Org/ComfyUI /workspace/flicklong/comfy` (if dir partially exists from failed prior attempt, remove and clone clean).
   - Filter `requirements.txt` dropping lines starting with `torch`, `torchvision`, `torchaudio` (and for pack requirements also drop `xformers`, `triton` per `ivcloud.py` pack rule so node packs don’t overwrite CUDA torch) → `uv pip install --python <venv python> -r /tmp/req.txt`.
   - Install only the minimal custom node pack(s):
     - `ComfyUI-VideoHelperSuite` — `git clone -q https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite` into `comfy/custom_nodes/ComfyUI-VideoHelperSuite`, `git -C ... checkout -q 4d907bee61e92c2e65af3bd6383a4e4d356126d1`, install filtered requirements.
   - Write `stamp` last (after all steps succeed), release lock in `finally`.
4. `fetch_core_models()`: download the **core model set** (§6.1) into `/workspace/models`, updating status JSON `stage: "models"` with `percent` (overall bytes %), `detail` (`Model label (i of n), X% · Y MB/s`), `bytesDone`, `bytesTotal`, `speed`, `eta`. Also run core-pack existence checks and reset idle timestamp on download progress so a multi-minute download is never mistaken for idle.
5. `start_comfy()`:
   - Ensure `/workspace/flicklong/data/input` and `/workspace/flicklong/data/output` exist.
   - Launch with `cwd = "/workspace/flicklong/comfy"`:
     ```text
     <venv>/bin/python main.py --listen 127.0.0.1 --port 8188 --disable-auto-launch --preview-method none
       --input-directory /workspace/flicklong/data/input
       --output-directory /workspace/flicklong/data/output
       --extra-model-paths-config /opt/flick/extra_model_paths.yaml
     ```
6. `wait_ready(comfy_proc)`: poll `http://127.0.0.1:8188/system_stats` (5 s timeout) every 3 s while process alive. On HTTP 200 → write `stage: "ready"`, `detail: "ComfyUI is ready"`. If process exits → `stage: "error"` with exit code. On any boot exception → write `stage: "error"`, `detail` (detect ENOSPC/quota error strings → clear disk-full message with free GB) and **keep gate running** so FLICKLONG can read the exact failure and gate’s backstop cleans up the pod instead of leaving an unbilled-looking zombie.

---

## 6. Model downloads (once to volume, resumable, SHA-256 checked)

### 6.1 Core first-boot download set — **~39.71 GB** (39,705,853,232 bytes)

IV Studio downloads 7 non-optional H3 entries (~61.37 GB) on first boot. FLICKLONG splits them smarter:
- **Core boot set (needed for H3 video T2V/I2V and H3 video-frame stills):** **5 files, 39.71 GB**. Everything for our MVP video and `h3-still` graphs is in this set.
- **`ref2va` (20.97 GB)** is deferred to a lazy pack (`ref-video`) because our MVP video mode uses `fl2va` T2V/I2V — saves 21 GB on first boot. Download automatically on first `h3-ref-video` job via gate `/flk/fetch`.
- **Native `MiniMax H3 Image` weights (`h3image` + `h3image_vae` = 22.15 GB)** are lazy packs too — `h3-still` uses core weights so user can generate images from H3 pod immediately without the extra 22 GB download; native H3 Image downloads only when first requested (or upfront if user checks "Download H3 Image model now" on Settings pod card).

Exact core entries (verbatim from IV Studio `resources/models.json` at commit `1b0daad7`):

| Pack ID | ComfyUI filename / loader name (exact case & slashes) | Target folder under `/workspace/models` | File size (bytes) | SHA-256 | Download URL |
|---|---|---|---|---|---|
| `fl2va` | `UNETLoader`: `Minimax H3/minimax_h3_fl2va_pruned_int8_convrot.safetensors` | `diffusion_models/Minimax H3` | 20,970,379,616 | `e889202c41dafb67b10d67b97f0d8541508036a6090af23425a5c2615d03c47a` | `https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/54472221d27c695fca9621b0c3ed52f06c4af707/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors` |
| `text_encoder` | `CLIPLoader` (`type: "minimax"`): `qwen3vl_32b_minimax_h3_int4_convrot.safetensors` | `text_encoders` | 14,952,506,624 | `4389571ab5db4180bcae33d13d07855319530f60a85ab0f1061379401a8ef66c` | `https://huggingface.co/Merserk/MiniMax-H3-INT4-ConvRot/resolve/3c167bc916cab6cf3b85b9e3769952757ebb2e5d/qwen3vl_32b_minimax_h3_int4_convrot.safetensors` |
| `video_vae` | `VAELoader`: `minimax_h3_video_vae_int8_convrot.safetensors` | `vae` | 2,811,065,184 | `52a2c8c73583c86e4f41cdcce3a6ad0ea562987bc0bf3d60a0cef5f5c8e60c0e` | `https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/54472221d27c695fca9621b0c3ed52f06c4af707/vae/minimax_h3_video_vae_int8_convrot.safetensors` |
| `audio_vae` | `VAELoader` (audio): `minimax_h3_audio_vae_fp32.safetensors` | `vae` | 605,254,808 | `8e505d95dd1561d47abd43d4238fd40d9bb1ae9e147ed0a4cba778d76ae4db48` | `https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/54472221d27c695fca9621b0c3ed52f06c4af707/vae/minimax_h3_audio_vae_fp32.safetensors` |
| `dmad` | `LoraLoaderModelOnly`: `MiniMax H3/Turbo/minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors` | `loras/MiniMax H3/Turbo` | 366,647,000 | `ddfdd94f4c9a0f32bf3649bb8e98ca20db572e4db6bcd9cca546a5b33ea32d11` | `https://huggingface.co/Kijai/MiniMax-H3-experimental/resolve/c2e7b89b1800123c49a0f620a1932c01d8952256/loras/minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors` |

### 6.2 Lazy model packs (downloaded automatically on first job needing them)

Before dispatching a job whose graph needs a lazy pack, FLICKLONG checks the gate `/flk/files` list (cached on `pod_cloud` row for 60 s) for those file basenames; if missing, calls `POST /flk/fetch {ids:[...]}` once and keeps H3 jobs in provisioning state until gate `/flk/fetch` reports `state == "done"`. Active download resets idle timer and prevents idle pod deletion.

| Pack ID (`cloud.json` key) | File (`match`) | Target folder (`folder` under `/workspace/models`) | ComfyUI loader name | Size (bytes) | SHA-256 | URL |
|---|---|---|---|---|---|---|
| `ref2va` | `minimax_h3_ref2va_pruned_int8_convrot.safetensors` | `diffusion_models/Minimax H3` | `Minimax H3/minimax_h3_ref2va_pruned_int8_convrot.safetensors` | 20,970,379,616 | `9255f52b6677845ad238f20dfaafa94727053694127ab7f255c048f0f9365779` | `https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/54472221d27c695fca9621b0c3ed52f06c4af707/diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors` |
| `h3image` | `minimax_h3_image_pruned_int8_convrot.safetensors` | `diffusion_models` | `minimax_h3_image_pruned_int8_convrot.safetensors` (no subfolder) | 20,979,314,802 | `83eb140f1ff95c068f8a6886e6d3f3d0d4ab2e07bb2fe6d2ef992a51146ee622` | `https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/0bb149f51e3156ed4b90dd45d5620346bfe1df8f/diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors` |
| `h3image_vae` | `minimax_h3_image_vae_fp16.safetensors` | `vae` | `minimax_h3_image_vae_fp16.safetensors` | 1,168,505,312 | `d80e9c2e5cfc9844869961ff5a58c9a9e52182df6bfb30b26018dd7f348721af` | `https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/0bb149f51e3156ed4b90dd45d5620346bfe1df8f/vae/minimax_h3_image_vae_fp16.safetensors` |
| `upscaler3d` (only for optional 2-pass finish) | `minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors` | `latent_upscale_models` | `minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors` | 690,592,672 | `043e5a48e161610ef6c3ea974645220354d06fa618abca15f76d084812eb55c2` | `https://huggingface.co/LBH-123-AI/Minimax_h3_latent_Upscaler/resolve/85a0187096046badc0a71ab6bd6be182ab06c0f4/minimax_h3_latent_upscaler_3d_conv_v1/minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors` |
| `ref_turbo8` (optional reference turbo LoRA) | `minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors` | `loras` | `minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors` | 1,956,193,000 | `6a56f41ab4229c9dd845b9501bbd475ee57e112d846cf2e819d534a1ae928c5a` | `https://huggingface.co/lightx2v/Minimax-h3-Turbo/resolve/1a4a150fc6707329409eb52e5d75a0e987ac1928/minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors` |

If user downloads all H3 packs above: total weights = 39.71 + 20.97 + 22.15 + 0.69 = **~83.5 GB** (+ ~1.96 GB if optional ref turbo LoRA). Plus ~12–15 GB for `venv` + ComfyUI checkout and temp `.part` files during lazy downloads → **120 GB volume** is a comfortable default with ≥15 GB free reserve.

### 6.3 Downloader algorithm (`h3_download.py` — port IV Studio’s `ivcloud.py` pattern)

Pure Python stdlib (`urllib.request`, `concurrent.futures.ThreadPoolExecutor`, `json`, `hashlib`, `os`, `time`) — no `aria2`/`huggingface_hub` dependency needed:

1. **Skip fast when already verified:** if `<dest>` exists and `<dest>.sha256` sidecar exists and its content matches manifest `sha256` → report `state: "have"` and skip immediately (no multi-GB re-hash on every pod boot). Legacy file present without sidecar → check byte size equals manifest `size` and write sidecar after streaming SHA-256 once.
2. **Free-space pre-check (improvement over IV Studio’s `ivcloud.py` which only caught ENOSPC):** before starting each file (and before `truncate` preallocation), compute `shutil.disk_usage("/workspace/models").free` and require `free >= file_size + 15_000_000_000` (15 GB reserve for ComfyUI/outputs). If not enough → raise clean error `volume_full: need X GB free, have Y GB — grow the flicklong-h3 volume`. (On resume, subtract already-completed pieces bytes from required additional bytes.)
3. **Probe Range support & redirect:** request `Range: bytes=0-0` on URL with custom `_NoRedirect` handler for HEAD-like sha probe; capture final signed CDN URL (`r.geturl()`) and total bytes from `Content-Range` header. Forward `HF_TOKEN` only to `huggingface.co` host (never leak HF token to arbitrary redirects — IV Studio `ivcloud.py:92-93` rule).
4. **16 parallel byte-range threads × 16 MiB pieces per file** (files processed sequentially, one at a time — `ivcloud.py:124-125, 281` measured ~29 MB/s on one connection vs ~235 MB/s on eight):
   - Preallocate `<dest>.part` via `open(...,'w+b').truncate(size)`.
   - Manifest `<dest>.part.json` = `{"url": <url>, "size": size, "chunk": 16777216, "done": [piece_indices]}` updated atomically (`write .tmp` then `os.replace`) after each completed 16 MiB piece.
   - **Resume across pod termination mid-download:** on restart, only reuse `.part`/`.part.json` if `url` matches (or re-probed CDN target matches same file `size`), `size` matches, and on-disk `.part` size == `size`. Partial pieces survive pod `DELETE` because `.part` lives on the **network volume**.
   - Per-piece retries: `TRIES = 6`, backoff `min(60, 2**attempt)` s; on HTTP 429 honor `Retry-After`; on 401/403/404/410 re-probe fresh signed CDN URL (`min 20 s` between URL refreshes so 16 threads don’t hammer HF probe endpoint); read in 4 MiB chunks with 60 s socket timeouts.
   - For small non-Range responses: single-connection download to `.part` (overwrite).
5. **Atomic verify & commit:** after all pieces done, compute SHA-256 of `.part` (streaming read) → compare with manifest `sha256` (if absent, HEAD `X-Linked-ETag` from Hugging Face — never skip verification when neither exists, IV Studio `ivcloud.py:290` rule). On mismatch: delete `.part` and fail with clear error (retry whole file once). On match: write `<dest>.sha256` sidecar atomically, remove `.part.json`, `os.replace(part, dest)` atomically.
6. **Disk-full & quota exceptions:** detect `errno == 28` (`ENOSPC`) and `errno == 122` (`EDQUOT` — RunPod network volume quota) and regex `No space left on device|Disk quota exceeded` → structured `{state: "error", error: "volume_full: ..."}` with free bytes so FLICKLONG shows volume-grow UI.

### 6.4 Volume size selection & growth

- On first setup: default `size = 120` GB, `type` omitted (DC default tier — IV Studio noted a DC has one tier kind or the other; prefer DC where `STANDARD` is in `networkVolumeTypes` so price is $0.09/GB-mo tier unless user opts into HPS).
- Before lazy pack downloads (`/flk/fetch` or preflight on Blood side): check volume total size (`GET /network-volumes` `size`) against `used + new_download_gb + 20 GB reserve`. If tight, surface a one-click **Grow volume to X GB** action in Pod status card that calls `PATCH /v2/network-volumes/{id} {"size": new_size_gb}` after user clicks confirm (never grow silently — monthly storage billing increases; run growth when pod is shut down so next pod sees larger size cleanly, or RunPod hot-grow support per API docs — shutting pod down first is simplest and deterministic).

---

## 7. Pod gate (`gate.py` on `0.0.0.0:8189`) — API & proxy rules

Minimal aiohttp server (~300 lines Python, adapted from IV Studio `gate.py` and `ivcloud.py` glue):

### 7.1 Gate configuration from env

- `FLK_TOKEN`: required bearer token (24 random bytes base64url, generated by Blood at pod creation and persisted in `pod_cloud.pod_token`). Compare via `hmac.compare_digest` (use `hmac` module) — accept `Authorization: Bearer <token>` header only (do **not** accept `?token=` query strings so tokens never land in proxy access logs or URLs).
- `FLK_IDLE_SECONDS`: default `300`.
- `FLK_SETUP_LIMIT_SECONDS`: default `10800` (3 hours max setup/install safety fuse — user-configurable later).
- `UPSTREAM = "http://127.0.0.1:8188"` (ComfyUI loopback only).
- Status file `/tmp/flk-status.json` written atomically by `pod_boot.py` (`{stage, detail, percent, bytesDone, bytesTotal, speed, eta, at}`).

### 7.2 Gate endpoints

| Route | Auth | Resets `last_seen`? | Behavior |
|---|---|---|---|
| `GET /flk/health` | None | **Never** | Returns `{gate: "ok", stage, detail, percent, pod_id: env RUNPOD_POD_ID, age_sec}` read from status file. Polled by FLICKLONG every 5 s during boot without keeping pod alive. |
| `POST /prompt`, `GET /history/{id}`, `GET /queue`, `GET /object_info`, `POST /interrupt`, `POST /queue`, `POST /free`, `POST /upload/image` | Bearer token | Yes — **unless** header `X-FLK-Peek: 1` | Proxied to ComfyUI loopback. Strip `authorization`, `origin`, `referer` before forwarding upstream so ComfyUI never sees gate token (`gate.py:236`). For `/object_info` FLICKLONG always sends `X-FLK-Peek: 1`. |
| `GET /view?filename=...&subfolder=...&type=...` | Bearer token | No (or yes on actual render download — actual render download is real work; safe either way since worker immediately finishes and lets pod idle later) | Streams upstream response in 64 KiB chunks, **passes through HTTP `Range` header** for partial probes (`bytes=0-0` volume-rescue checks) and video seeking. Never enable a long-lived polling loop that hits `/view` on an idle pod just to preview — FLICKLONG downloads outputs once to local disk at job completion. |
| `POST /flk/fetch` | Bearer token | Starts download → sets last_seen | Body `{"ids": [...], "hf": ""}`; if a fetch is already `running` return `409` (client just keeps polling `GET /flk/fetch`). Spawns daemon thread running `h3_download.fetch(ids, ...)` with progress updating `/tmp/flk-fetch.json` AND `last_seen` heartbeat. Returns `{state:"running", ids}`. |
| `GET /flk/fetch` | Bearer token | No (status read with `X-FLK-Peek: 1`) | Returns `{state: "idle" \| "running" \| "done" \| "error", percent, bytesDone, bytesTotal, speed, detail, error}` from `/tmp/flk-fetch.json`. |
| `GET /flk/files` | Bearer token | Only without `X-FLK-Peek: 1` (Blood sends peek) | Recursively lists files under `/workspace/models` returning `{relpath: size_bytes}` — lets Blood verify which lazy weights exist without re-downloading. |
| `GET /flk/status` | Bearer token | No (`X-FLK-Peek: 1` used) | Returns `{stage, detail, percent, free_bytes: shutil.disk_usage("/workspace/models").free, total_bytes, last_seen_age_sec, queue_busy, downloading}` for UI pod card & idle estimation. |

### 7.3 Proxy implementation details

- `aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=None, sock_connect=5))` for upstream ComfyUI (same as `gate.py:317` — renders can take many minutes; Blood polls `/history` so HTTP requests to upstream are short except `/view` streaming and `/prompt` enqueue which is fast). Return `503` with body `"ComfyUI is starting"` when `aiohttp.ClientConnectorError` occurs (Blood treats `503` during running-prompt polls as transient pod-busy, not job failure, up to grace window).
- Drop hop-by-hop headers (`connection`, `keep-alive`, `transfer-encoding`, `te`, `trailer`, `upgrade` except WS passthrough not needed for Blood since we use HTTP polling only; gate may omit WebSocket proxy code entirely to save complexity and reduce bugs — **omit `/ws` WebSocket support on FLICKLONG’s gate**, since our client never uses WebSockets!). Omitting WS proxying also prevents accidental WS idle-pinning.
- Set `client_max_size` on aiohttp `Application` to `4 * 1024**3` (like `gate.py:332`) for chunk uploads — RunPod’s external 100 MB proxy limit still applies, and our files are tiny.

---

## 8. MiniMax H3 ComfyUI graphs for FLICKLONG (image & video)

> Companion doc for video UI/feature parity with Flick’s Videos docs and end-to-end H3 video UX, sound rules, model costs and custom video workflows: [`gap-videos.md`](gap-videos.md) (especially §11 H3 video integration contract).

All node `class_type`s below are **ComfyUI v0.44.1 core built-ins** except `VHS_VideoCombine` (from our one custom pack `ComfyUI-VideoHelperSuite`). Core-class status verified against IV Studio `models.json` (these classes are absent from pack `classes` lists and are built into ComfyUI v0.44.1 per `setup.js:139`).

Important H3 properties verified from IV Studio templates:
- **No negative prompt & CFG 1 for H3 video and H3 video-frame stills:** graphs use `BasicGuider` (single conditioning), not `CFGGuider`; do not send `style_negative` to H3 video/still graphs.
- **Batch size 1:** `MiniMax H3` models use `batch_size 1` (`images.js:518` comment `"MiniMax H3 supports batch size 1"`). FLICKLONG already expands `StageItemIn.count` into separate generation jobs — never increase `KSampler` batch size for H3; for N candidates submit N separate prompts (or N sampler branches with `seed + i*1000` in one graph).
- **Model filenames in graphs use forward slashes** matching exact loader folder names from §5.1.

### 8.1 H3 Still — `h3-still` (uses core weights only, zero extra download)

From IV Studio `images.js:372-390` (`family === 'h3'`): renders a 22-frame H3 micro-clip with video weights and takes the middle frame (`batch_index: 11`) — matches the exact visual look of H3 video shots. Default `1:1` (1024×1024 — or pass project aspect dims rounded to 32), `steps: 8` (use 4 with DMAD for faster draft).

| Node id | `class_type` | `inputs` |
|---|---|---|
| `"unet"` | `UNETLoader` | `{"unet_name": "Minimax H3/minimax_h3_fl2va_pruned_int8_convrot.safetensors", "weight_dtype": "default"}` |
| `"lora"` | `LoraLoaderModelOnly` | `{"model": ["unet", 0], "lora_name": "MiniMax H3/Turbo/minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors", "strength_model": 1.0}` |
| `"clip"` | `CLIPLoader` | `{"clip_name": "qwen3vl_32b_minimax_h3_int4_convrot.safetensors", "type": "minimax", "device": "default"}` |
| `"vae"` | `VAELoader` | `{"vae_name": "minimax_h3_video_vae_int8_convrot.safetensors"}` |
| `"cond"` | `MiniMaxH3ImageToVideo` | `{"clip": ["clip", 0], "vae": ["vae", 0], "prompt": "<prompt>", "width": 1024, "height": 1024, "length": 22}` |
| `"guider"` | `BasicGuider` | `{"model": ["lora", 0], "conditioning": ["cond", 0]}` |
| `"sampler"` | `KSamplerSelect` | `{"sampler_name": "er_sde"}` |
| `"sched"` | `BasicScheduler` | `{"model": ["lora", 0], "scheduler": "beta", "steps": 8, "denoise": 1.0}` |
| `"noise"` | `RandomNoise` | `{"noise_seed": <seed_int>}` |
| `"samp"` | `SamplerCustomAdvanced` | `{"noise": ["noise", 0], "guider": ["guider", 0], "sampler": ["sampler", 0], "sigmas": ["sched", 0], "latent_image": ["cond", 1]}` |
| `"split"` | `LTXVSeparateAVLatent` | `{"av_latent": ["samp", 0]}` |
| `"decode"` | `VAEDecode` | `{"samples": ["split", 0], "vae": ["vae", 0]}` |
| `"frame"` | `ImageFromBatch` | `{"image": ["decode", 0], "batch_index": 11, "length": 1}` |
| `"save"` | `SaveImage` | `{"images": ["frame", 0], "filename_prefix": "flicklong/still_<gen_id>"}` |

`output` appears under `history.outputs["save"].images`.

### 8.2 H3 Image — `h3-image` (native `MiniMax H3 Image` T2I & multi-reference edit; lazy 22.15 GB pack)

From IV Studio `images.js:502-523` (`family === 'h3image'`). Strengths: very detailed images (4/8/16 MP) and **edits with up to 16 reference images** (`images.image_1..images.image_16`) — an excellent fit for FLICKLONG’s `Image ›` edit and `Character Reference` workflows.

**T2I node graph:**

| Node id | `class_type` | `inputs` |
|---|---|---|
| `"unet"` | `UNETLoader` | `{"unet_name": "minimax_h3_image_pruned_int8_convrot.safetensors", "weight_dtype": "default"}` |
| `"clip"` | `CLIPLoader` | `{"clip_name": "qwen3vl_32b_minimax_h3_int4_convrot.safetensors", "type": "minimax", "device": "default"}` |
| `"vae"` | `VAELoader` | `{"vae_name": "minimax_h3_image_vae_fp16.safetensors"}` (**image VAE — not video VAE**) |
| `"cond"` | `MiniMaxH3ImageConditioning` | `{"clip": ["clip", 0], "vae": ["vae", 0], "prompt": "<prompt>", "width": <w32>, "height": <h32>}` |
| `"neg"` | `ConditioningZeroOut` | `{"conditioning": ["cond", 0]}` |
| `"ks"` | `KSampler` | `{"model": ["unet", 0], "seed": <seed_int>, "steps": 6, "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0, "positive": ["cond", 0], "negative": ["neg", 0], "latent_image": ["cond", 1]}` |
| `"decode"` | `VAEDecode` | `{"samples": ["ks", 0], "vae": ["vae", 0]}` |
| `"save"` | `SaveImage` | `{"images": ["decode", 0], "filename_prefix": "flicklong/image_<gen_id>"}` |

**Edit / reference additions to `"cond"`:**
For each reference image `i` (1-based, up to 16):
- Upload image bytes to gate `/upload/image` (see §9.2) → store returned filename `fname_i` (or `<subfolder>/<filename>`).
- Add nodes:
  - `"load<i>"`: `LoadImage` `{"image": "<fname_i>"}`
  - `"scale<i>"`: `ImageScaleToTotalPixels` `{"image": ["load<i>", 0], "upscale_method": "area", "megapixels": 4, "resolution_steps": 32}` (scale refs to target MP and 32-grid as `images.js:510` does).
- Add `"cond".inputs["images.image_<i>"] = ["scale<i>", 0]`.
- Address refs in prompt as `<Picture 1>`, `<Picture 2>`, etc. (e.g. map FLICKLONG ref role `base` → `<Picture 1>` first in list, then `character` refs, then `scene` refs — reorder `refs` list accordingly and build prompt legend `"<Picture 1> is the base scene, <Picture 2> is the character face/outfit reference; keep <Picture 2>'s facial identity and outfit..."`).
- Prompt tips from IV Studio `images.js:249-250` (based on MiniMax’s own prompt guide): describe finished picture in plain English, one clear focus, keep names/counts, quote exact text to render; for edit state what stays (`"<Picture 1>'s face and pose are fully preserved"`) and describe finished result; no negative prompt.
- Caveats from IV Studio: **weak below 4 MP** (keep default 4 MP); int8 weights can make **edits slightly over-sharpened** (`images.js:249` note — consider `w4a8` alt weight later if users report oversharpening).

**4 MP default dimensions (multiple of 32):**

| Aspect | Width × Height |
|---|---|
| `16:9` | `2720 × 1536` |
| `9:16` | `1536 × 2720` |
| `1:1` | `2048 × 2048` |
| `4:3` | `2368 × 1760` |
| `3:4` | `1760 × 2368` |
| `21:9` | `3136 × 1344` |

### 8.3 H3 Video — `h3-video` (text-to-video & first-frame image-to-video, 1-pass MVP)

Simplified **1-pass** version of IV Studio’s `iv_studio_api.json` mode1/mode2 graph: skips the second-pass latent upscaler pass for the MVP so it needs **no 3D upscaler download and no latent-upsampler pack**, and runs ~2× faster. Optional 2-pass upgrade noted at end of this section.

`length` is on H3’s **`17n + 5` frame grid at 24 fps** (`plan.js:87-90`):
- `f = max(5, round(seconds * 24))`
- `length = f + ((5 - (f % 17)) % 17 + 17) % 17` (in Blood with non-negative `f`, `rem = f % 17`, `adj = (5 - rem) % 17` wrapped positively: `delta = (5 - rem + 34) % 17`, `length = f + delta`).

| Requested seconds | H3 `length` frames | Actual clip duration |
|---|---:|---:|
| 1 s | 39 | 1.62 s |
| 2 s | 56 | 2.33 s |
| 3 s | 73 | 3.04 s |
| 4 s | 107 | 4.46 s |
| 5 s (default) | 124 | 5.17 s |
| 8 s | 192 | 8.00 s |
| 10 s | 243 | 10.12 s |

Default preview resolution `0.4 MP` aligned to 32 (exact IV Studio preview size for 16:9 is `864 × 480`):

| Aspect | Preview (0.4 MP, mult 32) | Higher preset (0.6 MP, mult 32) |
|---|---|---|
| `16:9` | `864 × 480` | `1056 × 608` |
| `9:16` | `480 × 864` | `608 × 1056` |
| `1:1` | `640 × 640` | `800 × 800` |
| `4:3` | `736 × 576` | `928 × 672` |
| `21:9` | `992 × 416` | `1216 × 512` |

Duration for FLICKLONG jobs: use `StageItemIn` new optional field `duration_s: i64 = 0` — **0 means inherit** (`shot.duration_ms / 1000` when `shot_id` set, else `5` fallback; explicit `> 0` overrides shot duration), clamped 1–15 s (add field with default `0` to `StageItemIn` so existing literals compile and Storyboard shot durations are not silently forced to 5 s). UI shows snapped output seconds (`length / 24.0`, e.g. `5s → 124 frames = 5.17s`). See `gap-videos.md` §11 for the full video parameter/UI contract.

**Graph (`prompt` and optional `first_frame`):**

| Node id | `class_type` | `inputs` |
|---|---|---|
| `"unet"` | `UNETLoader` | `{"unet_name": "Minimax H3/minimax_h3_fl2va_pruned_int8_convrot.safetensors", "weight_dtype": "default"}` |
| `"lora"` | `LoraLoaderModelOnly` | `{"model": ["unet", 0], "lora_name": "MiniMax H3/Turbo/minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors", "strength_model": 1.0}` |
| `"clip"` | `CLIPLoader` | `{"clip_name": "qwen3vl_32b_minimax_h3_int4_convrot.safetensors", "type": "minimax", "device": "default"}` |
| `"vae"` | `VAELoader` | `{"vae_name": "minimax_h3_video_vae_int8_convrot.safetensors"}` |
| `"avae"` | `VAELoader` | `{"vae_name": "minimax_h3_audio_vae_fp32.safetensors"}` (H3 is joint audio+video — audio VAE used even without voiceover) |
| `"cond"` | `MiniMaxH3ImageToVideo` | `{"clip": ["clip", 0], "vae": ["vae", 0], "prompt": "<prompt>", "width": <w32>, "height": <h32>, "length": <frames17n5>}` — **for I2V add `"first_frame": ["start_img", 0]`** (`first_frame` is a direct `IMAGE` input — verified on template node `204`; `last_frame` also supported for end-frame I2V) |
| `"start_img"` (I2V only) | `LoadImage` | `{"image": "<uploaded_filename>"}` (plus optional `"scale"` node `ImageScaleToTotalPixels` to match `width×height` — note `MiniMaxH3ImageToVideo` handles `first_frame` resize internally in ComfyUI core; pass uploaded image scaled to target W×H via `ImageScale` if mismatched aspect to avoid stretch) |
| `"guider"` | `BasicGuider` | `{"model": ["lora", 0], "conditioning": ["cond", 0]}` |
| `"sampler"` | `KSamplerSelect` | `{"sampler_name": "er_sde"}` |
| `"sched"` | `BasicScheduler` | `{"model": ["lora", 0], "scheduler": "beta", "steps": 8, "denoise": 1.0}` (use `steps: 4` for `fast` preset with DMAD LoRA — `speed.js:39-61`) |
| `"noise"` | `RandomNoise` | `{"noise_seed": <seed_int>}` |
| `"samp"` | `SamplerCustomAdvanced` | `{"noise": ["noise", 0], "guider": ["guider", 0], "sampler": ["sampler", 0], "sigmas": ["sched", 0], "latent_image": ["cond", 1]}` |
| `"decode"` | `VAEDecode` | `{"samples": ["samp", 0], "vae": ["vae", 0]}` (ComfyUI `VAEDecode` accepts the video channels of H3 AV latent — template node `28` also decodes directly from AV sampler output) |
| `"adecode"` | `VAEDecodeAudio` | `{"samples": ["samp", 0], "vae": ["avae", 0]}` (template node `29` passes AV sampler output directly to `VAEDecodeAudio` — verified) |
| `"save"` | `VHS_VideoCombine` | `{"images": ["decode", 0], "audio": ["adecode", 0], "filename_prefix": "flicklong/video_<gen_id>", "frame_rate": 24.0, "loop_count": 0, "format": "video/h264-mp4", "pingpong": false, "save_output": true, "pix_fmt": "yuv420p", "crf": 17, "save_metadata": true, "trim_to_audio": false}` |

**Output location for video:** `VHS_VideoCombine` outputs appear in `history.outputs["save"].gifs` (array of `{filename, subfolder, type: "output", format}` — filter filename `.endsWith(".mp4")`), **not** in `images` (IV Studio `studio.js:3005` reads `gifs` for video). Handle both `images` and `gifs` keys in Blood ingest to be safe.

**Optional speed/VRAM nodes on 24–32 GB cards:** IV Studio inserts `ModelAttentionBackend` (`{"model": ["lora",0], "attention": "comfy kitchen attention"}`) and `BlockSparseAttention` (`selection: "sla", "selection.keep_percent": 10.0, ...` from template node `8`) between LoRA and guider/scheduler. Keep MVP without them (defaults work); expose a `"low_vram"` preset on RTX 4090/5090 that adds them plus `steps: 4` after verifying exact node inputs against live pod `GET /object_info`.

**Phase 2 upgrade — 2-pass 2 MP finish & reference-to-video:**
- 2-pass finish: insert `LTXVSeparateAVLatent` → `MinimaxH3LatentUpscaler3D` (requires `upscaler3d` lazy model from §6.2 — or core `MiniMaxH3LatentUpscaleWithModel` + `LatentUpscaleModelLoader` to avoid external pack; check `/object_info` on pod) → `LTXVConcatAVLatent` → second `SamplerCustomAdvanced` with `BasicScheduler` `scheduler: "linear_quadratic", steps: 2, denoise: 0.4` (IV Studio template nodes `20-27`).
- Multi-reference video `h3-ref-video`: uses `ref2va` UNET + `MiniMaxH3ReferenceToVideo` (`clip`, `vae`, `audio_vae`, `ref_image_size: "max"`, `prompt`, `width`, `height`, `length`, plus `ref_images.ref_image_0..8`). Verify on live pod `GET /object_info` whether `MiniMaxH3ReferenceToVideo` `ref_images.ref_image_0` accepts direct `IMAGE` links from `LoadImage` (if yes, no extra pack needed!). If `MiniMaxH3MediaLoader`/`MiniMaxH3ReferenceSplitter` convenience nodes are needed as in IV Studio `plan.js:211-212`, add pack `ComfyUI-Fantastic-MiniMaxH3-PromptBuilder` git `https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder` commit `22e719fe89336c628383363182a4da3cb58d4f9b` to `cloud.json` packs and rebuild stamp (only for Phase 2).

---

## 9. Submitting jobs to the pod & ingesting outputs (Blood, non-blocking)

### 9.1 Uploading reference images to pod ComfyUI

H3 graphs that use image inputs (`first_frame` for I2V, `images.image_1..16` for `h3-image` edit) reference files in ComfyUI’s input directory (`/workspace/flicklong/data/input`).

Upload via gate to ComfyUI’s native endpoint **`POST {gate_url}/upload/image`**:
- Headers: `Authorization: Bearer <FLK_TOKEN>` (gate forwards without `authorization` upstream).
- Multipart form fields: file field **`image`** with filename `<gen_ref_sha>.jpg` and `Content-Type: image/jpeg`, plus text fields **`type`** = `"input"`, **`subfolder`** = `"flicklong"`, **`overwrite`** = `"true"`. (ComfyUI `/upload/image` returns JSON `{name, subfolder, type}`.)
- Build multipart body in Blood with the exact pattern already in `server/gen_providers_http.blood:216-224` (`multipart_push_field` + binary file part with boundary `----FlickPodBoundary...` and `req.with_bytes_body(...)` + `with_header("Content-Type", "multipart/form-data; boundary=...")`) — use a **fresh random boundary per request** instead of a constant so file bytes can never contain boundary markers accidentally.
- Resize source refs before upload with existing `prepare_ref_jpeg_bytes(path, tag)` (`gen_refs.blood:137` — produces ≤1024 px JPEG). At ~150–500 KB per upload, uploads finish in seconds and stay far under RunPod proxy’s 100 MB cap.
- Reference in `LoadImage` `inputs.image` as `"<name>"` when returned `subfolder` is empty, or `"<subfolder>/<name>"` (forward slash `/`) when subfolder set (e.g. `"flicklong/<name>"`). Deterministic filename (hash of source path + mtime or content hash) + `overwrite: true` avoids filling volume input folder with duplicate uploads and lets `LoadImage` caching still miss when content changes.

**Model-family input mapping from FLICKLONG (`resolve_refs_for_gen(g)` already returns `Vec<RefInputItem>{path, role}`):**
- `h3-video` (T2V/I2V): resolve start image via unified `resolve_video_start_frame` (`start_frame` edge / `source_node_id` image asset / `source_take_id` / `shot.frame_take_id` — `gap-videos.md` §11.3), upload that image and wire to `first_frame` (`last_frame` when verified End Frame supplied). **Never silently ignore extra character/motion/audio refs:** reject at stage (`400 video_refs_unsupported`) or grey out `h3-video` in dropdown with reason and point to `h3-ref-video` / compatible custom `podwf_` workflow (see `gap-videos.md` §11.1 — replaces earlier "ignore extra refs with card note" wording).
- `h3-still`: no image refs (`h3` still family in IV Studio is `edit: false` — text + LoRAs only; note in `price_detail` or card tooltip).
- `h3-image` (T2I / edit): if `edit_mode` non-empty or refs non-empty, upload refs ordered by role: `base` first (`<Picture 1>`), then `character` (`<Picture 2>`…), then `scene` / `style` refs after (cap at 16 total). Build prompt with explicit `<Picture N>` role legend + preservation instructions (reuse pattern from `public_prompt_with_ref_roles` adapted to `<Picture N>` labels).

### 9.2 Submitting a prompt

`POST {gate_url}/prompt` with headers `Authorization: Bearer <FLK_TOKEN>` and `Content-Type: application/json`, body:

```json
{
  "prompt": { "<graph nodes keyed by string id as in section 8>" : {} },
  "client_id": "flicklong-h3-<project_id_prefix>",
  "extra_data": {}
}
```

- Parse response JSON: `prompt_id` (`str`), `node_errors` (`map` — summarize keys & messages into readable error if non-empty).
- If HTTP `400` or `node_errors` non-empty → **non-transient** render failure (`fail api_err(400, "h3_graph_rejected", msg)` including `[ClassType #node_id: message]` summary — IV Studio `comfy.js:177-184,371-375` formats errors this way). Never auto-retry invalid graph bodies on GPU.
- If HTTP `503` or transport error during `/prompt`: ambiguous whether server accepted prompt (IV Studio `comfy.js:246` marks `sendState = 'maybe'` to avoid double-submitting). Before resubmitting, check pod `/flk/health` and ComfyUI `/queue` (or just do **not** auto-retry `POST /prompt` at all — fail that generation attempt with clear retryable message and let user’s Retry create a fresh job; a single click is safer than double GPU renders). Recommended rule: **never auto-resubmit `/prompt` on timeout/error** (`handle_gen_step_error` non-transient code `h3_submit_ambiguous` — or mark job failed with one-click Retry button).

### 9.3 Non-blocking per-tick job state machine (`step_runpod_pod_gen(g)`)

IV Studio’s desktop `await runpod.waitReady(...)` loops with `await sleep(5000)` inside an Electron promise (`runpod.js:274-297`). **In FLICKLONG Blood, do NOT sleep or loop waiting inside `worker_tick` — `http.serve_with` calls `tick_ms: 1500` on the server event loop (`main.blood:26-28`), so a 5-minute blocking sleep would stall job polls, API server ticks, and pod idle management.** Instead store small timestamps in `generations` / `pod_cloud` (`last_poll_ns` or fields in `pod_cloud`) and perform at most a couple of short HTTP calls per job per tick.

Route dispatch in `gen_jobs.blood`:
- `step_one_generation` add branch `else if g.provider == "runpod_pod" { step_runpod_pod_gen(g)? }` (before `step_external_image_gen`).
- `StageItemIn` / `models_catalog()` validation in `stage_items_full`:
  - Currently non-video items reject provider outside `local`/`runpod` via `image_provider_retired` and enforce `provider == "runpod" && !is_public_image_slug` (`gen_jobs.blood` around lines 268–310). Update both checks to allow `provider == "runpod_pod"` with model IDs in catalog marked `provider == "runpod_pod"` (catalog `m.provider != provider` check already handles consistency — keep catalog `available` true for `runpod_pod` models when `runpod_key` non-empty; H3 terms enforced at job run or UI modal).
  - `resolve_item_provider` already returns `m.provider` for catalog model match → returns `"runpod_pod"` automatically.
  - `resolve_item_model` when provider `runpod_pod` and model empty → `"h3-video"` for video kind else `"h3-image"` (or `"h3-still"`).
- Per-generation step flow (H3 jobs use `provider_job_id` values `"pod_wake"` sentinel while provisioning, then `"prompt:<comfy_prompt_id>"` once submitted):

| Step condition (`g.provider == "runpod_pod"`) | Action performed in this tick (no sleeps) |
|---|---|
| `g.status == "queued"` (first seen) | Check H3 terms accepted (else fail non-transient `400 h3_terms_required`). Call non-blocking `pod_ensure_step(keys, need_models_for(g))?` to advance pod lifecycle (create volume/pod or poll health/fetch if `now >= next_poll_ns`). If pod not `ready` yet: set `generations.status = 'running'`, `provider_job_id = 'pod_wake'`, `progress = 5` and return. If pod `ready` AND no other active `runpod_pod` generation has `provider_job_id` starting with `prompt:` (1 in-flight prompt per pod for VRAM safety) AND lazy model packs for this job exist on volume → submit prompt now (upload refs → `POST /prompt` → store `provider_job_id = "prompt:<id>"`, `progress = 45`) and return. Otherwise stay queued/provisioning (`progress = 10` while waiting for slot). |
| `g.status == "running"` and `g.provider_job_id == "pod_wake"` | Throttle gate polls to once every 5 s (`pod_cloud.last_health_poll_ns`). Advance `pod_ensure_step` (polls `/flk/health` and `/flk/fetch` as needed; updates `pod_cloud.stage`/`detail`/`percent` and `last_health_poll_ns`). Update gen `progress` to map boot stages (`creating_pod` 3–5, `installing` 8–15, `models` 15 + `percent*0.2` (15–35), `starting` 40, `ready` 45). Once `ready` AND pack check done AND GPU slot free → upload refs, `POST /prompt`, set `provider_job_id = "prompt:<id>"`, `progress = 45`. Also update `pod_cloud.last_activity_ns` whenever a real submit occurs. |
| `g.status == "running"` and `g.provider_job_id` starts with `"prompt:"` | Extract `prompt_id = provider_job_id[7..]`. Throttle `/history` polls to every ~2.5 s per gen (`pod_cloud.last_hist_poll_ns` or `g.updated_ns` careful: updating `updated_ns` affects other queries — use a separate `settings_kv` key `pod_poll_<gen_id>` or `pod_cloud.last_hist_poll_ns` since we run 1 prompt at a time). `GET {gate}/history/<prompt_id>`: if entry exists → handle completion below. Else if unreachable (proxy 404/502/520–529 or transport error): increment consecutive-fail counter in `settings_kv` `pod_h3_lost_<gen_id>`; before declaring lost verify via `GET https://api.runpod.io/v2/pods` whether pod still exists & gate `/flk/health` — if pod was deleted/replaced mid-job, attempt **volume output rescue** by expected prefix filenames (`GET /view?filename=...` probe — note new pod must be woken for `/view` if old pod died; simpler & safe: mark job failed with clear `"GPU pod terminated mid-render — click Retry (models are saved on volume)"` and one-click Retry auto-wakes a fresh pod in 2–5 min with zero model re-download). |
| Render completion (`history` entry present) | Inspect `h.status.messages`: if any `m[0] == "execution_error"` → fail non-transient `h3_render_error` with `"<node_type>: <exception_message>"` (cap 600 chars). If `execution_interrupted` or `status_str == "error"` → mark failed/cancelled. If `status_str == "success"` (or outputs present): collect files from `h.outputs`: all `images` entries and `gifs` entries ending in `.mp4` (`{filename, subfolder, type}`) → download bytes via `GET {gate}/view?filename=...&subfolder=...&type=...` (URL-encode query values with `std` URL encode or percent-encode spaces/slashes properly — filenames from ComfyUI are plain safe names, still encode spaces as `%20`) with Bearer `FLK_TOKEN` and timeout 120 s → write to `data/media/pod_<gen_id>_<i>.<ext>` (`.png` or `.jpg` for images, `.mp4` for video — save native format without re-encoding video!) → for video generate thumbnail via existing `extract_video_frame_jpg(mp4_disk, thumb_disk, "first", 0)` and `probe_media_info` duration; for images `convert_image_to_jpg` 480px thumb. Call existing `finalize_gen_success(g.id, url, thumb_url, dur_ms, pod_est_cost_cents)?` so takes rows, `in_use` selection (respecting `lock_frame`/`lock_video`), character/prop sheet fields, `take_extras` dimensions, and `projects.spent_cents` accounting all work identically to existing providers. |

**Cost on completion:** H3 pods bill per GPU-hour, not per API image. Estimate job GPU cost from `(execution_success_ts - execution_start_ts)` if present in `h.status.messages` timestamps (`studio.js:2833` computes render seconds from `execution_start`/`execution_success` messages) × live GPU `$price.secure` from `pod_cloud.gpu_per_hour_cents` (`cost_cents = round(seconds / 3600.0 * gpu_per_hour_cents)`). Store exact estimate note in `takes.meta_json` and optionally amortize idle tail — UI label says `"GPU est."` so we never pretend it is an exact per-image invoice. Model card metadata line (`Model | WxHpx`) already works.

**Model-family switch unloading (prevents OOM on 48 GB cards):**
Track `last_family` in `pod_cloud` (`"video"` vs `"image"`). Before submitting a job whose family differs from `pod_cloud.last_family` (and pod queue is empty), call `POST {gate}/free` body `{"unload_models": true, "free_memory": true}` once (`comfy.js:286-300` pattern), then update `pod_cloud.last_family`. Since we serialize to 1 in-flight H3 prompt at a time, `last_family` check is race-free.

**Cancel (`cancel_generation_full` in `gen_jobs.blood:1074` area):**
Add `g.provider == "runpod_pod"` branch:
- If `provider_job_id` starts with `"prompt:"`: best-effort `POST {gate}/interrupt` and `POST {gate}/queue` body `{"delete": ["<prompt_id>"]}` (catch/ignore HTTP errors), then proceed to existing DB `cancelled` update. Do not delete the pod on cancel — other queued jobs or idle timer will handle teardown.
- If `provider_job_id == "pod_wake"`: mark job `cancelled` in DB; pod boot continues or stops via lifecycle’s check (if no other H3 jobs queued, `advance_pod_lifecycle` can cancel pending wake intention so pod doesn’t finish a pointless first setup for nothing — or let current setup finish into idle timer; simplest deterministic: lifecycle only auto-deletes when `stage == ready` or idle timeout reached, so cancelling last job during download lets download finish then idle-delete after `idle_seconds` — acceptable and avoids corrupting `.part` files, though downloads resume anyway if you choose to delete immediately).

---

## 10. Auto-provision first time & auto-delete when inactive

### 10.1 Database state — migration v9 `pod_cloud` table (singleton row)

Use a dedicated table (not `settings_kv` JSON blobs) for concurrent-safe atomic updates and clean typed queries. Remember Blood `@derive(sql.Row)` rule: struct fields must match every `SELECT` column list **exactly**.

```sql
CREATE TABLE pod_cloud(
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'idle',
  volume_id TEXT NOT NULL DEFAULT '',
  volume_name TEXT NOT NULL DEFAULT 'flicklong-h3',
  volume_size_gb INTEGER NOT NULL DEFAULT 120,
  data_center TEXT NOT NULL DEFAULT '',
  pod_id TEXT NOT NULL DEFAULT '',
  pod_name TEXT NOT NULL DEFAULT '',
  gpu_id TEXT NOT NULL DEFAULT '',
  gpu_per_hour_cents INTEGER NOT NULL DEFAULT 109,
  pod_token TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  progress INTEGER NOT NULL DEFAULT 0,
  last_activity_ns INTEGER NOT NULL DEFAULT 0,
  last_health_poll_ns INTEGER NOT NULL DEFAULT 0,
  last_hist_poll_ns INTEGER NOT NULL DEFAULT 0,
  idle_seconds INTEGER NOT NULL DEFAULT 300,
  last_family TEXT NOT NULL DEFAULT '',
  files_cache_json TEXT NOT NULL DEFAULT '{}',
  files_cache_ns INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  created_ns INTEGER NOT NULL DEFAULT 0,
  updated_ns INTEGER NOT NULL DEFAULT 0
);
```

`PodCloudRow` with those 25 columns in exact order (including `id`), helper `get_pod_cloud()` returning `q_one` after ensuring singleton row `'default'` exists, and small `UPDATE pod_cloud SET ... WHERE id = 'default'` helpers (update targeted columns rather than rewriting whole row to avoid races between job steps and lifecycle step — better yet, do all pod_state transitions inside **one** lifecycle step per tick or one lock so job step only writes job rows and lifecycle step owns `pod_cloud` writes). **Clean architecture rule:** make `advance_pod_lifecycle(keys)` in `worker_tick` the **sole writer of `pod_cloud`** except idle-seconds setting updates from Settings. Job steps (`step_runpod_pod_gen`) only **read** `pod_cloud` and update their own `generations` rows (and submit `/prompt` once `pod_cloud.status == 'ready'`), while setting a lightweight DB flag `settings_kv` `pod_wake_requested_at` when a H3 job is waiting. That eliminates read-modify-write races on the state row.

### 10.2 `pod_cloud.status` state machine (run inside `advance_pod_lifecycle` every worker tick)

Non-blocking step called every tick from `worker_tick_step` (place **after** `advance_jobs` so job steps observe latest completed state, or before `advance_jobs` so jobs see fresh state — consistent either way if both only do one small step):

States: `idle`, `volume`, `pod`, `booting`, `ready`, `deleting`, `error`.

1. **Inputs checked each tick:**
   - `has_pending_h3`: count of `generations` with `provider = 'runpod_pod'` and (`status = 'queued'` OR (`status = 'running'` AND `provider_job_id` in `('pod_wake', 'pod_download')`)).
   - `active_pod_jobs`: count of `generations` with `provider = 'runpod_pod'` and `status IN ('queued','running')` (covers jobs with real `prompt:` IDs too — server refuses to idle-delete while FLICKLONG has unfinished H3 jobs).
   - RunPod key `keys.runpod_key` non-empty AND `h3_terms_version` accepted in `settings_kv` (lifecycle never creates pods/downloads models without terms acceptance). If key removed while pod running → still delete pod via old key if available or log error in `pod_cloud.detail`.

2. **Transitions (one bounded HTTP action per tick max):**

| Current `status` | Condition / guard | Action (non-blocking, throttled via `last_health_poll_ns`) |
|---|---|---|
| `idle` | `has_pending_h3` (and terms accepted & key set) | Step 1: pick DC & ensure volume (§10.3). On success set `volume_id`, `data_center`, `status = 'pod'`. Any failure sets `status = 'error'`, `error` = message (and resets `has_pending_h3` jobs to `failed` via non-transient error or retries on transient). |
| `volume` (sub-step if split for non-blocking create) | — | If split volume creation into its own row state: `POST /network-volumes` (once!), save `volume_id`, then `status = 'pod'`. Use `status = 'idle'` doing one `ensure_volume_and_dc()` call per tick with state flag `volume_pending` or keep one call (create POST is ≤60s once on first run) — simplest: keep single `ensure_volume_and_dc()` in `idle → pod` transition since it happens once ever; subsequent ticks skip it. |
| `pod` | Throttled/adopt: check existing saved `pod_id` alive via `GET /pods` filtered prefix | Call `ensure_one_pod(keys)`: (a) reconcile pods from `GET /pods` name prefix `flicklong-h3-` and status not `EXITED`/`TERMINATED`; (b) if saved `pod_id` exists in that list → adopt it and keep saved `pod_token`/`url`; (c) else if another existing `flicklong-h3-*` pod is <5 min old and we have its token in `pod_cloud` history — we never store unknown-token tokens, so **delete orphan `flicklong-h3-*` pods we did not create** (`DELETE /v2/pods/{id}`) and create exactly one fresh pod via `create_pod_with_fallbacks` with fresh `FLK_TOKEN`; (d) save `pod_id`, `pod_name`, `pod_token`, `url = https://<id>-8189.proxy.runpod.net`, `gpu_id`, `gpu_per_hour_cents`, `idle_seconds`, set `status = 'booting'`, `last_activity_ns = now_ns()`. Also delete any **extra duplicate `flicklong-h3-*` pods** beyond the chosen one so two machines/crashes never double GPU billing. |
| `booting` | Poll gate `GET <url>/flk/health` every 5 s (skip HTTP call if `now_ns - last_health_poll_ns < 5_000_000_000`) | Update `stage` and `detail`/`percent` from JSON `{gate:"ok", stage, detail, percent}`. If `stage == "ready"` → `status = 'ready'`, `last_activity_ns = now_ns()` (give full idle window after boot completes). If `stage == "error"` → save `detail` to `error`; set `status = 'error'` for jobs to read; schedule pod `DELETE` after short 120 s grace (so error stays inspectable briefly in UI, then GPU stops billing — never leave broken boot GPU billing for hours; gate `FLK_SETUP_LIMIT_SECONDS` also caps stuck boots). If gate unreachable and pod `GET /pods` says pod no longer exists → back to `status = 'pod'` to recreate (max 2 recreations per pending batch then `error`). Also if age > setup limit (3 h) → `DELETE` pod + `status = 'error'`. |
| `ready` | Poll gate `/flk/status` (peek header) every ~15 s for model-switch/lazy download checks; track real work | Check lazy model pack needed by oldest pending job (§6.2): if pack files missing per `/flk/files` (cached 60 s) and `/flk/fetch` not running → `POST /flk/fetch {ids}` (real activity → update `last_activity_ns`). While fetch `state == "running"` → keep `last_activity_ns = now_ns()` (never idle-delete mid-download) and set `detail = "Downloading lazy pack …"`. **Idle check (below).** |
| `deleting` | `DELETE /v2/pods/{id}` result | After issuing delete (or if pod already gone from `GET /pods`), clear `pod_id`, `pod_token`, `url`, set `status = 'idle'`, `stage = 'stopped'`, `detail = 'GPU pod shut down — volume & models kept on RunPod storage'`. If delete HTTP failed transiently, stay `deleting` and retry on next tick (up to backoff) — do not mark idle while pod may still be billing! On 404 from delete treat as already deleted → success to `idle`. |
| `error` | User triggers new H3 job (`has_pending_h3` after last error timestamp) or clicks Retry/Prewarm | Allow transition from `error` back to `pod` (cleaning up broken pod first via `DELETE`) when user explicitly retries (clear `error` only on explicit retry flag so old failed jobs don't immediately loop-reboot pods forever!). Store `error` with clear reason. |

### 10.3 First-time automatic volume + data center selection

`ensure_volume_and_dc()` (runs once when `volume_id` empty in DB):
1. `GET /network-volumes` → look for saved `volume_id` first, else volume named `"flicklong-h3"`. If found:
   - Reuse it; verify `size >= 120` (or leave existing size and use reserve check later). Read its `dataCenter` and `type`.
2. If no volume exists:
   - `GET /catalog/datacenters?include=GPU_AVAILABILITY` → filter `networkVolumeTypes` non-empty and at least one preferred H3 GPU (`L40S` or price-capped fallback GPU ids) has `gpuAvailability` `availability != "NONE"` (must be free **in that DC**, not somewhere else — IV Studio lesson `runpod.js:106` comment).
   - Prefer DCs with `STANDARD` in `networkVolumeTypes` (cheaper $0.09/GB-mo tier if DC offers choice) and rank by number of our H3 fallback GPUs currently free (so future wakes have GPU fallback options in that DC), tie-break by `STANDARD` availability (`runpod.js:140-143`).
   - `POST /network-volumes` body `{"name": "flicklong-h3", "size": <runpod_pod_volume_gb default 120>, "dataCenter": <chosen_dc>}` (omit `type` so DC default tier used — or send `"type": "STANDARD"` only when `"STANDARD"` is in that DC’s `networkVolumeTypes` to guarantee standard price tier!).
3. Save `volume_id`, `data_center = volume.dataCenter`, `volume_size_gb = volume.size`.
   - **Volume is pinned to that data center forever** (`Mounts.network` requires every network volume in same DC — official OpenAPI). All future pods must use `dataCenterIds: [volume.dataCenter]` and choose GPUs free **in that DC**. If chosen GPU out of stock in that DC and no price-capped fallback free there, return a clear non-billing error listing which GPUs ARE free there (IV Studio `pickDataCenter` & `createPod` error wording pattern) — never silently create a second volume in another region without explicit user button (would duplicate 85 GB of weights and double storage cost). Provide optional explicit `"Set up H3 volume in another region"` button in Settings later if needed.

### 10.4 GPU pod creation with price-capped fallback

`create_pod_with_fallbacks(keys, volume)`:
- Fetch live `catalog()` GPU prices (`price.secure` USD/hr — convert to cents int `round(price * 100)` for comparison, keep exact float/string for label). Fallback order:
  - Start with chosen GPU (`GenKeys.runpod_pod_gpu` default `"NVIDIA L40S"`).
  - Append other curated GPUs with **live price ≤ max cap** (`runpod_pod_max_hour_cents` default `120` = $1.20/hr), ordered by **most VRAM first, then cheaper price** (`RunPod.fallbacks` logic — so L40S 48 GB falls back before 4090 24 GB when both ≤ $1.20? At default cap $1.20 L40S $1.09, RTX 6000 Ada $0.99, RTX 5090 $1.19 (32 GB), RTX 4090 $0.89: order L40S → 5090 (32 GB, $1.19 ≤ cap) → 6000 Ada (48 GB should sort before 32 GB — sort by VRAM desc: 48 GB cards L40S → RTX 6000 Ada, then 32 GB 5090, then 24 GB 4090 — exact `runpod.js:229` rule).
- Filter candidates to GPUs reported free in `volume.dataCenter` from `storageCenters()` availability (best effort — still try create and handle 4xx capacity responses).
- Loop candidates: `POST /network-volumes` NOT called here — `POST /pods` with `podBody` from §4.2 (`dataCenterIds: [volume.dataCenter]`, `mounts.network` volume, `ports: ["8189/http"]`, fresh `FLK_TOKEN` 32-char random token generated once for this pod and stored before/atomically with pod creation, `FLK_IDLE_SECONDS` from settings string, `FLK_BUNDLE`).
- Catch `ApiError`: only continue to next GPU if `status` is 400–499 **and** message matches case-insensitive `capacity|available|no (gpu|machine|instance)|stock|resources|insufficient` (`runpod.js:245` regex). Any 401/403 (key/scope problem) or non-capacity 400 (bad schema) **stops immediately and surfaces message** — never retries across GPUs on auth or validation failures.
- If all candidates fail with capacity errors: do **not** create anything else or bill anything; return clean error listing free GPUs in that DC with their live prices (`Free now in US-NC-1: RTX 6000 Ada ($0.99/hr)…`). If FLICKLONG previously set `status = 'pod'` with `creating` saved pod? Only set `status = 'booting'` once `POST /pods` returned an `id` and we saved `pod_id` to DB (`runpod.js` note: creates are never given up halfway — if POST timed out ambiguously, on next tick run `GET /pods` first to check if a pod was actually created before calling POST again — prevents orphan billing pods on slow create responses!). **Important:** reconcile `GET /pods` at the start of every `status == 'pod'` tick before issuing a new `POST /pods` so a timeout on POST never spawns duplicates.

### 10.5 Idle auto-delete — two independent layers

#### Layer A (primary): server-side idle teardown in FLICKLONG Blood `advance_pod_lifecycle`

Runs every 1.5 s tick on FLICKLONG server using saved `runpod_key` on server (never depends on key inside pod). When `pod_cloud.status == "ready"`:
- Compute `busy`:
  - Any `generations` with `provider = 'runpod_pod'` and `status IN ('queued', 'running')`? → busy.
  - Gate `/flk/fetch` (or cached `files`/status info) reports `state == "running"` download? → busy (and refresh `last_activity_ns`).
  - Gate `/flk/status` (peek header — does NOT touch gate `last_seen`) reports ComfyUI `queue_running` or `queue_pending` non-empty? → busy (refresh `last_activity_ns`).
  - `now_ns - pod_cloud.last_activity_ns < idle_seconds * 1_000_000_000`? → still within idle window → show countdown on UI card, not busy.
- What updates `last_activity_ns` (and **what must not**):
  - **Resets timer:** submitting a prompt (`POST /prompt`), ComfyUI `/queue` showing running/pending work, model download running/progressing, explicit user `"Pre-warm"` / `"Keep awake"` action (optional 15-min pin toggle — off by default), or a real user generation dispatched to pod.
  - **NEVER resets timer:** `GET /flk/health`, `GET /flk/status` with `X-FLK-Peek: 1`, `GET /object_info` with `X-FLK-Peek: 1`, UI opening pod status card, listing volumes/pods via RunPod REST API, `GET /pods` reconcile sweeps. (Directly ports IV Studio’s `X-IV-Peek` fix from issue `#111` — background refreshes must not keep GPU alive.)
- When NOT busy AND `now - last_activity_ns >= idle_seconds` → transition `pod_cloud.status = 'deleting'` and issue **`http.ClientRequest.delete("https://api.runpod.io/v2/pods/" + pod_id)` with `.with_bearer(runpod_key)`** (60 s timeout). On 2xx or 404 → clear `pod_id`/`url`/`pod_token`, `status = 'idle'`, record `last_stopped_ns` for UI card. On other error → stay `deleting` and retry next tick (with backoff 10 s) until confirmed gone via `GET /pods`. **Never `stop` pod.**
- Result: GPU and container disk billing stops completely within ~idle timeout (e.g. 5 min after last render/download). Models remain on `/workspace/models` and next job auto-creates a fresh pod with zero model re-download (2–5 min warm wake).

#### Layer B (backstop): gate `idle_watch` inside pod — covers FLICKLONG server down / laptop off

Even if FLICKLONG’s server process stops or crashes (so Layer A isn’t running), pod must not bill forever. Port `gate.py:280-304` `idle_watch` running every 30 s inside gate:
- Track in-pod `last_seen` updated only by token-authed requests without `X-FLK-Peek: 1` and by active `/flk/fetch` download progress callbacks (never `/flk/health` — handled before `allowed()` and before `last_seen` update).
- If boot `stage` not in `("ready", "error")`: only self-delete once `time.time() - started > FLK_SETUP_LIMIT_SECONDS` (3 h fuse for stuck install/download). (Download progress updates `last_seen` but we use explicit setup cap so pathological stalled transfer can’t bill forever.)
- If `stage` in `("ready", "error")`: skip if `time.time() - last_seen < FLK_IDLE_SECONDS` or `/flk/fetch` state is `"running"`. Query loopback `http://127.0.0.1:8188/queue` (3 s timeout) — skip if `queue_running` or `queue_pending` non-empty. If `/queue` connection fails repeatedly (ComfyUI crashed) → allow self-delete after idle window so broken ComfyUI pod cleans itself up.
- `delete_self()` order (same 3-step fallback as `gate.py:249-277`): `runpodctl remove pod <RUNPOD_POD_ID>` (60 s subprocess timeout) → `DELETE https://api.runpod.io/v2/pods/<RUNPOD_POD_ID>` with `RUNPOD_API_KEY` env if present → GraphQL `mutation { podTerminate(input: {podId: "<id>"}) }` fallback. (RunPod injects `RUNPOD_POD_ID` and `RUNPOD_API_KEY` on RunPod pods as IV Studio relies on; we do NOT pass master key explicitly in `podBody.env` — Layer A on our server already guarantees deletion using our stored key in the normal case, and Layer B covers server-down via RunPod’s injected environment when available.)
- **Startup reconciliation & orphan reaper (server):** on server startup (`run_migrations()` then ensure `pod_cloud` singleton row) and periodically (every ~60 s on `idle`/`ready` ticks — cheap `GET /pods` once per minute, peek-only, never keeps pod awake):
  - List all RunPod pods with name prefix `flicklong-h3-` and status not `EXITED`/`TERMINATED`.
  - If `pod_cloud.status == 'idle'` (we think no pod exists) but RunPod lists `flicklong-h3-*` pods running (orphan from server crash before gate timer or older version): either adopt one with matching known token (if `pod_token` matches saved one and gate `/flk/health` responds) or **delete them via `DELETE /v2/pods/{id}`** so orphan pods never sit billing unnoticed. Prefer deleting unknown orphans when `status == 'idle'` — models are on volume so a fresh pod later is cheap (2–5 min).
  - If more than 1 `flicklong-h3-*` pod running in `ready` state: keep `pod_cloud.pod_id` one, `DELETE` all extras immediately.

### 10.6 Manual controls & network volume lifecycle

- **Shut down pod now** button (`POST /api/v1/pod/shutdown`): sets `status = 'deleting'` and calls `DELETE /v2/pods/{id}` immediately (even if busy — UI asks confirm if jobs are actively rendering). Volume untouched.
- **Pre-warm pod** button (`POST /api/v1/pod/wake`): sets `pod_wake_requested_at` so `has_pending_h3` includes manual prewarm intent for next `idle_seconds` window (or prewarms without pinning — simplest: sets a `prewarm_until_ns = now + 15 min` one-time field/flag or creates one dummy preview? Cleanest: prewarm starts pod boot and resets `last_activity_ns`; user knows pod will idle-delete 5 min after ready unless jobs run — show hint `"Pod pre-warmed — shuts down after <idle> min without jobs"`). Keep prewarm state simple: `settings_kv` `pod_manual_wake_until` timestamp in ns so lifecycle treats `now < prewarm_until` as `has_pending_h3` for wake purposes only (not active job busy for idle beyond window).
- **Network volume persistence & manual deletion:**
  - Idle shutdown and pod termination **never** delete or shrink network volume. Render outputs on FLICKLONG already live locally in `data/media/`, so local projects, storyboards, takes and timeline keep working forever after pod is deleted.
  - Remind user in Pod card and Settings: `Volume storage (<120 GB>) is kept on RunPod (~$X/month) so models stay cached for fast 2–5 min wakes.` Include a separate danger-zone **Delete H3 network volume** button that (1) checks no H3 jobs active, (2) shuts down any running H3 pods first and waits for `GET /pods` to show none, (3) requires typing `flicklong-h3` in confirm box, (4) calls `DELETE /v2/network-volumes/{id}` and clears `volume_id` from `pod_cloud` so next setup starts fresh. Also caution that deleting volume on RunPod’s website manually works too (volume bills until deleted).

---

## 11. FLICKLONG code integration map

### 11.1 New files to create

| Path | Contents |
|---|---|
| `server/pod_cloud/pod_boot.py` | Stdlib-only boot script: starts gate on `8189` immediately, apt ffmpeg/unzip/libgl1/libglib2.0-0, venv + torch cu128 + ComfyUI `v0.44.1` + `ComfyUI-VideoHelperSuite` pinned commit on volume under `/workspace/flicklong` with `stamp` & `install.lock`, core model fetch (39.71 GB set) via `h3_download`, launches ComfyUI on `127.0.0.1:8188` with volume input/output & `extra_model_paths.yaml`, writes `/tmp/flk-status.json` stages. |
| `server/pod_cloud/gate.py` | aiohttp gate on `0.0.0.0:8189`: token auth (`FLK_TOKEN`), `X-FLK-Peek: 1` handling, `/flk/health`, `/flk/status`, `/flk/fetch` (POST/GET), `/flk/files`, reverse HTTP proxy to `127.0.0.1:8188` (headers stripped, `Range` passthrough, 64 KiB chunks, **no WebSocket proxy**), `idle_watch` (30 s loop) + `delete_self` backstop. |
| `server/pod_cloud/h3_download.py` | Multi-range downloader (16 threads × 16 MiB chunks, sequential files), `.part` + `.part.json` atomic resume manifest, free-space pre-check, SHA-256 verify + `.sha256` sidecar, atomic `os.replace`, ENOSPC(28)/EDQUOT(122) detection. |
| `server/pod_cloud/cloud.json` | Pinned ComfyUI `v0.44.1` repo/tag, torch packages `["torch==2.11.0","torchvision==0.26.0","torchaudio==2.11.0"]` index `https://download.pytorch.org/whl/cu128`, `VideoHelperSuite` git/commit, model manifest entries (`id`, `label`, `match`, `folder`, `url`, `size`, `sha256`, `pack` group: `"core"` vs `"lazy:<name>"`). |
| `server/pod_cloud/extra_model_paths.yaml` | YAML from §5.2 (`base_path: /workspace/models`). |
| `server/gen_runpod_pod.blood` | Pure & impure backend module in `namespace server`: RunPod REST v2 helpers (`runpod_v2_get/post/patch/delete` with timeouts & list normalization), DC/GPU catalog & price-cap fallback (`runpod_pod_fallback_order`), `pod_cloud` row get/update helpers, pure `PodCloudRow` queries, `advance_pod_lifecycle(keys)` non-blocking state machine, ComfyUI pod client (`pod_http_get`, `pod_http_json`, `pod_upload_image`, `pod_download_output`), pure graph builders (`build_h3_still_graph`, `build_h3_image_graph`, `build_h3_video_graph` — pure JSON string builders like `build_public_image_input` so unit tests need zero DB/network!), pure helpers (`h3_frames_for_seconds`, `h3_dims_mp32`, `h3_duration_from_graph_seconds`). |
| `server/pod_api.blood` | Route dispatcher `dispatch_pod_ext(rid, mut req)` for rids **460–466** (see §11.4). |

### 11.2 `GenKeys` & Settings additions (`server/gen_providers.blood`)

Add fields **with defaults** to `GenKeys` so existing `settings_kv` `gen_keys` JSON decodes cleanly without migration of that JSON:
- `hf_token: str = ""` (optional — public H3 weights don’t need it)
- `runpod_pod_gpu: str = "NVIDIA L40S"`
- `runpod_pod_idle_seconds: i64 = 300`
- `runpod_pod_max_hour_cents: i64 = 120` ($1.20/hr price cap for GPU fallback)
- `runpod_pod_volume_gb: i64 = 120`
- `runpod_pod_enabled: bool = true` (when false, H3 pod models hidden or marked disabled; controls whether `runpod_pod` is a selectable provider)

Mirror safe non-secret fields into `PublicSettings` and `SettingsPatchBody` (`hf_token` write-only with mask like other keys) and update `public_settings_view()` and `update_settings_patch()`. In Settings UI explain RunPod API key needs **Pods Read/Write & Volumes Read/Write** permissions for H3 Pod mode.

Also store H3 licence acceptance in `settings_kv` keys `h3_terms_version` (`"2026-11-10"` once accepted) — separate from API keys so `clear_keys` doesn’t reset it (user shouldn’t have to re-accept terms just because they rotated an API key; provide explicit reset only in settings advanced).

### 11.3 `models_catalog()` additions & `step_one_generation` / validation routing

In `gen_providers.blood` `models_catalog()` append when `runpod_pod_enabled` (or always list them with `available` reflecting setup state):
- Keep RunPod Public Endpoints models untouched for users who want per-image public API pricing.
- Add:
  - `id: "h3-image"`, `label: "MiniMax H3 Image (RunPod Pod · auto start/stop)"`, `provider: "runpod_pod"`, `kind: "frame"`, `max_identity_refs: 16`, `supports_t2i: true`, `supports_edit: true`, `supports_negative: false` (uses `ConditioningZeroOut`, no negative input), `supports_seed: true`, `supports_resolution: false` (uses MP 4 default — UI resolution dropdown stays 1K or hides when `supports_resolution` false; width/height come from aspect table), `available: k.runpod_key.len() > 0`, `price_detail` set dynamically from cached live GPU price if known (`"$1.09/hr pod GPU · est ~$0.02–$0.08/4MP image while running"`), `note` explaining auto pod start on first run and auto-delete after idle timeout, first setup downloads 22 GB extra image model lazily (or core still works immediately).
  - `id: "h3-still"`, `label: "MiniMax H3 Still · video look (RunPod Pod)"`, `provider: "runpod_pod"`, `kind: "frame"`, `max_identity_refs: 0`, `supports_t2i: true`, `supports_edit: false`, `supports_negative: false`, `available: k.runpod_key.len() > 0`, note: no extra model download beyond core H3 weights; subject to H3 video licence territory terms.
  - `id: "h3-video"`, `label: "MiniMax H3 Video (RunPod Pod · auto start/stop)"`, `provider: "runpod_pod"`, `kind: "video"`, `max_identity_refs: 1` (start frame I2V), `supports_start_frame: true`, `supports_negative: false`, `supports_seed: true`, `available: k.runpod_key.len() > 0`, `price_detail` = `"$<gpu>/hr pod GPU (billed while pod is up) · auto-stops after <idle> min idle"`.
  - (Phase 2: `id: "h3-ref-video"`, `kind: "video"`, `max_identity_refs` = image ref limit verified on live pod `GET /object_info` — template exposes `ref_image_0..8` (9 slots), reconcile with any convenience node cap before setting — triggers lazy `ref2va` download.)

In `stage_items_full` validation:
- Current `provider` checks: allow `provider == "runpod_pod"` (add to allowed set alongside `"local"` and `"runpod"`; the catalog loop checks `m.provider == provider` and `m.available` and `m.kind` match — for video kind `h3-video` must be `kind: "video"` in catalog so `model_kind_mismatch` check passes naturally).
- Add `runpod_pod` to `step_one_generation` dispatch branch (`g.provider == "runpod_pod"` → `step_runpod_pod_gen(g)`), `is_transient_gen_err` non-transient codes (`h3_terms_required`, `h3_graph_rejected`, `h3_render_error`, `h3_volume_full`, `model_kind_mismatch`, `image_provider_retired`), and `cancel_generation_full` branch for pod `/interrupt` + `/queue delete`.

In `costLabel` / `estimateModelCostMicros` (JS `cv_image_studio.js` & `cv_util.js`):
- For `provider === "runpod_pod"`, **do not return `'Free'`** (would violate cost honesty — pod costs $/hr!). Give `ModelInfoView` a field or reuse `price_detail` + `cost_usd_micros` as **estimated per-render micro-USD** computed from cached live GPU price × typical render seconds estimate (label with `~` and `/hr` context): cleanest UI format is a separate helper branch in `modelCostRangeLabel` and Run pill formatter: if `m.provider === 'runpod_pod'` return `m.price_detail` short form like `'$1.09/hr pod'` (or `'~$0.04 · $1.09/hr pod'`), so model dropdown shows both hourly pod price and estimated per-job GPU cost, and Run pill shows `~$0.04 ↑` with subtitle/tooltip `GPU estimated while running · pod $1.09/hr (auto-shutdown after 5 min idle)`. Update approval modal cost labels too (`views_chat.js` / `sb_stage.js` use `price_detail` or helper so they never print `$0.00` or `Free` for `runpod_pod`).

### 11.4 Routes & worker tick

Register in `api.blood` `routes()` and dispatch via `api_ext.blood` branch `if rid >= 460 && rid < 470 { return dispatch_pod_ext(rid, mut req) ... }` (check existing `route_ext` dispatch order: `if rid >= 440` currently routes all ≥440 to `dispatch_images_ext` — **update that condition to `rid >= 440 && rid < 460`** so 460+ reaches `dispatch_pod_ext`! Important catch so pod routes don’t fall into image dispatcher’s 404!).

Routes to add:
- `b.add(.Get, "/api/v1/pod/status", 460)?` → reads **only DB `pod_cloud` row** (+ `h3_terms` accepted flag & settings idle/gpu values) → instant JSON `{status, stage, detail, progress, pod_id, gpu_id, gpu_per_hour_cents, volume_size_gb, idle_seconds, last_activity_ns, error, terms_accepted}` — UI can poll this every 2–3 s with zero external RunPod calls and zero effect on pod idle timer.
- `b.add(.Post, "/api/v1/pod/shutdown", 461)?` → requests immediate pod termination (set `status = 'deleting'` in DB; worker executes delete or execute inline one DELETE call via `http.Client` since route already has `http.Client` in layer — route inline `runpod_v2_delete_pod` then mark `idle` on 2xx/404).
- `b.add(.Post, "/api/v1/pod/wake", 462)?` → sets `settings_kv` `pod_manual_wake_until` (`now_ns + 10*60*1e9`) so lifecycle wakes pod without any generation job queued.
- `b.add(.Post, "/api/v1/pod/terms", 463)?` → `{accepted: bool}`; only accept `accepted == true` (declining stores nothing/blocks) after UI shows terms text; stores version `"2026-11-10"` in `settings_kv`; returns updated `pod/status` view.
- `b.add(.Post, "/api/v1/pod/settings", 464)?` → `{idle_seconds, gpu_id, max_hour_cents}` validated (`idle_seconds` in `[60, 3600]` recommended; allow 180/300/600/1200 presets) updating `GenKeys` via `save_gen_keys` and `pod_cloud.idle_seconds` in DB.
- `b.add(.Post, "/api/v1/pod/volume/delete", 465)?` → explicit confirmed `{confirm_name: "flicklong-h3"}` flow: refuse if active H3 jobs; delete any running `flicklong-h3-*` pods first and return `{deleting_pods: true}` if pods were just terminated (client retries after a few seconds once pods gone), else `DELETE /network-volumes/{id}` and reset `volume_id`/`volume_size_gb` in `pod_cloud`.

`worker_tick.blood` (`worker_tick_step`):
- Add `advance_pod_lifecycle(keys)` after `advance_jobs("", 2)` (load keys inside try block with `sql.Db` scope — inside existing `provide { sql.sqlite.Open(db_path, .{}) }` block add `let _ = advance_pod_lifecycle_safe() catch { _ => () }` with internal `try/catch` so pod API hiccups never crash tick loop or starve `advance_exports`/`advance_agent_messages`).

### 11.5 UI integration summary (`server/web_static/`)

- **Model dropdowns & Run cost:** H3 Pod models appear in frame (`h3-image`, `h3-still`) and video (`h3-video`) dropdowns via existing `modelOptionsHtmlRich` / `modelOptionsHtml` — add `runpod_pod` branch to cost label helpers (`cv_image_studio.js` `estimateModelCostMicros`/`modelCostRangeLabel`/`formatUsdMicros` — don't let `provider === 'local'` or `cost_usd_micros === 0` show `Free` for `runpod_pod`) and `cv_util.js` `modelOptionsHtml` & `pickModel` (only default to H3 pod if user sets `default_provider` to `"runpod_pod"` — otherwise keep current default `black-forest-labs-flux-1-schnell` for public images and add `h3-video` as option in video dropdowns).
- **Terms modal on first H3 use:** if `pod/status` `terms_accepted == false` and user clicks Run with an H3 model (or toggles Pod card "Set up MiniMax H3 Pod"), open self-contained light modal (`cs-` classes matching unified light theme) showing: MiniMax H3 licence link, summary bullets (excluded territories **EU, UK, South Korea, USA** for video weights & `h3-still`; commercial >$20M revenue note; `"MiniMax H3"` UI attribution), separate note/checkbox for `MiniMax-H3-Image Community License` when `h3-image` chosen, and confirm button `I agree to the MiniMax H3 terms` → `POST /api/v1/pod/terms` → proceeds to run.
- **Pod status card / banner:** on Scene Canvas (collapsible pill near filter bar or top of Pod settings) and a card in Settings → Providers: shows live `GET /api/v1/pod/status` every 3 s (DB-only read):
  - `Idle — pod off` (`Storage kept on RunPod (<size> GB volume)`) + `Pre-warm pod` button.
  - `Starting GPU pod…` / `Installing ComfyUI (first time only)…` / `Downloading H3 models: 42%` (`bytesDone`/`bytesTotal` GB & speed MB/s from `detail`) — during these stages running H3 placeholder cards also show this text on canvas instead of generic `Generation running` (read `pod_status.detail` from app poll state).
  - `GPU pod ready · NVIDIA L40S · $1.09/hr` + live **Idle shutdown in `m:ss`** countdown computed client-side from `last_activity_ns` (convert ns → ms carefully: `(last_activity_ns / 1e6)` with Number precision — ns since epoch is ~1.7e18 which exceeds JS `Number.MAX_SAFE_INTEGER` (9e15)! **Important precision gotcha:** divide ns by 1e9 in Blood and send integer **Unix seconds `last_activity_unix_s`** and `now_unix_s` in JSON so JS never loses precision on `Number`!). Countdown uses `server_now_unix_s - last_activity_unix_s` offset against browser clock so client clock skew doesn't make countdown negative.
  - Buttons: `Shut down pod now` (`POST /pod/shutdown`), idle timeout select (`3 min / 5 min / 10 min / 20 min` → `POST /pod/settings`), and in Settings danger zone `Delete H3 network volume…`.
- **Card cost label for running H3 pod jobs:** since pod is hourly billed, card Run pill on staged H3 jobs shows `● <est GPU $> ↑` and node subtitle or tooltip shows `MiniMax H3 · RunPod Pod (<idle> min idle auto-stop)`.

---

## 12. Security & failure-mode hardening (improvements over baseline)

| Risk / failure | Mitigation built into this design |
|---|---|
| Stranger submits jobs to open ComfyUI pod | ComfyUI on `127.0.0.1:8188` only; public port `8189` gate requires 24-byte random `FLK_TOKEN` Bearer; token never in URL query; gate strips `Authorization` header before forwarding upstream. |
| RunPod master API key leaked inside pod | Never put master `runpod_key` in pod `env` (`env` holds only `FLK_TOKEN`, idle config, bundle, optional `HF_TOKEN`). Server-side Layer A idle deletion uses server-held key. Gate `delete_self` backstop uses RunPod-injected env/`runpodctl` only if present (no explicit master key passed). |
| Hung RunPod API call stalls `worker_tick` | Every Blood HTTP call sets explicit `ClientTimeout` (30 s GET, 60 s create/delete); `advance_pod_lifecycle` wrapped in `try/catch` so errors logged into `pod_cloud.error` without throwing out of `worker_tick`. |
| Two H3 jobs start two pods at once | Single `pod_cloud` singleton row owned by one lifecycle step per tick + reconcile `GET /pods` before every `POST /pods` (handles POST timeout ambiguity) + DB `install.lock` on volume as third guard. Extra `flicklong-h3-*` pods found by reaper are deleted. |
| User closes laptop / stops FLICKLONG server | Layer A stops running so gate’s own Layer B `idle_watch` on the pod still self-deletes after `FLK_IDLE_SECONDS` once `/queue` empty and downloads done (plus 3 h `SETUP_LIMIT` cap if still booting). Volume stays safe. |
| Downloaded file corrupted / pod deleted mid-file | `.part` preallocated on network volume with `.part.json` done-piece index + atomic renames; resume only pieces not yet done; mandatory SHA-256 verify before rename; mismatch deletes `.part` and retries cleanly. `.sha256` sidecar avoids rehashing 21 GB every boot. |
| RunPod volume full (ENOSPC / EDQUOT quota) | Upfront `shutil.disk_usage` pre-check with 15 GB reserve; gate detects errno 28 & 122 and regex quota text → `volume_full` structured status → Blood marks job non-transient failure `h3_volume_full` with message showing volume GB and free GB and UI `Grow volume` button. |
| GPU model OOM when switching H3 Image ↔ H3 video | Serialize to 1 in-flight H3 prompt per pod and call `POST /free {unload_models:true, free_memory:true}` on model-family switch (`last_family` tracked). Prefer L40S/RTX 6000 48 GB. |
| Job lost because pod died mid-render | All finished outputs are saved locally to `data/media/` at completion so pod deletion never breaks UI. In-flight job whose pod died fails cleanly with `"GPU pod terminated mid-render"` + one-click Retry that wakes fresh pod (2–5 min, models cached on volume) — no silent double GPU charge. Never auto-resubmit `/prompt` after ambiguous submit timeout. |
| Wrong model filename case on Linux | Use exact strings from §6.1 tables (`Minimax H3/...` for diffusion unets, `MiniMax H3/Turbo/...` for DMAD LoRA, root filename for H3 Image unet, forward `/` slashes everywhere). Verify once after boot via gate `/object_info` (peek header) and auto-correct loader names from `/object_info` dropdown lists by basename match (IV Studio `modelFileMap` `setup.js:65-72` technique — belt-and-suspenders if a user ever moves a file!). |
| Hourly pod cost shown as `Free` or `$0.00` | Dedicated `runpod_pod` label format (`$X.XX/hr pod` + est GPU cost) in all dropdowns, Run pills, approval modals and takes. |

---

## 13. Testing & staged rollout plan

### 13.1 Offline tests (run without RunPod account or GPU spend)

1. **Pure Blood unit tests (`server/pod_h3_tests.blood` — new native test file):**
   - `h3_frames_for_seconds` table matches §8.3 (`5 → 124`, `3 → 73`, `8 → 192`); dims all multiples of 32; 4 MP table matches §8.2.
   - Graph builders return valid JSON (`jdec` / `std.json.format_pretty` check): parse graph object and assert `UNETLoader`/`LoraLoaderModelOnly`/`MiniMaxH3ImageToVideo`/`MiniMaxH3ImageConditioning`/`KSampler`/`VHS_VideoCombine` nodes have exact expected `inputs` links (`[node_id_str, slot_int]`) and model strings with exact case & forward slashes, no backslashes anywhere in filename strings. `h3-image` edit graph with 16 refs has `images.image_1..images.image_16` and 17th ref capped/rejected cleanly.
   - `runpod_pod` model catalog entries have `provider == "runpod_pod"` and cost helpers never return `Free`.
   - Volume/pods list normalizer handles bare JSON array and `{pods:[...]}` / `{networkVolumes:[...]}` / `{items:[...]}` shapes (pure string decode).
2. **Stubbed HTTP lifecycle tests (`http.Client.Stub` + `http.ClientStubCtrl` — exact pattern already proven in `server/image_studio_tests.blood`):**
   - Stub RunPod v2 endpoints: `GET /v2/network-volumes` (initially `[]`, then after POST returns created volume — `ClientStubCtrl` static routes return same body per call, so design stub bodies or state transitions that work with static replies, or test state machine steps that tolerate `GET` returning the volume list containing created volume after switching a stub route via `http.ClientStubCtrl.clear_routes()` + re-register between steps!). Verify `clear_routes()` + re-`on()` works in tests (methods exist on `ClientStubCtrl`: `clear_routes()`, `on(...)`, `on_bytes(...)` — confirmed via `blood show` earlier).
   - Assert `POST /network-volumes` request body has exactly `{name, size, dataCenter}` and `dataCenter` string; `POST /pods` body contains `mounts.network[0].volumeId`, `path`, `ports: ["8189/http"]`, `gpu.minCudaVersion`, `cloud: "SECURE"`, and **none** of forbidden v1 keys or `mounts.persistent`.
   - Stub pod create 4xx capacity error on L40S → next fallback GPU tried; stub 401/403 → aborts immediately without trying other GPUs; stub GPU price cap prevents falling back to pricier A100.
   - Stub gate `/flk/health` `stage` sequence `installing` → `models` → `ready`: advance worker ticks and verify H3 generation moves from `pod_wake` to `prompt:<id>` only when ready, `/prompt` body posted once (assert `request_count` for `/prompt` equals 1 even if multiple ticks run!), `/history` `execution_error` marks gen `failed` with node_type message, `/history` `success` with `outputs.save.images` and `outputs.save.gifs` `.mp4` triggers local download stub (`/view` bytes = real PNG fixture / tiny MP4 fixture) and `finalize_gen_success` writes take `asset_path` `.png` or `.mp4` with file existing on disk.
   - **Idle deletion tests (with mocked clock or short `idle_seconds = 2` and controlled timestamps in `pod_cloud` row):**
     - Health/status polls with `X-FLK-Peek` do NOT update `last_activity_ns`.
     - Idle timeout reached with no jobs → `DELETE /v2/pods/<id>` called (`ClientStubCtrl.requests()` contains DELETE to exact pod URL) and volume `DELETE` never called; next H3 job after idle deletion creates new pod from same `volume_id` without `POST /network-volumes` again.
     - Active download (`/flk/fetch` running) or non-empty ComfyUI queue blocks idle deletion indefinitely even past idle timeout.
3. **Python downloader unit tests (`python3` on this machine):**
   - Run local `http.server.ThreadingHTTPServer` with custom `Range` handler serving a random 40 MB fixture file, throttle/kill mid-download → delete `.part.json` subset or kill thread after partial pieces → run fetch again and assert it resumes (server counts bytes served on 2nd run << full size, or `.part.json` done indices skipped), SHA-256 matches manifest, `.part` renamed atomically, `.sha256` sidecar written, second run skips download (`0` bytes requested).
   - Corrupt SHA test → refuses to rename `.part` to `dest` and deletes `.part`.

### 13.2 Live browser E2E (isolated server + isolated DB, no real RunPod key required for UI tests)

Run on isolated `FLICK_PORT` (e.g. 8145) with `FLICK_DB_PATH` in `/tmp` and `server` symlink + temp `data` symlink per `AGENTS.md` verification rules:
- Playwright via `playwright-core` (`createRequire('/home/techlit/PROJECTS/AI-Movie-Studio/package.json')('playwright-core')`) + cached `~/.cache/ms-playwright/*/chrome-linux/headless_shell` with `--no-sandbox`.
- Verify Settings RunPod key UI note & H3 Pod settings card renders in unified light theme; H3 terms modal appears on first Run with H3 model and blocks Run until accepted (`POST /pod/terms`); H3 pod models appear in image & video dropdowns with `$…/hr pod` price labels (not `Free`); pod status banner polls `/api/v1/pod/status` and shows stages & idle countdown; `Shut down pod now` calls route and updates card; zero `pageerror`s. Mock `/api/v1/pod/status` via Playwright `page.route` to exercise `booting` / `models` progress and `ready` countdown states visually and screenshot them.

### 13.3 Live RunPod smoke test (run only with user’s RunPod API key — real charges apply)

Use a dedicated test RunPod key with Pods & Volumes Read/Write scopes and a funded test balance (~$5–$10 enough for one L40S hour and volume setup). Run against isolated `FLICK_DB_PATH` in `/tmp` first:

1. **Terms gate check:** try staging `h3-video` before terms accepted → fails cleanly `400 h3_terms_required`, **no pod or volume created** (verify `GET /network-volumes` and `GET /pods` via curl show nothing).
2. **First auto-provision:** accept H3 terms, stage one `h3-still` (core weights only, no 22 GB H3 Image pack needed) or `h3-video` prompt with short idle setting (`180` s):
   - Watch `GET /api/v1/pod/status` progress through `volume → pod → booting (installing → models) → ready`.
   - Confirm on RunPod console: exactly **one** volume `flicklong-h3` (120 GB) and **one** pod `flicklong-h3-*` in same DC with volume mounted at `/workspace` and only port `8189` public.
   - Confirm a second H3 job submitted **during first model download** attaches to the **same** pod (no second pod created).
3. **Image & video generation from pod:** verify `h3-image` (also downloads lazy 22.15 GB `h3image`+`h3image_vae` once and reports progress) produces a valid 4 MP image saved locally in `data/media/` and shown in canvas `<img>` (`naturalWidth > 0`); verify `h3-video` 5s clip produces an H.264 MP4 with audio stream (`ffprobe` check `codec_type=audio` and `video`) playable in Large Shot / Lightbox and saved in `data/media/`.
4. **Idle auto-delete verification:** after all H3 jobs succeed and downloads finished, do not click anything on pod card (and verify background UI polling does not reset `last_activity_ns`); after `idle_seconds` confirm `GET /pods` shows pod gone (`status` EXITED/TERMINATED or absent) and `GET /network-volumes` still shows `flicklong-h3` with all files (check via next wake or gate `/flk/files`).
5. **Warm wake test:** run another H3 prompt → new pod auto-created on existing volume → reaches `ready` within target **2–5 minutes** with **zero** model download stage bytes.
6. **Backend-down backstop test:** with pod `ready` and idle, kill the FLICKLONG server process completely (`kill -9 <pid>`) and wait > idle timeout + 30 s → confirm gate’s `idle_watch` self-deleted the pod on RunPod console while volume remains. Restart FLICKLONG server → `pod_cloud` reconciles cleanly to `idle` with volume info intact (and orphan reaper removes nothing extra).
7. **Mid-download pod termination resume test:** during first big model download, delete pod manually via RunPod REST `DELETE /pods/{id}` (simulating crash/cost stop); next H3 job auto-creates new pod and `.part.json` resumes remaining pieces (check status log or volume bytes jumped rather than restarting file from 0) and SHA-256 passes.

Clean up after smoke test when done testing: call `Shut down pod` and use **Delete H3 network volume** button to stop the monthly volume storage charge.

---

## 14. Sequenced implementation plan (build order & migration summary)

Build in four vertical slices, each verified end to end before moving on. **No parallel `Edit` on `.blood` files while running `blood build` / `check` / `test`** (Blood build snapshots sources at start — see `AGENTS.md`), and run Blood finish gates after each slice.

### Slice 1 — RunPod v2 client, volume layout & pod lifecycle (foundation)
- Migration v9 (`schema.blood`): `pod_cloud` (25 columns) + `pod_workflows` (17 columns, schema created now so later slices only add queries — `PodWorkflowRow` defined when used or defined now with exact 17-column SELECT helpers to avoid dead unwired exports failing `blood lint` — add `pod_workflows` table in v9 and row struct only in Slice 4 if lint flags unwired structs; for `pod_cloud` define `PodCloudRow` in Slice 1).
- `server/pod_cloud/` bundle files (`pod_boot.py`, `gate.py`, `h3_download.py`, `cloud.json`, `extra_model_paths.yaml` full mapping) and `gen_runpod_pod.blood` RunPod v2 client + `advance_pod_lifecycle` non-blocking state machine (server-side idle `DELETE` + gate backstop).
- `pod_api.blood` routes 460–465 (`status`, `shutdown`, `wake`, `terms`, `settings`, `volume/delete`) + narrow `api_ext.blood` condition to `rid >= 440 && rid < 460`.
- `worker_tick.blood` invokes `advance_pod_lifecycle` wrapped in `try/catch`.
- Verify Slice 1 with stubbed native tests: volume created once, pod created once, idle `DELETE` fires and volume kept, terms gate blocks provisioning until accepted.

### Slice 2 — Built-in MiniMax H3 models end to end
- Add `h3-image`, `h3-still`, `h3-video` to `models_catalog()` (`provider: "runpod_pod"`); allow `runpod_pod` in `stage_items_full` validation and dispatch in `step_one_generation` and `cancel_generation_full`; add `duration_s` to `StageItemIn`.
- Pure H3 graph builders (§8) + reference upload (`/upload/image`) + lazy pack preflight via `/flk/fetch` + output download (`images` and `gifs` `.mp4`) → local `data/media/` → `finalize_gen_success`.
- Unified light-theme Pod status card + H3 terms modal + `$…/hr pod` cost labels in dropdowns (never `Free`).
- Verify Slice 2 offline with stubbed `/prompt` + `/history` + `/view` native tests and isolated browser E2E.

### Slice 3 — Live RunPod smoke verification (with user key, cost-capped)
- Run the staged live checklist in §14 (formerly §13 live section) on user's RunPod account in isolated DB: first setup, mid-download pod kill & resume, image & video render, idle auto-delete, 2–5 min warm wake, and backend-process-killed gate backstop. Only proceed to custom workflows once pod lifecycle is proven rock-solid against real RunPod billing behavior.

### Slice 4 — Custom ComfyUI workflow import & Workflow Library (§15, §16)
- `server/pod_cloud/pod_graph_tool.py` (analyze + token template renderer + model extractor), `pack_index.json` (15 non-bundled packs / 39 classes from IV Studio manifest), `model_registry.json` (92 manifest + 17 cloud model entries with URLs/SHA-256/gated flags), and Python unit tests for them.
- Gate `/flk/prepare` additive pack convergence + supervisor ComfyUI restart on pack change, `/flk/files` loader paths, and chunked raw-byte `/flk/upload-model` (16 MiB chunks) for user LoRAs/weights + `filename_aliases` remap.
- `pod_workflows` CRUD routes (rids 466–470), `models_catalog()` dynamic merge of `pod_workflows` rows as `podwf_<id>` models, unified `ResolvedPodSpec` executor shared with H3 profiles, `param_overrides_json` on `StageItemIn`, and Import modal / Workflow library UI integrated into `#cv-imgpanel` and model dropdowns.
- Update LLM agent model prompt list (from `gap-openrouter-agent.md` G11) so agent can call custom workflow IDs too.
- Run full gates: `blood test`, `blood check .`, `blood lint .` (exit 0), `blood build server.main -o bin/flicklong-server`, Python `pod_graph_tool.py` tests, and isolated Chromium E2E.

---

## 15. Seamless FLICKLONG integration (one pipeline, not a separate pod app)

The goal is that a FLICKLONG user **never thinks about managing a pod** to make a shot. The pod is invisible infrastructure — they pick a model and click **Run**, and the system creates volume/pod on first use, downloads models once, renders, and terminates the pod when idle. Custom workflows imported by the user ride the **exact same rails**, not a separate parallel generator.

### 15.1 One model registry (`models_catalog()` includes DB workflows)

`models_catalog()` in `server/gen_providers.blood` already runs with `needs { sql.Db }` (it reads `load_gen_keys()` from SQLite). That makes it easy to merge **three sources of models** into the single existing `/api/v1/models` response that every frontend dropdown already consumes:

1. Local offline models (`studio_concept`, `studio_animatic`).
2. RunPod Public Endpoints models (`provider: "runpod"`) — unchanged.
3. **Pod workflow profiles** (`provider: "runpod_pod"`):
   - Built-in H3 profiles (`h3-image`, `h3-still`, `h3-video`, later `h3-ref-video`) — always defined in code.
   - **User-imported ComfyUI workflow rows** from table `pod_workflows` where `enabled = 1` — appended dynamically as `ModelInfoView` entries with:
     - `id = "podwf_<row.id>"` (`g.model` then tells `step_runpod_pod_gen` exactly which row to render; `g.kind` stays plain `"frame"` or `"video"` from `row.kind` — never custom strings — so `take_kind_for`, `finalize_gen_success`, Storyboard slots, timeline, and MP4 export all work **without touching take logic**).
     - `label = row.name` (user-named, e.g. `"Flux Cinematic T2I"` or `"My Wan Camera Motion"`). For built-in H3 rows keep `"MiniMax H3"` prominent in label per licence §IV.2.
     - `provider = "runpod_pod"`, `kind = row.kind` (`"frame"` or `"video"`), `max_identity_refs = row.max_refs` (number of mapped `LoadImage` reference slots from import).
     - `supports_t2i` / `supports_edit` derived from bindings (`row.max_refs > 0` allows refs; `row.capability` tag `edit` vs `general` controls whether panel offers edit mode).
     - `price_detail` = live GPU rate summary (e.g. `"$1.09/hr L40S pod GPU · auto-stops when idle"`).
     - `available = k.runpod_key.len() > 0` and `runpod_pod_enabled` true (if H3 terms not yet accepted, keep dropdown enabled so clicking Run opens terms modal smoothly instead of a dead disabled option — or disable only for H3 models and show `"Accept H3 terms"` hint; custom non-H3 workflows follow their own model licences, see §16.8).

Because every existing model selector in FLICKLONG (`modelOptionsHtmlRich` in `cv_image_studio.js`, `modelOptionsHtml` in `cv_util.js` and `sb_stage.js`, approval modal selector in `views_chat.js`) builds its `<option>` list from `S.models` (loaded from `GET /api/v1/models`), **an imported workflow immediately shows up in every model dropdown across Scene Canvas, Storyboard, `Make references`, `Image ›` panel, and approval modals with zero extra dropdown code.**

### 15.2 Same generation surfaces work unchanged

| FLICKLONG surface | How pod / custom workflows plug in seamlessly |
|---|---|
| **`+` → `Generate Image` placeholder & `#cv-imgpanel`** (`cv_imgpanel.js`) | Selecting an H3 or custom workflow model updates panel `max_identity_refs` (`X of N` ref strip — already model-driven), prompt placeholder, ratio/duration controls, and Run cost label. Prompt, `refs`, `width`/`height`/`aspect_ratio`, `seed`, `count`, and `param_overrides_json` flow into `run-panel` / `stage_items_full` → `generations` rows. Placeholder stays `staged` and spawns N connected candidate cards exactly like RunPod Public images today. |
| **Shot generation on Storyboard / Large Shot / `Make references`** | Model dropdown already lists `S.models`. Picking an H3 or custom `kind: "video"` model generates a video take (`takes.kind = 'video'`, `shots.video_take_id` updated on completion unless locked) and `kind: "frame"` model generates a frame take (`shots.frame_take_id`, `lock_frame` respected by existing `finalize_gen_success` in `gen_jobs.blood:743-758`). Takes letter, thumbnails, lightbox, and CMX/ffmpeg master export all work because outputs are local MP4/PNG/JPG files in `data/media/`. |
| **`Image ›` edit / camera / character actions** | Map `edit_mode` on `StageEditBody` to an appropriate pod profile: `h3-image` handles `edit` and `style` (`edit_mode: "edit"` or `"style"` with style prompt override — maps `images.image_1` as base `<Picture 1>` and extra refs after). `stage_edit_full` currently rejects `local` and T2I-only public models via `public_model_max_refs == 0` — update that check to branch on `prov == "runpod_pod"`: allow `runpod_pod` edit when profile `supports_edit` (`h3-image` or custom workflow with `max_refs >= 1` and `capability in ('general','edit')`); reject `h3-still` with honest `model_not_editable` (it is text-only by design). `Change Angle` on pod uses a profile tagged `capability = "camera"` if user set one, otherwise falls back to `h3-image` edit with the angle prompt (or falls back to RunPod public Qwen edit model per user default — never silently swap a selected model behind user's back: surface the chosen model in request or return clear hint). Local ffmpeg tools (`Adjust Color & Light`, `Upscale`, `Remove Background` chromakey post-op) work unchanged on pod-produced local files. |
| **Approvals & budget caps (`Manual` / `Auto` / `Autopilot`)** | `stage_items_full` already routes staged jobs through `policy_requires_approval` and `daily_cap_cents`. For pod jobs, compute `est_cost_cents` as estimated **active GPU cost of the job** (`typical_seconds / 3600 × gpu_per_hour_cents`, with `typical_seconds` stored on profile e.g. 60 s image / 240 s 5s video on L40S, adjustable by user) and label it `~GPU est.` — plus show hourly pod rate and note idle tail is extra. Daily cap check still protects wallet. |
| **Retry / Re-run** | Existing `clone_generation_staged` copies incoming edges and `g.params_json` (`model = "podwf_..."` preserved in `params_json` and `g.model`). Retry of an H3/custom pod job simply wakes volume pod again — models and packs still cached on volume, so retry skips downloads unless new packs were added. |
| **Chat agent & MCP** | LLM `stage_images` / `edit_image` / `stage_videos` pass `model` straight to `stage_items_full`. Once custom profiles appear in `models_catalog()`, injecting the model table into LLM system prompt (as specified in `gap-openrouter-agent.md` G11) automatically makes Kimi/agent aware of the user's custom workflows by exact ID and label — *"generate a poster with my custom typography workflow"* just works. MCP `generate_images_on_board` (or an added `run_workflow` MCP tool with `{project_id, scene_id, workflow_id, prompt}`) can target `podwf_...` the same way. |

### 15.3 One job executor for both built-in H3 and custom workflows

Do not write two job executors. Both built-in H3 models and imported custom workflows produce **the same `PodRenderSpec`** resolved in Blood before dispatch:

```text
ResolvedPodSpec {
  template_json,       # either prebuilt H3 graph string with token slots, or pod_workflows.graph_template
  width, height,       # ints (or ignored if workflow graph fixes size)
  frames_or_length,    # video frame count (17n+5 for H3; bound literal for custom graph)
  seed, steps,         # ints (steps optional when custom graph doesn't bind steps)
  prompt, negative,    # strings (negative ignored when graph has no negative slot)
  image_refs[],        # ordered local disk paths to upload to pod input dir ("" when none)
  packs[],             # extra custom node packs to ensure on volume
  models[],            # extra model file specs to ensure on volume (or aliases to already-present files)
  output_nodes[]       # optional specific output node ids to read from history (custom multi-output graphs)
}
```

One shared `execute_pod_step(g)` in `gen_runpod_pod.blood` handles preflight (`packs` + `models` ensured via gate `/flk/prepare`), reference upload (`/upload/image`), token substitution into `template_json`, `/prompt` submission, `/history` polling, output download (`images` + `gifs`/video keys, filtered to `output_nodes` when set) to `data/media/`, and `finalize_gen_success`. Built-in H3 profiles and imported `podwf_` profiles differ **only** in how `ResolvedPodSpec` is constructed.

---

## 16. Custom ComfyUI workflows ("What if I want to use another ComfyUI workflow?")

FLICKLONG should let users import **any ComfyUI API workflow** (Flux, SDXL, Z-Image Turbo, Qwen Image Edit, Wan video, LTX, custom LoRA stacks, multi-stage upscalers, etc.) and run it on the **same auto-created network volume + auto-sleeping pod**, with FLICKLONG's prompt/refs/seed/ratio/Run controls wired into it.

### 16.1 Supported import format (be explicit with users)

- **Required: ComfyUI API format JSON** — shape `{"<nodeId>": {"class_type": "KSampler", "inputs": {...}, "_meta": {"title": "..."}}}`. In ComfyUI web UI: enable **Settings → Dev mode options → "Enable dev mode options"**, then use **Workflow → Export (API)** (or the top-right menu's **Save (API Format)** / `⋮ → Export (API)`).
- Detect **UI format** (`json` object containing `"nodes"` array and `"links"` array) and reject politely at import with `400 workflow_ui_format` and exact message: *"This is ComfyUI's visual layout file. In ComfyUI enable Dev mode in Settings and choose Workflow → Export (API) so links and widget values are resolved, then import that file."* Converting UI format server-side is error-prone because widget indices vary per node pack — API format is the only format ComfyUI's own `POST /prompt` executes reliably.
- JSON size & safety cap on import: reject files > 8 MB or > 5,000 nodes; reject any node input containing `file://` URLs or absolute paths outside model categories; model file names containing `..` path traversal are rejected (`400 bad_model_path`) so a workflow can't write outside `/workspace/models`.

### 16.2 Import wizard UX (3 steps inside a light `cs-` modal)

Add an **Import ComfyUI workflow…** button in three easy-to-find places:
- Footer of the model dropdown in `#cv-imgpanel` (small link under selector), and `+` menu (`Import ComfyUI workflow…`),
- Pod settings card in Settings → Providers, plus a **Workflow library…** manager button (lists saved custom workflows with edit bindings / rename / enable-disable / duplicate / delete / test-run).

Wizard steps:
1. **Upload & name:** drag-drop or select `.json` (or paste JSON text). Inputs: `Workflow name` (required, unique per project scope — recommend global per studio or per-project choice: store `project_id` empty `""` for **studio-wide** so workflows work across all films — default studio-wide `project_id = ""`), `Type` auto-detected (`Image` vs `Video` — radio pre-selected from output nodes: any `VHS_VideoCombine`, `SaveVideo`, `VideoCombine` class → `Video`, otherwise `Image`), and optional tag `Also use for Image › Edit & Merge` (`capability` = `general` / `edit`).
2. **Review auto-detected controls & bindings** (editable table — see §16.3):
   - Positive prompt slot(s), optional Negative prompt slot(s), Seed slot(s), Width/Height/Length (or steps) slots, mapped Reference `LoadImage` slots (with per-slot role dropdown: `Base image`, `Character`, `Scene`, `Style` or `Unbound (keep fixed)`), Output node selector (radio of detected `SaveImage`/`VHS_VideoCombine` nodes so only final outputs become takes — never save intermediate preview images as takes), and **Extra exposed parameters** list (`+ Expose widget` dropdown lists all numeric/text widgets across graph — e.g. `steps`, `cfg`, `denoise`, `lora_name`, `strength_model` — user picks label and default, bound to token).
3. **Preflight summary & save:**
   - Shows which `class_type`s are core, which come from curated packs (auto-installed automatically), and which are unknown → inline `+ Add custom node pack git URL` field (+ optional commit hash) for unknown packs (§16.4).
   - Shows model weight files referenced by graph and their status: `Already on volume`, `Will auto-download from manifest (X GB)` (with exact URL/size from `model_registry.json`), `Needs upload or URL or alias` (interactive resolution UI in §16.5).
   - If pod is currently running, preflight verifies node classes against live `/object_info` (`X-FLK-Peek: 1` so this check never keeps pod awake!). If pod is off, runs static manifest checks now and defers live `/object_info` confirmation to first Run preflight — user can save immediately without booting a GPU just to import!
   - **Save workflow** → inserts into `pod_workflows` (`enabled = 1`) → frontend refreshes `S.models` (`GET /api/v1/models`) → workflow now selectable in every model dropdown.

### 16.3 Smart auto-binding algorithm (`pod_graph_tool.py analyze` — bundled Python helper for exact JSON analysis)

Use a small stdlib-only Python script `server/pod_cloud/pod_graph_tool.py` run via `run_cmd_args` at import time (runs in milliseconds, handles arbitrary nested JSON without Blood dynamic-JSON limitations, unit-testable offline in Python):

1. **Build link graph:** in API format a linked input value is a 2-element array `[src_node_id_str, output_slot_int]` (note: literal int arrays like `["a", 0]` vs values — distinguish links from literal arrays by checking `src_node_id_str` exists as a key in top-level graph dict! Standard ComfyUI API link format). Build reverse consumer index `consumers[node_id] -> [(dst_node, dst_input_key)]`.
2. **Prompt slot detection (trace links — never just take first `CLIPTextEncode`):**
   - Find sampler nodes (`class_type` in `KSampler`, `KSamplerAdvanced`, `SamplerCustom`, `SamplerCustomAdvanced`, `BasicGuider`, or custom samplers with `positive` input).
   - For `KSampler` / `KSamplerAdvanced`: follow `inputs.positive` link `[src, _]` recursively through passthrough wrappers (e.g. nodes with only conditioning passthrough or `ConditioningCombine`/`ConditioningConcat` — depth ≤ 6) until finding a node with a string `text` or `prompt` input (`CLIPTextEncode`, custom text encode nodes). That's **`positive_prompt`**.
   - Follow `inputs.negative` link similarly for **`negative_prompt`** (skip if negative links to `ConditioningZeroOut` or empty string).
   - For H3-style nodes without negative (`MiniMaxH3ImageToVideo`, `MiniMaxH3ImageConditioning`, `MiniMaxH3ReferenceToVideo`): bind their `prompt` input directly.
   - If multiple positive candidates exist and user picks one, expose it as primary and mark others as `extra` prompt tokens (all updated together if user checks "sync all positive prompt boxes").
3. **Seed slots:** find inputs named `seed` or `noise_seed` with integer values (`type(value) is int`) on loader/sampler/noise nodes (`KSampler`, `RandomNoise`, `SamplerCustomAdvanced`, `KSamplerAdvanced` etc.). Default: bind all detected seeds to the **same `seed` token** so batch candidates/retries shift consistently — allow user to uncheck individual slots to keep fixed (e.g. fixed LoRA trigger seed).
4. **Dimensions & frame length slots:**
   - Inputs `width` and `height` (int) on latent/conditioning nodes (`EmptyLatentImage`, `EmptySD3LatentImage`, `MiniMaxH3*`, custom latent nodes) — pair nearest/shared pair, or bind all matching pairs together (checkbox `Sync all size nodes`, default on).
   - Video length inputs `length`, `num_frames`, `frames` (int) on video nodes → bind to `duration` token (store `frame_formula` on profile: `"literal"` means value passed is direct frames number from panel advanced field, or `"fps_grid"` with `fps` and optional `mod_formula` for custom grids like H3 `17n+5`). For FLICKLONG panel simplicity: expose `Duration (s)` dropdown for video profiles when `frame_formula != "literal"` or expose `Frames` number input — clear label avoids confusion.
5. **Reference `LoadImage` slots:** find all nodes with `class_type == "LoadImage"` (and `VHS_LoadImage` if used):
   - Heuristic pre-selection: nodes whose current `image` value looks like a user input (`input.png` example) and `_meta.title` hints (`ref`, `reference`, `face`, `character`, `start`, `base`, `image 1`) pre-checked as bound refs; others shown unchecked (`Unbound (keep fixed file)`).
   - For bound refs assign ordered slots `img_0, img_1, ...` and max count `N` (default map first `min(N, 10)` — let user bind up to N slots). Unbound `LoadImage` nodes that keep fixed filenames are added to a **`static_images` list** on the workflow row: user must upload their image files once during import (browser file picker) or point them at a filename already on volume — otherwise ComfyUI would fail `"image not found"` on pod! Handle `static_images` upload during first preflight via same chunked upload as §16.5, and then `LoadImage.inputs.image` set to uploaded filename.
6. **Output node selection:** candidates = nodes with `class_type` in `SaveImage`, `VHS_VideoCombine`, `SaveVideo`, `SaveAnimatedWEBP`, `SaveAnimatedPNG` — prefer `SaveImage` over `PreviewImage` (never auto-select `PreviewImage` since previews may be low-res JPEGs!). Default select all `SaveImage`/`VHS_VideoCombine` unless more than one distinct stage exists (e.g. pass 1 + upscale pass both saving) — then preselect nodes with highest final dimensions or leave multi-select UI preselecting the terminal one (no `SaveImage` feeding another node is terminal! Compute graph leaves among output nodes: an output node that is NOT consumed by any downstream node is a leaf output → auto-select leaf output nodes. That cleanly excludes preview-pass `SaveImage` nodes that feed into second-stage comparisons/upscales!).
7. **Extra parameter exposure:** user picks any scalar input (`int`, `float`, `str` — exclude model filenames unless user intentionally wants LoRA picker) from a searchable dropdown (`node <id> <title> — <input_key>`), assigns label + token key (e.g. `steps2`, `lora_strength`). Stored in `extra_params_json` with `{token, label, node_id, input_key, kind, default_raw_json, min, max}`.

**Numeric link override rule (important ComfyUI API detail):**
In API format, when a widget like `width`/`steps` was converted to input and linked from a primitive node (`PrimitiveNode` / `easy int` / `INTConstant`), its value is `["<primitive_id>", 0]`. Replacing that array with a literal integer (`width: 1024`) is accepted by ComfyUI **provided the target input's type matches** (`int`/`float` inputs accept literal numbers — yes in ComfyUI API execution). Alternatively (cleaner & avoids any type edge cases) **if input is linked to a single-purpose primitive node** (`PrimitiveNode`, `INTConstant`, `FloatConstant`, `easy seed`), write the token into the primitive node's `value`/`int` input instead so links stay intact; otherwise replace literal numeric input with token. Never replace MODEL/CLIP/LATENT/IMAGE/CONDITIONING links with scalars — only bind `LoadImage` filenames, string text inputs, and numeric widget/value inputs.

### 16.4 Auto-install custom node packs for imported workflows (additive, never wipe venv)

**Pack resolution for a workflow's `class_type` set `C`:**
- Core ComfyUI `v0.44.1` classes (checked against built-in core list shipped in `pod_graph_tool.py` — extract once from real ComfyUI `v0.44.1` `/object_info` or node `class_type` source list, plus our known core list in §8) + `VideoHelperSuite` classes → already installed in base pod.
- **Curated pack index (`server/pod_cloud/pack_index.json`):** build this file once at development time by extracting from IV Studio `models.json` only the **15 non-bundled cloud node packs** (`windowsOnly` false, `cloud != false`, `bundled` not set) → **39 non-core classes** mapped to exact `{dir, git, commit}` or registry zip URL + filtered requirements rules. Also add well-known popular packs manually with pinned commits verified at build time (e.g. ComfyUI-Manager optional, KJNodes — KJNodes already in those 15!). Record in `pack_index.json` which pack each class came from (exact mapping from `models.json`).
- **Classes not in core or `pack_index.json`:**
  - Show exact missing class names in Import step 3 with input **`Custom node pack GitHub URL`** (+ optional `commit` or branch — default pin to resolved commit SHA on first download for reproducibility).
  - Store in `pod_workflows.node_packs_json` so future pod boots also include them.
  - Optional `apt_packages` list for curated packs only — for arbitrary user git packs restrict pip requirements filtering out `torch`, `torchvision`, `torchaudio`, `xformers`, `triton` (prevents a node pack from replacing working CUDA torch with CPU torch and breaking H3!).
  - Note licence/cleanliness: **exclude IV Studio's bundled proprietary packs** (`ComfyUI-IV-Studio` with `IVShotList`/`IVLatentCache`/`IVH3Cast` classes and `ComfyUI-Viggle-Remake`) from `pack_index.json` — workflows importing IV Studio's private graphs that contain those classes should surface a clear message (`uses IV Studio-internal node class <X>; replace that node in ComfyUI with standard nodes and re-export API JSON`).

**Gate pack-convergence endpoint (better than IV Studio's venv-wipe on stamp change):**
IV Studio deletes `venv` and `comfy` on stamp mismatch — acceptable when app version changes, but painful if adding one custom workflow forces a 15-minute venv rebuild. Instead:
- Gate implements `POST /flk/prepare` (`Bearer FLK_TOKEN`) taking `{"packs": [...], "models": [...]}` → starts a background **prepare job** (409 if one running, return current state to poll `GET /flk/prepare` with `X-FLK-Peek: 1`):
  1. Acquire volume lock `/workspace/flicklong/install.lock` (same lock protocol as `pod_boot.py`).
  2. Compute union of installed packs (`comfy/custom_nodes/*`) and required packs for this job (also record union in `/workspace/flicklong/required_packs.json` on volume).
  3. For each missing or commit-mismatched git pack (or missing registry pack): clone/checkout pinned commit into `comfy/custom_nodes/<dir>` and `uv pip install` filtered requirements into existing `/workspace/flicklong/venv`. Never touch existing other packs or base venv unless `python` missing.
  4. Write updated `/workspace/flicklong/packs.stamp`.
  5. Ensure model weights requested in `models` list (same `h3_download.py` downloader) are present on volume.
  6. **Restart ComfyUI child process only if packs changed:** gate communicates restart request to `pod_boot.py` supervisor via `/tmp/flk-restart.flag` file (cleanest separation: `pod_boot.py` supervises ComfyUI process — currently `pod_boot.py` calls `comfy.wait()`; change supervisor loop to `while True: comfy = start_comfy(); while comfy.poll() is None: if restart_flag_exists(): break; sleep(1); if restart_flag_exists(): terminate comfy, remove flag, continue; else: mark error` — clean ~15-line supervisor loop!). Gate then polls loopback `/system_stats` until new ComfyUI responds (restarting usually takes ~10–40s on warm volume vs ~15 min cold venv rebuild) and sets `/tmp/flk-status.json` stage `ready` (and sets job stage `restarting_comfy` while restarting so FLICKLONG shows friendly progress).
  - On **fresh pod creation**, Blood packs `FLK_EXTRA_PACKS` env JSON (union of `node_packs` across all enabled `pod_workflows` rows, plus required packs for custom workflows) — pack specs are small JSON (~5–20 KB for typical 5–15 packs, base64 bundle unaffected — pass `FLK_EXTRA_PACKS` as its own env var, keeping each env value well below 128 KiB `MAX_ARG_STRLEN`; if user has >100 pack specs, cap or trim and fetch remaining via `/flk/prepare` on demand so env size stays bounded). `pod_boot.py` installs `core` + `FLK_EXTRA_PACKS` together during boot.

### 16.5 Model weights for custom workflows — auto-download, upload, URL, or alias

A custom workflow names weights as strings like `unet_name: "flux1-dev-fp8.safetensors"` or `lora_name: "my_style.safetensors"`. Filenames alone don't always have known download URLs — handle all three cases honestly so jobs never die on `"value not in list"`:

1. **Extract model references (`pod_graph_tool.py models`):** scan `inputs` of known loader/weight class types (`UNETLoader.unet_name`, `CheckpointLoaderSimple.ckpt_name`, `LoraLoader.lora_name`, `LoraLoaderModelOnly.lora_name`, `CLIPLoader.clip_name`, `DualCLIPLoader.clip_name1/2`, `TripleCLIPLoader.*`, `VAELoader.vae_name`, `ControlNetLoader.controlnet_name`, `UpscaleModelLoader.model_name`, `LatentUpscaleModelLoader.model_name`, `ModelPatchLoader.name`, etc. — list keys in script) plus regex scan for strings ending in `.safetensors|.ckpt|.pt|.pth|.gguf|.bin` on `inputs` that are model-ish keys. Store list on workflow `models_json` as `[{input_path_key, name}]`.
2. **Classify each referenced weight:**
   - **Present on volume:** gate `/flk/files` map already has file under matching model category folder (match by relative path or basename against `/workspace/models` listing) → **Ready**.
   - **In `model_registry.json` (auto-downloadable):** build `server/pod_cloud/model_registry.json` once from IV Studio's **92 `models.json` model entries + 17 `cloud.json` `extraModels` entries** (`id`, `match`, `folder`, `url`, `size`, `sha256`, `alt`, `gated`) — skip IV Studio bundled-node-only weights only where meaningless; model weights themselves are external Hugging Face/GitHub downloads. Lookup by exact filename first, then `alt` filenames / `accept` regex patterns (same approach as `setup.js:33-51`). This registry gives instant auto-download with exact SHA-256 for **Z-Image Turbo full stack, SDXL base, Qwen Image 2.1, Qwen Image Edit 2509, Krea 2, Moss, Flux 2/3 VAE & TE, Flux 2/3 Klein UNET (gated), LTX & Wan models** — no manual URL hunting! If entry `gated` is truthy (or `gatedRepos` HF repo): mark `needs_hf_token` and `needs_hf_license` — require user `HF_TOKEN` in Settings AND explicit acknowledgement they accepted HF repo terms on huggingface.co (HF token only sent to `huggingface.co`, never leaked to other hosts). Refuse download cleanly until set.
   - **Unknown filename not in registry:** workflow can't auto-download blindly — present **3 choices per missing file** in import modal / preflight modal:
     - **Use existing file on volume (alias):** dropdown of already-downloaded files on volume (fetched from `/flk/files`) → saves mapping `filename_aliases[template_name] = actual_volume_loader_name`. Zero extra download — e.g. map template's `flux1-dev.safetensors` to volume's `flux1-dev-fp8.safetensors` (note ComfyUI loader path relative to category folder, so store loader-visible relative path like `"SDXL/sd_xl_base_1.0.safetensors"` or root `"my_lora.safetensors"` for `loras` — gate `/flk/loader-list?folder=loras` can read ComfyUI `/object_info` dropdown options to give **exact loader combo strings**, eliminating any relative-path guesswork! Use `/object_info` when pod is up or compute relative path from model category root — computing relative path from category root (`diffusion_models/Minimax H3/x` → `Minimax H3/x`) is exact and matches how `folder_paths` scans subfolders).
     - **Upload from computer:** user selects local file (LoRA or checkpoint — can be GBs!). Because RunPod HTTPS proxy caps request bodies at **~100 MB**, do **chunked binary upload** straight from FLICKLONG backend (or browser → FLICKLONG backend → pod):
       - Browser → FLICKLONG server: browser POSTs chunk (`application/octet-stream`, **16 MiB** raw bytes — small enough for server body limits) to `/api/v1/pod/upload-staging?upload_id=...&offset=...` (Blood writes to local staging temp file `data/media/tmp/upload_<id>.part` — or direct server-to-pod streaming after receiving chunk; writing local `.part` staging file and forwarding sequentially to gate via `http.ClientRequest.put` `.with_bytes_body(chunk_bytes)` is simplest and handles browser retries by offset).
       - FLICKLONG server → Gate `PUT /flk/upload-model?path=<rel_model_path>&offset=<n>&size=<total_bytes>` with **raw binary body** (`.with_bytes_body(...)` — NO base64 so no +33% overhead and tiny HTTP bodies) → gate appends at exact byte offset into `/workspace/models/<rel_model_path>.uploadpart` after checking free disk space (`ENOSPC`/`EDQUOT` → `507` with free GB). Final `POST /flk/upload-model/complete` with `sha256` (computed client/server) verifies hash, renames atomically to final `dest`, writes `.sha256` sidecar. Gate validates `rel_model_path` is inside `/workspace/models` and has no `..`. Files uploaded once to network volume stay for all future pods.
     - **Paste download URL:** user pastes Hugging Face `resolve/...` URL (or other direct file URL) → add ad-hoc model entry `{match, folder, url, size: 0, sha256: ""}` to workflow's `models_json` → gate downloads via `h3_download.py` into `/workspace/models/<folder>/` (when `sha256` empty, verify via Hugging Face `X-Linked-ETag` if available or HTTPS `Content-Length` + non-empty `.safetensors` header check; note in UI hash-verification level honestly when no SHA-256 known).

**Preflight orchestration before submitting any custom pod job:**
`step_runpod_pod_gen` for `podwf_` models performs preflight **non-blockingly** via gate:
1. Check DB cached preflight result (`pod_workflows` preflight fingerprint = hash of packs + models manifest + volume free check). If not verified:
   - If pod not ready → let lifecycle wake pod first (jobs sit in `pod_wake` state with progress text `"Waiting for GPU pod for custom workflow setup…"`).
   - Once pod ready → call `POST /flk/prepare` once per workflow (`packs` + resolved downloadable `models` + already-uploaded files check) and record `settings_kv` `wf_prep_<wf_id> = "running"`.
   - While `/flk/prepare` status is `running`, keep jobs in `running` (`provider_job_id = "pod_prep"`) with `progress` 10–40 and update UI text from gate prepare status (`Installing custom node packs…`, `Restarting ComfyUI for new nodes…`, `Downloading model weights 34%…`) — refresh `pod_cloud.last_activity_ns` (active setup is real work, never idle-delete mid-install!).
   - If workflow has unresolved weights with **no** upload/URL/alias resolution recorded in DB (`models_json` resolution table), **fail job immediately before GPU download** with non-transient `400 workflow_models_unresolved` listing filenames and telling user to open Workflow library → Resolve models (and frontend shows Resolve modal automatically on `workflow_models_unresolved` error!). Never submit a broken graph that burns GPU only to throw `value not in list`.
   - Once `/flk/prepare` reports `done` and (if packs changed) gate `/flk/health` `stage == "ready"` again → run `pod_graph_tool.py render` or pure Blood token render (below) and `/prompt` submit.

### 16.6 Token-template graph rendering (clean in Blood, zero JSON injection)

At import time `pod_graph_tool.py` stores `graph_template` (a JSON string) with placeholders:
- String slot (`prompt`, negative, `LoadImage` filenames, string extra params): replaced with JSON string `"__FLK_STR_<token>__"`.
- Numeric slot (`seed`, `width`, `height`, `length`, `steps`, `cfg`, `denoise`, numeric extra params): replaced with **string** placeholder `"__FLK_NUM_<token>__"` in JSON.

At render time in pure Blood:
- Build string map of values:
  - Numeric tokens: validate `seed`/`width`/`height`/`steps` are `i64` formatted `"${v}"` — safe digits only.
  - String tokens (`prompt`, filenames): encode with `std.json.encode(value)` → returns quoted JSON string literal (handles quotes, newlines, unicode safely).
- Replace **including surrounding quotes** for numeric tokens:
  `tpl = tpl.replace("\"__FLK_NUM_" + key + "\"", num_str)` and for string tokens `tpl = tpl.replace("\"__FLK_STR_" + key + "\"", std.json.encode(val))`.
- Also apply `filename_aliases` on loader filename string slots **before** tokenizing (or substitute aliased filename string through `std.json.encode` into `__FLK_STR_` slots — cleaner: apply aliases as values of the tokens or post-render loader string replacements scoped only to loader filenames — simplest: resolve alias mapping at token-value computation time so no raw JSON string search touches user prompts!). Never do raw `.replace(template_filename, alias)` over whole JSON prompt text where user prompt might mention the filename string.
- Validate no `"__FLK_"` tokens remain unsubstituted before submit (guard: `if rendered.contains("__FLK_")` → fail clean internal error rather than sending template tokens to pod). After substitution verify whole result parses with `std.json.format_pretty(rendered)?` (proves valid JSON before `/prompt` call!). This is deterministic, fast (microseconds), and easy to unit test without Python subprocess at render time.

### 16.7 `pod_workflows` table & model catalog wiring

Migration v9 addition (in same migration batch as `pod_cloud` or v10 — exact columns matched 1:1 in `PodWorkflowRow`):

```sql
CREATE TABLE pod_workflows(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'frame',
  capability TEXT NOT NULL DEFAULT 'general',
  graph_template TEXT NOT NULL DEFAULT '{}',
  bindings_json TEXT NOT NULL DEFAULT '{}',
  extra_params_json TEXT NOT NULL DEFAULT '[]',
  models_json TEXT NOT NULL DEFAULT '[]',
  filename_aliases_json TEXT NOT NULL DEFAULT '{}',
  node_packs_json TEXT NOT NULL DEFAULT '[]',
  static_images_json TEXT NOT NULL DEFAULT '[]',
  max_refs INTEGER NOT NULL DEFAULT 0,
  frame_mode TEXT NOT NULL DEFAULT 'literal',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_ns INTEGER NOT NULL DEFAULT 0,
  updated_ns INTEGER NOT NULL DEFAULT 0
);
```

That is **17 columns** — define `PodWorkflowRow` with exactly those 17 fields and SELECT column lists verbatim.

In `models_catalog()` (`gen_providers.blood`), query `SELECT id, name, kind, capability, max_refs, enabled FROM pod_workflows WHERE enabled = 1` (use a tiny projection struct with exact matching 6 columns — do not SELECT into `PodWorkflowRow` without all 17 columns! Use `PodWorkflowListRow` for this narrow SELECT or `SELECT <all 17 columns>` into `PodWorkflowRow`). Map to `ModelInfoView` entries as in §15.1. Ensure `models_catalog()` returning custom rows keeps custom `id = "podwf_" + row.id` distinct from static model IDs (prefix `podwf_` guaranteed never collides with RunPod public slugs or `h3-*` IDs).

Also add `param_overrides_json: str = "{}"` (JSON object `{"token": raw_value}`) and `duration_s: i64 = 0` (`0` = inherit shot duration or 5 s fallback; see §8.3) to `StageItemIn` with defaults so advanced exposed workflow parameters and video frame count/duration pass cleanly through `stage_items_full` → `params_json` → `step_runpod_pod_gen` without new `generations` columns. Exposed `extra_params_json` overrides render via same token substitution rules (`num` tokens validated numeric via `std.num.parse_i64` or `std.num.parse_f64` before interpolation; `str` tokens via `std.json.encode`). Frontend `#cv-imgpanel` can show a collapsible `Workflow parameters` section when `p.param_overrides_json` / model's extra params exist — fetch `GET /api/v1/pod/workflows` in panel when `model` starts with `podwf_` and render simple inputs for `extra_params_json` entries. Default works with zero overrides when user doesn't touch them.

Workflow CRUD routes (add rids **466–470** in `pod_api.blood`):
- `GET /api/v1/pod/workflows` (rid 466) → list saved `PodWorkflowRow` items (+ preflight/resolve status) for Workflow library & panel extra params.
- `POST /api/v1/pod/workflows/analyze` (rid 467) → body `{graph_json: str}` → runs `pod_graph_tool.py analyze` and returns auto-bindings + detected models + required packs/missing classes so import modal step 2 renders live results before saving.
- `POST /api/v1/pod/workflows` (rid 468) → body save payload (`name`, `kind`, `capability`, `bindings` spec, `extra_params`, `models`, `filename_aliases`, `node_packs`, `static_images`, resolved upload markers) → `pod_graph_tool.py template` generates `graph_template` and row inserted via `INSERT` → returns saved `PodWorkflowRow`.
- `PATCH /api/v1/pod/workflows/{id}` (rid 469) → update `name`, `enabled`, `bindings`/aliases/extra params (re-generate template via Python tool when bindings change) or preflight model resolutions.
- `DELETE /api/v1/pod/workflows/{id}` (rid 470) → delete row (does NOT delete shared volume weights since other workflows may use them — mention weights stay on volume; optional manual cleanup later).

### 16.8 Licences & attribution for user-imported workflows

- Built-in MiniMax H3 profiles enforce H3 terms modal & `"MiniMax H3"` UI label per licence.
- Imported custom workflows use third-party model weights (Flux dev non-commercial/derivative terms vs Flux schnell Apache vs SDXL OpenRAIL++ vs community LoRAs on CivitAI which often have custom non-commercial/no-reupload licences). FLICKLONG must:
  - Show a clear line in Import modal: *"You are responsible for model & LoRA licences of custom workflows. Gated Hugging Face models require your own HF token and accepting each model's licence on Hugging Face."*
  - Mark `gated: true` registry downloads as requiring `HF_TOKEN` and HF repo acceptance, never bypassing HF gates.
  - Never claim custom workflow outputs are royalty-free; keep label `label` user-provided.

### 16.9 Concrete example — importing a Z-Image Turbo ComfyUI workflow (non-gated, auto-downloads!)

Z-Image Turbo is a great fast alternative on the same pod while H3 video models sleep — and its weights are public (`gated: null`) and already in IV Studio's `models.json` manifest:

| Registry ID | File (`match`) | Folder under `/workspace/models` | Loader string (relative to category root) | Size | SHA-256 |
|---|---|---|---|---|---|
| `zimage` | `z_image_turbo_int8_convrot.safetensors` | `diffusion_models` | `z_image_turbo_int8_convrot.safetensors` | 6,201,001,296 | `be517ebd47c912a5626a588e1aeea43e6be4a43c0cdcd2b48a2a780d9f358635` |
| `zimage_te` | `qwen_3_4b_fp8_mixed.safetensors` | `text_encoders` | `qwen_3_4b_fp8_mixed.safetensors` | 5,631,994,051 | `72450b19758172c5a7273cf7de729d1c17e7f434a104a00167624cba94f68f15` |
| `zimage_vae` | `ae.safetensors` | `vae` | `ae.safetensors` | 335,304,388 | `afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38` |

(Exact URLs: `https://huggingface.co/Comfy-Org/Z-Image-Turbo/resolve/6fc90a3b1b653e935a0d175e260736de25b84df5/split_files/diffusion_models/z_image_turbo_int8_convrot.safetensors`, `.../split_files/text_encoders/qwen_3_4b_fp8_mixed.safetensors`, and `.../split_files/vae/ae.safetensors` — full URLs generated from base `.../split_files/` + each `folder` in manifest — verify at registry build time from `url` field verbatim rather than re-concatenating.)

Flow: user exports their Z-Image Turbo API JSON → clicks `Import ComfyUI workflow…` → analyzer finds `UNETLoader`/`CLIPLoader`/`VAELoader`, `CLIPTextEncode` positive prompt, `KSampler` seed/steps, `EmptySD3LatentImage` `width`/`height`, `SaveImage` → all 3 weight filenames match `model_registry.json` with URLs & SHA-256 → wizard shows `"All 3 model weights (12.17 GB total) will auto-download once onto your network volume. No custom node packs needed beyond core."` → saves as `Z-Image Turbo` (`podwf_<id>`) in model dropdowns → first Run auto-wakes volume pod (shared with H3 — if H3 weights are on volume too, user can run both H3 and Z-Image on the **same pod**, with `/flk/prepare` installing Z-Image weights only once, and `POST /free` unloading VRAM models when switching heavy families on 48 GB card) → subsequent runs use cached weights.

**Volume sharing & switching cost across H3 + custom model families:** H3 weights (~40 GB resident) and Z-Image/Flux weights (~20 GB) can coexist as files on a 120 GB volume — disk space is shared, GPU VRAM is shared one family at a time. Whenever `g.model` differs from last executed `pod_model_id` on a family switch (or custom workflow uses a disjoint UNET set), executor calls `POST /free {unload_models:true, free_memory:true}` before submitting (extends the `last_family` logic in §9.3 from `"video"/"image"` to tracking exact UNET set hash from graph — safer & general for custom workflows! Track `pod_cloud.last_model_set` string = sorted UNET/ckpt filenames joined; if differs from new job's UNET set → call `/free` before submit). Also preflight disk reserve check prevents filling 120 GB volume with too many model families — user gets one-click volume grow.

### 16.10 Tests for custom workflow support

- **Python unit tests for `pod_graph_tool.py`** (run offline with Python on this machine):
  - Analyze sample API graph with two `CLIPTextEncode` nodes wired one to `positive` and one to `negative` → picks correct prompt vs negative via link tracing (not order of keys — put negative node with smaller numeric key `"1"` and positive `"5"` to prove link tracing beats node ID order!).
  - Detects seeds (`KSampler.seed` + `RandomNoise.noise_seed`), linked `width`/`height` primitives vs direct literals, multiple `LoadImage` nodes (user selects subset — unbound ones recorded in `static_images`), leaf `SaveImage` chosen over preview-stage `SaveImage` that feeds downstream.
  - Template round-trip: analyze → save template → render with special prompt characters (`"hello" \n emojis — quotes`) and numeric width/seed → `json.loads(rendered)` succeeds, prompt value round-trips byte-identical, no `__FLK_` tokens remain.
  - Rejects UI format `{"nodes": [], "links": []}` with clear code; rejects `../` model filenames.
- **Stubbed Blood tests:**
  - Insert `pod_workflows` row via route → `GET /api/v1/models` includes `podwf_<id>` with `provider == "runpod_pod"` and correct `max_identity_refs` and `kind`; `stage_items_full` stages it and `step_runpod_pod_gen` submits rendered `/prompt` body to stubbed gate with prompt/refs substituted, downloads `SaveImage` output and saves local take.
  - Unresolved unknown model filename → job fails non-transient `workflow_models_unresolved` **without** `POST /prompt` ever being called to stub gate (assert `POST /prompt` request count == 0 in stub log).
  - Pack change path → gate `/flk/prepare` state machine polled and job waits until prepare `done` + `/flk/health` `ready` before `/prompt` submit.
- **Browser E2E:** import real sample API JSON fixture (Z-Image Turbo minimal graph) via Import modal, verify bindings table pre-populated, save, see workflow in model dropdown, select it and verify `#cv-imgpanel` ref strip & prompt & cost label adapt, zero page errors.

---

## Appendix: reference permalinks in IV Studio (`1b0daad7975a421348933f0baa2fe17961616cf0`)

- `src/service/runpod.js` — REST v2 client, `GPUS`, `ensureVolume`, `pickDataCenter`, `podBody`, `createPod` fallback, `health`, `waitReady`, `stopAll`, `fetchModels`, `uploadModel`:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/src/service/runpod.js`
- `resources/cloud/runpod_boot.py` — volume install, lock, stamp, core model fetch, ComfyUI launch & readiness:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/resources/cloud/runpod_boot.py`
- `resources/cloud/gate.py` — bearer token gate, proxy, `/iv/upload` chunks, `/iv/fetch` on-demand downloads, `idle_watch` & `delete_self`:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/resources/cloud/gate.py`
- `resources/cloud/ivcloud.py` — node pack install commands, manifest path resolution, multi-range `.part` resumable SHA-256 downloader:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/resources/cloud/ivcloud.py`
- `resources/models.json` — exact model URLs, sizes, SHA-256s, folders, `node_packs` pins:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/resources/models.json`
- `resources/cloud/cloud.json` & `extra_model_paths.yaml` — pinned ComfyUI/torch versions & model folder mappings:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/resources/cloud/cloud.json`
- `src/service/images.js` — `h3` still graph and `h3image` T2I/edit graphs & prompt tips:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/src/service/images.js`
- `src/service/plan.js`, `src/service/speed.js`, `resources/workflows/iv_studio_api.json` — H3 video modes, `17n+5` frame formula, `ResolutionSelector` and sampler/scheduler defaults:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/src/service/plan.js`
- `src/service/comfy.js`, `src/service/studio.js`, `src/service/volumerescue.js` — `/prompt` submission, polling without WS, `/free` model switching, `gifs` outputs, lost-render volume rescue:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/src/service/comfy.js`
- `src/service/terms.js`, `resources/licenses/` — MiniMax H3 terms gate & licence texts:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/src/service/terms.js`
- `src/service/cloudprep.js` — `graphFiles` model filename extraction, pre-render model/pack preparation chain and volume free-space `roomOnVolume` checks:
  `https://github.com/hollisorg/iv-studio/blob/1b0daad7975a421348933f0baa2fe17961616cf0/src/service/cloudprep.js`
