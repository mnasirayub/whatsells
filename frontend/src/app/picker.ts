import { Component, computed, effect, ElementRef, output, signal, untracked, viewChild } from '@angular/core';
import { api, ApiError, type Country, type Layer, type Unit } from './api';
import { fill, lang, t } from './i18n';
import { ai, aiError, isAiError, KeyPanel } from './key';
import { stage } from './stage';

@Component({
  selector: 'area-picker',
  imports: [KeyPanel],
  template: `
    <section class="onsky">
      <h1>@if (t('q_a')) { <span>{{ t('q_a') }}</span> }<strong class="latin" dir="ltr" [style.--n]="longest()">{{ name() || '…' }}</strong><span>{{ t('q_b') }}</span></h1>
      <div class="controls">
        <div class="way">
          <label>{{ t('country') }}
            <select [disabled]="!countries().length" (change)="setCountry($any($event.target).value)">
              @for (c of countries(); track c.iso) { <option [value]="c.iso" [selected]="c.iso === iso()">{{ c.name }}</option> }
            </select>
          </label>
          @for (l of levels(); track l.level) {
            <label>{{ t(names[l.level - 1]!) }}
              <select (change)="choose(l.level, $any($event.target).value)">
                <option value="" [selected]="!chosen()[l.level - 1]">{{ l.level === 1 ? t('choose') : t('whole') }}</option>
                @for (u of l.units; track u.id) { <option [value]="u.id" [selected]="u.id === chosen()[l.level - 1]">{{ u.name }}</option> }
              </select>
            </label>
          }
        </div>
        @if (error() === 'load') { <p class="error" role="alert">{{ t('loadFail') }} <button type="button" (click)="retry()">{{ t('retry') }}</button></p> }
        <div class="next">
          <button type="button" class="big" [disabled]="!chosen()[0] || loading()" (click)="ask()">{{ chosen()[0] ? fill('researchIn', name()) : t('pickFirst') }}</button>
          @if (chosen().length) { <button type="button" class="back" (click)="back(chosen().length - 1)">{{ t('stepBack') }}</button> }
        </div>
        <p class="note" aria-live="polite">{{ loading() ? t('mapLoading') : noDeeper() ? t('noDeeper') : t('pickHint') }}</p>
      </div>
    </section>
    <p class="hovered latin" aria-hidden="true">{{ hover() }}</p>
    <p class="credit">{{ t('mapCredit') }}</p>
    <dialog #drawer (click)="outside($event)" [attr.aria-label]="fill('researchIn', name())">
      <form (submit)="$event.preventDefault(); start()">
        <header><h2>{{ fill('researchIn', name()) }}</h2><button type="button" (click)="drawer.close()">{{ t('close') }}</button></header>
        <p>{{ t('intro') }}</p>
        <key-panel [ask]="askKey()" />
        <fieldset>
          <legend>{{ t('about') }}</legend>
          <label>{{ t('locality') }}<input maxlength="300" [value]="locality()" (input)="locality.set($any($event.target).value)"></label>
          <label>{{ t('budget') }}<input maxlength="300" [value]="budget()" (input)="budget.set($any($event.target).value)"></label>
          <label>{{ t('skills') }}<input maxlength="300" [value]="skills()" (input)="skills.set($any($event.target).value)"></label>
        </fieldset>
        <div class="start">
          @if (error(); as e) {
            <p class="error" role="alert">{{ e === 'busy' ? t('busy') : isAiError(e) ? aiError(e, ai()?.provider) : t('loadFail') }}
              @if (e === 'busy') { <button type="button" (click)="open.emit(busyId())">{{ t('openRunning') }}</button> }
            </p>
          }
          <button class="primary" type="submit" [disabled]="sending()">{{ sending() ? t('starting') : t('startNow') }}</button>
          <p class="hint">{{ t('reportIn') }}</p>
        </div>
      </form>
    </dialog>`,
  styles: `
    section { min-height: max(100dvh, 38rem); width: min(47vw, 52rem); padding: 6rem 0 2.5rem; margin-inline-start: var(--edge); display: flex; flex-direction: column; justify-content: center; gap: clamp(2rem, 6vh, 4rem); color: var(--on-sky); container-type: inline-size; }
    h1 { margin: 0; font-weight: 400; font-size: clamp(1.35rem, 2.1vw, 2.1rem); line-height: 1.3; display: grid; } :host-context([lang=ur]) h1 { line-height: 2; }
    h1 strong { font-weight: 250; font-stretch: 122%; font-size: min(9.5rem, calc(142cqi / var(--n))); line-height: .98; letter-spacing: -.03em; margin: .06em 0 .14em -.05em; } :host-context([dir=rtl]) strong { text-align: right; }
    .controls { display: grid; gap: 1.75rem; pointer-events: auto; justify-items: start; } .controls p { margin: 0; }
    .way { display: flex; flex-wrap: wrap; gap: 1.1rem 2rem; } .way label { display: grid; font-size: .95rem; } .way select { font-size: 1.25rem; font-weight: 600; width: min(12.5rem, 18vw); padding: 0 1.75rem 0 0; min-height: 2.6rem; border: 0; border-bottom: 2px solid; border-radius: 0; text-overflow: ellipsis; appearance: none; background: transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5l5 5 5-5' fill='none' stroke='white' stroke-width='1.6'/%3E%3C/svg%3E") no-repeat right .3rem center / .8rem; } :host-context([dir=rtl]) .way select { padding: 0 0 0 1.75rem; background-position: left .3rem center; }
    .next { display: flex; flex-wrap: wrap; gap: .75rem; } .big { background: #fff; border-color: #fff; color: var(--ink); font-size: 1.25rem; padding: .85rem 1.9rem; } .big:hover:not(:disabled) { background: var(--lamp); border-color: var(--lamp); } .big:disabled { background: transparent; border-color: #fff; color: #fff; opacity: .85; } .back { border-color: transparent; } .back:hover { background: transparent; border-color: #fff; }
    .hovered { position: fixed; inset-inline-end: var(--edge); bottom: 3.2rem; margin: 0; color: var(--on-sky); font-size: clamp(1.8rem, 3.4vw, 3.4rem); font-weight: 250; font-stretch: 118%; line-height: 1; }
    .credit { position: fixed; inset-inline-end: var(--edge); bottom: 1.2rem; margin: 0; color: var(--on-sky); font-size: .85rem; }

    dialog { pointer-events: auto; border: 0; padding: 0; margin: 0 0 0 auto; width: min(100%, 34rem); height: 100dvh; max-height: none; max-width: none; color: var(--ink); background: var(--paper); } :host-context([dir=rtl]) dialog { margin: 0 auto 0 0; }
    dialog::backdrop { background: rgb(7 13 32 / .5); } dialog[open] { animation: slide .35s cubic-bezier(.2, .8, .2, 1); } @keyframes slide { from { transform: translateX(3rem); opacity: 0; } }
    form { display: flex; flex-direction: column; gap: 2rem; min-height: 100%; padding: 1.75rem clamp(1.1rem, 4vw, 2.25rem) 0; } form > p { margin: -1rem 0 0; }
    header button { flex: none; } header { display: flex; justify-content: space-between; align-items: start; gap: 1rem; } h2 { margin: 0; font-size: 2.2rem; line-height: 1.1; font-weight: 300; font-stretch: 112%; } :host-context([lang=ur]) h2 { font-size: 1.7rem; line-height: 1.9; }
    fieldset { border: 0; padding: 0; margin: 0; min-width: 0; display: grid; gap: .9rem; } legend { font-size: 1.3rem; font-weight: 650; padding: 0 0 .6rem; } fieldset label { display: grid; gap: .3rem; font-weight: 600; }
    .hint { margin: 0; color: var(--muted); font-size: .95rem; } .start { position: sticky; bottom: 0; margin-top: auto; display: grid; gap: .6rem; padding: 1rem 0 1.25rem; background: var(--paper); } .start .error { margin: 0; }
    @media (max-width: 860px) {
      section { width: auto; margin-inline: var(--edge); padding: 6.5rem 0 1.25rem; justify-content: space-between; min-height: 44rem; } h1 { font-size: 1.25rem; } h1 strong { font-size: min(5rem, calc(142cqi / var(--n))); } .controls { gap: 1.1rem; justify-items: stretch; } .way { display: grid; grid-template-columns: 1fr 1fr; gap: .8rem 1.25rem; } .way select { width: 100%; font-size: 1.1rem; min-height: 2.75rem; } .big { font-size: 1.1rem; padding-inline: 1.4rem; } .back { border-color: currentColor; } .note { font-size: .9rem; } .hovered { display: none; } .credit { position: static; padding: 0 var(--edge) 1rem; }
    }
  `,
})
export class Picker {
  open = output<string>();
  t = t; fill = fill;
  names = ['region', 'district', 'tehsil'];
  countries = signal<Country[]>([]);
  iso = signal('PAK');
  levels = signal<Layer[]>([]);
  chosen = signal<string[]>([]);
  loading = signal(true);
  sending = signal(false);
  noDeeper = signal(false);
  error = signal('');
  busyId = signal('');
  askKey = signal(false);
  ai = ai; aiError = aiError; isAiError = isAiError;
  locality = signal(''); budget = signal(''); skills = signal('');
  shown = computed<Unit[] | null>(() => this.levels().at(-1)?.units ?? null);
  selected = computed(() => this.chosen()[this.levels().length - 1] ?? '');
  hover = stage.hover;
  lat = computed(() => this.levels()[0]?.units[0]?.polys[0]?.[0]?.[0]?.[1] ?? null);
  private drawer = viewChild.required<ElementRef<HTMLDialogElement>>('drawer');
  crumbs = computed(() => [this.countries().find((c) => c.iso === this.iso())?.name ?? '', ...this.chosen().map((id, i) => this.levels()[i]?.units.find((u) => u.id === id)?.name ?? '')].filter(Boolean));
  name = computed(() => this.crumbs().at(-1) ?? '');
  longest = computed(() => Math.max(5, this.name().length * 0.55, ...this.name().split(/[\s-]+/).map((w) => w.length)));
  private request = 0;

