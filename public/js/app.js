// 熬期末粥 · 应用主逻辑：魔法仪式流程 → 大模型熬制 → 药水柜 → 阅读器 → 药水精灵
import { themeById, drawRandomTheme, applyAppTheme, themeForCourse, THEME_LIST, noteThemeVars } from './themes.js';
import { COURSE_PALETTE, PRESET_POTIONS } from './presets.js';
import { esc, rich, renderNoteReader, bindNoteReader, buildStandaloneHTML } from './notes.js';
import { chunkText, buildMaterialContext, buildPotionChunks, retrievePotionContext, categoryLabel } from './rag.js';
import { buildOutlineMessages, buildChapterMessages, buildAgentMessages, normalizeChapter, normalizeNote, formatReviewTime, subjectLabel } from './prompts.js';
import { loadSettings, saveSettings, apiReady, listPotions, getPotion, putPotion, deletePotion } from './store.js';
import { parseFileOnServer, searchWeb, callModel, callModelJson, testModelConnection } from './api.js';

/* ============================================================
   基础常量与状态
   ============================================================ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad2 = (n) => String(n).padStart(2, '0');
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const CATEGORIES = ['textbook', 'notes', 'courseware', 'exams'];
const CAT_META = {
  textbook: {
    label: '教材', glyph: '书', short: '电子教材、指定讲义',
    ask: '第二味，<b>教材</b>。把这门课的课本、电子讲义或者参考书投进来——PDF、Word、TXT 都行。',
    note: '教材是药汤的底味，决定知识范围与章节顺序；没有也能熬，但会少了教材里的例题口径。',
    accept: '.pdf,.docx,.pptx,.xlsx,.txt,.md,.markdown,.html,.htm,.csv,.json,.rtf',
  },
  notes: {
    label: '笔记', glyph: '笔', short: '课堂笔记、学长姐总结',
    ask: '第三味，<b>笔记</b>。老师上课反复强调的、板书拍的、学长姐传下来的重点，都算。',
    note: '笔记决定“考什么、老师强调什么”，往往比教材更接近考卷；有就一定要投。',
    accept: '.pdf,.docx,.pptx,.xlsx,.txt,.md,.markdown,.html,.htm,.csv,.json,.rtf',
  },
  courseware: {
    label: '课件', glyph: '课', short: 'PPT 转 PDF、网页课件',
    ask: '第四味，<b>课件</b>。PPT、PDF 版幻灯片，甚至老师发来的 HTML 网页课件，都可以直接投。',
    note: '课件通常是课堂主线，目录和标红页就是天然考纲；网页课件也可以直接投。',
    accept: '.pdf,.docx,.pptx,.xlsx,.txt,.md,.markdown,.html,.htm,.csv,.json,.rtf',
  },
  exams: {
    label: '题库 / 考卷', glyph: '题', short: '历年卷、习题、题库',
    ask: '最后一味，<b>题库及历年考卷</b>。真题、作业题、往届卷、老师给的题库，有什么投什么。',
    note: '真题决定题型与难度。没有真题时，坩埚会按学科常见考法来出例题和自测。',
    accept: '.pdf,.docx,.pptx,.xlsx,.txt,.md,.markdown,.html,.htm,.csv,.json,.rtf',
  },
};
const ACCEPT_ALL = CAT_META.textbook.accept;
const MAX_FILE_BYTES = 48 * 1024 * 1024;

const state = {
  step: 0,
  course: '',
  materials: { textbook: [], notes: [], courseware: [], exams: [] },
  skipped: { textbook: false, notes: false, courseware: false, exams: false },
  pasteOpen: false,
  reviewTime: { days: 7, hours: 0 },
  settings: loadSettings(),
  potions: [],
  currentPotionId: null,
  notesCleanup: null,
  pendingAdvance: false,
  animating: false,
  brewTheme: 'blue',
  brewThemeId: null,
  brew: { running: false, abort: null, startedAt: 0, timer: null, logs: [] },
  agent: { potionId: null, messages: [], busy: false, history: [] },
};

let confirmResolve = null;
let notesCssCache = null;

function currentPotion() {
  return state.potions.find((p) => p.id === state.currentPotionId) || null;
}

/* ============================================================
   通知、抽屉、确认框
   ============================================================ */
