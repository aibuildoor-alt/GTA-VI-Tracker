// Map configuration.
//
// Location data and map tiles come live from "Open GTA 6 Map"
// (https://github.com/fbritoferreira/gta6), licensed CC BY 4.0. The game world is © Rockstar Games.
// Because the data is loaded at runtime, new community finds show up automatically.
window.MAP_CONFIG = {
  source: 'https://fbritoferreira.github.io/gta6/',
  sourceName: 'Open GTA 6 Map',
  sourceRepo: 'https://github.com/fbritoferreira/gta6',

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
