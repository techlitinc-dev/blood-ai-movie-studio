#!/usr/bin/env python3
"""Offline stdlib unittest coverage for pod_graph_tool CM/pack/template changes and Civitai gate auth."""

import contextlib
import importlib.util
import io
import json
import os
import sys
import tempfile
import time
import types
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import model_downloader
import pod_graph_tool

GATE_PATH = HERE / "gate.py"
_GATE_MOD = None


def _get_gate(volume_mount):
    global _GATE_MOD
    if _GATE_MOD is not None:
        return _GATE_MOD
    stubbed = importlib.util.find_spec("aiohttp") is None
    if stubbed:
        stub = types.ModuleType("aiohttp")
        stub.ClientSession = object
        stub.ClientTimeout = object
        stub.web = types.SimpleNamespace()
        sys.modules["aiohttp"] = stub
    try:
        with mock.patch.dict(os.environ, {"VOLUME_MOUNT": str(volume_mount), "FLK_TOKEN": "unit-test-token"}):
            spec = importlib.util.spec_from_file_location("flick_gate_under_test", str(GATE_PATH))
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
    finally:
        if stubbed:
            sys.modules.pop("aiohttp", None)
    _GATE_MOD = mod
    return mod


class PodGraphToolTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp_path = Path(self._tmp.name)
        patcher = mock.patch.dict(os.environ, {
            "FLK_CM_NO_NETWORK": "1",
            "FLK_CM_NODE_MAP_PATH": str(self.tmp_path / "cm_node_map.json"),
        })
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_two_pass_refiner_prompt_seed_size_output_and_models(self):
        graph = {
            "1": {"class_type": "VAELoader", "inputs": {"vae_name": "qwen_image_vae.safetensors"}},
            "2": {"class_type": "ModelSamplingAuraFlow", "inputs": {"shift": 5, "sampling": "flow", "model": ["142", 0]}},
            "5": {"class_type": "CLIPTextEncode", "inputs": {"text": ["101", 0], "clip": ["6", 0]}},
            "6": {"class_type": "CLIPLoader", "inputs": {"clip_name": "qwen3vl_4b_fp8_scaled.safetensors", "type": "krea2", "device": "default"}},
            "7": {"class_type": "CLIPTextEncode", "inputs": {"text": "blurry, low quality", "clip": ["6", 0]}},
            "10": {"class_type": "EmptyLatentImage", "inputs": {"width": 2048, "height": 2048, "batch_size": 1}},
            "14": {"class_type": "UNETLoader", "inputs": {"unet_name": "Krea2-Turbo-bf16.safetensors", "weight_dtype": "default"}},
            "46": {"class_type": "PreviewImage", "inputs": {"images": ["65", 0]}},
            "48": {"class_type": "SamplerCustomAdvanced", "inputs": {"guider": ["52", 0], "latent_image": ["59", 0], "noise": ["50", 0]}},
            "50": {"class_type": "RandomNoise", "inputs": {"noise_seed": 289499698988964}},
            "51": {"class_type": "VAELoader", "inputs": {"vae_name": "flux2-vae.safetensors"}},
            "52": {"class_type": "CFGGuider", "inputs": {"cfg": 1, "model": ["63", 0], "positive": ["60", 0], "negative": ["61", 0]}},
            "53": {"class_type": "Flux2Scheduler", "inputs": {"steps": 2, "width": ["58", 0], "height": ["58", 1]}},
            "54": {"class_type": "CLIPTextEncode", "inputs": {"text": "Upscale the image in high definition", "clip": ["62", 0]}},
            "56": {"class_type": "ImageScaleToTotalPixels", "inputs": {"upscale_method": "nearest-exact", "megapixels": 4, "resolution_steps": 2, "image": ["91", 0]}},
            "57": {"class_type": "VAEEncode", "inputs": {"pixels": ["56", 0], "vae": ["51", 0]}},
            "58": {"class_type": "GetImageSize", "inputs": {"image": ["56", 0]}},
            "59": {"class_type": "EmptyFlux2LatentImage", "inputs": {"width": ["58", 0], "height": ["58", 1], "batch_size": 1}},
            "60": {"class_type": "ReferenceLatent", "inputs": {"conditioning": ["54", 0], "latent": ["57", 0]}},
            "55": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["54", 0]}},
            "61": {"class_type": "ReferenceLatent", "inputs": {"conditioning": ["55", 0], "latent": ["57", 0]}},
            "62": {"class_type": "CLIPLoader", "inputs": {"clip_name": "qwen_3_8b.safetensors", "type": "flux2", "device": "default"}},
            "63": {"class_type": "UNETLoader", "inputs": {"unet_name": "flux-2-klein-9b.safetensors", "weight_dtype": "default"}},
            "64": {"class_type": "ColorMatch", "inputs": {"method": "mkl", "strength": 0.8, "multithread": True, "image_ref": ["56", 0], "image_target": ["49", 0]}},
            "65": {"class_type": "ImageSharpen", "inputs": {"sharpen_radius": 1, "sigma": 0.3, "alpha": 0.3, "image": ["64", 0]}},
            "91": {"class_type": "VAEDecode", "inputs": {"samples": ["139", 0], "vae": ["1", 0]}},
            "101": {"class_type": "CR Text", "inputs": {"text": "main portrait prompt"}},
            "120": {"class_type": "PreviewImage", "inputs": {"images": ["91", 0]}},
            "139": {"class_type": "SamplerCustom", "inputs": {"add_noise": False, "noise_seed": 914645727164822, "cfg": 1, "model": ["2", 0], "positive": ["5", 0], "negative": ["7", 0], "latent_image": ["10", 0]}},
            "141": {"class_type": "BasicScheduler", "inputs": {"scheduler": "beta", "steps": 7, "denoise": 1, "model": ["2", 0]}},
            "142": {"class_type": "LoraLoaderModelOnly", "inputs": {"lora_name": "Famegrid Standard Krea 2.safetensors", "strength_model": 0.9, "model": ["14", 0]}},
        }
        cm_mock = {"https://github.com/Suzie1/ComfyUI_Comfyroll_CustomNodes": [["CR Text"], {}]}
        with mock.patch.object(pod_graph_tool, "load_cm_node_map", return_value=cm_mock):
            a = pod_graph_tool.analyze_graph(graph)
        b = a["bindings"]
        self.assertEqual(b["prompt_nodes"][0], {"node_id": "101", "input_key": "text", "is_primary": True, "bound": True})
        self.assertEqual(b["prompt_nodes"][1], {"node_id": "54", "input_key": "text", "is_primary": False, "bound": False})
        self.assertEqual(b["negative_nodes"], [{"node_id": "7", "input_key": "text"}])
        self.assertEqual(b["size_nodes"], [
            {"node_id": "10", "width_key": "width", "height_key": "height", "bound": True},
            {"node_id": "59", "width_key": "width", "height_key": "height", "bound": False},
        ])
        self.assertEqual(b["output_node_ids"], ["46", "120"])
        self.assertEqual(a["unmapped_classes"], [])
        pack_map = {p["git"]: p.get("classes", []) for p in a["missing_packs"]}
        self.assertEqual(set(pack_map), {
            "https://github.com/Suzie1/ComfyUI_Comfyroll_CustomNodes",
            "https://github.com/kijai/ComfyUI-KJNodes",
        })
        self.assertIn("ColorMatch", pack_map["https://github.com/kijai/ComfyUI-KJNodes"])
        self.assertEqual(a["models_summary"]["unresolved"], [])
        self.assertTrue(all(m["auto_download"] for m in a["models"]))
        klein = [m for m in a["models"] if m["name"] == "flux-2-klein-9b.safetensors"][0]
        self.assertTrue(klein["gated"])

        rt = pod_graph_tool.render_template(graph, b, [{"token": "lora_name", "node_id": "142", "input_key": "lora_name", "kind": "str", "min": 0, "max": 0}])
        tpl = json.loads(rt["template"])
        self.assertEqual(tpl["101"]["inputs"]["text"], "__FLK_STR_prompt__")
        self.assertEqual(tpl["54"]["inputs"]["text"], "Upscale the image in high definition")
        self.assertEqual(tpl["7"]["inputs"]["text"], "__FLK_STR_negative__")
        self.assertEqual(tpl["10"]["inputs"]["width"], "__FLK_NUM_width__")
        self.assertEqual(tpl["59"]["inputs"]["width"], ["58", 0])
        self.assertEqual(tpl["139"]["inputs"]["noise_seed"], "__FLK_NUM_seed__")
        self.assertEqual(tpl["50"]["inputs"]["noise_seed"], "__FLK_NUM_seed__")
        self.assertEqual(tpl["142"]["inputs"]["lora_name"], "__FLK_STR_lora_name__")

    def test_cm_ambiguous_class_without_preferred_pack_left_unmapped(self):
        graph = {"1": {"class_type": "SomeCollidingNode", "inputs": {}}}
        cm_map = {
            "https://github.com/randoma/tiny-pack-a": [["SomeCollidingNode"], {}],
            "https://github.com/randomb/tiny-pack-b": [["SomeCollidingNode"], {}],
        }
        with mock.patch.object(pod_graph_tool, "load_cm_node_map", return_value=cm_map):
            a = pod_graph_tool.analyze_graph(graph)
        self.assertEqual(a["missing_packs"], [])
        self.assertIn("SomeCollidingNode", a["unmapped_classes"])

    def test_core_new_nodes_and_cm_core_repo_collision_excluded(self):
        graph = {
            "1": {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_image_pruned_int8_convrot.safetensors", "weight_dtype": "default"}},
            "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors", "type": "minimax", "device": "default"}},
            "6": {"class_type": "SamplerCustom", "inputs": {"model": ["1", 0], "add_noise": True, "noise_seed": 123, "cfg": 1, "sigmas": ["9", 0]}},
            "9": {"class_type": "ManualSigmas", "inputs": {"sigmas": "1.0, 0.5, 0.0"}},
            "13": {"class_type": "SaveImageAdvanced", "inputs": {"images": ["14", 0], "filename_prefix": "ComfyUI"}},
            "14": {"class_type": "VAEDecode", "inputs": {"samples": ["6", 0]}},
            "20": {"class_type": "ResolutionSelector", "inputs": {"aspect_ratio": "16:9 (Widescreen)", "megapixels": 8, "multiple": 32}},
            "39": {"class_type": "MiniMaxH3PromptWeight", "inputs": {"model": ["1", 0], "text": "portrait (lips:1.5)", "width": ["20", 0], "height": ["20", 1]}},
        }
        cm_map = {
            "https://github.com/ComfyUI/ResolutionSelector": [["ResolutionSelector"], {}],
            "https://github.com/comfyanonymous/ComfyUI": [["SaveImageAdvanced", "ResolutionSelector"], {}],
            "https://github.com/Comfy-Org/ComfyUI": [["SaveImageAdvanced"], {}],
            "https://github.com/kijai/ComfyUI-KJNodes": [["MiniMaxH3PromptWeight"], {}],
        }
        with mock.patch.object(pod_graph_tool, "load_cm_node_map", return_value=cm_map):
            a = pod_graph_tool.analyze_graph(graph)
        self.assertEqual(a["kind"], "frame")
        self.assertEqual(a["unknown_classes"], ["MiniMaxH3PromptWeight"])
        self.assertEqual(a["unmapped_classes"], [])
        pack_gits = {p["git"] for p in a["missing_packs"]}
        self.assertEqual(pack_gits, {"https://github.com/kijai/ComfyUI-KJNodes"})
        for p in a["missing_packs"]:
            self.assertFalse(pod_graph_tool._is_comfy_core_repo(p["git"]))
        self.assertEqual(a["bindings"]["output_node_ids"], ["13"])
        clip = [m for m in a["models"] if m["name"] == "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"][0]
        self.assertTrue(clip["auto_download"])
        self.assertEqual(clip["folder"], "text_encoders")
        self.assertTrue(clip["url"].startswith("https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/"))

    def test_api_graph_metadata_accepted_and_ui_format_rejected(self):
        payload = {
            "1": {"class_type": "EmptyLatentImage", "inputs": {"width": 512, "height": 512, "batch_size": 1}},
            "2": {"class_type": "CLIPTextEncode", "inputs": {"text": "hello", "clip": ["3", 0]}},
            "3": {"class_type": "CLIPLoader", "inputs": {"clip_name": "clip.safetensors", "type": "stable_diffusion"}},
            "extra": {"ds": {"scale": 1.0}, "workflow_info": {"note": "metadata"}},
            "version": 0.4,
            "config": {"links_ontop": True},
            "ds": {"scale": 0.8, "offset": [10, 20]},
            "groups": [{"title": "grp"}],
            "links": [[1, 1, 0, 2, 1, "CONDITIONING"]],
        }
        clean = pod_graph_tool.parse_graph_from_payload(payload)
        self.assertEqual(set(clean.keys()), {"1", "2", "3"})
        self.assertEqual(set(pod_graph_tool.validate_graph(payload).keys()), {"1", "2", "3"})

        a = pod_graph_tool.analyze_graph(payload)
        self.assertEqual(set(a["node_classes"]), {"EmptyLatentImage", "CLIPTextEncode", "CLIPLoader"})
        self.assertTrue(all(c["id"] in clean for c in a["output_candidates"]))

        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "wf.json"
            p.write_text(json.dumps(payload), encoding="utf-8")
            out_buf = io.StringIO()
            with contextlib.redirect_stdout(out_buf):
                rc = pod_graph_tool.main(["pod_graph_tool.py", "analyze", str(p)])
            self.assertEqual(rc, 0, out_buf.getvalue())
            out = json.loads(out_buf.getvalue())
            self.assertNotIn("extra", out["output_candidates"])

        bad_payloads = [
            {"nodes": [{"id": 1, "type": "KSampler"}], "links": []},
            {"nodes": [{"id": 1, "type": "KSampler"}]},
            {"1": {"class_type": "KSampler", "inputs": {}}, "rogue_key": {"foo": "bar"}},
            {"extra": {"only": "metadata"}},
            [1, 2, 3],
        ]
        for bad in bad_payloads:
            with self.assertRaises(pod_graph_tool.ToolError) as ctx:
                pod_graph_tool.parse_graph_from_payload(bad)
            self.assertEqual(ctx.exception.code, "workflow_ui_format")

        # Links as non-list on a non-node value is not ignored
        with self.assertRaises(pod_graph_tool.ToolError) as ctx:
            pod_graph_tool.validate_graph({"1": {"class_type": "KSampler", "inputs": {}}, "links": {"a": 1}})
        self.assertEqual(ctx.exception.code, "workflow_ui_format")

    def test_size_nodes_bound_and_render_template(self):
        g = {
            "1": {"class_type": "EmptyLatentImage", "inputs": {"width": 512, "height": 512, "batch_size": 1}},
            "2": {"class_type": "ImageScale", "inputs": {"image": ["4", 0], "width": 1024, "height": 768, "upscale_method": "lanczos", "crop": "disabled"}},
            "3": {"class_type": "EmptyHunyuanLatentVideo", "inputs": {"width": 640, "height": 360, "length": 33}},
            "4": {"class_type": "VAEDecode", "inputs": {"samples": ["1", 0], "vae": ["5", 0]}},
            "5": {"class_type": "VAELoader", "inputs": {"vae_name": "v.safetensors"}},
            "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "keep me"}},
        }
        a = pod_graph_tool.analyze_graph(g)
        sizes = {s["node_id"]: s for s in a["bindings"]["size_nodes"]}
        self.assertTrue(sizes["1"]["bound"])
        self.assertFalse(sizes["2"]["bound"])
        self.assertTrue(sizes["3"]["bound"])
        for s in sizes.values():
            self.assertEqual(set(s.keys()), {"node_id", "width_key", "height_key", "bound"})

        bindings = {
            "size_nodes": a["bindings"]["size_nodes"],
            "prompt_nodes": [{"node_id": "6", "input_key": "text", "bound": False}],
        }
        r = pod_graph_tool.render_template(g, bindings, [])
        tpl = json.loads(r["template"])
        self.assertEqual(tpl["1"]["inputs"]["width"], "__FLK_NUM_width__")
        self.assertEqual(tpl["1"]["inputs"]["height"], "__FLK_NUM_height__")
        self.assertEqual(tpl["3"]["inputs"]["width"], "__FLK_NUM_width__")
        self.assertEqual(tpl["2"]["inputs"]["width"], 1024)
        self.assertEqual(tpl["2"]["inputs"]["height"], 768)
        self.assertEqual(tpl["6"]["inputs"]["text"], "keep me")

    def test_image_slots_primitive_str_links_and_prompt_key(self):
        g = {
            "1": {"class_type": "LoadImage", "inputs": {"image": "first.png"}},
            "2": {"class_type": "VHS_LoadImage", "inputs": {"image": "second.png"}},
            "3": {"class_type": "VHS_LoadImage", "inputs": {"image": ["5", 0]}},
            "4": {"class_type": "CustomPromptBox", "inputs": {"custom_prompt": ["6", 0]}},
            "5": {"class_type": "String", "inputs": {"text": "from_string_node.png"}},
            "6": {"class_type": "PrimitiveNode", "inputs": {"value": "primitive default"}},
            "7": {"class_type": "LoadImageMask", "inputs": {"image": "mask.png", "channel": "red"}},
            "8": {"class_type": "LoadImage", "inputs": {"image": ["10", 0]}},
            "10": {"class_type": "ImageScale", "inputs": {"width": 64, "height": 64}},
            "11": {"class_type": "SaveImage", "inputs": {"images": ["2", 0]}},
        }
        a = pod_graph_tool.analyze_graph(g)
        slots = a["bindings"]["image_slots"]
        self.assertEqual(
            [(s["node_id"], s["token"]) for s in slots],
            [("1", "img_0"), ("2", "img_1"), ("3", "img_2"), ("8", "img_3")],
        )
        for s in slots:
            self.assertIs(s["bound"], True)
            self.assertIs(s["required"], False)

        bindings = {
            "image_slots": slots,
            "prompt_nodes": [{"node_id": "4", "input_key": "custom_prompt", "bound": True}],
        }
        r = pod_graph_tool.render_template(g, bindings, [])
        tpl_str = r["template"]
        tpl = json.loads(tpl_str)
        self.assertEqual(tpl["1"]["inputs"]["image"], "__FLK_STR_img_0__")
        self.assertEqual(tpl["2"]["inputs"]["image"], "__FLK_STR_img_1__")
        # Primitive source nodes get the full token written into their string input; link array preserved
        self.assertEqual(tpl["3"]["inputs"]["image"], ["5", 0])
        self.assertEqual(tpl["5"]["inputs"]["text"], "__FLK_STR_img_2__")
        self.assertEqual(tpl["4"]["inputs"]["custom_prompt"], ["6", 0])
        self.assertEqual(tpl["6"]["inputs"]["value"], "__FLK_STR_prompt__")
        self.assertEqual(tpl["10"]["inputs"]["width"], 64)

        # Simulate Blood's quoted-token substitution: JSON must parse back to injected strings
        substituted = tpl_str.replace('"__FLK_STR_prompt__"', json.dumps('a "quoted" prompt'))
        substituted = substituted.replace('"__FLK_STR_img_1__"', json.dumps("uploaded/ref image.png"))
        sub_obj = json.loads(substituted)
        self.assertEqual(sub_obj["6"]["inputs"]["value"], 'a "quoted" prompt')
        self.assertEqual(sub_obj["2"]["inputs"]["image"], "uploaded/ref image.png")

        # Non-primitive linked LoadImage (auto slot img_3 on node 8) never has its link array overwritten
        self.assertEqual(tpl["8"]["inputs"]["image"], ["10", 0])
        manual = {
            "image_slots": [{"node_id": "8", "input_key": "image", "token": "img_9", "bound": True}],
            "prompt_nodes": [],
        }
        r2 = pod_graph_tool.render_template(g, manual, [])
        tpl2 = json.loads(r2["template"])
        self.assertEqual(tpl2["8"]["inputs"]["image"], ["10", 0])
        self.assertEqual(tpl2["10"]["inputs"]["width"], 64)

        # StringNode with 'string' key and PrimitiveString with 'text' fallback
        g3 = {
            "1": {"class_type": "StringLiteral", "inputs": {"string": "lit"}},
            "2": {"class_type": "CustomPromptBox", "inputs": {"prompt": ["1", 0]}},
        }
        r3 = pod_graph_tool.render_template(g3, {"prompt_nodes": [{"node_id": "2", "input_key": "prompt", "bound": True}]}, [])
        self.assertEqual(json.loads(r3["template"])["1"]["inputs"]["string"], "__FLK_STR_prompt__")

        # 40-char token accepted, 41-char token rejected
        tok40 = "A" + "b" * 39
        tok41 = "A" + "b" * 40
        self.assertIsNotNone(pod_graph_tool.TOKEN_RE.fullmatch(tok40))
        self.assertIsNone(pod_graph_tool.TOKEN_RE.fullmatch(tok41))

    def test_clip_vision_folder_and_subfolder_checkpoint(self):
        g = {
            "1": {"class_type": "CLIPVisionLoader", "inputs": {"clip_name": "clip_vit_h.safetensors"}},
            "2": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "sdxl/my.safetensors"}},
            "3": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "base.safetensors"}},
        }
        models = pod_graph_tool.analyze_graph(g)["models"]
        clip_entries = [m for m in models if m["node_id"] == "1"]
        self.assertEqual(len(clip_entries), 1)
        self.assertEqual(clip_entries[0]["category"], "clip_vision")
        self.assertEqual(clip_entries[0]["folder"].split("/")[0], "clip_vision")

        ck = [m for m in models if m["node_id"] == "2"]
        self.assertEqual(len(ck), 1)
        self.assertEqual(ck[0]["name"], "sdxl/my.safetensors")
        self.assertEqual(ck[0]["folder"], "checkpoints")
        self.assertEqual(ck[0]["category"], "checkpoints")
        self.assertEqual(
            set(ck[0].keys()),
            {"node_id", "input_key", "name", "category", "folder", "registry_id", "url", "size", "sha256", "auto_download", "gated"},
        )
        # No input key emitted twice with conflicting folders on the same node
        pairs = [(m["node_id"], m["input_key"]) for m in models]
        self.assertEqual(len(pairs), len(set(pairs)))

    def test_cm_offline_cache_mapping_and_dir_dedupe(self):
        cm_path = self.tmp_path / "cm_node_map.json"
        cm_map = {
            "https://github.com/acme/ComfyUI-AcmePack.git": [["AcmeNodeOne", "AcmeNodeTwo"], {"title": "Acme"}],
            "https://github.com/acme/ComfyUI-AcmePack": [["AcmeNodeOne"]],
            "https://github.com/other/PlainListRepo": ["PlainListClass"],
            "https://evil.example.com/@bad/repo": [["BadAtClass"]],
            "https://github.com/bad space/repo": [["BadSpaceClass"]],
            "http://github.com/insecure/repo": [["HttpOnlyClass"]],
            "https://github.com/o/../repo": [["DotDotClass"]],
        }
        cm_path.write_text(json.dumps(cm_map), encoding="utf-8")
        g = {
            "1": {"class_type": "AcmeNodeOne", "inputs": {}},
            "2": {"class_type": "AcmeNodeTwo", "inputs": {}},
            "3": {"class_type": "PlainListClass", "inputs": {}},
            "4": {"class_type": "BadAtClass", "inputs": {}},
            "5": {"class_type": "BadSpaceClass", "inputs": {}},
            "6": {"class_type": "HttpOnlyClass", "inputs": {}},
            "7": {"class_type": "DotDotClass", "inputs": {}},
            "8": {"class_type": "TrulyUnknownNodeZZZ", "inputs": {}},
            "9": {"class_type": "VHS_VideoCombine", "inputs": {}},
        }
        with mock.patch.object(pod_graph_tool.urllib.request, "urlopen", side_effect=AssertionError("network called")):
            d = pod_graph_tool.analyze_graph(g)

        for p in d["missing_packs"]:
            self.assertTrue(p["git"].startswith("https://"), p)
        dirs = [p["dir"] for p in d["missing_packs"]]
        self.assertEqual(len(dirs), len(set(dirs)), dirs)
        by_dir = {p["dir"]: p for p in d["missing_packs"]}
        self.assertIn("ComfyUI-AcmePack", by_dir)
        acme = by_dir["ComfyUI-AcmePack"]
        self.assertEqual(acme["id"], "ComfyUI-AcmePack")
        self.assertEqual(acme["git"], "https://github.com/acme/ComfyUI-AcmePack.git")
        self.assertEqual(acme["commit"], "")
        self.assertEqual(sorted(acme["classes"]), ["AcmeNodeOne", "AcmeNodeTwo"])
        self.assertEqual(by_dir["PlainListRepo"]["classes"], ["PlainListClass"])
        self.assertTrue(by_dir["ComfyUI-VideoHelperSuite"]["git"].startswith("https://"))

        self.assertIn("TrulyUnknownNodeZZZ", d["unmapped_classes"])
        self.assertIn("BadAtClass", d["unmapped_classes"])
        self.assertIn("HttpOnlyClass", d["unmapped_classes"])
        for covered in ("AcmeNodeOne", "AcmeNodeTwo", "PlainListClass"):
            self.assertNotIn(covered, d["unmapped_classes"])
            self.assertIn(covered, d["unknown_classes"])

        # Keys of analyze output unchanged
        expected_keys = {
            "kind", "bindings", "models", "node_classes", "unknown_classes", "unmapped_classes",
            "missing_packs", "models_summary", "length_default", "frame_mode", "audio_mux",
            "output_candidates", "extra_candidates", "extra_params",
        }
        self.assertEqual(set(d.keys()), expected_keys)

    def test_cm_network_failure_fallback_and_cli_exit_zero(self):
        repo_cm_cache = REPO_ROOT / "data" / "tmp" / "cm_extension_node_map.json"
        repo_existed_before = repo_cm_cache.exists()
        missing_cache = self.tmp_path / "does_not_exist" / "cm.json"
        self.assertFalse(missing_cache.exists())

        g = {"1": {"class_type": "TrulyUnknownOfflineNode", "inputs": {}}, "2": {"class_type": "EmptyLatentImage", "inputs": {"width": 64, "height": 64}}}
        in_path = self.tmp_path / "in.json"
        in_path.write_text(json.dumps(g), encoding="utf-8")

        env = {"FLK_CM_NODE_MAP_PATH": str(missing_cache)}
        with mock.patch.dict(os.environ, env):
            os.environ.pop("FLK_CM_NO_NETWORK", None)
            with mock.patch.object(pod_graph_tool.urllib.request, "urlopen", side_effect=urllib.error.URLError("offline")) as m_open:
                out_buf = io.StringIO()
                with contextlib.redirect_stdout(out_buf):
                    rc = pod_graph_tool.main(["pod_graph_tool.py", "analyze", str(in_path)])
        self.assertEqual(rc, 0, out_buf.getvalue())
        out = json.loads(out_buf.getvalue())
        self.assertEqual(out["unmapped_classes"], ["TrulyUnknownOfflineNode"])
        self.assertTrue(all(p["git"] for p in out["missing_packs"]))
        self.assertFalse(missing_cache.exists())
        self.assertFalse(missing_cache.parent.exists(), "cache parent dir should not be created on failed fetch")
        self.assertEqual(repo_cm_cache.exists(), repo_existed_before)
        self.assertEqual(m_open.call_count, 1)
        req = m_open.call_args[0][0]
        self.assertEqual(req.get_header("User-agent"), "FlickStudio/1.0")
        self.assertEqual(m_open.call_args[1].get("timeout"), 4)

        # Stale cache is used on network failure
        stale_path = self.tmp_path / "stale.json"
        stale_path.write_text(json.dumps({"https://github.com/stale/StaleRepo": [["StaleClass"]]}), encoding="utf-8")
        old = time.time() - 8 * 86400
        os.utime(stale_path, (old, old))
        with mock.patch.dict(os.environ, {"FLK_CM_NODE_MAP_PATH": str(stale_path)}):
            os.environ.pop("FLK_CM_NO_NETWORK", None)
            with mock.patch.object(pod_graph_tool.urllib.request, "urlopen", side_effect=urllib.error.URLError("offline")):
                data = pod_graph_tool.load_cm_node_map()
        self.assertIn("https://github.com/stale/StaleRepo", data)

    def test_lora_name_extra_candidate_and_template_substitution(self):
        g = {
            "1": {"class_type": "LoraLoader", "inputs": {"lora_name": "styles/detail.safetensors", "strength_model": 0.8, "strength_clip": 0.8, "model": ["2", 0], "clip": ["2", 1]}},
            "2": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "base.safetensors"}},
        }
        a = pod_graph_tool.analyze_graph(g)
        lora_cands = [c for c in a["extra_candidates"] if c["input_key"] == "lora_name"]
        self.assertEqual(len(lora_cands), 1)
        cand = lora_cands[0]
        self.assertEqual(cand["kind"], "str")
        self.assertEqual(cand["token"], "lora_name")
        self.assertEqual(cand["node_id"], "1")

        r = pod_graph_tool.render_template(g, a["bindings"], [cand])
        tpl_str = r["template"]
        tpl = json.loads(tpl_str)
        self.assertEqual(tpl["1"]["inputs"]["lora_name"], "__FLK_STR_lora_name__")
        self.assertEqual(tpl["1"]["inputs"]["strength_model"], 0.8)
        sub = json.loads(tpl_str.replace('"__FLK_STR_lora_name__"', json.dumps("styles/new_lora.safetensors")))
        self.assertEqual(sub["1"]["inputs"]["lora_name"], "styles/new_lora.safetensors")

        # Unsafe lora strings rejected from extra candidates
        unsafe_cands = pod_graph_tool.compute_extra_candidates(
            {"1": {"class_type": "LoraLoader", "inputs": {"lora_name": "../escape.safetensors"}}}, {}
        )
        self.assertFalse(any(c["input_key"] == "lora_name" for c in unsafe_cands))
        unsafe_cands2 = pod_graph_tool.compute_extra_candidates(
            {"1": {"class_type": "LoraLoader", "inputs": {"lora_name": "file:///tmp/x.safetensors"}}}, {}
        )
        self.assertFalse(any(c["input_key"] == "lora_name" for c in unsafe_cands2))


class GateCivitaiTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp_path = Path(self._tmp.name)
        self.gate = _get_gate(self.tmp_path / "gate_volume")
        self.env_patcher = mock.patch.dict(os.environ, {"CIVITAI_API_KEY": "", "CIVITAI_TOKEN": ""})
        self.env_patcher.start()
        self.addCleanup(self.env_patcher.stop)

    def test_validate_prepare_body_civitai_and_fingerprint(self):
        gate = self.gate
        base = {
            "packs": [{"dir": "PackA", "git": "https://github.com/a/b", "commit": "v1.2"}],
            "models": [{"folder": "loras", "match": "x.safetensors", "url": "https://civitai.com/api/download/models/1"}],
            "hf": "hf_tok",
            "check_classes": ["A"],
        }
        packs, models, hf, civ, cc = gate._validate_prepare_body({**base, "civitai": "  civ_secret_abc  "})
        self.assertEqual(hf, "hf_tok")
        self.assertEqual(civ, "civ_secret_abc")
        self.assertEqual(cc, ["A"])
        self.assertEqual(len(packs), 1)
        self.assertEqual(len(models), 1)

        fp1 = gate._prepare_fingerprint(packs, models, cc)
        _, _, _, civ2, _ = gate._validate_prepare_body({**base, "civitai": "different_civ_token"})
        fp2 = gate._prepare_fingerprint(packs, models, cc)
        self.assertEqual(fp1, fp2)
        self.assertNotIn("civ_secret_abc", fp1)
        self.assertNotIn("civ_secret_abc", json.dumps(gate._prepare_snapshot()))

        # Env fallbacks: CIVITAI_API_KEY then CIVITAI_TOKEN
        with mock.patch.dict(os.environ, {"CIVITAI_API_KEY": "env_api_key", "CIVITAI_TOKEN": "env_token"}):
            self.assertEqual(gate._validate_prepare_body(base)[3], "env_api_key")
        with mock.patch.dict(os.environ, {"CIVITAI_API_KEY": "", "CIVITAI_TOKEN": "env_token"}):
            self.assertEqual(gate._validate_prepare_body(base)[3], "env_token")
        # Missing civitai and empty env -> ""
        self.assertEqual(gate._validate_prepare_body(base)[3], "")

        for bad in ("x" * 201, "abc\ndef", "abc\x00def", "abc\x7f"):
            with self.assertRaises(gate._PrepareBadRequest) as ctx:
                gate._validate_prepare_body({**base, "civitai": bad})
            self.assertEqual(ctx.exception.code, "bad_civitai_token")

    def test_prepare_models_sync_token_routing(self):
        gate = self.gate
        old_vm = gate.STATE.volume_mount
        gate.STATE.volume_mount = str(self.tmp_path / "vol")
        self.addCleanup(setattr, gate.STATE, "volume_mount", old_vm)

        calls = []

        def fake_download(m, root, token=None, **kw):
            calls.append((m["url"], token))
            return {"skipped": False, "path": "", "sha256": ""}

        models = [
            {"id": "1", "folder": "loras", "match": "a.safetensors", "url": "https://huggingface.co/a/b/resolve/main/a.safetensors"},
            {"id": "2", "folder": "loras", "match": "b.safetensors", "url": "https://civitai.com/api/download/models/2"},
            {"id": "3", "folder": "loras", "match": "c.safetensors", "url": "https://www.civitai.red/api/download/models/3"},
            {"id": "4", "folder": "loras", "match": "d.safetensors", "url": "https://cdn.example.com/d.safetensors"},
        ]
        with mock.patch.object(gate.model_downloader, "download_file", side_effect=fake_download):
            gate._prepare_models_sync(models, "HF_T", "CIV_T")
        self.assertEqual(calls, [
            (models[0]["url"], "HF_T"),
            (models[1]["url"], "CIV_T"),
            (models[2]["url"], "CIV_T"),
            (models[3]["url"], None),
        ])

    def test_model_downloader_headers_and_redirects(self):
        tok = "civ_token_123"
        for u in (
            "https://civitai.com/api/download/models/1",
            "https://www.civitai.com/api/download/models/1",
            "https://civitai.red/api/download/models/1",
            "https://www.civitai.red/api/download/models/1",
        ):
            self.assertEqual(model_downloader._hf_headers(u, tok), {"Authorization": f"Bearer {tok}"})
        self.assertEqual(
            model_downloader._hf_headers("https://huggingface.co/org/repo/resolve/main/f.safetensors", "hf_t"),
            {"Authorization": "Bearer hf_t"},
        )
        for u in (
            "https://cdn.example.com/file.safetensors",
            "https://s3.amazonaws.com/bucket/key",
            "https://cdn-lfs.huggingface.co/blob",
            "https://notcivitai.com/file",
        ):
            self.assertEqual(model_downloader._hf_headers(u, tok), {})
        self.assertEqual(model_downloader._hf_headers("https://civitai.com/x", ""), {})

        handler = model_downloader.HfAuthRedirectHandler()

        def auth_present(r):
            for container in (getattr(r, "headers", {}), getattr(r, "unredirected_hdrs", {})):
                for k, v in container.items():
                    if k.lower() == "authorization" and v == "Bearer secret-civ":
                        return True
            return False

        req = urllib.request.Request("https://civitai.com/api/download/models/1", headers={"Authorization": "Bearer secret-civ"})
        cross = handler.redirect_request(req, None, 307, "Temporary Redirect", {}, "https://cdn.example.com/s3-signed-url")
        self.assertIsNotNone(cross)
        self.assertFalse(auth_present(cross))

        same = handler.redirect_request(req, None, 307, "Temporary Redirect", {}, "https://civitai.com/api/download/models/1?redirect=2")
        self.assertIsNotNone(same)
        self.assertTrue(auth_present(same))

        # Even same-host non-auth host strips auth (e.g. after redirect landed on CDN then redirecting again)
        cdn_req = urllib.request.Request("https://cdn.example.com/a", headers={"Authorization": "Bearer secret-civ"})
        cdn_again = handler.redirect_request(cdn_req, None, 302, "Found", {}, "https://cdn.example.com/b")
        self.assertFalse(auth_present(cdn_again))


