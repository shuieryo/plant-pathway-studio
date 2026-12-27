/**
 * PlantPath for Obsidian (DataviewJS View Script)
 * 植物生物学文献调控通路自动排版渲染脚本
 *
 * 使用方法：
 * 1. 安装并启用 Obsidian 的 Dataview 插件，并在设置中开启 "Enable JavaScript Queries"。
 * 2. 将本文件放入你的 Obsidian 仓库中，例如 `Scripts/plant-pathway.js`。
 * 3. 在任意文献笔记中写入 ```plant-pathway 代码块，并在下方添加：
 *    ```dataviewjs
 *    await dv.view("Scripts/plant-pathway")
 *    ```
 *    可选参数：{ index: 0, id: "fig1", title: "通路标题", layout: "auto", height: 480, mono: false, code: "..." }
 */

const opts = (typeof input === 'object' && input !== null) ? input : {};
const container = dv.container;
container.innerHTML = '';

const NODE_TYPES = {
  signal:     { name: '环境/信号',  short: '信号',  tier: 0, shape: 'cutrect', fill: '#e6f4fa', stroke: '#2c82a8', text: '#164d66', darkFill: '#18323e', darkStroke: '#58b4db', darkText: '#cdebf7', italic: false },
  hormone:    { name: '植物激素',   short: '激素',  tier: 1, shape: 'hex',     fill: '#fef4df', stroke: '#c78318', text: '#6e4506', darkFill: '#382a13', darkStroke: '#e6a83e', darkText: '#fde6b8', italic: false },
  metabolite: { name: '小分子/代谢',short: '小分子',tier: 1, shape: 'diamond', fill: '#e5f7f3', stroke: '#1f8a78', text: '#114d43', darkFill: '#14332d', darkStroke: '#48c4af', darkText: '#c4f2e9', italic: false },
  protein:    { name: '蛋白/复合体',short: '蛋白',  tier: 2, shape: 'ellipse', fill: '#f1edfa', stroke: '#7156ad', text: '#3a2763', darkFill: '#28203b', darkStroke: '#a289db', darkText: '#dfd5f7', italic: false },
  ncrna:      { name: '非编码RNA',  short: 'RNA',   tier: 2, shape: 'tag',     fill: '#fcebf1', stroke: '#b8426e', text: '#691c3a', darkFill: '#3b1c28', darkStroke: '#e3749d', darkText: '#fad2e0', italic: false },
  tf:         { name: '转录因子',   short: 'TF',    tier: 3, shape: 'pill',    fill: '#e8f0fe', stroke: '#3565b8', text: '#1a3a73', darkFill: '#1a2842', darkStroke: '#6d9ced', darkText: '#d4e4ff', italic: false },
  gene:       { name: '基因',       short: '基因',  tier: 4, shape: 'rect',    fill: '#e9f5ed', stroke: '#2d7a4f', text: '#16452b', darkFill: '#193324', darkStroke: '#56b881', darkText: '#d1f2df', italic: true  },
  phenotype:  { name: '表型/过程',  short: '表型',  tier: 5, shape: 'double',  fill: '#f1f6e4', stroke: '#5d8225', text: '#324a0f', darkFill: '#253314', darkStroke: '#92be4c', darkText: '#e1f2c2', italic: false },
};

const TYPE_ALIASES = {
  '基因': 'gene', 'gene': 'gene', 'g': 'gene',
  '转录因子': 'tf', 'tf': 'tf', '调控因子': 'tf',
  '蛋白': 'protein', '酶': 'protein', '复合体': 'protein', '受体': 'protein', '激酶': 'protein', 'protein': 'protein', 'p': 'protein',
  '激素': 'hormone', '植物激素': 'hormone', 'hormone': 'hormone', 'h': 'hormone',
  '小分子': 'metabolite', '代谢物': 'metabolite', '代谢': 'metabolite', 'metabolite': 'metabolite', 'm': 'metabolite',
  'rna': 'ncrna', 'mirna': 'ncrna', 'lncrna': 'ncrna', 'sirna': 'ncrna', 'ncrna': 'ncrna', '非编码rna': 'ncrna',
  '环境': 'signal', '信号': 'signal', '胁迫': 'signal', '光': 'signal', 'signal': 'signal', 'env': 'signal', 's': 'signal',
  '表型': 'phenotype', '过程': 'phenotype', '发育': 'phenotype', '抗性': 'phenotype', 'phenotype': 'phenotype', 'ph': 'phenotype',
};

const LAYOUT_NAMES = {
  auto: '智能自动',
  hierarchical_tb: '垂直层级 (TB)',
  hierarchical_lr: '横向流程 (LR)',
  radial: '枢纽放射',
  circular: '环形反馈',
  force: '力导向网状',
};

function guessNodeType(label) {
  const s = label.trim(), u = s.toUpperCase();
  if (/^(ABA|IAA|GA|GA3|JA|JA-ILE|SA|ET|ETHYLENE|BR|CK|CYTOKININ|AUXIN|SL|STRIGOLACTONE|生长素|脱落酸|赤霉素|茉莉酸|水杨酸|乙烯|油菜素内酯|细胞分裂素|独脚金内酯)$/.test(u)) return 'hormone';
  if (/^(ROS|H2O2|CA2\+|NO|CGMP|ATP|NADPH|SUCROSE|GLUCOSE|活性氧|钙离子|蔗糖|一氧化氮)$/.test(u)) return 'metabolite';
  if (/^(MIR\d+|MIRNA|LNCRNA|TAS\d+|SI-?RNA)/i.test(s)) return 'ncrna';
  if (/(干旱|高盐|低温|高温|冷害|热激|光照|蓝光|红光|远红光|紫外|光周期|短日照|长日照|春化|病原|虫害|缺氮|缺磷|胁迫|逆境|LIGHT|DROUGHT|SALT|COLD|HEAT|SHADE|UV-B)/i.test(s)) return 'signal';
  if (/(开花|萌发|休眠|衰老|气孔|抗旱|抗寒|抗盐|抗病|根发育|侧根|下胚轴|伸长|分蘖|叶绿素|光合|结实|发育|生长|木质素|花青素|FLOWERING|STOMATAL|GERMINATION|SENESCENCE|GROWTH|RESISTANCE)/i.test(s)) return 'phenotype';
  if (/^(HY5|PIF\d*|ABI[345]|MYB\d*|WRKY\d*|NAC\d*|bHLH\d*|bZIP\d*|ARF\d*|ERF\d*|DREB\d*|CBF\d*|ICE\d*|CO|SOC1|FLC|SVP|CCA1|LHY|TOC1|PRR\d*|ELF\d*|LUX|WUS|STM|BZR1|BES1|EIN3|MYC\d*|JAZ\d*|SPL\d*|TCP\d*|AP\d+|AG|SEP\d*)$/i.test(s)) return 'tf';
  if (/^(COP1|SPA\d*|DELLA|GAI|RGA|PYR\d*|PYL\d*|PP2C|ABI[12]|SnRK2|OST1|MPK\d*|MAPK|TIR1|COI1|GID1|BRI1|BAK1|FLS2|CLV\d*|CRN|SLAC1|CRY\d*|PHY[A-E]|UVR8|GI|EC|E3)/i.test(s)) return 'protein';
  return 'gene';
}

