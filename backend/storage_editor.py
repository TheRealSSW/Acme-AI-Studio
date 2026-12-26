"""Pure-stdlib Local Filesystem & Cloud Storage File Editor for Acme AI Studio (PRO+).

Supports:
  1. Local disk directories (with strict path-traversal & symlink containment)
  2. Live S3 / Cloudflare R2 / MinIO buckets (AWS Signature V4, pure stdlib)
  3. Live Supabase Storage buckets (REST API)
  4. Synced Cloud Bucket Workspace fallback (`cloud_objects` SQLite table, E2EE synced)
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import mimetypes
import shutil
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


MAX_TEXT_EDIT_BYTES = 512 * 1024     # 512 KB for in-app text editor
MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB for file uploads


def normalize_rel_path(raw: str) -> str:
    """Normalize a relative POSIX-style path, rejecting traversal or absolute paths."""
    cleaned = (raw or "").replace("\\", "/").strip()
    while cleaned.startswith("./"):
        cleaned = cleaned[2:]
    cleaned = cleaned.strip("/")
    if not cleaned:
        return ""
    if ":" in cleaned.split("/", 1)[0]:
        raise ValueError("Absolute drive paths are not allowed.")
    parts = [p for p in cleaned.split("/") if p and p != "."]
    if any(p == ".." for p in parts):
        raise ValueError("Path escapes project directory ('..' is not allowed).")
    return "/".join(parts)


def _safe_resolve_local(root_path: str, rel_path: str = "", allow_root: bool = False) -> Tuple[Path, Path, str]:
    root = Path(root_path).resolve()
    rel = normalize_rel_path(rel_path)
    if not rel:
        if allow_root:
            return root, root, ""
        raise ValueError("A relative file or folder path is required.")
    target = (root / rel).resolve()
    if target != root:
        try:
            target.relative_to(root)
        except ValueError as exc:
            raise ValueError("Path escapes project directory.") from exc
    return root, target, rel


def _is_probably_binary(data: bytes) -> bool:
    if not data:
        return False
    if b"\x00" in data[:8192]:
        return True
    try:
        data[:8192].decode("utf-8")
        return False
    except UnicodeDecodeError:
        return True


def _utc_iso(ts: Optional[float] = None) -> str:
    dt = datetime.fromtimestamp(ts, tz=timezone.utc) if ts is not None else datetime.now(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


# ----------------------------------------------------------------------
# Local Filesystem Operations
# ----------------------------------------------------------------------
def list_local_dir(root_path: str, subpath: str = "") -> Dict[str, Any]:
    root, target, rel = _safe_resolve_local(root_path, subpath, allow_root=True)
    if not root.exists() or not root.is_dir():
        return {
            "exists": False,
            "path": str(root),
            "subpath": rel,
            "is_cloud": False,
            "mode": "local",
            "entries": [],
            "note": "Directory path does not exist on this computer.",
        }
    if not target.exists() or not target.is_dir():
        return {
            "exists": False,
            "path": str(root),
            "subpath": rel,
            "is_cloud": False,
            "mode": "local",
            "entries": [],
            "note": f"Subfolder '{rel}' was not found.",
        }
    entries: List[Dict[str, Any]] = []
    try:
        items = sorted(target.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))
        for item in items[:250]:
            try:
                st = item.stat()
                is_dir = item.is_dir()
                size = 0 if is_dir else st.st_size
                mod = _utc_iso(st.st_mtime)
            except OSError:
                is_dir = item.is_dir()
                size = 0
                mod = ""
            child_rel = f"{rel}/{item.name}" if rel else item.name
            entries.append({
                "name": item.name,
                "rel_path": child_rel,
                "is_dir": is_dir,
                "size": size,
                "modified": mod,
            })
    except OSError as exc:
        return {
            "exists": False,
            "path": str(root),
            "subpath": rel,
            "is_cloud": False,
            "mode": "local",
            "entries": [],
            "note": str(exc),
        }
    return {
        "exists": True,
        "path": str(root),
        "subpath": rel,
        "is_cloud": False,
        "mode": "local",
        "entries": entries,
        "note": "",
    }


def read_local_file(root_path: str, rel_path: str) -> Dict[str, Any]:
    _, target, rel = _safe_resolve_local(root_path, rel_path)
    if not target.exists() or not target.is_file():
        raise FileNotFoundError(f"File not found: {rel}")
    st = target.stat()
    raw = target.read_bytes()
    is_bin = _is_probably_binary(raw)
    if is_bin:
        return {
            "rel_path": rel,
            "content": "",
            "size": st.st_size,
            "is_binary": True,
            "truncated": False,
            "modified": _utc_iso(st.st_mtime),
            "mode": "local",
        }
    truncated = len(raw) > MAX_TEXT_EDIT_BYTES
    text = raw[:MAX_TEXT_EDIT_BYTES].decode("utf-8", errors="replace")
    return {
        "rel_path": rel,
        "content": text,
        "size": st.st_size,
        "is_binary": False,
        "truncated": truncated,
        "modified": _utc_iso(st.st_mtime),
        "mode": "local",
    }


def write_local_file(root_path: str, rel_path: str, content: str) -> Dict[str, Any]:
    _, target, rel = _safe_resolve_local(root_path, rel_path)
    data = (content if content is not None else "").encode("utf-8")
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError("File exceeds maximum editable size (10 MB).")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return {"ok": True, "rel_path": rel, "size": len(data), "mode": "local"}


def upload_local_file(root_path: str, rel_path: str, raw_bytes: bytes) -> Dict[str, Any]:
    _, target, rel = _safe_resolve_local(root_path, rel_path)
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise ValueError("Uploaded file exceeds 10 MB limit.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(raw_bytes)
    return {"ok": True, "rel_path": rel, "size": len(raw_bytes), "mode": "local"}


def mkdir_local(root_path: str, rel_path: str) -> Dict[str, Any]:
    _, target, rel = _safe_resolve_local(root_path, rel_path)
    target.mkdir(parents=True, exist_ok=True)
    return {"ok": True, "rel_path": rel, "mode": "local"}


def rename_local(root_path: str, old_rel: str, new_rel: str) -> Dict[str, Any]:
    root, old_target, orel = _safe_resolve_local(root_path, old_rel)
    _, new_target, nrel = _safe_resolve_local(root_path, new_rel)
    if old_target == root or new_target == root:
        raise ValueError("Cannot rename the project root folder.")
    if not old_target.exists():
        raise FileNotFoundError(f"Item not found: {orel}")
    if new_target.exists():
        raise ValueError(f"Destination already exists: {nrel}")
    new_target.parent.mkdir(parents=True, exist_ok=True)
    old_target.rename(new_target)
    return {"ok": True, "old_path": orel, "new_path": nrel, "mode": "local"}


def delete_local(root_path: str, rel_path: str) -> Dict[str, Any]:
    root, target, rel = _safe_resolve_local(root_path, rel_path)
    if target == root:
        raise ValueError("Refusing to delete project root folder.")
    if not target.exists():
        raise FileNotFoundError(f"Item not found: {rel}")
    if target.is_dir():
        shutil.rmtree(target)
    else:
        target.unlink()
    return {"ok": True, "rel_path": rel, "mode": "local"}


# ----------------------------------------------------------------------
# AWS SigV4 Pure-Stdlib S3 / Cloudflare R2 / MinIO Client
# ----------------------------------------------------------------------
def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _sigv4_headers(
    method: str,
    endpoint_url: str,
    bucket: str,
    object_key: str,
    query: str,
    access_key: str,
    secret_key: str,
    region: str,
    payload: bytes = b"",
    content_type: str = "",
    extra_headers: Optional[Dict[str, str]] = None,
    amz_date: Optional[str] = None,
) -> Tuple[str, Dict[str, str]]:
    """Build URL and SigV4-signed HTTP headers for S3-compatible object storage."""
    ep = urllib.parse.urlparse(endpoint_url.rstrip("/"))
    host = ep.netloc
    scheme = ep.scheme or "https"
    clean_key = urllib.parse.quote(object_key.lstrip("/"), safe="/-_.~")
    canonical_uri = f"/{bucket}/{clean_key}" if clean_key else f"/{bucket}"
    url = f"{scheme}://{host}{canonical_uri}" + (f"?{query}" if query else "")

    now = datetime.now(timezone.utc)
    if not amz_date:
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = amz_date[:8]
    payload_hash = hashlib.sha256(payload).hexdigest()

    headers: Dict[str, str] = {
        "host": host,
        "x-amz-date": amz_date,
        "x-amz-content-sha256": payload_hash,
    }
    if content_type:
        headers["content-type"] = content_type
    if extra_headers:
        for k, v in extra_headers.items():
            headers[k.lower()] = v

    sorted_keys = sorted(headers.keys())
    canonical_headers = "".join(f"{k}:{headers[k].strip()}\n" for k in sorted_keys)
    signed_headers = ";".join(sorted_keys)

    # Canonicalize query string sorted by parameter name
    q_pairs = urllib.parse.parse_qsl(query, keep_blank_values=True)
    q_pairs.sort()
    canonical_qs = "&".join(
        f"{urllib.parse.quote(k, safe='-_.~')}={urllib.parse.quote(v, safe='-_.~')}"
        for k, v in q_pairs
    )

    canonical_request = "\n".join([
        method.upper(),
        canonical_uri,
        canonical_qs,
        canonical_headers,
        signed_headers,
        payload_hash,
    ])
    service = "s3"
    scope = f"{date_stamp}/{region}/{service}/aws4_request"
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_date,
        scope,
        hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
    ])

    k_date = _hmac_sha256(("AWS4" + secret_key).encode("utf-8"), date_stamp)
    k_region = _hmac_sha256(k_date, region)
    k_service = _hmac_sha256(k_region, service)
    k_signing = _hmac_sha256(k_service, "aws4_request")
    sig = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    headers["authorization"] = (
        f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, "
        f"SignedHeaders={signed_headers}, Signature={sig}"
    )
    out_headers = {k: v for k, v in headers.items() if k != "host"}
    return url, out_headers


def _parse_cloud_bucket(project: Dict[str, Any]) -> str:
    raw = (project.get("path_or_bucket") or "").strip()
    for prefix in ("s3://", "r2://", "gs://", "supabase://", "azure://"):
        if raw.lower().startswith(prefix):
            raw = raw[len(prefix):]
    return raw.strip("/").split("/", 1)[0]


def _parse_s3_config(project: Dict[str, Any], secret_plain: str) -> Optional[Dict[str, str]]:
    """Parse S3/R2 secret encoded as ACCESS_KEY:SECRET_KEY or ACCESS_KEY|SECRET_KEY|ENDPOINT_URL."""
    sec = (secret_plain or "").strip()
    if not sec:
        return None
    bucket = _parse_cloud_bucket(project)
    if not bucket:
        return None
    region = (project.get("region") or "us-east-1").strip()
    endpoint = ""
    if "|" in sec:
        parts = [p.strip() for p in sec.split("|")]
        if len(parts) < 2 or not parts[0] or not parts[1]:
            return None
        ak, sk = parts[0], parts[1]
        if len(parts) >= 3:
            endpoint = parts[2]
    elif ":" in sec and not sec.startswith(("http://", "https://")):
        ak, sk = sec.split(":", 1)
        ak, sk = ak.strip(), sk.strip()
        if not ak or not sk:
            return None
    else:
        return None

    prov = (project.get("provider") or "").lower()
    if not endpoint:
        if "r2" in prov or "cloudflare" in prov:
            return None  # R2 requires account endpoint URL
        endpoint = f"https://s3.{region}.amazonaws.com"
    if "r2" in prov and (not region or region == "global"):
        region = "auto"
    return {"bucket": bucket, "region": region or "us-east-1", "endpoint": endpoint, "access_key": ak, "secret_key": sk}


def s3_list_objects(cfg: Dict[str, str], subpath: str = "") -> Dict[str, Any]:
    prefix = normalize_rel_path(subpath)
    if prefix:
        prefix += "/"
    qs = urllib.parse.urlencode({"list-type": "2", "delimiter": "/", "prefix": prefix, "max-keys": "250"})
    url, hdrs = _sigv4_headers("GET", cfg["endpoint"], cfg["bucket"], "", qs, cfg["access_key"], cfg["secret_key"], cfg["region"])
    req = urllib.request.Request(url, headers=hdrs, method="GET")
    with urllib.request.urlopen(req, timeout=15) as resp:
        xml_bytes = resp.read()
    root = ET.fromstring(xml_bytes)
    ns = {"s3": root.tag.split("}")[0].strip("{")} if "}" in root.tag else {}
    def _f(elem, tag):
        return elem.find(f"s3:{tag}", ns) if ns else elem.find(tag)
    def _fa(elem, tag):
        return elem.findall(f"s3:{tag}", ns) if ns else elem.findall(tag)

    entries: List[Dict[str, Any]] = []
    for cp in _fa(root, "CommonPrefixes"):
        pe = _f(cp, "Prefix")
        if pe is None or not pe.text:
            continue
        p = pe.text.rstrip("/")
        name = p[len(prefix):] if p.startswith(prefix) else p
        entries.append({"name": name, "rel_path": p, "is_dir": True, "size": 0, "modified": ""})
    for c in _fa(root, "Contents"):
        ke = _f(c, "Key")
        if ke is None or not ke.text:
            continue
        k = ke.text
        if k == prefix or k.endswith("/"):
            continue
        name = k[len(prefix):] if k.startswith(prefix) else k
        se = _f(c, "Size")
        le = _f(c, "LastModified")
        entries.append({
            "name": name,
            "rel_path": k,
            "is_dir": False,
            "size": int(se.text) if se is not None and se.text else 0,
            "modified": (le.text or "") if le is not None else "",
        })
    return {
        "exists": True,
        "path": f"s3://{cfg['bucket']}",
        "subpath": normalize_rel_path(subpath),
        "is_cloud": True,
        "mode": "live_s3",
        "entries": entries,
        "note": f"Connected live to {cfg['bucket']} ({cfg['region']})",
    }


def s3_read_object(cfg: Dict[str, str], rel_path: str) -> Dict[str, Any]:
    rel = normalize_rel_path(rel_path)
    url, hdrs = _sigv4_headers("GET", cfg["endpoint"], cfg["bucket"], rel, "", cfg["access_key"], cfg["secret_key"], cfg["region"])
    req = urllib.request.Request(url, headers=hdrs, method="GET")
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read()
        mod = resp.headers.get("Last-Modified", "")
    is_bin = _is_probably_binary(raw)
    return {
        "rel_path": rel,
        "content": "" if is_bin else raw[:MAX_TEXT_EDIT_BYTES].decode("utf-8", errors="replace"),
        "size": len(raw),
        "is_binary": is_bin,
        "truncated": (not is_bin) and len(raw) > MAX_TEXT_EDIT_BYTES,
        "modified": mod,
        "mode": "live_s3",
    }


def s3_put_object(cfg: Dict[str, str], rel_path: str, data: bytes) -> Dict[str, Any]:
    rel = normalize_rel_path(rel_path)
    ctype, _ = mimetypes.guess_type(rel)
    url, hdrs = _sigv4_headers(
        "PUT", cfg["endpoint"], cfg["bucket"], rel, "",
        cfg["access_key"], cfg["secret_key"], cfg["region"],
        payload=data, content_type=ctype or "application/octet-stream",
    )
    req = urllib.request.Request(url, data=data, headers=hdrs, method="PUT")
    with urllib.request.urlopen(req, timeout=30) as resp:
        resp.read()
    return {"ok": True, "rel_path": rel, "size": len(data), "mode": "live_s3"}


def s3_delete_object(cfg: Dict[str, str], rel_path: str) -> Dict[str, Any]:
    rel = normalize_rel_path(rel_path)
    url, hdrs = _sigv4_headers("DELETE", cfg["endpoint"], cfg["bucket"], rel, "", cfg["access_key"], cfg["secret_key"], cfg["region"])
    req = urllib.request.Request(url, headers=hdrs, method="DELETE")
    with urllib.request.urlopen(req, timeout=20) as resp:
        resp.read()
    return {"ok": True, "rel_path": rel, "mode": "live_s3"}


def s3_rename_object(cfg: Dict[str, str], old_rel: str, new_rel: str) -> Dict[str, Any]:
    orel = normalize_rel_path(old_rel)
    nrel = normalize_rel_path(new_rel)
    copy_src = f"/{cfg['bucket']}/{urllib.parse.quote(orel, safe='/-_.~')}"
    url, hdrs = _sigv4_headers(
        "PUT", cfg["endpoint"], cfg["bucket"], nrel, "",
        cfg["access_key"], cfg["secret_key"], cfg["region"],
        extra_headers={"x-amz-copy-source": copy_src},
    )
    req = urllib.request.Request(url, data=b"", headers=hdrs, method="PUT")
    with urllib.request.urlopen(req, timeout=30) as resp:
        resp.read()
    s3_delete_object(cfg, orel)
    return {"ok": True, "old_path": orel, "new_path": nrel, "mode": "live_s3"}


# ----------------------------------------------------------------------
# Supabase Storage REST Client
# ----------------------------------------------------------------------
def _parse_supabase_config(project: Dict[str, Any], secret_plain: str) -> Optional[Dict[str, str]]:
    if (project.get("provider") or "").lower() != "supabase":
        return None
    sec = (secret_plain or "").strip()
    if "|" not in sec:
        return None
    url_part, key_part = [p.strip() for p in sec.split("|", 1)]
    if not url_part.startswith("https://") or not key_part:
        return None
    bucket = _parse_cloud_bucket(project)
    if not bucket:
        return None
    return {"base_url": url_part.rstrip("/"), "api_key": key_part, "bucket": bucket}


def supabase_list_objects(cfg: Dict[str, str], subpath: str = "") -> Dict[str, Any]:
    prefix = normalize_rel_path(subpath)
    body = json.dumps({"prefix": prefix, "limit": 200, "offset": 0, "sortBy": {"column": "name", "order": "asc"}}).encode("utf-8")
    req = urllib.request.Request(
        f"{cfg['base_url']}/storage/v1/object/list/{urllib.parse.quote(cfg['bucket'])}",
        data=body,
        headers={
            "Authorization": f"Bearer {cfg['api_key']}",
            "apikey": cfg["api_key"],
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        items = json.loads(resp.read().decode("utf-8"))
    entries: List[Dict[str, Any]] = []
    for it in items:
        name = it.get("name") or ""
        if not name or name == ".emptyFolderPlaceholder":
            continue
        is_dir = it.get("id") is None
        rel = f"{prefix}/{name}" if prefix else name
        meta = it.get("metadata") or {}
        entries.append({
            "name": name,
            "rel_path": rel,
            "is_dir": is_dir,
            "size": int(meta.get("size") or 0),
            "modified": it.get("updated_at") or "",
        })
    return {
        "exists": True,
        "path": f"supabase://{cfg['bucket']}",
        "subpath": prefix,
        "is_cloud": True,
        "mode": "live_supabase",
        "entries": entries,
        "note": f"Connected live to Supabase bucket '{cfg['bucket']}'",
    }


def supabase_read_object(cfg: Dict[str, str], rel_path: str) -> Dict[str, Any]:
    rel = normalize_rel_path(rel_path)
    qpath = urllib.parse.quote(rel, safe="/")
    req = urllib.request.Request(
        f"{cfg['base_url']}/storage/v1/object/{urllib.parse.quote(cfg['bucket'])}/{qpath}",
        headers={"Authorization": f"Bearer {cfg['api_key']}", "apikey": cfg["api_key"]},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read()
    is_bin = _is_probably_binary(raw)
    return {
        "rel_path": rel,
        "content": "" if is_bin else raw[:MAX_TEXT_EDIT_BYTES].decode("utf-8", errors="replace"),
        "size": len(raw),
        "is_binary": is_bin,
        "truncated": (not is_bin) and len(raw) > MAX_TEXT_EDIT_BYTES,
        "modified": "",
        "mode": "live_supabase",
    }


def supabase_put_object(cfg: Dict[str, str], rel_path: str, data: bytes) -> Dict[str, Any]:
    rel = normalize_rel_path(rel_path)
    qpath = urllib.parse.quote(rel, safe="/")
    ctype, _ = mimetypes.guess_type(rel)
    req = urllib.request.Request(
        f"{cfg['base_url']}/storage/v1/object/{urllib.parse.quote(cfg['bucket'])}/{qpath}",
        data=data,
        headers={
            "Authorization": f"Bearer {cfg['api_key']}",
            "apikey": cfg["api_key"],
            "Content-Type": ctype or "application/octet-stream",
            "x-upsert": "true",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        resp.read()
    return {"ok": True, "rel_path": rel, "size": len(data), "mode": "live_supabase"}


def supabase_delete_object(cfg: Dict[str, str], rel_path: str) -> Dict[str, Any]:
    rel = normalize_rel_path(rel_path)
    body = json.dumps({"prefixes": [rel]}).encode("utf-8")
    req = urllib.request.Request(
        f"{cfg['base_url']}/storage/v1/object/{urllib.parse.quote(cfg['bucket'])}",
        data=body,
        headers={
            "Authorization": f"Bearer {cfg['api_key']}",
            "apikey": cfg["api_key"],
            "Content-Type": "application/json",
        },
        method="DELETE",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        resp.read()
    return {"ok": True, "rel_path": rel, "mode": "live_supabase"}


def resolve_live_cloud_driver(store: Any, project: Dict[str, Any]) -> Tuple[Optional[str], Optional[Dict[str, str]]]:
    """Check linked API keys for live S3/R2 or Supabase Storage credentials."""
    if project.get("kind") != "cloud":
        return None, None
    linked = project.get("linked_key_ids") or []
    if not linked:
        return None, None
    with store._lock, store._connect() as conn:
        placeholders = ",".join("?" for _ in linked)
        rows = conn.execute(
            f"SELECT id, provider, secret_encrypted FROM api_keys WHERE id IN ({placeholders})",
            tuple(linked),
        ).fetchall()
    for r in rows:
        try:
            sec = store.crypto.decrypt(r["secret_encrypted"])
        except Exception:
            continue
        sb_cfg = _parse_supabase_config(project, sec)
        if sb_cfg:
            return "live_supabase", sb_cfg
        s3_cfg = _parse_s3_config(project, sec)
        if s3_cfg:
            return "live_s3", s3_cfg
    return None, None
