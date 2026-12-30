#!/usr/bin/env python3
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

DEFAULT_BASE_URL = "https://api.openai.com/v1"
VALID_MODELS = {"gpt-image-2.6-flare", "gpt-image-2.6-sunburst"}
VALID_FORMATS = {"png", "jpeg", "webp", "gif", "svg"}
COMPRESSED_FORMATS = {"jpeg", "webp"}
HTTP_TIMEOUT_S = 600
URL_FALLBACK_TIMEOUT_S = 120
MAX_REFS = 16
MIME_BY_EXT = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


def resolve_base_url(key_cfg):
    if os.environ.get("FLICK_OA_ALLOW_BASE_OVERRIDE") != "1":
        return DEFAULT_BASE_URL
    env_base = os.environ.get("FLICK_OA_BASE_URL") or ""
    if isinstance(env_base, str) and env_base.strip():
        return env_base.strip().rstrip("/")
    key_base = key_cfg.get("base_url") if isinstance(key_cfg, dict) else ""
    if isinstance(key_base, str) and key_base.strip():
        return key_base.strip().rstrip("/")
    return DEFAULT_BASE_URL


def write_bytes_atomic(path, data):
    tmp = "{}.tmp.{}".format(path, os.getpid())
    with open(tmp, "wb") as f:
        f.write(data)
        f.flush()
    os.replace(tmp, path)


def write_json_atomic(job_dir, name, obj):
    path = os.path.join(job_dir, name)
    tmp = "{}.tmp.{}".format(path, os.getpid())
    data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    with open(tmp, "wb") as f:
        f.write(data)
        f.flush()
    os.replace(tmp, path)


def error_done(http_status, error_code, error_message, retry_after_s=0):
    return {
        "ok": False,
        "cancelled": False,
        "http_status": http_status,
        "error_code": error_code,
        "error_message": error_message,
        "retry_after_s": retry_after_s,
        "usage": None,
        "image_file": "",
    }


def redact(text, secret, limit):
    s = text if isinstance(text, str) else str(text)
    if secret:
        s = s.replace(secret, "REDACTED")
    return s[:limit]


def parse_retry_after(headers):
    raw = headers.get("Retry-After") if headers is not None else None
    if not raw:
        return 0
    try:
        val = float(str(raw).strip())
        if val < 0:
            return 0
        return int(val) if val.is_integer() else val
    except (ValueError, TypeError):
        return 0


def sanitize_filename(path):
    base = os.path.basename(path) or "image.png"
    cleaned = "".join(ch for ch in base if ch not in ('"', "\r", "\n") and ord(ch) >= 32)
    return cleaned or "image.png"


def mime_for(path):
    ext = os.path.splitext(path)[1].lower()
    return MIME_BY_EXT.get(ext, "image/png")


def compression_field(req, output_format):
    if output_format not in COMPRESSED_FORMATS or "output_compression" not in req:
        return None
    raw = req.get("output_compression")
    if raw is None or isinstance(raw, bool):
        return None
    try:
        return int(raw)
    except (ValueError, TypeError):
        return None


def build_multipart(boundary, fields, files):
    chunks = []
    b = boundary.encode("utf-8")
    for name, value in fields:
        chunks.append(b"--" + b + b"\r\n")
        chunks.append(
            'Content-Disposition: form-data; name="{}"\r\n\r\n'.format(name).encode("utf-8")
        )
        chunks.append(str(value).encode("utf-8"))
        chunks.append(b"\r\n")
    for name, filename, mime, content in files:
        chunks.append(b"--" + b + b"\r\n")
        chunks.append(
            'Content-Disposition: form-data; name="{}"; filename="{}"\r\n'.format(
                name, filename
            ).encode("utf-8")
        )
        chunks.append("Content-Type: {}\r\n\r\n".format(mime).encode("utf-8"))
        chunks.append(content)
        chunks.append(b"\r\n")
    chunks.append(b"--" + b + b"--\r\n")
    return b"".join(chunks)


def detect_ext(img_bytes, ext):
    if img_bytes.startswith(b"\x89PNG\r\n\x1a\n") and ext != "png":
        return "png"
    if img_bytes.startswith(b"\xff\xd8\xff") and ext != "jpg":
        return "jpg"
    return ext


