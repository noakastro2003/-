import { findDictation } from './dictwords.js';
import * as pdfjsLib from '../vendor/pdf.min.mjs';
import { parsePlanPdf, DAY_NAMES } from './planparse.js';
import { ic, art, spark, squiggle, miniArt, fileBadge, logo } from './icons.js';
import * as ID from '../vendor/identity.mjs';
import { putBlob, getBlob, delBlob, extractText, matchLessons, fmtSize, kindOf } from './files.js';
import { readAnyPlan } from './genparse.js';
import { cast, castConnect, castSend, castEnd, castStyle, castEvent } from './cast.js';
import { QUOTES, BANK, CATS, EV } from './toolkit.js';
import { weekPrintHtml } from './printweek.js';
import { PM_TYPES, buildToday, buildWeek as buildWeekMsg, buildDict, buildGear, buildTest, buildBday, buildAll, autoTests, autoEvents, weekBdays, buildPersonal, buildForms, formPersonal, buildChange, buildHoliday, nextHoliday, HOLIDAY_NAMES, OPENERS, CLOSERS, stripEmoji, waHtml } from './parentmsg.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;

// ================================================================ state
const KEY = 'noa-planner-v1';
// moving from the old address (noa-hakita.netlify.app): the old site hands over this device's data in the link, once
await (async () => {
  const m = location.hash.match(/^#mig=([\w-]+)$/); if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const bin = Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const txt = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    const all = JSON.parse(txt);
    // this device already has Classora data: keep it, and put the old address's copy aside so lost grades can come back from it
    localStorage.setItem('hk-mig-new', '1');
    if (localStorage.getItem(KEY)) { if (all[KEY]) localStorage.setItem('hk-mig-old', all[KEY]); if (all['hk-lock']) localStorage.setItem('hk-mig-lock', all['hk-lock']); if (all['hk-mig-grades']) localStorage.setItem('hk-mig-grades', all['hk-mig-grades']); return; }
    for (const [k, v] of Object.entries(all)) if (typeof v === 'string') localStorage.setItem(k, v);
  } catch { /* nothing moved: signing in to the account brings the data back */ }
})();
const team = { data: {}, at: {}, busy: {} }; // shared-week progress of the other teachers (see TEAM below)
let teamT = 0;
const ai = { busy: false, kind: 'lesson', out: null, err: '' }; // the AI builder's screen state (see AI below)
// seating layouts and the stepper's minus sign (see SEATING below) – defined early because the screen can open first
const SEAT_PRESETS = {
  rows: ['שורות', (W, H) => { const d = []; for (let r = 1; r < H; r += 2) for (let c = 0; c < W; c++) if (c % 3 !== 2) d.push(seatKey(r, c)); return d; }],
  u: ['ח', (W, H) => { const d = []; for (let r = 1; r < H; r++) { d.push(seatKey(r, 0)); d.push(seatKey(r, W - 1)); } for (let c = 1; c < W - 1; c++) d.push(seatKey(H - 1, c)); return d; }],
  uu: ['ח בתוך ח', (W, H) => { const d = new Set(SEAT_PRESETS.u[1](W, H)); for (let r = 2; r < H - 2; r++) { d.add(seatKey(r, 2)); d.add(seatKey(r, W - 3)); } for (let c = 2; c < W - 2; c++) d.add(seatKey(H - 3, c)); return [...d]; }],
  groups: ['קבוצות', (W, H) => { const d = []; for (let r = 1; r + 1 < H; r += 3) for (let c = 0; c + 1 < W; c += 3) d.push(seatKey(r, c), seatKey(r, c + 1), seatKey(r + 1, c), seatKey(r + 1, c + 1)); return d; }],
  none: ['ריק', () => []],
};
const BOARD_SIDES = [['top', 'למעלה'], ['bottom', 'למטה'], ['right', 'מימין'], ['left', 'משמאל']];
const seatShown = (S, force) => (force || state.prefs.seatView === 'teacher') ? { ...S, board: { top: 'bottom', bottom: 'top', right: 'left', left: 'right' }[S.board || 'top'] } : S;
const boardWrap = (S, board, grid, cls = 'sroom') => `<div class="${cls} b-${S.board || 'top'}">${board}${grid}</div>`;
const RULE_IDEAS = { rules: ['מצביעים ומחכים לתור', 'מקשיבים כשמישהו מדבר', 'מדברים בשקט ובכבוד', 'שומרים על הציוד של כולם', 'יוצאים מהכיתה רק באישור', 'עוזרים לחבר שצריך', 'טועים ולומדים – לא צוחקים על אף אחד'],
  routines: ['בכניסה: מוציאים מחברת ועט ומתחילים במשימת הפתיחה שעל הלוח', 'סימן שקט: יד מורמת + ספירה לאחור מ־5', 'סיימתי מוקדם? קורא/ת ספר או עובד/ת על משימת אתגר', 'שירותים: לוקחים את הכרטיס ומחזירים', 'לפני ההפסקה: מסדרים את השולחן ומרימים כיסא', 'סוף היום: מעתיקים שיעורי בית מהלוח'] };
const WS_KINDS = [['open', 'שאלה פתוחה', 'pencil'], ['fill', 'השלמה ____', 'text'], ['choice', 'בחירה', 'check'], ['calc', 'תרגיל + מקום לפתרון', 'calc'], ['match', 'מתיחת קו', 'link'], ['order', 'סידור לפי הסדר', 'layers'], ['draw', 'ציור / מקום גדול', 'star']];
const wsCur = () => (state.sheets = state.sheets || []).find(x => x.id === state._wsId);
const wsOut = sh => ({ kind: 'sheet', title: sh.title || 'דף עבודה', goal: sh.goal || '', story: sh.story, teacherNote: sh.teacherNote, selfCheck: sh.selfCheck, levels: sh.levels.map(l => ({ name: sh.levels.length > 1 ? l.name : '', instructions: l.instructions, example: l.example || '', items: l.items.map(x => ({ kind: x.kind, prompt: x.prompt || '', options: x.options || [], hint: x.hint || '', answer: x.answer || '' })) })) });
const MINUS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 12h12" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
const APP_V = 120; // keep in step with CACHE in sw.js
const SAVED = ['weeks', 'activeId', 'checks', 'pins', 'name', 'logs', 'kids', 'todos', 'prefs', 'picked', 'groups', 'files', 'absent', 'cnotes', 'lists', 'autos', 'notifQueue', 'ready', 'onboarded', 'tsaved', 'dict', 'pmlog', 'forms', 'pmtpl', 'changes', 'grades', 'bank', 'events', 'points', 'kings', 'guided', 'classes', 'curClass', 'att', 'canva', 'seats', 'evals', 'crules', 'sheets', 'dictLog'];
let ENC = null, cryptoKey = null, appLocked = false;
const LOCKMETA = () => { try { return JSON.parse(localStorage.getItem('hk-lock') || 'null'); } catch { return null; } };
const state = Object.assign({
  weeks: {}, activeId: null, checks: {}, pins: {}, name: '', logs: {}, kids: [], todos: [], files: [], ready: {}, cnotes: [], lists: [], autos: [], notifQueue: [], tsaved: [], tcat: '', dict: {}, pmlog: [], forms: [], pmtpl: [], changes: [], grades: [], bank: [], events: [], points: [], kings: {}, classes: [], curClass: null, att: {}, seats: {}, evals: {}, crules: {}, sheets: [], dictLog: [],
  prefs: {}, picked: [], groups: 5,
  q: '', fsub: '', tab: 'now', dayDow: null, prepDow: null, open: {}, sec: {}, prepEdit: false,
}, load());
if (state.onboarded == null && (Object.keys(state.weeks).length || state.name)) state.onboarded = true;
state.prefs = Object.assign({ size: 1, theme: 'auto', skin: 'luxe', notify: true, notifyTime: '07:00' }, state.prefs);
// With a lock code the saved data is encrypted (AES-GCM, key derived from the code with PBKDF2).
// Until the code is typed the app holds no data in memory and never writes over the stored copy.
function load() {
  try {
    const j = JSON.parse(localStorage.getItem(KEY)) || {};
    if (j.enc) { ENC = j; appLocked = true; return {}; }
    if (LOCKMETA() || (j.prefs && j.prefs.pinHash)) appLocked = true;
    return j;
  } catch { return {}; }
}
const b64 = u8 => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = s2 => Uint8Array.from(atob(s2), c => c.charCodeAt(0));
async function deriveKey(pin, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptJSON(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, new TextEncoder().encode(JSON.stringify(obj)));
  return { enc: 1, iv: b64(iv), ct: b64(ct) };
}
async function decryptJSON(e, key) { const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(e.iv) }, key || cryptoKey, unb64(e.ct)); return JSON.parse(new TextDecoder().decode(pt)); }
let encBusy = null, encAgain = false;
function saveLocal() {
  if (appLocked) return; // never overwrite the stored data with an empty, still-locked state
  const o = { syncV: state.syncV || 0 };
  for (const k of SAVED) o[k] = state[k];
  if (!cryptoKey) { localStorage.setItem(KEY, JSON.stringify(o)); return; }
  if (encBusy) { encAgain = true; return; }
  encBusy = encryptJSON(o).then(e => { localStorage.setItem(KEY, JSON.stringify(e)); }).catch(() => {}).finally(() => { encBusy = null; if (encAgain) { encAgain = false; saveLocal(); } });
}
function save() { if (appLocked) return; if (state.classes && state.classes.length) syncCls(); if (sync.user) state.notifQueue = buildQueue(); saveLocal(); schedulePush(); }

// ?now=2026-11-01T10:30 previews any moment
const fakeNow = new URLSearchParams(location.search).get('now');
const offset = fakeNow ? new Date(fakeNow) - Date.now() : 0;
const now = () => new Date(Date.now() + offset);

// ================================================================ helpers
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mins = t => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const DAY_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const DAY_FULL = [...DAY_NAMES, 'שבת'];
const nowMin = () => { const t = now(); return t.getHours() * 60 + t.getMinutes() + t.getSeconds() / 60; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const uid = () => Math.random().toString(36).slice(2, 9);

const SUBJ = [
  [/מפגש בוקר/, 'מפגש בוקר', '#F6D38A', 'sun'],
  [/פרטני/, 'פרטני', '#F6C28B', 'user'],
  [/מתמטיקה|חשבון/, 'מתמטיקה', '#B79AF7', 'calc'],
  [/תנ"?ך|תנ״ך/, 'תנ״ך', '#B8D88E', 'book'],
  [/מעבדה|חינוך/, 'חינוך', '#9DD6F9', 'flask'],
  [/א['׳]?1|כותבים/, 'א׳1', '#EDC3A0', 'pencil'],
  [/צוות|ישיבה|השתלמות/, 'צוות', '#D4B7F5', 'users'],
  [/שפה|קריאה|כתיבה|הכתבה/, 'שפה', '#F6B7CF', 'book'],
];
function look(p) {
  const hay = (p.subject || '') + (p.label === 'בוקר' ? ' מפגש בוקר' : '');
  for (const [re, n, c, i] of SUBJ) if (re.test(hay)) return { n, c, i };
  for (const [re, n, c, i] of SUBJ) if (re.test(p.title || '')) return { n, c, i };
  return { n: (p.subject || '').split('/')[0].trim() || 'שיעור', c: '#D4B7F5', i: 'sparkle' };
}
const pill = p => { const L = look(p); return `<span class="pill" style="--c:${L.c}">${ic(L.i)}${esc(L.n)}</span>`; };

function dayDate(w, d) {
  if (!d || !d.date) return null;
  const [dd, mm] = d.date.split('.').map(Number);
  return new Date(w.year, mm - 1, dd);
}
const weekDates = w => w.days.map(d => dayDate(w, d));
const sameDay = (a, b) => a && b && a.toDateString() === b.toDateString();

const sortedWeeks = () => Object.values(state.weeks).sort((a, b) => (a.id < b.id ? -1 : 1));
// the week being looked at: the one picked with the arrows, otherwise the real current week
function pickWeek() {
  if (state.viewWeekId && state.tab !== 'now' && state.weeks[state.viewWeekId]) return state.weeks[state.viewWeekId];
  return realWeek();
}
function realWeek() {
  const ws = Object.values(state.weeks);
  if (!ws.length) return null;
  const t = now(); t.setHours(0, 0, 0, 0);
  // on Saturday the coming week is the interesting one
  if (t.getDay() === 6) {
    const next = ws.find(w => { const d = weekDates(w).filter(Boolean)[0]; return d && d > t && d - t < 3 * 864e5; });
    if (next) return next;
  }
  for (const w of ws) {
    const ds = weekDates(w).filter(Boolean);
    if (!ds.length) continue;
    const sun = addDays(ds[0], -ds[0].getDay()), sat = addDays(sun, 6);
    if (t >= sun && t <= sat) return w;
  }
  const t2 = now();
  const upcoming = sortedWeeks().find(w => { const d = weekDates(w).filter(Boolean)[0]; return d && d > t2; });
  if (upcoming) return upcoming;
  if (state.activeId && state.weeks[state.activeId]) return state.weeks[state.activeId];
  return ws.sort((a, b) => (a.id < b.id ? 1 : -1))[0];
}
const todayInWeek = w => w.days[weekDates(w).findIndex(d => sameDay(d, now()))] || null;
const nextSchoolDay = (w, afterDow) => w.days.find(d => d.dow > afterDow) || null;
const upcomingDay = w => w.days.find(d => dayDate(w, d) > now()) || null;
// next school day after today, looking into later weeks too
function nextDayGlobal() {
  const t = now(); t.setHours(23, 59, 59, 0);
  for (const w of sortedWeeks()) for (const d of w.days) { const dd = dayDate(w, d); if (dd && dd > t && d.periods.length) return { w, d }; }
  return null;
}
function weekNav(w) {
  const ws = sortedWeeks(), i = ws.indexOf(w), real = realWeek();
  if (ws.length < 2 && w === real) return '';
  return `<div class="wknav" data-swipe>
    <button data-wk="prev" ${i <= 0 ? 'disabled' : ''} aria-label="שבוע קודם">${ic('chevR')}</button>
    <div class="wk-t"><b>${esc(w.number ? 'שבוע ' + w.number : w.title)}</b><small dir="ltr">${esc(w.range || '')}</small></div>
    <button data-wk="next" ${i >= ws.length - 1 ? 'disabled' : ''} aria-label="שבוע הבא">${ic('chevL')}</button>
    ${w !== real ? `<button class="wk-now" data-wk="now">חזרה להשבוע</button>` : ''}
  </div>`;
}

function phase(day) {
  const m = nowMin();
  const ps = day.periods.filter(p => p.start).sort((x, y) => mins(x.start) - mins(y.start));
  if (!ps.length) return { kind: 'free' };
  // a plan may list only start times: the end comes from the bell schedule, else the next lesson, else 45 minutes
  const E = new Map(ps.map((p, i) => {
    if (p.end && mins(p.end) > mins(p.start)) return [p, mins(p.end)];
    const bell = state.prefs.bell && state.prefs.bell[p.label], nx = ps[i + 1];
    return [p, bell && bell[1] && mins(bell[1]) > mins(p.start) ? mins(bell[1]) : Math.min(mins(p.start) + 45, nx ? mins(nx.start) : Infinity)];
  }));
  const first = ps[0], last = ps[ps.length - 1];
  if (m < mins(first.start)) return { kind: 'before', next: first, inMin: Math.ceil(mins(first.start) - m) };
  if (m >= E.get(last)) return { kind: 'after' };
  const cur = ps.find(p => m >= mins(p.start) && m < E.get(p));
  const next = ps.find(p => mins(p.start) > m);
  if (cur) {
    const len = E.get(cur) - mins(cur.start);
    return { kind: 'lesson', cur, next, left: Math.ceil(E.get(cur) - m), len, pct: (m - mins(cur.start)) / len, inMin: next ? Math.ceil(mins(next.start) - m) : null };
  }
  return { kind: 'break', next, inMin: Math.ceil(mins(next.start) - m) };
}
const inText = n => n <= 1 ? 'עוד דקה' : n < 60 ? `עוד ${n} דק׳` : `עוד ${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')} שע׳`;
const inMinTxt = n => n < 60 ? `בעוד ${n} דק׳` : `בעוד ${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')} שע׳`;

// ================================================================ checks & logs
const ck = (w, k) => !!(state.checks[w.id] && state.checks[w.id][k]);
function setCk(w, k, v) {
  state.checks[w.id] = state.checks[w.id] || {};
  if (v) state.checks[w.id][k] = 1; else delete state.checks[w.id][k];
  save();
}
const LOGMARK = {
  done: '<svg class="lgm done" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9"/><path d="M6 10.4l2.6 2.6L14 7.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  part: '<svg class="lgm part" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.2" fill="none" stroke-width="1.8"/><path d="M10 1.8a8.2 8.2 0 0 1 0 16.4z"/></svg>',
  skip: '<svg class="lgm skip" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.2" fill="none" stroke-width="1.8"/><path d="M7 7l6 6M13 7l-6 6" fill="none" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
const LOG = { done: [LOGMARK.done, 'הספקנו'], part: [LOGMARK.part, 'חלקית'], skip: [LOGMARK.skip, 'לא הספקנו'] };
const getLog = (w, id) => (state.logs[w.id] || {})[id];
function setLog(w, id, v) {
  state.logs[w.id] = state.logs[w.id] || {};
  if (v) state.logs[w.id][id] = v; else delete state.logs[w.id][id];
  save();
  if (w.team) teamPush(w);
}
const logIcon = (w, id) => { const l = getLog(w, id); return l ? `<span class="lg">${LOG[l.s][0]}</span>` : ''; };
function logRow(w, id, compact) {
  const l = getLog(w, id) || {};
  return `<div class="logrow ${compact ? 'compact' : ''}">
    ${compact ? '' : `<div class="mh">${ic('flag')} איך היה?</div>`}
    <div class="seg">${Object.entries(LOG).map(([k, [e, t]]) => `<button class="${l.s === k ? 'on' : ''}" data-log="${esc(id)}" data-s="${k}">${e}${compact ? '' : ' ' + t}</button>`).join('')}</div>
    ${!compact && (l.s === 'part' || l.s === 'skip') ? `<textarea class="lognote" data-lognote="${esc(id)}" rows="2" placeholder="מה נשאר? (יופיע בסיכום השבוע)">${esc(l.note || '')}</textarea>` : ''}
  </div>`;
}
const chk = (key, on, body, extra = '') => `<label class="chk ${on ? 'on' : ''}"><input type="checkbox" data-ck="${esc(key)}" ${on ? 'checked' : ''}><span class="box">${ic('check')}</span><span class="ct">${body}</span>${extra}</label>`;

// ================================================================ birthdays
function parseKids(text) {
  return text.split('\n').map(l => l.trim()).filter(Boolean).map(l0 => {
    const ph = l0.match(/(?:\+?972[-\s]?|0)5\d[-\s]?\d{3}[-\s]?\d{4}/);
    const l = ph ? l0.replace(ph[0], ' ').replace(/\s{2,}/g, ' ').trim() : l0;
    const m = l.match(/(\d{1,2})\s*[./\-]\s*(\d{1,2})(?:\s*[./\-]\s*\d{2,4})?/);
    const name = l.replace(m ? m[0] : '', '').replace(/[–\-:,|]+\s*$/, '').replace(/^\s*[–\-:,|]+/, '').trim();
    return name ? { name, bd: m ? `${+m[1]}.${+m[2]}` : '', phone: ph ? ph[0].replace(/\D/g, '').replace(/^972/, '0') : '' } : null;
  }).filter(Boolean);
}
const bdOn = d => d ? state.kids.filter(k => k.bd && k.bd === `${d.getDate()}.${d.getMonth() + 1}`) : [];
const names = ks => ks.map(k => k.name).join(' ול');
function birthdayBanner() {
  const t = now(), today = bdOn(t), lines = [];
  if (today.length) lines.push(`היום יום הולדת ל${names(today)}!`);
  if (t.getDay() === 5) { const s = bdOn(addDays(t, 1)); if (s.length) lines.push(`מחר, בשבת, יום הולדת ל${names(s)} – חוגגים היום?`); }
  if (t.getDay() === 0) { const s = bdOn(addDays(t, -1)); if (s.length) lines.push(`בשבת היה יום הולדת ל${names(s)} 🎈`); }
  if (!lines.length) return '';
  if (today.length && state._bd !== t.toDateString()) { state._bd = t.toDateString(); setTimeout(confetti, 500); }
  return `<div class="card bday">${art('cake', 'bob')}<div><b>מזל טוב! 🎉</b>${lines.map(l => `<div>${esc(l)}</div>`).join('')}</div></div>`;
}
function upcomingBirthdays(days) {
  const out = [];
  for (let i = 0; i < days; i++) { const d = addDays(now(), i); for (const k of bdOn(d)) out.push({ k, d, i }); }
  return out;
}
function bdCard(days, title) {
  const up = upcomingBirthdays(days);
  if (!up.length) return '';
  return `<div class="card">${cardHead('cake', title)}${up.map(({ k, d, i }) =>
    `<div class="row"><span class="tpill">${d.getDate()}.${d.getMonth() + 1}</span><span class="grow">${esc(k.name)}</span><span class="dim">${i === 0 ? 'היום! 🎉' : i === 1 ? 'מחר' : 'יום ' + DAY_FULL[d.getDay()]}</span></div>`).join('')}</div>`;
}

// ================================================================ reminders
// a reminder can have a day, a time, both or neither; it is "due" from that moment on
function todoWhen(t) { if (!t.date && !t.time) return null; const d = t.date ? new Date(t.date + 'T00:00') : new Date(now().toDateString()); return t.time ? atTime(d, t.time) : d; }
const todoDue = t => !t.done && (!todoWhen(t) || todoWhen(t) <= now());
function todoLabel(t) {
  const w = todoWhen(t); if (!w) return '';
  const d0 = new Date(now().toDateString()), dd = Math.round((new Date(w.toDateString()) - d0) / 864e5);
  const day = dd === 0 ? 'היום' : dd === 1 ? 'מחר' : dd === -1 ? 'אתמול' : dd > 1 && dd < 7 ? `יום ${DAY_FULL[w.getDay()]}` : `${w.getDate()}.${w.getMonth() + 1}`;
  return t.time ? `${day} ${t.time}` : day;
}
const todoPill = t => { const l = todoLabel(t); return l ? ` <small class="tpill ${todoDue(t) && todoWhen(t) && todoWhen(t) < new Date(now().toDateString()) ? 'warn' : ''}">${esc(l)}</small>` : ''; };
const fmtDate = iso => { const [, m, d] = iso.split('-'); return `${+d}.${+m}`; };
function remindersCard(w, full) {
  const list = state.todos.filter(t => full || todoDue(t));
  const pdf = w && !full ? w.notes : [];
  return `<div class="card notes">
    ${cardHead('pin', 'לא לשכוח', !full ? `<button class="linkbtn" data-go="todos">הכל</button>` : '')}
    ${full && !list.length ? estate('e-todos', 'אין תזכורות', 'כותבים כאן משהו קטן שלא רוצים לשכוח. עם תאריך – זה יופיע ב"עכשיו" ביום הזה.') : ''}
    ${list.map(t => `<div class="todo" ${t.done ? '' : `data-sw="todo:${t.id}"`}>
      <label class="chk ${t.done ? 'on' : ''}"><input type="checkbox" data-todo="${t.id}" ${t.done ? 'checked' : ''}><span class="box">${ic('check')}</span><span class="ct">${esc(t.text)}${todoPill(t)}</span></label>
      ${full && !t.done ? `<button class="iconbtn tpop ${t.pop === false ? 'off' : ''}" data-todopop="${t.id}" aria-label="${t.pop === false ? 'לא קופצת בפתיחה – לחיצה כדי להפעיל' : 'קופצת בפתיחה – לחיצה כדי לבטל'}" title="קפיצה בפתיחת האפליקציה">${ic('bell')}</button>` : ''}
      ${full ? `<button class="iconbtn" data-deltodo="${t.id}" aria-label="מחיקה">${ic('trash')}</button>` : ''}
    </div>`).join('')}
    <form class="addtodo" data-addtodo>
      <input name="t" placeholder="תזכורת חדשה…" autocomplete="off">
      <button aria-label="הוספה">${ic('plus')}</button>
      ${full ? todoWhenFields() : ''}
    </form>
    ${pdf.map(n => `<div class="note"><b>${esc(n.label)}</b><span>${esc(n.text)}</span></div>`).join('')}
  </div>`;
}

// when to remind: quick chips + a day + an hour, and whether it pops up when the app opens
function todoWhenFields() {
  const W = state._todoWhen || {}, iso = d => isoDay(d), t0 = new Date(now().toDateString());
  const chips = [['היום', iso(t0)], ['מחר', iso(addDays(t0, 1))], ['בעוד שבוע', iso(addDays(t0, 7))]];
  return `<div class="twhen">
    <div class="fchips">${chips.map(([l, v]) => `<button type="button" class="fc ${W.d === v ? 'on' : ''}" data-twd="${v}">${l}</button>`).join('')}</div>
    <div class="twrow"><label>יום<input name="d" type="date" value="${esc(W.d || '')}"></label><label>שעה<input name="tm" type="time" value="${esc(W.t || '')}"></label></div>
    <label class="twpop"><input type="checkbox" name="pop" ${W.pop === false ? '' : 'checked'}> לקפוץ כשפותחים את האפליקציה, עד שמסמנים שבוצע</label>
  </div>`;
}
// the reminder pops up (a real popup, not the opening screen) every time the app opens, until it's done
let todoPopShown = new Set();
function todoPopList() { return state.prefs.todoPopOff ? [] : state.todos.filter(t => t.pop !== false && todoDue(t) && todoWhen(t) && !todoPopShown.has(t.id)); }
// the app's own sound: a soft two-note bell when a reminder pops up while the app is open.
// Phones only let a page make sound after it was touched once, so the sound is unlocked on the first touch.
let bellCtx = null;
function audioCtx() { try { bellCtx = bellCtx || new (window.AudioContext || window.webkitAudioContext)(); if (bellCtx.state === 'suspended') bellCtx.resume(); } catch { bellCtx = null; } return bellCtx; }
document.addEventListener('pointerdown', () => { if (!bellCtx) audioCtx(); else if (bellCtx.state === 'suspended') bellCtx.resume(); }, { passive: true });
function chime(force) {
  if (state.prefs.chimeOff && !force) return;
  const a = audioCtx(); if (!a) return;
  const t = a.currentTime + .02;
  [[784, 0], [1175, .18]].forEach(([f, d]) => [[f, .22], [f * 2, .05], [f * 3.01, .02]].forEach(([fq, v]) => {
    const o = a.createOscillator(), g = a.createGain(); o.type = 'sine'; o.frequency.value = fq;
    g.gain.setValueAtTime(.0001, t + d); g.gain.exponentialRampToValueAtTime(v, t + d + .015); g.gain.exponentialRampToValueAtTime(.0001, t + d + 1.3);
    o.connect(g); g.connect(a.destination); o.start(t + d); o.stop(t + d + 1.35);
  }));
}
function todoPop(force) {
  if (appLocked || !state.onboarded || $('#welcome') || ($('#overlay.show') && !$('#overlay.show .todopop'))) return false;
  const L = force ? state.todos.filter(t => t.pop !== false && todoDue(t) && todoWhen(t)) : todoPopList();
  if (!L.length) { if ($('#overlay.show .todopop')) closeOverlay(); return false; }
  const fresh = L.some(t => !todoPopShown.has(t.id));
  L.forEach(t => todoPopShown.add(t.id));
  if (fresh) chime();
  openOverlay(`<div class="ov sheet todopop"><button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('pin')}<h2>לא לשכוח</h2></div>
    ${L.map(t => `<div class="tprow"><div class="grow"><b>${esc(t.text)}</b><small>${esc(todoLabel(t))}</small></div>
      <div class="tpbtns"><button class="cta sm" data-tpdone="${t.id}">${ic('check')} בוצע</button><button class="cta soft sm" data-tplater="${t.id}">עוד שעה</button><button class="cta soft sm" data-tptmrw="${t.id}">מחר</button></div>
      <button class="linkbtn tpoff" data-tpoff="${t.id}">לא להקפיץ את זו שוב</button></div>`).join('')}
    <p class="hint">אפשר לכבות את הקפיצה לגמרי בהגדרות ← התראות.</p>
  </div>`);
  if (navigator.vibrate) navigator.vibrate([20, 60, 20]);
  fairyDust($('#overlay .todopop'));
  return true;
}
// a little sprinkle of fairy dust over the popup – sparkles drift down and fade
function fairyDust(host) {
  if (!host || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'); box.className = 'fdust'; box.setAttribute('aria-hidden', 'true');
  const C = ['#F6C14B', '#FFE08A', '#C9A8F5', '#F6B7CF', '#FFFFFF'];
  for (let i = 0; i < 34; i++) {
    const d = document.createElement('i'), star = i % 4 === 0, sz = star ? 9 + Math.random() * 7 : 3 + Math.random() * 4;
    d.className = star ? 'st' : '';
    d.style.cssText = `--x:${Math.random() * 100}%;--dx:${(Math.random() - .5) * 60}px;--dy:${70 + Math.random() * 120}px;--s:${sz}px;--c:${C[i % C.length]};--d:${(Math.random() * .7).toFixed(2)}s;--t:${(1.3 + Math.random() * .9).toFixed(2)}s`;
    box.appendChild(d);
  }
  host.appendChild(box); setTimeout(() => box.remove(), 2600);
}
// on opening: after the greeting fades. Coming back after a while counts as opening again. Timed reminders pop on time while the app is open.
setTimeout(function tryPop(n = 0) { if ($('#welcome') && n < 10) { setTimeout(() => tryPop(n + 1), 700); return; } todoPop(); }, 1800);
document.addEventListener('visibilitychange', () => { if (!document.hidden && lastHidden && Date.now() - lastHidden > 3 * 60e3) { todoPopShown = new Set(); setTimeout(function tp(n = 0) { if ($('#welcome') && n < 10) { setTimeout(() => tp(n + 1), 700); return; } todoPop(); }, 1800); } });
setInterval(() => { if (!document.hidden && todoPopList().length) todoPop(); }, 30e3);

// ================================================================ shared bits
const line = () => { const d = now(); return `יום ${DAY_FULL[d.getDay()]}, ${d.getDate()} ${HE_MONTHS[d.getMonth()]}`; };
const hello = () => `${greet()}${state.name ? ', ' + esc(state.name) : ''}`;
const greet = () => { const h = now().getHours(); return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 16 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב'; };

// one illustration family (soft clay, plum / cream / gold), shown in a rounded tile
const ILL = { books: 'desk', notepad: 'prep', star: 'tools', heart: 'class', clock: 'week', calendar: 'week', cake: 'notebook', medal: 'medal', sunrise: 'school', school: 'school', notebook: 'notebook' };
// which picture belongs to which screen
const TAB_ILL = { sheets: 'prep', rules: 'class', ai: 'prep', seats: 'class', now: 'desk', day: 'week', prep: 'prep', cls: 'class', kids: 'class', class: 'class', friends: 'class', more: 'tools', tools: 'tools', files: 'tools', journal: 'notebook', todos: 'notebook', lists: 'prep', autos: 'notebook', calendar: 'week', bells: 'week', bank: 'desk', msgs: 'notebook', summary: 'medal', grades: 'medal', settings: 'tools', reports: 'notebook' };
const ILLF = new Set(['desk', 'week', 'prep', 'class', 'tools', 'school', 'notebook', 'medal']);
const illFile = name => ILLF.has(name) ? name : ILL[name];
// every picture has a night twin cut out of its cream background (img/ill/dark/*.webp); it loads only when night shows it
const illImg = (name, cls = '') => illFile(name) ? `<span class="ill ${cls}"><img class="ill-l" src="img/ill/${illFile(name)}.jpg" alt="" decoding="async"><img class="ill-d" src="img/ill/dark/${illFile(name)}.webp" alt="" decoding="async" loading="lazy"></span>` : '';
// pictures for empty screens. Until a picture of its own is added to img/ill/, each one falls back to a family picture.
const SLOT_FB = { 'e-todos': 'notebook', 'e-grades': 'medal', 'e-journal': 'notebook', 'e-kids': 'class', 'e-files': 'tools', welcome: 'school' };
const SLOT_EXT = { welcome: 'webp' };
const slotImg = (slot, cls = 'md') => `<span class="ill ${cls}"><img class="ill-l" src="img/ill/${slot}.${SLOT_EXT[slot] || 'jpg'}" data-fb="img/ill/${SLOT_FB[slot]}.jpg" alt="" decoding="async"><img class="ill-d" src="img/ill/dark/${slot}.webp" data-fb="img/ill/dark/${SLOT_FB[slot]}.webp" alt="" decoding="async" loading="lazy"></span>`;
document.addEventListener('error', e => { const t = e.target; if (t && t.tagName === 'IMG' && t.dataset.fb && !t.src.endsWith(t.dataset.fb)) t.src = t.dataset.fb; }, true);
const estate = (slot, title, text, extra = '') => `<div class="estate">${slotImg(slot)}<b>${title}</b>${text ? `<span>${text}</span>` : ''}${extra}</div>`;
function top(title, sub, illus, opts = {}) {
  const dot = state.todos.some(todoDue) || bdOn(now()).length;
  return `<header class="top">
    <div class="brandrow">
      <div class="brand">${opts.back ? `<button class="back" data-go="${opts.back}" aria-label="חזרה">${ic('chevR')}</button>` : ''}${logo('blogo')}<span>Classora${squiggle('s')}</span>${syncDot()}</div>
      <div class="hbtns">
        ${printFor(state.tab) ? `<button class="hb" data-act="printview" aria-label="${esc(printFor(state.tab).label)}" title="${esc(printFor(state.tab).label)}">${ic('printer')}</button>` : ''}
        <button class="hb" data-act="search" aria-label="חיפוש">${ic('search')}</button>
        <button class="hb" data-day="all" aria-label="מערכת">${ic('calendar')}</button>
        <button class="hb" data-go="todos" aria-label="תזכורות">${ic('bell')}${dot ? '<i class="dot"></i>' : ''}</button>
      </div>
    </div>
    <div class="titlerow">
      <div class="tt"><h1>${noEmoji(title)}</h1>${squiggle('t')}<p>${ic('heart', 'h')}<span>${sub}</span></p></div>
      ${(() => { const f = TAB_ILL[state.tab] || illFile(illus); return f ? `<div class="illus">${illImg(f)}</div>` : illus ? `<div class="illus">${art(illus, 'bob')}</div>` : ''; })()}
    </div>
  </header>`;
}
const cardHead = (icon, title, right = '') => `<div class="ch"><span class="chi">${ic(icon)}</span><h3>${title}</h3>${right ? `<span class="chr">${right}</span>` : ''}</div>`;

function ring(left, total, label = 'נשארו') {
  const p = total ? Math.max(0, Math.min(1, 1 - left / total)) : 0;
  return `<div class="ring ${label === 'נשארו' && left <= 5 ? 'soon' : ''}" style="--p:${p}"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" class="rt"/><circle cx="50" cy="50" r="44" class="rv" pathLength="100"/></svg>
    <div class="rin"><small>${label}</small><b>${left}</b><small>דק׳</small></div></div>`;
}

// ================================================================ files
function fileKind(l) {
  const s = (l.text || '') + ' ' + (l.url || '');
  if (/\/folders\/|תיקיי/.test(s)) return 'folder';
  if (/pptx?|מצגת|presentation/i.test(s)) return 'ppt';
  if (/pdf/i.test(l.text || '')) return 'pdf';
  if (/spreadsheets|גאנט|xlsx/.test(s)) return 'sheet';
  return 'doc';
}
function collectFiles(w) {
  const map = new Map();
  for (const d of w.days) for (const p of d.periods) for (const l of p.links) {
    if (!l.url) continue;
    const f = map.get(l.url) || { url: l.url, text: l.text, uses: [] };
    if (l.text.length > f.text.length) f.text = l.text;
    f.uses.push({ d, p });
    map.set(l.url, f);
  }
  return [...map.values()];
}
function fileRow(f, compact, metaOver) {
  const pin = !!state.pins[f.url];
  const u = f.uses && f.uses[0];
  const meta = metaOver != null ? metaOver : u ? `${ic('folder')}${esc(look(u.p).n)} · ${f.uses.length > 2 ? `${f.uses.length} פעמים השבוע` : [...new Set(f.uses.map(x => 'יום ' + DAY_SHORT[x.d.dow]))].join(', ')}` : '';
  return `<div class="file ${compact ? 'compact' : ''}">
    <a href="${esc(f.url)}" target="_blank" rel="noopener">${fileBadge(fileKind(f))}<span class="fx"><b>${esc(f.text)}</b>${meta && !compact ? `<small>${meta}</small>` : ''}</span>${isOff(f.url) ? `<span class="offmark" title="שמור בטלפון">${ic('check')}</span>` : ''}${compact ? ic('chevL', 'chev') : ''}</a>
    ${compact ? '' : `<button class="star ${pin ? 'on' : ''}" data-pin="${esc(f.url)}" data-pintext="${esc(f.text)}" aria-label="נעיצה">${ic(pin ? 'starFill' : 'star')}</button>`}
  </div>`;
}

// ---------------------------------------------------------------- uploaded files
const filesFor = (w, dow, label) => state.files.filter(f => f.ref && f.ref.w === w.id && f.ref.dow === dow && f.ref.label === label);
function upRow(f, compact, metaOver) {
  const ref = f.ref && state.weeks[f.ref.w] ? findPeriodIn(state.weeks[f.ref.w], f.ref.dow, f.ref.label) : null;
  const meta = metaOver != null ? metaOver : compact ? `${fmtSize(f.size)}${f.cloud ? ' · ☁️' : ''}` : `${ref ? esc(ref.title) + ' · יום ' + DAY_SHORT[f.ref.dow] : 'כללי'} · ${fmtSize(f.size)}${f.cloud ? ' · ☁️' : ''}`;
  return `<div class="file ${compact ? 'compact' : ''} up">
    <button class="a" data-openfile="${f.id}">${fileBadge(kindOf(f.name, f.type))}<span class="fx"><b>${esc(f.name.replace(/\.[^.]+$/, ''))}</b><small>${meta}</small></span>${compact ? ic('chevL', 'chev') : ''}</button>
    ${compact ? '' : `<button class="iconbtn" data-filemenu="${f.id}" aria-label="אפשרויות">${ic('dots')}</button>`}
  </div>`;
}
function lessonFiles(w, day, p, onlyOpenable) {
  const ups = filesFor(w, day.dow, p.label);
  const linked = new Map(ups.filter(f => f.linkIdx >= 0).map(f => [f.linkIdx, f]));
  const rows = p.links.map((l, i) => {
    if (l.url) return fileRow({ url: l.url, text: l.text }, true);
    if (linked.has(i)) return upRow(linked.get(i), true);
    return onlyOpenable ? '' : `<div class="file compact off"><span class="a">${fileBadge('doc')}<span class="fx"><b>${esc(l.text)}</b><small>בלי קישור – אפשר להעלות</small></span></span></div>`;
  });
  for (const f of ups) if (!(f.linkIdx >= 0 && p.links[f.linkIdx] && !p.links[f.linkIdx].url)) rows.push(upRow(f, true));
  return rows.join('');
}
function findPeriodIn(w, dow, label) { const d = w.days.find(x => x.dow === dow); return d && d.periods.find(x => x.label === label); }

// ================================================================ NOW
function viewNow(w) {
  const day = todayInWeek(w);
  const t = now();
  const ph = day ? phase(day) : { kind: 'free' };
  const teaser = (t.getDay() === 5 && ph.kind === 'after') || t.getDay() === 6
    ? `<button class="card teaser" data-go="summary">${art('medal')}<span class="grow"><b>סיכום השבוע מוכן</b><small>מה הספקנו, מה עובר הלאה</small></span>${ic('chevL', 'chev')}</button>` : '';
  let h = '';

  if (ph.kind === 'lesson') {
    h += top('עכשיו', `${hello()} · ${line()}`, 'books') + firstSteps();
    h += birthdayBanner();
    h += nowCard(w, day, ph.cur, ph) + quickTools();
    if (!attToday() || ph.cur === day.periods[0]) h += attLine();
    if (ph.next) h += nextCard(day, ph.next, ph.inMin);
  } else if (ph.kind === 'break') {
    h += top('הפסקה', `השיעור הבא ${inText(ph.inMin)}`, 'books');
    h += birthdayBanner();
    h += nowCard(w, day, ph.next, { kind: 'preview', inMin: ph.inMin }) + quickTools();
  } else if (ph.kind === 'before') {
    h += top(hello(), `יום ${day.name} · מתחילים ב־${ph.next.start}`, 'books') + firstSteps();
    h += birthdayBanner();
    h += morningInvite() + attLine() + prepCards(w, day, 'today');
    h += nextCard(day, ph.next, ph.inMin, 'השיעור הראשון') + tipCard();
  } else if (ph.kind === 'after') {
    h += top('סיימת את היום 🎉', line(), 'books');
    h += birthdayBanner() + teaser + morningInvite();
    const S = dayStats(w, day);
    h += `<div class="card bravo hue-gold"><div class="grow"><b>היום הסתיים</b><span>סיימת ${day.periods.length} שיעורים${S.total ? ` ו־${S.done} מתוך ${S.total} משימות` : ''}</span></div>${illImg('medal', 'sm')}</div>`;
    const ng = nextDayGlobal();
    if (ng) h += tomorrowCard(ng.w, ng.d);
    h += howWasCard(w, day);
  } else {
    h += top(t.getDay() === 6 ? 'שבת שלום' : 'יום חופשי', 'אין שיעורים היום', 'books') + firstSteps();
    h += birthdayBanner() + teaser;
    const ng = nextDayGlobal();
    if (ng) h += tomorrowCard(ng.w, ng.d);
  }

  const busy = ['lesson', 'break'].includes(ph.kind);
  if (day && ['lesson', 'break', 'before'].includes(ph.kind)) {
    const ref = ph.next;
    const rest = ref ? day.periods.filter(p => mins(p.start) > mins(ref.start)) : [];
    if (rest.length) h += busy
      ? `<div class="card fold1 hue-lav ${state._restOpen ? 'open' : ''}"><button class="pnh" data-act="restopen"><b>${ic('calendar')} ובהמשך היום</b><span class="cnt">${rest.length}</span>${ic('chevD', 'chev')}</button>${state._restOpen ? rest.map(p => miniRow(w, day, p)).join('') : ''}</div>`
      : `<div class="card">${cardHead('calendar', 'ובהמשך היום')}${rest.map(p => miniRow(w, day, p)).join('')}</div>`;
  }
  h += todayList(busy) + (busy ? '' : planNotes(w));
  const sc = subInboxCard(); // the substitute's update goes right under the header
  if (sc) { const i = h.indexOf('</header>'); h = i >= 0 ? h.slice(0, i + 9) + sc + h.slice(i + 9) : sc + h; }
  return h;
}

function morningInvite() {
  if (state.prefs.mInvite || !wpush.supported || !wpush.checked || wpush.sub) return '';
  const m = autos().find(a => a.kind === 'morning'); if (!m || !m.on) return '';
  return `<div class="card minvite"><span class="chi">${ic('sun')}</span><span class="grow"><b>"בוקר טוב" לטלפון כל בוקר</b><small>ב־${esc(m.time)}: כמה שיעורים, מה להדפיס, מה להביא וימי הולדת – בלי לפתוח את האפליקציה</small></span>
    <span class="mi-btns"><button class="cta" data-act="pushon">הפעלה</button><button class="iconbtn" data-act="minviteno" aria-label="לא עכשיו">${ic('x')}</button></span></div>`;
}
function quickTools() {
  return `<div class="quick q4">
    <button data-act="classmode">${ic('screen')}מצב בכיתה</button>
    <button data-act="cast" class="${cast.on ? 'on' : ''}">${ic('link')}${cast.on ? 'מסך הכיתה ✓' : 'מסך הכיתה'}</button>
    <button data-act="timer">${ic('timer')}טיימר</button>
    <button data-act="picker">${ic('dice')}מי עונה?</button>
    <button data-act="wake" class="${wantAwake ? 'on' : ''}">${ic('sun')}${wantAwake ? 'מסך דלוק ✓' : 'מסך דלוק'}</button>
  </div>`;
}

function nowCard(w, day, p, ph) {
  const id = `${day.dow}:${p.label}`;
  const secs = p.sections;
  const si = Math.min(secs.length - 1, state.sec[id] ?? Math.max(0, Math.min(secs.length - 1, Math.floor((ph.pct || 0) * secs.length))));
  const needs = p.materials.map((m, i) => chk(`m:${id}:${i}`, ck(w, `m:${id}:${i}`), esc(m.text))).join('');
  const files = lessonFiles(w, day, p, true);
  const sub = p.subtitle.split('·').slice(1).join('·').trim();
  return `<article class="card nowc" style="--c:${look(p).c}">
    <div class="nc-top">
      <div class="nc-t">${pill(p)}${p.cls && multiCls() ? `<span class="pill clsp">${esc(p.cls)}</span>` : ''}<h2>${logIcon(w, id)}${esc(p.title)}</h2>${sub ? `<small>${esc(sub)}</small>` : ''}</div>
      ${ph.kind === 'lesson' ? ring(ph.left, ph.len) : ring(ph.inMin, Math.max(ph.inMin, 20), 'בעוד')}
    </div>
    ${p.badges.map(b => `<div class="badge">${esc(b)}</div>`).join('')}
    ${secs.length ? `<div class="segtabs" style="--n:${secs.length};--i:${si}"><span class="segind"></span>
      ${secs.map((s, i) => `<button class="${i === si ? 'on' : ''}" data-sec="${esc(id)}|${i}">${esc(s.label || 'פרטים')}</button>`).join('')}
    </div>
    <div class="secpanel">${esc(secs[si].text)}</div>` : ''}
    ${needs || files ? `<div class="nc-cols ${needs && files ? 'two' : ''}">
      ${needs ? `<div class="sub">${cardHead('check', 'מה צריך?')}${needs}</div>` : ''}
      ${files ? `<div class="sub">${cardHead('folder', 'קבצים')}${files}</div>` : ''}
    </div>` : ''}
    ${p.homework.length ? `<div class="hw">${ic('homework')}<div><b>שיעורי בית</b>${p.homework.map(x => `<div>${esc(x)}</div>`).join('')}</div></div>` : ''}
    ${isDict(p) ? dictBtn(day, p) : ''}
    ${timerHint(p)}
    ${ph.kind === 'lesson' ? lessonNotes(w, day, p) : ''}
    ${ph.kind === 'lesson' ? `<div class="tline">${ic('clock')}<span>${ph.left} דק׳ מתוך ${ph.len} דק׳</span><div class="bar"><span style="--w:${Math.round(ph.pct * 100)}%"></span></div></div>` : ''}
  </article>`;
}

function nextCard(day, p, inMin, title = 'הבא בתור') {
  return `<button class="card nextc hue-lav" data-goto="${day.dow}|${esc(p.label)}">
    <div class="nx-t"><div class="nx-h">${ic('ff')}<b>${title}</b></div>${pill(p)}<h3>${esc(p.title)}</h3><small>${ic('clock')}${inMin != null ? inMinTxt(inMin) : esc(p.start)}</small></div>
    ${art('books', 'nx-art')}
    <span class="circ">${ic('chevL')}</span>
  </button>`;
}

const miniRow = (w, day, p) => `<button class="mrow" data-goto="${day.dow}|${esc(p.label)}"><span class="tpill">${esc(p.start)}</span><span class="grow">${logIcon(w, `${day.dow}:${p.label}`)}${esc(p.title)}</span>${pill(p)}${ic('chevL', 'chev')}</button>`;

function dayStats(w, day) {
  let total = 0, done = 0;
  for (const s of w.prep[day.dow] || []) if (!/שיעורי בית/.test(s.title)) s.items.forEach((_, i) => { total++; if (ck(w, `p:${day.dow}:${s.title}:${i}`)) done++; });
  return { total, done };
}

function tomorrowCard(w, nd) {
  const first = nd.periods[0];
  const pr = (w.prep[nd.dow] || []).find(s => /ערב|הדפסה/.test(s.title));
  const br = (w.prep[nd.dow] || []).find(s => /להכין|להביא/.test(s.title));
  const links = nd.periods.flatMap(p => p.links).filter(l => l.url);
  const file = links.find(l => fileKind(l) === 'ppt') || links[0];
  const isTomorrow = sameDay(dayDate(w, nd), addDays(now(), 1));
  const row = (icon, label, val, attrs, hue) => `<button class="trow ${hue}${hue === 'hue-lav' ? ' lead' : ''}" ${attrs}><span class="tri">${icon}</span><span class="grow">${label} ${val}</span>${ic('chevL', 'chev')}</button>`;
  return `<div class="card tmrw hue-lav">
    ${cardHead('calendar', isTomorrow ? 'מחר מחכה לך' : `יום ${nd.name} מחכה לך`)}
    ${first ? row(ic('alarm'), `<span class="tpill">${esc(first.start)}</span>`, esc(first.title), `data-goto="${nd.dow}|${esc(first.label)}" data-gowk="${w.id}"`, 'hue-lav') : ''}
    ${pr && pr.items.length ? row(ic('printer'), '<b>להדפיס בבוקר:</b>', `${pr.items.length} פריטים`, `data-pday="${nd.dow}" data-gowk="${w.id}"`, 'hue-blue') : ''}
    ${br && br.items.length ? row(ic('backpack'), '<b>להביא:</b>', esc(br.items.slice(0, 2).map(i => i.text.split('–')[0].trim()).join(', ')) + (br.items.length > 2 ? ` ועוד ${br.items.length - 2}` : ''), `data-pday="${nd.dow}" data-gowk="${w.id}"`, 'hue-sage') : ''}
    ${dayUrls(nd).length ? (() => { const n = dayUrls(nd).length, k = dayUrls(nd).filter(isOff).length; return k === n ? `<div class="offline-ok">${ic('check')} ${n} הקבצים של ${isTomorrow ? 'מחר' : 'יום ' + nd.name} שמורים בטלפון – ייפתחו גם בלי אינטרנט</div>` : `<button class="offline-btn" data-offday="${w.id}|${nd.dow}">${ic('upload')} שמירת ${n} הקבצים בטלפון (לשימוש בלי אינטרנט)</button>`; })() : ''}
    ${file ? `<a class="trow hue-apr" href="${esc(file.url)}" target="_blank" rel="noopener"><span class="tri">${fileBadge(fileKind(file))}</span><span class="grow"><b>קובץ חשוב:</b> ${esc(file.text)}</span>${ic('chevL', 'chev')}</a>` : ''}
  </div>`;
}

function howWasCard(w, day) {
  const n = day.periods.filter(p => getLog(w, `${day.dow}:${p.label}`)).length;
  return `<div class="card hue-sage">${cardHead('flag', 'איך היה היום?', `<span class="cnt ${n === day.periods.length ? 'all' : ''}">${n}/${day.periods.length}</span>`)}
    ${day.periods.map(p => `<div class="logline"><span class="grow">${esc(p.title)}</span>${logRow(w, `${day.dow}:${p.label}`, true)}</div>`).join('')}
    <p class="hint">חלקית / לא הספקנו? פותחים את השיעור ב"השבוע" ומוסיפים מה נשאר.</p></div>`;
}

// ================================================================ WEEK
function currentSelDay(w) {
  if (state.dayDow === 'all') return 'all';
  if (state.dayDow != null && w.days.some(d => d.dow === state.dayDow)) return state.dayDow;
  const t = todayInWeek(w);
  if (t) return t.dow;
  return (upcomingDay(w) || w.days[0]).dow;
}

function dayChips(w, sel, attr = 'data-day', withGrid = true) {
  const today = todayInWeek(w);
  return `<div class="dchips">${[0, 1, 2, 3, 4, 5].map(dow => {
    const d = w.days.find(x => x.dow === dow);
    const cake = d && state.kids.length && bdOn(dayDate(w, d)).length ? '<i class="dcake">🎂</i>' : '';
    return `<button class="dc ${sel === dow ? 'on' : ''} ${today && today.dow === dow ? 'today' : ''}" ${attr}="${dow}" ${!d ? 'disabled' : ''}>${cake}${DAY_SHORT[dow]}<small>${d ? esc(d.date) : 'חופש'}</small></button>`;
  }).join('')}${withGrid ? `<button class="dc grid ${sel === 'all' ? 'on' : ''}" data-day="all" aria-label="מערכת">${ic('grid')}<small>מערכת</small></button>` : ''}</div>`;
}

function viewDay(w) {
  const sel = currentSelDay(w);
  let h = top('השבוע', `${esc(w.number ? 'שבוע ' + w.number : 'השבוע')}${w.cls ? ' · ' + esc(w.cls) : ''} · <bdi dir="ltr">${esc(w.range || '')}</bdi>`, 'heart') + weekNav(w);
  if (sel === 'all') {
    h += `<div class="card daypick">${dayChips(w, sel)}</div>`;
    h += `<div class="card gridcard">${gridView(w)}</div><p class="hint">לוחצים על שיעור כדי לפתוח אותו</p>` + bdCard(7, 'ימי הולדת בשבוע הקרוב');
    h += `<button class="addbtn" data-printweek="${esc(w.id)}">${ic('printer')} הדפסת התכנון השבועי</button>`;
    return h;
  }
  const day = w.days.find(d => d.dow === sel);
  const isToday = todayInWeek(w) === day;
  const ph = isToday ? phase(day) : null;
  const left = isToday && ph.kind !== 'after' ? day.periods.filter(p => p.start && (mins(p.end) ?? mins(p.start) + 45) > nowMin()).length : null;
  h += `<div class="card daypick">
    <div class="dp-pills">${isToday ? `<button class="spill wk ${wantAwake ? 'on' : ''}" data-act="wake">${ic('sun')}${wantAwake ? 'מסך דלוק ✓' : 'מסך דלוק'}</button>` : ''}<span class="spill">${ic('sun')}יום ${day.name} · ${day.date}</span><span class="spill">${ic('calendar')}${left != null ? `עוד ${left} שיעורים` : `${day.periods.length} שיעורים`}</span></div>
    ${dayChips(w, sel)}
  </div>`;
  const bd = state.kids.length ? bdOn(dayDate(w, day)) : [];
  if (bd.length) h += `<div class="card bday small">${art('cake', 'bob')}<div><b>יום הולדת ל${esc(names(bd))} 🎉</b></div></div>`;
  if (multiCls()) h += `<div class="fchips clsfilter"><button class="fc ${!state.clsFilter ? 'on' : ''}" data-clsf="">כל הכיתות</button>${state.classes.map(c => `<button class="fc ${state.clsFilter === c.name ? 'on' : ''}" data-clsf="${esc(c.name)}">${esc(c.name)}</button>`).join('')}</div>`;
  h += `<div class="lessons" data-swipe>${day.periods.filter(p => !state.clsFilter || !p.cls || p.cls === state.clsFilter).map(p => lessonRow(w, day, p, ph)).join('') || `<div class="card empty"><p>אין שיעורים ביום הזה בתכנון.</p><p class="hint">אם זו טעות – מעלים שוב את ה־PDF של השבוע (עוד ← להעלות תכנון)</p></div>`}</div>`;
  h += `<button class="addbtn" data-edit="${day.dow}|">${ic('plus')} הוספת שיעור ליום ${esc(day.name)}</button>`;
  const hw = day.periods.filter(p => p.homework.length);
  if (hw.length) h += `<div class="card">${cardHead('homework', 'שיעורי בית היום')}${hw.map(p => `<div class="note"><b>${esc(p.title)}</b><span>${esc(p.homework.join(' · '))}</span></div>`).join('')}</div>`;
  h += `<button class="addbtn" data-printweek="${esc(w.id)}">${ic('printer')} הדפסת התכנון השבועי</button>`;
  h += `<button class="addbtn" data-subday="${day.dow}">${ic('users')} קישור למורה מחליפה ליום ${esc(day.name)}</button>`;
  h += teamCard(w);
  return h;
}

const SEC_ICON = l => /פתיחה/.test(l) ? 'target' : /גוף/.test(l) ? 'layers' : /סיום/.test(l) ? 'flag' : /תזכורת/.test(l) ? 'bell' : /מפגש/.test(l) ? 'users' : /מתמטיקה|אני עושה/.test(l) ? 'calc' : /הכתבה|מילים/.test(l) ? 'pencil' : 'sparkle';

function lessonRow(w, day, p, ph) {
  const id = `${day.dow}:${p.label}`;
  const isNow = ph && ph.cur === p;
  const open = state.open[id] ?? isNow;
  const sub = p.subtitle.split('·').slice(1).join('·').trim();
  return `<article class="lrow ${open ? 'open' : ''} ${isNow ? 'now' : ''}" style="--c:${look(p).c}" data-id="${esc(id)}">
    <button class="lr-h" data-toggle="${esc(id)}" aria-expanded="${open}">
      ${pill(p)}
      <span class="lr-t"><b>${logIcon(w, id)}${p.cls && multiCls() ? `<i class="clsb">${esc(p.cls)}</i>` : ''}${esc(p.title)}</b><small class="lr-time">${esc(p.start)}${p.end ? '–' + esc(p.end) : ''}${isNow ? ' <i class="live">עכשיו</i>' : ''}</small></span>
      <span class="circ">${ic('chevD')}</span>
    </button>
    <div class="lr-b"><div class="lr-in">
      ${sub || p.sections.length ? `<div class="inner">
        ${sub ? `<div class="srow"><span class="si">${ic('sparkle')}</span><span>${esc(sub)}</span></div>` : ''}
        ${p.sections.map(s => `<div class="srow"><span class="si">${ic(SEC_ICON(s.label))}</span><span>${s.label ? `<b>${esc(s.label)}:</b> ` : ''}${esc(s.text)}</span></div>`).join('')}
      </div>` : ''}
      ${p.badges.map(b => `<div class="badge">${esc(b)}</div>`).join('')}
      ${p.materials.length ? `<div class="sub">${cardHead('check', 'מה צריך?')}${p.materials.map((m, i) => chk(`m:${id}:${i}`, ck(w, `m:${id}:${i}`), esc(m.text))).join('')}</div>` : ''}
      ${p.homework.length ? `<div class="hw">${ic('homework')}<div><b>שיעורי בית</b>${p.homework.map(x => `<div>${esc(x)}</div>`).join('')}</div></div>` : ''}
      <div class="sub">${cardHead('folder', 'קבצים')}${lessonFiles(w, day, p)}
        <button class="addrow" data-attach="${esc(day.dow + '|' + p.label)}">${ic('plus')} הוספת קובץ לשיעור</button></div>
      ${isDict(p) ? dictBtn(day, p) : ''}
      ${lessonNotes(w, day, p)}
      ${timerHint(p)}
      ${logRow(w, id, false)}
      <div class="btnrow lrow-acts"><button class="editbtn" data-edit="${esc(day.dow + '|' + p.label)}">${ic('pencil')} עריכת השיעור</button><button class="editbtn" data-banksave="${esc(day.dow + '|' + p.label)}">${ic('star')} למאגר</button><button class="editbtn" data-sharelesson="${esc(day.dow + '|' + p.label)}">${ic('upload')} שיתוף</button></div>
    </div></div>
  </article>`;
}

function gridView(w) {
  const labels = [];
  for (const d of w.days) for (const p of d.periods) if (!labels.includes(p.label)) labels.push(p.label);
  labels.sort((a, b) => (a === 'בוקר' ? -1 : b === 'בוקר' ? 1 : (parseFloat(a) || 99) - (parseFloat(b) || 99)));
  const days = [0, 1, 2, 3, 4, 5].map(dow => w.days.find(d => d.dow === dow) || { dow, off: true, periods: [] });
  const today = todayInWeek(w);
  let h = `<div class="grid" style="--cols:${days.length}"><div class="gh"></div>`;
  h += days.map(d => `<div class="gh ${today && today.dow === d.dow ? 'today' : ''} ${d.off ? 'off' : ''}">${DAY_SHORT[d.dow]}${!d.off && bdOn(dayDate(w, d)).length ? '🎂' : ''}<small>${esc(d.date || 'חופש')}</small></div>`).join('');
  for (const lb of labels) {
    h += `<div class="gl">${lb === 'בוקר' ? ic('sun') : esc(lb)}</div>`;
    for (const d of days) {
      const p = d.periods.find(x => x.label === lb);
      h += p ? `<button class="gc" style="--c:${look(p).c}" data-goto="${d.dow}|${esc(lb)}">${logIcon(w, `${d.dow}:${lb}`)}<span>${esc(p.title)}</span></button>` : `<div class="gc empty"></div>`;
    }
  }
  return h + '</div>';
}

// ================================================================ PREP
function prepDay(w) {
  if (state.prepDow != null && w.days.some(d => d.dow === state.prepDow)) return w.days.find(d => d.dow === state.prepDow);
  const t = todayInWeek(w);
  if (t && phase(t).kind === 'after') return nextSchoolDay(w, t.dow) || t;
  return t || upcomingDay(w) || w.days[0];
}
const SEC_HUE = t => /ערב|הדפסה/.test(t) ? 'hue-blue' : /להכין|להביא/.test(t) ? 'hue-sage' : /שיעורי בית/.test(t) ? 'hue-apr' : 'hue-gold';
const SEC_LOOK = t => /ערב|הדפסה/.test(t) ? ['printer', 'להדפיס בבוקר'] : /להכין|להביא/.test(t) ? ['backpack', 'להכין / להביא'] : /שיעורי בית/.test(t) ? ['homework', 'שיעורי בית שניתנים'] : ['check', t];

function prepSectionCard(w, day, s, si) {
  const [icon, title] = SEC_LOOK(s.title);
  const hwSec = /שיעורי בית/.test(s.title);
  const edit = state.prepEdit && state.tab === 'prep';
  const items = s.items.map((it, i) => {
    const k = `p:${day.dow}:${s.title}:${i}`;
    return edit
      ? `<div class="erow1"><input class="litem" data-prepitem="${day.dow}|${si}|${i}" value="${esc(it.text)}"><button class="iconbtn" data-delprep="${day.dow}|${si}|${i}" aria-label="מחיקה">${ic('trash')}</button></div>`
      : it.url
        ? chk(k, ck(w, k), `<button class="pfile" data-printitem="${day.dow}|${si}|${i}">${ic(/שכפול/.test(it.text) ? 'layers' : 'printer')}<span>${esc(it.text)}</span>${ic('chevL', 'chev')}</button>`, '')
        : chk(k, ck(w, k), `${esc(it.text)}${it.period ? ` <small class="tpill">שעה ${esc(it.period)}</small>` : ''}`, hwSec ? '' : miniArt(it.text));
  }).join('');
  return `<div class="card prep ${SEC_HUE(s.title)}">${cardHead(icon, title, `<span class="cnt">${s.items.length} ${hwSec ? 'פריטים' : 'משימות'}</span>`)}${items}
    ${edit ? `<form class="addtodo" data-addprep="${day.dow}|${si}"><input name="t" placeholder="פריט חדש…" autocomplete="off"><button aria-label="הוספה">${ic('plus')}</button></form>` : ''}
  </div>`;
}
function prepCards(w, day, mode) {
  return (w.prep[day.dow] || []).map((s, i) => [s, i]).filter(([s]) => mode !== 'today' || !/שיעורי בית/.test(s.title))
    .map(([s, i]) => prepSectionCard(w, day, s, i)).join('');
}

// ---------------------------------------------------------------- tasks the plan doesn't spell out
// Reads each lesson (its text, files and materials) and suggests what to print, bring and check.
// Nothing is added on its own: suggestions wait in "להכין" for a tap (✓ add / ✕ not needed).
const SUG_WORDS = [
  [/מספריים/, 'מספריים'], [/דבק/, 'דבק'], [/צבעים|טושים|מרקר/, 'צבעים / טושים'], [/בדידים/, 'בדידים'], [/קוביות/, 'קוביות'],
  [/לוח(?:ות)?\s*מחיק/, 'לוחות מחיקים + טושים'], [/מעטפ/, 'מעטפות'], [/פלסטלינה/, 'פלסטלינה'], [/שעון/, 'שעון לכיתה'], [/מטבעות|כסף/, 'מטבעות / כסף משחק'],
  [/סרגל/, 'סרגלים'], [/פתקים|פתקיות|פוסט.?איט/, 'פתקיות'], [/בריסטול|גיליון גדול/, 'בריסטול'], [/רמקול|שיר|סרטון|וידאו|יוטיוב/, 'רמקול / סאונד עובד'],
];
const normT = t => String(t || '').replace(/[^\u05D0-\u05EAa-z0-9]/gi, '');
function prepSuggestions(w, day) {
  const have = (w.prep[day.dow] || []).flatMap(sc => sc.items);
  const haveTxt = have.map(i => normT(i.text)).join('|'), haveUrl = new Set(have.map(i => i.url).filter(Boolean));
  const off = new Set(((w.sugOff || {})[day.dow]) || []);
  const out = [], seen = new Set();
  const add = (key, kind, text, p, url) => {
    const k = normT(key);
    if (!k || seen.has(k) || off.has(k) || (url && haveUrl.has(url)) || haveTxt.includes(normT(key))) return;
    seen.add(k); out.push({ k, kind, text, period: p.label, lesson: p.title, url: url || '' });
  };
  const n = classSize(w);
  // the plan already has one file with all of the day's printing -> don't list each page again
  const printFileDay = have.some(i => /קובץ ההדפסות|🖨/.test(i.text));
  const haveAll = have.map(i => i.text).join(' ');
  const forPeriod = lb => have.filter(i => String(i.period || '') === String(lb)).map(i => i.text).join(' ');
  const copies = t => /למורה|מפתח|תשובות|מצגת/.test(t) ? '' : /שכפול|דף|דפי|עבודה|טקסט|מבדק|תלמיד|כרטיס/.test(t) && n ? ` – ${n} עותקים` : '';
  for (const p of day.periods) {
    const T = `${p.title} ${p.subtitle} ${p.badges.join(' ')} ${p.sections.map(x => x.label + ' ' + x.text).join(' ')}`;
    const pp = forPeriod(p.label);
    for (const l of p.links) {
      if (!l.url) continue;
      const k = fileKind(l);
      if ((k === 'pdf' || k === 'doc') && !printFileDay && !/מצגת/.test(l.text)) add(l.text, 'print', `להדפיס: ${l.text}${copies(l.text)}`, p, l.url);
      else if ((k === 'ppt' || k === 'slides' || /מצגת/.test(l.text)) && !/מקרן|מצגת/.test(pp)) add('מקרן ' + l.text, 'check', `מקרן + מצגת: ${l.text}`, p, l.url);
      else if (/youtu/.test(l.url)) add('סרטון ' + l.text, 'check', `לבדוק שהסרטון עובד: ${l.text}`, p, l.url);
    }
    for (const m of p.materials) add(m.text, 'bring', m.text, p);
    if (/דפ(?:י|ף)\s*עבודה/.test(T) && !p.links.some(l => /pdf|doc/.test(fileKind(l)))) add('דף עבודה ' + p.title, 'print', `לשכפל דף עבודה${n ? ` – ${n} עותקים` : ''}`, p);
    const bk = T.match(/חוברת\s+["״]?([\u05D0-\u05EA][^"״,.·:]{1,24})/); if (bk) add('חוברת ' + bk[1], 'bring', `חוברת ${bk[1].trim()}`, p);
    for (const [re, txt] of SUG_WORDS) if (re.test(T) && !re.test(haveAll)) add(txt, txt.startsWith('רמקול') ? 'check' : 'bring', txt, p);
    if (isDict(p)) add('רשימת מילים להכתבה', 'check', 'רשימת המילים להכתבה מוכנה', p);
    if (/מצגת|מקרן/.test(T) && !/מקרן|מצגת/.test(pp) && !p.links.some(l => /ppt|slides/.test(fileKind(l)) || /מצגת/.test(l.text))) add('מקרן', 'check', 'מקרן מוכן', p);
  }
  return out;
}
const SUG_KIND = { print: ['printer', 'להדפיס'], bring: ['backpack', 'להביא'], check: ['sparkle', 'לבדוק'] };
function sugCard(w, day) {
  const sg = prepSuggestions(w, day); state._sug = sg;
  if (!sg.length) return '';
  return `<div class="card sugcard">${cardHead('sparkle', 'הצעות מתוך השיעורים', `<button class="linkbtn" data-sugall="${day.dow}">להוסיף הכל</button>`)}
    <p class="hint">גזרתי מהתיאור, מהקבצים ומהחומרים של השיעורים – לא כתוב ברשימה. + מוסיף לרשימה, ✕ לא צריך.</p>
    ${sg.map((x, i) => `<div class="sugrow"><span class="sugk">${ic(/מקרן|מצגת/.test(x.text) ? 'screen' : SUG_KIND[x.kind][0])}</span><span class="grow"><b>${esc(x.text)}</b><small>${esc(SUG_KIND[x.kind][1])} · ${esc(x.lesson.length > 30 ? x.lesson.slice(0, 28) + '…' : x.lesson)}${x.period ? ` · ${/^\d+$/.test(x.period) ? 'שעה ' : ''}${esc(x.period)}` : ''}</small></span>
      <button class="iconbtn" data-sugno="${day.dow}|${i}" aria-label="לא צריך">${ic('x')}</button><button class="iconbtn plus" data-sugok="${day.dow}|${i}" aria-label="להוסיף">${ic('plus')}</button></div>`).join('')}
  </div>`;
}
function sugAccept(w, dow, list) {
  const secs = w.prep[dow] = w.prep[dow] || [];
  const sec = kind => {
    const want = kind === 'print' ? /הדפס|להדפיס|שכפול/ : /להכין|להביא/;
    let s = secs.find(x => want.test(x.title));
    if (!s) { s = { title: kind === 'print' ? 'להדפיס' : 'להכין / להביא', icon: '', items: [] }; if (kind === 'print') secs.unshift(s); else secs.push(s); }
    return s;
  };
  for (const x of list) sec(x.kind).items.push({ text: x.text, period: x.period, ...(x.url ? { url: x.url } : {}) });
}
function viewPrep(w) {
  const day = prepDay(w);
  let h = top('להכין', 'הכנה מסודרת ליום הלימודים – כדי שהכל יהיה מוכן ובזמן', 'notepad') + weekNav(w);
  h += `<div class="card daypick">${dayChips(w, day.dow, 'data-pday', false)}</div>`;
  if (!w.prep[day.dow] || !w.prep[day.dow].length) {
    w.prep[day.dow] = [{ title: 'להכין / להביא', icon: '', items: day.periods.flatMap(p => p.materials.map(m => ({ text: m.text, period: p.label }))) }];
  }
  const S = dayStats(w, day);
  h += `<div class="card progress">
    <div class="pg-h"><span class="spill">${ic('target')}התקדמות יום ${esc(day.name)}</span><b><span class="num">${S.done}</span> מתוך ${S.total} הושלמו</b></div>
    ${streak() > 1 ? `<div class="streak">🔥 ${streak()} ימים ברצף שהכל היה מוכן</div>` : ''}
    <div class="bar big"><span style="--w:${S.total ? S.done / S.total * 100 : 0}%"></span></div>
  </div>`;
  h += sugCard(w, day);
  h += prepCards(w, day, 'all');
  if (state.prepEdit) h += `<div class="card">${cardHead('plus', 'רשימה חדשה ליום ' + esc(day.name))}<form class="addtodo" data-prepnew="${day.dow}"><input name="t" placeholder="למשל: לבדוק לפני היציאה" autocomplete="off"><button aria-label="הוספה">${ic('plus')}</button></form></div>`;
  h += `<button class="addbtn" data-act="prepedit">${ic(state.prepEdit ? 'check' : 'pencil')} ${state.prepEdit ? 'סיימתי לערוך' : 'עריכת הרשימות'}</button>`;
  const left = S.total - S.done;
  h += left
    ? `<div class="card almost"><div class="grow"><b>נשארו ${left} משימות</b><span>להכנת יום ${esc(day.name)}</span></div>${art('mountain')}</div>`
    : `<div class="card almost done"><div class="grow"><b>הכל מוכן! 🎉</b><span>${g('את מוכנה', 'אתה מוכן')} ליום ${esc(day.name)}</span></div>${art('star', 'wiggle')}</div>`;
  return h;
}

// ================================================================ FILES
function viewFiles(w) {
  const files = collectFiles(w);
  const q = state.q.trim(), mode = state.fgroup || 'day';
  const kindWord = f => ({ ppt: 'מצגת', folder: 'תיקייה', sheet: 'טבלה', pdf: 'pdf' }[fileKind(f)] || 'דף מסמך');
  const refP = f => f.ref && state.weeks[f.ref.w] ? findPeriodIn(state.weeks[f.ref.w], f.ref.dow, f.ref.label) : null;
  let h = top('קבצים', 'כל הקבצים של הכיתה במקום אחד, נגישים ומהירים', 'folder');
  h += `<button class="cta upl" data-act="uploadfiles">${ic('upload')} העלאת קבצים</button><p class="hint">אני אזהה לבד לאיזה שיעור כל קובץ שייך ✨<br>מהדרייב: "עיון" ← Google Drive</p>`;
  h += `<label class="search">${ic('search')}<input id="fq" type="search" placeholder="חיפוש קובץ" value="${esc(state.q)}"></label>`;
  // ---- search: one flat list
  if (q) {
    const hit = files.filter(f => (f.text + ' ' + f.uses.map(u => u.p.title + ' ' + look(u.p).n).join(' ') + ' ' + kindWord(f)).includes(q));
    const ups = state.files.filter(f => (f.name + ' ' + ((refP(f) || {}).title || '')).includes(q));
    h += hit.length + ups.length
      ? `<div class="card fgrp open">${cardHead('search', `תוצאות ל"${esc(q)}"`, `<span class="cnt">${hit.length + ups.length}</span>`)}${hit.map(f => fileRow(f)).join('')}${ups.map(f => upRow(f)).join('')}</div>`
      : `<p class="hint">לא מצאתי "${esc(q)}" 🤔</p>`;
    return h;
  }
  // ---- pinned
  const pinned = Object.entries(state.pins).map(([url, text]) => files.find(f => f.url === url) || { url, text, uses: [] });
  if (pinned.length) h += `<div class="card pinned">${cardHead('starFill', 'תמיד בשלוף')}${pinned.map(f => fileRow(f)).join('')}</div>`;
  // ---- groups
  h += `<div class="seg fseg">${[['day', 'calendar', 'לפי יום'], ['subj', 'books', 'לפי מקצוע'], ['print', 'printer', 'להדפסה']].map(([v, i, l]) => `<button class="${mode === v ? 'on' : ''}" data-fgroup="${v}">${ic(i)}${l}</button>`).join('')}</div>`;
  const groups = []; // {key, title, sub, rows:[html]}
  const grp = (key, title, sub) => { let g = groups.find(x => x.key === key); if (!g) groups.push(g = { key, title, sub, rows: [] }); return g; };
  const weekUps = state.files.filter(f => f.ref && f.ref.w === w.id);
  const otherUps = state.files.filter(f => !(f.ref && f.ref.w === w.id)).sort((a, b) => (a.added < b.added ? 1 : -1));
  const today = todayInWeek(w) || upcomingDay(w);
  if (mode === 'day') {
    for (const d of w.days) {
      const g = grp('d' + d.dow, `יום ${d.name}`, d === today ? (todayInWeek(w) ? 'היום' : 'הבא') : '');
      const seen = new Set();
      for (const p of d.periods) {
        for (const l of p.links) if (l.url && !seen.has(l.url)) { seen.add(l.url); const f = files.find(x => x.url === l.url); if (f) g.rows.push(fileRow(f, false, `${esc(p.title)}${p.start ? ' · ' + p.start : ''}`)); }
        for (const f of weekUps.filter(x => x.ref.dow === d.dow && x.ref.label === p.label)) g.rows.push(upRow(f, false, `${esc(p.title)} · ${fmtSize(f.size)}`));
      }
    }
  } else if (mode === 'subj') {
    for (const f of files) grp('s' + look(f.uses[0].p).n, look(f.uses[0].p).n).rows.push(fileRow(f, false, [...new Set(f.uses.map(x => 'יום ' + DAY_SHORT[x.d.dow]))].join(', ')));
    for (const f of weekUps) { const p = refP(f); grp('s' + (p ? look(p).n : 'כללי'), p ? look(p).n : 'כללי').rows.push(upRow(f, false, `יום ${DAY_SHORT[f.ref.dow]} · ${fmtSize(f.size)}`)); }
    groups.sort((a, b) => b.rows.length - a.rows.length);
  } else {
    for (const d of w.days) {
      const g = grp('p' + d.dow, `יום ${d.name}`, d === today ? (todayInWeek(w) ? 'היום' : 'הבא') : '');
      (w.prep[d.dow] || []).forEach((sc, si) => sc.items.forEach((it, i) => {
        if (!it.url) return;
        const k = `p:${d.dow}:${sc.title}:${i}`, done = ck(w, k);
        g.rows.push(`<button class="pfile prow ${done ? 'done' : ''}" data-printitem="${d.dow}|${si}|${i}">${ic(/שכפול/.test(it.text) ? 'layers' : 'printer')}<span class="grow"><b>${esc(it.text)}</b><small>${esc(sc.title)}${done ? ' · הודפס ✓' : ''}</small></span>${ic('chevL', 'chev')}</button>`);
      }));
    }
  }
  if (mode !== 'print' && otherUps.length) grp('other', 'קבצים כלליים ומשבועות אחרים').rows.push(...otherUps.map(f => upRow(f)));
  const shown = groups.filter(g => g.rows.length);
  const firstOpen = (shown.find(g => g.sub) || shown[0] || {}).key;
  for (const g of shown) {
    const open = state.fopen && g.key in state.fopen ? state.fopen[g.key] : g.key === firstOpen;
    h += `<div class="card fgrp ${open ? 'open' : ''}">
      <button class="fgh" data-fopen="${esc(g.key)}"><b>${esc(g.title)}</b>${g.sub ? `<em class="today">${g.sub}</em>` : ''}<span class="cnt">${g.rows.length}</span>${ic('chevD', 'chev')}</button>
      ${open ? `<div class="fgb">${g.rows.join('')}</div>` : ''}
    </div>`;
  }
  if (!shown.length) h += `<div class="card">${estate('e-files', mode === 'print' ? 'אין קבצים להדפסה' : 'עוד אין קבצים לשבוע הזה', mode === 'print' ? 'בשבוע הזה אין קבצי הדפסה עם קישור.' : 'קבצים מהתכנון השבועי (קישורים ב־PDF) יופיעו כאן לבד.')}</div>`;
  if (!pinned.length) h += `<p class="hint">טיפ: לוחצים על ☆ ליד קובץ – והוא יישאר תמיד למעלה.</p>`;
  return h;
}


// why a file could not be read – so the message says what to do, and a report carries the details
async function fileDiag(f, isPdf) {
  const d = { name: f.name, type: f.type || '?', size: f.size, err: f._err || '' };
  if (!isPdf || !f.size) return d;
  try {
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    d.pages = doc.numPages; let txt = '';
    for (let i = 1; i <= Math.min(2, doc.numPages); i++) txt += (await (await doc.getPage(i)).getTextContent()).items.map(x => x.str).join(' ');
    d.chars = txt.replace(/\s+/g, '').length; d.start = txt.replace(/\s+/g, ' ').trim().slice(0, 80);
  } catch (x) { d.err = d.err || String(x && (x.name || x.message) || x); }
  return d;
}
function diagReason(d) {
  if (!d) return '';
  if (!d.size) return 'הקובץ הגיע ריק (0KB). זה קורה כשהקובץ עוד לא ירד לטלפון מווטסאפ או מ־iCloud – פותחים אותו פעם אחת, שומרים שוב ב"קבצים" ומעלים מחדש.';
  if (/Password/i.test(d.err)) return 'הקובץ מוגן בסיסמה. צריך לשמור אותו מחדש בלי סיסמה.';
  if (/Invalid|Missing|Corrupt|FormatError/i.test(d.err)) return 'הקובץ פגום או שלא ירד עד הסוף. כדאי לשמור אותו שוב ולנסות.';
  if (d.pages && d.chars != null && d.chars < 40) return 'זה PDF של תמונה – צילום מסך, סריקה או "הדפסה כתמונה" – ואין בו טקסט שאפשר לקרוא. צריך את הקובץ המקורי (למשל זה שיוצא מ־Word, Google Docs או Canva כ־PDF רגיל).';
  return 'הקובץ נקרא, אבל המבנה שלו שונה מהתכנונים שאני מכירה.';
}
const diagText = d => d ? `קובץ: ${d.name} · ${d.type} · ${Math.round(d.size / 1024)}KB${d.pages != null ? ` · ${d.pages} עמודים · ${d.chars} תווים` : ''}${d.err ? ` · שגיאה: ${d.err}` : ''}${d.start ? `\nתחילת הטקסט: ${d.start}` : ''}` : '';

// ================================================================ dictation: shuffle the word order
const isDict = p => /הכתבה/.test(`${p.title} ${p.subtitle} ${p.sections.map(s => s.label + ' ' + s.text).join(' ')}`) || findDictation({ id: '', days: [{ dow: 0, name: '', periods: [p] }] }).some(x => x.kind === 'this');
const splitWords = t => String(t || '').split(/[,،·\n]+|\s[–-]\s/).map(x => x.trim().replace(/^[^:]{1,30}:\s*/, '').replace(/^["״']|["״']$/g, '')).filter(x => x && x.length < 40);
// words out of a plan line: the "·"-part that is a comma list (so "שָׁלַח, לָקַח · תרגול לפי האותיות" gives only the words)
function wordsFrom(t) {
  const segs = String(t || '').split(/\s·\s|\n/), best = segs.reduce((a, x) => ((x.match(/[,،]/g) || []).length > (a.match(/[,،]/g) || []).length ? x : a), '');
  return splitWords((best.match(/[,،]/g) || []).length >= 2 ? best : t);
}
const dictTopic = p => (String(p.title).match(/הכתבה\s*[–\-:]\s*(.+)$/) || [])[1] || '';
// every word list the week knows: this week's dictation lesson(s), the words handed out last week, and the ones for next week
function dictLists(w) {
  if (!w) return [];
  const F = findDictation(w), same = (a, b) => a.join('|') === b.join('|');
  const name = x => x.topic || (x.dow >= 0 ? (dictTopic(findPeriodIn(w, x.dow, x.label) || { title: '' }) || 'הכתבה') : 'מהתזכורות');
  const out = F.filter(x => x.kind === 'this').map(x => ({ key: x.key, name: name(x), when: x.dow >= 0 ? `יום ${x.day}` : 'השבוע', words: x.words }));
  const prev = sortedWeeks().filter(x => x.id < w.id).pop(), pn = dictNext(prev);
  if (pn.words.length && !out.some(o => same(o.words, pn.words))) out.push({ key: `${w.id}:prev`, name: pn.topic || 'המילים שחולקו', when: 'מהשבוע שעבר', words: pn.words });
  for (const x of F.filter(y => y.kind === 'next')) if (!out.some(o => same(o.words, x.words))) out.push({ key: x.key + ':next', name: x.topic || 'המילים הבאות', when: 'לשבוע הבא', words: x.words });
  return out;
}
const dictBtn = (day, p) => `<button class="cta soft dictbtn" data-dict="${esc(day.dow + '|' + p.label)}">${ic('dice')} הגרלת סדר המילים להכתבה</button>`;
// the words for NEXT week's dictation: a notes block titled "הכתבה", or a line in a lesson such as
// "מחלקים את המילים לשבוע הבא – ריבוי זוגי: מִשְׁקָפַיִם, אוֹפַנַּיִם…" (topic before the colon, words after it)
function dictNext(w) {
  if (!w) return { topic: '', words: [] };
  const fx = findDictation(w).find(x => x.kind === 'next'); if (fx) return { topic: fx.topic, words: fx.words };
  const n = (w.notes || []).find(x => /הכתבה/.test(x.label) && splitWords(x.text).length >= 3 && x.text.length < 600);
  if (n) return { topic: (n.label.split('·')[1] || (n.text.match(/^\s*([^:\n,]{2,30}):/) || [])[1] || '').trim(), words: wordsFrom(n.text) };
  const re = /מילים\s+(?:להכתבה\s+)?(?:ל?שבוע\s+הבא|הבאה|להכתבה\s+הבאה)\s*[–\-:]?\s*(?:([^:·\n]{2,30}):\s*)?([^·\n]+)/;
  for (const d of w.days) for (const p of d.periods) for (const t of [...p.sections.map(x => x.text), ...p.materials.map(x => x.text), ...p.homework]) {
    const m = String(t || '').match(re);
    if (m && splitWords(m[2]).length >= 3) return { topic: (m[1] || '').replace(/^[–\-\s]+/, '').trim(), words: wordsFrom(m[2]) };
  }
  return { topic: '', words: [] };
}
// a list the teacher edited by hand wins; an old saved copy that still carries a label ("ש.מ.ח: …") does not
const dictSaved = k => Array.isArray(state.dict[k]) && state.dict[k].length && !state.dict[k].some(x => /:/.test(x));
function dictSource(w, dow, label) {
  const k = `${w.id}:${dow}:${label}`;
  if (dictSaved(k)) return state.dict[k];
  const p = findPeriodIn(w, dow, label);
  const own = dictLists(w).find(x => x.key === k); if (own) return own.words;
  const sec = p && p.sections.find(s => /הכתבה|מילים/.test(s.label) && s.text);
  if (sec) return wordsFrom(sec.text);
  const prev = sortedWeeks().filter(x => x.id < w.id).pop();
  const fromPrev = dictNext(prev).words; if (fromPrev.length) return fromPrev;
  const n = (w.notes || []).find(x => /הכתבה/.test(x.label));
  return n ? splitWords(n.text) : [];
}
function shuffled(a, not) {
  for (let t = 0; t < 6; t++) {
    const b = a.slice();
    for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
    if (b.length < 2 || b.join() !== (not || a).join()) return b;
  }
  return a.slice().reverse();
}
// ---- every dictation so far: kept even after the week itself is deleted
let dictSig = '';
function syncDictLog() {
  const sig = Object.values(state.weeks).map(w => w.id + ':' + (w.importedAt || '')).sort().join('|');
  if (sig === dictSig) return; dictSig = sig;
  state.dictLog = state.dictLog || [];
  let ch = false;
  for (const w of sortedWeeks()) for (const x of findDictation(w).filter(y => y.kind === 'this')) {
    const d = x.dow >= 0 ? w.days.find(y => y.dow === x.dow) : w.days[0], dt = d && dayDate(w, d);
    const topic = x.topic || (x.dow >= 0 ? dictTopic(findPeriodIn(w, x.dow, x.label) || { title: '' }) : '') || 'הכתבה';
    const e = state.dictLog.find(y => y.key === x.key);
    const row = { key: x.key, topic, date: dt ? isoDay(dt) : w.id, week: w.number || '', words: x.words };
    if (!e) { state.dictLog.push(row); ch = true; }
    else if (!e.edited && (e.words.join('|') !== row.words.join('|') || e.topic !== row.topic)) { Object.assign(e, row); ch = true; }
  }
  if (ch) { state.dictLog.sort((a, b) => a.date < b.date ? -1 : 1); saveLocal(); }
}
const dictLogged = () => { syncDictLog(); return (state.dictLog || []).filter(x => x.words && x.words.length); };
const shortDate = iso => { const d = new Date(iso + 'T00:00'); return isNaN(d) ? '' : `${d.getDate()}.${d.getMonth() + 1}`; };
function dictArchive() {
  const L = dictLogged().slice().reverse(), all = [...new Set(L.flatMap(x => x.words))];
  openOverlay(`<div class="ov sheet dict">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('book')}<h2>כל ההכתבות</h2></div>
    ${L.length ? `<p class="dim">${L.length} הכתבות · ${all.length} מילים</p>
    <button class="cta" data-act="dictreview">${ic('dice')} חזרה מסכמת – 10 מילים מכל ההכתבות</button>
    <button class="cta soft" data-act="dictprintall">${ic('printer')} הדפסת כל המילים לתרגול</button>
    <div class="dictarch">${L.map(x => `<button class="dar" data-dictlog="${esc(x.key)}"><span class="grow"><b>${esc(x.topic)}</b><small>${[x.date && shortDate(x.date), x.week && 'שבוע ' + x.week, x.words.length + ' מילים', x.done && '✓ הוכתבה'].filter(Boolean).join(' · ')}</small><em>${esc(x.words.slice(0, 5).join(', '))}${x.words.length > 5 ? '…' : ''}</em></span>${ic('chevL', 'chev')}</button>`).join('')}</div>`
    : `<p class="dim">עוד לא נמצאו הכתבות. כל הכתבה שמופיעה בתכנון השבועי נשמרת כאן אוטומטית.</p>`}
  </div>`);
}
function dictSheet(k, words, order) {
  state._dict = { k, order: order || [] };
  openOverlay(`<div class="ov sheet dict">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('text')}<h2>סדר המילים להכתבה</h2></div>
    ${(state._dictLists || []).length > 1 ? `<div class="fchips dictpick">${state._dictLists.map((x, i) => `<button class="fc ${x.key === k ? 'on' : ''}" data-dictpick="${i}"><b>${esc(x.name)}</b> · ${esc(x.when)}</button>`).join('')}</div>` : ''}
    ${order && order.length ? `<ol class="dlist" style="grid-template-rows:repeat(${Math.ceil(order.length / 2)},auto);grid-auto-flow:column">${order.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : `<p class="dim">${words.length ? `${words.length} מילים מוכנות להגרלה` : 'כותבים את המילים כאן (פסיק או שורה חדשה בין מילה למילה)'}</p>`}
    <button class="cta" data-act="dictshuffle">${ic('dice')} ${order && order.length ? 'הגרלה חדשה' : 'להגריל סדר'}</button>
    ${order && order.length ? `<button class="cta soft" data-act="projdict">${ic('screen')} הקרנה ללוח</button>` : ''}
    ${words.length ? `<button class="cta soft" data-act="dictprint">${ic('printer')} הדפסת המילים (לתרגול בבית)</button>` : ''}
    <label class="field">המילים<textarea id="dictIn" rows="4" placeholder="חבר, חברה, חברים…">${esc(words.join(', '))}</textarea></label>
    ${dictLogged().length ? `<button class="cta soft" data-act="dictarchive">${ic('book')} כל ההכתבות עד עכשיו (${dictLogged().length})</button>` : ''}
  </div>`);
}

// ================================================================ print the week (same layout as the PDF plan)
function printWeek(w) {
  if (!w) return;
  let r = $('#printroot');
  if (!r) { r = document.createElement('div'); r.id = 'printroot'; document.body.appendChild(r); }
  doPrint(weekPrintHtml(w, { look, dayFull: DAY_FULL, classSize: classSize(w), name: state.name }));
}
// one way to print everything: fill the print area, wait for fonts and pictures, then open the print dialog
async function doPrint(html, o = {}) {
  let r = $('#printroot'); if (!r) { r = document.createElement('div'); r.id = 'printroot'; document.body.appendChild(r); }
  r.className = o.bw ? 'bw' : ''; r.innerHTML = html;
  document.body.classList.add('printing');
  const imgs = [...r.querySelectorAll('img')].map(i => (i.complete ? null : new Promise(res => { i.onload = i.onerror = res; })));
  try { await Promise.race([Promise.all([document.fonts && document.fonts.ready, ...imgs]), new Promise(res => setTimeout(res, 1800))]); } catch { /* print anyway */ }
  setTimeout(() => { try { window.print(); } catch { toast('ההדפסה לא נפתחה – אפשר לנסות שוב', 2500); } }, 40);
}
// a plain, tidy printable page for lists and tables
const pdoc = (title, sub, body, cls = '') => `<div class="pw-pg pd ${cls}"><header class="pd-h"><h1>${title}</h1><p>${sub || ''}</p></header>${body}</div>`;
const pdSub = extra => [curCls() && curCls().name, state.name && 'המורה ' + state.name, new Date().toLocaleDateString('he-IL'), extra].filter(Boolean).map(esc).join(' · ');
// what the printer button in the top bar prints on each screen
function printFor(tab) {
  const w = pickWeek();
  const M = {
    now: w && todayInWeek(w) ? ['הדפסת היום', () => { const d = todayInWeek(w); printDay(w, d); }] : null,
    day: w ? ['הדפסה', () => { const sel = currentSelDay(w); if (sel === 'all') printWeek(w); else printDay(w, w.days.find(d => d.dow === sel)); }] : null,
    prep: w ? ['הדפסת התכנון השבועי', () => printWeek(w)] : null,
    todos: state.todos.some(t => !t.done) ? ['הדפסת התזכורות', printTodos] : null,
    lists: state.lists.length ? ['הדפסת הרשימות', () => printLists()] : null,
    journal: state.cnotes.length ? ['הדפסת היומן', printJournal] : null,
    kids: state.kids.length ? ['הדפסת רשימת הכיתה', printRoster] : null,
    cls: state.kids.length ? ['הדפסת רשימת הכיתה', printRoster] : null,
    grades: state.grades.length ? ['הדפסת הציונים', printGrades] : null,
    calendar: ['הדפסת לוח האירועים', printEvents],
    summary: w ? ['הדפסת סיכום השבוע', () => printSummary(w)] : null,
    rules: toLines(clsRules().rules).length || toLines(clsRules().routines).length ? ['הדפסת החוקים', () => rulePrint(toLines(clsRules().rules).length ? 'rules' : 'routines')] : null,
    seats: Object.keys(seatsOf().map).length || seatsOf().desks.length ? ['הדפסת מקומות הישיבה', seatPrint] : null,
    sheets: wsCur() ? ['הדפסת הדף', () => aiPrint(wsOut(wsCur()))] : null,
    ai: ai.out ? ['הדפסה', () => aiPrint(ai.out)] : null,
    bank: state.bank.length ? ['הדפסת מאגר השיעורים', printBank] : null,
  };
  const v = M[tab]; return v ? { label: v[0], run: v[1] } : null;
}
function printDay(w, d) { if (!w || !d) return; doPrint(weekPrintHtml({ ...w, days: [d] }, { look, dayFull: DAY_FULL, classSize: classSize(w), name: state.name })); }
function printTodos() {
  const L = state.todos.filter(t => !t.done).sort((a, b) => (todoWhen(a) || 0) - (todoWhen(b) || 0));
  doPrint(pdoc('לא לשכוח', pdSub(), `<ul class="pd-chk">${L.map(t => `<li><i></i><span>${esc(t.text)}</span>${todoLabel(t) ? `<small>${esc(todoLabel(t))}</small>` : ''}</li>`).join('')}</ul>`));
}
function printLists(id) {
  const L = state.lists.filter(x => !id || x.id === id);
  doPrint(L.map(x => pdoc(esc(x.title), pdSub(`${x.items.length} פריטים`), `<ul class="pd-chk">${x.items.map(i => `<li class="${i.done ? 'done' : ''}"><i></i><span>${esc(i.text)}</span></li>`).join('')}</ul>`)).join(''));
}
function printJournal() {
  const f = state.jfilter || '';
  const L = state.cnotes.filter(n => !f || (f === 'open' ? ACTION.includes(n.tag) && !n.done : n.tag === f)).sort((a, b) => (a.at < b.at ? 1 : -1));
  doPrint(pdoc('יומן כיתה', pdSub(f ? (f === 'open' ? 'פתוחים' : (TAGS[f] || [])[1]) : `${L.length} רשומות`), `<table class="pd-t"><thead><tr><th>תאריך</th><th>סוג</th><th>מי</th><th>מה</th></tr></thead><tbody>${L.map(n => `<tr><td class="nw">${new Date(n.at).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}</td><td class="nw">${esc((TAGS[n.tag] || TAGS.note)[1])}${n.done ? ' ✓' : ''}</td><td>${esc(n.kids.join(', '))}</td><td>${esc(n.text)}</td></tr>`).join('')}</tbody></table>`));
}
function printRoster() {
  const cols = 10;
  doPrint(pdoc('רשימת הכיתה', pdSub(`${state.kids.length} תלמידים`), `<table class="pd-t pd-grid"><thead><tr><th class="n">#</th><th>שם</th>${'<th></th>'.repeat(cols)}</tr></thead><tbody>${state.kids.map((k, i) => `<tr><td class="n">${i + 1}</td><td class="nm">${esc(k.name)}</td>${'<td></td>'.repeat(cols)}</tr>`).join('')}</tbody></table><p class="pd-foot">עמודות ריקות – לנוכחות, לבדיקת שיעורי בית, לאישורים או לכל מעקב.</p>`, 'pd-land'));
}
function printGrades() {
  const G = state.grades.filter(g => !g.cls || g.cls === state.curClass).slice(-12);
  const cell = (g, k) => { const v = g.scores[k.name]; return v === '' || v == null ? '' : esc(v); };
  const avg = k => { const v = G.map(g => g.scores[k.name]).filter(x => x !== '' && x != null).map((x, i) => x); const P = G.filter(g => g.scores[k.name] !== '' && g.scores[k.name] != null).map(g => pct(+g.scores[k.name], g.max)); return P.length ? Math.round(P.reduce((a, b) => a + b, 0) / P.length) + '%' : ''; };
  doPrint(pdoc('ציונים', pdSub(), `<table class="pd-t pd-grid"><thead><tr><th>שם</th>${G.map(g => `<th class="gh"><b>${esc(g.title)}</b><small>${esc(g.kind)} · מתוך ${g.max || 100}</small></th>`).join('')}<th>ממוצע</th></tr></thead><tbody>${state.kids.map(k => `<tr><td class="nm">${esc(k.name)}</td>${G.map(g => `<td class="c">${cell(g, k)}</td>`).join('')}<td class="c"><b>${avg(k)}</b></td></tr>`).join('')}</tbody></table>`, G.length > 5 ? 'pd-land' : ''));
}
function printEvents() {
  const ev = allEvents(60); let last = '', h = '';
  for (const e of ev) { const key = e.d.toDateString(); if (key !== last) { h += `<h3 class="pd-day">יום ${DAY_FULL[e.d.getDay()]} · ${e.d.getDate()}.${e.d.getMonth() + 1}</h3>`; last = key; } h += `<p class="pd-ev">${e.icon} ${esc(e.text)}</p>`; }
  doPrint(pdoc('לוח אירועים', pdSub('חודשיים קדימה'), h || '<p>אין אירועים בחודשיים הקרובים.</p>'));
}
function printSummary(w) {
  const S = summary(w);
  const rows = S.all.map(x => { const l = S.logs[x.id]; return `<tr><td class="nw">יום ${esc(x.d.name)}</td><td>${esc(x.p.title)}</td><td class="nw">${l ? LOG[l.s][1] : '—'}</td><td>${esc(l && l.note || '')}</td></tr>`; }).join('');
  doPrint(pdoc(`סיכום ${w.number ? 'שבוע ' + w.number : 'השבוע'}`, pdSub(`הספקנו ${S.done} · חלקית ${S.part} · לא הספקנו ${S.skip}`), `<table class="pd-t"><thead><tr><th>יום</th><th>שיעור</th><th>מצב</th><th>הערה</th></tr></thead><tbody>${rows}</tbody></table>${S.carry.length ? `<h3 class="pd-day">עובר לשבוע הבא</h3><pre class="pd-pre">${esc(carryText(w, S))}</pre>` : ''}`));
}
function printBank() {
  doPrint(state.bank.slice().reverse().map(b => { const p = b.p; return pdoc(esc(p.title), esc([p.subtitle, ...(p.badges || [])].filter(Boolean).join(' · ')), `${p.sections.map(x => `<h3 class="pd-day">${esc(x.label)}</h3><p>${esc(x.text)}</p>`).join('')}${p.materials.length ? `<h3 class="pd-day">מה צריך</h3><p>${p.materials.map(m => esc(m.text)).join(' · ')}</p>` : ''}${(p.homework || []).length ? `<h3 class="pd-day">שיעורי בית</h3><p>${p.homework.map(esc).join(' · ')}</p>` : ''}`); }).join(''));
}
window.addEventListener('afterprint', () => document.body.classList.remove('printing'));


// ================================================================ messages to parents (in Noa's style)
const HE_MONTH = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const toLines = v => String(v || '').split('\n').map(x => x.trim()).filter(Boolean);
function pmDefaults(w, type) {
  const t = now();
  const today = todayInWeek(w), next = w.days.find(d => dayDate(w, d) > t) || w.days[w.days.length - 1];
  const past = w.days.filter(d => dayDate(w, d) && dayDate(w, d) <= t).pop() || w.days[0];
  if (type === 'all') {
    const dn = dictNext(w);
    const g = (next ? next.periods : []).flatMap(p => [...p.materials.map(m => m.text), ...p.sections.map(x => x.text)]).filter(x => /להביא|לצייד|להגיע עם/.test(x));
    return { scope: t.getDay() === 6 || t.getDay() === 5 ? 'week' : 'day', dow: (today || past).dow, topic: dn.topic, words: dn.words, dictWhen: '',
      tests: autoTests(w), events: autoEvents(w), names: weekBdays(w, state.kids), bdayWhen: '', gear: g, treats: false };
  }
  if (type === 'today') return { dow: (today || past).dow, learned: true, hw: true, help: true };
  if (type === 'personal') return { kid: '', kind: 'star', notes: [], noteIds: [], extra: '' };
  if (type === 'forms') { const f = state.forms[state.forms.length - 1]; return { form: f ? f.id : '' }; }
  if (type === 'change') { const ch = recentChanges(); return { picked: ch.filter(c => Date.now() - c.at < 3 * 864e5).map(c => c.id), lines: [] }; }
  if (type === 'holiday') { const h = nextHoliday(t); return { holiday: h ? h.name : (t.getDay() >= 4 ? 'שבת' : 'שבת'), extra: '' }; }
  if (type === 'mine') return {};
  if (type === 'week') return { learn: true, hw: true, events: true, gear: [] };
  if (type === 'gear') {
    const d = next;
    const g = d ? d.periods.flatMap(p => [...p.materials.map(m => m.text), ...p.sections.map(x => x.text)]).filter(x => /להביא|לצייד|להגיע עם/.test(x)) : [];
    return { dow: d && d.dow, gear: g };
  }
  if (type === 'dict') { const dn = dictNext(w); return { topic: dn.topic, words: dn.words }; }
  if (type === 'test') {
    const hit = w.days.flatMap(d => d.periods.filter(p => /מבדק|משימת הערכה|מבחן/.test(p.title)).map(p => ({ d, p })))[0];
    return { what: hit ? hit.p.title : 'מבדק', when: hit ? `ביום ${hit.d.name}${hit.d.date ? ' ' + hit.d.date : ''}` : '', topics: [] };
  }
  if (type === 'bday') {
    const m = t.getMonth() + 1;
    return { month: HE_MONTH[m - 1], names: state.kids.filter(k => k.bd && +k.bd.split('.')[1] === m).map(k => k.name), when: '' };
  }
  return {};
}
function pmText(w) {
  const P = state.pm, o = P.opts, at = now();
  const day = o.dow != null ? w.days.find(d => d.dow === +o.dow) : null;
  if (P.type === 'mine') return P.text || '';
  if (P.type === 'change') o.lines = [...recentChanges().filter(c => (o.picked || []).includes(c.id)).map(changeLine), ...(o.more || [])];
  if (P.type === 'forms') { const fm = state.forms.find(x => x.id === o.form); o.title = fm ? fm.title : ''; }
  const f = { all: buildAll, personal: buildPersonal, forms: buildForms, change: buildChange, holiday: buildHoliday, today: buildToday, week: buildWeekMsg, dict: buildDict, gear: buildGear, test: buildTest, bday: buildBday }[P.type];
  o.len = P.len || 'normal';
  const out = f({ w, day, look, at, kids: state.kids, opts: o });
  const fixedStart = ['dict', 'bday', 'test', 'forms'].includes(P.type);
  if (P.opener && !fixedStart) out[0] = P.opener;
  if (P.closer && !['dict', 'bday'].includes(P.type)) { let i = out.length - 1; while (i > 0 && !out[i].trim()) i--; out[i] = P.closer; }
  let txt = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (P.noemoji) txt = stripEmoji(txt);
  if (P.sign && state.name) txt += `\n${state.name} 🌻`;
  return maleVoice(txt);
}
function viewMsgs(w) {
  let h = top('הודעה להורים', 'הודעה מוכנה לקבוצת ההורים, בסגנון שלך – בודקים, מתקנים ושולחים', 'heart', { back: 'cls' });
  if (!w) return h + `<p class="hint">צריך קודם תכנון שבועי.</p>`;
  state.pm = state.pm || { type: 'all', sign: false };
  const P = state.pm;
  if (!P.opts || P.optsFor !== P.type + w.id) { P.opts = pmDefaults(w, P.type); P.optsFor = P.type + w.id; P.text = null; }
  const o = P.opts;
  const MAIN = ['all', 'today', 'week', 'personal'];
  const showMore = state.pmMore || !MAIN.includes(P.type);
  const tbtn = ([id, i, l]) => `<button class="${P.type === id ? 'on' : ''}" data-pmtype="${id}">${ic(i)}<span>${l}</span></button>`;
  h += `<div class="pmtypes main4">${PM_TYPES.filter(x => MAIN.includes(x[0])).map(tbtn).join('')}</div>
    <button class="linkbtn pmmore" data-act="pmmore">${showMore ? 'פחות סוגים ▴' : `סוגים נוספים (${PM_TYPES.length - MAIN.length}) ▾`}</button>
    ${showMore ? `<div class="pmtypes">${PM_TYPES.filter(x => !MAIN.includes(x[0])).map(tbtn).join('')}</div>` : ''}`;
  const tog = (k, l) => `<button class="fc ${o[k] !== false ? 'on' : ''}" data-pmtog="${k}">${o[k] !== false ? '✓ ' : ''}${l}</button>`;
  const dayPick = () => `<div class="fchips">${w.days.map(d => `<button class="fc ${+o.dow === d.dow ? 'on' : ''}" data-pmday="${d.dow}">יום ${esc(d.name)}</button>`).join('')}</div>`;
  const ta = (k, l, ph) => `<label class="field">${l}<textarea rows="4" data-pmopt="${k}" data-lines="1" placeholder="${ph}">${esc((o[k] || []).join('\n'))}</textarea></label>`;
  const inp = (k, l, ph) => `<label class="field">${l}<input data-pmopt="${k}" value="${esc(o[k] || '')}" placeholder="${ph}"></label>`;
  let f = '';
  if (P.type === 'all') {
    f = `<div class="seg pmscope"><button class="${o.scope !== 'day' ? 'on' : ''}" data-pmscope="week">${ic('calendar')}על השבוע</button><button class="${o.scope === 'day' ? 'on' : ''}" data-pmscope="day">${ic('sun')}על יום אחד</button></div>`
      + (o.scope === 'day' ? dayPick() : '')
      + `<p class="pmlbl">מה להכניס:</p><div class="fchips">${tog('learn', 'מה למדנו')}${tog('hw', 'שיעורי בית')}${tog('dict', 'הכתבה')}${tog('tests', 'מבדקים')}${tog('events', 'אירועים')}${tog('bday', 'ימי הולדת')}${tog('gear', 'ציוד')}</div>`
      + (o.dict !== false ? `<details class="pmsec" open><summary>✍️ הכתבה</summary>${inp('topic', 'הנושא', 'שם המספר בלשון זכר')}${inp('dictWhen', 'מתי ההכתבה (לא חובה)', 'ביום ראשון')}${ta('words', 'המילים (שורה לכל מילה)', 'אֶחָד\nשְׁנַיִם')}</details>` : '')
      + (o.tests !== false ? `<details class="pmsec" open><summary>📝 מבדקים</summary>${ta('tests', 'שורה לכל מבדק', 'ביום שלישי 24/11 – מבדק בתורה')}</details>` : '')
      + (o.events !== false ? `<details class="pmsec"><summary>📌 אירועים ותזכורות</summary>${ta('events', 'שורה לכל דבר', 'ביום שישי – מסיבת פיג׳מות')}</details>` : '')
      + (o.bday !== false ? `<details class="pmsec" open><summary>🎂 ימי הולדת</summary>${ta('names', 'החוגגים (שורה לכל ילד)', 'בר\nנועה')}${inp('bdayWhen', 'מתי חוגגים (לא חובה)', 'יום שישי, 27.11')}<div class="fchips">${`<button class="fc ${o.treats ? 'on' : ''}" data-pmtog2="treats">${o.treats ? '✓ ' : ''}רשימת כיבוד להורי החוגגים</button>`}</div></details>` : '')
      + (o.gear !== false ? `<details class="pmsec"><summary>🎒 ציוד</summary>${ta('gear', 'שורה לכל פריט', 'דבק סטיק')}</details>` : '');
  }
  if (P.type === 'personal') {
    const kids = state.kids;
    f = kids.length ? `<p class="pmlbl">לאיזה הורה?</p><div class="fchips">${kids.map(k => `<button class="fc ${o.kid === k.name ? 'on' : ''}" data-pmkid="${esc(k.name)}">${esc(k.name)}${k.phone ? ' ' + ic('phone2') : ''}</button>`).join('')}</div>`
      : `<p class="hint">צריך קודם רשימת ילדים (עוד ← הכיתה שלי). עם טלפון של הורה – ההודעה תישלח ישר אליו.</p>`;
    f += `<div class="seg pmscope"><button class="${o.kind === 'star' ? 'on' : ''}" data-pmkind="star">${ic('star')} מילה טובה</button><button class="${o.kind !== 'star' ? 'on' : ''}" data-pmkind="update">${ic('phone2')} עדכון</button></div>`;
    if (o.kid) {
      const ns = state.cnotes.filter(n => (n.kids || []).includes(o.kid)).slice(-8).reverse();
      if (ns.length) f += `<p class="pmlbl">מתוך יומן הכיתה:</p><div class="pmnotes">${ns.map(n => `<button class="${(o.noteIds || []).includes(n.id) ? 'on' : ''}" data-pmnote="${n.id}"><span>${(TAGS[n.tag] || TAGS.note)[0]}</span><span class="grow">${esc(n.text || TAGS[n.tag][1])}</span><small>${new Date(n.at).getDate()}.${new Date(n.at).getMonth() + 1}</small></button>`).join('')}</div>`;
    }
    f += `<label class="field">מה לכתוב (במילים שלך)<input data-pmopt="extra" value="${esc(o.extra || '')}" placeholder="${o.kind === 'star' ? 'עזר לחבר בשיעור חשבון' : 'היום היה לו קשה להתרכז'}"></label>`;
  }
  if (P.type === 'forms') {
    const fm = state.forms.find(x => x.id === o.form);
    f = `<p class="pmlbl">איזה טופס?</p><div class="fchips">${state.forms.map(x => `<button class="fc ${x.id === o.form ? 'on' : ''}" data-pmform="${x.id}">${esc(x.title)}</button>`).join('')}</div>
      <form class="addtodo" data-formnew><input name="t" placeholder="טופס חדש: אישור יום ההליכה" autocomplete="off"><button aria-label="הוספה">${ic('plus')}</button></form>`;
    if (fm) {
      const miss = state.kids.filter(k => !fm.done.includes(k.name));
      f += state.kids.length ? `<p class="pmlbl">מי כבר החזיר? (לוחצים לסימון) · נשארו ${miss.length}</p><div class="fchips">${state.kids.map(k => `<button class="fc ${fm.done.includes(k.name) ? 'on' : ''}" data-formkid="${esc(k.name)}">${fm.done.includes(k.name) ? '✓ ' : ''}${esc(k.name)}</button>`).join('')}</div>` : `<p class="hint">צריך רשימת ילדים (עוד ← הכיתה שלי).</p>`;
      if (miss.length) f += `<details class="pmsec"><summary>📞 תזכורת אישית להורים שלא החזירו (${miss.length})</summary>${miss.map(k => `<button class="pmkidsend" data-wakid="${esc(k.name)}">${ic('phone2')} ${esc(k.name)}${k.phone ? '' : ' <small>(אין טלפון)</small>'}</button>`).join('')}</details>`;
      f += `<button class="linkbtn" data-formdel="${fm.id}">מחיקת הטופס</button>`;
    }
  }
  if (P.type === 'change') {
    const ch = recentChanges();
    f = ch.length ? `<p class="pmlbl">שינויים שעשית במערכת (לוחצים לבחירה):</p><div class="pmnotes">${ch.map(c => `<button class="${(o.picked || []).includes(c.id) ? 'on' : ''}" data-pmch="${c.id}"><span>🔁</span><span class="grow">${esc(changeLine(c))}</span></button>`).join('')}</div>`
      : `<p class="hint">כשמזיזים, מוסיפים או מוחקים שיעור באפליקציה – השינוי יופיע כאן.</p>`;
    f += ta('more', 'שינויים נוספים (שורה לכל שינוי)', 'תנ״ך מעכשיו רק ביום שלישי');
  }
  if (P.type === 'holiday') {
    const nh = nextHoliday(now());
    f = `${nh ? `<p class="pmlbl">החג הבא: <b>${nh.name}</b> ${nh.inDays === 0 ? '(היום)' : `בעוד ${nh.inDays} ימים`}</p>` : ''}<div class="fchips">${HOLIDAY_NAMES.map(n => `<button class="fc ${o.holiday === n ? 'on' : ''}" data-pmhol="${esc(n)}">${esc(n)}</button>`).join('')}</div>`
      + `<label class="field">משפט אישי (לא חובה)<input data-pmopt="extra" value="${esc(o.extra || '')}" placeholder="אני נהנית ללוות את הילדים…"></label>`;
  }
  if (P.type === 'mine') {
    f = state.pmtpl.length ? `<div class="pmnotes">${state.pmtpl.map(x => `<div class="pmtpl"><button data-pmtpl="${x.id}"><span>⭐</span><span class="grow">${esc(x.name)}</span></button><button class="iconbtn" data-pmtpldel="${x.id}" aria-label="מחיקה">${ic('trash')}</button></div>`).join('')}</div>`
      : `<p class="hint">עוד אין תבניות. כותבים הודעה בכל סוג אחר ולוחצים "${ic('star')} שמירה כתבנית".</p>`;
  }
  if (P.type === 'today') f = dayPick() + `<div class="fchips">${tog('learned', 'מה למדנו')}${tog('hw', 'שיעורי בית')}${tog('help', '"כאן לעזרה"')}</div>`;
  if (P.type === 'week') f = `<div class="fchips">${tog('learn', 'מה נלמד')}${tog('hw', 'שיעורי בית')}${tog('events', 'אירועים וימי הולדת')}</div>` + ta('gear', 'ציוד להביא השבוע (שורה לכל פריט, לא חובה)', 'מרקרים בארבעה צבעים');
  if (P.type === 'gear') f = dayPick() + ta('gear', 'מה להביא (שורה לכל פריט)', 'דבק סטיק\nמספריים');
  if (P.type === 'dict') f = inp('topic', 'הנושא', 'שם המספר בלשון זכר') + ta('words', 'המילים (שורה לכל מילה)', 'אֶחָד\nשְׁנַיִם');
  if (P.type === 'test') f = inp('what', 'איזה מבדק', 'המבדק במתמטיקה') + inp('when', 'מתי', 'ביום שלישי 24/11') + ta('topics', 'נושאים (לא חובה)', 'חיבור וחיסור עד 20');
  if (P.type === 'bday') f = inp('month', 'ילידי חודש', 'נובמבר') + ta('names', 'החוגגים', 'שם בכל שורה') + inp('when', 'מתי חוגגים', 'יום שישי, 27.11');
  if (P.type !== 'mine') f += `<details class="pmsec pmstyle"><summary>🎨 סגנון ואורך</summary>
    <div class="seg pmscope">${[['short', 'קצרה'], ['normal', 'רגילה'], ['long', 'מפורטת']].map(([v, l]) => `<button class="${(P.len || 'normal') === v ? 'on' : ''}" data-pmlen="${v}">${l}</button>`).join('')}</div>
    <label class="field">פתיחה<select data-pmsel="opener"><option value="">לפי השעה</option>${OPENERS.map(x => `<option ${P.opener === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
    <label class="field">סיום<select data-pmsel="closer"><option value="">לפי היום והשעה</option>${CLOSERS.map(x => `<option ${P.closer === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
    <div class="fchips"><button class="fc ${P.noemoji ? 'on' : ''}" data-pmemoji="1">${P.noemoji ? '✓ ' : ''}בלי אימוג׳ים</button></div>
  </details>`;
  f += `<div class="fchips"><button class="fc ${P.sign ? 'on' : ''}" data-pmsign="1">${P.sign ? '✓ ' : ''}חתימה: ${esc(state.name || 'השם שלך')} 🌻</button></div>`;
  const quick = ['all', 'today', 'week'].includes(P.type);
  const optsHtml = quick ? `<details class="card pmopts pmfold" ${state.pmOptsOpen ? 'open' : ''}><summary>✎ התאמה – מה להכניס, סגנון ואורך</summary>${f}</details>` : `<div class="card pmopts">${f}</div>`;
  if (!quick) h += optsHtml;
  const txt = P.text != null ? P.text : pmText(w);
  h += `<div class="card pmprev">${cardHead('phone2', 'ההודעה', P.text != null ? '<button class="linkbtn" data-act="pmreset">לבנות מחדש</button>' : '')}
    <div class="wachat"><div class="wabub" id="pmBub">${waHtml(txt)}<span class="wat">${String(now().getHours()).padStart(2, '0')}:${String(now().getMinutes()).padStart(2, '0')} ✓✓</span></div></div>
    <details class="pmsec pmedit" ${P.text != null ? 'open' : ''}><summary>✎ עריכת הטקסט</summary><textarea id="pmText" rows="12" dir="rtl">${esc(txt)}</textarea>
    <p class="hint">*כוכביות* = מודגש · _קו תחתון_ = נטוי</p></details>
    ${pmAttachUI(w)}
    ${P.type === 'personal' && o.kid ? (() => { const k = state.kids.find(x => x.name === o.kid); return `<button class="cta wa" data-wakid="${esc(o.kid)}">${ic('phone2')} שליחה להורה של ${esc(o.kid)}${k && k.phone ? '' : ' (בלי טלפון – בוחרים בווטסאפ)'}</button>`; })() : `<button class="cta wa" data-act="pmwa">${ic('phone2')} ${P.file ? 'שליחה בווטסאפ עם הקובץ' : 'שליחה בווטסאפ'}</button>`}
    <div class="btnrow"><button class="cta soft" data-act="pmcopy">${ic('file')} העתקה</button><button class="cta soft" data-act="pmshare">${ic('upload')} שיתוף</button></div>
    <button class="linkbtn pmsave" data-act="pmsavetpl">⭐ שמירה כתבנית</button>
  </div>`;
  if (quick) h += optsHtml;
  const wk = state.pmlog.filter(x => Date.now() - x.at < 7 * 864e5);
  if (state.pmlog.length) h += `<div class="card">${cardHead('clock', 'נשלחו לאחרונה', wk.length ? `<span class="cnt">${wk.length} השבוע</span>` : '')}${state.pmlog.slice(0, 8).map(x => `<button class="pmhist" data-pmlog="${x.id}"><span class="tpill">${new Date(x.at).getDate()}.${new Date(x.at).getMonth() + 1}</span><span class="grow"><b>${esc((PM_TYPES.find(t => t[0] === x.type) || [0, 0, 'הודעה'])[2])}${x.to ? ' · ' + esc(x.to) : ''}</b><small>${esc(x.text.split('\n').find(l => l.trim() && !/^הורים יקרים|^היי|טובים/.test(l)) || x.text.split('\n')[0])}</small></span>${ic('chevL', 'chev')}</button>`).join('')}<p class="hint">לוחצים על הודעה כדי להשתמש בה שוב כבסיס</p></div>`;
  return h;
}
function pmRefresh() {
  const w = pickWeek(), t = $('#pmText'); if (!w || !t) return;
  const txt = state.pm.text != null ? state.pm.text : pmText(w);
  if (state.pm.text == null) t.value = txt;
  pmBubble(txt);
}
function pmBubble(txt) { const b = $('#pmBub'); if (b) b.innerHTML = waHtml(txt) + `<span class="wat">${b.querySelector('.wat') ? b.querySelector('.wat').textContent : ''}</span>`; }
// schedule changes the teacher made in the app
function logChange(w, day, title, from, to) {
  state.changes.unshift({ id: uid(), at: Date.now(), w: w.id, dow: day.dow, day: day.name, title, from, to });
  state.changes = state.changes.slice(0, 30);
}
const recentChanges = () => state.changes.filter(c => Date.now() - c.at < 14 * 864e5);
const labTxt = l => (l === 'בוקר' ? 'בבוקר' : `בשעה ${l}`);
function changeLine(c) {
  if (!c.from) return `ביום ${c.day}: נוסף שיעור – ${c.title} (${labTxt(c.to.label)}${c.to.start ? ', ' + c.to.start : ''})`;
  if (!c.to) return `ביום ${c.day}: השיעור ${c.title} (${labTxt(c.from.label)}) לא יתקיים`;
  return `ביום ${c.day}: ${c.title} עבר ${labTxt(c.from.label)} ${labTxt(c.to.label).replace(/^ב/, 'ל')}${c.to.start ? ` (${c.to.start})` : ''}`;
}
// attach a file (uploaded or a Drive print file) to the message
function pmAttachChoices(w) {
  const out = state.files.filter(f => !f.ref || f.ref.w === w.id).slice(-12).reverse().map(f => ({ key: 'u:' + f.id, name: f.name.replace(/\.[^.]+$/, '') }));
  for (const d of w.days) (w.prep[d.dow] || []).forEach(sc => sc.items.forEach(it => { if (it.url && driveId(it.url)) out.push({ key: 'd:' + it.url, name: it.text, it }); }));
  return out;
}
function pmAttachUI(w) {
  const ch = pmAttachChoices(w); if (!ch.length) return '';
  const P = state.pm;
  return `<label class="field pmattach">📎 לצרף קובץ להודעה<select data-pmsel="attach"><option value="">בלי קובץ</option>${ch.map(c => `<option value="${esc(c.key)}" ${P.attach === c.key ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>${P.attach && !P.file ? '<p class="hint">מכינה את הקובץ…</p>' : ''}`;
}
async function pmLoadAttach(w, key) {
  const P = state.pm; P.file = null;
  if (!key) return;
  if (key.startsWith('u:')) {
    const f = state.files.find(x => x.id === key.slice(2));
    const b = f && await getBlob(f.id).catch(() => null);
    if (b) P.file = new File([b], f.name, { type: f.type || b.type });
  } else {
    const url = key.slice(2), id = driveId(url);
    P.file = await printFile({ url, text: (pmAttachChoices(w).find(c => c.key === key) || {}).name || 'קובץ' }, id);
  }
  if (!P.file) toast('לא הצלחתי להכין את הקובץ 😕');
}
function pmLog(type, text, to) {
  state.pmlog.unshift({ id: uid(), at: Date.now(), type, text, to: to || '' });
  state.pmlog = state.pmlog.slice(0, 40); save();
  if (state.tab === 'msgs') setTimeout(rerender, 400);
}
function kidPhone(name) { const k = state.kids.find(x => x.name === name); return k && k.phone ? '972' + k.phone.replace(/^0/, '') : ''; }
// open WhatsApp itself (the wa.me web link stays stuck in a browser view inside the home-screen app);
// if WhatsApp did not open, fall back to the phone's share sheet, which lists WhatsApp too
function sendWhatsApp(text, phone, file) {
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    // with a file WhatsApp is reached through the share sheet; the text is copied too, in case it drops it
    navigator.share({ files: [file], text }).catch(() => {});
    return;
  }
  let left = false;
  const away = () => { if (document.hidden) left = true; };
  document.addEventListener('visibilitychange', away);
  location.href = 'whatsapp://send?' + (phone ? 'phone=' + phone + '&' : '') + 'text=' + encodeURIComponent(text);
  setTimeout(() => {
    document.removeEventListener('visibilitychange', away);
    if (left) return;
    if (navigator.share) navigator.share({ text }).catch(() => {});
    else window.open('https://wa.me/' + (phone || '') + '?text=' + encodeURIComponent(text), '_blank');
  }, 1600);
}
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset && el.dataset.pmopt && state.pm) { state.pm.opts[el.dataset.pmopt] = el.dataset.lines ? toLines(el.value) : el.value; state.pm.text = null; pmRefresh(); }
  if (el.dataset && el.dataset.score != null) { const g = state.grades.find(x => x.id === state.gOpen); if (g) { if (el.value === '') delete g.scores[el.dataset.score]; else g.scores[el.dataset.score] = +el.value; saveLocal(); clearTimeout(window._gs); window._gs = setTimeout(save, 800); } }
  if (el.dataset && el.dataset.noisesens != null) noise.sens = +el.value;
  if (el.id === 'bankq') { state.bankQ = el.value; const pos = el.selectionStart; rerender(); const n = $('#bankq'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }
  if (el.id === 'pmText' && state.pm) { state.pm.text = el.value; pmBubble(el.value); }
});


// ================================================================ IN CLASS: class mode, projector, class management
// ---------------------------------------------------------------- classroom screen (computer shows, phone controls)
function timerMsg(label) { const left = T.running ? Math.max(0, (T.endAt - Date.now()) / 1000) : (T.left || T.total); return { left, total: T.total || left, running: T.running, label: label || (T.rounds > 1 ? `תחנה ${T.round} מתוך ${T.rounds}` : '') }; }
function castTimer(label) { if (cast.on && (T.running || T.left)) castSend('timer', timerMsg(label)); }
function castData(kind, data) {
  if (kind === 'text') return data || state.projText || '';
  if (kind === 'points') return state.points.map(t => ({ name: t.name, pts: t.pts }));
  return data;
}
cast.onChange = () => { if ($('#overlay.show .castsheet')) castSheet(); toast(cast.on ? (cast.relay ? 'מחובר למסך הכיתה (דרך השרת)' : 'מחובר למסך הכיתה 📺') : 'החיבור למסך הכיתה נותק', 2200); };
// an HTML page the teacher uploaded: shown in a sealed frame (it can't reach the app or its data)
function htmlViewer(f, html) {
  let el = $('#htmlv'); if (!el) { el = document.createElement('div'); el.id = 'htmlv'; document.body.appendChild(el); }
  state._html = { name: f.name, html };
  el.innerHTML = `<div class="hv-bar"><button class="ovx" data-act="hvclose" aria-label="סגירה">${ic('x')}</button><b class="grow">${esc(f.name.replace(/\.[^.]+$/, ''))}</b>
    <button class="hv-btn" data-act="hvcast">${ic('screen')} ${cast.on ? 'למסך הכיתה' : 'למחשב בכיתה'}</button><button class="hv-btn" data-act="hvfull">${ic('layers')} מסך מלא</button></div>
    <iframe sandbox="allow-scripts allow-forms allow-modals allow-popups" title="${esc(f.name)}"></iframe>`;
  el.querySelector('iframe').srcdoc = html;
  el.classList.add('show'); document.body.classList.add('noscroll');
}
function castHtml() {
  const h = state._html; if (!h) return;
  if (!cast.on) { castSheet(); return; }
  const r = castSend('html', h.html);
  toast(r === 'too-big' ? 'הקובץ גדול מדי לחיבור דרך השרת – נסו רשת אחרת' : 'מוצג במסך הכיתה 📺', 2400);
}
const CAST_THEMES = [['clay', 'חימר', '#F6F0E8'], ['night', 'לילה', '#2B2138'], ['cream', 'שמנת', '#F6EEE2'], ['board', 'לוח ירוק', '#24493A'], ['sky', 'שמיים', '#D7EAFB'], ['black', 'שחור', '#000'], ['white', 'לבן', '#fff']];
const castLook = () => ({ theme: 'clay', size: 1, font: 'plain', ...(state.prefs.castStyle || {}) });
const canvaEmbed = raw => { const m = String(raw || '').match(/canva\.com\/design\/([\w-]+)(?:\/([\w-]+))?/); return m ? `https://www.canva.com/design/${m[1]}/${m[2] ? m[2] + '/' : ''}view?embed` : ''; };
// a computer or a big tablet is most likely the one connected to the projector
const isBigScreen = () => matchMedia('(min-width: 900px) and (pointer: fine)').matches || matchMedia('(min-width: 1000px)').matches;
function castSheet() {
  cast.style = castLook();
  if (!cast.on) {
    openOverlay(`<form class="ov sheet castsheet" data-castform>
      <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
      <div class="ovh">${ic('screen')}<h2>למחשב בכיתה</h2></div>
      ${isBigScreen() ? `<button type="button" class="cta" data-act="beScreen">${ic('screen')} המחשב הזה הוא מסך הכיתה</button>
      <p class="hint">נפתח כאן מסך מלא עם קוד. אחר כך מתחברים אליו מהטלפון – וממנו שולטים.</p>
      <h4>או: להתחבר ממכשיר זה למסך אחר</h4>` : ''}
      <ol class="caststeps"><li>במחשב שמחובר למקרן פותחים את <b dir="ltr">${esc(location.host)}/cast</b> (או את האפליקציה ← "מסך הכיתה" ← "המחשב הזה הוא מסך הכיתה")</li><li>על המסך מופיע קוד של 5 תווים</li><li>מקלידים אותו כאן – והטלפון הופך לשלט</li></ol>
      <input name="code" class="castcode" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="קוד" dir="ltr" ${isBigScreen() ? '' : 'required'}>
      <button class="cta ${isBigScreen() ? 'soft' : ''}">${ic('link')} התחברות</button>
      ${isBigScreen() ? '' : `<button type="button" class="linkbtn" data-act="beScreen">המכשיר הזה הוא מסך הכיתה</button>`}
    </form>`);
    setTimeout(() => { const i = $('.castcode'); if (i) i.focus(); }, 300);
    return;
  }
  const c = curLesson(), last = cast.last && cast.last.kind;
  const secs = c ? c.p.sections.filter(x => x.text || x.label) : [];
  const files = c ? c.p.links.filter(l => l.url && (driveId(l.url) || canvaEmbed(l.url))) : [];
  const b = (kind, icon, label, attrs = '') => `<button class="${last === kind ? 'on' : ''}" ${attrs || `data-cast="${kind}"`}>${ic(icon)}<span>${label}</span></button>`;
  openOverlay(`<div class="ov sheet castsheet">
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('screen')}<h2>מסך הכיתה</h2><span class="castlive">${cast.relay ? 'מחובר · דרך השרת' : 'מחובר'}</span></div>
    <div class="castgrid">
      ${b('idle', 'clock', 'שעון')}
      ${c ? b('lesson', 'book', 'השיעור עכשיו') : ''}
      ${b('timer', 'timer', 'טיימר')}
      ${b('picker', 'dice', 'מי עונה?')}
      ${state.points.length ? b('points', 'medal', 'ניקוד') : ''}
      ${b('noise', 'sparkle', 'רמזור רעש')}
      ${b('blank', 'moon', 'מסך ריק')}
    </div>
    ${secs.length ? `<h4>שלב בשיעור</h4><div class="fchips wrap">${secs.map((x, i) => `<button class="fc" data-castsec="${i}">${esc(x.label || 'שלב ' + (i + 1))}</button>`).join('')}</div>` : ''}
    ${files.length ? `<h4>קובץ מהשיעור</h4>${files.map((l, i) => `<button class="castfile" data-castfile="${i}">${fileBadge(fileKind(l))}<span class="grow">${esc(l.text)}</span>${ic('chevL', 'chev')}</button>`).join('')}<p class="hint">קבצים מדרייב מוצגים אם הם משותפים "לכל מי שיש לו קישור"</p>` : ''}
    ${(() => { const hs = state.files.filter(f => kindOf(f.name, f.type) === 'html'); return hs.length ? `<h4>דפי HTML שלי</h4>${hs.slice(-6).reverse().map(f => `<button class="castfile" data-casthtml="${f.id}">${fileBadge('html')}<span class="grow">${esc(f.name.replace(/\.[^.]+$/, ''))}</span>${ic('chevL', 'chev')}</button>`).join('')}` : ''; })()}
    <h4>מצגת מקנבה</h4>
    <form class="addtodo" data-castcanva><input name="u" placeholder="מדביקים קישור לצפייה מקנבה" autocomplete="off" dir="ltr"><button aria-label="הצגה">${ic('screen')}</button></form>
    ${(state.canva || []).length ? `<div class="fchips wrap">${state.canva.slice(0, 5).map((c, i) => `<button class="fc" data-castcv="${i}">${esc(c.t)}</button>`).join('')}</div>` : ''}
    <p class="hint">בקנבה: שיתוף ← "קישור לצפייה" (כל מי שיש לו את הקישור). מעבירים שקופיות בלחיצה על המסך במחשב.</p>
    <h4>עיצוב המסך</h4>
    <div class="ctheme">${CAST_THEMES.map(([k, l, c]) => `<button class="${castLook().theme === k ? 'on' : ''}" data-ctheme="${k}"><i style="background:${c}"></i>${l}</button>`).join('')}</div>
    <div class="setrow"><span>גודל טקסט</span><div class="seg">${[[.8, 'קטן'], [1, 'רגיל'], [1.3, 'גדול'], [1.6, 'ענק']].map(([v, l]) => `<button class="${castLook().size === v ? 'on' : ''}" data-csize="${v}">${l}</button>`).join('')}</div></div>
    <div class="setrow"><span>גופן</span><div class="seg">${[['plain', 'רגיל'], ['hand', 'כתב יד']].map(([v, l]) => `<button class="${castLook().font === v ? 'on' : ''}" data-cfont="${v}">${l}</button>`).join('')}</div></div>
    <h4>כתיבה על הלוח</h4>
    <form class="addtodo" data-casttext><input name="t" placeholder="המשימה עכשיו…" autocomplete="off" value="${esc(state.projText || '')}"><button aria-label="הצגה">${ic('screen')}</button></form>
    <button class="linkbtn danger-l" data-act="castend">ניתוק</button>
  </div>`);
}
function castDo(kind, arg) {
  const c = curLesson();
  if (kind === 'lesson' && c) { const secs = c.p.sections.filter(x => x.text || x.label), s = arg != null ? secs[arg] : null; castSend('lesson', { title: c.p.title, sec: s ? s.label : '', text: s ? s.text : '' }); }
  else if (kind === 'timer') { if (T.running || T.left) castTimer(); else { timerSetup(state.lastMin || 5, 1); return; } }
  else if (kind === 'picker') { pickerScreen(); return; }
  else if (kind === 'points') castSend('points', castData('points'));
  else if (kind === 'noise') { castSend('noise', noise.level || 'g'); noiseProject().then(() => { if ($('#overlay.show .castsheet')) castSheet(); }); return; }
  else if (kind === 'file' && c) { const l = c.p.links.filter(x => x.url && (driveId(x.url) || canvaEmbed(x.url)))[arg]; if (l) { if (canvaEmbed(l.url)) castSend('canva', canvaEmbed(l.url)); else castSend('file', { url: l.url, text: l.text }); } }
  else castSend(kind);
  if (navigator.vibrate) navigator.vibrate(8);
  castSheet();
}
function curLesson() {
  const w = realWeek(); const day = w && todayInWeek(w); if (!day) return null;
  const ph = phase(day);
  const p = ph.cur || ph.next; if (!p) return null;
  return { w, day, p, ph };
}
function classMode() {
  const c = curLesson();
  let el = $('#classmode'); if (!el) { el = document.createElement('div'); el.id = 'classmode'; document.body.appendChild(el); }
  const id = c ? `${c.day.dow}:${c.p.label}` : '';
  const secs = c ? c.p.sections.filter(s => s.text || s.label) : [];
  const si = c ? Math.min(Math.max(0, secs.length - 1), state.sec[id] ?? Math.floor((c.ph.pct || 0) * secs.length)) : 0;
  el.innerHTML = `<div class="cm-in">
    <div class="cm-top"><button class="ovx" data-act="cmclose" aria-label="יציאה">${ic('x')}</button><span class="cm-clock">${String(now().getHours()).padStart(2, '0')}:${String(now().getMinutes()).padStart(2, '0')}</span></div>
    ${c ? `<div class="cm-lesson" style="--c:${look(c.p).c}">
      ${pill(c.p)}
      <h1>${esc(c.p.title)}</h1>
      <p class="cm-time">${c.ph.kind === 'lesson' ? `נשארו <b>${c.ph.left}</b> דק׳${c.p.end ? ` · עד ${esc(c.p.end)}` : ''}` : `מתחיל ${inText(c.ph.inMin)} · ${esc(c.p.start)}`}</p>
      ${c.ph.kind === 'lesson' ? `<div class="bar big"><span style="--w:${Math.round(c.ph.pct * 100)}%"></span></div>` : ''}
      ${secs.length ? `<div class="cm-secs">${secs.map((s, i) => `<button class="${i === si ? 'on' : ''}" data-cmsec="${esc(id)}|${i}">${esc(s.label || 'שלב ' + (i + 1))}</button>`).join('')}</div>
      <div class="cm-panel">${esc(secs[si].text)}</div>` : ''}
      ${c.p.materials.length ? `<p class="cm-need">${ic('check')} ${c.p.materials.map(m => esc(m.text)).join(' · ')}</p>` : ''}
    </div>` : `<div class="cm-lesson"><h1>אין שיעור עכשיו</h1><p class="cm-time">מצב בכיתה פועל בזמן יום הלימודים</p></div>`}
    <div class="cm-tools">
      <button data-act="timer">${ic('timer')}<span>טיימר</span></button>
      <button data-act="picker">${ic('dice')}<span>מי עונה?</span></button>
      ${c ? `<button data-cnote="${esc(id)}" data-tag="note">${ic('pencil')}<span>פתק ליומן</span></button>` : ''}
      <button data-act="projtext">${ic('screen')}<span>הקרנה</span></button>
      <button data-act="cast" class="${cast.on ? 'on' : ''}">${ic('link')}<span>${cast.on ? 'מסך הכיתה ✓' : 'למחשב בכיתה'}</span></button>
      <button data-go2="class">${ic('medal')}<span>ניקוד</span></button>
    </div>
  </div>`;
  el.classList.add('show'); document.body.classList.add('incm');
  if (!wantAwake) { wantAwake = true; wakeOn(); }
  clearTimeout(classMode.t); classMode.t = setTimeout(() => { if ($('#classmode.show')) classMode(); }, 30000);
}
function closeClassMode() { const el = $('#classmode'); if (el) el.classList.remove('show'); document.body.classList.remove('incm'); clearTimeout(classMode.t); }

// projector: huge, simple, dark – for the classroom screen
function projector(kind, data) {
  if (cast.on) { castSend(kind, kind === 'timer' ? timerMsg() : kind === 'noise' ? (noise.level || 'g') : castData(kind, data)); toast('מוצג במסך הכיתה 📺', 1500); return; }
  let el = $('#proj'); if (!el) { el = document.createElement('div'); el.id = 'proj'; document.body.appendChild(el); }
  let body = '';
  if (kind === 'text') body = `<div class="pj-text" contenteditable="true" spellcheck="false">${esc(data || state.projText || 'המשימה עכשיו:')}</div><p class="pj-hint">אפשר לכתוב ישר על המסך</p>`;
  if (kind === 'rules') body = `<h2 class="pj-title">${esc((data || {}).title || 'חוקי הכיתה')}</h2><ol class="pj-list pj-rules">${((data || {}).items || []).map(x => `<li>${esc(x)}</li>`).join('')}</ol>`;
  if (kind === 'dict') body = `<ol class="pj-list">${(data || []).map(x => `<li>${esc(x)}</li>`).join('')}</ol>`;
  if (kind === 'groups') body = `<div class="pj-groups">${(data || []).map((g, i) => `<div><b>קבוצה ${i + 1}</b>${g.map(n => `<span>${esc(n)}</span>`).join('')}</div>`).join('')}</div>`;
  if (kind === 'points') body = `<div class="pj-points">${state.points.map(t => `<div><b>${esc(t.name)}</b><span>${t.pts}</span></div>`).join('')}</div>`;
  if (kind === 'noise') body = `<div class="nl pj-nl" id="pjNoise" data-l="${noise.level || 'g'}">${LAMPS}</div><p class="pj-hint">הטלפון מקשיב – שום דבר לא מוקלט</p>`;
  if (kind === 'timer') body = `<div class="pj-timer" id="pjTimer">${fmtT(T.running ? Math.max(0, Math.round((T.endAt - Date.now()) / 1000)) : T.left || T.total)}</div>`;
  el.innerHTML = `<button class="pj-x" data-act="projclose" aria-label="סגירה">${ic('x')}</button>${body}
    <div class="pj-bar">${[['text', 'טקסט'], ['timer', 'טיימר'], ['groups', 'קבוצות'], ['points', 'ניקוד'], ['dict', 'הכתבה']].map(([k, l]) => `<button class="${k === kind ? 'on' : ''}" data-projmode="${k}">${l}</button>`).join('')}</div>`;
  if (kind === 'noise') el.insertAdjacentHTML('beforeend', `<div class="pj-shh" id="pjShh">${SHH_SVG}<div class="bub">ששששש…</div></div>`);
  el.dataset.kind = kind; el.classList.add('show'); applyProjLook();
  try { (el.requestFullscreen || el.webkitRequestFullscreen || (() => {})).call(el); } catch { /* iPhone: stays as a full-page overlay */ }
  if (kind === 'timer') { clearInterval(projector.t); projector.t = setInterval(() => { const t = $('#pjTimer'); if (!t) return clearInterval(projector.t); t.textContent = fmtT(T.running ? Math.max(0, Math.round((T.endAt - Date.now()) / 1000)) : T.left); }, 500); }
}
const fmtT = s => `${Math.floor((s || 0) / 60)}:${String((s || 0) % 60).padStart(2, '0')}`;
function closeProjector() {
  const el = $('#proj'); if (!el) return;
  const t = el.querySelector('.pj-text'); if (t) state.projText = t.innerText;
  el.classList.remove('show'); clearInterval(projector.t);
  try { if (document.fullscreenElement) document.exitFullscreen(); } catch { /* fine */ }
}

// class management: team points, noise light, "מלך שיעור"
const noise = { on: false, ctx: null, raf: 0, level: 0, sens: 5 };
function viewClass() {
  let h = top('ניקוד ורמזור', 'ניקוד לקבוצות, רמזור רעש ומלך שיעור', 'star', { back: 'cls' });
  h += `<button class="attline ${cast.on ? '' : 'todo'}" data-act="cast">${ic('screen')}<span class="grow"><b>מסך הכיתה</b> · ${cast.on ? 'מחובר – לחיצה לשליטה' : 'המחשב בכיתה מציג, הטלפון שולט'}</span>${ic('chevL', 'chev')}</button>`;
  h += `<div class="card">${cardHead('medal', 'ניקוד לקבוצות', `<button class="linkbtn" data-act="projpoints">${ic('screen')} הקרנה</button>`)}
    ${state.points.length ? state.points.map((t, i) => `<div class="ptrow"><b class="grow">${esc(t.name)}</b><button class="iconbtn" data-pt="${i}|-1">−</button><span class="ptn">${t.pts}</span><button class="iconbtn plus" data-pt="${i}|1">+</button></div>`).join('') : '<p class="dim">אין עדיין קבוצות. מוסיפים קבוצה או שולחן:</p>'}
    <form class="addtodo" data-ptnew><input name="t" placeholder="${state.points.length ? 'עוד קבוצה' : 'שולחן 1 / הכחולים'}" autocomplete="off"><button aria-label="הוספה">${ic('plus')}</button></form>
    ${state.points.length ? `<div class="btnrow"><button class="cta soft" data-act="ptzero">איפוס הנקודות</button><button class="cta soft" data-act="ptclear">מחיקת הקבוצות</button></div>` : ''}
  </div>`;
  h += `<div class="card noise">${cardHead('sparkle', 'רמזור רעש', `<button class="linkbtn" data-act="noiseproj">${ic('screen')} ${cast.on ? 'למסך הכיתה' : 'הקרנה'}</button>`)}
    <div class="nl ${noise.on ? 'live' : ''}" id="noiseLight">${LAMPS}</div>
    <label class="field">רגישות<input type="range" min="1" max="10" value="${noise.sens}" data-noisesens></label>
    <button class="cta ${noise.on ? 'soft' : ''}" data-act="noise">${noise.on ? 'עצירה' : 'הפעלה'}</button>
    <div class="setrow"><span>הדמות משמיעה "ששש" כשהרמזור אדום 3 שניות</span><button class="switch ${state.prefs.shhSound !== false ? 'on' : ''}" data-act="shhsound" role="switch" aria-checked="${state.prefs.shhSound !== false}"><i></i></button></div>
    <p class="hint">הרמזור מבחין לבד בין אדם אחד שמדבר לבין רעש של כיתה – ומאדים רק כשהרבה מדברים יחד. כדאי להניח את הטלפון באמצע הכיתה, לא צמוד אלייך.</p>
    <p class="hint">משתמש במיקרופון רק כדי למדוד עוצמה – שום דבר לא מוקלט או נשמר.</p>
  </div>`;
  const wk = weekKey();
  const kings = Object.entries(state.kings || {}).map(([n, v]) => [n, v[wk] || 0, Object.values(v).reduce((a, b) => a + b, 0)]);
  h += `<div class="card">${cardHead('star', 'מלך שיעור 👑', `<span class="cnt">השבוע</span>`)}
    ${state.kids.length ? `<div class="fchips wrap">${state.kids.map(k => { const r = kings.find(x => x[0] === k.name); return `<button class="fc ${r && r[1] ? 'on' : ''}" data-king="${esc(k.name)}">${esc(k.name)}${r && r[1] ? ` ${ic('crown')}${r[1] > 1 ? r[1] : ''}` : ''}</button>`; }).join('')}</div><p class="hint">לחיצה = עוד כתר השבוע · לחיצה ארוכה = ביטול כתר</p>${state._lastKing ? `<button class="linkbtn" data-unking="${esc(state._lastKing)}">↩︎ ביטול הכתר האחרון (${esc(state._lastKing)})</button>` : ''}` : '<p class="hint">צריך רשימת ילדים (עוד ← הכיתה שלי).</p>'}
  </div>`;
  return h;
}
function weekKey() { const t = now(); const s = addDays(new Date(t.getFullYear(), t.getMonth(), t.getDate()), -t.getDay()); return isoDay(s); }
const LAMPS = `<i class="r"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="14" cy="16" r="2.7"/><circle cx="26" cy="16" r="2.7"/><ellipse cx="20" cy="27" rx="3.6" ry="4.4"/></svg></i><i class="y"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="14" cy="17" r="2.6"/><circle cx="26" cy="17" r="2.6"/><path d="M14.5 26h11" fill="none" stroke-width="2.8" stroke-linecap="round"/></svg></i><i class="g"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="14" cy="17" r="2.6"/><circle cx="26" cy="17" r="2.6"/><ellipse class="ck" cx="10" cy="23" rx="3.2" ry="2"/><ellipse class="ck" cx="30" cy="23" rx="3.2" ry="2"/><path d="M13.5 24q6.5 6.5 13 0" fill="none" stroke-width="2.8" stroke-linecap="round"/></svg></i>`;
const SHH_SVG = `<svg viewBox="0 0 200 230" aria-hidden="true"><defs><radialGradient id="shB" cx="36%" cy="28%" r="78%"><stop offset="0" stop-color="#FFF2C4"/><stop offset=".5" stop-color="#F5D27C"/><stop offset="1" stop-color="#D6A245"/></radialGradient><radialGradient id="shF" cx="35%" cy="25%" r="85%"><stop offset="0" stop-color="#FFE6CF"/><stop offset="1" stop-color="#E5A272"/></radialGradient></defs><ellipse cx="100" cy="222" rx="64" ry="8" fill="rgba(60,40,20,.2)"/><circle cx="100" cy="112" r="86" fill="url(#shB)"/><ellipse cx="68" cy="60" rx="24" ry="13" fill="#fff" opacity=".5" transform="rotate(-28 68 60)"/><path d="M58 100q13 11 26 0M116 100q13 11 26 0" fill="none" stroke="#4A3B5C" stroke-width="6.5" stroke-linecap="round"/><ellipse cx="56" cy="128" rx="14" ry="8" fill="#F29BAE" opacity=".7"/><ellipse cx="144" cy="128" rx="14" ry="8" fill="#F29BAE" opacity=".7"/><ellipse cx="100" cy="146" rx="10" ry="8" fill="#4A3B5C"/><rect x="92" y="116" width="17" height="62" rx="8.5" fill="url(#shF)"/><circle cx="106" cy="184" r="22" fill="url(#shF)"/><ellipse cx="97" cy="124" rx="3" ry="6" fill="#fff" opacity=".45"/><ellipse cx="99" cy="176" rx="7" ry="4" fill="#fff" opacity=".35"/></svg>`;
function applyProjLook() { const el = $('#proj'); if (!el) return; const st = castLook(); el.dataset.look = st.theme; el.dataset.font = st.font; el.style.setProperty('--tsize', st.size); }
// a soft "shhhh": white noise shaped like the sound of sh (most of it around 2–5 kHz), twice
function playShh(ctx, vol = 1) {
  const t = ctx.currentTime + .05, dur = 2, n = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(); src.buffer = buf;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3000; bp.Q.value = .8;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1500;
  const g = ctx.createGain(), v = .55 * vol;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(v, t + .12); g.gain.linearRampToValueAtTime(v * .7, t + .55); g.gain.linearRampToValueAtTime(0, t + .75);
  g.gain.setValueAtTime(0, t + .95); g.gain.linearRampToValueAtTime(v, t + 1.1); g.gain.setValueAtTime(v * .9, t + 1.6); g.gain.linearRampToValueAtTime(0, t + 1.95);
  src.connect(bp).connect(hp).connect(g).connect(ctx.destination); src.start(t); src.stop(t + dur);
}
// red for 3 seconds in a row -> the shushing friend: on the phone's projector and on the classroom screen.
// While it shushes, the phone stops listening for a moment (so it doesn't hear its own "shh").
function shush() {
  const tnow = performance.now();
  noise.shushUntil = tnow + 3200; noise.lastShush = tnow; noise.hist = []; noise.redSince = 0;
  const el = $('#proj.show #pjShh');
  if (el) {
    el.classList.add('show'); clearTimeout(noise.ht); noise.ht = setTimeout(() => { const e = $('#pjShh'); if (e) e.classList.remove('show'); }, 3600);
    if (state.prefs.shhSound !== false && noise.ctx) playShh(noise.ctx);
  }
  if (cast.on && cast.last && cast.last.kind === 'noise') castEvent('shh', { sound: state.prefs.shhSound !== false });
}
// show the light: on the phone, on the local projector, and on the classroom screen
function noiseShow() {
  const l = noise.level || 'g';
  const pj = $('#pjNoise'); if (pj) pj.dataset.l = l;
  if (cast.on && cast.last && cast.last.kind === 'noise') {
    clearTimeout(noise.ct);
    const gap = cast.relay ? 2000 : 0, since = performance.now() - (noise.sent || 0);
    const send = () => { noise.sent = performance.now(); castSend('noise', noise.level || 'g'); };
    if (since >= gap) send(); else noise.ct = setTimeout(send, gap - since);
  }
}
async function noiseProject() {
  if (!noise.on) await noiseToggle();
  if (!noise.on) return;
  if (cast.on) { castSend('noise', noise.level || 'g'); toast('הרמזור מוצג במסך הכיתה 🚦', 1600); if ($('#overlay.show .castsheet')) castSheet(); return; }
  projector('noise');
}
async function noiseToggle() {
  if (noise.on) { noise.on = false; cancelAnimationFrame(noise.raf); try { noise.stream.getTracks().forEach(t => t.stop()); noise.ctx.close(); } catch { /* fine */ } if (cast.on && cast.last && cast.last.kind === 'noise') castSend('idle'); if ($('#proj.show[data-kind=noise]')) closeProjector(); rerender(); return; }
  try {
    noise.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    noise.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = noise.ctx.createAnalyser(); an.fftSize = 2048;
    noise.ctx.createMediaStreamSource(noise.stream).connect(an);
    const buf = new Uint8Array(an.fftSize), fbuf = new Float32Array(1024), sr = noise.ctx.sampleRate;
    // pitch range of a speaking voice (≈80–420 Hz) as sample lags
    const lagMin = Math.floor(sr / 420), lagMax = Math.ceil(sr / 80);
    let frame = 0; noise.on = true; noise.level = 'g'; noise.want = 'g'; rerender();
    if (!wantAwake) { wantAwake = true; wakeOn(); }
    const tick = () => {
      if (!noise.on) return;
      an.getByteTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += (v - 128) * (v - 128);
      const rms = Math.sqrt(sum / buf.length) * noise.sens / 5, tnow = performance.now();
      // Telling one voice from a whole class, automatically, with two signs:
      // 1. gaps – one person talking has small quiet moments between words; a noisy class doesn't.
      //    So we follow the quiet moments (the lower 20% of the last 3 seconds), not the loud ones.
      // 2. one clear voice – a single voice repeats itself at its pitch (strong self-similarity);
      //    many children at once are a blend of pitches with no single repeat.
      // Red only when it's both loud in the quiet moments AND not one clear voice.
      let per = -1;
      if (++frame % 4 === 0 && rms > 4) {
        an.getFloatTimeDomainData(fbuf);
        let e0 = 0; for (let i = 0; i < fbuf.length; i++) e0 += fbuf[i] * fbuf[i];
        if (e0 > 0) {
          let best = 0;
          for (let lag = lagMin; lag <= lagMax && lag < fbuf.length / 2; lag++) {
            let c = 0, e1 = 0; for (let i = 0; i + lag < fbuf.length; i++) { c += fbuf[i] * fbuf[i + lag]; e1 += fbuf[i + lag] * fbuf[i + lag]; }
            const r = c / Math.sqrt(e0 * e1 || 1); if (r > best) best = r;
          }
          per = best;
        }
      }
      const hist = noise.hist = noise.hist || [];
      hist.push([tnow, rms, per]); while (hist.length && tnow - hist[0][0] > 3000) hist.shift();
      const sorted = hist.map(h => h[1]).sort((a, b) => a - b);
      const pers = hist.map(h => h[2]).filter(x => x >= 0).sort((a, b) => a - b);
      const voice = pers.length >= 4 ? pers[Math.floor(pers.length / 2)] : 0; // typical "one clear voice" score
      const floor = sorted[Math.floor(sorted.length * .2)] || 0;
      // one clear voice (the teacher, however loud) never turns the light on; a mixed voice can reach yellow at most
      const cap = voice > .6 ? 'g' : voice > .48 ? 'y' : 'r';
      const paused = noise.shushUntil && tnow < noise.shushUntil;
      if (paused) hist.length = 0;
      // steady the light: a new colour must last a moment, and red stays up a little
      let want = paused ? 'g' : floor > 13 ? 'r' : floor > 6 ? 'y' : 'g';
      if (cap === 'g' || (cap === 'y' && want === 'r')) want = cap === 'g' ? 'g' : 'y';
      if (want !== noise.want) { noise.want = want; noise.since = tnow; }
      const hold = noise.level === 'r' ? 1500 : 350;
      if (want !== noise.level && tnow - noise.since > (want === 'r' ? 250 : hold)) { noise.level = want; noiseShow(); }
      if (noise.level === 'r' && !paused) { if (!noise.redSince) noise.redSince = tnow; if (tnow - noise.redSince > 3000 && (!noise.lastShush || tnow - noise.lastShush > 8000) && ($('#proj.show #pjShh') || (cast.on && cast.last && cast.last.kind === 'noise'))) shush(); }
      else if (noise.level !== 'r') noise.redSince = 0;
      const el = $('#noiseLight'); if (el) el.dataset.l = noise.level || 'g';
      noise.raf = requestAnimationFrame(tick);
    };
    tick();
  } catch { toast('צריך לאשר גישה למיקרופון 🎤'); }
}

// ================================================================ STUDENTS: kid card, grades, attention
const kidNotes = n => state.cnotes.filter(x => (x.kids || []).includes(n));
const kidMsgs = n => state.pmlog.filter(x => x.to === n);
const kidGrades = n => state.grades.filter(g => g.scores[n] != null).map(g => ({ g, v: +g.scores[n] }));
const pct = (v, max) => Math.round(v / (max || 100) * 100);
function lastTouch(n) {
  const ts = [...kidNotes(n).map(x => +new Date(x.at)), ...kidMsgs(n).map(x => x.at)];
  return ts.length ? Math.max(...ts) : 0;
}
function quietKids(days = 7) { return state.kids.filter(k => Date.now() - lastTouch(k.name) > days * 864e5); }
// ---------------------------------------------------------------- attendance: one tap per child
const attKey = (d = now()) => `${isoDay(d)}|${state.curClass || ''}`;
const attToday = () => (state.att || {})[attKey()];
const ATT = { a: 'חסר/ה', l: 'איחור' };
function kidAtt(name) {
  let a = 0, l = 0;
  for (const [k, v] of Object.entries(state.att || {})) if (k.endsWith('|' + (state.curClass || ''))) { if (v[name] === 'a') a++; if (v[name] === 'l') l++; }
  return { a, l };
}
function attLine() {
  if (!state.kids.length) return '';
  const t = attToday();
  if (!t) return `<button class="attline todo" data-act="att">${ic('users')}<span class="grow"><b>נוכחות</b> · לסמן מי חסר היום</span>${ic('chevL', 'chev')}</button>`;
  const ab = Object.entries(t).filter(([, v]) => v === 'a').map(([n]) => n), la = Object.entries(t).filter(([, v]) => v === 'l').map(([n]) => n);
  return `<button class="attline" data-act="att">${ic('check')}<span class="grow">${ab.length || la.length ? `${ab.length ? `<b>חסרים ${ab.length}:</b> ${esc(ab.join(', '))}` : ''}${la.length ? `${ab.length ? ' · ' : ''}<b>איחור:</b> ${esc(la.join(', '))}` : ''}` : '<b>כולם כאן</b> ✓'}</span>${ic('chevL', 'chev')}</button>`;
}
function attSheet() {
  const t = attToday() || {};
  openOverlay(`<div class="ov sheet attsheet">
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('users')}<h2>נוכחות היום</h2></div>
    <p class="hint">לחיצה = חסר/ה · עוד לחיצה = איחור · עוד אחת = נוכח/ת</p>
    <div class="attgrid">${state.kids.map(k => `<button class="attk ${t[k.name] || ''}" data-attk="${esc(k.name)}"><b>${esc(k.name)}</b><small>${ATT[t[k.name]] || ''}</small></button>`).join('')}</div>
    <button class="cta" data-act="attsave">${ic('check')} ${Object.keys(t).length ? 'שמירה' : 'כולם כאן – שמירה'}</button>
  </div>`);
}
function attSet(name) {
  const k = attKey(); state.att = state.att || {}; const t = state.att[k] = state.att[k] || {};
  t[name] = !t[name] ? 'a' : t[name] === 'a' ? 'l' : undefined; if (!t[name]) delete t[name];
  state.absent = { d: todayKey(), names: Object.entries(t).filter(([, v]) => v === 'a').map(([n]) => n) };
  save(); if (navigator.vibrate) navigator.vibrate(6);
  const b = document.querySelector(`[data-attk="${CSS.escape(name)}"]`); if (b) { b.className = 'attk ' + (t[name] || ''); b.querySelector('small').textContent = ATT[t[name]] || ''; }
  const sv = document.querySelector('[data-act=attsave]'); if (sv) sv.innerHTML = `${ic('check')} ${Object.keys(t).length ? 'שמירה' : 'כולם כאן – שמירה'}`;
}
function kidSheet(name) {
  const k = state.kids.find(x => x.name === name) || { name };
  const ns = kidNotes(name).slice().reverse(), ms = kidMsgs(name), gs = kidGrades(name);
  const avg = gs.length ? Math.round(gs.reduce((a, x) => a + pct(x.v, x.g.max), 0) / gs.length) : null;
  const lt = lastTouch(name);
  openOverlay(`<div class="ov sheet kidsheet">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    ${kidSnapshot(name, k, ns, gs, avg, lt)}
    <div class="btnrow"><button class="cta" data-kidmsg="${esc(name)}">${ic('phone2')} הודעה להורה</button><button class="cta soft" data-kidnote="${esc(name)}">${ic('pencil')} פתק</button></div>
    <div class="btnrow"><button class="cta soft" data-meetprint="${esc(name)}">${ic('printer')} דף לשיחת הורים</button><button class="cta soft" data-evaldraft="${esc(name)}">${ic('text')} טיוטת הערכה</button></div>
    ${k.phone ? `<p class="hint">📞 <bdi dir="ltr">${esc(k.phone)}</bdi></p>` : '<p class="hint">אין טלפון של הורה – מוסיפים ב"הכיתה שלי"</p>'}
    ${(() => { const x = kidAtt(name); return x.a || x.l ? `<p class="hint">נוכחות: ${x.a} חיסורים · ${x.l} איחורים</p>` : ''; })()}
    ${gs.length ? `<h4>ציונים</h4>${gs.slice().reverse().map(({ g, v }) => `<div class="row"><span class="tpill">${esc(g.kind)}</span><span class="grow">${esc(g.title)}</span><b class="${pct(v, g.max) < 60 ? 'low' : ''}">${v}${g.max && g.max !== 100 ? '/' + g.max : ''}</b></div>`).join('')}` : ''}
    <h4>מהיומן</h4>${ns.length ? ns.slice(0, 12).map(n => `<div class="row"><span>${(TAGS[n.tag] || TAGS.note)[0]}</span><span class="grow">${esc(n.text || TAGS[n.tag][1])}</span><small class="dim">${new Date(n.at).getDate()}.${new Date(n.at).getMonth() + 1}</small></div>`).join('') : '<p class="dim">עוד לא נרשם כלום</p>'}
    ${ms.length ? `<h4>הודעות להורים</h4>${ms.slice(0, 6).map(m => `<div class="row"><span class="tpill">${new Date(m.at).getDate()}.${new Date(m.at).getMonth() + 1}</span><span class="grow">${esc(m.text.split('\n').find(l => l.trim() && !/^היי|טובים/.test(l)) || '')}</span></div>`).join('')}` : ''}
  </div>`);
}
// the top of a child's card: who, how it's going, what's open – at a glance
function kidSnapshot(name, k, ns, gs, avg, lt) {
  const ps = gs.map(x => pct(x.v, x.g.max));
  const recent = ps.slice(-2), before = ps.slice(0, -2);
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const trend = before.length && recent.length ? mean(recent) - mean(before) : 0;
  const tr = trend >= 5 ? ['up', 'במגמת עלייה'] : trend <= -5 ? ['down', 'במגמת ירידה'] : null;
  const stars = ns.filter(n => n.tag === 'star').length, dis = ns.filter(n => n.tag === 'disrupt').length;
  const att = kidAtt(name);
  const open = ns.filter(n => ACTION.includes(n.tag) && !n.done);
  const spark = ps.length >= 2 ? (() => {
    const W = 260, H = 54, pad = 6, xs = i => pad + i * (W - 2 * pad) / (ps.length - 1), lo = Math.max(0, Math.min(50, Math.min(...ps) - 8)), ys = v => H - pad - ((Math.max(lo, Math.min(100, v)) - lo) / (100 - lo)) * (H - 2 * pad);
    const d = ps.map((v, i) => `${i ? 'L' : 'M'}${xs(i).toFixed(1)} ${ys(v).toFixed(1)}`).join(' ');
    return `<svg class="kspark" viewBox="0 0 ${W} ${H}" aria-label="גרף ציונים"><line x1="${pad}" x2="${W - pad}" y1="${ys(60)}" y2="${ys(60)}" class="k60"/><path d="${d}" class="kl"/>${ps.map((v, i) => `<circle cx="${xs(i).toFixed(1)}" cy="${ys(v).toFixed(1)}" r="3.4" class="${v < 60 ? 'lo' : ''}"/>`).join('')}</svg>`;
  })() : '';
  return `<div class="ksnap">
    <div class="ks-who"><span class="av big">${esc(name.trim()[0] || '?')}</span><span class="grow"><h2 id="ovTitle">${esc(name)}</h2><small>${k.bd ? `יום הולדת ${esc(k.bd)}` : 'אין תאריך יום הולדת'}${lt ? ` · נרשם משהו לפני ${Math.max(0, Math.floor((Date.now() - lt) / 864e5))} ימים` : ''}</small></span></div>
    <div class="ks-tiles">
      <div class="${avg != null && avg < 60 ? 'warn' : ''}"><b>${avg != null ? avg : '—'}${avg != null ? '<i>%</i>' : ''}${tr ? `<span class="tr ${tr[0]}" title="${tr[1]}">${tr[0] === 'up' ? '▲' : '▼'}</span>` : ''}</b><small>ממוצע</small></div>
      <div><b>${stars}</b><small>הצטיינויות</small></div>
      <div class="${dis >= 3 ? 'warn' : ''}"><b>${dis}</b><small>הפרעות</small></div>
      <div class="${att.a >= 3 ? 'warn' : ''}"><b>${att.a}</b><small>חיסורים${att.l ? ` · ${att.l} איחורים` : ''}</small></div>
    </div>
    ${spark ? `<div class="ks-chart">${spark}<small>${gs.length} ציונים · הקו המקווקו: 60%${tr ? ' · ' + tr[1] : ''}</small></div>` : ''}
    ${open.length ? `<div class="ks-open"><b>פתוח לטיפול</b>${open.map(n => `<div class="row"><button class="nchk" data-cdone="${n.id}" aria-label="טופל">${ic('check')}</button><span class="grow">${(TAGS[n.tag] || TAGS.note)[1]}${n.text ? ' · ' + esc(n.text) : ''}</span></div>`).join('')}</div>` : ''}
  </div>`;
}
const GKINDS = ['מבחן', 'בוחן', 'הכתבה', 'מבדק', 'עבודה', 'פרויקט', 'משימה', 'אחר'];
function viewGrades() {
  let h = top('ציונים', 'מבחנים, בחנים, הכתבות ועבודות – מזינים מהר, רואים מי צריך עזרה', 'star', { back: 'cls' });
  const open = state.grades.find(g => g.id === state.gOpen);
  if (open) {
    const vals = state.kids.map(k => open.scores[k.name]).filter(v => v !== '' && v != null).map(Number);
    const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
    const low = state.kids.filter(k => open.scores[k.name] != null && open.scores[k.name] !== '' && pct(+open.scores[k.name], open.max) < 60);
    h += `<div class="card">${cardHead('target', esc(open.title), `<button class="linkbtn" data-gopen="">הכל</button>`)}
      <p class="dim">${esc(open.kind)}${open.date ? ' · ' + esc(open.date.split('-').reverse().slice(0, 2).join('.')) : ''} · מתוך ${open.max || 100}${avg != null ? ` · ממוצע <b>${avg}</b>` : ''} · הוזנו ${vals.length}/${state.kids.length}</p>
      ${state.kids.length ? state.kids.map(k => `<label class="grow-row"><span class="grow">${esc(k.name)}</span><input type="number" inputmode="numeric" min="0" max="${open.max || 100}" data-score="${esc(k.name)}" value="${esc(open.scores[k.name] ?? '')}"></label>`).join('') : '<p class="hint">צריך רשימת ילדים (עוד ← הכיתה שלי).</p>'}
      ${low.length ? `<div class="lowbox"><b>צריכים חיזוק (מתחת ל־60%):</b> ${low.map(k => `<button class="linkbtn" data-kid="${esc(k.name)}">${esc(k.name)}</button>`).join(', ')}</div>` : ''}
      <button class="linkbtn danger-l" data-gdel="${open.id}">מחיקת המבדק</button>
    </div>`;
    return h;
  }
  h += `<div class="card">${cardHead('plus', 'ציון חדש')}
    <form data-gnew class="gnew">
      <p class="gn-lbl">סוג</p>
      <div class="gkinds">${GKINDS.map((k, n) => `<label><input type="radio" name="kind" value="${k}" ${n ? '' : 'checked'}><span>${k}</span></label>`).join('')}</div>
      <label class="field gn-other">איזה סוג?<input name="kindOther" placeholder="למשל: הצגה בעל פה" autocomplete="off"></label>
      <div class="gn-row"><label class="field">שם<input name="title" placeholder="למשל: הכתבה ח.ב.ר" required autocomplete="off"></label><label class="field gn-max">מתוך<input name="max" type="number" inputmode="numeric" value="100"></label></div>
      <button class="cta">${ic('plus')} יצירה והזנת ציונים</button></form></div>`;
  if (!state.grades.length) h += `<div class="card">${estate('e-grades', 'עוד אין ציונים', 'יוצרים למעלה מבחן או הכתבה, מזינים ציון לכל ילד – ורואים ממוצע ומי צריך חיזוק.')}</div>`;
  h += `<p class="hint" style="text-align:center"><button class="linkbtn" data-act="grecover">ציונים נעלמו? שחזור מהעותקים שבמכשיר</button></p>`;
  if (state.grades.length) h += `<div class="card">${cardHead('chart', 'כל הציונים', `<span class="cnt">${state.grades.length}</span>`)}${state.grades.slice().reverse().map(g => { const v = Object.values(g.scores).filter(x => x !== '' && x != null).map(Number); return `<button class="pmhist" data-gopen="${g.id}"><span class="tpill">${esc(g.kind)}</span><span class="grow"><b>${esc(g.title)}</b><small>${v.length ? `ממוצע ${Math.round(v.reduce((a, b) => a + b, 0) / v.length)} · ${v.length} ציונים` : 'עוד לא הוזנו ציונים'}</small></span>${ic('chevL', 'chev')}</button>`; }).join('')}</div>`;
  const strug = state.kids.map(k => ({ k, gs: kidGrades(k.name) })).filter(x => x.gs.length).map(x => ({ ...x, a: Math.round(x.gs.reduce((s, y) => s + pct(y.v, y.g.max), 0) / x.gs.length) })).filter(x => x.a < 70).sort((a, b) => a.a - b.a);
  if (strug.length) h += `<div class="card">${cardHead('users', 'כדאי לחזק', `<span class="cnt">${strug.length}</span>`)}<p class="dim">ממוצע מתחת ל־70% – מתאים לקבוצת פרטני</p>${strug.map(x => `<button class="pmhist" data-kid="${esc(x.k.name)}"><span class="grow"><b>${esc(x.k.name)}</b></span><b class="low">${x.a}%</b></button>`).join('')}</div>`;
  return h;
}

// ================================================================ PLANNING: next week from this one, lesson bank, events calendar
function nextWeekFrom(w) {
  const logs = state.logs[w.id] || {};
  const d0 = w.days.find(x => x.date); const [dd0, mm0] = d0.date.split('.').map(Number);
  const start = addDays(new Date(w.year, mm0 - 1, dd0), 7 - d0.dow);
  const carried = [];
  const days = w.days.map(d => ({ dow: d.dow, periods: d.periods.map(p => {
    const l = logs[`${d.dow}:${p.label}`];
    const keep = l && (l.s === 'skip' || l.s === 'part');
    if (keep) carried.push(`יום ${d.name}: ${p.title}${l.s === 'part' ? ' (חלקית)' : ''}`);
    const c = JSON.parse(JSON.stringify(p));
    return keep ? { ...c, homework: [], badges: [l.s === 'part' ? 'המשך מהשבוע הקודם' : 'עבר מהשבוע הקודם'] }
      : { ...c, title: look(p).n === 'שיעור' ? p.title : (/מפגש בוקר|צוות|פרטני/.test(p.title) ? p.title : look(p).n), sections: [], materials: [], homework: [], links: [], badges: [] };
  }) }));
  const wk = buildWeek(days, isoDay(start), { title: w.number ? `שבוע ${w.number + 1}` : '', number: w.number ? w.number + 1 : null });
  const dn = dictNext(w);
  wk.notes = [...(carried.length ? [{ label: 'עבר מהשבוע הקודם', text: carried.join(' · ') }] : []), ...(dn.words.length ? [{ label: `מילים להכתבה${dn.topic ? ' · ' + dn.topic : ''}`, text: dn.words.join(', ') }] : [])];
  return { wk, carried };
}
function viewBank() {
  let h = top('מאגר שיעורים', 'שיעורים ששמרת – לשימוש חוזר בכל שבוע ובכל שנה', 'star', { back: 'more' });
  const q = (state.bankQ || '').trim();
  h += `<label class="search">${ic('search')}<input id="bankq" type="search" placeholder="חיפוש שיעור" value="${esc(q)}"></label>`;
  const list = state.bank.filter(b => !q || (b.p.title + ' ' + look(b.p).n + ' ' + b.p.sections.map(s => s.text).join(' ')).includes(q));
  if (!state.bank.length) return h + `<p class="hint">שומרים שיעור בלחיצה על "⭐ שמירה במאגר" בתוך כל שיעור במסך השבוע.</p>`;
  const by = new Map(); for (const b of list) { const n = look(b.p).n; by.set(n, [...(by.get(n) || []), b]); }
  for (const [n, bs] of by) h += `<div class="card">${cardHead('book', esc(n), `<span class="cnt">${bs.length}</span>`)}${bs.map(b => `<button class="pmhist" data-bank="${b.id}"><span class="grow"><b>${esc(b.p.title)}</b><small>${esc(b.p.sections.map(s => s.label).filter(Boolean).join(' · ') || b.p.subtitle || '')}</small></span>${ic('chevL', 'chev')}</button>`).join('')}</div>`;
  return h;
}
function bankSheet(id) {
  const b = state.bank.find(x => x.id === id); if (!b) return;
  const w = pickWeek();
  openOverlay(`<div class="ov sheet">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('star')}<h2>${esc(b.p.title)}</h2></div>
    ${b.p.sections.filter(s => s.text).map(s => `<p class="sec"><b>${esc(s.label)}</b> – ${esc(s.text)}</p>`).join('')}
    ${b.p.materials.length ? `<p class="dim">☐ ${b.p.materials.map(m => esc(m.text)).join(' · ')}</p>` : ''}
    ${w ? `<p class="pmlbl">להוסיף לשבוע ${esc(w.number || '')} ביום:</p><div class="fchips">${w.days.map(d => `<button class="fc" data-bankto="${id}|${d.dow}">יום ${esc(d.name)}</button>`).join('')}</div>` : ''}
    <button class="linkbtn danger-l" data-bankdel="${id}">מחיקה מהמאגר</button>
  </div>`);
}
function addFromBank(id, dow) {
  const b = state.bank.find(x => x.id === id), w = pickWeek(), d = w.days.find(x => x.dow === +dow);
  const free = LABELS.find(l => !d.periods.some(p => p.label === l)) || '9';
  const [s, e] = bellFor(free);
  const p = { ...JSON.parse(JSON.stringify(b.p)), label: free, start: s || b.p.start, end: e || b.p.end, homework: [], edited: true };
  d.periods.push(p); d.periods.sort((a, c) => mins(a.start) - mins(c.start));
  logChange(w, d, p.title, null, { label: p.label, start: p.start });
  save(); closeOverlay(); state.dayDow = d.dow; go('day'); toast(`נוסף ליום ${d.name} (${free === 'בוקר' ? 'בוקר' : 'שעה ' + free}) – אפשר לערוך`);
}
function allEvents(daysAhead = 60) {
  const t0 = new Date(now().toDateString()), end = addDays(t0, daysAhead), out = [];
  const push = (d, icon, text, kind) => { if (d >= t0 && d <= end) out.push({ d, icon, text, kind }); };
  for (const w of sortedWeeks()) for (const d of w.days) {
    const dd = dayDate(w, d); if (!dd) continue;
    for (const p of d.periods) {
      const tx = `${p.title} ${p.subtitle}`;
      if (/מבדק|משימת הערכה|מבחן/.test(tx)) push(dd, '📝', p.title, 'test');
      else if (/הכתבה/.test(tx)) push(dd, '✍️', 'הכתבה', 'dict');
      else if (/מסיב|טיול|יום הליכה|טקס(?!ט)|שובר שגרה|חגיג/.test(tx)) push(dd, '🎉', p.title, 'event');
    }
  }
  for (const k of state.kids) if (k.bd) { const [dd, mm] = k.bd.split('.').map(Number); for (const y of [t0.getFullYear(), t0.getFullYear() + 1]) push(new Date(y, mm - 1, dd), '🎂', `יום הולדת ל${k.name}`, 'bday'); }
  for (const x of state.todos) if (!x.done && x.date) push(new Date(x.date + 'T00:00'), '📌', x.text, 'todo');
  for (const e of state.events) push(new Date(e.date + 'T00:00'), e.icon || '⭐', e.text, 'mine');
  let from = t0; for (let i = 0; i < 6; i++) { const h = nextHoliday(from, daysAhead); if (!h || h.date > end) break; push(h.date, '🕎', h.name, 'holiday'); from = addDays(h.date, 1); }
  return out.sort((a, b) => a.d - b.d);
}
function viewCalendar() {
  let h = top('לוח אירועים', 'מבדקים, הכתבות, חגים, ימי הולדת ותזכורות – הכל על ציר אחד', 'calendar', { back: 'cls' });
  h += `<div class="card">${cardHead('plus', 'אירוע חדש')}<form data-evnew class="an-grid evnew"><input name="text" placeholder="טיול שנתי" required><input name="date" type="date" value="${isoDay(now())}" required><button class="cta" style="grid-column:1/-1">${ic('plus')} הוספה</button></form></div>`;
  h += `<button class="attline" data-act="ics">${ic('calendar')}<span class="grow"><b>הוספה ליומן בטלפון</b> · מבדקים, הכתבות, אירועים וימי הולדת</span>${ic('chevL', 'chev')}</button>`;
  const ev = allEvents(60); let last = '';
  if (!ev.length) return h + '<p class="hint">אין אירועים בחודשיים הקרובים.</p>';
  h += '<div class="card evlist">';
  for (const e of ev) {
    const key = e.d.toDateString();
    if (key !== last) { const diff = Math.round((e.d - new Date(now().toDateString())) / 864e5); h += `<h4 class="evday">${diff === 0 ? 'היום' : diff === 1 ? 'מחר' : `יום ${DAY_FULL[e.d.getDay()]}`} · ${e.d.getDate()}.${e.d.getMonth() + 1}</h4>`; last = key; }
    h += `<div class="row"><span>${e.icon}</span><span class="grow">${esc(e.text)}</span>${e.kind === 'mine' ? `<button class="iconbtn" data-evdel="${esc(e.text)}|${isoDay(e.d)}" aria-label="מחיקה">${ic('trash')}</button>` : ''}</div>`;
  }
  return h + '</div><p class="hint">האירועים נאספים לבד מהתכנון, מימי ההולדת, מהתזכורות ומלוח השנה העברי. ערב לפני כל אירוע תגיע התראה.</p>';
}

// ================================================================ SHARING a week with another teacher (file, no server)
async function shareWeek(w) {
  const data = JSON.stringify({ app: 'hakita-week', v: 1, from: state.name, week: { ...w, importedAt: new Date().toISOString() } });
  const file = new File([data], `תכנון ${w.number ? 'שבוע ' + w.number : w.title || 'שבועי'}.kita.json`, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], text: `תכנון ${w.number ? 'שבוע ' + w.number : 'שבועי'} מ${state.name || 'הכיתה שלי'} – פותחים באפליקציה Classora ← עוד ← להעלות תכנון` }).catch(() => {}); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
}
async function tryImportWeek(file) {
  if (!/\.json$/i.test(file.name) && file.type !== 'application/json') return false;
  try {
    const j = JSON.parse(await file.text());
    if (j.app !== 'hakita-week' || !j.week) return false;
    const wk = j.week;
    if (state.weeks[wk.id] && !await ask('כבר יש שבוע עם אותם תאריכים. להחליף אותו?')) return true;
    state.logs[wk.id] = {}; saveGenericWeek(wk); toast(`התכנון${j.from ? ' של ' + j.from : ''} נוסף ✨`); return true;
  } catch { return false; }
}

// ================================================================ HELP: report a problem, short guide, local backups
// problem reports: sent to the server; the app owner gets a push and reads them in "דיווחים"
const repo = { admin: false, open: 0, items: null };
async function repApi(op, body, q = '') {
  try { await ID.refreshSession(); } catch { /* fine */ }
  const r = await fetch(`/api/report?op=${op}${q}`, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'http ' + r.status), { code: j.error, status: r.status });
  return j;
}
async function repMe() { if (!sync.user) return; try { const j = await repApi('me'); const ch = j.admin !== repo.admin || j.open !== repo.open; Object.assign(repo, j); if (ch && ['more', 'reports'].includes(state.tab)) rerender(); } catch { /* offline */ } }
async function repLoad() { try { repo.items = (await repApi('list')).items; repo.open = repo.items.filter(r => !r.done).length; } catch { repo.items = repo.items || []; toast('לא הצלחתי לטעון את הדיווחים'); } if (state.tab === 'reports') rerender(); }
function viewReports() {
  let h = top('דיווחים', 'מה משתמשות דיווחו שלא עובד', 'star', { back: 'more' });
  if (!repo.admin) return h + `<div class="card"><p class="dim">המסך הזה פתוח רק למנהלת האפליקציה.</p></div>`;
  if (!repo.items) { repLoad(); return h + `<div class="card"><p class="dim">טוען…</p></div>`; }
  if (!repo.items.length) return h + `<div class="tlempty">${ic('check')}<span class="grow">אין דיווחים. הכל עובד 🎉</span></div>`;
  const fmt = iso => { const d = new Date(iso); return `${d.getDate()}.${d.getMonth() + 1} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  return h + repo.items.map(r => `<div class="card rep ${r.done ? 'done' : ''}">
    <div class="rep-h"><b class="grow">${esc(r.name || r.email || 'משתמשת')}</b><small class="dim">${fmt(r.at)}</small></div>
    ${r.name && r.email ? `<small class="dim">${esc(r.email)}</small>` : ''}
    <p class="rep-t">${esc(r.text)}</p>
    <details class="rep-m"><summary>פרטי מכשיר</summary><pre>${esc(r.meta)}</pre></details>
    <div class="rep-shot" id="shot-${esc(r.id)}"></div>
    <div class="btnrow">${r.shot ? `<button class="cta soft" data-repshot="${esc(r.id)}">${ic('screen')} צילום מסך</button>` : ''}
      <button class="cta ${r.done ? 'soft' : ''}" data-repdone="${esc(r.id)}">${r.done ? 'פתיחה מחדש' : `${ic('check')} טופל`}</button>
      <button class="iconbtn" data-repdel="${esc(r.id)}" aria-label="מחיקה">${ic('trash')}</button></div>
  </div>`).join('');
}
async function shrinkImage(file, max = 1280) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', .72);
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}
// after a plan is read: what was found, and a clear warning when the files were missed
function importSummary(wk, n, empty) {
  const files = wk.days.reduce((a, d) => a + d.periods.reduce((b, p) => b + p.links.filter(l => l.url).length, 0), 0);
  const prep = Object.values(wk.prep || {}).reduce((a, ss) => a + ss.reduce((b, sc) => b + sc.items.length, 0), 0);
  const tile = (v, l, warn) => `<div class="tile ${warn ? 'warn' : ''}"><b>${v}</b><span>${l}</span></div>`;
  openOverlay(`<div class="ov sheet impsum">
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('check')}<h2>${wk.number ? 'שבוע ' + esc(wk.number) : 'השבוע'} נטען</h2></div>
    <div class="tiles">${tile(n, `שיעורים ב־${wk.days.length} ימים`)}${tile(files, 'קבצים', !files)}${tile(prep, 'פריטים להכין')}</div>
    ${empty.length ? `<p class="hint">ימים בלי שיעורים: ${esc(empty.join(', '))}</p>` : ''}
    ${(() => { const k = wk.days.reduce((a, d) => a + prepSuggestions(wk, d).length, 0); return k ? `<p class="hint">✨ גזרתי עוד ${k} משימות מתוך השיעורים – מחכות לאישור במסך "להכין"</p>` : ''; })()}
    ${!files ? `<div class="lowbox"><b>לא נמצאו קבצים בתכנון.</b> אם יש בו קישורים (📎) – משהו לא נקרא נכון. כדאי לדווח, ונתקן.</div>
      <button class="cta soft" data-act="report">${ic('warn')} דיווח על הבעיה</button>` : ''}
    <button class="cta" data-act="close">יאללה לשבוע</button>
  </div>`);
}
// ---------------------------------------------------------------- automatic niqqud (Dicta)
function nakdanSheet(text = state._nk || '', out = '') {
  openOverlay(`<form class="ov sheet nksheet" data-nakdan>
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('pencil')}<h2>נקדן</h2></div>
    <label class="field">טקסט בלי ניקוד<textarea name="t" rows="4" placeholder="מדביקים או כותבים כאן…" required>${esc(text)}</textarea></label>
    <button class="cta">${ic('sparkle')} ניקוד</button>
    ${out ? `<label class="field">עם ניקוד <small class="dim">(אפשר לתקן ידנית)</small><textarea id="nkOut" class="nkout" rows="5">${esc(out)}</textarea></label>
      <div class="btnrow"><button type="button" class="cta soft" data-act="nkcopy">${ic('link')} העתקה</button><button type="button" class="cta soft" data-act="nkproj">${ic('screen')} הקרנה</button></div>` : ''}
    <p class="hint">הניקוד נעשה אוטומטית באדיבות <b>דיקטה</b> – כדאי לעבור על התוצאה לפני שמחלקים.</p>
  </form>`);
}
function reportSheet() {
  openOverlay(`<form class="ov sheet" data-report>
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('warn')}<h2>משהו לא עובד?</h2></div>
    <label class="field">מה קרה?<textarea name="what" rows="4" placeholder="לחצתי על… ואז…" required></textarea></label>
    <label class="filepick">${ic('upload')} <span id="shotName">צירוף צילום מסך (לא חובה)</span><input type="file" name="shot" accept="image/*" hidden></label>
    <p class="hint">יחד עם התיאור נשלחים גרסה ${APP_V}, סוג המכשיר והמסך שהיית בו – בלי שום מידע על התלמידים.${sync.user ? ' הדיווח מגיע ישר לצוות האפליקציה.' : ''}</p>
    <button class="cta">${ic('upload')} שליחה</button>
  </form>`);
}
const GUIDE = [
  ['home', 'עכשיו', 'מה מתנהל ברגע זה: השיעור, השלבים, מה צריך והקבצים. "מצב בכיתה" פותח הכל בגדול עם טיימר ו"מי עונה?".', 0],
  ['calendar', 'השבוע', 'כל השבוע, יום אחרי יום. לוחצים על שיעור כדי לפתוח, לערוך, לשמור במאגר או לשתף עם חברה.', 1],
  ['check', 'להכין', 'מה להדפיס, לשכפל ולהביא לכל יום – עם כמויות לפי מספר התלמידים. מסמנים וי, והיום מוכן.', 2],
  ['users', 'הכיתה', 'הילדים, כרטיס לכל ילד, ציונים, יומן, ימי הולדת והודעות להורים. מורה עם כמה כיתות עוברת ביניהן כאן.', 3],
  ['dots', 'עוד', 'תכנון שבוע חדש, מאגר שיעורים, כלים לשיעור, קבצים, מורות חברות והגדרות.', 4],
];
function guideSheet(i = 0) {
  const [icn, t, d] = GUIDE[i];
  openOverlay(`<div class="ov sheet guide">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="gd-tabs">${['home', 'calendar', 'check', 'users', 'dots'].map((x, j) => `<span class="${GUIDE[i][3] === j ? 'on' : ''}">${ic(x)}</span>`).join('')}</div>
    <div class="gd-ic">${ic(icn)}</div><h2>${t}</h2><p>${d}</p>
    <div class="gd-dots">${GUIDE.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</div>
    <button class="cta" data-guide="${i + 1 < GUIDE.length ? i + 1 : 'end'}">${i + 1 < GUIDE.length ? 'הבא' : 'מתחילים ✨'}</button>
  </div>`);
}
// Lost grades come back from every copy this device still has: the daily snapshots, and the old address's data
async function oldCopies(pin) {
  const out = [];
  const take = async (raw, key) => { try { let d = JSON.parse(raw); if (d && d.enc) { if (!key) return; d = await decryptJSON(d, key); } if (d && d.grades) out.push(d.grades); } catch { /* unreadable copy */ } };
  for (const sn of (await getBlob('snaps').catch(() => null)) || []) await take(sn.data, cryptoKey);
  const old = localStorage.getItem('hk-mig-old');
  if (old) { let key = cryptoKey; const lk = localStorage.getItem('hk-mig-lock'); if (JSON.parse(old).enc && lk && pin) { try { key = await deriveKey(pin, unb64(JSON.parse(lk).salt)); } catch { /* */ } } await take(old, key); }
  try { for (const gs of JSON.parse(localStorage.getItem('hk-mig-grades') || '[]')) out.push(gs); } catch { /* */ }
  return out;
}
async function recoverGrades(loud, pin) {
  if (appLocked) return 0;
  const before = state.grades.reduce((n, g) => n + Object.keys(g.scores || {}).length, 0), tests = state.grades.length;
  let merged = state.grades;
  for (const gs of await oldCopies(pin)) merged = mergeGrades(merged, gs);
  const after = merged.reduce((n, g) => n + Object.keys(g.scores || {}).length, 0);
  if (after > before || merged.length > tests) { state.grades = merged; save(); if (state.tab === 'grades') rerender(); toast(`חזרו ${merged.length - tests} מבדקים ו־${after - before} ציונים ✓`, 4000); return after - before; }
  if (loud) toast('לא מצאתי במכשיר הזה ציונים שנמחקו. כדאי לנסות גם במכשיר השני שבו הזנת אותם 💜', 5000);
  return 0;
}
// a daily snapshot kept on the phone (last 10), in addition to the account sync
async function dailySnap() {
  try {
    const list = (await getBlob('snaps').catch(() => null)) || [];
    const today = isoDay(new Date());
    if (list[0] && list[0].day === today) list.shift();
    const o = {}; for (const k of SAVED) o[k] = state[k];
    list.unshift({ day: today, at: Date.now(), data: cryptoKey ? JSON.stringify(await encryptJSON(o)) : JSON.stringify(o) });
    await putBlob('snaps', list.slice(0, 10));
    localStorage.setItem('hk-snap', String(Date.now()));
  } catch { /* storage full or private mode */ }
}
async function snapsSheet() {
  const list = (await getBlob('snaps').catch(() => null)) || [];
  openOverlay(`<div class="ov sheet">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('clock')}<h2>שחזור לגרסה קודמת</h2></div>
    <p class="dim">כל יום נשמר לבד עותק של כל המידע בטלפון (10 הימים האחרונים).</p>
    ${list.length ? list.map((s, i) => `<button class="pmhist" data-snap="${i}"><span class="tpill">${s.day.split('-').reverse().slice(0, 2).join('.')}</span><span class="grow"><b>${new Date(s.at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}</b></span>${ic('chevL', 'chev')}</button>`).join('') : '<p class="hint">עוד אין עותקים – הראשון יישמר היום.</p>'}
  </div>`);
}


// ================================================================ ROLES & CLASSES
// role: 'home' = homeroom teacher, 'both' = homeroom + subject teacher, 'subject' = subject teacher only.
// Each class keeps its own children; state.kids always holds the children of the class in view.
const ROLES = {
  home: ['מחנכת', 'כיתה אחת שלי – ילדים, הורים, ימי הולדת'],
  both: ['מחנכת וגם מורה מקצועית', 'הכיתה שלי + כיתות נוספות שאני מלמדת בהן מקצוע'],
  subject: ['מורה מקצועית', 'מלמדת מקצוע בכמה כיתות'],
};
// two checkboxes – homeroom and/or subject teacher – stored as one role
const roleSet = r => new Set(r === 'both' ? ['home', 'subject'] : r ? [r] : []);
const roleOf = set => set.has('home') && set.has('subject') ? 'both' : set.has('subject') ? 'subject' : set.has('home') ? 'home' : '';
const ROLE_BOX = { get home() { return [g('מחנכת', 'מחנך'), g('יש לי כיתה שאני מחנכת – ילדים, הורים, ימי הולדת', 'יש לי כיתה שאני מחנך – ילדים, הורים, ימי הולדת')]; }, get subject() { return [g('מורה מקצועית', 'מורה מקצועי'), g('אני מלמדת מקצוע, בכיתה אחת או בכמה כיתות', 'אני מלמד מקצוע, בכיתה אחת או בכמה כיתות')]; } };
const rolePick = (role, attr) => { const st = roleSet(role); return `<div class="rolepick">${Object.entries(ROLE_BOX).map(([k, [t, d]]) => `<button class="${st.has(k) ? 'on' : ''}" ${attr}="${k}" role="checkbox" aria-checked="${st.has(k)}"><span class="rbox">${ic(k === 'home' ? 'home' : 'book')}<i class="rchk">${ic('check')}</i></span><span class="rtx"><b>${t}</b><small>${d}</small></span></button>`).join('')}</div><p class="hint">אפשר לסמן אחת מהן או את שתיהן</p>`; };
const curCls = () => state.classes.find(c => c.id === state.curClass) || state.classes[0] || null;
function ensureClasses() {
  if (!state.classes.length) {
    const id = 'c' + uid();
    state.classes.push({ id, name: state.prefs.cls || 'הכיתה שלי', size: +state.prefs.classSize || state.kids.length || 0, kids: state.kids, home: true, subject: '' });
    state.curClass = id;
  }
  if (!state.prefs.role) state.prefs.role = 'home';
  if (!curCls()) state.curClass = state.classes[0].id;
}
function syncCls() { const c = curCls(); if (c) { c.kids = state.kids; if (+state.prefs.classSize) c.size = +state.prefs.classSize; } }
function switchClass(id) {
  syncCls();
  const c = state.classes.find(x => x.id === id); if (!c) return;
  state.curClass = id; state.kids = c.kids || (c.kids = []); state.prefs.classSize = c.size || ''; state.prefs.cls = c.name;
  save(); rerender(); toast(`עברת ל${c.name}`);
}
const multiCls = () => state.classes.length > 1;
const clsSizeFor = name => { const c = state.classes.find(x => x.name === name); return c && +c.size ? +c.size : 0; };
// find a class name written inside an imported lesson ("ג׳2 – חשבון")
function tagClasses(wk) {
  if (!multiCls()) return;
  const norm = s => String(s || '').replace(/["'״׳`]/g, '').replace(/\s/g, '');
  for (const d of wk.days) for (const p of d.periods) {
    if (p.cls) continue;
    const hay = norm(p.title + ' ' + p.subtitle);
    const c = state.classes.find(x => norm(x.name) && hay.includes(norm(x.name)));
    if (c) p.cls = c.name;
  }
}
const clsChips = (sel, attr = 'data-cls') => `<div class="fchips clschips">${state.classes.map(c => `<button class="fc ${c.id === sel ? 'on' : ''}" ${attr}="${c.id}">${c.home ? ic('home') + ' ' : ''}${esc(c.name)}</button>`).join('')}</div>`;
function classesSheet() {
  syncCls();
  openOverlay(`<div class="ov sheet">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('users')}<h2>הכיתות שלי</h2></div>
    <p class="pmlbl">התפקיד שלי</p>
    ${rolePick(state.prefs.role, 'data-role')}
    <p class="pmlbl">כיתות</p>
    ${state.classes.map(c => `<div class="clsrow"><span class="grow"><b>${c.home ? '🏠 ' : ''}${esc(c.name)}</b><small>${c.subject ? esc(c.subject) + ' · ' : ''}${(c.kids || []).length} ילדים${c.size ? ` · ${c.size} תלמידים` : ''}</small></span>
      <button class="iconbtn" data-clsedit="${c.id}" aria-label="עריכה">${ic('pencil')}</button>${state.classes.length > 1 ? `<button class="iconbtn" data-clsdel="${c.id}" aria-label="מחיקה">${ic('trash')}</button>` : ''}</div>`).join('')}
    <form class="clsnew" data-clsnew>
      <div class="an-grid"><input name="name" placeholder="שם הכיתה, למשל ג׳1" required><input name="size" type="number" inputmode="numeric" placeholder="מס׳ תלמידים"></div>
      <input name="subject" placeholder="${g('מה אני מלמדת שם?', 'מה אני מלמד שם?')} (למשל אנגלית)">
      <button class="cta soft">${ic('plus')} הוספת כיתה</button>
    </form>
  </div>`);
}

// ================================================================ "הכיתה" – everything about the children in one place
function viewHub() {
  ensureClasses();
  const c = curCls();
  let h = top(c ? esc(c.name) : 'הכיתה', multiCls() ? 'בוחרים כיתה – והכל מתעדכן לפיה' : 'הילדים, ההורים והמעקב – במקום אחד', 'users');
  h += `<div class="hubcls">${multiCls() ? clsChips(state.curClass) : ''}<button class="linkbtn" data-act="classes">${ic('settings')} ${multiCls() ? 'ניהול כיתות' : 'יש לי עוד כיתות'}</button></div>`;
  const tiles = [['phone2', 'הודעה להורים', 'data-go="msgs"', ''], ['star', 'ציונים', 'data-go="grades"', state.grades.filter(g => !g.cls || g.cls === state.curClass).length || ''],
    ['pencil', 'יומן כיתה', 'data-go="journal"', openActions().length || ''], ['medal', 'ניקוד ורמזור', 'data-go="class"', ''], ['users', 'עריכת הרשימה', 'data-go="kids"', state.kids.length || ''], ['calendar', 'לוח אירועים', 'data-go="calendar"', ''], ['chair', 'מקומות ישיבה', 'data-go="seats"', ''], ['flag', 'חוקי הכיתה', 'data-go="rules"', toLines(clsRules().rules).length || '']];
  const HUES = ['hue-rose', 'hue-gold', 'hue-lav', 'hue-apr', 'hue-sage', 'hue-blue'];
  h += attLine();
  h += `<button class="attline ${cast.on ? '' : 'todo'}" data-act="cast">${ic('screen')}<span class="grow"><b>מסך הכיתה</b> · ${cast.on ? 'מחובר – לחיצה לשליטה' : 'להקרין מהטלפון למחשב בכיתה'}</span>${ic('chevL', 'chev')}</button>`;
  h += `<div class="hubgrid">${tiles.map(([i, l, a, n], k) => `<button class="${HUES[k % 6]}" ${a}><span class="ti">${ic(i)}</span><b>${l}</b>${n ? `<em>${n}</em>` : ''}</button>`).join('')}</div>`;
  if (!state.kids.length) h += `<div class="card">${estate('e-kids', 'עוד אין ילדים בכיתה', '')}<p class="dim">מדביקים רשימת שמות (ואם רוצים גם יום הולדת וטלפון של הורה) – ואז יש כרטיס לכל ילד, "מי עונה?", ימי הולדת והודעות אישיות.</p><button class="cta" data-go="kids">${ic('plus')} הוספת הילדים</button></div>`;
  else {
    const q = quietKids(7);
    if (q.length && state.kids.length - q.length >= state.kids.length / 3) h += `<div class="card quiet">${cardHead('heart', 'השבוע עוד לא נרשם כלום על', `<span class="cnt">${q.length}</span>`)}<div class="fchips wrap">${q.slice(0, 6).map(k => `<button class="fc" data-kid="${esc(k.name)}">${esc(k.name)}</button>`).join('')}${q.length > 6 ? `<span class="dim">ועוד ${q.length - 6}</span>` : ''}</div></div>`;
    h += `<div class="card">${cardHead('user', 'הילדים', `<span class="cnt">${state.kids.length}</span>`)}<div class="kidgrid">${state.kids.map(k => { const n = kidNotes(k.name).length; return `<button data-kid="${esc(k.name)}"><span class="av">${esc(k.name[0] || '?')}</span><b>${esc(k.name.split(' ')[0])}</b>${n ? `<em>${n}</em>` : ''}</button>`; }).join('')}</div></div>`;
  }
  h += insightsCard();
  if (state.kids.length) h += `<div class="card">${cardHead('users', 'אסיפת הורים')}<p class="dim">דף הכנה לכל ילד: חוזקות, מה לחזק, ציונים, נוכחות ומקום לכתוב בזמן השיחה.</p>
    <div class="btnrow"><button class="cta soft" data-act="meetall">${ic('printer')} דפים לכל הכיתה</button><button class="cta soft" data-act="evalall">${ic('text')} טיוטות הערכה</button></div></div>`;
  h += bdCard(14, 'ימי הולדת בשבועיים הקרובים');
  return h;
}

// ================================================================ ONBOARDING: a short setup, then a tour
function viewOnboard() {
  const st = state.onb || (state.onb = { step: 0, name: state.name || '', role: '', home: '', size: '', classes: [], subject: '' });
  const steps = 4, dots = `<div class="gd-dots">${Array.from({ length: steps }, (_, i) => `<i class="${i === st.step ? 'on' : ''}"></i>`).join('')}</div>`;
  let body = '';
  if (st.step === 0) body = `<div class="onb-logo">${logo('wlogo')}</div><h1>${g('ברוכה הבאה', 'ברוך הבא')} ל־Classora</h1><p class="onb-tag" dir="ltr">Your classroom. Your universe.</p>
    <p class="onb-sub">התכנון השבועי, הכיתה וההורים – מסודרים במקום אחד. ארבעה צעדים קצרים ומתחילים.</p>
    <form class="card onb-form" data-onbstep="0"><label class="field">איך קוראים לך?<input name="name" required value="${esc(st.name)}" placeholder="השם שלך" autocomplete="given-name"></label>
      <p class="pmlbl">איך לפנות אלייך?</p><div class="seg"><button type="button" class="${!state.prefs.male ? 'on' : ''}" data-addr="f">את</button><button type="button" class="${state.prefs.male ? 'on' : ''}" data-addr="m">אתה</button></div>
      <button class="cta">הבא</button></form>
    <p class="hint">יש לך כבר חשבון? <button class="linkbtn" data-act="onblogin">התחברות</button></p>`;
  if (st.step === 1) body = `<div class="onb-ill">${illImg('class', 'md')}</div><h1>${esc(st.name)}, מה התפקיד שלך?</h1><p class="onb-sub">אפשר לשנות בכל רגע (הכיתה ← ניהול כיתות)</p>
    <div class="big">${rolePick(st.role, 'data-onbrole')}</div>
    <button class="cta" data-onbnext="2" ${st.role ? '' : 'disabled'}>הבא</button>
    <button class="linkbtn" data-onbback="1">חזרה</button>`;
  if (st.step === 2) body = `<div class="onb-ill">${illImg('school', 'md')}</div><h1>הכיתות שלך</h1>
    <form class="card onb-form" data-onbstep="2">
      ${st.role !== 'subject' ? `<p class="pmlbl">${ic('home')} הכיתה שאני מחנכת</p><div class="an-grid"><input name="home" value="${esc(st.home)}" placeholder="למשל ב׳2" ${st.role !== 'subject' ? 'required' : ''}><input name="size" type="number" inputmode="numeric" value="${esc(st.size)}" placeholder="מס׳ תלמידים"></div>` : ''}
      ${st.role !== 'home' ? `<p class="pmlbl">${ic('book')} ${st.role === 'both' ? 'כיתות נוספות שאני מלמדת' : 'הכיתות שאני מלמדת'}</p>
        <input name="more" value="${esc(st.classes.join(', '))}" placeholder="למשל ג׳1, ג׳2, ד׳3" ${st.role === 'subject' ? 'required' : ''}>
        <input name="subject" value="${esc(st.subject)}" placeholder="מה אני מלמדת? (למשל אנגלית)">` : ''}
      <button class="cta">הבא</button>
    </form><button class="linkbtn" data-onbback="1">חזרה</button>`;
  if (st.step === 3) body = `<div class="onb-ill">${slotImg('welcome', 'md')}</div><h1>איך מתחילים?</h1><p class="onb-sub">התכנון השבועי הוא הלב של האפליקציה – ממנו נבנים "עכשיו", "להכין" וההודעות להורים.</p>
    <div class="onb-start">
      <button data-onbgo="upload">${ic('upload')}<b>יש לי תכנון</b><small>PDF, Word, Excel או טקסט – בכל מבנה</small></button>
      <button data-onbgo="manual">${ic('pencil')}<b>אבנה שבוע כאן</b><small>מוסיפים שיעורים יום אחרי יום</small></button>
      <button data-onbgo="later">${ic('sparkle')}<b>אחר כך</b><small>קודם להסתובב באפליקציה</small></button>
    </div><button class="linkbtn" data-onbback="2">חזרה</button>`;
  return `<section class="onb">${dots}${body}</section>`;
}
function finishOnboard(go2) {
  const st = state.onb;
  state.name = st.name; state.prefs.role = st.role || 'home';
  const mk = (name, extra) => ({ id: 'c' + uid(), name, size: 0, kids: [], home: false, subject: st.subject || '', ...extra });
  state.classes = [];
  if (st.role !== 'subject' && st.home) state.classes.push(mk(st.home, { home: true, size: +st.size || 0, kids: state.kids, subject: '' }));
  for (const n of st.classes) if (n && !state.classes.some(c => c.name === n)) state.classes.push(mk(n));
  if (!state.classes.length) state.classes.push(mk(st.home || 'הכיתה שלי', { home: st.role !== 'subject' }));
  const c0 = state.classes[0];
  state.curClass = c0.id; state.kids = c0.kids; state.prefs.cls = c0.name; state.prefs.classSize = c0.size || '';
  state.onboarded = true; state.onb = null; state.guided = true; save();
  go('now'); confetti();
  setTimeout(() => { if (go2 === 'upload') $('#file').click(); if (go2 === 'manual') manualSheet(); }, 500);
}
// first steps – shown on "עכשיו" until done or dismissed
function firstSteps() {
  if (state.prefs.stepsDone) return '';
  { const w0 = realWeek(), d0 = w0 && todayInWeek(w0), ph0 = d0 && phase(d0); if (ph0 && (ph0.kind === 'lesson' || ph0.kind === 'break')) return ''; }
  const items = [
    ['upload', 'להעלות או לבנות תכנון שבועי', !!Object.keys(state.weeks).length, 'data-act="upload"'],
    ['users', 'להוסיף את הילדים בכיתה', state.kids.length > 0, 'data-go="kids"'],
    ['clock', 'להגדיר את לוח הצלצולים של בית הספר', !!state.prefs.bell, 'data-go="bells"'],
    ['cloud', 'להתחבר לחשבון (שמירה בכל המכשירים)', !!sync.user, 'data-go="settings"'],
    ['phone2', 'לשלוח הודעה ראשונה להורים', state.pmlog.length > 0, 'data-go="msgs"'],
    ['heart', 'להוסיף מורה חברה', !!(soc.data && soc.data.friends.length), 'data-go="friends"'],
  ];
  const done = items.filter(x => x[2]).length;
  if (done === items.length) return '';
  if (!state._stepsOpen) { const nx = items.find(x => !x[2]); return `<div class="card steps fold"><button class="stepline" data-act="stepsopen"><span class="sc">${ic('flag')}</span><span class="grow"><b>צעדים ראשונים · ${done}/${items.length}</b><small>הבא: ${nx[1]}</small></span>${ic('chevD', 'chev')}</button><button class="iconbtn stepsx" data-act="stepsdone" aria-label="סגירת הצעדים הראשונים">${ic('x')}</button></div>`; }
  return `<div class="card steps">${cardHead('flag', 'צעדים ראשונים', `<span class="cnt">${done}/${items.length}</span><button class="iconbtn stepsx" data-act="stepsdone" aria-label="סגירת הצעדים הראשונים">${ic('x')}</button>`)}
    <div class="bar"><span style="--w:${done / items.length * 100}%"></span></div>
    ${items.map(([i, t, ok, a]) => `<button class="steprow ${ok ? 'done' : ''}" ${ok ? 'disabled' : a}><span class="sc">${ok ? '✓' : ic(i)}</span><span class="grow">${t}</span>${ok ? '' : ic('chevL', 'chev')}</button>`).join('')}
    </div>`;
}

// ================================================================ FRIEND TEACHERS (server: /api/social)
const soc = { data: null, busy: false, err: '' };
async function socApi(op, body, q = '') {
  try { await ID.refreshSession(); } catch { /* fine */ }
  const r = await fetch(`/api/social?op=${op}${q}`, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'http ' + r.status), { code: j.error, status: r.status });
  return j;
}
async function socLoad(force) {
  if (!sync.user || soc.busy || (soc.data && !force)) return;
  soc.busy = true;
  try { soc.data = await socApi('me'); soc.err = ''; if (!soc.data.me.name && state.name) socApi('profile', { name: state.name }).catch(() => {}); } catch (e) { soc.err = e.message; }
  soc.busy = false; if (['friends', 'now'].includes(state.tab)) rerender();
}
function viewFriends() {
  let h = top('מורות חברות', 'משתפות שיעורים ושבועות שלמים – ומקבלות שיעורים מחברות', 'heart', { back: 'more' });
  if (!sync.user) return h + `<div class="card">${cardHead('cloud', 'צריך חשבון')}<p class="dim">כדי לשתף שיעורים עם מורות אחרות, כל אחת צריכה להיות מחוברת לחשבון באפליקציה.</p><button class="cta" data-go="settings">${ic('user')} התחברות / יצירת חשבון</button></div>`;
  if (!soc.data) { socLoad(); return h + `<p class="hint">${soc.err ? 'לא הצלחתי להתחבר 😕 ' + esc(soc.err) : 'טוענת…'}</p>`; }
  const D2 = soc.data;
  h += `<div class="card mycode">${cardHead('user', 'הקוד שלי')}
    <div class="code">${esc(D2.me.code)}</div>
    <p class="dim">שולחים את הקוד לחברה. היא מוסיפה אותו אצלה, ואת מאשרת את הבקשה – ומרגע זה אתן חברות.</p>
    <div class="btnrow"><button class="cta soft" data-act="sharecode">${ic('upload')} שליחת הקוד</button></div>
  </div>`;
  h += `<div class="card">${cardHead('plus', 'הוספת חברה')}<form class="addtodo" data-friendadd><input name="code" placeholder="הקוד של החברה (6 תווים)" autocomplete="off" dir="ltr" maxlength="8"><button aria-label="הוספה">${ic('plus')}</button></form></div>`;
  if ((D2.requests || []).length) h += `<div class="card">${cardHead('heart', 'בקשות חברות', `<span class="cnt">${D2.requests.length}</span>`)}${D2.requests.map(r => `<div class="clsrow"><span class="av">${esc((r.name || '?')[0])}</span><span class="grow"><b>${esc(r.name || 'מורה')}</b><small>${esc(r.school || '')}</small></span><button class="cta sm" data-freq="accept|${r.id}">אישור</button><button class="iconbtn" data-freq="decline|${r.id}" aria-label="דחייה">${ic('x')}</button></div>`).join('')}</div>`;
  if (D2.inbox.length) h += `<div class="card">${cardHead('bell', g('נשלח אלייך', 'נשלח אליך'), `<span class="cnt">${D2.inbox.length}</span>`)}${D2.inbox.map(x => `<button class="pmhist" data-inbox="${x.id}"><span class="tpill">${x.kind === 'week' ? 'שבוע' : 'שיעור'}</span><span class="grow"><b>${esc(x.title)}</b><small>מ${esc(x.fromName || 'חברה')} · ${new Date(x.at).getDate()}.${new Date(x.at).getMonth() + 1}</small></span>${ic('chevL', 'chev')}</button>`).join('')}</div>`;
  h += `<div class="card">${cardHead('users', 'החברות שלי', `<span class="cnt">${D2.friends.length}</span>`)}${D2.friends.length ? D2.friends.map(f => `<div class="clsrow"><span class="av">${esc((f.name || '?')[0])}</span><span class="grow"><b>${esc(f.name || 'מורה')}</b><small>${esc([f.subjects, f.school].filter(Boolean).join(' · '))}</small></span><button class="cta soft sm" data-flib="${f.id}">השיעורים שלה</button><button class="iconbtn" data-funfriend="${f.id}" aria-label="הסרה">${ic('x')}</button></div>`).join('') : '<p class="dim">עוד אין חברות. שולחים את הקוד, או מוסיפים קוד של חברה.</p>'}</div>`;
  h += `<div class="card">${cardHead('star', 'שיעורים ששיתפתי עם כל החברות')}<button class="cta soft" data-flib="${D2.me.id}">צפייה ועריכה</button><p class="hint">משתפים שיעור מתוך מסך "השבוע": פותחים שיעור ← "שיתוף".</p></div>`;
  h += `<div class="card">${cardHead('pencil', 'הפרופיל שלי')}<form data-profile><label class="field">שם<input name="name" value="${esc(D2.me.name || state.name)}"></label><label class="field">בית ספר<input name="school" value="${esc(D2.me.school || '')}"></label><label class="field">מה אני מלמדת<input name="subjects" value="${esc(D2.me.subjects || '')}" placeholder="מחנכת ב׳ · שפה וחשבון"></label><button class="cta soft">שמירה</button></form></div>`;
  return h;
}
function shareLessonSheet(dow, label) {
  const w = pickWeek(), p = findPeriodIn(w, +dow, label);
  if (!sync.user) { toast('צריך להתחבר לחשבון כדי לשתף'); go('friends'); return; }
  if (!soc.data) { socLoad(true).then(() => shareLessonSheet(dow, label)); return; }
  state._share = { kind: 'lesson', title: p.title, data: { ...JSON.parse(JSON.stringify(p)), homework: [] }, to: [] };
  shareSheet();
}
function shareWeekSheet(id) {
  const w = state.weeks[id];
  if (!sync.user || !soc.data || !soc.data.friends.length) { shareWeek(w); return; }
  // the week gets a team id, so everyone it's shared with can see each other's progress
  if (!w.team && soc.data && soc.data.me && soc.data.me.id) { w.team = `${soc.data.me.id}:${w.id}`; save(); teamPush(w); }
  state._share = { kind: 'week', title: w.number ? `שבוע ${w.number}` : (w.title || 'תכנון שבועי'), data: w, to: [] };
  shareSheet();
}
function shareSheet() {
  const S2 = state._share, fr = soc.data ? soc.data.friends : [];
  openOverlay(`<div class="ov sheet">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('upload')}<h2>שיתוף ${S2.kind === 'week' ? 'שבוע' : 'שיעור'}</h2></div>
    <p class="dim">${esc(S2.title)}</p>
    ${fr.length ? `<p class="pmlbl">למי לשלוח?</p><div class="fchips wrap">${fr.map(f => `<button class="fc ${S2.to.includes(f.id) ? 'on' : ''}" data-shto="${f.id}">${S2.to.includes(f.id) ? '✓ ' : ''}${esc(f.name || 'מורה')}</button>`).join('')}</div>
      <button class="cta" data-act="shsend" ${S2.to.length ? '' : 'disabled'}>${ic('upload')} שליחה${S2.to.length ? ` ל־${S2.to.length}` : ''}</button>` : '<p class="hint">עוד אין חברות – מוסיפים ב"עוד ← מורות חברות".</p>'}
    ${S2.kind === 'lesson' ? `<button class="cta soft" data-act="shpub">${ic('star')} שיתוף עם כל החברות (בספרייה שלי)</button>` : `<button class="cta soft" data-act="shfile">${ic('file')} שליחה כקובץ (בווטסאפ / מייל)</button>`}
  </div>`);
}
async function libSheet(id) {
  const mine = soc.data && id === soc.data.me.id;
  const f = soc.data && soc.data.friends.find(x => x.id === id);
  openOverlay(`<div class="ov sheet"><button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button><div class="ovh">${ic('book')}<h2>${mine ? 'השיעורים ששיתפתי' : 'השיעורים של ' + esc(f ? f.name : 'חברה')}</h2></div><p class="hint">טוענת…</p></div>`);
  try {
    const { items } = await socApi('library', null, `&id=${encodeURIComponent(id)}`);
    state._lib = items;
    const by = new Map(); for (const it of items) { const n = look(it.data || {}).n; by.set(n, [...(by.get(n) || []), it]); }
    openOverlay(`<div class="ov sheet"><button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button><div class="ovh">${ic('book')}<h2>${mine ? 'השיעורים ששיתפתי' : 'השיעורים של ' + esc(f ? f.name : 'חברה')}</h2></div>
      ${items.length ? [...by].map(([n, its]) => `<h4 class="pmlbl">${esc(n)}</h4>${its.map(it => `<div class="clsrow"><span class="grow"><b>${esc(it.title)}</b><small>${esc((it.data.sections || []).map(s => s.label).filter(Boolean).join(' · '))}</small></span>${mine ? `<button class="iconbtn" data-unpub="${it.id}" aria-label="הסרה">${ic('trash')}</button>` : `<button class="cta soft sm" data-libtake="${it.id}">${ic('plus')} לקחת</button>`}</div>`).join('')}`).join('') : `<p class="dim">${mine ? 'עוד לא שיתפת שיעורים.' : 'היא עוד לא שיתפה שיעורים.'}</p>`}
    </div>`);
  } catch (e) { toast('לא הצלחתי לטעון 😕'); }
}
function takeLesson(p, from) {
  state.bank.push({ id: uid(), at: Date.now(), p: { ...p, from: from || '' } }); save();
  toast('נוסף למאגר השיעורים שלך ⭐ – משם מוסיפים לכל יום');
}
async function openInbox(id) {
  try {
    const { item } = await socApi('inbox-get', null, `&id=${encodeURIComponent(id)}`);
    if (!item) { toast('הפריט כבר לא קיים'); return; }
    state._inbox = item;
    const isW = item.kind === 'week';
    openOverlay(`<div class="ov sheet"><button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
      <div class="ovh">${ic(isW ? 'calendar' : 'book')}<h2>${esc(item.title)}</h2></div>
      <p class="dim">${isW ? 'שבוע שלם' : 'שיעור'} מ${esc(item.fromName || 'חברה')}</p>
      ${isW ? `<p class="dim">${item.data.days.map(d => `יום ${d.name}: ${d.periods.length} שיעורים`).join(' · ')}</p>` : (item.data.sections || []).filter(s => s.text).map(s => `<p class="sec"><b>${esc(s.label)}</b> – ${esc(s.text)}</p>`).join('')}
      <button class="cta" data-act="${isW ? 'intakeweek' : 'intakelesson'}">${ic('plus')} ${isW ? 'הוספת השבוע אצלי' : 'הוספה למאגר השיעורים'}</button>
      <button class="linkbtn danger-l" data-act="indel">מחיקה</button>
    </div>`);
  } catch { toast('לא הצלחתי לפתוח 😕'); }
}


// ================================================================ BELL SCHEDULE – when each period starts and ends (differs by school)
const BELL_ORDER = ['בוקר', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
function bellRows() {
  const b = state.prefs.bell;
  if (b && Object.keys(b).length) return BELL_ORDER.filter(l => b[l]).map(l => [l, ...b[l]]).concat(Object.keys(b).filter(l => !BELL_ORDER.includes(l)).map(l => [l, ...b[l]]));
  return BELL_ORDER.slice(0, 9).map(l => [l, ...bellFor(l)]);
}
function viewBells() {
  const rows = state._bellDraft || bellRows();
  let h = top('לוח צלצולים', 'מתי כל שיעור מתחיל ונגמר – לפי בית הספר שלך', 'clock', { back: 'more' });
  h += `<div class="card">${cardHead('clock', 'השעות', state.prefs.bell ? '<span class="cnt">נשמר ✓</span>' : '')}
    <div class="bellhead"><span>שיעור</span><span>התחלה</span><span>סיום</span><span></span></div>
    ${rows.map(([l, s, e], i) => `<div class="bellrow"><select data-bell="${i}|0">${BELL_ORDER.map(x => `<option value="${x}" ${x === l ? 'selected' : ''}>${x === 'בוקר' ? 'בוקר' : 'שעה ' + x}</option>`).join('')}</select><input type="time" data-bell="${i}|1" value="${esc(s || '')}"><input type="time" data-bell="${i}|2" value="${esc(e || '')}"><button class="iconbtn" data-belldel="${i}" aria-label="מחיקה">${ic('x')}</button></div>`).join('')}
    <button class="addrow" data-act="belladd">${ic('plus')} הוספת שיעור</button>
    <button class="cta" data-act="bellsave">${ic('check')} שמירת הלוח</button>
  </div>
  <div class="card">${cardHead('upload', 'יש לך את לוח הצלצולים בקובץ?')}
    <p class="dim">PDF, Word, Excel, טקסט – או צילום של הלוח. אני מוצאת את השעות וממלאת את הטבלה, ואת רק בודקת ושומרת.</p>
    <button class="cta soft" data-act="bellfile">${ic('upload')} העלאת קובץ או תמונה</button>
    <input type="file" id="bellfile" accept="image/*,.pdf,.docx,.xlsx,.csv,.txt" hidden>
  </div>
  <div class="card">${cardHead('layers', 'להחיל על התכנונים')}
    <p class="dim">השעות של כל שיעור בתכנונים יתעדכנו לפי הלוח.</p>
    <button class="cta soft" data-act="bellapply">${ic('check')} עדכון השבוע הנוכחי והבאים</button>
    <div class="setrow"><span>שעות השיעורים תמיד לפי הלוח<small class="dim">גם בתכנונים שכבר העלית וגם בחדשים</small></span><button class="switch ${state.prefs.bellOff ? '' : 'on'}" data-act="bellauto" role="switch" aria-checked="${!state.prefs.bellOff}"><i></i></button></div>
  </div>`;
  return h;
}
function bellSave(rows) {
  const b = {};
  for (const [l, s, e] of rows) if (l && s) b[l] = [s, e || s];
  state.prefs.bell = b; state._bellDraft = null;
  const n = bellSync(true); save();
  if (n) setTimeout(() => toast(`עודכנו השעות של ${n} שיעורים לפי הלוח ✓`, 2500), 50);
}
// the bell schedule is the truth for lesson times: this week and the ones after it follow it (unless the teacher turned that off)
function bellSync(force) {
  if (!state.prefs.bell || (state.prefs.bellOff && !force)) return 0;
  const cur = (realWeek() || {}).id || ''; let n = 0;
  for (const wk of sortedWeeks()) if (!cur || wk.id >= cur) n += applyBell(wk);
  return n;
}
function applyBell(wk) {
  const b = state.prefs.bell; if (!b) return 0;
  let n = 0;
  for (const d of wk.days) { for (const p of d.periods) if (b[p.label]) { const [s, e] = b[p.label]; if (p.start !== s || p.end !== e) { p.start = s; p.end = e; n++; } } d.periods.sort((a, c) => mins(a.start) - mins(c.start)); }
  return n;
}
// read times out of any text: "שעה 1  08:00–08:45", "1. 8:00-8:45", "בוקר 7:50 8:10" …
function parseBellText(text) {
  const lines = String(text).split(/\n|\r/).map(x => x.trim()).filter(Boolean);
  const T = /(?:^|[^\d])([01]?\d|2[0-3])\s*[:：]\s*([0-5]\d)(?!\d)/g;
  const tm = (h, m) => `${String(+h).padStart(2, '0')}:${m}`;
  let rows = [], next = 1;
  for (const ln of lines) {
    if (/הפסק|ארוחה|break|recess/i.test(ln)) continue;
    const ts = [...ln.matchAll(T)].map(m => tm(m[1], m[2]));
    if (ts.length < 2) continue;
    const lab = /בוקר|מפגש/.test(ln) ? 'בוקר' : ((ln.match(/שעה\s*(\d{1,2})/) || ln.match(/^\D{0,3}(\d{1,2})(?![\d:：])/) || [])[1]);
    const label = lab === 'בוקר' ? 'בוקר' : lab && +lab >= 1 && +lab <= 10 && !rows.some(r => r[0] === String(+lab)) ? String(+lab) : String(next);
    if (label !== 'בוקר') next = +label + 1;
    rows.push([label, ts[0], ts[1]]);
  }
  if (!rows.length) {
    // no line had two times: pair all times in order
    const all = [...String(text).matchAll(T)].map(m => tm(m[1], m[2]));
    for (let i = 0; i + 1 < all.length; i += 2) rows.push([String(i / 2 + 1), all[i], all[i + 1]]);
  }
  return rows.slice(0, 11);
}
async function readBellFile(f) {
  loader(true, .2, 'קוראת את הלוח…');
  try {
    let text = '';
    if (/^image\//.test(f.type) || /\.(png|jpe?g|heic|webp)$/i.test(f.name)) {
      if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
      const r = await window.Tesseract.recognize(f, 'eng', { logger: m => { if (m.status === 'recognizing text') loader(true, .2 + m.progress * .75, 'מזהה את השעות בתמונה…'); } });
      text = r.data.text;
    } else text = await extractText(f, pdfjsLib);
    const rows = parseBellText(text);
    loader(false);
    if (!rows.length) { toast('לא מצאתי שעות בקובץ 😕 אפשר למלא ידנית'); return; }
    state._bellDraft = rows; rerender();
    toast(`מצאתי ${rows.length} שיעורים – בודקים ושומרים ✓`, 3500);
  } catch (e) { loader(false); toast('לא הצלחתי לקרוא את הקובץ 😕'); }
}


// ================================================================ CONSISTENT DIALOGS: confirm sheet + undo
// ask() replaces the phone's grey await ask() box with the app's own sheet; resolves true/false
function ask(text, { ok = 'אישור', danger = false, title = '' } = {}) {
  return new Promise(res => {
    let el = $('#ask'); if (!el) { el = document.createElement('div'); el.id = 'ask'; document.body.appendChild(el); }
    el.innerHTML = `<div class="askbg" data-askno></div><div class="askbox" role="alertdialog" aria-modal="true">
      ${title ? `<h3>${esc(title)}</h3>` : ''}<p>${esc(text).replace(/\n/g, '<br>')}</p>
      <div class="askbtns"><button class="cta soft" data-askno>ביטול</button><button class="cta ${danger ? 'dangerbtn' : ''}" data-askyes>${esc(ok)}</button></div></div>`;
    el.classList.add('show');
    const done = v => { el.classList.remove('show'); el.onclick = null; res(v); };
    el.onclick = e => { if (e.target.closest('[data-askyes]')) done(true); else if (e.target.closest('[data-askno]')) done(false); };
  });
}
// delete now, offer "ביטול" for a few seconds – restores the listed parts of the state
function withUndo(keys, label, fn) {
  const snap = JSON.stringify(keys.map(k => state[k]));
  fn(); save(); rerender();
  state._undo = () => { const v = JSON.parse(snap); keys.forEach((k, i) => { state[k] = v[i]; }); if (keys.includes('classes')) { const c = curCls(); if (c) state.kids = c.kids; } save(); rerender(); toast('שוחזר ✓'); };
  toast(label, 6000, 'ביטול');
}

// ================================================================ APP LOCK (4-digit code, kept as a hash on the phone)
async function pinHash(pin) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('hakita:' + pin)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
function lockCheck(awayMs) { if ((state.prefs.pinHash || LOCKMETA()) && (awayMs == null || awayMs > (state.prefs.lockMin || 5) * 60000)) showLock(); }
function showLock(mode = 'unlock') {
  let el = $('#lock'); if (!el) { el = document.createElement('div'); el.id = 'lock'; document.body.appendChild(el); }
  el.dataset.mode = mode; el.dataset.pin = '';
  const title = mode === 'set' ? 'בחירת קוד של 4 ספרות' : mode === 'confirm' ? 'שוב, לאישור' : 'Classora נעולה';
  const sub = mode === 'set' ? 'הקוד שומר על המידע של הכיתה' : mode === 'confirm' ? 'מקישים את אותו הקוד' : 'מקישים את הקוד כדי להיכנס';
  el.innerHTML = `<div class="lk-in">${logo('wlogo')}<h2>${title}</h2><p class="lk-sub">${sub}</p><div class="lk-dots">${'<i></i>'.repeat(4)}</div>
    <div class="lk-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '⌫'].map(k => k === '' ? '<span></span>' : k === '⌫' ? `<button class="lk-del" data-lk="⌫" aria-label="מחיקה"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="M13 10l4 4M17 10l-4 4"/></svg></button>` : `<button data-lk="${k}">${k}</button>`).join('')}</div>
    ${mode !== 'unlock' ? '<button class="linkbtn" data-lk="cancel">ביטול</button>' : '<p class="hint">שכחת? אפשר להתחבר לחשבון ולשחזר – הקוד שמור רק בטלפון</p>'}</div>`;
  el.classList.add('show');
}
async function setupEncryption(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  cryptoKey = await deriveKey(pin, salt);
  localStorage.setItem('hk-lock', JSON.stringify({ salt: b64(salt), hash: await pinHash(pin) }));
  saveLocal();
}
async function unlockWith(pin) {
  const meta = LOCKMETA(), h = await pinHash(pin);
  if (meta ? h !== meta.hash : h !== state.prefs.pinHash) return false;
  if (meta) cryptoKey = await deriveKey(pin, unb64(meta.salt));
  if (ENC) {
    const data = await decryptJSON(ENC);
    Object.assign(state, data);
    state.prefs = Object.assign({ size: 1, theme: 'auto', skin: 'luxe', notify: true, notifyTime: '07:00' }, state.prefs);
    ENC = null;
  }
  appLocked = false;
  if (!meta) await setupEncryption(pin); // older lock (code only) → start encrypting now
  ensureClasses(); applyPrefs(); render(true);
  if (localStorage.getItem('hk-mig-new')) { localStorage.removeItem('hk-mig-new'); recoverGrades(true, pin); } else if (localStorage.getItem('hk-mig-old')) recoverGrades(false, pin);
  if (!sync.ready) initAuth();
  return true;
}
async function lockKey(k) {
  const el = $('#lock'); if (!el) return;
  if (k === 'cancel') { el.classList.remove('show'); return; }
  let pin = el.dataset.pin || '';
  pin = k === '⌫' ? pin.slice(0, -1) : (pin + k).slice(0, 4);
  el.dataset.pin = pin;
  el.querySelectorAll('.lk-dots i').forEach((d, i) => d.classList.toggle('on', i < pin.length));
  if (pin.length < 4) return;
  const h = await pinHash(pin), mode = el.dataset.mode;
  if (mode === 'set') { state._pin1 = h; showLock('confirm'); return; }
  if (mode === 'confirm') { if (h === state._pin1) { state.prefs.pinHash = h; await setupEncryption(pin); save(); el.classList.remove('show'); toast('הנעילה הופעלה 🔒 המידע בטלפון מוצפן'); rerender(); } else { toast('הקודים לא תואמים – מנסים שוב'); showLock('set'); } return; }
  if (await unlockWith(pin)) el.classList.remove('show');
  else { el.classList.add('shake'); if (navigator.vibrate) navigator.vibrate(60); setTimeout(() => { el.classList.remove('shake'); el.dataset.pin = ''; el.querySelectorAll('.lk-dots i').forEach(d => d.classList.remove('on')); }, 450); }
}

// ================================================================ SYNC DOT – is everything saved to the account?
function syncDot() {
  if (!sync.user) return '';
  const st = sync.err ? 'err' : sync.pending || sync.busy ? 'wait' : 'ok';
  return `<button class="syncdot ${st}" data-go="settings" aria-label="${st === 'ok' ? 'הכל נשמר בחשבון' : st === 'wait' ? 'שומרת…' : 'לא נשמר – בודקים בהגדרות'}"></button>`;
}

// ================================================================ ONE-TIME TIPS – a short line the first time each screen opens
const TIPS = {
  now: 'כאן רואים מה קורה ברגע זה – השיעור, השלבים ומה צריך. "מצב בכיתה" פותח הכל בגדול.',
  day: 'כל השבוע, יום אחרי יום. מחליקים ימינה ושמאלה בין ימים ושבועות, ולוחצים על שיעור כדי לפתוח אותו.',
  prep: 'מה להדפיס, לשכפל ולהביא – לכל יום. מסמנים וי, ולוחצים על קובץ כדי להדפיס או לשתף.',
  cls: 'הילדים, ההורים והמעקב. לוחצים על ילד כדי לראות את כל מה שנרשם עליו.',
  more: 'תכנון שבוע חדש, לוח צלצולים, מאגר שיעורים, חברות והגדרות.',
};
function tipOnce(tab) {
  const seen = state.prefs.tips || {};
  if (!TIPS[tab] || seen[tab] || !state.onboarded) return '';
  return `<div class="card tip1"><span class="grow">${TIPS[tab]}</span><button class="linkbtn" data-tipok="${tab}">הבנתי</button></div>`;
}

// ================================================================ ADDRESS – את / אתה
const g = (f, m) => (state.prefs.male ? m : f);
// messages to parents are written in the teacher's own voice: for a male teacher, the first-person words turn masculine
const MALE_WORDS = { 'מצרפת': 'מצרף', 'מזכירה': 'מזכיר', 'זמינה': 'זמין', 'מעדכנת': 'מעדכן', 'מאחלת': 'מאחל', 'מבקשת': 'מבקש', 'ממליצה': 'ממליץ', 'אוהבת': 'אוהב', 'יודעת': 'יודע', 'שולחת': 'שולח', 'מזמינה': 'מזמין', 'בטוחה': 'בטוח', 'שמחה לבשר': 'שמח לבשר', 'שמחה לעדכן': 'שמח לעדכן', 'מתרגשת': 'מתרגש', 'מודה לכם': 'מודה לכם', 'גאה': 'גאה' };
// the friend-teachers screens speak about "חברות"; for a male teacher whole phrases turn masculine (whole phrases only, so dictation words are untouched)
const MALE_FRIENDS = [['מורות חברות', 'מורים חברים'], ['למורה חברה', 'למורה חבר'], ['מורה חברה', 'מורה חבר'], ['הוספת חברה', 'הוספת חבר'], ['החברות שלי', 'החברים שלי'], ['עוד אין חברות', 'עוד אין חברים'],
  ['קוד של חברה', 'קוד של חבר'], ['הקוד של החברה', 'הקוד של החבר'], ['כל החברות', 'כל החברים'], ['אתן חברות', 'אתם חברים'], ['תהיו חברות', 'תהיו חברים'], ['משתפות שיעורים ושבועות שלמים – ומקבלות שיעורים מחברות', 'משתפים שיעורים ושבועות שלמים – ומקבלים שיעורים מחברים'],
  ['כל אחת צריכה להיות מחוברת', 'כל אחד צריך להיות מחובר'], ['עם מורות אחרות', 'עם מורים אחרים'], ['להסיר את החברה', 'להסיר את החבר'], ['שולחים את הקוד לחברה. היא מוסיפה אותו אצלה, ואת מאשרת את הבקשה', 'שולחים את הקוד לחבר לצוות. הוא מוסיף אותו אצלו, ואתה מאשר את הבקשה'],
  ['כשהיא תאשר', 'כשהבקשה תאושר'], [' נוספה ✓', ' נוסף ✓'], ['מחברה', 'מחבר'], ['השבוע של החברה', 'השבוע של החבר'], ['שיתוף עם חברה', 'שיתוף עם חבר'], ['לשתף עם חברה', 'לשתף עם חבר'], ['חברות והגדרות', 'חברים והגדרות']];
function maleFix(root) {
  if (!state.prefs.male || !root) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) { let t = n.nodeValue; if (!/חבר|חובר|משתפ|אתן|אחת|מורות/.test(t)) continue; for (const [f, m] of MALE_FRIENDS) t = t.split(f).join(m); if (t !== n.nodeValue) n.nodeValue = t; }
  root.querySelectorAll('input[placeholder*="חברה"]').forEach(i => { i.placeholder = i.placeholder.replace('החברה', 'החבר'); });
}
const maleVoice = t => !state.prefs.male ? t : Object.entries(MALE_WORDS).reduce((x, [f, m]) => x.replace(new RegExp(`(?<![\\u05D0-\\u05EA])${f}(?![\\u05D0-\\u05EA])`, 'g'), m), String(t));

// ================================================================ TOOLKIT: research-based methods & tips
const tipOfDay = () => { const t = now(); return BANK[(t.getFullYear() * 400 + t.getMonth() * 31 + t.getDate()) % BANK.length]; };
function tipCard() {
  const b = tipOfDay();
  return `<button class="card tipday" data-tip="${b.id}"><span class="tem">${b.em}</span><span class="grow"><small>${ic('sparkle')} רעיון להיום · ${CATS[b.cat][0]}</small><b>${esc(b.t)}</b><span>${esc(b.what)}</span></span>${ic('chevL', 'chev')}</button>`;
}
function tipRow(b) {
  const saved = state.tsaved.includes(b.id);
  return `<button class="tkrow" data-tip="${b.id}"><span class="tem">${b.em}</span><span class="grow"><b>${esc(b.t)}${saved ? ' <i class="hs">♥</i>' : ''}</b><small>${esc(b.what)}</small><span class="tkm"><em class="ev ev${b.ev}">${EV[b.ev]}</em><em>${esc(b.min)}</em></span></span>${ic('chevL', 'chev')}</button>`;
}
function viewTools() {
  const c = state.tcat;
  const list = BANK.filter(b => !c || (c === 'saved' ? state.tsaved.includes(b.id) : b.cat === c));
  let h = top('שיטות וטיפים', 'מה באמת עובד בכיתה – כל רעיון כאן נשען על מחקר, עם מקור', 'star', { back: 'more' });
  h += `<button class="cta tkrand" data-act="tiprand">${ic('dice')} ${g('תני', 'תן')} לי רעיון לשיעור הבא</button>`;
  h += `<div class="fchips tkchips"><button class="fc ${!c ? 'on' : ''}" data-tcat="">${ic('layers')}הכל</button>${Object.entries(CATS).map(([k, [n, i]]) => `<button class="fc ${c === k ? 'on' : ''}" data-tcat="${k}">${ic(i)}${n}</button>`).join('')}<button class="fc ${c === 'saved' ? 'on' : ''}" data-tcat="saved">${ic('heart')}שמרתי</button></div>`;
  const groups = c ? [[c, list]] : Object.keys(CATS).map(k => [k, list.filter(b => b.cat === k)]);
  for (const [k, items] of groups) {
    if (!items.length) continue;
    h += `<div class="card tkcard">${cardHead(k === 'saved' ? 'heart' : CATS[k][1], k === 'saved' ? 'מה ששמרתי' : CATS[k][0], `<span class="cnt">${items.length}</span>`)}${items.map(tipRow).join('')}</div>`;
  }
  if (!list.length) h += `<p class="hint">עוד לא שמרת רעיונות. לוחצים על ♡ בתוך רעיון שאהבת.</p>`;
  h += `<p class="hint">המקורות: מחקרים שפורסמו בכתבי עת, סקירות של קרן EEF הבריטית ועקרונות ההוראה של רוזנשיין. ליד כל רעיון – קישור למקור.</p>`;
  return h;
}
function tipSheet(id) {
  const b = BANK.find(x => x.id === id); if (!b) return;
  const saved = state.tsaved.includes(b.id);
  openOverlay(`<div class="ov sheet tksheet">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="tkh"><span class="tem big">${b.em}</span><div><small>${CATS[b.cat][0]} · ${esc(b.min)}</small><h2>${esc(b.t)}</h2></div></div>
    <p class="tkwhat">${esc(b.what)}</p>
    <h4>איך עושים</h4>
    <ol class="tksteps">${b.how.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
    ${b.tip ? `<p class="tktip">💡 ${esc(b.tip)}</p>` : ''}
    <div class="tkwhy"><h4>${ic('target')} למה זה עובד <em class="ev ev${b.ev}">${EV[b.ev]}</em></h4><p>${esc(b.why)}</p>
      <p class="tksrc">${ic('book')} ${b.src[1] ? `<a href="${esc(b.src[1])}" target="_blank" rel="noopener">${esc(b.src[0])}</a>` : esc(b.src[0])}</p></div>
    <div class="btnrow">
      <button class="cta soft" data-tsave="${b.id}">${ic(saved ? 'heart' : 'heart')} ${saved ? 'שמור ♥' : 'לשמור'}</button>
      ${b.act ? `<button class="cta" data-act="${b.act}">${ic('dice')} מי עונה?</button>` : `<button class="cta" data-act="tiprand">${ic('dice')} עוד רעיון</button>`}
    </div>
  </div>`);
}

// ================================================================ MORE + sub screens
function viewMore(w) {
  const weeks = Object.values(state.weeks).sort((a, b) => (a.id < b.id ? 1 : -1));
  return top('עוד', streak() > 1 ? `🔥 ${streak()} ימים ברצף שהכל מוכן` : 'כלים, הגדרות ותכנונים', 'star') + `
    <button class="card setlink" data-go="settings"><span class="chi">${ic('settings')}</span><span class="grow"><b>הגדרות</b><small>${sync.user ? g('☁️ מחוברת · ', '☁️ מחובר · ') : ''}חשבון, תצוגה, התראות, ווידג׳ט</small></span>${ic('chevL', 'chev')}</button>
  ${repo.admin ? `<button class="card setlink" data-go="reports"><span class="chi">${ic('warn')}</span><span class="grow"><b>דיווחים</b><small>${repo.open ? `${repo.open} פתוחים` : 'אין דיווחים פתוחים'}</small></span>${repo.open ? `<span class="cnt">${repo.open}</span>` : ''}${ic('chevL', 'chev')}</button>` : ''}
  ${[
    ['השבוע שלי', [['upload', 'תכנון חדש', 'data-act="upload"'], ['layers', 'השבוע הבא', w ? 'data-act="nextweek"' : 'disabled'], ['grid', 'המערכת', 'data-day="all"'], ['printer', 'הדפסת השבוע', w ? `data-printweek="${esc(w.id)}"` : 'disabled'], ['chart', 'סיכום שבוע', `data-go="summary" ${w ? '' : 'disabled'}`], ['clock', 'לוח צלצולים', 'data-go="bells"']]],
    ['בכיתה', [['screen', 'מסך הכיתה', 'data-act="cast"'], ['flag', 'חוקי הכיתה', 'data-go="rules"'], ['chair', 'מקומות ישיבה', 'data-go="seats"'], ['medal', 'ניקוד ורמזור', 'data-go="class"'], ['users', 'מורה מחליפה', `data-subday="${w && todayInWeek(w) ? todayInWeek(w).dow : (w && w.days[0] ? w.days[0].dow : 0)}" ${w ? '' : 'disabled'}`], ['text', 'הגרלת הכתבה', 'data-act="dictfree"']]],
    ['יוצרים חומרים', [['sparkle', 'שיעור / דף עם AI', 'data-go="ai"'], ['book', 'מאגר שיעורים', 'data-go="bank"'], ['folder', 'קבצים', 'data-go="files"'], ['star', 'שיטות וטיפים', 'data-go="tools"'], ['file', 'נקדן', 'data-act="nakdan"'], ['file', 'דפי עבודה שלי', 'data-go="sheets"']]],
    ['סדר ותזכורות', [['pin', 'תזכורות', 'data-go="todos"'], ['check', 'הרשימות שלי', 'data-go="lists"'], ['calendar', 'לוח אירועים', 'data-go="calendar"'], ['pencil', 'יומן כיתה', 'data-go="journal"'], ['bell', 'אוטומציות', 'data-go="autos"'], ['heart', 'מורות חברות', 'data-go="friends"']]],
  ].map(([t, items], k) => `<h4 class="sect msect">${t}</h4><div class="toolgrid ${['hue-lav', 'hue-sage', 'hue-apr', 'hue-rose'][k] || ''}">${items.map(([i, l, a]) => `<button ${a}><span class="ti">${ic(i)}</span>${l}</button>`).join('')}</div>`).join('')}
  <div class="helprow"><button data-act="guide">${ic('book')} איך זה עובד</button><button data-act="report">${ic('warn')} משהו לא עובד?</button></div>
  <div class="card">
    ${cardHead('upload', 'התכנונים שלי')}
    <button class="cta" data-act="upload">${ic('upload')} להעלות תכנון של שבוע חדש</button>
    <p class="hint">PDF, Word, Excel או טקסט – בכל מבנה, או תכנון שמורה אחרת שיתפה. שבוע עם אותם תאריכים יוחלף. ${ic('upload')} ליד שבוע = שיתוף למורה אחרת.</p>
    <div class="btnrow"><button class="cta soft" data-act="manualweek">${ic('pencil')} שבוע ידני</button><button class="cta soft" data-act="templateweek" ${weeks.length ? '' : 'disabled'}>${ic('layers')} משבוע קודם</button></div>
    ${weeks.map(x => `<div class="wrow ${w && x.id === w.id ? 'on' : ''}">
      <button class="wsel" data-week="${esc(x.id)}"><b>${esc(x.number ? 'שבוע ' + x.number : x.title)}</b><small dir="ltr">${esc(x.range || '')}</small></button>
      <button class="iconbtn" data-shareweek="${esc(x.id)}" aria-label="שיתוף למורה אחרת">${ic('upload')}</button>
      <button class="iconbtn" data-printweek="${esc(x.id)}" aria-label="הדפסה">${ic('printer')}</button>
      <button class="iconbtn" data-delweek="${esc(x.id)}" aria-label="מחיקה">${ic('trash')}</button>
    </div>`).join('')}
  </div>
  ${sync.user ? `<button class="logoutbtn" data-act="logout">${ic('user')} התנתקות · <bdi dir="ltr">${esc(sync.user.email || '')}</bdi></button>` : ''}
  `;
}

function viewSettings(w) {
  const P = state.prefs;
  const toggle = (key, on) => `<button class="switch ${on ? 'on' : ''}" data-toggle-pref="${key}" role="switch" aria-checked="${on}"><i></i></button>`;
  const sec = (title, body) => `<h4 class="setsec">${title}</h4><div class="card setcard">${body}</div>`;
  const link = (icon, title, small, attr) => `<button class="setnav" ${attr}><span class="chi">${ic(icon)}</span><span class="grow"><b>${title}</b>${small ? `<small>${small}</small>` : ''}</span>${ic('chevL', 'chev')}</button>`;
  const seg = (items, cur, attr) => `<div class="seg">${items.map(([v, l, i]) => `<button class="${cur === v ? 'on' : ''}" ${attr}="${v}">${i ? ic(i) : ''}${l}</button>`).join('')}</div>`;
  return top('הגדרות', 'שהכל יעבוד בדיוק כמו שנוח לך', 'star', { back: 'more' }) +
  accountCard() +
  sec('אני והכיתה', `
    <label class="field">איך לקרוא לך?<input id="nameIn" value="${esc(state.name)}"></label>
    <label class="field">כמה תלמידים בכיתה?<input id="classSizeIn" type="number" inputmode="numeric" min="1" max="60" value="${esc(state.prefs.classSize || state.kids.length || (w && w.classSize) || 26)}"></label>
    <p class="hint">לפי המספר הזה נקבע כמה עותקים לצלם מכל דף</p>
    ${link('users', multiCls() ? 'ניהול כיתות' : 'יש לי עוד כיתות', 'מחנכת, מורה מקצועית, כמה כיתות', 'data-act="classes"')}
    ${link('clock', 'לוח צלצולים', 'מתי מתחיל ונגמר כל שיעור', 'data-go="bells"')}`) +
  sec('מראה', `
    <div class="setrow"><span>מצב</span>${seg([['light', 'יום', 'sun'], ['dark', 'לילה', 'moon'], ['auto', 'אוטומטי', 'sparkle']], P.theme, 'data-theme')}</div>
    <div class="setrow"><span>גודל טקסט</span><div class="seg">${[0.9, 1, 1.15, 1.3].map((v, i) => `<button class="${P.size === v ? 'on' : ''}" data-size="${v}" style="font-size:${13 + i * 3}px" aria-label="גודל ${i + 1}">א</button>`).join('')}</div></div>
    <div class="setrow pal"><span>צבעי השיעורים</span><div class="seg">${[['soft', 'פסטל רך'], ['cream', 'שמנת וזהב'], ['vivid', 'יותר צבע'], ['my', 'הצבעים שלי']].map(([v, l]) => `<button class="${(P.palette || 'soft') === v ? 'on' : ''}" data-pal="${v}" aria-pressed="${(P.palette || 'soft') === v}"><span class="sw sw-${v}">${v === 'my' ? MYPAL.slice(0, 3).map(([k]) => `<i style="background:${myPal()[k]}"></i>`).join('') : '<i></i><i></i><i></i>'}</span>${l}</button>`).join('')}</div></div>
    ${P.palette === 'my' ? `<div class="mypal">${MYPAL.map(([k, l]) => `<label class="mpc"><input type="color" value="${myPal()[k]}" data-mypal="${k}" aria-label="צבע ${l}"><span>צבע ${l}</span></label>`).join('')}
      <p class="hint">לוחצים על עיגול ובוחרים צבע. במצב לילה הגוון מתכהה לבד.</p>
      <button class="linkbtn" data-act="mypalreset">חזרה לצבעים המקוריים</button></div>` : ''}`) +
  sec('התראות', `
    ${link('bell', 'התראות ואוטומציות', '"בוקר טוב", לפני שיעור, תזכורות קבועות', 'data-go="autos"')}
    <div class="setrow"><span>שמות ילדים בהתראות<small class="dim">מופיעים גם על מסך הנעילה</small></span>${toggle('notifNames', !!P.notifNames)}</div>
    <div class="setrow"><span>תזכורות קופצות בפתיחת האפליקציה<small class="dim">חלון קטן עם מה שהגיע זמנו, עד שמסמנים שבוצע</small></span><button class="switch ${P.todoPopOff ? '' : 'on'}" data-act="todopopall" role="switch" aria-checked="${!P.todoPopOff}"><i></i></button></div>
    <div class="setrow"><span>צליל של Classora<small class="dim">פעמון קטן כשתזכורת קופצת והאפליקציה פתוחה · <button type="button" class="linkbtn" data-act="chimetest">להשמיע</button></small></span><button class="switch ${P.chimeOff ? '' : 'on'}" data-act="chimetog" role="switch" aria-checked="${!P.chimeOff}"><i></i></button></div>`) +
  sec('פרטיות', `
    <div class="setrow"><span>נעילה בקוד${P.pinHash ? ' · פעילה' : ''}<small class="dim">קוד בן 4 ספרות לפני שרואים את האפליקציה</small></span><button class="cta soft sm" data-act="${P.pinHash ? 'pinoff' : 'pinset'}">${P.pinHash ? 'ביטול' : 'הפעלה'}</button></div>
    ${P.pinHash ? `<div class="setrow"><span>לנעול אחרי</span>${seg([1, 5, 15].map(m => [m, m + ' דק׳']), P.lockMin || 5, 'data-lockmin')}</div>` : ''}
    <p class="hint">המידע על התלמידים נשמר בטלפון ובחשבון שלך בלבד. קוד הנעילה לא יוצא מהטלפון.</p>`) +
  sec('קבצים וגיבוי', `
    <div class="setrow"><span>קבצים של מחר בלי אינטרנט<small class="dim">אחרי 14:00 הקבצים של מחר נשמרים בטלפון</small></span>${toggle('autoOff', !!P.autoOff)}</div>
    <p class="dim">${sync.user ? 'הכל נשמר בחשבון שלך. גיבוי לקובץ נותן עוד שקט – למשל לשמור בדרייב פעם בחודש.' : 'כרגע המידע נשמר רק בטלפון הזה – כדאי להתחבר לחשבון למעלה, או לשמור גיבוי מדי פעם.'}</p>
    <div class="btnrow"><button class="cta soft" data-act="export">${ic('upload')} שמירת גיבוי</button><button class="cta soft" data-act="import">${ic('folder')} שחזור מגיבוי</button></div>
    ${link('clock', 'חזרה לגרסה קודמת', 'האפליקציה שומרת לבד צילום מצב פעם ביום', 'data-act="snaps"')}`) +
  sec('עזרה', `
    ${link('warn', 'משהו לא עובד?', 'דיווח קצר – מגיע ישר לפתרון', 'data-act="report"')}
    ${link('heart', 'שליחת דף הסבר למורה חברה', 'מה יש באפליקציה ואיך מתקינים – בקישור אחד', 'data-act="sharewelcome"')}
    ${state.prefs.stepsDone ? link('flag', 'להחזיר את "צעדים ראשונים"', 'רשימת ההתחלה במסך "עכשיו"', 'data-act="stepsback"') : ''}
    <details class="howto"><summary>${ic('home')} איך מוסיפים למסך הבית?</summary>
      <p><b>אייפון:</b> בספארי ← כפתור השיתוף ← "הוספה למסך הבית".<br><b>אנדרואיד:</b> בכרום ← ⋮ ← "התקנת אפליקציה".</p>
      <p class="hint">האפליקציה תיפתח במסך מלא, תעבוד גם בלי אינטרנט ותוכל לשלוח התראות.</p></details>`) +
  `<details class="card setcard adv"><summary><span class="chi">${ic('settings')}</span><span class="grow"><b>מתקדם</b><small>סגנון, ווידג׳ט, מחיקת מידע</small></span>${ic('chevD', 'chev')}</summary>
    <div class="setrow"><span>סגנון</span>${seg([['luxe', 'חימר', 'sparkle'], ['colorful', 'צבעוני', 'heart']], P.skin || 'luxe', 'data-skin')}</div>
    ${w ? `<details class="howto"><summary>${ic('phone')} ווידג׳ט לאייפון (דרך Scriptable)</summary>
      <ol>
        <li>מתקינים מה־App Store את <b>Scriptable</b> (חינם).</li>
        <li><button class="linkbtn" data-act="widgetcode">${ic('link')} העתקת קוד הווידג׳ט</button></li>
        <li>ב־Scriptable: ＋ ← מדביקים ← קוראים לסקריפט <b>הכיתה שלי</b>.</li>
        <li>במסך הבית: לחיצה ארוכה ← ＋ ← Scriptable ← בוחרים גודל ← עורכים את הווידג׳ט ← Script: <b>הכיתה שלי</b>.</li>
        <li>חוזרים לכאן ולוחצים על הכפתור למטה.</li>
      </ol>
      <button class="cta soft" data-act="widget">${ic('phone')} עדכון הווידג׳ט</button>
    </details>` : ''}
    <button class="danger" data-act="wipe">${ic('trash')} מחיקת כל המידע מהטלפון</button>
  </details>
  <p class="hint ver">Classora · הכיתה שלך. העולם שלך. · גרסה ${APP_V}</p>`;
}
function viewTodos(w) {
  return top('תזכורות', 'הדברים הקטנים שלא רוצים לשכוח', 'notepad', { back: 'more' }) + remindersCard(w, true) +
    (wpush.supported && !wpush.sub ? `<div class="card minvite"><span class="grow"><b>${ic('bell')} שהתזכורת תגיע גם לטלפון</b><small>מפעילים התראות פעם אחת – וכל תזכורת עם שעה מגיעה בזמן, גם כשהאפליקציה סגורה.</small></span><button class="cta" data-act="pushon">הפעלה</button></div>` : '') +
    `<p class="hint">תזכורת עם יום ושעה: מופיעה ב"עכשיו" כבר מראש תחת "בקרוב", מגיעה כהתראה בזמן, וקופצת כשפותחים את האפליקציה עד שמסמנים שבוצעה. ${ic('bell')} ליד תזכורת = להקפיץ או לא. החלקה הצידה מסמנת שבוצעה.</p>` +
    (state.todos.some(t => t.done) ? `<button class="cta soft" data-act="cleartodos">לנקות את מה שסימנתי ✓</button>` : '');
}

function viewKids() {
  const txt = state.kids.map(k => `${k.name}${k.bd ? ' ' + k.bd : ''}${k.phone ? ' ' + k.phone : ''}`).join('\n');
  const t = now(); t.setHours(0, 0, 0, 0);
  const up = state.kids.filter(k => k.bd).map(k => {
    const [d, m] = k.bd.split('.').map(Number);
    let x = new Date(t.getFullYear(), m - 1, d); if (x < t) x = new Date(t.getFullYear() + 1, m - 1, d);
    return { k, x, days: Math.round((x - t) / 864e5) };
  }).sort((a, b) => a.days - b.days);
  return top('הכיתה שלי', 'שמות וימי הולדת – כדי שאף אחד לא יישכח', 'cake', { back: 'cls' }) + `
  <div class="card">
    ${cardHead('users', 'הילדים', `<span class="cnt">${state.kids.length}</span>`)}
    <p class="dim">שורה לכל ילד: שם, תאריך לידה (יום.חודש) וטלפון של הורה – לא חובה. אפשר להדביק רשימה שלמה.</p>
    <textarea id="kidsIn" rows="10" placeholder="דנה 12.3 050-1234567&#10;יואב 4.11&#10;מיה 28.6 052-7654321">${esc(txt)}</textarea>
    <button class="cta" data-act="savekids">שמירה</button>
    <p class="hint">משמש ל"מי עונה?" 🎲, לימי הולדת ולהודעה אישית להורה בווטסאפ 📞</p>
  </div>
  ${up.length ? `<div class="card">${cardHead('cake', 'הבאים בתור')}${up.slice(0, 8).map(({ k, x, days }) =>
    `<div class="row"><span class="tpill">${x.getDate()}.${x.getMonth() + 1}</span><span class="grow">${esc(k.name)}</span><span class="dim">${days === 0 ? 'היום! 🎉' : days === 1 ? 'מחר' : `בעוד ${days} ימים`}</span></div>`).join('')}</div>` : ''}`;
}

function summary(w) {
  const logs = state.logs[w.id] || {};
  const all = w.days.flatMap(d => d.periods.map(p => ({ d, p, id: `${d.dow}:${p.label}` })));
  const cnt = s => all.filter(x => logs[x.id] && logs[x.id].s === s).length;
  let pt = 0, pd = 0;
  for (const d of w.days) { const S = dayStats(w, d); pt += S.total; pd += S.done; }
  return { all, done: cnt('done'), part: cnt('part'), skip: cnt('skip'), pt, pd, carry: all.filter(x => logs[x.id] && logs[x.id].s !== 'done'), logs };
}
const carryText = (w, S) => `עובר מ${w.number ? 'שבוע ' + w.number : 'השבוע'}:\n` + S.carry.map(x => `• ${x.p.title} (יום ${x.d.name}) – ${S.logs[x.id].s === 'part' ? 'חלקית' : 'לא הספקנו'}${S.logs[x.id].note ? ': ' + S.logs[x.id].note : ''}`).join('\n');

function viewSummary(w) {
  const S = summary(w);
  const bds = w.days.flatMap(d => bdOn(dayDate(w, d)));
  const tile = (n, l) => `<div class="tile"><b class="num">${n}</b><span>${l}</span></div>`;
  const unmarked = S.all.length - S.done - S.part - S.skip;
  return top(`סיכום ${w.number ? 'שבוע ' + w.number : 'השבוע'}`, esc(w.range || ''), 'medal', { back: 'more' }) + `
  <div class="tiles">
    ${tile(S.all.length, 'שיעורים')}${tile(S.done, '✅ הספקנו')}${tile(S.part, '🌗 חלקית')}
    ${tile(S.skip, '⏭ לא הספקנו')}${tile(`${S.pd}/${S.pt}`, '✂️ הכנות')}${tile(bds.length, '🎂 ימי הולדת')}
  </div>
  ${unmarked > 0 ? `<p class="hint">${unmarked} שיעורים עוד בלי סימון – אפשר לסמן ב"השבוע" או ב"מערכת".</p>` : ''}
  <div class="card">${cardHead('arrowR', 'עובר לשבוע הבא', S.carry.length ? `<button class="linkbtn" data-act="copycarry">${ic('link')} העתקה</button>` : '')}
    ${S.carry.length ? S.carry.map(x => `<div class="note"><b>${LOG[S.logs[x.id].s][0]} ${esc(x.p.title)} · יום ${esc(x.d.name)}</b><span>${esc(S.logs[x.id].note || '')}</span></div>`).join('') : '<p class="dim">כלום! הכל הספקתם 🎉</p>'}
  </div>
  ${bds.length ? `<div class="card">${cardHead('cake', 'חגגנו השבוע')}<p>${esc(names(bds))}</p></div>` : ''}`;
}

function viewEmpty() {
  if (!state.onboarded) return `<section class="onb">
    <div class="onb-logo">${logo('wlogo')}</div>
    <h1>${g('ברוכה הבאה', 'ברוך הבא')} ל־Classora</h1><p class="onb-tag" dir="ltr">Your classroom. Your universe.</p>
    <p class="onb-sub">כמה פרטים כדי להתחיל:</p>
    <form class="card onb-form" data-onboard>
      <label class="field">איך קוראים לך?<input name="name" required placeholder="השם שלך" autocomplete="given-name"></label>
      <div class="frow"><label class="field">איזו כיתה?<input name="cls" placeholder="למשל ב׳2"></label>
        <label class="field">כמה תלמידים?<input name="size" type="number" inputmode="numeric" min="1" max="60" placeholder="27"></label></div>
      <button class="cta">${ic('sparkle')} מתחילים</button>
    </form>
    <p class="hint">יש לך כבר חשבון? <button class="linkbtn" data-act="onblogin">התחברות</button></p>
  </section>`;
  return top(state.name ? `שלום ${esc(state.name)}` : 'שלום', 'מעלים את התכנון השבועי ומתחילים', 'books') + firstSteps() + `
  <div class="card empty">
    ${slotImg('welcome')}
    <p>מעלים את התכנון השבועי – <b>בכל צורה</b>: PDF, Word, Excel או טקסט – ואני מסדרת: מה עכשיו, מה הבא, מה להכין.</p>
    <button class="cta" data-act="upload">${ic('upload')} להעלות את התכנון של השבוע</button>
    <button class="cta soft" data-act="manualweek">${ic('pencil')} לבנות שבוע ידנית</button>
    <p class="hint">יש לך כבר חשבון? <button class="linkbtn" data-go="settings">התחברות</button></p>
  </div>`;
}

// ================================================================ generic plans: review, manual week, template
const DEFAULT_BELL = { 'בוקר': ['08:00', '08:20'], 1: ['08:20', '09:00'], 2: ['09:00', '09:45'], 3: ['10:05', '10:50'], 4: ['10:50', '11:35'], 5: ['11:55', '12:40'], 6: ['12:40', '13:25'], 7: ['13:30', '14:15'], 8: ['14:15', '15:00'] };
function bellFor(label) {
  if (state.prefs.bell && state.prefs.bell[label]) return state.prefs.bell[label];
  for (const w of sortedWeeks().reverse()) for (const d of w.days) { const p = d.periods.find(x => x.label === label && x.start); if (p) return [p.start, p.end]; }
  return DEFAULT_BELL[label] || ['', ''];
}
function nextSunday() { const t = now(); t.setHours(0, 0, 0, 0); const d = addDays(t, t.getDay() >= 5 ? 7 - t.getDay() : -t.getDay()); return d; }
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function buildWeek(days, startIso, meta = {}) {
  const sun = new Date(startIso + 'T00:00');
  const wk = { title: meta.title || '', number: meta.number || null, cls: state.prefs.cls || '', range: '', year: sun.getFullYear(), days: [], prep: {}, notes: [], importedAt: new Date().toISOString(), generic: true };
  for (const d0 of days) {
    const dd = addDays(sun, d0.dow);
    const d = { dow: d0.dow, name: DAY_NAMES[d0.dow], date: `${dd.getDate()}.${dd.getMonth() + 1}`, periods: [] };
    const used = new Set();
    d0.periods.forEach((p, i) => {
      let label = p.label || String(i + 1);
      while (used.has(label)) label += '׳';
      used.add(label);
      const [bs, be] = bellFor(label.replace(/׳+$/, ''));
      d.periods.push({ ...p, label, start: p.start || bs, end: p.end || be });
    });
    d.periods.sort((a, b) => (a.start || '99').localeCompare(b.start || '99'));
    const mats = d.periods.flatMap(p => p.materials.map(m => ({ text: m.text, period: p.label })));
    if (mats.length) wk.prep[d.dow] = [{ title: 'להכין / להביא', icon: '', items: mats }];
    wk.days.push(d);
  }
  wk.days.sort((a, b) => a.dow - b.dow);
  if (wk.days.length) wk.range = `${wk.days[0].date}–${wk.days[wk.days.length - 1].date}`;
  wk.id = isoDay(sun);
  if (!wk.title) wk.title = 'השבוע של ' + wk.range;
  return wk;
}
function reviewSheet(res) {
  state._review = res;
  const n = res.days.reduce((a, d) => a + d.periods.length, 0);
  let start = isoDay(nextSunday());
  const withDate = res.days.find(d => d.date);
  if (withDate) { const [dd, mm] = withDate.date.split('.').map(Number); const y = res.year || now().getFullYear(); start = isoDay(addDays(new Date(y, mm - 1, dd), -withDate.dow)); }
  openOverlay(`<form class="ov sheet review" data-review>
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('sparkle')}<h2>${n ? `מצאתי ${n} שיעורים ✨` : g('בואי נסדר יחד', 'בוא נסדר יחד')}</h2></div>
    ${n ? `<div class="card">${res.days.map(d => `<div class="row"><b style="white-space:nowrap">יום ${d.name}</b><span class="dim grow">${d.periods.slice(0, 3).map(p => esc(p.title)).join(' · ')}${d.periods.length > 3 ? ' …' : ''}</span><span class="cnt">${d.periods.length}</span></div>`).join('')}</div>
      <label class="field">השבוע מתחיל ביום ראשון:<input type="date" name="start" value="${start}" required></label>
      <label class="field">שם לשבוע (לא חובה)<input name="title" value="${esc(res.number ? 'שבוע ' + res.number : '')}" placeholder="למשל שבוע 9"></label>
      <p class="hint">אחרי השמירה אפשר לערוך כל שיעור, ולהוסיף שעות, חומרים וקבצים.</p>
      <div class="btnrow"><button class="cta">${ic('check')} שמירה</button></div>`
    : `<p class="dim">${res.unsupported ? 'את סוג הקובץ הזה אני עוד לא יודעת לקרוא. אפשר PDF, Word, Excel או טקסט.' : diagReason(res.diag) || 'לא הצלחתי לזהות בקובץ ימים ושיעורים.'}</p>
      ${res.diag ? `<button type="button" class="linkbtn" data-act="diagreport">שליחת פרטי הקובץ לבדיקה</button>` : ''}
      <p class="dim">בינתיים אפשר לבנות את השבוע בכמה נגיעות:</p>
      <div class="menu">
        <button type="button" data-act="manualweek">${ic('pencil')} לבנות את השבוע ידנית</button>
        ${Object.keys(state.weeks).length ? `<button type="button" data-act="templateweek">${ic('layers')} לשכפל את השבוע הקודם כתבנית</button>` : ''}
      </div>`}
  </form>`);
}
function manualSheet(template) {
  openOverlay(`<form class="ov sheet" data-manual="${template ? 1 : ''}">
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic(template ? 'layers' : 'pencil')}<h2>${template ? 'שבוע חדש מהשבוע הקודם' : 'שבוע חדש'}</h2></div>
    <label class="field">השבוע מתחיל ביום ראשון:<input type="date" name="start" value="${isoDay(nextSunday())}" required></label>
    <label class="field">שם לשבוע (לא חובה)<input name="title" placeholder="למשל שבוע 10"></label>
    <p class="dim">${template ? 'אותם שיעורים ושעות כמו בשבוע האחרון – ואז רק מעדכנים מה משתנה.' : 'נוצר שבוע ריק, ובכל יום מוסיפים שיעורים בכפתור "הוספת שיעור".'}</p>
    <div class="btnrow"><button class="cta">${ic('check')} יצירה</button></div>
  </form>`);
}
function saveGenericWeek(wk) {
  tagClasses(wk); if (state.prefs.bell && !state.prefs.bellOff) applyBell(wk);
  state.weeks[wk.id] = wk; state.activeId = wk.id; state.viewWeekId = wk.id === (realWeek() || {}).id ? null : wk.id; save();
  closeOverlay(); state.dayDow = null; go('day'); confetti();
}

// ================================================================ overlays (sheet)
let lockY = null;
function lockScroll(on) {
  const b = document.body;
  if (on && lockY == null) { lockY = window.scrollY; b.style.top = `-${lockY}px`; b.classList.add('noscroll'); }
  else if (!on && lockY != null) { b.classList.remove('noscroll'); b.style.top = ''; window.scrollTo(0, lockY); lockY = null; }
}
function openOverlay(html) {
  let o = $('#overlay');
  if (!o) { o = document.createElement('div'); o.id = 'overlay'; document.body.appendChild(o); }
  const already = o.classList.contains('show') && $('#overlay .ov');
  if (already) { $('#overlay .ov').outerHTML = html; maleFix(o); return; }
  o.innerHTML = `<div class="ovbg" data-act="close"></div>${html}`;
  maleFix(o);
  const ovEl = o.querySelector('.ov'); if (ovEl) { ovEl.setAttribute('role', 'dialog'); ovEl.setAttribute('aria-modal', 'true'); const h2 = ovEl.querySelector('h2'); if (h2) { h2.id = 'ovTitle'; ovEl.setAttribute('aria-labelledby', 'ovTitle'); } }
  $('#app').inert = true; $('#tabs').inert = true;
  void o.offsetWidth; o.classList.add('show');
  setTimeout(() => { const f = o.querySelector('.ov input:not([type=hidden]), .ov textarea, .ov button:not(.ovx)'); if (f && !/^(INPUT|TEXTAREA)$/.test(f.tagName)) f.focus({ preventScroll: true }); }, 350);
  lockScroll(true);
  renderTimerPill();
}
function closeOverlay() {
  if (voice.r) voiceStop();
  const o = $('#overlay'); if (o) o.classList.remove('show');
  $('#app').inert = false; $('#tabs').inert = false;
  lockScroll(false);
  setTimeout(renderTimerPill, 50);
}

// ---------------------------------------------------------------- lesson editor
const LABELS = ['בוקר', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
function editor(w, dow, label) {
  const day = w.days.find(d => d.dow === dow);
  const p = label ? day.periods.find(x => x.label === label) : null;
  const freeL = LABELS.find(l => !day.periods.some(x => x.label === l)) || '1';
  const e = p || { label: freeL, start: bellFor(freeL)[0], end: bellFor(freeL)[1], title: '', subtitle: '', subject: '', sections: [{ label: 'פתיחה', text: '' }, { label: 'גוף השיעור', text: '' }, { label: 'סיום', text: '' }], materials: [], homework: [], links: [], badges: [] };
  const L = look(e);
  const used = day.periods.map(x => x.label);
  const row = (type, a = '', b = '') => {
    if (type === 'sections') return `<div class="erow"><input class="ea" value="${esc(a)}" placeholder="כותרת (פתיחה…)"><textarea class="eb" rows="2" placeholder="מה עושים">${esc(b)}</textarea><button type="button" class="iconbtn" data-delrow>${ic('x')}</button></div>`;
    if (type === 'links') return `<div class="erow two"><input class="ea" value="${esc(a)}" placeholder="שם הקובץ"><input class="eb" value="${esc(b)}" placeholder="קישור (https://…)" dir="ltr"><button type="button" class="iconbtn" data-delrow>${ic('x')}</button></div>`;
    return `<div class="erow one"><input class="ea" value="${esc(a)}" placeholder="${type === 'materials' ? 'למשל: דף עבודה – שכפול 26' : 'למשל: עמ׳ 12'}"><button type="button" class="iconbtn" data-delrow>${ic('x')}</button></div>`;
  };
  editor.row = row;
  openOverlay(`<form class="ov sheet editor" novalidate data-editor="${dow}|${esc(label || '')}">
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('pencil')}<h2>${p ? 'עריכת שיעור' : 'שיעור חדש'}</h2></div>
    <p class="dim">יום ${esc(day.name)}</p>
    <label class="field">שם השיעור<input name="title" value="${esc(e.title)}" placeholder="למשל: הקיוסק של בולי"></label>
    <div class="frow">
      ${multiCls() ? `<label class="field">כיתה<select name="cls"><option value="">—</option>${state.classes.map(c => `<option ${e.cls === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>` : ''}
      <label class="field">מקצוע<select name="subject">${SUBJ.map(s => s[1]).concat(['אחר']).map(n => `<option ${L.n === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="field">שעה<select name="label">${LABELS.map(l => `<option value="${l}" ${e.label === l ? 'selected' : ''} ${used.includes(l) && l !== e.label ? 'disabled' : ''}>${l === 'בוקר' ? 'בוקר' : 'שעה ' + l}</option>`).join('')}</select></label>
    </div>
    <div class="frow">
      <label class="field">התחלה<input type="time" name="start" value="${esc(e.start)}"></label>
      <label class="field">סיום<input type="time" name="end" value="${esc(e.end)}"></label>
    </div>
    <label class="field">תיאור קצר<input name="subtitle" value="${esc(e.subtitle.split('·').slice(1).join('·').trim())}" placeholder="למשל: עמ׳ 72 + משחק"></label>
    ${['sections', 'materials', 'homework', 'links'].map(type => {
      const title = { sections: 'מהלך השיעור', materials: 'מה צריך?', homework: 'שיעורי בית', links: 'קבצים וקישורים' }[type];
      const items = type === 'sections' ? e.sections.map(s => row(type, s.label, s.text)) : type === 'materials' ? e.materials.map(m => row(type, m.text)) : type === 'homework' ? e.homework.map(h => row(type, h)) : e.links.map(l => row(type, l.text, l.url));
      return `<fieldset data-list="${type}"><legend>${title}</legend>${items.join('')}<button type="button" class="addrow" data-addrow="${type}">${ic('plus')} הוספה</button></fieldset>`;
    }).join('')}
    <div class="btnrow">
      <button class="cta" type="submit">${ic('check')} שמירה</button>
      ${p ? `<button type="button" class="danger" data-act="dellesson">${ic('trash')} מחיקה</button>` : ''}
    </div>
  </form>`);
}
function saveEditor(f) {
  const w = pickWeek();
  const [dow, oldLabel] = f.dataset.editor.split('|');
  const day = w.days.find(d => d.dow === +dow);
  const get = type => [...f.querySelectorAll(`[data-list="${type}"] .erow`)].map(r => [r.querySelector('.ea')?.value.trim() || '', r.querySelector('.eb')?.value.trim() || '']);
  const subj = f.subject.value;
  const old = oldLabel ? day.periods.find(x => x.label === oldLabel) : null;
  const sub = f.subtitle.value.trim();
  if (!f.title.value.trim()) { toast('חסר שם לשיעור'); f.title.focus(); return; }
  const bell = bellFor(f.label.value);
  if (!f.start.value) f.start.value = bell[0] || '08:00';
  if (!f.end.value) f.end.value = bell[1] || f.start.value;
  const p = Object.assign(old || {}, {
    label: f.label.value, start: f.start.value, end: f.end.value, title: f.title.value.trim(),
    cls: f.cls ? f.cls.value : (old ? old.cls || '' : ''), subject: subj === 'אחר' ? '' : subj, subtitle: (subj === 'אחר' ? '' : subj) + (sub ? ' · ' + sub : ''),
    sections: get('sections').filter(([a, b]) => a || b).map(([label, text]) => ({ label, text })),
    materials: get('materials').filter(([a]) => a).map(([text]) => ({ text })),
    homework: get('homework').filter(([a]) => a).map(([a]) => a),
    links: get('links').filter(([a, b]) => a || b).map(([text, url]) => ({ text: text || url, url: /^https?:/.test(url) ? url : '' })),
    badges: old ? old.badges : [], edited: true,
  });
  const was = old ? { label: oldLabel, start: old.start } : null;
  if (!old) day.periods.push(p);
  day.periods.sort((a, b) => mins(a.start) - mins(b.start));
  if (!old || was.label !== p.label || was.start !== p.start) logChange(w, day, p.title, was, { label: p.label, start: p.start });
  if (old && oldLabel !== p.label) moveKeys(w, `${dow}:${oldLabel}`, `${dow}:${p.label}`);
  save(); closeOverlay(); state.open[`${dow}:${p.label}`] = true; rerender(); toast('נשמר ✓');
}
function moveKeys(w, from, to) {
  const c = state.checks[w.id] || {};
  for (const k of Object.keys(c)) if (k.startsWith(`m:${from}:`)) { c[k.replace(`m:${from}:`, `m:${to}:`)] = c[k]; delete c[k]; }
  const l = state.logs[w.id] || {}; if (l[from]) { l[to] = l[from]; delete l[from]; }
}

// ---------------------------------------------------------------- timer
const T = { total: 0, endAt: 0, left: 0, running: false, rounds: 1, round: 1, between: false, setMin: 5, setRounds: 1 };
let tInt = null;
function timerHint(p) {
  const txt = p.sections.map(s => s.text).join(' ') + ' ' + p.title + ' ' + p.subtitle;
  const st = txt.match(/(\d+)\s*תחנות/), mn = txt.match(/(\d+)\s*דקות/);
  return st && mn ? `<button class="tbtn" data-timer="${+mn[1]}" data-rounds="${+st[1]}">${ic('timer')} טיימר תחנות: ${+st[1]} × ${+mn[1]} דק׳</button>` : '';
}
function timerSetup(min, rounds) {
  T.setMin = min; T.setRounds = rounds;
  openOverlay(`<div class="ov">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('timer')}<h2>טיימר</h2></div>
    <div class="presets">${[1, 2, 3, 4, 5, 7, 10, 15, 20].map(m => `<button class="${m === min ? 'on' : ''}" data-tset="${m}">${m}</button>`).join('')}</div>
    <div class="stepper"><button data-tmin="-1">−</button><div><b>${min}</b><span>דקות</span></div><button data-tmin="1">＋</button></div>
    <div class="stepper"><button data-trnd="-1">−</button><div><b>${rounds}</b><span>${rounds > 1 ? 'תחנות / סבבים' : 'סבב אחד'}</span></div><button data-trnd="1">＋</button></div>
    <button class="cta" data-act="tstart">${ic('play')} מתחילים</button>
  </div>`);
}
function timerStart() {
  T.total = T.setMin * 60; T.rounds = T.setRounds; T.round = 1; T.between = false;
  T.left = T.total; T.endAt = Date.now() + T.total * 1000; T.running = true;
  wakeOn(); timerScreen(); castTimer();
  clearInterval(tInt); tInt = setInterval(tick, 250);
}
function timerScreen() {
  openOverlay(`<div class="ov timer">
    <button class="ovx" data-act="close" aria-label="מזעור">${ic('chevD')}</button>
    <div class="tround" id="tRound"></div>
    <div class="tring" id="tRing"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" class="rt"/><circle cx="50" cy="50" r="45" class="rv" pathLength="100"/></svg><div class="tdigits" id="tDig"></div></div>
    <div class="tmsg" id="tMsg"></div>
    <div class="tctl">
      <button data-act="tplus">+1 דק׳</button>
      <button data-act="tpause" class="main" id="tPause"></button>
      <button data-act="tstop" aria-label="עצירה">${ic('stop')}</button>
    </div>
  </div>`);
  tick();
}
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function tick() {
  if (T.running) T.left = Math.max(0, (T.endAt - Date.now()) / 1000);
  const dig = $('#tDig');
  if (dig) {
    dig.textContent = fmt(Math.ceil(T.left));
    $('#tRing').style.setProperty('--p', T.total ? 1 - T.left / T.total : 0);
    $('#tRound').textContent = T.rounds > 1 ? `${T.between ? 'מחליפים תחנה' : 'תחנה'} ${T.round} מתוך ${T.rounds}` : '';
    $('#tPause').innerHTML = T.running ? ic('pause') : ic('play');
    $('#tRing').classList.toggle('low', T.left <= 30 && T.left > 0 && !T.between);
  }
  renderTimerPill();
  if (T.running && T.left <= 0) {
    const msg = t => { const m = $('#tMsg'); if (m) { m.textContent = t; m.classList.remove('pop'); void m.offsetWidth; m.classList.add('pop'); } };
    if (T.between) { T.between = false; T.round++; T.total = T.setMin * 60; T.endAt = Date.now() + T.total * 1000; bell(1); msg(''); castTimer(); }
    else if (T.round < T.rounds) { bell(3); T.between = true; T.total = 15; T.endAt = Date.now() + 15000; msg('עוברים תחנה! 🔔'); castTimer('עוברים תחנה!'); }
    else { bell(3); T.running = false; clearInterval(tInt); if (!wantAwake) wakeOff(); msg('הזמן נגמר!'); }
  }
}
function renderTimerPill() {
  let el = $('#tpill');
  const show = (T.running || (T.left > 0 && T.total)) && !$('#overlay.show');
  if (!show) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('button'); el.id = 'tpill'; el.dataset.act = 'topen'; document.body.appendChild(el); }
  el.innerHTML = `${ic('timer')}<b>${fmt(Math.ceil(T.left))}</b>`;
}
let actx;
function bell(n) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < n; i++) {
      const t0 = actx.currentTime + i * 0.55;
      for (const [f, g] of [[880, .45], [1320, .18], [1760, .08]]) {
        const o = actx.createOscillator(), v = actx.createGain();
        o.frequency.value = f; v.gain.setValueAtTime(0, t0); v.gain.linearRampToValueAtTime(g, t0 + 0.01); v.gain.exponentialRampToValueAtTime(0.001, t0 + 1.4);
        o.connect(v).connect(actx.destination); o.start(t0); o.stop(t0 + 1.5);
      }
    }
  } catch { /* no audio */ }
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
}

// ---------------------------------------------------------------- picker
function todayKey() { const d = now(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }
function absentToday() { return state.absent && state.absent.d === todayKey() ? state.absent.names : []; }
const presentKids = () => { const ab = absentToday(); return state.kids.map(k => k.name).filter(n => !ab.includes(n)); };
const GCOL = ['#F6B7CF', '#B79AF7', '#F6D38A', '#9DD6F9', '#B8D88E', '#F6C28B', '#D4B7F5', '#EDC3A0'];

function pickerScreen() {
  const kids = state.kids.map(k => k.name);
  const mode = state.pickMode === 'groups' ? 'groups' : 'one';
  const here = presentKids(), ab = absentToday();
  const left = here.filter(k => !state.picked.includes(k)).length;
  let body;
  if (!kids.length) {
    body = `<div class="kidsquick">
      <p><b>כדי להגריל צריך את שמות הילדים 🙂</b><br><span class="dim">שורה לכל ילד/ה. אפשר להוסיף גם תאריך לידה (יום.חודש) – בשביל ימי ההולדת.</span></p>
      <textarea id="kidsQuick" rows="7" placeholder="דנה&#10;יואב 4.11&#10;מיה"></textarea>
      <button class="cta" data-act="savekidsquick">${ic('check')} שמירה</button>
    </div>`;
  } else if (mode === 'one') {
    body = `<div class="pname" id="pName">${state._lastPick ? esc(state._lastPick) : art('star', 'bob')}</div>
      <button class="cta big" data-act="pick">${ic('dice')} מי עונה?</button>
      <p class="hint" id="pLeft">בלי חזרות: נשארו ${left} מתוך ${here.length} · <button class="linkbtn" data-act="preset">להתחיל מחדש</button></p>`;
  } else {
    const per = here.length ? Math.ceil(here.length / state.groups) : 0;
    body = `<div class="stepper"><button data-pg="-1">−</button><div><b>${state.groups}</b><span>קבוצות · כ־${per} בכל אחת</span></div><button data-pg="1">＋</button></div>
      <div class="gteams" id="gTeams">${state._teams ? teamsHtml(state._teams) : ''}</div>
      <button class="cta big" data-act="split">${ic('users')} ${state._teams ? 'ערבוב מחדש' : 'חלוקה לקבוצות!'}</button>`;
  }
  openOverlay(`<div class="ov picker">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('dice')}<h2>הגרלות</h2></div>
    ${kids.length ? `<div class="seg wide"><button class="${mode === 'one' ? 'on' : ''}" data-pmode="one">${ic('user')}ילד/ה אחד/ת</button><button class="${mode === 'groups' ? 'on' : ''}" data-pmode="groups">${ic('users')}חלוקה לקבוצות</button></div>` : ''}
    ${body}
    ${kids.length ? `<details class="absent" ${state._absOpen ? 'open' : ''}><summary>מי חסר/ה היום? ${ab.length ? `<span class="cnt">${ab.length}</span>` : ''}</summary>
      <div class="kchips">${kids.map(n => `<button class="kc ${ab.includes(n) ? 'off' : ''}" data-absent="${esc(n)}">${esc(n)}</button>`).join('')}</div>
      <p class="hint">מי שמסומן/ת כחסר/ה לא ייכנס/תיכנס להגרלות היום.</p></details>` : ''}
  </div>`);
}
function teamsHtml(teams) {
  return teams.map((t, i) => `<div class="team" style="--c:${GCOL[i % GCOL.length]};--i:${i}"><b>קבוצה ${i + 1}</b>${t.map(n => `<span>${esc(n)}</span>`).join('')}</div>`).join('');
}
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function doSplit() {
  const here = shuffle(presentKids());
  if (!here.length) { toast('אין ילדים נוכחים 🙂'); return; }
  const n = Math.min(state.groups, here.length);
  const teams = Array.from({ length: n }, () => []);
  here.forEach((k, i) => teams[i % n].push(k));
  state._teams = teams;
  pickerScreen(); bell(1);
  const el = $('#gTeams'); if (el) miniBurst(el);
}
function doPick() {
  const here = presentKids();
  let pool = here.filter(k => !state.picked.includes(k));
  if (!pool.length) { state.picked = []; pool = here.slice(); }
  if (!pool.length) { toast('אין ילדים נוכחים 🙂'); return; }
  const win = pool[Math.floor(Math.random() * pool.length)];
  const el = $('#pName'); let n = 0;
  const btn = $('[data-act=pick]'); if (btn) btn.disabled = true;
  el.classList.remove('win'); el.classList.add('spin');
  const step = () => {
    el.textContent = here[Math.floor(Math.random() * here.length)];
    if (++n < 18) setTimeout(step, 40 + n * n * 1.2);
    else {
      el.classList.remove('spin'); el.textContent = win; el.classList.add('win'); bell(1); miniBurst(el);
      state.picked.push(win); state._lastPick = win; save(); if (cast.on) castSend('picker', win);
      const pl = $('#pLeft'); if (pl) pl.firstChild.textContent = `בלי חזרות: נשארו ${here.filter(k => !state.picked.includes(k)).length} מתוך ${here.length} · `;
      if (btn) btn.disabled = false;
    }
  };
  step();
}

// ================================================================ prefs, wake lock, backup
// "my colors": the teacher picks each box color; night mode gets a darkened version automatically
const MYPAL = [['lav', '1'], ['blue', '2'], ['sage', '3'], ['apr', '4'], ['rose', '5'], ['gold', '6']];
const MYPAL_DEF = { lav: '#E9E0F4', blue: '#DDE8F4', sage: '#DFEADC', apr: '#F6E1D0', rose: '#F6DCE2', gold: '#F2E6CC' };
const myPal = () => ({ ...MYPAL_DEF, ...(state.prefs.myPal || {}) });
function nightOf(hex) { // same hue, deep and calm: dark lightness, moderate saturation
  const n = parseInt(hex.slice(1), 16), [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l0 = (mx + mn) / 2;
  const s0 = d ? d / (1 - Math.abs(2 * l0 - 1)) : 0;
  const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const S = Math.min(.42, s0 * .55 + .1), L = .23, C = (1 - Math.abs(2 * L - 1)) * S, X = C * (1 - Math.abs(h % 2 - 1)), m = L - C / 2;
  const [a, b2, c] = h < 1 ? [C, X, 0] : h < 2 ? [X, C, 0] : h < 3 ? [0, C, X] : h < 4 ? [0, X, C] : h < 5 ? [X, 0, C] : [C, 0, X];
  return '#' + [a, b2, c].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}
function applyMyPal(p, dark) {
  const st = document.documentElement.style, m = { ...MYPAL_DEF, ...(p.myPal || {}) };
  for (const [k] of MYPAL) { if (p.palette === 'my') st.setProperty('--p-' + k, dark ? nightOf(m[k]) : m[k]); else st.removeProperty('--p-' + k); }
}
function applyPrefs() {
  const p = state.prefs;
  document.documentElement.style.setProperty('--z', p.size || 1);
  if ((p.size || 1) !== 1) document.documentElement.dataset.zoom = '1'; else delete document.documentElement.dataset.zoom;
  const dark = p.theme === 'dark' || (p.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.skin = p.skin || 'luxe';
  document.documentElement.dataset.palette = p.palette || 'soft';
  applyMyPal(p, dark);
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = dark ? '#1C1924' : '#FAF7F4';
  const sb = $('#sbar'); if (sb) sb.content = dark ? 'black-translucent' : 'default';
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyPrefs);
// keep the screen on: Screen Wake Lock, with a silent looping video as fallback for older iPhones
let wakeLock = null, wakeVideo = null, wantAwake = false;
async function wakeOn() {
  try {
    if (!wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
      return true;
    }
    if (wakeLock) return true;
  } catch { /* fall through */ }
  try {
    if (!wakeVideo) {
      wakeVideo = document.createElement('video');
      wakeVideo.src = 'vendor/keepawake.mp4'; wakeVideo.loop = true; wakeVideo.muted = true;
      wakeVideo.setAttribute('playsinline', ''); wakeVideo.setAttribute('muted', '');
      wakeVideo.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;bottom:0;left:0';
      document.body.appendChild(wakeVideo);
    }
    await wakeVideo.play();
    wakeLock = { video: true, release() { wakeVideo.pause(); } };
    return true;
  } catch { return false; }
}
function wakeOff() { try { wakeLock && wakeLock.release(); } catch { /* fine */ } wakeLock = null; }
async function toggleAwake() {
  if (wantAwake) { wantAwake = false; wakeOff(); toast('המסך יכבה כרגיל 🌙'); }
  else { wantAwake = true; toast(await wakeOn() ? `המסך יישאר דלוק עד ש${g('תכבי', 'תכבה')} 🔆` : 'הטלפון הזה לא מאפשר להשאיר מסך דלוק 😕'); }
  document.querySelectorAll('[data-act=wake]').forEach(b => { b.classList.toggle('on', wantAwake); b.lastChild.textContent = wantAwake ? 'מסך דלוק ✓' : 'מסך דלוק'; });
}

function exportBackup() {
  const o = {}; for (const k of SAVED) o[k] = state[k];
  const blob = new Blob([JSON.stringify({ app: 'hakita-sheli', v: 1, at: new Date().toISOString(), data: o })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `גיבוי-הכיתה-שלי-${now().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  toast('הגיבוי נשמר 💾');
}
function importBackup() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    try {
      const j = JSON.parse(await inp.files[0].text());
      if (j.app !== 'hakita-sheli') throw new Error('not ours');
      if (!await ask('לשחזר מהגיבוי? המידע הנוכחי בטלפון יוחלף.')) return;
      Object.assign(state, j.data); save(); applyPrefs(); go('now'); toast('שוחזר! 💜');
    } catch { toast('זה לא קובץ גיבוי של האפליקציה 😕'); }
  };
  inp.click();
}

// ================================================================ file upload & matching
let attachTo = null;
function lessonOptions(selected, extraWeekIds = []) {
  const w = pickWeek();
  const weeks = [w, ...extraWeekIds.filter(id => id !== w.id && state.weeks[id]).map(id => state.weeks[id])];
  return `<option value="">בלי שיוך (קובץ כללי)</option>` + weeks.map(wk => wk.days.map(d => `<optgroup label="${esc(wk !== w ? (wk.number ? 'שבוע ' + wk.number + ' · ' : '') : '')}יום ${esc(d.name)} ${esc(d.date)}">${d.periods.map(p => {
    const v = `${wk.id}|${d.dow}|${p.label}`;
    return `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(p.start)} · ${esc(p.title)}</option>`;
  }).join('')}</optgroup>`).join('')).join('');
}
async function handleUploads(list) {
  const w = pickWeek();
  // HTML pages (and any file before there's a plan) are kept as general files – no lesson to match
  const direct = !w || list.every(f => kindOf(f.name, f.type) === 'html');
  if (direct) {
    for (const file of list) {
      const id = (uid() + uid()).slice(0, 14);
      await putBlob(id, file);
      state.files.push({ id, name: file.name, type: file.type, size: file.size, added: new Date().toISOString(), ref: null, linkIdx: -1, cloud: false });
    }
    attachTo = null; save(); rerender(); state.files.filter(f => !f.cloud).forEach(f => uploadCloud(f));
    if (list.length === 1 && kindOf(list[0].name, list[0].type) === 'html') { htmlViewer(state.files[state.files.length - 1], await list[0].text()); return; }
    toast(list.length > 1 ? `${list.length} קבצים נשמרו 📎` : 'הקובץ נשמר 📎');
    return;
  }
  toast(`קוראת ${list.length > 1 ? list.length + ' קבצים' : 'את הקובץ'}… ✨`, 0);
  const pending = [];
  for (const file of list) {
    const id = (uid() + uid()).slice(0, 14);
    await putBlob(id, file);
    let m = [];
    if (attachTo) m = [{ weekId: w.id, dow: attachTo.dow, label: attachTo.label, conf: 'high', score: 1, linkIdx: -1, hits: [] }];
    else { const text = await extractText(file, pdfjsLib); m = matchLessons(file.name, text, Object.values(state.weeks), w.id); }
    pending.push({ id, name: file.name, type: file.type, size: file.size, m });
  }
  attachTo = null;
  $('#toast').classList.remove('show');
  assignSheet(pending, false);
}
function assignSheet(pending, existing) {
  state._pending = pending;
  openOverlay(`<form class="ov sheet assign" data-assign="${existing ? 1 : ''}">
    <button type="button" class="ovx" data-act="cancelupload" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('sparkle')}<h2>${existing ? 'שיוך לשיעור' : pending.length > 1 ? `שיוך ${pending.length} קבצים` : 'לאיזה שיעור?'}</h2></div>
    ${pending.map((f, i) => {
      const top = f.m && f.m[0];
      const sel = f.cur || (top && top.conf !== 'low' ? `${top.weekId}|${top.dow}|${top.label}` : '');
      const why = top && !existing ? (top.conf === 'high' ? `✨ זיהיתי: ${esc(top.title)}${top.hits.length ? ` <i>(${esc(top.hits.slice(0, 3).join(', '))})</i>` : ''}` : top.conf === 'mid' ? `🤔 אולי: ${esc(top.title)} – כדאי לוודא` : g('לא זיהיתי – בחרי שיעור', 'לא זיהיתי – בחר שיעור')) : (!existing ? g('לא זיהיתי – בחרי שיעור', 'לא זיהיתי – בחר שיעור') : '');
      return `<div class="arow" style="--i:${i}">
        <div class="arow-h">${fileBadge(kindOf(f.name, f.type))}<span class="fx"><b>${esc(f.name)}</b><small>${fmtSize(f.size)}</small></span></div>
        ${why ? `<div class="why ${top ? top.conf : ''}">${why}</div>` : ''}
        <select name="ref${i}">${lessonOptions(sel, f.m ? f.m.map(x => x.weekId) : [])}</select>
      </div>`;
    }).join('')}
    <div class="btnrow"><button class="cta">${ic('check')} שמירה</button></div>
  </form>`);
}
async function saveAssign(form) {
  const pending = state._pending || [];
  const existing = !!form.dataset.assign;
  pending.forEach((f, i) => {
    const v = form[`ref${i}`].value;
    const ref = v ? (([w, dow, label]) => ({ w, dow: +dow, label }))(v.split('|')) : null;
    const top = f.m && f.m.find(x => ref && x.weekId === ref.w && x.dow === ref.dow && x.label === ref.label);
    const linkIdx = top ? top.linkIdx : -1;
    if (existing) { const cur = state.files.find(x => x.id === f.id); if (cur) { cur.ref = ref; cur.linkIdx = linkIdx; } }
    else state.files.push({ id: f.id, name: f.name, type: f.type, size: f.size, added: new Date().toISOString(), ref, linkIdx, cloud: false });
  });
  state._pending = null;
  save(); closeOverlay(); rerender();
  if (!existing) { toast(pending.length > 1 ? `${pending.length} קבצים נשמרו 📎` : 'הקובץ נשמר 📎'); state.files.filter(f => !f.cloud).forEach(f => uploadCloud(f)); }
  else toast('עודכן ✓');
}
async function cancelUpload() {
  if (state._pending && !$('[data-assign="1"]')) for (const f of state._pending) await delBlob(f.id).catch(() => {});
  state._pending = null; closeOverlay();
}
async function openFile(id) {
  const f = state.files.find(x => x.id === id); if (!f) return;
  let blob = await getBlob(id).catch(() => null);
  if (!blob && f.cloud && sync.user) { toast('מורידה מהענן… ☁️', 0); blob = await downloadCloud(f).catch(() => null); if (blob) await putBlob(id, blob); }
  if (!blob) { toast(sync.user ? 'לא הצלחתי להוריד את הקובץ 😕' : `הקובץ נמצא במכשיר אחר – ${g('התחברי', 'התחבר')} כדי להוריד אותו ☁️`, 3500); return; }
  $('#toast').classList.remove('show');
  if (kindOf(f.name, f.type) === 'html') { htmlViewer(f, await blob.text()); return; }
  const url = URL.createObjectURL(new File([blob], f.name, { type: f.type || blob.type }));
  const a = document.createElement('a'); a.href = url; a.rel = 'noopener';
  if (/pdf|img/.test(kindOf(f.name, f.type))) a.target = '_blank'; else a.download = f.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function fileMenu(id) {
  const f = state.files.find(x => x.id === id); if (!f) return;
  openOverlay(`<div class="ov">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${fileBadge(kindOf(f.name, f.type))}<h2>${esc(f.name)}</h2></div>
    <div class="menu">
      <button data-openfile="${f.id}">${ic('file')} פתיחה</button>
      <button data-reassign="${f.id}">${ic('link')} שיוך לשיעור אחר</button>
      <button data-delfile="${f.id}" class="red">${ic('trash')} מחיקה</button>
    </div>
  </div>`);
}
const PART = 4 * 1024 * 1024;
async function uploadCloud(f) {
  if (!sync.user || f.cloud || f._up) return;
  f._up = true;
  try {
    const blob = await getBlob(f.id); if (!blob) return;
    try { await ID.refreshSession(); } catch { /* fine */ }
    const parts = Math.max(1, Math.ceil(blob.size / PART));
    for (let n = 0; n < parts; n++) {
      const r = await fetch(`/api/file?id=${f.id}&part=${n}`, { method: 'PUT', credentials: 'same-origin', body: blob.slice(n * PART, (n + 1) * PART) });
      if (!r.ok) throw new Error('upload ' + r.status);
    }
    f.parts = parts; f.cloud = true; save();
  } catch (e) { console.warn(e); } finally { delete f._up; }
}
async function downloadCloud(f) {
  try { await ID.refreshSession(); } catch { /* fine */ }
  const bufs = [];
  for (let n = 0; n < (f.parts || 1); n++) {
    const r = await fetch(`/api/file?id=${f.id}&part=${n}`, { credentials: 'same-origin' });
    if (!r.ok) throw new Error('download ' + r.status);
    bufs.push(await r.arrayBuffer());
  }
  return new Blob(bufs, { type: f.type || '' });
}
async function deleteFile(id) {
  const f = state.files.find(x => x.id === id); if (!f) return;
  state.files = state.files.filter(x => x.id !== id); save();
  await delBlob(id).catch(() => {});
  if (f.cloud && sync.user) fetch(`/api/file?id=${id}`, { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
}

// ================================================================ print & copy files
const driveId = url => (url.match(/\/d\/([\w-]{10,})/) || url.match(/[?&]id=([\w-]{10,})/) || [])[1];
// the class size is what's set in the app; the plan's number is only a fallback
function classSize(w) { return +state.prefs.classSize || state.kids.length || (w && w.classSize) || 26; }
function copyQty(text, n, planSize) {
  const multi = [...text.matchAll(/(\d+)\s*×\s*([○△☆□◇●])/g)].map(m => `${m[2]} ${m[1]}`);
  if (multi.length) return { label: multi.join(' · '), n: null };
  const m = text.match(/×\s*(\d+)|(\d+)\s*×|שכפול\s+(?:דו-?צדדי\s+)?(\d+)|\((\d+)\)/);
  if (m) { const v = +(m[1] || m[2] || m[3] || m[4]); return { n: planSize && v === planSize ? n : v }; }
  if (/לכל זוג/.test(text)) return { n: Math.ceil(n / 2) };
  if (/לכל קבוצה/.test(text)) return { n: state.groups || 5 };
  if (/לכל ילד|משוכפל|לכל תלמיד/.test(text)) return { n };
  return { n, guess: true };
}
function copyList(w, dow) {
  const day = w.days.find(d => d.dow === dow); if (!day) return [];
  const n = classSize(w), seen = new Set(), out = [];
  const add = (text, where) => {
    if (!/שכפול|משוכפל|לשכפל|×\s*\d|\d+\s*×|\(\d{2}\)/.test(text) || /^[א-ו]\s*[–-]\s*שכפול/.test(text)) return;
    const name = text.replace(/\s*[–-]\s*(שכפול|משוכפל).*$/, '').replace(/\s*\(\d+\)\s*$/, '').replace(/\s*×\s*\d+.*$/, '').trim();
    const key = name.replace(/["'״׳\s]/g, ''); if (!key || seen.has(key)) return; seen.add(key);
    out.push({ name, where, ...copyQty(text, n, w.classSize), two: /דו-?צדדי/.test(text) });
  };
  for (const p of day.periods) for (const m of p.materials) add(m.text, p.title);
  for (const sc of w.prep[dow] || []) for (const it of sc.items) add(it.text, it.period ? 'שעה ' + it.period : '');
  return out;
}
function printSheet(w, dow, si, i) {
  const it = w.prep[dow][si].items[i];
  const day = w.days.find(d => d.dow === dow);
  const copy = /שכפול/.test(it.text);
  const id = driveId(it.url);
  const direct = id ? `https://drive.google.com/uc?export=download&id=${id}` : it.url;
  const list = copy ? copyList(w, dow) : [];
  const k = `p:${dow}:${w.prep[dow][si].title}:${i}`;
  state._print = { title: it.text, url: it.url, k };
  openOverlay(`<div class="ov printsheet">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic(copy ? 'layers' : 'printer')}<h2>${esc(it.text)}</h2></div>
    <p class="dim">${copy ? 'קובץ למכונת השכפול' : 'קובץ למדפסת'} · יום ${esc(day ? day.name : '')}</p>
    ${copy ? `<div class="card copies">
      ${cardHead('layers', 'כמה לשכפל', `<button class="cnt" data-go="settings">${classSize(w)} תלמידים ✎</button>`)}
      ${list.length ? list.map(c => `<div class="crow"><span class="grow"><b>${esc(c.name)}</b><small>${esc(c.where || '')}${c.two ? ' · דו־צדדי' : ''}</small></span><span class="qty ${c.guess ? 'guess' : ''}">${c.label ? esc(c.label) : '×' + c.n}</span></div>`).join('')
        : `<div class="crow"><span class="grow"><b>כל הדפים בקובץ</b><small>לפי הכיתה</small></span><span class="qty">×${classSize(w)}</span></div>`}
      <p class="hint">לפי ${classSize(w)} תלמידים שהגדרת באפליקציה${list.some(c => c.guess) ? ' · כמות באפור = לא צוינה בתכנון' : ''}</p>
    </div>` : ''}
    <div class="menu">
      <a class="mbtn" href="${esc(direct)}" target="_blank" rel="noopener">${ic('printer')} פתיחה להדפסה</a>
      <button data-act="pshare" id="pshareBtn" class="${id ? 'loading' : ''}">${ic('upload')} ${id ? 'מכינה את הקובץ לשיתוף…' : 'שיתוף קישור'}</button>
      <a class="mbtn" href="${esc(it.url)}" target="_blank" rel="noopener">${ic('folder')} פתיחה בדרייב</a>
      <button data-act="pcopylink">${ic('link')} העתקת קישור</button>
      <button data-act="pdone">${ic('check')} ${ck(w, k) ? 'בוטל הסימון' : 'סימון שהודפס'}</button>
    </div>
    <p class="hint">בחלון שנפתח: כפתור השיתוף ← "הדפסה"</p>
  </div>`);
  if (copy && navigator.vibrate) navigator.vibrate(10);
  if (id) {
    state._print.loading = true;
    printFile(it, id).then(f => {
      const P = state._print; if (!P || P.k !== k) return;
      P.loading = false; P.file = f;
      const b = $('#pshareBtn'); if (!b) return;
      b.classList.remove('loading');
      b.innerHTML = f ? `${ic('upload')} שיתוף הקובץ עצמו (${(f.name.split('.').pop() || 'pdf').toUpperCase()})` : `${ic('link')} שיתוף קישור`;
      if (!f) b.insertAdjacentHTML('afterend', '<p class="hint">כדי לשתף את הקובץ עצמו: בדרייב ← שיתוף ← "כל מי שיש לו את הקישור"</p>');
    });
  }
}
// download a Drive/Docs file through /api/drive (cached on the phone) so it can be shared as a real file
async function printFile(it, id) {
  const key = 'drv:' + id;
  try {
    let rec = await getBlob(key).catch(() => null);
    if (!rec) {
      const r = await fetch('/api/drive?u=' + encodeURIComponent(it.url));
      if (!r.ok) return null;
      const blob = await r.blob();
      let name = decodeURIComponent(r.headers.get('x-file-name') || '') || it.text.replace(/[\\/:*?"<>|]/g, '').trim();
      if (!/\.[a-z0-9]{2,5}$/i.test(name)) name += blob.type === 'application/pdf' ? '.pdf' : '';
      rec = { blob, name };
      putBlob(key, rec).catch(() => {});
    }
    return new File([rec.blob], rec.name, { type: rec.blob.type || 'application/pdf' });
  } catch { return null; }
}

// ---------------------------------------------------------------- files without internet
// the next school day's Drive files are kept on the phone (same cache as printFile)
const offIdx = () => { try { return JSON.parse(localStorage.getItem('hk-off')) || {}; } catch { return {}; } };
const isOff = url => { const id = url && driveId(url); return !!(id && offIdx()[id]); };
const dayUrls = d => [...new Set(d.periods.flatMap(p => p.links.map(l => l.url)).filter(u => u && driveId(u)))];
async function saveDayOffline(w, d, quiet) {
  if (saveDayOffline.busy) return; saveDayOffline.busy = true;
  const urls = dayUrls(d), idx = offIdx(), today = isoDay(now());
  for (const [k, v] of Object.entries(idx)) if (v < isoDay(addDays(now(), -10))) { delete idx[k]; delBlob('drv:' + k).catch(() => {}); }
  let ok = 0, i = 0;
  for (const u of urls) {
    i++; if (!quiet) toast(`שומרת קבצים בטלפון… ${i}/${urls.length}`, 60000);
    const id = driveId(u);
    if (idx[id]) { ok++; continue; }
    const p = d.periods.find(x => x.links.some(l => l.url === u)), l = p && p.links.find(x => x.url === u);
    const f = await printFile({ url: u, text: (l && l.text) || 'קובץ' }, id);
    if (f) { idx[id] = today; ok++; }
  }
  localStorage.setItem('hk-off', JSON.stringify(idx)); saveDayOffline.busy = false;
  if (!quiet || ok < urls.length) toast(ok === urls.length ? `✓ ${ok} קבצים שמורים בטלפון – ייפתחו גם בלי אינטרנט` : `נשמרו ${ok} מתוך ${urls.length}. קבצים שלא משותפים "לכל מי שיש לו קישור" לא נשמרים.`, 4200);
  if (state.tab === 'now' || state.tab === 'day') rerender();
}
// automatic: from 14:00, once a day, when the setting is on
function autoOffline() {
  if (!state.prefs.autoOff || !navigator.onLine || now().getHours() < 14) return;
  const k = isoDay(now()); if (localStorage.getItem('hk-offday') === k) return;
  const ng = nextDayGlobal(); if (!ng) return;
  localStorage.setItem('hk-offday', k); saveDayOffline(ng.w, ng.d, true);
}
async function openOffline(url) {
  const id = driveId(url); const rec = id && await getBlob('drv:' + id).catch(() => null);
  if (!rec) { toast('אין אינטרנט, והקובץ הזה לא נשמר בטלפון 😕'); return; }
  const f = new File([rec.blob], rec.name, { type: rec.blob.type || 'application/pdf' });
  if (/pdf|image/.test(f.type)) { window.open(URL.createObjectURL(f), '_blank'); return; }
  if (navigator.canShare && navigator.canShare({ files: [f] })) navigator.share({ files: [f] }).catch(() => {}); else window.open(URL.createObjectURL(f), '_blank');
}
document.addEventListener('click', e => {
  const a = e.target.closest('.file a[href]'); if (!a || navigator.onLine) return;
  if (!driveId(a.href)) return;
  e.preventDefault(); e.stopPropagation(); openOffline(a.href);
}, true);

// ================================================================ account & sync (Netlify Identity + Blobs)
const sync = { user: null, ready: false, pulled: false, pending: false, busy: false, last: null, err: '', t: null };
const snapshot = () => { const o = {}; for (const k of SAVED) o[k] = state[k]; return o; };
async function api(method, body) {
  try { await ID.refreshSession(); } catch { /* token still fine or offline */ }
  const r = await fetch('/api/sync', { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) throw new Error('auth');
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}
function schedulePush() {
  if (!sync.user) return;
  sync.pending = true; clearTimeout(sync.t);
  if (sync.pulled) sync.t = setTimeout(push, 1500);
}
// Each part of the data (grades, kids, weeks…) syncs on its own: a device sends only the parts it changed,
// so a phone with an old copy can never wipe what was typed on the computer.
const hashS = str => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + '.' + str.length; };
const synced = (() => { try { return JSON.parse(localStorage.getItem('hk-synced') || '{}'); } catch { return {}; } })();
const keyHash = (k, v = state[k]) => hashS(JSON.stringify(v ?? null));
const saveSynced = () => { try { localStorage.setItem('hk-synced', JSON.stringify(synced)); } catch { /* full */ } };
const dirtyKeys = () => SAVED.filter(k => synced[k] !== keyHash(k));
const isEmptyV = v => v == null || v === '' || (Array.isArray(v) ? !v.length : typeof v === 'object' && !Object.keys(v).length);
const hasIds = a => Array.isArray(a) && a.length && a.every(x => x && typeof x === 'object' && x.id != null);
// grades from two copies: every test kept, every typed score kept (this copy wins on the same child)
function mergeGrades(mine, other) {
  const out = (mine || []).map(g => ({ ...g, scores: { ...(g.scores || {}) } })), by = new Map(out.map(g => [g.id, g]));
  for (const g of other || []) { const m = by.get(g.id); if (m) { for (const [n, v] of Object.entries(g.scores || {})) if (m.scores[n] == null || m.scores[n] === '') m.scores[n] = v; } else { const c = { ...g, scores: { ...(g.scores || {}) } }; out.push(c); by.set(c.id, c); } }
  return out;
}
function unionById(mine, other) { const ids = new Set(mine.map(x => x.id)); return mine.concat(other.filter(x => !ids.has(x.id))); }
async function push() {
  if (!sync.user || sync.busy) return;
  const keys = dirtyKeys();
  if (!keys.length) { sync.pending = false; syncBadge(); return; }
  sync.busy = true; sync.pending = false;
  const patch = {}, hs = {}; for (const k of keys) { patch[k] = state[k]; hs[k] = keyHash(k); }
  try { const r = await api('PUT', { patch }); state.syncV = r.v; Object.assign(synced, hs); saveSynced(); saveLocal(); sync.last = new Date(); sync.err = ''; }
  catch (e) { sync.pending = true; sync.err = e.message; }
  sync.busy = false; syncBadge();
  if (dirtyKeys().length && !sync.err) schedulePush();
}
async function pull(first) {
  if (!sync.user) return;
  try {
    const rec = await api('GET');
    if (!rec.v) { sync.pulled = true; await push(); return; }
    const dirty = new Set(dirtyKeys());
    let changed = false;
    for (const k of SAVED) {
      const r = rec.data[k]; if (r === undefined) continue;
      if (!dirty.has(k)) { if (keyHash(k) !== keyHash(k, r)) { state[k] = r; changed = true; } synced[k] = keyHash(k, r); continue; }
      const l = state[k];
      if (k === 'grades') state[k] = mergeGrades(l, r);
      else if (!(k in synced)) {
        // never synced on this device (new device, new address or first time after this update): combine, don't overwrite
        if (isEmptyV(l)) state[k] = r;
        else if (isEmptyV(r)) { /* keep this device's */ }
        else if (hasIds(l) && hasIds(r)) state[k] = unionById(l, r);
        else if (l && typeof l === 'object' && !Array.isArray(l) && typeof r === 'object' && !Array.isArray(r)) state[k] = Object.assign({}, l, r);
        else if (!['name', 'activeId', 'curClass'].includes(k)) state[k] = r;
      }
      // a part changed here and also elsewhere: this device's version is sent (grades are merged above)
      if (keyHash(k) === keyHash(k, r)) synced[k] = keyHash(k, r);
      changed = true;
    }
    state.syncV = rec.v; saveSynced();
    if (changed) { if (state.prefs) applyPrefs(); saveLocal(); }
    sync.pulled = true; sync.last = new Date(); sync.err = '';
    if (dirtyKeys().length) await push();
    state.files.filter(f => !f.cloud).forEach(f => uploadCloud(f));
  } catch (e) { sync.err = e.message; }
  syncBadge();
}
function syncBadge() {
  const el = $('#syncState'); if (!el) return;
  el.innerHTML = syncText();
}
function syncText() {
  if (!sync.user) return '';
  if (sync.busy) return `${ic('upload')} מסנכרנת…`;
  if (sync.err === 'auth') return `${ic('x')} צריך להתחבר מחדש`;
  if (sync.err) return `${ic('clock')} אין חיבור – אסנכרן כשיחזור`;
  if (sync.pending) return `${ic('clock')} ממתין לסנכרון`;
  return `${ic('check')} מסונכרן${sync.last ? ' · ' + sync.last.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : ''}`;
}
function authError(e) {
  const m = String(e && (e.message || e));
  if (/MissingIdentity|404|not enabled|identity/i.test(m) && !/password|credentials/i.test(m)) return 'החשבונות עוד לא מופעלים באתר (צריך להפעיל Identity בנטליפיי)';
  if (/invalid_grant|credentials|password/i.test(m)) return 'המייל או הסיסמה לא נכונים';
  if (/confirm/i.test(m)) return 'צריך קודם לאשר את המייל – חפשי מייל מ־Netlify';
  if (/401|denied|signup/i.test(m)) return 'כבר יש חשבון באפליקציה הזו – רק הבעלים יכולה להיכנס';
  if (/already/i.test(m)) return 'כבר יש חשבון עם המייל הזה – אפשר להתחבר';
  if (/fetch|network/i.test(m)) return 'אין אינטרנט כרגע';
  return 'משהו השתבש: ' + m;
}
async function initAuth() {
  try {
    const cb = await ID.handleAuthCallback();
    if (cb && cb.type === 'recovery') setTimeout(recoveryScreen, 300);
    if (cb && cb.type === 'confirmation') toast(g('המייל אושר – את מחוברת 💜', 'המייל אושר – אתה מחובר 💜'));
  } catch (e) { toast('הקישור לא תקין או שפג תוקפו 😕'); }
  try { sync.user = await ID.getUser(); } catch { sync.user = null; }
  repMe();
  sync.ready = true;
  pushState().then(() => { if (state.tab === 'autos' || (state.tab === 'now' && !wpush.sub)) rerender(); });
  if (!appLocked && localStorage.getItem('hk-mig-new')) { localStorage.removeItem('hk-mig-new'); await recoverGrades(true); }
  if (!appLocked && (!localStorage.getItem('hk-grec1') || (localStorage.getItem('hk-mig-old') && !localStorage.getItem('hk-mig-done')))) { try { localStorage.setItem('hk-grec1', '1'); localStorage.setItem('hk-mig-done', '1'); } catch { /* */ } await recoverGrades(false); }
  if (sync.user) { await pull(true); rerender(); } else if (state.tab === 'settings') rerender();
}
function accountCard() {
  if (!sync.ready) return `<div class="card">${cardHead('cloud', 'חשבון וסנכרון')}<p class="dim">בודקת…</p></div>`;
  if (sync.user) return `<div class="card acct">
    ${cardHead('cloud', 'חשבון וסנכרון')}
    <div class="acct-u"><span class="av">${esc((sync.user.email || '?')[0].toUpperCase())}</span><span class="grow"><b dir="ltr">${esc(sync.user.email || '')}</b><small id="syncState">${syncText()}</small></span></div>
    <p class="dim">הכל נשמר בחשבון ומופיע בכל מכשיר ש${g('תתחברי', 'תתחבר')} ממנו.</p>
    <div class="btnrow"><button class="cta soft" data-act="syncnow">${ic('upload')} סנכרון עכשיו</button><button class="cta soft" data-act="logout">${ic('user')} התנתקות</button></div>
  </div>`;
  return `<div class="card acct">
    ${cardHead('cloud', 'חשבון וסנכרון')}
    <p class="dim">מתחברים עם מייל וסיסמה – והתכנון, הסימונים והתזכורות יופיעו בכל המכשירים.</p>
    <form data-auth>
      <label class="field">מייל<input name="email" type="email" autocomplete="email" dir="ltr" required></label>
      <label class="field">סיסמה<input name="password" type="password" autocomplete="current-password" dir="ltr" minlength="6" required></label>
      <p class="autherr" id="authErr"></p>
      <div class="btnrow"><button class="cta" name="go" value="login">התחברות</button><button class="cta soft" name="go" value="signup">יצירת חשבון</button></div>
      <button type="button" class="linkbtn forgot" data-act="forgot">שכחתי סיסמה</button>
    </form>
  </div>`;
}
function recoveryScreen() {
  openOverlay(`<form class="ov" data-newpass>
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('cloud')}<h2>סיסמה חדשה</h2></div>
    <label class="field">סיסמה חדשה<input name="password" type="password" minlength="6" autocomplete="new-password" dir="ltr" required></label>
    <button class="cta">${ic('check')} שמירה</button>
  </form>`);
}

// ================================================================ class journal (notes during lessons)
const TAGS = {
  care: ['👤', 'לטיפול', '#F6C28B'], parent: ['📞', 'להתקשר להורה', '#9DD6F9'], star: ['⭐', 'הצטיינות', '#F6D38A'],
  disrupt: ['⚠️', 'הפרעה', '#F6B7CF'], note: ['📝', 'הערה', '#D4B7F5'],
};
const ACTION = ['care', 'parent'];
const TAG_IC = { care: 'user', parent: 'phone2', star: 'star', disrupt: 'warn', note: 'pencil' };
const tagMark = k => `<span class="qe">${(TAGS[k] || TAGS.note)[0]}</span>${ic(TAG_IC[k] || 'pencil', 'qi')}`;
const notesFor = (w, dow, label) => state.cnotes.filter(n => n.w === w.id && n.dow === dow && n.label === label);
const openActions = () => state.cnotes.filter(n => ACTION.includes(n.tag) && !n.done);
function noteRow(n, withLesson) {
  const [e, t, c] = TAGS[n.tag] || TAGS.note;
  const L = withLesson && n.w && state.weeks[n.w] ? findPeriodIn(state.weeks[n.w], n.dow, n.label) : null;
  const when = new Date(n.at);
  return `<div class="nrow ${n.done ? 'done' : ''}" style="--c:${c}" ${ACTION.includes(n.tag) && !n.done ? `data-sw="note:${n.id}"` : ''}>
    ${ACTION.includes(n.tag) ? `<button class="nchk ${n.done ? 'on' : ''}" data-cdone="${n.id}" aria-label="טופל">${ic('check')}</button>` : `<span class="nemo">${tagMark(n.tag)}</span>`}
    <span class="grow"><b>${ACTION.includes(n.tag) ? e + ' ' : ''}${esc(n.kids.join(', ') || t)}</b>${n.text ? `<span>${esc(n.text)}</span>` : ''}
      <small>${t}${L ? ' · ' + esc(L.title) : ''} · ${when.getDate()}.${when.getMonth() + 1} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}</small></span>
    ${withLesson ? `<button class="iconbtn" data-cdel="${n.id}" aria-label="מחיקה">${ic('trash')}</button>` : ''}
  </div>`;
}
function lessonNotes(w, day, p) {
  const ns = notesFor(w, day.dow, p.label);
  return `<div class="sub lnotes">${cardHead('pencil', 'הערות בשיעור', ns.length ? `<span class="cnt">${ns.length}</span>` : '')}
    ${ns.map(n => noteRow(n)).join('')}
    <div class="qtags">${Object.entries(TAGS).map(([k, [e, t]]) => `<button data-cnote="${esc(day.dow + '|' + p.label)}" data-tag="${k}" title="${t}">${tagMark(k)}<small>${t}</small></button>`).join('')}</div>
  </div>`;
}
function noteSheet(ref, tag) {
  const kids = state.kids.map(k => k.name);
  state._note = { ref, tag, kids: [], tagSet: !!tag && tag !== 'note' };
  openOverlay(`<form class="ov sheet notesheet" data-noteform>
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('pencil')}<h2>הערה מהירה</h2></div>
    <div class="tagpick">${Object.entries(TAGS).map(([k, [e, t, c]]) => `<button type="button" class="tp ${k === tag ? 'on' : ''}" style="--c:${c}" data-picktag="${k}">${tagMark(k)}<small>${t}</small></button>`).join('')}</div>
    ${kids.length ? `<div class="mh">על מי? (אפשר כמה)</div><div class="kchips">${kids.map(n => `<button type="button" class="kc pick" data-pickkid="${esc(n)}">${esc(n)}</button>`).join('')}</div>`
      : `<label class="field">על מי?<input name="who" placeholder="שם הילד/ה (לא חובה)"></label>`}
    <button type="button" class="micbtn" data-act="notemic">${ic('mic')}<span>לומר בקול</span></button>
    <label class="field">מה קרה? (לא חובה)<textarea name="text" rows="2" placeholder="למשל: עזר לחבר בלי שביקשו ממנו"></textarea></label>
    <div class="btnrow"><button class="cta">${ic('check')} שמירה</button></div>
  </form>`);
}
// ---- saying a note instead of typing: the app picks the child and the kind from the words
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const TAG_WORDS = [
  ['parent', /להתקשר|לדבר עם (ה)?(אמא|אבא|הורים)|(אמא|אבא|ההורים|הורים) של|לעדכן (את )?ההורים|שיחה עם/],
  ['disrupt', /הפריע|הפרעה|צעק|הרביץ|דחף|קילל|לא הקשיב|השתולל|חוצפ|הציק/],
  ['star', /הצטיינ|עזר|כל הכבוד|מצוין|מצויין|נהדר|יפה מאוד|השתפר|התנדב|מקסים|גאה/],
  ['care', /לבדוק|לטפל|עצוב|בכה|בוכה|נפגע|כואב|לשים לב|מתקשה|פרטני|נעלב|לבד בהפסקה/],
];
function noteGuess(text) {
  const N = state._note; if (!N) return;
  const t = ' ' + text.replace(/[.,!?״"'׳:;()]/g, ' ').replace(/\s+/g, ' ') + ' ';
  const firsts = {}; for (const k of state.kids) { const f = k.name.split(' ')[0]; firsts[f] = (firsts[f] || 0) + 1; }
  const has = w => new RegExp(` (ו|ל|ב|ש|ה|מ|כש|של|את|עם)?${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `).test(t);
  for (const k of state.kids) {
    if (N.kids.includes(k.name)) continue;
    const f = k.name.split(' ')[0];
    if (has(k.name) || (firsts[f] === 1 && has(f))) {
      N.kids.push(k.name);
      const b = [...document.querySelectorAll('.kc.pick')].find(x => x.dataset.pickkid === k.name); if (b) b.classList.add('on');
    }
  }
  if (!N.tagSet) for (const [tag, re] of TAG_WORDS) if (re.test(t)) {
    N.tag = tag; document.querySelectorAll('.tp').forEach(b => b.classList.toggle('on', b.dataset.picktag === tag)); break;
  }
}
const voice = { r: null };
function micIdle() { const b = $('.notesheet .micbtn'); if (b) { b.classList.remove('on'); b.querySelector('span').textContent = 'לומר בקול'; } }
// iPhone doesn't always end on stop(): the button goes back at once, and if it's still listening half a second later it is cut off
function voiceStop() {
  const r = voice.r; voice.r = null; micIdle(); if (!r) return;
  try { r.stop(); } catch { /* fine */ }
  setTimeout(() => { try { r.abort(); } catch { /* fine */ } }, 600);
}
function noteMic() {
  const ta = $('.notesheet textarea'), btn = $('.notesheet .micbtn'); if (!ta || !btn) return;
  if (!SR) { ta.focus(); toast('לוחצים על המיקרופון שבמקלדת ומדברים – אני אזהה את הילד ואת סוג ההערה', 4200); return; }
  if (voice.r) { voiceStop(); return; }
  const r = new SR(); r.lang = 'he-IL'; r.interimResults = true; r.continuous = false;
  const base = ta.value.trim() ? ta.value.trim() + ' ' : '';
  r.onresult = e => { let x = ''; for (const res of e.results) x += res[0].transcript; ta.value = base + x; noteGuess(ta.value); };
  r.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('לוחצים על המיקרופון שבמקלדת ומדברים', 3500); ta.focus(); } };
  r.onend = () => { if (voice.r === r) voice.r = null; micIdle(); };
  try { r.start(); voice.r = r; btn.classList.add('on'); btn.querySelector('span').textContent = 'מקשיבה… לחיצה לסיום'; }
  catch { ta.focus(); toast('לוחצים על המיקרופון שבמקלדת ומדברים', 3500); }
}
document.addEventListener('input', e => { if (e.target.matches && e.target.matches('.notesheet textarea')) noteGuess(e.target.value); });
function saveNote(f) {
  voiceStop();
  const N = state._note; if (!N) return;
  const kids = N.kids.length ? N.kids : (f.who && f.who.value.trim() ? [f.who.value.trim()] : []);
  const text = f.text.value.trim();
  if (!kids.length && !text) { toast(g('כתבי על מי או מה קרה 🙂', 'כתוב על מי או מה קרה 🙂')); return; }
  const w = pickWeek();
  const [dow, label] = N.ref ? N.ref.split('|') : [null, null];
  state.cnotes.push({ id: uid(), w: N.ref ? w.id : null, dow: N.ref ? +dow : null, label: label || null, tag: N.tag, kids, text, at: new Date().toISOString(), done: false });
  save(); closeOverlay(); rerender();
  toast(N.tag === 'star' ? 'נשמר ⭐ איזה כיף!' : 'נשמר ✓');
}
function viewJournal() {
  const f = state.jfilter || '';
  const list = state.cnotes.filter(n => !f || (f === 'open' ? ACTION.includes(n.tag) && !n.done : n.tag === f)).sort((a, b) => (a.at < b.at ? 1 : -1));
  const byKid = {};
  for (const n of state.cnotes) for (const k of n.kids) { byKid[k] = byKid[k] || { star: 0, disrupt: 0 }; if (n.tag === 'star') byKid[k].star++; if (n.tag === 'disrupt') byKid[k].disrupt++; }
  const kidsRows = Object.entries(byKid).filter(([, v]) => v.star || v.disrupt).sort((a, b) => b[1].star - a[1].star);
  const n = openActions().length;
  const quick = Object.entries(TAGS).map(([k, [, t, c]]) => `<button class="jq" data-cnote="" data-tag="${k}" style="--tc:${c}"><span>${ic(TAG_IC[k])}</span>${t}</button>`).join('');
  return top('יומן כיתה', 'כל מה שרשמת בשיעורים – במקום אחד', 'notepad', { back: 'cls' }) + `
  <div class="card jquick">${cardHead('plus', 'רישום מהיר')}<div class="jqgrid">${quick}</div>
    <button class="micbtn wide" data-act="voicenote">${ic('mic')}<span>רישום בקול – אומרים ״יואב עזר לחבר״ והכל מתמלא לבד</span></button></div>
  ${state.cnotes.length ? `<div class="fchips jf">${[['', 'הכל'], ['open', n ? `פתוחים · ${n}` : 'פתוחים'], ...Object.entries(TAGS).map(([k, [, t]]) => [k, `${ic(TAG_IC[k])}${t}`])].map(([k, t]) => `<button class="fc ${f === k ? 'on' : ''}" data-jf="${k}">${t}</button>`).join('')}</div>` : ''}
  ${list.length ? `<div class="card">${list.map(n => noteRow(n, true)).join('')}</div>`
    : `<div class="card">${estate('e-journal', state.cnotes.length ? 'אין כאן הערות' : 'היומן עוד ריק', 'רושמים מכאן, או ישר מתוך השיעור – בלחיצה אחת.')}</div>`}
  ${kidsRows.length ? `<div class="card">${cardHead('users', 'לפי ילד/ה')}${kidsRows.map(([k, v]) => `<div class="row"><span class="grow">${esc(k)}</span>${v.star ? `<span class="tpill">⭐ ${v.star}</span>` : ''}${v.disrupt ? `<span class="tpill warn">⚠️ ${v.disrupt}</span>` : ''}</div>`).join('')}</div>` : ''}`;
}
// "עכשיו": one tidy list – parents to call, children to follow up, my reminders – short, with a "more" link
function todayList(folded) {
  const acts = openActions(), todos = state.todos.filter(t => todoDue(t) && !t.done);
  if (folded && !state._tlOpen) { const n = acts.length + todos.length; return n ? `<div class="card fold1 hue-rose"><button class="pnh" data-act="tlopen"><b>${ic('pin')} לא לשכוח</b><span class="cnt">${n}</span>${ic('chevD', 'chev')}</button></div>` : ''; }
  const rows = [
    ...acts.map(n => { const [e, t] = TAGS[n.tag] || TAGS.note; return `<div class="tlrow"><button class="tlchk" data-cdone="${n.id}" aria-label="טופל">${ic('check')}</button><span class="grow"><b>${e} ${esc(n.kids.join(', ') || t)}</b>${n.text ? ` <span>– ${esc(n.text)}</span>` : ''}</span></div>`; }),
    ...todos.map(t => `<div class="tlrow"><label class="tlchk"><input type="checkbox" data-todo="${t.id}"><span>${ic('check')}</span></label><span class="grow"><b>📌 ${esc(t.text)}</b>${todoPill(t)}</span></div>`),
  ];
  // coming up in the next week – visible ahead of time, so nothing surprises you
  const soonEnd = addDays(new Date(now().toDateString()), 8);
  const soon = state.todos.filter(t => !t.done && !todoDue(t) && todoWhen(t) < soonEnd).sort((a, b) => todoWhen(a) - todoWhen(b));
  const soonHtml = soon.length ? `<p class="pmlbl tlsoon">בקרוב</p>${soon.map(t => `<div class="tlrow soon"><label class="tlchk"><input type="checkbox" data-todo="${t.id}"><span>${ic('check')}</span></label><span class="grow"><b>${esc(t.text)}</b> <small class="tpill">${esc(todoLabel(t))}</small></span></div>`).join('')}` : '';
  const more = rows.length - 5;
  const add = state._addTodo
    ? `<form class="addtodo" data-addtodo><input name="t" placeholder="מה לא לשכוח?" autocomplete="off" autofocus><button aria-label="הוספה">${ic('plus')}</button>${todoWhenFields()}</form>`
    : `<button class="tladd" data-act="addtodo">${ic('plus')} תזכורת</button>`;
  if (!rows.length) return state._addTodo || soon.length
    ? `<div class="card tlist hue-rose">${cardHead('pin', 'לא לשכוח')}${soonHtml}<div class="tlfoot">${add}</div></div>`
    : `<div class="tlempty">${ic('pin')}<span class="grow">לא לשכוח · <span class="dim">אין משהו פתוח ✓</span></span>${add}</div>`;
  return `<div class="card tlist hue-rose">${cardHead('pin', 'לא לשכוח', `<span class="cnt">${rows.length}</span>`)}
    ${rows.slice(0, 5).join('')}
    ${more > 0 ? `<button class="linkbtn tlmore" data-go="todos">ועוד ${more} ←</button>` : ''}
    ${soonHtml}
    <div class="tlfoot">${add}${acts.length ? `<button class="linkbtn" data-go="journal">יומן כיתה</button>` : ''}</div>
  </div>`;
}
// notes that came with the weekly plan – folded, one line each, open on tap
function planNotes(w) {
  const ns = (w && w.notes || []).filter(n => n.text);
  if (!ns.length) return '';
  state.noteOpen = state.noteOpen || {};
  return `<div class="card pnotes hue-gold">${cardHead('book', 'מהתכנון השבועי')}${ns.map((n, i) => {
    const items = String(n.text).split(/\s·\s/).map(x => x.trim()).filter(Boolean), open = state.noteOpen[i];
    return `<div class="pn ${open ? 'open' : ''}"><button class="pnh" data-pnote="${i}"><b>${esc(n.label)}</b><span class="cnt">${items.length}</span>${ic('chevD', 'chev')}</button>${open ? `<ul>${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`;
  }).join('')}</div>`;
}
function actionsCard() {
  const a = openActions();
  if (!a.length) return '';
  return `<div class="card acts">${cardHead('bell', 'לטיפול', `<button class="linkbtn" data-go="journal">יומן כיתה</button>`)}${a.slice(0, 6).map(n => noteRow(n)).join('')}</div>`;
}

// ================================================================ my checklists
const LIST_TEMPLATES = [
  ['🚌', 'טיול שנתי', ['אישורי הורים', 'רשימת טלפונים', 'ערכת עזרה ראשונה', 'מים לכל ילד', 'כובעים', 'שקיות זבל', 'תיק מורה']],
  ['👨‍👩‍👧', 'אסיפת הורים', ['לוח זמנים לכל הורה', 'תיקי עבודות', 'דפי משוב', 'כיבוד', 'רשימת נושאים לכל ילד']],
  ['🎂', 'יום הולדת בכיתה', ['כתר', 'כיסא מקושט', 'ברכה מהכיתה', 'שיר', 'תמונה']],
  ['📅', 'סוף שבוע', ['לעדכן את התכנון לשבוע הבא', 'לבדוק מחברות', 'להעלות ציונים', 'לשלוח הודעה להורים']],
];
function viewLists() {
  const edit = state.listEdit;
  return top('הרשימות שלי', 'צ׳ק ליסטים לכל מה שצריך', 'notepad', { back: 'more' }) + `
  ${state.lists.map(L => {
    const done = L.items.filter(i => i.done).length;
    return `<div class="card clist">
      <div class="ch"><span class="chi">${esc(L.emoji || '✅')}</span><h3>${edit === L.id ? `<input class="ltitle" data-ltitle="${L.id}" value="${esc(L.title)}">` : esc(L.title)}</h3>
        <span class="chr"><span class="cnt ${done === L.items.length && done ? 'all' : ''}">${done}/${L.items.length}</span><button class="iconbtn" data-ledit="${L.id}" aria-label="עריכה">${ic(edit === L.id ? 'check' : 'pencil')}</button></span></div>
      ${L.items.map(it => edit === L.id
        ? `<div class="erow1"><input class="litem" data-litem="${L.id}|${it.id}" value="${esc(it.text)}"><button class="iconbtn" data-ldelitem="${L.id}|${it.id}" aria-label="מחיקה">${ic('trash')}</button></div>`
        : `<label class="chk ${it.done ? 'on' : ''}"><input type="checkbox" data-lcheck="${L.id}|${it.id}" ${it.done ? 'checked' : ''}><span class="box">${ic('check')}</span><span class="ct">${esc(it.text)}</span></label>`).join('')}
      <form class="addtodo" data-ladd="${L.id}"><input name="t" placeholder="פריט חדש…" autocomplete="off"><button aria-label="הוספה">${ic('plus')}</button></form>
      ${edit === L.id ? `<div class="btnrow"><button class="cta soft" data-lreset="${L.id}">איפוס הסימונים</button><button class="danger" data-ldel="${L.id}">${ic('trash')} מחיקת הרשימה</button></div>` : ''}
    </div>`;
  }).join('')}
  <div class="card">${cardHead('plus', 'רשימה חדשה')}
    <form class="addtodo" data-lnew><input name="t" placeholder="שם הרשימה…" autocomplete="off"><button aria-label="יצירה">${ic('plus')}</button></form>
    <div class="mh">או להתחיל מתבנית:</div>
    <div class="kchips">${LIST_TEMPLATES.map(([e, t], i) => `<button class="kc" data-ltpl="${i}">${e} ${t}</button>`).join('')}</div>
  </div>`;
}

// ================================================================ automations & push notifications
const VAPID_PUBLIC = 'BBJadMQeMGYyIh3XJ08YUWx3zMzFaOtJ5jtLhYfxqLY0NoQQzlnhNooUzoEwK4sLnMa-FaFfYbdFTZrKuOQwgqo';
const AUTO_DEFAULTS = [
  { id: 'morning', kind: 'morning', on: true, time: '07:00' },
  { id: 'evening', kind: 'evening', on: false, time: '20:00' },
  { id: 'before', kind: 'before', on: false, mins: 10 },
  { id: 'actions', kind: 'actions', on: true, time: '15:00' },
  { id: 'upload', kind: 'weekly', on: true, day: 4, time: '19:00', text: 'להעלות את התכנון של השבוע הבא 📄' },
  { id: 'pmweek', kind: 'pmweek', on: true, day: 5, time: '12:00' },
  { id: 'events', kind: 'events', on: true, time: '19:30' },
];
const AUTO_INFO = {
  morning: ['sun', 'בוקר טוב', 'כל בוקר לימודים: מה להדפיס, מה להביא, השיעור הראשון וימי הולדת'],
  evening: ['moon', 'סיכום ערב', 'בערב שלפני יום לימודים: מה מחכה מחר'],
  before: ['timer', 'לפני שיעור', 'לפני כל שיעור שצריך בו משהו – מה להכין'],
  actions: ['bell', 'לטיפול', 'בסוף היום: הורים להתקשר אליהם ותלמידים לטיפול'],
  weekly: ['calendar', 'תזכורת שבועית', ''],
  events: ['calendar', 'אירועים מחר', 'ערב לפני מבדק, טיול, חג או אירוע שהוספת ללוח'],
  pmweek: ['phone2', 'עדכון להורים', 'תזכורת לשלוח את העדכון השבועי – לוחצים וההודעה מוכנה'],
  once: ['pin', 'תזכורת חד־פעמית', ''],
};
function autos() {
  if (!state.autos || !state.autos.length) state.autos = AUTO_DEFAULTS.map(a => ({ ...a }));
  if (!state.autos.some(a => a.kind === 'events')) state.autos.push({ ...AUTO_DEFAULTS.find(a => a.kind === 'events') });
  if (!state.autos.some(a => a.kind === 'pmweek')) state.autos.push({ ...AUTO_DEFAULTS.find(a => a.kind === 'pmweek') });
  return state.autos;
}
function atTime(date, hhmm) { const [h, m] = hhmm.split(':').map(Number); const d = new Date(date); d.setHours(h, m, 0, 0); return d; }
function buildQueue() {
  const out = [], t0 = Date.now(), end = t0 + 8 * 864e5;
  const days = [];
  for (const w of sortedWeeks()) for (const d of w.days) { const dd = dayDate(w, d); if (dd && d.periods.length) days.push({ w, d, dd }); }
  const add = (at, title, body, tag, url) => { if (at.getTime() > t0 && at.getTime() < end) out.push({ at: at.getTime(), title, body, tag, ...(url ? { url } : {}) }); };
  const sec = (w, d, re) => ((w.prep[d.dow] || []).find(s => re.test(s.title)) || { items: [] }).items.map(i => i.text.split('–')[0].trim());
  for (const t of state.todos) { // a reminder with a day or an hour → a notification at that moment (a day alone → 07:30)
    if (t.done || !todoWhen(t)) continue;
    const at = t.time ? todoWhen(t) : atTime(todoWhen(t), '07:30');
    add(at, '📌 תזכורת', t.text, 'todo-' + t.id, './?go=todos');
  }
  for (const a of autos()) {
    if (!a.on) continue;
    if (a.kind === 'morning') for (const { w, d, dd } of days) {
      const lines = [];
      const bd = bdOn(dd); if (bd.length) lines.push(state.prefs.notifNames ? `🎂 יום הולדת ל${names(bd)}!` : `🎂 ${bd.length > 1 ? bd.length + ' ימי הולדת' : 'יום הולדת'} בכיתה היום`);
      lines.push(`📅 ${d.periods.length} שיעורים · מתחילים ב־${d.periods[0].start} – ${d.periods[0].title}`);
      const oa = openActions().length; if (oa) lines.push(`📞 ${oa} דברים לטיפול מהיומן`);
      const pr = sec(w, d, /ערב|הדפסה/), br = sec(w, d, /להכין|להביא/);
      if (pr.length) lines.push(`🖨 להדפיס: ${pr.join(' · ')}`);
      if (br.length) lines.push(`🎒 להביא: ${br.slice(0, 4).join(' · ')}${br.length > 4 ? ` ועוד ${br.length - 4}` : ''}`);
      const td = state.todos.filter(x => !x.done && x.date && sameDay(new Date(x.date + 'T00:00'), dd)); if (td.length) lines.push(`📌 ${td.map(x => x.text).join(' · ')}`);
      add(atTime(dd, a.time), `בוקר טוב ${state.name} ☀️ יום ${d.name}`, lines.join('\n'), 'morning');
    }
    if (a.kind === 'evening') for (const { w, d, dd } of days) {
      const br = sec(w, d, /להכין|להביא/);
      add(atTime(addDays(dd, -1), a.time), `מחר יום ${d.name} 🌙`, `${d.periods.length} שיעורים, מתחילים ב־${d.periods[0].start} (${d.periods[0].title})${br.length ? `\n🎒 להביא: ${br.slice(0, 3).join(' · ')}` : ''}`, 'evening');
    }
    if (a.kind === 'before') for (const { d, dd } of days) for (const p of d.periods) {
      if (!p.materials.length || !p.start) continue;
      add(new Date(atTime(dd, p.start).getTime() - (a.mins || 10) * 60000), `בעוד ${a.mins} דק׳: ${p.title}`, `להכין: ${p.materials.map(m => m.text.split('–')[0].trim()).slice(0, 4).join(' · ')}`, 'before');
    }
    if (a.kind === 'actions') for (const { dd } of days) {
      if (dd < new Date(new Date().toDateString())) continue;
      const o = openActions(); if (!o.length) continue;
      const par = o.filter(n => n.tag === 'parent'), care = o.filter(n => n.tag === 'care');
      const nm = !!state.prefs.notifNames;
      add(atTime(dd, a.time), 'לטיפול היום 📞', [par.length ? `📞 להתקשר: ${nm ? par.map(n => n.kids.join(', ') || n.text).join(' · ') : par.length + ' הורים'}` : '', care.length ? `👤 לטיפול: ${nm ? care.map(n => n.kids.join(', ') || n.text).join(' · ') : care.length + ' תלמידים'}` : ''].filter(Boolean).join('\n'), 'actions');
    }
    if (a.kind === 'weekly') for (let i = 0; i < 8; i++) { const d = addDays(new Date(), i); if (d.getDay() === +a.day) add(atTime(d, a.time), 'תזכורת 💜', a.text || '', 'weekly-' + a.id); }
    if (a.kind === 'events') { const by = new Map(); for (const ev of allEvents(9)) if (ev.kind !== 'bday' && ev.kind !== 'todo') { const k = ev.d.toDateString(); by.set(k, [...(by.get(k) || []), ev]); } for (const [, evs] of by) add(atTime(addDays(evs[0].d, -1), a.time), 'מחר 📅', evs.map(x => `${x.icon} ${x.text}`).join('\n'), 'events'); }
    if (a.kind === 'pmweek') for (let i = 0; i < 8; i++) { const d = addDays(new Date(), i); if (d.getDay() === +a.day) add(atTime(d, a.time), 'הודעה להורים 💌', 'העדכון השבועי מוכן – לוחצים, בודקים ושולחים', 'pmweek', './?go=msgs'); }
    if (a.kind === 'once' && a.date) add(atTime(new Date(a.date + 'T00:00'), a.time || '08:00'), 'תזכורת 💜', a.text || '', 'once-' + a.id);
  }
  return out.sort((x, y) => x.at - y.at).slice(0, 300);
}
const wpush = { supported: 'serviceWorker' in navigator && 'PushManager' in window, sub: null, checked: false };
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
async function pushState() {
  if (!wpush.supported) return;
  try { const reg = await navigator.serviceWorker.ready; wpush.sub = await reg.pushManager.getSubscription(); } catch { wpush.sub = null; }
  wpush.checked = true;
}
function b64u(s) { const p = '='.repeat((4 - s.length % 4) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); }
async function pushApi(body) {
  try { await ID.refreshSession(); } catch { /* fine */ }
  const r = await fetch('/api/push', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('push ' + r.status);
  return r.json();
}
async function enablePush() {
  if (!sync.user) { toast('קודם מתחברים לחשבון (בהגדרות) ☁️', 3500); go('settings'); return; }
  if (!wpush.supported) { toast(standalone() ? 'הטלפון הזה לא תומך בהתראות 😕' : 'כדי לקבל התראות צריך לפתוח את האפליקציה ממסך הבית 📱', 4000); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('ההתראות לא אושרו. אפשר לאשר בהגדרות הטלפון ← Classora ← עדכונים', 4500); return; }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID_PUBLIC) });
    await pushApi({ action: 'subscribe', sub: sub.toJSON() });
    wpush.sub = sub; state.notifQueue = buildQueue(); save();
    toast('ההתראות הופעלו 🔔'); rerender();
  } catch (e) { console.error(e); toast('לא הצלחתי להפעיל התראות 😕'); }
}
async function disablePush() {
  try { if (wpush.sub) { await pushApi({ action: 'unsubscribe', endpoint: wpush.sub.endpoint }).catch(() => {}); await wpush.sub.unsubscribe(); } } catch { /* fine */ }
  wpush.sub = null; toast('ההתראות כובו בטלפון הזה'); rerender();
}
function viewAutos() {
  const A = autos();
  const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  const status = !wpush.checked ? '' : wpush.sub
    ? `<div class="pstat on">${ic('bell')}<span class="grow"><b>ההתראות פעילות בטלפון הזה</b><small>${buildQueue().length} תזכורות מתוזמנות ל־8 הימים הקרובים</small></span></div>
       <div class="btnrow"><button class="cta soft" data-act="pushtest">שליחת התראת בדיקה</button><button class="cta soft" data-act="pushoff">כיבוי</button></div>`
    : `<div class="pstat">${ic('bell')}<span class="grow"><b>ההתראות עוד לא מופעלות בטלפון הזה</b><small>${!sync.user ? 'צריך קודם להתחבר לחשבון' : !standalone() ? 'צריך לפתוח את האפליקציה ממסך הבית' : 'לחיצה אחת – והאייפון ישאל אם לאשר'}</small></span></div>
       <button class="cta" data-act="pushon">${ic('bell')} הפעלת התראות</button>`;
  const row = a => {
    const [icon, title, desc] = AUTO_INFO[a.kind];
    const ctl = a.kind === 'before'
      ? `<select data-auto="${a.id}" data-f="mins">${[5, 10, 15, 20, 30].map(m => `<option ${a.mins === m ? 'selected' : ''} value="${m}">${m} דק׳ לפני</option>`).join('')}</select>`
      : a.kind === 'events' ? `<input type="time" data-auto="${a.id}" data-f="time" value="${esc(a.time)}">`
      : a.kind === 'weekly' || a.kind === 'pmweek' ? `<select data-auto="${a.id}" data-f="day">${DAYS.map((d, i) => `<option value="${i}" ${+a.day === i ? 'selected' : ''}>יום ${d}</option>`).join('')}</select><input type="time" data-auto="${a.id}" data-f="time" value="${esc(a.time)}">`
      : a.kind === 'once' ? `<input type="date" data-auto="${a.id}" data-f="date" value="${esc(a.date || '')}"><input type="time" data-auto="${a.id}" data-f="time" value="${esc(a.time || '08:00')}">`
      : `<input type="time" data-auto="${a.id}" data-f="time" value="${esc(a.time)}">`;
    return `<div class="card auto ${a.on ? '' : 'off'}">
      <div class="ch"><span class="chi">${ic(icon)}</span><h3>${a.text && (a.kind === 'weekly' || a.kind === 'once') ? esc(a.text) : title}</h3>
        <button class="switch ${a.on ? 'on' : ''}" data-autoon="${a.id}" role="switch" aria-checked="${a.on}"><i></i></button></div>
      ${desc ? `<p class="dim">${desc}</p>` : `<p class="dim">${title}</p>`}
      <div class="actl">${ctl}${a.kind === 'weekly' || a.kind === 'once' ? `<button class="iconbtn" data-autodel="${a.id}" aria-label="מחיקה">${ic('trash')}</button>` : ''}</div>
    </div>`;
  };
  return top('אוטומציות', 'מתי ועל מה לקבל התראה', 'star', { back: 'more' }) + `
  <div class="card">${status}</div>
  ${A.map(row).join('')}
  <div class="card">${cardHead('plus', 'תזכורת חדשה')}
    <form data-autonew class="autonew" data-kind="weekly">
      <label class="field">מה להזכיר?<input name="text" required placeholder="למשל: לבדוק מחברות חשבון"></label>
      <div class="seg kindseg"><label><input type="radio" name="kind" value="weekly" checked><span>${ic('calendar')}כל שבוע</span></label><label><input type="radio" name="kind" value="once"><span>${ic('pin')}פעם אחת</span></label></div>
      <div class="an-grid">
        <label class="field an-week">באיזה יום<select name="day">${DAYS.map((d, i) => `<option value="${i}">יום ${d}</option>`).join('')}</select></label>
        <label class="field an-once">תאריך<input type="date" name="date" value="${isoDay(now())}"></label>
        <label class="field">שעה<input type="time" name="time" value="16:00"></label>
      </div>
      <button class="cta">${ic('plus')} הוספת תזכורת</button>
    </form>
  </div>
  <p class="hint">ההתראות נשלחות גם כשהאפליקציה סגורה. כל טלפון צריך להפעיל אותן פעם אחת.</p>`;
}

// ================================================================ joy: morning welcome, ready moment, streak
const HE_MONTHS = ['בינואר', 'בפברואר', 'במרץ', 'באפריל', 'במאי', 'ביוני', 'ביולי', 'באוגוסט', 'בספטמבר', 'באוקטובר', 'בנובמבר', 'בדצמבר'];
const dateKey = d => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
let lastHidden = 0;
const ALL_QUOTES = () => QUOTES;
function pickQuote() {
  const all = ALL_QUOTES();
  let last = -1; try { last = +localStorage.getItem('hk-q'); } catch { /* fine */ }
  let i = Math.floor(Math.random() * all.length);
  if (i === last) i = (i + 1 + Math.floor(Math.random() * (all.length - 1))) % all.length;
  try { localStorage.setItem('hk-q', i); } catch { /* fine */ }
  return all[i];
}
function welcome(force) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches && $('#welcome')) return;
  const tk = dateKey(now());
  if (!force && !new URLSearchParams(location.search).has('welcome')) {
    let seen = ''; try { seen = localStorage.getItem('hk-wl') || ''; } catch { /* fine */ }
    const w0 = realWeek(), d0 = w0 && todayInWeek(w0), ph0 = d0 && phase(d0);
    const inSchool = ph0 && (ph0.kind === 'lesson' || ph0.kind === 'break');
    if (seen === tk || inSchool || !state.onboarded) return;
  }
  try { localStorage.setItem('hk-wl', tk); } catch { /* fine */ }
  const old = $('#welcome'); if (old) old.remove();
  const t = now();
  const w = realWeek(), day = w && todayInWeek(w);
  const info = day && day.periods.length ? `${day.periods.length} שיעורים · מתחילים ב־${day.periods[0].start}` : (t.getDay() === 6 ? 'שבת שלום 🕯️' : '');
  const bd = bdOn(t);
  const el = document.createElement('div'); el.id = 'welcome';
  el.innerHTML = `<div class="wl-in">
    <div class="wl-logo">${slotImg('welcome', 'wl')}</div>
    <small>יום ${DAY_FULL[t.getDay()]}, ${t.getDate()} ${HE_MONTHS[t.getMonth()]}</small>
    <h1>${hello()}</h1>
    ${(([q, by]) => `<p class="wl-q">${esc(q)}</p>${by ? `<p class="wl-by">— ${esc(by)}</p>` : ''}`)(pickQuote())}
    <p class="wl-i">${esc(info)}${bd.length ? `${info ? '<br>' : ''}🎂 יום הולדת ל${esc(names(bd))}` : ''}</p>
  </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  let gone = false;
  const bye = () => { if (gone) return; gone = true; el.classList.remove('show'); el.classList.add('bye'); setTimeout(() => el.remove(), 600); };
  el.addEventListener('click', bye); setTimeout(bye, 1600);
}
// coming back to the app after a while also counts as "opening" it
document.addEventListener('visibilitychange', () => {
  if (document.hidden) lastHidden = Date.now();
  else if (lastHidden) { const away = Date.now() - lastHidden; lockCheck(away); if (!appLocked && away > 3 * 60 * 1000 && !$('#lock.show')) welcome(); }
});
function streak() {
  // consecutive school days (looking back from the latest one) that were fully prepared
  const days = [];
  for (const w of sortedWeeks()) for (const d of w.days) { const dd = dayDate(w, d); if (dd && d.periods.length && dd <= addDays(now(), 1)) days.push(dateKey(dd)); }
  let n = 0;
  for (let i = days.length - 1; i >= 0; i--) { if (state.ready[days[i]]) n++; else if (i < days.length - 1 || n) break; }
  return n;
}
function checkReady(w, dow) {
  const day = w.days.find(d => d.dow === dow); if (!day) return;
  const S = dayStats(w, day), k = dateKey(dayDate(w, day));
  const was = !!state.ready[k], is = S.total > 0 && S.done === S.total;
  if (is === was) return;
  if (is) state.ready[k] = 1; else delete state.ready[k];
  save();
  if (is) readyMoment(day);
}
function readyMoment(day) {
  const n = streak();
  const el = document.createElement('div'); el.id = 'readyMoment';
  el.innerHTML = `<div class="rm-card"><div class="rm-glow"></div><b>${g('את מוכנה', 'אתה מוכן')} ליום ${esc(day.name)} ✨</b><span>${n > 1 ? `🔥 ${n} ימים ברצף שהכל מוכן` : 'כל המשימות סומנו'}</span></div>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  confetti(); if (navigator.vibrate) navigator.vibrate([12, 60, 12]);
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 700); }, 2600);
}

// ================================================================ render
const TABS = ['now', 'day', 'prep', 'cls', 'more'];
const SUB = { ai: 'more', seats: 'cls', files: 'more', friends: 'more', bells: 'more', kids: 'cls', grades: 'cls', journal: 'cls', class: 'cls', msgs: 'cls', calendar: 'cls', todos: 'more', reports: 'more', summary: 'more', settings: 'more',  lists: 'more', autos: 'more', tools: 'more',   bank: 'more',  };
const VIEWS = { now: viewNow, day: viewDay, prep: viewPrep, files: viewFiles, more: viewMore, kids: viewKids, todos: viewTodos, summary: viewSummary, settings: viewSettings, journal: viewJournal, lists: viewLists, autos: viewAutos, tools: viewTools, msgs: viewMsgs, cls: viewHub, friends: viewFriends, bells: viewBells, reports: viewReports, class: viewClass, grades: viewGrades, bank: viewBank, calendar: viewCalendar, seats: viewSeats, ai: viewAi, rules: viewRules, sheets: viewSheets };
let lastTab = null;
function render(animate) {
  if (!appLocked && bellSync()) saveLocal();
  if (!appLocked && state.onboarded) syncDictLog();
  let w = pickWeek();
  // after the last school day of the week, "to prepare" jumps to the next uploaded week
  if (w && state.tab === 'prep' && !state.viewWeekId && state.prepDow == null) {
    const t = todayInWeek(w);
    const doneHere = t ? phase(t).kind === 'after' && !nextSchoolDay(w, t.dow) : !upcomingDay(w);
    const ng = doneHere && nextDayGlobal();
    if (ng && ng.w !== w) { state.viewWeekId = ng.w.id; w = ng.w; }
  }
  const tab = SUB[state.tab] || state.tab;
  document.querySelectorAll('.tabs button[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('.sidemore button').forEach(b => b.classList.toggle('cur', b.dataset.go === state.tab));
  requestAnimationFrame(moveTabInd);
  const v = $('#view');
  const needWeek = !['sheets', 'rules', 'ai', 'seats', 'more', 'kids', 'todos', 'settings', 'journal', 'lists', 'autos', 'tools', 'msgs', 'class', 'grades', 'bank', 'calendar', 'cls', 'friends', 'bells', 'reports'].includes(state.tab);
  document.body.classList.toggle('onboarding', !state.onboarded);
  let html = !state.onboarded ? viewOnboard() : !w && needWeek ? viewEmpty() : VIEWS[state.tab](w);
  const busyNow = (() => { const w0 = realWeek(), d0 = w0 && todayInWeek(w0), ph0 = d0 && phase(d0); return ph0 && (ph0.kind === 'lesson' || ph0.kind === 'break'); })();
  const stepsOpen = state.tab === 'now' && !state.prefs.stepsDone && html.includes('class="card steps');
  const tp = state.onboarded && TABS.includes(state.tab) && !(state.tab === 'now' && (busyNow || stepsOpen)) ? tipOnce(state.tab) : '';
  if (tp) html = html.replace('</header>', '</header>' + tp);
  // keep what doesn't change between screens (the logo, and the picture when it's the same one) – no blink, no jump
  const tpl = document.createElement('template'); tpl.innerHTML = html;
  const keep = (sel, same) => { const o = v.querySelector(sel), n = tpl.content.querySelector(sel); if (o && n && same(o, n)) n.replaceWith(o); };
  keep('.brand .logo', () => true);
  keep('.titlerow .illus', (o, n) => { const a = o.querySelector('img'), b = n.querySelector('img'); return a && b && a.getAttribute('src') === b.getAttribute('src'); });
  v.replaceChildren(tpl.content);
  a11yFix(v); maleFix(v);
  if (animate) {
    const a = TABS.indexOf(SUB[state.tab] || state.tab), b = TABS.indexOf(SUB[lastTab] || lastTab);
    const dir = lastTab == null ? 0 : a !== b ? Math.sign(a - b) : SUB[state.tab] ? 1 : -1;
    v.classList.remove('from-l', 'from-r'); v.classList.add('enter', dir >= 0 ? 'from-l' : 'from-r');
    v.querySelectorAll('.card, .lrow, .toolgrid > button, .tile, .quick, .addbtn').forEach((el, i) => el.style.setProperty('--i', Math.min(i, 12)));
    countUp(v);
  } else v.classList.remove('enter');
  lastTab = state.tab;
  afterRender(v, animate);
}

// ================================================================ depth & motion
let revealObs = null, revealGen = 0;
function afterRender(v, animate) {
  // compact header title follows the page title
  const h1 = v.querySelector('.tt h1'); const mt = $('#miniTitle');
  if (mt) mt.textContent = h1 ? h1.textContent : 'Classora';
  // cards below the fold slide in when they reach the screen
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (revealObs) revealObs.disconnect();
  const gen = ++revealGen; requestAnimationFrame(() => { if (gen === revealGen) setupReveal(v); });
  onScroll();
}
function setupReveal(v) {
  if (revealObs) revealObs.disconnect();
  revealObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); revealObs.unobserve(e.target); } }), { rootMargin: '0px 0px -30px 0px' });
  const H = innerHeight;
  v.querySelectorAll(':scope > .card, :scope > .lessons > .lrow, :scope > .tiles, :scope > .toolgrid, :scope > .sect, :scope > .addbtn').forEach(el => {
    if (el.getBoundingClientRect().top > H - 20) { el.classList.add('rv'); revealObs.observe(el); }
  });
  onScroll();
}
let ticking = false;
function onScroll() {
  if (ticking) return; ticking = true;
  requestAnimationFrame(() => {
    const y = scrollY;
    document.documentElement.style.setProperty('--sy', Math.min(y, 400));
    document.body.classList.toggle('scrolled', y > 120);
    ticking = false;
  });
}
addEventListener('scroll', onScroll, { passive: true });

// ripple from the finger on buttons
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('.cta, .toolgrid > button, .quick button, button.card, .trow, .mrow, .presets button, .tagpick .tp, .qtags button, .menu button, .seg button, .fc, .kc');
  if (!b || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.2;
  const s2 = document.createElement('span'); s2.className = 'ripple';
  s2.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  b.classList.add('rp'); b.appendChild(s2); setTimeout(() => s2.remove(), 650);
}, { passive: true });

// loading sheet while a plan PDF is read
function loader(show, pct = 0, label = '') {
  let el = $('#loader');
  if (!show) { if (el) { el.classList.remove('show'); setTimeout(() => el.remove(), 400); } return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'loader';
    el.innerHTML = `<div class="ld-card"><span class="ld-ill">${slotImg('welcome', 'md')}</span><b>קוראת את התכנון…</b>
      <ul class="ld-steps"><li>${ic('check')}<span>פותחת את הקובץ</span></li><li>${ic('check')}<span>מוצאת ימים ושיעורים</span></li><li>${ic('check')}<span>מסדרת קבצים ומשימות</span></li></ul>
      <small id="ldLabel"></small><div class="bar big"><span id="ldBar" style="--w:0%"></span></div></div>`;
    document.body.appendChild(el); void el.offsetWidth; el.classList.add('show');
  }
  $('#ldBar').style.setProperty('--w', Math.round(pct * 100) + '%'); $('#ldBar').style.width = Math.round(pct * 100) + '%';
  $('#ldLabel').textContent = label;
  const step = pct >= .95 ? 2 : pct >= .15 ? 1 : 0;
  el.querySelectorAll('.ld-steps li').forEach((li, i) => { li.classList.toggle('done', i < step); li.classList.toggle('now', i === step); });
}
// screen readers: folded content is not reachable, switches say what they switch, the current tab is marked
function a11yFix(root) {
  root.querySelectorAll('.lrow').forEach(r => { const b = r.querySelector('.lr-b'); if (b) b.inert = !r.classList.contains('open'); });
  root.querySelectorAll('[role=switch]:not([aria-label])').forEach(sw => { const row = sw.closest('.setrow'); const t = row && row.querySelector('span'); if (t) sw.setAttribute('aria-label', t.textContent.trim()); });
  document.querySelectorAll('.tabs button').forEach(b => b.toggleAttribute('aria-current', b.classList.contains('on')));
}
// on a computer the sidebar also carries the tools used every day, one click away
const SIDE_MORE = [['chair', 'מקומות ישיבה', 'seats'], ['flag', 'חוקי הכיתה', 'rules'], ['medal', 'ניקוד ורמזור', 'class'], ['pin', 'תזכורות', 'todos'], ['pencil', 'יומן כיתה', 'journal'], ['star', 'ציונים', 'grades'], ['file', 'דפי עבודה', 'sheets'], ['sparkle', 'בונים עם AI', 'ai'], ['calendar', 'לוח אירועים', 'calendar'], ['clock', 'לוח צלצולים', 'bells'], ['settings', 'הגדרות', 'settings']];
function sideMore() {
  const t = $('#tabs'); if (!t || t.querySelector('.sidemore')) return;
  t.insertAdjacentHTML('beforeend', `<div class="sidemore"><p>כלים</p>${SIDE_MORE.map(([i, l, g]) => `<button type="button" data-go="${g}">${ic(i)}<span>${l}</span></button>`).join('')}</div>`);
}
sideMore();
// keyboard on a computer: Esc closes a window, Ctrl+K searches, Ctrl+P prints what's on the screen the app's way
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#overlay.show')) { e.preventDefault(); closeOverlay(); return; }
  const mod = e.ctrlKey || e.metaKey; if (!mod || appLocked) return;
  const k = e.key.toLowerCase();
  if (k === 'k' || k === 'ל') { e.preventDefault(); searchSheet(); }
  else if ((k === 'p' || k === 'פ') && !document.body.classList.contains('printing')) { const P = printFor(state.tab); if (P) { e.preventDefault(); P.run(); } }
});
function moveTabInd() {
  const on = $('.tabs button[data-tab].on'), ind = $('.tabs .tab-ind');
  if (!on || !ind) return;
  if (getComputedStyle(on.parentElement).flexDirection === 'column') {
    ind.style.left = on.offsetLeft + 'px'; ind.style.width = on.offsetWidth + 'px';
    ind.style.top = on.offsetTop + 'px'; ind.style.height = on.offsetHeight + 'px'; ind.style.bottom = 'auto'; ind.style.transform = '';
  } else { ind.style.top = ''; ind.style.height = ''; ind.style.bottom = '';
    ind.style.width = on.offsetWidth + 'px';
    ind.style.left = '0px'; ind.style.transform = `translate3d(${on.offsetLeft}px, 0, 0)`; }
}
function countUp(root) {
  root.querySelectorAll('.num').forEach(el => {
    const m = el.textContent.match(/^(\d+)(.*)$/); if (!m || !+m[1]) return;
    const end = +m[1], t0 = performance.now();
    const f = t => { const k = Math.min(1, (t - t0) / 700); el.textContent = Math.round(end * (1 - Math.pow(1 - k, 3))) + m[2]; if (k < 1) requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });
}
function go(tab) { state.tab = tab; if (scrollY) window.scrollTo({ top: 0, behavior: 'instant' }); render(true); }
function rerender() { const y = window.scrollY; render(false); window.scrollTo({ top: y, behavior: 'instant' }); }

// ================================================================ events
document.addEventListener('click', async e => {
  const t = e.target.closest('button, a.trow, [data-day]');
  if (!t) return;
  const D = t.dataset, w = pickWeek();
  if (D.tab) {
    if (D.tab !== 'prep') state.prepDow = null;
    if (D.tab === 'day' && state.dayDow === 'all') state.dayDow = null;
    state.prepEdit = false; go(D.tab);
    const cur = state.tab === 'day' && $('#view .lrow.now'); if (cur) setTimeout(() => cur.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350);
    return;
  }
  if (D.go) { if ($('#overlay.show')) closeOverlay(); go(D.go); return; }
  if (D.toggle) {
    const card = t.closest('.lrow'), open = !card.classList.contains('open');
    card.classList.toggle('open', open); t.setAttribute('aria-expanded', open); state.open[D.toggle] = open;
    const lb = card.querySelector('.lr-b'); if (lb) lb.inert = !open;
    if (open) setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 320);
    return;
  }
  if (D.togglePref) { state.prefs[D.togglePref] = !state.prefs[D.togglePref]; save(); rerender(); return; }
  if (D.sec) {
    const [id, i] = D.sec.split('|'); state.sec[id] = +i;
    const tabs = t.closest('.segtabs'); tabs.style.setProperty('--i', i);
    tabs.querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', j === +i));
    const panel = tabs.nextElementSibling;
    panel.classList.remove('swap'); void panel.offsetWidth; panel.textContent = findPeriod(w, id).sections[+i].text; panel.classList.add('swap');
    return;
  }
  if (D.wk) {
    const ws = sortedWeeks(), cur = pickWeek(), i = ws.indexOf(cur);
    const nw = D.wk === 'now' ? null : ws[i + (D.wk === 'next' ? 1 : -1)];
    state.viewWeekId = nw ? nw.id : null; state.dayDow = null; state.prepDow = null; state.open = {};
    render(false); const v = $('#view'); v.classList.remove('enter', 'from-l', 'from-r'); void v.offsetWidth; v.classList.add('enter', D.wk === 'next' ? 'from-l' : 'from-r');
    return;
  }
  if (D.gowk) state.viewWeekId = D.gowk === (realWeek() || {}).id ? null : D.gowk;
  if (D.day != null && !t.disabled) { state.dayDow = D.day === 'all' ? 'all' : +D.day; if (state.tab !== 'day') go('day'); else rerender(); return; }
  if (D.sugok || D.sugno) {
    const [dow, i] = (D.sugok || D.sugno).split('|').map(Number); const x = (state._sug || [])[i]; if (!x) return;
    if (D.sugok) { sugAccept(w, dow, [x]); if (navigator.vibrate) navigator.vibrate(8); }
    else { w.sugOff = w.sugOff || {}; (w.sugOff[dow] = w.sugOff[dow] || []).push(x.k); }
    const row = t.closest('.sugrow'); if (row) row.classList.add('bye');
    save(); setTimeout(rerender, 220); return;
  }
  if (D.sugall != null) { const dow = +D.sugall; const n = (state._sug || []).length; sugAccept(w, dow, state._sug || []); save(); rerender(); toast(`נוספו ${n} משימות ✓`, 1600); return; }
  if (D.pday != null) { state.prepDow = +D.pday; if (state.tab !== 'prep') go('prep'); else rerender(); return; }
  if (D.goto) {
    const [dow, lb] = D.goto.split('|');
    if ($('#overlay.show')) closeOverlay();
    state.dayDow = +dow; state.open[`${dow}:${lb}`] = true; go('day');
    const el = document.querySelector(`.lrow[data-id="${CSS.escape(dow + ':' + lb)}"]`);
    if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300);
    return;
  }
  if (D.cnote != null && D.tag) { noteSheet(D.cnote || null, D.tag); return; }
  if (D.picktag) { state._note.tag = D.picktag; state._note.tagSet = true; document.querySelectorAll('.tp').forEach(b => b.classList.toggle('on', b.dataset.picktag === D.picktag)); return; }
  if (D.pickkid) { const k = state._note.kids, i = k.indexOf(D.pickkid); if (i >= 0) k.splice(i, 1); else k.push(D.pickkid); t.classList.toggle('on', i < 0); return; }
  if (D.aikind) { ai.kind = D.aikind; ai.out = null; ai.err = ''; ['#aiTopic', '#aiGrade', '#aiNotes'].forEach(id => { const el = $(id); if (el) state['_ai' + id.slice(3)] = el.value; }); rerender(); return; }
  if (D.subday != null) { subSheet(+D.subday); return; }
  if (D.subtog) { state._sub[D.subtog] = !state._sub[D.subtog]; subSheet(); return; }
  if (D.subhours) { state._sub.hours = D.subhours; subSheet(); return; }
  if (D.subshare) { subShare(D.subshare); return; }
  if (D.subend) { fetch('/api/sub?op=end', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: D.subend }) }).catch(() => {}); if (state.prefs.subLast && state.prefs.subLast.token === D.subend) state.prefs.subLast = null; state.prefs.subLinks = subLinks().filter(l => l.token !== D.subend); save(); toast('הקישור בוטל ✓'); subSheet(); return; }
  if (D.subin) { subInbox(D.subin); return; }
  if (D.subimport) { subImport(D.subimport); return; }
  if (D.insoff) { state.prefs.insOff = state.prefs.insOff || {}; state.prefs.insOff[D.insoff] = Date.now(); save(); rerender(); return; }
  if (D.evalai) { const n = D.evalai, t0 = $('#evalText'); if (!t0 || !t0.value.trim()) return; if (!sync.user) { toast(AI_ERR.login, 3000); return; }
    t.disabled = true; t.innerHTML = `${ic('sparkle')} משפרת…`;
    try { const { text: txt } = await aiFetch('polish', { text: t0.value }); withUndo(['evals'], 'הניסוח שופר', () => { state.evals[n] = { ...(state.evals[n] || {}), text: txt.trim() }; }); evalSheet(n); }
    catch (e) { toast(AI_ERR[e.code] || AI_ERR.error, 3500); t.disabled = false; t.innerHTML = `${ic('sparkle')} שיפור הניסוח עם AI`; }
    return; }
  if (D.evaldraft) { evalSheet(D.evaldraft); return; }
  if (D.evalsex) { const [n, sx] = D.evalsex.split('|'); state.evals = state.evals || {}; const E = state.evals[n] = state.evals[n] || {}; const changed = E.sex && E.sex !== sx; E.sex = sx; const k = state.kids.find(x => x.name === n); if (k) k.sex = sx; if (changed || !E.text) E.text = evalDraft(n, sx); save(); evalSheet(n); return; }
  if (D.evalredo) { const n = D.evalredo, E = state.evals[n] || {}; withUndo(['evals'], 'נכתבה טיוטה חדשה', () => { state.evals[n] = { ...E, text: evalDraft(n, E.sex || 'f') }; }); evalSheet(n); return; }
  if (D.evalcopy) { const t = $('#evalText'); try { await navigator.clipboard.writeText(t ? t.value : ''); toast('הועתק ✓', 1500); } catch { toast('לא הצלחתי להעתיק'); } return; }
  if (D.meetprint) { closeOverlay(); meetPrint([D.meetprint]); return; }
  if (D.seat) { seatTap(D.seat); return; }
  if (D.seatkid) { const S = seatsOf(); let k = state._seatSel && !S.map[state._seatSel] ? state._seatSel : null;
    if (!k) k = seatOrder(S).find(x => !S.map[x]);
    if (!k) { toast('אין שולחן פנוי – מוסיפים שולחן ב"עריכת המבנה"'); return; }
    S.map[k] = D.seatkid; state._seatSel = null; save(); rerender(); return; }
  if (D.seatdim) { const [k, d] = D.seatdim.split('|'); const S = seatsOf(); S[k] = Math.max(k === 'gw' ? 4 : 3, Math.min(k === 'gw' ? 16 : 14, S[k] + +d));
    const inside = key => { const [r, c] = key.split('-').map(Number); return r < S.gh && c < S.gw; };
    S.desks = S.desks.filter(inside); for (const key of Object.keys(S.map)) if (!inside(key)) delete S.map[key]; S.layout = 'custom'; save(); rerender(); return; }
  if (D.seatmode) { state._seatEdit = D.seatmode === 'edit'; state._seatSel = null; state._deskSel = null; rerender(); return; }
  if (D.seatcell) { if (performance.now() - deskDrag.endAt < 350) return; deskTap(D.seatcell); return; }
  if (D.twd) { const f = t.closest('form'); const W = state._todoWhen = state._todoWhen || {}; W.d = W.d === D.twd ? '' : D.twd; if (f) { f.d.value = W.d; f.querySelectorAll('[data-twd]').forEach(b => b.classList.toggle('on', b.dataset.twd === W.d)); } return; }
  if (D.todopop) { const x = state.todos.find(y => y.id === D.todopop); if (x) { x.pop = x.pop === false ? undefined : false; save(); rerender(); toast(x.pop === false ? 'לא תקפוץ בפתיחה' : 'תקפוץ בפתיחה עד שתסומן', 1600); } return; }
  if (D.tpdone || D.tplater || D.tptmrw || D.tpoff) {
    const x = state.todos.find(y => y.id === (D.tpdone || D.tplater || D.tptmrw || D.tpoff)); if (!x) return;
    if (D.tpdone) { x.done = true; toast('מעולה, בוצע ✓', 1400); }
    if (D.tplater) { const n = new Date(Date.now() + 3600e3); x.date = isoDay(n); x.time = `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`; toast(`אזכיר שוב ב־${x.time}`, 1600); }
    if (D.tptmrw) { x.date = isoDay(addDays(new Date(now().toDateString()), 1)); toast(`אזכיר מחר${x.time ? ' ב־' + x.time : ''}`, 1600); }
    if (D.tpoff) { x.pop = false; toast('לא תקפוץ שוב – נשארת ברשימה', 1800); }
    todoPopShown.delete(x.id); save(); rerender();
    const row = t.closest('.tprow'); if (row) row.remove();
    if (!$('#overlay .tprow')) closeOverlay();
    return;
  }
  if (D.wsopen) { state._wsId = D.wsopen; rerender(); scrollTo(0, 0); return; }
  if (D.wstog) { const sh = wsCur(); sh[D.wstog] = sh[D.wstog] === false ? undefined : false; save(); rerender(); return; }
  if (D.wsadd) { const [li, k] = D.wsadd.split('|'); const L = wsCur().levels[+li]; L.items.push({ kind: k, prompt: '', options: [], answer: '' }); save(); const y = scrollY; rerender(); scrollTo(0, y); setTimeout(() => { const n = $(`[data-wsf="${li}|${L.items.length - 1}|prompt"]`); if (n) { n.focus(); n.scrollIntoView({ block: 'center' }); } }, 60); return; }
  if (D.wsdelitem) { const [li, ii] = D.wsdelitem.split('|').map(Number); withUndo(['sheets'], 'השאלה נמחקה', () => { wsCur().levels[li].items.splice(ii, 1); }); return; }
  if (D.wsup) { const [li, ii] = D.wsup.split('|').map(Number); const it = wsCur().levels[li].items; [it[ii - 1], it[ii]] = [it[ii], it[ii - 1]]; save(); const y = scrollY; rerender(); scrollTo(0, y); return; }
  if (D.wsdellevel) { const li = +D.wsdellevel; withUndo(['sheets'], 'הרמה נמחקה', () => { wsCur().levels.splice(li, 1); }); return; }
  if (D.ruletap) { state._ruleEdit = D.ruletap; rerender(); setTimeout(() => { const i = $('[data-ruleedit] input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 30); return; }
  if (D.ruledel) { const [k, i] = D.ruledel.split(':'); const L = toLines(clsRules()[k]); withUndo(['crules'], 'נמחק', () => { L.splice(+i, 1); clsRules()[k] = L.join('\n'); }); return; }
  if (D.ruleup) { const [k, i] = D.ruleup.split(':'); const L = toLines(clsRules()[k]); [L[i - 1], L[i]] = [L[i], L[i - 1]]; ruleSet(k, L); return; }
  if (D.ruleidea) { const [k, x] = D.ruleidea.split('|'); ruleSet(k, [...toLines(clsRules()[k]), x]); return; }
  if (D.ruleproj) { const k = D.ruleproj; projector('rules', { title: k === 'rules' ? 'החוקים שלנו' : 'השגרות שלנו', items: toLines(clsRules()[k]) }); return; }
  if (D.ruleprint) { rulePrint(D.ruleprint); return; }
  if (D.seatview) { state.prefs.seatView = D.seatview; save(); rerender(); return; }
  if (D.seatflip) { const S = seatsOf(), v = D.seatflip === 'v';
    const f = k => { const [r, c] = k.split('-').map(Number); return v ? seatKey(S.gh - 1 - r, c) : seatKey(r, S.gw - 1 - c); };
    withUndo(['seats'], v ? 'הסידור התהפך – למעלה ↔ למטה' : 'הסידור התהפך – ימין ↔ שמאל', () => {
      S.desks = S.desks.map(f); const m = {}; for (const [k, n] of Object.entries(S.map)) m[f(k)] = n; S.map = m; S.layout = 'custom';
      state._seatSel = null; state._deskSel = null;
    });
    if (cast.on && cast.last && cast.last.kind === 'seats') castSend('seats', seatsPlain(S)); return; }
  if (D.seatboard) { const S = seatsOf(); S.board = D.seatboard; save(); rerender(); if (cast.on && cast.last && cast.last.kind === 'seats') castSend('seats', seatsPlain(S)); return; }
  if (D.seatpreset) { const S = seatsOf(); withUndo(['seats'], `תבנית: ${SEAT_PRESETS[D.seatpreset][0]}`, () => { S.desks = SEAT_PRESETS[D.seatpreset][1](S.gw, S.gh); S.layout = D.seatpreset; const set = new Set(S.desks); for (const key of Object.keys(S.map)) if (!set.has(key)) delete S.map[key]; }); return; }
  if (D.seatfront) { const S = seatsOf(); const i = S.front.indexOf(D.seatfront); if (i >= 0) S.front.splice(i, 1); else S.front.push(D.seatfront); save(); rerender(); return; }
  if (D.seatapartdel != null) { seatsOf().apart.splice(+D.seatapartdel, 1); save(); rerender(); return; }
  if (D.cdone) { const n = state.cnotes.find(x => x.id === D.cdone); if (n) { n.done = !n.done; save(); if (n.done) miniBurst(t); setTimeout(rerender, 250); } return; }
  if (D.cdel) { { withUndo(['cnotes'], 'ההערה נמחקה', () => { state.cnotes = state.cnotes.filter(x => x.id !== D.cdel); }); } return; }
  if (D.jf != null) { state.jfilter = D.jf; rerender(); return; }
  if (D.ledit) { state.listEdit = state.listEdit === D.ledit ? null : D.ledit; rerender(); return; }
  if (D.ldelitem) { const [l, i] = D.ldelitem.split('|'); const L = state.lists.find(x => x.id === l); L.items = L.items.filter(x => x.id !== i); save(); rerender(); return; }
  if (D.lreset) { const L = state.lists.find(x => x.id === D.lreset); L.items.forEach(i => { i.done = false; }); save(); rerender(); return; }
  if (D.ldel) { if (true) { withUndo(['lists'], 'הרשימה נמחקה', () => { state.lists = state.lists.filter(x => x.id !== D.ldel); }); state.listEdit = null; save(); rerender(); } return; }
  if (D.ltpl != null) { const [e, title, items] = LIST_TEMPLATES[+D.ltpl]; state.lists.push({ id: uid(), emoji: e, title, items: items.map(x => ({ id: uid(), text: x, done: false })) }); save(); rerender(); toast('הרשימה נוצרה ✓'); return; }
  if (D.autoon) { const a = autos().find(x => x.id === D.autoon); a.on = !a.on; save(); rerender(); return; }
  if (D.autodel) { withUndo(['autos'], 'התזכורת הקבועה נמחקה', () => { state.autos = autos().filter(x => x.id !== D.autodel); }); return; }
  if (D.printitem) { e.preventDefault(); const [dow, si, i] = D.printitem.split('|').map(Number); printSheet(w, dow, si, i); return; }
  if (D.openfile) { closeOverlay(); openFile(D.openfile); return; }
  if (D.filemenu) { fileMenu(D.filemenu); return; }
  if (D.reassign) { const f = state.files.find(x => x.id === D.reassign); assignSheet([{ ...f, cur: f.ref ? `${f.ref.w}|${f.ref.dow}|${f.ref.label}` : '', m: null }], true); return; }
  if (D.delfile) { if (await ask('למחוק את הקובץ?', { ok: 'מחיקה', danger: true })) { deleteFile(D.delfile).then(() => { closeOverlay(); rerender(); toast('הקובץ נמחק'); }); } return; }
  if (D.attach) { const [dow, label] = D.attach.split('|'); attachTo = { dow: +dow, label }; $('#upfile').click(); return; }
  if (D.edit != null) { const [dow, lb] = D.edit.split('|'); editor(w, +dow, lb || null); return; }
  if (D.addrow) { t.insertAdjacentHTML('beforebegin', editor.row(D.addrow)); const n = t.previousElementSibling.querySelector('input,textarea'); if (n) n.focus(); return; }
  if (D.delrow != null) { const r = t.closest('.erow'); r.classList.add('bye'); setTimeout(() => r.remove(), 200); return; }
  if (D.delprep) {
    const [dow, si, i] = D.delprep.split('|').map(Number);
    withUndo(['weeks'], 'המשימה נמחקה', () => { w.prep[dow][si].items.splice(i, 1); }); return;
  }
  if (D.log) {
    const cur = getLog(w, D.log);
    if (cur && cur.s === D.s) setLog(w, D.log, null);
    else { setLog(w, D.log, { s: D.s, note: cur ? cur.note || '' : '' }); if (navigator.vibrate) navigator.vibrate(8); if (D.s === 'done') miniBurst(t); }
    state.open[D.log] = true; setTimeout(rerender, D.s === 'done' ? 350 : 0); return;
  }
  if (D.week) { state.activeId = D.week; save(); go('day'); return; }
  if (D.delweek) { const id = D.delweek; withUndo(['weeks', 'checks', 'logs'], 'השבוע נמחק', () => { delete state.weeks[id]; delete state.checks[id]; delete state.logs[id]; if (state.viewWeekId === id) state.viewWeekId = null; }); return; }
  if (D.pin) { if (state.pins[D.pin]) delete state.pins[D.pin]; else { state.pins[D.pin] = D.pintext; miniBurst(t); } save(); setTimeout(rerender, 200); return; }
  if (D.fsub != null) { state.fsub = D.fsub; rerender(); return; }
  if (D.fgroup) { state.fgroup = D.fgroup; rerender(); return; }
  if (D.fopen) { state.fopen = state.fopen || {}; const el = t.closest('.fgrp'); state.fopen[D.fopen] = !el.classList.contains('open'); rerender(); return; }
  if (D.printweek) { printWeek(state.weeks[D.printweek]); return; }
  if (D.dict) { const [dow, label] = D.dict.split('|'); const key = `${w.id}:${dow}:${label}`; state._dictLists = dictLists(w); dictSheet(key, dictSource(w, +dow, label)); return; }
  if (D.dictlog) { const x = (state.dictLog || []).find(y => y.key === D.dictlog); if (x) { state._dictLists = null; dictSheet(x.key, x.words); } return; }
  if (D.dictpick) { const x = (state._dictLists || [])[+D.dictpick]; if (x) dictSheet(x.key, dictSaved(x.key) ? state.dict[x.key] : x.words); return; }
  if (D.pmtype) { state.pm.type = D.pmtype; rerender(); return; }
  if (D.pmtog) { state.pm.opts[D.pmtog] = state.pm.opts[D.pmtog] === false; state.pm.text = null; rerender(); return; }
  if (D.pmday) { const P = state.pm; P.opts.dow = +D.pmday; if (P.type === 'gear') { const d = w.days.find(x => x.dow === +D.pmday); P.opts.gear = d.periods.flatMap(p => [...p.materials.map(m => m.text), ...p.sections.map(x => x.text)]).filter(x => /להביא|לצייד|להגיע עם/.test(x)); } P.text = null; rerender(); return; }
  if (D.pmscope) { state.pm.opts.scope = D.pmscope; state.pm.text = null; rerender(); return; }
  if (D.pmtog2) { state.pm.opts[D.pmtog2] = !state.pm.opts[D.pmtog2]; state.pm.text = null; rerender(); return; }
  if (D.belldel != null) { const r = state._bellDraft || bellRows(); r.splice(+D.belldel, 1); state._bellDraft = r; rerender(); return; }
  if (D.pnote != null) { state.noteOpen = state.noteOpen || {}; state.noteOpen[D.pnote] = !state.noteOpen[D.pnote]; rerender(); return; }
  if (D.addr) { state.prefs.male = D.addr === 'm'; const n = document.querySelector('[data-onbstep="0"] [name=name]'); if (state.onb && n) state.onb.name = n.value; save(); rerender(); return; }
  if (D.lockmin) { state.prefs.lockMin = +D.lockmin; save(); rerender(); return; }
  if (D.tipok) { state.prefs.tips = { ...(state.prefs.tips || {}), [D.tipok]: 1 }; save(); rerender(); return; }
  if (D.lk != null) { lockKey(D.lk); return; }
  if (D.cls) { switchClass(D.cls); return; }
  if (D.clsf != null) { state.clsFilter = D.clsf; rerender(); return; }
  if (D.role) { const st = roleSet(state.prefs.role); if (st.has(D.role)) { if (st.size > 1) st.delete(D.role); else { toast('צריך לסמן לפחות אחת'); return; } } else st.add(D.role); state.prefs.role = roleOf(st); save(); classesSheet(); return; }
  if (D.clsedit) { const c = state.classes.find(x => x.id === D.clsedit); openOverlay(`<form class="ov sheet" data-clsform="${c.id}"><button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button><div class="ovh">${ic('pencil')}<h2>עריכת כיתה</h2></div>
    <label class="field">שם הכיתה<input name="name" value="${esc(c.name)}" required></label><label class="field">כמה תלמידים<input name="size" type="number" inputmode="numeric" value="${esc(c.size || '')}"></label>
    <label class="field">${g('מה אני מלמדת שם (ריק = הכיתה שאני מחנכת)', 'מה אני מלמד שם (ריק = הכיתה שאני מחנך)')}<input name="subject" value="${esc(c.subject || '')}"></label><button class="cta">${ic('check')} שמירה</button></form>`); return; }
  if (D.clsdel) { const c = state.classes.find(x => x.id === D.clsdel); syncCls(); closeOverlay(); withUndo(['classes', 'curClass'], `${c.name} נמחקה`, () => { state.classes = state.classes.filter(x => x.id !== c.id); if (state.curClass === c.id) { state.curClass = state.classes[0].id; state.kids = state.classes[0].kids; } }); return; }
  if (D.onbrole) { const st = roleSet(state.onb.role); if (st.has(D.onbrole)) st.delete(D.onbrole); else st.add(D.onbrole); state.onb.role = roleOf(st); rerender(); return; }
  if (D.onbnext) { if (!state.onb.role) return; state.onb.step = +D.onbnext; rerender(); window.scrollTo({ top: 0 }); return; }
  if (D.onbback) { state.onb.step = +D.onbback - 1; rerender(); return; }
  if (D.onbgo) { finishOnboard(D.onbgo); return; }
  if (D.sharelesson) { const [dow, lb] = D.sharelesson.split('|'); shareLessonSheet(dow, lb); return; }
  if (D.shto) { const S2 = state._share, i = S2.to.indexOf(D.shto); if (i >= 0) S2.to.splice(i, 1); else S2.to.push(D.shto); shareSheet(); return; }
  if (D.freq) { const [op, id] = D.freq.split('|'); socApi(op, { id }).then(() => { toast(op === 'accept' ? 'אתן חברות עכשיו ✓' : 'הבקשה נדחתה'); socLoad(true); }).catch(() => toast('לא הצלחתי 😕')); return; }
  if (D.flib) { libSheet(D.flib); return; }
  if (D.funfriend) { if (!await ask('להסיר את החברה? אפשר להוסיף שוב עם הקוד.', { ok: 'הסרה', danger: true })) return; socApi('remove', { id: D.funfriend }).then(() => socLoad(true)); return; }
  if (D.inbox) { openInbox(D.inbox); return; }
  if (D.unpub) { socApi('unpublish', { id: D.unpub }).then(() => { toast('הוסר מהספרייה'); libSheet(soc.data.me.id); }); return; }
  if (D.libtake) { const it = (state._lib || []).find(x => x.id === D.libtake); if (it) { takeLesson(it.data, it.fromName); miniBurst(t); } return; }
  if (D.go2) { closeClassMode(); go(D.go2); return; }
  if (D.cmsec) { const [id, i] = D.cmsec.split('|'); state.sec[id] = +i; classMode(); return; }
  if (D.pt) { const [i, d] = D.pt.split('|').map(Number); state.points[i].pts = Math.max(0, state.points[i].pts + d); save(); if (d > 0) miniBurst(t); if (navigator.vibrate) navigator.vibrate(d > 0 ? 10 : 5); rerender(); const n = document.querySelectorAll('.ptn')[i]; if (n) n.classList.add('bump'); if ($('#proj.show')) projector('points'); return; }
  if (D.projmode) { const m = D.projmode; projector(m, m === 'dict' ? (state._dict && state._dict.order) : m === 'groups' ? state._teams : null); return; }
  if (D.king) { if (kingHeld) { kingHeld = false; return; } state.kings[D.king] = state.kings[D.king] || {}; const k = weekKey(); state.kings[D.king][k] = (state.kings[D.king][k] || 0) + 1; state._lastKing = D.king; save(); miniBurst(t); rerender(); return; }
  if (D.unking) { unKing(D.unking); state._lastKing = null; rerender(); return; }
  if (D.kid) { kidSheet(D.kid); return; }
  if (D.kidmsg) { closeOverlay(); state.pm = { type: 'personal', sign: false }; go('msgs'); state.pm.opts.kid = D.kidmsg; rerender(); return; }
  if (D.kidnote) { noteSheet(null, 'note'); state._note.kids = [D.kidnote]; const b = document.querySelector(`[data-pickkid="${CSS.escape(D.kidnote)}"]`); if (b) b.classList.add('on'); return; }
  if (D.gopen != null) { state.gOpen = D.gopen; rerender(); window.scrollTo({ top: 0 }); return; }
  if (D.gdel) { if (true) { withUndo(['grades'], 'המבדק נמחק', () => { state.grades = state.grades.filter(g => g.id !== D.gdel); }); state.gOpen = ''; save(); rerender(); } return; }
  if (D.banksave) { const [dow, lb] = D.banksave.split('|'); const p = findPeriodIn(w, +dow, lb); if (p) { state.bank.push({ id: uid(), at: Date.now(), p: JSON.parse(JSON.stringify({ ...p, homework: [] })) }); save(); miniBurst(t); toast('נשמר במאגר השיעורים ⭐'); } return; }
  if (D.bank) { bankSheet(D.bank); return; }
  if (D.bankto) { const [id, dow] = D.bankto.split('|'); addFromBank(id, dow); return; }
  if (D.bankdel) { if (true) { withUndo(['bank'], 'נמחק מהמאגר', () => { state.bank = state.bank.filter(b => b.id !== D.bankdel); }); save(); closeOverlay(); rerender(); } return; }
  if (D.evdel) { const [tx, dt] = D.evdel.split('|'); state.events = state.events.filter(e => !(e.text === tx && e.date === dt)); save(); rerender(); return; }
  if (D.shareweek) { shareWeekSheet(D.shareweek); return; }
  if (D.guide) { if (D.guide === 'end') { closeOverlay(); const a = state._afterGuide; state._afterGuide = null; if (a === 'upload') $('#file').click(); if (a === 'manual') manualSheet(); } else guideSheet(+D.guide); return; }
  if (D.snap != null) { getBlob('snaps').then(async list => { const sn = list && list[+D.snap]; if (!sn || !await ask(`לשחזר את המצב מ־${sn.day.split('-').reverse().slice(0, 2).join('.')}? המידע הנוכחי יוחלף.`)) return; let d0 = JSON.parse(sn.data); if (d0.enc) { if (!cryptoKey) { toast('העותק מוצפן – צריך את קוד הנעילה'); return; } d0 = await decryptJSON(d0); } Object.assign(state, d0); save(); applyPrefs(); closeOverlay(); go('now'); toast('שוחזר ✓'); }); return; }
  if (D.pmkid) { const o = state.pm.opts; o.kid = D.pmkid; o.noteIds = []; o.notes = []; state.pm.text = null; rerender(); return; }
  if (D.pmkind) { state.pm.opts.kind = D.pmkind; state.pm.text = null; rerender(); return; }
  if (D.pmnote) { const o = state.pm.opts; const i = o.noteIds.indexOf(D.pmnote); if (i >= 0) o.noteIds.splice(i, 1); else o.noteIds.push(D.pmnote); o.notes = o.noteIds.map(id => (state.cnotes.find(n => n.id === id) || {}).text).filter(Boolean); state.pm.text = null; rerender(); return; }
  if (D.pmform) { state.pm.opts.form = D.pmform; state.pm.text = null; rerender(); return; }
  if (D.formkid) { const fm = state.forms.find(x => x.id === state.pm.opts.form); if (fm) { const i = fm.done.indexOf(D.formkid); if (i >= 0) fm.done.splice(i, 1); else fm.done.push(D.formkid); save(); rerender(); } return; }
  if (D.formdel) { if (true) { withUndo(['forms'], 'הטופס נמחק', () => { state.forms = state.forms.filter(x => x.id !== D.formdel); }); state.pm.opts.form = ''; save(); rerender(); } return; }
  if (D.wakid) {
    const P = state.pm, fm = P.type === 'forms' && state.forms.find(x => x.id === P.opts.form);
    const v = fm ? maleVoice(formPersonal(fm.title, D.wakid)) : $('#pmText').value;
    navigator.clipboard && navigator.clipboard.writeText(v).catch(() => {});
    sendWhatsApp(v, kidPhone(D.wakid)); pmLog(P.type, v, D.wakid); return;
  }
  if (D.pmch) { const o = state.pm.opts; const i = o.picked.indexOf(D.pmch); if (i >= 0) o.picked.splice(i, 1); else o.picked.push(D.pmch); state.pm.text = null; rerender(); return; }
  if (D.pmhol) { state.pm.opts.holiday = D.pmhol; state.pm.text = null; rerender(); return; }
  if (D.pmtpl) { const x = state.pmtpl.find(y => y.id === D.pmtpl); if (x) { state.pm.text = x.text; rerender(); } return; }
  if (D.pmtpldel) { if (true) { withUndo(['pmtpl'], 'התבנית נמחקה', () => { state.pmtpl = state.pmtpl.filter(y => y.id !== D.pmtpldel); }); save(); rerender(); } return; }
  if (D.pmlog) { const x = state.pmlog.find(y => y.id === D.pmlog); if (x) { state.pm.type = x.type === 'mine' ? 'mine' : x.type; state.pm.optsFor = null; viewMsgs(pickWeek()); state.pm.text = x.text; rerender(); window.scrollTo({ top: 0, behavior: 'smooth' }); toast('ההודעה נטענה – אפשר לערוך ולשלוח'); } return; }
  if (D.pmlen) { state.pm.len = D.pmlen; state.pm.text = null; rerender(); return; }
  if (D.pmemoji) { state.pm.noemoji = !state.pm.noemoji; state.pm.text = null; rerender(); return; }
  if (D.pmsign) { state.pm.sign = !state.pm.sign; state.pm.text = null; rerender(); return; }
  if (D.tcat != null) { state.tcat = D.tcat; rerender(); return; }
  if (D.tip) { tipSheet(D.tip); return; }
  if (D.tsave) { const i = state.tsaved.indexOf(D.tsave); if (i >= 0) state.tsaved.splice(i, 1); else { state.tsaved.push(D.tsave); miniBurst(t); toast('נשמר ♥'); } save(); tipSheet(D.tsave); if (state.tab === 'tools') rerender(); return; }
  if (D.timer) { timerSetup(+D.timer, +(D.rounds || 1)); return; }
  if (D.tset) { timerSetup(+D.tset, T.setRounds); return; }
  if (D.tmin) { timerSetup(Math.max(1, Math.min(90, T.setMin + +D.tmin)), T.setRounds); return; }
  if (D.trnd) { timerSetup(T.setMin, Math.max(1, Math.min(12, T.setRounds + +D.trnd))); return; }
  if (D.pmode) { state.pickMode = D.pmode; pickerScreen(); return; }
  if (D.pg) { state.groups = Math.max(2, Math.min(12, state.groups + +D.pg)); state._teams = null; save(); pickerScreen(); return; }
  if (D.absent) {
    const ab = absentToday().slice(); const i = ab.indexOf(D.absent);
    if (i >= 0) ab.splice(i, 1); else ab.push(D.absent);
    state.absent = { d: todayKey(), names: ab }; state._absOpen = true; state._teams = null; save(); pickerScreen(); return;
  }
  if (D.size) { state.prefs.size = +D.size; save(); applyPrefs(); rerender(); return; }
  if (D.repshot) { const box = document.getElementById('shot-' + D.repshot); if (box.innerHTML) { box.innerHTML = ''; return; } box.textContent = 'טוען…'; repApi('shot', null, '&id=' + encodeURIComponent(D.repshot)).then(j => { box.innerHTML = j.shot ? `<img src="${j.shot}" alt="צילום מסך">` : 'לא נמצא'; }).catch(() => { box.textContent = 'לא הצלחתי לטעון'; }); return; }
  if (D.repdone) { repApi('done', { id: D.repdone }).then(repLoad); return; }
  if (D.repdel) { ask('למחוק את הדיווח?', { ok: 'מחיקה' }).then(y => { if (y) repApi('del', { id: D.repdel }).then(repLoad); }); return; }
  if (D.offday) { const [wid, dow] = D.offday.split('|'); const w = state.weeks[wid], d = w && w.days.find(x => x.dow === +dow); if (d) saveDayOffline(w, d); return; }
  if (D.attk) { attSet(D.attk); return; }
  if (D.cast) { castDo(D.cast); return; }
  if (D.castsec) { castDo('lesson', +D.castsec); return; }
  if (D.castfile) { castDo('file', +D.castfile); return; }
  if (D.casthtml) { const f = state.files.find(x => x.id === D.casthtml); const b = f && await getBlob(f.id).catch(() => null); if (b) { state._html = { name: f.name, html: await b.text() }; castHtml(); } else toast('הקובץ לא נמצא בטלפון'); return; }
  if (D.castcv != null) { const c = (state.canva || [])[+D.castcv]; if (c) { castSend('canva', c.u); toast('מוצג במסך הכיתה 📺', 1400); } return; }
  if (D.ctheme || D.csize || D.cfont) { const st = castLook(); if (D.ctheme) st.theme = D.ctheme; if (D.csize) st.size = +D.csize; if (D.cfont) st.font = D.cfont; state.prefs.castStyle = st; save(); castStyle(st); applyProjLook(); castSheet(); return; }
  if (D.pal) { state.prefs.palette = D.pal; save(); applyPrefs(); rerender(); return; }
  if (D.act === 'mypalreset') { delete state.prefs.myPal; save(); applyPrefs(); rerender(); return; }
  if (D.skin) { state.prefs.skin = D.skin; save(); applyPrefs(); rerender(); return; }
  if (D.theme) { state.prefs.theme = D.theme; save(); applyPrefs(); rerender(); return; }
  if (D.deltodo) { withUndo(['todos'], 'התזכורת נמחקה', () => { state.todos = state.todos.filter(x => x.id !== D.deltodo); }); return; }
  switch (D.act) {
    case 'upload': $('#file').click(); break;
    case 'widget': sendToWidget(w); break;
    case 'widgetcode': copyWidgetCode(); break;
    case 'wake': toggleAwake(); break;
    case 'timer': if (T.running || (T.left > 0 && T.total)) timerScreen(); else timerSetup(state.lastMin || 5, 1); break;
    case 'tstart': state.lastMin = T.setMin; timerStart(); break;
    case 'tpause':
      if (T.running) { T.running = false; T.left = Math.max(0, (T.endAt - Date.now()) / 1000); }
      else if (T.left > 0) { T.running = true; T.endAt = Date.now() + T.left * 1000; clearInterval(tInt); tInt = setInterval(tick, 250); }
      castTimer();
      tick(); break;
    case 'tplus': T.total += 60; if (T.running) T.endAt += 60000; else T.left += 60; tick(); break;
    case 'tstop': T.running = false; T.left = 0; T.total = 0; clearInterval(tInt); if (cast.on && cast.last && cast.last.kind === 'timer') castSend('idle'); if (!wantAwake) wakeOff(); closeOverlay(); break;
    case 'close': closeOverlay(); break;
    case 'topen': timerScreen(); break;
    case 'picker': pickerScreen(); break;
    case 'dictfree': { // the dictation of this week first (today's or the nearest one), then last week's handout, then next week's
      const L = state._dictLists = dictLists(w), t = w && todayInWeek(w);
      const x = (t && L.find(o => o.key.startsWith(`${w.id}:${t.dow}:`))) || L[0];
      if (x) dictSheet(x.key, dictSaved(x.key) ? state.dict[x.key] : x.words); else dictSheet('free', dictSaved('free') ? state.dict.free : []);
      break; }
    case 'dictarchive': dictArchive(); break;
    case 'dictreview': { const all = [...new Set(dictLogged().flatMap(x => x.words))]; state._dictLists = null; const pick = shuffled(all).slice(0, 10); dictSheet('review', pick, shuffled(pick)); break; }
    case 'dictprintall': doPrint(pdoc('כל מילות ההכתבה', pdSub(`${dictLogged().length} הכתבות`), dictLogged().map(x => `<h3 class="pd-day">${esc(x.topic)}${x.date ? ' · ' + shortDate(x.date) : ''}</h3><ol class="pd-words">${x.words.map(w2 => `<li>${esc(w2)}</li>`).join('')}</ol>`).join('') + '<p class="pd-foot">לקרוא, לכתוב פעמיים, ולבקש ממישהו בבית להכתיב.</p>')); break;
    case 'dictshuffle': {
      const words = splitWords($('#dictIn').value);
      if (!words.length) { toast('צריך לכתוב קודם את המילים'); break; }
      const D2 = state._dict, auto = (state._dictLists || []).find(x => x.key === D2.k);
      if (auto && auto.words.join('|') === words.join('|')) delete state.dict[D2.k]; else state.dict[D2.k] = words;
      const lg = (state.dictLog || []).find(x => x.key === D2.k);
      if (lg) { lg.done = lg.done || Date.now(); if (lg.words.join('|') !== words.join('|')) { lg.words = words; lg.edited = true; } }
      else if (D2.k !== 'review' && words.length >= 3) { state.dictLog = state.dictLog || []; state.dictLog.push({ key: D2.k === 'free' ? 'free:' + Date.now() : D2.k, topic: 'הכתבה', date: isoDay(new Date()), week: '', words, done: Date.now(), edited: true }); }
      save();
      if (navigator.vibrate) navigator.vibrate(12);
      dictSheet(D2.k, words, shuffled(words, D2.order.length ? D2.order : null)); break;
    }
    case 'pmwa': { const v = $('#pmText').value; navigator.clipboard && navigator.clipboard.writeText(v).catch(() => {}); sendWhatsApp(v, '', state.pm.file); pmLog(state.pm.type, v); break; }
    case 'pmsavetpl': { const v = $('#pmText').value.trim(); if (!v) break; state._tplText = v; openOverlay(`<form class="ov sheet" data-tplname><button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button><div class="ovh">${ic('star')}<h2>שמירה כתבנית</h2></div><label class="field">שם לתבנית<input name="n" value="${esc((PM_TYPES.find(x => x[0] === state.pm.type) || [0, 0, ''])[2])}" required></label><button class="cta">${ic('check')} שמירה</button></form>`); break; }
    case 'classmode': classMode(); break;
    case 'belladd': { const r = state._bellDraft || bellRows(); const last = r[r.length - 1]; const nl = BELL_ORDER[Math.min(BELL_ORDER.length - 1, BELL_ORDER.indexOf(last ? last[0] : 'בוקר') + 1)]; r.push([nl, last ? last[2] : '08:00', '']); state._bellDraft = r; rerender(); break; }
    case 'bellsave': bellSave(state._bellDraft || bellRows()); toast('לוח הצלצולים נשמר ⏰'); rerender(); break;
    case 'bellfile': $('#bellfile').click(); break;
    case 'bellauto': state.prefs.bellOff = !state.prefs.bellOff; if (!state.prefs.bellOff) bellSync(); save(); rerender(); break;
    case 'bellapply': { if (state._bellDraft) bellSave(state._bellDraft); if (!state.prefs.bell) { toast('קודם שומרים את הלוח'); break; } const cur = (realWeek() || {}).id || ''; let n = 0; for (const wk of sortedWeeks()) if (wk.id >= cur) n += applyBell(wk); save(); toast(n ? `עודכנו השעות של ${n} שיעורים ✓` : 'הכל כבר לפי הלוח ✓'); break; }
    case 'classes': classesSheet(); break;
    case 'dictprint': { const W = toLines(($('#dictIn') || {}).value.replace(/[,،]/g, '\n')); doPrint(pdoc('מילים להכתבה', pdSub(`${W.length} מילים`), `<ol class="pd-words">${W.map(x => `<li>${esc(x)}</li>`).join('')}</ol><p class="pd-foot">לקרוא, לכתוב פעמיים, ולבקש ממישהו בבית להכתיב.</p>`)); break; }
    case 'evalprint': { state.evals = state.evals || {}; doPrint(pdoc('הערכות', pdSub(), state.kids.map(k => { const E = state.evals[k.name] || {}, t = E.text || ((E.sex || k.sex) ? evalDraft(k.name, E.sex || k.sex) : ''); return t ? `<div class="pd-eval"><h3 class="pd-day">${esc(k.name)}</h3><p>${esc(t)}</p></div>` : ''; }).join('') || '<p>עוד אין טיוטות.</p>')); break; }
    case 'printview': { const P = printFor(state.tab); if (P) P.run(); break; }
    case 'chimetog': state.prefs.chimeOff = !state.prefs.chimeOff; save(); if (!state.prefs.chimeOff) chime(true); rerender(); break;
    case 'chimetest': chime(true); break;
    case 'todopopall': state.prefs.todoPopOff = !state.prefs.todoPopOff; save(); rerender(); break;
    case 'addtodo': state._addTodo = true; rerender(); setTimeout(() => { const n = document.querySelector('[data-addtodo] input'); if (n) n.focus(); }, 30); break;
    case 'sharewelcome': { const url = `${location.origin}/welcome.html`, text = 'מצאתי אפליקציה שמסדרת את כל התכנון השבועי, הכיתה וההורים במקום אחד – שווה להציץ:'; if (navigator.share) { try { await navigator.share({ title: 'Classora', text, url }); } catch { /* closed */ } } else { try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('הקישור הועתק ✓'); } catch { prompt('הקישור:', url); } } break; }
    case 'aigo': aiGo(); break;
    case 'aicopy': { try { await navigator.clipboard.writeText(aiText(ai.out)); toast('הועתק ✓', 1500); } catch { toast('לא הצלחתי להעתיק'); } break; }
    case 'aiprint': aiPrint(ai.out); break;
    case 'aiprintbw': aiPrint(ai.out, true); break;
    case 'aiedit': { state.sheets = state.sheets || []; const o = JSON.parse(JSON.stringify(ai.out)); const sh = { id: uid(), title: o.title, goal: o.goal || '', story: o.story || '', teacherNote: o.teacherNote || '', levels: o.levels, at: Date.now(), from: 'AI' }; state.sheets.unshift(sh); state._wsId = sh.id; save(); go('sheets'); break; }
    case 'wsnew': { state.sheets = state.sheets || []; const sh = { id: uid(), title: '', story: '', teacherNote: '', levels: [{ name: 'רמה א׳', instructions: '', items: [] }], at: Date.now() }; state.sheets.unshift(sh); state._wsId = sh.id; save(); rerender(); setTimeout(() => { const i = $('[data-wsf="title"]'); if (i) i.focus(); }, 60); break; }
    case 'wsback': state._wsId = null; rerender(); break;
    case 'wsprint': { const sh = wsCur(); if (sh) aiPrint(wsOut(sh)); break; }
    case 'wsprintbw': { const sh = wsCur(); if (sh) aiPrint(wsOut(sh), true); break; }
    case 'wslevel': { const sh = wsCur(); const n = sh.levels.length; const src = sh.levels[n - 1]; sh.levels.push({ name: ['רמה א׳', 'רמה ב׳', 'רמה ג׳', 'רמה ד׳'][n] || `רמה ${n + 1}`, instructions: src ? src.instructions : '', items: src ? JSON.parse(JSON.stringify(src.items)) : [] }); if (n === 1 && !/רמה/.test(sh.levels[0].name)) sh.levels[0].name = 'רמה א׳'; save(); rerender(); toast('נוספה רמה – הועתקו אליה השאלות כדי שיהיה קל לשנות', 2600); break; }
    case 'wsdel': { const id = state._wsId; withUndo(['sheets'], 'הדף נמחק', () => { state.sheets = state.sheets.filter(x => x.id !== id); }); state._wsId = null; break; }
    case 'wsdup': { const sh = wsCur(); const c = { ...JSON.parse(JSON.stringify(sh)), id: uid(), title: sh.title + ' (עותק)', at: Date.now() }; state.sheets.unshift(c); state._wsId = c.id; save(); rerender(); toast('נוצר עותק'); break; }
    case 'aibank': { const o = ai.out; state.bank.push({ id: uid(), at: Date.now(), p: { label: '', start: '', end: '', title: o.title, subtitle: o.goals.join(' · '), sections: [...o.sections.map(x => ({ label: `${x.label} (${x.minutes} דק׳)`, text: [x.teacherSays && `המורה: ${x.teacherSays}`, x.studentsDo && `הילדים: ${x.studentsDo}`, ...x.steps].filter(Boolean).join(' · ') })), ...(o.questions.length ? [{ label: 'שאלות', text: o.questions.map(x => `${x.q} (${x.answer})`).join(' · ') }] : []), ...(o.support || o.challenge ? [{ label: 'התאמות', text: [o.support && 'למתקשים: ' + o.support, o.challenge && 'למתקדמים: ' + o.challenge].filter(Boolean).join(' · ') }] : []), ...(o.exitTicket ? [{ label: 'כרטיס יציאה', text: o.exitTicket }] : [])], materials: o.materials.map(text => ({ text })), homework: o.homework ? [o.homework] : [], links: [], badges: ['נבנה עם AI'], from: 'AI' } }); save(); toast('נשמר במאגר השיעורים ⭐'); break; }
    case 'subcreate': subCreate(); break;
    case 'subtsay': subTeacherSay(); break;
    case 'ics': icsExport(); break;
    case 'evalall': evalAllSheet(); break;
    case 'evalcopyall': { const all = state.kids.map(k => { const E = (state.evals || {})[k.name] || {}; return E.text ? `${k.name}\n${E.text}` : ''; }).filter(Boolean).join('\n\n———\n\n'); if (!all) { toast('עוד אין הערכות – בוחרים ילד/ה ובן/בת'); break; } try { await navigator.clipboard.writeText(all); toast(`הועתקו ${all.split('———').length} הערכות ✓`, 2000); } catch { toast('לא הצלחתי להעתיק'); } break; }
    case 'meetall': meetPrint(state.kids.map(k => k.name)); break;
    case 'deskdel': { const S = seatsOf(), k = state._deskSel; if (k) withUndo(['seats'], 'השולחן הוסר', () => { S.desks = S.desks.filter(x => x !== k); delete S.map[k]; S.layout = 'custom'; }); state._deskSel = null; rerender(); break; }
    case 'deskunsel': state._deskSel = null; rerender(); break;
    case 'seatshuffle': { const S = seatsOf(); withUndo(['seats'], 'סידור חדש', () => { const r = seatShuffle(S); S.map = r.map; if (r.bad) setTimeout(() => toast(`לא הצלחתי להפריד בין כולם (${r.bad}) – אפשר לתקן ידנית`, 3500), 50); }); state._seatSel = null; if (cast.on && cast.last && cast.last.kind === 'seats') castSend('seats', seatsPlain(seatsOf())); break; }
    case 'seatwipe': { withUndo(['seats'], 'המקומות נוקו', () => { seatsOf().map = {}; }); state._seatSel = null; break; }
    case 'seatclear1': { const S = seatsOf(); if (state._seatSel && S.map[state._seatSel]) delete S.map[state._seatSel]; state._seatSel = null; save(); rerender(); break; }
    case 'seatprint': seatPrint(); break;
    case 'seatcast': { if (!cast.on) { castSheet(); toast('קודם מתחברים למסך הכיתה', 2500); break; } castSend('seats', seatsPlain(seatsOf())); toast('מקומות הישיבה מוצגים במסך הכיתה', 1800); break; }
    case 'seatapart': { const a = $('#apA') && $('#apA').value, b = $('#apB') && $('#apB').value; if (!a || !b || a === b) { toast('בוחרים שני ילדים שונים'); break; } const S = seatsOf(); if (!S.apart.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) S.apart.push([a, b]); save(); rerender(); break; }
    case 'minviteno': state.prefs.mInvite = 1; save(); rerender(); toast('אפשר להפעיל מתי שרוצים: עוד ← התראות ואוטומציות', 3600); break;
    case 'search': searchSheet(); break;
    case 'notemic': noteMic(); break;
    case 'voicenote': noteSheet('', 'note'); noteMic(); break;
    case 'stepsdone': state.prefs.stepsDone = true; save(); rerender(); toast('הצעדים הראשונים נסגרו · אפשר להחזיר בהגדרות'); break;
    case 'undo': { const f = state._undo; state._undo = null; $('#toast').classList.remove('show'); if (f) f(); break; }
    case 'pmmore': state.pmMore = !state.pmMore; rerender(); break;
    case 'pinset': showLock('set'); break;
    case 'pinoff': if (await ask('לבטל את הנעילה בקוד? המידע בטלפון לא יהיה מוצפן.', { ok: 'ביטול הנעילה' })) { state.prefs.pinHash = ''; cryptoKey = null; localStorage.removeItem('hk-lock'); save(); rerender(); toast('הנעילה בוטלה'); } break;
    case 'restopen': state._restOpen = !state._restOpen; rerender(); break;
    case 'tlopen': state._tlOpen = !state._tlOpen; rerender(); break;
    case 'stepsopen': state._stepsOpen = !state._stepsOpen; rerender(); break;
    case 'stepsback': state.prefs.stepsDone = false; save(); go('now'); break;
    case 'sharecode': { const c = soc.data && soc.data.me.code; if (!c) break; const tx = `היי! אני ${g('משתמשת', 'משתמש')} באפליקציה Classora לתכנון השבועי 💜\nבואו נתחבר שם ונשתף שיעורים – הקוד שלי: ${c}\nhttps://myclassora.netlify.app`; if (navigator.share) navigator.share({ text: tx }).catch(() => {}); else navigator.clipboard.writeText(tx).then(() => toast('הועתק 📋')); break; }
    case 'shsend': { const S2 = state._share; socApi('send', { to: S2.to, kind: S2.kind, title: S2.title, data: S2.data }).then(r => { closeOverlay(); toast(`נשלח ל־${r.sent} ✓`); }).catch(e => toast(e.code === 'too-big' ? 'השבוע גדול מדי לשליחה – שולחים כקובץ' : 'לא הצלחתי לשלוח 😕')); break; }
    case 'shpub': { const S2 = state._share; socApi('publish', { title: S2.title, data: S2.data }).then(() => { closeOverlay(); toast('השיעור בספרייה שלך – כל החברות רואות אותו ⭐'); }).catch(() => toast('לא הצלחתי לשתף 😕')); break; }
    case 'shfile': closeOverlay(); shareWeek(state._share.data); break;
    case 'intakelesson': { const it = state._inbox; takeLesson(it.data, it.fromName); socApi('inbox-del', { id: it.id }).then(() => socLoad(true)); closeOverlay(); break; }
    case 'intakeweek': { const it = state._inbox, wk = it.data; if (state.weeks[wk.id] && !await ask('כבר יש לך שבוע בתאריכים האלה. להחליף אותו?')) break; socApi('inbox-del', { id: it.id }).then(() => socLoad(true)); state.logs[wk.id] = {}; saveGenericWeek(wk); if (wk.team) teamPush(wk); toast(`השבוע של ${it.fromName || 'החברה'} נוסף ✨`); break; }
    case 'indel': socApi('inbox-del', { id: state._inbox.id }).then(() => { closeOverlay(); socLoad(true); }); break;
    case 'cmclose': closeClassMode(); break;
    case 'projtext': projector('text'); break;
    case 'projpoints': projector('points'); break;
    case 'projdict': projector('dict', state._dict && state._dict.order); break;
    case 'projclose': closeProjector(); break;
    case 'ptzero': state.points.forEach(p => { p.pts = 0; }); save(); rerender(); break;
    case 'ptclear': withUndo(['points'], 'הקבוצות נמחקו', () => { state.points = []; }); break;
    case 'noise': noiseToggle(); break;
    case 'noiseproj': noiseProject(); break;
    case 'shhsound': state.prefs.shhSound = state.prefs.shhSound === false; save(); rerender(); if (state.prefs.shhSound) { try { const c = noise.ctx || new (window.AudioContext || window.webkitAudioContext)(); playShh(c, .6); } catch { /* fine */ } } break;
    case 'nextweek': {
      const cur = pickWeek(); if (!cur) break;
      const { wk, carried } = nextWeekFrom(cur);
      if (state.weeks[wk.id] && !await ask('כבר יש תכנון לשבוע הבא. להחליף אותו?')) break;
      if (!state.weeks[wk.id] && !await ask(`לבנות את השבוע הבא מתוך השבוע הזה?\nאותם שיעורים ושעות${carried.length ? `, ו־${carried.length} שיעורים שלא הספקת יעברו לשבוע הבא` : ''}.`)) break;
      saveGenericWeek(wk); toast(carried.length ? `${carried.length} שיעורים עברו לשבוע הבא ✓` : 'השבוע הבא מוכן לעריכה ✓'); break;
    }
    case 'guide': guideSheet(0); break;
    case 'report': reportSheet(); break;
    case 'nakdan': nakdanSheet(); break;
    case 'nkcopy': { const o = $('#nkOut'); if (o) navigator.clipboard.writeText(o.value).then(() => toast('הועתק ✓', 1400)); break; }
    case 'nkproj': { const o = $('#nkOut'); if (o) { closeOverlay(); projector('text', o.value); } break; }
    case 'cast': castSheet(); break;
    case 'castend': castEnd(); closeOverlay(); break;
    case 'beScreen': closeOverlay(); location.href = '/cast'; break;
    case 'hvclose': { const el = $('#htmlv'); if (el) { el.classList.remove('show'); el.innerHTML = ''; } document.body.classList.remove('noscroll'); try { if (document.fullscreenElement) document.exitFullscreen(); } catch { /* fine */ } break; }
    case 'hvcast': castHtml(); break;
    case 'hvfull': { const el = $('#htmlv'); try { (el.requestFullscreen || el.webkitRequestFullscreen).call(el); } catch { toast('באייפון: מסובבים את הטלפון לרוחב'); } break; }
    case 'att': attSheet(); break;
    case 'attsave': { const k = attKey(); state.att = state.att || {}; state.att[k] = state.att[k] || {}; save(); closeOverlay(); rerender(); toast('הנוכחות נשמרה ✓', 1500); break; }
    case 'diagreport': { const t2 = `קובץ תכנון שלא נקרא · גרסה ${APP_V}\n${diagText(state._review && state._review.diag)}\n${navigator.userAgent}`; if (navigator.share) navigator.share({ text: t2 }).catch(() => {}); else navigator.clipboard.writeText(t2).then(() => toast('הפרטים הועתקו 📋')); break; }
    case 'snaps': snapsSheet(); break;
    case 'grecover': recoverGrades(true); break;
    case 'pmreset': state.pm.text = null; rerender(); break;
    case 'pmcopy': navigator.clipboard.writeText($('#pmText').value).then(() => { toast('ההודעה הועתקה 📋'); pmLog(state.pm.type, $('#pmText').value); }).catch(() => toast('לא הצלחתי להעתיק 😕')); break;
    case 'pmshare': { const v = $('#pmText').value; const fl = state.pm.file; pmLog(state.pm.type, v); if (navigator.share) navigator.share(fl && navigator.canShare && navigator.canShare({ files: [fl] }) ? { files: [fl], text: v } : { text: v }).catch(() => {}); else navigator.clipboard.writeText(v).then(() => toast('ההודעה הועתקה 📋')); break; }
    case 'tiprand': { const cur = state._tip; let b; do b = BANK[Math.floor(Math.random() * BANK.length)]; while (b.id === cur && BANK.length > 1); state._tip = b.id; tipSheet(b.id); break; }
    case 'pick': doPick(); break;
    case 'split': doSplit(); break;
    case 'savekidsquick': { const k = parseKids($('#kidsQuick').value); if (!k.length) { toast('לא מצאתי שמות 🤔'); break; } state.kids = k; save(); state.pickMode = 'one'; pickerScreen(); toast(`נשמרו ${k.length} ילדים 💜`); break; }
    case 'preset': state.picked = []; state._lastPick = null; save(); pickerScreen(); break;
    case 'savekids': state.kids = parseKids($('#kidsIn').value); save(); toast(`נשמר! ${state.kids.length} ילדים 💜`); rerender(); break;
    case 'cleartodos': withUndo(['todos'], 'התזכורות שסומנו נמחקו', () => { state.todos = state.todos.filter(x => !x.done); }); break;
    case 'copycarry': navigator.clipboard.writeText(carryText(w, summary(w))).then(() => toast('הועתק 📋 אפשר להדביק בתכנון של השבוע הבא')).catch(() => toast('לא הצלחתי להעתיק 😕')); break;
    case 'prepedit': state.prepEdit = !state.prepEdit; rerender(); break;
    case 'dellesson': {
      const f = t.closest('form'); const [dow, lb] = f.dataset.editor.split('|');
      closeOverlay();
      withUndo(['weeks'], 'השיעור נמחק', () => {
        const day = w.days.find(d => d.dow === +dow); const gone = day.periods.find(p => p.label === lb); day.periods = day.periods.filter(p => p.label !== lb);
        if (gone) logChange(w, day, gone.title, { label: lb, start: gone.start }, null);
      }); break;
    }
    case 'export': exportBackup(); break;
    case 'uploadfiles': attachTo = null; $('#upfile').click(); break;
    case 'manualweek': manualSheet(false); break;
    case 'templateweek': manualSheet(true); break;
    case 'onblogin': state.onboarded = true; save(); go('settings'); break;
    case 'pshare': {
      const P2 = state._print;
      if (P2.loading) { toast('רגע, מורידה את הקובץ… ⏳'); break; }
      if (P2.file && navigator.canShare && navigator.canShare({ files: [P2.file] })) { navigator.share({ files: [P2.file], title: P2.title }).catch(() => {}); break; }
      if (navigator.share) navigator.share({ title: P2.title, text: P2.title, url: P2.url }).catch(() => {});
      else navigator.clipboard.writeText(P2.url).then(() => toast('הקישור הועתק 📋'));
      break;
    }
    case 'pcopylink': navigator.clipboard.writeText(state._print.url).then(() => toast('הקישור הועתק 📋')).catch(() => toast('לא הצלחתי להעתיק 😕')); break;
    case 'pdone': { const k = state._print.k; setCk(w, k, !ck(w, k)); closeOverlay(); rerender(); if (ck(w, k)) toast('סומן ✓'); checkReady(w, +k.split(':')[1]); break; }
    case 'pushon': enablePush(); break;
    case 'pushoff': disablePush(); break;
    case 'pushtest': pushApi({ action: 'test' }).then(r => toast(r.ok ? 'נשלחה התראת בדיקה 🔔' : 'לא הצלחתי לשלוח 😕')).catch(() => toast('לא הצלחתי לשלוח 😕')); break;
    case 'cancelupload': cancelUpload(); break;
    case 'syncnow': push().then(() => pull()).then(() => { rerender(); toast(sync.err ? 'לא הצלחתי לסנכרן 😕' : 'מסונכרן ✓'); }); break;
    case 'logout': if (await ask('להתנתק? המידע יישאר בטלפון הזה.', { ok: 'התנתקות' })) ID.logout().catch(() => {}).finally(() => { sync.user = null; sync.pulled = false; state.syncV = 0; saveLocal(); rerender(); toast('התנתקת'); }); break;
    case 'forgot': {
      const em = $('[data-auth] [name=email]').value.trim();
      if (!em) { $('#authErr').textContent = g('כתבי קודם את המייל 🙂', 'כתוב קודם את המייל 🙂'); break; }
      ID.requestPasswordRecovery(em).then(() => toast('שלחתי מייל לאיפוס סיסמה 📧')).catch(e => { $('#authErr').textContent = authError(e); });
      break;
    }
    case 'import': importBackup(); break;
    case 'wipe': if (await ask('למחוק את כל המידע מהטלפון? אי אפשר לבטל.', { ok: 'מחיקת הכל', danger: true })) { localStorage.removeItem(KEY); localStorage.removeItem('hk-lock'); location.reload(); } break;
  }
});
function findPeriod(w, id) { const [dow, lb] = id.split(':'); return w.days.find(d => d.dow === +dow).periods.find(p => p.label === lb); }

document.addEventListener('change', e => {
  if (e.target.dataset && e.target.dataset.mypal) { save(); rerender(); return; }
  if (e.target.id === 'bellfile' && e.target.files[0]) { readBellFile(e.target.files[0]); e.target.value = ''; return; }
  if (e.target.dataset && e.target.dataset.bell) { const [i, k] = e.target.dataset.bell.split('|').map(Number); const r = state._bellDraft || bellRows(); r[i][k] = e.target.value; state._bellDraft = r; return; }
  if (e.target.name === 'shot' && e.target.files[0]) { const n = $('#shotName'); if (n) n.textContent = '✓ ' + e.target.files[0].name; }
  const sel = e.target.dataset && e.target.dataset.pmsel;
  if (sel && state.pm) {
    if (sel === 'attach') { state.pm.attach = e.target.value; state.pm.file = null; rerender(); pmLoadAttach(pickWeek(), e.target.value).then(() => rerender()); return; }
    state.pm[sel] = e.target.value; state.pm.text = null; rerender(); return;
  }
  if (e.target.name === 'kind' && e.target.closest('form.autonew')) e.target.closest('form').dataset.kind = e.target.value;
  const i = e.target;
  if (i.dataset.ck) {
    const w = pickWeek();
    setCk(w, i.dataset.ck, i.checked);
    const row = i.closest('.chk'); row.classList.toggle('on', i.checked);
    if (i.checked) { if (navigator.vibrate) navigator.vibrate(8); row.classList.remove('pop'); void row.offsetWidth; row.classList.add('pop'); }
    const card = i.closest('.card, .sub');
    const all = card && [...card.querySelectorAll('input[type=checkbox]')].every(x => x.checked);
    if (i.checked && all) confetti(); else if (i.checked) miniBurst(row.querySelector('.box'));
    const pk = i.dataset.ck.match(/^p:(\d+):/);
    if (pk) checkReady(pickWeek(), +pk[1]);
    if (state.tab === 'prep') setTimeout(rerender, 450);
    return;
  }
  if (i.dataset.lcheck) {
    const [l, id] = i.dataset.lcheck.split('|'); const L = state.lists.find(x => x.id === l); const it = L.items.find(x => x.id === id);
    it.done = i.checked; save(); i.closest('.chk').classList.toggle('on', i.checked);
    if (i.checked) { if (L.items.every(x => x.done)) confetti(); else miniBurst(i.closest('.chk').querySelector('.box')); }
    return;
  }
  if (i.dataset.litem) { const [l, id] = i.dataset.litem.split('|'); const it = state.lists.find(x => x.id === l).items.find(x => x.id === id); it.text = i.value.trim() || it.text; save(); return; }
  if (i.dataset.ltitle) { const L = state.lists.find(x => x.id === i.dataset.ltitle); L.title = i.value.trim() || L.title; save(); return; }
  if (i.dataset.auto) { const a = autos().find(x => x.id === i.dataset.auto); const f = i.dataset.f; a[f] = f === 'mins' || f === 'day' ? +i.value : i.value; save(); toast('נשמר ✓', 1000); return; }
  if (i.dataset.prepitem) { const [dow, si, ii] = i.dataset.prepitem.split('|').map(Number); pickWeek().prep[dow][si].items[ii].text = i.value.trim(); save(); return; }
  if (i.dataset.todo) {
    const td = state.todos.find(x => x.id === i.dataset.todo);
    if (td) {
      td.done = i.checked; save(); if (i.checked && navigator.vibrate) navigator.vibrate(8);
      const c = i.closest('.chk'), r = i.closest('.tlrow');
      if (c) { c.classList.toggle('on', i.checked); if (i.checked) miniBurst(c.querySelector('.box')); }
      else if (r && i.checked) { r.classList.add('done'); miniBurst(r.querySelector('.tlchk')); setTimeout(rerender, 380); }
    }
    return;
  }
  if (i.dataset.lognote) { const w = pickWeek(), cur = getLog(w, i.dataset.lognote); if (cur) { cur.note = i.value; save(); toast('נשמר ✓', 1200); } return; }
  if (i.id === 'classSizeIn') { const v = Math.max(1, Math.min(60, +i.value || 0)); if (v) { state.prefs.classSize = v; save(); toast(`נשמר: ${v} תלמידים ✓`, 1500); } return; }
  if (i.id === 'nameIn') { state.name = i.value.trim(); save(); toast('נשמר ✓', 1200); }
  if (i.id === 'notifyTime') { state.prefs.notifyTime = i.value || '07:00'; save(); toast('נשמר – לא לשכוח לעדכן את הווידג׳ט 📲', 2400); }
});

document.addEventListener('input', e => {
  if (e.target.dataset && e.target.dataset.mypal) { state.prefs.myPal = { ...(state.prefs.myPal || {}), [e.target.dataset.mypal]: e.target.value }; applyPrefs(); clearTimeout(applyMyPal.t); applyMyPal.t = setTimeout(save, 400); return; }
  if (e.target.id !== 'fq') return;
  state.q = e.target.value;
  const pos = e.target.selectionStart;
  rerender();
  const n = $('#fq'); n.focus(); n.setSelectionRange(pos, pos);
});

document.addEventListener('submit', e => {
  const f = e.target;
  if (f.matches('[data-editor]')) { e.preventDefault(); saveEditor(f); return; }
  if (f.matches('[data-assign]')) { e.preventDefault(); saveAssign(f); return; }
  if (f.matches('[data-onboard]')) {
    e.preventDefault();
    state.name = f.name.value.trim(); if (f.cls.value.trim()) state.prefs.cls = f.cls.value.trim(); if (+f.size.value) state.prefs.classSize = +f.size.value;
    state.onboarded = true; save(); rerender(); toast('נשמר ✓'); confetti(); if (!state.guided) { state.guided = true; save(); setTimeout(() => guideSheet(0), 900); } return;
  }
  if (f.matches('[data-review]')) { e.preventDefault(); const r = state._review; saveGenericWeek(buildWeek(r.days, f.start.value, { title: f.title.value.trim(), number: r.number })); return; }
  if (f.matches('[data-manual]')) {
    e.preventDefault();
    let days;
    if (f.dataset.manual) {
      const last = sortedWeeks()[sortedWeeks().length - 1];
      days = last.days.map(d => ({ dow: d.dow, periods: d.periods.map(p => ({ ...JSON.parse(JSON.stringify(p)), sections: [], materials: [], homework: [], links: [], badges: [] })) }));
    } else days = [0, 1, 2, 3, 4, 5].map(dow => ({ dow, periods: [] }));
    saveGenericWeek(buildWeek(days, f.start.value, { title: f.title.value.trim() }));
    return;
  }
  if (f.matches('[data-noteform]')) { e.preventDefault(); saveNote(f); return; }
  if (f.matches('[data-ladd]')) { e.preventDefault(); const t = f.t.value.trim(); if (!t) return; state.lists.find(x => x.id === f.dataset.ladd).items.push({ id: uid(), text: t, done: false }); save(); rerender(); setTimeout(() => { const n = document.querySelector(`[data-ladd="${f.dataset.ladd}"] input`); if (n) n.focus(); }, 30); return; }
  if (f.matches('[data-lnew]')) { e.preventDefault(); const t = f.t.value.trim(); if (!t) return; const id = uid(); state.lists.push({ id, emoji: '✅', title: t, items: [] }); save(); rerender(); setTimeout(() => { const n = document.querySelector(`[data-ladd="${id}"] input`); if (n) n.focus(); }, 30); return; }
  if (f.matches('[data-onbstep]')) {
    e.preventDefault(); const st = state.onb;
    if (f.dataset.onbstep === '0') { st.name = f.name.value.trim(); st.step = 1; }
    else { if (f.home) { st.home = f.home.value.trim(); st.size = f.size.value; } if (f.more) { st.classes = f.more.value.split(/[,،\n]+/).map(x => x.trim()).filter(Boolean); st.subject = f.subject.value.trim(); } st.step = 3; }
    rerender(); window.scrollTo({ top: 0 }); return;
  }
  if (f.matches('[data-clsform]')) { e.preventDefault(); const c = state.classes.find(x => x.id === f.dataset.clsform); c.name = f.name.value.trim() || c.name; c.size = +f.size.value || 0; c.subject = f.subject.value.trim(); c.home = !c.subject; if (c.id === state.curClass) { state.prefs.cls = c.name; state.prefs.classSize = c.size || ''; } save(); classesSheet(); rerender(); toast('נשמר ✓'); return; }
  if (f.matches('[data-tplname]')) { e.preventDefault(); state.pmtpl.push({ id: uid(), name: f.n.value.trim() || 'תבנית', text: state._tplText }); save(); closeOverlay(); toast('נשמר בתבניות שלי ⭐'); return; }
  if (f.matches('[data-clsnew]')) { e.preventDefault(); syncCls(); state.classes.push({ id: 'c' + uid(), name: f.name.value.trim(), size: +f.size.value || 0, kids: [], home: false, subject: f.subject.value.trim() }); if (state.prefs.role === 'home') state.prefs.role = 'both'; save(); classesSheet(); rerender(); return; }
  if (f.matches('[data-friendadd]')) { e.preventDefault(); const c = f.code.value.trim(); if (!c) return; socApi('add', { code: c }).then(r => { if (r.pending) toast(`נשלחה בקשה ל${r.friend.name || 'חברה'} – כשהיא תאשר, תהיו חברות`, 4000); else { toast(`${r.friend.name || 'החברה'} נוספה ✓`); } f.code.value = ''; socLoad(true); }).catch(x => toast(x.code === 'no-such-code' ? 'לא מצאתי את הקוד – כדאי לבדוק שוב' : x.code === 'self' ? 'זה הקוד שלך 🙂' : 'לא הצלחתי להוסיף 😕')); return; }
  if (f.matches('[data-profile]')) { e.preventDefault(); socApi('profile', { name: f.name.value, school: f.school.value, subjects: f.subjects.value }).then(() => { toast('נשמר ✓'); socLoad(true); }); return; }
  if (f.matches('[data-ptnew]')) { e.preventDefault(); const t = f.t.value.trim(); if (!t) return; state.points.push({ name: t, pts: 0 }); save(); rerender(); return; }
  if (f.matches('[data-gnew]')) { e.preventDefault(); const id = uid(); state.grades.push({ id, title: f.title.value.trim(), kind: f.kind.value === 'אחר' ? (f.kindOther.value.trim() || 'אחר') : f.kind.value, max: +f.max.value || 100, date: isoDay(now()), scores: {} }); state.gOpen = id; save(); rerender(); return; }
  if (f.matches('[data-evnew]')) { e.preventDefault(); state.events.push({ text: f.text.value.trim(), date: f.date.value, icon: '⭐' }); save(); rerender(); toast('נוסף ללוח ✓'); return; }
  if (f.matches('[data-nakdan]')) {
    e.preventDefault(); const t = f.t.value.trim(); if (!t) return; state._nk = t;
    if (!sync.user) { toast('הנקדן עובד למחוברות לחשבון – הגדרות ← התחברות', 3500); return; }
    const btn = f.querySelector('.cta'); btn.disabled = true; btn.textContent = 'מנקדת…';
    (async () => {
      try { await ID.refreshSession(); } catch { /* fine */ }
      const r = await fetch('/api/nakdan', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t }) }).catch(() => null);
      const j = r ? await r.json().catch(() => ({})) : {};
      if (r && r.ok && j.text) { nakdanSheet(t, j.text); return; }
      btn.disabled = false; btn.innerHTML = `${ic('sparkle')} ניקוד`;
      toast(!r ? 'אין אינטרנט כרגע' : r.status === 401 ? 'צריך להתחבר לחשבון' : 'הנקדן לא זמין כרגע – אפשר לנסות שוב עוד מעט', 3200);
      if (j.detail) { const h = f.querySelector('.nkerr') || f.appendChild(Object.assign(document.createElement('p'), { className: 'hint nkerr' })); h.textContent = 'פרטים טכניים (לצלם ולשלוח): ' + j.detail; }
    })();
    return;
  }
  if (f.matches('[data-castform]')) {
    e.preventDefault(); const btn = f.querySelector('.cta'); btn.disabled = true; btn.textContent = 'מתחברת…';
    castConnect(f.code.value).then(() => castSheet()).catch(x => { btn.disabled = false; btn.innerHTML = `${ic('link')} התחברות`; toast(x.code === 'no-such-code' ? 'לא מצאתי את הקוד – כדאי לבדוק שוב (או לרענן את המסך במחשב)' : x.code === 'bad-code' ? 'הקוד הוא 5 תווים' : 'לא הצלחתי להתחבר 😕', 3500); });
    return;
  }
  if (f.matches('[data-castcanva]')) {
    e.preventDefault(); const u = canvaEmbed(f.u.value.trim());
    if (!u) { toast('זה לא נראה כמו קישור של קנבה (canva.com/design/…)', 3000); return; }
    const t = prompt('שם קצר למצגת (כדי למצוא אותה בפעם הבאה):', 'מצגת') || 'מצגת';
    state.canva = [{ u, t: t.slice(0, 30) }, ...(state.canva || []).filter(c => c.u !== u)].slice(0, 12); save();
    castSend('canva', u); toast('מוצג במסך הכיתה 📺', 1400); castSheet(); return;
  }
  if (f.matches('[data-ruleadd]')) { e.preventDefault(); const t = f.t.value.trim(), k = f.dataset.ruleadd; if (!t) return; ruleSet(k, [...toLines(clsRules()[k]), t]); setTimeout(() => { const n = $(`[data-ruleadd="${k}"] input`); if (n) n.focus(); }, 30); return; }
  if (f.matches('[data-ruleedit]')) { e.preventDefault(); const [k, i] = f.dataset.ruleedit.split(':'), t = f.t.value.trim(), L = toLines(clsRules()[k]); if (t) L[+i] = t; else L.splice(+i, 1); state._ruleEdit = null; ruleSet(k, L); return; }
  if (f.matches('[data-casttext]')) { e.preventDefault(); state.projText = f.t.value.trim(); save(); castSend('text', state.projText); toast('מוצג במסך הכיתה 📺', 1400); return; }
  if (f.matches('[data-report]')) {
    e.preventDefault();
    const txt = `דיווח מ־Classora · גרסה ${APP_V}\nמסך: ${state.tab} · ${innerWidth}×${innerHeight} · ${standalone() ? 'מסך הבית' : 'דפדפן'}\n${navigator.userAgent}\n\nמה קרה:\n${f.what.value.trim()}`;
    const shot = f.shot.files && f.shot.files[0];
    if (sync.user) {
      const btn = f.querySelector('.cta'); btn.disabled = true; btn.textContent = 'שולחת…';
      (async () => {
        const meta = txt.split('\n\nמה קרה:')[0];
        try { await repApi('send', { text: f.what.value.trim(), meta, shot: shot ? await shrinkImage(shot) : null }); closeOverlay(); toast('הדיווח נשלח ✓ תודה!', 2600); return; }
        catch (x) { if (x.code === 'too-many') { toast('נשלחו היום הרבה דיווחים – אפשר לנסות שוב מחר'); btn.disabled = false; return; } }
        btn.disabled = false; btn.textContent = 'שליחה';
        if (navigator.share) navigator.share({ text: txt }).then(() => closeOverlay()).catch(() => {}); else navigator.clipboard.writeText(txt).then(() => toast('לא הצלחתי לשלוח – הדיווח הועתק 📋'));
      })();
      return;
    }
    if (navigator.share) navigator.share(shot && navigator.canShare && navigator.canShare({ files: [shot] }) ? { text: txt, files: [shot] } : { text: txt }).then(() => closeOverlay()).catch(() => {});
    else navigator.clipboard.writeText(txt).then(() => toast('הדיווח הועתק – אפשר להדביק לי בצ׳אט 📋'));
    return;
  }
  if (f.matches('[data-formnew]')) { e.preventDefault(); const t = f.t.value.trim(); if (!t) return; const id = uid(); state.forms.push({ id, title: t, done: [] }); state.pm.opts.form = id; save(); rerender(); return; }
  if (f.matches('[data-autonew]')) { e.preventDefault(); autos().push({ id: uid(), kind: f.kind.value, on: true, text: f.text.value.trim(), day: +f.day.value, date: f.date.value, time: f.time.value || '16:00' }); save(); rerender(); toast('התזכורת נוספה 🔔'); return; }
  if (f.matches('[data-prepnew]')) { e.preventDefault(); const t = f.t.value.trim(); if (!t) return; const dow = +f.dataset.prepnew; const w = pickWeek(); (w.prep[dow] = w.prep[dow] || []).push({ title: t, icon: '', items: [] }); save(); rerender(); return; }
  if (f.matches('[data-auth]')) {
    e.preventDefault();
    const mode = e.submitter && e.submitter.value === 'signup' ? 'signup' : 'login';
    const em = f.email.value.trim(), pw = f.password.value, err = $('#authErr');
    err.textContent = ''; f.classList.add('busy');
    (mode === 'signup' ? ID.signup(em, pw, { full_name: state.name }) : ID.login(em, pw))
      .then(async u => {
        if (mode === 'signup' && !u.confirmedAt) { err.textContent = ''; toast('שלחתי לך מייל אישור 📧 לוחצים על הקישור – ואת בפנים', 5000); f.classList.remove('busy'); return; }
        sync.user = u; repMe(); toast('התחברת 💜 מסנכרנת…'); await pull(true); rerender();
      })
      .catch(x => { err.textContent = authError(x); f.classList.remove('busy'); });
    return;
  }
  if (f.matches('[data-newpass]')) {
    e.preventDefault();
    ID.updateUser({ password: f.password.value }).then(async () => { closeOverlay(); toast('הסיסמה עודכנה 💜'); sync.user = await ID.getUser(); await pull(true); rerender(); })
      .catch(x => toast(authError(x)));
    return;
  }
  if (f.matches('[data-addprep]')) {
    e.preventDefault();
    const text = f.t.value.trim(); if (!text) return;
    const [dow, si] = f.dataset.addprep.split('|').map(Number);
    pickWeek().prep[dow][si].items.push({ text }); save(); rerender();
    setTimeout(() => { const n = document.querySelector(`[data-addprep="${dow}|${si}"] input`); if (n) n.focus(); }, 30);
    return;
  }
  if (!f.matches('[data-addtodo]')) return;
  e.preventDefault();
  const text = f.t.value.trim();
  if (!text) return;
  const date = f.d && f.d.value ? f.d.value : null, time = f.tm && f.tm.value ? f.tm.value : null;
  const t = { id: uid(), text, date, time, done: false }; if (f.pop && !f.pop.checked) t.pop = false;
  state.todos.push(t); state._addTodo = false; state._todoWhen = null;
  save(); rerender();
  toast(todoWhen(t) ? `נוסף 📌 ${todoLabel(t)}${time && !wpush.sub && wpush.supported ? ' · כדאי להפעיל התראות' : ''}` : 'נוסף 📌', 2200);
});

$('#upfile').addEventListener('change', e => {
  const list = [...e.target.files]; e.target.value = '';
  if (list.length) handleUploads(list).catch(err => { console.error(err); toast('לא הצלחתי לשמור את הקובץ 😕'); });
});

$('#file').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (await tryImportWeek(f)) return;
  loader(true, 0, 'פותחת את הקובץ');
  try {
    const isPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
    let wk = null;
    if (isPdf) {
      try { wk = await parsePlanPdf(pdfjsLib, new Uint8Array(await f.arrayBuffer()), (i, n) => loader(true, i / n, `עמוד ${i} מתוך ${n}`)); } catch (e2) { console.warn(e2); wk = null; f._err = String(e2 && (e2.name || e2.message) || e2); }
    }
    const nn = wk ? wk.days.reduce((a, d) => a + d.periods.length, 0) : 0;
    if (!nn) {
      loader(true, .7, 'מחפשת ימים ושיעורים…');
      const res = await readAnyPlan(f, pdfjsLib).catch(x => ({ days: [], err: String(x && x.message || x) }));
      if (!res.days.reduce((a, d) => a + d.periods.length, 0)) res.diag = await fileDiag(f, isPdf);
      loader(true, 1, 'כמעט מוכן ✨'); await new Promise(r => setTimeout(r, 350)); loader(false);
      reviewSheet(res);
      return;
    }
    loader(true, 1, 'מסדרת את השבוע ✨'); await new Promise(r => setTimeout(r, 450)); loader(false);
    const n = nn;
    const empty = wk.days.filter(d => !d.periods.length).map(d => d.name);
    tagClasses(wk); if (state.prefs.bell && !state.prefs.bellOff) applyBell(wk);
    state.weeks[wk.id] = wk; state.activeId = wk.id; state.viewWeekId = null; save();
    go('now');
    importSummary(wk, n, empty);
    confetti();
  } catch (err) {
    console.error(err); loader(false);
    reviewSheet({ days: [], diag: await fileDiag(f, /\.pdf$/i.test(f.name) || f.type === 'application/pdf').catch(() => ({ size: f.size, err: String(err) })) });
  }
});

// swipe between days – the lessons follow the finger and spring back
let sx = null, sy = null, sdx = 0, swiping = false;
document.addEventListener('change', e => {
  const f = e.target.closest('form[data-editor]');
  if (f && e.target.name === 'label') { const [a, b] = bellFor(e.target.value); if (a) { f.start.value = a; f.end.value = b; } }
});
// long press on a name removes one crown (iPhone has no contextmenu, so time the touch ourselves)
let kingHeld = false, kingTimer = 0;
function unKing(n) { const k = weekKey(); if (state.kings[n] && state.kings[n][k]) { state.kings[n][k]--; save(); rerender(); toast(`כתר אחד של ${n} בוטל`); if (navigator.vibrate) navigator.vibrate(15); } else toast(`ל${n} אין כתרים השבוע`); }
document.addEventListener('touchstart', e => { const b = e.target.closest('[data-king]'); if (!b) return; kingHeld = false; clearTimeout(kingTimer); kingTimer = setTimeout(() => { kingHeld = true; unKing(b.dataset.king); }, 550); }, { passive: true });
['touchend', 'touchmove', 'touchcancel'].forEach(ev => document.addEventListener(ev, () => clearTimeout(kingTimer), { passive: true }));
document.addEventListener('toggle', e => { if (e.target.classList && e.target.classList.contains('pmfold')) state.pmOptsOpen = e.target.open; }, true);
document.addEventListener('contextmenu', e => { if (e.target.closest('[data-king]')) { e.preventDefault(); if (!('ontouchstart' in window)) unKing(e.target.closest('[data-king]').dataset.king); } });
document.addEventListener('touchstart', e => { if (e.target.closest('[data-swipe]')) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; sdx = 0; swiping = false; } }, { passive: true });
document.addEventListener('touchmove', e => {
  if (sx == null) return;
  const dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy;
  if (!swiping && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) swiping = true;
  if (!swiping) return;
  sdx = dx;
  const el = $('#view .lessons'); if (el) { el.style.transition = 'none'; el.style.transform = `translateX(${dx * 0.45}px) rotate(${dx * 0.004}deg)`; el.style.opacity = String(1 - Math.min(Math.abs(dx) / 600, 0.35)); }
}, { passive: true });
document.addEventListener('touchend', () => {
  if (sx == null) return;
  sx = null;
  const el = $('#view .lessons');
  const back = () => { if (el) { el.style.transition = 'transform .45s var(--spring), opacity .3s'; el.style.transform = ''; el.style.opacity = ''; } };
  if (!swiping || Math.abs(sdx) < 70) { back(); return; }
  const w = pickWeek(), sel = currentSelDay(w);
  const i = w.days.findIndex(d => d.dow === sel), j = sdx > 0 ? i + 1 : i - 1;
  if (!w.days[j]) {
    // past the last (or before the first) day: move to the next / previous week
    const ws = sortedWeeks(), nw = ws[ws.indexOf(w) + (sdx > 0 ? 1 : -1)];
    if (!nw) { back(); toast(sdx > 0 ? 'זה השבוע האחרון שהועלה' : 'זה השבוע הראשון'); return; }
    if (navigator.vibrate) navigator.vibrate(10);
    state.viewWeekId = nw === realWeek() ? null : nw.id; state.dayDow = (sdx > 0 ? nw.days[0] : nw.days[nw.days.length - 1]).dow; state.open = {};
    rerender(); toast(nw.number ? `שבוע ${nw.number}` : 'שבוע ' + (nw.range || ''));
    const nl2 = $('#view .lessons'); if (nl2) { nl2.classList.remove('slide-l', 'slide-r'); void nl2.offsetWidth; nl2.classList.add(sdx > 0 ? 'slide-l' : 'slide-r'); }
    return;
  }
  if (navigator.vibrate) navigator.vibrate(6);
  state.dayDow = w.days[j].dow; rerender();
  const nl = $('#view .lessons');
  if (nl) { nl.classList.remove('slide-l', 'slide-r'); void nl.offsetWidth; nl.classList.add(sdx > 0 ? 'slide-l' : 'slide-r'); }
}, { passive: true });

// ================================================================ iPhone widget + notifications (Scriptable)
function widgetData(w) {
  const sec = (d, re) => ((w.prep[d.dow] || []).find(s => re.test(s.title)) || { items: [] }).items.map(i => i.text);
  return {
    kita: 2, title: w.number ? 'שבוע ' + w.number : w.title, year: w.year, name: state.name,
    notify: state.prefs.notify ? state.prefs.notifyTime : null,
    bdays: state.kids.filter(k => k.bd).map(k => ({ n: k.name, d: k.bd })),
    days: w.days.map(d => ({
      name: d.name, date: d.date, dow: d.dow,
      print: sec(d, /ערב|הדפסה/), bring: sec(d, /להכין|להביא/),
      periods: d.periods.filter(p => p.start).map(p => {
        const L = look(p);
        return { label: p.label, start: p.start, end: p.end, title: p.title, subj: L.n, c: L.c, need: (p.materials[0] || {}).text || '' };
      }),
    })),
  };
}
async function sendToWidget(w) {
  try { await navigator.clipboard.writeText(JSON.stringify(widgetData(w))); } catch { toast('לא הצלחתי להעתיק 😕'); return; }
  toast('מעבירה לווידג׳ט… 📲');
  setTimeout(() => { location.href = 'scriptable:///run/' + encodeURIComponent('הכיתה שלי') + '?update=1'; }, 400);
}
async function copyWidgetCode() {
  try { await navigator.clipboard.writeText(await (await fetch('widget/kita-widget.js')).text()); toast('הקוד הועתק – עכשיו מדביקים ב־Scriptable 📋'); }
  catch { toast('לא הצלחתי להעתיק 😕'); }
}

// ================================================================ toys
let toastT;
// system messages speak in words: emoji are stripped here (✓ is a glyph, it stays)
const noEmoji = m => String(m).replace(/(?![✓✔])[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/\s{2,}/g, ' ').replace(/\s+([.,!?…])/g, '$1').trim();
function toast(msg, ms = 2800, action) {
  msg = noEmoji(msg); if (state.prefs.male) for (const [f, m] of MALE_FRIENDS) msg = msg.split(f).join(m);
  const t = $('#toast'); t.innerHTML = esc(msg) + (action ? ` <button class="tact" data-act="undo">${esc(action)}</button>` : ''); t.classList.toggle('hasact', !!action); t.classList.add('show');
  if (!action) state._undo = null;
  clearTimeout(toastT); if (ms) toastT = setTimeout(() => t.classList.remove('show'), ms);
}
const COLORS_FUN = ['#A67AF3', '#F6D38A', '#F6B7CF', '#9DD6F9', '#B8D88E', '#F6C28B'];
const COLORS_LUXE = ['#C9A86A', '#E8D5A8', '#B8935A', '#F4EBDD', '#A894D0', '#DCC59A'];
const palette = () => document.documentElement.dataset.skin === 'colorful' ? COLORS_FUN : COLORS_LUXE;
function confetti() {
  const box = $('#confetti');
  for (let i = 0; i < 60; i++) {
    const s = document.createElement('i');
    s.style.left = Math.random() * 100 + 'vw';
    s.style.background = palette()[i % 6];
    s.style.setProperty('--dx', (Math.random() * 180 - 90) + 'px');
    s.style.setProperty('--r', (Math.random() * 720 - 360) + 'deg');
    s.style.animationDelay = Math.random() * 0.25 + 's';
    s.style.animationDuration = 1.4 + Math.random() * 0.9 + 's';
    if (i % 3 === 0) s.style.borderRadius = '50%';
    box.appendChild(s);
    setTimeout(() => s.remove(), 2700);
  }
}
function miniBurst(el) {
  if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = el.getBoundingClientRect(), box = $('#confetti');
  for (let i = 0; i < 10; i++) {
    const s = document.createElement('b'), a = (i / 10) * Math.PI * 2;
    s.style.left = r.left + r.width / 2 + 'px'; s.style.top = r.top + r.height / 2 + 'px';
    s.style.background = palette()[i % 6];
    s.style.setProperty('--x', Math.cos(a) * 34 + 'px'); s.style.setProperty('--y', Math.sin(a) * 34 + 'px');
    box.appendChild(s); setTimeout(() => s.remove(), 700);
  }
}

// keep "now" fresh
setInterval(() => { if (state.tab === 'now' && !document.hidden && !document.activeElement.matches('input, textarea') && !$('#overlay.show')) rerender(); }, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (sync.pending) push(); return; }
  if (wantAwake || T.running) wakeOn();
  autoOffline();
  if (sync.user) pull().then(() => { if (!$('#overlay.show') && !document.activeElement.matches('input, textarea')) rerender(); });
  else if (!$('#overlay.show')) rerender();
});
addEventListener('resize', moveTabInd);

applyPrefs();
{ const mb = $('.minibar .mb-logo'); if (mb) mb.outerHTML = logo('mlogo'); }
// updates: check whenever the app comes back to the screen, and switch to the new version by itself
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadSW = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  let swap = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadSW || swap) return; swap = true;
    const go = () => location.reload();
    if (!$('#overlay.show')) go(); else document.addEventListener('visibilitychange', () => { if (document.hidden) go(); }, { once: true });
  });
}
if (!appLocked) ensureClasses();
if (appLocked) showLock();
{ const g = new URLSearchParams(location.search).get('go'); if (g && VIEWS[g]) state.tab = g; }
if (!appLocked && bellSync()) saveLocal(); // weeks uploaded before the bell schedule was set catch up
setTimeout(() => { const l = +localStorage.getItem('hk-snap') || 0; if (!appLocked && Date.now() - l > 20 * 3600e3) dailySnap(); }, 5000);
render(true);
if (!appLocked) { initAuth(); welcome(); setTimeout(autoOffline, 8000); }

// ---- swipe a reminder (or a note that needs handling) sideways to mark it done
const sw = { el: null, x: 0, y: 0, dx: 0, on: false };
document.addEventListener('touchstart', e => {
  const el = e.target.closest('[data-sw]'); sw.el = null;
  if (!el || e.target.closest('input, textarea, select, .iconbtn')) return;
  Object.assign(sw, { el, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, on: false });
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!sw.el) return;
  const dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
  if (!sw.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw.el = null; return; }
    if (Math.abs(dx) > 14) { sw.on = true; sw.el.classList.add('swiping'); }
  }
  if (sw.on) { sw.dx = dx; sw.el.style.transform = `translateX(${dx}px)`; sw.el.style.setProperty('--sw', Math.min(1, Math.abs(dx) / 90).toFixed(2)); }
}, { passive: true });
document.addEventListener('touchend', () => {
  const el = sw.el; sw.el = null; if (!el || !sw.on) return;
  el.classList.remove('swiping');
  if (Math.abs(sw.dx) > 90) {
    el.style.transform = `translateX(${sw.dx > 0 ? 110 : -110}%)`; el.classList.add('gone');
    const [type, id] = el.dataset.sw.split(':');
    setTimeout(() => {
      if (type === 'todo') { const td = state.todos.find(x => x.id === id); if (td) withUndo(['todos'], 'סומן שבוצע ✓', () => { td.done = true; }); }
      if (type === 'note') { const n = state.cnotes.find(x => x.id === id); if (n) withUndo(['cnotes'], 'סומן שטופל ✓', () => { n.done = true; }); }
    }, 200);
  } else { el.style.transform = ''; el.style.removeProperty('--sw'); }
});

// ---- one search for everything: children, lessons, files, notes, reminders
function searchSheet() {
  openOverlay(`<div class="ov sheet srch">
    <button type="button" class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('search')}<h2>חיפוש</h2></div>
    <label class="search"><span>${ic('search')}</span><input id="gsq" type="search" enterkeyhint="search" placeholder="ילד, שיעור, קובץ, הערה…" autocomplete="off"></label>
    <div id="gsr"></div></div>`);
  searchRun('');
  setTimeout(() => { const i = $('#gsq'); if (i) i.focus(); }, 60);
}
function searchRun(q) {
  const box = $('#gsr'); if (!box) return;
  q = q.trim();
  if (q.length < 2) { box.innerHTML = `<p class="hint gs-hint">מקלידים לפחות שתי אותיות – ומוצאים ילד, שיעור, מצגת, דף עבודה, הערה ביומן או תזכורת.</p>`; return; }
  const lo = q.toLowerCase(), m = x => String(x || '').toLowerCase().includes(lo);
  const mark = x => esc(x).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), y => `<mark>${y}</mark>`);
  const wkName = w => w.number ? `שבוע ${w.number}` : (w.title || '');
  const G = [];
  const kids = state.kids.filter(k => m(k.name)).slice(0, 6);
  if (kids.length) G.push(['users', 'ילדים', kids.map(k => `<button class="gsrow" data-kid="${esc(k.name)}"><span class="grow"><b>${mark(k.name)}</b></span>${ic('chevL', 'chev')}</button>`)]);
  const lessons = [], files = new Map();
  for (const w of sortedWeeks().reverse()) for (const d of w.days) for (const p of d.periods) {
    if (lessons.length < 8 && (m(p.title) || p.sections.some(x => m(x.text)) || p.materials.some(x => m(x.text))))
      lessons.push(`<button class="gsrow" data-gowk="${w.id}" data-goto="${d.dow}|${esc(p.label)}"><span class="grow"><b>${mark(p.title)}</b><small>${esc(wkName(w))} · יום ${esc(d.name)}${p.start ? ' · ' + esc(p.start) : ''}</small></span>${ic('chevL', 'chev')}</button>`);
    for (const l of p.links) if (l.url && m(l.text) && !files.has(l.url) && files.size < 8)
      files.set(l.url, `<a class="gsrow" href="${esc(l.url)}" target="_blank" rel="noopener"><span class="tri">${fileBadge(fileKind(l))}</span><span class="grow"><b>${mark(l.text)}</b><small>${esc(wkName(w))} · ${esc(p.title)}</small></span>${ic('chevL', 'chev')}</a>`);
  }
  if (lessons.length) G.push(['book', 'שיעורים', lessons]);
  if (files.size) G.push(['folder', 'קבצים', [...files.values()]]);
  const notes = state.cnotes.filter(n => m(n.text) || n.kids.some(m)).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 6);
  if (notes.length) G.push(['pencil', 'ביומן', notes.map(n => `<button class="gsrow" data-go="journal"><span class="grow"><b>${mark(n.kids.join(', ') || (TAGS[n.tag] || TAGS.note)[1])}</b>${n.text ? `<small>${mark(n.text)}</small>` : ''}</span>${ic('chevL', 'chev')}</button>`)]);
  const todos = state.todos.filter(t => m(t.text)).slice(0, 6);
  if (todos.length) G.push(['pin', 'תזכורות', todos.map(t => `<button class="gsrow" data-go="todos"><span class="grow"><b class="${t.done ? 'dim' : ''}">${mark(t.text)}</b></span>${ic('chevL', 'chev')}</button>`)]);
  box.innerHTML = G.length ? G.map(([i, t, rows]) => `<div class="gsg"><div class="gsh">${ic(i)} ${t}</div>${rows.join('')}</div>`).join('')
    : `<p class="hint gs-hint">לא מצאתי "${esc(q)}". אולי בכתיב אחר?</p>`;
}
document.addEventListener('input', e => { if (e.target.id === 'gsq') searchRun(e.target.value); });

// ---- pull a sheet down to close it (from its top, or anywhere once its content is scrolled to the top)
const dr = { ov: null, y0: 0, t0: 0, dy: 0, on: false, top: 0 };
document.addEventListener('touchstart', e => {
  const ov = e.target.closest('#overlay.show .ov'); dr.ov = null;
  if (!ov || e.target.closest('input, textarea, select, [data-sw]')) return;
  Object.assign(dr, { ov, y0: e.touches[0].clientY, x0: e.touches[0].clientX, t0: performance.now(), dy: 0, on: false, top: ov.scrollTop });
}, { passive: true });
document.addEventListener('touchmove', e => {
  const ov = dr.ov; if (!ov) return;
  const dy = e.touches[0].clientY - dr.y0, dx = e.touches[0].clientX - dr.x0;
  if (!dr.on) {
    if (dy < 6 || ov.scrollTop > 0 || dr.top > 0 || Math.abs(dx) > dy) { if (Math.abs(dy) > 6 || Math.abs(dx) > 6) dr.ov = null; return; }
    dr.on = true; ov.style.transition = 'none';
  }
  e.preventDefault();
  dr.dy = Math.max(0, dy);
  ov.style.transform = `translate(-50%, ${dr.dy}px)`;
  const bg = $('#overlay .ovbg'); if (bg) bg.style.opacity = String(Math.max(0, 1 - dr.dy / (ov.offsetHeight * .9)));
}, { passive: false });
document.addEventListener('touchend', () => {
  const ov = dr.ov; dr.ov = null; if (!ov || !dr.on) return;
  const v = dr.dy / Math.max(1, performance.now() - dr.t0), bg = $('#overlay .ovbg');
  ov.style.transition = '';
  if (dr.dy > Math.min(140, ov.offsetHeight * .3) || (v > .5 && dr.dy > 40)) {
    ov.style.transition = 'transform .25s cubic-bezier(.4, 0, 1, 1)'; ov.style.transform = 'translate(-50%, 105%)';
    if (bg) { bg.style.transition = 'opacity .25s'; bg.style.opacity = '0'; }
    setTimeout(() => { closeOverlay(); ov.style.transition = ''; ov.style.transform = ''; if (bg) { bg.style.transition = ''; bg.style.opacity = ''; } }, 240);
  } else {
    ov.style.transform = ''; if (bg) bg.style.opacity = '';
  }
});

// all the pictures are decoded once at start, so a screen switch never waits for one
(function preloadPictures() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const list = (dark ? [...ILLF, ...Object.keys(SLOT_FB)].map(n => `img/ill/dark/${n}.webp`)
    : [...ILLF].map(n => `img/ill/${n}.jpg`).concat(Object.keys(SLOT_FB).map(k => `img/ill/${k}.${SLOT_EXT[k] || 'jpg'}`))).concat(['img/logo.png']);
  const go = () => list.forEach(src => { const i = new Image(); i.src = src; if (i.decode) i.decode().catch(() => {}); });
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 2500 }); else setTimeout(go, 800);
})();

// ================================================================ SEATING: the room as the teacher built it – desks anywhere on a grid (rows, ח, ח inside ח, groups…),
// tap two desks to swap, a new arrangement that keeps "in front" and "not next to"
function seatKey(r, c) { return `${r}-${c}`; }
function seatsOf() {
  const id = state.curClass || 'main';
  state.seats = state.seats || {};
  let S = state.seats[id];
  if (!S) S = state.seats[id] = { gw: 11, gh: 8, desks: SEAT_PRESETS.u[1](11, 8), map: {}, front: [], apart: [], layout: 'u' };
  if (!S.desks) { // older rows/cols layout -> desks on a grid, pairs kept apart by an empty column
    const gw = S.pair ? S.cols + Math.floor((S.cols - 1) / 2) : S.cols, desks = [], map = {};
    for (let r = 0; r < S.rows; r++) for (let c = 0; c < S.cols; c++) { const cc = S.pair ? c + Math.floor(c / 2) : c, k = seatKey(r * 2 + 1, cc); desks.push(k); const n = S.map[seatKey(r, c)]; if (n) map[k] = n; }
    Object.assign(S, { gw: Math.max(gw, 4), gh: S.rows * 2 + 1, desks, map, layout: 'rows' }); delete S.rows; delete S.cols; delete S.pair;
  }
  return S;
}
const seatNear = (a, b) => { const [r1, c1] = a.split('-').map(Number), [r2, c2] = b.split('-').map(Number); return Math.abs(r1 - r2) + Math.abs(c1 - c2) === 1; };
// nearest the board first (column 0 is on the right, the grid runs right-to-left)
function seatOrder(S) {
  const B = S.board || 'top', d = k => { const [r, c] = k.split('-').map(Number); return B === 'bottom' ? [S.gh - 1 - r, c] : B === 'right' ? [c, r] : B === 'left' ? [S.gw - 1 - c, r] : [r, c]; };
  return S.desks.slice().sort((a, b) => { const [x1, y1] = d(a), [x2, y2] = d(b); return x1 - x2 || y1 - y2; });
}
function seatShuffle(S) {
  const names = state.kids.map(k => k.name), seats = seatOrder(S);
  const front = S.front.filter(n => names.includes(n)), rest = names.filter(n => !front.includes(n));
  const shuf = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // the front kids get the desks nearest the board; everyone else spreads over the rest of the room
  const frontSeats = seats.slice(0, front.length), restSeats = seats.slice(front.length);
  let best = null, bestBad = 1e9;
  for (let t = 0; t < 500 && bestBad; t++) {
    const map = {}; const f = shuf(front), r = shuf(rest), rs = shuf(restSeats);
    f.forEach((n, i) => { if (frontSeats[i]) map[frontSeats[i]] = n; }); r.forEach((n, i) => { if (rs[i]) map[rs[i]] = n; });
    const where = {}; for (const [k, n] of Object.entries(map)) where[n] = k;
    let bad = 0; for (const [a, b] of S.apart) if (where[a] && where[b] && seatNear(where[a], where[b])) bad++;
    if (bad < bestBad) { bestBad = bad; best = map; }
  }
  return { map: best || {}, bad: bestBad };
}
function viewSeats() {
  const S = seatsOf(), edit = !!state._seatEdit;
  const names = state.kids.map(k => k.name), desks = new Set(S.desks);
  const placed = new Set(Object.values(S.map)), free = names.filter(n => !placed.has(n));
  const sel = state._seatSel || null;
  let h = top('מקומות ישיבה', edit ? 'לוחצים על משבצת כדי להוסיף או להוריד שולחן' : 'לוחצים על שני שולחנות כדי להחליף ביניהם', 'users', { back: 'cls' });
  if (!names.length) return h + `<div class="card">${estate('e-kids', 'צריך קודם רשימת ילדים', 'מוסיפים את הילדים – ואז מסדרים אותם בכיתה.')}<button class="cta" data-go="kids">${ic('plus')} הוספת הילדים</button></div>`;
  h += `<div class="seg seatmode"><button class="${edit ? '' : 'on'}" data-seatmode="sit">${ic('users')}הושבה</button><button class="${edit ? 'on' : ''}" data-seatmode="edit">${ic('grid')}עריכת המבנה</button></div>`;
  if (edit) {
    const step = (k, v, min, max, l) => `<div class="setrow"><span>${l}</span><span class="stepper"><button data-seatdim="${k}|-1" ${v <= min ? 'disabled' : ''} aria-label="פחות">${MINUS}</button><b>${v}</b><button data-seatdim="${k}|1" ${v >= max ? 'disabled' : ''} aria-label="עוד">${ic('plus')}</button></span></div>`;
    h += `<div class="card setcard"><p class="pmlbl">מתחילים מתבנית ומתאימים לכיתה</p>
      <div class="fchips wrap">${Object.entries(SEAT_PRESETS).map(([k, [l]]) => `<button class="fc ${S.layout === k ? 'on' : ''}" data-seatpreset="${k}">${l}</button>`).join('')}</div>
      <p class="pmlbl">איפה הלוח?</p><div class="seg boardside">${BOARD_SIDES.map(([k, l]) => `<button class="${(S.board || 'top') === k ? 'on' : ''}" data-seatboard="${k}">${l}</button>`).join('')}</div>
      ${step('gw', S.gw, 4, 16, 'רוחב החדר (משבצות)')}${step('gh', S.gh, 3, 14, 'עומק החדר (משבצות)')}
      <p class="hint">${S.desks.length} שולחנות · ${names.length} ילדים${S.desks.length < names.length ? ` – חסרים ${names.length - S.desks.length} שולחנות` : ''}</p>
      <p class="hint">גוררים שולחן למקום אחר – או לוחצים עליו ואז על המקום החדש. לחיצה על משבצת ריקה מוסיפה שולחן.</p></div>`;
  }
  const cell = (r, c) => {
    const k = seatKey(r, c), isDesk = desks.has(k), n = S.map[k];
    if (edit) return `<button class="seat ${isDesk ? 'desk' : 'cellx'} ${n ? 'full' : ''} ${state._deskSel === k ? 'sel' : ''}" data-seatcell="${k}" aria-label="${isDesk ? 'שולחן – לחיצה כדי להזיז' : 'משבצת ריקה'}">${isDesk ? (n ? `<b>${esc(n.split(' ')[0])}</b>` : '') : ''}</button>`;
    if (!isDesk) return '<span class="seat gap"></span>';
    return `<button class="seat ${n ? 'full' : ''} ${sel === k ? 'sel' : ''}" data-seat="${k}" ${n ? `aria-label="${esc(n)}"` : ''}>${n ? `<b style="font-size:${Math.min(12.5, Math.max(7, 262 / S.gw / Math.max(3, n.split(" ")[0].length) / .66)).toFixed(1)}px">${esc(n.split(' ')[0])}</b>${n.split(' ')[1] && S.gw <= 8 ? `<small>${esc(n.split(' ').slice(1).join(' '))}</small>` : ''}${S.front.includes(n) ? '<i class="sfront"></i>' : ''}` : '<span class="plus">+</span>'}</button>`;
  };
  // "my view": the teacher stands at the board facing the class – the whole room turned around, the board at the bottom, near her.
  // Only the picture turns; who sits where stays the same.
  const tv = state.prefs.seatView === 'teacher';
  const rows = Array.from({ length: S.gh }, (_, r) => tv ? S.gh - 1 - r : r), colsI = Array.from({ length: S.gw }, (_, c) => tv ? S.gw - 1 - c : c);
  h += `<div class="seg seatview"><button class="${tv ? '' : 'on'}" data-seatview="class">מבט מהכיתה · הלוח רחוק</button><button class="${tv ? 'on' : ''}" data-seatview="teacher">המבט שלי · ליד הלוח</button></div>`;
  h += `<div class="card seatroom ${edit ? 'editing' : ''} ${tv ? 'tview' : ''}">${boardWrap(seatShown(S), `<div class="board">הלוח${tv ? ' · כאן אני' : ''}</div>`, `<div class="seatwrap"><div class="seatgrid" style="--cols:${S.gw}">${rows.map(r => colsI.map(c => cell(r, c)).join('')).join('')}</div></div>`)}
    ${edit ? `<div class="flipbar"><p class="pmlbl">להזיז את כל השולחנות לצד השני של החדר</p><div class="seg"><button data-seatflip="v">למעלה ↔ למטה</button><button data-seatflip="h">ימין ↔ שמאל</button></div></div>` : ''}
    ${!edit && sel ? `<p class="hint seathint">${S.map[sel] ? `נבחר/ה: <b>${esc(S.map[sel])}</b> – לוחצים על שולחן אחר להחלפה, או ` : 'שולחן ריק – בוחרים ילד/ה מהרשימה למטה, או '}<button class="linkbtn" data-act="seatclear1">${S.map[sel] ? 'פינוי השולחן' : 'ביטול'}</button></p>` : ''}
    ${!edit && free.length ? `<div class="seatfree"><p class="pmlbl">עוד לא יושבים (${free.length})${sel && !S.map[sel] ? ' – לוחצים על שם כדי להושיב' : ''}</p><div class="fchips wrap">${free.map(n => `<button class="fc" data-seatkid="${esc(n)}">${esc(n)}</button>`).join('')}</div></div>` : ''}
    ${edit && state._deskSel ? `<div class="btnrow"><button class="cta soft" data-act="deskdel">${ic('trash')} הסרת השולחן${S.map[state._deskSel] ? ` (${esc(S.map[state._deskSel].split(' ')[0])} יחזור לרשימה)` : ''}</button><button class="cta soft" data-act="deskunsel">${ic('x')} ביטול</button></div>` : ''}
    ${edit ? `<button class="cta" data-seatmode="sit">${ic('check')} סיום עריכה</button>` : ''}
  </div>`;
  if (edit) return h;
  h += `<div class="btnrow seatbtns"><button class="cta" data-act="seatshuffle">${ic('dice')} סידור חדש</button><button class="cta soft" data-act="seatcast">${ic('screen')} למסך הכיתה</button></div>
  <div class="btnrow seatbtns"><button class="cta soft" data-act="seatprint">${ic('printer')} הדפסה</button><button class="cta soft" data-act="seatwipe">${ic('trash')} פינוי כל השולחנות</button></div>
  <div class="card">${cardHead('flag', 'כללים לסידור החדש')}
    <p class="pmlbl">יושבים מקדימה (קרוב ללוח)</p>
    <div class="fchips wrap">${names.map(n => `<button class="fc ${S.front.includes(n) ? 'on' : ''}" data-seatfront="${esc(n)}">${esc(n)}</button>`).join('')}</div>
    <p class="pmlbl">לא לשבת ליד</p>
    ${S.apart.length ? `<div class="apartlist">${S.apart.map(([a, b], i) => `<span class="apart">${esc(a)} ↔ ${esc(b)}<button class="iconbtn" data-seatapartdel="${i}" aria-label="הסרה">${ic('x')}</button></span>`).join('')}</div>` : ''}
    <div class="apartadd"><select id="apA"><option value="">בוחרים…</option>${names.map(n => `<option>${esc(n)}</option>`).join('')}</select><span>↔</span><select id="apB"><option value="">בוחרים…</option>${names.map(n => `<option>${esc(n)}</option>`).join('')}</select><button class="iconbtn" data-act="seatapart" aria-label="הוספה">${ic('plus')}</button></div>
    <p class="hint">"סידור חדש" מגריל מקומות ושומר על הכללים ("ליד" = שולחן צמוד). אפשר תמיד לתקן ידנית בלחיצה על שני שולחנות.</p>
  </div>`;
  return h;
}
// the same room for print, the classroom screen and the substitute page
const seatsPlain = S => ({ gw: S.gw, gh: S.gh, desks: S.desks, map: S.map, board: S.board || 'top' });
function seatsHtmlFor(S, tv) {
  const desks = new Set(S.desks); let cells = '';
  for (let r0 = 0; r0 < S.gh; r0++) for (let c0 = 0; c0 < S.gw; c0++) { const r = tv ? S.gh - 1 - r0 : r0, c = tv ? S.gw - 1 - c0 : c0; const k = seatKey(r, c), n = S.map[k]; cells += desks.has(k) ? `<div class="ps ${n ? '' : 'e'}">${n ? esc(n) : ''}</div>` : '<div class="ps g"></div>'; }
  return `<div class="pseats" style="--cols:${S.gw}">${boardWrap(tv ? seatShown(S, true) : S, '<div class="pboard">הלוח</div>', `<div class="pgrid">${cells}</div>`)}</div>`;
}
function seatPrint() {
  const S = seatsOf(), c = curCls();
  let r = $('#printroot'); if (!r) { r = document.createElement('div'); r.id = 'printroot'; document.body.appendChild(r); }
  doPrint(`<div class="pw-pg pw-land"><header><h1>מקומות ישיבה${c && c.name ? ' · ' + esc(c.name) : ''}</h1><p>${new Date().toLocaleDateString('he-IL')}</p></header>${seatsHtmlFor(S, state.prefs.seatView === 'teacher')}</div>`);
}
function seatTap(k) {
  const S = seatsOf(), sel = state._seatSel;
  if (!sel) { state._seatSel = k; rerender(); return; }
  if (sel === k) { state._seatSel = null; rerender(); return; }
  const a = S.map[sel], b = S.map[k];
  if (a) S.map[k] = a; else delete S.map[k];
  if (b) S.map[sel] = b; else delete S.map[sel];
  state._seatSel = null; save(); rerender();
  if (cast.on && cast.last && cast.last.kind === 'seats') castSend('seats', seatsPlain(S));
}
// ================================================================ PARENT MEETING: one page per child – strengths, to work on, grades, attendance, room to write
function meetPage(name) {
  const c = curCls(), ns = kidNotes(name), gs = kidGrades(name), att = kidAtt(name);
  const ps = gs.map(x => pct(x.v, x.g.max)), avg = ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) : null;
  const d = n => { const t = new Date(n.at); return `${t.getDate()}.${t.getMonth() + 1}`; };
  const good = [...ns.filter(n => n.tag === 'star').map(n => `${n.text || 'הצטיינות'} (${d(n)})`), ...gs.filter(x => pct(x.v, x.g.max) >= 85).map(x => `${x.g.kind} "${x.g.title}" – ${x.v}`)];
  const work = [...gs.filter(x => pct(x.v, x.g.max) < 70).map(x => `${x.g.kind} "${x.g.title}" – ${x.v}`), ...ns.filter(n => n.tag === 'disrupt' || n.tag === 'care').map(n => `${(TAGS[n.tag] || TAGS.note)[1]}${n.text ? ': ' + n.text : ''} (${d(n)})`)];
  const other = ns.filter(n => n.tag === 'note' || n.tag === 'parent').map(n => `${n.text || (TAGS[n.tag] || TAGS.note)[1]} (${d(n)})${ACTION.includes(n.tag) && !n.done ? ' – פתוח' : ''}`);
  const ul = (a, empty) => a.length ? `<ul>${a.slice(0, 8).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="mp-e">${empty}</p>`;
  const lines = n => Array.from({ length: n }, () => '<div class="mp-line"></div>').join('');
  return `<div class="pw-pg mp"><header><h1>שיחה עם ההורים של ${esc(name)}</h1><p>${c && c.name ? esc(c.name) + ' · ' : ''}${new Date().toLocaleDateString('he-IL')}${state.name ? ' · ' + esc(state.name) : ''}</p></header>
    <div class="mp-stats"><div><b>${avg != null ? avg + '%' : '—'}</b><span>ממוצע ציונים</span></div><div><b>${ns.filter(n => n.tag === 'star').length}</b><span>הצטיינויות</span></div><div><b>${att.a}</b><span>חיסורים</span></div><div><b>${att.l}</b><span>איחורים</span></div></div>
    <div class="mp-cols"><section><h2>חוזקות</h2>${ul(good, 'עוד לא נרשם – כדאי לחשוב על דוגמה אחת לפני השיחה')}</section><section><h2>לחיזוק</h2>${ul(work, 'אין משהו מיוחד שנרשם')}</section></div>
    ${gs.length ? `<section><h2>ציונים</h2><table class="mp-t"><tr>${gs.map(x => `<td>${esc(x.g.title)}<b>${x.v}${x.g.max && x.g.max !== 100 ? '/' + x.g.max : ''}</b></td>`).join('')}</tr></table></section>` : ''}
    ${other.length ? `<section><h2>עוד מהיומן</h2>${ul(other, '')}</section>` : ''}
    <section><h2>נקודות לשיחה</h2>${lines(4)}</section>
    <section><h2>סיכומים והמשך</h2>${lines(4)}</section></div>`;
}
function meetPrint(names) {
  let r = $('#printroot'); if (!r) { r = document.createElement('div'); r.id = 'printroot'; document.body.appendChild(r); }
  doPrint(names.map(meetPage).join(''));
}

// ================================================================ REPORT-CARD COMMENTS: a draft from the year's record, in a warm teacher's voice; edited and kept per child
function evalDraft(name, sex) {
  const f = sex === 'f', G = (m, w) => f ? w : m;
  const first = name.split(' ')[0];
  const ns = kidNotes(name), gs = kidGrades(name), att = kidAtt(name);
  const ps = gs.map(x => pct(x.v, x.g.max)), avg = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null;
  const recent = ps.slice(-2), before = ps.slice(0, -2), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const trend = before.length && recent.length ? mean(recent) - mean(before) : 0;
  const stars = ns.filter(n => n.tag === 'star'), dis = ns.filter(n => n.tag === 'disrupt');
  const out = [];
  out.push(`${first} ${G('יקר', 'יקרה')},`);
  out.push(avg == null ? `${G('אתה תלמיד', 'את תלמידה')} ${G('סקרן', 'סקרנית')} ${G('ומשתתף', 'ומשתתפת')} בשיעורים.`
    : avg >= 88 ? `${G('אתה תלמיד', 'את תלמידה')} ${G('רציני', 'רצינית')} ${G('ומשקיע', 'ומשקיעה')}, והישגיך הלימודיים טובים מאוד.`
    : avg >= 75 ? `${G('אתה תלמיד', 'את תלמידה')} ${G('משקיע', 'משקיעה')}, והישגיך הלימודיים טובים.`
    : `${G('אתה לומד', 'את לומדת')} ${G('ומתקדם', 'ומתקדמת')} בקצב שלך, ואני רואה את המאמץ שלך.`);
  if (trend >= 5) out.push(`לאורך המחצית ניכרת אצלך התקדמות יפה – כל הכבוד!`);
  if (stars.length) {
    const ex = stars.map(n => n.text).filter(Boolean).slice(0, 2);
    out.push(ex.length ? `רגעים יפים שרשמתי השנה: ${ex.join('; ')} – ${G('אתה מראה', 'את מראה')} לב גדול.` : `${G('אתה מראה', 'את מראה')} לא פעם רגעים של הצטיינות ואכפתיות.`);
  }
  const low = gs.filter(x => pct(x.v, x.g.max) < 70).map(x => x.g.title);
  if (low.length) out.push(`כדאי להמשיך להתאמן ב${low.slice(0, 2).map(t => `"${t}"`).join(' וב')}, ואני ${g('בטוחה', 'בטוח')} ${G('שתצליח', 'שתצליחי')}.`);
  if (dis.length >= 3) out.push(`אני ${g('מזמינה', 'מזמין')} אותך להמשיך לעבוד על הקשבה בשיעור ועל שמירה על כללי הכיתה.`);
  if (att.a >= 5) out.push(`חשוב להקפיד על נוכחות סדירה, כדי לא לפספס את מה שלומדים.`);
  out.push(`אני ${g('מאחלת', 'מאחל')} לך המשך מחצית של למידה, צמיחה והנאה!`);
  if (state.name) out.push(`${state.name}`);
  return out.join('\n');
}
function evalSheet(name) {
  state.evals = state.evals || {};
  const E = state.evals[name] || {};
  const k = state.kids.find(x => x.name === name) || {};
  const sex = E.sex || k.sex || '';
  const text = E.text || (sex ? evalDraft(name, sex) : '');
  openOverlay(`<div class="ov sheet evalsheet">
    <button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('text')}<h2>הערכה – ${esc(name)}</h2></div>
    <div class="setrow"><span>פנייה</span><div class="seg"><button class="${sex === 'm' ? 'on' : ''}" data-evalsex="${esc(name)}|m">בן</button><button class="${sex === 'f' ? 'on' : ''}" data-evalsex="${esc(name)}|f">בת</button></div></div>
    ${sex ? `<label class="field">הטקסט (נשמר לבד)<textarea id="evalText" data-evalname="${esc(name)}" rows="10">${esc(text)}</textarea></label>
      <p class="hint">הטיוטה נבנתה ממה שנרשם השנה: ציונים, מגמה, הצטיינויות, הפרעות ונוכחות. כדאי להוסיף משפט אישי משלך.</p>
      <div class="btnrow"><button class="cta" data-evalcopy="${esc(name)}">${ic('link')} העתקה</button><button class="cta soft" data-evalredo="${esc(name)}">${ic('dice')} טיוטה מחדש</button></div>
      <button class="cta soft" data-evalai="${esc(name)}">${ic('sparkle')} שיפור הניסוח עם AI</button>`
      : '<p class="hint">בוחרים בן או בת – וההערכה תיכתב בלשון המתאימה.</p>'}
  </div>`);
}
function evalAllSheet() {
  state.evals = state.evals || {};
  const rows = state.kids.map(k => { const E = state.evals[k.name] || {}; const st = E.text ? 'נערך' : (E.sex || k.sex) ? 'טיוטה' : 'לבחור בן/בת'; return `<button class="gsrow" data-evaldraft="${esc(k.name)}"><span class="grow"><b>${esc(k.name)}</b><small>${st}</small></span>${ic('chevL', 'chev')}</button>`; }).join('');
  openOverlay(`<div class="ov sheet"><button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('text')}<h2>טיוטות הערכה</h2></div>
    <p class="dim">לוחצים על ילד/ה, בוחרים בן או בת, ועורכים. כשמוכן – מעתיקים הכל בבת אחת.</p>
    <div class="btnrow"><button class="cta" data-act="evalcopyall">${ic('link')} העתקת כל ההערכות</button><button class="cta soft" data-act="evalprint">${ic('printer')} הדפסה</button></div>
    <div class="gsg" style="margin-top:12px">${rows}</div></div>`);
}
document.addEventListener('input', e => { const t = e.target; if (t.id === 'evalText') { state.evals = state.evals || {}; const n = t.dataset.evalname; state.evals[n] = { ...(state.evals[n] || {}), text: t.value }; clearTimeout(evalSaveT); evalSaveT = setTimeout(save, 600); } });
let evalSaveT = 0;

// ================================================================ TEAM: a week shared with friends – where each teacher stands
function teamPush(w) {
  clearTimeout(teamT);
  teamT = setTimeout(() => {
    const logs = {}; for (const [k, v] of Object.entries(state.logs[w.id] || {})) if (v && v.s) logs[k] = v.s;
    socApi('prog-set', { team: w.team, logs, cls: (curCls() || {}).name || '' }).then(() => { team.at[w.team] = 0; }).catch(() => {});
  }, 1500);
}
function teamCard(w) {
  if (!w.team || !sync.user) return '';
  const T = w.team;
  if (!team.busy[T] && Date.now() - (team.at[T] || 0) > 60e3) {
    team.busy[T] = true;
    socApi('prog-get', null, `&team=${encodeURIComponent(T)}`).then(r => { team.data[T] = r.team || []; team.at[T] = Date.now(); team.busy[T] = false; if (state.tab === 'day') rerender(); })
      .catch(() => { team.busy[T] = false; team.at[T] = Date.now(); });
  }
  const rows = team.data[T];
  const lessons = w.days.flatMap(d => d.periods.filter(p => p.start || p.title).map(p => ({ d, p, k: `${d.dow}:${p.label}` })));
  const total = lessons.length;
  const mine = { id: 'me', me: true, name: 'אני', logs: Object.fromEntries(Object.entries(state.logs[w.id] || {}).filter(([, v]) => v && v.s).map(([k, v]) => [k, v.s])) };
  const list = rows ? [mine, ...rows.filter(r => !r.me)] : null;
  const line = r => {
    const vals = Object.values(r.logs || {}), done = vals.filter(v => v === 'done').length, part = vals.filter(v => v === 'part').length, skip = vals.filter(v => v === 'skip').length;
    const behind = lessons.filter(x => r.logs && (r.logs[x.k] === 'part' || r.logs[x.k] === 'skip')).slice(0, 3).map(x => x.p.title);
    return `<div class="tmrow"><span class="av">${esc((r.name || '?')[0])}</span><span class="grow"><b>${esc(r.name)}${r.cls ? ` · ${esc(r.cls)}` : ''}</b>
      <span class="tmbar"><i class="d" style="--w:${total ? done / total * 100 : 0}%"></i><i class="p" style="--w:${total ? part / total * 100 : 0}%"></i></span>
      <small>${done}/${total} בוצעו${part ? ` · ${part} חלקית` : ''}${skip ? ` · ${skip} לא הספיקו` : ''}${behind.length ? ` · נשאר: ${esc(behind.join(', '))}` : ''}</small></span></div>`;
  };
  return `<div class="card teamcard">${cardHead('users', 'הצוות בשבוע הזה', rows ? `<span class="cnt">${list.length}</span>` : '')}
    ${list ? (list.length > 1 ? list.map(line).join('') : `<p class="dim">עוד אף אחד מהצוות לא סימן שיעורים בשבוע הזה. ברגע שיסמנו – זה יופיע כאן.</p>${line(mine)}`) : '<p class="dim">טוענת…</p>'}
    <p class="hint">כל אחד בצוות מסמן אצלו "בוצע / חלקית / לא הספקנו" – וכולם רואים איפה כל כיתה עומדת.</p></div>`;
}

// ================================================================ CALENDAR FILE: everything coming up, for the phone's own calendar (holidays left out – the phone has them)
async function icsExport() {
  const seen = new Set(), ev = allEvents(120).filter(e => e.kind !== 'holiday' && !seen.has(e.d.toDateString() + e.text) && seen.add(e.d.toDateString() + e.text));
  if (!ev.length) { toast('אין אירועים קרובים להוספה'); return; }
  const d8 = d => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const escI = t => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const hash = t => { let h = 0; for (const c of t) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//hakita//he', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Classora'];
  for (const e of ev) {
    const name = `${e.icon} ${e.text}`;
    lines.push('BEGIN:VEVENT', `UID:${d8(e.d)}-${hash(e.kind + e.text)}@hakita`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d8(e.d)}`, `DTEND;VALUE=DATE:${d8(addDays(e.d, 1))}`, `SUMMARY:${escI(name)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  const file = new File([lines.join('\r\n')], 'hakita-calendar.ics', { type: 'text/calendar' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Classora – יומן' }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  toast(`${ev.length} אירועים מוכנים – פותחים את הקובץ ובוחרים "הוספה ליומן"`, 4000);
}

// ================================================================ TRENDS: patterns the teacher might miss – gentle, specific, dismissible
function insights() {
  const out = [], t0 = Date.now(), DAY = 864e5, recent = n => t0 - new Date(n.at).getTime() < 14 * DAY;
  const off = state.prefs.insOff || {};
  const add = (key, kind, text, kid) => { if (!(off[key] && t0 - off[key] < 14 * DAY)) out.push({ key, kind, text, kid }); };
  for (const k of state.kids) {
    const ps = kidGrades(k.name).map(x => pct(x.v, x.g.max));
    if (ps.length >= 3) {
      const last = ps.slice(-2), before = ps.slice(0, -2), m = a => a.reduce((x, y) => x + y, 0) / a.length, d = m(last) - m(before);
      if (d <= -15) add(`drop:${k.name}:${ps.length}`, 'down', `הציונים של ${k.name} ירדו בשני המבדקים האחרונים (מ־${Math.round(m(before))} ל־${Math.round(m(last))} בממוצע)`, k.name);
      if (d >= 15) add(`rise:${k.name}:${ps.length}`, 'up', `${k.name} ${k.sex === 'm' ? 'השתפר' : k.sex === 'f' ? 'השתפרה' : 'השתפר/ה'} מאוד בשני המבדקים האחרונים (מ־${Math.round(m(before))} ל־${Math.round(m(last))}) – אולי שווה מילה טובה או הודעה הביתה`, k.name);
    }
    const dis = state.cnotes.filter(n => n.tag === 'disrupt' && n.kids.includes(k.name) && recent(n)).length;
    if (dis >= 3) add(`dis:${k.name}:${dis}`, 'warn', `נרשמו ${dis} הפרעות של ${k.name} בשבועיים האחרונים`, k.name);
    let abs = 0; for (const [key, v] of Object.entries(state.att || {})) { const [d, c] = key.split('|'); if (c === (state.curClass || '') && t0 - new Date(d + 'T12:00').getTime() < 14 * DAY && v[k.name] === 'a') abs++; }
    if (abs >= 3) add(`abs:${k.name}:${abs}`, 'warn', `${k.name} ${k.sex === 'm' ? 'חסר' : k.sex === 'f' ? 'חסרה' : 'חסר/ה'} ${abs} פעמים בשבועיים האחרונים`, k.name);
  }
  // when in the day do disruptions happen?
  const byLabel = {}; let total = 0;
  for (const n of state.cnotes) if (n.tag === 'disrupt' && n.label && recent(n)) { byLabel[n.label] = (byLabel[n.label] || 0) + 1; total++; }
  const top1 = Object.entries(byLabel).sort((a, b) => b[1] - a[1])[0];
  if (top1 && top1[1] >= 4 && top1[1] / total >= .4) add(`hour:${top1[0]}:${top1[1]}`, 'hour', `${Math.round(top1[1] / total * 100)}% מההפרעות בשבועיים האחרונים היו ב${top1[0] === 'בוקר' ? 'מפגש הבוקר' : 'שעה ' + top1[0]} – אולי שווה לשנות שם משהו (מקומות ישיבה, הפסקת תנועה, עבודה בקבוצות)`);
  return out.slice(0, 5);
}
function insightsCard() {
  const L = insights(); if (!L.length) return '';
  const icon = { down: 'warn', up: 'star', warn: 'flag', hour: 'clock' };
  return `<div class="card insights">${cardHead('sparkle', 'שמתי לב ש…', `<span class="cnt">${L.length}</span>`)}
    ${L.map(x => `<div class="insrow ${x.kind}"><span class="ii">${ic(icon[x.kind])}</span><span class="grow">${esc(x.text)}</span>
      ${x.kid ? `<button class="linkbtn" data-kid="${esc(x.kid)}">לכרטיס</button>` : ''}<button class="iconbtn" data-insoff="${esc(x.key)}" aria-label="הסתרה">${ic('x')}</button></div>`).join('')}
  </div>`;
}

// ================================================================ SUBSTITUTE: a temporary read-only page with one day's lessons and the teacher's notes
function subSheet(dow) {
  const w = pickWeek(); if (!w) return;
  const S = state._sub = state._sub || { kids: false, seats: false, notes: '', hours: 'day' };
  S.dow = dow ?? S.dow;
  const day = w.days.find(d => d.dow === +S.dow) || w.days[0];
  const hasSeats = Object.keys(seatsOf().map).length > 0;
  const tg = (k, l, sm) => `<div class="setrow"><span>${l}${sm ? `<small class="dim">${sm}</small>` : ''}</span><button class="switch ${S[k] ? 'on' : ''}" data-subtog="${k}" role="switch" aria-checked="${!!S[k]}"><i></i></button></div>`;
  openOverlay(`<div class="ov sheet subsheet"><button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('users')}<h2>קישור למורה מחליפה</h2></div>
    <p class="dim">אפליקציה קטנה שנפתחת בכל טלפון בלי התחברות, ואפשר להוסיף אותה למסך הבית: מערכת היום, מה מלמדים, חוקים ושגרות, נוכחות ומקומות ישיבה. ${g('המחליפה מדווחת לך', 'המחליף/ה מדווח/ת לך')} איך היה בכל שיעור, מי חסר והערות על ילדים, ואפשר להתכתב. בלי ציונים, בלי היומן ובלי פרטי הורים.</p>
    ${subLinks().filter(l => l.exp > Date.now()).map(l => { const it = subItem(l.token), u = it ? subUnread(it) : 0; return `<div class="sublast"><b>קישור פעיל · ${esc(l.day || '')}</b> עד ${new Date(l.exp).toLocaleString('he-IL', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}
      <button class="cta" data-subin="${esc(l.token)}">${ic('bell')} עדכונים והודעות${u ? ` <span class="cnt">${u}</span>` : ''}</button>
      <div class="btnrow"><button class="cta soft" data-subshare="${esc(l.token)}">${ic('link')} שליחה שוב</button><button class="cta soft" data-subend="${esc(l.token)}">${ic('x')} ביטול הקישור</button></div></div>`; }).join('')}
    <p class="pmlbl">איזה יום?</p><div class="fchips">${w.days.filter(d => d.periods.length).map(d => `<button class="fc ${d.dow === day.dow ? 'on' : ''}" data-subday="${d.dow}">יום ${esc(d.name)}${d.date ? ' ' + esc(d.date) : ''}</button>`).join('')}</div>
    <label class="field">חוקי הכיתה <small class="dim">(נשמר לפעם הבאה)</small><textarea id="subRules" rows="4" placeholder="מצביעים ומחכים לתור&#10;מדברים בשקט ובכבוד&#10;יוצאים מהכיתה רק באישור">${esc(clsRules().rules)}</textarea></label>
    <label class="field">שגרות בכיתה <small class="dim">(נשמר לפעם הבאה)</small><textarea id="subRoutines" rows="4" placeholder="בכניסה: מוציאים מחברת ועט ומתחילים במשימת הפתיחה שעל הלוח&#10;סימן שקט: יד מורמת + ספירה לאחור מ־5&#10;להפסקה יוצאים בטור, אחרי סידור השולחן">${esc(clsRules().routines)}</textarea></label>
    <label class="field">דגשים למחליפה <small class="dim">(רק להיום)</small><textarea id="subNotes" rows="4" placeholder="למשל: יואב יושב ליד הדלת ויוצא לפרטני ב־10:00 · בהפסקה תורנות בחצר · המפתח של הארון במגירה העליונה">${esc(S.notes)}</textarea></label>
    ${tg('kids', 'רשימת שמות הילדים', 'שמות בלבד – לנוכחות')}
    ${hasSeats ? tg('seats', 'מקומות הישיבה') : ''}
    <div class="setrow"><span>הקישור פעיל</span><div class="seg">${[['day', 'היום'], ['24', '24 שעות'], ['week', 'עד סוף השבוע']].map(([v, l]) => `<button class="${S.hours === v ? 'on' : ''}" data-subhours="${v}">${l}</button>`).join('')}</div></div>
    <button class="cta" data-act="subcreate">${ic('link')} יצירת קישור ושליחה</button>
  </div>`);
}
async function subCreate() {
  if (!sync.user) { toast('צריך להתחבר לחשבון כדי ליצור קישור (בהגדרות)', 3500); return; }
  const w = pickWeek(), S = state._sub, day = w.days.find(d => d.dow === +S.dow) || w.days[0];
  S.notes = ($('#subNotes') || {}).value || S.notes || '';
  const end = new Date(now()); end.setHours(19, 0, 0, 0);
  const hours = S.hours === '24' ? 24 : S.hours === 'week' ? Math.max(2, (addDays(new Date(now().toDateString()), 7 - now().getDay()) - now()) / 3600e3) : Math.max(2, (end - now()) / 3600e3);
  const data = {
    teacher: state.name || '', cls: (curCls() || {}).name || state.prefs.cls || '', day: `יום ${day.name}${day.date ? ' ' + day.date : ''}`, notes: S.notes, rules: toLines(clsRules().rules), routines: toLines(clsRules().routines),
    periods: day.periods.map(p => ({ start: p.start, end: p.end, title: p.title, subtitle: (p.subtitle || '').split('·').slice(1).join('·').trim(), sections: p.sections.map(x => ({ label: x.label, text: x.text })), materials: p.materials.map(m => m.text), links: p.links.filter(l => l.url).map(l => ({ text: l.text, url: l.url })) })),
    kids: S.kids ? state.kids.map(k => k.name) : null,
    seats: S.seats ? seatsPlain(seatsOf()) : null,
    male: !!state.prefs.male,
  };
  try {
    try { await ID.refreshSession(); } catch { /* fine */ }
    const r = await fetch('/api/sub?op=create', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data, hours }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
    state.prefs.subLast = { token: j.token, exp: j.exp };
    state.prefs.subLinks = [{ token: j.token, exp: j.exp, wid: w.id, dow: day.dow, day: data.day, cls: state.curClass || '', pids: day.periods.map(p => `${day.dow}:${p.label}`), titles: day.periods.map(p => p.title) }, ...subLinks()].slice(0, 8);
    save();
    await subShare(j.token);
    subSheet();
  } catch (e) { toast(`לא הצלחתי ליצור קישור – ${g('בדקי', 'בדוק')} חיבור לאינטרנט 😕`, 3500); }
}
async function subShare(t) {
  const url = `${location.origin}/sub.html?t=${t}`, text = `היי! הנה כל מה שצריך להיום בכיתה${state.name ? ' של ' + state.name : ''} – מערכת, שיעורים וקבצים. תודה רבה! 💜`;
  if (navigator.share) { try { await navigator.share({ title: 'למורה המחליפה', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('הקישור הועתק – מדביקים בווטסאפ ✓', 2500); } catch { prompt('הקישור:', url); }
}
document.addEventListener('input', e => {
  if (e.target.id === 'subNotes' && state._sub) state._sub.notes = e.target.value;
  if (e.target.id === 'subRules' || e.target.id === 'subRoutines') { const R = clsRules(); R[e.target.id === 'subRules' ? 'rules' : 'routines'] = e.target.value; clearTimeout(rulesT); rulesT = setTimeout(save, 600); }
});
let rulesT = 0;
// class rules and routines, kept per class (the substitute page shows them)
function clsRules() { state.crules = state.crules || {}; const id = state.curClass || 'main'; return state.crules[id] || (state.crules[id] = { rules: '', routines: '' }); }

// ================================================================ MY WORKSHEETS: the teacher builds her own sheet, printed in the same design
function viewSheets() {
  const sh = wsCur();
  if (!sh) {
    let h = top('דפי עבודה שלי', 'בונים דף בעצמך – ומדפיסים בעיצוב יפה, בצבע או בשחור־לבן', 'file', { back: 'more' });
    h += `<div class="btnrow"><button class="cta" data-act="wsnew">${ic('plus')} דף עבודה חדש</button><button class="cta soft" data-go="ai">${ic('sparkle')} שה־AI יכין טיוטה</button></div>`;
    if (!state.sheets.length) h += `<div class="card">${estate('e-files', 'עוד אין דפים', 'מתחילים דף חדש: כותרת, הוראה, ומוסיפים שאלות – פתוחה, השלמה, בחירה, תרגיל, מתיחת קו. אפשר גם רמות.')}</div>`;
    else h += `<div class="card">${state.sheets.map(x => `<button class="wsrow" data-wsopen="${x.id}"><span class="chi">${ic('file')}</span><span class="grow"><b>${esc(x.title || 'דף בלי שם')}</b><small>${x.levels.reduce((a, l) => a + l.items.length, 0)} שאלות${x.levels.length > 1 ? ` · ${x.levels.length} רמות` : ''}${x.from === 'AI' ? ' · מה־AI' : ''} · ${new Date(x.at).toLocaleDateString('he-IL')}</small></span>${ic('chevL', 'chev')}</button>`).join('')}</div>`;
    return h;
  }
  const inp = (f, v, ph, big) => big ? `<textarea data-wsf="${f}" rows="2" placeholder="${ph}">${esc(v || '')}</textarea>` : `<input data-wsf="${f}" value="${esc(v || '')}" placeholder="${ph}" autocomplete="off">`;
  let h = top(sh.title ? esc(sh.title) : 'דף חדש', 'כותבים, ואז מדפיסים', 'file');
  h += `<button class="linkbtn wsback" data-act="wsback">${ic('chevR')} כל הדפים</button>`;
  h += `<div class="card setcard wsed">
    <label class="field">כותרת הדף${inp('title', sh.title, 'למשל: בולי בקופה – חיבור במאונך')}</label>
    <label class="field">מטרת הדף <small class="dim">(למורה, מופיעה בדף התשובות)</small>${inp('goal', sh.goal, 'למשל: חיבור דו־ספרתי במאונך בלי המרה')}</label>
    <label class="field">סיפור / פתיחה <small class="dim">(לא חובה)</small>${inp('story', sh.story, 'משפט או שניים שמכניסים לעניין', true)}</label>
    <div class="setrow"><span>"איך הרגשתי בדף?" בסוף כל דף</span><button class="switch ${sh.selfCheck === false ? '' : 'on'}" data-wstog="selfCheck" role="switch" aria-checked="${sh.selfCheck !== false}"><i></i></button></div>
  </div>`;
  sh.levels.forEach((l, li) => {
    h += `<div class="card wslevel">
      ${sh.levels.length > 1 ? `<div class="wslh"><input class="wsln" data-wsf="${li}|name" value="${esc(l.name)}" aria-label="שם הרמה"><button class="iconbtn" data-wsdellevel="${li}" aria-label="מחיקת הרמה">${ic('trash')}</button></div>` : ''}
      <label class="field">הוראה לילדים${inp(`${li}|instructions`, l.instructions, 'למשל: פִּתְרוּ בַּמְּאֻנָּךְ. הַתְחִילוּ מֵהַיְּחִידוֹת.')}</label>
      <label class="field">דוגמה פתורה <small class="dim">(לא חובה – עוזרת מאוד ברמה המתקשה)</small>${inp(`${li}|example`, l.example, 'למשל: 34 + 25 ← יחידות: 4 + 5 = 9 · עשרות: 3 + 2 = 5 · התשובה 59', true)}</label>
      ${l.items.map((x, ii) => `<div class="wsitem">
        <div class="wsih"><span class="wsn">${ii + 1}</span><select data-wsf="${li}|${ii}|kind" aria-label="סוג">${WS_KINDS.map(([k, n]) => `<option value="${k}" ${x.kind === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
          ${ii ? `<button class="iconbtn" data-wsup="${li}|${ii}" aria-label="להעלות">${ic('chevD', 'flipup')}</button>` : ''}<button class="iconbtn" data-wsdelitem="${li}|${ii}" aria-label="מחיקה">${ic('x')}</button></div>
        ${inp(`${li}|${ii}|prompt`, x.prompt, x.kind === 'fill' ? 'כותבים ____ במקום שצריך להשלים' : x.kind === 'calc' ? 'למשל: כִּתְבוּ בַּמְּאֻנָּךְ וּפִתְרוּ: 42 + 15' : 'השאלה', true)}
        ${['choice', 'match', 'order'].includes(x.kind) ? `<label class="field sm">${x.kind === 'choice' ? 'תשובות לבחירה' : x.kind === 'match' ? 'הפריטים לחיבור בקו' : 'הפריטים לסידור'} <small class="dim">(שורה לכל אחת)</small><textarea data-wsf="${li}|${ii}|options" rows="3">${esc((x.options || []).join('\n'))}</textarea></label>` : ''}
        <label class="field sm">רמז לילד <small class="dim">(לא חובה)</small><input data-wsf="${li}|${ii}|hint" value="${esc(x.hint || '')}" autocomplete="off"></label>
        <label class="field sm">תשובה <small class="dim">(לדף התשובות, לא חובה)</small><input data-wsf="${li}|${ii}|answer" value="${esc(x.answer || '')}" autocomplete="off"></label>
      </div>`).join('')}
      <p class="pmlbl">הוספת שאלה</p><div class="fchips wrap">${WS_KINDS.map(([k, n, i]) => `<button class="fc" data-wsadd="${li}|${k}">${ic(i)} ${n}</button>`).join('')}</div>
    </div>`;
  });
  h += `<button class="addbtn" data-act="wslevel">${ic('layers')} ${sh.levels.length > 1 ? 'עוד רמה' : 'להוסיף רמות (דף מותאם לרמות שונות)'}</button>`;
  h += `<div class="card setcard"><label class="field">הערה למורה <small class="dim">(מופיעה בדף התשובות)</small>${inp('teacherNote', sh.teacherNote, 'למשל: כדאי להביא מוטות וקוביות')}</label></div>`;
  h += `<div class="btnrow"><button class="cta" data-act="wsprint">${ic('printer')} הדפסה בצבע</button><button class="cta soft" data-act="wsprintbw">${ic('printer')} שחור־לבן</button></div>
    <div class="btnrow"><button class="cta soft" data-act="wsdup">${ic('layers')} עותק</button><button class="cta soft" data-act="wsdel">${ic('trash')} מחיקה</button></div>`;
  return h;
}
let wsSaveT = 0;
document.addEventListener('input', e => {
  const f = e.target.dataset && e.target.dataset.wsf; if (!f) return;
  const sh = wsCur(); if (!sh) return;
  const p = f.split('|');
  if (p.length === 1) sh[p[0]] = e.target.value;
  else if (p.length === 2) sh.levels[+p[0]][p[1]] = e.target.value;
  else { const x = sh.levels[+p[0]].items[+p[1]]; if (p[2] === 'options') x.options = e.target.value.split('\n').map(v => v.trim()).filter(Boolean); else x[p[2]] = e.target.value; }
  sh.at = Date.now(); clearTimeout(wsSaveT); wsSaveT = setTimeout(save, 500);
});
document.addEventListener('change', e => { const f = e.target.dataset && e.target.dataset.wsf; if (f && f.endsWith('|kind')) { save(); const y = scrollY; rerender(); scrollTo(0, y); } });

// ================================================================ CLASS RULES & ROUTINES (per class; the substitute page and the classroom screen show them)
function viewRules() {
  const R = clsRules(), c = curCls(), ed = state._ruleEdit || null;
  let h = top('חוקי הכיתה', c && c.name ? `${esc(c.name)} · חוקים ושגרות` : 'החוקים והשגרות שלנו', 'flag', { back: 'cls' });
  const box = (k, title, icon, empty) => {
    const L = toLines(R[k]);
    return `<div class="card rulecard">${cardHead(icon, title, L.length ? `<span class="cnt">${L.length}</span>` : '')}
      ${L.length ? `<ol class="rulelist">${L.map((x, i) => ed === `${k}:${i}` ? `<li class="editing"><form data-ruleedit="${k}:${i}"><input name="t" value="${esc(x)}" autocomplete="off"><button class="iconbtn" aria-label="שמירה">${ic('check')}</button></form></li>`
        : `<li><div class="rl"><button class="grow rtext" data-ruletap="${k}:${i}">${esc(x)}</button>${i ? `<button class="iconbtn" data-ruleup="${k}:${i}" aria-label="להעלות">${ic('chevD', 'flipup')}</button>` : ''}<button class="iconbtn" data-ruledel="${k}:${i}" aria-label="מחיקה">${ic('x')}</button></div></li>`).join('')}</ol>` : `<p class="dim">${empty}</p>`}
      <form class="addtodo" data-ruleadd="${k}"><input name="t" placeholder="${k === 'rules' ? 'חוק חדש…' : 'שגרה חדשה…'}" autocomplete="off"><button aria-label="הוספה">${ic('plus')}</button></form>
      ${(() => { const ideas = RULE_IDEAS[k].filter(x => !L.includes(x)); return ideas.length ? `<p class="pmlbl">רעיונות – לחיצה מוסיפה</p><div class="fchips wrap">${ideas.map(x => `<button class="fc" data-ruleidea="${k}|${esc(x)}">${ic('plus')} ${esc(x)}</button>`).join('')}</div>` : ''; })()}
      ${L.length ? `<div class="btnrow"><button class="cta soft" data-ruleproj="${k}">${ic('screen')} ${cast.on ? 'למסך הכיתה' : 'הקרנה'}</button><button class="cta soft" data-ruleprint="${k}">${ic('printer')} פוסטר להדפסה</button></div>` : ''}
    </div>`;
  };
  h += box('rules', 'החוקים שלנו', 'flag', 'עוד אין חוקים. כדאי לנסח יחד עם הילדים 3–6 חוקים קצרים, במשפט חיובי (מה כן עושים).');
  h += box('routines', 'השגרות שלנו', 'clock', 'שגרות הן ה"איך עושים אצלנו": כניסה לכיתה, סימן שקט, מה עושים כשמסיימים מוקדם.');
  h += `<p class="hint">לחיצה על שורה = עריכה. החוקים והשגרות מופיעים גם בדף של המורה המחליפה.</p>`;
  return h;
}
function ruleSet(k, L) { clsRules()[k] = L.join('\n'); save(); rerender(); }
function rulePrint(k) {
  const L = toLines(clsRules()[k]), c = curCls();
  let r = $('#printroot'); if (!r) { r = document.createElement('div'); r.id = 'printroot'; document.body.appendChild(r); }
  doPrint(`<div class="pw-pg rposter"><h1>${k === 'rules' ? 'החוקים שלנו' : 'השגרות שלנו'}</h1>${c && c.name ? `<p class="rp-sub">${esc(c.name)}</p>` : ''}<ol>${L.map(x => `<li>${esc(x)}</li>`).join('')}</ol></div>`);
}

// ---- what the substitute sent back: day report + chat (polled while a link is live, and 3 days after)
function subLinks() {
  const P = state.prefs; P.subLinks = (P.subLinks || []).filter(l => l.exp + 3 * 86400e3 > Date.now());
  if (P.subLast && P.subLast.exp > Date.now() && !P.subLinks.some(l => l.token === P.subLast.token)) P.subLinks.unshift({ token: P.subLast.token, exp: P.subLast.exp });
  return P.subLinks;
}
const subItem = t => ((state._subIn || {}).items || []).find(x => x.token === t);
function subUnread(it) {
  const seen = (state.prefs.subSeen || {})[it.token] || 0;
  return it.msgs.filter(m => m.from === 's' && m.at > seen).length + (it.report && it.report.at > seen ? 1 : 0);
}
let subPollBusy = false;
async function subPoll(force) {
  if (!sync.user || subPollBusy || (!force && document.hidden) || !subLinks().length) return;
  subPollBusy = true;
  try {
    const r = await fetch('/api/sub?op=mine', { credentials: 'same-origin' });
    if (!r.ok) return;
    const j = await r.json(), before = JSON.stringify((state._subIn || {}).items || []);
    state._subIn = { items: j.items || [], at: Date.now() };
    if (JSON.stringify(state._subIn.items) === before) return;
    const open = $('#overlay.show .subinbox');
    if (open) subInboxDraw(open.dataset.tok, true);
    else if (!$('#overlay.show') && state.tab === 'now') rerender();
  } catch { /* offline */ } finally { subPollBusy = false; }
}
setInterval(() => subPoll(), 45000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) subPoll(); });
setTimeout(() => subPoll(true), 4000);
{ const q = new URLSearchParams(location.search).get('subinbox'); if (q && /^[a-z0-9]{16,40}$/.test(q)) setTimeout(async () => { await subPoll(true); subInbox(q); }, 1200); }

const SUB_S = { done: ['done', 'הספקנו'], part: ['part', 'חלקית'], skip: ['skip', 'לא הגיעו'] };
function subInboxCard() {
  const list = ((state._subIn || {}).items || []).filter(it => subUnread(it) || (it.report && (state.prefs.subImported || {})[it.token] !== it.report.at));
  return list.map(it => {
    const r = it.report, last = it.msgs.filter(m => m.from === 's').slice(-1)[0], who = (r && r.name) || g('המחליפה', 'המחליף/ה');
    const bits = r ? [Object.keys(r.lessons).length ? `${Object.keys(r.lessons).length} שיעורים עודכנו` : '', r.absent.length ? `${r.absent.length} חסרים` : '', r.notes.length ? `${r.notes.length} הערות` : ''].filter(Boolean).join(' · ') : '';
    return `<button class="card subcard" data-subin="${esc(it.token)}">${illImg('class', 'sm')}<span class="grow"><b>${r ? 'עדכון מהכיתה' : 'הודעה חדשה'} · ${esc(who)}</b><small>${esc(bits || (last ? last.text.slice(0, 80) : it.day))}</small></span>${subUnread(it) ? `<span class="cnt">${subUnread(it)}</span>` : ''}${ic('chevL', 'chev')}</button>`;
  }).join('');
}
function subInbox(t) {
  const link = subLinks().find(l => l.token === t);
  if (!link && !subItem(t)) { toast('הקישור כבר לא פעיל'); return; }
  subInboxDraw(t);
  subPoll(true);
}
function subInboxDraw(t, refresh) {
  const it = subItem(t) || { token: t, msgs: [], report: null, periods: [] }, link = subLinks().find(l => l.token === t) || {};
  state.prefs.subSeen = state.prefs.subSeen || {}; state.prefs.subSeen[t] = Date.now(); save();
  const r = it.report, titles = link.titles || (it.periods || []).map(p => p.title), who = (r && r.name) || g('המחליפה', 'המחליף/ה');
  const fmt = at => new Date(at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  const imported = r && (state.prefs.subImported || {})[t] === r.at;
  const chat = `${it.msgs.length ? it.msgs.map(m => `<div class="sbub ${m.from}">${esc(m.text)}<small>${m.from === 's' ? esc(who) + ' · ' : ''}${fmt(m.at)}</small></div>`).join('') : `<p class="dim">עוד אין הודעות. אפשר לכתוב ${g('למחליפה', 'למחליף/ה')} – ההודעה תופיע אצלה באפליקציה.</p>`}`;
  if (refresh && $('#subChat')) { // keep what the teacher is typing
    $('#subChat').innerHTML = chat; const rep = $('#subRep'); if (rep) rep.outerHTML = subRepHtml(t, r, titles, imported); return;
  }
  openOverlay(`<div class="ov sheet subinbox" data-tok="${esc(t)}"><button class="ovx" data-act="close" aria-label="סגירה">${ic('x')}</button>
    <div class="ovh">${ic('users')}<h2>${esc(link.day || it.day || 'הכיתה')} · ${esc(who)}</h2></div>
    ${subRepHtml(t, r, titles, imported)}
    <p class="pmlbl">הודעות</p><div class="schat" id="subChat">${chat}</div>
    <div class="ssay"><textarea id="subSay" rows="2" placeholder="${g('כתבי', 'כתוב')} הודעה – למשל: תודה! השיעור השלישי מתבטל"></textarea><button class="cta" data-act="subtsay">שליחה</button></div>
  </div>`);
  const c = $('#subChat'); if (c) c.scrollTop = c.scrollHeight;
}
function subRepHtml(t, r, titles, imported) {
  if (!r) return `<div class="card subrep" id="subRep"><p class="dim">${g('המחליפה', 'המחליף/ה')} עוד לא ${g('דיווחה', 'דיווח/ה')}. ברגע שיסומנו שיעורים, נוכחות או הערות – זה יופיע כאן.</p></div>`;
  const L = Object.entries(r.lessons).sort((a, b) => +a[0] - +b[0]);
  return `<div class="card subrep" id="subRep">
    ${L.length ? `<p class="pmlbl">השיעורים</p>${L.map(([i, v]) => `<div class="srow">${v.s ? `<span class="lg">${LOGMARK[v.s]}</span>` : ''}<span class="grow">${esc(titles[+i] || 'שיעור ' + (+i + 1))}${v.s ? ` – ${SUB_S[v.s][1]}` : ''}${v.note ? `<small>${esc(v.note)}</small>` : ''}</span></div>`).join('')}` : ''}
    ${r.absent.length || r.late.length ? `<p class="pmlbl">נוכחות</p><p>${r.absent.length ? 'חסרו: ' + r.absent.map(esc).join(', ') : ''}${r.late.length ? `${r.absent.length ? '<br>' : ''}איחרו: ${r.late.map(esc).join(', ')}` : ''}</p>` : ''}
    ${r.notes.length ? `<p class="pmlbl">הערות על ילדים</p>${r.notes.map(n => `<div class="srow"><span class="grow"><b>${esc(n.kid || 'כללי')}</b><small>${esc(n.text)}</small></span></div>`).join('')}` : ''}
    ${r.summary ? `<p class="pmlbl">סיכום היום</p><p class="ssum">${esc(r.summary)}</p>` : ''}
    <p class="dim" style="font-size:12.5px">עודכן ב־${new Date(r.at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}</p>
    <button class="cta ${imported ? 'soft' : ''}" data-subimport="${esc(t)}">${ic('check')} ${imported ? 'הועבר ✓ · העברה שוב' : 'העברה לתכנון, לנוכחות וליומן'}</button>
  </div>`;
}
function subImport(t) {
  const it = subItem(t), r = it && it.report, link = subLinks().find(l => l.token === t);
  if (!r) return;
  const w = link && state.weeks[link.wid], d = w && w.days.find(x => x.dow === link.dow);
  const when = (w && d && dayDate(w, d)) || now();
  let n = 0;
  withUndo(['logs', 'att', 'cnotes'], 'הדיווח הועבר ✓', () => {
    if (w && link.pids) for (const [i, v] of Object.entries(r.lessons)) { const id = link.pids[+i]; if (!id) continue; if (v.s) { setLog(w, id, { s: v.s, note: v.note || '' }); n++; } }
    const names = new Set(state.kids.map(k => k.name));
    if (r.absent.length || r.late.length) {
      state.att = state.att || {}; const k = `${isoDay(when)}|${link && link.cls != null ? link.cls : state.curClass || ''}`, A = state.att[k] = state.att[k] || {};
      for (const x of r.absent) if (names.has(x)) A[x] = 'a';
      for (const x of r.late) if (names.has(x)) A[x] = 'l';
    }
    const by = r.name ? ` (${r.name})` : '';
    const add = (kids, text) => state.cnotes.push({ id: uid(), w: w ? w.id : null, dow: d ? d.dow : null, label: null, tag: 'note', kids, text, at: new Date().toISOString(), done: false });
    for (const x of r.notes) add(names.has(x.kid) ? [x.kid] : [], `מהמחליפה${by}: ${x.kid && !names.has(x.kid) ? x.kid + ' – ' : ''}${x.text}`);
    if (r.summary) add([], `סיכום יום מהמחליפה${by}: ${r.summary}`);
    const lnotes = Object.entries(r.lessons).filter(([, v]) => v.note && !v.s);
    for (const [i, v] of lnotes) add([], `מהמחליפה${by} – ${(link && link.titles && link.titles[+i]) || 'שיעור'}: ${v.note}`);
    state.prefs.subImported = state.prefs.subImported || {}; state.prefs.subImported[t] = r.at;
  });
  if ($('#overlay.show .subinbox')) subInboxDraw(t, true);
}
async function subTeacherSay() {
  const ta = $('#subSay'), t = ($('#overlay .subinbox') || {}).dataset?.tok, text = ta && ta.value.trim();
  if (!text || !t) return;
  ta.value = '';
  try {
    try { await ID.refreshSession(); } catch { /* fine */ }
    const r = await fetch('/api/sub?op=tsay', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t, text }) });
    const j = await r.json(); if (!r.ok) throw 0;
    const it = subItem(t); if (it) it.msgs = j.msgs; else (state._subIn = state._subIn || { items: [] }).items.push({ token: t, msgs: j.msgs, report: null, periods: [] });
    subInboxDraw(t, true); const c = $('#subChat'); if (c) c.scrollTop = c.scrollHeight;
  } catch { ta.value = text; toast(`ההודעה לא נשלחה – ${g('בדקי', 'בדוק')} חיבור`, 3000); }
}

// ================================================================ AI: a lesson or a three-level worksheet, thought through (Claude, high effort, in the background)
async function aiFetch(op, body, q = '') {
  try { await ID.refreshSession(); } catch { /* fine */ }
  const r = await fetch(`/api/ai?op=${op}${q}`, body ? { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.status), { code: j.error || 'error' });
  return j;
}
const AI_ERR = { login: 'צריך להתחבר לחשבון (בהגדרות)', limit: 'הגעת למכסה היומית – אפשר שוב מחר', month: 'נגמרה המכסה החודשית של האתר', 'not-ready': 'הבינה המלאכותית עוד לא פעילה באתר – היא נדלקת אחרי ההעלאה הבאה',
  get refusal() { return `לא הצלחתי לבנות את זה – ${g('נסי', 'נסה')} לנסח אחרת`; }, get cut() { return `יצא ארוך מדי – ${g('נסי', 'נסה')} נושא מצומצם יותר`; }, get error() { return `משהו השתבש – ${g('נסי', 'נסה')} שוב בעוד רגע`; }, gone: 'הבנייה כבר לא זמינה', empty: 'התוצאה חזרה ריקה – הבנייה לא נספרה כהצלחה. בפרטים הטכניים למטה רואים מה חזר.' };
// what the teacher already teaches: the closest lesson in the plan, and one full lesson as a style reference
function aiContext(topic) {
  const w = pickWeek(), all = w ? w.days.flatMap(d => d.periods.map(p => ({ d, p }))) : [];
  const words = topic.replace(/[^א-ת\s]/g, ' ').split(/\s+/).filter(x => x.length > 2);
  const score = p => words.reduce((n, x) => n + ((p.title + ' ' + p.sections.map(s => s.text).join(' ')).includes(x) ? 1 : 0), 0);
  const asText = p => `${p.title}\n${p.sections.filter(s => s.text).map(s => `${s.label ? s.label + ': ' : ''}${s.text}`).join('\n')}${p.materials.length ? '\nלהכין: ' + p.materials.map(m => m.text).join(', ') : ''}`;
  const ranked = all.map(x => ({ ...x, s: score(x.p) })).filter(x => x.s).sort((a, b) => b.s - a.s);
  const style = (ranked[0] || all.find(x => x.p.sections.filter(s => s.text).length >= 3) || {}).p;
  const c = curCls();
  return { subject: ranked[0] ? look(ranked[0].p).n : (c && c.subject) || '', kids: state.kids.length || +state.prefs.classSize || '', style: style ? asText(style) : '', near: ranked.slice(0, 3).map(x => `יום ${x.d.name}: ${asText(x.p)}`).join('\n\n') };
}
const AI_STEPS = { lesson: ['קוראת את התכנון שלך…', 'חושבת על מבנה השיעור…', 'בונה פתיחה שמעוררת עניין…', 'מתכננת את העבודה בזוגות…', 'כותבת שאלות ותשובות…', 'מכינה התאמות למתקשים ולמתקדמים…', 'מכינה דפים להדפסה…', 'בודקת שהכל מסתדר בזמן…'],
  sheet: ['קוראת את התכנון שלך…', 'בוחרת סוגי משימות…', 'כותבת את רמה א׳…', 'כותבת את רמה ב׳…', 'כותבת את רמה ג׳…', 'מנקדת ובודקת…', 'מכינה דף תשובות…'] };
function viewAi() {
  if (ai.out) wsPreload();
  const c = curCls();
  let h = top('בונים עם AI', 'שיעור מלא או דף עבודה בשלוש רמות – ברמה של מורה ותיקה', 'sparkle', { back: 'more' });
  h += `<div class="card setcard aiform">
    <div class="seg aikind">${[['lesson', 'שיעור', 'book'], ['sheet', 'דף עבודה', 'file']].map(([k, l, i]) => `<button class="${ai.kind === k ? 'on' : ''}" data-aikind="${k}">${ic(i)}${l}</button>`).join('')}</div>
    <label class="field">נושא<input id="aiTopic" placeholder="${ai.kind === 'lesson' ? 'למשל: ריבוי זוגי – מִשְׁקָפַיִם, אוֹפַנַּיִם' : 'למשל: חיבור במאונך עד 100'}" value="${esc(state._aiTopic || '')}"></label>
    <div class="frow"><label class="field">כיתה<input id="aiGrade" value="${esc(state._aiGrade || (c && c.name) || '')}" placeholder="ב׳"></label>${ai.kind === 'lesson' ? `<label class="field">דקות<input id="aiMin" type="number" inputmode="numeric" value="${esc(state._aiMin || 45)}"></label>` : ''}</div>
    <label class="field">דגשים (לא חובה)<textarea id="aiNotes" rows="2" placeholder="למשל: הרבה תנועה, עבודה בזוגות, יש 3 תלמידים מתקשים בקריאה">${esc(state._aiNotes || '')}</textarea></label>
    <button class="cta" data-act="aigo" ${ai.busy ? 'disabled' : ''}>${ic('sparkle')} ${ai.busy ? 'בונה…' : ai.kind === 'lesson' ? 'בניית שיעור' : 'בניית דף עבודה'}</button>
    <p class="hint">ה־AI חושב לעומק ונעזר בתכנון ${g("שלך", "שלך")} כדי לשמור על הסגנון – זה לוקח 1–3 דקות. אפשר לעבור למסך אחר בינתיים. כדאי תמיד לעבור על התוצאה לפני השיעור.</p>
  </div>`;
  if (ai.busy) h += `<div class="card aiwait"><span class="ld-ill">${slotImg('welcome', 'md')}</span><b id="aiStep">${AI_STEPS[ai.kind][0]}</b><small id="aiProg">עוד רגע…</small></div>`;
  if (ai.err) h += `<div class="card"><p class="dim">${esc(ai.err)}</p>${ai.diag ? `<details class="aiq"><summary>פרטים טכניים (לשליחה לתמיכה)</summary><pre class="board-t" dir="ltr" style="background:var(--tint2);color:var(--ink);font-size:11px">${esc(JSON.stringify(ai.diag, null, 1))}</pre></details>` : ''}</div>`;
  const o = ai.out;
  if (o && o.kind === 'lesson') h += `<div class="card ailesson">${cardHead('book', esc(o.title))}
    ${o.goals.length ? `<h4>מטרות</h4><ul>${o.goals.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${o.prior ? `<p class="dim">ידע קודם: ${esc(o.prior)}</p>` : ''}
    ${o.sections.map(x => `<div class="aisec"><b>${esc(x.label)}<span>${x.minutes} דק׳</span></b>${x.teacherSays ? `<p class="say">“${esc(x.teacherSays)}”</p>` : ''}${x.studentsDo ? `<p><i>הילדים:</i> ${esc(x.studentsDo)}</p>` : ''}${x.steps.length ? `<ol>${x.steps.map(y => `<li>${esc(y)}</li>`).join('')}</ol>` : ''}</div>`).join('')}
    ${o.questions.length ? `<h4>שאלות לאורך השיעור</h4>${o.questions.map(x => `<details class="aiq"><summary>${esc(x.q)}</summary><p>${esc(x.answer)}</p></details>`).join('')}` : ''}
    ${o.board ? `<h4>על הלוח</h4><pre class="board-t">${esc(o.board)}</pre>` : ''}
    ${o.materials.length ? `<h4>מה צריך</h4><ul>${o.materials.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
    ${o.printables.length ? `<h4>להדפסה</h4>${o.printables.map(x => `<details class="aiq"><summary>${esc(x.title)}</summary><pre class="board-t">${esc(x.content)}</pre></details>`).join('')}` : ''}
    ${o.support || o.challenge ? `<h4>התאמות</h4>${o.support ? `<p><i>למתקשים:</i> ${esc(o.support)}</p>` : ''}${o.challenge ? `<p><i>למתקדמים:</i> ${esc(o.challenge)}</p>` : ''}` : ''}
    ${o.exitTicket ? `<h4>כרטיס יציאה</h4><p>${esc(o.exitTicket)}</p>` : ''}${o.homework ? `<h4>שיעורי בית</h4><p>${esc(o.homework)}</p>` : ''}
    ${o.tips.length ? `<h4>טיפים</h4><ul>${o.tips.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    <div class="btnrow"><button class="cta" data-act="aibank">${ic('star')} שמירה במאגר</button><button class="cta soft" data-act="aiprint">${ic('printer')} הדפסה</button></div>
    <div class="btnrow"><button class="cta soft" data-act="aicopy">${ic('link')} העתקה</button></div></div>`;
  if (o && o.kind === 'sheet') h += `<div class="card ailesson">${cardHead('file', esc(o.title))}${o.goal ? `<p class="dim"><i>מטרה:</i> ${esc(o.goal)}</p>` : ''}${o.story ? `<p class="say">${esc(o.story)}</p>` : ''}
    ${o.levels.map(l => `<div class="aisec"><b>${esc(l.name)}</b><p class="dim">${esc(l.instructions)}</p>${l.example ? `<pre class="board-t aiex">${esc(l.example)}</pre>` : ''}<ol>${l.items.map(x => `<li>${esc(x.prompt)}${x.options.length ? `<div class="aiopts">${x.options.map(y => `<span>${esc(y)}</span>`).join('')}</div>` : ''}<small class="ans">תשובה: ${esc(x.answer)}</small></li>`).join('')}</ol></div>`).join('')}
    ${o.teacherNote ? `<p class="hint">${esc(o.teacherNote)}</p>` : ''}
    <div class="btnrow"><button class="cta" data-act="aiprint">${ic('printer')} הדפסה בצבע</button><button class="cta soft" data-act="aiprintbw">${ic('printer')} שחור־לבן</button></div>
    <div class="btnrow"><button class="cta soft" data-act="aiedit">${ic('pencil')} עריכה ושמירה בדפים שלי</button><button class="cta soft" data-act="aicopy">${ic('link')} העתקה</button></div></div>`;
  return h;
}
async function aiGo() {
  const v = id => ($(id) || {}).value || '';
  state._aiTopic = v('#aiTopic').trim(); state._aiGrade = v('#aiGrade').trim(); state._aiNotes = v('#aiNotes').trim(); if ($('#aiMin')) state._aiMin = +v('#aiMin') || 45;
  if (!state._aiTopic) { toast(g('כתבי נושא קודם', 'כתוב נושא קודם')); return; }
  if (!sync.user) { toast(AI_ERR.login, 3000); return; }
  const kind = ai.kind;
  Object.assign(ai, { busy: true, out: null, err: '', diag: null }); rerender();
  const t0 = Date.now(); let k = 0;
  const tick = setInterval(() => { const s = $('#aiStep'), p = $('#aiProg'), sec = Math.round((Date.now() - t0) / 1000); if (sec % 9 === 0) k = Math.min(k + 1, AI_STEPS[kind].length - 1); if (s) s.textContent = AI_STEPS[kind][k]; if (p) p.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; }, 1000);
  try {
    const { id } = await aiFetch('start', { kind, topic: state._aiTopic, grade: state._aiGrade, minutes: kind === 'lesson' ? state._aiMin : null, notes: state._aiNotes, ...aiContext(state._aiTopic) });
    for (;;) {
      await new Promise(r => setTimeout(r, 4000));
      const j = await aiFetch('get', null, `&id=${encodeURIComponent(id)}`);
      if (j.status === 'done') { const r = j.result || {}; if (!r.title || !(kind === 'sheet' ? (r.levels || []).length : (r.sections || []).length)) throw Object.assign(new Error('empty'), { code: 'empty' }); ai.out = { kind, ...r }; break; }
      if (j.status === 'error') { ai.diag = j.diag; throw Object.assign(new Error(j.error), { code: j.error }); }
      if (Date.now() - t0 > 16 * 60e3) throw Object.assign(new Error('timeout'), { code: 'error' });
    }
  } catch (e) { ai.err = AI_ERR[e.code] || AI_ERR.error; }
  clearInterval(tick); ai.busy = false;
  if (state.tab === 'ai') rerender(); else if (ai.out) toast(ai.kind === 'lesson' ? 'השיעור מוכן ✨ (עוד ← בונים עם AI)' : 'דף העבודה מוכן ✨', 4000);
}
function aiText(o) {
  if (o.kind === 'lesson') return [o.title, o.goals.length ? 'מטרות: ' + o.goals.join(' · ') : '', '',
    ...o.sections.map(x => `${x.label} (${x.minutes} דק׳)\n${x.teacherSays ? 'המורה: ' + x.teacherSays + '\n' : ''}${x.studentsDo ? 'הילדים: ' + x.studentsDo + '\n' : ''}${x.steps.map((y, i) => `${i + 1}. ${y}`).join('\n')}`), '',
    o.questions.length ? 'שאלות:\n' + o.questions.map(x => `• ${x.q} (${x.answer})`).join('\n') : '', o.board ? 'על הלוח:\n' + o.board : '', o.materials.length ? 'מה צריך: ' + o.materials.join(', ') : '',
    o.support ? 'למתקשים: ' + o.support : '', o.challenge ? 'למתקדמים: ' + o.challenge : '', o.exitTicket ? 'כרטיס יציאה: ' + o.exitTicket : '', o.homework ? 'שיעורי בית: ' + o.homework : ''].filter(Boolean).join('\n');
  return [o.title, o.story, '', ...o.levels.map(l => `${l.name}\n${l.instructions}\n${l.items.map((x, i) => `${i + 1}. ${x.prompt}${x.options.length ? ' [' + x.options.join(' / ') + ']' : ''}`).join('\n')}\n`), 'תשובות:', ...o.levels.map(l => `${l.name}: ${l.items.map((x, i) => `${i + 1}. ${x.answer}`).join(' · ')}`)].filter(x => x != null).join('\n');
}
// the worksheet's fonts and picture are fetched ahead, so the print dialog never shows a half-styled page
function wsPreload() { if (wsPreload.done) return; wsPreload.done = true; try { ['400 20px Playpen', '400 14px Rubik', '500 14px Rubik', '700 14px Rubik'].forEach(f => document.fonts.load(f, 'אבג')); } catch { /* fine */ } new Image().src = 'img/ill/dark/prep.webp'; }
// "connect with a line": two columns, the answers shuffled (the same way every time), a dot at each end for the line
function wsMatch(opts, M) {
  const P = opts.map(y => { const i = y.lastIndexOf('='); return [y.slice(0, i).trim(), y.slice(i + 1).trim()]; });
  const n = P.length, order = P.map((_, i) => i).sort((a, b) => ((a * 7 + 3) % n) - ((b * 7 + 3) % n) || a - b);
  if (order.every((v, i) => v === i)) order.push(order.shift());
  return `<div class="ws-match">${P.map((p, i) => `<span class="l">${M(p[0])}<i></i></span><span class="r"><i></i>${M(P[order[i]][1])}</span>`).join('')}</div>`;
}
function aiPrint(o, bw) {
  wsPreload();
  let r = $('#printroot'); if (!r) { r = document.createElement('div'); r.id = 'printroot'; document.body.appendChild(r); }
  // numbers and signs stay left-to-right inside Hebrew lines ("42 + 15" must not print as "15 + 42")
  const M = v => esc(v).replace(/[\d_][\d_]*(?:\s*[+\-−×÷=:<>]\s*[\d_]+)+(?:\s*₪)?/g, m => `<span class="mth" dir="ltr">${m}</span>`);
  const plain = v => String(v || '').replace(/[\u0591-\u05C7]/g, '');
  const space = x => { const t = plain(x.prompt);
    if (x.kind === 'draw') return '<div class="ai-box"></div>';
    if (x.kind === 'calc') return '<div class="ai-box calc"></div>';
    if (/מאונך|תרגיל|פתרו|חשבו/.test(t) && x.kind !== 'choice' && x.kind !== 'match' && x.kind !== 'order') return '<div class="ai-box calc"></div>';
    if (x.kind === 'open') return '<div class="mp-line"></div><div class="mp-line"></div>';
    return ''; };
  // a worksheet that looks like one a teacher would be proud to hand out
  const LV = [['#3F9A6B', '#E6F4EC', 'ws-a'], ['#5B6FD1', '#E9ECFB', 'ws-b'], ['#D9822B', '#FCEFE2', 'ws-c']];
  const blanks = h => h.replace(/_{2,}/g, '<span class="ws-blank"></span>');
  const stars = n => '<span class="ws-stars">' + [0, 1, 2].map(k => `<svg viewBox="0 0 24 24" class="${k <= n ? 'on' : ''}"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2 6.3 20.3l1.2-6.4L2.8 9.5l6.4-.8z"/></svg>`).join('') + '</span>';
  const face = (k) => `<svg viewBox="0 0 40 40" class="ws-face"><circle cx="20" cy="20" r="17"/><circle cx="14" cy="16" r="1.8" class="f"/><circle cx="26" cy="16" r="1.8" class="f"/><path d="${['M12 24c4 5 12 5 16 0', 'M13 26h14', 'M12 28c4-5 12-5 16 0'][k]}"/></svg>`;
  const item = (x, i) => `<div class="ws-q"><span class="ws-n">${i + 1}</span><div class="ws-qb"><p class="ws-p">${blanks(M(x.prompt))}${x.hint ? ` <span class="ws-hint"><b>רֶמֶז:</b> ${M(x.hint)}</span>` : ''}</p>${x.kind === 'match' && x.options.length > 1 && x.options.every(y => /=/.test(y)) ? wsMatch(x.options, M) : x.options.length ? `<div class="ws-opt ${x.kind}">${x.options.map(y => `<span>${x.kind === 'choice' ? '<i class="ws-bub"></i>' : x.kind === 'order' ? '<i class="ws-sq"></i>' : ''}${blanks(M(y))}</span>`).join('')}</div>` : ''}${space(x).replace('ai-box calc', 'ws-box calc').replace('ai-box', 'ws-box').replace(/mp-line/g, 'ws-line')}</div></div>`;
  r.classList.toggle('bw', !!bw);
  if (o.kind === 'sheet') r.innerHTML = o.levels.map((l, li) => { const [c, t, cls] = LV[li % 3];
    return `<div class="pw-pg ws ${cls}" style="--c:${c};--t:${t}">
      <div class="ws-top">${l.name ? `<div class="ws-badge">${o.levels.length > 1 ? stars(li) : ''}<b>${esc(l.name)}</b></div>` : '<span></span>'}<div class="ws-who"><span>שם: <i></i></span><span>כיתה: <i class="sm"></i></span><span>תאריך: <i class="sm"></i></span></div></div>
      <h1 class="ws-h">${esc(o.title)}</h1>
      ${o.story ? `<div class="ws-story"><img src="img/ill/dark/prep.webp" alt=""><p>${M(o.story)}</p></div>` : ''}
      ${l.instructions ? `<p class="ws-ins"><svg viewBox="0 0 24 24"><path d="M4 20l1-4L16 5l3 3L8 19z M14 7l3 3"/></svg>${esc(l.instructions)}</p>` : ''}
      ${l.example ? `<div class="ws-ex"><b>דֻּגְמָה</b><div>${String(l.example).split('\n').map(z => `<p>${M(z)}</p>`).join('')}</div></div>` : ''}
      ${l.items.map(item).join('')}
      ${o.selfCheck === false ? '' : `<div class="ws-end"><span>איך הרגשתי בדף?</span>${face(0)}${face(1)}${face(2)}<span class="ws-good">כל הכבוד! ✦</span></div>`}
    </div>`; }).join('')
    + (o.levels.some(l => l.items.some(x => x.answer)) ? `<div class="pw-pg ws ws-key"><div class="ws-top"><div class="ws-badge"><b>למורה · תשובות</b></div></div><h1 class="ws-h">${esc(o.title)}</h1>${o.goal ? `<p class="ws-goal"><b>מטרת הדף:</b> ${M(o.goal)}</p>` : ''}
      <div class="ws-keys">${o.levels.map((l, li) => `<div class="ws-kcol" style="--c:${LV[li % 3][0]};--t:${LV[li % 3][1]}"><h2>${esc(l.name)}</h2><ol>${l.items.map(x => `<li>${M(x.answer)}</li>`).join('')}</ol></div>`).join('')}</div>
      ${o.teacherNote ? `<p class="ws-note"><b>הערה למורה:</b> ${M(o.teacherNote)}</p>` : ''}</div>` : '');
  else r.innerHTML = `<div class="pw-pg aisheet"><header><h1>${esc(o.title)}</h1><p>${o.goals.map(esc).join(' · ')}</p></header>
    ${o.sections.map(x => `<h2>${esc(x.label)} · ${x.minutes} דק׳</h2>${x.teacherSays ? `<p>“${esc(x.teacherSays)}”</p>` : ''}${x.studentsDo ? `<p><b>הילדים:</b> ${esc(x.studentsDo)}</p>` : ''}<ol>${x.steps.map(y => `<li>${esc(y)}</li>`).join('')}</ol>`).join('')}
    ${o.questions.length ? `<h2>שאלות</h2><ol>${o.questions.map(x => `<li>${esc(x.q)} <i>(${esc(x.answer)})</i></li>`).join('')}</ol>` : ''}
    ${o.board ? `<h2>על הלוח</h2><pre>${esc(o.board)}</pre>` : ''}${o.materials.length ? `<h2>מה צריך</h2><p>${o.materials.map(esc).join(' · ')}</p>` : ''}
    ${o.support ? `<p><b>למתקשים:</b> ${esc(o.support)}</p>` : ''}${o.challenge ? `<p><b>למתקדמים:</b> ${esc(o.challenge)}</p>` : ''}${o.exitTicket ? `<p><b>כרטיס יציאה:</b> ${esc(o.exitTicket)}</p>` : ''}${o.homework ? `<p><b>שיעורי בית:</b> ${esc(o.homework)}</p>` : ''}</div>
    ${o.printables.map(x => `<div class="pw-pg aisheet"><header><h1>${esc(x.title)}</h1></header><pre class="ai-print">${esc(x.content)}</pre></div>`).join('')}`;
  doPrint(r.innerHTML, { bw });
}

// moving a desk (with whoever sits on it) to another square – by dragging, or tap the desk and then the new square
function deskMove(from, to) {
  const S = seatsOf(); if (from === to || !S.desks.includes(from)) return false;
  const swap = S.desks.includes(to), a = S.map[from], b = S.map[to];
  if (!swap) S.desks = S.desks.map(x => (x === from ? to : x));
  if (a) S.map[to] = a; else delete S.map[to];
  if (swap) { if (b) S.map[from] = b; else delete S.map[from]; } else delete S.map[from];
  S.layout = 'custom'; save(); return true;
}
function deskTap(k) {
  const S = seatsOf(), sel = state._deskSel, isDesk = S.desks.includes(k);
  if (sel) { if (sel !== k) deskMove(sel, k); state._deskSel = null; rerender(); return; }
  if (isDesk) { state._deskSel = k; rerender(); return; }
  S.desks.push(k); S.layout = 'custom'; save(); rerender();
}
const deskDrag = { el: null, from: null, ghost: null, x0: 0, y0: 0, on: false, endAt: 0 };
function dragStart(el, x, y) { Object.assign(deskDrag, { el, from: el.dataset.seatcell, x0: x, y0: y, on: false, ghost: null }); }
function dragMove(x, y) {
  const d = deskDrag; if (!d.el) return false;
  if (!d.on) {
    if (Math.hypot(x - d.x0, y - d.y0) < 8) return false;
    d.on = true; d.ghost = d.el.cloneNode(true); d.ghost.classList.add('deskghost');
    const r = d.el.getBoundingClientRect(); d.ghost.style.width = r.width + 'px'; d.ghost.style.height = r.height + 'px';
    document.body.appendChild(d.ghost); d.el.classList.add('dragfrom');
  }
  d.ghost.style.transform = `translate(${x - d.ghost.offsetWidth / 2}px, ${y - d.ghost.offsetHeight / 2}px) scale(1.12)`;
  document.querySelectorAll('.seat.dropto').forEach(z => z.classList.remove('dropto'));
  const c = (document.elementFromPoint(x, y) || {}).closest?.('[data-seatcell]'); if (c && c !== d.el) c.classList.add('dropto');
  return true;
}
function dragEnd(x, y) {
  const d = deskDrag; if (!d.el) return; const was = d.on, from = d.from;
  if (d.ghost) d.ghost.remove(); d.el.classList.remove('dragfrom'); document.querySelectorAll('.seat.dropto').forEach(z => z.classList.remove('dropto'));
  d.el = null; if (!was) return;
  d.endAt = performance.now();
  const c = x == null ? null : (document.elementFromPoint(x, y) || {}).closest?.('[data-seatcell]');
  if (c && deskMove(from, c.dataset.seatcell)) { state._deskSel = null; rerender(); }
}
// fingers: touch events (the page must not scroll while a desk is being carried)
document.addEventListener('touchstart', e => { const el = e.target.closest('.editing .seat.desk[data-seatcell]'); if (el && e.touches.length === 1) dragStart(el, e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
document.addEventListener('touchmove', e => { if (!deskDrag.el) return; if (e.cancelable) e.preventDefault(); dragMove(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
document.addEventListener('touchend', e => { if (deskDrag.el) { const t = e.changedTouches[0]; dragEnd(t ? t.clientX : null, t ? t.clientY : null); } });
document.addEventListener('touchcancel', () => dragEnd(null, null));
// a mouse on a computer
document.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') return; const el = e.target.closest('.editing .seat.desk[data-seatcell]'); if (el) dragStart(el, e.clientX, e.clientY); });
document.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && dragMove(e.clientX, e.clientY)) e.preventDefault(); });
document.addEventListener('pointerup', e => { if (e.pointerType === 'mouse') dragEnd(e.clientX, e.clientY); });
