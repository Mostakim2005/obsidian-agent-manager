#!/usr/bin/env python3
"""Sync pinned Obsidian notes, links, PDFs, and EPUBs as pointer events into RAG Manager."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import httpx

DEFAULT_MANAGER_URL = "http://127.0.0.1:27125"
DEFAULT_RAG_URL = "http://127.0.0.1:27130"
XREF_LINE_RE = re.compile(r"^xref_id\s*:\s*(.+?)\s*$")


def get_ecosystem_registry_path() -> Path:
    """Resolve LOCAL_ECOSYSTEM_REGISTRY per discovery-and-security priority order."""
    env_path = os.environ.get("LOCAL_ECOSYSTEM_REGISTRY", "").strip()
    if env_path:
        return Path(env_path)
    primary = Path.home() / ".local" / "share" / "ecosystem-registry.json"
    if primary.exists():
        return primary
    local_app_data = os.environ.get("LOCALAPPDATA", "").strip()
    if local_app_data:
        fallback = Path(local_app_data) / "SharedLibraries" / "ecosystem-registry.json"
        if fallback.exists():
            return fallback
    return primary


def get_ecosystem_secrets_path() -> Path:
    """Resolve LOCAL_ECOSYSTEM_SECRETS path."""
    env_path = os.environ.get("LOCAL_ECOSYSTEM_SECRETS", "").strip()
    if env_path:
        return Path(env_path)
    return Path.home() / ".local" / "share" / "ecosystem-secrets.json"


def _load_json_dict(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _extract_token(secrets: dict[str, Any], key: str) -> str:
    tokens = secrets.get("tokens")
    if isinstance(tokens, dict):
        val = tokens.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    nested = secrets.get(key)
    if isinstance(nested, dict):
        val = nested.get("token")
        if isinstance(val, str) and val.strip():
            return val.strip()
    elif isinstance(nested, str) and nested.strip():
        return nested.strip()
    return ""


def discover_obsidian_vault_path() -> Path | None:
    """Resolve canonical Obsidian vault path from ecosystem-registry.json or vaults.json."""
    registry = _load_json_dict(get_ecosystem_registry_path())
    apps = registry.get("apps")
    if isinstance(apps, dict):
        obs = apps.get("obsidian")
        if isinstance(obs, dict) and isinstance(obs.get("vaultPath"), str) and obs["vaultPath"].strip():
            return Path(obs["vaultPath"].strip())

    vaults = _load_json_dict(Path.home() / ".obsidian-agent-manager" / "vaults.json")
    for raw_path in vaults.keys():
        if isinstance(raw_path, str) and raw_path.strip():
            return Path(raw_path.strip())
    return None


def discover_default_manager_url() -> str:
    """Resolve Obsidian Agent Manager URL from vaults.json and ecosystem-registry.json."""
    registry = _load_json_dict(get_ecosystem_registry_path())
    apps = registry.get("apps") if isinstance(registry.get("apps"), dict) else {}
    obs_cfg = apps.get("obsidian") if isinstance(apps.get("obsidian"), dict) else {}
    preferred_vault = obs_cfg.get("vaultPath") if isinstance(obs_cfg.get("vaultPath"), str) else None

    vaults = _load_json_dict(Path.home() / ".obsidian-agent-manager" / "vaults.json")
    if vaults:
        if preferred_vault:
            norm_pref = os.path.normcase(os.path.normpath(preferred_vault))
            for key, entry in vaults.items():
                if (
                    os.path.normcase(os.path.normpath(str(key))) == norm_pref
                    and isinstance(entry, dict)
                    and isinstance(entry.get("url"), str)
                    and entry["url"].strip()
                ):
                    return entry["url"].strip().rstrip("/")
        first = next(iter(vaults.values()))
        if isinstance(first, dict) and isinstance(first.get("url"), str) and first["url"].strip():
            return first["url"].strip().rstrip("/")

    services = registry.get("services") if isinstance(registry.get("services"), dict) else {}
    svc_obs = services.get("obsidianAgentManager") if isinstance(services.get("obsidianAgentManager"), dict) else {}
    for candidate in (obs_cfg.get("agentManagerUrl"), obs_cfg.get("url"), svc_obs.get("url")):
        if isinstance(candidate, str) and candidate.strip():
            return candidate.strip().rstrip("/")

    return DEFAULT_MANAGER_URL


def discover_manager_token() -> str:
    """Resolve Obsidian Agent Manager Bearer token from env or ecosystem-secrets.json."""
    for env_key in ("OBSIDIAN_AGENT_MANAGER_TOKEN", "OBSIDIAN_BRIDGE_TOKEN"):
        val = os.environ.get(env_key, "").strip()
        if val:
            return val
    secrets = _load_json_dict(get_ecosystem_secrets_path())
    return _extract_token(secrets, "obsidianAgentManager")


def discover_rag_manager() -> tuple[str, str]:
    """Resolve centralized RAG Manager (url, bearer_token) from registry & secrets."""
    registry = _load_json_dict(get_ecosystem_registry_path())
    apps = registry.get("apps") if isinstance(registry.get("apps"), dict) else {}
    services = registry.get("services") if isinstance(registry.get("services"), dict) else {}

    rag_app = apps.get("ragManager") if isinstance(apps.get("ragManager"), dict) else {}
    rag_svc = services.get("ragManager") if isinstance(services.get("services"), dict) else {}
    if not rag_svc and isinstance(services.get("ragManager"), dict):
        rag_svc = services["ragManager"]

    rag_url = DEFAULT_RAG_URL
    for candidate in (rag_app.get("url"), rag_svc.get("url")):
        if isinstance(candidate, str) and candidate.strip():
            rag_url = candidate.strip().rstrip("/")
            break

    rag_token = os.environ.get("RAG_MANAGER_TOKEN", "").strip()
    if not rag_token:
        secrets = _load_json_dict(get_ecosystem_secrets_path())
        rag_token = _extract_token(secrets, "ragManager")

    return rag_url, rag_token


def extract_xref_id(file_path: Path) -> str | None:
    """Read-only extraction of YAML frontmatter xref_id from Markdown notes."""
    if file_path.suffix.lower() not in {".md", ".markdown"} or not file_path.is_file():
        return None
    try:
        text = file_path.read_text(encoding="utf-8")
    except Exception:
        return None

    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return None

    for line in lines[1:]:
        stripped = line.strip()
        if stripped == "---":
            break
        match = XREF_LINE_RE.match(stripped)
        if match:
            raw = match.group(1).split("#", 1)[0].strip()
            if (raw.startswith('"') and raw.endswith('"')) or (raw.startswith("'") and raw.endswith("'")):
                raw = raw[1:-1].strip()
            return raw or None
    return None


def fetch_bridge_paths(bridge_url: str, token: str, from_inbox: bool, include_links: bool) -> list[Path]:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    paths: list[Path] = []
    with httpx.Client(timeout=15.0) as client:
        if from_inbox:
            resp = client.get(f"{bridge_url}/inbox", headers=headers)
            resp.raise_for_status()
            for item in resp.json().get("items", []):
                if item.get("diskPath"):
                    paths.append(Path(item["diskPath"]))
        else:
            ctx_resp = client.get(f"{bridge_url}/context", headers=headers)
            ctx_resp.raise_for_status()
            ctx = ctx_resp.json()
            active = ctx.get("activeFile") or {}
            if active.get("diskPath"):
                paths.append(Path(active["diskPath"]))

            att_resp = client.get(f"{bridge_url}/context/attachments", headers=headers)
            att_resp.raise_for_status()
            for att in att_resp.json().get("attachments", []):
                if att.get("diskPath"):
                    paths.append(Path(att["diskPath"]))

            if include_links and active.get("vaultPath"):
                graph_resp = client.get(
                    f"{bridge_url}/note/graph",
                    params={"path": active["vaultPath"]},
                    headers=headers,
                )
                graph_resp.raise_for_status()
                for link in graph_resp.json().get("outgoing", []):
                    if link.get("diskPath"):
                        paths.append(Path(link["diskPath"]))

    seen: set[Path] = set()
    unique: list[Path] = []
    for p in paths:
        if p.exists() and p not in seen:
            seen.add(p)
            unique.append(p)
    return unique


def push_pointer_events(
    rag_url: str,
    rag_token: str,
    files: list[Path],
    *,
    event_type: str = "updated",
    fts_only: bool = False,
    dry_run: bool = False,
    client: httpx.Client | None = None,
) -> dict[str, Any]:
    """Push zero-duplication pointer events to centralized RAG Manager (/v1/ingest/event)."""
    if not files:
        return {"ok": True, "offline": False, "pushed": 0, "failed": 0, "results": []}

    headers: dict[str, str] = {"Content-Type": "application/json"}
    if rag_token:
        headers["Authorization"] = f"Bearer {rag_token}"

    endpoint = f"{rag_url.rstrip('/')}/v1/ingest/event"
    results: list[dict[str, Any]] = []
    pushed = 0
    failed = 0
    offline = False

    owns_client = client is None
    active_client = client or httpx.Client(timeout=30.0)
    try:
        for file_path in files:
            resolved = file_path.resolve()
            xref_id = extract_xref_id(resolved) if event_type != "deleted" else None
            payload: dict[str, Any] = {
                "source_app": "obsidian",
                "file_path": str(resolved),
                "event_type": event_type,
                "fts_only": fts_only,
                "dry_run": dry_run,
            }
            if xref_id:
                payload["xref_id"] = xref_id

            try:
                resp = active_client.post(endpoint, headers=headers, json=payload)
                resp.raise_for_status()
                body = resp.json() if resp.content else {"ok": True}
                results.append({"file_path": str(resolved), "xref_id": xref_id, "status": "ok", "response": body})
                pushed += 1
            except (httpx.ConnectError, httpx.TimeoutException) as exc:
                offline = True
                results.append({"file_path": str(resolved), "xref_id": xref_id, "status": "offline", "error": str(exc)})
                failed += 1
                break
            except httpx.HTTPError as exc:
                results.append({"file_path": str(resolved), "xref_id": xref_id, "status": "error", "error": str(exc)})
                failed += 1
    finally:
        if owns_client:
            active_client.close()

    return {
        "ok": not offline and failed == 0,
        "offline": offline,
        "rag_url": rag_url.rstrip("/"),
        "pushed": pushed,
        "failed": failed,
        "results": results,
    }


def ingest_into_rag_manager(
    files: list[Path],
    *,
    rag_url: str | None = None,
    rag_token: str | None = None,
    event_type: str = "updated",
    fts_only: bool = False,
    dry_run: bool = False,
    client: httpx.Client | None = None,
) -> dict[str, Any]:
    """Resolve RAG Manager from registry/secrets and push pointer events without copying files."""
    resolved_url, resolved_token = discover_rag_manager()
    final_url = (rag_url or resolved_url).rstrip("/")
    final_token = rag_token if rag_token is not None else resolved_token
    return push_pointer_events(
        final_url,
        final_token,
        files,
        event_type=event_type,
        fts_only=fts_only,
        dry_run=dry_run,
        client=client,
    )


def convert_epub_to_markdown(epub_path: Path, staging_dir: Path) -> Path:
    """Legacy helper: convert .epub chapters into Markdown for --legacy-deeptutor-kb."""
    from bs4 import BeautifulSoup
    from ebooklib import ITEM_DOCUMENT, epub

    staging_dir.mkdir(parents=True, exist_ok=True)
    short_hash = hashlib.sha256(str(epub_path.resolve()).encode("utf-8")).hexdigest()[:8]
    out_md = staging_dir / f"{epub_path.stem}-{short_hash}.md"
    book = epub.read_epub(str(epub_path))
    sections: list[str] = [f"# {epub_path.stem}\n"]
    ordered_items = []
    for item_id, _linear in getattr(book, "spine", []):
        item = book.get_item_with_id(item_id)
        if item is not None and item.get_type() == ITEM_DOCUMENT:
            ordered_items.append(item)
    if not ordered_items:
        ordered_items = list(book.get_items_of_type(ITEM_DOCUMENT))
    for idx, item in enumerate(ordered_items, start=1):
        soup = BeautifulSoup(item.get_content(), "html.parser")
        text = soup.get_text(separator="\n", strip=True)
        if text:
            sections.append(f"\n## Section {idx}\n\n{text}\n")
    out_md.write_text("\n".join(sections), encoding="utf-8")
    return out_md


def ingest_into_deeptutor(kb_name: str, files: list[Path]) -> None:
    """Legacy opt-in mode (--legacy-deeptutor-kb): copy/convert files into DeepTutor KB."""
    if not files:
        print("No files to ingest.")
        return
    staging = Path(".obsidian-agent-manager-staging")
    docs_to_add: list[str] = []
    for f in files:
        if f.suffix.lower() == ".epub":
            md = convert_epub_to_markdown(f, staging)
            docs_to_add.append(str(md.resolve()))
        else:
            docs_to_add.append(str(f.resolve()))

    check = subprocess.run(["deeptutor", "kb", "info", kb_name], capture_output=True, text=True)
    subcmd = "add" if check.returncode == 0 else "create"
    cmd = ["deeptutor", "kb", subcmd, kb_name]
    for doc in docs_to_add:
        cmd.extend(["--doc", doc])
    print("Running:", " ".join(cmd))
    subprocess.run(cmd, check=True)


def search_rag_manager(rag_url: str, rag_token: str, query: str, client: httpx.Client | None = None) -> dict[str, Any]:
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if rag_token:
        headers["Authorization"] = f"Bearer {rag_token}"
    owns_client = client is None
    active_client = client or httpx.Client(timeout=20.0)
    try:
        resp = active_client.post(f"{rag_url.rstrip('/')}/v1/search", headers=headers, json={"query": query})
        resp.raise_for_status()
        return resp.json()
    finally:
        if owns_client:
            active_client.close()


def search_deeptutor_kb(kb_name: str, query: str) -> None:
    cmd = ["deeptutor", "kb", "search", kb_name, query, "--mode", "hybrid", "--format", "json"]
    subprocess.run(cmd, check=True)


def main() -> int:
    discovered_rag_url, discovered_rag_token = discover_rag_manager()
    parser = argparse.ArgumentParser(
        description="Sync Obsidian Agent Manager context/inbox into centralized RAG Manager via pointer events."
    )
    parser.add_argument("--kb", default="obsidian-study", help="DeepTutor KB name (used only with --legacy-deeptutor-kb)")
    parser.add_argument(
        "--manager-url",
        "--bridge-url",
        dest="manager_url",
        default=discover_default_manager_url(),
        help="Obsidian Agent Manager URL",
    )
    parser.add_argument("--token", default=discover_manager_token(), help="Obsidian Agent Manager Bearer token")
    parser.add_argument("--rag-url", default=discovered_rag_url, help="RAG Manager base URL")
    parser.add_argument("--rag-token", default=discovered_rag_token, help="RAG Manager Bearer token")
    parser.add_argument("--file", dest="files", action="append", default=[], help="Direct file path(s) to sync without querying Obsidian")
    parser.add_argument("--from-inbox", action="store_true", help="Sync pinned right-click inbox items")
    parser.add_argument("--include-links", action="store_true", help="Also ingest outgoing wikilinks of the active note")
    parser.add_argument("--event-type", choices=["created", "updated", "deleted"], default="updated", help="Event type sent to RAG Manager")
    parser.add_argument("--fts-only", action="store_true", help="Index FTS5 only (skip Ollama embeddings)")
    parser.add_argument("--dry-run", action="store_true", help="Preview pointer sync without mutating RAG Manager SQLite")
    parser.add_argument("--json", dest="json_output", action="store_true", help="Emit machine-readable JSON output")
    parser.add_argument("--search", default="", help="Run a hybrid search query instead of ingesting")
    parser.add_argument(
        "--legacy-deeptutor-kb",
        action="store_true",
        help="Use legacy DeepTutor KB file copy/EPUB conversion instead of RAG Manager pointer sync",
    )
    args = parser.parse_args()

    if args.search:
        if args.legacy_deeptutor_kb:
            search_deeptutor_kb(args.kb, args.search)
            return 0
        try:
            res = search_rag_manager(args.rag_url, args.rag_token, args.search)
            print(json.dumps(res, indent=2))
            return 0
        except (httpx.ConnectError, httpx.TimeoutException) as exc:
            msg = {"ok": False, "offline": True, "rag_url": args.rag_url, "error": str(exc)}
            print(json.dumps(msg, indent=2) if args.json_output else f"Warning: RAG Manager is offline at {args.rag_url}: {exc}", file=sys.stderr)
            return 0

    files: list[Path] = []
    if args.files:
        for raw in args.files:
            p = Path(raw)
            if p.exists() or args.event_type == "deleted":
                files.append(p)
            else:
                print(f"Warning: skipping missing file {p}", file=sys.stderr)
    else:
        if not args.token:
            print(
                "Error: set --token, OBSIDIAN_AGENT_MANAGER_TOKEN, or tokens.obsidianAgentManager in ecosystem-secrets.json",
                file=sys.stderr,
            )
            return 1
        try:
            files = fetch_bridge_paths(args.manager_url, args.token, args.from_inbox, args.include_links)
        except (httpx.ConnectError, httpx.TimeoutException) as exc:
            msg = f"Obsidian Agent Manager is offline at {args.manager_url} ({exc}). Pass --file <path> or start Obsidian."
            if args.json_output:
                print(json.dumps({"ok": False, "offline": True, "manager_url": args.manager_url, "error": msg}))
            else:
                print(f"Warning: {msg}", file=sys.stderr)
            return 1

    if args.legacy_deeptutor_kb:
        ingest_into_deeptutor(args.kb, files)
        return 0

    summary = push_pointer_events(
        args.rag_url,
        args.rag_token,
        files,
        event_type=args.event_type,
        fts_only=args.fts_only,
        dry_run=args.dry_run,
    )
    if args.json_output:
        print(json.dumps(summary, indent=2))
    elif summary["offline"]:
        print(
            f"Warning: RAG Manager is offline at {summary['rag_url']}; skipped {len(files)} pointer event(s) cleanly.",
            file=sys.stderr,
        )
    else:
        print(f"Synced {summary['pushed']}/{len(files)} pointer event(s) to RAG Manager ({summary['rag_url']}).")
    return 0 if summary["ok"] or summary["offline"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
