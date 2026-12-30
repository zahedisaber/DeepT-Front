/* ========================================================================
   DeepT front-end application logic (app.js)
   ------------------------------------------------------------------------
   FEATURES: auth (DeepT-Core), passport extraction, document translation
   pipeline, dashboard / clients / work-orders / schedule / settings / invoice
   / client-profile / admin-CRM, Sanam import, wallet+Shaparak, date tool,
   quick-start (no-signup), SPA routing (404.html redirect -> applyRouteForPath).

   INTEGRATION CONTRACTS (do not change without a matching backend change):
     CORE            -> https://core.deept.ir  (auth/wallet/jobs/clients/invoices)
     BACKEND         -> https://backend.deept.ir (translation + passport)
     X-Service-Secret -> INTERNAL_SERVICE_SECRET (service-to-service, BackEnd side)
   State is persisted in localStorage under the deept_* keys (see SESSION section).
/* ============ CONFIGURATION & BACKEND ENDPOINTS ============ Core = auth/wallet/jobs/clients/invoices; BackEnd = translation + passport.
   QS_* point at a legacy quick-start server override; getActiveBackendOrigin()
   is the live switch. ============ */
// const CORE    = 'http://127.0.0.1:8001';
// const BACKEND = 'http://127.0.0.1:8000';

const CORE    = 'https://core.deept.ir';
const BACKEND = 'https://backend.deept.ir';
// Transparent Cloudflare Worker proxy in front of the same Back-End (see
// deept-back-end's cloudflare-customer-relay/worker.js) -- last-resort
// fallback for executeTranslationPipeline() when a direct upload to
// BACKEND keeps failing. Iran's filtering intermittently resets
// connections to Render's IP range specifically (net::ERR_CONNECTION_
// RESET, stable from outside Iran with or without a VPN); Cloudflare's
// shared edge tends to be reachable even when that direct path isn't.
const BACKEND_RELAY = 'https://deept-backend-relay.zahedi-saber.workers.dev';

// ═══════════════════════════════════════════════════════════
// DOCUMENT REGISTRY
// To add a new document type: add one entry here. Nothing else changes.
// Fields:
//   label    → Persian name shown in dropdown
//   endpoint → full backend URL for this document type
//   active   → false shows as "به زودی" and is disabled
//   usePassportSession → true means session_id is sent with the request
//   onlyFor  → SHA-256 of the account e-mails (trimmed, lowercased); when set,
//              only those accounts see the entry (the backend refuses everyone
//              else as well). The addresses themselves aren't written here.
// ═══════════════════════════════════════════════════════════
// DeepT's test account and Javan translation office.
// Redaction («پوشاندن اطلاعات شخصی»): DeepT's test account only, while it is tried out.
const REDACTION_ACCOUNTS = [
    '1353340436f743fddd5f99790252f982a51c74de57bb631f6434208a7ff81b98',
];
const BIRTH_CERTIFICATE_ACCOUNTS = [
    '1353340436f743fddd5f99790252f982a51c74de57bb631f6434208a7ff81b98',
    'c9cb233c82fe991737942db44b6cd022af7403361450f51d66d89f673ef91409',
];
const DOCUMENT_REGISTRY = {
    'police-certificate': {
        label:               'گواهی عدم سوء پیشینه',
        endpoint: `${BACKEND}/api/translate/police-certificate`,
        active:              true,
        usePassportSession:  true,
    },
    'vehicle-deed': {
        label:               'سند مالکیت خودرو (برگ سبز)',
        endpoint: `${BACKEND}/api/translate/vehicle-deed`,
        // Re-enabled after the BackEnd rework (DeepT-Back-End #71: eboo OCR
        // for the Number / postal code / national ID, Gemini for the rest).
        active:              true,
        usePassportSession:  true,
    },
    'notary-deed': {
        label:               'اسناد دفترخانه (سند رسمی)',
        endpoint: `${BACKEND}/api/translate/notary-deed`,
        active:              true,
        usePassportSession:  true,
        // Notary deed scans run large (multi-page, high-res) and were
        // failing after all 3 direct-upload attempts with no fallback
        // (DeepT-Back-End now accepts upload_id here too -- see
        // notary_deed.py's handle_notary_translation).
        chunkedUpload:       true,
    },
    'academic-transcript': {
        label:               'ریزنمرات علوم پزشکی',
        endpoint: `${BACKEND}/api/translate/academic-transcript`,
        active:              true,
        usePassportSession:  true,
        courseCodesToggle:   true,   // shows the "نمایش کد دروس" checkbox, sends include_course_codes
        chunkedUpload:       true,   // backend accepts upload_id as a fallback for large/flaky uploads
    },
    'gazette-notice': {
        label:               'آگهی تاسیس / تغییرات (روزنامه رسمی)',
        endpoint: `${BACKEND}/api/translate/gazette-notice`,
        active:              true,
        // Backend (gazette_notice.py) already accepts session_ids and
        // matches them against named individuals (board members, etc.)
        // via match_parties_to_identities -- this was just never turned
        // on here, so the passport UI (including "+ افزودن پاسپورت" for
        // more than one named individual) never showed for this type.
        usePassportSession:  true,
    },
    'high-school-transcript': {
        label:               'ریزنمرات دبیرستان',
        endpoint: `${BACKEND}/api/translate/high-school-transcript`,
        active:              true,
        usePassportSession:  true,
        courseCodesToggle:   true,   // the "نمایش کد دروس" checkbox, sends include_course_codes
    },
    'ownership-deed': {
    label: 'سند مالکیت (تک برگ؛ نام مالک اول)',
    endpoint: `${BACKEND}/api/translate/ownership-deed`,
    active: true,
    usePassportSession: true,
    },
    'azad-transcript': {
        label:               'ریزنمرات دانشگاه آزاد اسلامی',
        endpoint: `${BACKEND}/api/translate/azad-transcript`,
        active:              true,
        usePassportSession:  true,
    },
    'azad-provisional-transcript': {
        label:               'ریزنمرات موقت دانشگاه آزاد اسلامی',
        // Provisional transcript printout: semester blocks read from
        // enlarged crops (see azad_provisional_transcript.py on
        // DeepT-Back-End). Passport sessions are matched to the student.
        endpoint: `${BACKEND}/api/translate/azad-provisional-transcript`,
        active:              true,
        usePassportSession:  true,
        courseCodesToggle:   true,
    },
    'general-transcript': {
        label:               'ریزنمرات سیستم گلستان',
        endpoint: `${BACKEND}/api/translate/general-transcript`,
        active:              true,
        usePassportSession:  true,
        courseCodesToggle:   true,
        chunkedUpload:       true,
        // the «پوشاندن اطلاعات شخصی» editor (assets/redaction.js): this document's personal
        // items, the checklist to cover. A document with this has no passport upload (privacy).
        redaction:           ['NAME', 'FATHER', 'STUDENT-NO', 'NATIONAL-ID', 'BIRTH-CERT-NO', 'DOB', 'PLACE', 'PHOTO'],
    },
    'ferdowsi-transcript': {
        label:               'ریزنمرات دانشگاه فردوسی مشهد',
        // Ferdowsi University's own printout (کارنامه فارغ التحصیلی): each
        // semester box read enlarged (see ferdowsi_transcript.py on
        // DeepT-Back-End). Passport sessions are matched to the student.
        endpoint: `${BACKEND}/api/translate/ferdowsi-transcript`,
        active:              true,
        usePassportSession:  true,
        courseCodesToggle:   true,
        chunkedUpload:       true,
        // the «پوشاندن اطلاعات شخصی» editor (assets/redaction.js): this document's personal
        // items, the checklist to cover. A document with this has no passport upload (privacy).
        redaction:           ['NAME', 'FATHER', 'STUDENT-NO', 'NATIONAL-ID', 'BIRTH-CERT-NO', 'DOB', 'PLACE'],
    },
    'bank-statement': {
        label:               'گردش حساب بانکی',
        // Any Iranian bank's statement: each page read in enlarged strips,
        // balances checked row by row (see bank_statement.py on
        // DeepT-Back-End). Priced per page.
        endpoint: `${BACKEND}/api/translate/bank-statement`,
        active:              true,
        chunkedUpload:       true,
    },
    'kerman-medical-transcript': {
        label:               'ریزنمرات ساعتی دانشگاه علوم پزشکی',
        // A university of medical sciences' hourly transcript (built on Kerman's)
        // (کارنامه ساعتی -- credits and hours by theory / practical /
        // internship) and the overall transcript (کارنامه کل), together or
        // apart; each page read in enlarged strips, points checked against
        // credits x grade (see kerman_medical_transcript.py on DeepT-Back-End).
        // Priced per page like the other transcripts.
        endpoint: `${BACKEND}/api/translate/kerman-medical-transcript`,
        active:              true,
        chunkedUpload:       true,
        usePassportSession:  true,   // a confirmed passport is matched to the student
        courseCodesToggle:   true,
        // the «پوشاندن اطلاعات شخصی» editor (assets/redaction.js): this document's personal
        // items, the checklist to cover. A document with this has no passport upload (privacy).
        redaction:           ['NAME', 'FATHER', 'NATIONAL-ID', 'BIRTH-CERT-NO', 'DOB', 'STUDENT-NO', 'PHOTO'],
    },
    'insurance-record': {
        label:               'سوابق کامل بیمه تامین اجتماعی',
        endpoint: `${BACKEND}/api/translate/insurance-record`,
        active:              true,
        usePassportSession:  true,
    },
    'consolidated-insurance-record': {
        label:               'سوابق تلفیقی بیمه تامین اجتماعی',
        endpoint: `${BACKEND}/api/translate/consolidated-insurance-record`,
        active:              true,
        usePassportSession:  true,
    },
    'insurance-list-receipt': {
        label:               'رسید بیمه شدگان لیست اینترنتی-تامین اجتماعی',
        // Employer's monthly list: page-1 summary + employee wage table
        // (see insurance_list_receipt.py on DeepT-Back-End). No passport
        // matching on the backend -- usePassportSession only keeps the
        // usual client link (client_id) in the request.
        endpoint: `${BACKEND}/api/translate/insurance-list-receipt`,
        active:              true,
        usePassportSession:  true,
    },
    'insurance-wage-record': {
        label:               'سوابق پرداخت حق بیمه و ریز دستمزد - تامین اجتماعی',
        // Days worked and wage per month for every workshop-year (see
        // insurance_wage_record.py on DeepT-Back-End). The backend matches
        // passport sessions to the insured person (name + date of birth).
        endpoint: `${BACKEND}/api/translate/insurance-wage-record`,
        active:              true,
        usePassportSession:  true,
    },
    'building-permit': {
        label:               'پروانه های ساختمانی',
        endpoint: `${BACKEND}/api/translate/building-permit`,
        active:              true,
        usePassportSession:  true,
    },
    'national-id-card': {
        label:               'کارت ملی',
        // Text read by eboo OCR, not Gemini vision (see national_id_card.py
        // on DeepT-Back-End). One file: front only, or a PDF of both sides.
        endpoint: `${BACKEND}/api/translate/national-id-card`,
        active:              true,
        usePassportSession:  true,
    },
    // Birth certificate: DeepT's test account only while the general format
    // is being finished (DeepT-Back-End refuses other accounts with 403).
    'birth-certificate-over-15': {
        label:               'شناسنامه بالای ۱۵ سال',
        endpoint: `${BACKEND}/api/translate/birth-certificate-over-15`,
        active:              true,
        usePassportSession:  true,
        onlyFor:             BIRTH_CERTIFICATE_ACCOUNTS,
    },
    'birth-certificate-under-15': {
        label:               'شناسنامه زیر ۱۵ سال',
        endpoint: `${BACKEND}/api/translate/birth-certificate-under-15`,
        active:              true,
        usePassportSession:  true,
        onlyFor:             BIRTH_CERTIFICATE_ACCOUNTS,
    },
};

let lastDocQuery = '';   // the dropdown's last search text (before buildDocDropdown, which uses it)

// The signed-in account's e-mail as SHA-256 hex (see onlyFor above). Hashing
// is asynchronous: until it is done the restricted entries stay hidden, and
// the dropdown is drawn again once it is.
const emailHashes = {};
function emailHashFor(email) {
    if (!email) return '';
    if (email in emailHashes) return emailHashes[email];
    emailHashes[email] = null;                                   // being worked out
    try {
        crypto.subtle.digest('SHA-256', new TextEncoder().encode(email)).then(buf => {
            emailHashes[email] = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
            try { renderDocDropdownList(lastDocQuery); } catch (e) { /* not drawn yet */ }
        }).catch(() => { emailHashes[email] = ''; });
    } catch (e) { emailHashes[email] = ''; }
    return null;
}

// Whether the signed-in account may see this entry (see onlyFor above).
// redaction for this document and this account (the registry's list, and REDACTION_ACCOUNTS)
function redactionFor(doc) {
    if (!doc || !Array.isArray(doc.redaction) || !doc.redaction.length) return null;
    const email = (localStorage.getItem('deept_user_email') || '').trim().toLowerCase();
    const hash = emailHashFor(email);
    return hash && REDACTION_ACCOUNTS.includes(hash) ? doc.redaction : null;
}
function docVisibleToUser(doc) {
    if (!doc.onlyFor) return true;
    const email = (localStorage.getItem('deept_user_email') || '').trim().toLowerCase();
    const hash = emailHashFor(email);
    return !!hash && doc.onlyFor.includes(hash);
}

// Populate the hidden native select (kept so every other part of the app
// can keep reading docTemplate.value unchanged) AND the searchable list.
(function buildDocDropdown() {
    const sel = document.getElementById('docTemplate');
    if (!sel) return;
    sel.innerHTML = '';

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'یک مدرک انتخاب کنید';
    placeholder.disabled = true;
    placeholder.selected = true;
    sel.appendChild(placeholder);

    Object.entries(DOCUMENT_REGISTRY).forEach(([key, doc]) => {
        const opt = document.createElement('option');
        opt.value    = key;
        opt.textContent = doc.active ? doc.label : `${doc.label} — به زودی`;
        opt.disabled = !doc.active;
        sel.appendChild(opt);
    });

    renderDocDropdownList('');
})();

/* ============ SECTION: DOCUMENT-TYPE SEARCH DROPDOWN ============
   Searchable <input> + hidden <select> (id: docTemplate*) so old flowing
   markup still works with handleDocTypeSelected(). ============ */
function renderDocDropdownList(query) {
    lastDocQuery = query || '';
    const list = document.getElementById('docTemplateOptions');
    if (!list) return;
    list.innerHTML = '';

    const q = (query || '').trim().toLowerCase();
    const entries = Object.entries(DOCUMENT_REGISTRY).filter(([key, doc]) => {
        if (!docVisibleToUser(doc)) return false;
        if (!q) return true;
        return doc.label.toLowerCase().includes(q);
    });

    if (!entries.length) {
        const empty = document.createElement('div');
        empty.className = 'px-3 py-2 text-xs';
        empty.style.color = 'var(--text-muted)';
        empty.textContent = 'موردی یافت نشد';
        list.appendChild(empty);
        return;
    }

    entries.forEach(([key, doc]) => {
        const item = document.createElement('div');
        item.className = 'px-3 py-2 text-sm cursor-pointer';
        item.style.fontFamily = "'Vazirmatn',sans-serif";
        item.textContent = doc.active ? doc.label : `${doc.label} — به زودی`;
        if (doc.active && redactionFor(doc)) {   // can be translated with the personal details covered
            const badge = document.createElement('span');
            badge.textContent = ' 🔒 قابل پوشاندن اطلاعات شخصی';
            badge.style.cssText = 'font-size:11px;color:var(--accent);margin-right:6px;';
            item.appendChild(badge);
        }
        if (!doc.active) {
            item.style.opacity = '0.5';
            item.style.cursor = 'not-allowed';
        } else {
            item.addEventListener('mouseenter', () => { item.style.background = 'var(--accent-hover)'; });
            item.addEventListener('mouseleave', () => { item.style.background = ''; });
            item.addEventListener('click', () => {
                document.getElementById('docTemplate').value = key;
                document.getElementById('docTemplateSearch').value = doc.label;
                document.getElementById('docTemplate').dispatchEvent(new Event('change'));
                closeDocDropdownList();
            });
        }
        list.appendChild(item);
    });
}

function filterDocDropdown() {
    const query = document.getElementById('docTemplateSearch').value;
    openDocDropdownList();
    renderDocDropdownList(query);
}

function openDocDropdownList() {
    renderDocDropdownList(lastDocQuery);   // rebuilt on open: entries with onlyFor follow the signed-in account
    const input = document.getElementById('docTemplateSearch');
    const list = document.getElementById('docTemplateOptions');
    const rect = input.getBoundingClientRect();
    const availableBelow = window.innerHeight - rect.bottom - 12;
    const maxHeight = Math.max(160, Math.min(320, availableBelow));
    list.style.position = 'fixed';
    list.style.top = (rect.bottom + 4) + 'px';
    list.style.left = rect.left + 'px';
    list.style.width = rect.width + 'px';
    list.style.maxHeight = maxHeight + 'px';
    list.style.overflowY = 'auto';
    list.classList.remove('hidden');
}

function closeDocDropdownList() {
    document.getElementById('docTemplateOptions').classList.add('hidden');
}

document.addEventListener('click', (e) => {
    const wrapper = document.getElementById('docTemplateSearch')?.closest('.relative');
    if (wrapper && !wrapper.contains(e.target)) {
        closeDocDropdownList();
    }
});
// ─── APP STATE ───
// ─── SESSION — reads from real auth (deept_token) or falls back to mock ───
/* ============ SECTION: SESSION & PERSISTED STATE ============
   localStorage keys (deept_*) are the source of truth for auth + wallet;
   loadSession() then derived state below. ============ */

function loadSession() {
    const token = localStorage.getItem('deept_token');
    const userId = localStorage.getItem('deept_user_id');

    // Real authenticated session
    if (token && userId) {
        const email = localStorage.getItem('deept_user_email') || '';
        const userName = localStorage.getItem('deept_user_name') || '';

        return {
            token,
            user_id: userId,
            email,
            username: userName || (email ? email.split('@')[0] : ''),
            type: localStorage.getItem('deept_account_type') || 'individual',
            contact: localStorage.getItem('deept_contact_info') || '',
            office: localStorage.getItem('deept_office_name') || '',
            is_admin: localStorage.getItem('deept_is_admin') === '1'
        };
    }

    // Test/mock session
    try {
        return JSON.parse(
            localStorage.getItem('deept_mock_user') || 'null'
        );
    } catch (error) {
        console.warn('Invalid mock session:', error);
        localStorage.removeItem('deept_mock_user');
        return null;
    }
}

async function syncProfileFromServer() {
    if (!currentUserSession || !currentUserSession.token) return;
    try {
        const res = await fetch(`${CORE}/auth/verify`, {
            headers: { 'Authorization': `Bearer ${currentUserSession.token}` }
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!data.valid) return;
        let changed = false;
        if (data.account_type && data.account_type !== currentUserSession.type) {
            localStorage.setItem('deept_account_type', data.account_type);
            currentUserSession.type = data.account_type;
            changed = true;
        }
        // office_name/contact_info can legitimately be cleared back to ''
        // by the server (see saveProfileConfiguration()), unlike
        // account_type above -- so these compare/store even when falsy,
        // rather than only ever moving away from the default.
        const officeName = data.office_name || '';
        if (officeName !== (currentUserSession.office || '')) {
            localStorage.setItem('deept_office_name', officeName);
            currentUserSession.office = officeName;
            changed = true;
        }
        const contactInfo = data.contact_info || '';
        if (contactInfo !== (currentUserSession.contact || '')) {
            localStorage.setItem('deept_contact_info', contactInfo);
            currentUserSession.contact = contactInfo;
            changed = true;
        }
        if (changed) syncUserSessionDOM();
    } catch (e) { /* offline or Core unreachable -- keep the cached value, try again next load */ }
}

// ═══════════════════════════════════════════════════════════
// SYSTEM ANNOUNCEMENT BANNER (پنل مدیریت → publishSystemAnnouncement())
// ═══════════════════════════════════════════════════════════
// Shows an admin-published alert at the top of every logged-in user's
// dashboard (see announcements.py). Keyed by the announcement's own
// created_at, not a plain "seen it" flag -- so dismissing one doesn't
// hide a newer one published later in the same browser.
async function loadSystemAnnouncement() {
    if (!currentUserSession || !currentUserSession.token) return;
    const banner = document.getElementById('systemAnnouncementBanner');
    if (!banner) return;
    try {
        const res = await fetch(`${CORE}/announcements/active`, {
            headers: { 'Authorization': `Bearer ${currentUserSession.token}` }
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!data.active) { banner.classList.add('hidden'); return; }
        if (localStorage.getItem('deept_dismissed_announcement') === data.created_at) {
            banner.classList.add('hidden');
            return;
        }
        document.getElementById('systemAnnouncementText').textContent = data.message;
        banner.dataset.createdAt = data.created_at;
        banner.classList.remove('hidden');
        banner.classList.add('flex');
    } catch (e) { /* offline or Core unreachable -- leave banner as it was */
    } finally {
        // Whatever the banner ended up doing (appearing, staying hidden,
        // or resolving after a view was already open) -- make sure
        // whichever view is open right now reserves the right amount of
        // top space for the header's ACTUAL current height. See
        // reflowOpenViewHeaderPadding()'s own comment for why this can't
        // just be done once, synchronously, at view-open time.
        reflowOpenViewHeaderPadding();
    }
}

function dismissSystemAnnouncement() {
    const banner = document.getElementById('systemAnnouncementBanner');
    if (!banner) return;
    if (banner.dataset.createdAt) {
        localStorage.setItem('deept_dismissed_announcement', banner.dataset.createdAt);
    }
    banner.classList.add('hidden');
    banner.classList.remove('flex');
    reflowOpenViewHeaderPadding();
}

// showFullView() measures .header-bar's live height once, when a view
// first opens, and reserves that much top padding so the view's own
// content never renders under the fixed header -- including
// systemAnnouncementBanner, since it's part of .header-bar's own box (see
// its HTML comment). But loadSystemAnnouncement() fetches and toggles
// that banner ASYNCHRONOUSLY, after the page's own startup routing may
// have already opened a view (most visibly on a direct URL load/refresh
// of a route like /price-list, where showFullView() runs before that
// fetch resolves) -- so the reserved padding can be a stale, too-short
// snapshot from before the banner appeared, leaving the header's real
// (now taller) box overlapping the top of the page. Re-measuring and
// re-applying padding here, right after the banner's visibility is
// actually known (shown or dismissed), fixes that regardless of why the
// original measurement was stale.
function reflowOpenViewHeaderPadding() {
    const headerEl = document.querySelector('.header-bar');
    if (!headerEl || headerEl.classList.contains('hidden')) return;
    const openViewId = ['workspaceDashboard', 'clientsWorkspace', 'adminDashboard',
        'clientProfilePage', 'workSchedulePage', 'settingsPage', 'accountSettingsPage',
        'docSamplesPage', 'myPriceListPage', 'hrPage', 'homePanelsPage', 'dateConverterPage']
        .find(id => {
            const el = document.getElementById(id);
            return el && !el.classList.contains('hidden');
        });
    if (!openViewId) return;
    document.getElementById(openViewId).style.paddingTop = (headerEl.offsetHeight + 16) + 'px';
}

let currentUserSession = loadSession();
let trackingProjectsDatabase = [];
let resetPasswordToken = null; // carried from ?reset_token=... on page load through to handleResetPassword()

// ─── PASSPORT SESSION STATE ───
let wantRedaction = null;   // a redactable document: true/false once the client chooses on the passport step
let confirmedPassports = [];   // every confirmed passport lives here -- no more "first one is special"
let selectedClientId   = null; // set when the session came from "select existing client" -- sent as client_id on submit

// Multi-passport jobs (e.g. a client bringing a spouse's or child's
// passport too) -- the FIRST identity saved this session is the main
// contact; everyone after that attaches to that profile as a نفر مرتبط
// (related person) instead of becoming their own separate client.
let mainContactClientId     = null;
let mainContactNationalId   = null;

/* ============ SECTION: PASSPORT PIPELINE STATE ============
   confirmedPassports/selectedClientId/mainContact* back the multi-party
   passport workflow; pp* fields hold the in-flight intent. ============ */
function getActiveBackendOrigin() {
    const docType = document.getElementById('docTemplate').value;
    const docDef  = DOCUMENT_REGISTRY[docType];
    if (docDef && docDef.endpoint) {
        try { return new URL(docDef.endpoint).origin; } catch(e) {}
    }
    return BACKEND; // fallback before a document type is selected
}
let ppSelectedFile  = null;
let ppCurrentMode   = null;   // 'upload' | 'manual' | 'skip'
let docSelectedFile = null;
// the client's redaction of docSelectedFile (assets/redaction.js): {file,
// original, map, boxes, count} -- or null. map ({"[NAME]": "..."}) stays in
// this browser: saved per job, filled into the Word file on download.
let docRedaction = null;

// ═══════════════════════════════════════════════════════════
// TOAST
// ═══════════════════════════════════════════════════════════

// Escapes user-controlled text before it's interpolated into innerHTML.
// REQUIRED wherever a template literal injects data that originated from
// a user (signup name/email, uploaded filenames, manually-entered names,
// backend error messages that may echo input) -- without this, a user
// could set e.g. their signup name to a <script>/onerror payload and have
// it execute in another user's (or an admin's) browser when that data is
// rendered elsewhere.
/* ============ SECTION: SHARED UI UTILITIES ============
   escapeHtml/showToast used across every feature. ============ */
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function showToast(msg, duration=2500) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), duration);
}

// ═══════════════════════════════════════════════════════════
// THEME
// ═══════════════════════════════════════════════════════════
function toggleGlobalTheme() {
    const body = document.body;
    const next = (body.getAttribute('data-theme') || 'dark') === 'dark' ? 'light' : 'dark';
    body.setAttribute('data-theme', next);
    document.getElementById('themeBtnIcon').textContent = next === 'light' ? '🌙' : '☀️';
    document.getElementById('themeBtnText').textContent = next === 'light' ? 'تاریک' : 'روشن';
    localStorage.setItem('deept_theme', next);
}
(function(){
    const saved = localStorage.getItem('deept_theme');
    if (saved === 'light') {
        document.body.setAttribute('data-theme','light');
        document.getElementById('themeBtnIcon').textContent = '🌙';
        document.getElementById('themeBtnText').textContent = 'تاریک';
    }
})();

// ═══════════════════════════════════════════════════════════
// AUTH MODAL
// ═══════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════
// USER SESSION SYNC
// ═══════════════════════════════════════════════════════════
/* ============ SECTION: AUTH SESSION + HEADER UI ============
   Login/logout, profile account type, header badge + user-name sync. ============ */
function syncUserSessionDOM() {
    const loggedIn = !!currentUserSession;
    const toggle = (id, hide) => { const el=document.getElementById(id); if(el) el.classList.toggle('hidden', hide); };
    toggle('authHeaderBtn',      loggedIn);
    toggle('mainHeroAuthCall',   loggedIn);
    toggle('logoutHeaderBtn',    !loggedIn);
    // HR clock in/out: office-only sub-users (see hr.py) -- an "individual"
    // account has no staff to punch in/out, so this stays hidden for it.
    const isOffice = loggedIn && currentUserSession.type === 'office';
    // Nav destination buttons, now living inside the header-bar itself
    // (see index.html) rather than a separate rail element.
    toggle('railHomeBtn',        !loggedIn);
    toggle('railWorkspaceBtn',   !loggedIn);
    toggle('railClientsBtn',     !loggedIn);
    toggle('railScheduleBtn',    !loggedIn);
    toggle('railPriceListBtn',   !loggedIn);
    toggle('railOfficeFinanceBtn', !loggedIn);
    toggle('railSettingsBtn',    !loggedIn);
    toggle('railAccountSettingsBtn', !loggedIn);
    toggle('railDocSamplesBtn',  !loggedIn);
    toggle('railAdminPanelBtn',  !loggedIn || localStorage.getItem('deept_is_admin') !== '1');
    toggle('railHrClockBtn',    !isOffice);
    // صفحه نخست panel grid -- same admin/office gating as the rail buttons above.
    toggle('homePanelAdmin',    !loggedIn || localStorage.getItem('deept_is_admin') !== '1');
    toggle('homePanelHr',       !isOffice);
    const ub = document.getElementById('userBadge');
    if (ub) { ub.classList.toggle('hidden', !loggedIn); ub.style.display = loggedIn ? 'flex' : 'none'; }
    toggle('headerWalletBadge', !loggedIn);
    if (loggedIn) {
        const displayName = currentUserSession.office || currentUserSession.username || currentUserSession.email || '؟';
        const l = displayName[0].toUpperCase();
        const set = (id, val) => { const el=document.getElementById(id); if(el) el.textContent=val; };
        set('avatarLetter',       l);
        set('headerAvatarBadge',  l);
        set('headerUserName',     displayName);
        set('profileDisplayName', displayName);
        set('profileEmailBadge',  currentUserSession.email || '');
        // صفحه نخست's own read-only profile+wallet card -- same data,
        // kept in sync alongside میز کار's copy above.
        set('home-avatarLetter',       l);
        set('home-profileDisplayName', displayName);
        set('home-profileEmailBadge',  currentUserSession.email || '');
        const at = document.getElementById('accountTypeToggle');
        if (at) at.value = currentUserSession.type || 'individual';
        const pc = document.getElementById('profileContactInput');
        if (pc) pc.value = currentUserSession.contact || '';
        const on = document.getElementById('officeNameInput');
        if (on) on.value = currentUserSession.office || '';
        toggleProfileAccountType();
        refreshWalletBalanceDisplay();
    }
}

// ═══════════════════════════════════════════════════════════
// USER PROFILE PREVIEW (header userBadge click) -- a read-only glance at
// the logged-in account's own profile (a translator or office using
// DeepT), not that account's مشتریان. Full editing stays in میز کار's own
// profile card; "ویرایش پروفایل" here just jumps there.
// ═══════════════════════════════════════════════════════════
function openUserProfilePreview(event) {
    if (!currentUserSession) return;
    // A click on userBadge bubbles to the document-level listener below
    // (added so clicking anywhere outside the popover closes it) --
    // without stopping it here, the same click that opens the popover
    // would also immediately close it.
    if (event) event.stopPropagation();

    const popover = document.getElementById('userProfilePreviewModal');
    if (!popover.classList.contains('hidden')) { closeUserProfilePreview(); return; }

    const displayName = currentUserSession.office || currentUserSession.username || currentUserSession.email || '؟';
    const isOffice = currentUserSession.type === 'office';
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set('upp-avatar', displayName[0].toUpperCase());
    set('upp-name', displayName);
    set('upp-email', currentUserSession.email || '');
    set('upp-type', isOffice ? 'دارالترجمه رسمی' : 'مترجم حقیقی');

    const officeRow = document.getElementById('upp-office-row');
    if (officeRow) officeRow.classList.toggle('hidden', !isOffice || !currentUserSession.office);
    set('upp-office', currentUserSession.office || '');

    const contactRow = document.getElementById('upp-contact-row');
    if (contactRow) contactRow.classList.toggle('hidden', !currentUserSession.contact);
    set('upp-contact', currentUserSession.contact || '');

    popover.classList.remove('hidden');
    refreshWalletBalanceDisplay();
}
function closeUserProfilePreview() {
    document.getElementById('userProfilePreviewModal').classList.add('hidden');
}
// Click anywhere outside the popover (it's open: event.stopPropagation()
// on both the badge and the popover itself keep this from ever seeing a
// click meant for either) or Escape closes it.
document.addEventListener('click', () => closeUserProfilePreview());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeUserProfilePreview(); });

// ═══════════════════════════════════════════════════════════
// LOGOUT
// ═══════════════════════════════════════════════════════════
function confirmLogout()   { document.getElementById('logoutOverlay').classList.remove('hidden'); }
function closeLogoutConfirm() { document.getElementById('logoutOverlay').classList.add('hidden'); }
function executeLogout() {
    closeHrDialogs();
    currentUserSession = null;
    lastKnownJobStatuses = {};
    localStorage.removeItem('deept_mock_user');
    localStorage.removeItem('deept_token');
    localStorage.removeItem('deept_user_id');
    localStorage.removeItem('deept_user_name');
    localStorage.removeItem('deept_user_email');
    localStorage.removeItem('deept_is_admin');
    localStorage.removeItem('deept_account_type');
    localStorage.removeItem('deept_office_name');
    localStorage.removeItem('deept_contact_info');
    closeLogoutConfirm();
    closeWorkspaceDashboard();
    closeChatInterface();
    syncUserSessionDOM();
    showLandingView();
    // Leave the address bar on '/' -- otherwise it keeps showing the last
    // authenticated route (e.g. /dashboard or /account-settings) even though
    // a logged-out user shouldn't be able to land back on it.
    window.history.replaceState({}, document.title, '/');
    showToast('👋 با موفقیت خارج شدید.');
}
document.getElementById('logoutOverlay').addEventListener('click', function(e) {
    if (e.target === this) closeLogoutConfirm();
});
document.getElementById('myplRepriceModal').addEventListener('click', function(e) {
    if (e.target === this) closeMyPriceListRepriceModal();
});
document.getElementById('editWorkRecordModal').addEventListener('click', function(e) {
    if (e.target === this) closeEditWorkRecordModal();
});
document.getElementById('officeJobModal').addEventListener('click', function(e) {
    if (e.target === this) closeOfficeJobModal();
});

// ═══════════════════════════════════════════════════════════
// HR CLOCK IN / CLOCK OUT -- office accounts only (see hr.py). No login of
// their own for staff: a PIN entered here, under the OFFICE's own already-
// logged-in session, is all that identifies which staff member is
// punching -- same as a shared physical time clock. The server also
// requires the browser's current GPS position to be within a small
// radius of this office's registered location (see حضور غیاب پرسنل's
// loadHrSettings(), for registering it) -- replaced an earlier WiFi-IP
// check, which broke every time the office's ISP reassigned its public IP.
// ═══════════════════════════════════════════════════════════

// حضور غیاب is a physical, Iran-office attendance system -- a punch time
// must always read as Tehran local time, regardless of the device/browser's
// own system timezone (an office PC left on UTC, or a manager checking the
// timesheet from abroad, would otherwise silently show the wrong hour).
// clock_in/clock_out are stored in UTC (see hr.py) and converted here at
// display time; 'en-CA' reliably formats as YYYY-MM-DD across browsers,
// which is what the date-range filter below needs.
const HR_TIMEZONE = 'Asia/Tehran';
function _tehranDateString(date) {
    return date.toLocaleDateString('en-CA', { timeZone: HR_TIMEZONE });
}
function _tehranTimeString(iso) {
    return new Date(iso).toLocaleString('fa-IR', { timeZone: HR_TIMEZONE });
}

// Promise wrapper around the Geolocation API, shared by the clock-in/out
// PIN pad and registerHrLocation() below.
function _getGeoPosition() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error('مرورگر شما از موقعیت‌یابی پشتیبانی نمی‌کند.'));
            return;
        }
        navigator.geolocation.getCurrentPosition(
            pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
            err => reject(new Error(
                err.code === err.PERMISSION_DENIED
                    ? 'اجازهٔ دسترسی به موقعیت مکانی داده نشد. برای ثبت ورود/خروج باید دسترسی موقعیت مکانی را در مرورگر فعال کنید.'
                    : 'دریافت موقعیت مکانی ناموفق بود. اتصال GPS/اینترنت را بررسی کنید.'
            )),
            { enableHighAccuracy: true, timeout: 10000 }
        );
    });
}

function openHrClockWidget() {
    document.getElementById('hr-clock-pin').value = '';
    document.getElementById('hr-clock-remote').checked = false;
    document.getElementById('hr-clock-status').classList.add('hidden');
    document.getElementById('hrClockOverlay').classList.remove('hidden');
    document.getElementById('hr-clock-pin').focus();
}
function closeHrClockWidget() {
    document.getElementById('hrClockOverlay').classList.add('hidden');
}
document.getElementById('hrClockOverlay').addEventListener('click', function(e) {
    if (e.target === this) closeHrClockWidget();
});
document.getElementById('hr-clock-pin').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') submitHrClock();
});

async function submitHrClock() {
    const pin = document.getElementById('hr-clock-pin').value.trim();
    const status = document.getElementById('hr-clock-status');
    const btn = document.getElementById('hr-clock-submit-btn');
    status.classList.remove('hidden');
    if (!pin) {
        status.style.color = '#f87171';
        status.textContent = 'پین را وارد کنید.';
        return;
    }
    btn.disabled = true;
    const remote = document.getElementById('hr-clock-remote').checked;
    try {
        // A remote punch needs no GPS at all -- that's the whole point --
        // so only ask the browser for one when it might actually be used.
        // (A remote clock-OUT sends no lat/lng either; Core reads the
        // shift's remote-ness from the already-open record either way, see
        // hr.py's clock(), so this can't wrongly re-demand the geofence.)
        let lat = null, lng = null;
        if (!remote) {
            status.style.color = 'var(--text-muted)';
            status.textContent = 'در حال دریافت موقعیت مکانی...';
            ({ lat, lng } = await _getGeoPosition());
        }
        status.style.color = 'var(--text-muted)';
        status.textContent = 'در حال ثبت...';
        const res = await fetch(`${CORE}/hr/clock`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin, lat, lng, remote })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        const time = new Date(data.record.clock_in && data.action === 'clock_in' ? data.record.clock_in : data.record.clock_out)
            .toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: HR_TIMEZONE });
        status.style.color = 'var(--accent)';
        const remoteTag = data.record.is_remote ? ' 🏠 (دورکاری)' : '';
        status.textContent = data.action === 'clock_in'
            ? `✅ ورود ${data.record.staff_name} ساعت ${time} ثبت شد.${remoteTag}`
            : `✅ خروج ${data.record.staff_name} ساعت ${time} ثبت شد.${remoteTag}`;
        document.getElementById('hr-clock-pin').value = '';
        // The clock widget is only ever opened from within حضور غیاب
        // پرسنل now (see index.html) -- refresh its "present now" list so
        // this punch shows up without needing a manual reload.
        loadHrAttendance();
        refreshVisibleHrReport(data.record?.staff_id);
    } catch (e) {
        status.style.color = '#f87171';
        status.textContent = `❌ ${e.message || 'خطای نامشخص'}`;
    } finally {
        btn.disabled = false;
    }
}

// ── HR settings panel (حضور غیاب پرسنل) ──────────────────────────────────
// Office location (geofence) registration + staff roster management + a
// read-only timesheet view. Manual correction of a forgotten clock-out is
// supported server-side (PATCH /hr/attendance/{id}, see hr.py) but has no
// editing UI here yet -- v1 of this panel is view + roster management only.
let hrStaffList = [];

async function loadHrSettings() {
    const fromInput = document.getElementById('hr-attendance-from');
    const toInput = document.getElementById('hr-attendance-to');
    if (!fromInput.value && !toInput.value) {
        const today = new Date();
        const twoWeeksAgo = new Date(today.getTime() - 13 * 24 * 60 * 60 * 1000);
        setHrDate('hr-attendance-to', _tehranDateString(today));
        setHrDate('hr-attendance-from', _tehranDateString(twoWeeksAgo));
    }
    await Promise.all([loadHrLocation(), loadHrStaff(), loadHrAttendance(), loadHrLeaveBalances()]);
}

async function loadHrLocation() {
    try {
        const res = await fetch(`${CORE}/hr/location`, { headers: { 'Authorization': `Bearer ${getToken()}` } });
        const data = await res.json();
        document.getElementById('hr-location').textContent =
            (data.office_lat != null && data.office_lng != null) ? 'ثبت شده ✅' : 'ثبت نشده';
    } catch (e) {
        document.getElementById('hr-location').textContent = 'ثبت نشده';
    }
}

async function registerHrLocation() {
    const btn = document.getElementById('hr-location-register-btn');
    const status = document.getElementById('hr-location-status');
    btn.disabled = true;
    status.classList.remove('hidden');
    status.style.color = 'var(--text-muted)';
    status.textContent = 'در حال دریافت موقعیت مکانی...';
    try {
        const { lat, lng } = await _getGeoPosition();
        status.textContent = 'در حال ثبت...';
        const res = await fetch(`${CORE}/hr/location/register`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ lat, lng })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        document.getElementById('hr-location').textContent = 'ثبت شده ✅';
        status.style.color = 'var(--accent)';
        status.textContent = '✅ موقعیت فعلی این دستگاه به‌عنوان محل دفتر ثبت شد.';
    } catch (e) {
        status.style.color = '#f87171';
        status.textContent = `❌ ${e.message || 'خطای نامشخص'}`;
    } finally {
        btn.disabled = false;
    }
}

async function loadHrStaff() {
    try {
        const res = await fetch(`${CORE}/hr/staff`, { headers: { 'Authorization': `Bearer ${getToken()}` } });
        hrStaffList = await res.json();
    } catch (e) {
        hrStaffList = [];
    }
    if (!Array.isArray(hrStaffList)) hrStaffList = [];
    assignHrStaffColors();
    renderHrStaffList();
    renderHrAttendanceList(hrAttendanceRows);
    renderHrPresentNow(hrAttendanceRows.filter(r => !r.clock_out));
    renderHrLeaveBalances();
    if (document.getElementById('hr-days-off-admin').open) initHrDaysOff();
}

// Every staff member gets their own color, used for their avatar, their
// timesheet rows and their leave card. Picked by a hash of their id (so it
// doesn't shift when someone else is added), then moved to the next free
// color if an earlier-hired colleague already has it -- two people only
// share a color once there are more staff than colors.
const HR_STAFF_COLORS = ['#22d3ee', '#a78bfa', '#4ade80', '#fbbf24', '#fb7185', '#60a5fa', '#f472b6', '#a3e635', '#fb923c', '#2dd4bf'];
let hrStaffColors = {};
function _hrColorHash(id) {
    let hash = 0;
    for (const ch of String(id)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return hash;
}
function assignHrStaffColors() {
    hrStaffColors = hrColorMap(hrStaffList);
}
// Colors people chose come first; everyone else gets an automatic one
// that avoids them.
function hrColorMap(list) {
    const colors = {};
    const taken = new Set();
    list.forEach(s => {
        if (HR_COLOR_RE.test(s.color || '')) {
            colors[String(s.id)] = s.color.toLowerCase();
            const i = HR_STAFF_COLORS.indexOf(s.color.toLowerCase());
            if (i >= 0) taken.add(i);
        }
    });
    [...list].filter(s => !colors[String(s.id)])
        .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))).forEach(s => {
        if (taken.size >= HR_STAFF_COLORS.length) taken.clear();
        let i = _hrColorHash(s.id) % HR_STAFF_COLORS.length;
        for (let n = 0; n < HR_STAFF_COLORS.length && taken.has(i); n++) i = (i + 1) % HR_STAFF_COLORS.length;
        taken.add(i);
        colors[String(s.id)] = HR_STAFF_COLORS[i];
    });
    return colors;
}
const HR_COLOR_RE = /^#[0-9a-f]{6}$/i;
const HR_PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
function _hrAvatarColor(id) {
    return hrStaffColors[String(id)] || HR_STAFF_COLORS[_hrColorHash(id) % HR_STAFF_COLORS.length];
}
function _hrStaffPhoto(id) {
    const photo = hrStaffList.find(s => String(s.id) === String(id))?.photo;
    return HR_PHOTO_RE.test(photo || '') ? photo : '';
}
// Dark or light initial on the avatar, whichever reads on the chosen color.
function _hrInkOn(hex) {
    const n = parseInt(String(hex).slice(1), 16);
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.55 ? '#0a0a0a' : '#ffffff';
}
function hrAvatar(id, name, size = 36) {
    const color = _hrAvatarColor(id);
    const photo = _hrStaffPhoto(id);
    if (photo) return `<img class="hr-avatar hr-avatar-photo" src="${photo}" alt="" style="width:${size}px;height:${size}px;--ring:${color};">`;
    const initial = (name || '؟').trim().charAt(0) || '؟';
    return `<span class="hr-avatar" style="width:${size}px;height:${size}px;background:${color};color:${_hrInkOn(color)};">${escapeHtml(initial)}</span>`;
}

function renderHrStaffList() {
    const list = document.getElementById('hr-staff-list');
    list.innerHTML = '';
    if (!hrStaffList.length) {
        const note = document.createElement('div');
        note.className = 'text-[11px] p-4 rounded-xl text-center';
        note.style.cssText = 'background:var(--bg-main);border:1px dashed var(--border-subtle);color:var(--text-muted);';
        note.textContent = 'هنوز کارمندی ثبت نشده — با دکمهٔ «افزودن کارمند جدید» شروع کنید.';
        list.appendChild(note);
        return;
    }
    hrStaffList.forEach(s => {
        const row = document.createElement('div');
        row.className = 'flex items-center gap-3 p-3 rounded-xl transition';
        row.style.cssText = `background:var(--bg-main);border:1px solid var(--border-subtle);opacity:${s.is_active ? '1' : '.6'};`;
        row.style.borderInlineStart = `4px solid ${_hrAvatarColor(s.id)}`;
        row.innerHTML = `
          ${hrAvatar(s.id, s.full_name, 36)}
          <div style="flex:1;min-width:0;">
            <div class="hr-staff-name"><span class="text-xs font-bold truncate" style="color:var(--text-main);">${escapeHtml(s.full_name)}</span><button type="button" class="hr-icon" data-hr-report-staff="${escapeHtml(String(s.id))}" title="گزارش کارکرد ${escapeHtml(s.full_name)}" aria-label="گزارش کارکرد ${escapeHtml(s.full_name)}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 17v-3m4 3v-6m4 6v-4"/></svg></button></div>
            <div class="text-[10px] truncate" style="color:var(--text-muted);">${escapeHtml(s.role || 'بدون سمت مشخص')}</div>
            <span class="hr-staff-links"><button type="button" class="hr-schedule-action" data-hr-schedule-staff="${escapeHtml(String(s.id))}">برنامه کاری</button><button type="button" class="hr-schedule-action" data-hr-edit-staff="${escapeHtml(String(s.id))}">رنگ و عکس</button></span>
          </div>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0" style="background:${s.is_active ? 'rgba(52,199,89,.12);color:#34c759' : 'rgba(148,148,148,.15);color:#999'};">${s.is_active ? '● فعال' : '○ غیرفعال'}</span>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-hr-toggle-staff="${s.id}" data-hr-active="${s.is_active}" title="${s.is_active ? 'غیرفعال کردن' : 'فعال کردن'}" class="w-7 h-7 rounded-lg flex items-center justify-center text-xs transition" style="background:var(--panel-bg);color:var(--text-muted);border:1px solid var(--border-subtle);">${s.is_active ? '⏸' : '▶'}</button>
            <button type="button" data-hr-delete-staff="${s.id}" title="حذف" class="w-7 h-7 rounded-lg flex items-center justify-center text-xs transition" style="background:rgba(248,113,113,.1);color:#f87171;border:1px solid rgba(248,113,113,.3);">🗑</button>
          </div>
        `;
        list.appendChild(row);
    });
}

function openAddHrStaffModal() {
    document.getElementById('hr-new-staff-name').value = '';
    document.getElementById('hr-new-staff-role').value = '';
    document.getElementById('hr-new-staff-pin').value = '';
    document.getElementById('hr-staff-add-status').classList.add('hidden');
    document.getElementById('addHrStaffModal').classList.remove('hidden');
    document.getElementById('hr-new-staff-name').focus();
}
function closeAddHrStaffModal() {
    document.getElementById('addHrStaffModal').classList.add('hidden');
}
document.getElementById('addHrStaffModal').addEventListener('click', function(e) {
    if (e.target === this) closeAddHrStaffModal();
});

document.addEventListener('click', (e) => {
    const reportBtn = e.target.closest('[data-hr-report-staff]');
    if (reportBtn) { openHrReport(reportBtn.dataset.hrReportStaff, reportBtn); return; }
    const editBtn = e.target.closest('[data-hr-edit-staff]');
    if (editBtn) { openEditHrStaffModal(editBtn.dataset.hrEditStaff); return; }
    const scheduleBtn = e.target.closest('[data-hr-schedule-staff]');
    if (scheduleBtn) { openHrSchedule(scheduleBtn.dataset.hrScheduleStaff, scheduleBtn); return; }
    const toggleBtn = e.target.closest('[data-hr-toggle-staff]');
    if (toggleBtn) {
        toggleHrStaffActive(toggleBtn.dataset.hrToggleStaff, toggleBtn.dataset.hrActive !== 'true');
        return;
    }
    const delBtn = e.target.closest('[data-hr-delete-staff]');
    if (delBtn) deleteHrStaff(delBtn.dataset.hrDeleteStaff);
});

async function toggleHrStaffActive(staffId, newActive) {
    try {
        const res = await fetch(`${CORE}/hr/staff/${staffId}`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ is_active: newActive })
        });
        if (!res.ok) throw new Error();
        await loadHrStaff();
    } catch (e) { /* row just stays as it was -- no destructive fallback needed */ }
}

async function deleteHrStaff(staffId) {
    if (!confirm('این کارمند برای همیشه حذف شود؟ سابقهٔ حضور او در تایم‌شیت باقی می‌ماند اما نامش دیگر نمایش داده نخواهد شد.')) return;
    try {
        const res = await fetch(`${CORE}/hr/staff/${staffId}`, {
            method: 'DELETE', headers: { 'Authorization': `Bearer ${getToken()}` }
        });
        if (!res.ok) throw new Error();
        if (hrReport.staffId === String(staffId)) closeHrReport();
        if (hrSchedule.staffId === String(staffId)) closeHrSchedule();
        await loadHrStaff();
    } catch (e) { /* no-op on failure -- row stays visible, translator can retry */ }
}

async function addHrStaff() {
    const nameInput = document.getElementById('hr-new-staff-name');
    const roleInput = document.getElementById('hr-new-staff-role');
    const pinInput = document.getElementById('hr-new-staff-pin');
    const status = document.getElementById('hr-staff-add-status');
    const full_name = nameInput.value.trim();
    const role = roleInput.value.trim();
    const pin = pinInput.value.trim();
    status.classList.add('hidden');
    if (!full_name || !pin) {
        status.style.color = '#f87171';
        status.textContent = 'نام و پین را وارد کنید.';
        status.classList.remove('hidden');
        return;
    }
    const btn = document.getElementById('hr-staff-add-btn');
    btn.disabled = true;
    try {
        const res = await fetch(`${CORE}/hr/staff`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ full_name, role: role || null, pin })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        status.style.color = 'var(--accent)';
        status.textContent = `✅ ${data.full_name} با موفقیت اضافه شد.`;
        status.classList.remove('hidden');
        await loadHrStaff();
        setTimeout(closeAddHrStaffModal, 700);
    } catch (e) {
        status.style.color = '#f87171';
        status.textContent = `❌ ${e.message || 'خطای نامشخص'}`;
        status.classList.remove('hidden');
    } finally {
        btn.disabled = false;
    }
}

// ── رنگ و عکس: each staff member's own color and photo ────────────────
// Staff share the office's logged-in browser, so the dialog first asks for
// that person's clock-in PIN (checked by DeepT-Core, never kept after the
// dialog closes) and only then lets them choose. The photo is cropped to a
// square and shrunk to a small JPEG here, so Core stores only a few KB.
const hrEdit = { staffId: null, pin: '', color: '', photo: '' };
const HR_PHOTO_SIZE = 192;

function _hrEditStaff() { return hrStaffList.find(x => String(x.id) === hrEdit.staffId); }

function openEditHrStaffModal(staffId) {
    const s = hrStaffList.find(x => String(x.id) === String(staffId));
    if (!s) return;
    hrEdit.staffId = String(s.id);
    hrEdit.pin = '';
    hrEdit.color = HR_COLOR_RE.test(s.color || '') ? s.color.toLowerCase() : '';
    hrEdit.photo = HR_PHOTO_RE.test(s.photo || '') ? s.photo : '';
    document.getElementById('hr-edit-staff-lock-avatar').innerHTML = hrAvatar(s.id, s.full_name, 64);
    document.getElementById('hr-edit-staff-lock-name').textContent = s.full_name || '';
    document.getElementById('hr-edit-staff-pin').value = '';
    document.getElementById('hr-edit-staff-photo-input').value = '';
    document.getElementById('hr-edit-staff-status').textContent = '';
    document.getElementById('hr-edit-staff-lock').classList.remove('hidden');
    document.getElementById('hr-edit-staff-body').classList.add('hidden');
    document.getElementById('editHrStaffModal').classList.remove('hidden');
    document.getElementById('hr-edit-staff-pin').focus();
}
function closeEditHrStaffModal() {
    document.getElementById('editHrStaffModal').classList.add('hidden');
    document.getElementById('hr-edit-staff-pin').value = '';
    hrEdit.staffId = null;
    hrEdit.pin = '';
}
async function _hrProfileRequest(body) {
    const res = await fetch(`${CORE}/hr/staff/${encodeURIComponent(hrEdit.staffId)}/profile`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 429) throw new Error('تلاش‌های زیادی انجام شد؛ یک دقیقه بعد دوباره امتحان کنید.');
    if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'خطای سرور');
    return data;
}
async function unlockEditHrStaff() {
    const status = document.getElementById('hr-edit-staff-status');
    const input = document.getElementById('hr-edit-staff-pin');
    const btn = document.getElementById('hr-edit-staff-unlock');
    const pin = input.value.trim();
    if (!/^\d{4,6}$/.test(pin)) { status.textContent = 'پین ۴ تا ۶ رقمی خود را وارد کنید.'; input.focus(); return; }
    btn.disabled = true;
    status.textContent = 'در حال بررسی…';
    try {
        const data = await _hrProfileRequest({ pin });
        hrEdit.pin = pin;
        hrEdit.color = HR_COLOR_RE.test(data.color || '') ? data.color.toLowerCase() : hrEdit.color;
        hrEdit.photo = HR_PHOTO_RE.test(data.photo || '') ? data.photo : hrEdit.photo;
        input.value = '';
        status.textContent = '';
        document.getElementById('hr-edit-staff-lock').classList.add('hidden');
        document.getElementById('hr-edit-staff-body').classList.remove('hidden');
        renderHrEditStaff();
    } catch (e) {
        status.textContent = '❌ ' + e.message;
        input.select();
    } finally {
        btn.disabled = false;
    }
}
function renderHrEditStaff() {
    const auto = hrColorMap(hrStaffList.map(x => String(x.id) === hrEdit.staffId ? { ...x, color: '' } : x))[hrEdit.staffId];
    const shown = hrEdit.color || auto;
    const preview = document.getElementById('hr-edit-staff-preview');
    const name = _hrEditStaff()?.full_name || '';
    preview.innerHTML = hrEdit.photo
        ? `<img src="${hrEdit.photo}" alt="" class="hr-avatar hr-avatar-photo" style="width:88px;height:88px;--ring:${shown};">`
        : `<span class="hr-avatar" style="width:88px;height:88px;font-size:34px;background:${shown};color:${_hrInkOn(shown)};">${escapeHtml((name || '؟').trim().charAt(0) || '؟')}</span>`;
    document.getElementById('hr-edit-staff-photo-remove').classList.toggle('hidden', !hrEdit.photo);
    document.getElementById('hr-edit-staff-swatches').innerHTML = HR_STAFF_COLORS.map(c =>
        `<button type="button" class="hr-swatch${hrEdit.color === c ? ' active' : ''}" style="background:${c};" data-hr-swatch="${c}" aria-label="رنگ ${c}" aria-pressed="${hrEdit.color === c}"></button>`).join('')
        + `<label class="hr-swatch hr-swatch-custom${hrEdit.color && !HR_STAFF_COLORS.includes(hrEdit.color) ? ' active' : ''}" title="رنگ دلخواه" style="${hrEdit.color && !HR_STAFF_COLORS.includes(hrEdit.color) ? `background:${hrEdit.color};` : ''}"><input type="color" id="hr-edit-staff-custom-color" value="${shown}" aria-label="رنگ دلخواه">🎨</label>`;
    document.getElementById('hr-edit-staff-auto').classList.toggle('active', !hrEdit.color);
}
function _hrLoadImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('این فایل تصویر قابل خواندن نیست.')); };
        img.src = url;
    });
}
async function hrPhotoFromFile(file) {
    if (!file.type.startsWith('image/')) throw new Error('لطفاً یک فایل تصویر انتخاب کنید.');
    if (file.size > 15 * 1024 * 1024) throw new Error('حجم عکس خیلی زیاد است (حداکثر ۱۵ مگابایت).');
    const img = await _hrLoadImage(file);
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) throw new Error('این فایل تصویر قابل خواندن نیست.');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = HR_PHOTO_SIZE;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, HR_PHOTO_SIZE, HR_PHOTO_SIZE);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, HR_PHOTO_SIZE, HR_PHOTO_SIZE);
    for (const quality of [0.85, 0.7, 0.55]) {
        const data = canvas.toDataURL('image/jpeg', quality);
        if (data.length <= 100000) return data;
    }
    throw new Error('فشرده‌سازی عکس ناموفق بود.');
}
async function onHrEditStaffPhoto(input) {
    const status = document.getElementById('hr-edit-staff-status');
    const file = input.files && input.files[0];
    if (!file) return;
    status.textContent = 'در حال آماده‌سازی عکس…';
    try {
        hrEdit.photo = await hrPhotoFromFile(file);
        status.textContent = '';
        renderHrEditStaff();
    } catch (e) {
        status.textContent = '❌ ' + e.message;
    } finally {
        input.value = '';
    }
}
async function saveEditHrStaff() {
    const status = document.getElementById('hr-edit-staff-status');
    const btn = document.getElementById('hr-edit-staff-save');
    if (!hrEdit.pin) return;
    btn.disabled = true;
    status.textContent = 'در حال ذخیره…';
    try {
        await _hrProfileRequest({ pin: hrEdit.pin, color: hrEdit.color, photo: hrEdit.photo });
        closeEditHrStaffModal();
        showToast('✅ رنگ و عکس ذخیره شد.');
        await loadHrStaff();
    } catch (e) {
        status.textContent = '❌ ' + e.message;
    } finally {
        btn.disabled = false;
    }
}
document.addEventListener('click', e => {
    if (!hrEdit.staffId) return;
    const swatch = e.target.closest('[data-hr-swatch]');
    if (swatch) { hrEdit.color = swatch.dataset.hrSwatch; renderHrEditStaff(); return; }
    if (e.target.closest('#hr-edit-staff-auto')) { hrEdit.color = ''; renderHrEditStaff(); return; }
    if (e.target.closest('#hr-edit-staff-photo-remove')) { hrEdit.photo = ''; renderHrEditStaff(); return; }
    if (e.target.id === 'editHrStaffModal') closeEditHrStaffModal();
});
document.addEventListener('change', e => {
    if (e.target.id === 'hr-edit-staff-custom-color' && HR_COLOR_RE.test(e.target.value)) {
        hrEdit.color = e.target.value.toLowerCase();
        renderHrEditStaff();
    }
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && hrEdit.staffId) closeEditHrStaffModal();
    if (e.key === 'Enter' && e.target.id === 'hr-edit-staff-pin') { e.preventDefault(); unlockEditHrStaff(); }
});

let hrAttendanceRows = [];
let hrTimesheetFilter = '';
// Longer than this usually means a forgotten clock-out.
const HR_LONG_SHIFT_MINUTES = 14 * 60;

async function loadHrAttendance() {
    const from = document.getElementById('hr-attendance-from').value;
    const to = document.getElementById('hr-attendance-to').value;
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    // A date-only "to" (from <input type=date>) must include the WHOLE
    // day -- appending the day's last second turns it into an inclusive
    // upper bound for the plain string comparison hr.py's /hr/attendance
    // does against each record's full ISO clock_in timestamp.
    if (to) params.set('to', `${to}T23:59:59`);
    try {
        const res = await fetch(`${CORE}/hr/attendance?${params}`, { headers: { 'Authorization': `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error();
        const rows = await res.json();
        hrAttendanceRows = Array.isArray(rows) ? rows : [];
    } catch (e) {
        hrAttendanceRows = [];
    }
    renderHrAttendanceList(hrAttendanceRows);
    // "Present now" is just this same result set filtered down to
    // still-open records (no clock_out yet) -- no second round trip.
    // Someone who clocked in before the selected "از" date won't show
    // here, but the date range defaults to the last two weeks (see
    // loadHrSettings()), which comfortably covers any forgotten
    // clock-out.
    renderHrPresentNow(hrAttendanceRows.filter(r => !r.clock_out));
}

const _HR_CLOCK_FMT = new Intl.DateTimeFormat('fa-IR', { timeZone: HR_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function hrClock(iso) { return _HR_CLOCK_FMT.format(new Date(iso)); }
function hrWeekdayName(iso) { return HR_WEEKDAYS[(new Date(`${iso}T12:00:00`).getDay() + 1) % 7]; }
function hrSpanText(minutes) {
    const h = Math.floor(minutes / 60), m = minutes % 60;
    if (!h) return `${toPersianDigits(m)} دقیقه`;
    return m ? `${toPersianDigits(h)} ساعت و ${toPersianDigits(m)} دقیقه` : `${toPersianDigits(h)} ساعت`;
}
function hrRecordMinutes(r, now = Date.now()) {
    const end = r.clock_out ? new Date(r.clock_out).getTime() : now;
    return Math.max(0, Math.floor((end - new Date(r.clock_in).getTime()) / 60000));
}

function renderHrPresentNow(rows) {
    const list = document.getElementById('hr-present-now-list');
    if (!list) return;
    list.innerHTML = '';
    if (!rows || !rows.length) {
        const note = document.createElement('div');
        note.className = 'text-[11px] p-3 rounded-lg';
        note.style.cssText = 'background:var(--bg-main);border:1px dashed var(--border-subtle);color:var(--text-muted);';
        note.textContent = 'در حال حاضر کسی حاضر ثبت نشده است.';
        list.appendChild(note);
        return;
    }
    list.innerHTML = rows.map(r => `
      <div class="hr-present-card" style="--staff:${_hrAvatarColor(r.staff_id)};">
        ${hrAvatar(r.staff_id, r.staff_name, 34)}
        <div class="hr-present-info">
          <strong>${escapeHtml(r.staff_name || '؟')}</strong>
          <span>از ساعت <b>${hrClock(r.clock_in)}</b> · ${hrSpanText(hrRecordMinutes(r))}</span>
        </div>
        ${r.is_remote ? '<span class="hr-tag hr-tag-remote">🏠 دورکاری</span>' : ''}
        <span class="hr-live-dot" title="حاضر"></span>
      </div>`).join('');
}

function setHrTimesheetFilter(staffId) {
    hrTimesheetFilter = hrTimesheetFilter === staffId ? '' : staffId;
    renderHrAttendanceList(hrAttendanceRows);
}

function renderHrAttendanceList(rows) {
    const list = document.getElementById('hr-attendance-list');
    const legend = document.getElementById('hr-attendance-legend');
    if (!list) return;
    rows = rows || [];
    const now = Date.now();
    // Legend: one chip per person in this range, in their color, with their
    // total time -- tap to show only that person.
    const people = new Map();
    rows.forEach(r => {
        const key = String(r.staff_id);
        const p = people.get(key) || { id: key, name: r.staff_name || '؟', minutes: 0, count: 0 };
        p.minutes += hrRecordMinutes(r, now); p.count += 1;
        people.set(key, p);
    });
    if (hrTimesheetFilter && !people.has(hrTimesheetFilter)) hrTimesheetFilter = '';
    if (legend) {
        legend.innerHTML = people.size ? [`<button type="button" class="hr-chip${hrTimesheetFilter ? '' : ' active'}" data-hr-ts-filter="">همه <small>${toPersianDigits(rows.length)} تردد</small></button>`,
            ...[...people.values()].sort((a, b) => b.minutes - a.minutes).map(p =>
                `<button type="button" class="hr-chip${hrTimesheetFilter === p.id ? ' active' : ''}" style="--staff:${_hrAvatarColor(p.id)};" data-hr-ts-filter="${escapeHtml(p.id)}"><i></i>${escapeHtml(p.name)} <small>${hrDuration(p.minutes)} ساعت</small></button>`)].join('') : '';
    }
    const shown = hrTimesheetFilter ? rows.filter(r => String(r.staff_id) === hrTimesheetFilter) : rows;
    if (!shown.length) {
        list.innerHTML = '<div class="text-[11px] p-3 rounded-lg" style="background:var(--bg-main);border:1px dashed var(--border-subtle);color:var(--text-muted);">رکوردی در این بازه یافت نشد.</div>';
        return;
    }
    // Grouped by the Tehran day each shift started, newest day first.
    const days = new Map();
    [...shown].sort((a, b) => String(b.clock_in).localeCompare(String(a.clock_in))).forEach(r => {
        const day = _tehranDateString(new Date(r.clock_in));
        if (!days.has(day)) days.set(day, []);
        days.get(day).push(r);
    });
    const today = hrToday();
    list.innerHTML = [...days.entries()].map(([day, items]) => {
        const total = items.reduce((sum, r) => sum + hrRecordMinutes(r, now), 0);
        const label = day === today ? 'امروز' : hrWeekdayName(day);
        const entries = items.sort((a, b) => String(a.clock_in).localeCompare(String(b.clock_in))).map(r => {
            const color = _hrAvatarColor(r.staff_id);
            const outDay = r.clock_out ? _tehranDateString(new Date(r.clock_out)) : null;
            const nextDay = outDay && outDay !== day ? `<small>${escapeHtml(formatIsoAsJalaliDisplay(outDay))}</small>` : '';
            const out = r.clock_out
                ? `<span class="hr-punch hr-punch-out" title="خروج"><em>خروج</em><b>${hrClock(r.clock_out)}</b>${nextDay}</span>`
                : '<span class="hr-punch hr-punch-live"><span class="hr-live-dot"></span><b>هنوز حاضر</b></span>';
            return `
              <div class="hr-shift" style="--staff:${color};">
                <div class="hr-shift-who">${hrAvatar(r.staff_id, r.staff_name, 30)}<strong>${escapeHtml(r.staff_name || '؟')}</strong>${r.is_remote ? '<span class="hr-tag hr-tag-remote">🏠 دورکاری</span>' : ''}</div>
                <div class="hr-shift-times">
                  <span class="hr-punch hr-punch-in" title="ورود"><em>ورود</em><b>${hrClock(r.clock_in)}</b></span>
                  <span class="hr-shift-line" aria-hidden="true"></span>
                  ${out}
                  <span class="hr-shift-span">${hrSpanText(hrRecordMinutes(r, now))}</span>
                  ${hrRecordMinutes(r, now) > HR_LONG_SHIFT_MINUTES ? '<span class="hr-tag hr-tag-warn" title="احتمالاً خروج ثبت نشده است">⚠️ بیش از ۱۴ ساعت</span>' : ''}
                </div>
                ${r.note ? `<div class="hr-shift-note">یادداشت: ${escapeHtml(r.note)}</div>` : ''}
              </div>`;
        }).join('');
        return `
          <section class="hr-ts-day">
            <div class="hr-ts-day-head"><span><strong>${escapeHtml(label)}</strong> ${escapeHtml(formatIsoAsJalaliDisplay(day))}</span><small>${toPersianDigits(items.length)} تردد · ${hrDuration(total)} ساعت</small></div>
            ${entries}
          </section>`;
    }).join('');
}
document.addEventListener('click', e => {
    const chip = e.target.closest('[data-hr-ts-filter]');
    if (chip) setHrTimesheetFilter(chip.dataset.hrTsFilter);
});

// ── مانده مرخصی (annual leave balance) ───────────────────────────────────
// Each staff member's yearly quota renews on 1 Farvardin; DeepT-Core counts
// the year's recorded leave against it (see hr_reports.build_leave_balances).
// Changing a quota needs the same code as امور مالی دفتر, when one is set,
// and shares its unlocked state for this tab (FINANCE_PIN_STORAGE_KEY).
const hrLeave = { data: null, pinConfigured: false, editing: null, version: 0 };

function hrDaysText(value) {
    const rounded = Math.round(Math.abs(value) * 10) / 10;
    return toPersianDigits(String(rounded)).replace('.', '٫');
}

function hrLeaveUnlocked() {
    return !hrLeave.pinConfigured || !!sessionStorage.getItem(FINANCE_PIN_STORAGE_KEY);
}

function initHrLeaveYears() {
    const select = document.getElementById('hr-leave-year');
    if (select.options.length) return;
    const y = hrCurrentMonth().y;
    select.innerHTML = [y, y - 1, y - 2].map(v => `<option value="${v}">${toPersianDigits(v)}</option>`).join('');
    select.value = y;
}

async function loadHrLeaveBalances() {
    initHrLeaveYears();
    const version = ++hrLeave.version;
    const status = document.getElementById('hr-leave-status');
    const year = document.getElementById('hr-leave-year').value;
    status.textContent = 'در حال دریافت…';
    try {
        const [res, pinRes] = await Promise.all([
            fetch(`${CORE}/hr/leave-balances?year=${encodeURIComponent(year)}`, { headers: { Authorization: `Bearer ${getToken()}` } }),
            fetch(`${CORE}/office-finance/pin-status`, { headers: { Authorization: `Bearer ${getToken()}` } }).catch(() => null),
        ]);
        if (!res.ok) throw new Error('دریافت مانده مرخصی ناموفق بود.');
        const data = await res.json();
        if (!data || !Array.isArray(data.staff)) throw new Error('دریافت مانده مرخصی ناموفق بود.');
        const pin = pinRes && pinRes.ok ? await pinRes.json().catch(() => ({})) : {};
        if (version !== hrLeave.version) return;
        hrLeave.data = data;
        hrLeave.pinConfigured = !!pin.configured;
        status.textContent = '';
    } catch (e) {
        if (version !== hrLeave.version) return;
        hrLeave.data = null;
        status.textContent = e.message;
    }
    renderHrLeaveBalances();
}

function renderHrLeaveBalances() {
    const list = document.getElementById('hr-leave-list');
    const badge = document.getElementById('hr-leave-lock');
    if (!list) return;
    if (badge) {
        badge.innerHTML = !hrLeave.pinConfigured
            ? '<span class="hr-tag">🔓 بدون کد — <a href="#" onclick="event.preventDefault();openAccountSettingsPage()">کد محرمانه را در «حساب» تنظیم کنید</a></span>'
            : hrLeaveUnlocked() ? '<span class="hr-tag hr-tag-ok">🔓 ویرایش باز است</span>'
            : '<span class="hr-tag">🔒 ویرایش فقط با کد محرمانه امور مالی</span>';
    }
    const data = hrLeave.data;
    if (!data || !Array.isArray(data.staff)) { list.innerHTML = ''; return; }
    if (!data.staff.length) {
        list.innerHTML = '<div class="text-[11px] p-4 rounded-xl text-center" style="background:var(--bg-main);border:1px dashed var(--border-subtle);color:var(--text-muted);">هنوز کارمندی ثبت نشده است.</div>';
        return;
    }
    list.innerHTML = data.staff.map(p => {
        const id = String(p.staff_id);
        const color = _hrAvatarColor(id);
        const quota = p.annual_leave_days;
        const usedDetail = [p.used_full_days ? `${toPersianDigits(p.used_full_days)} روز کامل` : '', p.used_hourly_minutes ? `${hrDuration(p.used_hourly_minutes)} ساعت مرخصی ساعتی` : ''].filter(Boolean).join(' + ') || 'بدون مرخصی';
        let headline, tone = '';
        if (quota == null) {
            headline = '<span class="hr-leave-big hr-leave-none">سهمیه تعیین نشده</span>';
        } else if (p.remaining_days < 0) {
            tone = 'over';
            headline = `<span class="hr-leave-big">${hrDaysText(p.remaining_days)}</span><span class="hr-leave-unit">روز بیش از سهمیه</span>`;
        } else {
            tone = p.remaining_days <= 2 ? 'low' : '';
            headline = `<span class="hr-leave-big">${hrDaysText(p.remaining_days)}</span><span class="hr-leave-unit">روز مانده</span>`;
        }
        const pct = quota ? Math.min(100, Math.round(p.used_days / quota * 100)) : 0;
        const editing = hrLeave.editing === id;
        const editor = editing ? `
            <div class="hr-leave-edit">
              ${hrLeaveUnlocked() ? '' : `<label>کد محرمانه امور مالی<input type="password" inputmode="numeric" maxlength="6" class="auth-input" id="hr-leave-pin" autocomplete="off"></label>`}
              <label>سهمیه سالانه (روز)<input type="number" min="0" max="365" step="0.5" class="auth-input" id="hr-leave-quota" value="${quota ?? ''}" placeholder="مثلاً ۲۶"></label>
              <div class="hr-leave-edit-actions"><button type="button" class="hr-button hr-button-accent" data-hr-leave-save="${escapeHtml(id)}">ذخیره</button><button type="button" class="hr-button" data-hr-leave-cancel>انصراف</button></div>
              <p class="hr-leave-msg" id="hr-leave-msg" role="status"></p>
            </div>` : '';
        return `
          <article class="hr-leave-card ${tone}" style="--staff:${color};${p.is_active ? '' : 'opacity:.6;'}">
            <div class="hr-leave-head">
              ${hrAvatar(id, p.full_name, 34)}
              <div class="hr-leave-name"><strong>${escapeHtml(p.full_name)}</strong>${p.is_active ? '' : '<small>غیرفعال</small>'}</div>
              ${editing ? '' : `<button type="button" class="hr-button" data-hr-leave-edit="${escapeHtml(id)}">${quota == null ? 'تعیین سهمیه' : '✏️ ویرایش'}</button>`}
            </div>
            <div class="hr-leave-figure">${headline}</div>
            ${quota != null ? `<div class="hr-leave-bar" role="img" aria-label="${pct}٪ استفاده شده"><span style="width:${pct}%;"></span></div>` : ''}
            <div class="hr-leave-meta">
              ${quota != null ? `<span>سهمیه <b>${hrDaysText(quota)}</b> روز</span>` : ''}
              <span>استفاده‌شده <b>${hrDaysText(p.used_days)}</b> روز</span>
            </div>
            <div class="hr-leave-detail">${escapeHtml(usedDetail)}</div>
            ${editor}
          </article>`;
    }).join('');
    if (hrLeave.editing) (document.getElementById('hr-leave-pin') || document.getElementById('hr-leave-quota'))?.focus();
}

async function saveHrLeaveQuota(staffId) {
    const msg = document.getElementById('hr-leave-msg');
    const button = document.querySelector(`[data-hr-leave-save="${CSS.escape(staffId)}"]`);
    const raw = document.getElementById('hr-leave-quota').value.trim();
    const days = raw === '' ? null : Number(raw);
    if (days !== null && (!Number.isFinite(days) || days < 0 || days > 365)) { msg.textContent = 'تعداد روز باید بین ۰ تا ۳۶۵ باشد.'; return; }
    const pinInput = document.getElementById('hr-leave-pin');
    const pin = pinInput ? pinInput.value.trim() : sessionStorage.getItem(FINANCE_PIN_STORAGE_KEY);
    if (pinInput && !pin) { msg.textContent = 'کد محرمانه امور مالی را وارد کنید.'; pinInput.focus(); return; }
    const headers = { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' };
    if (pin) headers['X-Finance-Pin'] = pin;
    button.disabled = true;
    try {
        const res = await fetch(`${CORE}/hr/staff/${encodeURIComponent(staffId)}/leave-quota`, { method: 'PUT', headers, body: JSON.stringify({ annual_leave_days: days }) });
        if (res.status === 403) {
            sessionStorage.removeItem(FINANCE_PIN_STORAGE_KEY);
            renderHrLeaveBalances();
            const again = document.getElementById('hr-leave-msg');
            if (again) again.textContent = '❌ کد محرمانه نادرست است.';
            return;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail ? String(data.detail) : 'ذخیره سهمیه ناموفق بود.');
        if (pinInput) sessionStorage.setItem(FINANCE_PIN_STORAGE_KEY, pin);
        hrLeave.editing = null;
        showToast('✅ سهمیه مرخصی ذخیره شد.');
        await loadHrLeaveBalances();
    } catch (e) {
        msg.textContent = '❌ ' + e.message;
    } finally {
        if (document.body.contains(button)) button.disabled = false;
    }
}
document.addEventListener('click', e => {
    const edit = e.target.closest('[data-hr-leave-edit]');
    if (edit) { hrLeave.editing = edit.dataset.hrLeaveEdit; renderHrLeaveBalances(); return; }
    if (e.target.closest('[data-hr-leave-cancel]')) { hrLeave.editing = null; renderHrLeaveBalances(); return; }
    const save = e.target.closest('[data-hr-leave-save]');
    if (save && !save.disabled) saveHrLeaveQuota(save.dataset.hrLeaveSave);
});
document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.target.id === 'hr-leave-quota' || e.target.id === 'hr-leave-pin') && hrLeave.editing) {
        e.preventDefault();
        saveHrLeaveQuota(hrLeave.editing);
    }
});

// ═══════════════════════════════════════════════════════════
// HR STAFF REPORTS AND SCHEDULES
// ═══════════════════════════════════════════════════════════
// HR reports are deliberately loaded only after choosing one employee.
const hrReport = { staffId: null, version: 0, data: null, pending: false, exporting: false, opener: null };
const hrSchedule = { staffId: null, version: 0, history: [], opener: null };
const HR_WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
const HR_DAY_STATUS = { present: 'حاضر', absent: 'غایب', shortfall: 'کسری حضور', overtime: 'اضافه‌کار', pending: 'در جریان', incomplete: 'ناقص', future: 'آینده', not_configured: 'بدون برنامه', day_off: 'تعطیل / مرخصی', hourly_leave: 'مرخصی ساعتی' };

function hrDateDisplay(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return '';
    const date = new Date(`${iso}T12:00:00`);
    if (!Number.isFinite(date.getTime()) || fmtWeekISO(date) !== iso) return '';
    return formatIsoAsJalaliDisplay(iso);
}
function setHrDate(id, iso) {
    document.getElementById(id).value = hrDateDisplay(iso) ? iso : '';
    document.getElementById(`${id}-display`).value = hrDateDisplay(iso);
}
function hrDatePicker(id, label) {
    return `<div class="relative hr-date"><label for="${id}-display">${label} (شمسی)</label><input type="hidden" id="${id}"><input type="text" id="${id}-display" class="auth-input" readonly placeholder="انتخاب تاریخ" onclick="toggleJalaliCalendar('${id}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleJalaliCalendar('${id}')}" aria-haspopup="dialog"><div id="${id}-calendar" class="hidden hr-calendar" role="dialog" aria-label="انتخاب تاریخ شمسی"></div></div>`;
}
function hrToday() { return _tehranDateString(new Date()); }
function hrCurrentMonth() { return gregorianToJalali(new Date(`${hrToday()}T12:00:00`)); }
function hrMonthOptions() { return PERSIAN_MONTHS_FA.map((m, i) => `<option value="${i + 1}">${m}</option>`).join(''); }
function hrDuration(minutes) {
    if (minutes == null || !Number.isFinite(Number(minutes))) return '—';
    return `${toPersianDigits(Math.floor(minutes / 60))}:${toPersianDigits(String(minutes % 60).padStart(2, '0'))}`;
}
function hrStaffName(id) { return hrStaffList.find(s => String(s.id) === String(id))?.full_name || 'کارمند'; }
function hrShowDialog(id) {
    closeJalaliCalendar();
    document.getElementById(id).classList.remove('hidden');
    const dialog = document.querySelector(`#${id} .hr-dialog`);
    dialog.scrollTop = 0;
    dialog.focus();
}
function hrReportVisible() { return !document.getElementById('hrReportModal').classList.contains('hidden'); }
function syncHrExportButtons() {
    const disabled = !hrReportVisible() || !hrReport.data || hrReport.pending || hrReport.exporting;
    ['hr-report-html', 'hr-report-excel'].forEach(id => { document.getElementById(id).disabled = disabled; });
}
function openHrReport(staffId, opener) {
    hrReport.staffId = String(staffId);
    hrReport.opener = opener;
    document.getElementById('hr-report-title').textContent = `گزارش کارکرد · ${hrStaffName(staffId)}`;
    const current = hrCurrentMonth();
    document.getElementById('hr-report-year').value = current.y;
    document.getElementById('hr-report-month').innerHTML = hrMonthOptions();
    document.getElementById('hr-report-month').value = current.m;
    hrShowDialog('hrReportModal');
    return loadHrReport();
}
function closeHrReport(restoreFocus = true) {
    hrReport.version++;
    hrReport.data = null;
    hrReport.staffId = null;
    hrReport.pending = false;
    hrReport.exporting = false;
    closeJalaliCalendar();
    document.getElementById('hrReportModal').classList.add('hidden');
    syncHrExportButtons();
    if (restoreFocus && !document.getElementById('hrPage').classList.contains('hidden')) hrReport.opener?.focus();
}
function closeHrDialogs() {
    // These overlays live outside hrPage, so hiding a view alone is not enough.
    closeHrReport(false);
    closeHrSchedule(false);
}
function hrReportParams() {
    const year = Number(document.getElementById('hr-report-year').value);
    const month = Number(document.getElementById('hr-report-month').value);
    if (!Number.isInteger(year) || year < 1300 || year > 1600 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error('سال و ماه شمسی معتبر وارد کنید.');
    return new URLSearchParams({ year, month, staff_id: hrReport.staffId });
}
document.getElementById('hr-report-year').addEventListener('input', () => {
    hrReport.version++;
    hrReport.data = null;
    hrReport.pending = false;
    hrReport.exporting = false;
    document.getElementById('hr-report-content').innerHTML = '';
    document.getElementById('hr-report-status').textContent = 'برای دریافت گزارش، سال را تکمیل و تأیید کنید.';
    syncHrExportButtons();
});
async function loadHrReport() {
    if (!hrReportVisible() || !hrReport.staffId) return;
    const version = ++hrReport.version;
    hrReport.data = null;
    hrReport.pending = true;
    hrReport.exporting = false;
    syncHrExportButtons();
    document.getElementById('hr-report-content').innerHTML = '';
    const status = document.getElementById('hr-report-status');
    status.textContent = 'در حال دریافت گزارش…';
    try {
        const params = hrReportParams();
        const res = await fetch(`${CORE}/hr/reports/monthly?${params}`, { headers: { Authorization: `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error('دریافت گزارش ناموفق بود. دوباره تلاش کنید.');
        const data = await res.json();
        if (version !== hrReport.version || !hrReportVisible()) return;
        const staff = data.staff?.find(s => String(s.staff_id) === hrReport.staffId);
        if (!staff || !Array.isArray(staff.days) || Number(data.year) !== Number(params.get('year')) || Number(data.month) !== Number(params.get('month'))) throw new Error('پاسخ گزارش با کارمند یا ماه انتخاب‌شده مطابقت ندارد.');
        // Never retain any other staff returned by a misconfigured server.
        hrReport.data = { year: data.year, month: data.month, staff, params: params.toString() };
        document.getElementById('hr-report-content').innerHTML = hrReportMarkup(hrReport.data);
        status.textContent = staff.is_complete ? 'گزارش آماده است.' : `گزارش ناقص / موقت · روزهای ناقص: ${toPersianDigits(staff.incomplete_days || 0)}`;
    } catch (error) {
        if (version === hrReport.version) { hrReport.data = null; status.textContent = error.message; }
    } finally {
        if (version === hrReport.version) { hrReport.pending = false; syncHrExportButtons(); }
    }
}
function hrReportMarkup(data) {
    const s = data.staff;
    const totals = [['حضور', s.total_presence_minutes], ['موظفی', s.total_expected_minutes], ['کسری / غیبت', s.total_absence_minutes], ['مرخصی ساعتی', s.total_leave_minutes || 0], ['اضافه‌کار', s.total_overtime_minutes], ['تأخیر ورود', s.total_late_minutes], ['خروج زودهنگام', s.total_early_departure_minutes]];
    const rows = s.days.map(d => {
        const provisional = ['pending', 'future', 'incomplete', 'not_configured'].includes(d.status);
        const values = [hrDateDisplay(d.date), d.scheduled_start || '—', d.scheduled_end || '—', d.first_arrival || '—', d.last_departure || '—', hrDuration(d.presence_minutes), hrDuration(d.expected_minutes), provisional ? '—' : hrDuration(d.absence_minutes), provisional ? '—' : hrDuration(d.overtime_minutes), hrDuration(d.late_minutes), hrDuration(d.early_departure_minutes)];
        return `<tr>${values.map((value, i) => `<td${((i === 9 && d.late_minutes > 0) || (i === 10 && d.early_departure_minutes > 0)) ? ' class="hr-timing-alert"' : ''}>${escapeHtml(String(value))}</td>`).join('')}<td>${escapeHtml(HR_DAY_STATUS[d.status] || 'نامشخص')}${d.reason ? `<details><summary>توضیح</summary>${escapeHtml(d.reason)}</details>` : ''}</td></tr>`;
    }).join('');
    return `<div class="hr-totals">${totals.map(([label, value]) => `<div><span>${label}</span><strong>${hrDuration(value)}</strong></div>`).join('')}</div><div class="hr-table-scroll" tabindex="0" role="region" aria-label="جزئیات روزانه کارکرد"><table class="hr-report-table"><caption>کارکرد روزانه · ${escapeHtml(s.full_name)} · ${escapeHtml(PERSIAN_MONTHS_FA[data.month - 1])} ${toPersianDigits(data.year)}</caption><thead><tr>${['تاریخ شمسی', 'شروع مقرر', 'پایان مقرر', 'اولین ورود', 'آخرین خروج', 'حضور', 'موظفی', 'کسری', 'اضافه‌کار', 'تأخیر', 'خروج زودهنگام', 'وضعیت'].map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows || '<tr><td colspan="12">رکوردی یافت نشد.</td></tr>'}</tbody></table></div>`;
}
function hrReportDocument(data) {
    const markup = hrReportMarkup(data).replaceAll('<details>', '<details open>');
    return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(data.staff.full_name)} · گزارش کارکرد</title><style>body{font:14px Tahoma,sans-serif;color:#17202a;margin:24px}h1{font-size:20px}.hr-totals{display:flex;flex-wrap:wrap;gap:20px;margin:24px 0}.hr-totals strong{display:block}.hr-table-scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #bbb;padding:8px;text-align:right}.hr-timing-alert{background:#fff0dc;color:#9c3800;font-weight:bold}caption{text-align:right;padding:12px}summary{cursor:pointer}@media print{body{margin:0}table{font-size:9px}th,td{padding:4px}.hr-table-scroll{overflow:visible}thead{display:table-header-group}tr{break-inside:avoid}@page{size:A4 landscape;margin:12mm}</style></head><body><h1>گزارش کارکرد · ${escapeHtml(data.staff.full_name)}</h1><p>${escapeHtml(PERSIAN_MONTHS_FA[data.month - 1])} ${toPersianDigits(data.year)} · ${data.staff.is_complete ? 'گزارش کامل' : 'گزارش ناقص / موقت'}</p>${markup}<p>زمان‌ها به وقت تهران و مدت‌ها به صورت ساعت:دقیقه هستند. تأخیر و خروج زودهنگام جدا از کسری مدت حضور است. خط تیره: قابل محاسبه نیست.</p></body></html>`;
}
function downloadHrBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function exportHrReport(format) {
    if (!hrReportVisible() || !hrReport.data || hrReport.pending || hrReport.exporting) return;
    const data = hrReport.data;
    // An edited year may not have blurred yet when a download is requested.
    try { if (hrReportParams().toString() !== data.params) return; } catch { return; }
    const version = hrReport.version;
    hrReport.exporting = true;
    syncHrExportButtons();
    try {
        let blob;
        if (format === 'xlsx') {
            const res = await fetch(`${CORE}/hr/reports/monthly.xlsx?${data.params}`, { headers: { Authorization: `Bearer ${getToken()}` } });
            if (!res.ok || !res.headers.get('content-type')?.includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) throw new Error('دریافت فایل Excel ناموفق بود. دوباره تلاش کنید.');
            blob = await res.blob();
        } else {
            blob = new Blob([hrReportDocument(data)], { type: 'text/html;charset=utf-8' });
        }
        if (version !== hrReport.version || !hrReportVisible() || hrReport.data !== data || hrReportParams().toString() !== data.params) return;
        const safeId = hrReport.staffId.replace(/[^a-zA-Z0-9_-]/g, '_');
        downloadHrBlob(blob, `attendance-${data.year}-${data.month}-${safeId}.${format === 'xlsx' ? 'xlsx' : 'html'}`);
    } catch (error) {
        if (version === hrReport.version) {
            document.getElementById('hr-report-status').textContent = error.message;
            hrReport.data = null;
        }
    } finally {
        if (version === hrReport.version) { hrReport.exporting = false; syncHrExportButtons(); }
    }
}
function refreshVisibleHrReport(staffId = null) {
    if (hrReportVisible() && (!staffId || String(staffId) === hrReport.staffId)) return loadHrReport();
}
function closeHrSchedule(restoreFocus = true) {
    hrSchedule.version++;
    hrSchedule.staffId = null;
    closeJalaliCalendar();
    document.getElementById('hrScheduleModal').classList.add('hidden');
    if (restoreFocus && !document.getElementById('hrPage').classList.contains('hidden')) hrSchedule.opener?.focus();
}
function hrMinutesTime(value) { return value == null ? '' : `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`; }
function hrTimeMinutes(value) {
    if (!value) return null;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('ساعت معتبر بین ۰۰:۰۰ تا ۲۳:۵۹ وارد کنید.');
    const [h, m] = value.split(':').map(Number);
    return h * 60 + m;
}
function renderHrScheduleWeek(schedule = {}) {
    document.getElementById('hr-schedule-week').innerHTML = HR_WEEKDAYS.map((day, i) => `<div class="hr-week-row"><strong>${day}</strong><label>مدت هدف (ساعت)<input id="hr-week-${i}" class="auth-input" type="number" min="0" max="24" step="0.0166666667" value="${(schedule.weekly_minutes?.[i] || 0) / 60}" oninput="if(Number(this.value)===0){document.getElementById('hr-start-${i}').value='';document.getElementById('hr-end-${i}').value=''}"></label><label>شروع (اختیاری)<input id="hr-start-${i}" class="auth-input" type="time" value="${hrMinutesTime(schedule.weekly_minutes?.[i] ? schedule.weekly_start_minutes?.[i] : null)}"></label><label>پایان (اختیاری)<input id="hr-end-${i}" class="auth-input" type="time" value="${hrMinutesTime(schedule.weekly_minutes?.[i] ? schedule.weekly_end_minutes?.[i] : null)}"></label></div>`).join('');
}
async function openHrSchedule(staffId, opener) {
    hrSchedule.staffId = String(staffId);
    hrSchedule.opener = opener;
    hrSchedule.history = [];
    const version = ++hrSchedule.version;
    document.getElementById('hr-schedule-title').textContent = `برنامه کاری · ${hrStaffName(staffId)}`;
    document.getElementById('hr-schedule-date').innerHTML = hrDatePicker('hr-schedule-from', 'شروع اعتبار');
    setHrDate('hr-schedule-from', hrToday());
    renderHrScheduleWeek();
    document.getElementById('hr-schedule-history').innerHTML = '';
    document.getElementById('hr-schedule-save').disabled = true;
    const status = document.getElementById('hr-schedule-status');
    status.textContent = 'در حال دریافت…';
    hrShowDialog('hrScheduleModal');
    try {
        const res = await fetch(`${CORE}/hr/staff/${encodeURIComponent(staffId)}/schedules`, { headers: { Authorization: `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error('دریافت برنامه ناموفق بود.');
        const history = await res.json();
        if (version !== hrSchedule.version) return;
        if (!Array.isArray(history)) throw new Error('پاسخ برنامه معتبر نیست.');
        hrSchedule.history = history.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
        applyHrScheduleForDate();
        document.getElementById('hr-schedule-from').onchange = applyHrScheduleForDate;
        document.getElementById('hr-schedule-history').innerHTML = history.map(s => `<p>${escapeHtml(hrDateDisplay(s.effective_from))} · ${s.weekly_minutes.map(hrDuration).join(' / ')} <button type="button" class="hr-button" data-hr-delete-schedule="${escapeHtml(String(s.id))}">حذف</button></p>`).join('') || 'هنوز برنامه‌ای ثبت نشده است.';
        status.textContent = '';
        document.getElementById('hr-schedule-save').disabled = false;
        return true;
    } catch (error) { if (version === hrSchedule.version) status.textContent = error.message; }
}
function applyHrScheduleForDate() {
    const date = document.getElementById('hr-schedule-from').value;
    renderHrScheduleWeek(hrSchedule.history.find(s => s.effective_from <= date) || {});
}
function hrSchedulePayload() {
    const effective_from = document.getElementById('hr-schedule-from').value;
    if (!hrDateDisplay(effective_from)) throw new Error('تاریخ شروع اعتبار را انتخاب کنید.');
    const weekly_minutes = [], weekly_start_minutes = [], weekly_end_minutes = [];
    for (let i = 0; i < 7; i++) {
        const raw = document.getElementById(`hr-week-${i}`).value;
        const hours = Number(raw);
        if (!raw || !Number.isFinite(hours) || hours < 0 || hours > 24) throw new Error(`${HR_WEEKDAYS[i]}: مدت هدف باید بین صفر و ۲۴ ساعت باشد.`);
        const minutes = Math.round(hours * 60);
        const start = hrTimeMinutes(document.getElementById(`hr-start-${i}`).value);
        const end = hrTimeMinutes(document.getElementById(`hr-end-${i}`).value);
        if ((start == null) !== (end == null)) throw new Error(`${HR_WEEKDAYS[i]}: شروع و پایان را هر دو وارد کنید یا هر دو را خالی بگذارید.`);
        if (minutes === 0 && start != null) throw new Error(`${HR_WEEKDAYS[i]}: روز با مدت صفر نباید ساعت شروع و پایان داشته باشد.`);
        if (start != null && (end <= start || minutes > end - start)) throw new Error(`${HR_WEEKDAYS[i]}: پایان باید بعد از شروع در همان روز و فاصله آن‌ها حداقل به اندازه مدت هدف باشد.`);
        weekly_minutes.push(minutes); weekly_start_minutes.push(start); weekly_end_minutes.push(end);
    }
    return { effective_from, weekly_minutes, weekly_start_minutes, weekly_end_minutes };
}
async function saveHrSchedule() {
    const version = hrSchedule.version, staffId = hrSchedule.staffId;
    if (!staffId || document.getElementById('hr-schedule-save').disabled) return;
    const status = document.getElementById('hr-schedule-status');
    try {
        const payload = hrSchedulePayload();
        document.getElementById('hr-schedule-save').disabled = true;
        const res = await fetch(`${CORE}/hr/staff/${encodeURIComponent(staffId)}/schedules`, { method: 'POST', headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (res.status === 409) {
            if (version !== hrSchedule.version) return;
            document.getElementById('hr-schedule-history').closest('details').open = true;
            throw new Error('برای تاریخ انتخاب‌شده قبلاً برنامه‌ای ثبت شده است. اگر نسخه قبلی اشتباه است، آن را از تاریخچه حذف کنید و سپس برنامه را دوباره ذخیره کنید. برای برنامه جدید، تاریخ شروع دیگری انتخاب کنید.');
        }
        if (!res.ok) throw new Error('ذخیره برنامه ناموفق بود.');
        refreshVisibleHrReport(staffId);
        if (version !== hrSchedule.version) return;
        if (await openHrSchedule(staffId, hrSchedule.opener)) document.getElementById('hr-schedule-status').textContent = 'برنامه ذخیره شد.';
    } catch (error) { if (version === hrSchedule.version) status.textContent = error.message; }
    finally { if (version === hrSchedule.version) document.getElementById('hr-schedule-save').disabled = false; }
}

let hrDaysOffVersion = 0;
function initHrDaysOff() {
    const controls = document.getElementById('hr-days-off-controls');
    if (!controls.innerHTML) {
        controls.innerHTML = `${hrDatePicker('hr-days-off-date', 'روز تعطیل / مرخصی')}<label>برای<select id="hr-days-off-staff" class="auth-input" onchange="loadHrDaysOff()"></select></label><label>نوع<select id="hr-days-off-kind" class="auth-input" onchange="toggleHrDayOffKind()"><option value="day">روز کامل</option><option value="hourly">ساعتی</option></select></label><label class="hr-hourly-field hidden">از ساعت<input id="hr-days-off-start" class="auth-input" type="time"></label><label class="hr-hourly-field hidden">تا ساعت<input id="hr-days-off-end" class="auth-input" type="time"></label><label>دلیل<input id="hr-days-off-reason" class="auth-input" maxlength="200"></label><button type="button" id="hr-days-off-save" class="hr-button" onclick="saveHrDayOff()">ثبت</button><label>سال شمسی<input id="hr-days-off-year" class="auth-input" type="number" min="1200" max="1600" onchange="loadHrDaysOff()"></label><label>ماه شمسی<select id="hr-days-off-month" class="auth-input" onchange="loadHrDaysOff()">${hrMonthOptions()}</select></label>`;
        const j = hrCurrentMonth();
        document.getElementById('hr-days-off-year').value = j.y;
        document.getElementById('hr-days-off-month').value = j.m;
        setHrDate('hr-days-off-date', hrToday());
    }
    const select = document.getElementById('hr-days-off-staff');
    const selected = select.value;
    select.innerHTML = '<option value="">کل دفتر (تعطیلی)</option>' + hrStaffList.map(s => `<option value="${escapeHtml(String(s.id))}">${escapeHtml(s.full_name)} (مرخصی)</option>`).join('');
    if ([...select.options].some(o => o.value === selected)) select.value = selected;
}
function toggleHrDayOffKind() {
    const hourly = document.getElementById('hr-days-off-kind').value === 'hourly';
    document.querySelectorAll('.hr-hourly-field').forEach(el => el.classList.toggle('hidden', !hourly));
}
function hrDayOffTimeRange(d) {
    return d.start_time ? ` · ${toPersianDigits(d.start_time.slice(0, 5))} تا ${toPersianDigits(d.end_time.slice(0, 5))}` : ' · روز کامل';
}
async function loadHrDaysOff() {
    initHrDaysOff();
    const version = ++hrDaysOffVersion;
    const status = document.getElementById('hr-days-off-status');
    const list = document.getElementById('hr-days-off-list');
    list.innerHTML = '';
    status.textContent = 'در حال دریافت…';
    try {
        const year = Number(document.getElementById('hr-days-off-year').value), month = Number(document.getElementById('hr-days-off-month').value);
        if (!Number.isInteger(year) || year < 1200 || year > 1600 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error('سال و ماه شمسی معتبر انتخاب کنید.');
        const { firstDay, lastDay } = jalaliMonthBounds(year, month);
        const staffId = document.getElementById('hr-days-off-staff').value;
        const params = new URLSearchParams({ from: fmtWeekISO(firstDay), to: fmtWeekISO(lastDay) });
        const res = await fetch(`${CORE}/hr/days-off?${params}`, { headers: { Authorization: `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error('دریافت تعطیلی‌ها ناموفق بود.');
        const days = await res.json();
        if (version !== hrDaysOffVersion) return;
        list.innerHTML = days.filter(d => String(d.staff_id || '') === staffId).map(d => `<div class="hr-day-off-row"><span>${escapeHtml(hrDateDisplay(d.date))}${escapeHtml(hrDayOffTimeRange(d))} · ${escapeHtml(d.reason || '')}</span><button type="button" class="hr-button" data-hr-delete-day-off="${escapeHtml(String(d.id))}" data-hr-day-off-staff="${escapeHtml(String(d.staff_id || ''))}">حذف</button></div>`).join('');
        status.textContent = list.innerHTML ? '' : 'در این ماه موردی ثبت نشده است.';
    } catch (error) { if (version === hrDaysOffVersion) status.textContent = error.message; }
}
async function saveHrDayOff() {
    const status = document.getElementById('hr-days-off-status');
    const button = document.getElementById('hr-days-off-save');
    if (button.disabled) return;
    const date = document.getElementById('hr-days-off-date').value;
    const staff_id = document.getElementById('hr-days-off-staff').value || null;
    if (!hrDateDisplay(date)) { status.textContent = 'تاریخ شمسی را انتخاب کنید.'; return; }
    const reason = document.getElementById('hr-days-off-reason').value.trim();
    if (!reason) { status.textContent = 'دلیل تعطیلی / مرخصی را وارد کنید.'; return; }
    const body = { date, staff_id, reason };
    if (document.getElementById('hr-days-off-kind').value === 'hourly') {
        body.start_time = document.getElementById('hr-days-off-start').value;
        body.end_time = document.getElementById('hr-days-off-end').value;
        if (!body.start_time || !body.end_time) { status.textContent = 'ساعت شروع و پایان مرخصی را وارد کنید.'; return; }
        if (body.end_time <= body.start_time) { status.textContent = 'ساعت پایان باید بعد از ساعت شروع باشد.'; return; }
    }
    button.disabled = true;
    try {
        const res = await fetch(`${CORE}/hr/days-off`, { method: 'POST', headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (res.status === 409) throw new Error('برای این روز قبلاً تعطیلی / مرخصی روز کامل ثبت شده است.');
        if (!res.ok) throw new Error('ثبت تعطیلی / مرخصی ناموفق بود.');
        refreshVisibleHrReport(staff_id);
        loadHrLeaveBalances();
        const j = gregorianToJalali(new Date(`${date}T12:00:00`));
        document.getElementById('hr-days-off-year').value = j.y;
        document.getElementById('hr-days-off-month').value = j.m;
        await loadHrDaysOff();
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
}
document.addEventListener('click', async e => {
    const scheduleButton = e.target.closest('[data-hr-delete-schedule]');
    if (scheduleButton && !scheduleButton.disabled && hrSchedule.staffId && confirm('این نسخه برنامه حذف شود؟ محاسبه کارکرد از تاریخ اعتبار آن تغییر خواهد کرد.')) {
        const staffId = hrSchedule.staffId, version = hrSchedule.version;
        scheduleButton.disabled = true;
        try {
            const res = await fetch(`${CORE}/hr/staff/${encodeURIComponent(staffId)}/schedules/${encodeURIComponent(scheduleButton.dataset.hrDeleteSchedule)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${getToken()}` } });
            if (!res.ok) throw new Error('حذف برنامه ناموفق بود.');
            refreshVisibleHrReport(staffId);
            if (version === hrSchedule.version) await openHrSchedule(staffId, hrSchedule.opener);
        } catch (error) { if (version === hrSchedule.version) document.getElementById('hr-schedule-status').textContent = error.message; scheduleButton.disabled = false; }
        return;
    }
    const button = e.target.closest('[data-hr-delete-day-off]');
    if (!button || button.disabled || !confirm('این تعطیلی / مرخصی حذف شود؟')) return;
    button.disabled = true;
    try {
        const res = await fetch(`${CORE}/hr/days-off/${encodeURIComponent(button.dataset.hrDeleteDayOff)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error('حذف ناموفق بود.');
        refreshVisibleHrReport(button.dataset.hrDayOffStaff || null);
        loadHrLeaveBalances();
        await loadHrDaysOff();
    } catch (error) { document.getElementById('hr-days-off-status').textContent = error.message; button.disabled = false; }
});
['hrReportModal', 'hrScheduleModal'].forEach(id => {
    document.getElementById(id).addEventListener('click', e => {
        if (e.target.id === id) id === 'hrReportModal' ? closeHrReport() : closeHrSchedule();
    });
});
document.addEventListener('keydown', e => {
    const modal = ['hrScheduleModal', 'hrReportModal'].map(id => document.getElementById(id)).find(el => !el.classList.contains('hidden'));
    if (!modal) return;
    if (e.key === 'Escape') {
        if (jalaliCalendarOpenFor) closeJalaliCalendar();
        else modal.id === 'hrReportModal' ? closeHrReport() : closeHrSchedule();
        e.preventDefault();
    }
    if (e.key === 'Tab') {
        const items = [...modal.querySelectorAll('button:not(:disabled), input:not([type="hidden"]):not(:disabled), select:not(:disabled), summary, [tabindex="0"]')].filter(el => el.getClientRects().length);
        const first = items[0], last = items.at(-1);
        if (e.shiftKey && (document.activeElement === first || !items.includes(document.activeElement))) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || !items.includes(document.activeElement))) { e.preventDefault(); first?.focus(); }
    }
});

// ═══════════════════════════════════════════════════════════
// PROFILE
// ═══════════════════════════════════════════════════════════
function toggleProfileAccountType() {
    document.getElementById('officeFieldsBlock').classList.toggle('hidden', document.getElementById('accountTypeToggle').value !== 'office');
}
async function saveProfileConfiguration() {
    if (!currentUserSession) return;
    const type    = document.getElementById('accountTypeToggle').value;
    const contact = document.getElementById('profileContactInput').value;
    const office  = type === 'office' ? document.getElementById('officeNameInput').value : '';

    // Mirrors auth.py's update_profile() requirement: an office account needs
    // a real office name/license number and a way to reach them, so catch it
    // here instead of making the user wait for the server's 400.
    if (type === 'office' && (!office.trim() || !contact.trim())) {
        showToast('❌ برای ثبت به عنوان دارالترجمه، وارد کردن نام/شماره پروانه دفتر و شماره تماس الزامی است.');
        return;
    }

    // Test/mock session (see initializeApp()'s ?test=1 handling) has no
    // real account behind it to PATCH -- keep the old localStorage-only
    // behavior for it.
    if (!currentUserSession.token) {
        currentUserSession.type    = type;
        currentUserSession.contact = contact;
        currentUserSession.office  = office;
        localStorage.setItem('deept_mock_user', JSON.stringify(currentUserSession));
        document.getElementById('profileDisplayName').textContent = currentUserSession.office || currentUserSession.username;
        document.getElementById('headerUserName').textContent     = currentUserSession.office || currentUserSession.username;
        showToast('✅ پروفایل بروزرسانی شد.');
        return;
    }

    const btn = document.getElementById('saveProfileBtn');
    const originalLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'در حال ذخیره...';
    try {
        const res = await fetch(`${CORE}/auth/me`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${currentUserSession.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ account_type: type, office_name: office, contact_info: contact })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');

        localStorage.setItem('deept_account_type', data.account_type || 'individual');
        localStorage.setItem('deept_office_name', data.office_name || '');
        localStorage.setItem('deept_contact_info', data.contact_info || '');
        currentUserSession.type    = data.account_type || 'individual';
        currentUserSession.office  = data.office_name || '';
        currentUserSession.contact = data.contact_info || '';
        syncUserSessionDOM();
        // office_bonus_status is only ever present the ONE time account_type
        // actually transitions to "office" (see auth.py's
        // _maybe_grant_office_bonus) -- null on every other save, including
        // a translator who's already an office account editing their name.
        if (data.office_bonus_status === 'granted') {
            showToast('✅ پروفایل بروزرسانی شد. ۲۰۰,۰۰۰ تومان اعتبار هدیه ثبت‌نام دارالترجمه به کیف پول شما اضافه شد!', 4000);
            refreshWalletBalanceDisplay();
        } else if (data.office_bonus_status === 'held_for_review') {
            showToast('✅ پروفایل بروزرسانی شد. اعتبار هدیه ثبت‌نام دارالترجمه شما در حال بررسی توسط تیم دیپتی است.', 4000);
        } else {
            showToast('✅ پروفایل بروزرسانی شد.');
        }
    } catch (e) {
        showToast('❌ خطا در ذخیره پروفایل: ' + e.message);
    } finally {
        btn.disabled = false;
        btn.textContent = originalLabel;
    }
}

// ═══════════════════════════════════════════════════════════
// TRANSLATION PREFERENCES -- font, fixed header/certification wording, and
// date format applied to every future translation across every document
// type. A blank field always means "use the system default"; DeepT-Back-
// End's doc_prefs.py is the one place that default text/size actually
// lives, so this screen never needs to know or show it verbatim.
// ═══════════════════════════════════════════════════════════
async function loadPreferences() {
    if (!currentUserSession) return;
    // Client-side only (see isJobSoundEnabled()) -- set unconditionally,
    // not inside the server fetch below, so it still reflects correctly
    // even if that request fails.
    document.getElementById('pref-job-sound-enabled').checked = isJobSoundEnabled();
    const token = getToken();
    try {
        const res = await fetch(`${CORE}/users/me/preferences`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const p = await res.json();
        document.getElementById('pref-font-name').value = p.font_name || '';
        document.getElementById('pref-font-size').value = p.font_size_pt ? String(p.font_size_pt) : '';
        document.getElementById('pref-header-text').value = p.header_text || '';
        document.getElementById('pref-cert-text').value = p.certification_text || '';
        document.getElementById('pref-date-format').value = p.date_format || '';
        document.getElementById('pref-hide-header').checked = !!p.hide_header;
        document.getElementById('pref-hide-certification').checked = !!p.hide_certification;
        document.getElementById('pref-disable-completion-email').checked = !!p.disable_completion_email;
        togglePrefHidden('header');
        togglePrefHidden('certification');
    } catch (e) {
        // Non-critical -- fields just stay blank (= defaults), same as a
        // translator who never customized anything.
    }
}

function resetPrefField(id) {
    const el = document.getElementById(id);
    if (el) el.value = '';
}

function togglePrefHidden(which) {
    const hidden = document.getElementById(`pref-hide-${which}`).checked;
    const textareaId = which === 'header' ? 'pref-header-text' : 'pref-cert-text';
    const textarea = document.getElementById(textareaId);
    const resetBtn = textarea.nextElementSibling;
    textarea.disabled = hidden;
    if (resetBtn) resetBtn.disabled = hidden;
    textarea.style.opacity = hidden ? '0.45' : '1';
    if (resetBtn) resetBtn.style.opacity = hidden ? '0.45' : '1';
}

async function savePreferences() {
    if (!currentUserSession) return;
    const btn = document.getElementById('pref-save-btn');
    const status = document.getElementById('pref-save-status');
    btn.disabled = true;
    status.classList.remove('hidden');
    status.style.color = 'var(--text-muted)';
    status.textContent = 'در حال ذخیره...';

    const sizeVal = document.getElementById('pref-font-size').value;
    const body = {
        font_name: document.getElementById('pref-font-name').value || null,
        font_size_pt: sizeVal ? parseFloat(sizeVal) : null,
        header_text: document.getElementById('pref-header-text').value || null,
        certification_text: document.getElementById('pref-cert-text').value || null,
        date_format: document.getElementById('pref-date-format').value || null,
        hide_header: document.getElementById('pref-hide-header').checked,
        hide_certification: document.getElementById('pref-hide-certification').checked,
        disable_completion_email: document.getElementById('pref-disable-completion-email').checked,
    };

    const token = getToken();
    try {
        const res = await fetch(`${CORE}/users/me/preferences`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        status.style.color = 'var(--accent)';
        status.textContent = '✅ ذخیره شد. از سند بعدی اعمال می‌شود.';
    } catch (e) {
        status.style.color = '#f87171';
        status.textContent = `❌ ذخیره تنظیمات ناموفق بود: ${e.message || 'خطای نامشخص'}`;
    } finally {
        btn.disabled = false;
    }
}

// ═══════════════════════════════════════════════════════════
// PER-DOCUMENT-TYPE PHRASE OVERRIDES -- every other hardcoded phrase a
// document type has (table labels, disclaimer paragraphs, legal
// boilerplate), beyond the header/certification fields above. Only two
// document types are wired on the DeepT-Back-End side so far; the field
// catalog below must match doc_prefs.py's call sites in those files
// exactly -- same field keys, same default text -- or a translator's
// override would silently target the wrong phrase (or none at all).
// ═══════════════════════════════════════════════════════════
const DP_DOCS = [
    { id:"police_certificate", label:"گواهی عدم سوءپیشینه", full:true, fields:[
        { key:"emblem_line", label:"سطر آرم قضائیه", kind:"simple", def:"Emblem of IRI Judiciary" },
        { key:"title_block", label:"عنوان سند", kind:"simple", def:"(Criminal Records Department)\nPolice Certificate" },
        { key:"photo_caption", label:"زیرنویس محل عکس", kind:"simple", def:"(Holder's photo printed)" },
        { key:"body_intro", label:"جملهٔ آغازین متن گواهی", kind:"complex",
          tokens:[{key:"first_name",label:"نام"},{key:"last_name",label:"نام خانوادگی"},{key:"father_name",label:"نام پدر"},{key:"date_of_birth",label:"تاریخ تولد"},{key:"national_id",label:"کد ملی"}],
          def:"Pursuant to Article 13 of Criminal Records By-law enacted in 2019, this is to certify that holder of the above photo, given name: {{first_name}}, surname: {{last_name}}, father's name: {{father_name}}, born on {{date_of_birth}}, holder of national identification number {{national_id}}, has no record of criminal conviction." },
        { key:"qr_caption", label:"زیرنویس کد QR", kind:"simple", def:"[Printed QR Code]" },
        { key:"postscript_label", label:"برچسب پی‌نوشت", kind:"simple", def:"Postscript:" },
        { key:"note_1", label:"پی‌نوشت ۱ — مادهٔ ۶۵۵", kind:"simple", def:"1. By the virtue of Article 655 of Criminal Procedure, the electronic copy of this certificate shall be valid and sufficient, and no seal is required." },
        { key:"note_2", label:"پی‌نوشت ۲ — استعلام آنلاین", kind:"simple", def:"2. This certificate was issued electronically by inspecting the existing records in accordance with Note 2 of Article 10 of the mentioned By-law and according to Article 25 of the Islamic Penal Code enacted in 2013. The certificate authenticity can be verified for two months since the issue date by visiting www.adliran.ir." },
        { key:"note_3", label:"پی‌نوشت ۳ — مبلغ پرداختی", kind:"complex",
          tokens:[{key:"amount",label:"مبلغ"},{key:"transaction_number",label:"شمارهٔ تراکنش"}],
          def:"3. A sum of {{amount}} Rials was received for electronic services through No. {{transaction_number}}." },
    ]},
    { id:"vehicle_deed", label:"سند خودرو", full:true, fields:[
        { key:"notes_intro", label:"مقدمهٔ تذکرات پشت سند", kind:"simple", def:"Owners are required to read the following notes carefully and observe them:" },
        { key:"note_1", label:"تذکر ۱ — رعایت مقررات راهنمایی", kind:"simple", def:"All drivers must observe traffic rules and regulations in order to respect other’s rights and avoid any damages due to the violation of these rules and regulations. In the new system, all violations will be recorded in the plate owner’s profile; therefore, the plate owner will be liable for others’ use of the vehicle." },
        { key:"note_2", label:"تذکر ۲ — نگهداری پلاک", kind:"simple", def:"It is crucial to carefully maintain the plate; therefore,\nA: Always keep the plate clean and readable and install it on the specified place.\nB. In case the identification card, ownership deed, or the plate of the vehicle is lost or damaged, the owner is required to notify the nearest police station and refer to traffic police station within 48 hours in order to receive a duplicate of the lost document(s)." },
        { key:"note_3", label:"تذکر ۳ — انتقال مالکیت", kind:"simple", def:"In case the owner decides to sell or transfer the vehicle to others, both parties to the transaction must refer to Vehicle Transfer department, holding their identity documents including National ID card, birth certificate, completion of military service card or military service exemption card along with identity documents of the vehicle, the certificate of government debts and duties settlement and the vehicle itself." },
        { key:"note_label", label:"برچسب بخش «نکته»", kind:"simple", def:"Note:" },
        { key:"note_a", label:"نکتهٔ الف — تسریع انتقال", kind:"simple", def:"To accelerate and facilitate the transfer process, it is highly recommended to plan the transfer to take place in the city where the new owner resides." },
        { key:"note_b", label:"نکتهٔ ب — تعویض پلاک", kind:"simple", def:"As the plate number is registered under the owner’s name, the former owner’s plates must be removed at transfer units under police supervision, and new plates must be registered under the new owner’s name and installed." },
        { key:"note_4", label:"تذکر ۴ — کارت شناسایی خودرو", kind:"simple", def:"The vehicle ID card or any other services will be sent to the owner’s residence. According to Article 6 of Traffic Bylaw, the owner is obliged to refer to plate changing centers, vehicle service offices or Police+10 offices to alter his/her address within 10 days in case his/her address changes." },
    ]},
    { id:"notary_deed", label:"سند دفترخانه", full:true, fields:[
        { key:"disclaimer_verification", label:"شناسه سند و اطلاعات اصلی این سند، پس از امضای الکترونیکی سردفتر، از طریق درگاه سازمان ثبت اسناد و املاک کشور به نشانی www.ssaa.ir قابل استعلام است.", kind:"simple", def:"The document ID and the main information of this deed can be verified after the electronic signature by the notary public, through the portal of the Registration Organization for Deeds and Real Estates at www.ssaa.ir. " },
        { key:"disclaimer_forgery", label:"جعل اسناد رسمی مطابق مواد ۵۳۲ و ۵۳۳ قانون مجازات اسلامی قابل تعقیب و مجازات است.", kind:"simple", def:"Any forgery of official documents will be subject to Articles 532 and 533 of the Islamic Penal Code." },
        { key:"registration_statement", label:"این سند به شماره {{reg_no}} در دفترخانه اسناد رسمی شماره {{notary_office}} {{notary_loc}} به تاریخ {{reg_date}} ثبت گردید.", kind:"complex",
          tokens:[{key:"reg_no",label:"شماره ثبت"},{key:"notary_loc",label:"محل دفترخانه"},{key:"notary_office",label:"شماره دفترخانه"},{key:"reg_date",label:"تاریخ ثبت"}],
          def:"This document was registered under No. {{reg_no}} in {{notary_loc}} Notary Public Office No. {{notary_office}}, dated {{reg_date}}." },
        { key:"notary_certification_statement", label:"با احراز هویت طرفین، اینجانب سردفتر گواهی می‌نمایم که کلیه مندرجات این سند در حضور اینجانب تنظیم گردیده است. امضا، مهر و منگنه شده توسط {{notary_name}}، سردفتر اسناد رسمی شماره {{notary_office}} {{notary_loc}}.", kind:"complex",
          tokens:[{key:"notary_name",label:"نام سردفتر"},{key:"notary_loc",label:"محل دفترخانه"},{key:"notary_office",label:"شماره دفترخانه"}],
          def:"Having ascertained of the parties' identities, I, the notary public, certify that all written contents of this deed were drawn up before me. Signed, sealed and embossed by {{notary_name}}, {{notary_loc}} Notary Public No. {{notary_office}}." },
    ],
      // The notary deed's legal glossary -- the exact built-in defaults of
      // DeepT-Back-End's notary_glossary.py (keep the two in step); a
      // translator can change any term's English or add new terms in the
      // searchable table, saved as term_glossary["notary_deed"].
      glossary: { defaults: {
          "شش‌دانگ": "The Whole Six Parts",
          "پلاک": "No.",
          "تفکیک": "Partitioning",
          "عرصه": "Land",
          "وقف": "Endowment",
          "سند مالکیت تک برگ": "Single-Sheet Title Deed",
          "اسقاط کافه خیارات": "Waiving All Cancellation Options",
          "ضمانت کشف فساد": "Guarantee Fault Detection",
          "عقد خارج لازم": "Separate Binding Contract",
          "جعاله": "Contract of Reward (Ju'alah)",
          "مضاربه": "Mudarabah (Dormant Partnership)",
          "مشارکت مدنی": "Joint Partnership",
          "فروش اقساطی": "Installment Sale",
          "قرض‌الحسنه": "Qard al-Hasan (Interest-free loan)",
          "اداره ثبت اسناد و املاک": "Deeds and Properties Registration Department",
          "شهرداری": "Municipality",
          "اداره اوقاف و امور خیریه": "Endowment and Charity Affairs Organization",
          "فرعی": "Auxiliary No.",
          "افراز": "Partition",
          "شرکت با مسئولیت محدود": "Limited Liability Company; Ltd. Co.",
          "شرکت سهامی عام": "Public Joint Stock Company; Public Held Co.",
          "شرکت سهامی خاص": "Private Joint Stock Company; Private Held Co.",
          "شرکت تضامنی": "General Partnership Company; Cooperative Partnership Co.",
          "شرکت مختلط غیر سهامی": "Limited Partnership Company",
          "شرکت مختلط سهامی": "Joint Stock Partnership Co.",
          "شرکت نسبی": "Proportional Liability Partnership Company; Relative Company",
          "شرکت تعاونی (تولید،مصرف،...)": "Co-Operative Company (Producers, Consumers,...)",
          "شرکت مضاربه ای": "Dormant Partnership Company; Sleeping Partnership Co.",
          "شرکت اختیاری": "Voluntary Partnership Co.",
          "شرکت قهری": "Involuntary Partnership Co.",
          "شرکت خصوصی": "Private Company",
          "شرکت تعاونی مصرف": "Consumers Cooperative Company",
          "شرکت تعاونی تولید و مصرف": "Cooperative Production & Consumption Company",
          "شرکت مشارکتی": "Participatory Company",
          "دفاعیه": "Statement",
          "دیت": "blood money",
          "ذوالیدی": "adverse possession",
          "رد قضیه": "dismissal of case",
          "رسید": "Receipt",
          "رشوت (ستانی/دهی)": "bribe/bribery",
          "رضاعی ( فرزند رضاعی، مادر رضاعی)": "foster (foster-son, foster-mother)",
          "رضایت خط": "Consent Agreement",
          "رعایت کردن": "abide by",
          "روند دعوا": "litigation",
          "زنا": "adultery",
          "سرقت/دزدی": "theft/larceny",
          "سرقفلی": "goodwill/key-money",
          "سرمایه مادی و معنوی": "intellectual and physical property",
          "سرّی، غیر علنی، در اتاق قضات": "In Camera",
          "سکه ( والدین سکه یا اصلی)": "natural (natural parents)",
          "سلب صلاحیت کردن/سلب اهلیت کردن": "incapacitate",
          "سوء استفاده": "abuse/misuse",
          "سوء نیت": "malice",
          "سود": "interest",
          "شاهد اثبات ( عینی)": "eye witness",
          "شاهد ذوالیدی": "witness to the adverse possession",
          "شاهد معرفت": "supporting witness",
          "شخص حقیقی": "natural/real person",
          "شخص حکمی": "legal person",
          "شرکت های بزرگ": "Corporate/Corporation",
          "شریک جرم، معاون جرم": "accomplice/accessory",
          "شهات ثبوت، شهادت ایجابی": "Positive Testimony",
          "شهادت دروغ": "false testimony",
          "شهادت نفی، شهادت سلبی": "Negative Testimony",
          "صراحت قانونی/ احضار به محکمه": "legal citation",
          "صغیر": "minor",
          "صورت دعوا": "complaint",
          "صورت دعوا درقضایای مدنی/ صورت دعوا درقضایای جزائی": "complaint/indictment",
          "ضرب و جرح": "assault and battery",
          "ضمانت خط": "Letter of Guaranty",
          "طلاق خط": "Divorce Certificate",
          "ظاهراً قانونی": "under color of law",
          "عاریت": "loan",
          "عامل جرم، متخلف، مرتکب": "culprit",
          "عقد": "contract agreement",
          "عقود دسته جمعی": "collective agreement/contract",
          "عوامل حقوقی": "legal factors",
          "غصب کردن": "appropriate/seize",
          "فاقد اهلیت قانونی": "Incapacitated",
          "فرار از منزل": "running away",
          "فرزندی ( طفل فرزندی)": "adopted (adopted child)",
          "فروع (فرزندان)": "descendants",
          "فریبکاری": "fraud",
          "فقره/ بند": "clause/paragraph",
          "فوق رتبه": "above grade 1",
          "فیصله تجویزی ، فیصله به صواب دید محکمه": "arbitrary decision",
          "فیصله خط": "Release Agreement/Settlement",
          "فیصله غیابی": "default judgment",
          "قاچاق سلاح": "gun-running",
          "قاچاق مواد مخدره": "drug trafficking",
          "قاضی موظف": "assigned judge",
          "قانون": "law / statute",
          "قانون (مجموعه از قوانین دریک بخش مشخص)": "code",
          "قانون گذاری، اسناد تقنینی": "legislation",
          "قانونیت": "legality",
          "قباله خط جایزی": "Revocable Property Deed",
          "قباله خط قطعی": "Irrevocable Property Deed",
          "قتل خطاء": "manslaughter",
          "قتل عمد": "murder",
          "قتل مواشی": "destruction of livestock",
          "قرار قضائی": "judicial ruling",
          "قرارداد خط": "Contract Agreement",
          "قصاص": "killing in retaliation",
          "قضاوت": "adjudication",
          "قُطّاع الطّریقی (رهزنی)": "banditry (robbery)",
          "قطعنامه": "resolution",
          "قطعیت حکم": "irrevocability of the decision",
          "قمار بازی": "gambling",
          "قناعت": "Consent",
          "قیم": "legal guardian",
          "قیمت گذاری": "valuation/assess",
          "کبر سن": "over-aged",
          "کفالت بالمال": "bail",
          "کفیل": "sponsor/supporter",
          "کیسه بری": "pickpocketing",
          "گمرکات": "customs",
          "لوی حارنوال": "attorney general",
          "مالکیت ناشی از مرور زمان": "title by prescription",
          "مالیه": "tax",
          "متبرع": "donator",
          "متضرر": "injured/victim",
          "متفرقه": "miscellaneous",
          "متکرر": "recidivist",
          "متهم": "accused",
          "مثنی خط": "Duplicate",
          "مجنون": "insane",
          "مجنی علیه": "victim",
          "محاکمه تمثیلی": "mock trial",
          "محجور": "under guardianship/custodianship (Interdicted)",
          "محرم شرعی": "legal intimate",
          "محصول": "duty",
          "محضرقضائی": "judicial registry",
          "محکمه اختصاصی ، هیئت بازرسی": "tribunal",
          "محکمه تمثیلی": "moot court",
          "محکوم": "convict",
          "محکوم به": "object of judgment",
          "محکوم علیه": "losing party",
          "محکوم له": "winning party",
          "مخزن اسناد": "documents store room",
          "مزایده": "auction/highest bid",
          "مستوفی": "state accountant (Mustawfi)",
          "مستوفیت": "office of state accountant (Mustawfiat)",
          "مشارکت": "Partnership",
          "مشروبات الکلی": "alcoholic drinks",
          "مشروعیت": "legitimacy",
          "معافیت قانونی ، جبران خساره": "indemnity",
          "معتوه": "imbecile",
          "معقود علیه": "object of contract",
          "مقتضیات": "requirements",
          "مقررات داخلی": "by-laws",
          "مقرره": "regulation",
          "مقرره سلوک مسلکی ، اخلاقیات": "code of conduct",
          "مملوک": "owned",
          "منابع حقوقی": "legal resources",
          "مناقصه": "bid/lowest bid",
          "مندرجات": "contents",
          "منقول/ غیر منقول": "movable/immovable",
          "مهجور (مال متروک/ مال بی صاحب)": "abandoned/ownerless vacantia bona",
          "مهجور (متروک)": "abandoned",
          "ناحیه شهر": "district",
          "ناقص اهلیت قانونی": "Incompetent",
          "نص حکم": "summary of the decision",
          "نظر اهل خبره": "Opinion Evidence",
          "نفقه خط": "Letter of Alimony",
          "نقض مواد قانون": "breach",
          "نکاح خط": "Marriage Certificate",
          "نکول": "refusal",
          "نیابت": "on behalf of/in lieu of/in someone's name",
          "هیأت قضایی": "judicial officials",
          "هیروئین": "heroin",
          "وارث قانونی": "lawful heir",
          "وارث مسلم و برحق": "heir apparent",
          "ودیعت": "deposit",
          "ورق جلب (پولیس)": "warrant",
          "وصایت خط": "Will",
          "وصی": "executor/curator",
          "وضع مالیات، جریمه کردن": "levy",
          "وکالت خط": "Power of Attorney",
      } } },
    { id:"academic_transcript", label:"ریزنمرات دانشگاهی", full:false, fields:[],
      // Open-ended Persian-term -> English-equivalent glossary (course
      // names DeepT-Back-End's academic_transcript.py always translates
      // one specific way, e.g. "کارآموزی" -> "Training"), distinct from
      // the fixed-field phrase overrides above -- see renderTermGlossary().
      // These three are the exact built-in defaults from that file's
      // DEFAULT_COURSE_NAME_GLOSSARY; a translator can override any of
      // them or add entirely new terms via the searchable table below.
      glossary: { defaults: {
          "کارآموزی در عرصه": "Clinical Training",
          "کارآموزی": "Training",
          "کارورزی": "Internship",
      } },
    },
    { id:"general_transcript", label:"ریزنمرات سیستم گلستان", full:true, fields:[
        // Every fixed English text DeepT-Back-End's general_transcript.py
        // prints -- keys and defaults must match its PHRASE_DEFAULTS exactly
        // (generated from it). Saved as document_phrases["general_transcript"].
        { key:"document_subtitle", label:"عنوان کارنامه (زیر نام دانشگاه)", kind:"simple", def:"Academic Transcript of Records" },
        { key:"photo_caption", label:"عکس دارنده (وقتی عکس روی مدرک چاپ شده)", kind:"simple", def:"[Holder's Photo]" },
        { key:"label_student_name", label:"برچسب نام دانشجو", kind:"simple", def:"Student Name" },
        { key:"label_father_name", label:"برچسب نام پدر", kind:"simple", def:"Father's Name" },
        { key:"label_date_of_birth", label:"برچسب تاریخ تولد", kind:"simple", def:"Date of Birth" },
        { key:"label_national_id", label:"برچسب کد ملی", kind:"simple", def:"National ID" },
        { key:"label_birth_certificate_number", label:"برچسب شماره شناسنامه", kind:"simple", def:"Birth Certificate Number" },
        { key:"semester_word", label:"واژهٔ «نیمسال» در عنوان ترم", kind:"simple", def:"Semester" },
        { key:"summer_semester", label:"ترم تابستان", kind:"simple", def:"Summer Semester" },
        { key:"academic_year_word", label:"واژهٔ «سال تحصیلی» در عنوان ترم", kind:"simple", def:"Academic Year" },
        { key:"status_academic_probation", label:"وضعیت «مشروط»", kind:"simple", def:"Academic Probation" },
        { key:"note_prefix", label:"پیشوند توضیحات ترم", kind:"simple", def:"Note:" },
        { key:"col_code", label:"ستون کد درس", kind:"simple", def:"Code" },
        { key:"col_name", label:"ستون نام درس", kind:"simple", def:"Course Name" },
        { key:"col_credits", label:"ستون واحد", kind:"simple", def:"Credit" },
        { key:"col_score", label:"ستون نمره", kind:"simple", def:"Score" },
        { key:"col_effect", label:"ستون اثر", kind:"simple", def:"Effect" },
        { key:"stat_gpa", label:"معدل ترم", kind:"simple", def:"GPA" },
        { key:"stat_attempted_credits", label:"واحد اخذ شده", kind:"simple", def:"Attempted Credits" },
        { key:"stat_earned_credits", label:"واحد گذرانده", kind:"simple", def:"Earned Credits" },
        { key:"stat_total_earned_credits", label:"گذرانده متوالی (کل)", kind:"simple", def:"Total Earned Credits" },
        { key:"stat_cgpa", label:"معدل کل", kind:"simple", def:"CGPA" },
        { key:"abbr_ann", label:"اختصار «اع ش» در ستون نمره", kind:"simple", def:"Ann" },
        { key:"abbr_ann_meaning", label:"توضیح «اع ش» (اعلام شده)", kind:"simple", def:"Announced" },
        { key:"abbr_ew", label:"اختصار «ح ا» در ستون نمره", kind:"simple", def:"EW" },
        { key:"abbr_ew_meaning", label:"توضیح «ح ا» (حذف اضطراری)", kind:"simple", def:"Emergency Withdrawal" },
        { key:"abbr_aw", label:"اختصار «ح م» در ستون نمره", kind:"simple", def:"AW" },
        { key:"abbr_aw_meaning", label:"توضیح «ح م» (حذف آموزشی)", kind:"simple", def:"Academic Withdrawal" },
        { key:"abbr_abw", label:"اختصار «اع ح» در ستون نمره", kind:"simple", def:"ABW" },
        { key:"abbr_abw_meaning", label:"توضیح «اع ح» (اعلام شده در حذف آیین نامه)", kind:"simple", def:"Announced in Bylaw Withdrawal" },
        { key:"abbr_ip", label:"اختصار «اد پ» در ستون نمره", kind:"simple", def:"IP" },
        { key:"abbr_ip_meaning", label:"توضیح «اد پ» (ادامه پروژه)", kind:"simple", def:"In Progress" },
        { key:"score_pass", label:"«قبول» در ستون نمره", kind:"simple", def:"Pass" },
        { key:"degree_bachelor", label:"مقطع کارشناسی", kind:"simple", def:"Bachelor's Degree" },
        { key:"degree_master", label:"مقطع کارشناسی ارشد", kind:"simple", def:"Master's Degree" },
        { key:"degree_phd", label:"مقطع دکتری", kind:"simple", def:"PhD Degree" },
        { key:"study_mode_tuition_free", label:"دوره روزانه", kind:"simple", def:"Tuition-Free" },
        { key:"study_mode_tuition_based", label:"دوره شبانه", kind:"simple", def:"Tuition-Based" },
        { key:"course_type_general", label:"نوع درس: عمومی", kind:"simple", def:"General" },
        { key:"course_type_basic", label:"نوع درس: پایه", kind:"simple", def:"Basic" },
        { key:"course_type_main", label:"نوع درس: اصلی", kind:"simple", def:"Main" },
        { key:"course_type_specialized", label:"نوع درس: تخصصی", kind:"simple", def:"Specialized" },
        { key:"course_type_optional", label:"نوع درس: اختیاری", kind:"simple", def:"Optional" },
        { key:"course_type_internship", label:"نوع درس: کارآموزی", kind:"simple", def:"Internship" },
        { key:"course_type_project", label:"نوع درس: پروژه", kind:"simple", def:"Project" },
        { key:"course_type_elective", label:"نوع درس: انتخابی", kind:"simple", def:"Elective" },
        { key:"course_type_practical", label:"نوع درس: عملی", kind:"simple", def:"Practical" },
        { key:"title_course_type_table", label:"عنوان جدول وضعیت دروس گذرانده بر اساس نوع درس", kind:"simple", def:"Status of Passed Courses Based on Course Type" },
        { key:"label_total_attempted_credits", label:"تعداد واحد اخذ شده تا کنون", kind:"simple", def:"Total Attempted Credits to Date" },
        { key:"title_program_summary", label:"عنوان بخش خلاصه وضعیت تحصیلی", kind:"simple", def:"PROGRAM SUMMARY RECORD HIGHLIGHTS" },
        { key:"label_student_cgpa", label:"معدل کل دانشجو", kind:"simple", def:"Student CGPA" },
        { key:"label_university_cgpa", label:"معدل دانشگاه", kind:"simple", def:"University CGPA" },
        { key:"label_faculty_cgpa", label:"معدل دانشکده", kind:"simple", def:"Faculty CGPA" },
        { key:"label_major_cgpa", label:"معدل رشته", kind:"simple", def:"Major CGPA" },
        { key:"grade_table_title", label:"عنوان جدول توضیح وضع نمرات", kind:"simple", def:"Grade Status Explanation" },
        { key:"grade_col_numeric", label:"ستون نمره عددی", kind:"simple", def:"Numeric Grade" },
        { key:"grade_col_letter", label:"ستون معادل حرفی", kind:"simple", def:"Letter Equivalent" },
        { key:"title_additional_data", label:"عنوان بخش اطلاعات تکمیلی", kind:"simple", def:"ADDITIONAL TRANSCRIPT DATA" },
        { key:"label_date_of_translation", label:"برچسب تاریخ ترجمه", kind:"simple", def:"Date of Translation" },
    ],
      // Course-name glossary for DeepT-Back-End's general_transcript.py --
      // same renderTermGlossary() table as academic_transcript above. These
      // are that file's DEFAULT_COURSE_NAME_GLOSSARY built-ins; a translator
      // can override any of them or add new terms, saved as
      // term_glossary["general_transcript"].
      // Also the score-column abbreviations' English (DeepT-Back-End's
      // SCORE_TERM_GLOSSARY) and any term in the student's particulars.
      glossary: { defaults: {
          "کارآموزی در عرصه": "Clinical Training",
          "کارآموزی": "Internship",
          "کارورزی": "Internship",
          "(ن)": "(Theoretical)",
          "(ع)": "(Practical)",
          "حذ ا": "Emergency Drop",
          "ح م": "Academic Drop",
          "اع ش": "Announced",
          "اد پ": "In Progress",
          "اع ح": "Announced in Bylaw Drop",
      } },
    },
    { id:"ferdowsi_transcript", label:"ریزنمرات دانشگاه فردوسی مشهد", full:true, fields:[
        { key:"status_legend_title", label:"عنوان توضیح وضع نمرات", kind:"simple", def:"Grade Status Codes Legend" },
        { key:"status_legend", label:"توضیح وضع نمرات (۱=عادی، ۲=حذف شده، ...)", kind:"simple", def:"1 = Normal | 2 = Withdrawn | 3 = Single-Course Withdrawal | 4 = Emergency Withdrawal | 5 = Commission Withdrawal | 6 = Shahed Headquarters Withdrawal | 7 = Conditional Withdrawal | 8 = Mandatory Withdrawal | 9 = Not Reported | 10 = In Progress | 11 = Absent | 12 = Zero | 13 = Educational Council Withdrawal | 14 = Semester Withdrawal | 15 = Withdrawal of Semester Withdrawal | 16 = Note 2 of Article 11 | 17 = Compensatory | 18 = Withdrawal by the Faculty's Selected Committee | 19 = Withdrawal under the Educational Bylaw | 20 = Withdrawal on the Recommendation of the Office of Shahed and Veterans' Affairs, per Ministerial Circular No. 16547 dated February 5, 2005 | 21 = Bylaw on Taking Additional Courses for Exceptionally Talented Students in the Master's Degree (Ministry Letter No. 21/3578 dated March 15, 2005) | 22 = Withdrawal under the Appended Note to Article 18 of the Educational Bylaw | 23 = Withdrawal under Note 1 of Article 16 | 24 = Not Included in the Overall GPA, per Article 33 of the 2015 (1394) Bylaw | * = This course was passed at another university. | # = This course was passed in a previous major at this university. | $ = This course was not accepted. | W = This course was withdrawn." },
    ],
      // This document's own glossary (ferdowsi_transcript.py's
      // DEFAULT_COURSE_NAME_GLOSSARY), saved as
      // term_glossary["ferdowsi_transcript"] -- the Golestan transcript's
      // terms never apply here, nor these there.
      glossary: { defaults: {
          "رساله دکتری": "PhD Dissertation",
          "پایان نامه": "Thesis",
          "آمادگی برای امتحان جامع": "Preparation for the Comprehensive Exam",
          "امتحان جامع": "Comprehensive Exam",
      } },
    },
    { id:"bank_statement", label:"گردش حساب بانکی", full:true, fields:[
        { key:"document_title", label:"عنوان سند (وقتی عنوانی چاپ نشده باشد)", kind:"simple", def:"Account Statement" },
        { key:"label_date_of_translation", label:"تاریخ ترجمه", kind:"simple", def:"Date of Translation" },
    ],
      // This document's own glossary (bank_statement.py's DEFAULT_GLOSSARY:
      // bank names and statement terms), saved as term_glossary["bank_statement"].
      glossary: { defaults: {
          "بانک ملی ایران": "Bank Melli Iran",
          "بانک ملت": "Bank Mellat",
          "بانک صادرات ایران": "Bank Saderat Iran",
          "بانک تجارت": "Tejarat Bank",
          "بانک سپه": "Bank Sepah",
          "بانک کشاورزی": "Bank Keshavarzi Iran",
          "بانک مسکن": "Bank Maskan",
          "بانک رفاه کارگران": "Refah Kargaran Bank",
          "پست بانک ایران": "Post Bank of Iran",
          "بانک توسعه تعاون": "Tose'e Ta'avon Bank",
          "بانک صنعت و معدن": "Bank of Industry and Mine",
          "بانک توسعه صادرات ایران": "Export Development Bank of Iran",
          "بانک پاسارگاد": "Bank Pasargad",
          "بانک پارسیان": "Parsian Bank",
          "بانک سامان": "Saman Bank",
          "بانک اقتصاد نوین": "EN Bank",
          "بانک کارآفرین": "Karafarin Bank",
          "بانک سینا": "Sina Bank",
          "بانک شهر": "Shahr Bank",
          "بانک دی": "Day Bank",
          "بانک سرمایه": "Sarmayeh Bank",
          "بانک خاورمیانه": "Middle East Bank",
          "بانک گردشگری": "Tourism Bank",
          "بانک ایران زمین": "Iran Zamin Bank",
          "بانک آینده": "Ayandeh Bank",
          "بانک قرض الحسنه رسالت": "Resalat Qard al-Hasan Bank",
          "بانک قرض الحسنه مهر ایران": "Mehr Iran Qard al-Hasan Bank",
          "گزارش واریز و برداشت از حساب ها": "Report of Deposits and Withdrawals from Accounts",
          "صورتحساب": "Account Statement",
          "گردش حساب": "Account Statement",
          "شماره حساب": "Account Number",
          "شماره شبا": "IBAN (Sheba) Number",
          "شماره کارت": "Card Number",
          "صاحب حساب": "Account Holder",
          "نام صاحب حساب": "Account Holder Name",
          "نوع حساب": "Account Type",
          "سپرده کوتاه مدت": "Short-Term Deposit",
          "سپرده بلند مدت": "Long-Term Deposit",
          "قرض الحسنه پس انداز": "Qard al-Hasan Savings",
          "قرض الحسنه جاری": "Qard al-Hasan Current",
          "جاری": "Current",
          "شعبه": "Branch",
          "کد شعبه": "Branch Code",
          "تاریخ تراکنش": "Transaction Date",
          "زمان تراکنش": "Transaction Time",
          "تاریخ": "Date",
          "ساعت": "Time",
          "شماره سند": "Document No.",
          "شماره پیگیری": "Tracking No.",
          "بدهکار": "Debit",
          "بستانکار": "Credit",
          "مانده": "Balance",
          "شرح": "Description",
          "شرح سند": "Description",
          "واریز": "Deposit",
          "برداشت": "Withdrawal",
          "از تاریخ": "From Date",
          "تا تاریخ": "To Date",
          "کارت به کارت": "Card-to-Card Transfer",
          "خرید اینترنتی": "Online Purchase",
          "خرید اینترنتی با کارت": "Online Purchase (Card)",
          "خرید با کارت": "Card Purchase",
          "پایا": "PAYA Transfer",
          "ساتنا": "SATNA Transfer",
          "پل": "POL Transfer",
          "سود سپرده": "Deposit Interest",
          "کارمزد": "Fee",
          "حقوق": "Salary",
          "انتقال": "Transfer",
          "انتقال وجه": "Fund Transfer",
          "خودپرداز": "ATM",
          "پایانه فروش": "POS Terminal",
      } },
    },
    { id:"kerman_medical_transcript", label:"ریزنمرات ساعتی دانشگاه علوم پزشکی", full:true, fields:[
        { key:"title_hourly", label:"عنوان کارنامه ساعتی", kind:"simple", def:"Transcript" },
        { key:"subtitle_hourly", label:"زیرعنوان کارنامه ساعتی", kind:"simple", def:"Hour-based Report" },
        { key:"photo_caption", label:"عکس دارنده (وقتی عکس روی مدرک چاپ شده)", kind:"simple", def:"[Holder's Photo]" },
        { key:"title_overall", label:"عنوان کارنامه کل", kind:"simple", def:"Overall Transcript" },
        { key:"col_internship", label:"ستون کار/آموزی/ورزی", kind:"simple", def:"Training/Internship" },
        { key:"semester_ordinal", label:"ترم (ترم یک = Semester 1)", kind:"simple", def:"Semester" },
        { key:"col_points", label:"ستون امتیاز", kind:"simple", def:"Points" },
        { key:"stat_effective", label:"موثر", kind:"simple", def:"Effective" },
        { key:"label_date_of_translation", label:"تاریخ ترجمه", kind:"simple", def:"Date of Translation" },
    ],
      // This document's own glossary (kerman_medical_transcript.py's
      // DEFAULT_GLOSSARY), saved as term_glossary["kerman_medical_transcript"].
      glossary: { defaults: {
          "دانشگاه علوم پزشکی کرمان": "Kerman University of Medical Sciences",
          "کارنامه ساعتی": "Hour-based Report",
          "کارنامه کل": "Overall Transcript",
          "کار/آموزی/ورزی": "Training/Internship",
          "ترم": "Semester",
          "کارآموزی در عرصه": "Field Internship",
          "قبول": "Passed",
          "حذف آموزشی": "Administrative Withdrawal",
          "انتخاب واحد": "Course Registration",
          "حذف و اضافه": "Add/Drop",
          "عادی": "Regular",
          "میهمان به": "Guest at",
          "نام و نام خانوادگی": "Full Name",
          "فارغ التحصیل": "Graduated",
          "کارشناسی پیوسته": "Continuous Bachelor's",
          "روزانه": "Tuition-Free",
          "پیراپزشکی": "Paramedicine",
          "علوم آزمایشگاهی": "Laboratory Sciences",
          "سهمیه نهائی": "Final Quota",
          "منطقه": "Region",
          "نامشخص": "Not Specified",
          "مدیر کل آموزش": "Director General of Education",
      } },
    },
    { id:"azad_transcript", label:"ریزنمرات دانشگاه آزاد", full:true, fields:[
        { key:"course_list_intro", label:"فهرست دروس و ریزنمرات نامبرده در طی دوره تحصیلی به شرح زیر می‌باشد.", kind:"simple", def:"The course list and transcript of records are displayed below." },
    ],
      // Course-name terms this document type always translates one
      // specific way (enforced as a mandatory instruction to the
      // extraction model, not a post-processing substitution -- see
      // azad_transcript.py's DEFAULT_COURSE_NAME_GLOSSARY), same
      // renderTermGlossary() UI as academic_transcript's glossary below.
      glossary: { defaults: {
          "روستا": "Rural Architecture",
          "دفاع مقدس": "Iran-Iraq War",
      } },
    },
    { id:"azad_provisional_transcript", label:"ریزنمرات موقت دانشگاه آزاد", full:true, fields:[],
      // Same course-name glossary as azad_transcript (the provisional
      // transcript's prompt uses azad_transcript.py's
      // DEFAULT_COURSE_NAME_GLOSSARY), saved separately as
      // term_glossary["azad_provisional_transcript"].
      glossary: { defaults: {
          "روستا": "Rural Architecture",
          "دفاع مقدس": "Iran-Iraq War",
      } },
    },
    { id:"property_deed_owner", label:"سند مالکیت ملک", full:true, fields:[
        { key:"hologram_seal_note", label:"تشریح هولوگرام اداره ثبت", kind:"simple", def:"Affixed Hologram Seal of Registration Organization for Deeds and Real Estate." },
        { key:"legal_basis_statement", label:"این سند مالکیت رسمی است و مطابق ثبت دفتر املاک الکترونیک، بر اساس ماده ۲۲ قانون ثبت و ماده ۴ قانون کاداستر جامع، صادر و در یک برگ تسلیم می‌شود.", kind:"simple", def:"This title deed is officially registered and is issued in one copy according to real estate registration, based on the article 22 of Registration Act and Article 4 of Comprehensive Cadastral Law." },
        { key:"signed_embossed_statement", label:"امضا و ممهور به مهر برجسته توسط رئیس واحد ثبتی: {{registration_department}}، {{city}}، {{date_of_registration}}", kind:"complex",
          tokens:[{key:"registration_department",label:"ادارهٔ ثبت"},{key:"city",label:"شهر"},{key:"date_of_registration",label:"تاریخ ثبت"}],
          def:"Signed and Embossed by Director of Registration Unit: {{registration_department}}, {{city}}, {{date_of_registration}}" },
    ]},
    { id:"insurance_record", label:"سابقهٔ بیمه", full:false, fields:[] },
    { id:"consolidated_insurance_record", label:"سابقهٔ بیمهٔ تجمیعی", full:false, fields:[] },
    { id:"gazette_notice", label:"آگهی روزنامهٔ رسمی", full:true, fields:[
        { key:"footnote", label:"این روزنامه بصورت الکترونیکی و در قالب فایل PDF تولید و منتشر شده است. برای اطمینان از اعتبار و صحت امضاء دیجیتال و نسخه چاپی به نشانی مندرج در انتهای آگهی مراجعه نمایید.\nرفع مسئولیت:\nمطالب آگهی‌های منتشرشده در روزنامه رسمی براساس چرخه مشخصی که از تقدیم مفاد آن از سوی ذینفع قانونی به ادارات ثبت شرکت‌ها (شرکتها) در تهران و شهرستان‌ها آغاز و پس از اجرای تشریفات مربوطه به صورت آگهی تسلیم روزنامه رسمی کشور می‌گردد، تهیه می‌نماید. لذا این مرجع هیچ‌گونه دخالتی در مندرجات آگهی‌های مزبور نداشته و ندارد.", kind:"simple", def:"This Official Gazette is produced and published electronically in PDF format. To verify the validity and authenticity of the digital signature and the printed copy, please refer to the address stated at the end of the notice.\nDisclaimer: The content of notices published in the Official Gazette follows a defined process that begins with the interested party submitting the notice's content to the Companies and Non-Commercial Institutions Registration Offices in Tehran and other cities, and, after completing the relevant formalities, is forwarded for publication in the Official Gazette of the country. This authority therefore has no involvement whatsoever in the content of such notices." },
    ]},
    { id:"high_school_transcript", label:"ریزنمرات دبیرستان", full:true, fields:[
        { key:"document_title", label:"عنوان مدرک", kind:"simple", def:"Score Report Sheet" },
    ],
      // This document's own glossary -- the exact built-in defaults of
      // DeepT-Back-End's high_school_transcript.py DEFAULT_TERM_GLOSSARY
      // (keep the two in step); saved as term_glossary["high_school_transcript"]
      // and used for this document type only.
      glossary: { defaults: {
          "پایه": "Grade",
          "نمره": "Grade",
          "تک ماده": "Grace Pass",
          "دوره متوسطه دوم": "Senior secondary education",
          "آمادگی دفاعی": "Civil Defense Preparation",
          "نمرات کتبی نهایی": "Written Final Scores",
          "غیرانتفاعی": "Non-Profit (Private)",
          "غ موجه": "Justified Absence",
          "غ غیر موجه": "Unjustified Absence",
          "غ غ موجه": "Unjustified Absence",
          "مازاد": "Surplus",
          "انتخابی": "Elective",
      } },
    },
    // The building permit's glossary -- the exact built-in defaults of
    // DeepT-Back-End's building_permit.py DEFAULT_TERM_GLOSSARY (keep the
    // two in step); saved as term_glossary["building_permit"].
    { id:"building_permit", label:"پروانه های ساختمانی", full:true, fields:[],
      glossary: { defaults: {
          "پخ": "Bevel",
          "پخی": "Bevel",
          "برآمدگی": "Protrusion",
          "قطعه فرعی": "Auxiliary Plot",
          "بخش ثبتی": "Registration Department",
          "بر و کف": "Front and Ground",
          "بروکف": "Front and Ground",
      } },
    },    // Keys/defaults must match national_id_card.py on DeepT-Back-End.
    { id:"national_id_card", label:"کارت ملی", full:true, fields:[
        { key:"emblem_line", label:"سطر آرم", kind:"simple", def:"IRI Emblem" },
        { key:"country_line", label:"جمهوری اسلامی ایران", kind:"simple", def:"Islamic Republic of Iran" },
        { key:"organization_line", label:"سازمان ثبت احوال کشور", kind:"simple", def:"National Organization for Civil Registration" },
        { key:"title", label:"عنوان سند", kind:"simple", def:"National ID Card" },
        { key:"photo_caption", label:"زیرنویس محل عکس", kind:"simple", def:"[Printed photo of the holder]" },
        { key:"front_label", label:"عنوان روی کارت", kind:"simple", def:"Front" },
        { key:"label_national_id", label:"شماره ملی", kind:"simple", def:"National ID number:" },
        { key:"label_given_name", label:"نام", kind:"simple", def:"Given name:" },
        { key:"label_surname", label:"نام خانوادگی", kind:"simple", def:"Surname:" },
        { key:"label_date_of_birth", label:"تاریخ تولد", kind:"simple", def:"Date of birth:" },
        { key:"label_father_name", label:"نام پدر", kind:"simple", def:"Father’s name:" },
        { key:"label_expiration_date", label:"پایان اعتبار", kind:"simple", def:"Expiration date:" },
        { key:"overleaf_label", label:"عنوان پشت کارت", kind:"simple", def:"Overleaf" },
        { key:"label_serial", label:"سریال کارت", kind:"simple", def:"Serial No." },
        { key:"overleaf_note_1", label:"اعلام تغییر نشانی به ثبت احوال الزام قانونی دارد.", kind:"simple", def:"The National Organization for Civil Registration MUST be informed about any change in the holder’s address" },
        { key:"overleaf_note_2", label:"از یابنده تقاضا می‌شود کارت را به صندوق پست بیندازد.", kind:"simple", def:"The finder is requested to drop the same in a postbox" },
    ]},
];

let dpServerPhrases = {};   // {doc_type: {field_key: text}} -- last known saved state, from GET
let dpDraft = {};           // {doc_type: {field_key: text}} -- unsaved edits, kept across doc-type switches
let dpCurrentDoc = DP_DOCS[0].id;

// Term-glossary state (see renderTermGlossary()) -- same
// server/draft-split convention as dpServerPhrases/dpDraft above, just
// keyed by an open-ended Persian term instead of a fixed field name.
let dpGlossaryServer = {};  // {doc_type: {persian_term: english}} -- last known saved state, from GET
let dpGlossaryDraft = {};   // {doc_type: {persian_term: english}} -- unsaved edits
let dpGlossarySearch = '';  // current client-side filter text for the glossary table

/* ============ SECTION: DOCUMENT-PHRASE OVERRIDES ============
   Per-document-type phrase catalog (PATCH /users/me/preferences merge,
   {{token}} chips are JS-rendered units, never raw braces). ============ */
function dpEffectiveValue(docId, key, def){
    // A '' draft means "clear the saved override" (sent as null on save),
    // so the editor shows the default text it will fall back to.
    if (dpDraft[docId] && dpDraft[docId][key] !== undefined) return dpDraft[docId][key] === '' ? def : dpDraft[docId][key];
    if (dpServerPhrases[docId] && dpServerPhrases[docId][key] !== undefined) return dpServerPhrases[docId][key];
    return def;
}

// Structural check for a {{token}}-bearing phrase: every required token
// must appear exactly once. Missing = that real piece of document data
// silently disappears from the printed document; a stray single brace
// is flagged too (the classic "{amount}" typo). Mirrors DeepT-Back-End's
// own server-side check in doc_prefs.py -- this is a fast first warning
// for the translator, not a substitute for that check.
function dpCheckComplex(text, tokens){
    const counts = {};
    tokens.forEach(t => counts[t.key] = 0);
    const re = /\{\{(\w+)\}\}/g;
    let m;
    while ((m = re.exec(text))){
        if (counts.hasOwnProperty(m[1])) counts[m[1]]++;
    }
    const missing = tokens.filter(t => counts[t.key] === 0);
    const duplicated = tokens.filter(t => counts[t.key] > 1);
    const doubleOpen = (text.match(/\{\{/g)||[]).length;
    const singleOpen = (text.match(/\{(?!\{)/g)||[]).length - doubleOpen;
    const doubleClose = (text.match(/\}\}/g)||[]).length;
    const singleClose = (text.match(/(?<!\})\}/g)||[]).length - doubleClose;
    const strayBrace = singleOpen > 0 || singleClose > 0;
    return { valid: missing.length===0 && duplicated.length===0 && !strayBrace, missing, duplicated, strayBrace };
}

function dpMakeChip(key){
    const span = document.createElement('span');
    span.className = 'dp-token-chip';
    span.contentEditable = 'false';
    span.dataset.token = key;
    const label = document.createElement('span');
    label.textContent = `{{${key}}}`;
    span.appendChild(label);
    const x = document.createElement('span');
    x.className = 'dp-token-x';
    x.dataset.removeChip = '1';
    x.title = 'حذف این داده از عبارت';
    x.textContent = '×';
    span.appendChild(x);
    return span;
}

function dpPopulateEditor(div, value, tokenKeys){
    div.innerHTML = '';
    const knownKeys = new Set(tokenKeys);
    const re = /\{\{(\w+)\}\}/g;
    let lastIndex = 0, m;
    while ((m = re.exec(value))){
        if (m.index > lastIndex) div.appendChild(document.createTextNode(value.slice(lastIndex, m.index)));
        if (knownKeys.has(m[1])) {
            div.appendChild(dpMakeChip(m[1]));
        } else {
            div.appendChild(document.createTextNode(m[0]));
        }
        lastIndex = re.lastIndex;
    }
    if (lastIndex < value.length) div.appendChild(document.createTextNode(value.slice(lastIndex)));
    if (!div.childNodes.length) div.appendChild(document.createTextNode(''));
}

// The inverse of dpPopulateEditor() -- walks the live DOM back into the
// same "...{{token}}..." string shape the backend expects. A chip always
// serializes to a well-formed {{key}}; there is no other way for one to
// exist in this editor's DOM at all.
function dpSerializeEditor(div){
    let out = '';
    div.childNodes.forEach(node => {
        if (node.nodeType === Node.TEXT_NODE) {
            out += node.textContent;
        } else if (node.classList && node.classList.contains('dp-token-chip')) {
            out += `{{${node.dataset.token}}}`;
        } else {
            out += node.textContent;
        }
    });
    return out;
}

// Strips any literal "{" / "}" a translator typed or pasted directly --
// the only legitimate way a placeholder enters this editor is as a chip,
// so a bare brace character can only ever be a mistake, never intended
// content. Runs after every edit, so a typed "{" is removed on the spot
// rather than sitting there as the start of something that could later
// look like a broken placeholder.
function dpSanitizeEditor(div){
    const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
    const toFix = [];
    let node;
    while ((node = walker.nextNode())) {
        if (/[{}]/.test(node.textContent)) toFix.push(node);
    }
    toFix.forEach(n => { n.textContent = n.textContent.replace(/[{}]/g, ''); });
}

// Inserts a token chip at the current text-caret position inside `div`
// (falls back to the end of the content if the caret isn't inside this
// editor -- e.g. focus was on the toolbar button, not the text itself).
function dpInsertChipAtCaret(div, key){
    div.focus();
    const sel = window.getSelection();
    let range;
    if (sel && sel.rangeCount && div.contains(sel.anchorNode)) {
        range = sel.getRangeAt(0);
    } else {
        range = document.createRange();
        range.selectNodeContents(div);
        range.collapse(false);
    }
    range.deleteContents();
    const chip = dpMakeChip(key);
    range.insertNode(chip);
    range.setStartAfter(chip);
    range.setEndAfter(chip);
    sel.removeAllRanges();
    sel.addRange(range);
}

function populateDocSelect(){
    const sel = document.getElementById('dp-doc-select');
    if (sel.options.length) return; // already populated
    DP_DOCS.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.id; opt.textContent = d.label;
        sel.appendChild(opt);
    });
}

function renderDocumentPhrases(){
    const sel = document.getElementById('dp-doc-select');
    dpCurrentDoc = sel.value || DP_DOCS[0].id;
    const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
    const list = document.getElementById('dp-field-list');
    list.innerHTML = '';
    document.getElementById('dp-save-status').classList.add('hidden');

    // A document type can have a fixed-field phrase list, a term glossary,
    // both (e.g. azad_transcript), or -- until wired up -- neither, in
    // which case the "به‌زودی" pending note is the only thing shown. Both
    // sections render side by side when both apply; saveCurrentDocumentSettings()
    // sends whichever of the two has pending changes, combined in one request.
    const glossarySection = document.getElementById('dp-glossary-section');
    if (doc.glossary){
        glossarySection.classList.remove('hidden');
        renderTermGlossary(doc);
    } else {
        glossarySection.classList.add('hidden');
    }

    if (!doc.fields.length){
        list.classList.toggle('hidden', !!doc.glossary);
        if (!doc.glossary){
            const note = document.createElement('div');
            note.className = 'text-[11px] p-3 rounded-lg';
            note.style.cssText = 'background:var(--bg-main);border:1px dashed var(--border-subtle);color:var(--text-muted);line-height:1.9;';
            note.textContent = 'عبارات ثابت این نوع سند هنوز به این بخش اضافه نشده — به‌زودی.';
            list.appendChild(note);
        }
        document.getElementById('dp-save-btn').disabled = !doc.glossary;
        return;
    }
    list.classList.remove('hidden');
    document.getElementById('dp-save-btn').disabled = false;

    doc.fields.forEach(f => {
        const val = dpEffectiveValue(doc.id, f.key, f.def);
        const dirty = !!(dpDraft[doc.id] && dpDraft[doc.id][f.key] !== undefined);
        const card = document.createElement('div');
        card.className = 'p-3 rounded-lg';
        card.style.cssText = `background:var(--bg-main);border:1px solid ${dirty ? 'var(--accent)' : 'var(--border-subtle)'};`;
        card.dataset.dpField = f.key;

        const kindLabel = f.kind === 'complex' ? 'پیچیده' : 'ساده';
        card.innerHTML = `
          <div class="flex items-start justify-between gap-2 mb-1.5">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-xs font-bold" style="color:var(--text-main);">${f.label}</span>
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style="background:${f.kind==='complex' ? 'rgba(248,113,113,.12);color:#f87171' : 'rgba(52,199,89,.12);color:#34c759'};">${kindLabel}</span>
            </div>
            <button class="text-[10px] font-bold px-2 py-1 rounded-md shrink-0" data-dp-reset="${f.key}" ${val === f.def ? 'disabled' : ''} style="background:var(--panel-bg);color:var(--text-muted);border:1px solid var(--border-subtle);">↺ بازنشانی</button>
          </div>
        `;

        if (f.kind === 'complex'){
            const editor = document.createElement('div');
            editor.className = 'dp-token-editor auth-input w-full en';
            editor.contentEditable = 'true';
            editor.dir = 'ltr';
            editor.dataset.dpInput = f.key;
            dpPopulateEditor(editor, val, f.tokens.map(t => t.key));
            card.appendChild(editor);
        } else {
            const ta = document.createElement('textarea');
            ta.className = 'auth-input resize-none w-full en';
            ta.dir = 'ltr';
            ta.style.fontSize = '.72rem';
            ta.rows = Math.min(6, Math.max(2, Math.ceil(val.length / 70)));
            ta.dataset.dpInput = f.key;
            ta.value = val;
            card.appendChild(ta);
        }
        list.appendChild(card);

        if (f.kind === 'complex'){
            dpRenderComplexExtras(card, doc, f, val);
        }
    });
}

function dpRenderComplexExtras(card, doc, f, val){
    const result = dpCheckComplex(val, f.tokens);

    const toolbar = document.createElement('div');
    toolbar.className = 'dp-extra flex flex-wrap items-center gap-1.5 mt-2';
    const ttLabel = document.createElement('span');
    ttLabel.className = 'text-[10px]';
    ttLabel.style.color = 'var(--text-muted)';
    ttLabel.textContent = 'درج دادهٔ سند:';
    toolbar.appendChild(ttLabel);
    f.tokens.forEach(t => {
        const count = (val.match(new RegExp(`\\{\\{${t.key}\\}\\}`, 'g'))||[]).length;
        const present = count === 1;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'text-[10px] font-mono font-bold px-1.5 py-0.5 rounded';
        b.dir = 'ltr';
        b.style.cssText = present
            ? 'border:1px solid #34c759;color:#34c759;background:rgba(52,199,89,.1);'
            : 'border:1px dashed var(--border-subtle);color:var(--text-muted);background:var(--panel-bg);cursor:pointer;';
        b.dataset.dpInsertToken = t.key;
        b.textContent = (present ? '✓ ' : '') + `{{${t.key}}}`;
        b.title = t.label + (present ? ' — درج شده (برای حذف، روی × کنار آن در متن بزنید)' : ' — کلیک برای درج در محل مکان‌نما');
        if (present) b.disabled = true;
        toolbar.appendChild(b);
    });
    card.appendChild(toolbar);

    const checkRow = document.createElement('div');
    checkRow.className = 'dp-extra text-[10px] font-bold mt-1.5';
    checkRow.style.color = result.valid ? '#34c759' : '#f87171';
    checkRow.textContent = result.valid ? '✓ ساختار عبارت سالم است.' : '! ساختار این عبارت مشکل دارد — ذخیره نمی‌شود.';
    card.appendChild(checkRow);

    if (!result.valid){
        const warn = document.createElement('div');
        warn.className = 'dp-extra text-[10px] mt-1.5 p-2 rounded';
        warn.style.cssText = 'background:rgba(248,113,113,.1);border:1px solid rgba(248,113,113,.3);color:var(--text-main);line-height:1.8;';
        const parts = [];
        if (result.missing.length) parts.push(`⚠ ${result.missing.map(t=>t.label).join('، ')} از این عبارت حذف شده.`);
        if (result.duplicated.length) parts.push(`⚠ ${result.duplicated.map(t=>t.label).join('، ')} بیش از یک‌بار درج شده.`);
        if (result.strayBrace) parts.push(`⚠ یک آکولاد تک در متن دیده می‌شود — احتمالاً تایپی ناقص.`);
        warn.innerHTML = parts.join('<br>');
        card.appendChild(warn);
    }
}

function dpCommitFieldEdit(doc, f, newValue, textareaEl){
    const savedVal = (dpServerPhrases[doc.id] && dpServerPhrases[doc.id][f.key] !== undefined) ? dpServerPhrases[doc.id][f.key] : f.def;
    if (!dpDraft[doc.id]) dpDraft[doc.id] = {};
    if (newValue === savedVal){
        delete dpDraft[doc.id][f.key];
        if (Object.keys(dpDraft[doc.id]).length === 0) delete dpDraft[doc.id];
    } else {
        dpDraft[doc.id][f.key] = newValue;
    }

    const card = textareaEl.closest('[data-dp-field]');
    const dirty = !!(dpDraft[doc.id] && dpDraft[doc.id][f.key] !== undefined);
    card.style.borderColor = dirty ? 'var(--accent)' : 'var(--border-subtle)';
    card.querySelector('[data-dp-reset]').disabled = (newValue === f.def);

    if (f.kind === 'complex'){
        card.querySelectorAll('.dp-extra').forEach(el => el.remove());
        dpRenderComplexExtras(card, doc, f, newValue);
    }
}

document.addEventListener('input', (e) => {
    if (e.target.matches('.dp-token-editor')){
        dpSanitizeEditor(e.target);
        const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
        const f = doc.fields.find(f => f.key === e.target.dataset.dpInput);
        dpCommitFieldEdit(doc, f, dpSerializeEditor(e.target), e.target);
        return;
    }
    if (!e.target.matches('[data-dp-input]')) return;
    const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
    const f = doc.fields.find(f => f.key === e.target.dataset.dpInput);
    dpCommitFieldEdit(doc, f, e.target.value, e.target);
});

// Plain-text-only paste into a token editor -- blocks pasted HTML/rich
// formatting, and dpSanitizeEditor() (triggered by the input event this
// produces) strips any brace characters the pasted text happened to
// contain, same as typing them directly would.
document.addEventListener('paste', (e) => {
    if (!e.target.matches('.dp-token-editor')) return;
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, text);
});

document.addEventListener('click', (e) => {
    const resetBtn = e.target.closest('[data-dp-reset]');
    if (resetBtn){
        const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
        const key = resetBtn.dataset.dpReset;
        if (dpServerPhrases[doc.id] && dpServerPhrases[doc.id][key] != null){
            // A saved override exists -- dropping the draft alone would just
            // bring that saved text back, never the default. Queue clearing it.
            if (!dpDraft[doc.id]) dpDraft[doc.id] = {};
            dpDraft[doc.id][key] = '';
        } else if (dpDraft[doc.id]) {
            delete dpDraft[doc.id][key];
            if (Object.keys(dpDraft[doc.id]).length === 0) delete dpDraft[doc.id];
        }
        renderDocumentPhrases();
        return;
    }
    const insertBtn = e.target.closest('[data-dp-insert-token]');
    if (insertBtn && !insertBtn.disabled){
        const card = insertBtn.closest('[data-dp-field]');
        const editor = card.querySelector('.dp-token-editor');
        dpInsertChipAtCaret(editor, insertBtn.dataset.dpInsertToken);
        const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
        const f = doc.fields.find(f => f.key === editor.dataset.dpInput);
        dpCommitFieldEdit(doc, f, dpSerializeEditor(editor), editor);
        return;
    }
    const removeChipBtn = e.target.closest('[data-remove-chip]');
    if (removeChipBtn){
        const chip = removeChipBtn.closest('.dp-token-chip');
        const editor = chip.closest('.dp-token-editor');
        chip.remove();
        const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
        const f = doc.fields.find(f => f.key === editor.dataset.dpInput);
        dpCommitFieldEdit(doc, f, dpSerializeEditor(editor), editor);
    }
});

async function loadDocumentPhrasesCatalog(){
    populateDocSelect();
    if (!currentUserSession) { renderDocumentPhrases(); return; }
    const token = getToken();
    try {
        const res = await fetch(`${CORE}/users/me/preferences`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const p = await res.json();
        dpServerPhrases = p.document_phrases || {};
        dpGlossaryServer = p.term_glossary || {};
    } catch (e) {
        dpServerPhrases = {};
        dpGlossaryServer = {};
    }
    dpDraft = {};
    dpGlossaryDraft = {};
    renderDocumentPhrases();
}

// Sends whichever of the two settings kinds this document type has pending
// drafts for -- the fixed-field phrase editor (dpDraft) and/or the
// open-ended term glossary (dpGlossaryDraft), e.g. azad_transcript has
// both. Both concerns share one button/status area in the settings markup,
// and are combined into a single PATCH request when both apply (the same
// way Core's own update_preferences() already merges multiple sparse
// fields off one DB round trip).
async function saveCurrentDocumentSettings(){
    if (!currentUserSession) return;
    const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
    const btn = document.getElementById('dp-save-btn');
    const status = document.getElementById('dp-save-status');
    status.classList.remove('hidden');

    const body = {};
    let blockedCount = 0;

    if (doc.fields.length){
        const changes = dpDraft[doc.id] || {};
        const toSend = {};
        // A complex field with a structurally broken draft value is
        // excluded -- never sent to the backend, and left as-is (with its
        // warning) so the translator can keep fixing it.
        for (const key in changes){
            const f = doc.fields.find(f => f.key === key);
            if (f.kind === 'complex' && changes[key] !== '' && !dpCheckComplex(changes[key], f.tokens).valid){
                blockedCount++;
                continue;
            }
            toSend[key] = changes[key] === '' ? null : changes[key];
        }
        if (Object.keys(toSend).length) body.document_phrases = { [doc.id]: toSend };
    }

    if (doc.glossary){
        const changes = dpGlossaryDraft[doc.id] || {};
        const toSend = {};
        for (const term in changes) toSend[term] = changes[term] === '' ? null : changes[term];
        if (Object.keys(toSend).length) body.term_glossary = { [doc.id]: toSend };
    }

    if (Object.keys(body).length === 0){
        status.style.color = '#f87171';
        status.textContent = blockedCount > 0
            ? '❌ عبارت دارای خطای ساختاری را قبل از ذخیره اصلاح کنید.'
            : 'تغییری برای ذخیره وجود ندارد.';
        return;
    }

    btn.disabled = true;
    status.style.color = 'var(--text-muted)';
    status.textContent = 'در حال ذخیره...';

    const token = getToken();
    try {
        const res = await fetch(`${CORE}/users/me/preferences`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const p = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(p.detail || 'خطای سرور');

        let savedCount = 0;
        if (body.document_phrases){
            dpServerPhrases = p.document_phrases || {};
            // Only the fields actually sent (the valid ones) are cleared
            // from the draft -- a blocked complex field stays in draft,
            // with its warning, even though the rest of this save succeeded.
            const sentKeys = Object.keys(body.document_phrases[doc.id]);
            savedCount += sentKeys.length;
            for (const key of sentKeys) delete dpDraft[doc.id][key];
            if (dpDraft[doc.id] && Object.keys(dpDraft[doc.id]).length === 0) delete dpDraft[doc.id];
        }
        if (body.term_glossary){
            dpGlossaryServer = p.term_glossary || {};
            savedCount += Object.keys(body.term_glossary[doc.id]).length;
            delete dpGlossaryDraft[doc.id];
        }

        status.style.color = 'var(--accent)';
        status.textContent = blockedCount > 0
            ? `✅ ${savedCount} مورد ذخیره شد؛ ${blockedCount} مورد دارای خطا ذخیره نشد.`
            : `✅ ${savedCount} مورد ذخیره شد. از سند بعدی اعمال می‌شود.`;
        renderDocumentPhrases();
    } catch (e) {
        status.style.color = '#f87171';
        status.textContent = `❌ ذخیره ناموفق بود: ${e.message || 'خطای نامشخص'}`;
    } finally {
        btn.disabled = false;
    }
}

// ═══════════════════════════════════════════════════════════
// TERM GLOSSARY -- an open-ended Persian-term -> English-equivalent table
// (e.g. academic_transcript's course-name terms), distinct from the
// fixed-field phrase overrides above: any number of arbitrary Persian
// phrases, not just a handful of named fields, so it renders as a
// searchable table with add/remove rather than a fixed card per field.
// Storage shape mirrors document_phrases exactly --
// prefs["term_glossary"][doc_type] = {persian_term: english_equivalent}
// -- see DeepT-Core's preferences.py and DeepT-Back-End's
// doc_prefs.get_term_glossary().
// ═══════════════════════════════════════════════════════════

// Every term this document type currently has an opinion about (its own
// built-in defaults, plus whatever the translator already saved), each
// resolved to its effective display value: an unsaved draft edit first,
// then a saved override, then the document type's own default. A draft
// value of '' (the translator cleared the input) still renders as blank
// here -- same convention dpEffectiveValue()/the phrase editor already
// use elsewhere -- it only actually clears the saved override once sent.
function dpGlossaryRows(doc){
    const defaults = doc.glossary.defaults || {};
    const server = dpGlossaryServer[doc.id] || {};
    const draft = dpGlossaryDraft[doc.id] || {};
    const terms = new Set([...Object.keys(defaults), ...Object.keys(server), ...Object.keys(draft)]);
    const rows = [];
    terms.forEach(term => {
        const isDefault = Object.prototype.hasOwnProperty.call(defaults, term);
        let value;
        if (draft[term] !== undefined) value = draft[term];
        else if (server[term] !== undefined) value = server[term];
        else value = defaults[term];
        const savedVal = server[term] !== undefined ? server[term] : (isDefault ? defaults[term] : undefined);
        const dirty = draft[term] !== undefined && draft[term] !== savedVal;
        rows.push({ term, value, isDefault, dirty, hasOverride: server[term] !== undefined });
    });
    rows.sort((a, b) => a.term.localeCompare(b.term, 'fa'));
    return rows;
}

function renderTermGlossary(doc){
    const rowsEl = document.getElementById('dp-glossary-rows');
    rowsEl.innerHTML = '';
    const q = dpGlossarySearch.trim();
    const rows = dpGlossaryRows(doc).filter(r =>
        !q || r.term.includes(q) || r.value.toLowerCase().includes(q.toLowerCase())
    );

    if (!rows.length){
        const note = document.createElement('div');
        note.className = 'text-[11px] p-3 rounded-lg';
        note.style.cssText = 'background:var(--bg-main);border:1px dashed var(--border-subtle);color:var(--text-muted);';
        note.textContent = q ? 'موردی با این عبارت جستجو پیدا نشد.' : 'هیچ واژه‌ای ثبت نشده است.';
        rowsEl.appendChild(note);
        return;
    }

    rows.forEach(r => {
        const row = document.createElement('div');
        row.className = 'flex items-center gap-2 p-2 rounded-lg';
        row.style.cssText = `background:var(--bg-main);border:1px solid ${r.dirty ? 'var(--accent)' : 'var(--border-subtle)'};`;
        row.dataset.dpGlossaryTerm = r.term;

        const termLabel = document.createElement('div');
        termLabel.className = 'text-xs font-bold shrink-0';
        termLabel.style.cssText = 'color:var(--text-main);width:9rem;';
        termLabel.textContent = r.term;
        row.appendChild(termLabel);

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'auth-input w-full en';
        input.style.cssText = 'font-size:.72rem;';
        input.dir = 'ltr';
        input.value = r.value;
        input.dataset.dpGlossaryInput = r.term;
        row.appendChild(input);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'text-[10px] font-bold px-2 py-1 rounded-md shrink-0';
        btn.style.cssText = 'background:var(--panel-bg);color:var(--text-muted);border:1px solid var(--border-subtle);';
        btn.dataset.dpGlossaryRemove = r.term;
        btn.textContent = r.isDefault ? '↺ بازنشانی' : '🗑 حذف';
        // Nothing to undo on an untouched default term: no saved override,
        // no pending edit.
        btn.disabled = !r.dirty && !r.hasOverride;
        row.appendChild(btn);

        rowsEl.appendChild(row);
    });
}

function dpCommitGlossaryTerm(doc, term, newValue){
    const server = dpGlossaryServer[doc.id] || {};
    const isDefault = Object.prototype.hasOwnProperty.call(doc.glossary.defaults, term);
    const savedVal = server[term] !== undefined ? server[term] : (isDefault ? doc.glossary.defaults[term] : undefined);
    if (!dpGlossaryDraft[doc.id]) dpGlossaryDraft[doc.id] = {};
    if (newValue === savedVal){
        delete dpGlossaryDraft[doc.id][term];
        if (Object.keys(dpGlossaryDraft[doc.id]).length === 0) delete dpGlossaryDraft[doc.id];
    } else {
        dpGlossaryDraft[doc.id][term] = newValue;
    }
}

document.addEventListener('input', (e) => {
    if (e.target.matches('[data-dp-glossary-input]')){
        const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
        dpCommitGlossaryTerm(doc, e.target.dataset.dpGlossaryInput, e.target.value);
        const row = e.target.closest('[data-dp-glossary-term]');
        const draft = dpGlossaryDraft[doc.id];
        const dirty = !!(draft && draft[e.target.dataset.dpGlossaryInput] !== undefined);
        row.style.borderColor = dirty ? 'var(--accent)' : 'var(--border-subtle)';
        return;
    }
    if (e.target.id === 'dp-glossary-search'){
        dpGlossarySearch = e.target.value;
        const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
        renderTermGlossary(doc);
    }
});

document.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-dp-glossary-remove]');
    if (removeBtn){
        const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
        dpCommitGlossaryTerm(doc, removeBtn.dataset.dpGlossaryRemove, '');
        renderTermGlossary(doc);
        return;
    }
    if (e.target.id === 'dp-glossary-add-btn'){
        const doc = DP_DOCS.find(d => d.id === dpCurrentDoc);
        const termInput = document.getElementById('dp-glossary-new-term');
        const englishInput = document.getElementById('dp-glossary-new-english');
        const term = termInput.value.trim();
        const english = englishInput.value.trim();
        const status = document.getElementById('dp-glossary-add-status');
        if (!term || !english){
            status.textContent = 'هر دو فیلد را پر کنید.';
            status.classList.remove('hidden');
            return;
        }
        status.classList.add('hidden');
        dpCommitGlossaryTerm(doc, term, english);
        termInput.value = '';
        englishInput.value = '';
        renderTermGlossary(doc);
    }
});

// ═══════════════════════════════════════════════════════════
// نرخنامه من (MY PRICE LIST) -- a translator's own price overrides for
// every row of the official tariff catalog (price-catalog.js, loaded as a
// separate script -- see PRICE_CATALOG/PRICE_CATALOG_BY_ID). An item can
// have up to two independently-priced components -- "base" (sometimes
// itself per-page/term/etc., see item.baseUnit) and "extra" (a per-line/
// per-item addition, see item.extra/item.unit) -- both overridable here,
// both entered as live quantities on an invoice row (see mypl* further
// down for that). Persisted as pref_price_list on DeepT-Core (PATCH
// /users/me/preferences, two-level sparse merge, same convention as
// document_phrases above).
// ═══════════════════════════════════════════════════════════
let myPriceListServer = {};  // {item_id: {base?, extra?}} -- last known saved overrides, from GET
let myPriceListDraft  = {};  // {item_id: {base?, extra?}} -- unsaved edits

// A translator's own invented نرخنامه items -- not an override of an
// official tariff row (that's myPriceListServer/Draft above), a genuinely
// new row that doesn't exist in PRICE_CATALOG at all. Saved immediately
// on add/edit/delete (its own PATCH, full-replace -- see
// saveCustomPriceItem()), not part of the draft/"ذخیرهٔ نرخنامه" batch
// flow above, since there's no "official default" to diff against or
// reset to. ids always start with this prefix so they can never collide
// with an official row id (plain numbers, or "N-1" sub-items) or a pinned
// id ("224"+, see price-catalog.js) -- both now and as either list grows.
const CUSTOM_PRICE_ITEM_ID_PREFIX = 'custom-';
let myPriceListCustomItems = [];  // [{id, label, base, base_unit, extras: [{price, unit}]}]
let editCustomPriceItemId = null;  // id being edited in the modal, null = adding new

// Injects this account's custom items into the SAME shared lookup
// structures price-catalog.js builds for the official catalog
// (PRICE_CATALOG_BY_ID, PINNED_ITEM_IDS) -- every existing consumer
// (myplEffective, the invoice item-picker, selectMyPriceListItem,
// applyMyPriceListReprice, quantity controls, print handout) already
// looks items up through those two structures, so a custom item becomes
// usable everywhere a catalog item is, with no further changes needed
// anywhere else. Re-running this (e.g. after an edit) just overwrites the
// same ids; a REMOVED custom item is deliberately left in place here even
// though it's gone from myPriceListCustomItems -- an invoice row created
// from it earlier should keep showing its last-known label/price, not
// break. PINNED_ITEM_IDS membership mirrors official pinned items: a
// custom fee has no page-count concept either, so it skips the "مهر
// برابر با اصل" quantity control the same way.
function injectCustomPriceItemsIntoCatalog() {
    myPriceListCustomItems.forEach(item => {
        PRICE_CATALOG_BY_ID[item.id] = {
            id: item.id, label: item.label, base: item.base,
            baseUnit: item.base_unit || null,
            extra: null, unit: null,  // superseded by extras (see myplEffectiveExtras) -- kept null so any
                                       // code still checking the old singular fields sees "no extra" rather
                                       // than stale/wrong data.
            extras: item.extras || [],
        };
        PINNED_ITEM_IDS.add(item.id);
    });
}

// PRICE_CATALOG plus one synthetic leading category for this account's
// own custom items -- every renderer/search that used to iterate
// PRICE_CATALOG directly now iterates this instead, so custom items show
// up everywhere a catalog item does (نرخنامه من, the invoice item-picker,
// the reprice modal, the print handout). An empty custom list renders as
// an empty category, which every one of those call sites already skips
// (same "no matches in this group" guard they use for a filtered-out
// official category).
function priceCatalogWithCustom() {
    return [{ category: 'موارد شخصی من', custom: true, items: myPriceListCustomItems }, ...PRICE_CATALOG];
}

// The price actually shown/used for one component ("base" or "extra") of
// an item right now: an unsaved edit wins over a saved override, which
// wins over the catalog's own default for that component.
function myplEffective(itemId, component) {
    const draftVal = myPriceListDraft[itemId] && myPriceListDraft[itemId][component];
    if (draftVal !== undefined) return draftVal;
    const savedVal = myPriceListServer[itemId] && myPriceListServer[itemId][component];
    if (savedVal !== undefined) return savedVal;
    return PRICE_CATALOG_BY_ID[itemId][component];
}

// Every افزوده an item has right now, as a flat [{price, unit}] list --
// zero, one, or (for a custom item only) several. A custom item's extras
// ARE its live data (no separate override system -- editing one means
// re-saving the whole item, see saveCustomPriceItem()), so they're
// returned as-is. An official catalog item has at most one, stored the
// original singular way (item.extra/item.unit) specifically so it keeps
// going through the existing per-component draft/server override system
// (myplEffective) -- unlike a custom item's live values, an official
// item's extra price CAN be overridden, and that override must still
// apply here.
function myplEffectiveExtras(itemId) {
    const item = PRICE_CATALOG_BY_ID[itemId];
    if (item.extras) return item.extras;
    if (item.extra === null) return [];
    return [{ price: myplEffective(itemId, 'extra'), unit: item.unit }];
}

// "مهر برابر با اصل" (certified-true-copy stamp) is priced per page by its
// own pinned catalog item (id "227", هزینه مهر برابر با اصل برای هر
// صفحه) but isn't tied to any one document type -- almost any actual
// translated document (never a pinned service fee like پیک/اسکن, and not
// item 227 itself) can additionally need some number of its pages
// stamped. So every non-pinned row gets this as a universal third
// quantity, on top of whatever base/extra components the item itself has.
const MOHR_BARABAR_ASL_ITEM_ID = '227';

// Applies one updateDraftRow()/updateInvoiceEditRow() quantity-field edit
// to the row, returning true if it did (false means `field` wasn't a
// نرخنامه quantity field at all -- the caller falls back to its own plain
// description/number handling). myplBaseQty/myplMohrQty are single
// fields as before; myplExtraQty_N addresses the Nth entry in the item's
// own extras list (see myplEffectiveExtras) -- a custom item can have
// several, each gets its own index via myplRowQtyControlsHtml below.
function myplApplyQtyFieldEdit(row, field, value) {
    const qty = Math.max(0, parseInt(value, 10) || 0);
    if (field === 'myplBaseQty') { row._mypl_base_qty = qty; return true; }
    if (field === 'myplMohrQty') { row._mypl_mohr_qty = qty; return true; }
    const m = /^myplExtraQty_(\d+)$/.exec(field);
    if (m) {
        if (!row._mypl_extra_qtys) row._mypl_extra_qtys = [];
        row._mypl_extra_qtys[parseInt(m[1], 10)] = qty;
        return true;
    }
    return false;
}

// Recomputes a نرخنامه-linked invoice row's unit_price_toman from its own
// live base/extras/مهر quantities and each component's current effective
// price -- e.g. ریزنمرات دانشگاه (id "58") at 2 ترم + 10 درس + 3 صفحه مهر
// becomes base×2 + extra×10 + مهر×3; a custom item with two extras sums
// both the same way. No-op for a plain manually-typed row (no
// _mypl_item_id). Called on every quantity edit, and re-derives from
// نرخنامه's *current* prices each time rather than freezing them at
// add-time -- if the translator tweaks نرخنامه mid-session, a
// not-yet-submitted row picks that up too.
function myplRecomputeRowPrice(row) {
    if (!row._mypl_item_id) return;
    const baseQty = row._mypl_base_qty || 0;
    let total = baseQty * myplEffective(row._mypl_item_id, 'base');
    const extraQtys = row._mypl_extra_qtys || [];
    myplEffectiveExtras(row._mypl_item_id).forEach((ex, i) => {
        total += (extraQtys[i] || 0) * ex.price;
    });
    if (!PINNED_ITEM_IDS.has(row._mypl_item_id)) {
        const mohrQty = row._mypl_mohr_qty || 0;
        total += mohrQty * myplEffective(MOHR_BARABAR_ASL_ITEM_ID, 'base');
    }
    row.unit_price_toman = total;
}

// The "تعداد ..." quantity inputs shown under a نرخنامه-linked row: one
// per component the item itself has (an item with a flat one-off base and
// no extra shows neither of those two -- same as before variable pricing
// existed), plus the universal مهر برابر با اصل page count for any actual
// document (not a pinned service fee). Shared by the invoice draft and
// invoice-edit renderers; `updateFn` names which row-mutating function to
// wire the inputs to (updateDraftRow or updateInvoiceEditRow).
function myplRowQtyControlsHtml(row, idx, updateFn) {
    if (!row._mypl_item_id) return '';
    const item = PRICE_CATALOG_BY_ID[row._mypl_item_id];
    const extras = myplEffectiveExtras(row._mypl_item_id);
    const showMohr = !PINNED_ITEM_IDS.has(row._mypl_item_id);
    if (!item.baseUnit && !extras.length && !showMohr) return '';
    let html = '<div class="flex items-center gap-3 flex-wrap w-full mt-1" style="padding-inline-start:1.75rem;">';
    if (item.baseUnit) {
        html += `<label class="text-[10px] flex items-center gap-1" style="color:var(--text-muted);">تعداد ${escapeHtml(item.baseUnit)}
            <input type="number" min="0" value="${row._mypl_base_qty}" oninput="${updateFn}(${idx},'myplBaseQty',this.value)" class="auth-input en" dir="ltr" style="width:52px;padding:.25rem .35rem;font-size:.72rem;text-align:center;">
        </label>`;
    }
    extras.forEach((ex, exIdx) => {
        const qty = (row._mypl_extra_qtys && row._mypl_extra_qtys[exIdx]) || 0;
        html += `<label class="text-[10px] flex items-center gap-1" style="color:var(--text-muted);">تعداد (${escapeHtml(ex.unit || '')})
            <input type="number" min="0" value="${qty}" oninput="${updateFn}(${idx},'myplExtraQty_${exIdx}',this.value)" class="auth-input en" dir="ltr" style="width:52px;padding:.25rem .35rem;font-size:.72rem;text-align:center;">
        </label>`;
    });
    if (showMohr) {
        html += `<label class="text-[10px] flex items-center gap-1" style="color:var(--text-muted);">تعداد صفحه (مهر برابر با اصل)
            <input type="number" min="0" value="${row._mypl_mohr_qty || 0}" oninput="${updateFn}(${idx},'myplMohrQty',this.value)" class="auth-input en" dir="ltr" style="width:52px;padding:.25rem .35rem;font-size:.72rem;text-align:center;">
        </label>`;
    }
    html += '</div>';
    return html;
}

// A small "🔄" button shown only on a row with no تie to نرخنامه yet --
// a Sanam-imported job (often carrying Sanam's own, possibly stale
// price), a settled job's price, or anything typed from scratch. Once a
// row IS نرخنامه-linked it already has its own live price, so the button
// disappears -- there'd be nothing left to reprice it against. `kind`
// is 'draft' (client-detail/full-profile invoice draft) or 'ive'
// (an already-created invoice's edit view); see openMyPriceListRepriceModal().
function myplRepriceButtonHtml(kind, idx, row) {
    if (row._mypl_item_id) return '';
    return `<button type="button" onclick="openMyPriceListRepriceModal('${kind}',${idx})" title="به‌روزرسانی قیمت از نرخنامه" style="color:var(--accent);background:none;border:none;cursor:pointer;font-size:.9rem;padding:0 .25rem;">🔄</button>`;
}

async function loadMyPriceListCatalog() {
    if (!currentUserSession) { renderMyPriceList(); return; }
    const token = getToken();
    try {
        const res = await fetch(`${CORE}/users/me/preferences`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const p = await res.json();
        myPriceListServer = p.price_list || {};
        myPriceListCustomItems = (p.custom_price_items || []).map(normalizeCustomPriceItemExtras);
    } catch (e) {
        myPriceListServer = {};
        myPriceListCustomItems = [];
    }
    myPriceListDraft = {};
    injectCustomPriceItemsIntoCatalog();
    renderMyPriceList();
}

// A custom item saved before extras became a list (see CustomPriceItem on
// DeepT-Core) still has the original single extra/unit pair instead of
// extras -- normalize it into a one-entry (or empty) extras list right
// after loading, so every other function here only ever has to deal with
// the new shape, and so the next save of this item (saveCustomPriceItem()
// always sends the WHOLE list back) writes it in the new shape too.
function normalizeCustomPriceItemExtras(item) {
    if (Array.isArray(item.extras)) return item;
    const extras = (item.extra !== undefined && item.extra !== null) ? [{ price: item.extra, unit: item.unit || null }] : [];
    const { extra, unit, ...rest } = item;
    return { ...rest, extras };
}

// One labeled number input for a single component ("base" or "extra") of
// an item -- shared by both components below since they behave
// identically, just against a different key and default.
function myplMakeComponentField(item, component, labelText) {
    const wrap = document.createElement('div');
    wrap.className = 'flex flex-col shrink-0';
    wrap.style.width = '128px';

    const label = document.createElement('span');
    label.className = 'text-[9px] mb-0.5 truncate';
    label.style.color = 'var(--text-muted);';
    label.title = labelText;
    label.textContent = labelText;
    wrap.appendChild(label);

    const input = document.createElement('input');
    input.type = 'number';
    input.value = myplEffective(item.id, component);
    input.dir = 'ltr';
    input.className = 'auth-input en';
    input.style.cssText = 'padding:.35rem .5rem;font-size:.76rem;width:100%;';
    input.addEventListener('input', () => myplCommit(item.id, component, input.value));
    wrap.appendChild(input);

    return wrap;
}

function renderMyPriceList() {
    const list = document.getElementById('mypl-list');
    if (!list) return;
    const query = (document.getElementById('mypl-search').value || '').trim();
    list.innerHTML = '';

    priceCatalogWithCustom().forEach(group => {
        const matches = group.items.filter(item => !query || item.label.includes(query));
        if (!matches.length) return;

        // Custom items (yours to add) and پinned items (e.g. "هزینه‌های
        // رایج") aren't part of the official tariff -- shown first
        // (custom always leads, guaranteed by priceCatalogWithCustom()'s
        // own order; pinned next, guaranteed by array order -- see
        // price-catalog.js) in a visibly different amber box so they read
        // as "yours", not one more row of the government sheet below them.
        const header = document.createElement('div');
        header.className = 'text-[11px] font-black px-1 pt-2 pb-1 sticky top-0 flex items-center gap-1.5';
        header.style.cssText = (group.pinned || group.custom)
            ? 'color:#fbbf24;background:var(--panel-bg);'
            : 'color:var(--accent);background:var(--panel-bg);';
        header.innerHTML = (group.pinned || group.custom)
            ? `⭐ ${escapeHtml(group.category)}`
            : escapeHtml(group.category);
        list.appendChild(header);

        matches.forEach(item => {
            const row = document.createElement('div');
            row.className = 'flex items-center gap-2 p-2 rounded-lg flex-wrap';
            row.dataset.myplItem = item.id;

            if (group.custom) {
                // A custom item has no "official default" to diff against
                // or reset to -- it's saved live (its own immediate PATCH,
                // see saveCustomPriceItem()), not part of the
                // draft/"ذخیرهٔ نرخنامه" flow the rows below use. Shown
                // read-only here with edit/delete instead of live inputs
                // + reset.
                row.style.cssText = 'background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.35);';
                const priceTxt = item.base_unit
                    ? `${item.base.toLocaleString()} تومان (هر ${escapeHtml(item.base_unit)})`
                    : `${item.base.toLocaleString()} تومان`;
                const extraTxt = (item.extras || [])
                    .map(ex => ` + ${ex.price.toLocaleString()} تومان (${escapeHtml(ex.unit || '')})`)
                    .join('');
                const info = document.createElement('div');
                info.className = 'flex-1 min-w-0';
                info.style.minWidth = '160px';
                info.innerHTML = `<div class="text-xs font-bold truncate" style="color:var(--text-main);" title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</div>
                    <div class="text-[10px] mt-0.5" style="color:var(--text-muted);">${priceTxt}${extraTxt}</div>`;
                row.appendChild(info);

                const editBtn = document.createElement('button');
                editBtn.type = 'button';
                editBtn.title = 'ویرایش';
                editBtn.className = 'text-xs font-bold px-2 py-2 rounded-lg shrink-0 transition';
                editBtn.style.cssText = 'background:var(--panel-bg);color:var(--text-muted);border:1px solid var(--border-subtle);';
                editBtn.textContent = '✎';
                editBtn.addEventListener('click', () => openEditCustomPriceItemModal(item.id));
                row.appendChild(editBtn);

                const deleteBtn = document.createElement('button');
                deleteBtn.type = 'button';
                deleteBtn.title = 'حذف';
                deleteBtn.className = 'text-xs font-bold px-2 py-2 rounded-lg shrink-0 transition';
                deleteBtn.style.cssText = 'background:var(--panel-bg);color:#f87171;border:1px solid var(--border-subtle);';
                deleteBtn.textContent = '🗑';
                deleteBtn.addEventListener('click', () => deleteCustomPriceItem(item.id));
                row.appendChild(deleteBtn);

                list.appendChild(row);
                return;
            }

            const dirty = !!myPriceListDraft[item.id];
            row.style.cssText = group.pinned
                ? `background:rgba(251,191,36,.08);border:1px solid ${dirty ? 'var(--accent)' : 'rgba(251,191,36,.35)'};`
                : `background:var(--bg-main);border:1px solid ${dirty ? 'var(--accent)' : 'var(--border-subtle)'};`;

            const info = document.createElement('div');
            info.className = 'flex-1 min-w-0';
            info.style.minWidth = '160px';
            info.innerHTML = `<div class="text-xs font-bold truncate" style="color:var(--text-main);" title="${escapeHtml(item.label)}">${escapeHtml(item.label)}${item.addition ? ' <span class="font-normal" style="color:var(--text-muted);">(افزوده)</span>' : ''}</div>`;
            row.appendChild(info);

            row.appendChild(myplMakeComponentField(item, 'base', item.baseUnit ? `قیمت هر ${item.baseUnit}` : 'قیمت پایه'));
            if (item.extra !== null) {
                row.appendChild(myplMakeComponentField(item, 'extra', `افزوده به ازای ${item.unit}`));
            }

            const resetBtn = document.createElement('button');
            resetBtn.type = 'button';
            resetBtn.title = 'بازگشت به نرخ پیش‌فرض رسمی';
            resetBtn.className = 'text-xs font-bold px-2 py-2 rounded-lg shrink-0 transition';
            resetBtn.style.cssText = 'background:var(--panel-bg);color:var(--text-muted);border:1px solid var(--border-subtle);';
            resetBtn.textContent = '↺';
            const atDefault = myplEffective(item.id, 'base') === item.base
                && (item.extra === null || myplEffective(item.id, 'extra') === item.extra);
            resetBtn.disabled = atDefault;
            resetBtn.addEventListener('click', () => {
                myplCommit(item.id, 'base', item.base);
                if (item.extra !== null) myplCommit(item.id, 'extra', item.extra);
                renderMyPriceList();
            });
            row.appendChild(resetBtn);

            list.appendChild(row);
        });
    });

    if (!list.children.length) {
        const empty = document.createElement('div');
        empty.className = 'text-[11px] text-center py-6';
        empty.style.color = 'var(--text-muted)';
        empty.textContent = 'موردی یافت نشد.';
        list.appendChild(empty);
    }
}

function myplCommit(itemId, component, rawValue) {
    const price = parseInt(rawValue, 10);
    const savedVal = (myPriceListServer[itemId] && myPriceListServer[itemId][component] !== undefined)
        ? myPriceListServer[itemId][component]
        : PRICE_CATALOG_BY_ID[itemId][component];
    if (!Number.isFinite(price) || price === savedVal) {
        if (myPriceListDraft[itemId]) {
            delete myPriceListDraft[itemId][component];
            if (!Object.keys(myPriceListDraft[itemId]).length) delete myPriceListDraft[itemId];
        }
    } else {
        myPriceListDraft[itemId] = myPriceListDraft[itemId] || {};
        myPriceListDraft[itemId][component] = price;
    }
    const row = document.querySelector(`[data-mypl-item="${itemId}"]`);
    if (row) row.style.borderColor = myPriceListDraft[itemId] ? 'var(--accent)' : 'var(--border-subtle)';
}

function resetAllMyPriceListDrafts() {
    myPriceListDraft = {};
    renderMyPriceList();
}

// ── مورد شخصی (custom نرخنامه item) ──────────────────────────────────────
// Add/edit/delete, each saved immediately (own PATCH, full replace) rather
// than batched into the official-catalog draft/"ذخیرهٔ نرخنامه" flow above
// -- see the var/function comments near CUSTOM_PRICE_ITEM_ID_PREFIX.

function openAddCustomPriceItemModal() {
    if (!currentUserSession) { openAuthModal(); return; }
    editCustomPriceItemId = null;
    document.getElementById('cpi-modal-title').textContent = '+ مورد شخصی جدید';
    document.getElementById('cpi-label').value = '';
    document.getElementById('cpi-base').value = '';
    document.getElementById('cpi-base-unit').value = '';
    renderCustomPriceItemExtraRows([]);
    document.getElementById('cpi-error').classList.add('hidden');
    document.getElementById('customPriceItemModal').classList.remove('hidden');
}

function openEditCustomPriceItemModal(itemId) {
    const item = myPriceListCustomItems.find(i => i.id === itemId);
    if (!item) return;
    editCustomPriceItemId = itemId;
    document.getElementById('cpi-modal-title').textContent = '✎ ویرایش مورد شخصی';
    document.getElementById('cpi-label').value = item.label;
    document.getElementById('cpi-base').value = item.base;
    document.getElementById('cpi-base-unit').value = item.base_unit || '';
    renderCustomPriceItemExtraRows(item.extras || []);
    document.getElementById('cpi-error').classList.add('hidden');
    document.getElementById('customPriceItemModal').classList.remove('hidden');
}

function closeCustomPriceItemModal() {
    document.getElementById('customPriceItemModal').classList.add('hidden');
    editCustomPriceItemId = null;
}

// One افزوده row's markup -- price + unit + a remove button that just
// deletes its own row element directly, no index bookkeeping needed
// (readCustomPriceItemExtraRows() below reads whatever rows are actually
// still in the DOM at save time, in order).
function cpiExtraRowHtml(price, unit) {
    const priceVal = (price === '' || price === null || price === undefined) ? '' : price;
    return `<div class="cpi-extra-row flex items-center gap-2">
        <input type="number" class="auth-input en cpi-extra-price" dir="ltr" min="0" placeholder="قیمت (تومان)" value="${escapeHtml(String(priceVal))}" style="flex:1;">
        <input type="text" class="auth-input cpi-extra-unit" placeholder="واحد (مثلاً هر صفحه)" value="${escapeHtml(unit || '')}" style="flex:1;">
        <button type="button" onclick="this.closest('.cpi-extra-row').remove()" class="shrink-0 font-black px-2" style="color:#f87171;background:none;border:none;cursor:pointer;" title="حذف این افزوده">✕</button>
    </div>`;
}

function addCustomPriceItemExtraRow(price = '', unit = '') {
    document.getElementById('cpi-extras-list').insertAdjacentHTML('beforeend', cpiExtraRowHtml(price, unit));
}

// Seeds the list from an existing item's extras -- always at least one
// (empty) row so there's somewhere to type immediately, matching how the
// base-price fields are always visible rather than needing a "+" first.
function renderCustomPriceItemExtraRows(extras) {
    const list = document.getElementById('cpi-extras-list');
    list.innerHTML = '';
    const seed = (extras && extras.length) ? extras : [{ price: '', unit: '' }];
    seed.forEach(ex => addCustomPriceItemExtraRow(ex.price, ex.unit));
}

// Reads whatever افزوده rows are currently in the modal into
// [{price, unit}], skipping any row left completely blank (same
// "optional, empty means none" convention the single-افزوده version
// had). Returns {extras: null, error: '...'} on the first row with a
// price that doesn't parse, so saveCustomPriceItem() can show one clear
// message instead of silently dropping a mistyped row.
function readCustomPriceItemExtraRows() {
    const rows = document.querySelectorAll('#cpi-extras-list .cpi-extra-row');
    const extras = [];
    for (const row of rows) {
        const priceRaw = row.querySelector('.cpi-extra-price').value.trim();
        const unitRaw = row.querySelector('.cpi-extra-unit').value.trim();
        if (!priceRaw && !unitRaw) continue;
        const price = parseInt(priceRaw, 10);
        if (!Number.isFinite(price) || price < 0) {
            return { extras: null, error: 'قیمت هر افزوده را به‌صورت عدد معتبر وارد کنید، یا کل ردیف را با ✕ حذف کنید.' };
        }
        extras.push({ price, unit: unitRaw || null });
    }
    return { extras, error: null };
}

async function saveCustomPriceItem() {
    const errorEl = document.getElementById('cpi-error');
    errorEl.classList.add('hidden');

    const label = document.getElementById('cpi-label').value.trim();
    const base = parseInt(document.getElementById('cpi-base').value, 10);
    const baseUnit = document.getElementById('cpi-base-unit').value.trim();

    if (!label) { errorEl.textContent = 'عنوان مورد را وارد کنید.'; errorEl.classList.remove('hidden'); return; }
    if (!Number.isFinite(base) || base < 0) { errorEl.textContent = 'قیمت پایه را به‌صورت عدد معتبر وارد کنید.'; errorEl.classList.remove('hidden'); return; }

    const { extras, error } = readCustomPriceItemExtraRows();
    if (error) { errorEl.textContent = error; errorEl.classList.remove('hidden'); return; }

    const item = {
        id: editCustomPriceItemId || (CUSTOM_PRICE_ITEM_ID_PREFIX + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)),
        label, base,
        base_unit: baseUnit || null,
        extras,
    };

    const nextItems = editCustomPriceItemId
        ? myPriceListCustomItems.map(i => i.id === editCustomPriceItemId ? item : i)
        : [...myPriceListCustomItems, item];

    await persistCustomPriceItems(nextItems, '✅ مورد شخصی ذخیره شد.');
    closeCustomPriceItemModal();
}

async function deleteCustomPriceItem(itemId) {
    if (!confirm('این مورد شخصی حذف شود؟ ردیف‌های فاکتوری که قبلاً از آن استفاده شده‌اند بدون تغییر می‌مانند.')) return;
    const nextItems = myPriceListCustomItems.filter(i => i.id !== itemId);
    await persistCustomPriceItems(nextItems, 'مورد شخصی حذف شد.');
}

async function persistCustomPriceItems(nextItems, successMessage) {
    const token = getToken();
    try {
        const res = await fetch(`${CORE}/users/me/preferences`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ custom_price_items: nextItems })
        });
        const p = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(p.detail || 'خطای سرور');
        myPriceListCustomItems = p.custom_price_items || [];
        injectCustomPriceItemsIntoCatalog();
        renderMyPriceList();
        showToast(successMessage);
    } catch (e) {
        showToast(`❌ ذخیره ناموفق بود: ${e.message || 'خطای نامشخص'}`);
    }
}

// Bulk inflation adjustment: bump every catalog item's *current* effective
// price (whether that's still the official default or an already-saved
// override) by a percentage, all at once. Reuses myplCommit() per
// component so it gets the exact same draft/dirty-marking/reset-to-default
// behavior as a manual edit -- this is just many manual edits done at
// once, still nothing but a draft until "ذخیرهٔ نرخنامه" is pressed.
function openMyplBulkIncreaseModal() {
    document.getElementById('mypl-bulk-increase-pct').value = '';
    document.getElementById('myplBulkIncreaseModal').classList.remove('hidden');
    document.getElementById('mypl-bulk-increase-pct').focus();
}

function closeMyplBulkIncreaseModal() {
    document.getElementById('myplBulkIncreaseModal').classList.add('hidden');
}

function applyMyplBulkIncrease() {
    const pct = parseFloat(document.getElementById('mypl-bulk-increase-pct').value);
    if (!Number.isFinite(pct) || pct === 0) {
        showToast('یک درصد معتبر و غیرصفر وارد کنید.');
        return;
    }
    const factor = 1 + pct / 100;
    // Official catalog only, deliberately -- myplCommit() works in terms
    // of a draft override against an official default, which custom items
    // don't have (see saveCustomPriceItem(), which edits a custom item's
    // own live base/extra directly instead). Bulk-increasing custom items
    // too would need its own, different code path; left for later.
    PRICE_CATALOG.forEach(group => {
        group.items.forEach(item => {
            const newBase = Math.max(0, Math.round(myplEffective(item.id, 'base') * factor));
            myplCommit(item.id, 'base', newBase);
            if (item.extra !== null) {
                const newExtra = Math.max(0, Math.round(myplEffective(item.id, 'extra') * factor));
                myplCommit(item.id, 'extra', newExtra);
            }
        });
    });
    closeMyplBulkIncreaseModal();
    renderMyPriceList();
    showToast(`قیمت‌ها ${pct > 0 ? '📈 افزایش' : '📉 کاهش'} یافت — برای ثبت نهایی «ذخیرهٔ نرخنامه» را بزنید.`);
}

async function saveMyPriceList() {
    if (!currentUserSession) return;
    const btn = document.getElementById('mypl-save-btn');
    const status = document.getElementById('mypl-save-status');
    status.classList.remove('hidden');

    if (!Object.keys(myPriceListDraft).length) {
        status.style.color = '#f87171';
        status.textContent = 'تغییری برای ذخیره وجود ندارد.';
        return;
    }

    btn.disabled = true;
    status.style.color = 'var(--text-muted)';
    status.textContent = 'در حال ذخیره...';

    const token = getToken();
    try {
        const res = await fetch(`${CORE}/users/me/preferences`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ price_list: myPriceListDraft })
        });
        const p = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(p.detail || 'خطای سرور');
        myPriceListServer = p.price_list || {};
        myPriceListDraft = {};
        status.style.color = 'var(--accent)';
        status.textContent = '✅ نرخنامه ذخیره شد.';
        renderMyPriceList();
    } catch (e) {
        status.style.color = '#f87171';
        status.textContent = `❌ ذخیره ناموفق بود: ${e.message || 'خطای نامشخص'}`;
    } finally {
        btn.disabled = false;
    }
}

// Ready-to-print A3 handout of the whole نرخنامه (every category, in the
// same ردیف/فهرست/قیمت layout as the official tariff sheet this catalog
// was transcribed from) -- current effective prices only (unsaved drafts
// included, same "live" convention myplEffective() already uses
// elsewhere), so what prints always matches what's actually quoted right
// now. Opened as a separate window/tab rather than an in-page @media
// print block: this needs its own A3-landscape @page size and its own
// two-column flow, independent of (and much denser than) the main app's
// own screen layout -- keeping it fully separate avoids the main
// stylesheet's screen rules ever leaking into what gets printed.
function printMyPriceList() {
    const officeName = (currentUserSession && (currentUserSession.office || currentUserSession.username || currentUserSession.email)) || '';
    const todayFa = new Date().toLocaleDateString('fa-IR');

    const priceCell = (item) => {
        // Official items use baseUnit (price-catalog.js's own authored
        // shape); custom items use base_unit (CustomPriceItem's shape,
        // matched to what DeepT-Core stores) -- this renders both kinds
        // from the same combined list (see priceCatalogWithCustom()).
        const base = myplEffective(item.id, 'base').toLocaleString();
        const baseUnit = item.baseUnit || item.base_unit;
        const baseUnitTxt = baseUnit ? ` (هر ${escapeHtml(baseUnit)})` : '';
        let txt = `${base}${baseUnitTxt}`;
        myplEffectiveExtras(item.id).forEach(ex => {
            txt += ` + ${ex.price.toLocaleString()} ${escapeHtml(ex.unit || '')}`;
        });
        return txt;
    };

    // One CONTINUOUS table for the whole catalog -- category headers are
    // just another row (colspan, distinct style) inside the same <tbody>,
    // not a separate <table> per category. This is deliberate: a separate
    // break-inside:avoid table per category treats that whole category as
    // one unbreakable block, so a category that doesn't quite fit in the
    // column space left wastes it all rather than partially filling it --
    // with 26 categories of very uneven size, that dead space was the main
    // reason this overflowed onto 4 pages instead of 2. A single table
    // lets the browser's column/page breaking flow row-by-row instead,
    // packing tightly the way the original tariff sheet itself does
    // (a category routinely continues right across a column boundary).
    const rowsHtml = priceCatalogWithCustom().map(group => {
        // Pinned items (هزینه‌های رایج) and custom items (یک translator's
        // own additions) aren't real rows of the official tariff sheet --
        // their ids are just internal bookkeeping (pinned: 224+, continuing
        // past the sheet's own last row "223"; custom: the
        // CUSTOM_PRICE_ITEM_ID_PREFIX-prefixed id). Printing them would
        // misleadingly suggest they're official numbered items, so this
        // column stays blank for both categories.
        const itemRows = group.items.map(item => `
            <tr>
                <td class="col-id">${(group.pinned || group.custom) ? '' : escapeHtml(item.id)}</td>
                <td class="col-label">${escapeHtml(item.label)}</td>
                <td class="col-price en" dir="ltr">${priceCell(item)}</td>
            </tr>`).join('');
        return `<tr class="cat-row"><td colspan="3" class="cat-title">${escapeHtml(group.category)}</td></tr>${itemRows}`;
    }).join('');

    const printWin = window.open('', '_blank');
    if (!printWin) { showToast('⚠️ مرورگر بازشدن پنجرهٔ چاپ را مسدود کرد. لطفاً اجازه دهید و دوباره تلاش کنید.'); return; }

    printWin.document.write(`<!DOCTYPE html>
<html dir="rtl" lang="fa">
<head>
<meta charset="UTF-8">
<title>نرخنامه من</title>
<style>
    @page { size: A3 landscape; margin: 7mm; }
    * { box-sizing: border-box; }
    body { font-family: Tahoma, 'Vazirmatn', sans-serif; direction: rtl; margin: 0; color: #111; }
    header { text-align: center; margin-bottom: 3mm; }
    header h1 { font-size: 13px; margin: 0 0 1mm; }
    header .meta { font-size: 8px; color: #444; }
    .cols { column-count: 3; column-gap: 5mm; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    tr.cat-row { break-after: avoid; break-inside: avoid; }
    tr { break-inside: avoid; }
    th, td { border: 0.5px solid #999; padding: .5mm 1mm; font-size: 7.5px; line-height: 1.25; text-align: right; vertical-align: top; overflow-wrap: break-word; }
    .cat-title { background: #e5e5e5; font-weight: bold; text-align: center; font-size: 7.5px; padding: .7mm 1mm; }
    .col-id { width: 4%; text-align: center; padding-left: .5mm; padding-right: .5mm; }
    .col-label { width: 65%; }
    .col-price { width: 31%; text-align: left; }
    @media print { .no-print { display: none !important; } }
</style>
</head>
<body>
    <div class="no-print" style="text-align:center;padding:10px;">
        <button onclick="window.print()" style="font-family:Tahoma,sans-serif;padding:8px 16px;font-size:13px;cursor:pointer;">🖨️ چاپ / ذخیره PDF</button>
    </div>
    <header>
        <h1>فهرست اسناد و حق‌الترجمه ترجمه رسمی — نرخنامه من</h1>
        <div class="meta">${officeName ? escapeHtml(officeName) + ' — ' : ''}تاریخ تهیه: ${todayFa}</div>
    </header>
    <div class="cols"><table><tbody>${rowsHtml}</tbody></table></div>
</body>
</html>`);
    printWin.document.close();
    printWin.onload = () => { printWin.focus(); printWin.print(); };
}

// ═══════════════════════════════════════════════════════════
// WALLET
// ═══════════════════════════════════════════════════════════
/* ============ SECTION: WALLET, PAYMENT & SUPPORT ============
   Shaparak gateway redirect + wallet balance refresh + support tickets. ============ */
const MIN_TOPUP_TOMAN = 25000;

async function triggerShaparakPayment(amountOverride) {
    if (!currentUserSession) { openAuthModal(); return; }
    let amount = amountOverride;
    if (!Number.isFinite(amount)) {
        // Called with no override (e.g. the workspace wallet panel's own
        // button) -- read its paymentAmountInput directly. The home
        // dashboard's shortcut always passes its own homePaymentAmountInput
        // value as amountOverride instead, since both inputs can exist in
        // the DOM at once and share no id.
        const amountEl = document.getElementById('paymentAmountInput');
        if (!amountEl) { openWorkspaceDashboard(); return; }
        amount = parseInt(amountEl.value, 10);
    }
    if (!amount || amount < MIN_TOPUP_TOMAN) {
        showToast(`❌ حداقل مبلغ شارژ ${MIN_TOPUP_TOMAN.toLocaleString()} تومان است.`);
        return;
    }
    const token = getToken();
    if (!token) { openAuthModal(); return; }
    try {
        const res = await fetch(`${CORE}/wallet/topup/initiate`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ amount_toman: amount })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای درگاه پرداخت');
        window.location.href = data.payment_url;
    } catch (e) {
        showToast('❌ خطا در اتصال به درگاه پرداخت: ' + e.message);
    }
}

// Card-to-card (Cartbecart, see DeepT-Core's cardtocard.py): the user
// transfers an exact amount to the office's card from their own banking app;
// the wallet is credited once the bank's SMS is matched. Same amount field
// as the gateway; Cartbecart's own page shows the card and the exact amount.
async function triggerCardToCardPayment(amountOverride) {
    if (!currentUserSession) { openAuthModal(); return; }
    let amount = amountOverride;
    if (!Number.isFinite(amount)) {
        const amountEl = document.getElementById('paymentAmountInput');
        if (!amountEl) { openWorkspaceDashboard(); return; }
        amount = parseInt(amountEl.value, 10);
    }
    if (!amount || amount < MIN_TOPUP_TOMAN) {
        showToast(`❌ حداقل مبلغ شارژ ${MIN_TOPUP_TOMAN.toLocaleString()} تومان است.`);
        return;
    }
    const token = getToken();
    if (!token) { openAuthModal(); return; }
    try {
        const res = await fetch(`${CORE}/wallet/topup/card/initiate`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ amount_toman: amount })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای پرداخت کارت‌به‌کارت');
        window.location.href = data.payment_url;
    } catch (e) {
        showToast('❌ ' + e.message);
    }
}

// After card-to-card, the bank's SMS can take a while to be matched (and
// a transfer that doesn't match exactly waits for the office to approve it
// by hand) -- keep checking while the page is open, then tell the user.
async function pollCardTopup(requestId, startedAt = Date.now()) {
    const token = getToken();
    if (!token) return;
    try {
        const res = await fetch(`${CORE}/wallet/topup/card/status/${encodeURIComponent(requestId)}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
            const data = await res.json();
            if (data.status === 'paid') {
                showToast(`✅ کیف پول شما به مبلغ ${Number(data.amount_toman).toLocaleString()} تومان شارژ شد.`, 5000);
                refreshWalletBalanceDisplay();
                return;
            }
            if (data.status === 'failed') {
                showToast('❌ واریز کارت‌به‌کارت تأیید نشد یا مهلت آن تمام شد.', 5000);
                return;
            }
            if (data.status === 'needs_review' && !pollCardTopup.reviewNoted) {
                pollCardTopup.reviewNoted = true;
                showToast('⏳ واریز شما دریافت شد و در حال بررسی است. پس از تأیید، کیف پول شارژ می‌شود.', 6000);
            }
        }
    } catch (e) { /* transient network error -- just try again */ }
    // Stop after 2 hours on this page; the server still credits the wallet
    // whenever Cartbecart confirms, and the balance shows on the next visit.
    if (Date.now() - startedAt < 2 * 60 * 60 * 1000) {
        setTimeout(() => pollCardTopup(requestId, startedAt), 15000);
    }
}

async function refreshWalletBalanceDisplay() {
    if (!currentUserSession) return;
    const token = localStorage.getItem('deept_token');
    const userId = localStorage.getItem('deept_user_id');
    try {
        const res = await fetch(`${CORE}/wallet/${userId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
            const data = await res.json();
            const formatted = data.balance_toman.toLocaleString();
            // All three copies (میز کار sidebar, header pill, صفحه نخست card)
            // show the same balance -- keep them in lockstep from one fetch.
            ['walletBalanceDisplay', 'headerWalletBalance', 'home-walletBalanceDisplay', 'upp-balance'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.textContent = formatted;
            });
        }
    } catch (e) { /* leave last-known display value on transient network failure */ }
}
async function submitSupportTicket() {
    const textEl = document.getElementById('supportTicketMsg');
    const text = textEl.value.trim();
    if (!text) return;
    const token = getToken();
    if (!token) { openAuthModal(); return; }
    try {
        const res = await fetch(`${CORE}/support/tickets`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: text })
        });
        if (res.ok) {
            textEl.value = '';
            showToast('📩 پیام شما ثبت شد.');
        } else {
            showToast('❌ ارسال تیکت ناموفق بود. دوباره تلاش کنید.');
        }
    } catch (e) {
        showToast('❌ ارسال تیکت ناموفق بود. اتصال خود را بررسی کنید.');
    }
}

// ═══════════════════════════════════════════════════════════
// WORKSPACE DASHBOARD
// ═══════════════════════════════════════════════════════════
/* ============ SECTION: VIEW NAVIGATION (workspace/clients/landing) ============ */
async function openWorkspaceDashboard(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    const hb = document.querySelector('.header-bar');
    if (hb) hb.classList.remove('hidden');
    // landingPage defaults to visible in the static HTML -- hide it here so
    // a refresh / deep link to an authenticated view doesn't leave the
    // landing header + content rendered underneath the dashboard.
    const lp = document.getElementById('landingPage');
    if (lp) lp.style.display = 'none';
    const dashboardEl = document.getElementById('workspaceDashboard');
    dashboardEl.classList.remove('hidden');
    dashboardEl.scrollTop = 0;
    document.getElementById('clientsWorkspace').classList.add('hidden');
    document.getElementById('adminDashboard').classList.add('hidden');
    document.getElementById('clientProfilePage').classList.add('hidden');
    document.getElementById('workSchedulePage').classList.add('hidden');
    document.getElementById('settingsPage').classList.add('hidden');
    document.getElementById('accountSettingsPage').classList.add('hidden');
    document.getElementById('docSamplesPage').classList.add('hidden');
    document.getElementById('myPriceListPage').classList.add('hidden');
    document.getElementById('homePanelsPage').classList.add('hidden');
    document.getElementById('dateConverterPage').classList.add('hidden');
    document.getElementById('hrPage').classList.add('hidden');

    // Reserve exactly as much top space as the header actually needs,
    // measured live -- more reliable than a fixed padding guess, since it
    // stays correct even if the header's real height ever changes.
    const headerEl = document.querySelector('.header-bar');
    if (headerEl) {
        dashboardEl.style.paddingTop = (headerEl.offsetHeight + 16) + 'px';
    }

    document.body.style.overflow = 'hidden';
    await renderDashboardActiveProjects();
    refreshWalletBalanceDisplay();
    if (pushHistory) navigateTo('/dashboard');
}

// Separate top-level section from the translation-projects dashboard above --
// kept in sync through shared data only: clients come from confirmed
// passport_session identities, and a client's job history is read straight
// from translation_jobs via client_id, not duplicated anywhere.
async function openClientsWorkspace(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    const hb = document.querySelector('.header-bar');
    if (hb) hb.classList.remove('hidden');
    // Same fix as openWorkspaceDashboard() above.
    const lp = document.getElementById('landingPage');
    if (lp) lp.style.display = 'none';
    const el = document.getElementById('clientsWorkspace');
    el.classList.remove('hidden');
    el.scrollTop = 0;
    document.getElementById('workspaceDashboard').classList.add('hidden');
    document.getElementById('adminDashboard').classList.add('hidden');
    document.getElementById('clientProfilePage').classList.add('hidden');
    document.getElementById('workSchedulePage').classList.add('hidden');
    document.getElementById('settingsPage').classList.add('hidden');
    document.getElementById('accountSettingsPage').classList.add('hidden');
    document.getElementById('docSamplesPage').classList.add('hidden');
    document.getElementById('myPriceListPage').classList.add('hidden');
    document.getElementById('homePanelsPage').classList.add('hidden');
    document.getElementById('dateConverterPage').classList.add('hidden');
    document.getElementById('hrPage').classList.add('hidden');

    const headerEl = document.querySelector('.header-bar');
    if (headerEl) {
        el.style.paddingTop = (headerEl.offsetHeight + 16) + 'px';
    }

    document.body.style.overflow = 'hidden';
    renderDashboardClients('', true);
    if (pushHistory) navigateTo('/clients');
}

function closeClientsWorkspace(pushHistory = true) {
    document.getElementById('clientsWorkspace').classList.add('hidden');
    document.body.style.overflow = 'auto';
    showLandingView();
    if (pushHistory) navigateTo('/');
}

function showLandingView() {
    closeHrDialogs();
    const lp = document.getElementById('landingPage');
    if (lp) lp.style.display = '';
    const hb = document.querySelector('.header-bar');
    if (hb) hb.classList.add('hidden');
    const wd = document.getElementById('workspaceDashboard');
    if (wd) wd.classList.add('hidden');
    const ad = document.getElementById('adminDashboard');
    if (ad) ad.classList.add('hidden');
    const cw = document.getElementById('clientsWorkspace');
    if (cw) cw.classList.add('hidden');
    const pp = document.getElementById('clientProfilePage');
    if (pp) pp.classList.add('hidden');
    const sp = document.getElementById('workSchedulePage');
    if (sp) sp.classList.add('hidden');
    const st = document.getElementById('settingsPage');
    if (st) st.classList.add('hidden');
    const ast = document.getElementById('accountSettingsPage');
    if (ast) ast.classList.add('hidden');
    const dsp = document.getElementById('docSamplesPage');
    if (dsp) dsp.classList.add('hidden');
    const pl = document.getElementById('myPriceListPage');
    if (pl) pl.classList.add('hidden');
    const hp = document.getElementById('homePanelsPage');
    if (hp) hp.classList.add('hidden');
    const dc = document.getElementById('dateConverterPage');
    if (dc) dc.classList.add('hidden');
    const hrp = document.getElementById('hrPage');
    if (hrp) hrp.classList.add('hidden');
    document.body.style.overflow = 'auto';
}

// صفحه نخست -- a round-corner grid of feature panels (میز کار, مشتریان,
// برنامه کاری, نرخنامه, تنظیمات, + admin/HR for those accounts), distinct
// from میز کار itself: a logged-in user's actual "home base" rather than
// one more workspace tool. Lives at its own /home route so '/' keeps
// defaulting straight to میز کار (applyRouteForPath's existing behavior).
function openHomePanels(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    showFullView('homePanelsPage');
    if (pushHistory) navigateTo('/home');
}

// تبدیل تاریخ -- opened from its own card on صفحه نخست as a separate
// module (same converter as the public landing page's #tool section, see
// convertDate()/copyFmt() -- "h-" id prefix there).
function openDateConverterPage(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    showFullView('dateConverterPage');
    if (pushHistory) navigateTo('/home/date-converter');
}

function closeDateConverterPage() {
    document.getElementById('dateConverterPage').classList.add('hidden');
    document.body.style.overflow = 'auto';
    openHomePanels(false);
}

// ── امور مالی دفتر (office financial affairs) -- operating expenses ────────
// See DeepT-Core's office_finance.py. Money going OUT of the office
// (rent/salary/utilities/software/other) -- the one kind of money nothing
// else in the app tracks (invoices/wallet only cover money FROM clients).
const OFFICE_EXPENSE_CATEGORY_FA = {
    rent: 'اجاره', salary: 'حقوق و دستمزد', utilities: 'قبوض',
    software: 'نرم‌افزار', other: 'سایر',
};

// امور مالی دفتر can be PIN-gated (see DeepT-Core's office_finance.py) --
// HR staff clock in/out under the SAME logged-in browser session as the
// office owner, so the normal login alone can't keep them out of just
// this one section. Cached in sessionStorage (not localStorage) so a
// fresh tab/window asks again, but the owner isn't re-prompted on every
// navigation within one working session.
const FINANCE_PIN_STORAGE_KEY = 'deept_finance_pin';

function _officeFinanceHeaders(extra = {}) {
    const headers = { 'Authorization': `Bearer ${getToken()}`, ...extra };
    const pin = sessionStorage.getItem(FINANCE_PIN_STORAGE_KEY);
    if (pin) headers['X-Finance-Pin'] = pin;
    return headers;
}

// Gates ONLY مالی's own form/summary/list -- عملکرد and فاکتورها show their
// own data regardless of this lock (see of-content's own comment in
// index.html for why: neither carries money the PIN is meant to protect).
function _showOfficeFinanceLockScreen() {
    document.getElementById('of-lock-screen').classList.remove('hidden');
    document.getElementById('of-financial-body').classList.add('hidden');
}

function _showOfficeFinanceContent() {
    document.getElementById('of-lock-screen').classList.add('hidden');
    document.getElementById('of-financial-body').classList.remove('hidden');
}

// ── ناهماهنگی‌های اطلاعات (DeepT-Core's data_health.py) ─────────────────
// One place that lists what an office otherwise only stumbles on: one
// person on several client records, broken national IDs, Sanam works that
// look like an unlinked hand-entered twin, and works that may have been
// invoiced twice. Each row leads to where it is fixed.
let dataHealth = null;
let dataHealthOpen = false;  // stays open while someone works through the list
const DATA_HEALTH_PREVIEW = 8;

async function loadDataHealth() {
    const box = document.getElementById('of-health');
    if (!box) return;
    if (!dataHealth) box.innerHTML = '<div class="workspace-panel p-4 text-[11px]" style="color:var(--text-muted);">🩺 در حال بررسی ناهماهنگی‌های اطلاعات…</div>';
    try {
        const res = await fetch(`${CORE}/data-health`, { headers: { Authorization: `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error();
        dataHealth = await res.json();
        renderDataHealth();
    } catch (e) {
        box.innerHTML = '';
    }
}

function _dhDate(iso) { return escapeHtml(formatIsoAsJalaliDisplay(String(iso || '').slice(0, 10)) || String(iso || '').slice(0, 10)); }
function _dhOpenBtn(clientId, label = 'باز کردن پرونده') {
    return clientId ? `<button type="button" data-dh-open="${escapeHtml(clientId)}" class="text-[11px] font-bold px-2.5 py-1 rounded-lg shrink-0" style="background:var(--bg-main);color:var(--accent);border:1px solid var(--border-subtle);">${label}</button>` : '';
}
function _dhRow(inner, actions) {
    return `<div class="flex items-center justify-between gap-2 flex-wrap p-2.5 rounded-lg text-xs" style="background:var(--bg-main);border:1px solid var(--border-subtle);"><span style="color:var(--text-main);min-width:0;flex:1;">${inner}</span><span class="flex items-center gap-2">${actions}</span></div>`;
}
function _dhClient(c) {
    return c ? `<b>${escapeHtml(c.name || '—')}</b> <span style="color:var(--text-muted);">· کد ملی: <span class="en">${escapeHtml(c.national_id || '—')}</span>${c.phone ? ` · <span class="en">${escapeHtml(c.phone)}</span>` : ''}</span>` : '—';
}

function renderDataHealth() {
    const box = document.getElementById('of-health');
    const d = dataHealth;
    if (!box || !d) return;
    const c = d.counts || {};
    const total = (c.duplicate_clients || 0) + (c.invalid_national_ids || 0) + (c.unlinked_twins || 0) + (c.double_billing || 0);
    if (!total) {
        box.innerHTML = '<div class="workspace-panel p-4 text-xs flex items-center justify-between gap-2" style="color:var(--text-main);"><span>✅ ناهماهنگی‌ای در اطلاعات مشتری‌ها و کارها پیدا نشد.</span><button type="button" data-dh-refresh class="text-[11px] font-bold" style="color:var(--accent);background:none;border:none;cursor:pointer;">بررسی دوباره</button></div>';
        return;
    }
    const section = (key, title, hint, rows) => {
        if (!c[key]) return '';
        const showAll = box.dataset['all' + key] === '1';
        const list = showAll ? rows : rows.slice(0, DATA_HEALTH_PREVIEW);
        const more = rows.length > DATA_HEALTH_PREVIEW && !showAll
            ? `<button type="button" data-dh-more="${key}" class="text-[11px] font-bold mt-1" style="color:var(--accent);background:none;border:none;cursor:pointer;">نمایش همه (${toPersianDigits(rows.length)})</button>` : '';
        const capped = c[key] > rows.length ? `<p class="text-[10px] mt-1" style="color:var(--text-muted);">${toPersianDigits(rows.length)} مورد از ${toPersianDigits(c[key])} نشان داده شده؛ بعد از رفع این‌ها، بقیه نمایش داده می‌شوند.</p>` : '';
        return `<div class="mt-4">
            <div class="text-xs font-black mb-1" style="color:var(--text-main);">${title} <span class="status-pill" style="color:#f59e0b;background:#f59e0b1f;">${toPersianDigits(c[key])}</span></div>
            <p class="text-[11px] mb-2" style="color:var(--text-muted);line-height:1.8;">${hint}</p>
            <div class="flex flex-col gap-1.5">${list.join('')}</div>${more}${capped}</div>`;
    };
    const dupRows = (d.duplicate_clients || []).map(g => {
        const keep = g.find(x => /^\d{10}$/.test(x.national_id || '')) || g[0];
        return _dhRow(g.map(_dhClient).join('<br>'), _dhOpenBtn(keep.id, 'باز کردن و ادغام'));
    });
    const idRows = (d.invalid_national_ids || []).map(x => _dhRow(`${_dhClient(x)} <span style="color:#f59e0b;">· ${escapeHtml(x.reason || '')}</span>`, _dhOpenBtn(x.id)));
    const pairText = (p, withInvoices) => {
        const inv = n => n != null ? ` · فاکتور ${toPersianDigits(n)}` : '';
        return `<b>${escapeHtml(p.manual.client?.name || p.sanam.client?.name || '—')}</b><br>
            <span style="color:var(--text-muted);">سنام:</span> ${escapeHtml(p.sanam.description || '—')} <span style="color:var(--text-muted);">(${_dhDate(p.sanam.date)}${withInvoices ? inv(p.sanam.invoice_number) : ''})</span><br>
            <span style="color:var(--text-muted);">دستی:</span> ${escapeHtml(p.manual.description || '—')} <span style="color:var(--text-muted);">(${_dhDate(p.manual.date)}${withInvoices || p.manual.invoiced ? inv(p.manual.invoice_number) : ''})</span>
            ${p.same_client ? '' : '<br><span style="color:#f59e0b;">در دو پروندهٔ جدا؛ اول پرونده‌ها را ادغام کنید.</span>'}`;
    };
    const twinRows = (d.unlinked_twins || []).map(p => _dhRow(pairText(p, false),
        (p.same_client ? `<button type="button" data-dh-link="${escapeHtml(p.sanam.id)}" data-dh-job="${escapeHtml(p.manual.id)}" class="text-[11px] font-black px-2.5 py-1 rounded-lg" style="background:var(--accent);color:var(--btn-text-on-accent);">🔗 وصل کن</button>` : '')
        + _dhOpenBtn(p.manual.client?.id)));
    const dblRows = (d.double_billing || []).map(p => _dhRow(pairText(p, true), _dhOpenBtn(p.manual.client?.id)));
    box.innerHTML = `
      <details class="workspace-panel p-4" ${dataHealthOpen ? 'open' : ''} ontoggle="dataHealthOpen = this.open" style="border:1px solid #f59e0b66;">
        <summary class="text-sm font-black cursor-pointer flex items-center justify-between gap-2 flex-wrap" style="color:var(--text-main);">
          <span>🩺 ناهماهنگی‌های اطلاعات: ${toPersianDigits(total)} مورد</span>
          <span class="text-[11px] font-bold" style="color:var(--text-muted);">${[
              c.duplicate_clients ? `${toPersianDigits(c.duplicate_clients)} مشتری تکراری` : '',
              c.invalid_national_ids ? `${toPersianDigits(c.invalid_national_ids)} کد ملی نامعتبر` : '',
              c.unlinked_twins ? `${toPersianDigits(c.unlinked_twins)} کار سنامِ وصل‌نشده` : '',
              c.double_billing ? `${toPersianDigits(c.double_billing)} فاکتور احتمالاً تکراری` : ''].filter(Boolean).join(' · ')}</span>
        </summary>
        <p class="text-[11px] mt-2" style="color:var(--text-muted);line-height:1.8;">این‌ها هشدارند، نه حکم: هر مورد را نگاه کنید و اگر درست است رفعش کنید. چیزی خودکار تغییر نمی‌کند. <button type="button" data-dh-refresh style="color:var(--accent);background:none;border:none;cursor:pointer;font-weight:700;">بررسی دوباره</button></p>
        ${section('duplicate_clients', '👥 یک شخص در چند پرونده', 'این پرونده‌ها کد ملی، نام یا شمارهٔ همراه یکسان دارند. تا جدا باشند، کارهای سنام و دستی این شخص به هم وصل نمی‌شوند. پرونده را باز کنید و از بالای آن «ادغام» را بزنید.', dupRows)}
        ${section('invalid_national_ids', '🪪 کد ملی نامعتبر', 'کد ملی باید ۱۰ رقم باشد و رقم آخرش با بقیه بخواند. معمولاً از اکسل سنام (نام به‌جای کد ملی) یا اشتباه تایپی است. پرونده را باز کنید و کد ملی را اصلاح کنید یا با پروندهٔ درست ادغام کنید.', idRows)}
        ${section('unlinked_twins', '🔗 کار سنام که احتمالاً همان کار دستی است', 'شرح شبیه و تاریخ نزدیک (تا ۱۴ روز) دارند ولی به هم وصل نیستند، پس دو بار شمرده می‌شوند. اگر واقعاً یک مدرک‌اند، «وصل کن» را بزنید؛ وگرنه نادیده بگیرید.', twinRows)}
        ${section('double_billing', '🧾 احتمال دو بار فاکتور شدن', 'کار سنام جداگانه فاکتور شده و کار دستیِ شبیه به آن هم در فاکتور دیگری آمده. اگر یک مدرک‌اند، یکی از دو فاکتور را اصلاح کنید.', dblRows)}
      </details>`;
}

document.addEventListener('click', async e => {
    const openBtn = e.target.closest('[data-dh-open]');
    if (openBtn) { openClientProfile(openBtn.dataset.dhOpen); return; }
    if (e.target.closest('[data-dh-refresh]')) { e.preventDefault(); loadDataHealth(); return; }
    const more = e.target.closest('[data-dh-more]');
    if (more) { document.getElementById('of-health').dataset['all' + more.dataset.dhMore] = '1'; renderDataHealth(); return; }
    const link = e.target.closest('[data-dh-link]');
    if (link && !link.disabled) {
        link.disabled = true;
        try {
            await _sanamLinkRequest('POST', 'sanam-links', { sanam_document_id: link.dataset.dhLink, office_job_id: link.dataset.dhJob });
            showToast('✅ کار سنام به کار دستی وصل شد.');
            await loadDataHealth();
            if (!document.getElementById('of-tab-performance')?.classList.contains('hidden')) loadOfficeJobsStats();
        } catch (err) {
            showToast('❌ ' + err.message);
            link.disabled = false;
        }
    }
});

async function openOfficeFinancePage(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    showFullView('officeFinancePage');
    if (pushHistory) navigateTo('/home/office-finance');
    _initOfficeFinanceDatePickers();
    _resetOfficeExpenseForm();
    loadDataHealth();
    document.getElementById('of-pin-input').value = '';
    document.getElementById('of-unlock-status').classList.add('hidden');

    try {
        const res = await fetch(`${CORE}/office-finance/pin-status`, {
            headers: { 'Authorization': `Bearer ${getToken()}` }
        });
        const data = await res.json();
        if (data.configured && !sessionStorage.getItem(FINANCE_PIN_STORAGE_KEY)) {
            _showOfficeFinanceLockScreen();
            return;
        }
    } catch (e) {
        // Best-effort status check -- fall through and let loadOfficeExpenses
        // itself surface a 403 (re-locking) if something's actually wrong.
    }
    _showOfficeFinanceContent();
    loadOfficeExpenses();
    loadOfficeIncome();
}

async function unlockOfficeFinance() {
    const pin = document.getElementById('of-pin-input').value.trim();
    const statusEl = document.getElementById('of-unlock-status');
    if (!pin) { return; }
    const btn = document.getElementById('of-unlock-btn');
    const originalLabel = btn.textContent;
    btn.disabled = true; btn.textContent = 'در حال بررسی...';
    try {
        const res = await fetch(`${CORE}/office-finance/expenses/summary`, {
            headers: { 'Authorization': `Bearer ${getToken()}`, 'X-Finance-Pin': pin }
        });
        if (!res.ok) {
            // _check_finance_pin raises exactly 403 for a genuinely wrong
            // pin -- anything else (401 stale login, 404/500 from a
            // not-yet-deployed backend, a network error) is a different
            // problem entirely, and showing "wrong pin" for it would send
            // someone chasing the wrong fix. Surface the server's own
            // detail message instead of guessing.
            const data = await res.json().catch(() => ({}));
            throw new Error(data.detail || `خطای سرور (${res.status})`);
        }
        sessionStorage.setItem(FINANCE_PIN_STORAGE_KEY, pin);
        document.getElementById('of-pin-input').value = '';
        statusEl.classList.add('hidden');
        _showOfficeFinanceContent();
        loadOfficeExpenses();
        loadOfficeIncome();
    } catch (e) {
        statusEl.textContent = '❌ ' + (e.message || 'کد محرمانه نادرست است.');
        statusEl.classList.remove('hidden');
    } finally {
        btn.disabled = false; btn.textContent = originalLabel;
    }
}

function closeOfficeFinancePage() {
    document.getElementById('officeFinancePage').classList.add('hidden');
    document.body.style.overflow = 'auto';
    openHomePanels(false);
}

// Clicking ✏️ on a real (non-projected) row switches this one form into
// edit mode instead of opening a separate dialog -- simplest way to reuse
// the exact same validation/recurring-interval UI for both. Populated
// from the last-rendered rows cache (editOfficeExpense), not a refetch.
let _officeEditingExpenseId = null;
let _officeExpensesCache = [];

// ─── Shared "ماهانه / تاریخ دقیق" Shamsi date controls ────────────────
// Reuses the Jalali calendar widget already built for HR (hrDatePicker,
// selectJalaliDate, jalaliMonthBounds, ...) rather than new date-handling
// logic. Each of امور مالی دفتر's two independent range filters (expenses,
// income) defaults to a quick month+year picker -- most users think in
// terms of a working month -- with a "تاریخ دقیق" toggle for anyone who
// wants exact from/to dates instead. Both modes write into the SAME
// underlying hidden from/to input ids that loadOfficeExpenses/
// loadOfficeIncome already read, so those two functions need no changes.
const _officeRangeState = {};

function _initOfficeFinanceDatePickers() {
    const dateWrap = document.getElementById('of-date-wrap');
    if (!dateWrap.innerHTML) dateWrap.innerHTML = hrDatePicker('of-date', 'تاریخ');
    officeRangePicker('of-filter-range', 'of-filter-from', 'of-filter-to', loadOfficeExpenses);
    officeRangePicker('of-income-filter-range', 'of-income-filter-from', 'of-income-filter-to', loadOfficeIncome);
    officeRangePicker('oj-filter-range', 'oj-filter-from', 'oj-filter-to', loadOfficeJobsStats);
    officeRangePicker('of-invoices-filter-range', 'of-invoices-filter-from', 'of-invoices-filter-to', loadAllInvoices);
}

// ─── مالی / عملکرد / فاکتورها tabs ──────────────────────────────────────
function switchOfficeFinanceTab(tab) {
    document.getElementById('of-tab-financial').classList.toggle('hidden', tab !== 'financial');
    document.getElementById('of-tab-performance').classList.toggle('hidden', tab !== 'performance');
    document.getElementById('of-tab-invoices').classList.toggle('hidden', tab !== 'invoices');
    const setActive = (btnId, active) => {
        const el = document.getElementById(btnId);
        el.style.borderBottomColor = active ? 'var(--accent)' : 'transparent';
        el.style.color = active ? 'var(--accent)' : 'var(--text-muted)';
    };
    setActive('of-tab-btn-financial', tab === 'financial');
    setActive('of-tab-btn-performance', tab === 'performance');
    setActive('of-tab-btn-invoices', tab === 'invoices');
    if (tab === 'performance') loadOfficeJobsStats();
    if (tab === 'invoices') loadAllInvoices();
    // Chart.js sizes a canvas at creation time; a chart first built while its
    // tab was hidden stays stuck at 0x0, so force a resize once the tab is
    // actually visible again.
    if (tab === 'financial' && _officeExpensePieChart) _officeExpensePieChart.resize();
    if (tab === 'performance' && _officeJobPieChart) _officeJobPieChart.resize();
}

function officeRangePicker(containerId, fromId, toId, onChange) {
    if (_officeRangeState[containerId]) return; // already set up -- keep the user's current filter choice
    const current = hrCurrentMonth();
    _officeRangeState[containerId] = { mode: 'monthly', jy: current.y, jm: current.m, fromId, toId, onChange };
    _renderOfficeRange(containerId);
    _applyOfficeRangeMonth(containerId, false); // populate from/to only -- the caller fires the page's own initial load
}

function _renderOfficeRange(containerId) {
    const st = _officeRangeState[containerId];
    const tabBtn = (mode, label) => `<button type="button" onclick="_setOfficeRangeMode('${containerId}','${mode}')"
        class="text-[10px] font-bold" style="padding:2px 9px;border-radius:999px;border:1px solid var(--border-subtle);cursor:pointer;
            background:${st.mode === mode ? 'var(--accent)' : 'var(--bg-main)'};
            color:${st.mode === mode ? 'var(--btn-text-on-accent)' : 'var(--text-muted)'};">${label}</button>`;
    document.getElementById(containerId).innerHTML = `
        <div class="flex items-center gap-2 flex-wrap">
          <div class="flex items-center gap-1">${tabBtn('monthly', 'ماهانه')}${tabBtn('exact', 'تاریخ دقیق')}</div>
          <div id="${containerId}-body" class="flex items-center gap-2 flex-wrap"></div>
        </div>`;
    const body = document.getElementById(`${containerId}-body`);
    if (st.mode === 'monthly') {
        body.innerHTML = `
            <input type="hidden" id="${st.fromId}"><input type="hidden" id="${st.toId}">
            <select id="${containerId}-month" class="auth-input text-xs w-24 py-1.5">${hrMonthOptions()}</select>
            <input type="number" id="${containerId}-year" class="auth-input en text-xs w-20 py-1.5" dir="ltr" min="1300" max="1600" value="${st.jy}">`;
        document.getElementById(`${containerId}-month`).value = st.jm;
        document.getElementById(`${containerId}-month`).addEventListener('change', () => _onOfficeRangeMonthChange(containerId));
        document.getElementById(`${containerId}-year`).addEventListener('change', () => _onOfficeRangeMonthChange(containerId));
    } else {
        body.innerHTML = `${hrDatePicker(st.fromId, 'از')}<span class="text-xs" style="color:var(--text-muted);">تا</span>${hrDatePicker(st.toId, 'تا')}`;
        document.getElementById(st.fromId).addEventListener('change', st.onChange);
        document.getElementById(st.toId).addEventListener('change', st.onChange);
    }
}

function _setOfficeRangeMode(containerId, mode) {
    const st = _officeRangeState[containerId];
    if (st.mode === mode) return;
    const prevFrom = document.getElementById(st.fromId)?.value || '';
    const prevTo = document.getElementById(st.toId)?.value || '';
    st.mode = mode;
    _renderOfficeRange(containerId);
    if (mode === 'exact') {
        if (prevFrom) setHrDate(st.fromId, prevFrom);
        if (prevTo) setHrDate(st.toId, prevTo);
    } else {
        _applyOfficeRangeMonth(containerId);
    }
}

function _onOfficeRangeMonthChange(containerId) {
    const st = _officeRangeState[containerId];
    const jm = parseInt(document.getElementById(`${containerId}-month`).value, 10);
    const jy = parseInt(document.getElementById(`${containerId}-year`).value, 10);
    if (!Number.isInteger(jy) || jy < 1300 || jy > 1600 || !Number.isInteger(jm) || jm < 1 || jm > 12) return;
    st.jy = jy; st.jm = jm;
    _applyOfficeRangeMonth(containerId);
}

function _applyOfficeRangeMonth(containerId, fire = true) {
    const st = _officeRangeState[containerId];
    const { firstDay, lastDay } = jalaliMonthBounds(st.jy, st.jm);
    document.getElementById(st.fromId).value = fmtWeekISO(firstDay);
    document.getElementById(st.toId).value = fmtWeekISO(lastDay);
    if (fire) st.onChange();
}

function _resetOfficeExpenseForm() {
    _officeEditingExpenseId = null;
    document.getElementById('of-form-title').textContent = '➕ ثبت هزینه جدید';
    document.getElementById('of-submit-btn').textContent = 'ثبت هزینه';
    document.getElementById('of-cancel-edit-btn').classList.add('hidden');
    document.getElementById('of-description').value = '';
    document.getElementById('of-amount').value = '';
    document.getElementById('of-notes').value = '';
    setHrDate('of-date', hrToday());
    document.getElementById('of-is-recurring').checked = false;
    document.getElementById('of-recurring-interval-row').classList.add('hidden');
    document.getElementById('of-recurring-interval').value = '30';
}

function editOfficeExpense(expenseId) {
    const row = _officeExpensesCache.find(r => r.id === expenseId);
    if (!row) return;
    _officeEditingExpenseId = expenseId;
    document.getElementById('of-form-title').textContent = '✏️ ویرایش هزینه';
    document.getElementById('of-submit-btn').textContent = 'ذخیره تغییرات';
    document.getElementById('of-cancel-edit-btn').classList.remove('hidden');
    document.getElementById('of-category').value = row.category;
    document.getElementById('of-description').value = row.description;
    document.getElementById('of-amount').value = row.amount_toman;
    setHrDate('of-date', row.expense_date);
    document.getElementById('of-notes').value = row.notes || '';
    document.getElementById('of-is-recurring').checked = !!row.is_recurring;
    document.getElementById('of-recurring-interval-row').classList.toggle('hidden', !row.is_recurring);
    document.getElementById('of-recurring-interval').value = row.recurring_interval_days || 30;
    document.getElementById('of-description').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function cancelEditOfficeExpense() {
    _resetOfficeExpenseForm();
}

async function submitOfficeExpense() {
    const category = document.getElementById('of-category').value;
    const description = document.getElementById('of-description').value.trim();
    const amount = parseInt(document.getElementById('of-amount').value, 10);
    const expenseDate = document.getElementById('of-date').value;
    const notes = document.getElementById('of-notes').value.trim();
    const isRecurring = document.getElementById('of-is-recurring').checked;
    const recurringInterval = parseInt(document.getElementById('of-recurring-interval').value, 10);

    if (!description) { showToast('⚠️ شرح هزینه را وارد کنید.'); return; }
    if (!amount || amount <= 0) { showToast('⚠️ مبلغ باید بیشتر از صفر باشد.'); return; }
    if (!expenseDate) { showToast('⚠️ تاریخ هزینه را انتخاب کنید.'); return; }
    if (isRecurring && (!recurringInterval || recurringInterval <= 0)) {
        showToast('⚠️ فاصله تکرار (به روز) را به‌درستی وارد کنید.');
        return;
    }

    const isEditing = !!_officeEditingExpenseId;
    const btn = document.getElementById('of-submit-btn');
    const originalLabel = btn.textContent;
    btn.disabled = true; btn.textContent = isEditing ? 'در حال ذخیره...' : 'در حال ثبت...';
    try {
        const payload = {
            category, description, amount_toman: amount,
            expense_date: expenseDate, notes: notes || null,
            is_recurring: isRecurring,
            recurring_interval_days: isRecurring ? recurringInterval : null,
        };
        const res = await fetch(
            isEditing ? `${CORE}/office-finance/expenses/${_officeEditingExpenseId}` : `${CORE}/office-finance/expenses`,
            {
                method: isEditing ? 'PATCH' : 'POST',
                headers: _officeFinanceHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify(payload),
            }
        );
        if (res.status === 403) { sessionStorage.removeItem(FINANCE_PIN_STORAGE_KEY); _showOfficeFinanceLockScreen(); return; }
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.detail || `خطای سرور (${res.status})`);
        }
        showToast(isEditing
            ? '✅ هزینه ویرایش شد (تغییرات فقط از این پس اعمال می‌شود).'
            : '✅ هزینه ثبت شد.');
        _resetOfficeExpenseForm();
        await loadOfficeExpenses();
    } catch (e) {
        showToast('❌ ' + (e.message || 'خطا در ثبت هزینه.'));
    } finally {
        btn.disabled = false; btn.textContent = originalLabel;
    }
}

// Income and expenses each keep their own last-seen total (independent
// date filters -- see loadOfficeIncome/loadOfficeExpenses) so خالص (net)
// can be recomputed from whichever one just changed without re-fetching
// the other.
let _officeLastExpenseTotal = 0;
let _officeLastIncomeTotal = 0;

function _updateOfficeNetTotal() {
    const el = document.getElementById('of-net-total');
    if (el) el.textContent = `${(_officeLastIncomeTotal - _officeLastExpenseTotal).toLocaleString()} تومان`;
}

async function loadOfficeExpenses() {
    const from = document.getElementById('of-filter-from').value;
    const to = document.getElementById('of-filter-to').value;
    const category = document.getElementById('of-filter-category').value;
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    if (category) qs.set('category', category);

    const tbody = document.getElementById('of-expenses-rows');
    try {
        const [listRes, summaryRes] = await Promise.all([
            fetch(`${CORE}/office-finance/expenses?${qs.toString()}`, { headers: _officeFinanceHeaders() }),
            fetch(`${CORE}/office-finance/expenses/summary?${qs.toString()}`, { headers: _officeFinanceHeaders() }),
        ]);
        if (listRes.status === 403 || summaryRes.status === 403) {
            // A stale/changed pin cached from an earlier session -- drop it
            // and re-lock instead of showing a confusing generic error.
            sessionStorage.removeItem(FINANCE_PIN_STORAGE_KEY);
            _showOfficeFinanceLockScreen();
            return;
        }
        if (!listRes.ok || !summaryRes.ok) throw new Error();
        const rows = await listRes.json();
        const summary = await summaryRes.json();
        renderOfficeExpenseRows(rows);
        renderOfficeExpenseSummary(summary);
        _officeLastExpenseTotal = summary.total_toman || 0;
        _updateOfficeNetTotal();
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در دریافت هزینه‌ها.</td></tr>`;
    }
}

// Independent of loadOfficeExpenses's own date filter -- income for one
// period and expenses for another is a normal thing to want to compare,
// so each gets its own from/to controls.
async function loadOfficeIncome() {
    const from = document.getElementById('of-income-filter-from').value;
    const to = document.getElementById('of-income-filter-to').value;
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);

    try {
        const res = await fetch(`${CORE}/office-finance/income/summary?${qs.toString()}`, {
            headers: _officeFinanceHeaders()
        });
        if (res.status === 403) {
            sessionStorage.removeItem(FINANCE_PIN_STORAGE_KEY);
            _showOfficeFinanceLockScreen();
            return;
        }
        if (!res.ok) throw new Error();
        const income = await res.json();
        renderOfficeIncomeSummary(income);
        _officeLastIncomeTotal = income.total_toman || 0;
        _updateOfficeNetTotal();
    } catch (e) {
        ['of-income-total', 'of-income-paid', 'of-income-pending', 'of-income-unbilled'].forEach(id => {
            document.getElementById(id).textContent = '—';
        });
    }
}

function renderOfficeIncomeSummary(income) {
    document.getElementById('of-income-total').textContent = `${(income.total_toman || 0).toLocaleString()}`;
    document.getElementById('of-income-paid').textContent = `${(income.paid_toman || 0).toLocaleString()}`;
    document.getElementById('of-income-pending').textContent = `${(income.pending_toman || 0).toLocaleString()}`;
    document.getElementById('of-income-unbilled').textContent = `${(income.unbilled_sanam_toman || 0).toLocaleString()}`;
}

function renderOfficeExpenseSummary(summary) {
    document.getElementById('of-summary-total').textContent = `${(summary.total_toman || 0).toLocaleString()} تومان`;
    const breakdownEl = document.getElementById('of-summary-breakdown');
    breakdownEl.innerHTML = Object.entries(summary.by_category || {}).map(([cat, amount]) => `
        <span class="text-[11px] font-bold px-2.5 py-1.5 rounded-md" style="background:var(--bg-main);border:1px solid var(--border-subtle);color:${amount > 0 ? 'var(--text-main)' : 'var(--text-muted)'};">
            ${OFFICE_EXPENSE_CATEGORY_FA[cat] || cat}: ${amount.toLocaleString()}
        </span>
    `).join('');
    renderOfficeExpensePie(summary.by_category || {});
}

// Fixed palette (no customizable-color picker for expense categories, unlike
// عملکرد's نوع کار -- these 5 categories are a closed, backend-validated set,
// see office_finance.py's VALID_EXPENSE_CATEGORIES) -- reuses colors already
// used elsewhere on this page for visual consistency.
const OFFICE_EXPENSE_CATEGORY_COLORS = {
    rent: '#f59e0b', salary: '#38bdf8', utilities: '#a78bfa',
    software: '#4ade80', other: '#94a3b8',
};
let _officeExpensePieChart = null;

// Chart.js instances can't be re-created every render (the canvas keeps
// growing/leaking) -- update the existing one's data in place once it
// exists, matching the officeRangePicker/myPriceList convention elsewhere
// of "set up once, refresh in place" rather than tearing down and rebuilding.
function renderOfficeExpensePie(byCategory) {
    const canvas = document.getElementById('of-expense-pie');
    if (!canvas || typeof Chart === 'undefined') return;
    const cats = Object.keys(OFFICE_EXPENSE_CATEGORY_FA);
    const data = cats.map(c => byCategory[c] || 0);
    const labels = cats.map(c => OFFICE_EXPENSE_CATEGORY_FA[c]);
    const colors = cats.map(c => OFFICE_EXPENSE_CATEGORY_COLORS[c]);
    const textColor = getComputedStyle(document.body).getPropertyValue('--text-main').trim() || '#e5e7eb';

    if (_officeExpensePieChart) {
        _officeExpensePieChart.data.labels = labels;
        _officeExpensePieChart.data.datasets[0].data = data;
        _officeExpensePieChart.options.plugins.legend.labels.color = textColor;
        _officeExpensePieChart.update();
        return;
    }
    _officeExpensePieChart = new Chart(canvas.getContext('2d'), {
        type: 'pie',
        data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 0 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { color: textColor, font: { family: 'Vazirmatn', size: 11 }, boxWidth: 12, padding: 10 } } },
        },
    });
}

function renderOfficeExpenseRows(rows) {
    _officeExpensesCache = rows;
    const tbody = document.getElementById('of-expenses-rows');
    if (!rows.length) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center py-8 text-sm" style="color:var(--text-muted);">هزینه‌ای ثبت نشده است.</td></tr>`;
        return;
    }
    tbody.innerHTML = rows.map(r => {
        // A projected occurrence of a recurring expense (see DeepT-Core's
        // _project_recurring_occurrences) carries a synthetic id --
        // "{real-id}::occurrence::N" -- never a real row, so there's
        // nothing to individually edit/delete; only the template (the
        // real row) is. Edit the template instead to change terms going
        // forward.
        const isProjected = typeof r.id === 'string' && r.id.includes('::occurrence::');
        const recurringBadge = r.is_recurring ? ' <span title="تکرارشونده">🔁</span>' : '';
        const actionCell = isProjected
            ? `<span class="text-[10px]" style="color:var(--text-muted);">پیش‌بینی‌شده</span>`
            : `<div class="flex items-center gap-1 justify-end">
                   <button type="button" onclick="editOfficeExpense('${r.id}')" class="text-xs font-bold px-2 py-1 rounded-lg" style="background:var(--bg-main);color:var(--text-main);border:1px solid var(--border-subtle);">ویرایش</button>
                   <button type="button" onclick="deleteOfficeExpense('${r.id}')" class="text-xs font-bold px-2 py-1 rounded-lg" style="background:#7f1d1d;color:#fff;">حذف</button>
               </div>`;
        return `
        <tr style="border-bottom:1px solid var(--divider);${isProjected ? 'opacity:0.75;' : ''}">
            <td class="py-2 px-2" style="color:var(--text-muted);">${escapeHtml(formatIsoAsJalaliDisplay(r.expense_date) || '')}</td>
            <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(OFFICE_EXPENSE_CATEGORY_FA[r.category] || r.category)}</td>
            <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(r.description)}${recurringBadge}</td>
            <td class="py-2 px-2 font-mono font-bold en" style="color:var(--accent);">${r.amount_toman.toLocaleString()}</td>
            <td class="py-2 px-2 text-left">${actionCell}</td>
        </tr>
        `;
    }).join('');
}

async function deleteOfficeExpense(expenseId) {
    if (!confirm('این هزینه حذف شود؟')) return;
    try {
        const res = await fetch(`${CORE}/office-finance/expenses/${expenseId}`, {
            method: 'DELETE',
            headers: _officeFinanceHeaders(),
        });
        if (res.status === 403) { sessionStorage.removeItem(FINANCE_PIN_STORAGE_KEY); _showOfficeFinanceLockScreen(); return; }
        if (!res.ok) throw new Error();
        showToast('هزینه حذف شد.');
        await loadOfficeExpenses();
    } catch (e) {
        showToast('❌ حذف هزینه ناموفق بود.');
    }
}

// ── عملکرد دفتر (امور مالی دفتر's "عملکرد" tab) ─────────────────────────
// Read-only aggregated view across every client -- jobs are logged from a
// client's own profile page ("📋 ثبت ترجمه", see openOfficeJobModal). No
// finance-PIN headers needed here (see DeepT-Core's office_jobs.py --
// job counts aren't the sensitive-money concern the PIN protects), only
// the normal bearer token.
const OFFICE_JOB_TYPE_FA = { tayidi: 'تاییدی', gheyr_tayidi: 'غیرتاییدی', motafarreghe: 'متفرقه' };

// A translator's own color choice for each عملکرد نوع کار -- same
// client-side-only (localStorage) convention as WORK_ORDER_TYPE_FA's
// schedule colors above. Read live by renderActivityListPage()'s dot and
// the legend spans (see refreshOfficeJobColorUI()).
// تاییدی is green here AND in برنامه (WORK_ORDER_TYPE_FA.TAYIDI) -- one shared
// color, kept in step by syncTayidiColor() below, so the same green never
// means تاییدی on one page and غیرتاییدی on another.
const OFFICE_JOB_TYPE_DEFAULT_COLORS = { tayidi: '#22c55e', gheyr_tayidi: '#fb923c', motafarreghe: '#94a3b8' };
let OFFICE_JOB_TYPE_COLORS = { ...OFFICE_JOB_TYPE_DEFAULT_COLORS };
// Declared up here (not next to renderOfficeJobPie() below, where it's
// actually used) because refreshOfficeJobColorUI() -- which reads it --
// gets called once at top-level script load further down this file; a
// `let` declared after that call point would still be in its temporal
// dead zone at that moment and throw.
let _officeJobPieChart = null;
const OFFICE_JOB_TYPE_COLORS_STORAGE_KEY = 'deept_office_job_type_colors';

function loadOfficeJobTypeColorOverrides() {
    try {
        const saved = JSON.parse(localStorage.getItem(OFFICE_JOB_TYPE_COLORS_STORAGE_KEY) || '{}');
        Object.keys(saved).forEach(type => {
            if (OFFICE_JOB_TYPE_DEFAULT_COLORS[type] && /^#[0-9a-fA-F]{6}$/.test(saved[type])) {
                OFFICE_JOB_TYPE_COLORS[type] = saved[type];
            }
        });
    } catch (e) { /* corrupt/blocked storage -- just keep the defaults */ }
}
loadOfficeJobTypeColorOverrides();

function refreshOfficeJobColorUI() {
    document.querySelectorAll('[data-oj-type]').forEach(el => {
        el.style.background = OFFICE_JOB_TYPE_COLORS[el.dataset.ojType] || el.style.background;
    });
    if (isProfilePageOpen()) renderActivityListPage();
    // The عملکرد pie's own slice colors should follow the same customizable
    // palette live, without needing a full data refetch -- re-pull its
    // current counts straight from the already-rendered stat tiles rather
    // than re-fetching, since only the colors changed, not the data.
    if (_officeJobPieChart) {
        const byType = {};
        Object.keys(OFFICE_JOB_TYPE_FA).forEach(k => {
            byType[k] = parseInt(document.getElementById(
                k === 'gheyr_tayidi' ? 'oj-stat-gheyr-tayidi' : `oj-stat-${k}`
            )?.textContent.replace(/,/g, ''), 10) || 0;
        });
        renderOfficeJobPie(byType);
    }
}

function setOfficeJobTypeColor(type, color) {
    if (!OFFICE_JOB_TYPE_DEFAULT_COLORS[type]) return;
    if (type === 'tayidi') { setScheduleTypeColor('TAYIDI', color); return; }
    OFFICE_JOB_TYPE_COLORS[type] = color;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(OFFICE_JOB_TYPE_COLORS_STORAGE_KEY) || '{}'); } catch (e) { /* start fresh */ }
    saved[type] = color;
    try { localStorage.setItem(OFFICE_JOB_TYPE_COLORS_STORAGE_KEY, JSON.stringify(saved)); } catch (e) { /* private window etc -- color still applies this session */ }
    refreshOfficeJobColorUI();
}

function resetOfficeJobTypeColors() {
    // تاییدی belongs to برنامه's color (see syncTayidiColor); reset that one there.
    Object.keys(OFFICE_JOB_TYPE_DEFAULT_COLORS).filter(type => type !== 'tayidi').forEach(type => {
        OFFICE_JOB_TYPE_COLORS[type] = OFFICE_JOB_TYPE_DEFAULT_COLORS[type];
        const input = document.getElementById('oj-color-' + type);
        if (input) input.value = OFFICE_JOB_TYPE_DEFAULT_COLORS[type];
    });
    try { localStorage.removeItem(OFFICE_JOB_TYPE_COLORS_STORAGE_KEY); } catch (e) { /* ignore */ }
    refreshOfficeJobColorUI();
}

function toggleOfficeJobColorPicker() {
    const popover = document.getElementById('officeJobColorPickerPopover');
    if (!popover) return;
    const opening = popover.classList.contains('hidden');
    if (opening) {
        Object.keys(OFFICE_JOB_TYPE_COLORS).forEach(type => {
            const input = document.getElementById('oj-color-' + type);
            if (input) input.value = OFFICE_JOB_TYPE_COLORS[type];
        });
    }
    popover.classList.toggle('hidden');
}
document.addEventListener('click', (e) => {
    const popover = document.getElementById('officeJobColorPickerPopover');
    if (!popover || popover.classList.contains('hidden')) return;
    if (!popover.parentElement.contains(e.target)) popover.classList.add('hidden');
});
refreshOfficeJobColorUI();
let _officeJobsCache = [];

async function loadOfficeJobsStats() {
    const from = document.getElementById('oj-filter-from').value;
    const to = document.getElementById('oj-filter-to').value;
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);

    const tbody = document.getElementById('oj-rows');
    try {
        const [listRes, summaryRes] = await Promise.all([
            fetch(`${CORE}/office-jobs?${qs.toString()}`, { headers: { 'Authorization': `Bearer ${getToken()}` } }),
            fetch(`${CORE}/office-jobs/summary?${qs.toString()}`, { headers: { 'Authorization': `Bearer ${getToken()}` } }),
        ]);
        if (!listRes.ok || !summaryRes.ok) throw new Error();
        const rows = await listRes.json();
        const summary = await summaryRes.json();
        resetListPage('oj');
        renderOfficeJobRows(rows);
        renderOfficeJobSummary(summary);
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در دریافت اطلاعات.</td></tr>`;
    }
}

function renderOfficeJobSummary(summary) {
    document.getElementById('oj-stat-count').textContent = summary.count ?? 0;
    document.getElementById('oj-stat-tayidi').textContent = (summary.by_type && summary.by_type.tayidi) || 0;
    document.getElementById('oj-stat-gheyr-tayidi').textContent = (summary.by_type && summary.by_type.gheyr_tayidi) || 0;
    document.getElementById('oj-stat-motafarreghe').textContent = (summary.by_type && summary.by_type.motafarreghe) || 0;
    renderOfficeJobPie(summary.by_type || {});
}

// Reuses OFFICE_JOB_TYPE_COLORS (the same customizable, localStorage-backed
// palette the 🎨 picker and activity-list dots already use) so the pie's
// slice colors always match the legend/dots elsewhere on this page, and
// update live when the user picks new colors (see refreshOfficeJobColorUI).
function renderOfficeJobPie(byType) {
    const canvas = document.getElementById('oj-type-pie');
    if (!canvas || typeof Chart === 'undefined') return;
    const types = Object.keys(OFFICE_JOB_TYPE_FA);
    const data = types.map(t => byType[t] || 0);
    const labels = types.map(t => OFFICE_JOB_TYPE_FA[t]);
    const colors = types.map(t => OFFICE_JOB_TYPE_COLORS[t] || OFFICE_JOB_TYPE_DEFAULT_COLORS[t]);
    const textColor = getComputedStyle(document.body).getPropertyValue('--text-main').trim() || '#e5e7eb';

    if (_officeJobPieChart) {
        _officeJobPieChart.data.labels = labels;
        _officeJobPieChart.data.datasets[0].data = data;
        _officeJobPieChart.data.datasets[0].backgroundColor = colors;
        _officeJobPieChart.options.plugins.legend.labels.color = textColor;
        _officeJobPieChart.update();
        return;
    }
    _officeJobPieChart = new Chart(canvas.getContext('2d'), {
        type: 'pie',
        data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 0 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { color: textColor, font: { family: 'Vazirmatn', size: 11 }, boxWidth: 12, padding: 10 } } },
        },
    });
}

// "جزئیات" column -- نرخنامه-shaped quantities (base_quantity/
// extra_quantities/mohr_quantity, see DeepT-Core's office_jobs.py) are too
// heterogeneous across document types (تعداد ترم vs تعداد صفحه vs ...) for
// fixed columns, so this renders whichever ones a row actually has, using
// price-catalog.js's own unit labels for the matched item. '—' for a
// سایر row (no price_catalog_item_id) or one with no quantities at all.
function formatOfficeJobQuantities(r) {
    const item = r.price_catalog_item_id ? PRICE_CATALOG_BY_ID[r.price_catalog_item_id] : null;
    if (!item) return '—';
    const parts = [];
    if (item.baseUnit && r.base_quantity) parts.push(`${r.base_quantity} ${item.baseUnit}`);
    const extras = myplEffectiveExtras(r.price_catalog_item_id);
    (r.extra_quantities || []).forEach((qty, i) => {
        if (qty) parts.push(`${qty} ${(extras[i] && extras[i].unit) || ''}`.trim());
    });
    if (r.mohr_quantity) parts.push(`${r.mohr_quantity} صفحه مهر`);
    return parts.length ? parts.join('، ') : '—';
}

// Shared paging for the long finance lists (عملکرد and فاکتورها): the page
// size (10/20/50) is remembered per list in this browser; every reload or new
// search goes back to page 1.
const LIST_PAGE_SIZES = [10, 20, 50];
const _listPaging = {};

function _listPagingState(key) {
    if (!_listPaging[key]) {
        let size = 20;
        try { size = parseInt(localStorage.getItem('deept_page_size_' + key), 10) || 20; } catch (e) { /* ignore */ }
        _listPaging[key] = { page: 1, size: LIST_PAGE_SIZES.includes(size) ? size : 20, render: null };
    }
    return _listPaging[key];
}

function resetListPage(key) { _listPagingState(key).page = 1; }

function paginateRows(key, rows, render) {
    const st = _listPagingState(key);
    st.render = render;
    const pages = Math.max(1, Math.ceil(rows.length / st.size));
    if (st.page > pages) st.page = pages;
    renderListPager(key, rows.length);
    return rows.slice((st.page - 1) * st.size, st.page * st.size);
}

function setListPage(key, page) {
    const st = _listPagingState(key);
    st.page = page;
    if (st.render) st.render();
}

function setListPageSize(key, size) {
    const st = _listPagingState(key);
    st.size = parseInt(size, 10) || 20;
    st.page = 1;
    try { localStorage.setItem('deept_page_size_' + key, String(st.size)); } catch (e) { /* ignore */ }
    if (st.render) st.render();
}

function renderListPager(key, total) {
    const el = document.getElementById(key + '-pager');
    if (!el) return;
    const st = _listPagingState(key);
    if (!total) { el.innerHTML = ''; return; }
    const pages = Math.max(1, Math.ceil(total / st.size));
    const first = (st.page - 1) * st.size + 1;
    const last = Math.min(total, st.page * st.size);
    const fa = n => n.toLocaleString('fa-IR');
    const btn = (label, page, disabled) => `<button type="button" ${disabled ? 'disabled' : `onclick="setListPage('${key}',${page})"`}
        class="text-xs font-bold px-3 py-1.5 rounded-lg" style="background:var(--bg-main);border:1px solid var(--border-subtle);color:${disabled ? 'var(--text-muted)' : 'var(--text-main)'};opacity:${disabled ? '.5' : '1'};cursor:${disabled ? 'default' : 'pointer'};">${label}</button>`;
    el.innerHTML = `
        <div class="flex items-center justify-between gap-3 flex-wrap mt-3 pt-3" style="border-top:1px solid var(--divider);">
            <span class="text-xs" style="color:var(--text-muted);">نمایش ${fa(first)}–${fa(last)} از ${fa(total)}</span>
            <div class="flex items-center gap-2">
                ${btn('→ قبلی', st.page - 1, st.page <= 1)}
                <span class="text-xs font-bold" style="color:var(--text-main);">صفحه ${fa(st.page)} از ${fa(pages)}</span>
                ${btn('بعدی ←', st.page + 1, st.page >= pages)}
            </div>
            <label class="text-xs flex items-center gap-1" style="color:var(--text-muted);">در هر صفحه
                <select class="auth-input text-xs py-1 w-16" onchange="setListPageSize('${key}', this.value)">
                    ${LIST_PAGE_SIZES.map(n => `<option value="${n}" ${n === st.size ? 'selected' : ''}>${fa(n)}</option>`).join('')}
                </select>
            </label>
        </div>`;
}

function renderOfficeJobRows(rows) {
    _officeJobsCache = rows;
    const tbody = document.getElementById('oj-rows');
    if (!rows.length) {
        renderListPager('oj', 0);
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">کاری ثبت نشده است.</td></tr>`;
        return;
    }
    const pageRows = paginateRows('oj', rows, () => renderOfficeJobRows(_officeJobsCache));
    tbody.innerHTML = pageRows.map(r => {
        // Sanam-imported documents (DeepT-Core's office_jobs.py lists them
        // with source "sanam", counted as غیرتاییدی like its /summary) are
        // read-only here: they're managed from the client's own profile.
        if (r.source === 'sanam') {
            const sanamAction = r.invoice_id
                ? `<span class="status-pill" style="color:#4ade80;background:#4ade801f;">فاکتور شده</span>`
                : `<span class="status-pill" style="color:var(--text-muted);background:var(--bg-main);">فاکتور نشده</span>`;
            return `
        <tr style="border-bottom:1px solid var(--divider);">
            <td class="py-2 px-2" style="color:var(--text-muted);">${escapeHtml(formatIsoAsJalaliDisplay(r.job_date) || '')}</td>
            <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(r.client_name || '—')}</td>
            <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(OFFICE_JOB_TYPE_FA[r.job_type] || r.job_type)} <span class="status-pill" style="color:#60a5fa;background:#60a5fa1f;">سنام</span></td>
            <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(r.description || '—')}</td>
            <td class="py-2 px-2" style="color:var(--text-muted);">${r.stamp_number ? 'تمبر ' + escapeHtml(String(r.stamp_number)) : '—'}</td>
            <td class="py-2 px-2 text-left">${sanamAction}</td>
        </tr>`;
        }
        // Billed (invoice_id set, see invoices.py's _link_office_jobs) --
        // office_jobs.py's own DELETE refuses it directly now, so show the
        // same "فاکتور شده" status pill سابقه پروژه‌ها و اسناد uses instead
        // of offering a button that'll just 400.
        const actionCell = r.invoice_id
            ? `<span class="status-pill" style="color:#4ade80;background:#4ade801f;">فاکتور شده</span>`
            : `<button type="button" onclick="deleteOfficeJob('${r.id}')" class="text-xs font-bold px-2 py-1 rounded-lg" style="background:#7f1d1d;color:#fff;">حذف</button>`;
        return `
        <tr style="border-bottom:1px solid var(--divider);">
            <td class="py-2 px-2" style="color:var(--text-muted);">${escapeHtml(formatIsoAsJalaliDisplay(r.job_date) || '')}</td>
            <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(r.client_name || '—')}</td>
            <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(OFFICE_JOB_TYPE_FA[r.job_type] || r.job_type)}</td>
            <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(r.description || '—')}</td>
            <td class="py-2 px-2" style="color:var(--text-muted);">${escapeHtml(formatOfficeJobQuantities(r))}${r.sanam_stamp_number ? ` <span class="status-pill" title="همین کار در سنام هم ثبت شده" style="color:#38bdf8;background:#38bdf81f;">سنام ✓ تمبر ${escapeHtml(String(r.sanam_stamp_number))}</span>` : ''}</td>
            <td class="py-2 px-2 text-left">${actionCell}</td>
        </tr>
        `;
    }).join('');
}

async function deleteOfficeJob(jobId) {
    if (!confirm('این رکورد حذف شود؟')) return;
    try {
        const res = await fetch(`${CORE}/office-jobs/${jobId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${getToken()}` },
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.detail || 'حذف ناموفق بود.');
        }
        showToast('رکورد حذف شد.');
        await loadOfficeJobsStats();
    } catch (e) {
        showToast('❌ ' + (e.message || 'حذف ناموفق بود.'));
    }
}

// ── فاکتورها tab -- every invoice across every client (DeepT-Core's
// GET /invoices with no client_id), filterable by date/نوع/وضعیت پرداخت,
// with a client-name search filtered client-side against the already-
// fetched page (same convenience as the activity list's own search box).
let _allInvoicesCache = [];

async function loadAllInvoices() {
    const tbody = document.getElementById('of-invoices-rows');
    if (!tbody) return;
    const from = document.getElementById('of-invoices-filter-from')?.value || '';
    const to = document.getElementById('of-invoices-filter-to')?.value || '';
    const invoiceType = document.getElementById('of-invoices-filter-type')?.value || '';
    const paymentStatus = document.getElementById('of-invoices-filter-payment')?.value || '';
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    if (invoiceType) qs.set('invoice_type', invoiceType);
    if (paymentStatus) qs.set('payment_status', paymentStatus);

    tbody.innerHTML = `<tr><td colspan="5" class="text-center py-8 text-sm" style="color:var(--text-muted);">در حال بارگذاری...</td></tr>`;
    try {
        const res = await fetch(`${CORE}/invoices?${qs.toString()}`, { headers: { 'Authorization': `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error();
        _allInvoicesCache = await res.json();
        resetListPage('of-invoices');
        renderAllInvoicesRows();
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در دریافت فاکتورها.</td></tr>`;
    }
}

const ALL_INVOICES_TYPE_LABELS = {
    invoice:  { text: 'فاکتور',     color: '#4ade80' },
    proforma: { text: 'پیش‌فاکتور', color: '#fb923c' },
};

function renderAllInvoicesRows() {
    const tbody = document.getElementById('of-invoices-rows');
    if (!tbody) return;
    const query = (document.getElementById('of-invoices-filter-search')?.value || '').trim().toLowerCase();
    const rows = query
        ? _allInvoicesCache.filter(inv => (inv.client_name || '').toLowerCase().includes(query))
        : _allInvoicesCache;

    if (!rows.length) {
        renderListPager('of-invoices', 0);
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">${query ? '// موردی با این نام یافت نشد' : '// بدون فاکتور ثبت‌شده'}</td></tr>`;
        return;
    }
    const pageRows = paginateRows('of-invoices', rows, renderAllInvoicesRows);
    tbody.innerHTML = pageRows.map(inv => {
        const t = ALL_INVOICES_TYPE_LABELS[inv.invoice_type] || ALL_INVOICES_TYPE_LABELS.invoice;
        const dateStr = (inv.issue_date || inv.created_at || '').slice(0, 10);
        // payment_status only ever exists on a real فاکتور -- a پیش‌فاکتور
        // isn't a bill yet (see invoices.py), so it gets a plain dash
        // instead of a misleading "unpaid" toggle button.
        const paymentCell = inv.invoice_type === 'invoice'
            ? (inv.payment_status === 'paid'
                ? `<button type="button" onclick="toggleAllInvoicesPaymentStatus('${inv.id}',false)" class="text-[10px] font-bold px-2 py-1 rounded-md" style="background:#4ade8022;color:#4ade80;border:1px solid #4ade8055;" title="علامت‌گذاری به‌عنوان پرداخت‌نشده">✓ پرداخت‌شده</button>`
                : `<button type="button" onclick="toggleAllInvoicesPaymentStatus('${inv.id}',true)" class="text-[10px] font-bold px-2 py-1 rounded-md" style="background:#f8717122;color:#f87171;border:1px solid #f8717155;" title="علامت‌گذاری به‌عنوان پرداخت‌شده">پرداخت‌نشده</button>`)
            : '<span style="color:var(--text-muted);">—</span>';
        return `
        <tr style="border-bottom:1px solid var(--divider);cursor:pointer;" onclick="openInvoiceView('${inv.id}')">
            <td class="py-2 px-2 en" style="color:var(--text-muted);">${inv.invoice_number ? '#' + inv.invoice_number : '—'}</td>
            <td class="py-2 px-2 en" style="color:var(--text-muted);">${escapeHtml(dateStr)}</td>
            <td class="py-2 px-2" style="color:var(--text-main);">
                <button type="button" onclick="event.stopPropagation();openClientProfile('${inv.client_id}')" class="font-bold" style="color:var(--accent);background:none;border:none;cursor:pointer;padding:0;text-decoration:underline;">${escapeHtml(inv.client_name || '—')}</button>
            </td>
            <td class="py-2 px-2"><span class="status-pill" style="color:${t.color};background:${t.color}1f;">${t.text}</span></td>
            <td class="py-2 px-2 en font-bold" style="color:var(--accent);">${(inv.total_toman || 0).toLocaleString()}</td>
            <td class="py-2 px-2" onclick="event.stopPropagation();">${paymentCell}</td>
        </tr>`;
    }).join('');
}

async function toggleAllInvoicesPaymentStatus(invoiceId, markPaid) {
    try {
        const res = await fetch(`${CORE}/invoices/${invoiceId}/payment-status`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ paid: markPaid })
        });
        if (!res.ok) throw new Error();
        showToast(markPaid ? '✅ فاکتور پرداخت‌شده علامت‌گذاری شد.' : 'وضعیت فاکتور به پرداخت‌نشده تغییر کرد.');
        await loadAllInvoices();
    } catch (e) {
        showToast('❌ تغییر وضعیت پرداخت ناموفق بود.');
    }
}

// ── کد محرمانه امور مالی دفتر (تنظیمات حساب) ────────────────────────────
async function loadFinancePinStatus() {
    const statusEl = document.getElementById('fin-pin-status');
    const currentRow = document.getElementById('fin-pin-current-row');
    const clearBtn = document.getElementById('fin-pin-clear-btn');
    try {
        const res = await fetch(`${CORE}/office-finance/pin-status`, {
            headers: { 'Authorization': `Bearer ${getToken()}` }
        });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (data.configured) {
            statusEl.textContent = '🔒 کد محرمانه فعال است.';
            statusEl.style.color = '#4ade80';
            currentRow.classList.remove('hidden');
            clearBtn.classList.remove('hidden');
        } else {
            statusEl.textContent = '⚪ کد محرمانه تنظیم نشده — امور مالی دفتر برای هر کسی که با این حساب وارد شده قابل‌مشاهده است.';
            statusEl.style.color = 'var(--text-muted)';
            currentRow.classList.add('hidden');
            clearBtn.classList.add('hidden');
        }
    } catch (e) {
        statusEl.textContent = '❌ خطا در دریافت وضعیت.';
        statusEl.style.color = '#f87171';
    }
}

async function saveFinancePin() {
    const newPin = document.getElementById('fin-pin-new').value.trim();
    const currentPin = document.getElementById('fin-pin-current').value.trim();
    if (!/^\d{4,6}$/.test(newPin)) {
        showAccountStatus('fin-pin-status-msg', 'کد باید بین ۴ تا ۶ رقم باشد.', false);
        return;
    }
    const btn = document.getElementById('fin-pin-save-btn');
    const originalLabel = btn.textContent;
    btn.disabled = true; btn.textContent = 'در حال ذخیره...';
    try {
        const res = await fetch(`${CORE}/office-finance/pin`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` },
            body: JSON.stringify({ pin: newPin, current_pin: currentPin || null }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        showAccountStatus('fin-pin-status-msg', '✅ کد محرمانه ذخیره شد.', true);
        document.getElementById('fin-pin-new').value = '';
        document.getElementById('fin-pin-current').value = '';
        // A changed/cleared pin invalidates whatever this tab had cached
        // for امور مالی دفتر -- drop it so the next visit asks fresh
        // instead of silently failing with a 403.
        sessionStorage.removeItem(FINANCE_PIN_STORAGE_KEY);
        await loadFinancePinStatus();
    } catch (e) {
        showAccountStatus('fin-pin-status-msg', '❌ ' + e.message, false);
    } finally {
        btn.disabled = false; btn.textContent = originalLabel;
    }
}

async function clearFinancePin() {
    const currentPin = document.getElementById('fin-pin-current').value.trim();
    if (!currentPin) {
        showAccountStatus('fin-pin-status-msg', 'برای حذف، کد فعلی را وارد کنید.', false);
        return;
    }
    if (!confirm('کد محرمانه حذف شود؟ پس از آن، امور مالی دفتر بدون نیاز به کد برای هر کسی که با این حساب وارد شده قابل‌مشاهده خواهد بود.')) return;
    try {
        const res = await fetch(`${CORE}/office-finance/pin?current_pin=${encodeURIComponent(currentPin)}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${getToken()}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        showAccountStatus('fin-pin-status-msg', 'کد محرمانه حذف شد.', true);
        document.getElementById('fin-pin-current').value = '';
        sessionStorage.removeItem(FINANCE_PIN_STORAGE_KEY);
        await loadFinancePinStatus();
    } catch (e) {
        showAccountStatus('fin-pin-status-msg', '❌ ' + e.message, false);
    }
}

// صفحه نخست -- the header-bar's own "home" nav button. This button is only
// ever visible to a logged-in user (same toggle(id, !loggedIn) pattern as
// every other nav icon), so there's no real scenario where the public
// marketing/landing page is the right destination: open the panel grid
// instead. showLandingView() stays the actual logged-out home.
function goToHomePage(pushHistory = true) {
    if (currentUserSession) {
        openHomePanels(pushHistory);
        return;
    }
    showLandingView();
    if (pushHistory) navigateTo('/');
}

function closeWorkspaceDashboard(pushHistory = true) {
    document.getElementById('workspaceDashboard').classList.add('hidden');
    document.body.style.overflow = 'auto';
    showLandingView();
    if (pushHistory) navigateTo('/');
}
let allJobsTerminal = false;

// ═══════════════════════════════════════════════════════════
// JOB-COMPLETE NOTIFICATIONS -- a toast + short chime the moment a job's
// status flips to "completed" during the 30s poll below, so the user
// doesn't have to keep میز کار open and watch the table to notice. Only
// fires for a transition observed live (lastKnownJobStatuses) -- a job
// that was already completed before this page loaded never triggers one.
// ═══════════════════════════════════════════════════════════
let lastKnownJobStatuses = {};

// Settings → "پخش صدا هنگام تکمیل ترجمه" toggle (see settingsPage) --
// purely a client-side preference (localStorage), unlike the rest of
// settingsPage's fields which round-trip through /users/me/preferences:
// whether to play a sound has no meaning on another device, so it never
// needs to sync. Defaults to enabled.
function isJobSoundEnabled() {
    return localStorage.getItem('deept_job_sound_enabled') !== '0';
}
function setJobSoundEnabled(enabled) {
    localStorage.setItem('deept_job_sound_enabled', enabled ? '1' : '0');
}

function playJobCompleteChime() {
    if (!isJobSoundEnabled()) return;
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        // "Snappy double-tap": two quick bell taps, E5 then C5. Each strike
        // is a fundamental plus inharmonic overtone partials (the
        // non-integer ratios are what make it sound like a struck bell
        // rather than a pure tone) with a short decay.
        const strikeBell = (fundamental, startTime) => {
            const partials = [
                { ratio: 1,    gain: 0.35, decay: 1.32 },
                { ratio: 2.01, gain: 0.18, decay: 1.02 },
                { ratio: 3.0,  gain: 0.10, decay: 0.78 },
                { ratio: 4.2,  gain: 0.07, decay: 0.60 },
                { ratio: 5.4,  gain: 0.04, decay: 0.42 },
            ];
            partials.forEach(({ ratio, gain: g, decay }) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.value = fundamental * ratio;
                gain.gain.setValueAtTime(0, startTime);
                gain.gain.linearRampToValueAtTime(g, startTime + 0.008);
                gain.gain.exponentialRampToValueAtTime(0.0001, startTime + decay);
                osc.connect(gain).connect(ctx.destination);
                osc.start(startTime);
                osc.stop(startTime + decay + 0.05);
            });
        };
        const now = ctx.currentTime;
        strikeBell(659.25, now);         // E5
        strikeBell(523.25, now + 0.35);  // C5
        setTimeout(() => ctx.close(), 2000);
    } catch (e) { /* Web Audio unavailable/blocked -- the toast still shows */ }
}

function notifyJobCompleted(job) {
    const typeLabel = DOCUMENT_REGISTRY[job.document_type]?.label || job.document_type;
    showToast(`🎉 ترجمه «${typeLabel}» آماده شد!`, 4000);
    playJobCompleteChime();
}

// Voice alert (not a synthesized chime like playJobCompleteChime -- a real
// recorded clip) for the admin: plays whenever a user sends a failed job to
// پشتیبانی for manual translation (see the newly-pending diff in
// loadAdminFailedDocs()). Browsers block audio.play() before the page has
// seen any user interaction at all -- by the time this can fire (a poll,
// at least 30s after load), an admin has normally already clicked
// something, but the catch here is still needed for the rare case they
// haven't.
function playAdminFailedJobAlarm() {
    try {
        new Audio('/assets/admin-failed-job-alert.mp3').play().catch(() => {});
    } catch (e) { /* Audio unavailable/blocked -- the admin's panel still shows the new row */ }
}

/* ============ SECTION: DASHBOARD — ACTIVE PROJECTS ============
   Renders the translation-jobs table (id: projectDashboardRowsBlock). ============ */
async function renderDashboardActiveProjects() {
    const tbody = document.getElementById('projectDashboardRowsBlock');
    if (!currentUserSession) return;

    const token  = localStorage.getItem('deept_token');
    const userId = localStorage.getItem('deept_user_id');

    let jobs = [];
    try {
        const res = await fetch(`${CORE}/jobs?user_id=${userId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) jobs = await res.json();
    } catch (e) { /* keep whatever was last rendered on a transient failure */ }

    const isDone = (s) => s === 'completed' || s === 'support_translated';
    const newlyCompleted = jobs.filter(j => isDone(j.status) && lastKnownJobStatuses[j.id] && !isDone(lastKnownJobStatuses[j.id]));
    jobs.forEach(j => { lastKnownJobStatuses[j.id] = j.status; });
    newlyCompleted.forEach(notifyJobCompleted);

    // Keep polling while any job is still in flight (queued/processing) OR
    // failed -- a failed job can later become support_translated once the
    // admin uploads a manual translation, and the dashboard should pick that
    // up (and notify) without a manual refresh.
    allJobsTerminal = jobs.length > 0 && jobs.every(j => isDone(j.status));

    tbody.innerHTML = '';
    if (!jobs.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">// بدون پروژه فعال</td></tr>`;
        return;
    }

    const STATUS_LABELS = {
        queued:     { text: 'در صف',      color: '#94a3b8' },
        processing: { text: 'در حال پردازش', color: '#fb923c' },
        completed:  { text: 'آماده',      color: '#4ade80' },
        support_translated: { text: 'ترجمه شده توسط پشتیبانی', color: '#4ade80' },
        retrying:   { text: 'در حال ترجمه', color: '#60a5fa' },
        pending_support: { text: 'ارسال شده به پشتیبانی', color: '#60a5fa' },
        support_retry_failed: { text: 'در انتظار ترجمه توسط پشتیبانی', color: '#60a5fa' },
        failed:     { text: 'ناموفق',     color: '#f87171' },
    };
    // A job the system auto-escalated to support (job.support_deadline_at
    // set -- see DeepT-Core's update_job()) never showed the client a raw
    // "failed" or a "we sent this to support" message it never asked for;
    // it just needs a little longer. Only a job the client sent themselves
    // (the "ارسال به پشتیبانی" button, no deadline) gets the support-queue
    // wording below.
    const AUTO_ESCALATED_LABEL = { text: 'در حال پردازش...', color: '#fb923c' };

    jobs.forEach((job) => {
        const typeLabel = DOCUMENT_REGISTRY[job.document_type]?.label || escapeHtml(job.document_type);
        const dateStr = new Date(job.created_at).toLocaleDateString('fa-IR');
        const autoEscalated = job.status === 'pending_support' && !!job.support_deadline_at;
        const st = autoEscalated ? AUTO_ESCALATED_LABEL
                 : (STATUS_LABELS[job.status] || { text: escapeHtml(job.status), color: 'var(--text-muted)' });

        let actionsHtml;
        if (job.status === 'completed' || job.status === 'support_translated') {
            actionsHtml = `<button onclick="downloadJobResult('${job.id}')" class="font-bold hover:underline" style="color:var(--accent);">دانلود DOCX</button>`;
        } else if (autoEscalated) {
                        actionsHtml = `<span style="color:var(--text-muted);font-size:11px;">این سند کمی زمان بیشتری نیاز دارد</span>`;
        } else if (job.status === 'pending_support' || job.status === 'support_retry_failed') {
                        actionsHtml = `<span style="color:var(--text-muted);font-size:11px;">در انتظار ترجمه توسط پشتیبانی</span>`;
        } else if (job.status === 'failed') {
                        actionsHtml = `<button onclick="submitJobToSupport('${job.id}')" class="font-bold hover:underline" style="color:var(--accent);background:none;border:none;cursor:pointer;">ارسال به پشتیبانی</button>`;
        } else {
            actionsHtml = `<span style="color:var(--text-muted);">در حال پردازش...</span>`;
        }

        // Every page-priced document type sends this from Back-End (see
        // count_pdf_pages()/core_client.create_job's page_count); a flat-fee
        // type (e.g. police certificate) and every job predating this field
        // have none -- shown as "—" rather than a misleading 0 or NaN.
        const pageCountCell = job.page_count
            ? job.page_count.toLocaleString()
            : '<span style="color:var(--text-muted);">—</span>';

        const row = document.createElement('tr');
        row.innerHTML = `
            <td class="py-3 text-right">
                <div class="font-black en" style="color:var(--text-main);">${job.id.slice(0,8)}</div>
                                <div class="text-[10px] truncate max-w-[170px]" style="color:var(--text-muted);">${escapeHtml(job.original_filename)}</div>
            </td>
            <td class="py-3 text-center font-bold" style="color:var(--accent);">
                ${typeLabel}
                <div class="text-[10px] font-normal" style="color:var(--text-muted);">${job.price_toman ? job.price_toman.toLocaleString() + ' تومان' : ''}</div>
            </td>
            <td class="py-3 text-center font-bold" style="color:var(--text-main);" title="تعداد صفحات سند آپلودشده">${pageCountCell}</td>
            <td class="py-3 text-center" style="color:var(--text-muted);">${dateStr}</td>
            <td class="py-3 text-center"><span style="color:${st.color};font-weight:700;">${st.text}</span></td>
            <td class="py-3 text-left text-xs">${actionsHtml}</td>`;
        tbody.appendChild(row);
    });
}

// ═══════════════════════════════════════════════════════════
// DASHBOARD — MY CLIENTS
// ═══════════════════════════════════════════════════════════
// Fetched once per visit to مشتریان (and refetched after any add/edit/
// delete/Sanam-import -- see renderDashboardClients(q, forceRefresh)
// callers below), then filtered locally on every keystroke: instant, and
// matches substrings across every field (Farsi name, Latin name, phone,
// national id) regardless of whatever subset the server's own ?q= filter
// happens to cover.
let dashboardClientsCache = null;

function clientMatchesQuery(c, q) {
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    const haystacks = [
        c.first_name_fa, c.last_name_fa,
        `${c.first_name_fa || ''} ${c.last_name_fa || ''}`,
        c.first_name, c.last_name,
        `${c.first_name || ''} ${c.last_name || ''}`,
        c.national_id, c.phone,
    ];
    return haystacks.some(h => (h || '').toString().toLowerCase().includes(needle));
}

function searchDashboardClients(q) {
    renderDashboardClients(q);
}

async function renderDashboardClients(q = '', forceRefresh = false) {
    const box = document.getElementById('dashboardClientsList');
    if (!box) return;
    const token = localStorage.getItem('deept_token');

    if (dashboardClientsCache === null || forceRefresh) {
        box.innerHTML = `<div class="text-xs text-center py-6" style="color:var(--text-muted);">در حال بارگذاری...</div>`;
        try {
            const res = await fetch(`${CORE}/clients`, { headers: { 'Authorization': `Bearer ${token}` } });
            if (!res.ok) throw new Error();
            dashboardClientsCache = await res.json();
        } catch (e) {
            dashboardClientsCache = null;
            box.innerHTML = `<div class="text-xs text-center py-6" style="color:#f87171;">خطا در دریافت لیست مشتریان.
                <button onclick="renderDashboardClients('${(q || '').replace(/'/g,"")}', true)" class="block mx-auto mt-2 text-[11px] font-bold px-3 py-1 rounded-lg" style="background:var(--card-surface);color:var(--accent);border:1px solid var(--border-color);">🔄 تلاش مجدد</button>
            </div>`;
            return;
        }
    }

    if (!dashboardClientsCache.length) {
        box.innerHTML = `<div class="text-xs text-center py-6" style="color:var(--text-muted);">// هنوز مشتری‌ای ثبت نشده</div>`;
        return;
    }

    const clients = dashboardClientsCache.filter(c => clientMatchesQuery(c, q));
    if (!clients.length) {
        box.innerHTML = `<div class="text-xs text-center py-6" style="color:var(--text-muted);">موردی یافت نشد.</div>`;
        return;
    }

    {
        const faName = (c) => `${c.first_name_fa || ''} ${c.last_name_fa || ''}`.trim();
        const enName = (c) => `${c.first_name || ''} ${c.last_name || ''}`.trim();
        const displayName = (c) => faName(c) || enName(c) || '—';
        // A real <table> instead of one independent CSS-grid <div> per row:
        // separate grid containers each size their own fr columns off their
        // own content, so a row with a longer/shorter name than the header's
        // label text drifts the column boundaries out of alignment with it
        // row by row. A <table> shares one column layout across the header
        // and every row by construction, so this can't happen.
        box.innerHTML = `
            <table class="ws-table" style="width:100%;border-spacing:0;font-size:.8rem;">
                <thead>
                    <tr>
                        <th style="text-align:right;padding-inline-start:.75rem;">نام</th>
                        <th style="text-align:right;">کد ملی</th>
                        <th style="text-align:right;">شماره همراه</th>
                        <th style="width:140px;"></th>
                    </tr>
                </thead>
                <tbody>
                    ${clients.map(c => `
                        <tr>
                            <td style="padding:.6rem .75rem .6rem 0;">
                                <div class="font-black text-sm" style="color:var(--text-main);">${escapeHtml(displayName(c))}</div>
                            </td>
                            <td class="en font-bold" style="padding:.6rem 0;color:var(--text-main);text-align:right;" dir="ltr">${escapeHtml(c.national_id) || '—'}</td>
                            <td class="en font-bold" style="padding:.6rem 0;color:var(--text-main);text-align:right;" dir="ltr">${escapeHtml(c.phone) || '—'}</td>
                            <td style="padding:.6rem 0;">
                                <span class="flex items-center gap-1.5 justify-end">
                                    <button onclick="openClientProfile('${c.id}')" class="text-xs font-bold px-3 py-1.5 rounded-lg transition" style="background:var(--card-surface);color:var(--accent);border:1px solid var(--border-color);">مشاهده</button>
                                    <button onclick="deleteClient('${c.id}')" title="حذف مشتری" class="text-xs font-bold px-2 py-1.5 rounded-lg transition" style="background:var(--card-surface);color:#f87171;border:1px solid var(--border-color);">🗑</button>
                                </span>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>`;
    }
}

let currentClientDetailId = null;
let invoiceDraft = [];   // [{description, quantity, line_total_toman, job_id}] -- built up before POSTing to /invoices
// The activity list's own computed rows from the last render -- lets the
// bulk action bar (create invoice / delete / edit fields) below look up a
// checked row's current type/title/price without a second fetch.
let lastActivityRows = [];
let editWorkRecordTarget = null;   // { type, id } while editWorkRecordModal is open

/* ============ SECTION: CLIENT DETAIL + DRAFT INVOICE ============
   Related persons, jobs list, notes, and the draft-invoice builder. ============ */
async function openClientDetail(clientId) {
    currentClientDetailId = clientId;
    invoiceDraft = [];
    draftWholeInvoiceUrgencyChecked = false;
    draftWholeInvoiceUrgencyPercent = 0;
    syncDraftWholeInvoiceUrgencyUI();
    document.getElementById('clientDetailModal').classList.remove('hidden');
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/clients/${clientId}`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const c = await res.json();

        document.getElementById('cd-name').textContent = `${c.first_name} ${c.last_name}`;
        document.getElementById('cd-subtitle').textContent = c.father_name ? `فرزند ${c.father_name}` : '';
        document.getElementById('cd-passport').textContent = c.passport_number || '—';
        document.getElementById('cd-national').textContent = c.national_id || '—';
        document.getElementById('cd-phone').textContent = c.phone || '—';
        document.getElementById('cd-email').textContent = c.email || '—';
        document.getElementById('cd-notes').value = c.notes || '';
        // cd-job-count's header was replaced by the combined activity
        // list's own count (cd-activity-count, set in renderClientActivityList).

        const related = c.related_persons || [];
        document.getElementById('cd-related-count').textContent = related.length;
        const relatedBox = document.getElementById('cd-related-list');
        relatedBox.innerHTML = !related.length
            ? `<div class="text-xs text-center py-3" style="color:var(--text-muted);">// نفر مرتبطی ثبت نشده</div>`
            : related.map(r => `
                <div class="flex items-center justify-between p-2.5 rounded-lg text-xs" style="background:var(--bg-main);border:1px solid var(--border-subtle);">
                    <span class="en" style="color:var(--text-main);">${escapeHtml(r.first_name)} ${escapeHtml(r.last_name)}</span>
                    <span class="flex items-center gap-2">
                        <span class="en" style="color:var(--text-muted);">کد ملی: ${escapeHtml(r.national_id) || '—'}</span>
                        <button onclick="removeRelatedPerson('${(r.national_id||'').replace(/'/g,"")}')" style="color:#f87171;background:none;border:none;cursor:pointer;font-weight:700;">حذف ✕</button>
                    </span>
                </div>`).join('');

        renderClientActivityList(c.sanam_documents || [], c.office_jobs || []);

        renderDraftRows();
        await renderClientInvoices(clientId);
        workWeekStart = startOfPersianWeek(new Date());
        setWorkOrderTypeFilter(null);
    } catch (e) {
        showToast('خطا در دریافت اطلاعات مشتری.');
    }
}

// ── Combined activity list: Sanam-imported documents + عملکرد دفتر jobs ──
// One merged, chronological, color-coded list a translator can check items
// in directly onto the invoice draft below. Same isProfilePageOpen() prefix
// convention as renderClientInvoices()/updateDraftTotal(), since this
// renders into whichever of the two client-detail views (full-window
// profile page, or the older modal) is actually open. AI-pipeline jobs
// (ترجمه ماشینی) are deliberately never included here -- they interfere
// with the Sanam billing workflow.
const ACTIVITY_CATEGORY_COLORS = { sanam: '#38bdf8', manual: '#fbbf24', office_job: '#a78bfa' };

function activityRowKey(type, id) { return `${type}:${id}`; }

// Checking a box only marks a row PENDING -- it does NOT touch
// invoiceDraft (and so doesn't show up in the editable پیش‌نویس فاکتور
// panel) until the bulk bar's "ثبت پیش‌نویس فاکتور" button actually
// commits the pending selection (see commitCheckedActivityToDraft()).
// Keeping this as its own Set, rather than deriving "checked" purely
// from invoiceDraft membership the way this used to work, is what makes
// that two-step possible.
let checkedActivityKeys = new Set();

// True once a row has actually been committed into invoiceDraft (as
// opposed to merely pending in checkedActivityKeys) -- a checkbox shows
// checked for either state (see the checkbox markup in
// renderClientActivity()), but only a committed row has a corresponding
// draft row to remove on uncheck.
function isActivityInDraft(key) {
    return invoiceDraft.some(row => row._source_key === key);
}

function toggleActivitySelection(type, id, checked) {
    const key = activityRowKey(type, id);
    if (checked) {
        checkedActivityKeys.add(key);
    } else {
        checkedActivityKeys.delete(key);
        // Already committed to the draft (the user had clicked "ثبت
        // پیش‌نویس فاکتور" earlier, then came back and unchecked this one
        // row) -- unchecking still removes it from the editable panel,
        // same convenience the old single-step toggle had.
        if (isActivityInDraft(key)) {
            invoiceDraft = invoiceDraft.filter(row => row._source_key !== key);
            renderDraftRows();
        }
    }
    updateActivityBulkBar();
}

// The bulk bar's "📝 ثبت پیش‌نویس فاکتور" button -- moves every currently
// PENDING (checked, not yet committed) row into invoiceDraft in one go,
// then clears the pending set (they're committed now, not pending
// anymore) so the bulk bar hides and attention shifts to the editable
// پیش‌نویس فاکتور panel below, where the translator can add نرخنامه rows,
// تمبر, etc. before the panel's own, unchanged "ثبت فاکتور" actually
// submits (see submitDraftInvoice()).
function commitCheckedActivityToDraft() {
    let committedAny = false;
    checkedActivityKeys.forEach(key => {
        if (isActivityInDraft(key)) return;  // already committed from an earlier click
        const row = lastActivityRows.find(r => activityRowKey(r.type, r.id) === key);
        if (!row) return;
        // sanam_document_id links back to an imported-but-unbilled Sanam
        // work item (see clients.py's _get_sanam_documents); office_job_id
        // links back to a logged عملکرد دفتر item (office_jobs.py) -- both
        // get marked billed (invoice_id) once the invoice is actually
        // created, so neither is offered again for a second invoice.
        const draftRow = {
            description: row.title, quantity: 1, unit_price_toman: row.price || 0,
            job_id: null,
            sanam_document_id: row.type === 'sanam' ? row.id : null,
            office_job_id: row.type === 'office_job' ? row.id : null,
            _source_key: key,
        };
        // When the عملکرد دفتر item was itself logged against a نرخنامه
        // catalog item, carry its exact quantity breakdown over so the
        // resulting invoice row is a live نرخنامه-linked row (quantity
        // controls + auto-recompute) instead of a frozen manual price.
        if (row.type === 'office_job' && row.priceCatalogItemId) {
            draftRow._mypl_item_id = row.priceCatalogItemId;
            draftRow._mypl_base_qty = row.baseQuantity || 0;
            draftRow._mypl_extra_qtys = (row.extraQuantities || []).slice();
            draftRow._mypl_mohr_qty = row.mohrQuantity || 0;
            myplRecomputeRowPrice(draftRow);
        }
        invoiceDraft.push(draftRow);
        committedAny = true;
    });
    checkedActivityKeys.clear();
    if (committedAny) renderDraftRows();
    updateActivityBulkBar();
}

// ── Bulk action bar: create invoice / delete / edit fields ──────────────
// Appears above the activity list the moment any row is checked, acting
// on whichever activity-list rows are currently PENDING (checked, not
// yet committed to invoiceDraft -- see checkedActivityKeys). "ثبت
// پیش‌نویس فاکتور" moves them into the editable پیش‌نویس فاکتور panel
// (commitCheckedActivityToDraft()); delete/edit act on the underlying
// job/sanam record itself, not a draft copy.
function checkedActivityRows() {
    return lastActivityRows.filter(r => checkedActivityKeys.has(activityRowKey(r.type, r.id)));
}

function updateActivityBulkBar() {
    ['cd', 'cp'].forEach(prefix => {
        const bar = document.getElementById(`${prefix}-activity-bulk-bar`);
        if (!bar) return;
        const checked = checkedActivityRows();
        if (!checked.length) { bar.classList.add('hidden'); return; }
        bar.classList.remove('hidden');
        const countEl = document.getElementById(`${prefix}-activity-bulk-count`);
        if (countEl) countEl.textContent = `${checked.length.toLocaleString()} مورد انتخاب شده`;

        // Every checkable row (sanam or unbilled office_job -- see
        // `checkable` in renderClientActivityList()) is deletable via this
        // bulk flow, so the delete button never needs disabling here.
        // Editing multiple different rows' fields in one form doesn't make
        // sense -- only enabled for exactly one checked row -- and office_job
        // rows have no field-editor UI built for this modal (their fields
        // come from نرخنامه's own catalog shape, not free-text), so edit
        // stays disabled whenever one is selected.
        const editBtn = document.getElementById(`${prefix}-activity-bulk-edit`);
        if (editBtn) {
            const single = checked.length === 1 && checked[0].type !== 'office_job';
            editBtn.style.opacity = single ? '1' : '.45';
            editBtn.style.cursor = single ? 'pointer' : 'not-allowed';
            editBtn.title = single ? '' : (checked.length === 1 ? 'این مورد از اینجا قابل ویرایش نیست.' : 'برای ویرایش، فقط یک مورد را انتخاب کنید.');
        }
    });
}

// Re-fetches just the jobs/sanam_documents for the open client and
// ── Linking Sanam-imported works to the same works entered by hand ──────
// (DeepT-Core's sanam_links.py). An office that both enters works in عملکرد
// and imports the Sanam Excel would otherwise see each work twice, with the
// Sanam copy stuck at «فاکتور نشده» after the hand-entered copy is invoiced.
let lastClientLinkableJobs = [];

async function _sanamLinkRequest(method, path, body) {
    const res = await fetch(`${CORE}/office-jobs/${path}`, {
        method,
        headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'خطای سرور');
    return data;
}

function openSanamLinkPicker(sanamDocId) {
    const doc = lastActivityRows.find(r => r.type === 'sanam' && r.id === sanamDocId);
    if (!doc) return;
    document.getElementById('sanamLinkPicker')?.remove();
    const jobs = [...lastClientLinkableJobs].sort((a, b) => {
        const docDay = new Date(any_date_iso(doc.date));
        const gap = j => Math.abs(new Date(String(j.job_date).slice(0, 10)) - docDay) || 0;
        return gap(a) - gap(b);
    });
    const wrap = document.createElement('div');
    wrap.id = 'sanamLinkPicker';
    wrap.className = 'modal-overlay fixed inset-0 z-[80] flex items-center justify-center p-4';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML = `
      <div class="w-full max-w-md p-5 max-h-full overflow-y-auto" style="background:var(--card-surface);border:1px solid var(--border-color);border-radius:1rem;">
        <div class="flex items-center justify-between mb-2">
          <h3 class="text-sm font-black" style="color:var(--text-main);">🔗 این کار سنام همان کدام کار دستی است؟</h3>
          <button type="button" data-sanam-picker-close aria-label="بستن" style="color:var(--text-muted);background:none;border:none;cursor:pointer;font-size:1.1rem;">✕</button>
        </div>
        <p class="text-[11px] mb-3" style="color:var(--text-muted);line-height:1.9;">کار سنام: <b style="color:var(--text-main);">${escapeHtml(doc.title || '—')}</b> · ${escapeHtml(formatIsoAsJalaliDisplay(any_date_iso(doc.date)) || String(doc.date || '').slice(0, 10))}<br>بعد از وصل شدن، این کار فقط یک بار شمرده می‌شود و فاکتورِ کار دستی را دنبال می‌کند.</p>
        <div class="flex flex-col gap-2">
          ${jobs.map(j => `<button type="button" data-sanam-pick-job="${escapeHtml(j.id)}" class="text-right p-2.5 rounded-lg text-xs" style="background:var(--bg-main);border:1px solid var(--border-subtle);color:var(--text-main);cursor:pointer;">
              <b>${escapeHtml(j.description || OFFICE_JOB_TYPE_FA[j.job_type] || 'ترجمه')}</b>
              <span style="color:var(--text-muted);"> · ${escapeHtml(OFFICE_JOB_TYPE_FA[j.job_type] || '')} · ${escapeHtml(formatIsoAsJalaliDisplay(String(j.job_date || '').slice(0, 10)) || '')}</span>
              ${j.invoice_id ? '<span class="status-pill" style="color:#4ade80;background:#4ade801f;">فاکتور شده</span>' : ''}
            </button>`).join('')}
        </div>
        <p id="sanamLinkPickerStatus" role="status" class="text-[11px] mt-3" style="color:#f87171;"></p>
      </div>`;
    wrap.dataset.sanamDoc = sanamDocId;
    document.body.appendChild(wrap);
}

// Sanam's request_date is Shamsi ("1405/09/10"); everything else is ISO.
function any_date_iso(value) {
    const v = String(value || '');
    if (/^\d{4}\/\d{1,2}\/\d{1,2}/.test(v)) {
        const [jy, jm, jd] = v.split(/[\s/]/).slice(0, 3).map(Number);
        try { return fmtWeekISO(jalaliToGregorian(jy, jm, jd)); } catch (e) { return ''; }
    }
    return v.slice(0, 10);
}

async function linkSanamToJob(sanamDocId, jobId) {
    try {
        await _sanamLinkRequest('POST', 'sanam-links', { sanam_document_id: sanamDocId, office_job_id: jobId });
        document.getElementById('sanamLinkPicker')?.remove();
        showToast('✅ کار سنام به کار دستی وصل شد.');
        await _refetchClientActivity(currentClientDetailId);
    } catch (e) {
        const status = document.getElementById('sanamLinkPickerStatus');
        if (status) status.textContent = '❌ ' + e.message;
    }
}

async function unlinkSanamDoc(sanamDocId) {
    if (!confirm('این کار سنام از کار دستی جدا شود؟ دوباره جداگانه «فاکتور نشده» نشان داده می‌شود.')) return;
    try {
        await _sanamLinkRequest('DELETE', `sanam-links/${encodeURIComponent(sanamDocId)}`);
        showToast('کار سنام جدا شد.');
        await _refetchClientActivity(currentClientDetailId);
    } catch (e) {
        showToast('❌ ' + e.message);
    }
}

// Links every clear pair (same client, matching date and document) for one
// client, or for the whole office when clientId is empty.
async function autoMatchSanam(clientId, btn) {
    if (btn) btn.disabled = true;
    try {
        const q = clientId ? `?client_id=${encodeURIComponent(clientId)}` : '';
        const r = await _sanamLinkRequest('POST', `sanam-match${q}`);
        // Leftovers are mostly works recorded only in Sanam -- not every
        // Sanam work has a hand-entered twin -- so don't push staff to link them.
        const rest = r.unmatched
            ? `${toPersianDigits(r.unmatched)} کار سنام جدا ماند؛ اگر یکی همان کار دستی است، با 🔗 وصلش کنید، وگرنه همان‌طور بماند`
            : '';
        showToast(r.linked
            ? `✅ ${toPersianDigits(r.linked)} کار سنام به کار دستی‌اش وصل شد${rest ? ` · ${rest}` : ''}.`
            : (rest ? `جفت مطمئنی پیدا نشد · ${rest}.` : 'کار سنامِ وصل‌نشده‌ای نیست.'));
        if (clientId) await _refetchClientActivity(clientId);
        else { await loadOfficeJobsStats(); if (typeof loadOfficeIncome === 'function') loadOfficeIncome(); }
    } catch (e) {
        showToast('❌ ' + e.message);
    } finally {
        if (btn) btn.disabled = false;
    }
}

document.addEventListener('click', e => {
    const link = e.target.closest('[data-sanam-link]');
    if (link) { openSanamLinkPicker(link.dataset.sanamLink); return; }
    const unlink = e.target.closest('[data-sanam-unlink]');
    if (unlink) { e.stopPropagation(); unlinkSanamDoc(unlink.dataset.sanamUnlink); return; }
    const pick = e.target.closest('[data-sanam-pick-job]');
    if (pick) { linkSanamToJob(pick.closest('#sanamLinkPicker').dataset.sanamDoc, pick.dataset.sanamPickJob); return; }
    if (e.target.closest('[data-sanam-picker-close]') || e.target.id === 'sanamLinkPicker') document.getElementById('sanamLinkPicker')?.remove();
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') document.getElementById('sanamLinkPicker')?.remove();
});

// re-renders the activity list -- unlike openClientDetail/openClientProfile,
// this leaves invoiceDraft untouched (aside from whatever the caller already
// removed/updated), so an unrelated manually-typed draft row or a still-
// checked other item survives a delete/edit of one record.
async function _refetchClientActivity(clientId) {
    if (!clientId) return;
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/clients/${clientId}`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const c = await res.json();
        renderClientActivityList(c.sanam_documents || [], c.office_jobs || []);
    } catch (e) {
        showToast('خطا در به‌روزرسانی سابقهٔ مشتری.');
    }
}

async function bulkDeleteCheckedActivityRows() {
    const checked = checkedActivityRows();
    if (!checked.length) return;
    if (!confirm(`${checked.length} رکورد برای همیشه حذف شود؟ این کار قابل بازگشت نیست.`)) return;

    const token = localStorage.getItem('deept_token');
    let failed = 0;
    for (const row of checked) {
        try {
            const url = row.type === 'office_job'
                ? `${CORE}/office-jobs/${row.id}`
                : `${CORE}/invoices/sanam-documents/${row.id}`;
            const res = await fetch(url, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}` },
            });
            if (!res.ok) { failed++; continue; }
            invoiceDraft = invoiceDraft.filter(r => r._source_key !== activityRowKey(row.type, row.id));
        } catch (e) {
            failed++;
        }
    }
    renderDraftRows();
    await _refetchClientActivity(currentClientDetailId);
    showToast(failed ? `⚠️ ${failed} مورد حذف نشد (احتمالاً قبلاً در فاکتوری استفاده شده).` : '✅ رکورد(ها) حذف شد.');
}

function openEditWorkRecordModalForSelection() {
    const checked = checkedActivityRows();
    if (checked.length !== 1) {
        showToast(checked.length ? '⚠️ برای ویرایش، فقط یک مورد را انتخاب کنید.' : '⚠️ ابتدا یک مورد را انتخاب کنید.');
        return;
    }
    if (checked[0].type === 'office_job') {
        showToast('⚠️ این مورد از اینجا قابل ویرایش نیست.');
        return;
    }
    openEditWorkRecordModal(checked[0].type, checked[0].id);
}

function openEditWorkRecordModal(type, id) {
    const row = lastActivityRows.find(r => r.type === type && String(r.id) === String(id));
    if (!row) return;
    editWorkRecordTarget = { type, id };

    const fieldsBox = document.getElementById('edit-work-record-fields');
    if (type === 'job') {
        fieldsBox.innerHTML = `
            <label class="text-xs font-bold block mb-1" style="color:var(--text-main);">قیمت (تومان)</label>
            <input type="number" id="ewr-price" class="auth-input en w-full" dir="ltr" value="${row.price || 0}">
            <p class="text-[11px] mt-2" style="color:var(--text-muted);">فقط قیمت این سفارش قابل ویرایش است -- نوع سند تغییر نمی‌کند.</p>`;
    } else {
        fieldsBox.innerHTML = `
            <label class="text-xs font-bold block mb-1" style="color:var(--text-main);">شرح</label>
            <input type="text" id="ewr-description" class="auth-input w-full" value="${(row.title || '').replace(/"/g, '&quot;')}">
            <label class="text-xs font-bold block mb-1 mt-2.5" style="color:var(--text-main);">تعداد کپی</label>
            <input type="number" id="ewr-copies" class="auth-input en w-full" dir="ltr" min="1" value="${row.copies || 1}">
            <label class="text-xs font-bold block mb-1 mt-2.5" style="color:var(--text-main);">قیمت (تومان)</label>
            <input type="number" id="ewr-price" class="auth-input en w-full" dir="ltr" value="${row.price || 0}">
            <label class="text-xs font-bold block mb-1 mt-2.5" style="color:var(--text-main);">تاریخ درخواست</label>
            <input type="text" id="ewr-date" class="auth-input w-full" value="${(row.date || '').replace(/"/g, '&quot;')}">`;
    }
    document.getElementById('editWorkRecordModal').classList.remove('hidden');
}

function closeEditWorkRecordModal() {
    editWorkRecordTarget = null;
    document.getElementById('editWorkRecordModal').classList.add('hidden');
}

async function submitEditWorkRecord() {
    if (!editWorkRecordTarget) return;
    const { type, id } = editWorkRecordTarget;
    const token = localStorage.getItem('deept_token');

    let url, body;
    if (type === 'job') {
        url = `${CORE}/jobs/${id}/fields`;
        body = { price_toman: parseInt(document.getElementById('ewr-price').value, 10) || 0 };
    } else {
        url = `${CORE}/invoices/sanam-documents/${id}`;
        body = {
            description: document.getElementById('ewr-description').value.trim(),
            copies: parseInt(document.getElementById('ewr-copies').value, 10) || 1,
            price_toman: parseInt(document.getElementById('ewr-price').value, 10) || 0,
            request_date: document.getElementById('ewr-date').value.trim() || null,
        };
    }

    try {
        const res = await fetch(url, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail || 'خطای سرور'); }

        // A row already checked into the draft keeps stale values (they
        // were snapshotted at check-time) unless refreshed here too.
        const draftRow = invoiceDraft.find(r => r._source_key === activityRowKey(type, id));
        if (draftRow) {
            if (body.description !== undefined) draftRow.description = body.description;
            draftRow.unit_price_toman = body.price_toman;
            renderDraftRows();
        }

        closeEditWorkRecordModal();
        showToast('✅ رکورد ویرایش شد.');
        await _refetchClientActivity(currentClientDetailId);
    } catch (e) {
        showToast(`❌ ${e.message || 'ویرایش ناموفق بود.'}`);
    }
}

// The full-window profile page (cp-) shows this as a real <table> (it has
// the width for real columns); the older, narrower client-detail modal
// (cd-) keeps the original compact card-row layout, which is what it has
// room for. Both read from the same computed `rows` array below.
const ACTIVITY_PAGE_SIZE = 25;
let activityListQuery = '';
let activityListPage = 1;

// Office jobs have no stored price of their own (office_jobs.py never had
// one, by design) -- this mirrors myplRecomputeRowPrice's formula exactly,
// just reading straight off the row's own catalog link/quantities instead
// of a draft row, so the activity list and عملکرد tab can show a live
// estimate of what it would currently bill at نرخنامه's rates. A سایر row
// (no price_catalog_item_id) has nothing to estimate from -- 0, same as
// an untouched manual row.
function estimateOfficeJobPrice(j) {
    const itemId = j.price_catalog_item_id;
    if (!itemId || !PRICE_CATALOG_BY_ID[itemId]) return 0;
    let total = (j.base_quantity || 0) * myplEffective(itemId, 'base');
    myplEffectiveExtras(itemId).forEach((ex, i) => {
        total += ((j.extra_quantities || [])[i] || 0) * ex.price;
    });
    if (!PINNED_ITEM_IDS.has(itemId)) {
        total += (j.mohr_quantity || 0) * myplEffective(MOHR_BARABAR_ASL_ITEM_ID, 'base');
    }
    return total;
}

// "ترجمه ماشینی" (AI-pipeline translation_jobs) rows no longer show up
// here at all -- mixing them in was interfering with the Sanam billing
// workflow. This function now only ever receives sanamDocs/officeJobs.
function renderClientActivityList(sanamDocs, officeJobs) {
    const prefix = isProfilePageOpen() ? 'cp' : 'cd';
    const box = document.getElementById(prefix + '-activity-list');
    const countEl = document.getElementById(prefix + '-activity-count');
    if (!box) return;

    const rows = [];
    // A Sanam row linked to a hand-entered office job (DeepT-Core's
    // sanam_links.py) is the same work: shown once, as that job, with the
    // Sanam stamp number and an unlink button.
    const linkedByJob = {};
    (sanamDocs || []).forEach(d => { if (d.office_job_id) linkedByJob[d.office_job_id] = d; });
    lastClientLinkableJobs = (officeJobs || []).filter(j => !linkedByJob[j.id] && j.job_type !== 'motafarreghe');
    (sanamDocs || []).filter(d => !d.office_job_id).forEach(d => {
        rows.push({
            type: 'sanam', id: d.id, date: d.request_date || d.created_at,
            title: d.description, copies: d.copies || 1,
            price: d.price_toman || 0, trackingCode: d.tracking_code,
            // Already attached to an invoice -- don't offer it for a second one.
            checkable: !d.invoice_id, billed: !!d.invoice_id,
        });
    });
    // عملکرد دفتر (office_jobs.py) -- CAN become an invoice line item now
    // (see invoices.py's _link_office_jobs), same checkbox/billing
    // treatment as سنام above. Carries its own catalog link/quantities so
    // commitCheckedActivityToDraft can build a full نرخنامه-linked draft
    // row from it (live price, quantity controls) rather than a flat
    // manual one.
    (officeJobs || []).forEach(j => {
        rows.push({
            type: 'office_job', id: j.id, date: j.job_date,
            title: j.description || OFFICE_JOB_TYPE_FA[j.job_type] || 'ترجمه',
            jobKind: j.job_type, price: estimateOfficeJobPrice(j),
            checkable: !j.invoice_id, billed: !!j.invoice_id,
            sanamDoc: linkedByJob[j.id] || null,
            priceCatalogItemId: j.price_catalog_item_id, baseQuantity: j.base_quantity,
            extraQuantities: j.extra_quantities, mohrQuantity: j.mohr_quantity,
        });
    });
    rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    lastActivityRows = rows;
    // A fresh fetch (new client opened, or a refresh after edit/delete) --
    // start back on page 1. The search box itself is left as the
    // translator typed it, so a refresh mid-search doesn't lose their
    // filter.
    activityListPage = 1;

    if (countEl) countEl.textContent = rows.length;
    if (prefix === 'cp') renderClientStats(rows);

    renderActivityListPage();
}

// The part of renderClientActivityList() that actually touches the DOM --
// split out so the search box and pagination controls can re-render just
// this, against the already-fetched lastActivityRows, without re-hitting
// the server. ACTIVITY_PAGE_SIZE caps one page at 25 rows; activityListQuery
// filters by title (document name / manual description) first, THEN pages
// the filtered result -- so searching always starts back on a full page 1
// of matches (see filterActivityList()).
function renderActivityListPage() {
    const prefix = isProfilePageOpen() ? 'cp' : 'cd';
    const box = document.getElementById(prefix + '-activity-list');
    if (!box) return;

    const query = activityListQuery.trim();
    const filtered = query
        ? lastActivityRows.filter(r => (r.title || '').toLowerCase().includes(query.toLowerCase()))
        : lastActivityRows;

    if (!filtered.length) {
        const emptyMsg = query ? '// موردی با این نام یافت نشد' : '// بدون سابقه پروژه یا سند';
        box.innerHTML = prefix === 'cp'
            ? `<tr><td colspan="6" class="text-xs text-center py-4" style="color:var(--text-muted);">${emptyMsg}</td></tr>`
            : `<div class="text-xs text-center py-4" style="color:var(--text-muted);">${emptyMsg}</div>`;
        renderActivityListPagination(prefix, 0, 0);
        updateActivityBulkBar();
        return;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / ACTIVITY_PAGE_SIZE));
    activityListPage = Math.min(Math.max(1, activityListPage), totalPages);
    const start = (activityListPage - 1) * ACTIVITY_PAGE_SIZE;
    const pageRows = filtered.slice(start, start + ACTIVITY_PAGE_SIZE);

    box.innerHTML = pageRows.map(r => {
        const color = r.type === 'office_job' ? (OFFICE_JOB_TYPE_COLORS[r.jobKind] || ACTIVITY_CATEGORY_COLORS.office_job) : ACTIVITY_CATEGORY_COLORS[r.type];
        const rowKey = activityRowKey(r.type, r.id);
        const checked = checkedActivityKeys.has(rowKey) || isActivityInDraft(rowKey);
        const st = r.billed ? { text: 'فاکتور شده', color: '#4ade80' } : null;
        const sanamLinkTag = r.sanamDoc
            ? ` <span class="status-pill" title="همین کار در سنام هم ثبت شده" style="color:#38bdf8;background:#38bdf81f;">سنام ✓ ${r.sanamDoc.stamp_number ? 'تمبر ' + escapeHtml(String(r.sanamDoc.stamp_number)) : ''}<button type="button" data-sanam-unlink="${escapeHtml(r.sanamDoc.id)}" title="جدا کردن از کار سنام" style="margin-inline-start:4px;background:none;border:none;color:inherit;cursor:pointer;font-weight:900;">×</button></span>`
            : '';
        const linkBtn = r.type === 'sanam' && !r.billed && lastClientLinkableJobs.length
            ? ` <button type="button" data-sanam-link="${escapeHtml(r.id)}" class="status-pill" title="فقط اگر همین مدرک دستی هم در عملکرد ثبت شده" style="color:var(--accent);background:var(--bg-main);border:1px solid var(--border-subtle);cursor:pointer;">🔗 همان کار دستی</button>`
            : '';
        const idBadge = r.type === 'office_job'
            ? `<span style="color:var(--text-muted);font-size:.65rem;">${escapeHtml(OFFICE_JOB_TYPE_FA[r.jobKind] || r.jobKind)}</span>${sanamLinkTag}`
            : (r.trackingCode ? `<span class="en" style="color:var(--text-muted);font-size:.65rem;">کد پیگیری ${escapeHtml(r.trackingCode)}</span>` : '') + linkBtn;
        const dateStr = r.date ? escapeHtml(String(r.date).slice(0, 10)) : '—';
        const dotTitle = r.type === 'sanam' ? 'وارد شده از سنام' : (r.type === 'office_job' ? (OFFICE_JOB_TYPE_FA[r.jobKind] || 'عملکرد') : 'ردیف دستی');
        const checkboxEl = `<input type="checkbox" ${checked ? 'checked' : ''} ${r.checkable ? '' : 'disabled'}
            data-activity-key="${escapeHtml(rowKey)}"
            onchange='toggleActivitySelection(${JSON.stringify(r.type)}, ${JSON.stringify(r.id)}, this.checked)'
            style="width:15px;height:15px;accent-color:${color};flex-shrink:0;cursor:${r.checkable ? 'pointer' : 'not-allowed'};">`;
        const pillEl = st ? `<span class="status-pill" style="color:${st.color};background:${st.color}1f;">${st.text}</span>` : '';
        // cp's single merged cell picks exactly one of pill/checkbox; cd's
        // narrow layout instead shows the checkbox AND the pill as two
        // separate elements (its own pre-existing layout), so it must not
        // also get the pill folded into this one.
        const cpActionCell = r.billed ? pillEl : checkboxEl;

        if (prefix === 'cp') {
            return `<tr>
                <td style="padding:.6rem;"><span title="${dotTitle}" style="width:9px;height:9px;border-radius:50%;background:${color};display:inline-block;"></span></td>
                <td style="padding:.6rem;color:var(--text-main);font-weight:700;">${escapeHtml(r.title)}</td>
                <td class="en" style="padding:.6rem;color:var(--text-muted);">${idBadge || '—'}</td>
                <td class="en" style="padding:.6rem;color:var(--text-muted);">${dateStr}</td>
                <td class="en font-bold" style="padding:.6rem;color:var(--accent);">${r.price ? r.price.toLocaleString() + ' ت' : '—'}</td>
                <td style="padding:.6rem;text-align:center;">${cpActionCell}</td>
            </tr>`;
        }
        return `<div class="flex items-center gap-2.5 p-2.5 rounded-lg text-xs" style="background:var(--bg-main);border:1px solid var(--border-subtle);border-inline-start:3px solid ${color};">
            <span title="${dotTitle}" style="width:9px;height:9px;border-radius:50%;background:${color};display:inline-block;flex-shrink:0;"></span>
            ${checkboxEl}
            <span class="flex-1" style="color:var(--text-main);">${escapeHtml(r.title)}</span>
            ${idBadge}
            <span class="en shrink-0" style="color:var(--text-muted);">${dateStr}</span>
            <span class="en font-bold shrink-0" style="color:var(--accent);width:80px;text-align:left;">${r.price ? r.price.toLocaleString() + ' ت' : '—'}</span>
            ${pillEl}
        </div>`;
    }).join('');
    renderActivityListPagination(prefix, activityListPage, totalPages);
    updateActivityBulkBar();
}

function renderActivityListPagination(prefix, page, totalPages) {
    const el = document.getElementById(prefix + '-activity-pagination');
    if (!el) return;
    if (totalPages <= 1) { el.innerHTML = ''; return; }
    el.innerHTML = `
        <button type="button" onclick="goToActivityPage(${page - 1})" ${page <= 1 ? 'disabled' : ''} class="text-[11px] font-bold px-2.5 py-1 rounded-lg transition" style="background:var(--card-surface);color:var(--text-main);border:1px solid var(--border-subtle);opacity:${page <= 1 ? '.45' : '1'};">→ قبلی</button>
        <span class="text-[11px]" style="color:var(--text-muted);">صفحهٔ ${page.toLocaleString('fa-IR')} از ${totalPages.toLocaleString('fa-IR')}</span>
        <button type="button" onclick="goToActivityPage(${page + 1})" ${page >= totalPages ? 'disabled' : ''} class="text-[11px] font-bold px-2.5 py-1 rounded-lg transition" style="background:var(--card-surface);color:var(--text-main);border:1px solid var(--border-subtle);opacity:${page >= totalPages ? '.45' : '1'};">بعدی ←</button>`;
}

function goToActivityPage(page) {
    activityListPage = page;
    renderActivityListPage();
}

function filterActivityList(prefix) {
    const input = document.getElementById(prefix + '-activity-search');
    activityListQuery = input ? input.value : '';
    activityListPage = 1;
    renderActivityListPage();
}

// Quick-glance numbers above the profile's activity table.
function renderClientStats(rows) {
    const countEl = document.getElementById('cp-stat-count');
    const revenueEl = document.getElementById('cp-stat-revenue');
    const pendingEl = document.getElementById('cp-stat-pending');
    const lastEl = document.getElementById('cp-stat-last');
    if (!countEl) return;

    const revenue = rows.reduce((sum, r) => sum + (r.price || 0), 0);
    const last = rows.length ? (rows[0].date || '').slice(0, 10) : '';

    countEl.textContent = rows.length;
    revenueEl.textContent = revenue.toLocaleString();
    // "در حال پردازش" was the AI-pipeline job queue state; this list no
    // longer carries any job rows (see renderClientActivityList), so
    // there's nothing left that can be "in progress" here.
    pendingEl.textContent = '0';
    lastEl.textContent = last || '—';
}

// Past invoices are purely historical records -- the پیش‌نویس فاکتور panel
// (addCustomInvoiceRow() and friends, below) is the only thing meant to feel
// like an active workbench. Collapsing this list to the 3 most recent by
// default, with a toggle for the rest, keeps a client with many invoices
// from burying the draft panel under a long pile of old ones. Collapses
// again whenever a DIFFERENT client is opened (lastInvoiceListClientId),
// but stays as the translator left it across same-client refreshes (e.g.
// after deleting one invoice).
const INVOICE_LIST_COLLAPSED_COUNT = 3;
let invoiceListExpanded = false;
let lastInvoiceListClientId = null;

async function renderClientInvoices(clientId) {
    if (clientId !== lastInvoiceListClientId) {
        invoiceListExpanded = false;
        lastInvoiceListClientId = clientId;
    }
    const profileOpen = isProfilePageOpen();
    const prefix = profileOpen ? 'cp' : 'cd';
    const box = document.getElementById(prefix + '-invoices-list');
    // Neither client-detail view is open -- e.g. the invoice-view modal was
    // opened from امور مالی دفتر's own فاکتورها tab, not from a client's
    // profile -- so there's no list here to refresh. Without this guard,
    // callers like saveInvoiceEdit() that fire-and-await this after a
    // successful PATCH would throw on the null box and show a false
    // "ذخیره ناموفق بود" toast for a save that actually succeeded.
    if (!box) return;
    const countEl = document.getElementById(prefix + '-invoice-count');
    const token = localStorage.getItem('deept_token');
    box.innerHTML = `<div class="text-xs text-center py-3" style="color:var(--text-muted);">در حال بارگذاری...</div>`;
    try {
        const res = await fetch(`${CORE}/invoices?client_id=${clientId}`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const invoices = await res.json();
        invoices.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
        if (countEl) countEl.textContent = invoices.length;
        if (!invoices.length) {
            box.innerHTML = `<div class="text-xs text-center py-4" style="color:var(--text-muted);">// بدون فاکتور ثبت‌شده</div>`;
            return;
        }
        const SOURCE_LABELS = { sanam_import: 'سنام', manual: 'دستی' };
        const TYPE_LABELS = {
            invoice:  { text: 'فاکتور',     color: '#4ade80' },
            proforma: { text: 'پیش‌فاکتور', color: '#fb923c' },
        };
        const visibleInvoices = invoiceListExpanded ? invoices : invoices.slice(0, INVOICE_LIST_COLLAPSED_COUNT);
        box.innerHTML = visibleInvoices.map(inv => {
            const t = TYPE_LABELS[inv.invoice_type] || TYPE_LABELS.invoice;
            const dateStr = (inv.issue_date || inv.created_at || '').slice(0, 10);
            // finalized_at (set once printed/emailed) is purely informational
            // now -- editing is always allowed, never locked by it.
            const sentBadge = inv.finalized_at
                ? `<span class="text-[10px] shrink-0" style="color:var(--text-muted);" title="قبلاً چاپ یا ایمیل شده">✓ ارسال‌شده</span>`
                : '';
            const actions = `<button onclick="event.stopPropagation();openInvoiceView('${inv.id}', true)" class="text-[10px] font-bold px-2 py-1 rounded-md shrink-0" style="background:var(--card-surface);color:var(--accent);border:1px solid var(--border-color);">✏️ ویرایش</button>
                <button onclick="event.stopPropagation();deleteInvoice('${inv.id}','${clientId}')" class="text-[10px] font-bold px-2 py-1 rounded-md shrink-0" style="background:var(--card-surface);color:#f87171;border:1px solid var(--border-color);">🗑 حذف</button>`;
            // payment_status only ever exists on a real فاکتور -- a
            // پیش‌فاکتور isn't a bill yet (see invoices.py's create_invoice/
            // update_payment_status), so it shows no payment badge/button at
            // all rather than a misleading "unpaid".
            const paymentBadge = inv.invoice_type === 'invoice'
                ? (inv.payment_status === 'paid'
                    ? `<button onclick="event.stopPropagation();toggleInvoicePaymentStatus('${inv.id}','${clientId}',false)" class="text-[10px] font-bold px-2 py-1 rounded-md shrink-0" style="background:#4ade8022;color:#4ade80;border:1px solid #4ade8055;" title="علامت‌گذاری به‌عنوان پرداخت‌نشده">✓ پرداخت‌شده</button>`
                    : `<button onclick="event.stopPropagation();toggleInvoicePaymentStatus('${inv.id}','${clientId}',true)" class="text-[10px] font-bold px-2 py-1 rounded-md shrink-0" style="background:#f8717122;color:#f87171;border:1px solid #f8717155;" title="علامت‌گذاری به‌عنوان پرداخت‌شده">پرداخت‌نشده</button>`)
                : '';
            return `
            <div onclick="openInvoiceView('${inv.id}')" class="p-2.5 rounded-lg text-xs cursor-pointer transition hover:opacity-80" style="background:var(--bg-main);border:1px solid var(--border-subtle);">
                <div class="flex items-center justify-between gap-2">
                    <span class="flex items-center gap-1.5" style="color:var(--text-main);">
                        🧾 ${inv.invoice_number ? `<span class="en" style="color:var(--text-muted);">#${inv.invoice_number}</span>` : ''}
                        <span class="status-pill" style="color:${t.color};background:${t.color}1f;">${t.text}</span>
                        ${SOURCE_LABELS[inv.source] || inv.source}${dateStr ? ' · ' + escapeHtml(dateStr) : ''}${inv.tracking_code ? ' · کد پیگیری ' + escapeHtml(inv.tracking_code) : ''}
                    </span>
                    <span class="flex items-center gap-2">
                        <span class="font-bold en" style="color:var(--accent);">${(inv.total_toman || 0).toLocaleString()} تومان</span>
                        ${sentBadge}
                        ${paymentBadge}
                        ${actions}
                    </span>
                </div>
            </div>`;
        }).join('') + (invoices.length > INVOICE_LIST_COLLAPSED_COUNT
            ? `<button type="button" onclick="toggleInvoiceListVisibility('${clientId}')" class="w-full text-center text-[11px] font-bold py-2 rounded-lg transition" style="background:var(--card-surface);color:var(--accent);border:1px dashed var(--border-color);">${
                invoiceListExpanded ? '▲ نمایش کمتر' : `▼ نمایش ${(invoices.length - INVOICE_LIST_COLLAPSED_COUNT).toLocaleString('fa-IR')} فاکتور قدیمی‌تر`
              }</button>`
            : '');
    } catch (e) {
        box.innerHTML = `<div class="text-xs text-center py-3" style="color:#f87171;">خطا در دریافت فاکتورها.</div>`;
    }
}

function toggleInvoiceListVisibility(clientId) {
    invoiceListExpanded = !invoiceListExpanded;
    renderClientInvoices(clientId);
}

async function deleteInvoice(invoiceId, clientId) {
    if (!confirm('این فاکتور برای همیشه حذف شود؟ این کار قابل بازگشت نیست.')) return;
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/invoices/${invoiceId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) throw new Error();
        showToast('✅ فاکتور حذف شد.');
        renderClientInvoices(clientId);
        // Any Sanam work item this invoice had billed is now unlinked and
        // billable again -- refresh the activity list so it shows up as
        // checkable instead of still marked "فاکتور شده".
        _refetchClientActivity(clientId);
    } catch (e) {
        showToast('❌ حذف فاکتور ناموفق بود.');
    }
}

async function toggleInvoicePaymentStatus(invoiceId, clientId, markPaid) {
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/invoices/${invoiceId}/payment-status`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ paid: markPaid })
        });
        if (!res.ok) throw new Error();
        showToast(markPaid ? '✅ فاکتور پرداخت‌شده علامت‌گذاری شد.' : 'وضعیت فاکتور به پرداخت‌نشده تغییر کرد.');
        renderClientInvoices(clientId);
    } catch (e) {
        showToast('❌ تغییر وضعیت پرداخت ناموفق بود.');
    }
}

// ── Invoice draft builder — prices are volatile enough (and one-off costs
// like هزینه پیک come up often enough) that every line, whether checked in
// from the activity list above or typed in from scratch, has to stay
// editable right up until the translator actually submits the invoice.
// Quantity × unit price, not just a flat total, since per-item costs
// (تمبر دادگستری, هر صفحه مهر وزارت خارجه, ...) commonly repeat several
// times in one order. ──────────────────────────────────────────────────

function addCustomInvoiceRow() {
    invoiceDraft.push({ description: '', quantity: 1, unit_price_toman: 0, job_id: null, sanam_document_id: null });
    renderDraftRows();
}

// نرخنامه picker -- a searchable dropdown (search <input> + a floating
// filtered list), same pattern as the document-type picker in the
// translation-pipeline stage (docTemplateSearch/docTemplateOptions). A
// plain <select> with 236 options in <optgroup>s only supports the
// browser's own prefix typeahead, not real keyword search across a list
// this long -- this instead filters by any keyword typed, anywhere in
// the label.
//
// There are three separate instances of this picker on screen at once
// (the client-detail invoice draft "cd", the full-profile-page invoice
// draft "cp", and an already-created invoice's edit view "ive"), so
// everything here is parameterized by `instance` rather than tripled.
function myplDropdownIds(instance) {
    return { search: `${instance}-mypl-search`, options: `${instance}-mypl-options` };
}

// Filters the full catalog by keyword (matching anywhere in the label,
// not just a prefix) and renders the results into `list`, calling
// `onSelect(itemId)` when one is clicked. Shared by the three
// add-a-row dropdowns above and the reprice-an-existing-row modal below
// -- both are "search the catalog, do something with what got picked",
// differing only in what "do something" means.
function renderMyPriceListMatches(list, query, onSelect) {
    list.innerHTML = '';

    const q = (query || '').trim();
    const matches = [];
    priceCatalogWithCustom().forEach(group => {
        group.items.forEach(item => {
            if (!q || item.label.includes(q)) matches.push(item);
        });
    });

    if (!matches.length) {
        const empty = document.createElement('div');
        empty.className = 'px-3 py-2 text-xs';
        empty.style.color = 'var(--text-muted)';
        empty.textContent = 'موردی یافت نشد';
        list.appendChild(empty);
        return;
    }

    // A blank query matches all 246 -- rendering every one of them just to
    // scroll past is wasted work; cap the list and nudge toward typing.
    const capped = matches.slice(0, 80);
    capped.forEach(item => {
        const row = document.createElement('div');
        row.className = 'px-3 py-2 text-sm cursor-pointer';
        row.style.fontFamily = "'Vazirmatn',sans-serif";
        row.textContent = `${item.label} (${item.base.toLocaleString()})`;
        row.addEventListener('mouseenter', () => { row.style.background = 'var(--accent-hover)'; });
        row.addEventListener('mouseleave', () => { row.style.background = ''; });
        row.addEventListener('click', () => onSelect(item.id));
        list.appendChild(row);
    });
    if (matches.length > capped.length) {
        const more = document.createElement('div');
        more.className = 'px-3 py-2 text-[10px] text-center';
        more.style.color = 'var(--text-muted)';
        more.textContent = `و ${(matches.length - capped.length).toLocaleString()} مورد دیگر — برای محدود کردن نتایج تایپ کنید`;
        list.appendChild(more);
    }
}

function renderMyPriceListDropdown(instance, query) {
    const list = document.getElementById(myplDropdownIds(instance).options);
    if (!list) return;
    renderMyPriceListMatches(list, query, (itemId) => selectMyPriceListItem(instance, itemId));
}

function filterMyPriceListDropdown(instance) {
    const { search } = myplDropdownIds(instance);
    const input = document.getElementById(search);
    if (!input) return;
    openMyPriceListDropdown(instance);
    renderMyPriceListDropdown(instance, input.value);
}

function openMyPriceListDropdown(instance) {
    const { search, options } = myplDropdownIds(instance);
    const input = document.getElementById(search);
    const list = document.getElementById(options);
    if (!input || !list) return;
    const rect = input.getBoundingClientRect();
    const availableBelow = window.innerHeight - rect.bottom - 12;
    const maxHeight = Math.max(160, Math.min(320, availableBelow));
    list.style.position = 'fixed';
    list.style.top = (rect.bottom + 4) + 'px';
    list.style.left = rect.left + 'px';
    list.style.width = Math.max(rect.width, 260) + 'px';
    list.style.maxHeight = maxHeight + 'px';
    list.style.overflowY = 'auto';
    list.classList.remove('hidden');
}

function closeMyPriceListDropdown(instance) {
    document.getElementById(myplDropdownIds(instance).options)?.classList.add('hidden');
}

['cd', 'cp', 'ive'].forEach(instance => {
    document.addEventListener('click', (e) => {
        const wrapper = document.getElementById(myplDropdownIds(instance).search)?.closest('.relative');
        if (wrapper && !wrapper.contains(e.target)) closeMyPriceListDropdown(instance);
    });
});

// ── Reprice an existing row from نرخنامه ──────────────────────────────
// A row that isn't نرخنامه-linked (a Sanam-imported job -- possibly
// carrying Sanam's own, out-of-date price -- a job's settled price, or
// one typed from scratch) has no live tie to نرخنامه at all. This lets
// the translator pick the matching catalog item and swap that one row's
// description/price for it, turning it into a normal نرخنامه-linked row
// (live price + quantity controls) from then on -- see the "🔄" button
// rendered in renderDraftRows()/renderInvoiceEditRows() for any row
// missing _mypl_item_id.
let myplRepriceTarget = null;  // { kind: 'draft'|'ive', idx } while the modal is open

function openMyPriceListRepriceModal(kind, idx) {
    myplRepriceTarget = { kind, idx };
    document.getElementById('myplRepriceModal').classList.remove('hidden');
    const search = document.getElementById('mypl-reprice-search');
    search.value = '';
    search.focus();
    filterMyPriceListRepriceModal();
}

function closeMyPriceListRepriceModal() {
    myplRepriceTarget = null;
    document.getElementById('myplRepriceModal').classList.add('hidden');
}

function filterMyPriceListRepriceModal() {
    const list = document.getElementById('mypl-reprice-results');
    const query = document.getElementById('mypl-reprice-search').value;
    renderMyPriceListMatches(list, query, applyMyPriceListReprice);
}

function applyMyPriceListReprice(itemId) {
    if (!myplRepriceTarget) return;
    const { kind, idx } = myplRepriceTarget;
    const items = kind === 'ive' ? (invoiceEditState && invoiceEditState.items) : invoiceDraft;
    const row = items && items[idx];
    if (!row) { closeMyPriceListRepriceModal(); return; }

    const item = PRICE_CATALOG_BY_ID[itemId];
    row.description = item.label;
    row._mypl_item_id = itemId;
    row._mypl_base_qty = 1;
    row._mypl_extra_qtys = new Array(myplEffectiveExtras(itemId).length).fill(0);
    row._mypl_mohr_qty = 0;
    myplRecomputeRowPrice(row);

    closeMyPriceListRepriceModal();
    if (kind === 'ive') renderInvoiceEditRows(); else renderDraftRows();
}

// Picking an item adds a draft row linked to that catalog item
// (_mypl_item_id), starting at 1×base + 0×extra. If the item has a
// variable component (baseUnit and/or extra), renderDraftRows()/
// renderInvoiceEditRows() show live "تعداد ..." inputs under the row for
// each one -- see myplRowQtyControlsHtml() and myplRecomputeRowPrice(). A
// flat, no-extra item (the common case) just adds instantly, no further
// input needed.
function selectMyPriceListItem(instance, itemId) {
    const item = PRICE_CATALOG_BY_ID[itemId];
    const row = {
        description: item.label, quantity: 1, unit_price_toman: 0,
        _mypl_item_id: itemId, _mypl_base_qty: 1,
        _mypl_extra_qtys: new Array(myplEffectiveExtras(itemId).length).fill(0),
        _mypl_mohr_qty: 0,
    };
    myplRecomputeRowPrice(row);

    if (instance === 'ive') {
        if (!invoiceEditState) return;
        row.line_total_toman = 0;
        invoiceEditState.items.push(row);
        renderInvoiceEditRows();
    } else {
        row.job_id = null;
        row.sanam_document_id = null;
        invoiceDraft.push(row);
        renderDraftRows();
    }

    const { search } = myplDropdownIds(instance);
    const input = document.getElementById(search);
    if (input) input.value = '';
    closeMyPriceListDropdown(instance);
}

// Deliberately never re-renders the row list on a plain edit -- rebuilding
// box.innerHTML while the very input the translator is typing into is
// part of that HTML would drop keyboard focus after every single
// keystroke (there's no way to type a 2-digit number if the box vanishes
// out from under the cursor after the first digit). Instead this patches
// just the two numbers that can change -- the row's displayed price (for
// a نرخنامه-linked row, where price is computed rather than typed) and
// its line total -- directly in the existing DOM.
// فوریت (urgency): a per-row surcharge percentage, applied only at the
// line-total stage -- the unit price itself (manual or نرخنامه-computed)
// is left alone, so "what's the base price" and "what did urgency add"
// both stay visible rather than getting baked irreversibly into one
// number. A whole-invoice surcharge (see draftWholeInvoiceUrgency*) is the
// same idea one level up, applied once to the sum of all line totals.
function rowLineTotal(row) {
    const base = (row.quantity || 0) * (row.unit_price_toman || 0);
    const pct = (row._urgency_checked && row._urgency_percent > 0) ? row._urgency_percent : 0;
    return pct > 0 ? Math.round(base * (1 + pct / 100)) : base;
}

let draftWholeInvoiceUrgencyChecked = false;
let draftWholeInvoiceUrgencyPercent = 0;

function draftLineSubtotal() {
    return invoiceDraft.reduce((s, row) => s + rowLineTotal(row), 0);
}

function draftGrandTotal() {
    const subtotal = draftLineSubtotal();
    if (draftWholeInvoiceUrgencyChecked && draftWholeInvoiceUrgencyPercent > 0) {
        return Math.round(subtotal * (1 + draftWholeInvoiceUrgencyPercent / 100));
    }
    return subtotal;
}

// Keeps the whole-invoice فوریت checkbox/percent inputs (static markup in
// index.html, both cd/cp instances) in sync with the state above -- needed
// whenever that state changes from code rather than from the user directly
// typing into one of them (opening a new client, resetting after submit).
function syncDraftWholeInvoiceUrgencyUI() {
    ['cd', 'cp'].forEach(prefix => {
        const cb = document.getElementById(prefix + '-draft-urgency-checked');
        const pct = document.getElementById(prefix + '-draft-urgency-pct');
        if (cb) cb.checked = draftWholeInvoiceUrgencyChecked;
        if (pct) {
            pct.disabled = !draftWholeInvoiceUrgencyChecked;
            pct.value = draftWholeInvoiceUrgencyPercent || '';
        }
    });
}

function toggleDraftWholeInvoiceUrgency(checked) {
    draftWholeInvoiceUrgencyChecked = !!checked;
    syncDraftWholeInvoiceUrgencyUI();
    updateDraftTotal();
}

function setDraftWholeInvoiceUrgencyPercent(value) {
    draftWholeInvoiceUrgencyPercent = Math.max(0, parseInt(value, 10) || 0);
    updateDraftTotal();
}

function updateDraftRow(idx, field, value) {
    const row = invoiceDraft[idx];
    if (!row) return;
    if (myplApplyQtyFieldEdit(row, field, value)) {
        myplRecomputeRowPrice(row);
    } else if (field === 'description') {
        row.description = value;
    } else if (field === 'urgencyChecked') {
        row._urgency_checked = !!value;
    } else if (field === 'urgencyPercent') {
        row._urgency_percent = Math.max(0, parseInt(value, 10) || 0);
    } else {
        row[field] = parseInt(value, 10) || 0;
    }

    const prefix = isProfilePageOpen() ? 'cp' : 'cd';
    const rowEl = document.getElementById(prefix + '-draft-rows').children[idx];
    if (rowEl) {
        // A نرخنامه-linked row's price can change indirectly (mypl quantity
        // edit recomputes unit_price_toman) even when `field` itself isn't
        // the price input -- keep that field's own displayed value in sync.
        const priceInput = rowEl.querySelector('.draft-unit-price');
        if (priceInput && document.activeElement !== priceInput) priceInput.value = row.unit_price_toman;
        const totalEl = rowEl.querySelector('.draft-line-total');
        if (totalEl) totalEl.textContent = rowLineTotal(row).toLocaleString();
        const pctInput = rowEl.querySelector('.urgency-pct-input');
        if (pctInput) pctInput.disabled = !row._urgency_checked;
    }
    updateDraftTotal();
}

function removeDraftRow(idx) {
    const removed = invoiceDraft[idx];
    invoiceDraft.splice(idx, 1);
    renderDraftRows();
    // Keep the activity list's checkbox in sync when a row checked in from
    // there gets removed via this button instead of unchecking it above.
    if (removed && removed._source_key) {
        const cb = document.querySelector(`input[data-activity-key="${CSS.escape(removed._source_key)}"]`);
        if (cb) cb.checked = false;
    }
}

function isProfilePageOpen() {
    const el = document.getElementById('clientProfilePage');
    return el && !el.classList.contains('hidden');
}

function updateDraftTotal() {
    const prefix = isProfilePageOpen() ? 'cp' : 'cd';
    const subtotal = draftLineSubtotal();
    const grandTotal = draftGrandTotal();
    const el = document.getElementById(prefix + '-draft-total');
    if (el) el.textContent = grandTotal.toLocaleString();
    const subEl = document.getElementById(prefix + '-draft-subtotal');
    if (subEl) subEl.textContent = subtotal.toLocaleString();
    // Only worth showing "جمع ردیف‌ها: X · جمع کل: Y" as two numbers when
    // whole-invoice فوریت actually makes them differ -- otherwise it's the
    // same number twice.
    const subWrap = document.getElementById(prefix + '-draft-subtotal-wrap');
    if (subWrap) subWrap.classList.toggle('hidden', subtotal === grandTotal);
}

function renderDraftRows() {
    const profileOpen = isProfilePageOpen();
    const prefix = profileOpen ? 'cp' : 'cd';
    const box = document.getElementById(prefix + '-draft-rows');
    const empty = document.getElementById(prefix + '-draft-empty');
    if (!box || !empty) return;
    empty.classList.toggle('hidden', invoiceDraft.length > 0);
    box.innerHTML = invoiceDraft.map((row, idx) => {
        const lineTotal = rowLineTotal(row);
        // Same color as the source it came from in the activity list above
        // (amber for a row typed fresh, with no _source_key at all) -- so
        // the draft keeps showing the same category coding end to end.
        const dotColor = ACTIVITY_CATEGORY_COLORS[(row._source_key || '').split(':')[0]] || ACTIVITY_CATEGORY_COLORS.manual;
        // A نرخنامه-linked row's price starts out computed from its own
        // quantity inputs below (see myplRowQtyControlsHtml), but stays a
        // normal editable field -- a translator negotiating a one-off price
        // for this invoice shouldn't have to go change نرخنامه itself to
        // do it. Editing it directly just overwrites unit_price_toman; the
        // next quantity edit recomputes from نرخنامه and overwrites it back.
        const priceField = `<input type="number" value="${row.unit_price_toman}" title="قیمت واحد (تومان)" oninput="updateDraftRow(${idx},'unit_price_toman',this.value)" class="auth-input draft-unit-price en" dir="ltr" style="width:100px;padding:.4rem .6rem;font-size:.78rem;">`;
        const urgencyField = `
            <label class="flex items-center gap-1 text-[10px] shrink-0" style="color:var(--text-muted);" title="فوریت: درصد افزایش قیمت این ردیف">
              <input type="checkbox" ${row._urgency_checked ? 'checked' : ''} onchange="updateDraftRow(${idx},'urgencyChecked',this.checked)" style="width:12px;height:12px;">
              فوریت
              <input type="number" min="0" max="500" value="${row._urgency_percent || ''}" placeholder="٪" oninput="updateDraftRow(${idx},'urgencyPercent',this.value)" class="auth-input urgency-pct-input en" dir="ltr" style="width:42px;padding:.2rem .3rem;font-size:.7rem;text-align:center;" ${row._urgency_checked ? '' : 'disabled'}>
            </label>`;
        return `
        <div class="flex flex-wrap items-center gap-1.5 p-2 rounded-lg" style="background:var(--card-surface);border:1px solid var(--border-subtle);border-inline-start:3px solid ${dotColor};">
            <span style="width:8px;height:8px;border-radius:50%;background:${dotColor};display:inline-block;flex-shrink:0;"></span>
            <input type="text" value="${row.description.replace(/"/g,'&quot;')}" placeholder="شرح ردیف (مثلاً هزینه پیک)" oninput="updateDraftRow(${idx},'description',this.value)" class="auth-input flex-1" style="padding:.4rem .6rem;font-size:.78rem;">
            <input type="number" min="1" value="${row.quantity}" title="تعداد" oninput="updateDraftRow(${idx},'quantity',this.value)" class="auth-input en" dir="ltr" style="width:52px;padding:.4rem .4rem;font-size:.78rem;text-align:center;">
            <span class="text-[10px] shrink-0" style="color:var(--text-muted);">×</span>
            ${priceField}
            <span class="draft-line-total text-[11px] font-bold en shrink-0" style="width:95px;text-align:left;color:var(--accent);">${lineTotal.toLocaleString()}</span>
            ${myplRepriceButtonHtml('draft', idx, row)}
            <button onclick="removeDraftRow(${idx})" style="color:#f87171;background:none;border:none;cursor:pointer;font-weight:700;padding:0 .25rem;">✕</button>
            ${urgencyField}
            ${myplRowQtyControlsHtml(row, idx, 'updateDraftRow')}
        </div>`;
    }).join('');
    updateDraftTotal();
    updateActivityBulkBar();
}

async function submitDraftInvoice(invoiceType) {
    if (!currentClientDetailId) return;
    if (!invoiceDraft.length) { showToast('⚠️ حداقل یک ردیف به فاکتور اضافه کنید.'); return; }
    if (invoiceDraft.some(row => !row.description.trim())) { showToast('⚠️ شرح همه ردیف‌ها باید تکمیل شود.'); return; }

    // Per-row فوریت is baked into each line's own total (with a note added
    // to its description so the surcharge stays visible on the printed
    // invoice, not just a silently higher price); whole-invoice فوریت
    // becomes one extra synthetic line for the same reason -- invoice_items
    // has no surcharge concept of its own, so this is the one place that
    // transparency can live without a backend change.
    const items = invoiceDraft.map(row => {
        const urgencyPct = (row._urgency_checked && row._urgency_percent > 0) ? row._urgency_percent : 0;
        return {
            description: urgencyPct > 0 ? `${row.description} (فوریت ٪${urgencyPct})` : row.description,
            quantity: row.quantity || 1,
            line_total_toman: rowLineTotal(row),
            job_id: row.job_id,
            sanam_document_id: row.sanam_document_id,
            office_job_id: row.office_job_id || null,
        };
    });

    if (draftWholeInvoiceUrgencyChecked && draftWholeInvoiceUrgencyPercent > 0) {
        const subtotal = draftLineSubtotal();
        const surcharge = draftGrandTotal() - subtotal;
        if (surcharge > 0) {
            items.push({
                description: `فوریت فاکتور (٪${draftWholeInvoiceUrgencyPercent})`,
                quantity: 1,
                line_total_toman: surcharge,
                job_id: null,
                sanam_document_id: null,
                office_job_id: null,
            });
        }
    }

    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/invoices`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ client_id: currentClientDetailId, items, invoice_type: invoiceType })
        });
        if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.detail || 'خطای سرور'); }
        const label = invoiceType === 'proforma' ? 'پیش‌فاکتور' : 'فاکتور';
        showToast(`✅ ${label}ی با ${items.length} ردیف ثبت شد.`);
        invoiceDraft = [];
        draftWholeInvoiceUrgencyChecked = false;
        draftWholeInvoiceUrgencyPercent = 0;
        syncDraftWholeInvoiceUrgencyUI();
        renderDraftRows();
        // Uncheck every activity-list checkbox now that the draft they
        // fed is gone -- no cached jobs/sanam data to re-render the list
        // properly from here, but this keeps it from lying about state.
        document.querySelectorAll('input[data-activity-key]').forEach(cb => { cb.checked = false; });
        await renderClientInvoices(currentClientDetailId);
    } catch (e) {
        showToast('❌ ثبت فاکتور ناموفق بود.');
    }
}

function closeClientDetailModal() {
    document.getElementById('clientDetailModal').classList.add('hidden');
    currentClientDetailId = null;
}

// ═══════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════
// JALALI (PERSIAN) CALENDAR PICKER — every date elsewhere in the app is
// shown in Persian (fa-IR), but a plain <input type="date"> only ever
// gives the browser's own native, Gregorian-first picker. This renders a
// real, clickable Jalali calendar the translator can pick a day from --
// currently used for a work order's مهلت (ددلاین). The value stored and
// sent to the backend stays a Gregorian ISO string throughout (work-orders
// due-date filtering in DeepT-Core compares these as plain strings), so
// only the *display* is Persian -- nothing downstream has to change.
// ═══════════════════════════════════════════════════════════════════════
const PERSIAN_MONTHS_FA = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
                            'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const PERSIAN_WEEKDAYS_FA = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج']; // شنبه..جمعه, single-letter headers

function toPersianDigits(input) {
    const fa = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
    return String(input).replace(/[0-9]/g, d => fa[+d]);
}

// Gregorian<->Jalali conversion itself (gregorianToJalali(date) -> {y,m,d},
// jalaliToGregorian(jy,jm,jd) -> Date) is defined once, further down this
// file, and shared with the office-wide schedule calendar -- this block
// used to carry its own second, incompatible copy of both (an array-based
// civil-calendar algorithm) which silently won the "last function
// declaration wins" conflict against the shared one for a while, breaking
// every caller below. Don't re-add a second definition here.

// Month 1-6 are always 31 days, 7-11 always 30 -- only month 12 (28/29
// days, esfand) varies by leap year. Rather than re-deriving the 33-year
// leap-year rule (easy to get subtly wrong), just measure this Jalali
// year's real length via the already-verified conversion above.
function jalaliYearLength(jy) {
    const d1 = jalaliToGregorian(jy, 1, 1);
    const d2 = jalaliToGregorian(jy + 1, 1, 1);
    return Math.round((d2 - d1) / 86400000);
}

function jalaliMonthLength(jy, jm) {
    if (jm <= 6) return 31;
    if (jm <= 11) return 30;
    return jalaliYearLength(jy) - 336; // 336 = 6×31 + 5×30, the first 11 months
}

function formatIsoAsJalaliDisplay(iso) {
    if (!iso) return '';
    const [gy, gm, gd] = iso.split('-').map(Number);
    const { y: jy, m: jm, d: jd } = gregorianToJalali(new Date(gy, gm - 1, gd));
    return `${toPersianDigits(jd)} ${PERSIAN_MONTHS_FA[jm - 1]} ${toPersianDigits(jy)}`;
}

let jalaliCalendarOpenFor = null;  // e.g. 'wo-due', or null when closed
let jalaliCalendarViewYear = null;
let jalaliCalendarViewMonth = null;

function toggleJalaliCalendar(baseId) {
    if (jalaliCalendarOpenFor === baseId) { closeJalaliCalendar(); return; }
    closeJalaliCalendar();
    const popup = document.getElementById(baseId + '-calendar');
    const hidden = document.getElementById(baseId);
    if (!popup || !hidden) return;

    jalaliCalendarOpenFor = baseId;
    let j;
    if (hidden.value && hrDateDisplay(hidden.value)) {
        const [gy, gm, gd] = hidden.value.split('-').map(Number);
        j = gregorianToJalali(new Date(gy, gm - 1, gd));
    } else {
        j = baseId.startsWith('hr-') ? hrCurrentMonth() : gregorianToJalali(new Date());
    }
    jalaliCalendarViewYear = j.y;
    jalaliCalendarViewMonth = j.m;
    renderJalaliCalendar();
    popup.classList.remove('hidden');
    popup.querySelector('button')?.focus();
}

function closeJalaliCalendar() {
    if (!jalaliCalendarOpenFor) return;
    document.getElementById(jalaliCalendarOpenFor + '-calendar')?.classList.add('hidden');
    jalaliCalendarOpenFor = null;
}

function jalaliCalendarShiftMonth(n) {
    jalaliCalendarViewMonth += n;
    if (jalaliCalendarViewMonth > 12) { jalaliCalendarViewMonth = 1; jalaliCalendarViewYear++; }
    if (jalaliCalendarViewMonth < 1) { jalaliCalendarViewMonth = 12; jalaliCalendarViewYear--; }
    if (jalaliCalendarOpenFor?.startsWith('hr-')) jalaliCalendarViewYear = Math.max(1200, Math.min(1600, jalaliCalendarViewYear));
    renderJalaliCalendar();
    document.getElementById(jalaliCalendarOpenFor + '-calendar')?.querySelectorAll('button')[n < 0 ? 0 : 1]?.focus();
}

function renderJalaliCalendar() {
    const baseId = jalaliCalendarOpenFor;
    if (!baseId) return;
    const popup = document.getElementById(baseId + '-calendar');
    const hidden = document.getElementById(baseId);
    if (!popup || !hidden) return;

    const jy = jalaliCalendarViewYear, jm = jalaliCalendarViewMonth;
    let selJ = null;
    if (hidden.value && hrDateDisplay(hidden.value)) {
        const [gy, gm, gd] = hidden.value.split('-').map(Number);
        selJ = gregorianToJalali(new Date(gy, gm - 1, gd));
    }
    const t = baseId.startsWith('hr-') ? hrCurrentMonth() : gregorianToJalali(new Date());

    const gDate1 = jalaliToGregorian(jy, jm, 1);
    const jsWeekday = gDate1.getDay(); // JS: 0=Sun..6=Sat
    const startOffset = (jsWeekday + 1) % 7;                // shift so 0=Sat (شنبه)
    const monthLen = jalaliMonthLength(jy, jm);

    let cells = '';
    for (let i = 0; i < startOffset; i++) cells += `<div></div>`;
    for (let d = 1; d <= monthLen; d++) {
        const isSel = !!(selJ && selJ.y === jy && selJ.m === jm && selJ.d === d);
        const isToday = t.y === jy && t.m === jm && t.d === d;
        cells += `<button type="button" onclick="selectJalaliDate('${baseId}',${jy},${jm},${d})"
            class="text-[11px] rounded-md py-1.5 en" style="
                background:${isSel ? 'var(--accent)' : 'transparent'};
                color:${isSel ? 'var(--btn-text-on-accent)' : (isToday ? 'var(--accent)' : 'var(--text-main)')};
                font-weight:${isSel || isToday ? '900' : '600'};
                border:${isToday && !isSel ? '1px solid var(--accent)' : '1px solid transparent'};
                cursor:pointer;">${toPersianDigits(d)}</button>`;
    }

    popup.innerHTML = `
        <div class="flex items-center justify-between mb-2">
            <button type="button" aria-label="ماه قبل" onclick="jalaliCalendarShiftMonth(-1)" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:.95rem;padding:0 .4rem;">‹</button>
            <span class="text-xs font-black" style="color:var(--text-main);">${PERSIAN_MONTHS_FA[jm - 1]} ${toPersianDigits(jy)}</span>
            <button type="button" aria-label="ماه بعد" onclick="jalaliCalendarShiftMonth(1)" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:.95rem;padding:0 .4rem;">›</button>
        </div>
        <div class="grid grid-cols-7 gap-0.5 mb-1">
            ${PERSIAN_WEEKDAYS_FA.map(w => `<div class="text-[10px] text-center font-bold" style="color:var(--text-muted);">${w}</div>`).join('')}
        </div>
        <div class="grid grid-cols-7 gap-0.5">${cells}</div>
        <div class="flex items-center justify-between mt-2 pt-2" style="border-top:1px solid var(--divider);">
            <button type="button" onclick="jalaliCalendarGoToday('${baseId}')" class="text-[10px] font-bold" style="background:none;border:none;color:var(--accent);cursor:pointer;">امروز</button>
            <button type="button" onclick="clearJalaliDate('${baseId}')" class="text-[10px] font-bold" style="background:none;border:none;color:#f87171;cursor:pointer;">پاک کردن</button>
        </div>`;
}

function selectJalaliDate(baseId, jy, jm, jd) {
    if (![jy, jm, jd].every(Number.isInteger) || jy < 1 || jy > 2999 || jm < 1 || jm > 12 || jd < 1 || jd > jalaliMonthLength(jy, jm)) return;
    if (baseId.startsWith('hr-') && (jy < 1200 || jy > 1600)) return;
    const iso = fmtWeekISO(jalaliToGregorian(jy, jm, jd));
    const hidden = document.getElementById(baseId);
    const display = document.getElementById(baseId + '-display');
    if (hidden) hidden.value = iso;
    if (display) display.value = formatIsoAsJalaliDisplay(iso);
    closeJalaliCalendar();
    hidden?.dispatchEvent(new Event('change', { bubbles: true }));
    display?.focus();
}

function clearJalaliDate(baseId) {
    const hidden = document.getElementById(baseId);
    const display = document.getElementById(baseId + '-display');
    if (hidden) hidden.value = '';
    if (display) display.value = '';
    closeJalaliCalendar();
    hidden?.dispatchEvent(new Event('change', { bubbles: true }));
    display?.focus();
}

function jalaliCalendarGoToday(baseId) {
    const j = baseId.startsWith('hr-') ? hrCurrentMonth() : gregorianToJalali(new Date());
    selectJalaliDate(baseId, j.y, j.m, j.d);
}

document.addEventListener('click', (e) => {
    if (!jalaliCalendarOpenFor) return;
    const wrapper = document.getElementById(jalaliCalendarOpenFor + '-display')?.closest('.relative');
    if (wrapper && !wrapper.contains(e.target)) closeJalaliCalendar();
});

// WORK SCHEDULE / CALENDAR — weekly calendar of orders added from within a
// client's profile. Distinguishes سفارش های تاییدی from سفارش های مهر مترجم
// (type badges + filter) and surfaces deadlines so the translator stays on
// top of their schedule. Stored via DeepT-Core /work-orders (work_orders
// table).
// ═══════════════════════════════════════════════════════════════════════
const WORK_ORDER_TYPE_FA = {
    TAYIDI:        { text: 'تاییدی',     color: '#22c55e' },
    MEHR_MOTARJEM: { text: 'مهر مترجم',  color: '#c084fc' },
    TASK:          { text: 'یادداشت',    color: '#94a3b8' },
};
// A translator's own color choice for each type, kept client-side only
// (localStorage, per browser) -- these are a display preference, not data,
// so there's no reason to round-trip them through Core. Every place that
// colors a type badge/pill/chip already reads WORK_ORDER_TYPE_FA[t].color
// live at render time (see setScheduleTypeFilter, refreshDayTaskTypeBtns,
// refreshScheduleOrderTypeBtns, and the schedule render functions below),
// so overwriting the color here and re-running those is enough to repaint
// everything -- no separate "custom color" plumbing needed anywhere else.
const WORK_ORDER_TYPE_DEFAULT_COLORS = { TAYIDI: '#22c55e', MEHR_MOTARJEM: '#c084fc', TASK: '#94a3b8' };
const SCHEDULE_TYPE_COLORS_STORAGE_KEY = 'deept_schedule_type_colors';

function loadScheduleTypeColorOverrides() {
    try {
        const saved = JSON.parse(localStorage.getItem(SCHEDULE_TYPE_COLORS_STORAGE_KEY) || '{}');
        Object.keys(saved).forEach(type => {
            if (WORK_ORDER_TYPE_FA[type] && /^#[0-9a-fA-F]{6}$/.test(saved[type])) {
                WORK_ORDER_TYPE_FA[type].color = saved[type];
            }
        });
    } catch (e) { /* corrupt/blocked storage -- just keep the defaults */ }
}
loadScheduleTypeColorOverrides();

// عملکرد's تاییدی always shows برنامه's تاییدی color (see OFFICE_JOB_TYPE_DEFAULT_COLORS).
function syncTayidiColor() {
    OFFICE_JOB_TYPE_COLORS.tayidi = WORK_ORDER_TYPE_FA.TAYIDI.color;
    const input = document.getElementById('oj-color-tayidi');
    if (input) input.value = OFFICE_JOB_TYPE_COLORS.tayidi;
    refreshOfficeJobColorUI();
}
syncTayidiColor();

function refreshAllScheduleTypeColorUI() {
    setScheduleTypeFilter(scheduleTypeFilter);
    refreshDayTaskTypeBtns();
    refreshScheduleOrderTypeBtns();
}

function setScheduleTypeColor(type, color) {
    if (!WORK_ORDER_TYPE_FA[type]) return;
    WORK_ORDER_TYPE_FA[type].color = color;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(SCHEDULE_TYPE_COLORS_STORAGE_KEY) || '{}'); } catch (e) { /* start fresh */ }
    saved[type] = color;
    try { localStorage.setItem(SCHEDULE_TYPE_COLORS_STORAGE_KEY, JSON.stringify(saved)); } catch (e) { /* private window etc -- color still applies this session */ }
    refreshAllScheduleTypeColorUI();
    if (type === 'TAYIDI') syncTayidiColor();
}

function resetScheduleTypeColors() {
    Object.keys(WORK_ORDER_TYPE_DEFAULT_COLORS).forEach(type => {
        WORK_ORDER_TYPE_FA[type].color = WORK_ORDER_TYPE_DEFAULT_COLORS[type];
        const input = document.getElementById('schedule-color-' + type);
        if (input) input.value = WORK_ORDER_TYPE_DEFAULT_COLORS[type];
    });
    try { localStorage.removeItem(SCHEDULE_TYPE_COLORS_STORAGE_KEY); } catch (e) { /* ignore */ }
    refreshAllScheduleTypeColorUI();
    syncTayidiColor();
}

function toggleScheduleColorPicker() {
    const popover = document.getElementById('scheduleColorPickerPopover');
    if (!popover) return;
    const opening = popover.classList.contains('hidden');
    if (opening) {
        Object.keys(WORK_ORDER_TYPE_FA).forEach(type => {
            const input = document.getElementById('schedule-color-' + type);
            if (input) input.value = WORK_ORDER_TYPE_FA[type].color;
        });
    }
    popover.classList.toggle('hidden');
}
document.addEventListener('click', (e) => {
    const popover = document.getElementById('scheduleColorPickerPopover');
    if (!popover || popover.classList.contains('hidden')) return;
    if (!popover.parentElement.contains(e.target)) popover.classList.add('hidden');
});
const WORK_ORDER_STATUS_FA = {
    PENDING:   { text: 'در انتظار',  color: '#fbbf24' },
    DONE:      { text: 'انجام‌شده',    color: '#4ade80' },
    CANCELLED: { text: 'لغو شده',      color: '#f87171' },
};
const WEEKDAY_FA = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

// ── Iranian official holidays, for highlighting on the office-wide schedule.
// Two kinds, since they behave completely differently:
//  - Solar-Hijri (Jalali) holidays fall on the same {month, day} every year
//    forever -- Nowruz and the other nationally-fixed dates below. No
//    maintenance needed, ever.
//  - Lunar-Hijri (Islamic) holidays -- Eid Fitr, Eid Ghorban, Ashura, etc. --
//    drift ~10-11 days earlier each Jalali year since the Hijri calendar is
//    ~354 days long, so there is no fixed {month, day}. These are hardcoded
//    per Jalali year below, cross-checked against multiple published 1405/
//    1406 calendars (bahesab.ir, emrooz.app, vacglobal.com, surfiran.com) as
//    of 2026-11. The first pass of this table had three entries off by one
//    day (میلاد امام علی, مبعث, میلاد امام مهدی -- all in the same Rajab/
//    Sha'ban stretch, likely one shared bug in the source site) caught by
//    comparing against time.ir; two of the three are now time.ir-confirmed
//    for 1405, the third (مبعث) and all three 1406 equivalents are only
//    extrapolated from that same +1-day correction, not independently
//    re-verified. Imam Reza's martyrdom (شهادت امام رضا) could not be
//    confirmed for 1406 at all, so it's omitted rather than guessed -- treat
//    this whole lunar table as "best effort," not an official government
//    publication, and verify against Iran's own calendar before relying on
//    it for anything binding. ADD 1407 HERE before Nowruz 1407 (~March
//    2027), or the calendar silently stops highlighting lunar holidays.
const IRAN_SOLAR_HOLIDAYS = [
    { m: 1,  d: 1,  name: 'نوروز' },
    { m: 1,  d: 2,  name: 'نوروز' },
    { m: 1,  d: 3,  name: 'نوروز' },
    { m: 1,  d: 4,  name: 'نوروز' },
    { m: 1,  d: 12, name: 'روز جمهوری اسلامی' },
    { m: 1,  d: 13, name: 'سیزده بدر' },
    { m: 3,  d: 14, name: 'رحلت امام خمینی (ره)' },
    { m: 3,  d: 15, name: 'قیام ۱۵ خرداد' },
    { m: 11, d: 22, name: 'پیروزی انقلاب اسلامی' },
    { m: 12, d: 29, name: 'ملی شدن صنعت نفت' },
];
const IRAN_LUNAR_HOLIDAYS_BY_YEAR = {
    1405: [
        { m: 1,  d: 25, name: 'شهادت امام جعفر صادق (ع)' },
        { m: 3,  d: 6,  name: 'عید سعید قربان' },
        { m: 3,  d: 14, name: 'عید سعید غدیر خم' },
        { m: 4,  d: 3,  name: 'تاسوعای حسینی' },
        { m: 4,  d: 4,  name: 'عاشورای حسینی' },
        { m: 5,  d: 13, name: 'اربعین حسینی' },
        { m: 5,  d: 21, name: 'رحلت رسول اکرم (ص) و شهادت امام حسن مجتبی (ع)' },
        { m: 5,  d: 22, name: 'شهادت امام رضا (ع)' },
        { m: 5,  d: 30, name: 'شهادت امام حسن عسکری (ع)' },
        { m: 6,  d: 8,  name: 'میلاد پیامبر اکرم (ص) و امام جعفر صادق (ع)' },
        { m: 8,  d: 22, name: 'شهادت حضرت فاطمه زهرا (س)' }, // single-source, user-confirmed correct
        { m: 10, d: 2,  name: 'میلاد امام علی (ع)' },         // corrected +1 day against time.ir (was 10,1)
        { m: 10, d: 16, name: 'مبعث حضرت رسول اکرم (ص)' },    // +1 day, same Rajab/Sha'ban source error as above -- not independently confirmed
        { m: 11, d: 4,  name: 'میلاد امام مهدی (عج)' },       // corrected +1 day against time.ir (was 11,3)
        { m: 12, d: 9,  name: 'شهادت امام علی (ع)' },
        { m: 12, d: 19, name: 'عید سعید فطر' },
        { m: 12, d: 20, name: 'تعطیل عید فطر' },
    ],
    1406: [
        { m: 1,  d: 14, name: 'شهادت امام جعفر صادق (ع)' },
        { m: 2,  d: 27, name: 'عید سعید قربان' },
        { m: 3,  d: 4,  name: 'عید سعید غدیر خم' },
        { m: 3,  d: 24, name: 'تاسوعای حسینی' },
        { m: 3,  d: 25, name: 'عاشورای حسینی' },
        { m: 5,  d: 3,  name: 'اربعین حسینی' },
        { m: 5,  d: 11, name: 'رحلت رسول اکرم (ص) و شهادت امام حسن مجتبی (ع)' },
        { m: 5,  d: 20, name: 'شهادت امام حسن عسکری (ع)' },
        { m: 5,  d: 29, name: 'میلاد پیامبر اکرم (ص) و امام جعفر صادق (ع)' },
        { m: 8,  d: 11, name: 'شهادت حضرت فاطمه زهرا (س)' }, // single-source
        { m: 9,  d: 22, name: 'میلاد امام علی (ع)' },         // +1 day vs. original source, same correction as 1405 -- not independently confirmed for 1406
        { m: 10, d: 6,  name: 'مبعث حضرت رسول اکرم (ص)' },    // +1 day, same correction as 1405 -- not independently confirmed
        { m: 10, d: 23, name: 'میلاد امام مهدی (عج)' },       // +1 day vs. original source, same correction as 1405 -- not independently confirmed for 1406
        { m: 11, d: 28, name: 'شهادت امام علی (ع)' },
        { m: 12, d: 8,  name: 'عید سعید فطر' },
        { m: 12, d: 9,  name: 'تعطیل عید فطر' },
        // شهادت امام رضا (ع) not included -- couldn't confirm its 1406 date.
    ],
};

// Returns the holiday name for a Jalali {y,m,d}, or '' if it's an ordinary
// day. A solar hit is checked first since those never conflict with a
// lunar one in practice; if more than one fell on the same day they'd just
// show as one combined label.
function getIranHolidayName(jy, jm, jd) {
    const solar = IRAN_SOLAR_HOLIDAYS.find(h => h.m === jm && h.d === jd);
    const lunarYear = IRAN_LUNAR_HOLIDAYS_BY_YEAR[jy] || [];
    const lunar = lunarYear.find(h => h.m === jm && h.d === jd);
    if (solar && lunar) return `${solar.name} · ${lunar.name}`;
    return (solar || lunar)?.name || '';
}

let workWeekStart = null;      // JS Date (Monday-based offset for Persian week)
let workOrderTypeFilter = null; // 'TAYIDI' | 'MEHR_MOTARJEM' | null = all
let workWeekOrders = [];       // orders for the visible week window
let workOrderEditingId = null; // id when editing, null when adding
let workOrderDraftType = 'MEHR_MOTARJEM';

/* ============ SECTION: WORK ORDERS, SCHEDULE & CALENDAR ============
   Persian-week helpers (startOfPersianWeek/fmtWeekISO) + order CRUD. ============ */
function getToken() { return localStorage.getItem('deept_token'); }

// ── Jalali (Persian/Shamsi) calendar conversion ────────────────────────
// JS Date has no native Jalali calendar support, and toLocaleDateString
// ('fa-IR', ...) only ever produces a Jalali-formatted TEXT LABEL -- it
// can't tell you which Gregorian dates are day 1..N of a given Jalali
// month, which any real "month view" grid needs to know. Rather than
// hand-implementing Jalali leap-year/month-length rules (easy to get
// subtly wrong), this leans on the same ICU Persian calendar the browser
// already uses for every fa-IR label in this app, in both directions:
// forward is a single direct lookup; reverse walks day-by-day from a
// close estimate until it matches (both calendars track the same real
// elapsed days, so this always converges, and it's only ever called a
// handful of times per calendar render/navigation).
const _JALALI_FMT = new Intl.DateTimeFormat('en-US-u-ca-persian', { year: 'numeric', month: 'numeric', day: 'numeric' });

function gregorianToJalali(date) {
    const parts = _JALALI_FMT.formatToParts(date);
    const get = (t) => parseInt(parts.find(p => p.type === t).value, 10);
    return { y: get('year'), m: get('month'), d: get('day') };
}

function jalaliToGregorian(jy, jm, jd) {
    if (![jy, jm, jd].every(Number.isInteger) || jy < 1 || jy > 3000 || jm < 1 || jm > 12 || jd < 1 || jd > 31) throw new RangeError('Invalid Jalali date');
    const guess = new Date(jy + 621, 2, 15); // mid-March of the estimated Gregorian year -- always within ~2 weeks of Nowruz
    let g = gregorianToJalali(guess);
    let attempts = 0;
    while (g.y !== jy || g.m !== jm || g.d !== jd) {
        if (++attempts > 370) throw new RangeError('Invalid Jalali date');
        const cmp = (g.y - jy) || (g.m - jm) || (g.d - jd);
        guess.setDate(guess.getDate() + (cmp < 0 ? 1 : -1));
        g = gregorianToJalali(guess);
    }
    return guess;
}

// First/last Gregorian date of a given Jalali month -- the last day is
// found as "the day before the next Jalali month's 1st" rather than by
// computing the month's length directly, so this never needs to know
// Jalali leap-year rules (which years have a 30- vs 29-day Esfand) at all.
function jalaliMonthBounds(jy, jm) {
    const firstDay = jalaliToGregorian(jy, jm, 1);
    const nextJy = jm === 12 ? jy + 1 : jy;
    const nextJm = jm === 12 ? 1 : jm + 1;
    const lastDay = jalaliToGregorian(nextJy, nextJm, 1);
    lastDay.setDate(lastDay.getDate() - 1);
    return { firstDay, lastDay };
}

// A Jalali month/week almost always spans two different Gregorian months
// (the ~11-day offset between the two calendars), so "the Gregorian month"
// of a given Jalali period is really a range -- "October - November 2026"
// -- collapsing to one name only on the rare week that doesn't cross a
// Gregorian month boundary. Shown big/bold like time.ir's own month
// header, under the Jalali month/year (see renderScheduleMonth()/
// renderScheduleWeekView()).
function formatGregorianRangeLabel(startDate, endDate) {
    const startMonth = startDate.toLocaleDateString('en-US', { month: 'long' });
    const endMonth = endDate.toLocaleDateString('en-US', { month: 'long' });
    const startYear = startDate.getFullYear();
    const endYear = endDate.getFullYear();
    if (startMonth === endMonth && startYear === endYear) return `${startMonth} ${startYear}`;
    if (startYear === endYear) return `${startMonth} - ${endMonth} ${startYear}`;
    return `${startMonth} ${startYear} - ${endMonth} ${endYear}`;
}

// ── Week navigation (Persian week: Saturday .. Friday) ────────────────
function startOfPersianWeek(d) {
    const date = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    // JS getDay(): Sat=6, Sun=0, ... Fri=5. Persian week starts Saturday,
    // so the offset = (getDay() + 1) % 7 maps Sat->0, Sun->1, ... Fri->6.
    const offset = (date.getDay() + 1) % 7;
    date.setDate(date.getDate() - offset);
    return date;
}

function setWorkWeekToToday() {
    workWeekStart = startOfPersianWeek(new Date());
    renderWorkWeek();
}

function setWorkOrderTypeFilter(type) {
    workOrderTypeFilter = type;
    ['all', 'TAYIDI', 'MEHR_MOTARJEM'].forEach(t => {
        const el = document.getElementById('wft-' + t);
        if (!el) return;
        const active = (type === null && t === 'all') || type === t;
        if (t === 'all') {
            el.style.background = active ? 'var(--accent)' : 'var(--bg-main)';
            el.style.color = active ? 'var(--btn-text-on-accent)' : 'var(--text-main)';
            el.style.borderColor = 'var(--border-subtle)';
        } else {
            const color = WORK_ORDER_TYPE_FA[t].color;
            el.style.background = active ? color : 'var(--bg-main)';
            el.style.color = active ? '#000' : color;
            el.style.borderColor = color;
            el.style.fontWeight = active ? '900' : '700';
        }
    });
    renderWorkWeek();
}

function shiftWorkWeek(n) {
    if (!workWeekStart) workWeekStart = startOfPersianWeek(new Date());
    workWeekStart.setDate(workWeekStart.getDate() + n * 7);
    renderWorkWeek();
}

function fmtWeekISO(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

async function renderWorkWeek() {
    if (!currentClientDetailId) return;
    if (!workWeekStart) workWeekStart = startOfPersianWeek(new Date());

    const days = [];
    for (let i = 0; i < 7; i++) {
        const d = new Date(workWeekStart);
        d.setDate(workWeekStart.getDate() + i);
        days.push(d);
    }

    const fromISO = fmtWeekISO(days[0]);
    const toISO = fmtWeekISO(days[6]);

    // Label: e.g. "۱۴ آبان – ۲۰ آبان ۱۴۰۴"
    const startFmt = days[0].toLocaleDateString('fa-IR', { day: 'numeric', month: 'long', year: 'numeric' });
    const endFmt = days[6].toLocaleDateString('fa-IR', { day: 'numeric', month: 'long' });
    document.getElementById('workWeekLabel').textContent = `${startFmt} — ${endFmt}`;

    const grid = document.getElementById('workWeekGrid');
    // See renderScheduleWeekView()'s identical check -- only the very
    // first render should blank the grid to a loading placeholder.
    if (!grid.children.length) {
        grid.innerHTML = `<div class="text-xs text-center py-6" style="color:var(--text-muted);grid-column:1/-1;">در حال بارگذاری تقویم...</div>`;
    }

    try {
        const url = new URL(`${CORE}/work-orders`);
        url.searchParams.set('client_id', currentClientDetailId);
        url.searchParams.set('from', fromISO);
        url.searchParams.set('to', toISO);
        if (workOrderTypeFilter) url.searchParams.set('order_type', workOrderTypeFilter);
        const res = await fetch(url, { headers: { 'Authorization': `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error();
        workWeekOrders = await res.json();
    } catch (e) {
        workWeekOrders = [];
        grid.innerHTML = `<div class="text-xs text-center py-6" style="color:#f87171;grid-column:1/-1;">خطا در دریافت زمان‌بندی.
            <button onclick="renderWorkWeek()" class="block mx-auto mt-2 text-[11px] font-bold px-3 py-1 rounded-lg" style="background:var(--card-surface);color:var(--accent);border:1px solid var(--border-color);">🔄 تلاش مجدد</button>
        </div>`;
        return;
    }

    const today = startOfPersianWeek(new Date());
    today.setDate(today.getDate() + ((new Date().getDay() + 1) % 7)); // actual today

    const byDay = {};
    for (const o of workWeekOrders) byDay[o.due_date || ''] = (byDay[o.due_date || ''] || []).concat(o);

    grid.innerHTML = days.map((d, idx) => {
        const iso = fmtWeekISO(d);
        const isToday = fmtWeekISO(today) === iso;
        const orders = byDay[iso] || [];
        const pendingCount = orders.filter(o => o.status === 'PENDING').length;
        const overdue = orders.some(o =>
            o.status === 'PENDING' && o.due_date && o.due_date < fmtWeekISO(new Date()));

        const dayHeader = `
            <div class="flex items-center justify-between mb-1.5" style="padding-bottom:4px;border-bottom:1px solid var(--divider);">
                <span class="text-[11px] font-black" style="color:${isToday ? 'var(--accent)' : 'var(--text-main)'};">${WEEKDAY_FA[idx]}</span>
                <span class="text-[10px] en font-bold" style="color:${isToday ? 'var(--accent)' : 'var(--text-muted)'};">${gregorianToJalali(d).d}</span>
            </div>`;

        const ordersHtml = orders.length
            ? orders.map(o => {
                const t = WORK_ORDER_TYPE_FA[o.order_type] || { text: o.order_type, color: 'var(--accent)' };
                const s = WORK_ORDER_STATUS_FA[o.status] || { text: o.status, color: 'var(--text-muted)' };
                const done = o.status === 'DONE';
                return `
                  <div onclick="openWorkOrderEdit('${o.id}')" class="p-1.5 rounded-md text-[10px] cursor-pointer mb-1 hover:opacity-85" style="background:${(t.color) + '33'};border:1px solid ${t.color}55;border-left:3px solid ${t.color};">
                    <div class="flex items-center justify-between gap-1">
                      <span class="font-bold truncate" style="color:${done ? 'var(--text-muted)' : 'var(--text-main)'};${done ? 'text-decoration:line-through;' : ''}">${escapeHtml(o.title || t.text)}</span>
                    </div>
                    <div class="flex items-center justify-between gap-1 mt-0.5" style="color:var(--text-muted);">
                      <span style="color:${t.color};">${t.text}</span>
                      <span class="en" style="color:${s.color};">${s.text}</span>
                    </div>
                  </div>`;
              }).join('')
            : `<div class="text-[10px] text-center py-2" style="color:var(--text-muted);">—</div>`;

        const deadlineHint = (overdue && pendingCount)
            ? `<div class="text-[9px] font-bold mt-1" style="color:#f87171;">⚠ ددلاین گذشته</div>`
            : '';

        return `
          <div class="p-1.5 rounded-lg" style="background:${isToday ? 'var(--accent-hover)' : 'var(--bg-main)'};border:1px solid ${isToday ? 'var(--border-color)' : 'var(--border-subtle)'};${overdue ? 'box-shadow:0 0 0 1px rgba(248,113,113,0.4);' : ''}">
            ${dayHeader}
            ${pendingCount ? `<div class="text-[9px] font-bold mb-1" style="color:var(--accent);"><span class="en">${pendingCount}</span> در انتظار</div>` : ''}
            ${deadlineHint}
            ${ordersHtml}
          </div>`;
    }).join('');
}

// ── Add / edit modal ────────────────────────────────────────────────────
function openWorkOrderModal() {
    if (!currentClientDetailId) return;
    workOrderEditingId = null;
    workOrderDraftType = 'MEHR_MOTARJEM';
    document.getElementById('wo-modal-title').textContent = '➕ افزودن سفارش کار';
    document.getElementById('wo-submit-btn').textContent = 'ثبت سفارش';
    document.getElementById('wo-title').value = '';
    document.getElementById('wo-due').value = '';
    document.getElementById('wo-due-display').value = '';
    document.getElementById('wo-notes').value = '';
    document.getElementById('wo-status').value = 'PENDING';
    document.getElementById('wo-status').disabled = true;
    document.getElementById('wo-delete-btn').classList.add('hidden');
    refreshWorkOrderTypeBtns();
    document.getElementById('workOrderModal').classList.remove('hidden');
}

function openWorkOrderEdit(orderId) {
    const o = (workWeekOrders || []).find(x => x.id === orderId);
    if (!o) return;
    workOrderEditingId = orderId;
    workOrderDraftType = o.order_type;
    document.getElementById('wo-modal-title').textContent = '✏️ ویرایش سفارش کار';
    document.getElementById('wo-submit-btn').textContent = 'ذخیره تغییرات';
    document.getElementById('wo-title').value = o.title || '';
    document.getElementById('wo-due').value = o.due_date || '';
    document.getElementById('wo-due-display').value = formatIsoAsJalaliDisplay(o.due_date || '');
    document.getElementById('wo-notes').value = o.notes || '';
    document.getElementById('wo-status').value = o.status || 'PENDING';
    document.getElementById('wo-status').disabled = false;
    document.getElementById('wo-delete-btn').classList.remove('hidden');
    refreshWorkOrderTypeBtns();
    document.getElementById('workOrderModal').classList.remove('hidden');
}

function closeWorkOrderModal() {
    document.getElementById('workOrderModal').classList.add('hidden');
    workOrderEditingId = null;
    closeJalaliCalendar();
}

function selectWorkOrderType(type) {
    workOrderDraftType = type;
    refreshWorkOrderTypeBtns();
}

function refreshWorkOrderTypeBtns() {
    ['TAYIDI', 'MEHR_MOTARJEM'].forEach(t => {
        const el = document.getElementById('wo-type-' + t);
        const active = workOrderDraftType === t;
        const color = WORK_ORDER_TYPE_FA[t].color;
        el.style.background = active ? color : 'var(--bg-main)';
        el.style.color = active ? '#000' : color;
        el.style.borderColor = color;
        el.style.fontWeight = '900';
    });
}

async function submitWorkOrder() {
    const payload = {
        client_id: currentClientDetailId,
        title: document.getElementById('wo-title').value.trim(),
        order_type: workOrderDraftType,
        due_date: document.getElementById('wo-due').value || null,
        notes: document.getElementById('wo-notes').value.trim() || null,
    };
    if (workOrderEditingId) {
        payload.status = document.getElementById('wo-status').value;
    }

    const url = workOrderEditingId
        ? `${CORE}/work-orders/${workOrderEditingId}`
        : `${CORE}/work-orders`;
    const method = workOrderEditingId ? 'PATCH' : 'POST';

    try {
        const res = await fetch(url, {
            method,
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` },
            body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error();
        closeWorkOrderModal();
        showToast(workOrderEditingId ? 'سفارش به‌روزرسانی شد.' : 'سفارش به تقویم اضافه شد.');
        await renderWorkWeek();
    } catch (e) {
        showToast('خطا در ثبت سفارش.');
    }
}

async function deleteWorkOrder(orderId) {
    if (!orderId) return;
    if (!confirm('این سفارش حذف شود؟')) return;
    try {
        const res = await fetch(`${CORE}/work-orders/${orderId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${getToken()}` },
        });
        if (!res.ok) throw new Error();
        showToast('سفارش حذف شد.');
        await renderWorkWeek();
    } catch (e) {
        showToast('خطا در حذف سفارش.');
    }
}

// ═══════════════════════════════════════════════════════════════════════
// FULL-WINDOW CLIENT PROFILE (CRM layout) + FULL-WINDOW WORK SCHEDULE
// (برنامه کاری دفتر). These replace the cramped modal with a HubSpot-style
// three-column client screen and a dedicated office-wide weekly calendar.
// ═══════════════════════════════════════════════════════════════════════

/* ============ SECTION: VIEW SHOW/HIDE + FULL-WINDOW VIEWS ============
   showFullView toggles the fixed overlay screens; hideWorkspaceViews resets. ============ */
function hideWorkspaceViews() {
    closeHrDialogs();
    // landingPage defaults to visible and is only ever explicitly hidden
    // by showDashboardView()/showAdminDashboard() -- any authenticated
    // view reached directly (a reload, or a deep link via
    // applyRouteForPath) skipped that step and left the landing page's
    // own header/content showing underneath, e.g. on /settings, /schedule
    // and /clients/:id, all of which route through this function.
    const lp = document.getElementById('landingPage');
    if (lp) lp.style.display = 'none';
    ['workspaceDashboard', 'clientsWorkspace', 'adminDashboard',
     'clientProfilePage', 'workSchedulePage', 'settingsPage', 'accountSettingsPage', 'docSamplesPage', 'myPriceListPage', 'hrPage', 'homePanelsPage', 'dateConverterPage', 'officeFinancePage'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
    });
}

function showFullView(id) {
    hideWorkspaceViews();
    const headerEl = document.querySelector('.header-bar');
	if (headerEl) headerEl.classList.remove('hidden');
    const el = document.getElementById(id);
    el.classList.remove('hidden');
    el.scrollTop = 0;
    if (headerEl) el.style.paddingTop = (headerEl.offsetHeight + 16) + 'px';
    document.body.style.overflow = 'hidden';
}

// ── Open a client's full profile page ──────────────────────────────────
/* ============ SECTION: CLIENT PROFILE (CRM layout) ============
   Contact/passport, past jobs, Sanam docs, invoices + weekly calendar. ============ */
// The profile page has two tabs -- تقویم کاری gets a whole tab of its own
// (rather than sharing a cramped column with everything else) since a
// weekly grid needs real width to be readable; everything else (contact
// info, activity table, invoices) shares the "نمای کلی" tab.
function switchClientProfileTab(tab) {
    const isCalendar = tab === 'calendar';
    document.getElementById('cp-tab-overview').classList.toggle('hidden', isCalendar);
    document.getElementById('cp-tab-calendar').classList.toggle('hidden', !isCalendar);
    ['overview', 'calendar'].forEach(t => {
        const btn = document.getElementById('cp-tab-btn-' + t);
        if (!btn) return;
        const active = t === tab;
        btn.style.color = active ? 'var(--accent)' : 'var(--text-muted)';
        btn.style.borderBottomColor = active ? 'var(--accent)' : 'transparent';
    });
}

// ── Duplicate clients (DeepT-Core's client_merge.py) ────────────────────
// One person can exist as several clients -- added by hand, from a
// passport, and from a Sanam row whose «کد ملی» held their name -- which
// keeps their Sanam and hand-entered works apart. The profile flags likely
// duplicates and merges one into the open profile, which is kept.
async function loadClientDuplicates(clientId) {
    const box = document.getElementById('cp-duplicates');
    if (!box) return;
    box.classList.add('hidden');
    box.innerHTML = '';
    try {
        const res = await fetch(`${CORE}/clients/${encodeURIComponent(clientId)}/possible-duplicates`, { headers: { Authorization: `Bearer ${getToken()}` } });
        if (!res.ok) return;
        const list = await res.json();
        if (clientId !== currentClientDetailId || !Array.isArray(list) || !list.length) return;
        box.innerHTML = `
          <div class="workspace-panel p-4" style="border:1px solid #f59e0b66;background:color-mix(in srgb, #f59e0b 7%, var(--card-surface));">
            <div class="text-sm font-black mb-1" style="color:var(--text-main);">⚠️ این شخص احتمالاً بیش از یک پرونده دارد</div>
            <p class="text-[11px] mb-3" style="color:var(--text-muted);line-height:1.9;">تا وقتی پرونده‌ها جدا باشند، کارهای سنام و کارهای دستی او به هم وصل نمی‌شوند. اگر همین شخص است، آن پرونده را در همین پروفایل ادغام کنید: کارها، فاکتورها و برنامه‌هایش به اینجا منتقل می‌شود و پرونده تکراری حذف می‌شود.</p>
            <div class="flex flex-col gap-2">
              ${list.map(d => `
                <div class="flex items-center justify-between gap-3 flex-wrap p-2.5 rounded-lg text-xs" style="background:var(--bg-main);border:1px solid var(--border-subtle);">
                  <span style="color:var(--text-main);"><b>${escapeHtml(d.name || '—')}</b>
                    <span style="color:var(--text-muted);"> · کد ملی: <span class="en">${escapeHtml(d.national_id || '—')}</span>${d.phone ? ` · <span class="en">${escapeHtml(d.phone)}</span>` : ''} · ${escapeHtml((d.reasons || []).join('، '))}</span></span>
                  <span class="flex items-center gap-2">
                    <a href="/clients/${encodeURIComponent(d.id)}" target="_blank" rel="noopener" class="text-[11px] font-bold" style="color:var(--accent);">مشاهده</a>
                    <button type="button" data-merge-client="${escapeHtml(d.id)}" data-merge-name="${escapeHtml(d.name || '')}" class="text-[11px] font-black px-3 py-1.5 rounded-lg" style="background:var(--accent);color:var(--btn-text-on-accent);">ادغام در همین پروفایل</button>
                  </span>
                </div>`).join('')}
            </div>
          </div>`;
        box.classList.remove('hidden');
    } catch (e) { /* the banner is a hint; the profile works without it */ }
}

async function mergeClientIntoCurrent(sourceId, sourceName) {
    const targetId = currentClientDetailId;
    if (!targetId || !sourceId) return;
    if (!confirm(`پرونده «${sourceName || 'مشتری'}» در همین پروفایل ادغام شود؟\nهمهٔ کارها، کارهای سنام، فاکتورها و برنامه‌هایش به این پروفایل منتقل و آن پرونده حذف می‌شود. این کار برگشت‌پذیر نیست.`)) return;
    try {
        const res = await fetch(`${CORE}/clients/${encodeURIComponent(targetId)}/merge`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ source_client_id: sourceId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'ادغام ناموفق بود.');
        const m = data.moved || {};
        const works = (m.office_translation_jobs || 0) + (m.sanam_documents || 0);
        const parts = [works ? `${toPersianDigits(works)} کار` : '', m.invoices ? `${toPersianDigits(m.invoices)} فاکتور` : '',
                       data.sanam_linked ? `${toPersianDigits(data.sanam_linked)} کار سنام به کار دستی وصل شد` : ''].filter(Boolean);
        document.getElementById('clientMergePicker')?.remove();
        showToast(`✅ ادغام شد${parts.length ? ' · ' + parts.join(' · ') : ''}.`);
        await openClientProfile(targetId);
    } catch (e) {
        showToast('❌ ' + e.message);
    }
}

function openClientMergePicker() {
    if (!currentClientDetailId) return;
    document.getElementById('clientMergePicker')?.remove();
    const wrap = document.createElement('div');
    wrap.id = 'clientMergePicker';
    wrap.className = 'modal-overlay fixed inset-0 z-[80] flex items-center justify-center p-4';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML = `
      <div class="w-full max-w-md p-5 max-h-full overflow-y-auto" style="background:var(--card-surface);border:1px solid var(--border-color);border-radius:1rem;">
        <div class="flex items-center justify-between mb-2">
          <h3 class="text-sm font-black" style="color:var(--text-main);">🔗 کدام پرونده همین شخص است؟</h3>
          <button type="button" data-merge-picker-close aria-label="بستن" style="color:var(--text-muted);background:none;border:none;cursor:pointer;font-size:1.1rem;">✕</button>
        </div>
        <p class="text-[11px] mb-3" style="color:var(--text-muted);line-height:1.9;">پرونده‌ای که انتخاب کنید در همین پروفایل ادغام و سپس حذف می‌شود.</p>
        <input type="text" id="clientMergeSearch" class="auth-input" placeholder="جستجو با نام، کد ملی یا شماره همراه…" autocomplete="off">
        <div id="clientMergeResults" class="flex flex-col gap-2 mt-3"></div>
      </div>`;
    document.body.appendChild(wrap);
    const input = document.getElementById('clientMergeSearch');
    let timer = null;
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => searchClientMergeCandidates(input.value), 250); });
    input.focus();
}

async function searchClientMergeCandidates(q) {
    const box = document.getElementById('clientMergeResults');
    if (!box) return;
    q = (q || '').trim();
    if (q.length < 2) { box.innerHTML = ''; return; }
    try {
        const res = await fetch(`${CORE}/clients?q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${getToken()}` } });
        const rows = (await res.json()).filter(c => c.id !== currentClientDetailId).slice(0, 20);
        box.innerHTML = rows.length ? rows.map(c => {
            const name = `${c.first_name_fa || c.first_name || ''} ${c.last_name_fa || c.last_name || ''}`.trim();
            return `<button type="button" data-merge-client="${escapeHtml(c.id)}" data-merge-name="${escapeHtml(name)}" class="text-right p-2.5 rounded-lg text-xs" style="background:var(--bg-main);border:1px solid var(--border-subtle);color:var(--text-main);cursor:pointer;">
                <b>${escapeHtml(name || '—')}</b><span style="color:var(--text-muted);"> · کد ملی: <span class="en">${escapeHtml(c.national_id || '—')}</span>${c.phone ? ` · <span class="en">${escapeHtml(c.phone)}</span>` : ''}</span></button>`;
        }).join('') : '<div class="text-[11px]" style="color:var(--text-muted);">موردی پیدا نشد.</div>';
    } catch (e) {
        box.innerHTML = '<div class="text-[11px]" style="color:#f87171;">خطا در جستجو.</div>';
    }
}

document.addEventListener('click', e => {
    const merge = e.target.closest('[data-merge-client]');
    if (merge) { mergeClientIntoCurrent(merge.dataset.mergeClient, merge.dataset.mergeName); return; }
    if (e.target.closest('[data-merge-picker-close]') || e.target.id === 'clientMergePicker') document.getElementById('clientMergePicker')?.remove();
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') document.getElementById('clientMergePicker')?.remove();
});

async function openClientProfile(clientId) {
    if (!currentUserSession) { openAuthModal(); return; }
    currentClientDetailId = clientId;
    invoiceDraft = [];
    draftWholeInvoiceUrgencyChecked = false;
    draftWholeInvoiceUrgencyPercent = 0;
    syncDraftWholeInvoiceUrgencyUI();
    showFullView('clientProfilePage');
    navigateTo('/clients/' + clientId);
    switchClientProfileTab('overview');

    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/clients/${clientId}`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const c = await res.json();

        document.getElementById('cp-name').textContent = `${c.first_name} ${c.last_name}`.trim() || '—';
        const faName = `${c.first_name_fa || ''} ${c.last_name_fa || ''}`.trim();
        const subParts = [];
        if (faName) subParts.push(`(${faName})`);
        if (c.father_name) subParts.push(`فرزند ${c.father_name}`);
        document.getElementById('cp-subtitle').textContent = subParts.join(' · ');
        document.getElementById('cp-last').textContent = c.last_name || '—';
        document.getElementById('cp-first').textContent = c.first_name || '—';
        document.getElementById('cp-first-fa').textContent = c.first_name_fa || '—';
        document.getElementById('cp-last-fa').textContent = c.last_name_fa || '—';
        document.getElementById('cp-father').textContent = c.father_name || '—';
        document.getElementById('cp-dob').textContent = c.date_of_birth || '—';
        document.getElementById('cp-national').textContent = c.national_id || '—';
        document.getElementById('cp-passport').textContent = c.passport_number || '—';
        document.getElementById('cp-nationality').textContent = c.nationality || '—';
        document.getElementById('cp-phone').textContent = c.phone || '—';
        document.getElementById('cp-email').textContent = c.email || '—';
        document.getElementById('cp-notes').value = c.notes || '';
        // cp-job-count's header was replaced by the combined activity
        // list's own count (cp-activity-count, set in renderClientActivityList).

        const related = c.related_persons || [];
        const relatedBox = document.getElementById('cp-related-list');
        relatedBox.innerHTML = !related.length
            ? `<div class="text-xs text-center py-3" style="color:var(--text-muted);">// نفر مرتبطی ثبت نشده</div>`
            : related.map(r => `
                <div class="flex items-center justify-between p-2.5 rounded-lg text-xs" style="background:var(--bg-main);border:1px solid var(--border-subtle);">
                    <span class="en" style="color:var(--text-main);">${escapeHtml(r.first_name)} ${escapeHtml(r.last_name)}</span>
                    <span class="flex items-center gap-2">
                        <span class="en" style="color:var(--text-muted);">کد ملی: ${escapeHtml(r.national_id) || '—'}</span>
                        <button onclick="removeRelatedPerson('${(r.national_id||'').replace(/'/g,"")}')" style="color:#f87171;background:none;border:none;cursor:pointer;font-weight:700;">حذف ✕</button>
                    </span>
                </div>`).join('');

        renderClientActivityList(c.sanam_documents || [], c.office_jobs || []);
        loadClientDuplicates(clientId);

        renderDraftRows();
        await renderClientInvoices(clientId);
        workWeekStart = startOfPersianWeek(new Date());
        setWorkOrderTypeFilter(null);
    } catch (e) {
        showToast('خطا در دریافت اطلاعات مشتری.');
    }
}

function closeClientProfilePage() {
    document.getElementById('clientProfilePage').classList.add('hidden');
    document.body.style.overflow = 'auto';
    currentClientDetailId = null;
    openClientsWorkspace(false);
}

// Removes a client entirely -- from the dashboard list's own 🗑 button, or
// from "🗑 حذف مشتری" on the open profile page itself. The backend blocks
// this once the client has any invoices (see DELETE /clients/{id}), since
// those are real financial records that must outlive the client they
// billed -- surfaced here as a plain error toast, not a silent no-op.
async function deleteClient(clientId) {
    if (!clientId) return;
    if (!confirm('این مشتری برای همیشه حذف شود؟ این کار قابل بازگشت نیست.')) return;

    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/clients/${clientId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` },
        });
        if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail || 'خطای سرور'); }

        showToast('✅ مشتری حذف شد.');
        if (isProfilePageOpen() && currentClientDetailId === clientId) {
            closeClientProfilePage();
        } else {
            await renderDashboardClients('', true);
        }
    } catch (e) {
        showToast(`❌ ${e.message || 'حذف مشتری ناموفق بود.'}`);
    }
}

// Start a new project tied to the currently open client profile.
// Auto-populates the multi-passport list from what's already on file --
// the main contact plus any نفرات مرتبط (related persons, e.g. a spouse
// or child whose passport was confirmed alongside this client's on an
// earlier job) -- instead of making the translator re-upload passports
// DeepT already has. Mints a fresh session for each via the same
// /passport/confirm endpoint the manual upload flow uses (it only needs
// identity fields, not an actual image), so nothing downstream needs to
// know these came from a saved profile rather than a fresh scan. Every
// person added this way still shows up in the normal confirmed-passports
// list with its own remove button, so a translator can drop anyone not
// needed for this particular job before continuing.
async function openChatForClient() {
    if (!currentClientDetailId) return;
    selectedClientId = currentClientDetailId;
    mainContactClientId = currentClientDetailId;

    try {
        const token = localStorage.getItem('deept_token');
        const res = await fetch(`${CORE}/clients/${currentClientDetailId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
            const client = await res.json();
            const people = [client, ...(client.related_persons || [])];
            let addedCount = 0;
            for (const p of people) {
                if (!(p.first_name || '').trim() && !(p.last_name || '').trim()) continue;
                // Don't re-add someone already in the list (e.g. the
                // translator clicked "New Project" for this client twice).
                if (p.national_id && confirmedPassports.some(cp => cp.national_id === p.national_id)) continue;
                const first  = (p.first_name  || '').trim().toUpperCase();
                const last   = (p.last_name   || '').trim().toUpperCase();
                const father = (p.father_name || '').trim().toUpperCase();
                const dob    = (p.date_of_birth || '').trim();
                const national = (p.national_id || '').trim();
                try {
                    const r = await fetch(`${getActiveBackendOrigin()}/passport/confirm`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ first_name: first, last_name: last, father_name: father, date_of_birth: dob, national_id: national })
                    });
                    if (r.ok) {
                        const d = await r.json();
                        confirmedPassports.push({ session_id: d.session_id, first_name: first, last_name: last, father_name: father, date_of_birth: dob, national_id: national });
                        addedCount++;
                    }
                } catch (e) { /* one person's session failing shouldn't block the rest */ }
            }
            if (addedCount > 0) {
                updateClientBadge();
                showToast(addedCount > 1
                    ? `✅ اطلاعات ${addedCount} نفر از پروفایل این مشتری بارگذاری شد`
                    : `✅ اطلاعات مشتری از پروفایل بارگذاری شد`);
            }
        }
    } catch (e) { /* fall through -- worst case, translator uploads a passport manually as before */ }

    navigateTo('/new-project');
    // Force 'doctype': a document type still needs picking regardless of
    // whether identity info came pre-filled -- see openChatInterface()'s
    // forceStage doc comment.
    openChatInterface(false, 'doctype');
}

// ── Open the office-wide work schedule (monthly view by default, weekly
// as the alternate) ─────────────────────────────────────────────────────
let scheduleWeekStart = null;
let scheduleTypeFilter = null;
let scheduleWeekOrders = [];
let scheduleViewMode = 'month'; // 'month' (default) | 'week'

/* ============ SECTION: OFFICE WEEKLY SCHEDULE ============ */
function openWorkSchedulePage() {
    if (!currentUserSession) { openAuthModal(); return; }
    showFullView('workSchedulePage');
    navigateTo('/schedule');
    scheduleWeekStart = startOfPersianWeek(new Date());
    scheduleTypeFilter = null;
    scheduleViewMode = 'month';
    updateScheduleViewModeButtons();
    setScheduleTypeFilter(null); // also renders once, in the mode set above
}

function closeWorkSchedulePage() {
    document.getElementById('workSchedulePage').classList.add('hidden');
    document.body.style.overflow = 'auto';
    openWorkspaceDashboard(false);
}

// ── Full-window settings page: translation preferences (font, header/
// certification wording, date format) and per-document-type phrase
// overrides. Previously crammed into the dashboard's narrow sidebar
// column; moved here so both settings cards get real room to breathe.
/* ============ SECTION: SETTINGS (translation pref + phrases) ============ */
function openSettingsPage(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    showFullView('settingsPage');
    if (pushHistory) navigateTo('/settings');
    loadPreferences();
    loadDocumentPhrasesCatalog();
}

function closeSettingsPage() {
    document.getElementById('settingsPage').classList.add('hidden');
    document.body.style.overflow = 'auto';
    openWorkspaceDashboard(false);
}

// تنظیمات حساب -- its own top-level page (see the header's "حساب" button +
// صفحه نخست card), for the operations that touch the account itself rather
// than a translation: changing the password and the login email. See
// index.html's #accountSettingsPage and DeepT-Core's auth.py.
function openAccountSettingsPage(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    showFullView('accountSettingsPage');
    if (pushHistory) navigateTo('/account-settings');
    const emailEl = document.getElementById('acct-current-email');
    if (emailEl) emailEl.textContent = currentUserSession.email || '—';
    ['acct-cur-pass', 'acct-new-pass', 'acct-new-pass2', 'acct-new-email', 'acct-email-pass'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    ['acct-pass-status', 'acct-email-status'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
    });
    document.getElementById('fin-pin-new').value = '';
    document.getElementById('fin-pin-current').value = '';
    document.getElementById('fin-pin-status-msg').classList.add('hidden');
    loadFinancePinStatus();
}

function closeAccountSettingsPage() {
    document.getElementById('accountSettingsPage').classList.add('hidden');
    document.getElementById('docSamplesPage').classList.add('hidden');
    document.body.style.overflow = 'auto';
    openWorkspaceDashboard(false);
}

// نمونه مدارک -- redacted real-world sample of every active document type in
// DOCUMENT_REGISTRY (images in assets/doc-samples/), so a user can compare
// "does what I have look like this" before uploading. One image per type,
// except national-id-card which shows front+back since both sides matter.
// New document types just need an entry here (and the matching image file)
// -- nothing else changes, same philosophy as DOCUMENT_REGISTRY itself.
const DOC_SAMPLE_IMAGES = {
    'police-certificate':            ['police-certificate.jpg'],
    'vehicle-deed':                  ['vehicle-deed.jpg'],
    'notary-deed':                   ['notary-deed.jpg'],
    'academic-transcript':           ['academic-transcript.jpg'],
    'gazette-notice':                ['gazette-notice.jpg'],
    'high-school-transcript':        ['high-school-transcript.jpg'],
    'ownership-deed':                ['ownership-deed.jpg'],
    'azad-transcript':               ['azad-transcript.jpg'],
    'general-transcript':            ['general-transcript.jpg'],
    'insurance-record':              ['insurance-record.jpg'],
    'consolidated-insurance-record': ['consolidated-insurance-record.jpg'],
    'insurance-list-receipt':        ['insurance-list-receipt-p1.jpg', 'insurance-list-receipt-p2.jpg'],
    'insurance-wage-record':         ['insurance-wage-record.jpg'],
    'building-permit':               ['building-permit.jpg'],
    'kerman-medical-transcript':     ['medical-hourly-transcript.jpg'],
    'national-id-card':              ['national-id-card-front.jpg', 'national-id-card-back.jpg'],
};

function openDocSamplesPage(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    showFullView('docSamplesPage');
    if (pushHistory) navigateTo('/doc-samples');
    document.getElementById('docSamplesSearch').value = '';
    renderDocSamplesGallery('');
}

function closeDocSamplesPage() {
    document.getElementById('docSamplesPage').classList.add('hidden');
    document.body.style.overflow = 'auto';
    openWorkspaceDashboard(false);
}

function renderDocSamplesGallery(query) {
    const grid = document.getElementById('docSamplesGrid');
    if (!grid) return;
    const q = (query || '').trim().toLowerCase();

    const entries = Object.entries(DOCUMENT_REGISTRY).filter(([key, doc]) => {
        if (!DOC_SAMPLE_IMAGES[key]) return false; // no sample image yet -- skip rather than show a broken card
        if (!docVisibleToUser(doc)) return false;
        if (!q) return true;
        return doc.label.toLowerCase().includes(q);
    });

    if (!entries.length) {
        grid.innerHTML = `<p class="col-span-full text-center py-8 text-sm" style="color:var(--text-muted);">موردی یافت نشد</p>`;
        return;
    }

    grid.innerHTML = entries.map(([key, doc]) => `
        <button type="button" onclick="openDocSampleLightbox('${key}')" class="workspace-panel p-3 text-right transition hover:opacity-90">
            <div class="rounded-lg overflow-hidden mb-2" style="border:1px solid var(--border-subtle);">
                <img src="assets/doc-samples/${DOC_SAMPLE_IMAGES[key][0]}" alt="${escapeHtml(doc.label)}" class="w-full h-40 object-cover object-top">
            </div>
            <span class="block text-xs font-bold" style="color:var(--text-main);">${escapeHtml(doc.label)}</span>
        </button>
    `).join('');
}

function openDocSampleLightbox(key) {
    const doc = DOCUMENT_REGISTRY[key];
    const images = DOC_SAMPLE_IMAGES[key];
    if (!doc || !images) return;
    document.getElementById('docSampleLightboxTitle').textContent = doc.label;
    document.getElementById('docSampleLightboxImages').innerHTML = images.map(f =>
        `<img src="assets/doc-samples/${f}" alt="${escapeHtml(doc.label)}" class="w-full rounded-lg" style="border:1px solid var(--border-subtle);">`
    ).join('');
    document.getElementById('docSampleLightbox').classList.remove('hidden');
    document.getElementById('docSampleLightbox').classList.add('flex');
}

function closeDocSampleLightbox() {
    document.getElementById('docSampleLightbox').classList.add('hidden');
    document.getElementById('docSampleLightbox').classList.remove('flex');
}

function showAccountStatus(id, msg, ok) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = msg;
    el.style.color = ok ? '#34d399' : '#f87171';
    el.classList.remove('hidden');
}

async function changeAccountPassword() {
    const cur = document.getElementById('acct-cur-pass').value;
    const nw  = document.getElementById('acct-new-pass').value;
    const nw2 = document.getElementById('acct-new-pass2').value;
    const btn = document.getElementById('acct-pass-btn');
    if (!cur || !nw || !nw2) { showAccountStatus('acct-pass-status', 'لطفاً همه فیلدها را پر کنید.', false); return; }
    if (nw.length < 8)       { showAccountStatus('acct-pass-status', 'رمز عبور جدید باید حداقل ۸ کاراکتر باشد.', false); return; }
    if (nw !== nw2)          { showAccountStatus('acct-pass-status', 'رمز عبور جدید و تکرار آن یکسان نیستند.', false); return; }

    const originalLabel = btn.textContent;
    btn.disabled = true; btn.textContent = 'در حال ثبت...';
    try {
        const res = await fetch(`${CORE}/auth/change-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` },
            body: JSON.stringify({ current_password: cur, new_password: nw })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        showAccountStatus('acct-pass-status', '✅ ' + (data.message || 'رمز عبور با موفقیت تغییر کرد.'), true);
        ['acct-cur-pass', 'acct-new-pass', 'acct-new-pass2'].forEach(id => { document.getElementById(id).value = ''; });
    } catch (e) {
        showAccountStatus('acct-pass-status', '❌ ' + e.message, false);
    } finally {
        btn.disabled = false; btn.textContent = originalLabel;
    }
}

async function changeAccountEmail() {
    const newEmail = document.getElementById('acct-new-email').value.trim();
    const pass     = document.getElementById('acct-email-pass').value;
    const btn      = document.getElementById('acct-email-btn');
    if (!newEmail || !pass)        { showAccountStatus('acct-email-status', 'لطفاً همه فیلدها را پر کنید.', false); return; }
    if (!newEmail.includes('@'))   { showAccountStatus('acct-email-status', 'یک ایمیل معتبر وارد کنید.', false); return; }

    const originalLabel = btn.textContent;
    btn.disabled = true; btn.textContent = 'در حال ارسال...';
    try {
        const res = await fetch(`${CORE}/auth/change-email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` },
            body: JSON.stringify({ new_email: newEmail, password: pass })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        showAccountStatus('acct-email-status', '✅ ' + (data.message || 'لینک تایید ارسال شد.'), true);
        ['acct-new-email', 'acct-email-pass'].forEach(id => { document.getElementById(id).value = ''; });
    } catch (e) {
        showAccountStatus('acct-email-status', '❌ ' + e.message, false);
    } finally {
        btn.disabled = false; btn.textContent = originalLabel;
    }
}

// حضور غیاب پرسنل -- its own top-level page (see the header's "🕐 حضور
// غیاب پرسنل" button), not a settings card: staff roster management, a
// live "who's here right now" view, the full timesheet, and the clock
// in/out action itself all live together here. Office accounts only --
// an individual account has no staff to manage.
function openHrPage(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    if (currentUserSession.type !== 'office') {
        showToast('این بخش فقط برای حساب‌های دارالترجمه (دفتر) در دسترس است.');
        return;
    }
    showFullView('hrPage');
    if (pushHistory) navigateTo('/hr');
    loadHrSettings();
}

function closeHrPage() {
    closeHrDialogs();
    document.getElementById('hrPage').classList.add('hidden');
    document.body.style.overflow = 'auto';
    openWorkspaceDashboard(false);
}

// نرخنامه من -- its own top-level page (see the header's dedicated button),
// not a settings card, since it's a long, frequently-referenced list a
// translator jumps to directly while building an invoice.
function openMyPriceListPage(pushHistory = true) {
    if (!currentUserSession) { openAuthModal(); return; }
    showFullView('myPriceListPage');
    if (pushHistory) navigateTo('/price-list');
    loadMyPriceListCatalog();
}

function closeMyPriceListPage() {
    document.getElementById('myPriceListPage').classList.add('hidden');
    document.body.style.overflow = 'auto';
    openWorkspaceDashboard(false);
}

function setScheduleWeekToToday() {
    scheduleWeekStart = startOfPersianWeek(new Date());
    renderSchedule();
}

function shiftSchedulePeriod(n) {
    if (!scheduleWeekStart) scheduleWeekStart = startOfPersianWeek(new Date());
    if (scheduleViewMode === 'week') {
        scheduleWeekStart.setDate(scheduleWeekStart.getDate() + n * 7);
    } else {
        // Step by a real Jalali month, not a Gregorian one (setMonth()
        // would drift the displayed month out of sync with the label
        // within a step or two, since Jalali/Gregorian month boundaries
        // don't line up). Clamps the day-of-month to the target month's
        // actual length, same as JS Date's own end-of-month rollover
        // behavior for setMonth().
        const { y: jy, m: jm, d: jd } = gregorianToJalali(scheduleWeekStart);
        let newJy = jy, newJm = jm + n;
        while (newJm > 12) { newJm -= 12; newJy++; }
        while (newJm < 1) { newJm += 12; newJy--; }
        const { firstDay, lastDay } = jalaliMonthBounds(newJy, newJm);
        const monthLength = Math.round((lastDay - firstDay) / 86400000) + 1;
        scheduleWeekStart = jalaliToGregorian(newJy, newJm, Math.min(jd, monthLength));
    }
    renderSchedule();
}

function updateScheduleViewModeButtons() {
    ['month', 'week'].forEach(m => {
        const el = document.getElementById('sv-' + m);
        if (!el) return;
        const active = m === scheduleViewMode;
        el.style.background = active ? 'var(--accent)' : 'var(--bg-main)';
        el.style.color = active ? 'var(--btn-text-on-accent)' : 'var(--text-main)';
        el.style.borderColor = active ? 'transparent' : 'var(--border-subtle)';
    });
}

function setScheduleViewMode(mode) {
    scheduleViewMode = mode;
    updateScheduleViewModeButtons();
    renderSchedule();
}

function setScheduleTypeFilter(type) {
    scheduleTypeFilter = type;
    ['all', 'TAYIDI', 'MEHR_MOTARJEM', 'TASK'].forEach(t => {
        const el = document.getElementById('sf-' + t);
        if (!el) return;
        const active = (type === null && t === 'all') || type === t;
        if (t === 'all') {
            el.style.background = active ? 'var(--accent)' : 'var(--bg-main)';
            el.style.color = active ? 'var(--btn-text-on-accent)' : 'var(--text-main)';
            el.style.borderColor = active ? 'transparent' : 'var(--border-subtle)';
        } else {
            const color = WORK_ORDER_TYPE_FA[t].color;
            el.style.background = active ? color : 'var(--bg-main)';
            el.style.color = active ? '#000' : color;
            el.style.borderColor = color;
            el.style.fontWeight = active ? '900' : '700';
        }
    });
    renderSchedule();
}

function renderSchedule() {
    return scheduleViewMode === 'month' ? renderScheduleMonth() : renderScheduleWeekView();
}

// Shared by both views: fetches work orders for a date range, honoring
// the current scheduleTypeFilter -- the only thing that differs between
// the weekly and monthly view is which range gets passed in.
async function fetchScheduleOrders(fromISO, toISO) {
    const url = new URL(`${CORE}/work-orders`);
    url.searchParams.set('from', fromISO);
    url.searchParams.set('to', toISO);
    if (scheduleTypeFilter) url.searchParams.set('order_type', scheduleTypeFilter);
    const res = await fetch(url, { headers: { 'Authorization': `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error();
    return res.json();
}

// Shared by both views: the flat chronological order list below the grid.
function renderScheduleOrderList(orders, emptyMessage) {
    const list = document.getElementById('scheduleOrderList');
    if (!orders.length) {
        list.innerHTML = `<div class="text-xs text-center py-4" style="color:var(--text-muted);">${emptyMessage}</div>`;
        return;
    }
    orders.sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));
    list.innerHTML = orders.map(o => {
        const t = WORK_ORDER_TYPE_FA[o.order_type] || { text: o.order_type, color: 'var(--accent)' };
        const s = WORK_ORDER_STATUS_FA[o.status] || { text: o.status, color: 'var(--text-muted)' };
        const done = o.status === 'DONE';
        return `
          <div onclick="openScheduleOrderDetail('${o.id}')" class="flex items-center justify-between gap-3 p-2.5 rounded-lg text-xs cursor-pointer transition hover:opacity-85" style="background:var(--bg-main);border:1px solid var(--border-subtle);">
            <div class="flex items-center gap-2 min-w-0">
              ${scheduleDoneCheckboxHtml(o.id, done)}
              <span class="inline-block w-2.5 h-2.5 rounded-sm shrink-0" style="background:${t.color};"></span>
              <span class="font-bold en truncate" style="color:${done ? 'var(--text-muted)' : 'var(--text-main)'};${done ? 'text-decoration:line-through;' : ''}">${o.client_name ? escapeHtml(o.client_name) + (o.title ? ' — ' + escapeHtml(o.title) : '') : escapeHtml(o.title || '—')}</span>
            </div>
            <div class="flex items-center gap-3 shrink-0">
              <span class="en font-bold" style="color:${o.due_date ? 'var(--accent)' : 'var(--text-muted)'};">${o.due_date || 'بدون ددلاین'}</span>
              <span style="color:${t.color};">${t.text}</span>
              <span class="en" style="color:${s.color};">${s.text}</span>
              ${o.client_id ? `<button onclick="event.stopPropagation();openClientProfile('${o.client_id}')" class="text-[11px] font-bold px-2 py-1 rounded-md" style="background:var(--card-surface);color:var(--accent);border:1px solid var(--border-color);">مشتری</button>` : ''}
            </div>
          </div>`;
    }).join('');
}

// ── Drag a schedule item from one day cell to another (month or week view)
// to reschedule it -- "دیدم فردا تحویل شد، باید جابجاش کنم" without typing
// a new date. Native HTML5 drag-and-drop: the item chip is the drag
// source, the whole day cell is the drop target. Desktop/mouse only (the
// HTML5 DnD spec has no touch equivalent), matching how this was asked for
// ("با موس می‌گیریم... می‌ذاریم").
let scheduleDraggingOrderId = null;

function scheduleDragStart(event, orderId) {
    scheduleDraggingOrderId = orderId;
    event.dataTransfer.effectAllowed = 'move';
    try { event.dataTransfer.setData('text/plain', orderId); } catch (e) { /* Safari needs the try/catch, not the data itself */ }
}

function scheduleDragOver(event) {
    if (!scheduleDraggingOrderId) return;
    event.preventDefault();
    event.currentTarget.style.outline = '2px dashed var(--accent)';
    event.currentTarget.style.outlineOffset = '-2px';
}

function scheduleDragLeave(event) {
    event.currentTarget.style.outline = 'none';
}

async function scheduleDrop(event, iso) {
    event.preventDefault();
    event.currentTarget.style.outline = 'none';
    const orderId = scheduleDraggingOrderId;
    scheduleDraggingOrderId = null;
    if (!orderId) return;
    const order = (scheduleWeekOrders || []).find(o => o.id === orderId);
    if (!order || order.due_date === iso) return;
    try {
        const res = await fetch(`${CORE}/work-orders/${orderId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` },
            body: JSON.stringify({ due_date: iso }),
        });
        if (!res.ok) throw new Error();
        showToast('تاریخ جابجا شد.');
        await renderSchedule();
    } catch (e) {
        showToast('خطا در جابجایی تاریخ.');
    }
}

async function renderScheduleWeekView() {
    const grid = document.getElementById('scheduleWeekGrid');
    const list = document.getElementById('scheduleOrderList');
    if (!grid || !list) return;
    if (!scheduleWeekStart) scheduleWeekStart = startOfPersianWeek(new Date());

    const days = [];
    for (let i = 0; i < 7; i++) {
        const d = new Date(scheduleWeekStart);
        d.setDate(scheduleWeekStart.getDate() + i);
        days.push(d);
    }
    const fromISO = fmtWeekISO(days[0]);
    const toISO = fmtWeekISO(days[6]);

    const startFmt = days[0].toLocaleDateString('fa-IR', { day: 'numeric', month: 'long', year: 'numeric' });
    const endFmt = days[6].toLocaleDateString('fa-IR', { day: 'numeric', month: 'long' });
    document.getElementById('scheduleWeekLabel').textContent = `${startFmt} — ${endFmt}`;
    document.getElementById('scheduleGregorianRangeLabel').textContent = formatGregorianRangeLabel(days[0], days[6]);
    document.getElementById('scheduleListHeading').textContent = '📋 سفارش‌های این هفته';

    // Only blank the grid out on the very first render (nothing in it yet)
    // -- every later call here is a refresh after some quick action (drag-
    // drop a day, tick the done checkmark, page to another week), and
    // flashing the whole grid to a loading placeholder each time looks
    // broken for something that fast. Keep the current grid showing
    // instead; it gets replaced in one shot once the new data is in.
    if (!grid.children.length) {
        grid.innerHTML = `<div class="text-xs text-center py-6" style="color:var(--text-muted);grid-column:1/-1;">در حال بارگذاری تقویم...</div>`;
    }

    let orders = [];
    try {
        orders = await fetchScheduleOrders(fromISO, toISO);
    } catch (e) {
        grid.innerHTML = `<div class="text-xs text-center py-6" style="color:#f87171;grid-column:1/-1;">خطا در دریافت زمان‌بندی.
            <button onclick="renderScheduleWeekView()" class="block mx-auto mt-2 text-[11px] font-bold px-3 py-1 rounded-lg" style="background:var(--card-surface);color:var(--accent);border:1px solid var(--border-color);">🔄 تلاش مجدد</button>
        </div>`;
        list.innerHTML = '';
        return;
    }
    scheduleWeekOrders = orders;

    const todayISO = fmtWeekISO(new Date());
    const byDay = {};
    for (const o of orders) byDay[o.due_date || ''] = (byDay[o.due_date || ''] || []).concat(o);

    grid.innerHTML = days.map((d, idx) => {
        const iso = fmtWeekISO(d);
        const isToday = todayISO === iso;
        const dJalali = gregorianToJalali(d);
        const isFriday = d.getDay() === 5;
        const holidayName = getIranHolidayName(dJalali.y, dJalali.m, dJalali.d);
        const dayOrders = byDay[iso] || [];
        const pendingCount = dayOrders.filter(o => o.status === 'PENDING').length;
        const overdue = dayOrders.some(o => o.status === 'PENDING' && o.due_date && o.due_date < todayISO);
        // Bottom-left Gregorian day -- same as the month grid below (see
        // renderScheduleMonth()). The Gregorian month itself is shown once,
        // prominently, in the scheduleGregorianRangeLabel header instead of
        // repeated faintly on individual cells.
        const gregDay = d.getDate();

        const itemsHtml = dayOrders.length
            ? dayOrders.map(o => {
                const t = WORK_ORDER_TYPE_FA[o.order_type] || { text: o.order_type, color: 'var(--accent)' };
                const s = WORK_ORDER_STATUS_FA[o.status] || { text: o.status, color: 'var(--text-muted)' };
                const done = o.status === 'DONE';
                return `
                  <div draggable="true" ondragstart="scheduleDragStart(event,'${o.id}')" onclick="openScheduleOrderDetail('${o.id}')" title="نمایش جزئیات · برای جابجایی به روز دیگر بکشید" class="p-1.5 rounded-md text-[10px] cursor-pointer mb-1 hover:opacity-85" style="background:${(t.color) + '33'};border:1px solid ${t.color}55;border-left:3px solid ${t.color};">
                    <div class="flex items-center gap-1.5 min-w-0">
                      ${scheduleDoneCheckboxHtml(o.id, done)}
                      <span class="font-bold truncate" style="color:${done ? 'var(--text-muted)' : 'var(--text-main)'};${done ? 'text-decoration:line-through;' : ''}">${o.client_name ? escapeHtml(o.client_name) + (o.title ? ' · ' + escapeHtml(o.title) : '') : escapeHtml(o.title || '—')}</span>
                    </div>
                    <div class="flex items-center justify-between mt-0.5" style="color:var(--text-muted);">
                      <span style="color:${t.color};">${t.text}</span>
                      <span class="en" style="color:${s.color};">${s.text}</span>
                    </div>
                  </div>`;
              }).join('')
            : `<div class="text-[10px] text-center py-2" style="color:var(--text-muted);">—</div>`;

        return `
          <div ondragover="scheduleDragOver(event)" ondragleave="scheduleDragLeave(event)" ondrop="scheduleDrop(event,'${iso}')" class="p-1.5 rounded-lg" title="${escapeHtml(holidayName)}" style="display:flex;flex-direction:column;background:${isToday ? 'var(--accent-hover)' : 'var(--bg-main)'};border:1px solid ${holidayName ? 'rgba(248,113,113,0.5)' : (isToday ? 'var(--border-color)' : 'var(--border-subtle)')};${overdue ? 'box-shadow:0 0 0 1px rgba(248,113,113,0.4);' : ''}">
            <div class="flex items-center justify-between mb-1.5" style="padding-bottom:4px;border-bottom:1px solid var(--divider);">
                <span class="text-[11px] font-black" style="color:${holidayName || isFriday ? '#f87171' : (isToday ? 'var(--accent)' : 'var(--text-main)')};">${WEEKDAY_FA[idx]}</span>
                <span class="flex items-center gap-1.5">
                  <span class="text-[10px] font-bold" style="color:${holidayName || isFriday ? '#f87171' : (isToday ? 'var(--accent)' : 'var(--text-muted)')};">${toPersianDigits(dJalali.d)}</span>
                  <button type="button" onclick="openDayTaskModal('${iso}')" title="افزودن به این روز" class="flex items-center justify-center text-[10px] font-black rounded leading-none" style="width:14px;height:14px;background:var(--card-surface);color:var(--accent);border:1px solid var(--border-color);">+</button>
                </span>
            </div>
            ${holidayName ? `<div class="text-[9px] font-bold mb-1 truncate" style="color:#f87171;">🔴 ${escapeHtml(holidayName)}</div>` : ''}
            ${pendingCount ? `<div class="text-[9px] font-bold mb-1" style="color:var(--accent);"><span class="en">${pendingCount}</span> در انتظار</div>` : ''}
            ${overdue ? `<div class="text-[9px] font-bold mb-1" style="color:#f87171;">⚠ ددلاین گذشته</div>` : ''}
            ${itemsHtml}
            <div class="en text-[8px] font-bold" style="color:var(--text-muted);opacity:.65;text-align:left;margin-top:auto;padding-top:4px;">${gregDay}</div>
          </div>`;
    }).join('');

    renderScheduleOrderList(orders, '// در این هفته سفارشی ثبت نشده');
}

// Monthly grid (the default view): a full calendar month, Sat-first per
// WEEKDAY_FA/startOfPersianWeek's convention, including the leading/
// trailing days from adjacent months needed to fill out complete weeks
// (dimmed via `inMonth`) so every row has all 7 columns. Reuses the exact
// same #scheduleWeekGrid container as the weekly view (still a
// repeat(7,...) CSS grid either way) -- only the day-cell content differs,
// since a month cell has far less room per day than a week cell.
async function renderScheduleMonth() {
    const grid = document.getElementById('scheduleWeekGrid');
    const list = document.getElementById('scheduleOrderList');
    if (!grid || !list) return;
    if (!scheduleWeekStart) scheduleWeekStart = startOfPersianWeek(new Date());

    // The "month" here is the real Jalali month scheduleWeekStart falls in
    // -- NOT the Gregorian month of the same JS Date, which almost never
    // lines up with it (Jalali months start ~11 days into a Gregorian
    // month and have different lengths). jalaliMonthBounds() finds the
    // actual first/last Gregorian date of that Jalali month; the grid is
    // then padded out to full weeks the same way the week view already is.
    const { y: jy, m: jm } = gregorianToJalali(scheduleWeekStart);
    const { firstDay: monthFirstDay, lastDay: monthLastDay } = jalaliMonthBounds(jy, jm);
    const calStart = startOfPersianWeek(monthFirstDay);
    const calEnd = startOfPersianWeek(monthLastDay);
    calEnd.setDate(calEnd.getDate() + 6);

    const days = [];
    for (let d = new Date(calStart); d <= calEnd; d.setDate(d.getDate() + 1)) {
        days.push(new Date(d));
    }
    const fromISO = fmtWeekISO(days[0]);
    const toISO = fmtWeekISO(days[days.length - 1]);

    document.getElementById('scheduleWeekLabel').textContent =
        monthFirstDay.toLocaleDateString('fa-IR', { month: 'long', year: 'numeric' });
    document.getElementById('scheduleGregorianRangeLabel').textContent =
        formatGregorianRangeLabel(monthFirstDay, monthLastDay);
    document.getElementById('scheduleListHeading').textContent = '📋 سفارش‌های این ماه';

    // See renderScheduleWeekView()'s identical check -- only the very
    // first render should blank the grid to a loading placeholder.
    if (!grid.children.length) {
        grid.innerHTML = `<div class="text-xs text-center py-6" style="color:var(--text-muted);grid-column:1/-1;">در حال بارگذاری تقویم...</div>`;
    }

    let orders = [];
    try {
        orders = await fetchScheduleOrders(fromISO, toISO);
    } catch (e) {
        grid.innerHTML = `<div class="text-xs text-center py-6" style="color:#f87171;grid-column:1/-1;">خطا در دریافت زمان‌بندی.
            <button onclick="renderScheduleMonth()" class="block mx-auto mt-2 text-[11px] font-bold px-3 py-1 rounded-lg" style="background:var(--card-surface);color:var(--accent);border:1px solid var(--border-color);">🔄 تلاش مجدد</button>
        </div>`;
        list.innerHTML = '';
        return;
    }
    scheduleWeekOrders = orders;

    const todayISO = fmtWeekISO(new Date());
    const byDay = {};
    for (const o of orders) byDay[o.due_date || ''] = (byDay[o.due_date || ''] || []).concat(o);

    const headerHtml = WEEKDAY_FA.map((w, idx) => `<div class="text-[10px] font-black text-center py-1" style="color:${idx === 6 ? '#f87171' : 'var(--text-muted)'};">${w}</div>`).join('');

    const cellsHtml = days.map(d => {
        const iso = fmtWeekISO(d);
        const isToday = todayISO === iso;
        const dJalali = gregorianToJalali(d);
        const inMonth = dJalali.y === jy && dJalali.m === jm;
        const isFriday = d.getDay() === 5;
        const holidayName = getIranHolidayName(dJalali.y, dJalali.m, dJalali.d);
        const dayOrders = byDay[iso] || [];
        const pendingCount = dayOrders.filter(o => o.status === 'PENDING').length;
        const overdue = dayOrders.some(o => o.status === 'PENDING' && o.due_date && o.due_date < todayISO);
        // Gregorian day, bottom-left of the cell, English digits -- the
        // Gregorian month itself is shown once, prominently, in the
        // scheduleGregorianRangeLabel header instead of repeated faintly
        // on individual cells.
        const gregDay = d.getDate();

        const itemsHtml = dayOrders.map(o => {
            const t = WORK_ORDER_TYPE_FA[o.order_type] || { text: o.order_type, color: 'var(--accent)' };
            const done = o.status === 'DONE';
            return `
              <div draggable="true" ondragstart="scheduleDragStart(event,'${o.id}')" onclick="openScheduleOrderDetail('${o.id}')" title="نمایش جزئیات · برای جابجایی به روز دیگر بکشید" class="flex items-center gap-1 px-1 rounded text-[9px] font-bold cursor-pointer mb-0.5 hover:opacity-85" style="background:${(t.color) + '33'};border-inline-start:2px solid ${t.color};color:${done ? 'var(--text-muted)' : 'var(--text-main)'};${done ? 'text-decoration:line-through;' : ''}">
                ${scheduleDoneCheckboxHtml(o.id, done, true)}
                <span class="truncate">${escapeHtml(o.client_name || o.title || '')}</span>
              </div>`;
        }).join('');

        return `
          <div ondragover="scheduleDragOver(event)" ondragleave="scheduleDragLeave(event)" ondrop="scheduleDrop(event,'${iso}')" class="p-1 rounded-lg" title="${escapeHtml(holidayName)}" style="display:flex;flex-direction:column;min-height:64px;background:${isToday ? 'var(--accent-hover)' : 'var(--bg-main)'};border:1px solid ${holidayName ? 'rgba(248,113,113,0.5)' : (isToday ? 'var(--border-color)' : 'var(--border-subtle)')};opacity:${inMonth ? '1' : '.45'};${overdue ? 'box-shadow:0 0 0 1px rgba(248,113,113,0.4);' : ''}">
            <div class="flex items-center justify-between mb-1">
              <span class="text-[10px] font-bold" style="color:${holidayName || isFriday ? '#f87171' : (isToday ? 'var(--accent)' : (inMonth ? 'var(--text-main)' : 'var(--text-muted)'))};">${toPersianDigits(dJalali.d)}</span>
              <span class="flex items-center gap-1">
                ${pendingCount ? `<span class="text-[8px] font-bold en" style="color:var(--accent);">${pendingCount}</span>` : ''}
                <button type="button" onclick="openDayTaskModal('${iso}')" title="افزودن به این روز" class="flex items-center justify-center text-[10px] font-black rounded leading-none" style="width:14px;height:14px;background:var(--card-surface);color:var(--accent);border:1px solid var(--border-color);">+</button>
              </span>
            </div>
            ${holidayName ? `<div class="text-[8px] font-bold mb-0.5 truncate" style="color:#f87171;">🔴 ${escapeHtml(holidayName)}</div>` : ''}
            ${itemsHtml}
            <div class="en text-[8px] font-bold" style="color:var(--text-muted);opacity:.65;text-align:left;margin-top:auto;padding-top:2px;">${gregDay}</div>
          </div>`;
    }).join('');

    grid.innerHTML = headerHtml + cellsHtml;

    renderScheduleOrderList(orders, '// در این ماه سفارشی ثبت نشده');
}

// ── "+" on a day cell (office-wide schedule, month or week view): quick-add
// anything to that day -- a freeform note (order_type "TASK", no client
// required) or, if a client is picked, an actual TAYIDI/MEHR_MOTARJEM work
// order. Reuses /work-orders (which now accepts an optional client_id)
// rather than a separate table, so these entries show up on the calendar
// exactly like any other order.
let dayTaskDraftType = 'TASK';
let dayTaskDraftDate = null;      // ISO date of the clicked cell
let dayTaskClientSearchDebounce = null;

function openDayTaskModal(iso) {
    if (!currentUserSession) { openAuthModal(); return; }
    dayTaskDraftType = 'TASK';
    dayTaskDraftDate = iso;
    document.getElementById('dt-date-label').textContent = formatIsoAsJalaliDisplay(iso);
    document.getElementById('dt-title').value = '';
    document.getElementById('dt-notes').value = '';
    document.getElementById('dt-client-national-id').value = '';
    document.getElementById('dt-client-first-name').value = '';
    document.getElementById('dt-client-last-name').value = '';
    document.getElementById('dt-client-match-note').classList.add('hidden');
    const nameResultsEl = document.getElementById('dt-client-name-results');
    if (nameResultsEl) { nameResultsEl.classList.add('hidden'); nameResultsEl.innerHTML = ''; }
    refreshDayTaskTypeBtns();
    document.getElementById('dayTaskModal').classList.remove('hidden');
}

function closeDayTaskModal() {
    document.getElementById('dayTaskModal').classList.add('hidden');
}

function selectDayTaskType(type) {
    dayTaskDraftType = type;
    refreshDayTaskTypeBtns();
}

function refreshDayTaskTypeBtns() {
    ['TASK', 'TAYIDI', 'MEHR_MOTARJEM'].forEach(t => {
        const el = document.getElementById('dt-type-' + t);
        if (!el) return;
        const active = dayTaskDraftType === t;
        const color = WORK_ORDER_TYPE_FA[t].color;
        el.style.background = active ? color : 'var(--bg-main)';
        el.style.color = active ? '#000' : color;
        el.style.borderColor = color;
        el.style.fontWeight = active ? '900' : '700';
    });
    // Only a freeform یادداشت (TASK) can go client-less -- see
    // submitDayTask()/create_work_order's matching validation. Label reflects
    // whichever rule currently applies so it's never shown as "optional"
    // right before the submit rejects it for being empty.
    const label = document.getElementById('dt-client-label');
    if (label) {
        label.textContent = dayTaskDraftType === 'TASK'
            ? 'مشتری (اختیاری — برای یک پروژه ترجمه)'
            : 'مشتری (الزامی)';
    }
}

// Typing into ANY of the 3 fields (national ID, first name, last name)
// searches as-you-type (debounced) on whatever partial text is there --
// a translator may only remember part of a returning client's national ID
// or name, so a full exact value was too strict a bar to search on. Every
// non-empty field is required to match (AND'd client-side, since GET
// /clients?q= only matches a single needle against each field separately),
// so filling in more fields narrows the results rather than conflicting
// with them. Either way (match found or not) the 3 fields themselves are
// what gets submitted; work_orders.py's own find-or-create (same
// upsert_client_by_national_id() every other client-creation path already
// uses) is the real source of truth -- this is purely UX sugar for finding
// someone already on file instead of re-typing them as a new client.
function dtClientFieldChanged() {
    document.getElementById('dt-client-match-note').classList.add('hidden');
    clearTimeout(dayTaskClientSearchDebounce);
    const nationalId = document.getElementById('dt-client-national-id').value.trim();
    const firstName = document.getElementById('dt-client-first-name').value.trim();
    const lastName = document.getElementById('dt-client-last-name').value.trim();
    // Require at least 2 characters somewhere before searching -- a single
    // character would return too broad/noisy a result set to be useful.
    if (nationalId.length < 2 && firstName.length < 2 && lastName.length < 2) {
        dtHideNameResults();
        return;
    }
    dayTaskClientSearchDebounce = setTimeout(() => dtSearchClients(nationalId, firstName, lastName), 300);
}

function dtHideNameResults() {
    const el = document.getElementById('dt-client-name-results');
    if (!el) return;
    el.classList.add('hidden');
    el.innerHTML = '';
}

async function dtSearchClients(nationalId, firstName, lastName) {
    try {
        const url = new URL(`${CORE}/clients`);
        url.searchParams.set('q', nationalId || firstName || lastName);
        const res = await fetch(url, { headers: { 'Authorization': `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error();
        const clients = await res.json();
        const nid = nationalId.toLowerCase();
        const fn = firstName.toLowerCase();
        const ln = lastName.toLowerCase();
        const matches = clients.filter(c => {
            const cid = (c.national_id || '').toLowerCase();
            const cf = (c.first_name || '').toLowerCase();
            const cl = (c.last_name || '').toLowerCase();
            return (!nid || cid.includes(nid)) && (!fn || cf.includes(fn)) && (!ln || cl.includes(ln));
        }).slice(0, 6);
        // A single, exact, full (10-digit) national-id match with no name
        // typed is unambiguous enough to auto-fill directly instead of
        // making the translator click their own only option.
        if (matches.length === 1 && nationalId.length === 10 && matches[0].national_id === nationalId
            && !firstName && !lastName) {
            dtPickClientMatch(matches[0].id, matches);
            return;
        }
        dtRenderNameResults(matches);
    } catch (e) {
        dtHideNameResults();
    }
}

function dtRenderNameResults(matches) {
    const el = document.getElementById('dt-client-name-results');
    if (!el) return;
    if (!matches.length) { dtHideNameResults(); return; }
    el.innerHTML = matches.map(c => `
        <button type="button" onclick="dtPickNameMatch('${c.id}')" class="block w-full text-right px-2 py-1.5 text-[11px]" style="border-bottom:1px solid var(--border-color);">
            ${escapeHtml(`${c.first_name || ''} ${c.last_name || ''}`.trim())}
            <span style="color:var(--text-secondary);font-size:10px;"> — کد ملی: ${escapeHtml(c.national_id || '—')}</span>
        </button>
    `).join('');
    el.dataset.clients = JSON.stringify(matches);
    el.classList.remove('hidden');
}

function dtPickNameMatch(clientId) {
    const el = document.getElementById('dt-client-name-results');
    const matches = JSON.parse(el?.dataset.clients || '[]');
    dtPickClientMatch(clientId, matches);
}

function dtPickClientMatch(clientId, matches) {
    const match = matches.find(c => c.id === clientId);
    if (!match) return;
    document.getElementById('dt-client-national-id').value = match.national_id || '';
    document.getElementById('dt-client-first-name').value = match.first_name || '';
    document.getElementById('dt-client-last-name').value = match.last_name || '';
    document.getElementById('dt-client-match-note').classList.remove('hidden');
    dtHideNameResults();
}

async function submitDayTask() {
    const title = document.getElementById('dt-title').value.trim();
    const notes = document.getElementById('dt-notes').value.trim();
    if (!title && !notes) { showToast('عنوان یا یادداشتی وارد کنید.'); return; }

    const clientNationalId = document.getElementById('dt-client-national-id').value.trim();
    const clientFirstName = document.getElementById('dt-client-first-name').value.trim();
    const clientLastName = document.getElementById('dt-client-last-name').value.trim();
    // A real job (not a freeform یادداشت) always needs a client -- same
    // rule create_work_order enforces server-side (national_id + at least
    // one of first/last name); checked here too so the translator sees it
    // immediately instead of waiting on a round trip.
    if (dayTaskDraftType !== 'TASK') {
        if (clientNationalId.length !== 10) {
            showToast('⚠️ برای ثبت سفارش، کد ملی ۱۰ رقمی مشتری را وارد کنید.');
            return;
        }
        if (!clientFirstName && !clientLastName) {
            showToast('⚠️ برای ثبت سفارش، نام یا نام خانوادگی مشتری را وارد کنید.');
            return;
        }
    }

    const payload = {
        title,
        order_type: dayTaskDraftType,
        due_date: dayTaskDraftDate,
        notes: notes || null,
    };
    if (dayTaskDraftType !== 'TASK') {
        payload.client_national_id = clientNationalId;
        payload.client_first_name = clientFirstName || null;
        payload.client_last_name = clientLastName || null;
    }

    const btn = document.getElementById('dt-submit-btn');
    const originalLabel = btn.textContent;
    btn.disabled = true; btn.textContent = 'در حال ثبت...';
    try {
        const res = await fetch(`${CORE}/work-orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.detail || `خطای سرور (${res.status})`);
        }
        closeDayTaskModal();
        showToast('به تقویم اضافه شد.');
        await renderSchedule();
    } catch (e) {
        showToast('❌ ' + (e.message || 'خطا در افزودن به تقویم.'));
    } finally {
        btn.disabled = false; btn.textContent = originalLabel;
    }
}

// ── Quick "mark as done" checkmark on a schedule item, usable straight from
// the calendar (day cell or list row) without opening the detail popup.
// Shared across all three render spots (month cell, week cell, flat list) so
// the markup and toggle logic stay in one place. `tiny` shrinks it further
// for the month view's single-line chip, which has almost no room to spare.
function scheduleDoneCheckboxHtml(orderId, done, tiny) {
    const size = tiny ? '10px' : '13px';
    return `<button type="button" onclick="toggleScheduleOrderDone(event, '${orderId}', ${done})" title="${done ? 'علامت‌گذاری به عنوان انجام‌نشده' : 'علامت‌گذاری به عنوان انجام‌شده'}" class="shrink-0 flex items-center justify-center rounded-full transition" style="width:${size};height:${size};border:1.5px solid ${done ? '#4ade80' : 'var(--text-muted)'};background:${done ? '#4ade80' : 'transparent'};color:#06281a;font-size:${tiny ? '7px' : '9px'};line-height:1;">${done ? '✓' : ''}</button>`;
}

async function toggleScheduleOrderDone(event, orderId, done) {
    event.stopPropagation();
    try {
        const res = await fetch(`${CORE}/work-orders/${orderId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` },
            body: JSON.stringify({ status: done ? 'PENDING' : 'DONE' }),
        });
        if (!res.ok) throw new Error();
        await renderSchedule();
    } catch (e) {
        showToast('خطا در به‌روزرسانی وضعیت.');
    }
}

// ── Clicking an item on the office-wide schedule (a day cell or the list
// below) opens this instead of jumping straight to the client's profile --
// a freeform note has no client to jump to anyway, and even a client-linked
// item usually just needs a quick look/edit, not a full page navigation.
// "باز کردن پروفایل" inside it still gets you to the client when there is one.
let scheduleOrderDetailId = null;
let scheduleOrderDetailType = 'TASK';

function openScheduleOrderDetail(orderId) {
    const o = (scheduleWeekOrders || []).find(x => x.id === orderId);
    if (!o) return;
    scheduleOrderDetailId = orderId;
    scheduleOrderDetailType = o.order_type;
    document.getElementById('sod-title').value = o.title || '';
    document.getElementById('sod-due').value = o.due_date || '';
    document.getElementById('sod-due-display').value = formatIsoAsJalaliDisplay(o.due_date || '');
    document.getElementById('sod-notes').value = o.notes || '';
    document.getElementById('sod-status').value = o.status || 'PENDING';

    const clientInfo = document.getElementById('sod-client-info');
    if (o.client_id) {
        clientInfo.dataset.clientId = o.client_id;
        document.getElementById('sod-client-name').textContent = o.client_name || '—';
        clientInfo.classList.remove('hidden');
    } else {
        clientInfo.classList.add('hidden');
    }

    refreshScheduleOrderTypeBtns();
    document.getElementById('scheduleOrderDetailModal').classList.remove('hidden');
}

function closeScheduleOrderDetail() {
    document.getElementById('scheduleOrderDetailModal').classList.add('hidden');
    scheduleOrderDetailId = null;
    closeJalaliCalendar();
}

function selectScheduleOrderType(type) {
    scheduleOrderDetailType = type;
    refreshScheduleOrderTypeBtns();
}

function refreshScheduleOrderTypeBtns() {
    ['TASK', 'TAYIDI', 'MEHR_MOTARJEM'].forEach(t => {
        const el = document.getElementById('sod-type-' + t);
        if (!el) return;
        const active = scheduleOrderDetailType === t;
        const color = WORK_ORDER_TYPE_FA[t].color;
        el.style.background = active ? color : 'var(--bg-main)';
        el.style.color = active ? '#000' : color;
        el.style.borderColor = color;
        el.style.fontWeight = active ? '900' : '700';
    });
}

function openClientProfileFromScheduleDetail() {
    const clientId = document.getElementById('sod-client-info').dataset.clientId;
    if (!clientId) return;
    closeScheduleOrderDetail();
    openClientProfile(clientId);
}

async function submitScheduleOrderEdit() {
    if (!scheduleOrderDetailId) return;
    const payload = {
        title: document.getElementById('sod-title').value.trim(),
        order_type: scheduleOrderDetailType,
        due_date: document.getElementById('sod-due').value || null,
        notes: document.getElementById('sod-notes').value.trim() || null,
        status: document.getElementById('sod-status').value,
    };
    try {
        const res = await fetch(`${CORE}/work-orders/${scheduleOrderDetailId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.detail || `خطای سرور (${res.status})`);
        }
        closeScheduleOrderDetail();
        showToast('ذخیره شد.');
        await renderSchedule();
    } catch (e) {
        showToast('❌ ' + (e.message || 'خطا در ذخیره تغییرات.'));
    }
}

async function deleteScheduleOrder() {
    if (!scheduleOrderDetailId) return;
    if (!confirm('این مورد حذف شود؟')) return;
    try {
        const res = await fetch(`${CORE}/work-orders/${scheduleOrderDetailId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${getToken()}` },
        });
        if (!res.ok) throw new Error();
        closeScheduleOrderDetail();
        showToast('حذف شد.');
        await renderSchedule();
    } catch (e) {
        showToast('خطا در حذف.');
    }
}

//
// ── Invoice view / print / email — a translator needs a signed paper copy
// for the client's file and often needs to email a copy too, not just see
// a row in a list. The browser's own print dialog doubles as the "PDF
// generator" (چاپ → ذخیره به‌عنوان PDF), so no server-side rendering is
// needed; #invoiceViewModal is the one thing left visible by the
// @media print rule above. ─────────────────────────────────────────────
let currentInvoiceView = null; // { id, client } — kept for the email prefill

const INVOICE_TYPE_LABELS_FA = { invoice: 'فاکتور', proforma: 'پیش‌فاکتور' };
let invoiceViewFinalized = false;     // whether it's been printed/emailed -- informational only, no longer a lock
let invoiceEditState = null;          // { items: [...], invoice_type } while editing
let invoiceEditType = 'invoice';

/* ============ SECTION: INVOICE VIEW / PRINT / EDIT / EMAIL ============
   Browser print-to-PDF is the 'PDF generator'; edit uses a JS row model. ============ */
async function openInvoiceView(invoiceId, autoEdit = false) {
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/invoices/${invoiceId}`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const inv = await res.json();
        currentInvoiceView = { id: inv.id, client: inv.client || {} };
        invoiceViewFinalized = !!inv.finalized_at;
        invoiceEditState = null;

        // This invoice goes to the *translator's own client* (b2b) -- it
        // must read as coming from their دارالترجمه, never from DeepT.
        const issuer = inv.issuer || {};
        document.getElementById('iv-issuer-name').textContent = issuer.office_name || issuer.full_name || 'دفتر ترجمه رسمی';
        document.getElementById('iv-type-badge').textContent = INVOICE_TYPE_LABELS_FA[inv.invoice_type] || 'فاکتور';
        // invoice_number is per-office sequential (1, 2, 3, ...), assigned
        // server-side at creation -- a legacy row from before this existed
        // (pre-migration) shows nothing rather than a misleading "#null".
        document.getElementById('iv-number').innerHTML = inv.invoice_number ? `شماره فاکتور: <span class="en">#${inv.invoice_number}</span>` : '';
        // issue_date_shamsi is computed server-side (and, for a Sanam-
        // imported invoice, passed through as-is since it's already a
        // Shamsi date from the judiciary's own export) -- see Core's
        // invoices.py _display_date().
        document.getElementById('iv-date').textContent = inv.issue_date_shamsi || '—';

        const clientName = `${inv.client?.first_name || ''} ${inv.client?.last_name || ''}`.trim();
        document.getElementById('iv-client-name').textContent = clientName || '—';
        document.getElementById('iv-client-national').textContent = inv.client?.national_id || '—';

        document.getElementById('iv-items').innerHTML = (inv.items || []).map(it => `
            <tr>
                <td class="p-2" style="border:1px solid var(--border-subtle);color:var(--text-main);">${escapeHtml(it.description)}</td>
                <td class="p-2 text-center en" style="border:1px solid var(--border-subtle);color:var(--text-main);">${it.quantity}</td>
                <td class="p-2 text-center en" style="border:1px solid var(--border-subtle);color:var(--text-main);">${(it.line_total_toman / (it.quantity || 1)).toLocaleString()}</td>
                <td class="p-2 text-center en font-bold" style="border:1px solid var(--border-subtle);color:var(--text-main);">${it.line_total_toman.toLocaleString()}</td>
            </tr>`).join('');
        document.getElementById('iv-total').textContent = `${(inv.total_toman || 0).toLocaleString()} تومان`;

        document.getElementById('iv-email-row').classList.add('hidden');
        document.getElementById('iv-email-row').classList.remove('flex');
        document.getElementById('iv-email-input').value = inv.client?.email || '';
        document.getElementById('iv-email-status').classList.add('hidden');

        document.getElementById('iv-edit-editor').classList.add('hidden');
        // Editing is always allowed now, regardless of finalized_at (see
        // startInvoiceEdit's comment) -- always show the real edit button.
        const editBtn = document.getElementById('iv-edit-btn');
        editBtn.classList.remove('hidden');
        editBtn.textContent = '✏️ ویرایش فاکتور';
        editBtn.style.color = 'var(--accent)';

        document.getElementById('invoiceViewModal').classList.remove('hidden');
        if (autoEdit) startInvoiceEdit();
    } catch (e) {
        showToast('خطا در دریافت فاکتور.');
    }
}

function closeInvoiceViewModal() {
    document.getElementById('invoiceViewModal').classList.add('hidden');
    currentInvoiceView = null;
}

async function printInvoiceView() {
    // Printing counts as issuing the invoice, so lock it (finalize) before
    // the sheet is sent to the printer -- after this it can no longer be edited.
    if (!invoiceViewFinalized && currentInvoiceView) {
        try {
            const res = await fetch(`${CORE}/invoices/${currentInvoiceView.id}/finalize`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${getToken()}` }
            });
            if (res.ok) { invoiceViewFinalized = true; await renderClientInvoices(currentClientDetailId); }
        } catch (e) {}
    }
    window.print();
}

function toggleInvoiceEmailRow() {
    const row = document.getElementById('iv-email-row');
    row.classList.toggle('hidden');
    row.classList.toggle('flex');
}

// ── Invoice editing (allowed only while not finalized) ───────────────────
function startInvoiceEdit() {
    // Editing used to be blocked once invoiceViewFinalized was set (printed
    // or emailed) -- that lock was removed at the translator's request;
    // finalized_at is tracked purely as an informational "was this ever
    // sent" marker now (see the "✓ ارسال‌شده" badge in renderClientInvoices).
    if (!currentInvoiceView) return;
    if (invoiceEditState) return;
    const rowsEl = document.getElementById('iv-items');
    const items = Array.from(rowsEl.querySelectorAll('tr')).map(tr => {
        const cells = tr.querySelectorAll('td');
        const desc = cells[0]?.textContent || '';
        const qty = parseInt(cells[1]?.textContent, 10) || 1;
        const unit = parseInt(cells[2]?.textContent.replace(/[^\d]/g, ''), 10) || 0;
        const line = parseInt(cells[3]?.textContent.replace(/[^\d]/g, ''), 10) || 0;
        return { description: desc, quantity: qty, unit_price_toman: unit, line_total_toman: line };
    });
    invoiceEditState = { items: items.map(i => ({
        description: i.description,
        quantity: i.quantity,
        unit_price_toman: i.unit_price_toman,
        line_total_toman: (i.quantity || 1) * (i.unit_price_toman || 0),
    })) };
    invoiceEditType = (document.getElementById('iv-type-badge').textContent === 'پیش‌فاکتور') ? 'proforma' : 'invoice';
    refreshInvoiceEditTypeBtns();
    renderInvoiceEditRows();
    document.getElementById('iv-edit-editor').classList.remove('hidden');
    document.getElementById('iv-edit-btn').classList.add('hidden');
}

function refreshInvoiceEditTypeBtns() {
    ['invoice', 'proforma'].forEach(t => {
        const el = document.getElementById('ive-type-' + t);
        const active = invoiceEditType === t;
        el.style.background = active ? 'var(--accent)' : 'var(--bg-main)';
        el.style.color = active ? 'var(--btn-text-on-accent)' : 'var(--text-muted)';
        el.style.borderColor = active ? 'transparent' : 'var(--border-subtle)';
    });
}

function setInvoiceEditType(t) {
    invoiceEditType = t;
    refreshInvoiceEditTypeBtns();
}

function renderInvoiceEditRows() {
    if (!invoiceEditState) return;
    const box = document.getElementById('ive-rows');
    box.innerHTML = invoiceEditState.items.map((row, idx) => {
        const lineTotal = (row.quantity || 1) * (row.unit_price_toman || 0);
        row.line_total_toman = lineTotal;
        // A نرخنامه-linked row's price starts out computed from its own
        // quantity inputs below (see myplRowQtyControlsHtml), but stays a
        // normal editable field -- see renderDraftRows()'s identical note.
        const priceField = `<input type="number" value="${row.unit_price_toman}" oninput="updateInvoiceEditRow(${idx},'unit_price_toman',this.value)" class="auth-input ive-unit-price en" dir="ltr" style="width:100px;padding:.4rem .6rem;font-size:.78rem;">`;
        return `
        <div class="flex flex-wrap items-center gap-1.5 p-2 rounded-lg" style="background:var(--bg-main);border:1px solid var(--border-subtle);">
            <input type="text" value="${row.description.replace(/"/g,'&quot;')}" oninput="updateInvoiceEditRow(${idx},'description',this.value)" class="auth-input flex-1" style="padding:.4rem .6rem;font-size:.78rem;">
            <input type="number" min="1" value="${row.quantity}" oninput="updateInvoiceEditRow(${idx},'quantity',this.value)" class="auth-input en" dir="ltr" style="width:52px;padding:.4rem .4rem;font-size:.78rem;text-align:center;">
            <span class="text-[10px] shrink-0" style="color:var(--text-muted);">×</span>
            ${priceField}
            <span class="ive-line-total text-[11px] font-bold en shrink-0" style="width:92px;text-align:left;color:var(--accent);">${lineTotal.toLocaleString()}</span>
            ${myplRepriceButtonHtml('ive', idx, row)}
            <button onclick="removeInvoiceEditRow(${idx})" style="color:#f87171;background:none;border:none;cursor:pointer;font-weight:700;padding:0 .25rem;">✕</button>
            ${myplRowQtyControlsHtml(row, idx, 'updateInvoiceEditRow')}
        </div>`;
    }).join('');
    updateInvoiceEditTotal();
}

// Same "never re-render the list mid-edit" reasoning as updateDraftRow()
// above -- rebuilding ive-rows while its own input is focused would drop
// keyboard focus after every keystroke.
function updateInvoiceEditRow(idx, field, value) {
    if (!invoiceEditState || !invoiceEditState.items[idx]) return;
    const row = invoiceEditState.items[idx];
    if (myplApplyQtyFieldEdit(row, field, value)) {
        myplRecomputeRowPrice(row);
    } else if (field === 'description') row.description = value;
    else if (field === 'quantity') row.quantity = parseInt(value, 10) || 1;
    else if (field === 'unit_price_toman') row.unit_price_toman = parseInt(value, 10) || 0;

    row.line_total_toman = (row.quantity || 1) * (row.unit_price_toman || 0);
    const rowEl = document.getElementById('ive-rows').children[idx];
    const priceInput = rowEl.querySelector('.ive-unit-price');
    if (priceInput && document.activeElement !== priceInput) priceInput.value = row.unit_price_toman;
    rowEl.querySelector('.ive-line-total').textContent = row.line_total_toman.toLocaleString();
    updateInvoiceEditTotal();
}

function removeInvoiceEditRow(idx) {
    if (!invoiceEditState) return;
    invoiceEditState.items.splice(idx, 1);
    renderInvoiceEditRows();
}

function addInvoiceEditRow() {
    if (!invoiceEditState) return;
    invoiceEditState.items.push({ description: '', quantity: 1, unit_price_toman: 0, line_total_toman: 0 });
    renderInvoiceEditRows();
}

function updateInvoiceEditTotal() {
    if (!invoiceEditState) return;
    const total = invoiceEditState.items.reduce((s, r) => s + ((r.quantity || 1) * (r.unit_price_toman || 0)), 0);
    document.getElementById('ive-total').textContent = total.toLocaleString();
}

function cancelInvoiceEdit() {
    invoiceEditState = null;
    document.getElementById('iv-edit-editor').classList.add('hidden');
    const editBtn = document.getElementById('iv-edit-btn');
    editBtn.classList.remove('hidden');
}

async function saveInvoiceEdit() {
    if (!invoiceEditState || !currentInvoiceView) return;
    if (!invoiceEditState.items.length) { showToast('⚠️ حداقل یک ردیف لازم است.'); return; }
    if (invoiceEditState.items.some(r => !r.description.trim())) { showToast('⚠️ شرح همه ردیف‌ها باید تکمیل شود.'); return; }
    const btn = document.getElementById('ive-save-btn');
    btn.disabled = true;
    btn.textContent = 'در حال ذخیره...';
    const token = localStorage.getItem('deept_token');
    try {
        const body = {
            items: invoiceEditState.items.map(r => ({
                description: r.description,
                quantity: r.quantity || 1,
                line_total_toman: (r.quantity || 1) * (r.unit_price_toman || 0),
            })),
            invoice_type: invoiceEditType,
        };
        const res = await fetch(`${CORE}/invoices/${currentInvoiceView.id}`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        showToast('✅ تغییرات فاکتور ذخیره شد.');
        invoiceEditState = null;
        document.getElementById('iv-edit-editor').classList.add('hidden');
        const editBtn = document.getElementById('iv-edit-btn');
        editBtn.classList.remove('hidden');
        editBtn.textContent = '✏️ ویرایش فاکتور';
        await openInvoiceView(currentInvoiceView.id);
        await renderClientInvoices(currentClientDetailId);
    } catch (e) {
        showToast(`❌ ${e.message || 'ذخیره ناموفق بود.'}`);
    } finally {
        btn.disabled = false;
        btn.textContent = 'ذخیره تغییرات';
    }
}

async function submitInvoiceEmail() {
    if (!currentInvoiceView) return;
    const toEmail = document.getElementById('iv-email-input').value.trim();
    const status = document.getElementById('iv-email-status');
    const btn = document.getElementById('iv-email-submit');
    status.classList.remove('hidden');
    status.style.color = 'var(--text-muted)';
    status.textContent = 'در حال ارسال...';
    btn.disabled = true;

    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/invoices/${currentInvoiceView.id}/email`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(toEmail ? { to_email: toEmail } : {})
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');
        status.style.color = 'var(--accent)';
        status.textContent = `✅ فاکتور به ${data.to_email} ارسال شد.`;
    } catch (e) {
        status.style.color = '#f87171';
        status.textContent = `❌ ${e.message || 'ارسال ایمیل ناموفق بود.'}`;
    } finally {
        btn.disabled = false;
    }
}

async function saveClientNotes() {
    if (!currentClientDetailId) return;
    const notesId = isProfilePageOpen() ? 'cp-notes' : 'cd-notes';
    const notesEl = document.getElementById(notesId);
    if (!notesEl) return;
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/clients/${currentClientDetailId}`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ notes: notesEl.value })
        });
        if (!res.ok) throw new Error();
        showToast('✅ یادداشت ذخیره شد.');
    } catch (e) {
        showToast('خطا در ذخیره یادداشت.');
    }
}

// ── ثبت ترجمه (عملکرد دفتر) ────────────────────────────────────────────
// A lightweight per-client job-performance record -- document stats only,
// deliberately no price field (see DeepT-Core's office_jobs.py). Opened
// from the client profile page; aggregated totals show up in امور مالی
// دفتر's own "عملکرد" tab (loadOfficeJobsStats below).
//
// Quantities mirror نرخنامه's own per-item shape exactly (see
// myplRowQtyControlsHtml/myplEffectiveExtras) rather than generic pages/
// lines -- _ojSelectedItemId tracks which catalog/custom item شرح سند was
// last matched to (null for a free-form سایر description, in which case
// renderOfficeJobQuantities shows nothing), and _ojQty holds whatever
// counts the user has entered for THAT item so far. Only one of these
// modals is ever open at a time, so plain module-level state (no row
// object, no index) is enough -- unlike invoiceDraft's rows.
let _ojSelectedItemId = null;
let _ojQty = { base: 0, extras: [], mohr: 0 };

function openOfficeJobModal() {
    if (!currentClientDetailId) return;
    closeJalaliCalendar();
    document.getElementById('oj-type').value = 'tayidi';
    document.getElementById('oj-description').value = '';
    document.getElementById('oj-source-lang').value = '';
    document.getElementById('oj-target-lang').value = '';
    document.getElementById('oj-notes').value = '';
    _ojSelectedItemId = null;
    _ojQty = { base: 0, extras: [], mohr: 0 };
    renderOfficeJobQuantities();
    const dateWrap = document.getElementById('oj-date-wrap');
    if (!dateWrap.innerHTML) dateWrap.innerHTML = hrDatePicker('oj-date', 'تاریخ انجام');
    setHrDate('oj-date', hrToday());
    document.getElementById('officeJobModal').classList.remove('hidden');
}

function closeOfficeJobModal() {
    closeJalaliCalendar();
    closeOfficeJobDocDropdown();
    document.getElementById('officeJobModal').classList.add('hidden');
}

// شرح سند search -- same catalog نرخنامه/فاکتور already search
// (priceCatalogWithCustom/renderMyPriceListMatches, see app.js's نرخنامه
// section), reused here just to fill the description text, never to add
// a priced invoice row. Typing something the catalog doesn't have (a
// سایر/custom description) is always still a valid, unrestricted value --
// this only ever offers a shortcut, never a constraint. Picking a match
// (a click, never a plain keystroke) is the only thing that sets
// _ojSelectedItemId and shows its quantity controls; see
// onOfficeJobDescriptionInput for why further typing clears it again.
function filterOfficeJobDocDropdown() {
    const input = document.getElementById('oj-description');
    const list = document.getElementById('oj-description-options');
    if (!input || !list) return;
    const rect = input.getBoundingClientRect();
    const availableBelow = window.innerHeight - rect.bottom - 12;
    const maxHeight = Math.max(160, Math.min(280, availableBelow));
    list.style.position = 'fixed';
    list.style.top = (rect.bottom + 4) + 'px';
    list.style.left = rect.left + 'px';
    list.style.width = Math.max(rect.width, 260) + 'px';
    list.style.maxHeight = maxHeight + 'px';
    list.style.overflowY = 'auto';
    list.classList.remove('hidden');
    renderMyPriceListMatches(list, input.value, (itemId) => {
        input.value = PRICE_CATALOG_BY_ID[itemId].label;
        _ojSelectedItemId = itemId;
        _ojQty = { base: 0, extras: [], mohr: 0 };
        renderOfficeJobQuantities();
        closeOfficeJobDocDropdown();
    });
}

// Any actual keystroke in شرح سند (not the programmatic input.value= a
// dropdown pick does, which fires no 'input' event) invalidates whatever
// was previously matched -- the text no longer necessarily names that
// catalog item, so its quantity controls would be stale/misleading.
// Picking a fresh match re-sets _ojSelectedItemId immediately after.
function onOfficeJobDescriptionInput() {
    _ojSelectedItemId = null;
    _ojQty = { base: 0, extras: [], mohr: 0 };
    renderOfficeJobQuantities();
    filterOfficeJobDocDropdown();
}

function closeOfficeJobDocDropdown() {
    document.getElementById('oj-description-options')?.classList.add('hidden');
}

document.addEventListener('click', (e) => {
    const wrapper = document.getElementById('oj-description')?.closest('.relative');
    const list = document.getElementById('oj-description-options');
    if (wrapper && list && !wrapper.contains(e.target) && !list.contains(e.target)) closeOfficeJobDocDropdown();
});

// The "تعداد ..." inputs for whichever catalog item _ojSelectedItemId
// names -- exactly نرخنامه's own per-item shape (see
// myplRowQtyControlsHtml), just writing into _ojQty instead of a priced
// invoice row's quantities. Empty for a سایر description (no matched
// item) or an item with no variable component at all (a flat one-off fee).
function renderOfficeJobQuantities() {
    const box = document.getElementById('oj-quantities');
    if (!box) return;
    const item = _ojSelectedItemId ? PRICE_CATALOG_BY_ID[_ojSelectedItemId] : null;
    if (!item) { box.innerHTML = ''; return; }
    const extras = myplEffectiveExtras(_ojSelectedItemId);
    const showMohr = !PINNED_ITEM_IDS.has(_ojSelectedItemId);
    if (!item.baseUnit && !extras.length && !showMohr) { box.innerHTML = ''; return; }
    if (_ojQty.extras.length !== extras.length) _ojQty.extras = new Array(extras.length).fill(0);

    let html = '<div class="flex items-center gap-3 flex-wrap p-2.5 rounded-lg" style="background:var(--bg-main);border:1px solid var(--border-subtle);">';
    if (item.baseUnit) {
        html += `<label class="text-[11px] flex items-center gap-1.5" style="color:var(--text-muted);">تعداد ${escapeHtml(item.baseUnit)}
            <input type="number" min="0" value="${_ojQty.base}" oninput="_ojQty.base=Math.max(0,parseInt(this.value,10)||0)" class="auth-input en" dir="ltr" style="width:60px;padding:.3rem .4rem;font-size:.75rem;text-align:center;">
        </label>`;
    }
    extras.forEach((ex, i) => {
        html += `<label class="text-[11px] flex items-center gap-1.5" style="color:var(--text-muted);">تعداد (${escapeHtml(ex.unit || '')})
            <input type="number" min="0" value="${_ojQty.extras[i] || 0}" oninput="_ojQty.extras[${i}]=Math.max(0,parseInt(this.value,10)||0)" class="auth-input en" dir="ltr" style="width:60px;padding:.3rem .4rem;font-size:.75rem;text-align:center;">
        </label>`;
    });
    if (showMohr) {
        html += `<label class="text-[11px] flex items-center gap-1.5" style="color:var(--text-muted);">تعداد صفحه (مهر برابر با اصل)
            <input type="number" min="0" value="${_ojQty.mohr}" oninput="_ojQty.mohr=Math.max(0,parseInt(this.value,10)||0)" class="auth-input en" dir="ltr" style="width:60px;padding:.3rem .4rem;font-size:.75rem;text-align:center;">
        </label>`;
    }
    html += '</div>';
    box.innerHTML = html;
}

async function submitOfficeJob() {
    if (!currentClientDetailId) return;
    const jobDate = document.getElementById('oj-date').value;
    if (!jobDate) { showToast('⚠️ تاریخ انجام را انتخاب کنید.'); return; }
    const payload = {
        client_id: currentClientDetailId,
        job_type: document.getElementById('oj-type').value,
        description: document.getElementById('oj-description').value.trim() || null,
        source_language: document.getElementById('oj-source-lang').value.trim() || null,
        target_language: document.getElementById('oj-target-lang').value.trim() || null,
        price_catalog_item_id: _ojSelectedItemId,
        base_quantity: _ojSelectedItemId ? _ojQty.base : null,
        extra_quantities: _ojSelectedItemId ? _ojQty.extras : null,
        mohr_quantity: _ojSelectedItemId ? _ojQty.mohr : null,
        job_date: jobDate,
        notes: document.getElementById('oj-notes').value.trim() || null,
    };
    const btn = document.getElementById('oj-submit-btn');
    const originalLabel = btn.textContent;
    btn.disabled = true; btn.textContent = 'در حال ثبت...';
    try {
        const res = await fetch(`${CORE}/office-jobs`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.detail || `خطای سرور (${res.status})`);
        }
        showToast('✅ ترجمه ثبت شد.');
        closeOfficeJobModal();
        if (isProfilePageOpen()) await _refetchClientActivity(currentClientDetailId);
    } catch (e) {
        showToast('❌ ' + (e.message || 'خطا در ثبت ترجمه.'));
    } finally {
        btn.disabled = false; btn.textContent = originalLabel;
    }
}

async function removeRelatedPerson(nationalId) {
    if (!currentClientDetailId) return;
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/clients/${currentClientDetailId}/related/${nationalId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) throw new Error();
        showToast('✅ نفر مرتبط حذف شد.');
        if (isProfilePageOpen()) {
            await openClientProfile(currentClientDetailId);
        } else {
            await openClientDetail(currentClientDetailId);
        }
    } catch (e) {
        showToast('خطا در حذف نفر مرتبط.');
    }
}

// ── Sanam bulk import ─────────────────────────────────────────────────────────
/* ============ SECTION: SANAM IMPORT + FILE JOBS ============
   .xlsx bulk import (invoices/import-sanam) + job-result download. ============ */
async function handleSanamFileSelected(file) {
    if (!file) return;
    const btn    = document.getElementById('sanamUploadBtn');
    const status = document.getElementById('sanamImportStatus');
    btn.disabled = true;
    btn.textContent = 'در حال پردازش فایل...';
    status.classList.remove('hidden');
    status.style.color = 'var(--text-muted)';
    status.textContent = 'در حال بارگذاری و بررسی فایل سنام...';

    const fd = new FormData();
    fd.append('file', file);
    const token = localStorage.getItem('deept_token');

    try {
        const res = await fetch(`${CORE}/invoices/import-sanam`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body: fd
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'خطای سرور');

        const errors = data.errors || [];
        status.style.color = errors.length ? '#fb923c' : 'var(--accent)';
        status.textContent =
            `${errors.length ? '⚠️' : '✅'} ${data.clients_touched} مشتری ثبت/به‌روزرسانی شد — ` +
            `${data.documents_created} کار جدید به پروفایل مشتریان اضافه شد` +
            (data.documents_skipped_already_imported ? ` (${data.documents_skipped_already_imported} مورد قبلاً وارد شده بود و رد شد)` : '') +
            (errors.length ? ` — ${errors.length} ردیف رد شد: ${errors.map(e => `شماره تمبر ${e.stamp_number} (${e.reason})`).join('، ')}` : '') +
            ' — برای صدور فاکتور، از پروفایل هر مشتری موارد موردنظر را انتخاب کنید.';
        renderDashboardClients('', true);
    } catch (err) {
        status.style.color = '#f87171';
        status.textContent = `❌ ${err.message || 'بارگذاری فایل سنام ناموفق بود.'}`;
    } finally {
        btn.disabled = false;
        btn.textContent = 'انتخاب فایل اکسل...';
        document.getElementById('sanamFileInput').value = '';
    }
}

async function downloadJobResult(jobId) {
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/jobs/${jobId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) { showToast('خطا در دریافت فایل.'); return; }
        const job = await res.json();
        if (!job.result_file_b64) {
            if (job.status === 'completed') {
                showToast('فایل منقضی شده و حذف شده است. لطفاً سند را دوباره ارسال کنید.');
            } else {
                showToast('فایل هنوز آماده نیست.');
            }
            return;
        }

        const byteChars = atob(job.result_file_b64);
        const byteNumbers = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
        let byteArray = new Uint8Array(byteNumbers);
        // a redacted upload: the client's own values in place of [NAME] ... (kept in this browser only)
        const redactionMap = window.DeepTRedaction && window.DeepTRedaction.getForJob(jobId);
        if (redactionMap) {
            try {
                byteArray = await window.DeepTRedaction.fillDocx(byteArray, redactionMap, await redactionDateFormat());
            } catch (e) { /* the labels stay; the translator fills them in */ }
        }
        const blob = new Blob([byteArray], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = job.result_filename || 'Translated.docx';
        document.body.appendChild(a); a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast('✅ فایل دانلود شد.');
    } catch (e) {
        showToast('خطا در دانلود فایل.');
    }
}
function purgeFile(idx) {
    if (confirm('حذف کامل این فایل؟')) {
        trackingProjectsDatabase.splice(idx, 1);
        renderDashboardActiveProjects();
        showToast('🗑️ فایل حذف شد.');
    }
}

async function submitJobToSupport(jobId) {
    const token = getToken();
    if (!token) { openAuthModal(); return; }
    try {
        const res = await fetch(`${CORE}/jobs/${jobId}/send-to-support`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
            showToast('📩 سند برای ترجمه به پشتیبانی ارسال شد.');
            await renderDashboardActiveProjects();
        } else {
            showToast('❌ ارسال سند به پشتیبانی ناموفق بود. دوباره تلاش کنید.');
        }
    } catch (e) {
        showToast('❌ ارسال سند به پشتیبانی ناموفق بود. اتصال خود را بررسی کنید.');
    }
}
// Runs regardless of which view is open (not just while میز کار is
// visible) so a job-complete notification can fire even when the user is
// elsewhere in the app; renderDashboardActiveProjects() itself guards on
// currentUserSession and just updates the (possibly hidden) table otherwise.
setInterval(async () => {
    if (!currentUserSession) return;
    if (!allJobsTerminal) await renderDashboardActiveProjects();
    // Same "works from anywhere in the app" reasoning, for the admin
    // voice alert (see loadAdminFailedDocs()/playAdminFailedJobAlarm()) --
    // an admin shouldn't have to keep اسناد ناموفق open to hear it.
    if (localStorage.getItem('deept_is_admin') === '1') await loadAdminFailedDocs(true);
}, 30000);

// ═══════════════════════════════════════════════════════════
// URL ROUTING — keeps the address bar in sync with the visible view
// ═══════════════════════════════════════════════════════════
/* ============ SECTION: SPA ROUTING ============
   applyRouteForPath reads location.pathname; popstate + 404 redirect hook in.
   (The 404.html stash + this handler together drive the dashboard route.) ============ */
function navigateTo(path, pushHistory = true) {
    if (path !== '/hr') closeHrDialogs();
    if (pushHistory && location.pathname !== path) {
        history.pushState({ path }, '', path);
    }
    // applyRouteForPath(path);
}

// Applies whichever view a given path represents, WITHOUT touching
// history -- used both by popstate and by the initial page load, so a
// direct visit or refresh on /dashboard lands on the right screen.
function applyRouteForPath(path) {

    if (path === '/dashboard' || path === '/new-project' || path === '/clients') {

        if (currentUserSession) {

            if (path === '/clients') {
                openClientsWorkspace(false);
            } else {
                openWorkspaceDashboard(false);

                if (path === '/new-project') {
                    openChatInterface(false);
                }
            }

        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/schedule') {

        if (currentUserSession) {
            openWorkSchedulePage();
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (/^\/clients\/[^/]+$/.test(path)) {

        const clientId = path.split('/')[2];

        if (currentUserSession) {
            openClientProfile(clientId);
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/settings') {

        if (currentUserSession) {
            openSettingsPage(false);
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/account-settings') {

        if (currentUserSession) {
            openAccountSettingsPage(false);
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/doc-samples') {

        if (currentUserSession) {
            openDocSamplesPage(false);
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/price-list') {

        if (currentUserSession) {
            openMyPriceListPage(false);
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/home/date-converter') {

        if (currentUserSession) {
            openDateConverterPage(false);
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/home/office-finance') {

        if (currentUserSession) {
            openOfficeFinancePage(false);
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/home') {

        if (currentUserSession) {
            openHomePanels(false);
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/hr') {

        if (currentUserSession) {
            openHrPage(false);
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else if (path === '/login') {

        showLandingView();
        openLogin();

    } else if (path === '/signup') {

        // Linked from the static SEO pages (/documents/…, /date-converter/…)
        // as their "ثبت‌نام رایگان" CTA. A logged-in visitor has nothing to
        // sign up for, so they land on their home panels instead.
        if (currentUserSession) {
            history.replaceState({ path: '/home' }, '', '/home');
            openHomePanels(false);
        } else {
            showLandingView();
            openSignup();
        }

    } else if (path === '/terms') {

        showLandingView();
        openTermsModal();

    } else if (path === '/about') {

        showLandingView();
        openAboutModal();

    } else if (path === '/admin') {

        if (currentUserSession) {
            // Non-admins have no admin view -- send them to their dashboard
            // instead of leaving them on a blank/landing screen.
            if (localStorage.getItem('deept_is_admin') === '1') {
                showAdminDashboard();
            } else {
                openWorkspaceDashboard(false);
            }
        } else {
            navigateTo('/', false);
            showLandingView();
            openLogin();
            showToast('برای دسترسی به این بخش، ابتدا وارد شوید.');
        }

    } else {

        // Root / unknown route
        if (currentUserSession) {
            openHomePanels(false);
        } else {
            showLandingView();
        }
    }
}
window.addEventListener('popstate', () => {
    applyRouteForPath(location.pathname);
});
// ═══════════════════════════════════════════════════════════
// CHAT MODAL — open/close
// ═══════════════════════════════════════════════════════════
/* ============ SECTION: TRANSLATION PIPELINE (chat modal) ============
   Stages: doc type -> passport -> document; multi-passport; chunk upload. ============ */
// forceStage lets a caller override the usual "resume where the passport
// step left off" guess -- needed by openChatForClient(), which populates
// confirmedPassports from a saved client profile BEFORE the doctype has
// ever been picked in this session; without it, a non-empty
// confirmedPassports would (correctly, for every OTHER caller here) jump
// straight past doctype selection into the document-upload stage.
function openChatInterface(pushHistory = true, forceStage = null) {
    document.getElementById('chatModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    if (forceStage) {
        showOnlyStage(forceStage);
    } else if (confirmedPassports.length > 0) {
        showOnlyStage('document');
    } else {
        showOnlyStage('doctype');
    }
    if (pushHistory) navigateTo('/new-project');
}
// Fully clears every piece of in-flight translation-pipeline state (doc type,
// passport session(s), uploaded files, manual fields) so reopening the modal
// always starts from a clean slate. Called whenever the pipeline is closed.
function resetTranslationPipeline() {
    confirmedPassports.forEach(p => {
        if (p.session_id) fetch(`${getActiveBackendOrigin()}/passport/${p.session_id}`, { method:'DELETE' }).catch(()=>{});
    });
    confirmedPassports = [];
    wantRedaction = null;
    selectedClientId = null;
    mainContactClientId = null;
    mainContactNationalId = null;
    updateClientBadge();

    ppSelectedFile  = null;
    docSelectedFile = null;
    docRedaction    = null;
    showRedactionStatus();
    ppSetMode(null);

    ppClearFields();
    document.getElementById('pp-file-input').value = '';
    document.getElementById('pp-file-name').textContent = '';
    document.getElementById('pp-file-name').classList.add('hidden');
    document.getElementById('pp-drop-text').classList.remove('hidden');
    document.getElementById('pp-extract-btn').disabled = true;
    document.getElementById('pp-extract-btn').textContent = 'استخراج اطلاعات از پاسپورت';
    document.getElementById('pp-client-search').value = '';
    document.getElementById('pp-client-results').innerHTML = '';
    document.getElementById('ppModeButtons').classList.remove('hidden');

    document.getElementById('docTemplateSearch').value = '';
    document.getElementById('docTemplate').value = '';
    closeDocDropdownList();

    document.getElementById('includeCourseCodesCheckbox').checked = false;
    resetDocZone();
    showOnlyStage('doctype');
}

function closeChatInterface(pushHistory = true) {
    resetTranslationPipeline();
    document.getElementById('chatModal').classList.add('hidden');
    if (document.getElementById('workspaceDashboard').classList.contains('hidden')) {
        document.body.style.overflow = 'auto';
    }
    if (pushHistory) navigateTo('/dashboard');
}
// Single source of truth for stage visibility -- always shows exactly one
// of the three stages, never a partial/mixed state. Every stage transition
// in the app should go through this function, not toggle classes directly.
function showOnlyStage(stage) {
    // stage: 'doctype' | 'passport' | 'document'
    document.getElementById('docTypeStageHeader').classList.toggle('hidden', stage !== 'doctype');
    document.getElementById('docTypeStageBody').classList.toggle('hidden', stage !== 'doctype');
    document.getElementById('docTypeStageSummary').classList.toggle('hidden', stage === 'doctype');
    document.getElementById('step1Panel').classList.toggle('hidden', stage !== 'passport');
    document.getElementById('passportStageSummary').classList.toggle('hidden', stage !== 'document');
    if (stage === 'document') {
        document.getElementById('passportSummaryLabel').textContent =
            confirmedPassports.length > 0
                ? confirmedPassports.map(p => `${p.first_name} ${p.last_name}`).join('، ')
                : 'بدون پاسپورت';
    }
        document.getElementById('step2Panel').classList.toggle('hidden', stage !== 'document');
    if (stage === 'document') {
        const currentDocType = document.getElementById('docTemplate').value;
        document.getElementById('courseCodesToggleWrap').classList.toggle('hidden', !DOCUMENT_REGISTRY[currentDocType]?.courseCodesToggle);
        // the editor only for a client who chose to cover the details on the passport step
        document.getElementById('redactionWrap').classList.toggle('hidden', !(redactionFor(DOCUMENT_REGISTRY[currentDocType]) && wantRedaction === true));
    }
}

// ═══════════════════════════════════════════════════════════
// STEP 1 — PASSPORT SESSION
// ═══════════════════════════════════════════════════════════
/* ============ SECTION: PASSPORT STEPS EXTRACTION ============
   Upload / existing-client / manual / skip modes; session confirm + save. ============ */
function ppSetMode(mode) {
    if (mode === 'upload' && !docAllowsPassportUpload()) mode = 'manual';   // privacy: typed, never uploaded
    ppCurrentMode = mode;
    // Hide all sub-sections first
    document.getElementById('pp-upload-zone').classList.add('hidden');
    document.getElementById('pp-fields').classList.add('hidden');
    document.getElementById('pp-skip-confirm').classList.add('hidden');
    document.getElementById('pp-existing-client').classList.add('hidden');
    ppShowStatus('','');

    if (mode === 'upload') {
        document.getElementById('pp-upload-zone').classList.remove('hidden');
    } else if (mode === 'manual') {
        ppClearFields();
        document.getElementById('pp-fields').classList.remove('hidden');
    } else if (mode === 'skip') {
        document.getElementById('pp-skip-confirm').classList.remove('hidden');
    } else if (mode === 'existing') {
        document.getElementById('pp-existing-client').classList.remove('hidden');
        ppSearchExistingClients('');
    }
}

// ── "Select existing client" — reuse a saved client's identity ──────────────
let ppClientSearchDebounce = null;
function ppSearchExistingClients(q) {
    clearTimeout(ppClientSearchDebounce);
    ppClientSearchDebounce = setTimeout(() => ppFetchExistingClients(q), 250);
}

async function ppFetchExistingClients(q) {
    const box = document.getElementById('pp-client-results');
    box.innerHTML = `<div class="text-xs text-center py-3" style="color:var(--text-muted);">در حال بارگذاری...</div>`;
    const token = localStorage.getItem('deept_token');
    try {
        const url = new URL(`${CORE}/clients`);
        if (q) url.searchParams.set('q', q);
        const res = await fetch(url, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const clients = await res.json();
        if (!clients.length) {
            box.innerHTML = `<div class="text-xs text-center py-3" style="color:var(--text-muted);">مشتری‌ای یافت نشد.</div>`;
            return;
        }
        box.innerHTML = clients.map(c => `
            <button onclick="ppSelectExistingClient('${c.id}')" class="w-full flex items-center justify-between p-2.5 rounded-lg text-right transition" style="background:var(--bg-main);border:1px solid var(--border-subtle);" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border-subtle)'">
                <span>
                    <div class="font-bold text-sm en" style="color:var(--text-main);">${escapeHtml(c.first_name)} ${escapeHtml(c.last_name)}</div>
                    <div class="text-[11px] en" style="color:var(--text-muted);">کد ملی: ${escapeHtml(c.national_id) || '—'}</div>
                </span>
                <span style="color:var(--accent);font-size:.7rem;font-weight:700;">انتخاب ←</span>
            </button>
        `).join('');
    } catch (e) {
        box.innerHTML = `<div class="text-xs text-center py-3" style="color:#f87171;">خطا در دریافت لیست مشتریان.</div>`;
    }
}

async function ppSelectExistingClient(clientId) {
    ppShowStatus('⏳', 'در حال بارگذاری اطلاعات مشتری...');
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${getActiveBackendOrigin()}/passport/from-client/${clientId}`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.detail || 'خطای سرور'); }
        const data = await res.json();
        const idn = data.identity || {};
        confirmedPassports.push({
            session_id:    data.session_id,
            first_name:    idn.first_name    || '',
            last_name:     idn.last_name     || '',
            father_name:   idn.father_name   || '',
            date_of_birth: idn.date_of_birth || '',
        });
        selectedClientId = clientId;
        // The first person established this session (whether picked from
        // the list or freshly confirmed) is the main contact -- anyone
        // confirmed afterward attaches to them as a نفر مرتبط instead of
        // becoming a separate client.
        if (!mainContactClientId) {
            mainContactClientId = clientId;
            mainContactNationalId = idn.national_id || null;
        }
        updateClientBadge();
        document.getElementById('pp-existing-client').classList.add('hidden');
        ppShowStatus('', '');
        showToast(`✅ ${idn.first_name} ${idn.last_name} انتخاب شد — بدون بارگذاری پاسپورت`);
    } catch (err) {
        ppShowStatus('❌', 'دریافت اطلاعات مشتری ناموفق بود.');
    }
}

function ppShowStatus(icon, text) {
    const bar = document.getElementById('pp-status');
    if (!text) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    document.getElementById('pp-status-icon').textContent = icon;
    document.getElementById('pp-status-text').textContent = text;
}

function ppClearFields() {
    ['pp-first','pp-last','pp-first-fa','pp-last-fa','pp-father','pp-dob','pp-national'].forEach(id => document.getElementById(id).value = '');
}

function ppFillFields(data) {
    document.getElementById('pp-first').value    = data.first_name    || '';
    document.getElementById('pp-last').value     = data.last_name     || '';
    document.getElementById('pp-first-fa').value = data.first_name_fa || '';
    document.getElementById('pp-last-fa').value  = data.last_name_fa  || '';
    document.getElementById('pp-father').value   = data.father_name   || '';
    document.getElementById('pp-dob').value      = data.date_of_birth || '';
    document.getElementById('pp-national').value = data.national_id   || '';
}

function ppHandleFile(file) {
    if (!file) return;
    ppSelectedFile = file;
    document.getElementById('pp-file-name').textContent = `📎 ${file.name}`;
    document.getElementById('pp-file-name').classList.remove('hidden');
    document.getElementById('pp-drop-text').classList.add('hidden');
    document.getElementById('pp-extract-btn').disabled = false;
}

// Drag and drop on passport zone
const ppDropZoneEl = document.getElementById('pp-drop-zone');
if (ppDropZoneEl) {
    ppDropZoneEl.addEventListener('dragover', e => { e.preventDefault(); ppDropZoneEl.classList.add('drag-over'); });
    ppDropZoneEl.addEventListener('dragleave', () => ppDropZoneEl.classList.remove('drag-over'));
    ppDropZoneEl.addEventListener('drop', e => {
        e.preventDefault();
        ppDropZoneEl.classList.remove('drag-over');
        if (e.dataTransfer.files.length) ppHandleFile(e.dataTransfer.files[0]);
    });
}

async function ppRunExtraction() {
    if (!docAllowsPassportUpload()) {   // privacy: this document's passport is typed in, never uploaded
        showToast('🔒 برای این مدرک، مشخصات پاسپورت را دستی وارد کنید.');
        ppSetMode('manual');
        return;
    }
    if (!ppSelectedFile) return;
    const btn = document.getElementById('pp-extract-btn');
    btn.disabled = true;
    btn.textContent = 'استخراج اطلاعات';
    ppShowStatus('⏳', 'در حال ارسال به DeepT...');

    const fd = new FormData();
    fd.append('file', ppSelectedFile);

    try {
        const res = await fetch(`${getActiveBackendOrigin()}/passport/extract`, { method:'POST', body:fd });
        if (!res.ok) { const e = await res.json(); throw new Error(e.detail || 'خطای سرور'); }
        const data = await res.json();
        // Show fields pre-filled for review
        document.getElementById('pp-upload-zone').classList.add('hidden');
        ppFillFields(data);
        ppShowStatus('✅', 'اطلاعات استخراج شد — بررسی و تأیید کنید.');
        document.getElementById('pp-fields').classList.remove('hidden');
    } catch (err) {
        ppShowStatus('❌', 'استخراج اطلاعات ناموفق بود. لطفاً پس از مدتی دوباره تلاش کنید.');
        btn.disabled = false;
        btn.textContent = 'در حال استخراج اطلاعات';
    }
}

async function ppConfirmSession() {
    const first    = document.getElementById('pp-first').value.trim().toUpperCase();
    const last     = document.getElementById('pp-last').value.trim().toUpperCase();
    const firstFa  = document.getElementById('pp-first-fa').value.trim();
    const lastFa   = document.getElementById('pp-last-fa').value.trim();
    const father   = document.getElementById('pp-father').value.trim().toUpperCase();
    const dob      = document.getElementById('pp-dob').value.trim();
    const national = document.getElementById('pp-national').value.trim();

    if (!first || !last) { showToast('⚠️ نام و نام خانوادگی الزامی است.'); return; }

    ppShowStatus('⏳', 'در حال ثبت جلسه...');

    try {
        const res = await fetch(`${getActiveBackendOrigin()}/passport/confirm`, {
            method: 'POST',
            headers: {'Content-Type':'application/json'},
            body: JSON.stringify({ first_name:first, last_name:last, first_name_fa:firstFa, last_name_fa:lastFa, father_name:father, date_of_birth:dob, national_id:national })
        });
        if (!res.ok) { const e = await res.json(); throw new Error(e.detail || 'خطای سرور'); }
        const data = await res.json();

        confirmedPassports.push({ uploaded: ppCurrentMode === 'upload', session_id:data.session_id, first_name:first, last_name:last, first_name_fa:firstFa, last_name_fa:lastFa, father_name:father, date_of_birth:dob, national_id:national });
        updateClientBadge();
document.getElementById('pp-fields').classList.add('hidden');
document.getElementById('ppModeButtons').classList.add('hidden');
ppShowStatus('', '');
        showToast(`✅ پاسپورت ${first} ${last} ثبت شد (مجموع: ${confirmedPassports.length} نفر)`);

        // Identity is stored in the profile the moment it's confirmed --
        // no separate "save as client" step needed when a national ID was
        // captured. Silent on success; a client without a national ID (a
        // foreign passport, or the field left blank) simply isn't
        // auto-saved -- the manual "💾 ذخیره مشتری" button on the
        // confirmed-passports list still covers that case once one is typed in.
        if (national) {
            saveOrAttachClient({ first_name:first, last_name:last, first_name_fa:firstFa, last_name_fa:lastFa, father_name:father, date_of_birth:dob, national_id:national, session_id:data.session_id });
        }
    } catch (err) {
        ppShowStatus('❌', 'ثبت اطلاعات ناموفق بود. لطفاً دوباره تلاش کنید.');
    }
}

// Auto-persists a confirmed identity -- called right after every passport
// confirmation that has a national ID, so "no need to upload passport next
// time" holds without any extra click. The FIRST identity saved this
// session becomes the main contact; anyone confirmed afterward (a spouse,
// a child -- documents often arrive together for a family) attaches to
// that same profile as a نفر مرتبط instead of becoming a separate client.
// Silent on success (a quiet toast only); failures are swallowed since this
// runs alongside a translation job that must not be blocked by it.
async function saveOrAttachClient(identity) {
    const token = localStorage.getItem('deept_token');

    if (!mainContactClientId) {
        try {
            const res = await fetch(`${CORE}/clients`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    first_name:    identity.first_name,
                    last_name:     identity.last_name,
                    first_name_fa: identity.first_name_fa || '',
                    last_name_fa:  identity.last_name_fa  || '',
                    national_id:   identity.national_id,
                    father_name:   identity.father_name   || '',
                    date_of_birth: identity.date_of_birth || '',
                    source_passport_session_id: identity.session_id || null,
                })
            });
            if (res.ok) {
                const client = await res.json();
                mainContactClientId = client.id;
                mainContactNationalId = identity.national_id;
                // The whole point of auto-saving a client here (vs. only
                // via the explicit "select existing client" picker) is so
                // this job still ends up in that client's سابقه پروژه‌ها --
                // which only happens if the job is actually submitted with
                // this client_id. Backend upserts by national_id (see
                // upsert_client_by_national_id in DeepT-Core), so this is
                // the same client record every time this person's document
                // is translated, not a fresh duplicate.
                selectedClientId = client.id;
                showToast(`👤 ${identity.first_name} ${identity.last_name} به‌عنوان مخاطب اصلی ذخیره شد.`, 1800);
            }
        } catch (e) { /* best-effort -- the job itself must not fail because of this */ }
        return;
    }

    if (identity.national_id === mainContactNationalId) return; // same person confirmed twice this session

    try {
        const res = await fetch(`${CORE}/clients/${mainContactClientId}/related`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                first_name:    identity.first_name,
                last_name:     identity.last_name,
                national_id:   identity.national_id,
                father_name:   identity.father_name   || '',
                date_of_birth: identity.date_of_birth || '',
            })
        });
        if (res.ok) {
            showToast(`👨‍👩‍👧 ${identity.first_name} ${identity.last_name} به‌عنوان نفر مرتبط به پروفایل اضافه شد.`, 2000);
        }
    } catch (e) { /* best-effort */ }
}

function ppActivateSkipSession() {
    passportSession = { session_id:'SKIP', first_name:'—', last_name:'—', father_name:null, date_of_birth:null };
    ppActivateSessionUI();
    showOnlyStage('document');
    showToast('⏭️ جلسه بدون پاسپورت شروع شد.');
}

function updateClientBadge() {
    const badge = document.getElementById('activeClientBadge');
    const btn   = document.getElementById('newClientBtn');
    const countEl = document.getElementById('multiPassportCount');
    const addBtn  = document.getElementById('addPassportBtn');
    const continueBtn = document.getElementById('continueToDocBtn');
    if (countEl) countEl.textContent = confirmedPassports.length;
    if (confirmedPassports.length > 0) {
        badge.classList.remove('hidden'); badge.style.display = 'flex';
        document.getElementById('activeClientName').textContent =
            confirmedPassports.map(p => `${p.first_name} ${p.last_name}`).join('، ');
        btn.classList.remove('hidden');
        if (addBtn) addBtn.classList.remove('hidden');
        if (continueBtn) continueBtn.classList.remove('hidden');
    } else {
        badge.classList.add('hidden'); badge.style.display = 'none';
        btn.classList.add('hidden');
        if (addBtn) addBtn.classList.add('hidden');
        if (continueBtn) continueBtn.classList.add('hidden');
        const modeButtons = document.getElementById('ppModeButtons');
        if (modeButtons) modeButtons.classList.remove('hidden');
    }
renderConfirmedPassportsList();
}
function renderConfirmedPassportsList() {
    const box = document.getElementById('confirmedPassportsList');
    if (!box) return;
    if (!confirmedPassports.length) { box.innerHTML = ''; return; }
box.innerHTML = confirmedPassports.map((p, idx) => `
        <div class="flex items-center justify-between p-2 rounded-lg" style="background:var(--bg-main);border:1px solid var(--border-subtle);">
            <span style="color:var(--text-main);">🟢 ${escapeHtml(p.first_name)} ${escapeHtml(p.last_name)}</span>
            <span class="flex items-center gap-2.5">
                <button onclick="openSaveClientModal(${idx})" style="color:var(--accent);background:none;border:none;cursor:pointer;font-weight:700;font-size:.72rem;">${p.national_id ? '✏️ ثبت جزئیات تماس' : '💾 ذخیره مشتری'}</button>
                <button onclick="removeConfirmedPassport(${idx})" style="color:#f87171;background:none;border:none;cursor:pointer;font-weight:700;">حذف ✕</button>
            </span>
        </div>
    `).join('');
}

function removeConfirmedPassport(idx) {
    const p = confirmedPassports[idx];
    if (p && p.session_id) {
        fetch(`${getActiveBackendOrigin()}/passport/${p.session_id}`, { method:'DELETE' }).catch(()=>{});
    }
    confirmedPassports.splice(idx, 1);
    if (!confirmedPassports.length) {
        selectedClientId = null;
        mainContactClientId = null;
        mainContactNationalId = null;
    }
    updateClientBadge();
}

// ── "Save as new client" — persist a confirmed passport for reuse ───────────
let saveClientSourceIdx = null;

/* ============ SECTION: SAVE-AS-CLIENT & ADD-CLIENT MODALS ============ */
function openSaveClientModal(idx) {
    const p = confirmedPassports[idx];
    if (!p) return;
    saveClientSourceIdx = idx;
    document.getElementById('saveClientNamePreview').textContent = `${p.first_name} ${p.last_name}`;
    ['sc-phone','sc-email','sc-passport','sc-national','sc-nationality','sc-notes'].forEach(id => document.getElementById(id).value = '');
    // Already captured automatically at confirm time when the passport had
    // one printed -- prefilled here so the translator isn't asked twice,
    // but still editable in case it needs correcting.
    if (p.national_id) document.getElementById('sc-national').value = p.national_id;

    // A main contact already exists this session -> this person will be
    // saved as a نفر مرتبط on that profile, not a separate client, so the
    // modal says so up front instead of implying a new independent client.
    const isRelated = mainContactClientId && p.national_id && p.national_id !== mainContactNationalId;
    document.getElementById('sc-modal-title').textContent = isRelated ? '👨‍👩‍👧 افزودن نفر مرتبط' : '💾 ذخیره به‌عنوان مشتری';
    document.getElementById('sc-modal-desc').textContent = isRelated
        ? 'این فرد به‌عنوان نفر مرتبط به پروفایل مخاطب اصلی این کار اضافه می‌شود.'
        : 'دفعه بعد بدون بارگذاری پاسپورت، این مشتری را از لیست «مشتریان قبلی» انتخاب کنید.';

    document.getElementById('saveClientModal').classList.remove('hidden');
}

function closeSaveClientModal() {
    document.getElementById('saveClientModal').classList.add('hidden');
    saveClientSourceIdx = null;
}

// ── Add a client directly from the Clients section — no passport upload or
// job needed, for a walk-in whose documents haven't come through DeepT yet. ──
let clientEditingId = null;

function openAddClientModal() {
    clientEditingId = null;
    ['ac-first','ac-last','ac-first-fa','ac-last-fa','ac-national','ac-father','ac-dob','ac-phone','ac-email','ac-passport','ac-nationality','ac-notes','ac-target-lang']
        .forEach(id => document.getElementById(id).value = '');
    document.getElementById('ac-submit-btn').textContent = 'افزودن مشتری';
    document.querySelector('#addClientModal h3').textContent = '➕ افزودن مشتری جدید';
    document.getElementById('addClientModal').classList.remove('hidden');
}

async function openAddClientModalForEdit() {
    if (!currentClientDetailId) return;
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/clients/${currentClientDetailId}`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error();
        const c = await res.json();
        clientEditingId = currentClientDetailId;
        document.getElementById('ac-first').value = c.first_name || '';
        document.getElementById('ac-last').value = c.last_name || '';
        document.getElementById('ac-first-fa').value = c.first_name_fa || '';
        document.getElementById('ac-last-fa').value = c.last_name_fa || '';
        document.getElementById('ac-national').value = c.national_id || '';
        document.getElementById('ac-father').value = c.father_name || '';
        document.getElementById('ac-dob').value = c.date_of_birth || '';
        document.getElementById('ac-phone').value = c.phone || '';
        document.getElementById('ac-email').value = c.email || '';
        document.getElementById('ac-passport').value = c.passport_number || '';
        document.getElementById('ac-nationality').value = c.nationality || '';
        document.getElementById('ac-notes').value = c.notes || '';
        const acTargetLangSel = document.getElementById('ac-target-lang');
        if (acTargetLangSel) {
            const validLangs = ['French', 'Italian', 'Spanish'];
            acTargetLangSel.value = validLangs.includes(c.target_language) ? c.target_language : '';
        }
        document.getElementById('ac-submit-btn').textContent = 'ذخیره تغییرات';
        document.querySelector('#addClientModal h3').textContent = '✏️ ویرایش مشتری';
        document.getElementById('addClientModal').classList.remove('hidden');
    } catch (e) {
        showToast('خطا در دریافت اطلاعات مشتری.');
    }
}

function closeAddClientModal() {
    document.getElementById('addClientModal').classList.add('hidden');
}

async function submitAddClient() {
    const first = document.getElementById('ac-first').value.trim().toUpperCase();
    const last  = document.getElementById('ac-last').value.trim().toUpperCase();
    const nationalId = document.getElementById('ac-national').value.trim();

    if (!first || !last) { showToast('⚠️ نام و نام خانوادگی الزامی است.'); return; }
    if (!nationalId) {
        showToast('⚠️ کد ملی الزامی است — شناسه اصلی مشتری برای جلوگیری از ثبت تکراری است.');
        document.getElementById('ac-national').focus();
        return;
    }

    const btn = document.getElementById('ac-submit-btn');
    btn.disabled = true;
    btn.textContent = 'در حال افزودن...';
    const token = localStorage.getItem('deept_token');
    const payload = {
        first_name:  first,
        last_name:   last,
        first_name_fa: document.getElementById('ac-first-fa').value.trim(),
        last_name_fa:  document.getElementById('ac-last-fa').value.trim(),
        national_id: nationalId,
        father_name:   document.getElementById('ac-father').value.trim().toUpperCase(),
        date_of_birth: document.getElementById('ac-dob').value.trim(),
        phone:           document.getElementById('ac-phone').value.trim()       || null,
        email:           document.getElementById('ac-email').value.trim()       || null,
        passport_number: document.getElementById('ac-passport').value.trim()    || null,
        nationality:     document.getElementById('ac-nationality').value.trim() || null,
        notes:           document.getElementById('ac-notes').value.trim()       || null,
        target_language: document.getElementById('ac-target-lang').value        || null,
    };
    try {
        const res = clientEditingId
            ? await fetch(`${CORE}/clients/${clientEditingId}`, {
                method: 'PATCH',
                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            })
            : await fetch(`${CORE}/clients`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.detail || 'خطای سرور'); }
        closeAddClientModal();
        showToast(clientEditingId ? '✅ تغییرات ذخیره شد.' : '✅ مشتری افزوده شد.');
        const savedId = clientEditingId || (await res.json().catch(()=>({}))).id;
        clientEditingId = null;
        renderDashboardClients('', true);
        if (currentUserSession && isProfilePageOpen() && savedId) {
            await openClientProfile(savedId);
        } else if (currentUserSession && savedId) {
            await openClientDetail(savedId);
        }
    } catch (e) {
        showToast(`❌ ${e.message || 'ذخیره ناموفق بود.'}`);
    } finally {
        btn.disabled = false;
        btn.textContent = clientEditingId ? 'ذخیره تغییرات' : 'افزودن مشتری';
    }
}

async function submitSaveClient() {
    if (saveClientSourceIdx === null) return;
    const p = confirmedPassports[saveClientSourceIdx];
    if (!p) return;

    const nationalId = document.getElementById('sc-national').value.trim();
    if (!nationalId) {
        showToast('⚠️ کد ملی الزامی است — شناسه اصلی مشتری برای جلوگیری از ثبت تکراری است.');
        document.getElementById('sc-national').focus();
        return;
    }

    const btn = document.getElementById('sc-submit-btn');
    btn.disabled = true;
    btn.textContent = 'در حال ذخیره...';
    const token = localStorage.getItem('deept_token');

    // A main contact already established this session, and this is someone
    // else (e.g. a family member) -- attach as a نفر مرتبط on that profile
    // instead of creating a second independent client.
    const isRelated = mainContactClientId && nationalId !== mainContactNationalId;

    try {
        const res = isRelated
            ? await fetch(`${CORE}/clients/${mainContactClientId}/related`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    first_name: p.first_name, last_name: p.last_name, national_id: nationalId,
                    father_name: p.father_name || '', date_of_birth: p.date_of_birth || '',
                })
            })
            : await fetch(`${CORE}/clients`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    first_name:    p.first_name,
                    last_name:     p.last_name,
                    national_id:   nationalId,
                    father_name:   p.father_name   || '',
                    date_of_birth: p.date_of_birth || '',
                    phone:           document.getElementById('sc-phone').value.trim()       || null,
                    email:           document.getElementById('sc-email').value.trim()       || null,
                    passport_number: document.getElementById('sc-passport').value.trim()    || null,
                    nationality:     document.getElementById('sc-nationality').value.trim() || null,
                    notes:           document.getElementById('sc-notes').value.trim()       || null,
                    source_passport_session_id: p.session_id || null,
                })
            });
        if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.detail || 'خطای سرور'); }

        if (isRelated) {
            showToast('✅ به‌عنوان نفر مرتبط به پروفایل مخاطب اصلی اضافه شد.');
        } else {
            const client = await res.json();
            mainContactClientId = client.id;
            mainContactNationalId = nationalId;
            showToast('✅ مشتری ذخیره شد.');
        }
        closeSaveClientModal();
    } catch (e) {
        showToast('❌ ذخیره مشتری ناموفق بود.');
    } finally {
        btn.disabled = false;
        btn.textContent = 'ذخیره مشتری';
    }
}
/* ============ SECTION: PIPELINE STAGE FLOW CONTROL ============
   Stage back/forward + document-type selection. ============ */
    function goBackToDocTypeStage() {
    showOnlyStage('doctype');
}
function goBackToPassportStage() {
    showOnlyStage('passport');
}
function handleDocTypeSelected() {
    const docType = document.getElementById('docTemplate').value;
    if (!docType) return;
    const docDef  = DOCUMENT_REGISTRY[docType];
    document.getElementById('docTypeSummaryLabel').textContent = docDef ? docDef.label : docType;
    wantRedaction = null;   // asked again for each document type
    showOnlyStage('passport');
    toggleMultiPassportUI();
    applyPassportPrivacy();
}

// Covering the personal details is decided at the start of the passport
// step, before any passport is given: an uploaded passport is read by the AI,
// which is just what covering the details avoids. A document that can be
// redacted asks first; «بله» -> the passport is typed in, taken from an
// earlier client, or left out (no upload), and the editor follows on the
// document step; «خیر» -> everything as before.
function docCanRedact() {
    const docDef = DOCUMENT_REGISTRY[document.getElementById('docTemplate').value];
    return !!redactionFor(docDef);
}
function docAllowsPassportUpload() {
    return !(docCanRedact() && wantRedaction === true);
}
function chooseRedaction(yes) {
    if (yes && confirmedPassports.some(p => p.uploaded)) {
        showToast('⚠️ پاسپورتی بارگذاری شده است؛ برای پوشاندن اطلاعات، آن را حذف و مشخصات را دستی وارد کنید.');
        return;
    }
    wantRedaction = !!yes;
    applyPassportPrivacy();
}
function applyPassportPrivacy() {
    const can = docCanRedact();
    const undecided = can && wantRedaction === null;
    const allowed = docAllowsPassportUpload();
    const show = (id, on) => { const el = document.getElementById(id); if (el) el.classList.toggle('hidden', !on); };
    show('ppPrivacyChoice', undecided);
    show('ppModeButtons', !undecided);
    show('ppPrivacyNote', can && wantRedaction === true);
    show('ppPrivacyNo', can && wantRedaction === false);
    show('ppUploadModeBtn', allowed);
    if (undecided || (!allowed && ppCurrentMode === 'upload')) ppSetMode(null);
}
function reopenDocTypeStage() {
    showOnlyStage('doctype');
}
function toggleMultiPassportUI() {
    const docType = document.getElementById('docTemplate').value;
    const docDef  = DOCUMENT_REGISTRY[docType];
    const block   = document.getElementById('multiPassportBlock');
    if (docDef && docDef.usePassportSession) {
        block.classList.remove('hidden');
        document.getElementById('multiPassportCount').textContent = confirmedPassports.length;
    } else {
        block.classList.add('hidden');
    }
}

function addExtraPassport() {
    ppSelectedFile = null;
    ppClearFields();
    document.getElementById('pp-fields').classList.add('hidden');
    document.getElementById('pp-upload-zone').classList.add('hidden');
    ppShowStatus('','');
    document.getElementById('ppModeButtons').classList.remove('hidden');
}
function continueToDocumentStep() {
    showOnlyStage('document');
}
function confirmNewClient() {
    if (!confirm('بستن جلسه فعلی؟\nبرای مشتری جدید باید پاسپورت‌ها مجدداً ثبت شوند.')) return;

    confirmedPassports.forEach(p => {
        if (p.session_id) fetch(`${getActiveBackendOrigin()}/passport/${p.session_id}`, { method:'DELETE' }).catch(()=>{});
    });
    confirmedPassports = [];
    wantRedaction = null;
    selectedClientId = null;
    mainContactClientId = null;
    mainContactNationalId = null;
    updateClientBadge();

    ppSelectedFile  = null;
    docSelectedFile = null;
    docRedaction    = null;
    showRedactionStatus();
    document.getElementById('pp-upload-zone').classList.add('hidden');
    document.getElementById('pp-fields').classList.add('hidden');
     document.getElementById('ppModeButtons').classList.remove('hidden');
    ppShowStatus('','');

    resetDocZone();
    showOnlyStage('doctype');
    showToast('🔄 جلسه بسته شد. آماده مشتری جدید.');
}

// ═══════════════════════════════════════════════════════════
// STEP 2 — DOCUMENT UPLOAD & TRANSLATION
// ═══════════════════════════════════════════════════════════
// The backend document pipeline (Gemini-based multi-page processing) only
// accepts PDFs; a non-PDF used to reach it anyway and get rejected only
// after a wasted API call. Checked on file.type OR extension -- drag-and-
// drop from some file managers doesn't always set a reliable MIME type.
function isPdfFile(file) {
    return file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
}

function handleDocFileSelection(file) {
    if (!file) return;
    if (!isPdfFile(file)) {
        showToast('⚠️ فقط فایل PDF پذیرفته می‌شود. لطفاً سند را به‌صورت PDF بارگذاری کنید.');
        document.getElementById('docFileInput').value = '';
        return;
    }
    docSelectedFile = file;
    docRedaction = null;
    showRedactionStatus();
    document.getElementById('docFileInfo').textContent = `📄 ${file.name} (${(file.size/1024).toFixed(0)} KB)`;
    document.getElementById('docFileInfo').classList.remove('hidden');
    document.getElementById('docDropText').classList.add('hidden');
    document.getElementById('submitBtn').disabled = false;
    // the client chose to cover the details: the editor opens right away
    if (wantRedaction === true && docCanRedact()) openRedaction();
}

// «پوشاندن اطلاعات شخصی»: the editor in assets/redaction.js. Applying it
// replaces docSelectedFile with the covered PDF; the original is kept so the
// boxes can be edited again.
function showRedactionStatus() {
    const btn = document.getElementById('redactionBtn');
    const status = document.getElementById('redactionStatus');
    if (!btn || !status) return;
    btn.disabled = !docSelectedFile;
    if (docRedaction && docRedaction.count) {
        btn.textContent = '🔒 ویرایش کادرها';
        status.style.color = 'var(--accent)';
        status.textContent = `✓ ${toPersianDigits(docRedaction.count)} ناحیه پوشانده شد؛ فقط سند پوشانده‌شده ارسال می‌شود.`;
    } else {
        btn.textContent = '🔒 پوشاندن اطلاعات شخصی (اختیاری)';
        status.style.color = 'var(--text-muted)';
        status.textContent = 'پیش از ارسال، روی نام، کد ملی، عکس و ... کادر بکشید تا این اطلاعات از مرورگر شما خارج نشود.';
    }
}

async function openRedaction() {
    if (!docSelectedFile || !window.DeepTRedaction) return;
    const original = docRedaction ? docRedaction.original : docSelectedFile;
    let result;
    try {
        const docDef = DOCUMENT_REGISTRY[document.getElementById('docTemplate').value] || {};
        // a passport typed in by hand fills the name, father's name, birth date and ID boxes
        const pp = confirmedPassports[0] || {};
        const prefill = {};
        if (pp.first_name || pp.last_name) prefill['NAME'] = `${pp.first_name || ''} ${pp.last_name || ''}`.trim();
        if (pp.father_name) prefill['FATHER'] = pp.father_name;
        if (pp.date_of_birth) prefill['DOB'] = pp.date_of_birth;
        if (pp.national_id) prefill['NATIONAL-ID'] = pp.national_id;
        result = await window.DeepTRedaction.open(original, docRedaction,
            { items: redactionFor(docDef) || [], prefill });
    } catch (e) {
        showToast('❌ ابزار پوشاندن بارگذاری نشد. اتصال اینترنت را بررسی کنید.');
        return;
    }
    if (!result) return;   // cancelled: nothing changes
    docRedaction = result.count ? result : null;
    docSelectedFile = result.count ? result.file : original;
    document.getElementById('docFileInfo').textContent =
        `📄 ${docSelectedFile.name} (${(docSelectedFile.size/1024).toFixed(0)} KB)${docRedaction ? ' · 🔒' : ''}`;
    showRedactionStatus();
}

// the translator's date format (for a typed date of birth), best effort
let redactionDateFormatCache;
async function redactionDateFormat() {
    if (redactionDateFormatCache !== undefined) return redactionDateFormatCache;
    try {
        const res = await fetch(`${CORE}/users/me/preferences`, { headers: { 'Authorization': `Bearer ${getToken()}` } });
        redactionDateFormatCache = res.ok ? ((await res.json()).date_format || 'long') : 'long';
    } catch (e) {
        redactionDateFormatCache = 'long';
    }
    return redactionDateFormatCache;
}

// Drag and drop on document zone
const docDropZoneEl = document.getElementById('docDropZone');
if (docDropZoneEl) {
    docDropZoneEl.addEventListener('dragover', e => { e.preventDefault(); docDropZoneEl.classList.add('drag-over'); });
    docDropZoneEl.addEventListener('dragleave', () => docDropZoneEl.classList.remove('drag-over'));
    docDropZoneEl.addEventListener('drop', e => {
        e.preventDefault();
        docDropZoneEl.classList.remove('drag-over');
        if (e.dataTransfer.files.length) handleDocFileSelection(e.dataTransfer.files[0]);
    });
}
// fetch() has no built-in timeout -- on a connection that's being
// filtered/throttled rather than cleanly reset (the common failure mode
// reported from inside Iran, working fine from elsewhere, VPN or not), the
// request can just hang indefinitely instead of ever rejecting. The retry
// loops below only ever catch a REJECTED fetch, so a hung one means they
// never fire at all -- the user is stuck on "در حال پردازش" forever, never
// reaching the retry, chunked-upload fallback, or even an error message.
// Wrapping every upload-related fetch with an AbortController timeout
// turns "hangs forever" into "fails after N seconds", which the existing
// catch blocks already handle correctly -- no change needed there.
async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timeoutId);
    }
}

// Last-resort fallback for executeTranslationPipeline(): retries the
// whole (unchunked) upload once more through BACKEND_RELAY instead of
// BACKEND directly. Only reached after the direct attempt -- and, where
// supported, the chunked-upload attempt -- have already failed, so this
// never adds a dependency on Cloudflare for a customer whose direct
// connection works fine.
async function tryUploadViaRelay(url, token, body) {
    const relayUrl = url.replace(BACKEND, BACKEND_RELAY);
    return await fetchWithTimeout(relayUrl, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
        body,
    }, 30000);
}

/* ============ SECTION: CHUNKED FILE UPLOAD ============
   BackEnd /upload/chunk with retries; falls back to direct translate. ============ */
async function uploadFileInChunks(file, onProgress) {
    const CHUNK_SIZE = 150 * 1024;
    const MAX_RETRIES_PER_CHUNK = 3;

    const uploadId = crypto.randomUUID();
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        const start = chunkIndex * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, file.size);
        const chunkBlob = file.slice(start, end);

        const fd = new FormData();
        fd.append('upload_id', uploadId);
        fd.append('chunk_index', chunkIndex);
        fd.append('total_chunks', totalChunks);
        fd.append('original_filename', file.name);
        fd.append('chunk', chunkBlob);

        let succeeded = false;
        for (let attempt = 1; attempt <= MAX_RETRIES_PER_CHUNK; attempt++) {
            try {
                const res = await fetchWithTimeout(`${BACKEND}/upload/chunk`, {
                    method: 'POST',
                    body: fd,
                }, 15000);
                if (!res.ok) {
                    const err = await res.json().catch(() => ({ detail: 'خطای ناشناخته' }));
                    throw new Error(err.detail);
                }
                succeeded = true;
                break;
            } catch (networkErr) {
                if (attempt === MAX_RETRIES_PER_CHUNK) {
                    throw new Error(`آپلود قطعه ${chunkIndex + 1} از ${totalChunks} ناموفق بود.`);
                }
                await new Promise(r => setTimeout(r, 500 * attempt));
            }
        }

        if (onProgress) {
            const percent = Math.round(((chunkIndex + 1) / totalChunks) * 100);
            onProgress(percent);
        }
    }

    return uploadId;
}
/* ============ SECTION: TRANSLATION PIPELINE — EXECUTION ============
   Core: execute -> chunk upload -> /api/translate/<docType> -> deduct + download. ============ */
async function executeTranslationPipeline() {
    if (!docSelectedFile) return;

    if (!currentUserSession) {
        openAuthModal();
        return;
    }

    const idempotencyKey = crypto.randomUUID();
    const submitBtn      = document.getElementById('submitBtn');
    const statusBubble   = document.getElementById('processingStatusBubble');
    const statusText     = document.getElementById('statusMessageText');
    const statusVideoIcon = document.getElementById('statusVideoIcon');
    const statusCheckIcon = document.getElementById('statusCheckIcon');

    submitBtn.disabled = true;
    statusBubble.classList.remove('hidden');
    statusVideoIcon.classList.remove('hidden');
    statusCheckIcon.classList.add('hidden');
    statusText.style.color = 'var(--text-muted)';
    statusText.textContent = 'در حال ارسال به سرور...';
    
    const docType = document.getElementById('docTemplate').value;
    const docDef  = DOCUMENT_REGISTRY[docType];

    if (!docDef || !docDef.active || !docDef.endpoint) {
        showToast('این نوع سند هنوز پشتیبانی نمی‌شود.');
        submitBtn.disabled = false;
        statusBubble.classList.add('hidden');
        return;
    }

   // After
    const fd = new FormData();
    fd.append('document_file', docSelectedFile);
    fd.append('idempotency_key', idempotencyKey);

    if (docDef.courseCodesToggle) {
        const includeCourseCodes = document.getElementById('includeCourseCodesCheckbox').checked;
        fd.append('include_course_codes', includeCourseCodes ? 'true' : 'false');
    }
    // only whether the upload is covered goes to the server -- never the values
    const sentRedaction = redactionFor(docDef) && docRedaction ? docRedaction : null;
    if (sentRedaction) fd.append('redacted', 'true');
    
    // Passport session(s) + client link. Every document type uses the
    // universal multi-passport contract.
    if (docDef.usePassportSession) {
        confirmedPassports.forEach(p => fd.append('session_ids', p.session_id));
        if (selectedClientId) fd.append('client_id', selectedClientId);
    }

    const url = docDef.endpoint;
    const token = localStorage.getItem('deept_token');

    // After
    try {
    statusText.textContent = 'در حال پردازش؛ این فرایند ممکن است چند دقیقه طول بکشد. لطفا منتظر بمانید.';

    let res;
    let directFailed = false;
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            res = await fetchWithTimeout(url, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
                body: fd
            }, 25000);
            break; // got a real HTTP response (even an error one) -- stop retrying
        } catch (networkErr) {
            // Only retry on a true network-level failure (connection drop,
            // ERR_HTTP2_PROTOCOL_ERROR, timeout) -- NOT on a normal HTTP
            // error response, which already reached `break` above.
            if (attempt === maxAttempts) {
                directFailed = true;
                break;
            }
            statusText.textContent = `اتصال قطع شد، تلاش مجدد... (${attempt}/${maxAttempts})`;
            await new Promise(r => setTimeout(r, 1500 * attempt));
        }
    }

    // Direct upload never got a response after every retry. For document
    // types that support it, fall back to sending the file in small
    // pieces instead -- only a failed piece needs retrying, not the whole
    // file each time, so this is much more likely to get through on a
    // genuinely bad connection.
    if (directFailed && docDef.chunkedUpload) {
        try {
            const uploadId = await uploadFileInChunks(docSelectedFile, (percent) => {
                statusText.textContent = `در حال آپلود سند... ${percent}%`;
            });

            const chunkedFd = new FormData();
            chunkedFd.append('upload_id', uploadId);
            chunkedFd.append('idempotency_key', idempotencyKey);
            if (docDef.courseCodesToggle) {
                chunkedFd.append('include_course_codes', fd.get('include_course_codes'));
            }
            if (fd.get('redacted')) chunkedFd.append('redacted', 'true');
            if (docDef.usePassportSession) {
                fd.getAll('session_ids').forEach(sid => chunkedFd.append('session_ids', sid));
                const cid = fd.get('client_id');
                if (cid) chunkedFd.append('client_id', cid);
            }

            statusText.textContent = 'در حال پردازش؛ این فرایند ممکن است چند دقیقه طول بکشد. لطفا منتظر بمانید.';
            res = await fetchWithTimeout(url, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
                body: chunkedFd
            }, 20000);
        } catch (chunkErr) {
            // Even chunking (small 150KB pieces) couldn't get through --
            // suggests the direct path to BACKEND itself is blocked, not
            // just slow. One last attempt: the whole file again, same as
            // the very first attempt, but through BACKEND_RELAY instead.
            try {
                statusText.textContent = 'در حال تلاش از مسیر جایگزین؛ لطفا منتظر بمانید.';
                res = await tryUploadViaRelay(url, token, fd);
            } catch (relayErr) {
                throw new Error('آپلود سند ناموفق بود. لطفاً اتصال اینترنت خود را بررسی کرده و دوباره تلاش کنید.');
            }
        }
    } else if (directFailed) {
        try {
            statusText.textContent = 'در حال تلاش از مسیر جایگزین؛ لطفا منتظر بمانید.';
            res = await tryUploadViaRelay(url, token, fd);
        } catch (relayErr) {
            throw new Error('آپلود سند ناموفق بود. لطفاً اتصال اینترنت خود را بررسی کرده و دوباره تلاش کنید.');
        }
    }

    if (!res.ok) {
        const err = await res.json().catch(()=>({detail:'خطای ناشناخته'}));
        // The backend sanitizes every client-facing error to Persian text
        // (and passes 402 "insufficient credit" / 404 "no wallet yet"
        // through verbatim -- see main.py's HTTPException handler). Mark it
        // so the catch block can surface this safe detail instead of the
        // generic fallback, without ever leaking raw English network text.
        throw { backendDetail: err.detail };
    }
        // Backend now returns a ticket immediately -- {job_id, status,
        // price_toman, page_count} -- NOT the finished file. The actual
        // translation runs in the background; there is nothing to
        // download yet. The real "my translations" list (checking status,
        // downloading once ready) is a separate piece still to be built --
        // for now, just confirm the ticket was created and show the price.
        const ticket = await res.json();
        if (sentRedaction && ticket.job_id && window.DeepTRedaction) {
            window.DeepTRedaction.saveForJob(ticket.job_id, sentRedaction.map);   // filled in on download
        }

        allJobsTerminal = false; // a fresh queued job exists now -- resume polling
        const priceLabel = ticket.price_toman ? `${ticket.price_toman.toLocaleString()} تومان` : '';
        statusVideoIcon.classList.add('hidden');
        statusCheckIcon.classList.remove('hidden');
        statusText.style.color = 'var(--text-main)';
        statusText.textContent = 'سند شما ثبت شد و در صف پردازش قرار گرفت. ترجمه پس از چند ثانیه در «میز کار دیجیتال ← پروژه‌های ترجمه» قابل مشاهده خواهد بود.';
        showToast(`✅ سند شما ثبت شد. هزینه: ${priceLabel}`);
        document.getElementById('nextDocBtn').classList.remove('hidden');

    } catch (err) {
        // Only backend-sanitized Persian detail is shown directly (the
        // 402/404 wallet messages above). Everything else -- genuine
        // network failures whose `err.message` can be raw English from a
        // timeout/CORS/connection drop -- stays behind a fixed message.
        statusBubble.classList.add('hidden');
        if (err && err.backendDetail) {
            showToast(`❌ ${err.backendDetail}`);
        } else {
            showToast('❌ خطا در پردازش سند. لطفاً دوباره تلاش کنید یا با پشتیبانی تماس بگیرید.');
        }
        // Only re-enable on failure. A successful submission leaves it
        // disabled on purpose -- the job ticket is already created at this
        // point, so a second click (or an accidental double-click) would
        // re-translate and re-charge for the exact same document. The way
        // back in is "سند مدرک بعدی" (resetForNextDocument), which clears
        // docSelectedFile and only re-enables once a fresh file is chosen.
        submitBtn.disabled = false;
    }
}

function resetDocZone() {
    docSelectedFile = null;
    docRedaction = null;
    showRedactionStatus();
    document.getElementById('docFileInfo').classList.add('hidden');
    document.getElementById('docDropText').classList.remove('hidden');
    document.getElementById('docFileInput').value = '';
    document.getElementById('submitBtn').disabled = true;
    document.getElementById('nextDocBtn').classList.add('hidden');
    document.getElementById('processingStatusBubble').classList.add('hidden');
}

function resetForNextDocument() {
    resetDocZone();
    showToast('آماده بارگذاری سند بعدی.');
}

// ═══════════════════════════════════════════════════════════
// CANVAS BACKGROUND
// ═══════════════════════════════════════════════════════════
// canvas removed

// ═══════════════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════════════
refreshWalletBalanceDisplay();

// Pending password-reset token (set by openResetPassword from the emailed
// link, consumed by handleResetPassword). Declared before initializeApp so
// the IIFE below can call openResetPassword without hitting the `let` TDZ.
let pendingResetToken = null;

(function initializeApp() {
    const params = new URLSearchParams(window.location.search);

    // Restore persisted session FIRST
    currentUserSession = loadSession();

    // Test session only if there is no real session
    if (params.get('test') === '1' && !currentUserSession) {
        currentUserSession = {
            email: 'test@deept.ir',
            username: 'مترجم آزمایشی',
            type: 'office',
            contact: '@deept_test',
            office: 'دارالترجمه آزمایشی DeepT'
        };

        localStorage.setItem(
            'deept_mock_user',
            JSON.stringify(currentUserSession)
        );
    }

    // Synchronize UI with restored session
    syncUserSessionDOM();

    // Preload نرخنامه من overrides in the background (not just when Settings
    // happens to be opened) so the invoice draft-row picker reflects a
    // translator's own saved prices from the very first invoice of the
    // session, not just the catalog defaults.
    if (currentUserSession) loadMyPriceListCatalog();

    // account_type is only ever learned fresh at login time (see
    // saveSession()) -- an already-logged-in session from before that
    // existed, or one that simply hasn't logged in again since, has no
    // other way to pick up "this is an office account" and the HR
    // attendance UI that unlocks (see syncUserSessionDOM()). office_name/
    // contact_info aren't returned by login/signup at all (see ProfileUpdate
    // in DeepT-Core), only by /auth/verify -- so this is also the only way
    // a saved profile edit shows up in a different tab/session. Self-heals
    // on every page load instead of requiring a re-login.
    syncProfileFromServer();
    loadSystemAnnouncement();

    // GitHub Pages has no server routing: a refresh on /dashboard etc. lands
    // on 404.html, which stashes the intended path (+ query string, e.g. a
    // password-reset link is /login/?reset_token=...) in sessionStorage and
    // redirects to '/'. Restore it here so the route below sees the real
    // path instead of '/' -- and merge the query string back into `params`
    // above, since that was built from '/'s own (empty) location.search,
    // not the original request's.
    let initialPath = window.location.pathname;
    try {
        const redirected = sessionStorage.getItem('deept_redirect_path');
        if (redirected && redirected.startsWith('/') && redirected !== '/') {
            sessionStorage.removeItem('deept_redirect_path');
            const [redirectedPath, redirectedQuery] = redirected.split('?');
            window.history.replaceState({ path: redirectedPath }, '', redirected);
            initialPath = redirectedPath;
            if (redirectedQuery) {
                for (const [k, v] of new URLSearchParams(redirectedQuery)) {
                    params.set(k, v);
                }
            }
        }
    } catch (e) { /* sessionStorage unavailable -- fall back to location */ }

    // Route only after session has been restored
    applyRouteForPath(initialPath);

    // Email activation redirect (from DeepT-Core's /auth/activate) --
    // opens the login modal directly so the user can enter their password
    // right away, instead of landing on a bare page.
    const activated = params.get('activated');
    if (activated === 'success') {
        showToast('✅ ایمیل شما تایید شد. اکنون وارد شوید.');
        openLogin();
        window.history.replaceState({}, document.title, window.location.pathname);
    } else if (activated === 'error') {
        showToast('⚠️ لینک فعال‌سازی نامعتبر یا قبلاً استفاده شده است.');
        openLogin();
        window.history.replaceState({}, document.title, window.location.pathname);
    }
    // Password reset link (from DeepT-Core's send_password_reset_email) --
    // opens the "set new password" modal directly with the token already
    // in hand, same idea as the activation redirect above.
    const resetToken = params.get('reset_token');
    if (resetToken) {
        openResetPassword(resetToken);
        window.history.replaceState({}, document.title, window.location.pathname);
    }
    // Email-change confirmation redirect (from DeepT-Core's
    // /auth/confirm-email-change, after clicking the link mailed to the NEW
    // address) -- the account's login email has now moved, so the user must
    // re-enter it: log out any stale session and open the login modal.
    const emailChanged = params.get('email_changed');
    if (emailChanged === 'success') {
        // Log out any still-open session first (its cached email is now
        // stale and its token still points at the old address), then show
        // the message after executeLogout()'s own toast so it isn't overwritten.
        if (currentUserSession) executeLogout();
        openLogin();
        showToast('✅ ایمیل حساب با موفقیت تغییر کرد. لطفاً با ایمیل جدید وارد شوید.');
        window.history.replaceState({}, document.title, window.location.pathname);
    } else if (emailChanged === 'error') {
        showToast('⚠️ لینک تغییر ایمیل نامعتبر یا منقضی شده است.');
        window.history.replaceState({}, document.title, window.location.pathname);
    }
    // Wallet top-up redirect (from DeepT-Core's GET /wallet/topup/callback,
    // after Zibal confirms or denies the payment) -- same redirect-with-flag
    // pattern as the activation/reset-token links above.
    const topupStatus = params.get('topup');
    if (topupStatus === 'success') {
        const amt = parseInt(params.get('amount'), 10);
        showToast(amt ? `✅ کیف پول شما به مبلغ ${amt.toLocaleString()} تومان شارژ شد.` : '✅ شارژ کیف پول با موفقیت انجام شد.', 4000);
        refreshWalletBalanceDisplay();
        window.history.replaceState({}, document.title, window.location.pathname);
    } else if (topupStatus === 'failed') {
        showToast('❌ پرداخت ناموفق بود یا لغو شد.');
        window.history.replaceState({}, document.title, window.location.pathname);
    } else if (topupStatus === 'pending') {
        // Card-to-card: back from Cartbecart's page before the transfer was matched.
        const requestId = params.get('id');
        showToast('⏳ پرداخت کارت‌به‌کارت شما در انتظار تأیید است. پس از تأیید، کیف پول خودکار شارژ می‌شود.', 6000);
        window.history.replaceState({}, document.title, window.location.pathname);
        if (requestId) pollCardTopup(requestId);
    }
})();

// ── AUTH ──
/* ============ SECTION: DEEPT-CORE API CLIENT (auth) ============
   verify/signup/login/activate; token + session persistence. ============ */
async function corePost(path, body) {
    const res = await fetch(`${CORE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    return { ok: res.ok, data: await res.json() };
}

function saveSession(data) {
    if (!data || !data.token || !data.user_id) {
        console.error('Invalid login response. Session was not saved.', data);
        return false;
    }

    localStorage.setItem('deept_token', String(data.token));
    localStorage.setItem('deept_user_id', String(data.user_id));
    localStorage.setItem('deept_user_name', data.full_name || data.username || '');
    localStorage.setItem('deept_user_email', data.email || '');
    localStorage.setItem('deept_is_admin', data.is_admin ? '1' : '0');
    localStorage.setItem('deept_account_type', data.account_type || 'individual');

    return true;
}

/* ============ SECTION: LOGIN / SIGNUP / AUTH MODALS ============
   Auth modals close only via explicit ✕ / switch links / success; only
   quickStartOverlay keeps backdrop-click close. Success panels. ============ */
async function handleLogin() {
    const email = document.getElementById('li-email').value.trim();
    const pass  = document.getElementById('li-pass').value;
    const err   = document.getElementById('li-error');
    const btn   = document.querySelector('#loginForm .modal-btn');
    err.classList.remove('show');
    if (!email||!pass) { err.textContent='لطفاً همه فیلدها را پر کنید.'; err.classList.add('show'); return; }
    btn.textContent='در حال ورود...'; btn.disabled=true;
    try {
        const {ok,data} = await corePost('/auth/login', {email, password:pass});
        if (!ok) { err.textContent=data.detail||'ایمیل یا رمز عبور اشتباه است.'; err.classList.add('show'); btn.textContent='ورود'; btn.disabled=false; return; }
       if (!saveSession(data)) {
    console.error('Login succeeded but session could not be saved.');
    return;
}

document.getElementById('loginForm').style.display = 'none';
document.getElementById('loginSuccess').classList.add('show');

currentUserSession = loadSession();
syncUserSessionDOM();
loadSystemAnnouncement();

setTimeout(() => {
    closeModals();

    if (currentUserSession?.is_admin) {
        showAdminDashboard();
    } else {
        showDashboardView();
    }
}, 1400);
    } catch(e) { err.textContent='خطا در اتصال.'; err.classList.add('show'); btn.textContent='ورود'; btn.disabled=false; }
}

// Bump this whenever the قوانین و مقررات text in #termsOverlay changes --
// sent to the backend as terms_version so we know which text each user
// actually agreed to.
const TERMS_VERSION = '2026-12-11b';

function openTermsModal() { document.getElementById('termsOverlay').classList.add('open'); }
function closeTermsModal() { document.getElementById('termsOverlay').classList.remove('open'); }

let _aboutStatsLoaded = false;
async function openAboutModal() {
    document.getElementById('aboutOverlay').classList.add('open');
    if (_aboutStatsLoaded) return;
    _aboutStatsLoaded = true;
    const line = document.getElementById('about-stat-line');
    try {
        const res = await fetch(`${CORE}/stats/public`);
        const data = await res.json();
        const n = Number(data.completed_jobs) || 0;
        line.textContent = `تاکنون ${n.toLocaleString('fa-IR')} سند با DeepT ترجمه شده است.`;
    } catch (e) {
        _aboutStatsLoaded = false; // allow a retry on the next open
        line.textContent = 'آمار در حال حاضر در دسترس نیست.';
    }
}
function closeAboutModal() { document.getElementById('aboutOverlay').classList.remove('open'); }

async function handleSignup() {
    const name  = document.getElementById('su-name').value.trim();
    const email = document.getElementById('su-email').value.trim();
    const pass  = document.getElementById('su-pass').value;
    const terms = document.getElementById('su-terms-accept');
    const err   = document.getElementById('su-error');
    const btn   = document.querySelector('#signupForm .modal-btn');
    err.classList.remove('show');
    if (!name||!email||!pass) { err.textContent='لطفاً همه فیلدها را پر کنید.'; err.classList.add('show'); return; }
    if (pass.length<8)        { err.textContent='رمز عبور باید حداقل ۸ کاراکتر باشد.'; err.classList.add('show'); return; }
    if (!email.includes('@')) { err.textContent='یک ایمیل معتبر وارد کنید.'; err.classList.add('show'); return; }
    if (!terms || !terms.checked) { err.textContent='برای ثبت‌نام باید قوانین و مقررات استفاده از خدمات را بپذیرید.'; err.classList.add('show'); return; }
    btn.textContent='در حال ثبت‌نام...'; btn.disabled=true;
    try {
        const {ok,data} = await corePost('/auth/signup', {email, password:pass, full_name:name, account_type:'individual', accepted_terms:true, terms_version:TERMS_VERSION});
        if (!ok) { err.textContent=data.detail||'این ایمیل قبلاً ثبت شده است.'; err.classList.add('show'); btn.textContent='ساخت حساب'; btn.disabled=false; return; }
        document.getElementById('signupForm').style.display='none';
        document.getElementById('signupSuccess').classList.add('show');
        // Account exists but is unverified -- don't save a session or route
        // to the dashboard, nothing will work until the activation link is
        // clicked. Just show the "check your email" message and stop.
    } catch(e) { err.textContent='خطا در اتصال.'; err.classList.add('show'); btn.textContent='ساخت حساب'; btn.disabled=false; }
}

// ── MODAL FUNCTIONS ──
function openLogin() {
    const form = document.getElementById('loginForm');
    const succ = document.getElementById('loginSuccess');
    if (form) form.style.display = '';
    if (succ) succ.classList.remove('show');
    const err = document.getElementById('li-error');
    if (err) { err.textContent=''; err.classList.remove('show'); }
    const btn = document.querySelector('#loginForm .modal-btn');
    if (btn) { btn.textContent='ورود'; btn.disabled=false; }
    document.getElementById('loginOverlay').classList.add('open');
}
function openSignup() {
    const form = document.getElementById('signupForm');
    const succ = document.getElementById('signupSuccess');
    if (form) form.style.display = '';
    if (succ) succ.classList.remove('show');
    const err = document.getElementById('su-error');
    if (err) { err.textContent=''; err.classList.remove('show'); }
    const btn = document.querySelector('#signupForm .modal-btn');
    if (btn) { btn.textContent='ساخت حساب'; btn.disabled=false; }
    const terms = document.getElementById('su-terms-accept');
    if (terms) terms.checked = false;
    document.getElementById('signupOverlay').classList.add('open');
}
function openAuthModal() { openLogin(); }
function togglePasswordVisibility(btn) {
    const input = btn.parentElement.querySelector('input');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.classList.toggle('showing', show);
    btn.setAttribute('aria-label', show ? 'پنهان کردن رمز عبور' : 'نمایش رمز عبور');
}
function openForgotPassword() {
    const form = document.getElementById('forgotPasswordForm');
    const succ = document.getElementById('forgotPasswordSuccess');
    if (form) form.style.display = '';
    if (succ) succ.classList.remove('show');
    const err = document.getElementById('fp-error');
    if (err) { err.textContent=''; err.classList.remove('show'); }
    const btn = document.querySelector('#forgotPasswordForm .modal-btn');
    if (btn) { btn.textContent='ارسال لینک بازیابی'; btn.disabled=false; }
    document.getElementById('fp-email').value = '';
    closeModals();
    setTimeout(() => document.getElementById('forgotPasswordOverlay').classList.add('open'), 80);
}
function openResetPassword(token) {
    resetPasswordToken = token;
    const form = document.getElementById('resetPasswordForm');
    const succ = document.getElementById('resetPasswordSuccess');
    if (form) form.style.display = '';
    if (succ) succ.classList.remove('show');
    const err = document.getElementById('rp-error');
    if (err) { err.textContent=''; err.classList.remove('show'); }
    const btn = document.querySelector('#resetPasswordForm .modal-btn');
    if (btn) { btn.textContent='تنظیم رمز عبور'; btn.disabled=false; }
    document.getElementById('rp-pass').value = '';
    document.getElementById('rp-pass-confirm').value = '';
    document.getElementById('resetPasswordOverlay').classList.add('open');
}
function closeModals()   {
    ['loginOverlay','signupOverlay','quickStartOverlay','forgotPasswordOverlay','resetPasswordOverlay','termsOverlay','aboutOverlay'].forEach(id=>{
        const el=document.getElementById(id); if(el) el.classList.remove('open');
    });
    qsReset();
}
function switchToSignup() { closeModals(); setTimeout(openSignup,80); }
function switchToLogin()  { closeModals(); setTimeout(openLogin,80); }
function closeAuthModal() { closeModals(); }
function switchAuthState(s) { if(s==='signup') switchToSignup(); else switchToLogin(); }

async function handleForgotPassword() {
    const email = document.getElementById('fp-email').value.trim();
    const err = document.getElementById('fp-error');
    const btn = document.querySelector('#forgotPasswordForm .modal-btn');
    err.classList.remove('show');
    if (!email) { err.textContent='لطفاً ایمیل خود را وارد کنید.'; err.classList.add('show'); return; }
    btn.textContent='در حال ارسال...'; btn.disabled=true;
    try {
        const { ok } = await corePost('/auth/forgot-password', { email });
        if (!ok) { err.textContent='خطا در ارسال درخواست.'; err.classList.add('show'); btn.textContent='ارسال لینک بازیابی'; btn.disabled=false; return; }
        document.getElementById('forgotPasswordForm').style.display='none';
        document.getElementById('forgotPasswordSuccess').classList.add('show');
    } catch(e) {
        err.textContent='خطا در اتصال.'; err.classList.add('show'); btn.textContent='ارسال لینک بازیابی'; btn.disabled=false;
    }
}

async function handleResetPassword() {
    const pass    = document.getElementById('rp-pass').value;
    const confirm = document.getElementById('rp-pass-confirm').value;
    const err = document.getElementById('rp-error');
    const btn = document.querySelector('#resetPasswordForm .modal-btn');
    err.classList.remove('show');
    if (!pass || !confirm)   { err.textContent='لطفاً همه فیلدها را پر کنید.'; err.classList.add('show'); return; }
    if (pass.length < 8)     { err.textContent='رمز عبور باید حداقل ۸ کاراکتر باشد.'; err.classList.add('show'); return; }
    if (pass !== confirm)    { err.textContent='رمز عبور و تکرار آن یکسان نیستند.'; err.classList.add('show'); return; }
    if (!resetPasswordToken) { err.textContent='لینک بازیابی نامعتبر است.'; err.classList.add('show'); return; }
    btn.textContent='در حال ثبت...'; btn.disabled=true;
    try {
        const {ok,data} = await corePost('/auth/reset-password', { token: resetPasswordToken, new_password: pass });
        if (!ok) { err.textContent=data.detail||'لینک بازیابی نامعتبر یا منقضی شده است.'; err.classList.add('show'); btn.textContent='تنظیم رمز عبور'; btn.disabled=false; return; }
        document.getElementById('resetPasswordForm').style.display='none';
        document.getElementById('resetPasswordSuccess').classList.add('show');

        setTimeout(() => {
            resetPasswordToken = null;
            window.history.replaceState({}, document.title, window.location.pathname);
            switchToLogin();
        }, 1400);
    } catch(e) { err.textContent='خطا در اتصال.'; err.classList.add('show'); btn.textContent='تنظیم رمز عبور'; btn.disabled=false; }
}

document.addEventListener('keydown',e=>{
    if(e.key!=='Enter') return;
    if(document.getElementById('loginOverlay').classList.contains('open'))          handleLogin();
    if(document.getElementById('signupOverlay').classList.contains('open'))         handleSignup();
    if(document.getElementById('forgotPasswordOverlay').classList.contains('open')) handleForgotPassword();
    if(document.getElementById('resetPasswordOverlay').classList.contains('open'))  handleResetPassword();
});

// ['loginOverlay','signupOverlay'].forEach(id=>{
//     const el=document.getElementById(id);
//     if(el) el.addEventListener('click',e=>{ if(e.target===el) closeModals(); });
// });

// ── LANDING JS (date converter, quick start pipeline) ──

// ── LOGO (embedded, theme-aware via CSS filter) ──
// logo embedded in hero

// ── DEEPT-CORE AUTH ──





// ── LOGIN ──


// ── SIGNUP ──



function openQuickStart() {
    qsReset();
    document.getElementById('quickStartOverlay').classList.add('open');
}

// ['loginOverlay','signupOverlay','quickStartOverlay'].forEach(id => {
//     const el = document.getElementById(id);
//     if (!el) return;
//     el.addEventListener('click', e => {
//         if (e.target === el) closeModals();
//     });
// });

// ── THEME ──
// (Theme restore + button label live in the single init block near
// toggleGlobalTheme() above. A duplicate block used to live here targeting
// getElementById('themeBtn') — since that id exists on two elements (the
// app header button and the landing header button), it silently overwrote
// the app header button's icon/text child spans with plain text, breaking
// the next toggle for anyone with a saved 'light' theme. Removed rather
// than fixed twice.)


// ── TOAST ──


// ── MODALS ──

// ── DATE CONVERTER ──
// Jalali -> Gregorian, using the 33-year "breaks" algorithm of jalaali-js
// (MIT, github.com/jalaali/jalaali-js). The simple arithmetic formula that
// used to live here drifted by ONE DAY in many years (e.g. 1302-1375,
// 1478-1499): 15 Shahrivar 1375 came out as 1996-09-06 instead of the real
// 1996-09-05 -- a wrong birth date in an official translation. pages.js
// carries the same implementation; tests/seo-pages.test.cjs checks both.
const _JAL_BREAKS=[-61,9,38,199,426,686,756,818,1111,1181,1210,1635,2060,2097,2192,2262,2324,2394,2456,3178];
function _jdiv(a,b){return ~~(a/b);}
function _jmod(a,b){return a-~~(a/b)*b;}
function _jalCal(jy){
    let leapJ=-14,jp=_JAL_BREAKS[0],jump=0;
    for(let i=1;i<_JAL_BREAKS.length;i++){const jm=_JAL_BREAKS[i];jump=jm-jp;if(jy<jm)break;leapJ+=_jdiv(jump,33)*8+_jdiv(_jmod(jump,33),4);jp=jm;}
    let n=jy-jp;leapJ+=_jdiv(n,33)*8+_jdiv(_jmod(n,33)+3,4);
    if(_jmod(jump,33)===4&&jump-n===4)leapJ++;
    const gy=jy+621,leapG=_jdiv(gy,4)-_jdiv((_jdiv(gy,100)+1)*3,4)-150;
    return{gy,march:20+leapJ-leapG};
}
function _g2d(gy,gm,gd){let d=_jdiv((gy+_jdiv(gm-8,6)+100100)*1461,4)+_jdiv(153*_jmod(gm+9,12)+2,5)+gd-34840408;return d-_jdiv(_jdiv(gy+100100+_jdiv(gm-8,6),100)*3,4)+752;}
function _d2g(jdn){let j=4*jdn+139361631;j+=_jdiv(_jdiv(4*jdn+183187720,146097)*3,4)*4-3908;const i=_jdiv(_jmod(j,1461),4)*5+308;const gd=_jdiv(_jmod(i,153),5)+1,gm=_jmod(_jdiv(i,153),12)+1;return{gy:_jdiv(j,1461)-100100+_jdiv(8-gm,6),gm,gd};}
function j2g(jy,jm,jd){
    const r=_jalCal(jy);
    return _d2g(_g2d(r.gy,3,r.march)+(jm-1)*31-_jdiv(jm,7)*(jm-7)+jd-1);
}
/* ============ SECTION: DATE TOOL + QUICK-START PIPELINE ============
   Persian->Gregorian converter (j2g) + no-signup quick-start modal. ============ */
// prefix lets more than one copy of this tool live on the page at once
// (the landing page's own "t-" ids, plus صفحه نخست's "h-" ids) without id
// collisions -- defaults to 't' so the landing page's existing
// onclick="convertDate()" keeps working unchanged.
function convertDate(prefix='t'){
    const day=parseInt(document.getElementById(`${prefix}-day`).value);
    const mon=parseInt(document.getElementById(`${prefix}-month`).value);
    const yr=parseInt(document.getElementById(`${prefix}-year`).value);
    const errEl=document.getElementById(`${prefix}-error`);
    const resEl=document.getElementById(`${prefix}-result`);
    errEl.classList.remove('show');resEl.classList.remove('show');
    if(!day||!mon||!yr){errEl.textContent='همه موارد را وارد کنید.';errEl.classList.add('show');return;}
    if(yr<1200||yr>1500){errEl.textContent='سال شمسی معتبر وارد کنید (مثلاً ۱۳۸۰).';errEl.classList.add('show');return;}
    if(day<1||day>31){errEl.textContent='روز معتبر وارد کنید.';errEl.classList.add('show');return;}
    try{
        const{gy,gm,gd}=j2g(yr,mon,day);
        const obj=new Date(gy,gm-1,gd);
        const p=n=>String(n).padStart(2,'0');
        document.getElementById(`${prefix}-main`).textContent=`${gy} / ${p(gm)} / ${p(gd)}`;
        document.getElementById(`${prefix}-f1`).textContent=`${gy}-${p(gm)}-${p(gd)}`;
        document.getElementById(`${prefix}-f2`).textContent=`${p(gd)}/${p(gm)}/${gy}`;
        document.getElementById(`${prefix}-f3`).textContent=`${p(gm)}/${p(gd)}/${gy}`;
        document.getElementById(`${prefix}-f4`).textContent=new Intl.DateTimeFormat('en-US',{month:'long',day:'numeric',year:'numeric'}).format(obj);
        resEl.classList.add('show');
    }catch(e){errEl.textContent='خطا در تبدیل.';errEl.classList.add('show');}
}
function copyFmt(id){
    const el = document.getElementById(id);
    if (!el) return;
    // Get text from the .fmt-value span if inside a button, or directly
    const valEl = el.querySelector('.fmt-value') || el;
    const v = valEl.textContent.trim();
    if (!v) return;

    function onCopied() {
        const tip = document.getElementById('cp-' + id);
        if (tip) { tip.classList.add('show'); setTimeout(()=>tip.classList.remove('show'), 1400); }
        showToast('کپی شد: ' + v);
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(v).then(onCopied).catch(() => fallbackCopyText(v, onCopied));
    } else {
        fallbackCopyText(v, onCopied);
    }
}

function fallbackCopyText(text, onSuccess) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand('copy');
        onSuccess();
    } catch (e) {
        showToast('کپی خودکار پشتیبانی نمی‌شود. لطفاً دستی کپی کنید.');
    }
    document.body.removeChild(ta);
}

// ── QUICK START PIPELINE ──
const QS = { mode:null, passFile:null, docFile:null, sessionId:null, blob:null };
const QS_BACKEND = 'https://police.deept.ir';

function qsReset() {
    Object.assign(QS, {mode:null,passFile:null,docFile:null,sessionId:null,blob:null});
    qsGoToPanel(1);
    ['qsModeUpload','qsModeManual','qsModeSkip'].forEach(id=>document.getElementById(id).classList.remove('selected'));
    document.getElementById('qsUploadZone').style.display='none';
    document.getElementById('qsManualZone').style.display='none';
    document.getElementById('qsPassFileName').style.display='none';
    document.getElementById('qsPassFileName').textContent='';
    document.getElementById('qsDocFileName').style.display='none';
    document.getElementById('qsDocFileName').textContent='';
    ['qsFirst','qsLast','qsFather','qsDob'].forEach(id=>document.getElementById(id).value='');
    document.getElementById('qsPassFile').value='';
    document.getElementById('qsDocFile').value='';
    document.getElementById('qsDocType').value='police-certificate';
    document.getElementById('qsNext1').disabled=true;
    document.getElementById('qsNext2').disabled=true;
    document.getElementById('qsProcessing').classList.remove('show');
}

function qsGoToPanel(n) {
    [1,2,3].forEach(i => {
        document.getElementById('qsPanel'+i).classList.toggle('active', i===n);
        const dot=document.getElementById('qd'+i);
        dot.classList.toggle('done', i<n);
        dot.classList.toggle('active', i===n);
        if(i<n) dot.textContent='✓';
        else dot.textContent=String(i);
    });
    [1,2].forEach(i => document.getElementById('ql'+i).classList.toggle('done', i<n));
}

function qsSelectMode(mode) {
    QS.mode=mode;
    ['Upload','Manual','Skip'].forEach(m=>
        document.getElementById('qsMode'+m).classList.toggle('selected', m.toLowerCase()===mode)
    );
    document.getElementById('qsUploadZone').style.display = mode==='upload'?'block':'none';
    document.getElementById('qsManualZone').style.display = mode==='manual'?'block':'none';
    document.getElementById('qsNext1').disabled = (mode==='upload' && !QS.passFile);
    if (mode==='skip'||mode==='manual') document.getElementById('qsNext1').disabled=false;
}

function qsHandlePassport(file) {
    if (!file) return;
    QS.passFile=file;
    const el=document.getElementById('qsPassFileName');
    el.textContent='📎 '+file.name; el.style.display='block';
    if (QS.mode==='upload') document.getElementById('qsNext1').disabled=false;
}
function qsHandleDoc(file) {
    if (!file) return;
    if (!isPdfFile(file)) {
        showToast('⚠️ فقط فایل PDF پذیرفته می‌شود. لطفاً سند را به‌صورت PDF بارگذاری کنید.');
        document.getElementById('qsDocFile').value = '';
        return;
    }
    QS.docFile=file;
    const el=document.getElementById('qsDocFileName');
    el.textContent='📄 '+file.name; el.style.display='block';
    document.getElementById('qsNext2').disabled=false;
}

// Drag-drop passport
const qsPassDropEl = document.getElementById('qsPassDrop');
if (qsPassDropEl) {
    ['dragover','dragleave','drop'].forEach(evt => {
        qsPassDropEl.addEventListener(evt, e => {
            e.preventDefault();
            qsPassDropEl.classList.toggle('over', evt==='dragover');
            if (evt==='drop' && e.dataTransfer.files.length) qsHandlePassport(e.dataTransfer.files[0]);
        });
    });
}
// Drag-drop document
const qsDocDropEl = document.getElementById('qsDocDrop');
if (qsDocDropEl) {
    ['dragover','dragleave','drop'].forEach(evt => {
        qsDocDropEl.addEventListener(evt, e => {
            e.preventDefault();
            qsDocDropEl.classList.toggle('over', evt==='dragover');
            if (evt==='drop' && e.dataTransfer.files.length) qsHandleDoc(e.dataTransfer.files[0]);
        });
    });
}

async function qsRunTranslation() {
    if (!QS.docFile) return;
    const btn=document.getElementById('qsNext2');
    btn.disabled=true; btn.textContent='در حال پردازش...';
    document.getElementById('qsProcessing').classList.add('show');
    try {
        // 1. Confirm identity session
        let identity = { first_name:'', last_name:'', father_name:'', date_of_birth:'' };
        if (QS.mode==='upload' && QS.passFile) {
            const pfd=new FormData(); pfd.append('file', QS.passFile);
            const pRes=await fetch(`${QS_BACKEND}/passport/extract`,{method:'POST',body:pfd});
            if (pRes.ok) Object.assign(identity, await pRes.json());
        } else if (QS.mode==='manual') {
            identity = {
                first_name:    document.getElementById('qsFirst').value.trim().toUpperCase(),
                last_name:     document.getElementById('qsLast').value.trim().toUpperCase(),
                father_name:   document.getElementById('qsFather').value.trim().toUpperCase(),
                date_of_birth: document.getElementById('qsDob').value.trim()
            };
        }
        const cRes=await fetch(`${QS_BACKEND}/passport/confirm`,{
            method:'POST', headers:{'Content-Type':'application/json'},
            body: JSON.stringify(identity)
        });
        const { session_id } = await cRes.json();
        QS.sessionId = session_id;

        // 2. Translate
        const docType=document.getElementById('qsDocType').value;
        const fd=new FormData();
        fd.append('document_file', QS.docFile);
        fd.append('session_id', session_id);
        const tRes=await fetch(`${QS_BACKEND}/api/translate/${docType}`,{method:'POST',body:fd});
        if (!tRes.ok) { throw new Error('translation_failed'); }
        QS.blob = await tRes.blob();

        document.getElementById('qsProcessing').classList.remove('show');
        qsGoToPanel(3);
    } catch(err) {
        document.getElementById('qsProcessing').classList.remove('show');
        btn.disabled=false; btn.textContent='ترجمه و پرداخت ←';
        toast('❌ خطا در پردازش سند. لطفاً دوباره تلاش کنید.');
    }
}

function qsSimulatePayment() {
    if (!QS.blob) { toast('خطا — فایل یافت نشد.'); return; }
    const url=URL.createObjectURL(QS.blob);
    const a=document.createElement('a'); a.href=url; a.download='DeepT_Translation.docx';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast('✅ پرداخت موفق — فایل دانلود شد');
    setTimeout(closeModals, 2000);
}


// ── VIEW CONTROLLER ──
/* ============ SECTION: ADMIN PANEL (users + CRM) ============
   Admin wallet topup/deduct/toggle/delete + CRM reports. ============ */
function showDashboardView() {
    const lp=document.getElementById('landingPage');
    if(lp) lp.style.display='none';
    openHomePanels();
}

function showAdminDashboard() {
    closeHrDialogs();
    const lp = document.getElementById('landingPage');
    if (lp) lp.style.display = 'none';
    const hb = document.querySelector('.header-bar');
    if (hb) hb.classList.remove('hidden');
    document.getElementById('workspaceDashboard').classList.add('hidden');
    document.getElementById('clientsWorkspace').classList.add('hidden');
    document.getElementById('clientProfilePage').classList.add('hidden');
    document.getElementById('workSchedulePage').classList.add('hidden');
    document.getElementById('settingsPage').classList.add('hidden');
    document.getElementById('accountSettingsPage').classList.add('hidden');
    document.getElementById('docSamplesPage').classList.add('hidden');
    document.getElementById('myPriceListPage').classList.add('hidden');
    document.getElementById('homePanelsPage').classList.add('hidden');
    document.getElementById('dateConverterPage').classList.add('hidden');
    document.getElementById('hrPage').classList.add('hidden');
    document.getElementById('adminDashboard').classList.remove('hidden');
    switchAdminTab('users');
    loadAdminUsers();
    loadAdminAnnouncementStatus();
    // Without its own URL, a reload had nowhere to route back to and fell
    // through to the landing page instead -- navigateTo is a no-op if the
    // address bar already says /admin (e.g. when applyRouteForPath itself
    // calls this on a reload), so this is safe to call unconditionally.
    navigateTo('/admin');
}

function adminLogout() {
    closeHrDialogs();
    currentUserSession = null;

    localStorage.removeItem('deept_mock_user');
    localStorage.removeItem('deept_token');
    localStorage.removeItem('deept_user_id');
    localStorage.removeItem('deept_user_name');
    localStorage.removeItem('deept_user_email');
    localStorage.removeItem('deept_is_admin');
    localStorage.removeItem('deept_account_type');
    localStorage.removeItem('deept_office_name');
    localStorage.removeItem('deept_contact_info');

    document.getElementById('adminDashboard')?.classList.add('hidden');

    location.reload();
}

var adminUsersCache = [];

function renderAdminUsersRows(users) {
    const tbody = document.getElementById('adminUsersRowsBlock');
    if (!users.length) {
        tbody.innerHTML = `<tr><td colspan="9" class="text-center py-8 text-sm" style="color:var(--text-muted);">کاربری یافت نشد.</td></tr>`;
        return;
    }
    tbody.innerHTML = users.map(u => `
        <tr style="border-bottom:1px solid var(--divider);${(u.email_verified === false || u.is_active === false) ? 'opacity:0.5;' : ''}">
                        <td class="py-3 px-3 en" style="color:var(--text-main);">${escapeHtml(u.email)}</td>
            <td class="py-3 px-3" style="color:var(--text-main);">${escapeHtml(u.full_name)}</td>
            <td class="py-3 px-3" style="color:var(--text-muted);">${u.account_type === 'office' ? 'دارالترجمه' : 'حقیقی'}</td>
            <td class="py-3 px-3 en" style="color:var(--text-muted);">${(u.created_at || '').slice(0, 10)} ${(u.created_at || '').slice(11, 16)}</td>
            <td class="py-3 px-3 font-mono font-bold text-base" style="color:var(--accent);">${u.balance_toman.toLocaleString()}</td>
            <td class="py-3 px-3">
                <div class="flex items-center gap-1.5">
                    <input type="number" id="topup-${u.user_id}" placeholder="مبلغ" class="auth-input text-sm w-28 py-2">
                    <button onclick="adminTopup('${u.user_id}')" class="text-sm font-bold px-3 py-2 rounded-lg" style="background:var(--accent);color:var(--btn-text-on-accent);">شارژ</button>
                </div>
            </td>
            <td class="py-3 px-3">
                <div class="flex items-center gap-1.5">
                    <input type="number" id="deduct-${u.user_id}" placeholder="مبلغ" class="auth-input text-sm w-28 py-2">
                    <button onclick="adminDeduct('${u.user_id}')" class="text-sm font-bold px-3 py-2 rounded-lg" style="background:#f87171;color:#fff;">کسر</button>
                </div>
            </td>
            <td class="py-3 px-3">
                    <div class="flex flex-col items-start gap-1.5">
                        <button onclick="adminToggleActive('${u.user_id}', ${u.email_verified === false || u.is_active === false})" class="text-sm font-bold px-3 py-2 rounded-lg" style="background:${(u.email_verified === false || u.is_active === false) ? '#4ade80' : '#f87171'};color:#fff;">
                            ${(u.email_verified === false || u.is_active === false) ? 'فعال‌سازی' : 'غیرفعال‌سازی'}
                        </button>
                        <button onclick="adminDeleteUser('${u.user_id}', '${(u.email||'').replace(/'/g,"")}')" class="text-sm font-bold px-3 py-2 rounded-lg" style="background:#7f1d1d;color:#fff;">
                            حذف دائمی
                        </button>
                    </div>
                </td>
            <td class="py-3 px-3">
                <button onclick="adminViewUserJobs('${u.user_id}', '${(u.email||'').replace(/'/g,"")}')" class="text-sm font-bold px-3 py-2 rounded-lg" style="background:var(--bg-main);color:var(--text-main);border:1px solid var(--border-subtle);">مشاهده</button>
            </td>
            <td class="py-3 px-3">
                <button onclick="adminViewUserClients('${u.user_id}', '${(u.email||'').replace(/'/g,"")}')" class="text-sm font-bold px-3 py-2 rounded-lg" style="background:var(--bg-main);color:var(--text-main);border:1px solid var(--border-subtle);">مشاهده</button>
            </td>
        </tr>
    `).join('');
}

function filterAdminUsers() {
    const query = (document.getElementById('adminUserSearchInput').value || '').trim().toLowerCase();
    const filtered = query
        ? adminUsersCache.filter(u => (u.email || '').toLowerCase().includes(query))
        : adminUsersCache;
    renderAdminUsersRows(filtered);
}

async function loadAdminUsers() {
    const token = localStorage.getItem('deept_token');
    const tbody = document.getElementById('adminUsersRowsBlock');
    try {
        const res = await fetch(`${CORE}/wallet/admin/users`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) {
            tbody.innerHTML = `<tr><td colspan="9" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در دریافت لیست کاربران.</td></tr>`;
            return;
        }
        adminUsersCache = await res.json();
        const searchInput = document.getElementById('adminUserSearchInput');
        if (searchInput) searchInput.value = '';
        renderAdminUsersRows(adminUsersCache);
        renderPendingBonusRequests(adminUsersCache);
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="9" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در اتصال.</td></tr>`;
    }
}

// ── CRM-section usage tab (پنل مدیریت → "استفاده از CRM") ────────────────
// A dedicated tab instead of stacking badges inside the main users table --
// same per-user counts GET /wallet/admin/users already returns
// (client_count/work_order_count/invoice_count/attendance_count/
// price_list_count), just laid out as one plain numeric column per CRM
// section so it reads as an ordinary data table instead of clutter.
function _crmUsageCountCell(count) {
    const used = count > 0;
    return `<td class="py-3 px-3 text-center font-mono font-bold" style="color:${used ? 'var(--accent)' : 'var(--text-muted)'};">${count}</td>`;
}

function renderAdminCrmUsageRows(users) {
    const tbody = document.getElementById('adminCrmUsageRowsBlock');
    if (!tbody) return;
    if (!users.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center py-8 text-sm" style="color:var(--text-muted);">کاربری یافت نشد.</td></tr>`;
        return;
    }
    tbody.innerHTML = users.map(u => `
        <tr style="border-bottom:1px solid var(--divider);">
            <td class="py-3 px-3 en" style="color:var(--text-main);">${escapeHtml(u.email)}</td>
            <td class="py-3 px-3" style="color:var(--text-main);">${escapeHtml(u.full_name)}</td>
            ${_crmUsageCountCell(u.client_count || 0)}
            ${_crmUsageCountCell(u.work_order_count || 0)}
            ${_crmUsageCountCell(u.invoice_count || 0)}
            ${_crmUsageCountCell(u.attendance_count || 0)}
            ${_crmUsageCountCell(u.price_list_count || 0)}
        </tr>
    `).join('');
}

// adminUsersCache is already populated by loadAdminUsers() on dashboard
// open (it runs before any tab switch) -- reuse it instead of a second
// fetch, and only hit the network if it's somehow still empty (e.g. the
// first load failed).
async function loadAdminCrmUsageTab() {
    if (!adminUsersCache.length) {
        await loadAdminUsers();
    }
    renderAdminCrmUsageRows(adminUsersCache);
}

// ── Office-signup bonus review (پنل مدیریت) ─────────────────────────────────
// Lists accounts _maybe_grant_office_bonus (auth.py) held instead of
// auto-crediting -- their signup_ip or normalized email matched an
// account that already got the OFFICE_SIGNUP_BONUS_TOMAN bonus. Never
// auto-blocked server-side; this is where a human decides.
function renderPendingBonusRequests(users) {
    const panel = document.getElementById('adminPendingBonusPanel');
    const rows = document.getElementById('adminPendingBonusRows');
    const pending = users.filter(u => u.office_bonus_status === 'held_for_review');
    if (!pending.length) { panel.classList.add('hidden'); return; }

    panel.classList.remove('hidden');
    rows.innerHTML = pending.map(u => `
        <div class="flex items-center justify-between gap-3 flex-wrap text-sm py-2" style="border-bottom:1px solid var(--divider);">
            <div class="min-w-0">
                <span class="font-bold en" dir="ltr" style="color:var(--text-main);">${escapeHtml(u.email)}</span>
                <span style="color:var(--text-muted);"> — ${escapeHtml(u.full_name || '')}</span>
                <span class="text-xs en block" dir="ltr" style="color:var(--text-muted);">IP: ${escapeHtml(u.signup_ip || 'نامشخص')}</span>
            </div>
            <div class="flex gap-2 shrink-0">
                <button type="button" onclick="approveOfficeBonus('${u.user_id}')" class="text-xs font-bold px-3 py-1.5 rounded-lg" style="background:var(--accent);color:var(--btn-text-on-accent);">تایید اعتبار</button>
                <button type="button" onclick="denyOfficeBonus('${u.user_id}')" class="text-xs font-bold px-3 py-1.5 rounded-lg" style="background:var(--bg-main);color:var(--text-main);border:1px solid var(--border-subtle);">رد</button>
            </div>
        </div>
    `).join('');
}

async function approveOfficeBonus(userId) {
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/auth/admin/office-bonus/${userId}/approve`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail || 'خطای سرور'); }
        showToast('✅ اعتبار دفتر تایید و به کیف پول کاربر اضافه شد.');
        loadAdminUsers();
    } catch (e) {
        showToast(`❌ ${e.message || 'تایید اعتبار ناموفق بود.'}`);
    }
}

async function denyOfficeBonus(userId) {
    if (!confirm('درخواست اعتبار دفتر این کاربر رد شود؟')) return;
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/auth/admin/office-bonus/${userId}/deny`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail || 'خطای سرور'); }
        showToast('اعتبار دفتر رد شد.');
        loadAdminUsers();
    } catch (e) {
        showToast(`❌ ${e.message || 'رد درخواست ناموفق بود.'}`);
    }
}

// ── System announcement publisher (پنل مدیریت) ──────────────────────────────
async function loadAdminAnnouncementStatus() {
    const token = localStorage.getItem('deept_token');
    const statusEl = document.getElementById('adminAnnouncementStatus');
    try {
        const res = await fetch(`${CORE}/announcements/active`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) { statusEl.textContent = 'خطا در دریافت وضعیت.'; return; }
        const data = await res.json();
        if (data.active) {
            statusEl.textContent = `فعال: «${data.message}»`;
            statusEl.style.color = 'var(--accent)';
        } else {
            statusEl.textContent = 'غیرفعال — اعلانی منتشر نشده است.';
            statusEl.style.color = 'var(--text-muted)';
        }
    } catch (e) {
        statusEl.textContent = 'خطا در اتصال.';
    }
}

async function publishSystemAnnouncement() {
    const token = localStorage.getItem('deept_token');
    const input = document.getElementById('adminAnnouncementInput');
    const message = input.value.trim();
    if (!message) { showToast('متن اعلان نمی‌تواند خالی باشد.'); return; }
    try {
        const res = await fetch(`${CORE}/announcements`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ message })
        });
        if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail || 'خطای سرور'); }
        input.value = '';
        showToast('✅ اعلان منتشر شد.');
        await loadAdminAnnouncementStatus();
    } catch (e) {
        showToast(`❌ ${e.message || 'انتشار اعلان ناموفق بود.'}`);
    }
}

async function clearSystemAnnouncement() {
    if (!confirm('اعلان فعال پاک شود؟')) return;
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/announcements/active`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) throw new Error();
        showToast('✅ اعلان پاک شد.');
        await loadAdminAnnouncementStatus();
    } catch (e) {
        showToast('❌ پاک کردن اعلان ناموفق بود.');
    }
}
async function adminDeduct(userId) {
    const token = localStorage.getItem('deept_token');
    const input = document.getElementById(`deduct-${userId}`);
    const amount = parseInt(input.value, 10);
    if (!amount || amount <= 0) { showToast('مبلغ نامعتبر است.'); return; }
    if (!confirm(`کسر ${amount.toLocaleString()} تومان از این کاربر؟`)) return;
    try {
        const res = await fetch(`${CORE}/wallet/admin/deduct`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ user_id: userId, amount_toman: amount, document_type: 'manual-admin-adjustment', description: 'کسر دستی توسط ادمین' })
        });
        const data = await res.json();
        if (!res.ok) { showToast(data.detail || 'خطا در کسر اعتبار.'); return; }
        showToast(`کسر موفق. موجودی جدید: ${data.balance_toman.toLocaleString()} تومان`);
        input.value = '';
        loadAdminUsers();
    } catch (e) {
        showToast('خطا در اتصال.');
    }
}

async function adminToggleActive(userId, makeActive) {
    const token = localStorage.getItem('deept_token');
    const actionLabel = makeActive ? 'فعال‌سازی' : 'غیرفعال‌سازی';
    if (!confirm(`${actionLabel} این حساب؟`)) return;
    try {
        const res = await fetch(`${CORE}/wallet/admin/toggle-active`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ user_id: userId, is_active: makeActive })
        });
        const data = await res.json();
        if (!res.ok) { showToast(data.detail || 'خطا.'); return; }
        showToast(`✅ ${actionLabel} انجام شد.`);
        loadAdminUsers();
    } catch (e) {
        showToast('خطا در اتصال.');
    }
}

async function adminDeleteUser(userId, userEmail) {
    const typed = prompt(`این عملیات غیرقابل بازگشت است و تمام اطلاعات این کاربر (پروژه‌ها، تراکنش‌ها، کیف پول) را برای همیشه حذف می‌کند.\n\nبرای تایید، ایمیل کاربر را دقیقاً تایپ کنید:\n${userEmail}`);
    if (typed !== userEmail) {
        if (typed !== null) showToast('ایمیل واردشده مطابقت ندارد. عملیات لغو شد.');
        return;
    }
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/wallet/admin/users/${userId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (!res.ok) { showToast(data.detail || 'خطا در حذف حساب.'); return; }
        showToast('✅ حساب کاربر برای همیشه حذف شد.');
        loadAdminUsers();
    } catch (e) {
        showToast('خطا در اتصال.');
    }
}

async function adminTopup(userId) {
    const token = localStorage.getItem('deept_token');
    const input = document.getElementById(`topup-${userId}`);
    const amount = parseInt(input.value, 10);
    if (!amount || amount <= 0) { showToast('مبلغ نامعتبر است.'); return; }
    try {
        const res = await fetch(`${CORE}/wallet/topup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ user_id: userId, amount_toman: amount })
        });
        const data = await res.json();
        if (!res.ok) { showToast(data.detail || 'خطا در شارژ.'); return; }
        showToast(`شارژ موفق. موجودی جدید: ${data.balance_toman.toLocaleString()} تومان`);
        input.value = '';
        loadAdminUsers();
    } catch (e) {
        showToast('خطا در اتصال.');
    }
}

async function adminViewUserJobs(userId, email) {
    const token = localStorage.getItem('deept_token');
    const panel = document.getElementById('adminUserJobsPanel');
    const tbody = document.getElementById('adminUserJobsRowsBlock');
    document.getElementById('adminUserJobsTitle').textContent = `پروژه‌های ${email}`;
    panel.classList.remove('hidden');
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">در حال بارگذاری...</td></tr>`;
    try {
        const res = await fetch(`${CORE}/jobs?user_id=${userId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) {
            tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در دریافت پروژه‌ها.</td></tr>`;
            return;
        }
        const jobs = await res.json();
        if (!jobs.length) {
            tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">این کاربر پروژه‌ای ندارد.</td></tr>`;
            return;
        }
        const typeLabel = (t) => DOCUMENT_REGISTRY[t]?.label || t;
        const statusLabel = (s) => ({queued:'در صف', processing:'در حال پردازش', completed:'تکمیل شده', failed:'ناموفق'}[s] || s);
        // Not every document type tracks api_cost_usd yet, and a job
        // predating that field has none -- shown as "—" rather than $0.00.
        const costCell = (j) => j.api_cost_usd != null
            ? `$${Number(j.api_cost_usd).toFixed(4)}`
            : '<span style="color:var(--text-muted);">—</span>';
        tbody.innerHTML = jobs.map(j => `
            <tr style="border-bottom:1px solid var(--divider);">
                <td class="py-2 px-2" style="color:var(--text-main);">${typeLabel(j.document_type)}</td>
                <td class="py-2 px-2" style="color:var(--text-muted);">${statusLabel(j.status)}</td>
                <td class="py-2 px-2 font-mono" style="color:var(--text-main);">${(j.price_toman||0).toLocaleString()}</td>
                <td class="py-2 px-2 en font-mono" style="color:var(--text-main);">${costCell(j)}</td>
                                <td class="py-2 px-2 en" style="color:var(--text-muted);">${escapeHtml(j.original_filename)}</td>
                <td class="py-2 px-2 en" style="color:var(--text-muted);">${(j.created_at||'').slice(0,10)}</td>
            </tr>
        `).join('');
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در اتصال.</td></tr>`;
    }
}

async function adminViewUserClients(userId, email) {
    const token = localStorage.getItem('deept_token');
    const panel = document.getElementById('adminUserClientsPanel');
    const tbody = document.getElementById('adminUserClientsRowsBlock');
    document.getElementById('adminUserClientsTitle').textContent = `مشتریان ${email}`;
    panel.classList.remove('hidden');
    tbody.innerHTML = `<tr><td colspan="4" class="text-center py-8 text-sm" style="color:var(--text-muted);">در حال بارگذاری...</td></tr>`;
    try {
        const res = await fetch(`${CORE}/clients?user_id=${userId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) {
            tbody.innerHTML = `<tr><td colspan="4" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در دریافت مشتریان.</td></tr>`;
            return;
        }
        const clients = await res.json();
        if (!clients.length) {
            tbody.innerHTML = `<tr><td colspan="4" class="text-center py-8 text-sm" style="color:var(--text-muted);">این کاربر مشتری‌ای ندارد.</td></tr>`;
            return;
        }
        const faName = (c) => `${c.first_name_fa || ''} ${c.last_name_fa || ''}`.trim();
        const enName = (c) => `${c.first_name || ''} ${c.last_name || ''}`.trim();
        const displayName = (c) => faName(c) || enName(c) || '—';
        tbody.innerHTML = clients.map(c => `
            <tr style="border-bottom:1px solid var(--divider);">
                <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(displayName(c))}</td>
                <td class="py-2 px-2 en" style="color:var(--text-muted);">${escapeHtml(c.national_id) || '—'}</td>
                <td class="py-2 px-2 en" style="color:var(--text-muted);">${escapeHtml(c.phone) || '—'}</td>
                <td class="py-2 px-2 en" style="color:var(--text-muted);">${(c.created_at||'').slice(0,10)}</td>
            </tr>
        `).join('');
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در اتصال.</td></tr>`;
    }
}

// ── CRM PANEL LOGIC ──
var adminCrmJobsCache = [];
var adminCrmUsersCache = [];

/* ============ SECTION: ADMIN CRM REPORTS ============
   Time-frame selector, doc-type stats, filters, jobs table. ============ */
function switchAdminTab(tab) {
    const usersPanel = document.getElementById('adminUsersPanel');
    const crmPanel = document.getElementById('adminCrmPanel');
    const failedPanel = document.getElementById('adminFailedDocsPanel');
    const crmUsagePanel = document.getElementById('adminCrmUsagePanel');
    const tabUsersBtn = document.getElementById('adminTabUsers');
    const tabCrmBtn = document.getElementById('adminTabCrm');
    const tabFailedBtn = document.getElementById('adminTabFailed');
    const tabCrmUsageBtn = document.getElementById('adminTabCrmUsage');

    const jobsPanel = document.getElementById('adminUserJobsPanel');
    if (jobsPanel) jobsPanel.classList.add('hidden');
    const clientsPanel = document.getElementById('adminUserClientsPanel');
    if (clientsPanel) clientsPanel.classList.add('hidden');

    const tabs = [
        ['users', usersPanel, tabUsersBtn],
        ['crm', crmPanel, tabCrmBtn],
        ['failed', failedPanel, tabFailedBtn],
        ['crm-usage', crmUsagePanel, tabCrmUsageBtn],
    ];

    for (const [key, panel, btn] of tabs) {
        const active = (tab === key);
        if (panel) panel.classList.toggle('hidden', !active);
        if (btn) {
            if (active) {
                btn.classList.add('border-b-2');
                btn.style.borderColor = 'var(--accent)';
                btn.style.color = 'var(--accent)';
                btn.classList.remove('border-transparent');
            } else {
                btn.classList.remove('border-b-2');
                btn.style.borderColor = 'transparent';
                btn.style.color = 'var(--text-muted)';
            }
        }
    }

    if (tab === 'crm') {
        loadAdminCrmData();
    } else if (tab === 'failed') {
        loadAdminFailedDocs();
    } else if (tab === 'crm-usage') {
        loadAdminCrmUsageTab();
    }
}

let adminFailedDocsCache = [];
// False until the first successful fetch -- an empty starting cache would
// otherwise make every pre-existing backlog item look "newly pending" and
// set off the alarm on login, instead of only for a genuinely new event.
let _adminFailedDocsLoadedOnce = false;
// job_id -> ms timestamp this job was last alerted on. Covers both "ring
// again if still unaddressed" (checked every poll, re-alerted once
// ADMIN_ALERT_REPEAT_MS has passed since the last ring) and cleanup (an
// id drops out once the job leaves pending_support/support_retry_failed,
// so a backlog can never grow unbounded and a job that comes back later
// starts its repeat timer fresh rather than reusing a stale one).
const _adminFailedDocsAlertedAt = new Map();
const ADMIN_ALERT_REPEAT_MS = 2 * 60 * 1000;

async function loadAdminFailedDocs(silent = false) {
    const token = localStorage.getItem('deept_token');
    const tbody = document.getElementById('adminFailedDocsRowsBlock');
    // Silent refresh (used while a retranslate is running) must not flash the
    // loading placeholder or re-render unchanged rows -- same quiet behavior as
    // the normal dashboard's periodic poll.
    if (tbody && !silent) tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">در حال بارگذاری...</td></tr>`;
    try {
        const res = await fetch(`${CORE}/jobs/admin/failed`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) throw new Error('failed_load');
        const fresh = await res.json();
        const changed = JSON.stringify(fresh) !== JSON.stringify(adminFailedDocsCache);
        const pending = fresh.filter(j => j.status === 'pending_support' || j.status === 'support_retry_failed');
        const pendingIds = new Set(pending.map(j => j.id));
        // Ring now if: this job is brand new to the pending set (never
        // alerted before), or it's still sitting there unaddressed
        // ADMIN_ALERT_REPEAT_MS after the last time we rang for it --
        // "if no action is taken, repeat the notification 2 minutes
        // later," and again after that, for as long as it stays
        // unaddressed. _adminFailedDocsLoadedOnce still suppresses only
        // the very first ring (an existing backlog on login gets its
        // first reminder after the full repeat interval, not instantly).
        const now = Date.now();
        let shouldRing = false;
        pending.forEach(j => {
            const lastAlertedAt = _adminFailedDocsAlertedAt.get(j.id);
            if (lastAlertedAt === undefined || now - lastAlertedAt >= ADMIN_ALERT_REPEAT_MS) {
                if (_adminFailedDocsLoadedOnce) shouldRing = true;
                _adminFailedDocsAlertedAt.set(j.id, now);
            }
        });
        // A job that got resolved (support uploaded a translation, or it
        // was deleted) drops its timer -- if it ever comes back it starts
        // a fresh repeat cycle instead of reusing a stale timestamp.
        for (const id of [..._adminFailedDocsAlertedAt.keys()]) {
            if (!pendingIds.has(id)) _adminFailedDocsAlertedAt.delete(id);
        }
        adminFailedDocsCache = fresh;
        if (!silent || changed) renderAdminFailedDocs(adminFailedDocsCache);
        if (shouldRing) playAdminFailedJobAlarm();
        _adminFailedDocsLoadedOnce = true;
    } catch (e) {
        if (tbody && !silent) tbody.innerHTML = `<tr><td colspan="5" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در بارگذاری اسناد ناموفق.</td></tr>`;
        if (!silent) showToast('خطا در بارگذاری اسناد ناموفق');
    }
}

// Upload-file icon (default) and a spinning version used while the picker is
// open / the file is uploading.
const _UPLOAD_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3"/><path d="M7 8l5-5 5 5"/><path d="M4 15v3a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-3"/></svg>`;
const _UPLOAD_SPINNER = `<svg class="animate-spin" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" stroke-opacity="0.25"/><path d="M21 12a9 9 0 0 0-9-9"/></svg>`;
const _DOWNLOAD_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 21h14"/></svg>`;

function renderAdminFailedDocs(jobs) {
    const tbody = document.getElementById('adminFailedDocsRowsBlock');
    if (!tbody) return;
    if (!jobs.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-sm" style="color:var(--text-muted);">سند ناموفقی وجود ندارد.</td></tr>`;
        return;
    }
    const typeLabel = (t) => DOCUMENT_REGISTRY[t]?.label || escapeHtml(t);
    tbody.innerHTML = jobs.map(j => {
        const dateStr = j.created_at ? new Date(j.created_at).toLocaleDateString('fa-IR') : '—';
        const shortId = escapeHtml((j.id || '').slice(0, 8));
        let ops;
        if (j.status === 'support_translated') {
            const sendEl = j.completion_email_status === 'sent'
                ? `<span class="font-bold" style="color:#4ade80;">ارسال شد ✓</span>`
                : `<button type="button" id="sendToUser-${j.id}" onclick="sendSupportTranslationToUser('${j.id}')" class="font-bold px-3 py-1 rounded-lg" style="background:var(--accent);color:#000;border:none;cursor:pointer;">ارسال به کاربر</button>`;
            ops = `<div class="flex items-center justify-between gap-2 flex-wrap">
                ${sendEl}
                <a href="javascript:void(0)" id="upload-${j.id}" onclick="promptUploadTranslation('${j.id}')" class="font-bold hover:underline" style="color:var(--accent);" title="آپلود فایل ترجمه">${_UPLOAD_ICON}</a>
            </div>`;
        } else if (j.status === 'retrying') {
            ops = `<span class="font-bold" style="color:var(--accent);">در حال ترجمه...</span>`;
        } else {
            // Only a genuine retranslate failure gets the red note; a newly
            // sent document (pending_support) just shows the action buttons.
            const errNote = j.status === 'support_retry_failed'
                ? `<span class="text-[10px]" style="color:#f87171;">آخرین تلاش ناموفق بود</span>`
                : '';
            ops = `<div class="flex flex-col gap-1">
                <div class="flex items-center gap-2 flex-wrap justify-between">
                    <button type="button" id="retry-${j.id}" onclick="retryTranslation('${j.id}')" class="font-bold px-3 py-1 rounded-lg" style="background:var(--accent);color:#000;border:none;cursor:pointer;">ترجمه سند</button>
                    <a href="javascript:void(0)" id="upload-${j.id}" onclick="promptUploadTranslation('${j.id}')" class="font-bold hover:underline" style="color:var(--accent);" title="آپلود فایل ترجمه">${_UPLOAD_ICON}</a>
                </div>
                ${errNote}
            </div>`;
        }
        const downloadCell = j.status === 'support_translated'
            ? `<a href="javascript:void(0)" onclick="downloadJobResult('${j.id}')" title="${escapeHtml(j.result_filename || 'دانلود فایل ترجمه')}" style="color:var(--accent);display:inline-flex;align-items:center;">${_DOWNLOAD_ICON}</a>`
            : `<span style="color:var(--text-muted);">—</span>`;
        return `<tr style="border-bottom:1px solid var(--divider);">
            <td class="py-2 px-3">
                <div class="flex items-center gap-2">
                    <button type="button" onclick="deleteFailedJob('${j.id}')" title="حذف سند" style="background:transparent;border:none;color:#ef4444;cursor:pointer;font-size:1.15rem;font-weight:900;line-height:1;padding:0;">−</button>
                    <span class="font-black en" style="color:var(--text-main);">${shortId}</span>
                </div>
            </td>
            <td class="py-2 px-3">
                <a href="javascript:void(0)" onclick="downloadJobOriginal('${j.id}')" class="hover:underline" style="color:var(--accent);" title="دانلود فایل">${typeLabel(j.document_type)}</a>
            </td>
            <td class="py-2 px-3 en" style="color:var(--text-muted);" dir="ltr">${j.user_email ? escapeHtml(j.user_email) : '—'}</td>
            <td class="py-2 px-3 text-center" style="color:var(--text-muted);">${dateStr}</td>
            <td class="py-2 px-3 text-center">${ops}</td>
            <td class="py-2 px-3 text-center">${downloadCell}</td>
        </tr>`;
    }).join('');
}

async function retryTranslation(jobId) {
    const token = getToken();
    if (!token) return;
    try {
        const res = await fetch(`${BACKEND}/api/retranslate/${jobId}`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) {
            showToast('❌ شروع ترجمه مجدد ناموفق بود. دوباره تلاش کنید.');
            return;
        }
        showToast('🔄 ترجمه مجدد سند آغاز شد.');
        await loadAdminFailedDocs(true);
        // Quietly poll until the job leaves "retrying" (success ->
        // support_translated, failure -> pending_support). The silent refresh
        // only re-renders when the data actually changes, so no flicker.
        for (let i = 0; i < 20; i++) {
            await new Promise(r => setTimeout(r, 3000));
            await loadAdminFailedDocs(true);
            const job = adminFailedDocsCache.find(j => j.id === jobId);
            if (job && job.status !== 'retrying') break;
        }
    } catch (e) {
        showToast('❌ خطا در ارتباط با سرور.');
    }
}

let pendingUploadJobId = null;

function _setUploadState(jobId, state, busy) {
    const el = document.getElementById(`upload-${jobId}`);
    if (!el) return;
    el.innerHTML = state === 'busy' ? _UPLOAD_SPINNER : _UPLOAD_ICON;
    el.title = state === 'busy' ? 'در حال آپلود...' : 'آپلود فایل ترجمه';
    el.style.pointerEvents = busy ? 'none' : '';
    el.style.opacity = busy ? '.6' : '';
}

function promptUploadTranslation(jobId) {
    pendingUploadJobId = jobId;
    _setUploadState(jobId, 'busy', true);
    const input = document.getElementById('translationUploadInput');
    if (input) input.click();
}

function onTranslationUploadCancelled() {
    if (!pendingUploadJobId) return;
    _setUploadState(pendingUploadJobId, 'upload', false);
    pendingUploadJobId = null;
}

function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = reader.result || '';
            const comma = result.indexOf(',');
            resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
}

async function onTranslationFileChosen(input) {
    const file = input.files && input.files[0];
    input.value = '';
    const jobId = pendingUploadJobId;
    pendingUploadJobId = null;
    if (!file || !jobId) {
        if (jobId) _setUploadState(jobId, 'upload', false);
        return;
    }
    const token = getToken();
    if (!token) { _setUploadState(jobId, 'upload', false); return; }
    _setUploadState(jobId, 'busy', true);
    try {
        const b64 = await readFileAsBase64(file);
        const res = await fetch(`${CORE}/jobs/${jobId}/support-translation`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ result_filename: file.name, result_file_b64: b64 })
        });
        if (res.ok) {
            showToast('✅ فایل ترجمه بارگذاری شد.');
            await loadAdminFailedDocs(true);
        } else {
            showToast('❌ بارگذاری فایل ترجمه ناموفق بود.');
            _setUploadState(jobId, 'upload', false);
        }
    } catch (e) {
        showToast('❌ بارگذاری فایل ترجمه ناموفق بود. اتصال خود را بررسی کنید.');
        _setUploadState(jobId, 'upload', false);
    }
}

async function deleteFailedJob(jobId) {
    if (!confirm('آیا از حذف این سند اطمینان دارید؟')) return;
    const token = getToken();
    if (!token) return;
    try {
        const res = await fetch(`${CORE}/jobs/${jobId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
            showToast('🗑️ سند حذف شد.');
            await loadAdminFailedDocs(true);
        } else {
            showToast('❌ حذف سند ناموفق بود.');
        }
    } catch (e) {
        showToast('❌ حذف سند ناموفق بود. اتصال خود را بررسی کنید.');
    }
}

async function sendSupportTranslationToUser(jobId) {
    const token = getToken();
    if (!token) return;
    const btn = document.getElementById(`sendToUser-${jobId}`);
    if (btn) { btn.disabled = true; btn.textContent = 'در حال ارسال...'; }
    try {
        const res = await fetch(`${CORE}/jobs/${jobId}/send-to-user`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
            showToast('📩 ترجمه برای کاربر ارسال شد.');
            const cached = adminFailedDocsCache.find(x => x.id === jobId);
            if (cached) cached.completion_email_status = 'sent';
            if (btn) btn.outerHTML = `<span class="font-bold" style="color:#4ade80;">ارسال شد ✓</span>`;
        } else {
            showToast('❌ ارسال به کاربر ناموفق بود. دوباره تلاش کنید.');
            if (btn) { btn.disabled = false; btn.textContent = 'ارسال به کاربر'; }
        }
    } catch (e) {
        showToast('❌ ارسال به کاربر ناموفق بود. اتصال خود را بررسی کنید.');
        if (btn) { btn.disabled = false; btn.textContent = 'ارسال به کاربر'; }
    }
}

async function downloadJobOriginal(jobId) {
    const token = localStorage.getItem('deept_token');
    try {
        const res = await fetch(`${CORE}/jobs/${jobId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) { showToast('خطا در دریافت فایل.'); return; }
        const job = await res.json();
        if (!job.original_file_b64) { showToast('فایل اصلی موجود نیست یا منقضی شده است.'); return; }
        const byteChars = atob(job.original_file_b64);
        const byteNumbers = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
        const blob = new Blob([new Uint8Array(byteNumbers)]);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = job.original_filename || 'document';
        document.body.appendChild(a); a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    } catch (e) {
        showToast('خطا در دانلود فایل.');
    }
}

async function loadAdminCrmData() {
    const token = localStorage.getItem('deept_token');
    const tableBody = document.getElementById('crmJobsTableBody');
    if (tableBody) {
        tableBody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-sm" style="color:var(--text-muted);">در حال بارگذاری داده‌های CRM...</td></tr>`;
    }
    
    try {
        // Scope the fetch to the persisted time-frame (if any) instead of
        // always pulling every job ever created -- see GET /jobs/admin/all's
        // own docstring. "همهٔ زمان‌ها" (no saved year) still fetches
        // everything, same as before this existed.
        const tf = getSavedCrmTimeFrame();
        const qs = new URLSearchParams();
        if (tf.year) qs.set('year', tf.year);
        if (tf.year && tf.month) qs.set('month', tf.month);
        const url = `${CORE}/jobs/admin/all${qs.toString() ? '?' + qs.toString() : ''}`;
        // Users (with created_at) are fetched alongside the jobs -- the CRM
        // stats grid and the new-users table both need to count signups in
        // the selected time-frame, and /wallet/admin/users is already the
        // one admin-authenticated source of that list.
        const [jobsRes, usersRes] = await Promise.all([
            fetch(url, { headers: { 'Authorization': `Bearer ${token}` } }),
            fetch(`${CORE}/wallet/admin/users`, { headers: { 'Authorization': `Bearer ${token}` } })
        ]);
        if (!jobsRes.ok) {
            if (tableBody) tableBody.innerHTML = `<tr><td colspan="7" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در بارگذاری داده‌های CRM.</td></tr>`;
            showToast('خطا در بارگذاری داده‌های CRM');
            return;
        }
        adminCrmJobsCache = await jobsRes.json();
        if (usersRes.ok) {
            adminCrmUsersCache = await usersRes.json();
        }
        
        populateCrmDocTypeFilter();
        populateCrmTimeFrameSelects();
        updateCrmDashboard();
    } catch (e) {
        console.error(e);
        if (tableBody) tableBody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-sm" style="color:var(--text-muted);">خطا در اتصال به سرور.</td></tr>`;
        showToast('خطا در ارتباط با سرور.');
    }
}

function populateCrmDocTypeFilter() {
    const select = document.getElementById('crmDocTypeFilter');
    if (!select || select.options.length > 1) return;
    
    Object.entries(DOCUMENT_REGISTRY).forEach(([key, doc]) => {
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = doc.label;
        select.appendChild(opt);
    });
}

// ── CRM Time-Frame (Gregorian, persisted) ────────────────────────
const CRM_TF_KEY = 'deept_crm_timeframe';
const CRM_GREG_MONTH_LABELS = ['ژانویه','فوریه','مارس','آوریل','مه','ژوئن','ژوئیه','اوت','سپتامبر','اکتبر','نوامبر','دسامبر'];

// Reads the persisted year/month selection directly from localStorage --
// used by loadAdminCrmData() to decide what to *fetch* (year/month query
// params, see GET /jobs/admin/all), independent of whether the <select>
// elements happen to be populated yet (populateCrmTimeFrameSelects() only
// runs after the fetch, same as before this scoping existed).
function getSavedCrmTimeFrame() {
    try {
        const saved = JSON.parse(localStorage.getItem(CRM_TF_KEY) || 'null');
        if (saved && typeof saved.year !== 'undefined') return { year: saved.year || '', month: saved.month || '' };
    } catch (e) {}
    return { year: '', month: '' };
}

function populateCrmTimeFrameSelects() {
    const yearSel = document.getElementById('crmStatsYear');
    const monthSel = document.getElementById('crmStatsMonth');
    if (!yearSel || !monthSel) return;
    // Populate once
    if (yearSel.options.length === 0) {
        const nowY = new Date().getFullYear();
        const years = [];
        for (let y = nowY + 1; y >= nowY - 4; y--) years.push(y);
        yearSel.innerHTML = '<option value="">همهٔ زمان‌ها</option>' + years.map(y => `<option value="${y}">${y.toLocaleString('fa-IR', {useGrouping:false})}</option>`).join('');
        monthSel.innerHTML = '<option value="">کل سال</option>' + CRM_GREG_MONTH_LABELS.map((lbl, i) => `<option value="${i+1}">${lbl}</option>`).join('');
    }
    // Restore from localStorage
    try {
        const saved = JSON.parse(localStorage.getItem(CRM_TF_KEY) || 'null');
        if (saved && typeof saved.year !== 'undefined') {
            yearSel.value = saved.year || '';
            monthSel.value = saved.month || '';
        } else {
            yearSel.value = '';
            monthSel.value = '';
        }
    } catch(e) { yearSel.value=''; monthSel.value=''; }
    syncCrmMonthDisabled();
    updateCrmTimeFrameLabel();
}

function syncCrmMonthDisabled() {
    const yearSel = document.getElementById('crmStatsYear');
    const monthSel = document.getElementById('crmStatsMonth');
    if (!yearSel || !monthSel) return;
    const hasYear = !!yearSel.value;
    monthSel.disabled = !hasYear;
    monthSel.style.opacity = hasYear ? '1' : '0.5';
    if (!hasYear) monthSel.value = '';
}

function getCrmStatsRange() {
    const yearSel = document.getElementById('crmStatsYear');
    const monthSel = document.getElementById('crmStatsMonth');
    const y = yearSel ? parseInt(yearSel.value, 10) : NaN;
    if (isNaN(y)) return null;
    const m = monthSel ? parseInt(monthSel.value, 10) : NaN;
    if (isNaN(m)) {
        // whole year
        return { start: new Date(y, 0, 1), end: new Date(y + 1, 0, 1) };
    }
    return { start: new Date(y, m - 1, 1), end: new Date(y, m, 1) };
}

function getCrmStatsLabel() {
    const yearSel = document.getElementById('crmStatsYear');
    const monthSel = document.getElementById('crmStatsMonth');
    const yVal = yearSel ? yearSel.value : '';
    const mVal = monthSel ? monthSel.value : '';
    if (!yVal) return 'همهٔ زمان‌ها';
    if (!mVal) return `سال ${parseInt(yVal,10).toLocaleString('fa-IR', {useGrouping:false})}`;
    const idx = parseInt(mVal,10) - 1;
    return `${CRM_GREG_MONTH_LABELS[idx]} ${parseInt(yVal,10).toLocaleString('fa-IR', {useGrouping:false})}`;
}

function updateCrmTimeFrameLabel() {
    const el = document.getElementById('crmStatsRangeLabel');
    if (!el) return;
    const label = getCrmStatsLabel();
    el.textContent = label === 'همهٔ زمان‌ها' ? '' : `▸ ${label}`;
}

function onCrmTimeFrameChange() {
    syncCrmMonthDisabled();
    updateCrmTimeFrameLabel();
    const yearSel = document.getElementById('crmStatsYear');
    const monthSel = document.getElementById('crmStatsMonth');
    try {
        localStorage.setItem(CRM_TF_KEY, JSON.stringify({ year: yearSel.value || '', month: monthSel.value || '' }));
    } catch(e) {}
    // Re-fetch scoped to the newly-picked time-frame, rather than
    // re-filtering whatever's already in adminCrmJobsCache -- that cache
    // may only ever have held the PREVIOUS time-frame's jobs to begin
    // with (see loadAdminCrmData()), so a wider or different selection
    // needs its own fetch, not just a re-filter of what's already local.
    loadAdminCrmData();
}

function resetCrmTimeFrame() {
    const yearSel = document.getElementById('crmStatsYear');
    const monthSel = document.getElementById('crmStatsMonth');
    if (yearSel) yearSel.value = '';
    if (monthSel) monthSel.value = '';
    try { localStorage.removeItem(CRM_TF_KEY); } catch(e) {}
    syncCrmMonthDisabled();
    updateCrmTimeFrameLabel();
    // Same reasoning as onCrmTimeFrameChange() above -- "همهٔ زمان‌ها" needs
    // a full re-fetch (everything), not a re-filter of a possibly-scoped cache.
    loadAdminCrmData();
}

function updateCrmDashboard() {
    // Ensure selects are populated (for direct calls)
    if (document.getElementById('crmStatsYear') && document.getElementById('crmStatsYear').options.length === 0) {
        populateCrmTimeFrameSelects();
    } else {
        syncCrmMonthDisabled();
        updateCrmTimeFrameLabel();
    }

    const range = getCrmStatsRange();
    const label = getCrmStatsLabel();
    const filteredForStats = range ? adminCrmJobsCache.filter(j => {
        const d = new Date(j.created_at);
        return !isNaN(d) && d >= range.start && d < range.end;
    }) : [...adminCrmJobsCache];

    const totalMonthly = filteredForStats.length;
    const completedMonthly = filteredForStats.filter(j => j.status === 'completed');
    const failedMonthly = filteredForStats.filter(j => j.status === 'failed');
    
    const profitMonthly = completedMonthly.reduce((sum, j) => sum + (j.price_toman || 0), 0);
    const failureRateMonthly = totalMonthly > 0 ? ((failedMonthly.length / totalMonthly) * 100).toFixed(1) : '0';
    // Only completed jobs get an api_cost_usd today (set once extraction
    // finishes -- see DeepT-Core's PATCH /jobs/{job_id}); a job predating
    // this field, or whose document type doesn't track cost yet, is null
    // and contributes 0 rather than breaking the sum.
    const apiCostMonthly = filteredForStats.reduce((sum, j) => sum + (Number(j.api_cost_usd) || 0), 0);

    // Dynamic labels — beside همهٔ زمان‌ها concept
    const profitLabelEl = document.getElementById('crmStatProfitLabel');
    const profitSubEl = document.getElementById('crmStatProfitSub');
    const workLabelEl = document.getElementById('crmStatWorkLabel');
    const failureLabelEl = document.getElementById('crmStatFailureLabel');
    const apiCostLabelEl = document.getElementById('crmStatApiCostLabel');
    const apiCostSubEl = document.getElementById('crmStatApiCostSub');
    if (profitLabelEl) profitLabelEl.textContent = label === 'همهٔ زمان‌ها' ? 'سود بازه انتخابی (تومان)' : `سود ${label} (تومان)`;
    if (profitSubEl) profitSubEl.textContent = label === 'همهٔ زمان‌ها' ? 'جمع پرداختی کارهای موفق — همهٔ زمان‌ها' : `جمع پرداختی کارهای موفق — ${label}`;
    if (workLabelEl) workLabelEl.textContent = label === 'همهٔ زمان‌ها' ? 'تعداد کل کارها' : `تعداد کل کارهای ${label}`;
    if (failureLabelEl) failureLabelEl.textContent = label === 'همهٔ زمان‌ها' ? 'نرخ ناموفق' : `نرخ ناموفق ${label}`;
    if (apiCostLabelEl) apiCostLabelEl.textContent = label === 'همهٔ زمان‌ها' ? 'هزینه API (دلار)' : `هزینه API ${label} (دلار)`;
    if (apiCostSubEl) apiCostSubEl.textContent = label === 'همهٔ زمان‌ها' ? 'مجموع هزینهٔ واقعی Gemini — همهٔ زمان‌ها' : `مجموع هزینهٔ واقعی Gemini — ${label}`;
    const apiCostEl = document.getElementById('crmStatApiCost');
    if (apiCostEl) apiCostEl.textContent = `$${apiCostMonthly.toFixed(apiCostMonthly < 1 ? 4 : 2)}`;

    document.getElementById('crmStatProfit').textContent = profitMonthly.toLocaleString();
    document.getElementById('crmStatWorkCount').textContent = totalMonthly.toLocaleString();
    document.getElementById('crmStatWorkDetails').textContent = `موفق: ${completedMonthly.length.toLocaleString()} | ناموفق: ${failedMonthly.length.toLocaleString()}`;
    document.getElementById('crmStatFailureRate').textContent = `${failureRateMonthly}%`;

    // ── New user signups in the SELECTED time-frame ──────────────
    const usersInFrame = range ? adminCrmUsersCache.filter(u => {
        const d = new Date(u.created_at);
        return !isNaN(d) && d >= range.start && d < range.end;
    }) : [...adminCrmUsersCache];
    const totalUsers = adminCrmUsersCache.length;

    const newUsersLabelEl = document.getElementById('crmStatNewUsersLabel');
    const newUsersSubEl = document.getElementById('crmStatNewUsersSub');
    if (newUsersLabelEl) newUsersLabelEl.textContent = label === 'همهٔ زمان‌ها' ? 'کاربران جدید (کل)' : `کاربران جدید ${label}`;
    if (newUsersSubEl) newUsersSubEl.textContent = label === 'همهٔ زمان‌ها' ? `مجموع کل کاربران: ${totalUsers.toLocaleString()}` : `از مجموع ${totalUsers.toLocaleString()} کاربر`;
    // The new-users card was taken out of the page (the API cost card took
    // its place) -- without this guard the line threw and nothing below it
    // (new-users table, per-type table, chart) was ever drawn.
    const newUsersEl = document.getElementById('crmStatNewUsers');
    if (newUsersEl) newUsersEl.textContent = usersInFrame.length.toLocaleString();

    // ── New Users Table (email / name / type / exact signup date-time) ──
    const signupsTbody = document.getElementById('crmNewUsersTableBody');
    if (signupsTbody) {
        if (usersInFrame.length === 0) {
            signupsTbody.innerHTML = `<tr><td colspan="4" class="text-center py-4" style="color:var(--text-muted);">کاربر جدیدی در این بازه ثبت‌نام نکرده است.</td></tr>`;
        } else {
            const sortedSignups = [...usersInFrame].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
            signupsTbody.innerHTML = sortedSignups.map(u => {
                const dt = (u.created_at || '').slice(0, 10) + ' ' + (u.created_at || '').slice(11, 16);
                return `
                    <tr style="border-bottom:1px solid var(--divider);">
                        <td class="py-2 px-2 en text-right" style="color:var(--text-main); font-size:0.8rem;" dir="ltr">${escapeHtml(u.email)}</td>
                        <td class="py-2 px-2" style="color:var(--text-main);">${escapeHtml(u.full_name)}</td>
                        <td class="py-2 px-2" style="color:var(--text-muted);">${u.account_type === 'office' ? 'دارالترجمه' : 'حقیقی'}</td>
                        <td class="py-2 px-2 text-center en" style="color:var(--text-muted); font-size:0.8rem;">${dt}</td>
                    </tr>
                `;
            }).join('');
        }
    }
    
    // Build per-document-type aggregation for the SELECTED time-frame (global)
    const docTypeStats = {};
    Object.entries(DOCUMENT_REGISTRY).forEach(([key, doc]) => {
        docTypeStats[key] = { label: doc.label, total: 0, completed: 0, failed: 0, revenue: 0, apiCost: 0 };
    });

    filteredForStats.forEach(j => {
        const t = j.document_type;
        if (!docTypeStats[t]) {
            docTypeStats[t] = { label: t, total: 0, completed: 0, failed: 0, revenue: 0, apiCost: 0 };
        }
        docTypeStats[t].total++;
        docTypeStats[t].apiCost += (Number(j.api_cost_usd) || 0);
        if (j.status === 'completed') {
            docTypeStats[t].completed++;
            docTypeStats[t].revenue += (j.price_toman || 0);
        } else if (j.status === 'failed') {
            docTypeStats[t].failed++;
        }
    });

    // Only types that have at least one job in the selected frame
    const grandTotal = filteredForStats.length;
    const activeTypes = Object.entries(docTypeStats)
        .filter(([_, s]) => s.total > 0)
        .sort((a, b) => b[1].total - a[1].total);

    // Shared colour palette
    const palette = ['#00ffff','#60a5fa','#a78bfa','#34d399','#f59e0b','#f87171','#fb923c','#e879f9','#38bdf8','#4ade80'];

    // ── Summary Table ──────────────────────────────────────────
    const tableTbody = document.getElementById('crmDocTypeSummaryTableBody');
    if (tableTbody) {
        if (activeTypes.length === 0) {
            tableTbody.innerHTML = `<tr><td colspan="7" class="text-center py-4" style="color:var(--text-muted);">داده‌ای وجود ندارد.</td></tr>`;
        } else {
            tableTbody.innerHTML = activeTypes.map(([key, s], idx) => {
                const share = grandTotal > 0 ? ((s.total / grandTotal) * 100).toFixed(1) : '0.0';
                const color = palette[idx % palette.length];
                return `
                    <tr style="border-bottom:1px solid var(--divider);">
                        <td class="py-2 px-1" style="color:var(--text-main);">
                            <span class="inline-block w-2 h-2 rounded-full ml-1" style="background:${color};vertical-align:middle;"></span>${s.label}
                        </td>
                        <td class="py-2 px-1 text-center font-black en" style="color:var(--text-main);">${s.total.toLocaleString()}</td>
                        <td class="py-2 px-1 text-center en" style="color:#4ade80;">${s.completed.toLocaleString()}</td>
                        <td class="py-2 px-1 text-center en" style="color:#f87171;">${s.failed.toLocaleString()}</td>
                        <td class="py-2 px-1 text-center en font-bold" style="color:var(--accent);">${share}%</td>
                        <td class="py-2 px-1 text-center en" style="color:var(--text-muted);">${s.revenue.toLocaleString()}</td>
                        <td class="py-2 px-1 text-center en" style="color:var(--text-muted);">$${s.apiCost.toFixed(2)}</td>
                    </tr>
                `;
            }).join('');
        }
    }

    // ── Horizontal Bar Graph ───────────────────────────────────
    const graphContainer = document.getElementById('crmDocTypeSummaryGraphContainer');
    if (graphContainer) {
        if (activeTypes.length === 0) {
            graphContainer.innerHTML = `<div class="text-center py-4 text-xs" style="color:var(--text-muted);">داده‌ای وجود ندارد.</div>`;
        } else {
            const maxTotal = activeTypes[0][1].total; // already sorted desc
            graphContainer.innerHTML = activeTypes.map(([key, s], idx) => {
                const barWidthPct = maxTotal > 0 ? ((s.total / maxTotal) * 100).toFixed(1) : 0;
                const sharePct   = grandTotal > 0 ? ((s.total / grandTotal) * 100).toFixed(1) : '0.0';
                const color = palette[idx % palette.length];
                return `
                    <div>
                        <div class="flex items-center justify-between mb-1">
                            <span class="text-xs font-bold truncate" style="color:var(--text-main); max-width:55%;" title="${s.label}">${s.label}</span>
                            <span class="text-xs font-mono font-black en" style="color:${color}; white-space:nowrap;">
                                ${s.total.toLocaleString()} <span style="color:var(--text-muted); font-weight:400;">(${sharePct}%)</span>
                            </span>
                        </div>
                        <div class="w-full rounded-full overflow-hidden" style="height:10px; background:var(--bg-main);">
                            <div class="h-full rounded-full transition-all duration-700"
                                 style="width:${barWidthPct}%; background: linear-gradient(90deg, ${color}99, ${color}); box-shadow: 0 0 6px ${color}55;">
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    applyCrmFilters();
}

function applyCrmFilters() {
    const emailQuery = (document.getElementById('crmEmailFilter').value || '').trim().toLowerCase();
    const docTypeVal = document.getElementById('crmDocTypeFilter').value;
    const statusVal = document.getElementById('crmStatusFilter').value;
    const dateVal = document.getElementById('crmDateFilter').value;
    
    const now = new Date();
    
    const filtered = adminCrmJobsCache.filter(j => {
        if (emailQuery && !(j.email || '').toLowerCase().includes(emailQuery)) {
            return false;
        }
        if (docTypeVal && j.document_type !== docTypeVal) {
            return false;
        }
        if (statusVal && j.status !== statusVal) {
            return false;
        }
        if (dateVal) {
            const jobDate = new Date(j.created_at);
            if (dateVal === 'today') {
                if (jobDate.toDateString() !== now.toDateString()) return false;
            } else if (dateVal === 'yesterday') {
                const yesterday = new Date();
                yesterday.setDate(now.getDate() - 1);
                if (jobDate.toDateString() !== yesterday.toDateString()) return false;
            } else if (dateVal === 'last7') {
                const diffTime = Math.abs(now - jobDate);
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                if (diffDays > 7) return false;
            } else if (dateVal === 'last30') {
                const diffTime = Math.abs(now - jobDate);
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                if (diffDays > 30) return false;
            } else if (dateVal === 'thisMonth') {
                if (jobDate.getFullYear() !== now.getFullYear() || jobDate.getMonth() !== now.getMonth()) {
                    return false;
                }
            }
        }
        return true;
    });
    
    document.getElementById('crmFilteredCount').textContent = `یافت شده: ${filtered.length.toLocaleString()} کار`;
    
    const tbody = document.getElementById('crmJobsTableBody');
    if (!tbody) return;
    
    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-sm" style="color:var(--text-muted);">هیچ کاری با مشخصات فیلتر شده یافت نشد.</td></tr>`;
        return;
    }
    
    const typeLabel = (t) => DOCUMENT_REGISTRY[t]?.label || t;
    const statusLabel = (s) => ({
        queued: 'در صف',
        processing: 'در حال پردازش',
        completed: 'تکمیل شده',
        support_translated: 'ترجمه شده توسط پشتیبانی',
        retrying: 'در حال ترجمه',
        pending_support: 'ارسال شده به پشتیبانی',
        support_retry_failed: 'در انتظار پشتیبانی',
        failed: 'ناموفق'
    }[s] || s);
    
    const statusBadgeStyle = (s) => {
        if (s === 'completed' || s === 'support_translated') return 'background:#4ade80; color:#000; font-weight:bold;';
        if (s === 'pending_support' || s === 'support_retry_failed') return 'background:#60a5fa; color:#000; font-weight:bold;';
        if (s === 'failed') return 'background:#f87171; color:#fff; font-weight:bold;';
        if (s === 'processing') return 'background:#60a5fa; color:#000; font-weight:bold;';
        return 'background:#9ca3af; color:#000;';
    };
    
    // Not every document type tracks api_cost_usd yet, and a job predating
    // that field has none -- shown as "—" rather than $0.0000.
    const apiCostCell = (j) => j.api_cost_usd != null
        ? `$${Number(j.api_cost_usd).toFixed(4)}`
        : '<span style="color:var(--text-muted);">—</span>';

    tbody.innerHTML = filtered.map(j => {
        const errMsg = j.error_message ? escapeHtml(j.error_message) : '—';
        const dateStr = (j.created_at || '').slice(0, 10) + ' ' + (j.created_at || '').slice(11, 16);
        return `
            <tr style="border-bottom:1px solid var(--divider);">
                <td class="py-2 px-2 en text-right" style="color:var(--text-main); font-size:0.8rem;" dir="ltr">${escapeHtml(j.email)}</td>
                <td class="py-2 px-2" style="color:var(--text-main);">${typeLabel(j.document_type)}</td>
                <td class="py-2 px-2 text-center">
                    <span class="px-2 py-0.5 rounded text-xs" style="${statusBadgeStyle(j.status)}">
                        ${statusLabel(j.status)}
                    </span>
                </td>
                <td class="py-2 px-2 text-center en" style="color:var(--text-muted); font-size:0.8rem;">${dateStr}</td>
                <td class="py-2 px-2 text-center font-mono" style="color:var(--text-main);">${(j.price_toman || 0).toLocaleString()}</td>
                <td class="py-2 px-2 text-center en font-mono" style="color:var(--text-main);">${apiCostCell(j)}</td>
                <td class="py-2 px-2 en text-right" style="color:var(--text-muted); font-size:0.85rem;" dir="ltr">${escapeHtml(j.original_filename)}</td>
                <td class="py-2 px-2 text-xs text-red-400 max-w-xs truncate" title="${errMsg}" style="color: #fb7185;">${errMsg}</td>
            </tr>
        `;
    }).join('');
}

// ── THEME ──

// alias for landing page toggle button
/* ============ SECTION: THEME, BACKGROUND CANVAS & BOOT ============
   data-theme attribute + body::before grid draw + final init IIFEs. ============ */
function toggleTheme() { toggleGlobalTheme(); }

// ── CANVAS NODES ──
(function() {
    const canvas = document.getElementById('bgCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let W = canvas.width  = window.innerWidth;
    let H = canvas.height = window.innerHeight;
    const nodes = [];
    for (let i = 0; i < 80; i++) nodes.push({
        x:  Math.random() * W,
        y:  Math.random() * H,
        vx: (Math.random() - .5) / 6,
        vy: (Math.random() - .5) / 6
    });
    function draw() {
        W = canvas.width  = window.innerWidth;
        H = canvas.height = window.innerHeight;
        ctx.clearRect(0, 0, W, H);
        const light = document.body.getAttribute('data-theme') === 'light';
        canvas.style.opacity = light ? '0.12' : '0.55';
        for (let i = 0; i < nodes.length; i++) {
            for (let j = i + 1; j < nodes.length; j++) {
                const dx = nodes[i].x - nodes[j].x;
                const dy = nodes[i].y - nodes[j].y;
                const d  = Math.sqrt(dx*dx + dy*dy);
                if (d < 160) {
                    ctx.beginPath();
                    ctx.moveTo(nodes[i].x, nodes[i].y);
                    ctx.lineTo(nodes[j].x, nodes[j].y);
                    ctx.strokeStyle = light
                        ? `rgba(0,114,168,${(1-d/160)*.18})`
                        : `rgba(0,212,255,${(1-d/160)*.65})`;
                    ctx.lineWidth = .8;
                    ctx.stroke();
                }
            }
            ctx.beginPath();
            ctx.arc(nodes[i].x, nodes[i].y, 1.7, 0, Math.PI*2);
            ctx.fillStyle = light ? '#0072a8' : '#00d4ff';
            ctx.fill();
            nodes[i].x += nodes[i].vx;
            nodes[i].y += nodes[i].vy;
            if (nodes[i].x < 0 || nodes[i].x > W) nodes[i].vx *= -1;
            if (nodes[i].y < 0 || nodes[i].y > H) nodes[i].vy *= -1;
        }
        requestAnimationFrame(draw);
    }
    window.addEventListener('resize', () => {
        W = canvas.width  = window.innerWidth;
        H = canvas.height = window.innerHeight;
    });
    draw();
})();

// ── INIT ──
// SECONDARY INIT — runs after initializeApp(); only handles things that
// don't belong in the primary init block (CRM selects).
// Theme restore, test session, syncUserSessionDOM, activation redirect
// and routing all live in initializeApp() and must NOT be duplicated here.
(function(){

    // CRM time-frame selects — init early so they are ready when admin opens CRM
    try { populateCrmTimeFrameSelects(); } catch(e) {}
})()
