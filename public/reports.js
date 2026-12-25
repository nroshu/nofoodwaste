// The Reports tab on the NGO admin page.
import { h, api, facts } from './common.js';

let report = null, want = { period: 'week', audience: 'team' }, box = null, asked = 0;
const PERIODS = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['year', 'Yearly']];
/** Reports are kept, so times carry the year, and are in the NGO's time zone wherever they are opened. */
const fmt = (ms) => (ms ? new Date(ms).toLocaleString('en-IN', { timeZone: report.zone, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not yet');
const num = (n) => n.toLocaleString('en-IN');
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const askReport = (which) => { want = { ...which, audience: 'team' }; report = null; };

/** One series of columns. Each can be hovered or reached with the keyboard, and all numbers are in the table below. */
function columns(title, unit, rows, key) {
  const top = Math.max(...rows.map((r) => r[key])), pow = 10 ** Math.floor(Math.log10(top || 1)), max = top ? [1, 2, 4, 6, 8, 10].map((x) => x * pow).find((x) => x >= top) : 1;
  const best = rows.find((r) => r[key] === top), every = rows.length > 12 ? 5 : 1;
  const tip = h('p', { class: 'tip', 'aria-live': 'polite' }, top ? `Highest: ${best.name}, ${num(top)} ${unit}` : 'Nothing in this period.');
  const rest = tip.textContent, tell = (r) => () => { tip.textContent = r.future ? `${r.name}: still to come` : `${r.name}: ${num(r[key])} ${unit}, ${plural(r.deliveries, 'delivery', 'deliveries')}`; }, clear = () => { tip.textContent = rest; };
  return h('section', { class: 'card' }, h('h3', {}, title), tip, h('div', { class: 'chart', role: 'group', 'aria-label': title },
    h('div', { class: 'axis' }, h('span', {}, num(max)), h('span', {}, num(max / 2)), h('span', {}, '0')),
    h('div', { class: 'plot' }, rows.map((r, i) => {
      const bar = h('i', {}); bar.style.height = `${(r[key] / max) * 100}%`;
      return h('div', { class: 'col', tabIndex: 0, role: 'img', 'aria-label': `${r.name}: ${num(r[key])} ${unit}`, onmouseenter: tell(r), onfocus: tell(r), onclick: tell(r), onmouseleave: clear, onblur: clear }, h('div', {}, bar), h('span', {}, i % every === 0 || rows.length <= 12 ? r.label : ''));
    }))));
}

const COLS = { requests: 'Requests', deliveries: 'Deliveries', kg: 'Food, kg', people: 'People fed', amount: 'Amount', unit: 'Unit' };
function breakdown(title, first, rows, keys, empty) {
  const top = Math.max(1, ...rows.map((r) => r.kg || 0));
  const kg = (r) => { const bar = h('i', { class: 'share' }); bar.style.width = `${(r.kg / top) * 100}%`; return h('td', { class: 'num withbar' }, num(r.kg), bar); };
  return h('section', { class: 'card' }, h('h3', {}, title), rows.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, first), keys.map((k) => h('th', { class: k === 'unit' ? '' : 'num' }, COLS[k])))),
    h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, r.name), keys.map((k) => (k === 'kg' ? kg(r) : k === 'unit' ? h('td', {}, r.unit) : h('td', { class: 'num' }, num(r[k]))))))))) : h('p', { class: 'soft' }, empty));
}

const AUDIENCES = [['team', 'NGO team'], ['donor', 'Donors'], ['regulator', 'Food safety regulators, such as FSSAI']];
const title = (r) => (r.audience === 'regulator' ? 'Food safety report' : r.audience === 'donor' ? (r.donor ? `Food rescued from ${r.donor.name}` : 'Food rescued with our donors') : 'Food rescue report');
const NOT_OFFICIAL = 'This is AnnSetu\'s own record, not an official FSSAI form. The table shows how it compares with the record list in Schedule II of the FSSAI surplus food regulations, 2019. Check the official text before you submit it.';
/** Schedule II of the Food Safety and Standards (Recovery and Distribution of Surplus Food) Regulations, 2019, in our own words. */
const SCHEDULE = [['Food donor, name and address', 'Yes', ''], ['Distribution organisation, name and address', 'No', 'Add your NGO\'s name and address'], ['Donation date', 'Yes', 'The time it was collected'], ['Name of the food', 'Yes', ''], ['Batch number', 'No', ''],
  ['Date made', 'In part', 'The time cooked, as the driver was told'], ['Best before or expiry date', 'In part', 'The safe until time the donor gave'], ['Quantity donated', 'Yes', 'As the driver counted it'], ['Temperature of the food', 'No', 'Only whether it was held hot or chilled'],
  ['Quantity distributed', 'In part', 'Not counted again at delivery'], ['Area where it was distributed', 'Yes', 'The hunger spot\'s address'], ['Date distributed', 'Yes', 'The time it was delivered']];
