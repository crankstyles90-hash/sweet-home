// Browser tests: the card and the card editor on the test page (made-up home, no WebGL needed).
// Run with `node test/e2e.mjs` after `npm run build` (part of `npm test`). Needs Playwright's Chromium
// (`npx playwright install chromium` once).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
  try { const body = await readFile(join(root, path.endsWith('/') || !path ? join(path, 'index.html') : path)); res.writeHead(200, { 'content-type': TYPES[extname(path)] || (path.endsWith('/') ? 'text/html' : 'application/octet-stream') }); res.end(body); }
  catch (e) { res.writeHead(404); res.end(); }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/test/`;

let failed = 0;
const check = (name, ok, info = '') => { if (ok) console.log('  ok  ', name); else { failed++; console.log('  FAIL', name, info); } };
const browser = await chromium.launch();

async function open(query, viewport = { width: 1500, height: 2200 }) {
  const p = await browser.newPage({ viewport });
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  p.outside = []; p.on('request', r => { if (!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url())) p.outside.push(r.url()); });
  await p.goto(base + query); await p.waitForFunction(() => window.ready); await p.waitForFunction(() => window.card._three, null, { timeout: 15000 });
  return p;
}

  // card-mod puts a <card-mod> element (holding the card_mod styles) inside the card: it must survive the card's redraws
  const cardModSurvives = pg => pg.evaluate(async () => {
    const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms)), cfg0 = card._config, out = {};
    const cm = document.createElement('card-mod'); cm.innerHTML = '<style>:host{--teal:rgb(1, 2, 3)}</style>'; R.appendChild(cm);
    const teal = () => getComputedStyle(card).getPropertyValue('--teal').trim();
    out.applied = teal() === 'rgb(1, 2, 3)';
    card.setConfig({ ...cfg0, title: 'Renamed' }); await wait(700); // a soft redraw (the house is the same)
    out.soft = cm.isConnected && cm.parentNode === R && teal() === 'rgb(1, 2, 3)' && R.querySelectorAll('card-mod').length === 1;
    card.setConfig({ ...cfg0, house: { ...(cfg0.house || {}), wall_height: 1.2 } }); await wait(1200); // the house changed: rebuilt
    out.hard = cm.isConnected && teal() === 'rgb(1, 2, 3)' && R.querySelectorAll('card-mod').length === 1;
    card.setConfig(cfg0); await wait(1200); cm.remove();
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  });
try {
  console.log('card');
  let p = await open('?config=demo');
  check('two floors and a floor switch', await p.evaluate(() => card._model.levels.length === 2 && card.shadowRoot.querySelectorAll('[data-act=level]').length === 2));
  await p.evaluate(() => card.shadowRoot.querySelector('[data-act=level][data-level="1"]').click());
  check('switching floors', await p.evaluate(() => card._level === 1 && card._three.level === 1));
  // the dashboard is edited and saved: Home Assistant puts a new card in place of this one, which takes over its 3D
  // view; a room left open must still show its panel (it showed as an empty bar over the view)
  check('dashboard saved with a room open: the new card keeps the 3D view and the room panel has its content', await p.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms)), old = card, rid = 'living_room';
    old._setTab('home'); old._select(rid); await wait(300);
    const sc = old._three; old.editMode = true;
    const el = document.createElement(old.localName); el.setConfig(JSON.parse(JSON.stringify(old._config)));
    old.remove(); document.body.appendChild(el); el.hass = window.hassObj; window.card = el; await wait(900);
    const R = el.shadowRoot, drs = R.querySelectorAll('#drawer'), dr = drs[0], sec = el._sections.find(x => x.el.id === 'drawer');
    const ok = el._three === sc && drs.length === 1 && dr.classList.contains('open') && dr.textContent.trim().length > 0 && sec?.el === dr && el._sel === rid;
    el._select(null); await wait(200);
    return ok || JSON.stringify({ same: el._three === sc, n: drs.length, open: dr?.classList.contains('open'), txt: dr?.textContent.trim().length, sec: sec?.el === dr, sel: el._sel });
  }));
  await p.evaluate(() => card._select('kitchen'));
  check('opening a room on another floor switches to it', await p.evaluate(() => card._level === 0));
  await p.evaluate(() => card._selectFurn(card._model.furniture.find(f => f.name === 'Fridge').idx));
  check('a linked piece opens its room with the piece on top', await p.evaluate(() => card._sel === 'kitchen' && card.shadowRoot.querySelector('.fgrp.focus .fhd')?.textContent.includes('Fridge')));
  await p.evaluate(() => card._select('living_room'));
  { const r = await p.evaluate(() => {
    // a room's dimmable light that is on: its % shows once, on the light's row, and the slider under it moves that number
    const w = [...card.shadowRoot.querySelectorAll('#drawer .lwrap')].find(x => x.querySelector('[data-id="light.living_room"]'));
    const sl = w?.querySelector('input[data-bright]'), top = w?.querySelector('.lrow b');
    const out = { slider: !!sl, noSecond: !w?.querySelector('.slrow em'), linked: !!sl && sl.dataset.lbl === top?.id, before: top?.textContent };
    if (sl) { sl.value = 37; sl.dispatchEvent(new Event('input', { bubbles: true })); }
    out.after = top?.textContent; out.count = (w?.textContent.match(/\d+%/g) || []).length;
    return (out.slider && out.noSecond && out.linked && out.before === '78%' && out.after === '37%' && out.count === 1) || JSON.stringify(out);
  }); check('room light: the dimmer % shows once (on the row), and moves with the slider', r === true, r); }
  await p.evaluate(() => card.shadowRoot.querySelector('#drawer [data-act=run]').click());
  check('a room\'s other sensors (a people count) are under Sensors, scripts stay under Other', await p.evaluate(async () => {
    const h = window.hassObj; h.states['sensor.living_people'] = { entity_id: 'sensor.living_people', state: '2', attributes: { friendly_name: 'People Detected' } }; h.entities['sensor.living_people'] = { entity_id: 'sensor.living_people', area_id: 'living_room' };
    card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; const c = JSON.parse(JSON.stringify(card._config)); c.house.rooms.find(r => r.area === 'living_room').entities = ['script.movie_night', 'cover.living_room_blinds', 'sensor.living_people']; card.setConfig(c); await new Promise(r => setTimeout(r, 800)); card._select('living_room'); await new Promise(r => setTimeout(r, 200));
    const secOf = id => { let n = card.shadowRoot.querySelector(`#drawer [data-id="${id}"]`); while (n && !n.classList?.contains('dsec')) n = n.previousElementSibling || n.parentElement; return n?.textContent; };
    return secOf('sensor.living_people') === 'Sensors' && secOf('script.movie_night') === 'Other';
  }));
  check('rows get icons from their names: a fan switch, a water heater, a plug named after its device', await p.evaluate(() => {
    const h = window.hassObj, add = (id, n) => { h.states[id] = { entity_id: id, state: 'on', attributes: { friendly_name: n } }; };
    add('switch.bathroom_fan', 'Fan'); add('switch.boiler', 'Water Heater'); add('switch.kettle_plug', 'Kettle'); card.hass = { ...h, states: { ...h.states } };
    const icon = html => (html.match(/icon="([^"]+)"/) || [])[1];
    return icon(card._entRow('switch.bathroom_fan')) === 'mdi:fan' && /spin/.test(card._entRow('switch.bathroom_fan')) && icon(card._entRow('switch.boiler')) === 'mdi:water-boiler' && icon(card._entRow('switch.kettle_plug')) === 'mdi:kettle';
  }));
  check('scripts run from the popup', await p.evaluate(() => (window.calls || []).some(c => c[0] === 'homeassistant' && c[2].entity_id === 'script.movie_night')));
  { const r = await p.evaluate(async () => { // curtains: a 3D piece that slides open with the cover; the popup sets its position and stops it
    const h = window.hassObj, id = 'cover.living_room_curtains', wait = ms => new Promise(r => setTimeout(r, ms));
    h.states[id] = { entity_id: id, state: 'open', attributes: { friendly_name: 'Living Room Curtains', current_position: 100, supported_features: 15 } }; h.entities[id] = { entity_id: id, area_id: 'living_room' };
    card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } };
    const c = JSON.parse(JSON.stringify(card._config)), room = c.house.rooms.find(r => r.area === 'living_room');
    room.furniture.push({ type: 'curtain', from: [3, 0], to: [5, 0], entity: id }); card.setConfig(c);
    for (let i = 0; i < 60 && !card._three?.blinds?.some(B => B.curtain && B.entity === id); i++) await wait(100);
    const B = card._three?.blinds?.find(x => x.curtain && x.entity === id); if (!B) return 'no curtain in 3D';
    await wait(1200); const open = B.parts[0].scale.x;
    h.states[id] = { ...h.states[id], state: 'closed', attributes: { ...h.states[id].attributes, current_position: 0 } }; card.hass = { ...h, states: { ...h.states } };
    await wait(1500); const closed = B.parts[0].scale.x;
    if (!(B.parts.length === 2 && open < B.each * 0.3 && closed > B.each * 0.9)) return { open, closed, each: B.each, n: B.parts.length };
    card._select('living_room'); await wait(300);
    const D = card.shadowRoot.querySelector('#drawer'), sl = D.querySelector(`input[data-pos="${id}"]`), stop = D.querySelector(`[data-act=posstop][data-id="${id}"]`);
    if (!sl || !stop) return 'no slider / stop button';
    if (D.querySelector(`#${card.sliderLabel(id, 'pos')}`)?.textContent !== '0%') return 'no % on the row';
    sl.value = 35; sl.dispatchEvent(new Event('input', { bubbles: true, composed: true })); sl.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    const lbl = D.querySelector(`#${card.sliderLabel(id, 'pos')}`)?.textContent;
    stop.click(); await wait(400);
    const set = window.calls.some(x => x[0] === 'cover' && x[1] === 'set_cover_position' && x[2].entity_id === id && x[2].position === 35);
    const stopped = window.calls.some(x => x[0] === 'cover' && x[1] === 'stop_cover' && x[2].entity_id === id);
    // a cover that can only open / close keeps the plain row (no slider)
    const plain = !/data-pos=/.test(card._entRow('cover.living_room_blinds'));
    return set && stopped && lbl === '35%' && plain || { set, stopped, lbl, plain };
  }); check('curtains: slide open / closed in 3D with the cover, the popup sets the position and stops it', r === true, r); }
  check('rename and move are hidden outside edit mode', await p.evaluate(() => !card.shadowRoot.querySelector('#drawer [data-act=names]') && !card.shadowRoot.querySelector('[data-act=rnsec]') && getComputedStyle(card.shadowRoot.getElementById('arrBtn')).display === 'none'));
  await p.evaluate(() => { card.editMode = true; }); await p.waitForTimeout(100);
  check('…and shown while the dashboard is edited', await p.evaluate(() => !!card.shadowRoot.querySelector('#drawer [data-act=names]') && !!card.shadowRoot.querySelector('#modes [data-act=rnsec]') && getComputedStyle(card.shadowRoot.getElementById('arrBtn')).display !== 'none'));
  check('…but not on panels or rooms with nothing to rename', await p.evaluate(() => !card.shadowRoot.querySelector('#glance [data-act=rnsec]') && card._rnPanelIds('glance', card.shadowRoot.getElementById('glance')).length === 0
    && (() => { // a room popup gets its pencil only when the room has entities (the demo has rooms of both kinds)
      const sel = card._sel, pen = r => { card._sel = r.id; return card._rDrawer().includes('data-act="names"'); };
      const ok = card._model.rooms.some(r => !card._roomRnIds(r).length) && card._model.rooms.every(r => pen(r) === !!card._roomRnIds(r).length);
      card._sel = sel; return ok;
    })()));
  await p.evaluate(() => card.shadowRoot.querySelector('#drawer [data-act=names]').click());
  await p.evaluate(() => { const i = card.shadowRoot.querySelector('[data-rename="light.living_room"]'); i.value = 'Ceiling'; i.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForTimeout(100);
  await p.evaluate(() => card.shadowRoot.querySelector('#drawer [data-act=names]').click()); await p.waitForTimeout(150);
  check('renaming from the popup saves a dashboard name, not a Home Assistant name', await p.evaluate(() => !(window.ws || []).some(m => m.type === 'config/entity_registry/update') && (window.ws || []).some(m => m.type === 'lovelace/config')));
  await p.evaluate(() => { card.editMode = false; }); await p.waitForTimeout(100);
  check('leaving edit mode closes renaming', await p.evaluate(() => !card.shadowRoot.querySelector('[data-rename]') && !card._naming));
  check('edit mode is also found from Home Assistant\'s edit wrapper around the card', await p.evaluate(async () => {
    const w = document.createElement('hui-card-options'); card.before(w); w.appendChild(card); await new Promise(r => setTimeout(r, 50));
    const inside = card.hasAttribute('editing'); w.before(card); w.remove(); await new Promise(r => setTimeout(r, 50));
    return inside && !card.hasAttribute('editing');
  }));
  check('LED strip stops where a wall is missing (doors on two sides)', await p.evaluate(() => card._three.rooms.living_room.strip.washes.length === 6));
  { // strip_runs: the strip glows along its own stretch only (one wash, one floor glow), not round the walls
    const r = await p.evaluate(async () => {
      const c = JSON.parse(JSON.stringify(card._config)), keep = JSON.stringify(card._config), rc = c.house.rooms.find(x => x.area === 'living_room');
      rc.strip_runs = { 'light.living_room': { from: [1, 4.6], to: [4, 4.6], height: 0.5 } }; card.setConfig(c); await new Promise(res => setTimeout(res, 2000));
      const R = card._three.rooms.living_room, S = R.strips?.[0];
      const out = { strips: R.strips?.length, old: !!R.strip, washes: S?.washes.length, planes: S?.planes.length, on: card.v('light.living_room'), line: S?.lineMat.opacity, y: S?.washes[0]?.position.y };
      card.setConfig(JSON.parse(keep)); await new Promise(res => setTimeout(res, 800));
      return out;
    });
    check('strip_runs: the strip is drawn along its stretch only, at its height, and lights with its light', r.strips === 1 && !r.old && r.washes === 1 && r.planes === 1 && Math.abs(r.y - 0.5) < 0.01 && (r.on === 'on' ? r.line > 0.3 : r.line < 0.05), JSON.stringify(r));
  }
  await p.evaluate(() => card._setTab('water')); await p.waitForTimeout(200);
  check('water card: pumps with their power sensor, and other entities', await p.evaluate(() => {
    const w = card.shadowRoot.getElementById('water'); return !!w.querySelector('[data-id="switch.well_pump"][data-id2="sensor.well_pump_power"]') && !!w.querySelector('[data-id="sensor.water_flow"]') && !!w.querySelector('[data-id="valve.garden"]');
  }));
  await p.evaluate(() => card._setTab('system')); await p.waitForTimeout(300);
  check('needs attention: no hide button outside edit mode', await p.evaluate(() => { card._setTab('system'); return !card.shadowRoot.querySelector('#alerts [data-act=exclude]'); }));
  check('System tab shows with only the Online / offline timeline on', await p.evaluate(() => {
    const secs = card._sections.filter(x => ['alerts', 'zigbee', 'zblist', 'zbmap', 'lab', 'devices'].includes(x.el.id)), was = secs.map(x => x.off);
    for (const x of secs) x.off = true; // every other System card off
    const on = !card._secOff('devlog') && card._tabOn('system');
    secs.forEach((x, i) => { x.off = was[i]; });
    return on;
  }));
  await p.evaluate(() => { card.editMode = true; }); await p.waitForTimeout(200);
  check('…the hide button shows while the dashboard is edited', await p.evaluate(() => { card._setTab('system'); return !!card.shadowRoot.querySelector('#alerts [data-act=exclude][data-id="sensor.door_sensor_battery"]'); }));
  await p.evaluate(() => { card.editMode = false; card._setTab('home'); }); await p.waitForTimeout(150);
  await p.evaluate(() => card._setTab('home'));
  check('a parked car is shown, a sprinkler sprays while its valve is open', await p.evaluate(() => card._three.cars[0].g.visible && card._three.sprinklers[0].onT === 1));
  check('an AC placed in the bedroom replaces its automatic unit, with the room\'s climate entity', await p.evaluate(() => { const A = card._three.acs.filter(a => a.ent === 'climate.bedroom_ac'); return A.length === 1 && A[0].dx === 1 && !card._model.rooms.find(r => r.id === 'bedroom').ac; }));
  check('an AC has a badge it can hide', await p.evaluate(async () => { const fi = card._model.furniture.find(f => f.type === 'ac').idx, on = !!card._three.fpieces.find(P => P.idx === fi)?.el; const c = JSON.parse(JSON.stringify(card._config)); c.house.rooms.find(r => r.area === 'bedroom').furniture.find(f => f.type === 'ac').badge = false; card.setConfig(c); await new Promise(r => setTimeout(r, 1500)); const P = card._three.fpieces.find(P => P.f.type === 'ac'); return on && P && !P.el; }));
  { const r = await p.evaluate(() => {
    const t = card._three, id = Object.keys(t.rooms)[0], r = t.rooms[id].r, keep = r.plugs, h = window.hassObj;
    h.states['switch.badge_fan'] = { entity_id: 'switch.badge_fan', state: 'on', attributes: { friendly_name: 'Fan' } };
    h.states['sensor.badge_fan_power'] = { entity_id: 'sensor.badge_fan_power', state: '10', attributes: { unit_of_measurement: 'W' } };
    card.hass = { ...h, states: { ...h.states } };
    const icons = () => { t.lbls[id]._sig = ''; t.sync(); return [...t.lbls[id].querySelectorAll('ha-icon')].map(i => i.getAttribute('icon')); };
    r.plugs = [{ id: 'switch.badge_fan', name: 'Fan', icon: 'mdi:power-socket-eu', power: 'sensor.badge_fan_power' }];
    const fan = icons();
    // drawn like the badge's other icons: no tile around it (a class name shared with another panel gave it one)
    const fi = t.lbls[id].querySelector('ha-icon[icon="mdi:fan"]'), cs = fi && getComputedStyle(fi), plain = cs && cs.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(cs.paddingLeft) === 0 && cs.borderTopStyle === 'none';
    r.plugs = [{ id: 'switch.badge_fan', name: 'Phone charger', icon: 'mdi:power-socket-eu', power: 'sensor.badge_fan_power' }];
    const chg = icons();
    r.plugs = keep; icons();
    return fan.includes('mdi:fan') && !fan.includes('mdi:battery-charging') && chg.includes('mdi:battery-charging') && plain || JSON.stringify({ fan, chg, plain });
  }); check('room badge: a fan plug that is on shows a plain fan icon (no tile), not a charging battery; only a charger shows the battery', r === true, r); }
  check('bedside table: the phone shows while its charger plug draws power (power sensor found from the plug)', await p.evaluate(() => card._model.furniture.find(f => f.type === 'nightstand' && f.plug)?.power === 'sensor.phone_charger_power' && card._three.chargers[0].parts[0].visible));
  await p.evaluate(() => { const h = window.hassObj; h.states['sensor.phone_charger_power'] = { ...h.states['sensor.phone_charger_power'], state: '0.2' }; card.hass = { ...h, states: { ...h.states } }; });
  check('…and is gone once it stops charging', await p.waitForFunction(() => !card._three.chargers[0].parts[0].visible, null, { timeout: 5000 }).then(() => true, () => false));
  await p.evaluate(() => { const h = window.hassObj; h.states['binary_sensor.car_parked'] = { ...h.states['binary_sensor.car_parked'], state: 'off' }; card.hass = { ...h, states: { ...h.states } }; });
  check('the car drives off when its sensor says it left', await p.waitForFunction(() => !card._three.cars[0].g.visible, null, { timeout: 8000 }).then(() => true, () => false));
  await p.evaluate(() => card._selectFurn(card._model.furniture.find(f => f.type === 'car').idx));
  check('the car in the popup: Away', await p.evaluate(() => card.shadowRoot.querySelector('.fgrp.focus')?.textContent.includes('Away')));
  await p.evaluate(() => card._select(null));
  { // light colours: rgb_color is read as sRGB (converted to linear light); a ceiling lamp's level follows the brightness;
    // TV lights are mixed (not just the first one)
    const r = await p.evaluate(async () => {
      const c = JSON.parse(JSON.stringify(card._config)), keep = JSON.stringify(card._config), rc = c.house.rooms.find(x => x.area && card._model.rooms.find(m => m.area === x.area)?.lights?.length);
      const id = card._model.rooms.find(m => m.area === rc.area).id, h = window.hassObj, S = h.states;
      rc.lights = ['light.cl_a', 'light.tv_a', 'light.tv_b']; rc.light_fx = { 'light.cl_a': 'center', 'light.tv_a': 'tv', 'light.tv_b': 'tv' }; rc.light_place = { 'light.cl_a': [1, 1] };
      S['light.cl_a'] = { entity_id: 'light.cl_a', state: 'on', attributes: { friendly_name: 'A', brightness: 26, rgb_color: [128, 128, 255] } };
      S['light.tv_a'] = { entity_id: 'light.tv_a', state: 'on', attributes: { friendly_name: 'TV A', brightness: 255, rgb_color: [255, 0, 0] } };
      S['light.tv_b'] = { entity_id: 'light.tv_b', state: 'on', attributes: { friendly_name: 'TV B', brightness: 255, rgb_color: [0, 0, 255] } };
      card.hass = { ...h, states: { ...S } }; card.setConfig(c); await new Promise(res => setTimeout(res, 1500));
      const R = card._three.rooms[id], L = (R.cl || []).find(x => x.id === 'light.cl_a');
      const out = { colR: L?.colT.r, colB: L?.colT.b, t: L?.t, tvR: R.tvCol.r, tvB: R.tvCol.b, tintR: R.tintT.r };
      for (const k of ['light.cl_a', 'light.tv_a', 'light.tv_b']) delete S[k];
      card.hass = { ...h, states: { ...S } }; card.setConfig(JSON.parse(keep)); await new Promise(res => setTimeout(res, 800));
      return out;
    });
    const near = (a, b) => Math.abs(a - b) < 0.01;
    check('light colours: rgb_color read as sRGB (128 → 0.216 linear), a ceiling lamp at 10 % brightness is dim, and two TV lights mix', near(r.colR, 0.2158) && near(r.colB, 1) && near(r.t, 0.15 + 0.85 * 26 / 255) && r.tvR > 0.3 && r.tvB > 0.3 && near(r.tintR, 0.2158), JSON.stringify(r));
  }
  { // a light that is on shows its row in its own colour (rgb_color), in the room pop-up and in the Lights sheet
    const r = await p.evaluate(async () => {
      const id = card._model.rooms.find(m => (m.lights || []).includes('light.bedside_lamp')).id;
      card._select(id); await new Promise(res => setTimeout(res, 300));
      const row = card.shadowRoot.querySelector('#drawer .lrow[data-id="light.bedside_lamp"]'), off = [...card.shadowRoot.querySelectorAll('#drawer .lrow')].find(b => !b.classList.contains('on'));
      const out = { tint: row?.classList.contains('tint'), lc: row?.style.getPropertyValue('--lc'), offTint: off ? off.classList.contains('tint') : false };
      card._select(null); return out;
    });
    check('a light\'s row takes the bulb\'s colour while it is on (rows of lights that are off stay plain)', r.tint && r.lc === 'rgb(255,170,90)' && !r.offTint, JSON.stringify(r));
  }
  { // All on / All off (lights_switch: true, off by default) by Lights in a room with 2+ lights; hidden per room (edit mode: the eye)
    const r = await p.evaluate(async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms)), keep = JSON.stringify(card._config), q = () => card.shadowRoot.querySelector('#drawer [data-act=roomlights]');
      const room = card._model.rooms.find(m => (m.lights || []).filter(l => card.s(l)).length > 1); if (!room) return { none: true };
      const one = card._model.rooms.find(m => (m.lights || []).filter(l => card.s(l)).length === 1);
      const ids = room.lights.filter(l => card.s(l)), anyOn = ids.some(l => card.v(l) === 'on'), out = {};
      card._select(room.id); await wait(300); out.offByDefault = !q(); card._select(null);
      card.setConfig({ ...JSON.parse(keep), lights_switch: true }); await wait(800);
      card._select(room.id); await wait(300);
      const btn = q(); window.calls = []; btn?.click(); await wait(100);
      const c = (window.calls || []).find(x => x[0] === 'homeassistant');
      Object.assign(out, { btn: !!btn, svc: c?.[1], n: [].concat(c?.[2]?.entity_id || []).length, want: anyOn ? 'turn_off' : 'turn_on', ids: ids.length });
      card._select(null);
      if (one) { card._select(one.id); await wait(300); out.oneLight = !q(); card._select(null); }
      // edit mode: the eye hides it in this room (the config is saved), and it stays hidden once editing ends
      const realApply = card._applyConfig; let saved = null;
      card._applyConfig = async cfg => { saved = cfg; card.setConfig(cfg); return true; };
      card.editMode = true; await wait(100); card._select(room.id); await wait(300);
      card.shadowRoot.querySelector('#drawer [data-act=rlhide]')?.click(); await wait(1000);
      const rc = saved?.house?.rooms?.[room.ci];
      out.savedHide = room.ci != null ? rc?.lights_switch === false : (saved?.lights_switch_hide || []).includes(room.id);
      card._select(null); await wait(100); card._select(room.id); await wait(300);
      out.editShows = !!q() && !!card.shadowRoot.querySelector('#drawer .dallh.hid');
      card._select(null); card.editMode = false; await wait(100); card._select(room.id); await wait(300);
      out.hidden = !q(); card._select(null);
      // and the eye again shows it
      card.editMode = true; await wait(100); card._select(room.id); await wait(300);
      card.shadowRoot.querySelector('#drawer [data-act=rlhide]')?.click(); await wait(1000);
      const rc2 = saved?.house?.rooms?.[room.ci];
      out.savedShow = !(rc2 && 'lights_switch' in rc2) && !(saved?.lights_switch_hide || []).includes(room.id);
      card._select(null); card.editMode = false; card._applyConfig = realApply;
      card.setConfig(JSON.parse(keep)); await wait(800);
      return out;
    });
    check('room pop-up: All on / All off is off by default; with lights_switch: true it switches every light in the room with one call (not shown with one light)', r.offByDefault && r.btn && r.svc === r.want && r.n === r.ids && r.oneLight !== false, JSON.stringify(r));
    check('…in edit mode the eye hides it in that room (saved; still shown dimmed while editing) and shows it again', r.savedHide && r.editShows && r.hidden && r.savedShow, JSON.stringify(r));
  }
  { // garden pieces: a path, a raised bed (with a plant on it), a bench, a picnic table, a shed and a BBQ are built in 3D
    const r = await p.evaluate(async () => {
      const meshes = () => { let n = 0; card._three.scene.traverse(o => { if (o.isMesh) n++; }); return n; };
      const before = meshes(), c = JSON.parse(JSON.stringify(card._config)), keep = JSON.stringify(card._config), rc = c.house.rooms.find(x => x.area === 'balcony');
      rc.furniture = [...(rc.furniture || []), { type: 'path', from: [6.2, 5.2], to: [7, 8.8], surface: 'gravel' }, { type: 'planter', from: [7.2, 5.2], to: [9, 6] }, { type: 'plant', x: 8, z: 5.6 },
        { type: 'bench', from: [7.2, 8.2], to: [8.8, 8.8], back: 's' }, { type: 'picnic', x: 8, z: 7, w: 1.4, d: 1.6 }, { type: 'shed', from: [9, 6.2], to: [9.9, 7.4], facing: 'w' }, { type: 'bbq', x: 9.5, z: 8.5 }];
      card.setConfig(c); await new Promise(res => setTimeout(res, 1500));
      const after = meshes(), plant = card._model.furniture.find(f => f.type === 'plant' && f.z === 5.6); // x is shifted with the house, z is not
      card.setConfig(JSON.parse(keep)); for (let i = 0; i < 50 && !card._three?.scene; i++) await new Promise(res => setTimeout(res, 100)); // rebuilt: wait for the 3D view
      await new Promise(res => setTimeout(res, 800));
      return { before, after, plantY: plant?.y };
    });
    check('garden pieces: a path, a raised bed with a plant sitting on it, a bench, a picnic table, a shed and a BBQ are drawn', r.after - r.before > 30 && r.plantY === 0.4, JSON.stringify(r));
  }
  { // plant kinds: a palm (and a clump of them), a banana, a fern, a shrub and a grass are each built from a few merged meshes
    const r = await p.evaluate(async () => {
      const meshes = () => { let n = 0; card._three.scene.traverse(o => { if (o.isMesh) n++; }); return n; };
      const c = JSON.parse(JSON.stringify(card._config)), keep = JSON.stringify(card._config), rc = c.house.rooms.find(x => x.area === 'balcony');
      const before = meshes(), kinds = ['palm', 'banana', 'fern', 'shrub', 'grass'];
      rc.furniture = [...(rc.furniture || []), ...kinds.map((k, i) => ({ type: 'plant', kind: k, x: 6.5 + i * 0.7, z: 6 })), { type: 'plant', kind: 'palm', stems: 3, x: 8, z: 8 }];
      card.setConfig(c); await new Promise(res => setTimeout(res, 1500));
      const added = meshes() - before; card.setConfig(JSON.parse(keep)); for (let i = 0; i < 50 && !card._three?.scene; i++) await new Promise(res => setTimeout(res, 100)); // rebuilt: wait for the 3D view
      await new Promise(res => setTimeout(res, 800));
      return { added };
    });
    check('plant kinds: a palm, a clump of palms, a banana, a fern, a shrub and a grass are drawn, each in a few meshes', r.added >= 6 && r.added <= 6 * 6, JSON.stringify(r));
  }
  { // garden lights: a pedestal, a wall lantern and an uplight are drawn at their places, the uplight with a beam that lights up
    const r = await p.evaluate(async () => {
      const c = JSON.parse(JSON.stringify(card._config)), rc = c.house.rooms.find(x => x.area && card._model.rooms.find(m => m.area === x.area)?.lights?.length);
      const id = card._model.rooms.find(m => m.area === rc.area).id, lights = card._model.rooms.find(m => m.area === rc.area).lights, keep = JSON.stringify(c);
      rc.lights = [lights[0], 'light.garden_up']; rc.light_fx = { [lights[0]]: 'pedestal', 'light.garden_up': 'uplight' };
      const h = window.hassObj; h.states['light.garden_up'] = { entity_id: 'light.garden_up', state: 'on', attributes: { friendly_name: 'Uplight', brightness: 255, rgb_color: [80, 160, 255] } };
      card.hass = { ...h, states: { ...h.states } }; card.setConfig(c); await new Promise(res => setTimeout(res, 2500));
      const R = card._three.rooms[id], cl = R?.cl || [], ped = cl.find(L => L.id === lights[0]), up = cl.find(L => L.id === 'light.garden_up');
      const out = { n: cl.length, pedY: ped?.lamp.position.y, upY: up?.lamp.position.y, beam: !!up?.beam, beamOn: up?.beam?.material.opacity, ownLamp: R?.lamp.visible };
      card.setConfig(JSON.parse(keep)); await new Promise(res => setTimeout(res, 1500));
      return out;
    });
    check('garden lights: a pedestal and an uplight at their places (low, not at the ceiling), the uplight\'s beam lit while it is on', r.n === 2 && r.pedY > 0.5 && r.pedY < 0.8 && r.upY < 0.2 && r.beam && r.beamOn > 0.2 && r.ownLamp === false, JSON.stringify(r));
  }
  { // the angled view frames the shown floor to fill the 3D window (clear of the buttons), and each floor on its own
    const fit = () => p.evaluate(() => {
      const t = card._three, T = t.T, v = new T.Vector3(); let lx = 9, hx = -9, ly = 9, hy = -9;
      for (const R of Object.values(t.rooms)) { if ((R.r.level ?? 0) !== t.level) continue; const [a, b, c, d] = R.box; for (const x of [a, c]) for (const z of [b, d]) { v.set(x, 0, z).project(t.cam); lx = Math.min(lx, v.x); hx = Math.max(hx, v.x); ly = Math.min(ly, v.y); hy = Math.max(hy, v.y); } }
      return { inside: lx > -1 && hx < 1 && ly > -1 && hy < 1, fill: Math.max((hx - lx) / 2, (hy - ly) / 2), level: t.level };
    });
    // off (the default): the whole plan as before (no fitted target); on: fitted
    const off = await p.evaluate(() => ({ fit: card._three.fitView, baseT: !!card._three.baseT, tx: card._three.goal.target.x }));
    await p.evaluate(async () => { card.setConfig({ ...card._config, fit_view: true }); await new Promise(r => setTimeout(r, 1500)); });
    await p.waitForTimeout(2500);
    const levels = await p.evaluate(() => [...new Set(Object.values(card._three.rooms).map(R => R.r.level ?? 0))]);
    const g = await fit();
    let up = null;
    if (levels.length > 1) { await p.evaluate(l => card._three.setLevel(l), levels.find(l => l !== 0)); await p.waitForTimeout(2500); up = await fit(); await p.evaluate(() => card._three.setLevel(0)); await p.waitForTimeout(2500); }
    check('view fit: off by default (the view as before); with fit_view the shown floor fills the 3D view and stays inside it, on each floor', !off.fit && !off.baseT && g.inside && g.fill > 0.6 && (!up || (up.inside && up.fill > 0.5)), JSON.stringify({ off, g, up }));
    await p.evaluate(async () => { const c = { ...card._config }; delete c.fit_view; card.setConfig(c); await new Promise(r => setTimeout(r, 1500)); });
    check('view fit: turned off again, the view goes back as before', await p.evaluate(() => !card._three.fitView && !card._three.baseT));
    check('view fit: the floor plan from above turns like the 3D view (a long house across a wide window), north up without fit_view', await p.evaluate(() => {
      const f = card._three._topTheta, at = (fit, box, aspect) => f.call({ fitView: fit, rooms: { a: { box } }, cam: { aspect } });
      return at(true, [0, 0, 4, 12], 1.6) === -Math.PI / 2 && at(true, [0, 0, 12, 4], 1.6) === 0 && at(true, [0, 0, 12, 4], 0.6) === -Math.PI / 2 && at(true, [0, 0, 4, 12], 0.6) === 0 && at(false, [0, 0, 4, 12], 1.6) === 0;
    }));
  }
  { // My view: in edit mode the 📷 button opens the Start view sheet; Save what I see (this device by default) keeps the view,
    // floor and 3D angle; the card opens like that; Back to automatic forgets it; the config's my_view for this kind of device
    const r = await p.evaluate(async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms)), t = () => card._three, near = (a, b) => Math.abs(a - b) < 0.02, out = {};
      for (const k of Object.keys(localStorage)) if (/:(myview|angle|view|floor)$/.test(k)) localStorage.removeItem(k);
      const btn = () => card.shadowRoot.querySelector('[data-act="startview"]');
      out.hidden = !!btn() && getComputedStyle(btn()).display === 'none';
      card.editMode = true; await wait(50); out.shown = getComputedStyle(btn()).display !== 'none';
      t().view('reset'); await wait(100); const lv = card._level;
      Object.assign(t().goal, { theta: 1.1, phi: 0.6, radius: t().goal.radius * 0.8 }); t().goal.target.set(1, 0, -0.5);
      btn().click(); await wait(100);
      const sh = card.shadowRoot.querySelector('#sheet');
      out.sheet = card._info === 'startview' && sh.querySelector('.svseg .on')?.dataset.do === 'scope:device' && /3D/.test(sh.querySelector('.svshot span')?.textContent || '');
      sh.querySelector('[data-do="save"]').click(); await wait(400);
      const mv = card._myView();
      out.saved = mv?.by === 'device' && mv.view === '3d' && near(mv.angle?.theta, 1.1) && near(mv.angle?.phi, 0.6) && !card._info;
      t().view('top'); await wait(50); t().view('reset'); await wait(50);
      out.back = near(t().goal.theta, 1.1) && near(t().goal.phi, 0.6) && near(t().goal.target.x, 1) && card._defView() === '3d' && card._level === lv;
      // the floor plan saved: the card opens on it
      t().view('top'); await wait(50); btn().click(); await wait(50); card.shadowRoot.querySelector('#sheet [data-do="save"]').click(); await wait(300);
      out.top = card._defView() === 'top' && !card._myView().angle;
      btn().click(); await wait(50); card.shadowRoot.querySelector('#sheet [data-do="auto"]').click(); await wait(300);
      out.auto = !card._myView() && card._defView() === '3d';
      // the config's My view for all computers
      card.setConfig({ ...card._config, my_view: { pc: { view: '3d', angle: { theta: -2, phi: 0.7, zoom: 1, x: 0, z: 0 } } } }); await wait(1500);
      t().view('reset'); await wait(50);
      out.cfg = card._myView()?.by === 'all' && near(t().goal.theta, -2) && near(t().goal.phi, 0.7);
      const c = { ...card._config }; delete c.my_view; card.setConfig(c); await wait(1500);
      card.editMode = false; await wait(50); t().view('reset');
      return out;
    });
    check('My view: 📷 only in edit mode; Save what I see (this device first) keeps view, floor and angle and the card opens like that; Back to automatic; the config\'s my_view per kind of device', Object.values(r).every(Boolean), JSON.stringify(r));
  }
  check('stairs going up and down, with a stairwell', await p.evaluate(() => card._model.furniture.find(f => f.room === 'stairs' && f.type === 'stairs')?.mode === 'split' && !!card._model.rooms.find(r => r.id === 'stairs').floorRects));
  { // a flight climbing the other way (`reverse`): its first, lowest step is at the +x end, the arrow turns round
    const r = await p.evaluate(() => {
      const T3 = card._three, g = T3._at(), out = {};
      for (const reverse of [false, true]) {
        const n0 = g.children.length, p0 = T3.pick.length;
        T3._stairs({ x0: 0, z0: 0, x1: 2, z1: 1, axis: 'x', mode: 'up', steps: 4, motion: [], reverse });
        const added = g.children.slice(n0), steps = added.filter(m => m.geometry?.type === 'BoxGeometry' && Math.abs(m.geometry.parameters.width - 0.5) < 1e-6).sort((a, b) => a.position.y - b.position.y);
        const arrow = added.find(m => m.geometry?.type === 'ShapeGeometry');
        out[reverse] = { first: steps[0].position.x, last: steps[steps.length - 1].position.x, arrow: arrow.rotation.z };
        added.forEach(m => g.remove(m)); T3.pick.length = p0;
      }
      return out;
    });
    check('stairs with reverse: true climb the other way (first step at the other end, the arrow turned round)', r.false.first < r.false.last && r.true.first > r.true.last && Math.abs(Math.abs(r.true.arrow - r.false.arrow) - Math.PI) < 1e-6, JSON.stringify(r));
  }
  { // room labels: one that overlaps a more important one fades back; `label: false` shows only while the room is selected
    const r = await p.evaluate(async () => {
      const t = card._three, wait = ms => new Promise(res => setTimeout(res, ms)), frame = async () => { t._dirty = true; await wait(700); };
      const ids = Object.keys(t.rooms).filter(id => t.lbls[id]?.style.display !== 'none' && (t.rooms[id].r.level ?? 0) === t.level);
      const [a, b] = ids, A = t.rooms[a], B = t.rooms[b], keep = [B.cx, B.cz];
      // off (the default): labels sitting on each other stay as they are
      B.cx = A.cx; B.cz = A.cz; await frame(); const offDims = [a, b].filter(id => t.lbls[id].classList.contains('dim')).length; [B.cx, B.cz] = keep;
      const c0 = card._config; card._config = { ...c0, label_fade: true }; // label_fade on (read by the scene each frame)
      await frame(); const before = [a, b].map(id => t.lbls[id].classList.contains('dim'));
      B.cx = A.cx; B.cz = A.cz; await frame(); // b's label now sits right on a's
      const dims = [a, b].filter(id => t.lbls[id].classList.contains('dim'));
      [B.cx, B.cz] = keep; await frame(); const after = [a, b].map(id => t.lbls[id].classList.contains('dim'));
      B.cx = A.cx; B.cz = A.cz; await frame(); card._config = c0; await frame(); const offAgain = [a, b].filter(id => t.lbls[id].classList.contains('dim')).length; [B.cx, B.cz] = keep; await frame();
      const c = JSON.parse(JSON.stringify(card._config)), rc = c.house.rooms.find(x => x.area === a) || c.house.rooms[0], hid = card._model.rooms.find(x => x.area === rc.area)?.id || a;
      rc.label = false; card.setConfig(c); await wait(1500); await frame();
      const hidden = card._three.lbls[hid]?.style.display === 'none';
      card._select(hid); await frame(); const whenSel = card._three.lbls[hid]?.style.display !== 'none';
      card._select(null); delete rc.label; card.setConfig(c); await wait(1500);
      return { offDims, offAgain, before, dims: dims.length, after, hidden, whenSel };
    });
    check('room labels: off by default (none fades); with label_fade one sitting on another fades back (only one of the two), comes back when apart, and none fades once it is off again', r.offDims === 0 && r.offAgain === 0 && !r.before.some(Boolean) && r.dims === 1 && !r.after.some(Boolean), JSON.stringify(r));
    check('room labels: label: false hides a room\'s label until the room is selected', r.hidden && r.whenSel, JSON.stringify(r));
  }
  check('a name given in the card replaces the entity name everywhere on the dashboard', await p.evaluate(() => card._hass.states['sensor.living_room_temperature'].attributes.friendly_name === 'Lounge Temp' && window.hassObj.states['sensor.living_room_temperature'].attributes.friendly_name !== 'Lounge Temp'));
  await p.evaluate(() => card._setTab('energy')); await p.waitForTimeout(300);
  { const r = await p.evaluate(() => {
    let fired = 0; const on = () => fired++; card.addEventListener('hass-more-info', on);
    card.more(null); card.more('null'); card.more(undefined); card.more('sensor.does_not_exist');
    card.removeEventListener('hass-more-info', on);
    const tpl = document.createElement('template'); tpl.innerHTML = card._rEnergy(); // the Energy card's markup (it is drawn when it scrolls into view)
    const nodes = [...tpl.content.querySelectorAll('.flow .node.n-home, .flow .node.n-sun, .flow .node.n-grid')];
    return (!fired && nodes.length === 3 && nodes.every(n => !n.dataset.act ? !n.dataset.id : n.dataset.act === 'more' && !!card._hass.states[n.dataset.id])
      && !tpl.content.querySelector('.n-home').dataset.act && !/Home ·/.test(tpl.content.querySelector('.n-home').textContent)) || JSON.stringify({ fired, n: nodes.map(n => [n.className, n.dataset.act, n.dataset.id, n.dataset.kind]) });
  }); check('energy flow: Home / Solar / Grid open their own sensor, or do nothing without one (never a "null" dialog)', r === true, r); }
  // ---- Jellyfin + JellyHA: Now Watching, clients and library from JellyHA; playing on the TV through the official integration
  // a shared setup: JellyHA's players and sensor, the official integration's phone app, a Shield (Android TV over ADB)
  const jfSetup = `(() => {
    const h = window.hassObj, old = new Date(Date.now() - 6e5).toISOString();
    const put = (id, state, a, platform, device_id) => { h.states[id] = { entity_id: id, state, attributes: a, last_updated: old }; h.entities[id] = { entity_id: id, platform, ...(device_id ? { device_id } : {}) }; };
    const now = { media_title: 'Pilot', media_series_title: 'Show', session_id: 's1', supported_features: 512 | 1, supports_remote_control: true };
    put('media_player.jellyha_library_browser', 'idle', { friendly_name: 'JellyHA Library', supported_features: 512 }, 'jellyha');
    put('media_player.jellyha_user_mousa', 'playing', { ...now, friendly_name: 'JellyHA User mousa' }, 'jellyha');
    put('media_player.jellyha_device_shield', 'playing', { ...now, friendly_name: 'JellyHA Device SHIELD', device_name: 'SHIELD', client: 'Jellyfin for Android TV', device_id: 'dev-shield' }, 'jellyha');
    put('sensor.jellyha_connected_clients', '38', {}, 'jellyha'); put('sensor.jellyha_active_sessions', '2', {}, 'jellyha');
    put('sensor.jellyfin_active_clients', '1', {}, 'jellyfin');
    h.devices.jfphone = { id: 'jfphone', name: 'Pixel 8', model: 'Jellyfin Android' }; h.devices.jfshield = { id: 'jfshield', name: 'SHIELD', model: 'Jellyfin Android TV' };
    put('media_player.pixel_8', 'idle', { friendly_name: 'Pixel 8', supported_features: 512 }, 'jellyfin', 'jfphone');
    put('media_player.shield', 'on', { friendly_name: 'Shield', source_list: ['Jellyfin'], source: 'Home' }, 'androidtv');
    window.jfCleanup = () => { for (const id of ['media_player.jellyha_library_browser', 'media_player.jellyha_user_mousa', 'media_player.jellyha_device_shield', 'sensor.jellyha_connected_clients', 'sensor.jellyha_active_sessions',
      'sensor.jellyfin_active_clients', 'media_player.pixel_8', 'media_player.shield', 'media_player.shield_jellyfin']) { delete h.states[id]; delete h.entities[id]; } delete h.devices.jfphone; delete h.devices.jfshield; };
    // the TV's official Jellyfin session: appears once the app has been opened on the TV
    window.jfShieldSession = () => { put('media_player.shield_jellyfin', 'idle', { friendly_name: 'SHIELD', supported_features: 512 }, 'jellyfin', 'jfshield'); h.states['media_player.shield_jellyfin'].last_updated = new Date().toISOString(); };
  })()`;
  { const r = await p.evaluate(async setup => {
    eval(setup); const h = window.hassObj, cfg = JSON.parse(JSON.stringify(card._config));
    const M = 'media-source://jellyha', E1 = M + '/e1', G1 = 'a'.repeat(32), G2 = 'b'.repeat(32), SH = 'c'.repeat(32), SE = 'd'.repeat(32), EP = 'e'.repeat(32);
    const dir = (title, id) => ({ title, media_content_id: id, can_play: false, can_expand: true });
    const tree = {
      [M]: { children: [dir('JellyHA (mousawm)', E1)] },
      [E1]: { children: [dir('📽️ Movies', E1 + '/movies'), dir('📺 TV Series', E1 + '/series'), dir('🆕 Recently Added', E1 + '/recent'), dir('❤️ Favorites', E1 + '/favorites')] },
      [E1 + '/movies']: { children: [{ title: 'Heat (1995)', media_content_id: E1 + '/item/' + G1, can_play: true, can_expand: false, media_class: 'movie' }, { title: 'No Year ()', media_content_id: E1 + '/item/' + G2, can_play: true, can_expand: false, media_class: 'movie' }] },
      [E1 + '/series']: { children: [{ title: 'Show (2020)', media_content_id: E1 + '/show/' + SH, can_play: true, can_expand: true, media_class: 'tv_show' }] },
      [E1 + '/show/' + SH]: { title: 'Show (2020)', children: [{ title: 'Season 1', media_content_id: E1 + '/season/' + SE, can_play: true, can_expand: true }] },
      [E1 + '/season/' + SE]: { children: [{ title: '1. Pilot', media_content_id: E1 + '/item/' + EP, can_play: true, can_expand: false, media_class: 'episode' }] } };
    const orig = h.callWS; h.callWS = async m => m.type === 'media_source/browse_media' && m.media_content_id.startsWith(M) ? tree[m.media_content_id] || { children: [] } : orig(m);
    const c2 = JSON.parse(JSON.stringify(cfg)); c2.panels = { ...(c2.panels || {}), media_server: { integration: 'hybrid' } };
    card.setConfig(c2); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 1500)); card._jfc = {};
    const tpl = document.createElement('template'); tpl.innerHTML = card._rMServer();
    const rows = [...tpl.content.querySelectorAll('.jfs')], out = {
      rows: rows.length, rowTxt: rows[0]?.textContent.replace(/\s+/g, ' ').trim(), clients: /\b2 clients/.test(tpl.content.textContent) && !/38 clients/.test(tpl.content.textContent),
      // playing: only the official integration's players, never JellyHA's; the phone's app is not a target when there is a TV
      sessions: card._jfSessions().map(x => x.st.entity_id).join(), targets: card._jfTargets({ id: 'media_player.shield' }).map(x => x.st.entity_id).join() };
    // library_count: the Shows / Movies numbers from what JellyHA has (2 movies, 1 show), or "in JellyHA / in Sonarr & Radarr"
    const tiles = html => Object.fromEntries([...html.matchAll(/<b>(.*?)<\/b><span>(Shows|Movies) ›/g)].map(m => [m[2], m[1]]));
    const arr = [['sensor.sonarr_shows', 'sonarr', '38'], ['sensor.radarr_movies', 'radarr', '24']].filter(([id]) => !h.states[id]);
    for (const [id, pl, v] of arr) { h.states[id] = { entity_id: id, state: v, attributes: {} }; h.entities[id] = { entity_id: id, platform: pl }; }
    for (const lc of ['total', 'library', 'both']) {
      const c3 = JSON.parse(JSON.stringify(c2)); c3.panels.media_server.library_count = lc; card.setConfig(c3); card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } };
      for (let i = 0; i < 4; i++) { card._rMServer(); await new Promise(r => setTimeout(r, 250)); } out[lc] = tiles(card._rMServer());
    }
    out.count = out.library.Movies === '2' && out.library.Shows === '1' && /^2<small>\/\d+<\/small>$/.test(out.both.Movies) && /^1<small>\/\d+<\/small>$/.test(out.both.Shows)
      && out.both.Movies === `2<small>/${out.total.Movies}</small>` && out.both.Shows === `1<small>/${out.total.Shows}</small>`;
    for (const [id] of arr) { delete h.states[id]; delete h.entities[id]; }
    card.setConfig(c2); card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; await new Promise(r => setTimeout(r, 400));
    card._openInfo('jflib:movies'); await new Promise(r => setTimeout(r, 300));
    const sh = () => card.shadowRoot.getElementById('sheet');
    out.items = [...sh().querySelectorAll('.jfpo')].map(b => [b.dataset.item, b.dataset.title]);
    card._openInfo('jflib:shows'); await new Promise(r => setTimeout(r, 300));
    const showBtn = sh().querySelector('.jfpo[data-kind^="jfshow:"]');
    card._openInfo(showBtn?.dataset.kind || 'jfshow:none'); await new Promise(r => setTimeout(r, 400));
    out.eps = [...sh().querySelectorAll('.jfep')].map(b => [b.dataset.item, b.querySelector('b')?.textContent]);
    card._closeSheet(); h.callWS = orig; window.jfCleanup();
    card.setConfig(cfg); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 1200)); card._jfc = {};
    const ok = out.count && out.rows === 1 && /SHIELD/.test(out.rowTxt) && !/JellyHA/.test(out.rowTxt) && out.clients && out.sessions === 'media_player.pixel_8' && out.targets === ''
      && JSON.stringify(out.items) === JSON.stringify([[G1, 'Heat (1995)'], [G2, 'No Year']]) && JSON.stringify(out.eps) === JSON.stringify([[EP, '1. Pilot']]);
    return ok || JSON.stringify(out);
  }, jfSetup); check('Jellyfin + JellyHA: Now Watching, clients and Shows / Movies from JellyHA (library_count: in JellyHA, or in JellyHA / total); only the official Jellyfin players play (never JellyHA\'s, never the phone)', r === true, r); }
  for (const qc of [false, true]) { const r = await p.evaluate(async ([setup, qc]) => {
    // tapping a movie: Jellyfin is opened on the Shield, its official session appears, the movie is sent there with
    // play_media (the Jellyfin item id from JellyHA's library); no JellyHA service is used. Quick Connect: only after Play.
    eval(setup); const h = window.hassObj, cfg = JSON.parse(JSON.stringify(card._config)), G = 'f'.repeat(32);
    const calls = [], origS = h.callService; h.callService = async (d, sv, data) => { calls.push([d, sv, data]); };
    const c2 = JSON.parse(JSON.stringify(cfg)); c2.panels = { ...(c2.panels || {}), media_server: { integration: 'hybrid', ...(qc ? { jellyfin_tv: { quick_connect: true } } : {}) } };
    card.setConfig(c2); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 1200));
    window.calls = []; card._openInfo('jflib:movies');
    const all = () => [...calls, ...window.calls];
    const done = card._jfPlay(G, 'movie', 'Heat');
    for (let i = 0; i < 60 && !window.calls.some(c => c[1] === 'select_source'); i++) await new Promise(r => setTimeout(r, 100));
    const out = { opened: window.calls.some(c => c[1] === 'select_source'), restarted: window.calls.some(c => c[1] === 'adb_command') };
    if (qc) {
      const btn = () => card.shadowRoot.querySelector('#sheet [data-act="jfqc"]');
      for (let i = 0; i < 40 && !btn(); i++) await new Promise(r => setTimeout(r, 100));
      out.asked = !!btn(); window.jfShieldSession(); card.hass = { ...h, states: { ...h.states } };
      await new Promise(r => setTimeout(r, 1000)); out.sentBeforePlay = all().some(([, sv, x]) => sv === 'play_media' && x.entity_id !== 'media_player.shield');
      btn()?.click();
    } else { await new Promise(r => setTimeout(r, 500)); window.jfShieldSession(); card.hass = { ...h, states: { ...h.states } }; }
    await done;
    const sent = all().filter(([, sv, x]) => sv === 'play_media' && x.media_content_type !== 'app').map(([, , x]) => x.entity_id + ':' + x.media_content_id);
    out.sent = sent; out.jellyha = all().some(([d]) => d === 'jellyha');
    card._closeSheet(); h.callService = origS; window.jfCleanup();
    card.setConfig(cfg); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 1200));
    const ok = out.opened && out.restarted && sent.length === 1 && sent[0] === 'media_player.shield_jellyfin:' + G && !out.jellyha && (!qc || (out.asked && !out.sentBeforePlay));
    return ok || JSON.stringify(out);
  }, [jfSetup, qc]); check(qc ? 'Jellyfin + JellyHA with Quick Connect: Jellyfin opens on the TV, the sheet asks to sign in, the movie goes to the TV\'s official Jellyfin session only after Play'
    : 'Jellyfin + JellyHA: tapping a movie opens Jellyfin on the TV and plays it on the TV\'s official Jellyfin session (no JellyHA service)', r === true, r); }
  { const r = await p.evaluate(async () => {
    const h = window.hassObj, cfg = JSON.parse(JSON.stringify(card._config));
    h.states['sensor.my_month'] = { entity_id: 'sensor.my_month', state: '999', attributes: { unit_of_measurement: 'kWh' } };
    const kpis = () => { const t = document.createElement('template'); t.innerHTML = card._eCardKpis(); return [...t.content.querySelectorAll('div > div')].map(d => [d.querySelector('span')?.textContent, d.dataset.id, d.querySelector('b')?.textContent]); };
    const set = async en => { const c = JSON.parse(JSON.stringify(cfg)); c.panels = { ...(c.panels || {}), energy: en }; card.setConfig(c); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 800)); card._etot = { d: 1.5, m: 42.25, y: 300, at: Date.now() }; };
    await set({ month_sensor: 'sensor.my_month' }); const on = kpis().find(k => k[0] === 'Month');
    await set({ month_sensor: 'sensor.my_month', energy_dashboard_totals: false }); const off = kpis().find(k => k[0] === 'Month');
    delete h.states['sensor.my_month']; card.setConfig(cfg); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 800));
    return (on?.[1] !== 'sensor.my_month' && /42\.3/.test(on?.[2]) && off?.[1] === 'sensor.my_month' && /999/.test(off?.[2])) || JSON.stringify({ on, off });
  }); check('Energy card: Month and Year come from Home Assistant\'s Energy data, also when Month / Year sensors are set (switch on by default)', r === true, r); }
  { const r = await p.evaluate(async () => {
    // Stored: shown on the Energy card with a stored-energy sensor; not shown when none is set or it doesn't exist
    const h = window.hassObj, cfg = JSON.parse(JSON.stringify(card._config));
    h.states['sensor.energy_stored'] = { entity_id: 'sensor.energy_stored', state: '12.4', attributes: { unit_of_measurement: 'kWh' } };
    const tiles = () => { const t = document.createElement('template'); t.innerHTML = card._eCardKpis(); return [...t.content.querySelectorAll('.kpis > div')].map(d => [d.querySelector('span')?.textContent, d.dataset.id || '']); };
    const set = async en => { const c = JSON.parse(JSON.stringify(cfg)); c.panels = { ...(c.panels || {}), energy: en }; card.setConfig(c); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 800)); };
    await set({ stored_sensor: 'sensor.energy_stored' }); const withS = tiles();
    await set({}); const none = tiles();
    await set({ stored_sensor: 'sensor.not_there' }); const missing = tiles();
    delete h.states['sensor.energy_stored']; card.setConfig(cfg); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 800));
    const names = x => x.map(t => t[0]).join();
    return (names(withS) === 'Today,Month,Year,Stored' && withS[3][1] === 'sensor.energy_stored' && names(none) === 'Today,Month,Year' && names(missing) === 'Today,Month,Year') || JSON.stringify({ withS, none, missing });
  }); check('Energy card: Stored shows with a stored-energy sensor, and is hidden when none is set or it doesn\'t exist', r === true, r); }
  { const r = await p.evaluate(async () => {
    // the TV light panel switched off in the editor hides its card
    const h = window.hassObj, cfg = JSON.parse(JSON.stringify(card._config));
    h.states['light.tv_backlight'] = { entity_id: 'light.tv_backlight', state: 'on', attributes: { friendly_name: 'TV Backlight' } };
    const show = async tl => { const c = JSON.parse(JSON.stringify(cfg)); c.panels = { ...(c.panels || {}), tv_light: tl }; card.setConfig(c); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 900)); return card.shadowRoot.getElementById('tvlight')?.style.display !== 'none'; };
    const on = await show({ light: 'light.tv_backlight' }), off = await show(false);
    delete h.states['light.tv_backlight']; card.setConfig(cfg); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 900));
    return (on && !off) || JSON.stringify({ on, off });
  }); check('TV light card: shown with a backlight, hidden when its panel is switched off', r === true, r); }
  { const r = await p.evaluate(async () => {
    // Home Lab: a picked sensor replaces the node's; auto_guests off lists only the picked servers
    const h = window.hassObj, cfg = JSON.parse(JSON.stringify(card._config));
    h.states['sensor.my_cpu'] = { entity_id: 'sensor.my_cpu', state: '77', attributes: { unit_of_measurement: '%' } };
    const html = () => { const t = document.createElement('template'); t.innerHTML = card._rLab(); return t.content; };
    const set = async hl => { const c = JSON.parse(JSON.stringify(cfg)); c.panels = { ...(c.panels || {}), homelab: hl }; card.setConfig(c); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 800)); card._labMore = true; };
    await set({}); const all = html().querySelectorAll('.vm').length;
    await set({ cpu: 'sensor.my_cpu', auto_guests: false, pinned: ['lxc_jellyfin_102', 'qemu_haos_103'] });
    const c = html(), only = [...c.querySelectorAll('.vm')].map(v => v.dataset.gid).join(), cpu = c.querySelector('.ring')?.dataset.id, more = !!c.querySelector('[data-act=labmore]');
    await set({ pinned: ['lxc_jellyfin_102'] }); const pinnedFirst = html().querySelector('.vm')?.dataset.gid, stillAll = html().querySelectorAll('.vm').length;
    delete h.states['sensor.my_cpu']; card.setConfig(cfg); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 800)); card._labMore = false;
    return (all === 8 && only === '102,103' && cpu === 'sensor.my_cpu' && !more && pinnedFirst === '102' && stillAll === 8) || JSON.stringify({ all, only, cpu, more, pinnedFirst, stillAll });
  }); check('Home Lab: a picked CPU sensor is used; with automatic servers off only the picked ones are listed; on, pinned ones come first', r === true, r); }
  { const r = await p.evaluate(async () => {
    // a living room light set as the TV backlight: the 3D view draws the glow on the room's TV, and it lights up with the light
    const h = window.hassObj, cfg = JSON.parse(JSON.stringify(card._config)), c2 = JSON.parse(JSON.stringify(cfg));
    const lr = c2.house.rooms.find(x => x.area === 'living_room'); if (!lr) return 'no living room';
    lr.light_fx = { ...(lr.light_fx || {}), 'light.living_room': 'tv' };
    if (!(lr.furniture || []).some(f => f.type === 'tv')) lr.furniture = [...(lr.furniture || []), { type: 'tv', x: 2, z: 1, facing: 'e', w: 1.4 }];
    card.setConfig(c2); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 2500));
    const R = card._three.rooms.living_room, out = { glow: !!R?.tv, target: R?.tvT, on: h.states['light.living_room']?.state };
    card.setConfig(cfg); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 2500));
    return (out.glow && out.on === 'on' && out.target > 0) || JSON.stringify(out);
  }); check('TV backlight: a light set as the TV backlight gets its glow on the room\'s TV in 3D (no tv_glow needed)', r === true, r); }
  { const r = await p.evaluate(async () => {
    // room lights stay in their room: each lamp is one of ours (not a three.js light, which shines through walls),
    // known by its room, and what is lit is sent to the materials for the next frame
    const S = card._three; if (!S?.rls) return 'no room lights';
    const l0 = S.rls[0], was = l0.intensity; l0.intensity = 5; S._rlUpdate(); const n = S.rlU?.rlN.value; l0.intensity = was; S._rlUpdate();
    const out = { pointLights: 0, rooms: S.rls.every(l => S.rlReg[l.room]), patched: 0, n };
    S.scene.traverse(o => { if (o.isPointLight) out.pointLights++; if (o.material?.isMeshStandardMaterial && o.material.onBeforeCompile && o.material.customProgramCacheKey() === 'sh-rl') out.patched++; });
    return (out.pointLights === 0 && out.rooms && out.patched > 10 && out.n > 0) || JSON.stringify(out);
  }); check('room lights: no three.js point lights; every lamp knows its room and lit materials draw them', r === true, r); }
  { const r = await p.evaluate(async () => {
    // hanging lights: built in 3D (each its own shade and light), the first over the room's table, lit with its light;
    // a ceiling light at an exact point gets its own lamp, and the room's flush lamp in the middle goes
    const h = window.hassObj, cfg = JSON.parse(JSON.stringify(card._config)), c2 = JSON.parse(JSON.stringify(cfg));
    const k = c2.house.rooms.find(x => x.area === 'kitchen'); if (!k) return 'no kitchen';
    k.lights = ['light.kitchen', 'light.office', 'light.living_room']; k.light_fx = { 'light.kitchen': 'pendant', 'light.office': 'pendant' }; k.light_place = { 'light.living_room': [9, 4] };
    card.setConfig(c2); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 2500));
    const R = card._three?.rooms.kitchen, P = card._model.rooms.find(x => x.id === 'kitchen').places, tbl = card._model.furniture.find(f => f.room === 'kitchen' && f.type === 'table');
    const out = { built: R?.pd?.length, over: P.pendant?.[0].pts[0].join() === [tbl.x, tbl.z].join(), lit: R?.pd?.find(S => S.id === 'light.office')?.T > 0, lamp: R?.cl?.length, flush: R?.lamp.visible };
    card.setConfig(cfg); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 2500));
    return (out.built === 2 && out.over && out.lit && out.lamp === 1 && out.flush === false) || JSON.stringify(out);
  }); check('hanging lights: each built in 3D, the first over the table, lit with its light; a placed ceiling light replaces the flush lamp', r === true, r); }
  { const r = await p.evaluate(async () => {
    // the TV's 3D screen shows a picture while the TV is on: its cover art (a Home Assistant URL) or the lit "on" picture
    const tab0 = card._tab; card._setTab('home'); await new Promise(r => setTimeout(r, 300)); // the 3D view follows Home Assistant on the Home tab
    const h = window.hassObj, three = card._three, tv = (three.tvs || [])[0]; if (!tv?.sp) return 'no TV screen';
    const id = tv.entity || card._model.E.media.tv, was = h.states[id] && { ...h.states[id] };
    const put = async (state, attrs = {}) => { h.states[id] = { entity_id: id, state, attributes: { friendly_name: 'TV', ...attrs }, last_updated: new Date().toISOString() }; card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 900)); };
    const facing = card._model.furniture.find(f => f.type === 'tv')?.facing || 'n';
    const normal = { x: Math.round(Math.sin(tv.sp.rotation.y)), z: Math.round(Math.cos(tv.sp.rotation.y)) }, want = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[facing];
    const out = { faces: normal.x === want[0] && normal.z === want[1] };
    await put('on'); out.on = tv.vis === 1 && tv.sp.visible && tv.scr.map === three._tvIdle;
    await put('playing', { entity_picture: '/api/media_player_proxy/' + id + '?token=x' }); out.art = tv.pic === '/api/media_player_proxy/' + id + '?token=x';
    await put('playing', { entity_picture: 'https://example.com/a.jpg' }); out.noOutside = tv.pic === null && tv.scr.map === three._tvIdle;
    await put('off'); await new Promise(r => setTimeout(r, 1200)); out.off = tv.vis === 0 && !tv.sp.visible;
    if (was) h.states[id] = was; else delete h.states[id]; card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 600)); card._setTab(tab0);
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('TV screen in 3D: faces the room, shows a picture while the TV is on (cover art from Home Assistant, else a lit screen), dark when off', r === true, r); }
  { const r = await p.evaluate(() => {
    // Energy History: with some devices picked, "Show all" is the legend's first button (top row), not wrapped at the end
    const z = () => new Array(24).fill(0), eh0 = card._eh, c0 = card._ehCache;
    card._eh = { p: 'day', off: 0, sel: ['sensor.x'], bar: null }; card._ehCache = { 'day|0': { gi: z(), go: z(), so: z(), home: z(), dev: {} } };
    const t = document.createElement('template'); t.innerHTML = card._rEHist();
    const first = t.content.querySelector('.ehlg > *'), last = t.content.querySelector('.ehlg > *:last-child');
    card._eh = { p: 'day', off: 0, sel: null, bar: null }; card._ehBody = null; const t2 = document.createElement('template'); t2.innerHTML = card._rEHist(); const none = !t2.content.querySelector('.ehlg .rst');
    card._eh = eh0; card._ehCache = c0;
    return (first?.dataset.act === 'ehreset' && /Show all/.test(first.textContent) && /Other/.test(last?.textContent) && none) || JSON.stringify({ first: first?.outerHTML.slice(0, 80), last: last?.textContent, none });
  }); check('Energy History: "Show all" comes first in the legend (only while devices are picked)', r === true, r); }
  { const r = await p.evaluate(async () => {
    // Energy History: Day / Week / Month / Year / Custom; a bar picked shows its use in the device list (not above the
    // chart); Custom: From / To dates (swapped when reversed) and quick picks, its own cached period
    const R = card.shadowRoot, eh0 = card._eh, c0 = card._ehCache, d0 = card._eDevs, l0 = card._ehLoad, out = {};
    const sec = card._sections.find(x => x.el.id === 'ehist'), off0 = sec.off, disp0 = sec.el.style.display; sec.off = false; sec.el.style.display = '';
    card._eDevs = () => [{ stat: 'sensor.a', n: 'Server', i: 'mdi:server', c: '#22d3ee' }, { stat: 'sensor.b', n: 'Heater', i: 'mdi:water-boiler', c: '#f472b6' }];
    const keys = [];
    card._ehLoad = function (key, Rg) { keys.push([key, Rg.n, Rg.period]); const f = v => new Array(Rg.n).fill(v), a = f(0.1), b = f(0.2); a[3] = 0.9; b[3] = 0; this._ehCache[key] = { gi: f(0.4), go: f(0.1), so: f(0), home: f(0.35).map((v, i) => i === 3 ? 1 : v), dev: { 'sensor.a': a, 'sensor.b': b } }; this._rerender('ehist'); };
    card._ehCache = {}; card._eh = { p: 'day', off: 0, sel: null, bar: null }; card._setTab('energy'); card._rerender('ehist'); await new Promise(r => setTimeout(r, 50));
    const E = () => R.getElementById('ehist'), rows = () => [...E().querySelectorAll('.cons .ehrow:not(.untr)')].map(x => x.querySelector('span').textContent + '=' + x.querySelector('b').textContent).join();
    out.seg = [...E().querySelectorAll('.ehseg button')].map(b => b.dataset.p).join() === 'day,week,month,year,custom';
    out.sub = !!E().querySelector('.ehlbl small') && !E().querySelector('.ehnow');
    out.whole = rows() === 'Heater=4.60,Server=3.20' && !E().querySelector('.ehread');
    E().querySelector('.hit[data-i="3"]').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true })); await new Promise(r => setTimeout(r, 50));
    out.bar = rows() === 'Server=0.90,Heater=0.00' && /03:00–04:00/.test(E().querySelector('.ehdh.on')?.textContent) && !!E().querySelector('g.sel') && !!E().querySelector('g.dim');
    E().querySelector('.ehx0').click(); await new Promise(r => setTimeout(r, 50)); out.back = rows() === 'Heater=4.60,Server=3.20' && !E().querySelector('.ehdh.on');
    E().querySelector('[data-act=ehnav][data-d="-1"]').click(); await new Promise(r => setTimeout(r, 50)); out.now = !!E().querySelector('.ehlbl .ehnow');
    E().querySelector('[data-p=custom]').click(); await new Promise(r => setTimeout(r, 50));
    out.custom = card._eh.p === 'custom' && !!E().querySelector('[data-ehd=cs]') && keys.at(-1)[0].startsWith('custom|') && keys.at(-1)[1] === 7 && keys.at(-1)[2] === 'day' && E().querySelector('.ehpre .on')?.dataset.d === '7';
    const set = (k, v) => { const i = E().querySelector(`[data-ehd=${k}]`); i.value = v; i.dispatchEvent(new Event('change', { bubbles: true, composed: true })); };
    set('cs', '2025-03-10'); set('ce', '2025-03-01'); await new Promise(r => setTimeout(r, 50));
    out.swap = card._eh.cs === '2025-03-01' && card._eh.ce === '2025-03-10' && keys.at(-1)[1] === 10;
    set('ce', '2025-03-01'); await new Promise(r => setTimeout(r, 50)); out.oneDay = keys.at(-1)[1] === 24 && keys.at(-1)[2] === 'hour';
    E().querySelector('[data-act=ehpre][data-d="365"]').click(); await new Promise(r => setTimeout(r, 50)); // 365 days ending today: months from the first day to today (13 on most days, 12 when today ends a month)
    { const t = new Date(), a = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 364), m = (t.getFullYear() - a.getFullYear()) * 12 + t.getMonth() - a.getMonth() + 1;
      out.year = keys.at(-1)[2] === 'month' && keys.at(-1)[1] === m; }
    card._eh = eh0; card._ehCache = c0; card._eDevs = d0; card._ehLoad = l0; sec.off = off0; sec.el.style.display = disp0; card._ehBody = null; card._rerender('ehist');
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Energy History: periods with Custom (From / To, quick picks), the bar picked fills the device list', r === true, r); }
  { const r = await p.evaluate(async () => {
    // swiping between tabs also works on the footer and the empty space under a short tab's cards, not on the header
    const R = card.shadowRoot, out = {}, tab0 = card._tab;
    const swipe = (el, dx) => { const t0 = new Touch({ identifier: 1, target: el, clientX: 400, clientY: 500 }), t1 = new Touch({ identifier: 1, target: el, clientX: 400 + dx, clientY: 505 });
      el.dispatchEvent(new TouchEvent('touchstart', { touches: [t0], changedTouches: [t0], bubbles: true, composed: true }));
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t1], bubbles: true, composed: true })); };
    card._setTab('home'); const ids = card._tabList().map(x => x[0]);
    swipe(R.querySelector('.foot'), -160); out.foot = card._tab === ids[1];
    swipe(R.querySelector('.app'), 160); out.empty = card._tab === 'home';
    swipe(R.querySelector('.top'), -160); out.header = card._tab === 'home';
    card._setTab(tab0); await new Promise(r => setTimeout(r, 100));
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('tabs: a swipe on the footer or the empty space under the cards changes tab, not one on the header', r === true, r); }
  await p.evaluate(() => card._setTab('car')); await p.waitForTimeout(150);
  check('EV charging card on the Car tab: name, charging power, battery and range, colour', await p.evaluate(() => {
    const c = card.shadowRoot.getElementById('car'), t = c?.textContent || '', v = card.shadowRoot.getElementById('vehicle')?.textContent || '';
    return c.style.display !== 'none' && v.includes('Model Y') && t.includes('7.20') && t.includes('64%') && t.includes('310') && !!c.querySelector('stop[stop-color="#dc2626"]');
  }));
  { const r = await p.evaluate(async () => {
    // the Charging card's car is the picked model from the side (its body style and colour); each card of the Car tab has
    // its own switch (panels.car.vehicle_card / charging_card / trip_card: false), and with all off the tab goes
    const R = card.shadowRoot, out = {}, wait = ms => new Promise(r => setTimeout(r, ms)), c0 = card._config;
    const side = () => R.querySelector('#car .carviz svg path.body')?.getAttribute('d') || '';
    const y = side(); out.colour = !!R.querySelector('#car .carviz stop[stop-color="#dc2626"]');
    card.setConfig({ ...c0, panels: { ...c0.panels, car: { ...c0.panels.car, model: 'tesla_model_3' } } }); await wait(1300); card._setTab('car'); await wait(150);
    out.sedan = !!y && !!side() && side() !== y && card._carM().body === 'sedan';
    const vis = id => { const e = R.getElementById(id); return !!e && e.style.display !== 'none'; };
    out.allOn = vis('vehicle') && vis('car');
    const cfg = o => card.setConfig({ ...c0, panels: { ...c0.panels, car: { ...c0.panels.car, ...o } } });
    cfg({ vehicle_card: false }); await wait(1300); card._setTab('car'); await wait(150); out.noVehicle = !vis('vehicle') && vis('car');
    cfg({ charging_card: false }); await wait(1300); card._setTab('car'); await wait(150); out.noCharging = vis('vehicle') && !vis('car');
    cfg({ trip_card: false }); await wait(1300); card._setTab('car'); await wait(150); out.noTrip = !vis('cartrip') && vis('vehicle');
    cfg({ vehicle_card: false, charging_card: false, trip_card: false }); await wait(1300); out.noTab = !card._tabOn('car');
    card.setConfig(c0); await wait(1300); card._setTab('car'); await wait(150);
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Car tab: the Charging card draws the picked model from the side; each card has its own switch (all off: no Car tab)', r === true, r); }
  { const r = await p.evaluate(async () => {
    // the Car tab: the car card (brand, picture, tyres, battery, actions), Climate & comfort (seat steps) and the device's entities found
    const R = card.shadowRoot, out = {}, wait = ms => new Promise(r => setTimeout(r, ms)), C = card._model.E.car;
    const v = R.getElementById('vehicle'), t = v?.textContent.replace(/\s+/g, ' ') || '';
    out.found = C.lock === 'lock.model_y_lock' && !!C.location && !!C.odometer && Object.keys(C.tires || {}).length === 4 && !!C.climate;
    out.card = t.includes('Tesla') && t.includes('Model Y') && t.includes('64') && t.includes('310') && !!v.querySelector('svg.cartop');
    out.tyre = [...v.querySelectorAll('.vtire')].some(x => x.textContent.includes('1.8') && x.classList.contains('low'));
    out.acts = v.querySelectorAll('[data-act=car]').length >= 5;
    out.noCard = !R.getElementById('carclimate');
    v.querySelector('.vact[data-kind=carclim]')?.click(); await wait(50); // A/C opens Climate & comfort
    const cl = R.querySelector('#sheet .sheet'); out.cabin = card._info === 'carclim' && !!cl?.querySelector('svg.cabin') && cl.querySelectorAll('.vseat').length >= 2 && !!cl.querySelector('[data-act=actemp]');
    window.calls = [];
    cl.querySelector('.vseat[data-id="select.model_y_seat_heater_front_right"]')?.click(); await wait(50);
    out.live = !!R.querySelector('#sheet .sheet .vcap'); card._closeSheet();
    out.seat = window.calls.some(c => c[0] === 'select' && c[1] === 'select_option' && c[2].entity_id === 'select.model_y_seat_heater_front_right' && c[2].option === 'low');
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Car tab: the car card from the car’s device (picture, tyres, battery, actions); A/C opens Climate & comfort, seats step off → low → high', r === true, r); }
  { const r = await p.evaluate(async () => {
    // charging controls (start / stop, charge limit, current), the car's health (12 V, service, software) and a fuel bar
    const R = card.shadowRoot, out = {}, wait = ms => new Promise(r => setTimeout(r, ms));
    card._setTab('car'); await wait(150); window.calls = [];
    const c = R.getElementById('car'), stop = c.querySelector('.cbtn.stop[data-id="switch.model_y_charge"]');
    out.stopTxt = !!stop && stop.textContent.includes('Stop charging'); stop?.click(); await wait(30);
    out.stop = window.calls.some(x => x[0] === 'homeassistant' && x[1] === 'toggle' && x[2].entity_id === 'switch.model_y_charge');
    const sl = c.querySelector('input[data-num="number.model_y_charge_limit"]'); out.limit = !!sl && sl.min === '50' && sl.value === '80';
    if (sl) { sl.value = '90'; sl.dispatchEvent(new Event('input', { bubbles: true, composed: true })); out.label = c.querySelector(`#${sl.dataset.lbl}`)?.textContent === '90%'; sl.dispatchEvent(new Event('change', { bubbles: true, composed: true })); }
    out.set = window.calls.some(x => x[0] === 'number' && x[1] === 'set_value' && x[2].entity_id === 'number.model_y_charge_limit' && x[2].value === 90);
    out.current = !!c.querySelector('input[data-num="number.model_y_charge_current"]');
    const v = R.getElementById('vehicle'), hl = v.querySelector('.vhealth')?.textContent.replace(/\s+/g, ' ') || '';
    out.health = hl.includes('12V battery') && hl.includes('12.6') && hl.includes('in 45 days') && hl.includes('2026.44.3 available');
    v.querySelector('.vhealth [data-kind="upd:update.model_y_software"]')?.click(); await wait(50); out.upd = card._info === 'upd:update.model_y_software'; card._closeSheet();
    // a plug-in hybrid: the fuel bar under the battery's; a petrol car: the fuel bar alone
    const h = card._hass._raw || card._hass, c0 = card._config, S = (id, state, a) => ({ entity_id: id, state, attributes: a, last_updated: new Date().toISOString(), last_changed: new Date().toISOString() });
    card.hass = { ...h, states: { ...h.states, 'sensor.x_fuel': S('sensor.x_fuel', '18', { unit_of_measurement: '%', friendly_name: 'Fuel level' }), 'sensor.x_fuel_range': S('sensor.x_fuel_range', '210', { unit_of_measurement: 'km', friendly_name: 'Fuel range' }) } };
    card.setConfig({ ...c0, panels: { ...c0.panels, car: { ...c0.panels.car, fuel: 'sensor.x_fuel', fuel_range: 'sensor.x_fuel_range' } } }); await wait(1300); card._setTab('car'); await wait(150);
    const bars = () => [...R.querySelectorAll('#vehicle .vbat')];
    out.phev = bars().length === 2 && bars()[1].classList.contains('small') && bars()[1].textContent.includes('18') && bars()[1].textContent.includes('Fuel range') && bars()[0].textContent.includes('64');
    card.setConfig({ ...c0, panels: { ...c0.panels, car: { auto: false, name: 'Golf', model: 'generic_hatch', lock: 'lock.model_y_lock', fuel: 'sensor.x_fuel', fuel_range: 'sensor.x_fuel_range' } } }); await wait(1300); card._setTab('car'); await wait(150);
    out.ice = bars().length === 1 && bars()[0].classList.contains('fuel') && !bars()[0].classList.contains('small') && bars()[0].textContent.includes('210') && R.getElementById('car').style.display === 'none';
    card.setConfig(c0); await wait(1300); card.hass = h; card._setTab('car'); await wait(150);
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Car tab: start / stop charging, charge limit and current sliders, 12 V battery, service and software, fuel bars (hybrid, petrol)', r === true, r); }
  { const r = await p.evaluate(async () => {
    // the Music card on the Media tab: Music Assistant players found, now playing, controls, the library
    const R = card.shadowRoot, out = {}, wait = ms => new Promise(r => setTimeout(r, ms));
    card._setTab('media'); await wait(150);
    const m = R.getElementById('music'), t = m?.textContent.replace(/\s+/g, ' ') || '';
    out.players = m.querySelectorAll('.mpl button').length === 2;
    out.now = t.includes('Clair de Lune') && !!m.querySelector('.mprog');
    window.calls = []; window.ws = [];
    m.querySelector('[data-op=next]')?.click(); await wait(30);
    out.next = window.calls.some(c => c[0] === 'media_player' && c[1] === 'media_next_track' && c[2].entity_id === 'media_player.kitchen_speaker');
    m.querySelector('[data-op=lib]')?.click(); await wait(100);
    out.lib = window.ws.some(x => x.type === 'media_player/browse_media' && x.entity_id === 'media_player.kitchen_speaker') && !!card._mlib;
    card._closeSheet();
    R.getElementById('music').querySelector('.mpl button[data-k="media_player.bedroom_speaker"]')?.click(); await wait(50);
    out.sel = R.getElementById('music').textContent.includes('Nothing playing');
    card._musId = null; card._rerender('music');
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Media tab: the Music card (players, now playing, next track, the library, picking another player)', r === true, r); }
  await p.evaluate(() => card._setTab('home'));
  check('doors without a sensor are drawn', await p.evaluate(() => card._model.doors.filter(d => !d.id).length === 6));
  check('a door placed off its wall snaps onto it and opens a gap', await p.evaluate(() => { const d = card._model.doors[5]; return d.z === 5 && !card._model.walls.some(w => w[5] === 0 && w[1] === 5 && w[3] === 5 && Math.min(w[0], w[2]) < d.x + 0.9 && Math.max(w[0], w[2]) > d.x + 0.1); }));
  check('every door opens to the side its floor-plan arc shows, whichever way it was drawn', await p.evaluate(() => card._three.doors.every(D => {
    const { vx, vz, side } = D.d, a = D.ang, ox = vx * Math.cos(a) + vz * Math.sin(a), oz = -vx * Math.sin(a) + vz * Math.cos(a);
    return (ox * -vz + oz * vx) * side > 0.5; // the open leaf points to (-vz, vx) for side 1 (the plan's arc), the other way for -1
  }) && card._three.doors.length > 3));
  { // glass doors: style glass swings a framed glass leaf; style sliding slides its far pane in front of the other one while open
    const r = await p.evaluate(async () => {
      const c = JSON.parse(JSON.stringify(card._config)), keep = JSON.stringify(card._config), H = c.house;
      const i = H.doors.findIndex(d => d.entity && !d.gate && !d.garage), j = H.doors.findIndex((d, k) => k !== i && !d.gate && !d.garage); if (i < 0 || j < 0) return { none: true };
      H.doors[i].style = 'sliding'; H.doors[j].style = 'glass'; const id = H.doors[i].entity;
      const h = window.hassObj; h.states[id] = { ...(h.states[id] || { entity_id: id, attributes: {} }), state: 'off' }; card.hass = { ...h, states: { ...h.states } };
      card.setConfig(c); await new Promise(res => setTimeout(res, 1200));
      const S = card._three.doors.find(D => D.d.id === id), G = card._three.doors.find(D => D.d.style === 'glass');
      const slider = () => { let x = 0; S.pivot.traverse(o => { if (o.isGroup && o !== S.pivot && o.parent?.parent === S.pivot) x = Math.min(x, o.position.x); }); return x; };
      const out = { styles: [card._model.doors.find(d => d.id === id)?.style, G?.d.style], slideRoll: !!S?.roll, slideAng: S?.ang, glassAng: G?.ang, shut: slider() };
      h.states[id] = { ...h.states[id], state: 'on' }; card.hass = { ...h, states: { ...h.states } }; await new Promise(res => setTimeout(res, 2500));
      out.open = slider(); out.rot = S.pivot.rotation.y;
      h.states[id] = { ...h.states[id], state: 'off' }; card.hass = { ...h, states: { ...h.states } };
      card.setConfig(JSON.parse(keep)); await new Promise(res => setTimeout(res, 800));
      return out;
    });
    check('glass doors: a glass door swings; a sliding glass door slides its pane open (no swing) with its sensor', r.styles?.[0] === 'sliding' && r.styles[1] === 'glass' && r.slideRoll && r.slideAng === 0 && r.glassAng !== 0 && r.shut > -0.05 && r.open < -0.3 && r.rot === 0, JSON.stringify(r));
  }
  { // exterior: the whole house from outside (a shell per floor, the closed roof with PV), its button, going in and out
    const r = await p.evaluate(async () => {
      const keep = JSON.stringify(card._config), c = JSON.parse(keep), wait = ms => new Promise(res => setTimeout(res, ms));
      const top = Math.max(...card._model.levels.map(l => l.level));
      c.exterior = 'start'; c.house.roof = { level: top, ridge: 'x', at: 3, height: 4, pitch: 45, pv: [[0, 3.3, 6, 6]] };
      card.setConfig(c); await wait(2500);
      const S = card._three, out = {};
      out.built = !!S.exg && Object.keys(S.exParts).includes('roof') && S.exParts.roof.g.children.length > 1 && !!S.pvMat;
      out.out = S.exOut === true && S.extK > 0.9 && S.exg.visible;
      out.btn = !!card.shadowRoot.querySelector('#extBtn.on');
      card.shadowRoot.querySelector('#extBtn').click(); await wait(2500);
      out.in = S.exOut === false && S.extK < 0.01 && !S.exg.visible && !card.shadowRoot.querySelector('#extBtn.on');
      card.shadowRoot.querySelector('#extBtn').click(); await wait(2500);
      out.back = S.exOut === true && S.extK > 0.9;
      card.setConfig(JSON.parse(keep)); await wait(1200);
      out.gone = !card.shadowRoot.querySelector('#extBtn') && !card._three.exg;
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    });
    check('exterior: the house from outside (shells, roof, PV), its button goes in and back out', r === true, r);
  }
  { // door_flash: false: an open door is shown open without the red pulse (default: it pulses)
    const r = await p.evaluate(async () => {
      const D = card._three.doors.find(x => x.d.id); if (!D) return { none: true };
      const h = window.hassObj, id = D.d.id, was = h.states[id]; h.states[id] = { ...(was || { entity_id: id, attributes: {} }), state: 'on' }; card.hass = { ...h, states: { ...h.states } };
      let mx = 0; for (let i = 0; i < 20; i++) { await new Promise(res => setTimeout(res, 100)); mx = Math.max(mx, D.mat.emissiveIntensity); }
      const c0 = card._config; card._config = { ...c0, door_flash: false };
      let off = 0; await new Promise(res => setTimeout(res, 300)); for (let i = 0; i < 10; i++) { await new Promise(res => setTimeout(res, 100)); off = Math.max(off, D.mat.emissiveIntensity); }
      card._config = c0; h.states[id] = was; card.hass = { ...h, states: { ...h.states } };
      return { mx, off, open: D.a };
    });
    check('open doors pulse red by default; door_flash: false shows them open without the pulse', r.mx > 0.2 && r.off === 0 && r.open > 0.5, JSON.stringify(r));
  }
  check('a room with a slanted corner and a curved wall: its outline, a door on the slanted wall', await p.evaluate(() => { const r = card._model.rooms.find(x => x.id === 'bedroom'); return r.poly.length > 8 && card._model.doors.some(d => d.axis === 'a') && card._three.doors.some(D => D.d.axis === 'a'); }));
  check('separate walls: half, glass and a bent garden wall', await p.evaluate(() => { const w = card._model.walls.filter(q => q[6]); return w.some(q => q[4] === 'half') && w.some(q => q[4] === 'glass') && w.filter(q => q[6].bent).length > 3; }));
  // security: gates and garage doors next to the locks (covers found on their own, the older relay gate kept)
  await p.evaluate(() => card._setTab('security')); await p.waitForTimeout(150);
  check('security shows the garage door, the gate cover and the relay gate with their state', await p.evaluate(() => {
    const t = id => card.shadowRoot.querySelector(`#security [data-act=entrance][data-id="${id}"]`)?.textContent.replace(/\s+/g, ' ') || '';
    return t('cover.garage_door').includes('Garage Door') && t('cover.garage_door').includes('Closed') && t('cover.driveway_gate').includes('Opening') && t('switch.gate_relay').includes('Main Gate') && t('switch.gate_relay').includes('Open');
  }));
  check('locks show a plain padlock by default (as before)', await p.evaluate(() => {
    const k = id => { const b = card.shadowRoot.querySelector(`#security [data-act=lock][data-id="${id}"]`); return b ? [b.dataset.kind, b.querySelector('.lk-ic > ha-icon').getAttribute('icon'), b.querySelector('.lk-b ha-icon')?.getAttribute('icon') || ''].join() : ''; };
    return ['lock.front_door', 'lock.garage_side', 'lock.home_safe', 'lock.shed', 'lock.bike'].every(id => k(id).endsWith(',mdi:lock,'));
  }));
  for (const id of ['cover.garage_door', 'cover.driveway_gate', 'switch.gate_relay']) for (let k = 0; k < 2; k++) { await p.evaluate(id => card.shadowRoot.querySelector(`#security [data-act=entrance][data-id="${id}"]`).click(), id); await p.waitForTimeout(400); }
  check('a second tap opens the garage door, stops the moving gate, pulses the relay', await p.evaluate(() => { const c = window.calls || [], has = (d, s, id) => c.some(x => x[0] === d && x[1] === s && x[2].entity_id === id); return has('cover', 'open_cover', 'cover.garage_door') && has('cover', 'stop_cover', 'cover.driveway_gate') && has('switch', 'turn_on', 'switch.gate_relay'); }));
  check('one tap alone does nothing', await p.evaluate(() => (window.calls || []).filter(x => x[2]?.entity_id === 'cover.garage_door').length === 1));
  await p.evaluate(() => card._setTab('home'));
  // modes on the Home tab: switches light up while on, a scene runs with one tap
  check('modes card on the Home tab', await p.evaluate(() => { card._setTab('home'); const t = [...card.shadowRoot.querySelectorAll('#modes .tile')]; return t.length === 3 && t[0].classList.contains('on') && t[0].textContent.includes('Guests') && !t[1].classList.contains('on') && t[2].dataset.act === 'run'; }));
  await p.evaluate(() => { card.shadowRoot.querySelector('#modes [data-id="input_boolean.motion_stop"]').click(); card.shadowRoot.querySelector('#modes [data-id="scene.good_night"]').click(); });
  check('…a mode toggles, a scene runs', await p.evaluate(() => { const c = window.calls || []; return c.some(x => x[1] === 'toggle' && x[2].entity_id === 'input_boolean.motion_stop') && c.some(x => x[2]?.entity_id === 'scene.good_night'); }));
  // gate sensors: a camera's state classification (Frigate: open / closed text), a contact sensor as backup, words of your own
  check('a gate tells open / closed from Frigate, falls back to the second sensor, shows an unclear reading', await p.evaluate(async () => {
    const T = customElements.get('t-card'), el = new T(), cfg = JSON.parse(JSON.stringify(card._config));
    cfg.panels.security = { entrances: [{ entity: 'switch.gate_relay', name: 'Gate', sensor: 'sensor.gate_cam_gate_state', sensor_2: 'binary_sensor.gate' }, { entity: 'cover.garage_door', sensor: 'sensor.gate_cam_gate_state', open_states: ['gate_up'] }] };
    el.setConfig(cfg); card.remove(); document.body.appendChild(el); window.card = el;
    const H = window.hassObj, run = async (cam, contact) => { const h = { ...H, states: { ...H.states, 'sensor.gate_cam_gate_state': { ...H.states['sensor.gate_cam_gate_state'], state: cam }, 'binary_sensor.gate': { ...H.states['binary_sensor.gate'], state: contact } } }; el.hass = h; await new Promise(r => setTimeout(r, 250)); el._setTab('security'); await new Promise(r => setTimeout(r, 120)); return [...el.shadowRoot.querySelectorAll('#security [data-act=entrance]')].map(b => b.querySelector('span').textContent).join('|'); };
    const r = [await run('closed', 'on'), await run('Open', 'off'), await run('unknown', 'on'), await run('partially', 'unavailable'), await run('gate_up', 'off')];
    el._setTab('home');
    return JSON.stringify(r);
  }).then(r => { const ok = r === JSON.stringify(['Closed|Closed', 'Open|Open', 'Open|Unavailable', 'Partially|Partially', 'Closed|Open']); if (!ok) console.log('      got', r); return ok; }));
  check('a gate with an open / closed sensor is listed with the doors, open while its sensor says open', await p.evaluate(async () => {
    const H = window.hassObj; card.hass = { ...H, states: { ...H.states, 'sensor.gate_cam_gate_state': { ...H.states['sensor.gate_cam_gate_state'], state: 'open' }, 'binary_sensor.gate': { ...H.states['binary_sensor.gate'], state: 'off' } } };
    await new Promise(r => setTimeout(r, 250)); card._setTab('security'); await new Promise(r => setTimeout(r, 150));
    const row = card.shadowRoot.querySelector('#security .dv [data-k="sensor.gate_cam_gate_state"]'); card._setTab('home');
    return !!row && row.classList.contains('open') && row.textContent.includes('Gate');
  }));
  // Doors: a 24-hour timeline from Home Assistant's history; Show details opens more in the same rows (doors_view: both /
  // timeline / list; doors_timeline: fill / aligned)
  {
    const mk = (view, bars) => p.evaluate(async ([view, bars]) => {
      window.keptCard ||= card; const T = customElements.get('t-card'), el = new T(), cfg = JSON.parse(JSON.stringify(window.keptCard._config));
      cfg.panels.security = { ...(view ? { doors_view: view } : {}), ...(bars ? { doors_timeline: bars } : {}) };
      el.setConfig(cfg); card.remove(); document.body.appendChild(el); window.card = el;
      const H = window.hassObj, now = Date.now(), sec = m => (now - m * 60e3) / 1000; window.histAsks = [];
      // every door: open 3 h ago for 4 min, and 20 min ago for 1 min
      el.hass = { ...H, callWS: async m => { if (m.type !== 'history/history_during_period') return H.callWS(m); window.histAsks.push(m);
        return Object.fromEntries(m.entity_ids.map(id => [id, [{ s: 'off', lu: sec(1440) }, { s: 'on', lu: sec(180) }, { s: 'off', lu: sec(176) }, { s: 'on', lu: sec(20) }, { s: 'off', lu: sec(19) }]])); } };
      await new Promise(r => setTimeout(r, 200)); el._setTab('security'); await new Promise(r => setTimeout(r, 400));
    }, [view, bars]);
    const look = () => p.evaluate(() => { const q = s => [...card.shadowRoot.querySelectorAll('#security ' + s)], shown = el => el.getBoundingClientRect().height > 3;
      return { tl: q('.dtl').length, det: !!q('.dv.det').length, btn: q('.dmore').length, btnTxt: q('.dmore')[0]?.textContent.trim() || '', marks: q('.dtl .dtrack i').length, sum: q('.dsum')[0]?.textContent || '',
        asked: (window.histAsks || []).length, grp: q('.dgrp').filter(shown).map(g => g.textContent), ext: q('.dext').filter(shown).length, axis: q('.daxis').filter(shown).length,
        lefts: [...new Set(q('.dtl .dtrack').map(t => Math.round(t.getBoundingClientRect().left)))].length, items: card._doorItems().length }; });
    await mk(null); let r = await look();
    check('Doors open as a 24-hour timeline drawn from the history, with Show details under it', r.items > 1 && r.tl === r.items && !r.det && r.btn === 1 && r.btnTxt === `Show details · ${r.items} doors` && r.asked === 1 && r.marks === 2 * r.items && r.sum.includes(`${2 * r.items} openings`) && !r.grp.length && !r.ext, JSON.stringify(r));
    check('…by default each bar starts after its own name (fill), with no hour labels', r.lefts > 1 && r.axis === 0, JSON.stringify(r));
    check('…tapping a door\'s bar shows when the opening nearest the tap was and how long it lasted', await p.evaluate(async () => {
      let more = 0; const h = () => more++; card.addEventListener('hass-more-info', h);
      const trk = card.shadowRoot.querySelector('#security .dtl .dtrack'), b = trk.getBoundingClientRect();
      trk.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, clientX: b.right - 1, clientY: b.top + 4 }));
      await new Promise(r => setTimeout(r, 100)); card.removeEventListener('hass-more-info', h);
      const tip = card.shadowRoot.querySelector('#security .dtip'), row = trk.closest('.dtl').getBoundingClientRect(), nm = trk.previousElementSibling.getBoundingClientRect(), ago = trk.nextElementSibling.getBoundingClientRect();
      return !!tip && /^\d{1,2}:\d\d( [AP]M)? · (1 min|open now)$/.test(tip.textContent) && !!trk.querySelector('i.hit') && more === 0 && b.left - nm.right < 14 && ago.left - b.right < 14 && row.width > 0;
    }));
    {
      await p.evaluate(() => card._doorTipClear());
      const b = await p.evaluate(() => { const m = card.shadowRoot.querySelector('#security .dtl .dtrack i:last-child'), i = m.getBoundingClientRect(), t = m.parentElement.getBoundingClientRect();
        return { x: (i.left + i.right) / 2, y: (i.top + i.bottom) / 2, emptyX: t.left + 4 }; });
      await p.mouse.move(b.x, b.y); await p.waitForTimeout(80);
      const on = await p.evaluate(() => card.shadowRoot.querySelector('#security .dtip')?.textContent || '');
      await p.mouse.move(b.emptyX, b.y); await p.waitForTimeout(80);
      const off = await p.evaluate(() => !card.shadowRoot.querySelector('#security .dtip'));
      check('…with a mouse, hovering an opening on a bar shows its time, and moving off hides it', /^\d{1,2}:\d\d( [AP]M)? · (1 min|open now)$/.test(on) && off, JSON.stringify({ on, off }));
    }
    check('…tapping the openings count lists every opening, newest first; At night lists the night ones', await p.evaluate(async () => {
      const q = s => card.shadowRoot.querySelector(s), total = card._dD.reduce((n, d) => n + d.evs.filter(e => !e.cut).length, 0);
      q('#security .dsum [data-f=all]').click(); await new Promise(r => setTimeout(r, 100));
      const rows = [...card.shadowRoot.querySelectorAll('#sheet .dlog')], times = rows.map(r => r.querySelector('.dlog-t').textContent);
      const ok1 = q('#sheet').classList.contains('open') && rows.length === total && q('#sheet .sh-h b').textContent === 'Openings' && /^\d+ openings · last 24 h$/.test(q('#sheet .sh-h span').textContent);
      card._closeSheet(); const nb = q('#security .dsum [data-f=night]'), nNight = nb ? Number(nb.querySelector('b').textContent) : 0;
      let ok2 = true; if (nb) { nb.click(); await new Promise(r => setTimeout(r, 100)); ok2 = card.shadowRoot.querySelectorAll('#sheet .dlog').length === nNight; card._closeSheet(); }
      const bz = q('#security .dsum [data-f=door]'); bz.click(); await new Promise(r => setTimeout(r, 100));
      const ok3 = [...card.shadowRoot.querySelectorAll('#sheet .dlog b')].every(b => b.textContent === bz.querySelector('b').textContent); card._closeSheet();
      return ok1 && ok2 && ok3 && times.length > 1;
    }));
    const first = await p.evaluateHandle(() => card.shadowRoot.querySelector('#security .dtl'));
    await p.evaluate(() => card.shadowRoot.querySelector('#security [data-act=doorsview]').click()); await p.waitForTimeout(700); r = await look();
    for (let i = 0; i < 25 && !r.grp.length; i++) { await p.waitForTimeout(100); r = await look(); } // the titles' opening transition can run late on a busy machine
    check('…Show details opens a second line in the same rows (nothing redrawn), with the Last hour title', r.det && r.tl === r.items && r.ext === r.items && r.grp[0] === 'Last hour' && r.btnTxt === 'Show less'
      && await p.evaluate(f => f.isConnected && f === card.shadowRoot.querySelector('#security .dtl') && /openings? today/.test(f.querySelector('.dext').textContent) && /last opened/.test(f.querySelector('.dext').textContent), first), JSON.stringify(r));
    check('…a bar there still shows the bubble', await p.evaluate(async () => {
      const t = card.shadowRoot.querySelector('#security .dtl .dtrack'), b = t.getBoundingClientRect();
      t.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, clientX: b.right - 2, clientY: b.top + 4 }));
      await new Promise(r => setTimeout(r, 100)); const tip = card.shadowRoot.querySelector('#security .dtip');
      return !!tip && /·/.test(tip.textContent) && tip.getBoundingClientRect().bottom <= b.top + 1;
    }));
    { const r = await p.evaluate(async () => {
      const q = s => card.shadowRoot.querySelector(s), t = q('#security .dtl .dtrack'), b = t.getBoundingClientRect();
      t.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, clientX: b.right - 2, clientY: b.top + 4 }));
      await new Promise(r => setTimeout(r, 50)); const tip = q('#security .dtip'), box = card.shadowRoot.getElementById('security');
      box._html = 'stale'; card._doorsTick(); const kept = !!tip && tip.isConnected; // the strips have moved, but a bubble shows: kept
      card._rerender('security'); const wiped = !tip.isConnected; // (what the redraw does to it)
      box._html = 'stale'; card._doorsTick(); const redrawn = box._html !== 'stale'; // no bubble: drawn again
      return (kept && wiped && redrawn) || JSON.stringify({ tip: !!tip, kept, wiped, redrawn });
    }); check('…the minute redraw of the strips waits while a bubble shows (it used to take a tapped bubble away)', r === true, r); }
    await p.evaluate(() => card.shadowRoot.querySelector('#security [data-act=doorsview]').click()); await p.waitForTimeout(700); r = await look();
    check('…and Show less closes it again', !r.det && r.tl === r.items && !r.ext && !r.grp.length && r.btnTxt.startsWith('Show details'), JSON.stringify(r));
    await mk('both', 'aligned'); r = await look();
    check('doors_timeline: aligned puts every bar on one scale, with the hour labels', r.lefts === 1 && r.axis === 1 && r.tl === r.items, JSON.stringify(r));
    { // doors_hours: 6 → the window is the last 6 hours: the opening 3 h ago is in it (now halfway along), and every count follows
      await mk('both', null); await p.evaluate(() => { const c = card._config; card.setConfig({ ...c, panels: { ...c.panels, security: { ...c.panels.security, doors_hours: 6 } } }); });
      await p.waitForTimeout(600);
      const r6 = await p.evaluate(() => { const q = s => [...card.shadowRoot.querySelectorAll('#security ' + s)];
        const i = q('.dtl .dtrack i')[0], pos = parseFloat(i?.style.insetInlineStart);
        return { head: q('.dhead')[0]?.textContent.trim(), pos, marks: q('.dtl .dtrack i').length, items: card._doorItems().length }; });
      check('doors_hours: 6 shows the last 6 hours (header, bars placed on that scale)', r6.head === 'Doors · last 6 h' && Math.abs(r6.pos - 50) < 2 && r6.marks === 2 * r6.items, JSON.stringify(r6));
    }
    await mk('list'); r = await look();
    check('doors_view: list shows the details, with no button', r.det && r.ext === r.items && r.btn === 0, JSON.stringify(r));
    await mk('timeline'); r = await look();
    check('doors_view: timeline shows only the timeline', !r.det && r.tl === r.items && r.btn === 0 && !r.ext, JSON.stringify(r));
    check('a door that opens shows at once, before the history has it', await p.evaluate(async () => {
      const id = card._doorItems()[0].id, H = card._hass._raw || card._hass; card.hass = { ...H, states: { ...H.states, [id]: { ...H.states[id], state: 'on', last_changed: new Date().toISOString() } } };
      await new Promise(r => setTimeout(r, 300)); const row = card.shadowRoot.querySelector(`#security .dtl[data-k="${id}"]`);
      return row?.classList.contains('open') && !!row.querySelector('.dtrack i.now') && row.querySelector('.dago').textContent.startsWith('Open') && card.shadowRoot.querySelector('#security .dtl') === row;
    }));
    await p.evaluate(async () => { const k = window.keptCard; card.remove(); document.body.appendChild(k); window.card = k; k.hass = window.hassObj; k._setTab('home'); delete window.keptCard; await new Promise(r => setTimeout(r, 200)); });
  }
  check('the Security tab\'s counter follows a gate opening and closing right away', await p.evaluate(async () => {
    // the card draws a change on the next animation frame, which a busy test machine can hold back: each step waits
    // (up to 2 s) for the counter to show what it should, then reads it
    const badge = () => Number(card.shadowRoot.querySelector('.tb[data-tab="security"] .bd')?.textContent || 0);
    const H = window.hassObj, put = async (st, ok = () => true) => { card.hass = { ...H, states: { ...H.states, 'sensor.gate_cam_gate_state': { ...H.states['sensor.gate_cam_gate_state'], state: st }, 'binary_sensor.gate': { ...H.states['binary_sensor.gate'], state: 'off' } } };
      await new Promise(r => setTimeout(r, 150)); for (let i = 0; i < 20 && !ok(); i++) await new Promise(r => setTimeout(r, 100)); return badge(); };
    card._setTab('home'); const n0 = await put('closed'), n1 = await put('open', () => badge() > n0), n2 = await put('closed', () => badge() === n0);
    card.hass = H; return n1 > n0 && n2 === n0 || JSON.stringify([n0, n1, n2]);
  }).then(r => { if (r !== true) console.log('      got', r); return r === true; }));
  check('rename sheets show each entity\'s name (not "false")', await p.evaluate(async () => {
    card.editMode = true; card._setTab('security'); await new Promise(r => setTimeout(r, 200));
    card.shadowRoot.querySelector('#security [data-act=rnsec]').click(); await new Promise(r => setTimeout(r, 200));
    const vals = [...card.shadowRoot.querySelectorAll('#sheet [data-rename]')].map(i => i.value); card._closeSheet(); card.editMode = false; card._setTab('home');
    return vals.length > 0 && !vals.includes('false') && vals.every(v => v);
  }));
  // irrigation: its valves (a valve entity and a switch), named, and they open / start with a second tap
  await p.evaluate(() => card._setTab('water')); await p.waitForTimeout(150);
  check('irrigation panel shows its valves', await p.evaluate(() => { const v = [...card.shadowRoot.querySelectorAll('#irrigation .valve')]; return v.length === 2 && v[0].textContent.includes('Front lawn') && v[0].textContent.includes('Watering') && v[1].textContent.includes('Drip Zone') && v[1].textContent.includes('Closed'); }));
  // two taps 0.4 s apart (a quick double tap on a zone with a duration opens the duration instead)
  for (const id of ['valve.garden', 'switch.drip_zone']) for (let k = 0; k < 2; k++) { await p.evaluate(id => card.shadowRoot.querySelector(`#irrigation .valve[data-id="${id}"]`).click(), id); await p.waitForTimeout(400); }
  check('a valve closes with valve.close_valve, a switch zone starts with switch.turn_on', await p.evaluate(() => (window.calls || []).some(c => c[0] === 'valve' && c[1] === 'close_valve' && c[2].entity_id === 'valve.garden') && (window.calls || []).some(c => c[0] === 'switch' && c[1] === 'turn_on' && c[2].entity_id === 'switch.drip_zone')));
  await p.evaluate(() => card._setTab('home'));
  // states Home Assistant has not filled in yet (just after a restart): no "NaN" anywhere
  check('unknown states with no attributes show "—", never NaN', await p.evaluate(async () => {
    const h = JSON.parse(JSON.stringify(window.hassObj)); for (const k in h.states) { h.states[k].state = 'unknown'; h.states[k].attributes = {}; }
    card.hass = h; let ok = true;
    for (const t of ['home', 'security', 'climate', 'energy', 'car', 'water', 'system']) { card._setTab(t); await new Promise(r => setTimeout(r, 120)); if (/NaN|undefined/.test(card.shadowRoot.textContent)) ok = false; }
    card.hass = window.hassObj; card._setTab('home'); await new Promise(r => setTimeout(r, 150)); return ok;
  }));
  // names and states come from users and integrations: markup in them must show as text, never become HTML
  { const r = await p.evaluate(async () => {
    const X = '<img data-xss src="x">', wait = ms => new Promise(r => setTimeout(r, ms)), found = [], cfg = JSON.parse(JSON.stringify(card._config));
    const scan = where => { const n = card.shadowRoot.querySelectorAll('[data-xss]').length; if (n) found.push(`${where}: ${n}`); };
    for (const mode of ['names', 'states']) {
      const h = { ...window.hassObj, states: JSON.parse(JSON.stringify(window.hassObj.states)) };
      for (const k in h.states) {
        const st = h.states[k];
        if (mode === 'names') st.attributes = { ...st.attributes, friendly_name: X + (st.attributes.friendly_name || k), app_name: st.attributes.app_name ? X : undefined };
        else if (isNaN(parseFloat(st.state))) st.state = X;
      }
      // a TV that lists Jellyfin (its name is in the Jellyfin sheets' subtitle) and a power-drawing device on the Energy card
      h.states['media_player.xss_tv'] = { entity_id: 'media_player.xss_tv', state: 'on', attributes: { friendly_name: X + 'TV', source_list: ['Jellyfin'] } };
      // door history: an opening per door 3 h ago, so the Doors rows and the lists of openings have entries
      const ago = m => (Date.now() - m * 60e3) / 1000;
      h.callWS = async m => m.type === 'history/history_during_period' ? Object.fromEntries(m.entity_ids.map(id => [id, [{ s: 'off', lu: ago(1440) }, { s: 'on', lu: ago(180) }, { s: 'off', lu: ago(179) }]])) : window.hassObj.callWS(m);
      const c2 = JSON.parse(JSON.stringify(cfg)); c2.panels = { ...(c2.panels || {}), energy: { ...(c2.panels?.energy || {}), consumers: [{ entity: 'sensor.ev_power' }] } };
      card.hass = h; card.setConfig(c2); card.hass = h; await wait(600); // the config is read again: names it keeps (pumps, devices) come from these states
      for (const t of ['home', 'security', 'climate', 'energy', 'car', 'water', 'media', 'system']) { card._setTab(t); await wait(200); scan(`${mode} · ${t} tab`); }
      for (const k of ['lights', 'temps', 'weather', 'power', 'jflib:movies', 'jflib:shows']) { card._openInfo(k); await wait(250); scan(`${mode} · ${k} sheet`); card._closeSheet(); }
      // Security → Doors: the details view and the lists of openings (all, one door's, at night) carry door names
      card._setTab('security'); await card._loadDoorHist(card._doorItems()); await wait(300); card._doorsFlip(); await wait(400); scan(`${mode} · doors details`); card._doorsFlip(); await wait(400);
      for (const [f, door] of [['all'], ['night'], ['door', card._dD?.[0]?.id]]) { card._doorLog(f, door); await wait(150); scan(`${mode} · doors ${f} list`); card._closeSheet(); }
      if (!card._dD?.some(d => d.evs.length)) found.push(`${mode} · doors: no openings to list`);
      for (const room of Object.keys(card._three.rooms)) { card._select(room); await wait(120); scan(`${mode} · ${room} room`); }
      card._select(null);
    }
    card.setConfig(cfg); card.hass = window.hassObj; card._setTab('home'); await wait(600);
    return found.length ? found.join('; ') : true;
  }); check('markup in entity names and states is shown as text everywhere (no HTML injection)', r === true, r); }
  check('two rooms on the same area: each keeps its own label, none left empty in the corner', await p.evaluate(async () => {
    const T = customElements.get('t-card'), el = new T(), cfg = JSON.parse(JSON.stringify(card._config));
    cfg.house.rooms.push({ area: 'living_room', name: 'Living room corridor', rects: [[0, 14, 3, 16]] });
    el.setConfig(cfg); card.remove(); document.body.appendChild(el); window.card = el; el.hass = window.hassObj; await new Promise(r => setTimeout(r, 900));
    const L = [...el.shadowRoot.querySelectorAll('.lbl')], t = L.map(l => l.textContent);
    const ok = !L.some(l => !l.textContent.trim()) && t.some(x => x.includes('Living Room')) && t.some(x => x.includes('Living room corridor'));
    el.remove(); const c = new T(); c.setConfig(JSON.parse(JSON.stringify(cfg)).house ? (cfg.house.rooms.pop(), cfg) : cfg); document.body.appendChild(c); window.card = c; c.hass = window.hassObj; await new Promise(r => setTimeout(r, 600)); return ok;
  }));
  await p.evaluate(() => card._setTab('home')); await p.waitForTimeout(200);
  const cfg0 = await p.evaluate(() => JSON.stringify(card._config));
  check('modes: icons from their names, renamed from the Modes panel (pencil while editing)', await p.evaluate(async () => {
    const ico = () => [...card.shadowRoot.querySelectorAll('#modes .tile')].map(b => b.querySelector('ha-icon')?.getAttribute('icon'));
    const before = ico(); card.editMode = true; await new Promise(r => setTimeout(r, 150));
    card.shadowRoot.querySelector('#modes [data-act=rnsec]')?.click(); await new Promise(r => setTimeout(r, 150));
    const inp = card.shadowRoot.querySelector('#sheet [data-rename="input_boolean.guests"]'); if (!inp) return 'no rename row ' + before;
    inp.value = 'Visitors'; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
    const keep = window.__sweetHomeEditor; window.__sweetHomeEditor = { isConnected: true, applyExternal: c => { card.setConfig(c); } };
    card.shadowRoot.querySelector('#sheet [data-act=rnsave]').click(); await new Promise(r => setTimeout(r, 1500)); window.__sweetHomeEditor = keep;
    const names = [...card.shadowRoot.querySelectorAll('#modes .tile span')].map(x => x.textContent); card.editMode = false;
    const ok = before[0] === 'mdi:account-multiple' && before[1] === 'mdi:motion-sensor-off' && before[2] === 'mdi:weather-night' && names.includes('Visitors'); if (!ok) console.log(JSON.stringify([before, names])); return ok;
  }));
  check('Look → automatic icons off: Home Assistant\'s icons', await p.evaluate(async () => {
    const h = window.hassObj; h.states['input_boolean.guests'] = { ...h.states['input_boolean.guests'], attributes: { ...h.states['input_boolean.guests'].attributes, icon: 'mdi:home-heart' } }; card.hass = { ...h, states: { ...h.states } };
    card.setConfig({ ...JSON.parse(JSON.stringify(card._config)), smart_icons: false }); await new Promise(r => setTimeout(r, 1200));
    const off = card.shadowRoot.querySelector('#modes .tile ha-icon')?.getAttribute('icon');
    card.setConfig({ ...JSON.parse(JSON.stringify(card._config)), smart_icons: true }); await new Promise(r => setTimeout(r, 1200));
    return off === 'mdi:home-heart' && card.shadowRoot.querySelector('#modes .tile ha-icon')?.getAttribute('icon') === 'mdi:account-multiple';
  }));
  await p.evaluate(async c => { card.setConfig(JSON.parse(c)); await new Promise(r => setTimeout(r, 1200)); card._select('living_room'); await new Promise(r => setTimeout(r, 200)); }, cfg0);
  check('typing in the editor: one rebuild after the last letter, and the 3D view is kept when the house did not change', await p.evaluate(async () => {
    const scene = card._three; let n = 0; const orig = card._rebuild.bind(card); card._rebuild = soft => { n++; return orig(soft); };
    for (const t of ['M', 'My', 'My ', 'My H', 'My Ho', 'My Hom', 'My Home']) { card.setConfig({ ...JSON.parse(card._cfgJSON), title: t }); await new Promise(r => setTimeout(r, 60)); }
    await new Promise(r => setTimeout(r, 900)); card._rebuild = orig;
    return n === 1 && card._three === scene && card.shadowRoot.contains(scene.cv);
  }));
  check('changing the house rebuilds the 3D view once, from the same camera angle', await p.evaluate(async () => {
    const old = card._three; old.goal.theta = old.orbit.theta = 1.234; old.goal.radius = old.orbit.radius = 19;
    const c = JSON.parse(card._cfgJSON); c.house.wall_height = 1.2; card.setConfig(c); await new Promise(r => setTimeout(r, 400));
    const waited = card._three === old; await new Promise(r => setTimeout(r, 2500));
    const sc = card._three; c.house.wall_height = undefined; delete c.house.wall_height; card.setConfig(c); await new Promise(r => setTimeout(r, 2500));
    return waited && sc && sc !== old && Math.abs(sc.goal.theta - 1.234) < 1e-6 && sc.goal.radius === 19;
  }));
  check('the header shows its house icon (and no stray text)', await p.evaluate(() => { const t = card.shadowRoot.querySelector('.title'); return t.querySelector('ha-icon')?.getAttribute('icon') === 'mdi:home-modern' && !t.querySelector('img') && !t.textContent.includes('%'); }));
  { const r = await p.evaluate(async () => {
      const sc = card._three, c = JSON.parse(card._cfgJSON); c.default_view = { pc: 'top' }; c.default_floor = { pc: 1 }; card.setConfig(c); await new Promise(r => setTimeout(r, 700));
      const ok = card._three === sc && card._three.vmode === 'top' && card._level === 1; return ok || JSON.stringify({ same: card._three === sc, sc: !!sc, vmode: card._three?.vmode, level: card._level, lv: card._model?.levels?.length });
    });
    check('Look → start view and floor for computers: shown right away (no 3D rebuild)', r === true, r); }
  check('holding a floor button no longer sets a start floor (My view does)', await p.evaluate(async () => {
    localStorage.clear();
    const press = async el => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, clientX: 5, clientY: 5, button: 0 })); await new Promise(r => setTimeout(r, 650)); el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, composed: true })); };
    const btn = card.shadowRoot.querySelector('#lvls [data-level="0"]'); await press(btn);
    const none = !Object.keys(localStorage).some(k => /:(floor|myview)$/.test(k)) && !btn.dataset.lp;
    const c = JSON.parse(card._cfgJSON); delete c.default_view; delete c.default_floor; card.setConfig(c); await new Promise(r => setTimeout(r, 700));
    return none;
  }));
  check('editor preview (Home Assistant makes a new card for each change): the new card takes over the same 3D view, no "Building your home"', await p.evaluate(async () => {
    const swap = cfg => { const old = window.card, el = new old.constructor(); el.preview = true; el.setConfig(cfg); el.hass = window.hassObj; const parent = old.parentNode; old.remove(); parent.appendChild(el); window.card = el; return el; };
    window.card.preview = true; const sc = window.card._three, theta = sc.goal.theta;
    const c = JSON.parse(window.card._cfgJSON); c.title = 'Renamed'; const el = swap(c); await new Promise(r => setTimeout(r, 300));
    const kept = el._three === sc && el.shadowRoot.contains(sc.cv) && el.shadowRoot.getElementById('loading').classList.contains('gone') && sc.card === el;
    // the house changes: the old view stays on screen, then one new 3D view from the same angle
    sc.goal.theta = sc.orbit.theta = 0.777; const c2 = JSON.parse(el._cfgJSON); c2.house.wall_height = 1.2; const el2 = swap(c2); await new Promise(r => setTimeout(r, 200));
    const meanwhile = el2._three === sc && el2.shadowRoot.getElementById('loading').classList.contains('gone');
    await new Promise(r => setTimeout(r, 3000)); const sc2 = el2._three;
    const rebuilt = sc2 && sc2 !== sc && Math.abs(sc2.goal.theta - 0.777) < 1e-6;
    const c3 = JSON.parse(el2._cfgJSON); delete c3.house.wall_height; c3.title = c.title === 'Renamed' ? undefined : c.title; delete c3.title; const el3 = swap(c3); await new Promise(r => setTimeout(r, 3000)); el3.preview = false;
    return kept && meanwhile && rebuilt || JSON.stringify({ kept, meanwhile, rebuilt });
  }) === true);
  check('edit mode: leaving the view and coming back keeps (or rebuilds) the 3D view', await p.evaluate(async () => {
    const el = window.card, parent = el.parentNode; el.editMode = true; const sc = el._three;
    el.remove(); await new Promise(r => setTimeout(r, 100)); parent.appendChild(el); await new Promise(r => setTimeout(r, 200));
    const quick = el._three === sc && el.shadowRoot.contains(sc.cv);
    el.remove(); await new Promise(r => setTimeout(r, 5600)); parent.appendChild(el); await new Promise(r => setTimeout(r, 3500));
    const later = !!el._three && el._three !== sc && el.shadowRoot.contains(el._three.cv) && el.shadowRoot.getElementById('loading').classList.contains('gone');
    el.editMode = false; return quick && later || JSON.stringify({ quick, later });
  }) === true);
  check('nothing is loaded from outside (fonts are bundled)', !p.outside.length, p.outside.join(' '));
  check('a °F home: 72 °F is the colour of 22 °C (comfortable), not of a heat wave', await p.evaluate(async () => {
    const h = window.hassObj, col = async (t, unit) => { card.hass = { ...h, config: { ...(h.config || {}), unit_system: { temperature: unit } }, states: { ...h.states, 'sensor.living_room_temperature': { ...h.states['sensor.living_room_temperature'], state: String(t) } } }; await new Promise(r => setTimeout(r, 200)); card._select('living_room'); await new Promise(r => setTimeout(r, 200)); return card.shadowRoot.querySelector('#drawer .dstats b')?.style.color; };
    const f = await col(71.6, '°F'), c = await col(22, '°C'), hot = await col(71.6, '°C'); card._select(null); card.hass = h;
    return f && f === c && f !== hot;
  }));
  { const r = await cardModSurvives(p); check('card-mod: its styles stay after the card is redrawn (config change, house change)', r === true, r); }
  { const r = await p.evaluate(async () => {
    // the water tank's label: on the water (wet) or on the empty glass above it (dry), so it can be coloured to stay readable
    const h = card._hass._raw || card._hass, cfg0 = card._config, id = 'sensor.water_tank_level';
    card.setConfig({ ...cfg0, panels: { ...(cfg0.panels || {}), water: { ...(cfg0.panels?.water || {}), tank: id } } }); await new Promise(r => setTimeout(r, 900));
    const lbl = lvl => { h.states[id] = { entity_id: id, state: String(lvl), attributes: {} }; card._hass = h; const t = document.createElement('template'); t.innerHTML = card._rWater(); return t.content.querySelector('.tank-lbl')?.className; };
    const full = lbl(80), low = lbl(30);
    delete h.states[id]; card._hass = h; card.setConfig(cfg0); await new Promise(r => setTimeout(r, 900));
    return (/\bwet\b/.test(full) && /\bdry\b/.test(low)) || JSON.stringify({ full, low });
  }); check('water tank: the level label knows whether it sits on the water or on the empty glass (readable in the light look)', r === true, r); }
  { const r = await p.evaluate(async () => {
    // the energy flow: a bubble glows only while power flows through it (grid / solar sensors picked in the config)
    const cfg0 = card._config; card.setConfig({ ...cfg0, panels: { ...(cfg0.panels || {}), energy: { grid_power: 'sensor.grid_power', solar_power: 'sensor.solar_power' } } }); await new Promise(r => setTimeout(r, 900));
    const h = card._hass._raw || card._hass, keep = { ...h.states }, out = {};
    const flow = (grid, solar) => {
      h.states = { ...keep, 'sensor.grid_power': { ...keep['sensor.grid_power'], state: String(grid) }, 'sensor.solar_power': { ...keep['sensor.solar_power'], state: String(solar) } };
      card._hass = h; const t = document.createElement('template'); t.innerHTML = card._rEnergy();
      const cls = sel => t.content.querySelector(sel)?.className || '';
      return { sun: /\bon\b/.test(cls('.n-sun')), grid: /\bon\b/.test(cls('.n-grid')), exp: /\bexp\b/.test(cls('.n-grid')), home: /\bon\b/.test(cls('.n-home')), devs: [...t.content.querySelectorAll('.n-dev')].map(d => /\bon\b/.test(d.className)) };
    };
    const night = flow(438, 0);
    out.night = !night.sun && night.grid && night.home && night.devs.every(Boolean);
    const sunny = flow(-500, 2100);
    out.exporting = sunny.sun && sunny.grid && sunny.exp && sunny.home;
    const idle = flow(0, 0);
    out.idle = !idle.sun && !idle.grid && !idle.home;
    h.states = keep; card._hass = h; card.setConfig(cfg0); await new Promise(r => setTimeout(r, 900));
    return Object.values(out).every(Boolean) || JSON.stringify({ ...out, night, sunny, idle });
  }); check('energy flow: a bubble glows only while power flows (no Solar glow at 0 W, Grid glows importing or exporting)', r === true, r); }
  check('no page errors (card)', !p.errors.length, p.errors.join(' | '));
  await p.close();

  // a home with no rooms yet: say what to do; a panel switched off is hidden. Another card on the page keeps running
  // (it switches the shared model to its own house), as on a dashboard with two cards
  p = await open('?config=demo');
  { const r = await p.evaluate(async () => {
    const T = customElements.get('t-card'), el = new T(), other = new T(); other.setConfig(JSON.parse(JSON.stringify(card._config))); other.hass = window.hassObj; const iv = setInterval(() => other._renderLegend?.(), 5); setTimeout(() => clearInterval(iv), 1500);
    el.setConfig({ house: { rooms: [] }, panels: { security: false } }); card.remove(); document.body.appendChild(el); window.card = el;
    el.hass = { ...window.hassObj, areas: {}, floors: {} }; await new Promise(r => setTimeout(r, 900));
    const L = el.shadowRoot.getElementById('loading');
    const ok = L.classList.contains('noroom') && L.textContent.includes('No rooms yet') && !el.shadowRoot.getElementById('hint').classList.contains('show'); return ok || JSON.stringify({ cls: L.className, txt: L.textContent.slice(0, 80), hint: el.shadowRoot.getElementById('hint').className, three: !!el._three, shared: !!el._three?.card });
  }); check('no rooms yet: the 3D view says how to add them, no tap-a-room tip', r === true, r); }
  check('a panel switched off is hidden (Security off: no Security tab, cameras too)', await p.evaluate(() => ![...card.shadowRoot.querySelectorAll('#tabs [data-tab]')].some(t => t.dataset.tab === 'security')));
  check('no page errors (empty home)', !p.errors.length, p.errors.join(' | '));
  await p.close();

  // Kiosk mode: the card inside a made-up Home Assistant page (header in hui-root, sidebar in home-assistant-main)
  p = await open('?config=demo');
  { const r = await p.evaluate(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms)), c0 = card._config, H = card._hass._raw || card._hass, out = {};
      const mk = (tag, parent) => { const e = document.createElement(tag); parent.appendChild(e); return e; };
      const ha = mk('home-assistant', document.body), main = mk('home-assistant-main', ha.attachShadow({ mode: 'open' })), mS = main.attachShadow({ mode: 'open' });
      const drawer = mk('ha-drawer', mS), dS = drawer.attachShadow({ mode: 'open' }); dS.innerHTML = '<aside class="mdc-drawer">menu</aside><div class="mdc-drawer-app-content"><slot></slot></div>';
      const sidebar = mk('ha-sidebar', drawer), panel = mk('ha-panel-lovelace', drawer); panel.lovelace = { config: { views: [] } };
      const root = mk('hui-root', panel.attachShadow({ mode: 'open' })), rS = root.attachShadow({ mode: 'open' });
      rS.innerHTML = '<div class="header"><div class="toolbar"><ha-menu-button>≡</ha-menu-button></div></div><div id="view"></div>';
      const disp = el => getComputedStyle(el).display;
      const bars = () => `${disp(rS.querySelector('.header')) === 'none' ? 'H' : ''}${disp(sidebar) === 'none' && disp(dS.querySelector('.mdc-drawer')) === 'none' ? 'S' : ''}${disp(rS.querySelector('.header')) !== 'none' && disp(rS.querySelector('ha-menu-button')) === 'none' ? 'M' : ''}` || '-'; // M: the menu button hidden on a header still shown
      const kid = { id: 'k1', name: 'Kids tablet', is_admin: false }, admin = { id: 'a1', name: 'Mousa', is_admin: true };
      const as = async (user, kiosk) => { card._kioskEnvC = null; card.setConfig({ ...c0, kiosk }); card.hass = { ...H, user }; await wait(100); return bars(); };
      rS.getElementById('view').appendChild(card); await wait(400);
      out.none = await as(kid, undefined) === '-';
      out.kid = await as(kid, 'non_admins') === 'HS'; out.admin = await as(admin, 'non_admins') === '-';
      await wait(500); out.title = card.shadowRoot.querySelector('.title')?.dataset.lp === 'kiosk'; // after the redraw
      out.person = await as(kid, { others: 'none', users: { 'kids tablet': 'sidebar' } }) === 'SM'; // header shown: its menu button goes with the sidebar
      out.device = await as(kid, { devices: ['phone'] }) === '-'; // the test browser is a computer
      out.entity = await as(kid, { entity: 'input_boolean.nope' }) === '-';
      // the kiosk entity as a tile in the Modes card: admins only (a one-tap way back); tile: false hides it
      const KS = { ...H.states, 'input_boolean.kiosk': { entity_id: 'input_boolean.kiosk', state: 'on', attributes: { friendly_name: 'Kiosk' }, last_changed: new Date().toISOString() } };
      const tileAs = async (user, kiosk) => { card._kioskEnvC = null; card.setConfig({ ...c0, kiosk }); card.hass = { ...H, states: KS, user }; await wait(150); card._setTab('home'); return card.shadowRoot.querySelector('#modes [data-kiosk]'); };
      const kt = await tileAs(admin, { entity: 'input_boolean.kiosk' });
      out.tileAdmin = !!kt && kt.classList.contains('on') && kt.dataset.act === 'toggle' && card.shadowRoot.getElementById('modes').style.display !== 'none' && bars() === '-';
      out.tileKid = !(await tileAs(kid, { entity: 'input_boolean.kiosk' })) && bars() === 'HS';
      out.tileOff = !(await tileAs(admin, { entity: 'input_boolean.kiosk', tile: false }));
      out.tileSensor = !(await tileAs(admin, { entity: 'binary_sensor.nope' }));
      await as(kid, true); card.editMode = true; await wait(50); out.editing = bars() === '-'; card.editMode = false; await wait(50); out.back = bars() === 'HS';
      // the kiosk-mode plugin with its kiosk_mode block in the dashboard's raw config: it decides
      window.KioskMode = {}; panel.lovelace.config.kiosk_mode = { kiosk: true }; out.plugin = await as(kid, true) === '-';
      delete panel.lovelace.config.kiosk_mode; out.pluginNoBlock = await as(kid, true) === 'HS'; delete window.KioskMode;
      // the way back: held title (admin: for a minute; a non-admin with no PIN: not at all)
      await as(admin, true); card._kioskPeek(); await wait(50); out.peek = bars() === '-'; card._kioskPeekUntil = 0; card._kiosk(); out.peekEnd = bars() === 'HS';
      await as(kid, true); card._kioskPeek(); await wait(50); out.noPeek = bars() === 'HS';
      // two cards on one dashboard add up; the card leaving the dashboard gives the bars back
      const other = document.createElement(card.localName); other.setConfig({ ...c0, kiosk: 'header' }); rS.getElementById('view').appendChild(other); other.hass = { ...H, user: kid }; await wait(100);
      card.setConfig({ ...c0 }); await wait(100); out.two = bars() === 'H'; other.remove(); await wait(50); out.left = bars() === '-';
      card.setConfig({ ...c0, kiosk: true }); await wait(50); out.again = bars() === 'HS';
      document.body.appendChild(card); await wait(50); out.gone = bars() === '-' && !rS.getElementById('sweet-home-kiosk') && !mS.getElementById('sweet-home-kiosk');
      card.setConfig(c0); card.hass = H; ha.remove(); await wait(200);
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('kiosk mode: Home Assistant\'s bars hidden per admin / others / person / device / entity, shown while editing, the plugin\'s block wins, held title, two cards, leaving', r === true, r); }
  check('no page errors (kiosk)', !p.errors.length, p.errors.join(' | '));
  await p.close();

  console.log('calendar');
  p = await open('?config=demo');
  { const r = await p.evaluate(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms)), R = card.shadowRoot, c0 = card._config, out = {};
      const chip = () => R.querySelector('#hdr .calchip'), shown = el => !!el && el.style.display !== 'none' && el.offsetParent !== null;
      const tabBtn = () => R.querySelector('#tabs .tb[data-tab=calendar]'), tabName = () => tabBtn()?.querySelector('.tl')?.textContent;
      const set = async cal => { card.setConfig({ ...c0, panels: { ...(c0.panels || {}), calendar: cal } }); await wait(900); };
      const C = () => R.getElementById('calendar'), T = () => R.getElementById('todo'), click = async (el, ms = 120) => { el.click(); await wait(ms); };
      // nothing picked: no badge, no tab, no tile, nothing fetched
      out.off = !chip() && !tabBtn() && !R.querySelector('#glance .gl[data-kind=cal],#glance .gl[data-kind=todo]') && !(window.api || []).some(x => x.startsWith('calendars/'));
      // calendars and to-do lists: their own tab, named after both; nothing on the Home tab but the tiles
      await set({ entities: ['calendar.bins', 'calendar.family'], todo: ['todo.shopping', 'todo.chores'] });
      out.fetched = ['calendar.bins', 'calendar.family'].every(id => window.api.some(x => x.startsWith(`calendars/${id}?start=`))) && ['todo.shopping', 'todo.chores'].every(id => window.ws.some(m => m.type === 'todo/item/list' && m.entity_id === id));
      out.tab = tabName() === 'Calendar & To-do' && !tabBtn().querySelector('.bd') && !R.querySelector('[data-tab=home] #calendar');
      out.badge = chip()?.classList.contains('due') && /Yellow bin tomorrow/.test(chip().textContent) && chip().dataset.tab === 'calendar';
      out.tile = !R.querySelector('#glance .gl[data-kind=cal]') && /3 to do/.test(R.querySelector('#glance .gl[data-kind=todo]')?.textContent || '') && /1 late/.test(R.querySelector('#glance .gl[data-kind=todo]')?.textContent || '');
      // the Today & tomorrow card on the Home tab (instead of the Next up tile): the late and today's to-do items under
      // Today, tomorrow's bin under Tomorrow with "Put out tonight"
      const A = () => R.getElementById('agenda'), agRows = () => [...A().querySelectorAll('.dsec,.calrow,.tdrow')].map(x => x.classList.contains('dsec') ? '#' + x.textContent : x.querySelector('.m2').firstChild.textContent);
      out.agenda = shown(A()) && agRows().join() === '#Today,Bread,Vacuum,#Tomorrow,Yellow bin' && /Put out tonight/.test(A().querySelector('.calrow.due')?.textContent || '');
      // Bins can't delete events (CalDAV-like): its pop-up says so, with no Delete
      // its icon and title open the tab; its arrow folds the list away (and back)
      await click(A().querySelector('.aglink'), 400);
      out.agLink = card._tab === 'calendar'; card._setTab('home'); await wait(300);
      await click(A().querySelector('.agfold'), 150);
      out.agFold = !A().querySelector('.calrow,.tdrow') && A().querySelector('.agcount')?.textContent === '3' && A().querySelector('.agfold').getAttribute('aria-expanded') === 'false' && localStorage.getItem('sweet-home-agenda-folded') === '1';
      await click(A().querySelector('.agfold'), 150);
      out.agUnfold = agRows().join() === '#Today,Bread,Vacuum,#Tomorrow,Yellow bin' && !A().querySelector('.agcount');
      await click(A().querySelector('.calrow'), 200);
      out.noDel = /Yellow bin/.test(R.querySelector('#sheet.open .sheet')?.textContent || '') && !!R.querySelector('#sheet.open .cwnodel') && !R.querySelector('#sheet.open [data-do=evdel]');
      card._closeSheet(); await wait(300);
      // the badge opens the tab (no pop-up any more)
      await click(chip(), 400);
      out.opens = card._tab === 'calendar' && !R.querySelector('#sheet.open') && shown(C()) && shown(T());
      // the month: today marked, tomorrow's bin in its cell, today picked with its events under the month
      const tom = new Date(); tom.setDate(tom.getDate() + 1); const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const cell = d => C().querySelector(`.cwd[data-day="${ymd(d)}"]`);
      out.month = !!C().querySelector('.cwmonth') && cell(new Date()).classList.contains('today') && cell(new Date()).classList.contains('chosen') && /Yellow bin/.test(cell(tom).textContent) && /Nothing on this day/.test(C().textContent);
      await click(cell(tom));
      out.pick = cell(tom).classList.contains('chosen') && [...C().querySelectorAll('.calrow')].map(x => x.querySelector('.m2').firstChild.textContent).join() === 'Yellow bin';
      // a calendar hidden with its chip: its events go (remembered on this device), and come back
      const bins = C().querySelector('.cwcal[data-id="calendar.bins"]'); await click(bins);
      out.hide = !/Yellow bin/.test(C().querySelector('.cwmonth').textContent) && JSON.parse(localStorage.getItem('sweet-home-cal-hidden')).includes('calendar.bins');
      await click(C().querySelector('.cwcal[data-id="calendar.bins"]'));
      out.show = /Yellow bin/.test(C().querySelector('.cwmonth').textContent) && JSON.parse(localStorage.getItem('sweet-home-cal-hidden')).length === 0;
      // week and day: an hour grid; ‹ › move, Today comes back (today picked again first: on the last day of a week,
      // tomorrow, picked above, is in the next week)
      await click(cell(new Date()));
      await click(C().querySelector('[data-do=view][data-v=week]'), 500);
      const t0 = C().querySelector('.cwtitle').textContent;
      out.week = C().querySelectorAll('.cwtg .cwcol').length === 7 && !C().querySelector('.cwmonth') && C().querySelectorAll('.cwcol.today .cwnow').length === 1;
      await click(C().querySelector('[data-do=nav][data-d="1"]'), 500);
      out.nav = C().querySelector('.cwtitle').textContent !== t0 && !C().querySelector('.cwcol.today');
      await click(C().querySelector('[data-do=today]'), 300);
      out.today = C().querySelector('.cwtitle').textContent === t0;
      await click(C().querySelector('[data-do=view][data-v=day]'), 500);
      out.day = C().querySelectorAll('.cwtg.one .cwcol').length === 1;
      // three days on: Football at 6 pm on the grid; tapped, its details; Family deletes events: a second tap deletes it
      for (let i = 0; i < 3; i++) await click(C().querySelector('[data-do=nav][data-d="1"]'), 400);
      const fb = C().querySelector('.cwev'); out.grid = /Football/.test(fb?.textContent || '') && Math.abs(parseFloat(fb.style.top) - 18 * 44) < 1;
      await click(fb, 200);
      const sh = () => R.querySelector('#sheet.open .sheet');
      out.details = /Football/.test(sh()?.textContent || '') && /Stadium/.test(sh().textContent) && /Family/.test(sh().textContent);
      // its place: opened on a map
      const wo = window.open; let opened = ''; window.open = u => { opened = u; return null; };
      await click(sh().querySelector('[data-do=evmap]')); window.open = wo;
      out.map = /^https:\/\/(maps\.apple\.com\/\?q=|www\.google\.com\/maps\/search\/\?api=1&query=)Stadium$/.test(opened);
      window.ws = []; await click(sh().querySelector('[data-do=evdel]')); await click(sh().querySelector('[data-do=evdel]'), 300);
      out.del = window.ws.some(m => m.type === 'calendar/event/delete' && m.entity_id === 'calendar.family' && m.uid === 'fb1') && !R.querySelector('#sheet.open');
      // New event: on the day shown, saved to the calendar that takes new events
      window.calls = []; await click(C().querySelector('[data-do=add]'), 200);
      const f = sh(), put = (k, v) => { const el = f.querySelector(`[data-calf=${k}]`); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
      const d3 = new Date(); d3.setDate(d3.getDate() + 3);
      out.form = !!f && f.querySelector('[data-calf=sd]').value === ymd(d3) && f.querySelector('[data-calf=st]').value === '09:00';
      await click(f.querySelector('[data-do=save]'));
      out.needsTitle = !window.calls.length && R.getElementById('toast').classList.contains('bad');
      put('title', 'Dentist'); put('st', '09:00'); put('et', '08:00');
      await click(f.querySelector('[data-do=save]'));
      out.endAfter = !window.calls.length;
      put('et', '10:00'); put('loc', 'Clinic');
      await click(f.querySelector('[data-do=save]'), 300);
      const c = window.calls.find(x => x[0] === 'calendar');
      out.created = !!c && c[1] === 'create_event' && c[2].entity_id === 'calendar.family' && c[2].summary === 'Dentist' && / 09:00:00$/.test(c[2].start_date_time) && / 10:00:00$/.test(c[2].end_date_time) && c[2].location === 'Clinic' && !R.querySelector('#sheet.open');
      // To-do: the late item first, ticked off at once; a new one with Enter; the done ones folded, then cleared
      const rows = () => [...T().querySelectorAll('.tditems .tdrow')].map(x => x.querySelector('.m2').firstChild.textContent);
      out.todo = rows().join() === 'Bread,Milk' && T().querySelector('.tdrow.late') && /1 late/.test(T().querySelector('.ch .pill').textContent) && T().querySelectorAll('.tdlists .cwcal').length === 2;
      window.calls = []; await click(T().querySelectorAll('.tdck')[1], 200);
      out.tick = window.calls.some(x => x[0] === 'todo' && x[1] === 'update_item' && x[2].entity_id === 'todo.shopping' && x[2].item === 's1' && x[2].status === 'completed');
      const inp = T().querySelector('[data-todof=text]'); inp.value = 'Butter'; inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(200);
      out.add = window.calls.some(x => x[0] === 'todo' && x[1] === 'add_item' && x[2].item === 'Butter' && x[2].entity_id === 'todo.shopping' && !x[2].due_date && !x[2].due_datetime) && T().querySelector('[data-todof=text]').value === '';
      // with a date: due_date; with a date and a time: due_datetime (the fields emptied after)
      const tf = (k, v) => { const el = T().querySelector(`[data-todof=${k}]`); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
      window.calls = []; tf('text', 'Jam'); tf('due', '2030-05-04'); await click(T().querySelector('.tdadd [data-do=add]'), 200);
      out.addDate = window.calls.some(x => x[1] === 'add_item' && x[2].item === 'Jam' && x[2].due_date === '2030-05-04' && !x[2].due_datetime);
      window.calls = []; tf('text', 'Tea'); tf('due', '2030-05-04'); tf('time', '18:30'); await click(T().querySelector('.tdadd [data-do=add]'), 200);
      out.addTime = window.calls.some(x => x[1] === 'add_item' && x[2].item === 'Tea' && x[2].due_datetime === '2030-05-04 18:30:00' && !x[2].due_date) && T().querySelector('[data-todof=time]').value === '' && T().querySelector('[data-todof=due]').value === '';
      await click(T().querySelector('[data-do=done]'));
      out.done = /Eggs/.test(T().textContent) && !!T().querySelector('.tdrow.done');
      const clr = T().querySelector('[data-do=clear]'); await click(clr); await click(T().querySelector('[data-do=clear]'), 200);
      out.clear = window.calls.some(x => x[0] === 'todo' && x[1] === 'remove_completed_items' && x[2].entity_id === 'todo.shopping');
      await click(T().querySelector('.tdlists .cwcal[data-id="todo.chores"]'));
      out.list = rows().join() === 'Vacuum' && !T().querySelector('.tdclear') && !T().querySelector('[data-todof=due]') && !T().querySelector('[data-todof=time]') && !T().querySelector('.tddel'); // Chores: no due dates, no deleting
      // an item deleted (a second tap), where the list allows it
      await click(T().querySelector('.tdlists .cwcal[data-id="todo.shopping"]'));
      window.calls = []; const delBtn = () => T().querySelector('.tditems .tdrow .tddel');
      await click(delBtn()); out.delArm = !window.calls.length; await click(delBtn(), 200);
      out.tdDel = window.calls.some(x => x[0] === 'todo' && x[1] === 'remove_item' && x[2].entity_id === 'todo.shopping' && x[2].item === 's2');
      // the tab's counter: something on today
      const at = (n, h) => { const x = new Date(); x.setDate(x.getDate() + n); x.setHours(h, 0, 0, 0); return x.toISOString(); };
      window.calEvents['calendar.family'].push({ summary: 'Late show', start: { dateTime: at(0, 23) }, end: { dateTime: at(1, 0) } });
      // and one of today's that is over (from midnight to a minute ago): greyed on the Today & tomorrow card, not counted
      const early = new Date().getHours() || new Date().getMinutes() > 2; // not in the first minutes of the day
      if (early) window.calEvents['calendar.family'].push({ summary: 'Breakfast', start: { dateTime: at(0, 0) }, end: { dateTime: new Date(Date.now() - 60e3).toISOString() } });
      await set({ entities: ['calendar.bins', 'calendar.family'], todo: ['todo.shopping'], badge: 'today' });
      out.counter = tabBtn()?.querySelector('.bd.info')?.textContent === '1' && /Late show today/.test(chip()?.textContent || '');
      // something on today: tomorrow's bin is still on the Today & tomorrow card, with "Put out tonight"
      card._setTab('home'); await wait(300);
      out.agToday = /Late show/.test(A().textContent) && /Put out tonight/.test(A().querySelector('.calrow.due')?.textContent || '') && /Yellow bin/.test(A().querySelector('.calrow.due').textContent);
      out.agDone = !early || (/Breakfast/.test(A().querySelector('.calrow.done')?.textContent || '') && A().querySelectorAll('.calrow.done').length === 1 && getComputedStyle(A().querySelector('.calrow.done')).opacity === '0.5');
      // home: false: no card, the Next up tile instead
      await set({ entities: ['calendar.bins', 'calendar.family'], todo: ['todo.shopping'], home: false });
      out.homeOff = A().style.display === 'none' && /Late show/.test(R.querySelector('#glance .gl[data-kind=cal]')?.textContent || '');
      window.calEvents['calendar.family'].splice(-(early ? 2 : 1));
      // calendars only / to-do only: the tab is named after it, and holds only that card; the view it opens on
      await set({ mode: 'calendar', entities: ['calendar.bins'], todo: ['todo.shopping'], view: 'week' });
      out.calOnly = tabName() === 'Calendar' && !R.querySelector('#glance .gl[data-kind=todo]') && T().style.display === 'none';
      await click(tabBtn(), 500);
      out.view = !!C().querySelector('.cwtg') && C().querySelectorAll('.cwcol').length === 7;
      await set({ mode: 'todo', entities: ['calendar.bins'], todo: ['todo.shopping'] });
      out.todoOnly = tabName() === 'To-do' && !chip() && C().style.display === 'none' && !R.querySelector('#glance .gl[data-kind=cal]');
      // the tab bar's order
      card.setConfig({ ...c0, tab_order: ['system', 'calendar'], panels: { ...(c0.panels || {}), calendar: { entities: ['calendar.bins'] } } }); await wait(900);
      out.order = [...R.querySelectorAll('#tabs .tb')].map(b => b.dataset.tab).slice(0, 3).join() === 'system,calendar,home';
      card.setConfig(c0); await wait(900);
      out.offAgain = !chip() && !tabBtn();
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('calendar & to-do: own tab (name by mode, order), badge and tiles open it, month / week / day, hide a calendar, event details, add / delete, to-do tick / add / clear', r === true, r); }
  check('no page errors (calendar)', !p.errors.length, p.errors.join(' | '));
  await p.close();

  console.log('editor');
  p = await open('?config=demo&editor=1');
  const pt = (x, z) => p.evaluate(([x, z]) => { const s = editor.querySelector('.sh-plan'), b = s.getBoundingClientRect(), B = editor._B; return [b.left + (x - B.minX) / (B.maxX - B.minX) * b.width, b.top + (z - B.minZ) / (B.maxZ - B.minZ) * b.height]; }, [x, z]);
  const drag = async (a, c) => { const A = await pt(...a), C = await pt(...c); await p.mouse.move(...A); await p.mouse.down(); await p.mouse.move(...C, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(150); };
  const rooms = () => p.evaluate(() => JSON.stringify(editor._config.house.rooms.map(r => r.rects)));
  { const r = await p.evaluate(async () => {
    // a choice redraws the editor while Home Assistant's forms fill in a moment later: the popup must not jump
    const wait = ms => new Promise(r => setTimeout(r, ms)), P = customElements.get('ha-form').prototype, r0 = P._r;
    P._r = function () { this.innerHTML = ''; this.updateComplete = new Promise(res => setTimeout(() => { r0.call(this); res(); }, 80)); };
    const home = editor.parentNode, next = editor.nextSibling, box = document.createElement('div');
    box.style.cssText = 'height:400px;overflow:auto'; document.body.appendChild(box); box.appendChild(editor);
    editor._step = 'look'; editor._render(); for (let i = 0; i < 50 && editor.style.minHeight; i++) await wait(40); // the height hold of that redraw is gone
    box.scrollTop = Math.min(600, box.scrollHeight - 400); const top = box.scrollTop; const seen = [];
    editor._render(); seen.push(box.scrollTop); for (let i = 0; i < 8; i++) { await wait(40); seen.push(box.scrollTop); }
    P._r = r0; home.insertBefore(editor, next); box.remove(); editor._step = 'rooms'; editor._render(); await wait(700);
    return (top > 100 && seen.every(x => Math.abs(x - top) <= 1) && !editor.style.minHeight) || JSON.stringify({ top, seen, mh: editor.style.minHeight });
  }); check('a redraw of the editor keeps the popup where it was scrolled (no jump)', r === true, r); }
  { const r = await p.evaluate(async () => {
    // the editor in Home Assistant's popup: the dashboard's card behind it stops drawing its 3D view until the popup closes
    const wait = ms => new Promise(r => setTimeout(r, ms)), out = {}, home = editor.parentNode, next = editor.nextSibling;
    out.free = !card._three.held;
    const dlg = document.createElement('x-dialog'); document.body.appendChild(dlg); dlg.appendChild(editor); await wait(50);
    out.held = card._three.held === true;
    dlg.remove(); await wait(50); out.closed = !card._three.held;
    home.insertBefore(editor, next); await wait(50); out.back = !card._three.held;
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('the card behind the editor popup stops drawing its 3D view while the popup is open', r === true, r); }
  const before = await rooms();
  await p.mouse.click(...await pt(8, 2)); await drag([8, 2], [8.5, 2]);
  check('dragging a room moves it', await p.evaluate(() => editor._config.house.rooms[1].rects[0][0] === 6.5));
  await p.click('[data-undo]');
  check('undo', await rooms() === before);
  await p.evaluate(() => { editor._mode = 'doors'; editor._render(); });
  await drag([1, 5], [2, 5]);
  check('drawing a door', await p.evaluate(() => JSON.stringify(editor._config.house.doors.at(-1)) === '{"from":[1,5],"to":[2,5]}'));
  check('a door\'s width typed in metres moves its far end (the hinge stays)', await p.evaluate(() => {
    const i = editor.querySelector('[data-dw]'); if (!i) return false; i.value = '1.4'; i.dispatchEvent(new Event('change'));
    return JSON.stringify(editor._config.house.doors.at(-1)) === '{"from":[1,5],"to":[2.4,5]}';
  }));
  check('a door\'s Type: Sliding glass door writes style: sliding (no swing side then), Door removes it', await p.evaluate(() => {
    const d = () => editor._config.house.doors.at(-1), set = v => { const i = editor.querySelector('ha-form select[name=style]'); if (!i) return false; i.value = v; i.dispatchEvent(new Event('change')); return true; };
    if (!set('sliding')) return 'no Type field'; const sl = d().style, side = !!editor.querySelector('ha-form select[name=side]'), head = editor.querySelector('.sh-ditem b')?.textContent;
    set('glass'); const gl = d().style; set(''); return (sl === 'sliding' && !side && /Sliding glass door/.test(head) && gl === 'glass' && !('style' in d())) || JSON.stringify({ sl, side, head, gl });
  }) === true);
  { // a window's "Bottom of the glass": a slider (0.75 m by default) that writes the window's 6th item, and drops it at 0.75
    const had = await p.evaluate(() => Array.isArray(editor._config.house.windows) ? editor._config.house.windows.length : null);
    await p.evaluate(() => { editor._dtool = 'window'; editor._dsel = null; editor._render(); }); // nothing selected, so the drag draws
    await drag([1.5, 1], [2.5, 1]);
    const r = await p.evaluate(async () => {
      const W = editor._config.house.windows, w = () => editor._config.house.windows.at(-1), inp = () => editor.querySelector('ha-form input[name=sill]');
      const out = { added: Array.isArray(W) && !!w(), def: inp()?.value };
      if (inp()) { const i = inp(); i.value = '0.2'; i.dispatchEvent(new Event('change')); out.low = w()[5]; out.len = w().length; }
      if (inp()) { const i = inp(); i.value = '0.75'; i.dispatchEvent(new Event('change')); out.back = w().length; }
      return out;
    });
    await p.evaluate(had => { const H = editor._config.house; if (Array.isArray(H.windows) && H.windows.length > (had || 0)) H.windows.pop(); if (had === null) delete H.windows; editor._dsel = null; editor._emit(); editor._render(); }, had);
    check('a window\'s Bottom of the glass: 0.75 m by default; a new value is its 6th item (after the level); 0.75 drops it again', r.added && Number(r.def) === 0.75 && r.low === 0.2 && r.len === 6 && r.back <= 5, JSON.stringify(r));
  }
  await p.evaluate(() => { editor._dtool = 'gate'; editor._render(); });
  await drag([1.5, 1], [2.5, 1]);
  check('the Gate tool adds a gate, shown as a Gate with a height', await p.evaluate(() => { const d = editor._config.house.doors.at(-1);
    return d.gate === true && /Gate/.test(editor.querySelector('.sh-ditem b')?.textContent || '') && !!editor.querySelector('[data-dw]'); }));
  await p.evaluate(() => { editor._config.house.doors.pop(); editor._config.house.doors.at(-1).to = [2, 5]; editor._emit(); editor._dtool = 'door'; editor._dsel = null; editor._render(); });
  await drag([8.3, 8.9], [9.3, 8.9]);
  check('dragging a lock badge', await p.evaluate(() => editor._config.house.lock_badges[0].x === 9.3));
  await p.evaluate(() => { editor._sel = 2; editor._mode = 'furniture'; editor._fsel = null; editor._render(); });
  check('an outdoor room\'s furniture palette starts with the garden pieces (path, raised bed, plant…), with a tip and a Fences & trellis button', await p.evaluate(() => {
    const i = editor._config.house.rooms.findIndex(r => r.outdoor); if (i < 0) return 'no outdoor room'; const was = editor._sel;
    editor._sel = i; editor._render(); const pal = [...editor.querySelectorAll('[data-pal]')].map(b => b.dataset.pal).slice(0, 3).join(), go = !!editor.querySelector('[data-gofence]');
    editor._sel = was; editor._render(); return (pal === 'path,planter,plant' && go) || pal;
  }) === true);
  await p.click('[data-pal="blinds"]'); await p.mouse.click(...await pt(3, 5.2)); await p.waitForTimeout(150);
  check('placing blinds', await p.evaluate(() => editor._config.house.rooms[2].furniture.at(-1).type === 'blinds'));
  await p.click('[data-pal="curtain"]'); await p.mouse.click(...await pt(3, 5.2)); await p.waitForTimeout(150);
  check('placing curtains: a line along the wall, with a cover picker', await p.evaluate(() => { const f = editor._config.house.rooms[2].furniture.at(-1); return f.type === 'curtain' && f.from && f.to && f.from[1] === f.to[1] && f.to[0] - f.from[0] > 1; }));
  check('curtains and blinds placed by a window fit it (curtains 15 cm past each end)', await p.evaluate(() => {
    const w = editor._walls().find(s => s[4] === 'win'); if (!w) return 'no window';
    const mx = (w[0] + w[2]) / 2 + (w[1] === w[3] ? 0 : 0.3), mz = (w[1] + w[3]) / 2 + (w[1] === w[3] ? 0.3 : 0), len = Math.hypot(w[2] - w[0], w[3] - w[1]);
    const put = type => { editor._addPiece(editor._sel, type, mx, mz); const r = editor._config.house.rooms[editor._sel], f = r.furniture.at(-1), l = Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]); r.furniture.pop(); return l; };
    const c = put('curtain'), b = put('blinds'); editor._fsel = null; editor._emit(); editor._render();
    return Math.abs(c - len - 0.3) < 0.02 && Math.abs(b - len) < 0.02 || { w, c, b };
  }));
  // (the card rebuilds after each editor change: wait until the System tab shows the row)
  await p.waitForFunction(() => { if (card._tab !== 'system') card._setTab('system'); return !!card.shadowRoot.querySelector('#alerts [data-act=exclude][data-id="sensor.door_sensor_battery"]'); }, null, { timeout: 10000, polling: 300 });
  // the first tap only arms it (after several rebuilds: a tap must still count once)
  check('one tap asks for a second (after the card was rebuilt)', await p.evaluate(() => { const b = () => card.shadowRoot.querySelector('#alerts [data-act=exclude][data-id="sensor.door_sensor_battery"]'); b().click(); return !!b() && !editor._config.panels.attention; }));
  await p.evaluate(() => card.shadowRoot.querySelector('#alerts [data-act=exclude][data-id="sensor.door_sensor_battery"]').click());
  await p.waitForTimeout(300);
  check('hiding a device from Needs Attention goes into the config', await p.evaluate(() => JSON.stringify(editor._config.panels.attention) === '{"battery_exclude_devices":["ds1"]}'));
  await p.waitForTimeout(1500);
  check('the hidden device is gone from the list', await p.waitForFunction(() => { if (card._tab !== 'system') card._setTab('system'); const el = card.shadowRoot.querySelector('#alerts'); return card._tab === 'system' && el?._html !== undefined && card._model.E.alerts.batteryExcludeDevices.includes('ds1') && !el.querySelector('[data-id="sensor.door_sensor_battery"]'); }, null, { timeout: 10000, polling: 300 }).then(() => true, () => false));
  await p.evaluate(() => card._setTab('home'));
  await p.evaluate(() => editor._goLevel(1));
  check('first floor shows its own rooms', await p.evaluate(() => [...editor.querySelectorAll('[data-room] b')].map(b => b.textContent.trim()).join() === 'Office,Landing'));
  await p.waitForTimeout(1500);
  check('the card follows the editor', await p.evaluate(() => card._model.doors.length === 8));
  { // the Rooms step: progress strip, room cards with a status line, one toolbar row, the room panel (surface, outdoor, stairs, floor, ⋯ → Delete asks first)
    const keep = await p.evaluate(() => { editor._goLevel(0); editor._sel = 0; editor._mode = 'shape'; editor._stool = 'rect'; editor._render(); return JSON.stringify(editor._config.house.rooms); });
    check('Rooms step: the setup guide is one line with the next step, and Guide opens the list', await p.evaluate(() => {
      const strip = editor.querySelector('.sh-prog'), ok = !!strip && /of 4 done/.test(strip.textContent) && !editor.querySelector('.sh-guide');
      strip?.querySelector('[data-g=open]').click(); const open = !!editor.querySelector('details.sh-guide[open]') && !editor.querySelector('.sh-prog');
      editor._guideOpen = false; editor._render(); return ok && open;
    }));
    check('…floors, undo / redo and grid share one toolbar row', await p.evaluate(() => { const t = editor.querySelector('.sh-rtools'); return !!t && !!t.querySelector('.sh-lvseg [data-lv="0"].on') && !!t.querySelector('[data-addlv]') && !!t.querySelector('[data-undo]') && !!t.querySelector('[data-grid]'); }));
    check('…room cards show a status line (shape, devices, furniture), an Add room card, and Devices mode', await p.evaluate(() => {
      const c = editor.querySelector('.sh-rc[data-room="0"]'); return !!c && c.classList.contains('on') && /Shape ✓ · \d+ devices?/.test(c.querySelector('small').textContent) && !!editor.querySelector('.sh-rc.add [data-add]')
        && editor.querySelector('[data-mode=entities]').textContent.trim() === 'Devices';
    }));
    check('…a room without a shape says so on its card, in amber', await p.evaluate(() => { const r = editor._config.house.rooms[0], k = r.rects, kp = r.points; delete r.rects; delete r.points; editor._render(); const s = editor.querySelector('.sh-rc[data-room="0"] small'); const ok = s.classList.contains('warn') && s.textContent === 'No shape yet'; if (k) r.rects = k; if (kp) r.points = kp; editor._render(); return ok; }));
    const room0 = () => p.evaluate(() => editor._config.house.rooms[0]);
    check('…the room panel: name, area and size in its header', await p.evaluate(() => { const h = editor.querySelector('.sh-rpanel .sh-tgh'); return !!h && h.querySelector('b').textContent === editor._roomName(editor._config.house.rooms[0], 0) && /Area: .* · .* · [\d.]+ × [\d.]+ m/.test(h.querySelector('small').textContent); }));
    await p.evaluate(() => editor.querySelector('[data-surf=marble]').click());
    check('…a floor surface swatch sets floor', (await room0()).floor === 'marble' && await p.evaluate(() => editor.querySelector('[data-surf=marble]').getAttribute('aria-checked') === 'true'));
    await p.evaluate(() => editor.querySelector('[data-surf=""]').click());
    check('…Automatic takes it away again', (await room0()).floor === undefined);
    await p.evaluate(() => editor.querySelector('[data-outdoor]').click());
    check('…the Outdoor switch', (await room0()).outdoor === true && await p.evaluate(() => editor.querySelector('[data-outdoor]').getAttribute('aria-checked') === 'true'));
    await p.evaluate(() => editor.querySelector('[data-outdoor]').click());
    check('…and off', (await room0()).outdoor === undefined);
    await p.evaluate(() => editor.querySelector('[data-stairs=up]').click());
    const up = (await room0()).stairs;
    await p.evaluate(() => editor.querySelector('[data-stairs=auto]').click());
    const yes = (await room0()).stairs;
    await p.evaluate(() => editor.querySelector('[data-stairs=none]').click());
    const no = (await room0()).stairs;
    await p.evaluate(() => editor.querySelector('[data-stairs=""]').click());
    check('…Stairs as a segmented choice: Up, Yes (by the floors), None, Auto', up === 'up' && yes === true && no === false && (await room0()).stairs === undefined);
    await p.evaluate(() => editor.querySelector('[data-label]').click()); const lblOff = (await room0()).label;
    await p.evaluate(() => editor.querySelector('[data-label]').click());
    check('…Label on the 3D view: a switch, off writes label: false, on removes it', lblOff === false && !('label' in (await room0())));
    const lswHidden = await p.evaluate(() => !editor.querySelector('[data-rlsw]')); await p.evaluate(() => { editor._config.lights_switch = true; editor._render(); });
    await p.evaluate(() => editor.querySelector('[data-rlsw]').click()); const lswOff = (await room0()).lights_switch;
    await p.evaluate(() => editor.querySelector('[data-rlsw]').click());
    check('…All-lights switch (only with the lights_switch option on): off writes lights_switch: false, on removes it', lswHidden && lswOff === false && !('lights_switch' in (await room0())));
    await p.evaluate(() => { delete editor._config.lights_switch; editor._render(); });
    await p.evaluate(() => editor.querySelector('[data-level="1"]').click());
    check('…Floor moves the room to another floor (and the editor follows it)', await p.evaluate(() => editor._config.house.rooms[0].level === 1 && editor._lvl === 1));
    await p.evaluate(k => { editor._config.house.rooms = JSON.parse(k); editor._goLevel(0); editor._sel = 0; editor._emit(); editor._render(); }, keep);
    const n = await p.evaluate(() => editor._config.house.rooms.length);
    check('…Delete is shown next to Duplicate', await p.evaluate(() => !!editor.querySelector('.sh-rpanel .sh-tgh [data-delask]') && !editor.querySelector('[data-del]')));
    await p.evaluate(() => editor.querySelector('[data-delask]').click());
    check('…and asks first (Cancel keeps the room)', await p.evaluate(() => !!editor.querySelector('.sh-menu [data-del]')) && await p.evaluate(() => { editor.querySelector('[data-delno]').click(); return !editor.querySelector('.sh-menu'); }) && (await p.evaluate(() => editor._config.house.rooms.length)) === n);
    await p.evaluate(() => { editor.querySelector('[data-delask]').click(); editor.querySelector('[data-del]').click(); });
    check('…Delete removes it', (await p.evaluate(() => editor._config.house.rooms.length)) === n - 1);
    await p.evaluate(k => { editor._config.house.rooms = JSON.parse(k); editor._goLevel(0); editor._sel = 0; editor._emit(); editor._render(); }, keep);
    // a garage: Building gives it a garage door, Open turns that into a gate (no walls); Add a garage makes one ready
    const keepDoors = await p.evaluate(() => JSON.stringify(editor._config.house.doors || []));
    await p.evaluate(() => editor.querySelector('[data-garage="building"]').click());
    const gd = await p.evaluate(() => { const r = editor._config.house.rooms[0], ds = (editor._config.house.doors || []).filter(d => d.garage); return [r.garage, ds.length]; });
    await p.evaluate(() => editor.querySelector('[data-garage="open"]').click());
    const go = await p.evaluate(() => { const r = editor._config.house.rooms[0], ds = editor._config.house.doors || []; return [r.garage, ds.filter(d => d.garage).length, ds.filter(d => d.gate).length, !editor.querySelector('[data-outdoor]')]; });
    check('…Garage: Building adds a garage door, Open turns it into a gate', JSON.stringify(gd) === '["building",1]' && JSON.stringify(go) === '["open",0,1,true]');
    await p.evaluate(() => editor.querySelector('[data-garage=""]').click());
    check('…and No makes it a room again', await p.evaluate(() => editor._config.house.rooms[0].garage === undefined));
    await p.evaluate(() => editor.querySelector('[data-addgarage]').click());
    check('…Add a garage: a 6 × 6 m garage with its garage door', await p.evaluate(() => { const rs = editor._config.house.rooms, g = rs[rs.length - 1], q = g.rects[0]; return g.garage === 'building' && q[2] - q[0] === 6 && q[3] - q[1] === 6 && editor._sel === rs.length - 1 && (editor._config.house.doors || []).some(d => d.garage); }));
    await p.evaluate(() => editor.querySelector('[data-addgarden]').click());
    check('…Add a garden: no walls, outdoor, grass, a tree, a hedge and a table, along the front of the rooms', await p.evaluate(() => { const rs = editor._config.house.rooms, g = rs[rs.length - 1], f = (g.furniture || []).map(x => x.type).join(); return g.walls === false && g.outdoor === true && g.floor === 'grass' && f === 'tree,hedge,table' && editor._sel === rs.length - 1 && g.rects[0][3] - g.rects[0][1] === 5; }));
    await p.evaluate(() => editor.querySelector('[data-walls]').click());
    check('…the Walls switch turns its walls back on', await p.evaluate(() => { const rs = editor._config.house.rooms; return rs[rs.length - 1].walls === undefined && editor.querySelector('[data-walls]').getAttribute('aria-checked') === 'true'; }));
    await p.evaluate(([k, dk]) => { editor._config.house.rooms = JSON.parse(k); editor._config.house.doors = JSON.parse(dk); editor._goLevel(0); editor._sel = 0; editor._emit(); editor._render(); }, [keep, keepDoors]);
  }
  await p.evaluate(() => { editor._goLevel(0); editor._sel = 0; editor._mode = 'entities'; editor._render(); });
  { // two spot lights in one room: each picks its place, a place the other has is greyed out, the other moves on its own
    const keep = await p.evaluate(() => { const r = editor._config.house.rooms[0], k = JSON.stringify(r); r.lights = ['light.living_room', 'light.kitchen', 'light.office']; r.light_fx = { 'light.living_room': 'spots', 'light.kitchen': 'spots' }; editor._render(); return k; });
    const opts = id => p.evaluate(id => { const s = editor.querySelector(`[data-lplace="${id}"]`); return s && [...s.options].map(o => o.value + (o.disabled ? '!' : '') + (o.selected ? '*' : '')).join(); }, id);
    check('two spot lights: each has a place picker; a single ceiling light too (for an exact spot)', (await opts('light.kitchen'))?.startsWith('*,c,') && (await opts('light.office'))?.endsWith(',pt'));
    await p.evaluate(() => { const s = editor.querySelector('[data-lplace="light.living_room"]'); s.value = 'n'; s.dispatchEvent(new Event('change')); });
    check('a chosen place goes into light_place', await p.evaluate(() => JSON.stringify(editor._config.house.rooms[0].light_place) === '{"light.living_room":"n"}'));
    check('places that overlap it are greyed out for the other light', await opts('light.kitchen') === '*,c!,n!,s,w!,e!,nw!,ne!,sw,se,pt');
    check('the other light shows where Auto puts it', await p.evaluate(() => editor.querySelector('[data-lplace="light.kitchen"]').options[0].textContent.includes('South')));
    // exact spots on the plan: start from where they are, tap to add one, tap one to remove it, not outside the room
    await p.evaluate(() => { const s = editor.querySelector('[data-lplace="light.living_room"]'); s.value = 'pt'; s.dispatchEvent(new Event('change')); });
    const spots = () => p.evaluate(() => editor._config.house.rooms[0].light_place?.['light.living_room']);
    const n0 = (await spots())?.length;
    check('exact spots: the plan opens on the room, seeded with the spots it had', n0 > 0 && await p.evaluate(() => !!editor.querySelector('.sh-plan') && editor._B.maxX - editor._B.minX < 9));
    const tapAt = async (x, z) => { const [cx, cy] = await p.evaluate(([x, z]) => { const b = editor.querySelector('.sh-plan').getBoundingClientRect(), B = editor._B; return [b.left + (x - B.minX) / (B.maxX - B.minX) * b.width, b.top + (z - B.minZ) / (B.maxZ - B.minZ) * b.height]; }, [x, z]); await p.mouse.click(cx, cy); await p.waitForTimeout(80); };
    await tapAt(3, 2.5);
    check('a tap adds a spot there', (await spots()).length === n0 + 1 && (await spots()).some(([x, z]) => x === 3 && z === 2.5));
    await tapAt(3, 2.5);
    check('tapping it again removes it', (await spots()).length === n0);
    await tapAt(6.4, 2.5);
    check('a spot outside the room is refused, with a reason', (await spots()).length === n0 && await p.evaluate(() => /Outside/.test(editor._lmsg)));
    await p.evaluate(k => { editor._lpick = null; editor._config.house.rooms[0] = JSON.parse(k); editor._emit(); editor._render(); }, keep);
  }
  { // an LED strip along one stretch: Runs along → One stretch drawn on the plan, then drag on the plan; back to The room's walls removes it
    const keep = await p.evaluate(() => { const r = editor._config.house.rooms[0], k = JSON.stringify(r); r.light_fx = { 'light.living_room': 'strip' }; editor._render(); return k; });
    const run = () => p.evaluate(() => editor._config.house.rooms[0].strip_runs?.['light.living_room']);
    await p.evaluate(() => { const s = editor.querySelector('[data-srmode="light.living_room"]'); s.value = 'run'; s.dispatchEvent(new Event('change')); });
    const seeded = await run();
    check('strip runs: One stretch seeds a stretch in the room and opens the plan to draw it', !!seeded?.from && !!seeded?.to && seeded.height === 0.9 && await p.evaluate(() => editor._lpick === 'light.living_room' && !!editor.querySelector('.sh-plan')));
    await drag([1, 4], [4, 4]);
    const drawn = await run();
    check('…a drag on the plan draws it there', JSON.stringify([drawn?.from, drawn?.to]) === '[[1,4],[4,4]]', JSON.stringify(drawn));
    await drag([4, 4], [5, 4]);
    check('…dragging an end makes it longer', JSON.stringify((await run())?.to) === '[5,4]', JSON.stringify(await run()));
    await p.evaluate(() => { const i = editor.querySelector('[data-srh="light.living_room"]'); i.value = '0.5'; i.dispatchEvent(new Event('change')); });
    check('…its height above the ground', (await run())?.height === 0.5);
    await p.evaluate(() => { const s = editor.querySelector('[data-srmode="light.living_room"]'); s.value = 'walls'; s.dispatchEvent(new Event('change')); });
    check('…and The room\'s walls removes it', await p.evaluate(() => !('strip_runs' in editor._config.house.rooms[0])));
    await p.evaluate(k => { editor._lpick = null; editor._config.house.rooms[0] = JSON.parse(k); editor._emit(); editor._render(); }, keep);
  }
  await p.evaluate(() => { const i = editor.querySelector('[data-rename="light.living_room"]'); i.value = 'Ceiling strip'; i.dispatchEvent(new Event('change')); });
  await p.waitForTimeout(100);
  check('renaming in the editor list: a name on this dashboard only', await p.evaluate(() => editor._config.house.rooms[0].names?.['light.living_room'] === 'Ceiling strip' && !(window.ws || []).some(m => m.type === 'config/entity_registry/update')));
  await p.evaluate(() => { const i = editor.querySelector('[data-rename="script.movie_night"]'); i.value = 'Cinema'; i.dispatchEvent(new Event('change')); });
  check('renaming an entity Home Assistant can\'t rename: a name in this card', await p.evaluate(() => editor._config.house.rooms[0].names?.['script.movie_night'] === 'Cinema'));
  await p.waitForTimeout(1500);
  await p.evaluate(() => card._select('living_room')); await p.waitForTimeout(200);
  check('the popup uses the card name', await p.evaluate(() => card.shadowRoot.getElementById('drawer').textContent.includes('Cinema')));
  await p.evaluate(() => { card.shadowRoot.querySelector('#drawer [data-act=names]').click(); });
  await p.evaluate(() => { const i = card.shadowRoot.querySelector('[data-rename="sensor.living_room_temperature"]'); i.value = 'Room Temp'; i.dispatchEvent(new Event('change', { bubbles: true })); card.shadowRoot.querySelector('#drawer [data-act=names]').click(); });
  await p.waitForTimeout(400);
  check('renaming from the popup (editor open): saved with Done, the room opens again', await p.evaluate(() => editor._config.house.rooms[0].names?.['sensor.living_room_temperature'] === 'Room Temp' && card._sel === 'living_room' && card._hass.states['sensor.living_room_temperature'].attributes.friendly_name === 'Room Temp'));
  { const r = await p.evaluate(async () => {
      // Reorder (edit mode): the room's rows get ▲ ▼ in each section; ✓ saves the order in the room's config, the room opens again
      const D = () => card.shadowRoot.getElementById('drawer'), wait = ms => new Promise(r => setTimeout(r, ms)), out = {};
      card._select('living_room'); await wait(150);
      D().querySelector('[data-act=reorder]').click(); await wait(100);
      const k = Object.keys(card._ordSecs || {}).find(x => card._ordSecs[x].length >= 2), q = (d, id) => `[data-act=ordmv][data-k=${k}][data-d="${d}"]${id ? `[data-id="${id}"]` : ''}`;
      const ids0 = [...D().querySelectorAll(q(1))].map(b => b.dataset.id);
      out.rows = !!k && ids0.length >= 2 && !D().querySelector('.dac') && !D().querySelector('[data-act=names]');
      out.firstUpOff = D().querySelector(q(-1, ids0[0]))?.disabled === true && D().querySelector(q(1, ids0.at(-1)))?.disabled === true;
      D().querySelector(q(1, ids0[0])).click(); await wait(100);
      const ids1 = [...D().querySelectorAll(q(1))].map(b => b.dataset.id);
      out.moved = ids1[0] === ids0[1] && ids1[1] === ids0[0];
      D().querySelector('[data-act=reorder]').click(); await wait(1500);
      const order = editor._config.house.rooms[0].order || [];
      out.saved = order.indexOf(ids0[1]) >= 0 && order.indexOf(ids0[1]) < order.indexOf(ids0[0]);
      const html = D().innerHTML, at = id => html.indexOf(`data-id="${id}"`);
      out.shown = card._sel === 'living_room' && !card._ordering && at(ids0[1]) >= 0 && at(ids0[1]) < at(ids0[0]);
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('Reorder in edit mode: ▲ ▼ move a room\'s rows in their section, ✓ saves the order and the popup follows it', r === true, r); }
  { const r = await p.evaluate(async () => {
      // …and by dragging a row's grip: it moves within its own section only, ✓ saves the order
      const D = () => card.shadowRoot.getElementById('drawer'), wait = ms => new Promise(r => setTimeout(r, ms)), out = {};
      card._select('living_room'); await wait(150);
      D().querySelector('[data-act=reorder]').click(); await wait(100);
      const k = Object.keys(card._ordSecs || {}).find(x => card._ordSecs[x].length >= 2), rows = () => [...D().querySelectorAll(`.ordrow[data-ordk="${k}"]`)];
      const ids0 = rows().map(x => x.dataset.ordid), first = rows()[0], last = rows().at(-1);
      const ev = (type, el, y) => (el || window).dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, pointerId: 7, button: 0, clientX: 10, clientY: y }));
      const g = first.querySelector('[data-act=ordgrip]'), y0 = g.getBoundingClientRect().top + 5, yEnd = last.getBoundingClientRect().bottom + 400; // far below: stays the section's last
      ev('pointerdown', g, y0); out.dragging = card._ordDrag === true && first.classList.contains('drag');
      ev('pointermove', null, yEnd); ev('pointerup', null, yEnd); await wait(150);
      const ids1 = rows().map(x => x.dataset.ordid);
      out.moved = ids1.at(-1) === ids0[0] && ids1.length === ids0.length && !card._ordDrag;
      out.section = rows().at(-1).previousElementSibling?.dataset.ordk === k; // still inside its own section
      D().querySelector('[data-act=reorder]').click(); await wait(1500);
      const order = editor._config.house.rooms[0].order || [];
      out.saved = ids1.every((id, i) => i === 0 || order.indexOf(ids1[i - 1]) < order.indexOf(id));
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('Reorder: drag a row by its grip within its section; ✓ saves the order', r === true, r); }
  // lock badges: their name floats above them in 3D; renamed there while editing, or in the editor
  await p.evaluate(() => { card.editMode = false; card._setTab('home'); }); await p.waitForTimeout(200);
  check('a lock badge shows its lock\'s name in 3D, no pencil outside edit mode', await p.evaluate(() => { const l = card.shadowRoot.querySelector('.blbl'); return !!l && l.textContent.includes('Front Door') && l.dataset.id === 'lock.front_door'; }));
  await p.evaluate(() => { card.editMode = true; }); await p.waitForTimeout(200);
  await p.evaluate(() => card.shadowRoot.querySelector('.blbl [data-act=rnbadge]').click()); await p.waitForTimeout(100);
  await p.evaluate(() => { const i = card.shadowRoot.querySelector('#sheet [data-rename="badge:0"]'); i.value = 'Main entrance'; i.dispatchEvent(new Event('change', { bubbles: true })); card.shadowRoot.querySelector('#sheet [data-act=rnbsave]').click(); });
  await p.waitForTimeout(1500);
  check('renaming a lock badge in 3D: saved on the badge, shown above it', await p.evaluate(() => editor._config.house.lock_badges[0].name === 'Main entrance' && card.shadowRoot.querySelector('.blbl').textContent.includes('Main entrance') && !(window.ws || []).some(m => m.type === 'config/entity_registry/update')));
  await p.evaluate(() => { card.editMode = false; });
  // renaming on the other panels (edit mode): a pencil on each panel, names for this dashboard only
  await p.evaluate(() => card._setTab('climate'));
  await p.evaluate(() => { card.editMode = true; }); await p.waitForTimeout(150);
  check('a rename pencil on the panels while editing', await p.evaluate(() => !!card.shadowRoot.querySelector('#climate [data-act=rnsec]')));
  await p.evaluate(() => card.shadowRoot.querySelector('#climate [data-act=rnsec]').click()); await p.waitForTimeout(100);
  const rid = await p.evaluate(() => card.shadowRoot.querySelector('#sheet [data-rename]')?.dataset.rename);
  check('the rename sheet lists what the panel shows', !!rid, rid);
  await p.evaluate(id => { const i = card.shadowRoot.querySelector(`#sheet [data-rename="${id}"]`); i.value = 'Panel Name'; i.dispatchEvent(new Event('change', { bubbles: true })); card.shadowRoot.querySelector('#sheet [data-act=rnsave]').click(); }, rid);
  await p.waitForTimeout(1500);
  check('renaming on a panel: a dashboard name used on every panel, Home Assistant untouched', await p.evaluate(id => {
    const n = Object.assign({}, editor._config.names, ...editor._config.house.rooms.map(r => r.names || {}));
    return n[id] === 'Panel Name' && card._hass.states[id].attributes.friendly_name === 'Panel Name' && window.hassObj.states[id].attributes.friendly_name !== 'Panel Name' && !(window.ws || []).some(m => m.type === 'config/entity_registry/update');
  }, rid));
  check('…and shown on the panel', await p.evaluate(() => { card._setTab('climate'); return card.shadowRoot.getElementById('climate').textContent.includes('Panel Name'); }));
  await p.evaluate(() => { card.editMode = false; card._setTab('home'); editor._step = 'look'; editor._render(); }); await p.waitForTimeout(100);
  check('Look: start view per device type and start floor (only picked values are kept)', await p.evaluate(() => {
    const v = (d, x) => editor.querySelector(`.sh-startm [data-seg=view_${d}] [data-v="${x}"]`), fl = d => editor.querySelector(`.sh-startm select[data-floor=${d}]`);
    if (!v('phone', '3d') || !fl('tablet')) return false;
    v('phone', '3d').click(); const s = fl('tablet'); s.value = '1'; s.dispatchEvent(new Event('change'));
    const ok = JSON.stringify(editor._config.default_view) === '{"phone":"3d"}' && JSON.stringify(editor._config.default_floor) === '{"tablet":1}' && v('phone', '3d').classList.contains('on');
    v('phone', 'auto').click(); const s2 = fl('tablet'); s2.value = 'auto'; s2.dispatchEvent(new Event('change'));
    return ok && !editor._config.default_view && !editor._config.default_floor;
  }));
  check('Look: My view is the fourth choice, off until saved; once saved it is picked with what it keeps; another choice forgets it', await p.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms)), mine = d => editor.querySelector(`.sh-startm [data-seg=view_${d}] [data-v="mine"]`);
    if (!mine('phone')) return 'no My view';
    const off = mine('phone').disabled;
    editor.setConfig({ ...editor._config, my_view: { phone: { view: '3d', floor: 0, angle: { theta: 1, phi: 0.8, zoom: 1, x: 0, z: 0 } } } }); editor._step = 'look'; editor._render(); await wait(50);
    const on = mine('phone')?.classList.contains('on') && /3D/.test(editor.querySelector('.sh-startm .mv')?.textContent || '');
    editor.querySelector('.sh-startm [data-seg=view_phone] [data-v="auto"]').click(); await wait(20);
    const gone = !editor._config.my_view && !editor._config.default_view;
    return (off && on && gone) || JSON.stringify({ off, on, gone, c: editor._config.my_view });
  }) === true);
  check('Look: "Open doors flash red" is on by default; off writes door_flash: false, on removes it', await p.evaluate(() => {
    const i = () => editor.querySelector('ha-form input[name=door_flash]'); if (!i()) return 'no field'; const def = i().checked;
    i().checked = false; i().dispatchEvent(new Event('change')); const off = editor._config.door_flash;
    i().checked = true; i().dispatchEvent(new Event('change')); return (def === true && off === false && !('door_flash' in editor._config)) || JSON.stringify({ def, off });
  }) === true);
  check('Look: the tip switch is "Hide the tip", off by default', await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=hide_hint]'); return !!i && !i.checked && !editor.querySelector('ha-form input[name=hint]'); }));
  await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=hide_hint]'); i.checked = true; i.dispatchEvent(new Event('change')); });
  check('…turning it on hides the tip (hint: false)', await p.evaluate(() => editor._config.hint === false));
  await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=hide_hint]'); i.checked = false; i.dispatchEvent(new Event('change')); });
  check('…turning it off shows it again', await p.evaluate(() => !('hint' in editor._config)));
  check('the tip switched off also drops "tap a room" from the 3D view\'s subtitle', await p.evaluate(async () => {
    const T = customElements.get('t-card'), sub = async hint => { const el = new T(); el.setConfig({ ...card._config, hint }); document.body.appendChild(el); el.hass = window.hassObj; await new Promise(r => setTimeout(r, 300)); const t = el.shadowRoot.querySelector('.stage .title span').textContent; el.remove(); return t; };
    return (await sub(false)) === 'Live 3D view' && (await sub(undefined)).includes('tap a room');
  }));
  check('the editor lists the names on this dashboard', await p.evaluate(id => !!editor.querySelector(`[data-nm="${id}"]`) && editor.querySelector(`[data-nm="${id}"]`).value === 'Panel Name', rid));
  await p.evaluate(id => editor.querySelector(`[data-nmdel="${id}"]`).click(), rid);
  check('…and clears one back to the default', await p.evaluate(id => ![editor._config, ...editor._config.house.rooms].some(h => h.names?.[id]), rid));
  await p.evaluate(() => { editor._step = 'rooms'; editor._render(); });
  // security in the editor: gates and garage doors picked there, a gate's sensor and name kept
  await p.evaluate(() => { editor._step = 'panels'; editor._render(); });
  check('People panel changes in the editor: the 3D house is kept (same scene and canvas, no full rebuild)', await p.evaluate(async () => {
    const sc = card._three, cv = sc?.cv, soft = []; const orig = card._rebuild.bind(card); card._rebuild = x => { soft.push(x); return orig(x); };
    const p0 = Object.keys(editor._hass.states).find(x => x.startsWith('person.'));
    editor._config.persons = [p0]; editor._emit(); await new Promise(r => setTimeout(r, 700));
    editor._config.people = { [p0]: { name: 'Test' } }; editor._emit(); await new Promise(r => setTimeout(r, 700));
    delete editor._config.persons; delete editor._config.people; editor._emit(); await new Promise(r => setTimeout(r, 700)); card._rebuild = orig;
    return soft.length >= 2 && soft.every(x => x === true) && card._three === sc && card._three.cv === cv && card.shadowRoot.contains(cv);
  }));
  check('media server: the TV to play on is picked in the editor and saved by its name (without the session number)', await p.evaluate(() => {
    const h = editor._hass; h.states['media_player.living_room_tv_3'] = { entity_id: 'media_player.living_room_tv_3', state: 'idle', attributes: { friendly_name: 'Living Room TV 3', supported_features: 512 } };
    h.entities['media_player.living_room_tv_3'] = { entity_id: 'media_player.living_room_tv_3', platform: 'jellyfin' }; editor._R = null; editor._render();
    const i = editor.querySelector('ha-form input[name=tv_player]'); if (!i) return false; i.value = 'media_player.living_room_tv_3'; i.dispatchEvent(new Event('change'));
    return editor._config.panels.media_server?.jellyfin_tv?.session === 'Living Room TV';
  }));
  { const r = await p.evaluate(async () => {
    const det = () => [...editor.querySelectorAll('details.sh-panel')].find(d => d.querySelector('input[name=energy_dashboard_totals]'));
    const d0 = det(); if (!d0) return 'no switch'; d0.open = true; await new Promise(r => setTimeout(r, 50));
    const sw = () => det().querySelector('input[name=energy_dashboard_totals]'), fields = () => !!det().querySelector('input[name=month_sensor]') + !!det().querySelector('input[name=year_sensor]');
    const out = { onByDefault: sw().checked, hidden: fields() === 0 };
    sw().checked = false; sw().dispatchEvent(new Event('change'));
    out.saved = editor._config.panels?.energy?.energy_dashboard_totals === false; out.shown = fields() === 2; out.stillOpen = det().open;
    sw().checked = true; sw().dispatchEvent(new Event('change'));
    out.removed = editor._config.panels?.energy?.energy_dashboard_totals === undefined; out.hiddenAgain = fields() === 0;
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('editor, Energy: "Month and Year from Home Assistant\'s Energy data" is on by default and hides the Month / Year sensors; off shows them', r === true, r); }
  { const r = await p.evaluate(() => {
    const i = editor.querySelector('ha-form input[name=stored_sensor]'); if (!i) return 'no stored picker';
    i.value = 'sensor.energy_stored'; i.dispatchEvent(new Event('change')); const saved = editor._config.panels?.energy?.stored_sensor === 'sensor.energy_stored';
    const j = editor.querySelector('ha-form input[name=stored_sensor]'); j.value = ''; j.dispatchEvent(new Event('change'));
    return (saved && !editor._config.panels?.energy?.stored_sensor) || JSON.stringify({ saved, after: editor._config.panels?.energy });
  }); check('editor, Energy: the stored-energy sensor is picked and saved (cleared when emptied)', r === true, r); }
  { const r = await p.evaluate(() => {
    // Media: the screen-time entities are picked in the editor (saved, cleared when emptied)
    const out = {}, inp = n => editor.querySelector(`ha-form input[name=${n}]`);
    for (const n of ['watch_timer', 'watch_limit', 'limit_select', 'block_switch', 'unblock_switch']) {
      if (!inp(n)) { out[n] = 'missing'; continue; }
      inp(n).value = 'x.' + n; inp(n).dispatchEvent(new Event('change')); const saved = editor._config.panels?.media?.[n] === 'x.' + n;
      inp(n).value = ''; inp(n).dispatchEvent(new Event('change')); out[n] = saved && editor._config.panels?.media?.[n] === undefined;
    }
    return Object.values(out).every(v => v === true) || JSON.stringify(out);
  }); check('editor, Media: watched today, daily limit, limit picker, Block and Force Unblock are picked and saved', r === true, r); }
  { const r = await p.evaluate(async () => {
    // TV light: a panel of its own: the backlight and its selectors; a selector written with its own name keeps it
    const det = () => [...editor.querySelectorAll('details.sh-panel')].find(d => d.querySelector('input[name=selects]'));
    if (!det()) return 'no TV light panel';
    editor._config.panels = { ...(editor._config.panels || {}), tv_light: { selects: [{ entity: 'select.tv_mode', name: 'Mode' }] } }; editor._render(); await new Promise(r => setTimeout(r, 50));
    const light = det().querySelector('input[name=light]'), sel = det().querySelector('input[name=selects]');
    const shown = sel.value === 'select.tv_mode';
    light.value = 'light.tv_backlight'; light.dispatchEvent(new Event('change'));
    sel.value = 'select.tv_mode,select.tv_effect'; sel.dispatchEvent(new Event('change'));
    const tl = editor._config.panels.tv_light;
    const ok = shown && tl.light === 'light.tv_backlight' && JSON.stringify(tl.selects) === JSON.stringify([{ entity: 'select.tv_mode', name: 'Mode' }, 'select.tv_effect']);
    delete editor._config.panels.tv_light; editor._emit(); editor._render();
    return ok || JSON.stringify({ shown, tl });
  }); check('editor, TV light: the backlight and its selectors are picked and saved (a selector\'s own name is kept)', r === true, r); }
  { const r = await p.evaluate(() => {
    const i = editor.querySelector('ha-form input[name=clients_sensor]'); if (!i) return 'no clients picker';
    i.value = 'sensor.my_count'; i.dispatchEvent(new Event('change')); const saved = editor._config.panels?.media_server?.clients_sensor === 'sensor.my_count';
    const j = editor.querySelector('ha-form input[name=clients_sensor]'); j.value = ''; j.dispatchEvent(new Event('change'));
    return (saved && !editor._config.panels?.media_server?.clients_sensor) || JSON.stringify({ saved, ms: editor._config.panels?.media_server });
  }); check('editor, Media Server: the clients sensor is picked and saved (cleared when emptied)', r === true, r); }
  { const r = await p.evaluate(async () => {
    const det = () => [...editor.querySelectorAll('details.sh-panel')].find(d => d.querySelector('input[name=auto_guests]'));
    if (!det()) return 'no Home Lab switch'; det().open = true; await new Promise(r => setTimeout(r, 50));
    const out = { fields: ['cpu', 'memory', 'disk', 'swap', 'temperature', 'containers', 'vms', 'updates'].every(n => det().querySelector(`input[name=${n}]`)) };
    out.onByDefault = det().querySelector('input[name=auto_guests]').checked;
    const opts = [...det().querySelector('select[name=pinned]').options].map(o => o.value); out.options = opts.includes('lxc_jellyfin_102') && opts.includes('qemu_haos_103');
    const i = det().querySelector('input[name=cpu]'); i.value = 'sensor.my_cpu'; i.dispatchEvent(new Event('change')); out.cpu = editor._config.panels?.homelab?.cpu === 'sensor.my_cpu';
    const sw = det().querySelector('input[name=auto_guests]'); sw.checked = false; sw.dispatchEvent(new Event('change'));
    const lab = [...det().querySelectorAll('ha-form')].find(f => f.querySelector('select[name=pinned]'))?.computeLabel?.({ name: 'pinned' });
    out.off = editor._config.panels?.homelab?.auto_guests === false && lab === 'Servers to show' && det().open;
    const sel = det().querySelector('select[name=pinned]'); sel.value = 'qemu_haos_103'; sel.dispatchEvent(new Event('change'));
    out.pinned = JSON.stringify(editor._config.panels?.homelab?.pinned) === '["qemu_haos_103"]';
    delete editor._config.panels.homelab; editor._emit(); editor._render();
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('editor, Home Lab: the 8 sensors can be picked, automatic servers is on by default, off saves only the picked servers', r === true, r); }
  check('media server: the Quick Connect switch is saved with the TV settings', await p.evaluate(() => {
    const i = editor.querySelector('ha-form input[name=quick_connect]'); if (!i) return false;
    i.checked = true; i.dispatchEvent(new Event('change')); const on = editor._config.panels.media_server?.jellyfin_tv?.quick_connect === true;
    const j = editor.querySelector('ha-form input[name=quick_connect]'); j.checked = false; j.dispatchEvent(new Event('change'));
    return on && !editor._config.panels.media_server?.jellyfin_tv?.quick_connect;
  }));
  check('media server: Jellyfin or Jellyfin + JellyHA is picked in the editor and saved, the panel stays open', await p.evaluate(async () => {
    const sel = () => editor.querySelector('ha-form select[name=integration]'); if (!sel()) return 'no picker';
    const opts = [...sel().options].map(o => o.value).join();
    sel().closest('details').open = true; await new Promise(r => setTimeout(r, 50)); sel().value = 'hybrid'; sel().dispatchEvent(new Event('change'));
    const picked = editor._config.panels.media_server?.integration === 'hybrid' && sel()?.closest('details').open;
    sel().value = 'jellyfin'; sel().dispatchEvent(new Event('change')); const back = editor._config.panels.media_server?.integration === 'jellyfin';
    delete editor._config.panels.media_server.integration; if (!Object.keys(editor._config.panels.media_server).length) delete editor._config.panels.media_server; editor._emit();
    return (opts === 'jellyfin,hybrid' && picked && back) || JSON.stringify({ opts, picked, back });
  }));
  check('editor: a panel stays open when a change redraws the editor (the timeline\'s stability ranking)', await p.evaluate(async () => {
    const sel = () => editor.querySelector('ha-form select[name=ranking]'); if (!sel()) return 'no ranking picker';
    sel().closest('details').open = true; await new Promise(r => setTimeout(r, 50));
    const before = editor._config.panels?.timeline;
    sel().value = 'above'; sel().dispatchEvent(new Event('change'));
    const ok = editor._config.panels?.timeline?.ranking === 'above' && sel()?.closest('details').open;
    sel().value = 'collapsed'; sel().dispatchEvent(new Event('change'));
    const open = sel()?.closest('details').open; sel().closest('details').open = false; await new Promise(r => setTimeout(r, 50));
    return (ok && open && JSON.stringify(editor._config.panels?.timeline) === JSON.stringify(before)) || JSON.stringify({ ok, open, now: editor._config.panels?.timeline });
  }));
  { const r = await p.evaluate(async () => {
    const h = editor._hass; const add = (id, pl, v = '1') => { h.states[id] = { entity_id: id, state: v, attributes: {} }; h.entities[id] = { entity_id: id, platform: pl }; };
    add('sensor.sonarr_upcoming', 'sonarr'); add('sensor.sonarr_shows', 'sonarr', '40'); add('sensor.radarr_movies', 'radarr', '12');
    editor._R = null; editor._render(); await new Promise(r => setTimeout(r, 50));
    const det = () => [...editor.querySelectorAll('details.sh-panel')].find(d => d.querySelector('select[name=integration]'));
    const row = k => det().querySelector(`.sh-intr[data-int=${k}]`), out = {};
    out.found = row('sonarr')?.classList.contains('ok') && row('radarr')?.classList.contains('ok') && !!row('sonarr').querySelector('ha-switch');
    out.notFound = row('qbittorrent')?.classList.contains('no') && !row('qbittorrent').querySelector('ha-switch') && /Not found/.test(row('qbittorrent').textContent);
    out.jellyha = [...det().querySelectorAll('.sh-intr')].some(x => /JellyHA/.test(x.textContent) && !x.querySelector('ha-switch'));
    const sw = row('sonarr').querySelector('ha-switch'); sw.checked = false; sw.dispatchEvent(new Event('change'));
    out.saved = editor._config.panels?.media_server?.sonarr === false;
    const sw2 = det().querySelector('.sh-intr[data-int=sonarr] ha-switch'); out.showsOff = sw2 && sw2.checked === false;
    sw2.checked = true; sw2.dispatchEvent(new Event('change')); out.cleared = editor._config.panels?.media_server?.sonarr === undefined;
    const en = [...editor.querySelectorAll('details.sh-panel')].find(d => d.querySelector('input[name=energy_dashboard_totals]'));
    out.energy = !!en?.querySelector('.sh-intr[data-int=solar_forecast]');
    out.lab = [...editor.querySelectorAll('details.sh-panel')].find(d => d.querySelector('input[name=auto_guests]'))?.querySelector('.sh-intr')?.textContent.includes('Proxmox VE');
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('editor, Found from: each integration shows found / not found, its switch saves sonarr: false and clears when back on', r === true, r); }
  { const r = await p.evaluate(async () => {
    const h = card._hass._raw || card._hass, cfg0 = card._config;
    const add = (id, pl, v = '1') => { h.states[id] = { entity_id: id, state: v, attributes: {} }; h.entities[id] = { entity_id: id, platform: pl }; };
    add('sensor.sonarr_upcoming', 'sonarr'); add('sensor.sonarr_shows', 'sonarr', '40'); add('sensor.sonarr_wanted', 'sonarr', '0'); add('calendar.sonarr', 'sonarr');
    add('sensor.radarr_movies', 'radarr', '12'); add('sensor.qbittorrent_download_speed', 'qbittorrent', '0');
    card._mcal = { at: Date.now(), items: [] };
    const show = async ms => { const c = JSON.parse(JSON.stringify(cfg0)); c.panels = { ...(c.panels || {}), media_server: ms }; card.setConfig(c); card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; await new Promise(r => setTimeout(r, 800)); card._mcal = { at: Date.now(), items: [] }; return card._rMServer(); };
    const secs = html => [...html.matchAll(/class="dsec">([^<·]+)/g)].map(m => m[1].trim()).join(',');
    const out = {};
    const all = await show({}); out.all = secs(all);
    const some = await show({ sonarr: false, qbittorrent: false, jellyfin: false }); out.some = secs(some);
    out.noWanted = /data-kind="wanted"/.test(some) && /Movies/.test(some) && !/data-kind="jflib/.test(some); // Wanted stays for Radarr's missing movies
    card.setConfig(cfg0); card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 500));
    return (out.all === 'Now Watching,Library,Coming Up,Downloads' && out.some === 'Library' && out.noWanted) || JSON.stringify(out);
  }); check('Media Server: Jellyfin / Sonarr / qBittorrent switched off hide Now Watching and Downloads (Wanted stays for Radarr)', r === true, r); }
  { const r = await p.evaluate(async () => {
    const h = card._hass._raw || card._hass, cfg0 = card._config, made = [];
    const add = (id, pl, v, attributes = {}) => { made.push(id); h.states[id] = { entity_id: id, state: v, attributes }; h.entities[id] = { entity_id: id, platform: pl }; };
    add('sensor.plex_server_library_movies', 'plex', '120', { library_type: 'movie' }); add('sensor.plex_server_library_tv_shows', 'plex', '35', { library_type: 'show' });
    add('media_player.plex_shield', 'playing', 'playing', {}); h.entities['media_player.plex_shield'].platform = 'plex';
    h.states['media_player.plex_shield'].attributes = { friendly_name: 'Plex (Plex for Android (TV) - SHIELD)', media_title: 'Pilot', media_series_title: 'Severance', media_season: 1, media_episode: 1, media_duration: 3000, media_position: 600 };
    const jf = Object.keys(h.entities).filter(id => ['jellyfin', 'jellyha', 'sonarr', 'radarr'].includes(h.entities[id].platform)), saved = jf.map(id => [id, h.entities[id]]);
    for (const id of jf) delete h.entities[id]; // a Plex-only home
    const show = async ms => { const c = JSON.parse(JSON.stringify(cfg0)); c.panels = { ...(c.panels || {}), media_server: ms }; card.setConfig(c); card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; await new Promise(r => setTimeout(r, 800)); card._mcal = { at: Date.now(), items: [] }; return card._rMServer(); };
    const html = await show({}), out = {};
    out.watching = /Severance/.test(html) && /S01E01 · Pilot/.test(html) && /Plex for Android \(TV\) - SHIELD/i.test(html) && !/>Plex \(/.test(html) && !/· Jellyfin|· Plex</.test(html);
    out.lib = /<b>120<\/b><span>Movies/.test(html) && /<b>35<\/b><span>Shows/.test(html) && !/data-kind="jflib/.test(html);
    out.pill = /1 watching/.test(html);
    const offH = await show({ plex: false }); out.off = !/Severance/.test(offH);
    for (const id of made) { delete h.states[id]; delete h.entities[id]; } for (const [id, e] of saved) h.entities[id] = e;
    card.setConfig(cfg0); card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; await new Promise(r => setTimeout(r, 500));
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Media Server with Plex only: Now Watching from Plex players, Shows / Movies counts from its library sensors, plex: false hides it', r === true, r); }
  { const r = await p.evaluate(async () => {
    const h = card._hass._raw || card._hass, cfg0 = card._config, made = [];
    const add = (id, pl, v, attributes = {}) => { made.push(id); h.states[id] = { entity_id: id, state: v, attributes }; h.entities[id] = { entity_id: id, platform: pl }; };
    const ep = { media_title: 'Pilot', media_series_title: 'Severance', media_season: 1, media_episode: 1, media_duration: 3000, media_position: 600 };
    add('sensor.plex_server_library_movies', 'plex', '120', { library_type: 'movie' }); add('sensor.plex_server_library_tv_shows', 'plex', '35', { library_type: 'show' });
    add('media_player.plex_shield', 'plex', 'playing', { ...ep, friendly_name: 'Plex (Plex Web - Chrome)' });
    add('media_player.jf_living_room', 'jellyfin', 'paused', { ...ep, media_series_title: 'Andor', friendly_name: 'Living Room' }); add('sensor.jellyfin_active_clients', 'jellyfin', '2');
    const ar = Object.keys(h.entities).filter(id => ['sonarr', 'radarr', 'jellyha'].includes(h.entities[id].platform)), saved = ar.map(id => [id, h.entities[id]]);
    for (const id of ar) delete h.entities[id]; // no Sonarr / Radarr: the counts would have come from Plex
    const c = JSON.parse(JSON.stringify(cfg0)); c.panels = { ...(c.panels || {}), media_server: { integration: 'jellyfin' } }; card.setConfig(c);
    card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; await new Promise(r => setTimeout(r, 800)); card._mcal = { at: Date.now(), items: [] };
    const html = card._rMServer(), out = {};
    out.both = /Andor/.test(html) && /Severance/.test(html) && /Living Room · Jellyfin ·/.test(html) && /Plex Web - Chrome · Plex ·/i.test(html) && /2 watching/.test(html);
    out.clients = /2 Jellyfin clients/.test(html);
    out.lib = /data-kind="jflib:movies"/.test(html) && !/<b>120<\/b>/.test(html) && !/<b>35<\/b>/.test(html); // Jellyfin's browser, not Plex's numbers
    for (const id of made) { delete h.states[id]; delete h.entities[id]; } for (const [id, e] of saved) h.entities[id] = e;
    card.setConfig(cfg0); card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; await new Promise(r => setTimeout(r, 500));
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Media Server with Jellyfin and Plex: one Now Watching list tagged by server, "N Jellyfin clients", Shows / Movies open Jellyfin without Plex counts', r === true, r); }
  { const r = await p.evaluate(async () => {
    // the queue rows open a Download queue sheet, the Wanted tile a Wanted sheet; each has Shows / Movies tabs, and a
    // tab with nothing in it is left out
    const h = card._hass._raw || card._hass, cfg0 = card._config, out = {}, R = card.shadowRoot;
    const add = (id, pl, v = '1', attributes = {}) => { h.states[id] = { entity_id: id, state: v, attributes }; h.entities[id] = { entity_id: id, platform: pl }; };
    add('sensor.sonarr_upcoming', 'sonarr'); add('sensor.sonarr_shows', 'sonarr', '40'); add('sensor.sonarr_wanted', 'sonarr', '2');
    add('sensor.sonarr_queue', 'sonarr', '1', { 'Show A S01E02': '40.00%' }); add('sensor.radarr_movies', 'radarr', '12'); add('sensor.radarr_queue', 'radarr', '2');
    const img = { poster: 'https://image.tmdb.org/t/p/original/x.jpg' };
    let wantedMovies = { 'Old Film': { title: 'Old Film', year: 2001, has_file: false, monitored: true, status: 'released', images: img }, 'Owned': { title: 'Owned', has_file: true, status: 'released' }, 'Soon': { title: 'Soon', has_file: false, status: 'announced' } };
    const svc = { 'sonarr.get_wanted': () => ({ episodes: { a: { series_title: 'Show A', episode_identifier: 'S01E01', title: 'Pilot', season_number: 1, episode_number: 1 }, b: { series_title: 'Show B', episode_identifier: 'S02E03', title: 'Three', season_number: 2, episode_number: 3 } } }),
      'radarr.get_movies': () => ({ movies: wantedMovies }),
      'sonarr.get_queue': () => ({ shows: { 'Show A S01E02': { title: 'Show A', episode_identifier: 'S01E02', episode_title: 'Second', progress: '40.00%', status: 'downloading', time_left: '00:12:00', size: 2e9 } } }),
      'radarr.get_queue': () => ({ movies: { 'Film 1': { title: 'Film 1', year: 2024, progress: '75%', status: 'downloading', images: img }, 'Film 2': { title: 'Film 2', progress: '10%', status: 'paused', tracked_download_state: 'importPending' } } }) };
    const calls = [];
    const fake = { ...h, states: { ...h.states }, entities: { ...h.entities },
      callWS: async m => m.type === 'config_entries/get' ? [{ entry_id: m.domain + '1', state: 'loaded' }] : h.callWS(m),
      callService: async (d, sv) => { calls.push(`${d}.${sv}`); const f = svc[`${d}.${sv}`]; return f ? { response: f() } : {}; } };
    card._arrE = null; card._wanted = null; card._rWanted = null; card._mq = null; card._mmeta = null;
    card.hass = fake; card._rebuild(); await new Promise(r => setTimeout(r, 900));
    card._mcal = { at: Date.now(), items: [] };
    // the Wanted tile counts Radarr's missing movies before the sheet was ever opened (background radarr.get_movies)
    card._rMServer(); await new Promise(r => setTimeout(r, 200));
    out.bgCount = (!card._wanted && /<b>3<\/b><span>Wanted ›/.test(card._rMServer())) || card._rMServer().match(/<b>[^<]*<\/b><span>Wanted/)?.[0];
    const html = card._rMServer();
    out.rows = (html.match(/class="mqr"/g) || []).length === 1 && /data-kind="queue"[^>]*>.*?<span>1 episode · 2 movies<\/span>/.test(html) || html.match(/<div class="mq">.*?<\/div><\/div>/)?.[0];
    const wait = () => new Promise(r => setTimeout(r, 200));
    card._openInfo('queue'); await wait(); await wait();
    const tabs = () => [...R.querySelectorAll('#sheet .mtabs button')].map(b => b.dataset.k + (b.classList.contains('on') ? '*' : ''));
    // the one row opens the sheet with both: a Shows and a Movies tab, Shows first
    out.qTabs = tabs().join() === 'tv*,mv' || tabs().join();
    out.qTv = R.querySelectorAll('#sheet .mqi').length === 1 && /S01E02 · Second/.test(R.querySelector('#sheet .mqi span').textContent) && /40% · Downloading · 12 min left · 2\.0 GB/.test(R.querySelector('#sheet .mqi em').textContent);
    R.querySelector('#sheet .mtabs [data-k=mv]')?.click(); await wait();
    out.qMv = R.querySelectorAll('#sheet .mqi').length === 2 && /Film 1/.test(R.querySelector('#sheet .mqi b').textContent);
    out.camel = [...R.querySelectorAll('#sheet .mqi em')].some(e => /^10% · Import pending$/.test(e.textContent)) || [...R.querySelectorAll('#sheet .mqi em')].map(e => e.textContent).join('|'); // importPending → two words
    card._closeSheet();
    // the card's queue row: a Download queue title, then one summary row for both apps (no per-download rows: the sheet lists them)
    out.qTitle = /class="dsec">Download queue · Sonarr &amp; Radarr<\/div>/.test(card._rMServer());
    out.qSum = /1 episode · 2 movies/.test(card._rMServer()) && !/Show A S01E02/.test(card._rMServer());
    card._openInfo('wanted'); await wait(); await wait();
    out.wTabs = tabs().join() === 'tv*,mv' && R.querySelectorAll('#sheet .wtg').length === 2;
    R.querySelector('#sheet .mtabs [data-k=mv]')?.click(); await wait();
    out.wMv = R.querySelectorAll('#sheet .wtg').length === 1 && /Old Film/.test(R.querySelector('#sheet .wtg b').textContent);
    card._closeSheet();
    out.count = /<b>3<\/b><span>Wanted ›/.test(card._rMServer()); // 2 episodes + 1 movie
    // six episodes downloading: still one queue row, counting them all, and it opens the sheet
    const hs = card._hass.states; hs['sensor.sonarr_queue'] = { ...hs['sensor.sonarr_queue'], attributes: Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`Show A S01E0${i + 1}`, '100%'])) };
    const tab0 = card._tab; card._setTab('media'); card._rerender('mserver'); await wait();
    const rows = [...R.querySelectorAll('#mserver .mqr')].map(e => e.textContent.trim());
    out.six = (rows.length === 1 && rows[0] === '6 episodes · 2 movies') || rows.join('|');
    R.querySelector('#mserver .mqr').click(); await wait(); out.opens = card._info === 'queue' && !!R.querySelector('#sheet .mtabs'); card._closeSheet();
    card._setTab(tab0 || 'home');
    // nothing missing in Radarr: no Movies tab, no tab bar
    wantedMovies = {}; card._wanted = null; card._openInfo('wanted'); await wait(); await wait();
    out.noMvTab = !R.querySelector('#sheet .mtabs') && R.querySelectorAll('#sheet .wtg').length === 2;
    card._closeSheet();
    for (const id of ['sensor.sonarr_queue', 'sensor.radarr_queue']) { delete h.states[id]; delete h.entities[id]; }
    card.setConfig(cfg0); card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; card._rebuild(); card._wanted = null; card._mq = null; card._mmeta = null; card._arrE = null; await new Promise(r => setTimeout(r, 500));
    return Object.values(out).every(Boolean) || JSON.stringify({ out, calls });
  }); check('Media Server: queue rows open the Download queue, Wanted counts Sonarr + Radarr; Shows / Movies tabs, empty ones hidden', r === true, r); }
  { const r = await p.evaluate(async () => {
    // two Radarr servers and two qBittorrents (one config entry each), two Proxmox nodes
    const h = card._hass._raw || card._hass, cfg0 = card._config, out = {};
    const add = (id, pl, v, entry) => { h.states[id] = { entity_id: id, state: v, attributes: {} }; h.entities[id] = { entity_id: id, platform: pl, config_entry_id: entry }; };
    add('sensor.radarr_movies', 'radarr', '300', 'r1'); add('sensor.radarr_4k_movies', 'radarr', '40', 'r2');
    add('sensor.qbittorrent_download_speed', 'qbittorrent', '2.5', 'q1'); add('sensor.qbit_nas_download_speed', 'qbittorrent', '1.5', 'q2');
    add('sensor.qbittorrent_active_torrents', 'qbittorrent', '3', 'q1'); add('sensor.qbit_nas_active_torrents', 'qbittorrent', '4', 'q2');
    add('sensor.node_pve2_cpu_used', 'proxmoxve', '77', 'p1');
    const pveEnt = h.entities['sensor.node_pve_cpu_used']; h.entities['sensor.node_pve_cpu_used'] = { entity_id: 'sensor.node_pve_cpu_used', platform: 'proxmoxve', config_entry_id: 'p1' }; // as in Home Assistant: every node is Proxmox's
    card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; card._rebuild(); await new Promise(r => setTimeout(r, 900));
    const ms = card._rMServer();
    out.movies = /<b>340<\/b><span>Movies/.test(ms);
    out.speed = /<b>4\.0<small>MB\/s/.test(ms);
    out.torrents = /<b>7<small>\//.test(ms);
    card._setTab('system'); await new Promise(r => setTimeout(r, 300));
    const R = card.shadowRoot, chips = () => [...R.querySelectorAll('#lab .labnodes button')];
    out.chips = chips().map(b => b.textContent.trim()).join() === 'pve,pve2' && chips()[0].classList.contains('on');
    chips()[1].click(); await new Promise(r => setTimeout(r, 100));
    out.switched = chips()[1].classList.contains('on') && R.querySelector('#lab .ring[data-id="sensor.node_pve2_cpu_used"]') !== null;
    chips()[0].click(); await new Promise(r => setTimeout(r, 100));
    out.back = R.querySelector('#lab .ring[data-id="sensor.node_pve_cpu_used"]') !== null;
    card._setTab('home');
    for (const id of ['sensor.radarr_movies', 'sensor.radarr_4k_movies', 'sensor.qbittorrent_download_speed', 'sensor.qbit_nas_download_speed', 'sensor.qbittorrent_active_torrents', 'sensor.qbit_nas_active_torrents', 'sensor.node_pve2_cpu_used']) { delete h.states[id]; delete h.entities[id]; }
    if (pveEnt) h.entities['sensor.node_pve_cpu_used'] = pveEnt; else delete h.entities['sensor.node_pve_cpu_used'];
    card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; card._rebuild(); await new Promise(r => setTimeout(r, 900));
    return Object.values(out).every(Boolean) || JSON.stringify({ ...out, ms: ms.slice(ms.indexOf('mlib'), ms.indexOf('mlib') + 600) });
  }); check('several instances: two Radarr servers and two qBittorrents add up; Home Lab switches between Proxmox nodes', r === true, r); }
  { const r = await p.evaluate(async () => {
    // Active torrents → the Torrents sheet: qbittorrent.get_torrents (Active / All), each torrent's state, progress, time left, ratio
    const h = card._hass._raw || card._hass, out = {}, asked = [];
    const add = (id, v) => { h.states[id] = { entity_id: id, state: v, attributes: {} }; h.entities[id] = { entity_id: id, platform: 'qbittorrent', device_id: 'qbdev' }; };
    add('sensor.qbittorrent_download_speed', '1.2'); add('sensor.qbittorrent_upload_speed', '0.1'); add('sensor.qbittorrent_active_torrents', '0'); add('sensor.qbittorrent_all_torrents', '5'); // HA's sensors lag / count otherwise
    const T = {
      'Ubuntu 24.04 ISO': { id: 'a', added_date: '2026-11-30 10:00:00', percent_done: '62.40', status: 'downloading', eta: '00:12:30', ratio: '0.10' },
      'Debian netinst': { id: 'b', added_date: '2026-11-20 10:00:00', percent_done: '100.00', status: 'stalledUP', eta: '2400:00:00', ratio: '1.75' },
      'Broken one': { id: 'c', added_date: '2026-11-25 10:00:00', percent_done: '5.00', status: 'error', eta: '2400:00:00', ratio: '0.00' } };
    const hass = { ...h, states: { ...h.states }, entities: { ...h.entities }, devices: { ...(h.devices || {}), qbdev: { id: 'qbdev', name: 'qBittorrent' } },
      services: { ...(h.services || {}), qbittorrent: { get_torrents: {} } },
      callService: async (d, sv, data, tgt, notify, resp) => { asked.push([d, sv, data, resp]); if (d === 'qbittorrent' && sv === 'get_torrents') return { response: { torrents: data.torrent_filter === 'active' ? { 'Ubuntu 24.04 ISO': T['Ubuntu 24.04 ISO'] } : T } }; return h.callService(d, sv, data, tgt, notify, resp); } };
    card.hass = hass; card._rebuild(); await new Promise(r => setTimeout(r, 900));
    card._setTab('media'); card._rerender('mserver'); await new Promise(r => setTimeout(r, 300));
    const R = card.shadowRoot, tile = R.querySelector('#mserver [data-kind="torrents"]'); out.tile = !!tile;
    out.tileCount = /^1\/ 3$/.test(tile?.querySelector('b')?.textContent || '') || tile?.querySelector('b')?.textContent; // from qBittorrent's own lists, like the sheet
    tile?.click(); await new Promise(r => setTimeout(r, 600));
    const sh = () => R.querySelector('#sheet .sheet'), rows = () => [...sh().querySelectorAll('.qti')];
    out.asked = asked.some(a => a[1] === 'get_torrents' && a[2].device_id === 'qbdev' && a[2].torrent_filter === 'active' && a[3] === true) && asked.some(a => a[2]?.torrent_filter === 'all');
    out.active = card._info === 'torrents' && rows().length === 1 && rows()[0].textContent.includes('Ubuntu') && /62%/.test(rows()[0].textContent) && /13 min/.test(rows()[0].textContent);
    out.speeds = /1\.2 MB\/s/.test(sh().querySelector('.sh-h').textContent);
    sh().querySelector('[data-s=torrents][data-k=all]').click(); await new Promise(r => setTimeout(r, 300));
    const names = rows().map(x => x.querySelector('b').textContent);
    out.all = names.join() === 'Broken one,Ubuntu 24.04 ISO,Debian netinst'; // errors first, then downloading, then seeding
    out.noEta = !/2400|100 days/.test(rows()[2].textContent) && /1\.75/.test(rows()[2].textContent);
    card._closeSheet(); card._mTab = {};
    for (const id of ['sensor.qbittorrent_download_speed', 'sensor.qbittorrent_upload_speed', 'sensor.qbittorrent_active_torrents', 'sensor.qbittorrent_all_torrents']) { delete h.states[id]; delete h.entities[id]; }
    card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; card._rebuild(); await new Promise(r => setTimeout(r, 900)); card._qt = null;
    return Object.values(out).every(Boolean) || JSON.stringify({ ...out, names });
  }); check('Active torrents opens the Torrents sheet: Active / All from qbittorrent.get_torrents, state, progress, time left, ratio; the tile counts from the same lists', r === true, r); }
  await p.evaluate(() => { const i = [...editor.querySelectorAll('ha-form input[name=entrances]')][0]; i.value = 'cover.garage_door'; i.dispatchEvent(new Event('change')); });
  check('picking entrances in the editor', await p.evaluate(() => JSON.stringify(editor._config.panels.security.entrances) === '["cover.garage_door"]'));
  { const r = await p.evaluate(async () => {
    // Calendar & To-do options, grouped: the tab's own (mode, Home card), then a Calendars box, then a To-do lists box,
    // each with its names and colours; a change in one box keeps what was set in the other
    const P0 = editor._config.panels, out = {};
    editor._config = { ...editor._config, panels: { ...P0, calendar: { entities: ['calendar.bins'], todo: ['todo.shopping'] } } }; editor._render();
    await new Promise(r => setTimeout(r, 100));
    const g = [...editor.querySelectorAll('.sh-calg:not(.sh-carg)')], names = el => [...el.querySelectorAll('[name]')].map(i => i.getAttribute('name')).filter(n => !['name', 'color', 'icon'].includes(n));
    out.two = g.length === 2 && /Calendars/.test(g[0].querySelector('.sh-calg-h').textContent) && /To-do lists/.test(g[1].querySelector('.sh-calg-h').textContent);
    out.cal = names(g[0]).join() === 'entities,view,badge,days' || names(g[0]).join();
    out.todo = names(g[1]).join() === 'todo' || names(g[1]).join();
    out.rows = g[0].querySelectorAll('.sh-ent').length === 1 && g[1].querySelectorAll('.sh-ent').length === 1;
    const top = g[0].parentElement.querySelector(':scope > ha-form'); out.top = !!top && [...top.querySelectorAll('[name]')].map(i => i.getAttribute('name')).join() === 'mode,home';
    const ch = (el, v) => { el.value = v; el.dispatchEvent(new Event('change')); };
    ch(g[0].querySelector('[name=view]'), 'week'); ch(g[0].querySelector('[name=badge]'), 'today');
    const C = editor._config.panels.calendar; out.saved = C.view === 'week' && C.badge === 'today' && JSON.stringify(C.todo) === '["todo.shopping"]';
    editor._config = { ...editor._config, panels: { ...P0, calendar: { mode: 'todo', todo: ['todo.shopping'] } } }; editor._render();
    out.todoMode = editor.querySelectorAll('.sh-calg:not(.sh-carg)').length === 1 && !!editor.querySelector('.sh-calg [name=todo]') && !editor.querySelector('[name=view]');
    editor._config = { ...editor._config, panels: P0 }; editor._render();
    return Object.values(out).every(v => v === true) || JSON.stringify(out);
  }); check('editor: Calendar & To-do options grouped (the tab, Calendars, To-do lists), each box keeps the other\'s values', r === true, r); }
  await p.waitForTimeout(1500);
  check('…the card shows the picked one and the older gate', await p.evaluate(() => { card._setTab('security'); return [...card.shadowRoot.querySelectorAll('#security [data-act=entrance]')].map(b => b.dataset.id).join() === 'cover.garage_door,switch.gate_relay'; }));
  await p.evaluate(() => card._setTab('home'));
  // open passages on curved and outdoor walls: drawn along the wall, cut in the plan and in 3D
  await p.evaluate(() => { editor._step = 'rooms'; editor._mode = 'doors'; editor._dtool = 'opening'; editor._render(); });
  const nOp = await p.evaluate(() => (editor._config.house.openings || []).length);
  for (const [a, c] of [[[-0.6, 6.0], [-0.6, 7.0]], [[2, 12.15], [3.4, 12.05]], [[10, 6], [10, 7]], [[2, 14], [4, 14]]]) await drag(a, c);
  check('drawing open passages on a curved room wall, a curved garden wall and outdoor railings', await p.evaluate(n => (editor._config.house.openings || []).length === n + 4, nOp));
  await p.waitForTimeout(1500);
  check('…each one opens the wall in the editor plan and in 3D', await p.evaluate(n => {
    const near = (walls, o, ox = 0, oz = 0) => { const x = (o[0] + o[2]) / 2 + ox, z = (o[1] + o[3]) / 2 + oz; return walls.some(w => (w[5] ?? 0) === 0 && (() => { const [x1, z1, x2, z2] = w, dx = x2 - x1, dz = z2 - z1, L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / L)); return Math.hypot(x1 + t * dx - x, z1 + t * dz - z) < 0.15; })()); };
    const liv = card._model.rooms.find(r => r.id === 'living_room').rects[0], plan = editor._walls();
    return editor._config.house.openings.slice(n).every(o => !near(plan, o) && !near(card._model.walls, o, liv[0], liv[1]));
  }, nOp));
  const arcOp = await p.evaluate(n => editor._config.house.openings[n], nOp);
  await drag([(arcOp[0] + arcOp[2]) / 2, (arcOp[1] + arcOp[3]) / 2], [(arcOp[0] + arcOp[2]) / 2 + 0.2, (arcOp[1] + arcOp[3]) / 2 + 0.5]);
  check('moving a passage on a curved wall keeps both ends on the arc', await p.evaluate(n => { const o = editor._config.house.openings[n]; return o[1] > 6.2 && [[o[0], o[1]], [o[2], o[3]]].every(q => editor._nearWall(q, 0.03)); }, nOp));
  await p.evaluate(() => { editor._mode = 'shape'; editor._render(); });
  // Devices panel: found on its own (Companion app), or picked in the editor (any battery), with name, charging and place
  check('devices: the Companion-app iPad is found on its own, with its charging state and place', await p.evaluate(() => { card._setTab('system'); const t = card.shadowRoot.getElementById('devices')?.textContent || ''; return t.includes('Mousa’s iPad') && t.includes('30') && !t.includes('Door Sensor'); }));
  await p.evaluate(() => { editor._step = 'panels'; editor._render(); });
  await p.evaluate(() => { const i = [...editor.querySelectorAll('ha-form input[name=entities]')].find(x => x.closest('details')?.textContent.includes('Batteries of phones')); i.value = 'sensor.ipad_battery_level,sensor.door_sensor_battery'; i.dispatchEvent(new Event('change')); });
  check('…picking batteries in the editor (Panels → Devices)', await p.evaluate(() => JSON.stringify(editor._config.panels.devices) === '{"entities":["sensor.ipad_battery_level","sensor.door_sensor_battery"]}'));
  await p.waitForTimeout(1500);
  check('…the card shows them: the iPad as before and the door sensor by its device name', await p.evaluate(() => { card._setTab('system'); const t = card.shadowRoot.getElementById('devices')?.textContent || ''; return t.includes('Mousa’s iPad') && t.includes('Door Sensor'); }));
  // a device's own name, icon, charging sensor and tracker (Panels → Devices)
  await p.evaluate(() => { editor._render(); const d = [...editor.querySelectorAll('details.sh-panel')].find(x => x.textContent.includes('Batteries of phones'));
    const n = [...d.querySelectorAll('ha-form input[name=name]')][1]; n.value = 'Front door'; n.dispatchEvent(new Event('change'));
    const c = [...d.querySelectorAll('ha-form input[name=charging]')][0]; c.value = 'sensor.ipad_battery_state'; c.dispatchEvent(new Event('change')); });
  check('…a device gets a name, and a text sensor as its charging state', await p.evaluate(() => JSON.stringify(editor._config.panels.devices.entities) === '[{"battery":"sensor.ipad_battery_level","charging_state":"sensor.ipad_battery_state"},{"battery":"sensor.door_sensor_battery","name":"Front door"}]'));
  await p.waitForTimeout(1500);
  check('…and the card shows the new name', await p.evaluate(() => { card._setTab('system'); return (card.shadowRoot.getElementById('devices')?.textContent || '').includes('Front door'); }));
  await p.evaluate(() => { const d = [...editor.querySelectorAll('details.sh-panel')].find(x => x.textContent.includes('Batteries of phones'));
    const n = [...d.querySelectorAll('ha-form input[name=name]')][1]; n.value = ''; n.dispatchEvent(new Event('change')); });
  check('…clearing the name gives back the plain ID', await p.evaluate(() => editor._config.panels.devices.entities[1] === 'sensor.door_sensor_battery'));
  // Needs Attention: which kinds of entities and integrations count as unavailable, and batteries left out
  await p.evaluate(() => { const d = [...editor.querySelectorAll('details.sh-panel')].find(x => x.textContent.includes('Unavailable devices'));
    const s = d.querySelector('ha-form [name=unavailable_domains]'); s.value = 'camera'; s.dispatchEvent(new Event('change')); });
  check('Needs Attention: the unavailable domains are picked in the editor', await p.evaluate(() => JSON.stringify(editor._config.panels.attention?.unavailable_domains) === '["camera"]'));
  check('…integrations to pick from are the ones Home Assistant has', await p.evaluate(() => { const d = [...editor.querySelectorAll('details.sh-panel')].find(x => x.textContent.includes('Unavailable devices'));
    const o = [...d.querySelectorAll('[name=unavailable_integrations] option')].map(x => x.value); return o.includes('mobile_app'); }));
  await p.evaluate(() => { const d = [...editor.querySelectorAll('details.sh-panel')].find(x => x.textContent.includes('Unavailable devices'));
    const s = d.querySelector('ha-form [name=unavailable_integrations]'); s.value = 'mobile_app'; s.dispatchEvent(new Event('change'));
    const b = d.querySelector('ha-form input[name=battery_exclude]'); b.value = 'sensor.watch_battery_level'; b.dispatchEvent(new Event('change')); });
  check('…and the integrations and the hidden batteries are stored', await p.evaluate(() => { const a = editor._config.panels.attention; return JSON.stringify(a.unavailable_integrations) === '["mobile_app"]' && JSON.stringify(a.battery_exclude) === '["sensor.watch_battery_level"]' && JSON.stringify(a.unavailable_domains) === '["camera"]'; }));
  check('Home Assistant Repairs (Look & access → Advanced): always on, no switch; the editor says what is reported now (Needs Attention off too), or that Spook is needed', await p.evaluate(() => {
    const h0 = editor._hass, w0 = editor._config.panels.water, a0 = editor._config.panels.attention, out = {}, st0 = editor._step; editor._step = 'look';
    out.inAdvanced = false;
    const sec = () => [...editor.querySelectorAll('details.sh-panel')].find(x => x.querySelector('summary b')?.textContent === 'Home Assistant Repairs');
    const hint = () => [...sec().querySelectorAll('.sh-hint')].map(x => x.textContent).join(' ');
    editor._config.panels.attention = false; editor._config.panels.water = { ...(w0 || {}), tank: 'sensor.x_gone_tank' };
    editor._hass = { ...h0, services: { ...(h0.services || {}) } }; delete editor._hass.services.repairs; editor._render();
    out.section = !!sec() && !sec().querySelector('ha-switch'); out.inAdvanced = !!sec()?.closest('details.sh-sec[data-sec=advanced]');
    out.noSpook = /Spook/.test(hint()) && !/x_gone_tank/.test(hint());
    editor._hass = { ...h0, user: { ...(h0.user || {}), is_admin: true }, services: { ...(h0.services || {}), repairs: { create: {}, remove: {} } } }; editor._render();
    out.listed = /sensor\.x_gone_tank: missing(?! \()/.test(hint());
    editor._hass = h0; if (a0 !== undefined) editor._config.panels.attention = a0; else delete editor._config.panels.attention; if (w0) editor._config.panels.water = w0; else delete editor._config.panels.water; editor._step = st0; editor._render();
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }));
  check('Car panel in the editor: the car first, then a box per card with its switch (stored only when off) and its own fields', await p.evaluate(() => {
    const c0 = editor._config.panels.car, out = {};
    const panel = () => [...editor.querySelectorAll('details.sh-panel')].find(x => x.querySelector('summary b')?.textContent === 'Car');
    const sw = k => panel()?.querySelector(`ha-switch[data-car-card="${k}"]`);
    editor._render();
    out.boxes = ['vehicle_card', 'charging_card', 'trip_card'].every(k => !!sw(k) && sw(k).checked);
    const names = box => [...(box?.querySelectorAll('ha-form') || [])].flatMap(f => JSON.stringify(f.schema).match(/"name":"[a-z_0-9]+"/g) || []).join(' ');
    const boxOf = k => sw(k)?.closest('.sh-calg');
    out.fields = /"charge_limit"/.test(names(boxOf('charging_card'))) && !/"charge_limit"/.test(names(boxOf('vehicle_card'))) && /"tire_fl"/.test(names(boxOf('vehicle_card'))) && /"capacity"/.test(names(boxOf('trip_card')));
    const s = sw('charging_card'); s.checked = false; s.dispatchEvent(new Event('change'));
    out.stored = editor._config.panels.car?.charging_card === false && !boxOf('charging_card').querySelector('ha-form') && !sw('charging_card').checked;
    const s2 = sw('charging_card'); s2.checked = true; s2.dispatchEvent(new Event('change'));
    out.back = !('charging_card' in (editor._config.panels.car || {}));
    if (c0 === undefined) delete editor._config.panels.car; else editor._config.panels.car = c0; editor._render();
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }));
  await p.evaluate(() => { delete editor._config.panels.attention; delete editor._config.panels.devices; editor._emit(); });
  // Home Lab: with several Proxmox nodes, the one shown first is picked in the editor
  check('Home Lab: no node to pick with one Proxmox node', await p.evaluate(() => { editor._render(); return !editor.querySelector('ha-form [name=node]'); }));
  await p.evaluate(() => { const h = editor._hass; editor.hass = { ...h, states: { ...h.states, 'sensor.node_pve2_cpu_used': { entity_id: 'sensor.node_pve2_cpu_used', state: '5', attributes: {} } } }; editor._render();
    const s = editor.querySelector('ha-form [name=node]'); s.value = 'pve2'; s.dispatchEvent(new Event('change')); });
  check('…with two, the node shown first is stored', await p.evaluate(() => editor._config.panels.homelab?.node === 'pve2'));
  await p.evaluate(() => { delete editor._config.panels.homelab.node; if (!Object.keys(editor._config.panels.homelab).length) delete editor._config.panels.homelab; editor._emit(); const h = editor._hass; const st = { ...h.states }; delete st['sensor.node_pve2_cpu_used']; editor.hass = { ...h, states: st }; });
  await p.evaluate(() => { card._setTab('home'); editor._step = 'rooms'; editor._render(); });
  // People: the phone panel found on the person's phone, then set up in the editor (name, more rows, buttons)
  check('a person\'s phone panel is found on their phone', await p.evaluate(async () => { card._openInfo('phone:person.alex'); await new Promise(r => setTimeout(r, 100)); const t = card.shadowRoot.getElementById('sheet').textContent; card._closeSheet(); return t.includes('Mousa’s iPad') && t.includes('30%'); }));
  await p.evaluate(() => { editor._step = 'panels'; editor._render(); const d = [...editor.querySelectorAll('details.sh-panel')].find(x => x.textContent.includes('Who shows at the top')); d.open = true; });
  await p.evaluate(() => {
    const f = [...editor.querySelectorAll('details.sh-panel details.sh-panel')].find(x => x.textContent.includes('Alex'));
    const set = (n, v) => { const i = f.querySelector(`ha-form input[name=${n}]`); i.value = v; i.dispatchEvent(new Event('change')); };
    set('name', 'Areen phone'); set('entities', 'sensor.water_flow'); set('buttons', 'script.movie_night');
  });
  check('…set up in the editor (Panels → People)', await p.evaluate(() => JSON.stringify(editor._config.people) === '{"person.alex":{"name":"Areen phone","entities":["sensor.water_flow"],"buttons":["script.movie_night"]}}'));
  await p.waitForTimeout(1500);
  check('…the phone panel shows the name, the extra row and a button that runs the script', await p.evaluate(async () => {
    card._openInfo('phone:person.alex'); await new Promise(r => setTimeout(r, 100)); const sh = card.shadowRoot.getElementById('sheet'), t = sh.textContent;
    const ok = t.includes('Areen phone') && t.includes('Water Flow') && t.includes('30%') && sh.querySelector('.phbtn[data-id="script.movie_night"]')?.dataset.act === 'run'; card._closeSheet(); return ok;
  }));
  // phone buttons: a clean label and a fitting icon on their own; a name and icon of your own from the editor
  await p.evaluate(() => {
    const f = [...editor.querySelectorAll('details.sh-panel details.sh-panel')].find(x => x.textContent.includes('Alex'));
    const i = f.querySelector('ha-form input[name=buttons]'); i.value = 'button.ipad_ring_mod,button.ipad_location_update'; i.dispatchEvent(new Event('change'));
  });
  await p.waitForTimeout(1500);
  check('phone buttons: "button" and the phone\'s name dropped, an icon from what they do', await p.evaluate(async () => {
    card._openInfo('phone:person.alex'); await new Promise(r => setTimeout(r, 100));
    const b = id => { const e = card.shadowRoot.querySelector(`#sheet .phbtn[data-id="${id}"]`); return e ? e.textContent.trim() + '|' + e.querySelector('ha-icon').getAttribute('icon') : ''; };
    const r = [b('button.ipad_ring_mod'), b('button.ipad_location_update')]; card._closeSheet(); return JSON.stringify(r);
  }).then(r => { const ok = r === JSON.stringify(['Ring Mod|mdi:bell-ring', 'Location Update|mdi:crosshairs-gps']); if (!ok) console.log('      got', r); return ok; }));
  await p.evaluate(() => { editor._render(); const d = [...editor.querySelectorAll('details.sh-panel')].find(x => x.textContent.includes('Who shows at the top')); d.open = true; });
  await p.evaluate(() => {
    const row = [...editor.querySelectorAll('.sh-ent')].find(x => x.textContent.includes('button.ipad_ring_mod'));
    const set = (n, v) => { const i = row.querySelector(`ha-form input[name=${n}]`); i.value = v; i.dispatchEvent(new Event('change')); };
    set('name', 'Ring Mode'); set('icon', 'mdi:bell-alert');
  });
  check('…a button gets a name and icon of its own in the editor', await p.evaluate(() => JSON.stringify(editor._config.people['person.alex'].buttons[0]) === '{"entity":"button.ipad_ring_mod","name":"Ring Mode","icon":"mdi:bell-alert"}'));
  await p.waitForTimeout(1500);
  check('…and the phone panel shows them', await p.evaluate(async () => { card._openInfo('phone:person.alex'); await new Promise(r => setTimeout(r, 100)); const e = card.shadowRoot.querySelector('#sheet .phbtn[data-id="button.ipad_ring_mod"]'); const ok = e?.textContent.trim() === 'Ring Mode' && e.querySelector('ha-icon').getAttribute('icon') === 'mdi:bell-alert'; card._closeSheet(); return ok; }));
  check('…in edit mode the phone panel has a pencil that lists its rows and buttons to rename', await p.evaluate(async () => {
    card.editMode = true; await new Promise(r => setTimeout(r, 150)); card._openInfo('phone:person.alex'); await new Promise(r => setTimeout(r, 100));
    card.shadowRoot.querySelector('#sheet [data-act=rnphone]').click(); await new Promise(r => setTimeout(r, 100));
    const ids = [...card.shadowRoot.querySelectorAll('#sheet [data-rename]')].map(i => i.dataset.rename); card._closeSheet(); card.editMode = false;
    return ids.includes('button.ipad_location_update') && ids.includes('sensor.ipad_battery_level');
  }));
  await p.evaluate(() => {
    const f = [...editor.querySelectorAll('details.sh-panel details.sh-panel')].find(x => x.textContent.includes('Alex'));
    const i = f.querySelector('ha-form input[name=wifi]'); i.value = 'sensor.water_flow'; i.dispatchEvent(new Event('change'));
  });
  await p.waitForTimeout(1500);
  check('…once one phone row is picked, only picked rows show (battery, place… are no longer found)', await p.evaluate(async () => {
    card._openInfo('phone:person.alex'); await new Promise(r => setTimeout(r, 100)); const t = card.shadowRoot.getElementById('sheet').textContent;
    const rows = [...card.shadowRoot.querySelectorAll('#sheet .mrow')].map(r => r.textContent); card._closeSheet();
    return t.includes('Wi-Fi') && !t.includes('Battery') && !t.includes('30%') && !rows.some(r => /^\s*Location/.test(r)) && t.includes('Areen phone');
  }));
  await p.evaluate(() => { editor._step = 'rooms'; editor._render(); });
  // modes in the editor (Panels → Modes): picked there, written to the card's own `modes`, a mode's icon kept
  await p.evaluate(() => { editor._step = 'panels'; editor._render(); });
  check('the editor lists the mode buttons', await p.evaluate(() => [...editor.querySelectorAll('ha-form input[name=modes]')].some(i => i.value === 'input_boolean.guests,input_boolean.motion_stop,scene.good_night')));
  await p.evaluate(() => { const i = [...editor.querySelectorAll('ha-form input[name=modes]')][0]; i.value = 'input_boolean.motion_stop,scene.good_night'; i.dispatchEvent(new Event('change')); });
  check('…removing one keeps the others as they were', await p.evaluate(() => JSON.stringify(editor._config.modes) === '[{"entity":"input_boolean.motion_stop","icon":"mdi:motion-sensor-off"},"scene.good_night"]'));
  await p.waitForTimeout(1500);
  check('…and the card follows', await p.evaluate(() => card.shadowRoot.querySelectorAll('#modes .tile').length === 2));
  await p.evaluate(() => { editor._step = 'rooms'; editor._render(); });
  // gate sensors in the editor: a picker per gate, with the Frigate sensor suggested by name
  await p.evaluate(() => { editor._config.panels = { ...editor._config.panels, security: { entrances: ['switch.gate_relay'] } }; editor._step = 'panels'; editor._render(); });
  check('each gate gets open / closed sensor pickers, with suggestions', await p.evaluate(() => !!editor.querySelector('ha-form input[name=sensor]') && !!editor.querySelector('ha-form input[name=sensor_2]') && !!editor.querySelector('[data-sg="sensor.gate_cam_gate_state"]')));
  await p.evaluate(() => editor.querySelector('[data-sg="sensor.gate_cam_gate_state"]').click());
  check('…a suggestion sets the sensor', await p.evaluate(() => JSON.stringify(editor._config.panels.security.entrances) === '[{"entity":"switch.gate_relay","sensor":"sensor.gate_cam_gate_state"}]'));
  await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=sensor_2]'); i.value = 'binary_sensor.gate'; i.dispatchEvent(new Event('change')); });
  check('…and a second one as a backup', await p.evaluate(() => JSON.stringify(editor._config.panels.security.entrances[0].sensor) === '["sensor.gate_cam_gate_state","binary_sensor.gate"]'));
  // a text sensor (Frigate's state classification): the words it uses for open and closed
  check('…a text sensor brings fields for its open / closed words', await p.evaluate(() => !!editor.querySelector('ha-form input[name=open_states]') && !!editor.querySelector('ha-form input[name=closed_states]')));
  await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=open_states]'); i.value = 'gate_up, up ,'; i.dispatchEvent(new Event('change'));
    const c = editor.querySelector('ha-form input[name=closed_states]'); c.value = 'gate_down'; c.dispatchEvent(new Event('change')); });
  check('…stored as lists, with the sensors kept', await p.evaluate(() => { const e = editor._config.panels.security.entrances[0]; return JSON.stringify([e.open_states, e.closed_states, e.sensor]) === '[["gate_up","up"],["gate_down"],["sensor.gate_cam_gate_state","binary_sensor.gate"]]'; }));
  await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=open_states]'); i.value = ''; i.dispatchEvent(new Event('change')); });
  check('…clearing the words removes them', await p.evaluate(() => !('open_states' in editor._config.panels.security.entrances[0]) && 'closed_states' in editor._config.panels.security.entrances[0]));
  await p.evaluate(() => { editor._config.panels.security.entrances = [{ entity: 'switch.gate_relay', sensor: 'binary_sensor.gate' }]; editor._render(); });
  check('…no word fields with only a contact sensor', await p.evaluate(() => !editor.querySelector('ha-form input[name=open_states]')));
  // a car: the exact state of its sensor that means parked (only once a sensor is linked)
  await p.evaluate(() => { editor._step = 'rooms'; const r = editor._config.house.rooms[0]; r.furniture = [...(r.furniture || []), { type: 'car', x: 2, z: 2 }];
    editor._sel = 0; editor._mode = 'furniture'; editor._fsel = r.furniture.length - 1; editor._render(); });
  check('a car with no sensor has no parked state field', await p.evaluate(() => !editor.querySelector('ha-form input[name=parked_state]')));
  await p.evaluate(() => { const i = [...editor.querySelectorAll('ha-form input[name=entities]')].pop(); i.value = 'sensor.gate_cam_gate_state'; i.dispatchEvent(new Event('change')); });
  await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=parked_state]'); i.value = ' In bay '; i.dispatchEvent(new Event('change')); });
  check('…once linked, the state that means parked is stored', await p.evaluate(() => { const r = editor._config.house.rooms[0]; return r.furniture[r.furniture.length - 1].parked_state === 'In bay'; }));
  await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=parked_state]'); i.value = ''; i.dispatchEvent(new Event('change')); });
  check('…and cleared again', await p.evaluate(() => { const r = editor._config.house.rooms[0], f = r.furniture[r.furniture.length - 1]; return !('parked_state' in f) && f.entity === 'sensor.gate_cam_gate_state'; }));
  await p.evaluate(() => { const r = editor._config.house.rooms[0]; r.furniture.pop(); if (!r.furniture.length) delete r.furniture; editor._fsel = null; editor._mode = 'shape'; editor._emit(); editor._step = 'panels'; editor._render(); });
  await p.evaluate(() => { editor._step = 'rooms'; editor._render(); });
  // irrigation in the editor: valves are picked there, a zone's name and duration stay
  await p.evaluate(() => { editor._step = 'panels'; editor._render(); });
  check('the irrigation panel in the editor has a valves field', await p.evaluate(() => [...editor.querySelectorAll('ha-form input[name=zones]')].some(i => i.value === 'valve.garden,switch.drip_zone')));
  await p.evaluate(() => { const i = [...editor.querySelectorAll('ha-form input[name=zones]')][0]; i.value = 'valve.garden,switch.drip_zone,switch.well_pump'; i.dispatchEvent(new Event('change')); });
  check('adding a valve keeps the other zones as they were', await p.evaluate(() => JSON.stringify(editor._config.panels.irrigation.zones) === '[{"entity":"valve.garden","name":"Front lawn","duration":"sensor.water_flow"},"switch.drip_zone","switch.well_pump"]'));
  await p.waitForTimeout(1500);
  check('the card shows the added valve', await p.evaluate(() => { card._setTab('water'); return card.shadowRoot.querySelectorAll('#irrigation .valve').length === 3; }));
  await p.evaluate(() => { card._setTab('home'); editor._step = 'rooms'; editor._render(); });
  // options that used to be YAML only: a zone's name and watering time, a lock's kind, a gate's name and kind,
  // the Energy card's extra rows and left-out meters, and the card's language
  await p.evaluate(() => { editor._step = 'panels'; editor._render(); });
  await p.evaluate(() => { const r = [...editor.querySelectorAll('ha-form input[name=duration]')]; r[1].value = 'number.drip_time'; r[1].dispatchEvent(new Event('change')); });
  check('a zone gets a watering time in the editor, and the others stay', await p.evaluate(() => JSON.stringify(editor._config.panels.irrigation.zones) === '[{"entity":"valve.garden","name":"Front lawn","duration":"sensor.water_flow"},{"entity":"switch.drip_zone","duration":"number.drip_time"},"switch.well_pump"]'));
  await p.evaluate(() => { const r = [...editor.querySelectorAll('ha-form input[name=duration]')]; r[1].value = ''; r[1].dispatchEvent(new Event('change')); });
  check('…clearing it gives back the plain ID', await p.evaluate(() => editor._config.panels.irrigation.zones[1] === 'switch.drip_zone'));
  await p.evaluate(() => { editor._config.panels = { ...editor._config.panels, security: { locks: [{ entity: 'lock.front_door', name: 'Front' }], entrances: ['switch.gate_relay'] } }; editor._render(); });
  check('the security form shows locks written with a name as plain IDs', await p.evaluate(() => [...editor.querySelectorAll('ha-form input[name=locks]')].some(i => i.value === 'lock.front_door')));
  await p.evaluate(() => { const i = editor.querySelector('ha-form [name=kind]'); i.value = 'safe'; i.dispatchEvent(new Event('change')); });
  check('…a lock gets a kind, and keeps its name', await p.evaluate(() => JSON.stringify(editor._config.panels.security.locks) === '[{"entity":"lock.front_door","name":"Front","kind":"safe"}]'));
  await p.evaluate(() => { const i = [...editor.querySelectorAll('ha-form input[name=locks]')][0]; i.value = 'lock.front_door,lock.back_door'; i.dispatchEvent(new Event('change')); });
  check('…adding a lock keeps the first one as it was', await p.evaluate(() => JSON.stringify(editor._config.panels.security.locks) === '[{"entity":"lock.front_door","name":"Front","kind":"safe"},"lock.back_door"]'));
  await p.evaluate(() => { editor._render(); const S = editor.querySelector('section.sh-tg[data-tab=security]'), k = [...S.querySelectorAll('ha-form [name=kind]')]; const n = [...S.querySelectorAll('ha-form input[name=name]')];
    k[2].value = 'garage'; k[2].dispatchEvent(new Event('change')); n[2].value = 'Back garage'; n[2].dispatchEvent(new Event('change')); });
  await p.evaluate(() => { const i = editor.querySelector('section.sh-tg[data-tab=security] ha-form input[name=sensor]'); i.value = 'binary_sensor.gate'; i.dispatchEvent(new Event('change')); });
  check('a gate gets a name and a kind, kept when its sensor is picked after', await p.evaluate(() => JSON.stringify(editor._config.panels.security.entrances) === '[{"entity":"switch.gate_relay","kind":"garage","name":"Back garage","sensor":"binary_sensor.gate"}]'));
  await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=extra]'); i.value = 'sensor.water_flow'; i.dispatchEvent(new Event('change'));
    const x = editor.querySelector('ha-form input[name=exclude]'); x.value = 'sensor.ev_power'; x.dispatchEvent(new Event('change')); });
  check('the Energy panel takes extra rows and meters to leave out', await p.evaluate(() => JSON.stringify(editor._config.panels.energy?.extra) === '["sensor.water_flow"]' && JSON.stringify(editor._config.panels.energy?.exclude) === '["sensor.ev_power"]'));
  await p.evaluate(() => { delete editor._config.panels.energy.extra; delete editor._config.panels.energy.exclude; if (!Object.keys(editor._config.panels.energy).length) delete editor._config.panels.energy; editor._emit(); editor._step = 'look'; editor._render(); });
  await p.evaluate(() => editor.querySelector('[data-seg=language] [data-v=ar]').click());
  check('Look → Language sets the card\'s language, and the editor follows', await p.evaluate(() => editor._config.language === 'ar' && editor.textContent.includes('داكن')));
  await p.evaluate(() => editor.querySelector('[data-seg=language] [data-v=""]').click());
  check('…and back to Home Assistant\'s language', await p.evaluate(() => !('language' in editor._config) && !editor.textContent.includes('داكن')));
  await p.evaluate(() => { editor._step = 'rooms'; editor._render(); });
  // turning furniture: the robot vacuum, a cabinet at its default size, stairs (they climb the other way); round pieces have no Turn
  check('Turn works for every piece that has a front or a long side', await p.evaluate(async () => {
    const r = editor._config.house.rooms[0]; r.furniture = [{ type: 'vacuum', x: 5, z: 4 }, { type: 'box', x: 1, z: 1 }, { type: 'stairs', x: 3, z: 2, w: 2, d: 1, axis: 'x' }, { type: 'table', x: 2, z: 3 }, { type: 'plant', x: 4, z: 4 }];
    editor._sel = 0; editor._mode = 'furniture'; const out = [];
    for (let i = 0; i < 5; i++) { editor._fsel = i; editor._render(); const b = editor.querySelector('[data-turn]'); if (!b) { out.push('no turn'); continue; } b.click(); out.push(JSON.stringify(editor._config.house.rooms[0].furniture[i])); }
    return out;
  }).then(o => { const ok = o[0].includes('"facing":"w"') && o[1].includes('"w":0.5') && o[2].includes('"axis":"z"') && o[2].includes('"w":1') && o[2].includes('"d":2') && o[3].includes('"w":0.8') && o[3].includes('"d":1.2') && o[4] === 'no turn'; if (!ok) console.log('      got', o); return ok; }));
  await p.waitForTimeout(1500);
  check('…the robot vacuum sits beside its dock on the side it faces', await p.evaluate(() => { const v = card._three.vacuums[0]; return !!v; }));
  check('Turn: stairs climb east, south, west, north and back to east (reverse from the second turn); written from their top end, they turn the same way', await p.evaluate(() => {
    const r = editor._config.house.rooms[0], seq = start => { r.furniture = [start]; editor._sel = 0; editor._mode = 'furniture'; editor._fsel = 0; const out = [];
      for (let i = 0; i < 4; i++) { editor._render(); editor.querySelector('[data-turn]').click(); const f = editor._config.house.rooms[0].furniture[0]; out.push(f.axis + (f.reverse ? 'r' : '')); }
      return out.join(','); };
    const a = seq({ type: 'stairs', x: 3, z: 2, w: 2, d: 1, axis: 'x' }), b = seq({ type: 'stairs', from: [4, 2], to: [2, 1], axis: 'x' });
    if (a !== 'z,xr,zr,x' || b !== 'zr,x,z,xr') console.log('      got', a, b);
    return a === 'z,xr,zr,x' && b === 'zr,x,z,xr';
  }));
  await p.evaluate(() => { editor._mode = 'shape'; editor._fsel = null; editor._render(); });
  // resizing a turned sofa: only the side dragged changes, the other keeps its exact size
  check('editor: a toilet put near the bottom wall turns to face into the room and sits flat against it', await p.evaluate(() => { const r = editor._config.house.rooms[0]; r.furniture = []; editor._addPiece(0, 'toilet', 3, 4.8); const f = r.furniture[0]; return f.facing === 'n' && Math.abs(f.z + f.d / 2 - (5 - 0.06)) < 0.011 && f.d === 0.65; }));
  check('editor: an AC with no entity picked still has the "show a badge" switch', await p.evaluate(() => { const r = editor._config.house.rooms[0]; r.furniture = [{ type: 'ac', x: 3, z: 0.2, facing: 's' }]; editor._sel = 0; editor._mode = 'furniture'; editor._fsel = 0; editor._render(); return [...editor.querySelectorAll('ha-form')].some(f => JSON.stringify(f.schema).includes('"badge"')); }));
  await p.evaluate(() => { const r = editor._config.house.rooms[0]; r.furniture = [{ type: 'sofa', x: 3, z: 2.5, w: 2, d: 0.9, back: 'n' }]; editor._sel = 0; editor._mode = 'furniture'; editor._fsel = 0; editor._render(); editor.querySelector('[data-turn]').click(); });
  const hd = await p.evaluate(() => editor._handles()[0]);
  await drag(hd, [hd[0] + 0.08, hd[1] + 1]);
  check('resizing a turned sofa keeps its width (0.9 m) and changes only its length', await p.evaluate(() => { const f = editor._config.house.rooms[0].furniture[0]; return f.w === 0.9 && f.d === 3; }));
  // a counter dropped near a wall is pulled flat against it (the grid alone left a gap)
  await p.evaluate(() => { const r = editor._config.house.rooms[0]; r.furniture = [{ type: 'block', from: [1, 3], to: [3, 3.6], h: 0.9 }]; editor._sel = 0; editor._mode = 'furniture'; editor._fsel = 0; editor._render(); });
  await drag([2, 3.3], [2, 4.3]);
  check('a counter dragged near a wall goes flat against it', await p.evaluate(() => { const f = editor._config.house.rooms[0].furniture[0]; return Math.abs(Math.max(f.from[1], f.to[1]) - 4.94) < 1e-6 && Math.abs(Math.abs(f.to[1] - f.from[1]) - 0.6) < 1e-6; }));
  await drag([2, 4.6], [2, 2.6]);
  check('…and away from walls it just follows the grid', await p.evaluate(() => { const f = editor._config.house.rooms[0].furniture[0]; return Math.abs(Math.min(f.from[1], f.to[1]) - 2.34) < 1e-6; }));
  await p.evaluate(() => { delete editor._config.house.rooms[0].furniture; editor._sel = 0; editor._render(); });
  // a sofa's parts each get a colour: frame and back, seat cushions, pillows
  await p.evaluate(() => { const r = editor._config.house.rooms[0]; r.furniture = [{ type: 'sofa', x: 3, z: 2.5, w: 2, d: 0.9, back: 'n' }]; editor._fsel = 0; editor._render(); });
  check('a sofa has colours for its seat cushions and pillows, showing the 3D defaults', await p.evaluate(() => { const c = editor.querySelector('ha-form input[name=c_cushion]'), pl = editor.querySelector('ha-form input[name=c_pillow]'); return c?.value === '#64748b' && pl?.value === '#e2e8f0'; }));
  await p.evaluate(() => { const i = editor.querySelector('ha-form input[name=c_cushion]'); i.value = '#7c3aed'; i.dispatchEvent(new Event('change')); });
  check('…changing the cushions writes only the cushions', await p.evaluate(() => { const f = editor._config.house.rooms[0].furniture[0]; return f.cushion === '#7c3aed' && f.pillow === undefined; }));
  await p.waitForTimeout(1500);
  check('…and the 3D sofa uses it', await p.evaluate(() => card._model.furniture.find(f => f.type === 'sofa' && f.room === 'living_room')?.cushion === 0x7c3aed));
  // colour codes: typed in, copied from one piece and pasted onto another
  check('the sofa\'s colour codes are listed, the cushions with the new code', await p.evaluate(() => [...editor.querySelectorAll('.sh-cols [data-ci]')].map(i => i.value).join() === ',#7c3aed,#e2e8f0'));
  await p.evaluate(() => { const i = editor.querySelector('.sh-cols [data-ci="0"]'); i.value = 'E2725B'; i.dispatchEvent(new Event('change')); });
  check('…a typed code (no #, capitals) sets the main colour', await p.evaluate(() => editor._config.house.rooms[0].furniture[0].color === '#e2725b'));
  await p.evaluate(() => { const i = editor.querySelector('.sh-cols [data-ci="0"]'); i.value = 'nope'; i.dispatchEvent(new Event('change')); });
  check('…a bad code is refused and the old one put back', await p.evaluate(() => editor._config.house.rooms[0].furniture[0].color === '#e2725b' && editor.querySelector('.sh-cols [data-ci="0"]').value === '#e2725b'));
  await p.evaluate(() => { const r = editor._config.house.rooms[0]; editor.querySelector('[data-ccopy]').click(); r.furniture.push({ type: 'sofa', x: 3, z: 4, w: 2, d: 0.9, back: 'n' }, { type: 'chair', x: 1, z: 4 }); editor._fsel = 1; editor._render(); editor.querySelector('[data-cpaste]').click(); editor._fsel = 2; editor._render(); editor.querySelector('[data-cpaste]').click(); });
  check('…Copy colours / Paste colours gives another sofa the same colours, and a chair the main one', await p.evaluate(() => { const [, s, c] = editor._config.house.rooms[0].furniture; return s.color === '#e2725b' && s.cushion === '#7c3aed' && s.pillow === '#e2e8f0' && c.color === '#e2725b' && c.seat === undefined; }));
  await p.evaluate(() => { editor._config.house.rooms[0].furniture.splice(1); editor._fsel = 0; editor._emit(); editor._render(); });
  // the same for a counter (written with corners, as the suggested kitchen set writes it) and a counter at its default size
  for (const piece of [{ type: 'block', from: [1, 1], to: [3.5, 1.6], h: 0.9 }, { type: 'block', x: 3, z: 3, w: 2, d: 0.6 }]) {
    await p.evaluate(pc => { const r = editor._config.house.rooms[0]; r.furniture = [pc]; editor._fsel = 0; editor._render(); editor.querySelector('[data-turn]').click(); }, piece);
    const h2 = await p.evaluate(() => editor._handles()[0]);
    await drag(h2, [h2[0] + 0.1, h2[1] + 1]);
    check(`resizing a turned counter keeps its depth (${piece.from ? 'corners' : 'centre and size'})`, await p.evaluate(() => { const f = editor._config.house.rooms[0].furniture[0], b = f.from ? [Math.abs(f.to[0] - f.from[0]), Math.abs(f.to[1] - f.from[1])] : [f.w, f.d]; return Math.abs(b[0] - 0.6) < 1e-6 && b[1] > 2.5; }));
  }
  await p.evaluate(() => { delete editor._config.house.rooms[0].furniture; editor._mode = 'shape'; editor._fsel = null; editor._emit(); editor._render(); });
  // drawing a room's walls corner by corner (straight walls snap to 45°), and rotating a room by any angle
  await p.evaluate(() => { editor._sel = 2; editor._mode = 'shape'; editor._stool = 'draw'; editor._render(); });
  for (const q of [[0, 5], [6, 5], [6, 8.2], [3.1, 9.9], [0, 9.9], [0, 5]]) { await p.mouse.click(...await pt(...q)); await p.waitForTimeout(80); }
  check('drawing walls: tap each corner, back on the first one closes the room (a slanted wall snaps to 45°)', await p.evaluate(() => JSON.stringify(editor._config.house.rooms[2].points) === '[[0,5],[6,5],[6,8],[3.5,10.5],[0,10.5]]' && editor._stool === 'rect'));
  await p.evaluate(() => { editor._sel = 0; editor._stool = 'rect'; editor._render(); editor.querySelector('[data-rotby="15"]').click(); });
  check('rotating a room by 15° (a rectangle becomes free corners, turned around its middle)', await p.evaluate(() => { const P = editor._config.house.rooms[0].points; return P?.length === 4 && Math.abs(P[0][0] - (3 - 3 * Math.cos(Math.PI / 12) + 2.5 * Math.sin(Math.PI / 12))) < 0.02 && !editor._config.house.rooms[0].rects; }));
  await p.evaluate(() => { const i = editor.querySelector('[data-rotdeg]'); i.value = '-15'; i.dispatchEvent(new Event('change')); });
  check('…and back by typing an angle (to the centimetre)', await p.evaluate(() => [[0, 0], [6, 0], [6, 5], [0, 5]].every((q, i) => Math.abs(editor._config.house.rooms[0].points[i][0] - q[0]) <= 0.011 && Math.abs(editor._config.house.rooms[0].points[i][1] - q[1]) <= 0.011)));
  await p.evaluate(() => { const r = editor._config.house.rooms[0]; delete r.points; r.rects = [[0, 0, 6, 5]]; editor._emit(); editor._render(); }); // as it was, for the tests below
  // room shapes: ready-made shapes, corners, bends, separate walls
  await p.evaluate(() => { editor._sel = 1; editor._mode = 'shape'; editor._stool = 'rect'; editor._render(); editor.querySelector('[data-shape=l]').click(); });
  check('a ready-made L shape', await p.evaluate(() => JSON.stringify(editor._config.house.rooms[1].points) === '[[6,0],[10,0],[10,2.5],[8,2.5],[8,5],[6,5]]' && !editor._config.house.rooms[1].rects));
  await drag([10, 2.5], [10.5, 3]);
  check('dragging a corner', await p.evaluate(() => JSON.stringify(editor._config.house.rooms[1].points[2]) === '[10.5,3]'));
  const mh = await p.evaluate(() => editor._midHandles()[0]);
  await drag(mh, [mh[0], mh[1] - 1]);
  check('dragging the middle of an edge bends it', await p.evaluate(() => editor._config.house.rooms[1].points[0][2] === 1));
  await p.evaluate(() => { editor._sel = 0; editor._render(); editor.querySelector('[data-outline]').click(); });
  check('rectangles turn into an outline', await p.evaluate(() => JSON.stringify(editor._config.house.rooms[0].points) === '[[0,0],[6,0],[6,5],[0,5]]'));
  await p.evaluate(() => editor.querySelector('[data-stool=wall]').click());
  const nw = await p.evaluate(() => editor._config.house.extra_walls.length);
  await drag([1, 1.5], [3, 3.5]);
  await p.evaluate(() => { const s = editor.querySelector('[data-wt]'); s.value = 'half'; s.dispatchEvent(new Event('change')); });
  check('drawing a separate wall at an angle and making it a half wall', await p.evaluate(n => { const w = editor._config.house.extra_walls; return w.length === n + 1 && JSON.stringify(w.at(-1)) === '{"from":[1,1.5],"to":[3,3.5],"type":"half"}'; }, nw));
  check('separate walls: listed as buttons (kind and length) to pick a thin fence; a trellis fence has a colour', await p.evaluate(async () => {
    const n = editor._config.house.extra_walls.length, btn = editor.querySelector(`[data-wpick="${n - 1}"]`); if (!btn) return 'no list';
    const s = editor.querySelector('[data-wt]'); s.value = 'trellis'; s.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 30));
    const c = editor.querySelector('[data-wc]'); if (!c) return 'no colour'; c.value = '#336699'; c.dispatchEvent(new Event('change'));
    const w = editor._config.house.extra_walls.at(-1), ok = w.type === 'trellis' && w.color === '#336699' && /Trellis/.test(editor.querySelector(`[data-wpick="${n - 1}"]`)?.textContent || '');
    const s2 = editor.querySelector('[data-wt]'); s2.value = 'half'; s2.dispatchEvent(new Event('change')); delete editor._config.house.extra_walls.at(-1).color; editor._emit(); editor._render();
    return ok || JSON.stringify(w);
  }) === true);
  await p.waitForTimeout(1500);
  check('the card draws the new shapes', await p.evaluate(() => card._model.rooms.find(r => r.id === 'kitchen').poly.length > 8 && card._model.walls.some(w => w[4] === 'half' && w[0] !== w[2] && w[1] !== w[3])));
  { const r = await p.evaluate(async () => {
    editor._step = 'look'; editor._render(); await new Promise(r => setTimeout(r, 30));
    const row = () => editor.querySelector('[data-seg=appearance]'), out = {}, pick = v => row().querySelector(`[data-v="${v}"]`).click();
    out.options = !!row() && [...row().querySelectorAll('[data-v]')].map(b => b.dataset.v).join() === 'dark,light,auto' && row().querySelector('.on').dataset.v === 'dark';
    pick('light');
    await new Promise(r => setTimeout(r, 700)); out.light = editor._config.appearance === 'light' && card.getAttribute('look') === 'light';
    const h = card._hass._raw || card._hass;
    pick('auto'); await new Promise(r => setTimeout(r, 700));
    card.hass = { ...h, themes: { darkMode: true } }; out.autoDark = card.getAttribute('look') === 'dark';
    card.hass = { ...h, themes: { darkMode: false } }; out.autoLight = card.getAttribute('look') === 'light';
    pick('dark'); await new Promise(r => setTimeout(r, 700));
    out.dark = editor._config.appearance === undefined && card.getAttribute('look') === 'dark';
    card.hass = h; editor._step = 'rooms'; editor._render();
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('editor, Look: Appearance dark (default, not saved) / light / auto (follows the Home Assistant theme)', r === true, r); }
  { const r = await p.evaluate(async () => {
    editor._step = 'look'; editor._render(); await new Promise(r => setTimeout(r, 30));
    const row = () => editor.querySelector('[data-seg=theme]'), out = {}, pick = v => row().querySelector(`[data-v="${v}"]`).click();
    const bg = () => getComputedStyle(card.shadowRoot.querySelector('.card')).backgroundColor;
    out.options = !!row() && [...row().querySelectorAll('[data-v]')].map(b => b.dataset.v).join() === 'classic,terracotta,winter,frieren' && row().querySelector('.on').dataset.v === 'classic';
    out.classic = !card.hasAttribute('theme'); const was = bg();
    pick('terracotta'); await new Promise(r => setTimeout(r, 700));
    out.terra = editor._config.theme === 'terracotta' && card.getAttribute('theme') === 'terracotta' && bg() !== was;
    const dark = bg(); card.setConfig({ ...card._config, appearance: 'light' }); await new Promise(r => setTimeout(r, 300));
    out.light = card.getAttribute('look') === 'light' && card.getAttribute('theme') === 'terracotta' && bg() !== dark;
    card.setConfig({ ...card._config, appearance: undefined }); await new Promise(r => setTimeout(r, 300));
    pick('winter'); await new Promise(r => setTimeout(r, 700));
    out.winter = editor._config.theme === 'winter' && card.getAttribute('theme') === 'winter' && bg() !== was && bg() !== dark
      && getComputedStyle(card.shadowRoot.querySelector('.card')).backgroundImage.includes('image/webp'); // the frost in the corners (the artwork)
    card.setConfig({ ...card._config, appearance: 'light' }); await new Promise(r => setTimeout(r, 300));
    out.winterLight = card.hasAttribute('wtone') && card.getAttribute('look') === 'dark' && card.getAttribute('theme') === 'winter'; // white text on a frosted sky: the dark look's styles under it
    card.setConfig({ ...card._config, appearance: undefined }); await new Promise(r => setTimeout(r, 300));
    pick('frieren'); await new Promise(r => setTimeout(r, 700));
    const fz = () => getComputedStyle(card.shadowRoot.querySelector('.card'));
    out.frieren = editor._config.theme === 'frieren' && card.getAttribute('theme') === 'frieren' && card.getAttribute('look') === 'dark'
      && fz().borderImageSource.includes('image/webp') && getComputedStyle(card.shadowRoot.querySelector('.ch h3')).fontFamily.includes('Marcellus'); // the gold frame (the artwork) and the serif titles
    const fdark = bg(); card.setConfig({ ...card._config, appearance: 'light' }); await new Promise(r => setTimeout(r, 300));
    out.frierenLight = card.getAttribute('look') === 'light' && card.getAttribute('theme') === 'frieren' && bg() !== fdark; // parchment cards
    card.setConfig({ ...card._config, appearance: undefined }); await new Promise(r => setTimeout(r, 300));
    pick('classic'); await new Promise(r => setTimeout(r, 700));
    out.back = editor._config.theme === undefined && !card.hasAttribute('theme') && bg() === was;
    editor._step = 'rooms'; editor._render();
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('editor, Look: Theme classic (default, not saved) / terracotta / winter / frieren, in their dark and light versions', r === true, r); }
  { const r = await p.evaluate(async () => {
    editor._step = 'look'; editor._render(); await new Promise(r => setTimeout(r, 30));
    const row = () => editor.querySelector('[data-seg=christmas]'), out = {}, pick = v => row().querySelector(`[data-v="${v}"]`).click();
    const dec = new Date().getMonth() === 11 || (new Date().getMonth() === 0 && new Date().getDate() <= 6);
    out.options = !!row() && [...row().querySelectorAll('[data-v]')].map(b => b.dataset.v).join() === 'season,on,off' && row().querySelector('.on').dataset.v === 'season';
    out.seasonFirst = editor._config.christmas === undefined && card.hasAttribute('xmas') === dec;
    pick('on'); await new Promise(r => setTimeout(r, 700));
    const X = card._three?.xm;
    out.on = editor._config.christmas === true && card.hasAttribute('xmas') && card._three.xmas === true;
    out.house = !!X && X.bulbs.length >= 2 && X.bulbs[0].list.length > 10 && !!X.star && !X.snow && !X.groups.some(g => g.isPoints), out.snowLayer = getComputedStyle(card.shadowRoot.querySelector('.xsnow')).display === 'block';
    out.garland = getComputedStyle(card.shadowRoot.querySelector('.card'), '::before').content !== 'none';
    out.pictures = card.shadowRoot.getElementById('xcss').textContent.includes('data:image/svg+xml') && getComputedStyle(card.shadowRoot.querySelector('.top'), '::after').backgroundImage.startsWith('url(');
    pick('season'); await new Promise(r => setTimeout(r, 700));
    out.season = editor._config.christmas === undefined && card.hasAttribute('xmas') === dec;
    pick('off'); await new Promise(r => setTimeout(r, 700));
    out.off = editor._config.christmas === false && !card.hasAttribute('xmas') && card._three.xmas === false && X.groups.every(g => !g.visible)
      && getComputedStyle(card.shadowRoot.querySelector('.xsnow')).display === 'none';
    editor._step = 'rooms'; editor._render();
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('editor, Look: Christmas decorations in the season (default, not saved) / always / off (saved as false): lights, snow, holly, a garland and a frame on the cards, lights, a tree and snow on the house', r === true, r); }
  check('Christmas decorations: a tip on how to turn them off, the first time only (admins)', await p.evaluate(async () => {
    const h = card._hass, el = () => card.shadowRoot.getElementById('toast'), out = {};
    localStorage.removeItem('sweet-home-xmas-tip'); card.toggleAttribute('xmas', true);
    card._hass = { ...h, user: { ...(h.user || {}), is_admin: false } }; card._xmasTip(); out.notKid = !el().classList.contains('show') && localStorage.getItem('sweet-home-xmas-tip') === null;
    card._hass = { ...h, user: { ...(h.user || {}), is_admin: true } }; card._xmasTip();
    out.first = el().classList.contains('show') && /Look & access → General → Christmas decorations → Off/.test(el().textContent) && localStorage.getItem('sweet-home-xmas-tip') === '1';
    el().className = 'toast'; card._xmasTip(); out.once = !el().classList.contains('show');
    card._hass = h; card._applyLook();
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }) === true);
  check('PC speed: Home Assistant changes in a burst are drawn together (the first at once), room labels without a blur, the 3D view draws at most ~2.4 million pixels', await p.evaluate(async () => {
    const h = card._hass, ids = Object.keys(h.states), u0 = card._update; let n = 0; card._update = function () { n++; return u0.call(this); };
    await new Promise(r => setTimeout(r, 400));
    for (let i = 0; i < 12; i++) { card.hass = { ...h, states: { ...h.states } }; await new Promise(r => setTimeout(r, 15)); }
    const first = n; await new Promise(r => setTimeout(r, 400)); const all = n; card._update = u0; card.hass = h;
    const lbl = card.shadowRoot.querySelector('.lbl'), blur = lbl ? getComputedStyle(lbl).backdropFilter : 'none';
    const S = card._three, vp = S.vp, w = vp.clientWidth, hh = vp.clientHeight, pr = S.renderer.getPixelRatio();
    return first >= 1 && all <= 3 && (!blur || blur === 'none') && w * hh * pr * pr <= 2.4e6 * 1.01 + (pr === 1 ? Infinity : 0) || JSON.stringify({ first, all, blur, w, hh, pr });
  }) === true);
  check('editor, Look: French is one of the languages', await p.evaluate(async () => {
    editor._step = 'look'; editor._render(); await new Promise(r => setTimeout(r, 30));
    const s = editor.querySelector('[data-seg=language]'), ok = !!s && [...s.querySelectorAll('[data-v]')].map(b => b.dataset.v).includes('fr');
    editor._step = 'rooms'; editor._render();
    return ok;
  }));
  check('no page errors (editor)', !p.errors.length, p.errors.join(' | '));
  await p.close();

  console.log('room by room');
  p = await open('?editor=1');
  check('the setup guide offers to add rooms one by one', await p.evaluate(() => !!editor.querySelector('[data-g=wizard]')));
  await p.evaluate(() => editor.querySelector('[data-g=wizard]').click());
  const wizName = () => p.evaluate(() => editor.querySelector('.sh-wiz-name')?.textContent.trim());
  check('…it starts with the first area (by floor, then name)', (await wizName()).startsWith('Balcony'));
  await p.evaluate(() => editor.querySelector('[data-wskip]').click());
  check('…Skip leaves it out and goes to the next', (await wizName()).startsWith('Bedroom') && await p.evaluate(() => !(editor._config.house?.rooms || []).length));
  await p.evaluate(() => { const set = (s, v) => { const i = editor.querySelector(s); i.value = v; i.dispatchEvent(new Event('change')); }; set('[data-ww]', '4'); set('[data-wd]', '3'); editor.querySelector('[data-wadd]').click(); });
  check('…Add puts it on the map with its size (a name-based size to start with)', await p.evaluate(() => JSON.stringify(editor._config.house.rooms[0]) === '{"area":"bedroom","rects":[[0,0,4,3]]}'));
  check('…the next area gets a size that suits its name', await p.evaluate(() => editor._wiz.w === 3.5 && editor._wiz.d === 3 && editor.querySelector('.sh-wiz-name').textContent.startsWith('Kitchen')));
  await p.evaluate(() => { editor.querySelector('[data-wshape=l]').click(); });
  check('…the plan shows where the next room will go (dashed, with its name)', await p.evaluate(() => [...editor.querySelectorAll('.sh-plan path[stroke-dasharray="8 6"]')].length === 1 && [...editor.querySelectorAll('.sh-plan text')].some(t => t.textContent === 'Kitchen')));
  await p.evaluate(() => editor.querySelector('[data-wturn]').click());
  check('…a ready-made shape can be turned before it is added', await p.evaluate(() => editor._wiz.rot === 1 && editor.querySelector('[data-wturn]').textContent.includes('90°')));
  await p.evaluate(() => editor.querySelector('[data-wturn]').click()); await p.evaluate(() => editor.querySelector('[data-wturn]').click()); await p.evaluate(() => editor.querySelector('[data-wturn]').click());
  await p.evaluate(() => { const s = editor.querySelector('[data-wside]'); s.value = 'below'; s.dispatchEvent(new Event('change')); editor.querySelector('[data-wadd]').click(); });
  check('…with a shape, placed below the last room without overlapping', await p.evaluate(() => { const r = editor._config.house.rooms[1]; return r.area === 'kitchen' && r.points?.length === 6 && Math.min(...r.points.map(q => q[1])) === 3; }));
  await p.evaluate(() => editor.querySelector('[data-wcustom]').click());
  await p.evaluate(() => { const i = editor.querySelector('[data-wname]'); i.value = 'Store room'; i.dispatchEvent(new Event('input')); editor.querySelector('[data-wadd]').click(); });
  check('…a room that is no area can be added on the way, then the areas go on', await p.evaluate(() => editor._config.house.rooms[2].name === 'Store room' && !editor._config.house.rooms[2].area && editor.querySelector('.sh-wiz-name').textContent.startsWith('Living Room')));
  await p.evaluate(() => editor.querySelector('[data-wend]').click());
  check('…Finish any time: the rooms added stay, the other areas are left out', await p.evaluate(() => !editor._wiz && editor._config.house.rooms.length === 3 && !!editor.querySelector('[data-wiz]')));
  check('…a French name gets the size that suits it too (Salle de bains: 2.5 × 2 m)', await p.evaluate(() => { const W = { list: [], i: 0, custom: 'Salle de bains' }; editor._wizSize.call({ _wiz: W, _hass: editor._hass }); return W.w === 2.5 && W.d === 2; }));
  check('no page errors (room by room)', !p.errors.length, p.errors.join(' | '));
  await p.close();

  console.log('sweet home 3d');
  p = await open('?config=demo&card=3d&editor=1', { width: 1280, height: 900 });
  { const r = await p.evaluate(async () => {
    const R = card.shadowRoot, $ = id => R.getElementById(id), shown = el => !!el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0, out = {};
    out.solo = card.hasAttribute('solo') && R.querySelector('.app').classList.contains('solo');
    out.only3d = !shown($('tabs')) && !shown(R.querySelector('header.top')) && !shown($('glance')) && !shown(R.querySelector('.foot')) && shown($('viewport'));
    out.height = Math.round($('viewport').getBoundingClientRect().height) === 420;
    out.grid = JSON.stringify(card.getGridOptions()) === '{"columns":12,"rows":8,"min_columns":4,"min_rows":4}' && card.getCardSize() >= 4;
    out.inPop = $('drawer').parentElement === $('rpop') && !$('viewport').querySelector('.drawer');
    card._select('kitchen'); await new Promise(r => setTimeout(r, 50));
    out.opens = $('rpop').classList.contains('open') && shown($('drawer')) && /Kitchen/.test($('drawer').textContent);
    $('drawer').querySelector('.dh, b, span')?.click(); out.staysOpen = card._sel === 'kitchen';
    $('rpop').click(); out.backdrop = card._sel === null && !$('rpop').classList.contains('open');
    card._select('bedroom'); out.again = card._sel === 'bedroom' && /Bedroom/.test($('drawer').textContent);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); out.escape = card._sel === null && !$('rpop').classList.contains('open');
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Sweet Home 3D: only the 3D view (420 px), a room opens as a pop-up that closes beside it or with Escape', r === true, r); }
  { const r = await p.evaluate(async () => {
    const R = card.shadowRoot, out = {};
    card.layout = 'grid'; card.style.cssText = 'display:block;height:300px'; await new Promise(r => setTimeout(r, 50));
    const vh = R.getElementById('viewport').getBoundingClientRect().height, ch = card.getBoundingClientRect().height;
    out.fills = card.getAttribute('layout') === 'grid' && vh > 150 && vh < 300 && Math.abs(R.querySelector('.sh-card').getBoundingClientRect().height - ch) < 2;
    card.layout = undefined; card.style.cssText = '';
    out.steps = [...editor.querySelectorAll('[data-step]')].map(b => b.dataset.step).join() === 'rooms,look';
    editor._step = 'look'; editor._render(); await new Promise(r => setTimeout(r, 30));
    const h = editor.querySelector('ha-form input[name=height]'); out.field = !!h && !editor.querySelector('ha-form select[name=start_tab]');
    h.value = '360'; h.dispatchEvent(new Event('change')); out.saved = editor._config.height === 360;
    await new Promise(r => setTimeout(r, 900)); out.applied = Math.round(R.getElementById('viewport').getBoundingClientRect().height) === 360;
    const h2 = editor.querySelector('ha-form input[name=height]'); h2.value = '0'; h2.dispatchEvent(new Event('change')); out.cleared = editor._config.height === undefined;
    out.listed = window.customCards.some(c => c.type === 'sweet-home-3d-card' && c.name === 'Sweet Home 3D');
    return Object.values(out).every(Boolean) || JSON.stringify({ ...out, vh, ch });
  }); check('Sweet Home 3D: fills its sections-grid size; the editor has Rooms and Look (with a height), no Panels', r === true, r); }
  { const r = await p.evaluate(async () => {
    const R = card.shadowRoot, out = {}, cfg0 = card._config, wait = ms => new Promise(r => setTimeout(r, ms));
    const zoom = async room => { card.setConfig({ ...cfg0, room }); await wait(900); };
    await zoom('Office'); // by name, on the first floor
    out.byName = card._focus === 'office' && card._level === 1 && card._three.level === 1;
    out.noFloors = R.getElementById('lvls').style.display === 'none';
    const B = card._three.rooms.office.box, cx = (B[0] + B[2]) / 2, cz = (B[1] + B[3]) / 2, at = () => Math.hypot(card._three.goal.target.x - cx, card._three.goal.target.z - cz) < 0.01;
    out.framed = at();
    card._select('landing'); out.other = card._sel === 'landing' && !at();
    card._select(null); out.back = at() && card._level === 1;
    card._three.view('top'); out.top = at() && card._three.goal.phi < 0.1; card._three.view('reset'); out.reset = at();
    await zoom('kitchen'); out.byArea = card._focus === 'kitchen' && card._three.level === 0;
    await zoom('nowhere'); out.unknown = card._focus === null && R.getElementById('lvls').style.display !== 'none';
    card.setConfig(cfg0); await wait(900); out.cleared = card._focus === null;
    editor._step = 'look'; editor._render(); await wait(30);
    const sel = editor.querySelector('ha-form select[name=room]'), opts = sel ? [...sel.options].map(o => o.value) : [];
    out.picker = opts[0] === '' && opts.includes('kitchen') && opts.includes('Landing');
    sel.value = 'kitchen'; sel.dispatchEvent(new Event('change')); out.saved = editor._config.room === 'kitchen';
    const sel2 = editor.querySelector('ha-form select[name=room]'); sel2.value = ''; sel2.dispatchEvent(new Event('change')); out.removed = editor._config.room === undefined;
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Sweet Home 3D room zoom: by name or area, on its floor without floor buttons; closing a room, 3D / floor plan come back to it', r === true, r); }
  { const r = await cardModSurvives(p); check('Sweet Home 3D: card-mod styles stay after the card is redrawn', r === true, r); }
  { const r = await p.evaluate(async () => {
    const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms)), out = {}, cs = el => getComputedStyle(el);
    const box = R.querySelector('.sh-card'); out.haCard = box?.localName === 'ha-card' && box.contains(R.getElementById('viewport'));
    // a light theme: white cards, dark text, big corners and a shadow
    const V = { '--card-background-color': 'rgb(255, 255, 255)', '--primary-text-color': 'rgb(33, 33, 33)', '--secondary-text-color': 'rgb(114, 114, 114)', '--divider-color': 'rgb(224, 224, 224)', '--ha-card-border-radius': '18px', '--ha-card-box-shadow': 'rgb(0, 0, 0) 0px 4px 10px 0px' };
    for (const [k, v] of Object.entries(V)) card.style.setProperty(k, v);
    await wait(100);
    out.surface = cs(box).backgroundColor === 'rgb(255, 255, 255)' && cs(box).borderTopLeftRadius === '18px' && cs(box).boxShadow.includes('4px 10px');
    out.text = cs(R.querySelector('.title b')).color === 'rgb(33, 33, 33)' && cs(R.querySelector('.title span')).color === 'rgb(114, 114, 114)';
    out.stagePlain = cs(R.querySelector('.stage')).backgroundColor === 'rgba(0, 0, 0, 0)';
    out.pictureOwn = cs(R.getElementById('legend')).color !== 'rgb(114, 114, 114)'; // the labels on the 3D picture keep their own colours
    card._select('kitchen'); await wait(100);
    const dr = R.getElementById('drawer'); out.popup = cs(dr).backgroundColor === 'rgb(255, 255, 255)' && cs(dr).color === 'rgb(33, 33, 33)';
    card._select(null);
    // a card-mod theme (card-mod-card: ha-card {...}) or card_mod `ha-card` styles reach the card
    const cm = document.createElement('card-mod'); cm.innerHTML = '<style>ha-card{border-radius:30px}</style>'; R.appendChild(cm); await wait(50);
    out.cardModHaCard = cs(box).borderTopLeftRadius === '30px'; cm.remove();
    for (const k of Object.keys(V)) card.style.removeProperty(k);
    await wait(50); out.fallback = cs(box).backgroundColor !== 'rgb(255, 255, 255)'; // the theme gone: not white any more
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Sweet Home 3D: inside an ha-card that follows the theme (light or dark), with a themed pop-up; card-mod ha-card styles apply', r === true, r); }
  check('no page errors (sweet home 3d)', !p.errors.length, p.errors.join(' | '));
  await p.close();

  console.log('french');
  p = await open('?config=demo&lang=fr', { width: 1280, height: 900 });
  check('French text, left to right', await p.evaluate(() => card.shadowRoot.querySelector('.app').dir === 'ltr' && card.shadowRoot.querySelector('#tabs').textContent.includes('Accueil')));
  { const r = await p.evaluate(async () => {
    // every panel, rendered in French: no text the dictionary can translate is left in English
    const { t, setLang } = await import('/src/i18n.js'); setLang('fr');
    const left = new Set(), R = card.shadowRoot;
    for (const tab of ['home', 'security', 'climate', 'energy', 'car', 'water', 'media', 'system']) {
      if (!card._tabOn(tab)) continue;
      card._setTab(tab); await new Promise(r => setTimeout(r, 300));
      const w = document.createTreeWalker(R, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const x = n.textContent.trim();
        if (x && /[A-Za-z]/.test(x) && t(x) !== x && !n.parentElement.closest('.lbl, .sh-h, style')) left.add(x);
      }
    }
    card._setTab('home');
    return !left.size || JSON.stringify([...left]);
  }); check('French: no translatable English text left on any tab', r === true, r); }
  check('no page errors (french)', !p.errors.length, p.errors.join(' | '));
  await p.close();

  console.log('arabic');
  p = await open('?config=demo&lang=ar', { width: 1280, height: 900 });
  check('right-to-left layout and Arabic text', await p.evaluate(() => card.shadowRoot.querySelector('.app').dir === 'rtl' && card.shadowRoot.querySelector('#tabs').textContent.includes('الرئيسية')));
  { const r = await p.evaluate(async () => {
    // every panel, rendered in Arabic: no text the dictionary can translate is left in English
    const { t, setLang } = await import('/src/i18n.js'); setLang('ar');
    const left = new Set(), R = card.shadowRoot;
    for (const tab of ['home', 'security', 'climate', 'energy', 'car', 'water', 'media', 'system']) {
      if (!card._tabOn(tab)) continue;
      card._setTab(tab); await new Promise(r => setTimeout(r, 300));
      const w = document.createTreeWalker(R, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const x = n.textContent.trim();
        if (x && /[A-Za-z]/.test(x) && t(x) !== x && !n.parentElement.closest('.lbl, .sh-h, style')) left.add(x);
      }
    }
    // the Media Server (the demo house has none): rendered on its own
    const h = card._hass._raw || card._hass, add = (id, pl, v) => { h.states[id] = { entity_id: id, state: v, attributes: {} }; h.entities[id] = { entity_id: id, platform: pl }; };
    add('media_player.jellyfin_tv', 'jellyfin', 'idle'); add('sensor.sonarr_shows', 'sonarr', '4'); add('sensor.sonarr_wanted', 'sonarr', '1'); add('calendar.sonarr', 'sonarr', 'off');
    add('sensor.radarr_movies', 'radarr', '9'); add('sensor.qbittorrent_download_speed', 'qbittorrent', '0'); add('sensor.radarr_queue', 'radarr', '1');
    card.hass = { ...h, states: { ...h.states }, entities: { ...h.entities } }; card._rebuild(); await new Promise(r => setTimeout(r, 900));
    card._mcal = { at: Date.now(), items: [] };
    const tpl = document.createElement('template'); tpl.innerHTML = card._rMServer();
    const w2 = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
    for (let n = w2.nextNode(); n; n = w2.nextNode()) { const x = n.textContent.trim().replace(/\s*›$/, ''); if (x && /[A-Za-z]/.test(x) && t(x) !== x) left.add(x); }
    card._setTab('home');
    return !left.size || JSON.stringify([...left]);
  }); check('Arabic: no translatable English text left on any tab', r === true, r); }
  { const r = await p.evaluate(async () => {
    const R = card.shadowRoot, out = {}, main = R.querySelector('main');
    // swiping: in Arabic the next tab is to the left, so a swipe to the right opens it
    const swipe = dx => { const t0 = new Touch({ identifier: 1, target: main, clientX: 400, clientY: 500 }), t1 = new Touch({ identifier: 1, target: main, clientX: 400 + dx, clientY: 505 });
      main.dispatchEvent(new TouchEvent('touchstart', { touches: [t0], changedTouches: [t0], bubbles: true }));
      main.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t1], bubbles: true })); };
    card._setTab('home'); const ids = card._tabList().map(x => x[0]);
    swipe(160); out.rightIsNext = card._tab === ids[1];
    swipe(-160); out.leftIsBack = card._tab === 'home';
    // the greeting joins with an Arabic comma
    const g = R.getElementById('greet').textContent; out.comma = !card.name() || (g.includes('،') && !g.includes(', '));
    // values keep their own direction; option names with a duration or a weekday are in Arabic
    const { t } = await import('/src/i18n.js');
    out.bdi = card.f('sensor.living_room_temperature', 1).startsWith('<bdi>');
    { const c = await import('/src/core.js'), i18n = await import('/src/i18n.js'); i18n.setLang('ar'); const ago15 = new Date(Date.now() - 900e3).toISOString();
      out.times = c.agoShort(ago15) === '15 دقيقة' && c.ago(ago15).includes('15') && !/min|ago/.test(c.ago(ago15)); } // "15 min" in Arabic (Intl)
    { const cs = getComputedStyle(R.getElementById('time')); out.clockRoom = parseFloat(cs.paddingBottom) > 0 && parseFloat(cs.marginBottom) < 0; } // room under the line for "ص" (the gradient only paints inside the box)
    { const c = await import('/src/core.js'); out.when = /نوفمبر/.test(c.whenText('27 Nov at 4:00 AM') || '') && c.whenText('Friday') === null; } // sensor dates written again in Arabic
    out.sheetRtl = R.getElementById('sheet').dir === 'rtl' && R.getElementById('toast').dir === 'rtl'; // the pop-up sheets are right to left too
    // option names stay as the entity has them ("2 hours"), in their own order (<bdi>): not translated
    out.words = t('2 hours') === '2 hours' && t('Friday') === 'الجمعة' && card.pickChip !== undefined;
    // the lock tiles' state is translated
    card._setTab('security'); await new Promise(r => setTimeout(r, 300));
    out.locks = ![...R.querySelectorAll('#security .lock span')].some(sp => /^(locked|unlocked)$/i.test(sp.textContent.trim()));
    card._setTab('home');
    return Object.values(out).every(Boolean) || JSON.stringify(out);
  }); check('Arabic: swipe right for the next tab, Arabic comma, values and option names keep their own direction, weekdays / lock states translated', r === true, r); }
  { const vs = p.viewportSize(); await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300);
    const r = await p.evaluate(async () => {
      const R = card.shadowRoot, main = R.querySelector('main'), out = {}, ids = card._tabList().map(x => x[0]);
      const mt = () => parseFloat(getComputedStyle(main).scrollMarginTop) || 0, wait = ms => new Promise(r => setTimeout(r, ms));
      card._setTab('home'); await wait(200);
      // tapping a later tab in the bar, scrolled far down: it slides in like a swipe and the page goes back to the top of its cards
      window.scrollTo(0, document.documentElement.scrollHeight); await wait(100);
      out.scrolled = main.getBoundingClientRect().top < mt() - 50;
      R.querySelector(`#tabs .tb[data-tab="${ids[2]}"]`).click(); await wait(600);
      out.tab = card._tab === ids[2];
      out.slide = R.querySelector(`.tab[data-tab="${ids[2]}"]`)?.classList.contains('from-next');
      out.top = Math.abs(main.getBoundingClientRect().top - mt()) < 3 || main.getBoundingClientRect().top >= mt() - 1;
      // an earlier tab slides in from the other side
      window.scrollTo(0, document.documentElement.scrollHeight); await wait(100);
      R.querySelector(`#tabs .tb[data-tab="${ids[1]}"]`).click(); await wait(600);
      out.back = card._tab === ids[1] && R.querySelector(`.tab[data-tab="${ids[1]}"]`)?.classList.contains('from-prev') && main.getBoundingClientRect().top >= mt() - 1;
      // the open tab tapped again: just back to the top
      window.scrollTo(0, document.documentElement.scrollHeight); await wait(100);
      R.querySelector(`#tabs .tb[data-tab="${ids[1]}"]`).click(); await wait(600);
      out.same = card._tab === ids[1] && main.getBoundingClientRect().top >= mt() - 1;
      card._setTab('home');
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    });
    await p.setViewportSize(vs); await p.waitForTimeout(200);
    check('tab bar: tapping a tab slides it in like a swipe and goes back to the top of its cards', r === true, r); }
  { const vs = p.viewportSize(); await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300);
    const r = await p.evaluate(async () => {
      card._setTab('home'); card._select('living_room'); await new Promise(r => setTimeout(r, 600));
      const R = card.shadowRoot, d = R.getElementById('drawer').getBoundingClientRect(), v = R.getElementById('viewport').getBoundingClientRect();
      const sl = R.querySelector('#drawer .sl'), out = {};
      out.fullWidth = Math.abs((d.left - v.left) - (v.right - d.right)) < 2 && d.width > v.width - 24; // phones: the room panel spans the view, centred, in Arabic too
      out.fill = !sl || getComputedStyle(sl).backgroundImage.includes('270deg'); // the slider fill starts on the right, with its thumb
      // room_backdrop (default on): the 3D view behind is blurred and a tap on it closes the room
      const bk = R.getElementById('rback'); out.backdrop = !!bk && getComputedStyle(bk).visibility === 'visible' && getComputedStyle(bk).backdropFilter.includes('blur');
      bk?.click(); await new Promise(r => setTimeout(r, 300)); out.tapCloses = !card._sel && !R.getElementById('drawer').classList.contains('open');
      // off: no backdrop (a tap on the 3D view picks another room, as before)
      card.setConfig({ ...card._config, room_backdrop: false }); card._rebuild?.(); await new Promise(r => setTimeout(r, 600));
      out.offNoBackdrop = !card.shadowRoot.getElementById('rback');
      card.setConfig({ ...card._config, room_backdrop: undefined }); card._rebuild?.(); await new Promise(r => setTimeout(r, 600));
      card._select('living_room'); await new Promise(r => setTimeout(r, 400));
      card._select(null);
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); await p.setViewportSize(vs);
    check('Arabic on a phone: the room panel is full width and centred, slider fill from the right', r === true, r); }
  { const r = await p.evaluate(async () => {
      // an update being installed: a bar and its percentage (HA's update_percentage); without one, a moving bar
      const h = card._hass._raw || card._hass, base = { state: 'on', last_changed: new Date().toISOString(), attributes: { friendly_name: 'Home Assistant Core Update', title: 'Home Assistant Core', supported_features: 1, installed_version: '2026.11.1', latest_version: '2026.11.2' } };
      const put = attrs => { card.hass = { ...h, states: { ...h.states, 'update.home_assistant_core_update': { ...base, entity_id: 'update.home_assistant_core_update', attributes: { ...base.attributes, ...attrs } } } }; };
      card._setTab('system'); put({ in_progress: true, update_percentage: 42 }); card._rerender('alerts'); await new Promise(r => setTimeout(r, 300));
      const row = () => card.shadowRoot.querySelector('[data-id="update.home_assistant_core_update"]');
      const out = {}; out.pct = row()?.querySelector('.uppct')?.textContent.includes('42%') && row()?.querySelector('.upbar>i')?.style.width === '42%';
      put({ in_progress: true, update_percentage: null }); card._rerender('alerts'); await new Promise(r => setTimeout(r, 300));
      out.ind = !!row()?.querySelector('.upbar.ind') && !row()?.querySelector('.uppct');
      // a battery dropping low: the System tab's counter follows within a second (not on the 30 s refresh)
      card.hass = h; card._rerender('alerts', 'tabs'); card._setTab('home'); await new Promise(r => setTimeout(r, 1300));
      const badge = () => Number(card.shadowRoot.querySelector('.tb[data-tab="system"] .bdg, [data-tab="system"] .badge')?.textContent || 0);
      const n0 = card._alertCount ?? 0;
      card.hass = { ...h, states: { ...h.states, 'sensor.x_test_battery': { entity_id: 'sensor.x_test_battery', state: '5', last_changed: new Date().toISOString(), attributes: { device_class: 'battery', unit_of_measurement: '%', friendly_name: 'Test Battery' } } } };
      await new Promise(r => setTimeout(r, 300)); card.hass = { ...card._hass._raw || card._hass, states: { ...(card._hass._raw || card._hass).states, 'sensor.x_test_battery': { entity_id: 'sensor.x_test_battery', state: '4', last_changed: new Date().toISOString(), attributes: { device_class: 'battery', unit_of_measurement: '%', friendly_name: 'Test Battery' } } } };
      await new Promise(r => setTimeout(r, 1400));
      out.fast = card._alertCount === n0 + 1;
      card.hass = h; await new Promise(r => setTimeout(r, 1300));
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('an update being installed shows a bar and its percentage (a moving bar without one)', r === true, r); }
  { const r = await p.evaluate(async () => {
      // a Shelly offline: its channels (sub-devices: via_device_id, same integration entry, its identifier plus a suffix)
      // go into the Shelly's row, not a row each, also when only the channels are listed; a lamp behind a hub (an
      // identifier of its own) keeps its row while the hub is fine. The Online / Offline timeline groups them the same way.
      const h = card._hass._raw || card._hass, now = new Date().toISOString(), out = {};
      const st = (id, n) => ({ entity_id: id, state: 'unavailable', last_changed: now, attributes: { friendly_name: n } });
      const S = { 'switch.shc_cloud': st('switch.shc_cloud', 'Shelly Corridor Cloud'), 'switch.shc_heat': st('switch.shc_heat', 'Shelly Corridor Overheating'),
        'light.shc_ch1': st('light.shc_ch1', 'Channel 1'), 'light.shc_ch2': st('light.shc_ch2', 'Channel 2'), 'light.hub_lamp': st('light.hub_lamp', 'Desk Lamp'),
        'light.sh2_ch1': st('light.sh2_ch1', 'Channel 1'), 'light.sh2_ch2': st('light.sh2_ch2', 'Channel 2') };
      const En = { 'switch.shc_cloud': 'shc', 'switch.shc_heat': 'shc', 'light.shc_ch1': 'shc1', 'light.shc_ch2': 'shc2', 'light.hub_lamp': 'lamp', 'light.sh2_ch1': 'sh2c1', 'light.sh2_ch2': 'sh2c2' };
      const ents = Object.fromEntries(Object.entries(En).map(([e, d]) => [e, { entity_id: e, device_id: d, platform: d === 'lamp' ? 'hue' : 'shelly' }]));
      const D = { shc: { id: 'shc', name: 'Shelly Corridor', config_entries: ['e1'], identifiers: [['shelly', 'aabbcc']] },
        shc1: { id: 'shc1', name: 'Channel 1', via_device_id: 'shc', config_entries: ['e1'], identifiers: [['shelly', 'aabbcc-light:0']] },
        shc2: { id: 'shc2', name: 'Channel 2', via_device_id: 'shc', config_entries: ['e1'], identifiers: [['shelly', 'aabbcc-light:1']] },
        sh2: { id: 'sh2', name: 'Shelly Kitchen', config_entries: ['e3'], identifiers: [['shelly', 'ddeeff']] },
        // newer Home Assistant: a child device, linked by parent_device_id only (via_device_id empty)
        sh2c1: { id: 'sh2c1', name: 'Channel 1', via_device_id: null, parent_device_id: 'sh2', config_entries: ['e3'], connections: [], identifiers: [['shelly', 'ddeeff-switch:0']] },
        sh2c2: { id: 'sh2c2', name: 'Channel 2', via_device_id: null, parent_device_id: 'sh2', config_entries: ['e3'], connections: [], identifiers: [['shelly', 'ddeeff-switch:1']] },
        hub: { id: 'hub', name: 'Hub', config_entries: ['e2'], identifiers: [['hue', 'hub1']] }, lamp: { id: 'lamp', name: 'Desk Lamp', via_device_id: 'hub', config_entries: ['e2'], identifiers: [['hue', 'lamp7']] } };
      card._setTab('system'); card.hass = { ...h, states: { ...h.states, ...S }, entities: { ...h.entities, ...ents }, devices: { ...(h.devices || {}), ...D } }; card._rerender('alerts'); await new Promise(r => setTimeout(r, 300));
      const rows = [...card.shadowRoot.querySelectorAll('#alerts .mrow')].map(x => x.textContent);
      const sh = rows.filter(t => t.includes('Shelly Corridor'));
      out.one = sh.length === 1 && /4/.test(sh[0]) && !rows.some(t => /^\s*Channel/.test(t));
      out.lamp = rows.some(t => t.includes('Desk Lamp'));
      out.lead = !!card.shadowRoot.querySelector('#alerts .mrow[data-id="switch.shc_cloud"]');
      // only a channel of the kitchen Shelly is listed: still named after the Shelly, and its eye hides the Shelly
      out.kitchen = rows.filter(t => t.includes('Shelly Kitchen')).length === 1 && rows.some(t => t.includes('Shelly Kitchen') && t.includes('Channel 1, Channel 2'));
      const ed = card._editing; card._editing = true; card._rerender('alerts');
      out.hideMain = card.shadowRoot.querySelector('#alerts [data-act=exclude][data-id="light.sh2_ch1"]')?.dataset.dev === 'sh2'; card._editing = ed; card._rerender('alerts');
      const tg = card._tlGroups().map(g => g.key);
      out.timeline = tg.includes('shc') && !tg.includes('shc1') && !tg.includes('shc2') && tg.includes('sh2') && !tg.includes('sh2c1') && !tg.includes('sh2c2') && tg.includes('lamp') && !tg.includes('hub');
      card.hass = h; card._rerender('alerts'); await new Promise(r => setTimeout(r, 300));
      return Object.values(out).every(Boolean) || JSON.stringify({ ...out, rows, tg });
    }); check('Needs Attention and the timeline: a device’s channels (sub-devices) go into its row, a lamp behind a hub keeps its own', r === true, r); }
  { const r = await p.evaluate(async () => {
      // tapping an update row: a popup with the changelog (update/release_notes, Markdown drawn safely) and an Update
      // button; tapped, it calls update.install and shows a progress bar, then the percentage HA reports
      const h = card._hass._raw || card._hass, id = 'update.x_test_update', calls = [];
      const base = { state: 'on', last_changed: new Date().toISOString(), attributes: { friendly_name: 'X Test Update', title: 'X Test', supported_features: 1 | 4 | 16, installed_version: '1.0.0', latest_version: '1.1.0', release_url: 'https://example.com/r' } };
      const hass = attrs => ({ ...h, states: { ...h.states, [id]: { ...base, entity_id: id, attributes: { ...base.attributes, ...attrs } } },
        callWS: async m => m.type === 'update/release_notes' ? '## What is new\n- **Faster** start\n- <img src=x onerror=alert(1)>Fix\n[docs](https://example.com)' : h.callWS(m),
      });
      const origS = card._callNow; card._callNow = async (d, sv, data) => { calls.push([d, sv, data]); return true; };
      card._setTab('system'); card.hass = hass({}); card._rerender('alerts'); await new Promise(r => setTimeout(r, 300));
      card.shadowRoot.querySelector(`.acard [data-kind="upd:${id}"]`)?.click(); await new Promise(r => setTimeout(r, 300));
      const sh = () => card.shadowRoot.querySelector('#sheet .sheet'), out = {};
      out.open = card._info === 'upd:' + id && !!sh()?.querySelector('.upgo');
      out.notes = !!sh()?.querySelector('.upnotes h4') && sh().querySelectorAll('.upnotes li').length === 2 && !sh().querySelector('.upnotes img') && !!sh().querySelector('.upnotes a[href="https://example.com"]');
      // newer Home Assistant answers { release_notes, messages }: the notes drawn (not "[object Object]"), the notices above them
      card._closeSheet(); card._updS = {};
      card.hass = { ...hass({ latest_version: '1.2.0' }), callWS: async m => m.type === 'update/release_notes' ? { release_notes: '## v1.2.0\n- Fix', messages: [{ severity: 'warning', message: 'Needs <b>firmware</b> 25.1' }] } : h.callWS(m) };
      card.shadowRoot.querySelector(`.acard [data-kind="upd:${id}"]`)?.click(); await new Promise(r => setTimeout(r, 300));
      out.obj = sh()?.querySelector('.upnotes h4')?.textContent === 'v1.2.0' && !sh().textContent.includes('[object Object]')
        && sh().querySelector('.upmsg.warn span')?.textContent === 'Needs <b>firmware</b> 25.1';
      card._closeSheet(); card._updS = {}; card.hass = hass({});
      card.shadowRoot.querySelector(`.acard [data-kind="upd:${id}"]`)?.click(); await new Promise(r => setTimeout(r, 300));
      sh().querySelector('.upgo').click(); await new Promise(r => setTimeout(r, 200));
      out.call = calls.some(c => c[0] === 'update' && c[1] === 'install' && c[2].entity_id === id);
      out.starting = !!sh()?.querySelector('.upprog .upbar.ind') && !sh()?.querySelector('.upgo');
      card.hass = hass({ in_progress: true, update_percentage: 63 }); await new Promise(r => setTimeout(r, 300));
      out.pct = sh()?.querySelector('.upprog b')?.textContent.includes('63%') && sh()?.querySelector('.upprog .upbar>i')?.style.width === '63%';
      card.hass = { ...hass({ installed_version: '1.1.0', in_progress: false }), states: { ...hass({}).states, [id]: { ...base, entity_id: id, state: 'off', attributes: { ...base.attributes, installed_version: '1.1.0', in_progress: false } } } }; await new Promise(r => setTimeout(r, 300));
      out.done = !!sh()?.querySelector('.upprog.ok');
      card._closeSheet(); card._callNow = origS; card.hass = h; await new Promise(r => setTimeout(r, 300));
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('an update row opens a popup: changelog, Update button, then a progress bar', r === true, r); }
  { const r = await p.evaluate(async () => {
      // Online / Offline timeline: history → offline on the left, back online on the right; tapping one follows that device
      const h = card._hass._raw || card._hass, ids = card._tlEnts(), out = {};
      if (ids.length < 2) return 'not enough watched entities: ' + ids.length;
      const [a, b] = ids, now = Date.now(), s = ms => (now - ms) / 1000, sec = card._sections.find(x => x.el.id === 'devlog');
      card.hass = { ...h, callWS: async m => m.type === 'history/history_during_period' && m.entity_ids.includes(a) ? {
        [a]: [{ s: 'on', lu: s(20 * 36e5) }, { s: 'unavailable', lu: s(3 * 36e5) }, { s: 'on', lu: s(2.5 * 36e5) }],
        [b]: [{ s: 'off', lu: s(20 * 36e5) }, { s: 'unavailable', lu: s(36e5) }] } : h.callWS(m) };
      card._tl = null; card._setTab('system'); card._rerender('devlog'); await new Promise(r => setTimeout(r, 600));
      const R = () => card.shadowRoot.getElementById('devlog');
      out.shown = sec && !sec.off && R().style.display !== 'none';
      out.split = R().querySelectorAll('.tlline.split .tlr.off').length === 2 && R().querySelectorAll('.tlline.split .tlr.on').length === 1;
      // laid out on two sides: offline cards end left of the line, back-online cards start right of it, each beside its dot
      { const L = R().querySelector('.tlline').getBoundingClientRect(), mid = L.left + L.width / 2, box = q => R().querySelector(q).getBoundingClientRect();
        const off = box('.tlr.off .tlc'), on = box('.tlr.on .tlc'), dot = box('.tlr.off .tld'), row = box('.tlr.off');
        const rtl = getComputedStyle(R().querySelector('.tlline')).direction === 'rtl', [a, b] = rtl ? [on, off] : [off, on]; // mirrored in Arabic
        out.sides = a.right < mid && b.left > mid && Math.abs(dot.left + dot.width / 2 - mid) < 3 && off.top < dot.bottom && off.bottom > dot.top && row.height < 120;
        if (!out.sides) out.layout = JSON.stringify({ mid, off: [off.left, off.right], on: [on.left, on.right], dot: dot.left, h: row.height }); }
      out.back = /\b30\b/.test(R().querySelector('.tlr.on small')?.textContent || ''); // back after 30 min (in the page's language)
      out.open = !!R().querySelector('.tlc.off.open');
      R().querySelector('.tlr.on .tlc').click(); await new Promise(r => setTimeout(r, 400));
      out.focus = R().querySelectorAll('.tlr.dim').length === 1 && !!R().querySelector('.tlclr');
      R().querySelector('.tlclr').click(); await new Promise(r => setTimeout(r, 400));
      out.clear = !R().querySelector('.tlr.dim');
      // the stability ranking: folded under the timeline by default (both devices, most drops first)
      out.rank = R().querySelectorAll('.tlline ~ .tlrks .tlrk').length === 2 && !R().querySelector('.tlseg');
      // the pulse strip: each ranked device's offline spells where they happened (b: still offline, from an hour ago to now)
      { const st = [...R().querySelectorAll('.tlrk .tlps')]; out.strip = st.length === 2 && st.every(x => x.children.length === 1) && st.some(x => Math.abs(parseFloat(x.children[0].style.width) - 100 / 24) < 0.2); }
      // following a device shows its strip, wide, with the window's two ends
      R().querySelector('.tlr.on .tlc').click(); await new Promise(r => setTimeout(r, 300));
      out.focusStrip = !!R().querySelector('.tlfs .tlps.big > i') && R().querySelectorAll('.tlfs .tlax span').length === 2;
      R().querySelector('.tlclr').click(); await new Promise(r => setTimeout(r, 300));
      // a drop that happened since the history was last read slides in once
      { const t0 = card._tl.at; card._tl.prevAt = Date.now() - 2 * 36e5; card._tl.at = t0 + 1; card._rerender('devlog'); out.fresh = R().querySelectorAll('.tlr.new').length === 1;
        card._rerender('devlog'); out.once = !R().querySelector('.tlr.new'); card._tl.at = t0; }
      // a narrow card: "two sides" (split) stays two sides; layout auto makes it one column, each card beside its dot
      { const app = card.shadowRoot.querySelector('.app'), w = app.style.width; app.style.width = '440px'; await new Promise(r => setTimeout(r, 100));
        const rtl = getComputedStyle(R().querySelector('.tlline')).direction === 'rtl';
        const oneCol = () => { const c = R().querySelector('.tlr.off .tlc').getBoundingClientRect(), d = R().querySelector('.tlr.off .tld').getBoundingClientRect(), L = R().querySelector('.tlline').getBoundingClientRect();
          return rtl ? d.left > c.right - 2 && d.right > L.right - 34 : d.right < c.left + 2 && d.left < L.left + 34; };
        out.narrowSplit = !oneCol() && !R().querySelector('.tlline.auto');
        R().querySelector('.tlline').classList.add('auto'); out.narrowAuto = oneCol(); // as layout: auto draws it
        app.style.width = w; await new Promise(r => setTimeout(r, 100)); out.wideAuto = !oneCol(); R().querySelector('.tlline').classList.remove('auto'); }
      // as its own tab: Timeline | Stability ranking; tapping a device goes back to the timeline, following it
      const c0 = card._config, cfg = async tl => { card.setConfig({ ...c0, panels: { ...(c0.panels || {}), timeline: tl } }); await new Promise(r => setTimeout(r, 1300)); card._setTab('system'); card._rerender('devlog'); await new Promise(r => setTimeout(r, 300)); };
      await cfg({ ranking: 'tabs' });
      out.tabs = !!R().querySelector('.tlseg') && !!R().querySelector('.tlline') && !R().querySelector('.tlrks');
      R().querySelector('.tlseg [data-v=ranking]').click(); await new Promise(r => setTimeout(r, 300));
      out.tabRank = R().querySelectorAll('.tlrks .tlrk').length === 2 && !R().querySelector('.tlline');
      R().querySelector('.tlrk').click(); await new Promise(r => setTimeout(r, 300));
      out.tabBack = !!R().querySelector('.tlline') && R().querySelectorAll('.tlr.dim').length >= 1;
      await cfg({ ranking: 'only' }); out.only = !R().querySelector('.tlline') && R().querySelectorAll('.tlrk').length === 2 && !R().querySelector('.tlseg');
      await cfg({ ranking: 'off' }); out.off = !R().querySelector('.tlrk') && !!R().querySelector('.tlline');
      await cfg({ max_events: 5, min_offline: 0 }); out.max = R().querySelectorAll('.tlr').length === Math.min(5, 3); // the 3 events here, never more than max_events
      // fold_events: the first 2, then Show 1 more / Show less
      await cfg({ fold_events: 2 }); out.fold = R().querySelectorAll('.tlr').length === 2 && /1/.test(R().querySelector('[data-act=tlmore]')?.textContent || '');
      R().querySelector('[data-act=tlmore]').click(); await new Promise(r => setTimeout(r, 300));
      out.unfold = R().querySelectorAll('.tlr').length === 3 && !!R().querySelector('[data-act=tlmore]'); R().querySelector('[data-act=tlmore]').click(); await new Promise(r => setTimeout(r, 300));
      await cfg({ fold_events: 5 }); out.noFold = R().querySelectorAll('.tlr').length === 3 && !R().querySelector('[data-act=tlmore]'); // fewer than that: no button
      // ranking_rows in every layout: under the timeline in full, folded to 1 row with Show all
      await cfg({ ranking: 'below' }); out.rkFull = R().querySelectorAll('.tlrk').length === 2 && !R().querySelector('[data-act=tlrkmore]');
      await cfg({ ranking: 'below', ranking_rows: 1 }); out.rkFold = R().querySelectorAll('.tlrk').length === 1 && !!R().querySelector('[data-act=tlrkmore]');
      await cfg({ ranking: 'only', ranking_rows: 1 }); out.rkOnly = R().querySelectorAll('.tlrk').length === 1 && !!R().querySelector('[data-act=tlrkmore]');
      // its own tab (Timeline | Stability ranking): each tab folds with its own setting
      await cfg({ ranking: 'tabs', ranking_rows: 1, fold_events: 2 }); card._tlView = 'timeline'; card._rerender('devlog'); await new Promise(r => setTimeout(r, 300));
      out.tabTl = R().querySelectorAll('.tlr').length === 2 && !!R().querySelector('[data-act=tlmore]') && !R().querySelector('.tlrk');
      R().querySelector('.tlseg [data-v=ranking]').click(); await new Promise(r => setTimeout(r, 300));
      out.tabRk = R().querySelectorAll('.tlrk').length === 1 && !!R().querySelector('[data-act=tlrkmore]') && !R().querySelector('.tlr');
      R().querySelector('[data-act=tlrkmore]').click(); await new Promise(r => setTimeout(r, 300)); out.tabRkAll = R().querySelectorAll('.tlrk').length === 2;
      R().querySelector('[data-act=tlrkmore]').click(); card._tlView = null; await new Promise(r => setTimeout(r, 100));
      await cfg({ layout: 'auto' }); out.auto = !!R().querySelector('.tlline.split.auto'); await cfg({ layout: 'list' }); out.list = !!R().querySelector('.tlline.list:not(.split)');
      // integrations: every device of the integration picked; "only these" leaves the usual list out
      const H = card._hass, plat = Object.values(H.entities || {}).find(e => e.platform && e.device_id && H.states[e.entity_id] && !e.hidden && !e.entity_category && !e.entity_id.startsWith('light.'))?.platform;
      await cfg({ integrations: [plat], integrations_only: true, tunnels: false, zigbee: false });
      const gs = card._tlGroups(); out.integ = !!plat && gs.length > 0 && gs.every(g => g.ents.every(id => H.entities[id]?.platform === plat)) || JSON.stringify([plat, gs.slice(0, 3)]);
      await cfg({ integrations: [plat] }); out.integPlus = card._tlGroups().length > gs.length;
      // Device Pulse: its ping sensor joins (offline while off) and alone decides for the device it watches; its summary sensor stays out
      { const H0 = H._raw || H, dev = Object.keys(H0.devices || {})[0], pid = 'binary_sensor.nas_ping', sid = 'binary_sensor.all_devices_online';
        const HP = { ...H0, entities: { ...H0.entities, [pid]: { entity_id: pid, platform: 'device_pulse', device_id: dev, entity_category: 'diagnostic' }, [sid]: { entity_id: sid, platform: 'device_pulse' } },
          states: { ...H0.states, [pid]: { entity_id: pid, state: 'off', attributes: { tag: 'ping_status', host: '10.0.0.9', device_class: 'connectivity' } }, [sid]: { entity_id: sid, state: 'on', attributes: { device_class: 'connectivity' } } } };
        card.setConfig(c0); await new Promise(r => setTimeout(r, 1300)); card.hass = HP; await new Promise(r => setTimeout(r, 100));
        const g = card._tlGroups().find(x => x.ents.includes(pid));
        out.pulse = !!g && g.kind === 'pulse' && g.ents.length === 1 && !card._tlEnts().includes(sid) && card._tlSig(card._tlGroups()).split(',').includes(g.key);
        await cfg({ device_pulse: false }); card.hass = HP; await new Promise(r => setTimeout(r, 100)); out.pulseOff = !card._tlEnts().includes(pid);
        card.hass = H0; }
      card.setConfig(c0); await new Promise(r => setTimeout(r, 1300));
      card.hass = h; card._tl = null; card._tlFocus = null; card._tlView = null;
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('Online / Offline timeline: drops and returns from the history, tap to follow one device', r === true, r); }
  { const r = await p.evaluate(async () => {
      // a Home Assistant repair is counted on the System tab from the start, without opening the System tab first
      const h = card._hass._raw || card._hass;
      card._setTab('home'); card.hass = h; card._repairs = null; card._repAt = 0; card._alertCount = null; card._rerender('tabs'); await new Promise(r => setTimeout(r, 500));
      const n0 = card._alertCount ?? 0;
      card.hass = { ...h, callWS: async m => m.type === 'repairs/list_issues' ? { issues: [{ issue_id: 'x_test', domain: 'demo', issue_domain: 'demo', translation_key: 'x_test', severity: 'warning', ignored: false }] } : h.callWS(m) };
      card._repAt = 0; card._alertCount = null; card._rerender('tabs'); await new Promise(r => setTimeout(r, 500));
      const out = { home: card._tab === 'home', count: card._alertCount === n0 + 1,
        badge: Number(card.shadowRoot.querySelector('.tb[data-tab="system"] .bd')?.textContent || 0) === n0 + 1 };
      card.hass = h; card._repairs = null; card._repAt = Date.now(); card._alertCount = null; card._rerender('tabs');
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('the System tab counts repairs on load, before the System tab is opened', r === true, r); }
  { const r = await p.evaluate(async () => {
      // Report problems to Home Assistant Repairs: through Spook's repairs.create / repairs.remove, admins only; not unavailable ones
      const h = card._hass._raw || card._hass, c0 = card._config, out = {}, calls = [], wait = ms => new Promise(r => setTimeout(r, ms));
      const light = Object.keys(h.states).find(id => id.startsWith('light.'));
      const long = new Date(Date.now() - 30 * 60e3).toISOString();
      const issues = [{ issue_id: 'user_sweet_home_4_test___disabled', domain: 'spook', ignored: false }, { issue_id: 'user_sweet_home_3_test___switch__x_back', domain: 'spook', ignored: false }, { issue_id: 'user_sweet_home_4_test___unavailable', domain: 'spook', ignored: false }, { issue_id: 'user_battery_low', domain: 'spook', ignored: false },
        { issue_id: 'dashboard_unknown_entity_references_x', domain: 'spook', ignored: false, translation_placeholders: { entities: '- `sensor.x_spook_knows`' } }];
      const fake = (admin, spook = true) => ({ ...h, user: { ...(h.user || {}), is_admin: admin }, services: spook ? { ...(h.services || {}), repairs: { create: {}, remove: {} } } : h.services,
        states: { ...h.states, [light]: { ...h.states[light], state: 'unavailable', last_changed: long }, 'switch.x_back': { entity_id: 'switch.x_back', state: 'on', attributes: {} } },
        callWS: async m => m.type === 'repairs/list_issues' ? { issues: [...issues] } : h.callWS(m),
        callService: async (d, sv, data) => { calls.push([d, sv, data]); if (d === 'repairs' && sv === 'create' && !issues.some(i => i.issue_id === 'user_' + data.issue_id)) issues.push({ issue_id: 'user_' + data.issue_id, domain: 'spook' }); } }); // Spook keeps what was raised
      const panels = { ...(c0.panels || {}), water: { ...(c0.panels?.water || {}), tank: 'sensor.x_tank_gone', quality: 'sensor.x_spook_knows', pumps: [light] } };
      card.setConfig({ ...c0, panels: { ...panels, attention: false } }); await wait(1300); // always on, Needs Attention off too
      card.hass = fake(false); await card._syncHaRepairs(); out.notAdmin = calls.length === 0;
      card.hass = fake(true, false); await card._syncHaRepairs(); out.noSpook = calls.length === 0;
      card.hass = fake(true); await card._syncHaRepairs(); // a missing entity: raised at once
      const made = calls.filter(c => c[0] === 'repairs' && c[1] === 'create'), gone = made.find(c => c[2].issue_id === 'sweet_home_4_test___unknown'), un = made.find(c => c[2].issue_id === 'sweet_home_4_test___unavailable');
      const D = x => x?.[2].description || '';
      out.missing = !!gone && gone[2].title.endsWith(': test') && gone[2].domain === 'lovelace' && D(gone).includes('[test](/test)') && D(gone).includes('](/test/0?edit=1)')
        && D(gone).includes('`sensor.x_tank_gone`') && gone[2].severity === 'error' && gone[2].persistent === false;
      out.spookKnows = !D(gone).includes('x_spook_knows'); // Spook's own dashboard check already lists it
      out.unavail = !un && made.length === 1; // an unavailable one is not raised (Needs Attention lists it)
      out.removed = calls.some(c => c[1] === 'remove' && c[2].issue_id === 'sweet_home_3_test___switch__x_back') && calls.some(c => c[1] === 'remove' && c[2].issue_id === 'sweet_home_4_test___disabled') && calls.some(c => c[1] === 'remove' && c[2].issue_id === 'sweet_home_4_test___unavailable')
        && !calls.some(c => c[1] === 'remove' && /battery_low|dashboard_unknown/.test(c[2].issue_id));
      const n = calls.filter(c => c[1] === 'create').length; await card._syncHaRepairs(); out.once = calls.filter(c => c[1] === 'create').length === n; // not sent again while nothing changed
      card.setConfig(c0); await wait(1300); card.hass = h;
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('Report problems to Home Assistant Repairs: raised through Spook, cleared when back', r === true, r); }
  { const r = await p.evaluate(async () => {
      // the dashboard left open on the Home tab: each tab's badge follows a live change within a second, no tab opened
      const H = card._hass._raw || card._hass, E = card._model.E, out = {};
      const set = async (id, state, attrs = id === 'sensor.x_live_battery' ? { device_class: 'battery', unit_of_measurement: '%', friendly_name: 'Live Battery' } : null) => { const h = card._hass._raw || card._hass; card.hass = { ...h, states: { ...h.states, [id]: { ...(h.states[id] || { entity_id: id, attributes: {} }), entity_id: id, state, last_changed: new Date().toISOString(), ...(attrs ? { attributes: attrs } : {}) } } }; await new Promise(r => setTimeout(r, 1300)); };
      const bd = k => { const t = card.shadowRoot.querySelector(`.tb[data-tab="${k}"]`); return (t?.classList.contains('glow') ? 'glow:' : '') + (t?.querySelector('.bd')?.outerHTML ?? ''); }; // a counter, or the icon glowing
      card._setTab('home'); card.hass = H; await new Promise(r => setTimeout(r, 300));
      const run = async (key, id, onSt, offSt) => { if (!id || !card.shadowRoot.querySelector(`.tb[data-tab="${key}"]`)) return; await set(id, offSt); const a = bd(key); await set(id, onSt); const b = bd(key); await set(id, offSt); const c = bd(key); out[key] = a !== b && a === c || [a, b, c]; };
      await run('security', E.doors[0]?.id, E.doors[0]?.open || 'on', 'off');
      await run('climate', E.acs[0]?.id, 'cool', 'off');
      await run('car', E.car.charging, 'on', 'off');
      await run('water', E.water.tank, '10', '80');
      for (const m of E.music?.players || []) await set(m, 'paused'); // music playing keeps the Media tab glowing
      await run('media', E.media.tv, 'playing', 'idle');
      await run('system', 'sensor.x_live_battery', '4', '90'); // a battery going low
      card.hass = H; card._tab === 'home' || (out.tab = false); await new Promise(r => setTimeout(r, 300));
      return Object.keys(out).length >= 4 && Object.values(out).every(v => v === true) || JSON.stringify(out);
    }); check('with the dashboard open, every tab badge or glow follows a live change (no tab opened)', r === true, r); }
  { const r = await p.evaluate(async () => {
      // the tab bar: the counter sits inside the icon, the name is on the button for screen readers; tab_labels sets the host attribute
      const R = card.shadowRoot, cfg0 = card._config, wait = ms => new Promise(r => setTimeout(r, ms)), out = {};
      const b = R.querySelector('#tabs .tb[data-tab="security"]');
      out.inIcon = !R.querySelector('#tabs .tb > .bd') && !!b.querySelector('.ti') && !!b.querySelector('.tl') && b.getAttribute('aria-label').startsWith(b.querySelector('.tl').textContent);
      out.def = card.getAttribute('tablabels') === 'auto';
      // the label is plain text (no other card's rule on .tl), so a long name ends in "…"
      { const cs = getComputedStyle(b.querySelector('.tl')); out.label = cs.display !== 'flex' && cs.paddingTop === '0px' && cs.position === 'static'; }
      card.setConfig({ ...cfg0, tab_labels: 'icons' }); await wait(50);
      out.icons = card.getAttribute('tablabels') === 'icons' && getComputedStyle(R.querySelector('#tabs .tb .tl')).display === 'none';
      card.setConfig({ ...cfg0, tab_labels: 'nonsense' }); await wait(50); out.bad = card.getAttribute('tablabels') === 'auto';
      out.top = card.getAttribute('tabbadge') === 'top';
      card.setConfig({ ...cfg0, tab_badge: 'bottom' }); await wait(50); const bd = R.querySelector('#tabs .bd');
      out.bottom = card.getAttribute('tabbadge') === 'bottom' && (!bd || getComputedStyle(bd).top === 'auto' || bd.getBoundingClientRect().bottom > bd.parentElement.getBoundingClientRect().bottom);
      // a theme keeps the chosen corner (Frieren once pinned its counters to the top)
      card.setConfig({ ...cfg0, theme: 'frieren', tab_badge: 'bottom' }); await wait(50); const fb = R.querySelector('#tabs .bd');
      out.frieren = !fb || fb.getBoundingClientRect().bottom > fb.parentElement.getBoundingClientRect().bottom;
      card.setConfig(cfg0); await wait(900);
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('tab bar: counters on the icon, a name for screen readers, tab_labels picks the labels', r === true, r); }
  { const r = await p.evaluate(async () => {
      // At a glance: a tile goes with its panel (switched off in the card editor), not only when its entities are missing
      const R = card.shadowRoot, c0 = card._config, wait = ms => new Promise(r => setTimeout(r, ms)), tiles = () => [...R.querySelectorAll('#glance .gl')].map(b => b.dataset.to);
      card._setTab('home'); await wait(200); const before = tiles();
      card.setConfig({ ...c0, panels: { ...(c0.panels || {}), homelab: false, water: false, cameras: false, media: false } }); await wait(1300); card._setTab('home'); await wait(300);
      const after = tiles(); card.setConfig(c0); await wait(1300);
      const out = { had: ['lab', 'cams', 'media'].every(k => before.includes(k)), gone: !['lab', 'water', 'cams', 'media'].some(k => after.includes(k)), kept: after.includes('security') };
      return Object.values(out).every(Boolean) || JSON.stringify({ ...out, before, after });
    }); check('at a glance: switching a panel off in the card editor takes its tile away (Home Lab, Water, Cameras, TV)', r === true, r); }
  { const r = await p.evaluate(async () => {
      // the Water tab is named after what it holds: Water & Garden (both), Water (no irrigation), Garden (irrigation only)
      const R = card.shadowRoot, c0 = card._config, wait = ms => new Promise(r => setTimeout(r, ms));
      const tab = () => { const b = R.querySelector('#tabs .tb[data-tab="water"]'), t = card._tabList().find(x => x[0] === 'water'); return t && b && [t[1], t[2], b.querySelector('.tl').textContent]; };
      const cfg = async P => { card.setConfig({ ...c0, panels: { ...(c0.panels || {}), ...P } }); await wait(1300); card._setTab('home'); await wait(200); return tab(); };
      const both = await cfg({}), water = await cfg({ irrigation: false }), garden = await cfg({ water: false }), none = await cfg({ water: false, irrigation: false });
      card.setConfig(c0); await wait(1300);
      const out = { both: both?.[0] === 'Water & Garden', water: water?.[0] === 'Water' && water[1] === 'mdi:water', garden: garden?.[0] === 'Garden' && garden[1] === 'mdi:sprinkler-variant', none: !none,
        labels: new Set([both?.[2], water?.[2], garden?.[2]]).size === 3 };
      return Object.values(out).every(Boolean) || JSON.stringify({ out, both, water, garden, none });
    }); check('the Water tab is called Water & Garden, Water or Garden after the cards it shows', r === true, r); }
  { const r = await p.evaluate(async () => {
      // header chips: header_chips picks them; a chip also goes with its panel (doors / locks / alarm with Security…)
      const R = card.shadowRoot, c0 = card._config, wait = ms => new Promise(r => setTimeout(r, ms));
      const kinds = () => { const h = R.getElementById('hdr'); return { weather: !!h.querySelector('[data-kind=weather]'), lights: !!h.querySelector('[data-kind=lights]'), temps: !!h.querySelector('[data-kind=temps]'), people: !!h.querySelector('.persons'), doors: !!h.querySelector('.chip [icon^="mdi:door"]') || /door/i.test([...h.querySelectorAll('.chip')].map(c => c.innerHTML).join()) }; };
      const cfg = async c => { card.setConfig({ ...c0, ...c }); await wait(1300); card._setTab('home'); await wait(200); return kinds(); };
      const all = await cfg({}), some = await cfg({ header_chips: ['lights'] }), off = await cfg({ panels: { ...(c0.panels || {}), security: false, climate: false } });
      card.setConfig(c0); await wait(1300);
      const out = { all: all.weather && all.lights && all.temps && all.people && all.doors, some: some.lights && !some.weather && !some.people && !some.doors && !some.temps, off: !off.doors && !off.temps && off.weather && off.lights };
      return Object.values(out).every(Boolean) || JSON.stringify({ out, all, some, off });
    }); check('header chips: header_chips picks them, and a chip goes with its panel switched off', r === true, r); }
  check('no Zigbee button on the 3D view without Zigbee devices', await p.evaluate(() => !card.shadowRoot.querySelector('#modeSeg [data-mode=zigbee]')));
  check('no page errors (arabic)', !p.errors.length, p.errors.join(' | '));
  await p.close();
  // Zigbee (System tab): a made-up Zigbee2MQTT network (?zigbee=1) and a fake MQTT feed (window.mqttSend)
  console.log('zigbee');
  p = await open('?zigbee=1');
  await p.evaluate(() => card._setTab('system')); await p.waitForTimeout(400);
  { const r = await p.evaluate(() => {
      const R = card.shadowRoot, t = id => R.getElementById(id)?.textContent || '', al = R.getElementById('alerts');
      const out = {
        subs: ['zigbee2mqtt/bridge/devices', 'zigbee2mqtt/bridge/info', 'zigbee2mqtt/bridge/state', 'zigbee2mqtt/+/availability', 'zigbee2mqtt/+'].every(x => mqttSubs.some(s => s.topic === x)),
        summary: t('zigbee').includes('3/4') && t('zigbee').includes('1/2') && t('zigbee').includes('2/4') && t('zigbee').includes('Garden Temperature'),
        offline: t('alerts').includes('Zigbee Offline') && !!al.querySelector('.mrow.open[data-act=zbopen][data-dev=zb2]'),
        weak: t('alerts').includes('Weak Zigbee') && !!al.querySelector('.mrow.zbw[data-dev=zb3]'),
        once: !al.querySelector('[data-id="switch.garage_relay"]'), // not under Unavailable as well
        list: [...R.querySelectorAll('#zblist [data-dev]')].map(x => x.dataset.dev).join() === 'zb2,zb3,zb4,zb1', // problems first
      };
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('zigbee: Summary, Device list and Needs Attention from the Zigbee2MQTT devices in Home Assistant', r === true, r); }
  { const r = await p.evaluate(async () => {
      const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms)), sh = () => R.getElementById('sheet'), rows = () => [...sh().querySelectorAll('[data-act=zbrow]')].map(x => x.dataset.dev).join();
      R.querySelector('#alerts [data-dev=zb3]').click(); await wait(200);
      const out = { open: sh().classList.contains('open') && !!sh().querySelector('.zbitem.on [data-dev=zb3]') && sh().textContent.includes('0x00158d0001a2b303') };
      sh().querySelector('[data-act=zbf][data-k=problems]').click(); await wait(100); out.problems = rows() === 'zb2,zb3';
      sh().querySelector('[data-act=zbf][data-k=routers]').click(); await wait(100); out.routers = rows() === 'zb2,zb1';
      sh().querySelector('[data-act=zbf][data-k=all]').click(); await wait(100);
      const s = sh().querySelector('[data-zbsel=sort]'); s.value = 'lqi'; s.dispatchEvent(new Event('change', { bubbles: true })); await wait(100); out.byLqi = rows() === 'zb3,zb4,zb1,zb2';
      const a = sh().querySelector('[data-zbsel=room]'); a.value = 'Kitchen'; a.dispatchEvent(new Event('change', { bubbles: true })); await wait(100); out.area = rows() === 'zb1';
      sh().querySelector('[data-act=zbrow][data-dev=zb1]').click(); await wait(100); out.details = !!sh().querySelector('.zbdet [data-act=more][data-id="sensor.kitchen_plug_linkquality"]');
      card._closeSheet();
      R.querySelector('#zigbee .ring[data-f=problems]').click(); await wait(200); out.ring = rows().split(',').sort().join() === 'zb2,zb3' && sh().querySelector('[data-zbsel=sort]').value === 'lqi'; // the sort picked stays
      card._closeSheet();
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('zigbee: the sheet lists every device, with filters, sort, area and details', r === true, r); }
  { const r = await p.evaluate(async () => {
      const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms)), t = id => R.getElementById(id)?.textContent || '';
      mqttSend('zigbee2mqtt/bridge/devices', [{ ieee_address: '0x00124b0024c1aa01', type: 'Coordinator' }, { ieee_address: '0x00158d0001a2b301', type: 'Router', friendly_name: 'Kitchen Plug', power_source: 'Mains (single phase)' },
        { ieee_address: '0x00158d0001a2b304', type: 'EndDevice', friendly_name: 'Hallway Motion', power_source: 'Battery' }], true);
      mqttSend('zigbee2mqtt/bridge/info', { version: '2.1.1', coordinator: { type: 'EmberZNet' }, network: { channel: 25 }, config: { availability: { enabled: true }, advanced: { last_seen: 'ISO_8601' } } }, true);
      mqttSend('zigbee2mqtt/Kitchen Plug/availability', { state: 'offline' }, true);
      await wait(900);
      const out = { coord: t('zigbee').includes('EmberZNet') && t('zigbee').includes('ch 25'), offline: !!R.querySelector('#alerts .mrow.open[data-dev=zb1]') };
      mqttSend('zigbee2mqtt/Kitchen Plug/availability', 'online'); mqttSend('zigbee2mqtt/Hallway Motion', { occupancy: false, linkquality: 22 });
      await wait(3600);
      out.back = !R.querySelector('#alerts [data-dev=zb1]'); out.weakLive = !!R.querySelector('#alerts .zbw[data-dev=zb4]');
      mqttSend('zigbee2mqtt/bridge/state', { state: 'offline' }); await wait(900);
      out.bridge = t('alerts').includes('Bridge offline') && !R.querySelector('#alerts [data-dev=zb2]') && t('zigbee').includes('Zigbee2MQTT · Offline');
      mqttSend('zigbee2mqtt/bridge/state', 'online'); await wait(900);
      out.again = !!R.querySelector('#alerts [data-dev=zb2]');
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('zigbee: what Zigbee2MQTT says on MQTT (coordinator, availability, link quality, bridge state) shows within seconds', r === true, r); }
  { const r = await p.evaluate(async () => {
      const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms)), c0 = card._config, vis = id => R.getElementById(id).style.display !== 'none';
      const cfg = async z => { card.setConfig({ ...c0, panels: { zigbee: z } }); await wait(900); card._setTab('system'); await wait(300); };
      await cfg({ views: ['list'] }); const out = { listOnly: !vis('zigbee') && vis('zblist') };
      await cfg({ alerts: ['weak'] }); out.noOffline = !R.querySelector('#alerts [data-dev=zb2]') && !!R.querySelector('#alerts [data-id="switch.garage_relay"]') && vis('zigbee') && vis('zblist');
      await cfg({ lqi_min: 160 }); out.limit = !!R.querySelector('#alerts .zbw[data-dev=zb4]') && !R.querySelector('#alerts .zbw[data-dev=zb1]'); // 150 is weak now, 182 is not
      await cfg(false); out.off = !vis('zigbee') && !vis('zblist') && !R.querySelector('#alerts .zbw') && !!R.querySelector('#alerts [data-id="switch.garage_relay"]');
      card.setConfig(c0); await wait(900);
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('zigbee: panels.zigbee picks the views and alerts, the LQI limit, or switches it all off', r === true, r); }
  check('no page errors (zigbee)', !p.errors.length, p.errors.join(' | '));
  await p.close();
  p = await open('?zigbee=1&editor=1');
  await p.evaluate(() => { editor._step = 'panels'; editor._render(); });
  { const r = await p.evaluate(() => {
      const d = () => [...editor.querySelectorAll('details.sh-panel')].find(x => x.textContent.includes('Zigbee2MQTT or ZHA')), out = { panel: !!d() };
      const put = (n, v) => { const s = d().querySelector(`ha-form [name=${n}]`); s.value = v; s.dispatchEvent(new Event('change')); };
      out.defaults = !editor._config.panels?.zigbee && d().querySelector('ha-form [name=base_topic]')?.value === 'zigbee2mqtt';
      put('views', 'list'); out.views = JSON.stringify(editor._config.panels?.zigbee) === '{"views":["list"]}';
      put('lqi_min', '80'); out.lqi = editor._config.panels.zigbee.lqi_min === 80;
      put('lqi_min', '60'); out.lqiDefault = !('lqi_min' in editor._config.panels.zigbee);
      put('source', 'zha'); out.zha = editor._config.panels.zigbee.source === 'zha' && !d().querySelector('ha-form [name=base_topic]');
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('zigbee: the card editor sets the integration, views, alerts and LQI limit (defaults not stored)', r === true, r); }
  { const r = await p.evaluate(async () => {
      // Panels → Online / offline timeline: ranking modes (its fields come and go), Zigbee / tunnels, ignore windows; defaults not stored
      const d = () => [...editor.querySelectorAll('details.sh-panel')].find(x => x.textContent.includes('When devices went offline')), out = { panel: !!d() };
      const f = n => d().querySelector(`ha-form [name=${n}]`), put = (n, v) => { const s = f(n); s.value = v; s.dispatchEvent(new Event('change')); };
      out.defaults = !editor._config.panels?.timeline && f('ranking')?.value === 'collapsed' && !!f('ranking_rows') && !!f('ranking_sort');
      put('ranking', 'tabs'); await new Promise(r => setTimeout(r, 50));
      // the rows setting shows in every ranking layout (its default: 3 folded, 0 = every one otherwise); 0 here is the default, not stored
      out.tabs = editor._config.panels.timeline.ranking === 'tabs' && f('ranking_rows')?.value == 0 && !!f('ranking_sort');
      put('ranking_rows', '4'); out.rows = editor._config.panels.timeline.ranking_rows === 4; put('ranking_rows', '0'); out.rowsDefault = !('ranking_rows' in editor._config.panels.timeline);
      put('fold_events', '6'); out.fold = editor._config.panels.timeline.fold_events === 6; put('fold_events', '0'); out.foldDefault = !('fold_events' in editor._config.panels.timeline);
      put('ranking', 'off'); await new Promise(r => setTimeout(r, 50)); out.off = !f('ranking_sort');
      put('ranking', 'only'); await new Promise(r => setTimeout(r, 50)); out.only = !f('layout') && !f('show');
      put('ranking', 'collapsed'); await new Promise(r => setTimeout(r, 50)); out.back = !('ranking' in (editor._config.panels.timeline || {})) && !!f('ranking_rows');
      out.noOnly = !f('integrations_only');
      const pl = Object.values(editor._hass?.entities || editor.hass?.entities || {}).find(e => e.platform)?.platform;
      put('integrations', pl); await new Promise(r => setTimeout(r, 50));
      out.integ = JSON.stringify(editor._config.panels.timeline.integrations) === JSON.stringify([pl]) && !!f('integrations_only');
      put('integrations', ''); await new Promise(r => setTimeout(r, 50)); out.integOff = !editor._config.panels?.timeline?.integrations && !f('integrations_only');
      put('ignore_windows', '03:00-03:30'); out.win = editor._config.panels.timeline.ignore_windows === '03:00-03:30';
      const z = f('zigbee'); z.value = false; z.checked = false; z.dispatchEvent(new Event('change')); out.zb = editor._config.panels.timeline.zigbee === false;
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('Online / offline timeline: the card editor sets the ranking mode, Zigbee, ignore windows (defaults not stored)', r === true, r); }
  { const r = await p.evaluate(async () => {
      // Panels → Card order (↑ / ↓, Reset) and Look → Modes on the 3D view
      const out = {}, co = () => editor.querySelector('section.sh-tg[data-tab=system] details.sh-cobox');
      out.panel = !!co();
      co().querySelector('[data-co=system][data-i="1"][data-d="-1"]').click();
      out.up = JSON.stringify(editor._config.card_order) === '{"system":["devlog","alerts","zigbee","zblist","zbmap","lab","devices"]}';
      co().querySelector('[data-co-reset=system]').click(); out.reset = !editor._config.card_order;
      editor._step = 'look'; editor._render(); await new Promise(r => setTimeout(r, 50));
      for (const x of ['lights', 'climate', 'presence']) editor.querySelector(`[data-chips=view_modes] [data-v="${x}"]`).click();
      out.modes = JSON.stringify(editor._config.view_modes) === '["zigbee"]';
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('card editor: Tabs & panels → System → Card order moves cards and resets; Look → Modes on the 3D view', r === true, r); }
  { const r = await p.evaluate(async () => {
      // Tabs & panels: one group per tab in the tab bar's order, ↑ / ↓ moves a tab, panels sit under their tab with a badge
      // of what was found; Look & access: sections that fold, a change in one keeps a change made in another, and a search
      const out = {}, wait = ms => new Promise(r => setTimeout(r, ms)), C = editor._config, t0 = C.tab_order, ti0 = C.title, hh0 = C.house?.wall_height;
      editor._step = 'panels'; editor._render(); await wait(50);
      const tabs = () => [...editor.querySelectorAll('section.sh-tg')].map(g => g.dataset.tab).join();
      out.groups = tabs() === 'home,calendar,security,climate,energy,car,water,media,system';
      out.under = !!editor.querySelector('section.sh-tg[data-tab=media] .sh-tgb details.sh-panel') && [...editor.querySelectorAll('section.sh-tg[data-tab=system] .sh-tgb > details.sh-panel summary b')].map(b => b.textContent).join() === 'Needs Attention,Online / offline timeline,Zigbee,Home Lab,Devices';
      out.badges = [...editor.querySelectorAll('section.sh-tg[data-tab=security] .sh-badge')].map(b => b.textContent).join() === 'Found';
      editor.querySelector('section.sh-tg[data-tab=calendar] [data-to][data-d="-1"]').click(); await wait(50);
      out.moved = JSON.stringify(editor._config.tab_order) === '["calendar","home","security","climate","energy","car","water","media","system"]' && tabs().startsWith('calendar,home');
      editor.querySelector('[data-to-reset]').click(); await wait(50); out.reset = !editor._config.tab_order;
      const sp = editor.querySelector('.sh-search input'); sp.value = 'zigbee'; sp.dispatchEvent(new Event('input')); await wait(20);
      out.pSearch = [...editor.querySelectorAll('section.sh-tg')].filter(g => !g.hidden).map(g => g.dataset.tab).join() === 'system';
      sp.value = ''; sp.dispatchEvent(new Event('input'));
      editor._step = 'look'; editor._render(); await wait(50);
      out.secs = [...editor.querySelectorAll('details.sh-sec')].map(d => d.dataset.sec).join() === 'general,tabs,house,roof,access,names,advanced';
      const f = n => editor.querySelector(`details.sh-sec ha-form [name=${n}]`);
      const ti = f('title'); ti.value = 'Section test'; ti.dispatchEvent(new Event('change'));
      const wh = f('wall_height'); wh.value = '2'; wh.dispatchEvent(new Event('change'));
      out.both = editor._config.title === 'Section test' && editor._config.house.wall_height === 2;
      out.inHouse = !!f('wall_height').closest('details.sh-sec[data-sec=house]') && !!editor.querySelector('[data-seg=view_only]').closest('details.sh-sec[data-sec=access]');
      const s = editor.querySelector('.sh-search input'); s.value = 'PIN'; s.dispatchEvent(new Event('input')); await wait(20);
      out.search = [...editor.querySelectorAll('details.sh-sec')].filter(d => !d.hidden).map(d => d.dataset.sec).join() === 'access' && editor.querySelector('details.sh-sec[data-sec=access]').open;
      s.value = 'zzzz'; s.dispatchEvent(new Event('input')); await wait(20);
      out.none = ![...editor.querySelectorAll('details.sh-sec')].some(d => !d.hidden) && [...editor.querySelectorAll('.sh-hint')].some(h => !h.hidden && /No setting matches/.test(h.textContent));
      s.value = ''; s.dispatchEvent(new Event('input')); editor._q = {};
      if (ti0) C.title = ti0; else delete C.title; if (hh0 != null) C.house.wall_height = hh0; else delete C.house.wall_height; if (t0) C.tab_order = t0;
      editor._emit(); editor._render();
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('editor: panels grouped by tab (move a tab, badges, search); Look in sections (changes in two keep both, search, no match)', r === true, r); }
  { const r = await p.evaluate(async () => {
      // Look → Roof & sloped ceilings: on adds a roof over the top floor (its fields show), the numbers and dormers are
      // saved as the roof's config, another change keeps them, off removes it
      const C = editor._config, keep = JSON.stringify(C.house.roof ?? null), out = {}, wait = ms => new Promise(r => setTimeout(r, ms));
      editor._step = 'look'; editor._lookOpen = new Set(['roof']); editor._render(); await wait(50);
      const f = n => editor.querySelector(`details.sh-sec ha-form [name=${n}]`);
      out.section = !!f('roof_on')?.closest('details.sh-sec[data-sec=roof]') && !f('roof_at');
      const on = f('roof_on'); on.checked = true; on.dispatchEvent(new Event('change')); await wait(50);
      out.on = !!editor._config.house.roof && !!f('roof_at') && !!f('roof_dormers');
      const set = (n, v) => { const i = f(n); i.value = v; i.dispatchEvent(new Event('change')); };
      set('roof_at', '3'); set('roof_height', '4'); set('roof_pitch_b', '60');
      const R = editor._config.house.roof; out.nums = R.at === 3 && R.height === 4 && JSON.stringify(R.pitch) === '[45,60]';
      const form = f('roof_dormers').closest('ha-form');
      form.dispatchEvent(new CustomEvent('value-changed', { detail: { value: { ...form.data, roof_dormers: [{ from: 1, to: 2.5, side: 'a' }] } } })); await wait(20);
      out.dormer = JSON.stringify(editor._config.house.roof.dormers?.[0]?.slice(0, 1)) === '[1]' && editor._config.house.roof.dormers[0][3] === 3;
      editor._render(); await wait(50); set('roof_height', '4.2');
      out.kept = editor._config.house.roof.height === 4.2 && editor._config.house.roof.dormers?.length === 1;
      const off = f('roof_on'); off.checked = false; off.dispatchEvent(new Event('change')); await wait(50);
      out.off = !('roof' in editor._config.house) && !f('roof_at');
      if (keep !== 'null') C.house.roof = JSON.parse(keep); editor._lookOpen = null; editor._emit(); editor._render();
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('editor: Roof & sloped ceilings (on, numbers, a dormer, kept by other changes, off)', r === true, r); }
  { const r = await p.evaluate(async () => {
      // Look → View only: who, the locks (the older allowed kinds removed on opening), the PIN (digits only) and its times; defaults not stored
      const f = n => editor.querySelector(`ha-form [name=${n}], [data-seg=${n}], [data-chips=${n}]`), put = (n, v) => { // a field, a row of buttons or of chips
        const s = f(n); if (s.dataset.seg) return s.querySelector(`[data-v="${v}"]`).click();
        if (s.dataset.chips) { const want = String(v).split(',').filter(Boolean); for (const x of [...s.querySelectorAll('[data-v]')].map(b => b.dataset.v)) { const b = f(n)?.querySelector(`[data-v="${x}"]`); if (b && b.classList.contains('on') !== want.includes(x)) b.click(); } return; }
        s.value = v; s.dispatchEvent(new Event('change')); }, out = {};
      editor._step = 'look'; editor._render(); await new Promise(r => setTimeout(r, 50));
      out.off = !f('view_allow') && !f('view_pin');
      put('view_only', 'non_admins'); await new Promise(r => setTimeout(r, 50));
      // "They can still control" is gone
      out.on = editor._config.view_only === 'non_admins' && !f('view_allow') && !!f('view_pin') && !!f('view_pin_close_seconds') && !f('view_users') && !!f('view_lock_tabs');
      { // an older config with view_allow: removed as the editor opens it, and Home Assistant told (config-changed)
        let sent = null; const h = e => { sent = e.detail.config; }; editor.addEventListener('config-changed', h);
        editor.setConfig({ ...editor._config, view_allow: ['lights', 'locks'] }); await new Promise(r => setTimeout(r, 50)); editor.removeEventListener('config-changed', h);
        out.legacyRemoved = !('view_allow' in editor._config) && !!sent && !('view_allow' in sent) && sent.view_only === 'non_admins' && !f('view_allow'); }
      put('view_pin', '12a34'); put('view_pin_seconds', '60'); put('view_pin_close_seconds', '15');
      const C = editor._config; out.saved = JSON.stringify([C.view_allow, C.view_pin, C.view_pin_seconds, C.view_pin_close_seconds]) === '[null,"1234",60,null]';
      // whole tabs, whole cards (the 3D house among them), single devices locked or allowed; emptied: not stored
      out.lockFields = !!f('view_lock_tabs') && !!f('view_lock_cards')?.querySelector('[data-v=stage]') && !!f('view_lock_entities') && !!f('view_allow_entities');
      put('view_lock_tabs', 'security'); put('view_lock_cards', 'stage,irrigation'); put('view_lock_entities', 'lock.front_door'); put('view_allow_entities', 'light.kids, light.porch');
      { const C = editor._config; out.locks = JSON.stringify([C.view_lock_tabs, C.view_lock_cards, C.view_lock_entities, C.view_allow_entities]) === '[["security"],["stage","irrigation"],["lock.front_door"],["light.kids","light.porch"]]'
        ; const sum = editor.querySelector('details.sh-sec[data-sec=access] summary')?.textContent || ''; out.summary = /1 tabs locked · 2 cards locked · 1 devices locked/.test(sum) || ('no: ' + sum).length < 0; window.__voSum = sum; }
      put('view_lock_tabs', ''); put('view_lock_cards', ''); put('view_lock_entities', ''); put('view_allow_entities', '');
      out.locksCleared = !['view_lock_tabs', 'view_lock_cards', 'view_lock_entities', 'view_allow_entities'].some(k => k in editor._config);

      put('view_only', 'users'); await new Promise(r => setTimeout(r, 50)); out.users = Array.isArray(editor._config.view_only) && !!f('view_users');
      put('view_only', ''); await new Promise(r => setTimeout(r, 50)); out.cleared = !('view_only' in editor._config) && !f('view_pin');
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('card editor: Look → View only (who, locked tabs / cards / devices, the older allowed kinds removed on opening, PIN digits only, its times)', r === true, r === true ? r : r + ' ' + await p.evaluate(() => window.__voSum)); }
  { const r = await p.evaluate(async () => {
      // Look → Kiosk mode: on (everyone but admins), per admins / others, devices, entity; YAML with several per-person values is kept
      const f = n => editor.querySelector(`ha-form [name=${n}], [data-seg=${n}], [data-chips=${n}]`), put = (n, v) => { // a field, a row of buttons or of chips
        const s = f(n); if (s.dataset.seg) return s.querySelector(`[data-v="${v}"]`).click();
        if (s.dataset.chips) { const want = String(v).split(',').filter(Boolean); for (const x of [...s.querySelectorAll('[data-v]')].map(b => b.dataset.v)) { const b = f(n).querySelector(`[data-v="${x}"]`); if (b.classList.contains('on') !== want.includes(x)) b.click(); } return; }
        s.value = v; s.dispatchEvent(new Event('change')); }, out = {}, wait = ms => new Promise(r => setTimeout(r, ms));
      editor._step = 'look'; editor._render(); await wait(50);
      out.off = !!f('kiosk') && !f('kiosk_admins');
      put('kiosk', 'on'); await wait(50); out.on = editor._config.kiosk === 'non_admins' && !!f('kiosk_admins') && !!f('kiosk_others') && !!f('kiosk_devices') && !!f('kiosk_entity');
      out.hint = /Not needed: the card hides/.test(editor.textContent) && /disable_km/.test(editor.textContent);
      put('kiosk_admins', 'header'); out.admins = JSON.stringify(editor._config.kiosk) === '{"admins":"header"}';
      put('kiosk_devices', 'tablet'); put('kiosk_entity', 'input_boolean.kiosk'); out.more = JSON.stringify(editor._config.kiosk) === '{"admins":"header","devices":["tablet"],"entity":"input_boolean.kiosk"}';
      editor._config.kiosk = { users: { a: 'both', b: 'none' } }; editor._render(); await wait(50);
      out.mixed = !f('kiosk_people') && /kept as written/.test(editor.textContent); put('kiosk_others', 'header');
      out.kept = JSON.stringify(editor._config.kiosk) === '{"others":"header","users":{"a":"both","b":"none"}}';
      put('kiosk', ''); await wait(50); out.cleared = !('kiosk' in editor._config) && !f('kiosk_admins');
      // the way back: admins hidden → a warning; no entity → a Create helper button (an input_boolean, switched on, picked)
      const hass0 = editor._hass, calls = [];
      editor._hass = { ...hass0, user: { id: 'a1', name: 'Mousa', is_admin: true }, callWS: async m => { calls.push(m); return m.type === 'input_boolean/create' ? { id: 'kiosk_mode' } : []; }, callService: async (...a) => { calls.push(a); } };
      editor._config.kiosk = { admins: 'both' }; editor._render(); await wait(50);
      out.warn = /Admins are hidden too/.test(editor.textContent) && /create a helper below/.test(editor.textContent) && !f('kiosk_tile');
      editor.querySelector('[data-kcreate]').click(); await wait(80);
      out.created = calls.some(m => m.type === 'input_boolean/create') && calls.some(c => Array.isArray(c) && c[1] === 'turn_on' && c[2].entity_id === 'input_boolean.kiosk_mode')
        && JSON.stringify(editor._config.kiosk) === '{"admins":"both","entity":"input_boolean.kiosk_mode"}' && !editor.querySelector('[data-kcreate]') && !!f('kiosk_tile') && /or turning off/.test(editor.textContent);
      { const c = f('kiosk_tile'); c.checked = false; c.dispatchEvent(new Event('change')); } out.noTile = JSON.stringify(editor._config.kiosk) === '{"admins":"both","entity":"input_boolean.kiosk_mode","tile":false}';
      editor._config.kiosk = 'non_admins'; editor._render(); await wait(50); out.noWarn = !/Admins are hidden too/.test(editor.textContent);
      editor._hass = hass0; delete editor._config.kiosk; editor._render(); await wait(50);
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('card editor: Look → Kiosk mode (on, admins / others, devices, entity, per-person YAML kept, off, admin warning, Create helper, Modes switch)', r === true, r); }
  check('no page errors (zigbee editor)', !p.errors.length, p.errors.join(' | '));
  await p.close();
  // Zigbee network map: Scan network asks Zigbee2MQTT for the map over MQTT; its answer draws the links and routes
  p = await open('?zigbee=1');
  await p.evaluate(() => card._setTab('system')); await p.waitForTimeout(400);
  { const r = await p.evaluate(async () => {
      const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms)), M = () => R.getElementById('zbmap');
      const out = { card: M().style.display !== 'none' && M().querySelectorAll('.zbn').length === 5 && M().textContent.includes('Scanning'), noLinks: !M().querySelector('.zblk') };
      await wait(500); // the map opened with no map yet: it scans by itself (auto_scan)
      out.asked = (window.calls || []).some(c => c[0] === 'mqtt' && c[1] === 'publish' && c[2].topic === 'zigbee2mqtt/bridge/request/networkmap' && JSON.parse(c[2].payload).type === 'raw') && !!M().querySelector('.zbscanbar');
      const C = '0x00124b0024c1aa01', n = i => `0x00158d0001a2b30${i}`, L = (s, t, q, rel) => ({ source: { ieeeAddr: s }, target: { ieeeAddr: t }, linkquality: q, relationship: rel });
      mqttSend('zigbee2mqtt/bridge/response/networkmap', { status: 'ok', data: { type: 'raw', routes: false, value: {
        nodes: [{ ieeeAddr: C, type: 'Coordinator' }, ...[1, 2, 3, 4].map(i => ({ ieeeAddr: n(i), type: i < 3 ? 'Router' : 'EndDevice' }))],
        links: [L(n(1), C, 182, 1), L(n(2), n(1), 71, 1), L(n(3), n(1), 38, 1), L(n(4), n(2), 150, 1)] } } });
      await wait(800);
      out.drawn = M().querySelectorAll('.zblk').length === 4 && !M().querySelector('.zbscanbar') && M().textContent.includes('Map from');
      out.kept = !!localStorage.getItem('sweet-home-zbmap:zigbee2mqtt');
      out.orphan = !!R.querySelector('#alerts .mrow.zbw[data-dev=zb4]') && R.getElementById('alerts').textContent.includes('Router offline'); // Hallway Motion is behind the offline Garage Relay
      M().querySelector('.zbn[data-dev=zb4]').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true })); await wait(300);
      out.route = [...M().querySelectorAll('.zbhop')].map(x => x.textContent).join(' > ') === 'Hallway Motion > Garage Relay > Kitchen Plug > Coordinator' && M().querySelectorAll('.zblk.hl').length === 3;
      M().querySelector('[data-act=zbmode][data-v=areas]').click(); await wait(300);
      out.areas = [...M().querySelectorAll('.zbarea text')].map(x => x.textContent).includes('Kitchen');
      M().querySelector('[data-act=zball]').click(); await wait(300); out.parentsOnly = M().querySelectorAll('.zblk').length === 4; // every link here is a parent link
      // Names: every device named, none on another; the map widens to fit them
      M().querySelector('[data-act=zbmode][data-v=mesh]').click(); await wait(200);
      const before = M().querySelectorAll('.zbl').length; M().querySelector('[data-act=zbnames]').click(); await wait(300);
      const NB = [...M().querySelectorAll('.zbl')].map(t => t.getBBox()), clash = NB.some((a, i) => NB.some((b, j) => j > i && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height));
      out.names = NB.length === 5 && !clash && localStorage.getItem('sweet-home-zbnames') === '1' || JSON.stringify({ n: NB.length, before, clash });
      M().querySelector('[data-act=zbnames]').click(); await wait(200);
      out.again = !(card._zbAutoAt && Date.now() - card._zbAutoAt < 10e3 && (window.calls || []).filter(c => c[0] === 'mqtt').length > 1); // no second scan within 10 min
      R.querySelector('#zblist [data-dev=zb4]').click(); await wait(200);
      const sh = R.getElementById('sheet'); sh.querySelector('[data-act=zbshow][data-dev=zb4]').click(); await wait(200);
      out.sheetMap = !!sh.querySelector('.zbmap svg .zbn.hl[data-dev=zb4]') && sh.querySelector('.zbseg button.on')?.textContent.includes('Map');
      card._closeSheet();
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('zigbee map: Scan network, the answer draws links and routes, a device behind an offline router, by area, the sheet\'s map', r === true, r); }
  { const r = await p.evaluate(async () => {
      // Zigbee mode on the 3D view: a dot per device in its area's room (the coordinator with the devices that talk to it),
      // arcs for the links, rooms tinted by their worst device; a dot opens the device
      const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms));
      card._setTab('home'); await wait(200);
      const btn = R.querySelector('#modeSeg [data-mode=zigbee]'), out = { button: !!btn };
      btn.click(); await wait(400);
      const Z = card._zb3d(), dots = [...R.querySelectorAll('.zbd')];
      out.dots = dots.length === 4 && !!R.querySelector('.zbd.co') && !!R.querySelector('.zbd.weak[data-dev=zb3]') && !R.querySelector('.zbd[data-dev=zb2]'); // the Garage Relay has no area
      out.coord = Z.nodes.find(n => n.id === 'coord').room === 'kitchen' && Z.rooms.balcony === 'weak';
      out.arcs = card._three.zbLines.length === 2; // Garden → Kitchen Plug → coordinator; the links to the Garage Relay (no area) are left out
      out.legend = R.getElementById('legend').textContent.includes('1 without a room');
      R.querySelector('.zbd[data-dev=zb1]').click(); await wait(200);
      out.opens = !!R.querySelector('#sheet .zbitem.on [data-dev=zb1]'); card._closeSheet();
      R.querySelector('#modeSeg [data-mode=lights]').click(); await wait(200);
      out.gone = !R.querySelector('.zbd') && !card._three.zbLines.length;
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('zigbee mode on the 3D view: devices in their rooms, arcs for the links, a dot opens its device', r === true, r); }
  { const r = await p.evaluate(async () => {
      // the 3D view's modes (view_modes), each tab's card order (card_order), and the wide Zigbee sheet on a desktop
      const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms)), c0 = card._config, out = {};
      const cfg = async c => { card.setConfig({ ...c0, ...c }); await wait(1300); };
      await cfg({ view_modes: ['climate', 'zigbee'] }); card._setTab('home'); await wait(200);
      out.modes = [...R.querySelectorAll('#modeSeg button')].map(b => b.dataset.mode).join() === 'climate,zigbee' && card._mode === 'climate' && card._three.mode === 'climate' && !R.getElementById('modeSeg').hidden;
      await cfg({ view_modes: ['presence'] }); out.one = R.getElementById('modeSeg').hidden && getComputedStyle(R.getElementById('modeSeg')).display === 'none' && card._mode === 'presence' && !R.getElementById('legend').hidden;
      await cfg({ card_order: { system: ['devices', 'zbmap', 'alerts'] } }); card._setTab('system'); await wait(300);
      const ord = id => R.getElementById(id).style.order;
      out.order = [ord('devices'), ord('zbmap'), ord('alerts'), ord('zigbee'), ord('lab')].join() === '0,1,2,5,8';
      const top = id => R.getElementById(id).getBoundingClientRect().top;
      out.shown = top('devices') <= top('alerts') && top('zbmap') < top('alerts');
      await cfg({}); out.reset = R.getElementById('alerts').style.order === '' && card._mode === 'presence'; // the mode picked stays while it is offered
      await cfg({ view_modes: [] }); out.none = R.getElementById('modeSeg').hidden && getComputedStyle(R.getElementById('legend')).display === 'none';
      card._setTab('system'); await wait(200); card._zbOpen(); await wait(300);
      const sh = R.querySelector('#sheet .sheet'); out.wide = sh.classList.contains('wide') && sh.getBoundingClientRect().width > 800;
      card._closeSheet();
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('view_modes picks the 3D view\'s modes (one: no buttons), card_order orders each tab\'s cards, the Zigbee sheet is wide on a desktop', r === true, r); }
  { const r = await p.evaluate(async () => {
      // View only: a non-admin looks but only controls what is allowed; the PIN unlocks the rest until the card is left
      // alone for view_pin_seconds; the PIN pad closes by itself after view_pin_close_seconds without a key
      const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms)), c0 = card._config, H = card._hass._raw || card._hass, out = {};
      const as = async (user, extra) => { card.setConfig({ ...c0, view_only: 'non_admins', view_allow: ['lights'], view_pin: '1234', view_pin_seconds: 2, view_pin_close_seconds: 1, ...extra }); await wait(1300); card.hass = { ...H, user }; await wait(200); };
      const n = () => (window.calls || []).length, last = () => JSON.stringify((window.calls || []).at(-1));
      const pad = () => R.querySelector('#sheet .keypad #voDots'), key = k => R.querySelector(`#sheet [data-act=vopin][data-k="${k}"]`).click();
      await as({ id: 'u1', name: 'Kids', is_admin: false }); card._setTab('home'); await wait(200);
      out.chip = R.getElementById('voChip')?.textContent.includes('View only');
      // edit mode, or a card editor Home Assistant's app keeps connected after leaving it, does not lift the lock
      { const ed = document.body.appendChild(document.createElement('div')); window.__sweetHomeEditor = ed; card.editMode = true; card.hass = card._hass; await wait(50);
        const c1 = n(); await card.call('lock', 'unlock', { entity_id: 'lock.front_door' }).catch(() => {}); await wait(50);
        out.editLocked = card._viewOnly() && n() === c1; card._voCancel?.(); card.editMode = false; delete window.__sweetHomeEditor; ed.remove(); card.hass = card._hass; await wait(1200); }
      let c = n(); await card.call('homeassistant', 'toggle', { entity_id: 'light.kitchen' }); out.allowed = n() === c + 1;
      c = n(); const p1 = card.call('homeassistant', 'toggle', { entity_id: 'switch.coffee_machine' }); await wait(100);
      out.asks = !!pad() && n() === c;
      for (const k of '9999') key(k); await wait(50); out.wrong = n() === c && R.getElementById('voMsg')?.textContent.includes('Wrong');
      for (const k of '1234') key(k); await p1; await wait(100);
      out.unlocked = n() === c + 1 && last().includes('switch.coffee_machine') && !pad() && R.getElementById('voChip')?.dataset.on === '1';
      c = n(); await card.call('lock', 'unlock', { entity_id: 'lock.front_door' }); out.stays = n() === c + 1; // still unlocked
      await wait(2300); out.relocked = !card._unlocked();
      c = n(); const p2 = card.call('lock', 'unlock', { entity_id: 'lock.front_door' }); await wait(100); out.again = !!pad();
      await wait(1200); out.padCloses = !pad() && (await p2) === false && n() === c; // no key for 1 s: the pad closes, nothing done
      let ev = 0; const h = () => ev++; card.addEventListener('hass-more-info', h);
      card.more('lock.front_door'); await wait(100); out.readOnly = ev === 0 && card._info === 'ro:lock.front_door' && R.querySelector('#sheet').textContent.includes('View only'); card._closeSheet();
      card.more('light.kitchen'); await wait(50); out.moreAllowed = ev === 1;
      await as({ id: 'u1', name: 'Kids', is_admin: false }, { view_pin: '' }); c = n();
      await card.call('switch', 'turn_on', { entity_id: 'switch.coffee_machine' }); out.noPin = n() === c && !pad();
      // the car's and the water tab's controls need their own kinds: switches, locks and covers allowed don't unlock them
      await as({ id: 'u1', name: 'Kids', is_admin: false }, { view_pin: '', view_allow: ['switches', 'locks', 'covers', 'climate'], panels: { ...c0.panels, water: { ...c0.panels?.water, pumps: ['switch.well_pump'] } } }); c = n();
      out.kinds = card._viewKind('switch', 'turn_on', { entity_id: 'switch.well_pump' }) === 'water' && card._viewKind('valve', 'open_valve', { entity_id: 'valve.garden' }) === 'water'
        && card._viewKind('lock', 'unlock', { entity_id: 'lock.model_y_lock' }) === 'car' && card._viewKind('homeassistant', 'toggle', { entity_id: 'switch.model_y_charge' }) === 'car' && card._viewKind('switch', 'turn_on', { entity_id: 'switch.coffee_machine' }) === 'switches';
      await card.call('switch', 'turn_on', { entity_id: 'switch.well_pump' }); await card.call('lock', 'unlock', { entity_id: 'lock.model_y_lock' }); out.carWaterLocked = n() === c;
      await card.call('switch', 'turn_on', { entity_id: 'switch.coffee_machine' }); out.switchStill = n() === c + 1;
      out.gate = card._viewKind('cover', 'open_cover', { entity_id: 'cover.driveway_gate' }) === 'gates' && card._viewKind('cover', 'open_cover', { entity_id: 'cover.garage_door' }) === 'gates' && card._viewKind('vacuum', 'start', { entity_id: 'vacuum.robo' }) === 'vacuums'
        && card._viewKind('input_select', 'select_option', { entity_id: 'input_select.irrigate_every' }) === 'selectors' && card._viewKind('todo', 'update_item', { entity_id: 'todo.shopping' }) === 'calendar'
        && card._viewKind('siren', 'turn_on', { entity_id: 'siren.x' }) === 'other';
      c = n(); await card.call('cover', 'open_cover', { entity_id: 'cover.driveway_gate' }); out.gateLocked = n() === c; // covers are allowed
      await as({ id: 'u1', name: 'Kids', is_admin: false }, { view_pin: '', view_allow: ['car', 'water'], panels: { ...c0.panels, water: { ...c0.panels?.water, pumps: ['switch.well_pump'] } } }); c = n();
      await card.call('switch', 'turn_on', { entity_id: 'switch.well_pump' }); await card.call('lock', 'unlock', { entity_id: 'lock.model_y_lock' }); out.carWaterAllowed = n() === c + 2;
      await as({ id: 'a1', name: 'Me', is_admin: true }); c = n(); await card.call('lock', 'unlock', { entity_id: 'lock.front_door' }); out.admin = n() === c + 1 && !R.getElementById('voChip');
      await as({ id: 'a1', name: 'Tablet', is_admin: true }, { view_only: ['tablet'] }); out.byName = card._viewOnly();
      card.removeEventListener('hass-more-info', h); card.setConfig(c0); await wait(1300); card.hass = H;
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('view only: allowed kinds work, the rest asks for the PIN, unlocked until left alone, the PIN pad closes by itself, read-only details', r === true, r); }
  { const r = await p.evaluate(async () => {
      // View only: a locked tab or card stays open to look at, but its controls need the PIN; single devices locked or allowed
      const R = card.shadowRoot, wait = ms => new Promise(r => setTimeout(r, ms)), c0 = card._config, H = card._hass._raw || card._hass, out = {};
      const n = () => (window.calls || []).length;
      const tap = el => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })); el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, composed: true })); }; // down and up: not a long press
      card.setConfig({ ...c0, view_only: 'non_admins', view_allow: ['lights', 'locks', 'switches'], view_pin: '', view_lock_tabs: ['security'], view_lock_cards: ['stage', 'modes'],
        view_lock_entities: ['switch.coffee_machine'], view_allow_entities: ['light.kitchen'] });
      await wait(1300); card.hass = { ...H, user: { id: 'u1', name: 'Kids', is_admin: false } }; await wait(200);
      card._setTab('security'); await wait(200);
      out.tabOpens = R.querySelector('section.tab[data-tab=security]')?.classList.contains('on') !== false && !!R.getElementById('security')?.innerHTML;
      tap(R.getElementById('security')); out.src = card._src?.tab === 'security' && card._src?.card === 'security';
      let c = n(); await card.call('lock', 'unlock', { entity_id: 'lock.front_door' }); out.tabLocked = n() === c; // locks are allowed, the tab is not
      c = n(); await card.call('homeassistant', 'toggle', { entity_id: 'light.kitchen' }); out.allowedInTab = n() === c + 1; // an always-allowed device
      card.more('lock.front_door'); await wait(50); out.readOnly = card._info === 'ro:lock.front_door'; card._closeSheet();
      card._setTab('home'); await wait(200);
      tap(R.getElementById('glance')); c = n(); await card.call('lock', 'unlock', { entity_id: 'lock.front_door' }); out.otherCard = n() === c + 1;
      c = n(); await card.call('switch', 'turn_on', { entity_id: 'switch.coffee_machine' }); out.entityLocked = n() === c; // switches allowed, this one locked
      tap(R.getElementById('modes')); c = n(); await card.call('lock', 'unlock', { entity_id: 'lock.front_door' }); out.cardLocked = n() === c;
      tap(R.getElementById('cv')); out.stage = card._src?.tab === 'home' && card._src?.card === 'stage';
      c = n(); await card.call('light', 'toggle', { entity_id: 'light.hall' }); out.stageLocked = n() === c;
      // a pop-up keeps the card it was opened from
      tap(R.getElementById('glance')); card._openInfo('lights'); await wait(50); const b = R.querySelector('#sheet .sheet'); if (b) tap(b); out.sheetKeeps = card._src?.card === 'glance'; card._closeSheet();
      // without view_allow (an older setting), whatever isn't locked can be controlled; the View only chip still asks for the PIN
      card.setConfig({ ...c0, view_only: 'non_admins', view_pin: '1234', view_lock_tabs: ['security'] }); await wait(1300); card.hass = { ...H, user: { id: 'u1', name: 'Kids', is_admin: false } }; await wait(200);
      card._setTab('home'); await wait(200); tap(R.getElementById('glance'));
      c = n(); await card.call('switch', 'turn_on', { entity_id: 'switch.coffee_machine' }); await card.call('lock', 'unlock', { entity_id: 'lock.front_door' }); out.notLocked = n() === c + 2;
      R.getElementById('voChip')?.click(); await wait(100); out.chipAsks = !!R.querySelector('#sheet .keypad'); card._voCancel();
      // a selector in a locked place: the PIN pad instead of its options
      const sel = Object.keys(H.states).find(id => /^(input_select|select)\./.test(id));
      card._setTab('security'); await wait(200); tap(R.getElementById('security'));
      const btn = Object.assign(document.createElement('button'), { className: 'pick' }); btn.dataset.act = 'select'; btn.dataset.id = sel; R.getElementById('security').appendChild(btn);
      tap(btn); btn.click(); await wait(450);
      out.pickerGated = !!sel && !!R.querySelector('#sheet .keypad') && !R.querySelector('#sheet .opts'); card._voCancel(); btn.remove();
      card._setTab('home'); await wait(200); const btn2 = Object.assign(document.createElement('button'), { className: 'pick' }); btn2.dataset.act = 'select'; btn2.dataset.id = sel; R.getElementById('glance').appendChild(btn2);
      tap(btn2); btn2.click(); await wait(450); out.pickerOpens = !!R.querySelector('#sheet .opts') && !R.querySelector('#sheet .keypad'); card._closeSheet(); btn2.remove();
      // the calendar's New event form and the to-do's Add a task field ask for the PIN first in a locked place
      card.setConfig({ ...c0, view_only: 'non_admins', view_pin: '1234', view_lock_tabs: ['calendar'] }); await wait(1300); card.hass = { ...H, user: { id: 'u1', name: 'Kids', is_admin: false } }; await wait(200);
      card._setTab('calendar'); await wait(300); tap(R.getElementById('calendar'));
      card._cfOpen(); await wait(100); out.newEventGated = !!R.querySelector('#sheet .keypad') && card._info !== 'caladd'; card._voCancel();
      const tdIn = R.querySelector('#todo [data-todof=text]');
      if (tdIn) { tap(tdIn); tdIn.focus(); await wait(100); out.todoGated = !!R.querySelector('#sheet .keypad'); card._voCancel(); }
      // the car's Climate & comfort pop-up: the PIN before it opens in a locked place, opens at once elsewhere
      if (card._carHasClim?.()) {
        card.setConfig({ ...c0, view_only: 'non_admins', view_pin: '1234', view_lock_tabs: ['car'] }); await wait(1300); card.hass = { ...H, user: { id: 'u1', name: 'Kids', is_admin: false } }; await wait(200);
        card._setTab('car'); await wait(300); const ac = R.querySelector('#vehicle [data-kind=carclim]');
        if (ac) { tap(ac); ac.click(); await wait(450); out.carClimGated = !!R.querySelector('#sheet .keypad') && card._info !== 'carclim'; card._voCancel(); }
        else out.carClimButton = false;
        card.setConfig({ ...c0, view_only: 'non_admins', view_pin: '1234' }); await wait(1300); card.hass = { ...H, user: { id: 'u1', name: 'Kids', is_admin: false } }; await wait(200);
        card._setTab('car'); await wait(300); const ac2 = R.querySelector('#vehicle [data-kind=carclim]');
        if (ac2) { tap(ac2); ac2.click(); await wait(450); out.carClimOpens = card._info === 'carclim'; card._closeSheet(); }
      }
      card.setConfig(c0); await wait(1300); card.hass = H;
      return Object.values(out).every(Boolean) || JSON.stringify(out);
    }); check('view only: locked tabs and cards open but need the PIN, locked / allowed devices, the 3D view, pop-ups keep their card, the rest works, selectors ask first', r === true, r); }
  check('no page errors (zigbee map)', !p.errors.length, p.errors.join(' | '));
  await p.close();
} finally { await browser.close(); server.close(); }

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall browser tests passed');
