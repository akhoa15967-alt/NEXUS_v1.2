'use strict';
/* NEXUS — service worker: quản lý phiên capture (tuần tự hóa, có sid), offscreen document và chuyển tiếp dữ liệu. */
const YT_RE = /^https:\/\/(www|music)\.youtube\.com\//;
const MSG = {
  ended: 'Luồng âm thanh của tab đã kết thúc. Bấm START để chạy lại.',
  navigated: 'Tab đã rời YouTube, NEXUS đã dừng.',
  lost: 'Phiên NEXUS bị ngắt (trình duyệt đã đóng bộ phân tích). Hãy bấm START lại.'
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (error) => ({ ok: false, error });
const toTab = (tabId, msg) => chrome.tabs.sendMessage(tabId, msg).catch(() => null);

/* ---- Phiên: cache trong bộ nhớ + chrome.storage.session (sống sót khi service worker bị khởi động lại) ---- */
let cache = null, loaded = false;
async function getSession() {
  if (!loaded) {
    try { const o = await chrome.storage.session.get('nexusSession'); cache = o.nexusSession || null; } catch { cache = null; }
    loaded = true;
  }
  return cache;
}
async function setSession(s) {
  cache = s; loaded = true;
  try { if (s) await chrome.storage.session.set({ nexusSession: s }); else await chrome.storage.session.remove('nexusSession'); } catch {}
}

/* ---- Hàng đợi tuần tự: START / STOP / sự kiện tab không bao giờ chạy chồng nhau ---- */
let chain = Promise.resolve();
function serial(fn) { const run = chain.then(fn); chain = run.catch(() => {}); return run; }
let startPending = false;

async function hasOffscreen() {
  try { return (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0; } catch { return false; }
}
async function ensureOffscreen() {
  if (await hasOffscreen()) return false;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html', reasons: ['USER_MEDIA'],
    justification: 'Phân tích và phát lại âm thanh của tab YouTube để điều khiển visualizer.'
  });
  return true;
}
async function closeOffscreen() {
  if (await hasOffscreen()) { try { await chrome.offscreen.closeDocument(); } catch {} }
}
async function toOffscreen(msg, retries = 10) {
  for (let i = 0; i < retries; i++) {
    try { const r = await chrome.runtime.sendMessage({ ...msg, target: 'offscreen' }); if (r !== undefined) return r; } catch { /* chưa sẵn sàng */ }
    await sleep(120);
  }
  return null;
}
async function ensureContent(tabId) {
  const pong = await toTab(tabId, { type: 'nexus:ping' });
  if (pong && pong.ok) return true;
  try {
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['visualizer.css'] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/three.min.js', 'visualizer.js', 'content.js'] });
    await sleep(120);
    return true;
  } catch { return false; }
}

async function doStop(reason) {
  const s = await getSession(), off = await hasOffscreen();
  if (!s && !off) return { ok: true, idle: true };
  await setSession(null);
  if (off) { await toOffscreen({ type: 'nexus:stop', sid: s && s.sid }, 2); await closeOffscreen(); }
  if (s) await toTab(s.tabId, { type: 'nexus:state', active: false, sid: s.sid, message: MSG[reason] || null });
  return { ok: true };
}

