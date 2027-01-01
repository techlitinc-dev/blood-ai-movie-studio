#!/usr/bin/env python3
"""ComfyUI API graph analyzer and token-template generator for FLICKLONG pod workflows.

Stdlib only. Invoked on the FLICKLONG server host as:
    python3 pod_graph_tool.py <analyze|template> <input.json_path>

Prints ONE JSON object to stdout. Exits 0 on success; on validation failure prints
{"error": "<code>", "detail": "<human message>"} and exits 3.
"""
import copy
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MAX_GRAPH_BYTES = 8 * 1024 * 1024
MAX_INPUT_FILE_BYTES = 32 * 1024 * 1024
MAX_NODES = 5000

UI_FORMAT_MESSAGE = (
    "ComfyUI UI workflow format is not supported. Enable Dev mode in ComfyUI Settings "
    "(Settings → Dev mode Options → Enable Dev mode), then use Workflow → Export (API) "
    "to export the API-format JSON and import that file instead."
)

CORE_CLASSES = {
    "KSampler", "KSamplerAdvanced", "SamplerCustom", "SamplerCustomAdvanced", "KSamplerSelect",
    "BasicGuider", "CFGGuider", "DualCFGGuider", "DualModelGuider", "BasicScheduler",
    "RandomNoise", "ManualSigmas", "SplitSigmas", "SplitSigmasDenoise",
    "LoadImage", "SaveImage", "PreviewImage", "LoadImageMask",
    "CLIPTextEncode", "CLIPTextEncodeSDXL", "CLIPTextEncodeSDXLRefiner", "CLIPLoader",
    "DualCLIPLoader", "TripleCLIPLoader", "QuadrupleCLIPLoader", "VAELoader",
    "VAEDecode", "VAEDecodeTiled", "VAEDecodeAudio", "VAEEncode", "VAEEncodeTiled",
    "UNETLoader", "LoraLoader", "LoraLoaderModelOnly", "LoraExtractKohya", "SaveLoRA",
    "CheckpointLoaderSimple", "CheckpointLoader", "CheckpointSave",
    "ControlNetLoader", "ControlNetApply", "ControlNetApplyAdvanced", "DiffControlNetLoader",
    "UpscaleModelLoader", "ImageUpscaleWithModel", "LatentUpscaleModelLoader",
    "ModelPatchLoader", "CLIPVisionLoader", "CLIPVisionEncode", "StyleModelLoader", "StyleModelApply",
    "EmptyLatentImage", "EmptySD3LatentImage", "EmptyLTXVLatentVideo", "LTXVEmptyLatentAudio",
    "LTXVConditioning", "LTXVImgToVideoInplace", "LTXVAddGuide", "LTXVDualCFGGuider",
    "LTXVConcatAVLatent", "LTXVSeparateAVLatent", "LTXVCropGuides", "LTXVLatentUpsampler",
    "LTXVAudioVAEDecode", "LTXVPreprocess",
    "EmptyHunyuanLatentVideo", "HunyuanImageToVideo", "EmptyWanLatentVideo", "WanImageToVideo",
    "WanFirstLastFrameToVideo", "WanReferenceImageToVideo", "WanVaceToVideo", "TrimVideoLatent",
    "EmptyMochiLatentVideo", "EmptyCosmosLatentVideo",
    "ConditioningZeroOut", "ConditioningCombine", "ConditioningConcat", "ConditioningSetArea",
    "ConditioningSetAreaStrength", "ConditioningSetMask", "ConditioningSetTimestepRange",
    "ConditioningAverage", "ConditioningMultiply", "ConditioningAmplify", "ConditioningStableAudio",
    "InpaintModelConditioning", "ReferenceLatent", "LatentUpscaleBy", "LatentUpscale",
    "LatentComposite", "LatentCompositeMasked", "LatentBlend", "LatentCrop", "LatentFromBatch",
    "LatentBatch", "LatentBatchSeedBehavior", "LatentFlip", "LatentRotate", "RebatchLatents",
    "RepeatLatentBatch", "SetLatentNoiseMask",
    "ImageScale", "ImageScaleBy", "ImageScaleToTotalPixels", "ImageScaleToMaxDimension",
    "ImageInvert", "ImageCrop", "ImagePadForOutpaint", "ImageCompositeMasked", "ImageBatch",
    "ImageFromBatch", "ImageMerge", "ImageBlur", "ImageSharpen", "ImageQuantize",
    "ImageColorToMask", "ImageToMask", "MaskToImage", "InvertMask", "MaskComposite",
    "FeatherMask", "GrowMask", "SolidMask", "CropMask", "ThresholdMask",
    "LoadVideo", "SaveVideo", "GetVideoComponents", "CreateVideo", "ConcatenateVideo",
    "LoadAudio", "SaveAudio", "SaveAudioMP3", "PreviewAudio", "VAESave",
    "LoadLatent", "SaveLatent", "SaveAnimatedWEBP", "SaveAnimatedPNG",
    "MiniMaxH3ImageConditioning", "MiniMaxH3ImageToVideo", "MiniMaxH3ReferenceToVideo",
    "MiniMaxH3AddGuide", "MiniMaxH3LatentUpscaleWithModel", "MiniMaxH3ContextWindows",
    "PrimitiveNode", "PrimitiveInt", "PrimitiveFloat", "PrimitiveBoolean", "PrimitiveCombo",
    "Int", "Float", "String",
    "PrimitiveString", "PrimitiveStringMultiline", "PrimitiveBoolean", "PrimitiveCombo",
}

PACK_CLASSES = {
    "ComfyUI-VideoHelperSuite": [
        "VHS_VideoCombine", "VHS_LoadVideo", "VHS_LoadVideoPath", "VHS_LoadImage",
        "VHS_LoadImagePath", "VHS_LoadAudio", "VHS_LoadAudioUpload", "VHS_VideoInfo",
        "VHS_VideoInfoSource", "VHS_SelectLatest", "VHS_PruneOutputs", "VHS_FilterImages",
        "VHS_GetImageSize", "VHS_SplitImages", "VHS_MergeImages", "VHS_SplitImageSequence",
        "VHS_MergeImageSequence", "VHS_ScaleImage", "VHS_CropImage", "VHS_PadImage",
        "VHS_BatchImages", "VHS_UnbatchImages", "VHS_SelectImage", "VHS_CountImages",
        "VHS_LoopImages", "VHS_ReverseImages", "VHS_ShuffleImages", "VHS_SelectEveryNthImage",
        "VHS_PremultiplyMask", "VHS_LoadVideoFFmpeg",
    ],
    "ComfyUI-LTXVideo": [
        "LTXVLoader", "LTXVModelConfigurator", "LTXVScheduler", "LTXVApplyLoras",
        "LTXVLatentUpscale", "LTXVLinearQuadraticSchedule", "LTXVScheduleBuilder",
        "LTXVGemmaCLIPLoader", "LTXVTextEncoderLoader",
    ],
}

