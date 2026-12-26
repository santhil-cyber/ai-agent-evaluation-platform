"""Make a repeatable, blind sample for a human reviewer."""

import json
import random
from pathlib import Path


def calibrate(data):
    if data["mode"] != "live":
        raise ValueError("Calibration needs a judged model run")
    path = Path("private") / f"review-{data['batch']}.json"
    rows = {
        f"{r['id']}|{r['model']}|{r['version']}": r for r in data["rows"] if r["judge"]
    }
    if not path.exists():
        if len(rows) < 10:
            raise ValueError("At least ten complete judgments required")
        sample = random.Random(42).sample(sorted(rows), 10)
        items = [
            {
                "key": k,
                "relevant": None,
                "supported": None,
                "turns": [
                    {
                        field: t[field]
                        for field in ("user", "result", "reply", "expected")
                    }
                    for t in rows[k]["trace"]
                ],
            }
            for k in sample
        ]
        path.write_text(json.dumps(items, indent=2, ensure_ascii=False))
        return f"Label relevant and supported in {path}, then run again."
    items = json.loads(path.read_text())
    if len(items) != 10 or len({item["key"] for item in items}) != 10:
        raise ValueError("Expected ten unique labels")
    disagreements = []
    for item in items:
        judge = rows[item["key"]]["judge"]
        for dimension in ("relevant", "supported"):
            if type(item[dimension]) is not bool:
                raise ValueError("Use true or false for each rating")
            if judge[dimension] != item[dimension]:
                disagreements.append((item["key"], dimension, judge["reason"]))
    return {
        "ratings": 20,
        "agreement": (20 - len(disagreements)) / 20,
        "disagreements": disagreements,
    }
