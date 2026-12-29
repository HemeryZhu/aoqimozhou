// 七套复古配色：红、橙、黄、绿、蓝、靛、紫。每瓶药水等概率抽取其中一套。
export const THEME_LIST = [
  {
    id: 'red', name: '朱砂红', seal: '朱', inkOn: '#FBF3E2',
    app: { brew: '#b8433b', light: '#e58a70', dark: '#6f241f', accent: '#b8433b', warm: '#d98a55' },
    notes: {
      paper: '#F3E7D6', paper2: '#EBD9C3', paper3: '#E2CBB1', ink: '#2B2521', inkSoft: '#5C4E45', inkFaint: '#8B7868',
      blue: '#8C3A33', blueSoft: '#B66A60', olive: '#6C7148', gold: '#B07F3C', line: '#CDB193', lineSoft: '#DFC8AF',
      leather: '#382322', leather2: '#4C302C', cream: '#FCF5EB', warm: '#BC642D', cool: '#7A6660', plum: '#7A4350', shadow: 'rgba(76,50,34,.14)'
    }
  },
  {
    id: 'orange', name: '琥珀橙', seal: '橙', inkOn: '#FFF6E6',
    app: { brew: '#c26a24', light: '#eba75a', dark: '#7c3f12', accent: '#b65f20', warm: '#d58b42' },
    notes: {
      paper: '#F4E9D4', paper2: '#EDDCBF', paper3: '#E5D0AC', ink: '#2D261F', inkSoft: '#5F5040', inkFaint: '#8E7860',
      blue: '#96561F', blueSoft: '#BF8448', olive: '#6A7545', gold: '#B27C34', line: '#CEB48A', lineSoft: '#E0C9A5',
      leather: '#34261B', leather2: '#483525', cream: '#FDF6E8', warm: '#BF5F1E', cool: '#7C6A56', plum: '#7B484C', shadow: 'rgba(78,56,30,.14)'
    }
  },
  {
    id: 'yellow', name: '姜黄', seal: '黄', inkOn: '#2B210B',
    app: { brew: '#bd8d20', light: '#f0cc66', dark: '#765510', accent: '#98711b', warm: '#c9912e' },
    notes: {
      paper: '#F2E9D2', paper2: '#EADDBD', paper3: '#E1D0A6', ink: '#2B271D', inkSoft: '#5D5340', inkFaint: '#8C7C5F',
      blue: '#7B5B16', blueSoft: '#A98A3E', olive: '#657043', gold: '#A8792D', line: '#CBBA90', lineSoft: '#DDCDA9',
      leather: '#2E291B', leather2: '#423B27', cream: '#FBF6E7', warm: '#BA6B22', cool: '#74705B', plum: '#7A4A45', shadow: 'rgba(73,62,36,.14)'
    }
  },
  {
    id: 'green', name: '苔绿', seal: '绿', inkOn: '#F4F7EA',
    app: { brew: '#4d8a49', light: '#93ca78', dark: '#2b552d', accent: '#4f7a48', warm: '#b68445' },
    notes: {
      paper: '#EBE9D3', paper2: '#E0DEC0', paper3: '#D3D1AE', ink: '#24291F', inkSoft: '#4F5948', inkFaint: '#78826C',
      blue: '#46633A', blueSoft: '#728D62', olive: '#6B723F', gold: '#AC8140', line: '#BEC09A', lineSoft: '#D2D2B1',
      leather: '#1F2C22', leather2: '#2E4032', cream: '#F8F6E8', warm: '#B96E2D', cool: '#5E7668', plum: '#744A50', shadow: 'rgba(50,62,43,.15)'
    }
  },
  {
    id: 'blue', name: '黛蓝', seal: '蓝', inkOn: '#F2F6F8',
    app: { brew: '#2f7190', light: '#70b9cf', dark: '#1b4258', accent: '#3a6f8a', warm: '#b98542' },
    notes: {
      paper: '#EEEAE0', paper2: '#E3DDCE', paper3: '#D8D0BC', ink: '#22282C', inkSoft: '#4B565D', inkFaint: '#768088',
      blue: '#2F5068', blueSoft: '#5A7F99', olive: '#67744A', gold: '#B08442', line: '#BEBCA9', lineSoft: '#D5D1C1',
      leather: '#24303B', leather2: '#324351', cream: '#FAF7EE', warm: '#C4762F', cool: '#5E7A86', plum: '#7A4A52', shadow: 'rgba(42,54,66,.14)'
    }
  },
  {
    id: 'indigo', name: '靛青', seal: '靛', inkOn: '#F0F2FB',
    app: { brew: '#3e50a0', light: '#8494e0', dark: '#232e6d', accent: '#465694', warm: '#b68652' },
    notes: {
      paper: '#ECEAE2', paper2: '#E0DDD1', paper3: '#D3D0C2', ink: '#23252C', inkSoft: '#4D5160', inkFaint: '#7A7E8E',
      blue: '#3C4978', blueSoft: '#6875A2', olive: '#68724D', gold: '#AF8646', line: '#BFBDAE', lineSoft: '#D4D2C5',
      leather: '#20263A', leather2: '#2F3852', cream: '#F9F8F2', warm: '#BD7333', cool: '#64708C', plum: '#784A5C', shadow: 'rgba(40,46,68,.15)'
    }
  },
  {
    id: 'violet', name: '紫藤', seal: '紫', inkOn: '#F8F1F7',
    app: { brew: '#824a8e', light: '#c48fd0', dark: '#52295d', accent: '#7c5086', warm: '#b98343' },
    notes: {
      paper: '#EFE8DF', paper2: '#E4DACE', paper3: '#D9CCBD', ink: '#282227', inkSoft: '#544B54', inkFaint: '#817582',
      blue: '#694366', blueSoft: '#916A8E', olive: '#6B734E', gold: '#AE8244', line: '#C5B5AD', lineSoft: '#D9CBC2',
      leather: '#2E2332', leather2: '#43344A', cream: '#FAF6F1', warm: '#BD6E34', cool: '#74627F', plum: '#7B4555', shadow: 'rgba(55,40,60,.15)'
    }
  },
];