SAMPLER_EXACT = {"KSampler", "KSamplerAdvanced", "SamplerCustom", "SamplerCustomAdvanced"}
OUTPUT_SAVE_CLASSES = {"SaveImage", "SaveImageAdvanced", "PreviewImage", "VHS_VideoCombine", "SaveVideo", "SaveAnimatedWEBP", "SaveAnimatedPNG"}
VIDEO_OUTPUT_CLASSES = {"VHS_VideoCombine", "SaveVideo", "VideoCombine"}
PRIMITIVE_CLASSES = {
    "PrimitiveNode", "INTConstant", "FloatConstant", "Int", "Float",
    "easy int", "easy float", "easy seed", "PrimitiveInt", "PrimitiveFloat",
}
PRIMITIVE_STR_CLASSES = {
    "PrimitiveNode", "PrimitiveString", "PrimitiveStr", "String", "StringLiteral",
    "easy string", "Text", "StringNode", "CR Text",
}
BOUND_SIZE_CLASSES = {
    "EmptyLatentImage", "EmptySD3LatentImage", "EmptyHunyuanLatentVideo",
    "EmptyMochiLatentVideo", "EmptyLTXVLatentVideo", "EmptyCosmosLatentVideo",
}
GRAPH_METADATA_KEYS = {"extra", "version", "config", "_meta", "info", "metadata", "ds"}
GRAPH_METADATA_LIST_KEYS = {"groups", "links"}
CM_NODE_MAP_URL = "https://raw.githubusercontent.com/ltdrdata/ComfyUI-Manager/main/extension-node-map.json"
CM_MAP_MAX_AGE = 7 * 86400
CM_MAP_MAX_BYTES = 32 * 1024 * 1024
CONDITIONING_KEYS = {"conditioning", "cond", "positive"}
CONDITIONING_WRAPPERS = {
    "ConditioningCombine", "ConditioningConcat", "ConditioningAverage", "ConditioningMultiply",
    "ConditioningSetArea", "ConditioningSetAreaStrength", "ConditioningSetMask",
    "ConditioningSetTimestepRange", "ConditioningAmplify",
}
MODEL_LOADER_CT = {
    "UNETLoader", "CheckpointLoaderSimple", "CheckpointLoader", "LoraLoader",
    "LoraLoaderModelOnly", "CLIPLoader", "DualCLIPLoader", "TripleCLIPLoader",
    "VAELoader", "ControlNetLoader", "UpscaleModelLoader", "LatentUpscaleModelLoader",
    "ModelPatchLoader",
}
LOADER_MODEL_KEYS = {
    "UNETLoader": {"unet_name": "diffusion_models"},
    "CheckpointLoaderSimple": {"ckpt_name": "checkpoints"},
    "CheckpointLoader": {"ckpt_name": "checkpoints"},
    "LoraLoader": {"lora_name": "loras"},
    "LoraLoaderModelOnly": {"lora_name": "loras"},
    "CLIPLoader": {"clip_name": "text_encoders"},
    "DualCLIPLoader": {"clip_name1": "text_encoders", "clip_name2": "text_encoders"},
    "TripleCLIPLoader": {"clip_name1": "text_encoders", "clip_name2": "text_encoders", "clip_name3": "text_encoders"},
    "VAELoader": {"vae_name": "vae"},
    "ControlNetLoader": {"controlnet_name": "controlnet"},
    "UpscaleModelLoader": {"model_name": "upscale_models"},
    "LatentUpscaleModelLoader": {"model_name": "latent_upscale_models"},
    "ModelPatchLoader": {"name": "model_patches"},
    "CLIPVisionLoader": {"clip_name": "clip_vision"},
}
GENERIC_MODEL_KEY_CATEGORY = {
    "unet_name": "diffusion_models",
    "ckpt_name": "checkpoints",
    "lora_name": "loras",
    "clip_name": "text_encoders",
    "clip_name1": "text_encoders",
    "clip_name2": "text_encoders",
    "clip_name3": "text_encoders",
    "vae_name": "vae",
    "controlnet_name": "controlnet",
}
SKIP_MODEL_INPUT_KEYS = {"clip_type", "type", "dtype", "weight_dtype", "model_type", "format"}
ALLOWED_MODEL_CATEGORIES = {
    "diffusion_models", "unet", "checkpoints", "loras", "text_encoders", "clip", "vae",
    "controlnet", "upscale_models", "latent_upscale_models", "model_patches", "clip_vision",
    "embeddings", "vae_approx", "audio_encoders",
}
MODEL_EXT_RE = re.compile(r"\.(safetensors|ckpt|pt|pth|gguf|bin)$", re.IGNORECASE)
PICKLE_MODEL_EXT_RE = re.compile(r"\.(ckpt|pt|pth|bin)$", re.IGNORECASE)
MEDIA_FILENAME_KEYS = {"image", "file", "video", "audio"}
TOKEN_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,39}$")
RESERVED_EXTRA_TOKENS = {"prompt", "negative", "seed", "width", "height", "length", "generate_audio"}
SAVE_PREVIEW_CLASSES = {
    "SaveImage", "SaveImageAdvanced", "PreviewImage", "SaveVideo", "VHS_VideoCombine", "SaveAnimatedWEBP",
    "SaveAnimatedPNG", "SaveAudio", "SaveAudioMP3", "PreviewAudio",
}
AUDIO_MUX_SAVE_CLASSES = {"VHS_VideoCombine", "SaveVideo", "SaveAudio", "SaveAudioMP3", "PreviewAudio", "CreateVideo"}

_REG_CACHE = None
_CLOUD_CACHE = None


class ToolError(Exception):
    def __init__(self, code, detail):
        super().__init__(detail)
        self.code = code
        self.detail = detail


def load_registry():
    global _REG_CACHE
    if _REG_CACHE is None:
        reg = {}
        p = Path(__file__).resolve().parent / "model_registry.json"
        try:
            if p.is_file():
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    reg = data
        except (OSError, ValueError):
            reg = {}
        core = set(CORE_CLASSES) | set(reg.get("core_classes") or [])
        packs = {k: list(v) for k, v in PACK_CLASSES.items()}
        for k, v in (reg.get("pack_classes") or {}).items():
            if isinstance(v, list):
                packs[k] = sorted(set(packs.get(k, [])) | {x for x in v if isinstance(x, str)})
        models = [m for m in (reg.get("models") or []) if isinstance(m, dict) and m.get("match")]
        if not models:
            cloud = load_cloud()
            models = [
                {
                    "id": m.get("id", ""),
                    "match": m["match"],
                    "folder": m["folder"],
                    "url": m.get("url", ""),
                    "size": m.get("size", 0),
                    "sha256": m.get("sha256", ""),
                    "gated": bool(m.get("gated_hf")),
                }
                for m in cloud.get("models", [])
                if isinstance(m, dict) and m.get("match") and m.get("folder")
            ]
        pack_repos = {
            k: dict(v) for k, v in (reg.get("pack_repos") or {}).items()
            if isinstance(k, str) and isinstance(v, dict) and v.get("git")
        }
        _REG_CACHE = {"models": models, "core_classes": core, "pack_classes": packs, "pack_repos": pack_repos}
    return _REG_CACHE


def load_cloud():
    global _CLOUD_CACHE
    if _CLOUD_CACHE is None:
        p = Path(__file__).resolve().parent / "cloud.json"
        try:
            _CLOUD_CACHE = json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {}
        except (OSError, ValueError):
            _CLOUD_CACHE = {}
    return _CLOUD_CACHE


def node_sort_key(nid):
    s = str(nid)
    return (0, int(s), "") if s.isdigit() else (1, 0, s)


def is_link(v, graph):
    return (
        isinstance(v, list)
        and len(v) == 2
        and isinstance(v[0], str)
        and v[0] in graph
        and isinstance(v[1], int)
        and not isinstance(v[1], bool)
    )


def is_iv_class(ct):
    low = ct.lower()
    return (
        ct in ("IVShotList", "IVLatentCache", "IVH3Cast")
        or ct.startswith("IV")
        or "iv-studio" in low
        or "iv_studio" in low
        or "ivstudio" in low
        or "viggle" in low
        or low.startswith("comfyui-iv-studio")
    )


def is_model_key(ct, key, val):
    if key in GENERIC_MODEL_KEY_CATEGORY:
        return True
    if key in ("model_name",) and isinstance(val, str):
        return True
    if key == "name" and ct == "ModelPatchLoader":
        return True
    return isinstance(val, str) and bool(MODEL_EXT_RE.search(val.strip()))


def _is_node_entry(v):
    return (
        isinstance(v, dict)
        and isinstance(v.get("class_type"), str)
        and isinstance(v.get("inputs", {}), dict)
    )


