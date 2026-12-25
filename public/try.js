// The practice chat: no sign-up, and nothing in it is real.
import { h, api, start, form } from './common.js';
import { view, onAction } from './donor-view.js';

start({
  role: 'try', title: 'Practice chat', onAction,
  gate: (open, message) => [message && h('p', { class: 'note' }, message),
    h('section', { class: 'card' }, h('h2', {}, 'Try AnnSetu without signing up'),
      h('p', {}, 'You play a kitchen with surplus food. Tell the agent what you have, and it arranges a pickup.'),
      h('p', {}, 'This is only practice: no driver will come. Use made-up names and numbers. Everything is deleted after an hour.'),
      form([], 'Start the practice chat', async () => { await api('try', 'start', {}); await open(); }))],
  who: () => 'Practice Kitchen, not a real donor',
  view(main, s, tools) {
    view(main, s, tools);
    main.prepend(h('p', { class: 'note' }, 'Practice only: nothing here is real, and no driver will come.'));
  },
});
