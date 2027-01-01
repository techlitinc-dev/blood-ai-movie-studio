"""Shared manifest-driven Hugging Face model downloader and Civitai LoRA downloader.

Standard library only. Used by pod_boot.py (setup core profile), gate.py (lazy model packs
and Civitai LoRA fetches), and unit tests. Never stores tokens in .part.json or logs.
"""
import concurrent.futures
import errno
import hashlib
import json
import os
import re
import shutil
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

CHUNK = 16 << 20  # 16 MiB pieces (monkeypatchable in tests)
CONNECTIONS = 16  # parallel range workers
TRIES = 6
REFRESH_GAP = 20  # min seconds between signed CDN URL refreshes
RESERVE_BYTES = 20 * (1024 ** 3)  # 20 GiB free-space reserve on volume
HEARTBEAT_INTERVAL = 30  # seconds between lock heartbeat touches
STALE_LOCK_SECONDS = 300  # 5 min without heartbeat -> stale lock reclaimed

_CIVITAI_HOSTS = {
    "safe": "https://civitai.com",
    "mature": "https://civitai.red",
}

TORCH_FAMILY_RE = re.compile(
    r"^\s*(torch|torchvision|torchaudio)(\s*$|[^A-Za-z0-9_.-])",
    re.IGNORECASE,
)

_HERE = Path(__file__).resolve().parent


class VolumeFullError(RuntimeError):
    def __init__(self, message, needed_bytes=0, free_bytes=0):
        super().__init__(message)
        self.needed_bytes = int(needed_bytes)
        self.free_bytes = int(free_bytes)


class DownloadAuthError(PermissionError):
    pass


class DownloadCancelled(RuntimeError):
    """Raised when an explicit user cancel_event / should_cancel stops a download."""

    def __init__(self, message="download cancelled"):
        super().__init__(message)
        self.cancelled = True


_AUTH_CIVITAI_HOSTS = {
    "civitai.com", "www.civitai.com", "civitai.red", "www.civitai.red",
}


def _is_auth_host(host):
    return host == "huggingface.co" or host in _AUTH_CIVITAI_HOSTS


class HfAuthRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Follows redirects but keeps Authorization only on same-host HF/Civitai origins."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is None:
            return None
        old_host = (urllib.parse.urlsplit(req.full_url).hostname or "").lower()
        new_host = (urllib.parse.urlsplit(newurl).hostname or "").lower()
        if new_host != old_host or not _is_auth_host(new_host):
            for hdr_container in (getattr(new, "headers", {}), getattr(new, "unredirected_hdrs", {})):
                for key in list(hdr_container.keys()):
                    if key.lower() == "authorization":
                        del hdr_container[key]
        return new


def make_opener():
    return urllib.request.build_opener(HfAuthRedirectHandler())


def _is_hf_host(url):
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    return host == "huggingface.co" or host.endswith(".huggingface.co")


def _hf_headers(url, token):
    if token and _is_auth_host((urllib.parse.urlsplit(url).hostname or "").lower()):
        return {"Authorization": f"Bearer {token}"}
    return {}


_SENSITIVE_QS_KEYS = {
    "token", "access_token", "api_key", "apikey", "signature", "sig",
    "se", "sp", "spr", "sv", "key", "auth", "credential",
}


def redact_url(url):
    """Return a URL safe for on-disk metadata: sensitive query params and userinfo stripped."""
    try:
        u = urllib.parse.urlsplit(str(url or ""))
    except ValueError:
        return "<redacted-url>"
    netloc = u.netloc
    if "@" in netloc:
        netloc = netloc.rsplit("@", 1)[-1]
    q_pairs = urllib.parse.parse_qsl(u.query, keep_blank_values=True)
    kept = []
    for k, v in q_pairs:
        kl = k.lower()
        if kl in _SENSITIVE_QS_KEYS or kl.startswith("x-amz-") or "token" in kl or "signature" in kl:
            continue
        kept.append((k, v))
    query = urllib.parse.urlencode(kept)
    return urllib.parse.urlunsplit((u.scheme, netloc, u.path, query, ""))


def redact_token(text, token=None):
    s = str(text if text is not None else "")
    if token:
        tok = str(token)
        if tok:
            s = s.replace(tok, "REDACTED")
            quoted = urllib.parse.quote(tok, safe="")
            if quoted != tok:
                s = s.replace(quoted, "REDACTED")
    s = re.sub(
        r"(?:token|signature|x-amz-signature|api_key|access_token)\s*[=:]\s*[^&\s\"']+",
        lambda m: m.group(0).split("=")[0].split(":")[0] + "=REDACTED",
        s,
        flags=re.IGNORECASE,
    )
    return s


def _cancel_requested(cancel_event=None, should_cancel=None):
    if callable(should_cancel):
        try:
            if should_cancel():
                return True
        except Exception:
            pass
    ev = cancel_event
    if ev is None:
        return False
    if callable(ev) and not hasattr(ev, "is_set"):
        try:
            return bool(ev())
        except Exception:
            return False
    is_set = getattr(ev, "is_set", None)
    if callable(is_set):
        try:
            return bool(is_set())
        except Exception:
            return False
    return bool(ev)


