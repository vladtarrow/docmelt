"""In-process timing for markitdown: import once, convert once to warm up,
then time N conversions. Prints JSON. Used by bench/bench.py."""

import json
import sys
import time
import warnings

warnings.simplefilter("ignore")
from markitdown import MarkItDown  # noqa: E402

path, runs = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 3
mid = MarkItDown(enable_plugins=False)
mid.convert(path)
times = []
for _ in range(runs):
    t0 = time.perf_counter()
    mid.convert(path)
    times.append((time.perf_counter() - t0) * 1000)
times.sort()
print(json.dumps({"median_ms": times[len(times) // 2], "min_ms": times[0], "runs": runs}))
