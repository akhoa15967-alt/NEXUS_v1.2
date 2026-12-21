'use strict';
/* NEXUS — content script: overlay trong suốt trên video YouTube. Chỉ tồn tại khi có phiên hợp lệ (sid). */
(() => {
  document.dispatchEvent(new CustomEvent('nexus-takeover'));   // bản content script cũ (nạp trùng / extension được nạp lại) tự dọn
  const STORE = 'nexusUI';
  const MODES = ['wave', 'noise', 'stair'], MODE_LABEL = { wave: 'Sóng', noise: 'Nhiễu', stair: 'Bậc thang' };
  const ui = { hidden: false, minimized: false, dx: 0, dy: 0, mode: 'wave' };
  let active = false, sid = null, dead = false;
  let root = null, canvas = null, hud = null, orb = null, dot = null, stxt = null, modeBtn = null, viz = null;
  let ro = null, roTarget = null, layoutTimer = 0, watchdog = 0, lastFrame = 0, sw = 0, sh = 0, lastKey = '', curStatus = '';
  let vr = { w: 1, h: 1 };

  const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch { return false; } };
  // Phần tử fullscreen nằm trong top layer: overlay phải là con của nó mới hiển thị được (z-index không đủ).
  const host = () => { const f = document.fullscreenElement; return f && f.tagName !== 'VIDEO' ? f : document.body; };
  const findVideo = () => document.querySelector('video.html5-main-video') || document.querySelector('video');
  const save = () => { try { chrome.storage.local.set({ [STORE]: { hidden: ui.hidden, minimized: ui.minimized, dx: ui.dx, dy: ui.dy, mode: ui.mode } }); } catch {} };
  const loadUI = async () => { try { const o = await chrome.storage.local.get(STORE); Object.assign(ui, o[STORE] || {}); } catch {} if (MODES.indexOf(ui.mode) < 0) ui.mode = 'wave'; };

  function toast(msg) { const t = el('div', 'nx-toast'); t.textContent = msg; host().appendChild(t); setTimeout(() => t.remove(), 5000); }
  function setStatus(kind, text) {
    if (!dot || curStatus === kind + text) return; curStatus = kind + text;
    dot.className = 'nx-dot nx-' + kind; stxt.textContent = text;
  }

  // Chỉ đặt các thuộc tính vị trí/kích thước (KHÔNG ghi đè cssText để không làm mất display:none khi HIDE).
  function place(x, y, w, h) { const st = root.style; st.left = x + 'px'; st.top = y + 'px'; st.width = w + 'px'; st.height = h + 'px'; }
  function layout() {
    if (!root || dead) return;
    if (root.parentNode !== host()) host().appendChild(root);       // phục hồi nếu bị gỡ/đổi phần tử chứa (fullscreen, YouTube render lại)
    const v = findVideo();
    if (v !== roTarget) { if (ro && roTarget) ro.unobserve(roTarget); roTarget = v; if (ro && v) ro.observe(v); }
    let r = v ? v.getBoundingClientRect() : null;
    if (!r || r.width < 80 || r.height < 60) r = { left: 0, top: 0, width: innerWidth, height: Math.max(120, innerHeight - 90) };
    vr = { w: r.width, h: r.height };
    let key;
    if (ui.minimized) {
      const x = Math.round(clamp(r.left + r.width - 70, 8, Math.max(8, innerWidth - 64))), y = Math.round(clamp(r.top + 14, 8, Math.max(8, innerHeight - 64)));
      key = 'm' + x + ',' + y; if (key === lastKey) return; lastKey = key;
      place(x, y, 56, 56); return;
    }
    // Hàng cột ngang nằm ở đáy video, rộng bằng video, cao ~34% chiều cao video.
    const W = Math.round(Math.max(320, r.width)), H = Math.round(clamp(r.height * 0.34, 150, 380));
    const bottom = clamp(r.height * 0.05, 16, 48);
    const x = Math.round(clamp(r.left + ui.dx * r.width, 80 - W, Math.max(0, innerWidth - 80)));
    const y = Math.round(clamp(r.top + r.height - bottom - H + ui.dy * r.height, 0, Math.max(0, innerHeight - 32)));
    key = 'f' + x + ',' + y + ',' + W + ',' + H; if (key === lastKey) return; lastKey = key;
    place(x, y, W, H);
    if ((W !== sw || H !== sh) && viz) { sw = W; sh = H; viz.resize(W, H); }
  }
  function applyMode() { if (viz) viz.setMode(ui.mode); if (modeBtn) modeBtn.textContent = MODE_LABEL[ui.mode]; }
  function cycleMode() { ui.mode = MODES[(MODES.indexOf(ui.mode) + 1) % MODES.length]; save(); applyMode(); }
  function applyState() {
    if (!root) return;
    root.style.display = ui.hidden ? 'none' : '';
    root.classList.toggle('nx-min', ui.minimized);
    lastKey = ''; layout();
    if (viz) viz.setActive(!ui.hidden && !ui.minimized && !document.hidden);
  }

  function build() {
    root = el('div', 'nexus-root'); canvas = el('canvas', 'nx-canvas'); hud = el('div', 'nx-hud');
    const grip = el('div', 'nx-grip'); grip.textContent = '⠿ NEXUS'; grip.title = 'Kéo để di chuyển (nhấp đúp để đặt lại vị trí)';
    dot = el('span', 'nx-dot nx-wait'); stxt = el('span', 'nx-status'); stxt.textContent = 'Đang kết nối…';
    modeBtn = el('button', 'nx-btn nx-modebtn'); modeBtn.textContent = MODE_LABEL[ui.mode]; modeBtn.title = 'Đổi kiểu chuyển động: Sóng → Nhiễu → Bậc thang';
    const bMin = el('button', 'nx-btn'); bMin.textContent = '–'; bMin.title = 'Thu nhỏ';
    const bClose = el('button', 'nx-btn'); bClose.textContent = '×'; bClose.title = 'Đóng (hiện lại từ popup NEXUS)';
    hud.append(grip, dot, stxt, modeBtn, bMin, bClose);
    orb = el('button', 'nx-orb'); orb.textContent = '◉'; orb.title = 'Hiện lại NEXUS';
    root.append(canvas, hud, orb); host().appendChild(root);
    ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu', 'touchstart'].forEach((ev) => {
      hud.addEventListener(ev, (e) => e.stopPropagation()); orb.addEventListener(ev, (e) => e.stopPropagation());
    });
    modeBtn.addEventListener('click', cycleMode);
    bMin.addEventListener('click', () => { ui.minimized = true; save(); applyState(); });
    bClose.addEventListener('click', () => { ui.hidden = true; save(); applyState(); });
    orb.addEventListener('click', () => { ui.minimized = false; save(); applyState(); });
    grip.addEventListener('dblclick', () => { ui.dx = ui.dy = 0; save(); lastKey = ''; layout(); });
    let drag = null;
    grip.addEventListener('pointerdown', (e) => { grip.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, dx: ui.dx, dy: ui.dy }; });
    grip.addEventListener('pointermove', (e) => {
      if (!drag) return;
      ui.dx = clamp(drag.dx + (e.clientX - drag.x) / vr.w, -1.5, 1.5); ui.dy = clamp(drag.dy + (e.clientY - drag.y) / vr.h, -1.5, 1.5); layout();
    });
    const end = () => { if (drag) { drag = null; save(); } };
    grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
    try { viz = new window.NexusVisualizer(canvas); }
    catch (e) { toast('NEXUS: không khởi tạo được WebGL (' + ((e && e.message) || e) + ').'); teardown(); return false; }
    viz.setMode(ui.mode);
    return true;
  }
  function teardown() {
    clearInterval(layoutTimer); clearInterval(watchdog); layoutTimer = watchdog = 0;
    window.removeEventListener('resize', layout); window.removeEventListener('scroll', layout, true);
    if (ro) { ro.disconnect(); ro = null; roTarget = null; }
    if (viz) { try { viz.dispose(); } catch {} viz = null; }
    if (root) { root.remove(); root = null; }
    canvas = hud = orb = dot = stxt = modeBtn = null;
    active = false; sid = null; curStatus = ''; lastKey = ''; sw = sh = 0; lastFrame = 0;
  }
  function activate(newSid, fresh) {
    if (dead || !newSid) return;
    if (active && sid === newSid) { if (fresh) { ui.hidden = false; ui.minimized = false; save(); applyState(); } return; }
    if (active) teardown();
    if (fresh) { ui.hidden = false; ui.minimized = false; save(); }   // START mới luôn hiện overlay
    active = true; sid = newSid;
    if (!build()) return;
    if (typeof ResizeObserver !== 'undefined') ro = new ResizeObserver(layout);
    window.addEventListener('resize', layout); window.addEventListener('scroll', layout, true);
    layoutTimer = setInterval(() => { if (!alive()) { dispose(); return; } layout(); }, 300);
    watchdog = setInterval(() => { if (active && lastFrame && performance.now() - lastFrame > 2500) setStatus('bad', 'Mất kết nối bộ phân tích'); }, 1500);
    applyState();
  }
  function deactivate(msg) { const was = active; teardown(); if (msg && was) toast(msg); }

  function onFrame(m) {
    if (!active || !viz || m.sid !== sid) return;                       // khung của phiên cũ bị bỏ qua
    lastFrame = performance.now(); viz.feed(m);
    if (m.ac && m.ac !== 'running') setStatus('warn', 'AudioContext tạm dừng');
    else if (m.silent) setStatus('warn', 'Không có tín hiệu âm thanh');
    else setStatus('ok', 'Đang nhận âm thanh');
  }
  function applyUI(a) {
    if (a === 'show') { ui.hidden = false; ui.minimized = false; }
    else if (a === 'mode') cycleMode();
    else if (a === 'hide') ui.hidden = true;                             // chỉ ẩn, capture vẫn chạy
    else if (a === 'minimize') { ui.minimized = true; ui.hidden = false; }
    else if (a === 'reset') { ui.dx = ui.dy = 0; ui.hidden = false; ui.minimized = false; }
    save(); applyState();
  }
  async function syncHello() {
    try {
      const r = await chrome.runtime.sendMessage({ type: 'nexus:hello' });
      if (dead) return;
      if (r && r.active) activate(r.sid, false); else if (active) deactivate();
    } catch {}
  }

  function onMsg(m, _s, reply) {
    if (dead || !m) return;
    switch (m.type) {
      case 'nexus:ping': reply({ ok: true }); break;
      case 'nexus:frame': onFrame(m); break;
      case 'nexus:state':
        if (m.active) activate(m.sid, !!m.fresh); else if (!m.sid || m.sid === sid) deactivate(m.message);
        break;
      case 'nexus:ui':
        if (active) { applyUI(m.action); reply({ ok: true }); break; }
        syncHello().then(() => { if (active) applyUI(m.action); reply({ ok: active }); });
        return true;
    }
  }
  const onFs = () => { if (root) { host().appendChild(root); lastKey = ''; layout(); setTimeout(layout, 100); } };
  const onNav = () => { lastKey = ''; layout(); };
  const onVis = () => { if (viz) viz.setActive(!ui.hidden && !ui.minimized && !document.hidden); };
  function dispose() {
    if (dead) return; dead = true; teardown();
    try { chrome.runtime.onMessage.removeListener(onMsg); } catch {}
    document.removeEventListener('fullscreenchange', onFs); document.removeEventListener('yt-navigate-finish', onNav);
    document.removeEventListener('visibilitychange', onVis); document.removeEventListener('nexus-takeover', dispose);
  }

  chrome.runtime.onMessage.addListener(onMsg);
  document.addEventListener('fullscreenchange', onFs); document.addEventListener('yt-navigate-finish', onNav);
  document.addEventListener('visibilitychange', onVis); document.addEventListener('nexus-takeover', dispose);
  (async () => { await loadUI(); if (!dead) syncHello(); })();
})();