class KreaIdentityReferenceWorkflowTests(unittest.TestCase):
    def test_reference_workflow_resolves_pack_and_weights_offline(self):
        import subprocess
        wf_path = REPO_ROOT / "workflows" / "krea-identity-edit.json"
        self.assertTrue(wf_path.exists(), str(wf_path))
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            f.write(json.dumps({"graph_json": wf_path.read_text(encoding="utf-8")}))
            tmp = f.name
        with tempfile.TemporaryDirectory() as td:
            env = dict(os.environ, FLK_CM_NO_NETWORK="1", FLK_CM_NODE_MAP_PATH=os.path.join(td, "no_cm_map.json"))
            try:
                proc = subprocess.run(
                    [sys.executable, str(HERE / "pod_graph_tool.py"), "analyze", tmp],
                    capture_output=True, text=True, timeout=60, env=env,
                )
            finally:
                os.unlink(tmp)
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)
        out = json.loads(proc.stdout)
        self.assertEqual(out.get("kind"), "frame")
        self.assertEqual(out.get("unmapped_classes"), [])
        self.assertEqual(out.get("unknown_classes"), [])
        packs = out.get("missing_packs") or []
        self.assertEqual(len(packs), 1, packs)
        self.assertEqual(packs[0]["git"], "https://github.com/lbouaraba/comfyui-krea2edit")
        self.assertEqual(sorted(packs[0]["classes"]), ["Krea2EditGroundedEncode", "Krea2EditModelPatch"])
        self.assertEqual(out.get("models_summary", {}).get("unresolved"), [])
        names = {m.get("name"): m for m in out.get("models", [])}
        for fn in (
            "krea2_turbo_fp8_scaled.safetensors",
            "qwen3vl_4b_fp8_scaled.safetensors",
            "qwen_image_vae.safetensors",
            "Krea2/krea2_identity_edit_v1_2.safetensors",
        ):
            self.assertIn(fn, names)
            self.assertTrue(names[fn]["auto_download"], fn)
            self.assertTrue(names[fn]["url"].startswith("https://huggingface.co/"), fn)
            self.assertTrue(names[fn]["size"] > 0 and len(names[fn]["sha256"]) == 64, fn)
        self.assertEqual(names["krea2_turbo_fp8_scaled.safetensors"]["size"], 13141730784)
        self.assertEqual(
            names["krea2_turbo_fp8_scaled.safetensors"]["sha256"],
            "eb4dd8c612cfd10f64f25b057e6e6bbcb5737c94a7372177e456dbf7579502f1",
        )


if __name__ == "__main__":
    unittest.main()
