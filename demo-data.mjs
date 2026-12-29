// 演示魔法源：API Key 以 sk-demo 开头时，本机服务返回内置的概率论示例数据。
// 不联网、不调用任何外部模型，方便下载者开箱体验完整流程与录制演示视频。
import { OUTLINE } from './demo-outline.mjs';
import { CH1 } from './demo-ch1.mjs';
import { CH2 } from './demo-ch2.mjs';
import { CH3 } from './demo-ch3.mjs';
import { CH4 } from './demo-ch4.mjs';
import { CH5 } from './demo-ch5.mjs';
import { CH6 } from './demo-ch6.mjs';

const CHAPTERS = [CH1, CH2, CH3, CH4, CH5, CH6];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usage = (completion) => ({ prompt_tokens: 900, completion_tokens: completion, total_tokens: 900 + completion });

export function isDemoKey(key) {
  return /^sk-demo/i.test(String(key || '').trim());
}

function messageText(messages) {
  return (Array.isArray(messages) ? messages : []).map((m) => String(m?.content ?? '')).join('\n');
}

function lastUser(messages) {
  const list = Array.isArray(messages) ? messages.filter((m) => m && m.role === 'user') : [];
  return String(list.length ? list[list.length - 1].content ?? '' : '');
}

function findChapter(title) {
  const t = String(title || '').trim();
  if (!t) return null;
  return CHAPTERS.find((c) => c.title === t)
    || CHAPTERS.find((c) => t.includes(c.title) || c.title.includes(t))
    || null;
}

function agentAnswer(question) {
  const q = String(question || '');
  if (/贝叶斯|全概率/.test(q)) {
    return '可以用“先顺走、再倒推”来记。\n\n① 全概率公式是顺推：结果 B 可能由几条路径 A1、A2、A3 产生，就把每条路径的概率 P(Ai)·P(B|Ai) 加起来，得到 P(B)。\n② 贝叶斯公式是倒推：已经知道 B 发生了，想知道它来自哪条路径，就用“这条路径的概率 ÷ 所有路径总概率”。分子就是全概率里对应的那一项。\n\n生活例子：发烧可能由感冒、流感、其他原因引起。全概率算“随机一个人发烧的概率”；贝叶斯算“已经发烧了，他是流感的概率”。做题时先列完备事件组，再画树状图，基本不会错。';
  }
  if (/正态|标准化/.test(q)) {
    return '一般正态 X~N(μ,σ²) 不能直接查表，要先标准化：Z=(X−μ)/σ ~ N(0,1)。\n\n三步走：\n① 把概率写成 P(a<X<b)；\n② 区间两端同时减 μ、除 σ，变成 P((a−μ)/σ<Z<(b−μ)/σ)；\n③ 用 Φ 查表，负值用 Φ(−x)=1−Φ(x) 转换。\n\n注意除的是标准差 σ，不是方差 σ²。';
  }
  if (/方差|期望|协方差/.test(q)) {
    return '三个公式是这一章的主干：\n\n· E(aX+bY+c)=aE(X)+bE(Y)+c（不用独立）\n· D(X)=E(X²)−[E(X)]²，D(aX+b)=a²D(X)\n· Cov(X,Y)=E(XY)−E(X)E(Y)，ρ=Cov/(σXσY)\n\n求和方差时记住 D(X±Y)=D(X)+D(Y)±2Cov(X,Y)，只有独立或不相关时交叉项才消失。另外：独立一定不相关，不相关不一定独立。';
  }
  if (/最大似然|矩估计|估计/.test(q)) {
    return '矩估计是“替换”：写出 E(X) 关于参数的式子，把 E(X) 换成样本均值 X̄，反解参数。\n\n最大似然是“找最像的”：先写似然函数 L(θ)=∏f(xi;θ)，取对数把乘法变加法，再对 θ 求导令其为 0。均匀分布 U(0,θ) 是特例，似然关于 θ 单调，直接取 θ̂=max(Xi)。\n\n最后记得检查估计值落在参数定义域内。';
  }
  if (/中心极限|大数/.test(q)) {
    return '一句话区分：大数定律说“平均会稳”，中心极限定理说“加起来像正态”。\n\n做题看到 n 较大、求近似概率，就用中心极限定理：先算单个变量的 μ、σ²；如果是和，标准化用 (∑Xi−nμ)/(√n·σ)；如果是样本均值，用 (X̄−μ)/(σ/√n)。二项分布近似时均值 np、标准差 √(np(1−p))，别忘了连续性修正 ±0.5。';
  }
  return '这题先抓题目里的关键词：看到“至少”想对立事件，看到“分几类情况”想全概率，看到“已知结果反推原因”想贝叶斯。你可以在上面笔记里找到对应章节的公式卡片和例题，先照着例题步骤写一遍，再合上答案自己推一次。';
}

export async function demoLlm(payload) {
  const msgs = Array.isArray(payload?.messages) ? payload.messages : [];
  const sys = msgs.filter((m) => m && m.role === 'system').map((m) => String(m.content ?? '')).join('\n');
  const user = lastUser(msgs);

  if (user.includes('魔法源已接通')) {
    await sleep(420);
    return { text: '魔法源已接通', usage: usage(8) };
  }
  if (user.includes('设计一瓶期末复习药水的总纲')) {
    await sleep(1050);
    return { text: JSON.stringify(OUTLINE), usage: usage(3600) };
  }
  if (sys.includes('精灵助教')) {
    await sleep(850);
    return { text: agentAnswer(user), usage: usage(420) };
  }
  const titleMatch = user.match(/标题：([^\n\r]+)/);
  if (user.includes('【本章大纲】') || titleMatch) {
    const chapter = findChapter(titleMatch ? titleMatch[1] : '') || CH1;
    await sleep(880);
    return { text: JSON.stringify(chapter), usage: usage(2600) };
  }
  await sleep(360);
  return { text: '好的，魔法已就绪。', usage: usage(20) };
}

const DEMO_RESULTS = [
  {
    title: '概率论与数理统计：随机事件、条件概率与全概率公式',
    url: 'https://zh.wikipedia.org/wiki/%E6%A6%82%E7%8E%87%E8%AE%BA',
    snippet: '概率论期末高频考点梳理：事件运算、条件概率、全概率与贝叶斯公式、事件独立性，常以大题第一问出现。',
  },
  {
    title: '贝叶斯定理：由结果反推原因的生活例子',
    url: 'https://zh.wikipedia.org/wiki/%E8%B4%9D%E5%8F%B6%E6%96%AF%E5%AE%9A%E7%90%86',
    snippet: '贝叶斯公式把“原因的概率”和“结果的条件概率”联系起来，医学检测、次品溯源是最常见的出题背景。',
  },
  {
    title: '概率论期末复习：数字特征与中心极限定理常见题型',
    url: 'https://www.icourse163.org/',
    snippet: '期望、方差、协方差与相关系数是计算题核心；中心极限定理常用于样本均值的近似概率计算，注意连续性修正。',
  },
];

export async function demoSearch(body) {
  const q = String(body?.query || '');
  await sleep(260);
  const results = DEMO_RESULTS.map((r) => ({ ...r, snippet: q.includes('题型') ? r.snippet : r.snippet }));
  return { results, provider: 'demo', query: q };
}
