"""Independent-process fixed score-dev reload and deterministic fixture decoding."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixed import canonical, model_cpu, process, read_json


def translations(model, rows):
    adapter = model["adapter"]
    alphabet = adapter["alphabet"]
    vocab = {char: index + 1 for index, char in enumerate(alphabet)}
    output = []
    for row in rows:
        chars = []
        for char in row["source"]:
            probabilities = model_cpu.logits(adapter["weights"], vocab.get(char, 0))
            best = max(range(len(probabilities)), key=probabilities.__getitem__)
            chars.append(alphabet[best - 1] if best else "")
        output.append({"id": row["id"], "text": "".join(chars)})
    return output


def reload(request):
    model_path = Path(request["modelPath"])
    if not model_path.is_absolute():
        raise ValueError("modelPath must be absolute")
    model = read_json(model_path)
    dev = request["dev"]
    score = process("score-dev", canonical({"model": model, "dev": dev}))
    adapter = model["adapter"]
    return {"scope": "INDEPENDENT_PROCESS_RELOAD", "score": score,
            "translations": translations(model, dev), "modelDigest": model_cpu.digest(adapter),
            "base": adapter["base"], "tokenizer": adapter["tokenizer"], "adapter": "low-rank-residual"}


if __name__ == "__main__":
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    sys.stdout.buffer.write(canonical(reload(request)) + b"\n")
