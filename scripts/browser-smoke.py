"""Isolated UI smoke tests: real browser, local static assets, synthetic API responses."""
import argparse
import json
import mimetypes
import re
from pathlib import Path
from urllib.parse import urlsplit, unquote, parse_qs
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
OUTPUT = ROOT / 'browser-test-results'
VIEWPORTS = [(320, 568), (375, 667), (390, 844), (430, 932),
             (768, 1024), (1024, 768), (1280, 800), (844, 390)]
LISTINGS = [dict(id=i, title=f'Synthetic textbook {i}', price_cents=2500,
                 condition='good', category='textbooks', photo_urls=[],
                 status='active') for i in range(1, 13)]


class Fixtures(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send_data(self, status, data, mime):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def json_response(self, status, data):
        self.send_data(status, json.dumps(data).encode(), 'application/json')

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == '/api/listings':
            q = parse_qs(url.query).get('search', [''])[0].lower()
            return self.json_response(200, [x for x in LISTINGS if q in x['title'].lower()])
        if url.path == '/api/listings/filters':
            return self.json_response(200, dict(departments=['CS'], courses=['101'], editions=['1']))
        if url.path.startswith('/api/'):
            return self.json_response(401, {'error': 'Synthetic guest session.'})
        file = (PUBLIC / unquote(url.path).lstrip('/')).resolve()
        if url.path == '/':
            file = PUBLIC / 'index.html'
        if not file.is_relative_to(PUBLIC) or not file.is_file():
            return self.send_data(404, b'Not found', 'text/plain')
        self.send_data(200, file.read_bytes(), mimetypes.guess_type(file)[0] or 'application/octet-stream')

    def reject_write(self):
        self.json_response(405, {'error': 'Fixture server does not permit writes.'})

    do_POST = do_PUT = do_PATCH = do_DELETE = reject_write


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chromium', 'firefox'], default='chromium')
    parser.add_argument('--executable', help='Optional local browser executable')
    parser.add_argument('--static-only', action='store_true', help='Run the offline layout sweep only')
    args = parser.parse_args()
    output = OUTPUT / datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    output.mkdir(parents=True, exist_ok=False)
    server = None
    worker = None
    origin = None
    if not args.static_only:
        server = ThreadingHTTPServer(('127.0.0.1', 0), Fixtures)
        origin = f'http://127.0.0.1:{server.server_port}'
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
    results = []

    def run(name, page, check):
        try:
            check()
            results.append({'test': name, 'passed': True})
        except Exception as exc:
            result = {'test': name, 'passed': False, 'error': str(exc)}
            results.append(result)
            print(f'FAIL {name}: {exc}', flush=True)
            try:
                file = output / f'failure-{len(results)}.png'
                page.screenshot(path=str(file), timeout=3000)
                result['screenshot'] = file.name
            except Exception:
                pass

    def context_for(browser, static=False):
        context = browser.new_context(service_workers='block')
        context.set_default_timeout(5000)
        def isolate(route):
            url = urlsplit(route.request.url)
            if not static and f'{url.scheme}://{url.netloc}' == origin:
                route.continue_()
            else:
                route.abort()
        context.route('**/*', isolate)
        return context

    def no_overflow(page):
        dimensions = page.evaluate('''() => ({client:document.documentElement.clientWidth,
            scroll:document.documentElement.scrollWidth})''')
        assert dimensions['scroll'] <= dimensions['client'] + 1, dimensions

    try:
        with sync_playwright() as p:
            options = {'executable_path': args.executable} if args.executable else {}
            browser = getattr(p, args.browser).launch(**options)
            # Disable only application scripts during layout sweeps. Actual JS runs in the interaction phase.
            static = context_for(browser, static=True)
            page = static.new_page()
            for file in sorted(PUBLIC.glob('*.html')):
                html = re.sub(r'<script\b[^>]*>.*?</script>', '', file.read_text(encoding='utf-8'), flags=re.S | re.I)
                def inline_css(match):
                    path = (PUBLIC / match.group(1).lstrip('/')).resolve()
                    return '<style>' + path.read_text(encoding='utf-8') + '</style>' if path.is_relative_to(PUBLIC) and path.is_file() else ''
                html = re.sub(r'<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>', inline_css, html)
                page.set_content(html, wait_until='domcontentloaded')
                for w, h in VIEWPORTS:
                    page.set_viewport_size({'width': w, 'height': h})
                    for size in ('default', 'large', 'extra'):
                        for theme in ('light', 'dark'):
                            def layout():
                                page.evaluate('''([size,theme])=>{document.documentElement.dataset.textSize=size;
                                    document.documentElement.dataset.theme=theme;}''', [size, theme])
                                no_overflow(page)
                            run(f'{file.name} {w}x{h} {size} {theme}', page, layout)
            static.close()
            print(f'Static layout checks: {sum(x["passed"] for x in results)}/{len(results)}', flush=True)
            if not args.static_only:
                live = context_for(browser)
                page = live.new_page()
                page.set_viewport_size({'width': 390, 'height': 844})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))

                def browse():
                    page.goto(origin + '/browse.html')
                    expect(page.locator('#listingResults .listing-tile')).to_have_count(12)
                    page.locator('#filterToggle').click()
                    expect(page.locator('#filters')).to_be_visible()
                    page.locator('#filterToggle').click()
                    expect(page.locator('#filters')).to_be_hidden()
                    page.locator('#searchInput').fill('Synthetic textbook 12')
                    expect(page.locator('#listingResults .listing-tile')).to_have_count(1)
                    expect(page.locator('#resultCount')).to_have_text('1 result')
                    page.locator('#searchInput').fill('not in fixtures')
                    expect(page.locator('#resultCount')).to_have_text('0 results')
                    expect(page.locator('#listingResults')).to_contain_text('No matching listings found.')
                    page.locator('#searchInput').fill('')
                    expect(page.locator('#listingResults .listing-tile')).to_have_count(12)
                run('Browse search, empty state and filters', page, browse)

                def validation_and_retry():
                    page.goto(origin + '/browse.html')
                    expect(page.locator('#listingResults .listing-tile')).to_have_count(12)
                    page.locator('#filterToggle').click()
                    searches = []
                    fail_next = [False]
                    def search_route(route):
                        url = urlsplit(route.request.url)
                        if url.path != '/api/listings':
                            return route.fallback()
                        searches.append(url.query)
                        if fail_next[0]:
                            fail_next[0] = False
                            return route.fulfill(status=503, json={'error':'Synthetic failure'})
                        route.fallback()
                    page.route(origin + '/api/listings**', search_route)
                    try:
                        page.locator('#minPrice').fill('50')
                        page.locator('#maxPrice').fill('20')
                        page.locator('#maxPrice').press('Tab')
                        expect(page.locator('#price-error')).to_contain_text('Minimum price cannot exceed maximum price.')
                        expect(page.locator('#minPrice')).to_have_attribute('aria-invalid', 'true')
                        expect(page.locator('#resultCount')).to_have_text('Check price filters')
                        assert not any('minPrice=50' in q and 'maxPrice=20' in q for q in searches), searches
                        fail_next[0] = True
                        page.locator('#clearFilters').click()
                        expect(page.locator('#retryListings')).to_be_visible()
                        expect(page.locator('#resultCount')).to_have_text('Search unavailable')
                        page.locator('#retryListings').click()
                        expect(page.locator('#listingResults .listing-tile')).to_have_count(12)
                        expect(page.locator('#retryListings')).to_be_hidden()
                        expect(page.locator('#listingResults')).to_have_attribute('aria-busy', 'false')
                        expect(page.locator('#searchInput')).to_be_focused()
                    finally:
                        page.unroute(origin + '/api/listings**', search_route)
                run('Price validation and retry after a synthetic search failure', page, validation_and_retry)

                def guest_requests():
                    paths = []
                    def record(request):
                        paths.append(urlsplit(request.url).path)
                    page.on('request', record)
                    try:
                        page.goto(origin + '/browse.html')
                        expect(page.locator('#listingResults .listing-tile')).to_have_count(12)
                        expect(page.locator('.wishlist-heart').first).to_be_enabled()
                        page.locator('.wishlist-heart').first.click()
                        expect(page.locator('#browse-save-status a')).to_have_attribute('href', '/login.html')
                        page.locator('#searchInput').fill('Synthetic textbook 12')
                        expect(page.locator('#listingResults .listing-tile')).to_have_count(1)
                        expect(page.locator('.wishlist-heart')).to_be_enabled()
                        assert paths.count('/api/auth/me') == 1, paths
                        assert not any(x.startswith('/api/discovery/') or x == '/api/notifications/count' for x in paths), paths
                    finally:
                        page.remove_listener('request', record)
                run('Guest browsing avoids protected requests and offers a login link', page, guest_requests)

                def stacking():
                    page.goto(origin + '/browse.html')
                    expect(page.locator('.wishlist-heart')).to_have_count(12)
                    for w, h in VIEWPORTS:
                        page.set_viewport_size({'width': w, 'height': h})
                        no_overflow(page)
                        # Scroll a heart into the middle of the fixed navigation and hit-test it.
                        hit = page.evaluate('''() => {const nav=document.querySelector('.bottom-nav');
                            const n=nav.getBoundingClientRect();
                            const target=n.top+n.height/2;
                            const max=document.documentElement.scrollHeight-innerHeight;
                            const heart=[...document.querySelectorAll('.wishlist-heart')].find(e=>{const r=e.getBoundingClientRect();const y=scrollY+r.top+r.height/2-target;return y>=0&&y<=max;});
                            if(!heart)return false;
                            const r=heart.getBoundingClientRect();
                            scrollBy({top:r.top+r.height/2-target,behavior:'instant'});
                            const h=heart.getBoundingClientRect(), v=nav.getBoundingClientRect();
                            const x=h.left+h.width/2,y=h.top+h.height/2;
                            return y>=v.top && y<v.bottom && !!document.elementFromPoint(x,y)?.closest('.bottom-nav');}''')
                        assert hit, f'Navigation stacking at {w}x{h}'
                run('Populated Browse layout and navigation stacking', page, stacking)

                def appearance():
                    page.set_viewport_size({'width': 390, 'height': 844})
                    page.goto(origin + '/settings.html')
                    page.locator('[data-appearance-settings] summary').click()
                    expect(page.locator('#a11y-size option')).to_have_count(3)
                    page.locator('#a11y-theme').select_option('dark')
                    page.locator('#a11y-size').select_option('extra')
                    expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
                    expect(page.locator('html')).to_have_attribute('data-text-size', 'extra')
                    page.goto(origin + '/browse.html')
                    expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
                    expect(page.locator('html')).to_have_attribute('data-text-size', 'extra')
                    expect(page.locator('#listingResults .listing-tile')).to_have_count(12)
                    no_overflow(page)
                    page.goto(origin + '/settings.html')
                    page.locator('[data-appearance-settings] summary').click()
                    page.locator('#a11y-reset').click()
                    expect(page.locator('html')).to_have_attribute('data-text-size', 'default')
                    expect(page.locator('#a11y-theme')).to_have_value('system')
                run('Appearance persistence and reset', page, appearance)

                def keyboard():
                    page.goto(origin + '/browse.html')
                    page.keyboard.press('Tab')
                    expect(page.locator('.a11y-skip')).to_be_focused()
                    page.keyboard.press('Enter')
                    expect(page.locator('main')).to_be_focused()
                run('Keyboard skip navigation', page, keyboard)
                def no_page_errors():
                    assert not errors, errors
                run('No uncaught application errors in smoke flows', page, no_page_errors)
                live.close()
            browser.close()
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()
            worker.join(timeout=5)
        (output / 'report.json').write_text(json.dumps({
            'browser': args.browser, 'mode': 'static-only' if args.static_only else 'fixture-smoke',
            'results': results}, indent=2), encoding='utf-8')
    passed = sum(x['passed'] for x in results)
    print(f'{"Static-only" if args.static_only else "Browser smoke"}: {passed}/{len(results)} passed. Report: {output / "report.json"}')
    return 0 if results and passed == len(results) else 1


if __name__ == '__main__':
    raise SystemExit(main())
