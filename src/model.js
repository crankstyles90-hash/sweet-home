/*
 * Sweet Home — model builder.
 * Turns the card's YAML / visual-editor config plus Home Assistant's own registries (areas, devices, entities)
 * into the internal model the card and the 3D scene read: rooms, walls, doors, furniture and the entity map `E`.
 * Nothing here is specific to one house: every entity is either configured or discovered.
 */

import { zbConfig } from './zigbee.js';
import { CAL_MODES, CAL_VIEWS, CAL_BADGE, CAL_DAYS, CAL_PALETTE } from './calendar.js';
import { carFind, carModel, guessModel, carKind } from './car.js';

const BAD = ['unavailable', 'unknown', 'none', 'None', ''];
// the modes of the 3D view, in their usual order (`view_modes` picks which show and the first is the one it opens on)
export const VIEW_MODES = ['lights', 'climate', 'presence', 'zigbee'];
// the chips at the top of the card (`header_chips` picks which show)
export const HEADER_CHIPS = ['weather', 'alarm', 'doors', 'locks', 'lights', 'temperature', 'power', 'people'];
// on phones, a room with no temperature shows its label only while one of these is on (`phone_badges`; `always`: every room).
// The default is everything but `locked` (the calm state) and `always`
export const PHONE_BADGES = ['lights', 'motion', 'climate', 'doors', 'unlocked', 'charging', 'plugs', 'locked', 'always'];
export const PHONE_BADGES_DEFAULT = ['lights', 'motion', 'climate', 'doors', 'unlocked', 'charging', 'plugs'];
// the tab bar's labels (`tab_labels`): auto = icon + label, icons only on phones; always; icons (everywhere);
// stacked = a small label under the icon on phones
export const TAB_LABELS = ['auto', 'always', 'icons', 'stacked'];
export const tabLabels = v => (TAB_LABELS.includes(v) ? v : 'auto');
// where a tab's counter sits on its icon (`tab_badge`): the top corner (default) or the bottom corner
export const tabBadge = v => (v === 'bottom' ? 'bottom' : 'top');
// the cards that can be put in another order on each tab, in their usual order (config `card_order`; card editor:
// Tabs & panels → each tab's Card order)
export const CARD_ORDER = { home: ['glance', 'agenda', 'modes'], calendar: ['calendar', 'todo'], security: ['security', 'cams'], energy: ['energy', 'ehist'], car: ['vehicle', 'car', 'cartrip'], water: ['water', 'irrigation'], media: ['media', 'music', 'mserver', 'tvlight'], system: ['alerts', 'devlog', 'zigbee', 'zblist', 'zbmap', 'lab', 'devices'] };
export const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'room';
export const arr = v => (v == null ? [] : Array.isArray(v) ? v : [v]);
const num = (v, d) => (v == null || v === '' || isNaN(Number(v)) ? d : Number(v));
export const toColor = (c, d) => {
  if (c == null || c === '') return d;
  if (typeof c === 'number') return c;
  const s = String(c).trim();
  if (/^#?[0-9a-f]{6}$/i.test(s)) return parseInt(s.replace('#', ''), 16);
  if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s, 16);
  return d;
};

/* ------------------------------------------------------------------ */
/* registry helpers                                                    */
/* ------------------------------------------------------------------ */
export function registry(hass) {
  const states = hass?.states || {}, ents = hass?.entities || {}, devs = hass?.devices || {}, areas = hass?.areas || {};
  const floors = hass?.floors || {};
  const areaOf = id => ents[id]?.area_id || devs[ents[id]?.device_id]?.area_id || null;
  const dc = id => states[id]?.attributes?.device_class;
  const name = id => states[id]?.attributes?.friendly_name || id;
  const visible = id => !!states[id] && !ents[id]?.hidden && !ents[id]?.entity_category;
  const platform = id => ents[id]?.platform;
  const byArea = {};
  for (const id of Object.keys(states)) {
    if (!visible(id)) continue;
    const a = areaOf(id); if (!a) continue;
    (byArea[a] ||= []).push(id);
  }
  const sameDevice = (id, pred) => {
    const dev = ents[id]?.device_id; if (!dev) return [];
    return Object.keys(ents).filter(e => ents[e].device_id === dev && e !== id && states[e] && pred(e));
  };
  // the power sensor of a switch / plug: a sensor on its device that reads power (device class, else a W / kW unit,
  // else "power" / "watt" in its id), or with no device, a power sensor named after it (switch.x → sensor.x_power)
  const isW = e => /^(m|k)?W$/.test(states[e]?.attributes?.unit_of_measurement || '');
  const powerOf = id => {
    if (!id) return null;
    const rank = e => !e.startsWith('sensor.') || /energy|kwh|_today|_total|voltage|current$/i.test(e) && dc(e) !== 'power' && !isW(e) ? 0 : dc(e) === 'power' ? 3 : isW(e) ? 2 : /power|watt/i.test(e) ? 1 : 0;
    const best = list => list.map(e => [rank(e), e]).filter(([r]) => r).sort((a, b) => b[0] - a[0])[0]?.[1] || null;
    const obj = String(id).split('.')[1] || '';
    return best(sameDevice(id, () => true)) || best(Object.keys(states).filter(e => e.startsWith(`sensor.${obj}_`) && (dc(e) === 'power' || isW(e))));
  };
  const ofPlatform = (p, re) => Object.keys(ents).filter(id => ents[id].platform === p && states[id] && (!re || re.test(id)));
  // a switch that is a smart plug: an outlet, one with a power sensor, or named like one (a phone charger, a socket…)
  const PLUG_RE = /plug|socket|outlet|charger|power ?strip|extension|مقبس|قابس|شاحن/i;
  const isPlug = id => String(id).startsWith('switch.') && (dc(id) === 'outlet' || PLUG_RE.test(id) || PLUG_RE.test(name(id)) || !!powerOf(id));
  const plugIcon = id => /charger|شاحن/i.test(`${id} ${name(id)}`) ? 'mdi:cellphone-charging' : 'mdi:power-socket-eu';
  return { states, ents, devs, areas, floors, areaOf, dc, name, visible, platform, byArea, sameDevice, ofPlatform, powerOf, isPlug, plugIcon };
}

// the level of each Home Assistant floor (its `level`, or its place in the list when it has none)
export function floorLevels(R) {
  const fl = Object.values(R.floors || {});
  const out = {};
  fl.slice().sort((a, b) => (a.level ?? 1e9) - (b.level ?? 1e9) || String(a.name).localeCompare(b.name)).forEach((f, i) => { out[f.floor_id] = f.level ?? i; });
  return out;
}
export const areaLevel = (R, a) => { const f = R.areas[a]?.floor_id; return f != null ? floorLevels(R)[f] ?? null : null; };

/* entities of one area, sorted into what a room needs */
export function discoverRoom(R, areaId) {
  const ids = R.byArea[areaId] || [];
  const d = id => id.split('.')[0];
  const lc = id => R.name(id).toLowerCase();
  const temps = ids.filter(id => d(id) === 'sensor' && R.dc(id) === 'temperature' && !/cpu|battery|device temp|processor|chip|board|water|outdoor/.test(lc(id)));
  const hums = ids.filter(id => d(id) === 'sensor' && R.dc(id) === 'humidity');
  const plugs = ids.filter(id => R.isPlug(id)).map(id => ({
    id, name: R.name(id), icon: R.plugIcon(id),
    power: R.powerOf(id),
  }));
  return {
    lights: ids.filter(id => d(id) === 'light'),
    temp: temps[0] || null,
    hum: hums[0] || null,
    motion: ids.filter(id => d(id) === 'binary_sensor' && ['motion', 'occupancy', 'presence'].includes(R.dc(id))),
    doors: ids.filter(id => d(id) === 'binary_sensor' && ['door', 'garage_door', 'opening'].includes(R.dc(id))),
    climate: ids.find(id => d(id) === 'climate') || null,
    locks: ids.filter(id => d(id) === 'lock'),
    fan: ids.find(id => d(id) === 'fan') || null,
    plugs,
    media: ids.find(id => d(id) === 'media_player') || null,
    // everything else worth a button in the room popup: blinds, plain switches, valves, vacuums…
    entities: ids.filter(id => OTHER_DOMAINS.includes(d(id)) && !R.isPlug(id)),
  };
}
const OTHER_DOMAINS = ['cover', 'switch', 'valve', 'vacuum', 'humidifier', 'siren', 'water_heater'];

// Which room setting an entity belongs to (the YAML key of the room). Anything else is shown under "Other" (`entities`).
// Single-value keys hold one entity; the others hold lists.
export const ROLE_KEYS = ['lights', 'climate', 'temperature', 'humidity', 'motion', 'doors', 'locks', 'fan', 'plugs', 'media', 'entities'];
export const SINGLE_ROLES = ['climate', 'temperature', 'humidity', 'fan', 'media'];
export function roleOf(R, id) {
  const d = String(id).split('.')[0], dc = R.dc(id);
  if (d === 'light') return 'lights';
  if (d === 'climate') return 'climate';
  if (d === 'sensor' && dc === 'temperature') return 'temperature';
  if (d === 'sensor' && dc === 'humidity') return 'humidity';
  if (d === 'binary_sensor' && ['motion', 'occupancy', 'presence'].includes(dc)) return 'motion';
  if (d === 'binary_sensor' && ['door', 'garage_door', 'opening'].includes(dc)) return 'doors';
  if (d === 'lock') return 'locks';
  if (d === 'fan') return 'fan';
  if (d === 'switch' && (R.isPlug ? R.isPlug(id) : dc === 'outlet')) return 'plugs';
  if (d === 'media_player') return 'media';
  return 'entities';
}
// the same room id the model gives a room config
export const roomIdOf = (rc, i, R) => String(rc.id || slug(rc.area || rc.name || R?.areas?.[rc.area]?.name || `Room ${i + 1}`));
// entities one furniture piece is linked to (`entity`, `entities`, or a charger's plug)
export const furnEntities = f => arr(f.entities ?? f.entity ?? (f.type === 'charger' ? f.plug : null)).map(e => (typeof e === 'string' ? e : e?.entity || e?.id)).filter(Boolean);

// furniture types: [name, icon] (the card's popup and the card editor's palette)
export const FURN_TYPES = { bed: ['Bed', 'mdi:bed'], sofa: ['Sofa', 'mdi:sofa'], table: ['Table', 'mdi:table-furniture'], chair: ['Chair', 'mdi:chair-rolling'],
  tv: ['TV', 'mdi:television'], lamp: ['Lamp', 'mdi:floor-lamp'], fan: ['Ceiling fan', 'mdi:ceiling-fan'], marker: ['Device', 'mdi:map-marker-radius'], plant: ['Plant', 'mdi:sprout'],
  rug: ['Rug', 'mdi:rug'], nightstand: ['Bedside table', 'mdi:table-furniture'], box: ['Cabinet', 'mdi:wardrobe'], block: ['Counter', 'mdi:countertop'], cylinder: ['Cylinder', 'mdi:cylinder'], ball: ['Ball', 'mdi:circle'],
  charger: ['Phone charger', 'mdi:cellphone-charging'], stairs: ['Stairs', 'mdi:stairs'], blinds: ['Blinds', 'mdi:blinds'], curtain: ['Curtains', 'mdi:curtains'], vacuum: ['Robot vacuum', 'mdi:robot-vacuum'],
  car: ['Car', 'mdi:car'], tree: ['Tree', 'mdi:tree'], hedge: ['Hedge', 'mdi:grass'], pool: ['Pool', 'mdi:pool'], sprinkler: ['Sprinkler', 'mdi:sprinkler-variant'], ac: ['AC', 'mdi:air-conditioner'],
  toilet: ['Toilet', 'mdi:toilet'], sink: ['Sink', 'mdi:faucet'], shower: ['Shower', 'mdi:shower-head'], bathtub: ['Bathtub', 'mdi:bathtub-outline'],
  washer: ['Washing machine', 'mdi:washing-machine'], towel: ['Towel warmer', 'mdi:radiator'],
  // garden pieces
  path: ['Path / paving', 'mdi:road-variant'], planter: ['Raised bed', 'mdi:flower-outline'], bench: ['Garden bench', 'mdi:bench'], picnic: ['Picnic table', 'mdi:table-picnic'],
  shed: ['Garden shed', 'mdi:home-outline'], bbq: ['BBQ', 'mdi:grill'] };
// surfaces for paths, raised beds and room floors: [value, label, plan colour]
export const SURFACES = [['patio', 'Patio tiles', '#8b8f94'], ['slabs', 'Paving slabs', '#c9bba4'], ['stone', 'Stone', '#a8a29e'], ['gravel', 'Gravel', '#b9ae9c'], ['bark', 'Bark', '#7a4f36'], ['soil', 'Soil', '#5b4332'], ['decking', 'Decking', '#a0714b'], ['grass', 'Grass', '#3f7d3a']];