def read_key_and_unlink(job_dir):
    key_path = os.path.join(job_dir, "key.json")
    key_cfg = {}
    try:
        with open(key_path, "rb") as f:
            loaded = json.loads(f.read().decode("utf-8"))
            if isinstance(loaded, dict):
                key_cfg = loaded
    except Exception:
        key_cfg = {}
    try:
        os.unlink(key_path)
    except Exception:
        try:
            os.chmod(key_path, 0o000)
        except Exception:
            pass
    return key_cfg


def main():
    if len(sys.argv) < 2 or not isinstance(sys.argv[1], str) or not sys.argv[1].strip():
        sys.stderr.write("usage: openai_worker.py <job_dir>\n")
        return 2
    job_dir = sys.argv[1]
    if not os.path.isdir(job_dir):
        sys.stderr.write("job_dir does not exist or is not a directory\n")
        return 2

    try:
        os.setsid()
    except Exception:
        pass
    write_json_atomic(
        job_dir,
        "worker.json",
        {"pid": os.getpid(), "pgid": os.getpgid(0), "started": time.time()},
    )

    key_cfg = read_key_and_unlink(job_dir)
    openai_key = str(key_cfg.get("openai_key") or "")
    base_url = resolve_base_url(key_cfg)

    if os.path.exists(os.path.join(job_dir, "cancel.flag")):
        write_json_atomic(
            job_dir,
            "done.json",
            {
                "ok": False,
                "cancelled": True,
                "http_status": 0,
                "error_code": "cancelled",
                "error_message": "Cancelled before submit",
                "usage": None,
                "image_file": "",
            },
        )
        return 0

    try:
        with open(os.path.join(job_dir, "request.json"), "rb") as f:
            req = json.loads(f.read().decode("utf-8"))
    except Exception as e:
        write_json_atomic(
            job_dir,
            "done.json",
            error_done(400, "invalid_request", "Failed to read request.json: {}".format(e)),
        )
        return 0

    model = str(req.get("model") or "")
    if model not in VALID_MODELS:
        write_json_atomic(
            job_dir,
            "done.json",
            error_done(400, "invalid_model", "Unsupported OpenAI image model: {}".format(model)),
        )
        return 0

    mode = str(req.get("mode") or "generate")
    output_format = str(req.get("output_format") or "png")
    if output_format not in VALID_FORMATS:
        output_format = "png"
    background = str(req.get("background") or "auto")
    if background == "transparent" and output_format == "jpeg":
        output_format = "png"

    size = str(req.get("size") or "1024x1024")
    quality = str(req.get("quality") or "medium")
    complexity = str(req.get("complexity") or "medium")
    prompt = str(req.get("prompt") or "")
    idem_key = str(req.get("idem_key") or "")

    fields = [
        ("model", model),
        ("prompt", prompt),
        ("size", size),
        ("quality", quality),
        ("complexity", complexity),
        ("output_format", output_format),
        ("background", background),
    ]
    comp = compression_field(req, output_format)
    if comp is not None:
        fields.append(("output_compression", comp))

    headers = {"Authorization": "Bearer " + openai_key}
    if idem_key:
        headers["Idempotency-Key"] = idem_key

    if mode == "generate":
        url = base_url + "/images/generations"
        body_obj = dict(fields)
        body_obj["n"] = 1
        body_obj["stream"] = False
        payload = json.dumps(body_obj, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    elif mode == "edit":
        raw_paths = req.get("image_paths") or []
        image_paths = [str(p) for p in raw_paths if p] if isinstance(raw_paths, list) else []
        if not image_paths:
            write_json_atomic(
                job_dir,
                "done.json",
                error_done(
                    400,
                    "no_ref_image",
                    "Edit mode requires at least one reference image",
                ),
            )
            return 0
        if len(image_paths) > MAX_REFS:
            write_json_atomic(
                job_dir,
                "done.json",
                error_done(
                    400,
                    "too_many_ref_images",
                    "Edit mode supports at most 16 reference images (got {})".format(
                        len(image_paths)
                    ),
                ),
            )
            return 0
        try:
            files = []
            field_name = "image" if len(image_paths) == 1 else "image[]"
            for p in image_paths:
                with open(p, "rb") as f:
                    content = f.read()
                files.append((field_name, sanitize_filename(p), mime_for(p), content))
            for extra_field, extra_key in (("mask", "mask_path"), ("markup", "markup_path")):
                extra_path = req.get(extra_key) or ""
                if extra_path and os.path.isfile(extra_path):
                    with open(extra_path, "rb") as f:
                        content = f.read()
                    files.append((extra_field, sanitize_filename(extra_path), "image/png", content))
        except Exception as e:
            write_json_atomic(
                job_dir,
                "done.json",
                error_done(400, "ref_read_error", "Failed to read reference file: {}".format(e)),
            )
            return 0

        multipart_fields = fields + [("n", 1)]
        boundary = "----FlickOA" + uuid.uuid4().hex
        payload = build_multipart(boundary, multipart_fields, files)
        headers["Content-Type"] = "multipart/form-data; boundary=" + boundary
        url = base_url + "/images/edits"
    else:
        write_json_atomic(
            job_dir,
            "done.json",
            error_done(400, "invalid_mode", "Unknown mode: {}".format(mode)),
        )
        return 0

    request = urllib.request.Request(url, data=payload, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT_S) as resp:
            request_id = resp.headers.get("x-request-id", "")
            raw = resp.read()
        data_resp = json.loads(raw.decode("utf-8"))
        items = data_resp.get("data")
        first = items[0] if isinstance(items, list) and items else {}
        if not isinstance(first, dict):
            first = {}
        b64 = first.get("b64_json")
        if b64:
            img_bytes = base64.b64decode(b64)
        else:
            fallback_url = first.get("url") or ""
            if not isinstance(fallback_url, str) or not fallback_url.startswith("https://"):
                write_json_atomic(
                    job_dir,
                    "done.json",
                    error_done(502, "no_image_data", "Response contained neither b64_json nor an https image url"),
                )
                return 0
            with urllib.request.urlopen(fallback_url, timeout=URL_FALLBACK_TIMEOUT_S) as img_resp:
                img_bytes = img_resp.read()

        resp_format = data_resp.get("output_format") or output_format
        if resp_format not in VALID_FORMATS:
            resp_format = output_format
        ext = "jpg" if resp_format == "jpeg" else resp_format
        ext = detect_ext(img_bytes, ext)
        usage = data_resp.get("usage") if isinstance(data_resp.get("usage"), dict) else None

        write_bytes_atomic(os.path.join(job_dir, "image.bin"), img_bytes)
        write_json_atomic(
            job_dir,
            "done.json",
            {
                "ok": True,
                "http_status": 200,
                "ext": ext,
                "request_id": request_id,
                "model": data_resp.get("model") or model,
                "size": data_resp.get("size") or size,
                "quality": data_resp.get("quality") or quality,
                "output_format": resp_format,
                "usage": usage,
                "image_file": "image.bin",
                "error_code": "",
                "error_message": "",
            },
        )
        return 0
    except urllib.error.HTTPError as e:
        try:
            body_bytes = e.read(1024 * 1024)
        except Exception:
            body_bytes = b""
        body_text = body_bytes.decode("utf-8", errors="replace")
        error_message = ""
        error_code = ""
        try:
            body_json = json.loads(body_text)
            if isinstance(body_json, dict):
                err = body_json.get("error")
                if isinstance(err, dict):
                    error_message = str(err.get("message") or "")
                    error_code = str(err.get("code") or err.get("type") or "")
                elif isinstance(err, str) and err:
                    error_message = err
        except Exception:
            pass
        if not error_message:
            error_message = body_text[:800].strip() or "HTTP {} {}".format(e.code, e.reason or "")
        error_message = redact(error_message, openai_key, 1000)
        retry_after_s = parse_retry_after(e.headers)
        write_json_atomic(
            job_dir,
            "done.json",
            error_done(e.code, error_code, error_message, retry_after_s),
        )
        return 0
    except Exception as e:
        msg = redact(str(e) or e.__class__.__name__, openai_key, 600)
        write_json_atomic(
            job_dir,
            "done.json",
            error_done(0, "network_error", msg, 0),
        )
        return 0


if __name__ == "__main__":
    sys.exit(main())
