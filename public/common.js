// Shared by the three pages. Everything typed by people is added as text, never as HTML.
import { voiceInput } from './speech.js';

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

export const fmt = (ms) => (ms ? new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Not yet');
export const usd = (n) => `$${n.toFixed(n && n < 0.01 ? 5 : 2)}`;
export const tag = (text) => h('span', { class: `tag ${text}` }, text);
export const itemText = (items) => (items || []).map((i) => `${i.quantity} ${i.unit === 'KG' ? 'kg' : i.unit === 'G' ? 'g' : i.unit.toLowerCase()} ${i.food_item}`).join(', ') || 'Not recorded';
export const safeLink = (url, text) => (/^https?:\/\//i.test(url || '') ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : null);
export const photoRow = (photos) => (photos?.length ? h('div', { class: 'photos' }, photos.map((p) => { const id = p.id || p; return h('a', { href: `/photo/${id}`, target: '_blank' }, h('img', { src: `/photo/${id}`, alt: p.stage ? `${p.stage} photo` : 'Photo of the food', loading: 'lazy' })); })) : null);
/** Where a vehicle is, from the live location its driver shares. */
export const whereabouts = (l, short) => l && h('span', {}, short && l.fresh ? `${l.km === null ? 'Live' : `${l.km} km away`}, ${new Date(l.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} ` : !l.fresh ? `Live location stopped. Last updated ${fmt(l.at)} ` : `${l.km === null || l.km === undefined ? 'Live location,' : `About ${l.km} km from ${l.to},`} updated ${fmt(l.at)} `, safeLink(`https://maps.google.com/?q=${l.lat},${l.lng}`, short ? 'Map' : 'See on map'));
export const facts = (rows) => h('dl', {}, rows.filter((r) => r && r[1]).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));

export async function api(role, action, data) {
  const res = await fetch(`/api/${role}/${action}`, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || 'Something went wrong. Please try again.'), { status: res.status });
  return out;
}

/** A form that shows its own errors and blocks double clicks. */
export function form(fields, label, submit, { cls = 'primary' } = {}) {
  const err = h('p', { class: 'error', role: 'alert', hidden: true });
  const btn = h('button', { class: cls, type: 'submit' }, label);
  return h('form', { onsubmit: async (e) => {
    e.preventDefault();
    err.hidden = true; btn.disabled = true;
    try { await submit(Object.fromEntries(new FormData(e.target)), e.target); } catch (x) { err.textContent = x.message; err.hidden = false; } finally { btn.disabled = false; }
  } }, fields, err, h('div', {}, btn));
}
export const field = (label, name, props = {}) => h('label', {}, label, h('input', { name, ...props }));
export const select = (label, name, options, value) => h('label', {}, label, h('select', { name }, options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === value }, t); })));

export function dialog(title, ...body) {
  const d = h('dialog', { onclose: () => d.remove() }, h('div', {}, h('div', { class: 'row' }, h('h2', { class: 'grow' }, title), h('button', { type: 'button', class: 'small', onclick: () => d.close() }, 'Close')), body));
  document.body.append(d);
  d.showModal();
  return d;
}

export const newPassword = () => field('Password, at least 8 characters', 'password', { type: 'password', required: true, minLength: 8, autocomplete: 'new-password' });
/** For anyone holding a setup code from the NGO admin. */
export function setPassword(role, idField, done) {
  const d = dialog('Set your password', h('p', {}, 'Use the setup code the NGO admin gave you.'), form([idField, field('Setup code', 'code', { required: true, autocomplete: 'off', autocapitalize: 'none' }), newPassword()], 'Save password', async (f) => {
    await api(role, 'set-password', f);
    d.close();
    done('Your password is saved. You can sign in now.');
  }));
}

const UNITS = [['KG', 'kg'], ['G', 'grams'], 'Pieces', 'Plates', 'Packets', 'Boxes', 'Trays', 'Litres'];
/** Rows of food items. read() returns them. */
export function itemRows(start = []) {
  const box = h('div', { class: 'main' });
  const add = (i = {}) => {
    const servings = h('label', {}, 'People it serves', h('input', { type: 'number', min: 1, step: 1, value: i.servings ?? '' }));
    const unit = h('select', { onchange: () => sync() }, UNITS.map((u) => { const [v, t] = Array.isArray(u) ? u : [u, u]; return h('option', { value: v, selected: v === i.unit }, t); }));
    const sync = () => { servings.hidden = ['KG', 'G'].includes(unit.value); };
    const row = h('div', { class: 'item' }, h('label', {}, 'Food', h('input', { required: true, value: i.food_item ?? '', maxLength: 80 })),
      h('label', {}, 'Quantity', h('input', { type: 'number', min: 0, step: 'any', required: true, value: i.quantity ?? '' })), h('label', {}, 'Unit', unit), servings,
      h('button', { type: 'button', onclick: () => { if (box.children.length > 1) row.remove(); } }, 'Remove'));
    sync(); box.append(row);
  };
  (start.length ? start : [{}]).forEach(add);
  return {
    el: h('div', { class: 'main' }, box, h('div', {}, h('button', { type: 'button', class: 'small', onclick: () => add() }, 'Add another item'))),
    read: () => [...box.children].map((r) => { const [a, b, u, s] = r.querySelectorAll('input:not([type=number]), input[type=number], select'); return { food_item: a.value, quantity: Number(b.value), unit: u.value, servings: s.value ? Number(s.value) : undefined }; }),
  };
}

