#!/usr/bin/env python3
"""Speed and memory: docmelt vs markitdown on the same files.

Run from the repo root in the throwaway venv (see bench/requirements.txt):

    python -X utf8 bench/make_corpus.py --skip-corpus --bench bench/.cache
    bun scripts/build.ts --host
    python -X utf8 bench/bench.py

Measures, per file:
  * CLI (cold): wall time of one `docmelt FILE -o OUT` / `python -m markitdown FILE -o OUT`
    process, median of several runs, and its peak memory (peak working set on
    Windows, max RSS elsewhere). Includes process start and imports.
  * In-process (warm): median time of one conversion after a warm-up, with the
    tool already loaded (bench/warm.ts and bench/warm_markitdown.py).
It also checks parity on the large files with the same measure as bench/parity.ts.
Results: bench/results/bench.json and bench/results/bench.md.
"""

from __future__ import annotations

import json
import os
import platform
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import psutil

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "bench" / ".cache"
RESULTS = ROOT / "bench" / "results"
EXE = ROOT / "dist" / ("docmelt-windows-x64.exe" if os.name == "nt" else f"docmelt-{'darwin' if sys.platform == 'darwin' else 'linux'}-{'arm64' if platform.machine().lower() in ('arm64', 'aarch64') else 'x64'}")
PY = sys.executable
BUN = shutil.which("bun") or "bun"

FILES = [
    ("docx", ROOT / "corpus/files/docx/report.docx"),
    ("pptx", ROOT / "corpus/files/pptx/deck.pptx"),
    ("xlsx", ROOT / "corpus/files/xlsx/sales.xlsx"),
    ("pdf", ROOT / "corpus/files/pdf/paper.pdf"),
    ("html", ROOT / "corpus/files/html/article.html"),
    ("docx (large)", CACHE / "big.docx"),
    ("pptx (large)", CACHE / "big.pptx"),
    ("xlsx (large)", CACHE / "big.xlsx"),
    ("pdf (large)", CACHE / "big.pdf"),
    ("html (large)", CACHE / "big.html"),
    ("csv (large)", CACHE / "big.csv"),
    ("epub (large)", CACHE / "big.epub"),
]


def run_measured(cmd: list[str]) -> tuple[float, int]:
    """Wall seconds and peak memory (bytes) of a process tree."""
    t0 = time.perf_counter()
    proc = psutil.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    peak = 0
    while proc.poll() is None:
        try:
            procs = [proc] + proc.children(recursive=True)
            for p in procs:
                mi = p.memory_info()
                peak = max(peak, getattr(mi, "peak_wset", 0) or mi.rss)
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass
        time.sleep(0.005)
    wall = time.perf_counter() - t0
    if os.name != "nt":
        import resource

        peak = max(peak, resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss * (1 if sys.platform == "darwin" else 1024))
    if proc.returncode != 0:
        raise RuntimeError(f"{cmd[0]} failed: {proc.stderr.read().decode(errors='replace')[:300]}")
    return wall, peak


def cli(cmd_for, runs: int) -> dict:
    walls, peaks = [], []
    for _ in range(runs):
        w, p = run_measured(cmd_for())
        walls.append(w)
        peaks.append(p)
    return {"median_s": statistics.median(walls), "peak_mb": max(peaks) / 1048576}


def warm(cmd: list[str]) -> dict:
    out = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", check=True).stdout.strip().splitlines()[-1]
    return json.loads(out)


def tokens(md: str) -> list[str]:
    import re
    import unicodedata

    return [t for t in re.sub(r"[^\w]+|_", " ", unicodedata.normalize("NFKC", md).lower()).split() if t]


def similarity(a: list[str], b: list[str]) -> float:
    if not a and not b:
        return 1.0
    prev = [0] * (len(b) + 1)
    for x in a:
        cur = [0] * (len(b) + 1)
        for j, y in enumerate(b, 1):
            cur[j] = prev[j - 1] + 1 if x == y else max(prev[j], cur[j - 1])
        prev = cur
    return 2 * prev[-1] / (len(a) + len(b))


def cpu_name() -> str:
    if os.name == "nt":
        try:
            import winreg

            k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
            return winreg.QueryValueEx(k, "ProcessorNameString")[0].strip()
        except OSError:
            pass
    return platform.processor() or platform.machine()