export const THEME_MAP = Object.fromEntries(THEME_LIST.map((t) => [t.id, t]));

/** 密码学均匀抽取 0..6，拒绝采样避免取模偏差；七种颜色概率严格各为 1/7。 */
export function drawRandomTheme() {
  const range = 2 ** 32;
  const limit = Math.floor(range / 7) * 7;
  const buf = new Uint32Array(1);
  for (let i = 0; i < 20; i++) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return THEME_LIST[buf[0] % 7];
  }
  return THEME_LIST[Math.floor(Math.random() * 7)];
}

export function themeById(id) {
  return THEME_MAP[id] || THEME_MAP.blue;
}

// 四门课各有默认色：数值分析黄、概率论蓝、常微分方程红、大学物理绿；其余课程随机。
const COURSE_THEME_ID = {
  '数值分析': 'yellow',
  '概率论': 'blue',
  '常微分方程': 'red',
  '大学物理': 'green',
};

export function themeForCourse(course) {
  const name = String(course || '').trim();
  const id = COURSE_THEME_ID[name] || (name.includes('概率') ? 'blue' : name.includes('数值') ? 'yellow' : name.includes('微分') ? 'red' : name.includes('物理') ? 'green' : '');
  return id ? themeById(id) : null;
}

const NOTE_VAR_KEYS = ['paper', 'paper2', 'paper3', 'ink', 'inkSoft', 'inkFaint', 'blue', 'blueSoft', 'olive', 'gold', 'line', 'lineSoft', 'leather', 'leather2', 'cream', 'warm', 'cool', 'plum', 'shadow'];
const NOTE_CSS_NAMES = {
  paper: '--paper', paper2: '--paper-2', paper3: '--paper-3', ink: '--ink', inkSoft: '--ink-soft', inkFaint: '--ink-faint',
  blue: '--blue', blueSoft: '--blue-soft', olive: '--olive', gold: '--gold', line: '--line', lineSoft: '--line-soft',
  leather: '--leather', leather2: '--leather-2', cream: '--cream', warm: '--warm', cool: '--cool', plum: '--plum', shadow: '--shadow'
};

export function noteThemeVars(themeId) {
  const t = themeById(themeId);
  return NOTE_VAR_KEYS.map((k) => `${NOTE_CSS_NAMES[k]}:${t.notes[k]};`).join('');
}

export function applyAppTheme(themeId) {
  const t = themeById(themeId);
  const root = document.documentElement.style;
  root.setProperty('--brew', t.app.brew);
  root.setProperty('--brew-light', t.app.light);
  root.setProperty('--brew-dark', t.app.dark);
  root.setProperty('--accent', t.app.accent);
  root.setProperty('--accent-warm', t.app.warm);
  document.documentElement.dataset.theme = t.id;
}
