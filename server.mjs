import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import pdfParse from 'pdf-parse';
import { isDemoKey, demoLlm, demoSearch } from './demo-data.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 4173);
const MAX_BODY = 90 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('文件太大（上限约 60MB），请拆分后再上传'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error('请求数据格式有误');
  }
}

/* ---------------- 文本清洗与文件解析 ---------------- */

function decodeText(buffer) {
  const utf8 = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const bad = (utf8.match(/\uFFFD/g) || []).length;
  if (bad > Math.max(3, utf8.length * 0.01)) {
    try {
      return new TextDecoder('gb18030').decode(buffer);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
}

function htmlToText(html) {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  let s = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|br|title|blockquote)>/gi, '\n')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)>/gi, '  ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s)
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
  return { text: s, title: decodeEntities(title).trim() };
}

function xmlText(xml) {
  const parts = [];
  const re = /<a:t[^>]*>([\s\S]*?)<\/a:t>/g;
  let m;
  while ((m = re.exec(xml))) parts.push(decodeEntities(m[1]));
  return parts.join(' ').trim();
}

async function parsePptx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const slides = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/slide(\d+)/)[1]) - Number(b.match(/slide(\d+)/)[1]));
  const notes = Object.keys(zip.files)
    .filter((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/notesSlide(\d+)/)[1]) - Number(b.match(/notesSlide(\d+)/)[1]));
  const out = [];
  for (let i = 0; i < slides.length; i++) {
    const xml = await zip.file(slides[i]).async('string');
    const text = xmlText(xml).replace(/\s+/g, ' ').trim();
    if (text) out.push(`【第 ${i + 1} 页】\n${text}`);
  }
  if (!out.length && notes.length) {
    for (let i = 0; i < notes.length; i++) {
      const text = xmlText(await zip.file(notes[i]).async('string'));
      if (text) out.push(`【备注 ${i + 1}】\n${text}`);
    }
  }
  return out.join('\n\n');
}

async function parseXlsx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  let shared = [];
  const sharedFile = zip.file('xl/sharedStrings.xml');
  if (sharedFile) {
    const xml = await sharedFile.async('string');
    shared = [...xml.matchAll(/<si[^>]*>([\s\S]*?)<\/si>/g)].map((m) =>
      [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => decodeEntities(x[1])).join('')
    );
  }
  const sheets = Object.keys(zip.files)
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/sheet(\d+)/)[1]) - Number(b.match(/sheet(\d+)/)[1]));
  const out = [];
  for (let i = 0; i < sheets.length; i++) {
    const xml = await zip.file(sheets[i]).async('string');
    const rows = [];
    for (const rowM of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const cM of rowM[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>|<c([^>]*)\/>/g)) {
        if (cM[3] !== undefined) { cells.push(''); continue; }
        const attrs = cM[1] || '';
        const inner = cM[2] || '';
        const vm = inner.match(/<v>([\s\S]*?)<\/v>/);
        const tm = inner.match(/<t[^>]*>([\s\S]*?)<\/t>/);
        let val = '';
        if (/t="s"/.test(attrs) && vm) val = shared[Number(vm[1])] ?? '';
        else if (tm) val = decodeEntities(tm[1]);
        else if (vm) val = decodeEntities(vm[1]);
        cells.push(val.trim());
      }
      if (cells.some(Boolean)) rows.push(cells.join('\t'));
    }
    if (rows.length) out.push(`【工作表 ${i + 1}】\n${rows.join('\n')}`);
  }
  return out.join('\n\n');
}

async function parseFile(name, mime, buffer) {
  const ext = path.extname(name).toLowerCase();
  const base = path.basename(name);
  if (ext === '.pdf' || mime === 'application/pdf') {
    const data = await pdfParse(buffer, { max: 400 });
    return { text: data.text || '', meta: { pages: data.numpages || 0, kind: 'PDF' } };
  }
  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    return { text: result.value || '', meta: { kind: 'Word' } };
  }
  if (ext === '.pptx') {
    return { text: await parsePptx(buffer), meta: { kind: 'PPT' } };
  }
  if (ext === '.xlsx') {
    return { text: await parseXlsx(buffer), meta: { kind: 'Excel' } };
  }
  if (ext === '.html' || ext === '.htm' || mime === 'text/html') {
    const { text, title } = htmlToText(decodeText(buffer));
    return { text, meta: { kind: '网页/HTML 课件', title } };
  }
  if (['.txt', '.md', '.markdown', '.csv', '.json', '.tex', '.rst', '.log', '.xml'].includes(ext) || (mime || '').startsWith('text/')) {
    let text = decodeText(buffer);
    if (ext === '.json') {
      try {
        const obj = JSON.parse(text);
        text = JSON.stringify(obj, null, 1).replace(/[{}"[\],]/g, ' ').replace(/\s{2,}/g, '\n');
      } catch { /* 保留原文 */ }
    }
    return { text, meta: { kind: ext === '.md' || ext === '.markdown' ? 'Markdown 笔记' : '文本' } };
  }
  if (ext === '.rtf') {
    let s = decodeText(buffer).replace(/\\par[d]?/g, '\n').replace(/\{\\[^{}]*\}/g, ' ').replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '');
    return { text: s, meta: { kind: 'RTF' } };
  }
  if (['.doc', '.ppt', '.pages', '.key', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    throw new Error(`暂不支持直接读取 ${ext} 文件，请另存为 PDF / DOCX / PPTX 或粘贴文字`);
  }
  const fallback = decodeText(buffer);
  if (fallback.includes('\uFFFD') || fallback.replace(/[^\x20-\x7E\u4e00-\u9fff\s]/g, '').length < 20) {
    throw new Error(`无法识别 ${base} 的内容，请转成 PDF / DOCX / TXT 后重试`);
  }
  return { text: fallback, meta: { kind: '文本' } };
}

/* ---------------- 大模型代理 ---------------- */

function normalizeChatUrl(baseUrl) {
  let u = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(u)) throw new Error('Base URL 需要以 http:// 或 https:// 开头');
  if (/\/chat\/completions$/i.test(u)) return u;
  if (/\/v\d+$/i.test(u)) return `${u}/chat/completions`;
  return `${u}/chat/completions`;
}

