// Map configuration.
//
// Location data and map tiles come live from "Open GTA 6 Map"
// (https://github.com/fbritoferreira/gta6), licensed CC BY 4.0. The game world is © Rockstar Games.
// Because the data is loaded at runtime, new community finds show up automatically.
window.MAP_CONFIG = {
  source: 'https://fbritoferreira.github.io/gta6/',
  sourceName: 'Open GTA 6 Map',
  sourceRepo: 'https://github.com/fbritoferreira/gta6',

  // Map styles. Both tile sets use the same grid: 4x4 tiles of the 32768-unit game world at their zoom 0,
  // named "{z}/{z},{y},{x}". `maxzoom` is the tile set's own deepest zoom.
  tileStyles: {
    realistic: {
      label: '🗺 Realistic',
      url: 'https://cdn.jsdelivr.net/gh/rolux/gtadb.org@main/maps/tiles/6/day/{z}/{z},{y},{x}.jpg',
      // jsDelivr occasionally answers 403 for tiles it hasn't cached yet; fall back to GitHub.
      fallback: 'https://raw.githubusercontent.com/rolux/gtadb.org/main/maps/tiles/6/day/{z}/{z},{y},{x}.jpg',
      maxzoom: 6,
      background: '#5f7f9c',
      attribution: '<a href="https://map.gtadb.org" target="_blank" rel="noopener">GTA VI Map Tiles</a> (CC BY 4.0)'
    },
    day: {
      label: '☀ Day',
      url: 'https://fbritoferreira.github.io/gta6/tiles/day/{z}/{z},{y},{x}.webp',
      maxzoom: 5,
      background: '#7fb6c9',
      attribution: 'Tiles: <a href="https://github.com/fbritoferreira/gta6" target="_blank" rel="noopener">Open GTA 6 Map</a> (CC BY 4.0)'
    },
    night: {
      label: '☾ Night',
      url: 'https://fbritoferreira.github.io/gta6/tiles/night/{z}/{z},{y},{x}.webp',
      maxzoom: 5,
      background: '#0b1a2a',
      attribution: 'Tiles: <a href="https://github.com/fbritoferreira/gta6" target="_blank" rel="noopener">Open GTA 6 Map</a> (CC BY 4.0)'
    }
  },
  defaultTiles: 'realistic',

  // Featured categories: listed first and shown by default.
  // Each pin goes into the FIRST featured category whose `match` returns true;
  // everything else goes into its own kind from the source's categories.json.
  featured: [
    { id: 'store', name: 'Store Robberies (Stick-ups)', icon: '💰', colour: '#4ade80',
      match: l => l.kind === 'store' },
    { id: 'smash', name: "Jewelry Stores (Smash 'n' Grab)", icon: '💎', colour: '#38bdf8',
      match: l => l.kind === 'smash' },
    { id: 'flamingo', name: 'Cocaine Flamingos', icon: '🦩', colour: '#ff6fae',
      match: l => l.kind === 'flamingo' },
    { id: 'card', name: 'Collectible Cards', icon: '🃏', colour: '#ffd166',
      match: l => l.kind === 'card' },
    { id: 'legendary-weapon', name: 'Legendary & Unique Weapons', icon: '🏆', colour: '#ffb020',
      match: l => l.kind === 'weapon' && (l.type === 'Unique Weapon' || /legendary|unique/i.test(l.name || '')) },
    { id: 'vehicle', name: 'Standout Vehicles (Cars to Steal)', icon: '🚗', colour: '#ff3d8b',
      match: l => l.kind === 'vehicle' },
    { id: 'weapon', name: 'Weapon Pickups', icon: '🔫', colour: '#f97316',
      match: l => l.kind === 'weapon' },
    { id: 'package', name: 'Hidden Packages', icon: '📦', colour: '#c084fc',
      match: l => l.kind === 'package' },
    { id: 'safe', name: 'Safes', icon: '🔐', colour: '#a3a3a3',
      match: l => l.kind === 'safe' }
  ]
};
