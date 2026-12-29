// 课程四色与药水柜预设：数值分析=黄、概率论=蓝、常微分方程=红、大学物理=绿
export const COURSE_THEME = {
  '数值分析': 'yellow',
  '概率论': 'blue',
  '常微分方程': 'red',
  '大学物理': 'green',
};

export const COURSE_PALETTE = [
  { course: '数值分析', themeId: 'yellow', desc: '误差 · 插值 · 数值积分' },
  { course: '概率论', themeId: 'blue', desc: '事件 · 分布 · 数字特征' },
  { course: '常微分方程', themeId: 'red', desc: '方程 · 级数 · 稳定性' },
  { course: '大学物理', themeId: 'green', desc: '力学 · 电磁 · 热光' },
];

// 药水柜预设的三门课（概率论留给现场熬制）
export const PRESET_POTIONS = [
  {
    id: 'preset-shuzhi-fenxi',
    presetKey: 'shuzhi-fenxi',
    kind: 'preset',
    course: '数值分析',
    createdAt: '2026-12-18T09:20:00.000Z',
    themeId: 'yellow',
    themeName: '姜黄',
    reviewTime: { days: 14, hours: 0 },
    htmlPath: 'presets/数值分析复习笔记.html',
    presetBlurb: '误差 · 线性方程组 · 插值 · 数值积分 · QR',
    stats: { chapters: 9, examples: 13, quizzes: 38, concepts: 14 },
    note: { course: '数值分析', subjectType: 'stem', chapters: [] },
    chunks: [],
    agentChat: [],
  },
  {
    id: 'preset-changweifen',
    presetKey: 'changweifen',
    kind: 'preset',
    course: '常微分方程',
    createdAt: '2026-12-17T14:10:00.000Z',
    themeId: 'red',
    themeName: '朱砂红',
    reviewTime: { days: 10, hours: 0 },
    htmlPath: 'presets/常微分方程复习笔记.html',
    presetBlurb: '一阶方程 · 高阶线性 · 矩阵指数 · 稳定性',
    stats: { chapters: 13, examples: 57, quizzes: 40, concepts: 14 },
    note: { course: '常微分方程', subjectType: 'stem', chapters: [] },
    chunks: [],
    agentChat: [],
  },
  {
    id: 'preset-daxuewuli',
    presetKey: 'daxuewuli',
    kind: 'preset',
    course: '大学物理',
    createdAt: '2026-12-16T19:40:00.000Z',
    themeId: 'green',
    themeName: '苔绿',
    reviewTime: { days: 7, hours: 0 },
    htmlPath: 'presets/大学物理复习笔记.html',
    presetBlurb: '力学 · 相对论 · 振动波 · 光学 · 电磁 · 热学',
    stats: { chapters: 18, examples: 95, quizzes: 118, concepts: 45 },
    note: { course: '大学物理', subjectType: 'stem', chapters: [] },
    chunks: [],
    agentChat: [],
  },
];