def main() -> None:
    if not EXE.exists():
        sys.exit(f"missing {EXE}; run `bun scripts/build.ts --host` first")
    tmp = Path(tempfile.mkdtemp())
    rows = []
    try:
        for label, path in FILES:
            if not path.exists():
                print(f"skip {label}: {path} missing (run make_corpus.py --bench bench/.cache)")
                continue
            large = "large" in label
            out_d, out_m = tmp / "d.md", tmp / "m.md"
            d_cli = cli(lambda: [str(EXE), str(path), "-o", str(out_d), "-q"], 3 if large else 5)
            m_cli = cli(lambda: [PY, "-X", "utf8", "-m", "markitdown", str(path), "-o", str(out_m)], 3 if not large else 2)
            d_warm = warm([BUN, str(ROOT / "bench/warm.ts"), str(path), "3" if large else "5"])
            m_warm = warm([PY, "-X", "utf8", str(ROOT / "bench/warm_markitdown.py"), str(path), "3" if not large else "2"])
            sim = None
            if large and path.suffix != ".csv":
                a = tokens(out_m.read_text(encoding="utf-8"))
                b = tokens(out_d.read_text(encoding="utf-8"))
                sim = similarity(a, b) if len(a) * len(b) < 4e8 else None
            row = {
                "label": label,
                "file": path.name,
                "size_kb": round(path.stat().st_size / 1024),
                "docmelt_cli_s": d_cli["median_s"],
                "markitdown_cli_s": m_cli["median_s"],
                "docmelt_peak_mb": d_cli["peak_mb"],
                "markitdown_peak_mb": m_cli["peak_mb"],
                "docmelt_warm_ms": d_warm["median_ms"],
                "markitdown_warm_ms": m_warm["median_ms"],
                "similarity": sim,
            }
            rows.append(row)
            print(
                f"{label:14} cli {row['docmelt_cli_s']:.2f}s vs {row['markitdown_cli_s']:.2f}s | "
                f"peak {row['docmelt_peak_mb']:.0f} vs {row['markitdown_peak_mb']:.0f} MB | "
                f"warm {row['docmelt_warm_ms']:.0f} vs {row['markitdown_warm_ms']:.0f} ms"
                + (f" | parity {sim:.3f}" if sim is not None else "")
            )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    bun_v = subprocess.run([BUN, "--version"], capture_output=True, text=True).stdout.strip()
    import importlib.metadata as md

    env = {
        "os": f"{platform.system()} {platform.release()} ({platform.version()})",
        "cpu": cpu_name(),
        "ram_gb": round(psutil.virtual_memory().total / 2**30),
        "python": platform.python_version(),
        "markitdown": md.version("markitdown"),
        "bun": bun_v,
        "docmelt_exe_mb": round(EXE.stat().st_size / 1048576, 1),
        "date": time.strftime("%Y-%m-%d"),
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / "bench.json").write_text(json.dumps({"environment": env, "rows": rows}, indent=2) + "\n", encoding="utf-8")

    def ratio(a: float, b: float) -> str:
        return f"{b / a:.1f}x" if a > 0 else "n/a"

    lines = [
        f"Machine: {env['cpu']}, {env['ram_gb']} GB RAM, {env['os']}. markitdown {env['markitdown']} on Python {env['python']}; "
        f"docmelt executable built with Bun {env['bun']} ({env['docmelt_exe_mb']} MB). Measured {env['date']}.",
        "",
        "| File | Size | CLI: docmelt | CLI: markitdown | Speed-up | Peak memory: docmelt | Peak memory: markitdown | In-process: docmelt | In-process: markitdown | Speed-up |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in rows:
        lines.append(
            f"| {r['label']} | {r['size_kb']:,} KB | {r['docmelt_cli_s']:.2f} s | {r['markitdown_cli_s']:.2f} s | {ratio(r['docmelt_cli_s'], r['markitdown_cli_s'])} | "
            f"{r['docmelt_peak_mb']:.0f} MB | {r['markitdown_peak_mb']:.0f} MB | {r['docmelt_warm_ms']:.0f} ms | {r['markitdown_warm_ms']:.0f} ms | "
            f"{ratio(r['docmelt_warm_ms'], r['markitdown_warm_ms'])} |"
        )
    sims = [(r["label"], r["similarity"]) for r in rows if r["similarity"] is not None]
    if sims:
        lines += ["", "Parity on the large files (same measure as bench/parity.ts): " + ", ".join(f"{l} {s * 100:.1f}%" for l, s in sims) + "."]
    (RESULTS / "bench.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