const checkCells = (c) => (c ? [c.type, c.time_cooked, c.held, c.covered, c.normal] : ['Not recorded', '', '', '', '']);

function sheet(r) {
  const top = [['AnnSetu', title(r)], ['Period', r.label], ['Made', fmt(r.at)], []], part = (name, head, rows) => [[], [name], head, ...rows];
  if (r.safety) {
    const t = r.safety.totals;
    return [...top, ['Collections', t.collections], ['Food collected, kg', t.kg], ['With a food check on record', t.checked], ['With a food check concern', t.concerns], ['Stopped, not delivered', t.stopped], ['Delivered in time', t.in_time], ['Delivered after the safe time', t.late], [NOT_OFFICIAL],
      ...part('Compared with FSSAI Schedule II', ['Record', 'In this report', 'Note'], SCHEDULE),
      ...part('Every collection', ['ID', 'Donor', 'Collected from', 'Food', 'Cooked or packaged', 'Time cooked', 'Held hot or chilled', 'Covered', 'Looks and smells normal', 'Collected', 'Safe until', 'Delivered', 'Delivered to', 'Vehicle', 'Outcome', 'Decisions by a person', 'Closed without proof'],
        r.safety.list.map((x) => [x.id, x.donor, x.place, x.food, ...checkCells(x.check), fmt(x.collected), fmt(x.safe_until), x.delivered ? fmt(x.delivered) : '', x.delivered ? x.area || x.spot : '', x.vehicle, x.outcome, x.decisions.join('; '), x.no_proof ? 'Yes' : '']))];
  }
  const t = r.totals;
  return [...top, ['Food delivered, kg', t.kg], ['Food not weighed', t.other.join('; ')], ['People fed', t.people], ['Deliveries', t.deliveries], ['Requests received', t.requests],
    ...(r.audience === 'team' ? [['Donors whose food was delivered', t.donors], ['Average minutes from pickup to delivery', t.minutes], ['Closed without proof, not counted', t.without_proof]] : []), ['Hunger spots served', t.spots], ['Delivered within the safe time, %', t.on_time], ['Deliveries still to be closed', t.unchecked],
    ...(r.donors ? part('Donors', ['Donor', 'Requests', 'Deliveries', 'Food, kg', 'People fed'], r.donors.map((x) => [x.name, x.requests, x.deliveries, x.kg, x.people])) : []),
    ...(r.rescues ? part('Each rescue', ['ID', 'Delivered', 'Food', 'Hunger spot', 'People fed'], r.rescues.map((x) => [x.id, fmt(x.at), x.food, x.spot, x.people])) : []),
    ...part('Hunger spots', ['Hunger spot', 'Deliveries', 'Food, kg', 'People fed'], r.spots.map((x) => [x.name, x.deliveries, x.kg, x.people])),
    ...(r.drivers ? part('Drivers', ['Driver', 'Deliveries', 'Food, kg', 'People fed'], r.drivers.map((x) => [x.name, x.deliveries, x.kg, x.people])) : []),
    ...part('Food', ['Food', 'Amount', 'Unit', 'Deliveries'], r.foods.map((x) => [x.name, x.amount, x.unit, x.deliveries])),
    ...(r.trend.length ? part('Over time', ['Date', 'Deliveries', 'Food, kg', 'People fed'], r.trend.filter((x) => !x.future).map((x) => [x.name, x.deliveries, x.kg, x.people])) : [])];
}

const stat = (label, big, sub) => h('div', {}, h('span', { class: 'soft' }, label), h('strong', {}, big), h('span', { class: 'soft' }, sub));

