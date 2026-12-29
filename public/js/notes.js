// 复习笔记渲染：藏宝图概念图、冲刺表、章节（重点/必会/公式/生活化/例题/自测），以及离线 HTML 导出。
import { noteThemeVars, themeById } from './themes.js';
import { formatReviewTime, subjectLabel } from './prompts.js';

export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** 行内轻标记：**加粗**、==高亮==、`代码`、换行。 */
export function rich(s) {
  return esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/==([^=]+)==/g, '<span style="background:color-mix(in srgb,var(--gold) 22%,transparent);padding:0 2px;border-radius:2px">$1</span>')
    .replace(/`([^`]+)`/g, '<code style="font-family:var(--mono);font-size:.88em;background:rgba(80,60,35,.09);padding:1px 4px;border-radius:2px">$1</code>')
    .replace(/\n/g, '<br>');
}

function stars(n) {
  const k = Math.max(1, Math.min(5, Number(n) || 4));
  return '★'.repeat(k) + '☆'.repeat(5 - k);
}

function pad2(n) { return String(n).padStart(2, '0'); }

function cut(s, n) {
  const a = [...String(s || '')];
  return a.length > n ? a.slice(0, n - 1).join('') + '…' : a.join('');
}

function renderFormulaCard(f, idx) {
  const lines = (f.lines || []).filter((l) => l && l.expr);
  return `<div class="formula-card">
    <div class="fc-head"><b>${esc(f.name || `公式 ${idx + 1}`)}</b><span>FORMULA · ${pad2(idx + 1)}</span></div>
    <div class="fc-main">${rich(f.formula)}</div>
    ${lines.length ? `<div class="fc-lines">${lines.map((l, k) => `<div class="fc-line"><em>${l.note ? esc(cut(l.note, 6)) : `变形 ${k + 1}`}</em><span>${rich(l.expr)}${l.note && [...l.note].length > 6 ? `<span class="fc-anno">　${rich(l.note)}</span>` : ''}</span></div>`).join('')}</div>` : ''}
    ${f.note ? `<div class="fc-note"><b>怎么用</b>${rich(f.note)}</div>` : ''}
  </div>`;
}

function renderChapter(ch, i, total, note) {
  const num = pad2(i + 2);
  const isLib = note.subjectType === 'liberal';
  let subNo = 0;
  const H = (t) => `<h4 class="sub">${++subNo}. ${t}</h4>`;
  const parts = [];

  parts.push(`<section class="note-chapter" id="ch${i + 1}">
    <div class="note-ch-head">
      <span class="badge">${num}</span>
      <h3>${esc(ch.title)}</h3>
      <span class="heat">重要度 ${stars(ch.importance)} · ${esc(ch.examNote || '重点复习')}</span>
    </div>`);

  if (ch.oneLine) {
    parts.push(`<div class="note"><span class="lbl">一句话记住</span><b>${rich(ch.oneLine)}</b></div>`);
  }
  if (ch.keyPoints?.length) {
    parts.push(`<div class="card"><span class="lbl" style="display:block;font-family:var(--mono);font-size:9.5px;letter-spacing:.2em;color:var(--gold);font-weight:700;margin-bottom:7px">本 章 重 点</span>
      <div class="pills" style="margin:0">${ch.keyPoints.map((k, idx) => `<span class="pill ${idx === 0 ? 'b' : ''}">${rich(k)}</span>`).join('')}</div></div>`);
  }

  if (ch.concepts?.length) {
    parts.push(H('必会概念'));
    parts.push(`<table class="tb"><thead><tr><th style="width:23%">概念</th><th>要记牢的定义</th><th class="c" style="width:11%">要求</th></tr></thead><tbody>
      ${ch.concepts.map((c) => `<tr><td><b>${rich(c.term)}</b></td><td>${rich(c.definition)}</td><td class="c"><span class="pill ${c.must ? 'b' : ''}" style="font-size:10px;padding:1px 7px">${c.must ? '必会' : '理解'}</span></td></tr>`).join('')}
    </tbody></table>`);
  }

  if (ch.formulas?.length) {
    parts.push(H(isLib ? '答题框架与表达模板' : '核心公式与用法'));
    parts.push(ch.formulas.map((f, k) => renderFormulaCard(f, k)).join(''));
  }

  if (ch.analogy) {
    parts.push(`<div class="analogy"><span class="lbl">生活化解释</span>${rich(ch.analogy)}</div>`);
  }

  if (ch.sections?.length) {
    parts.push(H(isLib ? '把知识点讲透' : '把原理讲透'));
    for (const s of ch.sections) {
      parts.push(`<h5 class="minor">${esc(s.heading)}</h5><p>${rich(s.body)}</p>`);
      if (s.bullets?.length) parts.push(`<ul style="margin:6px 0 12px;padding-left:22px;font-size:14.3px;line-height:1.85">${s.bullets.map((b) => `<li style="margin:3px 0">${rich(b)}</li>`).join('')}</ul>`);
    }
  }

  if (ch.memorize?.length) {
    parts.push(H(isLib ? '必背语段与运用' : '必背口诀与条件'));
    parts.push(ch.memorize.map((m) => `<div class="memorize-card">
      <div class="mc-quote">${rich(m.text)}</div>
      ${(m.usage || m.tip) ? `<div class="mc-use">${m.usage ? `<b>怎么用</b>${rich(m.usage)}` : ''}${m.tip ? `<span class="mc-tip">记忆锚点：${rich(m.tip)}</span>` : ''}</div>` : ''}
    </div>`).join(''));
  }

  if (ch.examples?.length) {
    parts.push(H('典型例题与详解'));
    ch.examples.forEach((e, j) => {
      parts.push(`<div class="eg">
        <span class="tag">例题 ${i + 1}.${j + 1}　${esc(e.title || '')}</span>
        <div class="eg-q">${rich(e.question)}</div>
        <details class="fold"><summary>看解答与详解</summary><div class="body">
          ${e.steps?.length ? `<ol class="steps">${e.steps.map((st) => `<li>${rich(st)}</li>`).join('')}</ol>` : ''}
          ${e.answer ? `<div class="answer-box"><span class="final-answer">答案　${rich(e.answer)}</span></div>` : ''}
          ${e.explanation ? `<div class="note" style="margin-top:9px"><span class="lbl">为什么这样做 · 易错点</span>${rich(e.explanation)}</div>` : ''}
        </div></details>
      </div>`);
    });
  }

  if (ch.pitfalls?.length) {
    parts.push(`<div class="warn"><span class="lbl">考场避坑指南</span><ol style="margin:0;padding-left:20px">${ch.pitfalls.map((p) => `<li style="margin:3px 0">${rich(p)}</li>`).join('')}</ol></div>`);
  }

  if (ch.quiz?.length) {
    parts.push(H('自测小测'));
    ch.quiz.forEach((q, j) => {
      parts.push(`<div class="quiz">
        <span class="tag">自测 ${i + 1}.${j + 1}　先自己做，再看答案</span>
        <div>${rich(q.q)}</div>
        <details class="fold"><summary>对答案与解析</summary><div class="body" style="font-size:13.8px;line-height:1.85">${rich(q.a || '（略）')}</div></details>
      </div>`);
    });
  }

  const prev = i > 0 ? `<a href="#ch${i}" data-goto="ch${i}">← 第 ${i} 章</a>` : `<span></span>`;
  const next = i < total - 1 ? `<a href="#ch${i + 2}" data-goto="ch${i + 2}">第 ${i + 2} 章 →</a>` : `<a href="#sheet" data-goto="sheet">考前速查 →</a>`;
  parts.push(`<div class="chapter-nav">${prev}${next}</div></section>`);
  return parts.join('\n');
}

/* ---------------- 藏宝图 ---------------- */

function splitLabel(title, max = 8) {
  const chars = [...String(title || '')];
  if (chars.length <= max) return [chars.join('')];
  const mid = Math.ceil(chars.length / 2);
  if (chars.length <= max * 2) return [chars.slice(0, mid).join(''), chars.slice(mid).join('')];
  return [chars.slice(0, max).join(''), chars.slice(max, max * 2 - 1).join('') + '…'];
}

function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0]} ${p2[1]}`;
  }
  return d;
}

