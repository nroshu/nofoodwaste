import { locationSharing } from './location.js';
import { h, start, form, field, select, dialog, itemRows, photoPicker, tag, facts, fmt, itemText, photoRow, safeLink, setPassword, api, whereabouts } from './common.js';

const YES_NO = [['', 'Choose'], 'Yes', 'No', 'Unsure'];

const sentInChat = (o) => o.waiting_photos > 0 && h('p', { class: 'soft' }, `${o.waiting_photos} photo${o.waiting_photos === 1 ? '' : 's'} from the chat will be added. You can add more.`);
function pickup(o, act, said = []) {
  const count = o.counted?.items || said; // what the driver told the agent
  const named = (list, i) => list.find((x) => x.food_item.toLowerCase() === i.food_item.toLowerCase());
  const items = itemRows([...o.estimated.map((e) => { const s = named(count, e); return { ...e, ...(s || {}), servings: s && s.quantity !== e.quantity ? undefined : e.servings }; }), ...count.filter((i) => !named(o.estimated, i))]);
  const photos = photoPicker('Photo of the food');
  const f = form([h('h3', {}, 'Actual quantities'), h('p', { class: 'soft' }, o.counted?.confirmed ? 'You confirmed these amounts in the chat.' : count.length ? 'These are the amounts from the chat, and the donor\'s estimates for the rest. Correct anything that is different.' : 'These are the donor\'s estimates. Correct anything that is different.'), items.el,
      h('h3', {}, 'Food check'), h('div', { class: 'fields' }, select('Cooked or packaged?', 'type', [['', 'Choose'], 'Cooked', 'Packaged', 'Unsure']), field('Time cooked, or how long ago', 'time_cooked', { required: true, placeholder: '1 hour ago, or unsure' }),
        select('Held hot or chilled?', 'held', [['', 'Choose'], 'Hot', 'Chilled', ['No', 'Neither'], 'Unsure']), select('Is the container covered?', 'covered', YES_NO), select('Does it look and smell normal?', 'normal', YES_NO)), sentInChat(o), photos.el],
    'Confirm pickup', async (f) => { await act('pickup', { id: o.id, items: items.read(), checklist: f, photos: await photos.read() }); d.close(); });
  for (const [k, v] of Object.entries(o.counted?.details || {})) if (f.elements[k]) f.elements[k].value = v; // food check answers from the chat
  const d = dialog(`Confirm pickup ${o.id}`, f);
}
function deliver(o, act) {
  const photos = photoPicker('Photo of the delivery');
  const d = dialog(`Confirm delivery ${o.id}`, h('p', {}, `Delivered to ${o.spot_name}.`), form([sentInChat(o), photos.el], 'Mark as delivered', async () => { await act('deliver', { id: o.id, photos: await photos.read() }); d.close(); }));
}

// ---------- live location ----------
const shareCard = h('section', { class: 'card' });
const sharing = locationSharing({ send: (p) => api('driver', 'location', p), stop: () => api('driver', 'location-stop', {}), changed: () => drawShare() });
let resumed = false;
function drawShare() {
  const { on, at, note } = sharing.state;
  shareCard.replaceChildren(h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Live location'), h('span', { class: `tag ${on ? 'Approved' : ''}` }, on ? 'Sharing' : 'Not sharing')),
    h('p', { class: 'soft' }, on ? `${at ? `Last sent ${fmt(at)}. ` : ''}Keep this page open on your phone. If you lock the phone or open another app, sharing pauses until you come back.`
      : 'Share it so that the nearest vehicle gets each pickup. The NGO admin sees it whenever you share. A donor sees it only while you are on their pickup.'),
    note && h('p', { class: 'error', role: 'alert' }, note) || '',
    h('div', {}, h('button', { class: on ? '' : 'primary', onclick: () => (on ? sharing.stop() : sharing.start()) }, on ? 'Stop sharing' : 'Share my live location')));
}

