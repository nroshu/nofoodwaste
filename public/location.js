// The driver's live location. It is sent only while the driver has chosen to share it and this page is open.
const EVERY = 30000;

export function currentPosition() {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error('This browser cannot share a location.'));
    navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }), (e) => no(e.code === 1
      ? Object.assign(new Error('Location is blocked. Allow it for this site in your browser settings, then try again.'), { blocked: true })
      : new Error('Your location could not be found. Turn on GPS and try again.')), { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 });
  });
}

/** send(position) and stop() talk to the server. changed() is called whenever there is something new to show. */
export function locationSharing({ send, stop, changed }) {
  let timer = null, busy = false, awake = null;
  const s = { on: false, at: null, note: '' };
  // A phone that goes to sleep stops sending, so the screen is kept on where the browser allows it.
  const stayAwake = async () => { try { if (s.on && !document.hidden) awake = await navigator.wakeLock?.request('screen'); if (!s.on) awake?.release(); } catch { /* sharing still works while the screen is on */ } };
  /** Stops on this device only. */
  function halt() { s.on = false; clearInterval(timer); awake?.release().catch(() => {}); awake = null; }
  async function once() {
    if (busy) return;
    busy = true;
    try {
      const p = await currentPosition();
      if (!s.on) return;
      await send(p);
      s.at = Date.now(); s.note = '';
    } catch (e) {
      if (e.status === 401 || e.blocked) halt();
      s.note = e.status === 401 ? '' : e.message;
    } finally { busy = false; changed(); }
  }
  document.addEventListener('visibilitychange', () => { if (s.on && !document.hidden) { stayAwake(); once(); } });
  return {
    state: s, halt,
    start() { if (s.on) return; s.on = true; s.note = ''; timer = setInterval(once, EVERY); stayAwake(); changed(); once(); },
    async stop() { halt(); s.at = null; s.note = ''; changed(); try { await stop(); } catch (e) { s.note = `${e.message} Your last location may still show until it runs out.`; changed(); } },
  };
}
