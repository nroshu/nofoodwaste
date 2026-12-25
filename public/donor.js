import { currentPosition } from './location.js';
import { h, api, start, form, field, dialog, requestForm, tag, facts, fmt, whereabouts, itemText, photoRow, newPassword, setPassword } from './common.js';

function register(done) {
  const map = field('Google Maps link', 'map_link', { type: 'url' }), note = h('p', { class: 'soft' }, 'Use this only if you are at the pickup place now. It helps the driver find you.');
  const here = h('button', { type: 'button', class: 'small', onclick: async () => {
    here.disabled = true; note.textContent = 'Finding your location.';
    try { const p = await currentPosition(); map.querySelector('input').value = `https://maps.google.com/?q=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`; note.textContent = 'Your current location is filled in.'; } catch (e) { note.textContent = e.message; } finally { here.disabled = false; }
  } }, 'Use my current location');
  const d = dialog('Register as a donor', form([h('div', { class: 'fields' },
    field('Organisation name', 'name', { required: true, maxLength: 120 }), field('Address', 'address', { required: true, maxLength: 300 }),
    field('Pincode', 'pincode', { required: true, pattern: '\\d{6}', inputMode: 'numeric', title: '6 digits' }), h('div', {}, map, here, note),
    field('Contact person', 'contact_name', { maxLength: 80 }), field('Phone', 'phone', { type: 'tel', required: true, maxLength: 20 }), newPassword())], 'Send registration', async (f) => {
    const { id } = await api('donor', 'register', f);
    d.close();
    done(`Your Donor ID is ${id}. Please note it down: you sign in with it. You can sign in after the NGO admin approves your registration.`);
  }));
}

const request = (act) => {
  const d = dialog('Ask for a food pickup', requestForm(async (f) => {
    const r = await act('request', f);
    if (r.status === 'missing') throw new Error(`Still needed: ${r.missing.join('; ')}.`);
    d.close();
  }));
};

start({
  role: 'donor', title: 'Donor', userLabel: 'Donor ID', userProps: { placeholder: 'DN1' },
  signInExtra: (done) => h('section', { class: 'card' }, h('h2', {}, 'New here?'), h('div', { class: 'row' }, h('button', { onclick: () => register(done) }, 'Register as a donor'), h('button', { onclick: () => setPassword('donor', field('Donor ID', 'donor_id', { required: true }), done) }, 'I have a setup code'))),
  who: (s) => `${s.me.name} (${s.me.id})`,
  view(main, s, { act, tryAct }) {
    main.replaceChildren(
      ...(s.duplicate_of ? [h('section', { class: 'card' }, h('h2', {}, 'Is this a new batch?'), h('p', {}, `Your last request looks the same as ${s.duplicate_of}, which is still open.`),
        h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => tryAct('duplicate', { yes: true }) }, 'Yes, new batch'), h('button', { onclick: () => tryAct('duplicate', { yes: false }) }, 'No, same food')))] : []),
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Your food pickups'), h('button', { class: 'primary', onclick: () => request(act) }, 'Ask for a pickup')),
      ...(s.opportunities.length ? s.opportunities.map((o) => h('section', { class: 'card' },
        h('div', { class: 'row' }, h('h3', { class: 'grow' }, o.id), o.waiting && h('span', { class: 'tag Waiting' }, 'With the NGO admin'), tag(o.status)),
        facts([['Food', itemText(o.actual || o.estimated)], ['Safe until', fmt(o.safe_until)], ['Going to', o.spot_name || 'Not decided yet'],
          ['Collected by', o.driver_name ? `${o.driver_name}, ${o.vehicle_number}` : 'Not assigned yet'], s.live[o.id] && ['Vehicle now', whereabouts(s.live[o.id])], !o.pickedup_at && o.pickup_eta && ['Pickup expected', `About ${fmt(o.pickup_eta)}`], !o.delivered_at && o.drop_eta && ['Drop expected', `About ${fmt(o.drop_eta)}`],
          o.pickedup_at && ['Picked up', fmt(o.pickedup_at)], o.delivered_at && ['Delivered', fmt(o.delivered_at)], o.people_fed && ['People fed', String(o.people_fed)]]), photoRow(o.photos)))
        : [h('section', { class: 'card' }, h('p', {}, 'No pickups yet. Ask for one here, or describe your surplus food in the chat.'))]));
  },
  onAction: (a, s, { tryAct }) => { if (a.type === 'duplicate') tryAct('duplicate', { yes: a.yes }); },
});