def validate_graph(graph):
    if not isinstance(graph, dict):
        raise ToolError("workflow_ui_format", UI_FORMAT_MESSAGE)
    if isinstance(graph.get("nodes"), list):
        raise ToolError("workflow_ui_format", UI_FORMAT_MESSAGE)
    clean = {}
    for k, v in graph.items():
        if _is_node_entry(v):
            clean[k] = v
        elif k in GRAPH_METADATA_KEYS or (k in GRAPH_METADATA_LIST_KEYS and isinstance(v, list)):
            continue
        else:
            raise ToolError("workflow_ui_format", UI_FORMAT_MESSAGE)
    if not clean:
        raise ToolError("workflow_ui_format", UI_FORMAT_MESSAGE)
    try:
        approx_bytes = len(json.dumps(clean, ensure_ascii=False).encode("utf-8"))
    except (TypeError, ValueError) as e:
        raise ToolError("invalid_graph", f"Workflow graph is not JSON-serializable: {e}") from None
    if approx_bytes > MAX_GRAPH_BYTES:
        raise ToolError("workflow_too_large", "Workflow JSON exceeds the 8 MB limit.")
    if len(clean) > MAX_NODES:
        raise ToolError("workflow_too_large", f"Workflow has {len(clean)} nodes (maximum {MAX_NODES}).")

    for nid, node in clean.items():
        ct = node.get("class_type", "")
        if is_iv_class(ct):
            raise ToolError(
                "iv_internal_nodes",
                f"Proprietary internal node class '{ct}' (from IV Studio / Viggle-Remake bundles) is not supported. "
                f"Replace node {nid} ({ct}) with standard ComfyUI nodes before importing.",
            )
        inputs = node.get("inputs") or {}
        for key, val in inputs.items():
            strs = []
            if isinstance(val, str):
                strs.append(val)
            elif isinstance(val, list) and not is_link(val, clean):
                strs.extend(x for x in val if isinstance(x, str))
            for s in strs:
                if "file://" in s.lower():
                    raise ToolError("bad_model_path", f"Node {nid} input '{key}' contains a forbidden file:// URI.")
                is_model = is_model_key(ct, key, s)
                if s.strip() and PICKLE_MODEL_EXT_RE.search(s.strip()) and not s.strip().lower().startswith(("http://", "https://")):
                    if is_model or key in GENERIC_MODEL_KEY_CATEGORY or "ckpt" in key.lower() or "model" in key.lower():
                        raise ToolError(
                            "unsafe_extension",
                            f"Node {nid} ({ct}) input '{key}' references pickle model format '{s}': only .safetensors or .gguf weights are allowed.",
                        )
                if (is_model or key in MEDIA_FILENAME_KEYS) and ".." in s:
                    raise ToolError(
                        "bad_model_path",
                        f"Node {nid} ({ct}) input '{key}' contains path traversal '..': {s!r}",
                    )
                if is_model and (s.startswith("/") or re.match(r"^[A-Za-z]:[\\/]", s)):
                    norm_parts = [p for p in s.replace("\\", "/").split("/") if p]
                    if not any(p in ALLOWED_MODEL_CATEGORIES for p in norm_parts):
                        raise ToolError(
                            "bad_model_path",
                            f"Node {nid} ({ct}) input '{key}' uses an absolute model path outside model categories: {s!r}",
                        )
    return clean


def parse_graph_from_payload(payload):
    if not isinstance(payload, dict):
        raise ToolError("workflow_ui_format", UI_FORMAT_MESSAGE)
    graph = None
    if "graph_json" in payload and (
        isinstance(payload["graph_json"], str)
        or (isinstance(payload["graph_json"], dict) and "class_type" not in payload["graph_json"])
    ):
        gj = payload["graph_json"]
        if isinstance(gj, str):
            if len(gj.encode("utf-8")) > MAX_GRAPH_BYTES:
                raise ToolError("workflow_too_large", "Workflow JSON exceeds the 8 MB limit.")
            try:
                graph = json.loads(gj)
            except ValueError as e:
                raise ToolError("invalid_json", f"graph_json is not valid JSON: {e}") from None
        else:
            graph = gj
    else:
        graph = payload
    return validate_graph(graph)


def is_primitive_node(graph, nid):
    n = graph.get(nid)
    return isinstance(n, dict) and n.get("class_type") in PRIMITIVE_CLASSES


def is_num_or_link(v, graph):
    return (type(v) in (int, float)) or is_link(v, graph)


def trace_conditioning(graph, nid, depth, visited, skip_empty):
    if depth > 6 or nid not in graph or nid in visited:
        return []
    visited = visited | {nid}
    node = graph[nid]
    ct = node.get("class_type", "")
    if ct == "ConditioningZeroOut":
        return []
    ins = node.get("inputs") or {}
    for key in ("prompt", "text"):
        v = ins.get(key)
        if isinstance(v, str) and (not skip_empty or v.strip() != ""):
            return [(nid, key)]
        if is_link(v, graph):
            src_nid = v[0]
            src = graph.get(src_nid) or {}
            src_ins = src.get("inputs") or {}
            for sk in ("text", "value", "string", "prompt"):
                sv = src_ins.get(sk)
                if isinstance(sv, str) and (not skip_empty or sv.strip() != ""):
                    return [(str(src_nid), sk)]
    out = []
    ordered_keys = sorted(
        ins.keys(),
        key=lambda k: (0 if k.startswith("conditioning_") else 1, k),
    )
    for k in ordered_keys:
        v = ins[k]
        follow = k.startswith("conditioning_") or k in CONDITIONING_KEYS
        if not follow and ct in CONDITIONING_WRAPPERS and is_link(v, graph):
            follow = True
        if follow and is_link(v, graph):
            for item in trace_conditioning(graph, v[0], depth + 1, visited, skip_empty):
                if item not in out:
                    out.append(item)
    return out


def _is_sampler_node(ct, ins):
    if ct in SAMPLER_EXACT or ct == "BasicGuider":
        return True
    if ct.startswith("KSampler") or ct.startswith("SamplerCustom") or "Guider" in ct:
        return True
    return "positive" in ins and "model" in ins


def _sampler_has_ref_latent(graph, nid):
    node = graph.get(nid) or {}
    ins = node.get("inputs") or {}
    stack = []
    for k in ("positive", "conditioning", "guider"):
        v = ins.get(k)
        if is_link(v, graph):
            stack.append(v[0])
    seen = set()
    steps = 0
    while stack and steps < 120:
        cur = stack.pop()
        steps += 1
        if cur in seen or cur not in graph:
            continue
        seen.add(cur)
        cn = graph.get(cur) or {}
        ct = str(cn.get("class_type") or "")
        if ct == "ReferenceLatent" or (ct.startswith("Reference") and "Latent" in ct):
            return True
        for v in (cn.get("inputs") or {}).values():
            if is_link(v, graph):
                stack.append(v[0])
    return False


def _length_capable_class(ct):
    return any(tok in ct for tok in ("Latent", "Video", "MiniMaxH3", "LTXV", "Wan", "Hunyuan", "Mochi", "Cosmos"))


def _primitive_default(graph, v):
    if is_link(v, graph) and is_primitive_node(graph, v[0]):
        pins = graph[v[0]].get("inputs") or {}
        for pk in ("value", "int", "float"):
            if type(pins.get(pk)) in (int, float):
                return pins[pk]
    return v if type(v) is int else 0


