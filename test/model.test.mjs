// Model tests: run with `node test/model.test.mjs` (part of `npm test`). No browser needed.
import assert from 'node:assert/strict';
import { zigbeeModel, zbStatus, zbSummary, zbSource, zbConfig, ieeeKey, z2mMap, zbRoute } from '../src/zigbee.js';
import { VIEW_MODES, CARD_ORDER, tankRate } from '../src/model.js';
import { calItems, calDue, eventColor, isWaste, dayOffset, calRange, onDay, dayLayout, monthWeeks, viewRange, viewStep, firstWeekday, eventData, todoSort, todoLate, calTab, ymd } from '../src/calendar.js';
import { configEntities, brokenEntities, repairsPlan, issueIdOf, issueOf, isEntityId, dashKey, similarEntity } from '../src/repairs.js';
import { CAR_MODELS, CAR_BODIES, carModel, carKind, guessModel, carFind, seatLevel, seatStep, levelWord, sinceCharge } from '../src/car.js';
import { carSide } from '../src/carart.js';
import { xmasMode, xmasOn, outerWalls, bulbsAlong, treeSpot, BULB_COLORS, garland, santaHat, wreath, holly, snowCorner, snowStrip, snowCap, cornerSprig, warmStrand, sideStrand, swag, hollyBadge, xmasCss, svgUrl } from '../src/christmas.js';
import { t, setLang, uiLang, isRTL, DICTS } from '../src/i18n.js';
import { tlEvents, tlStats, tlWindows, tlSpans, tlIsOff, tlIsPulse } from '../src/panels/timeline.js';
import { buildModel, roleOf, registry, roomWords, autoFurnitureConfig, furnEntities, floorLevels, roomOutline, polyRects, extraWalls, cleanConfig, lightRegions, lightPlaces, zonesClash, placesClash, placePts, FURN_TYPES } from '../src/model.js';
// is there a wall running beside the middle part of segment g (within 0.3 m, roughly its direction)?
const wallBeside = (walls, [x1, z1, x2, z2], lvl = 0) => { const gx = x2 - x1, gz = z2 - z1, gl = Math.hypot(gx, gz); return [0.4, 0.5, 0.6].some(f => { const px = x1 + gx * f, pz = z1 + gz * f; return walls.some(w => { if ((w[5] ?? 0) !== lvl) return false; const dx = w[2] - w[0], dz = w[3] - w[1], L = Math.hypot(dx, dz); if (!L || Math.abs(dx * gx + dz * gz) / (L * gl) < 0.5) return false; const t = Math.max(0, Math.min(1, ((px - w[0]) * dx + (pz - w[1]) * dz) / (L * L))); return Math.hypot(w[0] + t * dx - px, w[1] + t * dz - pz) < 0.2; }); }); };

let failed = 0;
const test = (name, fn) => { try { fn(); console.log('  ok  ', name); } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message); } };

const st = (state, attributes = {}) => ({ state, attributes });
const hass = {
  states: {
    'light.living': st('on'), 'light.bed': st('off'), 'light.office': st('on'),
    'sensor.living_temp': st('22', { device_class: 'temperature' }), 'cover.blinds': st('open', { current_position: 30 }),
    'switch.outlet': st('on', { device_class: 'outlet' }), 'switch.kettle': st('off'), 'binary_sensor.door': st('off', { device_class: 'door' }),
  },
  entities: {
    'light.living': { area_id: 'living' }, 'light.bed': { area_id: 'bed' }, 'light.office': { area_id: 'office' },
    'sensor.living_temp': { area_id: 'living' }, 'cover.blinds': { area_id: 'living' }, 'switch.outlet': { area_id: 'living' }, 'switch.kettle': { area_id: 'living' },
  },
  devices: {},
  areas: { living: { area_id: 'living', name: 'Living Room', floor_id: 'g' }, bed: { area_id: 'bed', name: 'Bedroom', floor_id: 'g' }, office: { area_id: 'office', name: 'Office', floor_id: 'up' }, stairs: { area_id: 'stairs', name: 'Stairs', floor_id: 'g' } },
  floors: { g: { floor_id: 'g', name: 'Ground', level: 0 }, up: { floor_id: 'up', name: 'Upstairs', level: 1 } },
};
hass.states['light.stairs'] = st('off'); hass.entities['light.stairs'] = { area_id: 'stairs' };

