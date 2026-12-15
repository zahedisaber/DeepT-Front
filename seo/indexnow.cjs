#!/usr/bin/env node
/* ══════════════════════════════════════════════════════════════════════
   IndexNow: tells Bing (which powers ChatGPT search and Copilot), Yandex,
   Seznam and Naver that public pages changed, so they recrawl in minutes
   instead of weeks. Run by .github/workflows/deploy-main.yml after each
   production deploy, with the files that the push changed:

     node seo/indexnow.cjs <changed-file>...     ping the matching URLs
     node seo/indexnow.cjs --all                 ping every sitemap URL
     node seo/indexnow.cjs --dry-run ...         print, send nothing

   The key is public by design: search engines verify it by fetching
   https://www.deept.ir/<KEY>.txt (committed at the repo root).
   ══════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HOST = 'www.deept.ir';
const KEY = '209427e426c479a5fc13a42a61a1c769';

// Map a changed repo file to the public URL it affects, or null.
function urlForFile(file) {
    const f = file.replace(/\\/g, '/').replace(/^\.\//, '');
    if (f === 'index.html') return `https://${HOST}/`;
    const m = f.match(/^((?:documents\/[a-z0-9-]+|documents|date-converter|translation-office-software))\/index\.html$/);
    return m ? `https://${HOST}/${m[1]}/` : null;
}

function sitemapUrls() {
    const xml = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
    return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
}

async function main(argv) {
    const dry = argv.includes('--dry-run');
    const args = argv.filter((a) => !a.startsWith('--'));
    const urls = argv.includes('--all') ? sitemapUrls() : [...new Set(args.map(urlForFile).filter(Boolean))];
    if (!urls.length) { console.log('IndexNow: no public page changed; nothing to send.'); return; }
    console.log(`IndexNow: ${urls.length} URL(s)\n  ${urls.join('\n  ')}`);
    if (dry) return;
    const res = await fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: urls })
    });
    // 200/202 = accepted. Anything else is logged but never fails the deploy.
    console.log(`IndexNow: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
}

if (require.main === module) main(process.argv.slice(2)).catch((e) => console.log('IndexNow error (ignored):', e.message));
module.exports = { urlForFile, sitemapUrls, KEY, HOST };