def extract_models(graph, reg):
    models = []
    seen_keys = set()
    reg_models = reg["models"]
    by_base = {}
    for entry in reg_models:
        base = str(entry.get("match", "")).replace("\\", "/").split("/")[-1].lower()
        if base:
            by_base.setdefault(base, []).append(entry)

    def match_entry(name, category):
        norm = name.replace("\\", "/").strip("/").lower()
        base = norm.split("/")[-1]
        candidates = list(by_base.get(base, []))
        if candidates:
            exact_cat = [e for e in candidates if category and str(e.get("folder", "")).split("/")[0] == category]
            if len(exact_cat) == 1:
                return exact_cat[0]
            for e in exact_cat or candidates:
                ef = str(e.get("folder", ""))
                if ef == category or ef.startswith(category + "/"):
                    sub = ef[len(category):].strip("/")
                    rel = (sub + "/" if sub else "") + str(e.get("match", ""))
                    if norm == rel.lower() or norm.endswith("/" + rel.lower()):
                        return e
            return candidates[0]
        for e in reg_models:
            m = str(e.get("match", "")).replace("\\", "/").lower()
            if m and (norm == m or norm.endswith("/" + m)):
                return e
        return None

    for nid in sorted(graph.keys(), key=node_sort_key):
        node = graph[nid]
        ct = node.get("class_type", "")
        ins = node.get("inputs") or {}
        found = {}
        loader_keys = LOADER_MODEL_KEYS.get(ct) or {}
        for k, cat in loader_keys.items():
            if k in ins:
                found[k] = cat
        for k, v in ins.items():
            if k in loader_keys:
                continue
            if isinstance(v, str) and k in GENERIC_MODEL_KEY_CATEGORY and v:
                found.setdefault(k, GENERIC_MODEL_KEY_CATEGORY[k])
        for k, v in ins.items():
            if not isinstance(v, str) or not v.strip():
                continue
            if k in found or k.lower() in SKIP_MODEL_INPUT_KEYS or is_link(v, graph):
                continue
            sv = v.strip()
            if MODEL_EXT_RE.search(sv) and not sv.lower().startswith(("http://", "https://")):
                kl = k.lower()
                if "lora" in kl:
                    cat = "loras"
                elif "clip" in kl or "text_encoder" in kl:
                    cat = "text_encoders"
                elif "vae" in kl:
                    cat = "vae"
                elif "controlnet" in kl:
                    cat = "controlnet"
                elif "ckpt" in kl or "checkpoint" in kl:
                    cat = "checkpoints"
                elif "upscale" in kl and "latent" in kl:
                    cat = "latent_upscale_models"
                elif "upscale" in kl:
                    cat = "upscale_models"
                else:
                    cat = "diffusion_models"
                found[k] = cat

        for k in sorted(found.keys()):
            v = ins.get(k)
            if not isinstance(v, str) or not v.strip() or is_link(v, graph):
                continue
            name = v
            category = found[k]
            if (nid, k, name) in seen_keys:
                continue
            seen_keys.add((nid, k, name))
            entry = match_entry(name, category)
            low_name = name.replace("\\", "/").lower()
            ltx25_file = ("ltx" in low_name and ("2.5" in low_name or "2_5" in low_name)) or low_name.startswith("ltx-2.5")
            if entry is not None:
                url = str(entry.get("url") or "")
                models.append({
                    "node_id": nid,
                    "input_key": k,
                    "name": name,
                    "category": category,
                    "folder": category,
                    "registry_id": str(entry.get("id") or ""),
                    "url": url,
                    "size": int(entry.get("size") or 0),
                    "sha256": str(entry.get("sha256") or ""),
                    "auto_download": bool(url) and url.startswith("https://"),
                    "gated": bool(entry.get("gated", False)) or (ltx25_file and "lightricks" in url.lower()),
                })
            else:
                models.append({
                    "node_id": nid,
                    "input_key": k,
                    "name": name,
                    "category": category,
                    "folder": category,
                    "registry_id": "",
                    "url": "",
                    "size": 0,
                    "sha256": "",
                    "auto_download": False,
                    "gated": bool(ltx25_file),
                })
    return models