function safetyBody(r) {
  const t = r.safety.totals, answer = (c, k) => (c[k] === 'Yes' || (k === 'held' && ['Hot', 'Chilled'].includes(c[k])) ? c[k] : h('strong', {}, c[k]));
  return [h('div', { class: 'stats' }, stat('Collections', num(t.collections), `${num(t.kg)} kg of weighed food`), stat('Food checks on record', `${num(t.checked)} of ${num(t.collections)}`, `${num(t.concerns)} with a concern`), stat('Stopped', num(t.stopped), 'Not delivered, decided by a person'),
    stat('Delivered in time', num(t.in_time), 'Before the safe until time'), stat('Delivered late', num(t.late), 'After the safe until time')),
  h('section', { class: 'card' }, h('h3', {}, 'Compared with the FSSAI record list'), h('p', {}, NOT_OFFICIAL), h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Record', 'In this report', 'Note'].map((x) => h('th', {}, x)))), h('tbody', {}, SCHEDULE.map(([a, b, c]) => h('tr', {}, h('td', {}, a), h('td', {}, b === 'Yes' ? b : h('strong', {}, b)), h('td', {}, c))))))),
  h('h3', {}, 'Every collection'),
  ...(r.safety.list.length ? r.safety.list.map((x) => h('section', { class: 'card' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, `${x.id}: ${x.food || 'Food not recorded'}`), h('span', { class: `tag ${x.outcome === 'Delivered in time' ? 'Approved' : /^(?:Stopped|Delivered after)/.test(x.outcome) ? 'Stopped' : 'Waiting'}` }, x.outcome)),
    facts([['Donor', `${x.donor}, ${x.place}`], ['Food check', x.check ? h('span', {}, x.check.type === 'Unsure' ? h('strong', {}, 'Unsure if cooked or packaged') : x.check.type, `, time cooked: ${x.check.time_cooked}. Held hot or chilled: `, answer(x.check, 'held'), '. Covered: ', answer(x.check, 'covered'), '. Looks and smells normal: ', answer(x.check, 'normal'), '.') : 'Not recorded'],
      ['Collected', fmt(x.collected)], ['Safe until', fmt(x.safe_until)], ['Delivered', x.delivered ? `${fmt(x.delivered)}, to ${x.area || x.spot}` : 'No delivery recorded'], ['Vehicle', x.vehicle], ['Decided by a person', x.decisions.join('. ')], ['Proof', x.no_proof && 'Closed without complete proof']]))) : [h('section', { class: 'card' }, h('p', {}, 'No food was collected in this period.'))]),
  h('p', { class: 'soft' }, `Every collection in the period is listed, including food that was stopped. The food check is what the driver answered at pickup, and the safe until time is what the donor gave. Made ${fmt(r.at)}.`)];
}

