import { Component, computed, effect, ElementRef, inject, input, signal, untracked } from '@angular/core';
import { AiSettings, api, ApiError, Provider } from './api';
import { fill, has, t } from './i18n';

const NAME = 'ai';
function stored(): AiSettings | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(NAME) ?? localStorage.getItem(NAME) ?? 'null');
    return v?.provider && v.model ? v : null;
  } catch { return null; }
}
/** The user's own service, model and keys. Kept in this tab, or in this browser if they ask for it. */
export const ai = signal<AiSettings | null>(stored());
export const providers = signal<Provider[]>([]);
void api.config().then((c) => providers.set(c.providers), () => {});

export const providerOf = (id: string | undefined) => providers().find((p) => p.id === (id ?? 'anthropic'));
/** Shown name of a service. Custom services have no name of their own. */
export const nameOf = (id: string | undefined) => id === 'custom' ? t('k_custom') : providerOf(id)?.name ?? t('k_custom');
export const isAiError = (code: string) => has('e_' + code);
export const aiError = (code: string, provider: string | undefined) => fill('e_' + code, nameOf(provider));

function forget() { sessionStorage.removeItem(NAME); localStorage.removeItem(NAME); ai.set(null); }
function keep(s: AiSettings, remember: boolean) { forget(); (remember ? localStorage : sessionStorage).setItem(NAME, JSON.stringify(s)); ai.set(s); }

