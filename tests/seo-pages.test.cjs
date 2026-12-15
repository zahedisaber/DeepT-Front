// Run: node --test tests/seo-pages.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const { buildAll, SITE, DOCUMENTS } = require('../seo/build-pages.cjs');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const files = buildAll();
const htmlPages = Object.keys(files).filter((f) => f.endsWith('.html') && f !== 'index.html');
const app = read('app.js');

test('generated files are committed and up to date (run: node seo/build-pages.cjs)', () => {
    for (const [rel, content] of Object.entries(files)) {
        assert.ok(fs.existsSync(path.join(root, rel)), `${rel} missing`);
        assert.equal(read(rel), content, `${rel} is stale`);
    }
});

test('every page variant is an active DOCUMENT_REGISTRY label, and every active label has a page', () => {
    const registry = app.slice(app.indexOf('const DOCUMENT_REGISTRY'));
    const active = [...registry.matchAll(/label:\s*'([^']+)'[\s\S]*?active:\s*(true|false)/g)]
        .slice(0, 40).filter((m) => m[2] === 'true').map((m) => m[1]);
    assert.ok(active.length >= 17, `parsed only ${active.length} registry entries`);
    const variants = DOCUMENTS.flatMap((d) => d.variants);
    for (const v of variants) assert.ok(active.includes(v), `"${v}" is not an active registry label`);
    for (const a of active) assert.ok(variants.includes(a), `active document "${a}" has no SEO page variant`);
});