function impactBody(r) {
  const t = r.totals, team = r.audience === 'team', over = r.period === 'year' ? 'each month' : 'each day';
  const was = (n, unit) => `${r.previous.label}: ${num(n)}${unit}`;
  const by = (one, many) => (t.unchecked === 1 ? one : many);
  return [h('div', { class: 'stats' }, stat('Food delivered', `${num(t.kg)} kg`, was(r.previous.kg, ' kg')), stat('People fed', num(t.people), was(r.previous.people, '')), stat('Deliveries', num(t.deliveries), was(r.previous.deliveries, '')),
    !r.donor && stat('Donors', num(t.donors), `${plural(t.requests, 'request')} received`), stat('Hunger spots served', num(t.spots), 'With at least one delivery'),
    stat('Within the safe time', t.on_time === null ? 'None yet' : `${t.on_time}%`, team && t.minutes !== null ? `About ${plural(t.minutes, 'minute')} from pickup to delivery` : 'Of deliveries')),
  t.other.length && h('p', {}, `Also delivered, not weighed: ${t.other.join(', ')}.`),
  t.unchecked && h('p', { class: `note${team ? ' noprint' : ''}` }, `${plural(t.unchecked, 'delivery is', 'deliveries are')} not closed yet. The people fed are added when ${team ? `you close ${by('it', 'them')}` : `the NGO has checked ${by('it', 'them')}`}.`),
  ...(r.trend.length ? [h('div', { class: 'charts' }, columns(`Food delivered ${over}, in kg`, 'kg', r.trend, 'kg'), columns(`People fed ${over}`, 'people', r.trend, 'people')),
    h('details', { class: 'noprint' }, h('summary', {}, 'The same numbers as a table'), h('div', { class: 'scroll card' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Date'), ['Deliveries', 'Food, kg', 'People fed'].map((x) => h('th', { class: 'num' }, x)))), h('tbody', {}, r.trend.filter((x) => !x.future).map((x) => h('tr', {}, h('td', {}, x.name), [x.deliveries, x.kg, x.people].map((v) => h('td', { class: 'num' }, num(v)))))))))] : []),
  r.donors && breakdown('Food by donor', 'Donor', r.donors, ['requests', 'deliveries', 'kg', 'people'], 'No requests or deliveries in this period.'),
  r.rescues?.length && h('section', { class: 'card' }, h('h3', {}, 'Each rescue'), h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['ID', 'Delivered', 'Food', 'Hunger spot'].map((x) => h('th', {}, x)), h('th', { class: 'num' }, 'People fed'))), h('tbody', {}, r.rescues.map((x) => h('tr', {}, [x.id, fmt(x.at), x.food, x.spot].map((v) => h('td', {}, v)), h('td', { class: 'num' }, x.people === null ? 'Being checked' : num(x.people)))))))),
  breakdown(r.donor ? 'Where the food went' : 'Food by hunger spot', 'Hunger spot', r.spots, ['deliveries', 'kg', 'people'], 'No deliveries in this period.'),
  r.drivers && breakdown('Deliveries by driver', 'Driver', r.drivers, ['deliveries', 'kg', 'people'], 'No deliveries in this period.'),
  breakdown('Kinds of food', 'Food', r.foods, ['amount', 'unit', 'deliveries'], 'No deliveries in this period.'),
  h('p', { class: 'soft' }, `A rescue counts on the day its food was delivered, with the amounts the driver counted. People fed is the number the hunger spot reported. ${team && t.without_proof ? `${plural(t.without_proof, 'request')} closed without proof in this period ${t.without_proof === 1 ? 'is' : 'are'} not counted. ` : 'Anything closed without proof is not counted. '}Made ${fmt(r.at)}.`)];
}

function draw(tools) {
  const r = report, go = (w) => { want = { ...want, ...w }; load(tools); };
  const pick = (label, options, value, onpick) => h('label', { class: 'pick' }, label, h('select', { onchange: (e) => { const v = e.target.value; e.target.blur(); onpick(v); } }, options.map(([id, name]) => h('option', { value: id, selected: id === value }, name))));
  box.replaceChildren(...[
    h('div', { class: 'row noprint' }, pick('Report for', AUDIENCES, r.audience, (audience) => go({ audience, donor_id: undefined })),
      r.audience === 'donor' && pick('Donor', [['', 'All donors together, no names'], ...tools.donors.map((d) => [d.id, `${d.name} (${d.id})`])], r.donor?.id || '', (id) => go({ donor_id: id || undefined })), h('span', { class: 'spacer' }),
      h('button', { onclick: () => tools.saveCsv(`annsetu-${r.audience}-${r.donor ? `${r.donor.id}-` : ''}${r.period}-${r.date}.csv`, sheet(r)) }, 'Download for Excel'), h('button', { onclick: () => window.print() }, 'Print or save as PDF')),
    h('div', { class: 'row noprint' }, h('div', { class: 'row grow', role: 'group', 'aria-label': 'Report period' }, PERIODS.map(([id, label]) => h('button', { class: r.period === id ? 'primary' : '', 'aria-pressed': String(r.period === id), onclick: () => go({ period: id, date: r.ongoing ? undefined : r.date }) }, label))),
      h('label', { class: 'pick' }, 'Go to date', h('input', { type: 'date', value: r.date, max: r.today, min: '2020-01-01', onchange: (e) => { if (e.target.value) { const date = e.target.value; e.target.blur(); go({ date }); } } })),
      h('button', { 'aria-label': `Previous ${r.period}`, onclick: () => go({ date: r.previous_date }) }, 'Previous'), h('button', { 'aria-label': `Next ${r.period}`, disabled: !r.next_date, onclick: () => go({ date: r.next_date }) }, 'Next')),
    h('div', {}, h('h2', {}, title(r)), h('p', {}, `${r.label}${r.ongoing ? ', so far' : ''}`), h('p', { class: 'soft printonly' }, 'AnnSetu, the food rescue agent')),
    ...(r.safety ? safetyBody(r) : impactBody(r))].filter(Boolean));
}

async function load(tools) {
  const mine = ++asked, here = box;
  try { const next = await api('admin', 'report', want); if (mine !== asked || here !== box) return; report = next; draw(tools); } catch (e) { if (mine === asked && here === box) box.prepend(h('p', { class: 'error' }, e.message)); }
}

/** tools: { saveCsv, donors } */
export function reportsTab(tools) {
  box = h('div', { class: 'main report' }, h('p', { class: 'soft' }, 'Loading the report.'));
  if (report) draw(tools);
  load(tools);
  return [box];
}
