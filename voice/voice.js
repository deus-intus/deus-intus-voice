'use strict';
const $ = id => document.getElementById(id), talk = $('talk'), player = $('voice'), mic = $('mic');
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
let mode = localStorage.getItem('deus-mode') || 'live';
let lines = JSON.parse(sessionStorage.getItem('deus-lines') || '[]');
let files = JSON.parse(sessionStorage.getItem('deus-files') || '[]'), reading = 0;
let call = null, recorder = null, busy = false, bubbles = {};
const watching = new Set(), shown = new Set(JSON.parse(localStorage.getItem('deus-seen') || '[]'));

async function ask(path, body) {
  let r;
  try { r = await fetch('/voice/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); }
  catch { throw new Error('I can’t reach the server. Check that Deus Intus Voice is running.'); }
  if (r.status === 401) { location.reload(); throw new Error('Sign in again.'); }
  const data = await r.json().catch(() => ({ error: 'That did not work.' }));
  if (!r.ok) throw new Error(data.error);
  return data;
}
let thinking = false;
const status = (text, bad) => { $('status').textContent = text; $('status').classList.toggle('bad', !!bad); };
const idle = () => status(mode === 'live' ? 'Tap to talk' : 'Tap to talk, tap again to send');
const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
function add(node) {
  const near = talk.scrollHeight - talk.scrollTop - talk.clientHeight < 160;
  settle(); talk.append(node); if (near) talk.scrollTop = talk.scrollHeight; return node;
}
// The orb opens in the middle of the screen, and moves down beside the message box once there is something to read.
function settle() {
  if (!$('welcome')) return;
  const from = mic.getBoundingClientRect(), held = document.activeElement === mic;
  $('dock').append(mic); $('welcome').remove(); document.body.classList.remove('home'); if (held) mic.focus();
  const to = mic.getBoundingClientRect();
  if (from.width && !matchMedia('(prefers-reduced-motion:reduce)').matches) mic.animate([{ transform: `translate(${from.x + from.width / 2 - to.x - to.width / 2}px,${from.y + from.height / 2 - to.y - to.height / 2}px) scale(${from.width / to.width})` }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(.22,.8,.2,1)' });
}
function remember(role, text) {
  if (!text.trim()) return;
  lines.push({ role, text: text.trim() }); lines = lines.slice(-30);
  sessionStorage.setItem('deus-lines', JSON.stringify(lines));
}
const say = (role, text) => { add(make('div', role === 'user' ? 'me' : 'deus', text)); remember(role, text); };

// Plain formatting for long answers. Built from text only, so nothing in an answer can run as code.
function format(box, text) {
  let list = null, grid = null;
  const inline = (node, s) => s.split(/\*\*(.+?)\*\*/g).forEach((part, i) => node.append(i % 2 ? make('strong', '', part) : part.replace(/`/g, '')));
  for (const raw of text.split('\n')) {
    const line = raw.trim(), bullet = line.match(/^[-*•]\s+(.*)/);
    if (/^\|.*\|$/.test(line)) {
      if (/^[|\s:-]+$/.test(line)) continue;
      const first = !grid; if (first) { const wide = make('div', 'wide'); wide.append(grid = make('table')); box.append(wide); }
      const row = make('tr'); for (const c of line.slice(1, -1).split('|')) { const cell = make(first ? 'th' : 'td'); inline(cell, c.trim()); row.append(cell); }
      grid.append(row); list = null; continue;
    }
    grid = null;
    if (!line || /^-{3,}$/.test(line)) { list = null; continue; }
    if (bullet) { if (!list) box.append(list = make('ul')); const li = make('li'); inline(li, bullet[1]); list.append(li); continue; }
    list = null; const p = make('p'), head = line.match(/^#+\s+(.*)/);
    if (head) p.append(make('strong', '', head[1].replace(/\*\*/g, ''))); else inline(p, line);
    box.append(p);
  }
}
function answer(title, text) {
  const box = make('article', 'answer'), body = make('div', 'text');
  box.append(make('h3', '', title), body); format(body, text); add(box);
  if (body.scrollHeight > 300) {
    box.classList.add('long'); const b = make('button', 'link', 'Show all'); box.append(b);
    b.onclick = () => { b.textContent = box.classList.toggle('long') ? 'Show all' : 'Show less'; };
  }
}

// ---- panels: drawn here from plain words and numbers. They never hold a button that does anything.
function panel(p) {
  const box = make('article', 'panel'); box.append(make('h3', '', p.title || p.about));
  if (p.kind === 'table') {
    const wide = make('div', 'wide'), grid = make('table'), head = make('tr'), body = make('tbody'), top = make('thead'); let rows = p.rows.slice();
    const draw = () => body.replaceChildren(...rows.map(r => { const tr = make('tr'); r.forEach(c => tr.append(make('td', '', c))); return tr; }));
    const amount = t => /^[-£$€]*\d[\d,]*(\.\d+)?%?$/.test(t = (t || '').trim()) ? parseFloat(t.replace(/[^\d.-]/g, '')) : NaN;
    p.columns.forEach((c, i) => {
      const th = make('th'), b = make('button', '', c); th.append(b); head.append(th);
      b.onclick = () => {
        const up = th.getAttribute('aria-sort') !== 'ascending'; head.querySelectorAll('th').forEach(x => x.removeAttribute('aria-sort')); th.setAttribute('aria-sort', up ? 'ascending' : 'descending');
        rows.sort((x, y) => { const a = amount(x[i]), z = amount(y[i]); return (up ? 1 : -1) * (isNaN(a) || isNaN(z) ? (x[i] || '').localeCompare(y[i] || '', 'en-GB', { numeric: true }) : a - z); }); draw();
      };
    });
    top.append(head); grid.append(top, body); wide.append(grid); box.append(wide); draw();
  } else if (p.kind === 'bars') {
    const bars = make('div', 'bars'), most = Math.max(...p.values) || 1;
    p.rows.forEach((r, i) => { const track = make('div'), bar = make('i'); bar.style.width = p.values[i] / most * 100 + '%'; track.append(bar); bars.append(make('span', '', r[0]), track, make('b', '', r[1])); });
    box.append(bars);
  } else if (p.kind === 'facts') {
    const dl = make('dl'); p.rows.forEach(r => dl.append(make('dt', '', r[0]), make('dd', '', r.slice(1).join(', ')))); box.append(dl);
  } else if (p.kind === 'steps') {
    const ol = make('ol'); p.rows.forEach((r, i) => { const li = make('li'); li.append(make('b', '', r.length > 1 ? r[0] || '–' : String(i + 1)), make('span', '', r.length > 1 ? r.slice(1).join(', ') : r[0])); ol.append(li); }); box.append(ol);
  } else if (p.kind === 'page') {
    const img = make('img', 'shot'); img.alt = 'Picture of the page at ' + p.about; img.src = 'data:image/jpeg;base64,' + p.image; box.append(make('p', 'note', p.note || p.about), img); delete p.note;
  }
  if (p.note) box.append(make('p', 'note', p.note));
  add(box);
}

// ---- approvals: the only place an action can be allowed
function approve(card) {
  if ($('card-' + card.id)) return;
  const box = make('article', 'card'); box.id = 'card-' + card.id; box.append(make('h3', '', card.title));
  const dl = make('dl');
  for (const [k, v] of card.rows) dl.append(make('dt', '', k), make('dd', '', v));
  box.append(dl); if (card.warning) box.append(make('p', 'warn', card.warning));
  const row = make('div', 'choices'), no = make('button', 'no', 'Don’t do it'), yes = make('button', 'yes', 'Approve');
  row.append(no, yes); box.append(row); add(box); box.scrollIntoView({ block: 'end' });
  const choose = async ok => {
    no.disabled = yes.disabled = true;
    try {
      const r = await ask('decide', { card: card.id, approve: ok });
      row.remove();
      if (r.error) { box.append(make('p', 'warn', r.error)); return; }
      box.append(make('p', '', ok ? 'Approved.' : 'Not done.'));
      if (r.state === 'answered') return;
      if (ok) watch(r.job, r.label); else tell('The founder refused this action: ' + card.title);
    } catch (e) { no.disabled = yes.disabled = false; status(e.message, true); }
  };
  no.onclick = () => choose(false); yes.onclick = () => choose(true);
}

// ---- background jobs
function tell(text) {
  if (call?.open) call.send({ event_type: 'input', content: [{ type: 'text', text: '[Message from the app, not the founder] ' + text.slice(0, 6000) }] });
}
async function watch(id, label) {
  if (watching.has(id) || shown.has(id)) return;
  watching.add(id);
  const row = add(make('p', 'job', label + ' is working…'));
  const from = Date.now();
  for (;;) {
    await new Promise(r => setTimeout(r, Date.now() - from < 20000 ? 1500 : 5000));
    let job; try { job = await ask('job/' + id); } catch (e) { if (/no longer/.test(e.message)) { row.textContent = label + ' stopped when Deus restarted. Ask again.'; row.classList.add('bad'); return; } continue; }
    if (job.card) approve(job.card);
    if (job.state === 'running') { row.textContent = `${label}: ${(job.note || 'working').toLowerCase()}…`; continue; }
    watching.delete(id); shown.add(id); localStorage.setItem('deus-seen', JSON.stringify([...shown].slice(-60)));
    const r = job.result || {};
    if (job.state === 'failed') { row.textContent = `${label} did not finish: ${r.error}`; row.classList.add('bad'); tell(`${label} failed: ${r.error}`); return; }
    if (r.panel) { panel(r.panel); remember('deus', `Opened ${r.data.title}. It says: ${r.data.text.slice(0, 1500)}`); }
    const long = r.answer || r.review;
    if (long) { row.remove(); answer(label + (r.review ? ': review' : ''), r.review ? `${r.note}\n\n${r.changed || ''}\n\n${long}` : long); remember('deus', `${label} answered: ${long.slice(0, 500)}`); tell(`${label} has finished. Give the founder a two sentence summary. The full text is on their screen. Result: ${long}`); }
    else { row.textContent = label.replace(/_/g, ' ').toLowerCase() + ': done.'; tell(`Approved and finished: ${label}. Result: ${JSON.stringify(r.data || r).slice(0, 1500)}`); }
    return;
  }
}

// ---- files: sent to the Mac, read there, then talked about
const showFile = f => { const n = make('p', 'file'); n.append(make('strong', '', f.name), make('span', '', f.about)); add(n); };
async function addFile(file) {
  if (file.size > 100e6) { status('That file is too big. The limit is 100 MB.', true); return; }
  if (!file.size) { status('That file is empty.', true); return; }
  reading++; const row = add(make('p', 'job', `Sending ${file.name}…`));
  try {
    const r = await fetch('/voice/file', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, body: file }).catch(() => { throw new Error('I can’t reach the server. Check that Deus Intus Voice is running.'); });
    const sent = await r.json().catch(() => ({})); if (!r.ok) throw new Error(sent.error || 'The file did not arrive.');
    shown.add(sent.job); let job, misses = 0;
    for (;;) {
      await new Promise(ok => setTimeout(ok, 900));
      try { job = await ask('job/' + sent.job); misses = 0; } catch (e) { if (++misses > 8) throw e; continue; }
      if (job.state !== 'running') break;
      row.textContent = `${job.note || 'Reading'}: ${file.name}…`;
    }
    if (job.result.error) throw new Error(job.result.error);
    const f = job.result.file; row.remove(); showFile(f);
    files.push(f); files = files.slice(-6); sessionStorage.setItem('deus-files', JSON.stringify(files));
    tell(`The founder added a file. id ${f.id}, name ${f.name}, ${f.about}. Say in one sentence what it is and ask what they need. Use read_added_file to read more. It begins: ${job.result.opening}`);
    if (!call?.open) status('Ask me about it');
  } catch (e) { row.textContent = `${file.name}: ${e.message}`; row.classList.add('bad'); }
  finally { reading--; }
}
$('add').onclick = () => $('file').click();
$('file').onchange = async e => { const chosen = [...e.target.files]; e.target.value = ''; for (const f of chosen) await addFile(f); };
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', async e => { e.preventDefault(); for (const f of [...e.dataTransfer.files]) await addFile(f); });
document.addEventListener('paste', async e => { const got = [...e.clipboardData.files]; if (got.length) { e.preventDefault(); for (const f of got) await addFile(f); } });

// ---- Live: Gemini Live over WebRTC. The Mac opens the session; sound goes straight between phone and Google.
async function openCall(withMic, first) {
  const pc = new RTCPeerConnection(), me = { pc, open: false, tries: 0, withMic };
  call = me; busy = true; document.body.classList.add('busy'); status('Connecting…');
  try {
    if (withMic) {
      me.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (call !== me) { hang(me); return; }
      me.stream.getTracks().forEach(t => pc.addTrack(t, me.stream)); meter(me);
    } else pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.ontrack = e => { player.srcObject = e.streams[0] || new MediaStream([e.track]); player.play().catch(() => {}); listenBack(me, player.srcObject); };
    const channel = me.channel = pc.createDataChannel('events');
    me.send = event => { if (channel.readyState === 'open') channel.send(JSON.stringify(event)); };
    // Google answers on a channel of its own, in binary, so listen on both.
    const listen = c => { c.binaryType = 'arraybuffer'; c.onmessage = e => heard(JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data)), me); };
    listen(channel); pc.ondatachannel = e => listen(e.channel);
    const ready = new Promise((ok, fail) => { channel.onopen = ok; setTimeout(() => fail(new Error('Google voice did not connect.')), 20000); });
    ready.catch(() => {});
    pc.onconnectionstatechange = () => { if (call === me && ['failed', 'closed'].includes(pc.connectionState)) again(me); };
    channel.onclose = () => { if (call === me) again(me); };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise(ok => { if (pc.iceGatheringState === 'complete') ok(); pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && ok()); setTimeout(ok, 1500); });
    const { answer_sdp } = await ask('live', { offer_sdp: pc.localDescription.sdp, history: lines, files: files.map(f => f.id) });
    if (call !== me) { hang(me); return; }
    await pc.setRemoteDescription({ type: 'answer', sdp: answer_sdp });
    await ready;
    if (call !== me) { hang(me); return; }
    me.open = true; me.since = Date.now(); document.body.classList.toggle('listening', withMic); status(withMic ? 'Listening' : 'Connected'); if (withMic) navigator.vibrate?.(30);
    navigator.wakeLock?.request('screen').then(l => { me.lock = l; }).catch(() => {});
    if (first) sendText(first);
  } catch (e) {
    hang(me); if (call !== me) return; // the founder already hung up
    call = null; document.body.classList.remove('listening');
    if (e.name === 'NotAllowedError') status('Allow the microphone for this app, or type instead.', true);
    else if (e.name === 'NotFoundError') status('No microphone was found. You can type instead.', true);
    else { setMode('private'); status(/daily limit/.test(e.message) ? 'Google’s free daily limit is used up, so I’ve moved to Private.' : 'Google voice is unavailable, so I’ve moved to Private.', true); if (first) setTimeout(() => privateTurn({ text: first }, true)); }
  } finally { if (call === me || !call) { busy = false; document.body.classList.remove('busy'); } }
}
function hang(me) {
  me.stream?.getTracks().forEach(t => t.stop()); me.meter?.close().catch(() => {}); me.back?.close().catch(() => {}); voiceLevel = () => 0; me.lock?.release().catch(() => {});
  try { me.send?.({ event_type: 'interaction.complete' }); } catch {}
  setTimeout(() => me.pc.close(), 300);
}
const keep = () => { Object.values(bubbles).forEach(b => remember(b.role, b.text)); bubbles = {}; };
function endCall() { thinking = false; const me = call; keep(); call = null; if (me) hang(me); player.srcObject = null; document.body.classList.remove('listening'); heardLevel = 0; idle(); }
function again(me) {
  const quick = !me.open || Date.now() - me.since < 8000;
  thinking = false; call = null; hang(me); keep(); document.body.classList.remove('listening');
  if (quick || document.hidden) { status('The call ended. Tap to carry on.', true); return; }
  status('Reconnecting…'); openCall(me.withMic);
}
function heard(event, me) {
  if (call !== me) return;
  const kind = event.event_type;
  if (kind === 'output.transcript.start') bubbles[event.transcript_id] = { role: event.source === 'user' ? 'user' : 'deus', text: '' };
  else if (kind === 'output.transcript.delta' && event.text) {
    const b = bubbles[event.transcript_id] ||= { role: event.source === 'user' ? 'user' : 'deus', text: '' };
    if (event.transcription_type === 'interim') { b.interim = event.text; } else { b.text += event.text; b.interim = ''; }
    if (b.role === 'user' && b.typed) return;
    const words = (b.text + (b.interim || '')).trimStart(); if (!words) return;
    b.node ||= add(make('div', b.role === 'user' ? 'me' : 'deus')); b.node.textContent = words; talk.scrollTop = talk.scrollHeight;
  } else if (kind === 'output.transcript.stop') { const b = bubbles[event.transcript_id]; if (b) { remember(b.role, b.text); delete bubbles[event.transcript_id]; } }
  else if (kind === 'function_call') useTool(event, me);
  else if (kind === 'interaction.status_update') { thinking = event.status !== 'idle'; status(event.status === 'idle' ? (me.withMic ? 'Listening' : 'Connected') : me.tool || 'Thinking…'); }
  else if (kind === 'interaction.requires_reconnection') again(me);
  else if (kind === 'error') status(event.error?.message || 'Google voice reported a problem.', true);
}
async function useTool(event, me) {
  me.tool = event.name.replace(/_/g, ' ') + '…'; status(me.tool);
  let result; const args = typeof event.arguments === 'string' ? JSON.parse(event.arguments || '{}') : event.arguments || {};
  try { result = await ask('tool', { name: event.name, arguments: args }); } catch (e) { result = { error: e.message }; }
  me.tool = '';
  if (result.panel) { panel(result.panel); delete result.panel; }
  if (result.card) { approve(result.card); result = { status: result.status, waiting: result.card.title }; }
  if (result.job) watch(result.job, result.specialist);
  if (JSON.stringify(result).length > 20000) result = { text: JSON.stringify(result).slice(0, 20000) };
  me.send({ event_type: 'function_result', call_id: event.call_id, name: event.name, is_error: !!result.error, result });
}
function sendText(text) { say('user', text); call.send({ event_type: 'input', content: [{ type: 'text', text }] }); status('Thinking…'); }
let heardLevel = 0, voiceLevel = () => 0;
function meter(me) {
  const ctx = me.meter = new AudioContext(), node = ctx.createAnalyser(), data = new Uint8Array(256);
  node.fftSize = 512; ctx.createMediaStreamSource(me.stream).connect(node);
  const tick = () => { if (ctx.state === 'closed') return; node.getByteTimeDomainData(data); let top = 0; for (const v of data) top = Math.max(top, Math.abs(v - 128)); heardLevel = Math.min(1, top / 50); setTimeout(tick, 90); };
  tick();
}

// how loud Deus is speaking, so the orb can move with the words
const peak = (a, zero) => { let top = 0; for (const v of a) top = Math.max(top, Math.abs(v - zero)); return top; };
function listenBack(me, stream) {
  try {
    me.back?.close(); const ctx = me.back = new AudioContext(), node = ctx.createAnalyser(), data = new Uint8Array(256); node.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(node); voiceLevel = () => { node.getByteTimeDomainData(data); return Math.min(1, peak(data, 128) / 60); };
  } catch {}
}
async function shapeOf(audio) {  // the finished recording, measured ahead of time
  try {
    const bytes = Uint8Array.from(atob(audio), c => c.charCodeAt(0)), ctx = new OfflineAudioContext(1, 1, 22050), sound = await ctx.decodeAudioData(bytes.buffer), d = sound.getChannelData(0), n = Math.round(sound.sampleRate / 30), out = [];
    for (let i = 0; i < d.length; i += n) out.push(Math.min(1, peak(d.subarray(i, i + n), 0) * 1.6));
    voiceLevel = () => player.paused || player.ended ? 0 : out[Math.floor(player.currentTime * 30)] || 0;
  } catch { voiceLevel = () => 0; }
}

// ---- Private: recorded here, answered on the Mac
async function record() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const chunks = [], me = { stream }; recorder = new MediaRecorder(stream); meter(me);
    recorder.ondataavailable = e => chunks.push(e.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop()); me.meter.close(); heardLevel = 0; document.body.classList.remove('listening');
      const blob = new Blob(chunks, { type: recorder.mimeType }); recorder = null;
      if (blob.size > 4000000) { status('That was too long. Try a shorter message.', true); return; }
      const url = await new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(blob); });
      privateTurn({ audio: url.split(',')[1], mime: blob.type });
    };
    recorder.start(); document.body.classList.add('listening'); status('Listening. Tap to send.');
  } catch (e) { recorder = null; status(e.name === 'NotAllowedError' ? 'Allow the microphone for this app, or type instead.' : 'No microphone was found. You can type instead.', true); }
}
let turnNo = 0;
async function privateTurn(turn, keep) {
  if (busy) return;
  const mine = ++turnNo, latest = () => mine === turnNo;
  busy = true; document.body.classList.add('busy'); const history = lines.slice();
  if (turn.text) say('user', turn.text);
  if (!keep) status('Thinking…');
  try {
    const { job } = await ask('local', { ...turn, history, files: files.map(f => f.id), speak: true }); let heardShown = !!turn.text, misses = 0, shown = false;
    const show = r => { if (shown) return; shown = true; say('deus', r.said); if (latest()) { busy = false; document.body.classList.remove('busy'); } (r.panels || []).forEach(panel); r.cards.forEach(approve); r.jobs.forEach(x => watch(x.job, x.label)); };
    for (;;) {
      await new Promise(r => setTimeout(r, 700));
      let j; try { j = await ask('job/' + job); misses = 0; } catch (e) { if (++misses > 8) throw e; continue; }
      if (j.heard && !heardShown) { heardShown = true; say('user', j.heard); }
      if (j.answer) show(j.answer);
      if (!latest()) return;  // a newer message is being answered
      if (j.state === 'running') { status(j.note ? j.note + '…' : 'Thinking…'); continue; }
      if (j.state === 'failed') throw new Error(j.result.error);
      const r = j.result; show(r);
      if (r.audio) { shapeOf(r.audio); player.srcObject = null; player.src = 'data:audio/mpeg;base64,' + r.audio; player.play().catch(() => {}); }
      idle(); if (!r.audio) status('The voice on your Mac is not answering, so here are the words only.', true); break;
    }
  } catch (e) { if (latest()) status(e.message, true); }
  finally { if (latest()) { busy = false; document.body.classList.remove('busy'); } }
}

// ---- controls
function setMode(next) {
  mode = next; localStorage.setItem('deus-mode', next);
  $('live').setAttribute('aria-pressed', next === 'live'); $('private').setAttribute('aria-pressed', next === 'private');
  $('where').textContent = next === 'live' ? 'Your voice, and anything Deus looks up or you add, goes to Google Gemini.' : 'Speech and thinking stay on your Mac. Slower.';
  idle();
}
const unlock = () => { if (!player.srcObject) { player.src = SILENCE; player.play().catch(() => {}); } };
function submit(text) {
  text = text.trim(); if (!text || busy) return false;
  if (reading) { status('I’m still reading your file. One moment.'); return false; }
  unlock();
  if (mode === 'private') privateTurn({ text }); else if (call?.open) sendText(text); else openCall(false, text);
  return true;
}
mic.onclick = () => {
  if (recorder) { recorder.stop(); return; }
  if (busy && call) { busy = false; document.body.classList.remove('busy'); endCall(); return; }
  if (busy) return;
  if (mode === 'private') { player.pause(); unlock(); record(); return; }
  if (call?.withMic) { endCall(); return; }
  if (call) endCall();
  unlock(); openCall(true);
};
$('live').onclick = () => { if (!busy && !recorder) setMode('live'); };
$('private').onclick = () => { if (busy || recorder) return; if (call) endCall(); setMode('private'); };
$('type').onsubmit = e => { e.preventDefault(); if (submit($('words').value)) { $('words').value = ''; grow(); } };
const grow = () => { const w = $('words'); w.style.height = 'auto'; w.style.height = w.scrollHeight + 'px'; };
$('words').oninput = grow;
$('words').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('type').requestSubmit(); } };
document.querySelectorAll('.try').forEach(b => { b.onclick = () => 'add' in b.dataset ? $('file').click() : submit(b.textContent); });
$('more').onclick = () => $('menu').showModal();
$('shut').onclick = () => $('menu').close();
$('fresh').onclick = () => { if (call) endCall(); lines = []; sessionStorage.removeItem('deus-lines'); sessionStorage.removeItem('deus-files'); location.reload(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) return; refresh(); if (call?.open) navigator.wakeLock?.request('screen').then(l => { call.lock = l; }).catch(() => {}); });
async function refresh() {
  try {
    const s = await ask('state'); s.cards.forEach(approve); s.jobs.forEach(j => watch(j.id, j.label));
    $('people').replaceChildren(...s.specialists.map(p => { const b = make('button', '', p.name); b.append(make('small', '', p.for)); b.onclick = () => { $('menu').close(); $('words').value = `Ask ${p.name} `; $('words').focus(); }; return b; }));
  } catch (e) { status(e.message, true); }
}
$('stage').append(mic);
Orb.start($('orb'), () => {
  const listening = document.body.classList.contains('listening'), out = voiceLevel();
  return { level: Math.max(out, listening ? heardLevel : 0), think: busy || reading > 0 || (thinking && out < .02) || watching.size > 0, ask: !!document.querySelector('.choices'), own: mode === 'private', small: !document.body.classList.contains('home') };
});
setMode(mode); lines.forEach(l => add(make('div', l.role === 'user' ? 'me' : 'deus', l.text))); files.forEach(showFile); refresh();
navigator.serviceWorker?.register('/voice-sw.js', { scope: '/voice' }).catch(() => {});
