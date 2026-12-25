import { h, api, start, form, field, select, dialog, requestForm, tag, facts, fmt, usd, itemText, photoRow, safeLink, whereabouts } from './common.js';
import { reportsTab, askReport } from './reports.js';

let tab = 'approvals';
const waiting = (x) => ['Requested', 'Pending', 'In-Progress'].includes(x.status);
const table = (heads, rows) => h('div', { class: 'scroll card' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((x) => h('th', { class: x.startsWith('#') ? 'num' : '' }, x.replace('#', ''))))), h('tbody', {}, rows)));
const tr = (...cells) => h('tr', {}, cells.map((c) => (c?.num !== undefined ? h('td', { class: 'num' }, c.num) : h('td', {}, c ?? ''))));
const tokens = (c) => h('ul', { class: 'tokens' }, [['Total', c.total], ['Donor', c.donor], ['Driver', c.driver], ['Admin', c.admin], ...(c.agent.tokens ? [['Agent', c.agent]] : [])].map(([k, v]) => h('li', {}, `${k}=${v.tokens}`)), c.estimated && h('li', { class: 'soft' }, 'Estimate'));
const addedBy = (x) => (x.created_by === 'agent' ? 'Agent' : 'Admin');
const small = (label, onclick, cls = '') => h('button', { class: `small ${cls}`, onclick }, label);
const place = (x) => h('span', {}, `${x.address}, ${x.pincode} `, safeLink(x.map_link, 'Map'));

/** The vehicle on an opportunity: who, where it is now, and when it should arrive. */
const vehicleCell = (o, l) => (!o.driver_name ? 'Not assigned' : h('div', {}, h('div', {}, `${o.vehicle_number}, ${o.driver_name}`), ['Requested', 'In-Progress'].includes(o.status) && h('div', { class: 'soft' }, l && h('div', {}, whereabouts(l, true)),
  o.status === 'Requested' && o.pickup_eta && h('div', {}, `Pickup about ${fmt(o.pickup_eta)}`), o.drop_eta && h('div', { class: o.late ? 'error' : '' }, `Drop about ${fmt(o.drop_eta)}${o.late ? ', after the safe time' : ''}`))));

const placeFields = (x) => [field('Name', 'name', { required: true, value: x.name || '' }), field('Address', 'address', { required: true, value: x.address || '' }), field('Pincode', 'pincode', { required: true, pattern: '\\d{6}', value: x.pincode || '' }),
  field('Google Maps link. For exact distances, use one that has the position, such as https://maps.google.com/?q=17.4300,78.4100', 'map_link', { type: 'url', value: x.map_link || '' }), field('Contact person', 'contact_name', { value: x.contact_name || '' }), field('Phone', 'phone', { type: 'tel', value: x.phone || '' })];
const edit = (title, fields, save) => { const d = dialog(title, form([h('div', { class: 'fields' }, fields)], 'Save', async (f) => { await save(f); d.close(); })); };

const editDonor = (x, act) => edit(x.id ? `Edit ${x.id}` : 'Add a donor', placeFields(x), (f) => act('donor-save', { ...f, id: x.id }));
const editSpot = (x, act) => edit(x.id ? `Edit ${x.id}` : 'Add a hunger spot', [...placeFields(x), field('People to be fed', 'people', { type: 'number', min: 1, step: 1, required: true, value: x.people || '' })], (f) => act('spot-save', { ...f, id: x.id }));
const editVehicle = (x, act) => {
  const free = h('input', { type: 'checkbox', checked: x.id ? Boolean(x.available) : true });
  edit(x.id ? `Edit ${x.vehicle_number}` : 'Add a vehicle', [field('Complete vehicle number', 'vehicle_number', { required: true, value: x.vehicle_number || '' }), field('Driver name', 'driver', { required: true, value: x.driver || '' }), field('Phone', 'phone', { type: 'tel', value: x.phone || '' }),
    field('Last known pincode', 'last_pincode', { pattern: '\\d{6}', value: x.last_pincode || '' }), h('label', { class: 'check' }, free, 'Available for pickups'), h('p', { class: 'soft' }, 'The driver signs in with the vehicle number and a password they choose. A new vehicle or a new driver name gets a new setup code.')], async (f) => { const r = await act('vehicle-save', { ...f, id: x.id, available: free.checked }); if (r.code) showCode(r.driver, r.code, r.vehicle_number); });
};
const showCode = (name, code, vehicle) => dialog(`Setup code for ${name}`, h('p', {}, vehicle ? `Give this code to the driver of ${vehicle}. On the Driver page they choose "I have a setup code".` : 'Give this code to the donor. On the Donor page they choose "I have a setup code".'),
  h('p', {}, 'It works once, within 24 hours, to choose their own password. It is not shown again.'), h('p', { class: 'ok' }, h('strong', {}, code)));
