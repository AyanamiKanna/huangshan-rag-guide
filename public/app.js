const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  sessionId: localStorage.getItem('hs_session_id') || '',
  session: null,
  config: null,
  stats: null,
  places: null,
  mapPlaces: [],
  messages: [],
  streaming: false,
  pendingLocation: null,
  locationState: { origin: null, destination: null },
  lastLocationContext: null,
  selectedMapPlace: null,
  modal: { open: false, tab: 'manual', selectedId: null, manualQuery: '', manualResult: null, mode: 'origin', coords: null },
  manualLocation: { query: '', suggestions: [], timer: null, busy: false },
  mapView: { zoom: 1, centerX: 230, centerY: 180, drag: null, pointers: new Map(), pinchStart: null, didDrag: false },
  sessions: []
};

const els = {
  sidebar: $('#sidebar'),
  menuBtn: $('#menuBtn'),
  sessionList: $('#sessionList'),
  newChatBtn: $('#newChatBtn'),
  clearLocationBtn: $('#clearLocationBtn'),
  locationSlots: $('#locationSlots'),
  manualLocationInput: $('#manualLocationInput'),
  manualLocationList: $('#manualLocationList'),
  manualOriginBtn: $('#manualOriginBtn'),
  manualDestinationBtn: $('#manualDestinationBtn'),
  manualLocationHint: $('#manualLocationHint'),
  locateBtn: $('#locateBtn'),
  gpsHint: $('#gpsHint'),
  promptList: $('#promptList'),
  llmPill: $('#llmPill'),
  kbStats: $('#kbStats'),
  modeBadge: $('#modeBadge'),
  modeText: $('#modeText'),
  toggleMapBtn: $('#toggleMapBtn'),
  workspace: $('.workspace'),
  messages: $('#messages'),
  locationPromptBar: $('#locationPromptBar'),
  lpTitle: $('#lpTitle'),
  lpDesc: $('#lpDesc'),
  lpActions: $('#lpActions'),
  quickChips: $('#quickChips'),
  composer: $('#composer'),
  messageInput: $('#messageInput'),
  sendBtn: $('#sendBtn'),
  mapSvg: $('#mapSvg'),
  mapZoomInBtn: $('#mapZoomInBtn'),
  mapZoomOutBtn: $('#mapZoomOutBtn'),
  mapFitBtn: $('#mapFitBtn'),
  mapZoomIndicator: $('#mapZoomIndicator'),
  resetMapBtn: $('#resetMapBtn'),
  placeDetail: $('#placeDetail'),
  traceStatus: $('#traceStatus'),
  traceList: $('#traceList'),
  sourceCount: $('#sourceCount'),
  sourceList: $('#sourceList'),
  locationModal: $('#locationModal'),
  closeModalBtn: $('#closeModalBtn'),
  modalBody: $('#modalBody'),
  applyLocationBtn: $('#applyLocationBtn'),
  toast: $('#toast')
};

const SIDE_PROMPTS = [
  '从光明顶到排云亭怎么走？',
  '带老人游黄山路线怎么安排？',
  '黄山门票和索道多少钱？',
  '下雨天能去西海大峡谷吗？',
  '迎客松在哪里？'
];

