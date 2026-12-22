// Sweet Home — the Three.js scene: the house in 3D (walls, rooms, furniture, lights, doors, labels, camera)
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { storeys, outline, inRects, roofTop, ROOF_T, roofBreaks, gridLines, pvModules, flatRoofs } from './exterior.js';
import { toColor, lineOf, inPoly, roofHeight, polyArea, zoneWalls, zonePoint, spotLayout, lightRegions } from './model.js';
import { t as tr } from './i18n.js';
import { plantParts } from './plants.js';
import { outerWalls, bulbsAlong, treeSpot, BULB_COLORS } from './christmas.js';
import { MODEL, E, ROOMS, ROOM, WALLS, DOORS, FURN, BADGES, CX, CZ, PLAN_W, PLAN_D, WALL_H, SPAN, tc, esc, ic, clamp, BAD, tempRGB, rgb, COARSE, plugCharger, plugIcon, domIcon, furnName, furnIcon, acMode, acIcon, liteGL } from './core.js';
// metres of floor one texture repeat covers, by surface
const N0 = (v, d) => (v == null || isNaN(Number(v)) ? d : Number(v));
const SURF_REP = { marble: 1.6, tile: 1.2, wood: 2.2, asphalt: 4, patio: 2.4, slabs: 1.8, gravel: 1.2, bark: 1.4, soil: 1.4, decking: 2.2 };

export class HouseScene {
  constructor(THREE, card) {
    this.T = THREE; this.card = card;
    const T = THREE;
    this.vp = card.$('viewport'); this.cv = card.$('cv'); this.lblLayer = card.$('labels');
    const lite = this.lite = liteGL(); // light graphics on GPUs that crash with the full view: 0 full, 1 or 2 (see core.js)
    const r = this.renderer = new T.WebGLRenderer({ canvas: this.cv, antialias: lite < 2, alpha: true, powerPreference: lite ? 'default' : 'high-performance', stencil: true }); // stencil: stairwells
    // battery: 1.5× resolution on touch devices (phones / tablets), 2× on a PC; with no edge smoothing (light step 2),
    // 2× so the edges stay soft (cheap at a phone's size)
    this._prMax = Math.min(window.devicePixelRatio || 1, lite === 2 ? 2 : matchMedia('(pointer: coarse)').matches ? 1.5 : 2);
    r.setPixelRatio(this._prMax); // and at most ~2.4 million pixels drawn (a large view on a PC): see _resize
    r.shadowMap.enabled = !lite; r.shadowMap.type = T.PCFSoftShadowMap;
    // battery: the sun and the furniture never move, so shadows are drawn once and only redrawn while a door moves
    r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = true;
    r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    // Android's WebView (the Home Assistant app) drops the WebGL context when the app goes to the background or runs
    // short of memory: the canvas goes blank (white). The card builds the 3D view again (see the card's _glLost)
    this.lost = false;
    this.cv.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; this.card?._glLost?.(this); });
    this.cv.addEventListener('webglcontextrestored', () => { this.card?._glLost?.(this, true); });
    this.scene = new T.Scene();
    this.cam = new T.PerspectiveCamera(38, 1, 0.1, 200);
    this.mode = 'lights'; this.sel = null; this.hover = null;
    this.rooms = {}; this.pick = []; this.doors = []; this.acs = []; this.stairDots = [];
    this.lv = {}; this.level = card._level ?? 0; this._cl = 0; // one group per floor; only the shown floor is visible
    // default camera: angled 3D view on a PC (mouse), top-down floor plan on phones / tablets (touch)
    this.vmode = card._defView ? card._defView() : 'top'; // Look → default view (per device type, or this device's own)
    this.orbit = { theta: 0, phi: 0.08, radius: 27, target: new T.Vector3(0, 0, 0) };
    this.goal = { theta: 0, phi: 0.08, radius: 27, target: new T.Vector3(0, 0, 0) };
    this.spin = false; this.lastInput = performance.now();
    this.running = true;
    this.ready = this._build();
  }
  // Builds the house in small steps with a pause between them, and compiles the GPU shaders in the background,
  // so the page (tabs, buttons) keeps reacting to taps while "Building your home…" is shown.
  async _build() {
    const T = this.T;
    const breathe = () => new Promise(res => setTimeout(res, 0));
    const steps = MODEL.gltf ? ['_lights', '_ground', '_buildRooms', '_buildGltf', '_buildDoors', '_buildACs', '_labels', '_input'] : ['_lights', '_ground', '_buildRooms', '_buildWalls', '_buildRoof', '_buildFurniture', '_clipToRoof', '_buildDoors', '_buildACs', '_buildExterior', '_labels', '_input'];
    for (const step of steps) { await this[step](); await breathe(); }
    this._rlInit();
    this.ro = new ResizeObserver(() => this._resize()); this.ro.observe(this.vp);
    this._resize();
    try { await this.renderer.compileAsync(this.scene, this.cam); } catch (e) { /* compiled on the first frame instead */ }
    await breathe();
    this.clock = new T.Clock();
    this.io = new IntersectionObserver(es => { this.visible = es[0].isIntersecting; if (this.visible) this._wake?.(); }, { threshold: 0 }); this.io.observe(this.vp);
    this.visible = true;
    this._visW = () => { if (!document.hidden) this._wake?.(); }; document.addEventListener('visibilitychange', this._visW);
    // a watchdog: some phones drop the WebGL context without the event (e.g. after a night in the background)
    this._glDog = setInterval(() => { try { if (!this.lost && this.renderer?.getContext()?.isContextLost()) { this.lost = true; this.card?._glLost?.(this); } } catch (e) { /* gone */ } }, 3000);
    // battery: full frame rate only while the camera / lights / doors are changing or the user is touching the view;
    // ~30 fps for small looping effects (AC airflow, motion rings, pulses); 2 fps when nothing at all moves
    // CPU: the loop no longer asks for a frame 60× a second just to skip most of them — between frames it
    // sleeps on a timer (66 ms for looping effects on phones, 500 ms when idle) and stops completely while the view is
    // off screen, on another tab or the app is in the background. Anything that needs a redraw wakes it: `_dirty = true`,
    // touch input (`lastInput`), coming back into view / to the foreground, resume().
    let acc = 0, timer = null;
    const animDt = matchMedia('(pointer: coarse)').matches ? 1 / 15 : 1 / 30; // looping effects: 15 fps on phones / tablets
    const isActive = () => this._dirty || this._busy || this.spin || performance.now() - this.lastInput < 1500;
    const schedule = ms => {
      if (this.raf) return;
      // PC: back to a frame request every display frame (it skips frames as before) — timer sleeps only on phones
      if (ms <= 4 || !COARSE) { if (timer) { clearTimeout(timer); timer = null; } this.raf = requestAnimationFrame(loop); return; }
      if (!timer) timer = setTimeout(() => { timer = null; if (!this.raf) this.raf = requestAnimationFrame(loop); }, ms);
    };
    this._wake = () => { if (this.running) schedule(0); };
    const loop = () => {
      this.raf = null;
      const dt = this.clock.getDelta();
      if (!this.running || this.held || !this.visible || document.hidden) { this.__dirty = true; return; } // asleep until woken
      acc += dt;
      const act = isActive(), need = act ? 1 / 60 : this._anim ? animDt : 0.5; // at most ~60 fps (a 120 / 144 Hz monitor draws every other frame)
      if (acc >= need - (act ? 0.004 : 0.012)) { this.__dirty = false; try { this._frame(Math.min(acc, 0.1)); } catch (e) { this._frameErr(e); } acc = 0; } // up to 12 ms early is fine
      schedule(isActive() ? 0 : Math.max(0, ((this._anim ? animDt : 0.5) - acc) * 1000 - 17)); // wake one display frame early: the rAF after the timer adds ~16 ms
    };
    this.__dirty = true; this._wake();
  }
  // a frame that throws must not stop the 3D view (it would freeze black): draw what there is and show what went wrong
  _frameErr(e) {
    try { this.renderer.render(this.scene, this.cam); } catch (e2) { /* nothing to draw */ }
    const msg = String(e?.stack || e).split('\n').slice(0, 3).join(' | ');
    if (this._errMsg === msg) return; this._errMsg = msg; console.error('sweet-home: frame', e);
    let el = this.vp.querySelector('.fr-err'); if (!el) { el = document.createElement('div'); el.className = 'fr-err'; el.style.cssText = 'position:absolute;left:8px;right:8px;top:8px;z-index:30;font:11px/1.3 ui-monospace,monospace;color:#fecaca;background:rgba(127,29,29,.85);padding:6px 8px;border-radius:8px;pointer-events:none;white-space:pre-wrap;word-break:break-all'; this.vp.appendChild(el); }
    el.textContent = 'Fehler: ' + msg.slice(0, 400);
  }
  get _dirty() { return this.__dirty; }
  set _dirty(v) { this.__dirty = v; if (v) this._wake?.(); }
  get lastInput() { return this.__lastInput || 0; }
  set lastInput(v) { this.__lastInput = v; this._wake?.(); }
  pause() { this.running = false; }
  resume() { this.running = true; this._wake?.(); }
  // held: a card on the dashboard behind Home Assistant's card editor popup stops drawing (the popup's preview draws)
  hold(v) { v = !!v; if (v === !!this.held) return; this.held = v; if (!v) { this.__dirty = true; this._wake?.(); } }

  w(x, z) { return [x - CX, z - CZ]; }
  // the roofs (`roof`): sloped ceilings that cut the walls and the light along them
  _roofs() { return (this.roofs ||= MODEL.roofs || []); }
  // the group of the floor that is being built (`_cl`)
  _at() {
    const l = this._cl ?? 0; let g = this.lv[l];
    if (!g) { g = this.lv[l] = new this.T.Group(); g.userData.level = l; g.visible = l === this.level; this.scene.add(g); }
    return g;
  }
  // Christmas decorations (`christmas`, see christmas.js): string lights along the outside walls of every floor, a tree
  // with baubles and a star in the living room (no snow inside the 3D view). Built the first time they are turned on,
  // then only shown or hidden. A 3D file (.glb) house gets none.
  setXmas(on) {
    on = !!on; if (on === !!this.xmas) return;
    this.xmas = on; if (on && !this.xm) this._buildXmas();
    for (const g of this.xm?.groups || []) g.visible = on;
    this._dirty = true;
  }
  _buildXmas() {
    const T = this.T, X = this.xm = { groups: [], bulbs: [] }, cl = this._cl;
    const level = l => { this._cl = l; const g = new T.Group(); this._at().add(g); X.groups.push(g); return g; };
    if (!MODEL.gltf) {
      const byLv = {}; for (const b of bulbsAlong(outerWalls(WALLS, ROOMS))) (byLv[b.level] ||= []).push(b);
      const geo = new T.SphereGeometry(0.055, 8, 6), wire = new T.LineBasicMaterial({ color: 0x14532d });
      for (const l in byLv) {
        const list = byLv[l], g = level(Number(l)), y = WALL_H + 0.03;
        const m = new T.InstancedMesh(geo, new T.MeshBasicMaterial({ toneMapped: false }), list.length), M = new T.Matrix4(), c = new T.Color();
        list.forEach((b, i) => { const [x, z] = this.w(b.x, b.z); M.makeTranslation(x, y - 0.03 * Math.abs(Math.sin(i * 1.7)), z); m.setMatrixAt(i, M); m.setColorAt(i, c.setHex(b.c)); });
        m.instanceColor.needsUpdate = true; g.add(m);
        X.bulbs.push({ m, list, base: list.map(b => new T.Color(b.c)) });
        // the wire between the bulbs, one line per wall
        const pts = []; for (let i = 0; i + 1 < list.length; i++) { const [ax, az] = this.w(list[i].x, list[i].z), [bx, bz] = this.w(list[i + 1].x, list[i + 1].z); if (Math.hypot(bx - ax, bz - az) < 0.5) pts.push(ax, y, az, bx, y, bz); }
        if (pts.length) { const lg = new T.BufferGeometry(); lg.setAttribute('position', new T.Float32BufferAttribute(pts, 3)); g.add(new T.LineSegments(lg, wire)); }
      }
      const spot = treeSpot(ROOMS, FURN);
      if (spot) {
        const g = level(spot.level), [x, z] = this.w(spot.x, spot.z), H = Math.min(1.6, Math.max(0.8, WALL_H * 0.82)), tree = new T.Group();
        tree.position.set(x, 0, z); g.add(tree);
        const green = new T.MeshStandardMaterial({ color: 0x1f7a3d, roughness: 0.8 }), trunk = new T.Mesh(new T.CylinderGeometry(0.04, 0.05, H * 0.14, 8), new T.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 }));
        trunk.position.y = H * 0.07; tree.add(trunk);
        const pot = new T.Mesh(new T.CylinderGeometry(0.11, 0.09, H * 0.1, 12), new T.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.6 })); pot.position.y = H * 0.05; tree.add(pot);
        const tiers = [[0.34, 0.42, 0.1], [0.27, 0.36, 0.36], [0.19, 0.3, 0.58]];
        for (const [r, h, y0] of tiers) { const cone = new T.Mesh(new T.ConeGeometry(r * H, h * H, 14), green); cone.position.y = (y0 + h / 2) * H; cone.castShadow = !this.lite; tree.add(cone); }
        const star = new T.Mesh(new T.OctahedronGeometry(0.07 * H, 0), new T.MeshBasicMaterial({ color: 0xffd54a, toneMapped: false })); star.position.y = 0.92 * H; tree.add(star); X.star = star;
        // baubles round the tiers, and a few small lights between them (they twinkle with the walls' lights)
        const list = [], bg = new T.SphereGeometry(0.028 * H, 8, 6);
        tiers.forEach(([r, h, y0], t) => { const n = 7 - t * 2; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2 + t * 0.7, y = y0 + h * 0.18, rr = r * 0.8 * H; /* on the cone, a fifth of the way up the tier */ list.push({ x: Math.cos(a) * rr, y: y * H, z: Math.sin(a) * rr, c: BULB_COLORS[(i + t) % BULB_COLORS.length], phase: i * 1.3 + t }); } });
        const m = new T.InstancedMesh(bg, new T.MeshBasicMaterial({ toneMapped: false }), list.length), M = new T.Matrix4(), c = new T.Color();
        list.forEach((b, i) => { M.makeTranslation(b.x, b.y, b.z); m.setMatrixAt(i, M); m.setColorAt(i, c.setHex(b.c)); });
        m.instanceColor.needsUpdate = true; tree.add(m); X.bulbs.push({ m, list, base: list.map(b => new T.Color(b.c)) });
      }
    }
    this._cl = cl;
  }
  // each frame while the decorations show: the lights twinkle, the star glows (true: keep animating)
  _xmasFrame(dt, tt) {
    const X = this.xm; if (!this.xmas || !X) return false;
    const c = new this.T.Color();
    for (const B of X.bulbs) {
      B.list.forEach((b, i) => { const k = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(tt * 2.2 + b.phase)); B.m.setColorAt(i, c.copy(B.base[i]).multiplyScalar(k)); });
      B.m.instanceColor.needsUpdate = true;
    }
    if (X.star) { X.star.rotation.y = tt * 0.8; X.star.scale.setScalar(1 + 0.12 * Math.sin(tt * 3)); }
    return true;
  }
  setLevel(l) {
    if (this.exOut && this.exg) { this.level = l; this.setExterior(false); }
    this.level = l; for (const k in this.lv) this.lv[k].visible = Number(k) === l;
    this.hover = null; this.hoverF = null; this.renderer.shadowMap.needsUpdate = true; this._dirty = true;
    // each floor framed on its own: switching floors (at the angled view's home, nothing selected) frames the shown one
    if ((this.fitView || this._startA()) && !this.sel && this.vmode !== 'top' && !this._focusR?.() && this._home()) { this.goal.radius = this.baseR; this.goal.target.copy(this.baseT); }
  }
  // a hit counts only when everything above it is shown (the other floors are hidden, not removed)
  _shown(o) { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; }

  // Room lights. three.js lights shine through walls (no shadows from lamps: too costly), so a lamp in one room lit the
  // rooms around it. These lights are drawn by our own code in every lit material: each one lights only its room and
  // what can see into it (`lightRegions`: through doors as far as they are open, openings, missing / half / glass
  // walls). `_rl` gives an object with the same fields the animation sets on a PointLight (intensity, color, position).
  _rl(room, color, distance, decay) {
    const T = this.T, o = new T.Group();
    Object.assign(o, { isRoomLight: true, room, color: new T.Color(color), intensity: 0, distance, decay });
    (this.rls ||= []).push(o); return o;
  }
  // after the build: where each room's light reaches, and the lit materials taught to draw these lights
  _rlInit() {
    const T = this.T;
    const big = [-1e4, -1e4, 1e4, 1e4];
    const regs = MODEL.gltf ? Object.fromEntries(ROOMS.map(r => [r.id, [{ clip: big, core: big, soft: 0, door: -1 }]])) : lightRegions(ROOMS, WALLS, DOORS);
    const wr = q => { const [a, b] = this.w(q[0], q[1]), [c, d] = this.w(q[2], q[3]); return [a, b, c, d]; };
    this.rlReg = {};
    for (const id in regs) this.rlReg[id] = regs[id].map(g => ({ clip: g.clip === big ? big : wr(g.clip), core: g.core === big ? big : wr(g.core), soft: g.soft, D: g.door >= 0 ? this.doors.find(D => D.d === DOORS[g.door]) || null : null }));
    this.rlU = { rlTex: { value: null }, rlN: { value: 0 } };
    this._rlData(64);
    this._rlPatch();
  }
  _rlData(n) { // room for n texels (4 floats each), 256 a row
    const T = this.T, h = Math.ceil(n / 256), tex = new T.DataTexture(new Float32Array(256 * h * 4), 256, h, T.RGBAFormat, T.FloatType);
    tex.magFilter = tex.minFilter = T.NearestFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
    this.rlU.rlTex.value?.dispose?.(); this.rlU.rlTex.value = tex; this.rlCap = 256 * h;
  }
  // every lit material (new ones too: checked again now and then) draws the room lights
  _rlPatch() {
    const U = this.rlU, seen = this._rlSeen ||= new WeakSet(); if (!U) return;
    this.scene.traverse(o => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m.isMeshStandardMaterial || seen.has(m)) continue;
        seen.add(m);
        m.onBeforeCompile = sh => {
          Object.assign(sh.uniforms, U);
          sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRlPos;')
            .replace('#include <project_vertex>', `#include <project_vertex>
  vec4 rlW = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    rlW = batchingMatrix * rlW;
  #endif
  #ifdef USE_INSTANCING
    rlW = instanceMatrix * rlW;
  #endif
  vRlPos = ( modelMatrix * rlW ).xyz;`);
          sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vRlPos;
uniform highp sampler2D rlTex;
uniform int rlN;
vec4 rlAt( int i ) { return texelFetch( rlTex, ivec2( i % 256, i / 256 ), 0 ); }`)
            .replace('#include <lights_fragment_end>', `#if defined( RE_Direct )
  for ( int i = 0; i < rlN; i ++ ) {
    vec4 rC = rlAt( 4 * i + 2 ), rX = rlAt( 4 * i + 3 ); // where its regions are / the box around them
    if ( vRlPos.x < rX.x || vRlPos.x > rX.z || vRlPos.z < rX.y || vRlPos.z > rX.w ) continue;
    vec4 rA = rlAt( 4 * i ), rB = rlAt( 4 * i + 1 );
    vec3 rlL = ( viewMatrix * vec4( rA.xyz, 1.0 ) ).xyz - geometryPosition;
    float rlD = length( rlL );
    if ( rlD >= rA.w ) continue;
    float rlF = 0.0;
    int rs = int( rC.x ), rn = int( rC.y );
    for ( int j = 0; j < rn; j ++ ) {
      vec4 cl = rlAt( rs + 3 * j );
      if ( vRlPos.x < cl.x || vRlPos.x > cl.z || vRlPos.z < cl.y || vRlPos.z > cl.w ) continue;
      vec4 co = rlAt( rs + 3 * j + 1 ), fs = rlAt( rs + 3 * j + 2 );
      vec2 rq = max( max( co.xy - vRlPos.xz, vRlPos.xz - co.zw ), 0.0 );
      float rw = fs.y > 0.0 ? fs.x * ( 1.0 - smoothstep( 0.0, fs.y, length( rq ) ) ) : fs.x;
      rlF = max( rlF, rw );
    }
    if ( rlF <= 0.0 ) continue;
    IncidentLight rlLight;
    rlLight.direction = rlL / rlD;
    rlLight.color = rB.rgb * ( rlF * getDistanceAttenuation( rlD, rA.w, rB.w ) );
    rlLight.visible = true;
    RE_Direct( rlLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
#endif
#include <lights_fragment_end>`);
        };
        m.customProgramCacheKey = () => 'sh-rl';
        m.needsUpdate = true;
      }
    });
  }
  // before each frame: the lights that are on (on the shown floor) and where each one reaches
  _rlUpdate() {
    const U = this.rlU; if (!U) return;
    if (((this._rlTick = (this._rlTick || 0) + 1) % 90) === 0) this._rlPatch();
    const on = (this.rls || []).filter(l => l.intensity > 1e-3 && this.rlReg[l.room] && this._shown(l));
    const rooms = [...new Set(on.map(l => l.room))];
    const n = on.length * 4 + rooms.reduce((a, id) => a + this.rlReg[id].length * 3, 0);
    if (n > this.rlCap) this._rlData(n);
    const tex = U.rlTex.value, d = tex.image.data, at = {}, box = {}, v = new this.T.Vector3();
    let k = on.length * 4;
    for (const id of rooms) {
      const rs = this.rlReg[id], bb = box[id] = [Infinity, Infinity, -Infinity, -Infinity]; at[id] = k;
      for (const g of rs) {
        const f = g.D ? Math.max(clamp(g.D.a, 0, 1), g.D.d.style ? 0.85 : 0) : 1; // light shines through a glass door, shut or not
        if (f > 0) { bb[0] = Math.min(bb[0], g.clip[0]); bb[1] = Math.min(bb[1], g.clip[1]); bb[2] = Math.max(bb[2], g.clip[2]); bb[3] = Math.max(bb[3], g.clip[3]); }
        d.set([...g.clip, ...g.core, f, g.soft, 0, 0], k * 4); k += 3;
      }
    }
    on.forEach((l, i) => {
      l.updateWorldMatrix(true, false); v.setFromMatrixPosition(l.matrixWorld);
      d.set([v.x, v.y, v.z, l.distance, l.color.r * l.intensity, l.color.g * l.intensity, l.color.b * l.intensity, l.decay, at[l.room], this.rlReg[l.room].length, 0, 0, ...box[l.room]], i * 16);
    });
    U.rlN.value = on.length; if (n || this._rlWas) tex.needsUpdate = true; this._rlWas = n;
  }

  _lights() {
    const T = this.T;
    this.hemi = new T.HemisphereLight(0xbfd4ff, 0x1a1f2e, 0.9); this.scene.add(this.hemi);
    const d = this.sun = new T.DirectionalLight(0xffffff, 2.2);
    const S = SPAN * 0.72 + 3; // sun and its shadow box follow the size of the house
    d.position.set(-S, S * 1.55, -S * 0.7); d.castShadow = true;
    d.shadow.mapSize.set(2048, 2048); d.shadow.camera.left = -S; d.shadow.camera.right = S; d.shadow.camera.top = S; d.shadow.camera.bottom = -S;
    d.shadow.camera.near = 1; d.shadow.camera.far = S * 5; d.shadow.bias = -0.0004; d.shadow.normalBias = 0.02; d.shadow.radius = 4;
    this.scene.add(d);
  }

  // a square lattice (trellis): white bars on a clear background, 4 squares a repeat (15 cm)
  _latticeTex() {
    const T = this.T, c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#fff';
    for (let i = 0; i < 4; i++) { const p = Math.round(i * 128 / 4); g.fillRect(p, 0, 7, 128); g.fillRect(0, p, 128, 7); }
    const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 4; return t;
  }
  _tex(kind) {
    const T = this.T; const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
    const rnd = (a, b) => a + Math.random() * (b - a);
    if (kind === 'marble') {
      g.fillStyle = '#e8dfcf'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 14; i++) { g.strokeStyle = `rgba(160,140,115,${rnd(.05, .14)})`; g.lineWidth = rnd(.5, 2); g.beginPath(); g.moveTo(rnd(0, 256), rnd(0, 256)); g.bezierCurveTo(rnd(0, 256), rnd(0, 256), rnd(0, 256), rnd(0, 256), rnd(0, 256), rnd(0, 256)); g.stroke(); }
      g.strokeStyle = 'rgba(120,100,80,.18)'; g.lineWidth = 1.5;
      for (let i = 0; i <= 256; i += 128) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
    } else if (kind === 'carpet') {
      g.fillStyle = '#9097a1'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 9000; i++) { const v = rnd(110, 175) | 0; g.fillStyle = `rgba(${v},${v + 4},${v + 10},.35)`; g.fillRect(rnd(0, 256), rnd(0, 256), 1.5, 1.5); }
    } else if (kind === 'wood') {
      g.fillStyle = '#b08a62'; g.fillRect(0, 0, 256, 256);
      for (let y = 0; y < 256; y += 32) { g.fillStyle = `rgba(${rnd(90, 130) | 0},${rnd(60, 90) | 0},${rnd(30, 50) | 0},.25)`; g.fillRect(0, y, 256, 31); g.fillStyle = 'rgba(60,40,20,.35)'; g.fillRect(0, y + 31, 256, 1); g.fillRect(rnd(0, 256), y, 1, 31); }
      for (let i = 0; i < 400; i++) { g.strokeStyle = `rgba(80,55,30,${rnd(.04, .1)})`; g.beginPath(); const yy = rnd(0, 256); g.moveTo(0, yy); g.lineTo(256, yy + rnd(-3, 3)); g.stroke(); }
    } else if (kind === 'grass') {
      g.fillStyle = '#4d7c3a'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 7000; i++) { g.fillStyle = `rgba(${rnd(40, 110) | 0},${rnd(110, 170) | 0},${rnd(30, 70) | 0},.45)`; g.fillRect(rnd(0, 256), rnd(0, 256), 1.2, rnd(2, 5)); }
    } else if (kind === 'asphalt') {
      g.fillStyle = '#3a3f47'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 9000; i++) { const v = rnd(40, 95) | 0; g.fillStyle = `rgba(${v},${v + 2},${v + 6},.5)`; g.fillRect(rnd(0, 256), rnd(0, 256), 1.4, 1.4); }
    } else if (kind === 'tile') {
      g.fillStyle = '#eef2f6'; g.fillRect(0, 0, 256, 256); g.strokeStyle = 'rgba(100,116,139,.25)'; g.lineWidth = 2;
      for (let i = 0; i <= 256; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
    } else if (kind === 'patio') { // garden surfaces. Patio: 60 cm grey stone tiles, 4 × 4 on one repeat
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const v = rnd(118, 150) | 0; g.fillStyle = `rgb(${v},${v + 3},${v + 6})`; g.fillRect(i * 64, j * 64, 64, 64); for (let k = 0; k < 260; k++) { const u = rnd(-28, 28) | 0; g.fillStyle = `rgba(${v + u},${v + u + 3},${v + u + 6},.55)`; g.fillRect(i * 64 + rnd(0, 64), j * 64 + rnd(0, 64), 2, 2); } }
      g.strokeStyle = 'rgba(55,60,66,.55)'; g.lineWidth = 2; for (let i = 0; i <= 256; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
    } else if (kind === 'slabs') { // paving slabs: warm sandstone rectangles, laid in a stretcher bond
      g.fillStyle = '#6f6658'; g.fillRect(0, 0, 256, 256);
      for (let j = 0; j < 8; j++) for (let i = -1; i < 3; i++) { const v = rnd(170, 215) | 0, x = i * 128 + (j % 2) * 64; g.fillStyle = `rgb(${v},${v - 12 | 0},${v - 30 | 0})`; g.fillRect(x + 1, j * 32 + 1, 126, 30); }
    } else if (kind === 'gravel') {
      g.fillStyle = '#a39886'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 5200; i++) { const v = rnd(120, 225) | 0, r = rnd(1, 2.6); g.fillStyle = `rgb(${v},${v - rnd(4, 14) | 0},${v - rnd(12, 30) | 0})`; g.beginPath(); g.arc(rnd(0, 256), rnd(0, 256), r, 0, 7); g.fill(); }
    } else if (kind === 'bark') {
      g.fillStyle = '#4a2f20'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 1400; i++) { const v = rnd(0.6, 1.25); g.fillStyle = `rgb(${130 * v | 0},${82 * v | 0},${58 * v | 0})`; g.save(); g.translate(rnd(0, 256), rnd(0, 256)); g.rotate(rnd(0, 3.2)); g.fillRect(-rnd(3, 7), -1.5, rnd(6, 14), rnd(2, 4)); g.restore(); }
    } else if (kind === 'soil') {
      g.fillStyle = '#4a3627'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 6000; i++) { const v = rnd(0.6, 1.3); g.fillStyle = `rgba(${92 * v | 0},${68 * v | 0},${48 * v | 0},.6)`; g.fillRect(rnd(0, 256), rnd(0, 256), 2, 2); }
    } else if (kind === 'decking') { // decking boards, about 14 cm wide
      g.fillStyle = '#5a3d27'; g.fillRect(0, 0, 256, 256);
      for (let y = 0; y < 256; y += 16) { const v = rnd(0.85, 1.1); g.fillStyle = `rgb(${170 * v | 0},${118 * v | 0},${78 * v | 0})`; g.fillRect(0, y + 1, 256, 14); for (let k = 0; k < 6; k++) { g.fillStyle = 'rgba(70,45,25,.18)'; g.fillRect(0, y + rnd(2, 14), 256, 1); } }
    } else {
      g.fillStyle = '#b8b1a5'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 4000; i++) { const v = rnd(150, 200) | 0; g.fillStyle = `rgba(${v},${v - 5},${v - 12},.4)`; g.fillRect(rnd(0, 256), rnd(0, 256), 2, 2); }
    }
    const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
    return t;
  }

  _ground() {
    const T = this.T;
    const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
    const grd = g.createRadialGradient(256, 256, 30, 256, 256, 256);
    grd.addColorStop(0, 'rgba(60,90,150,0.55)'); grd.addColorStop(0.6, 'rgba(30,45,90,0.25)'); grd.addColorStop(1, 'rgba(10,15,30,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 512, 512);
    g.strokeStyle = 'rgba(140,170,255,0.08)'; g.lineWidth = 1;
    for (let i = 0; i <= 512; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(512, i); g.stroke(); }
    const mask = g.createRadialGradient(256, 256, 120, 256, 256, 256); mask.addColorStop(0, 'rgba(0,0,0,0)'); mask.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = mask; g.fillRect(0, 0, 512, 512);
    const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace;
    const m = new T.Mesh(new T.PlaneGeometry(Math.max(64, SPAN * 4), Math.max(64, SPAN * 4)), new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = -0.25; m.renderOrder = -3; this.scene.add(m);
    this.gridM = m;
    // base slab: drawn first and without depth, so a stairwell going down below the floor shows through it
    const slab = new T.Mesh(new T.BoxGeometry(PLAN_W + 0.6, 0.5, PLAN_D + 0.6), new T.MeshStandardMaterial({ color: 0x1b2337, roughness: 0.9, depthWrite: false }));
    slab.position.set(PLAN_W / 2 - CX, -0.27, PLAN_D / 2 - CZ); slab.receiveShadow = true; slab.renderOrder = -2; this.scene.add(slab);
    // shadow catcher
    const sc = new T.Mesh(new T.PlaneGeometry(PLAN_W + 24, PLAN_D + 24), new T.ShadowMaterial({ opacity: 0.35 }));
    sc.material.depthWrite = false; sc.renderOrder = -1;
    sc.rotation.x = -Math.PI / 2; sc.position.y = -0.02; sc.receiveShadow = true; this.scene.add(sc);
  }

  _buildRooms() {
    const T = this.T;
    const texCache = {};
    for (const r of ROOMS) {
      this._cl = r.level;
      const grp = new T.Group(); this._at().add(grp);
      const mats = [];
      let minx = 1e9, minz = 1e9, maxx = -1e9, maxz = -1e9, area = 0, sx = 0, sz = 0;
      const rep = SURF_REP[r.floor] || 2.5;
      const floorMat = map => new T.MeshStandardMaterial({ map, roughness: r.floor === 'marble' || r.floor === 'tile' ? 0.35 : r.floor === 'asphalt' ? 0.85 : 0.95, metalness: 0.0, emissive: 0x000000 });
      if (r.poly) { // an outline (slanted or bent edges): one floor slab cut to its shape, with a hole for each stairwell
        const P = r.poly.map(([x, z]) => this.w(x, z)), sh = new T.Shape(P.map(([x, z]) => new T.Vector2(x, -z)));
        for (const [x1, z1, x2, z2] of r.holes || []) { const [a, b] = this.w(x1, z1), [c, d] = this.w(x2, z2); sh.holes.push(new T.Path([new T.Vector2(a, -b), new T.Vector2(c, -b), new T.Vector2(c, -d), new T.Vector2(a, -d)])); }
        texCache[r.floor] = texCache[r.floor] || this._tex(r.floor);
        const map = texCache[r.floor].clone(); map.needsUpdate = true; map.repeat.set(1 / rep, 1 / rep);
        const mat = floorMat(map), m = new T.Mesh(new T.ExtrudeGeometry(sh, { depth: 0.1, bevelEnabled: false }), mat);
        m.rotation.x = -Math.PI / 2; m.position.y = -0.1; m.receiveShadow = true; m.userData.room = r.id;
        grp.add(m); this.pick.push(m); mats.push(mat);
        let a2 = 0; // centroid of the outline
        r.poly.forEach(([x1, z1], i) => { const [x2, z2] = r.poly[(i + 1) % r.poly.length], c = x1 * z2 - x2 * z1; a2 += c; sx += (x1 + x2) * c; sz += (z1 + z2) * c; minx = Math.min(minx, x1); minz = Math.min(minz, z1); maxx = Math.max(maxx, x1); maxz = Math.max(maxz, z1); });
        area = 3 * a2;
      }
      for (const [x1, z1, x2, z2] of (r.poly ? [] : r.floorRects || r.rects)) {
        const w = x2 - x1, d = z2 - z1;
        texCache[r.floor] = texCache[r.floor] || this._tex(r.floor);
        const map = texCache[r.floor].clone(); map.needsUpdate = true;
        map.repeat.set(w / rep, d / rep);
        const mat = floorMat(map);
        const [cx, cz] = this.w((x1 + x2) / 2, (z1 + z2) / 2);
        const yOff = r.id === 'stairs' ? 0 : 0;
        const m = new T.Mesh(new T.BoxGeometry(w - 0.02, 0.1, d - 0.02), mat);
        m.position.set(cx, -0.05 + yOff, cz); m.receiveShadow = true; m.userData.room = r.id;
        grp.add(m); this.pick.push(m); mats.push(mat);
        minx = Math.min(minx, x1); minz = Math.min(minz, z1); maxx = Math.max(maxx, x2); maxz = Math.max(maxz, z2);
        area += w * d; sx += (x1 + x2) / 2 * w * d; sz += (z1 + z2) / 2 * w * d;
      }
      const [ccx, ccz] = r.anchor ? this.w(...r.anchor) : this.w(sx / area, sz / area);
      // outline
      const pts = [];
      if (r.poly) r.poly.forEach(([x1, z1], i) => { const [x2, z2] = r.poly[(i + 1) % r.poly.length], a = this.w(x1, z1), b = this.w(x2, z2); pts.push(a[0], 0.02, a[1], b[0], 0.02, b[1]); });
      for (const [x1, z1, x2, z2] of r.poly ? [] : r.rects) {
        const a = this.w(x1 + 0.08, z1 + 0.08), b = this.w(x2 - 0.08, z2 - 0.08);
        pts.push(a[0], 0.02, a[1], b[0], 0.02, a[1], b[0], 0.02, a[1], b[0], 0.02, b[1], b[0], 0.02, b[1], a[0], 0.02, b[1], a[0], 0.02, b[1], a[0], 0.02, a[1]);
      }
      const og = new T.BufferGeometry(); og.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
      const outline = new T.LineSegments(og, new T.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0 }));
      grp.add(outline);
      // ceiling light: a small glowing bulb just under the wall tops (the walls are cut away) with a soft glow round it that
      // faces the camera, a point light, and a soft pool of light on the floor. Overlapping pools add up, so where two
      // lights meet their colours blend
      const LY = Math.max(0.9, WALL_H - 0.12);
      const lamp = new T.Mesh(new T.SphereGeometry(0.075, 18, 12), new T.MeshStandardMaterial({ color: 0x475569, emissive: 0xffc27a, emissiveIntensity: 0, toneMapped: false }));
      lamp.position.set(ccx, LY, ccz); grp.add(lamp);
      const billboard = m => { m.onBeforeRender = (rr, sc, cm) => m.quaternion.copy(cm.quaternion); return m; };
      const halo = billboard(new T.Mesh(new T.PlaneGeometry(1.6, 1.6), new T.MeshBasicMaterial({ map: this._grad('r'), color: 0xffc27a, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false })));
      halo.position.set(ccx, LY, ccz); halo.scale.setScalar(0.45); grp.add(halo);
      const pl = this._rl(r.id, 0xffb86b, Math.max(maxx - minx, maxz - minz) * 1.3 + 2, 1.4);
      pl.position.set(ccx, LY - 0.05, ccz); grp.add(pl);
      const poolR = Math.max(1, Math.min(2.4, Math.min(maxx - minx, maxz - minz) * 0.62)), poolGeo = new T.PlaneGeometry(poolR * 2, poolR * 2);
      const poolOf = (x, z) => { const m = new T.Mesh(poolGeo, new T.MeshBasicMaterial({ map: this._grad('r'), color: 0xffc27a, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false })); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.035, z); m.renderOrder = 2; grp.add(m); return m; };
      const pool = poolOf(ccx, ccz);
      // presence ring
      const ring = new T.Mesh(new T.RingGeometry(0.55, 0.7, 48), new T.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.set(ccx, 0.04, ccz); grp.add(ring);
      const [bx0, bz0] = this.w(minx, minz), [bx1, bz1] = this.w(maxx, maxz);
      this.rooms[r.id] = { r, mats, outline, lamp, halo, pl, pool, ring, cx: ccx, cz: ccz, box: [bx0, bz0, bx1, bz1], lit: 0, litT: 0, motion: 0, temp: null, col: new T.Color(1, 1, 1), hl: 0,
        tint: new T.Color(0xffb86b), tintT: new T.Color(0xffb86b), tk: 0, tkT: 0 }; // tint: the colour of its ceiling lights (tk: how much it shows)
      // two or more ceiling lights: each one has its own lamp, where its place (`light_place`) puts it
      if (r.places?.center) this.rooms[r.id].cl = r.places.center.map(({ id: lid, zone, pts }) => {
        const [x, z] = zone === 'c' ? [ccx, ccz] : this.w(...pts[0]);
        const m = new T.Mesh(lamp.geometry, new T.MeshStandardMaterial({ color: 0x475569, emissive: 0xffc27a, emissiveIntensity: 0, toneMapped: false })); m.position.set(x, LY, z); grp.add(m);
        const h = billboard(new T.Mesh(halo.geometry, new T.MeshBasicMaterial({ map: this._grad('r'), color: 0xffc27a, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }))); h.position.set(x, LY, z); h.scale.setScalar(0.45); grp.add(h);
        const p = this._rl(r.id, 0xffb86b, Math.max(maxx - minx, maxz - minz) + 2, 1.4); p.position.set(x, LY - 0.05, z); grp.add(p);
        // its own pool, smaller when there are several so each colour keeps its own patch
        const fp = poolOf(x, z); fp.scale.setScalar(r.places.center.length > 2 ? 0.7 : 0.85);
        // garden lights: a pedestal is a short post with a glowing head, a wall lantern a small box with a roof and its glass
        // lit, an uplight a disc set in the ground with a soft beam going up. Each keeps the bulb, glow, light and pool
        const style = r.lightStyle?.[lid]; let beam = null;
        if (style) {
          const dark = new T.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.5, metalness: 0.5 });
          const y = style === 'pedestal' ? 0.62 : style === 'wall' ? 1.05 : 0.05;
          if (style === 'pedestal') { const post = new T.Mesh(new T.CylinderGeometry(0.045, 0.06, 0.58, 12), dark); post.position.set(x, 0.29, z); grp.add(post); const cap = new T.Mesh(new T.CylinderGeometry(0.1, 0.07, 0.04, 14), dark); cap.position.set(x, 0.72, z); grp.add(cap); }
          if (style === 'wall') { const box = new T.Mesh(new T.BoxGeometry(0.16, 0.26, 0.16), dark); box.position.set(x, y, z); grp.add(box); const roof = new T.Mesh(new T.ConeGeometry(0.14, 0.1, 4), dark); roof.rotation.y = Math.PI / 4; roof.position.set(x, y + 0.18, z); grp.add(roof); }
          if (style === 'uplight') {
            const rim = new T.Mesh(new T.CylinderGeometry(0.11, 0.11, 0.03, 18), dark); rim.position.set(x, 0.015, z); grp.add(rim); m.scale.set(1, 0.35, 1);
            beam = new T.Mesh(new T.ConeGeometry(0.45, 1.3, 20, 1, true), new T.MeshBasicMaterial({ map: this._grad('v'), color: 0xffc27a, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false }));
            beam.rotation.x = Math.PI; beam.position.set(x, 0.7, z); grp.add(beam);
          }
          m.position.y = y + (style === 'pedestal' ? 0.02 : 0); h.position.y = m.position.y; h.scale.setScalar(style === 'uplight' ? 0.3 : 0.38); p.position.y = Math.max(0.3, y); p.distance = 4.5;
          fp.scale.setScalar(style === 'uplight' ? 0.35 : style === 'pedestal' ? 0.6 : 0.75);
          // a garden light standing in a raised bed or on a path sits on top of it
          const top = zone === 'c' ? 0 : FURN.reduce((a, f) => (f.type === 'planter' || f.type === 'path') && (f.level ?? 0) === (r.level ?? 0) && pts[0][0] >= Math.min(f.x0, f.x1) && pts[0][0] <= Math.max(f.x0, f.x1) && pts[0][1] >= Math.min(f.z0, f.z1) && pts[0][1] <= Math.max(f.z0, f.z1) ? Math.max(a, f.type === 'planter' ? N0(f.h, 0.45) - 0.05 : N0(f.h, 0.03)) : a, 0);
          if (top) for (const o of grp.children.slice(-8)) if (o.position && Math.abs(o.position.x - x) < 0.01 && Math.abs(o.position.z - z) < 0.01) o.position.y += top;
        }
        return { id: lid, lamp: m, halo: h, pl: p, pool: fp, beam, t: 0, l: 0, col: new T.Color(0xffc27a), colT: new T.Color(0xffc27a), ck: 0, ckT: 0 };
      });
      // the room's own flush lamp in the middle only when a ceiling light uses it: not when its lights are all placed
      // lamps, hanging lights, spots or strips (a room with no lights keeps it, as before)
      const kinds = (r.lights || []).map(l => r.lightFx?.[l] || 'center');
      if (kinds.length && (r.places?.center || !kinds.includes('center'))) { lamp.visible = false; halo.visible = false; pool.visible = false; }
      if (r.lightFx) this._buildLightFx(this.rooms[r.id]);
    }
  }

  // Light effects for rooms with `lightFx`: LED strips (cove line at the wall tops + floor glow along those walls),
  // ceiling spot lights (ring in wide areas, single line in narrow corridors) and a TV backlight glow.
  // Works per rectangle so L-shaped rooms get the effect on every arm; `stripSides` is a string, or one string per rect.
  // soft gradient textures for light effects: 'v' = bright top → clear bottom (wall wash, top 65 %),
  // 'h' / 'w' = bright centre line → clear edges across the short side (halo ribbons, horizontal / vertical in plan)
  _grad(kind) {
    const T = this.T, k = this._gradTex || (this._gradTex = {}); if (k[kind]) return k[kind];
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    let gr;
    if (kind === 'r') { gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); [[0, 1], [0.18, 0.78], [0.4, 0.4], [0.65, 0.13], [0.85, 0.03], [1, 0]].forEach(([o, a]) => gr.addColorStop(o, `rgba(255,255,255,${a})`)); } // 'r': soft round falloff (light pools, glows)
    else if (kind === 'v') { gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.1, 'rgba(255,255,255,.6)'); gr.addColorStop(0.45, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); } // v1.21.12: shorter (was 65 %)
    else { gr = kind === 'h' ? g.createLinearGradient(0, 0, 0, 128) : g.createLinearGradient(0, 0, 128, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); }
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return (k[kind] = t);
  }
  _buildLightFx(R) {
    const T = this.T; const r = R.r; const types = Object.values(r.lightFx);
    R.stripCol = new T.Color(0xffb86b); R.tvCol = new T.Color(0x7dd3fc);
    R.stripL = 0; R.tvL = 0; R.stripT = 0; R.tvT = 0; R.spotT = 0; R.spotL = 0;
    const runs = r.stripRuns || {}, runIds = (r.lights || []).filter(l => r.lightFx[l] === 'strip' && runs[l]);
    if (r.places?.strip || runIds.length) { // one strip per light, each on its own walls, or along its own exact run (strip_runs)
      const list = r.places?.strip || (r.lights || []).filter(l => r.lightFx[l] === 'strip').map(id => ({ id, zone: null }));
      R.strips = list.map(({ id, zone }) => {
        const col = new T.Color(0xffb86b);
        if (runs[id]) return { id, col, L: 0, T: 0, ...this._stripRun(R, col, runs[id]) };
        if (!zone) return { id, col, L: 0, T: 0, ...this._stripSet(R, col, i => Array.isArray(r.stripSides) ? (r.stripSides[i] || '') : (r.stripSides || 'nesw'), null, [R.cx, R.cz]) };
        const wl = zoneWalls(zone);
        return { id, col, L: 0, T: 0, ...this._stripSet(R, col, () => wl, wl, this.w(...zonePoint(r.rects, r.poly, zone))) };
      });
    }
    else if (types.includes('strip')) R.strip = this._stripSet(R, R.stripCol, i => Array.isArray(r.stripSides) ? (r.stripSides[i] || '') : (r.stripSides || 'nesw'), null, [R.cx, R.cz]);
    if (r.places?.spots) R.spotSets = r.places.spots.map(({ id, pts }) => { // one set per light, each where its place puts it
      const mx = pts.reduce((a, p) => a + p[0], 0) / (pts.length || 1), mz = pts.reduce((a, p) => a + p[1], 0) / (pts.length || 1);
      return { id, L: 0, T: 0, ...this._spotSet(R, pts, pts.length ? this.w(mx, mz) : [R.cx, R.cz]) };
    });
    else if (types.includes('spots')) R.spots = this._spotSet(R, spotLayout(r.poly && r.rects.length > 4 ? r.rects.slice(0, 1) : r.rects), [R.cx, R.cz]);
    if (r.places?.pendant) R.pd = r.places.pendant.map(({ id, pts }) => ({ id, L: 0, T: 0, col: new T.Color(0xffc27a), ...this._pendant(R, pts[0]) }));
    // TV backlight: a glow on the wall behind the TV plus a little coloured light
    if (r.tvGlow) { // LED strip around the TV: a thin glowing frame on the TV's back edges + its wash on the wall
      const G = r.tvGlow, PW = G.w + 1.3, PH = G.h + 1.0;
      const tc = document.createElement('canvas'); tc.width = 512; tc.height = Math.round(512 * PH / PW); const tg = tc.getContext('2d');
      const rw = G.w / PW * tc.width, rh = G.h / PH * tc.height, rx = (tc.width - rw) / 2, ry = (tc.height - rh) / 2;
      tg.strokeStyle = '#fff'; tg.shadowColor = '#fff';
      for (const [blur, lw, a] of [[60, 18, 0.5], [30, 10, 0.7], [12, 5, 1]]) { tg.globalAlpha = a; tg.shadowBlur = blur; tg.lineWidth = lw; tg.strokeRect(rx, ry, rw, rh); }
      const tvPlane = new T.Mesh(new T.PlaneGeometry(PW, PH), new T.MeshBasicMaterial({ map: new T.CanvasTexture(tc), color: R.tvCol, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false }));
      const [tx, tz] = this.w(G.x, G.z), cy = G.y + G.h / 2;
      // facing (from the room's TV piece): the way the screen looks; the glow sits on its back, towards the wall.
      // A tv_glow written by hand has no facing and keeps its old placement (a TV along x, light on its -z side).
      const fc = G.facing, ew = fc === 'e' || fc === 'w', back = fc ? { n: [0, 1], s: [0, -1], e: [-1, 0], w: [1, 0] }[fc] || [0, 1] : null;
      if (back) tvPlane.position.set(tx + back[0] * 0.04, cy, tz + back[1] * 0.04); else tvPlane.position.set(tx, cy, tz + 0.04);
      if (ew) tvPlane.rotation.y = Math.PI / 2;
      this._at().add(tvPlane);
      const sm = new T.MeshBasicMaterial({ color: R.tvCol, transparent: true, opacity: 0, toneMapped: false });
      const t = 0.03, strips = [[G.w + t, t, 0, G.h / 2], [G.w + t, t, 0, -G.h / 2], [t, G.h, -G.w / 2, 0], [t, G.h, G.w / 2, 0]].map(([w, h, ox, oy]) => {
        const m = new T.Mesh(ew ? new T.BoxGeometry(0.02, h, w) : new T.BoxGeometry(w, h, 0.02), sm);
        if (ew) m.position.set(tx, cy + oy, tz + ox); else m.position.set(tx + ox, cy + oy, tz); this._at().add(m); return m;
      });
      const tpl = this._rl(r.id, R.tvCol, 6, 1.2);
      if (back) tpl.position.set(tx + back[0] * 0.35, cy, tz + back[1] * 0.35); else tpl.position.set(tx, cy, tz - 0.35);
      this._at().add(tpl);
      R.tv = { plane: tvPlane, pl: tpl, sm };
    }
  }

  // an LED strip along an exact run (behind a sofa, under a bench, along a shelf): the glowing line itself
  // `height` m up, a soft glow round it on whatever is behind, a glow on the ground along it, and a little light
  _stripRun(R, col, { from, to, height }) {
    const T = this.T, [x1, z1] = from, [x2, z2] = to, len = Math.hypot(x2 - x1, z2 - z1) || 0.1, ang = Math.atan2(z2 - z1, x2 - x1), y = Math.max(0.03, height);
    const [mx, mz] = this.w((x1 + x2) / 2, (z1 + z2) / 2);
    const lineMat = new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, toneMapped: false });
    const bar = new T.Mesh(new T.BoxGeometry(len, 0.025, 0.025), lineMat); bar.position.set(mx, y, mz); bar.rotation.y = -ang; this._at().add(bar);
    const soft = (w, h, tex) => new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: this._grad(tex), color: col.clone(), transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false }));
    const wash = soft(len + 0.2, Math.min(0.7, y + 0.2), 'h'); wash.position.set(mx, y, mz); wash.rotation.y = -ang; this._at().add(wash); // upright: lights what is behind it
    const floor = soft(len + 0.4, 0.9, 'h'); floor.rotation.order = 'YXZ'; floor.rotation.y = -ang; floor.rotation.x = -Math.PI / 2; floor.position.set(mx, 0.03, mz); this._at().add(floor);
    const ribbon = soft(len + 0.2, 0.3, 'h'); ribbon.rotation.order = 'YXZ'; ribbon.rotation.y = -ang; ribbon.rotation.x = -Math.PI / 2; ribbon.position.set(mx, y + 0.01, mz); this._at().add(ribbon);
    const pl = this._rl(R.r.id, col, Math.max(2.5, len + 1.5), 1.4); pl.position.set(mx, y + 0.15, mz); this._at().add(pl);
    return { planes: [floor], washes: [wash], ribbons: [ribbon], lineMat, pl };
  }
  // one LED strip: its glow on the floor, the wash down the walls and the halo at their tops, along the sides `sidesOf(i)`
  // gives for rectangle i (an outline: along its edges, only those facing `walls` when given), in colour `col`
  _stripSet(R, col, sidesOf, walls, at) {
    const T = this.T, r = R.r, span = Math.max(...r.rects.map(([a, b, c, d]) => Math.max(c - a, d - b)));
    const lineMat = new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, toneMapped: false });
    const planes = [], washes = [], ribbons = [];
    if (r.poly) { // an outline: the strip follows every edge (slanted and bent ones too)
      const P = polyArea(r.poly) >= 0 ? r.poly : [...r.poly].reverse(), inset = 0.12;
      const glow = (len, wd, x, y, z, ang, tex) => { const m = new T.Mesh(new T.PlaneGeometry(len, wd), new T.MeshBasicMaterial({ map: this._grad(tex), color: col.clone(), transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending })); m.rotation.order = 'YXZ'; m.rotation.y = -ang; m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); this._at().add(m); return m; };
      P.forEach(([x1, z1], i) => {
        const [x2, z2] = P[(i + 1) % P.length], L = Math.hypot(x2 - x1, z2 - z1); if (L < 0.05) return;
        const dx = (x2 - x1) / L, dz = (z2 - z1) / L, ix = -dz, iz = dx, ang = Math.atan2(dz, dx); // (ix, iz): into the room
        if (walls && !walls.includes(Math.abs(iz) >= Math.abs(ix) ? (iz > 0 ? 'n' : 's') : (ix > 0 ? 'w' : 'e'))) return; // a strip on some walls only
        let runs = [[0, L]];
        if (r.stripMode === 'walls') { // only where a wall stands on this edge
          const me = lineOf(x1, z1, x2, z2), t0 = x1 * me.dx + z1 * me.dz, s = dx * me.dx + dz * me.dz;
          runs = WALLS.filter(q => (q[5] ?? 0) === r.level && q[4] !== 'rail').map(q => [q, lineOf(q[0], q[1], q[2], q[3])])
            .filter(([, l]) => l && Math.abs(l.ang - me.ang) < 2e-3 && Math.abs(l.c - me.c) < 0.03)
            .map(([, l]) => [(l.a - t0) * s, (l.b - t0) * s].sort((u, v) => u - v)).map(([a, b]) => [Math.max(0, a), Math.min(L, b)]).filter(([a, b]) => b - a > 0.05);
        }
        for (const [a, b] of runs) {
          const len = b - a, m = (a + b) / 2, cx = x1 + dx * m, cz = z1 + dz * m;
          const [fx, fz] = this.w(cx + ix * 0.3, cz + iz * 0.3); planes.push(glow(len, 0.6, fx, 0.025, fz, ang, 'v'));
          const [wx, wz] = this.w(cx + ix * inset, cz + iz * inset);
          const wash = new T.Mesh(new T.PlaneGeometry(len, WALL_H - 0.18), new T.MeshBasicMaterial({ map: this._grad('v'), color: col.clone(), transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide }));
          wash.position.set(wx, (WALL_H - 0.18) / 2, wz); wash.rotation.y = -ang; this._at().add(wash); washes.push(wash);
          const [rx, rz] = this.w(cx + ix * 0.3, cz + iz * 0.3); ribbons.push(glow(len, 0.36, rx, WALL_H - 0.14, rz, ang, 'h'));
        }
      });
    }
    (r.poly ? [] : r.rects).forEach(([x1, z1, x2, z2], ri) => {
      const sides = sidesOf(ri); if (!sides) return;
      // floor glow: transparent in the middle, bright along the chosen edges (edge width kept ~0.9 m in world units)
      const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.globalCompositeOperation = 'lighter';
      const dx = Math.min(80, 256 * 0.6 / (x2 - x1)), dz = Math.min(80, 256 * 0.6 / (z2 - z1)); // v1.20.0: 0.6 m edge, was 0.9 m
      const edge = (ax, ay, bx, by, rx, ry, rw, rh) => { const gr = g.createLinearGradient(ax, ay, bx, by); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(rx, ry, rw, rh); };
      // where along each side the strip runs: the whole side, or (strip_mode: walls) only where there is a wall
      const runs = sd => {
        const horiz = sd === 'n' || sd === 's', lo = horiz ? x1 : z1, hi = horiz ? x2 : z2;
        if (r.stripMode !== 'walls') return [[lo, hi]];
        const line = { n: z1, s: z2, w: x1, e: x2 }[sd], on = v => Math.abs(v - line) < 0.03;
        const segs = WALLS.filter(q => (q[5] ?? 0) === r.level && q[4] !== 'rail' && (horiz ? on(q[1]) && on(q[3]) : on(q[0]) && on(q[2])))
          .map(q => (horiz ? [Math.min(q[0], q[2]), Math.max(q[0], q[2])] : [Math.min(q[1], q[3]), Math.max(q[1], q[3])]))
          .map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)]).filter(([a, b]) => b - a > 0.05).sort((u, v) => u[0] - v[0]);
        const out = []; for (const q of segs) { const l = out[out.length - 1]; if (l && q[0] <= l[1] + 0.02) l[1] = Math.max(l[1], q[1]); else out.push([...q]); }
        return out;
      };
      const px256 = (v, a, b) => (v - a) / (b - a) * 256;
      for (const [a, b] of sides.includes('n') ? runs('n') : []) { const u = px256(a, x1, x2), v = px256(b, x1, x2); edge(0, 0, 0, dz, u, 0, v - u, dz); }
      for (const [a, b] of sides.includes('s') ? runs('s') : []) { const u = px256(a, x1, x2), v = px256(b, x1, x2); edge(0, 256, 0, 256 - dz, u, 256 - dz, v - u, dz); }
      for (const [a, b] of sides.includes('w') ? runs('w') : []) { const u = px256(a, z1, z2), v = px256(b, z1, z2); edge(0, 0, dx, 0, 0, u, dx, v - u); }
      for (const [a, b] of sides.includes('e') ? runs('e') : []) { const u = px256(a, z1, z2), v = px256(b, z1, z2); edge(256, 0, 256 - dx, 0, 256 - dx, u, dx, v - u); }
      const plane = new T.Mesh(new T.PlaneGeometry(x2 - x1 - 0.1, z2 - z1 - 0.1), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), color: col.clone(), transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }));
      const [px, pz] = this.w((x1 + x2) / 2, (z1 + z2) / 2); plane.rotation.x = -Math.PI / 2; plane.position.set(px, 0.025, pz); this._at().add(plane); planes.push(plane);
      // the strip itself: thin glowing bars along the inside of the wall tops
      const bar = (ax, az, bx, bz) => {
        const len = Math.hypot(bx - ax, bz - az); const horiz = az === bz;
        const m = new T.Mesh(new T.BoxGeometry(horiz ? len : 0.04, 0.04, horiz ? 0.04 : len), lineMat);
        const [mx, mz] = this.w((ax + bx) / 2, (az + bz) / 2); m.position.set(mx, WALL_H - 0.12, mz); this._at().add(m); // v1.21.12: below the wall top (was -0.05)
      };
      const i = 0.1;
      // v1.21.13: the solid strip bars are no longer drawn  — the halo + wall glow show where the strip is.
      // `bar` is kept for reference; lineMat still carries the strip colour for the other parts.
      // v1.20.0 cove look: light washing down the inside of each wall (bright under the strip, fading towards the floor)
      // and a soft halo ribbon around the strip itself, so it reads as a glowing line from above as well
      for (const sd of sides) for (const [ra, rb] of 'nesw'.includes(sd) ? runs(sd) : []) {
        const horiz = sd === 'n' || sd === 's', lo = horiz ? x1 : z1, hi = horiz ? x2 : z2;
        const a = ra <= lo + 0.01 ? ra + i : ra, b = rb >= hi - 0.01 ? rb - i : rb, len = b - a; if (len < 0.08) continue;
        const mid = (a + b) / 2;
        const lx = sd === 'w' ? x1 + i + 0.02 : sd === 'e' ? x2 - i - 0.02 : mid, lz = sd === 'n' ? z1 + i + 0.02 : sd === 's' ? z2 - i - 0.02 : mid;
        const rotY = { n: 0, s: Math.PI, w: Math.PI / 2, e: -Math.PI / 2 }[sd];
        // under a sloped ceiling (`roof`) the strip runs at the top of the lower wall: a wall that crosses the slope is
        // lit in short pieces, each as high as the ceiling over it, and the slope above a knee wall gets the glow too
        const lvl = this._cl ?? 0, roofs = this._roofs().filter(q => q.level === lvl), ceil = (px, pz) => Math.min(WALL_H, roofHeight(roofs, lvl, px, pz));
        const pt = v => (horiz ? [v, lz] : [lx, v]), hA = ceil(...pt(a)), hB = ceil(...pt(b)), hM = ceil(...pt(mid));
        const steps = !roofs.length || (Math.abs(hA - hB) < 0.01 && Math.abs(hA - hM) < 0.01) ? 1 : Math.ceil(len / 0.25);
        for (let k = 0; k < steps; k++) {
          const pa = a + len * k / steps, pb = a + len * (k + 1) / steps, pm = (pa + pb) / 2, pl = pb - pa, H = ceil(...pt(pm)); if (H < 0.35) continue;
          const [wx, wz] = this.w(...pt(pm));
          const wash = new T.Mesh(new T.PlaneGeometry(pl + (steps > 1 ? 0.01 : 0), H - 0.18), new T.MeshBasicMaterial({ map: this._grad('v'), color: col.clone(), transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide }));
          wash.position.set(wx, (H - 0.18) / 2, wz); wash.rotation.y = rotY; this._at().add(wash); washes.push(wash);
          const ribbon = new T.Mesh(new T.PlaneGeometry(horiz ? pl : 0.36, horiz ? 0.36 : pl), new T.MeshBasicMaterial({ map: this._grad(horiz ? 'h' : 'w'), color: col.clone(), transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }));
          const [rx, rz] = this.w(sd === 'w' ? x1 + i + 0.2 : sd === 'e' ? x2 - i - 0.2 : pt(pm)[0], sd === 'n' ? z1 + i + 0.2 : sd === 's' ? z2 - i - 0.2 : pt(pm)[1]);
          ribbon.rotation.x = -Math.PI / 2; ribbon.position.set(rx, H - 0.14, rz); this._at().add(ribbon); ribbons.push(ribbon);
        }
        const Rf = roofs.find(q => (q.ridge === 'x') === horiz);
        if (Rf && steps === 1 && hM < WALL_H - 0.05 && hM >= 0.35) { // the light washing up the slope from the strip, fading as it rises
          const side = (horiz ? lz : lx) < Rf.at ? -1 : 1, tan = Rf.tan[side < 0 ? 0 : 1], v0 = horiz ? lz : lx, [vlo, vhi] = horiz ? [z1, z2] : [x1, x2];
          const v1 = Math.min(vhi, Math.max(vlo, Rf.at + side * Math.max(0, (Rf.height - WALL_H) / tan)));
          if (Math.abs(v1 - v0) > 0.1) {
            const P = (u, v, y) => { const [px, pz] = this.w(...(horiz ? [u, v] : [v, u])); return [px, y - 0.03, pz]; };
            const g = new T.BufferGeometry();
            g.setAttribute('position', new T.Float32BufferAttribute([...P(a, v0, hM), ...P(b, v0, hM), ...P(b, v1, Math.min(WALL_H, hM + Math.abs(v1 - v0) * tan)), ...P(a, v1, Math.min(WALL_H, hM + Math.abs(v1 - v0) * tan))], 3));
            g.setAttribute('uv', new T.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
            const up = new T.Mesh(g, new T.MeshBasicMaterial({ map: this._grad('v'), color: col.clone(), transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide }));
            this._at().add(up); washes.push(up);
          }
        }
      }
    });
    const spl = this._rl(R.r.id, col, span * 1.1, 1.2); spl.position.set(at[0], WALL_H - 0.3, at[1]); this._at().add(spl);
    return { planes, washes, ribbons, lineMat, pl: spl };
  }
  // a hanging (pendant) light at plan point [x, z]: a canopy on the ceiling, a thin cord, a dome shade (stone white
  // outside, glowing inside) with a bulb at its mouth, a soft cone of light under it and a pool of light on the floor
  _pendant(R, [x, z]) {
    const T = this.T, [px, pz] = this.w(x, z), top = 2.25, low = Math.min(1.75, Math.max(1.25, WALL_H + 0.15)), sh = 0.3; // the shade's mouth at `low`
    const g = new T.Group(); g.position.set(px, 0, pz); this._at().add(g);
    const metal = new T.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.35, metalness: 0.6 });
    const canopy = new T.Mesh(new T.CylinderGeometry(0.1, 0.12, 0.04, 24), metal); canopy.position.y = top; g.add(canopy);
    const cord = new T.Mesh(new T.CylinderGeometry(0.008, 0.008, top - (low + sh), 6), new T.MeshStandardMaterial({ color: 0x111827, roughness: 0.8 }));
    cord.position.y = (top + low + sh) / 2; g.add(cord);
    // the shade: a dome turned on a lathe (outside dark, inside lit), with a small collar where the cord meets it
    const prof = [[0.03, sh], [0.07, sh - 0.01], [0.14, sh - 0.06], [0.21, sh - 0.15], [0.255, sh - 0.25], [0.27, 0]].map(([a, b]) => new T.Vector2(a, b));
    const shadeGeo = new T.LatheGeometry(prof, 40);
    // the lathe's faces (and normals) look inwards: the outside is their back side, with its normals turned out
    const outerGeo = shadeGeo.clone(), nrm = outerGeo.attributes.normal;
    for (let i = 0; i < nrm.array.length; i++) nrm.array[i] = -nrm.array[i];
    const shade = new T.Mesh(outerGeo, new T.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.5, metalness: 0.15, side: T.BackSide })); shade.position.y = low; shade.castShadow = true; g.add(shade);
    const inner = new T.MeshStandardMaterial({ color: 0xf8e7c8, emissive: 0xffc27a, emissiveIntensity: 0, side: T.FrontSide, roughness: 0.6 });
    const lining = new T.Mesh(shadeGeo, inner); lining.position.y = low; lining.scale.setScalar(0.985); g.add(lining);
    const collar = new T.Mesh(new T.CylinderGeometry(0.035, 0.035, 0.05, 16), metal); collar.position.y = low + sh + 0.02; g.add(collar);
    const bulbMat = new T.MeshStandardMaterial({ color: 0xfff7ed, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: 0.2 });
    const bulb = new T.Mesh(new T.SphereGeometry(0.06, 20, 14), bulbMat); bulb.position.y = low + 0.07; g.add(bulb);
    const beamMat = new T.MeshBasicMaterial({ color: 0xffd9a8, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide });
    const beam = new T.Mesh(new T.ConeGeometry(0.75, low, 32, 1, true), beamMat); beam.position.y = low / 2; g.add(beam); // from the shade's mouth to the floor
    const pc = document.createElement('canvas'); pc.width = pc.height = 128; const pg = pc.getContext('2d');
    const prg = pg.createRadialGradient(64, 64, 2, 64, 64, 64); prg.addColorStop(0, 'rgba(255,255,255,1)'); prg.addColorStop(0.55, 'rgba(255,255,255,0.3)'); prg.addColorStop(1, 'rgba(255,255,255,0)');
    pg.fillStyle = prg; pg.fillRect(0, 0, 128, 128);
    const poolMat = new T.MeshBasicMaterial({ map: new T.CanvasTexture(pc), color: 0xffc98a, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending });
    const pool = new T.Mesh(new T.CircleGeometry(1.1, 32), poolMat); pool.rotation.x = -Math.PI / 2; pool.position.y = 0.035; g.add(pool);
    const pl = this._rl(R.r.id, 0xffc27a, 5, 1.4); pl.position.y = low * 0.55; g.add(pl); // under the shade: it lights the table and floor, not the shade
    return { inner, bulbMat, beamMat, poolMat, pl };
  }
  // ceiling spots at `pts` (plan coordinates), with one light at `at` (world coordinates)
  _spotSet(R, pts, at) {
    const T = this.T, span = Math.max(...R.r.rects.map(([a, b, c, d]) => Math.max(c - a, d - b)));
    const pc = document.createElement('canvas'); pc.width = pc.height = 128; const pg = pc.getContext('2d');
    const prg = pg.createRadialGradient(64, 64, 2, 64, 64, 64); prg.addColorStop(0, 'rgba(255,255,255,1)'); prg.addColorStop(0.5, 'rgba(255,255,255,0.35)'); prg.addColorStop(1, 'rgba(255,255,255,0)');
    pg.fillStyle = prg; pg.fillRect(0, 0, 128, 128);
    const discMat = new T.MeshStandardMaterial({ color: 0x334155, emissive: 0xffd9a8, emissiveIntensity: 0, roughness: 0.4 });
    const poolMat = new T.MeshBasicMaterial({ map: new T.CanvasTexture(pc), color: 0xffc98a, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending });
    const beamMat = new T.MeshBasicMaterial({ color: 0xffd9a8, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide });
    const discGeo = new T.CylinderGeometry(0.11, 0.11, 0.03, 20), poolGeo = new T.CircleGeometry(0.75, 28), beamGeo = new T.ConeGeometry(0.55, 2.2, 24, 1, true);
    for (const [x, z] of pts) {
      const [sx, sz] = this.w(x, z);
      const dsk = new T.Mesh(discGeo, discMat); dsk.position.set(sx, 2.25, sz); this._at().add(dsk);
      const pool = new T.Mesh(poolGeo, poolMat); pool.rotation.x = -Math.PI / 2; pool.position.set(sx, 0.03, sz); this._at().add(pool);
      const beam = new T.Mesh(beamGeo, beamMat); beam.position.set(sx, 1.14, sz); this._at().add(beam); // apex at the spot, widening to the floor
    }
    const spotPl = this._rl(R.r.id, 0xffd2a0, span * 1.2, 1.1); spotPl.position.set(at[0], 2.0, at[1]); this._at().add(spotPl);
    return { discMat, poolMat, beamMat, pl: spotPl, n: pts.length };
  }

  _buildWalls() {
    const T = this.T;
    const wallMat = new T.MeshStandardMaterial({ color: 0xf3eee6, roughness: 0.85 });
    const capMat = new T.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });
    const glassMat = new T.MeshPhysicalMaterial({ color: 0x9ad7ff, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.1, emissive: 0x1d4ed8, emissiveIntensity: 0.15 });
    const frameMat = new T.MeshStandardMaterial({ color: 0x5b6472, roughness: 0.5, metalness: 0.4 });
    // a wall piece in any direction (slanted and bent walls too: a bent one is many short pieces that overlap a little)
    const add = (mat, x1, z1, x2, z2, y0, h, thick, cast = true, over = thick) => {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const m = new T.Mesh(new T.BoxGeometry(len + over, h, thick), mat);
      const [cx, cz] = this.w((x1 + x2) / 2, (z1 + z2) / 2);
      m.position.set(cx, y0 + h / 2, cz); m.rotation.y = -Math.atan2(z2 - z1, x2 - x1); m.castShadow = cast; m.receiveShadow = true; this._at().add(m); cur?.push(m); return m;
    };
    // under a `roof` a wall piece is cut along the sloped ceiling: `band` draws it from `lo` up to `hi` (both above the
    // floor), lowered to the ceiling wherever that is lower, as one extruded outline (a wall under the ridge gets its peak)
    const roofs = this._roofs();
    const band = (mat, x1, z1, x2, z2, lo, hi, thick, cast = true, over = thick) => {
      const l = this._cl ?? 0, len = Math.hypot(x2 - x1, z2 - z1);
      if (!roofs.some(R => R.level === l) || len < 0.01) return hi > lo ? add(mat, x1, z1, x2, z2, lo, hi - lo, thick, cast, over) : null;
      const n = Math.max(2, Math.ceil((len + over) / 0.1)), top = [];
      for (let i = 0; i <= n; i++) { const s = -over / 2 + (len + over) * i / n, f = s / len; top.push([s, Math.min(hi, roofHeight(roofs, l, x1 + (x2 - x1) * f, z1 + (z2 - z1) * f))]); }
      if (top.every(([, y]) => y >= hi - 0.005)) return add(mat, x1, z1, x2, z2, lo, hi - lo, thick, cast, over);
      if (top.every(([, y]) => y <= lo + 0.01)) return null;
      const sh = new T.Shape(); sh.moveTo(top[0][0], lo); sh.lineTo(top[n][0], lo);
      for (let i = n; i >= 0; i--) sh.lineTo(top[i][0], Math.max(lo, top[i][1]));
      const geo = new T.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: false }); geo.translate(0, 0, -thick / 2);
      const m = new T.Mesh(geo, mat), [px, pz] = this.w(x1, z1);
      m.position.set(px, 0, pz); m.rotation.y = -Math.atan2(z2 - z1, x2 - x1); m.castShadow = cast; m.receiveShadow = true; this._at().add(m); cur?.push(m); return m;
    };
    // the dark cap on a wall's top, following the sloped ceiling where it comes lower (one strip along the slope)
    const cap = (x1, z1, x2, z2, h, thick, over = thick) => {
      const l = this._cl ?? 0, len = Math.hypot(x2 - x1, z2 - z1);
      if (!roofs.some(R => R.level === l) || len < 0.01) return add(capMat, x1, z1, x2, z2, h, 0.04, thick, false, over);
      const n = Math.max(2, Math.ceil((len + over) / 0.1)), ys = [];
      for (let i = 0; i <= n; i++) { const s = -over / 2 + (len + over) * i / n, f = s / len; ys.push([s, Math.min(h, roofHeight(roofs, l, x1 + (x2 - x1) * f, z1 + (z2 - z1) * f))]); }
      if (ys.every(([, y]) => y >= h - 0.005)) return add(capMat, x1, z1, x2, z2, h, 0.04, thick, false, over);
      const pts = ys.filter(([, y]) => y > 0.05); if (pts.length < 2) return null;
      const sh = new T.Shape(); sh.moveTo(pts[0][0], pts[0][1]);
      for (const [s2, y] of pts.slice(1)) sh.lineTo(s2, y);
      for (const [s2, y] of pts.slice().reverse()) sh.lineTo(s2, y + 0.04);
      const geo = new T.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: false }); geo.translate(0, 0, -thick / 2);
      const m = new T.Mesh(geo, capMat), [px, pz] = this.w(x1, z1);
      m.position.set(px, 0, pz); m.rotation.y = -Math.atan2(z2 - z1, x2 - x1); m.receiveShadow = true; this._at().add(m); cur?.push(m); return m;
    };
    // `wall_fade`: the outer walls whose outside faces the camera turn see-through (a cut-away view that follows the camera)
    const fade = this.card?._config?.wall_fade === true; let cur = null; this.fadeWalls = [];
    // an outer wall has no room on one of its sides: it is drawn thicker
    const inside = (x, z, l) => ROOMS.some(r => r.level === l && (r.poly ? inPoly(x, z, r.poly) : r.rects.some(([a, b, c, d]) => x > a && x < c && z > b && z < d)));
    const fenceMat = new T.MeshStandardMaterial({ color: 0x6b4f35, roughness: 0.85 }), boardMat = new T.MeshStandardMaterial({ color: 0x9a7552, roughness: 0.9 });
    const glassWall = new T.MeshPhysicalMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.1, emissive: 0x1d4ed8, emissiveIntensity: 0.08, depthWrite: false });
    for (const [x1, z1, x2, z2, type, lvl, opt] of WALLS) {
      const o = type === 'win' ? null : opt, win = type === 'win' ? opt : null; // a window's options are its size, not a separate wall's
      this._cl = lvl ?? 0;
      const len = Math.hypot(x2 - x1, z2 - z1) || 1, nx = -(z2 - z1) / len * 0.3, nz = (x2 - x1) / len * 0.3, mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
      const outer = !o && (!inside(mx + nx, mz + nz, lvl ?? 0) || !inside(mx - nx, mz - nz, lvl ?? 0));
      const t = o ? 0.1 : outer ? 0.22 : 0.12, over = o?.bent ? t * 0.6 : t;
      cur = fade && outer ? [] : null;
      if (type === 'half') { // a low wall (kitchen bar, stair rail): `height`, else about two thirds of the wall
        const h = Math.min(WALL_H, o?.h ?? Math.max(0.5, WALL_H * 0.62));
        const wm2 = o?.color ? new this.T.MeshStandardMaterial({ color: new this.T.Color(o.color), roughness: 0.55 }) : wallMat, cm2 = o?.color ? new this.T.MeshStandardMaterial({ color: new this.T.Color(o.color).multiplyScalar(0.8), roughness: 0.45 }) : capMat; // `color`: e.g. a wooden stair balustrade
        add(wm2, x1, z1, x2, z2, 0, h, o?.color ? 0.05 : t, true, over); add(cm2, x1, z1, x2, z2, h, 0.06, o?.color ? 0.09 : t + 0.01, false, over);
      } else if (type === 'glass') { // a glass partition: a thin frame at the floor and the top, glass between
        const h = Math.min(WALL_H, o?.h ?? WALL_H);
        add(frameMat, x1, z1, x2, z2, 0, 0.06, 0.07, false, over); add(glassWall, x1, z1, x2, z2, 0.06, h - 0.1, 0.03, false, over); add(frameMat, x1, z1, x2, z2, h - 0.04, 0.04, 0.07, false, over);
      } else if (type === 'fence') { // a garden fence: posts, two rails and upright boards with gaps (`height`, else 1.2 m)
        const h = Math.min(WALL_H, o?.h ?? 1.2), len = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / len, uz = (z2 - z1) / len;
        const at = (s, w) => [x1 + ux * s - ux * w / 2, z1 + uz * s - uz * w / 2, x1 + ux * s + ux * w / 2, z1 + uz * s + uz * w / 2];
        if (o?.style === 'trellis') { // a trellis fence: a square lattice between posts every ~1.8 m and a top rail (`height`, else 1.8 m)
          const th = Math.min(WALL_H, o?.h ?? 1.8), col = o.color != null ? toColor(o.color, 0x1f1f22) : 0x1f1f22;
          const pm = new T.MeshStandardMaterial({ color: col, roughness: 0.8 });
          const lm = new T.MeshStandardMaterial({ color: col, roughness: 0.85, map: (this._lattice ||= this._latticeTex()).clone(), alphaTest: 0.5, side: T.DoubleSide });
          lm.map.needsUpdate = true; lm.map.repeat.set(len / 0.6, th / 0.6);
          const np = Math.max(1, Math.round(len / 1.8)); for (let i = 0; i <= np; i++) add(pm, ...at(i * len / np, 0.08), 0, th + 0.04, 0.08);
          add(lm, x1, z1, x2, z2, 0.02, th - 0.06, 0.02, false, 0); add(pm, x1, z1, x2, z2, th - 0.04, 0.05, 0.06, false, 0);
          continue;
        }
        add(fenceMat, ...at(0, 0.09), 0, h + 0.05, 0.09); add(fenceMat, ...at(len, 0.09), 0, h + 0.05, 0.09); // the posts
        add(fenceMat, x1, z1, x2, z2, h * 0.22, 0.06, 0.05, false, 0); add(fenceMat, x1, z1, x2, z2, h * 0.78, 0.06, 0.05, false, 0); // the rails
        const n = Math.max(1, Math.round(len / 0.16)); // the boards, about 10 cm wide with a 6 cm gap
        for (let i = 0; i < n; i++) add(boardMat, ...at((i + 0.5) * len / n, 0.1), 0.04, h - 0.04, 0.025, false, 0);
      } else if (type === 'rail') {
        add(wallMat, x1, z1, x2, z2, 0, 0.18, 0.18);
        add(glassMat, x1, z1, x2, z2, 0.18, 0.72, 0.03, false);
        add(frameMat, x1, z1, x2, z2, 0.9, 0.05, 0.07, false);
      } else if (type === 'win') {
        const sill = Math.min(WALL_H - 0.15, win?.sill ?? 0.75); // each window's own sill (0: down to the floor)
        const top = win?.top != null ? Math.min(WALL_H, Math.max(sill + 0.1, win.top)) : WALL_H; // and its top (a lintel above it)
        if (sill > 0.02) band(wallMat, x1, z1, x2, z2, 0, sill, t);
        band(frameMat, x1, z1, x2, z2, sill, sill + 0.04, t + 0.02);
        band(glassMat, x1, z1, x2, z2, sill + 0.04, top, 0.04, false);
        if (top < WALL_H - 0.02) { band(frameMat, x1, z1, x2, z2, top - 0.04, top, t + 0.02); band(wallMat, x1, z1, x2, z2, top, WALL_H, t); }
        cap(x1, z1, x2, z2, WALL_H, t);
      } else {
        const h = o?.h ? Math.min(WALL_H, o.h) : WALL_H;
        band(wallMat, x1, z1, x2, z2, 0, h, t, true, over);
        cap(x1, z1, x2, z2, h, t + 0.005, over);
      }
      if (cur?.length) { // its own materials, so it can fade alone; `out`: the side away from the rooms
        const inN = inside(mx + nx, mz + nz, lvl ?? 0), out = [inN ? -nx / 0.3 : nx / 0.3, inN ? -nz / 0.3 : nz / 0.3];
        for (const m of cur) { m.material = m.material.clone(); m.userData.op0 = m.material.opacity; m.userData.cast0 = m.castShadow; }
        this.fadeWalls.push({ meshes: cur, out, op: 1 });
      }
    }
    cur = null;
  }

  // see-through walls (`wall_fade`): an outer wall fades while its outside faces the camera, and comes back as the view
  // turns away; seen from above (the floor plan) nothing fades. Returns how much is still changing.
  _fadeWalls(k) {
    if (!this.fadeWalls?.length) return 0;
    const o = this.orbit, sp = Math.sin(o.phi), vx = sp * Math.sin(o.theta), vz = sp * Math.cos(o.theta); // towards the camera, flat
    const flat = Math.hypot(vx, vz); let mv = 0;
    for (const W of this.fadeWalls) {
      const face = flat < 0.25 ? -1 : (W.out[0] * vx + W.out[1] * vz) / flat; // 1: the wall's outside looks straight at the camera
      const goal = face > 0.2 ? 0.16 : face > 0 ? 1 - 0.84 * (face / 0.2) : 1;
      const d = goal - W.op; if (Math.abs(d) < 0.003) continue;
      W.op += d * k; mv += Math.abs(d);
      for (const m of W.meshes) {
        const mat = m.material, op = (m.userData.op0 ?? 1) * W.op;
        mat.opacity = op; mat.transparent = op < 0.999 || (m.userData.op0 ?? 1) < 1; mat.depthWrite = m.userData.dw0 !== false && W.op > 0.6; m.castShadow = !!m.userData.cast0 && W.op > 0.6; mat.needsUpdate = true;
      }
    }
    return mv;
  }

  // `roof`: the sloped ceilings, from the top of the knee wall up to where the walls are cut (the wall height), as light
  // see-through panes, with skylights as glass in them. The walls under them are cut along them in _buildWalls.
  _buildRoof() {
    const T = this.T, roofs = this._roofs(); if (!roofs.length) return;
    const fade = this.card?._config?.wall_fade === true;
    for (const R of roofs) {
      const rs = ROOMS.filter(r => r.level === R.level); if (!rs.length) continue;
      const pts = rs.flatMap(r => r.poly || r.rects.flatMap(([a, b, c, d]) => [[a, b], [c, d]]));
      const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]), bx = [Math.min(...xs), Math.max(...xs)], bz = [Math.min(...zs), Math.max(...zs)];
      const X = R.ridge === 'x', U = X ? bx : bz, V = X ? bz : bx; // u: along the ridge, v: across it
      const P = (u, v) => X ? [u, v] : [v, u];
      this._cl = R.level;
      const mat = new T.MeshStandardMaterial({ color: 0xf3eee6, roughness: 0.9, transparent: true, opacity: 0.42, side: T.DoubleSide, depthWrite: false });
      const edgeMat = new T.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, transparent: true, opacity: 0.85 });
      const glass = new T.MeshPhysicalMaterial({ color: 0x9ad7ff, transparent: true, opacity: 0.5, roughness: 0.05, emissive: 0x1d4ed8, emissiveIntensity: 0.15, side: T.DoubleSide, depthWrite: false });
      // the stretches along the ridge that a dormer doesn't break, on one side (-1: towards the lower v, 1: the other)
      const free = side => {
        let segs = [[U[0], U[1]]];
        for (const [a, b, c, d] of R.dormers) {
          const [u0, u1, v0, v1] = X ? [a, c, b, d] : [b, d, a, c];
          if (side < 0 ? v0 >= R.at : v1 <= R.at) continue;
          segs = segs.flatMap(([s0, s1]) => u1 <= s0 || u0 >= s1 ? [[s0, s1]] : [[s0, u0], [u1, s1]].filter(([p, q]) => q - p > 0.05));
        }
        return segs;
      };
      const quad = (m, a, b, c, d) => { // four plan corners with their heights → one pane
        const g = new T.BufferGeometry(), v = [a, b, c, d].flatMap(([x, y, z]) => { const [wx, wz] = this.w(x, z); return [wx, y, wz]; });
        g.setAttribute('position', new T.Float32BufferAttribute(v, 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.computeVertexNormals();
        const mesh = new T.Mesh(g, m); mesh.receiveShadow = true; this._at().add(mesh); return mesh;
      };
      for (const side of [-1, 1]) {
        const tan = R.tan[side < 0 ? 0 : 1], vOut = side < 0 ? V[0] : V[1];
        if (side < 0 ? vOut >= R.at : vOut <= R.at) continue;
        const hOut = R.height - Math.abs(vOut - R.at) * tan; if (hOut >= WALL_H) continue; // the knee wall reaches the cut: no slope to see
        const vCut = R.at + side * Math.max(0, (R.height - WALL_H) / tan), y0 = Math.max(0, hOut);
        const vLow = hOut >= 0 ? vOut : R.at + side * R.height / tan;
        const hAt = v => R.height - Math.abs(v - R.at) * tan;
        for (const [u0, u1] of free(side)) {
          const meshes = [];
          const p = (u, v, y) => { const [x, z] = P(u, v); return [x, y, z]; };
          meshes.push(quad(mat.clone(), p(u0, vLow, y0), p(u1, vLow, y0), p(u1, vCut, WALL_H), p(u0, vCut, WALL_H)));
          const [ex, ez] = P((u0 + u1) / 2, vCut), e = new T.Mesh(new T.BoxGeometry(X ? u1 - u0 : 0.06, 0.04, X ? 0.06 : u1 - u0), edgeMat.clone());
          const [wx, wz] = this.w(ex, ez); e.position.set(wx, WALL_H + 0.02, wz); this._at().add(e); meshes.push(e);
          for (const [a, b, c, d] of R.skylights) { // a skylight: glass lying in the slope, a little inside it
            const [s0, s1, t0, t1] = X ? [a, c, b, d] : [b, d, a, c];
            const lo = Math.max(s0, u0), hi = Math.min(s1, u1), va = Math.max(Math.min(t0, t1), Math.min(vLow, vCut)), vb = Math.min(Math.max(t0, t1), Math.max(vLow, vCut));
            if (hi - lo < 0.05 || vb - va < 0.05) continue;
            const y = v => Math.min(WALL_H, hAt(v)) - 0.015;
            meshes.push(quad(glass.clone(), p(lo, va, y(va)), p(hi, va, y(va)), p(hi, vb, y(vb)), p(lo, vb, y(vb))));
          }
          if (fade) { // they fade with the outer walls: their outside is the side the slope comes down to
            const out = X ? [0, side] : [side, 0];
            for (const m of meshes) { m.userData.op0 = m.material.opacity; m.userData.cast0 = false; m.userData.dw0 = m.material.depthWrite; }
            this.fadeWalls.push({ meshes, out, op: 1 });
          }
        }
      }
    }
    this._cl = 0;
    this._preRoof = new Map(roofs.map(R => [R.level, new Set(this.lv[R.level]?.children || [])]));
  }
  // under a `roof`, the furniture is cut where it would go through a sloped ceiling (each piece by the slopes over it: a
  // piece standing in a dormer is not cut by the slope that dormer breaks)
  _clipToRoof() {
    const T = this.T, roofs = this._roofs(); if (!roofs.length || !this._preRoof) return;
    let any = false;
    for (const [lvl, before] of this._preRoof) {
      const g = this.lv[lvl]; if (!g) continue;
      for (const o of g.children) {
        if (before.has(o)) continue;
        const box = new T.Box3().setFromObject(o); if (box.isEmpty()) continue;
        const c = box.getCenter(new T.Vector3()), x = c.x + CX, z = c.z + CZ, planes = [];
        for (const R of roofs.filter(q => q.level === lvl)) for (const side of [-1, 1]) {
          const X = R.ridge === 'x', v = X ? z : x, u = X ? x : z;
          if (R.dormers.some(([a, b, cc, d]) => { const [u0, u1, v0, v1] = X ? [a, cc, b, d] : [b, d, a, cc]; return u >= u0 && u <= u1 && v >= v0 && v <= v1 && (side < 0 ? v0 < R.at : v1 > R.at); })) continue;
          const t = R.tan[side < 0 ? 0 : 1], kv = side < 0 ? t : -t, C = X ? CZ : CX; // keeps: H - y + kv * (v - at) >= 0
          const n = new T.Vector3(X ? 0 : kv, -1, X ? kv : 0), plane = new T.Plane(n, R.height - kv * R.at + kv * C);
          plane.normalize(); planes.push(plane);
        }
        if (!planes.length || box.max.y <= Math.min(...[[box.min.x, box.min.z], [box.max.x, box.min.z], [box.min.x, box.max.z], [box.max.x, box.max.z]].map(([wx, wz]) => roofHeight(roofs, lvl, wx + CX, wz + CZ))) + 0.001) continue;
        o.traverse(m => {
          if (!m.isMesh) return;
          const one = mt => { const k = mt.clone(); k.clippingPlanes = planes; k.clipShadows = true; return k; };
          m.material = Array.isArray(m.material) ? m.material.map(one) : one(m.material); any = true;
        });
      }
    }
    if (any) this.renderer.localClippingEnabled = true;
    this._preRoof = null;
  }

  // `exterior`: the whole house from outside (every floor at its height in its shell of outer walls, with the windows and
  // doors, the closed roof with its dormers, skylights, PV and chimney, flat roofs where nothing stands on top). One part
  // per floor and one for the roof, each with its own materials, so the way in (_extFrame) can lift and fade them apart.
  _buildExterior() {
    const C = this.card?._config; if (!C?.exterior) return;
    const T = this.T, roofs = this._roofs(), wallH = WALL_H, t = 0.3;
    const S = this.storeys = storeys(MODEL.levels, MODEL.floorH ?? Math.max(wallH + 0.35, 2.5));
    const root = this.exg = new T.Group(); root.visible = false; this.scene.add(root);
    this.exParts = {}; this.exWins = []; this.exPits = [];
    const part = key => (this.exParts[key] ||= (() => { const g = new T.Group(); root.add(g); return { g, mats: [], key }; })());
    const mat = (P, o, Cl = T.MeshStandardMaterial) => { const m = new Cl({ ...o }); m.userData.op0 = o.opacity ?? 1; m.userData.tr0 = !!o.transparent; P.mats.push(m); return m; };
    const tex = (w, h, draw, rx = 1, ry = 1) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const x = new T.CanvasTexture(c); x.wrapS = x.wrapT = T.RepeatWrapping; x.repeat.set(rx, ry); x.colorSpace = T.SRGBColorSpace; x.anisotropy = 4; return x; };
    const tileTex = tex(64, 64, (g, w, h) => { g.fillStyle = '#5a6069'; g.fillRect(0, 0, w, h); g.fillStyle = '#41464e'; g.fillRect(0, h - 9, w, 9); g.fillStyle = '#4c525a'; g.fillRect(w / 2 - 1, 0, 2, h - 9); });
    const seamTex = tex(64, 16, (g, w, h) => { g.fillStyle = '#4d535b'; g.fillRect(0, 0, w, h); g.fillStyle = '#5c636c'; g.fillRect(0, 0, 3, h); g.fillStyle = '#3e434a'; g.fillRect(3, 0, 1, h); }, 2.2, 1);
    const slatTex = tex(16, 64, (g, w, h) => { g.fillStyle = '#8b7360'; g.fillRect(0, 0, w, h); g.fillStyle = '#5e4b3b'; for (let y = 0; y < h; y += 8) g.fillRect(0, y, w, 1.5); }, 1, 6);
    const pvTex = tex(128, 192, (g, w, h) => { g.fillStyle = '#3a3f46'; g.fillRect(0, 0, w, h); g.fillStyle = '#0b0f17'; g.fillRect(4, 4, w - 8, h - 8); g.strokeStyle = 'rgba(70,85,110,.55)'; g.lineWidth = 1; for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo(3 + i * (w - 6) / 6, 3); g.lineTo(3 + i * (w - 6) / 6, h - 3); g.stroke(); } for (let j = 1; j < 10; j++) { g.beginPath(); g.moveTo(3, 3 + j * (h - 6) / 10); g.lineTo(w - 3, 3 + j * (h - 6) / 10); g.stroke(); } });
    const N0 = (v, d) => (v == null || !isFinite(Number(v)) ? d : Number(v));
    const roomsOf = l => ROOMS.filter(r => r.level === l && !r.outdoor);
    const rectsOf = l => roomsOf(l).flatMap(r => r.rects);
    const roomAt = (l, x, z) => roomsOf(l).find(r => inRects(r.rects, x, z))?.id;
    const levels = Object.keys(S.y).map(Number).filter(l => l >= 0 && rectsOf(l).length).sort((a, b) => a - b);
    { const all = levels.flatMap(rectsOf); this.exBox = [Math.min(...all.map(r => r[0])), Math.min(...all.map(r => r[1])), Math.max(...all.map(r => r[2])), Math.max(...all.map(r => r[3]))]; } // what the outside view frames: the buildings
    const roofOf = l => roofs.find(R => R.level === l);
    const box = rs => [Math.min(...rs.map(r => r[0])), Math.min(...rs.map(r => r[1])), Math.max(...rs.map(r => r[2])), Math.max(...rs.map(r => r[3]))];
    // what a roof covers: its floor's rooms, and the walls of the floor under it that stand in that box
    const roofBox = R => { const b = box(rectsOf(R.level)); const near = rectsOf(R.level - 1).filter(r => r[0] < b[2] + 0.8 && r[2] > b[0] - 0.8 && r[1] < b[3] + 0.8 && r[3] > b[1] - 0.8); return box([b, ...near.map(r => [Math.max(r[0], b[0] - 0.8), Math.max(r[1], b[1] - 0.8), Math.min(r[2], b[2] + 0.8), Math.min(r[3], b[3] + 0.8)])]); };
    // a wall piece along a straight run: an outline from `lo(s)` up to `hi(s)` (heights above the part's floor), with holes
    const wallPiece = (P, m, seg, y0, lo, hi, holes = []) => {
      const [x1, z1, x2, z2, nx, nz] = seg, len = Math.hypot(x2 - x1, z2 - z1); if (len < 0.02) return;
      const dx = (x2 - x1) / len, dz = (z2 - z1) / len, ox = x1 + nx * t / 2 - dx * t, oz = z1 + nz * t / 2 - dz * t, L = len + 2 * t;
      const n = Math.max(2, Math.ceil(L / 0.1)), top = [], bot = [];
      for (let i = 0; i <= n; i++) { const sv = L * i / n, px = ox + dx * sv, pz = oz + dz * sv; top.push([sv, Math.min(hi(px - nx * t / 2, pz - nz * t / 2), hi(px + nx * t / 2, pz + nz * t / 2))]); bot.push([sv, lo(px - nx * t / 2, pz - nz * t / 2)]); } // the top under a slope: where the roof is lower (its outer face)
      if (top.every(([, y], i) => y <= bot[i][1] + 0.02)) return;
      const sh = new T.Shape(); sh.moveTo(bot[0][0], bot[0][1]);
      for (const [sv, y] of bot.slice(1)) sh.lineTo(sv, y);
      for (let i = n; i >= 0; i--) sh.lineTo(top[i][0], Math.max(bot[i][1], top[i][1]));
      for (const [a, b, ya, yb] of holes) { const hp = new T.Path(); hp.moveTo(a + t, ya); hp.lineTo(b + t, ya); hp.lineTo(b + t, yb); hp.lineTo(a + t, yb); hp.lineTo(a + t, ya); sh.holes.push(hp); }
      const g = new T.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false, curveSegments: 1 }); g.translate(0, 0, -t / 2);
      const mesh = new T.Mesh(g, m), [wx, wz] = this.w(ox, oz);
      mesh.position.set(wx, y0, wz); mesh.rotation.y = -Math.atan2(dz, dx); mesh.castShadow = true; mesh.receiveShadow = true; P.g.add(mesh);
    };
    const boxAt = (P, m, x, z, y, w, h, d, rot = 0) => { const b = new T.Mesh(new T.BoxGeometry(w, h, d), m), [wx, wz] = this.w(x, z); b.position.set(wx, y + h / 2, wz); b.rotation.y = rot; b.castShadow = true; b.receiveShadow = true; P.g.add(b); return b; };

    for (const l of levels) {
      const P = part(l), y0 = S.y[l], H = S.height[l], R = roofOf(l), Ra = roofOf(l + 1), up = rectsOf(l + 1), Rb = Ra && roofBox(Ra);
      const plaster = mat(P, { color: 0xf1eee8, roughness: 0.97 }), clad = mat(P, { color: 0xffffff, map: seamTex, roughness: 0.5, metalness: 0.3 });
      const frame = mat(P, { color: 0x6b4529, roughness: 0.7 }), wood = mat(P, { color: 0x8a5a33, roughness: 0.75 }); const frameLight = mat(P, { color: 0xe4e7eb, roughness: 0.5 });
      const inDormer = (Rr, x, z) => Rr && Rr.dormers.some(([a, b, c, d]) => x >= a && x <= c && z >= b && z <= d);
      // the top of this floor's outer wall at (x, z): its own height; under a roof, the roof; a wall the floor above
      // stands back from (under its roof) goes on up to that roof
      const top = (x, z) => R ? roofTop(roofs, l, x, z, wallH) - ROOF_T * 0.5 : Ra && !inRects(up, x, z) && inRects([Rb], x, z) ? Math.max(H, S.y[l + 1] - y0 + roofTop(roofs, l + 1, x, z, wallH) - ROOF_T * 0.5) : H;
      const cladFrom = (x, z) => (R && inDormer(R, x, z) ? 0 : Ra && inDormer(Ra, x, z) && !inRects(up, x, z) ? S.y[l + 1] - y0 + 0.35 : Infinity); // a dormer's front: clad all the way down to the roof
      for (const seg of outline(rectsOf(l))) {
        const [x1, z1, x2, z2, nx, nz] = seg, len = Math.hypot(x2 - x1, z2 - z1), dx = (x2 - x1) / len, dz = (z2 - z1) / len;
        // windows and doors on this run (and, where the wall goes up to the roof above, the upper floor's ones just behind it)
        const ops = [];
        const take = (lv, yOff, reach) => {
          for (const w of WALLS) {
            if (w[5] !== lv || w[4] !== 'win') continue;
            const ex = w[2] - w[0], ez = w[3] - w[1], wl = Math.hypot(ex, ez); if (wl < 0.05 || Math.abs(ex / wl * dz - ez / wl * dx) > 0.05) continue;
            const off = (w[0] - x1) * -nx + (w[1] - z1) * -nz, side = Math.abs((w[0] - x1) * nz - (w[1] - z1) * nx) < 1e-9 ? 0 : 0; // how far inside the wall line
            if (off < -0.2 || off > reach) continue;
            const a = (w[0] - x1) * dx + (w[1] - z1) * dz, b = (w[2] - x1) * dx + (w[3] - z1) * dz;
            if (Math.max(a, b) < 0 || Math.min(a, b) > len) continue;
            const o = w[6] || {}, sill = o.sill ?? 0.9, tp = Math.min(o.top ?? Math.min(2.2, wallH - 0.1), wallH);
            ops.push({ a: Math.max(0, Math.min(a, b)), b: Math.min(len, Math.max(a, b)), y0: yOff + sill, y1: yOff + tp, win: true, room: roomAt(lv, (w[0] + w[2]) / 2 - nx * 0.3, (w[1] + w[3]) / 2 - nz * 0.3), lv, side });
          }
          for (const d of DOORS) {
            if (d.level !== lv || !d.seg) continue;
            const q = d.seg, ex = q[2] - q[0], ez = q[3] - q[1], wl = Math.hypot(ex, ez); if (wl < 0.05 || Math.abs(ex / wl * dz - ez / wl * dx) > 0.05) continue;
            const off = (q[0] - x1) * -nx + (q[1] - z1) * -nz; if (off < -0.2 || off > reach) continue;
            const a = (q[0] - x1) * dx + (q[1] - z1) * dz, b = (q[2] - x1) * dx + (q[3] - z1) * dz;
            if (Math.max(a, b) < 0 || Math.min(a, b) > len) continue;
            ops.push({ a: Math.max(0, Math.min(a, b)), b: Math.min(len, Math.max(a, b)), y0: yOff, y1: yOff + (d.garage ? 2.25 : 2.1), door: true, garage: d.garage, arch: d.arch });
          }
          for (const G of MODEL.passages || []) { // an opening with nothing in it (an archway)
            if (G.level !== lv) continue;
            const q = G.seg, ex = q[2] - q[0], ez = q[3] - q[1], wl = Math.hypot(ex, ez); if (wl < 0.05 || Math.abs(ex / wl * dz - ez / wl * dx) > 0.05) continue;
            const off = (q[0] - x1) * -nx + (q[1] - z1) * -nz; if (off < -0.2 || off > reach) continue;
            const a = (q[0] - x1) * dx + (q[1] - z1) * dz, b = (q[2] - x1) * dx + (q[3] - z1) * dz;
            if (Math.max(a, b) < 0 || Math.min(a, b) > len) continue;
            ops.push({ a: Math.max(0, Math.min(a, b)), b: Math.min(len, Math.max(a, b)), y0: yOff, y1: yOff + G.h, pass: true });
          }
        };
        take(l, 0, 0.35);
        if (Ra && Rb) take(l + 1, S.y[l + 1] - y0, 1.2);
        const pt = sv => [x1 + dx * sv, z1 + dz * sv];
        const holes = ops.filter(o => o.y1 <= top(...pt((o.a + o.b) / 2)) - 0.05).map(o => [o.a, o.b, o.y0, o.y1]);
        const cf = (x, z) => Math.min(top(x, z), cladFrom(x, z));
        wallPiece(P, plaster, seg, y0, () => 0, cf, holes.filter(h => h[3] <= cf(...pt((h[0] + h[1]) / 2)) + 0.01));
        // a door with `arch`: plaster fills the top corners, so the opening ends in a round arch (as in the photo)
        for (const o of ops) if (o.arch && o.door) {
          const w = o.b - o.a, r = w / 2, sh = new T.Shape(); sh.moveTo(0, o.y1); sh.lineTo(w, o.y1); sh.lineTo(w, o.y1 - r);
          for (let i = 1; i <= 16; i++) { const th = Math.PI * i / 16; sh.lineTo(r + r * Math.cos(th), o.y1 - r + r * Math.sin(th)); }
          const geo = new T.ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: false, curveSegments: 1 }); geo.translate(0, 0, -0.06);
          const [px, pz] = pt(o.a), [wx, wz] = this.w(px + nx * (t - 0.05), pz + nz * (t - 0.05)), m = new T.Mesh(geo, plaster);
          m.position.set(wx, y0, wz); m.rotation.y = -Math.atan2(dz, dx); m.castShadow = m.receiveShadow = true; P.g.add(m);
        }
        wallPiece(P, clad, seg, y0, cf, (x, z) => (cladFrom(x, z) < Infinity ? top(x, z) : cf(x, z)), holes.filter(h => h[2] >= cf(...pt((h[0] + h[1]) / 2)) - 0.01));
        // what fills the holes: glass in a frame (lit from inside when the room's lights are on), a door leaf
        for (const o of ops) {
          if (o.y1 > top(...pt((o.a + o.b) / 2)) - 0.05) continue;
          if (o.pass) continue;
          const w = o.b - o.a, [cx, cz] = pt((o.a + o.b) / 2), rot = -Math.atan2(dz, dx), inX = cx + nx * (t - 0.13), inZ = cz + nz * (t - 0.13); // set 13 cm back from the wall's outer face
          if (o.win) {
            const g = mat(P, { color: 0x4d6a85, roughness: 0.06, metalness: 0.55, emissive: 0xffb45c, emissiveIntensity: 0, transparent: true, opacity: 0.95 }); // glass: the sky in it
            boxAt(P, g, inX, inZ, y0 + o.y0, w, o.y1 - o.y0, 0.04, rot);
            const fm = o.y0 >= cf(cx, cz) - 0.01 ? frameLight : frame; // in a dormer's dark cladding: light frames (as on the photos)
            for (const [fw, fh, fy, fs] of [[w + 0.1, 0.07, o.y0 - 0.07, 0], [w + 0.1, 0.07, o.y1, 0], [0.07, o.y1 - o.y0, o.y0, -w / 2 - 0.035], [0.07, o.y1 - o.y0, o.y0, w / 2 + 0.035]]) boxAt(P, fm, inX + dx * fs + nx * 0.02, inZ + dz * fs + nz * 0.02, y0 + fy, fw, fh, 0.09, rot);
            if (w > 0.9) boxAt(P, fm, inX + nx * 0.02, inZ + nz * 0.02, y0 + o.y0, 0.06, o.y1 - o.y0, 0.07, rot); // the middle post
            boxAt(P, fm, cx + nx * (t + 0.02), cz + nz * (t + 0.02), y0 + o.y0 - 0.08, w + 0.16, 0.05, 0.16, rot); // sill outside
            // behind the glass: a shallow box for the room, so you look in (dark by day, warm when its light is on)
            const im = mat(P, { color: 0x1b2330, side: T.BackSide }, T.MeshBasicMaterial), ib = boxAt(P, im, inX - nx * 0.47, inZ - nz * 0.47, y0 + o.y0 - 0.02, w + 0.02, o.y1 - o.y0 + 0.04, 0.9, rot); ib.castShadow = ib.receiveShadow = false;
            if (o.room) this.exWins.push({ m: g, room: o.room, im });
            { // its roller shutter (`covers`): slats coming down from the top, just outside the glass
              const sm = mat(P, { color: 0x6d5846, roughness: 0.7, map: slatTex }), shm = boxAt(P, sm, inX + nx * 0.05, inZ + nz * 0.05, 0, w, 1, 0.025, rot); shm.visible = false;
              const yTop = y0 + o.y1, hh = o.y1 - o.y0;
              // while it moves: a small round badge with an arrow riding on its bottom edge (up or down)
              const am = new T.MeshBasicMaterial({ map: this._arrowTex(1), transparent: true, opacity: 0, depthWrite: false, toneMapped: false, side: T.DoubleSide });
              const arr = new T.Mesh(new T.PlaneGeometry(0.3, 0.3), am); { const [ax, az] = this.w(inX + nx * 0.075, inZ + nz * 0.075); arr.position.set(ax, 0, az); } arr.rotation.y = rot; arr.visible = false; arr.renderOrder = 5; P.g.add(arr);
              const arrY = closed => yTop - Math.max(closed * hh, 0.34) + 0.18;
              (this.exOps ||= []).push({ kind: 'win', lv: o.lv, at: [cx, cz], hit: [g, shm, arr], arr, arrY, set: closed => { const h2 = Math.max(0.001, closed * hh); shm.scale.y = h2; shm.position.y = yTop - h2 / 2; shm.visible = closed > 0.01; }, closed: 0, open: 0, tc: 0, to: 0 });
            }
          } else {
            const leaf = o.garage ? mat(P, { color: 0xffffff, roughness: 0.8, map: tex(32, 64, (g2, W2, H2) => { g2.fillStyle = '#c08550'; g2.fillRect(0, 0, W2, H2); g2.fillStyle = '#9a6538'; for (let i = 0; i < W2; i += 4) g2.fillRect(i, 0, 1, H2); }, Math.max(1, Math.round(w * 3)), 1) }) : wood;
            boxAt(P, leaf, cx + nx * (t - 0.1), cz + nz * (t - 0.1), y0 + o.y0, w, o.y1 - o.y0, 0.06, rot);
          }
        }
      }
      // flat roofs: the parts of this floor nothing stands on (a garage), with a dark fascia
      const roofed = roofs.filter(Rr => Rr.level === l + 1 || Rr.level === l).map(roofBox);
      if (!R) for (const [a, b, c, d] of flatRoofs(rectsOf(l), up, roofed)) {
        const sideM = mat(P, { color: 0x3a2a20, roughness: 0.8 }), topM = mat(P, { color: 0x8d9096, roughness: 0.95 }); (this.roofMats ||= []).push(topM); // snow lies on it too
        const g = new T.Mesh(new T.BoxGeometry(c - a + 2 * t + 0.1, 0.28, d - b + 2 * t + 0.1), [sideM, sideM, topM, sideM, sideM, sideM]), [wx, wz] = this.w((a + c) / 2, (b + d) / 2);
        g.position.set(wx, y0 + H + 0.14, wz); g.castShadow = true; g.receiveShadow = true; P.g.add(g);
      }
    }

    // the roofs: one surface over the box they cover (cut at the ridge and the dormers' edges so they stay sharp), a hair
    // larger than the walls (the eaves), then skylights, PV modules and the chimney on it
    for (const R of roofs) {
      if (!levels.includes(R.level)) continue;
      const P = part('roof'), y0 = S.y[R.level], X = R.ridge === 'x', b = roofBox(R), over = t + 0.35;
      const [u0, u1, v0, v1] = X ? [b[0] - over, b[2] + over, b[1] - over, b[3] + over] : [b[1] - over, b[3] + over, b[0] - over, b[2] + over];
      const br = roofBreaks(R, wallH), us = gridLines(u0, u1, 0.5, br.u), vs = gridLines(v0, v1, 0.25, br.v);
      const P2 = (u, v) => (X ? [u, v] : [v, u]), hy = (u, v) => y0 + roofTop(roofs, R.level, ...P2(u, v), wallH);
      const pos = [], uv = [];
      for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < vs.length - 1; j++) {
        const q = [[us[i], vs[j]], [us[i + 1], vs[j]], [us[i + 1], vs[j + 1]], [us[i], vs[j + 1]]];
        const cu = (us[i] + us[i + 1]) / 2, cv = (vs[j] + vs[j + 1]) / 2, ch = hy(cu, cv);
        const pts = q.map(([u, v]) => { const [x, z] = P2(u, v), [wx, wz] = this.w(x, z); let y = hy(u, v); if (Math.abs(y - ch) > 0.6) y = ch; return [wx, y, wz, u / 0.33, (Math.abs(v - R.at) + (y - y0) * 0.2) / 0.36]; });
        for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(pts[k][0], pts[k][1], pts[k][2]); uv.push(pts[k][3], pts[k][4]); }
      }
      const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); geo.computeVertexNormals();
      const roofM = mat(P, { color: 0xffffff, map: tileTex, roughness: 0.75, metalness: 0.1, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 }); // pushed back a little: what lies on it (PV, skylights) wins on phones' coarser depth
      const rm = new T.Mesh(geo, roofM); rm.castShadow = true; rm.receiveShadow = true; P.g.add(rm);
      (this.roofMats ||= []).push(roofM);
      // the dormers' cheeks, under their flat tops, in the dark cladding
      const cladM = mat(P, { color: 0x4d535b, roughness: 0.5, metalness: 0.3, side: T.DoubleSide });
      for (const [a, bb, c, d, dh] of R.dormers) {
        const topY = (dh ?? wallH + 0.15) + ROOF_T, [du0, du1, dv0, dv1] = X ? [a, c, bb, d] : [bb, d, a, c];
        for (const u of [du0, du1]) {
          const side = dv0 < R.at ? 0 : 1, tan = R.tan[side], vMeet = R.at + (side ? 1 : -1) * Math.max(0, (R.height + ROOF_T - topY) / tan);
          const vFar = side ? Math.min(dv1, vMeet) : Math.max(dv0, vMeet), vNear = side ? Math.min(dv1, b[X ? 3 : 2] + t) : Math.max(dv0, b[X ? 1 : 0] - t); // from the dormer's front back to where it meets the slope
          const sh = new T.Shape(); // in (v, y): from the slope at the wall up to the flat top, back to where they meet
          const yS = v => R.height + ROOF_T - Math.abs(v - R.at) * tan;
          sh.moveTo(vNear, Math.max(0, yS(vNear))); sh.lineTo(vNear, topY); sh.lineTo(vFar, topY); sh.lineTo(vNear, Math.max(0, yS(vNear)));
          const g2 = new T.ShapeGeometry(sh), m2 = new T.Mesh(g2, cladM);
          // the shape lies in the (v, y) plane: turn it so v runs along the plan's v axis at u
          const [wx, wz] = this.w(...P2(u, 0));
          if (X) { m2.rotation.y = -Math.PI / 2; m2.position.set(wx, y0, this.w(0, 0)[1]); } else { m2.position.set(this.w(0, 0)[0], y0, wz); }
          P.g.add(m2);
        }
      }
      { // the gutters along the eaves (both sides)
        const gm = mat(P, { color: 0xc9ced4, roughness: 0.45, metalness: 0.5 });
        for (const v of [v0, v1]) {
          const y = hy((u0 + u1) / 2, v) - 0.1, [x1, z1] = P2(u0, v), [x2, z2] = P2(u1, v), [wx, wz] = this.w((x1 + x2) / 2, (z1 + z2) / 2);
          const g5 = new T.Mesh(new T.CylinderGeometry(0.07, 0.07, u1 - u0, 10), gm); g5.rotation.z = Math.PI / 2; if (!X) g5.rotation.y = Math.PI / 2; g5.position.set(wx, y, wz); g5.castShadow = true; P.g.add(g5);
        }
      }
      for (const [a, bb, c, d] of R.skylights) { // glass lying in the slope, its frame, its roller shutter (`covers`)
        const glass = mat(P, { color: 0x3e5873, roughness: 0.04, metalness: 0.6, emissive: 0xffb45c, emissiveIntensity: 0, side: T.DoubleSide }), fr = mat(P, { color: 0xa7adb5, roughness: 0.5, metalness: 0.4, side: T.DoubleSide });
        const X2 = R.ridge === 'x', hiFirst = X2 ? Math.abs(bb - R.at) < Math.abs(d - R.at) : Math.abs(a - R.at) < Math.abs(c - R.at); // the edge nearer the ridge is its top
        // a point of the window: s across it (0..1, from its top edge down the slope), u along the ridge (0..1)
        const at = (s2, u, up) => { const [x, z] = X2 ? [a + (c - a) * u, hiFirst ? bb + (d - bb) * s2 : d - (d - bb) * s2] : [hiFirst ? a + (c - a) * s2 : c - (c - a) * s2, bb + (d - bb) * u]; const [wx, wz] = this.w(x, z); return [wx, y0 + roofTop(roofs, R.level, x, z, wallH) + up, wz]; };
        const quad = (m, s0, s1, up, lift = 0) => { const g3 = new T.BufferGeometry(), pts = [at(s0, 0, up), at(s0, 1, up), at(s1, 1, up + lift), at(s1, 0, up + lift)]; g3.setAttribute('position', new T.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap(k => pts[k]), 3)); g3.computeVertexNormals(); const mm = new T.Mesh(g3, m); P.g.add(mm); return mm; };
        const e = 0.07 / Math.max(0.3, Math.min(c - a, d - bb));
        quad(fr, -e, 1 + e, 0.11);
        const gl = quad(glass, 0, 1, 0.15), sm = mat(P, { color: 0x8d939b, roughness: 0.6, side: T.DoubleSide }), sh = quad(sm, 0, 0.001, 0.17); sh.visible = false;
        const set = (closed, open) => { // the shutter comes down from the top edge; an open window lifts its lower edge
          const p1 = sh.geometry.attributes.position.array, q = [at(0, 0, 0.17), at(0, 1, 0.17), at(Math.max(0.001, closed), 1, 0.17 + 0.22 * open * closed), at(Math.max(0.001, closed), 0, 0.17 + 0.22 * open * closed)];
          [0, 1, 2, 0, 2, 3].forEach((k, i) => p1.set(q[k], i * 3)); sh.geometry.attributes.position.needsUpdate = true; sh.geometry.computeVertexNormals(); sh.visible = closed > 0.01;
          const p2 = gl.geometry.attributes.position.array, r2 = [at(0, 0, 0.15), at(0, 1, 0.15), at(1, 1, 0.15 + 0.22 * open), at(1, 0, 0.15 + 0.22 * open)];
          [0, 1, 2, 0, 2, 3].forEach((k, i) => p2.set(r2[k], i * 3)); gl.geometry.attributes.position.needsUpdate = true; gl.geometry.computeVertexNormals();
        };
        // while its shutter moves: the arrow badge on the shutter's edge, turned to the viewer
        const arr = new T.Mesh(new T.PlaneGeometry(0.3, 0.3), new T.MeshBasicMaterial({ map: this._arrowTex(1), transparent: true, opacity: 0, depthWrite: false, toneMapped: false, side: T.DoubleSide })); arr.visible = false; arr.renderOrder = 5; P.g.add(arr);
        const arrAt = closed => at(Math.max(closed, 0.2) - 0.1, 0.5, 0.34);
        (this.exOps ||= []).push({ kind: 'sky', lv: R.level, at: [(a + c) / 2, (bb + d) / 2], hit: [gl, sh, arr], arr, arrAt, set, closed: 0, open: 0, tc: 0, to: 0 });
        const room = roomAt(R.level, (a + c) / 2, (bb + d) / 2); if (room) this.exWins.push({ m: glass, room });
      }
      // a module's length runs down the slope: across the plan it is shorter (by the slope's cosine); on a dormer's flat top it isn't
      const pvMods = R.pv.flatMap(f => { const cx = (f[0] + f[2]) / 2, cz = (f[1] + f[3]) / 2, flat = R.dormers.some(([a, b2, c, d]) => cx >= a && cx <= c && cz >= b2 && cz <= d), tn = R.tan[((X ? cz : cx) < R.at) ? 0 : 1]; const k = flat ? 1 : Math.cos(Math.atan(tn)), up = pvModules(R, f, R.skylights, 1.13, 1.72 * k), side = pvModules(R, f, R.skylights, 1.72, 1.13 * k); return side.length > up.length ? side : up; }); // upright or on their side, whichever fits more
      if (pvMods.length) {
        const pvM = this.pvMat = mat(P, { color: 0xffffff, map: pvTex, roughness: 0.22, metalness: 0.15, side: T.DoubleSide, emissive: 0x1d4ed8, emissiveIntensity: 0 });
        this.pvRoof = R;
        const pp = [], pu = [];
        for (const [a, bb, c, d] of pvMods) {
          // on a dormer's flat top: one height for the whole module (taken at its middle), so an edge reaching past the dormer's front doesn't drop to the slope below it
          const mx = (a + c) / 2, mz = (bb + d) / 2, onFlat = R.dormers.some(([da, db, dc, dd]) => mx >= da && mx <= dc && mz >= db && mz <= dd), flatY = onFlat ? roofTop(roofs, R.level, mx, mz, wallH) : 0;
          const pts = [[a, bb, 0, 0], [c, bb, 1, 0], [c, d, 1, 1], [a, d, 0, 1]].map(([x, z, uu, vv]) => { const [wx, wz] = this.w(x, z); return [wx, y0 + (onFlat ? flatY : roofTop(roofs, R.level, x, z, wallH)) + 0.14, wz, uu, vv]; });
          for (const k of [0, 1, 2, 0, 2, 3]) { pp.push(...pts[k].slice(0, 3)); pu.push(X ? pts[k][3] : pts[k][4], X ? pts[k][4] : pts[k][3]); }
        }
        const g4 = new T.BufferGeometry(); g4.setAttribute('position', new T.Float32BufferAttribute(pp, 3)); g4.setAttribute('uv', new T.Float32BufferAttribute(pu, 2)); g4.computeVertexNormals();
        const pm = new T.Mesh(g4, pvM); pm.receiveShadow = true; P.g.add(pm);
        const ys = []; for (let q = 1; q < pp.length; q += 3) ys.push(pp[q]); this.pvAt = new T.Vector3((Math.min(...pp.filter((_, q) => q % 3 === 0)) + Math.max(...pp.filter((_, q) => q % 3 === 0))) / 2, Math.max(...ys) + 1.4, (Math.min(...pp.filter((_, q) => q % 3 === 2)) + Math.max(...pp.filter((_, q) => q % 3 === 2))) / 2);
      }
      if (R.chimney) {
        const [x, z] = R.chimney, base = roofTop(roofs, R.level, x, z, wallH), topY = R.height + ROOF_T + 0.7;
        const cm = mat(P, { color: 0x4a4e55, roughness: 0.8 });
        boxAt(P, cm, x, z, y0 + base - 0.4, 0.5, topY - base + 0.4, 0.5);
        boxAt(P, cm, x, z, y0 + topY, 0.62, 0.08, 0.62);
      }
    }
    // `covers`: each linked to the window nearest its point (same floor)
    this.exCov = [];
    for (const cv of MODEL.covers || []) {
      let best = null, bd = 1.2;
      for (const O of this.exOps || []) { if (cv.level != null && O.lv !== cv.level) continue; if ((cv.kind === 'window') !== (O.kind === 'sky') && cv.kind === 'window') continue; const dd = Math.hypot(O.at[0] - cv.at[0], O.at[1] - cv.at[1]); if (dd < bd) { bd = dd; best = O; } }
      if (best) this.exCov.push({ ...cv, O: best });
    }
    // tapping a window outside works its shutter (a roof window without one: the window itself)
    for (const C of this.exCov) for (const m of C.O.hit || []) if (C.kind !== 'window' || !m.userData.cover) m.userData.cover = C.entity;
    // `cameras`: a camera on its bracket (or a doorbell by the door); tap it outside for its picture
    this.exCams = [];
    for (const cm of MODEL.cameras || []) {
      const P = part(0), dir = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[cm.facing] || [0, -1], rot = Math.atan2(dir[0], dir[1]);
      const white = mat(P, { color: 0xf1f3f5, roughness: 0.4 }), dark = mat(P, { color: 0x1f2328, roughness: 0.3, metalness: 0.4 });
      const g = new T.Group(), [wx, wz] = this.w(cm.x, cm.z); g.position.set(wx, cm.y, wz); g.rotation.y = rot; P.g.add(g);
      const add = (geo, m, x, y, z) => { const me = new T.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = true; g.add(me); return me; };
      if (cm.kind === 'doorbell') { add(new T.BoxGeometry(0.06, 0.16, 0.03), dark, 0, 0, 0.015); add(new T.CylinderGeometry(0.012, 0.012, 0.01, 12), white, 0, 0.045, 0.032).rotation.x = Math.PI / 2; }
      else { add(new T.BoxGeometry(0.12, 0.05, 0.12), white, 0, 0.0, 0.06); const body = add(new T.CylinderGeometry(0.06, 0.06, 0.24, 16), white, 0, -0.06, 0.2); body.rotation.x = Math.PI / 2 - 0.35; const lens = add(new T.CylinderGeometry(0.045, 0.045, 0.01, 16), dark, 0, -0.1, 0.32); lens.rotation.x = Math.PI / 2 - 0.35; }
      g.traverse(o => { if (o.isMesh) o.userData.cam = cm.entity; }); g.userData.tagName = cm.name;
      this.exCams.push(g);
    }
    // `props`: a heat pump (a dark unit with its big round fan and a grey side box), tap it for its entity
    for (const pr of MODEL.props || []) {
      // `level`: which floor it goes with when the house comes apart (the cellar stair with the cellar)
      const P = part(Number.isFinite(pr.level) ? pr.level : 0), dir = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[pr.facing] || [0, -1], rot = Math.atan2(dir[0], dir[1]);
      const g = new T.Group(), [wx, wz] = this.w(pr.x, pr.z); g.position.set(wx, 0, wz); g.rotation.y = rot; P.g.add(g);
      const add = (geo, m, x, y, z) => { const me = new T.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = true; me.receiveShadow = true; g.add(me); return me; };
      if (pr.type === 'heatpump') {
        const body = mat(P, { color: 0x2b2e33, roughness: 0.55, metalness: 0.25 }), side = mat(P, { color: 0x70757c, roughness: 0.6, metalness: 0.2 }), grille = mat(P, { color: 0x111317, roughness: 0.4, metalness: 0.5 }), foot = mat(P, { color: 0x50555b, roughness: 0.7 });
        add(new T.BoxGeometry(0.95, 0.92, 0.45), body, -0.25, 0.56, 0);
        add(new T.BoxGeometry(0.5, 0.82, 0.42), side, 0.48, 0.51, 0.01);
        add(new T.CylinderGeometry(0.31, 0.31, 0.02, 40), grille, -0.25, 0.56, 0.23).rotation.x = Math.PI / 2;
        add(new T.TorusGeometry(0.31, 0.025, 10, 40), body, -0.25, 0.56, 0.235);
        const fan = new T.Group(); fan.position.set(-0.25, 0.56, 0.21); g.add(fan);
        for (let i = 0; i < 3; i++) { const bl = new T.Mesh(new T.BoxGeometry(0.08, 0.27, 0.01), mat(P, { color: 0x3a3e44, roughness: 0.5 })); bl.position.set(0, 0.13, 0); const hb = new T.Group(); hb.rotation.z = i * 2.094; hb.add(bl); fan.add(hb); }
        for (const fx of [-0.6, 0.55]) add(new T.BoxGeometry(0.08, 0.1, 0.5), foot, fx, 0.05, 0);
        (this.exFans ||= []).push({ fan, entity: pr.running || null });
      } else if (pr.type === 'wall' && Array.isArray(pr.to)) { // a free-standing wall (plastered, a dark coping), with a pointed archway
        g.rotation.y = 0; g.position.set(0, 0, 0);
        const [ax, az] = this.w(pr.x, pr.z), [bx, bz] = this.w(pr.to[0], pr.to[1]), L = Math.hypot(bx - ax, bz - az), H = N0(pr.h, 2.4), th = N0(pr.t, 0.3);
        const sh = new T.Shape(); sh.moveTo(0, 0);
        const A = pr.arch; if (A) { const a = N0(A.at, L / 2) - N0(A.w, 0.9) / 2, b = a + N0(A.w, 0.9), hs = N0(A.h, 2) - N0(A.w, 0.9) * 0.55; sh.lineTo(a, 0); sh.lineTo(a, hs); for (let i = 1; i <= 8; i++) { const t2 = i / 8, x = a + (b - a) * t2, y = hs + Math.sin(Math.PI * t2) * N0(A.w, 0.9) * 0.55 * (1 - Math.abs(t2 - 0.5) * 0.2); sh.lineTo(x, y); } sh.lineTo(b, 0); }
        sh.lineTo(L, 0); sh.lineTo(L, H); sh.lineTo(0, H); sh.lineTo(0, 0);
        const geo = new T.ExtrudeGeometry(sh, { depth: th, bevelEnabled: false, curveSegments: 1 }); geo.translate(0, 0, -th / 2);
        const wm = new T.Mesh(geo, mat(P, { color: 0xf1eee8, roughness: 0.97 })); wm.position.set(ax, 0, az); wm.rotation.y = -Math.atan2(bz - az, bx - ax); wm.castShadow = wm.receiveShadow = true; g.add(wm);
        const cp = new T.Mesh(new T.BoxGeometry(L + 0.04, 0.12, th + 0.08), mat(P, { color: 0x3a2a20, roughness: 0.8 })); cp.position.set((ax + bx) / 2, H + 0.06, (az + bz) / 2); cp.rotation.y = wm.rotation.y; g.add(cp);
      } else if (pr.type === 'cellar_stairs') { // an outside stair down to the cellar: steps in a pit, low walls round it, a railing on top
        const len = N0(pr.len, 3.4), wd = N0(pr.w, 1.1), dp = N0(pr.depth, 2.4), n = Math.max(6, Math.round(dp / 0.18)), late = o => mat(P, { ...o, transparent: true, opacity: 1, stencilWrite: true, stencilRef: 2, stencilFunc: T.EqualStencilFunc, stencilZPass: T.KeepStencilOp }) /* only through the pit's opening: below the ground it stays hidden */, stone = late({ color: 0x9aa0a6, roughness: 0.9 }), conc = late({ color: 0xb9bcc0, roughness: 0.95 }), rail = mat(P, { color: 0x2b2e33, roughness: 0.5, metalness: 0.5 });
        // the pit is below the ground, so: mark where its opening shows (stencil 2), then draw its inside over the ground there
        const ow = wd + 0.4, ol = len + N0(pr.landing, 1.2) + 0.3, mask = new T.Mesh(new T.PlaneGeometry(ow, ol), new T.MeshBasicMaterial({ transparent: true, colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: 2, stencilFunc: T.AlwaysStencilFunc, stencilZPass: T.ReplaceStencilOp }));
        mask.rotation.x = -Math.PI / 2; mask.position.set(0, 0.04, ol / 2 - 0.1); mask.renderOrder = 50; g.add(mask); (this.exPits ||= []).push({ g, P }); // drawn only while its floor is solid (a ghost would show the pit through the ground)
        const liner = new T.Mesh(new T.BoxGeometry(ow - 0.02, dp + 0.3, ol - 0.02), new T.MeshStandardMaterial({ transparent: true, color: 0x6e737a, roughness: 1, side: T.BackSide, depthWrite: true, depthFunc: T.AlwaysDepth, stencilWrite: true, stencilRef: 2, stencilFunc: T.EqualStencilFunc, stencilZPass: T.KeepStencilOp }));
        liner.position.set(0, -dp / 2 - 0.1, ol / 2 - 0.1); liner.renderOrder = 51; g.add(liner);
        const after = me => { me.renderOrder = 52; return me; };
        // `house_side` (-1 / 1): the side that is the house wall (plaster, a cellar window, the door at the foot); `landing`: its length
        const hs = Math.sign(N0(pr.house_side, 0)), LL = N0(pr.landing, 1.2), tileC = late({ color: 0xb0683a, roughness: 0.8 }), dark = late({ color: 0x55595f, roughness: 0.95 }), plaster2 = late({ color: 0xeeeae2, roughness: 0.95 });
        const cope = mat(P, { color: 0xd08a4e, roughness: 0.7 }), rust = mat(P, { color: 0x8b3f33, roughness: 0.6, metalness: 0.3 });
        for (let i = 0; i < n; i++) after(add(new T.BoxGeometry(wd, dp / n, len / n + 0.02), stone, 0, -dp * (i + 1) / n + dp / n / 2, len * (i + 0.5) / n)); // going down towards +z (the way it faces)
        after(add(new T.BoxGeometry(wd, 0.1, LL), tileC, 0, -dp - 0.05, len + LL / 2)); // the landing: brown tiles
        for (const sx2 of [-1, 1]) {
          if (sx2 === hs) { after(add(new T.BoxGeometry(0.04, dp + 0.05, len + LL), plaster2, sx2 * (wd / 2 + 0.02), -dp / 2, (len + LL) / 2)); continue; } // the house wall
          after(add(new T.BoxGeometry(0.2, dp + 0.15, len + LL), conc, sx2 * (wd / 2 + 0.1), -dp / 2 + 0.07, (len + LL) / 2));
          add(new T.BoxGeometry(0.28, 0.06, len + LL + 0.2), cope, sx2 * (wd / 2 + 0.1), 0.15, (len + LL) / 2); // tiled coping on the low wall
        }
        after(add(new T.BoxGeometry(wd + 0.4, dp + 0.15, 0.2), dark, 0, -dp / 2 + 0.07, len + LL + 0.1)); // the end wall
        add(new T.BoxGeometry(wd + 0.45, 0.06, 0.28), cope, 0, 0.15, len + LL + 0.1);
        if (hs) { after(add(new T.BoxGeometry(0.06, 2.0, 0.9), late({ color: 0x8a5a33, roughness: 0.7 }), hs * (wd / 2 + 0.03), -dp + 1.0, len + LL / 2)); // the cellar door, in the house wall
          after(add(new T.BoxGeometry(0.05, 0.55, 0.85), late({ color: 0x2a3340, roughness: 0.2, metalness: 0.4 }), hs * (wd / 2 + 0.035), -dp * 0.35, len * 0.6)); } // a cellar window above the steps
        else after(add(new T.BoxGeometry(wd, 2.1, 0.06), late({ color: 0x5a4636, roughness: 0.7 }), 0, -dp + 1.05, len + LL - 0.03));
        // a round rusty-red railing on the low wall (not along the house)
        const rx = hs ? [-hs] : [-1, 1];
        for (const sx2 of rx) { add(new T.BoxGeometry(0.045, 0.045, len + LL + 0.1), rust, sx2 * (wd / 2 + 0.1), 1.05, (len + LL) / 2); for (let z = 0.05; z <= len + LL + 0.1; z += 1.2) add(new T.BoxGeometry(0.035, 0.87, 0.035), rust, sx2 * (wd / 2 + 0.1), 0.62, z); }
        add(new T.BoxGeometry(wd + 0.25, 0.045, 0.045), rust, 0, 1.05, len + LL + 0.1); add(new T.BoxGeometry(0.035, 0.87, 0.035), rust, (hs || 1) * (wd / 2), 0.62, len + LL + 0.1);
      } else add(new T.BoxGeometry(N0(pr.w, 0.5), N0(pr.h, 0.5), N0(pr.d, 0.5)), mat(P, { color: new T.Color(pr.color || '#888888') }), 0, N0(pr.h, 0.5) / 2, 0);
      if (pr.entity) g.traverse(o => { if (o.isMesh) o.userData.cam = pr.entity; });
      this.exCams.push(g); this._tag(g, pr.name || '', 'out', 1.25);
    }
    for (const g of this.exCams) if (g.userData.tagName) this._tag(g, g.userData.tagName, 'out', 0.35);
    // a doorbell that rings (`ring`): a blue ring round it that pulses while it rings
    this.exRing = null;
    for (const g of this.exCams) { const cm = (MODEL.cameras || []).find(c2 => c2.entity === g.children[0]?.userData.cam && c2.ring); if (!cm) continue;
      const rm = new T.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide }), ring = new T.Mesh(new T.RingGeometry(0.1, 0.13, 32), rm); ring.position.set(0, 0, 0.05); ring.userData.cam = cm.entity; g.add(ring);
      this.exRing = { g, cm, rm, ring, t: 0 }; }
    this._buildFlows(part);
    if (C.exterior === 'start') { this.exOut = true; this.extK = 1; this._extPending = true; } // framed on the first frame (the view's size is known then)
  }
  // `weather` (a weather entity): what the sky does, in the scene. Rain and snow fall (blown by the wind), hail bounces
  // down, a storm flashes, fog closes in, clouds dim the sun; snow lies on the roof. With it, the sun stands where
  // sun.sun says (its shadows move through the day).
  _wxSync(c) {
    const id = this.card?._config?.weather; if (!id) { this.wx = null; return; }
    const st = c.s(id), a = st?.attributes || {}, cond = st?.state || '';
    const W = { sun: 1, rain: 0, snow: 0, hail: 0, fog: 0, flash: false, cond };
    const set = (o) => Object.assign(W, o);
    ({ 'clear-night': () => set({ sun: 1 }), sunny: () => set({ sun: 1 }), partlycloudy: () => set({ sun: 0.75 }), cloudy: () => set({ sun: 0.5 }), fog: () => set({ sun: 0.45, fog: 1 }),
      rainy: () => set({ sun: 0.4, rain: 0.55 }), pouring: () => set({ sun: 0.3, rain: 1 }), lightning: () => set({ sun: 0.4, flash: true }), 'lightning-rainy': () => set({ sun: 0.3, rain: 0.85, flash: true }),
      snowy: () => set({ sun: 0.45, snow: 0.8 }), 'snowy-rainy': () => set({ sun: 0.4, snow: 0.4, rain: 0.35 }), hail: () => set({ sun: 0.35, hail: 0.8 }), windy: () => set({ sun: 0.75 }), 'windy-variant': () => set({ sun: 0.6 }), exceptional: () => set({ sun: 0.5 }) }[cond] || (() => {}))();
    if (isFinite(Number(a.cloud_coverage))) W.sun = Math.min(W.sun, 1 - 0.6 * Number(a.cloud_coverage) / 100);
    const ws = Number(a.wind_speed), wb = Number(a.wind_bearing), kmh = /m\/s/.test(a.wind_speed_unit || '') ? ws * 3.6 : ws;
    W.wind = isFinite(kmh) ? Math.min(kmh, 80) / 3.6 : 0; W.windDir = isFinite(wb) ? wb : 270; // blowing from that bearing
    W.temp = Number(a.temperature);
    // snow lying on the roof: while it snows, and after it while it stays at or below freezing
    this.snowOn = W.snow > 0 || (this.snowOn && isFinite(W.temp) && W.temp <= 0.5);
    const sun = c.s(E.sun)?.attributes, az = Number(sun?.azimuth), el = Number(sun?.elevation);
    this.sunAt = isFinite(az) && isFinite(el) ? { az, el } : null;
    this.wx = W; this._dirty = true;
  }
  _wxLight(dt) {
    const W = this.wx; if (!W) return;
    const T = this.T, k = Math.min(1, dt * 1.5);
    this._wxSun = (this._wxSun ?? 1) + (W.sun - (this._wxSun ?? 1)) * k;
    this.sun.intensity *= this._wxSun; this.hemi.intensity *= 0.75 + 0.25 * this._wxSun;
    if (this.sunAt) { // where the sun is now (not below 10°, so the shadows stay on the plot)
      const r = Math.PI / 180, e = Math.max(10, this.sunAt.el) * r, A = this.sunAt.az * r, S = (SPAN * 0.72 + 3) * 1.8;
      this.sun.position.set(Math.sin(A) * Math.cos(e) * S, Math.sin(e) * S, -Math.cos(A) * Math.cos(e) * S);
    }
    if (W.flash) { const now = performance.now(); if (!this._flashAt || now > this._flashAt + 6000) this._flashAt = now + 2500 + Math.random() * 7000; const f = now - this._flashAt; if (f > 0 && f < 220) { this.hemi.intensity += 3 * (f < 60 || (f > 120 && f < 170) ? 1 : 0.2); this._dirty = true; } }
    // fog: the far side of the plot fades into it
    const fg = W.fog ? 1 : W.rain > 0.8 ? 0.35 : 0;
    if (fg) { const col = new T.Color(0x1b2337); if (!this.scene.fog) this.scene.fog = new T.Fog(col, 10, 60); const r = this.orbit?.radius || 25; this.scene.fog.near = r * 0.9 + (1 - fg) * 20; this.scene.fog.far = r * 2.6 + (1 - fg) * 60; } // starts behind the house: it stays clear, the far side fades
    else if (this.scene.fog) this.scene.fog = null;
    for (const m of this.roofMats || []) { const v = this.snowOn ? 0.55 : 0; if (m.emissiveIntensity !== v) { m.emissive?.set(0xe9eef5); m.emissiveIntensity = v; } }
  }
  // the falling rain / snow / hail: drops over the plot, moved each frame; returns whether it keeps the view drawing
  _wxFrame(dt) {
    this._pvTag();
    const W = this.wx, T = this.T, want = W ? (W.hail ? 'hail' : W.snow > W.rain ? 'snow' : W.rain ? 'rain' : null) : null;
    if ((this.wxP?.kind || null) !== want) {
      if (this.wxP) { this.scene.remove(this.wxP.obj); this.wxP.obj.geometry.dispose(); this.wxP = null; }
      if (want) {
        const n = want === 'rain' ? 1400 : want === 'snow' ? 1100 : 600, X = PLAN_W / 2 + 6, Z = PLAN_D / 2 + 6, H = 14;
        const p = new Float32Array(n * (want === 'rain' ? 6 : 3)), seed = [];
        for (let i = 0; i < n; i++) seed.push([(Math.random() * 2 - 1) * X, Math.random() * H, (Math.random() * 2 - 1) * Z, Math.random() * 6.28]);
        const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(p, 3));
        const obj = want === 'rain' ? new T.LineSegments(g, new T.LineBasicMaterial({ color: 0xa9c2de, transparent: true, opacity: 0.5, depthWrite: false }))
          : new T.Points(g, new T.PointsMaterial({ color: 0xffffff, size: want === 'snow' ? 0.09 : 0.06, transparent: true, opacity: want === 'snow' ? 0.9 : 0.8, depthWrite: false }));
        obj.frustumCulled = false; this.scene.add(obj); this.wxP = { kind: want, obj, seed, X, Z, H };
      }
    }
    if (!this.wxP) return false;
    const P = this.wxP, a = P.obj.geometry.attributes.position.array, amt = want === 'rain' ? W.rain : want === 'snow' ? W.snow : W.hail;
    const r = Math.PI / 180, wd = (W.windDir + 180) * r, wv = W.wind * (want === 'snow' ? 0.5 : 0.25), vx = Math.sin(wd) * wv, vz = -Math.cos(wd) * wv, vy = want === 'rain' ? -9 : want === 'snow' ? -0.9 : -12;
    const shown = Math.floor(P.seed.length * Math.max(0.15, amt)), t = performance.now() / 1000;
    for (let i = 0; i < P.seed.length; i++) {
      const d = P.seed[i];
      d[0] += (vx + (want === 'snow' ? Math.sin(t * 1.3 + d[3]) * 0.35 : 0)) * dt; d[1] += vy * dt; d[2] += vz * dt;
      if (d[1] < 0) { d[1] += P.H; d[0] = (Math.random() * 2 - 1) * P.X; d[2] = (Math.random() * 2 - 1) * P.Z; }
      const y = i < shown ? d[1] : -50;
      if (want === 'rain') { const o = i * 6, L = 0.045; a[o] = d[0]; a[o + 1] = y; a[o + 2] = d[2]; a[o + 3] = d[0] - vx * L; a[o + 4] = y - vy * L; a[o + 5] = d[2] - vz * L; }
      else { a[i * 3] = d[0]; a[i * 3 + 1] = y; a[i * 3 + 2] = d[2]; }
    }
    P.obj.geometry.attributes.position.needsUpdate = true;
    return true;
  }
  // small name tags on things (`tags`, on by default): markers inside, cameras and the heat pump outside; quiet, never tappable
  _tag(obj, text, where, up = 0.3) { if (this.card?._config?.tags === false || !text) return; (this.tagList ||= []).push({ obj, text, where, up }); }
  _tagsFrame() {
    if (!this.tagList?.length) return;
    if (!this.tagEl) { const el = this.tagEl = document.createElement('div'); el.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden'; this.vp.appendChild(el); }
    const W = this.vp.clientWidth, H = this.vp.clientHeight, v = new this.T.Vector3(), k = this.extK || 0, now = performance.now();
    // outside: a tag hides behind the house (checked a few times a second, not every frame)
    const occ = k > 0.7 && this.exg && now - (this._occT || 0) > 250 ? (this._occT = now, this._occR ||= new this.T.Raycaster()) : null;
    for (const t of this.tagList) {
      if (!t.el) { t.el = document.createElement('span'); t.el.textContent = t.text; t.el.style.cssText = 'position:absolute;left:0;top:0;padding:1px 6px;border-radius:7px;background:rgba(15,23,42,.55);color:rgba(226,232,240,.85);font:500 10px/1.4 system-ui,sans-serif;white-space:nowrap;transition:opacity .25s;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)'; this.tagEl.appendChild(t.el); }
      const show = (t.where === 'out' ? k > 0.7 : k < 0.3) && this._shown(t.obj);
      if (!show) { if (t.el.style.opacity !== '0') t.el.style.opacity = '0'; continue; }
      t.obj.getWorldPosition(v); v.y += t.up;
      if (t.where === 'out' && occ) { const d = v.distanceTo(this.cam.position); occ.set(this.cam.position, v.clone().sub(this.cam.position).normalize()); occ.far = d - 0.9; // what sits right by it (eaves over a camera) does not hide it
        t.hid = occ.intersectObject(this.exg, true).some(h => h.object.isMesh && h.object.visible && h.object.material?.colorWrite !== false && !(h.object.material?.opacity < 0.5) && !t.obj.getObjectById(h.object.id)); }
      v.project(this.cam);
      if (v.z > 1 || t.hid) { t.el.style.opacity = '0'; continue; }
      t.el.style.opacity = '1'; t.el.style.transform = `translate(-50%,-100%) translate(${((v.x + 1) / 2 * W).toFixed(1)}px,${((1 - v.y) / 2 * H).toFixed(1)}px)`;
    }
  }
  // outside: the PV power now, on a tag above the modules
  _pvTag() {
    const on = this.exg && this.pvAt && this.pvText && (this.extK || 0) > 0.6;
    if (!this.pvEl) { if (!on) return; const el = this.pvEl = document.createElement('div'); el.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;display:flex;flex-direction:column;align-items:center;gap:1px;padding:6px 12px;border-radius:14px;background:rgba(15,23,42,.72);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#fde68a;font:600 13px/1.2 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.35);border:1px solid rgba(253,230,138,.35);white-space:nowrap;transition:opacity .3s'; this.vp.appendChild(el); }
    const el = this.pvEl; el.style.opacity = on ? 1 : 0; if (!on) return;
    if (el._t !== this.pvText) { el._t = this.pvText; el.innerHTML = `<div style="display:flex;align-items:center;gap:6px;font-size:15px"><span style="font-size:16px">☀</span>${this.pvText.replace('<span>', '</div><span style="color:#cbd5e1;font-weight:500;font-size:11px">')}`; if (!this.pvText.includes('<span>')) el.innerHTML += '</div>'; }
    const v = this.pvAt.clone(); v.y += this.exg.position.y + (this.exParts.roof?.g.position.y || 0); v.project(this.cam);
    const W = this.vp.clientWidth, H = this.vp.clientHeight;
    el.style.transform = `translate(-50%,-100%) translate(${((v.x + 1) / 2 * W).toFixed(1)}px,${((1 - v.y) / 2 * H).toFixed(1)}px)`;
  }

  // the camera outside: the whole house in view (from a little higher, so the roof shows)
  _extGoal() {
    const S = this.storeys, L = this.level, tops = Object.keys(S.y).map(Number).filter(l => l >= 0).map(l => S.y[l] + S.height[l]);
    const roofTopY = Math.max(...tops, ...this._roofs().map(R => (S.y[R.level] ?? 0) + R.height + ROOF_T + 0.8));
    const B = this.exBox || [0, 0, PLAN_W, PLAN_D], [cx, cz] = this.w((B[0] + B[2]) / 2, (B[1] + B[3]) / 2);
    const tv = Math.tan(this.cam.fov * Math.PI / 360), a = this.cam.aspect, span = Math.hypot(B[2] - B[0], B[3] - B[1]) / 2 + 1.5;
    return { phi: 1.08, radius: clamp(span / Math.min(tv, tv * a) * 1.0, 8, SPAN * 5), target: new this.T.Vector3(cx, roofTopY / 2.4, cz) };
  }
  _extEnter(snap) {
    const g = this.goal; this._inGoal = { theta: g.theta, phi: g.phi, radius: g.radius, target: g.target.clone() };
    const e = this._extGoal(); g.phi = e.phi; g.radius = e.radius; g.target.copy(e.target); this.card._select?.(null);
    if (snap) { Object.assign(this.orbit, { theta: g.theta, phi: g.phi, radius: g.radius }); this.orbit.target.copy(g.target); }
    this._dirty = true;
  }
  // in or out: outside, the whole house; inside, the shown floor as before (the camera back where it was)
  setExterior(out) {
    if (!this.exg || !!out === !!this.exOut) return;
    this.exOut = !!out;
    if (out) { this.vmode = '3d'; this._extEnter(false); }
    else { const s = this._inGoal; if (s) { Object.assign(this.goal, { phi: s.phi, radius: s.radius }); this.goal.target.copy(s.target); } else { Object.assign(this.goal, { phi: this.homePhi ?? 0.92, radius: this.baseR || 27 }); this.goal.target.copy(this.baseT || new this.T.Vector3()); } }
    this.card._extChanged?.(this.exOut); this._dirty = true;
  }
  // each frame: the way out lifts the upper floors and the roof into place and fades the shells in; the way in the reverse
  // outside: a real sky (day blue, golden at sunrise / sunset, night with stars) and the ground, from the sun and the clouds
  _skyFrame(dt) {
    const T = this.T, kx = this.extK || 0, k = this.card?._config?.exterior ? 1 : kx, kl = this.card?._config?.exterior ? 0.45 + 0.55 * kx : kx; // the sky stays inside too; the extra daylight is softer there
    if (!this.sky) {
      if (k < 0.01) return 0;
      const geo = new T.SphereGeometry(150, 32, 16), n = geo.attributes.position.count; geo.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(n * 3), 3));
      const dome = new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false })); dome.renderOrder = -10; dome.frustumCulled = false;
      const gm = new T.MeshStandardMaterial({ color: 0x6f8f4e, roughness: 1, transparent: true, opacity: 0, depthWrite: false }), ground = new T.Mesh(new T.PlaneGeometry(300, 300), gm);
      ground.rotation.x = -Math.PI / 2; ground.position.y = -0.04; ground.renderOrder = -4; ground.receiveShadow = true;
      const sp = []; for (let i = 0; i < 500; i++) { const u = Math.random() * 6.283, v = 0.08 + Math.random() * 1.45, r = 140; sp.push(Math.cos(u) * Math.cos(v) * r, Math.sin(v) * r, Math.sin(u) * Math.cos(v) * r); }
      const sg = new T.BufferGeometry(); sg.setAttribute('position', new T.Float32BufferAttribute(sp, 3));
      const stars = new T.Points(sg, new T.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false })); stars.renderOrder = -9; stars.frustumCulled = false;
      this.scene.add(dome, ground, stars); this.sky = { dome, ground, gm, stars, key: '' };
    }
    const S = this.sky, el = this.sunAt?.el ?? ((this.day ?? 0.6) * 24 - 6), cl = 1 - (this._wxSun ?? 1); // cl: 0 clear … ~0.7 overcast
    const day = Math.max(0, Math.min(1, (el + 4) / 16)), night = Math.max(0, Math.min(1, (-el - 2) / 8)), gold = Math.max(0, 1 - Math.abs(el - 3) / 9) * (1 - cl);
    // daylight outside is brighter and whiter than the cosy blue of the rooms
    const nk = kl * night; this.hemi.intensity *= 1 - 0.2 * nk; this.sun.intensity *= 1 - 0.45 * nk; this.renderer.toneMappingExposure += 0.05 * nk; if (nk > 0.01) this.hemi.color.lerp(new T.Color(0x9fb6e8), nk * 0.6); // moonlight: dimmer and bluer, not black // night: the house goes dark, lit windows stand out
    const b = kl * day * (1 - cl * 0.5); this.hemi.intensity *= 1 + 0.9 * b; this.sun.intensity *= 1 + 0.35 * b; this.renderer.toneMappingExposure += 0.3 * b;
    this.hemi.color.setHex(0xbfd4ff).lerp(new T.Color(0xf4f7ff), b); this.hemi.groundColor.setHex(0x1a1f2e).lerp(new T.Color(0x5b6b45), b);
    if (gold > 0.05 && k > 0.01) this.sun.color.lerp(new T.Color(0xffa860), gold * kl * 0.7);
    const key = [k.toFixed(2), kl.toFixed(2), el.toFixed(0), cl.toFixed(2), this.snowOn ? 1 : 0].join('|'); if (key === S.key) return 0; S.key = key;
    const C = h => new T.Color(h), mix = (a, b, t) => a.clone().lerp(b, Math.max(0, Math.min(1, t)));
    let zen = mix(C(0x101f3e), C(0x3a7fd8), day), hor = mix(C(0x2c4068), C(0xcfe6fb), day);
    hor = mix(hor, C(0xf3a35f), gold * 0.85); zen = mix(zen, C(0x34507e), gold * 0.4);
    const grey = mix(C(0x1e2738), C(0x9aa6b4), day); zen = mix(zen, grey, cl); hor = mix(hor, mix(C(0x1b2433), C(0xc8cfd8), day), cl);
    const pos = S.dome.geometry.attributes.position, col = S.dome.geometry.attributes.color, gnd = mix(C(0x22331f), C(0x7a9a52), day * (1 - cl * 0.3));
    for (let i = 0; i < pos.count; i++) { const y = pos.getY(i) / 150, c = y >= 0 ? mix(hor, zen, Math.pow(y, 0.55)) : mix(hor, gnd.clone().multiplyScalar(0.7), Math.min(1, -y * 6)); col.setXYZ(i, c.r, c.g, c.b); }
    col.needsUpdate = true;
    S.dome.material.opacity = k; S.dome.visible = k > 0.01;
    S.gm.color.copy(this.snowOn ? mix(C(0x6b7480), C(0xe8edf2), day) : gnd); S.gm.opacity = k; S.ground.visible = k > 0.01; const tr = k < 0.999; if (S.gm.transparent !== tr) { S.gm.transparent = tr; S.gm.needsUpdate = true; } // opaque, it is drawn first and a stairwell below the floor shows through it
    S.stars.material.opacity = k * night * (1 - cl); S.stars.visible = S.stars.material.opacity > 0.01;
    if (this.gridM) this.gridM.material.opacity = 1 - k;
    if (this.scene.fog) this.scene.fog.color.copy(hor);
    this._dirty = true; return 0;
  }
  // the doorbell rings: go outside, turn round to the door and let it pulse (`open`: also show its picture)
  _ringing() {
    const T = this.T, R = this.exRing; if (!R) return; R.t = 25; this._dirty = true;
    if (!this.exOut) this.setExterior(true);
    const dir = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[R.cm.facing] || [0, -1], g = this.goal; let th = Math.atan2(dir[0], dir[1]) + 0.35;
    while (th - g.theta > Math.PI) th -= Math.PI * 2; while (g.theta - th > Math.PI) th += Math.PI * 2;
    const p = new T.Vector3(); R.g.getWorldPosition(p);
    Object.assign(g, { theta: th, phi: 1.2, radius: Math.max(9, Math.min(g.radius, 14)) }); g.target.set(p.x, Math.max(1, p.y - 0.4), p.z); if (this.spin != null) this.spin = false;
    if (R.cm.open) this.card.more(R.cm.entity);
  }
  // `energy` (house): where the power goes, as glowing dots running between the PV, the grid, the battery and the house
  _buildFlows(part) {
    const T = this.T, N = (v, d) => (v == null || isNaN(Number(v)) ? d : Number(v)), E = MODEL.energy; this.flows = null; if (this.flowG) { this.flowG.parent?.remove(this.flowG); this.flowG = null; }
    if (!E || !E.hub) return;
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const x = cv.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    const tex = new T.CanvasTexture(cv), G = this.flowG = new T.Group(); G.renderOrder = 90; part(0).g.add(G);
    const V = a => { const [wx, wz] = this.w(a[0], a[1]); return new T.Vector3(wx, a[2] ?? 0, wz); };
    const hub = V(E.hub), defs = [ // [entity, from, to, colour]: positive power runs from → to
      [E.pv, E.pv_at, E.hub, 0xfacc15, E.pv_via, 'pv'], [E.grid, E.grid_at, E.hub, 0xf87171, E.grid_via, 'grid'], [E.battery, E.hub, E.battery_at, 0x34d399, E.battery_via, 'battery'],
      [E.wallbox, E.hub, E.wallbox_at, 0x60a5fa, E.wallbox_via, 'wallbox'], [E.heatpump, E.hub, E.heatpump_at, 0xfb923c, E.heatpump_via, 'heatpump']];
    this.flows = [];
    for (let [entity, a, b, col, via, nm] of defs) { if (!entity || !a || !b) continue; if (nm && E[nm + '_color']) col = new T.Color(E[nm + '_color']).getHex(); // `<name>_color`: own colour
      // laid like a cable: straight runs and right angles, under the cellar ceiling between the devices (`<name>_via`: own corner points)
      const A = V(a), B = V(b), cy = N(E.cable_y, -0.4), pts = [A];
      if (Array.isArray(via) && via.length) for (const q of via) pts.push(V(q));
      else pts.push(new T.Vector3(A.x, cy, A.z), new T.Vector3(B.x, cy, A.z), new T.Vector3(B.x, cy, B.z));
      pts.push(B);
      const P = pts.filter((q, k) => !k || q.distanceTo(pts[k - 1]) > 0.01), cum = [0]; for (let k = 1; k < P.length; k++) cum.push(cum[k - 1] + P[k].distanceTo(P[k - 1]));
      const total = cum[cum.length - 1] || 1, curve = { getPoint: t => { const d = t * total; let k = 1; while (k < P.length - 1 && cum[k] < d) k++; const f = (d - cum[k - 1]) / ((cum[k] - cum[k - 1]) || 1); return P[k - 1].clone().lerp(P[k], f); } };
      const n = Math.max(10, Math.round(total * 3)), pos = new Float32Array(n * 3), geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(pos, 3));
      const m = new T.PointsMaterial({ map: tex, color: col, size: 0.3, transparent: true, opacity: 0, depthTest: false, depthWrite: false, sizeAttenuation: true });
      const pts3 = new T.Points(geo, m); pts3.renderOrder = 91; pts3.frustumCulled = false; G.add(pts3);
      const lm = new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, depthTest: false, depthWrite: false }), line = new T.Group(); line.renderOrder = 89; G.add(line);
      for (let k = 1; k < P.length; k++) { const a2 = P[k - 1], b2 = P[k], w = 0.05, c2 = new T.Mesh(new T.BoxGeometry(Math.abs(b2.x - a2.x) + w, Math.abs(b2.y - a2.y) + w, Math.abs(b2.z - a2.z) + w), lm); c2.position.copy(a2).add(b2).multiplyScalar(0.5); c2.renderOrder = 89; line.add(c2); }
      this.flows.push({ entity, curve, pts: pts3, line, pos, n, m, lm, kw: 0, ph: Math.random(), invert: entity === E.battery && E.battery_invert });
    }
  }
  // the badge on a moving shutter: a round teal disc with a white arrow (dir 1: down, -1: up)
  _arrowTex(dir) {
    const k = (this._arrTex ||= {}); if (k[dir]) return k[dir];
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    g.fillStyle = 'rgba(15,118,110,0.92)'; g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 5; g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); const d = dir > 0 ? 1 : -1;
    g.moveTo(64, 64 + 36 * d); g.lineTo(30, 64 - 4 * d); g.lineTo(52, 64 - 4 * d); g.lineTo(52, 64 - 34 * d); g.lineTo(76, 64 - 34 * d); g.lineTo(76, 64 - 4 * d); g.lineTo(98, 64 - 4 * d); g.closePath(); g.fill();
    const t = new this.T.CanvasTexture(c); t.colorSpace = this.T.SRGBColorSpace; return (k[dir] = t);
  }

  _flowFrame(dt, k) {
    if (!this.flows?.length) return 0;
    let on = 0;
    for (const F of this.flows) {
      const p = Math.abs(F.kw), live = p > 0.05 && k > 0.5, vis = live ? Math.min(1, (k - 0.5) * 2) : 0;
      F.m.opacity += (vis * 0.95 - F.m.opacity) * Math.min(1, dt * 3); F.lm.opacity = F.m.opacity * 0.45; F.m.size = 0.4 + Math.min(0.4, Math.sqrt(p) * 0.16);
      if (F.m.opacity < 0.01) { F.pts.visible = F.line.visible = false; continue; } F.pts.visible = F.line.visible = true; on = 1;
      F.ph = (F.ph + dt * (0.08 + Math.min(0.35, Math.sqrt(p) * 0.12)) * Math.sign(F.kw) + 1) % 1;
      for (let i = 0; i < F.n; i++) { const t = (i / F.n + F.ph) % 1, q = F.curve.getPoint(t); F.pos[i * 3] = q.x; F.pos[i * 3 + 1] = q.y; F.pos[i * 3 + 2] = q.z; }
      F.pts.geometry.attributes.position.needsUpdate = true;
    }
    return on;
  }
  _extFrame(dt) {
    if (!this.exg) return 0;
    if (this._extPending && this.cam.aspect) { this._extPending = false; this._extEnter(true); this._inGoal = null; this.card._extChanged?.(true); }
    const goal = this.exOut ? 1 : 0, k0 = this.extK ?? 0;
    let k = k0 + (goal - k0) * Math.min(1, dt * 2.6); if (Math.abs(goal - k) < 0.003) k = goal;
    this.extK = k;
    // outside, the house stands on the ground: the shown floor rises to its height and the ground floor's plot (garden)
    // shows; inside, everything moves back down so the shown floor is on the ground as usual
    const L = this.level, S = this.storeys, e = k * k * (3 - 2 * k), yL = S.y[L] ?? 0;
    // switching floors: the shown floor's height glides to the new one (the new floor rises or sinks into place)
    if (this.exF == null) this.exF = yL;
    let fMv = 0; if (Math.abs(yL - this.exF) > 0.002) { this.exF += (yL - this.exF) * Math.min(1, dt * 3.2); fMv = 1; } else this.exF = yL;
    const base = -this.exF * (1 - e);
    const gh = this.card?._config?.exterior_ghost === false ? 0 : Number(this.card?._config?.exterior_ghost ?? 0.1) || 0;
    this.exg.visible = k > 0.001 || gh > 0; this.exg.position.y = base;
    const near = k > 0.5 ? 0.6 : 0.1; if (this.cam.near !== near) { this.cam.near = near; this.cam.updateProjectionMatrix(); }
    if (this.lv[L]) { this.lv[L].position.y = yL - this.exF * (1 - e); this.lv[L].visible = k < 0.985; } // fully outside, the inside isn't drawn
    if (this.lv[0] && L !== 0) { this.lv[0].visible = k > 0.001; this.lv[0].position.y = base; }
    for (const l in this.lv) if (Number(l) !== L && Number(l) !== 0 && this.lv[l].position.y) this.lv[l].position.y = 0;
    for (const key in this.exParts) {
      const P = this.exParts[key], lvl = key === 'roof' ? Infinity : Number(key), aboveL = lvl > L;
      // inside, the rest of the house stays as a faint ghost (`exterior_ghost`, 0.1 by default) where it stands
      const op = aboveL ? Math.max(gh, Math.min(1, e * 1.25)) : lvl === L ? Math.max(0, (e - 0.25) / 0.75) : Math.max(gh, e);
      // inside, the house comes apart around the shown floor: the roof and the floors above fly up, the ones below sink away
      const d = key === 'roof' ? Math.max(1, Math.max(...Object.keys(S.y).map(Number)) - L + 1) : lvl - L;
      const tgt = lvl === L ? 0 : d > 0 ? 3.5 + 2.5 * (d - 1) + (key === 'roof' ? 1.5 : 0) : -(3 + 2.5 * (-d - 1));
      if (P.off == null) P.off = tgt; if (Math.abs(tgt - P.off) > 0.003) { P.off += (tgt - P.off) * Math.min(1, dt * 2.8); fMv = 1; } else P.off = tgt;
      P.g.position.y = (1 - e) * P.off;
      P.g.visible = op > 0.01;
      P.op = op;
      for (const m of P.mats) { const o = m.userData.op0 * op; m.opacity = o; const tr = m.userData.tr0 || op < 0.999; if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; } m.depthWrite = op > 0.6; }
      const cs = op > 0.6; if (P.cs !== cs) { P.cs = cs; P.g.traverse(o => { if (o.isMesh) o.castShadow = cs; }); } // a ghost casts no shadow
    }
    if (this.lblLayer) { const lo = Math.max(0, 1 - k * 2.5); this.lblLayer.style.opacity = lo; this.lblLayer.style.pointerEvents = lo < 0.5 ? 'none' : ''; }
    // windows glow while their room's lights are on; the PV modules with what they make now
    for (const Q of this.exPits || []) Q.g.visible = (Q.P.op ?? 1) > 0.6;
    let winMv = 0;
    for (const W of this.exWins) {
      // an open plan (`open_rooms`): a room's window also shows the light of the rooms it is open to (a little weaker)
      const Lof = R => R ? Math.max(R.litT || 0, R.spotT || 0, (R.stripT || 0) * 0.7, (R.tvT || 0) * 0.5) : 0; // any light in the room (its target: the rooms' own fade does not run outside)
      let lit = Lof(this.rooms[W.room]); for (const G of MODEL.openRooms || []) if (G.includes(W.room)) for (const id of G) if (id !== W.room) lit = Math.max(lit, Lof(this.rooms[id]) * 0.75);
      W.cur = (W.cur ?? lit) + (lit - (W.cur ?? lit)) * Math.min(1, dt * 3); if (Math.abs(W.cur - lit) > 0.005) winMv = 1; lit = W.cur; // fades in and out
      const v = lit * (W.im ? 0.55 : 1.6); if (Math.abs(W.m.emissiveIntensity - v) > 0.01) W.m.emissiveIntensity = v;
      if (W.im) { const o = 0.42 + 0.53 * (1 - lit), u = W.m.userData; if (Math.abs((u.op0 ?? 1) - o) > 0.01) { const r = W.m.opacity / (u.op0 || 1); u.op0 = o; W.m.opacity = o * r; } W.im.color.setHex(0x1b2330).lerp(this._warmC ||= new this.T.Color(0xffd29a), Math.min(1, lit)); } // the glass clears as the room lights up
    }
    if (this.pvMat) this.pvMat.emissiveIntensity = 0.18 * Math.sqrt(this.pvLevel || 0);
    let covMv = winMv ? 2 : 0;
    if (this._flowFrame(dt, k)) covMv = 2;
    if (this.exRing && this.exRing.t > 0) { const R = this.exRing; R.t = Math.max(0, R.t - dt); const ph = (R.t * 1.6) % 1; R.rm.opacity = R.t > 0 ? 0.9 * (1 - ph) : 0; R.ring.scale.setScalar(1 + ph * 2.2); covMv = covMv || 2; }
    this._covT = (this._covT || 0) + dt;
    for (const O of this.exOps || []) {
      // a shutter on its way (`opening` / `closing`): it keeps moving at its own pace between the reports (Loxone: about one a
      // second), a little ahead of the last one but never past where it is going
      if (O.dir) O.tc = O.dir > 0 ? Math.min(O.goal, O.tc + O.spd * dt) : Math.max(O.goal, O.tc - O.spd * dt); // estimated by time: on at its speed until it reaches where it is going
      const dc = O.tc - O.closed, dO = O.to - O.open, rate = O.dir ? 6 : 1.6;
      if (Math.abs(dc) > 0.002 || Math.abs(dO) > 0.002) { O.closed += dc * Math.min(1, dt * rate); O.open += dO * Math.min(1, dt * 1.6); O.set(O.closed, O.open); covMv = 1; }
      if (O.arr) { // the arrow badge: fades in while it moves, bobs the way it goes
        const want = O.dir ? 1 : 0, a = O.arr.material; a.opacity += (want - a.opacity) * Math.min(1, dt * 5); if (a.opacity < 0.01 && !want) { if (O.arr.visible) { O.arr.visible = false; covMv = covMv || 2; } }
        else { O.arr.visible = true; if (O.dir && a.map !== this._arrowTex(O.dir)) a.map = this._arrowTex(O.dir); const bob = O.dir ? Math.sin(this._covT * 7) * 0.025 * O.dir : 0;
          if (O.arrAt) { const q = O.arrAt(O.closed); O.arr.position.set(q[0], q[1] - bob, q[2]); O.arr.quaternion.copy(this.cam.quaternion); } else O.arr.position.y = O.arrY(O.closed) + bob;
          covMv = covMv || 2; }
      }
    }
    if (covMv === 1) { this.renderer.shadowMap.needsUpdate = true; return 1; }
    if (covMv) return 1;
    if (k !== k0 || fMv) { this.renderer.shadowMap.needsUpdate = true; return 1; }
    return 0;
  }

  _buildFurniture() {
    const T = this.T;
    const mats = {};
    const M = (c, o = {}) => (mats[c + JSON.stringify(o)] ||= new T.MeshStandardMaterial({ color: c, roughness: o.r ?? 0.75, metalness: o.m ?? 0, emissive: o.e ?? 0x000000, emissiveIntensity: o.ei ?? 0, transparent: !!o.op, opacity: o.op ?? 1 }));
    let cur = null; // the piece being built, when it has entities: its meshes can be tapped
    let curIdx = null; // the piece being built (any piece): arrange mode drags it
    const tag = m => { if (curIdx != null) m.userData.fi = curIdx; if (cur) { m.userData.furn = cur.idx; cur.meshes.push(m); } return m; };
    this.fmov = {};
    const add = (room, geo, mat, x, y, z, shadow = true) => {
      const m = new T.Mesh(geo, mat); const [cx, cz] = this.w(x, z); m.position.set(cx, y, cz);
      m.castShadow = shadow; m.receiveShadow = true; m.userData.room = room; this._at().add(m); this.pick.push(m); return tag(m);
    };
    // axis-aligned box by center
    const box = (room, x, z, w, d, h, color, y = 0, o) => add(room, new T.BoxGeometry(w, h, d), M(color, o), x, y + h / 2, z);
    // box by extents
    const ext = (room, x0, z0, x1, z1, h, color, y = 0, o) => box(room, (x0 + x1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(z1 - z0), h, color, y, o);
    const rug = (room, x, z, w, d, color) => box(room, x, z, w, d, 0.015, color, 0.002, { r: 1 });
    const cyl = (room, x, z, r, h, color, y = 0, o) => add(room, new T.CylinderGeometry(r, r, h, 28), M(color, o), x, y + h / 2, z);
    const ball = (room, x, z, r, color, y) => add(room, new T.SphereGeometry(r, 20, 16), M(color, { r: 0.9 }), x, y, z);
    // sofa: footprint extents, back side n/s/e/w, arms on the two ends
    const sofa = (room, x0, z0, x1, z1, back, color, cushion, pillow, arms = 'both', cornerBack = null, ownCushion = false) => { // ownCushion: a cushion colour that was picked is drawn as picked
      const seatH = 0.42, backT = 0.22, armT = 0.18;
      // cushions the same colour as the frame would melt into it: they are drawn a shade lighter, so the seats show (not when a cushion colour was picked: that one is drawn as picked)
      const ch = c => [(c >> 16) & 255, (c >> 8) & 255, c & 255], [cr, cg, cb] = ch(cushion), [fr, fg, fb] = ch(color);
      if (!ownCushion && Math.abs(cr - fr) + Math.abs(cg - fg) + Math.abs(cb - fb) < 60) cushion = (Math.round(cr + (255 - cr) * 0.28) << 16) | (Math.round(cg + (255 - cg) * 0.28) << 8) | Math.round(cb + (255 - cb) * 0.28);
      ext(room, x0, z0, x1, z1, 0.3, color);
      const horiz = back === 'n' || back === 's';
      // the corner of an L-shaped sofa: a back on its outer end too
      if (cornerBack && horiz) { if (cornerBack === 'start') ext(room, x0, z0, x0 + backT, z1, 0.86, color); else ext(room, x1 - backT, z0, x1, z1, 0.86, color); }
      if (back === 'n') ext(room, x0, z0, x1, z0 + backT, 0.86, color);
      if (back === 's') ext(room, x0, z1 - backT, x1, z1, 0.86, color);
      if (back === 'w') ext(room, x0, z0, x0 + backT, z1, 0.86, color);
      if (back === 'e') ext(room, x1 - backT, z0, x1, z1, 0.86, color);
      const a0 = arms === 'both' || arms === 'start', a1 = arms === 'both' || arms === 'end';
      if (horiz) { if (a0) ext(room, x0, z0, x0 + armT, z1, 0.62, color); if (a1) ext(room, x1 - armT, z0, x1, z1, 0.62, color); }
      else { if (a0) ext(room, x0, z0, x1, z0 + armT, 0.62, color); if (a1) ext(room, x0, z1 - armT, x1, z1, 0.62, color); }
      // seat cushions
      const len = horiz ? (x1 - x0) - (a0 ? armT : 0) - (a1 ? armT : 0) : (z1 - z0) - (a0 ? armT : 0) - (a1 ? armT : 0);
      const n = Math.max(1, Math.round(len / 0.85)); const seg = len / n;
      for (let i = 0; i < n; i++) {
        if (horiz) {
          const sx = x0 + (a0 ? armT : 0) + seg * i, zz0 = back === 'n' ? z0 + backT : z0, zz1 = back === 's' ? z1 - backT : z1;
          ext(room, sx + 0.02, zz0 + 0.02, sx + seg - 0.02, zz1 - 0.04, 0.13, cushion, 0.3, { r: 0.95 });
          if (pillow && i % 2 === 0) { const pz = back === 'n' ? zz0 + 0.1 : zz1 - 0.1; box(room, sx + seg / 2, pz, 0.42, 0.14, 0.38, pillow, 0.43, { r: 1 }); }
        } else {
          const sz = z0 + (a0 ? armT : 0) + seg * i, xx0 = back === 'w' ? x0 + backT : x0, xx1 = back === 'e' ? x1 - backT : x1;
          ext(room, xx0 + 0.02, sz + 0.02, xx1 - 0.04, sz + seg - 0.02, 0.13, cushion, 0.3, { r: 0.95 });
          if (pillow && i % 2 === 0) { const px = back === 'w' ? xx0 + 0.1 : xx1 - 0.1; box(room, px, sz + seg / 2, 0.14, 0.42, 0.38, pillow, 0.43, { r: 1 }); }
        }
      }
    };
    // bed: center, width (across), length, head side n/s/e/w
    const bed = (room, x, z, wd, ln, head, frame, duvet, headboard, opts = {}) => {
      const alongX = head === 'e' || head === 'w';
      const W = alongX ? ln : wd, D = alongX ? wd : ln;
      box(room, x, z, W, D, 0.3, frame, 0, { r: 0.6 });
      box(room, x, z, W - 0.06, D - 0.06, 0.2, 0xf8fafc, 0.3, { r: 1 });
      // duvet covers the foot 72%
      const f = 0.72; const dl = ln * f;
      const off = (ln - dl) / 2;
      const dx = head === 'w' ? off : head === 'e' ? -off : 0, dz = head === 'n' ? off : head === 's' ? -off : 0;
      box(room, x + dx, z + dz, alongX ? dl : wd + 0.04, alongX ? wd + 0.04 : dl, 0.1, duvet, 0.42, { r: 1 });
      // pillows
      const np = wd > 1.4 ? 2 : 1; const ph = (ln / 2) - 0.25;
      for (let i = 0; i < np; i++) {
        const t = np === 1 ? 0 : (i ? 0.25 : -0.25) * wd;
        const px = alongX ? x + (head === 'w' ? -ph : ph) : x + t, pz = alongX ? z + t : z + (head === 'n' ? -ph : ph);
        box(room, px, pz, alongX ? 0.32 : 0.55, alongX ? 0.55 : 0.32, 0.13, opts.pillow || 0xffffff, 0.5, { r: 1 });
      }
      // headboard
      const hx = alongX ? x + (head === 'w' ? -(ln / 2 + 0.06) : ln / 2 + 0.06) : x, hz = alongX ? z : z + (head === 'n' ? -(ln / 2 + 0.06) : ln / 2 + 0.06);
      const hb = box(room, hx, hz, alongX ? 0.12 : wd + 0.14, alongX ? wd + 0.14 : 0.12, opts.hbH || 1.0, headboard, 0, { r: 0.85 });
      if (opts.house) { // house-shaped headboard: a flat triangular gable sitting on top of the headboard
        const gw = wd + 0.14, gh = 0.42;
        const shape = new T.Shape(); shape.moveTo(-gw / 2, 0); shape.lineTo(gw / 2, 0); shape.lineTo(0, gh); shape.closePath();
        const geo = new T.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false }); geo.translate(0, 0, -0.06);
        const roof = new T.Mesh(geo, M(0xf5f5f4, { r: 0.6 }));
        roof.position.set(hb.position.x, opts.hbH || 1.0, hb.position.z);
        if (alongX) roof.rotation.y = Math.PI / 2; // headboard runs along z for beds whose head is on an east/west wall
        roof.castShadow = true; roof.userData.room = room; this._at().add(roof); this.pick.push(roof); tag(roof);
        (this.roofs ||= []).push(roof);
      }
    };
    const chair = (room, x, z, face, color, seat) => { // face: direction the sitter looks (n/s/e/w)
      box(room, x, z, 0.46, 0.46, 0.46, seat || color, 0, { r: 0.9 });
      const bx = face === 'e' ? -0.21 : face === 'w' ? 0.21 : 0, bz = face === 's' ? -0.21 : face === 'n' ? 0.21 : 0;
      box(room, x + bx, z + bz, bx ? 0.05 : 0.46, bz ? 0.05 : 0.46, 0.52, color, 0.46, { r: 0.6 });
    };
    const table = (room, x, z, w, d, h, top, leg, o) => {
      box(room, x, z, w, d, 0.05, top, h - 0.05, o || { r: 0.35 });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(room, x + sx * (w / 2 - 0.07), z + sz * (d / 2 - 0.07), 0.06, 0.06, h - 0.05, leg);
    };
    // a phone lying on its back on a charger: shown only while it charges (see _update); `ew` lays it east–west
    const phone = (room, x, z, y, ew, f) => {
      const [pw, pd] = ew ? [0.16, 0.08] : [0.08, 0.16];
      const body = box(room, x, z, pw, pd, 0.012, C(f.phone_color, 0x1f2937), y, { r: 0.35, m: 0.4 });
      const m = box(room, x, z, pw - 0.012, pd - 0.012, 0.002, 0x0b1020, y + 0.012, { r: 0.15, e: 0x34d399, ei: 0 }); m.material = m.material.clone();
      const glow = new T.Mesh(new T.CircleGeometry(0.28, 32), new T.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }));
      const [gx, gz] = this.w(x, z); glow.rotation.x = -Math.PI / 2; glow.position.set(gx, y + 0.016, gz); this._at().add(glow);
      body.visible = m.visible = false;
      this.chargers.push({ m, glow, parts: [body, m], plug: f.plug || null, power: f.power || null, min: N(f.charging_w, 1.5), t: 0 });
    };
    // a plant: `kind` pot (a potted plant, the default), or palm, banana, fern, shrub, grass (built in plants.js); `y` lifts it
    // (a plant in a raised bed sits on its fill), `color` its leaves, `stems` > 1 makes a palm a clump
    const shade = (c, k) => { const o = new T.Color(c); o.multiplyScalar(k); return o.getHex(); };
    const plant = (room, x, z, s = 1, y = 0, color, kind = 'pot', stems = 1) => {
      const parts = kind !== 'pot' && plantParts(T, kind, s, { color, stems }, x * 7.31 + z * 3.17);
      if (parts) { for (const { geo, mat } of parts) add(room, geo, mat, x, y, z); return; }
      cyl(room, x, z, 0.2 * s, 0.38 * s, 0xd6cfc4, y, { r: 0.6 }); ball(room, x, z, 0.32 * s, color ?? 0x2f6b3a, y + 0.62 * s); ball(room, x + 0.12 * s, z - 0.08 * s, 0.22 * s, color != null ? shade(color, 1.2) : 0x3f8a4c, y + 0.85 * s);
    };
    // textured surfaces for paths and raised beds: one texture per surface, repeated to the piece's size
    const surfTex = this._surfTex ||= {};
    const surfMat = (kind, w, d) => { const base = surfTex[kind] ||= this._tex(kind), map = base.clone(), rep = SURF_REP[kind] || 2.5; map.needsUpdate = true; map.repeat.set(w / rep, d / rep); return new T.MeshStandardMaterial({ map, roughness: 0.95 }); };

    // pieces from the config (house.furniture / room.furniture, or the automatic set for automatic rooms)
    this.tvs = []; this.chargers = []; this.lamps = []; this.fans = []; this.markers = []; this.fpieces = []; this.blinds = []; this.vacuums = []; this.cars = []; this.pools = []; this.sprinklers = []; this.washers = []; this.steams = [];
    const N = (v, d) => (v == null || isNaN(Number(v)) ? d : Number(v));
    const C = (v, d) => toColor(v, d);
    const opt = f => ({ r: N(f.roughness, 0.75), m: N(f.metalness, 0), op: f.opacity != null ? N(f.opacity, 1) : undefined, e: f.emissive, ei: f.emissive ? N(f.emissive_intensity, 0.6) : 0 });
    const floorGlow = (x, z, r, color, y = 0.01) => {
      const g = new T.Mesh(new T.CircleGeometry(r, 32), new T.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }));
      const [gx, gz] = this.w(x, z); g.rotation.x = -Math.PI / 2; g.position.set(gx, y, gz); this._at().add(g); return g;
    };
    for (const f of FURN) {
      const rm = f.room || null;
      cur = f.entities?.length ? { idx: f.idx, f, meshes: [] } : null;
      this._cl = f.level ?? 0; curIdx = f.idx;
      const before = this._at().children.length;
      try {
        switch (f.type) {
          case 'box': box(rm, N(f.x, 0), N(f.z, 0), N(f.w, 0.5), N(f.d, 0.5), N(f.h, 0.5), C(f.color, 0x8b6b45), N(f.y, 0), opt(f)); break;
          case 'block': ext(rm, N(f.x0, 0), N(f.z0, 0), N(f.x1, 1), N(f.z1, 1), N(f.h, 0.5), C(f.color, 0x8b6b45), N(f.y, 0), opt(f)); break;
          case 'rug': rug(rm, N(f.x, 0), N(f.z, 0), N(f.w, 2), N(f.d, 1.5), C(f.color, 0x9ca3af)); break;
          case 'cylinder': cyl(rm, N(f.x, 0), N(f.z, 0), N(f.radius, 0.2), N(f.h, 0.5), C(f.color, 0xd6cfc4), N(f.y, 0), opt(f)); break;
          case 'ball': ball(rm, N(f.x, 0), N(f.z, 0), N(f.radius, 0.2), C(f.color, 0xf9a8d4), N(f.y, 0.2)); break;
          case 'sofa': sofa(rm, N(f.x0, 0), N(f.z0, 0), N(f.x1, 2), N(f.z1, 1), f.back || 'n', C(f.color, 0x475569), C(f.cushion, 0x64748b), f.pillow === false ? null : C(f.pillow, 0xe2e8f0), f.arms || 'both', f.cornerBack, f.cushion != null && f.cushion !== ''); break;
          case 'bed': bed(rm, N(f.x, 0), N(f.z, 0), N(f.width, 1.4), N(f.length, 2.0), f.head || 'n', C(f.frame, 0x7c5a3c), C(f.duvet, 0x93c5fd), C(f.headboard, 0xe8dcc8), { pillow: C(f.pillow, 0xffffff), house: !!f.house_headboard, hbH: f.headboard_height }); break;
          case 'chair': chair(rm, N(f.x, 0), N(f.z, 0), f.face || 'n', C(f.color, 0x334155), f.seat != null ? C(f.seat) : undefined); break;
          case 'table': table(rm, N(f.x, 0), N(f.z, 0), N(f.w, 1.2), N(f.d, 0.8), N(f.h, 0.76), C(f.top, 0xd8ccb2), C(f.leg, 0xb7a684), opt(f)); break;
          case 'plant': plant(rm, N(f.x, 0), N(f.z, 0), N(f.size, 1), N(f.y, 0), f.color != null ? C(f.color, 0x2f6b3a) : undefined, f.kind || 'pot', N(f.stems, 1)); break;
          case 'tv': { // a screen that flickers while its media player plays; facing = the direction the screen looks
            const w = N(f.w, 1.6), hh = N(f.h, 0.9), y = N(f.y, 0.6), alongX = !['e', 'w'].includes(f.facing || 'n');
            const m = box(rm, N(f.x, 0), N(f.z, 0), alongX ? w : 0.05, alongX ? 0.05 : w, hh, 0x05070c, y, { r: 0.2, e: 0x3b82f6, ei: 0 });
            m.material = m.material.clone();
            // the picture on its screen while the TV is on: what's playing (its cover art) or a lit "on" screen
            const fcg = ['n', 's', 'e', 'w'].includes(f.facing) ? f.facing : 'n', dir = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[fcg];
            const scr = new T.MeshBasicMaterial({ map: this._tvIdlePic(), transparent: true, opacity: 0, toneMapped: false, depthWrite: false });
            const sp = add(rm, new T.PlaneGeometry(w * 0.94, hh * 0.88), scr, N(f.x, 0) + dir[0] * 0.03, y + hh / 2, N(f.z, 0) + dir[1] * 0.03, false);
            sp.rotation.y = { n: Math.PI, s: 0, e: Math.PI / 2, w: -Math.PI / 2 }[fcg]; sp.visible = false;
            this.tvs.push({ m, scr, sp, aspect: w / hh, vis: 0, pic: null, entity: f.entities?.find(e => e.startsWith('media_player.')) || f.entity || null }); break;
          }
          case 'charger': { // a charging pad; the phone on it shows while it charges
            const x = N(f.x, 0), z = N(f.z, 0), y = N(f.y, 0.55);
            cyl(rm, x, z, 0.05, 0.008, C(f.color, 0xe5e7eb), y, { r: 0.4 });
            phone(rm, x, z, y + 0.008, false, f); break;
          }
          case 'stairs': this._stairs(f); break;
          case 'nightstand': { // bedside table: drawers on its front (`facing`), a table lamp on top that glows with its light
            const x = N(f.x, 0), z = N(f.z, 0), fc = f.facing || 's', ew = fc === 'e' || fc === 'w', W = N(f.w, 0.5), D = N(f.d, 0.4), H = Math.max(0.25, N(f.h, 0.55));
            const [fw, fd] = [W, D], wood = C(f.color, 0x7c5a3c), top = f.top != null ? C(f.top) : wood, hnd = C(f.handle, 0xd4b483);
            const sx = fc === 'e' ? 1 : fc === 'w' ? -1 : 0, sz = fc === 's' ? 1 : fc === 'n' ? -1 : 0, front = ew ? fw / 2 : fd / 2, across = ew ? fd : fw;
            box(rm, x, z, fw - 0.06, fd - 0.06, 0.05, 0x2a1f16, 0, { r: 0.9 }); // plinth, set back
            box(rm, x, z, fw, fd, H - 0.08, wood, 0.05, { r: 0.7 });
            box(rm, x, z, fw + 0.03, fd + 0.03, 0.03, top, H - 0.03, { r: 0.45 });
            const n = Math.max(1, Math.min(4, Math.round(N(f.drawers, 2)))), gap = 0.025, bodyH = H - 0.08 - gap, dh = (bodyH - gap * (n - 1)) / n - gap;
            const fr = (c => { const r = Math.min(255, ((c >> 16) & 255) + 22), g = Math.min(255, ((c >> 8) & 255) + 18), b = Math.min(255, (c & 255) + 14); return (r << 16) | (g << 8) | b; })(wood);
            for (let k = 0; k < n; k++) {
              const y = 0.05 + gap + k * (dh + gap * 2), dx = x + sx * (front + 0.006), dz = z + sz * (front + 0.006);
              box(rm, dx, dz, ew ? 0.012 : across - 0.05, ew ? across - 0.05 : 0.012, dh, fr, y, { r: 0.6 });
              box(rm, x + sx * (front + 0.02), z + sz * (front + 0.02), ew ? 0.02 : Math.min(0.14, across * 0.3), ew ? Math.min(0.14, across * 0.3) : 0.02, 0.02, hnd, y + dh / 2 - 0.01, { r: 0.3, m: 0.7 });
            }
            if (f.plug) phone(rm, x + sx * front * 0.35 + (ew ? 0 : across * 0.25), z + sz * front * 0.35 + (ew ? across * 0.25 : 0), H, ew, f); // the phone, on top, while it charges
            if (f.lamp !== false) { // a small table lamp at the back of the top
              const lx = x - sx * fw * 0.12, lz = z - sz * fd * 0.12, s = Math.min(1, Math.min(fw, fd) / 0.4), y0 = H;
              cyl(rm, lx, lz, 0.06 * s, 0.02, 0xd6cfc4, y0, { r: 0.4, m: 0.3 });
              cyl(rm, lx, lz, 0.012, 0.2 * s, 0xb08d57, y0 + 0.02, { r: 0.3, m: 0.6 });
              const mat = new T.MeshStandardMaterial({ color: C(f.shade, 0xf5e6c8), emissive: 0xffc27a, emissiveIntensity: 0, roughness: 0.8, side: T.DoubleSide });
              const m = add(rm, new T.CylinderGeometry(0.07 * s, 0.11 * s, 0.14 * s, 24, 1, true), mat, lx, y0 + 0.2 * s + 0.05 * s, lz);
              this.lamps.push({ m, glow: floorGlow(lx, lz, 0.6, 0xffc27a), entity: f.entities.find(e => e.startsWith('light.') || e.startsWith('switch.')) || null, t: 0, col: new T.Color(0xffc27a) });
            }
            break;
          }
          case 'toilet': case 'sink': case 'shower': case 'bathtub': case 'washer': case 'towel': {
            // bathroom / laundry pieces: w × d is the x × z size; `facing` is their front. u runs along the front, v from the back (-) to the front (+)
            const x = N(f.x, 0), z = N(f.z, 0), fc = f.facing || 's', ew = fc === 'e' || fc === 'w', sg = fc === 's' || fc === 'e' ? 1 : -1;
            const DF = { toilet: [0.4, 0.65], sink: [0.8, 0.5], shower: [0.9, 0.9], bathtub: [1.7, 0.75], washer: [0.6, 0.6], towel: [0.5, 0.08] }[f.type];
            const W = N(f.w, ew ? DF[1] : DF[0]), D = N(f.d, ew ? DF[0] : DF[1]), A = ew ? D : W, Dp = ew ? W : D;
            const at = (u, v) => ew ? [x + sg * v, z + u] : [x + u, z + sg * v];
            const lb = (u, v, a, dp, h, col, y = 0, o) => { const [px, pz] = at(u, v); return box(rm, px, pz, ew ? dp : a, ew ? a : dp, h, col, y, o); };
            const lc = (u, v, r, h, col, y = 0, o) => { const [px, pz] = at(u, v); return cyl(rm, px, pz, r, h, col, y, o); };
            const white = C(f.color, 0xf8fafc), chrome = { r: 0.25, m: 0.8 }, ent = f.entities[0] || null;
            if (f.type === 'toilet') {
              lb(0, -Dp / 2 + 0.1, A * 0.92, 0.2, 0.4, white, 0.38, { r: 0.3 }); // tank
              lb(0, -Dp / 2 + 0.11, A * 0.95, 0.22, 0.03, white, 0.78, { r: 0.3 }); // its lid
              lc(0, -Dp / 2 + 0.11, 0.018, 0.012, 0xcbd5e1, 0.81, chrome); // flush button
              lb(0, -Dp / 2 + 0.25, A * 0.45, 0.12, 0.38, white, 0, { r: 0.3 }); // foot
              lc(0, Dp / 2 - Math.min(A, Dp) * 0.48, Math.min(A, Dp) * 0.46, 0.3, white, 0.08, { r: 0.3 }); // bowl
              lc(0, Dp / 2 - Math.min(A, Dp) * 0.48, Math.min(A, Dp) * 0.48, 0.03, C(f.seat, 0xffffff), 0.38, { r: 0.35 }); // seat
            } else if (f.type === 'sink') {
              const H = N(f.h, 0.85), wood = C(f.color, 0x8b6b45), top = C(f.top, 0xf8fafc), r = Math.min(A * 0.3, Dp * 0.32);
              lb(0, -0.01, A, Dp - 0.02, 0.1, 0x2a1f16, 0, { r: 0.9 }); // plinth
              lb(0, 0, A, Dp, H - 0.14, wood, 0.1, { r: 0.7 });
              for (const s2 of A > 0.55 ? [-1, 1] : [0]) lb(s2 * A / 4, Dp / 2 + 0.006, (s2 ? A / 2 : A) - 0.03, 0.012, H - 0.22, wood, 0.13, { r: 0.55 }); // doors
              lb(0, 0, A + 0.02, Dp + 0.02, 0.04, top, H - 0.04, { r: 0.25 });
              lc(0, 0.03, r, 0.006, 0xdbe4ee, H, { r: 0.2 }); lc(0, 0.03, r * 0.15, 0.007, 0x64748b, H, chrome); // basin, drain
              lc(0, -Dp / 2 + 0.07, 0.015, 0.16, 0xcbd5e1, H, chrome); lb(0, -Dp / 2 + 0.11, 0.025, 0.09, 0.02, 0xcbd5e1, H + 0.14, chrome); // tap
              const mat = new T.MeshStandardMaterial({ color: 0xc7d7e6, emissive: 0xffc27a, emissiveIntensity: 0, roughness: 0.08, metalness: 0.6 });
              const [mx, mz] = at(0, -Dp / 2 + 0.012), m = add(rm, new T.BoxGeometry(ew ? 0.015 : A * 0.8, Math.min(0.6, WALL_H - H - 0.1), ew ? A * 0.8 : 0.015), mat, mx, H + 0.12 + Math.min(0.6, WALL_H - H - 0.1) / 2, mz);
              if (f.entities.some(e => e.startsWith('light.') || e.startsWith('switch.'))) this.lamps.push({ m, glow: floorGlow(...at(0, Dp / 2 + 0.3), 0.7, 0xffc27a), entity: f.entities.find(e => e.startsWith('light.') || e.startsWith('switch.')), t: 0, col: new T.Color(0xffc27a) });
            } else if (f.type === 'shower') {
              const H = Math.min(1.95, WALL_H), glass = { r: 0.05, m: 0.1, op: 0.22 };
              lb(0, 0, A, Dp, 0.06, white, 0, { r: 0.35 }); lc(0, 0, 0.04, 0.062, 0x64748b, 0, chrome); // tray, drain
              lb(0, Dp / 2 - 0.01, A * 0.6, 0.012, H - 0.06, 0xcfe8ff, 0.06, glass); // the glass door, half open
              lb(-A / 2 + 0.006, 0, 0.012, Dp, H - 0.06, 0xcfe8ff, 0.06, glass); // a glass side
              lb(A / 2 - 0.02, -Dp / 2 + 0.03, 0.02, 0.02, H - 0.3, 0xcbd5e1, 0.06, chrome); // riser
              lb(A / 2 - 0.1, -Dp / 2 + 0.1, 0.14, 0.14, 0.02, 0xcbd5e1, H - 0.27, chrome); // head
              if (ent) { // steam: a few soft puffs that rise while the shower runs
                const mat = new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
                const puffs = [0, 1, 2, 3, 4].map(k => { const [px, pz] = at((k % 3 - 1) * A * 0.2, (k % 2 - 0.5) * Dp * 0.3); const m = new T.Mesh(new T.SphereGeometry(0.16 + 0.04 * (k % 3), 12, 10), mat); const [gx, gz] = this.w(px, pz); m.position.set(gx, 0.3, gz); this._at().add(m); return m; });
                this.steams.push({ puffs, mat, entity: ent, H, t: 0, a: 0 });
              }
            } else if (f.type === 'bathtub') {
              lb(0, 0, A, Dp, 0.55, white, 0, { r: 0.3 });
              lb(0, 0, A - 0.12, Dp - 0.12, 0.004, 0xdbe4ee, 0.55, { r: 0.2 });
              if (f.water !== false) lb(0, 0, A - 0.14, Dp - 0.14, 0.004, 0x7dd3fc, 0.556, { r: 0.05, m: 0.1, op: 0.7 });
              const [tx, tz] = at(-A / 2 + 0.03, 0); cyl(rm, tx, tz, 0.015, 0.14, 0xcbd5e1, 0.55, chrome); // tap at one end
            } else if (f.type === 'washer') {
              const H = N(f.h, 0.85), r = Math.min(A, H) * 0.3;
              lb(0, 0, A, Dp, H, white, 0, { r: 0.35 });
              lb(0, Dp / 2 + 0.004, A * 0.92, 0.008, 0.11, 0xe5e7eb, H - 0.15, { r: 0.4 }); // control panel
              lc(A * 0.3, Dp / 2 + 0.01, 0.03, 0.02, 0x94a3b8, H - 0.12, chrome); // dial (laid flat as a knob)
              // the door: a ring and a glass, facing out, and the drum behind it that turns while it runs
              const [dx2, dz2] = at(0, Dp / 2 + 0.012), dy = (H - 0.15) / 2 + 0.03;
              const g = new T.Group(); const [gx, gz] = this.w(dx2, dz2); g.position.set(gx, dy, gz); g.rotation.y = { s: 0, n: Math.PI, e: Math.PI / 2, w: -Math.PI / 2 }[fc]; this._at().add(g);
              const disc = (rad, th, col, o, zz) => { const m = new T.Mesh(new T.CylinderGeometry(rad, rad, th, 32), M(col, o)); m.rotation.x = Math.PI / 2; m.position.z = zz; m.userData.room = rm; g.add(m); this.pick.push(m); return tag(m); };
              disc(r * 1.12, 0.02, 0xcbd5e1, chrome, 0); disc(r, 0.022, 0x1e293b, { r: 0.1, m: 0.3 }, 0.002);
              const drum = new T.Group(); drum.position.z = 0.013; g.add(drum);
              for (const [k, col] of [[0, 0x60a5fa], [2.1, 0xf472b6], [4.2, 0xfbbf24]]) { const b = new T.Mesh(new T.BoxGeometry(r * 0.55, r * 0.35, 0.004), M(col, { r: 0.9 })); b.position.set(Math.cos(k) * r * 0.42, Math.sin(k) * r * 0.42, 0); b.rotation.z = k; drum.add(b); }
              this.washers.push({ drum, entity: ent, sp: 0 });
            } else { // towel warmer: two posts and rails that glow warm while it is on
              const y0 = N(f.y, 0.4), H = Math.min(0.9, WALL_H - y0 - 0.05), mat = new T.MeshStandardMaterial({ color: C(f.color, 0xe5e7eb), roughness: 0.25, metalness: 0.7, emissive: 0xff8a3d, emissiveIntensity: 0 });
              for (const s2 of [-1, 1]) { const [px, pz] = at(s2 * (A / 2 - 0.015), 0); add(rm, new T.CylinderGeometry(0.014, 0.014, H, 12), mat, px, y0 + H / 2, pz); }
              let first = null; const n = Math.max(3, Math.round(H / 0.12));
              for (let k = 0; k < n; k++) { const [px, pz] = at(0, 0); const m = add(rm, new T.BoxGeometry(ew ? 0.018 : A - 0.03, 0.018, ew ? A - 0.03 : 0.018), mat, px, y0 + 0.05 + k * (H - 0.1) / (n - 1), pz); first ||= m; }
              if (ent) this.lamps.push({ m: first, glow: floorGlow(...at(0, 0.3), 0.5, 0xff8a3d), entity: ent, t: 0, col: new T.Color(0xff8a3d) });
            }
            break;
          }
          case 'ac': { // an AC unit: on a wall (`style: wall`), in the ceiling (`cassette`) or standing on the floor (`floor`); `facing` = where it blows
            const x = N(f.x, 0), z = N(f.z, 0), fc = f.facing || 's', st = f.style || 'wall', col = C(f.color, 0xf8fafc);
            const dx = fc === 'e' ? 1 : fc === 'w' ? -1 : 0, dz = fc === 's' ? 1 : fc === 'n' ? -1 : 0, ew = !!dx;
            const mat = new T.MeshStandardMaterial({ color: col, roughness: 0.4, emissive: 0x60a5fa, emissiveIntensity: 0 });
            let unit, y;
            if (st === 'cassette') { y = WALL_H - 0.02; unit = add(rm, new T.BoxGeometry(0.6, 0.05, 0.6), mat, x, y - 0.025, z); box(rm, x, z, 0.36, 0.36, 0.006, 0x94a3b8, y - 0.056, { r: 0.6 }); }
            else if (st === 'floor') {
              const H = Math.min(1.2, WALL_H * 0.85); y = H * 0.82;
              unit = add(rm, new T.BoxGeometry(ew ? 0.3 : 0.45, H, ew ? 0.45 : 0.3), mat, x, H / 2, z);
              box(rm, x + dx * 0.152, z + dz * 0.152, ew ? 0.006 : 0.36, ew ? 0.36 : 0.006, H * 0.18, 0x334155, H * 0.72, { r: 0.5 }); // the outlet
            } else {
              y = N(f.y, WALL_H - 0.23);
              unit = add(rm, new T.BoxGeometry(ew ? 0.22 : 0.9, 0.28, ew ? 0.9 : 0.22), mat, x, y + 0.07, z);
              box(rm, x + dx * 0.111, z + dz * 0.111, ew ? 0.006 : 0.8, ew ? 0.8 : 0.006, 0.05, 0xcbd5e1, y - 0.03, { r: 0.5 }); // the flap
            }
            const n = 60, pos = new Float32Array(n * 3), life = new Float32Array(n); for (let i = 0; i < n; i++) life[i] = Math.random();
            const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3));
            const pts = new T.Points(g, new T.PointsMaterial({ color: 0x93c5fd, size: 0.09, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }));
            this._at().add(pts);
            const [cx, cz] = this.w(x, z);
            this.acs.push({ ent: f.entities.find(e => e.startsWith('climate.')) || f.entities[0] || null, unit, pts, life, cx, cz, dx, dz, y, cas: st === 'cassette', on: 0, onT: 0 });
            break;
          }
          case 'lamp': { // floor lamp: the shade glows (in the light's colour) while its light is on
            const x = N(f.x, 0), z = N(f.z, 0), hh = N(f.h, 1.5), sc = N(f.size, 1), metal = C(f.color, 0x334155);
            cyl(rm, x, z, 0.16 * sc, 0.03, metal, 0, { r: 0.4, m: 0.5 });
            cyl(rm, x, z, 0.018, hh - 0.25 * sc, metal, 0.03, { r: 0.4, m: 0.5 });
            const mat = new T.MeshStandardMaterial({ color: C(f.shade, 0xf5e6c8), emissive: 0xffc27a, emissiveIntensity: 0, roughness: 0.8, side: T.DoubleSide });
            const m = add(rm, new T.CylinderGeometry(0.12 * sc, 0.2 * sc, 0.25 * sc, 24, 1, true), mat, x, hh - 0.125 * sc, z);
            this.lamps.push({ m, glow: floorGlow(x, z, 0.9 * sc, 0xffc27a), entity: f.entities[0] || null, t: 0, col: new T.Color(0xffc27a) });
            break;
          }
          case 'fan': { // ceiling fan: the blades turn while the fan is on
            const x = N(f.x, 0), z = N(f.z, 0), y = N(f.y, 2.1), rad = N(f.radius, 0.6);
            cyl(rm, x, z, 0.07, 0.08, C(f.color, 0xe5e7eb), y, { r: 0.5 });
            const g = new T.Group(); const [gx, gz] = this.w(x, z); g.position.set(gx, y + 0.03, gz); this._at().add(g);
            const bm = M(C(f.blade, 0x8b6b45), { r: 0.6 });
            for (let i = 0; i < 4; i++) {
              const a = i * Math.PI / 2, b = new T.Mesh(new T.BoxGeometry(rad, 0.015, 0.12), bm);
              b.position.set(Math.cos(a) * rad / 2, 0, Math.sin(a) * rad / 2); b.rotation.y = -a; b.userData.room = rm;
              g.add(b); this.pick.push(b); tag(b);
            }
            this.fans.push({ g, entity: f.entities[0] || null, on: 0, sp: 0 });
            break;
          }
          case 'marker': { // a device with no furniture of its own (a sensor, a plug, a speaker): a dot that lights up while it is on
            const x = N(f.x, 0), z = N(f.z, 0), y = N(f.y, 0.9), col = C(f.color, 0x2dd4bf);
            cyl(rm, x, z, 0.012, y, 0x64748b, 0, { r: 0.5 });
            const m = add(rm, new T.SphereGeometry(0.09, 20, 14), new T.MeshStandardMaterial({ color: 0x1f2937, emissive: col, emissiveIntensity: 0.15, roughness: 0.4 }), x, y, z);
            this.markers.push({ m, glow: floorGlow(x, z, 0.45, col), entity: f.entities[0] || null, t: 0 });
            if (f.name) this._tag(m, f.name, 'in', 0.18);
            break;
          }
          case 'blinds': { // a blind over a window: rolls down as the cover closes (follows its position)
            const x0 = N(f.x0, 0), z0 = N(f.z0, 0), x1 = N(f.x1, 1), z1 = N(f.z1, 0), alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
            const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0), y0 = N(f.y, 0.75), hh = N(f.h, Math.max(0.3, WALL_H - y0 - 0.04));
            const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
            box(rm, cx, cz, alongX ? len + 0.04 : 0.09, alongX ? 0.09 : len + 0.04, 0.06, C(f.color, 0x475569), y0 + hh, { r: 0.5 });
            const geo = new T.BoxGeometry(alongX ? len : 0.025, hh, alongX ? 0.025 : len); geo.translate(0, -hh / 2, 0);
            const m = add(rm, geo, M(C(f.shade, 0xe7e5e4), { r: 0.9 }), cx, y0 + hh, cz, false);
            m.scale.y = 0.04; this.blinds.push({ m, entity: f.entities[0] || null, t: 0.04, c: 0.04 });
            break;
          }
          case 'curtain': { // curtains on a rod over a window: the pleated panels slide to the sides as the cover opens (follows its position)
            const ax = N(f.x0, 0), az = N(f.z0, 0), bx = N(f.x1, 1), bz = N(f.z1, 0), alongX = Math.abs(bx - ax) >= Math.abs(bz - az);
            const lo = alongX ? Math.min(ax, bx) : Math.min(az, bz), hi = alongX ? Math.max(ax, bx) : Math.max(az, bz), len = Math.max(0.2, hi - lo);
            const top = Math.min(WALL_H - 0.04, N(f.y, WALL_H - 0.12)), hh = Math.max(0.3, Math.min(top - 0.02, N(f.h, top - 0.02)));
            // a little into the room (towards its middle), so the folds stay out of the wall
            const rs = ROOM[rm]?.rects, line = alongX ? (az + bz) / 2 : (ax + bx) / 2;
            const mid = rs?.length ? rs.reduce((s, q) => s + (alongX ? q[1] + q[3] : q[0] + q[2]) / 2, 0) / rs.length : line;
            const at = line + (mid >= line ? 1 : -1) * N(f.inset, 0.08);
            const P = (u, v) => (alongX ? [u, v] : [v, u]); // a point on the rod (u along it) → plan x, z
            box(rm, ...P((lo + hi) / 2, at), alongX ? len + 0.12 : 0.03, alongX ? 0.03 : len + 0.12, 0.03, C(f.rod, 0x6b7280), top, { r: 0.4, m: 0.6 });
            const side = ['start', 'end'].includes(f.side) ? f.side : 'both', each = side === 'both' ? len / 2 : len;
            const folds = Math.max(3, Math.round(each / 0.11)), mat = new T.MeshStandardMaterial({ color: C(f.color, 0xd6c8b0), roughness: 0.95, side: T.DoubleSide });
            const panel = (u, dir) => { // a panel hung from u, drawn towards dir (1 / −1): 0 … 1 along local x, folds in local z
              const geo = new T.PlaneGeometry(1, hh, folds * 8, 1); geo.translate(0.5, -hh / 2, 0);
              const p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, 0.035 * Math.sin(p.getX(i) * folds * Math.PI * 2));
              geo.computeVertexNormals();
              const m = add(rm, geo, mat, ...(([x, z]) => [x, top, z])(P(u, at)), true);
              m.rotation.y = alongX ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2);
              return m;
            };
            const parts = side === 'end' ? [panel(hi, -1)] : side === 'start' ? [panel(lo, 1)] : [panel(lo, 1), panel(hi, -1)];
            for (const m of parts) m.scale.x = each * 0.15; // open until its state is known
            this.blinds.push({ parts, each, curtain: true, entity: f.entities[0] || null, t: 0.15, c: 0.15 });
            break;
          }
          case 'vacuum': { // a robot vacuum: drives around its room while it cleans, back to its dock after
            // `facing`: the side the robot leaves its dock to (s by default); the dock stands against the opposite side
            const x = N(f.x, 0), z = N(f.z, 0), fc = f.facing || 's', ns = fc === 'n' || fc === 's';
            const [ox, oz] = { s: [0, 0.24], n: [0, -0.24], e: [0.24, 0], w: [-0.24, 0] }[fc] || [0, 0.24];
            box(rm, x, z, ns ? 0.36 : 0.14, ns ? 0.14 : 0.36, 0.1, 0x1f2937, 0, { r: 0.4 }); // the dock
            const g = new T.Group(); const [gx, gz] = this.w(x + ox, z + oz); g.position.set(gx, 0, gz); this._at().add(g);
            const body = new T.Mesh(new T.CylinderGeometry(0.17, 0.17, 0.08, 28), M(C(f.color, 0xe5e7eb), { r: 0.35 })); body.position.y = 0.05; body.castShadow = true;
            const led = new T.Mesh(new T.CylinderGeometry(0.05, 0.05, 0.02, 16), new T.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x2dd4bf, emissiveIntensity: 0.2 })); led.position.y = 0.1;
            body.userData.room = rm; led.userData.room = rm; g.add(body, led); this.pick.push(body); tag(body);
            this.vacuums.push({ g, led, entity: f.entities[0] || null, dock: [gx, gz], room: rm, st: 'docked', goal: null });
            break;
          }
          case 'car': { // a parked car in its painted bay; with a sensor it is there only while the car is parked
            const x = N(f.x, 0), z = N(f.z, 0), L = N(f.length, 4.3), Wd = N(f.width, 1.8), face = f.facing || 'n';
            const ang = { n: 0, w: Math.PI / 2, s: Math.PI, e: -Math.PI / 2 }[face] ?? 0;
            // the bay: painted lines on the floor, always there
            const bay = new T.Group(); const [bx, bz] = this.w(x, z); bay.position.set(bx, 0.012, bz); bay.rotation.y = ang; this._at().add(bay);
            const paint = M(0xe2e8f0, { r: 0.9 }), bw = Wd + 0.9, bl = L + 0.9;
            for (const [px, pz, sw, sd] of [[-bw / 2, 0, 0.08, bl], [bw / 2, 0, 0.08, bl], [0, bl / 2, bw + 0.08, 0.08]]) { const pm = new T.Mesh(new T.BoxGeometry(sw, 0.01, sd), paint); pm.position.set(px, 0, pz); pm.receiveShadow = true; bay.add(pm); }
            // the car, built facing -z (north) and turned
            const car = new T.Group(); car.position.set(bx, 0, bz); car.rotation.y = ang; this._at().add(car);
            const body = M(C(f.color, 0x2563eb), { r: 0.35, m: 0.45 }), glass = M(0x0f172a, { r: 0.1, m: 0.6 }), tyre = M(0x111827, { r: 0.9 });
            const part = (geo, mat, px, py, pz) => { const m = new T.Mesh(geo, mat); m.position.set(px, py, pz); m.castShadow = true; m.receiveShadow = true; m.userData.room = rm; car.add(m); this.pick.push(m); tag(m); return m; };
            part(new T.BoxGeometry(Wd, 0.5, L), body, 0, 0.5, 0);
            part(new T.BoxGeometry(Wd * 0.86, 0.42, L * 0.48), glass, 0, 0.96, L * 0.06);
            part(new T.BoxGeometry(Wd * 0.88, 0.05, L * 0.5), body, 0, 1.19, L * 0.06);
            for (const sx2 of [-1, 1]) for (const sz2 of [-1, 1]) { const w = part(new T.CylinderGeometry(0.33, 0.33, 0.22, 20), tyre, sx2 * (Wd / 2 - 0.05), 0.33, sz2 * L * 0.32); w.rotation.z = Math.PI / 2; }
            const lamps = [];
            for (const sx2 of [-1, 1]) {
              lamps.push(part(new T.BoxGeometry(0.34, 0.1, 0.04), new T.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xfff7d6, emissiveIntensity: 0.4 }), sx2 * Wd * 0.32, 0.6, -L / 2 - 0.01));
              part(new T.BoxGeometry(0.34, 0.1, 0.04), new T.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xef4444, emissiveIntensity: 0.5 }), sx2 * Wd * 0.32, 0.6, L / 2 + 0.01);
            }
            this.cars.push({ g: car, entity: f.entities[0] || null, state: f.parked_state, t: 1, c: null, slide: 0, dir: [Math.sin(ang), Math.cos(ang)], base: [bx, bz] });
            break;
          }
          case 'tree': { // trunk and a round crown
            const x = N(f.x, 0), z = N(f.z, 0), sc = N(f.size, 1);
            cyl(rm, x, z, 0.1 * sc, 1.1 * sc, C(f.trunk, 0x6b4a2b), 0, { r: 0.9 });
            ball(rm, x, z, 0.75 * sc, C(f.color, 0x2f6b3a), 1.55 * sc);
            ball(rm, x + 0.35 * sc, z - 0.2 * sc, 0.5 * sc, 0x3f8a4c, 1.35 * sc);
            ball(rm, x - 0.3 * sc, z + 0.25 * sc, 0.45 * sc, 0x356f40, 1.25 * sc);
            break;
          }
          case 'hedge': ext(rm, N(f.x0, 0), N(f.z0, 0), N(f.x1, 1), N(f.z1, 0.4), N(f.h, 0.9), C(f.color, 0x2f6b3a), 0, { r: 1 }); break;
          case 'pool': { // water with a white edge
            const x0 = N(f.x0, 0), z0 = N(f.z0, 0), x1 = N(f.x1, 3), z1 = N(f.z1, 2), e = 0.18;
            for (const [a, b, c, d] of [[x0, z0, x1, z0 + e], [x0, z1 - e, x1, z1], [x0, z0 + e, x0 + e, z1 - e], [x1 - e, z0 + e, x1, z1 - e]]) ext(rm, a, b, c, d, 0.08, 0xf1f5f9, 0, { r: 0.5 });
            const water = ext(rm, x0 + e, z0 + e, x1 - e, z1 - e, 0.05, C(f.color, 0x22d3ee), 0, { r: 0.08, m: 0.1, op: 0.85, e: 0x0e7490, ei: 0.35 });
            water.castShadow = false; this.pools.push(water);
            break;
          }
          case 'path': { // a path or paved area: a thin slab of its surface (`surface`, `h` its height)
            const x0 = N(f.x0, 0), z0 = N(f.z0, 0), x1 = N(f.x1, 1), z1 = N(f.z1, 3), w = Math.abs(x1 - x0), d = Math.abs(z1 - z0), h = N(f.h, 0.03);
            add(rm, new T.BoxGeometry(w, h, d), surfMat(f.surface || 'stone', w, d), (x0 + x1) / 2, h / 2, (z0 + z1) / 2, false);
            break;
          }
          case 'planter': { // a raised bed: a timber (or `color`) border round a bed of `fill` (bark, soil, gravel…), `h` high
            const x0 = Math.min(N(f.x0, 0), N(f.x1, 2)), x1 = Math.max(N(f.x0, 0), N(f.x1, 2)), z0 = Math.min(N(f.z0, 0), N(f.z1, 0.8)), z1 = Math.max(N(f.z0, 0), N(f.z1, 0.8));
            const h = N(f.h, 0.45), e = Math.min(N(f.edge, 0.08), (x1 - x0) / 3, (z1 - z0) / 3), col = C(f.color, 0xb06a2c);
            for (const [a, b, c, dd] of [[x0, z0, x1, z0 + e], [x0, z1 - e, x1, z1], [x0, z0 + e, x0 + e, z1 - e], [x1 - e, z0 + e, x1, z1 - e]]) ext(rm, a, b, c, dd, h, col, 0, { r: 0.8 });
            const w = x1 - x0 - 2 * e, d = z1 - z0 - 2 * e, fh = h - 0.05;
            add(rm, new T.BoxGeometry(w, fh, d), surfMat(f.fill || 'bark', w, d), (x0 + x1) / 2, fh / 2, (z0 + z1) / 2, false);
            break;
          }
          case 'bench': { // a built-in timber bench: a seat block (`h` high) with a back on its `back` side (none: no back)
            const x0 = Math.min(N(f.x0, 0), N(f.x1, 1.6)), x1 = Math.max(N(f.x0, 0), N(f.x1, 1.6)), z0 = Math.min(N(f.z0, 0), N(f.z1, 0.6)), z1 = Math.max(N(f.z0, 0), N(f.z1, 0.6));
            const h = N(f.h, 0.45), col = C(f.color, 0xa8694a), bt = 0.12, bk = f.back || 'n';
            ext(rm, x0, z0, x1, z1, h - 0.04, shade(col, 0.82), 0, { r: 0.85 });
            const n = Math.max(2, Math.round(((bk === 'n' || bk === 's') ? z1 - z0 : x1 - x0) / 0.12)); // the seat's slats, running along the bench
            for (let i = 0; i < n; i++) { const t0 = i / n, t1 = (i + 1) / n - 0.012; if (bk === 'n' || bk === 's' || bk === 'none' && x1 - x0 >= z1 - z0) ext(rm, x0, z0 + (z1 - z0) * t0, x1, z0 + (z1 - z0) * t1, 0.04, col, h - 0.04, { r: 0.8 }); else ext(rm, x0 + (x1 - x0) * t0, z0, x0 + (x1 - x0) * t1, z1, 0.04, col, h - 0.04, { r: 0.8 }); }
            const bh = N(f.back_h, 0.9);
            if (bk === 'n') ext(rm, x0, z0, x1, z0 + bt, bh, col, 0, { r: 0.8 }); if (bk === 's') ext(rm, x0, z1 - bt, x1, z1, bh, col, 0, { r: 0.8 });
            if (bk === 'w') ext(rm, x0, z0, x0 + bt, z1, bh, col, 0, { r: 0.8 }); if (bk === 'e') ext(rm, x1 - bt, z0, x1, z1, bh, col, 0, { r: 0.8 });
            break;
          }
          case 'picnic': { // a picnic table: a long top with a bench along each long side
            const x0 = Math.min(N(f.x0, 0), N(f.x1, 1.6)), x1 = Math.max(N(f.x0, 0), N(f.x1, 1.6)), z0 = Math.min(N(f.z0, 0), N(f.z1, 1.8)), z1 = Math.max(N(f.z0, 0), N(f.z1, 1.8));
            const col = C(f.color, 0xa86f3c), alongX = x1 - x0 >= z1 - z0, S = alongX ? z1 - z0 : x1 - x0, tw = Math.min(0.85, S * 0.48), bw = Math.min(0.3, (S - tw) / 2 - 0.08), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
            const strip = (a0, a1, y, hh, c) => alongX ? ext(rm, x0 + 0.05, cz + a0, x1 - 0.05, cz + a1, hh, c, y, { r: 0.8 }) : ext(rm, cx + a0, z0 + 0.05, cx + a1, z1 - 0.05, hh, c, y, { r: 0.8 });
            strip(-tw / 2, tw / 2, 0.71, 0.05, col); strip(-S / 2, -S / 2 + bw, 0.41, 0.045, col); strip(S / 2 - bw, S / 2, 0.41, 0.045, col);
            for (const e of [0.25, 0.75]) { const leg = shade(col, 0.8); if (alongX) { const lx = x0 + (x1 - x0) * e; ext(rm, lx - 0.04, cz - S / 2 + 0.05, lx + 0.04, cz + S / 2 - 0.05, 0.06, leg, 0.33); ext(rm, lx - 0.04, cz - 0.04, lx + 0.04, cz + 0.04, 0.71, leg, 0); } else { const lz = z0 + (z1 - z0) * e; ext(rm, cx - S / 2 + 0.05, lz - 0.04, cx + S / 2 - 0.05, lz + 0.04, 0.06, leg, 0.33); ext(rm, cx - 0.04, lz - 0.04, cx + 0.04, lz + 0.04, 0.71, leg, 0); } }
            break;
          }
          case 'shed': { // a garden shed: timber walls (`h` high), a roof that overhangs, a door on its `facing` side
            const x0 = Math.min(N(f.x0, 0), N(f.x1, 2)), x1 = Math.max(N(f.x0, 0), N(f.x1, 2)), z0 = Math.min(N(f.z0, 0), N(f.z1, 1.2)), z1 = Math.max(N(f.z0, 0), N(f.z1, 1.2));
            const h = N(f.h, 2), col = C(f.color, 0x8a6a4a), fc = f.facing || 's';
            ext(rm, x0, z0, x1, z1, h, col, 0, { r: 0.9 });
            const n = Math.max(2, Math.round(Math.max(x1 - x0, z1 - z0) / 0.25)); // board joints
            for (let i = 1; i < n; i++) { const t = i / n; if (fc === 'n' || fc === 's') { const xx = x0 + (x1 - x0) * t, zz = fc === 's' ? z1 : z0; ext(rm, xx - 0.012, zz - 0.006, xx + 0.012, zz + 0.006, h, shade(col, 0.7), 0); } else { const zz = z0 + (z1 - z0) * t, xx = fc === 'e' ? x1 : x0; ext(rm, xx - 0.006, zz - 0.012, xx + 0.006, zz + 0.012, h, shade(col, 0.7), 0); } }
            ext(rm, x0 - 0.1, z0 - 0.1, x1 + 0.1, z1 + 0.1, 0.07, C(f.roof, 0x3f3f46), h, { r: 0.9 });
            const dw = Math.min(0.85, ((fc === 'n' || fc === 's') ? x1 - x0 : z1 - z0) * 0.4), dh = Math.min(1.85, h - 0.15), dc = C(f.door, shade(col, 0.72)), mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
            if (fc === 's') ext(rm, mx - dw / 2, z1, mx + dw / 2, z1 + 0.03, dh, dc, 0); if (fc === 'n') ext(rm, mx - dw / 2, z0 - 0.03, mx + dw / 2, z0, dh, dc, 0);
            if (fc === 'e') ext(rm, x1, mz - dw / 2, x1 + 0.03, mz + dw / 2, dh, dc, 0); if (fc === 'w') ext(rm, x0 - 0.03, mz - dw / 2, x0, mz + dw / 2, dh, dc, 0);
            break;
          }
          case 'bbq': { // a kamado / kettle barbecue on a stand
            const x = N(f.x, 0), z = N(f.z, 0), col = C(f.color, 0xc81e1e), dark = 0x27272a;
            for (let i = 0; i < 3; i++) { const a = i * 2 * Math.PI / 3; cyl(rm, x + Math.cos(a) * 0.2, z + Math.sin(a) * 0.2, 0.022, 0.5, dark, 0, { r: 0.5, m: 0.6 }); }
            add(rm, new T.TorusGeometry(0.22, 0.02, 8, 24), M(dark, { r: 0.5, m: 0.6 }), x, 0.32, z).rotation.x = Math.PI / 2;
            add(rm, new T.SphereGeometry(0.3, 24, 18), M(col, { r: 0.35 }), x, 0.82, z).scale.set(1, 1.15, 1);
            add(rm, new T.TorusGeometry(0.3, 0.018, 8, 28), M(dark, { r: 0.5, m: 0.6 }), x, 0.84, z).rotation.x = Math.PI / 2;
            cyl(rm, x, z, 0.05, 0.05, dark, 1.16, { r: 0.5, m: 0.6 });
            break;
          }
          case 'sprinkler': { // a garden sprinkler: sprays water while its valve / switch is on
            const x = N(f.x, 0), z = N(f.z, 0), rad = N(f.radius, 2);
            cyl(rm, x, z, 0.06, 0.18, 0x334155, 0, { r: 0.5, m: 0.4 });
            const NP = 140, pos = new Float32Array(NP * 3), life = new Float32Array(NP), ang2 = new Float32Array(NP);
            for (let i = 0; i < NP; i++) { life[i] = Math.random(); ang2[i] = Math.random() * Math.PI * 2; }
            const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.BufferAttribute(pos, 3));
            const pts = new T.Points(geo, new T.PointsMaterial({ color: 0x7dd3fc, size: 0.07, transparent: true, opacity: 0, depthWrite: false }));
            this._at().add(pts);
            const [cx2, cz2] = this.w(x, z);
            this.sprinklers.push({ pts, life, ang: ang2, cx: cx2, cz: cz2, rad, entity: f.entities[0] || null, on: 0, onT: 0 });
            break;
          }
          default: console.warn('sweet-home: unknown furniture type', f.type);
        }
      } catch (err) { console.warn('sweet-home: furniture', f, err); }
      this.fmov[f.idx] = this._at().children.slice(before); curIdx = null;
      if (cur && cur.meshes.length) { // where its badge floats: above the middle of the piece
        const bb = new T.Box3(); for (const m of cur.meshes) { m.updateWorldMatrix(true, false); bb.expandByObject(m); }
        const c = bb.getCenter(new T.Vector3());
        this.fpieces.push({ ...cur, x: c.x, z: c.z, y: bb.max.y + 0.15, dyn: f.type === 'vacuum' ? this.vacuums[this.vacuums.length - 1]?.g : null });
      }
    }
    this._furnBadges();
  }

  // stairs inside x0..x1 × z0..z1; axis = direction the steps climb; mode: up | down | split (one flight up, one down);
  // reverse: the flight climbs toward -x / -z instead of +x / +z
  _stairs(f) {
    const T = this.T, N = (v, d) => (v == null || isNaN(Number(v)) ? d : Number(v));
    const stone = new T.MeshStandardMaterial({ color: 0xd6cfc2, roughness: 0.7 }), edge = new T.MeshStandardMaterial({ color: 0x8b7f6e, roughness: 0.6 });
    // Below the floor (a flight going down, its stairwell) is drawn only where you look into it through the hole in the
    // floor: the hole writes 1 into the stencil buffer, and those parts draw only where the stencil is 1. From the side
    // or from below nothing hangs out of the house.
    const inWell = m => Object.assign(m, { stencilWrite: true, stencilRef: 1, stencilFunc: T.EqualStencilFunc, stencilFail: T.KeepStencilOp, stencilZFail: T.KeepStencilOp, stencilZPass: T.KeepStencilOp });
    const stoneDown = inWell(stone.clone()), edgeDown = inWell(edge.clone());
    const rail = new T.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.3 });
    const x0 = N(f.x0, 0), z0 = N(f.z0, 0), x1 = N(f.x1, 2), z1 = N(f.z1, 1), alongX = (f.axis || 'x') === 'x', mode = f.mode || 'up', rev = f.reverse === true;
    const by = N(f.y, 0), n = N(f.steps, 10), len = alongX ? x1 - x0 : z1 - z0, wid = alongX ? z1 - z0 : x1 - x0, run = len / n, rise = N(f.rise, 0.13);
    const room = f.room || null;
    const step = (along, a0, a1, y) => { // along: position along the climb; a0..a1: across
      const th = f.solid ? 0.16 + rise * 1.8 : 0.16, geo = alongX ? new T.BoxGeometry(run, th, a1 - a0) : new T.BoxGeometry(a1 - a0, th, run); // `solid`: a massive flight, not floating treads
      y += by; const below = y < 0, s = new T.Mesh(geo, below ? stoneDown : stone); if (below) s.renderOrder = 2; const [cx, cz] = alongX ? this.w(along, (a0 + a1) / 2) : this.w((a0 + a1) / 2, along);
      s.position.set(cx, y - (th - 0.16) / 2, cz); s.castShadow = s.receiveShadow = true; s.userData.room = room; if (f.idx != null) s.userData.fi = f.idx; this._at().add(s); this.pick.push(s);
      const nose = new T.Mesh(alongX ? new T.BoxGeometry(0.03, 0.16, a1 - a0) : new T.BoxGeometry(a1 - a0, 0.16, 0.03), below ? edgeDown : edge); if (below) nose.renderOrder = 2;
      const ns = rev ? 1 : -1; // the nosing is on the step's lower edge: the side the flight comes from
      nose.position.set(cx + ns * (alongX ? run / 2 : 0), y, cz + ns * (alongX ? 0 : run / 2)); this._at().add(nose);
    };
    const a0 = alongX ? z0 : x0, a1 = alongX ? z1 : x1, mid = (a0 + a1) / 2, s0 = alongX ? x0 : z0;
    for (let i = 0; i < n; i++) {
      const p = rev ? s0 + len - run * (i + 0.5) : s0 + run * (i + 0.5);
      if (mode === 'split') { step(p, a0 + 0.1, mid - 0.07, 0.08 + i * rise); step(p, mid + 0.07, a1 - 0.1, -0.08 - i * rise); }
      else step(p, a0 + 0.05, a1 - 0.05, mode === 'down' ? -0.08 - i * rise : 0.08 + i * rise);
    }
    if (mode === 'split') {
      const [hx, hz] = alongX ? this.w(s0 + len / 2, mid) : this.w(mid, s0 + len / 2);
      const hr = new T.Mesh(alongX ? new T.BoxGeometry(len, 0.05, 0.05) : new T.BoxGeometry(0.05, 0.05, len), rail); hr.position.set(hx, 0.95, hz); this._at().add(hr);
      for (let i = 0; i <= 4; i++) { const q = s0 + len * i / 4; const [px, pz] = alongX ? this.w(q, mid) : this.w(mid, q); const pst = new T.Mesh(new T.BoxGeometry(0.04, 0.95, 0.04), rail); pst.position.set(px, 0.475, pz); this._at().add(pst); }
    }
    // the stairwell of a flight going down: an open dark shaft under the hole in the floor
    if (f.well) {
      const [wx0, wz0, wx1, wz1] = f.well, depth = N(f.well_depth, n * rise + 0.25);
      const shaft = new T.Mesh(new T.BoxGeometry(wx1 - wx0, depth, wz1 - wz0), inWell(new T.MeshStandardMaterial({ color: 0x0b1020, roughness: 1, side: T.BackSide })));
      const [sxw, szw] = this.w((wx0 + wx1) / 2, (wz0 + wz1) / 2); shaft.position.set(sxw, -depth / 2, szw); shaft.renderOrder = 2; shaft.userData.room = room; if (f.idx != null) shaft.userData.fi = f.idx;
      this._at().add(shaft);
      // the opening: invisible, it only marks the stencil where the hole in the floor is seen
      const hole = new T.Mesh(new T.PlaneGeometry(wx1 - wx0, wz1 - wz0), new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: T.AlwaysStencilFunc, stencilZPass: T.ReplaceStencilOp }));
      hole.rotation.x = -Math.PI / 2; hole.position.set(sxw, 0.001, szw); hole.renderOrder = 1; this._at().add(hole);
    }
    // `landing`: the platform at the flight's foot (going down) or head (going up)
    if (Array.isArray(f.landing)) {
      const [l0, m0, l1, m1] = f.landing, ly = by + (mode === 'down' ? -0.08 - n * rise : 0.08 + n * rise), down = ly < 0, [lx, lz] = this.w((l0 + l1) / 2, (m0 + m1) / 2);
      const L = new T.Mesh(new T.BoxGeometry(l1 - l0, 0.3, m1 - m0), down ? stoneDown : stone); if (down) L.renderOrder = 2; L.position.set(lx, ly - 0.07, lz); L.castShadow = L.receiveShadow = true; L.userData.room = room; this._at().add(L);
    }
    // arrows on the flights: teal going up, amber going down
    const arrow = (across, y, up) => {
      const sh = new T.Shape(); sh.moveTo(0, 0.22); sh.lineTo(0.16, -0.06); sh.lineTo(0.06, -0.06); sh.lineTo(0.06, -0.22); sh.lineTo(-0.06, -0.22); sh.lineTo(-0.06, -0.06); sh.lineTo(-0.16, -0.06); sh.closePath();
      const mat = new T.MeshBasicMaterial({ color: up ? 0x2dd4bf : 0xfbbf24, transparent: true, opacity: 0.9, depthWrite: false, side: T.DoubleSide });
      const m = new T.Mesh(new T.ShapeGeometry(sh), up ? mat : inWell(mat));
      const along = s0 + len / 2, [ax, az] = alongX ? this.w(along, across) : this.w(across, along);
      m.rotation.x = -Math.PI / 2; // lying flat; the shape's +y points along -z
      // both point the way you walk: up the rising flight, down the sinking one (both run along +x / +z, or -x / -z reversed)
      m.rotation.z = (alongX ? -Math.PI / 2 : Math.PI) + (rev ? Math.PI : 0);
      m.position.set(ax, y + by + 0.1, az); m.renderOrder = up ? 2 : 3; this._at().add(m);
    };
    const midY = (n / 2) * rise;
    if (mode === 'split') { arrow((a0 + mid) / 2, 0.08 + midY, true); arrow((mid + a1) / 2, -0.08 - midY, false); }
    else arrow(mid, mode === 'down' ? -0.08 - midY : 0.08 + midY, mode !== 'down');
    // motion dots: one per motion sensor of the stairs, spread along the flight
    const motion = f.motion ? [].concat(f.motion) : (ROOM[room]?.motion || []);
    motion.forEach((id, i) => {
      const t = (i + 0.5) / motion.length, along = rev ? s0 + len * (1 - t) : s0 + len * t, y = mode === 'down' ? -t * n * rise : t * n * rise * (mode === 'split' && i % 2 ? -1 : 1);
      const across = mode === 'split' ? (i % 2 ? (mid + a1) / 2 : (a0 + mid) / 2) : mid;
      const m = new T.Mesh(new T.SphereGeometry(0.1, 16, 16), new T.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.15 }));
      const [cx, cz] = alongX ? this.w(along, across) : this.w(across, along); m.position.set(cx, y + 0.3, cz); this._at().add(m);
      this.stairDots.push({ id, m });
    });
  }

  // a 3D file (.glb / .gltf) instead of the drawn walls and furniture; rooms (rectangles) still give the labels, lights and taps
  async _buildGltf() {
    const T = this.T, G = MODEL.gltf;
    try {
      const gltf = await new GLTFLoader().loadAsync(G.url);
      const root = gltf.scene; root.scale.setScalar(G.scale || 1); root.rotation.y = (G.rotation || 0) * Math.PI / 180;
      const off = G.offset || [0, 0, 0]; root.position.set((off[0] || 0) - CX, off[1] || 0, (off[2] || 0) - CZ);
      root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; const rid = G.rooms[o.name] || G.rooms[o.parent?.name] || (ROOM[o.name] ? o.name : ROOM[o.parent?.name] ? o.parent.name : null); if (rid) { o.userData.room = rid; this.pick.push(o); } } });
      this.scene.add(root); this.renderer.shadowMap.needsUpdate = true; this._dirty = true;
    } catch (err) { console.warn('sweet-home: could not load the 3D file', G.url, err); this.card._toast?.('Could not load the 3D file', true); }
  }

  // the TV screen's "on" picture: a soft lit gradient with a horizon, drawn once
  _tvIdlePic() {
    if (this._tvIdle) return this._tvIdle;
    const T = this.T, cv = document.createElement('canvas'); cv.width = 320; cv.height = 180; const g = cv.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, 180); sky.addColorStop(0, '#1e3a8a'); sky.addColorStop(0.55, '#7c3aed'); sky.addColorStop(1, '#f472b6');
    g.fillStyle = sky; g.fillRect(0, 0, 320, 180);
    const sun = g.createRadialGradient(220, 110, 4, 220, 110, 70); sun.addColorStop(0, 'rgba(254,240,138,.95)'); sun.addColorStop(1, 'rgba(254,240,138,0)');
    g.fillStyle = sun; g.fillRect(0, 0, 320, 180);
    g.fillStyle = '#1e1b4b'; g.beginPath(); g.moveTo(0, 150); g.quadraticCurveTo(80, 112, 160, 140); g.quadraticCurveTo(240, 165, 320, 128); g.lineTo(320, 180); g.lineTo(0, 180); g.fill();
    const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return (this._tvIdle = t);
  }
  // the picture for a TV: its media player's cover art (entity_picture, from Home Assistant itself) or the "on" picture.
  // The art is cropped to the screen's shape; only Home Assistant's own URLs are loaded (same origin).
  _tvPicture(tv, url) {
    if (!tv.scr) return;
    const own = typeof url === 'string' && url.startsWith('/') ? url : null;
    if (own === tv.pic) return; tv.pic = own;
    if (!own) { tv.scr.map = this._tvIdlePic(); tv.scr.needsUpdate = true; this._dirty = true; return; }
    const img = new Image();
    img.onload = () => {
      if (tv.pic !== own) return; // the picture changed meanwhile
      const W = 320, H = Math.max(90, Math.round(W / (tv.aspect || 16 / 9))), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const g = cv.getContext('2d'), s = Math.max(W / img.width, H / img.height), iw = img.width * s, ih = img.height * s;
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.drawImage(img, (W - iw) / 2, (H - ih) / 2, iw, ih);
      const t = new this.T.CanvasTexture(cv); t.colorSpace = this.T.SRGBColorSpace;
      if (tv.scr.map && tv.scr.map !== this._tvIdle) tv.scr.map.dispose();
      tv.scr.map = t; tv.scr.needsUpdate = true; this._dirty = true;
    };
    img.onerror = () => { if (tv.pic === own) { tv.scr.map = this._tvIdlePic(); tv.scr.needsUpdate = true; this._dirty = true; } };
    img.src = own;
  }
  _buildDoors() {
    const T = this.T;
    for (const d of DOORS) {
      this._cl = d.level ?? 0;
      const pivot = new T.Group(); const [px, pz] = this.w(d.x, d.z); pivot.position.set(px, 0, pz);
      if (d.axis === 'a') { // on a slanted wall: a base turned along the wall, the leaf swings inside it
        const base = new T.Group(); base.position.copy(pivot.position); base.rotation.y = -Math.atan2(d.vz, d.vx); pivot.position.set(0, 0, 0); base.add(pivot); this._at().add(base);
        const mat = new T.MeshStandardMaterial({ color: d.main ? 0x5b3a1e : 0x6b4423, roughness: 0.5, emissive: 0xff3355, emissiveIntensity: 0 });
        if (d.garage) { const g = this._garageLeaf(d); pivot.add(g.g); this.doors.push({ d, pivot, mat: g.mat, a: 0, ang: 0, roll: g }); continue; }
        if (d.gate) { pivot.add(this._gateLeaf(d, mat)); this.doors.push({ d, pivot, mat, a: 0, ang: -1.35 * d.side }); continue; }
        if (d.style) { const g = this._glassLeaf(d); pivot.add(g.g); this.doors.push({ d, pivot, mat: g.mat, a: 0, ang: d.style === 'sliding' ? 0 : -1.35 * d.side, roll: g.roll ? g : null }); continue; }
        const dh = Math.max(0.5, WALL_H - 0.08), panel = new T.Mesh(new T.BoxGeometry(d.w - 0.04, dh, 0.06), mat); panel.castShadow = true;
        panel.position.set(d.w / 2, dh / 2, 0); pivot.add(panel);
        this.doors.push({ d, pivot, mat, a: 0, ang: -1.35 * d.side }); continue;
      }
      const mat = new T.MeshStandardMaterial({ color: d.main ? 0x5b3a1e : 0x6b4423, roughness: 0.5, emissive: 0xff3355, emissiveIntensity: 0 });
      if (d.garage) { // a garage door: a roller door across the gap, turned along x / z; it rolls up while open
        const g = this._garageLeaf(d); if (d.axis === 'z') g.g.rotation.y = -Math.PI / 2 * d.dir; else if (d.dir < 0) g.g.rotation.y = Math.PI;
        pivot.add(g.g); this._at().add(pivot); this.doors.push({ d, pivot, mat: g.mat, a: 0, ang: 0, roll: g }); continue;
      }
      if (d.gate) { // a gate: its leaf turned along x / z, swinging on the same hinge as a door
        const g = this._gateLeaf(d, mat); if (d.axis === 'z') g.rotation.y = -Math.PI / 2 * d.dir; else if (d.dir < 0) g.rotation.y = Math.PI;
        pivot.add(g); this._at().add(pivot); this.doors.push({ d, pivot, mat, a: 0, ang: -1.35 * d.side }); continue;
      }
      if (d.style) { // a glass door (swings) or a sliding glass door, turned along x / z like a gate
        const g = this._glassLeaf(d); if (d.axis === 'z') g.g.rotation.y = -Math.PI / 2 * d.dir; else if (d.dir < 0) g.g.rotation.y = Math.PI;
        pivot.add(g.g); this._at().add(pivot); this.doors.push({ d, pivot, mat: g.mat, a: 0, ang: d.style === 'sliding' ? 0 : -1.35 * d.side, roll: g.roll ? g : null }); continue;
      }
      const dh = Math.max(0.5, WALL_H - 0.08);
      const geo = d.axis === 'z' ? new T.BoxGeometry(0.06, dh, d.w - 0.04) : new T.BoxGeometry(d.w - 0.04, dh, 0.06);
      const panel = new T.Mesh(geo, mat); panel.castShadow = true;
      if (d.axis === 'z') panel.position.set(0, dh / 2, d.dir * d.w / 2); else panel.position.set(d.dir * d.w / 2, dh / 2, 0);
      pivot.add(panel); this._at().add(pivot);
      // open angle: the leaf (from → to) swings to the side the floor plan draws its arc on: (-vz, vx) for side 1, the other side for -1
      // (the same as on a slanted wall). A -y rotation turns (vx, vz) towards (-vz, vx), whichever way the door was drawn.
      const ang = -1.35 * d.side;
      this.doors.push({ d, pivot, mat, a: 0, ang });
    }
    // smart-lock badges (house.lock_badges): green while locked, pulsing red while unlocked
    this.badges = BADGES.map(b => {
      const m = new this.T.Mesh(b.axis === 'x' ? new this.T.BoxGeometry(0.13, 0.22, 0.05) : new this.T.BoxGeometry(0.05, 0.22, 0.13), new this.T.MeshStandardMaterial({ color: 0x111827, roughness: 0.3, metalness: 0.5, emissive: 0x34d399, emissiveIntensity: 0 }));
      const [bx, bz] = this.w(b.x, b.z); m.position.set(bx, b.y, bz); this._cl = b.level ?? 0; this._at().add(m);
      // its name above it: tap = the lock's details; while editing, a pencil renames the badge
      let el = null;
      if (b.label) { el = document.createElement('div'); el.className = 'blbl'; el.dataset.act = 'more'; el.dataset.id = b.lock; this.lblLayer.appendChild(el); }
      return { b, m, t: 0, el, x: bx, z: bz };
    });
    // (the floor glow under the badge was removed on request, v1.12.26: the badge alone shows the state)
  }

  // a garage door, from 0 along +x to its width: a roller curtain with slats, under its box at the top. `roll(a)`
  // rolls the curtain up into the box (a: 0 shut … 1 open).
  _garageLeaf(d) {
    const T = this.T, g = new T.Group(), w = d.w - 0.04, h = Math.max(0.5, WALL_H - 0.08), boxH = Math.min(0.14, h * 0.12), ch = h - boxH;
    const mat = new T.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.45, metalness: 0.35, emissive: 0xff3355, emissiveIntensity: 0 });
    const slatMat = new T.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.6, metalness: 0.3 });
    const box = new T.Mesh(new T.BoxGeometry(w + 0.04, boxH, 0.12), slatMat); box.position.set(w / 2, h - boxH / 2, 0); box.castShadow = true; g.add(box);
    // the curtain hangs from the box: scaled from the top, its slat lines with it
    const cur = new T.Group(); cur.position.set(0, ch, 0); g.add(cur);
    const panel = new T.Mesh(new T.BoxGeometry(w, ch, 0.05), mat); panel.position.set(w / 2, -ch / 2, 0); panel.castShadow = true; cur.add(panel);
    const n = Math.max(3, Math.round(ch / 0.12));
    for (let i = 1; i < n; i++) { const s = new T.Mesh(new T.BoxGeometry(w, 0.012, 0.062), slatMat); s.position.set(w / 2, -ch * i / n, 0); cur.add(s); }
    return { g, mat, roll: a => { cur.scale.y = Math.max(0.04, 1 - a * 0.96); } };
  }

  // a glass door from 0 along +x to its width. 'glass': one framed glass leaf (it swings like a door);
  // 'sliding': an outer frame and two framed glass panes on two tracks, the pane at the far end sliding in front of the
  // other one while it is open (`roll(a)`: 0 shut … 1 open)
  _glassLeaf(d) {
    const T = this.T, g = new T.Group(), w = d.w - 0.02, h = Math.max(0.5, WALL_H - 0.08);
    const mat = new T.MeshStandardMaterial({ color: 0x3f4752, roughness: 0.4, metalness: 0.6, emissive: 0xff3355, emissiveIntensity: 0 });
    const glass = new T.MeshPhysicalMaterial({ color: 0xcfeaff, transparent: true, opacity: 0.3, roughness: 0.04, metalness: 0.1, emissive: 0x60a5fa, emissiveIntensity: 0.06, depthWrite: false, side: T.DoubleSide });
    const box = (par, mt, x, y, z, bw, bh, bd, cast = true) => { const m = new T.Mesh(new T.BoxGeometry(bw, bh, bd), mt); m.position.set(x, y, z); m.castShadow = cast && mt !== glass; par.add(m); return m; };
    const pane = (par, x0, pw, z) => { // a framed pane from x0, pw wide
      const f = 0.045; box(par, mat, x0 + pw / 2, f / 2 + 0.02, z, pw, f, 0.045); box(par, mat, x0 + pw / 2, h - f / 2, z, pw, f, 0.045);
      box(par, mat, x0 + f / 2, h / 2, z, f, h, 0.045); box(par, mat, x0 + pw - f / 2, h / 2, z, f, h, 0.045);
      box(par, glass, x0 + pw / 2, h / 2, z, pw - 2 * f, h - 2 * f, 0.012, false);
    };
    if (d.style !== 'sliding') { pane(g, 0.01, w, 0); return { g, mat }; }
    // the outer frame: head, threshold and jambs, deep enough for both tracks
    box(g, mat, w / 2 + 0.01, 0.01, 0, w + 0.02, 0.02, 0.13); box(g, mat, w / 2 + 0.01, h + 0.02, 0, w + 0.02, 0.04, 0.13);
    box(g, mat, 0.01, h / 2, 0, 0.03, h, 0.13); box(g, mat, w + 0.01, h / 2, 0, 0.03, h, 0.13);
    const half = w / 2 + 0.03; // the panes overlap a little in the middle
    pane(g, 0.025, half - 0.015, -0.03); // fixed, at `from`, on the back track
    const slide = new T.Group(); g.add(slide); pane(slide, w - half, half - 0.015, 0.03); // sliding, at `to`, on the front track
    const run = w - half - 0.06;
    return { g, mat, roll: a => { slide.position.x = -a * run; } };
  }

  // a gate's leaf, from its hinge (0) along +x to its width: a frame of two rails and two stiles, with bars between
  _gateLeaf(d, mat) {
    const T = this.T, g = new T.Group(), w = d.w - 0.04, h = Math.min(WALL_H - 0.08, d.gh ?? 1.25);
    const bar = (x, y, bw, bh, bd = 0.05) => { const m = new T.Mesh(new T.BoxGeometry(bw, bh, bd), mat); m.position.set(x, y, 0); m.castShadow = true; g.add(m); };
    bar(w / 2, 0.12, w, 0.06); bar(w / 2, h - 0.03, w, 0.06); bar(0.03, h / 2, 0.06, h); bar(w - 0.03, h / 2, 0.06, h);
    const n = Math.max(2, Math.round(w / 0.13));
    for (let i = 1; i < n; i++) bar(i * w / n, h / 2 + 0.04, 0.025, h - 0.14, 0.025);
    return g;
  }

  _buildACs() {
    const T = this.T;
    for (const r of ROOMS) {
      if (!r.ac) continue;
      this._cl = r.level;
      const { x, z, dx, dz } = r.ac;
      const unit = new T.Mesh(new T.BoxGeometry(dx ? 0.22 : 0.9, 0.28, dx ? 0.9 : 0.22), new T.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, emissive: 0x60a5fa, emissiveIntensity: 0 }));
      const [cx, cz] = this.w(x, z); unit.position.set(cx, 1.12, cz); unit.castShadow = true; this._at().add(unit);
      const N = 60; const pos = new Float32Array(N * 3); const life = new Float32Array(N);
      for (let i = 0; i < N; i++) life[i] = Math.random();
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3));
      const pts = new T.Points(g, new T.PointsMaterial({ color: 0x93c5fd, size: 0.09, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }));
      this._at().add(pts);
      this.acs.push({ ent: r.climate, unit, pts, life, cx, cz, dx, dz, y: 1.05, on: 0, onT: 0 });
    }
  }

  _labels() {
    this.lbls = {};
    for (const r of ROOMS) {
      const el = document.createElement('div'); el.className = 'lbl'; el.dataset.act = 'room'; el.dataset.room = r.id;
      this.lblLayer.appendChild(el); this.lbls[r.id] = el;
    }
  }

  // small badges over furniture that has entities: a dot, or the entity's icon while it is on / its room is open
  _furnBadges() {
    for (const P of this.fpieces) {
      if (P.f.badge === false) continue;
      const el = document.createElement('div'); el.className = 'fb'; el.dataset.act = 'furn'; el.dataset.idx = P.idx; el.dataset.id = P.f.entities[0];
      el.title = furnName(P.f); this.lblLayer.appendChild(el); P.el = el;
    }
  }

  _input() {
    const T = this.T; const el = this.cv; const ptrs = new Map(); let drag = null; let pinch = null;
    const ray = new T.Raycaster(); const v2 = new T.Vector2();
    const pickAt = (cx, cy) => {
      const b = el.getBoundingClientRect(); v2.set(((cx - b.left) / b.width) * 2 - 1, -((cy - b.top) / b.height) * 2 + 1);
      ray.setFromCamera(v2, this.cam); const hit = ray.intersectObjects(this.pick, false).find(h => this._shown(h.object)); return hit?.object.userData.room || null;
    };
    // a furniture piece with entities under the pointer (its index), or null
    const furnAt = (cx, cy) => {
      const b = el.getBoundingClientRect(); v2.set(((cx - b.left) / b.width) * 2 - 1, -((cy - b.top) / b.height) * 2 + 1);
      ray.setFromCamera(v2, this.cam); const u = ray.intersectObjects(this.pick, false).find(h => this._shown(h.object))?.object.userData; return u && u.furn != null ? u.furn : null;
    };
    // arrange mode: a piece under the finger is dragged across the floor instead of turning the view
    const fiAt = (cx, cy) => {
      const b = el.getBoundingClientRect(); v2.set(((cx - b.left) / b.width) * 2 - 1, -((cy - b.top) / b.height) * 2 + 1);
      ray.setFromCamera(v2, this.cam); const u = ray.intersectObjects(this.pick, false).find(h => this._shown(h.object))?.object.userData; return u && u.fi != null ? u.fi : null;
    };
    const floorPt = (cx, cy) => {
      const b = el.getBoundingClientRect(); v2.set(((cx - b.left) / b.width) * 2 - 1, -((cy - b.top) / b.height) * 2 + 1);
      ray.setFromCamera(v2, this.cam); return ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), 0), new T.Vector3());
    };
    let mv = null;
    el.addEventListener('pointerdown', e => {
      if (!this.arrange || !e.isPrimary) return;
      const fi = fiAt(e.clientX, e.clientY), p0 = fi != null && floorPt(e.clientX, e.clientY); if (fi == null || !p0) return;
      const objs = this.fmov[fi] || [];
      mv = { fi, p0, objs, orig: objs.map(o => o.position.clone()), dx: 0, dz: 0 };
      e.stopImmediatePropagation(); try { el.setPointerCapture(e.pointerId); } catch (err) { /* gone */ }
      el.style.cursor = 'grabbing'; this.lastInput = performance.now();
    }, true);
    el.addEventListener('pointermove', e => {
      if (!mv) return; e.stopImmediatePropagation();
      const p = floorPt(e.clientX, e.clientY); if (!p) return;
      const snap = v => Math.round(v / 0.1) * 0.1; mv.dx = snap(p.x - mv.p0.x); mv.dz = snap(p.z - mv.p0.z);
      mv.objs.forEach((o, i) => { o.position.x = mv.orig[i].x + mv.dx; o.position.z = mv.orig[i].z + mv.dz; });
      this.renderer.shadowMap.needsUpdate = true; this.lastInput = performance.now(); this._dirty = true;
    }, true);
    const mvEnd = e => {
      if (!mv) return; e.stopImmediatePropagation(); const m = mv; mv = null; el.style.cursor = '';
      if (Math.abs(m.dx) < 0.05 && Math.abs(m.dz) < 0.05) return;
      const undo = () => { m.objs.forEach((o, i) => o.position.copy(m.orig[i])); this.renderer.shadowMap.needsUpdate = true; this._dirty = true; };
      this.card._arrangeMove(FURN[m.fi], Math.round(m.dx * 100) / 100, Math.round(m.dz * 100) / 100, undo);
    };
    el.addEventListener('pointerup', mvEnd, true); el.addEventListener('pointercancel', e => { if (mv) { mv.dx = mv.dz = 0; mvEnd(e); } }, true);
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('pointerdown', e => {
      // a new first finger means no other pointer is really down: drop any that never sent pointerup
      // (otherwise a stale one turned every later tap into a "pinch" and taps on the canvas did nothing)
      if (e.isPrimary) { ptrs.clear(); pinch = null; drag = null; }
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.lastInput = performance.now();
      if (ptrs.size === 1) drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), pan: e.button === 2 || e.shiftKey, moving: false, far: 0 };
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), r: this.goal.radius, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; drag = null; }
    });
    el.addEventListener('pointermove', e => {
      if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && ptrs.size === 2) {
        const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.goal.radius = clamp(pinch.r * pinch.d / d, SPAN * 0.5, SPAN * 4.5);
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; this._pan(mx - pinch.mx, my - pinch.my); pinch.mx = mx; pinch.my = my;
        this.lastInput = performance.now(); return;
      }
      if (drag) {
        // a finger jitters a few px during a tap: ignore movement until it clearly becomes a drag
        drag.far = Math.max(drag.far, Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy));
        if (!drag.moving) { if (drag.far < (e.pointerType === 'touch' ? 14 : 6)) return; drag.moving = true; }
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
        if (drag.pan) this._pan(dx, dy);
        else { this.goal.theta -= dx * 0.006; this.goal.phi = clamp(this.goal.phi - dy * 0.005, 0.12, 1.32); }
        this.lastInput = performance.now();
      } else if (e.pointerType === 'mouse') {
        const now = performance.now(); if (now - (this._lh || 0) < 50) return; this._lh = now;
        const r = pickAt(e.clientX, e.clientY), fi = furnAt(e.clientX, e.clientY);
        if (r !== this.hover || fi !== this.hoverF) { this.hover = r; this.hoverF = fi; el.style.cursor = r || fi != null ? 'pointer' : 'grab'; this.sync(); }
        if (this.arrange) el.style.cursor = fiAt(e.clientX, e.clientY) != null ? 'move' : 'grab';
      }
    });
    const up = e => {
      if (!ptrs.delete(e.pointerId)) return;
      if (drag && !drag.moving && e.type === 'pointerup' && performance.now() - drag.t < 800) {
        if (this.exOut) { // outside: a camera or device opens its details; nothing else does
          this.card._cvTap = performance.now(); this.card.haptic('selection');
          const b = el.getBoundingClientRect(); v2.set(((drag.sx - b.left) / b.width) * 2 - 1, -((drag.sy - b.top) / b.height) * 2 + 1); ray.setFromCamera(v2, this.cam);
          const hit = ray.intersectObject(this.exg, true).find(h => h.object.isMesh && h.object.visible && h.object.material?.colorWrite !== false), u = hit?.object.userData || {};
          if (u.cam) this.card.more(u.cam);
          else if (u.cover) { this.card.haptic('light'); this.card.call('cover', 'toggle', { entity_id: u.cover }); } // a window: its shutter up / down
          // anything else: stay outside (the floor buttons go in)
          ptrs.size < 2 && (pinch = null); drag = null; return;
        }
        const fi = furnAt(drag.sx, drag.sy); this.card._cvTap = performance.now(); this.card.haptic('selection');
        if (fi != null) this.card._selectFurn(fi);
        else { const r = pickAt(drag.sx, drag.sy); this.card._select(r && r === this.sel ? null : r); }
      }
      if (ptrs.size < 2) pinch = null; drag = null;
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
    el.addEventListener('pointerleave', () => { this.hover = null; this.hoverF = null; });
    el.addEventListener('wheel', e => { e.preventDefault(); this.goal.radius = clamp(this.goal.radius * (1 + Math.sign(e.deltaY) * 0.09), SPAN * 0.5, SPAN * 4.5); this.lastInput = performance.now(); }, { passive: false });
  }
  _pan(dx, dy) {
    const T = this.T; const k = this.orbit.radius * 0.0016;
    const fwd = new T.Vector3(Math.sin(this.orbit.theta), 0, Math.cos(this.orbit.theta));
    const right = new T.Vector3(fwd.z, 0, -fwd.x);
    this.goal.target.addScaledVector(right, -dx * k).addScaledVector(fwd, -dy * k); // the house follows the fingers (was reversed until v1.12.13)
    this.goal.target.x = clamp(this.goal.target.x, -SPAN * 0.8, SPAN * 0.8); this.goal.target.z = clamp(this.goal.target.z, -SPAN * 0.8, SPAN * 0.8);
  }

  view(v) {
    this._dirty = true;
    this.vmode = v === 'top' ? 'top' : '3d';
    this.card._select(null);
    if (v === 'top') Object.assign(this.goal, { phi: 0.08, radius: this._topR(), theta: this._topTheta() });
    else Object.assign(this.goal, { phi: this.homePhi ?? 0.92, radius: this.baseR || 27, theta: this.defTheta ?? -0.55 });
    this.goal.target.set(0, 0, 0);
    if ((this.fitView || this._startA()) && v !== 'top' && this._home()) { this.goal.radius = this.baseR; this.goal.target.copy(this.baseT); }
    this._goFocus(false);
  }
  // Sweet Home 3D with `room`: its "home" view is that room, framed (3D or from above)
  _focusR() { const id = this.card?._focus; return id && this.rooms[id] ? this.rooms[id] : null; }
  _goFocus(snap) {
    const R = this._focusR(); if (!R) return false;
    const [x0, z0, x1, z1] = R.box, tv = Math.tan(this.cam.fov * Math.PI / 360), th = tv * this.cam.aspect;
    const hw = (x1 - x0) / 2 + 0.9, hd = (z1 - z0) / 2 + 0.9, top = this.vmode === 'top';
    this.goal.target.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
    this.goal.radius = clamp(Math.max(hw / th, hd / tv) * (top ? 1 : 1.25), 4, SPAN * 3);
    if (top) Object.assign(this.goal, { phi: 0.08, theta: this._topTheta() });
    if (snap) { Object.assign(this.orbit, { theta: this.goal.theta, phi: this.goal.phi, radius: this.goal.radius }); this.orbit.target.copy(this.goal.target); }
    this._dirty = true; return true;
  }
  _topR() {
    const tv = Math.tan(this.cam.fov * Math.PI / 360), th = tv * this.cam.aspect, side = this._topTheta() !== 0; // turned: the plan's width runs up the screen
    return clamp(Math.max(((side ? PLAN_W : PLAN_D) / 2 + 0.8) / tv, ((side ? PLAN_D : PLAN_W) / 2 + 0.8) / th), 8, SPAN * 5);
  }
  // `fit_view` (Fill the window): the floor plan from above is turned like the angled view, its long side along the window's
  // long side (a long, narrow house in a wide window lies across it, a wide house in a tall window runs up it); otherwise
  // north is up, as before
  _topTheta() {
    if (!this.fitView) return 0;
    const all = Object.values(this.rooms); if (!all.length) return 0;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const R of all) { const [a, b, c, d] = R.box; x0 = Math.min(x0, a, c); z0 = Math.min(z0, b, d); x1 = Math.max(x1, a, c); z1 = Math.max(z1, b, d); }
    const w = x1 - x0, d = z1 - z0, a = this.cam.aspect;
    return (a >= 1.15 && d > w * 1.2) || (a <= 0.87 && w > d * 1.2) ? -Math.PI / 2 : 0;
  }
  // Frame the shown floor so it fills the 3D window: the floor's box (walls included) is projected for the camera's angle,
  // and the radius and target are solved so it fits inside the window less its overlays (the view buttons at the top, the
  // floor buttons on the right). Returns null with no rooms.
  _fit(theta, phi, whole) {
    const T = this.T, all = Object.values(this.rooms), on = all.filter(R => (R.r.level ?? 0) === this.level), list = whole || !on.length ? all : on;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const R of list) { const [a, b, c, d] = R.box; x0 = Math.min(x0, a, c); z0 = Math.min(z0, b, d); x1 = Math.max(x1, a, c); z1 = Math.max(z1, b, d); }
    if (!isFinite(x0)) return null;
    const pts = []; for (const x of [x0, x1]) for (const z of [z0, z1]) for (const y of [0, WALL_H + 0.3]) pts.push(new T.Vector3(x, y, z));
    const cam = this.cam.clone(), tgt = new T.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2), tv = Math.tan(this.cam.fov * Math.PI / 360), a = this.cam.aspect;
    // where the house may go, in screen units (-1 … 1): clear of the floor buttons on the right (only with several floors)
    // and of the room labels above the top rooms
    const many = (MODEL?.levels?.length || 0) > 1, box = { l: -0.92, r: many ? 0.74 : 0.92, b: -0.9, t: 0.8 };
    let r = 20, fill = 0;
    for (let i = 0; i < 12; i++) {
      const sp = Math.sin(phi); cam.position.set(tgt.x + r * sp * Math.sin(theta), r * Math.cos(phi), tgt.z + r * sp * Math.cos(theta)); cam.lookAt(tgt); cam.updateMatrixWorld();
      let lx = Infinity, hx = -Infinity, ly = Infinity, hy = -Infinity; const v = new T.Vector3();
      for (const p of pts) { v.copy(p).project(cam); lx = Math.min(lx, v.x); hx = Math.max(hx, v.x); ly = Math.min(ly, v.y); hy = Math.max(hy, v.y); }
      const fx = (hx - lx) / (box.r - box.l), fy = (hy - ly) / (box.t - box.b), k = Math.max(fx, fy); fill = (fx / k) * (fy / k); r *= Math.max(0.5, Math.min(2, k));
      const ox = (hx + lx) / 2 - (box.r + box.l) / 2, oy = (hy + ly) / 2 - (box.t + box.b) / 2; // move the target so the house sits in the middle of that space
      tgt.x += Math.cos(theta) * ox * r * tv * a; tgt.z += -Math.sin(theta) * ox * r * tv * a;
      const g = oy * r * tv / Math.max(0.35, Math.cos(phi)); tgt.x -= Math.sin(theta) * g; tgt.z -= Math.cos(theta) * g;
    }
    return { radius: clamp(r, 4, SPAN * 4), target: tgt, fill }; // fill: how much of that space the house's outline covers (0 … 1)
  }
  // The angled view's home angle for this house in this window: the house's long side along the window's long side, and in a
  // tall window (a phone) a wide house is seen more from above so it fills the height too. Each candidate (turned a quarter,
  // looked at more steeply) is fitted (_fit, the whole house so every floor keeps the same angle) and the one that shows
  // the most of the window wins, the usual angle kept unless another is clearly better.
  _fitAngle(nt) {
    if (!Object.keys(this.rooms).length) return { theta: nt, phi: 0.92 };
    const a = this.cam.aspect, ths = [nt, nt - Math.PI / 2], phs = [0.92];
    if (a >= 1.15) ths.push(-0.35, -1.15); // a wide window: also slightly turned, side-on
    if (a < 1) phs.push(0.8, 0.68, 0.58); // a tall window: also more from above
    let best = null;
    for (const theta of ths) for (const phi of phs) {
      const f = this._fit(theta, phi, true); if (!f) continue;
      const score = f.fill / ((theta === nt ? 1 : 1.12) * (1 + 0.5 * (0.92 - phi)));
      if (!best || score > best.score + 1e-6) best = { theta, phi, score };
    }
    return best || { theta: nt, phi: 0.92 };
  }
  // `fit_view`: the angled view frames the shown floor to fill the window (_fit, _fitTheta); off (the default): the whole
  // plan at a distance worked out from its size, as before
  get fitView() { return this.card?._config?.fit_view === true; }
  // the option changed: the view goes back to its home, framed the new way
  refit() { this.defTheta = undefined; this.baseT = null; if (!this.sel) this.goal.target.set(0, 0, 0); this._resize(); }
  // A 3D angle saved with My view (panels/startview.js; the card's _startAngle): { theta, phi, zoom, x, z },
  // zoom against the fitted framing at that angle, so it suits any window size and each floor
  _startA() { return this.card?._startAngle?.() || null; }
  _homeA(A) { const f = this._fit(A.theta, A.phi); return { radius: clamp((f ? f.radius : 27) * A.zoom, 3, SPAN * 4), target: new this.T.Vector3(A.x, 0, A.z) }; }
  // the current 3D camera as a start angle to save (null from above)
  angleNow() {
    if (this.vmode === 'top') return null;
    const g = this.goal, th = Math.atan2(Math.sin(g.theta), Math.cos(g.theta)), f = this._fit(th, g.phi), r3 = x => Math.round(x * 1000) / 1000;
    return { theta: r3(th), phi: r3(g.phi), zoom: r3(g.radius / (f ? f.radius : 27)), x: r3(g.target.x), z: r3(g.target.z) };
  }
  _home() { // the angled view's framing for the shown floor
    const A = this._startA(); if (A) { const h = this._homeA(A); this.baseR = h.radius; this.baseT = h.target; return h; }
    const f = this._fit(this.goal.theta, this.homePhi ?? 0.92);
    if (f) { this.baseR = f.radius; this.baseT = f.target; }
    return f;
  }
  toggleSpin() { this.spin = !this.spin; this.lastInput = 0; return this.spin; }
  setMode(m) { this.mode = m; this._dirty = true; }
  // Zigbee mode: each Zigbee device as a dot in its room (tap: its details) and each device's link to its router or the
  // coordinator as an arc over the walls, coloured by its link quality (dashed: an offline end). The card hands it
  // { sig, nodes: [{ id, room, st, role, name }], links: [{ a, b, lqi, min, dead }], rooms: { roomId: 'off' | 'weak' } }
  // (panels/zigbee.js `_zb3d`); built again only when that changes.
  zbSet(Z) {
    const sig = Z?.sig ?? null; if (sig === this._zbSig) return; this._zbSig = sig;
    for (const n of this.zbNodes || []) n.el.remove();
    for (const L of this.zbLines || []) { L.line.parent?.remove(L.line); L.line.geometry.dispose(); L.line.material.dispose(); }
    this.zbNodes = []; this.zbLines = []; this.zbRooms = Z?.rooms || {}; this._dirty = true;
    if (!Z) return;
    const T = this.T, y0 = WALL_H * 0.7, pos = {}; // inside the room, under its name label
    // the dots of one room in a small circle around its middle (the coordinator: in its room, else in the middle of the house)
    const byRoom = new Map(); for (const n of Z.nodes) { const k = this.rooms[n.room] ? n.room : '-'; (byRoom.get(k) || byRoom.set(k, []).get(k)).push(n); }
    for (const [rid, list] of byRoom) {
      const R = this.rooms[rid], cx = R ? R.cx : 0, cz = R ? R.cz : 0, lvl = R ? R.r.level ?? 0 : 0;
      const half = R ? Math.min(R.box[2] - R.box[0], R.box[3] - R.box[1]) / 2 : 1, rad = Math.min(0.7, half * 0.5);
      list.forEach((n, i) => {
        const a = (i / list.length) * Math.PI * 2 - Math.PI / 2, x = cx + rad * Math.cos(a), z = cz + rad * Math.sin(a), y = y0 + (n.id === 'coord' ? 0.25 : 0);
        pos[n.id] = { x, y, z, lvl };
        const el = document.createElement('div'); el.className = `zbd ${n.st} ${n.id === 'coord' ? 'co' : n.role === 'R' ? 'ro' : ''}`;
        el.dataset.act = 'zbopen'; if (n.id !== 'coord') el.dataset.dev = n.id; el.title = n.name;
        if (n.st !== 'ok') el.innerHTML = `<span>${esc(n.name)}</span>`; // problems are named; the coordinator is the big teal dot (its name on hover)
        this.lblLayer.appendChild(el); this.zbNodes.push({ el, x, y, z, lvl });
      });
    }
    for (const l of Z.links) {
      const A = pos[l.a], B = pos[l.b]; if (!A || !B || A.lvl !== B.lvl) continue;
      const a = new T.Vector3(A.x, A.y, A.z), b = new T.Vector3(B.x, B.y, B.z), d = a.distanceTo(b);
      const mid = a.clone().add(b).multiplyScalar(0.5); mid.y = Math.max(mid.y, WALL_H) + 0.35 + d * 0.15; // over the walls
      const pts = []; for (let i = 0; i <= 28; i++) { const t = i / 28, u = 1 - t; pts.push(new T.Vector3(u * u * a.x + 2 * u * t * mid.x + t * t * b.x, u * u * a.y + 2 * u * t * mid.y + t * t * b.y, u * u * a.z + 2 * u * t * mid.z + t * t * b.z)); }
      const geo = new T.BufferGeometry().setFromPoints(pts); // a curve over the walls (quadratic Bézier)
      const col = l.dead || l.lqi == null ? 0x94a3b8 : l.lqi >= 120 ? 0x34d399 : l.lqi >= l.min ? 0xfbbf24 : 0xf43f5e;
      const mat = l.dead ? new T.LineDashedMaterial({ color: col, dashSize: 0.12, gapSize: 0.1, transparent: true, opacity: 0.8 }) : new T.LineBasicMaterial({ color: col, transparent: true, opacity: 0.95 });
      const line = new T.Line(geo, mat); if (l.dead) line.computeLineDistances();
      line.renderOrder = 5; line.visible = false; this.scene.add(line); this.zbLines.push({ line, lvl: A.lvl });
    }
  }
  select(id) {
    this._dirty = true;
    this.sel = id;
    if (id) { const R = this.rooms[id]; this.goal.target.set(R.cx, 0, R.cz); this.goal.radius = (this.baseR || 27) * (R.r.zoom || 0.62); this.goal.phi = Math.min(this.goal.phi, 0.95); }
    else if (this._goFocus(false)) { /* closed: back to the card's room */ }
    else if (this.vmode === 'top') { this.goal.target.set(0, 0, 0); this.goal.radius = this._topR(); }
    else if (this.baseT) { this.goal.target.copy(this.baseT); this.goal.radius = this.baseR; } // fitted or a saved angle
    else { this.goal.target.set(0, 0, 0.5); this.goal.radius = this.baseR || 27; }
  }

  sync() {
    const c = this.card; const T = this.T; this._lblSync = (this._lblSync || 0) + 1; // labels' sizes are measured again after a sync
    // a light's rgb_color is sRGB (the colour you see); three.js works in linear light, so it is converted (read as linear, colours
    // came out washed out and too light)
    const srgb = rc => new T.Color().setRGB(rc[0] / 255, rc[1] / 255, rc[2] / 255, T.SRGBColorSpace);
    // a light's level, 0 (off) … 1 (full), from its brightness: 15 % at the lowest, so a light dimmed right down looks dim
    const lvlOf = id => { const st = c.s(id); if (st?.state !== 'on') return 0; const b = st.attributes.brightness; return b == null ? 1 : 0.15 + 0.85 * b / 255; };
    this.zbSet(this.mode === 'zigbee' ? c._zb3d?.() : null); // Zigbee mode: the devices and their links
    this._wxSync(c);
    if (this.exRing) { const st = c.s(this.exRing.cm.ring)?.state, was = this._ringSt; this._ringSt = st;
      if (st === 'on' && was === 'off') this._ringing(); }
    if (this.flows) for (const F of this.flows) { const st = c.s(F.entity), v = Number(st?.state); F.kw = !isFinite(v) ? 0 : /kw/i.test(st?.attributes?.unit_of_measurement || 'kW') ? v : v / 1000; if (F.invert) F.kw = -F.kw; }
    this.fanOn = Object.fromEntries((this.exFans || []).filter(F => F.entity).map(F => { const st = c.s(F.entity); const n = Number(st?.state); return [F.entity, st?.state === 'on' || (isFinite(n) && n > 20)]; }));
    for (const cv of this.exCov || []) { // `covers`: where each shutter / roof window is now
      const st = c.s(cv.entity); if (!st) continue; const pos = Number(st.attributes?.current_position), open = isFinite(pos) ? pos / 100 : st.state === 'open' || st.state === 'opening' ? 1 : 0;
      if (cv.kind === 'window') cv.O.to = open;
      else {
        const A = st.attributes || {}, O = cv.O;
        // Loxone: for half a second around a move it reports `closed` at 0 with no target (current_position_loxone_style -1): not real, skip it
        if (A.target_position === null && A.current_position_loxone_style === -1) continue;
        const rep = 1 - open, dir = st.state === 'closing' ? 1 : st.state === 'opening' ? -1 : 0, tp = Number(A.target_position);
        // moving: the shutter is estimated by time (about 7 % a second, as Loxone's reports show; learnt from the reports when they
        // come); stopped: it goes to the position it reports then
        // Some (Loxone) report their position about every second, others only where they start and stop: the speed is learnt from
        // both, and kept on this device for the next time
        const now = performance.now() / 1000, spdKey = 'sweet-home-cover-speed';
        if (!O.spd) { let m = {}; try { m = JSON.parse(localStorage.getItem(spdKey) || '{}'); } catch (e) {} O.spd = m[cv.entity] || (A.current_position_loxone_style != null ? 0.073 : 0.025); }
        const learn = v => { if (!(v > 0.004 && v < 0.3)) return; O.spd = O.spd * 0.4 + v * 0.6; try { const m = JSON.parse(localStorage.getItem(spdKey) || '{}'); m[cv.entity] = O.spd; localStorage.setItem(spdKey, JSON.stringify(m)); } catch (e) {} };
        if (dir && O.dir === dir && O.repT && Math.abs(rep - O.rep) > 0.01) learn(Math.abs(rep - O.rep) / Math.max(0.3, now - O.repT));
        if (!dir && O.dir && O.run && now - O.run.t > 2) learn(Math.abs(rep - O.run.rep) / (now - O.run.t)); // a whole run: from its start to its stop
        if (dir && O.dir !== dir) O.run = { t: now, rep: O.rep ?? rep };
        if (!dir) O.run = null;
        if (rep !== O.rep || dir !== O.dir) O.repT = now;
        if (!dir) O.tc = rep;
        else if (O.dir !== dir) O.tc = O.closed; // it starts from where it is shown
        else if (Math.abs(rep - O.tc) > 0.2) O.tc = rep; // far off the estimate: follow the report
        O.rep = rep; O.dir = dir; O.goal = isFinite(tp) && A.target_position !== null ? 1 - tp / 100 : dir > 0 ? 1 : 0;
      }
      this._dirty = true;
    }
    if (this.pvRoof?.pvEntity) { // `pv_entity` (roof): the PV power now, as a share of `pv_peak` (W or kW, as the sensor says)
      const st = c.s(this.pvRoof.pvEntity), v = Number(st?.state), kw = /kw/i.test(st?.attributes?.unit_of_measurement || '') ? v : v / 1000;
      const peak = this.pvRoof.pvPeak ? (this.pvRoof.pvPeak > 100 ? this.pvRoof.pvPeak / 1000 : this.pvRoof.pvPeak) : 8;
      const lv = isFinite(kw) ? clamp(kw / peak, 0, 1) : 0; if (Math.abs(lv - (this.pvLevel || 0)) > 0.01) { this.pvLevel = lv; this._dirty = true; }
      const today = this.pvRoof.pvToday ? Number(c.s(this.pvRoof.pvToday)?.state) : NaN;
      this.pvText = isFinite(kw) ? `<b>${kw < 10 ? kw.toFixed(2) : kw.toFixed(1)} kW</b>${isFinite(today) ? `<span>heute ${today.toFixed(1)} kWh</span>` : ''}` : '';
    }
    for (const id in this.rooms) {
      const R = this.rooms[id]; const r = R.r;
      R.motion = c.roomMotion(r) ? 1 : 0;
      { // the room's glow takes the colour of its ceiling / hanging lights that are on and report one (rgb_color), weighted by
        // brightness and mixed in linear light; when none does (on / off or dimmable-only lights), it keeps the usual warm glow
        let w = 0, cr = 0, cg = 0, cb = 0;
        for (const l of r.lights || []) {
          if (!['center', 'pendant'].includes(r.lightFx?.[l] || 'center')) continue;
          const st = c.s(l), rc = st?.state === 'on' && st.attributes.rgb_color; if (!rc) continue;
          const b = st.attributes.brightness, k = b != null ? Math.max(1, b) / 255 : 1, lc = srgb(rc); w += k; cr += k * lc.r; cg += k * lc.g; cb += k * lc.b;
        }
        R.tkT = w ? 1 : 0; if (w) R.tintT.setRGB(cr / w, cg / w, cb / w);
      }
      if (r.lightFx) {
        const onOf = type => (r.lights || []).filter(l => (r.lightFx[l] || 'center') === type && c.v(l) === 'on');
        const level = id => lvlOf(id) || 1;
        const colOf = (id, dflt) => { const rc = c.s(id)?.attributes.rgb_color; return rc?.length === 3 ? srgb(rc) : new T.Color(dflt); };
        const cen = onOf('center'), str = onOf('strip'), tv = onOf('tv'), spots = onOf('spots'), pend = onOf('pendant');
        R.spotT = spots.length ? level(spots[0]) : 0;
        R.litT = cen.length ? Math.max(...cen.map(lvlOf)) : 0; // the brightest ceiling light sets the room's glow
        R.stripT = str.length ? level(str[0]) : 0; if (str.length) R.stripCol.copy(colOf(str[0], 0xffb86b));
        R.tvT = tv.length ? Math.max(...tv.map(level)) : 0;
        if (tv.length) { let w = 0; const m = new T.Color(0, 0, 0); for (const id of tv) { const k = level(id); w += k; m.add(colOf(id, 0x7dd3fc).multiplyScalar(k)); } R.tvCol.copy(m.multiplyScalar(1 / w)); } // every TV light, mixed by level (was the first one only)
        R.anyLit = cen.length + str.length + tv.length + spots.length + pend.length > 0 ? 1 : 0;
        for (const S of R.pd || []) { S.T = c.v(S.id) === 'on' ? level(S.id) : 0; if (S.T) S.col.copy(colOf(S.id, 0xffc27a)); } // hanging lights
        for (const S of R.spotSets || []) S.T = c.v(S.id) === 'on' ? level(S.id) : 0; // each light's own spots / strip
        for (const S of R.strips || []) { S.T = c.v(S.id) === 'on' ? level(S.id) : 0; if (S.T) S.col.copy(colOf(S.id, 0xffb86b)); }
      } else { R.litT = c.roomLit(r) ? Math.max(0.15, ...(r.lights || []).map(lvlOf)) : 0; R.anyLit = R.litT ? 1 : 0; }
      if (R.cl) { // each ceiling light lights its own lamp at its own level, in its own colour when it reports one
        R.litT = 0;
        for (const L of R.cl) { const st = c.s(L.id), rc = st?.state === 'on' && st.attributes.rgb_color; L.t = lvlOf(L.id); L.ckT = rc ? 1 : 0; if (rc) L.colT.copy(srgb(rc)); }
      }
      R.temp = r.temp ? c.n(r.temp) : null;
      const el = this.lbls[id]; const t = R.temp, h = r.hum ? c.n(r.hum) : null;
      const ac = r.climate && c.climOn(r.climate), acm = ac ? acMode(c.s(r.climate)) : '';
      // plugs in use: a charger drawing power → charging; any other plug that is on (and drawing power, when it has a sensor) → its own icon
      const plugOn = (r.plugs || []).filter(p => c.v(p.id) === 'on');
      const chg = plugOn.some(p => plugCharger(p) && (c.n(p.power) ?? 0) > 1.5);
      const pIcs = [...new Set(plugOn.filter(p => !plugCharger(p) && (!p.power || (c.n(p.power) ?? 0) > 1.5)).map(p => plugIcon(c, p)))].slice(0, 2).join(',');
      const lk = (r.locks || []).map(l => c.v(l)); const unl = lk.includes('unlocked'), lkd = lk.length && lk.every(s => s === 'locked');
      const dOpen = (r.doors || []).some(d => c.v(d) === 'on');
      // phones: a room with no temperature keeps its label only while something picked in `phone_badges` is on
      const pb = MODEL.phoneBadges || [];
      const keep = pb.includes('always') || [['lights', R.anyLit], ['motion', R.motion], ['climate', ac], ['doors', dOpen], ['unlocked', unl], ['charging', chg], ['plugs', pIcs], ['locked', lkd]].some(([k, on]) => on && pb.includes(k));
      const sig = [t, h, R.anyLit, R.motion, acm, chg, pIcs, unl, lkd, dOpen, keep, this.mode, this.sel === id].join('|');
      if (el._sig !== sig) {
        el._sig = sig;
        el.className = `lbl ${R.anyLit ? 'lit' : ''} ${R.motion ? 'mo' : ''} ${this.sel === id ? 'sel' : ''} ${t == null ? 'nodata' : ''} ${keep ? 'keep' : ''}`;
        el.innerHTML = `<b>${esc(r.name)}</b>${t != null ? `<span class="t" style="color:${rgb(tempRGB(t))}">${t.toFixed(1)}°</span>` : ''}${h != null ? `<span class="h">${Math.round(h)}%</span>` : ''}
          <span class="ics">${R.anyLit ? '<ha-icon icon="mdi:lightbulb-on"></ha-icon>' : ''}${ac ? acIcon(c.s(r.climate)) : ''}${R.motion ? '<ha-icon class="mo" icon="mdi:motion-sensor"></ha-icon>' : ''}${chg ? '<ha-icon class="chg" icon="mdi:battery-charging"></ha-icon>' : ''}${pIcs ? pIcs.split(',').map(i => `<ha-icon class="lplug" icon="${i}"></ha-icon>`).join('') : ''}${unl ? '<ha-icon class="unl" icon="mdi:lock-open-variant"></ha-icon>' : lkd ? '<ha-icon class="lkd" icon="mdi:lock"></ha-icon>' : ''}${dOpen ? '<ha-icon class="unl" icon="mdi:door-open"></ha-icon>' : ''}</span>`;
      }
    }
    for (const B of this.badges || []) {
      const v = c.v(B.b.lock); B.t = v === 'locked' ? 1 : v === 'unlocked' ? 2 : 0;
      if (B.el) {
        const nm = B.b.name || c.s(B.b.lock)?.attributes.friendly_name || B.b.lock, sig = `${nm}|${B.t}|${c._editing ? 1 : 0}`;
        if (B.el._sig !== sig) {
          B.el._sig = sig; B.el.className = `blbl ${B.t === 2 ? 'unl' : B.t === 1 ? 'lkd' : 'na'}`;
          B.el.innerHTML = `${ic(B.t === 2 ? 'mdi:lock-open-variant' : 'mdi:lock')}<span>${esc(nm)}</span>${c._editing && c._hass?.user?.is_admin ? `<button class="edit-only" data-act="rnbadge" data-i="${B.b.i}" title="${tr('Rename')}" aria-label="${tr('Rename')}">${ic('mdi:pencil-outline')}</button>` : ''}`;
        }
      }
    }
    // phones on chargers: 0 = plug off, 1 = plug on (idle), 2 = charging
    for (const P of this.chargers || []) P.t = !P.plug || c.v(P.plug) !== 'on' ? 0 : !P.power || !c.s(P.power) ? 2 : (c.n(P.power) ?? 0) > P.min ? 2 : 1; // no power reading: plug on = charging
    this.lockT = (this.badges || []).map(B => B.t).join(); this.phoneT = (this.chargers || []).map(P => P.t).join();
    for (const D of this.doors) D.openT = ['on', 'open', 'opening'].includes(c.v(D.d.id)) ? 1 : 0; // a contact sensor, or a gate's cover
    for (const A of this.acs) {
      const st = c.s(A.ent); A.onT = A.ent && c.climOn(A.ent) ? 1 : 0;
      const am = acMode(st), col = am === 'heat' ? 0xfb923c : am === 'dry' ? 0xfde68a : am === 'fan_only' ? 0xe0e7ff : am === 'auto' || am === 'heat_cool' ? 0x6ee7b7 : 0x93c5fd;
      A.pts.material.color.setHex(col); A.unit.material.emissive.setHex(col);
    }
    // washing machines turn their drum while they run (a plug that draws power, a status that is not idle); showers steam
    const runs = id => { const v = String(c.v(id) ?? '').toLowerCase(), n = c.n(id); return id.startsWith('sensor.') && n != null ? n > 5 : ['on', 'running', 'washing', 'wash', 'rinse', 'rinsing', 'spin', 'spinning', 'drying', 'heat', 'heating', 'active'].includes(v); };
    for (const W of this.washers || []) W.on = W.entity && runs(W.entity) ? 1 : 0;
    for (const S of this.steams || []) { const n = c.n(S.entity); S.t = S.entity.startsWith('sensor.') ? (n != null && n > 70 ? 1 : 0) : S.entity.startsWith('water_heater.') ? (['off', 'idle'].includes(c.v(S.entity)) || BAD.includes(c.v(S.entity) ?? '') ? 0 : 1) : runs(S.entity) ? 1 : 0; }
    for (const tv of this.tvs || []) {
      const st = c.s(tv.entity || E.media.tv);
      tv.on = st?.state === 'playing' ? 1 : 0;
      // the screen shows a picture while the TV is on (not off / standby / unavailable)
      tv.vis = st && !['off', 'standby', 'unavailable', 'unknown'].includes(st.state) ? 1 : 0;
      this._tvPicture(tv, tv.vis ? st.attributes.entity_picture : null);
    }
    // lamps glow in their light's colour and brightness, fans turn at their speed, device dots light up
    for (const L of this.lamps || []) {
      const st = c.s(L.entity), on = st?.state === 'on';
      L.t = on ? lvlOf(L.entity) : 0;
      const rc = st?.attributes.rgb_color; if (rc?.length === 3) L.col.copy(srgb(rc)); else L.col.setRGB(1, 0.76, 0.48);
    }
    // blinds: how far down (0 open … 1 closed); robot vacuums: what they are doing
    // curtains: how far across (0.15 drawn back … 1 closed)
    for (const B of this.blinds || []) { const st = c.s(B.entity); if (!st) continue; const p = st.attributes.current_position, lo = B.curtain ? 0.15 : 0.04; B.t = Math.max(lo, p != null ? 1 - p / 100 : st.state === 'closed' ? 1 : st.state === 'closing' ? 0.6 : lo); }
    for (const V of this.vacuums || []) V.st = c.v(V.entity) || 'docked';
    for (const K of this.cars || []) { K.t = c.carParked(K.entity, K.state) ? 1 : 0; if (K.c == null) { K.c = K.t; K.g.visible = !!K.t; } }
    for (const S of this.sprinklers || []) S.onT = S.entity && ['on', 'open', 'opening'].includes(c.v(S.entity)) ? 1 : 0;
    for (const F of this.fans || []) { const st = c.s(F.entity); F.on = st?.state === 'on' ? 1 : 0; F.sp = F.on ? 0.5 + 1.5 * ((st.attributes.percentage ?? 60) / 100) : 0; }
    for (const P of this.markers || []) { const v = c.v(P.entity); P.t = BAD.includes(v ?? '') ? -1 : c.on(P.entity) || (P.entity.startsWith('climate.') && c.climOn(P.entity)) ? 1 : 0; }
    const ids0 = P => P.f.entities[0];
    // furniture badges: a dot; the entity's icon while it is on, its room is open or the pointer is over it
    for (const P of this.fpieces || []) {
      if (!P.el) continue;
      const car = P.f.type === 'car', parked = car && c.carParked(ids0(P), P.f.parked_state);
      const ids = P.f.entities, act = car ? parked : ids.some(id => c.on(id) || (id.startsWith('climate.') && c.climOn(id))), na = ids.every(id => BAD.includes(c.v(id) ?? ''));
      const big = act || this.sel === P.f.room || this.hoverF === P.idx;
      const st = c.s(ids[0]), icon = P.f.icon || (car ? (parked ? 'mdi:car' : 'mdi:car-off') : st ? st.attributes.icon || domIcon(ids[0].split('.')[0], st.state, st.attributes) : furnIcon(P.f));
      const sig = [act, na, big, icon].join('|');
      if (P.el._sig !== sig) { P.el._sig = sig; P.el.className = `fb ${act ? 'on' : ''} ${na ? 'na' : ''} ${big ? 'big' : ''}`; P.el.innerHTML = big ? ic(icon) : ''; }
    }
    this.tvOn = (this.tvs || []).some(tv => tv.on) ? 1 : 0;
    for (const s of this.stairDots) s.on = c.v(s.id) === 'on';
    // day / night from sun
    const el = c.s(E.sun)?.attributes.elevation; const day = el == null ? 0.6 : clamp((el + 6) / 24, 0, 1);
    this.day = day;
    const dv = day.toFixed(2); if (this._dayV !== dv) { this._dayV = dv; this.vp.style.setProperty('--day', dv); }
    // battery: HA pushes state changes all the time; redraw only when something the scene shows changed
    const sg = [Object.values(this.rooms).map(R => [R.litT, R.stripT || 0, R.spotT || 0, R.tvT || 0, R.stripCol ? R.stripCol.getHex() : 0, R.tvCol ? R.tvCol.getHex() : 0, R.motion, R.anyLit, R.temp]),
      this.lockT, this.phoneT, this.doors.map(D => D.openT), (this.lamps || []).map(L => [L.t, L.col.getHex()]), (this.fans || []).map(F => F.sp), (this.markers || []).map(P => P.t), (this.blinds || []).map(B => B.t), (this.vacuums || []).map(V => V.st), (this.cars || []).map(K => K.t), (this.sprinklers || []).map(S => S.onT), (this.washers || []).map(W => W.on), (this.steams || []).map(S => S.t), this.hoverF, this.acs.map(A => [A.onT, A.pts.material.color.getHex()]), this.tvOn, (this.tvs || []).map(tv => [tv.vis, tv.pic]), this.stairDots.map(x => x.on), dv, this.mode, this.sel].join();
    if (sg !== this._syncSig) { this._syncSig = sg; this._dirty = true; }
  }

  _resize() {
    this._dirty = true; if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
    const w = this.vp.clientWidth, h = this.vp.clientHeight; if (!w || !h) return;
    // speed: a large view (a PC's big window, a high-resolution screen) draws at most ~2.4 million pixels per frame
    const pr = Math.max(1, Math.min(this._prMax || 1, Math.sqrt(2.4e6 / (w * h))));
    if (Math.abs(this.renderer.getPixelRatio() - pr) > 0.01) this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false); this.cam.aspect = w / h;
    const a = w / h;
    this.cam.fov = a < 0.75 ? 46 : 38; this.cam.updateProjectionMatrix();
    const tv = Math.tan(this.cam.fov * Math.PI / 360), th = tv * a;
    const portrait = a < 0.9;
    const hw = PLAN_W / 2 + 1.1, hd = PLAN_D / 2 + 1.6, big = Math.max(PLAN_W, PLAN_D);
    const nb = portrait ? clamp(Math.max(hw / th, hd / tv) * 0.95, 8, SPAN * 4) : clamp(Math.max(big * 0.73 / th, big * 0.6 / tv) * 0.88, 8, SPAN * 4);
    const ang = this.fitView ? this._fitAngle(portrait ? -0.2 : -0.55) : { theta: portrait ? -0.2 : -0.55, phi: 0.92 }, nt = ang.theta;
    const first = this.defTheta === undefined, top = this.vmode === 'top', oldPhi = this.homePhi ?? 0.92;
    this.homePhi = ang.phi; const A = this._startA();
    if (top) {
      // keep the floor plan framed while the user hasn't moved the camera away from it
      if (!this.sel && (first || (Math.abs(this.goal.phi - 0.08) < 0.01 && (Math.abs(this.goal.theta) < 0.01 || Math.abs(this.goal.theta + Math.PI / 2) < 0.01)))) Object.assign(this.goal, { phi: 0.08, theta: this._topTheta(), radius: this._topR() });
    } else if (A) { /* a saved 3D angle: below */
    } else if (first) {
      Object.assign(this.goal, { phi: ang.phi, theta: nt, radius: nb });
    } else {
      if (!this.sel && Math.abs(this.goal.theta - this.defTheta) < 0.01 && Math.abs(this.goal.phi - oldPhi) < 0.01) { this.goal.theta = nt; this.goal.phi = ang.phi; }
      if (!this.fitView && !this.sel && Math.abs(this.goal.radius - (this.baseR || 27)) < 0.5) this.goal.radius = nb;
    }
    if (A) { // a saved 3D angle: the angled view's home, kept while the user hasn't moved away from it
      const h = this._homeA(A), g = this.goal;
      const atHome = first || (!this.sel && Math.abs(g.theta - this.defTheta) < 0.01 && Math.abs(g.phi - oldPhi) < 0.01 && Math.abs(g.radius - (this.baseR || 27)) < 0.5);
      this.defTheta = A.theta; this.homePhi = A.phi; this.baseR = h.radius; this.baseT = h.target;
      if (!top && atHome) { Object.assign(g, { theta: A.theta, phi: A.phi, radius: h.radius }); g.target.copy(h.target); }
      if (first) { Object.assign(this.orbit, { theta: g.theta, phi: g.phi, radius: g.radius }); this.orbit.target.copy(g.target); }
      if (!this.sel) this._goFocus(first);
      return;
    }
    if (!this.fitView) { // as before: the whole plan, at a distance from its size
      if (first) Object.assign(this.orbit, { theta: this.goal.theta, phi: this.goal.phi, radius: this.goal.radius });
      this.defTheta = nt; this.baseR = nb; this.baseT = null;
      if (!this.sel) this._goFocus(first);
      return;
    }
    // fit_view: the angled view's home is the shown floor fitted to the window (see _fit), kept while the user hasn't moved away from it
    const atHome = first || (!this.sel && Math.abs(this.goal.radius - (this.baseR || 27)) < 0.5 && (!this.baseT || this.goal.target.distanceTo(this.baseT) < 0.3));
    const f = this._fit(top ? this.goal.theta : (atHome ? nt : this.goal.theta), ang.phi);
    this.baseR = f ? f.radius : nb; this.baseT = f ? f.target : null;
    if (!top && atHome) { this.goal.radius = this.baseR; if (this.baseT) this.goal.target.copy(this.baseT); }
    if (first) { Object.assign(this.orbit, { theta: this.goal.theta, phi: this.goal.phi, radius: this.goal.radius }); this.orbit.target.copy(this.goal.target); }
    this.defTheta = nt;
    if (!this.sel) this._goFocus(first); // a card zoomed on one room keeps it framed when its size changes
  }

  _frame(dt) {
    const T = this.T; const now = performance.now(); const tt = now / 1000;
    const k = 1 - Math.exp(-dt * 6);
    if (this.spin && now - this.lastInput > 2500) this.goal.theta += dt * 0.12;
    const o = this.orbit, g = this.goal;
    let mv = Math.abs(g.theta - o.theta) + Math.abs(g.phi - o.phi) + Math.abs(g.radius - o.radius) * 0.05 + o.target.distanceTo(g.target) * 0.05;
    let anim = false;
    o.theta += (g.theta - o.theta) * k; o.phi += (g.phi - o.phi) * k; o.radius += (g.radius - o.radius) * k; o.target.lerp(g.target, k);
    const sp = Math.sin(o.phi);
    this.cam.position.set(o.target.x + o.radius * sp * Math.sin(o.theta), o.target.y + o.radius * Math.cos(o.phi), o.target.z + o.radius * sp * Math.cos(o.theta));
    this.cam.lookAt(o.target);
    mv += this._fadeWalls(k);
    mv += this._extFrame(dt);
    if (this._wxFrame(dt)) anim = true;
    this._tagsFrame();
    for (const F of this.exFans || []) if (F.entity && this.fanOn?.[F.entity]) { F.fan.rotation.z -= dt * 9; anim = true; }

    const day = this.day ?? 0.6;
    this.hemi.intensity = 1.05 + 0.5 * day;
    this.sun.intensity = 1.1 + 1.6 * day;
    this.sun.color.setRGB(0.65 + 0.35 * day, 0.72 + 0.26 * day, 1.0 - 0.12 * day);
    this.renderer.toneMappingExposure = 0.95 + 0.15 * day;
    this._wxLight(dt);
    if (this._skyFrame(dt)) anim = true;

    const warm = new T.Color(0xffb86b), lampWarm = new T.Color(0xffc27a);
    const cdiff = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
    for (const id in this.rooms) {
      const R = this.rooms[id];
      mv += Math.abs(R.litT - R.lit) + Math.abs((R.stripT || 0) - (R.stripL || 0)) + Math.abs((R.spotT || 0) - (R.spotL || 0)) + Math.abs((R.tvT || 0) - (R.tvL || 0));
      for (const L of R.cl || []) mv += Math.abs(L.t - L.l) + Math.abs(L.ckT - L.ck) + cdiff(L.col, L.colT);
      for (const S of [...(R.spotSets || []), ...(R.strips || []), ...(R.pd || [])]) mv += Math.abs(S.T - S.L);
      // colours still fading keep the view drawing at full speed until they arrive (else the fade runs at the idle 2 fps)
      for (const S of R.strips || []) mv += cdiff(S.lineMat.color, S.col);
      for (const S of R.pd || []) mv += cdiff(S.bulbMat.emissive, S.col);
      if (R.strip) mv += cdiff(R.strip.lineMat.color, R.stripCol);
      mv += Math.abs(R.tkT - R.tk) + cdiff(R.tint, R.tintT);
      R.lit += (R.litT - R.lit) * Math.min(1, dt * 4);
      R.tk += (R.tkT - R.tk) * Math.min(1, dt * 5); R.tint.lerp(R.tintT, Math.min(1, dt * 5));
      const sel = this.sel === id, hov = this.hover === id;
      mv += Math.abs((sel ? 1 : hov ? 0.5 : 0) - R.hl);
      if (R.hl > 0.01 || R.motion) anim = true; // pulsing outline / motion ring
      R.hl += ((sel ? 1 : hov ? 0.5 : 0) - R.hl) * Math.min(1, dt * 8);
      // floor tint by mode
      let target, emis, ei = 0;
      if (this.mode === 'climate') {
        const c = tempRGB(R.temp); target = R.temp == null ? new T.Color(0.45, 0.48, 0.55) : new T.Color(c[0] / 255, c[1] / 255, c[2] / 255);
        emis = target; ei = R.temp == null ? 0 : 0.35;
      } else if (this.mode === 'zigbee') { // rooms with an offline Zigbee device in red, a weak one in amber
        const zs = this.zbRooms?.[id];
        target = zs === 'off' ? new T.Color(0.95, 0.45, 0.5) : zs === 'weak' ? new T.Color(0.98, 0.8, 0.45) : new T.Color(0.5, 0.55, 0.62);
        emis = new T.Color(zs === 'off' ? 0xf43f5e : 0xfbbf24); ei = zs ? 0.25 : 0;
      } else if (this.mode === 'presence') {
        target = R.motion ? new T.Color(0.4, 0.95, 0.85) : new T.Color(0.5, 0.55, 0.62); emis = new T.Color(0x14b8a6); ei = R.motion ? 0.35 + 0.2 * Math.sin(tt * 4) : 0;
      } else {
        const clLit = Math.min(1, (R.cl || []).reduce((a, L) => a + L.l, 0) + (R.pd || []).reduce((a, S) => a + S.L * 0.6, 0)), stL = R.strips ? Math.min(1, R.strips.reduce((a, S) => a + S.L, 0)) : 0;
        target = new T.Color(1, 1, 1); emis = warm; ei = (R.lit + clLit) * 0.22 + ((R.stripL || 0) + stL) * 0.06;
        if (R.tk > 0.001 && !R.r.outdoor) { // lit by coloured lights: the floor takes their colour, more the brighter the room is lit
          // (a lawn or paving keeps its own colour: only the lights' pools colour it)
          const lv = Math.min(1, R.lit + clLit);
          target.lerp(new T.Color(0.7, 0.7, 0.7).lerp(R.tint, 0.9 * lv), R.tk); emis = warm.clone().lerp(R.tint, R.tk);
        }
      }
      mv += Math.abs(R.col.r - target.r) + Math.abs(R.col.g - target.g) + Math.abs(R.col.b - target.b);
      R.col.lerp(target, Math.min(1, dt * 5));
      for (const m of R.mats) { m.color.copy(R.col); m.emissive.copy(emis).multiplyScalar(ei + R.hl * 0.12); }
      const lightsMode = this.mode === 'lights' ? 1 : 0.55;
      R.pl.intensity = R.lit * 9 * lightsMode;
      R.lamp.material.emissive.copy(lampWarm).lerp(R.tint, R.tk); R.halo.material.color.copy(R.lamp.material.emissive); R.pl.color.copy(warm).lerp(R.tint, R.tk);
      R.lamp.material.emissiveIntensity = R.lit * 1.1;
      R.halo.material.opacity = R.lit * 0.5;
      R.pool.material.color.copy(R.lamp.material.emissive); R.pool.material.opacity = R.lit * 0.85 * lightsMode;
      if (R.strip) { // LED strip along the walls
        R.stripL += (R.stripT - R.stripL) * Math.min(1, dt * 4);
        R.strip.lineMat.color.lerp(R.stripCol, Math.min(1, dt * 5)); R.strip.pl.color.copy(R.strip.lineMat.color);
        for (const p of R.strip.planes) { p.material.color.copy(R.strip.lineMat.color); p.material.opacity = R.stripL * 0.4 * lightsMode; }
        for (const p of R.strip.washes) { p.material.color.copy(R.strip.lineMat.color); p.material.opacity = R.stripL * 0.5 * lightsMode; } // v1.21.12: was 0.75
        for (const p of R.strip.ribbons) { p.material.color.copy(R.strip.lineMat.color); p.material.opacity = R.stripL * 0.65 * lightsMode; } // v1.21.12: was 0.9
        R.strip.lineMat.opacity = Math.min(1, R.stripL * 1.4);
        R.strip.pl.intensity = R.stripL * 1.2 * lightsMode; // v1.20.0: faint tint only (was 5 — it painted the whole room)
      }
      if (R.spots) { // side lights (ceiling spots)
        R.spotL += (R.spotT - R.spotL) * Math.min(1, dt * 4);
        R.spots.discMat.emissiveIntensity = R.spotL * 3;
        R.spots.poolMat.opacity = R.spotL * 0.55 * lightsMode;
        R.spots.beamMat.opacity = R.spotL * 0.07 * lightsMode;
        R.spots.pl.intensity = R.spotL * 7 * lightsMode;
      }
      for (const L of R.cl || []) { // one lamp per ceiling light (a room with two or more)
        L.l += (L.t - L.l) * Math.min(1, dt * 4); L.ck += (L.ckT - L.ck) * Math.min(1, dt * 5); L.col.lerp(L.colT, Math.min(1, dt * 5));
        L.lamp.material.emissive.copy(lampWarm).lerp(L.col, L.ck); L.halo.material.color.copy(L.lamp.material.emissive); L.pl.color.copy(warm).lerp(L.col, L.ck);
        L.pool.material.color.copy(L.lamp.material.emissive); L.pool.material.opacity = L.l * 0.9 * lightsMode;
        if (L.beam) { L.beam.material.color.copy(L.lamp.material.emissive); L.beam.material.opacity = L.l * 0.55 * lightsMode; }
        L.pl.intensity = L.l * 3.2 * lightsMode / Math.sqrt(R.cl.length); L.lamp.material.emissiveIntensity = L.l * 1.1; L.halo.material.opacity = L.l * 0.5;
      }
      for (const S of R.strips || []) { // one strip per LED-strip light, each in its own colour
        S.L += (S.T - S.L) * Math.min(1, dt * 4);
        S.lineMat.color.lerp(S.col, Math.min(1, dt * 5)); S.pl.color.copy(S.lineMat.color);
        for (const p of S.planes) { p.material.color.copy(S.lineMat.color); p.material.opacity = S.L * 0.4 * lightsMode; }
        for (const p of S.washes) { p.material.color.copy(S.lineMat.color); p.material.opacity = S.L * 0.5 * lightsMode; }
        for (const p of S.ribbons) { p.material.color.copy(S.lineMat.color); p.material.opacity = S.L * 0.65 * lightsMode; }
        S.lineMat.opacity = Math.min(1, S.L * 1.4); S.pl.intensity = S.L * 1.2 * lightsMode;
      }
      for (const S of R.pd || []) { // hanging lights: the bulb, the lit inside of the shade, the cone under it, the pool on the floor
        S.L += (S.T - S.L) * Math.min(1, dt * 4);
        S.bulbMat.emissive.lerp(S.col, Math.min(1, dt * 5)); S.inner.emissive.copy(S.bulbMat.emissive); S.pl.color.copy(S.bulbMat.emissive);
        S.beamMat.color.copy(S.bulbMat.emissive); S.poolMat.color.copy(S.bulbMat.emissive);
        S.bulbMat.emissiveIntensity = S.L * 3.2; S.inner.emissiveIntensity = S.L * 1.4;
        S.beamMat.opacity = S.L * 0.09 * lightsMode; S.poolMat.opacity = S.L * 0.6 * lightsMode; S.pl.intensity = S.L * 8 * lightsMode;
      }
      for (const S of R.spotSets || []) { // one set of spots per spots light
        S.L += (S.T - S.L) * Math.min(1, dt * 4);
        S.discMat.emissiveIntensity = S.L * 3; S.poolMat.opacity = S.L * 0.55 * lightsMode; S.beamMat.opacity = S.L * 0.07 * lightsMode; S.pl.intensity = S.L * 7 * lightsMode;
      }
      if (R.tv) { // TV backlight
        R.tvL += (R.tvT - R.tvL) * Math.min(1, dt * 4);
        R.tv.plane.material.color.lerp(R.tvCol, Math.min(1, dt * 5)); R.tv.pl.color.copy(R.tv.plane.material.color);
        R.tv.plane.material.opacity = R.tvL; R.tv.sm.color.copy(R.tv.plane.material.color); R.tv.sm.opacity = Math.min(1, R.tvL * 1.4);
        R.tv.pl.intensity = R.tvL * 9 * lightsMode;
      }
      R.outline.material.opacity = R.hl * (0.6 + 0.4 * Math.sin(tt * 3));
      const showRing = R.motion && (this.mode !== 'lights' || true);
      const ph = (tt * 0.8) % 1;
      R.ring.material.opacity = showRing ? (1 - ph) * 0.8 : 0;
      R.ring.scale.setScalar(showRing ? 1 + ph * 2.5 : 1);
    }
    const flash = this.card?._config?.door_flash !== false;
    for (const D of this.doors) {
      const dd = Math.abs((D.openT || 0) - D.a); mv += dd; if (D.openT && flash) anim = true; // the pulse keeps drawing; with no pulse an open door that has settled needs no frames
      if (dd > 0.0005) this.renderer.shadowMap.needsUpdate = true; // a moving door changes its shadow
      D.a += ((D.openT || 0) - D.a) * Math.min(1, dt * 4);
      if (D.roll) D.roll.roll(D.a); else D.pivot.rotation.y = D.a * D.ang;
      D.mat.emissiveIntensity = flash ? D.a * (0.4 + 0.3 * Math.sin(tt * 5)) : 0; // an open door pulses red (`door_flash: false`: no pulse)
    }
    for (const A of this.acs) {
      mv += Math.abs(A.onT - A.on); if (A.on > 0.01) anim = true;
      A.on += (A.onT - A.on) * Math.min(1, dt * 3);
      A.unit.material.emissiveIntensity = A.on * 0.6;
      A.pts.material.opacity = A.on * 0.85;
      if (A.on > 0.01) {
        const p = A.pts.geometry.attributes.position.array;
        for (let i = 0; i < A.life.length; i++) {
          A.life[i] += dt * 0.45; if (A.life[i] > 1) A.life[i] -= 1;
          const l = A.life[i]; const spread = (((i * 7919) % 100) / 100 - 0.5) * 0.8;
          const dist = 0.2 + l * (A.cas ? 1.6 : 2.6);
          const [ddx, ddz] = A.cas ? [[1, 0], [-1, 0], [0, 1], [0, -1]][i % 4] : [A.dx, A.dz]; // a ceiling cassette blows out on its four sides
          p[i * 3] = A.cx + ddx * dist + (ddz ? spread * (1 + l) : 0);
          p[i * 3 + 1] = A.y - l * Math.min(0.9, A.y - 0.1) + Math.sin(l * 6 + i) * 0.05;
          p[i * 3 + 2] = A.cz + ddz * dist + (ddx ? spread * (1 + l) : 0);
        }
        A.pts.geometry.attributes.position.needsUpdate = true;
      }
    }
    for (const B of this.badges || []) {
      const unl = B.t === 2; B.m.material.emissive.setHex(unl ? 0xfb7185 : 0x34d399);
      B.m.material.emissiveIntensity = (unl ? 0.7 + 0.5 * Math.sin(tt * 5) : B.t === 1 ? 0.8 : 0) * 1.6;
      if (unl) anim = true;
    }
    for (const P of this.chargers || []) {
      for (const q of P.parts) q.visible = P.t === 2; // the phone is there only while it is plugged in and charging
      const pt = P.t === 2 ? 1.1 + 0.6 * Math.sin(tt * 2.5) : 0;
      P.m.material.emissiveIntensity += (pt - P.m.material.emissiveIntensity) * Math.min(1, dt * 5);
      P.glow.material.opacity = Math.max(0, P.m.material.emissiveIntensity - 0.3) * 0.35;
      if (P.t === 2 || P.m.material.emissiveIntensity > 0.01) anim = true;
    }
    for (const tv of this.tvs || []) {
      const t = tv.on ? 0.9 + 0.25 * Math.sin(tt * 7) * Math.sin(tt * 2.3) : 0; tv.m.material.emissiveIntensity += (t - tv.m.material.emissiveIntensity) * Math.min(1, dt * 6);
      if (tv.on || tv.m.material.emissiveIntensity > 0.01) anim = true;
      if (tv.scr) { // the picture fades in / out with the TV
        const o = tv.scr.opacity, d = tv.vis - o;
        if (Math.abs(d) > 0.005) { tv.scr.opacity = o + d * Math.min(1, dt * 4); anim = true; } else tv.scr.opacity = tv.vis;
        tv.sp.visible = tv.scr.opacity > 0.01;
      }
    }
    for (const L of this.lamps || []) {
      const d = L.t - L.m.material.emissiveIntensity / 1.6; mv += Math.abs(d);
      L.m.material.emissiveIntensity += d * 1.6 * Math.min(1, dt * 5);
      L.m.material.emissive.lerp(L.col, Math.min(1, dt * 5)); L.glow.material.color.copy(L.m.material.emissive);
      L.glow.material.opacity = (L.m.material.emissiveIntensity / 1.6) * 0.32 * (this.mode === 'lights' ? 1 : 0.55);
    }
    for (const F of this.fans || []) { if (F.sp) { F.g.rotation.y -= dt * F.sp * 6; anim = true; } }
    for (const W of this.washers || []) { W.sp += ((W.on ? 5 : 0) - W.sp) * Math.min(1, dt * 1.5); if (W.sp > 0.01) { W.drum.rotation.z -= dt * W.sp; anim = true; } }
    for (const S of this.steams || []) {
      S.a += (S.t - S.a) * Math.min(1, dt * 1.2); S.mat.opacity = S.a * 0.22; if (S.a < 0.01 && !S.t) continue; anim = true;
      S.puffs.forEach((m, k) => { const l = (tt * 0.25 + k / S.puffs.length) % 1; m.position.y = 0.4 + l * (S.H - 0.3); m.scale.setScalar(0.6 + l * 0.9); });
    }
    for (const K of this.cars || []) { // a car arriving drives into its bay from behind; one leaving drives off forwards
      if (K.c == null) { K.c = K.t; K.g.visible = !!K.t; K.slide = 0; } // the first state: no animation
      else if (K.t !== K.c) { K.c = K.t; K.slide = K.t ? 3.5 : 0; K.g.visible = true; }
      if (K.c && K.slide > 0.002) { K.slide += -K.slide * Math.min(1, dt * 2.5); anim = true; mv += 0.05; }
      else if (!K.c && K.g.visible) { K.slide += dt * 4; anim = true; mv += 0.05; if (K.slide > 3.5) K.g.visible = false; }
      const off = K.c ? K.slide : -K.slide; // + behind the car, − in front of it
      K.g.position.x = K.base[0] + K.dir[0] * off; K.g.position.z = K.base[1] + K.dir[1] * off;
    }
    for (const S of this.sprinklers || []) {
      S.on += (S.onT - S.on) * Math.min(1, dt * 3); S.pts.material.opacity = S.on * 0.85;
      if (S.on > 0.01) {
        anim = true; const p = S.pts.geometry.attributes.position.array;
        for (let i = 0; i < S.life.length; i++) {
          S.life[i] += dt * 0.7; if (S.life[i] > 1) { S.life[i] -= 1; S.ang[i] = Math.random() * Math.PI * 2; }
          const l = S.life[i], r = l * S.rad;
          p[i * 3] = S.cx + Math.cos(S.ang[i]) * r; p[i * 3 + 1] = 0.2 + Math.sin(l * Math.PI) * 0.7; p[i * 3 + 2] = S.cz + Math.sin(S.ang[i]) * r;
        }
        S.pts.geometry.attributes.position.needsUpdate = true;
      }
    }
    for (const B of this.blinds || []) { const d = B.t - B.c; if (Math.abs(d) > 0.002) { B.c += d * Math.min(1, dt * 3); if (B.curtain) for (const m of B.parts) m.scale.x = B.each * B.c; else B.m.scale.y = B.c; mv += Math.abs(d); } }
    for (const V of this.vacuums || []) {
      const p = V.g.position, cleaning = V.st === 'cleaning';
      if (cleaning) { // wander: a new random spot in the room each time it gets there
        if (!V.goal || Math.hypot(V.goal[0] - p.x, V.goal[1] - p.z) < 0.05) {
          const rs = ROOM[V.room]?.rects || [[0, 0, 1, 1]], q = rs[Math.floor(Math.random() * rs.length)];
          V.goal = this.w(q[0] + 0.3 + Math.random() * Math.max(0, q[2] - q[0] - 0.6), q[1] + 0.3 + Math.random() * Math.max(0, q[3] - q[1] - 0.6));
        }
      } else V.goal = V.st === 'returning' || Math.hypot(V.dock[0] - p.x, V.dock[1] - p.z) > 0.02 ? V.dock : null;
      if (V.goal) {
        const dx = V.goal[0] - p.x, dz = V.goal[1] - p.z, d = Math.hypot(dx, dz), step = Math.min(d, dt * 0.45);
        if (d > 0.001) { p.x += dx / d * step; p.z += dz / d * step; V.g.rotation.y = Math.atan2(dx, dz); anim = true; } // a looping effect (30 fps), not full speed
      }
      V.led.material.emissive.setHex(cleaning ? 0x2dd4bf : V.st === 'error' ? 0xf43f5e : V.st === 'returning' ? 0xfbbf24 : 0x64748b);
      V.led.material.emissiveIntensity = cleaning ? 1 + 0.6 * Math.sin(tt * 4) : 0.5; if (cleaning) anim = true;
    }
    for (const P of this.markers || []) {
      const t = P.t === 1 ? 1.1 + 0.4 * Math.sin(tt * 3) : P.t === -1 ? 0 : 0.15;
      P.m.material.emissiveIntensity += (t - P.m.material.emissiveIntensity) * Math.min(1, dt * 5);
      P.glow.material.opacity = P.t === 1 ? 0.25 : 0; if (P.t === 1) anim = true;
    }
    if (this.tvOn || this.stairDots.some(s => s.on) || this.mode === 'presence') anim = true;
    if (this._xmasFrame(dt, tt)) anim = true; // Christmas: twinkling lights
    this._busy = mv > 0.002; this._anim = anim;
    for (const s of this.stairDots) { s.m.material.opacity = s.on ? 0.6 + 0.4 * Math.sin(tt * 6) : 0.12; s.m.scale.setScalar(s.on ? 1.6 : 1); }

    const zbOn = this.mode === 'zigbee';
    for (const L of this.zbLines || []) L.line.visible = zbOn && L.lvl === this.level; // Zigbee mode: the arcs
    this._rlUpdate();
    this.renderer.render(this.scene, this.cam);
    // labels
    const W = this.vp.clientWidth, H = this.vp.clientHeight; const v = new T.Vector3();
    for (const id in this.rooms) {
      const R = this.rooms[id]; const el = this.lbls[id];
      v.set(R.cx, R.r.labelY ?? 1.75, R.cz).project(this.cam);
      if (v.z > 1 || R.r.level !== this.level || (R.r.noLabel && this.sel !== id)) { el.style.display = 'none'; continue; } // `label: false`: only while selected
      el.style.display = '';
      const lx = (v.x + 1) / 2 * W, ly = (1 - v.y) / 2 * H; el._x = lx; el._y = ly;
      el.style.transform = `translate(-50%,-100%) translate(${lx.toFixed(1)}px,${ly.toFixed(1)}px)`;
    }
    if (this.card?._config?.label_fade !== true) { // `label_fade` off (the default): every label as it is
      if (this._lblDim) { this._lblDim = false; for (const id in this.lbls) this.lbls[id].classList.remove('dim'); }
    } else { // a label that overlaps one with more to say (selected, motion, lit, a bigger room; outdoor ones rank lower) fades back;
      // hovering it brings it up. Sizes are measured once per sync (reading them every frame would force layouts)
      this._lblDim = true;
      if (this._lblSz !== this._lblSync) { this._lblSz = this._lblSync; for (const id in this.lbls) { const el = this.lbls[id]; if (el.style.display !== 'none') { el._w = el.offsetWidth; el._h = el.offsetHeight; } } }
      const rank = id => { const el = this.lbls[id], R = this.rooms[id]; return (this.sel === id ? 1e6 : 0) + (el.classList.contains('mo') ? 1e4 : 0) + (el.classList.contains('lit') ? 1e3 : 0) + (R.r.outdoor ? -500 : 0) + Math.abs((R.box[2] - R.box[0]) * (R.box[3] - R.box[1])); };
      const shown = Object.keys(this.lbls).filter(id => this.rooms[id] && this.lbls[id].style.display !== 'none' && this.lbls[id]._w).sort((a, b) => rank(b) - rank(a)), kept = [];
      for (const id of shown) {
        const el = this.lbls[id], bx = [el._x - el._w / 2, el._y - el._h - 6, el._x + el._w / 2, el._y];
        const hit = kept.some(k => bx[0] < k[2] - 2 && bx[2] > k[0] + 2 && bx[1] < k[3] - 2 && bx[3] > k[1] + 2);
        el.classList.toggle('dim', hit); if (!hit) kept.push(bx);
      }
    }
    for (const N of this.zbNodes || []) { // Zigbee mode: the devices' dots
      v.set(N.x, N.y, N.z).project(this.cam);
      if (!zbOn || v.z > 1 || N.lvl !== this.level) { N.el.style.display = 'none'; continue; }
      N.el.style.display = '';
      N.el.style.transform = `translate(-50%,-50%) translate(${((v.x + 1) / 2 * W).toFixed(1)}px,${((1 - v.y) / 2 * H).toFixed(1)}px)`;
    }
    for (const B of this.badges || []) { // lock badge names, just above the badge
      if (!B.el) continue;
      v.set(B.x, B.b.y + 0.2, B.z).project(this.cam);
      if (v.z > 1 || (B.b.level ?? 0) !== this.level) { B.el.style.display = 'none'; continue; }
      B.el.style.display = '';
      B.el.style.transform = `translate(-50%,-100%) translate(${((v.x + 1) / 2 * W).toFixed(1)}px,${((1 - v.y) / 2 * H).toFixed(1)}px)`;
    }
    for (const P of this.fpieces || []) {
      if (!P.el) continue;
      if (P.dyn) v.set(P.dyn.position.x, P.y, P.dyn.position.z); else v.set(P.x, P.y, P.z);
      v.project(this.cam);
      if (v.z > 1 || (P.f.level ?? 0) !== this.level) { P.el.style.display = 'none'; continue; }
      P.el.style.display = '';
      P.el.style.transform = `translate(-50%,-50%) translate(${((v.x + 1) / 2 * W).toFixed(1)}px,${((1 - v.y) / 2 * H).toFixed(1)}px)`;
    }
  }
}
