import { Component, computed, DestroyRef, effect, inject, input, output, signal } from '@angular/core';
import type { Unit } from './api';

type Box = [number, number, number, number];
interface Shape { id: string; name: string; d: string; cx: number; cy: number; w: number; h: number; lx: number; ly: number; room: number }

/** The widest horizontal gap inside a shape near its middle: the best place for its name. */
export function labelSpot(ring: number[][], top: number, bottom: number): [number, number, number] {
  let best: [number, number, number] = [ring[0]![0]!, ring[0]![1]!, 0], score = 0;
  for (let i = 1; i < 14; i++) {
    const y = top + ((bottom - top) * i) / 14 + 1e-7;
    const xs: number[] = [];
    for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
      const [x1, y1] = ring[k]!, [x2, y2] = ring[j]!;
      if (y1! > y !== y2! > y) xs.push(x1! + ((y - y1!) * (x2! - x1!)) / (y2! - y1!));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const w = xs[k + 1]! - xs[k]!, s = w * (1 - Math.abs(i - 7) / 14);
      if (s > score) { score = s; best = [(xs[k]! + xs[k + 1]!) / 2, y, w]; }
    }
  }
  return best;
}

@Component({
  selector: 'area-map',
  template: `
    <svg [attr.viewBox]="view().join(' ')" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      @for (s of around(); track s.id) { <path class="around" [attr.d]="s.d" (click)="pickAround.emit(s.id)"><title>{{ s.name }}</title></path> }
      @if (grid()) { <path class="grid" [attr.d]="lines()" /> }
      @for (s of shapes(); track s.id) {
        <path class="unit" [attr.d]="s.d" [class.on]="s.id === selected()" [class.scan]="scan()" [class.still]="!pickable()"
          (click)="pickable() && pick.emit(s.id)" (mouseenter)="over.emit(s.name)" (mouseleave)="over.emit('')"><title>{{ s.name }}</title></path>
      }
      @if (chosen(); as s) { <path class="ring" [attr.d]="s.d" /> }
      @for (s of labels(); track s.id) {
        <text class="latin" [attr.x]="s.lx" [attr.y]="s.ly" [attr.font-size]="font()">{{ s.name }}</text>
      }
    </svg>`,
  styles: `
    :host { display: block; min-height: 0; --land: var(--mist); --pick: var(--lamp); --edge-line: var(--ink); }
    svg { width: 100%; height: 100%; display: block; overflow: visible; }
    path { vector-effect: non-scaling-stroke; stroke-linejoin: round; fill-rule: evenodd; }
    .unit { fill: var(--land); stroke: var(--edge-line); stroke-width: 1; cursor: pointer; transition: fill .15s; }
    .unit:hover { fill: var(--mist-deep); } .unit.on, .unit.on:hover { fill: var(--pick); }
    .unit.still { cursor: default; } .unit.still:not(.on):hover { fill: var(--land); }
    .ring { fill: none; stroke: var(--edge-line); stroke-width: 2.5; pointer-events: none; }
    .around { fill: var(--mist-mid); stroke: var(--mist-deep); stroke-width: 1; cursor: pointer; } .around:hover { fill: var(--mist-deep); }
    .grid { fill: none; stroke: var(--mist-deep); stroke-width: 1; opacity: .7; pointer-events: none; }
    .scan.on { animation: scan 1.8s ease-in-out infinite alternate; } @keyframes scan { to { fill-opacity: .45; } }
    text { fill: var(--ink); text-anchor: middle; dominant-baseline: middle; font-weight: 600; font-stretch: 80%; pointer-events: none; }
  `,
})
export class AreaMap {
  units = input.required<Unit[]>();
  /** Neighbours drawn quietly behind the units, so a district still sits inside its province. */
  context = input<Unit[]>([]);
  /** A latitude near the country, so every level uses one projection and a step deeper is a real zoom. */
  lat = input<number | null>(null);
  selected = input<string>('');
  pickable = input(true);
  /** Lines of latitude and longitude at round degrees. */
  grid = input(false);
  scan = input(false);
  pick = output<string>();
  pickAround = output<string>();
  over = output<string>();