export function mapNodePoints(n) {
  const bottomCount = Math.max(2, Math.floor(n / 2));
  const topCount = n - bottomCount;
  const bottom = [];
  const top = [];
  for (let i = 0; i < bottomCount; i++) {
    const x = bottomCount === 1 ? 470 : 170 + i * (620 / Math.max(1, bottomCount - 1));
    bottom.push([Math.round(x), 452]);
  }
  for (let i = 0; i < topCount; i++) {
    const x = topCount === 1 ? 470 : 800 - i * (600 / Math.max(1, topCount - 1));
    top.push([Math.round(x), 246]);
  }
  return { bottom, top, all: [...bottom, ...top] };
}

function renderTreasureMap(note) {
  const chapters = note.chapters || [];
  const n = chapters.length;
  const { all, bottom, top } = mapNodePoints(n);
  const start = [70, 516];
  const treasure = [112, 142];
  const pathPts = [start, ...all, treasure];
  const route = smoothPath(pathPts);
  const courseName = cut(note.course, 13);
  const bottomCount = bottom.length;

  const nodes = chapters.map((ch, i) => {
    const [x, y] = all[i];
    const hot = (ch.importance || 4) >= 5;
    const lines = splitLabel(ch.title, 8);
    const labelY = y + 43;
    const isTop = i >= bottomCount;
    return `<g class="tm-node" data-goto="ch${i + 1}" tabindex="0" role="button" aria-label="第 ${i + 1} 章 ${esc(ch.title)}">
      <circle class="tm-halo" cx="${x}" cy="${y}" r="27" fill="${hot ? 'var(--blue)' : 'var(--gold)'}" opacity=".16"/>
      <circle cx="${x}" cy="${y}" r="${hot ? 20 : 17}" fill="${hot ? 'var(--blue)' : 'var(--cream)'}" stroke="${hot ? 'var(--ink)' : 'var(--blue)'}" stroke-width="${hot ? 2 : 1.6}"/>
      ${hot ? `<circle cx="${x}" cy="${y}" r="24" fill="none" stroke="var(--blue)" stroke-width="1" stroke-dasharray="2 3" opacity=".7"/>` : ''}
      <text x="${x}" y="${y + 5}" text-anchor="middle" font-family="Baskerville,Georgia,serif" font-size="${hot ? 16 : 15}" font-weight="700" fill="${hot ? 'var(--cream)' : 'var(--blue)'}">${i + 1}</text>
      <text class="tm-name" x="${x}" y="${labelY}" text-anchor="middle" font-family="Songti SC,STSong,serif" font-size="14" font-weight="700" fill="#3a2816">${esc(lines[0])}</text>
      ${lines[1] ? `<text class="tm-name" x="${x}" y="${labelY + 17}" text-anchor="middle" font-family="Songti SC,STSong,serif" font-size="13" font-weight="700" fill="#3a2816">${esc(lines[1])}</text>` : ''}
      <text x="${x}" y="${labelY + (lines[1] ? 32 : 15)}" text-anchor="middle" font-family="Songti SC,STSong,serif" font-size="10" fill="#8a5a34">${'★'.repeat(Math.max(1, Math.min(5, ch.importance || 4)))}${isTop ? '' : ''}</text>
    </g>`;
  }).join('\n');

  return `<div class="map-wrap">
    <div class="map-head">
      <div><div class="mh-title">《${esc(courseName)}》期末藏宝图</div><div class="mh-sub">TREASURE MAP OF ${esc(String(note.course || '').toUpperCase().slice(0, 24))}</div></div>
      <div class="mh-sub">点任意岛屿 → 直达对应章节</div>
    </div>
    <div class="map-scroll">
      <svg class="treasure-map" viewBox="0 0 1000 620" role="img" aria-label="课程期末藏宝图，共 ${n} 个章节岛屿">
        <defs>
          <radialGradient id="tmPaper" cx="32%" cy="24%" r="90%"><stop offset="0%" stop-color="#f4e7c8"/><stop offset="58%" stop-color="#e6d0a5"/><stop offset="100%" stop-color="#d3b582"/></radialGradient>
          <filter id="tmNoise"><feTurbulence type="fractalNoise" baseFrequency=".55" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .38 0 0 0 0 .26 0 0 0 0 .12 0 0 0 .2 0"/><feComposite operator="in" in2="SourceGraphic"/></filter>
          <filter id="tmSoft"><feGaussianBlur stdDeviation="2.2"/></filter>
        </defs>
        <rect x="4" y="4" width="992" height="612" rx="6" fill="url(#tmPaper)"/>
        <rect x="4" y="4" width="992" height="612" rx="6" fill="url(#tmPaper)" filter="url(#tmNoise)" opacity=".75"/>
        <rect x="16" y="16" width="968" height="588" rx="3" fill="none" stroke="#8f6a3a" stroke-width="1.4" stroke-dasharray="1 0" opacity=".55"/>
        <rect x="23" y="23" width="954" height="574" rx="2" fill="none" stroke="#8f6a3a" stroke-width=".8" opacity=".5"/>
        <!-- 手绘岛屿与等高线 -->
        <g fill="none" stroke="#8d6a3d" opacity=".42">
          <path d="M118 210c64-44 131-62 210-43 58 14 97 4 143 40 31 24 31 64 6 88-35 34-111 31-163 48-69 23-121 16-177-4-68-25-89-92-19-129Z" stroke-width="1.5" stroke-dasharray="7 4"/>
          <path d="M131 214c56-39 122-55 192-38 55 13 93 4 137 37 26 20 27 55 5 76-33 29-104 27-155 43-62 21-113 14-164-4-61-22-78-81-15-114Z" stroke-width="1" opacity=".65"/>
          <path d="M505 74c39-22 93-25 136-9 34 13 53 43 44 70-10 31-59 41-101 39-46-2-94-13-106-42-10-24 4-44 27-58Z" stroke-width="1.3" stroke-dasharray="5 4"/>
          <path d="M560 352c48-33 134-37 198-12 44 17 71 55 58 91-15 41-82 59-145 55-66-4-139-26-154-72-10-31 9-45 43-62Z" stroke-width="1.5" stroke-dasharray="6 4"/>
          <path d="M582 360c42-28 120-32 177-10 35 14 58 45 47 75-12 34-71 49-127 46-58-3-122-22-136-61-8-25 9-37 39-50Z" stroke-width="1" opacity=".6"/>
          <path d="M250 494c22-14 62-15 84 3 14 12 9 30-11 38-24 9-61 3-75-13-8-9-7-21 2-28Z" stroke-width="1.2"/>
          <path d="M655 150c20-13 55-13 72 4 13 13 5 32-16 36-24 5-57-2-66-17-5-9 0-18 10-23Z" stroke-width="1.2"/>
        </g>
        <!-- 小山脉与树丛 -->
        <g stroke="#7f5c33" stroke-width="1.5" fill="none" opacity=".55" stroke-linejoin="round" stroke-linecap="round">
          <path d="M82 328l16-24 12 16 10-16 18 25"/><path d="M96 318l6-8 5 7" opacity=".6"/>
          <path d="M820 428l15-24 12 17 10-17 17 25"/><path d="M834 419l5-8 5 7" opacity=".6"/>
          <path d="M722 96l13-20 10 14 9-14 15 21"/>
          <g opacity=".8"><path d="M506 480v-14m-6 6 6-12 6 12m-11 2 5-9 6 9" transform="translate(26 2)"/><path d="M506 480v-14m-6 6 6-12 6 12m-11 2 5-9 6 9" transform="translate(58 12) scale(.85)"/></g>
          <g opacity=".8"><path d="M292 104v-14m-6 6 6-12 6 12m-11 2 5-9 6 9"/><path d="M292 104v-14m-6 6 6-12 6 12m-11 2 5-9 6 9" transform="translate(27 9) scale(.82)"/></g>
        </g>
        <!-- 水波 -->
        <g fill="none" stroke="#7f6a4a" stroke-width="1" opacity=".28" stroke-linecap="round">
          <path d="M488 568c8-5 16-5 24 0s16 5 24 0 16-5 24 0"/><path d="M522 582c7-4 14-4 21 0s14 4 21 0"/>
          <path d="M44 92c7-4 14-4 21 0s14 4 21 0"/><path d="M58 104c6-3 12-3 18 0s12 3 18 0"/>
          <path d="M476 206c7-4 14-4 21 0s14 4 21 0"/>
        </g>
        <!-- 路线 -->
        <path d="${route}" fill="none" stroke="#f7e7c2" stroke-width="9" stroke-linecap="round" opacity=".6" filter="url(#tmSoft)"/>
        <path d="${route}" fill="none" stroke="#8f3b2a" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="10 8" opacity=".85"/>
        <!-- 起点 -->
        <g>
          <circle cx="70" cy="516" r="8" fill="var(--blue)"/>
          <circle cx="70" cy="516" r="13" fill="none" stroke="var(--blue)" stroke-width="1.2" stroke-dasharray="2 3"/>
          <text x="70" y="550" text-anchor="middle" font-family="Kaiti SC,STKaiti,serif" font-size="16" font-weight="700" fill="#4c3318">入 学</text>
          <text x="70" y="567" text-anchor="middle" font-family="Songti SC,serif" font-size="10" fill="#8a653a">从这里出发</text>
        </g>
        <!-- 宝藏 -->
        <g class="tm-node" data-goto="ch${n}" tabindex="0" role="button" aria-label="前往最后一章">
          <circle cx="112" cy="142" r="36" fill="var(--gold)" opacity=".15"/>
          <g transform="translate(92 117)">
            <path d="M4 26h32v16a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4Z" fill="#9c5a2c" stroke="#4b2a12" stroke-width="1.8"/>
            <path d="M4 26c0-11 6-17 16-17s16 6 16 17" fill="#b56d38" stroke="#4b2a12" stroke-width="1.8"/>
            <rect x="17" y="26" width="6" height="9" rx="1" fill="#e3b85c" stroke="#4b2a12" stroke-width="1.3"/>
            <path d="M1 26h38" stroke="#4b2a12" stroke-width="2"/>
          </g>
          <text x="112" y="177" text-anchor="middle" font-family="Kaiti SC,STKaiti,serif" font-size="16" font-weight="700" fill="#7a2f1f">期末通关</text>
          <text x="112" y="194" text-anchor="middle" font-family="Songti SC,serif" font-size="10" fill="#8a653a">宝藏就在最后一章</text>
        </g>
        <!-- 藏宝图标题卷轴 -->
        <g transform="translate(628 38)">
          <path d="M0 10h332v70H0Z" fill="#f2e3c0" stroke="#8f6a3a" stroke-width="1.5" opacity=".92"/>
          <path d="M0 10c-8 6-8 14 0 20M332 10c8 6 8 14 0 20M0 58c-8 6-8 14 0 22M332 58c8 6 8 14 0 22" fill="none" stroke="#8f6a3a" stroke-width="1.5"/>
          <path d="M8 19h316M8 71h316" stroke="#8f6a3a" stroke-width=".8" opacity=".6"/>
          <text x="166" y="49" text-anchor="middle" font-family="Kaiti SC,STKaiti,serif" font-size="25" font-weight="700" fill="#4a3118" letter-spacing="3">${esc(courseName)} · 藏宝图</text>
          <text x="166" y="66" text-anchor="middle" font-family="Songti SC,serif" font-size="10.5" fill="#886339" letter-spacing="1.5">循着墨迹，把重点一个个挖出来</text>
        </g>
        <!-- 罗盘 -->
        <g transform="translate(906 528)">
          <circle r="42" fill="none" stroke="#8a6638" stroke-width="1.3" opacity=".7"/><circle r="34" fill="none" stroke="#8a6638" stroke-width=".8" stroke-dasharray="2 3" opacity=".7"/>
          <path d="M0-34 7-7 34 0 7 7 0 34-7 7-34 0-7-7Z" fill="#f1dfb9" stroke="#7b5630" stroke-width="1.4"/>
          <path d="M0-34 7-7 0 0Z" fill="#9a4338"/><path d="M0 34-7 7 0 0Z" fill="#9a4338" opacity=".75"/>
          <path d="M-24-24 5-5M24 24-5 5M24-24-5-5M-24 24 5 5" stroke="#8a6638" stroke-width="1" opacity=".7"/>
          <text x="0" y="-47" text-anchor="middle" font-family="Baskerville,Georgia,serif" font-size="12" fill="#6b4824">N</text>
        </g>
        <text x="974" y="596" text-anchor="end" font-family="Songti SC,serif" font-size="10" fill="#8a6a42" opacity=".8">制图：熬期末粥魔法学院 · ${esc(themeById(note.themeId).name)}墨</text>
        ${nodes}
      </svg>
    </div>
    <div class="map-legend"><span><i></i>普通岛屿</span><span><i class="hot"></i>高频重点（重要度 ★★★★★）</span><span><i class="treasure"></i>期末通关</span><span>路线：入学 → 第 1 章 → … → 第 ${n} 章 → 通关</span></div>
  </div>`;
}

