import {
  ACESFilmicToneMapping, AdditiveBlending, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight, ExtrudeGeometry, Float32BufferAttribute,
  Group, HemisphereLight, LineBasicMaterial, LineLoop, MathUtils, Mesh, MeshStandardMaterial, Object3D, PCFShadowMap, PerspectiveCamera, PointLight, Points,
  PointsMaterial, Raycaster, RepeatWrapping, Scene, Shape, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
import type { Unit } from './api';
import { labelSpot } from './area-map';
import type { Sky } from './stage';

const SIZE = 10, THICK = 1.15;
type Light = { sun: number; sunPower: number; at: [number, number, number]; sky: number; ground: number; fill: number; stars: number; lamp: number };
/** One place at three times of day: evening to choose, night to research, morning for the answer. */
const LIGHT: Record<Sky, Light> = {
  dusk: { sun: 0xffb27a, sunPower: 4.4, at: [-8, 6, 6], sky: 0xc3d8e8, ground: 0xb07a5c, fill: 2.6, stars: 0.25, lamp: 0 },
  night: { sun: 0x8fb0ff, sunPower: 1.8, at: [5, 9, -4], sky: 0x31508f, ground: 0x0c1024, fill: 1.9, stars: 1, lamp: 1 },
  dawn: { sun: 0xfff0cc, sunPower: 3.6, at: [8, 7, 6], sky: 0xd5ebff, ground: 0xc09a68, fill: 1.9, stars: 0, lamp: 0 },
};
interface Tile { id: string; name: string; mesh: Mesh<ExtrudeGeometry, MeshStandardMaterial[]>; wait: number; spot: Vector3; room: number; ring: Vector2[]; lift: number }
interface Tag { el: HTMLElement; owner: Object3D; at: Vector3 }

/** Repeatable random numbers, so the same area always looks the same. */
function random(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
function paint(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement('canvas');
  el.width = w; el.height = h;
  draw(el.getContext('2d')!);
  const t = new CanvasTexture(el);
  t.colorSpace = SRGBColorSpace; t.wrapS = t.wrapT = RepeatWrapping; t.anisotropy = 8;
  return t;
}
/** Small farm plots. This is a drawing, not a picture of the real fields. */
function fields() {
  return paint(1024, 1024, (c) => {
    const r = random('fields'), hues = ['#86a854', '#92b15a', '#7da051', '#9db764', '#b5bd6c', '#789b4f', '#8cad57', '#a8b665'];
    c.fillStyle = '#7f9f4a'; c.fillRect(0, 0, 1024, 1024);
    const cut = (x: number, y: number, w: number, h: number, n: number) => {
      if (n === 0 || (n < 4 && r() < 0.12)) {
        c.fillStyle = hues[Math.floor(r() * hues.length)]!; c.fillRect(x, y, w - 1.5, h - 1.5);
        c.globalAlpha = 0.13; c.fillStyle = '#26401f';
        if (r() < 0.6) for (let i = 3; i < (w > h ? w : h); i += 5) { if (w > h) c.fillRect(x + i, y, 1.5, h - 2); else c.fillRect(x, y + i, w - 2, 1.5); }
        c.globalAlpha = 1; return;
      }
      const k = 0.35 + r() * 0.3;
      if (w > h) { cut(x, y, w * k, h, n - 1); cut(x + w * k, y, w * (1 - k), h, n - 1); } else { cut(x, y, w, h * k, n - 1); cut(x, y + h * k, w, h * (1 - k), n - 1); }
    };
    cut(0, 0, 1024, 1024, 9);
  });
}
/** The cut side of the land: grass, soil, clay, stone. */
function soil() {
  return paint(1024, 256, (c) => {
    const r = random('soil');
    [['#5e7c3a', 0, 20], ['#3d2a1e', 20, 60], ['#7a4a2b', 60, 120], ['#a8693c', 120, 165], ['#8b7460', 165, 256]].forEach(([col, a, b], i) => {
      c.fillStyle = col as string; c.beginPath(); c.moveTo(0, 256);
      for (let x = 0; x <= 1024; x += 16) c.lineTo(x, (a as number) + (i ? Math.sin((x / 1024) * Math.PI * 2 * (i + 1)) * 6 : 0));
      c.lineTo(1024, 256); c.fill();
      for (let k = 0; k < 160; k++) { c.fillStyle = r() < 0.5 ? 'rgba(255,235,200,.10)' : 'rgba(20,10,5,.16)'; c.fillRect(r() * 1024, (a as number) + 8 + r() * Math.max(4, (b as number) - (a as number) - 10), 3 + r() * 22, 2 + r() * 3); }
    });
  });
}
const glow = () => paint(64, 64, (c) => {
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#fff'); g.addColorStop(0.16, 'rgba(255,255,255,.95)'); g.addColorStop(0.34, 'rgba(255,255,255,.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
});
function inside(p: Vector2, ring: Vector2[]) {
  let is = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) is = !is;
  }
  return is;
}
const ease = (x: number) => 1 - (1 - MathUtils.clamp(x, 0, 1)) ** 3;