const job = (o, { act, tryAct }, live) => h('section', { class: 'card' },
  h('div', { class: 'row' }, h('h3', { class: 'grow' }, o.id), tag(o.status)),
  o.blocked && h('p', { class: 'error' }, 'Do not deliver this food. Please contact the NGO admin.'),
  !o.blocked && o.waiting && h('p', { class: 'note' }, 'Please hold. The NGO admin is deciding.'),
  facts([['Food', itemText(o.actual || o.estimated)], ['Donor estimated', o.actual && itemText(o.actual) !== itemText(o.estimated) && itemText(o.estimated)], ['Collect from', h('span', {}, `${o.donor_name}, ${o.pickup_location} `, safeLink(o.pickup_map, 'Map'))], ['Expected', o.status === 'Requested' && o.pickup_eta && `About ${fmt(o.pickup_eta)}`],
    ...o.drops.map((s) => ['Deliver to', h('span', {}, `${s.name}, ${s.address} ${s.pincode}. ${s.contact_name || ''} `, s.phone && h('a', { href: `tel:${s.phone}` }, s.phone), ' ', safeLink(s.map_link, 'Map'))]), ['Your location', live?.fresh && live.km !== null && whereabouts(live)], ['Drop expected', o.late !== undefined && ['Requested', 'In-Progress'].includes(o.status) && o.drop_eta && h('span', { class: o.late ? 'error' : '' }, `About ${fmt(o.drop_eta)}${o.late ? ', after the safe time' : ''}`)], ['Deliver before', fmt(o.safe_until)], ['Delivered', o.delivered_at && fmt(o.delivered_at)]]),
  photoRow(o.photos),
  h('div', { class: 'row' }, o.status === 'Requested' && !o.acked_at && h('button', { class: 'primary', onclick: () => tryAct('ack', { id: o.id }) }, 'Accept this pickup'),
    o.status === 'Requested' && h('button', { class: o.acked_at ? 'primary' : '', disabled: o.waiting || o.blocked, onclick: () => pickup(o, act) }, 'Confirm pickup'),
    o.status === 'In-Progress' && h('button', { class: 'primary', disabled: o.waiting || o.blocked, onclick: () => deliver(o, act) }, 'Confirm delivery')));

start({
  role: 'driver', title: 'Driver', photos: true, onSignOut: () => { sharing.halt(); resumed = false; }, userLabel: 'Vehicle number', userProps: { placeholder: 'TS00ZZ1001', autocapitalize: 'characters' },
  signInExtra: (done) => h('section', { class: 'card' }, h('h2', {}, 'First time, or forgot your password?'), h('p', {}, 'Ask the NGO admin for a setup code, then choose your own password.'),
    h('div', {}, h('button', { onclick: () => setPassword('driver', field('Vehicle number', 'vehicle_number', { required: true, placeholder: 'TS00ZZ1001', autocapitalize: 'characters' }), done) }, 'I have a setup code'))),
  who: (s) => `${s.me.driver} (${s.me.vehicle_number})`,
  view(main, s, tools) {
    const now = s.jobs.filter((o) => ['Requested', 'In-Progress'].includes(o.status));
    const past = s.jobs.filter((o) => !now.includes(o));
    if (s.me.sharing && !resumed) sharing.start(); // the driver was sharing before the page was reloaded
    resumed = true;
    drawShare();
    main.replaceChildren(shareCard, h('h2', {}, 'Current job'), ...(now.length ? now.map((o) => job(o, tools, s.live[o.id])) : [h('section', { class: 'card' }, h('p', {}, 'No pickup is assigned to you right now.'))]),
      ...(past.length ? [h('h2', {}, 'Past jobs'), ...past.map((o) => job(o, tools))] : []));
  },
  onAction(a, s, { act }) {
    const o = s.jobs.find((x) => x.id === a.id);
    if (a.type === 'pickup' && o?.status === 'Requested') pickup(o, act, a.items);
    if (a.type === 'deliver' && o?.status === 'In-Progress') deliver(o, act);
  },
});
