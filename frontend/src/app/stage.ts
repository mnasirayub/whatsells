import { Component, effect, ElementRef, inject, OnDestroy, signal, untracked, viewChild } from '@angular/core';
import type { Unit } from './api';
import { AreaMap } from './area-map';
import { lang } from './i18n';
import type { LandScene } from './scene';

export type Sky = 'dusk' | 'night' | 'dawn';
export interface Land { units: Unit[]; lat: number | null; pickable: boolean; from: string }
const EMPTY: Land = { units: [], lat: null, pickable: false, from: '' };

/** What the scene behind the page shows. Pages write here; the scene only draws it. */
export const stage = {
  land: signal<Land>(EMPTY),
  selected: signal(''),
  sky: signal<Sky>('dusk'),
  lights: signal({ n: 0, checked: false }),
  /** Checked facts behind each idea. */
  pillars: signal<number[]>([]),
  open: signal(0),
  hover: signal(''),
  onPick: (_id: string) => {},
  onPillar: (_i: number) => {},
  clear() { this.land.set(EMPTY); this.selected.set(''); this.lights.set({ n: 0, checked: false }); this.pillars.set([]); this.hover.set(''); },
};

@Component({
  selector: 'land-stage',
  imports: [AreaMap],
  template: `
    <canvas #canvas aria-hidden="true" [hidden]="flat()"></canvas>
    <div #labels class="labels latin" aria-hidden="true"></div>
    @if (flat() && land().units.length) { <area-map [units]="land().units" [lat]="land().lat" [selected]="selected()" [pickable]="land().pickable" (pick)="pick($event)" /> }`,
  styles: `
    :host { position: fixed; inset: 0; height: 100lvh; }
    canvas { display: block; width: 100%; height: 100%; touch-action: pan-y; } canvas[hidden] { display: none; }
    .labels { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
    area-map { position: absolute; inset: 22% 5% 22% 45%; } @media (max-width: 860px) { area-map { inset: 30% 5%; } }
  `,
})
export class LandStage implements OnDestroy {
  land = stage.land; selected = stage.selected;
  /** Without WebGL the same land is shown as a flat map. */
  flat = signal(false);
  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private labels = viewChild.required<ElementRef<HTMLElement>>('labels');
  private scene = signal<LandScene | null>(null);
  private gone = false;

  constructor() {
    effect(() => { document.documentElement.dataset['sky'] = stage.sky(); });
    effect(() => { this.canvas(); untracked(() => void this.start()); });
    const on = (run: (s: LandScene) => void) => effect(() => { const s = this.scene(); if (s) run(s); });
    on((s) => { const l = stage.land(); s.setUnits(l.units, l.lat, l.from); s.setPickable(l.pickable); });
    on((s) => { stage.land(); s.select(stage.selected()); });
    on((s) => s.setSky(stage.sky()));
    on((s) => { stage.land(); const l = stage.lights(); s.setLights(l.n, l.checked); });
    on((s) => { const l = stage.land(), p = stage.pillars(); if (!l.pickable) s.setPillars(p); });
    on((s) => s.setOpen(stage.open()));
    on((s) => { lang(); setTimeout(() => s.relayout()); });
  }
  private async start() {
    try {
      const { LandScene } = await import('./scene');
      if (this.gone) return;
      this.scene.set(new LandScene(this.canvas().nativeElement, this.labels().nativeElement, {
        pick: (id) => stage.onPick(id), hover: (name) => stage.hover.set(name), pillar: (i) => stage.onPillar(i),
      }));
    } catch { this.flat.set(true); }
  }
  pick(id: string) { stage.onPick(id); }
  ngOnDestroy() { this.gone = true; this.scene()?.destroy(); }
}