export interface Hooks { pick(id: string): void; hover(name: string): void; pillar(i: number): void }

export class LandScene {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(32, 1, 0.1, 200);
  private sun = new DirectionalLight();
  private fill = new HemisphereLight();
  private lamp = new PointLight(0xffb454, 0, 14, 1.4);
  private stars: Points<BufferGeometry, PointsMaterial>;
  private top = fields();
  private side = new MeshStandardMaterial({ map: soil(), roughness: 1 });
  private spark = glow();
  private land = new Group();
  private old: { group: Group; t: number }[] = [];
  private tiles: Tile[] = [];
  private tags: Tag[] = [];
  private lights: Points<BufferGeometry, PointsMaterial> | null = null;
  private pillars: { mesh: Mesh<CylinderGeometry, MeshStandardMaterial>; h: number }[] = [];
  private bornAt = 0; private pillarsAt = 0;
  private size = new Vector2(SIZE, SIZE);
  private mouse = new Vector2(9, 9); private lean = new Vector2(); private hoverId = ''; private hoverPillar = -1;
  private ray = new Raycaster();
  private sky: Sky = 'dusk';
  private now = { ...LIGHT.dusk, sunC: new Color(LIGHT.dusk.sun), skyC: new Color(LIGHT.dusk.sky), groundC: new Color(LIGHT.dusk.ground) };
  private chosen = ''; private open = -1; private pickable = true;
  private frame = 0; private last = 0; private away = 0;
  private still = matchMedia('(prefers-reduced-motion: reduce)');
  private watch: ResizeObserver;
  private stop = new AbortController();