async function doStart(tabId) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return fail('Không tìm thấy tab hiện tại.'); }
  if (!tab.url || !YT_RE.test(tab.url)) return fail('Tab hiện tại không phải YouTube / YouTube Music. Hãy mở YouTube rồi bấm START.');

  const cur = await getSession();
  if (cur && cur.tabId === tabId && (await hasOffscreen())) {         // đã chạy: chỉ hiện lại overlay
    await ensureContent(tabId);
    await toTab(tabId, { type: 'nexus:state', active: true, sid: cur.sid, fresh: true });
    return { ok: true, already: true };
  }
  if (cur || (await hasOffscreen())) await doStop('switch');           // dừng sạch phiên cũ trước khi tạo phiên mới

  if (!(await ensureContent(tabId))) return fail('Không chèn được overlay vào trang. Hãy tải lại (F5) tab YouTube rồi thử lại.');

  const sid = crypto.randomUUID();
  let ok = false;
  try {
    await ensureOffscreen();                                           // tạo trước để stream ID không bị hết hạn
    let streamId;
    try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }); }
    catch (e) {
      const m = String((e && e.message) || e);
      if (/activeTab|invoked/i.test(m)) return fail('Chưa có quyền capture. Hãy bấm vào biểu tượng NEXUS ngay trên tab YouTube này rồi bấm START.');
      if (/active stream|already/i.test(m)) return fail('Tab này đang được capture bởi phiên khác. Hãy bấm STOP rồi START lại.');
      return fail('Không lấy được stream ID của tab: ' + m);
    }
    const r = await toOffscreen({ type: 'nexus:start', streamId, tabId, sid });
    if (!r || !r.ok) return fail((r && r.error) || 'Bộ phân tích âm thanh không phản hồi. Hãy tải lại extension rồi thử lại.');
    await setSession({ tabId, sid, startedAt: Date.now() });
    ok = true;
    await toTab(tabId, { type: 'nexus:state', active: true, sid, fresh: true });
    return { ok: true };
  } catch (e) {
    return fail('Không khởi động được NEXUS: ' + ((e && e.message) || e));
  } finally {
    if (!ok) await closeOffscreen();
  }
}

function requestStart(tabId) {
  if (startPending) return Promise.resolve(fail('NEXUS đang khởi động, vui lòng đợi giây lát.'));
  startPending = true;
  return serial(() => doStart(tabId)).finally(() => { startPending = false; });
}
function stopIf(match, reason) {
  return serial(async () => { const s = await getSession(); if (s && match(s)) await doStop(reason); });
}

async function handlePopup(m) {
  switch (m.action) {
    case 'start': return requestStart(m.tabId);
    case 'stop': return serial(() => doStop('user'));
    case 'status': {
      const s = await getSession(); const running = !!s && (await hasOffscreen());
      let tab = null; try { tab = await chrome.tabs.get(m.tabId); } catch {}
      return { ok: true, running, thisTab: running && s.tabId === m.tabId, isYT: !!(tab && tab.url && YT_RE.test(tab.url)) };
    }
    default: {
      const s = await getSession();
      if (!s) return fail('NEXUS chưa chạy. Hãy bấm START VISUALIZER trước.');
      let r = await toTab(s.tabId, { type: 'nexus:ui', action: m.action });
      if (!r || !r.ok) {
        if (await ensureContent(s.tabId)) {
          await toTab(s.tabId, { type: 'nexus:state', active: true, sid: s.sid, fresh: false });
          r = await toTab(s.tabId, { type: 'nexus:ui', action: m.action });
        }
      }
      return r && r.ok ? { ok: true } : fail('Không điều khiển được overlay trên tab YouTube. Hãy tải lại tab (F5) hoặc STOP rồi START lại.');
    }
  }
}

chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
  if (!m || m.target === 'offscreen') return false;
  switch (m.type) {
    case 'nexus:frame':   // chỉ chuyển tiếp khung của đúng phiên hiện tại
      getSession().then((s) => { if (s && s.sid === m.sid) toTab(s.tabId, m); });
      return false;
    case 'nexus:ended': stopIf((s) => s.sid === m.sid, 'ended'); return false;
    case 'nexus:popup': handlePopup(m).then(sendResponse).catch((e) => sendResponse(fail(String((e && e.message) || e)))); return true;
    case 'nexus:hello':
      getSession().then((s) => sendResponse(s && sender.tab && s.tabId === sender.tab.id ? { active: true, sid: s.sid } : { active: false }));
      return true;
  }
  return false;
});

chrome.tabs.onRemoved.addListener((id) => { stopIf((s) => s.tabId === id, 'closed'); });
chrome.tabs.onUpdated.addListener((id, info) => { if (info.url && !YT_RE.test(info.url)) stopIf((s) => s.tabId === id, 'navigated'); });

// Đồng bộ khi service worker khởi động lại: dọn offscreen mồ côi, hoặc đóng phiên mất offscreen.
serial(async () => {
  const s = await getSession(), off = await hasOffscreen();
  if (!s && off) await closeOffscreen(); else if (s && !off) await doStop('lost');
});
