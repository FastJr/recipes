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
STAGES = ("prep", "cook", "finish")
STEP_MAX = 320   # characters of core step text; detail goes into tips
NOTE_MAX = 48    # characters of an ingredient's inline note
TAG_MAX = 24     # characters of a tag
REF = re.compile(r"\[\[([a-z0-9-]+)(?:\|[^\]]+)?\]\]")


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
    makes = r.get("makes")
    if makes is not None and not (isinstance(makes, str) and makes.strip()):
        bad("makes must be a plural noun like \"cookies\" (the site then shows \"Makes 36 cookies\")")
    tags = r.get("tags", [])
    if not isinstance(tags, list) or not all(isinstance(t, str) for t in tags):
        bad("tags must be a list of strings")
    else:
        for t in tags:
            if t != t.strip().lower() or "  " in t or not t or len(t) > TAG_MAX:
                bad(f"tag '{t}' must be lowercase words, at most {TAG_MAX} characters")
            elif t in MEALS:
                bad(f"tag '{t}' is already a meal category; put it in 'meal' instead")
        if len(set(tags)) != len(tags):
            bad("tags has a duplicate")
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

    group_ids = set()
    for g in r.get("groups") or []:
        gid = g.get("id")
        if gid is not None:
            if not isinstance(gid, str) or not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", gid):
                bad(f"group '{g.get('name')}': id must be lowercase words joined by hyphens")
            elif gid in group_ids:
                bad(f"group id '{gid}' is used twice")
            elif not g.get("name"):
                bad(f"group '{gid}' has an id but no name to show")
            group_ids.add(gid)
        if "mix" in g and not isinstance(g["mix"], bool):
            bad(f"group '{g.get('name')}': 'mix' must be true or false")
        if g.get("mix") and not gid:
            bad(f"group '{g.get('name')}': a mix group needs an 'id' so steps can link to it")
        check_tips(g.get("tips"), f"group '{g.get('name')}'", bad)
        for i in g.get("items") or []:
            if not i.get("item"):
                bad(f"an ingredient in '{g.get('name')}' has no 'item'")
            if len(str(i.get("note", ""))) > NOTE_MAX:
                bad(f"'{i.get('item')}': note is over {NOTE_MAX} characters; keep it to prep words and move advice into the group's 'tips'")
            for unit_key in ("m", "us"):
                a = i.get(unit_key)
                if a is not None and not (isinstance(a, list) and len(a) == 2 and isinstance(a[0], (int, float)) and isinstance(a[1], str)):
                    bad(f"'{i.get('item')}': '{unit_key}' must be [number, \"unit\"]")
            if "us" in i and "m" not in i:
                bad(f"'{i.get('item')}': has 'us' but no 'm'")
            subs = i.get("subs")
            if subs is not None and not (isinstance(subs, list) and all(isinstance(x, str) and x.strip() for x in subs)):
                bad(f"'{i.get('item')}': 'subs' must be a list of short strings")
    phases = r.get("phases") or []
    stages = [p.get("stage") for p in phases]
    if any(s not in STAGES for s in stages):
        bad(f"every phase needs a 'stage' of {list(STAGES)}")
    elif stages != sorted(set(stages), key=STAGES.index):
        bad("phases must run prep, cook, finish in that order, each at most once")
    elif "cook" not in stages:
        bad("needs a 'cook' phase (give it a 'name' such as 'Assemble' for no-cook recipes)")
    steps = [s for p in phases for s in p.get("steps") or []]
    if not steps:
        bad("needs at least one step")
    for s in steps:
        if not s.get("title") or not s.get("text"):
            bad("every step needs a 'title' and 'text'")
        elif len(s["text"]) > STEP_MAX:
            bad(f"step '{s['title']}': text is over {STEP_MAX} characters; keep the core action and move the why and extras into 'tips'")
        check_tips(s.get("tips"), f"step '{s.get('title')}'", bad)
        if s.get("timer") is not None and not (isinstance(s["timer"], (int, float)) and s["timer"] > 0):
            bad(f"step '{s.get('title')}': timer must be a positive number of minutes")

    # [[group-id]] and [[group-id|words]] links in steps, tips and notes must point at a real group.
    texts = [s.get("text", "") for s in steps]
    texts += [t[1] for s in steps for t in (s.get("tips") or []) if isinstance(t, list) and len(t) == 2]
    texts += [t[1] for g in r.get("groups") or [] for t in (g.get("tips") or []) if isinstance(t, list) and len(t) == 2]
    texts += [n[1] for n in r.get("notes") or [] if isinstance(n, list) and len(n) == 2]
    for text in texts:
        for ref in REF.findall(str(text)):
            if ref not in group_ids:
                bad(f"link [[{ref}]] doesn't match any group id")
    for g in r.get("groups") or []:
        if g.get("mix") and not any(f"[[{g['id']}" in str(t) for t in texts):
            bad(f"mix group '{g.get('id')}' is never linked from a step; add a prep step that combines it")


def check_tips(tips, where, bad):
    if tips is None:
        return
    if not (isinstance(tips, list) and all(isinstance(t, list) and len(t) == 2 and all(isinstance(x, str) and x.strip() for x in t) for t in tips)):
        bad(f"{where}: 'tips' must be a list of [\"Short heading\", \"text\"] pairs")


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
    # The tag vocabulary, so new recipes reuse existing tags rather than near-duplicates.
    counts = {}
    for r in recipes:
        for t in r.get("tags", []):
            counts[t] = counts.get(t, 0) + 1
    meals = {m: sum(m in r["meal"] for r in recipes) for m in sorted(MEALS)}
    print("Meal categories:", ", ".join(f"{m} ({n})" for m, n in meals.items()))
    print("Tags:", ", ".join(f"{t} ({n})" for t, n in sorted(counts.items(), key=lambda x: (-x[1], x[0]))) or "none")
    return 0


if __name__ == "__main__":
    sys.exit(main())
