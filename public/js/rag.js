// 本地知识库：切块、BM25 检索、为 Agent 组装上下文。
// 不上传向量库；所有检索都在浏览器里完成，离线也能定位相关段落。

const STOP = new Set(['的', '了', '和', '与', '及', '在', '是', '为', '对', '中', '把', '被', '就', '也', '都', '而', '及其', '以及', '一个', '一种', '这个', '那个', '什么', '怎么', '如何', '哪些', '可以', '需要', '进行', '通过', '我们', '你们', '他们', 'the', 'a', 'an', 'of', 'to', 'and', 'or', 'in', 'on', 'is', 'are', 'be', 'for', 'with', 'as', 'by', 'it', 'that', 'this']);

/** 中英文混合分词：中文取二元组（并补单字），英文/数字取词。 */
export function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const out = [];
  const segments = s.match(/[\u4e00-\u9fff]+|[a-z0-9_]+/g) || [];
  for (const seg of segments) {
    if (/^[\u4e00-\u9fff]+$/.test(seg)) {
      if (seg.length === 1) { if (!STOP.has(seg)) out.push(seg); continue; }
      for (let i = 0; i < seg.length - 1; i++) {
        const bg = seg.slice(i, i + 2);
        if (!STOP.has(bg)) out.push(bg);
      }
      // 对较长查询也补充单字，提升短词召回
      if (seg.length <= 4) for (const ch of seg) if (!STOP.has(ch)) out.push(ch);
    } else {
      if (!STOP.has(seg) && seg.length > 1) out.push(seg);
      if (/^[a-z]+$/.test(seg) && seg.length > 3) out.push(seg.slice(0, 4));
    }
  }
  return out;
}

export function chunkText(text, meta = {}, size = 1100, overlap = 130) {
  const clean = String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  const chunks = [];
  let start = 0;
  let idx = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + size);
    if (end < clean.length) {
      const window = clean.slice(Math.max(start + 400, end - 220), end);
      const breakAt = Math.max(window.lastIndexOf('\n'), window.lastIndexOf('。'), window.lastIndexOf('；'));
      if (breakAt > 0) end = Math.max(start + 400, end - 220) + breakAt + 1;
    }
    const piece = clean.slice(start, end).trim();
    if (piece.length > 30) {
      chunks.push({
        id: `${meta.category || 'm'}-${meta.fileIndex ?? 0}-${idx}`,
        text: piece,
        source: meta.source || '材料',
        category: meta.category || 'material',
        page: meta.pages ? Math.max(1, Math.ceil(((start / Math.max(clean.length, 1)) * meta.pages))) : null,
      });
      idx++;
    }
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

export class RagIndex {
  constructor(chunks) {
    this.chunks = chunks || [];
    this.inverted = new Map();
    this.lengths = new Array(this.chunks.length);
    let total = 0;
    this.chunks.forEach((c, i) => {
      const toks = tokenize(`${c.title ? c.title + ' ' : ''}${c.text}`);
      this.lengths[i] = toks.length;
      total += toks.length;
      const tf = new Map();
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      for (const [t, n] of tf) {
        let arr = this.inverted.get(t);
        if (!arr) { arr = []; this.inverted.set(t, arr); }
        arr.push([i, n]);
      }
    });
    this.avgdl = total / Math.max(1, this.chunks.length);
  }

  search(query, topK = 8) {
    const terms = [...new Set(tokenize(query))];
    if (!terms.length || !this.chunks.length) return [];
    const N = this.chunks.length;
    const scores = new Map();
    const k1 = 1.4, b = 0.72;
    for (const t of terms) {
      const postings = this.inverted.get(t);
      if (!postings) continue;
      const idf = Math.log(1 + (N - postings.length + 0.5) / (postings.length + 0.5));
      const weight = t.length >= 2 ? 1 : 0.28;
      for (const [doc, tf] of postings) {
        const dl = this.lengths[doc] || 1;
        const s = idf * weight * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / this.avgdl)));
        scores.set(doc, (scores.get(doc) || 0) + s);
      }
    }
    // 标题命中的额外加权
    return [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, topK)
      .map(([i, score]) => ({ ...this.chunks[i], score: Math.round(score * 100) / 100 }));
  }
}

const indexCache = new WeakMap();
export function getIndex(chunks) {
  if (!chunks || !chunks.length) return new RagIndex([]);
  let idx = indexCache.get(chunks);
  if (!idx) { idx = new RagIndex(chunks); indexCache.set(chunks, idx); }
  return idx;
}

