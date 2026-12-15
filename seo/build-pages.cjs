#!/usr/bin/env node
/* ══════════════════════════════════════════════════════════════════════
   Generates the static, crawlable SEO pages + sitemap.xml.

     node seo/build-pages.cjs          write all generated files
     node seo/build-pages.cjs --check  exit 1 if any generated file is stale

   Why static files: index.html is a client-rendered SPA whose landing page
   shares one URL with the whole app. These pages are plain HTML (no
   Tailwind CDN, no app.js) so search engines index them instantly and they
   load fast on mobile. They live under paths the SPA router does not use
   (see applyRouteForPath in app.js), so they never shadow an app route.

   Edit seo/content.cjs (copy) or this file (layout) -- never the output.
   ══════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DOCUMENTS, LANDING_FAQ } = require('./content.cjs');

const ROOT = path.resolve(__dirname, '..');
// The server 301-redirects deept.ir -> www.deept.ir, so www is canonical.
// Canonicals, sitemap and JSON-LD must name the URL that answers 200.
const SITE = 'https://www.deept.ir';
const BRAND = 'DeepT';
// Bump when page content changes meaningfully (sitemap <lastmod>).
const LASTMOD = '2026-12-15';
// Bump to bust browser caches of pages.css / pages.js.
const ASSET_VERSION = '2';

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const fa = (s) => String(s).replace(/\d/g, (c) => FA_DIGITS[c]);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Strip tags for meta/JSON-LD text (content strings may hold simple <a> links).
const plain = (s) => String(s).replace(/<[^>]+>/g, '');
const jsonld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

/* ── Calendar (same algorithm as pages.js / app.js) ─────────────────── */
const { j2g } = (() => {
    const sandbox = { window: {}, document: { getElementById: () => null, addEventListener() {}, body: { setAttribute() {}, getAttribute() {} } }, localStorage: { getItem: () => null }, navigator: {} };
    const src = fs.readFileSync(path.join(ROOT, 'pages.js'), 'utf8');
    new Function('window', 'document', 'localStorage', 'navigator', src)(sandbox.window, sandbox.document, sandbox.localStorage, sandbox.navigator);
    return sandbox.window.DeepTCalendar;
})();
const FA_MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const FA_MONTHS_LATIN = ['Farvardin', 'Ordibehesht', 'Khordad', 'Tir', 'Mordad', 'Shahrivar', 'Mehr', 'Aban', 'Azar', 'Dey', 'Bahman', 'Esfand'];

/* ── Shared chrome ──────────────────────────────────────────────────── */
const NAV = [
    ['/documents/', 'مدارک قابل ترجمه'],
    ['/date-converter/', 'تبدیل تاریخ'],
    ['/translation-office-software/', 'نرم‌افزار دارالترجمه']
];

function header() {
    return `<header>
  <a href="/" class="header-wordmark en" aria-label="DeepT — صفحه اصلی">DEEPT</a>
  <nav class="header-nav" aria-label="منوی اصلی">
${NAV.map(([h, t]) => `    <a href="${h}" class="btn-ghost nav-links">${t}</a>`).join('\n')}
    <button type="button" class="theme-btn" onclick="toggleTheme()" id="themeBtn" aria-label="تغییر تم">🌙</button>
    <a href="/login" class="btn-ghost" rel="nofollow">ورود</a>
    <a href="/signup" class="btn-accent" rel="nofollow" style="text-decoration:none;">ثبت‌نام رایگان</a>
  </nav>
</header>`;
}

function footer() {
    return `<footer>
  <span class="copy">© ${fa(1405)} DeepT</span>
  <div class="footer-contact">
    <nav class="footer-links" aria-label="پیوندهای پایین صفحه">
      <a href="/">صفحه اصلی</a>
      <a href="/documents/">مدارک قابل ترجمه</a>
      <a href="/date-converter/">تبدیل تاریخ شمسی به میلادی</a>
      <a href="/translation-office-software/">نرم‌افزار مدیریت دارالترجمه</a>
      <a href="/terms">قوانین و مقررات</a>
      <a href="/about">درباره ما</a>
      <a href="mailto:support@deept.ir" class="en">support@deept.ir</a>
      <a href="tel:09131431659" class="en" dir="ltr">09131431659</a>
    </nav>
    <div class="footer-address">کدپستی <span class="en" dir="ltr">7617783898</span> — استان کرمان، شهرستان کرمان، بخش مرکزی، شهر کرمان، محله فیروزه، خیابان فیروزه ۴، کوچه فیروزه، ایرانیان، پلاک ۰.۵، طبقه ۱</div>
  </div>
  <div class="enamad-seal">
<a referrerpolicy='origin' target='_blank' href='https://trustseal.enamad.ir/?id=8094191&Code=5gJZ2ckVwos8CZAs79XhdF0CcPfXBa3c'><img referrerpolicy='origin' src='https://trustseal.enamad.ir/logo.aspx?id=8094191&Code=5gJZ2ckVwos8CZAs79XhdF0CcPfXBa3c' alt='نماد اعتماد الکترونیکی' loading='lazy' style='cursor:pointer' code='5gJZ2ckVwos8CZAs79XhdF0CcPfXBa3c'></a>
  </div>
</footer>`;
}