const EDGE_OPERATORS = [
  { re: /^<-\.\?\|$/,    sourceEnd: 'arrow', targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^<\.\.\?\|$/,   sourceEnd: 'arrow', targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^\|-\.\?>\??$/, sourceEnd: 'bar',   targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^\|-\.>\?$/,    sourceEnd: 'bar',   targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^<-\.\|\?$/,    sourceEnd: 'arrow', targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^<-\?>?\|$/,    sourceEnd: 'arrow', targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^<--?\|\?$/,    sourceEnd: 'arrow', targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^\|--?>\?$/,    sourceEnd: 'bar',   targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^\|-\?->$/,     sourceEnd: 'bar',   targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^<-\.>\?$/,     sourceEnd: 'arrow', targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^<\.\.>\?$/,    sourceEnd: 'arrow', targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^<-\.\?->$/,    sourceEnd: 'arrow', targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^<--?>\?$/,     sourceEnd: 'arrow', targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^<-\?->$/,      sourceEnd: 'arrow', targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^\|-\.\|\?$/,   sourceEnd: 'bar',   targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^\|-\.\?-\|$/,  sourceEnd: 'bar',   targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^\|--?\|\?$/,   sourceEnd: 'bar',   targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^\|-\?-\|$/,    sourceEnd: 'bar',   targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^<-\.>$|^<\.\.>$|^<-\.->$/,     sourceEnd: 'arrow', targetEnd: 'arrow', style: 'dashed', unknown: false },
  { re: /^\|-\.\|$|^\|\.\.\|$|^\|-\.-\|$/, sourceEnd: 'bar', targetEnd: 'bar',   style: 'dashed', unknown: false },
  { re: /^\|-\.>$|^\|-\.->$|^\|..\>$/,   sourceEnd: 'bar',   targetEnd: 'arrow', style: 'dashed', unknown: false },
  { re: /^<-\.\|$|^<\.\.\|$|^<-\.-\|$/,  sourceEnd: 'arrow', targetEnd: 'bar',   style: 'dashed', unknown: false },
  { re: /^<--?>$|^↔$/,                   sourceEnd: 'arrow', targetEnd: 'arrow', style: 'solid',  unknown: false },
  { re: /^\|--?\|$/,                     sourceEnd: 'bar',   targetEnd: 'bar',   style: 'solid',  unknown: false },
  { re: /^\|--?>$/,                      sourceEnd: 'bar',   targetEnd: 'arrow', style: 'solid',  unknown: false },
  { re: /^<--?\|$/,                      sourceEnd: 'arrow', targetEnd: 'bar',   style: 'solid',  unknown: false },
  { re: /^-\.>\?$|^-\.\?>?$|^\.\.>\?$|^-\.\?->$/, sourceEnd: 'none', targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^-\.\|\?$|^-\.-\|\?$|^\.\.\|\?$|^-\.\?-\|$/, sourceEnd: 'none', targetEnd: 'bar', style: 'dashed', unknown: true },
  { re: /^--?>\?$|^-\?->$/,              sourceEnd: 'none',  targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^--?\|\?$|^-\?-\|$/,            sourceEnd: 'none',  targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^-\.\?-?$|^\.\.\?\.\.?$|^-\.\?-\.$/, sourceEnd: 'none', targetEnd: 'none', style: 'dashed', unknown: true },
  { re: /^--?\?--?$|^\?$/,               sourceEnd: 'none',  targetEnd: 'none',  style: 'solid',  unknown: true },
  { re: /^-\.>$|^-\.->$|^-\.-?>$|^-->\.$|^\.\.>$/, sourceEnd: 'none', targetEnd: 'arrow', style: 'dashed', unknown: false },
  { re: /^-\.\|$|^-\.-\|$|^\.\.\|$|^--\|\.$/, sourceEnd: 'none', targetEnd: 'bar', style: 'dashed', unknown: false },
  { re: /^--?>$|^→$/,                    sourceEnd: 'none',  targetEnd: 'arrow', style: 'solid',  unknown: false },
  { re: /^--?\|$|^⊣$|^┫$/,               sourceEnd: 'none',  targetEnd: 'bar',   style: 'solid',  unknown: false },
  { re: /^--$/,                          sourceEnd: 'none',  targetEnd: 'none',  style: 'solid',  unknown: false },
  { re: /^-\.-$|^\.\.$/,                 sourceEnd: 'none',  targetEnd: 'none',  style: 'dashed', unknown: false },
];

const OP_TOKEN_REGEX = /(\s+(?:<-\.\?\|>|<\.\.\?\||\|-\.\?>\??|\|-\.>\?|<-\.\|\?|<-\?>?\||<--?\|\?|\|--?>\?|\|-\?->|<-\.>\?|<\.\.>\?|<-\.\?->|<--?>\?|<-\?->|\|-\.\|\?|\|-\.\?-\||\|--?\|\?|\|-\?-\||<-\.->|<-\.>|<\.\.>|\|-\.-\||\|-\.\||\|\.\.\||\|-\.->|\|-\.>|\|\.\.>|<-\.-\||<-\.\||<\.\.\||<-->|<->|↔|\|--\||\|-\||\|-->|\|->|<--\||<-\||-\.\?->|-\.>\?|\.\.>\?|-\.\?-\||-\.-\|\?|-\.\|\?|\.\.\|\?|--?>\?|-\?->|--?\|\?|-\?-\||-\.\?-\.|-\.\?-?|\.\.\?\.\.?|--?\?--?|\?|-\.->|-\.>|-->\.|\.\.>|-\.-\||-\.\||\.\.\||--\|\.|-->|->|→|--\||-\||⊣|┫|-\.-|\.\.|--)\s+)/;

function normalizeLine(raw) {
  return raw.replace(/？/g, '?').replace(/：/g, ':').replace(/【/g, '[').replace(/】/g, ']')
    .replace(/—/g, '--').replace(/－/g, '-').replace(/＞/g, '>').replace(/＜/g, '<').replace(/｜/g, '|').trim();
}

function parseNodeToken(token) {
  let s = token.trim(), type = null;
  const m = s.match(/^(.*?)\[([^\]]+)\]\s*$/);
  if (m) { s = m[1].trim(); type = TYPE_ALIASES[m[2].trim().toLowerCase()] || null; }
  return { label: s, explicitType: type };
}

function matchOperator(opStr) {
  const clean = opStr.trim();
  for (const def of EDGE_OPERATORS) if (def.re.test(clean)) return { ...def };
  return null;
}