/** 把材料按相关度拼成 LLM 上下文，带来源标注。 */
export function buildMaterialContext(chunks, query, maxChars = 15000) {
  const picked = [];
  const seen = new Set();
  const add = (c) => {
    if (!c || seen.has(c.id)) return;
    seen.add(c.id);
    picked.push(c);
  };
  for (const c of getIndex(chunks).search(query, 14)) add(c);
  // 如果相关片段太少，按类别均匀补一些，保证模型看得到材料原貌
  const byCat = new Map();
  for (const c of chunks) {
    if (!byCat.has(c.category)) byCat.set(c.category, []);
    byCat.get(c.category).push(c);
  }
  let round = 0;
  while (picked.reduce((n, c) => n + c.text.length + 40, 0) < maxChars * 0.82 && round < 6) {
    let added = false;
    for (const list of byCat.values()) {
      const c = list[Math.min(list.length - 1, round * 2)];
      if (c && !seen.has(c.id)) { add(c); added = true; }
    }
    round++;
    if (!added) break;
  }
  const out = [];
  let total = 0;
  for (const c of picked) {
    const head = `〔${categoryLabel(c.category)}｜${c.source}${c.page ? `｜约第${c.page}页` : ''}〕\n`;
    const block = head + c.text;
    if (total + block.length > maxChars) {
      const remain = maxChars - total - head.length;
      if (remain > 260) out.push(head + c.text.slice(0, remain) + '……');
      break;
    }
    out.push(block);
    total += block.length + 2;
  }
  return out.join('\n\n');
}

export function categoryLabel(cat) {
  return { textbook: '教材', notes: '笔记', courseware: '课件', exams: '题库与考卷', material: '材料' }[cat] || '材料';
}

/** 把生成的复习笔记拆成适合 Agent 检索的知识片段。 */
export function buildPotionChunks(note) {
  const chunks = [];
  const push = (chapterIdx, chapterTitle, title, text) => {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (t.length < 6) return;
    chunks.push({
      id: `kb-${chunks.length}`,
      chapter: chapterIdx + 1,
      chapterTitle,
      title,
      source: `第 ${chapterIdx + 1} 章 · ${chapterTitle}`,
      text: t.slice(0, 2400),
    });
  };
  (note.chapters || []).forEach((ch, i) => {
    push(i, ch.title, '章节总览', `${ch.oneLine || ''} 考情：${ch.examNote || ''} 重点：${(ch.keyPoints || []).join('；')}`);
    (ch.concepts || []).forEach((c) => push(i, ch.title, `概念：${c.term}`, `${c.term}：${c.definition}`));
    (ch.formulas || []).forEach((f) => {
      const lines = (f.lines || []).map((l) => typeof l === 'string' ? l : `${l.expr || ''} ${l.note ? '（' + l.note + '）' : ''}`).join('；');
      push(i, ch.title, `公式：${f.name || f.formula}`, `${f.name || '公式'}：${f.formula}。${lines ? '变形/要点：' + lines + '。' : ''}${f.note ? '用法：' + f.note : ''}`);
    });
    if (ch.analogy) push(i, ch.title, '生活化解释', ch.analogy);
    (ch.sections || []).forEach((s) => push(i, ch.title, s.heading || '知识点', `${s.body || ''} ${(s.bullets || []).join('；')}`));
    (ch.memorize || []).forEach((m) => push(i, ch.title, '必背内容', `${m.text} 运用：${m.usage || ''} 记忆锚点：${m.tip || ''}`));
    (ch.examples || []).forEach((e) => push(i, ch.title, `例题：${e.title || ''}`, `题目：${e.question || ''} 步骤：${(e.steps || []).join(' → ')} 答案：${e.answer || ''} 解析与易错：${e.explanation || ''}`));
    if ((ch.pitfalls || []).length) push(i, ch.title, '易错清单', ch.pitfalls.join('；'));
    (ch.quiz || []).forEach((q) => push(i, ch.title, '自测题', `题目：${q.q} 答案与解析：${q.a}`));
  });
  (note.quickSheet || []).forEach((q) => push(-1, '考前速查', q.name || '速查', `${q.name || ''}：${q.content || ''}`));
  if ((note.pitfalls || []).length) push(-1, '考前速查', '总易错清单', note.pitfalls.join('；'));
  if ((note.examIntel || []).length) push(-1, '考情', '考试情报', note.examIntel.map((x) => `${x.label}：${x.value}`).join('；'));
  return chunks;
}

/** 为 Agent 检索最相关的知识片段（附带相邻片段，避免上下文断裂）。 */
export function retrievePotionContext(potion, query, topK = 6) {
  const chunks = potion.chunks || [];
  if (!chunks.length) return [];
  const idx = getIndex(chunks);
  const hits = idx.search(query, topK);
  const map = new Map(chunks.map((c, i) => [c.id, i]));
  const picked = [];
  const used = new Set();
  const add = (c) => { if (c && !used.has(c.id)) { used.add(c.id); picked.push(c); } };
  for (const h of hits.slice(0, Math.max(3, topK - 1))) {
    add(h);
    const pos = map.get(h.id);
    // 如果相邻片段同章节，补上一条以保持语义完整
    if (picked.length < topK + 1 && pos > 0 && chunks[pos - 1].chapter === h.chapter && !used.has(chunks[pos - 1].id)) add(chunks[pos - 1]);
  }
  return picked.slice(0, topK + 1);
}
