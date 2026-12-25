// What a donor sees next to the chat. Used by the donor page and by the practice chat.
import { h, dialog, requestForm, tag, facts, fmt, whereabouts, itemText, photoRow } from './common.js';

const request = (act) => {
  const d = dialog('Ask for a food pickup', requestForm(async (f) => {
    const r = await act('request', f);
    if (r.status === 'missing') throw new Error(`Still needed: ${r.missing.join('; ')}.`);
    d.close();
  }));
};

export const onAction = (a, s, { tryAct }) => { if (a.type === 'duplicate') tryAct('duplicate', { yes: a.yes }); };

export function view(main, s, { act, tryAct }) {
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
}
