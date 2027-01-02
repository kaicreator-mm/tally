"""JSON-only isolated entry point for R11-B01 intake.

Run as: python -I -B <this file> intake
Request on stdin: {action: "intake", manifest: {...}, baseDir: "...", outputDir: "... or null"}
"""
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
SPECIALIZATION = Path(__file__).resolve().parents[2]
for entry in (str(SPECIALIZATION), str(HERE)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from core import run_request  # noqa: E402
from xmodel_ext.contracts import loads  # noqa: E402

import json


def main():
    raw = sys.stdin.buffer.read()
    request = loads(raw.decode("utf-8"))
    if not isinstance(request, dict):
        raise ValueError("request must be an object")
    result = run_request(request)
    sys.stdout.write(json.dumps(result, ensure_ascii=False, sort_keys=True, allow_nan=False))


if __name__ == "__main__":
    main()
