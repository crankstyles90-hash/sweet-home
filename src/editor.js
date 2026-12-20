/*
 * Sweet Home — visual card editor.
 * Steps: Rooms → Tabs & panels → Look & access. The Rooms step has four modes on one floor plan:
 *   Shape      draw rooms (drag on the grid), move and resize their rectangles
 *   Devices    what each room shows: found from its Home Assistant area, plus anything you add
 *   Furniture  place, move, resize and turn pieces, and link them to entities
 *   Doors      animated doors, windows, open passages and lock badges
 * Undo / redo cover every change. Everything it writes is plain YAML, so anything the editor doesn't cover can still be
 * added in the code editor and is kept untouched.
 */
import { configEntities, brokenEntities } from './repairs.js';
import { CAR_MODELS } from './car.js';
import { xmasMode } from './christmas.js';
import { myViewOk, angleOk } from './myview.js';
import { t, setLang, isRTL } from './i18n.js';
import { ZB_VIEWS, ZB_ALERTS, ZB_LQI_MIN } from './zigbee.js';
import { kioskConfig, kioskStore, kioskPageEnv, kioskHidesAdmins, KIOSK_DEVICES, KIOSK_TOGGLE } from './kiosk.js';
import { movePiece, buildModel, registry, roomWords, roomIcon, discoverRoom, roleOf, SINGLE_ROLES, roomIdOf, garageOf, autoFurnitureConfig, wallsFromRooms, FURN_TYPES, furnEntities, arr, floorLevels, areaLevel, roomOutline, polyRects, polyArea, lightPlaces, GARDEN_FX, SURFACES, placesClash, placePts, roomBox as lightBox, zonePoint, zoneSpots, tableSpots, LIGHT_ZONES, POINT_KINDS, SPOT_GAP, inPoly, lineOf, extraWalls, cutNear, cleanConfig, VIEW_MODES, CARD_ORDER, HEADER_CHIPS, PHONE_BADGES, PHONE_BADGES_DEFAULT, tabLabels, tabBadge } from './model.js';

// a room's shape as the card sees it: its outline (from `points`, bends cut into pieces) or null, and its rectangles
const shapeOf = r => { const poly = roomOutline(r); return { poly, rects: poly ? polyRects(poly) : arr(r.rects).map(q => q.map(Number)) }; };
const hasShape = r => !!(roomOutline(r) || arr(r.rects).length);
// ready-made shapes for a room, fitted into its box (x0, z0, width, depth). A third number on a corner bends the edge
// that starts there (metres it bows out of the room).
const SHAPES = [['rect', 'Rectangle'], ['l', 'L shape'], ['t', 'T shape'], ['u', 'U shape'], ['cut', 'Cut corner'], ['bay', 'Bay window'], ['curve', 'Curved wall'], ['round', 'Round']];
// `roof` (sloped ceilings) as the editor's form shows it: dormers and skylights by where they are along the ridge and on
// which side of it (a: towards the top / left of the plan, b: the other side), skylights by the heights of their edges;
// and back again, as plan rectangles (pure)
export function roofForm(H, rooms) {
  const R0 = Array.isArray(H.roof) ? H.roof[0] : H.roof, lv = rooms.map(r => Number(r.level) || 0), top = lv.length ? Math.max(...lv) : 0;
  const box = roofBox(rooms, R0?.level ?? top), ridge = R0?.ridge === 'z' ? 'z' : 'x';
  if (!R0 || typeof R0 !== 'object') return { roof_on: false, roof_level: String(top), roof_ridge: 'x', roof_at: +(((box[1] + box[3]) / 2) || 4).toFixed(2), roof_height: 4.5, roof_pitch_a: 45, roof_pitch_b: 45, roof_dormers: [], roof_skylights: [], roof_pv: [], roof_pv_entity: '', roof_pv_peak: null, roof_chimney: null };
  const p = Array.isArray(R0.pitch) ? R0.pitch : [R0.pitch, R0.pitch], pa = Number(p[0]) || 45, pb = Number(p[1] ?? p[0]) || 45, at = Number(R0.at) || 0, Hh = Number(R0.height) || 4.5;
  const X = ridge === 'x', uv = q => (X ? [q[0], q[2], q[1], q[3]] : [q[1], q[3], q[0], q[2]]), r2 = n => Math.round(n * 100) / 100;
  const dormers = arr(R0.dormers).filter(Array.isArray).map(q => { const [u0, u1, v0, v1] = uv(q); return { from: r2(Math.min(u0, u1)), to: r2(Math.max(u0, u1)), side: Math.min(v0, v1) < at - 0.01 ? 'a' : 'b', ...(q[4] != null ? { height: Number(q[4]) } : {}) }; });
  const skylights = arr(R0.skylights).filter(Array.isArray).map(q => {
    const [u0, u1, v0, v1] = uv(q), a = Math.min(v0, v1) < at - 0.01, tan = Math.tan((a ? pa : pb) * Math.PI / 180), h = v => Hh - Math.abs(v - at) * tan;
    return { from: r2(Math.min(u0, u1)), to: r2(Math.max(u0, u1)), side: a ? 'a' : 'b', low: r2(Math.min(h(v0), h(v1))), high: r2(Math.max(h(v0), h(v1))) };
  });
  // PV fields by where they are along the ridge and how far from it they reach (plan metres, on either side)
  const pv = arr(R0.pv).filter(Array.isArray).map(q => { const [u0, u1, v0, v1] = uv(q), a = Math.min(v0, v1) < at - 0.01; return { from: r2(Math.min(u0, u1)), to: r2(Math.max(u0, u1)), side: a ? 'a' : 'b', near: r2(Math.max(0, a ? at - Math.max(v0, v1) : Math.min(v0, v1) - at)), far: r2(a ? at - Math.min(v0, v1) : Math.max(v0, v1) - at) }; });
  const ch = Array.isArray(R0.chimney) ? r2(X ? R0.chimney[0] : R0.chimney[1]) : null;
  return { roof_on: true, roof_level: String(Number(R0.level) || 0), roof_ridge: ridge, roof_at: at, roof_height: Hh, roof_pitch_a: pa, roof_pitch_b: pb, roof_dormers: dormers, roof_skylights: skylights, roof_pv: pv, roof_pv_entity: typeof R0.pv_entity === 'string' ? R0.pv_entity : '', roof_pv_peak: R0.pv_peak ?? null, roof_chimney: ch };
}
function roofBox(rooms, level) {
  const pts = rooms.filter(r => (Number(r.level) || 0) === level).flatMap(r => arr(r.rects).filter(Array.isArray).flatMap(q => [[q[0], q[1]], [q[2], q[3]]]));
  if (!pts.length) return [0, 0, 10, 8];
  const xs = pts.map(q => Number(q[0])), zs = pts.map(q => Number(q[1]));
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
}
export function roofFromForm(v, rooms) {
  if (!v.roof_on) return null;
  const level = Number(v.roof_level) || 0, X = v.roof_ridge !== 'z', at = Number(v.roof_at) || 0, Hh = Math.max(0.5, Number(v.roof_height) || 4.5);
  const pa = Math.min(80, Math.max(5, Number(v.roof_pitch_a) || 45)), pb = Math.min(80, Math.max(5, Number(v.roof_pitch_b) || 45)), b = roofBox(rooms, level);
  const [vmin, vmax] = X ? [b[1] - 1, b[3] + 1] : [b[0] - 1, b[2] + 1], r2 = n => Math.round(n * 100) / 100;
  const rect = (u0, u1, v0, v1) => (X ? [u0, v0, u1, v1] : [v0, u0, v1, u1]).map(r2);
  const num = n => n != null && n !== '' && isFinite(Number(n));
  const dormers = arr(v.roof_dormers).filter(d => d && num(d.from) && num(d.to) && Number(d.to) !== Number(d.from)).map(d => {
    const u0 = Math.min(+d.from, +d.to), u1 = Math.max(+d.from, +d.to), q = d.side === 'b' ? rect(u0, u1, at, vmax) : rect(u0, u1, vmin, at);
    return num(d.height) && Number(d.height) > 0 ? [...q, Number(d.height)] : q;
  });
  const skylights = arr(v.roof_skylights).filter(d => d && num(d.from) && num(d.to) && num(d.low) && num(d.high) && Number(d.to) !== Number(d.from)).map(d => {
    const s = d.side === 'b' ? 1 : -1, tan = Math.tan((s < 0 ? pa : pb) * Math.PI / 180), vAt = y => at + s * Math.max(0, (Hh - y) / tan);
    const lo = Math.min(+d.low, +d.high), hi = Math.max(+d.low, +d.high), va = vAt(lo), vb = vAt(hi);
    return rect(Math.min(+d.from, +d.to), Math.max(+d.from, +d.to), Math.min(va, vb), Math.max(va, vb));
  });
  const pv = arr(v.roof_pv).filter(d => d && num(d.from) && num(d.to) && num(d.far) && Number(d.to) !== Number(d.from)).map(d => {
    const s2 = d.side === 'b' ? 1 : -1, n = Math.max(0, Number(d.near) || 0), f = Math.max(n + 0.1, Number(d.far)), va = at + s2 * n, vb = at + s2 * f;
    return rect(Math.min(+d.from, +d.to), Math.max(+d.from, +d.to), Math.min(va, vb), Math.max(va, vb));
  });
  const ch = num(v.roof_chimney) ? (X ? [r2(+v.roof_chimney), r2(at)] : [r2(at), r2(+v.roof_chimney)]) : null;
  return { level, ridge: X ? 'x' : 'z', at: r2(at), height: r2(Hh), pitch: pa === pb ? pa : [pa, pb], ...(dormers.length ? { dormers } : {}), ...(skylights.length ? { skylights } : {}),
    ...(pv.length ? { pv } : {}), ...(v.roof_pv_entity ? { pv_entity: v.roof_pv_entity } : {}), ...(num(v.roof_pv_peak) && +v.roof_pv_peak > 0 ? { pv_peak: +v.roof_pv_peak } : {}), ...(ch ? { chimney: ch } : {}) };
}
function shapePoints(kind, x0, z0, w, d) {
  const R = v => Math.round(v * 100) / 100, P = (u, v) => [R(x0 + u * w), R(z0 + v * d)];
  const c = Math.min(w, d);
  switch (kind) {
    case 'l': return [P(0, 0), P(1, 0), P(1, 0.5), P(0.5, 0.5), P(0.5, 1), P(0, 1)];
    case 't': return [P(0, 0), P(1, 0), P(1, 0.45), P(0.67, 0.45), P(0.67, 1), P(0.33, 1), P(0.33, 0.45), P(0, 0.45)];
    case 'u': return [P(0, 0), P(0.33, 0), P(0.33, 0.5), P(0.67, 0.5), P(0.67, 0), P(1, 0), P(1, 1), P(0, 1)];
    case 'cut': return [P(0, 0), P(1, 0), [R(x0 + w), R(z0 + d - c * 0.35)], [R(x0 + w - c * 0.35), R(z0 + d)], P(0, 1)];
    case 'bay': { const o = R(Math.min(0.9, d * 0.25)), s = w * 0.12; return [P(0, 0), P(1, 0), P(1, 1), P(0.7, 1), [R(x0 + w * 0.7 - s), R(z0 + d + o)], [R(x0 + w * 0.3 + s), R(z0 + d + o)], P(0.3, 1), P(0, 1)]; }
    case 'curve': return [P(0, 0), P(1, 0), [...P(1, 1), R(c * 0.3)], P(0, 1)];
    case 'round': { const r = c / 2, cx = x0 + w / 2, cz = z0 + d / 2; return [[R(cx - r), R(cz), R(r)], [R(cx + r), R(cz), R(r)]]; }
    default: return null;
  }
}
// the box a room takes (outline or rectangles)
const roomBox = r => { const { poly, rects } = shapeOf(r), xs = [], zs = []; for (const [x, z] of poly || []) { xs.push(x); zs.push(z); } for (const q of rects) { xs.push(q[0], q[2]); zs.push(q[1], q[3]); } return xs.length ? [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] : null; };
const WALL_TYPES = [['wall', 'Wall'], ['half', 'Half wall'], ['glass', 'Glass'], ['fence', 'Fence'], ['trellis', 'Trellis fence']];

const STEPS = [['rooms', 'Rooms', 'mdi:floor-plan'], ['panels', 'Tabs & panels', 'mdi:view-dashboard-outline'], ['look', 'Look & access', 'mdi:palette-outline']];
const MODES = [['shape', 'Shape', 'mdi:vector-square'], ['entities', 'Devices', 'mdi:lightbulb-group-outline'], ['furniture', 'Furniture', 'mdi:sofa-outline'], ['doors', 'Doors & windows', 'mdi:door']];
const PANELS = [ // in the order of the tabs they are on (PANEL_TAB)
  ['modes', 'Modes', 'One-tap buttons on the Home tab: guests, holiday, scenes, scripts'],
  ['people', 'People', 'Who shows at the top, and each person’s phone panel (long press their picture)'],
  ['calendar', 'Calendar & To-do', 'Calendars (bin collection, family…) and to-do lists on their own tab, with a badge in the header and tiles in At a glance'],
  ['security', 'Security', 'Alarm, locks, doors and cameras'],
  ['climate', 'Climate', 'Air conditioners, temperatures'],
  ['energy', 'Energy', 'Live power, history (from HA’s Energy settings)'],
  ['car', 'Car', 'Your car on its own tab: its picture (pick the model), lock, tyres, location, climate, seats, charging and since the last charge'],
  ['water', 'Water', 'Tank and pumps'],
  ['irrigation', 'Irrigation', 'Valves and schedule'],
  ['media', 'Media', 'TV, speakers, screen-time limits'],
  ['music', 'Music', 'Music players: Music Assistant, Spotify, Sonos, speakers (found on their own)'],
  ['tv_light', 'TV light', 'The TV backlight and its mode / effect selectors'],
  ['media_server', 'Media Server', 'Jellyfin, Plex, Sonarr, Radarr, qBittorrent'],
  ['attention', 'Needs Attention', 'Unavailable devices, low batteries, repairs, updates'],
  ['timeline', 'Online / offline timeline', 'When devices went offline and came back'],
  ['zigbee', 'Zigbee', 'Zigbee2MQTT or ZHA: offline devices, weak signal, last seen'],
  ['homelab', 'Home Lab', 'Proxmox VE node and guests'],
  ['devices', 'Devices', 'Batteries of phones, tablets, watches and other devices'],
];
// Panels step: the tab each panel's cards are on (the panels are grouped under their tab, in the tab bar's order)
const PANEL_TAB = { modes: 'home', people: 'home', calendar: 'calendar', security: 'security', climate: 'climate', energy: 'energy', car: 'car', water: 'water', irrigation: 'water',
  media: 'media', music: 'media', tv_light: 'media', media_server: 'media', attention: 'system', timeline: 'system', zigbee: 'system', homelab: 'system', devices: 'system' };
// the tabs, in their usual order (Look → First tab, Panels → Tab order)
const TAB_KEYS = [['home', 'Home', 'mdi:home-modern'], ['calendar', 'Calendar & To-do', 'mdi:calendar-month'], ['security', 'Security', 'mdi:shield-home'], ['climate', 'Climate', 'mdi:air-conditioner'],
  ['energy', 'Energy', 'mdi:lightning-bolt'], ['car', 'Car', 'mdi:car-electric'], ['water', 'Water & Garden', 'mdi:water'], ['media', 'Media', 'mdi:television-play'], ['system', 'System', 'mdi:server']];
// the cards' names (Tabs & panels → Card order, Access → Lock whole cards)
const CARD_NAMES = { glance: 'At a glance', agenda: 'Today & tomorrow', calendar: 'Calendar', todo: 'To-do', modes: 'Modes', security: 'Security', cams: 'Cameras', climate: 'Climate', energy: 'Energy', car: 'Charging', vehicle: 'Car', cartrip: 'Since last charge', music: 'Music', ehist: 'Energy history', water: 'Water',
  irrigation: 'Irrigation', media: 'Media', mserver: 'Media Server', tvlight: 'TV light', alerts: 'Needs Attention', devlog: 'Online / offline timeline', zigbee: 'Zigbee', zblist: 'Zigbee Devices', zbmap: 'Zigbee Network', lab: 'Home Lab', devices: 'Devices' };
// View only → Lock whole cards: each tab's cards, the Home tab's 3D view first ('stage': the 3D house and the rooms' pop-ups)
const LOCK_CARDS = () => TAB_KEYS.flatMap(([tab, tabName]) => (tab === 'home' ? ['stage', ...CARD_ORDER.home] : CARD_ORDER[tab] || [tab]).map(c => {
  const n = c === 'stage' ? '3D house and rooms' : CARD_NAMES[c] || c; return [c, n === tabName ? n : `${t(tabName)} · ${t(n)}`];
}));
// room settings that hold entities, as the Entities mode shows them: [YAML key, title, key in the discovered set, icon]
const ROLES = [
  ['lights', 'Lights', 'lights', 'mdi:lightbulb-group'], ['climate', 'Air conditioner / thermostat', 'climate', 'mdi:air-conditioner'],
  ['temperature', 'Temperature', 'temp', 'mdi:thermometer'], ['humidity', 'Humidity', 'hum', 'mdi:water-percent'],
  ['motion', 'Motion & presence', 'motion', 'mdi:motion-sensor'], ['doors', 'Doors', 'doors', 'mdi:door'], ['locks', 'Locks', 'locks', 'mdi:lock'],
  ['plugs', 'Plugs', 'plugs', 'mdi:power-socket-eu'], ['fan', 'Fan', 'fan', 'mdi:fan'], ['media', 'TV / media player', 'media', 'mdi:television'],
  ['entities', 'Other', 'entities', 'mdi:dots-horizontal-circle-outline'],
];
const LIGHT_FX = [['', 'Ceiling light'], ['pendant', 'Hanging light'], ['spots', 'Spots'], ['strip', 'LED strip'], ['tv', 'TV backlight'], ['pedestal', 'Garden pedestal'], ['wall', 'Wall lantern'], ['uplight', 'In-ground uplight']];
// entities worth offering in the "not in any room" list
const USEFUL = id => {
  const d = id.split('.')[0];
  return ['light', 'switch', 'fan', 'cover', 'climate', 'lock', 'media_player', 'script', 'scene', 'vacuum', 'valve', 'humidifier', 'input_boolean', 'button', 'camera'].includes(d) || d === 'sensor' || d === 'binary_sensor';
};
// furniture: defaults for a new piece, the colour key, and the fields of its form
const NEW_PIECE = {
  bed: { width: 1.4, length: 2, head: 'n' }, sofa: { w: 2, d: 0.9, back: 'n' }, table: { w: 1.2, d: 0.8 }, chair: { face: 'n' },
  tv: { w: 1.4, h: 0.8, y: 0.6, facing: 's' }, lamp: { h: 1.5 }, fan: { radius: 0.6 }, marker: { y: 0.9 }, plant: { size: 0.8 },
  rug: { w: 2, d: 1.4 }, toilet: { w: 0.4, d: 0.65, facing: 's' }, sink: { w: 0.8, d: 0.5, h: 0.85, facing: 's' }, shower: { w: 0.9, d: 0.9, facing: 's' },
  bathtub: { w: 1.7, d: 0.75, facing: 's' }, washer: { w: 0.6, d: 0.6, h: 0.85, facing: 's' }, towel: { w: 0.5, d: 0.08, y: 0.4, facing: 's' }, ac: { facing: 's', style: 'wall' }, charger: { y: 0.75 }, nightstand: { w: 0.5, d: 0.4, h: 0.55, facing: 's' }, box: { w: 0.8, d: 0.5, h: 0.9 }, block: { w: 2, d: 0.6, h: 0.9 }, vacuum: {},
  car: { facing: 'n', color: '#2563eb' }, tree: { size: 1 }, sprinkler: { radius: 2 },
  hedge: { _span: [1, 0.2], h: 0.9 }, pool: { _span: [1.5, 1] },
  // garden pieces
  path: { w: 1, d: 3, surface: 'stone' }, planter: { w: 2, d: 0.8, h: 0.45, fill: 'bark' }, bench: { w: 1.6, d: 0.6, back: 'n' }, picnic: { w: 1.6, d: 1.8 },
  shed: { w: 2, d: 1.2, h: 2, facing: 's' }, bbq: {},
  // pieces given by corners: [half width, half depth] around the tap
  stairs: { _span: [1, 0.5], axis: 'x', steps: 8 }, blinds: { _span: [0.6, 0] }, curtain: { _span: [0.8, 0] },
};
const PALETTE = ['bed', 'sofa', 'table', 'chair', 'tv', 'ac', 'lamp', 'fan', 'blinds', 'curtain', 'vacuum', 'marker', 'plant', 'rug', 'nightstand', 'charger', 'toilet', 'sink', 'shower', 'bathtub', 'towel', 'washer', 'box', 'block', 'stairs', 'car', 'tree', 'hedge', 'pool', 'sprinkler', 'path', 'planter', 'bench', 'picnic', 'shed', 'bbq'];
const COLOR_KEY = { table: 'top', bed: 'duvet', lamp: 'shade', fan: 'blade', blinds: 'shade', curtain: 'color' };
// pieces made of several parts: a colour for each of the other parts too, with the colour the 3D view uses by default
const PART_COLORS = {
  sofa: [['cushion', 'Seat cushions', '#64748b'], ['pillow', 'Pillows', '#e2e8f0']],
  bed: [['frame', 'Frame', '#7c5a3c'], ['headboard', 'Headboard', '#e8dcc8'], ['pillow', 'Pillows', '#ffffff']],
  table: [['leg', 'Legs', '#b7a684']], sink: [['top', 'Countertop', '#f8fafc']], nightstand: [['top', 'Top', '#7c5a3c'], ['handle', 'Handles', '#d4b483']], chair: [['seat', 'Seat', '#334155']],
  curtain: [['rod', 'Rod', '#6b7280']], shed: [['roof', 'Roof', '#3f3f46'], ['door', 'Door', '#614a37']],
};
const DIRS = ['n', 'e', 's', 'w'];
// Security: what a gate / entrance is (its icon), and what a lock locks ('': found from its name)
const ENTRANCE_KINDS = [['', 'Automatic (from its name)'], ['gate', 'Gate'], ['garage', 'Garage door'], ['barrier', 'Barrier'], ['shutter', 'Shutter'], ['door', 'Door']];
// Needs Attention: the domains whose unavailable entities are listed (the default when none are picked)
const UNAVAIL_DEFAULT = ['light', 'switch', 'lock', 'climate', 'cover', 'fan'];
const UNAVAIL_DOMAINS = [...UNAVAIL_DEFAULT, 'media_player', 'camera', 'sensor', 'binary_sensor', 'vacuum', 'valve', 'humidifier', 'water_heater', 'alarm_control_panel', 'device_tracker', 'number', 'select', 'button'];
const LOCK_KINDS = [['', 'Automatic (from its name)'], ['padlock', 'Padlock'], ['door', 'Door'], ['sliding', 'Sliding door'], ['gate', 'Gate'], ['garage', 'Garage door'], ['window', 'Window'], ['safe', 'Safe'], ['car', 'Car'], ['locker', 'Locker']];
// pieces with a front (`facing`) and a size given as w (x) × d (z): a quarter turn swaps the two
const FRONTED = ['toilet', 'sink', 'shower', 'bathtub', 'washer', 'towel'];
const DIR_OPTS = [['n', 'North (up)'], ['e', 'East (right)'], ['s', 'South (down)'], ['w', 'West (left)']];
// option lists are translated when a form is drawn
const trOpts = schema => schema.map(x => (x.schema ? { ...x, schema: trOpts(x.schema) } : x.selector?.select ? { ...x, selector: { select: { ...x.selector.select, options: x.selector.select.options.map(o => ({ ...o, label: t(o.label) })) } } } : x));
const num = (o, step = 0.05, min = 0, max = 10, unit = 'm') => ({ number: { min, max, step, mode: 'box', unit_of_measurement: unit } });
const sel = opts => ({ select: { mode: 'dropdown', options: opts.map(([value, label]) => ({ value, label })) } });
// kiosk mode: what is hidden from someone
const KIOSK_SEL = sel([['none', 'Show everything'], ['header', 'Hide the top bar'], ['sidebar', 'Hide the sidebar'], ['both', 'Hide the top bar and the sidebar']]);
const PIECE_FIELDS = {
  toilet: [['facing', sel(DIR_OPTS)]], sink: [['w', num()], ['d', num()], ['h', num()], ['facing', sel(DIR_OPTS)]], shower: [['w', num()], ['d', num()], ['facing', sel(DIR_OPTS)]],
  bathtub: [['w', num()], ['d', num()], ['facing', sel(DIR_OPTS)]], washer: [['w', num()], ['d', num()], ['h', num()], ['facing', sel(DIR_OPTS)]], towel: [['w', num()], ['y', num()], ['facing', sel(DIR_OPTS)]],
  ac: [['style', sel([['wall', 'Wall split'], ['cassette', 'Ceiling cassette'], ['floor', 'Floor standing']])], ['facing', sel(DIR_OPTS)]],
  box: [['w', num()], ['d', num()], ['h', num()], ['y', num()]], nightstand: [['w', num()], ['d', num()], ['h', num()], ['facing', sel(DIR_OPTS)], ['drawers', num(0, 1, 1, 4, '')], ['lamp', { boolean: {} }], ['plug', { entity: { filter: { domain: ['switch', 'input_boolean'] } } }], ['power', { entity: { filter: { domain: 'sensor' } } }]], charger: [['y', num()], ['plug', { entity: { filter: { domain: ['switch', 'input_boolean'] } } }], ['power', { entity: { filter: { domain: 'sensor' } } }], ['charging_w', num(0, 0.5, 0, 50, 'W')]], block: [['h', num()], ['y', num()], ['opacity', num(0, 0.05, 0.1, 1, '')]], rug: [['w', num()], ['d', num()]],
  table: [['w', num()], ['d', num()], ['h', num()]], chair: [['face', sel(DIR_OPTS)]],
  sofa: [['back', sel(DIR_OPTS)], ['arms', sel([['both', 'Both'], ['start', 'Start'], ['end', 'End'], ['none', 'None']])]],
  bed: [['width', num()], ['length', num()], ['head', sel(DIR_OPTS)]], plant: [['kind', sel([['pot', 'Pot plant'], ['palm', 'Palm (fan palm)'], ['banana', 'Banana'], ['fern', 'Fern'], ['shrub', 'Shrub'], ['grass', 'Ornamental grass']])], ['size', num(0, 0.1, 0.2, 3, '×')], ['stems', num(0, 1, 1, 7, '')], ['y', num()]],
  // garden pieces
  path: [['surface', sel(SURFACES.map(([v, l]) => [v, l]))], ['w', num()], ['d', num()]], planter: [['fill', sel(SURFACES.map(([v, l]) => [v, l]))], ['h', num()], ['edge', num(0, 0.01, 0.02, 0.4)], ['w', num()], ['d', num()]],
  bench: [['back', sel([...DIR_OPTS, ['none', 'No back']])], ['w', num()], ['d', num()], ['h', num()]], picnic: [['w', num()], ['d', num()]], shed: [['facing', sel(DIR_OPTS)], ['w', num()], ['d', num()], ['h', num()]],
  tv: [['w', num()], ['h', num()], ['y', num()], ['facing', sel(DIR_OPTS)]], lamp: [['h', num()], ['size', num(0, 0.1, 0.3, 3, '×')]],
  fan: [['radius', num()], ['y', num()]], marker: [['y', num()]], blinds: [['y', num()], ['h', num()]], curtain: [['side', sel([['both', 'Both sides'], ['start', 'One panel, from the start'], ['end', 'One panel, from the end']])], ['y', num()], ['h', num()], ['inset', num(0, 0.01, 0, 0.5)]],
  car: [['facing', sel(DIR_OPTS)], ['length', num()], ['width', num()]], vacuum: [['facing', sel(DIR_OPTS)]], tree: [['size', num(0, 0.1, 0.3, 4, '×')]], hedge: [['h', num()]], sprinkler: [['radius', num()]], cylinder: [['radius', num()], ['h', num()], ['y', num()]], ball: [['radius', num()], ['y', num()]],
  stairs: [['axis', sel([['x', 'Along x'], ['z', 'Along z']])], ['reverse', { boolean: {} }], ['mode', sel([['up', 'Up'], ['down', 'Down'], ['split', 'Split']])], ['steps', num(0, 1, 2, 30, '')]],
};
const ENTITY_FILTER = { ac: { domain: 'climate' }, sink: { domain: ['light', 'switch'] }, towel: { domain: ['switch', 'climate', 'input_boolean'] },
  washer: { domain: ['switch', 'sensor', 'binary_sensor', 'input_boolean'] }, shower: { domain: ['switch', 'sensor', 'binary_sensor', 'water_heater', 'input_boolean'] }, lamp: { domain: 'light' }, nightstand: { domain: ['light', 'switch', 'sensor', 'binary_sensor', 'media_player'] }, fan: { domain: 'fan' }, tv: { domain: 'media_player' }, blinds: { domain: 'cover' }, curtain: { domain: 'cover' }, vacuum: { domain: 'vacuum' },
  car: { domain: ['binary_sensor', 'device_tracker', 'person', 'sensor', 'input_boolean'] }, sprinkler: { domain: ['valve', 'switch', 'input_boolean'] } };
const ENT_LABEL = { sink: 'Mirror light (the mirror glows while it is on)', washer: 'Plug, power sensor or status (the drum turns while it runs)',
  shower: 'Water heater, switch or humidity sensor (steam while it is on, or above 70 %)', towel: 'Switch (the rails glow warm while it is on)' };
const PIECE_LABELS = { w: 'Width', surface: 'Surface', fill: 'Filled with', edge: 'Border thickness', plug: 'Phone charger plug (the phone shows while it charges)', power: 'Charger power sensor (found from the plug when empty)', charging_w: 'Charging above', drawers: 'Drawers', lamp: 'Table lamp on top', trunk: 'Trunk colour', d: 'Depth', h: 'Height', y: 'Height above the floor', width: 'Width', length: 'Length', head: 'Head of the bed', back: 'Back side', arms: 'Arms', face: 'Faces', facing: 'Front faces', size: 'Size', radius: 'Radius', axis: 'Direction', mode: 'Mode', steps: 'Steps', side: 'Curtain panels', inset: 'Distance from the wall', reverse: 'Climbs the other way' };

// garden pieces. Clearer labels for their fields and main colour; the palette of an outdoor room starts with them
const GARDEN_LABELS = { planter: { h: 'Height', edge: 'Border thickness', fill: 'Filled with' }, bench: { h: 'Seat height', back: 'Back side' }, shed: { facing: 'Door faces', h: 'Wall height' },
  plant: { kind: 'Kind of plant', stems: 'Stems (more than 1: a clump, palms)', y: 'Raised by (empty: sits on a raised bed by itself)' }, path: { surface: 'Surface' } };
const MAIN_LABEL = { sofa: 'Colour (frame and back)', planter: 'Border colour', bench: 'Timber colour', picnic: 'Timber colour', shed: 'Wall colour', plant: 'Leaf colour' };
const GARDEN_PAL = ['path', 'planter', 'plant', 'tree', 'hedge', 'bench', 'picnic', 'shed', 'bbq', 'pool', 'sprinkler', 'lamp', 'table', 'chair'];
const clone = o => JSON.parse(JSON.stringify(o || {}));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = v => Math.round(v * 100) / 100;
const N = (v, d) => (v == null || v === '' || isNaN(Number(v)) ? d : Number(v));
const COLORS = ['#2dd4bf', '#60a5fa', '#f472b6', '#fbbf24', '#a78bfa', '#34d399', '#fb923c', '#f87171', '#38bdf8', '#c084fc'];
const hex2rgb = h => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '')); if (!m) return undefined; const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const rgb2hex = a => (Array.isArray(a) ? '#' + a.map(x => Math.round(x).toString(16).padStart(2, '0')).join('') : undefined);
const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* blocked */ } } };
const entityId = e => (typeof e === 'string' ? e : e?.entity || e?.id);

/* ---------------- furniture geometry on the plan (config coordinates, metres) ---------------- */
function footprint(f) {
  const t = String(f.type || 'box').toLowerCase();
  if (f.from && f.to) {
    const r = [Math.min(f.from[0], f.to[0]), Math.min(f.from[1], f.to[1]), Math.max(f.from[0], f.to[0]), Math.max(f.from[1], f.to[1])];
    if (r[2] - r[0] < 0.1) { r[0] -= 0.06; r[2] += 0.06; } if (r[3] - r[1] < 0.1) { r[1] -= 0.06; r[3] += 0.06; } // a blind: a line along a wall
    return { rect: r };
  }
  const x = N(f.x, 0), z = N(f.z, 0);
  const circ = r => ({ circle: [x, z, r] });
  if (t === 'lamp') return circ(0.2 * N(f.size, 1));
  if (t === 'fan') return circ(N(f.radius, 0.6));
  if (t === 'marker') return circ(0.14);
  if (t === 'vacuum') return { rect: { s: [x - 0.2, z - 0.1, x + 0.2, z + 0.42], n: [x - 0.2, z - 0.42, x + 0.2, z + 0.1], e: [x - 0.1, z - 0.2, x + 0.42, z + 0.2], w: [x - 0.42, z - 0.2, x + 0.1, z + 0.2] }[f.facing || 's'] || [x - 0.2, z - 0.1, x + 0.2, z + 0.42] }; // dock + robot in front of it
  if (t === 'ac') { // the unit's size by style, the long side along the wall it blows away from
    const st = f.style || 'wall', ew = ['e', 'w'].includes(f.facing || 's'); const [a, b] = st === 'cassette' ? [0.6, 0.6] : st === 'floor' ? [0.45, 0.3] : [0.9, 0.22];
    const [w, d] = ew ? [b, a] : [a, b]; return { rect: [x - w / 2, z - d / 2, x + w / 2, z + d / 2] };
  }
  if (t === 'tree') return circ(0.8 * N(f.size, 1));
  if (t === 'sprinkler') return circ(0.15);
  if (t === 'car') { const L = N(f.length, 4.3), W = N(f.width, 1.8), ew = ['e', 'w'].includes(f.facing); return { rect: ew ? [x - L / 2, z - W / 2, x + L / 2, z + W / 2] : [x - W / 2, z - L / 2, x + W / 2, z + L / 2] }; }
  if (t === 'plant') return circ(0.4 * N(f.size, 1));
  if (t === 'bbq') return circ(0.35);
  if (t === 'cylinder' || t === 'ball') return circ(N(f.radius, 0.2));
  let w, d;
  if (t === 'bed') { const across = N(f.width, 1.4), along = N(f.length, 2); [w, d] = ['e', 'w'].includes(f.head) ? [along, across] : [across, along]; }
  else if (t === 'chair') { w = d = 0.46; }
  else if (t === 'tv') { const s = N(f.w, 1.6); [w, d] = ['e', 'w'].includes(f.facing) ? [0.1, s] : [s, 0.1]; }
  else if (t === 'charger') { w = 0.1; d = 0.17; }
  else { const D = { table: [1.2, 0.8], rug: [2, 1.5], sofa: [2, 0.9], nightstand: [0.5, 0.4], toilet: [0.4, 0.65], sink: [0.8, 0.5], shower: [0.9, 0.9], bathtub: [1.7, 0.75], washer: [0.6, 0.6], towel: [0.5, 0.08], path: [1, 3], planter: [2, 0.8], bench: [1.6, 0.6], picnic: [1.6, 1.8], shed: [2, 1.2] }[t] || [t === 'box' ? 0.5 : 1, t === 'box' ? 0.5 : 1]; w = N(f.w, D[0]); d = N(f.d, D[1]); }
  return { rect: [x - w / 2, z - d / 2, x + w / 2, z + d / 2] };
}
const fpBox = fp => fp.rect || [fp.circle[0] - fp.circle[2], fp.circle[1] - fp.circle[2], fp.circle[0] + fp.circle[2], fp.circle[1] + fp.circle[2]];
const inBox = ([x, z], [a, b, c, d], pad = 0) => x >= a - pad && x <= c + pad && z >= b - pad && z <= d + pad;
// stairs written from their top end (`from` past `to` along the climb) climb the other way: before their ends are put in
// order (resizing, turning), that becomes `reverse`, so the flight keeps its direction
const stairsUp = f => f.type === 'stairs' && f.from && f.to && (f.from[(f.axis || 'x') === 'x' ? 0 : 1] > f.to[(f.axis || 'x') === 'x' ? 0 : 1]);
function stairsInOrder(f) { if (!stairsUp(f)) return; if (f.reverse) delete f.reverse; else f.reverse = true; const a = f.from; f.from = f.to; f.to = a; }
// resize a piece to the rectangle x1,z1 – x2,z2 (or, for round pieces, to the distance from its centre)
function sizePiece(f, x1, z1, x2, z2) {
  const t = String(f.type || 'box'); const w = r2(Math.abs(x2 - x1)), d = r2(Math.abs(z2 - z1)), cx = r2((x1 + x2) / 2), cz = r2((z1 + z2) / 2);
  if (w < 0.1 || d < 0.1) return;
  stairsInOrder(f);
  if (['blinds', 'curtain'].includes(t) && f.from && f.to) { // a blind or curtain stays a line: only its length changes
    if (Math.abs(f.to[0] - f.from[0]) >= Math.abs(f.to[1] - f.from[1])) { f.from = [r2(Math.min(x1, x2)), f.from[1]]; f.to = [r2(Math.max(x1, x2)), f.from[1]]; }
    else { f.from = [f.from[0], r2(Math.min(z1, z2))]; f.to = [f.from[0], r2(Math.max(z1, z2))]; }
    return;
  }
  if (f.from && f.to) { f.from = [r2(Math.min(x1, x2)), r2(Math.min(z1, z2))]; f.to = [r2(Math.max(x1, x2)), r2(Math.max(z1, z2))]; return; }
  if (['lamp', 'fan', 'marker', 'plant', 'cylinder', 'ball', 'chair', 'charger', 'vacuum', 'tree', 'sprinkler', 'ac', 'bbq'].includes(t)) return;
  if (t === 'car') { const ew = ['e', 'w'].includes(f.facing); f.x = cx; f.z = cz; f.length = ew ? w : d; f.width = ew ? d : w; return; } // fixed size (or set in the form)
  f.x = cx; f.z = cz;
  if (t === 'bed') { const ew = ['e', 'w'].includes(f.head); f.width = ew ? d : w; f.length = ew ? w : d; }
  else if (t === 'tv') f.w = ['e', 'w'].includes(f.facing) ? d : w;
  else { f.w = w; f.d = d; }
}
// turn a piece a quarter to the right
// round pieces look the same whichever way they face: there is nothing to turn
const ROUND = ['lamp', 'fan', 'marker', 'plant', 'tree', 'sprinkler', 'cylinder', 'ball', 'bbq'];
// a quarter turn clockwise: the side a piece faces moves on (n → e → s → w), its footprint swaps width and depth
function turnPiece(f) {
  const t = String(f.type || 'box').toLowerCase(); if (ROUND.includes(t)) return false;
  const next = (v, d = 'n') => DIRS[(DIRS.indexOf(v || d) + 1) % 4];
  for (const k of ['head', 'back', 'face', 'facing']) if (k in f || (k === 'head' && t === 'bed') || (k === 'back' && t === 'sofa') || (k === 'face' && t === 'chair') || (k === 'facing' && ['tv', 'car', 'vacuum', 'nightstand', 'ac', 'shed', ...FRONTED].includes(t))) { if (f[k] !== 'none') f[k] = next(f[k], t === 'vacuum' || t === 'shed' ? 's' : 'n'); } // a bench with no back stays without one
  if (t === 'stairs') { // the flight turns with it: climbing east → south → west → north
    stairsInOrder(f); const ax = f.axis || 'x'; f.axis = ax === 'x' ? 'z' : 'x';
    if (ax === 'z') { if (f.reverse) delete f.reverse; else f.reverse = true; }
  }
  if (f.from && f.to) {
    const [a, b, c, d] = footprint(f).rect, cx = (a + c) / 2, cz = (b + d) / 2, hw = (c - a) / 2, hd = (d - b) / 2;
    f.from = [r2(cx - hd), r2(cz - hw)]; f.to = [r2(cx + hd), r2(cz + hw)];
  } else if (['box', 'nightstand', ...FRONTED, 'table', 'rug', 'block', 'sofa', 'stairs', 'counter', 'hedge', 'pool', 'path', 'planter', 'bench', 'picnic', 'shed'].includes(t)) {
    const [a, b, c, d] = footprint(f).rect; f.w = r2(d - b); f.d = r2(c - a); // its size as drawn, also when it was the default size
  }
  return true;
}
const segDist = ([px, pz], [x1, z1, x2, z2]) => {
  const dx = x2 - x1, dz = z2 - z1, L = dx * dx + dz * dz; let t = L ? ((px - x1) * dx + (pz - z1) * dz) / L : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
};

class SweetHomeCardEditor extends HTMLElement {
  constructor() {
    super();
    this._step = 'rooms'; this._mode = 'shape'; this._sel = 0; this._grid = 0.5;
    this._rsel = null; this._fsel = null; this._place = null; this._dtool = 'door'; this._dsel = null; this._lvl = 0; this._extraLv = [];
    this._stool = 'rect'; this._psel = null; this._wsel = null;
    this._hist = []; this._fut = []; this._last = null; this._lastPush = 0;
    this._guideOff = store.get('sweet-home-guide-off') === '1';
    this.addEventListener('keydown', e => this._keys(e));
  }
  // the cards on the dashboard behind the editor popup stop drawing their 3D view while it is open (see the card's _syncHold)
  connectedCallback() { window.__sweetHomeEditor = this; setTimeout(() => window.dispatchEvent(new Event('sweet-home-editor'))); }
  disconnectedCallback() { if (window.__sweetHomeEditor === this) delete window.__sweetHomeEditor; window.dispatchEvent(new Event('sweet-home-editor')); }
  // a change made in the card's 3D view (furniture dragged in arrange mode): taken like an edit here, with undo
  applyExternal(config) { this._config = cleanConfig(clone(config)); this._emit(); this._render(); }
  setConfig(config) {
    const j = JSON.stringify(config || {});
    if (j === this._last) return; // our own change coming back from Home Assistant: nothing to redraw (keeps the focus while typing)
    this._config = cleanConfig(clone(config)); this._last = j; this._render(); // empty or broken list items are left out
    // View only's older "They can still control" (view_allow) is removed when the editor opens: only the locks count now
    // (saved with the dashboard's Save, like any change here)
    if (this._config.view_allow !== undefined) { delete this._config.view_allow; setTimeout(() => { this._emit(); this._render(); }, 0); }
  }
  set hass(h) { const first = !this._hass; this._hass = h; setLang(this._config?.language || h?.locale?.language || h?.language); this._R = null; if (first) this._render(); else this.querySelectorAll('ha-form').forEach(f => { f.hass = h; }); }
  get _reg() { return (this._R ||= registry(this._hass)); }

  /* ---------------- config changes, undo / redo ---------------- */
  // `typing`: a change from a text field; changes within 0.8 s are one undo step
  _emit(typing) {
    const H = this._config.house;
    if (H && Array.isArray(H.rooms) && !H.rooms.length) delete H.rooms;
    if (H && !Object.keys(H).length) delete this._config.house;
    const j = JSON.stringify(this._config);
    if (j === this._last) return;
    const now = performance.now();
    if (!(typing && this._typing && now - this._lastPush < 800)) { this._hist.push(this._last); if (this._hist.length > 80) this._hist.shift(); }
    this._typing = !!typing; this._lastPush = now; this._fut = []; this._last = j;
    this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: clone(this._config) }, bubbles: true, composed: true }));
    this._syncUndo();
  }
  _undo(redo) {
    const from = redo ? this._fut : this._hist, to = redo ? this._hist : this._fut;
    if (!from.length) return;
    to.push(this._last); const j = from.pop();
    this._config = JSON.parse(j || '{}'); this._last = j; this._typing = false;
    this._rsel = null; this._fsel = null; this._dsel = null;
    this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: clone(this._config) }, bubbles: true, composed: true }));
    this._render();
  }
  _syncUndo() {
    const u = this.querySelector('[data-undo]'), r = this.querySelector('[data-redo]');
    if (u) u.disabled = !this._hist.length; if (r) r.disabled = !this._fut.length;
  }
  _keys(e) {
    const t = e.composedPath()[0]; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    const mod = e.ctrlKey || e.metaKey; if (!mod) { if ((e.key === 'Delete' || e.key === 'Backspace') && this._step === 'rooms') this._deleteSelected(e); return; }
    if (e.key.toLowerCase() === 'z') { e.preventDefault(); this._undo(e.shiftKey); } else if (e.key.toLowerCase() === 'y') { e.preventDefault(); this._undo(true); }
  }
  _deleteSelected(e) {
    const r = this._rooms[this._sel]; if (!r) return;
    if (this._mode === 'furniture' && this._fsel != null && Array.isArray(r.furniture)) { e.preventDefault(); r.furniture.splice(this._fsel, 1); this._fsel = null; }
    else if (this._mode === 'shape' && this._stool === 'draw' && this._draft?.length) { e.preventDefault(); this._draft.pop(); this._render(); return; }
    else if (this._mode === 'shape' && this._stool === 'wall' && this._wsel != null) { e.preventDefault(); this._H.extra_walls.splice(this._wsel, 1); if (!this._H.extra_walls.length) delete this._H.extra_walls; this._wsel = null; }
    else if (this._mode === 'shape' && r.points && this._psel != null) { e.preventDefault(); if (r.points.length > 3) r.points.splice(this._psel, 1); this._psel = null; }
    else if (this._mode === 'shape' && this._rsel != null && r.rects) { e.preventDefault(); r.rects.splice(this._rsel, 1); this._rsel = null; }
    else if (this._mode === 'doors' && this._dsel) { e.preventDefault(); this._delDoorItem(); }
    else return;
    this._emit(); this._render();
  }

  get _H() { return (this._config.house ||= {}); }
  get _rooms() { const H = this._H; H.rooms = H.rooms || []; return H.rooms; }
  _roomName(r, i) { return r.name || this._hass.areas?.[r.area]?.name || 'Room ' + (i + 1); }

  /* ---------------- floors ---------------- */
  // rooms, doors, badges carry `level`; window / opening segments carry it as a 5th item. No level = ground floor (0).
  _lvOf(o) { const v = Array.isArray(o) ? o[4] : o?.level; return v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : 0; }
  _onLv(o) { return this._lvOf(o) === this._lvl; }
  _setLv(o, l) { if (Array.isArray(o)) { o.length = 4; if (l) o.push(l); } else if (l) o.level = l; else delete o.level; }
  _levels() {
    const H = this._H, set = new Set([0, this._lvl, ...this._rooms.map(r => this._lvOf(r)), ...arr(H.levels).map(l => Number(l.level)), ...this._extraLv]);
    const fl = floorLevels(this._reg);
    return [...set].sort((a, b) => a - b).map(l => {
      const given = arr(H.levels).find(x => Number(x.level) === l)?.name;
      const ha = Object.values(this._hass.floors || {}).find(f => fl[f.floor_id] === l)?.name;
      return { level: l, name: given || ha || (l === 0 ? 'Ground floor' : l < 0 ? 'Basement' : `Floor ${l}`), given: !!given };
    });
  }
  _floorBar(slot, nameSlot) {
    const L = this._levels(), cur = L.find(l => l.level === this._lvl);
    const nm = l => esc(l.given ? l.name : l.name.startsWith('Floor ') ? t('Floor {0}', l.level) : t(l.name));
    const bar = document.createElement('div'); bar.className = 'sh-seg sh-lvseg'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', t('Floor'));
    bar.innerHTML = L.map(l => `<button data-lv="${l.level}" class="${l.level === this._lvl ? 'on' : ''}" aria-pressed="${l.level === this._lvl}">${nm(l)} · ${this._rooms.filter(r => this._lvOf(r) === l.level).length}</button>`).join('')
      + `<button data-addlv title="${t('Add a floor above')}"><ha-icon icon="mdi:plus"></ha-icon>${t('Floor')}</button>`;
    if (L.length > 1 && nameSlot) nameSlot.innerHTML = `<div class="sh-row"><span class="sh-hint">${t('Name of this floor')}</span><input class="sh-search" style="flex:1;width:auto" data-lvname value="${esc(cur.given ? cur.name : '')}" placeholder="${esc(cur.name)}"></div>`;
    const q = s => bar.querySelector(s) || nameSlot?.querySelector(s);
    slot.appendChild(bar);
    bar.querySelectorAll('[data-lv]').forEach(b => b.addEventListener('click', () => this._goLevel(Number(b.dataset.lv))));
    bar.querySelector('[data-addlv]').addEventListener('click', () => { const l = Math.max(...L.map(x => x.level)) + 1; this._extraLv.push(l); this._goLevel(l); });
    q('[data-lvname]')?.addEventListener('change', e => {
      const H = this._H, v = e.target.value.trim(), list = arr(H.levels).filter(x => Number(x.level) !== this._lvl);
      if (v) list.push({ level: this._lvl, name: v });
      if (list.length) H.levels = list.sort((a, b) => a.level - b.level); else delete H.levels;
      this._emit(); this._render();
    });
  }
  _goLevel(l) {
    this._lvl = l; this._rsel = null; this._fsel = null; this._dsel = null;
    const i = this._rooms.findIndex(r => this._lvOf(r) === l); this._sel = i < 0 ? -1 : i;
    this._render();
  }

  _form(schema, data, onChange, labels = {}, typing = false) {
    const f = document.createElement('ha-form');
    f.hass = this._hass; f.data = data; f.schema = trOpts(schema);
    f.computeLabel = s => t(labels[s.name] || s.label || s.name.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()));
    f.addEventListener('value-changed', e => { e.stopPropagation(); onChange(e.detail.value, typing); });
    return f;
  }

  // Every redraw rebuilds the editor, and Home Assistant's form fields fill in a moment later: in between the editor is
  // shorter, the popup's scroll is clamped and the list jumps (a box ticked, a choice made). Its height is held and the
  // scroll of every scrolling box around it put back until the fields have drawn.
  _keepScroll() {
    if (!this.isConnected) return () => {};
    const tok = this._ksTok = (this._ksTok || 0) + 1, sc = [], se = document.scrollingElement;
    for (let n = this.assignedSlot || this.parentNode || this.getRootNode()?.host, i = 0; n && i < 80; i++) {
      if (n.nodeType === 1 && n !== se && n.scrollHeight > n.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(n).overflowY)) sc.push([n, n.scrollTop]);
      n = n.assignedSlot || n.parentNode || n.host;
    }
    if (se) sc.push([se, se.scrollTop]);
    if (!this.style.minHeight) { // an inline element takes no height: block while it is held
      const h = this.getBoundingClientRect().height; if (getComputedStyle(this).display === 'inline') { this.style.display = 'block'; this._ksDisp = true; }
      this.style.minHeight = h + 'px';
    }
    const put = () => { for (const [n, top] of sc) if (Math.abs(n.scrollTop - top) > 1) n.scrollTop = top; };
    return () => {
      put();
      const forms = [...this.querySelectorAll('ha-form')].map(f => f.updateComplete).filter(Boolean);
      const frame = () => new Promise(r => requestAnimationFrame(r));
      Promise.race([Promise.all(forms), new Promise(r => setTimeout(r, 500))]).catch(() => {}).then(async () => {
        if (tok !== this._ksTok) return; put(); await frame(); if (tok !== this._ksTok) return; put(); await frame();
        if (tok !== this._ksTok) return; this.style.minHeight = ''; if (this._ksDisp) { this.style.display = ''; this._ksDisp = false; } put();
      });
    };
  }
  _render() {
    if (!this._config || !this._hass) return;
    const kept = this._keepScroll();
    try { this._render0(); } finally { kept(); }
  }
  _render0() {
    this._R = null;
    this.innerHTML = `<style>
      .sh-ed{display:flex;flex-direction:column;gap:14px}
      .sh-steps,.sh-modes{display:flex;gap:6px;flex-wrap:wrap}
      .sh-steps button,.sh-modes button{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:9px 10px;border-radius:10px;border:1px solid var(--divider-color);background:none;color:var(--primary-text-color);font:inherit;cursor:pointer;min-height:40px}
      .sh-modes button{font-size:13px;padding:7px 8px;white-space:nowrap}
      .sh-shapes{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:10px}
      .sh-shapes button{width:44px;height:40px;padding:4px;border-radius:10px;border:1px solid var(--divider-color);background:none;color:var(--primary-color);cursor:pointer}
      .sh-shapes button:hover{background:rgba(127,127,127,.12)}
      .sh-shapes svg{width:100%;height:100%;display:block}
      .sh-ent input[type=number]{width:90px;padding:6px;border-radius:8px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color);font:inherit}
      .sh-steps button.on,.sh-modes button.on{background:var(--primary-color);color:var(--text-primary-color,#fff);border-color:var(--primary-color)}
      .sh-steps ha-icon,.sh-modes ha-icon{--mdc-icon-size:18px}
      .sh-hint{font-size:13px;color:var(--secondary-text-color);line-height:1.45}
      .sh-int{display:flex;flex-direction:column;gap:2px;margin:0 0 10px;padding:6px 10px;border-radius:10px;background:rgba(127,127,127,.08)}
      .sh-int>small{font-size:12px;color:var(--secondary-text-color);text-transform:uppercase;letter-spacing:.04em;padding:4px 0}
      .sh-intr{display:flex;align-items:center;gap:10px;min-height:40px}.sh-intr ha-icon{--mdc-icon-size:20px;color:#22c55e}.sh-intr.no ha-icon{color:var(--disabled-text-color,#9ca3af)}
      .sh-intr>span{flex:1;display:flex;flex-direction:column;font-size:14px}.sh-intr>span small{font-size:12px;color:var(--secondary-text-color)}.sh-intr.no>span b{color:var(--secondary-text-color);font-weight:500}
      .sh-rooms{display:flex;flex-wrap:wrap;gap:6px}
      .sh-calg{display:flex;flex-direction:column;gap:8px;margin-top:12px;padding:10px 12px 12px;border:1px solid var(--divider-color);border-radius:12px}.sh-calg-h{display:flex;align-items:center;gap:8px;font-weight:600;font-size:14px}.sh-calg-h ha-icon{--mdc-icon-size:20px;color:var(--primary-color)}
      .sh-co-tab{display:flex;align-items:center;justify-content:space-between;margin:12px 0 4px;font-size:13px}.sh-co{display:flex;align-items:center;gap:6px;padding:5px 8px;margin:4px 0;border:1px solid var(--divider-color);border-radius:10px;font-size:13px}.sh-co span{flex:1}.sh-co .sh-chip{padding:3px 10px}.sh-co .sh-chip[disabled]{opacity:.35;cursor:default}
      .sh-rooms button,.sh-chip{padding:6px 10px;border-radius:999px;border:1px solid var(--divider-color);background:none;color:var(--primary-text-color);font:inherit;font-size:13px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;min-height:34px}
      .sh-rooms button.on{border-color:var(--primary-color);box-shadow:0 0 0 1px var(--primary-color) inset}
      .sh-rooms i{width:10px;height:10px;border-radius:3px;display:inline-block}
      .sh-plan{direction:ltr}.sh-plan:focus{outline:none}.sh-plan:focus-visible{outline:2px solid var(--primary-color)}
      .sh-plan{width:100%;touch-action:none;background:var(--secondary-background-color);border-radius:12px;cursor:crosshair;user-select:none;-webkit-user-select:none;display:block}
      .sh-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .sh-row button,.sh-btn{padding:7px 12px;border-radius:8px;border:1px solid var(--divider-color);background:none;color:var(--primary-text-color);font:inherit;font-size:13px;cursor:pointer;min-height:36px;display:inline-flex;align-items:center;gap:6px}
      .sh-row button:disabled,.sh-btn:disabled{opacity:.4;cursor:default}
      .sh-btn ha-icon,.sh-row button ha-icon{--mdc-icon-size:18px}
      .sh-btn.del{color:var(--error-color)}.sh-btn.pri{background:var(--primary-color);color:var(--text-primary-color,#fff);border-color:var(--primary-color)}
      .sh-tg{border:1px solid var(--divider-color);border-radius:14px;padding:4px 10px 10px;background:rgba(127,127,127,.04)}
      .sh-tgh{display:flex;align-items:center;gap:10px;padding:8px 2px}.sh-tgh>ha-icon{--mdc-icon-size:20px;color:var(--primary-color);flex:none;width:34px;height:34px;display:grid;place-items:center;border-radius:10px;background:rgba(127,127,127,.1)}
      .sh-tgh>span{flex:1;min-width:0;display:flex;flex-direction:column}.sh-tgh b{font-size:15px}.sh-tgh small{font-size:12px;color:var(--secondary-text-color)}
      .sh-tgh .sh-chip{padding:4px 10px}.sh-tgh .sh-chip[disabled]{opacity:.35;cursor:default}
      .sh-tgb{display:flex;flex-direction:column;gap:8px}.sh-tg>.sh-cobox{margin-top:8px}.sh-tgb>.sh-hint{margin:0 2px}
      .sh-badge{font-style:normal;font-size:12px;padding:2px 8px;border-radius:999px;border:1px solid var(--divider-color);color:var(--secondary-text-color);white-space:nowrap;flex:none}
      .sh-badge.ok{color:#16a34a;border-color:rgba(34,197,94,.45)}.sh-badge.no{opacity:.75}.sh-badge.off{opacity:.6}
      .sh-panel summary>span{flex:1;min-width:0}
      .sh-sec>summary{justify-content:flex-start}.sh-sec>summary>ha-icon{--mdc-icon-size:20px;color:var(--primary-color);flex:none}
      .sh-secb{display:flex;flex-direction:column;gap:8px}
      .sh-segrow{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 0;border-bottom:1px dashed var(--divider-color)}
      .sh-segrow>.l{flex:1 1 120px;min-width:0;display:flex;flex-direction:column;font-size:14px}.sh-segrow>.l small{font-size:12px;color:var(--secondary-text-color)}
      .sh-segrow>.sh-seg{margin-inline-start:auto}.sh-segrow.wide>.l{flex-basis:100%}
      .sh-seg{display:inline-flex;flex-wrap:wrap;border:1px solid var(--divider-color);border-radius:10px;overflow:hidden;max-width:100%}
      .sh-seg button{border:0;border-inline-start:1px solid var(--divider-color);background:none;color:var(--primary-text-color);font:inherit;font-size:13px;padding:6px 11px;min-height:36px;cursor:pointer;white-space:nowrap}
      .sh-seg button:first-child{border-inline-start:0}.sh-seg button.on{background:rgba(var(--rgb-primary-color,3,169,244),.2);color:var(--primary-color);font-weight:600}
      .sh-chips{display:flex;flex-wrap:wrap;gap:6px}
      .sh-rtools{display:flex;flex-wrap:wrap;align-items:center;gap:6px}.sh-btn.ic{padding:7px 9px}
      .sh-prog{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;padding:8px 10px;border:1px solid var(--divider-color);border-radius:12px;background:rgba(var(--rgb-primary-color,3,169,244),.06);font-size:13px}
      .sh-prog .bar{width:90px;height:6px;border-radius:99px;background:var(--divider-color);overflow:hidden}.sh-prog .bar i{display:block;height:100%;background:var(--primary-color);border-radius:inherit}
      .sh-prog .nx{color:var(--secondary-text-color)}
      .sh-rcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px}
      .sh-rc{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:8px 10px;border:1px solid var(--divider-color);border-radius:12px;background:none;color:var(--primary-text-color);font:inherit;text-align:start;cursor:pointer;min-width:0}
      .sh-rc b{display:flex;align-items:center;gap:7px;font-size:14px;max-width:100%}.sh-rc b span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .sh-rc b i{width:10px;height:10px;border-radius:3px;flex:none}.sh-rc small{font-size:12px;color:var(--secondary-text-color)}.sh-rc small.warn{color:var(--warning-color,#f59e0b)}
      .sh-rc.on{border-color:var(--primary-color);box-shadow:0 0 0 1px var(--primary-color) inset;background:rgba(var(--rgb-primary-color,3,169,244),.08)}
      .sh-rc.add{border-style:dashed;cursor:default}.sh-rc.add>button{display:flex;align-items:center;gap:6px;border:0;background:none;color:var(--primary-text-color);font:inherit;font-size:14px;font-weight:600;padding:0;cursor:pointer}
      .sh-rc.add ha-icon{--mdc-icon-size:16px}.sh-rc .lnk{border:0;background:none;padding:0;font:inherit;color:var(--primary-color);cursor:pointer}
      .sh-rc:focus-visible,.sh-rc button:focus-visible,.sh-swatches button:focus-visible,.sh-switch:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px}
      .sh-more{position:relative}.sh-menu{position:absolute;inset-inline-end:0;top:calc(100% + 4px);z-index:5;min-width:220px;padding:6px;border:1px solid var(--divider-color);border-radius:10px;background:var(--card-background-color,var(--primary-background-color,#fff));box-shadow:0 6px 20px rgba(0,0,0,.25);display:flex;flex-direction:column;gap:6px}
      .sh-menu [role=menuitem]{display:flex;align-items:center;gap:8px;border:0;background:none;font:inherit;font-size:14px;padding:8px;border-radius:8px;cursor:pointer;color:var(--primary-text-color)}.sh-menu .del{color:var(--error-color)}
      .sh-menu [role=menuitem]:hover{background:rgba(127,127,127,.12)}
      .sh-swatches{display:flex;flex-wrap:wrap;gap:6px;margin-inline-start:auto}
      .sh-swatches button{width:30px;height:30px;border-radius:8px;border:2px solid transparent;box-shadow:0 0 0 1px var(--divider-color);cursor:pointer;padding:0;font:inherit;font-size:12px;font-weight:700;color:var(--secondary-text-color)}
      .sh-swatches button.auto{background:repeating-linear-gradient(45deg,rgba(127,127,127,.18) 0 4px,transparent 4px 8px)}.sh-swatches button.on{border-color:var(--primary-color);box-shadow:0 0 0 1px var(--primary-color)}
      .sh-switch{position:relative;width:44px;height:24px;flex:none;border-radius:99px;border:0;background:var(--divider-color);cursor:pointer;margin-inline-start:auto;padding:0}
      .sh-switch i{position:absolute;top:3px;inset-inline-start:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:inset-inline-start .15s}.sh-switch.on{background:var(--primary-color)}.sh-switch.on i{inset-inline-start:23px}
      .sh-segrow.wide>ha-form,.sh-segrow.wide>.sh-shapes{flex-basis:100%}.sh-rpanel{margin-top:4px}.sh-rpanel .sh-tgh .sh-btn{min-height:34px}
      @media (prefers-reduced-motion:reduce){.sh-switch i{transition:none}}
      .sh-chips button{border:1px solid var(--divider-color);border-radius:999px;background:none;color:var(--primary-text-color);font:inherit;font-size:13px;padding:6px 12px;min-height:34px;cursor:pointer}
      .sh-chips button.on{border-color:var(--primary-color);background:rgba(var(--rgb-primary-color,3,169,244),.14);color:var(--primary-color)}
      .sh-seg button:focus-visible,.sh-chips button:focus-visible{outline:2px solid var(--primary-color);outline-offset:-2px}
      .sh-sec>summary>ha-icon:first-child{width:36px;height:36px;display:grid;place-items:center;border-radius:10px;background:rgba(var(--rgb-primary-color,3,169,244),.12)}
      .sh-sec>summary>.chev{--mdc-icon-size:20px;color:var(--secondary-text-color);margin-inline-start:auto;transition:transform .2s}.sh-sec[open]>summary>.chev{transform:rotate(180deg)}
      .sh-sec[open]>summary{padding-bottom:8px;border-bottom:1px solid var(--divider-color)}
      .sh-secb>ha-form{display:block;padding:6px 0}
      .sh-startm{padding:10px 0;border-bottom:1px dashed var(--divider-color);display:flex;flex-direction:column;gap:8px}
      .sh-startm .h{display:flex;flex-direction:column;font-size:14px}.sh-startm .h small{font-size:12px;color:var(--secondary-text-color)}
      .sh-startm .r{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.sh-startm .d{flex:1 1 110px;display:flex;align-items:center;gap:6px;font-size:14px}.sh-startm .d ha-icon{--mdc-icon-size:18px;color:var(--secondary-text-color)}
      .sh-startm .mv{flex-basis:100%;display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--secondary-text-color);padding-inline-start:24px}.sh-startm .mv ha-icon{--mdc-icon-size:16px}
      .sh-startm .sh-seg button.off{opacity:.4;cursor:default}
      .sh-startm select{min-height:36px;border-radius:10px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color);font:inherit;font-size:13px;padding:0 8px}
      @media (prefers-reduced-motion:reduce){.sh-sec>summary>.chev{transition:none}}
      .sh-search{display:flex;align-items:center;gap:8px;border:1px solid var(--divider-color);border-radius:12px;padding:0 10px;margin-bottom:10px}
      .sh-search ha-icon{--mdc-icon-size:20px;color:var(--secondary-text-color)}
      .sh-search input{flex:1;min-width:0;border:0;background:none;color:var(--primary-text-color);font:inherit;font-size:16px;padding:10px 0;outline:none}
      .sh-search:focus-within{border-color:var(--primary-color)}
      .sh-panel,.sh-box{border:1px solid var(--divider-color);border-radius:12px;padding:10px 12px}
      .sh-panel summary,.sh-box summary{cursor:pointer;display:flex;justify-content:space-between;gap:10px;align-items:center;list-style:none}
      .sh-panel summary small{color:var(--secondary-text-color)}
      .sh-panel[open] summary,.sh-box[open] summary{margin-bottom:8px}
      .sh-warn{border-color:var(--warning-color,#ffa600);background:color-mix(in srgb,var(--warning-color,#ffa600) 8%,transparent)}
      .sh-warn li{margin:4px 0;cursor:pointer}.sh-warn ul{margin:0;padding-left:18px;font-size:13px}
      .sh-guide ol{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
      .sh-wiz{border-color:var(--primary-color)}.sh-wiz-name{font-size:18px;font-weight:600;margin:8px 0 4px}.sh-wiz-name small{display:block;font-size:12px;font-weight:400;color:var(--secondary-text-color)}
      .sh-wiz-name input{font:inherit;font-size:16px;width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color)}
      .sh-wiz input[type=number]{width:70px;padding:6px;border-radius:8px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color);font:inherit}
      .sh-wiz select{padding:6px;border-radius:8px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color);font:inherit}
      .sh-shapes button.on{background:var(--primary-color);color:var(--text-primary-color,#fff);border-color:var(--primary-color)}
      .sh-guide li{display:flex;gap:10px;align-items:flex-start;font-size:13px}.sh-guide li>ha-icon{--mdc-icon-size:20px;color:var(--secondary-text-color);flex:none}
      .sh-guide li.done>ha-icon{color:var(--success-color,#43a047)}.sh-guide li b{display:block}.sh-guide li .sh-row{margin-top:6px}
      .sh-role{border-top:1px solid var(--divider-color);padding-top:10px}
      .sh-role h4{margin:0 0 6px;font-size:13px;display:flex;align-items:center;gap:6px;font-weight:600}.sh-role h4 ha-icon{--mdc-icon-size:18px;color:var(--secondary-text-color)}
      .sh-role h4 small{font-weight:400;color:var(--secondary-text-color)}.sh-role h4 a{font-weight:400;font-size:12px;color:var(--primary-color);cursor:pointer;margin-left:auto}
      .sh-ent{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:10px;background:var(--secondary-background-color);margin-bottom:6px;flex-wrap:wrap;font-size:13px}
      .sh-namebox{display:flex;align-items:center;gap:6px;border:1px solid var(--divider-color);border-radius:8px;background:var(--card-background-color);padding:0 8px;margin-bottom:3px;cursor:text}
      .sh-namebox:focus-within{border-color:var(--primary-color);box-shadow:0 0 0 1px var(--primary-color) inset}.sh-namebox ha-icon{--mdc-icon-size:16px;color:var(--secondary-text-color);flex:none}
      .sh-rename{font:inherit;font-size:13px;color:var(--primary-text-color);background:transparent;border:0;padding:7px 0;width:100%;min-width:0;outline:none}
      .sh-ent .nm{flex:1;min-width:120px;overflow:hidden;text-overflow:ellipsis}.sh-ent .nm small{display:block;color:var(--secondary-text-color);font-size:11px}
      .sh-ent.bad .nm small{color:var(--error-color)}
      .sh-ent select{font:inherit;font-size:12px;padding:4px;border-radius:6px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color)}
      .sh-ent label{font-size:12px;display:flex;align-items:center;gap:3px;color:var(--secondary-text-color)}
      .sh-sub{flex-basis:100%;display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--divider-color);padding-top:8px;margin-top:2px}.sh-sub .sh-hint{margin:0}
      .sh-subrow{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.sh-subrow>span:first-child{color:var(--primary-text-color)}.sh-checks{display:flex;gap:10px;flex-wrap:wrap}
      .sh-x{border:0;background:none;color:var(--secondary-text-color);cursor:pointer;padding:6px;border-radius:50%;display:inline-flex}.sh-x ha-icon{--mdc-icon-size:18px}
      .sh-chip.on{background:var(--primary-color);border-color:var(--primary-color);color:var(--text-primary-color,#fff)}.sh-lpick{align-items:center;gap:8px}
      .sh-knote{border:1px solid var(--divider-color);border-radius:12px;padding:10px 12px;margin:8px 0;display:flex;flex-direction:column;gap:6px}
      .sh-kwarn{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-radius:8px;background:rgba(245,158,11,.12);color:var(--warning-color,#f59e0b);font-size:13px;line-height:1.45}.sh-kwarn ha-icon{--mdc-icon-size:18px;flex:none;margin-top:1px}
      .sh-khead{font-size:13px;font-weight:600;color:var(--primary-text-color);margin-top:2px}.sh-klist ul{margin:0;padding-inline-start:18px;font-size:13px;line-height:1.45;color:var(--secondary-text-color)}.sh-klist li{margin:2px 0}.sh-klist code{font-size:12px;padding:1px 5px;border-radius:5px;background:var(--secondary-background-color);color:var(--primary-text-color)}
      .sh-sugg{display:flex;flex-wrap:wrap;gap:6px}.sh-sugg .sh-chip ha-icon{--mdc-icon-size:16px}
      .sh-pal{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:6px}
      .sh-pal button{display:flex;flex-direction:column;align-items:center;gap:3px;padding:8px 4px;border-radius:10px;border:1px solid var(--divider-color);background:none;color:var(--primary-text-color);font:inherit;font-size:12px;cursor:pointer}
      .sh-pal button.on{border-color:var(--primary-color);background:color-mix(in srgb,var(--primary-color) 14%,transparent)}
      .sh-search{width:100%;box-sizing:border-box;font:inherit;padding:8px 10px;border-radius:8px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color)}
      .sh-cols{display:flex;flex-direction:column;gap:6px;margin-top:10px;padding:10px 12px;border:1px solid var(--divider-color);border-radius:12px}.sh-cols button[disabled]{opacity:.4;cursor:default}
      .sh-col{display:flex;align-items:center;gap:8px;font-size:13px}.sh-col .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}.sh-col .sw{width:22px;height:22px;flex:none;border-radius:6px;border:1px solid var(--divider-color)}
      .sh-col input{width:92px;font:inherit;font-family:monospace;font-size:13px;padding:6px 8px;border-radius:8px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color)}
      .sh-tag{font-size:11px;padding:1px 6px;border-radius:6px;background:var(--divider-color);color:var(--secondary-text-color)}
    </style>
    <div class="sh-ed" dir="${isRTL() ? 'rtl' : 'ltr'}">
      <div class="sh-steps">${STEPS.filter(([k]) => !(this.solo && k === 'panels')).map(([k, n, i]) => `<button data-step="${k}" class="${this._step === k ? 'on' : ''}"><ha-icon icon="${i}"></ha-icon>${t(n)}</button>`).join('')}</div>
      <div class="sh-body"></div>
    </div>`;
    this.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => { this._step = b.dataset.step; this._render(); }));
    const body = this.querySelector('.sh-body');
    if (this.solo && this._step === 'panels') this._step = 'rooms'; // Sweet Home 3D has no panels
    ({ rooms: () => this._rRooms(body), panels: () => this._rPanels(body), look: () => this._rLook(body) })[this._step]();
  }

  /* ================================================================ */
  /* Rooms step                                                        */
  /* ================================================================ */
  _rRooms(body) {
    const rooms = this._rooms;
    if (this._sel >= rooms.length) this._sel = 0;
    // the selected room must be on the floor being edited
    if (rooms[this._sel] && !this._onLv(rooms[this._sel])) {
      if (this._levelFollowsRoom) this._lvl = this._lvOf(rooms[this._sel]);
      else { const i = rooms.findIndex(x => this._onLv(x)); this._sel = i < 0 ? -1 : i; }
    }
    this._levelFollowsRoom = false;
    const r = rooms[this._sel];
    const here = rooms.map((x, i) => [x, i]).filter(([x]) => this._onLv(x));
    const probs = this._problems(), free = this._freeAreas().length;
    body.innerHTML = `<div class="sh-ed">
      <div class="sh-guide-slot"></div>
      <div class="sh-rtools"><div class="sh-floors"></div><span style="flex:1"></span>
        <button class="sh-btn ic" data-undo title="${t('Undo')} (Ctrl+Z)" aria-label="${t('Undo')}"><ha-icon icon="mdi:undo"></ha-icon></button><button class="sh-btn ic" data-redo title="${t('Redo')} (Ctrl+Shift+Z)" aria-label="${t('Redo')}"><ha-icon icon="mdi:redo"></ha-icon></button>
        ${rooms.length ? `<button class="sh-btn" data-grid title="${t('Snap size')}">${t('Grid')} ${this._grid} m</button>` : ''}</div>
      <div class="sh-lvname-slot"></div>
      <div class="sh-rcards">${here.map(([x, i]) => { const [st, warn] = this._roomStatus(x, i, probs); return `<button data-room="${i}" class="sh-rc${i === this._sel ? ' on' : ''}" aria-pressed="${i === this._sel}"><b><i style="background:${COLORS[i % COLORS.length]}"></i><span>${esc(this._roomName(x, i))}</span></b><small class="${warn ? 'warn' : ''}">${esc(st)}</small></button>`; }).join('')}
        <div class="sh-rc add"><button data-add><ha-icon icon="mdi:plus"></ha-icon>${t('Add room')}</button><small>${free && !this._wiz ? `<button class="lnk" data-wiz>${t('Room by room')}</button>` : ''}${free ? `${free && !this._wiz ? ' · ' : ''}<button class="lnk" data-import>${rooms.length ? t('Other areas ({0})', free) : t('All my areas ({0})', free)}</button>` : `<span>${t('Draw it on the plan')}</span>`} · <button class="lnk" data-addgarage>${t('Add a garage')}</button> · <button class="lnk" data-addgarden>${t('Add a garden')}</button></small></div></div>
      <div class="sh-warn-slot"></div>
      ${rooms.length && !r ? `<div class="sh-hint">${t('No rooms on this floor yet: add one, or add your areas.')}</div>` : ''}
      ${r ? `<div class="sh-modes">${MODES.map(([k, n, i]) => `<button data-mode="${k}" class="${this._mode === k ? 'on' : ''}"><ha-icon icon="${i}"></ha-icon>${t(n)}</button>`).join('')}</div>` : ''}
      ${r ? `<div class="sh-hint sh-modehint"></div>` : rooms.length ? '' : `<div class="sh-hint">${t('No rooms yet: the card builds a simple house from your Home Assistant areas on its own. Add rooms to draw your real floor plan.')}</div>`}
      ${r && this._mode === 'entities' && this._lpick ? `<div class="sh-row sh-lpick"><span class="sh-hint" style="flex:1">${esc(this._lmsg || '')}</span><button data-lpdone><ha-icon icon="mdi:check"></ha-icon>${t('Done')}</button></div>` : ''}
      ${r && (this._mode !== 'entities' || this._lpick) ? '<svg class="sh-plan"></svg>' : ''}
      <div class="sh-mode"></div>
    </div>`;
    if (this._wiz) this._wizard(body.querySelector('.sh-guide-slot')); else this._guide(body.querySelector('.sh-guide-slot'));
    if (rooms.length) this._floorBar(body.querySelector('.sh-floors'), body.querySelector('.sh-lvname-slot'));
    this._warnings(body.querySelector('.sh-warn-slot'), probs);
    body.querySelector('[data-undo]').addEventListener('click', () => this._undo());
    body.querySelector('[data-redo]').addEventListener('click', () => this._undo(true));
    this._syncUndo();
    body.querySelector('[data-grid]')?.addEventListener('click', () => { this._grid = this._grid === 0.5 ? 0.25 : this._grid === 0.25 ? 1 : 0.5; this._render(); });
    body.querySelector('[data-add]').addEventListener('click', () => {
      const nr = { name: `Room ${rooms.length + 1}`, rects: [] }; this._setLv(nr, this._lvl); rooms.push(nr); this._sel = rooms.length - 1; this._mode = 'shape'; this._rsel = null; this._emit(); this._render();
    });
    // a garage, ready made: 6 × 6 m (room for two cars) beside the rooms on this floor, with its garage door
    body.querySelector('[data-addgarage]').addEventListener('click', () => {
      const bs = rooms.filter(x => this._lvOf(x) === this._lvl).map(roomBox).filter(Boolean), ox = bs.length ? Math.max(...bs.map(q => q[2])) : 0, oz = bs.length ? Math.min(...bs.map(q => q[1])) : 0;
      const nr = { name: t('Garage'), garage: 'building', rects: [[ox, oz, ox + 6, oz + 6]] }; this._setLv(nr, this._lvl); rooms.push(nr); this._setGarage(nr, 'building');
      this._sel = rooms.length - 1; this._mode = 'shape'; this._rsel = null; this._emit(); this._render();
    });
    // a garden, ready made: no walls of its own, outdoor, grass, a tree, a hedge and a table, along the front of the rooms on this floor
    body.querySelector('[data-addgarden]').addEventListener('click', () => {
      const bs = rooms.filter(x => this._lvOf(x) === this._lvl).map(roomBox).filter(Boolean);
      const x0 = bs.length ? Math.min(...bs.map(q => q[0])) : 0, z0 = bs.length ? Math.max(...bs.map(q => q[3])) : 0, w = bs.length ? Math.max(6, Math.max(...bs.map(q => q[2])) - x0) : 8;
      const nr = { name: t('Garden'), walls: false, outdoor: true, floor: 'grass', rects: [[x0, z0, x0 + w, z0 + 5]] };
      nr.furniture = autoFurnitureConfig(nr, 'Garden'); this._setLv(nr, this._lvl); rooms.push(nr);
      this._sel = rooms.length - 1; this._mode = 'shape'; this._rsel = null; this._emit(); this._render();
    });
    body.querySelector('[data-import]')?.addEventListener('click', () => this._importAreas());
    body.querySelector('[data-wiz]')?.addEventListener('click', () => this._wizStart());
    body.querySelectorAll('[data-room]').forEach(b => b.addEventListener('click', () => this._pickRoom(+b.dataset.room)));
    body.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { this._mode = b.dataset.mode; this._place = null; this._lpick = null; this._fsel = null; this._dsel = null; this._rsel = null; if (this._mode === 'entities') this._seenEnt = true; this._render(); }));
    if (!r) return;
    body.querySelector('[data-lpdone]')?.addEventListener('click', () => { this._lpick = null; this._lmsg = ''; this._render(); });
    const hint = body.querySelector('.sh-modehint');
    const rn = this._roomName(r, this._sel);
    hint.textContent = {
      shape: this._stool === 'wall' ? t('Drag on the grid to draw a separate wall, in any direction (one square = {0} m).', this._grid)
        : this._stool === 'draw' ? t('Drawing the walls of {0}: tap each corner on the plan (one square = {1} m).', rn, this._grid)
        : r.points ? t('Drag the corners of {0} to reshape it, drag inside it to move it. Pick a ready-made shape below to start over.', rn)
        : t('Drag on an empty part of the grid to draw {0} (one square = {1} m). Drag again to add another rectangle (L-shapes). Drag a rectangle to move it, its corner dots to resize it. Tap another room to switch.', rn, this._grid),
      entities: this._lpick ? t(this._lkind(r, this._lpick) === 'strip' ? 'Drag on the plan along where {0} runs. Drag an end to make it longer or shorter, or the middle to move it.' : this._lkind(r, this._lpick) === 'spots' ? 'Tap the plan to add a spot of {0}, drag a spot to move it, tap it again to remove it.' : 'Tap the plan where {0} hangs, or drag it.', this._lname(r, this._lpick))
        : t("What {0} shows in its popup. Devices in its Home Assistant area are found on their own; remove what you don't want or add anything else.", rn),
      furniture: this._place ? t('Tap the plan where it goes: {0}.', t(FURN_TYPES[this._place][0])) : t('Pick a piece below, then tap the plan to place it. Drag a piece to move it and its corner dot to resize it. Link it to an entity so it can be tapped in the 3D view.'),
      doors: t({ door: 'Drag along a wall to add a door. Pick its contact sensor to make it swing open in 3D.', gate: 'Drag along a fence or an outer wall to add a gate. Pick its sensor to make it swing open in 3D.', garage: 'Drag along a wall of the garage to add its garage door. Pick its sensor or cover to make it roll up in 3D.', window: 'Drag along an outer wall to add a window.', opening: 'Drag along a wall between two rooms to open it (no wall, no doorway).', badge: 'Tap where a small lock badge should float.' }[this._dtool]),
    }[this._mode];
    const svg = body.querySelector('.sh-plan');
    if (svg) { svg.setAttribute('tabindex', '0'); svg.setAttribute('aria-label', 'Floor plan'); this._bounds(); this._drawPlan(svg); this._planInput(svg); }
    const box = body.querySelector('.sh-mode');
    ({ shape: () => this._mShape(box, r), entities: () => this._mEntities(box, r), furniture: () => this._mFurniture(box, r), doors: () => this._mDoors(box) })[this._mode]();
  }
  // what a room card says under its name: its shape, devices and furniture, or what needs a look (from Things to check)
  _roomStatus(r, i, probs) {
    if (!hasShape(r)) return [t('No shape yet'), true];
    const n = probs.filter(([j]) => j === i).length;
    if (n) return [t(n > 1 ? '{0} things to check' : '{0} thing to check', n), true];
    const R = this._reg, found = r.area ? discoverRoom(R, r.area) : {}, ids = new Set();
    for (const [key, , fkey] of ROLES) for (const id of this._roleList(r, key, fkey, found)[0]) ids.add(id);
    const f = arr(r.furniture).length;
    return [[r.outdoor ? t('Outdoor') : t('Shape ✓'), ids.size ? t(ids.size > 1 ? '{0} devices' : '{0} device', ids.size) : t('No devices'), ...(f ? [t(f > 1 ? '{0} pieces' : '{0} piece', f)] : [])].join(' · '), false];
  }
  _pickRoom(i) { if (i !== this._sel) { this._sel = i; this._rsel = null; this._fsel = null; this._lpick = null; } this._render(); }

  // areas that are not linked to a room yet
  _freeAreas() {
    const used = new Set(this._rooms.map(r => r.area).filter(Boolean));
    const floorLevel = a => this._hass.floors?.[this._hass.areas[a]?.floor_id]?.level ?? 0;
    return Object.values(this._hass.areas || {}).filter(a => !used.has(a.area_id))
      .sort((a, b) => floorLevel(a.area_id) - floorLevel(b.area_id) || String(a.name).localeCompare(b.name));
  }
  // every area becomes a 4 × 4 m room, in rows next to (or, the first time, instead of) the rooms already drawn
  // (areas on a Home Assistant floor go to that floor's level; the others to the floor being edited)
  _importAreas() {
    const rooms = this._rooms, free = this._freeAreas(); if (!free.length) return;
    const R = this._reg, byLv = new Map();
    for (const a of free) { const l = areaLevel(R, a.area_id) ?? this._lvl; (byLv.get(l) || byLv.set(l, []).get(l)).push(a); }
    const first = rooms.length;
    for (const [l, list] of byLv) {
      const all = rooms.filter(r => this._lvOf(r) === l).map(roomBox).filter(Boolean);
      const ox = all.length ? Math.max(...all.map(q => Math.max(q[0], q[2]))) + 1 : 0;
      const cols = Math.max(1, Math.ceil(Math.sqrt(list.length * 1.3)));
      list.forEach((a, i) => { const nr = { area: a.area_id, rects: [[ox + (i % cols) * 4, Math.floor(i / cols) * 4, ox + (i % cols) * 4 + 4, Math.floor(i / cols) * 4 + 4]] }; this._setLv(nr, l); rooms.push(nr); });
    }
    this._sel = first; this._lvl = this._lvOf(rooms[first]); this._emit(); this._render();
  }

  /* ---------------- room by room ---------------- */
  // A guide through the Home Assistant areas, one at a time: add it (shape, size, which side of the last room it goes)
  // or skip it; a room that is no area can be added on the way. Stop whenever you like; the rooms added stay.
  _wizStart() {
    const list = this._freeAreas().map(a => a.area_id);
    this._wiz = { list, i: 0, shape: 'rect', side: 'right', added: 0, skipped: 0 };
    this._wizSize(); this._mode = 'shape'; this._render();
  }
  // a size that suits the room's name (metres): a starting point, changed in the guide or later on the plan
  _wizSize() {
    const W = this._wiz, a = W.list[W.i], n = roomWords(a ? this._hass.areas[a]?.name || a : W.custom || '');
    const S = [[/living|lounge|salon|family/, 5, 4], [/kitchen/, 3.5, 3], [/dining/, 3.5, 3], [/master|parent/, 4.5, 4], [/bed|kid|child|nursery|guest/, 4, 3.5], [/bath|toilet|wc|shower|powder/, 2.5, 2],
      [/hall|corridor|landing|entr|lobby/, 1.5, 4], [/office|study|work/, 3, 3], [/garage|parking|carport/, 6, 3.5], [/garden|yard/, 8, 5], [/balcony|terrace|patio/, 3, 1.5], [/stair/, 2, 4], [/laundry|storage|closet|pantry|utility/, 2, 2]];
    const m = S.find(([re]) => re.test(n)) || [0, 4, 4]; W.w = m[1]; W.d = m[2];
  }
  _wizard(slot) {
    const W = this._wiz, R = this._reg, a = W.list[W.i], area = a ? this._hass.areas[a] : null, left = W.list.length - W.i;
    const lvl = a ? areaLevel(R, a) ?? this._lvl : this._lvl, floorName = this._levels().find(l => l.level === lvl)?.name || '';
    const anchors = this._rooms.map((r, i) => [r, i]).filter(([r]) => this._lvOf(r) === lvl && roomBox(r));
    if (W.anchor == null || !this._rooms[W.anchor] || this._lvOf(this._rooms[W.anchor]) !== lvl) W.anchor = anchors.length ? anchors[anchors.length - 1][1] : null;
    const prev = k => { if (k === 'rect') return 'M 0 0 L 1.4 0 L 1.4 1 L 0 1 Z'; const o = roomOutline({ points: shapePoints(k, 0, 0, 1.4, 1) }); return 'M ' + o.map(([x, z]) => `${r2(x)} ${r2(z)}`).join(' L ') + ' Z'; };
    const box = document.createElement('div'); box.className = 'sh-box sh-wiz';
    box.innerHTML = `<div class="sh-row"><b style="flex:1">${t('Room by room')}</b><span class="sh-hint">${t('{0} added · {1} skipped · {2} to go', W.added, W.skipped, left)}</span></div>
      ${a || W.customing ? `<div class="sh-wiz-name">${a ? esc(area?.name || a) : `<input data-wname placeholder="${t('Name of the room')}" value="${esc(W.custom || '')}">`}${floorName && this._levels().length > 1 ? `<small>${esc(floorName)}</small>` : ''}</div>
      <div class="sh-hint">${t('Shape')}</div>
      <div class="sh-shapes">${SHAPES.map(([k, n]) => `<button data-wshape="${k}" class="${W.shape === k ? 'on' : ''}" title="${t(n)}" aria-label="${t(n)}"><svg viewBox="-0.15 -0.15 1.7 1.6"><path d="${prev(k)}" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width=".07" stroke-linejoin="round"/></svg></button>`).join('')}</div>
      <div class="sh-row" style="margin-top:6px"><button class="sh-btn" data-wturn title="${t('Turn a quarter clockwise')}"><ha-icon icon="mdi:rotate-right"></ha-icon>${t('Turn')}${W.rot ? ` · ${W.rot * 90}°` : ''}</button></div>
      <div class="sh-row" style="margin-top:8px"><span class="sh-hint">${t('Size')}</span><input data-ww type="number" min="0.5" max="30" step="0.5" value="${W.w}"><span class="sh-hint">×</span><input data-wd type="number" min="0.5" max="30" step="0.5" value="${W.d}"><span class="sh-hint">m</span></div>
      ${anchors.length ? `<div class="sh-row"><span class="sh-hint">${t('Place it')}</span><select data-wside>${[['right', 'to the right of'], ['below', 'below'], ['left', 'to the left of'], ['above', 'above']].map(([v, l]) => `<option value="${v}" ${W.side === v ? 'selected' : ''}>${t(l)}</option>`).join('')}</select>
        <select data-wanchor>${anchors.map(([r, i]) => `<option value="${i}" ${W.anchor === i ? 'selected' : ''}>${esc(this._roomName(r, i))}</option>`).join('')}</select></div>` : `<div class="sh-hint">${t('The first room goes at the top left of the plan.')}</div>`}
      <div class="sh-row" style="margin-top:8px"><button class="sh-btn pri" data-wadd><ha-icon icon="mdi:plus"></ha-icon>${t('Add to the map')}</button>${a ? `<button class="sh-btn" data-wskip><ha-icon icon="mdi:skip-next"></ha-icon>${t('Skip')}</button>` : ''}<span style="flex:1"></span><button class="sh-btn" data-wend>${t('Finish')}</button></div>`
      : `<div class="sh-hint" style="margin:6px 0">${W.added ? t('That was the last area. Drag the rooms on the plan to fine-tune them, then add doors, devices and furniture.') : t('No areas left to add.')}</div>
      <div class="sh-row"><button class="sh-btn pri" data-wend>${t('Finish')}</button></div>`}
      ${!W.customing ? `<div class="sh-row" style="margin-top:6px"><button class="sh-btn" data-wcustom style="font-size:12px"><ha-icon icon="mdi:pencil-plus"></ha-icon>${t('Add a room that isn’t an area')}</button></div>` : ''}
      <div class="sh-hint" style="margin-top:6px">${t('After adding, drag the room on the plan below to move it or its corners to resize it.')}</div>`;
    slot.appendChild(box);
    const q = s => box.querySelector(s);
    box.querySelectorAll('[data-wshape]').forEach(b => b.addEventListener('click', () => { W.shape = b.dataset.wshape; this._render(); }));
    q('[data-ww]')?.addEventListener('change', e => { W.w = Math.max(0.5, Number(e.target.value) || W.w); this._render(); });
    q('[data-wd]')?.addEventListener('change', e => { W.d = Math.max(0.5, Number(e.target.value) || W.d); this._render(); });
    q('[data-wside]')?.addEventListener('change', e => { W.side = e.target.value; this._render(); });
    q('[data-wanchor]')?.addEventListener('change', e => { W.anchor = Number(e.target.value); this._render(); });
    q('[data-wname]')?.addEventListener('input', e => { W.custom = e.target.value; });
    q('[data-wskip]')?.addEventListener('click', () => { W.i++; W.skipped++; W.shape = 'rect'; W.rot = 0; this._wizSize(); this._render(); });
    q('[data-wturn]')?.addEventListener('click', () => { W.rot = ((W.rot || 0) + 1) % 4; this._render(); });
    q('[data-wend]').addEventListener('click', () => { this._wiz = null; this._render(); });
    q('[data-wcustom]')?.addEventListener('click', () => { W.customing = true; W.list.splice(W.i, 0, null); W.custom = ''; this._render(); });
    q('[data-wadd]')?.addEventListener('click', () => this._wizAdd(a, lvl));
  }
  // the room goes beside the chosen one, on the chosen side; if something is already there it moves further along
  // where the next room goes: beside the chosen room, moved further along while something is already there
  // the guide's shape turned a quarter `rot` times (clockwise): its points at x, z, and its width and depth as turned
  _wizDims() { const W = this._wiz; return W.rot % 2 ? [W.d, W.w] : [W.w, W.d]; }
  _wizPts(x, z) {
    const W = this._wiz; if (W.shape === 'rect') return null;
    let P = shapePoints(W.shape, 0, 0, W.w, W.d);
    for (let k = 0; k < (W.rot || 0) % 4; k++) { const b = roomBox({ points: P }); P = P.map(q => [r2(b[0] + (b[3] - q[1])), r2(b[1] + (q[0] - b[0])), ...q.slice(2)]); }
    const b = roomBox({ points: P }); return P.map(q => [r2(q[0] - b[0] + x), r2(q[1] - b[1] + z), ...q.slice(2)]);
  }
  _wizSpot(lvl) {
    const W = this._wiz, rooms = this._rooms, [w, d] = this._wizDims();
    const ab = W.anchor != null && rooms[W.anchor] ? roomBox(rooms[W.anchor]) : null;
    let [x, z] = !ab ? [0, 0] : { right: [ab[2], ab[1]], below: [ab[0], ab[3]], left: [ab[0] - w, ab[1]], above: [ab[0], ab[1] - d] }[W.side];
    const step = { right: [0.5, 0], below: [0, 0.5], left: [-0.5, 0], above: [0, -0.5] }[W.side] || [0.5, 0];
    const taken = rooms.filter(r => this._lvOf(r) === lvl).map(roomBox).filter(Boolean);
    const hits = (x0, z0) => taken.some(b => x0 < b[2] - 1e-6 && x0 + w > b[0] + 1e-6 && z0 < b[3] - 1e-6 && z0 + d > b[1] + 1e-6);
    for (let k = 0; k < 200 && hits(x, z); k++) { x += step[0]; z += step[1]; }
    return [r2(x), r2(z)];
  }
  _wizAdd(a, lvl) {
    const W = this._wiz, rooms = this._rooms, [w, d] = this._wizDims();
    const [x, z] = this._wizSpot(lvl);
    const nr = a ? { area: a } : { name: (W.custom || '').trim() || `${t('Room')} ${rooms.length + 1}` };
    if (W.shape === 'rect') nr.rects = [[x, z, r2(x + w), r2(z + d)]]; else nr.points = this._wizPts(x, z);
    this._setLv(nr, lvl); rooms.push(nr);
    this._sel = rooms.length - 1; this._lvl = lvl; W.anchor = this._sel; W.added++; W.i++; W.shape = 'rect'; W.rot = 0; W.customing = false; W.custom = '';
    if (!a) W.list.splice(W.i - 1, 1), W.i--; // the extra room was no area: the list goes on where it was
    this._wizSize(); this._emit(); this._render();
  }

  /* ---------------- setup guide ---------------- */
  _guide(slot) {
    const rooms = this._rooms, H = this._H;
    if (this._mode === 'shape' && rooms.length) this._seenShape = true;
    const steps = [
      ['Add your rooms', 'Go through your Home Assistant areas one by one: pick the ones you want, give each a shape and a size, and place it next to the last one. Skip any, stop when you like.', rooms.length > 0,
        this._freeAreas().length ? [['wizard', 'mdi:map-marker-path', 'Add my rooms one by one', true], ...(!rooms.length ? [['import', 'mdi:import', 'Add all my areas']] : [])] : []],
      ['Draw each room', 'In Shape mode, move and resize the squares into your floor plan. Draw more rectangles for L-shaped rooms.', rooms.length > 0 && rooms.every(hasShape) && this._seenShape,
        [['go-shape', 'mdi:vector-square', 'Open Shape']]],
      ['Check each room’s devices', 'Devices mode shows what every room found in its area. Remove extras, add what is missing.', !!this._seenEnt,
        [['go-ent', 'mdi:lightbulb-group-outline', 'Open Devices']]],
      ['Add furniture', 'Suggest a set from the room names, then move pieces and link lamps, TVs or fans to their entities.', rooms.some(r => Array.isArray(r.furniture) && r.furniture.length) || !!H.auto_furniture,
        [['suggest-all', 'mdi:auto-fix', 'Suggest furniture for all rooms', true], ['go-furn', 'mdi:sofa-outline', 'Open Furniture']]],
      ['Try it', 'The preview next to this editor updates as you go: tap a room or a piece there to see its popup.', false, []],
    ];
    const done = steps.slice(0, 4).every(s => s[2]);
    if (this._guideOff && rooms.length) return;
    if (done && !this._guideOpen) return;
    const nDone = steps.slice(0, 4).filter(x => x[2]).length;
    const go = k => {
      if (k === 'import') return this._importAreas();
      if (k === 'wizard') return this._wizStart();
      if (k === 'open') { this._guideOpen = true; return this._render(); }
      if (k === 'off') { this._guideOff = true; store.set('sweet-home-guide-off', '1'); return this._render(); }
      if (k === 'suggest-all') { for (const [i, x] of rooms.entries()) if (!Array.isArray(x.furniture) && hasShape(x)) x.furniture = autoFurnitureConfig(x, this._roomName(x, i)); this._emit(); this._mode = 'furniture'; return this._render(); }
      this._mode = { 'go-shape': 'shape', 'go-ent': 'entities', 'go-furn': 'furniture' }[k];
      if (this._mode === 'entities') this._seenEnt = true;
      this._render();
    };
    // with rooms drawn, the guide is one line: how far along, the next step and its button; Guide opens the whole list
    if (rooms.length && !this._guideOpen) {
      const next = steps.slice(0, 4).find(x => !x[2]), b = next[3].find(x => x[3]) || next[3][0];
      const strip = document.createElement('div'); strip.className = 'sh-prog';
      strip.innerHTML = `<b>${t('{0} of 4 done', nDone)}</b><span class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="4" aria-valuenow="${nDone}"><i style="width:${nDone * 25}%"></i></span>
        <span class="nx">${t('Next:')} ${t(next[0])}</span><span style="flex:1"></span>${b ? `<button class="sh-btn pri" data-g="${b[0]}"><ha-icon icon="${b[1]}"></ha-icon>${t(b[2])}</button>` : ''}<button class="sh-btn" data-g="open"><ha-icon icon="mdi:format-list-checks"></ha-icon>${t('Guide')}</button>`;
      slot.appendChild(strip);
      strip.querySelectorAll('[data-g]').forEach(x => x.addEventListener('click', () => go(x.dataset.g)));
      return;
    }
    const det = document.createElement('details'); det.className = 'sh-box sh-guide'; det.open = true;
    det.innerHTML = `<summary><b>${t('Setup guide')}</b><span class="sh-hint">${t('{0} of 4 done', nDone)}</span></summary>
      <ol>${steps.map(([title, d, ok, btns]) => `<li class="${ok ? 'done' : ''}"><ha-icon icon="${ok ? 'mdi:check-circle' : 'mdi:circle-outline'}"></ha-icon><div><b>${t(title)}</b><span class="sh-hint">${t(d)}</span>
        ${btns.length ? `<div class="sh-row">${btns.map(([k, i, n, pri]) => `<button class="sh-btn ${pri ? 'pri' : ''}" data-g="${k}"><ha-icon icon="${i}"></ha-icon>${t(n)}</button>`).join('')}</div>` : ''}</div></li>`).join('')}</ol>
      ${rooms.length ? `<div class="sh-row" style="margin-top:8px"><span style="flex:1"></span><button class="sh-btn" data-g="off">${t('Hide the guide')}</button></div>` : ''}`;
    det.addEventListener('toggle', () => { if (!det.open && rooms.length) { this._guideOpen = false; this._render(); } });
    slot.appendChild(det);
    det.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => go(b.dataset.g)));
  }

  /* ---------------- warnings ---------------- */
  _problems() {
    const R = this._reg, rooms = this._rooms, H = this._H, out = [];
    const has = id => !!this._hass.states[id];
    const areaRoom = {}; rooms.forEach((r, i) => { if (r.area) areaRoom[r.area] = i; });
    rooms.forEach((r, i) => {
      const nm = this._roomName(r, i);
      if (!hasShape(r)) out.push([i, `${nm} has no shape yet: draw it in Shape mode, or it won't show.`]);
      if (r.area && !this._hass.areas?.[r.area]) out.push([i, `${nm} is linked to an area that no longer exists (${r.area}).`]);
      const first = r.area ? rooms.findIndex(x => x.area === r.area) : -1;
      if (first >= 0 && first < i) out.push([i, `${nm} and ${this._roomName(rooms[first], first)} are both linked to the area ${this._hass.areas?.[r.area]?.name || r.area}: its devices show in both. Link one of them to another area, or to none.`]);
      for (const [key] of ROLES) {
        if (r[key] === undefined || r[key] === null) continue;
        for (const e of arr(r[key])) {
          const id = entityId(e); if (!id) continue;
          if (!has(id)) { out.push([i, `${nm}: ${id} was not found.`]); continue; }
          const a = R.areaOf(id); if (a && r.area && a !== r.area && areaRoom[a] != null) out.push([i, `${nm}: ${R.name(id)} is in the area of ${this._roomName(rooms[areaRoom[a]], areaRoom[a])}.`]);
        }
      }
      for (const f of arr(r.furniture)) for (const id of furnEntities(f)) if (!has(id)) out.push([i, `${nm}: the ${String(FURN_TYPES[f.type]?.[0] || f.type).toLowerCase()} is linked to ${id}, which was not found.`]);
    });
    arr(H.doors).forEach(d => { if (d.entity && !has(d.entity)) out.push([null, `Door sensor ${d.entity} was not found.`]); });
    arr(H.lock_badges).forEach(b => { const l = b.lock || b.entity; if (!l) out.push([null, 'A lock badge has no lock yet.']); else if (!has(l)) out.push([null, `Lock ${l} was not found.`]); });
    return out;
  }
  _warnings(slot, probs) {
    const list = probs || this._problems(); if (!list.length) return;
    const det = document.createElement('details'); det.className = 'sh-box sh-warn'; det.open = !!this._warnOpen;
    det.innerHTML = `<summary><b>${t(list.length > 1 ? '{0} things to check' : '{0} thing to check', list.length)}</b><ha-icon icon="mdi:alert-outline"></ha-icon></summary><ul>${list.map(([i, t]) => `<li data-w="${i ?? ''}">${esc(t)}</li>`).join('')}</ul>`;
    det.addEventListener('toggle', () => { this._warnOpen = det.open; });
    det.querySelectorAll('[data-w]').forEach(li => li.addEventListener('click', () => { if (li.dataset.w === '') { this._mode = 'doors'; } else { this._sel = +li.dataset.w; this._levelFollowsRoom = true; if (/not found|area of/.test(li.textContent)) this._mode = /the \w+ is linked/.test(li.textContent) ? 'furniture' : 'entities'; else this._mode = 'shape'; } this._render(); }));
    slot.appendChild(det);
  }

  /* ---------------- the floor plan ---------------- */
  _bounds() {
    const H = this._H, xs = [0, 12], zs = [0, 9];
    for (const r of this._rooms) {
      const b = roomBox(r); if (b) { xs.push(b[0], b[2]); zs.push(b[1], b[3]); }
      for (const f of arr(r.furniture)) { const b = fpBox(footprint(f)); xs.push(b[0], b[2]); zs.push(b[1], b[3]); }
    }
    for (const d of arr(H.doors)) for (const p of [d.from, d.to]) if (p) { xs.push(p[0]); zs.push(p[1]); }
    for (const w of extraWalls(H.extra_walls)) { xs.push(w[0], w[2]); zs.push(w[1], w[3]); }
    if (this._wiz) { const [x0, z0] = this._wizSpot(this._lvl), [ww, wd] = this._wizDims(); xs.push(x0, x0 + ww); zs.push(z0, z0 + wd + 1); } // the next room's preview fits too
    this._B = { minX: Math.min(...xs) - 1, minZ: Math.min(...zs) - 1, maxX: Math.max(...xs) + 2, maxZ: Math.max(...zs) + 2, S: 40 };
    // placing a room's lights: the plan shows that room (and a little around it), so a spot can be put precisely
    const lr = this._mode === 'entities' && this._lpick && roomBox(this._rooms[this._sel] || {});
    if (lr) this._B = { minX: lr[0] - 0.6, minZ: lr[1] - 0.6, maxX: lr[2] + 0.6, maxZ: lr[3] + 0.6, S: 60 };
  }
  _drawPlan(svg) {
    const B = this._B, S = B.S, H = this._H, rooms = this._rooms, g = this._grid;
    const X = x => r2((x - B.minX) * S), Z = z => r2((z - B.minZ) * S);
    svg.setAttribute('viewBox', `0 0 ${(B.maxX - B.minX) * S} ${(B.maxZ - B.minZ) * S}`);
    let h = '';
    const x0 = Math.ceil(B.minX / g) * g, z0 = Math.ceil(B.minZ / g) * g;
    for (let x = x0; x <= B.maxX + 1e-6; x += g) h += `<line x1="${X(x)}" y1="0" x2="${X(x)}" y2="${Z(B.maxZ)}" stroke="var(--divider-color)" stroke-width="${Math.abs(x - Math.round(x)) < 1e-6 ? 1.2 : 0.4}"/>`;
    for (let z = z0; z <= B.maxZ + 1e-6; z += g) h += `<line x1="0" y1="${Z(z)}" x2="${X(B.maxX)}" y2="${Z(z)}" stroke="var(--divider-color)" stroke-width="${Math.abs(z - Math.round(z)) < 1e-6 ? 1.2 : 0.4}"/>`;
    const shape = this._mode === 'shape';
    const pathOf = poly => 'M ' + poly.map(([x, z]) => `${X(x)} ${Z(z)}`).join(' L ') + ' Z';
    rooms.forEach((r, i) => { // rooms drawn as outlines
      const poly = roomOutline(r); if (!poly) return;
      const c = COLORS[i % COLORS.length], on = i === this._sel;
      if (!this._onLv(r)) { h += `<path d="${pathOf(poly)}" fill="none" stroke="var(--secondary-text-color)" stroke-opacity=".45" stroke-dasharray="4 5" pointer-events="none"/>`; return; }
      h += `<path d="${pathOf(poly)}" fill="${c}" fill-opacity="${on ? (shape ? 0.42 : 0.28) : 0.14}" stroke="${c}" stroke-width="${on ? 2.5 : 1.2}" stroke-linejoin="round"/>`;
    });
    rooms.forEach((r, i) => (roomOutline(r) ? [] : r.rects || []).forEach(([x1, z1, x2, z2], k) => {
      const c = COLORS[i % COLORS.length], on = i === this._sel;
      if (!this._onLv(r)) { h += `<rect x="${X(Math.min(x1, x2))}" y="${Z(Math.min(z1, z2))}" width="${Math.abs(x2 - x1) * S}" height="${Math.abs(z2 - z1) * S}" fill="none" stroke="var(--secondary-text-color)" stroke-opacity=".45" stroke-dasharray="4 5" pointer-events="none"/>`; return; }
      h += `<rect x="${X(Math.min(x1, x2))}" y="${Z(Math.min(z1, z2))}" width="${Math.abs(x2 - x1) * S}" height="${Math.abs(z2 - z1) * S}" fill="${c}" fill-opacity="${on ? (shape ? 0.42 : 0.28) : 0.14}" stroke="${c}" stroke-width="${on && shape && k === this._rsel ? 4 : on ? 2.5 : 1.2}"/>`;
    }));
    // walls as the card will draw them (dark), windows (blue), railings (dashed)
    const wl = this._walls();
    // separate walls: full (dark), half (dashed), glass (light blue); the selected one is highlighted
    const ew = arr(H.extra_walls);
    ew.forEach((w, i) => {
      if (!this._onLv(Array.isArray(w) ? w : w || {})) return;
      const pieces = extraWalls([w]), ty = pieces[0]?.[4], on = this._mode === 'shape' && this._stool === 'wall' && this._wsel === i;
      for (const [x1, z1, x2, z2] of pieces) h += `<line x1="${X(x1)}" y1="${Z(z1)}" x2="${X(x2)}" y2="${Z(z2)}" stroke="${on ? 'var(--primary-color)' : ty === 'glass' ? '#7dd3fc' : ty === 'fence' ? '#a16207' : 'var(--primary-text-color)'}" stroke-opacity="${on ? 1 : 0.75}" stroke-width="${on ? 8 : ty === 'half' || ty === 'fence' ? 4 : 6}" ${ty === 'half' ? 'stroke-dasharray="7 5"' : ty === 'fence' ? 'stroke-dasharray="2 4"' : ''} stroke-linecap="round" pointer-events="none"/>`;
    });
    for (const [x1, z1, x2, z2, t] of wl) h += `<line x1="${X(x1)}" y1="${Z(z1)}" x2="${X(x2)}" y2="${Z(z2)}" stroke="${t === 'win' ? '#38bdf8' : 'var(--primary-text-color)'}" stroke-opacity="${t === 'win' ? 0.9 : 0.55}" stroke-width="${t === 'win' ? 5 : 4}" ${t === 'rail' ? 'stroke-dasharray="6 6"' : ''} stroke-linecap="round" pointer-events="none"/>`;
    // furniture
    const fur = this._mode === 'furniture' || this._mode === 'doors';
    rooms.forEach((r, i) => this._onLv(r) && arr(r.furniture).forEach((f, k) => {
      const fp = footprint(f), on = i === this._sel && k === this._fsel && this._mode === 'furniture', linked = furnEntities(f).length;
      const st = `fill="${linked ? 'var(--primary-color)' : 'var(--primary-text-color)'}" fill-opacity="${on ? 0.5 : fur ? (linked ? 0.32 : 0.16) : 0.08}" stroke="${on ? 'var(--primary-color)' : 'var(--primary-text-color)'}" stroke-opacity="${fur ? 0.7 : 0.25}" stroke-width="${on ? 3 : 1}" ${f.type === 'fan' ? 'stroke-dasharray="5 4"' : ''}`;
      if (f.type === 'sprinkler') h += `<circle cx="${X(fp.circle[0])}" cy="${Z(fp.circle[1])}" r="${N(f.radius, 2) * S}" fill="#38bdf8" fill-opacity=".08" stroke="#38bdf8" stroke-opacity=".5" stroke-dasharray="4 4" pointer-events="none"/>`;
      if (fp.circle) h += `<circle cx="${X(fp.circle[0])}" cy="${Z(fp.circle[1])}" r="${fp.circle[2] * S}" ${st}/>`;
      else { // paths and raised beds show their surface's colour
        const sw = (f.type === 'path' ? SURFACES.find(x => x[0] === (f.surface || 'stone')) : f.type === 'planter' ? SURFACES.find(x => x[0] === (f.fill || 'bark')) : null)?.[2];
        h += `<rect x="${X(fp.rect[0])}" y="${Z(fp.rect[1])}" width="${(fp.rect[2] - fp.rect[0]) * S}" height="${(fp.rect[3] - fp.rect[1]) * S}" rx="3" ${sw ? st.replace(/fill="[^"]*" fill-opacity="[^"]*"/, `fill="${sw}" fill-opacity="${on ? 0.85 : 0.6}"`) : st}/>`;
      }
      if (f.type === 'stairs' && fp.rect) { // the steps
        const [a, b2, c, d] = fp.rect, n = Math.max(2, Math.min(30, N(f.steps, 10))), ax = (f.axis || 'x') === 'x';
        const rev = (f.reverse === true) !== !!stairsUp(f), [tx, tz] = ax ? [rev ? a : c, (b2 + d) / 2] : [(a + c) / 2, rev ? b2 : d]; // a tick on the end the flight climbs to
        if (fur) h += `<circle cx="${X(tx)}" cy="${Z(tz)}" r="4" fill="var(--primary-text-color)" fill-opacity=".7" pointer-events="none"/>`;
        for (let j = 1; j < n; j++) { const t = j / n; h += ax ? `<line x1="${X(a + (c - a) * t)}" y1="${Z(b2)}" x2="${X(a + (c - a) * t)}" y2="${Z(d)}" stroke="var(--primary-text-color)" stroke-opacity=".45" pointer-events="none"/>` : `<line x1="${X(a)}" y1="${Z(b2 + (d - b2) * t)}" x2="${X(c)}" y2="${Z(b2 + (d - b2) * t)}" stroke="var(--primary-text-color)" stroke-opacity=".45" pointer-events="none"/>`; }
      }
      if (fur) {
        const b = fpBox(fp), dir = f.head || f.back || f.face || f.facing;
        if ((dir || f.type === 'car' || f.type === 'vacuum') && ['bed', 'sofa', 'chair', 'tv', 'car', 'vacuum', 'nightstand', 'ac', 'bench', 'shed', ...FRONTED].includes(f.type)) { // a tick on the side the piece's back / head / screen / front is on
          const [cx, cz] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], e = { n: [cx, b[1]], s: [cx, b[3]], e: [b[2], cz], w: [b[0], cz] }[f.type === 'tv' ? { n: 's', s: 'n', e: 'w', w: 'e' }[dir] : dir || (f.type === 'vacuum' ? 's' : 'n')];
          if (e) h += `<circle cx="${X(e[0])}" cy="${Z(e[1])}" r="4" fill="var(--primary-text-color)" fill-opacity=".7" pointer-events="none"/>`;
        }
        if (linked) h += `<circle cx="${X(b[2])}" cy="${Z(b[1])}" r="5" fill="var(--primary-color)" stroke="var(--card-background-color)" stroke-width="1.5" pointer-events="none"/>`;
      }
    }));
    // house-level furniture (YAML only): faint
    for (const f of arr(H.furniture)) { const b = fpBox(footprint(f)); h += `<rect x="${X(b[0])}" y="${Z(b[1])}" width="${(b[2] - b[0]) * S}" height="${(b[3] - b[1]) * S}" fill="none" stroke="var(--secondary-text-color)" stroke-dasharray="3 3" pointer-events="none"/>`; }
    // doors, openings, badges
    const dsel = this._dsel, dOn = (k, i) => this._mode === 'doors' && dsel && dsel.k === k && dsel.i === i;
    arr(H.openings).forEach((o, i) => { if (this._onLv(o)) h += `<line x1="${X(o[0])}" y1="${Z(o[1])}" x2="${X(o[2])}" y2="${Z(o[3])}" stroke="#a3e635" stroke-width="${dOn('opening', i) ? 9 : 6}" stroke-dasharray="4 4" stroke-linecap="round"/>`; });
    if (Array.isArray(H.windows)) H.windows.forEach((w, i) => { if (dOn('window', i) && this._onLv(w)) h += `<line x1="${X(w[0])}" y1="${Z(w[1])}" x2="${X(w[2])}" y2="${Z(w[3])}" stroke="#38bdf8" stroke-width="10" stroke-opacity=".5" stroke-linecap="round"/>`; });
    arr(H.doors).forEach((d, i) => {
      if (!d.from || !d.to || !this._onLv(d)) return; const on = dOn('door', i);
      const dc = d.gate ? '#ca8a04' : d.garage ? '#94a3b8' : d.style ? '#38bdf8' : '#fb923c'; // a gate: amber; a garage door: grey; a glass door: light blue
      h += `<line x1="${X(d.from[0])}" y1="${Z(d.from[1])}" x2="${X(d.to[0])}" y2="${Z(d.to[1])}" stroke="${dc}" stroke-width="${on ? 9 : 6}" stroke-linecap="round" ${d.entity ? '' : 'stroke-dasharray="10 4"'}/>`;
      if (d.garage || d.style === 'sliding') return; // a garage door rolls up, a sliding door slides: no swing to draw
      const L = Math.hypot(d.to[0] - d.from[0], d.to[1] - d.from[1]) * S, sw = (d.side ?? 1) > 0 ? 1 : 0;
      h += `<path d="M ${X(d.to[0])} ${Z(d.to[1])} A ${L} ${L} 0 0 ${sw} ${X(d.from[0]) + (Z(d.to[1]) - Z(d.from[1])) * (sw ? -1 : 1)} ${Z(d.from[1]) + (X(d.to[0]) - X(d.from[0])) * (sw ? 1 : -1)}" fill="none" stroke="${dc}" stroke-opacity=".5" stroke-dasharray="4 4" pointer-events="none"/>`;
    });
    arr(H.lock_badges).forEach((b, i) => { if (this._onLv(b)) h += `<circle cx="${X(N(b.x, 0))}" cy="${Z(N(b.z, 0))}" r="${dOn('badge', i) ? 10 : 7}" fill="#34d399" stroke="var(--card-background-color)" stroke-width="2"/>`; });
    // room names
    rooms.forEach((r, i) => { const q = shapeOf(r).rects[0]; if (q && this._onLv(r)) h += `<text x="${X((q[0] + q[2]) / 2)}" y="${Z((q[1] + q[3]) / 2)}" text-anchor="middle" dominant-baseline="middle" font-size="${S * 0.38}" font-weight="${i === this._sel ? 700 : 400}" fill="var(--primary-text-color)" pointer-events="none" paint-order="stroke" stroke="var(--secondary-background-color)" stroke-width="4">${esc(this._roomName(r, i))}</text>`; });
    if (this._mode === 'entities' && this._lpick) h += this._lightMarks(X, Z);
    // handles: corners of the selected rectangle (Shape) or piece (Furniture)
    for (const [x, z] of this._handles()) h += `<circle cx="${X(x)}" cy="${Z(z)}" r="8" fill="var(--card-background-color)" stroke="var(--primary-color)" stroke-width="3"/>`;
    if (shape && this._psel != null && rooms[this._sel]?.points?.[this._psel]) { const [x, z] = rooms[this._sel].points[this._psel]; h += `<circle cx="${X(x)}" cy="${Z(z)}" r="8" fill="var(--primary-color)" stroke="var(--card-background-color)" stroke-width="2" pointer-events="none"/>`; }
    // the middle of each edge of an outline: drag it to bend the edge, tap it to add a corner
    for (const [x, z] of this._midHandles()) h += `<rect x="${X(x) - 6}" y="${Z(z) - 6}" width="12" height="12" rx="3" fill="var(--primary-color)" fill-opacity=".85" stroke="var(--card-background-color)" stroke-width="2"/>`;
    // drawing a room's walls: the corners so far, and the next wall following the pointer
    if (this._mode === 'shape' && this._stool === 'draw' && this._draft?.length) {
      const D = this._draft, pts = [...D, ...(this._hover ? [this._hover] : [])];
      h += `<polyline points="${pts.map(([x, z]) => `${X(x)},${Z(z)}`).join(' ')}" fill="none" stroke="var(--primary-color)" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`;
      if (D.length >= 3) h += `<line x1="${X(pts[pts.length - 1][0])}" y1="${Z(pts[pts.length - 1][1])}" x2="${X(D[0][0])}" y2="${Z(D[0][1])}" stroke="var(--primary-color)" stroke-opacity=".4" stroke-width="2" stroke-dasharray="6 6"/>`;
      D.forEach(([x, z], i) => { h += `<circle cx="${X(x)}" cy="${Z(z)}" r="${i ? 6 : 10}" fill="${i ? 'var(--card-background-color)' : 'var(--primary-color)'}" stroke="var(--primary-color)" stroke-width="3" pointer-events="none"/>`; });
      if (this._hover && D.length) { const [ax, az] = D[D.length - 1], [bx, bz] = this._hover; h += `<text x="${X((ax + bx) / 2)}" y="${Z((az + bz) / 2) - 8}" text-anchor="middle" font-size="12" fill="var(--primary-color)" pointer-events="none" paint-order="stroke" stroke="var(--secondary-background-color)" stroke-width="3">${r2(Math.hypot(bx - ax, bz - az))} m</text>`; }
    }
    // room by room: where the next room will go (dashed, with its name)
    const W = this._wiz, wa = W && (W.list[W.i] || W.customing ? W.list[W.i] : undefined);
    if (W && (wa || W.customing)) {
      const lv = wa ? areaLevel(this._reg, wa) ?? this._lvl : this._lvl;
      if (lv === this._lvl) {
        const [x0, z0] = this._wizSpot(lv), [ww, wd] = this._wizDims(), poly = W.shape === 'rect' ? [[x0, z0], [x0 + ww, z0], [x0 + ww, z0 + wd], [x0, z0 + wd]] : roomOutline({ points: this._wizPts(x0, z0) });
        h += `<path d="${pathOf(poly)}" fill="var(--primary-color)" fill-opacity=".1" stroke="var(--primary-color)" stroke-width="2.5" stroke-dasharray="8 6" pointer-events="none"/>`;
        h += `<text x="${X(x0 + ww / 2)}" y="${Z(z0 + wd / 2)}" text-anchor="middle" dominant-baseline="middle" font-size="${S * 0.36}" fill="var(--primary-color)" pointer-events="none">${esc(wa ? this._hass.areas[wa]?.name || wa : W.custom || t('New room'))}</text>`;
      }
    }
    // what is being drawn right now
    if (this._ghost) {
      const q = this._ghost;
      if (q.length === 4 && (this._mode !== 'shape' || this._stool === 'wall')) h += `<line x1="${X(q[0])}" y1="${Z(q[1])}" x2="${X(q[2])}" y2="${Z(q[3])}" stroke="var(--primary-color)" stroke-width="7" stroke-dasharray="8 6" stroke-linecap="round"/>`;
      else h += `<rect fill="none" stroke="var(--primary-color)" stroke-width="3" stroke-dasharray="8 6" x="${X(Math.min(q[0], q[2]))}" y="${Z(Math.min(q[1], q[3]))}" width="${Math.abs(q[2] - q[0]) * S}" height="${Math.abs(q[3] - q[1]) * S}"/>`;
    }
    svg.innerHTML = h;
  }
  _walls() {
    const H = this._H;
    if (Array.isArray(H.walls) && H.walls.length) return H.walls;
    const rooms = this._rooms.map((r, i) => ({ id: roomIdOf(r, i, this._hass), ...shapeOf(r), outdoor: r.outdoor ?? (garageOf(r) ? garageOf(r) === 'open' : /garden|yard|patio|terrace|balcony|outside|outdoor/.test(roomWords(this._roomName(r, i)))), garage: garageOf(r), noWalls: r.walls === false || garageOf(r) === 'open', lv: this._lvOf(r) })).filter(r => r.rects.length && r.lv === this._lvl);
    const doorSegs = arr(H.doors).filter(d => d.from && d.to && this._onLv(d)).map(d => this._snapSeg([...d.from, ...d.to]));
    const wins = Array.isArray(H.windows) ? H.windows.filter(w => this._onLv(w)) : null;
    try { const gaps = [...arr(H.openings).filter(o => this._onLv(o)).map(o => o.slice(0, 4)), ...doorSegs.map(q => q.slice(0, 4))]; return cutNear(wallsFromRooms(rooms, { ...H, doorways: H.doorways ?? 'none', openings: gaps, windows: wins ? (wins.length ? wins : 'none') : H.windows }), gaps); } catch (e) { return []; }
  }
  _handles() {
    const r = this._rooms[this._sel]; if (!r) return [];
    if (this._mode === 'shape' && this._stool === 'wall') { const w = arr(this._H.extra_walls)[this._wsel]; const o = Array.isArray(w) ? { from: [w[0], w[1]], to: [w[2], w[3]] } : w; return o?.from && o?.to ? [o.from, o.to] : []; }
    if (this._mode === 'shape' && this._stool === 'draw') return []; // drawing: the old corners don't get in the way
    if (this._mode === 'shape' && r.points) return r.points.map(p => [p[0], p[1]]);
    if (this._mode === 'shape' && this._rsel != null) { const q = r.rects?.[this._rsel]; if (q) return [[q[0], q[1]], [q[2], q[1]], [q[0], q[3]], [q[2], q[3]]]; }
    if (this._mode === 'furniture' && this._fsel != null) {
      const f = arr(r.furniture)[this._fsel]; if (!f) return [];
      const fp = footprint(f), b = fpBox(fp);
      if (fp.circle || ['chair', 'charger'].includes(f.type)) return [];
      return [[b[2], b[3]]];
    }
    return [];
  }

  // the bend handles of the selected outline: the middle of each edge (on the arc for a bent one)
  _midHandles() {
    const r = this._rooms[this._sel]; if (this._mode !== 'shape' || this._stool === 'wall' || this._stool === 'draw' || !r?.points || !this._onLv(r)) return [];
    const P = r.points, sg = polyArea(P) >= 0 ? 1 : -1;
    return P.map((a, i) => { const b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, bow = Number(a[2]) || 0; return [(a[0] + b[0]) / 2 + sg * (b[1] - a[1]) / L * bow, (a[1] + b[1]) / 2 - sg * (b[0] - a[0]) / L * bow]; });
  }
  // all pointer work on the plan: what a press starts depends on the mode and on what is under it
  _planInput(svg) {
    const g = () => this._grid, snap = v => r2(Math.round(v / g()) * g());
    const pt = e => { const b = svg.getBoundingClientRect(), B = this._B; return [B.minX + (e.clientX - b.left) / b.width * (B.maxX - B.minX), B.minZ + (e.clientY - b.top) / b.height * (B.maxZ - B.minZ)]; };
    const tol = () => { const b = svg.getBoundingClientRect(); return Math.max(0.2, 16 * (this._B.maxX - this._B.minX) / Math.max(1, b.width)); }; // ~16 px
    let op = null;
    svg.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      const p = pt(e); op = this._startOp(p, tol(), snap); if (!op) return;
      op.p0 = p; op.moved = false; svg.setPointerCapture(e.pointerId); e.preventDefault();
    });
    svg.addEventListener('pointermove', e => {
      if (!op && this._mode === 'shape' && this._stool === 'draw' && this._draft?.length) { // the next wall follows the pointer
        this._hover = this._drawSnap(pt(e), snap); if (!this._hoverRaf) this._hoverRaf = requestAnimationFrame(() => { this._hoverRaf = null; this._drawPlan(svg); }); return;
      }
      if (!op) return; const p = pt(e);
      if (!op.moved && Math.hypot(p[0] - op.p0[0], p[1] - op.p0[1]) < tol() * 0.5) return;
      // a fast mouse sends far more moves than the screen shows: the plan is drawn once per frame
      op.moved = true; op.move?.(p); if (!this._moveRaf) this._moveRaf = requestAnimationFrame(() => { this._moveRaf = null; if (op && svg.isConnected) this._drawPlan(svg); });
    });
    const end = e => {
      if (!op) return; const o = op; op = null; this._ghost = null; if (this._moveRaf) { cancelAnimationFrame(this._moveRaf); this._moveRaf = null; }
      const changed = o.end ? o.end(o.moved, pt(e)) : o.moved;
      if (changed) this._emit();
      this._render();
    };
    svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', () => { op = null; this._ghost = null; this._render(); });
  }
  _roomAt(p) {
    const rooms = this._rooms;
    const hit = r => { const { poly, rects } = shapeOf(r); return poly ? inPoly(p[0], p[1], poly) : rects.some(q => inBox(p, q)); };
    if (rooms[this._sel] && this._onLv(rooms[this._sel]) && hit(rooms[this._sel])) return this._sel;
    const i = rooms.findIndex(r => this._onLv(r) && hit(r)); return i < 0 ? null : i;
  }
  _startOp(p, tol, snap) {
    const rooms = this._rooms, r = rooms[this._sel], H = this._H;
    const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
    if (this._mode === 'entities') return this._lightOp(r, p, tol);
    if (this._mode === 'shape' && this._stool === 'wall') return this._wallOp(p, tol, snap);
    if (this._mode === 'shape' && this._stool === 'draw') return { end: (moved, m) => this._drawTap(m, tol, snap) };
    if (this._mode === 'shape' && r?.points) return this._outlineOp(r, p, near, snap);
    if (this._mode === 'shape') {
      // 1. a corner of the selected rectangle: resize
      const q = r.rects?.[this._rsel];
      if (q) for (const [cx, cz] of this._handles()) if (near(p, [cx, cz])) {
        const fx = cx === q[0] ? q[2] : q[0], fz = cz === q[1] ? q[3] : q[1];
        return { move: m => { const x = snap(m[0]), z = snap(m[1]); if (Math.abs(x - fx) >= this._grid && Math.abs(z - fz) >= this._grid) r.rects[this._rsel] = [Math.min(x, fx), Math.min(z, fz), Math.max(x, fx), Math.max(z, fz)]; } };
      }
      // 2. a rectangle of the selected room: select it, drag to move
      const k = (r.rects || []).findIndex(qq => inBox(p, qq));
      if (k >= 0) {
        const orig = r.rects[k].slice();
        return { move: m => { this._rsel = k; const dx = snap(m[0] - p[0]), dz = snap(m[1] - p[1]); r.rects[k] = [r2(orig[0] + dx), r2(orig[1] + dz), r2(orig[2] + dx), r2(orig[3] + dz)]; },
          end: moved => { this._rsel = k; return moved; } };
      }
      // 3. anywhere else: draw a new rectangle for the selected room (a tap on another room selects it instead)
      const other = this._roomAt(p);
      const a = [snap(p[0]), snap(p[1])];
      return {
        move: m => { this._ghost = [a[0], a[1], snap(m[0]), snap(m[1])]; },
        end: (moved, m) => {
          if (!moved) { if (other != null && other !== this._sel) { this._sel = other; this._rsel = null; } else this._rsel = null; return false; }
          const b = [snap(m[0]), snap(m[1])];
          if (Math.abs(b[0] - a[0]) < this._grid || Math.abs(b[1] - a[1]) < this._grid) return false;
          (r.rects ||= []).push([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
          this._rsel = r.rects.length - 1; return true;
        },
      };
    }
    if (this._mode === 'furniture') {
      // placing a new piece: it goes into the room under the tap
      if (this._place) return { end: (moved, m) => { const i = this._roomAt(m) ?? this._sel; this._addPiece(i, this._place, snap(m[0]), snap(m[1])); this._place = null; return true; } };
      // the resize dot of the selected piece
      const f = arr(r.furniture)[this._fsel];
      if (f) for (const hd of this._handles()) if (near(p, hd)) {
        const b = fpBox(footprint(f));
        // the size changes by the grid steps dragged, on each side on its own: a side not dragged keeps its exact size
        const step = v => Math.round(v / this._grid) * this._grid;
        return { move: m => sizePiece(f, b[0], b[1], r2(Math.max(b[0] + 0.1, b[2] + step(m[0] - hd[0]))), r2(Math.max(b[1] + 0.1, b[3] + step(m[1] - hd[1])))) };
      }
      // a piece (the selected room's first, then any room's, topmost first): select it and drag to move
      const hit = this._pieceAt(p, tol * 0.4);
      if (hit) {
        const [ri, fi] = hit, pc = rooms[ri].furniture[fi], start = JSON.stringify(pc), orig = JSON.parse(start);
        return {
          // moved by whole grid steps, then pulled flat against a wall that is close (see _toWall)
          move: m => {
            this._sel = ri; this._fsel = fi; const dx = snap(m[0] - p[0]), dz = snap(m[1] - p[1]);
            for (const k of ['x', 'z', 'from', 'to']) if (orig[k] !== undefined) pc[k] = clone(orig[k]);
            movePiece(pc, dx, dz); this._toWall(pc);
          },
          end: () => {
            this._sel = ri; this._fsel = fi;
            if (JSON.stringify(pc) === start) return false;
            // dropped in another room: it belongs to that room now
            const b = fpBox(footprint(pc)), to = this._roomAt([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]);
            if (to != null && to !== ri) { rooms[ri].furniture.splice(fi, 1); const l = this._ownFurniture(to); l.push(pc); this._sel = to; this._fsel = l.length - 1; }
            return true;
          },
        };
      }
      const i = this._roomAt(p);
      return { end: () => { if (i != null) this._sel = i; this._fsel = null; return false; } };
    }
    if (this._mode === 'doors') {
      // an existing door, window, opening or lock badge: select it, drag to move it
      const item = this._doorItemAt(p, tol);
      if (item) {
        const key = { door: 'doors', window: 'windows', opening: 'openings', badge: 'lock_badges' }[item.k], o = H[key][item.i], start = JSON.stringify(o);
        const orig = JSON.parse(start);
        return {
          move: m => {
            this._dsel = item; const dx = snap(m[0] - p[0]), dz = snap(m[1] - p[1]);
            if (item.k === 'badge') { o.x = r2(N(orig.x, 0) + dx); o.z = r2(N(orig.z, 0) + dz); }
            else if (item.k === 'door') { const q = this._snapSeg([orig.from[0] + dx, orig.from[1] + dz, orig.to[0] + dx, orig.to[1] + dz]).map(r2); o.from = [q[0], q[1]]; o.to = [q[2], q[3]]; }
            else {
              const t = [orig[0] + dx, orig[1] + dz, orig[2] + dx, orig[3] + dz], na = this._nearWall([t[0], t[1]]), nb = this._nearWall([t[2], t[3]]);
              // on a bent wall each end stays on the arc; else the whole segment goes onto its wall line
              const q = na && nb && (this._bentPiece(na.seg) || this._bentPiece(nb.seg)) ? [...na.pt, ...nb.pt] : this._snapSeg(t).map(r2);
              o[0] = q[0]; o[1] = q[1]; o[2] = q[2]; o[3] = q[3];
            }
          },
          end: () => { this._dsel = item; return JSON.stringify(o) !== start; },
        };
      }
      if (this._dtool === 'badge') return { end: (moved, m) => { const b = { lock: '', x: snap(m[0]), z: snap(m[1]) }; this._setLv(b, this._lvl); (H.lock_badges ||= []).push(b); this._dsel = { k: 'badge', i: H.lock_badges.length - 1 }; return true; } };
      const a = [snap(p[0]), snap(p[1])], nw = this._nearWall(p), bent = nw && this._bentPiece(nw.seg), sl = bent ? null : this._slantAt(p);
      const seg = m => {
        if (bent) { const e = this._nearWall(m, 1.5); return [...nw.pt, ...(e ? e.pt : [r2(m[0]), r2(m[1])])]; } // on a bent wall: from point to point of the arc
        if (sl) { const on = v => { const t = Math.round((v[0] * sl.dx + v[1] * sl.dz) / 0.05) * 0.05; return [r2(-sl.c * sl.dz + t * sl.dx), r2(sl.c * sl.dx + t * sl.dz)]; }; return [...on(p), ...on(m)]; } // along a slanted wall
        const b = [snap(m[0]), snap(m[1])]; return Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? [a[0], a[1], b[0], a[1]] : [a[0], a[1], a[0], b[1]];
      };
      return {
        move: m => { this._ghost = bent ? seg(m) : this._snapSeg(seg(m)); },
        end: (moved, m) => {
          if (!moved) { this._dsel = null; return false; }
          const s = bent ? seg(m) : this._snapSeg(seg(m)); if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 0.4) return false;
          if (this._dtool === 'door' || this._dtool === 'gate' || this._dtool === 'garage') { const d = { from: [s[0], s[1]], to: [s[2], s[3]], ...(this._dtool === 'gate' ? { gate: true } : this._dtool === 'garage' ? { garage: true } : {}) }; this._setLv(d, this._lvl); (H.doors ||= []).push(d); this._dsel = { k: 'door', i: H.doors.length - 1 }; }
          else if (this._dtool === 'window') { if (!Array.isArray(H.windows)) H.windows = []; this._setLv(s, this._lvl); H.windows.push(s); this._dsel = { k: 'window', i: H.windows.length - 1 }; }
          else { this._setLv(s, this._lvl); (H.openings ||= []).push(s); this._dsel = { k: 'opening', i: H.openings.length - 1 }; }
          return true;
        },
      };
    }
    return null;
  }
  // every line a wall stands on, on this floor: room edges (any direction) and separate walls
  _wallSegsHere() {
    const out = [];
    for (const r of this._rooms) if (this._onLv(r)) {
      const { poly, rects } = shapeOf(r);
      if (poly) poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]; out.push([a[0], a[1], b[0], b[1]]); });
      else for (const [x1, z1, x2, z2] of rects) out.push([x1, z1, x2, z1], [x1, z2, x2, z2], [x1, z1, x1, z2], [x2, z1, x2, z2]);
    }
    for (const w of extraWalls(this._H.extra_walls)) if ((Number(w[5]) || 0) === this._lvl) out.push(w.slice(0, 4));
    return out;
  }
  // a door / window / opening segment goes onto the nearest wall line of this floor that runs its way (within 0.4 m)
  _snapSeg(q) {
    const me = lineOf(q[0], q[1], q[2], q[3]); if (!me) return q;
    const mx = (q[0] + q[2]) / 2, mz = (q[1] + q[3]) / 2;
    let best = null;
    for (const s of this._wallSegsHere()) {
      const l = lineOf(...s); if (!l || Math.abs(Math.sin(l.ang - me.ang)) > 0.09) continue;
      const t0 = q[0] * l.dx + q[1] * l.dz, t1 = q[2] * l.dx + q[3] * l.dz;
      if (Math.max(t0, t1) < l.a + 0.05 || Math.min(t0, t1) > l.b - 0.05) continue;
      const d = Math.abs(-mx * l.dz + mz * l.dx - l.c); if (d <= 0.4 && (!best || d < best[0])) best = [d, l];
    }
    if (!best) return q;
    const l = best[1], on = t => [r2(-l.c * l.dz + t * l.dx), r2(l.c * l.dx + t * l.dz)];
    return [...on(q[0] * l.dx + q[1] * l.dz), ...on(q[2] * l.dx + q[3] * l.dz), ...q.slice(4)];
  }
  // the nearest point on a wall of this floor within `max` metres: {pt, seg}, or null
  _nearWall(p, max = 0.45) {
    let best = null;
    for (const s of this._wallSegsHere()) {
      const dx = s[2] - s[0], dz = s[3] - s[1], L = dx * dx + dz * dz; if (!L) continue;
      const t = Math.max(0, Math.min(1, ((p[0] - s[0]) * dx + (p[1] - s[1]) * dz) / L)), q = [s[0] + t * dx, s[1] + t * dz], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d <= max && (!best || d < best.d)) best = { d, pt: [r2(q[0]), r2(q[1])], seg: s };
    }
    return best;
  }
  // a bent wall is many short pieces: is this one of them?
  _bentPiece(s) { return Math.hypot(s[2] - s[0], s[3] - s[1]) < 0.6 && s[0] !== s[2] && s[1] !== s[3]; }
  // a slanted wall under the press (doors and windows are drawn along it), or null
  _slantAt(p) {
    for (const s of this._wallSegsHere()) {
      const l = lineOf(...s); if (!l || l.dx === 0 || l.dz === 0) continue;
      const t = p[0] * l.dx + p[1] * l.dz;
      if (t >= l.a - 0.1 && t <= l.b + 0.1 && Math.abs(-p[0] * l.dz + p[1] * l.dx - l.c) <= 0.4) return l;
    }
    return null;
  }
  // Shape mode on a room with an outline: drag a corner, bend an edge (drag its middle) or add a corner (tap its middle),
  // drag inside to move the room
  _outlineOp(r, p, near, snap) {
    const P = r.points;
    const ci = P.findIndex(q => near(p, q));
    if (ci >= 0) {
      const orig = P[ci].slice();
      return { move: m => { this._psel = ci; P[ci] = [snap(m[0]), snap(m[1]), ...orig.slice(2)]; }, end: moved => { this._psel = ci; return moved; } };
    }
    const mi = this._midHandles().findIndex(q => near(p, q));
    if (mi >= 0) {
      const a = P[mi], b = P[(mi + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, sg = polyArea(P) >= 0 ? 1 : -1;
      const n = [sg * (b[1] - a[1]) / L, -sg * (b[0] - a[0]) / L], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      return {
        move: m => { let bow = r2(Math.round(((m[0] - mid[0]) * n[0] + (m[1] - mid[1]) * n[1]) / 0.05) * 0.05); bow = Math.max(-L * 0.75, Math.min(L * 0.75, bow)); P[mi] = Math.abs(bow) < 0.1 ? [a[0], a[1]] : [a[0], a[1], bow]; },
        end: moved => {
          if (moved) return true;
          if (Number(a[2])) return false; // tapping a bent edge does nothing
          P.splice(mi + 1, 0, [r2(mid[0]), r2(mid[1])]); this._psel = mi + 1; return true;
        },
      };
    }
    const { poly } = shapeOf(r);
    if (poly && inPoly(p[0], p[1], poly)) {
      const orig = P.map(q => q.slice());
      return { move: m => { const dx = snap(m[0] - p[0]), dz = snap(m[1] - p[1]); orig.forEach((q, i) => { P[i] = [r2(q[0] + dx), r2(q[1] + dz), ...q.slice(2)]; }); }, end: moved => { if (!moved) this._psel = null; return moved; } };
    }
    const other = this._roomAt(p);
    return { end: () => { if (other != null && other !== this._sel) { this._sel = other; this._psel = null; this._rsel = null; } else this._psel = null; return false; } };
  }
  // Shape mode, separate walls: drag to draw one (any direction), drag an end to change it, drag a wall to move it
  _wallOp(p, tol, snap) {
    const H = this._H, list = arr(H.extra_walls);
    const asObj = i => { const w = list[i]; if (Array.isArray(w)) { const o = { from: [w[0], w[1]], to: [w[2], w[3]] }; this._setLv(o, this._lvOf(w)); H.extra_walls[i] = o; } return H.extra_walls[i]; };
    const sel = this._wsel != null && list[this._wsel] ? asObj(this._wsel) : null;
    if (sel) for (const k of ['from', 'to']) if (Math.hypot(p[0] - sel[k][0], p[1] - sel[k][1]) <= tol) {
      return { move: m => { sel[k] = [snap(m[0]), snap(m[1])]; }, end: moved => moved };
    }
    const hit = list.findIndex(w => { if (!this._onLv(Array.isArray(w) ? w : w || {})) return false; return extraWalls([w]).some(q => segDist(p, q.slice(0, 4)) <= tol * 0.7); });
    if (hit >= 0) {
      const o = asObj(hit), f0 = o.from.slice(), t0 = o.to.slice();
      return { move: m => { this._wsel = hit; const dx = snap(m[0] - p[0]), dz = snap(m[1] - p[1]); o.from = [r2(f0[0] + dx), r2(f0[1] + dz)]; o.to = [r2(t0[0] + dx), r2(t0[1] + dz)]; }, end: moved => { this._wsel = hit; return moved; } };
    }
    const a = [snap(p[0]), snap(p[1])];
    return {
      move: m => { this._ghost = [a[0], a[1], snap(m[0]), snap(m[1])]; },
      end: (moved, m) => {
        if (!moved) { this._wsel = null; return false; }
        const b = [snap(m[0]), snap(m[1])]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.3) return false;
        const w = { from: a, to: b }; this._setLv(w, this._lvl); (H.extra_walls ||= []).push(w); this._wsel = H.extra_walls.length - 1; return true;
      },
    };
  }
  _pieceAt(p, pad) {
    const rooms = this._rooms, order = [this._sel, ...rooms.keys()].filter((v, i, a) => a.indexOf(v) === i && rooms[v] && this._onLv(rooms[v]));
    for (const ri of order) {
      const list = arr(rooms[ri]?.furniture);
      for (let fi = list.length - 1; fi >= 0; fi--) {
        const fp = footprint(list[fi]);
        if (fp.circle ? Math.hypot(p[0] - fp.circle[0], p[1] - fp.circle[1]) <= fp.circle[2] + pad : inBox(p, fp.rect, pad)) {
          if (list[fi].type === 'rug' && list.some((o, j) => j !== fi && o.type !== 'rug' && inBox(p, fpBox(footprint(o)), pad))) continue; // a rug lies under the rest
          return [ri, fi];
        }
      }
    }
    return null;
  }
  _doorItemAt(p, tol) {
    const H = this._H;
    for (const [i, b] of arr(H.lock_badges).entries()) if (this._onLv(b) && Math.hypot(p[0] - N(b.x, 0), p[1] - N(b.z, 0)) <= tol) return { k: 'badge', i };
    for (const [i, d] of arr(H.doors).entries()) if (d.from && d.to && this._onLv(d) && segDist(p, [...d.from, ...d.to]) <= tol * 0.7) return { k: 'door', i };
    for (const [i, o] of arr(H.openings).entries()) if (this._onLv(o) && segDist(p, o) <= tol * 0.7) return { k: 'opening', i };
    if (Array.isArray(H.windows)) for (const [i, w] of H.windows.entries()) if (this._onLv(w) && segDist(p, w) <= tol * 0.7) return { k: 'window', i };
    return null;
  }

  /* ---------------- Shape mode ---------------- */
  _mShape(box, r) {
    const L = this._levels(), i = this._sel, nm = this._roomName(r, i), bb = roomBox(r);
    const lv = L.find(l => l.level === this._lvOf(r)), lvName = lv ? (lv.given ? lv.name : lv.name.startsWith('Floor ') ? t('Floor {0}', lv.level) : t(lv.name)) : '';
    const sub = [r.area ? t('Area: {0}', this._hass.areas?.[r.area]?.name || r.area) : t('No area'), lvName, bb ? `${r2(bb[2] - bb[0])} × ${r2(bb[3] - bb[1])} m` : ''].filter(Boolean).map(esc).join(' · ');
    const seg = (attr, cur, opts) => `<div class="sh-seg" role="radiogroup">${opts.map(([v, n]) => `<button ${attr}="${v}" role="radio" aria-checked="${cur === v}" class="${cur === v ? 'on' : ''}">${t(n)}</button>`).join('')}</div>`;
    const srow = (label, help, ctl, wide) => `<div class="sh-segrow${wide ? ' wide' : ''}"><span class="l">${t(label)}${help ? `<small>${help}</small>` : ''}</span>${ctl}</div>`;
    // the selected room in one panel: its name and where it is, Duplicate and Delete (Delete asks first, in a small popup)
    const pan = document.createElement('div'); pan.className = 'sh-tg sh-rpanel';
    const menu = this._delAsk === r ? `<div class="sh-menu" role="dialog"><div class="sh-hint">${t('Delete {0}? Undo brings it back.', esc(nm))}</div><div class="sh-row"><button class="sh-btn del" data-del><ha-icon icon="mdi:delete-outline"></ha-icon>${t('Delete')}</button><button class="sh-btn" data-delno>${t('Cancel')}</button></div></div>` : '';
    pan.innerHTML = `<div class="sh-tgh"><ha-icon icon="${esc(r.icon || (r.stairs ? 'mdi:stairs' : roomIcon(nm)))}"></ha-icon><span><b class="sh-rpname">${esc(nm)}</b><small>${sub}</small></span>
      <button class="sh-btn" data-dup><ha-icon icon="mdi:content-copy"></ha-icon>${t('Duplicate')}</button>
      <span class="sh-more"><button class="sh-btn del" data-delask aria-haspopup="dialog" aria-expanded="${!!menu}" title="${t('Delete room')}"><ha-icon icon="mdi:delete-outline"></ha-icon>${t('Delete')}</button>${menu}</span></div>
      <div class="sh-tgb"></div>`;
    box.appendChild(pan);
    const body = pan.querySelector('.sh-tgb'), pq = s => pan.querySelector(s);
    pq('[data-dup]').addEventListener('click', () => this._dupRoom());
    pq('[data-delask]').addEventListener('click', () => { this._delAsk = this._delAsk === r ? null : r; this._render(); });
    pq('[data-delno]')?.addEventListener('click', () => { this._delAsk = null; this._render(); });
    pq('[data-del]')?.addEventListener('click', () => { this._delAsk = null; this._rooms.splice(this._sel, 1); this._sel = Math.max(0, this._sel - 1); this._rsel = null; this._emit(); this._render(); });
    const tools = [['rect', 'Room shape'], ['draw', 'Draw walls'], ['wall', 'Separate walls']];
    body.insertAdjacentHTML('beforeend', srow('Draw with', '', seg('data-stool', this._stool, tools)));
    body.querySelectorAll('[data-stool]').forEach(b => b.addEventListener('click', () => { this._stool = b.dataset.stool; this._wsel = null; this._psel = null; this._rsel = null; this._draft = null; this._render(); }));
    if (this._stool === 'wall') return this._mWalls(body);
    if (this._stool === 'draw') return this._mDraw(body, r);
    box = body;
    // ready-made shapes, drawn small: tap one to give the room that shape in the space it takes now
    const sh = document.createElement('div'); sh.className = 'sh-shapes';
    const prev = k => { if (k === 'rect') return 'M 0 0 L 1.4 0 L 1.4 1 L 0 1 Z'; const o = roomOutline({ points: shapePoints(k, 0, 0, 1.4, 1) }); return 'M ' + o.map(([x, z]) => `${r2(x)} ${r2(z)}`).join(' L ') + ' Z'; };
    sh.innerHTML = SHAPES.map(([k, n]) => `<button data-shape="${k}" title="${t(n)}" aria-label="${t(n)}"><svg viewBox="-0.15 -0.15 1.7 1.6"><path d="${prev(k)}" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width=".07" stroke-linejoin="round"/></svg></button>`).join('');
    const shr = document.createElement('div'); shr.className = 'sh-segrow wide'; shr.innerHTML = `<span class="l">${t('Shape')}<small>${t(r.points ? 'Tap a shape to start over in the same space, or Turn and Mirror this one' : 'Tap a shape to start over in the same space')}</small></span>`;
    shr.appendChild(sh); box.appendChild(shr);
    sh.querySelectorAll('[data-shape]').forEach(b => b.addEventListener('click', () => this._applyShape(r, b.dataset.shape)));
    const row = document.createElement('div'); row.className = 'sh-row'; row.style.marginTop = '8px';
    const q = this._rsel != null && !r.points ? r.rects?.[this._rsel] : null;
    row.innerHTML = (r.points ? `<span class="sh-hint">${t('{0} corners. Drag a corner to move it. Drag the square in the middle of an edge to bend it into a curve, tap it to add a corner.', r.points.length)}</span>
      <button data-rot><ha-icon icon="mdi:rotate-right"></ha-icon>${t('Turn')}</button><button data-rotby="-15" title="${t('Rotate 15° anticlockwise')}"><ha-icon icon="mdi:rotate-left"></ha-icon>15°</button><button data-rotby="15" title="${t('Rotate 15° clockwise')}"><ha-icon icon="mdi:rotate-right"></ha-icon>15°</button><input data-rotdeg type="number" step="1" placeholder="°" title="${t('Rotate by an angle (degrees, clockwise)')}" style="width:64px"><button data-flip><ha-icon icon="mdi:flip-horizontal"></ha-icon>${t('Mirror')}</button>
      ${this._psel != null && r.points.length > 3 ? `<button data-delpt class="del"><ha-icon icon="mdi:vector-point-minus"></ha-icon>${t('Delete corner')}</button>` : ''}
      <span style="flex:1"></span>` : `<span class="sh-hint">${t('{0} rectangle(s)', (r.rects || []).length)}${q ? ` · selected ${r2(q[2] - q[0])} × ${r2(q[3] - q[1])} m` : ''}</span>
      ${q ? `<button data-delrect class="del"><ha-icon icon="mdi:vector-square-remove"></ha-icon>${t('Delete rectangle')}</button>` : ''}
      ${(r.rects || []).length ? `<button data-outline title="${t('Free corners: slant or bend any wall')}"><ha-icon icon="mdi:vector-polygon"></ha-icon>${t('Edit corners')}</button><button data-rotby="-15" title="${t('Rotate 15° anticlockwise')}"><ha-icon icon="mdi:rotate-left"></ha-icon>15°</button><button data-rotby="15" title="${t('Rotate 15° clockwise')}"><ha-icon icon="mdi:rotate-right"></ha-icon>15°</button>` : ''}
      <span style="flex:1"></span>`);
    box.appendChild(row);
    row.querySelector('[data-delrect]')?.addEventListener('click', () => { r.rects.splice(this._rsel, 1); this._rsel = null; this._emit(); this._render(); });
    row.querySelector('[data-outline]')?.addEventListener('click', () => { if (!this._toOutline(r)) this._toast = t('These rectangles don’t touch: join them first.'); this._emit(); this._render(); });
    row.querySelector('[data-delpt]')?.addEventListener('click', () => { r.points.splice(this._psel, 1); this._psel = null; this._emit(); this._render(); });
    // turn a quarter clockwise / mirror left-right, keeping the top-left corner of the room's box where it is
    const turn = f => { const b = roomBox(r); r.points = r.points.map(q => [...f(q[0], q[1], b).map(v => r2(v)), ...q.slice(2)]); this._pbox = null; this._emit(); this._render(); };
    row.querySelector('[data-rot]')?.addEventListener('click', () => turn((x, z, b) => [b[0] + (b[3] - z), b[1] + (x - b[0])]));
    row.querySelector('[data-flip]')?.addEventListener('click', () => turn((x, z, b) => [b[0] + (b[2] - x), z]));
    // rotate by any angle around the middle of the room (rectangles become free corners first)
    const rotBy = deg => {
      if (!r.points && !this._toOutline(r)) { this._toast = t('These rectangles don’t touch: join them first.'); return this._render(); }
      const b = roomBox(r), cx = (b[0] + b[2]) / 2, cz = (b[1] + b[3]) / 2, a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      r.points = r.points.map(q => [r2(cx + (q[0] - cx) * c - (q[1] - cz) * s), r2(cz + (q[0] - cx) * s + (q[1] - cz) * c), ...q.slice(2)]);
      this._pbox = null; this._emit(); this._render();
    };
    row.querySelectorAll('[data-rotby]').forEach(b => b.addEventListener('click', () => rotBy(Number(b.dataset.rotby))));
    row.querySelector('[data-rotdeg]')?.addEventListener('change', e => { const v = Number(e.target.value); if (v) rotBy(v); });
    if (this._toast) { const n = document.createElement('div'); n.className = 'sh-hint'; n.style.color = 'var(--warning-color, #f59e0b)'; n.textContent = this._toast; box.appendChild(n); this._toast = null; }
    // the room's settings: area, name and icon, floor surface, outdoor, stairs and its floor
    const areaRow = document.createElement('div'); areaRow.className = 'sh-segrow wide';
    areaRow.innerHTML = `<span class="l">${t('Home Assistant area')}<small>${t('Its devices are found on their own')}</small></span>`;
    areaRow.appendChild(this._form([{ name: 'area', selector: { area: {} } }], { area: r.area || '' }, v => {
      if ((v.area || '') === (r.area || '')) return;
      if (v.area) r.area = v.area; else delete r.area; this._emit(); this._render();
    }, { area: 'Area' }));
    box.appendChild(areaRow);
    const nameRow = document.createElement('div'); nameRow.className = 'sh-segrow wide';
    nameRow.innerHTML = `<span class="l">${t('Name & icon')}<small>${t('Empty: the area’s name and an icon that suits it')}</small></span>`;
    nameRow.appendChild(this._form([{ type: 'grid', name: '', schema: [{ name: 'name', selector: { text: {} } }, { name: 'icon', selector: { icon: {} } }] }], { name: r.name || '', icon: r.icon || '' }, (v, typing) => {
      for (const k of ['name', 'icon']) { if (v[k]) r[k] = v[k]; else delete r[k]; }
      this._emit(typing);
      const n = this._roomName(r, this._sel);
      const chip = this.querySelector(`[data-room="${this._sel}"] b span`); if (chip) chip.textContent = n;
      const h = this.querySelector('.sh-rpname'); if (h) h.textContent = n;
    }, {}, true));
    box.appendChild(nameRow);
    const FLOORS = [['', 'Automatic', ''], ['wood', 'Wood', '#8a5a34'], ['tile', 'Tiles', '#cbd5e1'], ['marble', 'Marble', '#e7e5e4'], ['carpet', 'Carpet', '#6b7280'], ['stone', 'Stone', '#a8a29e'], ['grass', 'Grass', '#3f7d3a'], ['asphalt', 'Parking (asphalt)', '#3f444c'], ['patio', 'Patio tiles', '#8b8f94'], ['slabs', 'Paving slabs', '#c9bba4'], ['gravel', 'Gravel', '#b9ae9c'], ['bark', 'Bark', '#7a4f36'], ['decking', 'Decking', '#a0714b']];
    const fl = FLOORS.find(f => f[0] === (r.floor || '')) || FLOORS[0];
    const garageNow = garageOf(r) || '';
    const stairsNow = r.stairs === true || (r.stairs && typeof r.stairs === 'object') ? 'auto' : r.stairs === false ? 'none' : ['both', 'up', 'down'].includes(r.stairs) ? r.stairs : '';
    box.insertAdjacentHTML('beforeend',
      srow('Floor surface', esc(t(fl[1])), `<div class="sh-swatches" role="radiogroup" aria-label="${t('Floor surface')}">${FLOORS.map(([v, n, c]) => `<button data-surf="${v}" role="radio" aria-checked="${fl[0] === v}" class="${fl[0] === v ? 'on' : ''}${v ? '' : ' auto'}" title="${t(n)}" aria-label="${t(n)}"${c ? ` style="background:${c}"` : ''}>${v ? '' : 'A'}</button>`).join('')}</div>`)
      + srow('Garage', t(garageNow === 'open' ? 'A parking space outside: no walls, just a gate' : garageNow ? 'Walls and a garage door that rolls up' : 'A building with a garage door, or an open parking space with a gate'), seg('data-garage', garageNow, [['', 'No'], ['building', 'Building'], ['open', 'Open (no walls)']]))
      + (garageNow === 'open' ? '' : srow('Walls', t(r.walls === false ? 'None: a garden, a lawn, a yard. Rooms it touches keep their walls.' : 'Turn off for a garden, a lawn or a yard'), `<button class="sh-switch${r.walls !== false ? ' on' : ''}" data-walls role="switch" aria-checked="${r.walls !== false}" aria-label="${t('Walls')}"><i></i></button>`))
      + (garageNow === 'open' ? '' : srow('Outdoor', t('Balcony, garden: no ceiling light, glass railing'), `<button class="sh-switch${r.outdoor ? ' on' : ''}" data-outdoor role="switch" aria-checked="${!!r.outdoor}" aria-label="${t('Outdoor')}"><i></i></button>`))
      + srow('Label on the 3D view', t(r.label === false ? 'Hidden: the name shows only while the room is selected' : 'Turn off for a small room whose label gets in the way'), `<button class="sh-switch${r.label !== false ? ' on' : ''}" data-label role="switch" aria-checked="${r.label !== false}" aria-label="${t('Label on the 3D view')}"><i></i></button>`)
      + (this._config?.lights_switch !== true ? '' : srow('All-lights switch', t('A switch by Lights in the room’s pop-up turns every light in the room on or off (rooms with 2 or more lights)'), `<button class="sh-switch${r.lights_switch !== false ? ' on' : ''}" data-rlsw role="switch" aria-checked="${r.lights_switch !== false}" aria-label="${t('All-lights switch')}"><i></i></button>`))
      + srow('Stairs', t('Auto: only a room named Stairs. Yes: up or down, by the floors.'), seg('data-stairs', stairsNow, [['', 'Auto'], ['auto', 'Yes'], ['up', 'Up'], ['down', 'Down'], ['both', 'Both'], ['none', 'None']]))
      + (L.length > 1 ? srow('Floor', '', seg('data-level', String(this._lvOf(r)), L.map(l => [String(l.level), l.given ? l.name : l.name.startsWith('Floor ') ? t('Floor {0}', l.level) : l.name]))) : ''));
    box.querySelectorAll('[data-surf]').forEach(b => b.addEventListener('click', () => { if (b.dataset.surf) r.floor = b.dataset.surf; else delete r.floor; this._emit(); this._render(); }));
    box.querySelectorAll('[data-garage]').forEach(b => b.addEventListener('click', () => { const v = b.dataset.garage; if (v === garageNow) return; this._setGarage(r, v); this._emit(); this._render(); }));
    box.querySelector('[data-walls]')?.addEventListener('click', () => { if (r.walls === false) delete r.walls; else r.walls = false; this._emit(); this._render(); });
    box.querySelector('[data-label]')?.addEventListener('click', () => { if (r.label === false) delete r.label; else r.label = false; this._emit(); this._render(); });
    box.querySelector('[data-outdoor]')?.addEventListener('click', () => { if (r.outdoor) delete r.outdoor; else r.outdoor = true; this._emit(); this._render(); });
    box.querySelector('[data-rlsw]')?.addEventListener('click', () => { if (r.lights_switch === false) delete r.lights_switch; else r.lights_switch = false; this._emit(); this._render(); });
    box.querySelectorAll('[data-stairs]').forEach(b => b.addEventListener('click', () => { const v = b.dataset.stairs; if (v === stairsNow) return; if (!v) delete r.stairs; else r.stairs = v === 'auto' ? true : v === 'none' ? false : v; this._emit(); this._render(); }));
    box.querySelectorAll('[data-level]').forEach(b => b.addEventListener('click', () => { const l = Number(b.dataset.level); if (l === this._lvOf(r)) return; this._setLv(r, l); this._lvl = l; this._emit(); this._render(); }));
  }
  // a room gets a ready-made shape, in the box it takes now (the box is kept while you try shapes on the same room)
  _applyShape(r, kind) {
    let b = this._pbox?.r === r ? this._pbox.b : roomBox(r);
    if (!b) { const all = this._rooms.filter(x => x !== r && this._onLv(x)).map(roomBox).filter(Boolean); const x0 = all.length ? Math.max(...all.map(q => q[2])) + 1 : 0; b = [x0, 0, x0 + 4, 3]; }
    this._pbox = { r, b };
    if (kind === 'rect') { r.rects = [[b[0], b[1], b[2], b[3]]]; delete r.points; }
    else { r.points = shapePoints(kind, b[0], b[1], b[2] - b[0], b[3] - b[1]); delete r.rects; }
    this._psel = null; this._rsel = null; this._emit(); this._render();
  }
  // rectangles → an outline with free corners (the rectangles must touch each other)
  _toOutline(r) {
    const segs = wallsFromRooms([{ id: 'x', rects: arr(r.rects).map(q => q.map(Number)) }], { windows: 'none', doorways: 'none' }).map(q => q.slice(0, 4));
    if (!segs.length) return false;
    const k = (x, z) => `${r2(x)},${r2(z)}`, used = new Set([0]), pts = [[segs[0][0], segs[0][1]]];
    let cur = [segs[0][2], segs[0][3]];
    while (k(...cur) !== k(...pts[0])) {
      pts.push(cur);
      const i = segs.findIndex((s, j) => !used.has(j) && (k(s[0], s[1]) === k(...cur) || k(s[2], s[3]) === k(...cur)));
      if (i < 0) return false;
      used.add(i); const s = segs[i]; cur = k(s[0], s[1]) === k(...cur) ? [s[2], s[3]] : [s[0], s[1]];
    }
    if (used.size !== segs.length) return false; // more than one piece
    const out = pts.filter((p, i) => { const a = pts[(i - 1 + pts.length) % pts.length], b = pts[(i + 1) % pts.length]; return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-6; });
    if (out.length < 3) return false;
    r.points = out.map(p => [r2(p[0]), r2(p[1])]); delete r.rects; this._rsel = null; return true;
  }
  /* drawing a room's walls corner by corner */
  // the next corner: on the grid, and with "straight walls" on, on a line from the last corner at a multiple of 45°
  _drawSnap(p, snap) {
    const D = this._draft || [], last = D[D.length - 1];
    if (!last || this._drawFree) return [snap(p[0]), snap(p[1])];
    const dx = p[0] - last[0], dz = p[1] - last[1], L = Math.hypot(dx, dz); if (L < 1e-6) return [last[0], last[1]];
    // the wall's direction to the nearest 45°; its length in grid steps along x and z, so its end stays on the grid
    const a = Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) * (Math.PI / 4), along = L * Math.cos(Math.atan2(dz, dx) - a);
    const ux = Math.round(Math.cos(a)), uz = Math.round(Math.sin(a)), diag = ux && uz;
    const n = Math.max(1, Math.round((diag ? along / Math.SQRT2 : along) / this._grid)) * this._grid;
    return [r2(last[0] + ux * n), r2(last[1] + uz * n)];
  }
  _drawTap(m, tol, snap) {
    const D = (this._draft ||= []), q = this._drawSnap(m, snap);
    if (D.length >= 3 && Math.hypot(m[0] - D[0][0], m[1] - D[0][1]) <= tol) return this._drawClose(); // back on the first corner: the room is closed
    const last = D[D.length - 1]; if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < 0.05) return false;
    D.push(q); this._hover = null; return false;
  }
  _drawClose() {
    const r = this._rooms[this._sel], D = this._draft || [];
    if (!r || D.length < 3) return false;
    r.points = D.map(p => [r2(p[0]), r2(p[1])]); delete r.rects; this._draft = null; this._hover = null; this._stool = 'rect'; this._psel = null;
    return true;
  }
  _mDraw(box, r) {
    const D = this._draft || [], d = document.createElement('div'); d.className = 'sh-ed';
    d.innerHTML = `<div class="sh-hint">${t('Tap each corner of {0} in turn: the walls follow. Tap the first corner again (or Done) to close the room. Its shape is replaced by what you draw.', esc(this._roomName(r, this._sel)))}</div>
      <div class="sh-row"><span class="sh-hint" style="flex:1">${t('{0} corners', D.length)}</span>
        <label class="sh-hint" style="display:flex;align-items:center;gap:6px"><input type="checkbox" data-dstraight ${this._drawFree ? '' : 'checked'}>${t('Straight walls (every 45°)')}</label></div>
      <div class="sh-row"><button class="sh-btn pri" data-ddone ${D.length >= 3 ? '' : 'disabled'}><ha-icon icon="mdi:check"></ha-icon>${t('Done')}</button>
        <button class="sh-btn" data-dback ${D.length ? '' : 'disabled'}><ha-icon icon="mdi:undo"></ha-icon>${t('Remove last corner')}</button><span style="flex:1"></span>
        <button class="sh-btn" data-dcancel>${t('Cancel')}</button></div>`;
    box.appendChild(d);
    d.querySelector('[data-dstraight]').addEventListener('change', e => { this._drawFree = !e.target.checked; });
    d.querySelector('[data-ddone]').addEventListener('click', () => { if (this._drawClose()) this._emit(); this._render(); });
    d.querySelector('[data-dback]').addEventListener('click', () => { D.pop(); this._render(); });
    d.querySelector('[data-dcancel]').addEventListener('click', () => { this._draft = null; this._hover = null; this._stool = 'rect'; this._render(); });
  }
  /* separate walls: a partition, a kitchen half wall, a glass screen, a curved garden wall */
  _mWalls(box) {
    const H = this._H, w = arr(H.extra_walls)[this._wsel];
    const o = w && !Array.isArray(w) ? w : null;
    const n = arr(H.extra_walls).filter(x => this._onLv(Array.isArray(x) ? x : x || {})).length;
    const d = document.createElement('div'); d.className = 'sh-ed';
    d.innerHTML = `<div class="sh-hint">${t('Drag on the plan to draw a wall that stands on its own: a partition, a kitchen half wall, a glass screen, a curved garden wall. Tap a wall to change it, drag it or its ends to move it. Doors and openings cut it too.')}</div>
      <div class="sh-hint">${t('For a garden fence, pick Fence or Trellis fence under Kind; add its gate in the Doors & windows step (Gate).')}</div>
      <div class="sh-hint">${t('{0} separate wall(s) on this floor', n)}${n ? ' · ' + t('tap one below (or on the plan) to change it') : ''}</div>
      ${n ? `<div class="sh-pal">${arr(H.extra_walls).map((x, i) => { // the separate walls as a list, so a thin fence needn't be hit on the plan
        if (!this._onLv(Array.isArray(x) ? x : x || {})) return '';
        const q = Array.isArray(x) ? { from: [x[0], x[1]], to: [x[2], x[3]], type: x[4] } : x || {}, ty = WALL_TYPES.find(([v]) => v === (q.type || 'wall')) || WALL_TYPES[0];
        const len = q.from && q.to ? r2(Math.hypot(q.to[0] - q.from[0], q.to[1] - q.from[1])) : 0;
        return `<button data-wpick="${i}" class="${this._wsel === i ? 'on' : ''}"><ha-icon icon="${q.type === 'trellis' || q.type === 'fence' ? 'mdi:fence' : q.type === 'glass' ? 'mdi:window-closed-variant' : 'mdi:wall'}"></ha-icon>${t(ty[1])} · ${len} m</button>`;
      }).join('')}</div>` : ''}
      ${o ? `<div class="sh-ent"><span class="nm">${t('Kind')}</span><select data-wt>${WALL_TYPES.map(([v, l]) => `<option value="${v}" ${(o.type || 'wall') === v ? 'selected' : ''}>${t(l)}</option>`).join('')}</select></div>
      <div class="sh-ent"><span class="nm">${t('Height (m, empty: automatic)')}</span><input data-wh type="number" min="0.2" max="3" step="0.05" value="${o.height ?? ''}"></div>
      ${o.type === 'trellis' ? `<div class="sh-ent"><span class="nm">${t('Colour')}</span><input data-wc type="color" value="${esc(/^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : '#1f1f22')}"></div>` : ''}
      <div class="sh-ent"><span class="nm">${t('Bend (m, + one side, − the other)')}</span><input data-wb type="number" min="-5" max="5" step="0.1" value="${o.bow ?? ''}"></div>
      <div class="sh-row"><span class="sh-hint">${t('Length')}: ${r2(Math.hypot(o.to[0] - o.from[0], o.to[1] - o.from[1]))} m</span><span style="flex:1"></span><button data-wdel class="del"><ha-icon icon="mdi:delete-outline"></ha-icon>${t('Delete wall')}</button></div>` : ''}`;
    box.appendChild(d);
    d.querySelectorAll('[data-wpick]').forEach(b => b.addEventListener('click', () => { const i = +b.dataset.wpick; this._wsel = this._wsel === i ? null : i; this._render(); }));
    if (!o) return;
    const set = (k, v) => { if (v === '' || v == null || (k === 'type' && v === 'wall')) delete o[k]; else o[k] = k === 'type' || k === 'color' ? v : Number(v); this._emit(); this._render(); };
    d.querySelector('[data-wc]')?.addEventListener('change', e => set('color', e.target.value));
    d.querySelector('[data-wt]').addEventListener('change', e => set('type', e.target.value));
    d.querySelector('[data-wh]').addEventListener('change', e => set('height', e.target.value));
    d.querySelector('[data-wb]').addEventListener('change', e => set('bow', e.target.value === '' || Number(e.target.value) === 0 ? '' : e.target.value));
    d.querySelector('[data-wdel]').addEventListener('click', () => { H.extra_walls.splice(this._wsel, 1); if (!H.extra_walls.length) delete H.extra_walls; this._wsel = null; this._emit(); this._render(); });
  }
  // a copy of the room (without its area, so devices aren't found twice), to the right of the plan
  // a room made a garage ('building' / 'open') or not (''). A garage gets its way in when it has none yet: a garage
  // door for a building, a gate for an open one, in the middle of an outer edge (one no other room touches); one it
  // already has turns into the other kind.
  _setGarage(r, v) {
    if (v) r.garage = v; else delete r.garage;
    if (v === 'open') delete r.outdoor; // an open garage is outside on its own
    if (!v) return;
    const H = this._H, lv = this._lvOf(r), bb = roomBox(r); if (!bb) return;
    const near = d => { if (!d.from || !d.to || this._lvOf(d) !== lv) return false; const mx = (d.from[0] + d.to[0]) / 2, mz = (d.from[1] + d.to[1]) / 2; return mx > bb[0] - 0.3 && mx < bb[2] + 0.3 && mz > bb[1] - 0.3 && mz < bb[3] + 0.3; };
    const mine = arr(H.doors).filter(d => near(d) && (d.gate || d.garage));
    if (mine.length) { for (const d of mine) { if (v === 'open') { d.gate = true; delete d.garage; } else { d.garage = true; delete d.gate; delete d.height; } } return; }
    const others = this._rooms.filter(o => o !== r && this._lvOf(o) === lv).map(roomBox).filter(Boolean);
    const inOther = (x, z) => others.some(q => x > q[0] && x < q[2] && z > q[1] && z < q[3]);
    const [x1, z1, x2, z2] = bb, cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
    // the edges, bottom first: [from x, z, to x, z, a point just outside its middle]
    const edges = [[x1, z2, x2, z2, cx, z2 + 0.1], [x1, z1, x2, z1, cx, z1 - 0.1], [x2, z1, x2, z2, x2 + 0.1, cz], [x1, z1, x1, z2, x1 - 0.1, cz]];
    const e = edges.find(q => !inOther(q[4], q[5]) && Math.hypot(q[2] - q[0], q[3] - q[1]) >= 1) || edges[0];
    const L = Math.hypot(e[2] - e[0], e[3] - e[1]); if (L < 1) return;
    const w = Math.round((L >= 5.6 ? Math.min(L - 0.6, 4.8) : Math.min(L - 0.4, 2.6)) * 20) / 20, ux = (e[2] - e[0]) / L, uz = (e[3] - e[1]) / L, mx = (e[0] + e[2]) / 2, mz = (e[1] + e[3]) / 2;
    const d = { from: [r2(mx - ux * w / 2), r2(mz - uz * w / 2)], to: [r2(mx + ux * w / 2), r2(mz + uz * w / 2)], ...(v === 'open' ? { gate: true } : { garage: true }) };
    this._setLv(d, lv); (H.doors ||= []).push(d);
  }
  _dupRoom() {
    const rooms = this._rooms, r = rooms[this._sel], c = clone(r);
    const all = rooms.map(roomBox).filter(Boolean), mine = roomBox(r);
    const dx = mine ? Math.max(...all.map(q => q[2])) + 1 - mine[0] : 0;
    if (c.points) c.points = c.points.map(q => [r2(q[0] + dx), q[1], ...q.slice(2)]);
    else c.rects = arr(r.rects).map(q => [r2(q[0] + dx), q[1], r2(q[2] + dx), q[3]]);
    for (const f of arr(c.furniture)) movePiece(f, dx, 0);
    delete c.area; delete c.id; c.name = `${this._roomName(r, this._sel)} copy`;
    rooms.splice(this._sel + 1, 0, c); this._sel++; this._rsel = null; this._emit(); this._render();
  }

  /* ---------------- Entities mode ---------------- */
  // what a room shows for one setting: [entity ids, whether it is the room's own list (true) or found in its area (false)]
  _roleList(r, key, fkey, found) {
    if (r[key] !== undefined) return [r[key] === null ? [] : arr(r[key]).map(entityId).filter(Boolean), true];
    return [arr(found[fkey]).map(entityId).filter(Boolean), false];
  }
  _mEntities(box, r) {
    const R = this._reg, found = r.area ? discoverRoom(R, r.area) : {};
    const lists = Object.fromEntries(ROLES.map(([key, , fkey]) => [key, this._roleList(r, key, fkey, found)]));
    const assigned = new Set(Object.values(lists).flatMap(([l]) => l));
    this._places = this._roomPlaces(r, lists.lights[0]); // where each light goes
    const nm = id => esc(R.name(id));
    const html = [];
    if (!r.area) html.push(`<div class="sh-hint">This room isn't linked to an area, so nothing is found on its own. Link one in Shape mode, or add entities here.</div>`);
    for (const [key, title, , icon] of ROLES) {
      const [ids, own] = lists[key];
      if (!ids.length && !own) continue;
      html.push(`<div class="sh-role" data-role="${key}"><h4><ha-icon icon="${icon}"></ha-icon>${t(title)}<small>${t(own ? 'your list' : 'found in area')}</small>${own ? `<a data-reset="${key}">${t('Back to what the area has')}</a>` : ''}</h4>
        ${ids.length ? ids.map(id => this._entRowHtml(r, key, id)).join('') : `<div class="sh-hint">${t('None.')}</div>`}</div>`);
    }
    // area entities that aren't shown anywhere yet
    const sugg = (R.byArea[r.area] || []).filter(id => !assigned.has(id));
    html.push(`<div class="sh-role"><h4><ha-icon icon="mdi:plus-circle-outline"></ha-icon>${t('Add')}</h4>
      ${sugg.length ? `<div class="sh-hint" style="margin-bottom:6px">${t('Also in this area:')}</div><div class="sh-sugg">${sugg.slice(0, 30).map(id => `<button class="sh-chip" data-addent="${id}"><ha-icon icon="mdi:plus"></ha-icon>${nm(id)}</button>`).join('')}</div>` : ''}
      <div class="sh-anyslot" style="margin-top:8px"></div></div>`);
    // entities in no room at all
    const free = this._unassigned();
    html.push(`<details class="sh-box" ${this._freeOpen ? 'open' : ''} data-free> <summary><b>${t('Not in any room ({0})', free.length)}</b><span class="sh-hint">${t('tap to add here')}</span></summary>
      <input class="sh-search" type="search" placeholder="${t('Search')}" value="${esc(this._freeQ || '')}"><div class="sh-sugg sh-freelist" style="margin-top:8px"></div></details>`);
    box.innerHTML = html.join('');
    // any entity
    box.querySelector('.sh-anyslot').appendChild(this._form([{ name: 'add', selector: { entity: {} } }], { add: '' }, v => { if (v.add) { this._addEntity(r, v.add, found); } }, { add: t('Any entity') }));
    box.querySelectorAll('[data-addent]').forEach(b => b.addEventListener('click', () => this._addEntity(r, b.dataset.addent, found)));
    box.querySelectorAll('[data-reset]').forEach(a => a.addEventListener('click', () => { delete r[a.dataset.reset]; this._emit(); this._render(); }));
    box.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => {
      const key = b.dataset.key, id = b.dataset.rm, [ids] = lists[key];
      if (SINGLE_ROLES.includes(key)) r[key] = null; else r[key] = ids.filter(x => x !== id).map(x => this._keepObj(r, key, x));
      if (key === 'lights') this._lightOpt(r, id, null);
      this._emit(); this._render();
    }));
    box.querySelectorAll('[data-rename]').forEach(inp => {
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
      inp.addEventListener('change', () => this._rename(inp, r));
    });
    box.querySelectorAll('[data-lfx]').forEach(s => s.addEventListener('change', () => { this._lightOpt(r, s.dataset.lfx, { fx: s.value, place: '' }); this._emit(); this._render(); }));
    box.querySelectorAll('[data-lplace]').forEach(s => s.addEventListener('change', () => {
      const id = s.dataset.lplace, kind = this._lkind(r, id);
      if (s.value !== 'pt') { this._lightOpt(r, id, { place: s.value }); if (this._lpick === id) this._lpick = null; this._emit(); this._render(); return; }
      // exact points: start from where it is now, then move it on the plan
      const me = this._placeOf(r, id), sh = this._shape(r), pts = me?.pts || (POINT_KINDS.includes(kind) ? [zonePoint(sh.rects, sh.poly, 'c')] : zoneSpots(sh.rects, sh.poly, 'c'));
      this._lightOpt(r, id, { place: POINT_KINDS.includes(kind) ? pts[0].map(r2) : pts.map(q => q.map(r2)) });
      this._lpick = id; this._lmsg = ''; this._emit(); this._render(); this.querySelector('.sh-plan')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }));
    box.querySelectorAll('[data-lpedit]').forEach(b => b.addEventListener('click', () => { this._lpick = this._lpick === b.dataset.lpedit ? null : b.dataset.lpedit; this._lmsg = ''; this._render(); if (this._lpick) this.querySelector('.sh-plan')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); }));
    box.querySelectorAll('[data-sside]').forEach(c => c.addEventListener('change', () => {
      const v = [...box.querySelectorAll('[data-sside]')].filter(x => x.checked).map(x => x.dataset.sside).join('');
      if (v === 'nesw') delete r.strip_sides; else r.strip_sides = v; this._emit();
    }));
    box.querySelectorAll('[data-srmode]').forEach(sel => sel.addEventListener('change', () => { // strip along walls / along one stretch
      const id = sel.dataset.srmode;
      if (sel.value === 'run') {
        const sh = this._shape(r), bb = lightBox(sh.rects, sh.poly), z = r2(bb[1] + 0.3), x0 = r2(bb[0] + 0.3);
        (r.strip_runs ||= {})[id] = { from: [x0, z], to: [r2(Math.min(bb[2] - 0.3, x0 + 1.5)), z], height: 0.9 };
        this._lpick = id; this._lmsg = ''; this._emit(); this._render(); this.querySelector('.sh-plan')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      } else { if (r.strip_runs) { delete r.strip_runs[id]; if (!Object.keys(r.strip_runs).length) delete r.strip_runs; } if (this._lpick === id) this._lpick = null; this._emit(); this._render(); }
    }));
    box.querySelectorAll('[data-srh]').forEach(inp => inp.addEventListener('change', () => { const run = r.strip_runs?.[inp.dataset.srh]; if (!run) return; const v = Number(inp.value); if (inp.value === '' || isNaN(v)) delete run.height; else run.height = Math.max(0, Math.min(3, v)); this._emit(); }));
    box.querySelectorAll('[data-smode]').forEach(m => m.addEventListener('change', e => { if (e.target.value === 'walls') r.strip_mode = 'walls'; else delete r.strip_mode; box.querySelectorAll('[data-smode]').forEach(o => { o.value = e.target.value; }); this._emit(); }));
    box.querySelectorAll('[data-lcol]').forEach(c => c.addEventListener('change', () => { this._lightOpt(r, c.dataset.lcol, { color: c.checked }); this._emit(); }));
    box.querySelectorAll('[data-lsim]').forEach(c => c.addEventListener('change', () => { this._lightOpt(r, c.dataset.lsim, { simple: c.checked }); this._emit(); }));
    const det = box.querySelector('[data-free]'), q = det.querySelector('.sh-search'), list = det.querySelector('.sh-freelist');
    det.addEventListener('toggle', () => { this._freeOpen = det.open; });
    const fill = () => {
      const s = (this._freeQ || '').toLowerCase();
      const hits = free.filter(id => !s || id.includes(s) || R.name(id).toLowerCase().includes(s));
      list.innerHTML = hits.slice(0, 40).map(id => `<button class="sh-chip" data-free="${id}" title="${id}"><ha-icon icon="mdi:plus"></ha-icon>${nm(id)}</button>`).join('') + (hits.length > 40 ? `<span class="sh-hint">…and ${hits.length - 40} more: search to narrow it down</span>` : '') || '<span class="sh-hint">Nothing.</span>';
      list.querySelectorAll('[data-free]').forEach(b => b.addEventListener('click', () => this._addEntity(r, b.dataset.free, found)));
    };
    q.addEventListener('input', () => { this._freeQ = q.value; fill(); });
    fill();
  }
  // the LED strip's own settings, shown inside its light's card: which walls it runs along (one strip; with two or more,
  // the place picker above chooses each one's walls), and what it does where a wall is missing (an opening, a door)
  _stripHtml(r, id) {
    // a strip can run along one stretch drawn on the plan (behind a sofa, under a bench) instead of the room's walls
    const run = id ? r.strip_runs?.[id] : null;
    const how = id ? `<div class="sh-subrow"><span>${t('Runs along')}</span><select data-srmode="${id}"><option value="walls" ${run ? '' : 'selected'}>${t("The room's walls")}</option><option value="run" ${run ? 'selected' : ''}>${t('One stretch drawn on the plan')}</option></select></div>` : '';
    if (run) {
      const L = r2(Math.hypot(run.to[0] - run.from[0], run.to[1] - run.from[1]));
      return `${how}<div class="sh-subrow"><span>${t('Height above the ground (m)')}</span><input type="number" data-srh="${id}" min="0" max="3" step="0.05" value="${run.height ?? 0.9}" style="width:80px"></div>
        <div class="sh-subrow"><span>${t('Length')}: ${L} m</span><button class="sh-chip ${this._lpick === id ? 'on' : ''}" data-lpedit="${id}"><ha-icon icon="mdi:vector-line"></ha-icon>${t(this._lpick === id ? 'Editing on the plan' : 'Draw or move it on the plan')}</button></div>`;
    }
    const mode = r.strip_mode === 'walls' ? 'walls' : 'full';
    const gap = `<div class="sh-subrow"><span>${t('Where there is no wall')}</span><select data-smode><option value="full" ${mode === 'full' ? 'selected' : ''}>${t('Keep going')}</option><option value="walls" ${mode === 'walls' ? 'selected' : ''}>${t('Stop at the gap')}</option></select></div>`;
    if (this._places?.strip) return how + gap;
    if (Array.isArray(r.strip_sides)) return `${how}<div class="sh-hint">${t('Strip on more than one rectangle: set its sides in YAML (strip_sides)')}</div>${gap}`;
    const sides = r.strip_sides ?? 'nesw';
    return `${how}<div class="sh-subrow"><span>${t('LED strip on')}</span><span class="sh-checks">${[['n', 'North'], ['e', 'East'], ['s', 'South'], ['w', 'West']].map(([k, n]) => `<label><input type="checkbox" data-sside="${k}" ${sides.includes(k) ? 'checked' : ''}>${t(n)}</label>`).join('')}</span></div>${gap}`;
  }
  // where this light is: a zone of the room (for a strip, its walls) or, for a ceiling light or a spot group, exact
  // points set on the plan. A place another light of that kind has chosen is greyed out, so two lights never end up on
  // the same spot or wall. Shown for every ceiling light and spot group, and for strips when there are two or more.
  _placeHtml(r, id, kind) {
    const list = this._places?.[kind] || (kind === 'strip' ? null : [{ id, zone: 'c', auto: true }]), me = list?.find(p => p.id === id); if (!me) return '';
    const D = { n: 'North', s: 'South', e: 'East', w: 'West', nw: 'North-west', ne: 'North-east', sw: 'South-west', se: 'South-east' };
    const label = z => z === 'pt' ? t('Over the table') : z === 'c' ? t(POINT_KINDS.includes(kind) ? 'Middle' : kind === 'spots' ? 'Whole room' : 'All walls')
      : kind !== 'strip' ? t(D[z]) : z.length === 1 ? t('{0} wall', t(D[z])) : t('{0} + {1} walls', t(D[z[0]]), t(D[z[1]]));
    const others = (POINT_KINDS.includes(kind) ? POINT_KINDS.flatMap(k => this._places?.[k] || []) : list).filter(p => p.id !== id && !p.auto), cur = me.auto ? '' : me.zone, bb = lightBox(this._shape(r).rects, this._shape(r).poly);
    const exact = POINT_KINDS.includes(kind) ? t('Exact spot on the plan') : t('Exact spots on the plan');
    return `<select data-lplace="${id}" title="${esc(t('Place in the room'))}" aria-label="${esc(t('Place in the room'))}"><option value="" ${cur ? '' : 'selected'}>${esc(t('Auto: {0}', label(me.zone)))}</option>${LIGHT_ZONES.map(z => {
      const taken = others.some(p => placesClash(kind, p, { zone: z }, bb));
      return `<option value="${z}" ${z === cur ? 'selected' : ''} ${taken ? 'disabled' : ''}>${esc(taken ? t('{0} · taken', label(z)) : label(z))}</option>`;
    }).join('')}${kind === 'strip' ? '' : `<option value="pt" ${cur === 'pt' ? 'selected' : ''}>${esc(exact)}</option>`}</select>${cur === 'pt' ? `<button class="sh-chip ${this._lpick === id ? 'on' : ''}" data-lpedit="${id}"><ha-icon icon="mdi:map-marker-radius"></ha-icon>${t(this._lpick === id ? 'Editing on the plan' : 'Edit on the plan')}</button>` : ''}`;
  }
  // the room's outline or rectangles, as the plan draws them
  _shape(r) { const poly = roomOutline(r); return { poly, rects: poly ? polyRects(poly) : arr(r.rects || (r.rect ? [r.rect] : [])).map(q => q.map(Number)) }; }
  _roomPlaces(r, ids) {
    if (!ids) { const found = r.area ? discoverRoom(this._reg, r.area) : {}; [ids] = this._roleList(r, 'lights', 'lights', found); }
    const sh = this._shape(r); return lightPlaces(ids, r.light_fx, r.light_place, sh.rects, sh.poly, tableSpots(r.furniture));
  }
  _lkind(r, id) { const k = (r.light_fx || {})[id] || 'center'; return GARDEN_FX.includes(k) ? 'center' : k; } // garden lights are placed like ceiling lights
  _lname(r, id) { return (r.names || {})[id] ?? (r.light_names || {})[id] ?? (this._hass.states[id] ? this._reg.name(id) : id); }
  _placeOf(r, id) { return this._roomPlaces(r)[this._lkind(r, id)]?.find(p => p.id === id); }
  // the room's ceiling lights and spots on the plan (Entities, while one is placed): the one being placed stands out
  _lightMarks(X, Z) {
    const r = this._rooms[this._sel]; if (!r) return '';
    const P = this._roomPlaces(r); let h = '';
    for (const [lid, run] of Object.entries(r.strip_runs || {})) { // strips along a stretch
      if (!run?.from || !run?.to) continue; const on = lid === this._lpick, col = on ? 'var(--primary-color)' : '#fbbf24';
      h += `<line x1="${X(run.from[0])}" y1="${Z(run.from[1])}" x2="${X(run.to[0])}" y2="${Z(run.to[1])}" stroke="${col}" stroke-width="${on ? 7 : 5}" stroke-opacity="${on ? 1 : 0.6}" stroke-linecap="round"/>`;
      if (on) for (const q of [run.from, run.to]) h += `<circle cx="${X(q[0])}" cy="${Z(q[1])}" r="8" fill="var(--card-background-color)" stroke="${col}" stroke-width="3"/>`;
    }
    for (const kind of ['center', 'pendant', 'spots']) for (const q of P[kind] || []) {
      const on = q.id === this._lpick, col = on ? 'var(--primary-color)' : '#fbbf24';
      for (const [x, z] of q.pts || []) h += kind === 'pendant' // a hanging light: a shade seen from above (a dome with its bulb)
        ? `<circle cx="${X(x)}" cy="${Z(z)}" r="${on ? 12 : 9}" fill="var(--card-background-color)" stroke="${col}" stroke-width="${on ? 4 : 3}" stroke-opacity="${on ? 1 : 0.6}"/><circle cx="${X(x)}" cy="${Z(z)}" r="${on ? 4.5 : 3.5}" fill="${col}" fill-opacity="${on ? 1 : 0.6}" pointer-events="none"/>`
        : kind === 'center'
        ? `<circle cx="${X(x)}" cy="${Z(z)}" r="${on ? 11 : 8}" fill="${col}" fill-opacity="${on ? 0.9 : 0.45}" stroke="var(--card-background-color)" stroke-width="2"/><circle cx="${X(x)}" cy="${Z(z)}" r="${on ? 20 : 15}" fill="none" stroke="${col}" stroke-opacity=".5" stroke-dasharray="3 3" pointer-events="none"/>`
        : `<circle cx="${X(x)}" cy="${Z(z)}" r="${on ? 7 : 5}" fill="${col}" fill-opacity="${on ? 0.95 : 0.45}" stroke="var(--card-background-color)" stroke-width="1.5"/>`;
    }
    return h;
  }
  // placing a light on the plan: a ceiling light goes where you tap (or drag it); a spot group gets a spot where you
  // tap, a spot moves when dragged and goes when tapped again. Not outside the room, nor on another light of its kind.
  _lightOp(r, p, tol) {
    const id = this._lpick; if (!r || !id) return null;
    if (r.strip_runs?.[id]) { // a strip's stretch: drag to draw it, drag an end to change it, drag the middle to move it
      const run = r.strip_runs[id], sn = v => Math.round(v * 20) / 20, f0 = [...run.from], t0 = [...run.to];
      const endAt = ['from', 'to'].find(k => Math.hypot(p[0] - run[k][0], p[1] - run[k][1]) <= tol);
      if (endAt) return { move: m => { run[endAt] = [sn(m[0]), sn(m[1])]; }, end: moved => moved };
      if (segDist(p, [...run.from, ...run.to]) <= tol * 0.7) return { move: m => { const dx = sn(m[0] - p[0]), dz = sn(m[1] - p[1]); run.from = [r2(f0[0] + dx), r2(f0[1] + dz)]; run.to = [r2(t0[0] + dx), r2(t0[1] + dz)]; }, end: moved => moved };
      const a = [sn(p[0]), sn(p[1])];
      return { move: m => { run.from = a; run.to = [sn(m[0]), sn(m[1])]; }, end: moved => { if (!moved || Math.hypot(run.to[0] - run.from[0], run.to[1] - run.from[1]) < 0.1) { run.from = f0; run.to = t0; return false; } return true; } };
    }
    const kind = this._lkind(r, id), sh = this._shape(r), bb = lightBox(sh.rects, sh.poly), snap = v => Math.round(v * 20) / 20;
    const inside = ([x, z]) => sh.poly ? inPoly(x, z, sh.poly) : sh.rects.some(([a, b, c, d]) => x > a + 0.05 && x < c - 0.05 && z > b + 0.05 && z < d - 0.05);
    const PL = this._roomPlaces(r), others = (POINT_KINDS.includes(kind) ? POINT_KINDS.flatMap(k => PL[k] || []) : PL[kind] || []).filter(q => q.id !== id && !q.auto);
    let pts = (placePts(r.light_place?.[id]) || []).map(q => [...q]);
    const ok = (q, skip) => {
      if (!inside(q)) { this._lmsg = t('Outside {0}: put it inside the room.', this._roomName(r, this._sel)); return false; }
      const hit = others.find(o => placesClash(kind, o, { zone: 'pt', pts: [q] }, bb));
      if (hit) { this._lmsg = t('Too close to {0}.', this._lname(r, hit.id)); return false; }
      if (kind === 'spots' && pts.some((s, i) => i !== skip && Math.hypot(s[0] - q[0], s[1] - q[1]) < SPOT_GAP)) { this._lmsg = t('Too close to another spot.'); return false; }
      this._lmsg = ''; return true;
    };
    const save = () => { this._lightOpt(r, id, { place: !pts.length ? '' : POINT_KINDS.includes(kind) ? pts[0].map(r2) : pts.map(q => q.map(r2)) }); };
    const near = kind === 'spots' ? pts.findIndex(s => Math.hypot(s[0] - p[0], s[1] - p[1]) <= tol) : 0;
    if (POINT_KINDS.includes(kind) || near >= 0) { // move the lamp / this spot (a spot tapped without moving it goes)
      const i = Math.max(0, near), from = pts[i] ? [...pts[i]] : null; let changed = false;
      return {
        move: m => { const q = [snap(m[0]), snap(m[1])]; if (ok(q, i)) { pts[i] = q; changed = true; save(); } },
        end: (moved, m) => {
          if (moved) return changed;
          if (kind === 'spots') { pts.splice(i, 1); save(); this._lmsg = ''; return true; }
          const q = [snap(m[0]), snap(m[1])]; if (!ok(q, 0)) { if (from) pts[0] = from; return false; } pts[0] = q; save(); return true;
        },
      };
    }
    return { end: (moved, m) => { const q = [snap(m[0]), snap(m[1])]; if (!ok(q, -1)) return false; pts.push(q); save(); return true; } };
  }
  _entRowHtml(r, key, id) {
    const R = this._reg, ok = !!this._hass.states[id];
    let opts = '', sub = '';
    if (key === 'lights') {
      const fx = (r.light_fx || {})[id] || '';
      // settings that belong to this kind of light sit in its own card, under its options
      if (fx === 'strip') sub = this._stripHtml(r, id);
      else if (fx === 'tv' && !r.tv_glow && !arr(r.furniture).some(f => f?.type === 'tv')) sub = `<div class="sh-hint">${t('No TV in this room yet: add one in Furniture and this light glows around it.')}</div>`;
      const col = arr(r.color_lights).includes(id), simple = arr(r.simple_lights).includes(id);
      opts = `<select data-lfx="${id}" title="How it is drawn in 3D">${LIGHT_FX.map(([v, n]) => `<option value="${v}" ${v === fx ? 'selected' : ''}>${t(n)}</option>`).join('')}</select>${this._placeHtml(r, id, GARDEN_FX.includes(fx) ? 'center' : fx || 'center')}
        <label><input type="checkbox" data-lcol="${id}" ${col ? 'checked' : ''}>${t('Colours')}</label><label><input type="checkbox" data-lsim="${id}" ${simple ? 'checked' : ''}>${t('On / off only')}</label>`;
    }
    // The name can be changed right here, for this dashboard only (room `names`); Home Assistant is not changed.
    const own = (r.names || {})[id] ?? (key === 'lights' ? (r.light_names || {})[id] : undefined);
    const cur = own ?? (ok ? R.name(id) : id);
    const name = `<label class="sh-namebox"><ha-icon icon="mdi:pencil-outline"></ha-icon><input class="sh-rename" data-rename="${id}" value="${esc(cur)}" placeholder="${esc(ok ? R.name(id) : id)}" title="${esc(t('Rename'))}" aria-label="${esc(t('Name of {0}', id))}"></label>`;
    const note = !ok ? t('not found') : own != null ? `${esc(id)} · ${t('name on this dashboard')}` : esc(id);
    return `<div class="sh-ent ${ok ? '' : 'bad'}"><span class="nm">${name}<small>${note}</small></span>${opts}
      <button class="sh-x" data-rm="${id}" data-key="${key}" title="Remove from this room"><ha-icon icon="mdi:close"></ha-icon></button>${sub ? `<div class="sh-sub">${sub}</div>` : ''}</div>`;
  }
  // a name for this dashboard only (room `names`); an empty field, or the entity's own name, removes it
  _rename(inp, r) {
    const id = inp.dataset.rename, v = inp.value.trim(), small = inp.closest('.nm')?.querySelector('small');
    const names = { ...(r.names || {}) };
    if (!v || v === this._reg.name(id)) delete names[id]; else names[id] = v;
    if (r.light_names?.[id] != null) { const ln = { ...r.light_names }; delete ln[id]; if (Object.keys(ln).length) r.light_names = ln; else delete r.light_names; }
    if (Object.keys(names).length) r.names = names; else delete r.names;
    this._dropName(id, r); // one name per entity on this dashboard: the one given here
    this._emit();
    if (small) { small.textContent = `${id} · ${t(names[id] ? 'name on this dashboard' : 'default name')}`; small.style.color = 'var(--success-color, #43a047)'; }
  }
  // Security: for each gate / garage door picked, the sensors that tell whether it is open — a contact sensor, or a
  // camera's state classification (Frigate) — with suggestions found by name and device
  // Water → each pump: what it shows while running (power, running time or both), how many taps turn it on, and its
  // power sensor (found on the pump's device when empty). Kept on the pump's entry in `pumps` ({entity, show, presses, power}).
  // "Found from": the integrations a panel reads, whether Home Assistant has them, and a switch to hide that part of
  // the card (stored only when off, e.g. panels.media_server.sonarr: false)
  _integrations(det, k, cur, set) {
    const ents = this._hass.entities || {}, states = this._hass.states;
    const of = p => Object.keys(ents).filter(id => ents[id].platform === p && states[id]);
    // "14 entities", or with several servers of the same integration (one config entry each) "2 servers · 14 entities"
    const n = p => { const ids = of(p), c = ids.length, k = new Set(ids.map(id => ents[id].config_entry_id || '-')).size;
      return c ? `${k > 1 ? `${k} ${t('servers')} · ` : ''}${c} ${c === 1 ? t('entity') : t('entities')}` : ''; };
    const nodes = [...new Set(Object.keys(states).map(id => id.match(/^sensor\.node_(.+)_cpu_used$/)).filter(Boolean).map(m => m[1]))], pve = nodes[0];
    const hybrid = ['hybrid', 'jellyha'].includes(cur.integration) || (!cur.integration && !of('jellyfin').length && of('jellyha').length);
    // [key stored in the panel's config (null: no switch), name, what it shows, found, detail, hint when not found]
    const rows = {
      energy: [['solar_forecast', 'Forecast.Solar', 'Solar Forecast box', of('forecast_solar').length > 0, n('forecast_solar'), 'Add the Forecast.Solar integration for a solar forecast']],
      media_server: [
        ['jellyfin', 'Jellyfin', 'Now Watching, playing on the TV', of('jellyfin').length > 0, n('jellyfin'), 'Add the Jellyfin integration'],
        [null, 'JellyHA', hybrid ? 'Now Watching, clients and library (Jellyfin + JellyHA)' : 'Used with “Jellyfin + JellyHA”', of('jellyha').length > 0, n('jellyha'), 'Optional (HACS)'],
        ['plex', 'Plex', 'Now Watching, library counts', of('plex').length > 0, n('plex'), 'Add the Plex integration'],
        ['sonarr', 'Sonarr', 'Shows, Wanted, Coming Up, storage', of('sonarr').length > 0, n('sonarr'), 'Add the Sonarr integration'],
        ['radarr', 'Radarr', 'Movies, Coming Up', of('radarr').length > 0, n('radarr'), 'Add the Radarr integration'],
        ['qbittorrent', 'qBittorrent', 'Downloads', of('qbittorrent').length > 0, n('qbittorrent'), 'Add the qBittorrent integration'],
      ],
      homelab: [[null, 'Proxmox VE', 'Server, containers and VMs', !!pve, pve ? `${nodes.length > 1 ? t('nodes') : t('node')} ${nodes.join(', ')}` : '', 'Add the Proxmox VE integration (HACS)']],
    }[k];
    if (!rows) return;
    const box = document.createElement('div'); box.className = 'sh-int';
    box.innerHTML = `<small>${t('Found from')}</small>`;
    for (const [key, name, what, found, detail, hint] of rows) {
      const r = document.createElement('div'); r.className = `sh-intr ${found ? 'ok' : 'no'}`; if (key) r.dataset.int = key;
      r.innerHTML = `<ha-icon icon="${found ? 'mdi:check-circle' : 'mdi:minus-circle-outline'}"></ha-icon><span><b>${esc(name)}</b><small>${esc(t(what))}${found ? (detail ? ` · ${esc(detail)}` : '') : ` · ${esc(t('Not found'))}: ${esc(t(hint))}`}</small></span>`;
      if (key && found) {
        const sw = document.createElement('ha-switch'); sw.checked = cur[key] !== false;
        sw.addEventListener('change', () => {
          const next = { ...(typeof this._config.panels?.[k] === 'object' && this._config.panels[k] ? this._config.panels[k] : {}) };
          if (sw.checked) delete next[key]; else next[key] = false;
          set(k, Object.keys(next).length ? next : undefined);
        });
        r.appendChild(sw);
      }
      box.appendChild(r);
    }
    det.appendChild(box);
  }

  // Security → each lock: a name, what it locks (a door, a gate, a safe…: its icon, with a small padlock for the state)
  // and an icon of its own. Kept on the lock's entry in `locks` ({entity, name, kind, icon}).
  _lockOptions(det, P) {
    const S = typeof P.security === 'object' && P.security ? P.security : null, list = arr(S?.locks);
    if (!list.length) return;
    const box = document.createElement('div'); box.className = 'sh-ed'; box.style.marginTop = '10px';
    box.innerHTML = `<div style="font-weight:600;margin-bottom:4px">${t('Locks')}</div>`;
    det.appendChild(box);
    list.forEach((e, i) => {
      const id = entityId(e); if (!id) return;
      const o = typeof e === 'object' ? e : { entity: id };
      const row = document.createElement('div'); row.className = 'sh-ent'; row.style.display = 'block';
      row.innerHTML = `<span class="nm">${esc(this._reg.name(id))}<small>${esc(id)}</small></span>`;
      row.appendChild(this._form([{ type: 'grid', name: '', schema: [{ name: 'name', selector: { text: {} } }, { name: 'kind', selector: sel(LOCK_KINDS) }] }, { name: 'icon', selector: { icon: {} } }],
        { name: o.name || '', kind: o.kind || '', icon: o.icon || '' }, (v, typing) => {
          const x = S.locks[i], obj = { ...(typeof x === 'object' && x ? x : {}), entity: id }; delete obj.id;
          for (const kk of ['name', 'kind', 'icon']) { if (v[kk]) obj[kk] = v[kk]; else delete obj[kk]; }
          S.locks[i] = Object.keys(obj).length === 1 ? id : obj; this._emit(typing);
        }, { name: 'Name (empty: the lock’s name)', kind: 'What it locks', icon: 'Icon (empty: from what it locks)' }, true));
      box.appendChild(row);
    });
  }
  // Irrigation → each zone: a name and the entity that holds how long it waters (a number helper in seconds, shown
  // as minutes on its tile). Kept on the zone's entry in `zones` ({entity, name, duration}).
  _zoneOptions(det, P) {
    const I = typeof P.irrigation === 'object' && P.irrigation ? P.irrigation : null, key = I?.zones ? 'zones' : 'valves', list = arr(I?.[key]);
    if (!list.length) return;
    const box = document.createElement('div'); box.className = 'sh-ed'; box.style.marginTop = '10px';
    box.innerHTML = `<div style="font-weight:600;margin-bottom:4px">${t('Zones')}</div>`;
    det.appendChild(box);
    list.forEach((e, i) => {
      const id = entityId(e); if (!id) return;
      const o = typeof e === 'object' ? e : { entity: id };
      const row = document.createElement('div'); row.className = 'sh-ent'; row.style.display = 'block';
      row.innerHTML = `<span class="nm">${esc(this._reg.name(id))}<small>${esc(id)}</small></span>`;
      row.appendChild(this._form([{ name: 'name', selector: { text: {} } }, { name: 'duration', selector: { entity: { domain: ['number', 'input_number', 'sensor'] } } }],
        { name: o.name || '', duration: o.duration || '' }, (v, typing) => {
          const x = I[key][i], obj = { ...(typeof x === 'object' && x ? x : {}), entity: id };
          for (const kk of ['name', 'duration']) { if (v[kk]) obj[kk] = v[kk]; else delete obj[kk]; }
          I[key][i] = Object.keys(obj).length === 1 ? id : obj; this._emit(typing);
        }, { name: 'Name (empty: the valve’s name)', duration: 'Watering time (a number in seconds, shown in minutes)' }, true));
      box.appendChild(row);
    });
  }
  // Devices → each battery picked: its name and icon on the panel, its charging sensor (a binary sensor, or a text
  // sensor such as "Charging" / "Not Charging") and its tracker; each found on the device when empty.
  // Kept on the entry in `entities` ({battery, name, icon, charging | charging_state, tracker}).
  _deviceOptions(det, P) {
    const D = typeof P.devices === 'object' && P.devices ? P.devices : null, list = arr(D?.entities);
    if (!list.length) return;
    const box = document.createElement('div'); box.className = 'sh-ed'; box.style.marginTop = '10px';
    box.innerHTML = `<div style="font-weight:600;margin-bottom:4px">${t('Devices')}</div><div class="sh-hint">${t('Leave a field empty and it is found on the device.')}</div>`;
    det.appendChild(box);
    list.forEach((e, i) => {
      const id = typeof e === 'string' ? e : e?.battery; if (!id) return;
      const o = typeof e === 'object' ? e : { battery: id };
      const row = document.createElement('div'); row.className = 'sh-ent'; row.style.display = 'block';
      row.innerHTML = `<span class="nm">${esc(this._reg.name(id))}<small>${esc(id)}</small></span>`;
      row.appendChild(this._form([{ type: 'grid', name: '', schema: [{ name: 'name', selector: { text: {} } }, { name: 'icon', selector: { icon: {} } }] },
        { name: 'charging', selector: { entity: { domain: ['binary_sensor', 'sensor'] } } }, { name: 'tracker', selector: { entity: { domain: 'device_tracker' } } }],
        { name: o.name || '', icon: o.icon || '', charging: o.charging || o.charging_state || '', tracker: o.tracker || '' }, (v, typing) => {
          const x = D.entities[i], obj = { ...(typeof x === 'object' && x ? x : {}), battery: id }; delete obj.charging; delete obj.charging_state;
          for (const kk of ['name', 'icon', 'tracker']) { if (v[kk]) obj[kk] = v[kk]; else delete obj[kk]; }
          if (v.charging) obj[v.charging.startsWith('sensor.') ? 'charging_state' : 'charging'] = v.charging; // a text sensor is read for its words
          D.entities[i] = Object.keys(obj).length === 1 ? id : obj; this._emit(typing);
        }, { name: 'Name (empty: the device’s name)', icon: 'Icon (empty: from the kind of device)', charging: 'Charging sensor', tracker: 'Where it is (tracker)' }, true));
      box.appendChild(row);
    });
  }
  // Calendar & To-do, grouped: what the tab shows and the Home tab card first, then a Calendars box (the calendars, the view
  // it opens on, the header badge, days ahead, each calendar's name / colour / icon), then a To-do lists box (the lists and
  // each list's name / colour). Each form gets only its own fields, so one form never writes another's stale values back.
  _calForms(det, P, schema, data, onForm, labels) {
    const C = typeof P.calendar === 'object' && P.calendar ? P.calendar : {};
    const form = names => { const sc = schema.filter(f => names.includes(f.name)); if (!sc.length) return null;
      const dt = {}; for (const f of sc) dt[f.name] = data[f.name]; return this._form(sc, dt, onForm, labels); };
    const top = form(['mode', 'home']); if (top) det.appendChild(top);
    for (const [kk, title, icon, names] of [['entities', 'Calendars', 'mdi:calendar-month', ['entities', 'view', 'badge', 'days']], ['todo', 'To-do lists', 'mdi:format-list-checks', ['todo']]]) {
      const f = form(names); if (!f) continue; // the mode leaves this group out
      const box = document.createElement('div'); box.className = 'sh-calg';
      box.innerHTML = `<div class="sh-calg-h"><ha-icon icon="${icon}"></ha-icon>${esc(t(title))}</div>`;
      box.appendChild(f); this._calOptions(box, C, kk); det.appendChild(box);
    }
  }
  // Car, grouped: the car itself first (its device, model, name, colour, battery and range: every card uses them), then a box
  // for each card of the Car tab (Car, Charging, Since last charge) with a switch to show or hide it (stored only when off:
  // panels.car.vehicle_card / charging_card / trip_card: false) and the fields only that card uses (hidden while it is off).
  _carForms(det, cur, schema, data, onForm, labels, set) {
    const pick = (sc, names) => sc.flatMap(f => (f.type === 'grid' ? (g => (g.length ? [{ ...f, schema: g }] : []))(pick(f.schema, names)) : names(f.name) ? [f] : []));
    const form = names => { const sc = pick(schema, names); if (!sc.length) return null; const dt = {};
      const fill = l => l.forEach(f => (f.type === 'grid' ? fill(f.schema) : (dt[f.name] = data[f.name]))); fill(sc);
      return this._form(sc, dt, onForm, labels); };
    const TOP = ['device', 'model', 'name', 'color', 'drive', 'battery', 'range'];
    const CHARGE = ['charging', 'power', 'status', 'time', 'charge_switch', 'charge_start', 'charge_stop', 'charge_limit', 'charge_current',
      'energy_per_charge', 'cost_per_charge', 'energy_month', 'cost_month', 'energy_year', 'cost_year'];
    const TRIP = ['capacity'];
    const top = form(n => TOP.includes(n)); if (top) det.appendChild(top);
    for (const [key, title, icon, names, hint] of [
      ['vehicle_card', 'Car', 'mdi:car', n => !TOP.includes(n) && !CHARGE.includes(n) && !TRIP.includes(n), 'The car’s picture, lock, doors, tyres, location and buttons; Climate & comfort opens from it.'],
      ['charging_card', 'Charging', 'mdi:ev-station', n => CHARGE.includes(n), 'The charger’s power, the battery, Start / Stop, charge limit and current, and the energy and cost of each charge, month and year.'],
      ['trip_card', 'Since last charge', 'mdi:battery-clock-outline', n => TRIP.includes(n), 'Battery used, distance driven and consumption since the car was last charged (from the battery, charging and odometer entities).']]) {
      const on = cur[key] !== false, box = document.createElement('div'); box.className = 'sh-calg sh-carg';
      box.innerHTML = `<div class="sh-calg-h"><ha-icon icon="${icon}"></ha-icon><span style="flex:1">${esc(t(title))}</span></div><div class="sh-hint">${esc(t(hint))}</div>`;
      const sw = document.createElement('ha-switch'); sw.checked = on; sw.dataset.carCard = key; sw.setAttribute('aria-label', t(title));
      sw.addEventListener('change', () => { const o = { ...cur }; if (sw.checked) delete o[key]; else o[key] = false; set('car', Object.keys(o).length ? o : undefined); this._render(); });
      box.querySelector('.sh-calg-h').appendChild(sw);
      if (on) { const f = form(names); if (f) box.appendChild(f); }
      det.appendChild(box);
    }
  }
  // a calendar's or list's own name and colour (calendars: an icon too). The colour is the one its events, chip and list
  // take on the Calendar tab (empty: one of the card's own, in order).
  _calOptions(box, C, kk) {
    const list = arr(C[kk]); if (!list.length) return;
    box.insertAdjacentHTML('beforeend', `<div class="sh-co-tab"><b>${t('Names and colours')}</b></div><div class="sh-hint">${t('Leave a field empty for the default: the entity’s name, and a colour of its own.')}</div>`);
    list.forEach((e, i) => {
      const id = entityId(e); if (!id) return;
      const o = typeof e === 'object' && e ? e : { entity: id };
      const row = document.createElement('div'); row.className = 'sh-ent'; row.style.display = 'block';
      row.innerHTML = `<span class="nm">${esc(this._reg.name(id))}<small>${esc(id)}</small></span>`;
      row.appendChild(this._form([{ type: 'grid', name: '', schema: [{ name: 'name', selector: { text: {} } }, { name: 'color', selector: { color_rgb: {} } }, ...(kk === 'entities' ? [{ name: 'icon', selector: { icon: {} } }] : [])] }],
        { name: o.name || '', color: hex2rgb(o.color), icon: o.icon || '' }, (v, typing) => {
          const x = C[kk][i], obj = { ...(typeof x === 'object' && x ? x : {}), entity: id };
          for (const f of ['name', 'icon']) { if (v[f]) obj[f] = v[f]; else delete obj[f]; }
          const hx = rgb2hex(v.color); if (hx) obj.color = hx; else delete obj.color;
          C[kk][i] = Object.keys(obj).length === 1 ? id : obj; this._emit(typing);
        }, { name: 'Name (empty: the entity’s name)', color: 'Colour', icon: 'Icon (empty: from the event)' }, true));
      box.appendChild(row);
    });
  }
  _pumpOptions(det, P) {
    const W = typeof P.water === 'object' && P.water ? P.water : null, list = arr(W?.pumps);
    if (!list.length) return;
    const box = document.createElement('div'); box.className = 'sh-ed'; box.style.marginTop = '10px';
    box.innerHTML = `<div style="font-weight:600;margin-bottom:4px">${t('Pumps')}</div>`;
    det.appendChild(box);
    list.forEach((e, i) => {
      const id = entityId(e); if (!id) return;
      const o = typeof e === 'object' ? e : { entity: id };
      const row = document.createElement('div'); row.className = 'sh-ent'; row.style.display = 'block';
      row.innerHTML = `<span class="nm">${esc(this._reg.name(id))}<small>${esc(id)}</small></span>`;
      row.appendChild(this._form([
        { name: 'show', selector: sel([['power', 'Power'], ['time', 'Running time'], ['both', 'Running time and power']]) },
        { name: 'presses', selector: sel([['2', 'Two presses (tap again to confirm)'], ['1', 'One press']]) },
        { name: 'power', selector: { entity: { domain: 'sensor', device_class: 'power' } } },
      ], { show: o.show || 'power', presses: String(o.presses ?? (o.confirm === false ? 1 : 2)), power: o.power || '' }, v => {
        const obj = { ...o, entity: id }; delete obj.confirm;
        if (v.show && v.show !== 'power') obj.show = v.show; else delete obj.show;
        if (String(v.presses) === '1') obj.presses = 1; else delete obj.presses;
        if (v.power) obj.power = v.power; else delete obj.power;
        W.pumps[i] = Object.keys(obj).length === 1 ? id : obj; this._emit();
      }, { show: 'While it runs, show', presses: 'To turn it on', power: 'Power sensor (found on the pump’s device when empty)' }));
      box.appendChild(row);
    });
  }
  _entranceSensors(det, P) {
    const S = typeof P.security === 'object' && P.security ? P.security : null, list = arr(S?.entrances);
    if (!list.length) return;
    const R = this._reg, words = id => (this._reg.name(id) + ' ' + id).toLowerCase().split(/[^a-z0-9\u0600-\u06ff]+/).filter(w => w.length > 2 && !/^(cover|switch|button|script|relay|the|open|close|sensor|binary)$/.test(w));
    const box = document.createElement('div'); box.className = 'sh-ed'; box.style.marginTop = '10px';
    box.innerHTML = `<div style="font-weight:600;margin-bottom:4px">${t('Gates, garage doors, barriers, shutters')}</div><div class="sh-hint">${t('Tell each gate whether it is open: a door or contact sensor, or a camera that recognises the gate’s state (Frigate state classification: a sensor that reads open / closed). Add a second one as a backup.')}</div>`;
    det.appendChild(box);
    list.forEach((e, i) => {
      const id = entityId(e); if (!id) return;
      const o = typeof e === 'object' ? e : { entity: id }, cur = arr(o.sensor);
      const isText = x => /^(sensor|select|input_select|input_text|text)\./.test(x || '');
      // the entry as it is now (the name / kind form and the sensors form each change part of it)
      const now = () => { const x = S.entrances[i]; return typeof x === 'object' && x ? { ...x } : { entity: id }; };
      const put = obj => { S.entrances[i] = Object.keys(obj).length === 1 ? id : obj; };
      const row = document.createElement('div'); row.className = 'sh-ent'; row.style.display = 'block';
      // suggestions: contact sensors / text sensors on the same device, or sharing a word with the gate's name
      const ws = words(id), dev = R.ents[id]?.device_id;
      const sugg = Object.keys(this._hass.states).filter(x => (x.startsWith('binary_sensor.') && ['door', 'garage_door', 'opening', 'window'].includes(R.dc(x))) || (x.startsWith('sensor.') && (R.platform(x) === 'frigate' || /state|status|position/.test(x))))
        .filter(x => !cur.includes(x) && ((dev && R.ents[x]?.device_id === dev) || words(x).some(w => ws.includes(w)))).slice(0, 4);
      row.innerHTML = `<span class="nm">${esc(R.name(id))}<small>${esc(id)}</small></span>${sugg.length ? `<div class="sh-hint" style="margin:4px 0">${t('Suggested')}: ${sugg.map(x => `<button class="sh-chip" data-sg="${esc(x)}">${esc(R.name(x))}</button>`).join(' ')}</div>` : ''}`;
      row.appendChild(this._form([{ type: 'grid', name: '', schema: [{ name: 'name', selector: { text: {} } }, { name: 'kind', selector: sel(ENTRANCE_KINDS) }] }],
        { name: o.name || '', kind: o.kind || o.type || '' }, (v, typing) => {
          const obj = { ...now(), entity: id }; delete obj.type;
          for (const kk of ['name', 'kind']) { if (v[kk]) obj[kk] = v[kk]; else delete obj[kk]; }
          put(obj); this._emit(typing);
        }, { name: 'Name (empty: the entity’s name)', kind: 'Kind (sets the icon)' }, true));
      row.appendChild(this._form([{ name: 'sensor', selector: { entity: { domain: ['binary_sensor', 'sensor', 'select', 'input_select', 'cover', 'lock', 'input_boolean'] } } }, { name: 'sensor_2', selector: { entity: { domain: ['binary_sensor', 'sensor', 'select', 'input_select', 'cover', 'lock', 'input_boolean'] } } }],
        { sensor: cur[0] || '', sensor_2: cur[1] || '' }, v => {
          const nx = [v.sensor, v.sensor_2].filter(Boolean), obj = { ...now(), entity: id }; delete obj.sensor_2;
          if (nx.length) obj.sensor = nx.length > 1 ? nx : nx[0]; else delete obj.sensor;
          put(obj); this._emit();
          if (nx.some(isText) !== cur.some(isText)) this._render(); // the open / closed words come and go with a text sensor
        }, { sensor: 'Open / closed sensor', sensor_2: 'Second sensor (backup)' }));
      // a text sensor (Frigate's state classification…): the words it uses for open and closed, when they aren't the
      // usual ones (open, opened, ajar… / closed, shut…). Written as lists: open_states / closed_states.
      const txt = cur.filter(isText);
      if (txt.length) {
        const reads = txt.map(x => this._hass.states[x]?.state).filter(x => x != null && !['unknown', 'unavailable'].includes(x));
        const list = x => String(x || '').split(',').map(w => w.trim()).filter(Boolean);
        row.appendChild(this._form([{ type: 'grid', name: '', schema: [{ name: 'open_states', selector: { text: {} } }, { name: 'closed_states', selector: { text: {} } }] }],
          { open_states: arr(o.open_states).join(', '), closed_states: arr(o.closed_states).join(', ') }, (v, typing) => {
            const obj = { ...now(), entity: id };
            for (const kk of ['open_states', 'closed_states']) { const w = list(v[kk]); if (w.length) obj[kk] = w; else delete obj[kk]; }
            put(obj); this._emit(typing);
          }, { open_states: 'Words that mean open (comma-separated)', closed_states: 'Words that mean closed (comma-separated)' }, true));
        const h = document.createElement('div'); h.className = 'sh-hint'; h.style.margin = '2px 0 4px';
        h.textContent = (reads.length ? t('The sensor reads “{0}” now.', reads.join(' / ')) + ' ' : '') + t('Empty: open, opened, ajar… and closed, shut… are understood on their own.');
        row.appendChild(h);
      }
      row.querySelectorAll('[data-sg]').forEach(b => b.addEventListener('click', () => {
        const nx = [...cur, b.dataset.sg].slice(0, 2), obj = { ...now(), entity: id, sensor: nx.length > 1 ? nx : nx[0] };
        put(obj); this._emit(); this._render();
      }));
      box.appendChild(row);
    });
  }
  // People: who shows at the top (empty: everyone), and for each person the rows of their phone panel. A field left
  // empty is found on the person's phone (Home Assistant app); anything picked wins.
  _mPeople(det) {
    const C = this._config, all = Object.keys(this._hass.states).filter(x => x.startsWith('person.'));
    det.appendChild(this._form([{ name: 'persons', selector: { entity: { domain: 'person', multiple: true } } }], { persons: arr(C.persons) }, v => {
      if (arr(v.persons).length) C.persons = arr(v.persons); else delete C.persons; this._emit(); this._render();
    }, { persons: 'People at the top (empty: everyone)' }));
    const sensor = { entity: { domain: ['sensor', 'binary_sensor'] } };
    for (const p of arr(C.persons).length ? arr(C.persons) : all) {
      const o = { ...(C.people?.[p] || {}) }, d = document.createElement('details'); d.className = 'sh-panel'; d.style.margin = '8px 0 0';
      d.innerHTML = `<summary><span><b>${esc(this._reg.name(p))}</b><br><small>${t('Phone panel: leave every field empty to find them on the phone; once you pick one, only what you pick shows')}</small></span></summary>`;
      d.appendChild(this._form([
        { name: 'name', selector: { text: {} } }, { name: 'tracker', selector: { entity: { domain: 'device_tracker' } } },
        { type: 'grid', name: '', schema: [{ name: 'battery', selector: sensor }, { name: 'charging', selector: sensor }, { name: 'location', selector: sensor }, { name: 'ringer', selector: sensor }, { name: 'wifi', selector: sensor }] },
        { name: 'entities', selector: { entity: { multiple: true } } },
        { name: 'buttons', selector: { entity: { domain: ['button', 'input_button', 'script', 'scene', 'switch', 'input_boolean'], multiple: true } } },
      ], { ...o, entities: arr(o.entities), buttons: arr(o.buttons).map(entityId).filter(Boolean) }, (v, typing) => {
        const n = { ...(C.people?.[p] || {}) };
        for (const [k, val] of Object.entries(v)) {
          let x = val; if (k === 'buttons') x = arr(val).map(id => arr(n.buttons).find(b => typeof b === 'object' && entityId(b) === id) || id);
          if (x === '' || x == null || (Array.isArray(x) && !x.length)) delete n[k]; else n[k] = x;
        }
        C.people = { ...(C.people || {}) }; if (Object.keys(n).length) C.people[p] = n; else delete C.people[p]; if (!Object.keys(C.people).length) delete C.people;
        this._emit(typing);
      }, { name: 'Name on the panel (empty: the phone’s name)', tracker: 'Phone tracker', battery: 'Battery', charging: 'Charging', location: 'Address', ringer: 'Ringer mode', wifi: 'Wi-Fi', entities: 'More rows (any entity)', buttons: 'Buttons (ring the phone, find it, scripts…)' }));
      // each button: a name and an icon of its own for this dashboard (empty: the button's name without "button" and the
      // phone's name, and an icon picked from what it does)
      arr(o.buttons).forEach((b, bi) => {
        const id = entityId(b); if (!id) return;
        const bo = typeof b === 'object' ? b : { entity: id }, row = document.createElement('div'); row.className = 'sh-ent'; row.style.display = 'block';
        row.innerHTML = `<span class="nm">${t('Button')}: ${esc(this._reg.name(id))}<small>${esc(id)}</small></span>`;
        row.appendChild(this._form([{ type: 'grid', name: '', schema: [{ name: 'name', selector: { text: {} } }, { name: 'icon', selector: { icon: {} } }] }], { name: bo.name || '', icon: bo.icon || '' }, (v, typing) => {
          const n = { ...C.people[p] }, list = arr(n.buttons).slice(), nb = { ...bo, entity: id };
          for (const k of ['name', 'icon']) { if (v[k]) nb[k] = v[k]; else delete nb[k]; }
          list[bi] = Object.keys(nb).length === 1 ? id : nb; n.buttons = list; C.people = { ...C.people, [p]: n }; this._emit(typing);
        }, { name: 'Name on this dashboard', icon: 'Icon (empty: picked from what it does)' }));
        d.appendChild(row);
      });
      det.appendChild(d);
    }
  }
  // removes an entity's dashboard name everywhere except in `keep` (the card's `names`, other rooms' `names` / `light_names`)
  _dropName(id, keep) {
    for (const h of [this._config, ...this._rooms]) if (h !== keep) for (const k of ['names', 'light_names']) if (h[k]?.[id] != null) { delete h[k][id]; if (!Object.keys(h[k]).length) delete h[k]; }
  }
  // a plug written as {entity, name, power} keeps its extra settings when the list changes
  _keepObj(r, key, id) { return arr(r[key]).find(e => typeof e === 'object' && entityId(e) === id) || id; }
  _addEntity(r, id, found) {
    const key = roleOf(this._reg, id), fkey = ROLES.find(x => x[0] === key)[2];
    if (SINGLE_ROLES.includes(key)) r[key] = id;
    else { const [ids] = this._roleList(r, key, fkey, found); if (!ids.includes(id)) r[key] = [...ids.map(x => this._keepObj(r, key, x)), id]; }
    this._emit(); this._render();
  }
  _lightOpt(r, id, o) {
    const fx = { ...(r.light_fx || {}) }, col = new Set(arr(r.color_lights)), sim = new Set(arr(r.simple_lights)), pl = { ...(r.light_place || {}) };
    if (o === null) { delete fx[id]; col.delete(id); sim.delete(id); delete pl[id]; }
    else {
      if ('place' in o) { if (o.place && (!Array.isArray(o.place) || o.place.length)) pl[id] = o.place; else delete pl[id]; }
      if ('fx' in o) { if (o.fx) fx[id] = o.fx; else delete fx[id]; }
      if ('color' in o) o.color ? col.add(id) : col.delete(id);
      if ('simple' in o) o.simple ? sim.add(id) : sim.delete(id);
    }
    if (Object.keys(fx).length) r.light_fx = fx; else delete r.light_fx;
    if (Object.keys(pl).length) r.light_place = pl; else delete r.light_place;
    if (col.size) r.color_lights = [...col]; else delete r.color_lights;
    if (sim.size) r.simple_lights = [...sim]; else delete r.simple_lights;
  }
  // useful entities that no room shows: not in a linked area, not in any room's lists or furniture
  _unassigned() {
    const R = this._reg, rooms = this._rooms, H = this._H;
    const areas = new Set(rooms.map(r => r.area).filter(Boolean)), used = new Set();
    for (const r of rooms) {
      for (const [key] of ROLES) for (const e of arr(r[key])) used.add(entityId(e));
      for (const f of arr(r.furniture)) furnEntities(f).forEach(e => used.add(e));
    }
    for (const d of arr(H.doors)) used.add(d.entity);
    for (const b of arr(H.lock_badges)) used.add(b.lock || b.entity);
    return Object.keys(this._hass.states).filter(id => USEFUL(id) && R.visible(id) && !used.has(id) && !areas.has(R.areaOf(id))
      && !(id.startsWith('sensor.') && !['temperature', 'humidity', 'power', 'energy', 'illuminance', 'carbon_dioxide', 'pm25'].includes(R.dc(id)))
      && !(id.startsWith('binary_sensor.') && !['motion', 'occupancy', 'presence', 'door', 'window', 'opening', 'garage_door', 'moisture', 'smoke'].includes(R.dc(id))))
      .sort((a, b) => R.name(a).localeCompare(R.name(b)));
  }

  /* ---------------- Furniture mode ---------------- */
  // a room with automatic furniture gets its own list the first time it is edited (the automatic set, as pieces)
  _ownFurniture(i) {
    const r = this._rooms[i];
    if (!Array.isArray(r.furniture)) r.furniture = this._H.auto_furniture && r.furniture !== false ? autoFurnitureConfig(r, this._roomName(r, i)) : [];
    return r.furniture;
  }
  _addPiece(i, type, x, z) {
    const list = this._ownFurniture(i);
    const o = clone(NEW_PIECE[type] || {}), span = o._span; delete o._span;
    list.push(span ? { type, from: [r2(x - span[0]), r2(z - span[1])], to: [r2(x + span[0]), r2(z + span[1])], ...o } : { type, x, z, ...o });
    this._sel = i; this._fsel = list.length - 1; this._toWall(list[list.length - 1]);
    if (type === 'blinds' || type === 'curtain') this._toWindow(list[list.length - 1], x, z);
  }
  // blinds or curtains placed near a window (up to 0.6 m from it) take its place and size: blinds fit the window,
  // curtains run 15 cm past each end of it, so they cover it whole when closed
  _toWindow(f, x, z) {
    let best = null;
    for (const w of this._walls()) {
      if (w[4] !== 'win') continue;
      const [x1, z1, x2, z2] = w, dx = x2 - x1, dz = z2 - z1, L = Math.hypot(dx, dz); if (L < 0.1) continue;
      const t = Math.max(0, Math.min(L, ((x - x1) * dx + (z - z1) * dz) / L)), d = Math.hypot(x1 + dx / L * t - x, z1 + dz / L * t - z);
      if (d <= 0.6 && (!best || d < best.d)) best = { d, x1, z1, ux: dx / L, uz: dz / L, L };
    }
    if (!best) return false;
    const { x1, z1, ux, uz, L } = best, m = f.type === 'curtain' ? 0.15 : 0;
    f.from = [r2(x1 - ux * m), r2(z1 - uz * m)]; f.to = [r2(x1 + ux * (L + m)), r2(z1 + uz * (L + m))];
    return true;
  }
  // A piece close to a wall (up to 35 cm) is pulled flat against it: counters, cabinets, sofas, beds… go where a wall
  // is, not a grid step away from it. It stops at the wall's inner face (walls are drawn on the room's edge lines).
  _toWall(f, again = false) {
    const t = String(f.type || 'box'); if (t === 'ac' && f.style === 'cassette') return; if (['lamp', 'fan', 'marker', 'plant', 'cylinder', 'ball', 'tree', 'sprinkler', 'rug', 'pool', 'car', 'blinds', 'curtain', 'stairs'].includes(t)) return;
    const b = fpBox(footprint(f)), MAG = 0.35, IN = 0.06; let dx = 0, dz = 0, bx = MAG, bz = MAG, fx = null, fz = null;
    for (const [x1, z1, x2, z2] of this._wallSegsHere()) {
      if (Math.abs(x1 - x2) < 1e-6) { // a wall along z at x = x1: the piece's left or right side goes to it
        if (Math.min(z1, z2) > b[3] - 0.05 || Math.max(z1, z2) < b[1] + 0.05) continue;
        for (const [d, fc] of [[x1 + IN - b[0], 'e'], [x1 - IN - b[2], 'w']]) if (Math.abs(d) < bx) { bx = Math.abs(d); dx = d; fx = fc; }
      } else if (Math.abs(z1 - z2) < 1e-6) { // a wall along x at z = z1
        if (Math.min(x1, x2) > b[2] - 0.05 || Math.max(x1, x2) < b[0] + 0.05) continue;
        for (const [d, fc] of [[z1 + IN - b[1], 's'], [z1 - IN - b[3], 'n']]) if (Math.abs(d) < bz) { bz = Math.abs(d); dz = d; fz = fc; }
      }
    }
    if ((t === 'ac' || FRONTED.includes(t)) && !again && (fx || fz)) { // a wall AC blows away from its wall; a toilet, sink, washer… faces away from it: turn it, then put it flat against that wall
      const fc = fx && (!fz || bx <= bz) ? fx : fz;
      if (fc !== (f.facing || 's')) { if (t === 'ac') f.facing = fc; else for (let k = 0; k < 3 && (f.facing || 's') !== fc; k++) turnPiece(f); return this._toWall(f, true); }
    }
    if (dx || dz) movePiece(f, r2(dx), r2(dz));
  }
  _mFurniture(box, r) {
    const auto = !Array.isArray(r.furniture) && this._H.auto_furniture && r.furniture !== false;
    const list = arr(Array.isArray(r.furniture) ? r.furniture : []);
    const f = list[this._fsel];
    box.innerHTML = `<div class="sh-ed">
      ${auto ? '<div class="sh-hint">This room uses automatic furniture (from its name). Placing, moving or suggesting a piece turns it into pieces you can change.</div>' : ''}
      ${r.outdoor ? `<div class="sh-hint">${t('Garden: lay paths, paving and patios with Path / paving and pick the surface; Raised bed makes a bordered bed of bark, soil or gravel. Plants and garden lights put in a raised bed sit on top of it. For fences, go to Shape, Draw with: Separate walls, then pick Fence or Trellis fence as its kind.')} <br><button class="sh-btn" data-gofence style="margin-top:6px"><ha-icon icon="mdi:fence"></ha-icon>${t('Fences & trellis')}</button></div>` : ''}
      <div class="sh-pal">${(r.outdoor ? [...GARDEN_PAL, ...PALETTE.filter(k => !GARDEN_PAL.includes(k))] : PALETTE).map(k => `<button data-pal="${k}" class="${this._place === k ? 'on' : ''}"><ha-icon icon="${FURN_TYPES[k][1]}"></ha-icon>${t(FURN_TYPES[k][0])}</button>`).join('')}</div>
      <div class="sh-row"><button data-suggest><ha-icon icon="mdi:auto-fix"></ha-icon>${t(list.length ? 'Replace with a suggested set' : 'Suggest furniture')}</button>
        ${list.length ? `<button data-clear class="del"><ha-icon icon="mdi:delete-sweep-outline"></ha-icon>${t('Remove all')}</button>` : ''}
        ${r.furniture === false ? '' : `<button data-none><ha-icon icon="mdi:cancel"></ha-icon>${t('No furniture')}</button>`}</div>
      <div class="sh-piece"></div>
      ${list.length ? `<div class="sh-sugg">${list.map((p, k) => `<button class="sh-chip" data-pick="${k}" style="${k === this._fsel ? 'border-color:var(--primary-color)' : ''}"><ha-icon icon="${FURN_TYPES[p.type]?.[1] || 'mdi:shape-outline'}"></ha-icon>${esc(p.name || t(FURN_TYPES[p.type]?.[0] || p.type))}${furnEntities(p).length ? ` <span class="sh-tag">${t('linked')}</span>` : ''}</button>`).join('')}</div>` : ''}
    </div>`;
    box.querySelectorAll('[data-pal]').forEach(b => b.addEventListener('click', () => { this._place = this._place === b.dataset.pal ? null : b.dataset.pal; this._fsel = null; this._render(); }));
    box.querySelector('[data-suggest]').addEventListener('click', () => { r.furniture = autoFurnitureConfig(r, this._roomName(r, this._sel)); this._fsel = null; this._emit(); this._render(); });
    box.querySelector('[data-clear]')?.addEventListener('click', () => { r.furniture = []; this._fsel = null; this._emit(); this._render(); });
    box.querySelector('[data-none]')?.addEventListener('click', () => { r.furniture = false; this._fsel = null; this._emit(); this._render(); });
    box.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => { this._fsel = +b.dataset.pick; this._render(); }));
    box.querySelector('[data-gofence]')?.addEventListener('click', () => { this._mode = 'shape'; this._stool = 'wall'; this._wsel = null; this._place = null; this._fsel = null; this._render(); });
    if (f) this._pieceForm(box.querySelector('.sh-piece'), r, f);
  }
  _pieceForm(slot, r, f) {
    const ty = f.type, ck = COLOR_KEY[ty] || 'color', fields = (PIECE_FIELDS[ty] || []).filter(([k]) => !(ty === 'plant' && k === 'stems' && f.kind !== 'palm')), mainLabel = MAIN_LABEL[ty] || 'Colour'; // Stems only for a palm
    const ents = furnEntities(f);
    const parts = PART_COLORS[ty] || [];
    const data = { name: f.name || '', entities: ents, badge: f.badge !== false, color: hex2rgb(f[ck]) };
    for (const [k, , d] of parts) data['c_' + k] = hex2rgb(typeof f[k] === 'string' ? f[k] : d);
    for (const [k] of fields) if (f[k] !== undefined) data[k] = f[k];
    if (ty === 'nightstand') { data.lamp = f.lamp !== false; data.drawers ??= 2; }
    // a car with a text sensor (a camera's state, "parked" / "away"…): the exact state that means parked
    const carState = ty === 'car' && ents.length ? this._hass.states[ents[0]]?.state : undefined;
    if (ty === 'car' && ents.length) data.parked_state = f.parked_state != null ? String(f.parked_state) : '';
    const schema = [
      { name: 'entities', selector: { entity: { multiple: true, ...(ENTITY_FILTER[ty] ? { filter: ENTITY_FILTER[ty] } : {}) } } },
      ...(ty === 'car' && ents.length ? [{ name: 'parked_state', selector: { text: {} } }] : []),
      { name: 'name', selector: { text: {} } },
      ...(fields.length ? [{ type: 'grid', name: '', schema: fields.map(([name, selector]) => ({ name, selector })) }] : []),
      ...(['path', 'stairs', 'vacuum'].includes(ty) ? [] : [{ name: 'color', selector: { color_rgb: {} } }]),
      ...(parts.length ? [{ type: 'grid', name: '', schema: parts.map(([k]) => ({ name: 'c_' + k, selector: { color_rgb: {} } })) }] : []),
      ...(ents.length || ty === 'ac' ? [{ name: 'badge', selector: { boolean: {} } }] : []), // an AC is linked to its room's climate entity even when none is picked
    ];
    const head = document.createElement('div'); head.className = 'sh-row'; head.style.marginBottom = '6px';
    head.innerHTML = `<b style="flex:1">${esc(t(FURN_TYPES[ty]?.[0] || ty))}</b>${ROUND.includes(ty) ? '' : `<button data-turn title="${t('Turn a quarter clockwise')}"><ha-icon icon="mdi:rotate-right"></ha-icon>${t('Turn')}</button>`}
      <button data-copy><ha-icon icon="mdi:content-copy"></ha-icon>${t('Duplicate')}</button><button class="del" data-delp><ha-icon icon="mdi:delete-outline"></ha-icon>${t('Delete')}</button>`;
    slot.appendChild(head);
    head.querySelector('[data-turn]')?.addEventListener('click', () => { turnPiece(f); this._emit(); this._render(); });
    head.querySelector('[data-copy]').addEventListener('click', () => { const c = clone(f); movePiece(c, this._grid * 2, this._grid * 2); r.furniture.push(c); this._fsel = r.furniture.length - 1; this._emit(); this._render(); });
    head.querySelector('[data-delp]').addEventListener('click', () => { r.furniture.splice(this._fsel, 1); this._fsel = null; this._emit(); this._render(); });
    slot.appendChild(this._form(schema, data, (v, typing) => {
      const ids = arr(v.entities).filter(Boolean);
      delete f.entity; delete f.entities;
      if (ids.length === 1) f.entity = ids[0]; else if (ids.length > 1) f.entities = ids;
      if (v.name) f.name = v.name; else delete f.name;
      if (ty === 'car') { const ps = String(v.parked_state ?? '').trim(); if (ps && ids.length) f.parked_state = ps; else delete f.parked_state; } // empty: on, home, parked… count as parked
      const kind0 = f.kind;
      for (const [k] of fields) { if (v[k] !== undefined && v[k] !== '' && v[k] !== null) f[k] = v[k]; else if (k === 'stems') delete f[k]; } // cleared: back to the default
      if (ty === 'plant' && (v.y === undefined || v.y === '' || v.y === null)) delete f.y; // cleared: back to sitting on the ground or a raised bed
      for (const k of ['plug', 'power']) if (fields.some(([n]) => n === k) && !v[k]) delete f[k]; // a cleared entity is gone
      const hx = rgb2hex(v.color); if (hx) f[ck] = hx;
      for (const [k, , d] of parts) { const c = rgb2hex(v['c_' + k]); if (c && (c !== d || typeof f[k] === 'string')) f[k] = c; } // the other parts' colours
      if (v.badge === false && (ids.length || ty === 'ac')) f.badge = false; else delete f.badge;
      const relink = (ids.length > 0) !== (ents.length > 0) || (ty === 'plant' && f.kind !== kind0); // a new kind of plant redraws the form (Stems for a palm)
      this._emit(typing);
      if (relink) this._render(); else { const svg = this.querySelector('.sh-plan'); if (svg) this._drawPlan(svg); this._colourCodes(slot, f, mainLabel); } // a picked colour shows its code
    }, { ...PIECE_LABELS, ...(GARDEN_LABELS[ty] || {}), parked_state: carState != null ? t('State that means parked (empty: on, home, parked…; the sensor reads “{0}” now)', carState) : 'State that means parked (empty: on, home, parked…)', entities: ty === 'car' ? 'Car sensor (shows the car while it is parked)' : ty === 'sprinkler' ? 'Valve or switch (sprays water while it is on)' : 'Linked entities (tap the piece in 3D to control them)', badge: 'Show a badge over it in 3D', ...(ty === 'nightstand' ? { facing: 'Drawers face', entities: 'Linked entities (a light makes its lamp glow)' } : {}), ...(ty === 'tv' ? { facing: 'Screen faces' } : {}), ...(ENT_LABEL[ty] ? { entities: ENT_LABEL[ty] } : {}), ...(ty === 'ac' ? { facing: 'Blows towards', style: 'Type', entities: 'Climate entity (empty: the room\'s own)' } : {}), ...(ty === 'charger' ? { entities: 'Linked entities (tap the phone in 3D to control them)' } : {}), ...(f.plug && !f.power ? { power: this._reg.powerOf(f.plug) ? t('Charger power sensor (empty: uses {0})', this._reg.name(this._reg.powerOf(f.plug))) : 'Charger power sensor (none found: the phone shows while the plug is on)' } : {}), color: mainLabel, ...Object.fromEntries(parts.map(([k, l]) => ['c_' + k, l])) }, true));
    this._colourCodes(slot, f, mainLabel);
  }
  // The piece's colours as hex codes: typed or pasted in, copied one by one, or all copied and pasted onto another piece
  // (the main colour onto its main colour, each part onto the part of the same name).
  _colourCodes(slot, f, mainLabel) {
    const ty = f.type, ck = COLOR_KEY[ty] || 'color', parts = PART_COLORS[ty] || [];
    const rows = [...(['path', 'stairs', 'vacuum'].includes(ty) ? [] : [['', ck, mainLabel, undefined]]), ...parts.map(([k, l, d]) => [k, k, l, d])];
    if (!rows.length) return;
    const cur = ([, key, , d]) => (typeof f[key] === 'string' && hex2rgb(f[key]) ? f[key].toLowerCase() : d || '');
    const clip = this._colClip;
    const box = document.createElement('div'); box.className = 'sh-cols';
    box.innerHTML = `<div class="sh-row"><b style="flex:1">${t('Colour codes')}</b>
      <button data-ccopy title="${t('Copy all of this piece\'s colours')}"><ha-icon icon="mdi:content-copy"></ha-icon>${t('Copy colours')}</button>
      <button data-cpaste ${clip ? '' : 'disabled'} title="${clip ? esc(t('Paste the copied colours ({0})', [clip.main, ...Object.values(clip.parts)].filter(Boolean).join(', '))) : t('Copy the colours of another piece first')}"><ha-icon icon="mdi:content-paste"></ha-icon>${t('Paste colours')}</button></div>
      ${rows.map((r, i) => { const v = cur(r); return `<label class="sh-col"><span class="sw" style="background:${v || 'transparent'}"></span><span class="nm">${esc(t(r[2]))}</span>
        <input data-ci="${i}" value="${esc(v)}" placeholder="${t('Default')}" spellcheck="false" autocomplete="off" maxlength="7"><button type="button" class="sh-x" data-cc="${i}" title="${t('Copy code')}" ${v ? '' : 'disabled'}><ha-icon icon="mdi:content-copy"></ha-icon></button></label>`; }).join('')}`;
    const old = slot.querySelector('.sh-cols'); if (old) old.replaceWith(box); else slot.appendChild(box);
    const put = text => { try { navigator.clipboard?.writeText(text)?.catch?.(() => {}); } catch (e) { /* no clipboard: the card's own copy still works */ } };
    box.querySelectorAll('[data-ci]').forEach(inp => {
      const r = rows[+inp.dataset.ci];
      const apply = () => {
        let v = inp.value.trim().replace(/^#?/, '#').toLowerCase();
        if (/^#[0-9a-f]{3}$/.test(v)) v = '#' + [...v.slice(1)].map(c => c + c).join('');
        if (inp.value.trim() === '') delete f[r[1]]; // back to the default colour
        else if (/^#[0-9a-f]{6}$/.test(v)) f[r[1]] = v;
        else { inp.value = cur(r); return; }
        this._emit(); this._render();
      };
      inp.addEventListener('change', apply);
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    });
    box.querySelectorAll('[data-cc]').forEach(b => b.addEventListener('click', e => {
      e.preventDefault(); const r = rows[+b.dataset.cc], v = cur(r); if (!v) return;
      put(v); this._colClip = { main: v, parts: {} }; this._render(); // one code: pasted as a main colour
    }));
    box.querySelector('[data-ccopy]').addEventListener('click', () => {
      const c = { main: undefined, parts: {} };
      for (const r of rows) { const v = cur(r); if (!v) continue; if (r[0]) c.parts[r[0]] = v; else c.main = v; }
      this._colClip = c; put([c.main, ...Object.values(c.parts)].filter(Boolean).join(' ')); this._render();
    });
    box.querySelector('[data-cpaste]').addEventListener('click', () => {
      const c = this._colClip; if (!c) return;
      for (const r of rows) {
        const v = r[0] ? c.parts[r[0]] : c.main;
        if (v) f[r[1]] = v;
      }
      this._emit(); this._render();
    });
  }

  /* ---------------- Doors & windows mode ---------------- */
  _mDoors(box) {
    const H = this._H, tools = [['door', 'Door', 'mdi:door-open'], ['window', 'Window', 'mdi:window-closed-variant'], ['opening', 'Open passage', 'mdi:arrow-expand-horizontal'], ['gate', 'Gate', 'mdi:gate'], ['garage', 'Garage door', 'mdi:garage'], ['badge', 'Lock badge', 'mdi:lock']];
    box.innerHTML = `<div class="sh-ed"><div class="sh-modes">${tools.map(([k, n, i]) => `<button data-tool="${k}" class="${this._dtool === k ? 'on' : ''}"><ha-icon icon="${i}"></ha-icon>${t(n)}</button>`).join('')}</div>
      ${Array.isArray(H.windows) ? `<div class="sh-row"><span class="sh-hint" style="flex:1">Automatic windows are off because you placed your own (${H.windows.length}).</span><button data-autowin>${t('Back to automatic windows')}</button></div>` : `<div class="sh-hint">${t('Windows are placed on long outer walls automatically. Add one to place them yourself.')}</div>`}
      <div class="sh-hint">${t('Rooms are closed by walls: add a door or an opening wherever you can walk between them. Drag a door, window, opening or badge to move it.')}</div>
      <div class="sh-ditem"></div></div>`;
    box.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => { this._dtool = b.dataset.tool; this._dsel = null; this._render(); }));
    box.querySelector('[data-autowin]')?.addEventListener('click', () => { delete H.windows; this._dsel = null; this._emit(); this._render(); });
    const it = this._dsel, slot = box.querySelector('.sh-ditem'); if (!it) return;
    const head = document.createElement('div'); head.className = 'sh-row';
    head.innerHTML = `<b style="flex:1">${t(it.k === 'door' && H.doors[it.i]?.gate ? 'Gate' : it.k === 'door' && H.doors[it.i]?.garage ? 'Garage door' : it.k === 'door' && H.doors[it.i]?.style === 'sliding' ? 'Sliding glass door' : it.k === 'door' && H.doors[it.i]?.style === 'glass' ? 'Glass door' : { door: 'Door', window: 'Window', opening: 'Open passage', badge: 'Lock badge' }[it.k])}</b><button class="del" data-deld><ha-icon icon="mdi:delete-outline"></ha-icon>${t('Delete')}</button>`;
    slot.appendChild(head);
    head.querySelector('[data-deld]').addEventListener('click', () => { this._delDoorItem(); this._emit(); this._render(); });
    if (it.k !== 'badge') slot.appendChild(this._widthRow(it));
    if (it.k === 'window') { // how low the glass starts (the 3D walls are cut away at the wall height)
      const w = H.windows[it.i], wh = Number(H.wall_height) || 1.35;
      const num = x => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null), mx = Math.round(wh * 100) / 100;
      slot.appendChild(this._form([{ name: 'sill', selector: { number: { min: 0, max: Math.round((wh - 0.15) * 100) / 100, step: 0.05, mode: 'slider', unit_of_measurement: 'm' } } },
        { name: 'top', selector: { number: { min: 0.3, max: mx, step: 0.05, mode: 'slider', unit_of_measurement: 'm' } } }],
        { sill: num(w[5]) ?? 0.75, top: num(w[6]) ?? mx }, v => {
          const s = Math.round(Number(v.sill) * 100) / 100, tp = Math.round(Number(v.top) * 100) / 100;
          const hasTop = Number.isFinite(tp) && tp < mx - 0.001, hasSill = Number.isFinite(s) && Math.abs(s - 0.75) >= 0.001;
          if (w.length < 5) w[4] = this._lvl; // the sill is the 6th item and the top the 7th: a level goes in first
          w[5] = hasSill ? s : hasTop ? 0.75 : undefined; w[6] = hasTop ? tp : undefined;
          while (w.length > 5 && w[w.length - 1] === undefined) w.length--;
          this._emit();
        }, { sill: 'Bottom of the glass, above the floor (0 = a floor-length window; usual 0.75 m)', top: 'Top of the glass, above the floor (at the wall height: up to the top, as usual)' }));
    }
    if (it.k === 'door') {
      const d = H.doors[it.i], gd = !d.gate && !!d.garage;
      slot.appendChild(this._form([
        { name: 'entity', selector: { entity: { domain: d.gate || gd ? ['binary_sensor', 'cover'] : 'binary_sensor' } } },
        ...(d.gate ? [{ name: 'height', selector: { number: { min: 0.5, max: 3, step: 0.05, mode: 'box', unit_of_measurement: 'm' } } }] : []),
        ...(d.gate || gd ? [] : [{ name: 'style', selector: sel([['', 'Door'], ['glass', 'Glass door'], ['sliding', 'Sliding glass door']].map(([v, n]) => [v, t(n)])) }]),
        ...(gd || d.style === 'sliding' ? [] : [{ name: 'side', selector: sel([['1', 'Swings one way'], ['-1', 'Swings the other way']].map(([v, n]) => [v, t(n)])) }]),
        { name: 'main', selector: { boolean: {} } },
      ], { entity: d.entity || '', side: String(d.side ?? 1), main: !!d.main, ...(d.gate || gd ? {} : { style: d.style || '' }), ...(d.gate ? { height: d.height ?? 1.25 } : {}) }, v => {
        if (!d.gate && !gd && v.style !== undefined) { const was = d.style || ''; if (v.style) d.style = v.style; else delete d.style; if (was !== (v.style || '')) { this._emit(); this._render(); return; } }
        if (v.entity) d.entity = v.entity; else delete d.entity;
        if (d.gate) { if (v.height != null && v.height !== '' && Number(v.height) !== 1.25) d.height = Number(v.height); else delete d.height; } if (v.side === '-1') d.side = -1; else delete d.side; if (v.main) d.main = true; else delete d.main;
        this._emit(); const svg = this.querySelector('.sh-plan'); if (svg) this._drawPlan(svg);
      }, gd ? { entity: 'Sensor or cover (optional: the garage door rolls up in 3D while it is open)', main: 'Main entrance' } : d.gate ? { entity: 'Sensor or cover (optional: the gate opens in 3D while it is open)', height: 'Gate height', main: 'Main entrance' } : { entity: 'Contact sensor (optional: the door opens in 3D while it is open)', style: 'Type', main: 'Main entrance' }));
    } else if (it.k === 'badge') {
      const b = H.lock_badges[it.i];
      slot.appendChild(this._form([{ name: 'lock', selector: { entity: { domain: 'lock' } } }, { name: 'name', selector: { text: {} } }, { name: 'label', selector: { boolean: {} } }],
        { lock: b.lock || b.entity || '', name: b.name || '', label: b.label !== false }, (v, typing) => {
          b.lock = v.lock || ''; delete b.entity;
          if (v.name) b.name = v.name; else delete b.name;
          if (v.label === false) b.label = false; else delete b.label;
          this._emit(typing);
        }, { lock: 'Lock', name: 'Name shown in 3D (empty: the lock’s name)', label: 'Show the name above the badge' }));
    }
  }
  // the width of a door, gate, window or open passage, typed in metres: a door / gate keeps its hinge (from) and moves
  // its other end; a window or passage keeps its middle
  _widthRow(it) {
    const H = this._H, key = { door: 'doors', window: 'windows', opening: 'openings' }[it.k], o = arr(H[key])[it.i];
    const seg = it.k === 'door' ? (o?.from && o?.to ? [...o.from, ...o.to] : null) : o;
    const row = document.createElement('div'); row.className = 'sh-ent';
    if (!seg) return row;
    const L = Math.hypot(seg[2] - seg[0], seg[3] - seg[1]);
    row.innerHTML = `<span class="nm">${t('Width (m)')}</span><input data-dw type="number" min="0.3" max="12" step="0.05" value="${r2(L)}">`;
    row.querySelector('[data-dw]').addEventListener('change', e => {
      const W = Number(e.target.value); if (!(W >= 0.3 && W <= 12) || !L) { e.target.value = r2(L); return; }
      const ux = (seg[2] - seg[0]) / L, uz = (seg[3] - seg[1]) / L;
      if (it.k === 'door') o.to = [r2(o.from[0] + ux * W), r2(o.from[1] + uz * W)];
      else { const mx = (seg[0] + seg[2]) / 2, mz = (seg[1] + seg[3]) / 2; o[0] = r2(mx - ux * W / 2); o[1] = r2(mz - uz * W / 2); o[2] = r2(mx + ux * W / 2); o[3] = r2(mz + uz * W / 2); }
      this._emit(); this._render();
    });
    return row;
  }
  _delDoorItem() {
    const H = this._H, it = this._dsel; if (!it) return;
    const key = { door: 'doors', window: 'windows', opening: 'openings', badge: 'lock_badges' }[it.k];
    if (Array.isArray(H[key])) H[key].splice(it.i, 1);
    if (key !== 'windows' && Array.isArray(H[key]) && !H[key].length) delete H[key];
    this._dsel = null;
  }

  /* ================================================================ */
  /* Panels step                                                       */
  /* ================================================================ */
  _rPanels(body) {
    const P = this._config.panels = this._config.panels || {};
    body.innerHTML = `<div class="sh-ed"><div class="sh-hint">${t('Each tab with the panels on it, in the order of the tab bar. A panel shows when Home Assistant has something for it (found by integration and device class). Switch off what you don’t want, or pick the entities yourself.')}</div><div class="sh-pl sh-ed"></div></div>`;
    const list = body.querySelector('.sh-pl');
    // the tabs in the tab bar's order (↑ / ↓ moves a tab: tab_order), each with its panels and its cards' order (card_order)
    const groups = this.solo ? {} : this._tabGroups(list);
    const put = (k, det) => (groups[PANEL_TAB[k]] || list).appendChild(det);
    const found = this._panelFound();
    const set = (k, v) => { if (v === undefined || (typeof v === 'object' && !Object.keys(v).length)) delete P[k]; else P[k] = v; if (!Object.keys(P).length) delete this._config.panels; this._emit(); };
    const schemas = {
      security: [{ name: 'alarm', selector: { entity: { domain: 'alarm_control_panel' } } }, { name: 'locks', selector: { entity: { domain: 'lock', multiple: true } } }, { name: 'entrances', selector: { entity: { domain: ['cover', 'switch', 'button', 'input_button', 'input_boolean', 'script'], multiple: true } } }, { name: 'doors', selector: { entity: { domain: 'binary_sensor', device_class: ['door', 'garage_door'], multiple: true } } }, { name: 'doors_view', selector: { select: { mode: 'dropdown', options: [['both', 'Timeline, Show details opens more'], ['timeline', 'Timeline only (last 24 h)'], ['list', 'List only (last opened)']].map(([value, label]) => ({ value, label: t(label) })) } } }, { name: 'doors_timeline', selector: { select: { mode: 'dropdown', options: [['fill', 'Fill each row'], ['aligned', 'Aligned, with hour labels']].map(([value, label]) => ({ value, label: t(label) })) } } },
        { name: 'doors_hours', selector: { select: { mode: 'dropdown', options: [6, 12, 18, 24].map(h => ({ value: String(h), label: t('Last {0} hours', h) })) } } }, { name: 'cameras', selector: { entity: { domain: 'camera', multiple: true } } }, { name: 'face', selector: { entity: { domain: ['sensor', 'input_text', 'text'] } } }],
      climate: [{ name: 'entities', selector: { entity: { domain: 'climate', multiple: true } } }],
      energy: [{ name: 'grid_power', selector: { entity: { domain: 'sensor', device_class: 'power' } } }, { name: 'solar_power', selector: { entity: { domain: 'sensor', device_class: 'power' } } }, { name: 'current', label: 'Current (shown next to Home)', selector: { entity: { domain: 'sensor', device_class: 'current' } } },
        { name: 'stored_sensor', selector: { entity: { domain: 'sensor' } } },
        { name: 'energy_dashboard_totals', selector: { boolean: {} } }, { name: 'month_sensor', selector: { entity: { domain: 'sensor' } } }, { name: 'year_sensor', selector: { entity: { domain: 'sensor' } } },
        { name: 'extra', selector: { entity: { domain: 'sensor', multiple: true } } }, { name: 'exclude', selector: { entity: { domain: 'sensor', multiple: true } } }],
      // the car: the model its picture is drawn as, a photo of your own, its device (everything else is found on it)
      car: [{ name: 'model', selector: { select: { mode: 'dropdown', options: [{ value: '', label: t('Automatic (from the car’s device)') }, ...CAR_MODELS.map(m => ({ value: m.key, label: m.brand ? m.name : t('Other: {0}', t(m.model)) }))] } } },
        { name: 'name', selector: { text: {} } }, { name: 'color', selector: { color_rgb: {} } },
        { name: 'device', selector: { device: {} } }, { name: 'image', selector: { text: {} } }, { name: 'cabin_image', selector: { text: {} } },
        { type: 'grid', name: '', schema: [{ name: 'drive', selector: sel([['', t('Automatic (from your country)')], ['left', t('Left-hand drive')], ['right', t('Right-hand drive')]]) },
          { name: 'capacity', selector: { number: { min: 10, max: 250, step: 0.1, unit_of_measurement: 'kWh', mode: 'box' } } }] },
        { name: 'charging', selector: { entity: { domain: ['binary_sensor', 'switch', 'input_boolean', 'sensor'] } } }, { name: 'power', selector: { entity: { domain: 'sensor', device_class: 'power' } } },
        { name: 'battery', selector: { entity: { domain: 'sensor' } } }, { name: 'range', selector: { entity: { domain: 'sensor' } } },
        { name: 'status', selector: { entity: { domain: ['sensor', 'device_tracker', 'binary_sensor', 'select'] } } }, { name: 'time', selector: { entity: { domain: 'sensor' } } },
        { type: 'grid', name: '', schema: [['charge_switch', ['switch', 'input_boolean']], ['charge_start', ['button', 'script']], ['charge_stop', ['button', 'script']],
          ['charge_limit', ['number', 'input_number', 'sensor']], ['charge_current', ['number', 'input_number']]].map(([name, domain]) => ({ name, selector: { entity: { domain } } })) },
        { type: 'grid', name: '', schema: [['fuel', 'sensor'], ['fuel_range', 'sensor'], ['battery_12v', ['sensor', 'binary_sensor']], ['service', ['sensor', 'binary_sensor']],
          ['software', 'update']].map(([name, domain]) => ({ name, selector: { entity: { domain } } })) },
        { type: 'grid', name: '', schema: [{ name: 'energy_per_charge', selector: { entity: { domain: 'sensor' } } }, { name: 'cost_per_charge', selector: { entity: { domain: 'sensor' } } },
          { name: 'energy_month', selector: { entity: { domain: 'sensor' } } }, { name: 'cost_month', selector: { entity: { domain: 'sensor' } } },
          { name: 'energy_year', selector: { entity: { domain: 'sensor' } } }, { name: 'cost_year', selector: { entity: { domain: 'sensor' } } }] },
        { type: 'grid', name: '', schema: [['lock', 'lock'], ['location', 'device_tracker'], ['odometer', 'sensor'], ['inside_temp', 'sensor'], ['outside_temp', 'sensor'], ['pm25', 'sensor'],
          ['power_state', ['binary_sensor', 'sensor']], ['sentry', ['switch', 'input_boolean']], ['sunroof', ['cover', 'binary_sensor', 'sensor']], ['windows', ['cover', 'button', 'switch']],
          ['boot', ['cover', 'button', 'switch', 'lock', 'binary_sensor']], ['frunk', ['cover', 'button', 'switch', 'binary_sensor']], ['charge_port', ['cover', 'switch', 'button', 'binary_sensor', 'lock']],
          ['plugged', ['binary_sensor', 'sensor']], ['flash', ['button', 'script']], ['horn', ['button', 'script']]].map(([name, domain]) => ({ name, selector: { entity: { domain } } })) },
        { name: 'doors', selector: { entity: { domain: 'binary_sensor', multiple: true } } },
        { type: 'grid', name: '', schema: ['tire_fl', 'tire_fr', 'tire_rl', 'tire_rr'].map(name => ({ name, selector: { entity: { domain: 'sensor' } } })) },
        { type: 'grid', name: '', schema: [['climate', 'climate'], ['ac', ['switch', 'input_boolean', 'button']], ...['fresh_air', 'steering_heat', 'battery_heat', 'defrost', 'defrost_rear'].map(n => [n, ['switch', 'select', 'number', 'button', 'input_boolean']]),
          ...['seat_heat_driver', 'seat_vent_driver', 'seat_heat_passenger', 'seat_vent_passenger', 'seat_heat_rear_left', 'seat_heat_rear_center', 'seat_heat_rear_right'].map(n => [n, ['select', 'number', 'switch', 'input_select']])]
          .map(([name, domain]) => ({ name, selector: { entity: { domain } } })) }],
      music: [{ name: 'players', selector: { entity: { domain: 'media_player', multiple: true } } }],
      water: [{ name: 'tank', selector: { entity: { domain: 'sensor' } } }, { name: 'trend_hours', selector: { select: { mode: 'dropdown', options: [2, 6, 12, 24].map(h => ({ value: String(h), label: t('Last {0} hours', h) })) } } }, { name: 'quality', selector: { entity: { domain: 'sensor' } } }, { name: 'temperature', selector: { entity: { domain: 'sensor' } } },
        { name: 'pumps', selector: { entity: { domain: ['switch', 'input_boolean'], multiple: true } } }, { name: 'entities', selector: { entity: { multiple: true } } }],
      irrigation: [{ name: 'zones', selector: { entity: { domain: ['valve', 'switch', 'input_boolean'], multiple: true } } }, { name: 'interval', selector: { entity: { domain: ['select', 'input_select'] } } }, { name: 'weekday', selector: { entity: { domain: ['select', 'input_select'] } } }, { name: 'tomorrow', selector: { entity: { domain: ['input_boolean', 'switch'] } } }, { name: 'next', selector: { entity: {} } }, { name: 'notification', selector: { entity: {} } }, { name: 'time', selector: { entity: {} } }],
      media: [{ name: 'player', selector: { entity: { domain: 'media_player' } } }, { name: 'speakers', selector: { entity: { domain: 'media_player', multiple: true } } },
        // screen-time limits: watched today and the daily limit as H:MM:SS, the limit picker, Block / Force Unblock
        { name: 'watch_timer', selector: { entity: { domain: ['sensor', 'input_text', 'input_datetime'] } } }, { name: 'watch_limit', selector: { entity: { domain: ['sensor', 'input_text', 'input_datetime'] } } },
        { name: 'limit_select', selector: { entity: { domain: ['select', 'input_select'] } } },
        { name: 'block_switch', selector: { entity: { domain: ['switch', 'input_boolean'] } } }, { name: 'unblock_switch', selector: { entity: { domain: ['switch', 'input_boolean'] } } }],
      tv_light: [{ name: 'light', selector: { entity: { domain: 'light' } } }, { name: 'selects', selector: { entity: { domain: ['select', 'input_select'], multiple: true } } }],
      media_server: [{ name: 'jellyfin_tv' }], // its own form below
      // Home Lab: each sensor is found from the Proxmox node's name when left empty; the servers (containers / VMs) list
      // gets its options below
      homelab: [...[['cpu'], ['memory'], ['disk'], ['swap'], ['temperature', 'temperature'], ['containers'], ['vms'], ['updates']]
        .map(([name, dc]) => ({ name, selector: { entity: { domain: 'sensor', ...(dc ? { device_class: dc } : {}) } } })),
        { name: 'node', selector: { select: { mode: 'dropdown', options: [] } } }, { name: 'auto_guests', selector: { boolean: {} } }, { name: 'pinned', selector: { select: { multiple: true, mode: 'list', options: [] } } }],
      people: [{ name: 'persons', selector: { entity: { domain: 'person', multiple: true } } }],
      devices: [{ name: 'entities', selector: { entity: { domain: 'sensor', device_class: 'battery', multiple: true } } }],
      // Calendar & To-do: what the tab holds, the calendars and to-do lists, the view it opens on, what lights the header
      // badge, how far ahead the badge and the Next up tile look (the fields of what the tab does not hold are left out below)
      calendar: [{ name: 'mode', selector: sel([['both', 'Calendars and to-do lists'], ['calendar', 'Calendars only'], ['todo', 'To-do lists only']]) },
        { name: 'entities', selector: { entity: { domain: 'calendar', multiple: true } } },
        { name: 'todo', selector: { entity: { domain: 'todo', multiple: true } } },
        { name: 'view', selector: sel([['month', 'Month'], ['week', 'Week'], ['day', 'Day']]) },
        { name: 'badge', selector: sel([['tomorrow', 'Tomorrow’s events (e.g. put the bin out the evening before)'], ['today', 'Today’s events'], ['both', 'Today’s and tomorrow’s events'], ['off', 'Never']]) },
        { name: 'days', selector: { number: { min: 1, max: 31, step: 1, mode: 'box' } } },
        { name: 'home', selector: { boolean: {} } }],
      modes: [{ name: 'modes', selector: { entity: { domain: ['input_boolean', 'switch', 'scene', 'script', 'automation', 'input_button', 'button', 'light', 'fan'], multiple: true } } }],
      // Zigbee: which integration (found on its own), the views on the System tab and the Needs Attention sections
      zigbee: [{ name: 'source', selector: sel([['', 'Found on its own'], ['z2m', 'Zigbee2MQTT'], ['zha', 'ZHA']]) }, { name: 'base_topic', selector: { text: {} } },
        { name: 'views', selector: { select: { multiple: true, mode: 'list', options: [['summary', 'Summary'], ['list', 'Device list'], ['map', 'Network map']].map(([value, label]) => ({ value, label })) } } },
        { name: 'alerts', selector: { select: { multiple: true, mode: 'list', options: [['offline', 'Zigbee offline'], ['weak', 'Weak Zigbee signal']].map(([value, label]) => ({ value, label })) } } },
        { name: 'lqi_min', selector: { number: { min: 10, max: 200, step: 5, mode: 'slider' } } }, { name: 'auto_scan', selector: { boolean: {} } }],
      // Online / offline timeline: which devices (empty: the ones Needs Attention watches), how far back, the layout, short drops
      timeline: [{ name: 'hours', selector: sel([['6', '6 hours'], ['12', '12 hours'], ['24', '24 hours'], ['48', '2 days'], ['72', '3 days'], ['168', '7 days']]) },
        { name: 'layout', selector: sel([['split', 'Two sides: offline left, online right'], ['auto', 'Two sides; one column on phones'], ['list', 'One column']]) },
        { name: 'show', selector: sel([['both', 'Offline and back online'], ['offline', 'Offline only'], ['online', 'Back online only']]) },
        { name: 'min_offline', selector: { number: { min: 0, max: 600, step: 10, unit_of_measurement: 's', mode: 'slider' } } },
        { name: 'max_events', selector: { number: { min: 5, max: 200, step: 5, mode: 'box' } } },
        { name: 'fold_events', selector: { number: { min: 0, max: 200, step: 1, mode: 'box' } } },
        { name: 'integrations', selector: { select: { multiple: true, mode: 'dropdown', custom_value: true, options: [] } } }, { name: 'integrations_only', selector: { boolean: {} } },
        { name: 'zigbee', selector: { boolean: {} } }, { name: 'tunnels', selector: { boolean: {} } }, { name: 'device_pulse', selector: { boolean: {} } },
        { name: 'ignore_windows', selector: { text: {} } },
        { name: 'ranking', selector: sel([['collapsed', 'Under the timeline, folded (the top few, tap for all)'], ['below', 'Under the timeline, in full'], ['above', 'Above the timeline, folded'], ['tabs', 'Its own tab: Timeline | Ranking'], ['only', 'Ranking only (no timeline)'], ['off', 'Off']]) },
        { name: 'ranking_sort', selector: sel([['drops', 'Most drops first'], ['downtime', 'Longest time offline first']]) },
        { name: 'ranking_rows', selector: { number: { min: 0, max: 200, step: 1, mode: 'box' } } },
        { name: 'devices', selector: { device: { multiple: true } } }, { name: 'exclude_devices', selector: { device: { multiple: true } } }],
      attention: [{ name: 'exclude_devices', selector: { device: { multiple: true } } }, { name: 'exclude_entities', selector: { entity: { multiple: true } } },
        { name: 'battery_exclude_devices', selector: { device: { multiple: true } } }, { name: 'battery_exclude', selector: { entity: { domain: 'sensor', device_class: 'battery', multiple: true } } },
        { name: 'unavailable_domains', selector: { select: { multiple: true, mode: 'list', options: UNAVAIL_DOMAINS.map(d => ({ value: d, label: d })) } } },
        { name: 'unavailable_integrations', selector: { select: { multiple: true, mode: 'dropdown', custom_value: true, options: [] } } },
        { name: 'battery_threshold', selector: { number: { min: 1, max: 50, unit_of_measurement: '%', mode: 'slider' } } }, { name: 'wifi_threshold', selector: { number: { min: -95, max: -50, unit_of_measurement: 'dBm', mode: 'slider' } } }, { name: 'tunnels', selector: { boolean: {} } }],
    };
    for (const [k, n, d] of PANELS) {
      const det = document.createElement('details'); det.className = 'sh-panel';
      const opened = (this._panOpen ||= new Set()); det.open = opened.has(k); // stays open when a change redraws the editor
      det.addEventListener('toggle', () => { if (det.open) opened.add(k); else opened.delete(k); });
      const on = P[k] !== false;
      // what was found for it: Found / Nothing found / Automatic (nothing to find: it watches the whole house), or Off
      const f = found[k], badge = !on ? ['off', 'Off'] : f === 'auto' ? ['auto', 'Automatic'] : f ? ['ok', 'Found'] : ['no', 'Nothing found'];
      det.innerHTML = `<summary><span><b>${t(n)}</b><br><small>${t(d)}</small></span><em class="sh-badge ${badge[0]}">${t(badge[1])}</em></summary>`;
      const sw = document.createElement('ha-switch'); sw.checked = on;
      sw.addEventListener('click', e => e.stopPropagation());
      sw.addEventListener('change', () => { set(k, sw.checked ? undefined : false); this._render(); });
      det.querySelector('summary').appendChild(sw);
      if (on && schemas[k].length) {
        const cur = typeof P[k] === 'object' && P[k] ? P[k] : {};
        // the form shows plain IDs: pumps written as {entity, power, timer} and devices excluded by name are kept as they are
        const data = { ...cur };
        if (k === 'water' && cur.pumps) data.pumps = arr(cur.pumps).map(entityId).filter(Boolean);
        if (k === 'water' && cur.entities) data.entities = arr(cur.entities).map(entityId).filter(Boolean);
        if (k === 'security' && cur.entrances) data.entrances = arr(cur.entrances).map(entityId).filter(Boolean);
        if (k === 'security' && cur.locks) data.locks = arr(cur.locks).map(entityId).filter(Boolean);
        if (k === 'energy' && cur.extra) data.extra = arr(cur.extra).map(entityId).filter(Boolean);
        if (k === 'tv_light' && cur.selects) data.selects = arr(cur.selects).map(entityId).filter(Boolean);
        if (k === 'devices') data.entities = arr(cur.entities).map(d => (typeof d === 'string' ? d : d?.battery)).filter(Boolean);
        if (k === 'calendar') { delete data.show; Object.assign(data, { mode: ['calendar', 'todo'].includes(cur.mode) ? cur.mode : 'both', entities: arr(cur.entities).map(entityId).filter(Boolean), todo: arr(cur.todo).map(entityId).filter(Boolean), view: ['week', 'day'].includes(cur.view) ? cur.view : 'month', badge: ['tomorrow', 'today', 'off'].includes(cur.badge) ? cur.badge : 'both', days: cur.days ?? 7, home: cur.home !== false }); } // shown with their defaults
        this._integrations(det, k, cur, set);
        if (k === 'people') { this._mPeople(det); put(k, det); continue; }
        // Energy: Month / Year from Home Assistant's Energy data (on by default) hide the Month / Year sensor fields
        const enStats = k === 'energy' && cur.energy_dashboard_totals !== false;
        if (k === 'energy') { data.energy_dashboard_totals = enStats; }
        // Home Lab: every container / VM listed automatically (on by default); off: only the ones picked under Servers
        const hlAuto = k === 'homelab' && cur.auto_guests !== false;
        if (k === 'homelab') {
          data.auto_guests = hlAuto; data.pinned = arr(cur.pinned).map(g => (typeof g === 'string' ? g : g?.key)).filter(Boolean);
        }
        if (k === 'modes') { // modes live in the card's own `modes` list (not under panels): a name or icon given in YAML stays
          det.appendChild(this._form(schemas.modes, { modes: arr(this._config.modes).map(entityId).filter(Boolean) }, v => {
            const old = arr(this._config.modes), val = arr(v.modes).map(id => old.find(o => typeof o === 'object' && entityId(o) === id) || id);
            if (val.length) this._config.modes = val; else delete this._config.modes; this._emit();
          }, { modes: 'Mode buttons (switches, helpers, scenes, scripts)' }));
          if (!arr(this._config.modes).length) { // a head start: the on / off helpers the home already has
            const sugg = Object.keys(this._hass.states).filter(x => x.startsWith('input_boolean.')).slice(0, 6);
            if (sugg.length) { const b = document.createElement('div'); b.className = 'sh-hint'; b.innerHTML = `${t('Suggested')}: ${sugg.map(x => `<button class="sh-chip" data-msg="${esc(x)}">${esc(this._reg.name(x))}</button>`).join(' ')}`; b.querySelectorAll('[data-msg]').forEach(c => c.addEventListener('click', () => { this._config.modes = [...arr(this._config.modes), c.dataset.msg]; this._emit(); this._render(); })); det.appendChild(b); }
          }
          put(k, det); continue;
        }
        if (k === 'media_server') { // the TV that Jellyfin plays on: found by name (its entity id changes with each app session)
          const tv = typeof cur.jellyfin_tv === 'object' && cur.jellyfin_tv ? cur.jellyfin_tv : {};
          // Jellyfin (the official integration) or Jellyfin + JellyHA (playing on the TV through the official integration,
          // the rest of the card from JellyHA); not set: the official one when installed, else Jellyfin + JellyHA
          const hasP = p => Object.keys(this._hass.states).some(x => this._reg.platform(x) === p);
          const integ = ['hybrid', 'jellyha'].includes(cur.integration) ? 'hybrid' : cur.integration === 'jellyfin' ? 'jellyfin'
            : hasP('jellyfin') || !hasP('jellyha') ? 'jellyfin' : 'hybrid';
          det.appendChild(this._form([{ name: 'integration', selector: sel([['jellyfin', 'Jellyfin'], ['hybrid', 'Jellyfin + JellyHA']].map(([v, n]) => [v, t(n)])) }],
            { integration: integ }, v => {
              const ms = { ...cur }; if (['jellyfin', 'hybrid'].includes(v.integration)) ms.integration = v.integration; else delete ms.integration;
              set(k, Object.keys(ms).length ? ms : undefined); this._render();
            }, { integration: 'Jellyfin integration (Jellyfin + JellyHA: playing on the TV through Jellyfin, the rest from JellyHA)' }));
          // the "N clients" count next to Now Watching; empty: Jellyfin's active clients, or JellyHA's active sessions
          det.appendChild(this._form([{ name: 'clients_sensor', selector: { entity: { domain: 'sensor' } } }], { clients_sensor: cur.clients_sensor || '' }, v => {
            const ms = { ...cur }; if (v.clients_sensor) ms.clients_sensor = v.clients_sensor; else delete ms.clients_sensor;
            set(k, Object.keys(ms).length ? ms : undefined);
          }, { clients_sensor: integ === 'hybrid' ? 'Clients count (empty: JellyHA’s active sessions)' : 'Clients count (empty: Jellyfin’s active clients)' }));
          // the Shows / Movies numbers on the Library tiles: everything in Sonarr / Radarr (unreleased ones too), only what the
          // media server has, or both; named after what this home has (Jellyfin, JellyHA, Plex; else Radarr's downloads)
          const arrs = ['sonarr', 'radarr'].filter(p => cur[p] !== false && hasP(p)).map(p => ({ sonarr: 'Sonarr', radarr: 'Radarr' })[p]);
          const jf0 = cur.jellyfin !== false && (hasP('jellyfin') || hasP('jellyha')), px0 = cur.plex !== false && hasP('plex');
          if (arrs.length && (jf0 || px0 || arrs.includes('Radarr'))) {
            const jf = cur.jellyfin !== false && (hasP('jellyfin') || hasP('jellyha')), px = cur.plex !== false && hasP('plex');
            const srv = jf ? (integ === 'hybrid' ? 'JellyHA' : 'Jellyfin') : px ? 'Plex' : null, arr2 = arrs.join(' / ');
            const opts = srv
              ? [['total', t('All in {0}, unreleased included', arr2)], ['library', t('Only what is in {0}', srv)], ['both', t('In {0} / all in {1}', srv, arr2)]]
              : [['total', t('All in {0}, unreleased included', arr2)], ['library', t('Only downloaded movies')], ['both', t('Downloaded / all movies')]];
            det.appendChild(this._form([{ name: 'library_count', selector: sel(opts) }], { library_count: ['library', 'both'].includes(cur.library_count) ? cur.library_count : 'total' }, v => {
              const ms = { ...cur }; if (['library', 'both'].includes(v.library_count)) ms.library_count = v.library_count; else delete ms.library_count;
              set(k, Object.keys(ms).length ? ms : undefined);
            }, { library_count: 'Shows and Movies count' }));
          }
          // the TV's Jellyfin app: always an official Jellyfin player (playing goes through the official integration)
          const players = Object.keys(this._hass.states).filter(x => x.startsWith('media_player.') && this._reg.platform(x) === 'jellyfin');
          const pick = players.find(x => tv.session && new RegExp(tv.session.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(this._reg.name(x)));
          det.appendChild(this._form([
            { name: 'tv_player', selector: { entity: { domain: 'media_player', integration: 'jellyfin' } } }, { name: 'tv_name', selector: { text: {} } },
            { name: 'app_player', selector: { entity: { domain: 'media_player' } } }, { name: 'quick_connect', selector: { boolean: {} } },
          ], { tv_player: pick || '', tv_name: tv.name || '', app_player: tv.app_player || '', quick_connect: !!tv.quick_connect }, (v, typing) => {
            const o = { ...tv }; delete o.session; delete o.name; delete o.app_player; delete o.quick_connect; delete o.on_tap; if (v.quick_connect) o.quick_connect = true;
            // the player's name without the session number HA adds ("Living Room TV 3" → "Living Room TV")
            if (v.tv_player) o.session = this._reg.name(v.tv_player).replace(/\s*\d+$/, '').trim() || this._reg.name(v.tv_player);
            if (v.tv_name) o.name = v.tv_name; if (v.app_player) o.app_player = v.app_player;
            const ms = { ...cur }; if (Object.keys(o).length) ms.jellyfin_tv = o; else delete ms.jellyfin_tv;
            set(k, Object.keys(ms).length ? ms : undefined);
          }, { tv_player: 'Jellyfin app on the TV (optional: only needed when several TVs run Jellyfin)', tv_name: 'Name of the TV (shown as “play on …”)', app_player: 'TV to open Jellyfin on (optional: found by itself from the TVs that list Jellyfin as a source)', quick_connect: 'The TV signs in to Jellyfin with Quick Connect (ask me to sign in before playing)' }));
          put(k, det); continue;
        }
        if (k === 'irrigation' && (cur.zones || cur.valves)) { data.zones = arr(cur.zones ?? cur.valves).map(entityId).filter(Boolean); delete data.valves; }
        if (k === 'car' && cur.color) data.color = hex2rgb(cur.color);
        let schema = enStats ? schemas[k].filter(f => !['month_sensor', 'year_sensor'].includes(f.name)) : schemas[k];
        if (k === 'calendar') { const m = data.mode; schema = schema.filter(f => !(m === 'todo' && ['entities', 'view', 'badge', 'days'].includes(f.name)) && !(m === 'calendar' && f.name === 'todo')); } // only what the tab holds
        if (k === 'security' && cur.doors_view === 'list') schema = schema.filter(f => !['doors_timeline', 'doors_hours'].includes(f.name)); // the bars' layout and span are for the timeline
        if (k === 'security') data.doors_hours = String(cur.doors_hours || 24); // shown as the default (24 h) when not set
        if (k === 'water') data.trend_hours = String(cur.trend_hours || 6); // shown as the default (6 h) when not set
        if (k === 'attention') { // shown as the default list when none are picked; the integrations to pick from: the ones Home Assistant has
          data.unavailable_domains = arr(cur.unavailable_domains ?? UNAVAIL_DEFAULT);
          const plats = [...new Set(Object.values(this._hass.entities || {}).map(e => e.platform).filter(Boolean))].sort();
          const opts = [...new Set([...plats, ...arr(cur.unavailable_integrations)])].map(v => ({ value: v, label: v }));
          schema = schema.map(f => (f.name === 'unavailable_integrations' ? { ...f, selector: { select: { ...f.selector.select, options: opts } } } : f));
        }
        if (k === 'timeline') { // shown with their defaults; the ranking's order and rows only while it shows (rows: only when folded)
          Object.assign(data, { hours: String(cur.hours || 24), layout: cur.layout || 'split', show: cur.show || 'both', min_offline: cur.min_offline ?? 30, max_events: cur.max_events ?? 40, fold_events: cur.fold_events ?? 0,
            zigbee: cur.zigbee !== false, tunnels: cur.tunnels !== false, device_pulse: cur.device_pulse !== false, ignore_windows: Array.isArray(cur.ignore_windows) ? cur.ignore_windows.join(', ') : cur.ignore_windows || '',
            ranking: cur.ranking || 'collapsed', ranking_sort: cur.ranking_sort || 'drops', ranking_rows: cur.ranking_rows ?? (['collapsed', 'above'].includes(cur.ranking || 'collapsed') ? 3 : 0) });
          // the integrations to pick from: the ones Home Assistant has (with a count of their devices); "only these" once one is picked
          const devs = {}; for (const e of Object.values(this._hass.entities || {})) if (e.platform && e.device_id) (devs[e.platform] ||= new Set()).add(e.device_id);
          const plats = [...new Set([...Object.values(this._hass.entities || {}).map(e => e.platform).filter(Boolean), ...arr(cur.integrations)])].sort();
          const opts = plats.map(v => ({ value: v, label: devs[v]?.size ? `${v} (${devs[v].size})` : v }));
          data.integrations = arr(cur.integrations); data.integrations_only = cur.integrations_only === true;
          schema = schema.map(f => (f.name === 'integrations' ? { ...f, selector: { select: { ...f.selector.select, options: opts } } } : f)).filter(f => f.name !== 'integrations_only' || data.integrations.length);
          const rk = data.ranking;
          schema = schema.filter(f => !(['ranking_sort', 'ranking_rows'].includes(f.name) && rk === 'off')
            && !(['layout', 'show', 'max_events', 'fold_events'].includes(f.name) && rk === 'only')); // ranking only: no timeline to lay out
          // Device Pulse: asked only when it is installed (or was switched off)
          if (!Object.values(this._hass.entities || {}).some(e => e.platform === 'device_pulse') && cur.device_pulse !== false) schema = schema.filter(f => f.name !== 'device_pulse');
        }
        if (k === 'zigbee') { // shown with their defaults when not set; the base topic is only asked for Zigbee2MQTT
          Object.assign(data, { source: cur.source || '', views: arr(cur.views ?? ZB_VIEWS), alerts: arr(cur.alerts ?? ZB_ALERTS), lqi_min: cur.lqi_min ?? ZB_LQI_MIN, auto_scan: cur.auto_scan !== false, base_topic: cur.base_topic || 'zigbee2mqtt' });
          if (cur.source === 'zha') { schema = schema.filter(f => f.name !== 'base_topic'); delete data.base_topic; }
        }
        if (k === 'homelab') { // which Proxmox node shows first: only asked with several nodes
          const nodes = [...new Set(Object.keys(this._hass.states).map(id => id.match(/^sensor\.node_(.+)_cpu_used$/)?.[1]).filter(Boolean))];
          if (nodes.length > 1) { schema = schema.map(f => (f.name === 'node' ? { ...f, selector: sel([['', 'The first one'], ...[...new Set([...nodes, ...(cur.node ? [cur.node] : [])])].map(n => [n, n])]) } : f)); data.node = cur.node || ''; }
          else { schema = schema.filter(f => f.name !== 'node'); delete data.node; } // one node: nothing to pick (a node set in YAML stays)
        }
        if (k === 'homelab') { // the Proxmox guests Home Assistant has (sensor / binary_sensor <lxc|qemu>_…_status), by name
          const keys = [...new Set(Object.keys(this._hass.states).map(id => id.match(/^(?:binary_)?sensor\.((?:lxc|qemu)_.+)_status$/)?.[1]).filter(Boolean))];
          const nm = g => (this._reg.name(`sensor.${g}_status`) || this._reg.name(`binary_sensor.${g}_status`) || g).replace(/\s*status$/i, '');
          const options = [...new Set([...keys, ...data.pinned])].map(g => ({ value: g, label: nm(g) })).sort((a, b) => a.label.localeCompare(b.label));
          schema = schema.map(f => (f.name === 'pinned' ? { ...f, selector: { select: { multiple: true, mode: 'list', options } } } : f));
        }
        const onForm = v => {
          const next = { ...(typeof P[k] === 'object' && P[k] ? P[k] : {}) };
          for (const [kk, vv] of Object.entries(v)) {
            let val = vv;
            if (k === 'homelab' && kk === 'auto_guests') { // on is the default: stored only when off; the Servers label changes with it
              const was = next[kk] !== false; if (vv === false) next[kk] = false; else delete next[kk];
              if (was !== (vv !== false)) { set(k, next); this._render(); return; }
              continue;
            }
            if (k === 'homelab' && kk === 'pinned') // a guest written with its own name / icon keeps them
              val = (Array.isArray(vv) ? vv : String(vv || '').split(',').map(x => x.trim()).filter(Boolean)).map(g => arr(next.pinned).find(o => typeof o === 'object' && o?.key === g) || g);
            if (k === 'security' && kk === 'doors_view' && (vv === 'list') !== (next.doors_view === 'list')) { // the Timeline bars field comes and goes with it
              if (vv) next[kk] = vv; else delete next[kk]; set(k, next); this._render(); return;
            }
            if (k === 'energy' && kk === 'energy_dashboard_totals') { // on is the default: stored only when off; the form changes with it
              const was = next[kk] !== false; if (vv === false) next[kk] = false; else delete next[kk];
              if (was !== (vv !== false)) { set(k, next); this._render(); return; }
              continue;
            }
            if (k === 'water' && (kk === 'pumps' || kk === 'entities')) val = arr(vv).map(id => arr(next[kk]).find(o => typeof o === 'object' && entityId(o) === id) || id);
            if (k === 'devices' && kk === 'entities') val = arr(vv).map(id => arr(next.entities).find(o => typeof o === 'object' && o.battery === id) || id); // a device's name / icon stay
            if (k === 'calendar') { // a calendar's / list's own name / colour / icon stay; the defaults are not stored (both, month, today and tomorrow, 7 days)
              if (kk === 'mode' && (vv || 'both') !== (next.mode || 'both')) { if (['calendar', 'todo'].includes(vv)) next.mode = vv; else delete next.mode; delete next.show; set(k, next); this._render(); return; } // its fields come and go
              if (kk === 'mode') { delete next.show; continue; }
              if (kk === 'entities' || kk === 'todo') { // a list picked or removed: its row of options below comes or goes
                val = arr(vv).map(id => arr(next[kk]).find(o => typeof o === 'object' && entityId(o) === id) || id);
                if (arr(next[kk]).map(entityId).join() !== val.map(entityId).join()) { if (val.length) next[kk] = val; else delete next[kk]; set(k, next); this._render(); return; }
              }
              if (kk === 'view') val = ['week', 'day'].includes(vv) ? vv : null;
              if (kk === 'badge') val = ['tomorrow', 'today', 'off'].includes(vv) ? vv : null;
              if (kk === 'days') { const n = Math.round(Number(vv)); val = vv === '' || vv == null || !isFinite(n) || n === 7 ? null : Math.min(31, Math.max(1, n)); }
              if (kk === 'home') { if (vv === false) next.home = false; else delete next.home; continue; } // on by default: stored only when off
            }
            if (k === 'tv_light' && kk === 'selects') val = arr(vv).map(id => arr(next.selects).find(o => typeof o === 'object' && entityId(o) === id) || id); // a selector's name / icon stay
            if (k === 'security' && kk === 'locks') val = arr(vv).map(id => arr(next.locks).find(o => typeof o === 'object' && entityId(o) === id) || id); // a lock's name, kind and icon stay
            if (k === 'energy' && kk === 'extra') val = arr(vv).map(id => arr(next.extra).find(o => typeof o === 'object' && entityId(o) === id) || id); // a row's name and icon stay
            if (k === 'security' && kk === 'entrances') val = arr(vv).map(id => arr(next.entrances).find(o => typeof o === 'object' && entityId(o) === id) || id); // a gate's sensor and name stay
            if (k === 'irrigation' && kk === 'zones') { val = arr(vv).map(id => arr(next.zones ?? next.valves).find(o => typeof o === 'object' && entityId(o) === id) || id); delete next.valves; } // a zone's name and duration are kept
            if (k === 'car' && kk === 'color') val = rgb2hex(vv);
            if (k === 'water' && kk === 'trend_hours') { const h = Number(vv); val = [2, 12, 24].includes(h) ? h : null; } // 6 h is the default: not stored
            if (k === 'security' && kk === 'doors_hours') { const h = Number(vv); val = [6, 12, 18].includes(h) ? h : null; } // 24 h is the default: not stored
            if (k === 'zigbee') { // the defaults are not stored: every view, both alert kinds, LQI 60, topic zigbee2mqtt
              if (kk === 'source' && (vv || '') !== (next.source || '')) { if (vv) next.source = vv; else delete next.source; set(k, next); this._render(); return; } // the base topic field comes and goes
              if (kk === 'views' || kk === 'alerts') {
                const all = kk === 'views' ? ZB_VIEWS : ZB_ALERTS, v2 = (Array.isArray(vv) ? vv : String(vv || '').split(',').map(x => x.trim())).filter(x => all.includes(x));
                if ([...v2].sort().join() === [...all].sort().join()) delete next[kk]; else next[kk] = v2; // none picked: [] (nothing shown)
                continue;
              }
              if (kk === 'lqi_min') { const n = Number(vv); if (!isFinite(n) || n === ZB_LQI_MIN || vv === '' || vv == null) delete next[kk]; else next[kk] = n; continue; }
              if (kk === 'auto_scan') { if (vv === false) next[kk] = false; else delete next[kk]; continue; } // on by default: stored only when off
              if (kk === 'base_topic') { const b = String(vv || '').trim().replace(/^\/+|\/+$/g, ''); if (!b || b === 'zigbee2mqtt') delete next[kk]; else next[kk] = b; continue; }
            }
            if (k === 'timeline') { // the defaults are not stored: 24 h, two sides, both kinds, 30 s, 40 events
              const D = { hours: 24, layout: 'split', show: 'both', min_offline: 30, max_events: 40, fold_events: 0, ranking: 'collapsed', ranking_sort: 'drops' };
              if (kk === 'ranking_rows') { // its default follows the ranking: 3 when folded (under / above the timeline), every one otherwise
                const d = ['collapsed', 'above'].includes(next.ranking || 'collapsed') ? 3 : 0, n = Math.round(Number(vv));
                if (vv === '' || vv == null || !isFinite(n) || n === d) delete next[kk]; else next[kk] = Math.max(0, n); continue;
              }
              if (kk === 'ranking' && (vv || 'collapsed') !== (next.ranking || 'collapsed')) { if (vv && vv !== 'collapsed') next.ranking = vv; else delete next.ranking; set(k, next); this._render(); return; } // its fields come and go
              if (kk === 'zigbee' || kk === 'tunnels' || kk === 'device_pulse') { if (vv === false) next[kk] = false; else delete next[kk]; continue; } // on by default: stored only when off
              if (kk === 'integrations') { // a multiple select (a comma list in plain forms); "only these" comes and goes with it
                const v2 = Array.isArray(vv) ? vv : String(vv || '').split(',').map(x => x.trim()).filter(Boolean), had = arr(next.integrations).length > 0;
                if (v2.length) next[kk] = v2; else { delete next[kk]; delete next.integrations_only; }
                if (had !== v2.length > 0) { set(k, next); this._render(); return; }
                continue;
              }
              if (kk === 'integrations_only') { if (vv === true) next[kk] = true; else delete next[kk]; continue; } // off by default
              if (kk === 'ignore_windows') { const w = String(vv || '').trim(); if (w) next[kk] = w; else delete next[kk]; continue; }
              if (kk in D) { const n = typeof D[kk] === 'number' ? Number(vv) : vv; if (vv === '' || vv == null || n === D[kk] || (typeof D[kk] === 'number' && !isFinite(n))) delete next[kk]; else next[kk] = n; continue; }
            }
            if (k === 'attention' && /^unavailable_/.test(kk)) { // a multiple select (a comma list in plain forms); the default domains are not stored
              val = Array.isArray(vv) ? vv : String(vv || '').split(',').map(x => x.trim()).filter(Boolean);
              if (kk === 'unavailable_domains') { if ([...val].sort().join() === [...UNAVAIL_DEFAULT].sort().join()) { delete next[kk]; continue; } if (!val.length) { next[kk] = []; continue; } } // none picked: no domain is listed
            }
            if (k === 'attention' && /devices$/.test(kk)) val = [...arr(next[kk]).filter(x => !this._hass.devices?.[x] && !arr(vv).includes(x)), ...arr(vv)]; // names stay
            if (val === '' || val == null || (Array.isArray(val) && !val.length)) delete next[kk]; else next[kk] = val;
          }
          set(k, next);
        };
        const formLabels = { exclude_devices: 'Hidden devices', exclude_entities: 'Hidden entities', battery_exclude_devices: 'Hidden from low batteries only', battery_threshold: 'Battery alert below', wifi_threshold: 'Weak Wi-Fi below', tunnels: k === 'timeline' ? 'Include Cloudflare tunnels (down while not healthy)' : 'Cloudflare tunnels', device_pulse: 'Include Device Pulse devices (offline while their pings fail)',
          name: k === 'car' ? 'Name' : undefined, color: 'Colour', charging: 'Charging (on while it charges)', power: 'Charging power', battery: 'Battery level', range: 'Range',
          status: 'Status (parked, driving…)', time: k === 'car' ? 'Charging time / time left' : 'Watering time', zones: 'Valves (one per zone)', entrances: 'Gates, garage doors, barriers, shutters', doors_view: 'Doors view', doors_timeline: 'Timeline bars', doors_hours: 'Timeline span', trend_hours: 'Tank trend from the last', locks: 'Locks', notification: 'Reminder notification', interval: 'Water every', weekday: 'Day of the week', tomorrow: 'Water tomorrow (switch)', next: 'Next watering', energy_per_charge: 'This charge: energy', cost_per_charge: 'This charge: cost', energy_month: 'This month: energy',
          cost_month: 'This month: cost', energy_year: 'This year: energy', cost_year: 'This year: cost',
          model: 'Car model (draws its picture)', device: 'The car’s device (empty: found from the entities below)', image: 'Your own picture of the car from above (URL, e.g. /local/car.png; empty: drawn)',
          cabin_image: 'Your own picture of the cabin (URL; empty: drawn)', drive: 'Steering wheel side', capacity: 'Battery capacity (for kWh used since the last charge)',
          lock: k === 'car' ? 'Lock' : undefined, location: 'Location tracker', odometer: 'Odometer', inside_temp: 'Cabin temperature', outside_temp: 'Outside temperature', pm25: 'PM2.5 (air quality)',
          power_state: 'Car on / off (or gear)', sentry: 'Sentry / guard mode', sunroof: 'Sunroof', windows: 'Windows', boot: 'Boot / trunk', frunk: 'Frunk', charge_port: 'Charge port', plugged: 'Cable plugged in',
          charge_switch: 'Start / stop charging (switch)', charge_start: 'Start charging (button)', charge_stop: 'Stop charging (button)', charge_limit: 'Charge limit', charge_current: 'Charging current',
          fuel: 'Fuel level (hybrid, petrol, diesel)', fuel_range: 'Fuel range', battery_12v: '12V battery', service: 'Next service (date, distance or days)', software: 'Software update',
          flash: 'Flash the lights', horn: 'Horn', doors: k === 'car' ? 'Doors (open / closed)' : undefined, tire_fl: 'Tyre front left', tire_fr: 'Tyre front right', tire_rl: 'Tyre rear left', tire_rr: 'Tyre rear right',
          climate: k === 'car' ? 'Climate' : undefined, ac: 'A/C (when there is no climate entity)', fresh_air: 'Fresh air / recirculation', steering_heat: 'Heated steering wheel', battery_heat: 'Battery heating',
          defrost: 'Defrost', defrost_rear: 'Rear defrost', seat_heat_driver: 'Driver seat heating', seat_vent_driver: 'Driver seat cooling', seat_heat_passenger: 'Passenger seat heating', seat_vent_passenger: 'Passenger seat cooling',
          seat_heat_rear_left: 'Rear left seat heating', seat_heat_rear_center: 'Rear middle seat heating', seat_heat_rear_right: 'Rear right seat heating', players: 'Music players (empty: found on their own)',
          energy_dashboard_totals: 'Month and Year from Home Assistant’s Energy data (like Energy History); off: pick your own sensors', month_sensor: 'Month total sensor', year_sensor: 'Year total sensor',
          stored_sensor: 'Energy stored (shown as Stored on the Energy card; empty: not shown)',
          extra: 'More rows on the Energy card', exclude: 'Meters to leave out (e.g. a charger that is not behind the house meter)',
          cpu: 'CPU', memory: 'Memory', disk: 'Disk', swap: 'Swap', containers: 'Containers running', vms: 'VMs running', updates: 'Updates',
          source: 'Integration', base_topic: 'Zigbee2MQTT base topic', views: 'Show on the System tab', alerts: 'Needs Attention: list', lqi_min: 'Weak signal below (LQI)', auto_scan: 'Scan the network when the map opens (when the last map is 10 min old or more)',
          zigbee: 'Include Zigbee devices (every kind: sensors and buttons too)',
          integrations: 'Integrations: watch every device of these', integrations_only: 'Only these integrations (leave out the kinds Needs Attention watches)',
          ignore_windows: 'Ignore windows: drops that start and end inside these times (e.g. 03:00-03:30, 23:55-00:10 for a nightly reboot)',
          ranking: 'Stability ranking', ranking_sort: 'Ranking order', ranking_rows: 'Ranking: devices shown before Show all (0: every one)', badge: 'The header badge lights up for', mode: k === 'calendar' ? 'The tab shows' : undefined, todo: 'To-do lists', view: k === 'calendar' ? 'The calendar opens on' : undefined, days: 'Days ahead (today included)', home: k === 'calendar' ? 'Today & tomorrow card on the Home tab (bins to put out, tasks due)' : undefined, fold_events: 'Events shown before Show more (0: every one)',
          hours: 'Timeline span', layout: 'Layout', show: 'Events to show', min_offline: 'Leave out drops shorter than', max_events: 'Events shown at most',
          devices: k === 'timeline' ? 'Only these devices (empty: the ones Needs Attention watches)' : undefined,
          node: 'Node shown first', battery_exclude: 'Batteries hidden from low batteries',
          unavailable_domains: 'Unavailable: list these kinds of entities', unavailable_integrations: 'Unavailable: also list everything from these integrations',
          auto_guests: 'Show every container and VM automatically (off: only the servers picked below)',
          pinned: k === 'homelab' && cur.auto_guests === false ? 'Servers to show' : 'Servers pinned at the top',
          player: 'TV', speakers: 'Speakers', watch_timer: 'Screen time: watched today (H:MM:SS)', watch_limit: 'Screen time: daily limit (H:MM:SS)', limit_select: 'Screen time: daily limit picker',
          block_switch: 'Screen time: Block switch', unblock_switch: 'Screen time: Force Unblock switch', light: k === 'tv_light' ? 'TV backlight' : undefined, selects: 'Backlight modes / effects (selectors)',
          pumps: 'Pumps', entities: k === 'calendar' ? 'Calendars' : k === 'devices' ? 'Batteries to show (empty: every phone, tablet and watch with the Home Assistant app)' : 'Other entities (valves, flow, pressure…)', tank: 'Tank level', quality: 'Water quality', face: 'Face recognition: the last recognised face (badge on the Cameras card; empty: the cameras’ own face sensors)', temperature: k === 'homelab' ? 'CPU temperature' : 'Water temperature' };
        if (k === 'calendar') this._calForms(det, P, schema, data, onForm, formLabels); // grouped: the tab, then Calendars, then To-do lists
        else if (k === 'car') this._carForms(det, cur, schema, data, onForm, formLabels, set); // grouped: the car, then one box per card with its switch
        else det.appendChild(this._form(schema, data, onForm, formLabels));
        if (k === 'car') { // what was found on the car's device, so it is clear what is left to pick
          const C = buildModel(this._config, this._hass).E.car, found = [C.lock, C.location, C.battery, C.range, C.odometer, C.climate, ...Object.values(C.tires), ...Object.values(C.seats.heat)].filter(Boolean).length;
          det.insertAdjacentHTML('beforeend', `<div class="sh-hint" style="margin-top:6px">${C.device ? t('Found on {0}: {1} entities. Pick one only to use another.', esc(this._hass.devices?.[C.device]?.name_by_user || this._hass.devices?.[C.device]?.name || C.device), found) : t('Pick the car’s device (or its battery sensor) and the rest is found on it.')}${C.model ? ' ' + t('Picture: {0}.', esc(C.model.name)) : ''}</div>`);
        }
        if (['security', 'media', 'irrigation', 'energy', 'music'].includes(k)) det.insertAdjacentHTML('beforeend', `<div class="sh-hint" style="margin-top:6px">${t('Leave every field empty and they are found on their own. Once you pick one, only what you pick shows.')}</div>`);
        if (k === 'security') { this._lockOptions(det, P); this._entranceSensors(det, P); }
        if (k === 'irrigation') this._zoneOptions(det, P);
        if (k === 'water') this._pumpOptions(det, P);
        if (k === 'devices') this._deviceOptions(det, P);
        if (k === 'calendar' && !arr(cur.entities).length && !arr(cur.todo).length) det.insertAdjacentHTML('beforeend', `<div class="sh-hint" style="margin-top:6px">${t('Pick one or more calendars or to-do lists: the tab shows once you do.')}</div>`);
      } else if (on) det.insertAdjacentHTML('beforeend', '<div class="sh-hint">Found automatically from the integrations.</div>');
      put(k, det);
    }
    // the search: the panels whose name or description match (a tab's name matches all its panels); tabs left empty hide
    this._searchBox(body, 'Find a panel: Zigbee, cameras, music…', q => {
      for (const g of list.querySelectorAll('section.sh-tg')) {
        const tabHit = !q || g.querySelector('.sh-tgh').textContent.toLowerCase().includes(q); let any = false;
        for (const d of g.querySelectorAll(':scope > .sh-tgb > details.sh-panel, :scope > details.sh-cobox')) {
          const m = tabHit || d.querySelector('summary').textContent.toLowerCase().includes(q); d.hidden = !m; any ||= m;
        }
        g.hidden = !tabHit && !any;
      }
    });
  }

  // Panels → Home Assistant Repairs (always on, nothing to set): what the card reports to Settings → Repairs right now through
  // Spook (repairs.js, _syncHaRepairs), so it can be checked from here, or that Spook is needed.
  _repairsPanel(list) {
    const H = this._hass, spook = !!H?.services?.repairs?.create;
    const det = document.createElement('details'); det.className = 'sh-panel';
    det.open = !!this._hrOpen; det.addEventListener('toggle', () => { this._hrOpen = det.open; });
    const broken = spook ? brokenEntities(configEntities(this._config, H.areas || {}), H.states, H.entities) : [];
    const WHY = { missing: 'missing', disabled: 'disabled' };
    const now = broken.length ? `<ul style="margin:4px 0 0;padding-inline-start:18px">${broken.map(b => `<li><code>${esc(b.id)}</code>: ${t(WHY[b.why])}</li>`).join('')}</ul>` : '';
    det.innerHTML = `<summary><span><b>${t('Home Assistant Repairs')}</b><br><small>${t('Entities this card uses that are missing or disabled show in Settings → Repairs (needs Spook)')}</small></span></summary>`
      + `<div class="sh-hint" style="margin-top:6px">${!spook
        ? t('This needs Spook (a free integration from HACS): a card cannot raise a repair itself. Install Spook, restart Home Assistant, and issues start to show.')
        : !H?.user?.is_admin ? t('Only an admin’s dashboard raises the issues.')
        : `${t('Issues are raised through Spook while a dashboard with this card is open (by an admin). They clear by themselves once the entity is back, and when Home Assistant restarts.')}<br><b>${broken.length ? t('Reported now in Settings → Repairs ({0}):', broken.length) : t('Nothing to report right now: every entity this card uses is working.')}</b>${now}`}</div>`;
    list.appendChild(det);
  }
  // Panels: one group per tab, in the tab bar's order. Its header moves the tab (↑ / ↓: config `tab_order`, the usual order is
  // not stored, Reset goes back to it); under it the tab's panels (put there by _rPanels) and, for a tab with several cards,
  // their order (config `card_order`: { tab: [card ids] }). Returns { tab: the box its panels go in }.
  _tabGroups(list) {
    const C = this._config, keys = TAB_KEYS.map(x => x[0]);
    const curTabs = () => { const o = arr(C.tab_order).filter(x => keys.includes(x)); return [...o, ...keys.filter(x => !o.includes(x))]; };
    const NAME = CARD_NAMES;
    const curCards = tab => { const ids = CARD_ORDER[tab], o = arr(C.card_order?.[tab]).filter(x => ids.includes(x)); return [...o, ...ids.filter(x => !o.includes(x))]; };
    const saveTabs = L => { if (!L || L.join() === keys.join()) delete C.tab_order; else C.tab_order = L; this._emit(); this._render(); };
    const saveCards = (tab, L) => {
      const o = { ...(C.card_order || {}) };
      if (!L || L.join() === CARD_ORDER[tab].join()) delete o[tab]; else o[tab] = L;
      if (Object.keys(o).length) C.card_order = o; else delete C.card_order;
      this._emit(); this._render();
    };
    const L0 = curTabs(), out = {};
    if (Array.isArray(C.tab_order)) {
      const r = document.createElement('div'); r.className = 'sh-co-tab';
      r.innerHTML = `<small>${t('Tabs in your own order')}</small><button class="sh-chip" data-to-reset="1">${t('Reset')}</button>`;
      r.querySelector('button').addEventListener('click', e => { e.preventDefault(); saveTabs(null); });
      list.appendChild(r);
    }
    const coOpen = (this._coOpen instanceof Set ? this._coOpen : (this._coOpen = new Set()));
    L0.forEach((tab, i) => {
      const [, name, icon] = TAB_KEYS.find(x => x[0] === tab), cards = CARD_ORDER[tab] || [];
      const g = document.createElement('section'); g.className = 'sh-tg'; g.dataset.tab = tab;
      g.innerHTML = `<div class="sh-tgh"><ha-icon icon="${icon}"></ha-icon><span><b>${esc(t(name))}</b><small>${esc((cards.length ? cards : tab === 'climate' ? ['climate'] : []).map(c => t(NAME[c] || c)).join(' · '))}</small></span>`
        + `<button class="sh-chip" data-to="${i}" data-d="-1" ${i ? '' : 'disabled'} title="${t('Move up')}" aria-label="${t('Move up')}">↑</button>`
        + `<button class="sh-chip" data-to="${i}" data-d="1" ${i < L0.length - 1 ? '' : 'disabled'} title="${t('Move down')}" aria-label="${t('Move down')}">↓</button></div><div class="sh-tgb"></div>`;
      g.querySelectorAll('[data-to]').forEach(b => b.addEventListener('click', e => {
        e.preventDefault(); const a = Number(b.dataset.to), j = a + Number(b.dataset.d), L = curTabs();
        if (j < 0 || j >= L.length) return; [L[a], L[j]] = [L[j], L[a]]; saveTabs(L);
      }));
      out[tab] = g.querySelector('.sh-tgb');
      if (tab === 'home') out[tab].insertAdjacentHTML('beforeend', `<div class="sh-hint">${t('Always shown: the 3D house and At a glance.')}</div>`);
      if (cards.length > 1) { // the order of this tab's cards, under its panels
        const L = curCards(tab), custom = Array.isArray(C.card_order?.[tab]);
        const det = document.createElement('details'); det.className = 'sh-panel sh-cobox'; det.dataset.coTab = tab; det.open = coOpen.has(tab);
        det.addEventListener('toggle', () => { if (det.open) coOpen.add(tab); else coOpen.delete(tab); });
        det.innerHTML = `<summary><span><b>${t('Card order')}</b><br><small>${esc(L.map(c => t(NAME[c])).join(' → '))}</small></span>${custom ? `<button class="sh-chip" data-co-reset="${tab}">${t('Reset')}</button>` : ''}</summary>`
          + L.map((id, j) => `<div class="sh-co"><span>${esc(t(NAME[id]))}</span><button class="sh-chip" data-co="${tab}" data-i="${j}" data-d="-1" ${j ? '' : 'disabled'} aria-label="${t('Move up')}">↑</button><button class="sh-chip" data-co="${tab}" data-i="${j}" data-d="1" ${j < L.length - 1 ? '' : 'disabled'} aria-label="${t('Move down')}">↓</button></div>`).join('');
        det.querySelectorAll('[data-co]').forEach(b => b.addEventListener('click', e => {
          e.preventDefault(); const a = Number(b.dataset.i), j = a + Number(b.dataset.d), M = curCards(tab);
          if (j < 0 || j >= M.length) return; [M[a], M[j]] = [M[j], M[a]]; saveCards(tab, M);
        }));
        det.querySelector('[data-co-reset]')?.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); saveCards(tab, null); });
        g.appendChild(det);
      }
      list.appendChild(g);
    });
    return out;
  }
  // Panels: whether Home Assistant has something for each panel, from the model the card builds (true / false), or
  // 'auto' for the panels that watch the whole house (Needs Attention, Online / offline) or read HA's Energy settings
  _panelFound() {
    let E = {}; try { E = buildModel(this._config, this._hass).E || {}; } catch (e) { /* not ready */ }
    const ents = this._hass?.entities || {}, states = this._hass?.states || {}, plat = p => Object.keys(ents).some(id => ents[id].platform === p && states[id]);
    const n = x => (Array.isArray(x) ? x.length : 0) > 0;
    return {
      modes: n(E.modes), people: n(E.persons), calendar: n(E.calendar?.cals) || n(E.calendar?.lists),
      security: !!E.alarm || n(E.locks) || n(E.doors) || n(E.cameras) || n(E.entrances) || !!E.gate?.relay,
      climate: n(E.acs), energy: E.energy?.grid || E.energy?.solar ? true : 'auto', car: !!(E.car?.device || E.car?.battery),
      water: !!E.water?.tank || n(E.water?.pumps), irrigation: n(E.irrigation?.valves),
      media: !!E.media?.tv || n(E.media?.echoes), music: n(E.music?.players), tv_light: !!E.tvLight?.light,
      media_server: ['jellyfin', 'jellyha', 'plex', 'sonarr', 'radarr', 'qbittorrent'].some(plat),
      attention: 'auto', timeline: 'auto', homelab: !!E.lab?.node, devices: n(E.devices),
      zigbee: plat('zha') || Object.keys(states).some(id => /zigbee2mqtt_bridge/.test(id)),
    };
  }

  /* ================================================================ */
  /* Look step                                                         */
  /* ================================================================ */
  _rLook(body) {
    const C = this._config, H = C.house = C.house || {};
    const voMode = C.view_only === 'non_admins' ? 'non_admins' : C.view_only && C.view_only !== true ? 'users' : '';
    // kiosk mode: the card's settings in one shape; people who were given different settings in YAML (`users` with
    // several values) are kept as they are, and their two fields are not shown (the YAML wins)
    const KC = kioskConfig(C.kiosk), kOn = !!KC, K = KC || kioskConfig('non_admins'), kMixed = new Set(Object.values(K.users)).size > 1;
    if ((voMode === 'users' || kOn) && !this._users && !this._usersBusy && this._hass.callWS) { // the people who can sign in (admins only can list them)
      this._usersBusy = true;
      this._hass.callWS({ type: 'config/auth/list' }).then(l => { this._users = (l || []).filter(u => !u.system_generated && u.is_active !== false).map(u => ({ value: u.id, label: u.name || u.id })); }, () => { this._users = []; })
        .finally(() => { this._usersBusy = false; if (this._step === 'look') this._render(); });
    }
    const data = { view_only: voMode, view_users: voMode === 'users' ? arr(C.view_only) : [], view_lock_tabs: arr(C.view_lock_tabs), view_lock_cards: arr(C.view_lock_cards), view_lock_entities: arr(C.view_lock_entities), view_allow_entities: arr(C.view_allow_entities), view_pin: C.view_pin != null ? String(C.view_pin) : '', view_pin_seconds: Number(C.view_pin_seconds) || 30, view_pin_close_seconds: Number(C.view_pin_close_seconds) || 15,
      kiosk: kOn ? 'on' : '', kiosk_admins: K.admins, kiosk_others: K.others, kiosk_people: Object.keys(K.users), kiosk_people_hide: Object.values(K.users)[0] || 'both', kiosk_devices: K.devices.length ? K.devices : KIOSK_DEVICES, kiosk_entity: K.entity, kiosk_tile: K.tile, view_modes: arr(C.view_modes ?? VIEW_MODES), header_chips: arr(C.header_chips ?? HEADER_CHIPS), phone_badges: arr(C.phone_badges ?? PHONE_BADGES_DEFAULT), title: C.title || '', weather: C.weather || '', language: C.language || '', start_tab: C.start_tab || 'home', tab_labels: tabLabels(C.tab_labels), tab_badge: tabBadge(C.tab_badge), type: H.type === 'gltf' ? 'gltf' : 'floorplan', url: H.url || '', wall_height: H.wall_height ?? 1.35, auto_furniture: !!H.auto_furniture, hide_hint: C.hint === false, fit_view: C.fit_view === true, label_fade: C.label_fade === true, wall_fade: C.wall_fade === true, exterior: C.exterior === 'start' ? 'start' : C.exterior ? 'button' : 'off', floor_height: H.floor_height ?? 2.75, ...roofForm(H, arr(H.rooms)), door_flash: C.door_flash !== false, room_backdrop: C.room_backdrop !== false, lights_switch: C.lights_switch === true, smart_icons: C.smart_icons !== false, height: Number(C.height) || 0, room: C.room || '', appearance: C.appearance || 'dark', theme: ['terracotta', 'winter', 'frieren'].includes(C.theme) ? C.theme : 'classic', christmas: xmasMode(C.christmas) || 'off' };
    for (const d of ['phone', 'tablet', 'pc']) { // My view (saved on the card: edit mode → 📷 → Save what I see) shows as the fourth choice
      const mv = myViewOk(C.my_view?.[d]) || (angleOk(C.default_angle?.[d]) ? myViewOk({ view: '3d', floor: C.default_floor?.[d], angle: C.default_angle[d] }) : null);
      data['my_' + d] = mv; data['view_' + d] = mv ? 'mine' : C.default_view?.[d] || 'auto'; data['floor_' + d] = C.default_floor?.[d] != null ? String(C.default_floor[d]) : 'auto'; }
    // the floors to choose from: the ones the house has (Home Assistant floors, or the rooms' own levels)
    let floors = []; try { floors = buildModel(this._config, this._hass).levels || []; } catch (e) { /* not ready */ }
    body.innerHTML = '';
    const all = [
      { name: 'title', selector: { text: {} } },
      { name: 'weather', selector: { entity: { domain: 'weather' } } },
      // the card's language ('': Home Assistant's). French and Arabic are translated (Arabic laid out right to left); others fall back to English
      { name: 'language', seg: [['', 'Same as Home Assistant'], ['en', 'English'], ['fr', 'Français'], ['ar', 'العربية']] },
      // Christmas decorations on the cards and the house (christmas.js): in the season only (the default), always, or off
      { name: 'christmas', seg: [['season', 'In season'], ['on', 'Always'], ['off', 'Off']], help: 'In season: 1 December to 6 January. Lights on the cards and the house, a tree, snow.' },
      // Sweet Home 3D: the height of its 3D view (in a sections view, the size picked there wins); the full card: its first tab
      ...(this.solo ? [{ name: 'height', selector: { number: { min: 0, max: 1200, step: 10, unit_of_measurement: 'px', mode: 'box' } } },
        { name: 'room', selector: { select: { mode: 'dropdown', options: [{ value: '', label: t('Whole house') }, ...this._rooms.map((r, i) => ({ value: String(r.area || r.name || ''), label: this._roomName(r, i) })).filter(o => o.value)] } } }]
        : [{ name: 'theme', seg: [['classic', 'Classic'], ['terracotta', 'Terracotta'], ['winter', 'Winter'], ['frieren', 'Frieren']], help: 'Terracotta: warm earth colours on textured cards. Winter: icy frosted glass with frost in the corners. Frieren: a storybook night sky with gold-framed cards and blue flowers. Each in a dark and a light version (Appearance picks which).' },
          { name: 'appearance', seg: [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Follow Home Assistant']] }, { name: 'start_tab', selector: { select: { mode: 'dropdown', options: TAB_KEYS.map(([value, label]) => ({ value, label: t(label) })) } } },
        // the tab bar: labels beside the icons, or icons only on phones / everywhere, or small labels under them on phones
        { name: 'tab_labels', seg: [['auto', 'Auto'], ['always', 'Always'], ['icons', 'Icons only'], ['stacked', 'Under the icons']], help: 'Auto: icons and labels, icons only on phones. Under the icons: small labels under the icons on phones.' },
        { name: 'tab_badge', seg: [['top', 'Top corner'], ['bottom', 'Bottom corner']] }]),
      { name: 'type', seg: [['floorplan', 'Drawn floor plan'], ['gltf', '3D file (.glb)']], help: 'A 3D file goes in /config/www.' },
      ...(data.type === 'gltf' ? [{ name: 'url', selector: { text: {} } }] : [{ name: 'wall_height', selector: { number: { min: 0.4, max: 3, step: 0.05, unit_of_measurement: 'm', mode: 'slider' } } }, { name: 'auto_furniture', selector: { boolean: {} } }]),
      // the angled view zoomed so the shown floor fills the window (off: the whole plan, as before)
      { name: 'fit_view', selector: { boolean: {} } },
      // room labels that overlap a more important one fade back (off: every label as it is)
      { name: 'label_fade', selector: { boolean: {} } },
      { name: 'wall_fade', selector: { boolean: {} } },
      ...(data.type === 'gltf' ? [] : [
        { name: 'exterior', seg: [['off', 'Off'], ['button', 'With a button'], ['start', 'Start outside']] },
        ...(data.exterior !== 'off' ? [{ name: 'floor_height', selector: { number: { min: 1.8, max: 6, step: 0.01, unit_of_measurement: 'm', mode: 'box' } } }] : []),
      ]),
      // `roof`: sloped ceilings over one floor (an attic flat), with dormers and skylights
      ...(data.type === 'gltf' ? [] : [{ name: 'roof_on', selector: { boolean: {} } }, ...(data.roof_on ? [
        { name: 'roof_level', selector: { select: { mode: 'dropdown', options: [...new Set(arr(H.rooms).map(r => Number(r.level) || 0))].sort((a, b) => a - b).map(l => ({ value: String(l), label: String(arr(H.levels).find(x => Number(x.level) === l)?.name || t('Floor {0}', l)) })) } } },
        { name: 'roof_ridge', seg: [['x', 'Left to right in the plan'], ['z', 'Top to bottom in the plan']] },
        { name: 'roof_at', selector: { number: { min: -50, max: 100, step: 0.01, unit_of_measurement: 'm', mode: 'box' } } },
        { name: 'roof_height', selector: { number: { min: 0.5, max: 15, step: 0.01, unit_of_measurement: 'm', mode: 'box' } } },
        { name: 'roof_pitch_a', selector: { number: { min: 5, max: 80, step: 1, unit_of_measurement: '°', mode: 'slider' } } },
        { name: 'roof_pitch_b', selector: { number: { min: 5, max: 80, step: 1, unit_of_measurement: '°', mode: 'slider' } } },
        { name: 'roof_dormers', selector: { object: { multiple: true, label_field: 'from', fields: {
          from: { label: t('From (m, along the ridge)'), required: true, selector: { number: { step: 0.01, mode: 'box', unit_of_measurement: 'm' } } },
          to: { label: t('To (m, along the ridge)'), required: true, selector: { number: { step: 0.01, mode: 'box', unit_of_measurement: 'm' } } },
          side: { label: t('Side of the roof'), required: true, selector: { select: { mode: 'dropdown', options: [{ value: 'a', label: t(data.roof_ridge === 'z' ? 'Left in the plan (side A)' : 'Top of the plan (side A)') }, { value: 'b', label: t(data.roof_ridge === 'z' ? 'Right in the plan (side B)' : 'Bottom of the plan (side B)') }] } } },
          height: { label: t('Its flat ceiling, above the floor (empty: no slope at all there)'), selector: { number: { min: 0.5, max: 10, step: 0.01, mode: 'box', unit_of_measurement: 'm' } } } } } } },
        { name: 'roof_skylights', selector: { object: { multiple: true, label_field: 'from', fields: {
          from: { label: t('From (m, along the ridge)'), required: true, selector: { number: { step: 0.01, mode: 'box', unit_of_measurement: 'm' } } },
          to: { label: t('To (m, along the ridge)'), required: true, selector: { number: { step: 0.01, mode: 'box', unit_of_measurement: 'm' } } },
          side: { label: t('Side of the roof'), required: true, selector: { select: { mode: 'dropdown', options: [{ value: 'a', label: t(data.roof_ridge === 'z' ? 'Left in the plan (side A)' : 'Top of the plan (side A)') }, { value: 'b', label: t(data.roof_ridge === 'z' ? 'Right in the plan (side B)' : 'Bottom of the plan (side B)') }] } } },
          low: { label: t('Lower edge, above the floor'), required: true, selector: { number: { min: 0, max: 10, step: 0.01, mode: 'box', unit_of_measurement: 'm' } } },
          high: { label: t('Upper edge, above the floor'), required: true, selector: { number: { min: 0, max: 10, step: 0.01, mode: 'box', unit_of_measurement: 'm' } } } } } } },
        { name: 'roof_pv', selector: { object: { multiple: true, label_field: 'from', fields: {
          from: { label: t('From (m, along the ridge)'), required: true, selector: { number: { step: 0.01, mode: 'box', unit_of_measurement: 'm' } } },
          to: { label: t('To (m, along the ridge)'), required: true, selector: { number: { step: 0.01, mode: 'box', unit_of_measurement: 'm' } } },
          side: { label: t('Side of the roof'), required: true, selector: { select: { mode: 'dropdown', options: [{ value: 'a', label: t(data.roof_ridge === 'z' ? 'Left in the plan (side A)' : 'Top of the plan (side A)') }, { value: 'b', label: t(data.roof_ridge === 'z' ? 'Right in the plan (side B)' : 'Bottom of the plan (side B)') }] } } },
          near: { label: t('Starts this far from the ridge (in the plan)'), selector: { number: { min: 0, max: 20, step: 0.01, mode: 'box', unit_of_measurement: 'm' } } },
          far: { label: t('Ends this far from the ridge (in the plan)'), required: true, selector: { number: { min: 0.1, max: 20, step: 0.01, mode: 'box', unit_of_measurement: 'm' } } } } } } },
        { name: 'roof_pv_entity', selector: { entity: { domain: 'sensor' } } },
        { name: 'roof_pv_peak', selector: { number: { min: 0.1, max: 100, step: 0.1, unit_of_measurement: 'kWp', mode: 'box' } } },
        { name: 'roof_chimney', selector: { number: { step: 0.01, unit_of_measurement: 'm', mode: 'box' } } },
      ] : [])]),
      // an open door pulses red (off: open doors only show open)
      { name: 'door_flash', selector: { boolean: {} } },
      // the 3D view's mode buttons; it opens on the first one of them
      { name: 'view_modes', help: 'It opens on the first one; with only one, there are no buttons.', chips: [['lights', 'Lights'], ['climate', 'Climate'], ['presence', 'Presence'], ['zigbee', 'Zigbee']] },
      ...(this.solo ? [] : [{ name: 'header_chips', help: 'Alarm, doors and locks also hide with Security, temperature with Climate, power with Energy.', chips: [['weather', 'Weather'], ['alarm', 'Alarm (while armed)'], ['doors', 'Doors'], ['locks', 'Unlocked locks'], ['lights', 'Lights on'], ['temperature', 'Inside temperature'], ['power', 'Power now'], ['people', 'People']] }]),
      // phones: what keeps the label of a room with no temperature on the 3D view
      { name: 'phone_badges', help: 'A room with a temperature, or the one selected, always shows its label.', chips: [['lights', 'Lights on'], ['motion', 'Motion'], ['climate', 'AC on'], ['doors', 'Door open'], ['unlocked', 'Lock unlocked'], ['charging', 'Phone charging'], ['plugs', 'Plug in use'], ['locked', 'All locks locked'], ['always', 'Always (every room)']] },
      { name: 'hide_hint', selector: { boolean: {} } },
      // View only: who can look but not control, what they may still control, and the PIN that unlocks the rest
      { name: 'view_only', seg: [['', 'Off'], ['non_admins', 'Everyone but admins'], ['users', 'Picked people']], help: 'Off: everyone can control.' },
      ...(voMode === 'users' ? [{ name: 'view_users', selector: { select: { multiple: true, mode: 'list', options: [...(this._users || []), ...arr(C.view_only).filter(x => !(this._users || []).some(u => u.value === x)).map(x => ({ value: x, label: x }))] } } }] : []),
      ...(voMode ? [{ name: 'view_lock_tabs', help: 'The tab still opens and shows everything, but nothing on it can be controlled without the PIN.', chips: TAB_KEYS.map(([k, l]) => [k, l]) },
        { name: 'view_lock_cards', help: 'Every control in these cards, whatever device it is.', chips: LOCK_CARDS() },
        { name: 'view_lock_entities', selector: { entity: { multiple: true } } }, { name: 'view_allow_entities', selector: { entity: { multiple: true } } },
        { name: 'view_pin', selector: { text: { type: 'password' } } }, { name: 'view_pin_seconds', selector: { number: { min: 5, max: 600, step: 5, unit_of_measurement: 's', mode: 'box' } } },
        { name: 'view_pin_close_seconds', selector: { number: { min: 5, max: 600, step: 5, unit_of_measurement: 's', mode: 'box' } } }] : []),
      // Kiosk mode: Home Assistant's top bar and sidebar hidden, for admins, for everyone else, for named people
      { name: 'kiosk', seg: [['', 'Off'], ['on', 'On']], help: 'Hides Home Assistant’s top bar and sidebar, for a wall tablet.' },
      ...(kOn ? [{ name: 'kiosk_admins', selector: KIOSK_SEL }, { name: 'kiosk_others', selector: KIOSK_SEL },
        ...(kMixed ? [] : [{ name: 'kiosk_people', selector: { select: { multiple: true, mode: 'list', options: [...(this._users || []), ...Object.keys(K.users).filter(x => !(this._users || []).some(u => u.value === x)).map(x => ({ value: x, label: x }))] } } },
          ...(Object.keys(K.users).length ? [{ name: 'kiosk_people_hide', selector: KIOSK_SEL }] : [])]),
        { name: 'kiosk_devices', chips: [['phone', 'Phones'], ['tablet', 'Tablets'], ['pc', 'Computers']] },
        { name: 'kiosk_entity', selector: { entity: { domain: ['input_boolean', 'switch', 'binary_sensor', 'schedule'] } } },
        // the entity as a tile in the Modes card, for admins (only one the card can switch)
        ...(KIOSK_TOGGLE.includes(K.entity.split('.')[0]) ? [{ name: 'kiosk_tile', selector: { boolean: {} } }] : [])] : []),
      ...(this.solo ? [] : [{ name: 'room_backdrop', selector: { boolean: {} } }]),
      { name: 'lights_switch', selector: { boolean: {} } }, // All on / All off in room pop-ups (hidden per room: edit mode → the room → its eye)
      { name: 'smart_icons', selector: { boolean: {} } },
      { name: 'start_on', matrix: true }, // where the 3D view starts on phones, tablets and computers: a small table (_startMatrix)
    ];
    const apply = (v, typing) => {
      if (C.house !== H) C.house = H; // an empty house is dropped after each change (below): put it back so this one lands in the config
      for (const k of ['title', 'weather']) { if (v[k]) C[k] = v[k]; else delete C[k]; }
      { const m = xmasMode(v.christmas); if (m === 'on') C.christmas = true; else if (m) delete C.christmas; else C.christmas = false; } // Christmas decorations
      const langWas = C.language || ''; if (v.language) C.language = v.language; else delete C.language;
      if ((C.language || '') !== langWas) { setLang(C.language || this._hass?.locale?.language || this._hass?.language); this._emit(); this._render(); return; } // the editor follows it at once
      if (!this.solo) { if (v.start_tab && v.start_tab !== 'home') C.start_tab = v.start_tab; else delete C.start_tab; if (['light', 'auto'].includes(v.appearance)) C.appearance = v.appearance; else delete C.appearance; if (['terracotta', 'winter', 'frieren'].includes(v.theme)) C.theme = v.theme; else delete C.theme; if (tabLabels(v.tab_labels) !== 'auto') C.tab_labels = v.tab_labels; else delete C.tab_labels; if (tabBadge(v.tab_badge) === 'bottom') C.tab_badge = 'bottom'; else delete C.tab_badge; }
      if (this.solo) { if (Number(v.height) > 0) C.height = Number(v.height); else delete C.height; if (v.room) C.room = v.room; else delete C.room; }
      const was = H.type;
      if (v.type === 'gltf') { H.type = 'gltf'; if (v.url) H.url = v.url; else delete H.url; } else { delete H.type; delete H.url; }
      if (v.wall_height != null && v.wall_height !== 1.35) H.wall_height = v.wall_height; else delete H.wall_height;
      if (v.auto_furniture) H.auto_furniture = true; else delete H.auto_furniture;
      if (v.fit_view) C.fit_view = true; else delete C.fit_view;
      if (v.label_fade) C.label_fade = true; else delete C.label_fade;
      if (v.wall_fade) C.wall_fade = true; else delete C.wall_fade;
      { // `exterior`: the whole house from outside (a button, or the view it starts in); `floor_height`: floor to floor there
        const was = C.exterior ? (C.exterior === 'start' ? 'start' : 'button') : 'off', now = v.exterior ?? was;
        if (now === 'start') C.exterior = 'start'; else if (now === 'button') C.exterior = true; else delete C.exterior;
        if (now !== 'off' && v.floor_height != null && Number(v.floor_height) !== 2.75) H.floor_height = Number(v.floor_height); else if (now === 'off' || Number(v.floor_height) === 2.75) delete H.floor_height;
        if ((was === 'off') !== (now === 'off')) { this._emit(); this._render(); return; }
      }
      { // `roof`: the first roof is the one the form shows; more roofs (other floors) set in YAML stay
        const was = !!H.roof, rest = Array.isArray(H.roof) ? H.roof.slice(1) : [], R = roofFromForm({ ...v, roof_level: v.roof_level ?? data.roof_level }, arr(H.rooms));
        if (R) H.roof = rest.length ? [R, ...rest] : R; else if (rest.length) H.roof = rest.length === 1 ? rest[0] : rest; else delete H.roof;
        if (was !== !!R) { this._emit(); this._render(); return; } // the roof's own fields come and go with it
      }
      if (v.door_flash === false) C.door_flash = false; else delete C.door_flash;
      if (v.lights_switch === true) C.lights_switch = true; else delete C.lights_switch;
      if (!this.solo) { if (v.room_backdrop === false) C.room_backdrop = false; else delete C.room_backdrop; } // off = no blur behind a room on phones; a tap switches rooms
      { // View only (the mode field comes and goes with the others)
        const was = voMode, mode = v.view_only || '';
        if (mode === 'non_admins') C.view_only = 'non_admins';
        else if (mode === 'users') { const u = (Array.isArray(v.view_users) ? v.view_users : String(v.view_users || '').split(',').map(x => x.trim())).filter(Boolean); C.view_only = u.length ? u : []; }
        else delete C.view_only;
        if (mode) {
          // whole tabs, whole cards, single devices (empty: not stored)
          const nLocked = arr(C.view_lock_entities).length;
          for (const k of ['view_lock_tabs', 'view_lock_cards', 'view_lock_entities', 'view_allow_entities']) { const l = [...new Set((Array.isArray(v[k]) ? v[k] : String(v[k] || '').split(',')).map(x => String(x).trim()).filter(Boolean))]; if (l.length) C[k] = l; else delete C[k]; }
          if (arr(C.view_lock_entities).length !== nLocked && mode === was) { this._emit(); this._render(); return; } // the section's summary counts them
          const pin = String(v.view_pin ?? '').replace(/\D/g, ''); if (pin) C.view_pin = pin; else delete C.view_pin; // digits only: the PIN pad has no letters
          const s = Number(v.view_pin_seconds); if (s > 0 && s !== 30) C.view_pin_seconds = s; else delete C.view_pin_seconds;
          const c = Number(v.view_pin_close_seconds); if (c > 0 && c !== 15) C.view_pin_close_seconds = c; else delete C.view_pin_close_seconds;
        }
        if (mode !== was) { this._emit(); this._render(); return; }
      }
      { // Kiosk mode (turned on: everyone who is not an admin, both bars; the defaults are not stored)
        const on = v.kiosk === 'on', list = x => (Array.isArray(x) ? x : String(x ?? '').split(',').map(y => y.trim())).filter(Boolean);
        if (!on) delete C.kiosk;
        else if (!kOn) C.kiosk = 'non_admins';
        else {
          const people = list(v.kiosk_people), devs = list(v.kiosk_devices).filter(d => KIOSK_DEVICES.includes(d));
          const hide = Object.keys(K.users).length ? v.kiosk_people_hide || 'both' : 'both'; // the people picked share one setting here
          const users = kMixed ? K.users : Object.fromEntries(people.map(u => [u, hide]));
          C.kiosk = kioskStore({ admins: v.kiosk_admins, others: v.kiosk_others, users, devices: devs, entity: v.kiosk_entity || '', tile: v.kiosk_tile !== false });
        }
        // the fields that come and go: on / off, the first person picked or the last one removed
        // also: another entity picked (the Modes switch and the Create helper button come and go)
        if (on !== kOn || (on && kOn && (v.kiosk_entity || '') !== K.entity) || (!kMixed && !Object.keys(K.users).length !== !list(v.kiosk_people).length)) { this._emit(); this._render(); return; }
      }
      if (!this.solo) { const m = (Array.isArray(v.header_chips) ? v.header_chips : String(v.header_chips ?? '').split(',').map(x => x.trim())).filter(x => HEADER_CHIPS.includes(x)); // every chip: not stored
        const o = HEADER_CHIPS.filter(x => m.includes(x)); if (o.length === HEADER_CHIPS.length) delete C.header_chips; else C.header_chips = o; }
      { const m = (Array.isArray(v.view_modes) ? v.view_modes : String(v.view_modes ?? '').split(',').map(x => x.trim())).filter(x => VIEW_MODES.includes(x)); // every mode: not stored
        const o = VIEW_MODES.filter(x => m.includes(x)); if (o.length === VIEW_MODES.length) delete C.view_modes; else C.view_modes = o; }
      { const m = (Array.isArray(v.phone_badges) ? v.phone_badges : String(v.phone_badges ?? '').split(',').map(x => x.trim())).filter(x => PHONE_BADGES.includes(x)); // the default: not stored
        const o = PHONE_BADGES.filter(x => m.includes(x)); if (o.join() === PHONE_BADGES_DEFAULT.join()) delete C.phone_badges; else C.phone_badges = o; }
      if (v.hide_hint) C.hint = false; else delete C.hint; // on = the tip is not shown
      if (v.smart_icons === false) C.smart_icons = false; else delete C.smart_icons; // off = the icons set in Home Assistant
      // where the 3D view starts, per kind of device (only what is picked is kept)
      for (const [key, pre, num] of [['default_view', 'view_', false], ['default_floor', 'floor_', true]]) {
        const o = {}; for (const d of ['phone', 'tablet', 'pc']) { const x = v[pre + d]; if (x != null && x !== '' && x !== 'auto' && x !== 'mine' && v['view_' + d] !== 'mine') o[d] = num ? Number(x) : x; }
        if (Object.keys(o).length) C[key] = o; else delete C[key];
      }
      // My view: kept while it is picked (it is saved on the card); another choice forgets it (and the betas' default_angle)
      for (const k of ['my_view', 'default_angle']) if (C[k]) { for (const d of ['phone', 'tablet', 'pc']) if (v['view_' + d] !== 'mine') delete C[k][d]; if (!Object.keys(C[k]).length) delete C[k]; }
      if (!Object.keys(H).length) delete C.house;
      this._emit(typing);
      if (was !== H.type) this._render();
    };
    const labels = { type: 'The 3D house comes from', appearance: 'Appearance', theme: 'Theme', language: 'Language', christmas: 'Christmas decorations', tab_labels: 'Tab bar labels', tab_badge: 'Tab counters', height: 'Height of the 3D view (empty: 420 px; in a sections view, the card’s size is used)', room: 'Zoom on one room (its floor buttons are hidden; closing its pop-up comes back to it)', url: '3D file URL (e.g. /local/home.glb)', wall_height: 'Wall height', auto_furniture: 'Add furniture automatically to rooms without their own (bedrooms, kitchen, living room…)', fit_view: 'Fill the window: zoom the 3D view so the floor shown fills it (the house is turned to match the window’s shape, in the 3D view and the floor plan alike). Off: the whole plan, north up, as before', door_flash: 'Open doors flash red: a door whose sensor says it is open pulses red in 3D. Off: open doors are only shown open', label_fade: 'Fade crowded room labels: a label that overlaps a more important one (the selected room, motion, lights on, a bigger room) fades back; hover or tap brings it up. Off: every label as it is', exterior: 'The whole house from outside: every floor at its height, the roof closed (with its PV and skylights), lit windows. Tap the house (or a floor) to go in; the house button takes you back out', floor_height: 'Floor to floor (outside view)', roof_pv: 'PV modules: fields on the roof, from where to where along the ridge, on which side, and how far from the ridge they reach', roof_pv_entity: 'PV power now (sensor, W or kW): the modules light up with it', roof_pv_peak: 'PV peak power', roof_chimney: 'Chimney: where it is along the ridge (empty: none)', roof_on: 'Sloped ceilings (a roof over one floor, for an attic flat): the walls, furniture and LED strips there are cut along the slopes', roof_level: 'Floor under the roof', roof_ridge: 'The ridge runs', roof_at: 'Where the ridge is: from the top (or left) of the plan, in m, as for the rooms’ corners', roof_height: 'Height of the ridge above that floor (the inside of the roof)', roof_pitch_a: 'Pitch on side A (top / left of the plan)', roof_pitch_b: 'Pitch on side B (bottom / right of the plan)', roof_dormers: 'Dormers: where the roof is raised (no slope there), from where to where along the ridge, and on which side', roof_skylights: 'Skylights: windows in the slope, from where to where along the ridge, and the heights of their lower and upper edges', wall_fade: 'See-through walls: the outer walls turned towards you fade, so you look into the rooms from any side; they come back as you turn the view. Off: every wall as it is', header_chips: 'Header chips', view_modes: 'Modes on the 3D view', phone_badges: 'Phones: room labels show while', view_only: 'View only (look, don’t control)', view_users: 'People who only view', view_allow: 'They can still control', view_lock_tabs: 'Lock whole tabs', view_lock_cards: 'Lock whole cards', view_lock_entities: 'Always locked devices (on every tab and card)', view_allow_entities: 'Always allowed devices (even in a locked tab or card)', view_pin: 'PIN to unlock the locked controls (digits; empty: no unlocking)', view_pin_seconds: 'Stays unlocked for (seconds after the last tap)', view_pin_close_seconds: 'The PIN pad closes after (seconds without a key)', kiosk: 'Kiosk mode', kiosk_admins: 'For admins', kiosk_others: 'For everyone else', kiosk_people: 'People with their own setting', kiosk_people_hide: 'For them', kiosk_devices: 'Only on', kiosk_entity: 'Only while this is on (empty: always)', kiosk_tile: 'Show this switch in the Modes card (admins only): one tap turns kiosk mode off', hide_hint: 'Hide the “tap a room” tip', room_backdrop: 'Phones: blur the 3D view behind an open room (a tap outside closes it). Off: tap another room to switch to it', lights_switch: 'All on / All off switch in room pop-ups (rooms with 2 or more lights). To hide it in one room: on the dashboard, tap Edit, open the room, then the eye by Lights', smart_icons: 'Automatic icons: pick icons from names (a fan, a heater, a guest mode…). Off: the icons set in Home Assistant', view_phone: 'Start view on phones', view_tablet: 'Start view on tablets', view_pc: 'Start view on computers', floor_phone: 'Start floor on phones', floor_tablet: 'Start floor on tablets', floor_pc: 'Start floor on computers' };
    const parts = this._lookSections(body, all, data, apply, labels, { voMode, kOn, floors });
    { const h = document.createElement('div'); h.className = 'sh-hint'; parts.house.appendChild(h); h.textContent = t('To set My view: on the dashboard, tap Edit, set up the 3D view the way you want it (floor plan or 3D, floor, angle and zoom), then tap the camera button in its header and Save what I see. Only this phone (or tablet, computer) or all of them.'); }
    if (kOn) { // kiosk mode, in one panel: a warning when admins lose the bars too, the ways back, then who decides
      const env = kioskPageEnv(), box = document.createElement('div'); box.className = 'sh-knote';
      const ent = KC.entity && (this._hass?.states?.[KC.entity]?.attributes?.friendly_name || KC.entity);
      const add = (cls, html) => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; box.appendChild(d); return d; };
      // admins hidden too: on the Home Assistant app there is no address bar, so ?disable_km is out of reach
      if (kioskHidesAdmins(C.kiosk, this._hass?.user ? [this._hass.user] : [])) {
        add('sh-kwarn', `<ha-icon icon="mdi:alert-outline"></ha-icon><span><b>${esc(t('Admins are hidden too.'))}</b> ${esc(ent ? t('On the Home Assistant app, the only ways back are holding the 3D view’s title or turning off {0}.', ent)
          : t('On the Home Assistant app, the only way back is holding the 3D view’s title. Safer: create a helper below, so one tap in the Modes card turns kiosk mode off.'))}</span>`);
      }
      add('sh-khead', esc(t('Getting the bars back')));
      const ways = [
        t('Hold the title of the 3D view: admins get the bars for a minute; anyone else enters the View only PIN.'),
        ...(ent ? [t('Turn off {0} in the Modes card, or from another device.', ent)] : []),
        t('In a browser: add ?disable_km to the end of the dashboard’s address (the Home Assistant app has no address bar).'),
        t('While you edit the dashboard, the bars are always shown.'),
      ];
      add('sh-klist', `<ul>${ways.map(w => `<li>${esc(w).replace('?disable_km', '<code dir="ltr">?disable_km</code>')}</li>`).join('')}</ul>`); // the address part stays left to right (Arabic)
      add('sh-khead', esc(t('Kiosk-mode plugin')));
      add('sh-hint', esc(env.plugin && env.dashKiosk ? t('Installed, and this dashboard’s raw configuration has a kiosk_mode block: the plugin decides and these settings are ignored. Remove the block to use them.')
        : env.plugin ? t('Installed, but this dashboard’s raw configuration has no kiosk_mode block, so these settings apply. Add one there to let the plugin decide instead.')
        : t('Not needed: the card hides Home Assistant’s bars itself. If you install it and add a kiosk_mode block to this dashboard, that block decides instead.')));
      if (kMixed) add('sh-hint', esc(t('Some people have their own settings in the YAML: they are kept as written there.')));
      parts.access.appendChild(box);
      // no entity yet: one tap creates an on / off helper (switched on, so nothing changes) and picks it
      if (!KC.entity && this._hass?.user?.is_admin && this._hass.callWS) {
        const row = document.createElement('div'); row.className = 'sh-row'; row.style.marginTop = '6px';
        row.innerHTML = `<button class="sh-btn" data-kcreate><ha-icon icon="mdi:toggle-switch-outline"></ha-icon>${t('Create a Kiosk mode helper')}</button>`;
        const b = row.querySelector('button');
        b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            const r = await this._hass.callWS({ type: 'input_boolean/create', name: 'Kiosk mode', icon: 'mdi:fullscreen' });
            const id = `input_boolean.${r?.id || 'kiosk_mode'}`;
            try { await this._hass.callService('input_boolean', 'turn_on', { entity_id: id }); } catch (e) { /* it shows as off: turn it on in Modes */ }
            const K2 = kioskConfig(this._config.kiosk) || kioskConfig('non_admins');
            this._config.kiosk = kioskStore({ ...K2, entity: id, tile: true });
            this._emit(); this._render();
          } catch (e) {
            b.disabled = false;
            const n = row.querySelector('.sh-err') || row.appendChild(Object.assign(document.createElement('span'), { className: 'sh-hint sh-err' }));
            n.style.color = 'var(--error-color, #ef4444)'; n.textContent = t('The helper could not be created: {0}', e?.message || e);
          }
        });
        parts.access.appendChild(row);
        const h = document.createElement('div'); h.className = 'sh-hint'; h.textContent = t('Creates an on / off helper, switched on, and puts it in the Modes card for admins: kiosk mode then works only while it is on.');
        parts.access.appendChild(h);
      }
    }
    if (C.view_only != null) { const h = document.createElement('div'); h.className = 'sh-hint'; const nothing = !['view_lock_tabs', 'view_lock_cards', 'view_lock_entities'].some(k => arr(C[k]).length);
      h.textContent = (nothing ? t('Nothing is locked yet: they can control everything. Pick tabs, cards or devices to lock.') + ' ' : '') + t('Anything not locked can be controlled. Which rule wins: always allowed devices, then always locked devices, then locked cards, then locked tabs. The PIN unlocks the locked controls for a while.'); parts.access.appendChild(h); }
    if (C.view_only != null) { const h = document.createElement('div'); h.className = 'sh-hint'; h.textContent = t('View only locks the controls of this card only: those people can still control their devices from the Home Assistant app or another dashboard. The PIN is kept in the dashboard’s settings, which any signed-in user can read, so use it to keep little hands off, not as a password.'); parts.access.appendChild(h); }
    this._mNames(parts.names);
    if (!this.solo) this._repairsPanel(parts.advanced);
  }
  // Look: the settings in sections that fold, each with a line of what it is set to (open ones stay open across redraws).
  // Every section's form shares one `data` and one handler (`apply`): a change in one form is copied into `data` for its
  // own fields only, then the whole of `data` is applied, as one form did before. Returns each section's box, for what
  // the step adds under the fields (kiosk notes, names, repairs).
  _lookSections(body, all, data, apply, labels, { voMode, kOn, floors = [] }) {
    const C = this._config, open = (this._lookOpen ||= new Set(['general']));
    const sec = name => ({ title: 'general', weather: 'general', language: 'general', christmas: 'general', appearance: 'general', theme: 'general', height: 'general', room: 'general',
      start_tab: 'tabs', tab_labels: 'tabs', tab_badge: 'tabs', header_chips: 'tabs', hide_hint: 'advanced', smart_icons: 'advanced' })[name]
      || (/^(view_only|view_users|view_allow|view_lock|view_pin|kiosk)/.test(name) ? 'access' : /^roof_/.test(name) ? 'roof' : 'house');
    const own = x => (x.type === 'grid' ? x.schema.map(y => y.name) : [x.name]);
    const LANG = { '': 'Home Assistant’s language', en: 'English', fr: 'Français', ar: 'العربية' }, LOOK = { dark: 'Dark', light: 'Light', auto: 'Follows Home Assistant' };
    let renamed = Object.keys(C.names || {}).length; for (const r of this._rooms) renamed += Object.keys({ ...(r.light_names || {}), ...(r.names || {}) }).length;
    const tabName = (TAB_KEYS.find(x => x[0] === data.start_tab) || TAB_KEYS[0])[1];
    const SECS = [
      ['general', 'General', 'mdi:card-text-outline', [data.title || t('My Home'), t(LANG[data.language] || data.language), ...(this.solo ? [] : [t(LOOK[data.appearance] || 'Dark'), ...(data.theme === 'terracotta' ? [t('Terracotta')] : data.theme === 'winter' ? [t('Winter')] : data.theme === 'frieren' ? [t('Frieren')] : [])])]],
      ['tabs', 'Header & tab bar', 'mdi:tab', [t('Opens on {0}', t(tabName)), t('{0} header chips', arr(data.header_chips).length)]],
      ['house', '3D house', 'mdi:cube-outline', [data.type === 'gltf' ? t('3D file') : t('Walls {0} m', data.wall_height ?? 1.35), t('{0} view modes', arr(data.view_modes).length)]],
      ...(data.type === 'gltf' ? [] : [['roof', 'Roof & sloped ceilings', 'mdi:home-roof', data.roof_on ? [t('Ridge {0} m high', data.roof_height), t('Pitch {0}°', data.roof_pitch_a === data.roof_pitch_b ? data.roof_pitch_a : `${data.roof_pitch_a} / ${data.roof_pitch_b}`), t('{0} dormers', arr(data.roof_dormers).length)] : [t('Flat (no sloped ceilings)')]]]),
      ['access', 'Access', 'mdi:account-lock-outline', [t('View only: {0}', t(voMode ? 'On' : 'Off')), ...(voMode ? [[[data.view_lock_tabs, '{0} tabs locked'], [data.view_lock_cards, '{0} cards locked'], [data.view_lock_entities, '{0} devices locked']].filter(([l]) => arr(l).length).map(([l, w]) => t(w, arr(l).length))] : []).flat(), t('Kiosk mode: {0}', t(kOn ? 'On' : 'Off'))]],
      ['names', 'Names on this dashboard', 'mdi:rename-outline', [renamed ? t('{0} renamed', renamed) : t('No names yet.')]],
      ['advanced', 'Advanced', 'mdi:tune-variant', [this.solo ? t('Icons and tips') : t('Icons, tips and Home Assistant Repairs')]],
    ];
    const parts = {}, words = {};
    for (const [key, title, icon, sum] of SECS) {
      const schema = all.filter(x => sec(own(x)[0]) === key);
      const det = document.createElement('details'); det.className = 'sh-panel sh-sec'; det.dataset.sec = key; det.open = open.has(key);
      det.addEventListener('toggle', () => { if (this._lookQ) return; if (det.open) open.add(key); else open.delete(key); });
      det.innerHTML = `<summary><ha-icon icon="${icon}"></ha-icon><span><b>${esc(t(title))}</b><br><small>${esc(sum.join(' · '))}</small></span><ha-icon class="chev" icon="mdi:chevron-down"></ha-icon></summary><div class="sh-secb"></div>`;
      const box = det.querySelector('.sh-secb'); parts[key] = box;
      words[key] = [t(title), ...sum, ...schema.flatMap(own).map(n => t(labels[n] || n.replace(/_/g, ' '))), ...schema.flatMap(x => (x.seg || x.chips || []).map(o => t(o[1])))].join(' ').toLowerCase();
      // in order: each run of fields is one Home Assistant form, each choice with a few short options a row of buttons
      for (let i = 0; i < schema.length;) {
        const mine = x => x.seg || x.chips || x.matrix;
        if (mine(schema[i])) {
          const f = schema[i++], set = (k, v) => { data[k] = v; apply(data, false); this._render(); };
          box.appendChild(f.matrix ? this._startMatrix(data, floors, set) : f.chips ? this._chipRow(f, data, labels, v => set(f.name, v)) : this._segRow(f, data, labels, v => set(f.name, v)));
          continue;
        }
        const run = []; while (i < schema.length && !mine(schema[i])) run.push(schema[i++]);
        const names = run.flatMap(own);
        box.appendChild(this._form(run, data, (v, typing) => { for (const n of names) data[n] = v[n]; apply(data, typing); }, labels, true));
      }
      if (this.solo && key === 'tabs') continue; // Sweet Home 3D has no tabs
      body.appendChild(det);
    }
    // words for settings that only show once another is on (the PIN with View only, the kiosk options with Kiosk mode…)
    const MORE = { general: ['Title', 'Weather', 'Language', 'Appearance', 'Dark', 'Light', 'Christmas decorations'], tabs: ['Start tab', 'Tab bar labels', 'Tab counters', 'Header chips'],
      house: ['Wall height', 'Furniture', 'Fill the window', 'Zoom', 'Room labels', 'Fade', 'Start view', 'Start floor', 'Phones', 'Tablets', 'Computers', '3D file'], access: ['View only', 'PIN', 'Kiosk mode', 'Admins', 'People who only view', 'They can still control', 'Lock whole tabs', 'Lock whole cards', 'Always locked devices', 'Always allowed devices'],
      names: ['Rename'], advanced: ['Automatic icons', 'Hide the “tap a room” tip', ...(this.solo ? [] : ['Home Assistant Repairs', 'Spook'])] };
    for (const k in MORE) words[k] += ' ' + MORE[k].flatMap(w => [w, t(w)]).join(' ').toLowerCase();
    const none = document.createElement('div'); none.className = 'sh-hint'; none.hidden = true; none.textContent = t('No setting matches. Try another word.'); body.appendChild(none);
    // the search: shows the sections whose title, summary or settings match, opened
    this._searchBox(body, 'Find a setting: kiosk, PIN, wall height…', q => {
      this._lookQ = q;
      let any = false;
      body.querySelectorAll('details.sh-sec').forEach(d => { const m = !q || words[d.dataset.sec].includes(q); d.hidden = !m; d.open = q ? m : open.has(d.dataset.sec); any ||= m; });
      none.hidden = any;
    });
    return parts;
  }
  // a choice with a few short options as segmented buttons (Look): its label (and a line of help), then one button per
  // option, the picked one lit. `pick(value)` gets the option picked.
  _segRow(f, data, labels, pick) {
    const row = document.createElement('div'); row.className = 'sh-segrow'; row.dataset.seg = f.name;
    const cur = String(data[f.name] ?? f.seg[0][0]), label = t(labels[f.name] || f.name.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()));
    row.innerHTML = `<span class="l">${esc(label)}${f.help ? `<small>${esc(t(f.help))}</small>` : ''}</span><div class="sh-seg" role="radiogroup" aria-label="${esc(label)}">`
      + f.seg.map(([v, l]) => `<button type="button" role="radio" data-v="${esc(v)}" aria-checked="${v === cur}" class="${v === cur ? 'on' : ''}">${esc(t(l))}</button>`).join('') + '</div>';
    row.querySelectorAll('button').forEach(b => b.addEventListener('click', e => { e.preventDefault(); if (b.dataset.v !== cur) pick(b.dataset.v); }));
    return row;
  }
  // a choice of several (Look): toggle chips, the ones picked lit. `pick(list)` gets the values picked, in the options' order.
  _chipRow(f, data, labels, pick) {
    const row = document.createElement('div'); row.className = 'sh-segrow wide'; row.dataset.chips = f.name;
    const cur = arr(data[f.name]).map(String), label = t(labels[f.name] || f.name.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()));
    row.innerHTML = `<span class="l">${esc(label)}${f.help ? `<small>${esc(t(f.help))}</small>` : ''}</span><div class="sh-chips" role="group" aria-label="${esc(label)}">`
      + f.chips.map(([v, l]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${cur.includes(v)}" class="${cur.includes(v) ? 'on' : ''}">${esc(t(l))}</button>`).join('') + '</div>';
    row.querySelectorAll('button').forEach(b => b.addEventListener('click', e => {
      e.preventDefault(); const v = b.dataset.v, next = cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v];
      pick(f.chips.map(o => o[0]).filter(x => next.includes(x)));
    }));
    return row;
  }
  // Look → 3D house: where the 3D view starts, one row per kind of device: the view (buttons) and, with several floors,
  // the floor (a list). `set(key, value)` gets view_<device> / floor_<device>.
  _startMatrix(data, floors, set) {
    const box = document.createElement('div'); box.className = 'sh-startm';
    const DEV = [['phone', 'Phones', 'mdi:cellphone'], ['tablet', 'Tablets', 'mdi:tablet'], ['pc', 'Computers', 'mdi:monitor']], V = [['auto', 'Automatic'], ['top', 'Floor plan'], ['3d', '3D'], ['mine', 'My view']];
    const many = floors.length > 1, fl = [['auto', t('Ground floor')], ...floors.map(l => [String(l.level), l.name.startsWith('Floor ') ? t('Floor {0}', l.level) : l.name])];
    const words = m => { const l = m.floor != null ? floors.find(x => x.level === m.floor) : null; return [m.view === 'top' ? t('Floor plan') : '3D', l ? (l.name.startsWith('Floor ') ? t('Floor {0}', l.level) : l.name) : null, m.angle ? t('saved angle') : null].filter(Boolean).join(' · '); };
    box.innerHTML = `<div class="h">${esc(t('Start on'))}<small>${esc(t(many ? 'The view and the floor the 3D view opens on, on each kind of device' : 'The view the 3D view opens on, on each kind of device'))}</small></div>`
      + DEV.map(([d, n, ic]) => { const mine = data['view_' + d] === 'mine', mv = data['my_' + d];
        return `<div class="r"><span class="d"><ha-icon icon="${ic}"></ha-icon>${esc(t(n))}</span>`
        + `<div class="sh-seg" role="radiogroup" data-seg="view_${d}" aria-label="${esc(t('Start view on ' + { phone: 'phones', tablet: 'tablets', pc: 'computers' }[d]))}">`
        + V.map(([v, l]) => { const off = v === 'mine' && !mv; return `<button type="button" role="radio" data-v="${v}" aria-checked="${data['view_' + d] === v}" class="${data['view_' + d] === v ? 'on' : ''}${off ? ' off' : ''}"${off ? ` disabled title="${esc(t('Not saved yet: see below'))}"` : ''}>${esc(t(l))}</button>`; }).join('') + '</div>'
        + (many && !mine ? `<select data-floor="${d}" aria-label="${esc(t('Start floor'))}">${fl.map(([v, l]) => `<option value="${esc(v)}" ${String(data['floor_' + d]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : '')
        + (mine && mv ? `<div class="mv"><ha-icon icon="mdi:camera-outline"></ha-icon>${esc(words(mv))}</div>` : '') + '</div>'; }).join('');
    box.querySelectorAll('[data-seg] button').forEach(b => b.addEventListener('click', e => { e.preventDefault(); const k = b.parentNode.dataset.seg; if (!b.disabled && data[k] !== b.dataset.v) set(k, b.dataset.v); }));
    box.querySelectorAll('select[data-floor]').forEach(s => s.addEventListener('change', () => set('floor_' + s.dataset.floor, s.value)));
    return box;
  }
  // a search box at the top of a step: `run(q)` gets the lower-case text typed ('' when cleared); it is kept across redraws
  _searchBox(body, place, run) {
    const key = this._step, box = document.createElement('div'); box.className = 'sh-search';
    box.innerHTML = `<ha-icon icon="mdi:magnify"></ha-icon><input type="search" placeholder="${esc(t(place))}" aria-label="${esc(t(place))}">`;
    const inp = box.querySelector('input'); inp.value = (this._q ||= {})[key] || '';
    inp.addEventListener('input', () => { this._q[key] = inp.value; run(inp.value.trim().toLowerCase()); });
    body.prepend(box);
    const q = inp.value.trim().toLowerCase(); if (q) run(q); else run('');
  }

  // Names on this dashboard: every entity renamed here, in a room or on a panel. Home Assistant keeps its own names.
  _mNames(body) {
    const C = this._config, list = [];
    for (const [i, r] of this._rooms.entries()) for (const k of ['light_names', 'names']) for (const [id, v] of Object.entries(r[k] || {})) list.push([id, v, this._roomName(r, i)]);
    for (const [id, v] of Object.entries(C.names || {})) list.push([id, v, '']);
    if (this._newName && !list.some(x => x[0] === this._newName)) list.push([this._newName, '', '']);
    const box = document.createElement('div'); box.className = 'sh-ed';
    box.innerHTML = `<div class="sh-hint">${t('Renamed in a room popup, on a panel (pencil while editing) or here. They replace the entity name everywhere on this dashboard; Home Assistant keeps its own names. Clear a name to go back to the default.')}</div>
      ${list.map(([id, v, room]) => `<div class="sh-ent"><span class="nm">${esc(this._reg.name(id))}<small>${esc(id)}${room ? ' · ' + esc(room) : ''}</small></span><input data-nm="${esc(id)}" value="${esc(v)}" placeholder="${esc(this._reg.name(id))}" style="flex:1;min-width:140px;padding:6px;border-radius:8px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color);font:inherit"><button data-nmdel="${esc(id)}" class="del" title="${t('Default name')}"><ha-icon icon="mdi:close"></ha-icon></button></div>`).join('') || `<div class="sh-hint">${t('No names yet.')}</div>`}`;
    body.appendChild(box);
    const add = this._form([{ name: 'entity', selector: { entity: {} } }], {}, v => { if (v.entity) { this._newName = v.entity; this._render(); } }, { entity: 'Rename another entity' });
    box.appendChild(add);
    const set = (id, v) => {
      const holder = [this._config, ...this._rooms].find(h => h.names?.[id] != null || h.light_names?.[id] != null) || this._config;
      this._dropName(id, null);
      if (v && v !== this._reg.name(id)) (holder.names ||= {})[id] = v;
      if (this._newName === id) this._newName = null;
      this._emit(); this._render();
    };
    box.querySelectorAll('[data-nm]').forEach(i => i.addEventListener('change', () => set(i.dataset.nm, i.value.trim())));
    box.querySelectorAll('[data-nmdel]').forEach(b => b.addEventListener('click', () => set(b.dataset.nmdel, '')));
  }
}
if (!customElements.get('sweet-home-card-editor')) customElements.define('sweet-home-card-editor', SweetHomeCardEditor);
export { footprint, sizePiece, turnPiece, movePiece };
