#!/usr/bin/env python3
"""Download poses.json for activity sessions from Supabase (service role via .env.local)."""

from __future__ import annotations

import argparse
import json
import ssl
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Optional


def load_env(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--env",
        type=Path,
        default=Path(__file__).resolve().parents[2] / ".env.local",
        help="Path to .env.local with SUPABASE_SERVICE_ROLE_KEY",
    )
    p.add_argument("--query", default="shoulder", help="ilike filter on title/subtitle")
    p.add_argument("--activity-id", type=str, default=None, help="Download one activity by UUID")
    p.add_argument(
        "--out-dir",
        type=Path,
        default=Path(__file__).resolve().parents[2] / ".tmp/scan-truth/poses",
    )
    args = p.parse_args(argv)

    env = load_env(args.env)
    url = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Accept": "application/json",
    }
    ctx = ssl._create_unverified_context()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    if args.activity_id:
        params = urllib.parse.urlencode(
            {
                "select": "id,title,subtitle,poses_path,frame_interval_sec",
                "id": f"eq.{args.activity_id}",
                "limit": "1",
            }
        )
    else:
        q = args.query
        params = urllib.parse.urlencode(
            {
                "select": "id,title,subtitle,poses_path,frame_interval_sec,occurred_at",
                "or": f"(title.ilike.*{q}*,subtitle.ilike.*{q}*)",
                "order": "occurred_at.desc",
                "limit": "20",
            }
        )

    req = urllib.request.Request(f"{url}/rest/v1/activity_sessions?{params}", headers=headers)
    with urllib.request.urlopen(req, context=ctx) as r:
        rows = json.load(r)

    if not rows:
        print("No matching activities")
        return 1

    for row in rows:
        print(
            f"{row['id']}  {row.get('title')}  poses={row.get('poses_path')}  interval={row.get('frame_interval_sec')}"
        )
        path = row.get("poses_path")
        if not path:
            continue
        req = urllib.request.Request(
            f"{url}/storage/v1/object/activity-sessions/{path}",
            headers={**headers, "Accept": "*/*"},
        )
        with urllib.request.urlopen(req, context=ctx) as r:
            data = r.read()
        safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in (row.get("title") or row["id"]))
        dest = args.out_dir / f"{safe}-poses.json"
        dest.write_bytes(data)
        parsed = json.loads(data)
        n = len(parsed.get("poses") or [])
        print(f"  → {dest} ({n} frames)")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