function toast(msg, type = 'info', ms = 3200) {
  const stack = $('#toastStack');
  const el = document.createElement('div');
  el.className = `toast ${type === 'err' ? 'err' : type === 'ok' ? 'ok' : ''}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, ms);
}

function openDrawer(id) {
  const el = document.getElementById(id);
  if (!el) return;
  $$('.drawer.open').forEach((d) => { if (d !== el) closeDrawer(d.id); });
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
  if (id === 'cabinetDrawer') renderCabinet();
  if (id === 'apiDrawer') fillApiForm();
}

function closeDrawer(id, keepPending = false) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('open');
  el.setAttribute('aria-hidden', 'true');
  if (id === 'apiDrawer' && !keepPending) state.pendingAdvance = 0;
}

function closeAllDrawers() {
  $$('.drawer.open').forEach((d) => closeDrawer(d.id));
}

function askConfirm({ title, text, okText = '确认', danger = true }) {
  const modal = $('#confirmModal');
  $('#confirmTitle').textContent = title;
  $('#confirmText').textContent = text;
  $('#confirmOk').textContent = okText;
  $('#confirmOk').className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  modal.hidden = false;
  return new Promise((resolve) => { confirmResolve = resolve; });
}

function settleConfirm(ok) {
  $('#confirmModal').hidden = true;
  const r = confirmResolve; confirmResolve = null;
  if (r) r(ok);
}

/* ============================================================
   魔法源设置
   ============================================================ */
const PROVIDERS = [
  { id: 'deepseek', name: 'DeepSeek', sub: '性价比高', base: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'] },
  { id: 'qwen', name: '通义千问', sub: 'DashScope', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen-plus', 'qwen-max', 'qwen-turbo'] },
  { id: 'kimi', name: 'Kimi', sub: 'Moonshot', base: 'https://api.moonshot.cn/v1', models: ['kimi-latest', 'moonshot-v1-32k', 'moonshot-v1-8k'] },
  { id: 'openai', name: 'OpenAI', sub: 'GPT', base: 'https://api.openai.com/v1', models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'] },
  { id: 'siliconflow', name: '硅基流动', sub: 'SiliconFlow', base: 'https://api.siliconflow.cn/v1', models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'] },
  { id: 'openrouter', name: 'OpenRouter', sub: '多模型', base: 'https://openrouter.ai/api/v1', models: ['openai/gpt-4o-mini', 'deepseek/deepseek-chat'] },
  { id: 'ollama', name: 'Ollama 本地', sub: '免 Key', base: 'http://localhost:11434/v1', models: ['qwen2.5:7b', 'qwen2.5:14b', 'llama3.1:8b'] },
  { id: 'anthropic', name: 'Anthropic', sub: 'Claude', base: 'https://api.anthropic.com/v1', models: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'], protocol: 'anthropic' },
];

function initProviderPresets() {
  const box = $('#providerPresets');
  box.innerHTML = PROVIDERS.map((p) => `<button type="button" class="preset" data-provider="${p.id}">${esc(p.name)}<small>${esc(p.sub)}</small></button>`).join('');
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-provider]');
    if (!btn) return;
    const p = PROVIDERS.find((x) => x.id === btn.dataset.provider);
    if (!p) return;
    $$('.preset', box).forEach((b) => b.classList.toggle('on', b === btn));
    $('#apiProtocol').value = p.protocol || 'openai';
    $('#apiBaseUrl').value = p.base;
    $('#apiModel').value = p.models[0] || '';
    $('#modelList').innerHTML = p.models.map((m) => `<option value="${esc(m)}"></option>`).join('');
    $('#apiBaseHint').textContent = `固定地址（${p.name}）：Base URL 会自动补全 /chat/completions。`;
    $('#apiTestResult').hidden = true;
  });
}

function fillApiForm() {
  const s = state.settings;
  $('#apiProtocol').value = s.protocol || 'openai';
  $('#apiBaseUrl').value = s.baseUrl || '';
  $('#apiKey').value = s.apiKey || '';
  $('#apiModel').value = s.model || '';
  $('#maxTokens').value = s.maxTokens || 6000;
  $('#temperature').value = s.temperature ?? 0.45;
  $('#searchProvider').value = s.searchProvider || 'auto';
  $('#tavilyKey').value = s.tavilyKey || '';
  $('#tavilyField').hidden = (s.searchProvider || 'auto') === 'off';
  $('#apiTestResult').hidden = true;
  $$('.preset', $('#providerPresets')).forEach((b) => {
    const p = PROVIDERS.find((x) => x.id === b.dataset.provider);
    b.classList.toggle('on', !!p && p.base === s.baseUrl);
  });
  updateBaseHint();
}

function readApiForm() {
  return {
    protocol: $('#apiProtocol').value,
    baseUrl: $('#apiBaseUrl').value.trim(),
    apiKey: $('#apiKey').value.trim(),
    model: $('#apiModel').value.trim(),
    maxTokens: Math.max(1500, Math.min(16000, Number($('#maxTokens').value) || 6000)),
    temperature: Math.max(0, Math.min(1, Number($('#temperature').value) || 0.45)),
    searchProvider: $('#searchProvider').value,
    tavilyKey: $('#tavilyKey').value.trim(),
  };
}

function validateSettings(s) {
  if (!/^https?:\/\//i.test(s.baseUrl || '')) return 'Base URL 需要以 http:// 或 https:// 开头';
  if (!s.model) return '请填写模型名称';
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(s.baseUrl);
  if (!s.apiKey && !local) return '请填写 API Key（本地 Ollama 或本地测试地址可留空）';
  return '';
}

function updateBaseHint() {
  const s = readApiForm();
  if (!s.baseUrl) return;
  if (s.protocol === 'anthropic') {
    $('#apiBaseHint').textContent = `将请求 ${s.baseUrl.replace(/\/+$/, '')}${/\/messages$/i.test(s.baseUrl) ? '' : (/\/v\d+$/i.test(s.baseUrl) ? '/messages' : '/v1/messages')}`;
  } else {
    let u = s.baseUrl.replace(/\/+$/, '');
    if (!/\/chat\/completions$/i.test(u)) u = /\/v\d+$/i.test(u) ? `${u}/chat/completions` : `${u}/chat/completions`;
    $('#apiBaseHint').textContent = `将请求 ${u}`;
  }
}

function refreshApiBadge() {
  const ok = apiReady(state.settings);
  const dot = $('#apiDot');
  dot.classList.toggle('ok', ok);
  $('#apiBtnSub').textContent = ok ? (state.settings.model ? state.settings.model.slice(0, 16) : '已接通') : '未接入';
  $('#apiBtn').title = ok ? `魔法源：${state.settings.model}（点击修改）` : '尚未接入大模型 API，点击设置';
}

function showApiTest(msg, type) {
  const el = $('#apiTestResult');
  el.hidden = false;
  el.className = `api-test ${type}`;
  el.innerHTML = msg;
}

async function onTestApi() {
  const s = readApiForm();
  const err = validateSettings(s);
  if (err) { showApiTest(esc(err), 'err'); return; }
  const btn = $('#testApiBtn');
  btn.disabled = true;
  showApiTest('<span class="spinner" style="vertical-align:-2px;margin-right:6px"></span>正在叩问魔法源，请稍候……', 'wait');
  try {
    const reply = await testModelConnection(s);
    showApiTest(`✓ 接通成功！魔法源回话：<b>${esc(reply.replace(/\s+/g, ' ').trim().slice(0, 40) || '（空响应）')}</b>`, 'ok');
  } catch (e) {
    showApiTest(`✕ 没接通：${esc(e.message || '未知错误')}`, 'err');
  } finally {
    btn.disabled = false;
  }
}

function onSaveApi() {
  const s = readApiForm();
  const err = validateSettings(s);
  if (err) { showApiTest(esc(err), 'err'); return; }
  state.settings = saveSettings(s);
  refreshApiBadge();
  const next = state.pendingAdvance;
  state.pendingAdvance = 0;
  closeDrawer('apiDrawer', true);
  toast('魔法源已接通，可以开始熬制了。', 'ok');
  if (next) goStep(next);
  else if (state.step === 0) renderDock();
  else if (state.step === 5) updateTimeSummary();
}

/* ============================================================
   抽屉 / 通用事件
   ============================================================ */
function bindGlobalUi() {
  $('#apiBtn').addEventListener('click', () => openDrawer('apiDrawer'));
  $('#cabinetBtn').addEventListener('click', () => openDrawer('cabinetDrawer'));
  $('#brandBtn').addEventListener('click', handleBrand);
  $$('[data-close]').forEach((el) => el.addEventListener('click', () => closeDrawer(el.dataset.close)));
  $('#toggleKey').addEventListener('click', () => {
    const inp = $('#apiKey');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('#toggleKey').textContent = show ? '隐藏' : '显示';
  });
  $('#searchProvider').addEventListener('change', () => {
    $('#tavilyField').hidden = $('#searchProvider').value === 'off';
  });
  $('#apiProtocol').addEventListener('change', updateBaseHint);
  $('#apiBaseUrl').addEventListener('input', updateBaseHint);
  $('#testApiBtn').addEventListener('click', onTestApi);
  $('#saveApiBtn').addEventListener('click', onSaveApi);
  $('#confirmModal').addEventListener('click', (e) => {
    const b = e.target.closest('[data-confirm]');
    if (b) settleConfirm(b.dataset.confirm === 'ok');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#confirmModal').hidden) { settleConfirm(false); return; }
      const open = $('.drawer.open');
      if (open) { closeDrawer(open.id); return; }
    }
  });
}

function showHome() {
  $('#homeView').hidden = false;
  $('#brewingView').hidden = true;
  $('#notesView').hidden = true;
  state.currentPotionId = null;
  document.body.classList.remove('reading', 'no-scroll');
  renderDock();
  updateShelf();
}

/* ============================================================
   仪式向导：课程 → 四味材料 → 复习时间 → 复核
   ============================================================ */
const STEP_LABELS = ['第一味 · 命名', '第二味 · 教材', '第三味 · 笔记', '第四味 · 课件', '第五味 · 题库与考卷', '第六味 · 火候', '开炉 · 复核'];
state.pasteDrafts = { textbook: '', notes: '', courseware: '', exams: '' };

function fmtNum(n) { return Number(n || 0).toLocaleString('zh-CN'); }

function updatePlaque() {
  $('#plaqueCourse').textContent = state.course || '等待命名……';
  $('#plaqueCourse').title = state.course || '';
}

function updateShelf() {
  CATEGORIES.forEach((cat) => {
    const el = $(`.ingredient[data-cat="${cat}"]`);
    if (!el) return;
    const ready = state.materials[cat].filter((m) => m.status === 'ready').length;
    const active = state.step >= 1 && state.step <= 4 && CATEGORIES[state.step - 1] === cat;
    let st = '';
    if (active) st = 'active';
    else if (ready > 0 && !state.skipped[cat]) st = 'filled';
    else if (state.skipped[cat]) st = 'skipped';
    if (st) el.dataset.state = st; else delete el.dataset.state;
    const seal = el.querySelector('.ing-seal');
    if (seal) seal.textContent = state.animating ? '倒入中' : active ? '待投' : state.skipped[cat] && ready === 0 ? '跳过' : ready > 0 ? `已投${ready}` : '未投';
  });
}

function goStep(n) {
  state.step = Math.max(0, Math.min(6, n));
  state.pasteOpen = false;
  renderDock();
  updateShelf();
  const dock = $('#ritualDock');
  if (n > 0 && dock && window.innerWidth < 900) dock.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const focusEl = $('#courseInput');
  if (focusEl) setTimeout(() => focusEl.focus(), 60);
}

function apiHintHtml(okText, needText) {
  const ok = apiReady(state.settings);
  return `<div class="api-hint ${ok ? 'ok' : ''}">
    <span>${ok ? `魔法源已接通：<b>${esc(state.settings.model)}</b>（${esc(okText)}）` : needText}</span>
    <button type="button" data-open-api>${ok ? '更换魔法源' : '去接入 →'}</button>
  </div>`;
}

function renderDock() {
  if (state.animating || state.brew.running) return;
  $('#dockStepLabel').textContent = STEP_LABELS[state.step];
  $('#dockProgress').textContent = `${state.step + 1} / 7`;
  const inner = $('#dockInner');
  inner.classList.remove('dock-enter');
  void inner.offsetWidth;
  inner.classList.add('dock-enter');
  let html = '';
  if (state.step === 0) html = renderStepCourse();
  else if (state.step >= 1 && state.step <= 4) html = renderStepMaterials(CATEGORIES[state.step - 1]);
  else if (state.step === 5) html = renderStepTime();
  else html = renderStepReady();
  inner.innerHTML = html;
  if (state.step === 5) initWheels();
}

function renderStepCourse() {
  const chips = COURSE_PALETTE.map((c) => {
    const t = themeById(c.themeId);
    return `<button type="button" class="time-preset course-chip" data-fill-course="${esc(c.course)}" data-theme="${c.themeId}" style="--chip:${t.app.brew};--chip-light:${t.app.light}" title="${esc(c.desc)}"><i></i>${esc(c.course)}</button>`;
  }).join('');
  return `
    <div class="dock-whisper">
      <span class="whisper-mark">壹</span>
      <p>新生，欢迎来到熬期末粥。先告诉我，这学期你最想熬过<em>哪门课</em>？</p>
    </div>
    <div class="course-form">
      <input id="courseInput" class="parch-input" type="text" maxlength="24" placeholder="写下课程名，例如：概率论" value="${esc(state.course)}" autocomplete="off" spellcheck="false" aria-label="课程名">
      <button type="button" class="btn btn-primary" data-action="submit-course">写下课名 <span class="kbd">→</span></button>
    </div>
    ${apiHintHtml('将用它推演课程骨架、熬制章节与答疑', '还没有接入大模型 API。写好课名后，需要先接通你的魔法源才能开熬。')}
    <div class="dock-tip">
      <span><i>✦</i> 四门课四色：</span>
      ${chips}
    </div>`;
}

function fileExt(name) {
  const m = String(name || '').match(/\.([a-z0-9]{1,5})$/i);
  return m ? m[1].toUpperCase() : 'TXT';
}

function fileChipHTML(item) {
  const parsing = item.status === 'parsing';
  const error = item.status === 'error';
  let info;
  if (parsing) info = `<span class="spinner" style="vertical-align:-2px;margin-right:5px"></span>正在研磨文件……`;
  else if (error) info = `没能读入：${esc(item.error || '格式不支持')}`;
  else info = `${esc(item.kind || '文本')} · ${fmtNum(item.chars)} 字${item.pageCount ? ` · ${item.pageCount} 页` : ''}${item.truncated ? ' · 已截取主体' : ''}`;
  return `<div class="file-chip ${error ? 'error' : ''}" data-uid="${esc(item.uid)}">
    <span class="fc-icon">${esc(parsing ? '…' : fileExt(item.name))}</span>
    <span class="fc-meta"><span class="fc-name">${esc(item.name)}</span><span class="fc-info">${info}</span></span>
    <button type="button" class="fc-remove" data-action="remove-file" data-uid="${esc(item.uid)}" aria-label="移除这份材料" title="移除">✕</button>
  </div>`;
}

function fileListHTML(cat) {
  const list = state.materials[cat];
  if (!list.length) return '';
  return list.map(fileChipHTML).join('');
}

function readyCount(cat) {
  return state.materials[cat].filter((m) => m.status === 'ready').length;
}

function refreshFileList(cat) {
  const box = $('#fileList');
  if (!box) return;
  box.innerHTML = fileListHTML(cat);
  const btn = $('#pourBtn');
  const n = readyCount(cat);
  const parsing = state.materials[cat].some((m) => m.status === 'parsing');
  if (btn) {
    btn.disabled = !n || parsing;
    btn.innerHTML = parsing ? '文件研磨中……' : `投入坩埚${n ? `（${n} 份）` : ''} →`;
  }
  updateShelf();
}

function renderStepMaterials(cat) {
  const m = CAT_META[cat];
  const marks = { textbook: '贰', notes: '叁', courseware: '肆', exams: '伍' };
  const n = readyCount(cat);
  return `
    <div class="dock-whisper">
      <span class="whisper-mark">${marks[cat]}</span>
      <p>${m.ask}<br><span class="dw-note">${m.note}</span></p>
    </div>
    <div class="dropzone" id="dropzone" tabindex="0" role="button" data-action="pick-files" aria-label="选择或拖入${m.label}文件">
      <div class="dz-main">
        <span class="dz-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M12 16V4m0 0L7 9m5-5 5 5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </span>
        <div class="dz-text">
          <b>把${m.label}拖到这里，或点击选择文件</b>
          <small>${m.short} · 支持 PDF / Word / PPT / Excel / TXT / Markdown / HTML · 单个不超过 48MB</small>
        </div>
        <div class="dz-right"><span class="btn btn-sm btn-ghost">选择文件</span></div>
      </div>
    </div>
    <div class="file-list" id="fileList">${fileListHTML(cat)}</div>
    <button type="button" class="paste-toggle" data-action="toggle-paste">${state.pasteOpen ? '收起粘贴框 ▲' : '没有电子版？直接粘贴文字 ▾'}</button>
    <div class="paste-box" id="pasteBox" ${state.pasteOpen ? '' : 'hidden'}>
      <textarea id="pasteInput" placeholder="把${m.label}的文字直接粘贴到这里（至少 30 字），坩埚会把它当作一份${m.label}……">${esc(state.pasteDrafts[cat] || '')}</textarea>
      <div class="paste-actions"><button type="button" class="btn btn-sm btn-primary" data-action="add-paste">加入${m.label}药架</button></div>
    </div>
    <div class="dock-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-action="skip-cat">没有这味，跳过</button>
      <div class="dock-actions-right">
        <button type="button" class="btn btn-primary" id="pourBtn" data-action="pour-cat" ${n ? '' : 'disabled'}>投入坩埚${n ? `（${n} 份）` : ''} →</button>
      </div>
    </div>`;
}

function submitCourse() {
  const inp = $('#courseInput');
  const v = (inp ? inp.value : state.course).trim().replace(/\s+/g, ' ');
  if (!v) {
    toast('先写下课程名，坩埚才知道要熬什么。', 'err');
    if (inp) { inp.focus(); inp.animate([{ transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'none' }], { duration: 220 }); }
    return;
  }
  state.course = v.slice(0, 24);
  const presetTheme = themeForCourse(state.course);
  state.brewThemeId = presetTheme ? presetTheme.id : drawRandomTheme().id;
  applyAppTheme(state.brewThemeId);
  updatePlaque();
  if (!apiReady(state.settings)) {
    state.pendingAdvance = 1;
    openDrawer('apiDrawer');
    toast('先接入魔法源，才能继续下一步。', 'info');
    return;
  }
  goStep(1);
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const s = String(fr.result || '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    fr.onerror = () => reject(new Error('浏览器读取文件失败'));
    fr.readAsDataURL(file);
  });
}

async function handleFiles(fileList, cat) {
  const files = [...fileList];
  if (!files.length) return;
  if (state.materials[cat].length + files.length > 12) {
    toast('每一味最多放 12 份材料，先删掉几份再加。', 'err');
    return;
  }
  const added = [];
  for (const f of files) {
    const item = {
      uid: uid(), name: f.name || '未命名文件', size: f.size || 0, mime: f.type || '',
      chars: 0, kind: '', text: '', status: 'parsing', error: '', pageCount: 0, truncated: false,
    };
    if (f.size > MAX_FILE_BYTES) {
      item.status = 'error';
      item.error = `文件超过 48MB（${(f.size / 1048576).toFixed(1)}MB），请压缩或拆分后再投`;
    }
    state.materials[cat].push(item);
    added.push({ item, file: f });
  }
  refreshFileList(cat);
  await sleep(60);
  for (const { item, file } of added) {
    if (item.status === 'error') { refreshFileList(cat); continue; }
    try {
      const dataBase64 = await readFileBase64(file);
      const res = await parseFileOnServer({ name: file.name, mime: file.type || '', dataBase64 });
      const text = (res.text || '').trim();
      if (!text) throw new Error('没有从文件里读到文字（可能是扫描图片或空文档）');
      item.text = text;
      item.chars = text.length;
      item.kind = res.meta?.kind || fileExt(file.name);
      item.pageCount = res.meta?.pages || 0;
      item.truncated = !!res.truncated;
      item.status = 'ready';
    } catch (e) {
      item.status = 'error';
      item.error = e.message || '解析失败';
    }
    refreshFileList(cat);
  }
  const ok = readyCount(cat);
  if (ok) toast(`研磨完成：药架上已有 ${ok} 份${CAT_META[cat].label}。`, 'ok');
}

function addPaste() {
  const cat = CATEGORIES[state.step - 1];
  const ta = $('#pasteInput');
  if (!cat || !ta) return;
  let text = ta.value.trim();
  if (text.length < 30) {
    toast('至少粘贴 30 个字，坩埚才尝得出味道。', 'err');
    ta.focus();
    return;
  }
  if (text.length > 220000) text = text.slice(0, 220000);
  state.materials[cat].push({
    uid: uid(), name: `粘贴的${CAT_META[cat].label}文本`, size: new Blob([text]).size, mime: 'text/plain',
    chars: text.length, kind: '粘贴文本', text, status: 'ready', error: '', pageCount: 0, truncated: false, pasted: true,
  });
  state.pasteDrafts[cat] = '';
  state.pasteOpen = false;
  renderDock();
  updateShelf();
  toast(`已把这段文字放上${CAT_META[cat].label}药架。`, 'ok');
}

function removeMaterial(cat, fileUid) {
  const idx = state.materials[cat].findIndex((m) => m.uid === fileUid);
  if (idx < 0) return;
  state.materials[cat].splice(idx, 1);
  refreshFileList(cat);
}

async function skipCurrentCat() {
  const cat = CATEGORIES[state.step - 1];
  if (!cat) return;
  const ready = readyCount(cat);
  if (ready > 0) {
    const ok = await askConfirm({
      title: `跳过「${CAT_META[cat].label}」？`,
      text: `药架上还有 ${ready} 份${CAT_META[cat].label}没有投入。跳过后它们不会进入坩埚，坩埚会靠模型与联网补全这部分。`,
      okText: '跳过这味',
    });
    if (!ok) return;
  }
  state.materials[cat] = [];
  state.skipped[cat] = true;
  state.pasteDrafts[cat] = '';
  goStep(state.step + 1);
}

function bottleSvgFor(cat) {
  const glyph = CAT_META[cat]?.glyph || '药';
  return `<svg viewBox="0 0 74 112" aria-hidden="true">
  <defs>
    <linearGradient id="flyLiq" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--brew-light)"/><stop offset="100%" stop-color="var(--brew-dark)"/>
    </linearGradient>
  </defs>
  <path d="M29 9h16v21c0 6 18 21 18 45 0 20-14 30-26 30S11 95 11 75c0-24 18-39 18-45Z" fill="rgba(255,255,255,.14)" stroke="#efe2c8" stroke-width="2.4" stroke-linejoin="round"/>
  <path d="M15 74c4-10 14-12 23-8s18 2 23-4c1 5 1 9 0 13-3 12-12 20-23 20s-21-8-24-21Z" fill="url(#flyLiq)"/>
  <rect x="27" y="2" width="20" height="9" rx="2.5" fill="#b88c54" stroke="#5b4023" stroke-width="1.6"/>
  <rect x="28" y="10" width="18" height="4" fill="#d9c49e"/>
  <path d="M25 61v14M49 63v11" stroke="#fff" opacity=".38" stroke-width="2" stroke-linecap="round"/>
  <circle cx="37" cy="78" r="11" fill="rgba(30,22,14,.55)" stroke="#efe2c8" stroke-width="1"/>
  <text x="37" y="83" text-anchor="middle" font-size="13" fill="#fbf1df" font-family="Songti SC,serif">${glyph}</text>