def _cancellable_sleep(seconds, cancel_event=None):
    end = time.time() + max(0.0, seconds)
    while True:
        rem = end - time.time()
        if rem <= 0:
            return
        if cancel_event is not None and hasattr(cancel_event, "wait"):
            try:
                if cancel_event.wait(min(0.5, rem)):
                    return
                continue
            except Exception:
                pass
        time.sleep(min(0.5, rem))


def is_volume_full_error(exc):
    if isinstance(exc, VolumeFullError):
        return True
    if getattr(exc, "errno", None) in (errno.ENOSPC, errno.EDQUOT):
        return True
    s = str(exc)
    return "No space left on device" in s or "Disk quota exceeded" in s


def volume_full_message(needed_bytes, free_bytes, reserve=0):
    return (
        f"volume_full: not enough free space on network volume "
        f"(needed_bytes={int(needed_bytes + reserve)}, free_bytes={int(free_bytes)})"
    )


def load_cloud(path=None):
    p = Path(path) if path else _HERE / "cloud.json"
    return json.loads(p.read_text(encoding="utf-8"))


def catalog(cloud=None):
    c = cloud if cloud is not None else load_cloud()
    return {m["id"]: m for m in c.get("models", [])}


def ids_by_tag(tag, cloud=None):
    c = cloud if cloud is not None else load_cloud()
    return [m["id"] for m in c.get("models", []) if tag in (m.get("tags") or [])]


def core_ids_for_profile(profile):
    """Setup profile -> manifest entry ids.

    "video" -> ids tagged video_core (fl2va, text_encoder, video_vae, audio_vae, dmad).
    "image_only" -> text_encoder, h3image, h3image_vae.
    """
    p = (profile or "video").strip().lower()
    if p in ("video", "full", "video_core", "h3_core"):
        return ids_by_tag("video_core")
    if p in ("image_only", "image"):
        return ["text_encoder", "h3image", "h3image_vae"]
    raise ValueError(f"unknown setup profile: {profile}")


def resolve_model_ids(tokens, cloud=None):
    """Resolve manifest entry ids and/or group tags to ordered unique entry ids.

    Group packs/tags win over single entry ids so 'h3image' selects both h3image and
    h3image_vae, and 'ltx25' selects all five LTX files. Returns (resolved_ids, unknown).
    """
    c = cloud if cloud is not None else load_cloud()
    models = c.get("models", [])
    by_id = {m["id"]: m for m in models}
    packs = c.get("packs") or {}
    resolved = []
    unknown = []
    for t in tokens or []:
        if not isinstance(t, str) or not t:
            if t not in unknown:
                unknown.append(str(t))
            continue
        group = None
        if t in packs and isinstance(packs[t], list):
            group = list(packs[t])
        else:
            tagged = [m["id"] for m in models if t in (m.get("tags") or [])]
            if tagged:
                group = tagged
        if group is not None:
            members = group
        elif t in by_id:
            members = [t]
        else:
            members = None
        if members is None:
            if t not in unknown:
                unknown.append(t)
            continue
        for mid in members:
            if mid in by_id and mid not in resolved:
                resolved.append(mid)
    return resolved, unknown


def requirements_without_torch(text):
    return "\n".join(line for line in text.splitlines() if line.strip() and not TORCH_FAMILY_RE.match(line))