const DEFAULT_CHIPS = [
  '从光明顶到排云亭怎么走？',
  '带老人游黄山怎么安排？',
  '黄山门票多少钱？',
  '看日出住哪里？'
];

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderMarkdown(markdown) {
  const source = String(markdown || '').replace(/\r\n/g, '\n').trim();
  if (!source) return '';
  const lines = source.split('\n');
  const html = [];
  let inList = false;
  let inQuote = false;
  const closeBlocks = () => {
    if (inList) { html.push('</ul>'); inList = false; }
    if (inQuote) { html.push('</blockquote>'); inQuote = false; }
  };
  const inline = (text) => escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) { closeBlocks(); continue; }
    if (line.startsWith('### ') || line.startsWith('## ')) {
      closeBlocks();
      html.push(`<h3>${inline(line.replace(/^#{2,3}\s+/, ''))}</h3>`);
      continue;
    }
    if (line.startsWith('> ')) {
      if (inList) { html.push('</ul>'); inList = false; }
      if (!inQuote) { html.push('<blockquote>'); inQuote = true; }
      html.push(`${inline(line.slice(2))}<br>`);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (inQuote) { html.push('</blockquote>'); inQuote = false; }
      if (!inList) { html.push('<ul>'); inList = true; }
      html.push(`<li>${inline(line.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }
    if (/^\d+[.、]\s*/.test(line)) {
      if (inQuote) { html.push('</blockquote>'); inQuote = false; }
      if (!inList) { html.push('<ul>'); inList = true; }
      html.push(`<li>${inline(line.replace(/^\d+[.、]\s*/, ''))}</li>`);
      continue;
    }
    closeBlocks();
    html.push(`<p>${inline(line)}</p>`);
  }
  closeBlocks();
  return html.join('');
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => els.toast.classList.remove('show'), 2600);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `请求失败 (${response.status})`);
  return payload;
}

function formatShortTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function autoResizeInput() {
  els.messageInput.style.height = 'auto';
  els.messageInput.style.height = `${Math.min(130, els.messageInput.scrollHeight)}px`;
}

function scrollToBottom() {
  requestAnimationFrame(() => { els.messages.scrollTop = els.messages.scrollHeight; });
}

async function init() {
  bindEvents();
  renderPromptLists();
  renderWelcome();
  renderQuickChips(DEFAULT_CHIPS);
  await Promise.all([loadConfig(), loadStats(), loadPlaces()]);
  if (!state.sessionId) {
    state.sessionId = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem('hs_session_id', state.sessionId);
  }
  await loadSession(state.sessionId);
  await loadSessions();
  renderMap();
  renderLocationSlots();
}

async function loadConfig() {
  try {
    state.config = await api('/api/config');
    const remote = state.config.llm.mode === 'remote';
    els.modeBadge.classList.toggle('remote', remote);
    els.modeText.textContent = remote ? state.config.llm.label : '本地回退讲解';
    els.llmPill.textContent = remote ? state.config.llm.label : '本地回退讲解 · 无需 API Key';
  } catch { showToast('无法读取服务配置'); }
}

async function loadStats() {
  try {
    state.stats = await api('/api/stats');
    els.kbStats.textContent = `${state.stats.documentCount} 篇专题 · ${state.stats.chunkCount} 个分块 · ${state.stats.locations} 个地点`;
  } catch { els.kbStats.textContent = '知识库统计加载失败'; }
}

async function loadPlaces() {
  try {
    state.places = await api('/api/places');
    const order = [
      'guangmingding', 'paiyunting', 'yupinglou', 'yingkesong', 'shixin', 'shizifeng',
      'feilaishi', 'xihai-canyon', 'tianhai', 'aoyufeng', 'baieling', 'yungu-temple',
      'ciguangge', 'zhaixi', 'beihai-hotel', 'taiping-cable', 'huangshan-north-station',
      'tunxi-old-street', 'hongcun', 'xidi'
    ];
    const byId = new Map((state.places.places || []).map((place) => [place.id, place]));
    state.mapPlaces = order.map((id) => byId.get(id)).filter(Boolean);
    const allNames = [
      ...(state.places.places || []).map((place) => place.name),
      ...(state.places.regions || []).map((region) => region.name)
    ];
    const uniqueNames = [...new Set([...order.map((id) => byId.get(id)?.name).filter(Boolean), ...allNames])];
    els.manualLocationList.innerHTML = uniqueNames
      .map((name) => `<option value="${escapeHtml(name)}"></option>`)
      .join('');
  } catch {
    state.places = { places: [], regions: [] };
    state.mapPlaces = [];
  }
}

async function loadSessions() {
  try {
    const data = await api('/api/sessions');
    state.sessions = data.sessions || [];
    renderSessions();
  } catch { state.sessions = []; }
}

async function loadSession(sessionId) {
  try {
    const session = await api(`/api/sessions/${encodeURIComponent(sessionId)}`);
    state.sessionId = session.id;
    localStorage.setItem('hs_session_id', state.sessionId);
    state.session = session;
    state.messages = session.messages || [];
    state.locationState = session.locationState || { origin: null, destination: null };
    state.pendingLocation = session.pendingLocation || null;
    renderMessages();
    renderLocationSlots();
    renderLocationPrompt();
    renderMap();
  } catch {
    state.sessionId = '';
    localStorage.removeItem('hs_session_id');
  }
}

function renderSessions() {
  if (!state.sessions.length) {
    els.sessionList.innerHTML = '<div class="session-empty">暂无历史会话</div>';
    return;
  }
  els.sessionList.innerHTML = state.sessions.map((session) => `
    <button class="session-item ${session.id === state.sessionId ? 'active' : ''}" data-id="${escapeHtml(session.id)}" type="button">
      <span class="si-title">${escapeHtml(session.title || '新的黄山讲解')}</span>
      <span class="si-time">${escapeHtml(formatShortTime(session.updatedAt))}</span>
    </button>`).join('');
  $$('.session-item', els.sessionList).forEach((button) => {
    button.addEventListener('click', async () => {
      await loadSession(button.dataset.id);
      await loadSessions();
      els.sidebar.classList.remove('open');
    });
  });
}

function renderPromptLists() {
  els.promptList.innerHTML = SIDE_PROMPTS.map((prompt) => (
    `<button class="prompt-chip" type="button" data-prompt="${escapeHtml(prompt)}">${escapeHtml(prompt)}</button>`
  )).join('');
  $$('.prompt-chip', els.promptList).forEach((button) => {
    button.addEventListener('click', () => {
      els.messageInput.value = button.dataset.prompt;
      autoResizeInput();
      els.sidebar.classList.remove('open');
      els.messageInput.focus();
    });
  });
}

function renderQuickChips(chips) {
  els.quickChips.innerHTML = chips.map((prompt) => (
    `<button class="quick-chip" type="button" data-prompt="${escapeHtml(prompt)}">${escapeHtml(prompt)}</button>`
  )).join('');
  $$('.quick-chip', els.quickChips).forEach((button) => {
    button.addEventListener('click', () => {
      els.messageInput.value = button.dataset.prompt;
      autoResizeInput();
      els.messageInput.focus();
    });
  });
}

function renderWelcome() {
  els.messages.innerHTML = `
    <div class="welcome" id="welcomeCard">
      <span class="welcome-kicker">RAG · HUANGSHAN</span>
      <h2>你好，我是黄山云导游</h2>
      <p>我熟悉黄山的峰林、路线、索道、门票、住宿、徽州文化与安全常识。回答会先检索本地知识库，再结合你的位置信息生成讲解；如果缺少位置，我会先向你提问，补充后再注入 LLM。</p>
      <div class="welcome-grid">
        <div class="welcome-feature">
          <div class="wf-title"><span class="wf-ico">◈</span> 混合检索</div>
          <div class="wf-desc">BM25 关键词与哈希向量并行召回，叠加位置加权，每条回答可追溯来源。</div>
        </div>
        <div class="welcome-feature">
          <div class="wf-title"><span class="wf-ico">◎</span> 位置容错</div>
          <div class="wf-desc">路线或“附近”问题缺少起点/终点时先追问，拿到地点后再计算距离并注入 LLM。</div>
        </div>
        <div class="welcome-feature">
          <div class="wf-title"><span class="wf-ico">✦</span> 双模式生成</div>
          <div class="wf-desc">支持 OpenAI 兼容接口；未配置 API Key 时自动使用本地回退讲解，开箱即用。</div>
        </div>
      </div>
      <div class="welcome-actions">
        <button class="welcome-action" data-prompt="从光明顶到排云亭怎么走，大概要多久？" type="button">试试位置追问</button>
        <button class="welcome-action" data-prompt="带老人游黄山，路线怎么安排比较轻松？" type="button">规划轻松路线</button>
        <button class="welcome-action" data-prompt="下雨天能去西海大峡谷吗？" type="button">咨询天气安全</button>
      </div>
    </div>`;
  $$('.welcome-action', els.messages).forEach((button) => {
    button.addEventListener('click', () => {
      els.messageInput.value = button.dataset.prompt;
      autoResizeInput();
      sendMessage();
    });
  });
}

function renderMessages() {
  if (!state.messages.length) { renderWelcome(); return; }
  els.messages.innerHTML = '';
  for (const message of state.messages) appendMessageElement(message, false);
  scrollToBottom();
}

function appendMessageElement(message, animate = true) {
  const welcome = $('#welcomeCard', els.messages);
  if (welcome) welcome.remove();
  const row = document.createElement('div');
  row.className = `msg-row ${message.role}`;
  row.dataset.id = message.id || '';
  if (animate) row.style.animation = 'fadeUp .22s ease both';
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = message.role === 'assistant' ? '云' : '我';
  const body = document.createElement('div');
  body.className = 'msg-body';
  const metaTop = document.createElement('div');
  metaTop.className = 'msg-meta-top';
  metaTop.textContent = message.role === 'assistant' ? '黄山云导游' : '游客';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  if (message.role === 'assistant') bubble.innerHTML = renderMarkdown(message.content);
  else bubble.textContent = message.content;
  body.appendChild(metaTop);
  body.appendChild(bubble);
  const meta = message.meta || {};
  if (message.role === 'assistant' && meta.status === 'needs_location') {
    const quick = document.createElement('div');
    quick.className = 'quick-replies';
    const chip = document.createElement('span');
    chip.className = 'msg-chip warn';
    chip.textContent = `位置缺失：${(meta.missing || []).map((slot) => slot === 'origin' ? '当前位置' : '目的地').join('、')}`;
    quick.appendChild(chip);
    for (const reply of meta.quickReplies || []) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quick-reply';
      button.textContent = reply;
      button.addEventListener('click', () => {
        els.messageInput.value = reply;
        autoResizeInput();
        sendMessage();
      });
      quick.appendChild(button);
    }
    body.appendChild(quick);
  }
  if (message.role === 'assistant' && meta.status === 'answered') {
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    if (meta.llm?.source) {
      const chip = document.createElement('span');
      chip.className = 'msg-chip';
      chip.textContent = meta.llm.source === 'local' ? '本地回退生成' : meta.llm.source === 'fallback' ? '远程失败 · 已回退' : `LLM · ${meta.llm.model}`;
      actions.appendChild(chip);
    }
    if (meta.locationContext?.route) {
      const route = meta.locationContext.route;
      const chip = document.createElement('span');
      chip.className = 'msg-chip location';
      chip.textContent = `${route.origin.name} → ${route.destination.name} · 约 ${route.walkingMinutes} 分钟`;
      actions.appendChild(chip);
    } else if (meta.locationContext?.origin) {
      const chip = document.createElement('span');
      chip.className = 'msg-chip location';
      chip.textContent = `位置：${meta.locationContext.origin.name}`;
      actions.appendChild(chip);
    }
    if (meta.sources?.length) {
      const chip = document.createElement('span');
      chip.className = 'msg-chip';
      chip.textContent = `引用 ${meta.sources.length} 个片段`;
      actions.appendChild(chip);
    }
    if (actions.children.length) body.appendChild(actions);
  }
  row.appendChild(avatar);
  row.appendChild(body);
  els.messages.appendChild(row);
  if (animate) scrollToBottom();
  return { row, bubble };
}

function renderLocationSlots() {
  const origin = state.locationState?.origin;
  const destination = state.locationState?.destination;
  els.locationSlots.innerHTML = `
    <div class="loc-slot ${origin ? 'filled' : ''}">
      <span class="slot-dot"></span>
      <span class="slot-name">${origin ? `我在：${escapeHtml(origin.name)}` : '当前位置未设置'}</span>
      ${origin ? '<button class="slot-clear" data-clear="origin" type="button" aria-label="清除当前位置">✕</button>' : ''}
    </div>
    <div class="loc-slot ${destination ? 'filled' : ''}">
      <span class="slot-dot"></span>
      <span class="slot-name">${destination ? `要去：${escapeHtml(destination.name)}` : '目的地未设置'}</span>
      ${destination ? '<button class="slot-clear" data-clear="destination" type="button" aria-label="清除目的地">✕</button>' : ''}
    </div>`;
  $$('.slot-clear', els.locationSlots).forEach((button) => {
    button.addEventListener('click', async () => {
      await updateSessionLocation({ [`clear${button.dataset.clear === 'origin' ? 'Origin' : 'Destination'}`]: true });
    });
  });
}

function renderLocationPrompt() {
  if (!state.pendingLocation) {
    els.locationPromptBar.classList.add('hidden');
    return;
  }
  const missing = state.pendingLocation.missing || [];
  const remaining = missing.filter((slot) => !state.locationState?.[slot]);
  if (!remaining.length) {
    els.locationPromptBar.classList.add('hidden');
    return;
  }
  const label = remaining.map((slot) => slot === 'origin' ? '当前位置' : '目的地').join('、');
  const nextMode = remaining.includes('origin') ? 'origin' : 'destination';
  els.lpTitle.textContent = `需要补充位置：${label}`;
  els.lpDesc.textContent = state.pendingLocation.originalQuestion
    ? `原问题：${state.pendingLocation.originalQuestion}`
    : '可手动输入景点名称、地图选点或使用定位；补充后会注入 LLM 再回答';
  els.lpActions.innerHTML = `
    <button class="lp-btn" id="lpMapBtn" type="button">地图选择</button>
    <button class="lp-btn" id="lpPickBtn" type="button">输入地点</button>`;
  $('#lpMapBtn').addEventListener('click', () => {
    showToast(`点击地图上的景点即可补充为${nextMode === 'origin' ? '当前位置' : '目的地'}`);
    els.workspace.classList.remove('map-hidden');
  });
  $('#lpPickBtn').addEventListener('click', () => openLocationModal(nextMode));
  els.locationPromptBar.classList.remove('hidden');
}

function renderTrace(steps) {
  if (!steps.length) {
    els.traceList.innerHTML = '<div class="trace-empty">发送问题后，这里会实时展示意图识别、位置容错、检索来源与生成模式。</div>';
    return;
  }
  els.traceList.innerHTML = steps.map((step) => `
    <div class="trace-step ${step.tone || ''}">
      <div class="trace-ico">${step.icon || '·'}</div>
      <div class="trace-main">
        <div class="trace-title">${escapeHtml(step.title)}</div>
        <div class="trace-desc">${escapeHtml(step.desc || '')}</div>
      </div>
    </div>`).join('');
}

function setTraceStatus(text, tone = '') {
  els.traceStatus.textContent = text;
  els.traceStatus.className = `trace-status ${tone}`;
}

function renderSources(sources) {
  els.sourceCount.textContent = String(sources.length);
  if (!sources.length) {
    els.sourceList.innerHTML = '<div class="trace-empty">回答生成后展示命中的知识片段与综合得分。</div>';
    return;
  }
  els.sourceList.innerHTML = sources.map((source) => {
    const score = Number(source.score || 0);
    const percent = Math.max(6, Math.min(100, Math.round(score * 100)));
    return `<div class="source-item">
      <div class="source-head">
        <div class="source-title">${escapeHtml(source.docTitle)} · ${escapeHtml(source.section)}</div>
        <span class="source-score">${score.toFixed(2)}</span>
      </div>
      <div class="source-snippet">${escapeHtml(source.snippet || '')}</div>
      <div class="source-bars" title="词法 ${source.bm25 ?? '-'} / 向量 ${source.vectorScore ?? '-'} / 词覆盖 ${source.overlap ?? '-'} / 位置加权 ${source.locationBoost ?? 0}">
        <div class="bar-pill"><i style="width:${percent}%"></i></div>
      </div>
    </div>`;
  }).join('');
}

const MAP_CORE_IDS = new Set([
  'guangmingding', 'lianhuafeng', 'tiandufeng', 'yupinglou', 'yingkesong',
  'shixin', 'shizifeng', 'beihai-hotel', 'paiyunting', 'feilaishi',
  'xihai-canyon', 'tianhai', 'aoyufeng', 'yungu-temple', 'baieling',
  'ciguangge', 'taiping-cable', 'zhaixi'
]);
const MAP_LABEL_PRIORITY = {
  guangmingding: 100, paiyunting: 95, yingkesong: 94, shixin: 90, shizifeng: 88,
  feilaishi: 86, 'xihai-canyon': 85, baieling: 82, 'yungu-temple': 80, zhaixi: 78,
  tianhai: 76, yupinglou: 74, lianhuafeng: 70, tiandufeng: 68, aoyufeng: 64,
  'beihai-hotel': 62, ciguangge: 60, 'taiping-cable': 58
};

function getMapBounds() {
  const core = state.mapPlaces.filter((place) => MAP_CORE_IDS.has(place.id));
  const source = core.length ? core : state.mapPlaces;
  const lats = source.map((place) => place.lat);
  const lngs = source.map((place) => place.lng);
  return {
    minLat: Math.min(...lats) - 0.0035,
    maxLat: Math.max(...lats) + 0.0035,
    minLng: Math.min(...lngs) - 0.0045,
    maxLng: Math.max(...lngs) + 0.0045
  };
}

function resetMapView() {
  state.mapView = {
    zoom: 1,
    centerX: 230,
    centerY: 180,
    drag: null,
    pointers: new Map(),
    pinchStart: null,
    didDrag: false
  };
}

function projectMapPoint(lat, lng, bounds = getMapBounds()) {
  const rawX = 44 + ((lng - bounds.minLng) / (bounds.maxLng - bounds.minLng)) * 372;
  const rawY = 318 - ((lat - bounds.minLat) / (bounds.maxLat - bounds.minLat)) * 268;
  if (rawX >= 30 && rawX <= 430 && rawY >= 34 && rawY <= 326) {
    return { x: rawX, y: rawY, edge: false };
  }
  const dx = rawX - 230;
  const dy = rawY - 180;
  const angle = Math.atan2(dy, dx);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const halfWidth = 196;
  const halfHeight = 142;
  const t = Math.min(
    Math.abs(cos) > 0.001 ? halfWidth / Math.abs(cos) : Infinity,
    Math.abs(sin) > 0.001 ? halfHeight / Math.abs(sin) : Infinity
  );
  return {
    x: Math.max(34, Math.min(426, 230 + cos * t)),
    y: Math.max(38, Math.min(322, 180 + sin * t)),
    edge: true
  };
}

function applyMapZoom(nextZoom, anchorX = 230, anchorY = 180) {
  const clamped = Math.max(0.85, Math.min(3.6, Number(nextZoom) || 1));
  const view = state.mapView;
  const prev = view.zoom;
  const scale = clamped / prev;
  view.centerX = anchorX + (view.centerX - anchorX) / scale;
  view.centerY = anchorY + (view.centerY - anchorY) / scale;
  clampMapCenter();
  view.zoom = clamped;
  renderMap();
}

function clampMapCenter() {
  const view = state.mapView;
  const bound = Math.max(0, (view.zoom - 1) * 190);
  view.centerX = Math.max(230 - bound - 80, Math.min(230 + bound + 80, view.centerX));
  view.centerY = Math.max(180 - bound - 60, Math.min(180 + bound + 60, view.centerY));
}

function focusMapOnPlace(place) {
  if (!place) return;
  const point = projectMapPoint(place.lat, place.lng, getMapBounds());
  const view = state.mapView;
  const screenX = 230 + view.zoom * (point.x - view.centerX);
  const screenY = 180 + view.zoom * (point.y - view.centerY);
  if (screenX >= 34 && screenX <= 426 && screenY >= 34 && screenY <= 326) return;
  view.centerX = point.x;
  view.centerY = point.y;
  clampMapCenter();
}

function clientToSvgPoint(clientX, clientY) {
  const rect = els.mapSvg.getBoundingClientRect();
  if (!rect.width || !rect.height) return { x: 230, y: 180 };
  const { zoom, centerX, centerY } = state.mapView;
  const x = 230 + (clientX - rect.left - rect.width / 2) * (460 / rect.width) / zoom + (centerX - 230);
  const y = 180 + (clientY - rect.top - rect.height / 2) * (360 / rect.height) / zoom + (centerY - 180);
  return { x, y };
}

function renderMap() {
  if (!state.mapPlaces.length) {
    els.mapSvg.innerHTML = '';
    return;
  }
  const places = state.mapPlaces;
  const bounds = getMapBounds();
  const project = (lat, lng) => projectMapPoint(lat, lng, bounds);
  const view = state.mapView;
  const zoom = view.zoom;
  const origin = state.locationState?.origin;
  const destination = state.locationState?.destination;
  const selectedId = state.selectedMapPlace?.id;
  const centerDx = view.centerX - 230;
  const centerDy = view.centerY - 180;
  const transform = `translate(${(230 - 230 * zoom - centerDx * zoom).toFixed(2)} ${(180 - 180 * zoom - centerDy * zoom).toFixed(2)}) scale(${zoom.toFixed(3)})`;

  const grid = [0, 1, 2, 3, 4].map((index) => {
    const x = 44 + index * 93;
    const y = 50 + index * 67;
    return `<line x1="${x}" y1="34" x2="${x}" y2="326" stroke="#ffffff" stroke-width=".7" opacity=".35"/>
      <line x1="28" y1="${y}" x2="432" y2="${y}" stroke="#ffffff" stroke-width=".7" opacity=".35"/>`;
  }).join('');
  const compass = `<g class="map-compass" transform="translate(414 42)">
    <circle r="17" fill="#ffffff" opacity=".8" stroke="#c9d7cf" stroke-width="1"/>
    <path d="M0 -11 L4 4 L0 1 L-4 4 Z" fill="#1b5a4c"/>
    <text x="0" y="-19" text-anchor="middle">N</text>
  </g>`;

  const terrain = `
    <defs>
      <filter id="softShadow" x="-50%" y="-50%" width="200%" height="200%">
        <feDropShadow dx="0" dy="1.2" stdDeviation="1.6" flood-color="#24453b" flood-opacity=".24"/>
      </filter>
      <linearGradient id="ridge" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#bfd7c8" stop-opacity=".6"/>
        <stop offset="1" stop-color="#ebe2cc" stop-opacity=".42"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="460" height="360" fill="transparent"/>
    ${grid}
    <path d="M-20 286 Q70 222 150 260 T285 238 T480 282 L480 380 L-20 380 Z" fill="url(#ridge)"/>
    <path d="M-20 320 Q95 264 180 300 T350 280 T480 312 L480 380 L-20 380 Z" fill="#c9dccf" opacity=".55"/>
    <path d="M44 92 Q130 52 205 90 T384 74" fill="none" stroke="#ffffff" stroke-width="1.4" stroke-dasharray="3 5" opacity=".8"/>
    <path d="M28 214 Q130 174 236 206 T432 188" fill="none" stroke="#ffffff" stroke-width="1.1" stroke-dasharray="2 6" opacity=".62"/>
    <text x="300" y="22" text-anchor="middle" class="map-watermark">黄山核心景区 · 示意地图</text>`;

  let routeLine = '';
  if (origin && destination) {
    const a = project(origin.lat, origin.lng);
    const b = project(destination.lat, destination.lng);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2 - Math.min(24, Math.hypot(b.x - a.x, b.y - a.y) * 0.16);
    const routeMidX = (a.x + b.x) / 2;
    const routeMidY = (a.y + b.y) / 2 - Math.min(18, Math.hypot(b.x - a.x, b.y - a.y) * 0.12);
    routeLine = `<path d="M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}" fill="none" stroke="#b7822f" stroke-width="3" stroke-dasharray="8 6" stroke-linecap="round" opacity=".95"/>
      <g transform="translate(${routeMidX.toFixed(1)} ${routeMidY.toFixed(1)})" class="route-label">
        <rect x="-30" y="-11" width="60" height="20" rx="10" fill="#fff8e9" stroke="#b7822f" stroke-width="1"/>
        <text x="0" y="3" text-anchor="middle">路线示意</text>
      </g>`;
  }

  const labelLimit = zoom >= 1.9 ? 18 : zoom >= 1.35 ? 9 : 6;
  const orderedPlaces = places
    .map((place) => {
      const point = project(place.lat, place.lng);
      const isOrigin = origin?.id === place.id;
      const isDestination = destination?.id === place.id;
      const isSelected = selectedId === place.id;
      const screenX = 230 + zoom * (point.x - view.centerX);
      const screenY = 180 + zoom * (point.y - view.centerY);
      const onScreen = screenX >= -30 && screenX <= 490 && screenY >= -24 && screenY <= 384;
      return { place, point, isOrigin, isDestination, isSelected, onScreen, force: isOrigin || isDestination || isSelected, edge: point.edge };
    })
    .filter((item) => item.onScreen || item.force)
    .sort((a, b) => {
      if (a.force !== b.force) return a.force ? -1 : 1;
      return (MAP_LABEL_PRIORITY[b.place.id] || 50) - (MAP_LABEL_PRIORITY[a.place.id] || 50);
    });

  const labelById = new Map();
  const placedBoxes = [];
  for (const item of orderedPlaces) {
    if (!item.force && labelById.size >= labelLimit) continue;
    const text = item.place.name.replace('（汤口）', '');
    const width = [...text].length * 14 + 4;
    const rawCandidates = [
      { anchor: 'start', dx: 10, dy: 4, x1: item.point.x + 10, x2: item.point.x + 10 + width, y1: item.point.y - 10, y2: item.point.y + 5 },
      { anchor: 'end', dx: -10, dy: 4, x1: item.point.x - 10 - width, x2: item.point.x - 10, y1: item.point.y - 10, y2: item.point.y + 5 },
      { anchor: 'middle', dx: 0, dy: -11, x1: item.point.x - width / 2, x2: item.point.x + width / 2, y1: item.point.y - 25, y2: item.point.y - 10 },
      { anchor: 'middle', dx: 0, dy: 19, x1: item.point.x - width / 2, x2: item.point.x + width / 2, y1: item.point.y + 6, y2: item.point.y + 21 }
    ];
    const candidates = rawCandidates.filter((box) => item.force || (box.x1 >= 4 && box.x2 <= 456 && box.y1 >= 4 && box.y2 <= 356));
    const intersects = (a, b) => a.x1 < b.x2 + 2 && a.x2 > b.x1 - 2 && a.y1 < b.y2 + 2 && a.y2 > b.y1 - 2;
    const chosen = candidates.find((box) => !placedBoxes.some((other) => intersects(box, other))) || (item.force ? candidates[0] : null);
    if (!chosen) continue;
    placedBoxes.push(chosen);
    labelById.set(item.place.id, { ...chosen, text });
  }

  const nodes = orderedPlaces.map((item) => {
    const { place, point, isOrigin, isDestination, isSelected } = item;
    const { x, y } = point;
    const fill = isOrigin ? '#c04a32' : isDestination ? '#b7822f' : place.type === 'peak' ? '#2c6e5c' : '#4d7d8f';
    const radius = isOrigin || isDestination ? 6.4 : isSelected ? 5.8 : 4.4;
    const label = labelById.get(place.id);
    return `<g class="map-node ${isSelected || isOrigin || isDestination ? 'selected' : ''} ${item.edge ? 'peripheral' : ''}" data-id="${place.id}" transform="translate(${x.toFixed(1)},${y.toFixed(1)})">
      ${isOrigin || isDestination ? `<circle r="${radius + 6}" fill="${fill}" opacity=".17"/>` : ''}
      ${item.edge ? `<circle r="${radius + 2.6}" fill="none" stroke="#4d7d8f" stroke-width="1.1" stroke-dasharray="2 2" opacity=".8"/>` : ''}
      <circle class="node-dot" r="${radius}" fill="${fill}" stroke="#fff" stroke-width="2" filter="url(#softShadow)"/>
      ${label ? `<text x="${label.dx}" y="${label.dy}" text-anchor="${label.anchor}">${escapeHtml(label.text)}</text>` : ''}
    </g>`;
  }).join('');

  els.mapSvg.innerHTML = `<g id="mapViewport" data-zoom-high="${zoom >= 1.8}" transform="${transform}">${terrain}${routeLine}${nodes}</g>${compass}<text x="230" y="348" text-anchor="middle" class="map-credit">双指缩放 · 滚轮缩放 · 拖拽平移 · 双击放大</text>`;
  if (els.mapZoomIndicator) els.mapZoomIndicator.textContent = `${Math.round(zoom * 100)}%`;
  $$('.map-node', els.mapSvg).forEach((node) => {
    node.addEventListener('click', () => {
      if (state.mapView.didDrag) return;
      const place = places.find((item) => item.id === node.dataset.id);
      if (place) handleMapPlaceClick(place);
    });
  });
  renderPlaceDetail();
}

function renderPlaceDetail() {
  const place = state.selectedMapPlace
    || state.locationState?.destination
    || state.locationState?.origin
    || state.mapPlaces.find((item) => item.id === 'guangmingding');
  if (!place) return;
  const origin = state.locationState?.origin;
  const destination = state.locationState?.destination;
  const isOrigin = origin?.id === place.id;
  const isDestination = destination?.id === place.id;
  const typeLabel = {
    peak: '山峰', station: '索道/站点', transport: '交通枢纽', hotel: '住宿',
    valley: '峡谷', hub: '补给枢纽', attraction: '景点', landmark: '地标', gateway: '门户', zone: '片区', city: '城区'
  }[place.type] || '景点';
  const meta = [
    typeLabel,
    place.elevation ? `海拔 ${place.elevation} 米` : null,
    `坐标 ${Number(place.lat).toFixed(3)}, ${Number(place.lng).toFixed(3)}`
  ].filter(Boolean);
  els.placeDetail.innerHTML = `
    <div class="pd-name">${escapeHtml(place.name)} ${isOrigin ? '· 当前定位' : isDestination ? '· 目的地' : ''}</div>
    <div class="pd-desc">${escapeHtml(place.description || '')}</div>
    <div class="pd-meta">${meta.map((item) => `<span class="msg-chip">${escapeHtml(item)}</span>`).join('')}</div>
    <div class="pd-actions">
      <button class="mini-btn" data-act="origin" type="button">设为当前位置</button>
      <button class="mini-btn" data-act="destination" type="button">设为目的地</button>
      <button class="mini-btn" data-act="ask" type="button">问问这里</button>
    </div>`;
  $$('.pd-actions .mini-btn', els.placeDetail).forEach((button) => {
    button.addEventListener('click', () => handlePlaceAction(place, button.dataset.act));
  });
}

async function handleMapPlaceClick(place) {
  state.selectedMapPlace = place;
  renderMap();
  const pending = state.pendingLocation;
  if (pending) {
    const missing = pending.missing || [];
    if (missing.length === 2) {
      if (!state.locationState.origin) {
        await updateSessionLocation({ originId: place.id });
        showToast(`已把「${place.name}」设为当前位置，请再点一个目的地`);
      } else {
        await updateSessionLocation({ destinationId: place.id });
        showToast(`已把「${place.name}」设为目的地`);
      }
    } else if (missing.includes('origin') && !state.locationState.origin) {
      await updateSessionLocation({ originId: place.id });
      showToast(`已把「${place.name}」设为当前位置`);
    } else if (missing.includes('destination') && !state.locationState.destination) {
      await updateSessionLocation({ destinationId: place.id });
      showToast(`已把「${place.name}」设为目的地`);
    } else {
      await updateSessionLocation({ originId: place.id });
      showToast(`已把「${place.name}」设为当前位置`);
    }
  }
}

async function handlePlaceAction(place, action) {
  if (action === 'origin') {
    focusMapOnPlace(place);
    await updateSessionLocation({ originId: place.id });
    showToast(`已把「${place.name}」设为当前位置`);
  } else if (action === 'destination') {
    focusMapOnPlace(place);
    await updateSessionLocation({ destinationId: place.id });
    showToast(`已把「${place.name}」设为目的地`);
  } else if (action === 'ask') {
    els.messageInput.value = `我在${place.name}，附近有什么值得看的？`;
    autoResizeInput();
    sendMessage();
  }
}

async function updateSessionLocation(payload) {
  try {
    const result = await api(`/api/sessions/${encodeURIComponent(state.sessionId)}/location`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    state.locationState = result.locationState || { origin: null, destination: null };
    const pending = state.pendingLocation ? { ...state.pendingLocation } : null;
    const missing = pending?.missing || [];
    const origin = state.locationState.origin;
    const destination = state.locationState.destination;
    let remainingMissing = [];
    if (pending) {
      if (pending.intent === 'nearby') {
        remainingMissing = origin ? [] : ['origin'];
      } else if (pending.intent === 'where') {
        remainingMissing = destination || origin ? [] : ['destination'];
      } else {
        remainingMissing = missing.filter((slot) => !(slot === 'origin' ? origin : destination));
      }
      state.pendingLocation = remainingMissing.length
        ? { ...pending, missing: remainingMissing }
        : null;
    }
    renderLocationSlots();
    renderLocationPrompt();
    renderMap();
    updateQuickChipsForLocation();
    if (pending && pending.originalQuestion && remainingMissing.length === 0) {
      const originName = origin?.name || '当前位置';
      const destinationName = destination?.name || '';
      let followUp = pending.originalQuestion;
      if (pending.intent === 'route' && destinationName) {
        followUp = `从${originName}到${destinationName}怎么走？`;
      } else if (pending.intent === 'nearby') {
        followUp = `我在${originName}，附近有什么？`;
      }
      await sendMessage(followUp);
    }
  } catch (error) {
    showToast(error.message);
  }
}

function normalizePlaceQuery(value) {
  return String(value || '').trim();
}

async function searchPlaces(query, limit = 6) {
  const trimmed = normalizePlaceQuery(query);
  const response = await api(`/api/places/search?q=${encodeURIComponent(trimmed)}&limit=${limit}`);
  return response.results || [];
}

async function resolveManualPlace(query, role, sourceLabel = '') {
  const text = normalizePlaceQuery(query);
  if (!text) {
    showToast('请先输入黄山景点或区域名称');
    return { ok: false };
  }
  try {
    const results = await searchPlaces(text, 5);
    const exact = results.find((item) => normalizePlaceQuery(item.name) === text);
    const picked = exact || results[0];
    if (!picked) {
      els.manualLocationHint.textContent = `未找到“${text}”，试试“光明顶”“排云亭”“迎客松”“云谷寺”等具体名称`;
      showToast(`未找到“${text}”，请换用更具体的黄山景点名称`);
      return { ok: false, results: [] };
    }
    const payload = role === 'origin'
      ? { originId: picked.id }
      : { destinationId: picked.id };
    focusMapOnPlace(picked);
    await updateSessionLocation(payload);
    const message = sourceLabel
      ? `已将${sourceLabel}设为「${picked.name}」`
      : `已设为${role === 'origin' ? '当前位置' : '目的地'}：${picked.name}`;
    showToast(message);
    return { ok: true, place: picked, results };
  } catch (error) {
    els.manualLocationHint.textContent = error.message;
    showToast(error.message);
    return { ok: false, error: error.message };
  }
}

async function handleManualSidebar(role) {
  const input = els.manualLocationInput;
  if (state.manualLocation.busy) return;
  const query = normalizePlaceQuery(input.value);
  if (!query) {
    els.manualLocationHint.textContent = '请输入景点名称，例如：光明顶、排云亭、迎客松';
    input.focus();
    showToast('请输入黄山景点名称');
    return;
  }
  state.manualLocation.busy = true;
  try {
    const result = await resolveManualPlace(query, role);
    if (result.ok) {
      els.manualLocationHint.textContent = `已设置${role === 'origin' ? '当前位置' : '目的地'}：${result.place.name}`;
      input.value = '';
    }
  } finally {
    state.manualLocation.busy = false;
  }
}

async function refreshManualSuggestions() {
  if (!els.manualLocationList) return;
  const query = normalizePlaceQuery(els.manualLocationInput?.value);
  if (query.length < 1) return;
  try {
    const results = await searchPlaces(query, 8);
    if (!els.manualLocationList) return;
    els.manualLocationList.innerHTML = results
      .map((item) => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.typeLabel)}</option>`)
      .join('');
  } catch {
    // 联想失败不阻断手动输入，直接提交时仍会校验
  }
}