const local = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export function requestForm(submit, extra = []) {
  const items = itemRows();
  return form([extra, items.el, h('div', { class: 'fields' },
    field('Food ready by', 'ready_by', { type: 'datetime-local', required: true, value: local(Date.now()) }),
    field('Safe to eat until', 'safe_until', { type: 'datetime-local', required: true }),
    field('Pickup location, if different from the registered address', 'pickup_location', { maxLength: 300 }))],
  'Ask for a pickup', (f, el) => submit({ ...f, items: items.read(), ready_by: new Date(f.ready_by).getTime(), safe_until: new Date(f.safe_until).getTime() }, el));
}

/** Photo picker. Photos are made smaller before upload, which also removes the location data phones add. */
export function photoPicker(label) {
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true });
  return {
    el: h('label', {}, label, input),
    read: () => Promise.all([...input.files].slice(0, 4).map(shrink)),
  };
}
async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('That file is not a photo this browser can read.'); });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = h('canvas', { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

/** The photo button in the chat, and the photos chosen but not sent yet. */
function chatPhotos(fail) {
  let list = [];
  const tray = h('div', { class: 'tray', hidden: true });
  const draw = () => { tray.hidden = !list.length; tray.replaceChildren(...list.map((src, i) => h('div', {}, h('img', { src, alt: `Photo ${i + 1} to send` }), h('button', { type: 'button', class: 'small', 'aria-label': `Remove photo ${i + 1}`, onclick: () => { list.splice(i, 1); draw(); } }, 'Remove')))); };
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    const files = [...input.files]; input.value = '';
    try {
      if (list.length + files.length > 4) throw new Error('You can send up to 4 photos at a time.');
      const added = await Promise.all(files.map(shrink)); list = [...list, ...added]; draw();
    } catch (x) { fail(x); }
  } });
  const button = h('button', { type: 'button', onclick: () => input.click() }, 'Photo');
  return { tray, input, button, take: () => { const p = list; list = []; draw(); return p; }, back: (p) => { list = p; draw(); } };
}

/** For donors and drivers: sends a problem to the NGO admin. */
function reportProblem(state, act) {
  const list = (state.opportunities || state.jobs || []).map((o) => [o.id, `${o.id} (${o.status})`]);
  const d = dialog('Report a problem', h('p', {}, 'This goes to the NGO admin. The answer appears in your chat.'),
    form([select('What it is about', 'opportunity_id', [['', 'The app, or something else'], ...list]), h('label', {}, 'What went wrong?', h('textarea', { name: 'text', required: true, minLength: 5, maxLength: 1000, rows: 4 }))], 'Send to the NGO admin', async (f) => { await act('report', f); d.close(); }));
}

