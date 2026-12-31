import { Component, effect, signal } from '@angular/core';
import { api, type Summary, type Unit } from './api';
import { AreaMap } from './area-map';
import { lang, setLang, t, type Lang } from './i18n';
import { Picker } from './picker';
import { ReportView } from './report-view';
import { LandStage, stage } from './stage';

@Component({
  selector: 'app-root',
  imports: [Picker, ReportView, AreaMap, LandStage],
  template: `
    <land-stage />
    <nav>
      <a class="brand" href="#/">{{ t('brand') }}</a>
      <a class="link" href="#/" [attr.aria-current]="route() === '' ? 'page' : null">{{ t('newSearch') }}</a>
      <a class="link" href="#/reports" [attr.aria-current]="route() === 'reports' ? 'page' : null">{{ t('myReports') }}</a>
      <div class="langs" role="group" aria-label="Language">
        @for (l of langs; track l[0]) { <button type="button" [attr.lang]="l[0]" [attr.aria-pressed]="l[0] === lang()" (click)="setLang(l[0])">{{ l[1] }}</button> }
      </div>
    </nav>
    <main>
      @if (reportId(); as id) { <report-view [id]="id" /> }
      @else if (route() === 'reports') {
        <section class="saved onsky"><h1>{{ t('myReports') }}</h1>
          @if (failed()) { <p class="error" role="alert">{{ t('loadFail') }}</p> }
          <div class="lands">
            @for (r of saved() ?? []; track r.id) {
              <a [href]="'#/r/' + r.id">
                <span class="shape">@if (shapes()[r.id]; as u) { <area-map [units]="[u]" [selected]="u.id" [pickable]="false" /> }</span>
                <strong class="latin">{{ r.path.at(-1) }}</strong>
                <span>{{ [r.path.slice(0, -1).reverse().join(', '), r.country].join(', ').replace(remove, '') }}</span>
                <span>{{ r.status === 'done' ? r.ideas + ' ' + t('nIdeas') : t(r.status === 'failed' ? 'failed' : 'running') }}, <bdi>{{ date(r.createdAt) }}</bdi></span>
              </a>
            }
          </div>
          @if (saved()?.length === 0) { <p>{{ t('noReports') }} <a href="#/">{{ t('newSearch') }}</a></p> }
        </section>
      } @else { <area-picker (open)="go($event)" /> }
    </main>`,
  styles: `
    main { position: relative; pointer-events: none; }
    nav { position: absolute; z-index: 5; inset: 0 0 auto; display: flex; flex-wrap: wrap; align-items: center; gap: .25rem 1.75rem; padding: 1.4rem var(--edge); color: var(--on-sky); }
    .brand { font-weight: 750; font-size: 1.3rem; text-decoration: none; margin-inline-end: .5rem; }
    .link { text-decoration: none; padding: .2rem 0; border-bottom: 2px solid transparent; } .link:hover, .link[aria-current] { border-color: currentColor; }
    .langs { margin-inline-start: auto; display: flex; } .langs button { border-color: transparent; font-weight: 400; padding: .2rem .8rem; line-height: 1.6; } .langs button:hover { background: transparent; border-color: currentColor; } .langs [aria-pressed=true] { border-color: currentColor; font-weight: 600; }
    .langs [lang=ur] { font-family: 'Noto Nastaliq Urdu', serif; font-size: .9rem; } .langs :not([lang=ur]) { font-family: var(--latin); }
    .saved { pointer-events: auto; color: var(--on-sky); min-height: 100dvh; padding: 8.5rem var(--edge) 5rem; }
    h1 { font-size: clamp(2.6rem, 6vw, 5.5rem); font-stretch: 118%; font-weight: 250; line-height: 1; margin: 0 0 3.5rem; letter-spacing: -.02em; } :host-context([lang=ur]) h1 { line-height: 2; font-size: 2.6rem; font-weight: 400; margin-bottom: 1.5rem; }
    .lands { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr)); gap: 4rem 3rem; }
    .lands > a { display: grid; align-content: start; text-decoration: none; line-height: 1.5; }
    .shape { display: block; height: 13rem; margin-bottom: 1.25rem; transition: transform .35s cubic-bezier(.2, .8, .2, 1); filter: drop-shadow(0 10px 0 #7a4a2b) drop-shadow(0 7px 0 #4a3222); } a:hover .shape { transform: translateY(-12px); } .shape area-map { height: 100%; --pick: #93ad55; --edge-line: #f6e9c8; }
    .lands strong { font-size: 2.2rem; line-height: 1.1; font-stretch: 115%; font-weight: 350; overflow-wrap: anywhere; }
    @media (max-width: 860px) { nav { padding: 1rem var(--edge); gap: .1rem .75rem; } .brand { margin: 0; } .link { order: 1; } .link + .link { margin-inline-start: .5rem; } .langs button { padding-inline: .5rem; font-size: .95rem; } }
    @media print { nav { display: none; } }
  `,
})
export class App {
  t = t; lang = lang; setLang = setLang; remove = /^, /;
  langs: [Lang, string][] = [['en', 'English'], ['ur-Latn', 'Roman Urdu'], ['ur', 'اردو']];
  route = signal(this.read());
  saved = signal<Summary[] | null>(null);
  shapes = signal<Record<string, Unit>>({});
  failed = signal(false);
  reportId = () => /^r\/([0-9a-f-]{36})$/.exec(this.route())?.[1] ?? '';

  constructor() {
    addEventListener('hashchange', () => { this.route.set(this.read()); scrollTo(0, 0); });
    effect(() => {
      document.documentElement.lang = lang();
      document.documentElement.dir = lang() === 'ur' ? 'rtl' : 'ltr';
    });
    effect(() => { if (!this.reportId()) document.title = (this.route() === 'reports' ? t('myReports') + ' | ' : '') + t('brand'); });
    effect(() => {
      if (this.route() !== 'reports') return;
      stage.clear(); stage.sky.set('dusk');
      this.failed.set(false);
      api.reports().then((r) => { this.saved.set(r); void this.draw(r); }, () => this.failed.set(true));
    });
  }
  /** The outline of each area. A report without one still works, only without its picture. */
  private async draw(all: Summary[]) {
    for (const r of all) {
      const level = r.ids?.length;
      if (!level || this.shapes()[r.id]) continue;
      const l = await api.areas(r.iso, level, r.ids[level - 2]).catch(() => null);
      const u = l?.units.find((x) => x.id === r.ids[level - 1]);
      if (u) this.shapes.update((s) => ({ ...s, [r.id]: u }));
    }
  }
  private read() { return location.hash.replace(/^#\/?/, ''); }
  go(id: string) { location.hash = '#/r/' + id; }
  date(s: string) { return new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
}
