#!/usr/bin/env python3
"""Check every recipe in recipes/ and bundle them into book.json, which the site loads.

Run from the repo root after adding or editing a recipe:

    python3 tools/build.py

It stops with a list of problems if any recipe is malformed, and leaves book.json untouched.
"""
import datetime
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MEALS = {"breakfast", "lunch", "dinner", "side", "snack", "dessert", "baking", "drink", "sauce"}
KINDS = {"family", "personal", "video", "web", "book"}
RESERVED = {"settings", "sidebar", "customize", "upgrade", "downloads"}


def contrast_on_white(hex_colour):
    """WCAG contrast ratio of white text on the given colour."""
    def lin(c):
        c /= 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (int(hex_colour[i:i + 2], 16) for i in (1, 3, 5))
    return 1.05 / (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) + 0.05)


def check(path, r, problems):
    def bad(msg):
        problems.append(f"{path.name}: {msg}")

    if not isinstance(r, dict):
        return bad("must be a JSON object")
    for key in ("id", "title", "short", "added", "kind", "meal", "serves", "groups", "phases"):
        if key not in r:
            bad(f"missing '{key}'")
    rid = r.get("id", "")
    if rid != path.stem:
        bad(f"id '{rid}' must match the file name '{path.stem}'")
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", rid) or rid in RESERVED or rid.startswith("comment-"):
        bad("id must be lowercase words joined by hyphens")
    try:
        datetime.date.fromisoformat(str(r.get("added")))
    except ValueError:
        bad("'added' must be a date like 2026-12-05")
    if r.get("kind") not in KINDS:
        bad(f"kind must be one of {sorted(KINDS)}")
    meal = r.get("meal")
    if not isinstance(meal, list) or not meal or not set(meal) <= MEALS:
        bad(f"meal must be a non-empty list drawn from {sorted(MEALS)}")
    if not isinstance(r.get("serves"), (int, float)) or r.get("serves", 0) <= 0:
        bad("serves must be a positive number")
    t = r.get("time")
    if t is not None and not (isinstance(t, dict) and isinstance(t.get("total"), (int, float))):
        bad("time must look like {\"active\": 20, \"total\": 45} (minutes)")
    accent = r.get("accent")
    if accent is not None:
        if not isinstance(accent, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", accent):
            bad("accent must be a hex colour like #c2410c")
        elif contrast_on_white(accent) < 4.5:
            bad(f"accent {accent} is too light for white text on it; pick a deeper shade")
    if r.get("image") and not (ROOT / r["image"]).is_file():
        bad(f"image '{r['image']}' not found")

    for g in r.get("groups") or []:
        for i in g.get("items") or []:
            if not i.get("item"):
                bad(f"an ingredient in '{g.get('name')}' has no 'item'")
            for unit_key in ("m", "us"):
                a = i.get(unit_key)
                if a is not None and not (isinstance(a, list) and len(a) == 2 and isinstance(a[0], (int, float)) and isinstance(a[1], str)):
                    bad(f"'{i.get('item')}': '{unit_key}' must be [number, \"unit\"]")
            if "us" in i and "m" not in i:
                bad(f"'{i.get('item')}': has 'us' but no 'm'")
            subs = i.get("subs")
            if subs is not None and not (isinstance(subs, list) and all(isinstance(x, str) and x.strip() for x in subs)):
                bad(f"'{i.get('item')}': 'subs' must be a list of short strings")
    steps = [s for p in r.get("phases") or [] for s in p.get("steps") or []]
    if not steps:
        bad("needs at least one step")
    for s in steps:
        if not s.get("title") or not s.get("text"):
            bad("every step needs a 'title' and 'text'")


def main():
    problems, recipes = [], []
    for path in sorted((ROOT / "recipes").glob("*.json")):
        try:
            r = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as e:
            problems.append(f"{path.name}: not valid JSON ({e})")
            continue
        check(path, r, problems)
        recipes.append(r)
    try:
        site = json.loads((ROOT / "site.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        problems.append(f"site.json: {e}")
        site = {}

    if problems:
        print("Not built. Fix these first:")
        for p in problems:
            print("  -", p)
        return 1

    recipes.sort(key=lambda r: (r["added"], r["title"]), reverse=True)
    lines = ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in recipes)
    out = '{"site":' + json.dumps(site, ensure_ascii=False) + ',\n"recipes":[\n' + lines + "\n]}\n"
    (ROOT / "book.json").write_text(out, encoding="utf-8")
    print(f"Built book.json with {len(recipes)} recipe{'s' if len(recipes) != 1 else ''}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
