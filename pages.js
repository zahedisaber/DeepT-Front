/* pages.js — behavior for the static content pages (see pages.css).
   Deliberately tiny and dependency-free: these pages exist to be fast and
   crawlable, so they never load app.js / Tailwind / Chart.js.
   Theme: shares the app's own localStorage key ('deept_theme'), so a visitor
   who picked light mode in the app sees light mode here too. */
(function () {
    'use strict';

    // ── Theme ──────────────────────────────────────────────────────────
    function applyTheme(t) {
        document.body.setAttribute('data-theme', t);
        var btn = document.getElementById('themeBtn');
        if (btn) btn.textContent = t === 'light' ? '☀️' : '🌙';
    }
    try { if (localStorage.getItem('deept_theme') === 'light') applyTheme('light'); } catch (e) {}
    window.toggleTheme = function () {
        var next = document.body.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        applyTheme(next);
        try { localStorage.setItem('deept_theme', next); } catch (e) {}
    };

    // ── Calendar math ──────────────────────────────────────────────────
    // jalaali-js's 33-year "breaks" algorithm (MIT, github.com/jalaali/
    // jalaali-js) -- exact for every year this tool accepts. app.js's j2g
    // uses the same implementation; tests/seo-pages.test.cjs checks both.
    var BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
    function div(a, b) { return ~~(a / b); }
    function mod(a, b) { return a - ~~(a / b) * b; }
    function jalCal(jy) {
        var leapJ = -14, jp = BREAKS[0], jump = 0, i, jm;
        for (i = 1; i < BREAKS.length; i++) { jm = BREAKS[i]; jump = jm - jp; if (jy < jm) break; leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4); jp = jm; }
        var n = jy - jp;
        leapJ += div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
        if (mod(jump, 33) === 4 && jump - n === 4) leapJ++;
        var gy = jy + 621, leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
        if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
        var leap = mod(mod(n + 1, 33) - 1, 4); if (leap === -1) leap = 4;
        return { leap: leap, gy: gy, march: 20 + leapJ - leapG };
    }
    function g2d(gy, gm, gd) {
        var d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
        return d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
    }
    function d2g(jdn) {
        var j = 4 * jdn + 139361631;
        j += div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
        var i = div(mod(j, 1461), 4) * 5 + 308, gd = div(mod(i, 153), 5) + 1, gm = mod(div(i, 153), 12) + 1;
        return { gy: div(j, 1461) - 100100 + div(8 - gm, 6), gm: gm, gd: gd };
    }
    function j2d(jy, jm, jd) { var r = jalCal(jy); return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1; }
    function d2j(jdn) {
        var gy = d2g(jdn).gy, jy = gy - 621, r = jalCal(jy), k = jdn - g2d(gy, 3, r.march);
        if (k >= 0) {
            if (k <= 185) return { jy: jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
            k -= 186;
        } else { jy -= 1; k += 179; if (r.leap === 1) k += 1; }
        return { jy: jy, jm: 7 + div(k, 30), jd: mod(k, 30) + 1 };
    }
    function j2g(jy, jm, jd) { return d2g(j2d(jy, jm, jd)); }
    function g2j(gy, gm, gd) { return d2j(g2d(gy, gm, gd)); }
    function isJalaliLeap(jy) { return jalCal(jy).leap === 0; }
    window.DeepTCalendar = { j2g: j2g, g2j: g2j, isJalaliLeap: isJalaliLeap };

    var FA_MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
    var FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
    function toFa(s) { return String(s).replace(/\d/g, function (c) { return FA_DIGITS[c]; }); }
    // Accept Persian/Arabic-Indic digits typed on a Persian keyboard.
    function toInt(v) {
        v = String(v || '').replace(/[۰-۹]/g, function (c) { return FA_DIGITS.indexOf(c); })
                           .replace(/[٠-٩]/g, function (c) { return c.charCodeAt(0) - 0x0660; });
        return parseInt(v, 10);
    }
    function pad(n) { return String(n).padStart(2, '0'); }
    function $(id) { return document.getElementById(id); }

    function showError(prefix, msg) {
        var e = $(prefix + '-error'); e.textContent = msg; e.classList.add('show');
        $(prefix + '-result').classList.remove('show');
    }
    function setFormats(prefix, list) {
        for (var i = 0; i < list.length; i++) $(prefix + '-f' + (i + 1)).textContent = list[i];
    }

    window.convertJalali = function () {
        var p = 'j', d = toInt($('j-day').value), m = toInt($('j-month').value), y = toInt($('j-year').value);
        $('j-error').classList.remove('show');
        if (!d || !m || !y) return showError(p, 'همه موارد را وارد کنید.');
        if (y < 1200 || y > 1500) return showError(p, 'سال شمسی معتبر وارد کنید (مثلاً ۱۳۸۰).');
        var max = m <= 6 ? 31 : (m < 12 ? 30 : (isJalaliLeap(y) ? 30 : 29));
        if (d < 1 || d > max) return showError(p, 'این ماه ' + toFa(max) + ' روز دارد.');
        var r = j2g(y, m, d), obj = new Date(r.gy, r.gm - 1, r.gd);
        $('j-main').textContent = r.gy + ' / ' + pad(r.gm) + ' / ' + pad(r.gd);
        setFormats(p, [
            r.gy + '-' + pad(r.gm) + '-' + pad(r.gd),
            pad(r.gd) + '/' + pad(r.gm) + '/' + r.gy,
            pad(r.gm) + '/' + pad(r.gd) + '/' + r.gy,
            new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(obj),
            new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(obj),
            new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(obj)
        ]);
        $('j-result').classList.add('show');
    };

    window.convertGregorian = function () {
        var p = 'g', d = toInt($('g-day').value), m = toInt($('g-month').value), y = toInt($('g-year').value);
        $('g-error').classList.remove('show');
        if (!d || !m || !y) return showError(p, 'همه موارد را وارد کنید.');
        if (y < 1800 || y > 2200) return showError(p, 'سال میلادی معتبر وارد کنید (مثلاً ۱۹۹۶).');
        var max = new Date(y, m, 0).getDate();
        if (d < 1 || d > max) return showError(p, 'این ماه ' + toFa(max) + ' روز دارد.');
        var r = g2j(y, m, d);
        var weekday = new Intl.DateTimeFormat('fa-IR', { weekday: 'long' }).format(new Date(y, m - 1, d));
        $('g-main').textContent = toFa(r.jd) + ' ' + FA_MONTHS[r.jm - 1] + ' ' + toFa(r.jy);
        setFormats(p, [
            toFa(r.jy + '/' + pad(r.jm) + '/' + pad(r.jd)),
            r.jy + '/' + pad(r.jm) + '/' + pad(r.jd),
            weekday + ' ' + toFa(r.jd) + ' ' + FA_MONTHS[r.jm - 1] + ' ' + toFa(r.jy)
        ]);
        $('g-result').classList.add('show');
    };

    window.selectTool = function (which) {
        ['j', 'g'].forEach(function (k) {
            var on = k === which;
            $('tab-' + k).setAttribute('aria-selected', on ? 'true' : 'false');
            $('panel-' + k).hidden = !on;
        });
    };

    window.copyFmt = function (id) {
        var el = $(id); if (!el) return;
        var v = (el.querySelector('.fmt-value') || el).textContent.trim();
        if (!v) return;
        function done() {
            var tip = $('cp-' + id);
            if (tip) { tip.classList.add('show'); setTimeout(function () { tip.classList.remove('show'); }, 1400); }
        }
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(done, function () {});
    };

    // Enter key submits whichever converter the input belongs to.
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || !e.target || !e.target.id) return;
        if (/^j-/.test(e.target.id)) window.convertJalali();
        else if (/^g-/.test(e.target.id)) window.convertGregorian();
    });
})();
