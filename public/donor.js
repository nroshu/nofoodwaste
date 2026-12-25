import { currentPosition } from './location.js';
import { h, api, start, form, field, dialog, newPassword, setPassword } from './common.js';
import { view, onAction } from './donor-view.js';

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

start({
  role: 'donor', title: 'Donor', userLabel: 'Donor ID', userProps: { placeholder: 'DN1' },
  signInExtra: (done) => h('section', { class: 'card' }, h('h2', {}, 'New here?'), h('div', { class: 'row' }, h('button', { onclick: () => register(done) }, 'Register as a donor'), h('button', { onclick: () => setPassword('donor', field('Donor ID', 'donor_id', { required: true }), done) }, 'I have a setup code'))),
  who: (s) => `${s.me.name} (${s.me.id})`,
  view, onAction,
});