@Component({
  selector: 'key-panel',
  template: `
      <fieldset [class.ask]="ask() && !ai() && !prov()">
        <legend>{{ t('k_title') }}</legend>
        @if (ai(); as s) {
          <p class="saved"><span>{{ nameOf(s.provider) }}, <bdi>{{ s.model }}</bdi>@if (s.key) {<br><span class="hint">{{ t('k_saved') }} <bdi>…{{ s.key.slice(-4) }}</bdi></span>}</span>
            <button type="button" (click)="change()">{{ t('k_change') }}</button> <button type="button" (click)="remove()">{{ t('k_remove') }}</button></p>
        } @else {
          <p>{{ t('k_why') }}</p>
          @if (prov(); as p) {
            <div class="picked"><span><strong>{{ nameOf(p.id) }}</strong><br><span class="hint">{{ about(p) }}</span></span><button type="button" (click)="reset()">{{ t('k_change') }}</button></div>
          } @else {
            <div class="tiles" role="group" [attr.aria-label]="t('k_provider')">
              @for (p of providers(); track p.id) { <button type="button" (click)="pick(p.id); focus('input')"><strong>{{ nameOf(p.id) }}</strong><span>{{ about(p) }}</span></button> }
            </div>
          }
          @if (prov(); as p) {
            @if (p.id === 'custom') {
              <label>{{ t('k_address') }} <input type="url" dir="ltr" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1" [value]="baseUrl()" (input)="baseUrl.set(val($event)); edited()" (keydown.enter)="enter($event)"></label>
              <p class="hint">{{ t('k_addressHint') }}</p>
            }
            @if (p.id === 'ollama') { <p class="hint">{{ t('k_ollama') }}</p> }
            @else {
              <label>{{ t(p.needsKey ? 'k_label' : 'k_labelOptional') }}
                <input type="password" autocomplete="off" spellcheck="false" dir="ltr" [value]="key()" (input)="key.set(val($event)); edited()" (keydown.enter)="enter($event)"></label>
              @if (p.keyUrl) { <p class="under"><a [href]="p.keyUrl" target="_blank" rel="noopener noreferrer">{{ fill('k_get', p.name) }}</a></p> }
            }
            @if (models(); as list) {
              <label>{{ t('k_model') }}
                <input class="model" dir="ltr" autocomplete="off" spellcheck="false" [value]="model()" (focus)="browse.set(true)" (input)="model.set(val($event)); browse.set(true); error.set('')" (keydown.escape)="browse.set(false)" (keydown.enter)="enter($event)"></label>
              @if (browse() && matches().length) {
                <ul class="models" dir="ltr" [attr.aria-label]="t('k_model')">@for (m of matches(); track m) { <li><button type="button" [attr.aria-pressed]="m === model()" (click)="model.set(m); browse.set(false); error.set('')">{{ m }}</button></li> }</ul>
              }
              <p class="hint">{{ list.length ? t('k_modelHint') : t('k_modelNone') }}</p>
              @if (p.search !== 'own') {
                <label>{{ t(p.search === 'tavily' ? 'k_search' : 'k_searchOptional') }}
                  <input type="password" autocomplete="off" spellcheck="false" dir="ltr" placeholder="tvly-..." [value]="searchKey()" (input)="searchKey.set(val($event)); error.set('')" (keydown.enter)="enter($event)"></label>
                <p class="hint">{{ fill(p.search === 'tavily' ? 'k_searchWhy' : 'k_searchGemini', nameOf(p.id)) }} <a href="https://app.tavily.com/home" target="_blank" rel="noopener noreferrer">{{ fill('k_get', 'Tavily') }}</a></p>
              }
              <label class="tick"><input type="checkbox" [checked]="remember()" (change)="remember.set($any($event.target).checked)"> {{ t('k_remember') }}</label>
            }
            <button type="button" class="next" [disabled]="!ready() || busy()" (click)="next()">{{ t(busy() ? 'k_checking' : models() ? 'k_save' : 'k_models') }}</button>
            @if (models() && !error()) { <p class="hint">{{ t('k_test') }}</p> }
          }
          @if (error()) { <p class="bad" role="alert">{{ aiError(error(), id()) }}</p> }
          @else if (ask() && !prov()) { <p class="bad" role="alert">{{ t('k_first') }}</p> }
          @if (prov(); as p) { @if (p.id !== 'ollama') { <p class="hint">{{ fill('k_safe', nameOf(p.id)) }}</p> } }
        }
      </fieldset>`,
  styles: `
    fieldset { border: 0; padding: 0; margin: 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: .8rem; justify-items: start; } fieldset.ask { border-inline-start: 4px solid var(--stop); padding-inline-start: 1rem; }
    legend { font-size: 1.3rem; font-weight: 650; padding: 0; } p { margin: 0; } label { display: grid; gap: .3rem; font-weight: 600; width: 100%; } .under { margin-top: -.4rem; }
    .tiles { display: grid; grid-template-columns: 1fr 1fr; width: 100%; border: 1px solid var(--muted); border-radius: 10px; overflow: hidden; gap: 1px; background: var(--line); }
    .tiles button { border: 0; border-radius: 0; background: var(--paper); text-align: start; padding: .6rem .8rem; line-height: 1.3; display: grid; align-content: start; } .tiles button:hover { background: var(--mist); } .tiles button:focus-visible { outline-offset: -3px; } .tiles button:last-child:nth-child(odd) { grid-column: 1 / -1; } .tiles span { font-weight: 400; font-size: .9rem; color: var(--muted); } :host-context([lang=ur]) .tiles button { line-height: 2; }
    .picked, .saved { display: flex; flex-wrap: wrap; gap: .5rem .75rem; align-items: center; width: 100%; background: var(--mist); border-radius: 10px; padding: .7rem .9rem; } .picked > span, .saved > span { flex: 1 1 12rem; overflow-wrap: anywhere; } .picked button:hover, .saved button:hover { background: var(--mist-deep); }
    .models { list-style: none; margin: -.4rem 0 0; padding: .3rem; width: 100%; max-height: 13rem; overflow: auto; border: 1px solid var(--muted); border-radius: 10px; } .models button { border: 0; width: 100%; text-align: start; font: 400 1rem/1.4 var(--latin); padding: .35rem .55rem; overflow-wrap: anywhere; } .models [aria-pressed=true] { background: var(--lamp); font-weight: 600; }
    .next { background: var(--ink); color: #fff; } .next:hover:not(:disabled) { background: var(--ink-deep); }
    .tick { display: flex; gap: .6rem; align-items: center; font-weight: 400; }
    .hint { color: var(--muted); font-size: .95rem; } .picked .hint, .saved .hint { color: var(--ink); } .bad { color: var(--stop); font-weight: 600; }`,
})
export class KeyPanel {
  /** Set when the user tried to go on without a key. */
  ask = input(false);
  t = t; fill = fill; ai = ai; providers = providers; nameOf = nameOf; aiError = aiError;
  id = signal(''); key = signal(''); baseUrl = signal(''); model = signal(''); searchKey = signal('');
  models = signal<string[] | null>(null);
  browse = signal(false);
  matches = computed(() => {
    const all = this.models() ?? [], q = this.model().trim().toLowerCase();
    return (all.includes(this.model()) ? all : all.filter((m) => m.toLowerCase().includes(q))).slice(0, 200);
  });
  remember = signal(false); busy = signal(false); error = signal('');
  prov = computed(() => providers().find((p) => p.id === this.id()));
  ready = computed(() => {
    const p = this.prov();
    if (!p || (p.needsKey && !this.key().trim()) || (p.id === 'custom' && !this.baseUrl().trim())) return false;
    return !this.models() || (!!this.model().trim() && (p.search !== 'tavily' || !!this.searchKey().trim()));
  });
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private request = 0;
  constructor() {
    // Another panel or tab state may set or clear the settings; an open form then starts clean.
    effect(() => { if (ai()) untracked(() => { this.request++; this.busy.set(false); }); });
  }
  val(e: Event) { return (e.target as HTMLInputElement).value; }
  enter(e: Event) { e.preventDefault(); void this.next(); }
  about(p: Provider) { return t(p.id === 'ollama' ? 'p_ollama' : 'p_' + p.search); }
  reset() { this.pick(''); this.focus('.tiles button'); }
  focus(sel: string) { setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(sel)?.focus()); }
  pick(id: string) { this.id.set(id); this.key.set(''); this.baseUrl.set(''); this.edited(); }
  /** A changed key or address makes the list of models out of date. */
  edited() { this.request++; this.busy.set(false); this.models.set(null); this.model.set(''); this.error.set(''); }
  change() {
    const s = ai()!;
    this.pick(s.provider); this.key.set(s.key); this.baseUrl.set(s.baseUrl); this.searchKey.set(s.searchKey);
    this.remember.set(!!localStorage.getItem(NAME));
    forget(); this.focus('input');
  }
  remove() { forget(); this.pick(''); this.searchKey.set(''); this.focus('.tiles button'); }
  async next() {
    if (!this.ready() || this.busy()) return;
    const mine = ++this.request, listing = !this.models();
    const s: AiSettings = { provider: this.id(), key: this.key().trim(), baseUrl: this.baseUrl().trim(), model: this.model().trim(), searchKey: this.prov()!.search === 'own' ? '' : this.searchKey().trim() };
    this.busy.set(true); this.error.set('');
    try {
      if (listing) {
        // A custom service may have no list; the model name is then typed by hand.
        const list: string[] = await api.models(s).catch((e): string[] => { if (s.provider === 'custom' && ['ai-unreachable', 'no-model'].includes(e.code)) return []; throw e; });
        if (mine !== this.request) return;
        const best = this.prov()?.suggested;
        this.models.set(list); this.model.set(best && list.includes(best) ? best : ''); this.focus('.model');
      } else {
        await api.checkAi(s);
        if (mine !== this.request) return;
        keep(s, this.remember()); this.key.set(''); this.searchKey.set('');
      }
    } catch (e) {
      if (mine !== this.request) return;
      this.error.set(e instanceof ApiError && isAiError(e.code) ? e.code : 'ai-unreachable');
    }
    this.busy.set(false);
  }
}
