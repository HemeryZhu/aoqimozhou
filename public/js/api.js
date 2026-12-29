// 前端与本地服务通信：文件解析、模型调用、联网检索、JSON 容错重试。
import { parseJsonLoose } from './prompts.js';

export async function apiPost(path, body, { signal, timeoutMs = 0 } = {}) {
  let timer = null;
  let ctrl = null;
  let sig = signal;
  if (timeoutMs > 0 && !signal) {
    ctrl = new AbortController();
    timer = setTimeout(() => ctrl.abort(), timeoutMs);
    sig = ctrl.signal;
  }
  try {
    let res;
    try {
      res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: sig,
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error('连不上本地魔法工坊服务，请确认终端里的 npm start 仍在运行');
    }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = null; }
    if (!res.ok) throw new Error(data?.error || text.slice(0, 300) || `请求失败（${res.status}）`);
    return data;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function parseFileOnServer({ name, mime, dataBase64, signal }) {
  return apiPost('/api/parse', { name, mime, dataBase64 }, { signal });
}

export function searchWeb({ query, settings, maxResults = 5, signal }) {
  return apiPost('/api/search', {
    query,
    provider: settings.searchProvider || 'auto',
    tavilyKey: settings.tavilyKey || '',
    maxResults,
    demo: /^sk-demo/i.test(String(settings.apiKey || '')),
  }, { signal, timeoutMs: 45000 });
}

export function callModel(settings, messages, opts = {}) {
  const config = {
    protocol: settings.protocol || 'openai',
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
  };
  return apiPost('/api/llm', {
    config,
    messages,
    maxTokens: opts.maxTokens || Number(settings.maxTokens) || 6000,
    temperature: opts.temperature ?? Number(settings.temperature) ?? 0.45,
    responseFormat: opts.responseFormat,
    timeoutMs: opts.timeoutMs || 260000,
  }, { signal: opts.signal });
}

/** 请求并解析 JSON；不合格时自动收紧提示重试一次。 */
export async function callModelJson(settings, messages, opts = {}) {
  const reqOpts = { ...opts };
  let res;
  try {
    res = await callModel(settings, messages, { ...reqOpts, responseFormat: 'json' });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    if (/response_format|json_object|response format|unsupported.*json/i.test(e.message || '')) {
      res = await callModel(settings, messages, reqOpts);
    } else {
      throw e;
    }
  }
  try {
    return parseJsonLoose(res.text);
  } catch (firstErr) {
    const compact = String(res.text || '').slice(0, 1200);
    const retryMessages = [
      ...messages,
      ...(compact ? [{ role: 'assistant', content: compact }] : []),
      { role: 'user', content: '上一次输出不是一个完整合法的 JSON（可能被截断、夹带说明文字，或字符串里有未转义引号）。请重新输出：只输出一个更紧凑、完整、合法的 JSON 对象，不要代码围栏、不要任何解释。' },
    ];
    const res2 = await callModel(settings, retryMessages, { ...reqOpts, temperature: 0.2, maxTokens: Math.min(Math.max(reqOpts.maxTokens || 6000, 6000), 8000) });
    return parseJsonLoose(res2.text);
  }
}

export async function testModelConnection(settings) {
  const res = await callModel(settings, [
    { role: 'system', content: '你是一个连接测试助手，只按用户要求极简回复。' },
    { role: 'user', content: '请只回复四个字：魔法源已接通' },
  ], { maxTokens: 24, temperature: 0, timeoutMs: 40000 });
  return res.text || '';
}