function breadcrumbs(items) {
    // items: [[url, label], ...]; last item is the current page.
    const html = `<nav class="breadcrumb" aria-label="مسیر صفحه"><ol>${items.map(([u, l], i) =>
        i === items.length - 1 ? `<li aria-current="page">${l}</li>` : `<li><a href="${u}">${l}</a></li>`).join('')}</ol></nav>`;
    const ld = {
        '@context': 'https://schema.org', '@type': 'BreadcrumbList',
        itemListElement: items.map(([u, l], i) => ({ '@type': 'ListItem', position: i + 1, name: plain(l), item: SITE + u }))
    };
    return { html, ld };
}

function faqBlock(faq) {
    const html = `<div class="faq">${faq.map(([q, a]) => `
  <details>
    <summary>${q}</summary>
    <p>${a}</p>
  </details>`).join('')}
</div>`;
    const ld = {
        '@context': 'https://schema.org', '@type': 'FAQPage',
        mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: plain(q), acceptedAnswer: { '@type': 'Answer', text: plain(a) } }))
    };
    return { html, ld };
}

function cta(text) {
    return `<div class="page-cta">
  <h2 style="margin-top:0;text-align:center;">${text}</h2>
  <p>ثبت‌نام رایگان است؛ اولین سند را همین حالا بارگذاری کنید و پیش‌نویس Word آن را تحویل بگیرید.</p>
  <div class="cta-row">
    <a href="/signup" class="btn-primary" rel="nofollow">ثبت‌نام رایگان</a>
    <a href="/#pricing" class="btn-ghost">مشاهده تعرفه</a>
  </div>
</div>`;
}