  constructor() {
    stage.clear(); stage.sky.set('dusk');
    stage.onPick = (id) => this.pickOnMap(id);
    effect(() => {
      const units = this.shown() ?? [], from = untracked(() => this.chosen()[this.levels().length - 2] ?? '');
      if (untracked(stage.land).units !== units) stage.land.set({ units, lat: this.lat(), pickable: true, from });
    });
    effect(() => stage.selected.set(this.selected()));
    void this.retry();
  }
  /** A click beside the drawer closes it. Must return nothing: Angular cancels the click when a handler returns false. */
  outside(e: Event): void { if (e.target === this.drawer().nativeElement) this.drawer().nativeElement.close(); }
  ask() { this.error.set(''); this.drawer().nativeElement.showModal(); }
  async retry() {
    this.error.set('');
    try { if (!this.countries().length) this.countries.set(await api.countries()); await this.load(this.levels().length ? this.chosen().length + 1 : 1); }
    catch { this.error.set('load'); this.loading.set(false); }
  }
  setCountry(iso: string) { this.iso.set(iso); this.chosen.set([]); this.levels.set([]); void this.load(1); }
  choose(level: number, id: string) {
    this.chosen.set([...this.chosen().slice(0, level - 1), ...(id ? [id] : [])]);
    this.levels.set(this.levels().slice(0, level));
    if (id && level < 3) void this.load(level + 1, id);
    else { this.request++; this.loading.set(false); this.noDeeper.set(false); }
  }
  /** Step back to the country (0), the region (1) or the district (2). */
  back(i: number) { if (i === 0) this.choose(1, ''); else this.choose(i, this.chosen()[i - 1]!); }
  pickOnMap(id: string) { this.choose(this.levels().length, id === this.selected() ? '' : id); }
  private async load(level: number, parent = this.chosen()[level - 2]) {
    if (level > 3) return;
    const mine = ++this.request;
    this.loading.set(true); this.error.set(''); this.noDeeper.set(false);
    try {
      const l = await api.areas(this.iso(), level, parent);
      if (mine !== this.request) return;
      if (l?.units.length) this.levels.set([...this.levels().slice(0, level - 1), l]); else this.noDeeper.set(true);
    } catch { if (mine === this.request) this.error.set('load'); }
    if (mine === this.request) this.loading.set(false);
  }
  async start() {
    const [region, district, tehsil] = this.chosen();
    if (!region || this.sending()) return;
    if (!ai()) { this.askKey.set(true); document.querySelector('key-panel')?.scrollIntoView({ block: 'center' }); return; }
    this.sending.set(true); this.error.set('');
    try {
      const { id } = await api.create({ iso: this.iso(), region, district, tehsil, locality: this.locality(), budget: this.budget(), skills: this.skills(), lang: lang() }, ai());
      this.open.emit(id);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'busy') { this.busyId.set(e.id ?? ''); this.error.set('busy'); }
      else if (e instanceof ApiError && isAiError(e.code)) this.error.set(e.code);
      else this.error.set('load');
    }
    this.sending.set(false);
  }
}