test('each page has one h1, a canonical matching its path, sane title/description, valid JSON-LD', () => {
    for (const rel of htmlPages) {
        const html = files[rel];
        const urlPath = '/' + rel.replace(/index\.html$/, '');
        assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${rel}: h1 count`);
        assert.ok(html.includes(`<link rel="canonical" href="${SITE}${urlPath}">`), `${rel}: canonical`);
        const title = html.match(/<title>([^<]+)<\/title>/)[1];
        assert.ok(title.length >= 30 && title.length <= 90, `${rel}: title length ${title.length}`);
        const desc = html.match(/<meta name="description" content="([^"]+)">/)[1];
        assert.ok(desc.length >= 80 && desc.length <= 200, `${rel}: description length ${desc.length}`);
        const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
        assert.ok(blocks.length >= 1, `${rel}: no JSON-LD`);
        for (const b of blocks) JSON.parse(b[1]);
    }
});

test('titles and descriptions are unique across pages', () => {
    const seen = new Map();
    for (const rel of htmlPages) {
        for (const re of [/<title>([^<]+)<\/title>/, /<meta name="description" content="([^"]+)">/]) {
            const v = files[rel].match(re)[1];
            assert.ok(!seen.has(v), `${rel} duplicates ${seen.get(v)}: ${v}`);
            seen.set(v, rel);
        }
    }
});

test('internal links resolve to a generated page, a real file, or an SPA route', () => {
    const spaRoutes = ['/', '/login', '/signup', '/terms', '/about'];
    const exists = (u) => {
        const p = u.split(/[?#]/)[0];
        if (spaRoutes.includes(p)) return true;
        const rel = p.replace(/^\//, '') + (p.endsWith('/') ? 'index.html' : '');
        return rel in files || fs.existsSync(path.join(root, rel));
    };
    for (const [rel, html] of Object.entries(files)) {
        if (!rel.endsWith('.html')) continue;
        for (const m of html.matchAll(/href="(\/[^"]*)"/g)) assert.ok(exists(m[1]), `${rel}: broken link ${m[1]}`);
    }
});

test('SEO page paths never shadow an SPA route, and robots.txt does not block them', () => {
    const router = app.slice(app.indexOf('function applyRouteForPath'), app.indexOf("window.addEventListener('popstate'"));
    const routes = [...router.matchAll(/path === '([^']+)'/g)].map((m) => m[1]);
    const disallows = read('robots.txt').split('\n').filter((l) => l.startsWith('Disallow:')).map((l) => l.slice(9).trim());
    for (const [u] of read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)) {
        const p = u.replace('<loc>', '').replace('</loc>', '').replace(SITE, '');
        if (p === '/') continue;
        for (const r of routes) assert.ok(!p.startsWith(r + '/') && p !== r, `${p} collides with SPA route ${r}`);
        for (const d of disallows) assert.ok(!p.startsWith(d.replace('*', '')), `${p} is blocked by robots.txt (${d})`);
    }
});

test('landing page: canonical, parseable JSON-LD, and Offer price matches the pricing card', () => {
    const html = read('index.html');
    assert.ok(html.includes('<link rel="canonical" href="https://www.deept.ir/">'));
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((b) => JSON.parse(b[1]));
    const graph = blocks.find((b) => b['@graph'])['@graph'];
    const price = graph.find((n) => n['@type'] === 'SoftwareApplication').offers.price;
    const card = html.match(/<div class="pricing-price">([۰-۹،]+)/)[1]
        .replace(/[۰-۹]/g, (c) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/،/g, '');
    assert.equal(price, card, 'JSON-LD Offer price drifted from the visible pricing card');
    assert.ok(blocks.some((b) => b['@type'] === 'FAQPage'), 'landing FAQPage JSON-LD missing');
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, 'landing h1 count');
});

test('calendar: Jalali <-> Gregorian round-trips for every day 1300-1500 and hits known dates', () => {
    const window = {};
    const doc = { getElementById: () => null, addEventListener() {}, body: { setAttribute() {}, getAttribute() {} } };
    new Function('window', 'document', 'localStorage', 'navigator', read('pages.js'))(window, doc, { getItem: () => null }, {});
    const { j2g, g2j, isJalaliLeap } = window.DeepTCalendar;
    assert.deepEqual(j2g(1405, 1, 1), { gy: 2026, gm: 3, gd: 21 });
    assert.deepEqual(j2g(1375, 6, 15), { gy: 1996, gm: 9, gd: 5 });  // Nowruz 1375 = 20 Mar 1996
    assert.deepEqual(g2j(2026, 12, 14), { jy: 1405, jm: 9, jd: 23 });
    assert.equal(isJalaliLeap(1403), true);
    assert.equal(isJalaliLeap(1404), false);
    let prev = null;
    for (let y = 1300; y <= 1500; y++) {
        for (let m = 1; m <= 12; m++) {
            const days = m <= 6 ? 31 : (m < 12 ? 30 : (isJalaliLeap(y) ? 30 : 29));
            for (let d = 1; d <= days; d++) {
                const g = j2g(y, m, d);
                assert.deepEqual(g2j(g.gy, g.gm, g.gd), { jy: y, jm: m, jd: d });
                const t = Date.UTC(g.gy, g.gm - 1, g.gd);
                if (prev !== null) assert.equal(t - prev, 86400000, `gap at ${y}/${m}/${d}`);
                prev = t;
            }
        }
    }
});

test("app.js j2g (landing + home date converter) and pages.js agree with Intl's Persian calendar, 1300-1500", () => {
    const start = app.indexOf('const _JAL_BREAKS');
    const end = app.indexOf('/* ============ SECTION: DATE TOOL + QUICK-START PIPELINE');
    assert.ok(start > 0 && end > start, 'app.js calendar block not found');
    const appJ2g = new Function(app.slice(start, end) + '; return j2g;')();
    const window = {};
    const doc = { getElementById: () => null, addEventListener() {}, body: { setAttribute() {}, getAttribute() {} } };
    new Function('window', 'document', 'localStorage', 'navigator', read('pages.js'))(window, doc, { getItem: () => null }, {});
    const { g2j } = window.DeepTCalendar;
    const fmt = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
    const persianOf = (t) => {
        const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
        return { jy: parseInt(p.year, 10), jm: parseInt(p.month, 10), jd: parseInt(p.day, 10) };
    };
    // Walk every Gregorian day from Nowruz 1300 to the end of 1500.
    for (let t = Date.UTC(1921, 2, 21); t < Date.UTC(2122, 2, 21); t += 86400000) {
        const d = new Date(t), ref = persianOf(t);
        assert.deepEqual(g2j(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), ref);
        assert.deepEqual(appJ2g(ref.jy, ref.jm, ref.jd), { gy: d.getUTCFullYear(), gm: d.getUTCMonth() + 1, gd: d.getUTCDate() },
            `app.js j2g(${ref.jy}/${ref.jm}/${ref.jd})`);
    }
});

test('sitemap.xml is well-formed enough for XML parsers; robots.txt is plain ASCII', () => {
    const xml = files['sitemap.xml'];
    assert.ok(xml.startsWith('<?xml '), 'XML declaration must be the very first bytes');
    // XML forbids "--" inside a comment; browsers and Google reject the file.
    for (const [, body] of xml.matchAll(/<!--([\s\S]*?)-->/g)) assert.ok(!body.includes('--'), `"--" in sitemap comment: ${body}`);
    assert.equal((xml.match(/<url>/g) || []).length, (xml.match(/<\/url>/g) || []).length);
    // Served without a charset, so any non-ASCII byte shows up as mojibake.
    assert.ok(/^[\x00-\x7F]*$/.test(read('robots.txt')), 'robots.txt must be ASCII');
});

test('every absolute deept.ir URL uses the canonical www host (deept.ir 301s to www)', () => {
    const all = { ...files, 'robots.txt': read('robots.txt') };
    for (const [rel, content] of Object.entries(all)) {
        const bad = content.match(/https?:\/\/deept\.ir[^\s"'<]*/g);
        assert.equal(bad, null, `${rel} links to the redirecting host: ${bad && bad[0]}`);
    }
});

test('llms.txt follows llmstxt.org shape, keeps the draft disclaimer, and links only to real pages', () => {
    for (const rel of ['llms.txt', 'llms-full.txt']) {
        const txt = files[rel];
        assert.ok(txt.startsWith('# DeepT'), `${rel}: must start with an H1`);
        assert.match(txt, /\n> /, `${rel}: needs a blockquote summary`);
        assert.match(txt, /does not itself issue official or certified translations/, `${rel}: draft disclaimer missing`);
        for (const [, u] of txt.matchAll(/\]\((https:\/\/www\.deept\.ir[^)]*)\)/g)) {
            const p = u.replace('https://www.deept.ir', '').split('#')[0];
            const rel2 = p === '/' ? 'index.html' : p.replace(/^\//, '') + (p.endsWith('/') ? 'index.html' : '');
            assert.ok(rel2 in files, `${rel}: links to missing ${u}`);
        }
    }
    for (const d of DOCUMENTS) assert.ok(d.en, `${d.slug}: missing English name (en) for llms.txt`);
});

test('robots.txt: AI crawlers are welcome AND still get the app-route Disallows (one shared group)', () => {
    const lines = read('robots.txt').split('\n').filter((l) => l && !l.startsWith('#'));
    let seenRule = false;
    for (const l of lines) {
        if (l.startsWith('User-agent') && seenRule) assert.fail(`a second group starts at "${l}": its crawlers would skip the Disallows`);
        if (l.startsWith('Disallow')) seenRule = true;
    }
    for (const bot of ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended', 'Bingbot']) {
        assert.ok(lines.includes(`User-agent: ${bot}`), `${bot} not listed`);
    }
});

test('IndexNow: key file is served at the root and every sitemap URL maps back from its file', () => {
    const { urlForFile, KEY, HOST } = require('../seo/indexnow.cjs');
    assert.match(KEY, /^[a-f0-9]{32}$/);
    assert.equal(read(`${KEY}.txt`), KEY, 'key file content must be exactly the key');
    const fromFiles = Object.keys(files).map(urlForFile).filter(Boolean).sort();
    const inSitemap = [...files['sitemap.xml'].matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
    assert.deepEqual(fromFiles, inSitemap);
    assert.ok(inSitemap.every((u) => u.startsWith(`https://${HOST}/`)));
    assert.equal(urlForFile('app.js'), null);
    assert.equal(urlForFile('sitemap.xml'), null);
});
