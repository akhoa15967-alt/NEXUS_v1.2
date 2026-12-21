'use strict';
/* NEXUS — offscreen: nhận stream của tab, phát lại ra loa, phân tích và gửi dữ liệu về background. */
let ctx = null, stream = null, src = null, engine = null, timer = 0, curTab = null, curSid = null, gen = 0, lastResume = 0;

function cleanup() {
  gen++;
  if (timer) { clearInterval(timer); timer = 0; }
  try { if (src) src.disconnect(); } catch {}
  try { if (engine) engine.dispose(); } catch {}
  if (stream) stream.getTracks().forEach((t) => { t.onended = null; try { t.stop(); } catch {} });
  if (ctx) { ctx.onstatechange = null; ctx.close().catch(() => {}); }
  ctx = stream = src = engine = null; curTab = curSid = null;
}
function notifyEnded() {
  try { chrome.runtime.sendMessage({ type: 'nexus:ended', tabId: curTab, sid: curSid }).catch(() => {}); } catch {}
}
function tryResume() {   // tối đa 1 lần / 2 giây, không gọi dồn mỗi tick
  const now = performance.now();
  if (!ctx || ctx.state !== 'suspended' || now - lastResume < 2000) return;
  lastResume = now; ctx.resume().catch(() => {});
}
function mediaError(e) {
  const n = (e && e.name) || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Chrome từ chối quyền capture âm thanh. Hãy bấm biểu tượng NEXUS ngay trên tab YouTube rồi START lại.';
  if (n === 'NotFoundError' || n === 'AbortError' || n === 'NotReadableError') return 'Không lấy được âm thanh của tab (stream hết hạn hoặc tab đang bị capture). Hãy bật nhạc rồi bấm STOP → START lại.';
  return 'Không capture được âm thanh tab (' + (n || 'lỗi không rõ') + ').';
}

async function start(streamId, tabId, sid) {
  cleanup(); const my = gen;
  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } }, video: false });
  } catch (e) { throw new Error(mediaError(e)); }
  if (my !== gen) { s.getTracks().forEach((t) => t.stop()); throw new Error('Phiên khởi động đã bị hủy.'); }
  const track = s.getAudioTracks()[0];
  if (!track) { s.getTracks().forEach((t) => t.stop()); throw new Error('Tab không có luồng âm thanh để capture.'); }
  stream = s; curTab = tabId; curSid = sid;
  ctx = new AudioContext({ latencyHint: 'interactive' });
  ctx.onstatechange = () => {
    if (!ctx) return;
    if (ctx.state === 'closed') { notifyEnded(); cleanup(); } else if (ctx.state === 'suspended') tryResume();
  };
  if (ctx.state === 'suspended') { lastResume = performance.now(); try { await ctx.resume(); } catch {} }
  if (my !== gen) throw new Error('Phiên khởi động đã bị hủy.');
  src = ctx.createMediaStreamSource(stream);
  src.connect(ctx.destination);        // phát lại ra loa (Chrome tắt tiếng gốc của tab khi capture)
  engine = new NexusAudioEngine(ctx);
  src.connect(engine.input);           // nhánh phân tích, KHÔNG nối ra output -> không phát hai lần, không vòng lặp
  track.onended = () => { if (my === gen) { notifyEnded(); cleanup(); } };
  timer = setInterval(tick, 30);
}

function tick() {
  if (!engine || !ctx) return;
  if (ctx.state === 'closed') { notifyEnded(); cleanup(); return; }
  if (ctx.state === 'suspended') tryResume();
  const f = engine.analyze();
  f.type = 'nexus:frame'; f.tabId = curTab; f.sid = curSid;
  try { chrome.runtime.sendMessage(f).catch(() => {}); } catch { cleanup(); }
}

chrome.runtime.onMessage.addListener((m, _s, sendResponse) => {
  if (!m || m.target !== 'offscreen') return false;
  if (m.type === 'nexus:start') {
    start(m.streamId, m.tabId, m.sid).then(() => sendResponse({ ok: true })).catch((e) => { cleanup(); sendResponse({ ok: false, error: (e && e.message) || String(e) }); });
    return true;
  }
  if (m.type === 'nexus:stop') { cleanup(); sendResponse({ ok: true }); return false; }
  return false;
});