console.log('model');
test('roles by domain and device class', () => {
  const R = registry(hass);
  assert.equal(roleOf(R, 'light.living'), 'lights');
  assert.equal(roleOf(R, 'sensor.living_temp'), 'temperature');
  assert.equal(roleOf(R, 'switch.outlet'), 'plugs');
  assert.equal(roleOf(R, 'cover.blinds'), 'entities');
});
test('roof: shifted with the plan (a garage left of the house moves both)', () => {
  const m = buildModel({ house: { rooms: [{ name: 'Garage', rects: [[-10, 0, -1, 5]] }, { name: 'Attic', level: 1, rects: [[0, 0, 12, 9]] }],
    roof: { level: 1, ridge: 'x', at: 5, height: 4, pitch: 45, dormers: [[3, 0, 10, 3]], skylights: [[1, 6, 2, 7]] } } }, hass);
  const [R] = m.roofs;
  assert.equal(R.at, 5, 'the ridge runs along x: its z does not move');
  assert.deepEqual(R.dormers, [[13, 0, 20, 3]]); assert.deepEqual(R.skylights, [[11, 6, 12, 7]]);
});
test('HA floors become levels', () => {
  assert.deepEqual(floorLevels(registry(hass)), { g: 0, up: 1 });
  const m = buildModel({}, hass);
  assert.deepEqual(m.levels.map(l => [l.level, l.name]), [[0, 'Ground'], [1, 'Upstairs']]);
  assert.equal(m.rooms.find(r => r.id === 'office').level, 1);
  assert.ok(m.walls.some(w => w[5] === 1) && m.walls.some(w => w[5] === 0), 'walls on both floors');
});
test('blinds and plain switches of an area go under "Other"', () => {
  const m = buildModel({ house: { rooms: [{ area: 'living', rects: [[0, 0, 4, 4]] }] } }, hass);
  assert.deepEqual(m.rooms[0].entities.map(e => e.id).sort(), ['cover.blinds', 'switch.kettle']);
});
test('drawn rooms: a wall between rooms until a door is added; the door cuts it', () => {
  const rooms = [{ name: 'A', rects: [[0, 0, 4, 4]] }, { name: 'B', rects: [[4, 0, 8, 4]] }];
  const shared = m => m.walls.filter(w => w[0] === 4 && w[2] === 4).map(w => [w[1], w[3]]);
  assert.deepEqual(shared(buildModel({ house: { rooms } }, hass)), [[0, 4]], 'no automatic doorway');
  const m = buildModel({ house: { rooms, doors: [{ from: [4, 1], to: [4, 2] }] } }, hass);
  assert.equal(m.doors.length, 1, 'a door without a sensor is kept');
  assert.equal(m.doors[0].id, null);
  assert.deepEqual(shared(m), [[0, 1], [2, 4]], 'the door makes a gap');
  assert.deepEqual(shared(buildModel({ house: { rooms, doorways: 'auto' } }, hass)), [[0, 1.55], [2.45, 4]], 'doorways: auto still works');
});
test('a door a little off its wall snaps onto it and cuts the gap (also in your own walls)', () => {
  const rooms = [{ name: 'A', rects: [[0, 0, 4, 4]] }, { name: 'B', rects: [[4, 0, 8, 4]] }];
  const m = buildModel({ house: { rooms, doors: [{ from: [4.25, 1], to: [4.25, 2] }, { from: [5, 3.8], to: [6, 3.8] }] } }, hass);
  assert.deepEqual(m.doors.map(d => [d.x, d.z]), [[4, 1], [5, 4]], 'on the wall lines x = 4 and z = 4');
  assert.deepEqual(m.walls.filter(w => w[0] === 4 && w[2] === 4).map(w => [w[1], w[3]]), [[0, 1], [2, 4]]);
  assert.ok(!m.walls.some(w => w[1] === 4 && w[3] === 4 && Math.min(w[0], w[2]) < 6 && Math.max(w[0], w[2]) > 5), 'gap in the outer wall');
  const own = buildModel({ house: { rooms, walls: [[0, 0, 8, 0], [4, 0, 4, 4]], doors: [{ from: [4.1, 1], to: [4.1, 2] }] } }, hass);
  assert.deepEqual(own.walls.filter(w => w[0] === 4 && w[2] === 4).map(w => [w[1], w[3]]), [[0, 1], [2, 4]]);
});
test('stairs can climb the other way: reverse: true, or written from their top end (from past to along the climb)', () => {
  const st = (from, to, more = {}) => ({ type: 'stairs', from, to, ...more });
  const furniture = [st([1, 1], [3, 2]), st([3, 2], [1, 1]), st([1, 1], [3, 2], { reverse: true }), st([4, 3], [5, 1], { axis: 'z' }), st([5, 3], [4, 1]), st([3, 2], [1, 1], { reverse: true })];
  const m = buildModel({ house: { rooms: [{ name: 'Hall', rects: [[0, 0, 6, 4]], furniture }] } }, hass);
  const s = m.furniture.filter(f => f.type === 'stairs');
  assert.deepEqual(s.map(f => [f.x0, f.z0, f.x1, f.z1, f.reverse]), [[1, 1, 3, 2, false], [1, 1, 3, 2, true], [1, 1, 3, 2, true], [4, 1, 5, 3, true], [4, 1, 5, 3, true], [1, 1, 3, 2, false]]);
});
test('stairs follow the floors: up from the lowest, down from the top, both in between; a stairwell for a flight going down', () => {
  const rooms = [{ name: 'Stairs', rects: [[0, 0, 2, 4]] }, { name: 'Hall', stairs: true, level: 1, rects: [[0, 0, 2, 4]] }, { name: 'Loft', stairs: true, level: 2, rects: [[0, 0, 2, 4]] }];
  const m = buildModel({ house: { rooms } }, hass);
  const s = m.furniture.filter(f => f.type === 'stairs');
  assert.deepEqual(s.map(f => [f.room, f.level, f.mode, f.axis]), [['stairs', 0, 'up', 'z'], ['hall', 1, 'split', 'z'], ['loft', 2, 'down', 'z']]);
  assert.ok(s.every(f => f.rise * f.steps <= 1.35), 'within the wall height');
  const area = rs => rs.reduce((a, [x1, z1, x2, z2]) => a + (x2 - x1) * (z2 - z1), 0);
  assert.equal(m.rooms[0].floorRects, undefined, 'up: no hole');
  assert.ok(Math.abs(area(m.rooms[1].floorRects) - (8 - 0.92 * 3.84)) < 1e-6, 'both: a hole for the half that goes down');
  assert.ok(!m.rooms[2].floorRects.some(([x1, z1, x2, z2]) => x1 < 1 && x2 > 1 && z1 < 2 && z2 > 2), 'down: a hole for the whole flight');
  const chosen = buildModel({ house: { rooms: [{ name: 'Stairs', stairs: 'both', rects: [[0, 0, 2, 4]] }, { name: 'Hall', level: 1, rects: [[0, 0, 2, 4]] }] } }, hass);
  assert.equal(chosen.furniture.find(f => f.type === 'stairs').mode, 'split', 'a choice made by hand wins');
});
test('one floor (a flat): stairs go both ways unless set; stairs: false turns them off', () => {
  const m = buildModel({ house: { rooms: [{ name: 'Stairs', rects: [[0, 0, 2, 4]] }, { name: 'Hall', stairs: 'down', rects: [[2, 0, 4, 4]] }] } }, hass);
  assert.deepEqual(m.furniture.filter(f => f.type === 'stairs').map(f => f.mode), ['split', 'down']);
  assert.ok(m.rooms.every(r => r.floorRects), 'a stairwell in both');
  assert.equal(buildModel({ house: { auto_furniture: true, rooms: [{ name: 'Stairs', stairs: false, rects: [[0, 0, 2, 4]] }] } }, hass).furniture.filter(f => f.type === 'stairs').length, 0);
});
test('parking: asphalt floor, a car in the automatic set; cars and garden pieces keep their sensor', () => {
  const m = buildModel({ house: { auto_furniture: true, rooms: [{ name: 'Driveway', rects: [[0, 0, 3, 6]] }, { name: 'Garden', rects: [[3, 0, 9, 6]], furniture: [{ type: 'car', x: 1, z: 1, entity: 'binary_sensor.door', color: '#ff0000' }, { type: 'sprinkler', x: 5, z: 3, entity: 'switch.kettle' }] }] } }, hass);
  assert.equal(m.rooms[0].floor, 'asphalt'); assert.ok(m.rooms[0].outdoor);
  assert.equal(m.furniture.find(f => f.room === 'driveway').type, 'car');
  const car = m.furniture.find(f => f.type === 'car' && f.room === 'garden');
  assert.deepEqual([car.entities, car.color], [['binary_sensor.door'], 0xff0000]);
});
test('room lights: they stay in their room behind a wall, reach the next room through a door, an opening or a glass wall', () => {
  const rooms = [{ name: 'A', rects: [[0, 0, 4, 4]] }, { name: 'B', rects: [[4, 0, 8, 4]] }];
  const at = (m, id, x, z) => lightRegions(m.rooms, m.walls, m.doors)[id].filter(g => x > g.clip[0] && x < g.clip[2] && z > g.clip[1] && z < g.clip[3]);
  const id = (m, n) => m.rooms.find(r => r.name === n).id;
  let m = buildModel({ house: { rooms } }, hass);
  assert.equal(at(m, id(m, 'A'), 2, 2).length, 1, 'its own room');
  assert.equal(at(m, id(m, 'A'), 5, 2).length, 0, 'not through the wall');
  assert.equal(at(m, id(m, 'A'), -1, 2).length, 0, 'not outside through the outer wall');
  m = buildModel({ house: { rooms, doors: [{ from: [4, 1], to: [4, 2] }] } }, hass);
  let g = at(m, id(m, 'A'), 5, 1.5); assert.equal(g.length, 1, 'through the door'); assert.equal(g[0].door, 0, '…as far as the door is open');
  assert.deepEqual(g[0].core.map(v => +v.toFixed(2)), [4, 1, 4, 2], 'it fades from the doorway');
  assert.equal(at(m, id(m, 'A'), 9, 1.5).length, 0, 'only as far as the next room goes');
  m = buildModel({ house: { rooms, openings: [[4, 1, 4, 3]] } }, hass);
  assert.equal(at(m, id(m, 'B'), 3, 2)[0]?.door, -1, 'through an opening (always)');
  m = buildModel({ house: { rooms, open_plan: [[id(m, 'A'), id(m, 'B')]] } }, hass);
  assert.equal(at(m, id(m, 'A'), 6, 2)[0]?.door, -1, 'open plan: no wall between');
  const glass = buildModel({ house: { rooms: [{ name: 'A', rects: [[0, 0, 8, 4]] }], walls: [{ from: [4, 0], to: [4, 4], type: 'glass' }] } }, hass);
  assert.equal(at(glass, glass.rooms[0].id, 6, 2).length, 1, 'one room with a glass wall: still all lit');
  // a gap to the outside spills outdoors, but never onto another room standing there
  const out = buildModel({ house: { rooms: [{ name: 'A', rects: [[0, 0, 4, 4]] }, { name: 'B', rects: [[4, 0, 8, 3]] }], openings: [[4, 3, 4, 4]] } }, hass);
  const oa = id(out, 'A');
  assert.ok(at(out, oa, 5, 3.5).length >= 1, 'outside the opening');
  assert.equal(at(out, oa, 5, 2).length, 0, 'not into room B beside it');
});
test('an L made of two rectangles has no wall inside; a floor with no windows of its own keeps all its walls', () => {
  const l = buildModel({ house: { rooms: [{ name: 'L', rects: [[0, 0, 4, 2], [0, 2, 2, 4]] }] } }, hass);
  assert.ok(!l.walls.some(w => w[1] === 2 && w[3] === 2 && Math.min(w[0], w[2]) < 2), 'no wall across the L');
  const m = buildModel({ house: { windows: [[0, 0, 1, 0, 1]], rooms: [{ name: 'A', rects: [[0, 0, 4, 4]] }, { name: 'B', level: 1, rects: [[0, 0, 4, 4]] }] } }, hass);
  assert.equal(m.walls.filter(w => w[5] === 0 && w[0] === w[2]).length, 2, 'both side walls on the ground floor');
});
test('windows: a 6th item sets the bottom of the glass (sill); without it the window keeps the usual sill', () => {
  const m = buildModel({ house: { windows: [[1, 0, 3, 0, 0, 0.3], [1, 4, 3, 4], [0, 1, 0, 3, 0, 0]], rooms: [{ name: 'A', rects: [[0, 0, 4, 4]] }] } }, hass);
  const win = z => m.walls.find(w => w[4] === 'win' && w[1] === z && w[3] === z), side = m.walls.find(w => w[4] === 'win' && w[0] === 0 && w[2] === 0);
  assert.equal(win(0)?.[5], 0, 'the level stays the 6th item of the wall');
  assert.equal(win(0)?.[6]?.sill, 0.3, 'sill 0.3');
  assert.ok(win(4) && win(4)[6]?.sill == null, 'no sill given: none set (drawn at the usual 0.75 m)');
  assert.equal(side?.[6]?.sill, 0, 'sill 0: a floor-length window');
});
test('windows: a 7th item sets the top of the glass, so a window can end below the top of the wall (a lintel above it)', () => {
  const m = buildModel({ house: { wall_height: 2.4, windows: [[1, 0, 3, 0, 0, 1.0, 2.0], [1, 4, 3, 4, 0, null, 1.9], [0, 1, 0, 3, 0, 0, 0.05]], rooms: [{ name: 'A', rects: [[0, 0, 4, 4]] }] } }, hass);
  const win = z => m.walls.find(w => w[4] === 'win' && w[1] === z && w[3] === z), side = m.walls.find(w => w[4] === 'win' && w[0] === 0 && w[2] === 0);
  assert.deepEqual(win(0)?.[6], { sill: 1, top: 2 }, 'a small window: from 1.0 m to 2.0 m');
  assert.deepEqual(win(4)?.[6], { top: 1.9 }, 'only a top: the usual sill');
  assert.deepEqual(side?.[6], { sill: 0, top: 0.1 }, 'a top below the sill is lifted to just above it');
  assert.equal(win(0)?.[5], 0, 'the level stays the 6th item');
});
test('outlines: L, slanted and bent edges make walls in any direction; shared edges become one wall', () => {
  const L = [[0, 0], [6, 0], [6, 3], [3, 3], [3, 5], [0, 5]];
  assert.deepEqual(polyRects(L), [[0, 0, 6, 3], [0, 3, 3, 5]], 'an L is two rectangles');
  const m = buildModel({ house: { windows: 'none', rooms: [{ name: 'Living', points: L }, { name: 'Bay', points: [[3, 3], [6, 3], [6, 5], [4, 6], [3, 5]] }] } }, hass);
  assert.equal(m.rooms[0].poly.length, 6);
  const shared = m.walls.filter(w => w[1] === 3 && w[3] === 3 && w[0] >= 3 - 1e-6);
  assert.equal(shared.length, 1, 'one wall between the two rooms');
  assert.ok(m.walls.some(w => Math.abs((w[3] - w[1]) / (w[2] - w[0])) === 0.5), 'a slanted wall');
  const arc = roomOutline({ points: [[0, 0, 1], [4, 0], [4, 4], [0, 4]] });
  assert.ok(arc.length > 8, 'a bent edge is cut into pieces');
  assert.ok(arc.some(([x, z]) => Math.abs(x - 2) < 0.2 && Math.abs(z + 1) < 0.05), 'its middle bows 1 m out of the room');
  const bowed = buildModel({ house: { windows: 'none', rooms: [{ name: 'Round', points: [[0, 0, 1], [4, 0], [4, 4], [0, 4]] }] } }, hass);
  assert.ok(bowed.walls.length > 8);
  assert.equal(bowed.rooms[0].rects.length > 1, true);
});
test('separate walls (full, half, glass, bent) stand on their own and doors cut them', () => {
  const m = buildModel({ house: { windows: 'none', rooms: [{ name: 'A', rects: [[0, 0, 8, 6]] }], extra_walls: [{ from: [4, 0], to: [4, 4] }, { from: [1, 5], to: [3, 5], type: 'half', height: 0.9 }, [6, 1, 7, 2], { from: [5, 4], to: [7, 4], bow: 0.6, type: 'glass' }], doors: [{ from: [4, 1], to: [4, 2] }] } }, hass);
  const ex = m.walls.filter(w => w[6]);
  assert.deepEqual(ex.filter(w => w[0] === 4 && w[2] === 4).map(w => [w[1], w[3]]), [[0, 1], [2, 4]], 'the door cuts the separate wall');
  assert.deepEqual(ex.find(w => w[4] === 'half').slice(0, 4), [1, 5, 3, 5]); assert.equal(ex.find(w => w[4] === 'half')[6].h, 0.9);
  assert.ok(ex.some(w => w[0] === 6 && w[3] === 2), 'a slanted one from a plain list');
  assert.ok(ex.filter(w => w[4] === 'glass').length > 3, 'a bent glass wall');
});
test('a door on a slanted wall snaps onto it and cuts it', () => {
  const m = buildModel({ house: { windows: 'none', rooms: [{ name: 'A', points: [[0, 0], [6, 0], [6, 3], [3, 6], [0, 6]] }], doors: [{ from: [5.4, 3.7], to: [4.7, 4.4] }] } }, hass);
  const d = m.doors[0];
  assert.equal(d.axis, 'a');
  assert.ok(Math.abs(d.x + d.z - 9) < 1e-3, 'on the line x + z = 9');
  const diag = m.walls.filter(w => w[0] !== w[2] && w[1] !== w[3]);
  assert.equal(diag.length, 2, 'the slanted wall has a gap');
});
test('locks: a padlock, or what they lock when kind / icon is given', () => {
  const h = { ...hass, states: { ...hass.states, 'lock.front': st('locked', { friendly_name: 'Front Door' }), 'lock.x': st('locked', { friendly_name: 'Thing' }) } };
  const m = buildModel({ panels: { security: { locks: ['lock.front', 'lock.x', { entity: 'lock.x', kind: 'gate' }, { entity: 'lock.x', icon: 'mdi:star' }] } } }, h);
  assert.deepEqual(m.E.locks.map(l => [l.kind, l.icon]), [['door', null], ['padlock', null], ['gate', 'mdi:gate'], ['padlock', 'mdi:star']], 'a padlock unless kind / icon is given');
});
test('open passages on every kind of wall: inner, outer, outdoor railings, slanted, curved, separate (straight and bent)', () => {
  const rooms = [{ name: 'Living', rects: [[0, 0, 6, 5]] }, { name: 'Balcony', outdoor: true, rects: [[6, 0, 9, 5]] }, { name: 'Bed', points: [[0, 5], [6, 5], [6, 9, 1], [0, 9]] }, { name: 'Den', points: [[9, 0], [12, 0], [12, 3], [10, 5], [9, 5]] }, { name: 'Garden', rects: [[0, 10, 12, 14]] }, { name: 'Up', level: 1, points: [[0, 0, -0.8], [4, 0], [4, 4], [0, 4]] }];
  const extra = [{ from: [0.5, 12], to: [3, 12] }, { from: [4, 12], to: [8, 12], bow: 0.5 }];
  // the chord between two points of an arc: the arc of a bent edge a→b with `bow` at fractions f0, f1 (as the editor draws it)
  // a point of the arc of a bent edge (outline from corner a to corner b) or of a bent separate wall, f from 0 to 1
  const arcOf = (pts, a, b) => { const o = roomOutline({ points: pts }), i = o.findIndex(p => p[0] === a[0] && p[1] === a[1]), j = o.findIndex(p => p[0] === b[0] && p[1] === b[1]); return j > i ? o.slice(i, j + 1) : [...o.slice(i), ...o.slice(0, j + 1)]; };
  const bed = arcOf([[0, 5], [6, 5], [6, 9, 1], [0, 9]], [6, 9], [0, 9]), sep = extraWalls([extra[1]]).map(w => [w[0], w[1]]).concat([[8, 12]]);
  const at = (arc, f) => arc[Math.round(f * (arc.length - 1))];
  const cases = {
    'outer wall': [2, 0, 3, 0], 'between a room and a balcony': [6, 1, 6, 2], 'balcony railing': [7, 5, 8, 5], 'balcony outer railing': [7, 0, 8, 0],
    'garden edge (outdoor)': [2, 14, 4, 14], 'slanted wall': [11.6, 3.4, 10.9, 4.1], 'separate wall': [1, 12, 2, 12],
    'curved room wall': [...at(bed, 0.35), ...at(bed, 0.6)],
    'bent separate wall': [...at(sep, 0.3), ...at(sep, 0.55)],
  };
  for (const [name, op] of Object.entries(cases)) {
    const cfg = lv => ({ house: { windows: 'none', rooms, extra_walls: extra, openings: [[...op, ...(lv ? [lv] : [])]] } });
    const before = buildModel({ house: { windows: 'none', rooms, extra_walls: extra } }, hass), m = buildModel(cfg(0), hass);
    const ox = m.rooms.find(r => r.id === 'living').rects[0][0], oz = m.rooms.find(r => r.id === 'living').rects[0][1], g = [op[0] + ox, op[1] + oz, op[2] + ox, op[3] + oz];
    assert.ok(wallBeside(before.walls, g), `${name}: there is a wall before`);
    assert.ok(!wallBeside(m.walls, g), `${name}: the passage opens it`);
  }
  const upArc = arcOf([[0, 0, -0.8], [4, 0], [4, 4], [0, 4]], [0, 0], [4, 0]), up = [...at(upArc, 0.3), ...at(upArc, 0.6)];
  const m1 = buildModel({ house: { windows: 'none', rooms, openings: [[...up, 1]] } }, hass), sh = m1.rooms.find(r => r.id === 'up').poly.reduce((a, p) => [Math.min(a[0], p[0]), Math.min(a[1], p[1])], [1e9, 1e9]);
  const o1 = roomOutline({ points: [[0, 0, -0.8], [4, 0], [4, 4], [0, 4]] }).reduce((a, p) => [Math.min(a[0], p[0]), Math.min(a[1], p[1])], [1e9, 1e9]);
  const g1 = [up[0] - o1[0] + sh[0], up[1] - o1[1] + sh[1], up[2] - o1[0] + sh[0], up[3] - o1[1] + sh[1]];
  assert.ok(!wallBeside(m1.walls, g1, 1), 'a curved wall upstairs opens on its own floor');
});
test('a config with broken values: what can be used is kept, the rest left out, nothing throws', () => {
  const junk = { names: 'oops', panels: { security: 'yes', water: { pumps: [null, 'switch.p'] } }, house: { rooms: [null, 'x', { name: 'A', rects: [['a', 1, 2, 3], [0, 0, 4, 4]], furniture: [null, 'lamp', { type: 'lamp', x: 1, z: 1 }], lights: [null, 42, 'light.living'] }, { name: 'B', level: 'two', points: [[5, 0], ['x', 1], [9, 0], [9, 4]] }],
    doors: [null, { to: [1, 1] }, { from: [4, 1], to: [4, 2] }], lock_badges: [{ lock: 'lock.x' }, { lock: 'lock.y', x: 1, z: 1 }], openings: [[1, 2], 'x', [0, 0, 1, 0]], extra_walls: [null, { from: [1, 1] }, [1, 1, 2, 2]] } };
  const c = cleanConfig(junk);
  assert.equal(c.names, undefined); assert.equal(c.panels.security, undefined); assert.deepEqual(c.panels.water.pumps, ['switch.p']);
  assert.deepEqual(c.house.rooms.map(r => r.name), ['A', 'B']); assert.deepEqual(c.house.rooms[0].rects, [[0, 0, 4, 4]]); assert.equal(c.house.rooms[0].furniture.length, 1); assert.deepEqual(c.house.rooms[0].lights, ['light.living']);
  assert.equal(c.house.rooms[1].level, undefined); assert.equal(c.house.rooms[1].points.length, 3);
  assert.equal(c.house.doors.length, 1); assert.equal(c.house.lock_badges.length, 1); assert.deepEqual(c.house.openings, [[0, 0, 1, 0]]); assert.equal(c.house.extra_walls.length, 1);
  const m = buildModel(junk, hass);
  assert.equal(m.rooms.length, 2); assert.equal(m.doors.length, 1);
});
test('areas without devices still become rooms (a new home), and Security off hides its cameras', () => {
  const h = { ...hass, states: { 'camera.porch': st('idle') }, entities: {} };
  assert.equal(buildModel({}, h).rooms.length, 4, 'every area while none has devices');
  assert.equal(buildModel({}, hass).rooms.length, 4, 'with devices: the areas that have them');
  assert.equal(buildModel({ panels: { security: false } }, h).E.cameras.length, 0);
  assert.equal(buildModel({}, h).E.cameras.length, 1);
});
test('a panel with several fields: pick any and only what you picked shows; pick none and all are found', () => {
  const h = { ...hass, states: { ...hass.states, 'lock.a': st('locked'), 'camera.c': st('idle'), 'alarm_control_panel.h': st('disarmed'), 'valve.v': st('closed'), 'media_player.tv': st('off', { device_class: 'tv' }) } };
  const auto = buildModel({}, h).E;
  assert.ok(auto.locks.length && auto.cameras.length && auto.alarm && auto.doors.length && auto.irrigation.valves.length && auto.media.tv, 'nothing picked: all found');
  const own = buildModel({ panels: { security: { cameras: ['camera.c'] }, irrigation: { interval: 'input_select.x' }, media: { speakers: ['media_player.x'] } } }, h).E;
  assert.deepEqual([own.locks.length, own.doors.length, own.alarm, own.cameras.length, own.irrigation.valves.length, own.media.tv], [0, 0, null, 1, 0, null]);
  assert.ok(buildModel({ panels: { security: { gate: { relay: 'switch.g' } } } }, h).E.locks.length, 'the older gate alone still finds the rest');
});
test('two rooms on the same area (or with the same name) still get their own ids', () => {
  const m = buildModel({ house: { rooms: [{ area: 'living', rects: [[0, 0, 4, 4]] }, { area: 'living', name: 'Living room corridor', rects: [[4, 0, 6, 4]] }, { name: 'Hall', rects: [[0, 4, 4, 6]] }, { name: 'Hall', rects: [[4, 4, 6, 6]] }] } }, hass);
  assert.deepEqual(m.rooms.map(r => r.id), ['living', 'living_2', 'hall', 'hall_2']);
});
test('two sofas overlapping at a right angle become one L-shaped sofa', () => {
  const m = buildModel({ house: { windows: 'none', rooms: [{ name: 'Lounge', rects: [[0, 0, 6, 5]], furniture: [{ type: 'sofa', from: [0.2, 0.2], to: [3.2, 1.1], back: 'n' }, { type: 'sofa', from: [0.2, 0.2], to: [1.1, 3], back: 'w' }, { type: 'sofa', from: [4, 3], to: [5.8, 3.9], back: 's' }] }] } }, hass);
  const [A, B, C] = m.furniture.filter(f => f.type === 'sofa');
  assert.deepEqual([A.arms, A.cornerBack, B.arms, B.z0, B.z1], ['end', 'start', 'end', 1.1, 3], 'A keeps the corner, B starts at its edge, no arms at the joint');
  assert.equal(C.arms, undefined, 'a sofa on its own keeps both arms');
  // a sofa along the top that runs past the side sofa ends at its outer edge; one that stops inside it reaches it
  for (const [topTo, sideFrom, sideTo] of [[[5.6, 1.05], [4.5, 0.15], [5.4, 3.6]], [[5.0, 1.05], [4.5, 0.15], [5.4, 3.6]]]) {
    const m2 = buildModel({ house: { windows: 'none', rooms: [{ name: 'Lounge', rects: [[0, 0, 6, 5]], furniture: [{ type: 'sofa', from: [0.8, 0.15], to: topTo, back: 'n' }, { type: 'sofa', from: sideFrom, to: sideTo, back: 'e' }] }] } }, hass);
    const [T, S] = m2.furniture.filter(f => f.type === 'sofa');
    assert.deepEqual([T.x0, T.x1, T.cornerBack, S.z0, S.x1], [0.8, 5.4, 'end', 1.05, 5.4], `top to ${topTo[0]}: a square corner`);
  }
});
test('two counters overlapping at a right angle become one corner counter (tops of another height stay apart)', () => {
  const m = buildModel({ house: { windows: 'none', rooms: [{ name: 'Kitchen', rects: [[0, 0, 6, 5]], furniture: [
    { type: 'block', from: [0.1, 0.1], to: [3, 0.7], h: 0.9 }, { type: 'block', from: [0.1, 0.1], to: [0.7, 3], h: 0.9 }, { type: 'block', from: [0.1, 0.1], to: [3, 0.7], h: 0.05, y: 0.9 }] }] } }, hass);
  const [A, B, top] = m.furniture.filter(f => f.type === 'block');
  assert.deepEqual([A.x0, A.x1, A.z0, A.z1], [0.1, 3, 0.1, 0.7], 'the one along x keeps the corner');
  assert.deepEqual([B.z0, B.z1], [0.7, 3], 'the other starts at its edge');
  assert.deepEqual([top.z0, top.z1], [0.1, 0.7], 'a top at another height is left as it is');
});
test('furniture keeps its place in the config and its entities', () => {
  const m = buildModel({ house: { rooms: [{ name: 'A', rects: [[0, 0, 4, 4]], furniture: [{ type: 'lamp', x: 1, z: 1, entity: 'light.living' }, { type: 'bed', x: 2, z: 2, entities: ['light.bed', 'light.living'] }] }] } }, hass);
  assert.deepEqual(m.furniture.map(f => f.src), [{ room: 0, i: 0 }, { room: 0, i: 1 }]);
  assert.deepEqual(m.furniture[1].entities, ['light.bed', 'light.living']);
  assert.deepEqual(furnEntities({ type: 'charger', plug: 'switch.outlet' }), ['switch.outlet']);
});
test('suggested furniture is written like YAML', () => {
  const f = autoFurnitureConfig({ name: 'Living room', rects: [[0, 0, 6, 5]] });
  assert.ok(f.length > 3);
  assert.ok(f.every(p => !('x0' in p) && !('room' in p)));
  assert.match(f.find(p => p.type === 'sofa').color, /^#[0-9a-f]{6}$/);
});

test('automatic bedrooms get bedside tables next to the bed', () => {
  const big = autoFurnitureConfig({ name: 'Master bedroom', rects: [[0, 0, 5, 4]] }), small = autoFurnitureConfig({ name: 'Kids room', rects: [[0, 0, 3, 3]] });
  const ns = big.filter(p => p.type === 'nightstand'), bed = big.find(p => p.type === 'bed');
  assert.equal(ns.length, 2);
  for (const n of ns) { assert.ok(Math.abs(Math.abs(n.x - bed.x) - (bed.width / 2 + 0.3)) < 0.02); assert.ok(n.z > bed.z); }
  assert.equal(small.filter(p => p.type === 'nightstand').length, 1);
});

test('a plug\'s power sensor is found without being picked', () => {
  const S = (u, dcl) => st('5', { unit_of_measurement: u, ...(dcl ? { device_class: dcl } : {}) });
  const R = registry({ states: { 'switch.a': st('on'), 'sensor.a_energy': S('kWh', 'energy'), 'sensor.a_power': S('W', 'power'),
      'switch.b': st('on'), 'sensor.b_today': S('kWh'), 'sensor.b_load': S('W'),
      'switch.c': st('on'), 'sensor.c_power': S('W'), 'switch.d': st('on'), 'sensor.d_voltage': S('V', 'voltage') },
    entities: { 'switch.a': { device_id: 'A' }, 'sensor.a_energy': { device_id: 'A' }, 'sensor.a_power': { device_id: 'A', entity_category: 'diagnostic' },
      'switch.b': { device_id: 'B' }, 'sensor.b_today': { device_id: 'B' }, 'sensor.b_load': { device_id: 'B' }, 'switch.d': { device_id: 'D' }, 'sensor.d_voltage': { device_id: 'D' } } });
  assert.equal(R.powerOf('switch.a'), 'sensor.a_power'); // device class power, even as a diagnostic entity
  assert.equal(R.powerOf('switch.b'), 'sensor.b_load'); // no device class: a W unit
  assert.equal(R.powerOf('switch.c'), 'sensor.c_power'); // no device: named after the plug
  assert.equal(R.powerOf('switch.d'), null); // nothing that reads power
});

test('an AC piece replaces the room\'s automatic unit and works with its climate entity', () => {
  const h = { ...hass, states: { ...hass.states, 'climate.bed': st('cool') }, entities: { ...hass.entities, 'climate.bed': { area_id: 'bed' } } };
  const auto = buildModel({ house: { rooms: [{ area: 'bed', rects: [[0, 0, 4, 4]] }] } }, h);
  assert.ok(auto.rooms[0].ac);
  const m = buildModel({ house: { rooms: [{ area: 'bed', rects: [[0, 0, 4, 4]], furniture: [{ type: 'ac', x: 0.2, z: 2, facing: 'e' }] }] } }, h);
  assert.equal(m.rooms[0].ac, undefined);
  assert.deepEqual(m.furniture.find(f => f.type === 'ac').entities, ['climate.bed']);
});

test('automatic bathrooms get a toilet, a sink and a bathtub or shower; laundries a washing machine', () => {
  const T = c => autoFurnitureConfig(c).map(p => p.type);
  assert.deepEqual(T({ name: 'Bathroom', rects: [[0, 0, 2.6, 2.6]] }).sort(), ['bathtub', 'sink', 'toilet']);
  assert.deepEqual(T({ name: 'Guest WC', rects: [[0, 0, 1.6, 2.2]] }).sort(), ['shower', 'sink', 'toilet']);
  assert.ok(T({ name: 'Laundry', rects: [[0, 0, 2, 2]] }).includes('washer'));
  // nothing sticks out of a small bathroom
  for (const p of autoFurnitureConfig({ name: 'Bathroom', rects: [[0, 0, 1.6, 2.2]] })) assert.ok(p.x - p.w / 2 >= 0 && p.x + p.w / 2 <= 1.6 && p.z - p.d / 2 >= 0 && p.z + p.d / 2 <= 2.2, p.type);
});

test('the automatic AC of an outline room hangs on its top wall, not mid-room', () => {
  const h = { ...hass, states: { ...hass.states, 'climate.bed': st('cool') }, entities: { ...hass.entities, 'climate.bed': { area_id: 'bed' } } };
  const m = buildModel({ house: { rooms: [{ area: 'bed', points: [[0, 0], [6, 0], [6, 4], [1.2, 4], [0, 2.8, 0.7]] }] } }, h);
  const r = m.rooms[0], top = Math.min(...r.rects.map(q => q[1]));
  assert.ok(Math.abs(r.ac.z - (top + 0.14)) < 1e-6, JSON.stringify(r.ac));
});

test('smart plugs: outlets, switches with a power sensor or named like a plug / charger; added ones move to Plugs', () => {
  const h = { states: { 'switch.phone_charger': st('on', { friendly_name: 'Phone Charger' }), 'switch.lamp': st('off', { friendly_name: 'Lamp' }), 'sensor.lamp_power': st('3', { unit_of_measurement: 'W' }),
      'switch.dnd': st('off', { friendly_name: 'Do not disturb' }), 'switch.socket': st('on', { device_class: 'outlet' }) },
    entities: { 'switch.phone_charger': { area_id: 'bed' }, 'switch.lamp': { area_id: 'bed', device_id: 'L' }, 'sensor.lamp_power': { device_id: 'L' }, 'switch.dnd': { area_id: 'bed' }, 'switch.socket': { area_id: 'bed' } },
    areas: { bed: { area_id: 'bed', name: 'Bedroom' } }, devices: {}, floors: {} };
  const r = buildModel({ house: { rooms: [{ area: 'bed', rects: [[0, 0, 4, 4]] }] } }, h).rooms[0];
  assert.deepEqual(r.plugs.map(p => p.id).sort(), ['switch.lamp', 'switch.phone_charger', 'switch.socket']);
  assert.equal(r.plugs.find(p => p.id === 'switch.phone_charger').icon, 'mdi:cellphone-charging');
  assert.deepEqual(r.entities.map(e => e.id), ['switch.dnd']);
  // picked by hand under the room's entities: still shown with its plugs
  const r2 = buildModel({ house: { rooms: [{ area: 'bed', rects: [[0, 0, 4, 4]], plugs: [], entities: ['switch.phone_charger', 'switch.dnd'] }] } }, h).rooms[0];
  assert.deepEqual([r2.plugs.map(p => p.id), r2.entities.map(e => e.id)], [['switch.phone_charger'], ['switch.dnd']]);
});

test('room icons: a bathroom or laundry room is not a bedroom', () => {
  const ic = n => buildModel({ house: { rooms: [{ name: n, rects: [[0, 0, 3, 3]] }] } }, hass).rooms[0].icon;
  assert.deepEqual(['Bathroom', 'Laundry room', 'Master bedroom', 'Guest room', 'Storage room'].map(ic), ['mdi:shower', 'mdi:washing-machine', 'mdi:bed', 'mdi:bed', 'mdi:archive']);
});

test('French room names: the same icon, floor, outdoor and furniture as the English names', () => {
  const names = ['Séjour', 'Cuisine', 'Salle à manger', 'Salle de bain', 'Chambre parentale', 'Bureau', 'Allée', 'Jardin', 'Terrasse', 'Couloir', 'Escalier', 'Buanderie', 'Cave', 'Extérieur'];
  const m = buildModel({ house: { auto_furniture: true, rooms: names.map((name, i) => ({ name, rects: [[i * 5, 0, i * 5 + 4, 3.5]] })) } }, hass);
  const by = Object.fromEntries(names.map((n, i) => [n, m.rooms[i]])), has = (n, type) => m.furniture.some(f => f.room === by[n].id && f.type === type);
  assert.deepEqual(names.map(n => by[n].icon), ['mdi:sofa', 'mdi:countertop', 'mdi:table-chair', 'mdi:shower', 'mdi:bed', 'mdi:desk', 'mdi:car', 'mdi:flower', 'mdi:flower', 'mdi:door-open', 'mdi:stairs', 'mdi:washing-machine', 'mdi:archive', 'mdi:flower']);
  assert.deepEqual(names.map(n => by[n].floor), ['wood', 'tile', 'wood', 'tile', 'carpet', 'wood', 'asphalt', 'stone', 'stone', 'marble', 'marble', 'tile', 'marble', 'stone']);
  assert.deepEqual(names.filter(n => by[n].outdoor), ['Allée', 'Jardin', 'Terrasse', 'Extérieur']);
  for (const [n, type] of [['Séjour', 'sofa'], ['Cuisine', 'table'], ['Salle à manger', 'chair'], ['Salle de bain', 'toilet'], ['Bureau', 'chair'], ['Allée', 'car'], ['Jardin', 'tree'], ['Terrasse', 'plant'], ['Escalier', 'stairs'], ['Buanderie', 'washer']]) assert.ok(has(n, type), `${n}: ${type}`);
  assert.equal(m.furniture.find(f => f.room === by['Chambre parentale'].id && f.type === 'bed').width, 1.8, 'a double bed in the master bedroom');
});

test('French room names: accents, case and apostrophes do not matter; short words only match whole words', () => {
  const ic = n => buildModel({ house: { rooms: [{ name: n, rects: [[0, 0, 3, 3]] }] } }, hass).rooms[0];
  assert.deepEqual(['Entree', 'ENTRÉE', 'Salle d\'eau', 'Salle d’eau', 'Chambre d’amis', 'Grenier', 'Débarras'].map(n => ic(n).icon), ['mdi:door-open', 'mdi:door-open', 'mdi:shower', 'mdi:shower', 'mdi:bed', 'mdi:archive', 'mdi:archive']);
  assert.ok(ic('Cour').outdoor, 'a yard'); assert.ok(!ic('Couloir').outdoor, 'a corridor is no yard');
  assert.equal(ic('Cavelier').icon, 'mdi:home-outline', 'a name that only starts like a room word');
  assert.equal(ic('Stairs').floor, 'marble', 'English names unchanged');
});

test('Arabic room names: the same icon, floor, outdoor and furniture as the English names', () => {
  const names = ['غرفة المعيشة', 'المطبخ', 'صالة الطعام', 'الحمام', 'غرفة النوم الرئيسية', 'غرفة الأطفال', 'المكتب', 'الكراج', 'الحديقة', 'السطح', 'الممر', 'الدرج', 'غرفة الغسيل', 'المخزن'];
  const m = buildModel({ house: { auto_furniture: true, rooms: names.map((name, i) => ({ name, rects: [[i * 5, 0, i * 5 + 4, 3.5]] })) } }, hass);
  const by = Object.fromEntries(names.map((n, i) => [n, m.rooms[i]])), has = (n, type) => m.furniture.some(f => f.room === by[n].id && f.type === type);
  assert.deepEqual(names.map(n => by[n].icon), ['mdi:sofa', 'mdi:countertop', 'mdi:table-chair', 'mdi:shower', 'mdi:bed', 'mdi:teddy-bear', 'mdi:desk', 'mdi:garage', 'mdi:flower', 'mdi:flower', 'mdi:door-open', 'mdi:stairs', 'mdi:washing-machine', 'mdi:archive']);
  assert.deepEqual(names.map(n => by[n].floor), ['wood', 'tile', 'wood', 'tile', 'carpet', 'carpet', 'wood', 'asphalt', 'stone', 'stone', 'marble', 'marble', 'tile', 'marble']);
  assert.deepEqual(names.filter(n => by[n].outdoor), ['الحديقة', 'السطح']);
  for (const [n, type] of [['غرفة المعيشة', 'sofa'], ['المطبخ', 'table'], ['الحمام', 'toilet'], ['الكراج', 'car'], ['الحديقة', 'tree'], ['الدرج', 'stairs'], ['غرفة الغسيل', 'washer']]) assert.ok(has(n, type), `${n}: ${type}`);
  assert.equal(m.furniture.find(f => f.room === by['غرفة النوم الرئيسية'].id && f.type === 'bed').width, 1.8, 'a double bed in the master bedroom');
});

test('Arabic room names: short vowels and letter forms do not matter; a word inside a longer one does not count', () => {
  const r = n => buildModel({ house: { rooms: [{ name: n, rects: [[0, 0, 3, 3]] }] } }, hass).rooms[0];
  assert.deepEqual(['غُرفةُ النَّوم', 'غرفه النوم', 'دورة المياه', 'الصالة', 'مجلس الضيوف', 'البلكونه'].map(n => r(n).icon), ['mdi:bed', 'mdi:bed', 'mdi:shower', 'mdi:sofa', 'mdi:sofa', 'mdi:flower']);
  assert.equal(r('حمام السباحة').icon, 'mdi:home-outline', 'a swimming pool is no bathroom (nor a yard: باحة inside سباحة)');
  assert.ok(!r('حمام السباحة').outdoor);
  assert.equal(r('مصلى').icon, 'mdi:home-outline', 'a name with no room word');
});

test('roomWords: a room name with the English words it stands for, for the name-based rules', () => {
  assert.match(roomWords('Jardin'), /garden/); assert.match(roomWords('Couloir'), /corridor/); assert.match(roomWords('Salle de bains'), /bath/);
  assert.match(roomWords('Chambre d’enfant'), /bed/); assert.match(roomWords('Chambre d’enfant'), /kid/);
  assert.equal(roomWords('Living Room'), 'living room');
});

test('Plex: found by its integration, library sensors split into shows and movies, plex: false leaves it out', () => {
  const h = JSON.parse(JSON.stringify(hass));
  const add = (id, p, state = 'idle', attributes = {}) => { h.states[id] = { ...st(state), attributes }; h.entities[id] = { platform: p }; };
  assert.equal(buildModel({}, h).E.mserver.plex.off, true, 'no Plex: off');
  add('sensor.plex_server', 'plex', '1'); add('sensor.plex_server_library_films', 'plex', '120', { library_type: 'movie' });
  add('sensor.plex_server_library_tv_shows', 'plex', '35', { library_type: 'show' }); add('media_player.plex_plex_web_chrome', 'plex', 'playing');
  const m = buildModel({}, h), P = m.E.mserver.plex;
  assert.deepEqual([P.off, P.movies, P.shows], [false, ['sensor.plex_server_library_films'], ['sensor.plex_server_library_tv_shows']]);
  assert.ok(m.hasMS, 'the Media Server card shows with Plex alone');
  assert.equal(buildModel({ panels: { media_server: { plex: false } } }, h).E.mserver.plex.off, true);
  // library_count: the Library tiles' numbers (total by default; library / both; anything else: total)
  assert.deepEqual(['total', 'library', 'both', 'x'].map(c => buildModel({ panels: { media_server: { library_count: c } } }, h).E.mserver.count), ['total', 'library', 'both', 'total']);
  assert.equal(m.E.mserver.count, 'total');
});

test('Jellyfin or Jellyfin + JellyHA (hybrid): playing through the official integration, the rest from JellyHA when picked', () => {
  const h = JSON.parse(JSON.stringify(hass));
  const add = (id, p, state = 'idle') => { h.states[id] = st(state); h.entities[id] = { platform: p }; };
  add('media_player.jellyha_library_browser', 'jellyha'); add('sensor.jellyha_connected_clients', 'jellyha', '38'); add('sensor.jellyha_active_sessions', 'jellyha', '2');
  const J = c => buildModel({ panels: { media_server: c } }, h).E.mserver.jellyfin;
  assert.equal(J({}).kind, 'hybrid', 'only JellyHA installed: Jellyfin + JellyHA');
  assert.equal(J({}).view, 'jellyha');
  assert.equal(J({}).clients, 'sensor.jellyha_active_sessions', 'JellyHA: its active sessions, not every connected client');
  add('media_player.living_room_tv', 'jellyfin'); add('sensor.jellyfin_active_clients', 'jellyfin', '1');
  assert.equal(J({}).kind, 'jellyfin', 'both installed, not set: Jellyfin');
  assert.equal(J({}).view, 'jellyfin');
  assert.equal(J({}).clients, 'sensor.jellyfin_active_clients');
  const hy = J({ integration: 'hybrid' });
  assert.deepEqual([hy.kind, hy.view, hy.clients, hy.playClients], ['hybrid', 'jellyha', 'sensor.jellyha_active_sessions', 'sensor.jellyfin_active_clients']);
  assert.equal(J({ integration: 'hybrid', clients_sensor: 'sensor.my_count' }).clients, 'sensor.my_count', 'a picked clients sensor wins');
  assert.equal(J({ integration: 'jellyfin', clients_sensor: 'sensor.my_count' }).clients, 'sensor.my_count');
  assert.equal(J({ integration: 'jellyha' }).kind, 'hybrid', 'the older jellyha setting means Jellyfin + JellyHA');
  assert.equal(J({ integration: 'jellyfin' }).kind, 'jellyfin');
  assert.ok(buildModel({ panels: { media_server: { integration: 'hybrid' } } }, h).hasMS, 'the Media Server card shows');
});

test('Energy Month / Year: from Home Assistant\'s Energy data by default; the picked sensors only with energy_dashboard_totals off', () => {
  const E = c => buildModel({ panels: { energy: c } }, hass).E.energy;
  assert.deepEqual([E({}).monthly, E({}).yearly], [null, null]);
  assert.deepEqual([E({ month_sensor: 'sensor.m', year_sensor: 'sensor.y' }).monthly, E({ month_sensor: 'sensor.m', year_sensor: 'sensor.y' }).yearly], [null, null], 'on by default: the sensors are not used');
  assert.deepEqual([E({ energy_dashboard_totals: false, month_sensor: 'sensor.m', year_sensor: 'sensor.y' }).monthly, E({ energy_dashboard_totals: false, month_sensor: 'sensor.m', year_sensor: 'sensor.y' }).yearly], ['sensor.m', 'sensor.y']);
});

test('Energy extra rows: plain entity IDs (as the card editor writes them) or {entity, name, icon}', () => {
  const x = buildModel({ panels: { energy: { extra: ['sensor.a', { entity: 'sensor.b', name: 'B', icon: 'mdi:car' }, null] } } }, hass).E.energy.extra;
  assert.deepEqual(x.map(r => [r.id, r.icon]), [['sensor.a', 'mdi:flash'], ['sensor.b', 'mdi:car']]);
  assert.equal(x[1].name, 'B');
});

test('Home Lab: each sensor found from the Proxmox node or picked; servers listed automatically unless auto_guests is off', () => {
  const h = JSON.parse(JSON.stringify(hass));
  h.states['sensor.node_pve_cpu_used'] = st('11'); h.entities['sensor.node_pve_cpu_used'] = { platform: 'proxmoxve' };
  const L = c => buildModel({ panels: { homelab: c } }, h).E.lab;
  const a = L({});
  assert.deepEqual([a.cpu, a.mem, a.disk, a.swap, a.cts, a.vms, a.updates, a.temp, a.auto], ['sensor.node_pve_cpu_used', 'sensor.node_pve_memory_used_percentage', 'sensor.node_pve_disk_used_percentage',
    'sensor.node_pve_swap_used_percentage', 'sensor.node_pve_containers_running', 'sensor.node_pve_virtual_machines_running', 'sensor.node_pve_total_updates', null, true]);
  const o = L({ cpu: 's.c', memory: 's.m', disk: 's.d', swap: 's.s', temperature: 's.t', containers: 's.ct', vms: 's.v', updates: 's.u', auto_guests: false, pinned: ['lxc_a_1', { key: 'qemu_b_2', name: 'B' }] });
  assert.deepEqual([o.cpu, o.mem, o.disk, o.swap, o.temp, o.cts, o.vms, o.updates, o.auto], ['s.c', 's.m', 's.d', 's.s', 's.t', 's.ct', 's.v', 's.u', false]);
  assert.deepEqual(o.guests, [['lxc_a_1', null, null], ['qemu_b_2', 'B', undefined]]);
  const none = buildModel({ panels: { homelab: { cpu: 'sensor.my_cpu' } } }, hass).E.lab;
  assert.equal(none.cpu, 'sensor.my_cpu', 'no Proxmox node: picked sensors still make a Home Lab card');
  assert.equal(none.status, null);
});

test('light places: two or more lights of one kind each get their own place, and never one another has', () => {
  const wide = [[0, 0, 6, 4]], deep = [[0, 0, 3, 6]];
  const P = (lights, fx, place, rects = wide) => lightPlaces(lights, fx, place, rects);
  assert.deepEqual(P(['light.a'], {}, {}), {}, 'one light: the room-wide drawing');
  assert.deepEqual(P(['light.a', 'light.b'], {}, {}).center.map(p => p.zone), ['w', 'e'], 'two ceiling lights in a wide room: west and east');
  assert.deepEqual(P(['light.a', 'light.b'], {}, {}, deep).center.map(p => p.zone), ['n', 's'], 'a deep room: north and south');
  assert.deepEqual(P(['a', 'b', 'c'], { a: 'spots', b: 'spots', c: 'spots' }, {}).spots.map(p => p.zone), ['nw', 'ne', 'sw'], 'three spot groups: quarters');
  assert.deepEqual(P(['a', 'b'], { a: 'strip', b: 'strip' }, {}).strip.map(p => p.zone), ['nw', 'se'], 'two strips share the walls out');
  const chosen = P(['a', 'b'], { a: 'spots', b: 'spots' }, { a: 'n' }).spots;
  assert.deepEqual(P(['a', 'b', 'c'], {}, { b: 'n' }).center.map(p => p.zone), ['sw', 'n', 'se'], 'ceiling lamps spread out around a chosen one');
  assert.deepEqual(chosen.map(p => [p.zone, p.auto]), [['n', false], ['s', true]], 'a chosen place is kept; the other goes where it does not overlap');
  const clash = P(['a', 'b'], { a: 'spots', b: 'spots' }, { a: 'c', b: 'ne' }).spots;
  assert.equal(clash[0].zone, 'c'); assert.ok(clash[1].auto, 'a place that overlaps an earlier light is not used');
  assert.deepEqual(P(['a', 'b', 'c'], { c: 'strip' }, { a: 'nw', b: 'nw' }).center.map(p => p.zone), ['nw', 'e'], 'the same spot twice: the second goes as far as it can; kinds are apart');
  assert.equal(P(['a', 'b', 'c'], { c: 'strip' }, {}).strip, undefined, 'one strip keeps its strip_sides');
  assert.ok(zonesClash('strip', 'ne', 'n') && !zonesClash('strip', 'ne', 'sw') && zonesClash('spots', 'n', 'ne') && !zonesClash('spots', 'n', 's') && !zonesClash('center', 'n', 'ne'));
  const m = buildModel({ house: { rooms: [{ area: 'living', rects: [[0, 0, 5, 4]], lights: ['light.a', 'light.b'], light_place: { 'light.b': 'nw' } }] } }, hass).rooms[0];
  assert.deepEqual(m.places.center.map(p => p.zone), ['e', 'nw'], 'the model gives the scene each light\'s place');
  assert.equal(cleanConfig({ house: { rooms: [{ light_place: 'x' }] } }).house.rooms[0].light_place, undefined, 'a light_place that is not a map is dropped');
});

test('light places: exact points for a ceiling light and for each spot of a spot group', () => {
  const R = [[0, 0, 6, 4]], P = (lights, fx, place) => lightPlaces(lights, fx, place, R);
  assert.deepEqual(placePts([1, 2]), [[1, 2]]); assert.deepEqual(placePts([[1, 2], [3, 'x'], [4, 1]]), [[1, 2], [4, 1]]); assert.equal(placePts('n'), null);
  const one = P(['a'], {}, { a: [1.5, 1] }).center;
  assert.deepEqual(one, [{ id: 'a', zone: 'pt', auto: false, pts: [[1.5, 1]] }], 'one ceiling light at an exact point');
  assert.equal(P(['a'], {}, {}).center, undefined, 'one ceiling light, no place: the room-wide lamp');
  const two = P(['a', 'b'], {}, { a: [1.5, 1], b: [1.8, 1.2] }).center;
  assert.ok(two[1].auto && two[1].zone !== 'pt', 'a lamp within 0.6 m of another is moved to a free place');
  const sp = P(['a', 'b'], { a: 'spots', b: 'spots' }, { a: [[1, 1], [2, 1]] }).spots;
  assert.deepEqual(sp[0].pts, [[1, 1], [2, 1]]); assert.ok(sp[1].auto && !sp[1].pts.some(([x, z]) => x < 3 && z < 2), 'the other group keeps out of the quarter the spots are in');
  assert.ok(placesClash('spots', { pts: [[1, 1]] }, { zone: 'nw' }, [0, 0, 6, 4]) && !placesClash('spots', { pts: [[1, 1]] }, { zone: 'se' }, [0, 0, 6, 4]));
  assert.equal(P(['a', 'b'], { a: 'strip', b: 'strip' }, { a: [1, 1] }).strip[0].auto, true, 'a strip has no exact points');
  const m = buildModel({ house: { rooms: [{ area: 'living', rects: [[2, 3, 7, 7]], lights: ['light.a'], light_place: { 'light.a': [4, 5] } }] } }, hass).rooms[0];
  assert.deepEqual(m.places.center[0].pts, [[2, 2]], 'points move with the plan like everything else');
});

test('garden lights (pedestal, wall lantern, uplight): placed like ceiling lights, even one on its own; drawn their own way', () => {
  const one = lightPlaces(['light.post'], { 'light.post': 'pedestal' }, {}, [[0, 0, 6, 4]]);
  assert.deepEqual(one.center.map(p => [p.id, p.zone]), [['light.post', 'c']], 'a single garden light gets a place');
  assert.equal(lightPlaces(['light.ceiling'], {}, {}, [[0, 0, 6, 4]]).center, undefined, 'a single ceiling light is still the room\'s own lamp');
  const m = buildModel({ house: { rooms: [{ name: 'Garden', outdoor: true, rects: [[0, 0, 6, 4]], lights: ['light.a', 'light.b', 'light.c'], light_fx: { 'light.a': 'pedestal', 'light.b': 'wall', 'light.c': 'uplight' } }] } }, hass);
  const r = m.rooms[0];
  assert.deepEqual(r.lightFx, { 'light.a': 'center', 'light.b': 'center', 'light.c': 'center' });
  assert.deepEqual(r.lightStyle, { 'light.a': 'pedestal', 'light.b': 'wall', 'light.c': 'uplight' });
  assert.equal(r.places.center.length, 3);
});
test('hanging lights: over the room\'s table, else a free place; clear of ceiling lights', () => {
  const R = [[0, 0, 6, 4]];
  assert.deepEqual(lightPlaces(['p'], { p: 'pendant' }, {}, R, null, [[2, 2]]).pendant, [{ id: 'p', zone: 'pt', auto: true, pts: [[2, 2]] }], 'one hanging light: over the table');
  const two = lightPlaces(['p', 'q'], { p: 'pendant', q: 'pendant' }, {}, R, null, [[2, 2]]).pendant;
  assert.deepEqual(two[0].pts, [[2, 2]]); assert.ok(Math.hypot(two[1].pts[0][0] - 2, two[1].pts[0][1] - 2) >= 0.6, 'a second one elsewhere');
  const withCeil = lightPlaces(['c', 'p'], { p: 'pendant' }, {}, R, null, []);
  assert.equal(withCeil.center, undefined); assert.notEqual(withCeil.pendant[0].zone, 'c', 'not on the room\'s own ceiling lamp in the middle');
  const placed = lightPlaces(['c1', 'c2', 'p'], { p: 'pendant' }, { c1: [1, 1] }, R, null, [[1.2, 1.1]]).pendant[0];
  assert.ok(Math.hypot(placed.pts[0][0] - 1, placed.pts[0][1] - 1) >= 0.6, 'a table under a ceiling light: the hanging light goes elsewhere');
  const m = buildModel({ house: { rooms: [{ area: 'living', rects: [[0, 0, 5, 4]], lights: ['light.a'], light_fx: { 'light.a': 'pendant' }, furniture: [{ type: 'table', x: 3, z: 1 }] }] } }, hass).rooms[0];
  assert.deepEqual(m.places.pendant[0].pts, [[3, 1]], 'the model hangs it over the table piece');
});

test('TV backlight: a light set as the TV backlight glows around the room\'s TV piece (its place and facing); tv_glow by hand is kept', () => {
  const room = extra => ({ house: { rooms: [{ area: 'living', rects: [[0, 0, 5, 4]], light_fx: { 'light.living': 'tv' },
    furniture: [{ type: 'tv', x: 2.5, z: 3.8, w: 1.4, h: 0.8, y: 0.7, facing: 'n' }], ...extra }] } });
  const G = c => buildModel(c, hass).rooms[0].tvGlow;
  const g = G(room({}));
  assert.ok(g && g.auto, 'placed on the TV');
  assert.deepEqual([g.w, g.h, g.y, g.facing], [1.4, 0.8, 0.7, 'n']);
  assert.equal(G({ house: { rooms: [{ area: 'living', rects: [[0, 0, 5, 4]], furniture: [{ type: 'tv', x: 2.5, z: 3.8 }] }] } }), undefined, 'no TV backlight light: no glow');
  const own = G(room({ tv_glow: { x: 1, z: 1, y: 0.5, w: 1, h: 0.6 } }));
  assert.ok(own && !own.auto && own.w === 1, 'a glow placed by hand is kept');
});


test('"Found from" switches: Jellyfin / Sonarr / Radarr / qBittorrent / Forecast.Solar off leave their part out', () => {
  const h = JSON.parse(JSON.stringify(hass));
  const add = (id, p, state = '1') => { h.states[id] = st(state); h.entities[id] = { platform: p }; };
  add('media_player.living_room_tv', 'jellyfin', 'idle'); add('sensor.jellyfin_active_clients', 'jellyfin');
  add('sensor.sonarr_upcoming', 'sonarr'); add('sensor.sonarr_shows', 'sonarr'); add('sensor.radarr_movies', 'radarr');
  add('sensor.qbittorrent_download_speed', 'qbittorrent'); add('sensor.energy_production_today', 'forecast_solar', '12');
  const M = (ms, en) => buildModel({ panels: { media_server: ms, energy: en } }, h);
  const on = M({}, {}).E;
  assert.deepEqual([on.mserver.sonarr.shows, on.mserver.radarr.movies, on.mserver.qbt.down, on.forecast.today, !!on.mserver.jellyfin.off],
    ['sensor.sonarr_shows', 'sensor.radarr_movies', 'sensor.qbittorrent_download_speed', 'sensor.energy_production_today', false], 'on by default');
  const x = M({ jellyfin: false, sonarr: false, radarr: false, qbittorrent: false }, { solar_forecast: false });
  assert.equal(x.E.mserver.jellyfin.off, true);
  assert.equal(x.E.mserver.jellyfin.clients, null);
  const none = o => Object.entries(o).every(([k, v]) => (k === 'more' ? v.length === 0 : v === null));
  assert.ok(none(x.E.mserver.sonarr) && none(x.E.mserver.radarr) && none(x.E.mserver.qbt));
  assert.equal(x.E.forecast.today, null, 'Forecast.Solar off: no Solar Forecast box');
  assert.equal(x.hasMS, false, 'everything off: no Media Server card');
  assert.equal(M({ jellyfin: false }).hasMS, true, 'Sonarr still on: the card stays');
});

test('fence and gate: a fence separate wall keeps its kind (and its height); a gate is a door with its own height', () => {
  assert.deepEqual(extraWalls([{ from: [0, 0], to: [4, 0], type: 'fence', height: 1.5 }]).map(w => [w[4], w[6].h]), [['fence', 1.5]]);
  const m = buildModel({ house: { rooms: [{ name: 'A', rects: [[0, 0, 4, 4]] }], extra_walls: [{ from: [0, 6], to: [6, 6], type: 'fence' }], doors: [{ from: [2, 6], to: [3.2, 6], gate: true, height: 1.4 }, { from: [1, 4], to: [2, 4] }] } }, hass);
  assert.deepEqual(m.doors.map(d => [d.gate, d.gh]), [[true, 1.4], [false, null]]);
  assert.equal(m.walls.filter(w => w[4] === 'fence').length, 2, 'the gate cuts the fence in two');
});
test('doors: style glass or sliding; a gate or a garage door has no style', () => {
  const m = buildModel({ house: { rooms: [{ name: 'A', rects: [[0, 0, 4, 4]] }, { name: 'B', rects: [[4, 0, 8, 4]] }], doors: [{ from: [4, 1], to: [4, 2], style: 'sliding' }, { from: [4, 2.5], to: [4, 3.5], style: 'glass' }, { from: [1, 4], to: [2, 4], gate: true, style: 'glass' }, { from: [5, 0], to: [6, 0], style: 'oak' }] } }, hass);
  assert.deepEqual(m.doors.map(d => d.style), ['sliding', 'glass', null, null]);
});
test('strip_runs: a strip along one drawn stretch, moved with the plan; bad entries are dropped', () => {
  const m = buildModel({ house: { rooms: [{ name: 'A', rects: [[2, 3, 6, 7]], lights: ['light.s', 'light.t'], light_fx: { 'light.s': 'strip', 'light.t': 'strip' }, strip_runs: { 'light.s': { from: [3, 3.2], to: [5, 3.2], height: 0.6 }, 'light.t': { from: [3, 'x'], to: [4, 4] } } }] } }, hass);
  const r = m.rooms[0], run = r.stripRuns['light.s'], q = p => p.map(v => Math.round(v * 1000) / 1000);
  assert.deepEqual([q(run.from), q(run.to)], [[1, 0.2], [3, 0.2]], 'shifted like the room (its corner is the origin)');
  assert.equal(run.height, 0.6);
  assert.ok(!('light.t' in r.stripRuns), 'a run with a bad point is dropped');
});
test('garden pieces: centre and size give extents; a plant in a raised bed sits on its fill; a trellis is a fence with its colour', () => {
  const m = buildModel({ house: { windows: 'none', rooms: [{ name: 'Garden', outdoor: true, walls: false, rects: [[0, 0, 8, 6]], furniture: [
    { type: 'planter', x: 2, z: 1, w: 2, d: 1, h: 0.5 }, { type: 'plant', x: 2.2, z: 1.1 }, { type: 'plant', x: 6, z: 4 }, { type: 'path', x: 5, z: 3, w: 1, d: 4, surface: 'gravel' },
    { type: 'shed', from: [6, 0], to: [8, 1.2], roof: '#333333' }, { type: 'bbq', x: 4, z: 5 }] }], extra_walls: [{ from: [0, 6], to: [4, 6], type: 'trellis', color: '#112233' }] } }, hass);
  const F = m.furniture, by = t => F.filter(f => f.type === t);
  assert.deepEqual([by('planter')[0].x0, by('planter')[0].x1, by('planter')[0].z0, by('planter')[0].z1], [1, 3, 0.5, 1.5]);
  assert.deepEqual([by('path')[0].x0, by('path')[0].z1], [4.5, 5]);
  assert.equal(by('plant')[0].y, 0.45, 'in the bed: on its fill (its height less 5 cm)');
  assert.equal(by('plant')[1].y, undefined, 'outside it: on the ground');
  assert.equal(typeof by('shed')[0].roof, 'number', 'a shed\'s roof colour is read like the other colours');
  const tr = m.walls.find(w => w[6]?.style === 'trellis');
  assert.ok(tr && tr[4] === 'fence' && tr[6].color === '#112233', 'a trellis is a fence, drawn as a lattice in its colour');
  for (const t of ['path', 'planter', 'bench', 'picnic', 'shed', 'bbq']) assert.ok(FURN_TYPES[t], t + ' is a furniture type');
});
test('garage: a building keeps its walls and gets a roller garage door; an open one has no walls or railing, only its gate', () => {
  const house = g => ({ house: { rooms: [{ name: 'A', rects: [[0, 0, 4, 4]] }, { name: 'Car', garage: g, rects: [[4, 0, 10, 6]] }], doors: [{ from: [5, 6], to: [9, 6], garage: true }] } });
  const b = buildModel(house('building'), hass), o = buildModel(house('open'), hass);
  const gb = b.rooms.find(r => r.name === 'Car'), go = o.rooms.find(r => r.name === 'Car');
  assert.deepEqual([gb.garage, gb.outdoor, gb.floor, gb.icon], ['building', false, 'asphalt', 'mdi:garage']);
  assert.deepEqual([go.garage, go.outdoor, go.icon], ['open', true, 'mdi:car']);
  assert.deepEqual(b.doors.map(d => [d.garage, d.gate]), [[true, false]]);
  // the building: walls all round (the door cuts the front one); open: only the wall it shares with room A
  const onX = (w, x) => Math.abs(w[0] - x) < 1e-6 && Math.abs(w[2] - x) < 1e-6;
  assert.ok(b.walls.some(w => onX(w, 10)), 'the building has its back wall');
  assert.ok(!o.walls.some(w => onX(w, 10) || w[4] === 'rail' && w[0] >= 4), 'the open garage has no wall and no railing');
  assert.ok(o.walls.some(w => onX(w, 4)), 'the wall it shares with a room stays');
  // its car (two side by side: 6 m across), without furniture set for the room
  assert.equal(b.furniture.filter(f => f.type === 'car' && f.room === gb.id).length, 2);
  assert.equal(buildModel({ house: { rooms: [{ name: 'G', garage: true, rects: [[0, 0, 3, 6]] }] } }, hass).rooms[0].garage, 'building', 'true is a building');
});
test('walls: false: a room without walls of its own; the rooms it touches keep theirs (a wall, a railing)', () => {
  const m = buildModel({ house: { rooms: [{ name: 'A', rects: [[0, 0, 4, 4]] }, { name: 'Deck', outdoor: true, rects: [[4, 0, 6, 4]] }, { name: 'Lawn', walls: false, floor: 'grass', rects: [[0, 4, 6, 9]] }] } }, hass);
  const at = (z, x0, x1) => m.walls.filter(w => Math.abs(w[1] - z) < 1e-6 && Math.abs(w[3] - z) < 1e-6 && Math.min(w[0], w[2]) >= x0 - 1e-6 && Math.max(w[0], w[2]) <= x1 + 1e-6).map(w => w[4]);
  assert.ok(at(4, 0, 4).length && at(4, 0, 4).every(t => t === 'w' || t === 'win'), 'room A keeps its wall on the lawn side');
  assert.deepEqual(at(4, 4, 6), ['rail'], 'the deck keeps its railing');
  assert.deepEqual(at(9, 0, 6), [], 'the lawn has no wall of its own');
  assert.ok(!m.walls.some(w => Math.abs(w[0] - 6) < 1e-6 && Math.abs(w[2] - 6) < 1e-6 && Math.min(w[1], w[3]) >= 4 - 1e-6), 'nor on its sides');
});
test('water trend_hours: the tank trend is worked out from 2, 6, 12 or 24 hours (6 by default, or for anything else)', () => {
  const H = w => buildModel({ panels: { water: w } }, hass).E.water.trendHours;
  assert.deepEqual([H({}), H({ trend_hours: 2 }), H({ trend_hours: '12' }), H({ trend_hours: 24 }), H({ trend_hours: 3 }), H({ trend_hours: 'x' })], [6, 2, 12, 24, 6, 6]);
});

test('doors_hours: the timeline span is 6, 12, 18 or 24 hours (24 by default, or for anything else)', () => {
  const H = sec => buildModel({ panels: { security: sec } }, hass).E.doorsHours;
  assert.deepEqual([H({}), H({ doors_hours: 6 }), H({ doors_hours: '12' }), H({ doors_hours: 18 }), H({ doors_hours: 7 }), H({ doors_hours: 'x' })], [24, 6, 12, 18, 24, 24]);
});
test('several instances: Sonarr / Radarr / qBittorrent per config entry, every Proxmox node', () => {
  const h = JSON.parse(JSON.stringify(hass));
  const add = (id, p, entry, state = '1') => { h.states[id] = st(state); h.entities[id] = { platform: p, config_entry_id: entry }; };
  add('sensor.radarr_movies', 'radarr', 'r1', '300'); add('sensor.radarr_4k_movies', 'radarr', 'r2', '40');
  add('sensor.qbittorrent_download_speed', 'qbittorrent', 'q1', '2'); add('sensor.qbit_2_download_speed', 'qbittorrent', 'q2', '3');
  add('sensor.sonarr_shows', 'sonarr', 's1', '48');
  for (const n of ['pve', 'pve2']) add(`sensor.node_${n}_cpu_used`, 'proxmoxve', 'p1', '10');
  const M = c => buildModel({ panels: c || {} }, h).E;
  const E = M();
  assert.deepEqual([E.mserver.radarr.movies, E.mserver.radarr.more.map(m => m.movies)], ['sensor.radarr_movies', ['sensor.radarr_4k_movies']], 'a second Radarr server');
  assert.deepEqual(E.mserver.qbt.more.map(m => m.down), ['sensor.qbit_2_download_speed'], 'a second qBittorrent');
  assert.deepEqual([E.mserver.sonarr.shows, E.mserver.sonarr.more], ['sensor.sonarr_shows', []], 'one Sonarr: nothing more');
  assert.deepEqual([E.lab.node, E.lab.nodes], ['pve', ['pve', 'pve2']], 'every Proxmox node');
  assert.equal(E.lab.byNode.pve2.cpu, 'sensor.node_pve2_cpu_used');
  assert.equal(M({ homelab: { node: 'pve2' } }).lab.cpu, 'sensor.node_pve2_cpu_used', 'homelab.node: the node shown first');
  assert.deepEqual(M({ media_server: { radarr: false } }).mserver.radarr.more, [], 'switched off: none of its instances');
});

// Zigbee: Zigbee2MQTT / ZHA devices as one list (src/zigbee.js)
{
  const now = Date.parse('2026-11-27T12:00:00Z'), at = m => new Date(now - m * 60e3).toISOString();
  const zh = () => {
    const S = {}, Ent = {}, D = {};
    const put = (id, state, attributes, dev, m = 2) => { S[id] = { entity_id: id, state, attributes: attributes || {}, last_changed: at(m), last_updated: at(m) }; Ent[id] = { entity_id: id, device_id: dev, platform: 'mqtt' }; };
    D.br = { id: 'br', name: 'Zigbee2MQTT Bridge', identifiers: [['mqtt', 'zigbee2mqtt_bridge_0x00124b0024c1aa01']] };
    put('binary_sensor.zigbee2mqtt_bridge_connection_state', 'on', { device_class: 'connectivity' }, 'br');
    D.a = { id: 'a', name: 'Kitchen Plug', area_id: 'kitchen', model: 'TRETAKT', identifiers: [['mqtt', 'zigbee2mqtt_0x00158d0001a2b301']] };
    put('switch.kitchen_plug', 'on', {}, 'a'); put('sensor.kitchen_plug_linkquality', '182', { unit_of_measurement: 'lqi' }, 'a');
    D.b = { id: 'b', name: 'Garage Relay', identifiers: [['mqtt', 'zigbee2mqtt_0x00158d0001a2b302']] };
    put('switch.garage_relay', 'unavailable', {}, 'b', 180); put('sensor.garage_relay_linkquality', 'unavailable', { unit_of_measurement: 'lqi' }, 'b', 180);
    D.c = { id: 'c', name: 'Garden Temp', name_by_user: 'Garden Temperature', identifiers: [['mqtt', 'zigbee2mqtt_0x00158d0001a2b303']] };
    put('sensor.garden_temp_battery', '58', { device_class: 'battery', unit_of_measurement: '%' }, 'c', 55); put('sensor.garden_temp_linkquality', '38', { unit_of_measurement: 'lqi' }, 'c', 55);
    put('sensor.garden_temp_last_seen', at(7), { device_class: 'timestamp' }, 'c', 7);
    D.x = { id: 'x', name: 'Not Zigbee', identifiers: [['hue', '123']] }; put('light.not_zigbee', 'on', {}, 'x');
    return { states: S, entities: Ent, devices: D, areas: { kitchen: { area_id: 'kitchen', name: 'Kitchen' } } };
  };
  test('zigbee: Zigbee2MQTT devices from the registry (online from availability, LQI, battery, last seen)', () => {
    const m = zigbeeModel(zh(), {}, {}, now);
    assert.equal(m.source, 'z2m');
    assert.equal(m.bridge.online, true);
    assert.deepEqual(m.devices.map(d => [d.id, d.name, d.role, d.power, d.online, d.lqi]), [
      ['b', 'Garage Relay', 'R', 'mains', false, null], ['c', 'Garden Temperature', 'E', 'battery', true, 38], ['a', 'Kitchen Plug', 'R', 'mains', true, 182]]);
    const c = m.devices.find(d => d.id === 'c'), a = m.devices.find(d => d.id === 'a');
    assert.deepEqual([c.battery, c.exact, c.lastSeen, c.roleKnown], [58, true, now - 7 * 60e3, false], 'its last_seen sensor: exact');
    assert.deepEqual([a.exact, a.lastSeen, a.area, a.ieee, a.entity], [false, now - 2 * 60e3, 'Kitchen', '0x00158d0001a2b301', 'sensor.kitchen_plug_linkquality'], 'no last_seen: the last change');
    assert.deepEqual(m.devices.map(d => zbStatus(d, 60)), ['off', 'weak', 'ok']);
    const S = zbSummary(m, 60);
    assert.deepEqual([S.total, S.online, S.healthy, S.routers, S.routersOnline, S.weakest.id, S.lowestBattery.id], [3, 2, 1, 2, 1, 'c', 'c']);
    assert.equal(zbStatus(c, 30), 'ok', 'the LQI limit');
  });
  test('zigbee: what Zigbee2MQTT says on MQTT wins (role, power, availability, link quality, coordinator)', () => {
    const live = {
      devices: [{ ieee_address: '0x00124B0024C1AA01', type: 'Coordinator' }, { ieee_address: '0x00158d0001a2b302', type: 'EndDevice', friendly_name: 'Garage Relay', power_source: 'Battery' },
        { ieee_address: '0x00158d0001a2b3ff', type: 'Router', friendly_name: 'Only In Z2M', power_source: 'Mains (single phase)', definition: { model: 'X1', vendor: 'Acme' } },
        { ieee_address: '0x00158d0001a2b301', type: 'Router', friendly_name: 'Kitchen Plug', disabled: true }],
      info: { version: '2.1.1', coordinator: { type: 'EmberZNet', meta: { revision: '7.4' } }, network: { channel: 25 }, config: { availability: { enabled: true }, advanced: { last_seen: 'disable' } } },
      avail: { 'Garage Relay': true }, seen: { 'Garden Temperature': { lqi: 90, at: now - 60e3 } },
    };
    const m = zigbeeModel(zh(), {}, live, now), d = id => m.devices.find(x => x.id === id);
    assert.deepEqual([m.bridge.coordinator, m.bridge.channel, m.bridge.version, m.bridge.lastSeenOff], ['EmberZNet 7.4', 25, '2.1.1', true]);
    assert.deepEqual([d('b').role, d('b').power, d('b').online, d('b').roleKnown], ['E', 'battery', true, true]);
    assert.ok(!d('a'), 'disabled in Zigbee2MQTT: left out');
    assert.deepEqual([d('0x00158d0001a2b3ff').name, d('0x00158d0001a2b3ff').model, d('0x00158d0001a2b3ff').role], ['Only In Z2M', 'X1', 'R'], 'a device only Zigbee2MQTT has');
    assert.deepEqual([d('c').lqi, d('c').lastSeen], [90, now - 60e3], 'a newer message: its LQI and time');
    assert.equal(zigbeeModel(zh(), {}, { state: 'offline' }, now).devices.every(x => x.online === null), true, 'bridge offline: nothing known about the devices');
    assert.equal(zigbeeModel(zh(), {}, { state: 'offline' }, now).bridge.online, false);
  });
  test('zigbee: availability off in Zigbee2MQTT: offline after 25 h of silence (nothing is pinged, so a quiet plug is not offline)', () => {
    const info = { config: { availability: { enabled: false } } };
    const m = zigbeeModel(zh(), {}, { info, seen: { 'Kitchen Plug': { at: now - 11 * 60e3 }, 'Garden Temperature': { at: now - 24 * 3600e3 } } }, now), d = id => m.devices.find(x => x.id === id);
    assert.deepEqual([d('a').online, d('c').online], [true, true]);
    assert.equal(zigbeeModel(zh(), {}, { info, seen: { 'Kitchen Plug': { at: now - 26 * 3600e3 } } }, now).devices.find(x => x.id === 'a').online, false);
    assert.equal(zigbeeModel(zh(), {}, { info: { config: { availability: { enabled: true } } }, seen: { 'Kitchen Plug': { at: now - 26 * 3600e3 } } }, now).devices.find(x => x.id === 'a').online, true, 'availability on: Zigbee2MQTT decides');
    const m2 = zigbeeModel(zh(), {}, { info, seen: { 'Garden Temperature': { at: now - 26 * 3600e3 } } }, now);
    assert.equal(m2.devices.find(x => x.id === 'c').online, true, 'a newer last_seen sensor wins over an older message');
  });
  test('zigbee: ZHA devices, with ZHA\'s own list', () => {
    const h = { states: { 'sensor.porch_temp': { entity_id: 'sensor.porch_temp', state: '20', attributes: {}, last_updated: at(3) } }, entities: { 'sensor.porch_temp': { device_id: 'p' } },
      devices: { p: { id: 'p', name: 'Porch Sensor', identifiers: [['zha', '00:15:8d:00:01:a2:b3:c4']] }, co: { id: 'co', name: 'Coordinator', identifiers: [['zha', '00:12:4b:00:24:c1:aa:01']] } }, areas: {} };
    const zha = [{ ieee: '00:12:4b:00:24:c1:aa:01', device_type: 'Coordinator', manufacturer: 'Silicon Labs', model: 'EZSP', available: true },
      { ieee: '00:15:8D:00:01:A2:B3:C4', device_type: 'EndDevice', power_source: 'Battery or Unknown', lqi: 120, rssi: -70, last_seen: at(5), available: false }];
    assert.equal(zbSource(h), 'zha');
    const m = zigbeeModel(h, {}, { zha }, now);
    assert.deepEqual([m.bridge.coordinator, m.bridge.online], ['Silicon Labs EZSP', true]);
    assert.deepEqual(m.devices.map(d => [d.id, d.role, d.power, d.lqi, d.rssi, d.online, d.exact]), [['p', 'E', 'battery', 120, -70, false, true]], 'the coordinator is not a device');
    assert.deepEqual(zigbeeModel(h, {}, {}, now).devices.map(d => [d.id, d.role, d.online]), [['p', 'R', true]], 'without ZHA\'s list: from the entities');
  });
  test('zigbee: the network map (Zigbee2MQTT raw map): links, parents, hops, routes, and devices behind an offline router', () => {
    const C = '0x00124b0024c1aa01', K = '0x00158d0001a2b301', G = '0x00158d0001a2b302', T = '0x00158d0001a2b303';
    const resp = { status: 'ok', data: { type: 'raw', value: {
      nodes: [{ ieeeAddr: C, type: 'Coordinator' }, { ieeeAddr: K, type: 'Router' }, { ieeeAddr: G, type: 'Router' }, { ieeeAddr: T, type: 'EndDevice' }],
      links: [{ source: { ieeeAddr: K }, target: { ieeeAddr: C }, linkquality: 182, relationship: 1 }, { source: { ieeeAddr: C }, target: { ieeeAddr: K }, linkquality: 170, relationship: 0 },
        { source: { ieeeAddr: G }, target: { ieeeAddr: K }, linkquality: 71, relationship: 2 }, { source: { ieeeAddr: G }, target: { ieeeAddr: C }, linkquality: 40, relationship: 2 },
        { source: { ieeeAddr: T }, target: { ieeeAddr: G }, linkquality: 90, relationship: 1 }, { source: { ieeeAddr: '0xdeadbeef00000000' }, target: { ieeeAddr: C }, linkquality: 9, relationship: 1 }] } } };
    const mp = z2mMap(resp, now);
    assert.deepEqual([mp.coord, mp.entries.length, mp.at, mp.entries[0]], [C, 6, now, { reporter: C, neighbor: K, lqi: 182, rel: 'child' }]);
    assert.equal(z2mMap({ status: 'error', error: 'busy' }), null);
    const m = zigbeeModel(zh(), {}, { map: mp }, now), d = id => m.devices.find(x => x.id === id);
    assert.deepEqual(m.links.map(l => [...[l.a, l.b].sort(), l.lqi].join()).sort(), ['a,b,71', 'a,coord,182', 'b,c,90', 'b,coord,40'], 'one link per pair, its best LQI; unknown devices left out');
    assert.deepEqual([d('a').parent, d('a').hops, d('b').parent, d('b').hops, d('c').parent], ['coord', 1, 'coord', 1, 'b'], 'routers: fewest hops, then best LQI; end devices: the parent their router names');
    assert.deepEqual(zbRoute(m, 'c'), ['c', 'b', 'coord']);
    assert.deepEqual([d('c').parentOff, zbStatus(d('c'), 30), zbStatus(d('c'), 60)], [true, 'orphan', 'weak'], 'behind the offline Garage Relay (weak signal still comes first)');
    assert.equal(zbSummary(m, 30).healthy, 1);
  });
  test('zigbee: ZHA neighbour tables make the map too', () => {
    const h = { states: {}, entities: {}, devices: { r: { id: 'r', name: 'Plug', identifiers: [['zha', '00:15:8d:00:00:00:00:01']] }, e: { id: 'e', name: 'Sensor', identifiers: [['zha', '00:15:8d:00:00:00:00:02']] } }, areas: {} };
    const zha = [{ ieee: '00:12:4b:00:00:00:00:00', device_type: 'Coordinator', neighbors: [{ ieee: '00:15:8d:00:00:00:00:01', relationship: 'Child', lqi: '200' }] },
      { ieee: '00:15:8d:00:00:00:00:01', device_reg_id: 'r', device_type: 'Router', available: true, neighbors: [{ ieee: '00:15:8d:00:00:00:00:02', relationship: 'Child', lqi: 150 }] },
      { ieee: '00:15:8d:00:00:00:00:02', device_reg_id: 'e', device_type: 'EndDevice', available: true, neighbors: [] }];
    const m = zigbeeModel(h, {}, { zha }, now);
    assert.deepEqual(m.devices.map(d => [d.id, d.parent, d.hops]), [['r', 'coord', 1], ['e', 'r', 2]]);
    assert.deepEqual(m.links.map(l => l.lqi).sort(), [150, 200]);
    assert.equal(m.map.at, null, 'when ZHA last scanned is not known');
  });
  test('zigbee: no Zigbee in Home Assistant, ieeeKey, and panels.zigbee defaults', () => {
    assert.equal(zigbeeModel({ states: {}, devices: {} }).source, null);
    assert.equal(ieeeKey('0x00158D0001A2B3C4'), ieeeKey('00:15:8d:00:01:a2:b3:c4'));
    assert.deepEqual(zbConfig(undefined), { on: true, source: null, base: 'zigbee2mqtt', views: ['summary', 'list', 'map'], alerts: ['offline', 'weak'], autoScan: true, lqiMin: 60 });
    assert.deepEqual(zbConfig({ source: 'zha', base_topic: '/z2m/', views: ['list', 'nope'], alerts: [], lqi_min: '80' }), { on: true, source: 'zha', base: 'z2m', views: ['list'], alerts: [], autoScan: true, lqiMin: 80 });
    assert.equal(zbConfig({ auto_scan: false }).autoScan, false);
    assert.equal(zbConfig(false).on, false);
    assert.deepEqual(buildModel({ panels: { zigbee: { views: 'summary' } } }, hass).E.zigbee.views, ['summary']);
  });
}

test('view_modes and card_order: the 3D view\'s modes (all by default, unknown ones left out) and each tab\'s card order', () => {
  const M = c => buildModel(c, hass);
  assert.deepEqual(M({}).viewModes, ['lights', 'climate', 'presence', 'zigbee']);
  assert.deepEqual(M({ view_modes: ['zigbee', 'nope', 'climate'] }).viewModes, ['zigbee', 'climate']);
  assert.deepEqual(M({ view_modes: 'presence' }).viewModes, ['presence']);
  assert.deepEqual(M({ view_modes: [] }).viewModes, []);
  assert.deepEqual(M({ card_order: { system: ['devices', 'alerts'] } }).cardOrder, { system: ['devices', 'alerts'] });
  assert.deepEqual([M({}).cardOrder, M({ card_order: ['x'] }).cardOrder], [{}, {}]);
  assert.deepEqual([M({}).headerChips.length, M({ header_chips: ['power', 'x', 'weather'] }).headerChips, M({ header_chips: [] }).headerChips], [8, ['power', 'weather'], []]);
  assert.deepEqual([M({}).tabLabels, M({ tab_labels: 'stacked' }).tabLabels, M({ tab_labels: 'x' }).tabLabels], ['auto', 'stacked', 'auto']);
  assert.deepEqual([M({}).tabBadge, M({ tab_badge: 'bottom' }).tabBadge, M({ tab_badge: 'x' }).tabBadge], ['top', 'bottom', 'top']);
  assert.deepEqual([M({}).phoneBadges, M({ phone_badges: ['always', 'x', 'climate'] }).phoneBadges, M({ phone_badges: [] }).phoneBadges], [['lights', 'motion', 'climate', 'doors', 'unlocked', 'charging', 'plugs'], ['always', 'climate'], []]);
});

test('tank trend: only the latest fill or drain counts', () => {
  const H = 36e5, P = pts => pts.map(([h, v]) => [h * H, v]);
  // filled from 60 to 95 over 2 h, then drained to 88 over 4 h: draining, ~-1.75 %/h (the whole-window fit was rising)
  const r = tankRate(P([[0, 60], [1, 78], [2, 95], [3, 93], [4, 91], [5, 90], [6, 88]]));
  assert.ok(r < -1.5 && r > -2, `rate ${r}`);
  // drained, then the pump fills it: rising
  assert.ok(tankRate(P([[0, 80], [2, 60], [3, 70], [4, 85]])) > 10);
  // small noise is not a turn: a steady drain stays one run
  assert.ok(Math.abs(tankRate(P([[0, 90], [1, 89.5], [2, 89.8], [3, 88.9], [4, 88.5]])) + 0.37) < 0.1);
  assert.equal(tankRate(P([[0, 50]])), null);
});

console.log('translations');
test('French: fr and fr-* languages show the card in French, left to right', () => {
  setLang('fr');
  assert.equal(uiLang(), 'fr');
  assert.equal(isRTL(), false);
  assert.equal(t('Home'), 'Accueil');
  assert.equal(t('{0} lights on', 3), '3 lumières allumées');
  setLang('fr-CA');
  assert.equal(t('Security'), 'Sécurité');
  setLang('en');
});
test('French: every text translated to Arabic has a French translation too, with the same {0} placeholders', () => {
  assert.deepEqual(Object.keys(DICTS.ar).filter(k => !(k in DICTS.fr)), [], 'missing in French');
  assert.deepEqual(Object.keys(DICTS.fr).filter(k => !(k in DICTS.ar)), [], 'not in the Arabic dictionary');
  const marks = x => (x.match(/\{\d+\}/g) || []).sort().join();
  assert.deepEqual(Object.entries(DICTS.fr).filter(([k, v]) => marks(k) !== marks(v)).map(([k]) => k), [], 'placeholders differ');
  assert.deepEqual(Object.entries(DICTS.fr).filter(([, v]) => !String(v).trim()).map(([k]) => k), [], 'empty translations');
});

test('Calendar: events sorted by day, over ones left out, colours from the name', () => {
  const now = new Date(2026, 11, 3, 19, 0); // Thursday 3 December, 7 pm
  const iso = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString();
  const src = [
    { id: 'calendar.bins', name: 'Bins', color: '#a78bfa', events: [
      { summary: 'Paper', start: { date: '2026-12-08' }, end: { date: '2026-12-09' } },
      { summary: 'Yellow bin', start: { date: '2026-12-04' }, end: { date: '2026-12-05' } },
      { summary: 'Garden waste', start: { date: '2026-12-11' }, end: { date: '2026-12-12' } },
      { summary: 'Too far', start: { date: '2026-12-10' }, end: { date: '2026-12-11' } }, // day 7: outside 7 days
    ] },
    { id: 'calendar.family', name: 'Family', color: '#60a5fa', ownColor: true, events: [
      { summary: 'Dentist', start: { dateTime: iso(3, 9) }, end: { dateTime: iso(3, 10) } }, // over
      { summary: 'Dinner', start: { dateTime: iso(3, 18) }, end: { dateTime: iso(3, 21) } }, // going on
      { summary: 'Trip', start: { date: '2026-12-01' }, end: { date: '2026-12-05' } }, // began before today: counts as today
      { summary: 'Football', start: { dateTime: iso(4, 8) }, end: { dateTime: iso(4, 9) } },
    ] },
  ];
  const items = calItems(src, now, 7);
  // all-day events first on each day; Garden waste (day 8) and Too far (day 7) are past the 7 days, the Dentist is over
  assert.deepEqual(items.map(x => `${x.day}:${x.name}`), ['0:Trip', '0:Dinner', '1:Yellow bin', '1:Football', '5:Paper']);
  assert.equal(items.find(x => x.name === 'Yellow bin').color, '#facc15', 'a colour word in the name');
  assert.equal(items.find(x => x.name === 'Paper').color, '#60a5fa', 'paper: blue');
  assert.equal(items.find(x => x.name === 'Dinner').color, '#60a5fa', 'a calendar’s own colour');
  assert.equal(items.find(x => x.name === 'Yellow bin').icon, 'mdi:trash-can-outline');
  assert.equal(items.find(x => x.name === 'Dinner').icon, 'mdi:calendar');
  assert.ok(items.find(x => x.name === 'Trip').allDay && !items.find(x => x.name === 'Dinner').allDay);
  assert.equal(calItems(src, now, 1).length, 2, 'one day: today only');
  // ended: today's finished events stay, marked done (the Today & tomorrow card greys them); yesterday's still go
  const withEnded = calItems([...src, { id: 'calendar.y', name: 'Y', events: [{ summary: 'Yesterday', start: { dateTime: iso(2, 9) }, end: { dateTime: iso(2, 10) } }] }], now, 7, { ended: true });
  assert.deepEqual(withEnded.filter(x => x.day === 0).map(x => `${x.name}${x.done ? ' (done)' : ''}`), ['Trip', 'Dentist (done)', 'Dinner']);
  assert.ok(!withEnded.some(x => x.name === 'Yesterday'), 'an event that ended before today goes');
  assert.ok(!items.some(x => x.done), 'without ended: none done');
});

test('Calendar: the badge (today / tomorrow / both / off)', () => {
  const now = new Date(2026, 11, 3, 19, 0);
  const items = calItems([{ id: 'calendar.x', name: 'X', events: [
    { summary: 'Blue bin', start: { date: '2026-12-03' }, end: { date: '2026-12-04' } },
    { summary: 'Black bin', start: { date: '2026-12-04' }, end: { date: '2026-12-05' } },
    { summary: 'Party', start: { dateTime: new Date(2026, 11, 6, 20).toISOString() } },
  ] }], now);
  assert.deepEqual(calDue(items, 'today').map(x => x.name), ['Blue bin']);
  assert.deepEqual(calDue(items, 'tomorrow').map(x => x.name), ['Black bin']);
  assert.deepEqual(calDue(items, 'both').map(x => x.name), ['Blue bin', 'Black bin']);
  assert.deepEqual(calDue(items, 'off'), []);
  assert.equal(items[2].end.getTime(), items[2].start.getTime(), 'no end: ends when it starts');
});

test('Calendar: waste words and colours in other languages; whole days across a clock change', () => {
  for (const n of ['Poubelle jaune', 'Gelber Sack', 'Restmüll', 'Papiertonne', 'Restafval', 'Ramassage des encombrants', 'GFT', 'Recycling']) assert.ok(isWaste(n), n);
  for (const n of ['Dentist', 'Binder meeting', 'Birthday']) assert.ok(!isWaste(n), n);
  assert.equal(eventColor('Poubelle jaune', '#000'), '#facc15');
  assert.equal(eventColor('Bac vert', '#000'), '#34d399');
  assert.equal(eventColor('Biotonne', '#000'), '#34d399');
  assert.equal(eventColor('Papiertonne', '#000'), '#60a5fa', 'a German compound word');
  assert.equal(eventColor('Glass collection', '#000'), '#2dd4bf');
  assert.equal(eventColor('Dentist', '#123456'), '#123456');
  assert.equal(dayOffset(new Date(2026, 2, 30, 0, 30), new Date(2026, 2, 28, 23, 30)), 2);
});

test('Calendar & To-do: config (panels.calendar) → model', () => {
  const H = { states: { 'calendar.bins': st('off', { friendly_name: 'Bins' }), 'calendar.family': st('on', { friendly_name: 'Family' }), 'todo.shopping': st('3', { friendly_name: 'Shopping' }) }, entities: {}, devices: {}, areas: {} };
  const E0 = buildModel({}, H).E.calendar;
  assert.deepEqual([E0.cals, E0.lists, E0.cal, E0.todo, E0.mode, E0.view, E0.badge, E0.days], [[], [], false, false, 'both', 'month', 'both', 7], 'nothing picked: off, with the defaults');
  const E1 = buildModel({ panels: { calendar: { entities: ['calendar.bins', { entity: 'calendar.family', name: 'Us', color: '#ff0000' }, 'sensor.no'], todo: ['todo.shopping', 'calendar.bins'], view: 'week', badge: 'tomorrow', days: 99 } } }, H).E.calendar;
  assert.deepEqual(E1.cals.map(c => [c.id, c.name, c.ownColor, c.color]), [['calendar.bins', 'Bins', false, '#a78bfa'], ['calendar.family', 'Us', true, '#ff0000']]);
  assert.deepEqual(E1.lists.map(c => [c.id, c.name]), [['todo.shopping', 'Shopping']], 'to-do lists: todo.* only');
  assert.deepEqual([E1.cal, E1.todo, E1.view, E1.badge, E1.days], [true, true, 'week', 'tomorrow', 31]);
  const E2 = buildModel({ panels: { calendar: { entities: ['calendar.bins'], todo: ['todo.shopping'], view: 'nope', badge: 'nope', mode: 'nope' } } }, H).E.calendar;
  assert.deepEqual([E2.mode, E2.view, E2.badge], ['both', 'month', 'both']);
  // calendar only / to-do only: the other half is left out even when picked
  const Ec = buildModel({ panels: { calendar: { mode: 'calendar', entities: ['calendar.bins'], todo: ['todo.shopping'] } } }, H).E.calendar;
  assert.deepEqual([Ec.cal, Ec.todo, Ec.lists.length], [true, false, 0]);
  const Et = buildModel({ panels: { calendar: { mode: 'todo', entities: ['calendar.bins'], todo: ['todo.shopping'] } } }, H).E.calendar;
  assert.deepEqual([Et.cal, Et.todo, Et.cals.length], [false, true, 0]);
  assert.deepEqual(buildModel({ panels: { calendar: false } }, H).E.calendar.cals, []);
  assert.deepEqual(CARD_ORDER.calendar, ['calendar', 'todo']);
  assert.ok(!CARD_ORDER.home.includes('calendar'), 'no Calendar card on the Home tab');
  // the Today & tomorrow card on the Home tab, under At a glance: on unless home: false
  assert.deepEqual(CARD_ORDER.home, ['glance', 'agenda', 'modes']);
  assert.deepEqual([E0.home, E1.home, buildModel({ panels: { calendar: { entities: ['calendar.bins'], home: false } } }, H).E.calendar.home], [true, true, false]);
  // the tab's name and icon follow what it holds
  assert.deepEqual([calTab(true, true)[0], calTab(true, false)[0], calTab(false, true)[0]], ['Calendar & To-do', 'Calendar', 'To-do']);
  // the tab bar's order: tab keys only
  assert.deepEqual(buildModel({ tab_order: ['calendar', 'system', 3] }, H).tabOrder, ['calendar', 'system']);
  assert.deepEqual(buildModel({}, H).tabOrder, []);
});

test('Calendar tab: month, week and day ranges, ‹ › steps, first day of the week', () => {
  const d = new Date(2026, 11, 16); // Wednesday 16 December 2026
  const W = monthWeeks(d, 1); // weeks from Monday
  assert.equal(ymd(W[0][0]), '2026-11-30', 'the month starts on the Monday before the 1st');
  assert.equal(ymd(W[W.length - 1][6]), '2027-01-03');
  assert.equal(W.length, 5);
  assert.equal(ymd(monthWeeks(d, 0)[0][0]), '2026-11-29', 'from Sunday');
  assert.equal(ymd(monthWeeks(d, 6)[0][0]), '2026-11-28', 'from Saturday');
  assert.equal(monthWeeks(new Date(2026, 7, 10), 1).length, 6, 'August 2026: six weeks');
  const w = viewRange('week', d, 1), m = viewRange('month', d, 1), one = viewRange('day', new Date(2026, 11, 16, 15), 1);
  assert.deepEqual([ymd(w.start), ymd(w.end)], ['2026-12-14', '2026-12-21']);
  assert.deepEqual([ymd(m.start), ymd(m.end)], ['2026-11-30', '2027-01-04']);
  assert.deepEqual([ymd(one.start), ymd(one.end)], ['2026-12-16', '2026-12-17']);
  assert.equal(ymd(viewStep('month', new Date(2026, 0, 31), 1)), '2026-02-01', 'a month on, from the 31st');
  assert.equal(ymd(viewStep('week', d, -1)), '2026-12-09');
  assert.equal(ymd(viewStep('day', d, 1)), '2026-12-17');
  assert.equal(firstWeekday({ first_weekday: 'sunday' }), 0);
  assert.equal(firstWeekday({ first_weekday: 'saturday', language: 'en' }), 6);
  assert.ok([0, 1, 6].includes(firstWeekday({ language: 'fr' })) && firstWeekday({ language: 'fr' }) === 1, 'French: Monday');
});

test('Calendar tab: events in a range, on a day, and laid out side by side on the hour grid', () => {
  const t = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString();
  const src = [{ id: 'calendar.a', name: 'A', color: '#111111', ownColor: true, events: [
    { summary: 'Trip', start: { date: '2026-12-14' }, end: { date: '2026-12-17' }, uid: 'u1' }, // 14, 15, 16
    { summary: 'Standup', start: { dateTime: t(15, 9) }, end: { dateTime: t(15, 9, 15) } },
    { summary: 'Meeting', start: { dateTime: t(15, 9) }, end: { dateTime: t(15, 11) }, uid: 'u2', recurrence_id: '20261215' },
    { summary: 'Lunch', start: { dateTime: t(15, 10) }, end: { dateTime: t(15, 12) } },
    { summary: 'Late', start: { dateTime: t(15, 14) }, end: { dateTime: t(15, 15) } },
    { summary: 'Night', start: { dateTime: t(15, 23) }, end: { dateTime: t(16, 2) } },
    { summary: 'Before', start: { date: '2026-12-01' }, end: { date: '2026-12-02' } },
  ] }];
  const evs = calRange(src, new Date(2026, 11, 14), new Date(2026, 11, 21));
  assert.deepEqual(evs.map(x => x.name), ['Trip', 'Meeting', 'Standup', 'Lunch', 'Late', 'Night'], 'all-day first, then by start (longer first)');
  assert.equal(evs[1].uid, 'u2'); assert.equal(evs[1].rid, '20261215');
  assert.deepEqual(onDay(evs, new Date(2026, 11, 16)).map(x => x.name), ['Trip', 'Night'], 'over midnight: on both days');
  assert.deepEqual(onDay(evs, new Date(2026, 11, 17)).map(x => x.name), [], 'an all-day end is the day after');
  const L = dayLayout(evs, new Date(2026, 11, 15)), by = n => L.find(b => b.ev.name === n);
  assert.deepEqual(['Meeting', 'Standup', 'Lunch'].map(n => [by(n).col, by(n).cols]), [[0, 2], [1, 2], [1, 2]], 'overlaps share the width');
  assert.deepEqual([by('Late').col, by('Late').cols, by('Late').top], [0, 1, 840], 'alone: the whole width');
  assert.equal(by('Standup').dur, 20, 'short events stay tappable');
  assert.equal(by('Night').dur, 60, 'cut at midnight');
  assert.equal(dayLayout(evs, new Date(2026, 11, 16)).find(b => b.ev.name === 'Night').top, 0, 'the next day: from midnight');
});

test('Calendar tab: the New event form → calendar.create_event', () => {
  assert.deepEqual(eventData({ title: ' Dentist ', sd: '2026-12-16', st: '09:00', ed: '2026-12-16', et: '10:30', loc: 'Clinic', desc: '' }),
    { summary: 'Dentist', start_date_time: '2026-12-16 09:00:00', end_date_time: '2026-12-16 10:30:00', location: 'Clinic' });
  assert.deepEqual(eventData({ title: 'Trip', allDay: true, sd: '2026-12-30', ed: '2026-12-31' }), { summary: 'Trip', start_date: '2026-12-30', end_date: '2027-01-01' }, 'all day: the day after the last');
  assert.deepEqual(eventData({ title: 'Bin', allDay: true, sd: '2026-12-16', ed: '' }), { summary: 'Bin', start_date: '2026-12-16', end_date: '2026-12-17' }, 'one day');
  assert.equal(eventData({ title: '', sd: '2026-12-16', st: '09:00', et: '10:00' }), null, 'no title');
  assert.equal(eventData({ title: 'X', sd: '2026-12-16', st: '10:00', ed: '2026-12-16', et: '10:00' }), null, 'the end must be after the start');
  assert.equal(eventData({ title: 'X', allDay: true, sd: '2026-12-16', ed: '2026-12-15' }), null);
});

test('To-do: open items (late first, then by due), done ones, late count', () => {
  const now = new Date(2026, 11, 16, 12);
  const items = [
    { uid: '1', summary: 'Milk', status: 'needs_action' },
    { uid: '2', summary: 'Bills', status: 'needs_action', due: '2026-12-14' },
    { uid: '3', summary: 'Call', status: 'needs_action', due: new Date(2026, 11, 16, 15).toISOString() },
    { uid: '4', summary: 'Old', status: 'completed', due: '2026-12-01' },
    { uid: '5', summary: 'Bread', status: 'needs_action' },
    { uid: '6', summary: 'Today', status: 'needs_action', due: '2026-12-16' },
  ];
  const S = todoSort(items, now);
  assert.deepEqual(S.open.map(x => x.summary), ['Bills', 'Today', 'Call', 'Milk', 'Bread']);
  assert.deepEqual(S.done.map(x => x.summary), ['Old']);
  assert.equal(S.late, 1, 'only Bills: a day today is not late, nor a time still to come');
  assert.ok(todoLate({ status: 'needs_action', due: new Date(2026, 11, 16, 11).toISOString() }, now), 'a time gone by');
  assert.ok(!todoLate(items[3], now), 'done: never late');
});

test('Online / Offline timeline: offline and back online per device, short drops left out', () => {
  const S = 1000, from = 1000 * S, now = 5000 * S, p = (s, t) => ({ s, lu: t / 1000 });
  const hist = {
    // a device with two entities: offline only while both are unavailable
    'switch.a': [p('on', from), p('unavailable', 1200 * S), p('on', 1800 * S)],
    'sensor.a': [p('5', from), p('unavailable', 1210 * S), p('7', 1790 * S)],
    // a blip of 10 s (left out with minOff 30), then still offline at the end
    'light.b': [p('off', from), p('unavailable', 2000 * S), p('off', 2010 * S), p('unavailable', 4000 * S)],
    // already offline when the window began: its return has no duration
    'switch.c': [p('unavailable', from), p('on', 3000 * S)],
  };
  const ev = tlEvents(hist, [{ key: 'A', ents: ['switch.a', 'sensor.a'] }, { key: 'B', ents: ['light.b'] }, { key: 'C', ents: ['switch.c'] }], from, now, 30);
  const sum = ev.filter(e => !e.hidden).map(e => `${e.key}:${e.kind}@${e.t / S}${e.dur != null ? `/${e.dur / S}` : ''}${e.open ? '!' : ''}`);
  assert.deepEqual(sum, ['B:off@4000!', 'C:on@3000', 'A:on@1790/580', 'A:off@1210/580']);
  assert.equal(tlEvents(hist, [{ key: 'B', ents: ['light.b'] }], from, now, 0).filter(e => e.kind === 'off').length, 2);
  // still offline for less than minOff: not shown yet
  assert.equal(tlEvents({ 'x.y': [p('on', from), p('unavailable', now - 5 * S)] }, [{ key: 'X', ents: ['x.y'] }], from, now, 30).length, 0);
});

test('Online / Offline timeline: ignore windows, Cloudflare tunnels, stability ranking', () => {
  assert.deepEqual(tlWindows('03:00-03:30, 23:55 - 00:10; bad, 7-8'), [[180, 210], [1435, 10], [420, 480]]);
  const at = (h, m) => { const d = new Date(2026, 10, 30, h, m); return +d; }, p = (s, t) => ({ s, lu: t / 1000 });
  const from = at(0, 0), now = at(23, 0), W = tlWindows('03:00-03:30');
  const hist = {
    'switch.r': [p('on', from), p('unavailable', at(3, 2)), p('on', at(3, 10)), p('unavailable', at(9, 0)), p('on', at(9, 20))], // nightly reboot (ignored), then a real drop
    'switch.s': [p('on', from), p('unavailable', at(3, 5)), p('on', at(4, 0))], // began in the window but outlasted it: shown
    'sensor.tun': [p('healthy', from), p('degraded', at(5, 0)), p('healthy', at(5, 30))],
  };
  const G = [{ key: 'R', ents: ['switch.r'] }, { key: 'S', ents: ['switch.s'] }, { key: 'T', kind: 'tunnel', ents: ['sensor.tun'] }];
  const ev = tlEvents(hist, G, from, now, 30, W);
  assert.deepEqual(ev.filter(e => e.kind === 'off').map(e => e.key).sort(), ['R', 'S', 'T']);
  assert.equal(ev.filter(e => e.key === 'R').length, 2, 'the reboot inside the window is left out');
  // ranking: by drops (one each here, so the longest downtime first), and by downtime
  const st = tlStats(ev, from, now, 'drops');
  assert.deepEqual(st.map(x => `${x.key}:${x.drops}/${x.down / 6e4}`), ['S:1/55', 'T:1/30', 'R:1/20']);
  assert.ok(Math.abs(st[0].up - (1 - 55 / (23 * 60))) < 1e-9);
  // a device offline before the window began and still offline: no drop counted, but the whole window down
  const st2 = tlStats(tlEvents({ 'x.y': [p('unavailable', from)] }, [{ key: 'X', ents: ['x.y'] }], from, now, 30), from, now, 'downtime');
  assert.deepEqual(st2.map(x => [x.key, x.drops, x.up]), [['X', 0, 0]]);
});

test('Online / Offline timeline: every option of panels.timeline reaches the model (defaults and set)', () => {
  const T = cfg => buildModel({ panels: { timeline: cfg } }, hass).E.timeline, pick = t => ({ hours: t.hours, layout: t.layout, minOffline: t.minOffline, max: t.max, show: t.show, devices: t.devices, excludeDevices: t.excludeDevices, devicePulse: t.devicePulse, zigbee: t.zigbee, tunnels: t.tunnels, ranking: t.ranking, rankingSort: t.rankingSort, rankingRows: t.rankingRows, foldEvents: t.foldEvents });
  assert.deepEqual(pick(T(undefined)), { hours: 24, layout: 'split', minOffline: 30, max: 40, show: 'both', devices: [], excludeDevices: [], devicePulse: true, zigbee: true, tunnels: true, ranking: 'collapsed', rankingSort: 'drops', rankingRows: 3, foldEvents: 0 });
  assert.deepEqual(pick(T({ hours: 168, layout: 'auto', min_offline: 120, max_events: 5, show: 'offline', devices: ['d1'], exclude_devices: ['d2'], device_pulse: false, zigbee: false, tunnels: false, ranking: 'tabs', ranking_sort: 'downtime', ranking_rows: 7, fold_events: 10 })),
    { hours: 168, layout: 'auto', minOffline: 120, max: 5, show: 'offline', devices: ['d1'], excludeDevices: ['d2'], devicePulse: false, zigbee: false, tunnels: false, ranking: 'tabs', rankingSort: 'downtime', rankingRows: 7, foldEvents: 10 });
  assert.equal(T({ max_events: 1 }).max, 5, 'at least 5'); assert.equal(T({ max_events: 999 }).max, 200, 'at most 200'); assert.equal(T({ layout: 'list' }).layout, 'list');
  assert.equal(T({ ranking: 'below' }).rankingRows, 0, 'in full by default when not folded'); assert.equal(T({ ranking: 'below', ranking_rows: 2 }).rankingRows, 2); assert.equal(T({ ranking_rows: 0 }).rankingRows, 0);
});

test('Online / Offline timeline: pulse strip spans and Device Pulse ping sensors', () => {
  const S = 1000, from = 0, now = 10000 * S, p = (s, t) => ({ s, lu: t / 1000 });
  const hist = {
    'switch.a': [p('on', from), p('unavailable', 1000 * S), p('on', 1600 * S), p('unavailable', 9000 * S)], // a drop, then still offline
    'switch.c': [p('unavailable', from), p('on', 3000 * S)], // offline when the window began
    'switch.b': [p('on', from), p('unavailable', 5000 * S), p('on', 5010 * S)], // a 10 s blip: left out (minOff 30)
    'binary_sensor.d_ping': [p('on', from), p('off', 2000 * S), p('on', 2500 * S)], // Device Pulse: off = the pings failed
  };
  const G = [{ key: 'A', ents: ['switch.a'] }, { key: 'B', ents: ['switch.b'] }, { key: 'C', ents: ['switch.c'] }, { key: 'D', kind: 'pulse', ents: ['binary_sensor.d_ping'] }];
  const sp = tlSpans(tlEvents(hist, G, from, now, 30), from, now), f = k => (sp.get(k) || []).map(([a, b]) => `${a / S}-${b / S}`).join();
  assert.equal(f('A'), '1000-1600,9000-10000'); assert.equal(f('C'), '0-3000'); assert.equal(f('B'), '', 'the blip stays out of the strip'); assert.equal(f('D'), '2000-2500');
  assert.ok(tlIsOff({ kind: 'pulse' }, 'off') && tlIsOff({ kind: 'pulse' }, 'unavailable') && !tlIsOff({ kind: 'pulse' }, 'on') && !tlIsOff({}, 'off'));
  const st = a => ({ attributes: a });
  assert.ok(tlIsPulse('binary_sensor.nas_ping', { platform: 'device_pulse' }, st({ tag: 'ping_status', host: '10.0.0.2' })));
  assert.ok(!tlIsPulse('binary_sensor.all_devices_online', { platform: 'device_pulse' }, st({})), 'the network summary sensor is left out');
  assert.ok(!tlIsPulse('sensor.nas_failed_pings', { platform: 'device_pulse' }, st({ tag: 'ping_status' })) && !tlIsPulse('binary_sensor.x', { platform: 'ping' }, st({ host: 'x' })));
});

// kiosk mode: who gets Home Assistant's bars hidden
{
  const { kioskConfig, kioskDecide, kioskStore, kioskUrl } = await import('../src/kiosk.js');
  const admin = { id: 'a1', name: 'Mousa', is_admin: true }, kid = { id: 'k1', name: 'Kids tablet', is_admin: false }, guest = { id: 'g1', name: 'Guest', is_admin: false };
  const hid = (v, ctx) => { const d = kioskDecide(v, ctx); return `${d.header ? 'H' : ''}${d.sidebar ? 'S' : ''}` || '-'; };
  test('kiosk: off, shorthands and defaults', () => {
    assert.equal(kioskConfig(undefined), null); assert.equal(kioskConfig(false), null); assert.equal(kioskConfig('off'), null);
    assert.equal(hid(undefined, { user: kid }), '-');
    assert.equal(hid(true, { user: admin }), 'HS'); assert.equal(hid(true, { user: kid }), 'HS');
    assert.equal(hid('non_admins', { user: admin }), '-'); assert.equal(hid('non_admins', { user: kid }), 'HS');
    assert.equal(hid('header', { user: admin }), 'H'); assert.equal(hid('sidebar', { user: kid }), 'S');
    assert.equal(hid({}, { user: admin }), '-', 'object form: admins see everything by default'); assert.equal(hid({}, { user: kid }), 'HS', '…everyone else: both hidden');
  });
  test('kiosk: admins, everyone else and named people (by id or name, any case)', () => {
    const v = { admins: 'sidebar', others: 'header', users: { 'kids TABLET': 'both', g1: 'none' } };
    assert.equal(hid(v, { user: admin }), 'S'); assert.equal(hid(v, { user: kid }), 'HS'); assert.equal(hid(v, { user: guest }), '-');
    assert.equal(hid(v, { user: { id: 'x', name: 'Other', is_admin: false } }), 'H');
    assert.equal(hid({ users: [{ user: 'Mousa', hide: 'header' }, 'Guest'] }, { user: admin }), 'H', 'users as a list'); assert.equal(hid({ users: ['Guest'] }, { user: guest }), 'HS');
    assert.equal(hid({ admins: 'nonsense', others: 'header' }, { user: admin }), '-', 'an unknown value: the default');
  });
  test('kiosk: only on some devices, only while an entity is on', () => {
    const v = { others: 'both', devices: ['tablet'], entity: 'input_boolean.kiosk' };
    assert.equal(hid(v, { user: kid, device: 'tablet', entityState: 'on' }), 'HS');
    assert.equal(hid(v, { user: kid, device: 'phone', entityState: 'on' }), '-');
    assert.equal(hid(v, { user: kid, device: 'tablet', entityState: 'off' }), '-'); assert.equal(hid(v, { user: kid, device: 'tablet' }), '-', 'missing entity: off');
    assert.equal(hid({ devices: ['PC', 'toaster'] }, { user: kid, device: 'pc' }), 'HS');
  });
  test('kiosk: the URL, edit mode, the held title and the kiosk-mode plugin', () => {
    assert.equal(kioskUrl('?disable_km'), 'off'); assert.equal(kioskUrl('?kiosk=off'), 'off'); assert.equal(kioskUrl('?kiosk'), 'both'); assert.equal(kioskUrl('?hide_header'), 'header'); assert.equal(kioskUrl('?hide_sidebar&x=1'), 'sidebar'); assert.equal(kioskUrl(''), null);
    assert.equal(hid(true, { user: admin, search: '?disable_km' }), '-', 'the way back for an admin');
    assert.equal(hid(undefined, { user: admin, search: '?kiosk' }), 'HS', '?kiosk works without settings'); assert.equal(hid('non_admins', { user: admin, search: '?hide_header' }), 'H', 'the URL beats the settings');
    assert.equal(hid(true, { user: kid, editing: true }), '-', 'the dashboard being edited: the bars are shown');
    assert.equal(hid(true, { user: kid, peek: true }), '-', 'held title: the bars are back for a while');
    assert.equal(hid(true, { user: kid, plugin: true, dashKiosk: true }), '-', "the plugin's kiosk_mode block in the raw YAML decides");
    assert.equal(kioskDecide(true, { user: kid, plugin: true, dashKiosk: true }).why, 'plugin');
    assert.equal(hid(true, { user: kid, plugin: true }), 'HS', 'the plugin without its block: the card decides');
    assert.equal(hid(true, { user: kid, dashKiosk: true }), 'HS', 'a kiosk_mode block without the plugin does nothing: the card decides');
  });
  test('kiosk: stored without its defaults, short forms kept', () => {
    assert.equal(kioskStore(null), null);
    assert.equal(kioskStore(kioskConfig('non_admins')), 'non_admins'); assert.equal(kioskStore(kioskConfig(true)), true);
    assert.deepEqual(kioskStore({ admins: 'none', others: 'header', users: { k1: 'both' }, devices: ['phone', 'tablet', 'pc'], entity: '' }), { others: 'header', users: { k1: 'both' } });
    assert.deepEqual(kioskStore({ admins: 'both', others: 'both', users: {}, devices: ['tablet'], entity: 'input_boolean.k' }), { admins: 'both', devices: ['tablet'], entity: 'input_boolean.k' });
    for (const v of [true, 'non_admins', { others: 'header', users: { k1: 'both' } }, { admins: 'sidebar', devices: ['tablet'] }]) assert.deepEqual(kioskStore(kioskConfig(v)), v, JSON.stringify(v));
  });
  test('kiosk: the Modes switch (admins) and admins hidden', async () => {
    const { kioskTile, kioskHidesAdmins } = await import('../src/kiosk.js');
    assert.equal(kioskTile({ entity: 'input_boolean.k' }), 'input_boolean.k'); assert.equal(kioskTile({ entity: 'switch.k' }), 'switch.k');
    assert.equal(kioskTile({ entity: 'input_boolean.k', tile: false }), '', 'tile: false');
    assert.equal(kioskTile({ entity: 'binary_sensor.k' }), '', 'not one the card can switch'); assert.equal(kioskTile(true), ''); assert.equal(kioskTile(null), '');
    assert.deepEqual(kioskStore(kioskConfig({ entity: 'input_boolean.k', tile: false })), { entity: 'input_boolean.k', tile: false });
    assert.equal(kioskStore(kioskConfig({ tile: false })), 'non_admins', 'tile: false means nothing without an entity');
    assert.equal(kioskHidesAdmins('non_admins'), false); assert.equal(kioskHidesAdmins(true), true); assert.equal(kioskHidesAdmins({ admins: 'header' }), true);
    assert.equal(kioskHidesAdmins({ users: { mousa: 'both' } }, [{ id: 'a1', name: 'Mousa' }]), true, 'an admin with their own setting');
    assert.equal(kioskHidesAdmins({ users: { mousa: 'none' } }, [{ id: 'a1', name: 'Mousa' }]), false);
  });
}

test('HA Repairs: the entities the config names, with where', () => {
  const cfg = { house: { rooms: [{ area: 'living', light_fx: { 'light.living_led': 'strip' }, climate: 'climate.ac' }, { name: 'Balcony', model: 'file.glb' }],
    doors: [{ entity: 'binary_sensor.front', from: [0, 0], to: [1, 0] }] },
    panels: { security: { locks: ['lock.front', { entity: 'lock.back', name: 'Back' }] }, attention: { exclude_entities: ['light.hidden'], battery_extra: { 'sensor.phone_battery': 20 } },
      irrigation: { notification: 'notify.mobile_app_x' }, water: { tank: 'sensor.tank' } } };
  const m = configEntities(cfg, hass.areas);
  assert.ok(!m.has('light.living_led'), 'how a light is drawn: not a use of it');
  assert.deepEqual(m.get('climate.ac'), ['Room: Living Room']);
  assert.deepEqual(m.get('binary_sensor.front'), ['Doors']);
  assert.deepEqual(m.get('lock.back'), ['Security']);
  assert.deepEqual(m.get('sensor.phone_battery'), ['Needs Attention']);
  assert.ok(!m.has('light.hidden') && !m.has('notify.mobile_app_x') && !m.has('file.glb'), 'hidden ones, actions and file names left out');
  // only named, not shown: names given on this dashboard, how a light is drawn / placed, the order of rows
  const m2 = configEntities({ names: { 'valve.zone_1': 'Zone 1' }, room_order: { a: ['light.o1'] },
    house: { rooms: [{ name: 'A', lights: ['light.shown'], names: { 'light.n': 'N' }, light_names: { 'light.ln': 'LN' }, motion_names: { 'binary_sensor.m': 'M' },
      light_fx: { 'light.fx': 'strip' }, light_place: { 'light.pl': 'n' }, color_lights: ['light.c'], simple_lights: ['light.s'], order: ['light.o2'] }] } });
  assert.deepEqual([...m2.keys()], ['light.shown']);
  // always on now: the old switch is dropped from the config (at the top level and under Needs Attention)
  assert.deepEqual(cleanConfig({ ha_repairs: true, panels: { attention: { ha_repairs: true, tunnels: false } } }), { panels: { attention: { tunnels: false } } });
  assert.ok(isEntityId('sensor.x_1') && !isEntityId('mdi:home') && !isEntityId('sensor.X'));
});
test('HA Repairs: unknown and disabled entities (not unavailable ones); one issue per dashboard and kind, kept up to date, removed when back', () => {
  const used = new Map([['light.a', ['Room: A']], ['light.gone', ['Room: A']], ['light.nl', ['Security']], ['light.dis', ['Modes']], ['light.ok', ['Modes']]]);
  const states = { 'light.a': { state: 'unavailable', last_changed: '2026-12-09T11:30:00Z' }, 'light.ok': { state: 'on' }, 'light.gone_lamp': { state: 'on' } };
  const reg = { 'light.a': {}, 'light.nl': {}, 'light.dis': { disabled_by: 'user' } };
  // missing (not in the registry) and disabled; unavailable or not loaded by its integration: not reported (Needs Attention lists them)
  const b = brokenEntities(used, states, reg);
  assert.deepEqual(b.map(x => [x.id, x.why]), [['light.gone', 'missing'], ['light.dis', 'disabled']]);
  const sent = {}, p1 = repairsPlan(b, [], 'home', { sent });
  assert.deepEqual(p1.create.map(g => [g.issue_id, g.items.map(x => x.id)]), [['sweet_home_4_home___unknown', ['light.gone']], ['sweet_home_4_home___disabled', ['light.dis']]]);
  // raised: not sent again while its list is the same; sent again (same issue) once another entity joins it
  for (const g of p1.create) sent[g.issue_id] = g.sig;
  const raised = p1.create.map(g => ({ issue_id: 'user_' + g.issue_id }));
  assert.deepEqual(repairsPlan(b, raised, 'home', { sent }).create, []);
  const b2 = brokenEntities(new Map([...used, ['light.gone2', ['Doors']]]), states, reg);
  assert.deepEqual(repairsPlan(b2, raised, 'home', { sent }).create.map(g => [g.issue_id, g.items.map(x => x.id)]), [['sweet_home_4_home___unknown', ['light.gone', 'light.gone2']]]);
  // one Spook already lists as unknown is left out; an issue the user ignored is left as it is
  assert.deepEqual(repairsPlan(b, [{ issue_id: 'user_sweet_home_4_home___disabled', ignored: true }], 'home', { skip: new Set(['light.gone']) }).create, []);
  // the "Unavailable entities used in" issues raised before are removed, on any dashboard
  assert.deepEqual(issueOf('user_sweet_home_4_dashboard_home___unavailable'), { old: true });
  assert.deepEqual(repairsPlan(b, [...raised, { issue_id: 'user_sweet_home_4_other___unavailable' }], 'home', { sent }).remove, ['sweet_home_4_other___unavailable']);
  assert.deepEqual(brokenEntities(used, states, {}), [], 'the entity registry not loaded yet: nothing');
  assert.equal(issueIdOf('unknown', 'dashboard-home'), 'sweet_home_4_dashboard_home___unknown');
  assert.deepEqual(issueOf('user_sweet_home_4_dashboard_home___disabled'), { dash: 'dashboard_home', kind: 'disabled' });
  assert.deepEqual(issueOf('user_sweet_home_3_home___light__a'), { old: true }, 'one issue per entity (formats 1–3)');
  assert.equal(issueOf('user_battery_low'), null);
  assert.equal(dashKey('dashboard-home'), 'dashboard_home'); assert.equal(dashKey(''), 'lovelace');
  // the older one-per-entity issues are removed; another dashboard's issues are left alone; an issue with nothing left goes
  const re = repairsPlan(b, [{ issue_id: 'user_sweet_home_light__a' }, { issue_id: 'user_sweet_home_3_home___light__gone' }, { issue_id: 'user_sweet_home_4_other___unknown' }, { issue_id: 'user_sweet_home_4_home___unknown' }], 'home');
  assert.deepEqual(re.remove, ['sweet_home_light__a', 'sweet_home_3_home___light__gone']);
  const fine = brokenEntities(new Map([['light.ok', ['Modes']], ['light.a', ['Modes']]]), states, reg);
  assert.deepEqual(repairsPlan(fine, [{ issue_id: 'user_sweet_home_4_home___unknown' }, { issue_id: 'user_sweet_home_4_other___unknown' }], 'home').remove, ['sweet_home_4_home___unknown']);
  // "did you mean": the entity of the same kind whose name starts the same
  assert.equal(similarEntity('light.gone', states), 'light.gone_lamp'); assert.equal(similarEntity('light.xyz', states), null);
  assert.deepEqual(brokenEntities(used, {}, reg), [], 'not connected yet: nothing');
});

test('car: the model list, guessing the model from a device, its kind', () => {
  assert.ok(CAR_MODELS.length > 50 && new Set(CAR_MODELS.map(m => m.key)).size === CAR_MODELS.length, 'keys are unique');
  assert.equal(carModel('byd_atto_3').body, 'suv'); assert.equal(carModel('nope'), null);
  assert.equal(guessModel('BYD', 'ATTO 3'), 'byd_atto_3'); assert.equal(guessModel('Tesla', 'Model Y Long Range'), 'tesla_model_y');
  assert.equal(guessModel('Tesla', 'Model 3'), 'tesla_model_3'); assert.equal(guessModel('My phone'), null); assert.equal(guessModel(), null);
  assert.equal(carKind(carModel('byd_atto_3')), 'Electric SUV');
});
test('car: entities found on the car’s device by role', () => {
  const e = (id, text = '', dc) => ({ id, text, dc });
  const f = carFind([
    e('sensor.atto_battery', 'Battery', 'battery'), e('sensor.atto_battery_power', 'Battery power', 'power'), e('sensor.atto_range', 'Range'), e('sensor.atto_odometer', 'Odometer'),
    e('lock.atto_doors', 'Doors'), e('device_tracker.atto_location', 'Location'), e('sensor.atto_tire_pressure_front_left', '', 'pressure'), e('sensor.atto_tire_pressure_rear_right', '', 'pressure'),
    e('binary_sensor.atto_door_front_left', '', 'door'), e('binary_sensor.atto_charge_port', 'Charge port', 'door'), e('cover.atto_trunk', 'Trunk'), e('climate.atto', 'HVAC'),
    e('select.atto_seat_heater_front_left', 'Seat heater front left'), e('select.atto_seat_heater_front_right', 'Seat heater front right'), e('switch.atto_steering_wheel_heater', 'Steering wheel heater'),
    e('button.atto_flash_lights', 'Flash lights'), e('sensor.atto_outside_temperature', 'Outside temperature', 'temperature'), e('sensor.atto_inside_temperature', 'Inside temperature', 'temperature'),
  ]);
  assert.equal(f.battery, 'sensor.atto_battery', 'the battery level, not its power'); assert.equal(f.range, 'sensor.atto_range'); assert.equal(f.odometer, 'sensor.atto_odometer');
  assert.equal(f.lock, 'lock.atto_doors'); assert.equal(f.location, 'device_tracker.atto_location'); assert.equal(f.boot, 'cover.atto_trunk'); assert.equal(f.climate, 'climate.atto');
  assert.deepEqual(f.tires, { fl: 'sensor.atto_tire_pressure_front_left', rr: 'sensor.atto_tire_pressure_rear_right' });
  assert.deepEqual(f.doors, ['binary_sensor.atto_door_front_left'], 'the charge port is not a door');
  assert.equal(f.seat_heat_driver, 'select.atto_seat_heater_front_left'); assert.equal(f.seat_heat_passenger, 'select.atto_seat_heater_front_right');
  assert.equal(f.steering_heat, 'switch.atto_steering_wheel_heater'); assert.equal(f.flash, 'button.atto_flash_lights');
  assert.equal(f.outside_temp, 'sensor.atto_outside_temperature'); assert.equal(f.inside_temp, 'sensor.atto_inside_temperature');
});
test('car: charging controls, health and fuel found on the device', () => {
  const e = (id, text = '', dc) => ({ id, text, dc });
  const f = carFind([
    e('sensor.model_y_battery_level', 'Battery level', 'battery'), e('switch.model_y_charge', 'Charge'), e('binary_sensor.model_y_charging', 'Charging', 'battery_charging'),
    e('number.model_y_charge_limit', 'Charge limit'), e('number.model_y_charge_current', 'Charge current'), e('sensor.model_y_12v_battery', '12V battery', 'voltage'),
    e('sensor.model_y_next_service', 'Next service', 'timestamp'), e('update.model_y_software', 'Software'), e('sensor.model_y_range', 'Range'), e('sensor.model_y_sentry_mode', 'Sentry mode'),
  ]);
  assert.equal(f.charge_switch, 'switch.model_y_charge'); assert.equal(f.charging, 'binary_sensor.model_y_charging'); assert.equal(f.battery, 'sensor.model_y_battery_level');
  assert.equal(f.charge_limit, 'number.model_y_charge_limit'); assert.equal(f.charge_current, 'number.model_y_charge_current');
  assert.equal(f.battery_12v, 'sensor.model_y_12v_battery'); assert.equal(f.service, 'sensor.model_y_next_service', '"model" is not the word "mode"'); assert.equal(f.software, 'update.model_y_software');
  const g = carFind([e('sensor.golf_fuel_level', 'Fuel level'), e('sensor.golf_fuel_range', 'Fuel range'), e('sensor.golf_range', 'Range'), e('button.golf_start_charging', 'Start charging'), e('button.golf_stop_charging', 'Stop charging'), e('sensor.golf_service_status', 'Service status')]);
  assert.equal(g.fuel, 'sensor.golf_fuel_level'); assert.equal(g.fuel_range, 'sensor.golf_fuel_range'); assert.equal(g.range, 'sensor.golf_range', 'the EV range is not the fuel range');
  assert.equal(g.charge_start, 'button.golf_start_charging'); assert.equal(g.charge_stop, 'button.golf_stop_charging'); assert.equal(g.service, undefined, 'a service status is not the next service');
});
test('car: seat levels and the step a tap makes (off → low → high → off)', () => {
  const sel = (state, options = ['off', 'low', 'medium', 'high']) => ({ entity_id: 'select.seat', state, attributes: { options } });
  assert.deepEqual(seatLevel(sel('medium')), { level: 2, max: 3 }); assert.deepEqual(seatLevel(sel('off')), { level: 0, max: 3 });
  assert.deepEqual(seatStep(sel('low')), ['select', 'select_option', { option: 'medium' }]); assert.deepEqual(seatStep(sel('high')), ['select', 'select_option', { option: 'off' }]);
  const num = state => ({ entity_id: 'number.seat', state, attributes: { min: 0, max: 3, step: 1 } });
  assert.deepEqual(seatLevel(num('1')), { level: 1, max: 3 }); assert.deepEqual(seatStep(num('3')), ['number', 'set_value', { value: 0 }]); assert.deepEqual(seatStep(num('1')), ['number', 'set_value', { value: 2 }]);
  assert.deepEqual(seatLevel({ entity_id: 'switch.wheel', state: 'on' }), { level: 1, max: 1 }); assert.deepEqual(seatLevel(null), { level: 0, max: 0 });
  assert.equal(levelWord(0, 3), 'Off'); assert.equal(levelWord(1, 1), 'On'); assert.equal(levelWord(2, 2), 'High'); assert.equal(levelWord(2, 3), 'Medium');
});
test('car: since the last charge, from the charging history or the battery alone', () => {
  const h = 3600e3, now = 100 * h;
  // charged to 90 %, unplugged 20 h ago, driven 120 km down to 70 %
  const charging = [[60 * h, false], [70 * h, true], [80 * h, false]], battery = [[60 * h, 40], [79 * h, 89], [80 * h, 90], [90 * h, 80], [now, 70]], odo = [[60 * h, 1000], [80 * h, 1000], [now, 1120]];
  const r = sinceCharge({ charging, battery, odo, now, capacity: 60 });
  assert.equal(r.charging, false); assert.equal(r.at, 80 * h); assert.equal(r.level, 90); assert.equal(r.used, 20); assert.equal(r.driven, 120);
  assert.equal(r.kwh, 12); assert.equal(r.per100, 10); assert.equal(r.perFull, 600);
  const c = sinceCharge({ charging: [...charging, [95 * h, true]], battery: [...battery.slice(0, -1), [95 * h, 60], [now, 75]], now });
  assert.equal(c.charging, true); assert.equal(c.at, 95 * h); assert.equal(c.added, 15);
  const b = sinceCharge({ battery: [[0, 30], [10 * h, 85], [20 * h, 70]], now: 20 * h }); // no charging sensor: the battery's last peak
  assert.equal(b.at, 10 * h); assert.equal(b.level, 85); assert.equal(b.used, 15); assert.equal(b.driven, null);
  assert.equal(sinceCharge({ battery: [] }), null); assert.equal(sinceCharge({ battery: [[0, 50], [h, 49]] }), null, 'never charged: nothing');
});

console.log('christmas');
test('christmas: on, off, or only in the season (1 December to 6 January, the default)', () => {
  assert.equal(xmasMode(true), 'on'); assert.equal(xmasMode('on'), 'on'); assert.equal(xmasMode('season'), 'season');
  for (const v of [false, 'off']) assert.equal(xmasMode(v), '');
  for (const v of [undefined, null, '', 1, {}]) assert.equal(xmasMode(v), 'season');
  const at = (m, d) => new Date(2026, m, d, 12);
  assert.ok(xmasOn({ christmas: true }, at(6, 1)), 'always on, in July too');
  assert.ok(xmasOn({}, at(11, 25)) && xmasOn(null, at(0, 6)), 'on in the season when not set');
  assert.ok(!xmasOn({}, at(6, 1)) && !xmasOn(null, at(0, 7)), 'not set: off out of the season');
  assert.ok(!xmasOn({ christmas: false }, at(11, 25)) && !xmasOn({ christmas: 'off' }, at(11, 25)), 'turned off: off in the season too');
  assert.ok(xmasOn({ christmas: 'season' }, at(11, 1)) && xmasOn({ christmas: 'season' }, at(11, 31)) && xmasOn({ christmas: 'season' }, at(0, 6)));
  assert.ok(!xmasOn({ christmas: 'season' }, at(10, 30)) && !xmasOn({ christmas: 'season' }, at(0, 7)));
});
test('christmas: string lights along the outside walls only, just outside them', () => {
  const rooms = [{ id: 'a', name: 'Living', level: 0, rects: [[0, 0, 4, 3]] }, { id: 'b', name: 'Kitchen', level: 0, rects: [[4, 0, 7, 3]] }];
  const walls = [[0, 0, 4, 0, 'wall', 0], [4, 0, 4, 3, 'wall', 0], [0, 0, 0, 3, 'win', 0], [7, 0, 7, 3, 'fence', 0], [0, 3, 4, 3, 'wall', 0], [0, 6, 4, 6, 'wall', 0]];
  const out = outerWalls([...walls, [4, 3, 7, 3, 'wall', 0]], [...rooms, { id: 'g', name: 'Garden', level: 0, rects: [[0, 3, 7, 6]] }]);
  assert.equal(out.length, 4, "the wall between the two rooms, the fence and the garden's far edge are left out; the walls onto the garden count");
  assert.equal(outerWalls(walls, rooms).length, 3);
  const top = outerWalls(walls, rooms).find(s => s.z1 === 0 && s.z2 === 0); assert.deepEqual([Math.round(top.ox), Math.round(top.oz)], [0, -1], 'the outside of the top wall is towards -z');
  const left = outerWalls(walls, rooms).find(s => s.x1 === 0 && s.x2 === 0); assert.deepEqual([Math.round(left.ox), Math.round(left.oz)], [-1, 0]);
  const b = bulbsAlong(outerWalls(walls, rooms), 0.5);
  assert.equal(b.length, 8 + 6 + 8);
  assert.ok(b.every(p => p.z < 0.01 || p.x < 0.01 || p.z > 2.99), 'every bulb sits on an outside wall');
  assert.ok(b.filter(p => p.z < 0.01).every(p => p.z < 0 && p.z > -0.2), 'just outside the wall');
  assert.deepEqual(b.slice(0, 5).map(p => p.c), BULB_COLORS, 'the colours take turns');
});
test('christmas: the tree goes in the living room, in the corner furthest from its furniture', () => {
  const rooms = [{ id: 'k', name: 'Kitchen', rects: [[0, 0, 6, 6]] }, { id: 'l', name: 'Living room', rects: [[6, 0, 10, 4]] }, { id: 'g', name: 'Garden', rects: [[0, 6, 20, 20]] }];
  const s = treeSpot(rooms, [{ room: 'l', x: 6.5, z: 0.5 }, { room: 'l', x: 9.5, z: 0.5 }]);
  assert.equal(s.room, 'l'); assert.deepEqual([s.x, s.z], [6.45, 3.55]);
  const t2 = treeSpot([rooms[0], rooms[2]]); assert.equal(t2.room, 'k', 'no living room: the largest indoor room (not the garden)');
  assert.equal(treeSpot([{ id: 'x', name: 'Closet', rects: [[0, 0, 1, 1]] }]), null, 'too small');
  assert.equal(treeSpot([]), null);
});

test("christmas: the cards' pictures (garland, hat, wreath, pine and holly corners, swag, snow, fairy lights) and their CSS", () => {
  const all = [garland(), santaHat(), wreath(), holly(0), holly(270), snowCorner(), snowCorner(true), snowStrip(), snowCap(), cornerSprig(), cornerSprig(true), warmStrand(), warmStrand(true), sideStrand(), sideStrand(true), swag(), hollyBadge()];
  for (const s of all) { assert.ok(/^<svg [^>]*xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(s) && s.endsWith('</svg>')); assert.ok(!/NaN|undefined|Infinity/.test(s), s.slice(0, 80)); }
  assert.equal(garland(), garland(), 'the same picture every time');
  assert.ok(garland().length < 30000, 'the garland stays small');
  const css = xmasCss();
  assert.ok(!/\$\{|NaN|undefined/.test(css) && (css.match(/url\("data:image\/svg\+xml,/g) || []).length === 19, 'every picture is in the CSS, the shared ones once (as variables)');
  assert.ok(css.length < 90000, 'small enough: ' + css.length);
  assert.ok(!/bow|hollySmall/.test(css) && !/\.tb \.ti::after/.test(css) && !/\.title b::after/.test(css), 'no bows under the tab icons, no holly after titles');
  assert.ok(/left 6px top 76px\/26px 180px no-repeat/.test(css) && sideStrand().includes('M3 0Q17 45 3 90Q17 135 3 180'), 'the side lights: two loops, the wire through every bulb');
  assert.ok(/:is\(\.sheet,\.drawer\)::before\{[^}]*z-index:5/.test(css), "popups: the decorations in front of the popup's sticky header (z-index 3)");
  assert.ok(/^url\("data:image\/svg\+xml,<svg xmlns='http:\/\/www\.w3\.org\/2000\/svg'/.test(svgUrl(santaHat()).replace(/%3C/g, '<')) && !/["#<>]/.test(svgUrl(garland()).slice(5, -2)), 'escaped for a CSS url()');
  assert.ok(/:host\(\[xmas\]\) \.top::after/.test(css) && /\.person:last-child::before/.test(css) && /\.tb\.on \.ti::before/.test(css) && /\.viewport::after/.test(css) && /\.n-home::after/.test(css) && /\.kpis>div::before/.test(css) && /--xmas-card/.test(css) && /:is\(\.sheet,\.drawer\)::before/.test(css));
});
// View only: whole tabs, whole cards and single entities locked (or allowed), on top of the kinds allowed
{
  const { viewMay, viewList } = await import('../src/viewonly.js');
  test('view only: which rule wins (entity allowed, entity locked, card, tab, kind)', () => {
    const R = { allow: ['lights'], lockTabs: ['security'], lockCards: ['irrigation'], lockIds: ['lock.front_door', 'light.porch'], allowIds: ['switch.kids_fan', 'light.kids'] };
    const may = (kind, ids, tab, card) => viewMay({ kind, ids, tab, card, ...R });
    assert.equal(may(null, [], 'security', 'security'), true, 'nothing to guard (a refresh)');
    assert.equal(may('lights', ['light.kitchen'], 'home', 'glance'), true, 'an allowed kind');
    assert.equal(may('switches', ['switch.coffee'], 'home', 'glance'), false, 'a kind not allowed');
    assert.equal(may('lights', ['light.hall'], 'security', 'security'), false, 'a locked tab, even for an allowed kind');
    assert.equal(may('lights', ['light.hall'], 'water', 'irrigation'), false, 'a locked card');
    assert.equal(may('lights', ['light.hall'], 'water', 'water'), true, 'another card on the same tab');
    assert.equal(may('lights', ['light.porch'], 'home', 'glance'), false, 'an entity locked everywhere');
    assert.equal(may('switches', ['switch.kids_fan'], 'security', 'security'), true, 'an allowed entity in a locked tab, of a kind not allowed');
    assert.equal(may('lights', ['light.kids', 'light.porch'], 'home', 'glance'), false, 'several entities: each must pass');
    assert.equal(may('lights', ['light.kids', 'light.hall'], 'security', null), false, 'one allowed is not enough in a locked tab');
    assert.equal(may('lights', ['Light.Kitchen'], 'home', null), true, 'entity ids in any case');
    assert.equal(may('system', [], undefined, undefined), false, 'no tap recorded: only the kind counts');
    assert.equal(viewMay({ kind: 'lights', ids: ['light.a'], allow: ['lights'] }), true, 'the older view_allow: as before');
    const L = { lockTabs: ['security'], lockCards: ['modes'], lockIds: ['lock.front_door'] }; // no view_allow: what isn't locked works
    assert.equal(viewMay({ kind: 'switches', ids: ['switch.coffee'], tab: 'home', card: 'glance', ...L }), true, 'not locked: any kind');
    assert.equal(viewMay({ kind: 'system', ids: [], ...L }), true, 'nothing locked, no tap');
    assert.equal(viewMay({ kind: 'lights', ids: ['light.a'], tab: 'security', ...L }), false, 'a locked tab');
    assert.equal(viewMay({ kind: 'lights', ids: ['light.a'], tab: 'home', card: 'modes', ...L }), false, 'a locked card');
    assert.equal(viewMay({ kind: 'locks', ids: ['lock.front_door'], tab: 'home', ...L }), false, 'a locked device');
    assert.equal(viewMay({ kind: 'system-unlock' }), false, 'the View only chip always asks for the PIN');
  });
  test('view only: config lists', () => {
    assert.deepEqual(viewList(undefined), []); assert.deepEqual(viewList(''), []); assert.deepEqual(viewList('Security'), ['security']);
    assert.deepEqual(viewList([' Lock.Front ', null, '']), ['lock.front']);
  });
}

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall model tests passed');

test('Charging card: the car from the side, drawn from its body style and colour', () => {
  const bodies = Object.keys(CAR_BODIES), d = b => /class="body" d="([^"]+)"/.exec(carSide({ body: b, color: '#dc2626' }))[1];
  assert.equal(new Set(bodies.map(d)).size, bodies.length, 'each body style has its own outline');
  const m3 = carSide(carModel('tesla_model_3'), true);
  assert.ok(m3.includes('stop-color="#e8eaec"') && m3.includes('class="roofk"') && /class="cbarf"[^>]*width="64"/.test(m3), 'the colour, the glass roof, charging');
  assert.ok(!/NaN|undefined/.test(bodies.map(b => carSide({ body: b }) + carSide({ body: b, roof: 'black' })).join('')), 'every number drawn');
  assert.ok(carSide({ body: 'suv' }).includes('class="rail"') && !carSide({ body: 'sedan' }).includes('class="rail"'));
});

// roof: sloped ceilings over a floor, dormers and skylights
{
  const { roofsOf, roofHeight } = await import('../src/model.js');
  assert.deepEqual(roofsOf(null), []);
  assert.deepEqual(roofsOf([{ at: 1 }]), [], 'a roof needs its ridge position and height');
  const R = roofsOf({ level: 1, ridge: 'x', at: 5, height: 4, pitch: [45, 60], dormers: [[2, 0, 4, 3]], skylights: [[8, 6, 7, 7]] });
  assert.equal(R.length, 1); assert.equal(R[0].ridge, 'x'); assert.deepEqual(R[0].skylights, [[7, 6, 8, 7]], 'corners in any order');
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(near(roofHeight(R, 1, 10, 5), 4), 'under the ridge');
  assert.ok(near(roofHeight(R, 1, 10, 3), 2), '45° on the side towards the lower z');
  assert.ok(near(roofHeight(R, 1, 10, 6), 4 - Math.tan(Math.PI / 3)), '60° on the other side');
  assert.equal(roofHeight(R, 1, 3, 1), Infinity, 'a dormer with no ceiling of its own: no slope');
  assert.equal(roofHeight(R, 0, 10, 3), Infinity, 'other floors have no roof');
  const Z = roofsOf({ ridge: 'z', at: 2, height: 3, pitch: 45, dormers: [[0, 0, 1, 1, 2.5]] });
  assert.ok(near(roofHeight(Z, 0, 1, 9), 2), 'ridge along z: the slope runs across x');
  assert.ok(near(roofHeight(Z, 0, 0.5, 0.5), 2.5), 'a dormer with a flat ceiling');
  console.log('roof ok');
}

// the editor's roof form: dormers and skylights by where they are along the ridge, and back to plan rectangles
{
  globalThis.HTMLElement ||= class {}; globalThis.customElements ||= { define() {}, get() {} };
  const { roofForm, roofFromForm } = await import('../src/editor.js');
  const rooms = [{ level: 1, rects: [[0, 0, 10, 8]] }];
  const off = roofForm({ rooms }, rooms);
  assert.equal(off.roof_on, false); assert.equal(off.roof_level, '1', 'a new roof goes over the top floor'); assert.equal(off.roof_at, 4, 'with its ridge in the middle');
  assert.equal(roofFromForm(off, rooms), null);
  const R = roofFromForm({ ...off, roof_on: true, roof_height: 4, roof_pitch_a: 45, roof_pitch_b: 45, roof_dormers: [{ from: 6, to: 2, side: 'a' }], roof_skylights: [{ from: 7, to: 8, side: 'b', low: 1, high: 2 }] }, rooms);
  assert.deepEqual(R, { level: 1, ridge: 'x', at: 4, height: 4, pitch: 45, dormers: [[2, -1, 6, 4]], skylights: [[7, 6, 8, 7]] });
  const back = roofForm({ rooms, roof: R }, rooms);
  assert.deepEqual(back.roof_dormers, [{ from: 2, to: 6, side: 'a' }]); assert.deepEqual(back.roof_skylights, [{ from: 7, to: 8, side: 'b', low: 1, high: 2 }]);
  const Z = roofFromForm({ ...back, roof_ridge: 'z', roof_at: 5, roof_dormers: [{ from: 1, to: 3, side: 'b', height: 2.6 }], roof_skylights: [] }, rooms);
  assert.deepEqual(Z.dormers, [[5, 1, 11, 3, 2.6]], 'ridge top to bottom: along z, the sides are left and right');
  console.log('roof form ok');
}

// exterior: floors stacked, the outline of a floor (gaps between rooms closed), the roof's top outside, PV modules, flat roofs
{
  const X = await import('../src/exterior.js');
  const S = X.storeys([{ level: -1 }, { level: 0 }, { level: 1, height: 3 }], 2.75);
  assert.deepEqual(S.y, { '-1': -2.75, 0: 0, 1: 2.75 }); assert.equal(S.height[1], 3);
  // two rooms with a 0.1 m gap (the inner wall) make one outline of four outer walls
  const o = X.outline([[0, 0, 4, 5], [4.1, 0, 8, 5]]);
  assert.equal(o.length, 4, 'the gap between the rooms is no wall: ' + JSON.stringify(o));
  assert.ok(o.some(s => s[5] === -1 && s[1] === 0 && s[0] === 0 && s[2] === 8), 'the north wall runs the whole width, facing north');
  const L = X.outline([[0, 0, 4, 4], [0, 4, 8, 8]]);
  assert.equal(L.length, 6, 'an L shape has six walls');
  const R = { level: 1, ridge: 'x', at: 4, height: 4, tan: [1, 1], dormers: [[2, 0, 6, 4]], skylights: [] };
  assert.ok(Math.abs(X.roofTop([R], 1, 1, 2) - (2 + X.ROOF_T)) < 1e-9, 'the slope outside: the ceiling plus the roof');
  assert.ok(Math.abs(X.roofTop([R], 1, 3, 1) - (2.4 + 0.15 + X.ROOF_T)) < 1e-9, 'a dormer: its flat top');
  assert.ok(Math.abs(X.roofTop([R], 1, 3, 3.9) - (4 - 0.1 + X.ROOF_T)) < 1e-9, 'a dormer where the slope is higher: the slope');
  const pv = X.pvModules({ ...R, dormers: [] }, [0, 5, 10, 8], [[4, 5, 5, 6]], 1, 1.5, 0);
  assert.equal(pv.length, 17, '10 × 2 modules, the three touching the skylight (with a little room around it) left out');
  assert.deepEqual(X.flatRoofs([[0, 0, 4, 4], [10, 0, 14, 4]], [[0, 0, 4, 4]], []), [[10, 0, 14, 4]], 'the room nothing stands on gets a flat roof');
  const gl = X.gridLines(0, 2, 0.5, [1.2]);
  assert.ok(gl.includes(1.199) && gl.includes(1.201) && gl[0] === 0 && gl[gl.length - 1] === 2, 'grid lines with a break twin');
  console.log('exterior ok');
}
