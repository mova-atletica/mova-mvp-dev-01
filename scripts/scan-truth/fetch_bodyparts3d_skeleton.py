#!/usr/bin/env python3
"""Download BodyParts3D bone meshes from the official LSDB archive.

License (updated 2025-02-27): CC BY 4.0
Credit: BodyParts3D, © The Database Center for Life Science licensed under
CC Attribution 4.0 International

Meshes stay in a gitignored local folder. Do not copy meshes out of third-party
HTML viewers; those can carry an older share-alike credit.
"""

from __future__ import annotations

import argparse
import csv
import sys
import zipfile
from pathlib import Path
from urllib.request import urlretrieve

ARCHIVE = "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST"
ZIP_NAME = "partof_BP3D_4.0_obj_99.zip"
ISA_ELEMENTS = "isa_element_parts.txt"
PARTOF_ELEMENTS = "partof_element_parts.txt"
# Sternum pieces are in the skeleton compound but not always tagged as bone organ.
STERNUM_IDS = ("FJ3178", "FJ3290", "FJ3153")
BONE_ORGAN = "FMA5018"


def vendor_dir() -> Path:
    return Path(__file__).resolve().parent / "vendor" / "bodyparts3d"


def download(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file() and dest.stat().st_size > 0:
        print(f"have {dest.name} ({dest.stat().st_size} bytes)")
        return
    print(f"download {url}")
    urlretrieve(url, dest)


def element_ids(path: Path, concept: str) -> list[str]:
    ids: list[str] = []
    with path.open(encoding="utf-8") as f:
        reader = csv.reader(f, delimiter="\t")
        next(reader, None)
        for row in reader:
            if len(row) >= 3 and row[0] == concept:
                ids.append(row[2].strip())
    return ids


def extract_bones(zip_path: Path, ids: list[str], out_dir: Path) -> tuple[int, list[str]]:
    out_dir.mkdir(parents=True, exist_ok=True)
    missing: list[str] = []
    wrote = 0
    with zipfile.ZipFile(zip_path) as zf:
        names = set(zf.namelist())
        for bone_id in ids:
            member = f"partof_BP3D_4.0_obj_99/{bone_id}.obj"
            dest = out_dir / f"{bone_id}.obj"
            if dest.is_file() and dest.stat().st_size > 0:
                wrote += 1
                continue
            if member not in names:
                missing.append(bone_id)
                continue
            dest.write_bytes(zf.read(member))
            wrote += 1
    return wrote, missing


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--vendor", type=Path, default=vendor_dir())
    args = p.parse_args(argv)
    vendor = args.vendor
    vendor.mkdir(parents=True, exist_ok=True)

    download(f"{ARCHIVE}/{ISA_ELEMENTS}", vendor / ISA_ELEMENTS)
    download(f"{ARCHIVE}/{PARTOF_ELEMENTS}", vendor / PARTOF_ELEMENTS)
    download(f"{ARCHIVE}/{ZIP_NAME}", vendor / ZIP_NAME)

    ids = element_ids(vendor / ISA_ELEMENTS, BONE_ORGAN)
    for extra in STERNUM_IDS:
        if extra not in ids:
            ids.append(extra)
    wrote, missing = extract_bones(vendor / ZIP_NAME, ids, vendor / "bones")
    attrib = vendor / "ATTRIBUTION.txt"
    attrib.write_text(
        "BodyParts3D, © The Database Center for Life Science licensed under "
        "CC Attribution 4.0 International\n"
        "Source: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html\n",
        encoding="utf-8",
    )
    print(f"bones ready: {wrote} meshes in {vendor / 'bones'}")
    if missing:
        print("missing from PART-OF zip (sesamoids, skipped):", ", ".join(missing))
    print(attrib.read_text(encoding="utf-8").strip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