async function callLlm(payload) {
  const cfg = payload.config || {};
  const protocol = cfg.protocol || 'openai';
  const baseUrl = String(cfg.baseUrl || '').trim();
  const apiKey = String(cfg.apiKey || '').trim();
  const model = String(cfg.model || '').trim();
  if (isDemoKey(apiKey)) return demoLlm(payload);
  if (!baseUrl) throw new Error('还没有填写 API Base URL');
  if (!model) throw new Error('还没有填写模型名称');
  if (!apiKey && !/localhost|127\.0\.0\.1|0\.0\.0\.0/.test(baseUrl)) throw new Error('还没有填写 API Key');

  const timeoutMs = Math.min(Number(payload.timeoutMs) || 240000, 420000);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);

  try {
    if (protocol === 'anthropic') {
      let u = baseUrl.replace(/\/+$/, '');
      if (!/\/messages$/i.test(u)) u = /\/v\d+$/i.test(u) ? `${u}/messages` : `${u}/v1/messages`;
      const system = (payload.messages || []).filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const messages = (payload.messages || []).filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }));
      const r = await fetch(u, {
        method: 'POST',
        signal: ac.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({ model, system, messages, max_tokens: Number(payload.maxTokens) || 4096, temperature: payload.temperature ?? 0.4 }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error?.message || `API 返回 ${r.status}`);
      const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      return { text, usage: data.usage || null, raw: payload.debug ? data : undefined };
    }

    const u = normalizeChatUrl(baseUrl);
    const body = {
      model,
      messages: payload.messages || [],
      temperature: payload.temperature ?? 0.4,
      stream: false,
    };
    if (payload.maxTokens) body.max_tokens = Number(payload.maxTokens);
    if (payload.responseFormat === 'json') body.response_format = { type: 'json_object' };
    if (payload.extraBody && typeof payload.extraBody === 'object') Object.assign(body, payload.extraBody);
    if (cfg.extraBody && typeof cfg.extraBody === 'object') Object.assign(body, cfg.extraBody);

    const r = await fetch(u, {
      method: 'POST',
      signal: ac.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
    });
    const rawText = await r.text();
    let data;
    try { data = JSON.parse(rawText); } catch { data = null; }
    if (!r.ok) {
      const msg = data?.error?.message || data?.message || rawText.slice(0, 400) || `HTTP ${r.status}`;
      throw new Error(`模型接口报错（${r.status}）：${msg}`);
    }
    const choice = data?.choices?.[0];
    const text = choice?.message?.content ?? choice?.text ?? '';
    if (Array.isArray(text)) {
      return { text: text.map((x) => (typeof x === 'string' ? x : x.text || '')).join(''), usage: data?.usage || null };
    }
    return { text: String(text || ''), usage: data?.usage || null, finishReason: choice?.finish_reason || '' };
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`模型接口超时（${Math.round(timeoutMs / 1000)} 秒），请检查网络或换用更快的模型`);
    if (err.cause?.code === 'ENOTFOUND' || err.cause?.code === 'ECONNREFUSED') throw new Error(`无法连接模型接口：${err.cause.code}，请检查 Base URL 或网络`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- 联网检索 ---------------- */

function cleanBingUrl(href) {
  if (!href) return '';
  const h = decodeEntities(href);
  try {
    const u = new URL(h, 'https://www.bing.com');
    const enc = u.searchParams.get('u');
    if (enc && enc.startsWith('a1')) {
      const b64 = enc.slice(2).replace(/-/g, '+').replace(/_/g, '/');
      const dec = Buffer.from(b64, 'base64').toString('utf8');
      if (/^https?:\/\//.test(dec)) return dec;
    }
    return u.href;
  } catch {
    return h;
  }
}

function stripTags(s) {
  return decodeEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

async function bingSearch(query, maxResults = 5) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-Hans&count=${Math.max(maxResults + 2, 8)}`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);
  try {
    const r = await fetch(url, {
      signal: ac.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
    });
    if (!r.ok) throw new Error(`Bing ${r.status}`);
    const html = await r.text();
    const blocks = html.split(/<li class="b_algo"/).slice(1);
    const results = [];
    for (const block of blocks) {
      const h2 = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!h2) continue;
      const link = cleanBingUrl(h2[1]);
      const title = stripTags(h2[2]);
      let snippet = '';
      const cap = block.match(/<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i)
        || block.match(/<div class="b_caption"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i)
        || block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      if (cap) snippet = stripTags(cap[1]);
      if (!title || !link) continue;
      if (/^https?:\/\/(www\.)?bing\.com/i.test(link)) continue;
      results.push({ title, url: link, snippet: snippet.slice(0, 360) });
      if (results.length >= maxResults) break;
    }
    return results;
  } finally {
    clearTimeout(timer);
  }
}

async function tavilySearch(query, key, maxResults = 5) {
  const r = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: key, query, max_results: maxResults, search_depth: 'basic', include_answer: false }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.detail?.error || data?.detail || `Tavily ${r.status}`);
  return (data.results || []).map((x) => ({ title: x.title || '', url: x.url || '', snippet: String(x.content || '').slice(0, 420) }));
}

async function webSearch(payload) {
  const query = String(payload.query || '').trim();
  if (!query) throw new Error('检索词为空');
  const provider = payload.provider || 'auto';
  const max = Math.min(Number(payload.maxResults) || 5, 8);
  if (provider === 'off') return { results: [], provider: 'off', note: '联网补充已关闭' };
  const errors = [];
  if ((provider === 'tavily' || (provider === 'auto' && payload.tavilyKey)) && payload.tavilyKey) {
    try {
      return { results: await tavilySearch(query, payload.tavilyKey, max), provider: 'tavily' };
    } catch (e) {
      errors.push(`Tavily：${e.message}`);
      if (provider === 'tavily') throw new Error(errors[0]);
    }
  }
  try {
    return { results: await bingSearch(query, max), provider: 'bing', note: errors.join('；') || undefined };
  } catch (e) {
    throw new Error(`联网检索失败：${errors.concat(e.message).join('；')}`);
  }
}

/* ---------------- HTTP 服务 ---------------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, name: '熬期末粥', time: new Date().toISOString() });
    }
    if (req.method === 'POST' && url.pathname === '/api/parse') {
      const body = await readJson(req);
      if (!body.name || !body.dataBase64) return sendJson(res, 400, { error: '缺少文件内容' });
      const buffer = Buffer.from(body.dataBase64, 'base64');
      const out = await parseFile(body.name, body.mime || '', buffer);
      let text = String(out.text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
      const originalLength = text.length;
      let truncated = false;
      if (text.length > 260000) {
        text = text.slice(0, 130000) + '\n\n……（中间部分因篇幅省略）……\n\n' + text.slice(-130000);
        truncated = true;
      }
      if (text.replace(/\s/g, '').length < 8) return sendJson(res, 422, { error: '没有从文件中读到有效文字（可能是扫描版图片或空白文件）' });
      return sendJson(res, 200, { ...out, text, originalLength, truncated, bytes: buffer.length });
    }
    if (req.method === 'POST' && url.pathname === '/api/llm') {
      const body = await readJson(req);
      const out = await callLlm(body);
      return sendJson(res, 200, out);
    }
    if (req.method === 'POST' && url.pathname === '/api/search') {
      const body = await readJson(req);
      const out = body.demo ? await demoSearch(body) : await webSearch(body);
      return sendJson(res, 200, out);
    }

    // 静态文件
    if (req.method === 'GET' || req.method === 'HEAD') {
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/') rel = '/index.html';
      const filePath = path.normalize(path.join(PUBLIC, rel));
      if (!filePath.startsWith(PUBLIC + path.sep) && filePath !== path.join(PUBLIC, 'index.html')) {
        res.writeHead(403); return res.end('Forbidden');
      }
      try {
        const stat = await fs.stat(filePath);
        if (stat.isDirectory()) throw new Error('dir');
        const data = await fs.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME[ext] || 'application/octet-stream',
          'Content-Length': data.length,
          'Cache-Control': 'no-cache',
        });
        if (req.method === 'HEAD') return res.end();
        return res.end(data);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('404 · 这条路没有通向魔法教室');
      }
    }
    sendJson(res, 404, { error: '接口不存在' });
  } catch (err) {
    const status = /请求|缺少/.test(err.message || '') ? 400 : 500;
    sendJson(res, status, { error: err.message || '服务器开小差了' });
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n端口 ${PORT} 已被占用。可能魔法工坊已经在运行，直接打开 http://localhost:${PORT} 即可；或执行 PORT=4180 npm start。\n`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('\n  ✦ 熬期末粥 · 魔法工坊已开炉');
  console.log(`  ✦ 在浏览器打开： http://localhost:${PORT}\n`);
});