def load_cm_node_map():
    """Load ComfyUI-Manager extension-node-map.json from cache or GitHub (never raises)."""
    try:
        cache_path = Path(os.environ.get("FLK_CM_NODE_MAP_PATH") or "data/tmp/cm_extension_node_map.json")
    except Exception:
        cache_path = Path("data/tmp/cm_extension_node_map.json")

    def read_cache():
        try:
            data = json.loads(cache_path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    try:
        if cache_path.is_file():
            age = time.time() - cache_path.stat().st_mtime
            if age < CM_MAP_MAX_AGE:
                return read_cache()
    except Exception:
        pass

    if os.environ.get("FLK_CM_NO_NETWORK") != "1":
        try:
            req = urllib.request.Request(CM_NODE_MAP_URL, headers={"User-Agent": "FlickStudio/1.0"})
            with urllib.request.urlopen(req, timeout=4) as resp:
                raw = resp.read(CM_MAP_MAX_BYTES + 1)
            if len(raw) > CM_MAP_MAX_BYTES:
                raise ValueError("extension-node-map.json exceeds 32 MiB")
            data = json.loads(raw.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("extension-node-map.json is not a JSON object")
            try:
                cache_path.parent.mkdir(parents=True, exist_ok=True)
                tmp_path = cache_path.with_name(cache_path.name + ".tmp")
                tmp_path.write_bytes(raw)
                os.replace(tmp_path, cache_path)
            except Exception:
                pass
            return data
        except Exception:
            return read_cache()
    return read_cache()


def _cm_pack_dir(git_url):
    if not isinstance(git_url, str) or not git_url.startswith("https://"):
        return None
    if "@" in git_url or re.search(r"\s", git_url) or any(seg == ".." for seg in git_url.split("/")):
        return None
    tail = git_url.rstrip("/").rsplit("/", 1)[-1]
    if tail.endswith(".git"):
        tail = tail[:-4]
    d = re.sub(r"[^A-Za-z0-9_.-]", "_", tail)
    if not d or len(d) > 120 or ".." in d or d.startswith(".") or d in (".", ".."):
        return None
    return d


def _cm_classes_for_value(val):
    if not isinstance(val, list):
        return []
    items = val
    if val and isinstance(val[0], list):
        items = val[0]
    return [x for x in items if isinstance(x, str) and x]


def _is_comfy_core_repo(git_url):
    u = str(git_url or "").strip().lower().rstrip("/")
    if u.endswith(".git"):
        u = u[:-4]
    return u in (
        "https://github.com/comfyanonymous/comfyui",
        "http://github.com/comfyanonymous/comfyui",
        "https://github.com/comfy-org/comfyui",
        "http://github.com/comfy-org/comfyui",
    )


def compute_packs_and_unknown(graph, reg):
    core = reg["core_classes"]
    packs = reg["pack_classes"]
    class_to_pack = {}
    for pack_id, classes in packs.items():
        for c in classes:
            class_to_pack.setdefault(c, pack_id)

    cloud_packs = {}
    for p in load_cloud().get("node_packs", []):
        if isinstance(p, dict):
            pid = p.get("id") or p.get("dir")
            if pid:
                cloud_packs[pid] = p
                if p.get("dir"):
                    cloud_packs[p["dir"]] = p

    node_classes = sorted({n.get("class_type", "") for n in graph.values()})
    unknown = []
    pack_ids = set()
    for ct in node_classes:
        if ct in core:
            continue
        if ct in class_to_pack:
            pack_ids.add(class_to_pack[ct])
            continue
        if ct.startswith("VHS_"):
            pack_ids.add("ComfyUI-VideoHelperSuite")
            continue
        if ct.startswith("LTXV"):
            pack_ids.add("ComfyUI-LTXVideo")
            continue
        unknown.append(ct)

    missing_packs = []
    packs_by_dir = {}
    pack_repos = reg.get("pack_repos") or {}
    for pid in sorted(pack_ids):
        entry = None
        p = cloud_packs.get(pid)
        if p is not None:
            git_url = str(p.get("git") or p.get("url") or "")
            if git_url.startswith("https://"):
                entry = {
                    "id": p.get("id") or pid,
                    "dir": p.get("dir") or pid,
                    "git": git_url,
                    "commit": p.get("commit") or "",
                }
        elif pid in pack_repos:
            rp = pack_repos[pid]
            git_url = str(rp.get("git") or "")
            default_dir = git_url.rstrip("/").rsplit("/", 1)[-1]
            if default_dir.endswith(".git"):
                default_dir = default_dir[:-4]
            if git_url.startswith("https://"):
                entry = {
                    "id": pid,
                    "dir": str(rp.get("dir") or default_dir or pid),
                    "git": git_url,
                    "commit": "",
                }
        if entry is not None and not _is_comfy_core_repo(entry.get("git")) and entry["dir"] not in packs_by_dir:
            cls_for_pid = sorted({c for c, pk in class_to_pack.items() if pk == pid and c in node_classes})
            if cls_for_pid:
                entry["classes"] = cls_for_pid
            packs_by_dir[entry["dir"]] = entry
            missing_packs.append(entry)

    cm_all = {}
    cm_map = load_cm_node_map()
    if isinstance(cm_map, dict):
        for git_url, val in cm_map.items():
            if _is_comfy_core_repo(git_url):
                continue
            d = _cm_pack_dir(git_url)
            if not d:
                continue
            for cls_name in _cm_classes_for_value(val):
                lst = cm_all.setdefault(cls_name, [])
                if all(existing[0] != d for existing in lst):
                    lst.append((d, git_url))

    preferred_hosts = ("github.com/kijai/comfyui-kjnodes", "github.com/kosinkadink/comfyui-videohelpersuite", "github.com/rgthree/rgthree-comfy", "github.com/lightricks/comfyui-ltxvideo")
    for ct in unknown:
        cands = cm_all.get(ct) or []
        if not cands:
            continue
        chosen = cands[0]
        if len(cands) > 1:
            pref = [c for c in cands if any(h in c[1].lower().rstrip("/") for h in preferred_hosts)]
            if len(pref) == 1:
                chosen = pref[0]
            else:
                continue
        d, git_url = chosen
        if d in packs_by_dir:
            existing = packs_by_dir[d]
            cls_list = existing.setdefault("classes", [])
            if ct not in cls_list:
                cls_list.append(ct)
        else:
            entry = {"id": d, "dir": d, "git": git_url, "commit": "", "classes": [ct]}
            packs_by_dir[d] = entry
            missing_packs.append(entry)
    return node_classes, unknown, missing_packs


def compute_output_node_ids(graph):
    candidates = {
        nid for nid, n in graph.items() if n.get("class_type") in OUTPUT_SAVE_CLASSES
    }
    consumers_of = set()
    for nid, n in graph.items():
        for v in (n.get("inputs") or {}).values():
            if is_link(v, graph):
                src = v[0]
                if src in candidates:
                    consumers_of.add(src)
    leaves = sorted(candidates - consumers_of, key=node_sort_key)
    if leaves:
        return leaves
    return sorted(candidates, key=node_sort_key)


def compute_output_candidates(graph):
    consumed = set()
    for node in graph.values():
        for v in (node.get("inputs") or {}).values():
            if is_link(v, graph):
                consumed.add(v[0])
    out = []
    skip_leaf_prefixes = ("Primitive", "Note", "Reroute")
    for nid in sorted(graph.keys(), key=node_sort_key):
        node = graph[nid]
        ct = node.get("class_type", "")
        is_save = ct in SAVE_PREVIEW_CLASSES
        is_leaf = nid not in consumed and not ct.startswith(skip_leaf_prefixes) and ct not in ("Int", "Float", "String", "easy seed")
        if not (is_save or is_leaf):
            continue
        meta = node.get("_meta") if isinstance(node.get("_meta"), dict) else {}
        label = meta.get("title") if isinstance(meta.get("title"), str) and meta.get("title") else ct
        out.append({"id": str(nid), "class_type": ct, "label": label})
    return out


def compute_audio_mux(graph, output_node_ids=None):
    """True when audio is linked into an output save/combine or upstream CreateVideo mux."""
    starts = []
    for nid in (output_node_ids or []):
        if nid in graph and nid not in starts:
            starts.append(nid)
    for nid in compute_output_node_ids(graph):
        if nid in graph and nid not in starts:
            starts.append(nid)
    for nid, n in graph.items():
        if n.get("class_type") in ("SaveVideo", "VHS_VideoCombine", "SaveAudio", "SaveAudioMP3", "PreviewAudio") and nid not in starts:
            starts.append(nid)

    visited = set()
    queue = list(starts)
    while queue:
        nid = queue.pop(0)
        if nid in visited or nid not in graph:
            continue
        visited.add(nid)
        node = graph[nid]
        ct = node.get("class_type", "")
        ins = node.get("inputs") or {}
        if ct in AUDIO_MUX_SAVE_CLASSES and is_link(ins.get("audio"), graph):
            return True
        for v in ins.values():
            if is_link(v, graph) and v[0] not in visited:
                queue.append(v[0])
    return False


def _suggest_frame_mode(graph, length_nodes):
    bound_len = [x for x in (length_nodes or []) if isinstance(x, dict) and x.get("bound", True)]
    if not bound_len:
        return "literal"
    cts = {n.get("class_type", "") for n in graph.values()}
    if any(c.startswith("LTXV") for c in cts):
        return "ltx_grid"
    if any(c.startswith("MiniMaxH3") for c in cts):
        return "h3_grid"
    return "fps_grid"


def _widget_spec_for(node, key):
    for holder_key in ("input", "input_spec", "_input_spec"):
        holder = node.get(holder_key)
        if isinstance(holder, dict):
            for group in ("required", "optional"):
                g = holder.get(group)
                if isinstance(g, dict) and isinstance(g.get(key), (list, tuple)) and g.get(key):
                    return list(g[key])
            if isinstance(holder.get(key), (list, tuple)) and holder.get(key):
                return list(holder[key])
    return None


def _candidate_token(nid, key):
    import hashlib
    base = re.sub(r"[^A-Za-z0-9_]", "_", str(key)).strip("_")
    if not base or not base[0].isalpha():
        base = "p_" + base
    base = base[:28].rstrip("_") or "param"
    h = hashlib.sha1(f"{nid}::{key}".encode("utf-8")).hexdigest()[:7]
    tok = f"{base}_{h}"[:39]
    return tok


def _extra_param_entry(nid, key, val, node, kind=None, options=None, bounds=None, token=None):
    ct = node.get("class_type", "")
    meta = node.get("_meta") if isinstance(node.get("_meta"), dict) else {}
    label_base = meta.get("title") if isinstance(meta.get("title"), str) and meta.get("title") else ct
    spec = _widget_spec_for(node, key)
    opts = list(options) if options else []
    has_min = False
    has_max = False
    mn = 0.0
    mx = 0.0
    if spec and isinstance(spec[0], list):
        opts = [str(x) for x in spec[0] if isinstance(x, (str, int, float))]
        if kind is None and opts:
            kind = "combo"
    if spec and len(spec) > 1 and isinstance(spec[1], dict):
        md = spec[1]
        if "min" in md and isinstance(md["min"], (int, float)) and not isinstance(md["min"], bool):
            has_min = True
            mn = float(md["min"])
        if "max" in md and isinstance(md["max"], (int, float)) and not isinstance(md["max"], bool):
            has_max = True
            mx = float(md["max"])
    if isinstance(bounds, dict):
        if isinstance(bounds.get("min"), (int, float)) and not isinstance(bounds.get("min"), bool):
            has_min, mn = True, float(bounds["min"])
        if isinstance(bounds.get("max"), (int, float)) and not isinstance(bounds.get("max"), bool):
            has_max, mx = True, float(bounds["max"])
    if kind is None:
        if type(val) is bool:
            kind = "bool"
        elif type(val) in (int, float):
            kind = "num"
        else:
            kind = "str"
    if kind == "combo" and not opts and isinstance(val, str):
        opts = []
    entry = {
        "token": token or _candidate_token(nid, key),
        "label": f"{label_base} — {key}",
        "kind": kind,
        "default_raw_json": json.dumps(val, ensure_ascii=False),
        "node_id": str(nid),
        "input_key": key,
        "min": mn,
        "max": mx,
        "has_min": has_min,
        "has_max": has_max,
        "options_json": json.dumps(opts, ensure_ascii=False) if opts else "[]",
    }
    return entry


def compute_extra_candidates(graph, bindings):
    bound_by_node = {}
    def mark(nid, key):
        bound_by_node.setdefault(str(nid), set()).add(key)

    for p in bindings.get("prompt_nodes") or []:
        mark(p.get("node_id"), p.get("input_key", "text"))
    for p in bindings.get("negative_nodes") or []:
        mark(p.get("node_id"), p.get("input_key", "text"))
    for s in bindings.get("seed_nodes") or []:
        mark(s.get("node_id"), s.get("input_key", "seed"))
    for s in bindings.get("size_nodes") or []:
        mark(s.get("node_id"), s.get("width_key", "width"))
        mark(s.get("node_id"), s.get("height_key", "height"))
    for s in bindings.get("length_nodes") or []:
        mark(s.get("node_id"), s.get("input_key", "length"))
    for arr in ("image_slots", "video_slots", "audio_slots"):
        for s in bindings.get(arr) or []:
            mark(s.get("node_id"), s.get("input_key"))

    out = []
    used_tokens = set()
    for nid in sorted(graph.keys(), key=node_sort_key):
        node = graph[nid]
        ct = node.get("class_type", "")
        ins = node.get("inputs") or {}
        skip = bound_by_node.get(str(nid), set())
        for k in sorted(ins.keys()):
            v = ins[k]
            if k in skip or k in MEDIA_FILENAME_KEYS or k == "generate_audio":
                continue
            if isinstance(v, list) or v is None:
                continue
            token = None
            if isinstance(v, str):
                is_lora_extra = (
                    k == "lora_name"
                    and v.strip().lower().endswith(".safetensors")
                    and "file://" not in v.lower()
                    and ".." not in v
                )
                if is_lora_extra:
                    token = "lora_name" if "lora_name" not in used_tokens else None
                elif "file://" in v.lower() or MODEL_EXT_RE.search(v.strip()):
                    continue
            elif type(v) not in (bool, int, float):
                continue
            opts = None
            spec = _widget_spec_for(node, k)
            if spec and isinstance(spec[0], list):
                opts = [str(x) for x in spec[0]]
            entry = _extra_param_entry(nid, k, v, node, kind=None, options=opts, token=token)
            used_tokens.add(entry["token"])
            out.append(entry)
    return out


def analyze_graph(graph, ref_token_style=None):
    graph = validate_graph(graph)
    reg = load_registry()

    neg_candidates = []
    pos_candidates = []
    samplers = []
    for nid in sorted(graph.keys(), key=node_sort_key):
        node = graph[nid]
        ins = node.get("inputs") or {}
        ct = node.get("class_type", "")
        if _is_sampler_node(ct, ins):
            samplers.append(nid)

    for nid in samplers:
        node = graph[nid]
        ins = node.get("inputs") or {}
        ct = node.get("class_type", "")
        neg_link = ins.get("negative")
        if is_link(neg_link, graph):
            for item in trace_conditioning(graph, neg_link[0], 0, set(), skip_empty=True):
                if item not in neg_candidates:
                    neg_candidates.append(item)

    neg_set = set(neg_candidates)
    negative_nodes = [{"node_id": nid, "input_key": k} for nid, k in neg_candidates]

    base_samplers = [s for s in samplers if not _sampler_has_ref_latent(graph, s)]
    refine_samplers = [s for s in samplers if _sampler_has_ref_latent(graph, s)]
    pos_samplers = base_samplers + refine_samplers
    for nid in pos_samplers:
        node = graph[nid]
        ins = node.get("inputs") or {}
        ct = node.get("class_type", "")
        starts = []
        if is_link(ins.get("positive"), graph):
            starts.append(ins["positive"][0])
        if is_link(ins.get("guider"), graph):
            gsrc = ins["guider"][0]
            gins = (graph.get(gsrc) or {}).get("inputs") or {}
            if is_link(gins.get("conditioning"), graph):
                starts.append(gins["conditioning"][0])
            elif gsrc not in starts and ct != "BasicGuider":
                starts.append(gsrc)
        if ct == "BasicGuider" or "Guider" in ct:
            if is_link(ins.get("conditioning"), graph):
                starts.append(ins["conditioning"][0])
        for src in starts:
            for item in trace_conditioning(graph, src, 0, set(), skip_empty=False):
                if item not in neg_set and item not in pos_candidates:
                    pos_candidates.append(item)

    for nid in sorted(graph.keys(), key=node_sort_key):
        node = graph[nid]
        if node.get("class_type") in ("MiniMaxH3ImageToVideo", "MiniMaxH3ReferenceToVideo"):
            ins = node.get("inputs") or {}
            if isinstance(ins.get("prompt"), str):
                item = (nid, "prompt")
                if item not in neg_set and item not in pos_candidates:
                    pos_candidates.append(item)

    if not pos_candidates:
        for nid in sorted(graph.keys(), key=node_sort_key):
            node = graph[nid]
            ct = node.get("class_type", "")
            ins = node.get("inputs") or {}
            if ct == "CLIPTextEncode" and isinstance(ins.get("text"), str):
                if (nid, "text") not in neg_set:
                    pos_candidates.append((nid, "text"))
                    break
            elif ct.startswith("MiniMaxH3"):
                for pk in ("prompt", "text"):
                    if isinstance(ins.get(pk), str) and (nid, pk) not in neg_set:
                        pos_candidates.append((nid, pk))
                        break
                if pos_candidates:
                    break

    prompt_nodes = [
        {"node_id": nid, "input_key": k, "is_primary": idx == 0, "bound": idx == 0}
        for idx, (nid, k) in enumerate(pos_candidates)
    ]

    seed_nodes = []
    size_nodes = []
    length_nodes = []
    image_slots = []
    video_slots = []
    audio_slots = []

    for nid in sorted(graph.keys(), key=node_sort_key):
        node = graph[nid]
        ct = node.get("class_type", "")
        ins = node.get("inputs") or {}
        meta = node.get("_meta") if isinstance(node.get("_meta"), dict) else {}
        label = meta.get("title") if isinstance(meta.get("title"), str) and meta.get("title") else ct

        seed_capable = (
            ct.startswith("KSampler") or ct.startswith("SamplerCustom") or ct == "RandomNoise"
            or "sampler" in ct.lower() or ct in ("SamplerCustomAdvanced", "easy seed")
        )
        if seed_capable:
            for sk in ("seed", "noise_seed"):
                sv = ins.get(sk)
                if type(sv) is int or (is_link(sv, graph) and is_primitive_node(graph, sv[0])):
                    seed_nodes.append({"node_id": nid, "input_key": sk, "bound": True})

        if ct not in MODEL_LOADER_CT and "Scheduler" not in ct:
            wv, hv = ins.get("width"), ins.get("height")
            if (type(wv) is int or is_link(wv, graph)) and (type(hv) is int or is_link(hv, graph)) and (wv is not None and hv is not None):
                if not (isinstance(wv, list) and not is_link(wv, graph)) and not (isinstance(hv, list) and not is_link(hv, graph)):
                    is_bound_size = (not is_link(wv, graph) and not is_link(hv, graph)) and (ct in BOUND_SIZE_CLASSES or (ct.startswith("Empty") and "Latent" in ct))
                    size_nodes.append({"node_id": nid, "width_key": "width", "height_key": "height", "bound": is_bound_size})

        if _length_capable_class(ct):
            for lk in ("length", "num_frames", "frames"):
                lv = ins.get(lk)
                if type(lv) is int or is_link(lv, graph):
                    length_nodes.append({
                        "node_id": nid,
                        "input_key": lk,
                        "default_value": int(_primitive_default(graph, lv) or 0),
                        "bound": True,
                    })
                    break

        if ct in ("LoadImage", "VHS_LoadImage"):
            dv = ins.get("image")
            image_slots.append({
                "node_id": nid,
                "input_key": "image",
                "token": f"img_{len(image_slots)}",
                "bound": True,
                "required": False,
                "label": label,
                "default_value": dv if isinstance(dv, str) else "",
            })
        elif ct == "LoadVideo" or ct == "VHS_LoadVideo":
            vk = "file" if ct == "LoadVideo" else "video"
            dv = ins.get(vk)
            video_slots.append({
                "node_id": nid,
                "input_key": vk,
                "token": f"vid_{len(video_slots)}",
                "bound": True,
                "required": False,
                "label": label,
                "default_value": dv if isinstance(dv, str) else "",
            })
        elif ct in ("LoadAudio", "VHS_LoadAudio"):
            dv = ins.get("audio")
            audio_slots.append({
                "node_id": nid,
                "input_key": "audio",
                "token": f"aud_{len(audio_slots)}",
                "bound": True,
                "required": False,
                "label": label,
                "default_value": dv if isinstance(dv, str) else "",
            })

    output_node_ids = compute_output_node_ids(graph)
    audio_mux = compute_audio_mux(graph, output_node_ids)
    length_default = int(length_nodes[0]["default_value"] or 0) if length_nodes else 0
    has_generate_audio_input = any(
        type((n.get("inputs") or {}).get("generate_audio")) is bool for n in graph.values()
    )
    rts = ref_token_style if ref_token_style in ("at_typed", "picture_n", "none") else "at_typed"

    bindings = {
        "prompt_nodes": prompt_nodes,
        "negative_nodes": negative_nodes,
        "seed_nodes": seed_nodes,
        "size_nodes": size_nodes,
        "length_nodes": length_nodes,
        "image_slots": image_slots,
        "video_slots": video_slots,
        "audio_slots": audio_slots,
        "output_node_ids": output_node_ids,
        "audio_mux": audio_mux,
        "length_default": length_default,
        "ref_token_style": rts,
    }
    if has_generate_audio_input:
        bindings["check_audio_toggle"] = True

    models = extract_models(graph, reg)
    node_classes, unknown_classes, missing_packs = compute_packs_and_unknown(graph, reg)
    covered_classes = {c for p in missing_packs for c in p.get("classes", [])}
    unmapped_classes = [c for c in unknown_classes if c not in covered_classes]
    kind = "video" if any(n.get("class_type") in VIDEO_OUTPUT_CLASSES for n in graph.values()) else "frame"
    auto_count = sum(1 for m in models if m["auto_download"])
    models_summary = {
        "total": len(models),
        "auto_download": auto_count,
        "manual": len(models) - auto_count,
        "total_size_bytes": sum(int(m.get("size") or 0) for m in models if m.get("auto_download")),
        "unresolved": [m["name"] for m in models if not m["auto_download"]],
    }
    extra_candidates = compute_extra_candidates(graph, bindings)
    frame_mode = _suggest_frame_mode(graph, length_nodes)

    return {
        "kind": kind,
        "bindings": bindings,
        "models": models,
        "node_classes": node_classes,
        "unknown_classes": unknown_classes,
        "unmapped_classes": unmapped_classes,
        "missing_packs": missing_packs,
        "models_summary": models_summary,
        "length_default": length_default,
        "frame_mode": frame_mode,
        "audio_mux": audio_mux,
        "output_candidates": compute_output_candidates(graph),
        "extra_candidates": extra_candidates,
        "extra_params": extra_candidates,
    }


def _primitive_input_key(pnode):
    pins = pnode.get("inputs")
    if not isinstance(pins, dict):
        pnode["inputs"] = {}
        pins = pnode["inputs"]
    for k in ("value", "int", "float"):
        if k in pins:
            return k
    for k, v in pins.items():
        if type(v) in (int, float):
            return k
    return "value"


def _is_model_input_key(ct, key, val):
    if key in GENERIC_MODEL_KEY_CATEGORY or key == "model_name":
        return True
    if key == "name" and ct == "ModelPatchLoader":
        return True
    return isinstance(val, str) and bool(MODEL_EXT_RE.search(val))


def render_template(graph_in, bindings_in, extra_params, ref_token_style=None, extra_param_options=None):
    graph_in = validate_graph(graph_in)
    graph = copy.deepcopy(graph_in)
    reg = load_registry()

    if not isinstance(bindings_in, dict):
        auto = analyze_graph(graph_in)
        b = copy.deepcopy(auto["bindings"])
        if isinstance(bindings_in, dict):
            b.update(bindings_in)
    else:
        b = copy.deepcopy(bindings_in)
        defaults = analyze_graph(graph_in)["bindings"]
        for k, v in defaults.items():
            b.setdefault(k, copy.deepcopy(v))

    rts = ref_token_style if ref_token_style is not None else b.get("ref_token_style", "at_typed")
    b["ref_token_style"] = rts if isinstance(rts, str) and rts else "at_typed"

    skipped = b.get("skipped_links") if isinstance(b.get("skipped_links"), list) else []
    skipped = copy.deepcopy(skipped)

    def record_skip(nid, key, token):
        item = {"node_id": nid, "input_key": key, "token": token}
        if item not in skipped:
            skipped.append(item)

    def apply_num(nid, key, token):
        node = graph.get(nid)
        if not isinstance(node, dict):
            return
        inputs = node.setdefault("inputs", {})
        if key not in inputs:
            return
        val = inputs[key]
        if is_link(val, graph_in):
            src_id = val[0]
            src = graph.get(src_id)
            if isinstance(src, dict) and src.get("class_type") in PRIMITIVE_CLASSES:
                pk = _primitive_input_key(src)
                src["inputs"][pk] = f"__FLK_NUM_{token}__"
            else:
                record_skip(nid, key, token)
            return
        if type(val) in (int, float):
            inputs[key] = f"__FLK_NUM_{token}__"

    def apply_str(nid, key, placeholder):
        node = graph.get(nid)
        if not isinstance(node, dict):
            return
        inputs = node.setdefault("inputs", {})
        val = inputs.get(key)
        if isinstance(val, str):
            inputs[key] = placeholder
            return
        if is_link(val, graph_in):
            src = graph.get(val[0])
            if isinstance(src, dict) and src.get("class_type") in PRIMITIVE_STR_CLASSES:
                pins = src.get("inputs")
                if isinstance(pins, dict):
                    for pk in ("value", "text", "string"):
                        if isinstance(pins.get(pk), str):
                            pins[pk] = placeholder
                            break

    for p in b.get("prompt_nodes") or []:
        if isinstance(p, dict) and p.get("bound", True):
            apply_str(p.get("node_id"), p.get("input_key", "text"), "__FLK_STR_prompt__")

    for n in b.get("negative_nodes") or []:
        if isinstance(n, dict) and n.get("bound", True):
            apply_str(n.get("node_id"), n.get("input_key", "text"), "__FLK_STR_negative__")

    for s in b.get("seed_nodes") or []:
        if isinstance(s, dict) and s.get("bound", True):
            apply_num(s.get("node_id"), s.get("input_key", "seed"), "seed")

    for s in b.get("size_nodes") or []:
        if isinstance(s, dict) and s.get("bound", True):
            nid = s.get("node_id")
            apply_num(nid, s.get("width_key") or "width", "width")
            apply_num(nid, s.get("height_key") or "height", "height")

    for s in b.get("length_nodes") or []:
        if isinstance(s, dict) and s.get("bound", True):
            apply_num(s.get("node_id"), s.get("input_key") or "length", "length")

    for slot_list, prefix in (("image_slots", "img"), ("video_slots", "vid"), ("audio_slots", "aud")):
        for idx, s in enumerate(b.get(slot_list) or []):
            if not isinstance(s, dict) or not s.get("bound", True):
                continue
            tok = s.get("token") or f"{prefix}_{idx}"
            if not isinstance(tok, str) or not TOKEN_RE.fullmatch(tok):
                continue
            apply_str(s.get("node_id"), s.get("input_key") or ("image" if prefix == "img" else "file"), f"__FLK_STR_{tok}__")

    normalized_extras = []
    for ep in extra_params or []:
        if not isinstance(ep, dict):
            continue
        token = ep.get("token")
        nid = ep.get("node_id")
        key = ep.get("input_key")
        kind = ep.get("kind")
        norm = dict(ep)
        try:
            norm["min"] = float(ep.get("min") or 0.0)
        except (TypeError, ValueError):
            norm["min"] = 0.0
        try:
            norm["max"] = float(ep.get("max") or 0.0)
        except (TypeError, ValueError):
            norm["max"] = 0.0
        norm["has_min"] = bool(ep.get("has_min", False))
        norm["has_max"] = bool(ep.get("has_max", False))
        opts_json = ep.get("options_json")
        if not isinstance(opts_json, str) or not opts_json:
            opts_val = ep.get("options")
            if isinstance(opts_val, list):
                opts_json = json.dumps(opts_val, ensure_ascii=False)
            else:
                opts_json = "[]"
        try:
            parsed_opts = json.loads(opts_json)
            if not isinstance(parsed_opts, list):
                opts_json = "[]"
        except (ValueError, TypeError):
            opts_json = "[]"
        norm["options_json"] = opts_json
        normalized_extras.append(norm)

        if not isinstance(token, str) or not TOKEN_RE.fullmatch(token) or token in RESERVED_EXTRA_TOKENS:
            continue
        if not isinstance(nid, str) or nid not in graph or not isinstance(key, str):
            continue
        if isinstance(extra_param_options, dict):
            opt_map_val = extra_param_options.get(f"{nid}::{key}") or extra_param_options.get(key)
            if isinstance(opt_map_val, list):
                norm["options_json"] = json.dumps(opt_map_val, ensure_ascii=False)
        node = graph[nid]
        ins = node.get("inputs") or {}
        if key not in ins:
            continue
        val = ins.get(key)
        if kind == "num":
            apply_num(nid, key, token)
        elif kind == "bool":
            if type(val) is not bool and not is_link(val, graph_in):
                continue
            if type(val) is bool:
                ins[key] = f"__FLK_BOOL_{token}__"
        elif kind in ("str", "combo"):
            if is_link(val, graph_in) or not isinstance(val, str):
                continue
            default_s = ""
            raw_def = ep.get("default_raw_json")
            if isinstance(raw_def, str) and raw_def:
                try:
                    dv = json.loads(raw_def)
                    if isinstance(dv, str):
                        default_s = dv
                except ValueError:
                    default_s = raw_def
            combined = val + "\n" + default_s
            if "file://" in combined.lower():
                continue
            if (_is_model_input_key(node.get("class_type", ""), key, val) or _is_model_input_key(node.get("class_type", ""), key, default_s)) and (".." in combined or ".." in default_s):
                continue
            ins[key] = f"__FLK_STR_{token}__"

    has_generate_audio_input = False
    for node in graph.values():
        ins = node.get("inputs") or {}
        if type(ins.get("generate_audio")) is bool:
            ins["generate_audio"] = "__FLK_BOOL_generate_audio__"
            has_generate_audio_input = True
    if has_generate_audio_input:
        b["check_audio_toggle"] = True

    b["skipped_links"] = skipped

    static_images = []
    for s in b.get("image_slots") or []:
        if not isinstance(s, dict) or s.get("bound", True):
            continue
        nid = s.get("node_id")
        node = graph.get(nid)
        fname = None
        if isinstance(node, dict) and node.get("class_type") == "LoadImage":
            cur = (node.get("inputs") or {}).get("image")
            if isinstance(cur, str) and cur and not cur.startswith("__FLK_"):
                fname = cur
        if fname is None and isinstance(s.get("default_value"), str) and s["default_value"]:
            fname = s["default_value"]
        if fname and fname not in static_images:
            static_images.append(fname)

    max_refs = sum(1 for s in (b.get("image_slots") or []) if isinstance(s, dict) and s.get("bound", True))

    out_ids = b.get("output_node_ids")
    if not isinstance(out_ids, list):
        out_ids = compute_output_node_ids(graph)
    b["output_node_ids"] = list(out_ids)
    audio_mux = compute_audio_mux(graph, out_ids)
    b["audio_mux"] = bool(audio_mux)

    template_str = json.dumps(graph, ensure_ascii=False)
    json.loads(template_str)
    if "file://" in template_str.lower():
        raise ToolError("bad_model_path", "Rendered template contains a forbidden file:// URI.")

    models = extract_models(graph_in, reg)
    _nc, _uc, missing_packs = compute_packs_and_unknown(graph_in, reg)
    len_nodes = b.get("length_nodes") or []
    length_default = int(len_nodes[0].get("default_value") or 0) if len_nodes and isinstance(len_nodes[0], dict) else 0
    b["length_default"] = length_default

    return {
        "template": template_str,
        "bindings": b,
        "bindings_json": b,
        "models_json": models,
        "node_packs_json": missing_packs,
        "static_images_json": static_images,
        "max_refs": max_refs,
        "frame_mode": _suggest_frame_mode(graph_in, len_nodes),
        "audio_mux": bool(audio_mux),
        "kind": "video" if any(n.get("class_type") in VIDEO_OUTPUT_CLASSES for n in graph_in.values()) else "frame",
        "length_default": length_default,
        "output_candidates": compute_output_candidates(graph_in),
        "extra_params": normalized_extras,
        "extra_params_json": normalized_extras,
    }


def run_mode(mode, input_path):
    p = Path(input_path)
    try:
        fsize = p.stat().st_size
    except OSError as e:
        raise ToolError("input_not_found", f"Cannot read input file {input_path}: {e}") from None
    if fsize > MAX_INPUT_FILE_BYTES:
        raise ToolError("workflow_too_large", "Input file exceeds size limit.")
    raw = p.read_bytes()
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as e:
        raise ToolError("invalid_json", f"Input file is not valid UTF-8 JSON: {e}") from None

    if mode == "analyze":
        graph = parse_graph_from_payload(payload)
        rts = payload.get("ref_token_style") if isinstance(payload, dict) else None
        return analyze_graph(graph, ref_token_style=rts)
    if mode == "template":
        if not isinstance(payload, dict) or "graph_json" not in payload:
            raise ToolError("invalid_input", "template input must be a JSON object containing graph_json.")
        graph = parse_graph_from_payload(payload)
        rts = payload.get("ref_token_style")
        return render_template(
            graph,
            payload.get("bindings"),
            payload.get("extra_params") or [],
            ref_token_style=rts,
            extra_param_options=payload.get("extra_param_options"),
        )
    raise ToolError("unknown_mode", f"Unknown mode '{mode}'. Expected 'analyze' or 'template'.")


def main(argv):
    if len(argv) != 3:
        sys.stdout.write(json.dumps({"error": "usage", "detail": "Usage: pod_graph_tool.py <analyze|template> <input.json_path>"}) + "\n")
        return 3
    try:
        result = run_mode(argv[1], argv[2])
    except ToolError as e:
        sys.stdout.write(json.dumps({"error": e.code, "detail": e.detail}, ensure_ascii=False) + "\n")
        return 3
    except Exception as e:
        sys.stdout.write(json.dumps({"error": "invalid_input", "detail": f"{type(e).__name__}: {e}"}, ensure_ascii=False) + "\n")
        return 3
    sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