</svg>`;
}

async function animatePour(cat) {
  const srcEl = $(`.ingredient[data-cat="${cat}"]`);
  const svg = $('#cauldronSvg');
  const wrap = $('#cauldronWrap');
  if (!srcEl || !svg || !wrap) return;
  if (window.innerWidth < 900) {
    srcEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await sleep(320);
  } else {
    await sleep(80);
  }
  const srect = srcEl.getBoundingClientRect();
  const crect = svg.getBoundingClientRect();
  const sx = srect.left + srect.width / 2;
  const sy = srect.top + srect.height / 2;
  const mouthX = crect.left + crect.width * 0.5;
  const mouthY = crect.top + crect.height * (277 / 570);

  const bottle = document.createElement('div');
  bottle.className = 'flying-bottle';
  bottle.innerHTML = bottleSvgFor(cat);
  bottle.style.left = `${sx - 37}px`;
  bottle.style.top = `${sy - 56}px`;
  document.body.appendChild(bottle);

  const dx = mouthX - sx;
  const dy = mouthY - sy;
  const tx = dx + 72;
  const ty = dy - 118;
  const anim = bottle.animate([
    { transform: 'translate(-34px,-6px) rotate(12deg) scale(.62)', opacity: 0 },
    { transform: 'translate(0,-26px) rotate(-8deg) scale(1)', opacity: 1, offset: 0.16 },
    { transform: `translate(${tx * 0.52}px, ${ty * 0.6 - 64}px) rotate(-46deg) scale(1.06)`, opacity: 1, offset: 0.55 },
    { transform: `translate(${tx}px, ${ty}px) rotate(-118deg) scale(1.04)`, opacity: 1, offset: 0.8 },
    { transform: `translate(${tx}px, ${ty}px) rotate(-120deg) scale(1.04)`, opacity: 1, offset: 0.92 },
    { transform: `translate(${tx + 8}px, ${ty + 14}px) rotate(-118deg) scale(.96)`, opacity: 0, offset: 1 },
  ], { duration: 1750, easing: 'cubic-bezier(.3,.1,.3,1)', fill: 'forwards' });

  await sleep(1120);
  const stream = document.createElement('div');
  stream.className = 'pour-stream on';
  stream.style.left = `${mouthX - 8}px`;
  stream.style.top = `${mouthY - 74}px`;
  stream.style.height = '106px';
  document.body.appendChild(stream);
  wrap.classList.remove('splash');
  void wrap.offsetWidth;
  wrap.classList.add('splash', 'boil');
  await sleep(320);
  wrap.classList.remove('splash');
  await sleep(170);
  stream.classList.add('off');
  await sleep(160);
  stream.remove();
  bottle.remove();
  try { anim.cancel(); } catch { /* noop */ }
  wrap.classList.remove('boil');
}

async function pourCurrent() {
  const cat = CATEGORIES[state.step - 1];
  if (!cat) return;
  const list = state.materials[cat];
  if (list.some((m) => m.status === 'parsing')) { toast('文件还在研磨，稍等片刻再投入。', 'info'); return; }
  const n = readyCount(cat);
  if (!n) { toast('药架上还没有可投入的材料。', 'err'); return; }
  state.animating = true;
  updateShelf();
  $$('#ritualDock .btn').forEach((b) => { b.disabled = true; });
  try {
    await animatePour(cat);
  } finally {
    state.animating = false;
  }
  state.skipped[cat] = false;
  updateShelf();
  goStep(state.step + 1);
}

/* ---------------- 复习时间滚轮 ---------------- */
function timeBrief(rt) {
  const days = Math.max(0, Number(rt.days) || 0);
  const hours = Math.max(0, Number(rt.hours) || 0);
  const total = days * 24 + hours;
  if (total <= 0) return { total: 0, advice: '先拨动滚轮，选出你还剩的复习时间。', bullets: [] };
  if (total < 12) return {
    total,
    advice: '火很急。别再从头啃书，只保住高频考点、必会公式和老师划的重点。',
    bullets: ['只精读重要度 4–5 星的章节', '速查表与公式卡考前过三遍', '自测题当押题，答案要点背熟', '放弃冷门边角，先拿稳基础分'],
  };
  if (total < 36) return {
    total,
    advice: '不到两天：按“高星章节 → 例题 → 自测”的顺序冲刺，把时间花在最可能出题的地方。',
    bullets: ['每章先看“一句话”和必会概念', '例题遮住答案自己写一遍再对照', '速查表留到考前最后一晚', '错题与易错点只看不抄'],
  };
  if (total <= daysToHours(10)) return {
    total,
    advice: '时间刚好够一轮完整复习。按冲刺表推进，每天留出回顾前一天的时间。',
    bullets: ['每天 2–3 章，先高重要度后低重要度', '例题亲手推演，别只看详解', '每章自测错题回到对应知识点', '最后一天只翻速查表与错题'],
  };
  return {
    total,
    advice: '时间比较宽裕：先铺开知识网，再做专题突破，最后用速查表收口。',
    bullets: ['先通读概念地图，建立整体框架', '按章节完成例题与自测，整理错题', '把配套教材例题穿插着做', '考前一周开始限时模拟与背诵'],
  };
}
function daysToHours(d) { return d * 24; }

function buildTimeSummaryHTML(rt) {
  const b = timeBrief(rt);
  return `<span class="ts-k">DISTANCE TO FINAL</span>
    <div class="ts-big">距考试还有<br><em>${rt.days} 天 ${rt.hours} 小时</em></div>
    <p>${esc(b.advice)}</p>
    ${b.bullets.length ? `<ul>${b.bullets.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
}

function renderStepTime() {
  const rt = state.reviewTime;
  const dayItems = Array.from({ length: 31 }, (_, i) => `<div class="wheel-item ${i === rt.days ? 'on' : ''}" data-val="${i}">${i}<span>天</span></div>`).join('');
  const hourItems = Array.from({ length: 24 }, (_, i) => `<div class="wheel-item ${i === rt.hours ? 'on' : ''}" data-val="${i}">${i}<span>时</span></div>`).join('');
  const presets = [1, 2, 3, 7, 14].map((d) => `<button type="button" class="time-preset ${rt.days === d && rt.hours === 0 ? 'on' : ''}" data-days="${d}">${d} 天</button>`).join('');
  return `
    <div class="dock-whisper">
      <span class="whisper-mark">陆</span>
      <p>最后一味，<b>火候</b>。距离期末考试还有多久？拨动滚轮告诉我——药水会按这个时间，给你排一张冲刺表。</p>
    </div>
    <div class="time-step">
      <div>
        <div class="wheels">
          <div><div class="wheel-label">天</div><div class="wheel-wrap"><div class="wheel-scroll" id="wheelScroll-days" tabindex="0" aria-label="复习天数">${dayItems}</div></div></div>
          <span class="wheel-colon">:</span>
          <div><div class="wheel-label">小时</div><div class="wheel-wrap"><div class="wheel-scroll" id="wheelScroll-hours" tabindex="0" aria-label="复习小时数">${hourItems}</div></div></div>
        </div>
        <div class="time-presets">${presets}</div>
      </div>
      <div class="time-summary" id="timeSummary">${buildTimeSummaryHTML(rt)}</div>
    </div>
    <div class="dock-actions">
      <span class="dock-fine">火候会写进药水的<b>冲刺表</b>，之后随时可以翻。</span>
      <button type="button" class="btn btn-primary" data-action="to-ready">封鼎，开熬 →</button>
    </div>`;
}

function markWheel(kind, idx) {
  const sc = $(`#wheelScroll-${kind}`);
  if (!sc) return;
  $$('.wheel-item', sc).forEach((el) => el.classList.toggle('on', Number(el.dataset.val) === idx));
}