function parseDslText(text) {
  const nodes = [], edges = [];
  let seq = 1;
  const findOrCreate = (label, explicitType = null, note = '') => {
    let n = nodes.find(x => x.label.toLowerCase() === label.toLowerCase());
    if (n) {
      if (explicitType) { n.type = explicitType; n.italic = NODE_TYPES[explicitType].italic; }
      if (note && !n.note) n.note = note;
      return n;
    }
    const type = explicitType || guessNodeType(label);
    n = { id: 'n' + (seq++), label, type, italic: NODE_TYPES[type].italic, note, x: 0, y: 0 };
    nodes.push(n);
    return n;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = normalizeLine(rawLine);
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    let mainPart = line, edgeNote = '';
    const colonIdx = line.indexOf(':');
    if (colonIdx > 0) { mainPart = line.slice(0, colonIdx).trim(); edgeNote = line.slice(colonIdx + 1).trim(); }
    const padded = mainPart.replace(
      /(<-\.\?\|>|<\.\.\?\||\|-\.\?>\??|\|-\.>\?|<-\.\|\?|<--?\|\?|\|--?>\?|\|-\?->|<-\.>\?|<\.\.>\?|<-\.\?->|<--?>\?|<-\?->|\|-\.\|\?|\|-\.\?-\||\|--?\|\?|\|-\?-\||<-\.->|<-\.>|<\.\.>|\|-\.-\||\|-\.\||\|\.\.\||\|-\.->|\|-\.>|\|\.\.>|<-\.-\||<-\.\||<\.\.\||<-->|<->|↔|\|--\||\|-\||\|-->|\|->|<--\||<-\||-\.\?->|-\.>\?|\.\.>\?|-\.\?-\||-\.-\|\?|-\.\|\?|\.\.\|\?|--?>\?|-\?->|--?\|\?|-\?-\||-\.\?-\.|-\.\?-?|\.\.\?\.\.?|--?\?--?|-\.->|-\.>|-->\.|\.\.>|-\.-\||-\.\||\.\.\||--\|\.|-->|->|→|--\||-\||⊣|┫)/g,
      ' $1 '
    ).replace(/\s+/g, ' ').trim();
    const parts = padded.split(OP_TOKEN_REGEX).map(p => p.trim()).filter(Boolean);
    if (parts.length === 1) {
      const pn = parseNodeToken(parts[0]);
      if (pn.label) findOrCreate(pn.label, pn.explicitType, edgeNote);
    } else if (parts.length >= 3 && parts.length % 2 === 1) {
      const pNodes = [];
      let valid = true;
      for (let i = 0; i < parts.length; i += 2) {
        const pn = parseNodeToken(parts[i]);
        if (!pn.label) { valid = false; break; }
        pNodes.push(findOrCreate(pn.label, pn.explicitType));
      }
      if (!valid) continue;
      for (let i = 1; i < parts.length; i += 2) {
        const op = matchOperator(parts[i]);
        if (!op) continue;
        edges.push({
          id: 'e' + (seq++),
          source: pNodes[(i - 1) / 2].id,
          target: pNodes[(i + 1) / 2].id,
          sourceEnd: op.sourceEnd, targetEnd: op.targetEnd,
          style: op.style, unknown: op.unknown,
          label: i === parts.length - 2 ? edgeNote : ''
        });
      }
    }
  }
  return { nodes, edges };
}

function estimateTextWidth(str) {
  let w = 0;
  for (const ch of str) {
    if (/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch)) w += 13.5;
    else if (/[A-ZMW]/.test(ch)) w += 9.2;
    else if (/[ijlI1.,!|]/.test(ch)) w += 4.8;
    else w += 7.6;
  }
  return w;
}

function getNodeSize(node) {
  const shape = NODE_TYPES[node.type]?.shape || 'rect';
  const padX = shape === 'diamond' ? 46 : (shape === 'hex' || shape === 'cutrect' ? 38 : (shape === 'ellipse' ? 36 : 30));
  const w = Math.max(92, Math.min(208, Math.round(estimateTextWidth(node.label) + padX)));
  const h = shape === 'diamond' ? Math.max(48, Math.min(68, Math.round(w * 0.44))) : (shape === 'ellipse' ? 46 : 42);
  return { w, h };
}

function rayPolygonDistance(ux, uy, pts) {
  let minT = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    const ex = x2 - x1, ey = y2 - y1, denom = ux * ey - uy * ex;
    if (Math.abs(denom) < 1e-9) continue;
    const t = (x1 * ey - y1 * ex) / denom, s = (x1 * uy - y1 * ux) / denom;
    if (t > 0 && s >= -1e-6 && s <= 1 + 1e-6 && t < minT) minT = t;
  }
  return isFinite(minT) ? minT : 30;
}

function shapeBorderDistance(node, dx, dy) {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return 24;
  const ux = dx / len, uy = dy / len;
  const { w, h } = getNodeSize(node);
  const a = w / 2, b = h / 2, shape = NODE_TYPES[node.type]?.shape || 'rect';
  if (shape === 'ellipse') return 1 / Math.hypot(ux / a, uy / b);
  if (shape === 'diamond') return 1 / (Math.abs(ux) / a + Math.abs(uy) / b);
  if (shape === 'hex') {
    const cut = Math.min(14, a * 0.28);
    return rayPolygonDistance(ux, uy, [[a,0],[a-cut,b],[-a+cut,b],[-a,0],[-a+cut,-b],[a-cut,-b]]);
  }
  if (shape === 'cutrect') {
    const c = 10;
    return rayPolygonDistance(ux, uy, [[a-c,-b],[a,-b+c],[a,b-c],[a-c,b],[-a+c,b],[-a,b-c],[-a,-b+c],[-a+c,-b]]);
  }
  const tx = Math.abs(ux) > 1e-6 ? a / Math.abs(ux) : Infinity;
  const ty = Math.abs(uy) > 1e-6 ? b / Math.abs(uy) : Infinity;
  return Math.min(tx, ty);
}

/* --- Topology & Smart Auto-Layout Engine --- */
function findComponents(nodes, edges) {
  const adj = new Map(nodes.map(n => [n.id, new Set()]));
  for (const e of edges) if (adj.has(e.source) && adj.has(e.target)) { adj.get(e.source).add(e.target); adj.get(e.target).add(e.source); }
  const vis = new Set(), comps = [];
  for (const n of nodes) {
    if (vis.has(n.id)) continue;
    const ids = [], q = [n.id]; vis.add(n.id);
    while (q.length) {
      const c = q.shift(); ids.push(c);
      for (const nx of adj.get(c)) if (!vis.has(nx)) { vis.add(nx); q.push(nx); }
    }
    const set = new Set(ids);
    comps.push({ nodes: nodes.filter(x => set.has(x.id)), edges: edges.filter(e => set.has(e.source) && set.has(e.target)) });
  }
  comps.sort((a, b) => b.nodes.length - a.nodes.length);
  return comps;
}