def atomic_write_bytes(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = Path(str(path) + ".tmp")
    with open(tmp, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def atomic_write_json(path, obj):
    atomic_write_bytes(path, json.dumps(obj, sort_keys=True).encode("utf-8"))


def write_sha_sidecar(dest, sha_hex):
    atomic_write_bytes(Path(str(dest) + ".sha256"), (str(sha_hex).lower() + "\n").encode("ascii"))


def sha256_file(path, chunk_size=4 << 20, on_progress=None):
    h = hashlib.sha256()
    total = 0
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk_size)
            if not b:
                break
            h.update(b)
            total += len(b)
            if on_progress is not None:
                on_progress(len(b))
    return h.hexdigest()


class _FileLock:
    """Cross-process atomic mkdir lock with 30s heartbeat and 5min stale reclaim."""

    def __init__(self, lock_root, key, on_wait=None):
        self.lock_root = Path(lock_root)
        digest = hashlib.sha1(key.encode("utf-8")).hexdigest()
        self.lock_dir = self.lock_root / f"{digest}.lock"
        self.hb_path = self.lock_dir / "heartbeat"
        self.owner_path = self.lock_dir / "owner"
        self.owner_token = f"{os.getpid()}:{uuid.uuid4().hex}"
        self.on_wait = on_wait
        self.stop = threading.Event()
        self.thread = None

    def _heartbeat_age(self):
        try:
            return time.time() - self.hb_path.stat().st_mtime
        except OSError:
            try:
                return time.time() - self.lock_dir.stat().st_mtime
            except OSError:
                return 0.0

    def _reclaim_stale(self):
        for p in (self.hb_path, self.owner_path):
            try:
                os.unlink(p)
            except OSError:
                pass
        try:
            os.rmdir(self.lock_dir)
        except OSError:
            pass

    def _beat_loop(self):
        while not self.stop.wait(HEARTBEAT_INTERVAL):
            try:
                os.utime(self.hb_path, None)
            except OSError:
                pass

    def acquire(self):
        self.lock_root.mkdir(parents=True, exist_ok=True)
        while True:
            try:
                os.mkdir(self.lock_dir)
                atomic_write_bytes(self.owner_path, self.owner_token.encode("utf-8"))
                atomic_write_bytes(self.hb_path, b"0")
                self.thread = threading.Thread(target=self._beat_loop, daemon=True)
                self.thread.start()
                return self
            except FileExistsError:
                if self._heartbeat_age() >= STALE_LOCK_SECONDS:
                    self._reclaim_stale()
                    continue
                if self.on_wait is not None:
                    try:
                        self.on_wait()
                    except Exception:
                        pass
                self.stop.wait(1.0)

    def release(self):
        self.stop.set()
        if self.thread is not None:
            self.thread.join(timeout=2)
        try:
            owner = self.owner_path.read_text(encoding="utf-8")
        except OSError:
            return
        if owner != self.owner_token:
            return
        for p in (self.hb_path, self.owner_path):
            try:
                os.unlink(p)
            except OSError:
                pass
        try:
            os.rmdir(self.lock_dir)
        except OSError:
            pass

    def __enter__(self):
        return self.acquire()

    def __exit__(self, exc_type, exc, tb):
        self.release()


def _default_lock_root(models_root, volume_mount=None):
    if volume_mount:
        return Path(volume_mount) / ".locks" / "models"
    mr = Path(models_root)
    return (mr.parent if mr.name == "models" else mr) / ".locks" / "models"


def _check_free_space(directory, remaining_bytes):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    free = shutil.disk_usage(str(directory)).free
    reserve = RESERVE_BYTES
    if free < remaining_bytes + reserve:
        raise VolumeFullError(
            volume_full_message(remaining_bytes, free, reserve),
            needed_bytes=remaining_bytes + reserve,
            free_bytes=free,
        )
    return free


def _refusal_message(entry, code, token, hf_url):
    label = entry.get("label") or entry.get("id") or "model"
    if entry.get("gated_hf") and "Lightricks/LTX-2.5" in hf_url:
        return (
            f"{label}: Hugging Face refused LTX-2.5 (HTTP {code}) — accept the license on "
            "Lightricks/LTX-2.5 with your account and check your HF token"
        )
    if code in (401, 403):
        return (
            f"{label}: Hugging Face refused download (HTTP {code}) — check your HF token and "
            f"accept the license at {urllib.parse.urlsplit(hf_url).scheme}://{urllib.parse.urlsplit(hf_url).netloc}/{urllib.parse.urlsplit(hf_url).path.split('/')[1]}/{urllib.parse.urlsplit(hf_url).path.split('/')[2]} before downloading"
        )
    return redact_token(f"{label}: host answered HTTP {code} for {redact_url(hf_url)}", token)


def _probe(url, token, timeout=60):
    """Probe manifest URL: returns (final_signed_url, total_size_or_0, ranges_supported)."""
    opener = make_opener()
    last_err = None
    for attempt in range(3):
        req = urllib.request.Request(url, headers={**_hf_headers(url, token), "Range": "bytes=0-0", "User-Agent": "FlickStudio-Pod/1.0"})
        try:
            with opener.open(req, timeout=timeout) as r:
                status = r.status
                cr = r.headers.get("Content-Range") or ""
                cl = r.headers.get("Content-Length")
                final_url = r.geturl()
                if status == 206 and "/" in cr:
                    total_part = cr.rsplit("/", 1)[-1].strip()
                    total = int(total_part) if total_part.isdigit() else 0
                    return final_url, total, True
                total = int(cl) if cl and cl.isdigit() else 0
                return final_url, total, False
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                raise DownloadAuthError(_refusal_message({"label": "model", "id": "model"}, e.code, token, url)) from None
            last_err = e
            if e.code == 429:
                ra = e.headers.get("Retry-After") or ""
                try:
                    wait_s = max(10.0, float(ra))
                except ValueError:
                    wait_s = 10.0
            elif 500 <= e.code < 600:
                wait_s = float(2 ** attempt)
            else:
                raise
            if attempt < 2:
                time.sleep(min(wait_s, 10.0))
        except OSError as e:
            last_err = e
            if attempt < 2:
                time.sleep(float(2 ** attempt))
    raise last_err


def _single_stream(entry, url, token, size, part, on_chunk, cancel_event=None):
    label = entry.get("label") or entry.get("id") or "model"
    last_err = ""
    for attempt in range(TRIES):
        if _cancel_requested(cancel_event):
            raise DownloadCancelled("download cancelled")
        got = 0
        try:
            headers = {**_hf_headers(url, token), "User-Agent": "FlickStudio-Pod/1.0"}
            req = urllib.request.Request(url, headers=headers)
            opener = make_opener()
            with opener.open(req, timeout=120) as r, open(part, "wb") as f:
                cl = r.headers.get("Content-Length")
                expect = int(cl) if cl and cl.isdigit() else size
                while True:
                    if _cancel_requested(cancel_event):
                        raise DownloadCancelled("download cancelled")
                    b = r.read(1 << 20)
                    if not b:
                        break
                    f.write(b)
                    got += len(b)
                    on_chunk(len(b))
                f.flush()
            if (size and got != size) or (expect and got != expect):
                raise OSError(f"incomplete stream: got {got} of {size or expect} bytes")
            return got
        except DownloadCancelled:
            raise
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                raise DownloadAuthError(_refusal_message(entry, e.code, token, url)) from None
            last_err = f"HTTP {e.code}"
            if e.code == 429:
                ra = e.headers.get("Retry-After") or ""
                try:
                    wait_s = max(10.0, float(ra))
                except ValueError:
                    wait_s = 10.0
            else:
                wait_s = min(60.0, float(2 ** attempt))
        except OSError as e:
            if is_volume_full_error(e):
                free = shutil.disk_usage(str(Path(part).parent)).free
                raise VolumeFullError(volume_full_message(size, free), needed_bytes=size, free_bytes=free) from None
            last_err = str(e) or type(e).__name__
            wait_s = min(60.0, float(2 ** attempt))
        if attempt < TRIES - 1:
            time.sleep(wait_s)
    raise RuntimeError(f"{label}: download failed after {TRIES} attempts ({redact_token(last_err, token)})")


class _PiecesDownloader:
    def __init__(self, entry, hf_url, cdn_url, size, token, part, chunk_size, connections, on_progress, cancel_event=None):
        self.entry = entry
        self.hf_url = hf_url
        self.cdn = cdn_url
        self.size = size
        self.token = token
        self.part = Path(part)
        self.meta_path = Path(str(part) + ".json")
        self.chunk = chunk_size
        self.connections = max(1, connections)
        self.on_progress = on_progress
        self.cancel_event = cancel_event
        self.cancelled_by_user = False
        self.pieces = [(s, min(s + chunk_size, size) - 1) for s in range(0, size, chunk_size)]
        self.lock = threading.Lock()
        self.refresh_lock = threading.Lock()
        self.stop = threading.Event()
        self._tls = threading.local()
        self.last_refresh = time.time()
        self.done = self._resume()
        self.session_got = 0
        self.got = sum(self.pieces[i][1] - self.pieces[i][0] + 1 for i in self.done if 0 <= i < len(self.pieces))
        self.started = time.time()
        self._last_report = 0.0
        self.first_error = None

    def _opener(self):
        op = getattr(self._tls, "opener", None)
        if op is None:
            op = make_opener()
            self._tls.opener = op
        return op

    def _resume(self):
        done = set()
        try:
            old = json.loads(self.meta_path.read_text(encoding="utf-8"))
            url_match = (
                old.get("url") in (self.hf_url, redact_url(self.hf_url))
                or (self.entry.get("id") and old.get("id") == self.entry.get("id"))
            )
            if (
                old.get("size") == self.size
                and old.get("chunk") == self.chunk
                and url_match
                and self.part.is_file()
                and self.part.stat().st_size == self.size
            ):
                done = {int(i) for i in old.get("done", []) if isinstance(i, int) and 0 <= int(i) < len(self.pieces)}
        except (OSError, ValueError):
            done = set()
        done_bytes = sum(self.pieces[i][1] - self.pieces[i][0] + 1 for i in done)
        _check_free_space(self.part.parent, max(0, self.size - done_bytes))
        if not done or not self.part.exists():
            with open(self.part, "wb") as f:
                f.truncate(self.size)
        return done

    def _save_meta_locked(self):
        atomic_write_json(self.meta_path, {
            "url": redact_url(self.hf_url),
            "id": self.entry.get("id"),
            "size": self.size,
            "chunk": self.chunk,
            "done": sorted(self.done),
        })

    def _report(self, force=False):
        now = time.time()
        with self.lock:
            if not force and now - self._last_report < 0.25:
                return
            self._last_report = now
            got = self.got
            elapsed = max(1e-6, now - self.started)
            speed = self.session_got / elapsed
        if self.on_progress is not None:
            self.on_progress(got, speed, len(self.done), len(self.pieces))

    def _refresh(self):
        with self.refresh_lock:
            now = time.time()
            if now - self.last_refresh < REFRESH_GAP:
                return
            try:
                cdn, _total, _r = _probe(self.hf_url, self.token)
            except DownloadAuthError as e:
                msg = _refusal_message(self.entry, 401, self.token, self.hf_url)
                self.first_error = DownloadAuthError(redact_token(str(e) if str(e) != "" else msg, self.token))
                self.stop.set()
                raise
            self.cdn = cdn
            self.last_refresh = time.time()

    def _check_user_cancel(self):
        if _cancel_requested(self.cancel_event):
            self.cancelled_by_user = True
            self.stop.set()
            return True
        return False

    def piece(self, i):
        if i in self.done:
            return True
        start, end = self.pieces[i]
        want = end - start + 1
        label = self.entry.get("label") or self.entry.get("id") or "model"
        last_err = ""
        for attempt in range(TRIES):
            if self._check_user_cancel():
                return False
            if self.stop.is_set():
                if self.first_error is not None:
                    raise self.first_error
                return False
            attempt_got = 0
            try:
                req = urllib.request.Request(
                    self.cdn,
                    headers={"Range": f"bytes={start}-{end}", **_hf_headers(self.cdn, self.token), "User-Agent": "FlickStudio-Pod/1.0"},
                )
                with self._opener().open(req, timeout=120) as r:
                    if r.status != 206:
                        raise OSError(f"server returned HTTP {r.status} instead of 206 for range piece")
                    with open(self.part, "r+b") as f:
                        f.seek(start)
                        while attempt_got < want:
                            if self._check_user_cancel() or self.stop.is_set():
                                break
                            b = r.read(min(1 << 20, want - attempt_got))
                            if not b:
                                break
                            f.write(b)
                            attempt_got += len(b)
                            with self.lock:
                                self.got += len(b)
                                self.session_got += len(b)
                        self._report()
                if self.stop.is_set():
                    with self.lock:
                        self.got -= attempt_got
                    if self.first_error is not None:
                        raise self.first_error
                    return False
                if attempt_got != want:
                    raise OSError(f"connection closed early ({attempt_got} of {want} bytes)")
                with self.lock:
                    self.done.add(i)
                    self._save_meta_locked()
                self._report(force=True)
                return True
            except DownloadAuthError:
                raise
            except urllib.error.HTTPError as e:
                if e.code in (401, 403, 404, 410):
                    try:
                        self._refresh()
                    except DownloadAuthError:
                        with self.lock:
                            self.got -= attempt_got
                        raise
                    except Exception:
                        pass
                if e.code == 429:
                    ra = e.headers.get("Retry-After") or ""
                    try:
                        wait_s = max(10.0, float(ra))
                    except ValueError:
                        wait_s = 10.0
                else:
                    wait_s = min(60.0, float(2 ** attempt))
                last_err = f"HTTP {e.code}"
                try:
                    e.close()
                except Exception:
                    pass
            except OSError as e:
                if is_volume_full_error(e):
                    free = shutil.disk_usage(str(self.part.parent)).free
                    vf = VolumeFullError(volume_full_message(self.size, free), needed_bytes=self.size, free_bytes=free)
                    with self.lock:
                        self.first_error = vf
                        self.got -= attempt_got
                    self.stop.set()
                    raise vf
                last_err = str(e) or type(e).__name__
                wait_s = min(60.0, float(2 ** attempt))
            except Exception as e:
                last_err = str(e) or type(e).__name__
                wait_s = min(60.0, float(2 ** attempt))
            if self._check_user_cancel() or self.stop.is_set():
                with self.lock:
                    self.got -= attempt_got
                if self.cancelled_by_user:
                    return False
                if self.first_error is not None:
                    raise self.first_error
                return False
            with self.lock:
                self.got -= attempt_got
            self._report()
            if attempt == TRIES - 1:
                err = RuntimeError(f"{label}: piece {i} failed after {TRIES} tries ({redact_token(last_err, self.token)})")
                with self.lock:
                    self.first_error = err
                self.stop.set()
                raise err
            if self.stop.wait(wait_s):
                with self.lock:
                    self.first_error = self.first_error or RuntimeError(f"{label}: download interrupted")
                raise self.first_error
        return False

    def run(self):
        self._check_user_cancel()
        todo = [i for i in range(len(self.pieces)) if i not in self.done]
        self._report(force=True)
        if not todo:
            return
        pool = concurrent.futures.ThreadPoolExecutor(max_workers=min(self.connections, len(todo)))
        futures = [pool.submit(self.piece, i) for i in todo]
        try:
            for fut in concurrent.futures.as_completed(futures):
                fut.result()
                if self._check_user_cancel():
                    break
        except Exception as e:
            self.stop.set()
            with self.lock:
                first = self.first_error or e
            for f in futures:
                f.cancel()
            pool.shutdown(wait=True, cancel_futures=True)
            raise first
        pool.shutdown(wait=True, cancel_futures=True)
        if self.cancelled_by_user or _cancel_requested(self.cancel_event):
            self.cancelled_by_user = True
            raise DownloadCancelled("download cancelled")


def _check_existing_complete(dest, size, sha256):
    """Skip-fast and hash-once verification of an existing completed dest. Returns hex sha or None."""
    dest = Path(dest)
    if not dest.is_file() or dest.is_symlink():
        return None
    sidecar = Path(str(dest) + ".sha256")
    if size > 0 and dest.stat().st_size != size:
        return None
    want = (sha256 or "").strip().lower()
    side_txt = ""
    try:
        if sidecar.is_file():
            side_txt = sidecar.read_text(encoding="utf-8").strip().split()[0].lower()
    except (OSError, IndexError):
        side_txt = ""
    if want and side_txt == want:
        return side_txt
    if not want and side_txt:
        return side_txt
    digest = sha256_file(dest)
    if not want or digest.lower() == want:
        write_sha_sidecar(dest, digest)
        return digest
    return None


def download_file(entry, models_root, token=None, progress=None, volume_mount=None, chunk=None, connections=None, on_wait=None, cancel_event=None):
    """Download one manifest entry atomically into <models_root>/<folder>/<match>.

    progress(info) receives dict events with file_got, file_size, speed, state ('downloading',
    'checking', 'done', 'skipped'). Returns dict {id, path, sha256, skipped}.
    """
    models_root = Path(models_root)
    folder = entry["folder"].strip("/")
    match = entry["match"]
    dest = models_root / folder / match
    dest.parent.mkdir(parents=True, exist_ok=True)
    size = int(entry.get("size") or 0)
    want_sha = (entry.get("sha256") or "").strip().lower()
    label = entry.get("label") or entry["id"]
    chunk_size = CHUNK if chunk is None else chunk
    workers = CONNECTIONS if connections is None else connections
    lock_root = _default_lock_root(models_root, volume_mount)
    part = Path(str(dest) + ".part")
    meta = Path(str(part) + ".json")

    cached = _check_existing_complete(dest, size, want_sha)
    if cached is not None:
        if progress:
            progress({"state": "skipped", "file_got": size, "file_size": size, "speed": 0.0})
        return {"id": entry["id"], "path": str(dest), "sha256": cached, "skipped": True}

    lock = _FileLock(lock_root, f"{folder}/{match}", on_wait=on_wait)
    with lock:
        cached = _check_existing_complete(dest, size, want_sha)
        if cached is not None:
            if progress:
                progress({"state": "skipped", "file_got": size, "file_size": size, "speed": 0.0})
            return {"id": entry["id"], "path": str(dest), "sha256": cached, "skipped": True}

        hf_url = entry["url"]
        try:
            cdn_url, probed_total, ranges_ok = _probe(hf_url, token)
        except DownloadAuthError as e:
            raise DownloadAuthError(_refusal_message(entry, 401, token, hf_url)) from None
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                raise DownloadAuthError(_refusal_message(entry, e.code, token, hf_url)) from None
            raise RuntimeError(f"{label}: download probe failed with HTTP {e.code}") from None
        except OSError as e:
            if is_volume_full_error(e):
                raise
            raise RuntimeError(f"{label}: download probe failed ({redact_token(str(e), token)})") from None

        if not size:
            size = probed_total
        state_box = {"got": 0, "speed": 0.0, "start": time.time()}

        def report_file(got, speed=0.0, _done_n=0, _tot_n=0):
            state_box["got"] = min(got, size) if size else got
            state_box["speed"] = float(speed)
            if progress:
                progress({
                    "state": "downloading",
                    "file_got": state_box["got"],
                    "file_size": size,
                    "speed": state_box["speed"],
                    "got": state_box["got"],
                })

        try:
            if size <= chunk_size or not ranges_ok or size <= 0:
                _check_free_space(part.parent, size)
                single_start = time.time()
                single_got = [0]

                def on_single_chunk(n):
                    single_got[0] += n
                    el = max(1e-6, time.time() - single_start)
                    report_file(single_got[0], single_got[0] / el)

                _single_stream(entry, hf_url, token, size, part, on_single_chunk, cancel_event=cancel_event)
                if _cancel_requested(cancel_event):
                    raise DownloadCancelled("download cancelled")
                if size and part.stat().st_size != size:
                    raise RuntimeError(f"{label}: downloaded size {part.stat().st_size} != expected {size}")
            else:
                pd = _PiecesDownloader(entry, hf_url, cdn_url, size, token, part, chunk_size, workers, report_file, cancel_event=cancel_event)
                pd.run()
            if _cancel_requested(cancel_event):
                raise DownloadCancelled("download cancelled")

            if progress:
                progress({"state": "checking", "file_got": size, "file_size": size, "speed": 0.0})

            def on_hash_chunk(n):
                if progress:
                    progress({"state": "checking", "hash_step": n, "file_got": size, "file_size": size, "speed": 0.0})

            digest = sha256_file(part, on_progress=on_hash_chunk)
            actual_size = part.stat().st_size
            if (size and actual_size != size) or (want_sha and digest.lower() != want_sha):
                try:
                    part.unlink(missing_ok=True)
                    meta.unlink(missing_ok=True)
                except OSError:
                    pass
                raise RuntimeError(
                    f"{label}: SHA-256/size verification failed (expected size {size} sha256 {want_sha or '(none)'}, "
                    f"got size {actual_size} sha256 {digest}); partial file removed"
                )
            os.replace(part, dest)
            write_sha_sidecar(dest, digest)
            meta.unlink(missing_ok=True)
        except DownloadCancelled:
            try:
                part.unlink(missing_ok=True)
                meta.unlink(missing_ok=True)
            except OSError:
                pass
            raise
        except OSError as e:
            if is_volume_full_error(e):
                free = shutil.disk_usage(str(dest.parent)).free
                raise VolumeFullError(volume_full_message(size, free), needed_bytes=size, free_bytes=free) from None
            raise

        if progress:
            progress({"state": "done", "file_got": size, "file_size": size, "speed": 0.0})
        return {"id": entry["id"], "path": str(dest), "sha256": digest, "skipped": False}


def download_models(entries, models_root, token=None, progress=None, volume_mount=None, chunk=None, connections=None):
    """Sequentially download manifest entries, reporting aggregate bytesDone/bytesTotal/percent."""
    entries = list(entries)
    count = len(entries)
    total_bytes = sum(int(e.get("size") or 0) for e in entries)
    finished = 0
    results = []
    for idx, entry in enumerate(entries, start=1):
        label = entry.get("label") or entry["id"]
        esize = int(entry.get("size") or 0)

        def file_cb(ev, _entry=entry, _idx=idx, _esize=esize, _label=label):
            ev_state = ev.get("state", "downloading")
            file_got = int(ev.get("file_got") or 0)
            bytes_done = finished + min(file_got, _esize if _esize else file_got)
            pct = int(min(100, (bytes_done * 100 // total_bytes))) if total_bytes else (100 if ev_state in ("done", "skipped") else 0)
            speed = float(ev.get("speed") or 0.0)
            mbs = f" · {speed / 1e6:.1f} MB/s" if speed > 0 else ""
            detail = f"{_label} ({_idx} of {count}){mbs}"
            if ev_state == "checking":
                detail = f"Checking checksum of {_label} ({_idx} of {count})"
            elif ev_state in ("done", "skipped"):
                detail = f"{_label} ({_idx} of {count}) ready"
            out = {
                "state": ev_state,
                "id": _entry["id"],
                "label": _label,
                "index": _idx,
                "count": count,
                "got": file_got,
                "file_got": file_got,
                "file_size": _esize,
                "bytesDone": min(bytes_done, total_bytes) if total_bytes else bytes_done,
                "bytesTotal": total_bytes,
                "percent": max(0, min(100, pct)),
                "speed": speed,
                "detail": detail,
            }
            if progress:
                progress(out)

        def wait_cb(_entry=entry, _idx=idx, _label=label):
            if progress:
                done_b = finished
                pct = int(min(100, done_b * 100 // total_bytes)) if total_bytes else 0
                progress({
                    "state": "waiting_lock",
                    "id": _entry["id"],
                    "label": _label,
                    "index": _idx,
                    "count": count,
                    "got": 0,
                    "file_got": 0,
                    "file_size": _esize,
                    "bytesDone": done_b,
                    "bytesTotal": total_bytes,
                    "percent": max(0, min(100, pct)),
                    "speed": 0.0,
                    "detail": f"Another process on this volume is downloading this file — sharing result ({_idx} of {count})",
                })

        res = download_file(
            entry,
            models_root,
            token=token,
            progress=file_cb,
            volume_mount=volume_mount,
            chunk=chunk,
            connections=connections,
            on_wait=wait_cb,
        )
        results.append(res)
        finished += esize
    return results


def civitai_download_url(site, version_id, token):
    if site not in _CIVITAI_HOSTS:
        raise ValueError(f"unsupported civitai site: {site}")
    base = _CIVITAI_HOSTS[site]
    return (
        f"{base}/api/download/models/{int(version_id)}"
        f"?type=Model&format=SafeTensor&token={urllib.parse.quote(str(token or ''), safe='')}"
    )


def download_civitai(dest, version_id, site, token, expected_size=0, sha256="", rel_folder="", file_name="", progress=None, lock_root=None, volume_mount=None, url_builder=None, cancel_event=None, should_cancel=None):
    """Stream a Civitai model version to <dest> with Range resume, sha256 verify, token redaction.

    Token lives only in memory (and in the URL query sent to the Civitai origin). It is never
    written to .part.json and is redacted from every raised error message.
    Explicit user cancellation removes .part/.part.json and raises DownloadCancelled.
    """
    if site not in ("safe", "mature"):
        raise ValueError("site must be 'safe' or 'mature'")
    vid = int(version_id)
    if vid <= 0:
        raise ValueError("version_id must be positive")
    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = Path(str(dest) + ".part")
    meta = Path(str(part) + ".json")
    sidecar = Path(str(dest) + ".sha256")
    expected_size = int(expected_size or 0)
    want_sha = (sha256 or "").strip().lower()
    lroot = Path(lock_root) if lock_root else (Path(volume_mount) / ".locks" / "models" if volume_mount else None)
    lock = _FileLock(lroot, f"lora/{rel_folder}/{file_name or dest.name}") if lroot else None

    def cancelled():
        return _cancel_requested(cancel_event, should_cancel)

    def clean_cancel():
        try:
            part.unlink(missing_ok=True)
            meta.unlink(missing_ok=True)
        except OSError:
            pass
        raise DownloadCancelled("Civitai download cancelled by user")

    def _run_locked():
        if cancelled():
            clean_cancel()
        cached = _check_existing_complete(dest, expected_size, want_sha)
        if cached is not None:
            if progress:
                progress({"bytesDone": expected_size or dest.stat().st_size, "bytesTotal": expected_size or dest.stat().st_size, "percent": 100, "speed": 0.0})
            return {"sha256": cached, "size_bytes": dest.stat().st_size, "skipped": True}

        reserve = RESERVE_BYTES
        need_free = max(expected_size, reserve) if expected_size > 0 else reserve
        free_now = int(shutil.disk_usage(str(part.parent)).free)
        if free_now < need_free:
            raise VolumeFullError(
                volume_full_message(max(0, need_free - reserve), free_now, reserve),
                needed_bytes=need_free,
                free_bytes=free_now,
            )

        builder = url_builder or civitai_download_url
        url = builder(site, vid, token)
        opener = make_opener()
        last_err = ""
        for attempt in range(TRIES):
            if cancelled():
                clean_cancel()
            existing = part.stat().st_size if part.exists() else 0
            if expected_size and existing > expected_size:
                part.unlink(missing_ok=True)
                existing = 0
            headers = {**_hf_headers(url, token), "User-Agent": "FlickStudio-Pod/1.0"}
            if existing > 0:
                headers["Range"] = f"bytes={existing}-"
            req = urllib.request.Request(url, headers=headers)
            received = existing
            total = expected_size
            start_bytes = 0
            t0 = time.time()
            last_save = time.time()
            last_report = 0.0
            got_this_try = 0
            try:
                with opener.open(req, timeout=120) as r:
                    status = r.status
                    if existing > 0 and status == 206:
                        mode = "r+b"
                        received = existing
                    else:
                        mode = "wb"
                        received = 0
                    total = expected_size
                    cr = r.headers.get("Content-Range") or ""
                    if "/" in cr:
                        tail = cr.rsplit("/", 1)[-1].strip()
                        if tail.isdigit() and int(tail) > 0:
                            total = int(tail)
                    elif total <= 0:
                        cl = r.headers.get("Content-Length")
                        if cl and cl.isdigit():
                            total = int(cl) + (existing if mode == "r+b" else 0)
                    start_bytes = received
                    with open(part, mode) as f:
                        if mode == "r+b":
                            f.seek(existing)
                        while True:
                            if cancelled():
                                f.close()
                                clean_cancel()
                            b = r.read(1 << 20)
                            if not b:
                                break
                            try:
                                f.write(b)
                            except OSError as e:
                                if is_volume_full_error(e):
                                    free = shutil.disk_usage(str(part.parent)).free
                                    raise VolumeFullError(volume_full_message(total, free), needed_bytes=total, free_bytes=free) from None
                                raise
                            received += len(b)
                            got_this_try += len(b)
                            now = time.time()
                            if progress and now - last_report >= 0.25:
                                last_report = now
                                pct = int(min(100, received * 100 // total)) if total else 0
                                progress({
                                    "bytesDone": received,
                                    "bytesTotal": total,
                                    "percent": max(0, min(100, pct)),
                                    "speed": (received - start_bytes) / max(1e-6, now - t0),
                                })
                            if now - last_save >= 4.0:
                                last_save = now
                                try:
                                    atomic_write_json(meta, {"site": site, "version_id": vid, "expected_size": total, "received": received})
                                except OSError:
                                    pass
                        f.flush()
                        os.fsync(f.fileno())
                if total and received != total:
                    raise OSError(f"incomplete download: {received} of {total} bytes")
                break
            except DownloadCancelled:
                clean_cancel()
            except VolumeFullError as e:
                raise VolumeFullError(redact_token(str(e), token), e.needed_bytes, e.free_bytes) from None
            except urllib.error.HTTPError as e:
                reason_s = redact_token(str(e.reason or ""), token)[:120]
                if e.code in (401, 403):
                    raise PermissionError(redact_token(f"Civitai refused download (HTTP {e.code} {reason_s}) — check your Civitai API key", token)) from None
                ra = e.headers.get("Retry-After") or ""
                if e.code == 429:
                    try:
                        wait_s = max(10.0, float(ra))
                    except ValueError:
                        wait_s = 10.0
                else:
                    wait_s = min(60.0, float(2 ** attempt))
                last_err = f"HTTP {e.code} {reason_s}"
                try:
                    e.close()
                except Exception:
                    pass
            except Exception as e:
                if is_volume_full_error(e):
                    free = shutil.disk_usage(str(part.parent)).free
                    raise VolumeFullError(volume_full_message(total, free), needed_bytes=total, free_bytes=free) from None
                last_err = redact_token(str(e) or type(e).__name__, token)
                wait_s = min(60.0, float(2 ** attempt))
            try:
                atomic_write_json(meta, {"site": site, "version_id": vid, "expected_size": expected_size, "received": part.stat().st_size if part.exists() else 0})
            except OSError:
                pass
            if cancelled():
                clean_cancel()
            if attempt == TRIES - 1:
                raise RuntimeError(redact_token(f"Civitai download failed after {TRIES} attempts: {last_err}", token))
            _cancellable_sleep(min(wait_s, 2.0) if not last_err.startswith("HTTP 429") else min(wait_s, 30.0), cancel_event=cancel_event)

        digest = sha256_file(part)
        actual_size = part.stat().st_size
        if want_sha and digest.lower() != want_sha:
            part.unlink(missing_ok=True)
            meta.unlink(missing_ok=True)
            raise RuntimeError(redact_token(f"Civitai SHA-256 mismatch (expected {want_sha}, got {digest}) — partial file removed", token))
        if expected_size and actual_size != expected_size:
            raise RuntimeError(redact_token(f"Civitai size mismatch (expected {expected_size}, got {actual_size})", token))
        os.replace(part, dest)
        write_sha_sidecar(dest, digest)
        meta.unlink(missing_ok=True)
        if progress:
            progress({"bytesDone": actual_size, "bytesTotal": actual_size, "percent": 100, "speed": 0.0})
        return {"sha256": digest, "size_bytes": actual_size, "skipped": False}

    try:
        if lock is not None:
            with lock:
                return _run_locked()
        return _run_locked()
    except (DownloadAuthError, PermissionError, VolumeFullError, DownloadCancelled):
        raise
    except Exception as e:
        raise RuntimeError(redact_token(str(e) or type(e).__name__, token)) from None