const setupCode = (x, action, act) => act(action, { id: x.id }).then((r) => showCode(x.driver || x.name, r.code, x.vehicle_number), (e) => dialog('Could not make a code', h('p', { class: 'error' }, e.message)));

function review(o, { act }) {
  const missing = o.proof_missing;
  const open = o.status !== 'Closed';
  const d = dialog(o.id, h('div', { class: 'row' }, tag(o.status), o.proof_status && tag(o.proof_status), o.waiting && h('span', { class: 'tag Waiting' }, 'Decision waiting'), o.blocked && h('span', { class: 'tag Stopped' }, 'Do not deliver')),
    facts([['Donor', `${o.donor_name} (${o.donor_id})`], ['Pickup', o.pickup_location], ['Hunger spot', o.spot_name ? `${o.spot_name}, ${o.spot_people} people` : 'Not decided'], ['Vehicle', o.driver_name ? `${o.vehicle_number}, ${o.driver_name}` : 'Not assigned'],
      ['Hunger spot chosen by', o.spot_by], ['Driver chosen by', o.driver_by], ['About the choice', o.choice_reason],
      ['Estimated', itemText(o.estimated)], ['Actual', itemText(o.actual)], ['Ready by', fmt(o.ready_by)], ['Safe until', fmt(o.safe_until)], ['Picked up', fmt(o.pickedup_at)], ['Delivered', fmt(o.delivered_at)], ['Same as', o.duplicate_of], ['Closure reason', o.closure_reason], ['Notes', o.notes && h('span', { class: 'pre' }, o.notes)]]),
    photoRow(o.photos),
    open && h('section', { class: 'card' }, h('h3', {}, 'Close'), missing.length ? h('p', { class: 'note' }, `Proof is missing: ${missing.join(', ')}. A reason is needed, and this won't count in the confirmed totals.`) : h('p', {}, 'All proof is on record.'),
      form([missing.length ? field('Reason', 'reason', { required: true }) : field('People fed, as reported by the hunger spot', 'people_fed', { type: 'number', min: 0, step: 1, required: true })], missing.length ? 'Close without proof' : 'Close',
        async (f) => { await act('close', { id: o.id, reason: f.reason, people_fed: f.people_fed === undefined ? undefined : Number(f.people_fed) }); d.close(); })),
    open && h('details', {}, h('summary', {}, 'Change status or delete'), h('div', { class: 'main' },
      form([select('Status', 'status', ['Requested', 'In-Progress', 'Delivered'].filter((s) => s !== o.status)), field('Reason', 'reason', { required: true })], 'Change status', async (f) => { await act('override', { id: o.id, ...f }); d.close(); }, { cls: '' }),
      o.status === 'Requested' && !o.waiting && form([], 'Choose hunger spot and vehicle again', async () => { await act('rematch', { id: o.id }); d.close(); }, { cls: '' }),
      form([field('Reason for deleting', 'reason', { required: true })], `Delete ${o.id} permanently`, async (f) => { await act('delete', { id: o.id, ...f }); d.close(); }, { cls: 'danger' }))));
}

// ---------- logs ----------
let logs = null, level = '', logBox = null;
const LEVELS = [['', 'Errors, warnings and notices'], ['Error', 'Errors: something in the app failed'], ['Warning', 'Warnings: sign-in problems, or the AI not answering'], ['Notice', 'Notices: something the app did not allow']];
const resolve = (i, act) => { const d = dialog(`Resolve ${i.ref}`, facts([['From', i.who], ['About', i.opportunity_id], ['Problem', h('span', { class: 'pre' }, i.text)]]),
  form([h('label', {}, 'Your answer, which they will see in their chat', h('textarea', { name: 'note', required: true, maxLength: 500, rows: 3 }))], 'Send and mark resolved', async (f) => { await act('issue-resolve', { id: i.id, note: f.note }); d.close(); })); };