function renderMapIndex(note) {
  return `<div class="map-index">${(note.chapters || []).map((ch, i) => `<button class="mi-item" data-goto="ch${i + 1}">
    <span class="mi-num">${String(i + 1).padStart(2, '0')}</span>
    <span class="mi-main"><b>${esc(ch.title)}</b><small>${esc(ch.oneLine || ch.examNote || '点击直达本章')}</small></span>
    <span class="mi-stars" title="重要度">${'★'.repeat(ch.importance || 4)}</span>
  </button>`).join('')}</div>`;
}

/* ---------------- 冲刺表 ---------------- */

export function buildPlan(note, rt) {
  const days = Number(rt?.days) || 0;
  const hours = Number(rt?.hours) || 0;
  const total = days * 24 + hours;
  const chapters = note.chapters || [];
  const n = chapters.length;
  const rows = [];
  const chunk = (arr, k) => {
    const out = Array.from({ length: k }, () => []);
    arr.forEach((x, i) => out[Math.floor((i * k) / Math.max(1, arr.length))].push(x));
    return out.filter((a) => a.length);
  };
  const chLine = (ch, i) => `第 ${i + 1} 章「${ch.title}」：${ch.oneLine || ch.examNote || ''}`;
  const chTask = (ch, i) => {
    const key = (ch.keyPoints || []).slice(0, 2).join('；');
    const work = ch.formulas?.length ? `默写 ${ch.formulas.slice(0, 2).map((f) => f.name || '核心公式').join('、')}` : (ch.memorize?.length ? '背熟必背语段与运用' : '合上书复述重点');
    const q = `重做例题 ${i + 1}.1 与自测第 1 题`;
    return [`${chLine(ch, i)}`, `${work}；${q}`];
  };
  const allIdx = chapters.map((_, i) => i);

  if (days <= 1) {
    const blocks = total <= 2 ? 1 : total <= 6 ? 2 : total <= 12 ? 3 : 4;
    const groups = chunk(allIdx, blocks);
    const labels = blocks === 1 ? ['全力冲刺'] : blocks === 2 ? ['速通主线', '重点刷题'] : blocks === 3 ? ['速通主线', '攻克重点', '刷题补漏'] : ['速通主线', '攻克重点', '刷题补漏', '考前默写'];
    groups.forEach((grp, k) => {
      const from = Math.round((k * total) / blocks), to = Math.round(((k + 1) * total) / blocks);
      rows.push({
        day: `第 ${from}–${to} 小时`, phase: labels[k] || '冲刺',
        focus: grp.map((i) => chapters[i].title).join(' / '),
        tasks: grp.flatMap((i) => chTask(chapters[i], i)).concat(k === groups.length - 1 ? ['通读考前速查与易错清单，合上笔记默写一遍'] : []),
      });
    });
  } else if (days <= 10) {
    const studyDays = Math.max(1, days - 1);
    const groups = chunk(allIdx, studyDays);
    const byDay = new Map();
    groups.forEach((grp, k) => byDay.set(k + 1, grp));
    for (let d = 1; d <= days; d++) {
      if (d === days) {
        rows.push({ day: `第 ${d} 天`, phase: '模考冲刺', focus: '整套模拟 + 错题回炉', tasks: ['限时做一套历年卷或综合题，模拟考场节奏', '只回看错题对应的章节与例题，不再开新坑', '默写速查表与必背内容，23:00 前睡觉'] });
      } else if (byDay.has(d)) {
        const grp = byDay.get(d);
        rows.push({ day: `第 ${d} 天`, phase: d <= Math.ceil(studyDays / 2) ? '打地基' : '强化刷题', focus: grp.map((i) => chapters[i].title).join(' / '), tasks: grp.flatMap((i) => chTask(chapters[i], i)) });
      } else {
        rows.push({ day: `第 ${d} 天`, phase: '缓冲补漏', focus: '回看前一天的错题', tasks: ['重做前一天做错的题，并口述错因', '抽查 2 个必背概念/公式'] });
      }
    }
  } else {
    const study = days - 1;
    const d1 = Math.max(1, Math.round(study * 0.3)), d2 = Math.max(d1 + 1, Math.round(study * 0.62)), d3 = Math.max(d2 + 1, Math.round(study * 0.85));
    const stages = [
      { label: `第 1–${d1} 天`, phase: '打地基', from: 0, to: Math.max(1, Math.round(n * 0.35)), tip: '先吃透高重要度章节的概念与公式/必背语段，不急着刷难题' },
      { label: `第 ${d1 + 1}–${d2} 天`, phase: '强化刷题', from: Math.round(n * 0.35), to: Math.max(1, Math.round(n * 0.68)), tip: '每个章节的例题遮住答案重做，错题当天回看' },
      { label: `第 ${d2 + 1}–${d3} 天`, phase: '重点突破', from: Math.round(n * 0.68), to: Math.max(1, Math.round(n * 0.92)), tip: '主攻重要度 ★★★★★ 的章节和常考题型，整理自己的易错清单' },
      { label: `第 ${d3 + 1}–${days - 1} 天`, phase: '查漏补缺', from: Math.round(n * 0.92), to: n, tip: '回看所有错题与速查表，保证基础题不丢分' },
      { label: `第 ${days} 天`, phase: '模考冲刺', from: -1, to: -1, tip: '限时做一套历年卷，回看错题，早睡' },
    ];
    for (const st of stages) {
      const grp = st.from < 0 ? [] : allIdx.slice(st.from, Math.max(st.from + 1, st.to));
      const tasks = st.from < 0
        ? ['限时做一套历年卷或综合题，模拟考场节奏', '只回看错题对应的章节与例题，不再开新坑', '默写速查表与必背内容，23:00 前睡觉']
        : grp.flatMap((i) => chTask(chapters[i], i));
      rows.push({ day: st.label, phase: st.phase, focus: grp.length ? `${chapters[grp[0]].title} 等 ${grp.length} 章 · ${st.tip}` : st.tip, tasks });
    }
  }

  const effective = Math.max(1, Math.min(total, days > 0 ? days * 4 : Math.max(1, Math.round(total * 0.8))));
  const perDay = days > 0 ? Math.max(1, Math.round(effective / days)) : effective;
  const advice = days <= 1
    ? `只剩 ${formatReviewTime(rt)}：不要平均用力，先抓重要度 ★★★★★ 的章节、必会公式/必背语段和例题，冷门细节果断放弃。`
    : days <= 10
      ? `距考试 ${formatReviewTime(rt)}：建议每天安排约 ${perDay} 小时有效复习，前两天先补地基，中间刷例题，最后一天整套模拟。`
      : `距考试 ${formatReviewTime(rt)}：时间足够打持久战，建议每天 ${perDay} 小时左右，按四个阶段推进，每阶段结束做一次自测。`;
  return { rows, advice, effective, total, perDay };
}

