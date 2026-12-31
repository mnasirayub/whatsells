import { Component, computed, effect, ElementRef, inject, input, OnDestroy, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { api, ApiError, site, type Fact, type Idea, type Report, type Unit } from './api';
import { has, lang, t } from './i18n';
import { ai, aiError, isAiError, KeyPanel, nameOf, providerOf } from './key';
import { stage } from './stage';

const STAGES = ['data', 'research', 'check', 'ideas', 'sceptic', 'guides'];

@Component({
  selector: 'report-view',
  imports: [NgTemplateOutlet, KeyPanel],
  templateUrl: './report-view.html',
  styleUrl: './report-view.css',
})
export class ReportView implements OnDestroy {
  id = input.required<string>();
  t = t; site = site; nameOf = nameOf; providerOf = providerOf; stages = STAGES;
  r = signal<Report | null>(null);
  loadError = signal(false);
  busy = signal(false);
  stopping = signal(false);
  askKey = signal(false);
  actionError = signal('');
  open = signal(0);
  map = signal<Unit[]>([]);
  private timer = 0;
  private gone = false;

  area = computed(() => this.r()!.area.path.at(-1)!);
  place = computed(() => [...this.r()!.area.path.slice(0, -1).map((p) => p.name).reverse(), this.r()!.area.country].join(', '));
  webFacts = computed(() => (this.r()?.facts ?? []).filter((f) => f.kind === 'web'));
  sites = computed(() => new Set(this.webFacts().map((f) => site(f.url))).size);
  topics = computed(() => ['people', 'land', 'trade', 'gaps', 'infrastructure', 'support']
    .map((k) => ({ k, facts: this.webFacts().filter((f) => f.topic === k) })).filter((g) => g.facts.length));
  topic = signal('');
  shownTopic = computed(() => this.topics().find((g) => g.k === this.topic())?.k ?? this.topics()[0]?.k ?? '');
  /** The part of the open idea that is on screen now. */
  part = signal('why');
  /** Ground checks the user has done, as "idea:check". */
  ticks = signal<Set<string>>(new Set());
  log = computed(() => this.r()!.log.slice(-9).reverse());
  climate = computed(() => {
    const c = this.r()?.data?.climate;
    if (!c) return null;
    const month = (i: number) => new Date(2024, i, 1).toLocaleDateString(lang() === 'ur' ? 'ur' : 'en', { month: 'long' });
    const short = (i: number) => (lang() === 'ur' ? String(i + 1) : month(i).slice(0, 1));
    // Temperature can be below zero, so it is shown as dots on a scale, not as bars from zero.
    const bars = (v: number[], dots = false) => { const top = dots ? Math.max(...v) : Math.max(...v, 1), low = Math.min(...v); return v.map((x, i) => ({ name: month(i), short: short(i), value: Math.round(x), h: dots ? 14 + ((x - low) / (top - low || 1)) * 82 : (x / top) * 100, peak: x === top || x === low })); };
    return { rainBars: bars(c.rain), tempBars: bars(c.temp, true), rain: `${c.annualRainMm} mm`, url: c.url };
  });
  gaps = computed(() => (this.r()?.data?.gaps ?? []).filter((g) => g !== 'map-too-large').map((g) => t(g === 'map' ? 'mapped' : g)));

  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  constructor() {
    addEventListener('scroll', this.spy, { passive: true });
    stage.clear();
    stage.onPillar = (i) => this.show(i);
    // The land of this report: night with one light per fact while it runs, morning with one pillar per idea when it is done.
    effect(() => {
      const id = this.r()?.area.path.at(-1)?.id, unit = this.map().find((u) => u.id === id);
      const land = untracked(stage.land);
      if (land.units[0] !== unit) stage.land.set({ units: unit ? [unit] : [], lat: null, pickable: false, from: '' });
    });
    effect(() => { const r = this.r(); if (r) stage.sky.set(r.status === 'done' ? 'dawn' : 'night'); });
    const same = <T>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);
    const lights = computed(() => { const r = this.r(), n = r?.facts ? this.webFacts().length : (r?.collected ?? 0); return { n: r && r.status !== 'done' ? n : 0, checked: !!r?.facts }; }, { equal: same });
    const pillars = computed(() => (this.r()?.status === 'done' ? (this.r()!.ideas ?? []).map((i) => i.strength.facts) : []), { equal: same });
    effect(() => stage.lights.set(lights()));
    effect(() => stage.pillars.set(pillars()));
    effect(() => stage.open.set(this.open()));
    effect(() => { const r = this.r(); if (r) document.title = r.area.path.at(-1)!.name + ' | ' + t('brand'); });
    effect(() => { this.id(); this.r.set(null); this.topic.set(''); this.part.set('why'); this.ticks.set(this.readTicks()); this.stopping.set(false); this.actionError.set(''); this.open.set(0); this.map.set([]); void this.load(); });
  }
  ngOnDestroy() { this.gone = true; removeEventListener('scroll', this.spy); clearTimeout(this.timer); }

  async load() {
    clearTimeout(this.timer);
    const id = this.id();
    try {
      const r = await api.report(id);
      if (this.gone || id !== this.id()) return;
      this.r.set(r); this.loadError.set(false);
      if (!this.map().length) void this.loadMap(r);
      if (r.status === 'running') this.timer = window.setTimeout(() => void this.load(), 2500);
    } catch (e) {
      if (this.gone || id !== this.id()) return;
      this.loadError.set(true);
      if (this.r()?.status === 'running' && !(e instanceof ApiError)) this.timer = window.setTimeout(() => void this.load(), 5000);
    }
  }
  private async loadMap(r: Report) {
    const p = r.area.path, last = p.at(-1)!;
    const l = await api.areas(r.area.iso, last.level, p.at(-2)?.id).catch(() => null);
    if (l && r.id === this.id()) this.map.set(l.units);
  }
  async resume() {
    if (!ai()) { this.askKey.set(true); return; }
    this.busy.set(true); this.actionError.set(''); this.stopping.set(false);
    try { await api.resume(this.id(), ai()); await this.load(); }
    catch (e) { this.actionError.set(e instanceof ApiError ? e.code : 'server'); }
    this.busy.set(false);
  }
  async stop() {
    this.stopping.set(true);
    try { await api.stop(this.id()); } catch { this.stopping.set(false); this.actionError.set('server'); }
  }
  actionText(e: string) { return e === 'busy' ? t('busy') : isAiError(e) ? aiError(e, ai()?.provider) : t('loadFail'); }
  longest(name: string) { return Math.max(5, name.length * 0.55, ...name.split(/\s+/).map((w) => w.length)); }
  range(n: number) { return Array.from({ length: n }, (_, i) => i); }
  private readTicks() { try { const v = JSON.parse(localStorage.getItem('ticks:' + this.id()) ?? '[]'); return new Set<string>(Array.isArray(v) ? v : []); } catch { return new Set<string>(); } }
  tick(k: string) {
    const s = new Set(this.ticks());
    if (!s.delete(k)) s.add(k);
    this.ticks.set(s);
    localStorage.setItem('ticks:' + this.id(), JSON.stringify([...s]));
  }
  tickedIn(idea: number, of: number) { return this.range(of).filter((k) => this.ticks().has(idea + ':' + k)).length; }
  parts(i: Idea): [string, string][] {
    const all: [string, string][] = [['why', 'why'], ['evidence', 'evidence'], ['market', 'customers']];
    if (i.guide) all.push(['checks', 'navChecks'], ['steps', 'steps'], ...(i.guide.costs.length ? [['costs', 'costs'] as [string, string]] : []), ['risks', 'risks']);
    return all;
  }
  private heads() { return [...this.host.nativeElement.querySelectorAll<HTMLElement>('#idea [data-part]')]; }
  private spy = () => {
    const now = this.heads().filter((h) => h.getBoundingClientRect().top < innerHeight * 0.35).at(-1);
    this.part.set(now?.dataset['part'] ?? 'why');
  };
  jump(part: string) { this.heads().find((h) => h.dataset['part'] === part)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  n(x: number) { return x.toLocaleString('en'); }
  show(i: number) { this.open.set(i); setTimeout(() => document.getElementById('idea')?.scrollIntoView({ block: 'start' })); }
  factsOf(ids: string[]): Fact[] { return (this.r()?.facts ?? []).filter((f) => ids.includes(f.id)); }
  reason(x: string) { return has('r_' + x) ? t('r_' + x) : x; }
  errorText(e: string) { return isAiError(e) ? aiError(e, this.r()?.provider) : e; }
  stageState(s: string) { const now = STAGES.indexOf(this.r()!.stage), i = STAGES.indexOf(s); return i < now ? 'past' : i === now ? 'now' : 'next'; }
  num(i: { code: string; value: number }) { const v = i.value.toLocaleString('en', { maximumFractionDigits: i.code === 'NY.GDP.PCAP.CD' ? 0 : 1 }); return i.code === 'NY.GDP.PCAP.CD' ? 'US$ ' + v : v + '%'; }
  logText(e: { k: string; v: string }) { return e.v === 'research-partial' ? '' : e.k === 'search' ? e.v : site(e.v); }
  print() { window.print(); }
}
