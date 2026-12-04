# Leonida Map — GTA VI interactive map (fan-made)

A MapLibre map of every known GTA VI location: store robberies, jewelry stores, cocaine flamingos,
collectible cards, legendary/unique weapons, standout vehicles, hidden packages, safes and ~40 more categories.

## Run it
- Double-click `index.html`, or
- `powershell -ExecutionPolicy Bypass -File serve.ps1` and open http://localhost:8080

Needs an internet connection: map tiles and location data load live.

## Data & credit
Map tiles and all 7,000+ locations come from **[Open GTA 6 Map](https://github.com/fbritoferreira/gta6)**
(CC BY 4.0, community-sourced). Because they're loaded at runtime, new community finds appear automatically.
Keep the attribution (footer + map corner) if you publish this. Game world © Rockstar Games.

## Features
- Real game map, day/night styles
- 9 featured categories (on by default) + every other category grouped and collapsible
- Click a pin: description, screenshot, area, in-game X/Y, **Mark collected**, copy link (`#<id>`)
- Progress per category and overall, saved in the browser; "Hide collected"
- Search across all locations (`/` to focus)
- "My markers": add your own pins, export them as JSON

## Customising
Edit `data/config.js` → `featured` to rename, recolour or regroup the featured categories
(each has a `match(location)` function on the source's `kind`, `type` and `name` fields).
