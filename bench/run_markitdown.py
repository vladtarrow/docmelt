#!/usr/bin/env python3
"""Write markitdown's output for every corpus file to corpus/markitdown/.

Test-only: markitdown runs in a throwaway venv (see bench/requirements.txt)
and is never shipped with docmelt. The outputs are the reference that
`bun run parity` compares docmelt against.
"""

from __future__ import annotations

import importlib.metadata as md
import json
import os
import sys
import warnings
from pathlib import Path

from markitdown import MarkItDown

ROOT = Path(__file__).resolve().parent.parent
FILES = ROOT / "corpus" / "files"
OUT = ROOT / "corpus" / "markitdown"


def main() -> None:
    warnings.simplefilter("ignore")
    mid = MarkItDown(enable_plugins=False)
    OUT.mkdir(parents=True, exist_ok=True)
    # Convert by relative path from inside corpus/files so the ZIP converter's
    # "Content from the zip file `...`" header carries no machine-specific path.
    os.chdir(FILES)
    status: dict[str, str] = {}
    for path in sorted(p for p in FILES.rglob("*") if p.is_file()):
        rel = path.relative_to(FILES).as_posix()
        target = OUT / (rel + ".md")
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            result = mid.convert(rel)
            target.write_text(result.markdown, encoding="utf-8", newline="\n")
            status[rel] = "ok" if result.markdown.strip() else "empty"
        except Exception as exc:  # recorded, not fatal: some formats need extra tools
            target.unlink(missing_ok=True)
            status[rel] = f"error: {type(exc).__name__}: {str(exc).splitlines()[0][:200]}"
        print(f"{status[rel][:60]:<60} {rel}")
    versions = {p: md.version(p) for p in ["markitdown", "markdownify", "mammoth", "pdfminer.six", "pdfplumber", "python-pptx", "openpyxl", "pandas"]}
    meta = {"python": sys.version.split()[0], "versions": versions, "status": status}
    (OUT / "_meta.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