const logDetail = (l) => dialog(`${l.level} ${l.ref}`, facts([['What happened', l.message], ['Who', l.who], ['Doing', l.action], ['Where', l.source], ['Times', String(l.n)], ['First', fmt(l.first_at)], ['Last', fmt(l.last_at)]]), l.detail && h('div', {}, h('h3', {}, 'Technical details'), h('pre', { class: 'trace' }, l.detail)));
function saveCsv(name, rows) {
  const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`; // a leading = could run as a formula in a spreadsheet
  const url = URL.createObjectURL(new Blob(['\ufeff', rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function saveLogs() {
  const time = (t) => (t ? new Date(t).toISOString() : '');
  saveCsv('annsetu-logs.csv', [['Reference', 'Kind', 'Last time', 'Times', 'Who', 'Doing', 'What happened', 'Details'], ...logs.issues.map((i) => [i.ref, `Problem, ${i.status}`, time(i.created_at), 1, i.who, i.opportunity_id, i.text, i.note]), ...logs.logs.map((l) => [l.ref, l.level, time(l.last_at), l.n, l.who, l.action, l.message, l.detail])]);
}
function drawLogs(t) {
  const shown = logs.logs.filter((l) => !level || l.level === level);
  logBox.replaceChildren(
    h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'App health'), h('span', { class: `tag ${logs.health.ok ? 'Approved' : 'Waiting'}` }, logs.health.ok ? 'Working normally' : 'Needs a look'), h('button', { class: 'small', onclick: () => loadLogs(t) }, 'Refresh')),
      facts(logs.health.checks.map((c) => [c.name, h('span', { class: c.ok ? '' : 'error' }, c.at ? `${c.text} ${fmt(c.at)}` : c.text)])), h('p', { class: 'soft' }, `Checked ${fmt(logs.now)}`)),
    h('h2', {}, 'Problems reported by donors and drivers'),
    logs.issues.length ? table(['ID', 'When', 'From', 'About', 'Problem', 'Status', ''], logs.issues.map((i) => tr(i.ref, fmt(i.created_at), i.who, i.opportunity_id || 'The app, or something else', h('div', {}, h('span', { class: 'pre' }, i.text), i.note && h('p', { class: 'soft' }, `Your answer: ${i.note}`)), h('span', { class: `tag ${i.status === 'Open' ? 'Waiting' : 'Approved'}` }, i.status), i.status === 'Open' && small('Resolve', () => resolve(i, t.act))))) : h('section', { class: 'card' }, h('p', {}, 'Nobody has reported a problem.')),
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Errors and warnings'), logs.logs.some((l) => l.level === 'Error' && !l.checked) && small('Mark errors as seen', () => t.tryAct('logs-checked', {})), small('Download logs', saveLogs)),
    h('select', { 'aria-label': 'Show', onchange: (e) => { level = e.target.value; drawLogs(t); } }, LEVELS.map(([v, x]) => h('option', { value: v, selected: v === level }, x))),
    shown.length ? table(['ID', 'Kind', 'Last time', '#Times', 'Who', 'What happened', ''], shown.map((l) => tr(l.ref, h('span', { class: `tag ${{ Error: 'Stopped', Warning: 'Waiting' }[l.level] || ''}` }, l.level === 'Error' && !l.checked ? 'New error' : l.level), fmt(l.last_at), { num: l.n }, l.who, l.message, small('Details', () => logDetail(l))))) : h('section', { class: 'card' }, h('p', {}, 'Nothing recorded.')),
    h('details', {}, h('summary', {}, 'Recent activity: who did what'), table(['When', 'Who', 'What', 'Details'], logs.activity.map((a) => tr(fmt(a.created_at), a.who, a.action, a.detail)))));
}
async function loadLogs(t) {
  const box = logBox;
  try { const next = await api('admin', 'logs', {}); if (box !== logBox) return; logs = next; drawLogs(t); } catch (e) { if (box === logBox) box.replaceChildren(h('p', { class: 'error' }, e.message)); }
}

const views = {
  reports: (s) => reportsTab({ saveCsv, donors: s.donors }),
  logs(s, t) {
    logBox = h('div', { class: 'main' }, h('p', { class: 'soft' }, 'Loading the logs.'));
    if (logs) drawLogs(t);
    loadLogs(t);
    return [logBox];
  },
  approvals(s, t) {
    const open = s.approvals.filter((a) => a.status === 'open');
    const donors = s.donors.filter((x) => ['Requested', 'Pending'].includes(x.status));
    const spots = s.spots.filter(waiting);
    const approved = s.spots.filter((x) => x.status === 'Approved');
    const cards = [
      ...open.map((a) => {
        const other = h('select', { 'aria-label': 'Another hunger spot' }, h('option', { value: '' }, 'Another hunger spot'), approved.map((x) => h('option', { value: x.id }, `${x.name}, ${x.people} people`)));
        return h('section', { class: 'card' }, h('h3', {}, a.title[0].toUpperCase() + a.title.slice(1)), facts([['What the agent knows', a.knows], a.plan && ["The agent's plan", a.plan], ['What it does not know', a.unknown]]),
          h('div', { class: 'row' }, a.options.map((label, i) => h('button', { class: i ? '' : 'primary', onclick: () => t.tryAct('decide', { id: a.id, option: i }) }, label))),
          ['match', 'mismatch'].includes(a.kind) && h('div', { class: 'row' }, h('div', { class: 'grow' }, other), h('button', { onclick: () => other.value && t.tryAct('decide', { id: a.id, spot_id: other.value }) }, 'Use this one')));
      }),
      ...donors.map((x) => h('section', { class: 'card' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, `Donor registration: ${x.name} (${x.id})`), tag(x.status)), facts([['Address', place(x)], ['Contact', [x.contact_name, x.phone].filter(Boolean).join(', ')]]),
        h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => t.tryAct('donor-status', { id: x.id, status: 'Approved' }) }, 'Approve'), h('button', { onclick: () => editDonor(x, t.act) }, 'Edit'), h('button', { class: 'danger', onclick: () => t.tryAct('donor-status', { id: x.id, status: 'Rejected' }) }, 'Reject')))),
      ...spots.map((x) => { const next = x.status === 'In-Progress' ? 'Approved' : 'In-Progress'; return h('section', { class: 'card' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, `Hunger spot: ${x.name} (${x.id})`), tag(x.status)), facts([['Address', place(x)], ['People to be fed', String(x.people)], ['Contact', [x.contact_name, x.phone].filter(Boolean).join(', ')]]),
        h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => t.tryAct('spot-status', { id: x.id, status: next }) }, next === 'Approved' ? 'Approve' : 'Start checking'), h('button', { onclick: () => editSpot(x, t.act) }, 'Edit'), h('button', { class: 'danger', onclick: () => t.tryAct('spot-status', { id: x.id, status: 'Rejected' }) }, 'Reject'))); }),
    ];
    return cards.length ? cards : [h('section', { class: 'card' }, h('p', {}, 'Nothing is waiting for you.'))];
  },
  opportunities: (s, t) => [h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { onclick: () => { const d = dialog('Add a food request for a donor', requestForm(async (f) => {
    const r = await t.act('request', f);
    if (r.status === 'missing') throw new Error(`Still needed: ${r.missing.join('; ')}.`);
    if (r.status === 'duplicate') throw new Error(`This looks the same as ${r.of}. The donor has been left a question to confirm whether it is a new batch.`);
    d.close();
  }, [select('Donor', 'donor_id', s.donors.filter((x) => x.status === 'Approved').map((x) => [x.id, `${x.name} (${x.id})`]))])); } }, 'Add a request')),
  s.opportunities.length ? table(['ID', 'Status', 'Donor', 'Food', 'Hunger spot', 'Vehicle', 'Safe until', 'Token usage', ''], s.opportunities.map((o) => tr(o.id, h('span', {}, tag(o.status), ' ', o.waiting && h('span', { class: 'tag Waiting' }, 'Decision waiting')), o.donor_name, itemText(o.actual || o.estimated), o.choosing ? 'Choosing now' : o.spot_name || 'Not decided', vehicleCell(o, s.live.jobs[o.id]), fmt(o.safe_until), tokens(o.cost), small('Open', () => review(o, t))))) : h('section', { class: 'card' }, h('p', {}, 'No food requests yet.'))],
  donors: (s, t) => [h('div', { class: 'row' }, h('p', { class: 'soft grow' }, 'Passwords are never shown. A setup code lets a donor choose their own.'), h('button', { onclick: () => editDonor({}, t.act) }, 'Add a donor')),
    table(['ID', 'Name', 'Address', 'Contact', 'Status', 'Added by', 'Password', ''], s.donors.map((x) => tr(x.id, x.name, place(x), [x.contact_name, x.phone].filter(Boolean).join(', '), tag(x.status), addedBy(x), x.has_password ? 'Set' : 'Not set', h('div', { class: 'row' }, small('Edit', () => editDonor(x, t.act)), small('Setup code', () => setupCode(x, 'donor-code', t.act)),
      x.status === 'Approved' ? small('Suspend', () => t.tryAct('donor-status', { id: x.id, status: 'Requested' }), 'danger') : small('Approve', () => t.tryAct('donor-status', { id: x.id, status: 'Approved' }))))))],
  spots: (s, t) => [h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { onclick: () => editSpot({}, t.act) }, 'Add a hunger spot')),
    table(['ID', 'Name', 'Address', '#People', 'Contact', 'Status', 'Added by', ''], s.spots.map((x) => { const next = { Requested: 'In-Progress', Pending: 'In-Progress', Rejected: 'In-Progress', 'In-Progress': 'Approved', Approved: 'Requested' }[x.status]; return tr(x.id, x.name, place(x), { num: x.people }, [x.contact_name, x.phone].filter(Boolean).join(', '), tag(x.status), addedBy(x), h('div', { class: 'row' }, small('Edit', () => editSpot(x, t.act)), small({ 'In-Progress': 'Start checking', Approved: 'Approve', Requested: 'Suspend' }[next], () => t.tryAct('spot-status', { id: x.id, status: next })))); }))],
  vehicles: (s, t) => [h('div', { class: 'row' }, h('p', { class: 'soft grow' }, 'Passwords are never shown. A setup code lets a driver choose their own.'), h('button', { onclick: () => editVehicle({}, t.act) }, 'Add a vehicle')),
    table(['Vehicle', 'Driver', 'Phone', 'Now', 'Live location', 'Last pincode', 'Added by', 'Password', ''], s.vehicles.map((x) => tr(x.vehicle_number, x.driver, x.phone, x.busy ? 'On a job' : x.available ? 'Free' : 'Not available', whereabouts(s.live.vehicles[x.id]) || 'Not shared', x.last_pincode || 'Not known', addedBy(x), x.has_password ? 'Set' : 'Not set', h('div', { class: 'row' }, small('Edit', () => editVehicle(x, t.act)), small('Setup code', () => setupCode(x, 'driver-code', t.act))))))],
  distances: (s, t) => [h('section', { class: 'card' }, h('p', {}, 'The agent uses these to find the nearest hunger spot and to check that food arrives in time. Starter estimates are approximate: please correct them.'),
    form([h('div', { class: 'fields' }, field('From pincode', 'a', { required: true, pattern: '\\d{6}' }), field('To pincode', 'b', { required: true, pattern: '\\d{6}' }), field('Distance in km', 'km', { type: 'number', min: 0.1, step: 'any', required: true }))], 'Save distance', async (f, el) => { document.activeElement.blur(); await t.act('distance-save', f); el.reset(); })),
  table(['From', 'To', '#Km', 'Source'], s.distances.map((x) => tr(x.a, x.b, { num: x.km }, x.source)))],
  costs(s) {
    const cell = (c) => ({ num: `${c.tokens} · ${usd(c.cost)}` });
    return [h('section', { class: 'card' }, h('p', {}, s.reader === 'claude' ? 'Tokens and costs come from each Claude reply. A message that Claude could not read is estimated from its length.' : s.reader === 'cloudflare' ? 'Cloudflare AI reads the messages that the app\'s own text matching is unsure of. Its costs come from each reply and are covered by Cloudflare\'s free daily units. The other messages are not charged: their cost is an estimate from message length at Claude\'s prices.' : 'No AI is connected, so nothing is charged. These are estimates from message length at the configured prices.'), h('p', { class: 'soft' }, 'Chat messages use tokens. With an AI connected, so does choosing a hunger spot and driver, shown under Agent.')),
      s.opportunities.length ? table(['ID', 'Status', '#Total', '#Donor', '#NGO admin', '#Driver', '#Agent', ''], s.opportunities.map((o) => tr(o.id, tag(o.status), cell(o.cost.total), cell(o.cost.donor), cell(o.cost.admin), cell(o.cost.driver), cell(o.cost.agent), o.cost.estimated ? 'Estimate' : ''))) : null].filter(Boolean);
  },
  account: (s, t) => [h('section', { class: 'card' }, h('h3', {}, 'Change password'), form([h('div', { class: 'fields' }, field('Current password', 'current', { type: 'password', required: true, autocomplete: 'current-password' }), field('New password, at least 10 characters', 'password', { type: 'password', required: true, minLength: 10, autocomplete: 'new-password' }))], 'Change password', (f) => t.act('password', f)))],
};
const TABS = [['approvals', 'Approvals'], ['opportunities', 'Opportunities'], ['reports', 'Reports'], ['donors', 'Donors'], ['spots', 'Hunger spots'], ['vehicles', 'Vehicles and drivers'], ['distances', 'Distances'], ['costs', 'Costs'], ['logs', 'Logs'], ['account', 'Account']];

start({
  role: 'admin', title: 'NGO admin', watches: () => ['opportunities', 'vehicles'].includes(tab), userLabel: 'Username', who: () => 'Signed in as admin',
  view(main, s, t) {
    const count = s.approvals.filter((a) => a.status === 'open').length + s.donors.filter((x) => ['Requested', 'Pending'].includes(x.status)).length + s.spots.filter(waiting).length;
    const alerts = s.alerts.open_problems + s.alerts.new_errors;
    const x = s.totals;
    const stat = (label, big, sub) => h('div', {}, h('span', { class: 'soft' }, label), h('strong', {}, big), h('span', { class: 'soft' }, sub));
    main.replaceChildren(...[...(s.default_password ? [h('p', { class: 'note' }, 'You are using the starting password. Change it on the Account tab before anyone else can reach this page.')] : []),
      tab !== 'reports' && h('div', { class: 'stats' }, stat('Food rescued', `${x.confirmed_kg} kg`, `${x.estimated_kg} kg estimated`), stat('People fed', String(x.confirmed_people), `${x.estimated_people} estimated`), stat('Closed without proof', String(x.without_proof), 'Not in the confirmed totals'), stat('Escalated to you', String(x.escalated), 'All time')),
      h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': String(id === tab), onclick: () => { tab = id; t.redraw(); } }, id === 'approvals' && count ? `${label} (${count})` : id === 'logs' && alerts ? `${label} (${alerts})` : label))),
      ...views[tab](s, t)].filter(Boolean));
  },
  onAction(a, s, t) {
    if (a.type === 'approval') { tab = 'approvals'; t.redraw(); }
    if (a.type === 'tab') { tab = a.tab; if (a.report) askReport(a.report); t.redraw(); }
    if (a.type === 'opportunity') { const o = s.opportunities.find((x) => x.id === a.id); if (o) review(o, t); }
    if (a.type === 'say') {
      const latest = s.messages.flatMap((m) => m.actions).filter((x) => x.type === 'say').at(-1);
      if (latest?.id === a.id) t.tryAct('chat', { text: a.text }); else dialog('Already answered', h('p', {}, 'That question is no longer waiting. Please use the latest message.'));
    }
    if (a.type === 'donor-code') { const d = s.donors.find((x) => x.id === a.id); if (d) setupCode(d, 'donor-code', t.act); }
    if (a.type === 'driver-code') { const v = s.vehicles.find((x) => x.id === a.id); if (v) setupCode(v, 'driver-code', t.act); }
    if (a.type === 'donor-status') t.tryAct('donor-status', { id: a.id, status: a.status });
    if (a.type === 'spot-status') t.tryAct('spot-status', { id: a.id, status: a.status });
  },
});