  view = signal<Box>([0, 0, 1, 1]);
  private small = signal(false);
  private started = false;
  private frame = 0;
  private scale = computed(() => Math.cos((Math.round((this.lat() ?? this.units()[0]?.polys[0]?.[0]?.[0]?.[1] ?? 0) / 10) * 10 * Math.PI) / 180));
  shapes = computed(() => this.project(this.units()));
  around = computed(() => this.project(this.context()));
  chosen = computed(() => this.shapes().find((s) => s.id === this.selected()));
  lines = computed(() => {
    const [x, y, w, h] = this.view(), size = Math.max(w, h), k = this.scale();
    const step = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30].find((s) => size / s < 9) ?? 45;
    let d = '';
    const reach = size * 4;
    for (let lon = Math.ceil((x - reach) / k / step) * step; lon * k < x + w + reach; lon += step) d += `M${(lon * k).toFixed(4)} ${(y - reach).toFixed(4)}V${(y + h + reach).toFixed(4)}`;
    for (let la = Math.ceil((y - reach) / step) * step; la < y + h + reach; la += step) d += `M${(x - reach).toFixed(4)} ${la.toFixed(4)}H${(x + w + reach).toFixed(4)}`;
    return d;
  });
  private project(all: Unit[]): Shape[] {
    const pts = all.flatMap((u) => u.polys.flatMap((p) => p[0] ?? []));
    if (!pts.length) return [];
    let lo = Infinity, hi = -Infinity;
    for (const [x] of pts) { if (x < lo) lo = x; if (x > hi) hi = x; }
    const wrap = hi - lo > 180;
    const k = this.scale();
    const X = (x: number) => (wrap && x < 0 ? x + 360 : x) * k;
    return all.map((u) => {
      const main = u.polys.map((p) => p[0]!).reduce((a, b) => (b.length > a.length ? b : a));
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const [x, y] of main) { a = Math.min(a, X(x)); c = Math.max(c, X(x)); b = Math.min(b, -y); d = Math.max(d, -y); }
      const [lx, ly, room] = labelSpot(main.map(([x, y]) => [X(x), -y]), b, d);
      return {
        id: u.id, name: u.name, cx: (a + c) / 2, cy: (b + d) / 2, w: c - a, h: d - b, lx, ly, room,
        d: u.polys.map((p) => p.map((r) => 'M' + r.map(([x, y]) => X(x).toFixed(4) + ' ' + (-y).toFixed(4)).join('L') + 'Z').join('')).join(''),
      };
    });
  }
  font = computed(() => Math.max(this.view()[2], this.view()[3]) / (this.small() ? 27 : 38));
  labels = computed(() => !this.pickable() ? [] : this.shapes().filter((s) => s.id === this.selected() || (s.room > s.name.length * this.font() * 0.46 && s.h > this.font() * 1.3)));

  constructor() {
    const phone = matchMedia('(max-width: 860px)'), size = () => this.small.set(phone.matches);
    size(); phone.addEventListener('change', size);
    inject(DestroyRef).onDestroy(() => phone.removeEventListener('change', size));
    effect(() => {
      const s = this.shapes();
      if (!s.length) return;
      const a = Math.min(...s.map((q) => q.cx - q.w / 2)), b = Math.min(...s.map((q) => q.cy - q.h / 2));
      const c = Math.max(...s.map((q) => q.cx + q.w / 2)), d = Math.max(...s.map((q) => q.cy + q.h / 2));
      const m = Math.max(c - a, d - b) * 0.03;
      this.moveTo([a - m, b - m, c - a + 2 * m, d - b + 2 * m]);
    });
  }
  private moveTo(to: Box) {
    cancelAnimationFrame(this.frame);
    const from = this.current;
    const jump = !this.started || matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden;
    this.started = true;
    if (jump) { this.set(to); return; }
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 650), e = 1 - (1 - p) ** 3;
      this.set(from.map((v, i) => v + (to[i]! - v) * e) as Box);
      if (p < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
  private current: Box = [0, 0, 1, 1];
  private set(b: Box) { this.current = b; this.view.set(b); }
}
