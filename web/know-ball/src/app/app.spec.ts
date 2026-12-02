import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';

describe('App', () => {
  it('renders the brand and navigation', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/');
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.brand')?.textContent).toContain('KNOW BALL');
    // The same links on every page, with the current one marked.
    expect([...el.querySelectorAll('.bar nav a')].map((a) => a.textContent)).toEqual(['Games', 'Stats', 'About']);
    expect(el.querySelector('.bar nav a[aria-current="page"]')?.textContent).toBe('Games');
    expect(el.querySelector('.footer a[href="https://www.nathanzimmerman.com/"]')?.textContent).toBe('Nathan Zimmerman');
    expect(el.querySelector('.footer a[href="https://github.com/natezimm/know-ball"]')).not.toBeNull();
    expect([...el.querySelectorAll('.footer nav a')].map((a) => a.textContent)).toEqual(['About', 'Privacy', 'Your stats', 'Report a problem', 'GitHub']);
    expect(el.querySelector('.footer a[href="/about#privacy"]')).not.toBeNull();
    expect(el.querySelector('.footer .disclaimer')?.textContent).toBe('Not affiliated with or endorsed by the NBA, NFL, MLB or NHL.');
  });

  it('says so while the browser is offline', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.offline')).toBeNull();

    const online = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    window.dispatchEvent(new Event('offline'));
    await fixture.whenStable();
    expect(el.querySelector('.offline')?.textContent).toContain("You're offline");

    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    window.dispatchEvent(new Event('online'));
    await fixture.whenStable();
    expect(el.querySelector('.offline')).toBeNull();
    delete (navigator as { onLine?: boolean }).onLine;
    if (online) Object.defineProperty(Navigator.prototype, 'onLine', online);
  });

  it('offers a skip link that moves focus past the header without leaving the page', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    document.body.appendChild(el);

    const skip = el.querySelector<HTMLAnchorElement>('a.skip')!;
    expect(el.querySelector('a, button')).toBe(skip);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    skip.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el.querySelector('main'));
    el.remove();
  });
});
