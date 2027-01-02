"""JSON stdin/stdout entry for the fixed R11 CPU training adapter."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixed import canonical, train


if __name__ == "__main__":
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    sys.stdout.buffer.write(canonical(train(request)) + b"\n")
