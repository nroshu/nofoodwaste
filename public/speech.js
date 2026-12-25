// Voice to text for the chat. The browser does the listening; this app never receives the sound, only the words when they are sent.
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ONE = ONES.slice(1).join('|'), TEN = Object.keys(TENS).join('|');
const UPTO99 = `(?:(?:${TEN})(?:[ -](?:${ONES.slice(1, 10).join('|')}))?|${ONE})`;
const NUMBER = `(?:${UPTO99} hundred(?:(?: and)? ${UPTO99})?|${UPTO99})`;
const UNIT = 'kgs?|kilos?|kilograms?|grams?|plates?|packets?|boxes|box|trays?|pieces?|lit(?:re|er)s?|people|persons?|servings?|hours?|minutes?|days?';

const small = (w) => w.split(/[ -]/).reduce((n, x) => n + (TENS[x] ?? ONES.indexOf(x)), 0);
const value = (words) => {
  const m = /^(.+?) hundred(?:(?: and)? (.+))?$/.exec(words);
  return m ? small(m[1]) * 100 + (m[2] ? small(m[2]) : 0) : small(words);
};
const swap = (text, re, fn) => text.replace(new RegExp(re, 'gi'), (all, ...g) => fn(...g.map((x) => (typeof x === 'string' ? x.toLowerCase() : x)), all));

/** Numbers said before a unit or a time become digits, and spelled-out record numbers are joined: "twenty five kg" is "25 kg", "D N four" is "DN4". */
export function spokenText(said) {
  let t = String(said).replace(/\s+/g, ' ').trim();
  t = t.replace(/\b([ap])\.? ?m\b\.?/gi, (_, a) => `${a.toLowerCase()}m`);
  t = swap(t, `\\b(${NUMBER}|\\d+) and (?:a )?half (?=(?:${UNIT})\\b)`, (n) => `${(/^\d/.test(n) ? Number(n) : value(n)) + 0.5} `);
  t = swap(t, `\\bhalf (?:an? )?(?=(?:kgs?|kilos?|kilograms?|lit(?:re|er)s?)\\b)`, () => '0.5 ');
  t = swap(t, `\\b(${ONE}) (${UPTO99}) (?=[ap]m\\b)`, (h, m, ...rest) => (value(h) <= 12 && value(m) >= 10 && value(m) < 60 ? `${value(h)}:${value(m)} ` : rest.at(-1)));
  t = swap(t, `\\b(${NUMBER}) (?=(?:${UNIT}|[ap]m|o'clock)\\b)`, (n) => `${value(n)} `);
  t = swap(t, `\\b(o ?p ?p|opportunity(?: number)?|d ?n|h ?s ?p) (\\d+|${NUMBER})\\b`, (k, n) => `${{ o: 'OPP', d: 'DN', h: 'HSP' }[k[0]]}${/^\d/.test(n) ? n : value(n)}`);
  return t;
}

const PROBLEMS = {
  'not-allowed': 'The microphone is blocked. Allow it for this site in your browser settings, then try again.',
  'service-not-allowed': 'This browser does not allow voice to text here. Please type, or use the microphone on your phone keyboard.',
  'audio-capture': 'No microphone was found.',
  'no-speech': 'Nothing was heard. Please try again.',
  network: 'Voice to text could not be reached. Check your internet connection, or type your message.',
  'language-not-supported': 'This browser cannot turn English speech into text. Please type your message.',
};

/** The Speak button. It fills the message box and never sends, so the person can check the words first. Null if the browser has no voice to text. */
export function voiceInput({ h, box }) {
  const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!Recognition) return null;
  let live = null;
  const hint = h('p', { class: 'hint', role: 'status', hidden: true });
  const say = (text) => { hint.textContent = text; hint.hidden = !text; };
  const button = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => (live ? live.stop() : listen()) }, 'Speak');
  const idle = () => { live = null; button.textContent = 'Speak'; button.setAttribute('aria-pressed', 'false'); };
  /** Stops at once. Anything heard after this is ignored. */
  function cancel() { const r = live; if (r) { idle(); r.abort(); } say(''); }
  function listen() {
    const before = box.value.trim();
    const r = new Recognition();
    let heard = false, failed = false;
    Object.assign(r, { lang: 'en-IN', interimResults: true, continuous: false, maxAlternatives: 1 });
    r.onresult = (e) => {
      if (live !== r) return;
      const said = spokenText([...e.results].map((x) => x[0].transcript).join(' '));
      if (!said) return;
      heard = true;
      box.value = `${before}${before ? ' ' : ''}${said}`.slice(0, box.maxLength > 0 ? box.maxLength : undefined);
      box.scrollTop = box.scrollHeight;
    };
    r.onerror = (e) => { if (live === r) { failed = true; say(PROBLEMS[e.error] || 'Voice to text stopped. Please try again, or type your message.'); } };
    r.onend = () => { if (live !== r) return; idle(); if (heard) { say('Check the words, then choose Send. Choose Speak to add more.'); box.focus(); } else if (!failed) say(PROBLEMS['no-speech']); };
    live = r;
    button.textContent = 'Stop'; button.setAttribute('aria-pressed', 'true');
    say('Listening. Speak in English. Your browser may send the sound to its own speech service.');
    try { r.start(); } catch { idle(); say(PROBLEMS['service-not-allowed']); }
  }
  box.addEventListener('input', () => { if (live) cancel(); }); // typing takes over
  return { button, hint, cancel };
}