function updateQuickChipsForLocation() {
  const origin = state.locationState?.origin;
  if (origin) {
    renderQuickChips([
      `${origin.name}附近有什么？`,
      `从${origin.name}到排云亭怎么走？`,
      `从${origin.name}到迎客松怎么走？`,
      '带老人游黄山怎么安排？'
    ]);
  } else {
    renderQuickChips(DEFAULT_CHIPS);
  }
}

function openLocationModal(mode = 'origin') {
  state.modal = { open: true, tab: 'manual', selectedId: null, manualQuery: '', manualResult: null, mode, coords: null };
  els.locationModal.classList.remove('hidden');
  renderModal();
}

function closeLocationModal() {
  state.modal.open = false;
  els.locationModal.classList.add('hidden');
}

function renderModal() {
  $$('.modal-tab', els.locationModal).forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === state.modal.tab);
  });
  if (state.modal.tab === 'manual') {
    const modeLabel = state.modal.mode === 'origin' ? '当前位置' : '目的地';
    const picked = state.modal.manualResult;
    els.modalBody.innerHTML = `
      <div class="manual-modal-form">
        <div class="coord-hint">直接输入黄山景点、片区或交通枢纽名称，支持模糊匹配（如“光明”“排云”“北站”）。确认后会同步到当前会话，并自动补全你的位置。</div>
        <div class="field">
          <label for="modalManualInput">输入${modeLabel}名称</label>
          <input id="modalManualInput" type="text" list="modalManualList" placeholder="例如 光明顶 / 排云亭 / 迎客松 / 云谷寺" value="${escapeHtml(state.modal.manualQuery || '')}" autocomplete="off">
          <datalist id="modalManualList"></datalist>
        </div>
        <div class="manual-search-row">
          <button class="mini-btn" id="modalManualSearchBtn" type="button">搜索匹配</button>
          <span class="manual-search-tip">输入后点击“搜索匹配”，再确认位置</span>
        </div>
        <div class="manual-result-list" id="modalManualResults">
          ${picked ? renderManualResultCard(picked) : ''}
        </div>
      </div>`;
    const input = $('#modalManualInput');
    const populate = async () => {
      const query = normalizePlaceQuery(input?.value);
      try {
        const results = await searchPlaces(query, 8);
        const list = $('#modalManualList');
        if (list) {
          list.innerHTML = results.map((item) => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.typeLabel)}</option>`).join('');
        }
        if (state.modal.manualQuery !== query) {
          state.modal.manualQuery = query;
          state.modal.manualResult = null;
        }
      } catch { /* 忽略联想错误 */ }
    };
    input.addEventListener('input', () => {
      state.modal.manualQuery = input.value;
      state.modal.manualResult = null;
      clearTimeout(state.modal.manualTimer);
      state.modal.manualTimer = setTimeout(populate, 160);
      const results = $('#modalManualResults');
      if (results) results.innerHTML = '';
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        searchManualInModal();
      }
    });
    $('#modalManualSearchBtn').addEventListener('click', searchManualInModal);
    bindManualResultCards();
    setTimeout(() => input?.focus(), 0);
    return;
  }
  if (state.modal.tab === 'pick') {
    const groups = [
      { title: '核心景点', items: state.mapPlaces.slice(0, 12) },
      { title: '交通与周边', items: state.mapPlaces.slice(12) }
    ];
    els.modalBody.innerHTML = groups.map((group) => `
      <div class="picker-group-title">${escapeHtml(group.title)}</div>
      <div class="picker-grid">
        ${group.items.map((place) => `<button class="picker-item ${state.modal.selectedId === place.id ? 'selected' : ''}" data-id="${place.id}" type="button">
          <div class="picker-name">${escapeHtml(place.name)}</div>
          <div class="picker-meta">${place.elevation ? `海拔 ${place.elevation} 米` : Number(place.lat).toFixed(2) + ', ' + Number(place.lng).toFixed(2)}</div>
        </button>`).join('')}
      </div>`).join('');
    $$('.picker-item', els.modalBody).forEach((button) => {
      button.addEventListener('click', () => {
        state.modal.selectedId = button.dataset.id;
        renderModal();
      });
    });
  } else {
    els.modalBody.innerHTML = `
      <div class="coord-form">
        <div class="coord-hint">输入黄山附近的经纬度，或直接使用设备 GPS 定位。坐标会匹配到最近的黄山地点，再注入 Agent 的路线估算与 LLM 讲解。</div>
        <div class="coord-row">
          <div class="field">
            <label for="latInput">纬度（Latitude）</label>
            <input id="latInput" type="number" step="0.0001" placeholder="例如 30.1328" value="${state.modal.coords?.lat ?? ''}">
          </div>
          <div class="field">
            <label for="lngInput">经度（Longitude）</label>
            <input id="lngInput" type="number" step="0.0001" placeholder="例如 118.1690" value="${state.modal.coords?.lng ?? ''}">
          </div>
        </div>
        <div class="coord-actions">
          <button class="mini-btn" id="modalGpsBtn" type="button">使用设备定位</button>
          <button class="mini-btn" id="fillGuangmingBtn" type="button">填入光明顶示例</button>
        </div>
      </div>`;
    $('#modalGpsBtn').addEventListener('click', async () => {
      try {
        state.modal.coords = await requestGeolocation();
        renderModal();
        showToast('已获取设备定位');
      } catch (error) { showToast(error.message); }
    });
    $('#fillGuangmingBtn').addEventListener('click', () => {
      state.modal.coords = { lat: 30.1328, lng: 118.169 };
      renderModal();
    });
  }
}

function renderManualResultCard(place) {
  return `<button class="manual-result-card" data-id="${escapeHtml(place.id)}" type="button">
    <div class="manual-result-head">
      <span class="manual-result-name">${escapeHtml(place.name)}</span>
      <span class="manual-result-type">${escapeHtml(place.typeLabel || '地点')}</span>
    </div>
    <div class="manual-result-meta">${place.elevation ? `海拔 ${place.elevation} 米 · ` : ''}${escapeHtml(place.description || '')}</div>
  </button>`;
}

async function searchManualInModal() {
  const input = $('#modalManualInput');
  const query = normalizePlaceQuery(input?.value);
  const resultsEl = $('#modalManualResults');
  if (!query) {
    if (resultsEl) resultsEl.innerHTML = '<div class="manual-empty">请输入景点名称后再搜索。</div>';
    return;
  }
  state.modal.manualQuery = query;
  try {
    const results = await searchPlaces(query, 6);
    if (!results.length) {
      state.modal.manualResult = null;
      if (resultsEl) {
        resultsEl.innerHTML = `<div class="manual-empty">未找到“${escapeHtml(query)}”。请尝试“光明顶”“排云亭”“迎客松”“云谷寺”“黄山北站”等名称。</div>`;
      }
      return;
    }
    state.modal.manualResult = results.find((item) => normalizePlaceQuery(item.name) === query) || results[0];
    if (resultsEl) {
      resultsEl.innerHTML = results.map((item) => renderManualResultCard(item)).join('');
      bindManualResultCards();
    }
  } catch (error) {
    if (resultsEl) resultsEl.innerHTML = `<div class="manual-empty">${escapeHtml(error.message)}</div>`;
  }
}

function bindManualResultCards() {
  $$('.manual-result-card', els.modalBody).forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.dataset.id;
      const place = state.mapPlaces.find((item) => item.id === id)
        || (state.places?.places || []).find((item) => item.id === id)
        || { id, name: card.querySelector('.manual-result-name')?.textContent || '' };
      state.modal.manualResult = place;
      state.modal.selectedId = id;
      $$('.manual-result-card', els.modalBody).forEach((item) => item.classList.toggle('selected', item.dataset.id === id));
    });
    card.addEventListener('dblclick', applyModalLocation);
  });
}

async function applyModalLocation() {
  if (state.modal.tab === 'manual') {
    const query = state.modal.manualQuery || normalizePlaceQuery($('#modalManualInput')?.value);
    if (!query) { showToast('请先输入景点名称'); return; }
    const results = await searchPlaces(query, 6);
    const exact = results.find((item) => normalizePlaceQuery(item.name) === query);
    const picked = state.modal.manualResult || exact || results[0];
    if (!picked) { showToast(`未找到“${query}”，请换用更具体的黄山景点名称`); return; }
    const payload = state.modal.mode === 'origin' ? { originId: picked.id } : { destinationId: picked.id };
    focusMapOnPlace(picked);
    await updateSessionLocation(payload);
    closeLocationModal();
    showToast(`已补充「${picked.name}」为${state.modal.mode === 'origin' ? '当前位置' : '目的地'}`);
    return;
  }
  if (state.modal.tab === 'pick') {
    const place = state.mapPlaces.find((item) => item.id === state.modal.selectedId);
    if (!place) { showToast('请先选择一个地点'); return; }
    const payload = state.modal.mode === 'origin' ? { originId: place.id } : { destinationId: place.id };
    await updateSessionLocation(payload);
    closeLocationModal();
    showToast(`已补充「${place.name}」`);
    return;
  }
  const lat = Number($('#latInput')?.value);
  const lng = Number($('#lngInput')?.value);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    showToast('请输入有效的经纬度');
    return;
  }
  await updateSessionLocation({ lat, lng });
  closeLocationModal();
  showToast('已根据坐标匹配最近地点');
}

function requestGeolocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('当前浏览器不支持定位，请直接输入景点或经纬度'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      (error) => reject(new Error(error.code === 1 ? '定位权限被拒绝，请手动选择景点或输入经纬度' : '无法获取定位，请手动选择景点')),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });
}

async function handleLocateButton() {
  els.locateBtn.disabled = true;
  els.gpsHint.textContent = '正在获取设备定位…';
  try {
    const coords = await requestGeolocation();
    await updateSessionLocation({ lat: coords.lat, lng: coords.lng });
    const origin = state.locationState?.origin;
    els.gpsHint.textContent = origin
      ? `已匹配最近地点：${origin.name}`
      : '已记录坐标，但距离黄山较远，建议手动选择景点';
    showToast(origin ? `定位成功：${origin.name}` : '定位成功，但不在黄山附近');
  } catch (error) {
    els.gpsHint.textContent = error.message;
    showToast(error.message);
  } finally {
    els.locateBtn.disabled = false;
  }
}

async function sendMessage(overrideText) {
  if (state.streaming) return;
  const text = (overrideText ?? els.messageInput.value).trim();
  if (!text) return;
  els.messageInput.value = '';
  autoResizeInput();

  const userMessage = { id: `tmp_${Date.now()}`, role: 'user', content: text };
  state.messages.push(userMessage);
  appendMessageElement(userMessage);
  scrollToBottom();

  const traceSteps = [];
  renderTrace(traceSteps);
  renderSources([]);
  setTraceStatus('运行中', 'running');
  state.streaming = true;
  els.sendBtn.disabled = true;

  const assistantShell = appendMessageElement({ role: 'assistant', content: '', meta: {} });
  assistantShell.bubble.innerHTML = '<span class="typing-dots"><i></i><i></i><i></i></span>';
  let streamedText = '';
  let assistantMessage = null;
  let streamError = null;
  const pushTrace = (step) => {
    traceSteps.push(step);
    renderTrace(traceSteps);
  };

  try {
    const response = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: state.sessionId, message: text })
    });
    if (!response.ok || !response.body) throw new Error(`流式接口异常 (${response.status})`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const handleEvent = (event, data) => {
      if (event === 'agent_start') {
        pushTrace({ icon: '①', title: 'Agent 启动', desc: `识别意图：${data.intent || 'general'}` });
      } else if (event === 'intent') {
        const entityText = (data.entities || []).length
          ? `，实体：${data.entities.map((item) => `${item.name}(${item.role === 'origin' ? '起点' : item.role === 'destination' ? '终点' : '参考'})`).join('、')}`
          : '';
        pushTrace({ icon: '②', title: '意图与实体抽取', desc: `意图=${data.intent}${entityText}` });
      } else if (event === 'location_check') {
        state.pendingLocation = { intent: 'route', missing: data.missing || [], originalQuestion: text };
        renderLocationPrompt();
        pushTrace({
          icon: '!',
          tone: 'warn',
          title: '位置信息缺失 · 已挂起生成',
          desc: `${data.question} 补充后将自动回填并继续检索与注入 LLM。`
        });
      } else if (event === 'location') {
        const ctx = data.locationContext;
        state.lastLocationContext = ctx;
        if (ctx?.origin) state.locationState.origin = ctx.origin;
        if (ctx?.destination) state.locationState.destination = ctx.destination;
        renderLocationSlots();
        renderMap();
        if (ctx?.route) {
          pushTrace({
            icon: '③',
            tone: 'gold',
            title: '位置信息已补全',
            desc: `${ctx.route.origin.name} → ${ctx.route.destination.name}，直线 ${ctx.route.straightMeters} 米，估算步行 ${ctx.route.walkingMeters} 米 / ${ctx.route.walkingMinutes} 分钟，朝${ctx.route.direction}方向。`
          });
        } else if (ctx?.nearby?.length) {
          pushTrace({
            icon: '③',
            tone: 'gold',
            title: '附近地点计算',
            desc: ctx.nearby.slice(0, 3).map((item) => `${item.name} ${item.distanceMeters} 米`).join('；')
          });
        } else {
          pushTrace({ icon: '③', title: '位置上下文', desc: ctx?.origin?.name ? `当前位置：${ctx.origin.name}` : '已注入会话位置状态' });
        }
      } else if (event === 'retrieval') {
        renderSources(data.sources || []);
        pushTrace({
          icon: '④',
          title: '混合检索完成',
          desc: `命中 ${data.sources?.length || 0} 个片段，置信度 ${data.confidence}，最高分 ${Number(data.topScore || 0).toFixed(2)}；关键词：${(data.tokens || []).slice(0, 8).join(' / ')}`
        });
      } else if (event === 'token') {
        streamedText += data.delta || '';
        assistantShell.bubble.innerHTML = renderMarkdown(streamedText);
        scrollToBottom();
      } else if (event === 'message') {
        assistantMessage = data;
        assistantShell.bubble.innerHTML = renderMarkdown(data.content || streamedText);
      } else if (event === 'done') {
        setTraceStatus(data.status === 'needs_location' ? '等待补充位置' : '已完成', data.status === 'needs_location' ? 'needs' : 'done');
        if (data.status === 'answered') {
          pushTrace({
            icon: '⑤',
            title: 'LLM 讲解生成',
            desc: data.llm?.source === 'remote'
              ? `远程模型 ${data.llm.model} 已结合检索片段与位置上下文生成回答。`
              : data.llm?.source === 'fallback'
                ? '远程模型不可用，已自动降级为本地回退讲解。'
                : '当前为本地回退讲解：基于检索片段、位置估算与规则模板生成。'
          });
        }
      } else if (event === 'error') {
        streamError = data.message || '流式请求失败';
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() || '';
      for (const frame of frames) {
        const lines = frame.split('\n');
        const eventLine = lines.find((line) => line.startsWith('event: '));
        const dataLine = lines.find((line) => line.startsWith('data: '));
        if (!eventLine || !dataLine) continue;
        try {
          handleEvent(eventLine.slice(7).trim(), JSON.parse(dataLine.slice(6)));
        } catch { /* 忽略无法解析的单帧 */ }
      }
    }
    if (streamError) throw new Error(streamError);
  } catch (error) {
    streamError = error.message;
  }

  state.streaming = false;
  els.sendBtn.disabled = false;

  if (streamError) {
    assistantShell.bubble.innerHTML = renderMarkdown(`请求失败：${streamError}\n\n请确认服务已启动，或稍后重试。`);
    setTraceStatus('失败', 'needs');
    pushTrace({ icon: '×', tone: 'warn', title: '请求失败', desc: streamError });
    return;
  }

  if (assistantMessage) {
    state.messages.push(assistantMessage);
    state.pendingLocation = assistantMessage.meta?.status === 'needs_location'
      ? { intent: assistantMessage.meta.intent, missing: assistantMessage.meta.missing, originalQuestion: text }
      : null;
    renderLocationPrompt();
    if (assistantMessage.meta?.locationContext) {
      state.lastLocationContext = assistantMessage.meta.locationContext;
      if (assistantMessage.meta.locationContext.origin) state.locationState.origin = assistantMessage.meta.locationContext.origin;
      if (assistantMessage.meta.locationContext.destination) state.locationState.destination = assistantMessage.meta.locationContext.destination;
      renderLocationSlots();
      renderMap();
      updateQuickChipsForLocation();
    }
    if (assistantShell.row?.parentNode) assistantShell.row.remove();
    appendMessageElement(assistantMessage, false);
    scrollToBottom();
  }
  loadSessions();
}

function bindEvents() {
  els.composer.addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage();
  });
  els.messageInput.addEventListener('input', autoResizeInput);
  els.messageInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });
  els.newChatBtn.addEventListener('click', async () => {
    const id = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    state.sessionId = id;
    localStorage.setItem('hs_session_id', id);
    state.session = null;
    state.messages = [];
    state.pendingLocation = null;
    state.locationState = { origin: null, destination: null };
    state.lastLocationContext = null;
    state.selectedMapPlace = null;
    renderMessages();
    renderLocationSlots();
    renderLocationPrompt();
    renderMap();
    renderQuickChips(DEFAULT_CHIPS);
    renderTrace([]);
    renderSources([]);
    setTraceStatus('待命');
    await loadSessions();
    els.sidebar.classList.remove('open');
    els.messageInput.focus();
  });
  els.clearLocationBtn.addEventListener('click', () => updateSessionLocation({ clear: true }));
  els.locateBtn.addEventListener('click', handleLocateButton);
  els.toggleMapBtn.addEventListener('click', () => {
    const hidden = els.workspace.classList.toggle('map-hidden');
    els.toggleMapBtn.textContent = hidden ? '显示地图' : '隐藏地图';
  });
  els.resetMapBtn.addEventListener('click', () => {
    state.selectedMapPlace = null;
    resetMapView();
    renderMap();
  });
  els.mapZoomInBtn.addEventListener('click', () => applyMapZoom(state.mapView.zoom * 1.25));
  els.mapZoomOutBtn.addEventListener('click', () => applyMapZoom(state.mapView.zoom / 1.25));
  els.mapFitBtn.addEventListener('click', () => {
    resetMapView();
    renderMap();
    showToast('已回到黄山核心景区视图');
  });
  bindMapGestures();
  els.mapSvg.addEventListener('click', (event) => {
    if (event.target === els.mapSvg || event.target?.id === 'mapViewport' || event.target?.tagName === 'rect') {
      state.selectedMapPlace = null;
      renderPlaceDetail();
    }
  });
  els.manualOriginBtn.addEventListener('click', () => handleManualSidebar('origin'));
  els.manualDestinationBtn.addEventListener('click', () => handleManualSidebar('destination'));
  els.manualLocationInput.addEventListener('input', () => {
    clearTimeout(state.manualLocation.timer);
    state.manualLocation.timer = setTimeout(refreshManualSuggestions, 160);
  });
  els.manualLocationInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleManualSidebar('origin');
    }
  });
  els.menuBtn.addEventListener('click', () => els.sidebar.classList.toggle('open'));
  els.locationModal.addEventListener('click', (event) => {
    if (event.target === els.locationModal) closeLocationModal();
  });
  els.closeModalBtn.addEventListener('click', closeLocationModal);
  els.applyLocationBtn.addEventListener('click', applyModalLocation);
  $$('.modal-tab', els.locationModal).forEach((tab) => {
    tab.addEventListener('click', () => {
      state.modal.tab = tab.dataset.tab;
      renderModal();
    });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeLocationModal();
  });
}

function bindMapGestures() {
  const svg = els.mapSvg;
  if (!svg) return;

  svg.addEventListener('wheel', (event) => {
    event.preventDefault();
    const point = clientToSvgPoint(event.clientX, event.clientY);
    const factor = event.deltaY < 0 ? 1.22 : 1 / 1.22;
    applyMapZoom(state.mapView.zoom * factor, point.x, point.y);
  }, { passive: false });

  svg.addEventListener('pointerdown', (event) => {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;
    const pointers = state.mapView.pointers;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    state.mapView.didDrag = false;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      state.mapView.pinchStart = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        zoom: state.mapView.zoom,
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2
      };
    } else if (pointers.size === 1) {
      state.mapView.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        centerX: state.mapView.centerX,
        centerY: state.mapView.centerY
      };
    }
  });

  window.addEventListener('pointermove', (event) => {
    const pointers = state.mapView.pointers;
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    if (pointers.size === 2 && state.mapView.pinchStart) {
      const [a, b] = [...pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const start = state.mapView.pinchStart;
      if (start.distance > 0) {
        const point = clientToSvgPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
        const nextZoom = start.zoom * (distance / start.distance);
        state.mapView.didDrag = true;
        applyMapZoom(nextZoom, point.x, point.y);
      }
      return;
    }

    const drag = state.mapView.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.hypot(dx, dy) < 4) return;
    state.mapView.didDrag = true;
    const zoom = state.mapView.zoom;
    state.mapView.centerX = drag.centerX - dx * (460 / rect.width) / zoom;
    state.mapView.centerY = drag.centerY - dy * (360 / rect.height) / zoom;
    clampMapCenter();
    const view = state.mapView;
    const centerDx = view.centerX - 230;
    const centerDy = view.centerY - 180;
    const transform = `translate(${(230 - 230 * zoom - centerDx * zoom).toFixed(2)} ${(180 - 180 * zoom - centerDy * zoom).toFixed(2)}) scale(${zoom.toFixed(3)})`;
    const viewport = $('#mapViewport', svg);
    if (viewport) viewport.setAttribute('transform', transform);
  });

  const endPointer = (event) => {
    state.mapView.pointers.delete(event.pointerId);
    if (state.mapView.pointers.size === 0) {
      state.mapView.drag = null;
      state.mapView.pinchStart = null;
    }
    if (state.mapView.pointers.size === 1) {
      const [remaining] = [...state.mapView.pointers.entries()];
      state.mapView.drag = {
        pointerId: remaining[0],
        startX: remaining[1].x,
        startY: remaining[1].y,
        centerX: state.mapView.centerX,
        centerY: state.mapView.centerY
      };
      state.mapView.pinchStart = null;
    }
    if (state.mapView.didDrag) {
      setTimeout(() => { state.mapView.didDrag = false; }, 40);
    }
  };
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  svg.addEventListener('dblclick', (event) => {
    event.preventDefault();
    const point = clientToSvgPoint(event.clientX, event.clientY);
    applyMapZoom(state.mapView.zoom >= 2.2 ? 1 : state.mapView.zoom * 1.45, point.x, point.y);
  });
}

init().catch((error) => {
  console.error(error);
  showToast('初始化失败，请刷新页面');
});