function tarjanSCC(nodeIds, dirPairs) {
  const adj = new Map(nodeIds.map(id => [id, []]));
  for (const [u, v] of dirPairs) if (adj.has(u) && adj.has(v)) adj.get(u).push(v);
  let idx = 0;
  const index = new Map(), low = new Map(), onS = new Set(), st = [], sccs = [];
  function sc(v) {
    index.set(v, idx); low.set(v, idx); idx++; st.push(v); onS.add(v);
    for (const w of adj.get(v)) {
      if (!index.has(w)) { sc(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onS.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) === index.get(v)) {
      const c = []; let w;
      do { w = st.pop(); onS.delete(w); c.push(w); } while (w !== v);
      sccs.push(c);
    }
  }
  for (const id of nodeIds) if (!index.has(id)) sc(id);
  return sccs;
}

function computeRanks(nodes, edges) {
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const rem = new Set(nodes.map(n => n.id));
  const out = new Map(nodes.map(n => [n.id, []])), inc = new Map(nodes.map(n => [n.id, []]));
  const rawDir = [];
  for (const e of edges) {
    if (e.source === e.target) continue;
    if (e.sourceEnd === 'none' && e.targetEnd !== 'none') rawDir.push({ u: e.source, v: e.target, bidir: false });
    else if (e.sourceEnd !== 'none' && e.targetEnd === 'none') rawDir.push({ u: e.target, v: e.source, bidir: false });
    else {
      const tu = NODE_TYPES[nodeMap.get(e.source)?.type]?.tier ?? 3;
      const tv = NODE_TYPES[nodeMap.get(e.target)?.type]?.tier ?? 3;
      rawDir.push(tu <= tv ? { u: e.source, v: e.target, bidir: true } : { u: e.target, v: e.source, bidir: true });
    }
  }
  for (const d of rawDir) if (!d.bidir) { out.get(d.u).push(d.v); inc.get(d.v).push(d.u); }
  const left = [], right = [];
  while (rem.size) {
    let prog = true;
    while (prog) { prog = false; for (const id of [...rem]) if (out.get(id).filter(x => rem.has(x)).length === 0) { right.unshift(id); rem.delete(id); prog = true; } }
    prog = true;
    while (prog) { prog = false; for (const id of [...rem]) if (inc.get(id).filter(x => rem.has(x)).length === 0) { left.push(id); rem.delete(id); prog = true; } }
    if (rem.size) {
      let best = null, bs = -Infinity;
      for (const id of rem) {
        const sc = (out.get(id).filter(x => rem.has(x)).length - inc.get(id).filter(x => rem.has(x)).length) * 3 - (NODE_TYPES[nodeMap.get(id)?.type]?.tier ?? 3) * 0.85;
        if (sc > bs) { bs = sc; best = id; }
      }
      left.push(best); rem.delete(best);
    }
  }
  const order = [...left, ...right];
  const pos = new Map(order.map((id, i) => [id, i]));
  const dagEdges = rawDir.map(d => pos.get(d.u) < pos.get(d.v) ? { u: d.u, v: d.v } : { u: d.v, v: d.u });
  const parents = new Map(nodes.map(n => [n.id, []])), children = new Map(nodes.map(n => [n.id, []]));
  for (const de of dagEdges) { children.get(de.u).push(de.v); parents.get(de.v).push(de.u); }
  const rank = new Map(nodes.map(n => [n.id, 0]));
  for (const id of order) {
    let r = 0; for (const p of parents.get(id)) r = Math.max(r, rank.get(p) + 1);
    rank.set(id, r);
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    if (parents.get(id).length === 0 && children.get(id).length > 0 && nodeMap.get(id)?.type !== 'signal') {
      rank.set(id, Math.max(0, Math.min(...children.get(id).map(c => rank.get(c))) - 1));
    }
  }
  let maxRank = Math.max(0, ...rank.values());
  if (maxRank >= 2) {
    for (const n of nodes) if (n.type === 'phenotype' && children.get(n.id).length === 0 && parents.get(n.id).length > 0) rank.set(n.id, maxRank);
  }
  const minR = Math.min(...rank.values());
  for (const [id, r] of rank) rank.set(id, r - minR);
  maxRank -= minR;
  const layers = Array.from({ length: maxRank + 1 }, () => []);
  for (const n of nodes) layers[rank.get(n.id)].push(n.id);
  return { rank, layers, depth: maxRank + 1, maxLayerWidth: Math.max(1, ...layers.map(l => l.length)), dagEdges };
}

function analyzeTopology(nodes, edges) {
  if (!nodes.length) return { recommended: 'hierarchical_tb', reason: '无节点', depth: 0, cycleRatio: 0, maxDeg: 0 };
  const main = findComponents(nodes, edges)[0];
  const nMain = main.nodes.length;
  const deg = new Map(main.nodes.map(n => [n.id, 0])), pairs = new Set();
  for (const e of main.edges) {
    if (e.source === e.target) continue;
    const k = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
    if (!pairs.has(k)) { pairs.add(k); deg.set(e.source, deg.get(e.source) + 1); deg.set(e.target, deg.get(e.target) + 1); }
  }
  let maxDeg = 0, hubId = main.nodes[0].id, leaves = 0;
  for (const [id, d] of deg) { if (d > maxDeg) { maxDeg = d; hubId = id; } if (d <= 1) leaves++; }
  const hubNode = main.nodes.find(n => n.id === hubId);
  const avgDeg = nMain ? (2 * pairs.size) / nMain : 0;
  const topHubShare = pairs.size ? maxDeg / pairs.size : 0;
  const leafRatio = nMain ? leaves / nMain : 0;
  const dirPairs = [];
  for (const e of main.edges) {
    if (e.source === e.target) continue;
    if (e.sourceEnd === 'none' && e.targetEnd !== 'none') dirPairs.push([e.source, e.target]);
    else if (e.sourceEnd !== 'none' && e.targetEnd === 'none') dirPairs.push([e.target, e.source]);
    else if (e.sourceEnd !== 'none' && e.targetEnd !== 'none') { dirPairs.push([e.source, e.target]); dirPairs.push([e.target, e.source]); }
  }
  const sccs = tarjanSCC(main.nodes.map(n => n.id), dirPairs);
  const cycleRatio = nMain ? sccs.filter(c => c.length >= 2).reduce((a, c) => a + c.length, 0) / nMain : 0;
  const { depth, maxLayerWidth } = computeRanks(main.nodes, main.edges);

  let recommended = 'hierarchical_tb', reason = `上下游层级结构（深度 ${depth} 层）`;
  if (nodes.length <= 2) { recommended = 'hierarchical_tb'; reason = '简洁垂直通路'; }
  else if (nMain >= 3 && nMain <= 10 && cycleRatio >= 0.55 && avgDeg >= 1.75) { recommended = 'circular'; reason = `强反馈回路（环路占比 ${Math.round(cycleRatio*100)}%）`; }
  else if (nMain >= 6 && maxDeg >= 4 && ((depth <= 4 && topHubShare >= 0.55) || (depth <= 3 && maxDeg >= 5 && leafRatio >= 0.52))) { recommended = 'radial'; reason = `核心调控枢纽「${hubNode.label}」（度 ${maxDeg}）`; }
  else if ((nMain >= 10 && cycleRatio >= 0.30 && avgDeg >= 2.15) || (nMain >= 13 && avgDeg >= 2.7) || (cycleRatio >= 0.45 && nMain > 10)) { recommended = 'force'; reason = `复杂交叉互作网络（平均度 ${avgDeg.toFixed(1)}）`; }
  else if (depth >= 6 && (depth / Math.max(maxLayerWidth, 1) >= 2.2)) { recommended = 'hierarchical_lr'; reason = `长链多级信号级联（深度 ${depth} 层）`; }
  return { recommended, reason, depth, cycleRatio, maxDeg };
}

function resolveBoxCollisions(nodes, positions, pad = 28) {
  const pos = new Map([...positions.entries()].map(([id, p]) => [id, { x: p.x, y: p.y }]));
  const sizes = new Map(nodes.map(n => [n.id, getNodeSize(n)]));
  for (let it = 0; it < 40; it++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i].id, b = nodes[j].id, pa = pos.get(a), pb = pos.get(b), sa = sizes.get(a), sb = sizes.get(b);
        const dx = pb.x - pa.x, dy = pb.y - pa.y;
        const ox = (sa.w + sb.w) / 2 + pad - Math.abs(dx), oy = (sa.h + sb.h) / 2 + pad - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          moved = true;
          if (ox < oy) { const push = (ox / 2 + 1) * (dx >= 0 ? 1 : -1); pa.x -= push; pb.x += push; }
          else { const push = (oy / 2 + 1) * (dy >= 0 ? 1 : -1); pa.y -= push; pb.y += push; }
        }
      }
    }
    if (!moved) break;
  }
  return pos;
}

