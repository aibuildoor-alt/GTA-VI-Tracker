# Leonida State — GTA VI interactive map (fan-made)

A MapLibre map of every known GTA VI location: store robberies, jewelry stores, cocaine flamingos,
collectible cards, legendary/unique weapons, standout vehicles, hidden packages, safes and ~40 more categories.

## Run it
- Double-click `index.html`, or
- `powershell -ExecutionPolicy Bypass -File serve.ps1` and open http://localhost:8080

Needs an internet connection: map tiles and location data load live.

## Data & credit
Day/Night tiles and most locations (10,000+) come from **[Open GTA 6 Map](https://github.com/fbritoferreira/gta6)**
(CC BY 4.0, community-sourced). Because they're loaded at runtime, new community finds appear automatically.
The project moved to https://gta6.fbritoferreira.com/ in December 2026 (the old github.io address no longer works from
other sites); `source` and `sourceFallback` in `data/config.js` hold the addresses.

Animals, everyday vehicles and keypad doors (`data/extra.js`) were collected by
[GTAVIMap](https://jeanropke.github.io/GTAVIMap/), whose author allows reuse of the data (not of the site's code).

Keep the attribution (footer + map corner) if you publish this. Game world © Rockstar Games.

**Realistic** map tiles (default style, looks like the in-game map): [GTA VI Map Tiles](https://map.gtadb.org)
(CC BY 4.0), served via jsDelivr with a GitHub fallback. gtadb asks people not to hotlink gtadb.org itself;
for a high-traffic public site, self-host them (`git sparse-checkout set maps/tiles/6` from
https://github.com/rolux/gtadb.org) and point `tileStyles.realistic.url` in `data/config.js` at your copy.

## Features
- Real game map in 3 styles: Realistic (in-game look), Day and Night
- Flat GTA-style map blips: the source's 67 CC BY pin icons, plus hand-drawn blips in the same style for
  types without one (cocaine flamingos, loot boxes, watches…). Legendary weapons get a gold ★ badge.
  Hover a blip to see its name. The type-to-icon mapping is in `js/app.js` (`TYPE_ALIAS`, `KIND_PIN`, `CUSTOM`).
- 13 featured categories (9 on by default) + every other category grouped and collapsible
- Click a pin: description, screenshot, area, in-game X/Y, **Mark collected**, copy link (`#<id>`)
- Progress per category and overall, saved in the browser; All / To find / Found; backup to a file
- Search across all locations (`/` to focus)
- Route planner: a short path (straight lines, not roads) through what is left to find in view
- Lists inside a category (▾): single card sets, vehicle classes, 243 animals
- Right-click (hold on a phone): mark found, start a route, add a marker, copy coordinates
- Icon size, hide spoilers, full-screen photos, a picker for pins on the same spot
- "My markers": add your own pins, export them as JSON

## Customising
Edit `data/config.js` → `featured` to rename, recolour or regroup the featured categories
(each has a `match(location)` function on the source's `kind`, `type` and `name` fields).
