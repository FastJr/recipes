# Chungus Delights

A small static recipe site: family recipes, our own, and ones saved from videos.

- Each recipe is a JSON file in `recipes/`.
- `python3 tools/build.py` checks them all and bundles them into `book.json`, which the site loads.
- GitHub Pages serves the repo root from `main`.

To preview locally: `python3 -m http.server` in the repo root, then open http://localhost:8000.

The recipe format and the process for adding one are in [CLAUDE.md](CLAUDE.md).