function layoutComponent(comp, mode) {
  const { nodes, edges } = comp;
  if (nodes.length === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  const nodeMap = new Map(nodes.map(n => [n.id, n]));

  if (mode === 'hierarchical_tb' || mode === 'hierarchical_lr') {
    const horiz = mode === 'hierarchical_lr';
    const { rank, layers, dagEdges } = computeRanks(nodes, edges);
    let dSeq = 0;
    const lNodes = layers.map(l => [...l]);
    const adjD = new Map(), adjU = new Map();
    const ens = id => { if (!adjD.has(id)) adjD.set(id, []); if (!adjU.has(id)) adjU.set(id, []); };
    nodes.forEach(n => ens(n.id));
    for (const de of dagEdges) {
      const ru = rank.get(de.u), rv = rank.get(de.v);
      if (ru >= rv) continue;
      let prev = de.u;
      for (let r = ru + 1; r < rv; r++) {
        const dId = '__d' + (dSeq++); ens(dId); lNodes[r].push(dId);
        adjD.get(prev).push(dId); adjU.get(dId).push(prev); prev = dId;
      }
      adjD.get(prev).push(de.v); adjU.get(de.v).push(prev);
    }
    for (let it = 0; it < 10; it++) {
      for (let r = 1; r < lNodes.length; r++) {
        const pm = new Map(lNodes[r - 1].map((id, i) => [id, i])), ci = new Map(lNodes[r].map((id, i) => [id, i]));
        lNodes[r].sort((a, b) => {
          const pa = (adjU.get(a) || []).filter(x => pm.has(x)), pb = (adjU.get(b) || []).filter(x => pm.has(x));
          return (pa.length ? pa.reduce((s, x) => s + pm.get(x), 0) / pa.length : ci.get(a)) - (pb.length ? pb.reduce((s, x) => s + pm.get(x), 0) / pb.length : ci.get(b));
        });
      }
      for (let r = lNodes.length - 2; r >= 0; r--) {
        const nm = new Map(lNodes[r + 1].map((id, i) => [id, i])), ci = new Map(lNodes[r].map((id, i) => [id, i]));
        lNodes[r].sort((a, b) => {
          const na = (adjD.get(a) || []).filter(x => nm.has(x)), nb = (adjD.get(b) || []).filter(x => nm.has(x));
          return (na.length ? na.reduce((s, x) => s + nm.get(x), 0) / na.length : ci.get(a)) - (nb.length ? nb.reduce((s, x) => s + nm.get(x), 0) / nb.length : ci.get(b));
        });
      }
    }
    const getSpan = id => id.startsWith('__d') ? 24 : (horiz ? getNodeSize(nodeMap.get(id)).h : getNodeSize(nodeMap.get(id)).w);
    const gapIn = horiz ? 46 : 62, gapBet = horiz ? 186 : 124;
    const sec = new Map();
    for (const layer of lNodes) {
      const sp = layer.map(getSpan);
      let cur = -(sp.reduce((a, b) => a + b, 0) + Math.max(0, layer.length - 1) * gapIn) / 2;
      layer.forEach((id, i) => { sec.set(id, cur + sp[i] / 2); cur += sp[i] + gapIn; });
    }
    for (let pass = 0; pass < 8; pass++) {
      for (let r = 0; r < lNodes.length; r++) {
        const layer = lNodes[r];
        for (const id of layer) {
          const nb = [...(adjU.get(id) || []), ...(adjD.get(id) || [])].filter(x => sec.has(x));
          if (nb.length) sec.set(id, sec.get(id) * 0.35 + (nb.reduce((s, x) => s + sec.get(x), 0) / nb.length) * 0.65);
        }
        for (let i = 1; i < layer.length; i++) {
          const md = (getSpan(layer[i - 1]) + getSpan(layer[i])) / 2 + gapIn;
          if (sec.get(layer[i]) < sec.get(layer[i - 1]) + md) sec.set(layer[i], sec.get(layer[i - 1]) + md);
        }
      }
    }
    const pos = new Map(), totP = (lNodes.length - 1) * gapBet;
    lNodes.forEach((layer, r) => {
      const pri = r * gapBet - totP / 2;
      layer.forEach(id => { if (!id.startsWith('__d')) pos.set(id, horiz ? { x: pri, y: sec.get(id) } : { x: sec.get(id), y: pri }); });
    });
    return pos;
  }

  if (mode === 'radial') {
    const adj = new Map(nodes.map(n => [n.id, new Set()]));
    for (const e of edges) if (e.source !== e.target) { adj.get(e.source).add(e.target); adj.get(e.target).add(e.source); }
    let hub = nodes[0], bs = -1;
    for (const n of nodes) { const s = adj.get(n.id).size * 10 + (n.type === 'tf' || n.type === 'hormone' ? 1.5 : 0); if (s > bs) { bs = s; hub = n; } }
    const dist = new Map([[hub.id, 0]]), par = new Map(), q = [hub.id];
    while (q.length) { const u = q.shift(); for (const v of adj.get(u)) if (!dist.has(v)) { dist.set(v, dist.get(u) + 1); par.set(v, u); q.push(v); } }
    const maxR = Math.max(0, ...dist.values()), rings = Array.from({ length: maxR + 1 }, () => []);
    for (const n of nodes) rings[dist.get(n.id) ?? maxR].push(n);
    const pos = new Map([[hub.id, { x: 0, y: 0 }]]), ang = new Map([[hub.id, 0]]);
    if (rings[1]?.length) {
      const isUp = id => edges.some(e => e.source === id && e.target === hub.id && e.targetEnd !== 'none' && e.sourceEnd === 'none');
      const up = rings[1].filter(n => isUp(n.id)), rest = rings[1].filter(n => !isUp(n.id));
      const ord = [...up, ...rest], rx = Math.max(190, ord.length * 32), ry = Math.max(140, ord.length * 24);
      const startA = -Math.PI / 2 - ((up.length - 1) * (Math.PI * 2 / ord.length)) / 2;
      ord.forEach((n, i) => { const a = startA + (i * Math.PI * 2) / ord.length; ang.set(n.id, a); pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
    }
    for (let r = 2; r < rings.length; r++) {
      const rx = 190 + (r - 1) * 160, ry = 140 + (r - 1) * 120;
      const des = rings[r].sort((a, b) => (ang.get(par.get(a.id)) ?? 0) - (ang.get(par.get(b.id)) ?? 0)).map(n => ({ n, a: ang.get(par.get(n.id)) ?? 0 }));
      for (let i = 1; i < des.length; i++) if (des[i].a - des[i - 1].a < 0.35) des[i].a = des[i - 1].a + 0.35;
      des.forEach(({ n, a }) => { ang.set(n.id, a); pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
    }
    return resolveBoxCollisions(nodes, pos, 26);
  }

  if (mode === 'circular') {
    const n = nodes.length, adj = new Map(nodes.map(x => [x.id, new Set()]));
    for (const e of edges) if (e.source !== e.target) { adj.get(e.source).add(e.target); adj.get(e.target).add(e.source); }
    const init = [...nodes].sort((a, b) => (NODE_TYPES[a.type]?.tier ?? 3) - (NODE_TYPES[b.type]?.tier ?? 3));
    const ord = [init[0]], used = new Set([init[0].id]);
    while (ord.length < n) {
      const last = ord[ord.length - 1];
      const nxt = init.find(c => !used.has(c.id) && adj.get(last.id).has(c.id)) || init.find(c => !used.has(c.id));
      ord.push(nxt); used.add(nxt.id);
    }
    const sc = arr => { const pm = new Map(arr.map((x, i) => [x.id, i])); return edges.reduce((s, e) => { if (e.source === e.target) return s; const d = Math.abs(pm.get(e.source) - pm.get(e.target)); const a = Math.min(d, n - d); return s + a * a; }, 0); };
    let bs = sc(ord);
    for (let it = 0; it < 30; it++) {
      let imp = false;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        [ord[i], ord[j]] = [ord[j], ord[i]];
        const v = sc(ord); if (v < bs) { bs = v; imp = true; } else [ord[i], ord[j]] = [ord[j], ord[i]];
      }
      if (!imp) break;
    }
    const rx = Math.max(150, n * 38), ry = Math.max(115, n * 26), pos = new Map();
    ord.forEach((nd, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; pos.set(nd.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
    return resolveBoxCollisions(nodes, pos, 28);
  }

  // Force layout (compact botanical proportions)
  const { rank, depth } = computeRanks(nodes, edges);
  const pos = new Map(), k = Math.max(122, Math.min(158, 112 + Math.sqrt(nodes.length) * 9));
  nodes.forEach((nd, i) => {
    const r = rank.get(nd.id) || 0, a = (i * 2.399963) % (Math.PI * 2);
    const spread = 55 + Math.sqrt(i + 1) * 42;
    pos.set(nd.id, { x: Math.cos(a) * spread * 1.25, y: ((r / Math.max(1, depth - 1)) - 0.5) * Math.max(180, depth * 64) + Math.sin(a) * 28 });
  });
  for (let it = 0; it < 240; it++) {
    const temp = (1 - it / 240) * 22 + 0.8, disp = new Map(nodes.map(nd => [nd.id, { x: 0, y: 0 }]));
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const u = nodes[i], v = nodes[j], pu = pos.get(u.id), pv = pos.get(v.id);
      const dx = pu.x - pv.x, dy = pu.y - pv.y, dist = Math.hypot(dx, dy) || 0.5;
      const minSep = (getNodeSize(u).w + getNodeSize(v).w) * 0.48 + 34;
      const rep = (k * k * 0.50) / dist + (dist < minSep ? (minSep - dist) * 5.0 : 0);
      const fx = (dx / dist) * rep, fy = (dy / dist) * rep;
      disp.get(u.id).x += fx; disp.get(u.id).y += fy; disp.get(v.id).x -= fx; disp.get(v.id).y -= fy;
    }
    for (const e of edges) {
      if (e.source === e.target) continue;
      const pu = pos.get(e.source), pv = pos.get(e.target);
      const dx = pv.x - pu.x, dy = pv.y - pu.y, dist = Math.hypot(dx, dy) || 0.5;
      const ideal = k * 0.88;
      const f = ((dist - ideal) * 0.72) + (dist > ideal * 1.6 ? (dist - ideal * 1.6) * 0.9 : 0);
      disp.get(e.source).x += (dx / dist) * f; disp.get(e.source).y += (dy / dist) * f;
      disp.get(e.target).x -= (dx / dist) * f; disp.get(e.target).y -= (dy / dist) * f;
    }
    for (const nd of nodes) {
      const p = pos.get(nd.id), d = disp.get(nd.id), r = rank.get(nd.id) || 0;
      d.y += (((r / Math.max(1, depth - 1)) - 0.5) * Math.max(180, depth * 58) - p.y) * 0.16;
      d.x += -p.x * 0.11;
      const len = Math.hypot(d.x, d.y) || 1, step = Math.min(len, temp);
      p.x += (d.x / len) * step; p.y += (d.y / len) * step;
    }
  }
  return resolveBoxCollisions(nodes, pos, 32);
}

function layoutGraph(graph, requestedMode = 'auto') {
  const analysis = analyzeTopology(graph.nodes, graph.edges);
  const mode = requestedMode === 'auto' ? analysis.recommended : requestedMode;
  const comps = findComponents(graph.nodes, graph.edges);
  const packed = [];
  for (const c of comps) {
    const pos = layoutComponent(c, mode);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of c.nodes) {
      const p = pos.get(n.id), sz = getNodeSize(n);
      minX = Math.min(minX, p.x - sz.w / 2); maxX = Math.max(maxX, p.x + sz.w / 2);
      minY = Math.min(minY, p.y - sz.h / 2); maxY = Math.max(maxY, p.y + sz.h / 2);
    }
    packed.push({ pos, minX, minY, w: maxX - minX, h: maxY - minY });
  }
  const positions = new Map();
  let cx = 0, cy = 0, rh = 0;
  const maxW = Math.max(820, (packed[0]?.w || 400) * 1.45);
  for (const cl of packed) {
    if (cx > 0 && cx + cl.w > maxW) { cx = 0; cy += rh + 84; rh = 0; }
    for (const [id, p] of cl.pos) positions.set(id, { x: Math.round(p.x + cx - cl.minX), y: Math.round(p.y + cy - cl.minY) });
    cx += cl.w + 84; rh = Math.max(rh, cl.h);
  }
  for (const n of graph.nodes) { const p = positions.get(n.id); if (p) { n.x = p.x; n.y = p.y; } }
  return { activeMode: mode, analysis };
}

/* --- Load DSL source from current Obsidian note or inline input --- */
let rawCode = opts.code || '';
if (!rawCode) {
  const currentFile = dv.current()?.file?.path;
  if (currentFile) {
    const md = await dv.io.load(currentFile);
    const blocks = [];
    const regex = /```plant-pathway([^\n]*)\r?\n([\s\S]*?)```/g;
    let m;
    while ((m = regex.exec(md)) !== null) {
      blocks.push({ meta: (m[1] || '').trim(), body: m[2] });
    }
    if (opts.id) {
      const found = blocks.find(b => b.meta.includes(opts.id));
      rawCode = found ? found.body : '';
    } else {
      const idx = Number.isInteger(opts.index) ? opts.index : 0;
      rawCode = blocks[idx]?.body || '';
    }
  }
}

if (!rawCode.trim()) {
  container.createEl('div', {
    text: '🌿 PlantPath：当前笔记未找到 ```plant-pathway 代码块。请先添加调控关系代码块。',
    attr: { style: 'padding:12px 14px;border:1px dashed var(--background-modifier-border);border-radius:8px;color:var(--text-muted);font-size:13px;' }
  });
  return;
}

const graph = parseDslText(rawCode);
let curMode = opts.layout || 'auto';
let mono = !!opts.mono;
const dark = document.body.classList.contains('theme-dark');
const canvasBg = dark ? '#161d19' : '#fafbf8';

/* --- Build Interactive Widget Inside Obsidian Note --- */
const card = container.createEl('div', {
  attr: { style: `border:1px solid var(--background-modifier-border);border-radius:10px;overflow:hidden;background:${canvasBg};margin:10px 0;` }
});

const bar = card.createEl('div', {
  attr: { style: 'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:8px 12px;background:var(--background-secondary);border-bottom:1px solid var(--background-modifier-border);font-size:12px;' }
});

const titleSpan = bar.createEl('div', { attr: { style: 'font-weight:700;display:flex;align-items:center;gap:8px;' } });
const ctrlWrap = bar.createEl('div', { attr: { style: 'display:flex;align-items:center;gap:6px;' } });

const modeSelect = ctrlWrap.createEl('select', { attr: { style: 'font-size:11.5px;padding:2px 6px;border-radius:5px;' } });
for (const [k, v] of Object.entries(LAYOUT_NAMES)) {
  const o = modeSelect.createEl('option', { text: k === 'auto' ? `✨ ${v}` : v, attr: { value: k } });
  if (k === curMode) o.selected = true;
}

const btnFit = ctrlWrap.createEl('button', { text: '适配', attr: { style: 'font-size:11.5px;padding:2px 8px;cursor:pointer;' } });
const btnMono = ctrlWrap.createEl('button', { text: mono ? '黑白' : '彩色', attr: { style: 'font-size:11.5px;padding:2px 8px;cursor:pointer;' } });
const btnCopySvg = ctrlWrap.createEl('button', { text: '复制SVG', attr: { style: 'font-size:11.5px;padding:2px 8px;cursor:pointer;' } });

const stageH = opts.height || 440;
const stage = card.createEl('div', {
  attr: { style: `position:relative;width:100%;height:${stageH}px;overflow:hidden;cursor:grab;background-image:radial-gradient(${dark ? '#28342d' : '#dce4d8'} 1.1px, transparent 1.1px);background-size:18px 18px;` }
});

const SVG_NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, text = null) => {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== null) e.textContent = text;
  return e;
};

const svg = svgEl('svg', { width: '100%', height: '100%' });
const vp = svgEl('g');
svg.appendChild(vp);
stage.appendChild(svg);

const footer = card.createEl('div', {
  attr: { style: 'display:flex;flex-wrap:wrap;gap:12px;padding:6px 12px;font-size:11px;color:var(--text-muted);background:var(--background-secondary);border-top:1px solid var(--background-modifier-border);' }
});
footer.innerHTML = '<span>━▶ 直接促进</span><span>━┫ 直接抑制</span><span>╌▶ 间接促进</span><span>╌┫ 间接抑制</span><span>┣━▶ 双向/负反馈</span><span>━?━ 未知关系</span><span style="margin-left:auto;">拖拽平移 · Ctrl+滚轮缩放</span>';

let view = { x: 0, y: 0, scale: 1 };
const applyView = () => vp.setAttribute('transform', `translate(${view.x.toFixed(1)},${view.y.toFixed(1)}) scale(${view.scale.toFixed(3)})`);

function fitDiagram() {
  const w = stage.clientWidth || 720, h = stage.clientHeight || stageH;
  if (!graph.nodes.length) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of graph.nodes) {
    const sz = getNodeSize(n);
    x0 = Math.min(x0, n.x - sz.w / 2 - 24); x1 = Math.max(x1, n.x + sz.w / 2 + 24);
    y0 = Math.min(y0, n.y - sz.h / 2 - 28); y1 = Math.max(y1, n.y + sz.h / 2 + 24);
  }
  const scale = Math.min(1.15, Math.max(0.3, Math.min((w - 50) / Math.max(100, x1 - x0), (h - 50) / Math.max(80, y1 - y0))));
  view = { x: w / 2 - ((x0 + x1) / 2) * scale, y: h / 2 - ((y0 + y1) / 2) * scale, scale };
  applyView();
}

function renderDiagram() {
  const { activeMode, analysis } = layoutGraph(graph, curMode);
  const titleText = opts.title || dv.current()?.file?.name || '植物调控通路';
  titleSpan.innerHTML = `<span>🌿 ${titleText}</span><span style="font-weight:500;font-size:11px;padding:2px 8px;border-radius:99px;background:var(--interactive-accent);color:var(--text-on-accent);opacity:0.9;">${curMode === 'auto' ? '✨ 自动：' : ''}${LAYOUT_NAMES[activeMode]} · ${analysis.reason}</span>`;

  vp.innerHTML = '';
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
  const pairGroups = new Map();
  for (const e of graph.edges) {
    const k = e.source < e.target ? `${e.source}__${e.target}` : `${e.target}__${e.source}`;
    if (!pairGroups.has(k)) pairGroups.set(k, []);
    pairGroups.get(k).push(e);
  }

  const cPro = mono ? (dark ? '#dde6e0' : '#222b25') : (dark ? '#40c080' : '#1e7a4c');
  const cInh = mono ? (dark ? '#dde6e0' : '#222b25') : (dark ? '#ef635d' : '#c83e3b');
  const cMix = mono ? (dark ? '#dde6e0' : '#222b25') : (dark ? '#9a8fe0' : '#5c5488');
  const cUnk = mono ? (dark ? '#dde6e0' : '#222b25') : (dark ? '#f0b44c' : '#b7791f');
  const cLine = dark ? '#93a69c' : '#65756d';

  const drawCap = (g, x, y, ux, uy, type, color) => {
    if (type === 'none') return;
    const deg = Math.atan2(uy, ux) * 180 / Math.PI;
    if (type === 'arrow') g.appendChild(svgEl('path', { d: 'M 0 0 L -11 -5 L -8.5 0 L -11 5 Z', fill: color, transform: `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${deg.toFixed(1)})` }));
    else if (type === 'bar') g.appendChild(svgEl('line', { x1: 0, y1: -8, x2: 0, y2: 8, stroke: color, 'stroke-width': 2.7, 'stroke-linecap': 'round', transform: `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${deg.toFixed(1)})` }));
  };

  for (const e of graph.edges) {
    const u = nodeMap.get(e.source), v = nodeMap.get(e.target);
    if (!u || !v) continue;
    const k = e.source < e.target ? `${e.source}__${e.target}` : `${e.target}__${e.source}`;
    const grp = pairGroups.get(k), idx = grp.indexOf(e);
    const ends = [e.sourceEnd, e.targetEnd].filter(x => x !== 'none');
    const shaftColor = ends.length === 0 ? cLine : (ends.includes('arrow') && ends.includes('bar') ? cMix : (ends.includes('bar') ? cInh : cPro));
    const sCol = e.sourceEnd === 'bar' ? cInh : cPro, tCol = e.targetEnd === 'bar' ? cInh : cPro;

    let d, sx, sy, tSrcX, tSrcY, ex, ey, tEndX, tEndY, midX, midY;
    if (u.id === v.id) {
      const sz = getNodeSize(u);
      sx = u.x + sz.w * 0.22; sy = u.y - sz.h / 2 - 4; ex = u.x - sz.w * 0.22; ey = u.y - sz.h / 2 - 4;
      const c1x = u.x + sz.w * 0.65, c1y = u.y - sz.h / 2 - 56, c2x = u.x - sz.w * 0.65, c2y = u.y - sz.h / 2 - 56;
      const l1 = Math.hypot(sx - c1x, sy - c1y) || 1, l2 = Math.hypot(ex - c2x, ey - c2y) || 1;
      tSrcX = (sx - c1x) / l1; tSrcY = (sy - c1y) / l1; tEndX = (ex - c2x) / l2; tEndY = (ey - c2y) / l2;
      const sp = e.sourceEnd === 'arrow' ? 8 : 0, ep = e.targetEnd === 'arrow' ? 8 : 0;
      d = `M ${(sx - tSrcX * sp).toFixed(1)} ${(sy - tSrcY * sp).toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${(ex - tEndX * ep).toFixed(1)} ${(ey - tEndY * ep).toFixed(1)}`;
      midX = u.x; midY = u.y - sz.h / 2 - 42;
    } else {
      const dx = v.x - u.x, dy = v.y - u.y, dist = Math.hypot(dx, dy) || 1, nx = -dy / dist, ny = dx / dist;
      let bend = 0;
      if (grp.length > 1) bend = (idx - (grp.length - 1) / 2) * (u.id < v.id ? 1 : -1) * Math.min(68, Math.max(34, dist * 0.22));
      else {
        const hit = graph.nodes.find(w => {
          if (w.id === u.id || w.id === v.id) return false;
          const t = Math.max(0.1, Math.min(0.9, ((w.x - u.x) * dx + (w.y - u.y) * dy) / (dist * dist)));
          const sz = getNodeSize(w);
          return Math.abs(u.x + t * dx - w.x) < sz.w * 0.55 + 10 && Math.abs(u.y + t * dy - w.y) < sz.h * 0.55 + 10;
        });
        if (hit) bend = (((hit.x - (u.x + v.x) / 2) * nx + (hit.y - (u.y + v.y) / 2) * ny) >= 0 ? -1 : 1) * Math.min(105, Math.max(54, dist * 0.25));
      }
      const cx = (u.x + v.x) / 2 + nx * bend, cy = (u.y + v.y) / 2 + ny * bend;
      const duX = cx - u.x, duY = cy - u.y, duL = Math.hypot(duX, duY) || 1;
      const dvX = cx - v.x, dvY = cy - v.y, dvL = Math.hypot(dvX, dvY) || 1;
      const dU = shapeBorderDistance(u, duX, duY) + (e.sourceEnd === 'bar' ? 5.5 : 3.5);
      const dV = shapeBorderDistance(v, dvX, dvY) + (e.targetEnd === 'bar' ? 5.5 : 3.5);
      sx = u.x + (duX / duL) * dU; sy = u.y + (duY / duL) * dU;
      ex = v.x + (dvX / dvL) * dV; ey = v.y + (dvY / dvL) * dV;
      const lS = Math.hypot(sx - cx, sy - cy) || 1, lE = Math.hypot(ex - cx, ey - cy) || 1;
      tSrcX = (sx - cx) / lS; tSrcY = (sy - cy) / lS; tEndX = (ex - cx) / lE; tEndY = (ey - cy) / lE;
      const sp = e.sourceEnd === 'arrow' ? 8 : 0, ep = e.targetEnd === 'arrow' ? 8 : 0;
      const lsx = sx - tSrcX * sp, lsy = sy - tSrcY * sp, lex = ex - tEndX * ep, ley = ey - tEndY * ep;
      d = Math.abs(bend) < 0.5 ? `M ${lsx.toFixed(1)} ${lsy.toFixed(1)} L ${lex.toFixed(1)} ${ley.toFixed(1)}` : `M ${lsx.toFixed(1)} ${lsy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)}, ${lex.toFixed(1)} ${ley.toFixed(1)}`;
      midX = 0.25 * sx + 0.5 * cx + 0.25 * ex; midY = 0.25 * sy + 0.5 * cy + 0.25 * ey;
    }

    const eg = svgEl('g');
    const pAttrs = { d, fill: 'none', stroke: shaftColor, 'stroke-width': 2.1, 'stroke-linecap': 'round' };
    if (e.style === 'dashed') pAttrs['stroke-dasharray'] = '7 5';
    eg.appendChild(svgEl('path', pAttrs));
    drawCap(eg, sx, sy, tSrcX, tSrcY, e.sourceEnd, sCol);
    drawCap(eg, ex, ey, tEndX, tEndY, e.targetEnd, tCol);

    if (e.unknown) {
      eg.appendChild(svgEl('circle', { cx: midX, cy: midY, r: 10.5, fill: canvasBg, stroke: cUnk, 'stroke-width': 1.6 }));
      eg.appendChild(svgEl('text', { x: midX, y: midY + 4.2, 'text-anchor': 'middle', 'font-size': 12.5, 'font-weight': 800, fill: cUnk }, '?'));
    }
    if (e.label) {
      const txt = e.label.length > 16 ? e.label.slice(0, 15) + '…' : e.label;
      const lw = estimateTextWidth(txt) * 0.8 + 12, ly = e.unknown ? midY + 19 : midY;
      eg.appendChild(svgEl('rect', { x: midX - lw / 2, y: ly - 9, width: lw, height: 18, rx: 4, fill: canvasBg, stroke: dark ? '#2f3d35' : '#dce4d8', 'stroke-width': 1 }));
      eg.appendChild(svgEl('text', { x: midX, y: ly + 3.5, 'text-anchor': 'middle', 'font-size': 10.5, fill: dark ? '#b8cabf' : '#4a5d51' }, txt));
    }
    if (e.label) eg.appendChild(svgEl('title', {}, e.label));
    vp.appendChild(eg);
  }

  for (const n of graph.nodes) {
    const { w, h } = getNodeSize(n), a = w / 2, b = h / 2;
    const spec = NODE_TYPES[n.type] || NODE_TYPES.gene;
    const fill = mono ? (dark ? '#1e2722' : '#ffffff') : (dark ? spec.darkFill : spec.fill);
    const stroke = mono ? (dark ? '#cfd9d2' : '#263029') : (dark ? spec.darkStroke : spec.stroke);
    const textCol = mono ? (dark ? '#edf3ef' : '#1b241e') : (dark ? spec.darkText : spec.text);

    const ng = svgEl('g', { transform: `translate(${n.x},${n.y})` });
    if (spec.shape === 'ellipse') ng.appendChild(svgEl('ellipse', { cx: 0, cy: 0, rx: a, ry: b, fill, stroke, 'stroke-width': 1.8 }));
    else if (spec.shape === 'diamond') ng.appendChild(svgEl('polygon', { points: `0,${-b} ${a},0 0,${b} ${-a},0`, fill, stroke, 'stroke-width': 1.8 }));
    else if (spec.shape === 'hex') { const c = Math.min(14, a * 0.28); ng.appendChild(svgEl('polygon', { points: `${a},0 ${a-c},${b} ${-a+c},${b} ${-a},0 ${-a+c},${-b} ${a-c},${-b}`, fill, stroke, 'stroke-width': 1.8 })); }
    else if (spec.shape === 'cutrect') { const c = 10; ng.appendChild(svgEl('polygon', { points: `${-a+c},${-b} ${a-c},${-b} ${a},${-b+c} ${a},${b-c} ${a-c},${b} ${-a+c},${b} ${-a},${b-c} ${-a},${-b+c}`, fill, stroke, 'stroke-width': 1.8 })); }
    else if (spec.shape === 'pill') ng.appendChild(svgEl('rect', { x: -a, y: -b, width: w, height: h, rx: b, ry: b, fill, stroke, 'stroke-width': 1.8 }));
    else if (spec.shape === 'double') {
      ng.appendChild(svgEl('rect', { x: -a, y: -b, width: w, height: h, rx: 10, ry: 10, fill, stroke, 'stroke-width': 1.8 }));
      ng.appendChild(svgEl('rect', { x: -a + 4, y: -b + 4, width: w - 8, height: h - 8, rx: 7, ry: 7, fill: 'none', stroke, 'stroke-width': 0.9, opacity: 0.6 }));
    } else ng.appendChild(svgEl('rect', { x: -a, y: -b, width: w, height: h, rx: 8, ry: 8, fill, stroke, 'stroke-width': 1.8, ...(spec.shape === 'tag' ? { 'stroke-dasharray': '6 2' } : {}) }));

    ng.appendChild(svgEl('text', { x: 0, y: 4.5, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, 'font-style': n.italic ? 'italic' : 'normal', fill: textCol }, n.label));
    ng.appendChild(svgEl('title', {}, `${n.label} (${spec.name})${n.note ? '\n' + n.note : ''}`));
    vp.appendChild(ng);
  }
  fitDiagram();
}

// Pan & Ctrl+Wheel zoom (preserves normal Obsidian note scrolling!)
let pan = null;
stage.addEventListener('pointerdown', ev => {
  pan = { sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y };
  stage.style.cursor = 'grabbing';
});
window.addEventListener('pointermove', ev => {
  if (!pan) return;
  view.x = pan.vx + (ev.clientX - pan.sx);
  view.y = pan.vy + (ev.clientY - pan.sy);
  applyView();
});
window.addEventListener('pointerup', () => { pan = null; stage.style.cursor = 'grab'; });
stage.addEventListener('wheel', ev => {
  if (!ev.ctrlKey && !ev.metaKey) return;
  ev.preventDefault();
  const rect = stage.getBoundingClientRect(), mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
  const ns = Math.max(0.25, Math.min(3, view.scale * (ev.deltaY < 0 ? 1.12 : 0.89)));
  view.x = mx - (mx - view.x) * (ns / view.scale);
  view.y = my - (my - view.y) * (ns / view.scale);
  view.scale = ns;
  applyView();
}, { passive: false });

modeSelect.onchange = () => { curMode = modeSelect.value; renderDiagram(); };
btnFit.onclick = fitDiagram;
btnMono.onclick = () => { mono = !mono; btnMono.textContent = mono ? '黑白' : '彩色'; renderDiagram(); };
btnCopySvg.onclick = () => {
  const xml = new XMLSerializer().serializeToString(svg);
  navigator.clipboard?.writeText(xml);
  btnCopySvg.textContent = '已复制 ✓';
  setTimeout(() => btnCopySvg.textContent = '复制SVG', 1500);
};

renderDiagram();
if (typeof ResizeObserver !== 'undefined') {
  let roTimer = null;
  new ResizeObserver(() => {
    clearTimeout(roTimer);
    roTimer = setTimeout(() => { if (stage.clientWidth > 0) fitDiagram(); }, 80);
  }).observe(stage);
}
