"""Count developer test function definitions without importing application modules."""

import ast
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
roots = (ROOT / "backend" / "voice", ROOT / "backend" / "voice" / "rag")
files = sorted({path for root in roots for path in root.glob("test*.py") if path.is_file()})
counts = {}
for path in files:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    counts[str(path.relative_to(ROOT))] = sum(
        isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test_")
        for node in ast.walk(tree)
    )
print(json.dumps({"files": len(files), "test_definitions": sum(counts.values()), "by_file": counts}, indent=2))