// French and Arabic room names: each adds the English word it stands for, so the name-based rules below (icon, floor, outdoor,
// automatic furniture, stairs) and the card editor's match them too. Accents, case and the kind of apostrophe don't matter.
const ROOM_WORDS = [[/\bsejour|\bpiece de vie/, 'living'], [/\bcuisine/, 'kitchen'], [/\bsalle a manger/, 'dining'],
  [/\bsalles? de bains?|\bsalles? d'eau/, 'bathroom'], [/\btoilettes?\b/, 'toilet'], [/\bdouches?\b/, 'shower'],
  [/\bchambres?\b/, 'bedroom'], [/\bchambres? d'amis/, 'guest room'], [/\benfants?\b/, 'kid'], [/\bbebes?\b/, 'nursery'], [/\bsalle de jeux/, 'playroom'],
  [/\bbureau/, 'office'], [/\ballee\b/, 'driveway'], [/\babri voiture/, 'carport'], [/\bjardin|\bpelouse/, 'garden'], [/\bcour\b/, 'yard'],
  [/\bterrasse/, 'terrace'], [/\bbalcon/, 'balcony'], [/\bexterieur/, 'outdoor'], [/\bcouloir/, 'corridor'], [/\bentree/, 'entry'], [/\bpalier/, 'landing'],
  [/\bdegagement/, 'hall'], [/\bescalier/, 'stairs'], [/\bbuanderie|\blingerie|\bcellier/, 'laundry'], [/\bcave\b/, 'cellar'], [/\bsous-sol/, 'basement'],
  [/\bgrenier|\bdebarras|\brangement/, 'storage'],
  // Arabic room names (written after the clean-up in roomWords: no short vowels, ا for أ / إ / آ, ه for ة, ي for ى and ئ):
  // whole words, with or without ال / و / لل in front, so a short word does not match inside a longer one
  ...[[/معيشه|جلوس|مجلس|صالون|صاله(?! ?(ال)?طعام)|ليوان/, 'living'], [/مطبخ/, 'kitchen'], [/طعام|سفره/, 'dining'],
    [/حمام(?! ?(ال)?سباحه)|دوره ?(ال)?مياه|دورات ?(ال)?مياه/, 'bathroom'], [/مرحاض/, 'toilet'], [/نوم/, 'bedroom'], [/رييسيه|ماستر/, 'master'],
    [/ضيوف/, 'guest room'], [/اطفال|اولاد|صغار/, 'kid'], [/العاب/, 'playroom'], [/مكتب/, 'office'],
    [/كراج|جراج/, 'garage'], [/موقف|مواقف/, 'parking'], [/حديقه|جنينه|بستان/, 'garden'], [/فناء|حوش|باحه/, 'yard'],
    [/تراس|سطح/, 'terrace'], [/شرفه|بلكون/, 'balcony'], [/خارج/, 'outdoor'], [/ممر|رواق|دهليز/, 'corridor'], [/بهو/, 'hall'], [/مدخل/, 'entry'],
    [/درج|سلم/, 'stairs'], [/غسيل|مغسله/, 'laundry'], [/مخزن|مستودع|تخزين/, 'storage'], [/قبو|سرداب|بدروم/, 'basement'], [/غرفه/, 'room']]
    .map(([re, en]) => [new RegExp(`(?:^|[^\u0621-\u064a])(?:وال|ال|لل|و)?(?:${re.source})`), en])];
// a room name for the rules: lower case, no accents, one kind of apostrophe; Arabic without its short vowels and with
// one form of alef, ta marbuta and alef maqsura (أ / إ / آ → ا, ة → ه, ى → ي), so spelling variants match
export const roomWords = n => {
  const s = String(n ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘`]/g, "'")
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  return ROOM_WORDS.reduce((w, [re, en]) => (re.test(s) ? `${w} ${en}` : w), s);
};
const ROOM_ICONS = [[/stair/, 'mdi:stairs'], [/parking|carport|driveway/, 'mdi:car'], [/living|lounge|family|salon/, 'mdi:sofa'], [/kitchen/, 'mdi:countertop'], [/dining/, 'mdi:table-chair'],
  [/bath|toilet|wc|shower/, 'mdi:shower'], [/master|bedroom|bed room|guest room/, 'mdi:bed'], [/office|study|work/, 'mdi:desk'],
  [/garage/, 'mdi:garage'], [/garden|yard|patio|terrace|balcony|outside|outdoor/, 'mdi:flower'], [/hall|corridor|entry|entrance|landing/, 'mdi:door-open'],
  [/stair/, 'mdi:stairs'], [/laundry|utility/, 'mdi:washing-machine'], [/kid|child|nursery|play/, 'mdi:teddy-bear'], [/basement|cellar|storage/, 'mdi:archive'],
  [/room/, 'mdi:bed']]; // a plain "… room" last: a bathroom, laundry room or storage room has its own icon
export const roomIcon = n => (ROOM_ICONS.find(([re]) => re.test(roomWords(n))) || [0, 'mdi:home-outline'])[1];
const roomFloor = n => /bath|toilet|wc|shower|kitchen|laundry/.test(n) ? 'tile' : /bed|kid|nursery/.test(n) ? 'carpet' : /garage|parking|carport|driveway/.test(n) ? 'asphalt' : /garden|yard|patio|terrace|balcony|outside|outdoor/.test(n) ? 'stone' : /living|dining|lounge|office|study/.test(n) ? 'wood' : 'marble';
// a room's garage setting: 'building' or 'open' (true = 'building'), else null
export const garageOf = rc => (rc?.garage === 'open' ? 'open' : rc?.garage === 'building' || rc?.garage === true ? 'building' : null);
const isOutdoor = n => /garden|yard|patio|terrace|balcony|outside|outdoor|driveway|carport|parking/.test(roomWords(n));

/* ------------------------------------------------------------------ */
/* automatic house: one box per HA area, laid out on a grid             */
/* ------------------------------------------------------------------ */
function autoRooms(R, cfg) {
  const floorLevel = a => areaLevel(R, a) ?? 0;
  let ids = Object.keys(R.areas);
  if (cfg.areas) ids = arr(cfg.areas).filter(a => R.areas[a]);
  else if (ids.some(a => (R.byArea[a] || []).length)) ids = ids.filter(a => (R.byArea[a] || []).length); // areas with something in them (or every area, while none has devices yet)
  ids.sort((a, b) => floorLevel(a) - floorLevel(b) || String(R.areas[a].name).localeCompare(R.areas[b].name));
  if (!ids.length) return [];
  // one block per floor, all at the same place: the card shows one floor at a time
  const byFloor = new Map();
  for (const a of ids) { const f = floorLevel(a); (byFloor.get(f) || byFloor.set(f, []).get(f)).push(a); }
  const rooms = []; const ox = 0;
  for (const [level, list] of byFloor) {
    const cols = Math.max(1, Math.ceil(Math.sqrt(list.length * 1.3)));
    const S = 4.5; let maxc = 0;
    list.forEach((a, i) => {
      const c = i % cols, r = Math.floor(i / cols); maxc = Math.max(maxc, c);
      const n = R.areas[a].name;
      rooms.push({ id: slug(a), name: n, area: a, level, rects: [[ox + c * S, r * S, ox + (c + 1) * S, (r + 1) * S]], auto: true });
    });
  }
  return rooms;
}

// a flight of stairs filling a room's first rectangle, climbing along its longer side
export function stairsFor(room) {
  const [x1, z1, x2, z2] = room.rects[0], o = room.stairs && typeof room.stairs === 'object' ? room.stairs : {};
  const alongX = o.axis ? o.axis === 'x' : x2 - x1 >= z2 - z1, len = alongX ? x2 - x1 : z2 - z1;
  // `stairs: up | down | both` (or {mode, axis, steps}); by default both: one flight up, one down
  const chosen = { up: 'up', down: 'down', both: 'split', split: 'split' }[o.mode || room.stairs];
  // not chosen: set by the floors (see buildModel): up on the lowest floor, down on the top one, both in between
  return { type: 'stairs', room: room.id, x0: x1 + 0.08, z0: z1 + 0.08, x1: x2 - 0.08, z1: z2 - 0.08, axis: alongX ? 'x' : 'z', mode: chosen || 'split', byFloors: !chosen, steps: o.steps || Math.max(4, Math.min(16, Math.round(len / 0.28))) };
}

/* automatic furniture for automatic / furniture-less rooms, from the room's name */
export function autoFurniture(room) {
  const [x1, z1, x2, z2] = room.rects[0], w = x2 - x1, d = z2 - z1, cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
  const n = roomWords(room.name), f = [];
  const R = room.id;
  // a garage: a car in its bay, two side by side when there is room for both (5.4 m across)
  const cars = () => {
    const ns = d >= w, across = ns ? w : d, k = across >= 5.4 ? 2 : 1, cols = [0x2563eb, 0x94a3b8];
    for (let i = 0; i < k; i++) { const o = across * ((i + 0.5) / k - 0.5); f.push({ type: 'car', room: R, x: ns ? cx + o : cx, z: ns ? cz : cz + o, facing: ns ? 'n' : 'e', color: cols[i] }); }
  };
  if (room.garage) cars();
  else if (/living|lounge|family|salon/.test(n)) {
    f.push({ type: 'rug', room: R, x: cx, z: cz, w: w * 0.6, d: d * 0.5, color: 0x6b6253 });
    f.push({ type: 'sofa', room: R, x0: x1 + w * 0.15, z0: z1 + 0.15, x1: x2 - w * 0.15, z1: z1 + 1.1, back: 'n', color: 0x475569, cushion: 0x64748b, pillow: 0xe2e8f0 });
    f.push({ type: 'box', room: R, x: cx, z: cz, w: 1.1, d: 0.6, h: 0.4, color: 0x1f2937 });
    f.push({ type: 'tv', room: R, x: cx, z: z2 - 0.2, w: Math.min(1.6, w * 0.4), h: 0.9, y: 0.6, entity: room.media || undefined });
    f.push({ type: 'plant', room: R, x: x2 - 0.5, z: z2 - 0.5, size: 0.8 });
  } else if (/kitchen/.test(n)) {
    f.push({ type: 'block', room: R, x0: x1 + 0.1, z0: z1 + 0.1, x1: x2 - 0.1, z1: z1 + 0.7, h: 0.88, color: 0x6b4a2b });
    f.push({ type: 'block', room: R, x0: x1 + 0.1, z0: z1 + 0.1, x1: x2 - 0.1, z1: z1 + 0.7, h: 0.05, y: 0.88, color: 0x111111 });
    f.push({ type: 'table', room: R, x: cx, z: cz + 0.6, w: 1.2, d: 0.8, h: 0.76, top: 0x0b0b0b, leg: 0x1f1a17 });
    for (const [dx, dz, face] of [[-0.35, -0.65, 's'], [0.35, -0.65, 's'], [-0.35, 0.65, 'n'], [0.35, 0.65, 'n']]) f.push({ type: 'chair', room: R, x: cx + dx, z: cz + 0.6 + dz, face, color: 0x3a2a1d });
  } else if (/dining/.test(n)) {
    f.push({ type: 'table', room: R, x: cx, z: cz, w: 1.8, d: 1.0, h: 0.76, top: 0xd8ccb2, leg: 0xb7a684 });
    for (const [dx, dz, face] of [[-0.5, -0.75, 's'], [0.5, -0.75, 's'], [-0.5, 0.75, 'n'], [0.5, 0.75, 'n']]) f.push({ type: 'chair', room: R, x: cx + dx, z: cz + dz, face, color: 0xcfc4ae });
  } else if (/bath|toilet|wc|shower/.test(n)) {
    // a toilet and a sink on the top wall; a bathtub along the bottom wall when it fits, else a shower in the corner
    const sw = w >= 1.8 ? 0.8 : Math.max(0.45, w - 1.0);
    f.push({ type: 'toilet', room: R, x: x1 + 0.36, z: z1 + 0.38, w: 0.4, d: 0.65, facing: 's' });
    f.push({ type: 'sink', room: R, x: x2 - sw / 2 - 0.06, z: z1 + 0.31, w: sw, d: 0.5, h: 0.85, facing: 's' });
    if (w >= 1.9 && d >= 2.2) f.push({ type: 'bathtub', room: R, x: cx, z: z2 - 0.43, w: Math.min(1.7, w - 0.2), d: 0.75, facing: 'n' });
    else if (d >= 1.9) { const s = Math.min(0.9, w * 0.5, d - 1.0); f.push({ type: 'shower', room: R, x: x1 + s / 2 + 0.06, z: z2 - s / 2 - 0.06, w: s, d: s, facing: 'n' }); }
  } else if (/laundry|utility/.test(n)) {
    f.push({ type: 'washer', room: R, x: x1 + 0.37, z: z1 + 0.37, w: 0.6, d: 0.6, h: 0.85, facing: 's' });
    if (w >= 1.5) f.push({ type: 'washer', room: R, x: x1 + 1.0, z: z1 + 0.37, w: 0.6, d: 0.6, h: 0.85, facing: 's', name: 'Dryer' });
  } else if (/bed|room|kid|nursery|guest/.test(n) && !/bath|living|dining/.test(n)) {
    const big = /master|parent|main/.test(n);
    f.push({ type: 'rug', room: R, x: cx, z: cz + 0.3, w: w * 0.6, d: d * 0.5, color: 0xa5a9b2 });
    f.push({ type: 'bed', room: R, x: cx, z: z2 - 1.15, width: big ? 1.8 : 1.1, length: 2.0, head: 's', frame: 0x7c5a3c, duvet: big ? 0xf3c5d2 : 0x93c5fd, headboard: 0xe8dcc8 });
    // a bedside table each side of the bed's head, where there is room
    const bw = big ? 1.8 : 1.1;
    for (const s of big ? [-1, 1] : [1]) { const nx = cx + s * (bw / 2 + 0.3); if (nx - 0.25 > x1 + 0.05 && nx + 0.25 < x2 - 0.05) f.push({ type: 'nightstand', room: R, x: nx, z: z2 - 0.26, w: 0.5, d: 0.4, h: 0.55, facing: 'n', color: 0x7c5a3c }); }
    f.push({ type: 'block', room: R, x0: x1 + 0.1, z0: z1 + 0.1, x1: x1 + Math.min(2.4, w * 0.6), z1: z1 + 0.65, h: 1.3, color: 0x8b6b45 });
  } else if (/office|study|work/.test(n)) {
    f.push({ type: 'box', room: R, x: cx, z: z1 + 0.4, w: 1.4, d: 0.65, h: 0.75, color: 0x111111 });
    f.push({ type: 'chair', room: R, x: cx, z: z1 + 1.05, face: 'n', color: 0x334155 });
  } else if (/garden|yard/.test(n)) {
    f.push({ type: 'tree', room: R, x: x1 + Math.min(1.2, w * 0.25), z: z1 + Math.min(1.2, d * 0.25), size: 1 });
    f.push({ type: 'hedge', room: R, x0: x1 + 0.15, z0: z2 - 0.55, x1: x2 - 0.15, z1: z2 - 0.15, h: 0.8 });
    f.push({ type: 'table', room: R, x: cx, z: cz, w: 0.8, d: 0.8, h: 0.72, top: 0xf1f5f9, leg: 0x94a3b8 });
  } else if (/patio|terrace|balcony/.test(n)) {
    f.push({ type: 'plant', room: R, x: x1 + 0.6, z: z1 + 0.6, size: 1 }, { type: 'plant', room: R, x: x2 - 0.6, z: z1 + 0.6, size: 0.9 });
    f.push({ type: 'table', room: R, x: cx, z: cz, w: 0.8, d: 0.8, h: 0.72, top: 0xf1f5f9, leg: 0x94a3b8 });
  } else if (/stair/.test(n) && room.stairs !== false) {
    f.push(stairsFor(room));
  } else if (/garage|parking|carport|driveway/.test(n)) {
    f.push({ type: 'car', room: R, x: cx, z: cz, facing: d >= w ? 'n' : 'e', color: 0x2563eb });
  }
  return f;
}

// The automatic set for one room config, written the way YAML writes furniture (from / to corners, #hex colours),
// so the card editor can turn it into pieces the user can move and change.
export function autoFurnitureConfig(rc, name) {
  const poly = roomOutline(rc), rects = poly ? polyRects(poly) : arr(rc.rects || (rc.rect ? [rc.rect] : [])); if (!rects.length) return [];
  const r2 = x => Math.round(x * 100) / 100;
  const hex = c => '#' + Number(c).toString(16).padStart(6, '0');
  return autoFurniture({ id: 'x', name: name || rc.name || rc.area || '', garage: garageOf(rc), rects, media: typeof rc.media === 'string' ? rc.media : null }).map(f => {
    const o = {};
    for (const [k, v] of Object.entries(f)) {
      if (k === 'room' || v === undefined) continue;
      if (['x0', 'z0', 'x1', 'z1'].includes(k)) continue;
      o[k] = typeof v === 'number' && ['color', 'cushion', 'pillow', 'top', 'leg', 'frame', 'duvet', 'headboard', 'seat'].includes(k) ? hex(v) : typeof v === 'number' ? r2(v) : v;
    }
    if (f.x0 != null) { o.from = [r2(f.x0), r2(f.z0)]; o.to = [r2(f.x1), r2(f.z1)]; }
    return o;
  });
}

/* ------------------------------------------------------------------ */
/* room shapes                                                          */
/* ------------------------------------------------------------------ */
// A room is rectangles (`rects`, several make an L, T or U) or an outline (`points`: [[x, z], …], its corners in order),
// which can have slanted edges. A third number on a point bends the edge that starts there into an arc: how many metres
// the middle of the edge bows out of the room (negative: into it).
const rnd4 = v => Math.round(v * 1e4) / 1e4;
// Where each light of a room goes (`light_place: {light.x: place}`), for ceiling lights, hanging lights, spot groups and
// LED strips. A hanging light with no place hangs over the room's table (`anchors`), else where a free place is.
// A place is a zone or exact points. A zone is the middle / whole room ('c'), a half ('n', 's', 'e', 'w': north is the
// plan's top) or a quarter ('nw', 'ne', 'sw', 'se'); for an LED strip it names the walls it runs along ('c': all of them).
// Exact points are plan coordinates in metres: [x, z] for a ceiling light, [[x, z], …] for each spot of a spot group.
// Lights of one kind never share a place: a ceiling light not within 0.6 m of another, spots not in an area (or within
// 0.35 m of a spot) another light has, a strip not on a wall another strip has. A light with no place (or one that
// clashes) gets the first free one, in an order that fits the room's shape. A kind is placed when the room has two or
// more of it, or (ceiling lights, spots) when one of them has a place; otherwise it keeps the room-wide drawing.
export const LIGHT_ZONES = ['c', 'n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'];
export const LIGHT_KINDS = ['center', 'pendant', 'spots', 'strip'];
// kinds that hang at one point (a ceiling light, a hanging light): they keep clear of each other
export const POINT_KINDS = ['center', 'pendant'];
// garden lights (`light_fx`): placed like ceiling lights (`light_place`), drawn as a short post, a wall lantern or a light set in the ground
export const GARDEN_FX = ['pedestal', 'wall', 'uplight'];
export const LAMP_GAP = 0.6, SPOT_GAP = 0.35;
export function zoneBox(z) { // [u0, v0, u1, v1]: the zone as fractions of the room's width (x) and depth (z)
  const u = z.includes('w') ? [0, 0.5] : z.includes('e') ? [0.5, 1] : [0, 1], v = z.includes('n') ? [0, 0.5] : z.includes('s') ? [0.5, 1] : [0, 1];
  return z === 'c' ? [0, 0, 1, 1] : [u[0], v[0], u[1], v[1]];
}
export const zoneWalls = z => (z === 'c' ? 'nesw' : z);
export function zonesClash(kind, a, b) {
  if (POINT_KINDS.includes(kind)) return a === b;
  if (kind === 'strip') return [...zoneWalls(a)].some(k => zoneWalls(b).includes(k));
  const p = zoneBox(a), q = zoneBox(b);
  return Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > 1e-6 && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > 1e-6;
}
export const roomBox = (rects, poly) => (poly || arr(rects).flatMap(([a, b, c, d]) => [[a, b], [c, d]])).reduce((B, [x, z]) => [Math.min(B[0], x), Math.min(B[1], z), Math.max(B[2], x), Math.max(B[3], z)], [Infinity, Infinity, -Infinity, -Infinity]);
export function zoneRect(bb, zone) { const [u0, v0, u1, v1] = zoneBox(zone), W = bb[2] - bb[0], D = bb[3] - bb[1]; return [bb[0] + u0 * W, bb[1] + v0 * D, bb[0] + u1 * W, bb[1] + v1 * D]; }
const inRoom = (rects, poly, x, z) => (poly ? inPoly(x, z, poly) : arr(rects).some(([a, b, c, d]) => x > a && x < c && z > b && z < d));
// the middle of a zone, moved into the room when it falls outside it (an L-shaped room): the nearest point of its rectangles
export function zonePoint(rects, poly, zone) {
  const [a, b, c, d] = zoneRect(roomBox(rects, poly), zone), x = (a + c) / 2, z = (b + d) / 2;
  if (inRoom(rects, poly, x, z)) return [x, z];
  let best = [x, z], bd = Infinity;
  for (const [p, q, s, t] of arr(rects)) {
    const i = Math.min(0.4, (s - p) / 2, (t - q) / 2), nx = Math.min(s - i, Math.max(p + i, x)), nz = Math.min(t - i, Math.max(q + i, z)), dd = (nx - x) ** 2 + (nz - z) ** 2;
    if (dd < bd) { bd = dd; best = [nx, nz]; }
  }
  return best;
}
// ceiling spots over rectangles: a ring about a metre in from the edges of a wide one, a line down the middle of a narrow one
export function spotLayout(rects) {
  const pts = [];
  for (const [x1, z1, x2, z2] of rects) {
    const w = x2 - x1, d = z2 - z1;
    if (Math.min(w, d) < 3) {
      const alongX = w >= d, len = alongX ? w : d, n = Math.max(2, Math.round((len - 1.2) / 1.6) + 1);
      for (let k = 0; k < n; k++) { const t = 0.6 + (len - 1.2) * k / (n - 1); pts.push(alongX ? [x1 + t, (z1 + z2) / 2] : [(x1 + x2) / 2, z1 + t]); }
    } else {
      const inset = 0.9, nx = Math.max(2, Math.round((w - 2 * inset) / 2.2) + 1), nz = Math.max(2, Math.round((d - 2 * inset) / 2.2) + 1);
      for (let k = 0; k < nx; k++) { const x = x1 + inset + (w - 2 * inset) * k / (nx - 1); pts.push([x, z1 + inset], [x, z2 - inset]); }
      for (let k = 1; k < nz - 1; k++) { const z = z1 + inset + (d - 2 * inset) * k / (nz - 1); pts.push([x1 + inset, z], [x2 - inset, z]); }
    }
  }
  return pts.map(([x, z]) => [rnd4(x), rnd4(z)]);
}
// the spots of a group in one zone of the room
export function zoneSpots(rects, poly, zone) {
  const [a, b, c, d] = zoneRect(roomBox(rects, poly), zone);
  const rs = poly ? [[a, b, c, d]] : arr(rects).map(([p, q, u, v]) => [Math.max(p, a), Math.max(q, b), Math.min(u, c), Math.min(v, d)]).filter(([p, q, u, v]) => u - p > 0.6 && v - q > 0.6);
  return spotLayout(rs).filter(([x, z]) => !poly || inPoly(x, z, poly));
}
// exact points of a place: [x, z] or [[x, z], …] (anything else: null)
export function placePts(v) {
  if (!Array.isArray(v)) return null;
  const ok = p => Array.isArray(p) && p.length >= 2 && isFinite(p[0]) && isFinite(p[1]) && p[0] !== null && p[1] !== null;
  const pts = (ok(v) && typeof v[0] !== 'object' ? [v] : v.filter(ok)).map(p => [Number(p[0]), Number(p[1])]);
  return pts.length ? pts : null;
}
// do two places of one kind clash? Each is {zone} or {pts} (exact points, in metres); bb is the room's box
export function placesClash(kind, a, b, bb) {
  if (kind === 'strip') return !a.pts && !b.pts && zonesClash(kind, a.zone, b.zone);
  const ptOf = q => q.pts ? q.pts[0] : (([x0, z0, x1, z1]) => [(x0 + x1) / 2, (z0 + z1) / 2])(zoneRect(bb, q.zone));
  if (POINT_KINDS.includes(kind)) { const p = ptOf(a), q = ptOf(b); return Math.hypot(p[0] - q[0], p[1] - q[1]) < LAMP_GAP; }
  if (!a.pts && !b.pts) return zonesClash(kind, a.zone, b.zone);
  if (a.pts && b.pts) return a.pts.some(p => b.pts.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < SPOT_GAP));
  const [P, Z] = a.pts ? [a, b] : [b, a], [x0, z0, x1, z1] = zoneRect(bb, Z.zone);
  return P.pts.some(([x, z]) => x > x0 + 1e-6 && x < x1 - 1e-6 && z > z0 + 1e-6 && z < z1 - 1e-6);
}
// each light's place: {kind: [{id, zone, auto, pts}]}; zone 'pt' when it has exact points. `pts`: where its lamp
// (ceiling light) or its spots (spot group) are, in plan coordinates.
export function lightPlaces(lights, fx, place, rects, poly, anchors) {
  fx = fx || {}; place = place && typeof place === 'object' ? place : {};
  const bb0 = roomBox(rects, poly), bb = isFinite(bb0[0]) ? bb0 : [0, 0, 1, 1], wide = !(bb[3] - bb[1] > bb[2] - bb[0]);
  const out = {}, kindOf = l => (GARDEN_FX.includes(fx[l]) ? 'center' : fx[l] || 'center');
  // ceiling lights and hanging lights keep clear of each other: one list of taken places for both
  const lamps = [];
  for (const kind of LIGHT_KINDS) {
    const ids = arr(lights).filter(l => kindOf(l) === kind), point = POINT_KINDS.includes(kind);
    const given = id => { const v = place[id]; if (LIGHT_ZONES.includes(v)) return { zone: v }; const pts = kind !== 'strip' && placePts(v); return pts ? { zone: 'pt', pts: point ? pts.slice(0, 1) : pts } : null; };
    // a kind is placed with two or more lights, or one with a place; hanging lights always (they need a point)
    // (a garden light always: it is drawn at its place, never as the room's own lamp)
    if (!ids.length || (ids.length < 2 && kind !== 'pendant' && !GARDEN_FX.includes(fx[ids[0]]) && (kind === 'strip' || !given(ids[0])))) continue;
    const halves = wide ? ['w', 'e', 'n', 's'] : ['n', 's', 'w', 'e'], quarters = ['nw', 'ne', 'sw', 'se'];
    const order = kind === 'strip' ? (ids.length === 2 ? (wide ? ['nw', 'se', 'ne', 'sw'] : ['ne', 'sw', 'nw', 'se']) : []).concat(wide ? ['n', 's', 'w', 'e'] : ['w', 'e', 'n', 's'])
      : ids.length === 1 ? ['c', ...halves, ...quarters] : point ? (ids.length === 2 ? [...halves, 'c'] : [...quarters, ...halves, 'c'])
      : ids.length === 2 ? [...halves, ...quarters, 'c'] : [...quarters, ...halves, 'c'];
    const got = {}, taken = point ? lamps : [], clash = (q, o) => placesClash(kind, q, o, bb);
    // a single ceiling light the room draws on its own (no place) hangs in the middle: hanging lights keep clear of it
    if (kind === 'pendant' && !out.center && arr(lights).some(l => kindOf(l) === 'center')) lamps.push({ zone: 'c' });
    for (const id of ids) { const q = given(id); if (q && !taken.some(t => clash(t, q))) { got[id] = q; taken.push(q); } }
    // a ceiling light goes as far as it can from the others (in metres), so the lamps spread over the room
    const mid = z => (([x0, z0, x1, z1]) => [(x0 + x1) / 2, (z0 + z1) / 2])(zoneRect(bb, z));
    const gap = z => Math.min(...taken.map(t => { const p = t.pts ? t.pts[0] : mid(t.zone), q = mid(z); return Math.hypot(p[0] - q[0], p[1] - q[1]); }));
    const over = kind === 'pendant' ? arr(anchors).map(p => ({ zone: 'pt', pts: [p], auto: true })) : []; // over a table first
    for (const id of ids) {
      if (got[id]) continue;
      const a = over.find(o => !taken.some(t => clash(t, o)));
      if (a) { got[id] = a; taken.push(a); continue; }
      const free = order.filter(o => !taken.some(t => clash(t, { zone: o })));
      const z = point && taken.length ? free.reduce((b, o) => (b == null || gap(o) > gap(b) + 1e-6 ? o : b), null) : free[0];
      got[id] = { zone: z || 'c', auto: true }; if (z) taken.push(got[id]); // no free place left: it shares the whole room
    }
    out[kind] = ids.map(id => {
      const q = got[id], pts = q.pts || (point ? [zonePoint(rects, poly, q.zone)] : kind === 'spots' ? zoneSpots(rects, poly, q.zone) : undefined);
      return { id, zone: q.zone, auto: !!q.auto, ...(pts ? { pts } : {}) };
    });
  }
  return out;
}
// the middle of each table (dining, coffee…): where a hanging light goes on its own
export const tableSpots = pieces => arr(pieces).filter(f => f && f.type === 'table').map(f => f.from && f.to ? [(num(f.from[0], 0) + num(f.to[0], 0)) / 2, (num(f.from[1], 0) + num(f.to[1], 0)) / 2] : [num(f.x, 0), num(f.z, 0)]);
export function polyArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length]; a += x1 * z2 - x2 * z1; } return a / 2; }
// the points between a and b on an arc whose middle is `bow` metres off the straight line, towards the unit normal n
export function bendEdge(a, b, bow, n) {
  const c = Math.hypot(b[0] - a[0], b[1] - a[1]), s = Math.abs(bow); if (!s || c < 1e-6) return [];
  const R = (c * c / 4 + s * s) / (2 * s), Phi = 4 * Math.atan(2 * s / c), sg = Math.sign(bow);
  const u = [n[0] * sg, n[1] * sg], d = [(b[0] - a[0]) / c, (b[1] - a[1]) / c];
  const ctr = [(a[0] + b[0]) / 2 - u[0] * (R - s), (a[1] + b[1]) / 2 - u[1] * (R - s)];
  const k = Math.max(4, Math.min(48, Math.ceil(R * Phi / 0.3))), out = [];
  for (let i = 1; i < k; i++) { const f = -Phi / 2 + Phi * i / k; out.push([ctr[0] + R * (Math.cos(f) * u[0] + Math.sin(f) * d[0]), ctr[1] + R * (Math.cos(f) * u[1] + Math.sin(f) * d[1])]); }
  return out;
}
// the outline of a room given by `points`, with its bent edges cut into short straight pieces (null for rectangles)
export function roomOutline(rc) {
  const P = arr(rc?.points).filter(p => Array.isArray(p) && p.length >= 2 && !isNaN(Number(p[0])) && !isNaN(Number(p[1]))).map(p => p.map(Number));
  if (P.length < 3 && !(P.length === 2 && P.some(p => p[2]))) return null; // two corners make a round room when bent
  const sg = polyArea(P) >= 0 ? 1 : -1, out = [];
  P.forEach((a, i) => {
    const b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-6) return;
    out.push([a[0], a[1]]);
    if (a[2]) out.push(...bendEdge(a, b, a[2], [sg * (b[1] - a[1]) / L, -sg * (b[0] - a[0]) / L]));
  });
  return out.length >= 3 ? out.map(p => p.map(rnd4)) : null;
}
export function inPoly(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
// rectangles that roughly fill an outline, biggest first (exact for L, T and U shapes): furniture, lights and
// stairs that work on rectangles use them
export function polyRects(poly) {
  const zs = [...new Set(poly.map(p => rnd4(p[1])))].sort((a, b) => a - b), out = [];
  for (let i = 0; i < zs.length - 1; i++) {
    const z1 = zs[i], z2 = zs[i + 1]; if (z2 - z1 < 0.02) continue;
    const zm = (z1 + z2) / 2, xs = [];
    for (let k = 0; k < poly.length; k++) { const [xa, za] = poly[k], [xb, zb] = poly[(k + 1) % poly.length]; if ((za <= zm) !== (zb <= zm)) xs.push(xa + (zm - za) / (zb - za) * (xb - xa)); }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = rnd4(xs[k]), b = rnd4(xs[k + 1]); if (b - a < 0.02) continue;
      const up = out.find(q => Math.abs(q[0] - a) < 1e-3 && Math.abs(q[2] - b) < 1e-3 && Math.abs(q[3] - z1) < 1e-3);
      if (up) up[3] = z2; else out.push([a, z1, b, z2]);
    }
  }
  return out.sort((p, q) => (q[2] - q[0]) * (q[3] - q[1]) - (p[2] - p[0]) * (p[3] - p[1]));
}
// the edges of a room: its outline, or the sides of its rectangles
export const roomEdges = r => r.poly ? r.poly.map((p, i) => [p[0], p[1], r.poly[(i + 1) % r.poly.length][0], r.poly[(i + 1) % r.poly.length][1]])
  : r.rects.flatMap(([x1, z1, x2, z2]) => [[x1, z1, x2, z1], [x1, z2, x2, z2], [x1, z1, x1, z2], [x2, z1, x2, z2]]);

// A straight line in any direction: unit direction (dx, dz) with dz ≥ 0, offset c along the normal (-dz, dx), and the
// stretch [a, b] a segment covers along it. Axis lines come out exact (c = z for horizontal ones).
export function lineOf(x1, z1, x2, z2) {
  let dx = x2 - x1, dz = z2 - z1; const L = Math.hypot(dx, dz); if (L < 1e-6) return null;
  dx /= L; dz /= L;
  if (Math.abs(dz) < 1e-6) { dx = 1; dz = 0; } else if (Math.abs(dx) < 1e-6) { dx = 0; dz = 1; } else if (dz < 0) { dx = -dx; dz = -dz; }
  const c = -x1 * dz + z1 * dx, t1 = x1 * dx + z1 * dz, t2 = x2 * dx + z2 * dz;
  return { dx, dz, c, ang: Math.atan2(dz, dx), a: Math.min(t1, t2), b: Math.max(t1, t2) };
}
const sameLine = (p, q, tol = 0.02) => Math.abs(p.ang - q.ang) < 2e-3 && Math.abs(p.c - q.c) < tol;
const lineKey = l => `${Math.round(l.ang * 1e3)}:${Math.round(l.c * 100)}`;
const onLine = (l, t) => [rnd4(-l.c * l.dz + t * l.dx), rnd4(l.c * l.dx + t * l.dz)];

// Where a room's lights reach (they never shine through a wall): the room's own rectangles, plus a "spill" through
// every gap in its outline (a door, an opening, a missing / half / glass wall), into the room on the other side (only
// as far as that room goes) or outside. A spill fades over `soft` metres from the gap; one through a door carries the
// door's index (it opens and closes with the door). Plan coordinates, like `walls` and `doors`.
// → { roomId: [{ clip: [x0, z0, x1, z1], core: [x0, z0, x1, z1], soft, door }] } (door -1: always open)
export const LIGHT_BLOCK = t => !t || t === 'w' || t === 'win'; // full walls and windows stop light; half / glass / rail / fence walls don't
export function lightRegions(rooms, walls, doors, soft = 3) {
  const lvl = v => v ?? 0, out = {};
  const inRoom = (r, x, z) => (r.poly ? inPoly(x, z, r.poly) : r.rects.some(([a, b, c, d]) => x > a && x < c && z > b && z < d));
  const minus = (A, B) => { // A without B: up to four rectangles
    if (B[0] >= A[2] || B[2] <= A[0] || B[1] >= A[3] || B[3] <= A[1]) return [A];
    const y0 = Math.max(A[1], B[1]), y1 = Math.min(A[3], B[3]);
    return [[A[0], A[1], A[2], B[1]], [A[0], B[3], A[2], A[3]], [A[0], y0, B[0], y1], [B[2], y0, A[2], y1]].filter(q => q[2] - q[0] > 0.02 && q[3] - q[1] > 0.02);
  };
  const cut = (A, B) => { const q = [Math.max(A[0], B[0]), Math.max(A[1], B[1]), Math.min(A[2], B[2]), Math.min(A[3], B[3])]; return q[2] - q[0] > 0.02 && q[3] - q[1] > 0.02 ? q : null; };
  for (const r of rooms) {
    const regs = out[r.id] = r.rects.map(q => ({ clip: [...q], core: [...q], soft: 0, door: -1 }));
    const others = rooms.filter(o => o !== r && lvl(o.level) === lvl(r.level));
    const blocks = walls.filter(q => lvl(q[5]) === lvl(r.level) && LIGHT_BLOCK(q[4])).map(q => lineOf(q[0], q[1], q[2], q[3])).filter(Boolean);
    for (const [x1, z1, x2, z2] of roomEdges(r)) {
      const l = lineOf(x1, z1, x2, z2); if (!l) continue;
      // the stretches of this edge no wall covers (a wall within 30 cm of it, in the same direction, covers it)
      let free = [[l.a, l.b]];
      for (const w of blocks) {
        if (Math.abs(Math.sin(w.ang - l.ang)) > 0.05 || Math.abs(w.c - l.c) > 0.3) continue;
        free = free.flatMap(([a, b]) => (w.b <= a || w.a >= b ? [[a, b]] : [[a, Math.max(a, w.a)], [Math.min(b, w.b), b]]).filter(([p, q]) => q - p > 1e-3));
      }
      for (const [a, b] of free) {
        if (b - a < 0.25) continue;
        const t = (a + b) / 2, [mx, mz] = [-l.c * l.dz + t * l.dx, l.c * l.dx + t * l.dz];
        let nx = -l.dz, nz = l.dx; // the side away from this room
        const inA = inRoom(r, mx + nx * 0.05, mz + nz * 0.05), inB = inRoom(r, mx - nx * 0.05, mz - nz * 0.05);
        if (inA === inB) continue; // inside the room (two of its parts meet here), or not an edge of it at all
        if (inA) { nx = -nx; nz = -nz; }
        const [ax, az] = [-l.c * l.dz + a * l.dx, l.c * l.dx + a * l.dz], [bx, bz] = [-l.c * l.dz + b * l.dx, l.c * l.dx + b * l.dz];
        const core = [Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz)];
        const ext = [core[0] - soft, core[1] - soft, core[2] + soft, core[3] + soft];
        // the door in this gap, if any (it covers most of the gap)
        const door = doors.findIndex(d => {
          if (lvl(d.level) !== lvl(r.level)) return false;
          const [p1, q1, p2, q2] = d.seg, u1 = p1 * l.dx + q1 * l.dz, u2 = p2 * l.dx + q2 * l.dz;
          if (Math.abs(-p1 * l.dz + q1 * l.dx - l.c) > 0.3 || Math.abs(-p2 * l.dz + q2 * l.dx - l.c) > 0.3) return false;
          return Math.min(b, Math.max(u1, u2)) - Math.max(a, Math.min(u1, u2)) > 0.5 * Math.min(b - a, Math.abs(u2 - u1));
        });
        const px = mx + nx * 0.1, pz = mz + nz * 0.1, nb = others.filter(o => inRoom(o, px, pz));
        if (nb.length) { for (const o of nb) for (const q of o.rects) { const c = cut(q, ext); if (c) regs.push({ clip: c, core, soft, door }); } continue; }
        // outside: only on the far side of the edge
        if (Math.abs(nx) > 0.9) { if (nx > 0) ext[0] = mx; else ext[2] = mx; } else if (Math.abs(nz) > 0.9) { if (nz > 0) ext[1] = mz; else ext[3] = mz; }
        // …minus the rooms there (outdoor rooms too: they have their own edges and gaps)
        let pieces = [ext];
        for (const o of others) for (const q of o.rects) pieces = pieces.flatMap(P => minus(P, q));
        for (const c of pieces) regs.push({ clip: c, core, soft, door });
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* walls from room shapes                                               */
/* ------------------------------------------------------------------ */
// Every room edge becomes wall; an edge shared by two rooms becomes one inner wall. Outdoor-only edges become
// railings. Edges between two parts of the same room (an L made of two rectangles) get no wall. Optional: openings
// (gaps), windows, open_plan (room pairs with no wall), automatic doorways / windows. Edges can run in any direction.
export function wallsFromRooms(rooms, house = {}) {
  const E = 1e-3, key = v => Math.round(v * 1000) / 1000;
  const lines = new Map(); // line key → { l, list: [{a, b, room}] }
  for (const r of rooms) for (const [x1, z1, x2, z2] of roomEdges(r)) {
    const l = lineOf(x1, z1, x2, z2); if (!l) continue;
    const k = lineKey(l), e = lines.get(k) || lines.set(k, { l, list: [] }).get(k);
    e.list.push({ a: l.a, b: l.b, room: r });
  }
  const openPlan = arr(house.open_plan).map(p => arr(p).map(String));
  const isOpen = (r1, r2) => openPlan.some(p => p.includes(r1.id) && p.includes(r2.id));
  const segs = [];
  for (const [, { l, list }] of lines) {
    const pts = [...new Set(list.flatMap(s => [key(s.a), key(s.b)]))].sort((x, y) => x - y);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1]; if (b - a < E) continue;
      const on = list.filter(s => s.a <= a + E && s.b >= b - E).map(s => s.room);
      const uniq = [...new Set(on)];
      if (!uniq.length) continue;
      let type = 'w';
      // a room without walls beside one with walls: the other room keeps its own (an outer wall, or its railing)
      const walled = uniq.filter(r => !r.noWalls);
      if (uniq.length >= 2 && walled.length === 1) { const o = walled[0]; segs.push({ l, a, b, type: o.outdoor ? 'rail' : 'w', rooms: [o] }); continue; }
      if (uniq.length >= 2) {
        if (!walled.length) continue;
        if (uniq.every(r => r.outdoor)) continue;
        if (isOpen(uniq[0], uniq[1])) continue;
      } else if (on.length >= 2) continue; // inside one room: two of its parts meet here
      else if (uniq[0]?.noWalls) continue; // a room without walls (a garden, an open garage): no wall and no railing, a gate if any
      else if (uniq[0]?.outdoor) type = 'rail';
      segs.push({ l, a, b, type, rooms: uniq });
    }
  }
  // merge neighbours of the same type and room set
  segs.sort((s, t) => lineKey(s.l).localeCompare(lineKey(t.l)) || s.a - t.a);
  const merged = [];
  for (const s of segs) {
    const m = merged[merged.length - 1];
    if (m && sameLine(m.l, s.l, E) && Math.abs(m.b - s.a) < E && m.type === s.type && m.rooms.map(r => r.id).join() === s.rooms.map(r => r.id).join()) m.b = s.b;
    else merged.push({ ...s });
  }
  const cut = (list, g, type, extra) => { // replace the stretch of `g` (a line with [a, b]) with `type` (null = gap); extra: e.g. a window's sill
    const out = [];
    for (const s of list) {
      if (!sameLine(s.l, g) || s.b <= g.a + E || s.a >= g.b - E) { out.push(s); continue; }
      if (s.a < g.a - E) out.push({ ...s, b: g.a });
      if (type) out.push({ ...s, a: Math.max(g.a, s.a), b: Math.min(g.b, s.b), type, sill: undefined, top: undefined, ...(extra || {}) });
      if (s.b > g.b + E) out.push({ ...s, a: g.b });
    }
    return out;
  };
  let res = merged;
  const segLine = q => (Array.isArray(q) && q.length >= 4 ? lineOf(...q.slice(0, 4).map(Number)) : null);
  // automatic doorways: a 0.9 m gap in the middle of each wall shared by two indoor rooms (unless an opening is given there)
  const explicitOpen = arr(house.openings).map(segLine).filter(Boolean);
  if (house.doorways !== 'none' && house.doorways !== false) {
    const done = new Set();
    for (const s of [...res]) {
      if (s.rooms.length < 2 || s.type !== 'w') continue;
      const pair = s.rooms.map(r => r.id).sort().join('|'); if (done.has(pair)) continue;
      if (explicitOpen.some(g => sameLine(g, s.l, 0.05) && g.b > s.a && g.a < s.b)) { done.add(pair); continue; }
      if (s.b - s.a < 1.2) continue;
      done.add(pair); const m = (s.a + s.b) / 2;
      res = cut(res, { ...s.l, a: m - 0.45, b: m + 0.45 }, null);
    }
  }
  for (const g of explicitOpen) res = cut(res, g, null);
  // windows: given ones (a list, empty = none), or one in the middle of each long outer wall
  if (Array.isArray(house.windows) || house.windows === 'none') { for (const w of arr(Array.isArray(house.windows) ? house.windows : [])) { const g = segLine(w); if (g) res = cut(res, g, 'win', windowSize(w)); } } // w[5] = the glass's bottom (sill) height, w[6] = its top
  else for (const s of [...res]) {
    if (s.type !== 'w' || s.rooms.length !== 1 || s.b - s.a < 2.6) continue;
    const m = (s.a + s.b) / 2, half = Math.min(1.0, (s.b - s.a) * 0.22);
    res = cut(res, { ...s.l, a: m - half, b: m + half }, 'win');
  }
  return res.filter(s => s.b - s.a > E).map(s => [...onLine(s.l, s.a), ...onLine(s.l, s.b), s.type, ...(s.type === 'win' && (s.sill != null || s.top != null) ? [{ ...(s.sill != null ? { sill: s.sill } : {}), ...(s.top != null ? { top: s.top } : {}) }] : [])]);
}

// a window's own size from its `windows` entry [x1, z1, x2, z2, level, sill, top]: where the glass starts (sill, 0 = down to
// the floor) and where it ends (top; none: up to the top of the wall), in metres above the floor; null when neither is set
export function windowSize(w) {
  const sill = isNum(w?.[5]) ? Math.max(0, Number(w[5])) : null, top = isNum(w?.[6]) ? Number(w[6]) : null;
  if (sill == null && top == null) return null;
  return { ...(sill != null ? { sill } : {}), ...(top != null ? { top: Math.max((sill ?? 0.75) + 0.1, top) } : {}) };
}

// `roof`: a pitched roof over a floor (an attic flat): { level, ridge: 'x' | 'z' (the way the ridge runs), at (where the
// ridge is across it, plan metres), height (the ridge's height above that floor), pitch (degrees: one number, or
// [the side towards the lower coordinate, the other side]), dormers: [[x1, z1, x2, z2, height?]] (where the roof is
// raised: no slope there, or a flat ceiling at `height`), skylights: [[x1, z1, x2, z2]] (windows in the slope) }.
// One roof or a list of them (one per floor). Returns the ones that make sense, with the slopes as rises per metre.
export function roofsOf(v) {
  const out = [];
  for (const r of (Array.isArray(v) ? v : v ? [v] : [])) {
    if (!r || typeof r !== 'object' || !isNum(r.at) || !isNum(r.height)) continue;
    const p = Array.isArray(r.pitch) ? r.pitch : [r.pitch, r.pitch];
    const tan = p.slice(0, 2).map(d => { const n = isNum(d) ? Number(d) : 45; return Math.tan(Math.min(80, Math.max(5, n)) * Math.PI / 180); });
    const rects = k => arr(r[k]).filter(q => Array.isArray(q) && q.slice(0, 4).every(isNum)).map(q => {
      const [a, b, c, d] = q.map(Number); return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d), ...(isNum(q[4]) ? [Number(q[4])] : [])];
    });
    const ch = Array.isArray(r.chimney) && r.chimney.slice(0, 2).every(isNum) ? r.chimney.slice(0, 2).map(Number) : null;
    out.push({ level: isNum(r.level) ? Number(r.level) : 0, ridge: r.ridge === 'z' ? 'z' : 'x', at: Number(r.at), height: Math.max(0.5, Number(r.height)), tan, dormers: rects('dormers'), skylights: rects('skylights'),
      pv: rects('pv'), ...(typeof r.pv_entity === 'string' && r.pv_entity ? { pvEntity: r.pv_entity, pvPeak: isNum(r.pv_peak) ? Number(r.pv_peak) : null, pvToday: typeof r.pv_today === 'string' ? r.pv_today : null } : {}), ...(ch ? { chimney: ch } : {}) });
  }
  return out;
}

// how high the ceiling is at plan point (x, z) on `level` under the roofs (Infinity: no roof there, or a dormer with no
// ceiling of its own)
export function roofHeight(roofs, level, x, z) {
  let h = Infinity;
  for (const R of roofs || []) {
    if (R.level !== level) continue;
    const v = R.ridge === 'x' ? z : x, d = v - R.at;
    let y = R.height - Math.abs(d) * R.tan[d < 0 ? 0 : 1];
    for (const [a, b, c, e, dh] of R.dormers) if (x >= a && x <= c && z >= b && z <= e) y = Math.max(y, dh ?? Infinity);
    h = Math.min(h, y);
  }
  return h;
}

// cuts gaps into wall segments [x1, z1, x2, z2, type, level, …] where the gap segments [x1, z1, x2, z2, level] lie on them
export function cutWalls(walls, gaps) {
  let out = walls;
  for (const q of gaps) {
    const g = lineOf(q[0], q[1], q[2], q[3]); if (!g) continue;
    const next = [];
    for (const w of out) {
      const l = lineOf(w[0], w[1], w[2], w[3]);
      if (!l || w[5] !== q[4] || !sameLine(l, g) || l.b <= g.a + 1e-3 || l.a >= g.b - 1e-3) { next.push(w); continue; }
      const seg = (p, r) => [...onLine(l, p), ...onLine(l, r), ...w.slice(4)];
      if (l.a < g.a - 1e-3) next.push(seg(l.a, g.a));
      if (l.b > g.b + 1e-3) next.push(seg(g.b, l.b));
    }
    out = next;
  }
  return out;
}

// Cuts gaps [x1, z1, x2, z2, level] out of the wall pieces that run along them, also when the wall is bent (cut into
// short pieces) and the gap is a straight line between two points on it: a piece within `tol` of the gap and running
// its way (within 60°) loses the stretch that lies beside the gap. A gap without a level cuts every floor.
export function cutNear(walls, gaps, tol = 0.35) {
  let out = walls;
  for (const q of gaps) {
    const gx = q[2] - q[0], gz = q[3] - q[1], gl = Math.hypot(gx, gz); if (gl < 0.05) continue;
    const ux = gx / gl, uz = gz / gl, next = [];
    for (const w of out) {
      if (q[4] != null && w[5] != null && w[5] !== q[4]) { next.push(w); continue; }
      const [x1, z1, x2, z2] = w, L = Math.hypot(x2 - x1, z2 - z1);
      const ta = (x1 - q[0]) * ux + (z1 - q[1]) * uz, tb = (x2 - q[0]) * ux + (z2 - q[1]) * uz;
      const da = Math.abs(-(x1 - q[0]) * uz + (z1 - q[1]) * ux), db = Math.abs(-(x2 - q[0]) * uz + (z2 - q[1]) * ux);
      if (L < 1e-6 || Math.max(da, db) > tol || Math.abs(tb - ta) < L * 0.5 || Math.max(ta, tb) <= 1e-3 || Math.min(ta, tb) >= gl - 1e-3) { next.push(w); continue; }
      const at = t => (t - ta) / (tb - ta), pt = s => [rnd4(x1 + (x2 - x1) * s), rnd4(z1 + (z2 - z1) * s)];
      const s0 = at(0), s1 = at(gl), lo = Math.min(s0, s1), hi = Math.max(s0, s1);
      if (lo > 1e-3) next.push([...pt(0), ...pt(Math.min(1, lo)), ...w.slice(4)]);
      if (hi < 1 - 1e-3) next.push([...pt(Math.max(0, hi)), ...pt(1), ...w.slice(4)]);
    }
    out = next.filter(w => Math.hypot(w[2] - w[0], w[3] - w[1]) > 0.02);
  }
  return out;
}

// separate walls (`extra_walls`): {from, to, type: wall | half | glass | fence, height, bow, level} or [x1, z1, x2, z2]; a bent
// one is cut into short straight pieces. → [x1, z1, x2, z2, type, level, {h}] with type w / half / glass
export function extraWalls(list) {
  const out = [];
  for (const w of arr(list)) {
    const o = Array.isArray(w) ? { from: [w[0], w[1]], to: [w[2], w[3]], level: w[4] } : (w || {});
    const a = o.from, b = o.to; if (!a || !b || [a[0], a[1], b[0], b[1]].some(v => v == null || isNaN(Number(v)))) continue;
    const A = a.map(Number), B = b.map(Number), L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 0.05) continue;
    const type = { half: 'half', glass: 'glass', low: 'half', fence: 'fence', trellis: 'fence' }[o.type] || 'w', bow = num(o.bow, 0);
    const pts = [A, ...(bow ? bendEdge(A, B, bow, [(B[1] - A[1]) / L, -(B[0] - A[0]) / L]) : []), B];
    for (let i = 0; i + 1 < pts.length; i++) out.push([rnd4(pts[i][0]), rnd4(pts[i][1]), rnd4(pts[i + 1][0]), rnd4(pts[i + 1][1]), type, o.level, { h: o.height != null ? num(o.height, null) : null, bent: !!bow, style: o.type === 'trellis' ? 'trellis' : undefined, color: o.color }]); // trellis fence, its colour
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* the full model                                                       */
/* ------------------------------------------------------------------ */
// A config typed by hand can hold anything: empty list items, text where numbers go, a list where one item goes. This
// keeps what can be used and drops what can't (it never adds anything), so one bad line can't stop the whole card.
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = v => v !== '' && v != null && isFinite(Number(v));
const segOk = q => Array.isArray(q) && q.length >= 4 && q.slice(0, 4).every(isNum);
const ptOk = q => Array.isArray(q) && q.length >= 2 && isNum(q[0]) && isNum(q[1]);
const entOk = e => (typeof e === 'string' && e.includes('.')) || (isObj(e) && typeof (e.entity || e.id) === 'string');
export function cleanConfig(cfg) {
  if (!isObj(cfg)) return {};
  const c = { ...cfg };
  if (c.names !== undefined && !isObj(c.names)) delete c.names;
  delete c.ha_repairs; // Home Assistant Repairs is always on now (panels/system.js): the old switch is dropped
  if (c.panels !== undefined && !isObj(c.panels)) delete c.panels;
  if (isObj(c.panels)) {
    c.panels = { ...c.panels };
    for (const [k, v] of Object.entries(c.panels)) {
      if (v !== false && !isObj(v)) { delete c.panels[k]; continue; } // `true`, text or a list: as if not set
      if (!isObj(v)) continue;
      const o = c.panels[k] = { ...v };
      if (k === 'attention') delete o.ha_repairs; // the old switch, under Needs Attention
      for (const [kk, vv] of Object.entries(o)) if (Array.isArray(vv)) o[kk] = vv.filter(x => x != null && x !== '' && (typeof x !== 'object' || isObj(x)));
    }
  }
  if (!isObj(c.house)) { if (c.house !== undefined) delete c.house; return c; }
  const H = c.house = { ...c.house };
  const objs = k => { if (H[k] !== undefined) H[k] = arr(H[k]).filter(isObj); };
  const segs = k => { if (Array.isArray(H[k])) H[k] = H[k].filter(segOk); else if (H[k] !== undefined && H[k] !== 'none' && H[k] !== 'auto') delete H[k]; };
  objs('doors'); objs('lock_badges'); objs('door_info'); objs('levels'); objs('furniture');
  segs('openings'); segs('windows');
  if (H.walls !== undefined) H.walls = arr(H.walls).filter(segOk);
  if (H.extra_walls !== undefined) H.extra_walls = arr(H.extra_walls).filter(w => segOk(w) || (isObj(w) && ptOk(w.from) && ptOk(w.to)));
  H.doors = H.doors?.filter(d => ptOk(d.from) || (isNum(d.x) && isNum(d.z)));
  if (!H.doors) delete H.doors;
  H.lock_badges = H.lock_badges?.filter(b => isNum(b.x) && isNum(b.z));
  if (!H.lock_badges) delete H.lock_badges;
  if (H.rooms !== undefined) H.rooms = arr(H.rooms).filter(isObj).map(r => {
    const o = { ...r };
    if (o.rects !== undefined) o.rects = arr(o.rects).filter(segOk);
    if (o.points !== undefined) o.points = arr(o.points).filter(ptOk);
    if (Array.isArray(o.furniture)) o.furniture = o.furniture.filter(f => isObj(f) && typeof (f.type ?? 'box') === 'string');
    for (const k of ['names', 'light_names', 'motion_names', 'light_fx', 'light_place']) if (o[k] !== undefined && !isObj(o[k])) delete o[k];
    for (const k of ['lights', 'motion', 'doors', 'locks', 'plugs', 'entities', 'color_lights', 'simple_lights']) if (o[k] != null) o[k] = arr(o[k]).filter(entOk);
    for (const k of ['temperature', 'humidity', 'climate', 'fan', 'media']) if (o[k] != null && o[k] !== false && typeof o[k] !== 'string') delete o[k];
    if (o.level != null && !isNum(o.level)) delete o.level;
    return o;
  });
  return c;
}

const MODE_ICON = { scene: 'mdi:palette', script: 'mdi:script-text-play', automation: 'mdi:robot', input_boolean: 'mdi:toggle-switch-outline', switch: 'mdi:toggle-switch-outline', light: 'mdi:lightbulb', fan: 'mdi:fan', input_button: 'mdi:gesture-tap-button', button: 'mdi:gesture-tap-button' };
export function buildModel(cfg = {}, hass) {
  cfg = cleanConfig(cfg);
  const R = registry(hass);
  const house = cfg.house || {};
  const states = R.states;
  const first = (domain, pred = () => true) => Object.keys(states).find(id => id.startsWith(domain + '.') && R.visible(id) && pred(id)) || null;
  const allOf = (domain, pred = () => true) => Object.keys(states).filter(id => id.startsWith(domain + '.') && R.visible(id) && pred(id));

  /* ---------- rooms ---------- */
  let rawRooms = arr(house.rooms);
  const auto = !rawRooms.length && house.type !== 'gltf';
  if (auto) rawRooms = autoRooms(R, house);
  const rooms = rawRooms.map((rc, i) => {
    const name = rc.name || R.areas[rc.area]?.name || `Room ${i + 1}`;
    // an outline (`points`) wins over rectangles; its rectangles are only a rough fill for furniture and lights
    const poly = roomOutline(rc);
    const rects = poly ? polyRects(poly) : arr(rc.rects || (rc.rect ? [rc.rect] : [])).map(r => r.map(Number));
    const found = rc.area ? discoverRoom(R, rc.area) : {};
    const pick = (k, key) => (rc[k] !== undefined ? rc[k] : found[key ?? k]);
    // garden kinds are ceiling lights to everything but the 3D view, which draws them their own way (`lightStyle`)
    const fx0 = rc.light_fx || rc.lightFx || null;
    const lightStyle = fx0 ? Object.fromEntries(Object.entries(fx0).filter(([, v]) => GARDEN_FX.includes(v))) : {};
    const lightFx = fx0 ? Object.fromEntries(Object.entries(fx0).map(([k, v]) => [k, GARDEN_FX.includes(v) ? 'center' : v])) : null;
    const lvl = rc.level != null && rc.level !== '' && !isNaN(Number(rc.level)) ? Number(rc.level) : 0;
    // a garage (`garage`): 'building' (walls, a garage door) or 'open' (a parking space outside: no walls, a gate if any)
    const garage = garageOf(rc);
    const r = {
      id: roomIdOf(rc, i, R), name, area: rc.area || null, icon: rc.icon || (rc.stairs ? 'mdi:stairs' : garage ? (garage === 'open' ? 'mdi:car' : 'mdi:garage') : roomIcon(name)), level: lvl, ci: auto ? null : i, stairs: rc.stairs ?? null,
      rects, poly: poly || undefined, floorRects: rc.floor_rects || rc.floorRects || undefined, floor: rc.floor || (garage ? 'asphalt' : roomFloor(roomWords(name))),
      outdoor: rc.outdoor ?? (garage ? garage === 'open' : isOutdoor(name)), garage: garage || undefined,
      // `walls: false`: a room without walls of its own (a garden, a lawn, a yard); rooms it touches keep theirs
      noWalls: rc.walls === false || garage === 'open' || undefined, anchor: rc.anchor || undefined,
      lights: arr(pick('lights')), temp: pick('temperature', 'temp') || null, hum: pick('humidity', 'hum') || null,
      motion: arr(pick('motion')), doors: arr(pick('doors')), locks: arr(pick('locks')),
      climate: pick('climate') || null, fan: pick('fan') || null, count: rc.count || null,
      plugs: arr(rc.plugs !== undefined ? rc.plugs : found.plugs).map(p => typeof p === 'string' ? { id: p, name: rc.names?.[p] || R.name(p), icon: R.plugIcon(p), power: R.powerOf(p) } : { icon: 'mdi:power-socket-eu', ...p, name: rc.names?.[p.id || p.entity] || p.name }),
      media: rc.media !== undefined ? rc.media : found.media || null,
      // names for this card only (`names`, and the older `light_names` for lights)
      names: { ...(rc.light_names || rc.lightNames || {}), ...(rc.names || {}) },
      // the order of the room sheet's rows (set with Reorder in edit mode): the room's `order`, or for a room found from an area
      // the card's `room_order: { <room id>: [...] }`; rows not listed keep their place after the listed ones
      order: arr(rc.order ?? (isObj(cfg.room_order) ? cfg.room_order[roomIdOf(rc, i, R)] : null)).filter(x => typeof x === 'string'),
      lightFx: lightFx || undefined, lightStyle, lightNames: { ...(rc.light_names || rc.lightNames || {}), ...(rc.names || {}) },
      motionNames: { ...(rc.names || {}), ...(rc.motion_names || rc.motionNames || {}) }, stripSides: rc.strip_sides ?? rc.stripSides, stripMode: rc.strip_mode || rc.stripMode || 'full', stripRuns: isObj(rc.strip_runs) ? rc.strip_runs : undefined, // a strip along its own exact run
      lightPlace: rc.light_place || undefined,
      tvGlow: rc.tv_glow || rc.tvGlow || undefined, colorLights: arr(rc.color_lights || rc.colorLights),
      simpleLights: arr(rc.simple_lights || rc.simpleLights), labelY: rc.label_height, noLabel: rc.label === false, zoom: rc.zoom, allLights: rc.lights_switch !== false, // lights_switch: false hides the room's all-lights switch
      ac: rc.ac, auto: !!rc.auto, furniture: rc.furniture,
      // anything else to show in the room popup ("Other"): `entity_id` or {entity, name, icon}
      entities: arr(rc.entities !== undefined ? rc.entities : found.entities).map(e => (typeof e === 'string' ? { id: e } : { id: e.entity || e.id, name: e.name, icon: e.icon })).filter(e => e.id),
    };
    // smart plugs added under the room's other entities are shown with its plugs (on / charging, with their power)
    for (const e of r.entities.filter(e => R.isPlug(e.id))) {
      if (!r.plugs.some(p => (p.id || p.entity) === e.id)) r.plugs.push({ id: e.id, name: e.name || r.names[e.id] || R.name(e.id), icon: e.icon || R.plugIcon(e.id), power: R.powerOf(e.id) });
    }
    r.entities = r.entities.filter(e => !R.isPlug(e.id));
    return r;
  }).filter(r => r.rects.length);
  // every room needs its own id: two rooms on the same area or with the same name get "_2", "_3"… (otherwise the second
  // one takes the first one's label, popup and lights in the 3D view)
  const seenIds = new Set();
  for (const r of rooms) { let id = r.id, n = 2; while (seenIds.has(id)) id = `${r.id}_${n++}`; r.id = id; seenIds.add(id); }

  /* ---------- normalise coordinates so the plan starts at (0,0) ---------- */
  let minx = Infinity, minz = Infinity, maxx = -Infinity, maxz = -Infinity;
  for (const r of rooms) for (const [x1, z1, x2, z2] of [...r.rects, ...(r.poly || []).map(([x, z]) => [x, z, x, z])]) { minx = Math.min(minx, x1, x2); minz = Math.min(minz, z1, z2); maxx = Math.max(maxx, x1, x2); maxz = Math.max(maxz, z1, z2); }
  if (!isFinite(minx)) { minx = 0; minz = 0; maxx = 10; maxz = 8; }
  const ox = minx, oz = minz;
  const sx = x => Number(x) - ox, sz = z => Number(z) - oz;
  const shiftRect = ([x1, z1, x2, z2]) => [sx(Math.min(x1, x2)), sz(Math.min(z1, z2)), sx(Math.max(x1, x2)), sz(Math.max(z1, z2))];
  for (const r of rooms) {
    r.rects = r.rects.map(shiftRect);
    if (r.poly) r.poly = r.poly.map(([x, z]) => [rnd4(sx(x)), rnd4(sz(z))]);
    if (r.floorRects) r.floorRects = r.floorRects.map(shiftRect);
    if (r.anchor) r.anchor = [sx(r.anchor[0]), sz(r.anchor[1])];
    if (r.tvGlow) r.tvGlow = { ...r.tvGlow, x: sx(r.tvGlow.x), z: sz(r.tvGlow.z) };
    // `strip_runs: {light.x: {from: [x, z], to: [x, z], height}}`: an LED strip along that line only, `height` m up (default 0.9)
    if (r.stripRuns) r.stripRuns = Object.fromEntries(Object.entries(r.stripRuns).filter(([, v]) => Array.isArray(v?.from) && Array.isArray(v?.to) && [...v.from, ...v.to].every(n => !isNaN(Number(n)))).map(([k, v]) => [k, { from: [sx(v.from[0]), sz(v.from[1])], to: [sx(v.to[0]), sz(v.to[1])], height: num(v.height, 0.9) }]));
    if (r.ac && typeof r.ac === 'object') r.ac = { ...r.ac, x: sx(r.ac.x), z: sz(r.ac.z) };
  }
  const W = maxx - minx, D = maxz - minz;
  const roomAt = (x, z, l) => rooms.find(r => (l == null || r.level === l) && (r.poly ? inPoly(x, z, r.poly) : r.rects.some(([a, b, c, d]) => x >= a - 0.05 && x <= c + 0.05 && z >= b - 0.05 && z <= d + 0.05)))?.id || null;

  /* AC units: given position, or on the room's top wall (an outline room: its topmost part) facing in */
  for (const r of rooms) {
    if (!r.climate || r.ac === false) { if (r.ac === false) delete r.ac; continue; }
    if (!r.ac || r.ac === 'auto' || r.ac === true) { const [x1, z1, x2] = r.rects.reduce((a, b) => (b[1] < a[1] - 1e-6 || (Math.abs(b[1] - a[1]) < 1e-6 && b[2] - b[0] > a[2] - a[0]) ? b : a)); r.ac = { x: (x1 + x2) / 2, z: z1 + 0.14, dx: 0, dz: 1 }; }
  }

  /* ---------- floors (levels) ---------- */
  const levelIds = [...new Set(rooms.map(r => r.level))].sort((x, y) => x - y);
  if (!levelIds.length) levelIds.push(0);
  const lvOf = v => (v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : levelIds.includes(0) ? 0 : levelIds[0]);
  const flv = floorLevels(R);
  const levels = levelIds.map(l => {
    const given = arr(house.levels).find(x => Number(x.level) === l);
    const haFloor = Object.values(R.floors).find(f => flv[f.floor_id] === l && rooms.some(r => r.level === l && R.areas[r.area]?.floor_id === f.floor_id));
    return { level: l, name: given?.name || haFloor?.name || (l === 0 ? 'Ground floor' : l < 0 ? (l === -1 ? 'Basement' : `Basement ${-l}`) : `Floor ${l}`), icon: given?.icon || haFloor?.icon || null, ...(isNum(given?.height) ? { height: Number(given.height) } : {}) };
  });

  // the lines walls stand on, per floor (room edges or your own walls, and separate walls), in any direction
  const customWalls = Array.isArray(house.walls) && house.walls.length ? house.walls.map(([x1, z1, x2, z2, t, l]) => [sx(x1), sz(z1), sx(x2), sz(z2), t || 'w', lvOf(l)]) : null;
  const extra = extraWalls(house.extra_walls).map(([x1, z1, x2, z2, t, l, o]) => [rnd4(sx(x1)), rnd4(sz(z1)), rnd4(sx(x2)), rnd4(sz(z2)), t, lvOf(l), o]);
  const wallLines = l => [...(customWalls ? customWalls.filter(q => q[5] === l) : rooms.filter(r => r.level === l).flatMap(roomEdges)), ...extra.filter(q => q[5] === l)]
    .map(q => lineOf(q[0], q[1], q[2], q[3])).filter(Boolean);

  /* ---------- doors: a leaf that swings open with its contact sensor (or stays shut without one) ---------- */
  const doors = arr(house.doors).map(d => {
    const from = d.from || [d.x, d.z], to = d.to;
    if (from[0] == null || from[1] == null) return null;
    let axis = d.axis || 'x', dir = d.dir ?? 1, w = num(d.width ?? d.w, 0.9);
    let x = sx(from[0]), z = sz(from[1]);
    // the leaf runs from `from` towards `to`: along x or z, or slanted (on an angled wall)
    let vx = axis === 'x' ? dir : 0, vz = axis === 'z' ? dir : 0;
    if (to) { const ex = sx(to[0]) - x, ez = sz(to[1]) - z; w = Math.hypot(ex, ez) || w; vx = ex / w; vz = ez / w; }
    const level = lvOf(d.level);
    // a door placed a little off its wall (typed by hand, drawn on another grid) goes onto the nearest wall line within
    // 0.4 m, so it cuts its gap and isn't hidden inside the wall
    const me = lineOf(x, z, x + vx * w, z + vz * w);
    let best = null;
    for (const l of wallLines(level)) {
      if (Math.abs(Math.sin(l.ang - me.ang)) > 0.09) continue; // not the same direction (within ~5°)
      const t0 = x * l.dx + z * l.dz, t1 = t0 + (vx * l.dx + vz * l.dz) * w;
      if (Math.max(t0, t1) < l.a + 0.05 || Math.min(t0, t1) > l.b - 0.05) continue;
      const dist = Math.abs(-x * l.dz + z * l.dx - l.c); if (dist <= 0.4 && (!best || dist < best[0])) best = [dist, l];
    }
    if (best) {
      const l = best[1], t0 = x * l.dx + z * l.dz, s = Math.sign(vx * l.dx + vz * l.dz) || 1;
      [x, z] = onLine(l, t0); vx = l.dx * s; vz = l.dz * s;
    }
    if (Math.abs(vz) < 1e-6) { axis = 'x'; dir = vx >= 0 ? 1 : -1; } else if (Math.abs(vx) < 1e-6) { axis = 'z'; dir = vz >= 0 ? 1 : -1; } else axis = 'a';
    // gate: a gate leaf (rails and bars, about fence height) instead of a full-height door; garage: a roller door that
    // rolls up while it is open
    const garage = !d.gate && !!d.garage;
    // `style: glass` (a glass door that swings) or `style: sliding` (a sliding glass door: two glass panes, the one
    // at `to` slides in front of the one at `from` while it is open)
    const style = d.gate || garage ? null : d.style === 'sliding' ? 'sliding' : d.style === 'glass' ? 'glass' : null;
    return { id: d.entity || d.id || null, x, z, axis, dir, w, vx, vz, side: d.side ?? 1, main: !!d.main, level, gate: !!d.gate, garage, style, gh: d.gate ? num(d.height, null) : null,
      arch: !!d.arch, seg: [x, z, rnd4(x + vx * w), rnd4(z + vz * w)] };
  }).filter(Boolean);

  /* ---------- walls, per floor ---------- */
  // segments carry their floor as a 5th item: [x1, z1, x2, z2, level]
  const segLv = q => lvOf(q[4]);
  const shiftQ = ([a, b2, c, d]) => [sx(a), sz(b2), sx(c), sz(d)];
  let walls;
  // your own walls: doors and openings cut them too
  const gaps = [...arr(house.openings).map(q => [...shiftQ(q), segLv(q)]), ...doors.map(d => [...d.seg, d.level])];
  if (customWalls) walls = cutWalls(customWalls, gaps);
  else {
    walls = [];
    for (const l of levelIds) {
      const rs = rooms.filter(r => r.level === l); if (!rs.length) continue;
      const wins = Array.isArray(house.windows) ? house.windows.filter(q => segLv(q) === l).map(q => [...shiftQ(q), q[4] ?? null, q[5], q[6]]) : null; // keeps the sill (q[5]) and the top (q[6])
      walls.push(...wallsFromRooms(rs, {
        ...house,
        // between two rooms there is a wall until you add a door or an opening (automatic doorways only for the automatic house)
        doorways: house.doorways ?? (auto ? 'auto' : 'none'),
        openings: [...arr(house.openings).filter(q => segLv(q) === l).map(shiftQ), ...doors.filter(d => d.level === l).map(d => d.seg)],
        windows: wins ? (wins.length ? wins : 'none') : house.windows,
      }).map(q => [...q.slice(0, 5), l, ...q.slice(5)])); // a window's options stay after the level
    }
  }
  // separate walls stand on top of these; doors and openings cut them too
  walls.push(...cutWalls(extra, gaps));
  // …and on bent walls (room outlines or separate walls), where a gap is a straight line between two points of the arc
  walls = cutNear(walls, gaps);

  const doorInfo = {};
  for (const d of arr(house.door_info)) if (d.entity) doorInfo[d.entity] = { name: d.name || R.name(d.entity), timeout: d.timeout };

  /* ---------- furniture ---------- */
  const shiftF = f => {
    const o = { ...f, type: String(f.type || 'box').toLowerCase() };
    for (const k of ['x', 'x0', 'x1']) if (o[k] != null) o[k] = sx(o[k]);
    for (const k of ['z', 'z0', 'z1']) if (o[k] != null) o[k] = sz(o[k]);
    if (o.from) { o.x0 = sx(o.from[0]); o.z0 = sz(o.from[1]); }
    if (o.to) { o.x1 = sx(o.to[0]); o.z1 = sz(o.to[1]); }
    for (const k of ['hole', 'landing']) if (Array.isArray(o[k]) && o[k].length === 4) o[k] = [sx(o[k][0]), sz(o[k][1]), sx(o[k][2]), sz(o[k][3])]; // stairs: its own stairwell hole, a landing at its foot
    // centre + size → extents for the extent-based pieces
    if (['sofa', 'block', 'stairs', 'counter', 'path', 'planter', 'bench', 'picnic', 'shed'].includes(o.type) && o.x0 == null && o.x != null) { o.x0 = o.x - num(o.w, 1) / 2; o.x1 = o.x + num(o.w, 1) / 2; o.z0 = o.z - num(o.d, 1) / 2; o.z1 = o.z + num(o.d, 1) / 2; }
    // stairs: `reverse: true` climbs toward -x / -z; `from` past `to` along the climb means the same (the extents are put in order)
    if (o.type === 'stairs') {
      const ax = (o.axis || 'x') === 'x'; o.reverse = o.reverse === true || o.reverse === 'true';
      if (o.x0 != null && o.x1 != null && o.x1 < o.x0) { [o.x0, o.x1] = [o.x1, o.x0]; if (ax) o.reverse = !o.reverse; }
      if (o.z0 != null && o.z1 != null && o.z1 < o.z0) { [o.z0, o.z1] = [o.z1, o.z0]; if (!ax) o.reverse = !o.reverse; }
    }
    if (!o.room) { const px = o.x ?? ((o.x0 + o.x1) / 2), pz = o.z ?? ((o.z0 + o.z1) / 2); o.room = roomAt(px, pz, f.level != null ? lvOf(f.level) : null); }
    for (const k of ['color', 'cushion', 'pillow', 'top', 'leg', 'frame', 'duvet', 'headboard', 'seat', 'emissive', 'shade', 'handle', 'phone_color', 'rod', 'roof', 'door', 'trunk']) if (o[k] != null) o[k] = toColor(o[k], undefined);
    o.entities = furnEntities(f);
    // a charger plug's power sensor, from the plug's own device when it is not given
    if (o.plug && !o.power) o.power = R.powerOf(o.plug);
    return o;
  };
  // `src` says where a piece is in the config (so the 3D view can move it): {house: i} or {room: room index, i}
  let furniture = arr(house.furniture).map((f, i) => ({ ...shiftF(f), src: { house: i } }));
  for (const r of rooms) {
    if (Array.isArray(r.furniture)) furniture.push(...r.furniture.map((f, i) => ({ ...shiftF({ room: r.id, ...f }), src: r.ci != null ? { room: r.ci, i } : null })));
    else if ((auto || r.auto || house.auto_furniture) && r.furniture !== false) furniture.push(...autoFurniture(r));
    // a garage with no furniture of its own still gets its car (or two), unless a car is already placed in it
    else if (r.garage && r.furniture !== false && !furniture.some(f => f.room === r.id && f.type === 'car')) furniture.push(...autoFurniture(r));
    // stairs: rooms marked `stairs`, or named "Stairs" / "Staircase", get a flight of stairs
    if (r.furniture !== false && r.stairs !== false && (r.stairs || /stair/.test(roomWords(r.name))) && !furniture.some(f => f.room === r.id && f.type === 'stairs')) furniture.push(stairsFor(r));
  }
  // a flight going down needs a hole in the floor: the room's floor leaves out the stairwell
  const minus = ([a, b, c, d], [p, q, u, v]) => {
    if (u <= a || p >= c || v <= b || q >= d) return [[a, b, c, d]];
    const out = [], qq = Math.max(b, q), vv = Math.min(d, v);
    if (q > b) out.push([a, b, c, q]); if (v < d) out.push([a, v, c, d]);
    if (p > a) out.push([a, qq, p, vv]); if (u < c) out.push([u, qq, c, vv]);
    return out.filter(([x1, z1, x2, z2]) => x2 - x1 > 0.02 && z2 - z1 > 0.02);
  };
  // stairs and the floors: with several floors, stairs not set by hand go up from the lowest floor, down from the top
  // one, and both ways in between. With one floor (a flat in a building) they go both ways.
  const lvRoom = Object.fromEntries(rooms.map(r => [r.id, r.level]));
  for (const f of furniture) {
    if (f.type !== 'stairs' || !f.byFloors || levelIds.length < 2) continue;
    const l = lvRoom[f.room] ?? lvOf(f.level);
    f.mode = l <= levelIds[0] ? 'up' : l >= levelIds[levelIds.length - 1] ? 'down' : 'split';
  }
  for (const f of furniture) {
    if (f.type !== 'stairs' || !['down', 'split'].includes(f.mode) || !f.room || f.hole === false) continue;
    const r = rooms.find(x => x.id === f.room); if (!r) continue;
    const x0 = num(f.x0, 0), z0 = num(f.z0, 0), x1 = num(f.x1, 2), z1 = num(f.z1, 1), alongX = (f.axis || 'x') === 'x';
    // split: the second half across the flight goes down
    const well = Array.isArray(f.hole) ? f.hole : f.mode === 'down' ? [x0, z0, x1, z1] : alongX ? [x0, (z0 + z1) / 2, x1, z1] : [(x0 + x1) / 2, z0, x1, z1];
    if (r.poly) (r.holes ||= []).push(well); // an outline: the 3D view cuts the hole out of it
    else r.floorRects = (r.floorRects || r.rects).flatMap(q => minus(q, well));
    f.well = well;
  }
  // Two sofas at a right angle whose ends overlap make one corner (L-shaped) sofa: the one along x keeps the corner
  // seat, the other stops at its edge, neither has an arm at the joint, and the corner gets a back on the outer side.
  const sofas = furniture.filter(f => f.type === 'sofa' && f.x0 != null && f.z0 != null);
  const ext = f => [Math.min(f.x0, f.x1), Math.min(f.z0, f.z1), Math.max(f.x0, f.x1), Math.max(f.z0, f.z1)];
  const dropArm = (f, end) => { const a = f.arms || 'both'; f.arms = a === 'both' ? (end === 'start' ? 'end' : 'start') : a === end ? 'none' : a; };
  for (const A of sofas) for (const B of sofas) {
    if (A === B || A.room !== B.room || A.lJoin || B.lJoin) continue;
    const ah = ['n', 's'].includes(A.back || 'n'), bh = ['n', 's'].includes(B.back || 'n'); if (!ah || bh) continue; // A along x, B along z
    const a = ext(A), b = ext(B), ox0 = Math.max(a[0], b[0]), oz0 = Math.max(a[1], b[1]), ox1 = Math.min(a[2], b[2]), oz1 = Math.min(a[3], b[3]);
    if (ox1 - ox0 < 0.05 || oz1 - oz0 < 0.05) continue; // they don't overlap
    const aEnd = (ox0 + ox1) / 2 < (a[0] + a[2]) / 2 ? 'start' : 'end', bTop = (oz0 + oz1) / 2 < (b[1] + b[3]) / 2;
    dropArm(A, aEnd); dropArm(B, bTop ? 'start' : 'end');
    // B stops where A's seat ends (on the side away from A's back)
    if (bTop) { B.z0 = Math.min(a[3], b[3] - 0.3); B.z1 = b[3]; } else { B.z1 = Math.max(a[1], b[1] + 0.3); B.z0 = b[1]; }
    // A ends exactly at B's outer side (shortened if it ran past B, lengthened if it stopped inside it): a square corner
    B.x0 = b[0]; B.x1 = b[2]; A.z0 = a[1]; A.z1 = a[3];
    if (aEnd === 'end') { A.x0 = a[0]; A.x1 = b[2]; } else { A.x0 = b[0]; A.x1 = a[2]; }
    // the corner's outer side gets a back when B's back is on that side
    if ((aEnd === 'start' && (B.back || 'n') === 'w') || (aEnd === 'end' && B.back === 'e')) A.cornerBack = aEnd;
    A.lJoin = B.lJoin = true;
  }
  // Two counters (or cabinets) at a right angle whose ends overlap make one corner counter: the one along x keeps the
  // corner, the other starts at its edge, so their tops don't overlap. Counters of a different height or level stay apart.
  const blocks = furniture.filter(f => ['block', 'counter'].includes(f.type) && f.x0 != null && f.z0 != null);
  for (const A of blocks) for (const B of blocks) {
    if (A === B || A.room !== B.room || B.cJoin) continue;
    if (Math.abs(num(A.h, 0.9) - num(B.h, 0.9)) > 0.02 || Math.abs(num(A.y, 0) - num(B.y, 0)) > 0.02) continue;
    const a = ext(A), b = ext(B); if (a[2] - a[0] < a[3] - a[1] || b[2] - b[0] >= b[3] - b[1]) continue; // A along x, B along z
    const ox0 = Math.max(a[0], b[0]), oz0 = Math.max(a[1], b[1]), ox1 = Math.min(a[2], b[2]), oz1 = Math.min(a[3], b[3]);
    if (ox1 - ox0 < 0.05 || oz1 - oz0 < 0.05) continue;
    const bTop = (oz0 + oz1) / 2 < (b[1] + b[3]) / 2, aEnd = (ox0 + ox1) / 2 < (a[0] + a[2]) / 2 ? 'start' : 'end';
    if (bTop) { B.z0 = Math.min(a[3], b[3] - 0.1); B.z1 = b[3]; } else { B.z1 = Math.max(a[1], b[1] + 0.1); B.z0 = b[1]; }
    B.x0 = b[0]; B.x1 = b[2]; B.cJoin = true;
    if (aEnd === 'end') { A.x0 = a[0]; A.x1 = b[2]; } else { A.x0 = b[0]; A.x1 = a[2]; } // a square corner: A ends at B's outer side
  }
  // every piece gets its index (the 3D view and the popup refer to it), its floor and its linked entities
  const lvOfRoom = Object.fromEntries(rooms.map(r => [r.id, r.level]));
  // a flight of stairs stays within the wall height (a cut-away house has low walls)
  const wallH = num(house.wall_height, 1.35);
  for (const f of furniture) if (f.type === 'stairs' && f.rise == null) f.rise = Math.min(0.13, (wallH * 0.92) / num(f.steps, 10));
  // AC pieces: a room with one has no automatic unit; one with no entity works with its room's climate entity
  for (const f of furniture) if (f.type === 'ac') {
    const r = rooms.find(x => x.id === f.room); if (r) delete r.ac;
    if (!furnEntities(f).length && r?.climate) f.entities = [r.climate];
  }
  // a plant put in a raised bed (no `y` of its own) sits on the bed's fill
  for (const f of furniture) if (f.type === 'plant' && f.y == null) { const b = furniture.find(p => p.type === 'planter' && p.room === f.room && f.x >= Math.min(p.x0, p.x1) && f.x <= Math.max(p.x0, p.x1) && f.z >= Math.min(p.z0, p.z1) && f.z <= Math.max(p.z0, p.z1)); if (b) f.y = num(b.h, 0.45) - 0.05; }
  furniture.forEach((f, i) => { f.idx = i; f.level = f.room ? lvOfRoom[f.room] ?? lvOf(f.level) : lvOf(f.level); if (!Array.isArray(f.entities)) f.entities = furnEntities(f); });
  for (const r of rooms) r.furnEnts = furniture.filter(f => f.room === r.id).flatMap(f => f.entities);
  // where each light goes (exact points shifted like the rest of the plan); hanging lights go over the room's tables
  for (const r of rooms) {
    const lp = r.lightPlace ? Object.fromEntries(Object.entries(r.lightPlace).map(([k, v]) => { const pts = placePts(v); return [k, pts ? pts.map(([x, z]) => [sx(x), sz(z)]) : v]; })) : {};
    r.places = lightPlaces(r.lights, { ...r.lightFx, ...r.lightStyle }, lp, r.rects, r.poly, tableSpots(furniture.filter(f => f.room === r.id)));
  }
  // TV backlight: a room light set as the TV's backlight (light_fx: tv) glows around the room's TV piece, unless the
  // glow is placed by hand (tv_glow). Same place, size and facing as the TV (coordinates are shifted already).
  for (const r of rooms) {
    if (r.tvGlow || !r.lightFx || !Object.values(r.lightFx).includes('tv')) continue;
    const tv = furniture.find(f => f.room === r.id && f.type === 'tv'); if (!tv) continue;
    r.tvGlow = { x: num(tv.x, 0), z: num(tv.z, 0), y: num(tv.y, 0.6), w: num(tv.w, 1.6), h: num(tv.h, 0.9), facing: tv.facing || 'n', auto: true };
  }
  // lock badges float in 3D with their name above them (`name`, else the lock's name; `label: false` hides it); `i` is
  // the badge's place in the config, so the 3D view can rename it
  const badges = arr(house.lock_badges).map((b, i) => ({ lock: b.lock || b.entity, x: sx(b.x), z: sz(b.z), y: num(b.y, 1.0), axis: b.axis || 'z', level: lvOf(b.level), name: b.name || null, label: b.label !== false, i })).filter(b => b.lock);

  /* ---------- entity map ---------- */
  const P = cfg.panels || {};
  const panel = k => P[k] !== false;
  const sec = typeof P.security === 'object' ? P.security : {};
  // A panel with several fields: pick any of them yourself and only what you picked shows — the fields you left empty
  // stay empty instead of being found on their own. Pick none and they are all found as before.
  const given = (o, keys) => !!o && typeof o === 'object' && keys.some(k => o[k] != null && o[k] !== '' && !(Array.isArray(o[k]) && !o[k].length));
  const secOwn = given(sec, ['alarm', 'locks', 'doors', 'cameras', 'entrances']);
  const persons = P.people === false ? [] : cfg.persons ? arr(cfg.persons).filter(p => typeof p === 'string') : allOf('person');
  // phone panel per person: the mobile_app device behind one of the person's trackers, and what `people` sets for the
  // person: {name, tracker, battery, charging, location, ringer, wifi, entities: [...], buttons: [...]} (each one given
  // wins over what is found; `false` hides that row)
  const phones = {}, people = cfg.people && typeof cfg.people === 'object' ? cfg.people : {};
  for (const p of persons) {
    const o = people[p] && typeof people[p] === 'object' ? people[p] : {};
    // pick any of the phone's rows yourself and only what you picked shows (nothing else is found); pick none and
    // they are all found on the person's phone
    const own = ['tracker', 'battery', 'charging', 'location', 'ringer', 'wifi'].some(k => o[k]);
    const trk = own ? o.tracker || null : arr(states[p]?.attributes?.device_trackers).find(t => R.platform(t) === 'mobile_app');
    if (!trk && !Object.keys(o).length) continue;
    const on = (pred) => (trk ? R.sameDevice(trk, pred)[0] || null : null);
    const pick = (k, found) => (own ? o[k] || null : o[k] === false ? null : found);
    phones[p] = {
      name: o.name || (trk && (R.devs[R.ents[trk]?.device_id]?.name_by_user || R.devs[R.ents[trk]?.device_id]?.name || R.name(trk))) || R.name(p), tracker: trk || null,
      battery: pick('battery', on(e => /battery_level$/.test(e))), charging: pick('charging', on(e => /is_charging$/.test(e) || (e.startsWith('binary_sensor.') && R.dc(e) === 'battery_charging'))),
      location: pick('location', on(e => /geocoded_location$/.test(e))), ringer: pick('ringer', on(e => /ringer_mode$/.test(e))), wifi: pick('wifi', on(e => /wi_fi_connection$|wifi_connection$/.test(e))),
      entities: arr(o.entities).filter(e => typeof e === 'string'),
      buttons: arr(o.buttons).map(b => (typeof b === 'string' ? { entity: b } : b)).filter(b => typeof b?.entity === 'string')
        .map(b => [b.entity, b.name || null, b.icon || states[b.entity]?.attributes?.icon || null]), // no icon: the card picks one from the name
    };
  }
  const roomOfEntity = id => rooms.find(r => r.climate === id || r.lights.includes(id) || r.locks.includes(id))?.id || null;
  const climates = arr(P.climate?.entities).length ? arr(P.climate.entities) : allOf('climate');
  const acs = climates.map(id => ({
    id, name: R.name(id), room: roomOfEntity(id),
    power: R.powerOf(id),
  }));
  // locks: `entity_id` or {entity, name, kind, icon}. The kind (what is locked) picks the icon: door, sliding door, gate,
  // garage, window, safe, car, locker, else a padlock. Not given: guessed from the lock's id and name.
  const LOCK_ICON = { door: 'mdi:door-closed', sliding: 'mdi:door-sliding', gate: 'mdi:gate', garage: 'mdi:garage', window: 'mdi:window-closed-variant', safe: 'mdi:safe', car: 'mdi:car', locker: 'mdi:locker', padlock: null };
  const lockKind = (id, name) => { const t = `${id} ${name}`.toLowerCase(); return /garage/.test(t) ? 'garage' : /sliding|patio/.test(t) ? 'sliding' : /gate/.test(t) ? 'gate' : /window/.test(t) ? 'window' : /safe\b|vault/.test(t) ? 'safe' : /\bcar\b|vehicle|tesla/.test(t) ? 'car' : /locker|cabinet|drawer|box/.test(t) ? 'locker' : /door|front|back|entr|deadbolt|porch|main/.test(t) ? 'door' : 'padlock'; };
  const lockList = (sec.locks ? arr(sec.locks) : secOwn ? [] : allOf('lock')).map(l => (typeof l === 'string' ? { entity: l } : l)).filter(l => l?.entity || l?.id).map(l => {
    const id = l.entity || l.id, name = l.name || R.name(id), kind = LOCK_ICON[l.kind] !== undefined ? l.kind : lockKind(id, name);
    // a plain padlock unless you ask for what it locks (`kind`) or an icon of your own
    return { id, name, kind, icon: l.icon || (l.kind ? LOCK_ICON[l.kind] : null) || null };
  });
  // entrances next to the locks: gates, garage doors, barriers, shutters. A cover opens / closes itself; a relay
  // (switch / button / script) is pulsed and an optional `sensor` says whether it is open. Not given: every cover that is a
  // garage door or a gate. The older single `gate: {relay, sensor, name}` is kept as one of them.
  const ENT_ICON = { garage: ['mdi:garage', 'mdi:garage-open'], gate: ['mdi:gate', 'mdi:gate-open'], door: ['mdi:door-closed', 'mdi:door-open'], shutter: ['mdi:window-shutter', 'mdi:window-shutter-open'], barrier: ['mdi:boom-gate', 'mdi:boom-gate-up'] };
  const kindOf = (id, name) => { const t = `${R.dc(id) || ''} ${id} ${name}`.toLowerCase(); return /garage/.test(t) ? 'garage' : /barrier|boom/.test(t) ? 'barrier' : /shutter|rolling|blind/.test(t) ? 'shutter' : /gate/.test(t) ? 'gate' : /door/.test(t) ? 'door' : 'gate'; };
  const entranceList = [...(sec.entrances !== undefined ? arr(sec.entrances) : P.security === false || secOwn ? [] : allOf('cover', id => ['garage', 'gate'].includes(R.dc(id)))), ...(sec.gate?.relay ? [{ entity: sec.gate.relay, sensor: sec.gate.sensor, name: sec.gate.name || 'Gate', kind: 'gate' }] : [])]
    .map(e => (typeof e === 'string' ? { entity: e } : e)).filter(e => e?.entity || e?.id).map(e => {
      const id = e.entity || e.id, name = e.name || R.name(id), kind = e.kind || e.type || kindOf(e.sensor || id, name);
      const own = !e.kind && !e.type && states[id]?.attributes?.icon; // an icon set on the entity in Home Assistant
      // `sensor`: one or more entities that tell open / closed (contact sensor, Frigate state classification, …): the
      // first one with a clear reading wins; `open_states` / `closed_states`: words of your own for a text sensor
      const sensors = arr(e.sensor).concat(arr(e.sensor_2)).filter(x => typeof x === 'string' && x.includes('.'));
      return { id, name, cfgName: e.name || null, sensor: sensors[0] || null, sensors, openWords: arr(e.open_states).map(x => String(x).toLowerCase()), closedWords: arr(e.closed_states).map(x => String(x).toLowerCase()), kind, icons: e.icon ? [e.icon, e.icon] : own ? [own, own] : ENT_ICON[kind] || ENT_ICON.gate, cover: id.startsWith('cover.') };
    });
  const doorList = (sec.doors ? arr(sec.doors) : secOwn ? [] : allOf('binary_sensor', id => ['door', 'garage_door'].includes(R.dc(id)))).slice(0, 24)
    .map(d => typeof d === 'string' ? { id: d, name: R.name(d) } : { id: d.entity || d.id, name: d.name || R.name(d.entity || d.id), open: d.open_state });
  const camList = (P.security === false ? [] : sec.cameras ? arr(sec.cameras) : secOwn ? [] : allOf('camera')).map(c => { // Security off: its cameras too
    const id = typeof c === 'string' ? c : c.entity || c.id;
    const obj = id.split('.')[1].replace(/_(rtsp|stream|main|sub|high|low)$/, '');
    const ex = s => states[`binary_sensor.${obj}_${s}`] ? `binary_sensor.${obj}_${s}` : null;
    const face = c.face || (states[`sensor.${obj}_last_recognized_face`] ? `sensor.${obj}_last_recognized_face` : null); // Frigate face recognition
    return { id, name: (typeof c === 'object' && c.name) || R.name(id), person: c.person || ex('person_occupancy'), car: c.car || ex('car_occupancy'), motion: c.motion || ex('motion'), face, faceSet: !!c.face, plate: c.plate, door: c.door, relay: c.relay };
  });

  // Proxmox VE (custom integration "proxmoxve"): the first node
  // Proxmox VE: every node (sensor.node_<name>_cpu_used); Proxmox's own first, then any other
  const nodeIds = Object.keys(states).map(id => id.match(/^sensor\.node_(.+)_cpu_used$/)).filter(Boolean);
  const pveNodes = [...new Set([...nodeIds.filter(m => R.platform(m[0]) === 'proxmoxve'), ...nodeIds].map(m => m[1]))];
  const pveNode = (P.homelab?.node && pveNodes.includes(P.homelab.node) ? P.homelab.node : pveNodes[0]) || null;
  // Home Lab: every sensor is found from the node's name, or picked in the card editor (panels.homelab: cpu, memory, disk,
  // swap, temperature, containers, vms, updates). auto_guests (on by default): every container / VM is listed, pinned ones
  // first; off: only the pinned ones.
  const HL = P.homelab || {}, node = (suf) => (pveNode ? `${suf[0]}.node_${pveNode}_${suf[1]}` : null);
  const lab = pveNode || ['cpu', 'memory', 'disk', 'swap', 'containers', 'vms', 'updates'].some(k => HL[k]) ? {
    node: pveNode || null, status: node(['binary_sensor', 'status']),
    cpu: HL.cpu || node(['sensor', 'cpu_used']), mem: HL.memory || node(['sensor', 'memory_used_percentage']),
    disk: HL.disk || node(['sensor', 'disk_used_percentage']), cts: HL.containers || node(['sensor', 'containers_running']),
    vms: HL.vms || node(['sensor', 'virtual_machines_running']), updates: HL.updates || node(['sensor', 'total_updates']),
    swap: HL.swap || node(['sensor', 'swap_used_percentage']), swapUsed: node(['sensor', 'swap_used']),
    swapTotal: node(['sensor', 'swap_total']), update: node(['update', 'software_update']), temp: HL.temperature || null,
    guests: arr(HL.pinned).map(g => typeof g === 'string' ? [g, null, null] : [g.key, g.name, g.icon]),
    order: arr(HL.order).map(String), // guest order set by dragging the rows (Proxmox ids)
    auto: HL.auto_guests !== false,
    nodes: pveNodes,
  } : { guests: [], order: [], auto: true, nodes: [] };
  // the other nodes' gauges (the Home Lab card switches between nodes; picked sensors are the first node's only)
  if (lab.nodes.length > 1) lab.byNode = Object.fromEntries(pveNodes.map(n => {
    const nd = suf => `${suf[0]}.node_${n}_${suf[1]}`;
    return [n, n === pveNode ? null : { node: n, status: nd(['binary_sensor', 'status']), cpu: nd(['sensor', 'cpu_used']), mem: nd(['sensor', 'memory_used_percentage']),
      disk: nd(['sensor', 'disk_used_percentage']), cts: nd(['sensor', 'containers_running']), vms: nd(['sensor', 'virtual_machines_running']),
      updates: nd(['sensor', 'total_updates']), swap: nd(['sensor', 'swap_used_percentage']), swapUsed: nd(['sensor', 'swap_used']),
      swapTotal: nd(['sensor', 'swap_total']), update: nd(['update', 'software_update']), temp: null }];
  }).filter(([, v]) => v));

  // media server: Jellyfin / Plex / Sonarr / Radarr / qBittorrent are found by their integration
  const plat = (p, re) => R.ofPlatform(p, re)[0] || null;
  // the instances of an integration: its entities grouped by config entry (two Radarr servers, two qBittorrents…)
  const instances = p => {
    const by = new Map();
    for (const id of R.ofPlatform(p)) { const k = R.ents[id]?.config_entry_id || '-'; if (!by.has(k)) by.set(k, new Set()); by.get(k).add(id); }
    return [...by.values()];
  };
  // fields for each instance: the first instance's are the main ones, the others go under `more`
  const perInstance = (p, make) => {
    const list = instances(p).map(ids => make((re) => [...ids].find(id => re.test(id)) || null));
    const first = list.length ? list[0] : make(() => null);
    return { ...first, more: list.slice(1) };
  };
  const MS = P.media_server || {};
  // Jellyfin: `integration` jellyfin (the official integration only) or hybrid ("Jellyfin + JellyHA": playing on the TV
  // through the official integration, everything else on the Media Server card — Now Watching, the clients, the
  // Shows / Movies library — from JellyHA). Not set: the official one when it is installed, else hybrid. The older
  // `jellyha` setting means hybrid. Playing always uses the official integration: kind / view say where the rest comes from.
  function jfIntegration() {
    const has = p => R.ofPlatform(p, /^(media_player|sensor)\./).length > 0;
    const want = ['hybrid', 'jellyha'].includes(MS.integration) ? 'hybrid' : MS.integration === 'jellyfin' ? 'jellyfin'
      : has('jellyfin') || !has('jellyha') ? 'jellyfin' : 'hybrid';
    // the "N clients" count next to Now Watching: clients_sensor when picked, else Jellyfin's active clients
    // (sensor.jellyfin_active_clients) or, with Jellyfin + JellyHA, JellyHA's active sessions (sensor.jellyha_active_sessions)
    const playClients = plat('jellyfin', /_active_clients$/), own = MS.clients_sensor || null;
    return want === 'hybrid'
      ? { kind: 'hybrid', view: 'jellyha', clients: own || plat('jellyha', /_active_sessions$/), playClients, tv: MS.jellyfin_tv || null }
      : { kind: 'jellyfin', view: 'jellyfin', clients: own || playClients, playClients, tv: MS.jellyfin_tv || null };
  }
  // the "Found from" switches in the editor: panels.media_server.jellyfin / sonarr / radarr / qbittorrent: false hides
  // that part of the Media Server card (its entities are left out)
  const off = (o, k) => (MS[k] === false ? Object.fromEntries(Object.keys(o).map(x => [x, x === 'more' ? [] : null])) : o);
  const mserver = {
    // the Shows / Movies numbers on the Library tiles (panels.media_server.library_count): total — everything in Sonarr /
    // Radarr (unreleased ones too); library — only what the media server has (Jellyfin / JellyHA / Plex); both — "in library / total"
    count: ['library', 'both'].includes(MS.library_count) ? MS.library_count : 'total',
    jellyfin: MS.jellyfin === false ? { kind: 'off', view: null, clients: null, playClients: null, tv: MS.jellyfin_tv || null, off: true } : jfIntegration(),
    sonarr: off(perInstance('sonarr', f => ({ upcoming: f(/_upcoming$/), wanted: f(/_wanted$/), queue: f(/^sensor\..*_queue$/), shows: f(/_shows$/), disk: f(/_disk_space/), cal: f(/^calendar\./) })), 'sonarr'),
    radarr: off(perInstance('radarr', f => ({ movies: f(/_movies$/), queue: f(/^sensor\..*_queue$/), health: f(/^binary_sensor\..*_health$/), disk: f(/_disk_space/), cal: f(/^calendar\./) })), 'radarr'),
    // Plex (the official integration): Now Watching from its client players, Shows / Movies counts from its library
    // sensors (library_type show / movie; they are off by default in Home Assistant)
    plex: (() => {
      if (MS.plex === false) return { off: true, shows: [], movies: [] };
      const sens = R.ofPlatform('plex', /^sensor\./), lt = id => R.states[id]?.attributes?.library_type;
      const libs = sens.filter(id => lt(id) || /_library_/.test(id));
      return { off: !R.ofPlatform('plex').length,
        shows: libs.filter(id => lt(id) === 'show' || (!lt(id) && /_(tv|shows?|series)$/.test(id))),
        movies: libs.filter(id => lt(id) === 'movie' || (!lt(id) && /_(movies?|films?)$/.test(id))) };
    })(),
    qbt: off(perInstance('qbittorrent', f => ({
      down: f(/_download_speed$/), up: f(/_upload_speed$/), status: f(/_status$/), conn: f(/_connection_status$/),
      active: f(/_active_torrents$/), all: f(/_all_torrents$/), errored: f(/_errored_torrents$/), ratio: f(/_global_ratio$/),
      alt: f(/^switch\..*_alternative_speed$/),
    })), 'qbittorrent'),
  };
  const hasMS = !!((!mserver.plex.off) || (!mserver.jellyfin.off && (mserver.jellyfin.clients || R.ofPlatform(mserver.jellyfin.view, /^media_player\./).length || R.ofPlatform('jellyfin', /^media_player\./).length)) || mserver.sonarr.upcoming || mserver.radarr.movies || mserver.qbt.down);

  // solar forecast (Forecast.Solar)
  const fs = re => ((P.energy || {}).solar_forecast === false ? null : plat('forecast_solar', re)); // off in the editor: hidden
  const forecast = { today: fs(/energy_production_today$/), remaining: fs(/energy_production_today_remaining$/), tomorrow: fs(/energy_production_tomorrow$/), peak: fs(/power_highest_peak_time_today$/) };

  const media = P.media || {};
  const tvPlayer = media.player || (given(media, ['speakers']) ? null : first('media_player', id => R.dc(id) === 'tv')) || null;
  const W2 = P.water || {};
  const IR = P.irrigation || {};
  const irrGiven = IR.zones ?? IR.valves;
  const irrZones = (irrGiven !== undefined ? arr(irrGiven) : P.irrigation === false || given(IR, ['interval', 'weekday', 'tomorrow', 'next', 'notification', 'time']) ? [] : allOf('valve').map(entity => ({ entity, auto: true })))
    .map(z => (typeof z === 'string' ? { entity: z } : z)).filter(z => z?.entity);
  const CAR = P.car && typeof P.car === 'object' ? P.car : {};
  // The car (Car tab): `panels.car`. Its entities are found on the car's device — `device`, else the device of the
  // battery / range / lock / tracker picked, else (unless `auto: false`) a device that has an odometer or a range and
  // a lock or a tracker. What is picked wins over what is found. `model` (car.js CAR_MODELS, or "auto": from the
  // device's own name) draws the picture; `image` / `cabin_image` put a photo of your own in its place.
  function carEntities() {
    const off = P.car === false, given = k => CAR[k] || null;
    const devOf = id => (id ? R.ents[id]?.device_id : null);
    const byDev = {};
    for (const id of Object.keys(states)) { const d = R.ents[id]?.device_id; if (d) (byDev[d] ||= []).push(id); }
    const look = d => (byDev[d] || []).filter(id => !R.ents[id]?.hidden).map(id => ({ id, dc: R.dc(id), text: `${R.name(id)} ${R.ents[id]?.translation_key || ''} ${R.ents[id]?.original_name || ''}` }));
    let dev = off ? null : CAR.device || ['battery', 'range', 'lock', 'location', 'odometer', 'climate', 'fuel'].map(k => devOf(CAR[k])).find(Boolean) || null;
    if (!dev && !off && CAR.auto !== false) {
      dev = Object.keys(byDev).filter(d => byDev[d].some(id => /^sensor\..*(odometer|mileage|range)/.test(id))).find(d => { const f = carFind(look(d)); return (f.odometer || (f.range && f.battery)) && (f.lock || f.location); }) || null;
    }
    const F = dev && CAR.auto !== false ? carFind(look(dev)) : {};
    const pick = (k, fk = k) => (off ? null : given(k) || F[fk] || null);
    const D = dev ? R.devs[dev] || {} : {};
    const key = CAR.model && CAR.model !== 'auto' ? CAR.model : guessModel(D.manufacturer, D.model, D.name_by_user, D.name, CAR.name);
    const M = carModel(key);
    const hex = c => (Array.isArray(c) ? '#' + c.map(v => Number(v).toString(16).padStart(2, '0')).join('') : typeof c === 'string' && /^#?[0-9a-f]{6}$/i.test(c) ? (c[0] === '#' ? c : '#' + c) : null);
    const RHD = ['GB', 'IE', 'CY', 'MT', 'JP', 'AU', 'NZ', 'ZA', 'IN', 'PK', 'BD', 'LK', 'MY', 'SG', 'TH', 'ID', 'HK', 'MO', 'KE', 'UG', 'TZ', 'ZM', 'ZW', 'BW', 'NA', 'MZ', 'JM', 'TT', 'BS', 'BB', 'GY', 'SR', 'BN', 'NP', 'BT', 'MU', 'FJ', 'PG', 'MV'];
    const seat = (h, k) => pick(`seat_${h}_${k}`);
    const tire = c => (off ? null : CAR[`tire_${c}`] || F.tires?.[c] || null);
    const E2 = {
      device: dev, model: M, modelKey: M?.key || null, image: given('image'), cabinImage: given('cabin_image'),
      name: CAR.name || (M ? M.model && M.brand ? `${M.brand} ${M.model}` : M.model : null) || D.name_by_user || D.name || null,
      brand: CAR.brand || M?.brand || D.manufacturer || '', kind: CAR.kind || carKind(M),
      color: hex(CAR.color) || M?.color || null, capacity: Number(CAR.capacity) > 0 ? Number(CAR.capacity) : null,
      rhd: CAR.drive === 'right' || (CAR.drive !== 'left' && RHD.includes(String(hass?.config?.country || '').toUpperCase())),
      // charging: the state (a sensor, else the switch that starts it), its controls
      charging: pick('charging') || pick('charge_switch'), chargeSwitch: pick('charge_switch'), chargeStart: pick('charge_start'), chargeStop: pick('charge_stop'),
      chargeLimit: pick('charge_limit'), chargeCurrent: pick('charge_current'),
      battery12: pick('battery_12v'), service: pick('service'), software: pick('software'), fuel: pick('fuel'), fuelRange: pick('fuel_range'),
      power: pick('power'), time: pick('time'), perCharge: given('energy_per_charge'), costCharge: given('cost_per_charge'),
      month: given('energy_month'), costMonth: given('cost_month'), year: given('energy_year'), costYear: given('cost_year'), parking: pick('status'),
      battery: pick('battery'), range: pick('range'), odometer: pick('odometer'), lock: pick('lock'), location: pick('location'),
      inside: pick('inside_temp'), outside: pick('outside_temp'), pm25: pick('pm25'), sunroof: pick('sunroof'), powerState: pick('power_state'), sentry: pick('sentry'),
      tires: { fl: tire('fl'), fr: tire('fr'), rl: tire('rl'), rr: tire('rr') },
      doors: off ? [] : arr(CAR.doors).length ? arr(CAR.doors) : F.doors || [],
      windows: pick('windows'), windowsOpen: pick('windows_open'), boot: pick('boot'), frunk: pick('frunk'), port: pick('charge_port'), plugged: pick('plugged'),
      flash: pick('flash'), horn: pick('horn'), climate: pick('climate'), ac: pick('ac'), freshAir: pick('fresh_air'), steering: pick('steering_heat'),
      batteryHeat: pick('battery_heat'), defrost: pick('defrost'), defrostRear: pick('defrost_rear'),
      seats: { heat: { driver: seat('heat', 'driver'), passenger: seat('heat', 'passenger'), rear_left: seat('heat', 'rear_left'), rear_center: seat('heat', 'rear_center'), rear_right: seat('heat', 'rear_right') },
        vent: { driver: seat('vent', 'driver'), passenger: seat('vent', 'passenger') } },
      port_side: CAR.charge_port_side === 'left' || (CAR.charge_port_side !== 'right' && /tesla/i.test(M?.brand || '')) ? 'rl' : 'rr',
    };
    return E2;
  }
  // Music (Media tab): `panels.music.players`; not given, the speakers and music services Home Assistant has (Music
  // Assistant's players only, when it is installed: it wraps the others), never a TV or a Jellyfin / Plex player
  const MU = P.music && typeof P.music === 'object' ? P.music : {};
  const musicPlayers = (() => {
    if (P.music === false) return [];
    if (arr(MU.players).length) return arr(MU.players).filter(id => typeof id === 'string' && id.startsWith('media_player.'));
    const MUSIC = /^(music_assistant|mass|spotify|sonos|squeezebox|linkplay|bluesound|heos|yamaha_musiccast|bose|soundtouch|mpd|volumio|snapcast|forked_daapd|owntone|ytube_music_player|alexa_media|frontier_silicon|openhome|arcam_fmj|denonavr|onkyo|russound_rio|naim|wiim|cambridge_audio|bang_olufsen|devialet|apple_tv|cast|dlna_dmr|pandora|slimproto)$/;
    const all = Object.keys(states).filter(id => id.startsWith('media_player.') && R.visible(id) && R.dc(id) !== 'tv' && id !== tvPlayer);
    const ma = all.filter(id => /^(music_assistant|mass)$/.test(R.platform(id) || ''));
    if (ma.length) return [...ma, ...all.filter(id => R.platform(id) === 'spotify')];
    // a Cast device counts only as a speaker (a Chromecast on a TV is a TV); apple_tv only for HomePods
    return all.filter(id => { const pl = R.platform(id) || ''; if (pl === 'cast') return R.dc(id) === 'speaker'; if (pl === 'apple_tv') return /homepod/i.test(R.name(id)); return MUSIC.test(pl) || R.dc(id) === 'speaker'; });
  })();
  const EN = P.energy || {};
  const AT = P.attention || {};
  const TL = typeof P.timeline === 'object' && P.timeline ? P.timeline : {};
  const CAL = typeof P.calendar === 'object' && P.calendar ? P.calendar : {};

  // one row of the Devices panel: the device's name and kind (phone, tablet, watch, laptop…), charging, where it is
  function batDevice(d) {
    const id = d.battery, dev = R.devs[R.ents[id]?.device_id];
    const ch = d.charging || d.charging_state ? null : R.sameDevice(id, e => /is_charging$|battery_state$|charger_type$/.test(e) || (e.startsWith('binary_sensor.') && R.dc(e) === 'battery_charging'))[0];
    // a name given on this dashboard (rename sheet of the Devices panel) is kept on the battery sensor and wins
    const renamed = hass?._raw && hass._raw.states?.[id] && states[id] !== hass._raw.states[id];
    const dn = d.name || (renamed ? R.name(id) : null) || dev?.name_by_user || dev?.name || R.name(id).replace(/\s*battery( level)?$/i, '');
    const kind = `${dn} ${dev?.model || ''}`.toLowerCase();
    const icon = d.icon || (/watch/.test(kind) ? 'mdi:watch' : /pad|tab/.test(kind) ? 'mdi:tablet' : /mac|book|laptop|pc\b/.test(kind) ? 'mdi:laptop' : /lock/.test(kind) ? 'mdi:lock' : /remote/.test(kind) ? 'mdi:remote' : R.platform(id) === 'mobile_app' || /phone|pixel|galaxy/.test(kind) ? 'mdi:cellphone' : 'mdi:battery');
    return { name: dn, icon, bat: id, chg: d.charging || (ch && ch.startsWith('binary_sensor.') ? ch : undefined), chgState: d.charging_state || (ch && ch.startsWith('sensor.') ? ch : undefined), trk: d.tracker || R.sameDevice(id, e => e.startsWith('device_tracker.'))[0] };
  }
  const E = {
    weather: cfg.weather || first('weather'), sun: 'sun.sun',
    persons, phones,
    alarm: sec.alarm || (secOwn ? null : first('alarm_control_panel')),
    locks: lockList,
    entrances: entranceList,
    gate: sec.gate ? { name: sec.gate.name || 'Gate', relay: sec.gate.relay, sensor: sec.gate.sensor } : { name: 'Gate', relay: null, sensor: null },
    doors: doorList,
    doorsView: ['both', 'timeline', 'list'].includes(sec.doors_view) ? sec.doors_view : 'both',
    doorsHours: [6, 12, 18, 24].includes(Number(sec.doors_hours)) ? Number(sec.doors_hours) : 24, // how far back the timeline goes
    doorsTimeline: sec.doors_timeline === 'aligned' ? 'aligned' : 'fill', // the bars: fill each row, or one scale with hour labels // the Doors block: timeline that opens into the list, or one of them
    acs,
    // Online / offline timeline (System tab): which devices, how far back, the layout, and short drops left out
    timeline: {
      hours: [6, 12, 24, 48, 72, 168].includes(Number(TL.hours)) ? Number(TL.hours) : 24,
      // the layout: two sides (always), one column, or auto (two sides, one column on phones)
      layout: ['list', 'auto'].includes(TL.layout) ? TL.layout : 'split', minOffline: Math.max(0, num(TL.min_offline, 30)), max: Math.min(200, Math.max(5, num(TL.max_events, 40))),
      devices: arr(TL.devices), excludeDevices: arr(TL.exclude_devices), show: ['offline', 'online'].includes(TL.show) ? TL.show : 'both',
      integrations: arr(TL.integrations), integrationsOnly: TL.integrations_only === true, // every device of these integrations (instead of the Needs Attention list: integrations_only)
      zigbee: TL.zigbee !== false, tunnels: TL.tunnels !== false, // Zigbee devices (every kind) and Cloudflare tunnels: in by default
      devicePulse: TL.device_pulse !== false, // Device Pulse (ping) sensors: in by default; offline while the pings fail
      ignore: (Array.isArray(TL.ignore_windows) ? TL.ignore_windows : String(TL.ignore_windows || '').split(/[,;\n]+/)).map(x => String(x).trim()).filter(Boolean), // "03:00-03:30"
      // the stability ranking: under the timeline folded to a few rows (default), in full under / above it, its own tab, alone, or off
      ranking: ['collapsed', 'below', 'above', 'tabs', 'only', 'off'].includes(TL.ranking) ? TL.ranking : 'collapsed',
      rankingSort: TL.ranking_sort === 'downtime' ? 'downtime' : 'drops',
      // rows shown before Show all (0: every one): 3 by default when folded (collapsed / above), every one otherwise
      rankingRows: Math.min(200, Math.max(0, Math.round(num(TL.ranking_rows, ['collapsed', 'above'].includes(TL.ranking ?? 'collapsed') ? 3 : 0)))),
      foldEvents: Math.min(200, Math.max(0, Math.round(num(TL.fold_events, 0)))), // timeline: events shown before Show more (0: every one, up to max)
    },
    alerts: {
      unavailDomains: arr(AT.unavailable_domains || ['light', 'switch', 'lock', 'climate', 'cover', 'fan']),
      unavailPlatforms: arr(AT.unavailable_integrations), excludeDevices: arr(AT.exclude_devices), excludeEntities: arr(AT.exclude_entities),
      batteryMax: num(AT.battery_threshold, 15), batteryExcludeDevices: arr(AT.battery_exclude_devices), batteryExclude: arr(AT.battery_exclude),
      batteryExtra: AT.battery_extra || {}, rssiMin: num(AT.wifi_threshold, -75), tunnels: AT.tunnels !== false,
    },
    ehist: { gridIn: null, gridOut: null, solar: null, devices: arr(EN.devices).map(d => [d.entity, d.name, d.icon || 'mdi:flash', d.color || '#38bdf8', d.max_kwh_per_hour]) },
    energy: {
      grid: EN.grid_power || null, solar: EN.solar_power || null, current: EN.current || null,
      // Month / Year: from Home Assistant's Energy statistics (energy_dashboard_totals, on by default), else the picked sensors
      monthly: EN.energy_dashboard_totals === false ? EN.month_sensor || null : null, yearly: EN.energy_dashboard_totals === false ? EN.year_sensor || null : null,
      stored: EN.stored_sensor || null,
      consumers: arr(EN.consumers).map(c => [c.entity, c.name || R.name(c.entity), c.icon || 'mdi:flash']),
      extra: arr(EN.extra).map(c => (typeof c === 'string' ? { entity: c } : c || {})).filter(c => c.entity).map(c => ({ id: c.entity, name: c.name || R.name(c.entity), icon: c.icon || 'mdi:flash' })), // entity_id or {entity, name, icon}
      exclude: arr(EN.exclude),
    },
    // pumps: `entity_id` or {entity, name, power, timer, show, presses}; their power sensor is found on the same device
    // when not given. show: what a running pump shows — power (default), time (how long it has been on) or both;
    // presses: 1 or 2 (default) taps to turn it on (turning off is always one tap).
    // entities: anything else for the Water card (valves, flow and pressure sensors, …)
    // trend_hours: how many hours of the tank level the trend pill (rate and time left) is worked out from: 2, 6 (default), 12 or 24
    water: {
      tank: W2.tank || null, trendHours: [2, 6, 12, 24].includes(Number(W2.trend_hours)) ? Number(W2.trend_hours) : 6, quality: W2.quality || null, temp: W2.temperature || null,
      pumps: arr(W2.pumps).map(p => (typeof p === 'string' ? { entity: p } : p)).filter(p => p?.entity).map(p => ({ id: p.entity, name: p.name || R.name(p.entity), power: p.power || R.powerOf(p.entity), info: p.info || p.timer || null,
        show: ['power', 'time', 'both'].includes(p.show) ? p.show : 'power', confirm: p.presses != null ? Number(p.presses) !== 1 : p.confirm !== false })),
      entities: arr(W2.entities).map(e => (typeof e === 'string' ? { id: e } : { id: e.entity || e.id, name: e.name, icon: e.icon })).filter(e => e.id),
    },
    car: carEntities(),
    cameras: camList,
    media: {
      tv: tvPlayer, shield: null, echoes: arr(media.speakers),
      ytTimer: media.watch_timer || null, ytLimit: media.watch_limit || null, ytSelect: media.limit_select || null,
      ytBlock: media.block_switch || null, ytForce: media.unblock_switch || null,
    },
    music: { players: musicPlayers },
    mserver,
    lab,
    // Zigbee (System tab): Zigbee2MQTT or ZHA; `panels.zigbee`: source, base_topic, views, alerts, lqi_min (zigbee.js)
    zigbee: zbConfig(P.zigbee),
    // Devices panel: battery level sensors (`entity_id`, or {battery, name, icon, charging, charging_state, tracker}); for
    // a plain id the device's name, its charging sensor and its location tracker are found on the same device
    devices: arr(P.devices?.entities || cfg.devices).filter(d => typeof d === 'string' || (d && typeof d.battery === 'string')).map(d => batDevice(typeof d === 'string' ? { battery: d } : d)),
    irrigation: {
      // zones: `entity_id` or {entity, name, duration}; `valves` is the same list. Not given: every valve entity.
      valves: irrZones.map((z, i) => [z.entity, z.name || (z.auto ? R.name(z.entity) : null) || R.name(z.entity) || `Zone ${i + 1}`]), durations: irrZones.map(z => z.duration || null),
      every: IR.interval || null, day: IR.weekday || null, tomorrow: IR.tomorrow || null, next: IR.next || null, notify: IR.notification || null, time: IR.time || null,
    },
    // modes on the Home tab: switches, helpers, scenes, scripts, automations; `entity_id` or {entity, name, icon}
    modes: P.modes === false ? [] : arr(cfg.modes).map(m => (typeof m === 'string' ? { entity: m } : m)).filter(m => typeof m?.entity === 'string' && m.entity.includes('.'))
      .map(m => [m.entity, m.name || null, m.icon || null, MODE_ICON[m.entity.split('.')[0]] || 'mdi:toggle-switch-outline']), // [id, own name, own icon, the domain's icon]
    face: sec.face || null,
    forecast,
    // Calendar & To-do (`panels.calendar`): the picked calendars (`entity_id` or {entity, name, color, icon}) and to-do
    // lists (`todo`, the same way), shown on their own tab; `mode` keeps only one of them (calendar / todo; both by
    // default), `view` is the view the tab opens on (month, week, day), `badge` the events that light the header badge
    // (tomorrow, today, both or off), `days` how many days ahead the badge and the At a glance tile look (today included),
    // and `home` the Today & tomorrow card on the Home tab (on unless false). Nothing picked: no tab.
    calendar: (() => {
      const mode = CAL_MODES.includes(CAL.mode) ? CAL.mode : 'both';
      const pick = (list, dom) => (P.calendar === false ? [] : arr(list)).map(c => (typeof c === 'string' ? { entity: c } : c)).filter(c => typeof c?.entity === 'string' && c.entity.startsWith(dom + '.'))
        .map((c, i) => ({ id: c.entity, name: c.name || R.name(c.entity), color: c.color || CAL_PALETTE[i % CAL_PALETTE.length], ownColor: !!c.color, icon: c.icon || null }));
      const cals = mode === 'todo' ? [] : pick(CAL.entities, 'calendar'), lists = mode === 'calendar' ? [] : pick(CAL.todo, 'todo');
      return { mode, cals, lists, cal: cals.length > 0, todo: lists.length > 0, view: CAL_VIEWS.includes(CAL.view) ? CAL.view : 'month',
        badge: CAL_BADGE.includes(CAL.badge) ? CAL.badge : 'both', days: Math.min(31, Math.max(1, Math.round(num(CAL.days, CAL_DAYS)))), home: CAL.home !== false };
    })(),
    tvLight: { light: P.tv_light?.light || null, selects: arr(P.tv_light?.selects).map(s => typeof s === 'string' ? [s, R.name(s), 'mdi:tune'] : [s.entity, s.name || R.name(s.entity), s.icon || 'mdi:tune']) },
  };
  if (!E.devices.length && (P.devices === undefined || P.devices === true || (typeof P.devices === 'object' && !arr(P.devices.entities).length))) {
    // phones / tablets / watches: battery level sensors of the Companion app
    E.devices = allOf('sensor', id => R.platform(id) === 'mobile_app' && /battery_level$/.test(id)).map(id => batDevice({ battery: id }));
  }

  /* ---------- which tabs have something to show ---------- */
  const has = {
    security: panel('security') && !!(E.alarm || E.locks.length || E.doors.length || E.cameras.length || E.gate.relay || E.entrances.length),
    climate: panel('climate') && !!(E.acs.length || rooms.some(r => r.temp)),
    energy: panel('energy'),
    water: !!(E.water.tank || E.water.pumps.length || E.water.entities.length || E.irrigation.valves.length),
    media: (panel('media') && !!(E.media.tv || E.tvLight.light)) || (panel('media_server') && hasMS) || E.music.players.length > 0,
    car: P.car !== false && !!(E.car.battery || E.car.fuel || E.car.lock || E.car.location || E.car.odometer || E.car.charging || E.car.climate),
    system: panel('system'),
  };

  return {
    E, rooms, walls, doors, doorInfo, furniture, badges, levels,
    plan: { W, D, CX: W / 2, CZ: D / 2 },
    // `roof`: in the plan's coordinates, shifted like everything else (the plan starts at 0, 0)
    roofs: roofsOf(house.roof).map(R => ({ ...R, at: R.at - (R.ridge === 'x' ? oz : ox), dormers: R.dormers.map(([a, b, c, d, ...h]) => [sx(a), sz(b), sx(c), sz(d), ...h]), skylights: R.skylights.map(([a, b, c, d]) => [sx(a), sz(b), sx(c), sz(d)]), pv: R.pv.map(([a, b, c, d]) => [sx(a), sz(b), sx(c), sz(d)]), ...(R.chimney ? { chimney: [sx(R.chimney[0]), sz(R.chimney[1])] } : {}) })),
    wallH: num(house.wall_height, 1.35),
    floorH: isNum(house.floor_height) ? Math.max(1.8, Number(house.floor_height)) : null,
    // `covers` (outside view): roller shutters and opening roof windows, each by its entity and a point near its window
    covers: arr(house.covers).filter(c => c && typeof c.entity === 'string' && Array.isArray(c.at) && c.at.slice(0, 2).every(isNum)).map(c => ({ entity: c.entity, at: [sx(c.at[0]), sz(c.at[1])], level: isNum(c.level) ? Number(c.level) : null, kind: c.kind === 'window' ? 'window' : 'shutter' })),
    // `props` (outside view): things that stand outside (a heat pump), `passages`: openings with no door (an archway)
    openRooms: arr(house.open_rooms).filter(g => Array.isArray(g)).map(g => g.map(String)), // rooms with no wall between: their light shows in each other's windows
    energy: (() => { const E = house.energy; if (!E || typeof E !== 'object') return null; const o = { ...E };
      for (const k of Object.keys(E)) if ((k === 'hub' || k.endsWith('_at')) && Array.isArray(E[k]) && isNum(E[k][0]) && isNum(E[k][1])) o[k] = [sx(E[k][0]), sz(E[k][1]), isNum(E[k][2]) ? Number(E[k][2]) : 0];
      for (const k of Object.keys(E)) if (k.endsWith('_via') && Array.isArray(E[k])) o[k] = E[k].filter(q => Array.isArray(q) && isNum(q[0]) && isNum(q[1])).map(q => [sx(q[0]), sz(q[1]), isNum(q[2]) ? Number(q[2]) : 0]);
      return o; })(),
    props: arr(house.props).filter(c => c && isNum(c.x) && isNum(c.z)).map(c => ({ ...c, x: sx(c.x), z: sz(c.z), ...(Array.isArray(c.to) ? { to: [sx(c.to[0]), sz(c.to[1])] } : {}) })),
    passages: arr(house.passages).filter(q => Array.isArray(q) && q.slice(0, 4).every(isNum)).map(q => ({ seg: [sx(q[0]), sz(q[1]), sx(q[2]), sz(q[3])], level: isNum(q[4]) ? Number(q[4]) : 0, h: isNum(q[5]) ? Number(q[5]) : 2.1 })),
    // `cameras` (outside view): a camera drawn on the wall, tap it for its picture
    cameras: arr(house.cameras).filter(c => c && isNum(c.x) && isNum(c.z)).map(c => ({ ...c, x: sx(c.x), z: sz(c.z), y: isNum(c.y) ? Number(c.y) : 2.4, kind: c.kind === 'doorbell' ? 'doorbell' : 'camera' })), // `floor_height` (outside view): floor to floor
    title: cfg.title || 'My Home', auto, has, hasMS,
    gltf: house.type === 'gltf' ? { url: house.url, scale: num(house.scale, 1), rotation: num(house.rotation, 0), offset: house.offset || [0, 0, 0], rooms: house.mesh_rooms || {} } : null,
    // the tab bar's order (`tab_order`: tab keys; the tabs it doesn't name keep their place after the named ones)
    tabOrder: arr(cfg.tab_order).filter(x => typeof x === 'string'),
    // the 3D view's mode buttons (`view_modes`; not set: all of them) and the order of the cards on each tab
    // (`card_order`: { tab: [card ids] }; cards it doesn't name keep their place after the named ones)
    headerChips: cfg.header_chips == null ? [...HEADER_CHIPS] : arr(cfg.header_chips).filter(c => HEADER_CHIPS.includes(c)),
    tabLabels: tabLabels(cfg.tab_labels), tabBadge: tabBadge(cfg.tab_badge),
    phoneBadges: cfg.phone_badges == null ? [...PHONE_BADGES_DEFAULT] : arr(cfg.phone_badges).filter(b => PHONE_BADGES.includes(b)),
    viewModes: cfg.view_modes == null ? [...VIEW_MODES] : arr(cfg.view_modes).filter(m => VIEW_MODES.includes(m)),
    cardOrder: cfg.card_order && typeof cfg.card_order === 'object' && !Array.isArray(cfg.card_order) ? cfg.card_order : {},
    startTab: cfg.start_tab || 'home',
  };
}

// move a furniture piece by dx, dz (metres; a piece drawn from → to moves both ends). Used by the editor and by the
// card when a piece is dragged in the 3D view.
export function movePiece(f, dx, dz) {
  const r2 = v => Math.round(v * 100) / 100, N = (v, d) => (v == null || v === '' || isNaN(Number(v)) ? d : Number(v));
  if (f.from && f.to) { f.from = [r2(f.from[0] + dx), r2(f.from[1] + dz)]; f.to = [r2(f.to[0] + dx), r2(f.to[1] + dz)]; }
  else { f.x = r2(N(f.x, 0) + dx); f.z = r2(N(f.z, 0) + dz); }
}

// Tank trend: % per hour from [time ms, level %] points (oldest first), fitted only over the latest run — since the last
// turn (a peak or a trough) — so a tank that filled earlier in the window and is now draining reads as draining.
// `tol`: how far (in level points) the level must move back before it counts as a turn (sensor noise). null: too little data.
export function tankRate(pts, tol = 1) {
  if (!pts || pts.length < 2) return null;
  const n = pts.length, last = pts[n - 1][1];
  let hi = n - 1, lo = n - 1, cut = 0;
  for (let i = n - 2; i >= 0; i--) {
    const v = pts[i][1];
    if (v > pts[hi][1]) hi = i;
    if (v < pts[lo][1]) lo = i;
    // a peak inside [i..end]: higher than both this older point and now → it rose to it, then fell
    if (pts[hi][1] - v > tol && pts[hi][1] - last > tol) { cut = hi; break; }
    // a trough inside: lower than both → it fell to it, then rose
    if (v - pts[lo][1] > tol && last - pts[lo][1] > tol) { cut = lo; break; }
  }
  const seg = pts.slice(cut);
  if (seg.length < 2) return null;
  const t0 = seg[0][0], xs = seg.map(p => (p[0] - t0) / 36e5), ys = seg.map(p => p[1]), m = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / m, my = ys.reduce((a, b) => a + b, 0) / m;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0), sxy = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
  return sxx > 0.01 ? sxy / sxx : null;
}
