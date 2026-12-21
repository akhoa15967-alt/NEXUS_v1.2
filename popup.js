'use strict';
const $ = (id) => document.getElementById(id);
const IDS = ['start', 'stop', 'show', 'hide', 'minimize', 'mode', 'reset'];
let busy = false, state = { running: false, thisTab: false, isYT: false };

async function activeTabId() { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); return t && t.id; }
function send(action) {
  const call = (async () => {
    const tabId = await activeTabId();
    return chrome.runtime.sendMessage({ type: 'nexus:popup', action, tabId });
  })().catch((e) => ({ ok: false, error: 'Không liên lạc được với tiện ích: ' + ((e && e.message) || e) }));
  const timeout = new Promise((r) => setTimeout(() => r({ ok: false, error: 'Hết thời gian chờ phản hồi. Hãy thử lại hoặc tải lại extension.' }), 20000));
  return Promise.race([call, timeout]).then((r) => r || { ok: false, error: 'Không nhận được phản hồi từ tiện ích.' });
}
function say(text, ok) { const m = $('msg'); m.textContent = text || ''; m.className = 'msg' + (ok ? ' ok' : ''); }
function setDot(cls, text) { $('dot').className = cls; $('stxt').textContent = text; }
function paint() {
  const s = state, live = s.running && s.thisTab;
  $('start').disabled = busy || live || !s.isYT; $('stop').disabled = busy || !s.running;
  ['show', 'hide', 'minimize', 'mode', 'reset'].forEach((id) => { $(id).disabled = busy || !s.running; });
  if (live) setDot('on', 'Đang chạy trên tab này');
  else if (s.running) setDot('on', 'Đang chạy trên tab YouTube khác');
  else if (!s.isYT) setDot('err', 'Hãy mở YouTube / YouTube Music');
  else setDot('off', 'Sẵn sàng — bật nhạc rồi bấm START');
}
async function refresh() {
  if (busy) return;
  const s = await send('status');
  if (s && s.ok) { state = s; paint(); } else { setDot('err', 'Không đọc được trạng thái'); }
}
async function run(action, okText) {
  if (busy) return;
  busy = true; say(''); paint();
  let r;
  try { r = await send(action); } finally { busy = false; }
  if (r && r.ok) say(r.idle ? 'NEXUS chưa chạy.' : okText, true); else say((r && r.error) || 'Có lỗi không xác định.');
  await refresh();
}
$('start').onclick = () => run('start', 'NEXUS đã khởi động.');
$('stop').onclick = () => run('stop', 'Đã dừng và giải phóng tài nguyên.');
$('show').onclick = () => run('show', 'Đã hiện NEXUS.');
$('hide').onclick = () => run('hide', 'Đã ẩn NEXUS (vẫn đang phân tích).');
$('minimize').onclick = () => run('minimize', 'Đã thu nhỏ.');
$('mode').onclick = () => run('mode', 'Đã đổi kiểu chuyển động.');
$('reset').onclick = () => run('reset', 'Đã đặt lại vị trí.');
refresh(); setInterval(refresh, 1500);