function updateTimeSummary() {
  const box = $('#timeSummary');
  if (box) box.innerHTML = buildTimeSummaryHTML(state.reviewTime);
  $$('[data-days]').forEach((b) => b.classList.toggle('on', Number(b.dataset.days) === state.reviewTime.days && state.reviewTime.hours === 0));
}

function initWheels() {
  ['days', 'hours'].forEach((kind) => {
    const sc = $(`#wheelScroll-${kind}`);
    if (!sc) return;
    const max = kind === 'days' ? 30 : 23;
    sc.scrollTop = state.reviewTime[kind] * 42;
    let timer = null;
    sc.addEventListener('scroll', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const idx = Math.max(0, Math.min(max, Math.round(sc.scrollTop / 42)));
        state.reviewTime[kind] = idx;
        markWheel(kind, idx);
        updateTimeSummary();
      }, 90);
    }, { passive: true });
    sc.addEventListener('click', (e) => {
      const it = e.target.closest('.wheel-item');
      if (!it) return;
      const v = Number(it.dataset.val);
      state.reviewTime[kind] = v;
      markWheel(kind, v);
      sc.scrollTo({ top: v * 42, behavior: 'smooth' });
      updateTimeSummary();
    });
    sc.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const cur = state.reviewTime[kind];
      const v = Math.max(0, Math.min(max, cur + (e.key === 'ArrowDown' ? 1 : -1)));
      state.reviewTime[kind] = v;
      markWheel(kind, v);
      sc.scrollTo({ top: v * 42, behavior: 'smooth' });
      updateTimeSummary();
    });
  });
}

function confirmTime() {
  const total = state.reviewTime.days * 24 + state.reviewTime.hours;
  if (total <= 0) { toast('至少要留出 1 小时，坩埚才熬得动。', 'err'); return; }
  if (!apiReady(state.settings)) {
    state.pendingAdvance = 6;
    openDrawer('apiDrawer');
    return;
  }
  goStep(6);
}

function searchModeLabel() {
  const p = state.settings.searchProvider || 'auto';
  if (p === 'off') return '关闭（只用本次材料与模型知识）';
  if (p === 'tavily') return '开启 · Tavily Search（失败自动回退内置检索）';
  return '开启 · 内置免费网页检索（Bing）+ 模型知识';
}

function renderStepReady() {
  const rt = state.reviewTime;
  const brief = CATEGORIES.map((cat) => {
    const list = state.materials[cat].filter((m) => m.status === 'ready');
    const chars = list.reduce((s, m) => s + (m.chars || 0), 0);
    const ok = list.length > 0 && !state.skipped[cat];
    const cls = ok ? 'ok' : 'skip';
    const mark = ok ? '✓' : '—';
    const desc = ok
      ? `${list.length} 份 · 共 ${fmtNum(chars)} 字 · ${list.map((m) => m.name).join('、').slice(0, 34)}${list.map((m) => m.name).join('、').length > 34 ? '…' : ''}`
      : state.skipped[cat] ? '已跳过 · 靠模型与联网补全' : '未提供 · 靠模型与联网补全';
    return `<div class="rb-item ${cls}">
      <span class="rb-mark">${mark}</span>
      <div><b>${CAT_META[cat].label}</b><small>${esc(desc)}</small></div>
    </div>`;
  }).join('');
  const totalFiles = CATEGORIES.reduce((s, c) => s + state.materials[c].filter((m) => m.status === 'ready').length, 0);
  const none = totalFiles === 0;
  return `
    <div class="dock-whisper">
      <span class="whisper-mark">柒</span>
      <p>材料齐了，火候也定了。最后看一眼配方——没问题，就<b>封鼎开熬</b>。</p>
    </div>
    <div class="review-brief">${brief}
      <div class="rb-item ok"><span class="rb-mark">⌛</span><div><b>火候</b><small>距考试 ${rt.days} 天 ${rt.hours} 小时 · 冲刺表按此排</small></div></div>
      <div class="rb-item ok"><span class="rb-mark">课</span><div><b>课程</b><small>${esc(state.course)} · 成汤颜色可调</small></div></div>
    </div>
    <div class="brew-color-row">
      <span class="bc-label">药水颜色</span>
      <div class="ts-swatches">${THEME_LIST.map((t) => `<button type="button" class="ts-swatch ${state.brewThemeId === t.id ? 'on' : ''}" data-brew-theme="${t.id}" style="--sw:${t.app.brew};--sw-light:${t.app.light}" title="${t.name}" aria-label="换成${t.name}"></button>`).join('')}</div>
      <small>默认按课程配色：数值分析黄 · 概率论蓝 · 常微分方程红 · 大学物理绿</small>
    </div>
    <div class="start-panel">
      <span class="sp-seal">熬</span>
      <div>
        将用 <b>${esc(state.settings.model)}</b> 逐章熬制；联网补充：<b>${searchModeLabel()}</b>。
        <br>整个过程需要多次调用模型（约 6–12 次，视章节数），中途请不要关闭页面${none ? '；四味材料都没投，坩埚会凭课程名与模型知识熬一锅基础汤，加入材料会更准' : ''}。
      </div>
    </div>
    <div class="dock-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-action="back-time">← 返回改火候</button>
      <div class="dock-actions-right">
        <button type="button" class="btn btn-primary" data-action="start-brew">封鼎，开熬！</button>
      </div>
    </div>`;
}

/* ---------------- 仪式操作台事件 ---------------- */
function onDockClick(e) {
  if (state.animating) return;
  const fill = e.target.closest('[data-fill-course]');
  if (fill) {
    const inp = $('#courseInput');
    if (inp) { inp.value = fill.dataset.fillCourse; inp.focus(); }
    const pid = fill.dataset.theme || themeForCourse(fill.dataset.fillCourse)?.id;
    if (pid) { state.brewThemeId = pid; applyAppTheme(pid); }
    $$('.course-chip', $('#ritualDock')).forEach((el) => el.classList.toggle('on', el === fill));
    return;
  }
  const sw = e.target.closest('[data-brew-theme]');
  if (sw && state.step === 6) {
    state.brewThemeId = sw.dataset.brewTheme;
    applyAppTheme(state.brewThemeId);
    $$('.ts-swatch', $('#ritualDock')).forEach((el) => el.classList.toggle('on', el === sw));
    return;
  }
  const dayBtn = e.target.closest('[data-days]');
  if (dayBtn && state.step === 5) {
    const d = Number(dayBtn.dataset.days);
    state.reviewTime = { days: d, hours: 0 };
    ['days', 'hours'].forEach((kind) => {
      const sc = $(`#wheelScroll-${kind}`);
      if (!sc) return;
      markWheel(kind, state.reviewTime[kind]);
      sc.scrollTo({ top: state.reviewTime[kind] * 42, behavior: 'smooth' });
    });
    updateTimeSummary();
    return;
  }
  if (e.target.closest('[data-open-api]')) {
    const inp = $('#courseInput');
    if (state.step === 0 && inp) {
      const v = inp.value.trim();
      if (v) { state.course = v.slice(0, 24); updatePlaque(); state.pendingAdvance = 1; }
    } else if (state.step === 5) state.pendingAdvance = 6;
    openDrawer('apiDrawer');
    return;
  }
  const actEl = e.target.closest('[data-action]');
  if (!actEl) return;
  const act = actEl.dataset.action;
  if (act === 'submit-course') submitCourse();
  else if (act === 'pick-files') $('#hiddenFile').click();
  else if (act === 'toggle-paste') {
    const cat = CATEGORIES[state.step - 1];
    const box = $('#pasteBox');
    const ta = $('#pasteInput');
    if (box && ta) state.pasteDrafts[cat] = ta.value;
    state.pasteOpen = !state.pasteOpen;
    renderDock();
    if (state.pasteOpen) { const t = $('#pasteInput'); if (t) { t.focus(); t.selectionStart = t.value.length; } }
  } else if (act === 'add-paste') addPaste();
  else if (act === 'remove-file') {
    const cat = CATEGORIES[state.step - 1];
    removeMaterial(cat, actEl.dataset.uid);
  } else if (act === 'skip-cat') skipCurrentCat();
  else if (act === 'pour-cat') pourCurrent();
  else if (act === 'to-ready') confirmTime();
  else if (act === 'back-time') goStep(5);
  else if (act === 'start-brew') startBrewing();
}

function onDockInput(e) {
  if (e.target.id === 'pasteInput') {
    const cat = CATEGORIES[state.step - 1];
    if (cat) state.pasteDrafts[cat] = e.target.value;
  }
  if (e.target.id === 'courseInput') {
    const t = themeForCourse(e.target.value);
    if (t) { state.brewThemeId = t.id; applyAppTheme(t.id); }
  }
}

function onDockKeydown(e) {
  if (e.target.id === 'courseInput' && e.key === 'Enter') { e.preventDefault(); submitCourse(); }
  if (e.target.id === 'pasteInput' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addPaste(); }
  if ((e.target.id === 'dropzone' || e.target.closest?.('#dropzone')) && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    $('#hiddenFile').click();
  }
}

function bindDock() {
  const dock = $('#ritualDock');
  dock.addEventListener('click', onDockClick);
  dock.addEventListener('input', onDockInput);
  dock.addEventListener('keydown', onDockKeydown);
  dock.addEventListener('dragover', (e) => {
    const dz = e.target.closest?.('#dropzone');
    if (!dz || state.step < 1 || state.step > 4) return;
    e.preventDefault();
    dz.classList.add('drag');
  });
  dock.addEventListener('dragleave', (e) => {
    const dz = e.target.closest?.('#dropzone');
    if (dz && !dz.contains(e.relatedTarget)) dz.classList.remove('drag');
  });
  dock.addEventListener('drop', (e) => {
    const dz = e.target.closest?.('#dropzone');
    if (!dz || state.step < 1 || state.step > 4) return;
    e.preventDefault();
    dz.classList.remove('drag');
    if (state.animating) return;
    const cat = CATEGORIES[state.step - 1];
    handleFiles(e.dataTransfer?.files || [], cat);
  });
  $('#hiddenFile').addEventListener('change', (e) => {
    const files = e.target.files;
    if (files && files.length && state.step >= 1 && state.step <= 4) handleFiles(files, CATEGORIES[state.step - 1]);
    e.target.value = '';
  });
}

/* ============================================================
   熬制流水线：材料 → 联网 → 总纲 → 逐章 → 装瓶
   ============================================================ */
function contextBudget() {
  const m = String(state.settings.model || '').toLowerCase();
  if (/8k|:7b|7b|tiny|mini-small/.test(m)) return { outline: 6500, chapter: 3600, outlineTokens: 3600, chapterTokens: 3600 };
  return {
    outline: 22000,
    chapter: 9000,
    outlineTokens: Math.min(Number(state.settings.maxTokens) || 6000, 5200),
    chapterTokens: Math.min(Number(state.settings.maxTokens) || 6000, 6200),
  };
}