/* ---------------- 完整阅读器 ---------------- */

export function renderNoteReader(note, opts = {}) {
  const theme = themeById(note.themeId);
  const chapters = note.chapters || [];
  const n = chapters.length;
  const exampleCount = chapters.reduce((s, c) => s + (c.examples?.length || 0), 0);
  const quizCount = chapters.reduce((s, c) => s + (c.quiz?.length || 0), 0);
  const plan = buildPlan(note, note.reviewTime);
  const standalone = !!opts.standalone;

  const side = `<aside class="note-side" id="noteSide">
    <div class="note-side-top">
      ${standalone ? '' : `<button class="ns-back" data-action="back-cabinet">← 药水柜</button>`}
      ${standalone ? '<span style="font-family:var(--mono);font-size:9px;letter-spacing:.14em;color:#B9A785">OFFLINE EDITION</span>' : ''}
      <div class="ns-tools">
        ${standalone ? '' : `<button class="ns-tool agent" data-action="open-agent" title="打开药水精灵">✦ 问精灵</button>`}
        ${standalone ? '' : `<button class="ns-tool" data-action="export-html" title="导出离线 HTML"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v3h16v-3"/></svg></button>`}
        <button class="ns-tool" data-action="print-note" title="打印 / 存为 PDF"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 9V4h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v6H7z"/></svg></button>
      </div>
    </div>
    <div class="note-side-brand">
      <h1>${esc(note.course)}</h1>
      <div class="sub">FINAL POTION · ${esc(theme.name)} · ${esc(subjectLabel(note.subjectType))}</div>
      <div class="exam">${esc(note.tagline || '')}<br>距考试 ${esc(formatReviewTime(note.reviewTime))} · ${n} 章 · ${exampleCount} 道例题</div>
    </div>
    <div class="note-side-sec">先看这里</div>
    <nav class="note-side-nav">
      <a href="#map" data-goto="map"><span class="num">00</span>藏宝图 · 概念地图</a>
      <a href="#plan" data-goto="plan"><span class="num">01</span>${esc(formatReviewTime(note.reviewTime))} 冲刺表</a>
    </nav>
    <div class="note-side-sec">章 节 索 引</div>
    <nav class="note-side-nav">
      ${chapters.map((ch, i) => `<a href="#ch${i + 1}" data-goto="ch${i + 1}"><span class="num">${pad2(i + 2)}</span>${esc(cut(ch.title, 14))}</a>`).join('')}
    </nav>
    <div class="note-side-sec">收 尾</div>
    <nav class="note-side-nav">
      <a href="#sheet" data-goto="sheet" class="extra"><span class="num">${pad2(n + 2)}</span>考前速查 · 易错清单</a>
      <a href="#sources" data-goto="sources" class="extra"><span class="num">${pad2(n + 3)}</span>材料与出处</a>
    </nav>
    <div class="note-side-foot">熬期末粥 · 魔法学院<br>MADE BY ${esc(theme.name)}墨 · ${esc((note.generatedAt || '').slice(0, 10))}</div>
  </aside>` + (standalone ? '' : `<div class="note-side-scrim" data-action="close-side"></div>`);

  const cover = `<header class="note-cover" id="top">
    <div class="nc-top">
      <div class="kicker">${esc(note.course)} · 期末复习药水 · ${esc(subjectLabel(note.subjectType))}</div>
      <div class="note-seal"><i></i>${esc(theme.name)}墨 · 配色可随时调整</div>
    </div>
    <h2>${esc(note.course)}<br><span class="light">期末复习笔记</span></h2>
    <p class="tagline">${rich(note.intro || note.tagline || '')}</p>
    <div class="meta">
      <div><b>${n}</b>章主干</div>
      <div><b>${chapters.reduce((s, c) => s + (c.concepts?.length || 0), 0)}</b>个必会概念</div>
      <div><b>${exampleCount}</b>道例题 + 详解</div>
      <div><b>${quizCount}</b>道自测</div>
      <div><b>${esc(formatReviewTime(note.reviewTime))}</b>复习周期</div>
      <div class="meta-btn"><button data-action="toggle-answers" id="toggleAns">展开全部答案</button></div>
    </div>
  </header>`;

  const mapSec = `<section class="note-chapter" id="map">
    <div class="note-ch-head"><span class="badge">00</span><h3>藏宝图 · 概念地图</h3><span class="heat">先花 5 分钟看清全貌</span></div>
    <div class="note"><span class="lbl">如何使用这张图</span>整门课被画成 ${n} 座岛屿，重要度越高、岛屿越醒目。<b>点击任意岛屿或下方目录即可跳到对应章节</b>；学完一章就回来看看它在整张地图上的位置。</div>
    ${renderTreasureMap(note)}
    ${renderMapIndex(note)}
  </section>`;

  const intel = note.examIntel?.length ? `<h4 class="sub">考试情报与命题判断</h4><div class="intel-grid">${note.examIntel.map((x) => `<div class="intel-item"><small>${esc(x.label)}</small><b>${rich(x.value)}</b></div>`).join('')}</div>` : '';
  const planSec = `<section class="note-chapter" id="plan">
    <div class="note-ch-head"><span class="badge">01</span><h3>${esc(formatReviewTime(note.reviewTime))} 冲刺表</h3><span class="heat">${esc(plan.advice.slice(0, 26))}…</span></div>
    <div class="review-timer">
      <div class="rt-num">${Number(note.reviewTime?.days) || 0}<small style="font-size:13px;font-style:normal"> 天 </small>${Number(note.reviewTime?.hours) || 0}<small style="font-size:13px;font-style:normal"> 小时</small></div>
      <div class="rt-copy"><b>这是熬制时定下的复习周期</b>${rich(plan.advice)}</div>
    </div>
    <table class="tb"><thead><tr><th class="c" style="width:15%">时间</th><th style="width:14%">阶段</th><th style="width:23%">主任务</th><th>具体动作（按顺序做）</th></tr></thead>
    <tbody>${plan.rows.map((r) => `<tr><td class="c hl">${esc(r.day)}</td><td><span class="plan-phase">${esc(r.phase)}</span></td><td>${rich(r.focus)}</td><td>${r.tasks.map((t, k) => `${k + 1}. ${rich(t)}`).join('<br>')}</td></tr>`).join('')}</tbody></table>
    <div class="tip"><span class="lbl">使用说明</span>这张表按你选定的复习周期与章节重要度自动排布。时间不够时，<b>优先完成高重要度章节的例题和必会内容</b>，再回补细节。</div>
    ${intel}
  </section>`;

  const chaptersHtml = chapters.map((ch, i) => renderChapter(ch, i, n, note)).join('\n');

  const quick = note.quickSheet?.length || note.pitfalls?.length ? `<section class="note-chapter" id="sheet">
    <div class="note-ch-head"><span class="badge">${pad2(n + 2)}</span><h3>考前速查 · 易错清单</h3><span class="heat">进考场前最后 10 分钟</span></div>
    ${note.quickSheet?.length ? `<table class="tb"><thead><tr><th style="width:26%">速查条目</th><th>内容</th></tr></thead><tbody>${note.quickSheet.map((q) => `<tr><td class="hl"><b>${rich(q.name)}</b></td><td>${rich(q.content)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${note.pitfalls?.length ? `<h4 class="sub">全课程高频易错清单</h4><div class="card"><ol style="margin:0;padding-left:22px;font-size:14.3px;line-height:1.9">${note.pitfalls.map((p) => `<li style="margin:4px 0">${rich(p)}</li>`).join('')}</ol></div>` : ''}
  </section>` : '';

  const matCount = (note.materials || []).length;
  const sourcesSec = `<section class="note-chapter" id="sources">
    <div class="note-ch-head"><span class="badge">${pad2(n + 3)}</span><h3>材料与出处</h3><span class="heat">这一瓶药水是怎么熬的</span></div>
    <div class="pills">
      <span class="pill b">${esc(theme.name)}墨</span><span class="pill">${matCount} 份本地材料</span>
      <span class="pill">${esc(themeById(note.themeId).name)} · 课程配色可调</span>
      <span class="pill">联网补充：${note.searchMode === 'off' ? '关闭' : note.sources?.length ? `${note.sources.length} 条线索` : '未检索到'}</span>
      <span class="pill">生成于 ${esc((note.generatedAt || '').slice(0, 16).replace('T', ' '))}</span>
    </div>
    ${note.materials?.length ? `<h4 class="sub">本地材料</h4><table class="tb"><thead><tr><th style="width:18%">材料类型</th><th>文件</th><th class="c" style="width:15%">提取字数</th></tr></thead><tbody>${note.materials.map((m) => `<tr><td>${esc({ textbook: '教材', notes: '笔记', courseware: '课件', exams: '题库与考卷' }[m.category] || '材料')}</td><td>${esc(m.name)}</td><td class="c">${Number(m.chars || 0).toLocaleString()}</td></tr>`).join('')}</tbody></table>` : '<p class="lead">这次没有本地材料，药水完全由模型依据学科知识熬成。</p>'}
    ${note.sources?.length ? `<h4 class="sub">联网检索到的公开线索</h4><div class="source-list">${note.sources.map((s) => `<a class="source-item" href="${esc(s.url || '#')}" target="_blank" rel="noopener noreferrer"><b>${esc(s.title || '网页')}</b><small>${esc(s.snippet || '')}</small><span class="su">${esc(s.url || '')}</span></a>`).join('')}</div><div class="warn"><span class="lbl">关于联网内容</span>以上网页只在熬制时作为补充线索，笔记正文经过模型重新组织，建议对照你的老师讲义与教材使用；链接来自公开搜索结果，打不开不影响离线阅读。</div>` : ''}
    <div class="note"><span class="lbl">免责声明</span>本笔记由大模型根据你提供的材料与公开资料生成，适合作为期末复习的“压缩地图”，不替代老师课堂强调与教材原文；如发现印刷/推导错误，请以教材为准。</div>
    <div class="foot"><span>${esc(note.course)} · 期末复习药水 · ${esc(theme.name)}墨</span><span>熬期末粥 · 魔法学院药水工坊</span></div>
  </section>`;

  return `<div class="note-app" id="noteApp" data-theme-id="${esc(note.themeId)}" data-potion-id="${esc(opts.potionId || '')}" data-standalone="${standalone ? '1' : '0'}" style="${noteThemeVars(note.themeId)}">
    ${standalone ? '' : '<button class="note-menu-btn" data-action="open-side" aria-label="打开目录">☰</button>'}
    ${side}
    <main class="note-main">
      ${cover}${mapSec}${planSec}${chaptersHtml}${quick}${sourcesSec}
    </main>
    <button class="totop" data-action="totop" aria-label="回到顶部">↑</button>
  </div>`;
}

/** 把笔记导出为完全独立的离线 HTML（内置 CSS 与交互脚本，无网络依赖）。 */
export function buildStandaloneHTML(note, cssText) {
  const app = renderNoteReader(note, { standalone: true });
  const title = `${note.course} · 期末复习药水`;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<style>
${cssText}
html{scroll-behavior:smooth}
body{margin:0;background:#F2E8D5}
.note-standalone .ns-back{display:none!important}
.note-side-scrim{display:none}
</style>
</head>
<body class="note-standalone">
${app}
<script>
(function(){
  var root=document.querySelector('.note-app');
  if(!root) return;
  var side=root.querySelector('.note-side');
  function go(id){
    var el=document.getElementById(id);
    if(el){ el.scrollIntoView({behavior:'smooth',block:'start'}); history.replaceState(null,'','#'+id); }
    side&&side.classList.remove('open');
  }
  root.addEventListener('click',function(e){
    var g=e.target.closest('[data-goto]');
    if(g){ e.preventDefault(); var id=g.getAttribute('data-goto'); if(id==='top'){window.scrollTo({top:0,behavior:'smooth'});} else go(id); return; }
    var a=e.target.closest('[data-action]');
    if(a){
      var act=a.getAttribute('data-action');
      if(act==='toggle-answers'){ var shown=a.getAttribute('data-shown')==='1'; a.setAttribute('data-shown',shown?'0':'1'); root.querySelectorAll('details.fold').forEach(function(d){d.open=!shown;}); a.textContent=shown?'展开全部答案':'收起全部答案'; }
      if(act==='open-side'){ side.classList.add('open'); }
      if(act==='close-side'){ side.classList.remove('open'); }
      if(act==='totop'){ window.scrollTo({top:0,behavior:'smooth'}); }
      if(act==='print-note'){ window.print(); }
    }
  });
  root.addEventListener('keydown',function(e){
    if((e.key==='Enter'||e.key===' ')&&e.target.closest('[data-goto]')){ e.preventDefault(); e.target.closest('[data-goto]').click(); }
  });
  window.addEventListener('beforeprint',function(){ root.querySelectorAll('details.fold').forEach(function(d){ if(!d.open){d.dataset.tmp='1';d.open=true;} }); });
  window.addEventListener('afterprint',function(){ root.querySelectorAll('details.fold[data-tmp]').forEach(function(d){ d.open=false; delete d.dataset.tmp; }); });
  var links=[].slice.call(root.querySelectorAll('.note-side-nav a'));
  var secs=links.map(function(a){ return document.getElementById(a.getAttribute('data-goto')); });
  var totop=root.querySelector('.totop');
  function onScroll(){
    var y=window.scrollY+150, idx=0;
    for(var i=0;i<secs.length;i++){ if(secs[i]&&secs[i].offsetTop<=y) idx=i; }
    links.forEach(function(a,i){ a.classList.toggle('active',i===idx); });
    totop&&totop.classList.toggle('show',window.scrollY>600);
  }
  window.addEventListener('scroll',onScroll,{passive:true}); onScroll();
})();
</script>
</body>
</html>`;
}

/** 打开笔记后绑定滚动高亮与目录抽屉；返回清理函数。 */
export function bindNoteReader(root, handlers = {}) {
  const app = root.querySelector('.note-app');
  if (!app) return () => {};
  const side = app.querySelector('.note-side');
  const links = [...app.querySelectorAll('.note-side-nav a')];
  const secs = links.map((a) => document.getElementById(a.getAttribute('data-goto')));
  const totop = app.querySelector('.totop');
  const scrollEl = root; // .notes-shell 是滚动容器
  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const base = scrollEl.getBoundingClientRect().top;
      const y = 150;
      let idx = 0;
      for (let i = 0; i < secs.length; i++) {
        if (secs[i] && secs[i].getBoundingClientRect().top - base <= y) idx = i;
      }
      links.forEach((a, i) => a.classList.toggle('active', i === idx));
      if (totop) totop.classList.toggle('show', scrollEl.scrollTop > 600);
    });
  };
  scrollEl.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const onClick = (e) => {
    const g = e.target.closest('[data-goto]');
    if (g && app.contains(g)) {
      e.preventDefault();
      const id = g.getAttribute('data-goto');
      go(id);
      return;
    }
    const a = e.target.closest('[data-action]');
    if (a && app.contains(a)) {
      const act = a.getAttribute('data-action');
      if (act === 'toggle-answers') {
        const shown = a.getAttribute('data-shown') === '1';
        a.setAttribute('data-shown', shown ? '0' : '1');
        app.querySelectorAll('details.fold').forEach((d) => { d.open = !shown; });
        a.textContent = shown ? '展开全部答案' : '收起全部答案';
      } else if (act === 'open-side') side?.classList.add('open');
      else if (act === 'close-side') side?.classList.remove('open');
      else if (act === 'totop') scrollEl.scrollTo({ top: 0, behavior: 'smooth' });
      else if (act === 'print-note') window.print();
      else if (act === 'back-cabinet') handlers.onBack?.();
      else if (act === 'open-agent') handlers.onAgent?.();
      else if (act === 'export-html') handlers.onExport?.();
    }
  };
  const onKey = (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-goto]') && app.contains(e.target)) {
      e.preventDefault();
      e.target.closest('[data-goto]').click();
    }
  };
  const go = (id) => {
    if (id === 'top') { scrollEl.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const el = document.getElementById(id);
    if (!el) return;
    const top = el.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop - 14;
    scrollEl.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    side?.classList.remove('open');
    history.replaceState(null, '', `#${id}`);
  };
  app.addEventListener('click', onClick);
  app.addEventListener('keydown', onKey);
  return () => {
    scrollEl.removeEventListener('scroll', onScroll);
    app.removeEventListener('click', onClick);
    app.removeEventListener('keydown', onKey);
  };
}

