// redaction.js -- the client covers personal details on their PDF before it
// is uploaded (پوشاندن اطلاعات شخصی). Everything happens in this browser:
//
//   * the pages are drawn with PDF.js; the client drags boxes over the
//     personal parts and says what each one is (name, national ID, photo...)
//     and, if they like, types its English value;
//   * a new PDF is built from the pages (300 dpi images, pdf-lib) with each
//     box painted white and labelled [NAME], [DOB], [PHOTO] ... -- only that
//     PDF is uploaded, so the covered details never leave this browser;
//   * the translation carries the labels where the values were; when the
//     Word file is downloaded, fillDocx() puts the typed values in their
//     place (JSZip). The values are kept in this browser only
//     (localStorage, per job).
//
// The libraries live in assets/vendor/ and are loaded only when needed.
// The back end is told only that the upload is redacted (redacted=true; see
// redaction.py on DeepT-Back-End), never the values.

(function () {
    'use strict';

    const VENDOR = '/assets/vendor/';
    const STORE_KEY = 'deept_redactions';
    const KEEP_DAYS = 60;
    const RENDER_DPI = 300;
    const MAX_SIDE_PX = 3600;

    const KINDS = [
        { key: 'NAME',          fa: 'نام و نام خانوادگی', hint: 'e.g. Sara Ahmadi' },
        { key: 'FATHER',        fa: 'نام پدر',            hint: 'e.g. Ali' },
        { key: 'STUDENT-NO',    fa: 'شماره دانشجویی / کد آموزشی', hint: 'e.g. 99123456' },
        { key: 'NATIONAL-ID',   fa: 'کد ملی',             hint: 'e.g. 0012345678' },
        { key: 'BIRTH-CERT-NO', fa: 'شماره شناسنامه',     hint: 'e.g. 1234' },
        { key: 'DOB',           fa: 'تاریخ تولد',         hint: 'e.g. 1380/03/15', date: true },
        { key: 'PLACE',         fa: 'محل صدور / تولد',    hint: 'in English, e.g. Tehran' },
        { key: 'PHOTO',         fa: 'عکس',                noValue: true },
        { key: 'ADDRESS',       fa: 'آدرس',               hint: 'in English' },
        { key: 'PHONE',         fa: 'تلفن',               hint: 'e.g. 09120000000' },
        { key: 'OTHER',         fa: 'سایر',               hint: 'in English' },
    ];
    const KIND = Object.fromEntries(KINDS.map(k => [k.key, k]));

    // ── libraries ─────────────────────────────────────────────────────────
    const loaded = {};
    function loadScript(file) {
        if (!loaded[file]) {
            loaded[file] = new Promise((resolve, reject) => {
                const s = document.createElement('script');
                s.src = VENDOR + file;
                s.onload = resolve;
                s.onerror = () => { delete loaded[file]; reject(new Error('load failed: ' + file)); };
                document.head.appendChild(s);
            });
        }
        return loaded[file];
    }
    async function ensurePdfLibs() {
        await Promise.all([loadScript('pdf-3.11.174.min.js'), loadScript('pdf-lib-1.17.1.min.js')]);
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf-3.11.174.worker.min.js';
    }
    const ensureZip = () => loadScript('jszip-3.10.1.min.js');

    // ── helpers ───────────────────────────────────────────────────────────
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const xmlEsc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    // Persian (U+06F0..) and Arabic (U+0660..) digits to 0-9, by code point
    const asciiDigits = s => String(s ?? '').replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x06F0)
                                            .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660);

    // Jalali -> Gregorian (the usual arithmetic, as in jalaali-js)
    function jalaliToGregorian(jy, jm, jd) {
        jy += 1595;
        let days = -355668 + 365 * jy + Math.floor(jy / 33) * 8 + Math.floor(((jy % 33) + 3) / 4) + jd
                 + (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
        let gy = 400 * Math.floor(days / 146097);
        days %= 146097;
        if (days > 36524) {
            gy += 100 * Math.floor(--days / 36524);
            days %= 36524;
            if (days >= 365) days++;
        }
        gy += 4 * Math.floor(days / 1461);
        days %= 1461;
        if (days > 365) {
            gy += Math.floor((days - 1) / 365);
            days = (days - 1) % 365;
        }
        let gd = days + 1;
        const leap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
        const months = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        let gm = 0;
        for (gm = 0; gm < 13 && gd > months[gm]; gm++) gd -= months[gm];
        return [gy, gm, gd];
    }
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
                    'September', 'October', 'November', 'December'];
    // the same four formats as the translator's date_format setting (doc_prefs.py)
    function formatDate(y, m, d, fmt) {
        const p = n => String(n).padStart(2, '0');
        switch (fmt) {
            case 'short_mdy': return `${p(m)}/${p(d)}/${y}`;
            case 'short_dmy': return `${p(d)}/${p(m)}/${y}`;
            case 'short_ymd': return `${y}-${p(m)}-${p(d)}`;
            default:          return `${MONTHS[m - 1]} ${p(d)}, ${y}`;
        }
    }
    // a typed value as it goes into the translation: a Jalali date for a
    // date box is converted; anything else is written as typed
    function valueFor(label, value, dateFormat) {
        const text = String(value ?? '').trim();
        const kind = KIND[label.replace(/^\[|\]$/g, '').replace(/-\d+$/, '')];
        if (kind && kind.date) {
            const m = asciiDigits(text).match(/^(1[2-4]\d\d)\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})$/);
            if (m) {
                const [jy, jm, jd] = [+m[1], +m[2], +m[3]];
                if (jm >= 1 && jm <= 12 && jd >= 1 && jd <= 31) {
                    const [gy, gm, gd] = jalaliToGregorian(jy, jm, jd);
                    return formatDate(gy, gm, gd, dateFormat);
                }
            }
        }
        return text;
    }

    // the labels in creation order: the first of a kind [NAME], then [NAME-2] ...
    function assignLabels(boxes) {
        const seen = {};
        boxes.forEach(b => {
            seen[b.kind] = (seen[b.kind] || 0) + 1;
            b.label = seen[b.kind] === 1 ? `[${b.kind}]` : `[${b.kind}-${seen[b.kind]}]`;
        });
    }

    // ── values kept per job (this browser only) ───────────────────────────
    function readStore() {
        try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch (e) { return {}; }
    }
    function saveForJob(jobId, map) {
        if (!jobId || !map || !Object.keys(map).length) return;
        const store = readStore();
        const cutoff = Date.now() - KEEP_DAYS * 864e5;
        Object.keys(store).forEach(id => { if (!store[id] || store[id].t < cutoff) delete store[id]; });
        store[jobId] = { t: Date.now(), map };
        try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* full: the labels stay */ }
    }
    function getForJob(jobId) {
        const entry = readStore()[jobId];
        return entry && entry.map ? entry.map : null;
    }

    // the typed values in place of the labels in a translated .docx
    async function fillDocx(bytes, map, dateFormat) {
        if (!map || !Object.keys(map).length) return bytes;
        await ensureZip();
        const zip = await window.JSZip.loadAsync(bytes);
        const parts = Object.keys(zip.files).filter(n => /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(n));
        for (const name of parts) {
            let xml = await zip.file(name).async('string');
            let changed = false;
            for (const [label, value] of Object.entries(map)) {
                const text = valueFor(label, value, dateFormat);
                if (!text || !xml.includes(label)) continue;
                xml = xml.split(label).join(xmlEsc(text));
                changed = true;
            }
            if (changed) zip.file(name, xml);
        }
        return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    }

    // ── the editor ────────────────────────────────────────────────────────
    function injectStyle() {
        if (document.getElementById('rdx-style')) return;
        const st = document.createElement('style');
        st.id = 'rdx-style';
        st.textContent = `
#rdx-modal{position:fixed;inset:0;z-index:10050;background:rgba(0,0,0,.72);display:flex;align-items:stretch;justify-content:center;direction:rtl;font-family:inherit}
#rdx-modal .rdx-shell{background:var(--panel-bg,#fff);color:var(--text-main,#111);width:min(1200px,100%);display:flex;flex-direction:column;max-height:100vh}
#rdx-modal .rdx-top{padding:12px 16px;border-bottom:1px solid var(--border-color,#ddd);display:flex;gap:10px;align-items:center;flex-wrap:wrap}
#rdx-modal .rdx-top h3{font-weight:900;font-size:15px;margin:0}
#rdx-modal .rdx-top p{font-size:12px;opacity:.8;margin:0;flex-basis:100%}
#rdx-modal .rdx-body{flex:1;display:flex;min-height:0}
#rdx-modal .rdx-pages{flex:1;overflow:auto;padding:12px;background:#6b7280}
#rdx-modal .rdx-side{width:310px;overflow:auto;padding:12px;border-right:1px solid var(--border-color,#ddd)}
#rdx-modal .rdx-page{position:relative;margin:0 auto 14px;box-shadow:0 2px 10px rgba(0,0,0,.4);background:#fff;touch-action:none;cursor:crosshair;direction:ltr}
#rdx-modal .rdx-page canvas{display:block;width:100%;height:auto}
#rdx-modal .rdx-box{position:absolute;border:2px solid #dc2626;background:rgba(255,255,255,.82);display:flex;align-items:center;justify-content:center;font:700 11px sans-serif;color:#111;overflow:hidden;white-space:nowrap}
#rdx-modal .rdx-box.sel{border-color:#2563eb;box-shadow:0 0 0 2px rgba(37,99,235,.4)}
#rdx-modal .rdx-item{border:1px solid var(--border-color,#ddd);border-radius:8px;padding:8px;margin-bottom:8px;font-size:12px}
#rdx-modal .rdx-item.sel{border-color:#2563eb}
#rdx-modal .rdx-item select,#rdx-modal .rdx-item input{width:100%;margin-top:4px;padding:5px;border:1px solid var(--border-color,#ccc);border-radius:6px;background:var(--input-bg,#fff);color:inherit;font-size:12px}
#rdx-modal .rdx-item input{direction:ltr;text-align:left}
#rdx-modal .rdx-btn{padding:7px 14px;border-radius:8px;font-weight:800;font-size:13px;border:1px solid var(--border-color,#ccc);background:transparent;color:inherit;cursor:pointer}
#rdx-modal .rdx-btn.pri{background:var(--accent,#2563eb);color:var(--btn-text-on-accent,#fff);border-color:transparent}
#rdx-modal .rdx-btn:disabled{opacity:.5;cursor:wait}
#rdx-modal .rdx-del{float:left;color:#dc2626;background:none;border:none;cursor:pointer;font-size:12px}
@media (max-width:760px){#rdx-modal .rdx-body{flex-direction:column}#rdx-modal .rdx-side{width:auto;max-height:38vh;border-right:none;border-top:1px solid var(--border-color,#ddd);order:2}}
`;
        document.head.appendChild(st);
    }

    // open(file, existing, options) -> Promise of {file, original, map, boxes, count} once applied, or
    // null if cancelled. `file` is always the client's original PDF; `existing` (an earlier result) brings
    // its boxes back. options.items: this document type's personal items (kind keys) -- a checklist to
    // cover, in order; options.prefill: {NAME, FATHER, DOB, NATIONAL-ID} from a passport typed in by hand.
    async function open(file, existing, options) {
        const items = (options && Array.isArray(options.items) ? options.items : []).filter(k => KIND[k]);
        const prefill = (options && options.prefill) || {};
        await ensurePdfLibs();
        injectStyle();
        const srcBytes = new Uint8Array(await file.arrayBuffer());
        const pdf = await window.pdfjsLib.getDocument({ data: srcBytes.slice() }).promise;

        return new Promise(resolve => {
            const boxes = (existing && existing.boxes ? existing.boxes : []).map(b => ({ ...b }));
            let nextId = boxes.reduce((m, b) => Math.max(m, b.id), 0) + 1;
            let selected = null;
            const covered = k => boxes.some(b => b.kind === k);
            const nextItem = () => items.find(k => !covered(k)) || null;
            let current = nextItem() || 'NAME';   // the kind the next box gets
            // a new box's value: what was typed for an earlier box of its kind, else the passport's
            const defaultValue = kind => {
                if (KIND[kind].noValue) return '';
                const earlier = boxes.filter(b => b.kind === kind && String(b.value || '').trim());
                return earlier.length ? earlier[earlier.length - 1].value : (prefill[kind] || '');
            };
            const kindChoices = items.length ? [...new Set([...items, 'OTHER'])].map(k => KIND[k]) : KINDS;

            const modal = document.createElement('div');
            modal.id = 'rdx-modal';
            modal.innerHTML = `
<div class="rdx-shell" role="dialog" aria-label="پوشاندن اطلاعات شخصی">
  <div class="rdx-top">
    <h3>🔒 پوشاندن اطلاعات شخصی</h3>
    <span style="flex:1"></span>
    <button type="button" class="rdx-btn" data-act="cancel">انصراف</button>
    <button type="button" class="rdx-btn pri" data-act="apply">اعمال و ادامه</button>
    <p>روی صفحه بکشید تا روی نام، کد ملی، عکس و ... کادر بیفتد. نوع هر کادر را انتخاب کنید و اگر خواستید مقدار انگلیسی آن را بنویسید: سند با کادرهای سفید برچسب‌دار (مثل [NAME]) ارسال می‌شود و مقدارها فقط در همین مرورگر می‌مانند و هنگام دانلود ترجمه در فایل Word جایگزین می‌شوند.</p>
  </div>
  <div class="rdx-body">
    <div class="rdx-pages"></div>
    <div class="rdx-side"></div>
  </div>
</div>`;
            document.body.appendChild(modal);
            const prevOverflow = document.body.style.overflow;
            document.body.style.overflow = 'hidden';
            const pagesEl = modal.querySelector('.rdx-pages');
            const sideEl = modal.querySelector('.rdx-side');
            const pageEls = [];

            function close(result) {
                document.body.style.overflow = prevOverflow;
                modal.remove();
                resolve(result);
            }

            function renderBoxes() {
                assignLabels(boxes);
                pageEls.forEach((el, i) => {
                    el.querySelectorAll('.rdx-box').forEach(n => n.remove());
                    boxes.filter(b => b.page === i).forEach(b => {
                        const n = document.createElement('div');
                        n.className = 'rdx-box' + (b.id === selected ? ' sel' : '');
                        Object.assign(n.style, { left: b.x * 100 + '%', top: b.y * 100 + '%', width: b.w * 100 + '%', height: b.h * 100 + '%' });
                        n.textContent = b.label;
                        n.addEventListener('pointerdown', e => { e.stopPropagation(); selected = b.id; renderBoxes(); renderSide(); });
                        el.appendChild(n);
                    });
                });
            }

            function checklist() {
                if (!items.length) return '';
                const chips = [...new Set([...items, 'OTHER'])].map(k => {
                    const done = covered(k), cur = k === current;
                    return `<button type="button" data-item="${k}" style="margin:2px;padding:4px 8px;border-radius:999px;font-size:11px;cursor:pointer;`
                         + `border:1px solid ${cur ? 'var(--accent,#2563eb)' : 'var(--border-color,#ccc)'};`
                         + `background:${cur ? 'var(--accent,#2563eb)' : 'transparent'};color:${cur ? 'var(--btn-text-on-accent,#fff)' : 'inherit'}">`
                         + `${done ? '✓ ' : ''}${esc(KIND[k].fa)}</button>`;
                }).join('');
                const left = items.filter(k => !covered(k));
                return `<div style="margin-bottom:10px;font-size:12px;line-height:1.8">
  <div style="font-weight:800;margin-bottom:4px">موارد شخصی این مدرک</div>
  <div>${chips}</div>
  <div style="margin-top:4px;opacity:.8">${left.length ? `کادر بعدی: <b>${esc(KIND[current].fa)}</b> — روی محل آن در سند بکشید.` : '✓ همه موارد پوشانده شد.'}</div>
</div>`;
            }

            function renderSide() {
                if (!boxes.length) {
                    sideEl.innerHTML = checklist() + '<p style="font-size:12px;opacity:.75;line-height:1.9">هنوز کادری نکشیده‌اید. روی هر بخش شخصی سند (نام، نام پدر، کد ملی، شماره شناسنامه، تاریخ تولد، عکس ...) بکشید. اگر این مورد در چند صفحه تکرار شده، روی همه کادر بکشید.</p>';
                    bindChecklist();
                    return;
                }
                sideEl.innerHTML = checklist() + boxes.map(b => {
                    const k = KIND[b.kind];
                    return `<div class="rdx-item${b.id === selected ? ' sel' : ''}" data-id="${b.id}">
  <button type="button" class="rdx-del" data-del="${b.id}">حذف</button>
  <b>${esc(b.label)}</b> <span style="opacity:.7">· صفحه ${b.page + 1}</span>
  <select data-kind="${b.id}">${(kindChoices.includes(KIND[b.kind]) ? kindChoices : [...kindChoices, KIND[b.kind]]).map(o => `<option value="${o.key}"${o.key === b.kind ? ' selected' : ''}>${esc(o.fa)}</option>`).join('')}</select>
  ${k.noValue ? '<div style="margin-top:4px;opacity:.75">در ترجمه: [Holder\'s Photo]</div>'
              : `<input type="text" data-val="${b.id}" value="${esc(b.value || '')}" placeholder="${esc(k.hint || '')} (اختیاری)">`}
</div>`;
                }).join('');
                bindChecklist();
                sideEl.querySelectorAll('[data-del]').forEach(btn => btn.onclick = () => {
                    const i = boxes.findIndex(b => b.id === +btn.dataset.del);
                    if (i >= 0) boxes.splice(i, 1);
                    current = nextItem() || current;
                    renderBoxes(); renderSide();
                });
                sideEl.querySelectorAll('[data-kind]').forEach(sel => sel.onchange = () => {
                    const b = boxes.find(x => x.id === +sel.dataset.kind);
                    b.kind = sel.value;
                    b.value = KIND[b.kind].noValue ? '' : defaultValue(b.kind);
                    current = nextItem() || current;
                    renderBoxes(); renderSide();
                });
                sideEl.querySelectorAll('[data-val]').forEach(inp => inp.oninput = () => {
                    boxes.find(x => x.id === +inp.dataset.val).value = inp.value;
                });
                sideEl.querySelectorAll('.rdx-item').forEach(it => it.addEventListener('click', e => {
                    if (e.target.closest('select,input,button')) return;
                    selected = +it.dataset.id; renderBoxes(); renderSide();
                }));
            }

            function bindChecklist() {
                sideEl.querySelectorAll('[data-item]').forEach(btn => btn.onclick = () => {
                    current = btn.dataset.item; renderSide();
                });
            }

            // the pages, drawn to fit the editor's width
            (async () => {
                const width = Math.min(pagesEl.clientWidth - 24, 900);
                const ratio = Math.min(window.devicePixelRatio || 1, 2);
                for (let i = 0; i < pdf.numPages; i++) {
                    const page = await pdf.getPage(i + 1);
                    const base = page.getViewport({ scale: 1 });
                    const vp = page.getViewport({ scale: (width / base.width) * ratio });
                    const wrap = document.createElement('div');
                    wrap.className = 'rdx-page';
                    wrap.style.width = width + 'px';
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
                    wrap.appendChild(canvas);
                    pagesEl.appendChild(wrap);
                    pageEls[i] = wrap;
                    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                    attachDrawing(wrap, i);
                }
                renderBoxes();
            })().catch(() => { alert('نمایش صفحات این PDF ممکن نشد.'); close(null); });

            function attachDrawing(el, pageIndex) {
                let start = null, box = null;
                const point = e => {
                    const r = el.getBoundingClientRect();
                    return { x: Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1),
                             y: Math.min(Math.max((e.clientY - r.top) / r.height, 0), 1) };
                };
                el.addEventListener('pointerdown', e => {
                    if (e.button !== undefined && e.button !== 0) return;
                    e.preventDefault();
                    el.setPointerCapture(e.pointerId);
                    start = point(e);
                    box = { id: nextId++, page: pageIndex, x: start.x, y: start.y, w: 0, h: 0, kind: current,
                            value: defaultValue(current) };
                    boxes.push(box);
                    selected = box.id;
                });
                el.addEventListener('pointermove', e => {
                    if (!start) return;
                    const p = point(e);
                    Object.assign(box, { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y),
                                         w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) });
                    renderBoxes();
                });
                const end = () => {
                    if (!start) return;
                    start = null;
                    if (box.w < 0.01 || box.h < 0.006) boxes.splice(boxes.indexOf(box), 1);   // a click, not a box
                    box = null;
                    current = nextItem() || current;   // on to the next item still to cover
                    renderBoxes(); renderSide();
                };
                el.addEventListener('pointerup', end);
                el.addEventListener('pointercancel', end);
            }

            modal.querySelector('[data-act="cancel"]').onclick = () => close(null);
            modal.querySelector('[data-act="apply"]').onclick = async e => {
                if (!boxes.length) { close({ file, original: file, map: {}, boxes: [], count: 0 }); return; }
                const left = items.filter(k => !covered(k));
                if (left.length && !confirm('این موارد هنوز پوشانده نشده‌اند و در ترجمه خوانده می‌شوند:\n'
                                            + left.map(k => '• ' + KIND[k].fa).join('\n') + '\n\nبا همین وضع ادامه می‌دهید؟')) return;
                const btn = e.currentTarget;
                btn.disabled = true; btn.textContent = 'در حال ساخت PDF...';
                try {
                    const out = await build(pdf, boxes, file.name);
                    const map = {};
                    boxes.forEach(b => { if (!KIND[b.kind].noValue && String(b.value || '').trim()) map[b.label] = b.value.trim(); });
                    close({ file: out, original: file, map, boxes: boxes.map(b => ({ ...b })), count: boxes.length });
                } catch (err) {
                    btn.disabled = false; btn.textContent = 'اعمال و ادامه';
                    alert('ساخت PDF پوشانده‌شده ممکن نشد. لطفاً دوباره تلاش کنید.');
                }
            };
            renderSide();
        });
    }

    // the redacted PDF: every page at 300 dpi with the boxes painted white
    // and labelled, each page the size of the original
    async function build(pdf, boxes, name) {
        assignLabels(boxes);
        const out = await window.PDFLib.PDFDocument.create();
        for (let i = 0; i < pdf.numPages; i++) {
            const page = await pdf.getPage(i + 1);
            const base = page.getViewport({ scale: 1 });
            let scale = RENDER_DPI / 72;
            scale = Math.min(scale, MAX_SIDE_PX / Math.max(base.width, base.height));
            const vp = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            boxes.filter(b => b.page === i).forEach(b => {
                const x = b.x * canvas.width, y = b.y * canvas.height, w = b.w * canvas.width, h = b.h * canvas.height;
                ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, h);
                const line = Math.max(2, Math.round(canvas.width / 1200));
                ctx.strokeStyle = '#000'; ctx.lineWidth = line; ctx.strokeRect(x + line / 2, y + line / 2, w - line, h - line);
                let size = Math.max(14, Math.min(h * 0.6, 80));
                ctx.font = `bold ${size}px Arial, Helvetica, sans-serif`;
                while (size > 14 && ctx.measureText(b.label).width > w * 0.9) {
                    size -= 2; ctx.font = `bold ${size}px Arial, Helvetica, sans-serif`;
                }
                ctx.fillStyle = '#000'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                ctx.fillText(b.label, x + w / 2, y + h / 2);
            });
            const jpeg = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.9));
            const img = await out.embedJpg(new Uint8Array(await jpeg.arrayBuffer()));
            const p = out.addPage([base.width, base.height]);
            p.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
            canvas.width = canvas.height = 0;   // free the memory now
        }
        const bytes = await out.save();
        return new File([bytes], name.replace(/\.pdf$/i, '') + '.pdf', { type: 'application/pdf' });
    }

    window.DeepTRedaction = { open, fillDocx, saveForJob, getForJob, valueFor, jalaliToGregorian, assignLabels, KINDS };
})();