function sampleForPrompt(text, cap) {
  const s = String(text || '');
  if (s.length <= cap) return s;
  const head = Math.floor(cap * 0.68);
  const tail = Math.max(0, cap - head - 20);
  return `${s.slice(0, head)}\n……（中间省略，保留开头与结尾）……\n${s.slice(s.length - tail)}`;
}

function makeMaterialDossier(budget) {
  const caps = { textbook: 0.24, notes: 0.28, courseware: 0.22, exams: 0.26 };
  const parts = [];
  CATEGORIES.forEach((cat) => {
    if (state.skipped[cat]) return;
    const items = state.materials[cat].filter((m) => m.status === 'ready');
    if (!items.length) return;
    const catBudget = Math.floor(budget.outline * caps[cat]);
    const per = Math.max(700, Math.floor(catBudget / items.length));
    items.forEach((it, idx) => {
      parts.push(`【${CAT_META[cat].label}${items.length > 1 ? ` ${idx + 1}/${items.length}` : ''}：${it.name}｜约 ${fmtNum(it.chars)} 字】\n${sampleForPrompt(it.text, per)}`);
    });
  });
  return parts.join('\n\n');
}

function buildChunksFromMaterials() {
  const all = [];
  CATEGORIES.forEach((cat) => {
    if (state.skipped[cat]) return;
    const items = state.materials[cat].filter((m) => m.status === 'ready');
    items.forEach((it, fi) => {
      const cs = chunkText(it.text, { category: cat, fileIndex: fi, source: it.name, pages: it.pageCount }, 1200, 140);
      all.push(...cs);
    });
  });
  return all.slice(0, 2400);
}

function addLog(text, kind = '') {
  const box = $('#brewLog');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `log-line ${kind}`;
  const sec = Math.max(0, Math.floor((Date.now() - state.brew.startedAt) / 1000));
  el.innerHTML = `<time>${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}</time><b>${esc(text).replace(/《([^《》]+)》/g, '《<em style="font-style:normal;color:#f0dcb6">$1</em>》')}</b>`;
  box.appendChild(el);
  while (box.children.length > 90) box.firstChild.remove();
  box.scrollTop = box.scrollHeight;
}

function setBrewProgress(pct, stage) {
  const p = Math.max(0, Math.min(100, pct));
  const bar = $('#brewBar');
  if (bar) {
    bar.style.width = `${p}%`;
    bar.parentElement.classList.toggle('hot', p > 86);
  }
  const pctEl = $('#brewPct');
  if (pctEl) pctEl.textContent = `${Math.round(p)}%`;
  const st = $('#brewStageName');
  if (st && stage) st.textContent = stage;
}

function setBrewSub(text) {
  const el = $('#brewSub');
  if (el) el.textContent = text;
}

function showBrewActions(buttons) {
  const box = $('#brewActions');
  if (!box) return;
  box.innerHTML = buttons.map((b) => `<button type="button" class="btn ${b.primary ? 'btn-primary' : 'btn-ghost'} btn-sm" data-brew-action="${b.act}">${esc(b.label)}</button>`).join('');
}

function stopBrewTimer() {
  if (state.brew.timer) { clearInterval(state.brew.timer); state.brew.timer = null; }
}

function startBrewTimer() {
  stopBrewTimer();
  const tick = () => {
    const el = $('#brewElapsed');
    if (!el) return;
    const sec = Math.max(0, Math.floor((Date.now() - state.brew.startedAt) / 1000));
    el.textContent = `${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}`;
  };
  tick();
  state.brew.timer = setInterval(tick, 1000);
}

function abortError() {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}
function assertAlive(signal) { if (signal?.aborted) throw abortError(); }

function makeWebBrief(list, max = 8) {
  return list.slice(0, max).map((r, i) => `${i + 1}. ${r.title}：${(r.snippet || '').slice(0, 180)}`).join('\n');
}

function subjectSearchExtra(course, subjectType) {
  if (subjectType === 'liberal') return `${course} 期末 必背 简答 论述`;
  if (subjectType === 'stem') return `${course} 期末 公式 例题 计算题`;
  return `${course} 期末 知识点 例题`;
}

async function startBrewing() {
  if (state.brew.running) return;
  if (!apiReady(state.settings)) {
    toast('还没有接入魔法源。', 'err');
    openDrawer('apiDrawer');
    return;
  }
  const course = state.course || '期末课程';
  const reviewTime = { ...state.reviewTime };
  const presetTheme = themeForCourse(course);
  const theme = state.brewThemeId ? themeById(state.brewThemeId) : (presetTheme || drawRandomTheme());
  state.brewTheme = theme.id;
  applyAppTheme(theme.id);
  closeAllDrawers();

  state.brew.running = true;
  state.brew.abort = new AbortController();
  state.brew.startedAt = Date.now();
  state.brew.logs = [];
  const signal = state.brew.abort.signal;
  const budget = contextBudget();
  const settings = { ...state.settings };

  // 进入熬制页
  $('#homeView').hidden = true;
  $('#notesView').hidden = true;
  $('#brewingView').hidden = false;
  $('#reveal').hidden = true;
  $('.brew-stage').hidden = false;
  document.body.classList.add('brewing');
  window.scrollTo({ top: 0, behavior: 'auto' });
  $('#brewTitle').innerHTML = `正在熬制 <em>《${esc(course)}》</em>`;
  setBrewSub('坩埚正在读你的材料，别走开，药水快好了。');
  $('#brewExamLeft').textContent = formatReviewTime(reviewTime);
  const totalFiles = CATEGORIES.reduce((s, c) => s + state.materials[c].filter((m) => m.status === 'ready').length, 0);
  const totalChars = CATEGORIES.reduce((s, c) => s + state.materials[c].filter((m) => m.status === 'ready').reduce((n, m) => n + (m.chars || 0), 0), 0);
  $('#brewMatCount').textContent = `${totalFiles} 份`;
  $('#brewLog').innerHTML = '';
  $('#brewActions').innerHTML = '<button type="button" class="btn btn-ghost btn-sm" data-brew-action="cancel">停火 · 不保存</button>';
  $('#brewBar').style.width = '2%';
  $('#brewBar').parentElement.classList.remove('hot');
  $('#brewPct').textContent = '0%';
  $('#brewStageName').textContent = '生火……';
  startBrewTimer();

  const sourceByUrl = new Map();
  const addSources = (results) => {
    let added = 0;
    for (const r of results || []) {
      if (!r || !r.url || !/^https?:\/\//i.test(r.url)) continue;
      if (sourceByUrl.has(r.url) || sourceByUrl.size >= 24) continue;
      sourceByUrl.set(r.url, { title: String(r.title || r.url).slice(0, 120), url: r.url, snippet: String(r.snippet || '').slice(0, 260) });
      added++;
    }
    return added;
  };
  const searchOn = (settings.searchProvider || 'auto') !== 'off';

  try {
    assertAlive(signal);
    setBrewProgress(5, '配伍 · 整理材料');
    addLog(`开火。${totalFiles ? `投入 ${totalFiles} 份材料，约 ${fmtNum(totalChars)} 字` : '没有材料，以课程名与模型知识起锅'}。`);
    await sleep(180);
    const dossier = makeMaterialDossier(budget);
    const chunks = buildChunksFromMaterials();
    if (chunks.length) addLog(`材料磨成 ${chunks.length} 个知识片段，方便逐章精准取用。`, 'ok');

    /* ---------- 阶段一：联网找课程考情 ---------- */
    let courseSearchBrief = '';
    if (searchOn) {
      setBrewProgress(9, '检索 · 课程考情');
      addLog('联网检索这门课的期末考法与常考题型……');
      const queries = [`${course} 期末考试 重点 题型 复习`, `${course} 期末 知识点 复习资料`];
      const settled = await Promise.allSettled(queries.map((q) => searchWeb({ query: q, settings, maxResults: 5, signal })));
      assertAlive(signal);
      const got = settled.flatMap((s) => (s.status === 'fulfilled' ? (s.value.results || []) : []));
      const added = addSources(got);
      if (added) {
        courseSearchBrief = makeWebBrief([...sourceByUrl.values()], 8);
        addLog(`联网捞到 ${added} 条参考，已混入总纲。`, 'ok');
      } else {
        addLog('联网这次没捞到干货，先用材料与模型知识继续。', 'warn');
      }
    } else {
      addLog('联网补充已关闭，只用本次材料与模型知识。', 'warn');
    }
    assertAlive(signal);

    /* ---------- 阶段二：生成总纲 ---------- */
    setBrewProgress(15, '推演 · 课程骨架');
    setBrewSub('先推演整门课的骨架——哪些章最值钱，哪些只是边角。');
    addLog('正在推演课程总纲（章节、考情、速查表）……');
    let outlineRaw;
    try {
      outlineRaw = await callModelJson(settings, buildOutlineMessages({
        course,
        reviewTime,
        subjectTypeHint: 'auto',
        materialDossier: dossier,
        searchBrief: courseSearchBrief,
      }), { maxTokens: budget.outlineTokens, temperature: 0.35, signal });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      addLog('总纲第一次没熬成型，正在调小火候重试……', 'warn');
      await sleep(1000);
      assertAlive(signal);
      outlineRaw = await callModelJson(settings, buildOutlineMessages({
        course,
        reviewTime,
        subjectTypeHint: 'auto',
        materialDossier: makeMaterialDossier({ ...budget, outline: Math.floor(budget.outline * 0.7) }),
        searchBrief: courseSearchBrief,
      }), { maxTokens: budget.outlineTokens, temperature: 0.25, signal });
    }
    assertAlive(signal);
    if (!outlineRaw || typeof outlineRaw !== 'object') throw new Error('总纲格式不对，模型没有返回 JSON 对象');
    const rawChapters = (Array.isArray(outlineRaw.chapters) ? outlineRaw.chapters : []).filter((c) => c && c.title).slice(0, 10);
    if (!rawChapters.length) throw new Error('总纲里没有章节，请重试或更换模型');
    const subjectType = ['stem', 'liberal', 'mixed'].includes(outlineRaw.subjectType) ? outlineRaw.subjectType : 'mixed';
    const outline = {
      ...outlineRaw,
      subjectType,
      chapters: rawChapters.map((c, i) => ({
        title: String(c.title || `第 ${i + 1} 章`).slice(0, 30),
        importance: Math.max(1, Math.min(5, Number(c.importance) || 4)),
        examNote: String(c.examNote || '重点复习'),
        oneLine: String(c.oneLine || ''),
        mustKnow: Array.isArray(c.mustKnow) ? c.mustKnow.map(String).filter(Boolean) : [],
        subtopics: Array.isArray(c.subtopics) ? c.subtopics.map(String).filter(Boolean) : [],
        searchQuery: String(c.searchQuery || '').trim(),
      })),
    };
    const chapterTitles = outline.chapters.map((c, i) => `${i + 1}. ${c.title}`).join(' ／ ');
    addLog(`总纲定了：${outline.chapters.length} 章（${subjectLabel(subjectType)}）。${chapterTitles}`, 'ok');
    setBrewSub(`共 ${outline.chapters.length} 章。接下来逐章下锅：取材料、查联网、写讲解。`);
    await sleep(260);

    /* ---------- 阶段三：逐章熬制 ---------- */
    const chapters = [];
    const n = outline.chapters.length;
    for (let i = 0; i < n; i++) {
      assertAlive(signal);
      const oc = outline.chapters[i];
      const startPct = 24 + (i / n) * 66;
      const endPct = 24 + ((i + 1) / n) * 66;
      setBrewProgress(startPct, `熬制 ${i + 1}/${n} · ${oc.title}`.slice(0, 28));
      addLog(`第 ${i + 1} 章「${oc.title}」下锅（重要度 ${'★'.repeat(oc.importance)}）。`);

      // 本章联网补充
      let webContext = '';
      if (searchOn) {
        const q = oc.searchQuery || `${course} ${oc.title} 重点 公式 例题`;
        try {
          const r = await searchWeb({ query: q.includes(course) ? q : `${course} ${q}`, settings, maxResults: 4, signal });
          assertAlive(signal);
          const list = (r.results || []).slice(0, 4);
          addSources(list);
          webContext = list.map((x, j) => `${j + 1}. [${x.title}] ${(x.snippet || '').slice(0, 220)}`).join('\n');
          if (list.length) addLog(`  ↳ 联网补充 ${list.length} 条参考。`);
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          addLog(`  ↳ 本章联网没接上（${e.message || '检索失败'}），先用材料继续。`, 'warn');
        }
      }

      // 本章材料检索
      const query = [oc.title, ...oc.subtopics, ...oc.mustKnow, '公式 例题 易错'].join(' ');
      const materialContext = chunks.length ? buildMaterialContext(chunks, query, budget.chapter) : '';
      const messages = buildChapterMessages({
        course,
        subjectType,
        chapter: oc,
        chapterIndex: i,
        totalChapters: n,
        outline,
        materialContext,
        webContext,
        reviewTime,
      });

      let raw;
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          assertAlive(signal);
          raw = await callModelJson(settings, messages, {
            maxTokens: budget.chapterTokens,
            temperature: attempt === 0 ? 0.45 : 0.28,
            signal,
          });
          if (!raw || typeof raw !== 'object') throw new Error('模型没有返回章节 JSON');
          const probe = normalizeChapter(raw, i, oc);
          if (!probe.keyPoints.length && !probe.concepts.length && !probe.examples.length && !probe.sections.length) {
            throw new Error('模型返回的章节内容为空');
          }
          break;
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          lastErr = e;
          raw = null;
          if (attempt === 0) {
            addLog(`  ↳ 第 ${i + 1} 章第一次没熬成（${String(e.message || '格式问题').slice(0, 46)}），正在重试……`, 'warn');
            await sleep(900);
          }
        }
      }
      if (!raw) throw new Error(`第 ${i + 1} 章「${oc.title}」两次都没熬成：${lastErr?.message || '模型输出异常'}`);
      assertAlive(signal);

      const ch = normalizeChapter(raw, i, oc);
      // 大纲里的重要信息兜底
      if (!ch.oneLine) ch.oneLine = oc.oneLine;
      if (!ch.examNote) ch.examNote = oc.examNote;
      if (!ch.keyPoints.length && oc.mustKnow.length) ch.keyPoints = oc.mustKnow.slice(0, 5);
      chapters.push(ch);
      addLog(`  ✓ 第 ${i + 1} 章熬成：${ch.concepts.length} 个概念 · ${ch.formulas.length} 条公式/框架 · ${ch.examples.length} 道例题 · ${ch.quiz.length} 道自测。`, 'ok');
      setBrewProgress(endPct, `熬成 ${i + 1}/${n} 章`);
      await sleep(160);
    }

    /* ---------- 阶段四：装瓶 ---------- */
    assertAlive(signal);
    setBrewProgress(93, '收尾 · 过滤药渣');
    addLog('所有章节熬成，正在收尾：合并速查表、筛掉重味……');
    const generatedAt = new Date().toISOString();
    const materialMetas = CATEGORIES.flatMap((cat) => state.skipped[cat] ? [] : state.materials[cat].filter((m) => m.status === 'ready').map((m) => ({
      category: cat, name: m.name, chars: m.chars, kind: m.kind,
    })));
    let note = normalizeNote({
      course: outline.course || course,
      subjectType,
      tagline: outline.tagline,
      intro: outline.intro,
      chapters,
      examIntel: outline.examIntel,
      quickSheet: outline.quickSheet,
      pitfalls: outline.pitfalls,
    }, {
      course,
      reviewTime,
      themeId: theme.id,
      materials: materialMetas,
      sources: [...sourceByUrl.values()],
      generatedAt,
      searchMode: settings.searchProvider || 'auto',
      subjectType,
    });
    if (!note.course) note.course = course;
    // 速查表不够就用公式补
    if ((note.quickSheet || []).length < 4) {
      const extra = [];
      (note.chapters || []).forEach((ch) => {
        (ch.formulas || []).forEach((f) => {
          if (extra.length + note.quickSheet.length < 12) extra.push({ name: `${ch.title.slice(0, 8)} · ${f.name || '公式'}`, content: f.formula.slice(0, 80) });
        });
      });
      note.quickSheet = [...note.quickSheet, ...extra].slice(0, 12);
    }
    if (!(note.examIntel || []).length) {
      note.examIntel = [
        { label: '复习重心', value: '优先攻克重要度 4–5 星章节，再回补低星章节的基础分' },
        { label: '题型预测', value: '以各章例题与自测题为练习主线，重点看详解里的思路与易错点' },
      ];
    }
    if (!note.pitfalls || !note.pitfalls.length) {
      note.pitfalls = [...new Set((note.chapters || []).flatMap((ch) => ch.pitfalls || []))].slice(0, 10);
    }

    setBrewProgress(97, '装瓶 · 封蜡');
    await sleep(240);
    const potion = {
      id: `potion-${uid()}`,
      course: note.course || course,
      createdAt: generatedAt,
      themeId: theme.id,
      themeName: theme.name,
      note,
      chunks: buildPotionChunks(note),
      agentChat: [],
      reviewTime,
      stats: {
        chapters: note.chapters.length,
        examples: note.chapters.reduce((s, c) => s + c.examples.length, 0),
        quizzes: note.chapters.reduce((s, c) => s + c.quiz.length, 0),
        concepts: note.chapters.reduce((s, c) => s + c.concepts.length, 0),
        materials: materialMetas.length,
        sources: sourceByUrl.size,
      },
    };
    assertAlive(signal);
    await putPotion(potion);
    state.potions = [potion, ...state.potions.filter((p) => p.id !== potion.id)];
    updateCabinetCount();
    setBrewProgress(100, '成汤 · 装瓶完成');
    addLog(`药水装瓶完成：${theme.name}一瓶，含 ${note.chapters.length} 章、${potion.stats.examples + potion.stats.quizzes} 道题。已收进药水柜。`, 'ok');
    setBrewSub('咕嘟——咕嘟——出锅了。');
    stopBrewTimer();
    state.brew.running = false;
    await sleep(700);
    showReveal(potion);
  } catch (e) {
    stopBrewTimer();
    state.brew.running = false;
    if (e.name === 'AbortError') {
      addLog('已停火。这锅汤没有装瓶，也不会占用你的药水柜。', 'warn');
      setBrewProgress(0, '已停火');
      setBrewSub('火灭了。没关系，整理一下材料，随时可以重新开熬。');
      showBrewActions([
        { label: '重新开熬', act: 'retry', primary: true },
        { label: '返回坩埚', act: 'home' },
      ]);
    } else {
      addLog(`熬制中断：${e.message || '未知错误'}`, 'err');
      setBrewSub('火候出了点问题，药水还没装瓶。可以按原配方重试，或返回调整 API / 材料。');
      $('#brewStageName').textContent = '需要重新开熬';
      showBrewActions([
        { label: '重新开熬', act: 'retry', primary: true },
        { label: '返回坩埚', act: 'home' },
      ]);
    }
  } finally {
    if (state.brew.abort) state.brew.abort = null;
    if (state.brew.running) state.brew.running = false;
  }
}