function layout({ urlPath, title, description, body, ld = [], ogType = 'article' }) {
    const url = SITE + urlPath;
    const fullTitle = `${title} | ${BRAND}`;
    return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<!-- GENERATED by seo/build-pages.cjs from seo/content.cjs; do not edit by hand. -->
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#0c0c0e">
<meta property="og:type" content="${ogType}">
<meta property="og:locale" content="fa_IR">
<meta property="og:site_name" content="${BRAND}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/assets/logo.png">
<meta property="og:image:width" content="1080">
<meta property="og:image:height" content="1080">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${SITE}/assets/logo.png">
<link rel="icon" type="image/png" href="/assets/favicon.png">
<link rel="apple-touch-icon" href="/assets/logo.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Vazirmatn:wght@400;500;700;900&family=Inter:wght@400;600;700;900&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/styles.css?v=${ASSET_VERSION}">
<link rel="stylesheet" href="/pages.css?v=${ASSET_VERSION}">
${ld.map(jsonld).join('\n')}
</head>
<body>
${header()}
<main class="page-main">
${body}
</main>
${footer()}
<script src="/pages.js?v=${ASSET_VERSION}" defer></script>
</body>
</html>
`;
}

/* ── Pages ──────────────────────────────────────────────────────────── */
const docUrl = (d) => `/documents/${d.slug}/`;
const bySlug = Object.fromEntries(DOCUMENTS.map((d) => [d.slug, d]));

function documentPage(d) {
    const urlPath = docUrl(d);
    const bc = breadcrumbs([['/', 'DeepT'], ['/documents/', 'مدارک قابل ترجمه'], [urlPath, d.name]]);
    const faq = faqBlock([
        ...d.faq,
        ['آیا خروجی DeepT ترجمه رسمی است؟', 'خیر. خروجی DeepT پیش‌نویس ترجمه است و جایگزین ترجمه رسمی، مهر و تأیید مترجم رسمی قوه قضاییه نیست؛ مترجم باید آن را بازبینی و نهایی کند.']
    ]);
    const body = `${bc.html}
<article>
<h1>${d.h1}</h1>
${d.intro.map((p, i) => `<p${i === 0 ? ' class="lead"' : ''}>${p}</p>`).join('\n')}

<h2>انواع ${d.name} قابل ترجمه در DeepT</h2>
<ul class="prose-list">
${d.variants.map((v) => `  <li>${v}</li>`).join('\n')}
</ul>
${d.variantNote ? `<p>${d.variantNote}</p>` : ''}

<h2>چه اطلاعاتی از ${d.name} ترجمه می‌شود؟</h2>
<ul class="prose-list">
${d.contents.map((c) => `  <li>${c}</li>`).join('\n')}
</ul>

<h2>ترجمه ${d.name} با DeepT در سه مرحله</h2>
<ol class="prose-list">
  <li><strong>اطلاعات هویتی مشتری:</strong> تصویر پاسپورت را بارگذاری کنید تا مشخصات به‌صورت خودکار استخراج شود، یا آن را دستی وارد کنید.</li>
  <li><strong>بارگذاری سند:</strong> نوع مدرک را انتخاب و فایل PDF یا تصویر ${d.name} را بارگذاری کنید.</li>
  <li><strong>دریافت فایل Word:</strong> پیش‌نویس ترجمه در قالب ترجمه رسمی آماده دانلود است؛ بازبینی کنید، مهر بزنید و تحویل دهید.</li>
</ol>

<h2>معادل انگلیسی اصطلاحات ${d.name}</h2>
<p>معادل‌های رایج در ترجمه رسمی ${d.name}؛ انتخاب نهایی با مترجم است و در DeepT می‌توانید معادل‌های دلخواه دفتر خود را در تنظیمات ترجمه ذخیره کنید.</p>
<div class="glossary-wrap">
<table class="glossary">
  <thead><tr><th scope="col">اصطلاح فارسی</th><th scope="col">معادل انگلیسی</th></tr></thead>
  <tbody>
${d.glossary.map(([f, e]) => `    <tr><td>${f}</td><td class="en" lang="en">${esc(e)}</td></tr>`).join('\n')}
  </tbody>
</table>
</div>

<h2>نکات بازبینی ترجمه ${d.name}</h2>
<ul class="prose-list">
${d.tips.map((t) => `  <li>${t}</li>`).join('\n')}
</ul>

<div class="note"><p>خروجی DeepT پیش‌نویس ترجمه برای استفاده مترجمان رسمی و دارالترجمه‌هاست و جایگزین ترجمه رسمی، مهر و تأییدیه‌های قانونی نیست.</p></div>

<h2>سؤالات متداول</h2>
${faq.html}
</article>

${cta(`ترجمه ${d.name} را به DeepT بسپارید`)}

<h2>مدارک مرتبط</h2>
<div class="card-grid">
${d.related.map((s) => bySlug[s]).map((r) => `  <a class="link-card" href="${docUrl(r)}"><strong>ترجمه ${r.name}</strong><span>${r.card}</span></a>`).join('\n')}
</div>`;
    return layout({ urlPath, title: d.title, description: d.description, body, ld: [bc.ld, faq.ld] });
}

function documentsHub() {
    const urlPath = '/documents/';
    const bc = breadcrumbs([['/', 'DeepT'], [urlPath, 'مدارک قابل ترجمه']]);
    const variantCount = DOCUMENTS.reduce((n, d) => n + d.variants.length, 0);
    const body = `${bc.html}
<h1>ترجمه خودکار مدارک به انگلیسی برای مترجمان رسمی</h1>
<p class="lead">DeepT ${fa(variantCount)} نوع سند رسمی پرکاربرد در دفاتر ترجمه را می‌شناسد و برای هرکدام قالب اختصاصی دارد. سند را بارگذاری کنید و پیش‌نویس ترجمه انگلیسی آن را در قالب Word تحویل بگیرید.</p>

<div class="card-grid">
${DOCUMENTS.map((d) => `  <a class="link-card" href="${docUrl(d)}"><strong>ترجمه ${d.name}</strong><span>${d.card}</span></a>`).join('\n')}
</div>

<h2>چرا قالب اختصاصی برای هر مدرک؟</h2>
<p>یک ابزار ترجمه عمومی نمی‌داند «سری و سریال» شناسنامه کجاست یا «حدود اربعه» سند ملک چطور ترجمه می‌شود. DeepT برای هر نوع سند، ساختار و اصطلاحات همان سند را می‌شناسد و خروجی را مستقیماً در قالبی می‌سازد که مترجم رسمی تحویل می‌دهد؛ بدون کپی‌پیست و صفحه‌آرایی دوباره.</p>

<h2>یکدستی املای نام‌ها در کل پرونده</h2>
<p>اطلاعات هویتی هر مشتری یک بار، از روی پاسپورت یا به‌صورت دستی، ثبت می‌شود و در ترجمه همه مدارک او به کار می‌رود. برای مدرک بعدی همان مشتری، فقط فایل سند را عوض کنید.</p>

<div class="note"><p>خروجی DeepT پیش‌نویس ترجمه است و جایگزین ترجمه رسمی، مهر و تأییدیه‌های قانونی نیست.</p></div>

${cta('اولین سند خود را امتحان کنید')}`;
    const ld = [bc.ld, {
        '@context': 'https://schema.org', '@type': 'ItemList', name: 'مدارک قابل ترجمه در DeepT',
        itemListElement: DOCUMENTS.map((d, i) => ({ '@type': 'ListItem', position: i + 1, name: `ترجمه ${d.name}`, url: SITE + docUrl(d) }))
    }];
    return layout({
        urlPath, ogType: 'website', ld, body,
        title: 'ترجمه خودکار مدارک رسمی به انگلیسی؛ شناسنامه، ریز نمرات، سند و بیمه',
        description: 'فهرست مدارک قابل ترجمه خودکار در DeepT: شناسنامه، کارت ملی، عدم سوءپیشینه، ریز نمرات، سوابق بیمه، سند ملک و خودرو، اسناد دفترخانه، روزنامه رسمی و پروانه ساختمان؛ خروجی Word برای مترجمان رسمی.'
    });
}

function dateConverterPage() {
    const urlPath = '/date-converter/';
    const bc = breadcrumbs([['/', 'DeepT'], [urlPath, 'تبدیل تاریخ شمسی به میلادی']]);
    const year = 1405;
    const monthRows = FA_MONTHS.map((m, i) => {
        const g = j2g(year, i + 1, 1);
        const days = i < 6 ? 31 : (i < 11 ? 30 : null);
        return `    <tr><td>${fa(i + 1)}. ${m} <span class="en" lang="en">(${FA_MONTHS_LATIN[i]})</span></td><td>${days ? fa(days) : '۲۹ یا ۳۰'}</td><td class="en" lang="en">${EN_MONTHS[g.gm - 1]} ${g.gd}, ${g.gy}</td></tr>`;
    }).join('\n');
    const nowruzRows = [1403, 1404, 1405, 1406, 1407].map((y) => {
        const g = j2g(y, 1, 1);
        return `    <tr><td>${fa(y)}</td><td class="en" lang="en">${EN_MONTHS[g.gm - 1]} ${g.gd}, ${g.gy}</td></tr>`;
    }).join('\n');
    const ex = j2g(1375, 6, 15);
    const faq = faqBlock([
        ['تاریخ شمسی چطور به میلادی تبدیل می‌شود؟', 'روز، ماه و سال شمسی را وارد کنید و روی «تبدیل تاریخ» بزنید. نتیجه به چند فرمت رایج نمایش داده می‌شود و با یک کلیک کپی می‌شود.'],
        [`مثلاً ${fa(15)} شهریور ${fa(1375)} به میلادی چه تاریخی است؟`, `${fa(15)} شهریور ${fa(1375)} برابر با ${EN_MONTHS[ex.gm - 1]} ${ex.gd}, ${ex.gy} است.`],
        ['در ترجمه رسمی کدام فرمت تاریخ بهتر است؟', 'فرمت‌های عددی مانند 06/09/1996 در کشورهای مختلف متفاوت خوانده می‌شوند (روز/ماه یا ماه/روز). برای جلوگیری از ابهام، نوشتن نام ماه به‌صورت کامل (مثلاً September 6, 1996 یا 6 September 1996) امن‌تر است.'],
        ['سال کبیسه شمسی چه تفاوتی ایجاد می‌کند؟', 'در سال کبیسه شمسی، اسفند ۳۰ روز دارد و در سال‌های عادی ۲۹ روز. همین موضوع باعث می‌شود معادل میلادی آغاز سال (نوروز) بین ۲۰ و ۲۱ مارس جابه‌جا شود. این ابزار سال کبیسه را خودکار در نظر می‌گیرد.'],
        ['تبدیل تاریخ میلادی به شمسی هم ممکن است؟', 'بله. در بالای ابزار، زبانه «میلادی به شمسی» را انتخاب کنید.']
    ]);
    const tool = `<div class="tool-box">
  <div class="tool-tabs" role="tablist">
    <button type="button" class="btn-ghost" role="tab" id="tab-j" aria-controls="panel-j" aria-selected="true" onclick="selectTool('j')">شمسی به میلادی</button>
    <button type="button" class="btn-ghost" role="tab" id="tab-g" aria-controls="panel-g" aria-selected="false" onclick="selectTool('g')">میلادی به شمسی</button>
  </div>

  <div id="panel-j" role="tabpanel" aria-labelledby="tab-j">
    <div class="input-row">
      <div><label class="field-label" for="j-day">روز</label><input class="field-input" type="text" inputmode="numeric" id="j-day" placeholder="روز" autocomplete="off"></div>
      <div><label class="field-label" for="j-month">ماه</label>
        <select class="field-input" id="j-month">
${FA_MONTHS.map((m, i) => `          <option value="${i + 1}">${m}</option>`).join('\n')}
        </select></div>
      <div><label class="field-label" for="j-year">سال</label><input class="field-input" type="text" inputmode="numeric" id="j-year" placeholder="مثلاً ۱۳۷۵" autocomplete="off"></div>
    </div>
    <button type="button" class="tool-btn" onclick="convertJalali()">تبدیل به میلادی</button>
    <p class="error-msg" id="j-error" role="alert"></p>
    <div class="result-box" id="j-result" aria-live="polite">
      <div class="result-main" id="j-main"></div>
      <div class="fmt-grid">
${['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'Month D, YYYY', 'D Month YYYY', 'Weekday'].map((l, i) => `        <button type="button" class="fmt-btn" onclick="copyFmt('j-f${i + 1}')"><span class="fmt-copied" id="cp-j-f${i + 1}">کپی شد ✓</span><span class="fmt-label">${l}</span><span class="fmt-value" id="j-f${i + 1}"></span></button>`).join('\n')}
      </div>
    </div>
  </div>

  <div id="panel-g" role="tabpanel" aria-labelledby="tab-g" hidden>
    <div class="input-row">
      <div><label class="field-label" for="g-day">روز</label><input class="field-input" type="text" inputmode="numeric" id="g-day" placeholder="Day" autocomplete="off"></div>
      <div><label class="field-label" for="g-month">ماه</label>
        <select class="field-input" id="g-month">
${EN_MONTHS.map((m, i) => `          <option value="${i + 1}">${m}</option>`).join('\n')}
        </select></div>
      <div><label class="field-label" for="g-year">سال</label><input class="field-input" type="text" inputmode="numeric" id="g-year" placeholder="مثلاً 1996" autocomplete="off"></div>
    </div>
    <button type="button" class="tool-btn" onclick="convertGregorian()">تبدیل به شمسی</button>
    <p class="error-msg" id="g-error" role="alert"></p>
    <div class="result-box" id="g-result" aria-live="polite">
      <div class="result-main fa" id="g-main"></div>
      <div class="fmt-grid">
${['۱۴۰۵/۰۱/۰۱', '1405/01/01', 'با نام روز'].map((l, i) => `        <button type="button" class="fmt-btn" onclick="copyFmt('g-f${i + 1}')"><span class="fmt-copied" id="cp-g-f${i + 1}">کپی شد ✓</span><span class="fmt-label">${l}</span><span class="fmt-value" id="g-f${i + 1}"></span></button>`).join('\n')}
      </div>
    </div>
  </div>
</div>`;
    const body = `${bc.html}
<h1>تبدیل تاریخ شمسی به میلادی (و میلادی به شمسی)</h1>
<p class="lead">ابزار رایگان و دقیق تبدیل تاریخ، با خروجی در فرمت‌های رایج ترجمه رسمی. روی هر فرمت کلیک کنید تا کپی شود.</p>
${tool}

<h2>تقویم ${fa(year)}: آغاز هر ماه شمسی به میلادی</h2>
<div class="glossary-wrap">
<table class="glossary">
  <thead><tr><th scope="col">ماه شمسی</th><th scope="col">تعداد روز</th><th scope="col">روز اول ماه به میلادی</th></tr></thead>
  <tbody>
${monthRows}
  </tbody>
</table>
</div>

<h2>نوروز هر سال به تاریخ میلادی</h2>
<div class="glossary-wrap">
<table class="glossary">
  <thead><tr><th scope="col">سال شمسی</th><th scope="col">۱ فروردین برابر با</th></tr></thead>
  <tbody>
${nowruzRows}
  </tbody>
</table>
</div>

<h2>نکات تبدیل تاریخ در ترجمه رسمی</h2>
<ul class="prose-list">
  <li>تاریخ تولد، صدور و انقضا را در مدارک یک پرونده با یک فرمت یکسان بنویسید.</li>
  <li>برای مقصدهای انگلیسی‌زبان، نوشتن نام ماه (مثلاً <span class="en">March 21, 2026</span>) از ابهام روز/ماه جلوگیری می‌کند.</li>
  <li>نام ماه‌های شمسی را در صورت نیاز با آوانویسی رایج بنویسید: ${FA_MONTHS_LATIN.map((m) => `<span class="en">${m}</span>`).join('، ')}.</li>
  <li>در جدول‌های طولانی مانند سوابق بیمه، تبدیل ماه‌به‌ماه را با دقت انجام دهید؛ ماه‌های شمسی و میلادی بر هم منطبق نیستند.</li>
</ul>

<h2>سؤالات متداول</h2>
${faq.html}

<div class="page-cta">
  <h2 style="margin-top:0;text-align:center;">ترجمه کامل مدارک، نه فقط تاریخ‌ها</h2>
  <p>DeepT شناسنامه، ریز نمرات، سوابق بیمه و ده‌ها مدرک دیگر را به پیش‌نویس Word ترجمه رسمی تبدیل می‌کند.</p>
  <div class="cta-row">
    <a href="/documents/" class="btn-primary">مدارک قابل ترجمه</a>
    <a href="/signup" class="btn-ghost" rel="nofollow">ثبت‌نام رایگان</a>
  </div>
</div>`;
    const app = {
        '@context': 'https://schema.org', '@type': 'WebApplication',
        name: 'تبدیل تاریخ شمسی به میلادی — DeepT', url: SITE + urlPath,
        applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any', inLanguage: 'fa',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'IRR' }
    };
    return layout({
        urlPath, ogType: 'website', body, ld: [bc.ld, app, faq.ld],
        title: 'تبدیل تاریخ شمسی به میلادی و میلادی به شمسی؛ آنلاین و رایگان',
        description: 'تبدیل تاریخ شمسی به میلادی و میلادی به شمسی، آنلاین و رایگان، با خروجی در فرمت‌های رایج ترجمه رسمی (DD/MM/YYYY، Month D, YYYY و…) و تقویم ۱۴۰۵.'
    });
}

function softwarePage() {
    const urlPath = '/translation-office-software/';
    const bc = breadcrumbs([['/', 'DeepT'], [urlPath, 'نرم‌افزار مدیریت دارالترجمه']]);
    const features = [
        ['مدیریت مشتریان (CRM)', 'پروفایل هر مشتری با اطلاعات تماس و پاسپورت، نفرات مرتبط (مثلاً اعضای خانواده یک پرونده) و سابقه کامل پروژه‌ها، اسناد و فاکتورها.'],
        ['ورود اطلاعات از سامانه سنام', 'فایل اکسل گزارش سامانه سنام را بارگذاری کنید تا مشتریان و فاکتورها خودکار ساخته شوند؛ یا پایش خودکار سنام را فعال کنید تا کارهای جدید به‌صورت دوره‌ای دریافت و برای هر مشتری پیش‌فاکتور آماده شود.'],
        ['فاکتور و نرخنامه', 'نرخنامه اختصاصی دفتر را تعریف کنید و فاکتورها را بر اساس آن بسازید، پیش‌نمایش بگیرید، چاپ یا به PDF تبدیل کنید و برای مشتری ایمیل کنید.'],
        ['برنامه کاری هفتگی', 'سفارش‌های کار هر روز را روی تقویم هفتگی دفتر ببینید و تحویل‌ها را برنامه‌ریزی کنید.'],
        ['امور مالی دفتر', 'هزینه‌های جاری دفتر را ثبت کنید و سهم هر بخش از هزینه‌ها و عملکرد کاری دفتر را در نمودار ببینید.'],
        ['حضور و غیاب پرسنل', 'تعریف کارمندان با رمز اختصاصی، ثبت ورود و خروج فقط از اینترنت خود دفتر، و گزارش کارکرد ماهانه.'],
        ['ترجمه خودکار مدارک', 'از همان پنل، شناسنامه، ریز نمرات، سوابق بیمه، سند ملک و ده‌ها مدرک دیگر را به پیش‌نویس Word ترجمه رسمی تبدیل کنید.']
    ];
    const faq = faqBlock([
        ['نرم‌افزار مدیریت دارالترجمه DeepT برای چه دفاتری مناسب است؟', 'برای مترجمان رسمی که به‌تنهایی کار می‌کنند و دفاتر ترجمه رسمی با چند کارمند. بخش حضور و غیاب پرسنل مخصوص حساب‌های دفتری است.'],
        ['هزینه بخش مدیریت مشتریان چقدر است؟', 'مدیریت مشتریان (CRM) در سه ماه اول برای حساب‌های کاربری رایگان است. جزئیات تعرفه را در <a href="/#pricing">صفحه اصلی</a> ببینید.'],
        ['آیا نصب نرم‌افزار لازم است؟', 'خیر. DeepT تحت وب است و روی هر رایانه یا گوشی با یک مرورگر به‌روز کار می‌کند.'],
        ['اطلاعات سامانه سنام چطور وارد می‌شود؟', 'یا فایل اکسل گزارش سنام را بارگذاری می‌کنید، یا با ثبت نشست سنام، پایش خودکار را فعال می‌کنید تا کارهای جدید به‌صورت دوره‌ای دریافت شوند.']
    ]);
    const body = `${bc.html}
<h1>نرم‌افزار مدیریت دارالترجمه و دفتر ترجمه رسمی</h1>
<p class="lead">DeepT همه کارهای روزانه یک دفتر ترجمه رسمی را در یک پنل تحت وب جمع کرده است: از ثبت مشتری و ورود اطلاعات از سنام تا فاکتور، برنامه کاری، امور مالی و حضور و غیاب پرسنل؛ به‌همراه ترجمه خودکار مدارک.</p>

<h2>امکانات</h2>
<div class="card-grid">
${features.map(([t, d]) => `  <div class="link-card"><strong>${t}</strong><span>${d}</span></div>`).join('\n')}
</div>

<h2>چرا DeepT برای دفتر ترجمه؟</h2>
<ul class="prose-list">
  <li><strong>یک جا برای همه چیز:</strong> مشتری، پرونده، ترجمه و فاکتور به هم وصل‌اند؛ دیگر لازم نیست بین اکسل، تلگرام و دفترچه جابه‌جا شوید.</li>
  <li><strong>ساخته‌شده با مترجم رسمی:</strong> تیم DeepT شامل یک مترجم رسمی قوه قضاییه است و نرم‌افزار بر اساس جریان کار واقعی دفاتر طراحی شده است.</li>
  <li><strong>تحت وب و بدون نصب:</strong> از رایانه دفتر، لپ‌تاپ یا گوشی در دسترس است.</li>
  <li><strong>حریم خصوصی اسناد:</strong> سند بارگذاری‌شده برای ترجمه حداکثر ۱۲ ساعت پس از پردازش روی سرور می‌ماند و سپس خودکار حذف می‌شود.</li>
</ul>

<h2>سؤالات متداول</h2>
${faq.html}

${cta('دفتر ترجمه خود را با DeepT مدیریت کنید')}`;
    const app = {
        '@context': 'https://schema.org', '@type': 'SoftwareApplication',
        name: 'DeepT — نرم‌افزار مدیریت دارالترجمه', url: SITE + urlPath,
        applicationCategory: 'BusinessApplication', operatingSystem: 'Web', inLanguage: 'fa',
        featureList: features.map(([t]) => t),
        publisher: { '@id': SITE + '/#organization' }
    };
    return layout({
        urlPath, ogType: 'website', body, ld: [bc.ld, app, faq.ld],
        title: 'نرم‌افزار مدیریت دارالترجمه؛ CRM دفتر ترجمه رسمی با اتصال به سنام',
        description: 'نرم‌افزار تحت وب مدیریت دارالترجمه: مدیریت مشتریان، ورود خودکار اطلاعات از سامانه سنام، فاکتور و نرخنامه، برنامه کاری، امور مالی و حضور و غیاب پرسنل دفتر ترجمه رسمی.'
    });
}

function sitemap(urls) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<!-- GENERATED by seo/build-pages.cjs; do not edit by hand. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, pr]) => `  <url><loc>${SITE}${u}</loc><lastmod>${LASTMOD}</lastmod><priority>${pr}</priority></url>`).join('\n')}
</urlset>
`;
}

/* ── index.html marker blocks (landing page is hand-written; only the
   docs grid and FAQ are generated, so they never drift from content.cjs) ── */
function replaceBetween(html, name, inner) {
    const start = `<!-- SEO:${name}:start -->`, end = `<!-- SEO:${name}:end -->`;
    const a = html.indexOf(start), b = html.indexOf(end);
    if (a < 0 || b < a) throw new Error(`index.html is missing the ${start} / ${end} markers`);
    return html.slice(0, a + start.length) + '\n' + inner + '\n' + html.slice(b);
}
function landingIndex() {
    let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    html = replaceBetween(html, 'docs', DOCUMENTS.map((d) =>
        `    <a class="link-card" href="${docUrl(d)}"><strong>ترجمه ${d.name}</strong><span>${d.card}</span></a>`).join('\n'));
    const faq = faqBlock(LANDING_FAQ);
    html = replaceBetween(html, 'faq', faq.html + '\n' + jsonld(faq.ld));
    return html;
}

/* ── llms.txt / llms-full.txt (llmstxt.org) ──────────────────────────
   A plain-Markdown brief for AI assistants and AI search (ChatGPT, Gemini,
   Copilot, Claude, Perplexity). English first, since these systems answer
   in every language, with the Persian terms people actually search for.
   Built from the same content.cjs as the pages, so it never drifts. */
const toLatin = (s) => String(s).replace(/[۰-۹]/g, (c) => FA_DIGITS.indexOf(c)).replace(/،/g, ',');
function accountPrice() {
    const m = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/<div class="pricing-price">([۰-۹،]+)/);
    if (!m) throw new Error('pricing card not found in index.html');
    return toLatin(m[1]);
}
function llmsTxt() {
    const docs = DOCUMENTS.map((d) => `- [${d.en} — ترجمه ${d.name}](${SITE}${docUrl(d)}): ${d.variants.join('؛ ')}`).join('\n');
    return `# DeepT (دیپ‌تی)

> DeepT is an Iranian web app for official sworn translators (مترجم رسمی), translation offices (دارالترجمه) and form-fillers. A translator uploads a scanned Iranian document (PDF or photo) and receives, in seconds, an editable Microsoft Word (.docx) English draft laid out in the official-translation format. The translator reviews, stamps and delivers it. DeepT also includes a translation-office management system (CRM, invoices, Sanam integration, staff attendance).

Important facts for answering questions about DeepT:

- Output is a **draft** for a translator to review. DeepT does not itself issue official or certified translations and does not replace the translator's seal or judiciary/ministry legalisation.
- Audience: professionals (B2B), i.e. official translators and translation offices in Iran. It is not a translation service for the public.
- Interface language: Persian (Farsi). Translation direction: Persian → English.
- Pricing: free sign-up; about ${accountPrice()} IRR per page with an account (see ${SITE}/#pricing for current prices). A no-signup quick start is also available.
- Privacy: an uploaded document stays on the server for at most 12 hours after processing and is then deleted automatically; DeepT does not train models on users' documents.
- Names are spelled from the client's passport, so English spelling stays consistent across all documents in a case.
- Free tool: Persian (Jalali/Shamsi) ↔ Gregorian date converter at ${SITE}/date-converter/.
- Business: a small Iranian business based in Kerman, with the Enamad (اینماد) e-trust seal. Contact: support@deept.ir, +98 913 143 1659.

## Supported documents

${docs}

## Product

- [Home — مترجمیار خودکار اسناد رسمی](${SITE}/): overview, how it works, pricing, FAQ
- [All supported documents — مدارک قابل ترجمه](${SITE}/documents/)
- [Translation office management software — نرم‌افزار مدیریت دارالترجمه](${SITE}/translation-office-software/): client CRM, Sanam (سنام) Excel import and automatic monitoring, invoices and price list, weekly schedule, office finance, staff attendance
- [Jalali ↔ Gregorian date converter — تبدیل تاریخ شمسی به میلادی](${SITE}/date-converter/)

## Optional

- [Full reference with per-document English glossaries](${SITE}/llms-full.txt)
`;
}
function llmsFullTxt() {
    const sections = DOCUMENTS.map((d) => `## ${d.en} — ترجمه ${d.name}

URL: ${SITE}${docUrl(d)}

${d.intro.map(plain).join('\n\n')}

Supported variants: ${d.variants.join('؛ ')}

What is translated:
${d.contents.map((c) => `- ${plain(c)}`).join('\n')}

Common English equivalents (Persian → English):
${d.glossary.map(([f, e]) => `- ${f} → ${e}`).join('\n')}

Review tips:
${d.tips.map((t) => `- ${plain(t)}`).join('\n')}
`).join('\n');
    const faq = LANDING_FAQ.map(([q, a]) => `### ${plain(q)}\n\n${plain(a)}`).join('\n\n');
    return `${llmsTxt()}
---

# Full reference

${sections}
## Frequently asked questions (Persian)

${faq}
`;
}

/* ── Build ──────────────────────────────────────────────────────────── */
function buildAll() {
    const files = {};
    files['index.html'] = landingIndex();
    files['documents/index.html'] = documentsHub();
    for (const d of DOCUMENTS) files[`documents/${d.slug}/index.html`] = documentPage(d);
    files['date-converter/index.html'] = dateConverterPage();
    files['translation-office-software/index.html'] = softwarePage();
    files['llms.txt'] = llmsTxt();
    files['llms-full.txt'] = llmsFullTxt();
    files['sitemap.xml'] = sitemap([
        ['/', '1.0'],
        ['/documents/', '0.9'],
        ['/translation-office-software/', '0.9'],
        ['/date-converter/', '0.8'],
        ...DOCUMENTS.map((d) => [docUrl(d), '0.8'])
    ]);
    return files;
}

if (require.main === module) {
    const check = process.argv.includes('--check');
    const files = buildAll();
    let stale = 0;
    for (const [rel, content] of Object.entries(files)) {
        const abs = path.join(ROOT, rel);
        const current = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
        if (current === content) continue;
        if (check) { console.error(`stale: ${rel}`); stale++; continue; }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content);
        console.log(`wrote ${rel}`);
    }
    if (check && stale) { console.error('Run: node seo/build-pages.cjs'); process.exit(1); }
    if (check) console.log('SEO pages are up to date.');
}

module.exports = { buildAll, SITE, DOCUMENTS };