  constructor(private canvas: HTMLCanvasElement, private labels: HTMLElement, private hooks: Hooks) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = PCFShadowMap;
    this.side.map!.repeat.set(0.12, 1 / THICK);
    this.top.repeat.set(0.4, 0.4); this.top.rotation = 0.35;
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.03;
    Object.assign(this.sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, far: 40 });
    const r = random('stars'), at: number[] = [];
    for (let i = 0; i < 700; i++) at.push((r() - 0.5) * 110, r() * 44 - 14, -34 - r() * 20);
    const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute(at, 3));
    this.stars = new Points(g, new PointsMaterial({ map: this.spark, size: 0.42, transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending }));
    this.scene.add(this.sun, this.fill, this.lamp, this.stars, this.land);
    this.watch = new ResizeObserver(() => this.resize()); this.watch.observe(canvas);
    const o = { signal: this.stop.signal, passive: true };
    addEventListener('pointermove', (e) => { this.mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2); if (e.target !== canvas) this.point('', -1); else this.find(); }, o);
    canvas.addEventListener('pointerleave', () => this.point('', -1), o);
    canvas.addEventListener('click', (e) => {
      this.mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2); this.find();
      if (this.hoverPillar >= 0) hooks.pillar(this.hoverPillar); else if (this.hoverId && this.pickable) hooks.pick(this.hoverId);
      if (e instanceof PointerEvent && e.pointerType === 'touch') this.point('', -1);
    }, o);
    this.resize();
    this.frame = requestAnimationFrame(this.draw);
  }

  setUnits(units: Unit[], lat: number | null, zoomFrom: string) {
    const from = this.tiles.find((t) => t.id === zoomFrom);
    if (this.land.children.length) this.old.push({ group: this.land, t: performance.now() });
    this.land = new Group(); this.land.rotation.x = -Math.PI / 2; this.scene.add(this.land);
    this.tiles = []; this.pillars = []; this.lights = null; this.point('', -1);
    this.clearTags();
    this.bornAt = performance.now();
    const pts = units.flatMap((u) => u.polys.flatMap((p) => p[0] ?? []));
    if (!pts.length) return;
    let lo = Infinity, hi = -Infinity;
    for (const [x] of pts) { if (x < lo) lo = x; if (x > hi) hi = x; }
    const wrap = hi - lo > 180, k = Math.cos((Math.round((lat ?? pts[0]![1]) / 10) * 10 * Math.PI) / 180);
    const X = (x: number) => (wrap && x < 0 ? x + 360 : x) * k;
    // Far islands would make the main land tiny, so the frame follows the large pieces of each unit.
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const u of units) { const rings = u.polys.map((p) => p[0]!), most = Math.max(...rings.map((r) => r.length)); for (const [x, y] of rings.filter((r) => r.length > most * 0.3).flat()) { a = Math.min(a, X(x)); c = Math.max(c, X(x)); b = Math.min(b, y); d = Math.max(d, y); } }
    const s = SIZE / Math.max(c - a, d - b, 1e-6), cx = (a + c) / 2, cy = (b + d) / 2;
    this.size.set((c - a) * s, (d - b) * s);
    const line = (ring: [number, number][]) => {
      const out: Vector2[] = [];
      for (const [x, y] of ring) { const v = new Vector2((X(x) - cx) * s, (y - cy) * s), l = out.at(-1); if (!l || l.distanceTo(v) > 0.018) out.push(v); }
      if (out.length > 1 && out[0]!.distanceTo(out.at(-1)!) < 0.018) out.pop();
      return out;
    };
    const edge = new LineBasicMaterial({ color: 0xfff3d9, transparent: true, opacity: 0.75 });
    for (const u of units) {
      const rings: Vector2[][] = [], shapes: Shape[] = [];
      for (const poly of u.polys) {
        const outer = line(poly[0] ?? []);
        if (outer.length < 3) continue;
        const shape = new Shape(outer);
        for (const h of poly.slice(1)) { const hole = line(h); if (hole.length > 2) shape.holes.push(new Shape(hole)); }
        shapes.push(shape); rings.push(outer);
      }
      if (!shapes.length) continue;
      const geo = new ExtrudeGeometry(shapes, { depth: THICK, bevelEnabled: false, curveSegments: 1 });
      const tint = random(u.id), mat = new MeshStandardMaterial({ map: this.top, roughness: 1, color: new Color().setHSL(0.17 + tint() * 0.1, 0.25, 0.78 + tint() * 0.14), emissive: 0xffa030, emissiveIntensity: 0 });
      const mesh = new Mesh(geo, [mat, this.side]);
      mesh.castShadow = mesh.receiveShadow = true; mesh.userData['id'] = u.id;
      for (const r of rings) { const l = new LineLoop(new BufferGeometry().setFromPoints(r.map((p) => new Vector3(p.x, p.y, THICK + 0.012))), edge); mesh.add(l); }
      const ring = rings.reduce((m, q) => (q.length > m.length ? q : m));
      const [lx, ly, room] = labelSpot(ring.map((p) => [p.x, p.y]), Math.min(...ring.map((p) => p.y)), Math.max(...ring.map((p) => p.y)));
      this.tiles.push({ id: u.id, name: u.name, mesh, ring, room, spot: new Vector3(lx, ly, THICK), lift: 0, wait: (Math.hypot(lx + SIZE / 2, ly + SIZE / 2) / SIZE) * 380 + tint() * 160 });
      this.land.add(mesh);
    }
    if (from) { const p = new Vector3(from.spot.x, from.spot.y, 0); this.land.userData['from'] = { p, k: 0.25 }; }
    this.label();
  }
  setPickable(on: boolean) { this.pickable = on; this.label(); }
  select(id: string) { this.chosen = id; }
  setSky(s: Sky) { this.sky = s; }
  /** One light for each fact. Where a light stands inside the area means nothing, and the page says so. */
  setLights(n: number, checked: boolean) {
    const t = this.tiles[0];
    if (this.lights) { this.lights.removeFromParent(); this.lights.geometry.dispose(); this.lights.material.dispose(); this.lights = null; }
    if (!t || !n) return;
    const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute(this.places(t, n, 0.0).flatMap((p) => [p.x, p.y, THICK + 0.12]), 3));
    this.lights = new Points(g, new PointsMaterial({ map: this.spark, color: checked ? 0xffc766 : 0xcfe0ff, size: 0.62, transparent: true, depthWrite: false, blending: AdditiveBlending }));
    t.mesh.add(this.lights);
  }
  /** One pillar for each idea. Its height is the number of checked facts behind it. */
  setPillars(facts: number[]) {
    for (const p of this.pillars) { p.mesh.removeFromParent(); p.mesh.geometry.dispose(); p.mesh.material.dispose(); }
    this.pillars = []; this.clearTags(); this.pillarsAt = performance.now();
    const t = this.tiles[0];
    if (!t) return;
    const spots = this.places(t, facts.length, 0.5).sort((a, b) => a.x - b.x);
    facts.forEach((n, i) => {
      const h = 0.55 * Math.max(1, n), geo = new CylinderGeometry(0.2, 0.2, h, 6); geo.rotateX(Math.PI / 2); geo.translate(0, 0, h / 2);
      const mesh = new Mesh(geo, new MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }));
      mesh.position.set(spots[i]!.x, spots[i]!.y, THICK); mesh.castShadow = true; mesh.userData['pillar'] = i;
      t.mesh.add(mesh); this.pillars.push({ mesh, h });
      this.tag(String(i + 1), 'num', mesh, new Vector3(0, 0, h + 0.3));
    });
  }
  setOpen(i: number) { this.open = i; }

  /** Spread-out points inside a tile, away from its edge. */
  private places(t: Tile, n: number, margin: number): Vector2[] {
    const r = random(t.id), xs = t.ring.map((p) => p.x), ys = t.ring.map((p) => p.y), a = Math.min(...xs), b = Math.min(...ys), w = Math.max(...xs) - a, h = Math.max(...ys) - b;
    const pool: Vector2[] = [];
    for (let m = margin; !pool.length || pool.length < n; m = m > 0.05 ? m / 2 : 0) {
      for (let i = 0; i < 1500 && pool.length < Math.max(240, n * 5); i++) {
        const p = new Vector2(a + r() * w, b + r() * h);
        if (inside(p, t.ring) && (!m || t.ring.every((q) => q.distanceToSquared(p) > m * m))) pool.push(p);
      }
      if (m === 0) break;
    }
    if (!pool.length) pool.push(new Vector2(t.spot.x, t.spot.y));
    const out = [pool[0]!];
    while (out.length < n) out.push(pool.reduce((best, p) => { const q = Math.min(...out.map((o) => o.distanceTo(p))); return q > best.q ? { p, q } : best; }, { p: pool[out.length % pool.length]!, q: -1 }).p);
    return out;
  }
  private tag(text: string, cls: string, owner: Object3D, at: Vector3) {
    const el = document.createElement('span'); el.className = cls; el.textContent = text; this.labels.append(el);
    this.tags.push({ el, owner, at });
  }
  private clearTags() { this.tags = []; this.labels.replaceChildren(); }
  private label() {
    if (this.pillars.length) return;
    this.clearTags();
    if (!this.pickable) return;
    for (const t of [...this.tiles].sort((x, y) => y.room - x.room).slice(0, innerWidth < 860 ? 9 : 26)) if (t.room > t.name.length * 0.1 || this.tiles.length < 9) this.tag(t.name, 'name', t.mesh, t.spot);
  }
  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75)); this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const phone = w < 860, side = document.documentElement.dir === 'rtl' ? 1 : -1;
    // The words stand on one side and the land on the other. On a phone the land sits between them.
    this.camera.setViewOffset(w, h, phone ? 0 : side * w * 0.2, phone ? h * 0.02 : 0, w, h);
    this.canvas.dataset['phone'] = String(phone);
  }
  relayout() { this.resize(); }
  private find() {
    this.ray.setFromCamera(this.mouse, this.camera);
    const p = this.pillars.length ? this.ray.intersectObjects(this.pillars.map((x) => x.mesh), false)[0] : undefined;
    const t = p ? undefined : this.ray.intersectObjects(this.tiles.map((x) => x.mesh), false)[0];
    this.point((t?.object.userData['id'] as string) ?? '', (p?.object.userData['pillar'] as number) ?? -1);
  }
  private point(id: string, pillar: number) {
    if (id === this.hoverId && pillar === this.hoverPillar) return;
    this.hoverId = id; this.hoverPillar = pillar;
    this.canvas.style.cursor = pillar >= 0 || (id && this.pickable) ? 'pointer' : '';
    this.hooks.hover(this.pickable ? (this.tiles.find((t) => t.id === id)?.name ?? '') : '');
  }

  private draw = (ms: number) => {
    this.frame = requestAnimationFrame(this.draw);
    if (document.hidden || (scrollY > innerHeight * 1.05 && this.sky === 'dawn')) return;
    const dt = Math.min(0.05, (ms - this.last) / 1000), quiet = this.still.matches; this.last = ms;
    const f = quiet ? 1 : 1 - Math.exp(-dt * 2.2), quick = quiet ? 1 : 1 - Math.exp(-dt * 9);
    const to = LIGHT[this.sky], n = this.now;
    for (const k of ['sunPower', 'fill', 'stars', 'lamp'] as const) n[k] += (to[k] - n[k]) * f;
    n.at = n.at.map((v, i) => v + (to.at[i]! - v) * f) as [number, number, number];
    this.sun.color.copy(n.sunC.lerp(new Color(to.sun), f)); this.sun.intensity = n.sunPower; this.sun.position.set(...n.at).multiplyScalar(1.6);
    this.fill.color.copy(n.skyC.lerp(new Color(to.sky), f)); this.fill.groundColor.copy(n.groundC.lerp(new Color(to.ground), f)); this.fill.intensity = n.fill;
    this.stars.material.opacity = n.stars * (quiet ? 0.8 : 0.72 + 0.12 * Math.sin(ms / 900)); this.stars.visible = n.stars > 0.02;

    // Camera: leans gently with the pointer, and never stops drifting.
    if (Math.abs(this.mouse.x) <= 1) { this.lean.x += (this.mouse.x - this.lean.x) * f * 0.6; this.lean.y += (this.mouse.y - this.lean.y) * f * 0.6; }
    const phone = this.canvas.dataset['phone'] === 'true', asp = this.camera.aspect;
    const tan = Math.tan(MathUtils.degToRad(16)) * 2, far = Math.max((this.size.y * 0.8 + 3.6) / tan / (phone ? 0.5 : 0.86), (this.size.x + 1.6) / (tan * asp * (phone ? 0.94 : 0.52)));
    this.away = this.away ? this.away + (far - this.away) * f : far;
    const turn = quiet ? 0 : this.lean.x * 0.2 + Math.sin(ms / 7000) * 0.1, tilt = 0.88 + (quiet ? 0 : -this.lean.y * 0.07);
    this.camera.position.set(Math.sin(turn) * Math.cos(tilt) * this.away, Math.sin(tilt) * this.away, Math.cos(turn) * Math.cos(tilt) * this.away);
    this.camera.lookAt(0, 0, 0); this.camera.updateProjectionMatrix();

    // A new land grows out of the piece that was chosen; the old one sinks away.
    const age = ms - this.bornAt, from = this.land.userData['from'] as { p: Vector3; k: number } | undefined, z = quiet ? 1 : ease(age / 1000);
    if (from) { const k = from.k + (1 - from.k) * z; this.land.scale.setScalar(k); this.land.position.set(from.p.x * (1 - z), 0, -from.p.y * (1 - z)); }
    this.land.position.y = quiet ? 0 : Math.sin(ms / 2600) * 0.07;
    for (const t of this.tiles) {
      const rise = quiet ? 1 : ease((age - t.wait) / 900), on = t.id === this.chosen, over = t.id === this.hoverId && this.pickable;
      t.lift += ((on && this.tiles.length > 1 ? 0.75 : over ? 0.28 : 0) - t.lift) * quick;
      t.mesh.position.z = t.lift - (1 - rise) * 5; t.mesh.visible = rise > 0;
      const m = t.mesh.material[0]!, want = this.sky === 'night' ? 0.05 : on && this.tiles.length > 1 ? 0.62 : over ? 0.22 : 0;
      m.emissiveIntensity += (want - m.emissiveIntensity) * quick;
    }
    this.old = this.old.filter((o) => {
      const p = quiet ? 1 : (ms - o.t) / 480;
      if (p >= 1) { this.drop(o.group); return false; }
      o.group.position.y = -9 * p * p; o.group.scale.setScalar(1 - 0.35 * p); return true;
    });
    this.pillars.forEach((p, i) => {
      const up = quiet ? 1 : ease((ms - this.pillarsAt - 700 - i * 170) / 900), on = i === this.open;
      p.mesh.scale.set(on ? 1.35 : 1, on ? 1.35 : 1, Math.max(0.001, up));
      p.mesh.material.color.lerp(new Color(on ? 0xe8481c : i === this.hoverPillar ? 0xffb48f : 0xffffff), quick);
      this.tags[i]?.el.classList.toggle('on', on);
    });
    const first = this.tiles[0];
    if (this.lights) this.lights.material.opacity = quiet ? 1 : 0.88 + 0.12 * Math.sin(ms / 420);
    this.lamp.intensity = first && this.lights ? n.lamp * Math.min(60, 14 + this.lights.geometry.attributes['position']!.count) : 0;
    this.lamp.position.set(0, 2.6, 0);
    this.renderer.render(this.scene, this.camera);

    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, v = new Vector3(), shown = age > 900 || quiet;
    const kept: [number, number, number][] = [];
    for (const t of this.tags) {
      t.owner.localToWorld(v.copy(t.at)); v.project(this.camera);
      const x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h, wide = t.el.textContent!.length * 7.2;
      // A name that would sit on another one waits for the pointer.
      const free = t.el.className !== 'name' || !kept.some(([a, b, c]) => Math.abs(a - x) < (c + wide) / 2 + 4 && Math.abs(b - y) < 17);
      if (free) kept.push([x, y, wide]);
      t.el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; t.el.style.opacity = shown && free ? '1' : '0';
    }
  };
  private drop(g: Group) {
    g.traverse((o) => { const m = o as Mesh; m.geometry?.dispose(); for (const x of [m.material].flat()) if (x && x !== this.side) x.dispose(); });
    g.removeFromParent();
  }
  destroy() {
    cancelAnimationFrame(this.frame); this.stop.abort(); this.watch.disconnect(); this.clearTags();
    this.drop(this.land); this.old.forEach((o) => this.drop(o.group)); this.renderer.dispose();
  }
}