/** Signs in, then keeps the page up to date. */
export function start({ role, title, photos = false, watches = () => true, onSignOut = () => {}, userLabel, userProps = {}, signInExtra = () => [], gate, who, view, onAction }) {
  const app = document.getElementById('app');
  let state = null, shell = null, timer = null, voice = null;

  // Errors in the page itself go to the NGO admin's log. Only while signed in, and at most 5 per page load.
  let sent = 0;
  const pageError = (e, at) => {
    if (gate || !state || sent >= 5 || !e || e.status) return; // an error with a status came from the server, which logs its own
    sent++;
    api(role, 'page-error', { message: String(e.message || e), detail: String(e.stack || at || '') }).catch(() => {});
  };
  addEventListener('error', (e) => pageError(e.error || e.message, `${e.filename}:${e.lineno}`));
  addEventListener('unhandledrejection', (e) => pageError(e.reason));

  function signIn(message) {
    onSignOut(); clearInterval(timer); voice?.cancel(); voice = shell = state = null;
    document.querySelectorAll('dialog').forEach((d) => d.close());
    if (gate) return app.replaceChildren(h('main', { class: 'gate' }, h('h1', {}, title), gate(open, message), h('p', { class: 'soft' }, h('a', { href: '/' }, 'All pages'))));
    app.replaceChildren(h('main', { class: 'gate' }, h('h1', {}, title), message && h('p', { class: 'ok' }, message),
      h('section', { class: 'card' }, h('h2', {}, 'Sign in'), form([field(userLabel, 'user', { required: true, autocomplete: 'username', ...userProps }), field('Password', 'password', { type: 'password', required: true, autocomplete: 'current-password' })], 'Sign in', async (f) => { await api(role, 'login', f); await open(); })),
      signInExtra(signIn), h('p', { class: 'soft' }, h('a', { href: '/' }, 'All pages'))));
  }

  function build() {
    const log = h('div', { class: 'log', 'aria-live': 'polite' });
    const about = h('select', { 'aria-label': 'Which opportunity this is about' });
    const pics = photos ? chatPhotos((x) => fail(x)) : null;
    const text = h('textarea', { required: !photos, maxLength: 2000, placeholder: 'Write a message', 'aria-label': 'Message', onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send.requestSubmit(); } } });
    voice = voiceInput({ h, box: text });
    const btn = h('button', { class: 'primary send' }, 'Send');
    const send = h('form', { onsubmit: async (e) => {
      e.preventDefault(); if (btn.disabled) return;
      const t = text.value, p = pics?.take() || [];
      if (!t.trim() && !p.length) return;
      voice?.cancel();
      btn.disabled = true; text.value = ''; alert.hidden = true;
      try { await api(role, 'chat', { text: t, about: about.value || undefined, photos: p.length ? p : undefined }); await refresh(); } catch (x) { text.value = t; pics?.back(p); fail(x); } finally { btn.disabled = false; text.focus(); }
    } }, text, pics && [pics.input, pics.button], voice?.button, btn);
    const main = h('div', { class: 'main' });
    const name = h('span', { class: 'who' });
    const alert = h('p', { class: 'error', role: 'alert', hidden: true });
    app.replaceChildren(h('header', { class: 'top' }, h('h1', {}, title), name, gate ? h('button', { onclick: () => signIn() }, 'Start again') : [role !== 'admin' && h('button', { onclick: () => reportProblem(state, act) }, 'Report a problem'), h('button', { onclick: async () => { await api(role, 'logout', {}); signIn(); } }, 'Sign out')]),
      h('div', { class: 'layout' }, h('div', { class: 'main' }, alert, main), h('aside', { class: 'chat' }, h('div', { class: 'head' }, h('h2', {}, 'AnnSetu, your food rescue agent'), role === 'admin' && h('label', {}, 'About', about)), log, pics?.tray, voice?.hint, send)));
    shell = { log, main, name, about, alert, last: '', lastMsg: -1 };
  }
  function fail(x) { if (x.status === 401) return signIn(gate ? x.message : 'You have been signed out. Please sign in again.'); if (shell) { shell.alert.textContent = x.message; shell.alert.hidden = false; } }
  const act = async (action, data) => { const r = await api(role, action, data); if (shell) shell.alert.hidden = true; await refresh(); return r; };
  const tryAct = (action, data) => act(action, data).catch(fail);

  function draw() {
    shell.name.textContent = who(state);
    const { messages, v: _, ...rest } = state;
    // Live locations change often. A tab that does not show them is left alone.
    const key = JSON.stringify(rest, (k, v) => (['live', 'pickup_eta', 'drop_eta', 'late'].includes(k) && !watches() ? undefined : v));
    // Leave the page alone while someone is typing in it.
    const typing = shell.main.contains(document.activeElement) && document.activeElement.matches('input,select,textarea');
    if (key !== shell.last && !typing) { shell.last = key; view(shell.main, state, { act, tryAct, redraw }); }
    if (role === 'admin') {
      const v = shell.about.value;
      shell.about.replaceChildren(h('option', { value: '' }, 'Anything'), ...state.opportunities.map((o) => h('option', { value: o.id, selected: o.id === v }, `${o.id} (${o.status})`)));
    }
    const lastId = messages.at(-1)?.id ?? 0;
    if (lastId !== shell.lastMsg) {
      shell.lastMsg = lastId;
      shell.log.replaceChildren(...(messages.length ? messages.map((m) => h('div', { class: `msg ${m.sender}` }, m.text && h('p', { class: 'pre' }, m.text), photoRow(m.photos),
        m.actions.length ? h('div', { class: 'row' }, m.actions.map((a) => h('button', { class: 'small', onclick: () => (a.type === 'report' ? reportProblem(state, act) : onAction(a, state, { act, tryAct, redraw })) }, a.label))) : null, h('time', {}, fmt(m.at)))) : [h('p', { class: 'soft' }, 'Messages about your food rescues appear here.')]));
      shell.log.scrollTop = shell.log.scrollHeight;
    }
  }
  function redraw() { view(shell.main, state, { act, tryAct, redraw }); }
  async function refresh() {
    const next = await api(role, shell && state ? `state?v=${state.v}` : 'state');
    if (!next.same) state = next;
    if (!shell) build();
    draw();
  }
  async function open() { await refresh(); clearInterval(timer); if (gate) return; timer = setInterval(() => { if (!document.hidden) refresh().catch((x) => { if (x.status === 401) fail(x); }); }, 10000); }
  open().catch((x) => signIn(x.status === 401 ? null : x.message));
}