function bindBrew() {
  $('#brewActions').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-brew-action]');
    if (!btn) return;
    const act = btn.dataset.brewAction;
    if (act === 'cancel') {
      const ok = await askConfirm({
        title: '现在停火？',
        text: '停火后这一锅不会装瓶，也不会占用药水柜。已消耗的模型调用不会退回。',
        okText: '停火',
      });
      if (ok && state.brew.abort) state.brew.abort.abort();
    } else if (act === 'retry') {
      startBrewing();
    } else if (act === 'home') {
      leaveBrewing();
    }
  });
  $('#finalBottle').addEventListener('click', () => {
    const id = state.currentPotionId || state.potions[0]?.id;
    if (id) openPotion(id);
  });
  $('#revealOpen').addEventListener('click', () => {
    const id = state.currentPotionId || state.potions[0]?.id;
    if (id) openPotion(id);
  });
  window.addEventListener('beforeunload', (e) => {
    if (state.brew.running) { e.preventDefault(); e.returnValue = ''; }
  });
}

function leaveBrewing() {
  stopBrewTimer();
  state.brew.running = false;
  if (state.brew.abort) { try { state.brew.abort.abort(); } catch { /* noop */ } state.brew.abort = null; }
  $('#brewingView').hidden = true;
  $('#reveal').hidden = true;
  $('.brew-stage').hidden = false;
  $('#notesView').hidden = true;
  $('#homeView').hidden = false;
  document.body.classList.remove('brewing');
  applyAppTheme('blue');
  state.step = 6;
  renderDock();
  updateShelf();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

/* ============================================================
   药水揭晓、药水柜、离线导出
   ============================================================ */
function showReveal(potion) {
  state.currentPotionId = potion.id;
  applyAppTheme(potion.themeId);
  const stage = $('.brew-stage');
  if (stage) stage.hidden = true;
  $('#reveal').hidden = false;
  $('#fbCourse').textContent = potion.course;
  const qCount = (potion.stats?.examples || 0) + (potion.stats?.quizzes || 0);
  $('#fbMeta').textContent = `${potion.note.chapters.length} 章 · ${qCount} 题`;
  $('#revealLine').textContent = `这瓶${potion.themeName || ''}药水里有 ${potion.note.chapters.length} 章、${potion.stats?.examples || 0} 道例题、${potion.stats?.quizzes || 0} 道自测。点击药水瓶，翻开你的复习笔记。`;
  updateCabinetCount();
  const seal = $('.reveal-copy .hero-kicker');
  if (seal) seal.innerHTML = `<span></span>${esc(potion.themeName || '成汤')} · 成 汤 啦<span></span>`;
}

function updateCabinetCount() {
  const el = $('#cabinetCount');
  if (el) el.textContent = String(state.potions.length);
}

function potionStats(potion) {
  if (potion.stats) return potion.stats;
  const note = potion.note || {};
  const chs = note.chapters || [];
  return {
    chapters: chs.length,
    examples: chs.reduce((s, c) => s + (c.examples?.length || 0), 0),
    quizzes: chs.reduce((s, c) => s + (c.quiz?.length || 0), 0),
    concepts: chs.reduce((s, c) => s + (c.concepts?.length || 0), 0),
    materials: (note.materials || []).length,
    sources: (note.sources || []).length,
  };
}

function fmtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '某天';
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function renderCabinet() {
  const grid = $('#cabinetGrid');
  if (!grid) return;
  updateCabinetCount();
  if (!state.potions.length) {
    grid.innerHTML = `<div class="cabinet-empty">
      <span class="ce-icon">⚗</span>
      <b>药水柜还空着</b>
      <p>回到坩埚前，写下课程名、投几味材料，让火候慢慢熬出你的第一瓶期末复习药水。<br>熬好的药水会一直留在这里，断网也能打开。</p>
      <button type="button" class="btn btn-primary btn-sm" data-cab-action="new">去熬第一瓶药水</button>
    </div>`;
    return;
  }
  grid.innerHTML = state.potions.map((p) => {
    const t = themeById(p.themeId);
    const st = potionStats(p);
    const rt = p.reviewTime || p.note?.reviewTime || { days: 0, hours: 0 };
    const total = st.examples + st.quizzes;
    const isPreset = p.kind === 'preset';
    const metaBits = isPreset
      ? [`${t.name}瓶`, `预设药水 · ${p.presetBlurb || '离线笔记'}`]
      : [
        `${fmtDate(p.createdAt)} 熬成`,
        `${t.name}瓶`,
        `复习周期 ${formatReviewTime(rt)}`,
        st.materials ? `${st.materials} 份材料` : '无材料起锅',
        st.sources ? `${st.sources} 条联网参考` : '',
      ].filter(Boolean);
    const dots = THEME_LIST.map((th) => `<button type="button" class="pc-dot ${th.id === p.themeId ? 'on' : ''}" data-cab-action="recolor" data-id="${esc(p.id)}" data-theme="${th.id}" style="--dot:${th.app.brew};--dot-light:${th.app.light}" title="换成${th.name}" aria-label="换成${th.name}" aria-pressed="${th.id === p.themeId}"></button>`).join('');
    return `<article class="potion-card ${isPreset ? 'is-preset' : ''}" data-id="${esc(p.id)}" style="--p-accent:${t.app.accent};--p-light:${t.app.light};--p-dark:${t.app.dark}">
      <div class="pc-top">
        <div class="pc-bottle" aria-hidden="true"><span class="pcb-cork"></span><span class="pcb-neck"></span><span class="pcb-body"><span class="pcb-liquid"></span></span></div>
        <div class="pc-title">
          <b title="${esc(p.course)}">${esc(p.course)}</b>
          <small>${esc(t.name)} · ${isPreset ? '预设药水' : esc(subjectLabel(p.note?.subjectType || 'mixed'))}</small>
        </div>
        ${isPreset ? '<span class="pc-ribbon">预设</span>' : ''}
      </div>
      <div class="pc-stats">
        <span class="pc-stat hero">${st.chapters} 章</span>
        <span class="pc-stat">${st.examples} 例题</span>
        <span class="pc-stat">${st.quizzes} 自测</span>
        <span class="pc-stat">${total} 题</span>
        <span class="pc-stat">${st.concepts} 考点</span>
      </div>
      <div class="pc-recolor">
        <span class="pc-recolor-label">配色</span>
        <div class="pc-dots">${dots}</div>
        <small>可随时换色</small>
      </div>
      <p class="pc-meta">${esc(metaBits.join(' · '))}</p>
      <div class="pc-actions">
        <button type="button" class="btn btn-primary btn-sm" data-cab-action="open" data-id="${esc(p.id)}">打开笔记</button>
        <button type="button" class="btn btn-ghost btn-sm" data-cab-action="ask" data-id="${esc(p.id)}">问精灵</button>
        <button type="button" class="btn btn-ghost btn-sm" data-cab-action="export" data-id="${esc(p.id)}">导出离线 HTML</button>
        <button type="button" class="btn btn-ghost btn-sm pc-del" data-cab-action="delete" data-id="${esc(p.id)}" title="倒掉这瓶药水">删除</button>
      </div>
    </article>`;
  }).join('');
}

function safeFileName(s) {
  return String(s || '期末复习').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 48) || '期末复习';
}

async function exportPotionHTML(id) {
  const potion = state.potions.find((p) => p.id === id) || await getPotion(id);
  if (!potion) { toast('找不到这瓶药水。', 'err'); return; }
  try {
    if (potion.kind === 'preset') {
      const res = await fetch(encodeURI(potion.htmlPath));
      if (!res.ok) throw new Error('读取预设笔记失败');
      let html = await res.text();
      // 把当前调整后的配色写进导出的 HTML
      const t = themeById(potion.themeId);
      html = html.replace('</head>', `<style id="potThemeVars">:root{${noteThemeVars(potion.themeId)}--hot:${t.notes.blue};}</style></head>`);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeFileName(potion.course)}-期末复习笔记.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('已导出离线 HTML：双击文件就能在浏览器里打开。', 'ok');
      return;
    }
    if (!notesCssCache) {
      const res = await fetch('css/notes.css', { cache: 'force-cache' });
      if (!res.ok) throw new Error('读取笔记样式失败');
      notesCssCache = await res.text();
    }
    const html = buildStandaloneHTML(potion.note, notesCssCache);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeFileName(potion.course)}-期末复习药水.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('已导出离线 HTML：双击文件就能在浏览器里打开。', 'ok');
  } catch (e) {
    toast(`导出失败：${e.message || '未知错误'}`, 'err');
  }
}

async function onCabinetClick(e) {
  const btn = e.target.closest('[data-cab-action]');
  if (!btn) return;
  const act = btn.dataset.cabAction;
  const id = btn.dataset.id;
  if (act === 'new') {
    closeDrawer('cabinetDrawer');
    closeAllDrawers();
    closeNotes();
    resetWizard();
    showHome();
    setTimeout(() => $('#courseInput')?.focus(), 120);
    return;
  }
  const potion = state.potions.find((p) => p.id === id);
  if (!potion) { toast('这瓶药水可能已被删除。', 'err'); renderCabinet(); return; }
  if (act === 'open') {
    closeDrawer('cabinetDrawer');
    await openPotion(id);
  } else if (act === 'ask') {
    await ensurePresetChunks(potion);
    if (!(potion.chunks || []).length) { toast('这瓶药水的知识库没能加载，刷新页面后再试。', 'err'); return; }
    await openAgent(id);
  } else if (act === 'recolor') {
    const nextId = btn.dataset.theme;
    const nextTheme = themeById(nextId);
    if (!nextTheme || nextId === potion.themeId) return;
    potion.themeId = nextId;
    potion.themeName = nextTheme.name;
    if (potion.note) potion.note.themeId = nextId;
    try { await putPotion(potion); } catch { toast('配色暂时没有写进本地存储。', 'err'); }
    applyAppTheme(nextId);
    if (state.currentPotionId === id) applyPresetTheme(potion);
    renderCabinet();
    toast(`《${potion.course}》已换成${nextTheme.name}色。`, 'ok');
  } else if (act === 'export') {
    exportPotionHTML(id);
  } else if (act === 'delete') {
    const st = potionStats(potion);
    const ok = await askConfirm({
      title: `把《${potion.course}》倒掉？`,
      text: `这瓶${potion.themeName || ''}药水（${st.chapters} 章 · ${st.examples + st.quizzes} 题）会从药水柜永久删除，无法恢复。若还想留着，先点“导出离线 HTML”存一份。`,
      okText: '倒掉这瓶',
    });
    if (!ok) return;
    try {
      await deletePotion(id);
    } catch (err) {
      toast(`删除失败：${err.message || '本地存储异常'}`, 'err');
      return;
    }
    state.potions = state.potions.filter((p) => p.id !== id);
    if (state.agent.potionId === id) { state.agent.potionId = null; state.agent.messages = []; closeDrawer('agentDrawer'); }
    if (state.currentPotionId === id) closeNotes();
    renderCabinet();
    updateCabinetCount();
    toast(`已倒掉《${potion.course}》。`, 'ok');
  }
}

function bindCabinet() {
  $('#cabinetGrid').addEventListener('click', onCabinetClick);
}

/* ============================================================
   阅读器：打开、关闭、绑定
   ============================================================ */
async function openPotion(id) {
  let potion = state.potions.find((p) => p.id === id);
  if (!potion) {
    try { potion = await getPotion(id); } catch { potion = null; }
    if (!potion) { toast('这瓶药水找不到了，可能已被删除。', 'err'); return; }
    state.potions.push(potion);
    updateCabinetCount();
  }
  closeAllDrawers();
  if (state.notesCleanup) { try { state.notesCleanup(); } catch { /* noop */ } state.notesCleanup = null; }
  state.currentPotionId = id;
  applyAppTheme(potion.themeId);
  if (potion.kind === 'preset') {
    openPresetReader(potion);
    return;
  }
  const nv = $('#notesView');
  const root = $('#notesRoot');
  const pr = $('#presetReader');
  if (pr) pr.hidden = true;
  root.hidden = false;
  root.innerHTML = renderNoteReader(potion.note, { potionId: id });
  nv.scrollTop = 0;
  nv.hidden = false;
  $('#homeView').hidden = true;
  $('#brewingView').hidden = true;
  document.body.classList.add('reading');
  state.notesCleanup = bindNoteReader(nv, {
    onBack: () => {
      closeNotes();
      openDrawer('cabinetDrawer');
    },
    onAgent: () => openAgent(id),
    onExport: () => exportPotionHTML(id),
  });
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
}

function openPresetReader(potion) {
  const nv = $('#notesView');
  const root = $('#notesRoot');
  const pr = $('#presetReader');
  const frame = $('#presetFrame');
  root.hidden = true;
  root.innerHTML = '';
  pr.hidden = false;
  const t = themeById(potion.themeId);
  $('#presetTitle').textContent = `${potion.course} · 期末复习笔记`;
  $('#presetSub').textContent = `${t.name}瓶 · 预设离线药水`;
  $('#presetReader').style.setProperty('--p-accent', t.app.accent);
  frame.onload = () => applyPresetTheme(potion);
  frame.src = encodeURI(potion.htmlPath);
  nv.scrollTop = 0;
  nv.hidden = false;
  $('#homeView').hidden = true;
  $('#brewingView').hidden = true;
  document.body.classList.add('reading');
  state.notesCleanup = () => { frame.onload = null; };
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
}

function applyPresetTheme(potion) {
  try {
    const frame = $('#presetFrame');
    const doc = frame && frame.contentDocument;
    if (!doc || !doc.documentElement) return;
    let styleEl = doc.getElementById('potThemeVars');
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = 'potThemeVars';
      (doc.head || doc.documentElement).appendChild(styleEl);
    }
    const t = themeById(potion.themeId);
    styleEl.textContent = `:root{${noteThemeVars(potion.themeId)}--hot:${t.notes.blue};}`;
  } catch { /* 跨域或 iframe 未就绪时忽略 */ }
}

function closeNotes() {
  if (state.notesCleanup) { try { state.notesCleanup(); } catch { /* noop */ } state.notesCleanup = null; }
  const nv = $('#notesView');
  if (nv) nv.hidden = true;
  const root = $('#notesRoot');
  if (root) { root.hidden = false; root.innerHTML = ''; }
  const pr = $('#presetReader');
  const frame = $('#presetFrame');
  if (pr) pr.hidden = true;
  if (frame) frame.removeAttribute('src');
  document.body.classList.remove('reading');
  state.currentPotionId = null;
  applyAppTheme('blue');
  showHome();
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
}

function resetWizard() {
  state.step = 0;
  state.course = '';
  state.materials = { textbook: [], notes: [], courseware: [], exams: [] };
  state.skipped = { textbook: false, notes: false, courseware: false, exams: false };
  state.pasteDrafts = { textbook: '', notes: '', courseware: '', exams: '' };
  state.pasteOpen = false;
  state.reviewTime = { days: 7, hours: 0 };
  state.pendingAdvance = 0;
  state.animating = false;
  state.brewThemeId = null;
  applyAppTheme('blue');
  updatePlaque();
  renderDock();
  updateShelf();
}

function handleBrand() {
  if (state.brew.running) return;
  const fromNotes = !$('#notesView').hidden;
  closeAllDrawers();
  closeNotes();
  if (fromNotes || state.step === 6) {
    resetWizard();
    showHome();
  } else {
    showHome();
  }
}

/* ============================================================
   药水精灵：以同一瓶药水为知识库的 Agent 问答
   ============================================================ */
function agentPotion() {
  return state.potions.find((p) => p.id === state.agent.potionId) || null;
}

/** 轻量 Markdown 渲染：段落、无序/有序列表、标题、加粗与高亮。 */
function agentRich(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  let out = '';
  let mode = '';
  const close = () => { if (mode) { out += `</${mode}>`; mode = ''; } };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { close(); out += '<br>'; continue; }
    let m;
    if ((m = line.match(/^[-*•]\s+(.*)$/))) {
      if (mode !== 'ul') { close(); out += '<ul>'; mode = 'ul'; }
      out += `<li>${rich(m[1])}</li>`;
      continue;
    }
    if ((m = line.match(/^\d+[.、)]\s+(.*)$/))) {
      if (mode !== 'ol') { close(); out += '<ol>'; mode = 'ol'; }
      out += `<li>${rich(m[1])}</li>`;
      continue;
    }
    close();
    if ((m = line.match(/^#{1,4}\s+(.*)$/))) { out += `<p><b>${rich(m[1])}</b></p>`; continue; }
    if (/^---+$/.test(line)) { out += '<br>'; continue; }
    out += `<p>${rich(line)}</p>`;
  }
  close();
  return out.replace(/(<br>\s*)+$/, '');
}

function agentSuggestions(potion) {
  const note = potion.note || {};
  const chs = [...(note.chapters || [])].sort((a, b) => (b.importance || 0) - (a.importance || 0));
  const list = [];
  if (chs[0]) list.push(`「${chs[0].title}」最容易怎么考？`);
  list.push(note.subjectType === 'liberal' ? '这瓶药水里最该背的语段有哪些？' : '这瓶药水里最重要的公式有哪些？怎么用？');
  if (chs[1]) list.push(`用生活化的话讲讲「${chs[1].title}」`);
  list.push('考前只剩一天，我该先看什么？');
  return [...new Set(list)].slice(0, 4);
}

function agentBubbleHTML(m) {
  const isUser = m.role === 'user';
  const body = isUser
    ? `<p>${esc(m.content).replace(/\n/g, '<br>')}</p>`
    : agentRich(m.content);
  const src = !isUser && Array.isArray(m.sources) && m.sources.length
    ? `<div class="ag-src"><b>引用自这瓶药水</b>${[...new Set(m.sources)].slice(0, 5).map((s) => `<span>${esc(s)}</span>`).join('')}</div>`
    : '';
  return `<div class="ag-msg ${isUser ? 'user' : ''}">
    <span class="ag-avatar">${isUser ? '我' : '粥'}</span>
    <div class="ag-bubble">${body}${src}</div>
  </div>`;
}

function renderAgent() {
  const potion = agentPotion();
  if (!potion) return;
  const st = potionStats(potion);
  $('#agentTitle').textContent = `问《${potion.course}》`;
  $('#agentTitle').title = `问《${potion.course}》`;
  $('#agentKbBar').textContent = `知识库：本瓶药水的 ${((potion.chunks || []).length)} 个片段 · ${st.chapters} 章 · 回答只依据这瓶药水`;
  $('#agentFlask').style.setProperty('--brew', themeById(potion.themeId).app.brew);
  const box = $('#agentMessages');
  const msgs = state.agent.messages || [];
  let html = '';
  if (!msgs.length) {
    html += `<div class="ag-msg">
      <span class="ag-avatar">粥</span>
      <div class="ag-bubble">
        <p>我是这瓶 <b>《${esc(potion.course)}》</b> 药水的精灵助教 <b>粥粥</b>。</p>
        <p>我只依据这瓶药水里熬出的 ${st.chapters} 章内容来回答：概念怎么理解、公式怎么用、题从哪下手、考前先看哪一章。</p>
        <p>点下面的问题，或者直接打字问我——问得越具体，我答得越细。</p>
      </div>
    </div>`;
  } else {
    html += msgs.map(agentBubbleHTML).join('');
  }
  if (state.agent.busy) {
    html += `<div class="ag-msg"><span class="ag-avatar">粥</span><div class="ag-bubble"><span class="ag-typing"><i></i><i></i><i></i></span></div></div>`;
  }
  box.innerHTML = html;
  const sug = $('#agentSuggest');
  sug.innerHTML = agentSuggestions(potion).map((s) => `<button type="button" class="ag-sug" data-sug="${esc(s)}" ${state.agent.busy ? 'disabled' : ''}>${esc(s)}</button>`).join('');
  const sendBtn = $('#agentSend');
  sendBtn.disabled = state.agent.busy;
  sendBtn.textContent = state.agent.busy ? '熬问中…' : '熬问';
  requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
}

function saveAgentChat(potion) {
  if (!potion) return;
  potion.agentChat = (state.agent.messages || []).slice(-40);
  putPotion(potion).catch(() => { /* 对话保存失败不阻塞问答 */ });
}

async function ensurePresetChunks(potion) {
  if (!potion) return [];
  if (Array.isArray(potion.chunks) && potion.chunks.length) return potion.chunks;
  if (!potion.chunksPath) return [];
  try {
    const res = await fetch(encodeURI(potion.chunksPath));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    potion.chunks = Array.isArray(data) ? data : [];
    const titles = [];
    for (const c of potion.chunks) {
      if (c.chapter > 0 && c.chapterTitle && !titles.includes(c.chapterTitle)) titles.push(c.chapterTitle);
    }
    if (!potion.note) potion.note = { course: potion.course, subjectType: 'stem', chapters: [] };
    if (!(potion.note.chapters || []).length) {
      potion.note.chapters = titles.map((title, i) => ({ title, importance: titles.length - i }));
    }
    putPotion(potion).catch(() => { /* 缓存失败不影响本次问答 */ });
    return potion.chunks;
  } catch (e) {
    console.warn('预设知识库加载失败', e);
    return [];
  }
}

async function openAgent(id) {
  let potion = state.potions.find((p) => p.id === id);
  if (!potion) {
    try { potion = await getPotion(id); } catch { potion = null; }
    if (!potion) { toast('找不到这瓶药水，无法召唤药水精灵。', 'err'); return; }
    state.potions.push(potion);
  }
  await ensurePresetChunks(potion);
  if (state.agent.potionId !== id) {
    state.agent.potionId = id;
    state.agent.busy = false;
    state.agent.messages = Array.isArray(potion.agentChat) ? potion.agentChat.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string') : [];
  }
  applyAppTheme(potion.themeId);
  openDrawer('agentDrawer');
  renderAgent();
  setTimeout(() => { try { $('#agentInput').focus(); } catch { /* noop */ } }, 320);
}

async function sendAgent(preset) {
  const potion = agentPotion();
  if (!potion) return;
  if (state.agent.busy) return;
  const input = $('#agentInput');
  const q = String(typeof preset === 'string' ? preset : input.value || '').trim();
  if (!q) { input.focus(); return; }
  if (!apiReady(state.settings)) {
    toast('还没有接入魔法源，精灵暂时说不了话。', 'err');
    return;
  }
  state.agent.busy = true;
  input.value = '';
  input.style.height = '';
  // 锁定本次会话：用户中途切到别的药水时，回答仍只写回原药水，避免串瓶
  const sessionId = state.agent.potionId;
  const msgs = state.agent.messages;
  const history = msgs.slice(-6).map((m) => ({ role: m.role, content: m.content }));
  msgs.push({ role: 'user', content: q });
  renderAgent();
  try {
    const ctx = retrievePotionContext(potion, q, 6);
    const messages = buildAgentMessages({ potion, question: q, contextChunks: ctx, history });
    const res = await callModel(state.settings, messages, { maxTokens: 1800, temperature: 0.35, timeoutMs: 180000 });
    const answer = String(res.text || '').trim() || '（魔法源这次没有回话，请再问一次。）';
    const sources = [];
    const seen = new Set();
    ctx.forEach((c) => { const k = c.source || ''; if (k && !seen.has(k)) { seen.add(k); sources.push(k); } });
    msgs.push({ role: 'assistant', content: answer, sources });
  } catch (e) {
    msgs.push({
      role: 'assistant',
      error: true,
      content: `**魔法源打了个喷嚏**：${String(e.message || '请求失败').replace(/\*\*/g, '')}\n\n请检查 API 设置（Base URL、Key、模型名与余额）或稍后再问一次。`,
    });
  }
  if (state.potions.some((p) => p.id === potion.id)) {
    potion.agentChat = msgs.slice(-40);
    putPotion(potion).catch(() => { /* 对话保存失败不阻塞问答 */ });
  }
  if (state.agent.potionId === sessionId) {
    state.agent.busy = false;
    renderAgent();
  }
}

function bindAgent() {
  $('#agentSend').addEventListener('click', () => sendAgent());
  $('#agentSuggest').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sug]');
    if (btn && !btn.disabled) sendAgent(btn.dataset.sug);
  });
  const input = $('#agentInput');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendAgent();
    }
  });
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(120, Math.max(44, input.scrollHeight))}px`;
  });
  $('#clearAgentBtn').addEventListener('click', async () => {
    const potion = agentPotion();
    if (!potion || !state.agent.messages.length || state.agent.busy) return;
    const ok = await askConfirm({
      title: '清空这段对话？',
      text: '只会清空这瓶药水的问答记录，不会删除药水和里面的复习笔记。',
      okText: '清空对话',
      danger: false,
    });
    if (!ok) return;
    state.agent.messages = [];
    potion.agentChat = [];
    saveAgentChat(potion);
    renderAgent();
    toast('对话已清空，可以重新问粥粥。', 'ok');
  });
}

/* ============================================================
   药水柜预设：首次打开时放入数值分析 / 概率论 / 常微分方程 / 大学物理四瓶示例药水
   ============================================================ */
async function seedPresetPotions() {
  const flagKey = 'aoqimozhou.presets.seeded.v2';
  let seeded = false;
  try { seeded = localStorage.getItem(flagKey) === '1'; } catch { return; }
  if (!seeded) {
    try {
      for (const preset of PRESET_POTIONS) {
        if (state.potions.some((p) => p.id === preset.id || p.presetKey === preset.presetKey)) continue;
        const copy = JSON.parse(JSON.stringify(preset));
        await putPotion(copy);
        state.potions.push(copy);
      }
      state.potions.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      localStorage.setItem(flagKey, '1');
    } catch (e) {
      console.warn('预设药水写入失败', e);
    }
  }
  // 老版本写入的预设药水没有知识库路径，补上后才能问精灵
  try {
    for (const preset of PRESET_POTIONS) {
      const p = state.potions.find((x) => x.id === preset.id || x.presetKey === preset.presetKey);
      if (!p) continue;
      let changed = false;
      if (!p.chunksPath && preset.chunksPath) { p.chunksPath = preset.chunksPath; changed = true; }
      if (!p.htmlPath && preset.htmlPath) { p.htmlPath = preset.htmlPath; changed = true; }
      if (changed) await putPotion(p);
    }
  } catch (e) {
    console.warn('预设药水知识库迁移失败', e);
  }
}

function bindPresetReader() {
  const pr = $('#presetReader');
  if (!pr) return;
  pr.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-preset-action]');
    if (!btn) return;
    const potion = currentPotion();
    if (!potion) return;
    if (btn.dataset.presetAction === 'back') {
      closeNotes();
      openDrawer('cabinetDrawer');
    } else if (btn.dataset.presetAction === 'ask') {
      await openAgent(potion.id);
    } else if (btn.dataset.presetAction === 'export') {
      exportPotionHTML(potion.id);
    }
  });
}

/* ============================================================
   启动
   ============================================================ */
async function init() {
  bindGlobalUi();
  initProviderPresets();
  bindDock();
  bindBrew();
  bindCabinet();
  bindPresetReader();
  bindAgent();
  refreshApiBadge();
  applyAppTheme('blue');
  updatePlaque();
  try { state.potions = await listPotions(); } catch { state.potions = []; }
  await seedPresetPotions();
  updateCabinetCount();
  showHome();
  window.addEventListener('beforeprint', () => {
    $$('#notesRoot details.fold').forEach((d) => { if (!d.open) { d.open = true; d.dataset.tmp = '1'; } });
  });
  window.addEventListener('afterprint', () => {
    $$('#notesRoot details.fold[data-tmp]').forEach((d) => { d.open = false; delete d.dataset.tmp; });
  });
}

init();




