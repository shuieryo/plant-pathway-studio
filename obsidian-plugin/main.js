'use strict';

const obsidian = require('obsidian');
const { Plugin, TextFileView, Notice, TFile, normalizePath } = obsidian;

const VIEW_TYPE_PLANT_PATH = 'plant-pathway-view';
const SVG_NS = 'http://www.w3.org/2000/svg';
const AT_API_BASE = 'http://127.0.0.1:8765';
const AT_HUB_DIR = 'C:\\Users\\李煊\\.gemini\\antigravity\\scratch\\arabidopsis_gene_hub';

async function atFetchJson(path, options = {}, timeoutMs = 8000) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const resp = await fetch(`${AT_API_BASE}${path}`, {
      ...options,
      ...(ctrl ? { signal: ctrl.signal } : {})
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function formatSubcellTag(t) {
  if (!t) return '';
  if (typeof t === 'string') return t;
  return t.zh || t.en || t.label || t.name || t.key || '';
}

function summarizeGeneInfo(detail) {
  return {
    tair_id: detail.tair_id || '',
    symbol: detail.symbol || '',
    protein_name_zh: detail.protein_name_zh || detail.protein_name || '',
    top_organ_zh: detail.top_organ_zh || detail.top_organ_en || '',
    max_tpm: detail.max_tpm || 0,
    top_root_celltype: detail.top_root_celltype || '',
    subcellular_tags: (detail.subcellular_tags || []).map(formatSubcellTag).filter(Boolean),
    uniprot_id: detail.uniprot_id || '',
    function_snippet: (detail.function_cc_zh || detail.function_cc || '').slice(0, 140),
  };
}

function formatRichGeneNote(node, detail, pathwayLink) {
  const spec = NODE_TYPES[node.type] || NODE_TYPES.gene;
  if (!detail) {
    return `---
type: ${spec.name}
tags:
  - 植物生物学
  - 调控因子
pathway: "${pathwayLink}"
---

# ${node.label}

- **类别**：${spec.name}
- **所属通路白板**：${pathwayLink || '-'}
- **备注**：${node.note || '（待补充）'}

## 上游调控因子

- 

## 下游靶标与生物学功能

- 

## 相关文献摘录

- 
`;
  }
  const organRows = (detail.organ_profile || [])
    .filter(x => x.tpm > 0)
    .sort((a, b) => b.tpm - a.tpm)
    .slice(0, 12)
    .map(x => `| ${x.zh} (${x.en}) | ${x.tpm} |`)
    .join('\n');
  const scRows = (detail.root_sc_profile || [])
    .filter(x => x.pct_expr > 0 || x.avg_expr > 0)
    .sort((a, b) => b.avg_expr - a.avg_expr)
    .map(x => `| ${x.zh} (${x.celltype}) | ${x.avg_expr} | ${x.pct_expr}% |`)
    .join('\n');
  const goBp = (detail.go_bp || []).slice(0, 8).map(g => `- ${g.term_zh || g.term} (\`${g.id}\`)`).join('\n');
  const goMf = (detail.go_mf || []).slice(0, 6).map(g => `- ${g.term_zh || g.term} (\`${g.id}\`)`).join('\n');
  const links = detail.links || {};

  return `---
tair_id: ${detail.tair_id}
symbol: ${detail.symbol || node.label}
uniprot_id: ${detail.uniprot_id || ''}
chromosome: "${detail.chromosome || ''}"
type: ${spec.name}
top_organ: "${detail.top_organ_zh || ''}"
max_tpm: ${detail.max_tpm || 0}
subcellular: [${(detail.subcellular_tags || []).map(t => `"${formatSubcellTag(t)}"`).filter(Boolean).join(', ')}]
pathway: "${pathwayLink}"
tags:
  - 植物生物学
  - 拟南芥基因
---

# ${detail.symbol || node.label} (${detail.tair_id})

> **中文蛋白名称**：${detail.protein_name_zh || detail.protein_name || '-'}  
> **别名**：${(detail.aliases || []).join(', ') || '-'} · **所属通路白板**：${pathwayLink || '-'}

## 1. 功能注释与定位

- **功能概述**：${detail.function_cc_zh || detail.function_cc || '暂无'}
- **组织特异性**：${detail.tissue_specificity_zh || detail.tissue_specificity || '-'}
- **亚细胞定位**：${(detail.subcellular_tags || []).map(formatSubcellTag).filter(Boolean).join(' / ') || detail.subcellular_loc_zh || '-'}
- **白板文献备注**：${node.note || '-'}

## 2. 18 器官转录组表达（TPM）

${organRows ? `| 器官组织 | TPM |\n|---|---|\n${organRows}` : '暂无组织表达数据'}

## 3. 根尖单细胞表达（scPlantDB）

${scRows ? `| 细胞类型 | 平均表达量 | 表达比例 |\n|---|---|---|\n${scRows}` : '暂无根尖单细胞表达数据'}

## 4. GO 功能分类

**生物学过程 (BP)**
${goBp || '- 暂无'}

**分子功能 (MF)**
${goMf || '- 暂无'}

## 5. 外部权威数据库

- [TAIR](${links.tair || ''}) · [ePlant](${links.eplant || ''}) · [Ensembl Plants](${links.ensembl || ''})${links.uniprot ? ` · [UniProt](${links.uniprot})` : ''} · [本地 AtGeneAtlas](${AT_API_BASE}/#${detail.tair_id})

## 6. 文献阅读记录

- 
`;
}

/* ============================================================================
 * 1. PLANT BIOLOGY TAXONOMY, DSL PARSER & SMART AUTO-LAYOUT ENGINE
 * ============================================================================ */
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

const LAYOUT_META = {
  auto:            { name: '智能自动排版',     short: '智能自动',   desc: '根据因子数量、信号级联深度、核心枢纽度与反馈环路占比，动态选择最优排版。' },
  focus_centric:   { name: '🎯 中心聚焦排版',  short: '中心聚焦',   desc: '以重点标注的因子为中心智能排布：等级越高越居全局中心，多个重点因子各自形成局部星团中心。' },
  hierarchical_tb: { name: '垂直层级通路 (TB)', short: '垂直层级',   desc: '经典植物信号通路排版（环境→激素→蛋白/TF→基因→表型），自上而下清晰呈现因果链。' },
  hierarchical_lr: { name: '横向通路流 (LR)',   short: '横向流程',   desc: '适合多级长链信号级联，自左向右充分利用宽屏空间，避免画面过于细长。' },
  radial:          { name: '核心枢纽放射排版',  short: '枢纽放射',   desc: '适合围绕核心转录因子或激素展开的多靶基因网络，突出中心枢纽且无重叠。' },
  circular:        { name: '环形反馈排版',      short: '环形反馈',   desc: '适合生物钟振荡器、相互抑制开关等强反馈回路，对称呈现双向拮抗关系。' },
  force:           { name: '力导向网状排版',    short: '力导向网状', desc: '适合复杂多激素交叉互作网络，平衡连线长度、减少交叉并保留生物学流向感。' },
};

function getNodeFocusLevel(n) {
  if (!n) return 0;
  if (Number.isFinite(n.focusLevel)) return Math.max(0, Math.min(3, Math.round(n.focusLevel)));
  return n.highlighted ? 1 : 0;
}
function setNodeFocusLevel(n, lvl) {
  const v = Math.max(0, Math.min(3, Math.round(lvl || 0)));
  n.focusLevel = v;
  n.highlighted = v > 0;
}

const PRESETS = {
  flowering: {
    title: '拟南芥光周期与春化开花调控',
    dsl: `长日照[环境] -> GI[蛋白] -> CO[TF] -> FT[基因] -> 开花[表型]
春化低温[环境] -.| FLC[基因] : 表观沉默 H3K27me3
FLC[基因] -| FT[基因] : 直接结合内含子
FLC[基因] -| SOC1[TF]
FT[基因] -> SOC1[TF] -> 开花[表型]
DELLA[蛋白] -| CO[TF] : 蛋白互作抑制活性
SVP[TF] -?- FLC[基因] : 复合体协同待验证`
  },
  abi5_hub: {
    title: 'ABA 核心转录因子 ABI5 抗旱枢纽',
    dsl: `ABA[激素] -.> SnRK2[蛋白] -> ABI5[TF] : 磷酸化激活
AFP1[蛋白] -| ABI5[TF] : 泛素化降解
ABI5[TF] -> RD29A[基因]
ABI5[TF] -> RD29B[基因]
ABI5[TF] -> EM1[基因]
ABI5[TF] -> EM6[基因]
ABI5[TF] -> RAB18[基因]
ABI5[TF] -> LEA4-5[基因]
ABI5[TF] -| 种子萌发[表型]`
  },
  clock: {
    title: '植物生物钟核心振荡器',
    dsl: `CCA1/LHY[TF] |-| TOC1[TF] : 经典互抑开关
CCA1/LHY[TF] -> PRR9[蛋白]
PRR9[蛋白] -| CCA1/LHY[TF]
PRR7[蛋白] -| CCA1/LHY[TF]
TOC1[TF] -| PRR9[蛋白]
EC[蛋白] -| PRR9[蛋白] : 晚间复合体
EC[蛋白] -| TOC1[TF]
CCA1/LHY[TF] -| EC[蛋白]
PRR5[蛋白] -| CCA1/LHY[TF]`
  },
  aba_chain: {
    title: 'ABA 信号转导与气孔关闭级联',
    dsl: `干旱胁迫[环境] -> ABA[激素] -> PYR/PYL[蛋白] -| PP2C[蛋白] -| SnRK2[蛋白] -> SLAC1[蛋白] -> 气孔关闭[表型]`
  },
  crosstalk: {
    title: '茎尖分生组织与多激素交叉调控网',
    dsl: `WUS[TF] |-> CLV3[蛋白] : WUS激活CLV3，CLV3经受体抑制WUS
CLV3[蛋白] -> CLV1[蛋白] -| WUS[TF]
CK[激素] -> ARR1[TF] -> WUS[TF]
WUS[TF] -| ARR7[蛋白] -| CK[激素]
Auxin[激素] -> MP/ARF5[TF] -| ARR7[蛋白]
MP/ARF5[TF] -> PIN1[蛋白] <-> Auxin[激素] : 极性运输正反馈
GA[激素] -| DELLA[蛋白] -| STM[TF]
STM[TF] -> IPT7[基因] -> CK[激素]
STM[TF] -| GA[激素]
JA[激素] -.?-> DELLA[蛋白] : 胁迫交叉待明晰
WUS[TF] -> 干细胞维持[表型]`
  },
  flowering_modules: {
    title: '拟南芥开花多模块调控网络（区块示例）',
    dsl: `@区块 光周期途径 [sky] : 叶片韧皮部伴胞
长日照[环境] -> GI[蛋白] -> CO[TF] -> FT[基因]

@区块 春化与温度途径 [violet] : 表观沉默 H3K27me3
春化低温[环境] -.| FLC[基因] : 组蛋白甲基化
SVP[TF] -?- FLC[基因] : 复合体协同待验证

@区块 赤霉素 GA 模块 [amber] : 蛋白降解解除抑制
GA[激素] -> GID1[蛋白] -| DELLA[蛋白]

@区块 茎尖开花整合 [emerald] : 茎尖分生组织 SAM
SOC1[TF] -> LFY[TF] -> 开花[表型]
SOC1[TF] -> AP1[TF] -> 开花[表型]

@区块关系
光周期途径 -> 茎尖开花整合 : 成花素 FT 移动激活
春化与温度途径 -| 茎尖开花整合 : 整体抑制开花整合
赤霉素 GA 模块 -.> 光周期途径 : 解除 DELLA 对 CO 抑制
赤霉素 GA 模块 -> 茎尖开花整合 : 促进 SOC1/LFY 表达`
  }
};

const GROUP_COLORS = {
  emerald: { name: '森绿', fill: 'rgba(233, 245, 237, 0.55)', header: 'rgba(45, 106, 79, 0.13)', stroke: '#2d7a4f', text: '#16452b', darkFill: 'rgba(25, 51, 36, 0.45)', darkHeader: 'rgba(82, 183, 136, 0.16)', darkStroke: '#52b788', darkText: '#cdeede', canvasColor: '4' },
  sky:     { name: '天蓝', fill: 'rgba(230, 244, 250, 0.55)', header: 'rgba(44, 130, 168, 0.13)', stroke: '#2c82a8', text: '#164d66', darkFill: 'rgba(24, 50, 62, 0.45)', darkHeader: 'rgba(88, 180, 219, 0.16)', darkStroke: '#58b4db', darkText: '#cdebf7', canvasColor: '5' },
  amber:   { name: '琥珀', fill: 'rgba(254, 244, 223, 0.58)', header: 'rgba(199, 131, 24, 0.13)', stroke: '#c78318', text: '#6e4506', darkFill: 'rgba(56, 42, 19, 0.45)', darkHeader: 'rgba(230, 168, 62, 0.16)', darkStroke: '#e6a83e', darkText: '#fde6b8', canvasColor: '3' },
  violet:  { name: '淡紫', fill: 'rgba(241, 237, 250, 0.58)', header: 'rgba(113, 86, 173, 0.13)', stroke: '#7156ad', text: '#3a2763', darkFill: 'rgba(40, 32, 59, 0.45)', darkHeader: 'rgba(162, 137, 219, 0.16)', darkStroke: '#a289db', darkText: '#dfd5f7', canvasColor: '6' },
  rose:    { name: '玫红', fill: 'rgba(252, 235, 241, 0.58)', header: 'rgba(184, 66, 110, 0.13)', stroke: '#b8426e', text: '#691c3a', darkFill: 'rgba(59, 28, 40, 0.45)', darkHeader: 'rgba(227, 116, 157, 0.16)', darkStroke: '#e3749d', darkText: '#fad2e0', canvasColor: '1' },
  slate:   { name: '石板', fill: 'rgba(240, 243, 240, 0.62)', header: 'rgba(100, 116, 108, 0.13)', stroke: '#607368', text: '#2e3c34', darkFill: 'rgba(38, 46, 42, 0.50)', darkHeader: 'rgba(147, 166, 156, 0.15)', darkStroke: '#8fa398', darkText: '#dce6e0', canvasColor: '2' },
};
const GROUP_COLOR_KEYS = Object.keys(GROUP_COLORS);

let uidSeq = 1;
const uid = (p = 'id') => `${p}_${Date.now().toString(36)}_${(uidSeq++).toString(36)}`;

function guessNodeType(label) {
  const s = label.trim();
  const u = s.toUpperCase();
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

function parseDslLine(rawLine) {
  const line = normalizeLine(rawLine);
  if (!line || line.startsWith('#') || line.startsWith('//')) return null;
  let mainPart = line, edgeNote = '';
  const colonIdx = line.indexOf(':');
  if (colonIdx > 0) { mainPart = line.slice(0, colonIdx).trim(); edgeNote = line.slice(colonIdx + 1).trim(); }
  const padded = mainPart.replace(
    /(<-\.\?\|>|<\.\.\?\||\|-\.\?>\??|\|-\.>\?|<-\.\|\?|<--?\|\?|\|--?>\?|\|-\?->|<-\.>\?|<\.\.>\?|<-\.\?->|<--?>\?|<-\?->|\|-\.\|\?|\|-\.\?-\||\|--?\|\?|\|-\?-\||<-\.->|<-\.>|<\.\.>|\|-\.-\||\|-\.\||\|\.\.\||\|-\.->|\|-\.>|\|\.\.>|<-\.-\||<-\.\||<\.\.\||<-->|<->|↔|\|--\||\|-\||\|-->|\|->|<--\||<-\||-\.\?->|-\.>\?|\.\.>\?|-\.\?-\||-\.-\|\?|-\.\|\?|\.\.\|\?|--?>\?|-\?->|--?\|\?|-\?-\||-\.\?-\.|-\.\?-?|\.\.\?\.\.?|--?\?--?|-\.->|-\.>|-->\.|\.\.>|-\.-\||-\.\||\.\.\||--\|\.|-->|->|→|--\||-\||⊣|┫)/g,
    ' $1 '
  ).replace(/\s+/g, ' ').trim();
  const parts = padded.split(OP_TOKEN_REGEX).map(p => p.trim()).filter(Boolean);
  if (parts.length === 1) {
    const node = parseNodeToken(parts[0]);
    if (!node.label) return null;
    return { nodes: [{ ...node, note: edgeNote }], edges: [] };
  }
  if (parts.length >= 3 && parts.length % 2 === 1) {
    const parsedNodes = [], parsedEdges = [];
    for (let i = 0; i < parts.length; i += 2) {
      const n = parseNodeToken(parts[i]);
      if (!n.label) return null;
      parsedNodes.push(n);
    }
    for (let i = 1; i < parts.length; i += 2) {
      const op = matchOperator(parts[i]);
      if (!op) return null;
      parsedEdges.push({
        sourceLabel: parsedNodes[(i - 1) / 2].label,
        targetLabel: parsedNodes[(i + 1) / 2].label,
        sourceEnd: op.sourceEnd, targetEnd: op.targetEnd,
        style: op.style, unknown: op.unknown,
        label: (i === parts.length - 2) ? edgeNote : '',
      });
    }
    return { nodes: parsedNodes, edges: parsedEdges };
  }
  return null;
}

function edgeToOperator(e) {
  const dashed = e.style === 'dashed', q = e.unknown, s = e.sourceEnd, t = e.targetEnd;
  if (s === 'none' && t === 'arrow') return dashed ? (q ? '-.>?' : '-.>') : (q ? '->?' : '->');
  if (s === 'none' && t === 'bar')   return dashed ? (q ? '-.|?' : '-.|') : (q ? '-|?' : '-|');
  if (s === 'arrow' && t === 'arrow') return dashed ? (q ? '<-.>?' : '<-.>') : (q ? '<->?' : '<->');
  if (s === 'bar' && t === 'bar')     return dashed ? (q ? '|-.|?' : '|-.|') : (q ? '|-|?' : '|-|');
  if (s === 'bar' && t === 'arrow')   return dashed ? (q ? '|-.>?' : '|-.>') : (q ? '|->?' : '|->');
  if (s === 'arrow' && t === 'bar')   return dashed ? (q ? '<-.|?' : '<-.|') : (q ? '<-|?' : '<-|');
  if (s === 'none' && t === 'none')   return dashed ? (q ? '-.?-' : '-.-') : (q ? '-?-' : '--');
  if (s === 'arrow' && t === 'none')  return dashed ? (q ? '<-.?' : '<-.') : (q ? '<-?' : '<-');
  if (s === 'bar' && t === 'none')    return dashed ? (q ? '|-.?' : '|-.') : (q ? '|-?' : '|-');
  return '->';
}

function serializeGraphToDsl(graph) {
  const lines = [], nodeMap = new Map(graph.nodes.map(n => [n.id, n])), declared = new Set();
  const fmtNode = n => {
    if (!declared.has(n.id)) { declared.add(n.id); return `${n.label}[${NODE_TYPES[n.type]?.short || '基因'}]`; }
    return n.label;
  };
  const fmtEdge = e => {
    const u = nodeMap.get(e.source), v = nodeMap.get(e.target);
    if (!u || !v) return null;
    let op = edgeToOperator(e), src = u, tgt = v;
    if (e.sourceEnd !== 'none' && e.targetEnd === 'none') {
      src = v; tgt = u; op = edgeToOperator({ ...e, sourceEnd: 'none', targetEnd: e.sourceEnd });
    }
    const note = (e.label || e.note || '').trim();
    return `${fmtNode(src)} ${op} ${fmtNode(tgt)}${note ? ' : ' + note : ''}`;
  };

  const groups = graph.groups || [];
  const emittedEdges = new Set();
  const emittedNodes = new Set();

  for (const g of groups) {
    lines.push(`@区块 ${g.title} [${g.color || 'emerald'}]${g.note ? ' : ' + g.note : ''}`);
    const gNodeIds = new Set(graph.nodes.filter(n => n.groupId === g.id).map(n => n.id));
    for (const e of graph.edges) {
      if (gNodeIds.has(e.source) && gNodeIds.has(e.target)) {
        const s = fmtEdge(e);
        if (s) { lines.push(s); emittedEdges.add(e.id); emittedNodes.add(e.source); emittedNodes.add(e.target); }
      }
    }
    for (const n of graph.nodes) {
      if (n.groupId === g.id && !emittedNodes.has(n.id)) {
        lines.push(`${fmtNode(n)}${n.note ? ' : ' + n.note : ''}`);
        emittedNodes.add(n.id);
      }
    }
    lines.push('');
  }

  // Ungrouped or cross-group node edges
  const looseLines = [];
  for (const e of graph.edges) {
    if (emittedEdges.has(e.id)) continue;
    const s = fmtEdge(e);
    if (s) { looseLines.push(s); emittedNodes.add(e.source); emittedNodes.add(e.target); }
  }
  for (const n of graph.nodes) {
    if (!emittedNodes.has(n.id)) {
      looseLines.push(`${fmtNode(n)}${n.note ? ' : ' + n.note : ''}`);
    }
  }
  if (looseLines.length) {
    if (groups.length) lines.push('@自由画布');
    lines.push(...looseLines, '');
  }

  const gEdges = graph.groupEdges || [];
  if (gEdges.length) {
    const gMap = new Map(groups.map(g => [g.id, g]));
    lines.push('@区块关系');
    for (const ge of gEdges) {
      const gu = gMap.get(ge.source), gv = gMap.get(ge.target);
      if (!gu || !gv) continue;
      let op = edgeToOperator(ge), src = gu, tgt = gv;
      if (ge.sourceEnd !== 'none' && ge.targetEnd === 'none') {
        src = gv; tgt = gu; op = edgeToOperator({ ...ge, sourceEnd: 'none', targetEnd: ge.sourceEnd });
      }
      const note = (ge.label || ge.note || '').trim();
      lines.push(`${src.title} ${op} ${tgt.title}${note ? ' : ' + note : ''}`);
    }
  }
  const complexes = graph.complexes || [];
  if (complexes.length) {
    lines.push('');
    for (const c of complexes) {
      const mLabels = (c.memberIds || []).map(id => nodeMap.get(id)?.label).filter(Boolean);
      if (mLabels.length >= 2) {
        const oriTag = c.orientation === 'vertical' ? ' [vertical]' : '';
        lines.push(`@复合体 ${c.name || mLabels.join('–')}${oriTag} : ${mLabels.join(' + ')}`);
      }
    }
  }
  return lines.join('\n').trim();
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
  if (node && node._overrideSize) return node._overrideSize;
  const textW = estimateTextWidth(node.label);
  const shape = NODE_TYPES[node.type]?.shape || 'rect';
  let padX = 28;
  if (shape === 'diamond') padX = 46;
  else if (shape === 'hex' || shape === 'cutrect') padX = 38;
  else if (shape === 'ellipse') padX = 36;
  else if (shape === 'pill') padX = 34;
  const w = Math.max(92, Math.min(208, Math.round(textW + padX)));
  const h = shape === 'diamond' ? Math.max(48, Math.min(68, Math.round(w * 0.44))) : (shape === 'ellipse' ? 46 : 42);
  return { w, h };
}

/* --- Protein Complex / Factor Adhesion Helpers --- */
function pruneComplexes(graph) {
  if (!Array.isArray(graph.complexes)) { graph.complexes = []; return; }
  const nodeIds = new Set((graph.nodes || []).map(n => n.id));
  const claimed = new Set();
  const clean = [];
  for (const c of graph.complexes) {
    const members = [];
    for (const id of (c.memberIds || [])) {
      if (nodeIds.has(id) && !claimed.has(id)) { claimed.add(id); members.push(id); }
    }
    if (members.length >= 2) {
      clean.push({
        id: c.id || uid('cpx'),
        name: c.name || '',
        memberIds: members,
        orientation: c.orientation === 'vertical' ? 'vertical' : 'horizontal',
        note: c.note || ''
      });
    }
  }
  graph.complexes = clean;
}

function getNodeComplex(graph, nodeId) {
  return (graph.complexes || []).find(c => (c.memberIds || []).includes(nodeId)) || null;
}

function computeComplexDockGeometry(memberNodes, orientation = 'horizontal') {
  const gap = -4; // Snug physical docking overlap to mimic protein-protein binding
  const sizes = memberNodes.map(n => getNodeSize(n));
  const offsets = new Map();
  let innerW = 0, innerH = 0;
  if (orientation === 'vertical') {
    innerW = Math.max(...sizes.map(s => s.w));
    innerH = sizes.reduce((a, s) => a + s.h, 0) + Math.max(0, sizes.length - 1) * gap;
    let curY = -innerH / 2;
    memberNodes.forEach((n, i) => {
      offsets.set(n.id, { dx: 0, dy: Math.round(curY + sizes[i].h / 2) });
      curY += sizes[i].h + gap;
    });
  } else {
    innerW = sizes.reduce((a, s) => a + s.w, 0) + Math.max(0, sizes.length - 1) * gap;
    innerH = Math.max(...sizes.map(s => s.h));
    let curX = -innerW / 2;
    memberNodes.forEach((n, i) => {
      offsets.set(n.id, { dx: Math.round(curX + sizes[i].w / 2), dy: 0 });
      curX += sizes[i].w + gap;
    });
  }
  return { offsets, innerW, innerH, boxW: Math.round(innerW + 26), boxH: Math.round(innerH + 34) };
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
  if (shape === 'pill') {
    const r = b, rectHalfW = Math.max(0, a - r);
    const tx = Math.abs(ux) > 1e-6 ? a / Math.abs(ux) : Infinity;
    const ty = Math.abs(uy) > 1e-6 ? b / Math.abs(uy) : Infinity;
    const tBox = Math.min(tx, ty);
    if (Math.abs(ux * tBox) <= rectHalfW) return tBox;
    const cx = ux >= 0 ? rectHalfW : -rectHalfW;
    const B = -2 * (ux * cx), C = cx * cx - r * r;
    return (-B + Math.sqrt(Math.max(0, B * B - 4 * C))) / 2;
  }
  const r = shape === 'double' ? 10 : 8;
  const tx = Math.abs(ux) > 1e-6 ? a / Math.abs(ux) : Infinity;
  const ty = Math.abs(uy) > 1e-6 ? b / Math.abs(uy) : Infinity;
  const tBox = Math.min(tx, ty);
  const ix = Math.abs(ux * tBox), iy = Math.abs(uy * tBox);
  if (ix > a - r && iy > b - r) {
    const cx = (ux >= 0 ? 1 : -1) * (a - r), cy = (uy >= 0 ? 1 : -1) * (b - r);
    const B = -2 * (ux * cx + uy * cy), C = cx * cx + cy * cy - r * r;
    return (-B + Math.sqrt(Math.max(0, B * B - 4 * C))) / 2;
  }
  return tBox;
}

/* --- Topology Analysis & 5 Layout Algorithms --- */
function findConnectedComponents(nodes, edges) {
  const adj = new Map(nodes.map(n => [n.id, new Set()]));
  for (const e of edges) if (adj.has(e.source) && adj.has(e.target)) { adj.get(e.source).add(e.target); adj.get(e.target).add(e.source); }
  const visited = new Set(), comps = [];
  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    const ids = [], q = [n.id]; visited.add(n.id);
    while (q.length) {
      const c = q.shift(); ids.push(c);
      for (const nx of adj.get(c)) if (!visited.has(nx)) { visited.add(nx); q.push(nx); }
    }
    const set = new Set(ids);
    comps.push({ nodes: nodes.filter(x => set.has(x.id)), edges: edges.filter(e => set.has(e.source) && set.has(e.target)) });
  }
  comps.sort((a, b) => b.nodes.length - a.nodes.length);
  return comps;
}

function getDirectedPairs(edges) {
  const pairs = [];
  for (const e of edges) {
    if (e.source === e.target) continue;
    if (e.sourceEnd === 'none' && e.targetEnd !== 'none') pairs.push([e.source, e.target]);
    else if (e.sourceEnd !== 'none' && e.targetEnd === 'none') pairs.push([e.target, e.source]);
    else if (e.sourceEnd !== 'none' && e.targetEnd !== 'none') { pairs.push([e.source, e.target]); pairs.push([e.target, e.source]); }
  }
  return pairs;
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
  const N = nodes.length, E = edges.length;
  if (!N) return { N: 0, E: 0, components: 0, depth: 0, maxLayerWidth: 0, cycleRatio: 0, maxDeg: 0, avgDeg: 0, topHubShare: 0, hubNode: null, recommended: 'hierarchical_tb', reason: '空白白板，默认准备经典垂直信号通路排版。' };
  const comps = findConnectedComponents(nodes, edges);
  const main = comps[0], nMain = main.nodes.length;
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
  const sccs = tarjanSCC(main.nodes.map(n => n.id), getDirectedPairs(main.edges));
  const cycleRatio = nMain ? sccs.filter(c => c.length >= 2).reduce((a, c) => a + c.length, 0) / nMain : 0;
  const { depth, maxLayerWidth } = computeRanks(main.nodes, main.edges);

  let recommended = 'hierarchical_tb', reason = '';
  if (N <= 2) {
    recommended = 'hierarchical_tb'; reason = '当前因子较少，采用简洁的自上而下通路排版。';
  } else if (nMain >= 3 && nMain <= 10 && cycleRatio >= 0.55 && avgDeg >= 1.75) {
    recommended = 'circular'; reason = `检测到强相互调控/反馈回路（${Math.round(cycleRatio * 100)}% 因子处于环路中），环形排版最清晰呈现振荡与拮抗。`;
  } else if (nMain >= 6 && maxDeg >= 4 && ((depth <= 4 && topHubShare >= 0.55) || (depth <= 3 && maxDeg >= 5 && leafRatio >= 0.52))) {
    recommended = 'radial'; reason = `检测到核心调控枢纽「${hubNode.label}」（连接 ${maxDeg} 个因子），放射状排版突出中心且避免层级过宽。`;
  } else if ((nMain >= 10 && cycleRatio >= 0.30 && avgDeg >= 2.15) || (nMain >= 13 && avgDeg >= 2.7) || (cycleRatio >= 0.45 && nMain > 10)) {
    recommended = 'force'; reason = `检测到多分支交叉互作与复杂反馈网络（${nMain} 个核心因子，平均连接度 ${avgDeg.toFixed(1)}），力导向排版有效降低交叉。`;
  } else if (depth >= 6 && (depth / Math.max(maxLayerWidth, 1) >= 2.2)) {
    recommended = 'hierarchical_lr'; reason = `检测到较长的多级信号级联（深度 ${depth} 层、最宽 ${maxLayerWidth} 节点），横向通路流更契合宽屏阅读。`;
  } else {
    recommended = 'hierarchical_tb'; reason = `检测到清晰的上下游层级调控结构（深度 ${depth} 层、环路占比 ${Math.round(cycleRatio * 100)}%），经典垂直通路排版最直观。`;
  }
  return { N, E, components: comps.length, depth, maxLayerWidth, cycleRatio, maxDeg, avgDeg, topHubShare, hubNode, recommended, reason };
}

function resolveBoxCollisions(nodes, positions, pad = 28) {
  const pos = new Map([...positions.entries()].map(([id, p]) => [id, { x: p.x, y: p.y }]));
  const sizes = new Map(nodes.map(n => [n.id, getNodeSize(n)]));
  for (let it = 0; it < 40; it++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i].id, b = nodes[j].id, pa = pos.get(a), pb = pos.get(b), sa = sizes.get(a), sb = sizes.get(b);
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const ox = (sa.w + sb.w) / 2 + pad - Math.abs(dx), oy = (sa.h + sb.h) / 2 + pad - Math.abs(dy);
      if (ox > 0 && oy > 0) {
        moved = true;
        if (ox < oy) { const push = (ox / 2 + 1) * (dx >= 0 ? 1 : -1); pa.x -= push; pb.x += push; }
        else { const push = (oy / 2 + 1) * (dy >= 0 ? 1 : -1); pa.y -= push; pb.y += push; }
      }
    }
    if (!moved) break;
  }
  return pos;
}

function layoutHierarchicalComponent(nodes, edges, horizontal = false) {
  if (nodes.length === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const { rank, layers, dagEdges } = computeRanks(nodes, edges);
  let dSeq = 0;
  const layerNodes = layers.map(l => [...l]);
  const adjDown = new Map(), adjUp = new Map();
  const ens = id => { if (!adjDown.has(id)) adjDown.set(id, []); if (!adjUp.has(id)) adjUp.set(id, []); };
  nodes.forEach(n => ens(n.id));
  for (const de of dagEdges) {
    const ru = rank.get(de.u), rv = rank.get(de.v);
    if (ru >= rv) continue;
    let prev = de.u;
    for (let r = ru + 1; r < rv; r++) {
      const dId = '__d' + (dSeq++); ens(dId); layerNodes[r].push(dId);
      adjDown.get(prev).push(dId); adjUp.get(dId).push(prev); prev = dId;
    }
    adjDown.get(prev).push(de.v); adjUp.get(de.v).push(prev);
  }
  const countPairCross = (uL, lL) => {
    const posL = new Map(lL.map((id, i) => [id, i])), ep = [];
    uL.forEach((u, ui) => { for (const v of (adjDown.get(u) || [])) if (posL.has(v)) ep.push([ui, posL.get(v)]); });
    let c = 0;
    for (let i = 0; i < ep.length; i++) for (let j = i + 1; j < ep.length; j++) if ((ep[i][0] - ep[j][0]) * (ep[i][1] - ep[j][1]) < 0) c++;
    return c;
  };
  const totCross = arr => { let c = 0; for (let r = 0; r < arr.length - 1; r++) c += countPairCross(arr[r], arr[r + 1]); return c; };
  let bestOrder = layerNodes.map(l => [...l]), bestCross = totCross(bestOrder);
  for (let iter = 0; iter < 12; iter++) {
    for (let r = 1; r < layerNodes.length; r++) {
      const pm = new Map(layerNodes[r - 1].map((id, i) => [id, i])), ci = new Map(layerNodes[r].map((id, i) => [id, i]));
      layerNodes[r].sort((a, b) => {
        const pa = (adjUp.get(a) || []).filter(x => pm.has(x)), pb = (adjUp.get(b) || []).filter(x => pm.has(x));
        const ba = pa.length ? pa.reduce((s, x) => s + pm.get(x), 0) / pa.length : ci.get(a);
        const bb = pb.length ? pb.reduce((s, x) => s + pm.get(x), 0) / pb.length : ci.get(b);
        return ba !== bb ? ba - bb : ci.get(a) - ci.get(b);
      });
    }
    for (let r = layerNodes.length - 2; r >= 0; r--) {
      const nm = new Map(layerNodes[r + 1].map((id, i) => [id, i])), ci = new Map(layerNodes[r].map((id, i) => [id, i]));
      layerNodes[r].sort((a, b) => {
        const na = (adjDown.get(a) || []).filter(x => nm.has(x)), nb = (adjDown.get(b) || []).filter(x => nm.has(x));
        const ba = na.length ? na.reduce((s, x) => s + nm.get(x), 0) / na.length : ci.get(a);
        const bb = nb.length ? nb.reduce((s, x) => s + nm.get(x), 0) / nb.length : ci.get(b);
        return ba !== bb ? ba - bb : ci.get(a) - ci.get(b);
      });
    }
    for (let r = 0; r < layerNodes.length; r++) for (let i = 0; i < layerNodes[r].length - 1; i++) {
      const bef = (r > 0 ? countPairCross(layerNodes[r - 1], layerNodes[r]) : 0) + (r < layerNodes.length - 1 ? countPairCross(layerNodes[r], layerNodes[r + 1]) : 0);
      [layerNodes[r][i], layerNodes[r][i + 1]] = [layerNodes[r][i + 1], layerNodes[r][i]];
      const aft = (r > 0 ? countPairCross(layerNodes[r - 1], layerNodes[r]) : 0) + (r < layerNodes.length - 1 ? countPairCross(layerNodes[r], layerNodes[r + 1]) : 0);
      if (aft >= bef) [layerNodes[r][i], layerNodes[r][i + 1]] = [layerNodes[r][i + 1], layerNodes[r][i]];
    }
    const c = totCross(layerNodes);
    if (c < bestCross) { bestCross = c; bestOrder = layerNodes.map(l => [...l]); }
    if (bestCross === 0 && iter >= 2) break;
  }
  const getSpan = id => id.startsWith('__d') ? 24 : (horizontal ? getNodeSize(nodeMap.get(id)).h : getNodeSize(nodeMap.get(id)).w);
  const gapIn = horizontal ? 46 : 62, gapBet = horizontal ? 188 : 126;
  const sec = new Map();
  for (const layer of bestOrder) {
    const sp = layer.map(getSpan);
    let cur = -(sp.reduce((a, b) => a + b, 0) + Math.max(0, layer.length - 1) * gapIn) / 2;
    layer.forEach((id, i) => { sec.set(id, cur + sp[i] / 2); cur += sp[i] + gapIn; });
  }
  const maxWLen = bestOrder.reduce((m, l) => Math.max(m, l.length), 0);
  for (let pass = 0; pass < 10; pass++) {
    const down = pass % 2 === 0;
    for (let r = down ? 1 : bestOrder.length - 2; r !== (down ? bestOrder.length : -1); r += (down ? 1 : -1)) {
      const layer = bestOrder[r];
      for (const id of layer) {
        const nb = [...(adjUp.get(id) || []), ...(adjDown.get(id) || [])].filter(x => sec.has(x));
        if (nb.length) sec.set(id, sec.get(id) * 0.35 + (nb.reduce((s, x) => s + sec.get(x), 0) / nb.length) * 0.65);
      }
      for (let i = 1; i < layer.length; i++) {
        const md = (getSpan(layer[i - 1]) + getSpan(layer[i])) / 2 + gapIn;
        if (sec.get(layer[i]) < sec.get(layer[i - 1]) + md) sec.set(layer[i], sec.get(layer[i - 1]) + md);
      }
      if (layer.length === maxWLen && layer.length > 0) {
        const mid = (sec.get(layer[0]) - getSpan(layer[0]) / 2 + sec.get(layer[layer.length - 1]) + getSpan(layer[layer.length - 1]) / 2) / 2;
        layer.forEach(id => sec.set(id, sec.get(id) - mid));
      }
    }
  }
  const positions = new Map(), totP = (bestOrder.length - 1) * gapBet;
  bestOrder.forEach((layer, r) => {
    const pri = r * gapBet - totP / 2;
    layer.forEach(id => { if (!id.startsWith('__d')) positions.set(id, horizontal ? { x: pri, y: sec.get(id) } : { x: sec.get(id), y: pri }); });
  });
  return positions;
}

function layoutRadialComponent(nodes, edges) {
  if (nodes.length === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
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
    const isDn = id => edges.some(e => e.source === hub.id && e.target === id && e.targetEnd !== 'none' && e.sourceEnd === 'none');
    const up = rings[1].filter(n => isUp(n.id)), dn = rings[1].filter(n => isDn(n.id) && !isUp(n.id));
    const oth = rings[1].filter(n => !isUp(n.id) && !isDn(n.id));
    const ord = [...up, ...oth, ...dn], rx = Math.max(195, ord.length * 32), ry = Math.max(145, ord.length * 24);
    const startA = -Math.PI / 2 - ((up.length - 1) * (Math.PI * 2 / ord.length)) / 2;
    ord.forEach((n, i) => { const a = startA + (i * Math.PI * 2) / ord.length; ang.set(n.id, a); pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
  }
  for (let r = 2; r < rings.length; r++) {
    const rx = 195 + (r - 1) * 165, ry = 145 + (r - 1) * 125;
    const des = rings[r].sort((a, b) => (ang.get(par.get(a.id)) ?? 0) - (ang.get(par.get(b.id)) ?? 0)).map(n => ({ n, a: ang.get(par.get(n.id)) ?? 0 }));
    const minStep = Math.max(0.32, (Math.PI * 2) / Math.max(rings[r].length * 1.4, 8));
    for (let i = 1; i < des.length; i++) if (des[i].a - des[i - 1].a < minStep) des[i].a = des[i - 1].a + minStep;
    des.forEach(({ n, a }) => { ang.set(n.id, a); pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
  }
  return resolveBoxCollisions(nodes, pos, 26);
}

function layoutCircularComponent(nodes, edges) {
  const n = nodes.length;
  if (n === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  const adj = new Map(nodes.map(x => [x.id, new Set()]));
  for (const e of edges) if (e.source !== e.target) { adj.get(e.source).add(e.target); adj.get(e.target).add(e.source); }
  const init = [...nodes].sort((a, b) => (NODE_TYPES[a.type]?.tier ?? 3) - (NODE_TYPES[b.type]?.tier ?? 3));
  const ord = [init[0]], used = new Set([init[0].id]);
  while (ord.length < n) {
    const last = ord[ord.length - 1];
    const nxt = init.find(c => !used.has(c.id) && adj.get(last.id).has(c.id)) || init.find(c => !used.has(c.id));
    ord.push(nxt); used.add(nxt.id);
  }
  const scoreOrder = arr => {
    const pm = new Map(arr.map((x, i) => [x.id, i]));
    return edges.reduce((s, e) => { if (e.source === e.target) return s; const d = Math.abs(pm.get(e.source) - pm.get(e.target)); const a = Math.min(d, n - d); return s + a * a; }, 0);
  };
  let best = scoreOrder(ord);
  for (let it = 0; it < 40; it++) {
    let imp = false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      [ord[i], ord[j]] = [ord[j], ord[i]];
      const sc = scoreOrder(ord); if (sc < best) { best = sc; imp = true; } else [ord[i], ord[j]] = [ord[j], ord[i]];
    }
    if (!imp) break;
  }
  const rx = Math.max(155, n * 38), ry = Math.max(120, n * 27), pos = new Map();
  ord.forEach((nd, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; pos.set(nd.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
  return resolveBoxCollisions(nodes, pos, 28);
}

function layoutForceComponent(nodes, edges) {
  const n = nodes.length;
  if (n === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  const { rank, depth } = computeRanks(nodes, edges);
  const pos = new Map(), k = Math.max(122, Math.min(158, 112 + Math.sqrt(n) * 9));
  nodes.forEach((nd, idx) => {
    const r = rank.get(nd.id) || 0, a = (idx * 2.399963) % (Math.PI * 2);
    const spread = 55 + Math.sqrt(idx + 1) * 42;
    pos.set(nd.id, { x: Math.cos(a) * spread * 1.25, y: ((r / Math.max(1, depth - 1)) - 0.5) * Math.max(180, depth * 64) + Math.sin(a) * 28 });
  });
  for (let iter = 0; iter < 260; iter++) {
    const temp = (1 - iter / 260) * 22 + 0.8, disp = new Map(nodes.map(nd => [nd.id, { x: 0, y: 0 }]));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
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
      if (!pu || !pv) continue;
      const dx = pv.x - pu.x, dy = pv.y - pu.y, dist = Math.hypot(dx, dy) || 0.5;
      const ideal = k * 0.88;
      const force = ((dist - ideal) * 0.72) + (dist > ideal * 1.6 ? (dist - ideal * 1.6) * 0.9 : 0);
      disp.get(e.source).x += (dx / dist) * force; disp.get(e.source).y += (dy / dist) * force;
      disp.get(e.target).x -= (dx / dist) * force; disp.get(e.target).y -= (dy / dist) * force;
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

function layoutFocusCentricComponent(nodes, edges) {
  const focusNodes = nodes.filter(n => getNodeFocusLevel(n) > 0);
  if (!focusNodes.length) return layoutRadialComponent(nodes, edges);
  if (nodes.length === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);

  const adj = new Map(nodes.map(n => [n.id, new Set()]));
  for (const e of edges) {
    if (e.source !== e.target && adj.has(e.source) && adj.has(e.target)) {
      adj.get(e.source).add(e.target);
      adj.get(e.target).add(e.source);
    }
  }

  // Case 1: Single focused factor -> dead center at (0, 0), upstream above, downstream below
  if (focusNodes.length === 1) {
    const center = focusNodes[0];
    const dist = new Map([[center.id, 0]]), par = new Map(), q = [center.id];
    while (q.length) {
      const u = q.shift();
      for (const v of adj.get(u)) if (!dist.has(v)) { dist.set(v, dist.get(u) + 1); par.set(v, u); q.push(v); }
    }
    const maxR = Math.max(1, ...dist.values());
    const rings = Array.from({ length: maxR + 1 }, () => []);
    for (const n of nodes) rings[dist.get(n.id) ?? maxR].push(n);

    const pos = new Map([[center.id, { x: 0, y: 0 }]]), ang = new Map([[center.id, 0]]);
    if (rings[1]?.length) {
      const isUp = id => edges.some(e => e.source === id && e.target === center.id && e.targetEnd !== 'none' && e.sourceEnd === 'none');
      const isDn = id => edges.some(e => e.source === center.id && e.target === id && e.targetEnd !== 'none' && e.sourceEnd === 'none');
      const up = rings[1].filter(n => isUp(n.id));
      const dn = rings[1].filter(n => isDn(n.id) && !isUp(n.id));
      const oth = rings[1].filter(n => !isUp(n.id) && !isDn(n.id));
      const ord = [...up, ...oth, ...dn];
      const rx = Math.max(188, ord.length * 32), ry = Math.max(142, ord.length * 24);
      const startA = -Math.PI / 2 - ((up.length - 1) * (Math.PI * 2 / ord.length)) / 2;
      ord.forEach((n, i) => {
        const a = startA + (i * Math.PI * 2) / ord.length;
        ang.set(n.id, a);
        pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry });
      });
    }
    for (let r = 2; r < rings.length; r++) {
      const rx = 188 + (r - 1) * 160, ry = 142 + (r - 1) * 124;
      const des = rings[r].sort((a, b) => (ang.get(par.get(a.id)) ?? 0) - (ang.get(par.get(b.id)) ?? 0)).map(n => ({ n, a: ang.get(par.get(n.id)) ?? 0 }));
      const minStep = Math.max(0.32, (Math.PI * 2) / Math.max(rings[r].length * 1.4, 8));
      for (let i = 1; i < des.length; i++) if (des[i].a - des[i - 1].a < minStep) des[i].a = des[i - 1].a + minStep;
      des.forEach(({ n, a }) => { ang.set(n.id, a); pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
    }
    const resolved = resolveBoxCollisions(nodes, pos, 28);
    // Keep the focused center anchored strictly at (0, 0)
    const cp = resolved.get(center.id) || { x: 0, y: 0 };
    for (const p of resolved.values()) { p.x = Math.round(p.x - cp.x); p.y = Math.round(p.y - cp.y); }
    return resolved;
  }

  // Case 2: Multiple focused factors -> each is a local cluster center; higher focusLevel = more globally central!
  const focusIds = new Set(focusNodes.map(n => n.id));
  const bfsFrom = startId => {
    const d = new Map([[startId, 0]]), q = [startId];
    while (q.length) {
      const u = q.shift();
      for (const v of adj.get(u)) if (!d.has(v)) { d.set(v, d.get(u) + 1); q.push(v); }
    }
    return d;
  };
  const distMaps = new Map(focusNodes.map(f => [f.id, bfsFrom(f.id)]));
  const clusters = new Map(focusNodes.map(f => [f.id, []]));

  // Assign each non-focused node to its closest focus center (higher focusLevel wins ties)
  for (const n of nodes) {
    if (focusIds.has(n.id)) continue;
    let bestF = focusNodes[0], bestScore = Infinity;
    for (const f of focusNodes) {
      const rawD = distMaps.get(f.id).get(n.id) ?? 99;
      const sc = rawD - getNodeFocusLevel(f) * 0.15;
      if (sc < bestScore) { bestScore = sc; bestF = f; }
    }
    clusters.get(bestF.id).push(n);
  }

  // Group focus centers into tiers sorted descending by focusLevel (3 -> 2 -> 1)
  const tierLevels = [...new Set(focusNodes.map(f => getNodeFocusLevel(f)))].sort((a, b) => b - a);
  const tiers = tierLevels.map(lv => focusNodes.filter(f => getNodeFocusLevel(f) === lv));
  const clusterRadius = f => {
    const cnt = clusters.get(f.id).length;
    return cnt === 0 ? 74 : Math.min(200, 118 + cnt * 15);
  };

  const pos = new Map();
  const centerAngles = new Map();
  let curRingR = 0;

  tiers.forEach((tier, tIdx) => {
    if (tIdx === 0 && tier.length === 1) {
      // Unique highest-level focus factor sits dead center at (0, 0)!
      pos.set(tier[0].id, { x: 0, y: 0 });
      centerAngles.set(tier[0].id, 0);
      curRingR = clusterRadius(tier[0]) + 70;
    } else if (tIdx === 0 && tier.length === 2) {
      const sep = Math.max(185, (clusterRadius(tier[0]) + clusterRadius(tier[1])) * 0.72);
      pos.set(tier[0].id, { x: -sep, y: 0 }); centerAngles.set(tier[0].id, Math.PI);
      pos.set(tier[1].id, { x: sep, y: 0 });  centerAngles.set(tier[1].id, 0);
      curRingR = sep + Math.max(clusterRadius(tier[0]), clusterRadius(tier[1])) + 55;
    } else {
      const maxSubR = Math.max(...tier.map(clusterRadius));
      const ringR = tIdx === 0
        ? Math.max(200, (tier.length * (maxSubR * 1.15)) / Math.PI)
        : Math.max(curRingR + maxSubR * 0.78, 255 + (tIdx - 1) * 195);
      const rx = ringR * 1.16, ry = ringR * 0.90;
      const phase = tIdx % 2 === 0 ? -Math.PI / 2 : -Math.PI / 2 + Math.PI / Math.max(2, tier.length);
      tier.forEach((f, i) => {
        const a = phase + (i * Math.PI * 2) / tier.length;
        centerAngles.set(f.id, a);
        pos.set(f.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry });
      });
      curRingR = ringR + maxSubR + 55;
    }
  });

  // Fan each focus center's local satellites around it
  for (const f of focusNodes) {
    const sats = clusters.get(f.id);
    if (!sats.length) continue;
    const cp = pos.get(f.id);
    const isOrigin = Math.hypot(cp.x, cp.y) < 10;
    // Sort satellites by distance from f so direct neighbors sit closest
    sats.sort((a, b) => (distMaps.get(f.id).get(a.id) ?? 9) - (distMaps.get(f.id).get(b.id) ?? 9));

    if (isOrigin) {
      const rx = Math.max(150, sats.length * 26), ry = Math.max(118, sats.length * 20);
      sats.forEach((s, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / sats.length;
        pos.set(s.id, { x: cp.x + Math.cos(a) * rx, y: cp.y + Math.sin(a) * ry });
      });
    } else {
      const outA = Math.atan2(cp.y, cp.x);
      const spread = sats.length === 1 ? 0 : Math.min(Math.PI * 1.25, 0.55 + (sats.length - 1) * 0.34);
      const rad = Math.max(132, 112 + sats.length * 12);
      sats.forEach((s, i) => {
        const frac = sats.length === 1 ? 0 : (i / (sats.length - 1) - 0.5);
        const a = outA + frac * spread;
        const dBoost = Math.max(0, ((distMaps.get(f.id).get(s.id) ?? 1) - 1)) * 52;
        pos.set(s.id, { x: cp.x + Math.cos(a) * (rad + dBoost), y: cp.y + Math.sin(a) * (rad + dBoost) * 0.86 });
      });
    }
  }

  const resolved = resolveBoxCollisions(nodes, pos, 28);
  // If there is a unique highest-level focus factor, keep it anchored cleanly at (0, 0)
  if (tiers[0].length === 1) {
    const mp = resolved.get(tiers[0][0].id) || { x: 0, y: 0 };
    for (const p of resolved.values()) { p.x = Math.round(p.x - mp.x); p.y = Math.round(p.y - mp.y); }
  }
  return resolved;
}

function runSingleComponentLayout(nodes, edges, mode) {
  if (nodes.length === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  if (mode === 'focus_centric') return layoutFocusCentricComponent(nodes, edges);
  if (mode === 'hierarchical_tb') return layoutHierarchicalComponent(nodes, edges, false);
  if (mode === 'hierarchical_lr') return layoutHierarchicalComponent(nodes, edges, true);
  if (mode === 'radial') return layoutRadialComponent(nodes, edges);
  if (mode === 'circular') return layoutCircularComponent(nodes, edges);
  return layoutForceComponent(nodes, edges);
}

function runLayoutWithComplexes(nodes, edges, mode, complexes = []) {
  if (!nodes.length) return new Map();
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const activeComplexes = [];
  const memberToSuper = new Map();
  for (const c of (complexes || [])) {
    const members = (c.memberIds || []).map(id => nodeMap.get(id)).filter(Boolean);
    if (members.length >= 2) {
      const superId = `__cpx_${c.id}`;
      const geom = computeComplexDockGeometry(members, c.orientation || 'horizontal');
      const maxFocus = members.reduce((m, n) => Math.max(m, getNodeFocusLevel(n)), 0);
      const superNode = {
        id: superId,
        label: c.name || members.map(m => m.label).join('–'),
        type: 'protein',
        focusLevel: maxFocus,
        highlighted: maxFocus > 0,
        _overrideSize: { w: geom.boxW, h: geom.boxH }
      };
      activeComplexes.push({ c, members, superId, superNode, geom });
      for (const m of members) memberToSuper.set(m.id, superId);
    }
  }
  if (!activeComplexes.length) return runSingleComponentLayout(nodes, edges, mode);

  const macroNodes = [];
  for (const n of nodes) if (!memberToSuper.has(n.id)) macroNodes.push(n);
  for (const ac of activeComplexes) macroNodes.push(ac.superNode);

  const macroEdges = [], seenEdge = new Set();
  for (const e of edges) {
    const su = memberToSuper.get(e.source) || e.source;
    const sv = memberToSuper.get(e.target) || e.target;
    if (su === sv) continue;
    const k = `${su}->${sv}:${e.sourceEnd}:${e.targetEnd}`;
    if (seenEdge.has(k)) continue;
    seenEdge.add(k);
    macroEdges.push({ ...e, source: su, target: sv });
  }

  const macroPos = runSingleComponentLayout(macroNodes, macroEdges, mode);
  const out = new Map();
  for (const n of nodes) {
    if (!memberToSuper.has(n.id)) out.set(n.id, macroPos.get(n.id) || { x: 0, y: 0 });
  }
  for (const ac of activeComplexes) {
    const cp = macroPos.get(ac.superId) || { x: 0, y: 0 };
    for (const m of ac.members) {
      const off = ac.geom.offsets.get(m.id) || { dx: 0, dy: 0 };
      out.set(m.id, { x: Math.round(cp.x + off.dx), y: Math.round(cp.y + off.dy) });
    }
  }
  return out;
}

function computeGroupBoxFromNodes(group, memberNodes, posMap) {
  const titleW = estimateTextWidth(group.title || '网络区块') + 76;
  const noteW = group.note ? estimateTextWidth(group.note) * 0.8 + 44 : 0;
  const headerH = group.note ? 48 : 34;
  if (group.collapsed || !memberNodes.length) {
    const w = Math.max(196, Math.min(310, Math.round(Math.max(titleW, noteW))));
    const h = group.collapsed ? (group.note ? 68 : 54) : 96;
    return { w, h, headerH, minX: -w / 2, minY: -h / 2, localRel: new Map() };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of memberNodes) {
    const p = posMap.get(n.id) || { x: 0, y: 0 }, sz = getNodeSize(n);
    minX = Math.min(minX, p.x - sz.w / 2); maxX = Math.max(maxX, p.x + sz.w / 2);
    minY = Math.min(minY, p.y - sz.h / 2); maxY = Math.max(maxY, p.y + sz.h / 2);
  }
  const padX = 28, padBottom = 26, padTop = headerH + 22;
  const innerW = maxX - minX, innerH = maxY - minY;
  const w = Math.max(Math.round(innerW + padX * 2), Math.round(Math.max(titleW, noteW, 180)));
  const h = Math.round(innerH + padTop + padBottom);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const localRel = new Map();
  // Shift member nodes so they sit centered inside the body area below the header
  const bodyOffsetY = (padTop - padBottom) / 2;
  for (const n of memberNodes) {
    const p = posMap.get(n.id) || { x: 0, y: 0 };
    localRel.set(n.id, { x: Math.round(p.x - cx), y: Math.round(p.y - cy + bodyOffsetY) });
  }
  return { w, h, headerH, localRel };
}

function layoutMacroBlocks(blocks, macroEdges, macroMode) {
  if (blocks.length === 0) return new Map();
  if (blocks.length === 1) return new Map([[blocks[0].id, { x: 0, y: 0 }]]);
  // Build proxy nodes for macro ranking / ordering
  const proxyNodes = blocks.map(b => ({ id: b.id, label: b.title || b.id, type: 'gene' }));
  let pos = new Map();
  if (macroMode === 'focus_centric') {
    // Place highest-focus blocks at the global center (0, 0), lower-focus blocks concentrically around!
    const sorted = [...blocks].sort((a, b) => (b.focusLevel || 0) - (a.focusLevel || 0));
    const topLv = sorted[0]?.focusLevel || 0;
    const topBlocks = sorted.filter(b => (b.focusLevel || 0) === topLv && topLv > 0);
    const restBlocks = sorted.filter(b => !topBlocks.includes(b));
    if (topBlocks.length === 1) {
      pos.set(topBlocks[0].id, { x: 0, y: 0 });
      const baseR = Math.max(topBlocks[0].w, topBlocks[0].h) * 0.58 + 150;
      restBlocks.forEach((b, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / Math.max(1, restBlocks.length);
        const r = baseR + Math.max(b.w, b.h) * 0.42;
        pos.set(b.id, { x: Math.cos(a) * r * 1.15, y: Math.sin(a) * r * 0.92 });
      });
    } else if (topBlocks.length >= 2) {
      const rIn = Math.max(210, Math.max(...topBlocks.map(b => b.w)) * 0.68);
      topBlocks.forEach((b, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / topBlocks.length;
        pos.set(b.id, { x: Math.cos(a) * rIn * 1.15, y: Math.sin(a) * rIn * 0.88 });
      });
      const rOut = rIn + Math.max(...blocks.map(b => Math.max(b.w, b.h))) * 0.85 + 90;
      restBlocks.forEach((b, i) => {
        const a = (i * Math.PI * 2) / Math.max(1, restBlocks.length);
        pos.set(b.id, { x: Math.cos(a) * rOut * 1.15, y: Math.sin(a) * rOut * 0.9 });
      });
    } else {
      const n = blocks.length;
      const rx = Math.max(260, n * 90), ry = Math.max(200, n * 68);
      blocks.forEach((b, i) => { const a = -Math.PI / 2 + (i * Math.PI * 2) / n; pos.set(b.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
    }
  } else if (macroMode === 'circular') {
    const n = blocks.length;
    const maxW = Math.max(...blocks.map(b => b.w)), maxH = Math.max(...blocks.map(b => b.h));
    const rx = Math.max(240, (n * (maxW * 0.65)) / (2 * Math.PI) + maxW * 0.45);
    const ry = Math.max(190, (n * (maxH * 0.65)) / (2 * Math.PI) + maxH * 0.45);
    blocks.forEach((b, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      pos.set(b.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry });
    });
  } else {
    const horiz = macroMode === 'hierarchical_lr';
    const { layers } = computeRanks(proxyNodes, macroEdges);
    const gapIn = 78, gapBet = 92;
    const blockMap = new Map(blocks.map(b => [b.id, b]));
    let priCursor = 0;
    const layerCoords = [];
    for (const layer of layers) {
      const spans = layer.map(id => horiz ? blockMap.get(id).h : blockMap.get(id).w);
      const thick = Math.max(...layer.map(id => horiz ? blockMap.get(id).w : blockMap.get(id).h));
      const totalSec = spans.reduce((a, b) => a + b, 0) + Math.max(0, layer.length - 1) * gapIn;
      let secCursor = -totalSec / 2;
      const priCenter = priCursor + thick / 2;
      layer.forEach((id, i) => {
        const secCenter = secCursor + spans[i] / 2;
        pos.set(id, horiz ? { x: priCenter, y: secCenter } : { x: secCenter, y: priCenter });
        secCursor += spans[i] + gapIn;
      });
      layerCoords.push(priCenter);
      priCursor += thick + gapBet;
    }
  }
  // Guarantee zero block-to-block overlap using exact block {w, h}!
  const pad = 64;
  for (let iter = 0; iter < 40; iter++) {
    let moved = false;
    for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i], b = blocks[j], pa = pos.get(a.id), pb = pos.get(b.id);
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const ox = (a.w + b.w) / 2 + pad - Math.abs(dx), oy = (a.h + b.h) / 2 + pad - Math.abs(dy);
      if (ox > 0 && oy > 0) {
        moved = true;
        if (ox < oy) { const p = (ox / 2 + 2) * (dx >= 0 ? 1 : -1); pa.x -= p; pb.x += p; }
        else { const p = (oy / 2 + 2) * (dy >= 0 ? 1 : -1); pa.y -= p; pb.y += p; }
      }
    }
    if (!moved) break;
  }
  // Anchor unique top-focus block at (0,0) in focus_centric mode; otherwise center bounding box
  if (macroMode === 'focus_centric') {
    const sorted = [...blocks].sort((a, b) => (b.focusLevel || 0) - (a.focusLevel || 0));
    const topLv = sorted[0]?.focusLevel || 0;
    const topBlocks = sorted.filter(b => (b.focusLevel || 0) === topLv && topLv > 0);
    if (topBlocks.length === 1) {
      const tp = pos.get(topBlocks[0].id) || { x: 0, y: 0 };
      for (const p of pos.values()) { p.x = Math.round(p.x - tp.x); p.y = Math.round(p.y - tp.y); }
      return pos;
    }
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of blocks) {
    const p = pos.get(b.id);
    x0 = Math.min(x0, p.x - b.w / 2); x1 = Math.max(x1, p.x + b.w / 2);
    y0 = Math.min(y0, p.y - b.h / 2); y1 = Math.max(y1, p.y + b.h / 2);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  for (const p of pos.values()) { p.x = Math.round(p.x - cx); p.y = Math.round(p.y - cy); }
  return pos;
}

function computeGraphLayout(graph, overrideMode = null) {
  pruneComplexes(graph);
  const groups = graph.groups || [];
  const groupEdges = graph.groupEdges || [];
  const complexes = graph.complexes || [];

  // Two-level compound layout when network blocks exist!
  if (groups.length > 0) {
    const macroBlocks = [];
    const groupData = new Map();

    // 1. Independently lay out each block's internal sub-network
    for (const g of groups) {
      const mNodes = graph.nodes.filter(n => n.groupId === g.id);
      const mIdSet = new Set(mNodes.map(n => n.id));
      const mEdges = graph.edges.filter(e => mIdSet.has(e.source) && mIdSet.has(e.target));
      const gAnalysis = analyzeTopology(mNodes, mEdges);
      const maxFocus = mNodes.reduce((m, n) => Math.max(m, getNodeFocusLevel(n)), 0);
      const useFocusInGroup = (overrideMode === 'focus_centric' || graph.layoutMode === 'focus_centric') && maxFocus > 0;
      const gMode = useFocusInGroup ? 'focus_centric' : ((!g.layoutMode || g.layoutMode === 'auto') ? gAnalysis.recommended : g.layoutMode);
      const internalPos = mNodes.length ? runLayoutWithComplexes(mNodes, mEdges, gMode, complexes) : new Map();
      const box = computeGroupBoxFromNodes(g, mNodes, internalPos);
      groupData.set(g.id, { group: g, mNodes, box, internalMode: gMode });
      macroBlocks.push({ id: g.id, title: g.title, w: box.w, h: box.h, isGroup: true, focusLevel: maxFocus });
    }

    // 2. Pack any ungrouped nodes as separate macro components
    const ungroupedNodes = graph.nodes.filter(n => !n.groupId || !groupData.has(n.groupId));
    const ungroupedIds = new Set(ungroupedNodes.map(n => n.id));
    const ungroupedEdges = graph.edges.filter(e => ungroupedIds.has(e.source) && ungroupedIds.has(e.target));
    const looseBindEdges = [...ungroupedEdges];
    for (const c of complexes) {
      const ms = (c.memberIds || []).filter(id => ungroupedIds.has(id));
      for (let i = 1; i < ms.length; i++) looseBindEdges.push({ source: ms[0], target: ms[i], sourceEnd: 'none', targetEnd: 'none' });
    }
    const looseComps = findConnectedComponents(ungroupedNodes, looseBindEdges);
    const looseData = new Map();
    looseComps.forEach((comp, idx) => {
      const cId = `__loose_${idx}`;
      const cIds = new Set(comp.nodes.map(n => n.id));
      const realEdges = ungroupedEdges.filter(e => cIds.has(e.source) && cIds.has(e.target));
      const cAn = analyzeTopology(comp.nodes, realEdges);
      const cPos = runLayoutWithComplexes(comp.nodes, realEdges, cAn.recommended, complexes);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of comp.nodes) {
        const p = cPos.get(n.id), sz = getNodeSize(n);
        x0 = Math.min(x0, p.x - sz.w / 2); x1 = Math.max(x1, p.x + sz.w / 2);
        y0 = Math.min(y0, p.y - sz.h / 2); y1 = Math.max(y1, p.y + sz.h / 2);
      }
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const rel = new Map();
      for (const n of comp.nodes) { const p = cPos.get(n.id); rel.set(n.id, { x: Math.round(p.x - cx), y: Math.round(p.y - cy) }); }
      looseData.set(cId, { comp, rel });
      const looseFocus = comp.nodes.reduce((m, n) => Math.max(m, getNodeFocusLevel(n)), 0);
      macroBlocks.push({ id: cId, title: cId, w: Math.max(120, Math.round(x1 - x0)), h: Math.max(60, Math.round(y1 - y0)), isGroup: false, focusLevel: looseFocus });
    });

    // 3. Macro layout across all blocks using explicit groupEdges + cross-block edges
    const macroEdges = [...groupEdges];
    const nodeToMacro = new Map();
    for (const [gid, gd] of groupData) gd.mNodes.forEach(n => nodeToMacro.set(n.id, gid));
    for (const [cid, ld] of looseData) ld.comp.nodes.forEach(n => nodeToMacro.set(n.id, cid));
    for (const e of graph.edges) {
      const mu = nodeToMacro.get(e.source), mv = nodeToMacro.get(e.target);
      if (mu && mv && mu !== mv) macroEdges.push({ source: mu, target: mv, sourceEnd: e.sourceEnd, targetEnd: e.targetEnd });
    }
    const macroNodes = macroBlocks.map(b => ({ id: b.id, label: b.title, type: 'gene' }));
    const macroAnalysis = analyzeTopology(macroNodes, macroEdges);
    const activeMode = (overrideMode || graph.layoutMode) === 'auto'
      ? (macroAnalysis.recommended === 'force' || macroAnalysis.recommended === 'radial' ? 'hierarchical_tb' : macroAnalysis.recommended)
      : (overrideMode || graph.layoutMode);
    const macroPos = layoutMacroBlocks(macroBlocks, macroEdges, activeMode);

    const positions = new Map();
    const groupRects = new Map();
    for (const [gid, gd] of groupData) {
      const mp = macroPos.get(gid) || { x: 0, y: 0 };
      groupRects.set(gid, { x: mp.x, y: mp.y, w: gd.box.w, h: gd.box.h, headerH: gd.box.headerH });
      for (const [nid, rel] of gd.box.localRel) {
        positions.set(nid, { x: mp.x + rel.x, y: mp.y + rel.y });
      }
    }
    for (const [cid, ld] of looseData) {
      const mp = macroPos.get(cid) || { x: 0, y: 0 };
      for (const [nid, rel] of ld.rel) positions.set(nid, { x: mp.x + rel.x, y: mp.y + rel.y });
    }
    const baseAn = analyzeTopology(graph.nodes, graph.edges);
    baseAn.reason = `双层模块化排版（${groups.length} 个独立区块 + ${groupEdges.length} 条区块间关系），各区块内部自动择优、宏观采用${LAYOUT_META[activeMode]?.short || '层级'}排布。`;
    return { positions, groupRects, activeMode, analysis: baseAn };
  }

  // Standard single-level layout when no network blocks are defined
  const analysis = analyzeTopology(graph.nodes, graph.edges);
  const activeMode = (overrideMode || graph.layoutMode) === 'auto' ? analysis.recommended : (overrideMode || graph.layoutMode);
  if (!graph.nodes.length) return { positions: new Map(), groupRects: new Map(), activeMode, analysis };

  // Global focus-centric layout keeps the highest-level focus factor strictly anchored at (0, 0)
  if (activeMode === 'focus_centric' && graph.nodes.some(n => getNodeFocusLevel(n) > 0)) {
    const positions = runLayoutWithComplexes(graph.nodes, graph.edges, 'focus_centric', complexes);
    return { positions, groupRects: new Map(), activeMode, analysis };
  }

  // Keep complex members in the same connected component even without explicit edges between them
  const bindEdges = [...graph.edges];
  for (const c of complexes) {
    const ms = c.memberIds || [];
    for (let i = 1; i < ms.length; i++) bindEdges.push({ source: ms[0], target: ms[i], sourceEnd: 'none', targetEnd: 'none' });
  }
  const comps = findConnectedComponents(graph.nodes, bindEdges);
  const compLayouts = comps.map(comp => {
    const cIds = new Set(comp.nodes.map(n => n.id));
    const realEdges = graph.edges.filter(e => cIds.has(e.source) && cIds.has(e.target));
    const pos = runLayoutWithComplexes(comp.nodes, realEdges, activeMode, complexes);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of comp.nodes) {
      const p = pos.get(n.id), sz = getNodeSize(n);
      minX = Math.min(minX, p.x - sz.w / 2); maxX = Math.max(maxX, p.x + sz.w / 2);
      minY = Math.min(minY, p.y - sz.h / 2); maxY = Math.max(maxY, p.y + sz.h / 2);
    }
    return { pos, minX, minY, width: maxX - minX, height: maxY - minY };
  });
  const positions = new Map(), gap = 88, maxRowW = Math.max(900, compLayouts[0].width * 1.45);
  let curX = 0, curY = 0, rowH = 0;
  for (const cl of compLayouts) {
    if (curX > 0 && curX + cl.width > maxRowW) { curX = 0; curY += rowH + gap; rowH = 0; }
    for (const [id, p] of cl.pos) positions.set(id, { x: Math.round(p.x + curX - cl.minX), y: Math.round(p.y + curY - cl.minY) });
    curX += cl.width + gap; rowH = Math.max(rowH, cl.height);
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of positions.values()) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  for (const p of positions.values()) { p.x = Math.round(p.x - cx); p.y = Math.round(p.y - cy); }
  return { positions, groupRects: new Map(), activeMode, analysis };
}

function computeRectEdgeGeometry(edge, rectMap, allRects, parallelIndex, parallelCount) {
  const u = rectMap.get(edge.source), v = rectMap.get(edge.target);
  if (!u || !v || u.id === v.id) return null;
  const dx = v.x - u.x, dy = v.y - u.y, dist = Math.hypot(dx, dy) || 1, nx = -dy / dist, ny = dx / dist;
  let bend = 0;
  if (parallelCount > 1) {
    bend = (parallelIndex - (parallelCount - 1) / 2) * (u.id < v.id ? 1 : -1) * Math.min(88, Math.max(44, dist * 0.2));
  } else {
    const blockers = allRects.filter(w => {
      if (w.id === u.id || w.id === v.id) return false;
      const t = Math.max(0.1, Math.min(0.9, ((w.x - u.x) * dx + (w.y - u.y) * dy) / (dist * dist)));
      return Math.abs(u.x + t * dx - w.x) < w.w * 0.52 + 12 && Math.abs(u.y + t * dy - w.y) < w.h * 0.52 + 12;
    });
    if (blockers.length) {
      let avgDot = 0;
      for (const b of blockers) avgDot += (b.x - (u.x + v.x) / 2) * nx + (b.y - (u.y + v.y) / 2) * ny;
      bend = (avgDot >= 0 ? -1 : 1) * Math.min(160, Math.max(82, dist * 0.28));
    }
  }
  const cx = (u.x + v.x) / 2 + nx * bend, cy = (u.y + v.y) / 2 + ny * bend;
  const rectRayDist = (box, rx, ry) => {
    const l = Math.hypot(rx, ry) || 1, ux = rx / l, uy = ry / l;
    const tx = Math.abs(ux) > 1e-6 ? (box.w / 2) / Math.abs(ux) : Infinity;
    const ty = Math.abs(uy) > 1e-6 ? (box.h / 2) / Math.abs(uy) : Infinity;
    return Math.min(tx, ty);
  };
  const duX = cx - u.x, duY = cy - u.y, duL = Math.hypot(duX, duY) || 1;
  const dvX = cx - v.x, dvY = cy - v.y, dvL = Math.hypot(dvX, dvY) || 1;
  const dU = rectRayDist(u, duX, duY) + (edge.sourceEnd === 'bar' ? 7 : 4.5);
  const dV = rectRayDist(v, dvX, dvY) + (edge.targetEnd === 'bar' ? 7 : 4.5);
  const sx = u.x + (duX / duL) * dU, sy = u.y + (duY / duL) * dU;
  const ex = v.x + (dvX / dvL) * dV, ey = v.y + (dvY / dvL) * dV;
  const lS = Math.hypot(sx - cx, sy - cy) || 1, lE = Math.hypot(ex - cx, ey - cy) || 1;
  const tSrcX = (sx - cx) / lS, tSrcY = (sy - cy) / lS, tEndX = (ex - cx) / lE, tEndY = (ey - cy) / lE;
  const sPull = edge.sourceEnd === 'arrow' ? 10 : 0, ePull = edge.targetEnd === 'arrow' ? 10 : 0;
  const lsx = sx - tSrcX * sPull, lsy = sy - tSrcY * sPull, lex = ex - tEndX * ePull, ley = ey - tEndY * ePull;
  const d = Math.abs(bend) < 0.5 ? `M ${lsx.toFixed(2)} ${lsy.toFixed(2)} L ${lex.toFixed(2)} ${ley.toFixed(2)}` : `M ${lsx.toFixed(2)} ${lsy.toFixed(2)} Q ${cx.toFixed(2)} ${cy.toFixed(2)}, ${lex.toFixed(2)} ${ley.toFixed(2)}`;
  return { d, srcPt: { x: sx, y: sy, ux: tSrcX, uy: tSrcY }, tgtPt: { x: ex, y: ey, ux: tEndX, uy: tEndY }, mid: { x: 0.25 * sx + 0.5 * cx + 0.25 * ex, y: 0.25 * sy + 0.5 * cy + 0.25 * ey } };
}

/* --- Edge Geometry & SVG Helpers --- */
const svgEl = (tag, attrs = {}, text = null) => {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== null) n.textContent = text;
  return n;
};

function escapeHtml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function escapeXml(s) { return escapeHtml(s).replace(/'/g, '&apos;'); }
function safeFilename(s) { return String(s || '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'plant_pathway'; }

function segmentHitsNode(ax, ay, bx, by, node) {
  const { w, h } = getNodeSize(node);
  const vx = bx - ax, vy = by - ay, lenSq = vx * vx + vy * vy;
  if (lenSq < 1) return false;
  const t = Math.max(0.08, Math.min(0.92, ((node.x - ax) * vx + (node.y - ay) * vy) / lenSq));
  return Math.abs(ax + t * vx - node.x) < w * 0.56 + 10 && Math.abs(ay + t * vy - node.y) < h * 0.56 + 10;
}

function computeEdgeGeometry(edge, nodeMap, allNodes, parallelIndex, parallelCount) {
  const u = nodeMap.get(edge.source), v = nodeMap.get(edge.target);
  if (!u || !v) return null;
  if (u.id === v.id) {
    const { w, h } = getNodeSize(u), offset = parallelIndex * 18;
    const sx = u.x + w * 0.22, sy = u.y - h / 2 - 4, ex = u.x - w * 0.22, ey = u.y - h / 2 - 4;
    const c1x = u.x + w * 0.65 + offset, c1y = u.y - h / 2 - 58 - offset;
    const c2x = u.x - w * 0.65 - offset, c2y = u.y - h / 2 - 58 - offset;
    const l1 = Math.hypot(sx - c1x, sy - c1y) || 1, l2 = Math.hypot(ex - c2x, ey - c2y) || 1;
    const tSrcX = (sx - c1x) / l1, tSrcY = (sy - c1y) / l1, tEndX = (ex - c2x) / l2, tEndY = (ey - c2y) / l2;
    const sPull = edge.sourceEnd === 'arrow' ? 8.5 : 0, ePull = edge.targetEnd === 'arrow' ? 8.5 : 0;
    return {
      d: `M ${(sx - tSrcX * sPull).toFixed(2)} ${(sy - tSrcY * sPull).toFixed(2)} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${(ex - tEndX * ePull).toFixed(2)} ${(ey - tEndY * ePull).toFixed(2)}`,
      srcPt: { x: sx, y: sy, ux: tSrcX, uy: tSrcY }, tgtPt: { x: ex, y: ey, ux: tEndX, uy: tEndY },
      mid: { x: 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * ex, y: 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ey }
    };
  }
  const dx = v.x - u.x, dy = v.y - u.y, dist = Math.hypot(dx, dy) || 1, nx = -dy / dist, ny = dx / dist;
  let bend = 0;
  if (parallelCount > 1) {
    bend = (parallelIndex - (parallelCount - 1) / 2) * (u.id < v.id ? 1 : -1) * Math.min(72, Math.max(36, dist * 0.22));
  } else {
    const blockers = allNodes.filter(w => w.id !== u.id && w.id !== v.id && segmentHitsNode(u.x, u.y, v.x, v.y, w));
    if (blockers.length) {
      let avgDot = 0;
      for (const b of blockers) avgDot += (b.x - (u.x + v.x) / 2) * nx + (b.y - (u.y + v.y) / 2) * ny;
      bend = (avgDot >= 0 ? -1 : 1) * Math.min(115, Math.max(58, dist * 0.26));
    }
  }
  const cx = (u.x + v.x) / 2 + nx * bend, cy = (u.y + v.y) / 2 + ny * bend;
  const duX = cx - u.x, duY = cy - u.y, duL = Math.hypot(duX, duY) || 1;
  const dvX = cx - v.x, dvY = cy - v.y, dvL = Math.hypot(dvX, dvY) || 1;
  const dU = shapeBorderDistance(u, duX, duY) + (edge.sourceEnd === 'bar' ? 5.5 : 3.5);
  const dV = shapeBorderDistance(v, dvX, dvY) + (edge.targetEnd === 'bar' ? 5.5 : 3.5);
  const sx = u.x + (duX / duL) * dU, sy = u.y + (duY / duL) * dU;
  const ex = v.x + (dvX / dvL) * dV, ey = v.y + (dvY / dvL) * dV;
  const lS = Math.hypot(sx - cx, sy - cy) || 1, lE = Math.hypot(ex - cx, ey - cy) || 1;
  const tSrcX = (sx - cx) / lS, tSrcY = (sy - cy) / lS, tEndX = (ex - cx) / lE, tEndY = (ey - cy) / lE;
  const sPull = edge.sourceEnd === 'arrow' ? 8.5 : 0, ePull = edge.targetEnd === 'arrow' ? 8.5 : 0;
  const lsx = sx - tSrcX * sPull, lsy = sy - tSrcY * sPull, lex = ex - tEndX * ePull, ley = ey - tEndY * ePull;
  const d = Math.abs(bend) < 0.5 ? `M ${lsx.toFixed(2)} ${lsy.toFixed(2)} L ${lex.toFixed(2)} ${ley.toFixed(2)}` : `M ${lsx.toFixed(2)} ${lsy.toFixed(2)} Q ${cx.toFixed(2)} ${cy.toFixed(2)}, ${lex.toFixed(2)} ${ley.toFixed(2)}`;
  const pointAt = t => ({ x: (1 - t) * (1 - t) * sx + 2 * (1 - t) * t * cx + t * t * ex, y: (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * cy + t * t * ey });
  return { d, srcPt: { x: sx, y: sy, ux: tSrcX, uy: tSrcY }, tgtPt: { x: ex, y: ey, ux: tEndX, uy: tEndY }, mid: { x: 0.25 * sx + 0.5 * cx + 0.25 * ex, y: 0.25 * sy + 0.5 * cy + 0.25 * ey }, normal: { x: nx, y: ny }, pointAt };
}

function findCleanLabelPos(geom, lw, lh, allNodes, placedLabels, hasUnknown) {
  const baseOffsetY = hasUnknown ? 20 : 0;
  const candidates = [{ x: geom.mid.x, y: geom.mid.y + baseOffsetY }];
  if (geom.pointAt && geom.normal) {
    for (const off of [18, -18, 28, -28]) candidates.push({ x: geom.mid.x + geom.normal.x * off, y: geom.mid.y + geom.normal.y * off + baseOffsetY });
    for (const t of [0.36, 0.64, 0.28, 0.72]) {
      const pt = geom.pointAt(t);
      candidates.push({ x: pt.x, y: pt.y }, { x: pt.x + geom.normal.x * 16, y: pt.y + geom.normal.y * 16 }, { x: pt.x - geom.normal.x * 16, y: pt.y - geom.normal.y * 16 });
    }
  }
  const score = (cx, cy) => {
    let sc = 0;
    for (const n of allNodes) {
      const sz = getNodeSize(n), ox = (lw + sz.w) / 2 + 6 - Math.abs(cx - n.x), oy = (lh + sz.h) / 2 + 6 - Math.abs(cy - n.y);
      if (ox > 0 && oy > 0) sc += ox * oy * 10;
    }
    for (const pl of placedLabels) {
      const ox = (lw + pl.w) / 2 + 4 - Math.abs(cx - pl.x), oy = (lh + pl.h) / 2 + 4 - Math.abs(cy - pl.y);
      if (ox > 0 && oy > 0) sc += ox * oy * 3;
    }
    return sc;
  };
  let best = candidates[0], bs = Infinity;
  for (const c of candidates) { const sc = score(c.x, c.y); if (sc < bs) { bs = sc; best = c; if (sc === 0) break; } }
  placedLabels.push({ x: best.x, y: best.y, w: lw, h: lh });
  return best;
}

function buildGraphFromDsl(title, dslText) {
  const graph = { version: 1, title, layoutMode: 'auto', monochrome: false, showEdgeLabels: true, nodes: [], edges: [], groups: [], groupEdges: [], complexes: [] };
  applyDslToGraph(graph, dslText, true);
  const { positions, groupRects } = computeGraphLayout(graph);
  for (const n of graph.nodes) { const p = positions.get(n.id); if (p) { n.x = p.x; n.y = p.y; } }
  for (const g of graph.groups) { const r = groupRects?.get(g.id); if (r) { g.x = r.x; g.y = r.y; g.w = r.w; g.h = r.h; } }
  return graph;
}

function findOrCreateNode(graph, label, explicitType = null, note = '', groupId = null) {
  const scope = groupId || null;
  // Default: same-name factors in different blocks (or free canvas) are kept as separate nodes!
  let ex = graph.nodes.find(n => n.label.toLowerCase() === label.toLowerCase() && (n.groupId || null) === scope);
  if (ex) {
    if (explicitType) { ex.type = explicitType; ex.italic = NODE_TYPES[explicitType].italic; }
    if (note && !ex.note) ex.note = note;
    return ex;
  }
  const type = explicitType || guessNodeType(label);
  const node = { id: uid('n'), label, type, italic: NODE_TYPES[type].italic, note, x: 0, y: 0, pinned: false, groupId: scope };
  graph.nodes.push(node);
  return node;
}

function findOrCreateGroup(graph, title, color = null, note = '') {
  if (!graph.groups) graph.groups = [];
  let g = graph.groups.find(x => x.title.toLowerCase() === title.toLowerCase());
  if (g) {
    if (color && GROUP_COLORS[color]) g.color = color;
    if (note && !g.note) g.note = note;
    return g;
  }
  const pickedColor = (color && GROUP_COLORS[color]) ? color : GROUP_COLOR_KEYS[graph.groups.length % GROUP_COLOR_KEYS.length];
  g = { id: uid('grp'), title, note, color: pickedColor, layoutMode: 'auto', collapsed: false, x: 0, y: 0, w: 220, h: 120, pinned: false };
  graph.groups.push(g);
  return g;
}

function applyDslToGraph(graph, dslText, replace = false, defaultGroupId = null) {
  if (!graph.groups) graph.groups = [];
  if (!graph.groupEdges) graph.groupEdges = [];
  if (!graph.complexes) graph.complexes = [];
  const oldPos = new Map(graph.nodes.map(n => [n.label.toLowerCase(), { x: n.x, y: n.y, pinned: n.pinned, note: n.note, italic: n.italic, geneInfo: n.geneInfo, highlighted: !!n.highlighted, focusLevel: getNodeFocusLevel(n) }]));
  if (replace) { graph.nodes = []; graph.edges = []; graph.groups = []; graph.groupEdges = []; graph.complexes = []; }
  let addedNodes = 0, addedEdges = 0, currentGroupId = defaultGroupId || null, inGroupEdgeMode = false;

  for (const raw of dslText.split(/\r?\n/)) {
    const norm = normalizeLine(raw);
    if (!norm || norm.startsWith('#') || norm.startsWith('//')) continue;

    const cpxM = norm.match(/^@(?:复合体|互作|complex)\s+(.+)$/i);
    if (cpxM) {
      let rest = cpxM[1].trim(), cName = '', ori = 'horizontal', membersStr = rest;
      const cIdx = rest.indexOf(':');
      if (cIdx > 0) { cName = rest.slice(0, cIdx).trim(); membersStr = rest.slice(cIdx + 1).trim(); }
      if (/\[vertical\]|\[竖排\]|\[纵向\]/i.test(cName)) { ori = 'vertical'; cName = cName.replace(/\[(vertical|竖排|纵向)\]/gi, '').trim(); }
      const rawMembers = membersStr.split(/\s*\+\s*|\s*,\s*|\s*、\s*/).map(s => s.trim()).filter(Boolean);
      const memberNodes = [];
      for (const rm of rawMembers) {
        let lbl = rm, explicitType = null;
        const tm = rm.match(/^(.*?)\[([^\]]+)\]\s*$/);
        if (tm) { lbl = tm[1].trim(); explicitType = TYPE_ALIAS[tm[2].trim().toLowerCase()] || null; }
        if (!lbl) continue;
        // Match existing node in currentGroupId first, or any existing node
        let nd = graph.nodes.find(x => x.label.toLowerCase() === lbl.toLowerCase() && (x.groupId || null) === (currentGroupId || null))
          || graph.nodes.find(x => x.label.toLowerCase() === lbl.toLowerCase());
        if (!nd) { nd = findOrCreateNode(graph, lbl, explicitType, '', currentGroupId); addedNodes++; }
        if (!memberNodes.some(x => x.id === nd.id)) memberNodes.push(nd);
      }
      if (memberNodes.length >= 2) {
        const targetGid = memberNodes[0].groupId || null;
        memberNodes.forEach(m => { m.groupId = targetGid; });
        const mIds = memberNodes.map(m => m.id);
        graph.complexes = graph.complexes.filter(c => !c.memberIds.some(id => mIds.includes(id)));
        graph.complexes.push({ id: uid('cpx'), name: cName || memberNodes.map(m => m.label).join('–'), memberIds: mIds, orientation: ori, note: '' });
      }
      continue;
    }

    if (/^@(区块关系|模块关系|group-?edges?)/i.test(norm)) {
      inGroupEdgeMode = true; currentGroupId = null; continue;
    }
    if (/^@(自由画布|未分组|ungrouped)/i.test(norm)) {
      inGroupEdgeMode = false; currentGroupId = null; continue;
    }
    const gm = norm.match(/^@(?:区块|模块|group)\s+(.+)$/i);
    if (gm) {
      inGroupEdgeMode = false;
      let rest = gm[1].trim(), gNote = '', gColor = null;
      const cIdx = rest.indexOf(':');
      if (cIdx > 0) { gNote = rest.slice(cIdx + 1).trim(); rest = rest.slice(0, cIdx).trim(); }
      const cm = rest.match(/^(.*?)\[([^\]]+)\]\s*$/);
      if (cm) { rest = cm[1].trim(); gColor = cm[2].trim().toLowerCase(); }
      if (rest) { const g = findOrCreateGroup(graph, rest, gColor, gNote); currentGroupId = g.id; }
      continue;
    }

    const parsed = parseDslLine(raw);
    if (!parsed) continue;

    if (inGroupEdgeMode) {
      for (const pe of parsed.edges) {
        const gu = findOrCreateGroup(graph, pe.sourceLabel);
        const gv = findOrCreateGroup(graph, pe.targetLabel);
        const dup = graph.groupEdges.find(e => e.source === gu.id && e.target === gv.id && e.sourceEnd === pe.sourceEnd && e.targetEnd === pe.targetEnd && e.style === pe.style && e.unknown === pe.unknown);
        if (dup) { if (pe.label) dup.label = pe.label; }
        else {
          graph.groupEdges.push({ id: uid('ge'), source: gu.id, target: gv.id, sourceEnd: pe.sourceEnd, targetEnd: pe.targetEnd, style: pe.style, unknown: pe.unknown, label: pe.label || '', note: '' });
          addedEdges++;
        }
      }
      continue;
    }

    for (const pn of parsed.nodes) {
      const before = graph.nodes.length;
      const n = findOrCreateNode(graph, pn.label, pn.explicitType, pn.note || '', currentGroupId);
      if (graph.nodes.length > before) {
        addedNodes++;
        const prev = oldPos.get(pn.label.toLowerCase());
        if (prev) { n.x = prev.x; n.y = prev.y; n.pinned = prev.pinned; if (!n.note) n.note = prev.note; if (prev.geneInfo) n.geneInfo = prev.geneInfo; if (prev.highlighted) n.highlighted = true; }
      }
    }
    for (const pe of parsed.edges) {
      const u = findOrCreateNode(graph, pe.sourceLabel, null, '', currentGroupId);
      const v = findOrCreateNode(graph, pe.targetLabel, null, '', currentGroupId);
      const dup = graph.edges.find(e => e.source === u.id && e.target === v.id && e.sourceEnd === pe.sourceEnd && e.targetEnd === pe.targetEnd && e.style === pe.style && e.unknown === pe.unknown);
      if (dup) { if (pe.label) dup.label = pe.label; }
      else {
        graph.edges.push({ id: uid('e'), source: u.id, target: v.id, sourceEnd: pe.sourceEnd, targetEnd: pe.targetEnd, style: pe.style, unknown: pe.unknown, label: pe.label || '', note: '' });
        addedEdges++;
      }
    }
  }
  return { addedNodes, addedEdges };
}

function exportObsidianCanvasJson(graph) {
  const typeColorMap = { signal: '5', hormone: '3', metabolite: '5', protein: '6', ncrna: '1', tf: '5', gene: '4', phenotype: '4' };
  const scale = 1.45, nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
  const groups = graph.groups || [];
  const groupNodes = groups.map(g => ({
    id: g.id,
    type: 'group',
    x: Math.round((g.x - (g.w || 220) / 2) * scale),
    y: Math.round((g.y - (g.h || 120) / 2) * scale),
    width: Math.round((g.w || 220) * scale),
    height: Math.round((g.h || 120) * scale),
    color: GROUP_COLORS[g.color]?.canvasColor || '4',
    label: g.note ? `${g.title}（${g.note}）` : g.title
  }));
  const canvasNodes = [
    ...groupNodes,
    ...graph.nodes.map(n => {
      const sz = getNodeSize(n), w = Math.max(150, Math.round(sz.w * 1.25)), h = n.note ? 92 : 66;
      const spec = NODE_TYPES[n.type] || NODE_TYPES.gene;
      return { id: n.id, type: 'text', x: Math.round(n.x * scale - w / 2), y: Math.round(n.y * scale - h / 2), width: w, height: h, color: typeColorMap[n.type] || '4', text: `${n.italic ? `*${n.label}*` : `**${n.label}**`}\n\`${spec.name}\`${n.note ? '\n' + n.note : ''}` };
    })
  ];
  const pickSide = (a, b) => Math.abs(b.x - a.x) > Math.abs(b.y - a.y) * 1.15 ? (b.x >= a.x ? ['right', 'left'] : ['left', 'right']) : (b.y >= a.y ? ['bottom', 'top'] : ['top', 'bottom']);
  const toCanvasEdge = (e, map) => {
    const u = map.get(e.source), v = map.get(e.target);
    if (!u || !v) return null;
    const [fromSide, toSide] = u.id === v.id ? ['top', 'right'] : pickSide(u, v);
    const op = edgeToOperator(e), tags = [];
    if (e.style === 'dashed') tags.push('间接');
    if (e.unknown) tags.push('? 未知');
    if (e.sourceEnd === 'bar' || e.targetEnd === 'bar') tags.push('抑制 ⊣');
    const color = (e.sourceEnd === 'bar' || e.targetEnd === 'bar') ? ((e.sourceEnd === 'arrow' || e.targetEnd === 'arrow') ? '6' : '1') : (e.unknown && e.sourceEnd === 'none' && e.targetEnd === 'none' ? '3' : '4');
    return { id: e.id, fromNode: e.source, fromSide, fromEnd: e.sourceEnd === 'none' ? 'none' : 'arrow', toNode: e.target, toSide, toEnd: e.targetEnd === 'none' ? 'none' : 'arrow', color, label: [op, tags.length ? `(${tags.join('·')})` : '', e.label || ''].filter(Boolean).join(' ') };
  };
  const gMap = new Map(groups.map(g => [g.id, g]));
  const canvasEdges = [
    ...graph.edges.map(e => toCanvasEdge(e, nodeMap)),
    ...(graph.groupEdges || []).map(ge => toCanvasEdge(ge, gMap))
  ].filter(Boolean);
  return JSON.stringify({ nodes: canvasNodes, edges: canvasEdges }, null, 2);
}

function exportObsidianMarkdown(graph, activeLayout, ppathFileName) {
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
  const dsl = serializeGraphToDsl(graph);
  const dir = activeLayout === 'hierarchical_lr' ? 'LR' : 'TD';
  const safeId = id => id.replace(/[^a-zA-Z0-9_]/g, '_');
  const mLines = [`flowchart ${dir}`, ...graph.nodes.map(n => `  ${safeId(n.id)}["${n.label.replace(/"/g, "'")}"]`)];
  for (const e of graph.edges) {
    const u = safeId(e.source), v = safeId(e.target), dashed = e.style === 'dashed';
    let arrow = dashed ? '-.->' : '-->';
    if (e.sourceEnd === 'none' && e.targetEnd === 'bar') arrow = dashed ? '-.-x' : '--x';
    else if (e.sourceEnd === 'arrow' && e.targetEnd === 'arrow') arrow = dashed ? '<-.->' : '<-->';
    else if (e.sourceEnd === 'bar' && e.targetEnd === 'bar') arrow = dashed ? 'x-.-x' : 'x--x';
    else if (e.sourceEnd === 'bar' && e.targetEnd === 'arrow') arrow = dashed ? 'x-.->' : 'x-->';
    else if (e.sourceEnd === 'arrow' && e.targetEnd === 'bar') arrow = dashed ? '<-.-x' : '<--x';
    else if (e.sourceEnd === 'none' && e.targetEnd === 'none') arrow = dashed ? '-.-' : '---';
    const lbl = [e.unknown ? '?' : '', e.label || ''].filter(Boolean).join(' ');
    mLines.push(lbl ? `  ${u} ${arrow}|"${lbl.replace(/"/g, "'")}"| ${v}` : `  ${u} ${arrow} ${v}`);
  }
  const rows = graph.edges.map(e => {
    const u = nodeMap.get(e.source)?.label || '?', v = nodeMap.get(e.target)?.label || '?';
    return `| [[${u}]] | \`${edgeToOperator(e)}\` | [[${v}]] | ${(e.sourceEnd !== 'none' && e.targetEnd !== 'none') ? '双向' : '单向'} | ${e.style === 'dashed' ? '间接（虚线）' : '直接（实线）'} | ${e.unknown ? '是 (`?`)' : '否'} | ${e.label || e.note || '-'} |`;
  });
  return `# ${graph.title || '植物调控通路文献笔记'}

> 关联交互白板：${ppathFileName ? `[[${ppathFileName}]]` : 'PlantPath'} · 自动排版：${LAYOUT_META[activeLayout]?.name || activeLayout}

## 调控关系证据表

| 因子 A | 关系 | 因子 B | 方向 | 作用方式 | 未知/存疑 | 文献证据/备注 |
|---|---|---|---|---|---|---|
${rows.join('\n') || '| - | - | - | - | - | - | - |'}

## PlantPath 源码

\`\`\`plant-pathway
${dsl}
\`\`\`

## Mermaid 视图备份

\`\`\`mermaid
${mLines.join('\n')}
\`\`\`
`;
}

/* ============================================================================
 * 2. NATIVE OBSIDIAN INTERACTIVE WHITEBOARD VIEW (MULTI-TAB SAFE)
 * ============================================================================ */
let viewCounter = 1;

class PlantPathView extends TextFileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.instanceId = viewCounter++;
    this.graph = { version: 1, title: '新建植物调控通路', layoutMode: 'auto', monochrome: false, showEdgeLabels: true, nodes: [], edges: [] };
    this.selectedType = null;
    this.selectedId = null;
    this.activeLayout = 'hierarchical_tb';
    this.lastAnalysis = null;
    this.view = { x: 0, y: 0, scale: 1 };
    this.showGrid = true;
    this.connectMode = false;
    this.focusHighlighted = false;
    this.formLineStyle = 'solid';
    this.historyStack = [];
    this.historyPtr = -1;
    this.animFrame = null;
    this.dragState = null;
    this.toastTimer = null;
    this.clearArmTimer = null;
    this.resizeObserver = null;
    this._suppressNextSetData = false;
  }

  getViewType() { return VIEW_TYPE_PLANT_PATH; }
  getDisplayText() { return this.file ? this.file.basename : 'PlantPath 白板'; }
  getIcon() { return 'network'; }

  q(role) { return this.rootEl?.querySelector(`[data-role="${role}"]`); }
  isDark() { return document.body.classList.contains('theme-dark'); }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass('ppath-view-content');
    const dlId = `ppath-dl-${this.instanceId}`;

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'ppath-root';
    this.rootEl.innerHTML = `
      <header class="ppath-topbar">
        <div class="ppath-topbar-left">
          <button class="ppath-btn ppath-btn-icon" data-role="btnToggleSidebar" title="折叠/展开编辑栏">☰</button>
          <div class="ppath-brand"><span class="ppath-brand-badge">🌿</span><span>PlantPath</span></div>
          <select class="ppath-select-pill" data-role="presetSelect" title="载入植物生物学经典示例">
            <option value="">📚 载入经典示例...</option>
            <option value="flowering_modules">🌸 开花多模块网络 (多区块 + 区块间关系)</option>
            <option value="flowering">光周期开花调控 (垂直层级 TB)</option>
            <option value="abi5_hub">ABA-ABI5 抗旱枢纽 (枢纽放射)</option>
            <option value="clock">植物生物钟振荡器 (环形反馈)</option>
            <option value="aba_chain">ABA 气孔关闭级联 (横向流程 LR)</option>
            <option value="crosstalk">分生组织与多激素交叉网 (力导向)</option>
          </select>
        </div>

        <div class="ppath-topbar-center">
          <button class="ppath-layout-pill" data-role="btnLayoutMenu" title="查看拓扑分析与切换排版算法">
            <span class="ppath-layout-dot"></span>
            <span data-role="layoutPillText">✨ 智能排版：垂直层级</span>
            <span style="opacity:0.65">▾</span>
          </button>
          <button class="ppath-btn" data-role="btnRelayout" title="解除固定并重新自动排版">✨ 重排</button>
        </div>

        <div class="ppath-topbar-right">
          <button class="ppath-btn ppath-btn-icon" data-role="btnUndo" title="撤销 (Ctrl+Z)" disabled>↶</button>
          <button class="ppath-btn ppath-btn-icon" data-role="btnRedo" title="重做 (Ctrl+Y)" disabled>↷</button>
          <button class="ppath-btn" data-role="btnMono" title="切换期刊黑白/彩色样式">🎨 彩色</button>
          <button class="ppath-btn ppath-btn-primary" data-role="btnExport">导出到库</button>
        </div>
      </header>

      <div class="ppath-workspace">
        <aside class="ppath-sidebar" data-role="sidebar">
          <div class="ppath-tabs">
            <button class="ppath-tab-btn ppath-active" data-tab="add">快速录入</button>
            <button class="ppath-tab-btn" data-tab="genehub">🔬 基因速查</button>
            <button class="ppath-tab-btn" data-tab="list">📦 区块/因子</button>
            <button class="ppath-tab-btn" data-tab="dsl">源码</button>
          </div>

          <!-- Tab: Quick Add -->
          <div class="ppath-sidebar-body" data-tab-panel="add">
            <div class="ppath-field-row" style="margin-bottom:0;background:var(--pp-bg-panel-alt);border:1px solid var(--pp-border);border-radius:7px;padding:5px 8px;">
              <span style="font-size:11.5px;font-weight:700;color:var(--pp-text-secondary);white-space:nowrap;">📦 归属区块</span>
              <select class="ppath-select" data-role="addTargetGroup" style="flex:1;min-height:26px;"></select>
            </div>
            <div class="ppath-card">
              <div class="ppath-card-title"><span>⚡ 一行速记（边读文献边输）</span><span class="ppath-card-sub">支持链式</span></div>
              <div class="ppath-field-row" style="margin-bottom:4px;">
                <input type="text" class="ppath-input ppath-mono" data-role="quickInput" placeholder="例: DELLA -| PIF4 或 ABA -.> ABI5" autocomplete="off" />
                <button class="ppath-btn ppath-btn-primary" data-role="btnQuickAdd" style="flex-shrink:0;">添加</button>
              </div>
              <div class="ppath-quick-preview" data-role="quickPreview">输入关系按 Enter 添加；双击画布节点可跳转基因笔记</div>
              <div class="ppath-syntax-hints" data-role="syntaxHints">
                <span class="ppath-hint-tag" data-insert=" -> ">-> 直接促</span>
                <span class="ppath-hint-tag" data-insert=" -| ">-| 直接抑</span>
                <span class="ppath-hint-tag" data-insert=" -.> ">-.> 间接促</span>
                <span class="ppath-hint-tag" data-insert=" -.| ">-.| 间接抑</span>
                <span class="ppath-hint-tag" data-insert=" <-> ">&lt;-> 双促</span>
                <span class="ppath-hint-tag" data-insert=" |-| ">|-| 双抑</span>
                <span class="ppath-hint-tag" data-insert=" |-> ">|-> 负反馈</span>
                <span class="ppath-hint-tag" data-insert=" -?- ">-?- 未知</span>
                <span class="ppath-hint-tag" data-insert=" ->? ">->? 存疑</span>
              </div>
            </div>

            <div class="ppath-card">
              <div class="ppath-card-title"><span>🧬 可视化添加调控关系</span><span class="ppath-card-sub">精准配置线型</span></div>
              <div class="ppath-field-row">
                <div class="ppath-field-col" style="flex:1.35">
                  <label class="ppath-field-label">起始因子 (A)</label>
                  <input type="text" class="ppath-input" data-role="formSrc" list="${dlId}" placeholder="如 HY5 / ABA" />
                </div>
                <div class="ppath-field-col" style="flex:1">
                  <label class="ppath-field-label">类别</label>
                  <select class="ppath-select" data-role="formSrcType"></select>
                </div>
              </div>
              <div class="ppath-field-row">
                <div class="ppath-field-col" style="flex:1.35">
                  <label class="ppath-field-label">目标因子 (B)</label>
                  <input type="text" class="ppath-input" data-role="formTgt" list="${dlId}" placeholder="如 PIF4 / FT" />
                </div>
                <div class="ppath-field-col" style="flex:1">
                  <label class="ppath-field-label">类别</label>
                  <select class="ppath-select" data-role="formTgtType"></select>
                </div>
              </div>
              <datalist id="${dlId}" data-role="nodeDatalist"></datalist>

              <div class="ppath-field-col" style="margin-bottom:7px;">
                <label class="ppath-field-label">方向与箭头预设</label>
                <div class="ppath-preset-grid" data-role="relPresetGrid">
                  <button type="button" class="ppath-rel-chip ppath-active" data-preset="uni_promote"><span class="ppath-rel-sym" style="color:var(--pp-promote)">──▶</span><span>单向促进</span></button>
                  <button type="button" class="ppath-rel-chip" data-preset="uni_inhibit"><span class="ppath-rel-sym" style="color:var(--pp-inhibit)">──┫</span><span>单向抑制</span></button>
                  <button type="button" class="ppath-rel-chip" data-preset="unknown"><span class="ppath-rel-sym" style="color:var(--pp-unknown)">─ ? ─</span><span>未知关系</span></button>
                  <button type="button" class="ppath-rel-chip" data-preset="bi_promote"><span class="ppath-rel-sym" style="color:var(--pp-promote)">◀──▶</span><span>双向促进</span></button>
                  <button type="button" class="ppath-rel-chip" data-preset="bi_inhibit"><span class="ppath-rel-sym" style="color:var(--pp-inhibit)">┣──┫</span><span>双向抑制</span></button>
                  <button type="button" class="ppath-rel-chip" data-preset="bi_feedback"><span class="ppath-rel-sym" style="color:var(--pp-mixed)">┣──▶</span><span>双向负反馈</span></button>
                </div>
              </div>

              <div class="ppath-field-row">
                <div class="ppath-field-col">
                  <label class="ppath-field-label">A端端点</label>
                  <select class="ppath-select" data-role="formSrcEnd">
                    <option value="none">无 (单向)</option>
                    <option value="arrow">促进箭头 ◀</option>
                    <option value="bar">抑制横杠 ┣</option>
                  </select>
                </div>
                <div class="ppath-field-col">
                  <label class="ppath-field-label">B端端点</label>
                  <select class="ppath-select" data-role="formTgtEnd">
                    <option value="arrow">促进箭头 ▶</option>
                    <option value="bar">抑制横杠 ┫</option>
                    <option value="none">无</option>
                  </select>
                </div>
              </div>

              <div class="ppath-field-col" style="margin-bottom:7px;">
                <label class="ppath-field-label">作用方式（线型）</label>
                <div class="ppath-segmented" data-role="styleSegment">
                  <button type="button" class="ppath-seg-btn ppath-active" data-style="solid">━━ 实线（直接）</button>
                  <button type="button" class="ppath-seg-btn" data-style="dashed">╌╌ 虚线（间接）</button>
                </div>
              </div>

              <label class="ppath-checkbox-row" style="margin-bottom:7px;">
                <input type="checkbox" data-role="formUnknown" />
                <span>连接中标注 <strong>“?”</strong>（未知 / 待验证）</span>
              </label>

              <div class="ppath-field-col" style="margin-bottom:9px;">
                <label class="ppath-field-label">文献证据 / 简短标签（可选）</label>
                <input type="text" class="ppath-input" data-role="formEdgeLabel" placeholder="如 ChIP-qPCR / 磷酸化 / Fig. 3B" />
              </div>

              <button class="ppath-btn ppath-btn-primary" data-role="btnFormAdd" style="width:100%;height:33px !important;">＋ 添加关系并自动优化排版</button>
            </div>

            <div class="ppath-card">
              <div class="ppath-card-title"><span>🌱 单独添加基因 / 调控因子</span></div>
              <div class="ppath-field-row" style="margin-bottom:5px;">
                <input type="text" class="ppath-input" data-role="soloName" placeholder="因子名，如 FLC / miR156" style="flex:1.3" />
                <select class="ppath-select" data-role="soloType" style="flex:1"></select>
              </div>
              <div class="ppath-field-row" style="margin-bottom:0;">
                <input type="text" class="ppath-input" data-role="soloNote" placeholder="备注（如 TAIR ID / 文献页码）" />
                <button class="ppath-btn" data-role="btnSoloAdd" style="flex-shrink:0;">加入</button>
              </div>
            </div>
          </div>

          <!-- Tab: AtGeneAtlas 拟南芥基因速查 -->
          <div class="ppath-sidebar-body" data-tab-panel="genehub" style="display:none;">
            <div class="ppath-at-status">
              <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                <span class="ppath-at-dot off" data-role="atStatusDot"></span>
                <span data-role="atStatusText" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">检测本地拟南芥库...</span>
              </div>
              <div style="display:flex;gap:4px;flex-shrink:0;">
                <button class="ppath-btn" data-role="btnAtStart" style="height:24px !important;min-height:24px !important;font-size:11px !important;padding:0 7px !important;">🚀 启动库</button>
                <button class="ppath-btn ppath-btn-icon" data-role="btnAtRetry" title="重新检测连接" style="width:24px !important;height:24px !important;min-height:24px !important;">↻</button>
              </div>
            </div>

            <div class="ppath-segmented" data-role="atModeSeg">
              <button type="button" class="ppath-seg-btn ppath-active" data-at-mode="single">🔍 单基因精查</button>
              <button type="button" class="ppath-seg-btn" data-at-mode="batch">📋 批量注释画布</button>
            </div>

            <!-- Single Gene Search -->
            <div data-role="atSinglePane">
              <div class="ppath-card">
                <div class="ppath-card-title">
                  <span>🌱 AtGeneAtlas 拟南芥速查</span>
                  <button class="ppath-mini-del" data-role="btnAtLang" style="font-size:10.5px !important;color:var(--pp-accent) !important;">全中文</button>
                </div>
                <div class="ppath-at-search-wrap">
                  <div class="ppath-field-row" style="margin-bottom:4px;">
                    <input type="text" class="ppath-input" data-role="atSearchInput" placeholder="输入 AT编号/基因名，如 FT / WOX5 / AT2G36100" autocomplete="off" />
                    <button class="ppath-btn ppath-btn-primary" data-role="btnAtSearch" style="flex-shrink:0;">查</button>
                  </div>
                  <div class="ppath-at-dropdown" data-role="atDropdown"></div>
                </div>
                <div class="ppath-syntax-hints" data-role="atQuickChips">
                  <span class="ppath-hint-tag" data-at-gene="AT1G65480">FT</span>
                  <span class="ppath-hint-tag" data-at-gene="AT5G10140">FLC</span>
                  <span class="ppath-hint-tag" data-at-gene="AT3G11260">WOX5</span>
                  <span class="ppath-hint-tag" data-at-gene="AT2G36100">CASP1</span>
                  <span class="ppath-hint-tag" data-at-gene="AT2G36270">ABI5</span>
                </div>
                <div data-role="atDetailArea" style="margin-top:6px;">
                  <div style="font-size:11.5px;color:var(--pp-text-muted);line-height:1.55;padding:6px 2px;">
                    整合本地 33,000+ 拟南芥基因 UniProt 中文功能注释、18 器官 TPM 与根尖单细胞图谱。查到后可一键加入白板或生成完整基因笔记。
                  </div>
                </div>
              </div>
            </div>

            <!-- Batch Lookup & Canvas Annotation -->
            <div data-role="atBatchPane" style="display:none;">
              <div class="ppath-card">
                <div class="ppath-card-title">
                  <span>📋 批量基因注释</span>
                  <button class="ppath-mini-del" data-role="btnAtFillCanvas" style="font-size:11px !important;color:var(--pp-accent) !important;">📥 读取当前画布基因</button>
                </div>
                <textarea class="ppath-textarea ppath-mono" data-role="atBatchInput" rows="4" placeholder="每行一个基因名或 AT 编号（最多200个），或点右上角直接读取当前白板所有基因..."></textarea>
                <div class="ppath-field-row" style="margin-top:6px;margin-bottom:6px;">
                  <button class="ppath-btn ppath-btn-primary" data-role="btnAtBatchRun" style="flex:1;">开始批量注释</button>
                  <button class="ppath-btn" data-role="btnAtApplyCanvas" style="display:none;">✨ 写入白板节点</button>
                </div>
                <div data-role="atBatchStatus" style="font-size:11px;color:var(--pp-text-muted);margin-bottom:6px;"></div>
                <div data-role="atBatchResults"></div>
              </div>
            </div>
          </div>

          <!-- Tab: Manage Blocks, Nodes & Edges -->
          <div class="ppath-sidebar-body" data-tab-panel="list" style="display:none;">
            <div class="ppath-card">
              <div class="ppath-card-title">
                <span>📦 网络区块 (<span data-role="countGroups">0</span>)</span>
                <button class="ppath-mini-del" data-role="btnAutoSplitGroups" style="font-size:11px !important;color:var(--pp-accent) !important;" title="将当前未分组的独立子网络自动拆分为区块">⚡ 自动拆分区块</button>
              </div>
              <div class="ppath-field-row" style="margin-bottom:5px;">
                <input type="text" class="ppath-input" data-role="newGroupTitle" placeholder="新区块名，如 光周期途径" style="flex:1.2" />
                <input type="text" class="ppath-input" data-role="newGroupNote" placeholder="备注（可选）" style="flex:1" />
                <button class="ppath-btn ppath-btn-primary" data-role="btnCreateGroup" style="flex-shrink:0;">新建</button>
              </div>
              <div data-role="groupsList"></div>
            </div>

            <div class="ppath-card" data-role="groupEdgeCard">
              <div class="ppath-card-title">
                <span>🔗 区块间整体关系 (<span data-role="countGroupEdges">0</span>)</span>
                <span class="ppath-card-sub">也可拖区块底点连线</span>
              </div>
              <div class="ppath-field-row" style="margin-bottom:5px;">
                <select class="ppath-select" data-role="geSrc"></select>
                <select class="ppath-select" data-role="geOp" style="width:110px !important;flex-shrink:0;">
                  <option value="->">──▶ 直接促进</option>
                  <option value="-|">──┫ 直接抑制</option>
                  <option value="-.>">╌╌▶ 间接促进</option>
                  <option value="-.|">╌╌┫ 间接抑制</option>
                  <option value="<->">◀─▶ 双向促进</option>
                  <option value="|-|">┣─┫ 双向抑制</option>
                  <option value="|->">┣─▶ 双向负反馈</option>
                  <option value="-?-">─?─ 未知关系</option>
                </select>
                <select class="ppath-select" data-role="geTgt"></select>
              </div>
              <div class="ppath-field-row" style="margin-bottom:6px;">
                <input type="text" class="ppath-input" data-role="geLabel" placeholder="区块间关系说明（可选）" />
                <button class="ppath-btn ppath-btn-primary" data-role="btnAddGroupEdge" style="flex-shrink:0;">连接区块</button>
              </div>
              <div data-role="groupEdgesList"></div>
            </div>

            <div class="ppath-card">
              <div class="ppath-card-title">
                <span>🧩 蛋白复合体 (<span data-role="countComplexes">0</span>)</span>
                <span class="ppath-card-sub">粘合互作因子</span>
              </div>
              <div class="ppath-field-row" style="margin-bottom:5px;">
                <select class="ppath-select" data-role="cpxNodeA"></select>
                <span style="font-weight:800;color:#7c5ce0;align-self:center;padding:0 2px;">+</span>
                <select class="ppath-select" data-role="cpxNodeB"></select>
              </div>
              <div class="ppath-field-row" style="margin-bottom:6px;">
                <input type="text" class="ppath-input" data-role="cpxName" placeholder="复合体名（可选，如 COP1–SPA1）" />
                <button class="ppath-btn ppath-btn-primary" data-role="btnCreateComplex" style="flex-shrink:0;">🔗 粘合</button>
              </div>
              <div data-role="complexesList"></div>
            </div>

            <input type="text" class="ppath-input" data-role="listSearch" placeholder="🔍 搜索基因、因子或文献备注..." />
            <div class="ppath-card">
              <div class="ppath-card-title">
                <span>调控因子 (<span data-role="countNodes">0</span>)</span>
                <span style="display:flex;gap:6px;align-items:center;">
                  <button class="ppath-mini-del" data-role="btnClearHighlights" style="font-size:11px !important;color:#d97706 !important;display:none;">清除重点</button>
                  <button class="ppath-mini-del" data-role="btnClearAll" style="font-size:11px !important;">清空画布</button>
                </span>
              </div>
              <div data-role="nodesList"></div>
            </div>
            <div class="ppath-card">
              <div class="ppath-card-title"><span>调控关系 (<span data-role="countEdges">0</span>)</span></div>
              <div data-role="edgesList"></div>
            </div>
          </div>

          <!-- Tab: DSL -->
          <div class="ppath-sidebar-body" data-tab-panel="dsl" style="display:none;">
            <div class="ppath-card" style="flex:1;display:flex;flex-direction:column;">
              <div class="ppath-card-title"><span>📝 调控通路文本源码</span></div>
              <div style="font-size:11px;color:var(--pp-text-secondary);margin-bottom:7px;line-height:1.5;">
                支持批量编辑或粘贴文献调控行，修改后点击同步立即重排并保存到当前 <code>.ppath</code> 文件。
              </div>
              <textarea class="ppath-textarea ppath-mono" data-role="dslTextarea" style="flex:1;min-height:240px;" spellcheck="false"></textarea>
              <div class="ppath-field-row" style="margin-top:8px;margin-bottom:0;">
                <button class="ppath-btn ppath-btn-primary" data-role="btnApplyDsl" style="flex:1;">同步并自动排版</button>
                <button class="ppath-btn" data-role="btnCopyDsl">复制源码</button>
              </div>
            </div>
          </div>
        </aside>

        <!-- Main Interactive SVG Stage -->
        <div class="ppath-stage-wrap" data-role="stageWrap">
          <div class="ppath-canvas-controls">
            <div class="ppath-floating-bar">
              <button class="ppath-btn ppath-btn-icon" data-role="btnZoomIn" title="放大">＋</button>
              <button class="ppath-btn ppath-btn-icon" data-role="btnZoomOut" title="缩小">－</button>
              <button class="ppath-btn" data-role="btnFit" title="居中适配 (F)">适配</button>
              <button class="ppath-btn" data-role="btnConnectMode" title="拖线连箭头模式（也可按住 Shift 拖拽）">🔗 拖线</button>
              <button class="ppath-btn" data-role="btnFocusHighlight" title="聚光灯聚焦模式：仅高亮重点标注的因子及其直接连线">🔦 聚焦</button>
              <button class="ppath-btn ppath-btn-active" data-role="btnEdgeLabels" title="显示或隐藏连线证据文字">🏷 备注</button>
              <button class="ppath-btn ppath-btn-icon" data-role="btnGrid" title="显示/隐藏点阵背景">▦</button>
            </div>
          </div>

          <svg class="ppath-svg" data-role="svg" xmlns="http://www.w3.org/2000/svg">
            <g data-role="viewport">
              <g data-role="layerGroups"></g>
              <g data-role="layerComplexes"></g>
              <g data-role="layerEdges"></g>
              <g data-role="layerNodes"></g>
              <g data-role="layerGroupEdges"></g>
              <g data-role="layerDraft"></g>
            </g>
          </svg>

          <div class="ppath-empty-guide" data-role="emptyGuide" style="display:none;">
            <div style="font-size:34px;">🌱</div>
            <h3>植物生物学文献调控白板</h3>
            <p>在左侧输入如 <code class="ppath-mono">DELLA -| PIF4</code> 或载入经典示例。<br/>拖拽节点微调，按住节点底部圆点拖向另一因子即可连线，双击节点可打开/创建基因笔记。</p>
          </div>

          <div class="ppath-legend-box">
            <div class="ppath-legend-header" data-role="legendToggle">
              <span>图例说明</span>
              <span data-role="legendArrow" style="font-size:10px;color:var(--pp-text-muted);">▾</span>
            </div>
            <div data-role="legendContent">
              <div class="ppath-legend-grid">
                <div class="ppath-legend-row"><svg width="32" height="12"><line x1="2" y1="6" x2="22" y2="6" stroke="var(--pp-promote)" stroke-width="2"/><path d="M 30 6 L 20 2 L 22.5 6 L 20 10 Z" fill="var(--pp-promote)"/></svg><span>直接促进</span></div>
                <div class="ppath-legend-row"><svg width="32" height="12"><line x1="2" y1="6" x2="27" y2="6" stroke="var(--pp-inhibit)" stroke-width="2"/><line x1="27" y1="1.5" x2="27" y2="10.5" stroke="var(--pp-inhibit)" stroke-width="2.4" stroke-linecap="round"/></svg><span>直接抑制</span></div>
                <div class="ppath-legend-row"><svg width="32" height="12"><line x1="2" y1="6" x2="22" y2="6" stroke="var(--pp-promote)" stroke-width="2" stroke-dasharray="4 3"/><path d="M 30 6 L 20 2 L 22.5 6 L 20 10 Z" fill="var(--pp-promote)"/></svg><span>间接促进</span></div>
                <div class="ppath-legend-row"><svg width="32" height="12"><line x1="2" y1="6" x2="27" y2="6" stroke="var(--pp-inhibit)" stroke-width="2" stroke-dasharray="4 3"/><line x1="27" y1="1.5" x2="27" y2="10.5" stroke="var(--pp-inhibit)" stroke-width="2.4" stroke-linecap="round"/></svg><span>间接抑制</span></div>
                <div class="ppath-legend-row"><svg width="32" height="12"><line x1="7" y1="6" x2="23" y2="6" stroke="var(--pp-mixed)" stroke-width="2"/><line x1="5" y1="1.5" x2="5" y2="10.5" stroke="var(--pp-inhibit)" stroke-width="2.2" stroke-linecap="round"/><path d="M 30 6 L 21 2 L 23.2 6 L 21 10 Z" fill="var(--pp-promote)"/></svg><span>双向/负反馈</span></div>
                <div class="ppath-legend-row"><svg width="32" height="14"><line x1="2" y1="7" x2="30" y2="7" stroke="var(--pp-unknown-line)" stroke-width="2"/><circle cx="16" cy="7" r="5.5" fill="var(--pp-bg-panel)" stroke="var(--pp-unknown)" stroke-width="1.3"/><text x="16" y="10" text-anchor="middle" font-size="8.5" font-weight="700" fill="var(--pp-unknown)">?</text></svg><span>未知/存疑</span></div>
              </div>
              <div class="ppath-legend-types" data-role="legendTypes"></div>
            </div>
          </div>

          <div class="ppath-inspector" data-role="inspector"></div>
          <div class="ppath-tooltip" data-role="tooltip"></div>
          <div class="ppath-toast" data-role="toast"></div>
        </div>
      </div>

      <!-- Layout Popover -->
      <div class="ppath-popover" data-role="layoutPopover">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="font-size:13px;">✨ 智能排版与拓扑分析</strong>
          <button class="ppath-mini-del" data-role="btnClosePopover">✕</button>
        </div>
        <div data-role="layoutAnalysisText" style="font-size:11.5px;color:var(--pp-text-secondary);line-height:1.5;"></div>
        <div class="ppath-metrics-bar" data-role="metricsBar"></div>
        <div data-role="layoutOptions"></div>
      </div>

      <!-- Export Modal -->
      <div class="ppath-modal-backdrop" data-role="exportModal">
        <div class="ppath-modal">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:14.5px;">导出到 Obsidian 仓库</strong>
            <button class="ppath-mini-del" data-role="btnCloseExport" style="font-size:15px !important;">✕</button>
          </div>
          <div style="font-size:11.5px;color:var(--pp-text-secondary);margin-bottom:8px;">
            文件将直接保存到当前白板同目录，图片导出后会自动复制 <code>![[嵌入链接]]</code> 到剪贴板。
          </div>
          <div class="ppath-export-grid">
            <button class="ppath-export-card" data-role="expSvg"><h4>📐 保存矢量 SVG 到库</h4><p>无限清晰，自动复制 <code>![[xxx.svg]]</code> 便于直接嵌入文献笔记或论文精修。</p></button>
            <button class="ppath-export-card" data-role="expPng"><h4>🖼 保存 3× 高清 PNG 到库</h4><p>高分辨率科研配图，自动复制嵌入链接，适合笔记与组会 PPT。</p></button>
            <button class="ppath-export-card" data-role="expCanvas"><h4>🗂 生成原生白板 (.canvas)</h4><p>导出并打开为 Obsidian 原生 Canvas 白板，便于与论文截图混排。</p></button>
            <button class="ppath-export-card" data-role="expMarkdown"><h4>📝 生成 Markdown 文献笔记</h4><p>自动生成调控关系证据表、基因双向链接 <code>[[Gene]]</code> 与 Mermaid 备份。</p></button>
          </div>
        </div>
      </div>
    `;

    this.contentEl.appendChild(this.rootEl);
    this.initTypeSelects();
    this.bindEvents();

    // Auto re-render when Obsidian toggles light/dark theme
    this.registerEvent(this.app.workspace.on('css-change', () => this.renderSVG()));

    // Auto fit on Obsidian pane resize
    if (typeof ResizeObserver !== 'undefined') {
      let rt = null;
      this.resizeObserver = new ResizeObserver(() => {
        clearTimeout(rt);
        rt = setTimeout(() => { if (this.graph.nodes.length) this.fitToView(false); }, 90);
      });
      this.resizeObserver.observe(this.q('stageWrap'));
    }
  }

  async onClose() {
    if (this.animFrame) cancelAnimationFrame(this.animFrame);
    if (this.resizeObserver) this.resizeObserver.disconnect();
    clearTimeout(this.toastTimer);
    clearTimeout(this.clearArmTimer);
  }

  getViewData() {
    this.graph.title = this.file ? this.file.basename : (this.graph.title || '植物调控通路');
    return JSON.stringify(this.graph, null, 2);
  }

  setViewData(data, clear) {
    if (this._suppressNextSetData) { this._suppressNextSetData = false; return; }
    const text = (data || '').trim();
    let loaded = null;
    if (text) {
      try {
        const obj = JSON.parse(text);
        if (obj && Array.isArray(obj.nodes) && Array.isArray(obj.edges)) {
          loaded = {
            version: 1,
            title: this.file ? this.file.basename : (obj.title || '植物调控通路'),
            layoutMode: obj.layoutMode || 'auto',
            monochrome: !!obj.monochrome,
            showEdgeLabels: obj.showEdgeLabels !== false,
            nodes: obj.nodes,
            edges: obj.edges,
            groups: Array.isArray(obj.groups) ? obj.groups : [],
            groupEdges: Array.isArray(obj.groupEdges) ? obj.groupEdges : []
          };
        }
      } catch (_e) {
        // Fallback: allow pasting plain DSL directly into a .ppath file!
        loaded = buildGraphFromDsl(this.file ? this.file.basename : '植物调控通路', text);
      }
    }
    if (!loaded) {
      loaded = { version: 1, title: this.file ? this.file.basename : '新建植物调控通路', layoutMode: 'auto', monochrome: false, showEdgeLabels: true, nodes: [], edges: [], groups: [], groupEdges: [] };
    }
    this.graph = loaded;
    this.selectedType = null;
    this.selectedId = null;
    if (clear || this.historyStack.length === 0) {
      this.historyStack = [JSON.stringify(this.graph)];
      this.historyPtr = 0;
    }
    this.applyPrefsUI();
    this.updateUndoButtons();
    this.syncSideViews();
    const needsCoords = this.graph.nodes.length > 0 && this.graph.nodes.every(n => !n.x && !n.y);
    if (needsCoords) {
      this.runAutoLayout({ respectPinned: false, animate: false, fitAfter: true, notifySwitch: false, save: false });
    } else {
      const analysis = analyzeTopology(this.graph.nodes, this.graph.edges);
      this.lastAnalysis = analysis;
      this.activeLayout = this.graph.layoutMode === 'auto' ? analysis.recommended : this.graph.layoutMode;
      this.updateLayoutUI();
      this.renderSVG();
      setTimeout(() => this.fitToView(false), 30);
    }
  }

  clear() {
    this.graph = { version: 1, title: '新建植物调控通路', layoutMode: 'auto', monochrome: false, showEdgeLabels: true, nodes: [], edges: [], groups: [], groupEdges: [] };
    this.selectedType = null;
    this.selectedId = null;
  }

  initTypeSelects() {
    const opts = '<option value="auto">自动识别类别</option>' + Object.entries(NODE_TYPES).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
    this.q('formSrcType').innerHTML = opts;
    this.q('formTgtType').innerHTML = opts;
    this.q('soloType').innerHTML = opts;
  }

  applyPrefsUI() {
    this.q('btnMono').textContent = this.graph.monochrome ? '⬛ 黑白' : '🎨 彩色';
    this.q('stageWrap').classList.toggle('ppath-no-grid', !this.showGrid);
    this.q('stageWrap').classList.toggle('ppath-connect-mode', this.connectMode);
    this.q('btnConnectMode').classList.toggle('ppath-btn-active', this.connectMode);
    this.q('btnEdgeLabels').classList.toggle('ppath-btn-active', this.graph.showEdgeLabels !== false);
    const hlCnt = this.graph.nodes.filter(n => n.highlighted).length;
    const fBtn = this.q('btnFocusHighlight');
    if (fBtn) {
      fBtn.classList.toggle('ppath-btn-active', this.focusHighlighted && hlCnt > 0);
      fBtn.textContent = hlCnt > 0 ? `🔦 聚焦 (${hlCnt})` : '🔦 聚焦';
    }
    const clrHl = this.q('btnClearHighlights');
    if (clrHl) clrHl.style.display = hlCnt > 0 ? 'inline-block' : 'none';
  }

  commitChange(save = true) {
    const snap = JSON.stringify(this.graph);
    this.historyStack = this.historyStack.slice(0, this.historyPtr + 1);
    this.historyStack.push(snap);
    if (this.historyStack.length > 50) this.historyStack.shift();
    this.historyPtr = this.historyStack.length - 1;
    this.updateUndoButtons();
    if (save) {
      this._suppressNextSetData = true;
      this.requestSave();
      setTimeout(() => { this._suppressNextSetData = false; }, 600);
    }
  }

  updateUndoButtons() {
    this.q('btnUndo').disabled = this.historyPtr <= 0;
    this.q('btnRedo').disabled = this.historyPtr >= this.historyStack.length - 1;
  }

  showToast(msg) {
    const t = this.q('toast');
    t.textContent = msg;
    t.classList.add('ppath-show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove('ppath-show'), 3400);
  }

  /* --- Obsidian Gene Note Bi-Directional Link --- */
  hasMatchingVaultNote(label) {
    if (!this.app?.metadataCache) return false;
    const src = this.file ? this.file.path : '';
    return !!this.app.metadataCache.getFirstLinkpathDest(label, src);
  }

  async openOrCreateGeneNote(node, prefetchedDetail = null) {
    const srcPath = this.file ? this.file.path : '';
    const existing = this.app.metadataCache.getFirstLinkpathDest(node.label, srcPath);
    if (existing) {
      const leaf = this.app.workspace.getLeaf('split');
      await leaf.openFile(existing);
      new Notice(`已打开基因笔记：${existing.basename}`);
      return;
    }
    let detail = prefetchedDetail;
    if (!detail && this.atOnline) {
      try {
        const lookupKey = node.geneInfo?.tair_id || node.label;
        detail = await atFetchJson(`/api/gene/${encodeURIComponent(lookupKey)}`);
        node.geneInfo = summarizeGeneInfo(detail);
        this.commitChange();
      } catch (_e) {}
    }
    const folder = this.file?.parent?.path && this.file.parent.path !== '/' ? this.file.parent.path + '/' : '';
    const targetPath = normalizePath(`${folder}${safeFilename(node.label)}.md`);
    const pathwayLink = this.file ? `[[${this.file.name}]]` : '';
    const content = formatRichGeneNote(node, detail, pathwayLink);
    const created = await this.app.vault.create(targetPath, content);
    const leaf = this.app.workspace.getLeaf('split');
    await leaf.openFile(created);
    this.renderSVG();
    new Notice(detail ? `已创建含 AtGeneAtlas 完整档案的基因笔记：${created.basename}` : `已创建并打开基因笔记：${created.basename}`);
  }

  /* --- Layout & Animation --- */
  runAutoLayout({ respectPinned = true, animate = true, fitAfter = true, notifySwitch = true, save = true } = {}) {
    const prevLayout = this.activeLayout;
    const hasFocus = this.graph.nodes.some(n => getNodeFocusLevel(n) > 0);
    const forceFocusLayout = this.focusHighlighted && hasFocus;
    const { positions, groupRects, activeMode, analysis } = computeGraphLayout(this.graph, forceFocusLayout ? 'focus_centric' : null);
    this.activeLayout = activeMode;
    this.lastAnalysis = analysis;

    const groups = this.graph.groups || [];
    const gStarts = new Map(), gTargets = new Map();
    const pinnedGroupShifts = new Map();
    for (const g of groups) {
      gStarts.set(g.id, { x: g.x || 0, y: g.y || 0, w: g.w || 220, h: g.h || 120 });
      const tr = groupRects?.get(g.id) || { x: g.x || 0, y: g.y || 0, w: g.w || 220, h: g.h || 120 };
      if (respectPinned && g.pinned) {
        pinnedGroupShifts.set(g.id, { dx: (g.x || 0) - tr.x, dy: (g.y || 0) - tr.y });
        gTargets.set(g.id, { x: g.x || 0, y: g.y || 0, w: tr.w, h: tr.h });
      } else {
        gTargets.set(g.id, tr);
      }
    }

    const starts = new Map(), targets = new Map();
    for (const n of this.graph.nodes) {
      starts.set(n.id, { x: n.x || 0, y: n.y || 0 });
      const p = positions.get(n.id) || { x: 0, y: 0 };
      const shift = n.groupId ? pinnedGroupShifts.get(n.groupId) : null;
      if (respectPinned && n.pinned) targets.set(n.id, { x: n.x, y: n.y });
      else if (shift) targets.set(n.id, { x: p.x + shift.dx, y: p.y + shift.dy });
      else targets.set(n.id, p);
    }

    if (notifySwitch && this.graph.layoutMode === 'auto' && prevLayout !== activeMode && this.graph.nodes.length >= 3) {
      this.showToast(`✨ 已自动切换为「${LAYOUT_META[activeMode].name}」：${analysis.reason}`);
    }
    this.updateLayoutUI();

    const finish = () => {
      for (const n of this.graph.nodes) { const t = targets.get(n.id); n.x = t.x; n.y = t.y; }
      for (const g of groups) { const t = gTargets.get(g.id); g.x = t.x; g.y = t.y; g.w = t.w; g.h = t.h; }
      this.renderSVG();
      if (fitAfter) this.fitToView(animate);
      if (save) {
        this._suppressNextSetData = true;
        this.requestSave();
        setTimeout(() => { this._suppressNextSetData = false; }, 600);
      }
    };

    if (!animate || (this.graph.nodes.length === 0 && groups.length === 0)) { finish(); return; }
    if (this.animFrame) cancelAnimationFrame(this.animFrame);
    const t0 = performance.now(), dur = 380;
    const step = now => {
      const p = Math.min(1, (now - t0) / dur), ease = 1 - Math.pow(1 - p, 3);
      for (const n of this.graph.nodes) {
        const s = starts.get(n.id), t = targets.get(n.id);
        n.x = s.x + (t.x - s.x) * ease; n.y = s.y + (t.y - s.y) * ease;
      }
      for (const g of groups) {
        const s = gStarts.get(g.id), t = gTargets.get(g.id);
        g.x = s.x + (t.x - s.x) * ease; g.y = s.y + (t.y - s.y) * ease;
        g.w = s.w + (t.w - s.w) * ease; g.h = s.h + (t.h - s.h) * ease;
      }
      this.renderSVG();
      if (p < 1) this.animFrame = requestAnimationFrame(step);
      else { this.animFrame = null; finish(); }
    };
    this.animFrame = requestAnimationFrame(step);
  }

  /* --- SVG Renderer --- */
  getEdgeColors(e) {
    const dark = this.isDark();
    if (this.graph.monochrome) {
      const ink = dark ? '#dce6df' : '#222b25';
      return { shaft: ink, srcHead: ink, tgtHead: ink, badge: ink };
    }
    const cPro = dark ? '#40c080' : '#1e7a4c', cInh = dark ? '#ef635d' : '#c83e3b';
    const cMix = dark ? '#9a8fe0' : '#5c5488', cUnk = dark ? '#f0b44c' : '#b7791f', cLine = dark ? '#93a69c' : '#65756d';
    const ends = [e.sourceEnd, e.targetEnd].filter(x => x !== 'none');
    if (!ends.length) return { shaft: cLine, srcHead: cLine, tgtHead: cLine, badge: cUnk };
    if (ends.includes('arrow') && ends.includes('bar')) return { shaft: cMix, srcHead: e.sourceEnd === 'arrow' ? cPro : cInh, tgtHead: e.targetEnd === 'arrow' ? cPro : cInh, badge: cUnk };
    const main = ends.includes('bar') ? cInh : cPro;
    return { shaft: main, srcHead: main, tgtHead: main, badge: e.unknown ? cUnk : main };
  }

  buildNodeShapeSVG(node, dark, mono) {
    const { w, h } = getNodeSize(node), a = w / 2, b = h / 2;
    const spec = NODE_TYPES[node.type] || NODE_TYPES.gene;
    const fill = mono ? (dark ? '#1e2722' : '#ffffff') : (dark ? spec.darkFill : spec.fill);
    const stroke = mono ? (dark ? '#cfd9d2' : '#263029') : (dark ? spec.darkStroke : spec.stroke);
    const g = svgEl('g');
    if (spec.shape === 'ellipse') g.appendChild(svgEl('ellipse', { class: 'ppath-node-shape', cx: 0, cy: 0, rx: a, ry: b, fill, stroke, 'stroke-width': 1.8 }));
    else if (spec.shape === 'diamond') g.appendChild(svgEl('polygon', { class: 'ppath-node-shape', points: `0,${-b} ${a},0 0,${b} ${-a},0`, fill, stroke, 'stroke-width': 1.8, 'stroke-linejoin': 'round' }));
    else if (spec.shape === 'hex') { const c = Math.min(14, a * 0.28); g.appendChild(svgEl('polygon', { class: 'ppath-node-shape', points: `${a},0 ${a-c},${b} ${-a+c},${b} ${-a},0 ${-a+c},${-b} ${a-c},${-b}`, fill, stroke, 'stroke-width': 1.8, 'stroke-linejoin': 'round' })); }
    else if (spec.shape === 'cutrect') { const c = 10; g.appendChild(svgEl('polygon', { class: 'ppath-node-shape', points: `${-a+c},${-b} ${a-c},${-b} ${a},${-b+c} ${a},${b-c} ${a-c},${b} ${-a+c},${b} ${-a},${b-c} ${-a},${-b+c}`, fill, stroke, 'stroke-width': 1.8, 'stroke-linejoin': 'round' })); }
    else if (spec.shape === 'pill') g.appendChild(svgEl('rect', { class: 'ppath-node-shape', x: -a, y: -b, width: w, height: h, rx: b, ry: b, fill, stroke, 'stroke-width': 1.8 }));
    else if (spec.shape === 'double') {
      g.appendChild(svgEl('rect', { class: 'ppath-node-shape', x: -a, y: -b, width: w, height: h, rx: 10, ry: 10, fill, stroke, 'stroke-width': 1.8 }));
      g.appendChild(svgEl('rect', { x: -a + 4, y: -b + 4, width: w - 8, height: h - 8, rx: 7, ry: 7, fill: 'none', stroke, 'stroke-width': 0.9, opacity: 0.6 }));
    } else g.appendChild(svgEl('rect', { class: 'ppath-node-shape', x: -a, y: -b, width: w, height: h, rx: 8, ry: 8, fill, stroke, 'stroke-width': 1.8, ...(spec.shape === 'tag' ? { 'stroke-dasharray': '6 2' } : {}) }));
    return { g, textColor: mono ? (dark ? '#edf3ef' : '#1b241e') : (dark ? spec.darkText : spec.text), stroke };
  }

  buildHighlightHaloSVG(node, dark, mono) {
    const lv = getNodeFocusLevel(node) || 1;
    const { w, h } = getNodeSize(node), pad = lv >= 3 ? 6.5 : (lv === 2 ? 5.5 : 4.2), a = w / 2 + pad, b = h / 2 + pad;
    const spec = NODE_TYPES[node.type] || NODE_TYPES.gene;
    const palettes = {
      1: { glow: dark ? '#fbbf24' : '#f59e0b', ring: dark ? '#fcd34d' : '#d97706', stars: '★' },
      2: { glow: dark ? '#fb923c' : '#f97316', ring: dark ? '#fdba74' : '#ea580c', stars: '★★' },
      3: { glow: dark ? '#f87171' : '#ef4444', ring: dark ? '#fca5a5' : '#dc2626', stars: '★★★' },
    };
    const pal = palettes[lv] || palettes[1];
    const glowCol = mono ? (dark ? '#e5efe8' : '#1c2920') : pal.glow;
    const ringCol = mono ? (dark ? '#ffffff' : '#111813') : pal.ring;
    const g = svgEl('g', { 'pointer-events': 'none' });
    const makeShape = (extraPad, attrs) => {
      const aa = a + extraPad, bb = b + extraPad;
      if (spec.shape === 'ellipse') return svgEl('ellipse', { cx: 0, cy: 0, rx: aa, ry: bb, ...attrs });
      if (spec.shape === 'diamond') return svgEl('polygon', { points: `0,${-bb} ${aa},0 0,${bb} ${-aa},0`, 'stroke-linejoin': 'round', ...attrs });
      if (spec.shape === 'hex') { const c = Math.min(15, aa * 0.28); return svgEl('polygon', { points: `${aa},0 ${aa-c},${bb} ${-aa+c},${bb} ${-aa},0 ${-aa+c},${-bb} ${aa-c},${-bb}`, 'stroke-linejoin': 'round', ...attrs }); }
      if (spec.shape === 'cutrect') { const c = 11; return svgEl('polygon', { points: `${-aa+c},${-bb} ${aa-c},${-bb} ${aa},${-bb+c} ${aa},${bb-c} ${aa-c},${bb} ${-aa+c},${bb} ${-aa},${bb-c} ${-aa},${-bb+c}`, 'stroke-linejoin': 'round', ...attrs }); }
      const r = spec.shape === 'pill' ? bb : (spec.shape === 'double' ? 12 : 10);
      return svgEl('rect', { x: -aa, y: -bb, width: aa * 2, height: bb * 2, rx: r, ry: r, ...attrs });
    };
    g.appendChild(makeShape(0, { fill: 'none', stroke: glowCol, 'stroke-width': lv >= 3 ? 9 : (lv === 2 ? 7.5 : 6), opacity: 0.34 }));
    g.appendChild(makeShape(0, { fill: 'none', stroke: ringCol, 'stroke-width': lv >= 3 ? 2.8 : 2.2, 'stroke-dasharray': mono ? '5 2' : 'none' }));
    if (lv >= 3) {
      g.appendChild(makeShape(4.5, { fill: 'none', stroke: glowCol, 'stroke-width': 1.4, 'stroke-dasharray': '4 3', opacity: 0.78 }));
    }
    // Corner star-level pill badge
    const bw = lv === 1 ? 18 : (lv === 2 ? 26 : 34);
    const badge = svgEl('g', { transform: `translate(${(w / 2 - 2).toFixed(1)},${(-h / 2 - 3).toFixed(1)})` });
    badge.appendChild(svgEl('rect', { x: -bw / 2, y: -8.5, width: bw, height: 17, rx: 8.5, fill: ringCol, stroke: dark ? '#141b17' : '#ffffff', 'stroke-width': 1.4 }));
    badge.appendChild(svgEl('text', { x: 0, y: 3.4, 'text-anchor': 'middle', 'font-size': 9.5, 'font-weight': 800, fill: '#ffffff', 'letter-spacing': '-0.5px' }, pal.stars));
    g.appendChild(badge);
    return g;
  }

  drawEndCap(group, x, y, ux, uy, type, color, scale = 1) {
    if (type === 'none') return;
    const deg = Math.atan2(uy, ux) * 180 / Math.PI;
    if (type === 'arrow') group.appendChild(svgEl('path', { d: 'M 0 0 L -11.5 -5.2 L -8.8 0 L -11.5 5.2 Z', fill: color, transform: `translate(${x.toFixed(2)},${y.toFixed(2)}) rotate(${deg.toFixed(2)}) scale(${scale})` }));
    else if (type === 'bar') group.appendChild(svgEl('line', { x1: 0, y1: -8.5 * scale, x2: 0, y2: 8.5 * scale, stroke: color, 'stroke-width': 2.8 * scale, 'stroke-linecap': 'round', transform: `translate(${x.toFixed(2)},${y.toFixed(2)}) rotate(${deg.toFixed(2)})` }));
  }

  renderSVG() {
    this.hideTooltip();
    const groupsLayer = this.q('layerGroups'), complexesLayer = this.q('layerComplexes'), groupEdgesLayer = this.q('layerGroupEdges');
    const edgesLayer = this.q('layerEdges'), nodesLayer = this.q('layerNodes');
    if (!edgesLayer || !nodesLayer) return;
    if (groupsLayer) groupsLayer.innerHTML = '';
    if (complexesLayer) complexesLayer.innerHTML = '';
    if (groupEdgesLayer) groupEdgesLayer.innerHTML = '';
    edgesLayer.innerHTML = ''; nodesLayer.innerHTML = '';

    const groups = this.graph.groups || [];
    const groupEdges = this.graph.groupEdges || [];
    this.q('emptyGuide').style.display = (this.graph.nodes.length || groups.length) ? 'none' : 'block';

    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const dark = this.isDark(), mono = !!this.graph.monochrome;
    const canvasBg = dark ? '#141b17' : '#fafbf8';
    const placedLabels = [];

    // Identify collapsed groups so we hide their inner nodes/edges cleanly
    const collapsedGroupIds = new Set(groups.filter(g => g.collapsed).map(g => g.id));
    const hiddenNodeIds = new Set(this.graph.nodes.filter(n => n.groupId && collapsedGroupIds.has(n.groupId)).map(n => n.id));
    const highlightedIds = new Set(this.graph.nodes.filter(n => n.highlighted).map(n => n.id));
    const focusActive = this.focusHighlighted && highlightedIds.size > 0;

    // 1. Render Network Blocks (Groups)
    const groupRectMap = new Map();
    for (const grp of groups) {
      const w = Math.max(170, grp.w || 220), h = Math.max(52, grp.h || 120);
      const x = grp.x || 0, y = grp.y || 0;
      const headerH = grp.note ? 44 : 32;
      groupRectMap.set(grp.id, { id: grp.id, x, y, w, h });
      const pal = GROUP_COLORS[grp.color] || GROUP_COLORS.emerald;
      const fill = mono ? (dark ? 'rgba(30,39,34,0.45)' : 'rgba(246,248,246,0.7)') : (dark ? pal.darkFill : pal.fill);
      const headerFill = mono ? (dark ? 'rgba(200,210,204,0.12)' : 'rgba(38,48,41,0.08)') : (dark ? pal.darkHeader : pal.header);
      const stroke = mono ? (dark ? '#9fb0a5' : '#4a5a50') : (dark ? pal.darkStroke : pal.stroke);
      const textCol = mono ? (dark ? '#e8f0eb' : '#1b241e') : (dark ? pal.darkText : pal.text);
      const memberCount = this.graph.nodes.filter(n => n.groupId === grp.id).length;

      const gg = svgEl('g', {
        class: 'ppath-svg-group' + (this.selectedType === 'group' && this.selectedId === grp.id ? ' ppath-selected' : ''),
        transform: `translate(${x.toFixed(2)},${y.toFixed(2)})`
      });
      // Main rounded container
      gg.appendChild(svgEl('rect', {
        class: 'ppath-group-box', x: -w / 2, y: -h / 2, width: w, height: h, rx: 14, ry: 14,
        fill, stroke, 'stroke-width': 1.8, 'stroke-dasharray': grp.collapsed ? 'none' : '8 4'
      }));
      // Header bar
      gg.appendChild(svgEl('rect', {
        x: -w / 2, y: -h / 2, width: w, height: Math.min(headerH, h), rx: 14, ry: 14,
        fill: headerFill, stroke: 'none'
      }));
      if (!grp.collapsed) {
        gg.appendChild(svgEl('line', {
          x1: -w / 2 + 8, y1: -h / 2 + headerH, x2: w / 2 - 8, y2: -h / 2 + headerH,
          stroke, 'stroke-width': 0.9, opacity: 0.35
        }));
      }
      // Title & member count
      gg.appendChild(svgEl('text', {
        x: -w / 2 + 14, y: -h / 2 + 21, 'font-size': 13, 'font-weight': 700, fill: textCol, 'pointer-events': 'none'
      }, `${grp.title}${grp.collapsed ? ` (${memberCount})` : ''}`));
      // Note subtitle
      if (grp.note && grp.note.trim()) {
        const noteStr = grp.note.length > 26 ? grp.note.slice(0, 25) + '…' : grp.note;
        gg.appendChild(svgEl('text', {
          x: -w / 2 + 14, y: -h / 2 + 37, 'font-size': 10.5, fill: textCol, opacity: 0.78, 'pointer-events': 'none'
        }, noteStr));
      }
      // Collapse / expand toggle button (top-right)
      const colBtn = svgEl('g', { class: 'ppath-group-collapse-btn', transform: `translate(${w / 2 - 18},${-h / 2 + 16})` });
      colBtn.appendChild(svgEl('circle', { r: 10, fill: canvasBg, stroke, 'stroke-width': 1.1, opacity: 0.88 }));
      colBtn.appendChild(svgEl('text', { x: 0, y: 3.8, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: textCol }, grp.collapsed ? '▸' : '▾'));
      colBtn.addEventListener('pointerdown', ev => {
        ev.stopPropagation();
        grp.collapsed = !grp.collapsed;
        this.commitChange();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
      });
      gg.appendChild(colBtn);

      // Macro connect port (bottom-center of block!)
      const gPort = svgEl('circle', { class: 'ppath-group-port', cx: 0, cy: h / 2 + 1, r: 6.5, fill: stroke, stroke: '#fff', 'stroke-width': 2 });
      gPort.addEventListener('pointerdown', ev => { ev.stopPropagation(); this.startGroupEdgeDrag(ev, grp); });
      gg.appendChild(gPort);

      gg.addEventListener('pointerdown', ev => this.onGroupPointerDown(ev, grp));
      if (groupsLayer) groupsLayer.appendChild(gg);
    }

    // 1.5 Render Protein Complexes (glued interacting factor capsules)
    if (complexesLayer) {
      for (const cpx of (this.graph.complexes || [])) {
        const members = (cpx.memberIds || []).map(id => nodeMap.get(id)).filter(m => m && !hiddenNodeIds.has(m.id));
        if (members.length < 2) continue;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const m of members) {
          const sz = getNodeSize(m);
          minX = Math.min(minX, m.x - sz.w / 2); maxX = Math.max(maxX, m.x + sz.w / 2);
          minY = Math.min(minY, m.y - sz.h / 2); maxY = Math.max(maxY, m.y + sz.h / 2);
        }
        const padX = 11, padTop = 19, padBot = 9;
        const x = minX - padX, y = minY - padTop, w = (maxX - minX) + padX * 2, h = (maxY - minY) + padTop + padBot;
        const cpxDimmed = focusActive && !members.some(m => highlightedIds.has(m.id));
        const isSel = this.selectedType === 'complex' && this.selectedId === cpx.id;
        const fill = mono ? (dark ? 'rgba(180,194,185,0.10)' : 'rgba(38,48,41,0.05)') : (dark ? 'rgba(139,92,246,0.15)' : 'rgba(124,92,224,0.09)');
        const stroke = mono ? (dark ? '#a9bab0' : '#4a5a50') : (dark ? '#a78bfa' : '#7c5ce0');
        const pillFill = mono ? (dark ? '#233028' : '#eef2ef') : (dark ? '#2b2048' : '#f3effd');

        const cg = svgEl('g', {
          class: 'ppath-svg-complex' + (isSel ? ' ppath-selected' : '') + (cpxDimmed ? ' ppath-dimmed' : ''),
          ...(cpxDimmed ? { opacity: '0.22' } : {})
        });
        cg.appendChild(svgEl('rect', {
          class: 'ppath-complex-shell', x: x.toFixed(2), y: y.toFixed(2), width: w.toFixed(2), height: h.toFixed(2),
          rx: 20, ry: 20, fill, stroke, 'stroke-width': isSel ? 2.6 : 1.9
        }));
        for (let i = 0; i < members.length - 1; i++) {
          const a = members[i], b = members[i + 1];
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          cg.appendChild(svgEl('circle', { cx: mx.toFixed(2), cy: my.toFixed(2), r: 6.5, fill: stroke, opacity: 0.24, 'pointer-events': 'none' }));
        }
        const titleTxt = `🧩 ${cpx.name || members.map(m => m.label).join('–')}`;
        const pillW = Math.min(w + 26, Math.max(76, estimateTextWidth(titleTxt) * 0.8 + 16));
        const cx = x + w / 2;
        cg.appendChild(svgEl('rect', {
          x: (cx - pillW / 2).toFixed(2), y: (y - 9.5).toFixed(2), width: pillW.toFixed(2), height: 18,
          rx: 9, ry: 9, fill: pillFill, stroke, 'stroke-width': 1.2
        }));
        cg.appendChild(svgEl('text', {
          x: cx.toFixed(2), y: (y + 3).toFixed(2), 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 700, fill: stroke, 'pointer-events': 'none'
        }, titleTxt));

        cg.addEventListener('pointerdown', ev => this.onComplexPointerDown(ev, cpx));
        complexesLayer.appendChild(cg);
      }
    }

    // 2. Render Node-to-Node Edges (skip edges whose endpoints are hidden inside a collapsed block)
    const pairGroups = new Map();
    for (const e of this.graph.edges) {
      if (hiddenNodeIds.has(e.source) || hiddenNodeIds.has(e.target)) continue;
      const k = e.source < e.target ? `${e.source}__${e.target}` : `${e.target}__${e.source}`;
      if (!pairGroups.has(k)) pairGroups.set(k, []);
      pairGroups.get(k).push(e);
    }

    const visibleNodes = this.graph.nodes.filter(n => !hiddenNodeIds.has(n.id));
    for (const e of this.graph.edges) {
      if (hiddenNodeIds.has(e.source) || hiddenNodeIds.has(e.target)) continue;
      const k = e.source < e.target ? `${e.source}__${e.target}` : `${e.target}__${e.source}`;
      const grp = pairGroups.get(k);
      const geom = computeEdgeGeometry(e, nodeMap, visibleNodes, grp.indexOf(e), grp.length);
      if (!geom) continue;
      const colors = this.getEdgeColors(e);
      const edgeDimmed = focusActive && !highlightedIds.has(e.source) && !highlightedIds.has(e.target);
      const g = svgEl('g', {
        class: 'ppath-svg-edge' + (this.selectedType === 'edge' && this.selectedId === e.id ? ' ppath-selected' : '') + (edgeDimmed ? ' ppath-dimmed' : ''),
        ...(edgeDimmed ? { opacity: '0.22' } : {})
      });
      g.appendChild(svgEl('path', { class: 'ppath-edge-hit', d: geom.d }));
      const shaftAttrs = { class: 'ppath-edge-shaft', d: geom.d, fill: 'none', stroke: colors.shaft, 'stroke-width': 2.2, 'stroke-linecap': 'round' };
      if (e.style === 'dashed') shaftAttrs['stroke-dasharray'] = '7 5';
      g.appendChild(svgEl('path', shaftAttrs));
      this.drawEndCap(g, geom.srcPt.x, geom.srcPt.y, geom.srcPt.ux, geom.srcPt.uy, e.sourceEnd, colors.srcHead);
      this.drawEndCap(g, geom.tgtPt.x, geom.tgtPt.y, geom.tgtPt.ux, geom.tgtPt.uy, e.targetEnd, colors.tgtHead);

      if (e.unknown) {
        const bg = svgEl('g', { transform: `translate(${geom.mid.x.toFixed(2)},${geom.mid.y.toFixed(2)})` });
        bg.appendChild(svgEl('circle', { r: 11, fill: canvasBg, stroke: colors.badge, 'stroke-width': 1.7 }));
        bg.appendChild(svgEl('text', { x: 0, y: 4.3, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 800, fill: colors.badge }, '?'));
        g.appendChild(bg);
      }

      if (this.graph.showEdgeLabels !== false && e.label && e.label.trim()) {
        const txt = e.label.length > 16 ? e.label.slice(0, 15) + '…' : e.label;
        const lw = estimateTextWidth(txt) * 0.8 + 12;
        const lp = findCleanLabelPos(geom, lw, 19, visibleNodes, placedLabels, e.unknown);
        const lg = svgEl('g', { transform: `translate(${lp.x.toFixed(2)},${lp.y.toFixed(2)})` });
        lg.appendChild(svgEl('rect', { x: -lw / 2, y: -9.5, width: lw, height: 19, rx: 5, fill: canvasBg, stroke: dark ? '#2d3b33' : '#dce4d8', 'stroke-width': 1, opacity: 0.94 }));
        lg.appendChild(svgEl('text', { x: 0, y: 3.6, 'text-anchor': 'middle', 'font-size': 10.5, fill: dark ? '#b8cabf' : '#4a5d51' }, txt));
        g.appendChild(lg);
      }

      g.addEventListener('pointerdown', ev => { ev.stopPropagation(); this.selectItem('edge', e.id); });
      g.addEventListener('mouseenter', ev => this.showEdgeTooltip(ev, e));
      g.addEventListener('mousemove', ev => this.moveTooltip(ev));
      g.addEventListener('mouseleave', () => this.hideTooltip());
      edgesLayer.appendChild(g);
    }

    // 3. Render Visible Nodes
    const usedTypes = new Set();
    for (const n of visibleNodes) {
      usedTypes.add(n.type);
      const { w, h } = getNodeSize(n);
      const nodeDimmed = focusActive && !n.highlighted;
      const g = svgEl('g', {
        class: 'ppath-svg-node'
          + (this.selectedType === 'node' && this.selectedId === n.id ? ' ppath-selected' : '')
          + (n.highlighted ? ' ppath-highlighted' : '')
          + (nodeDimmed ? ' ppath-dimmed' : ''),
        transform: `translate(${n.x.toFixed(2)},${n.y.toFixed(2)})`,
        ...(nodeDimmed ? { opacity: '0.22' } : {})
      });
      if (n.highlighted) g.appendChild(this.buildHighlightHaloSVG(n, dark, mono));
      const { g: shapeG, textColor, stroke } = this.buildNodeShapeSVG(n, dark, mono);
      g.appendChild(shapeG);
      g.appendChild(svgEl('text', { x: 0, y: 4.5, 'text-anchor': 'middle', 'font-size': 13.2, 'font-weight': 700, 'font-style': n.italic ? 'italic' : 'normal', fill: textColor, 'pointer-events': 'none' }, n.label));

      if (n.pinned) g.appendChild(svgEl('circle', { cx: w / 2 - 6, cy: -h / 2 + 6, r: 3.5, fill: stroke, stroke: canvasBg, 'stroke-width': 1.2 }));
      if (n.note && n.note.trim()) g.appendChild(svgEl('circle', { cx: -w / 2 + 7, cy: -h / 2 + 7, r: 3.2, fill: dark ? '#f0b44c' : '#d97706', stroke: canvasBg, 'stroke-width': 1 }));
      if (this.hasMatchingVaultNote(n.label)) g.appendChild(svgEl('circle', { cx: w / 2 - 7, cy: h / 2 - 7, r: 3.5, fill: dark ? '#52b788' : '#2d6a4f', stroke: canvasBg, 'stroke-width': 1.2 }));

      const port = svgEl('circle', { class: 'ppath-connect-port', cx: 0, cy: h / 2 + 1, r: 5.5, fill: 'var(--pp-accent)', stroke: '#fff', 'stroke-width': 1.8 });
      port.addEventListener('pointerdown', ev => { ev.stopPropagation(); this.startEdgeDrag(ev, n); });
      g.appendChild(port);

      g.addEventListener('pointerdown', ev => this.onNodePointerDown(ev, n));
      g.addEventListener('dblclick', ev => { ev.stopPropagation(); this.openOrCreateGeneNote(n); });
      g.addEventListener('mouseenter', ev => this.showNodeTooltip(ev, n));
      g.addEventListener('mousemove', ev => this.moveTooltip(ev));
      g.addEventListener('mouseleave', () => this.hideTooltip());
      nodesLayer.appendChild(g);
    }

    // 4. Render Block-to-Block Macro Edges (区块间整体关系)
    const allRects = [...groupRectMap.values()];
    const gEdgePairs = new Map();
    for (const ge of groupEdges) {
      const k = ge.source < ge.target ? `${ge.source}__${ge.target}` : `${ge.target}__${ge.source}`;
      if (!gEdgePairs.has(k)) gEdgePairs.set(k, []);
      gEdgePairs.get(k).push(ge);
    }
    for (const ge of groupEdges) {
      const k = ge.source < ge.target ? `${ge.source}__${ge.target}` : `${ge.target}__${ge.source}`;
      const pair = gEdgePairs.get(k);
      const geom = computeRectEdgeGeometry(ge, groupRectMap, allRects, pair.indexOf(ge), pair.length);
      if (!geom) continue;
      const colors = this.getEdgeColors(ge);
      const gg = svgEl('g', { class: 'ppath-svg-group-edge' + (this.selectedType === 'groupEdge' && this.selectedId === ge.id ? ' ppath-selected' : '') });
      gg.appendChild(svgEl('path', { class: 'ppath-edge-hit', d: geom.d }));
      const shaftAttrs = { class: 'ppath-edge-shaft', d: geom.d, fill: 'none', stroke: colors.shaft, 'stroke-width': 3.3, 'stroke-linecap': 'round' };
      if (ge.style === 'dashed') shaftAttrs['stroke-dasharray'] = '9 6';
      gg.appendChild(svgEl('path', shaftAttrs));
      this.drawEndCap(gg, geom.srcPt.x, geom.srcPt.y, geom.srcPt.ux, geom.srcPt.uy, ge.sourceEnd, colors.srcHead, 1.25);
      this.drawEndCap(gg, geom.tgtPt.x, geom.tgtPt.y, geom.tgtPt.ux, geom.tgtPt.uy, ge.targetEnd, colors.tgtHead, 1.25);

      if (ge.unknown) {
        const bg = svgEl('g', { transform: `translate(${geom.mid.x.toFixed(2)},${geom.mid.y.toFixed(2)})` });
        bg.appendChild(svgEl('circle', { r: 13, fill: canvasBg, stroke: colors.badge, 'stroke-width': 2 }));
        bg.appendChild(svgEl('text', { x: 0, y: 4.8, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 800, fill: colors.badge }, '?'));
        gg.appendChild(bg);
      }
      if (this.graph.showEdgeLabels !== false && ge.label && ge.label.trim()) {
        const txt = ge.label.length > 20 ? ge.label.slice(0, 19) + '…' : ge.label;
        const lw = estimateTextWidth(txt) * 0.84 + 16;
        const ly = ge.unknown ? geom.mid.y + 23 : geom.mid.y;
        const lg = svgEl('g', { transform: `translate(${geom.mid.x.toFixed(2)},${ly.toFixed(2)})` });
        lg.appendChild(svgEl('rect', { x: -lw / 2, y: -11, width: lw, height: 22, rx: 6, fill: canvasBg, stroke: colors.shaft, 'stroke-width': 1.2, opacity: 0.96 }));
        lg.appendChild(svgEl('text', { x: 0, y: 4, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 600, fill: colors.shaft }, txt));
        gg.appendChild(lg);
      }
      gg.addEventListener('pointerdown', ev => { ev.stopPropagation(); this.selectItem('groupEdge', ge.id); });
      if (groupEdgesLayer) groupEdgesLayer.appendChild(gg);
    }

    const lt = this.q('legendTypes');
    lt.innerHTML = '';
    for (const t of usedTypes) {
      const spec = NODE_TYPES[t]; if (!spec) continue;
      const pill = document.createElement('span');
      pill.className = 'ppath-legend-type-pill';
      pill.innerHTML = `<span style="width:7px;height:7px;border-radius:2px;background:${dark ? spec.darkStroke : spec.stroke};display:inline-block;"></span>${spec.name}`;
      lt.appendChild(pill);
    }
    this.applyViewportTransform();
  }

  applyViewportTransform() {
    const vp = this.q('viewport');
    if (vp) vp.setAttribute('transform', `translate(${this.view.x.toFixed(2)},${this.view.y.toFixed(2)}) scale(${this.view.scale.toFixed(4)})`);
  }

  fitToView(smooth = false) {
    const svg = this.q('svg');
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (!this.graph.nodes.length && !(this.graph.groups || []).length) { this.view = { x: rect.width / 2, y: rect.height / 2, scale: 1 }; this.applyViewportTransform(); return; }
    // Auto-collapse legend in narrow split panes so bottom nodes stay unobstructed
    const legendContent = this.q('legendContent');
    if (rect.width < 600 && legendContent && !this._userToggledLegend) {
      legendContent.style.display = 'none';
      const arr = this.q('legendArrow'); if (arr) arr.textContent = '▸';
    }
    const legendBox = legendContent?.parentElement;
    const padTop = 58;
    const padBottom = (legendBox ? legendBox.offsetHeight : 36) + 24;
    const padX = 48;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of this.graph.nodes) {
      const sz = getNodeSize(n);
      x0 = Math.min(x0, n.x - sz.w / 2 - 20); x1 = Math.max(x1, n.x + sz.w / 2 + 20);
      y0 = Math.min(y0, n.y - sz.h / 2 - 30); y1 = Math.max(y1, n.y + sz.h / 2 + 20);
    }
    for (const g of (this.graph.groups || [])) {
      const w = g.w || 220, h = g.h || 120;
      x0 = Math.min(x0, (g.x || 0) - w / 2 - 20); x1 = Math.max(x1, (g.x || 0) + w / 2 + 20);
      y0 = Math.min(y0, (g.y || 0) - h / 2 - 20); y1 = Math.max(y1, (g.y || 0) + h / 2 + 20);
    }
    const availW = Math.max(120, rect.width - padX * 2);
    const availH = Math.max(120, rect.height - padTop - padBottom);
    const scale = Math.min(1.22, Math.max(0.28, Math.min(availW / Math.max(120, x1 - x0), availH / Math.max(100, y1 - y0))));
    const centerY = padTop + availH / 2;
    const target = { x: rect.width / 2 - ((x0 + x1) / 2) * scale, y: centerY - ((y0 + y1) / 2) * scale, scale };
    if (!smooth) { this.view = target; this.applyViewportTransform(); return; }
    const s = { ...this.view }, t0 = performance.now();
    const step = now => {
      const p = Math.min(1, (now - t0) / 220), e = 1 - Math.pow(1 - p, 3);
      this.view.x = s.x + (target.x - s.x) * e; this.view.y = s.y + (target.y - s.y) * e; this.view.scale = s.scale + (target.scale - s.scale) * e;
      this.applyViewportTransform();
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* --- Pan, Zoom, Drag & Connect --- */
  clientToWorld(cx, cy) {
    const rect = this.q('svg').getBoundingClientRect();
    return { x: (cx - rect.left - this.view.x) / this.view.scale, y: (cy - rect.top - this.view.y) / this.view.scale };
  }

  onGroupPointerDown(ev, grp) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    if (this.connectMode || ev.shiftKey) { this.startGroupEdgeDrag(ev, grp); return; }
    const startW = this.clientToWorld(ev.clientX, ev.clientY);
    const members = this.graph.nodes.filter(n => n.groupId === grp.id).map(n => ({ n, ox: n.x - startW.x, oy: n.y - startW.y }));
    this.dragState = { kind: 'group', grp, members, sx: ev.clientX, sy: ev.clientY, ox: (grp.x || 0) - startW.x, oy: (grp.y || 0) - startW.y, moved: false };
    this._bindDragWindow();
  }

  startGroupEdgeDrag(ev, srcGroup) {
    const p = this.clientToWorld(ev.clientX, ev.clientY);
    this.dragState = { kind: 'groupEdge', srcGroup };
    this.drawDraftEdge(srcGroup.x || 0, srcGroup.y || 0, p.x, p.y);
    this._bindDragWindow();
  }

  onComplexPointerDown(ev, cpx) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    const startW = this.clientToWorld(ev.clientX, ev.clientY);
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const members = (cpx.memberIds || []).map(id => nodeMap.get(id)).filter(Boolean).map(n => ({ n, ox: n.x - startW.x, oy: n.y - startW.y }));
    this.dragState = { kind: 'complex', cpx, members, sx: ev.clientX, sy: ev.clientY, moved: false };
    this._bindDragWindow();
  }

  onNodePointerDown(ev, node) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    if (this.connectMode || ev.shiftKey) { this.startEdgeDrag(ev, node); return; }
    const startW = this.clientToWorld(ev.clientX, ev.clientY);
    const cpx = getNodeComplex(this.graph, node.id);
    let complexMembers = null;
    if (cpx) {
      const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
      complexMembers = (cpx.memberIds || []).map(id => nodeMap.get(id)).filter(Boolean).map(n => ({ n, ox: n.x - startW.x, oy: n.y - startW.y }));
    }
    this.dragState = { kind: 'node', node, complexMembers, sx: ev.clientX, sy: ev.clientY, ox: node.x - startW.x, oy: node.y - startW.y, moved: false };
    this._bindDragWindow();
  }

  startEdgeDrag(ev, srcNode) {
    const p = this.clientToWorld(ev.clientX, ev.clientY);
    this.dragState = { kind: 'edge', srcNode };
    this.drawDraftEdge(srcNode.x, srcNode.y, p.x, p.y);
    this._bindDragWindow();
  }

  drawDraftEdge(x1, y1, x2, y2) {
    const layer = this.q('layerDraft');
    layer.innerHTML = '';
    layer.appendChild(svgEl('line', { x1, y1, x2, y2, stroke: 'var(--pp-accent)', 'stroke-width': 2.2, 'stroke-dasharray': '6 4', 'pointer-events': 'none' }));
    layer.appendChild(svgEl('circle', { cx: x2, cy: y2, r: 5, fill: 'var(--pp-accent)', 'pointer-events': 'none' }));
  }

  onStagePointerDown(ev) {
    if (ev.button !== 0) return;
    this.dragState = { kind: 'pan', sx: ev.clientX, sy: ev.clientY, vx: this.view.x, vy: this.view.y, moved: false };
    this._bindDragWindow();
  }

  _bindDragWindow() {
    this._onMoveBound = ev => this.onPointerMove(ev);
    this._onUpBound = ev => this.onPointerUp(ev);
    window.addEventListener('pointermove', this._onMoveBound);
    window.addEventListener('pointerup', this._onUpBound);
  }

  onPointerMove(ev) {
    const ds = this.dragState; if (!ds) return;
    if (ds.kind === 'pan') {
      const dx = ev.clientX - ds.sx, dy = ev.clientY - ds.sy;
      if (Math.hypot(dx, dy) > 3) ds.moved = true;
      this.view.x = ds.vx + dx; this.view.y = ds.vy + dy;
      this.applyViewportTransform();
    } else if (ds.kind === 'node') {
      if (Math.hypot(ev.clientX - ds.sx, ev.clientY - ds.sy) > 4) ds.moved = true;
      if (ds.moved) {
        const w = this.clientToWorld(ev.clientX, ev.clientY);
        if (ds.complexMembers && ds.complexMembers.length >= 2) {
          for (const m of ds.complexMembers) { m.n.x = Math.round(w.x + m.ox); m.n.y = Math.round(w.y + m.oy); m.n.pinned = true; }
        } else {
          ds.node.x = Math.round(w.x + ds.ox); ds.node.y = Math.round(w.y + ds.oy); ds.node.pinned = true;
        }
        this.renderSVG();
      }
    } else if (ds.kind === 'complex') {
      if (Math.hypot(ev.clientX - ds.sx, ev.clientY - ds.sy) > 4) ds.moved = true;
      if (ds.moved) {
        const w = this.clientToWorld(ev.clientX, ev.clientY);
        for (const m of ds.members) { m.n.x = Math.round(w.x + m.ox); m.n.y = Math.round(w.y + m.oy); m.n.pinned = true; }
        this.renderSVG();
      }
    } else if (ds.kind === 'group') {
      if (Math.hypot(ev.clientX - ds.sx, ev.clientY - ds.sy) > 4) ds.moved = true;
      if (ds.moved) {
        const w = this.clientToWorld(ev.clientX, ev.clientY);
        ds.grp.x = Math.round(w.x + ds.ox); ds.grp.y = Math.round(w.y + ds.oy); ds.grp.pinned = true;
        for (const m of ds.members) { m.n.x = Math.round(w.x + m.ox); m.n.y = Math.round(w.y + m.oy); }
        this.renderSVG();
      }
    } else if (ds.kind === 'groupEdge') {
      const w = this.clientToWorld(ev.clientX, ev.clientY);
      this.drawDraftEdge(ds.srcGroup.x || 0, ds.srcGroup.y || 0, w.x, w.y);
    } else if (ds.kind === 'edge') {
      const w = this.clientToWorld(ev.clientX, ev.clientY);
      this.drawDraftEdge(ds.srcNode.x, ds.srcNode.y, w.x, w.y);
    }
  }

  onPointerUp(ev) {
    window.removeEventListener('pointermove', this._onMoveBound);
    window.removeEventListener('pointerup', this._onUpBound);
    const ds = this.dragState; this.dragState = null;
    if (!ds) return;
    if (ds.kind === 'pan' && !ds.moved) {
      this.closeInspector();
    } else if (ds.kind === 'complex') {
      if (ds.moved) { this.commitChange(); this.showToast(`已整体移动复合体「${ds.cpx.name}」`); }
      else this.selectItem('complex', ds.cpx.id);
    } else if (ds.kind === 'group') {
      if (ds.moved) { this.commitChange(); this.showToast(`已整体移动区块「${ds.grp.title}」`); }
      else this.selectItem('group', ds.grp.id);
    } else if (ds.kind === 'groupEdge') {
      this.q('layerDraft').innerHTML = '';
      const w = this.clientToWorld(ev.clientX, ev.clientY);
      const target = (this.graph.groups || []).find(g => g.id !== ds.srcGroup.id && Math.abs(w.x - (g.x || 0)) <= (g.w || 220) / 2 + 12 && Math.abs(w.y - (g.y || 0)) <= (g.h || 120) / 2 + 12);
      if (target) {
        if (!this.graph.groupEdges) this.graph.groupEdges = [];
        const cfg = this.readFormConfig();
        const ge = { id: uid('ge'), source: ds.srcGroup.id, target: target.id, sourceEnd: cfg.sourceEnd, targetEnd: cfg.targetEnd, style: cfg.style, unknown: cfg.unknown, label: '', note: '' };
        this.graph.groupEdges.push(ge);
        this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true });
        this.selectItem('groupEdge', ge.id);
        this.showToast(`已连接区块：${ds.srcGroup.title} ${edgeToOperator(ge)} ${target.title}`);
      }
    } else if (ds.kind === 'node') {
      if (ds.moved) { this.commitChange(); this.showToast(`已微调「${ds.node.label}」位置（点击“重排”恢复全自动）`); }
      else this.selectItem('node', ds.node.id);
    } else if (ds.kind === 'edge') {
      this.q('layerDraft').innerHTML = '';
      const w = this.clientToWorld(ev.clientX, ev.clientY);
      const target = this.graph.nodes.find(n => { const sz = getNodeSize(n); return Math.abs(w.x - n.x) <= sz.w / 2 + 10 && Math.abs(w.y - n.y) <= sz.h / 2 + 10; });
      if (target) {
        const cfg = this.readFormConfig();
        const edge = { id: uid('e'), source: ds.srcNode.id, target: target.id, sourceEnd: cfg.sourceEnd, targetEnd: cfg.targetEnd, style: cfg.style, unknown: cfg.unknown, label: '', note: '' };
        this.graph.edges.push(edge);
        this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
        this.selectItem('edge', edge.id);
        this.showToast(`已连接 ${ds.srcNode.label} ${edgeToOperator(edge)} ${target.label}`);
      }
    }
  }

  /* --- Inspector, Lists & Layout Popover --- */
  selectItem(type, id) {
    this.selectedType = type; this.selectedId = id;
    this.renderSVG(); this.renderInspector(); this.renderManageLists();
  }

  closeInspector() {
    this.selectedType = null; this.selectedId = null;
    this.q('inspector').classList.remove('ppath-open');
    this.renderSVG(); this.renderManageLists();
  }

  mergeDuplicateNode(keepNode, removeNode, placeAsBridge = true) {
    if (!keepNode || !removeNode || keepNode.id === removeNode.id) return;
    if (!keepNode.note && removeNode.note) keepNode.note = removeNode.note;
    if (!keepNode.geneInfo && removeNode.geneInfo) keepNode.geneInfo = removeNode.geneInfo;
    // Rewire all edges from removeNode -> keepNode and deduplicate
    for (const e of this.graph.edges) {
      if (e.source === removeNode.id) e.source = keepNode.id;
      if (e.target === removeNode.id) e.target = keepNode.id;
    }
    const seen = new Set();
    this.graph.edges = this.graph.edges.filter(e => {
      const k = `${e.source}|${e.target}|${e.sourceEnd}|${e.targetEnd}|${e.style}|${e.unknown}`;
      if (seen.has(k)) return false;
      seen.add(k); return true;
    });
    this.graph.nodes = this.graph.nodes.filter(n => n.id !== removeNode.id);
    if (placeAsBridge) keepNode.groupId = null;
    keepNode.pinned = false;
    this.commitChange(); this.syncSideViews();
    this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
    this.selectItem('node', keepNode.id);
    this.showToast(`🔗 已将「${keepNode.label}」合并为同一共享节点作为区块间连接`);
  }

  splitBridgeNode(bridgeNode) {
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const incident = this.graph.edges.filter(e => e.source === bridgeNode.id || e.target === bridgeNode.id);
    const scopes = new Set();
    for (const e of incident) {
      const otherId = e.source === bridgeNode.id ? e.target : e.source;
      const other = nodeMap.get(otherId);
      if (other) scopes.add(other.groupId || null);
    }
    if (scopes.size < 2) { this.showToast('当前节点未连接多个区块，无需拆分'); return; }
    const scopeArr = [...scopes];
    const scopeToNode = new Map();
    // Reuse bridgeNode for first scope, clone for remaining scopes
    bridgeNode.groupId = scopeArr[0];
    bridgeNode.pinned = false;
    scopeToNode.set(scopeArr[0], bridgeNode);
    for (let i = 1; i < scopeArr.length; i++) {
      const clone = {
        ...bridgeNode,
        id: uid('n'),
        groupId: scopeArr[i],
        pinned: false,
        x: bridgeNode.x + 24 * i,
        y: bridgeNode.y + 18 * i
      };
      this.graph.nodes.push(clone);
      scopeToNode.set(scopeArr[i], clone);
    }
    for (const e of incident) {
      const isSrc = e.source === bridgeNode.id;
      const other = nodeMap.get(isSrc ? e.target : e.source);
      const sc = other ? (other.groupId || null) : scopeArr[0];
      const localNode = scopeToNode.get(sc) || bridgeNode;
      if (isSrc) e.source = localNode.id; else e.target = localNode.id;
    }
    this.commitChange(); this.syncSideViews();
    this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
    this.selectItem('node', bridgeNode.id);
    this.showToast(`✂️ 已将「${bridgeNode.label}」拆回 ${scopeArr.length} 个独立表示`);
  }

  renderInspector() {
    const box = this.q('inspector');
    if (!this.selectedType || !this.selectedId) { box.classList.remove('ppath-open'); return; }

    if (this.selectedType === 'node') {
      const n = this.graph.nodes.find(x => x.id === this.selectedId);
      if (!n) { this.closeInspector(); return; }
      const typeOpts = Object.entries(NODE_TYPES).map(([k, v]) => `<option value="${k}" ${n.type === k ? 'selected' : ''}>${v.name}</option>`).join('');
      const groups = this.graph.groups || [];
      const gMap = new Map(groups.map(g => [g.id, g]));
      const groupOpts = '<option value="">无（自由画布）</option>' + groups.map(g => `<option value="${g.id}" ${n.groupId === g.id ? 'selected' : ''}>📦 ${escapeHtml(g.title)}</option>`).join('');
      const hasNote = this.hasMatchingVaultNote(n.label);
      const gi = n.geneInfo;

      // Detect same-name independent copies in other blocks / free canvas
      const sameNameOthers = this.graph.nodes.filter(x => x.id !== n.id && x.label.toLowerCase() === n.label.toLowerCase());
      const dupCardHtml = sameNameOthers.length ? `
        <div class="ppath-mini-gene-card" style="border-color:var(--pp-accent);">
          <div style="font-weight:700;color:var(--pp-accent);margin-bottom:4px;">🔗 检测到 ${sameNameOthers.length} 处同名因子（当前独立表示）</div>
          ${sameNameOthers.map(o => {
            const loc = o.groupId && gMap.has(o.groupId) ? `📦 ${gMap.get(o.groupId).title}` : '自由画布';
            return `<div style="display:flex;align-items:center;justify-content:space-between;gap:5px;margin-top:4px;">
              <span style="color:var(--pp-text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">位于：${escapeHtml(loc)}</span>
              <button class="ppath-btn ppath-btn-primary" data-merge-id="${o.id}" style="height:23px !important;min-height:23px !important;font-size:10.5px !important;padding:0 7px !important;">合并为跨区块连接</button>
            </div>`;
          }).join('')}
        </div>` : '';

      // Detect if this node currently bridges 2+ distinct scopes
      const nodeMap = new Map(this.graph.nodes.map(x => [x.id, x]));
      const linkedScopes = new Set();
      for (const e of this.graph.edges) {
        if (e.source === n.id || e.target === n.id) {
          const other = nodeMap.get(e.source === n.id ? e.target : e.source);
          if (other) linkedScopes.add(other.groupId || null);
        }
      }
      const bridgeCardHtml = linkedScopes.size >= 2 ? `
        <div class="ppath-mini-gene-card" style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
          <span style="color:var(--pp-accent);font-weight:600;">🌉 跨区块共享连接节点</span>
          <button class="ppath-btn" data-ins="splitBridge" style="height:23px !important;min-height:23px !important;font-size:10.5px !important;padding:0 7px !important;">✂️ 拆回独立表示</button>
        </div>` : '';

      const geneMiniCard = gi ? `
        <div class="ppath-mini-gene-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px;">
            <strong style="color:var(--pp-accent)">${escapeHtml(gi.tair_id || '')}</strong>
            <span style="font-size:10px;color:var(--pp-text-muted);">${escapeHtml(gi.top_organ_zh || '')}${gi.max_tpm ? ` (${gi.max_tpm} TPM)` : ''}</span>
          </div>
          <div style="color:var(--pp-text-primary);font-weight:600;margin-bottom:2px;">${escapeHtml(gi.protein_name_zh || '')}</div>
          ${gi.subcellular_tags?.length ? `<div style="margin-top:3px;">${gi.subcellular_tags.slice(0, 4).map(t => `<span class="ppath-at-badge">${escapeHtml(formatSubcellTag(t))}</span>`).join('')}</div>` : ''}
        </div>` : '';
      const lv = getNodeFocusLevel(n);
      const myCpx = getNodeComplex(this.graph, n.id);
      const otherCandidates = this.graph.nodes.filter(x => x.id !== n.id && (!myCpx || !myCpx.memberIds.includes(x.id)));
      const cpxCandOpts = otherCandidates.map(x => `<option value="${x.id}">${escapeHtml(x.label)}${x.groupId && gMap.has(x.groupId) ? ` (${escapeHtml(gMap.get(x.groupId).title)})` : ''}</option>`).join('');
      const complexCardHtml = myCpx ? `
        <div class="ppath-mini-gene-card" style="border-color:#7c5ce0;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:5px;margin-bottom:4px;">
            <strong style="color:#7c5ce0;">🧩 复合体：${escapeHtml(myCpx.name)}</strong>
            <div style="display:flex;gap:4px;">
              <button class="ppath-btn" data-ins="cpxEdit" style="height:22px !important;min-height:22px !important;font-size:10px !important;padding:0 6px !important;">编辑</button>
              <button class="ppath-btn" data-ins="cpxOrient" style="height:22px !important;min-height:22px !important;font-size:10px !important;padding:0 6px !important;" title="切换横向/纵向粘合">${myCpx.orientation === 'vertical' ? '↕ 竖排' : '⇄ 横排'}</button>
            </div>
          </div>
          <div style="font-size:11px;color:var(--pp-text-secondary);margin-bottom:5px;">成员：${myCpx.memberIds.map(id => escapeHtml(nodeMap.get(id)?.label || '?')).join(' + ')}</div>
          ${otherCandidates.length ? `<div style="display:flex;gap:4px;margin-bottom:5px;">
            <select class="ppath-select" data-ins="cpxAddSel" style="flex:1;height:25px !important;font-size:11px !important;">${cpxCandOpts}</select>
            <button class="ppath-btn ppath-btn-primary" data-ins="cpxAddBtn" style="height:25px !important;min-height:25px !important;font-size:10.5px !important;padding:0 7px !important;">+ 粘入</button>
          </div>` : ''}
          <div style="display:flex;gap:5px;">
            <button class="ppath-btn" data-ins="cpxLeave" style="flex:1;height:23px !important;min-height:23px !important;font-size:10.5px !important;">移出当前因子</button>
            <button class="ppath-btn ppath-btn-danger" data-ins="cpxDissolve" style="flex:1;height:23px !important;min-height:23px !important;font-size:10.5px !important;">🔓 解散复合体</button>
          </div>
        </div>` : (otherCandidates.length ? `
        <div class="ppath-mini-gene-card" style="border-color:rgba(124,92,224,0.45);">
          <div style="font-weight:700;color:#7c5ce0;margin-bottom:4px;">🧩 粘合为蛋白复合体（模拟物理互作）</div>
          <div style="display:flex;gap:4px;">
            <select class="ppath-select" data-ins="cpxGlueSel" style="flex:1;height:25px !important;font-size:11px !important;">${cpxCandOpts}</select>
            <button class="ppath-btn ppath-btn-primary" data-ins="cpxGlueBtn" style="height:25px !important;min-height:25px !important;font-size:10.5px !important;padding:0 8px !important;">🔗 粘合</button>
          </div>
        </div>` : '');
      box.innerHTML = `
        <div class="ppath-inspector-head"><div class="ppath-inspector-title">🧬 编辑调控因子</div><button class="ppath-mini-del" data-ins="close">✕</button></div>
        <div class="ppath-field-col" style="margin-bottom:8px;">
          <label class="ppath-field-label">🎯 聚焦重点等级（等级越高越居整体中心）</label>
          <div class="ppath-segmented" data-ins="focusLevelSeg">
            <button type="button" class="ppath-seg-btn ${lv === 0 ? 'ppath-active' : ''}" data-flv="0">普通</button>
            <button type="button" class="ppath-seg-btn ${lv === 1 ? 'ppath-active' : ''}" data-flv="1" style="${lv === 1 ? 'background:#d97706 !important;' : ''}">★ 1级</button>
            <button type="button" class="ppath-seg-btn ${lv === 2 ? 'ppath-active' : ''}" data-flv="2" style="${lv === 2 ? 'background:#ea580c !important;' : ''}">★★ 2级</button>
            <button type="button" class="ppath-seg-btn ${lv === 3 ? 'ppath-active' : ''}" data-flv="3" style="${lv === 3 ? 'background:#dc2626 !important;' : ''}">★★★ 主核</button>
          </div>
        </div>
        ${complexCardHtml}
        ${dupCardHtml}
        ${bridgeCardHtml}
        ${geneMiniCard}
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">名称</label><input type="text" class="ppath-input" data-ins="label" value="${escapeHtml(n.label)}" /></div>
        <div class="ppath-field-row">
          <div class="ppath-field-col"><label class="ppath-field-label">类别</label><select class="ppath-select" data-ins="type">${typeOpts}</select></div>
          <div class="ppath-field-col"><label class="ppath-field-label">所属区块</label><select class="ppath-select" data-ins="groupId">${groupOpts}</select></div>
        </div>
        <label class="ppath-checkbox-row"><input type="checkbox" data-ins="italic" ${n.italic ? 'checked' : ''} /><span>斜体显示（如 <i>FT</i>）</span></label>
        <label class="ppath-checkbox-row" style="margin-bottom:7px;"><input type="checkbox" data-ins="pinned" ${n.pinned ? 'checked' : ''} /><span>固定坐标（自动排版时不移动）</span></label>
        <div class="ppath-field-col" style="margin-bottom:8px;"><label class="ppath-field-label">文献注释 / 基因 ID</label><textarea class="ppath-textarea" data-ins="note" rows="2" placeholder="如 AT1G65480...">${escapeHtml(n.note || '')}</textarea></div>
        <button class="ppath-btn" data-ins="atLookup" style="width:100%;margin-bottom:6px;">🔬 ${gi ? '查看完整表达图谱 (AtGeneAtlas)' : '查拟南芥基因档案 (AtGeneAtlas)'}</button>
        <button class="ppath-btn" data-ins="openNote" style="width:100%;margin-bottom:7px;">${hasNote ? '📖 打开关联基因笔记 [[' + escapeHtml(n.label) + ']]' : '📝 创建基因笔记 [[' + escapeHtml(n.label) + ']]'}</button>
        <div class="ppath-field-row" style="margin-bottom:0;">
          <button class="ppath-btn ppath-btn-primary" data-ins="save" style="flex:1;">保存修改</button>
          <button class="ppath-btn ppath-btn-danger" data-ins="del">删除</button>
        </div>`;
      box.classList.add('ppath-open');
      const iq = r => box.querySelector(`[data-ins="${r}"]`);
      iq('close').onclick = () => this.closeInspector();
      iq('type').onchange = e => { iq('italic').checked = NODE_TYPES[e.target.value].italic; };
      iq('atLookup').onclick = () => this.openGeneInHubTab(n);
      iq('openNote').onclick = () => this.openOrCreateGeneNote(n);
      iq('focusLevelSeg').querySelectorAll('[data-flv]').forEach(btn => {
        btn.onclick = () => {
          const nextLv = parseInt(btn.dataset.flv, 10);
          setNodeFocusLevel(n, nextLv);
          this.commitChange(); this.applyPrefsUI(); this.renderManageLists(); this.renderInspector();
          if (this.focusHighlighted || this.graph.layoutMode === 'focus_centric') {
            this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
          } else {
            this.renderSVG();
          }
          const lvNames = ['已取消重点标注', '★ 设为 1 级聚焦（局部重点）', '★★ 设为 2 级聚焦（模块核心）', '★★★ 设为 3 级聚焦（全局主核）'];
          this.showToast(`「${n.label}」${lvNames[nextLv]}${nextLv > 0 && !this.focusHighlighted ? ' · 点左上角“🔦 聚焦”自动居中重排' : ''}`);
        };
      });
      box.querySelectorAll('[data-merge-id]').forEach(btn => {
        btn.onclick = () => {
          const other = this.graph.nodes.find(x => x.id === btn.dataset.mergeId);
          if (other) this.mergeDuplicateNode(n, other, true);
        };
      });
      const splitBtn = iq('splitBridge');
      if (splitBtn) splitBtn.onclick = () => this.splitBridgeNode(n);
      if (iq('cpxGlueBtn')) iq('cpxGlueBtn').onclick = () => {
        const tid = iq('cpxGlueSel')?.value;
        if (tid) this.glueNodesIntoComplex([n.id, tid]);
      };
      if (iq('cpxAddBtn')) iq('cpxAddBtn').onclick = () => {
        const tid = iq('cpxAddSel')?.value;
        if (tid && myCpx) this.glueNodesIntoComplex([...myCpx.memberIds, tid], myCpx.name, myCpx.orientation);
      };
      if (iq('cpxEdit') && myCpx) iq('cpxEdit').onclick = () => this.selectItem('complex', myCpx.id);
      if (iq('cpxOrient') && myCpx) iq('cpxOrient').onclick = () => {
        myCpx.orientation = myCpx.orientation === 'vertical' ? 'horizontal' : 'vertical';
        this.commitChange(); this.syncSideViews(); this.renderInspector();
        this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      };
      if (iq('cpxLeave') && myCpx) iq('cpxLeave').onclick = () => this.removeNodeFromComplex(myCpx.id, n.id);
      if (iq('cpxDissolve') && myCpx) iq('cpxDissolve').onclick = () => this.dissolveComplex(myCpx.id);
      iq('save').onclick = () => {
        const lbl = iq('label').value.trim(); if (!lbl) return;
        const prevGid = n.groupId || '';
        const nextGid = iq('groupId').value || null;
        n.label = lbl; n.type = iq('type').value; n.groupId = nextGid; n.italic = iq('italic').checked; n.pinned = iq('pinned').checked; n.note = iq('note').value.trim();
        this.commitChange(); this.syncSideViews();
        if (prevGid !== (nextGid || '')) this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
        else this.renderSVG();
        this.showToast(`已更新因子「${n.label}」`);
      };
      iq('del').onclick = () => {
        this.graph.nodes = this.graph.nodes.filter(x => x.id !== n.id);
        this.graph.edges = this.graph.edges.filter(e => e.source !== n.id && e.target !== n.id);
        this.closeInspector(); this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
      };
    } else if (this.selectedType === 'edge') {
      const e = this.graph.edges.find(x => x.id === this.selectedId);
      if (!e) { this.closeInspector(); return; }
      const u = this.graph.nodes.find(x => x.id === e.source), v = this.graph.nodes.find(x => x.id === e.target);
      const endOpts = val => `<option value="none" ${val === 'none' ? 'selected' : ''}>无</option><option value="arrow" ${val === 'arrow' ? 'selected' : ''}>促进箭头</option><option value="bar" ${val === 'bar' ? 'selected' : ''}>抑制横杠头</option>`;
      box.innerHTML = `
        <div class="ppath-inspector-head"><div class="ppath-inspector-title">🔗 编辑调控关系</div><button class="ppath-mini-del" data-ins="close">✕</button></div>
        <div style="font-size:12px;font-weight:700;margin-bottom:8px;padding:5px 8px;background:var(--pp-bg-panel-alt);border-radius:6px;text-align:center;">
          ${escapeHtml(u?.label || '?')} <span class="ppath-mono" style="color:var(--pp-accent);margin:0 4px;">${escapeHtml(edgeToOperator(e))}</span> ${escapeHtml(v?.label || '?')}
        </div>
        <div class="ppath-field-row">
          <div class="ppath-field-col"><label class="ppath-field-label">${escapeHtml(u?.label || 'A')} 端</label><select class="ppath-select" data-ins="srcEnd">${endOpts(e.sourceEnd)}</select></div>
          <div class="ppath-field-col"><label class="ppath-field-label">${escapeHtml(v?.label || 'B')} 端</label><select class="ppath-select" data-ins="tgtEnd">${endOpts(e.targetEnd)}</select></div>
        </div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">直接 / 间接（线型）</label>
          <select class="ppath-select" data-ins="style"><option value="solid" ${e.style === 'solid' ? 'selected' : ''}>实线 — 直接关系</option><option value="dashed" ${e.style === 'dashed' ? 'selected' : ''}>虚线 - - 间接关系</option></select>
        </div>
        <label class="ppath-checkbox-row" style="margin-bottom:7px;"><input type="checkbox" data-ins="unknown" ${e.unknown ? 'checked' : ''} /><span>连接中标注 <strong>“?”</strong>（未知 / 待验证）</span></label>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">连线短标签</label><input type="text" class="ppath-input" data-ins="label" value="${escapeHtml(e.label || '')}" /></div>
        <div class="ppath-field-col" style="margin-bottom:9px;"><label class="ppath-field-label">详细文献证据</label><textarea class="ppath-textarea" data-ins="note" rows="2">${escapeHtml(e.note || '')}</textarea></div>
        <div class="ppath-field-row" style="margin-bottom:0;">
          <button class="ppath-btn" data-ins="rev">⇄ 反向</button>
          <button class="ppath-btn ppath-btn-primary" data-ins="save" style="flex:1;">保存</button>
          <button class="ppath-btn ppath-btn-danger" data-ins="del">删除</button>
        </div>`;
      box.classList.add('ppath-open');
      const iq = r => box.querySelector(`[data-ins="${r}"]`);
      iq('close').onclick = () => this.closeInspector();
      iq('rev').onclick = () => {
        [e.source, e.target] = [e.target, e.source]; [e.sourceEnd, e.targetEnd] = [e.targetEnd, e.sourceEnd];
        this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false }); this.renderInspector();
      };
      iq('save').onclick = () => {
        e.sourceEnd = iq('srcEnd').value; e.targetEnd = iq('tgtEnd').value; e.style = iq('style').value; e.unknown = iq('unknown').checked;
        e.label = iq('label').value.trim(); e.note = iq('note').value.trim();
        this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false }); this.renderInspector();
        this.showToast('已更新调控关系');
      };
      iq('del').onclick = () => {
        this.graph.edges = this.graph.edges.filter(x => x.id !== e.id);
        this.closeInspector(); this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
      };
    } else if (this.selectedType === 'group') {
      const grp = (this.graph.groups || []).find(x => x.id === this.selectedId);
      if (!grp) { this.closeInspector(); return; }
      const layoutOpts = Object.entries(LAYOUT_META).map(([k, v]) => `<option value="${k}" ${(grp.layoutMode || 'auto') === k ? 'selected' : ''}>${v.name}</option>`).join('');
      const swatches = GROUP_COLOR_KEYS.map(ck => `<span class="ppath-swatch ${grp.color === ck ? 'ppath-active' : ''}" data-gcol="${ck}" style="background:${GROUP_COLORS[ck].stroke}" title="${GROUP_COLORS[ck].name}"></span>`).join('');
      const members = this.graph.nodes.filter(n => n.groupId === grp.id);
      box.innerHTML = `
        <div class="ppath-inspector-head"><div class="ppath-inspector-title">📦 编辑网络区块</div><button class="ppath-mini-del" data-ins="close">✕</button></div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">区块名称</label><input type="text" class="ppath-input" data-ins="title" value="${escapeHtml(grp.title)}" /></div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">区块备注（如组织/亚细胞/文献出处）</label><textarea class="ppath-textarea" data-ins="note" rows="2" placeholder="如 叶片韧皮部伴胞 · Fig. 1A">${escapeHtml(grp.note || '')}</textarea></div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">区块配色</label><div class="ppath-color-swatches" data-ins="swatches">${swatches}</div></div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">区块内部独立排版</label><select class="ppath-select" data-ins="layoutMode">${layoutOpts}</select></div>
        <label class="ppath-checkbox-row"><input type="checkbox" data-ins="collapsed" ${grp.collapsed ? 'checked' : ''} /><span>折叠为宏观卡片（专注查看区块间关系）</span></label>
        <label class="ppath-checkbox-row" style="margin-bottom:7px;"><input type="checkbox" data-ins="pinned" ${grp.pinned ? 'checked' : ''} /><span>固定区块位置</span></label>
        <div style="font-size:11px;color:var(--pp-text-muted);margin-bottom:8px;">当前包含 ${members.length} 个因子：${escapeHtml(members.map(m => m.label).join('、') || '暂无（可在左侧“快速录入”选此区块添加）')}</div>
        <div class="ppath-field-row" style="margin-bottom:0;">
          <button class="ppath-btn ppath-btn-primary" data-ins="save" style="flex:1;">保存区块</button>
          <button class="ppath-btn ppath-btn-danger" data-ins="del" title="仅移除区块框，保留内部基因节点">解散区块</button>
        </div>`;
      box.classList.add('ppath-open');
      const iq = r => box.querySelector(`[data-ins="${r}"]`);
      let pickedColor = grp.color || 'emerald';
      iq('swatches').querySelectorAll('.ppath-swatch').forEach(sw => {
        sw.onclick = () => {
          pickedColor = sw.dataset.gcol;
          iq('swatches').querySelectorAll('.ppath-swatch').forEach(s => s.classList.toggle('ppath-active', s === sw));
        };
      });
      iq('close').onclick = () => this.closeInspector();
      iq('save').onclick = () => {
        const t = iq('title').value.trim(); if (!t) return;
        grp.title = t; grp.note = iq('note').value.trim(); grp.color = pickedColor;
        grp.layoutMode = iq('layoutMode').value; grp.collapsed = iq('collapsed').checked; grp.pinned = iq('pinned').checked;
        this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
        this.showToast(`已更新网络区块「${grp.title}」`);
      };
      iq('del').onclick = () => {
        this.graph.nodes.forEach(n => { if (n.groupId === grp.id) n.groupId = null; });
        this.graph.groups = (this.graph.groups || []).filter(x => x.id !== grp.id);
        this.graph.groupEdges = (this.graph.groupEdges || []).filter(ge => ge.source !== grp.id && ge.target !== grp.id);
        this.closeInspector(); this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
        this.showToast(`已解散区块「${grp.title}」（内部因子已保留）`);
      };
    } else if (this.selectedType === 'groupEdge') {
      const ge = (this.graph.groupEdges || []).find(x => x.id === this.selectedId);
      if (!ge) { this.closeInspector(); return; }
      const gu = (this.graph.groups || []).find(x => x.id === ge.source), gv = (this.graph.groups || []).find(x => x.id === ge.target);
      const endOpts = val => `<option value="none" ${val === 'none' ? 'selected' : ''}>无</option><option value="arrow" ${val === 'arrow' ? 'selected' : ''}>促进箭头</option><option value="bar" ${val === 'bar' ? 'selected' : ''}>抑制横杠头</option>`;
      box.innerHTML = `
        <div class="ppath-inspector-head"><div class="ppath-inspector-title">🔗 编辑区块间整体关系</div><button class="ppath-mini-del" data-ins="close">✕</button></div>
        <div style="font-size:12px;font-weight:700;margin-bottom:8px;padding:5px 8px;background:var(--pp-bg-panel-alt);border-radius:6px;text-align:center;">
          📦 ${escapeHtml(gu?.title || '?')} <span class="ppath-mono" style="color:var(--pp-accent);margin:0 4px;">${escapeHtml(edgeToOperator(ge))}</span> 📦 ${escapeHtml(gv?.title || '?')}
        </div>
        <div class="ppath-field-row">
          <div class="ppath-field-col"><label class="ppath-field-label">${escapeHtml(gu?.title || 'A')} 端</label><select class="ppath-select" data-ins="srcEnd">${endOpts(ge.sourceEnd)}</select></div>
          <div class="ppath-field-col"><label class="ppath-field-label">${escapeHtml(gv?.title || 'B')} 端</label><select class="ppath-select" data-ins="tgtEnd">${endOpts(ge.targetEnd)}</select></div>
        </div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">直接 / 间接（线型）</label>
          <select class="ppath-select" data-ins="style"><option value="solid" ${ge.style === 'solid' ? 'selected' : ''}>实线 — 直接关系</option><option value="dashed" ${ge.style === 'dashed' ? 'selected' : ''}>虚线 - - 间接关系</option></select>
        </div>
        <label class="ppath-checkbox-row" style="margin-bottom:7px;"><input type="checkbox" data-ins="unknown" ${ge.unknown ? 'checked' : ''} /><span>连接中标注 <strong>“?”</strong>（未知 / 待验证）</span></label>
        <div class="ppath-field-col" style="margin-bottom:9px;"><label class="ppath-field-label">区块间关系说明</label><input type="text" class="ppath-input" data-ins="label" value="${escapeHtml(ge.label || '')}" /></div>
        <div class="ppath-field-row" style="margin-bottom:0;">
          <button class="ppath-btn" data-ins="rev">⇄ 反向</button>
          <button class="ppath-btn ppath-btn-primary" data-ins="save" style="flex:1;">保存</button>
          <button class="ppath-btn ppath-btn-danger" data-ins="del">删除</button>
        </div>`;
      box.classList.add('ppath-open');
      const iq = r => box.querySelector(`[data-ins="${r}"]`);
      iq('close').onclick = () => this.closeInspector();
      iq('rev').onclick = () => {
        [ge.source, ge.target] = [ge.target, ge.source]; [ge.sourceEnd, ge.targetEnd] = [ge.targetEnd, ge.sourceEnd];
        this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false }); this.renderInspector();
      };
      iq('save').onclick = () => {
        ge.sourceEnd = iq('srcEnd').value; ge.targetEnd = iq('tgtEnd').value; ge.style = iq('style').value; ge.unknown = iq('unknown').checked; ge.label = iq('label').value.trim();
        this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false, notifySwitch: false }); this.renderInspector();
        this.showToast('已更新区块间关系');
      };
      iq('del').onclick = () => {
        this.graph.groupEdges = (this.graph.groupEdges || []).filter(x => x.id !== ge.id);
        this.closeInspector(); this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
      };
    } else if (this.selectedType === 'complex') {
      const cpx = (this.graph.complexes || []).find(x => x.id === this.selectedId);
      if (!cpx) { this.closeInspector(); return; }
      const nodeMap = new Map(this.graph.nodes.map(x => [x.id, x]));
      const members = (cpx.memberIds || []).map(id => nodeMap.get(id)).filter(Boolean);
      const others = this.graph.nodes.filter(x => !cpx.memberIds.includes(x.id));
      const memberRows = members.map(m => `
        <div class="ppath-list-item" style="margin-bottom:3px;">
          <span class="ppath-item-main" style="font-weight:600;">${escapeHtml(m.label)}</span>
          <button class="ppath-mini-del" data-cpx-rm="${m.id}" title="移出复合体">✕</button>
        </div>`).join('');
      const addOpts = others.map(x => `<option value="${x.id}">${escapeHtml(x.label)}</option>`).join('');
      box.innerHTML = `
        <div class="ppath-inspector-head"><div class="ppath-inspector-title">🧩 编辑蛋白复合体</div><button class="ppath-mini-del" data-ins="close">✕</button></div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">复合体名称</label><input type="text" class="ppath-input" data-ins="name" value="${escapeHtml(cpx.name || '')}" placeholder="如 COP1–SPA1 复合体" /></div>
        <div class="ppath-field-col" style="margin-bottom:7px;">
          <label class="ppath-field-label">粘合排布方向</label>
          <select class="ppath-select" data-ins="ori">
            <option value="horizontal" ${cpx.orientation !== 'vertical' ? 'selected' : ''}>⇄ 横向紧贴并排</option>
            <option value="vertical" ${cpx.orientation === 'vertical' ? 'selected' : ''}>↕ 纵向紧贴叠放</option>
          </select>
        </div>
        <div class="ppath-field-col" style="margin-bottom:7px;">
          <label class="ppath-field-label">复合体成员 (${members.length})</label>
          <div>${memberRows}</div>
          ${others.length ? `<div style="display:flex;gap:4px;margin-top:5px;">
            <select class="ppath-select" data-ins="addSel" style="flex:1;">${addOpts}</select>
            <button class="ppath-btn ppath-btn-primary" data-ins="addBtn" style="flex-shrink:0;">+ 粘入</button>
          </div>` : ''}
        </div>
        <div class="ppath-field-col" style="margin-bottom:8px;"><label class="ppath-field-label">互作机制备注</label><textarea class="ppath-textarea" data-ins="note" rows="2" placeholder="如 E3 泛素连接酶复合体、Co-IP/Y2H 验证...">${escapeHtml(cpx.note || '')}</textarea></div>
        <div class="ppath-field-row" style="margin-bottom:0;">
          <button class="ppath-btn ppath-btn-primary" data-ins="save" style="flex:1;">保存修改</button>
          <button class="ppath-btn ppath-btn-danger" data-ins="dissolve">🔓 解散</button>
        </div>`;
      box.classList.add('ppath-open');
      const iq = r => box.querySelector(`[data-ins="${r}"]`);
      iq('close').onclick = () => this.closeInspector();
      box.querySelectorAll('[data-cpx-rm]').forEach(btn => {
        btn.onclick = () => this.removeNodeFromComplex(cpx.id, btn.dataset.cpxRm);
      });
      if (iq('addBtn')) iq('addBtn').onclick = () => {
        const tid = iq('addSel')?.value;
        if (tid) this.glueNodesIntoComplex([...cpx.memberIds, tid], iq('name').value.trim() || cpx.name, iq('ori').value);
      };
      iq('save').onclick = () => {
        cpx.name = iq('name').value.trim() || members.map(m => m.label).join('–');
        cpx.orientation = iq('ori').value === 'vertical' ? 'vertical' : 'horizontal';
        cpx.note = iq('note').value.trim();
        this.commitChange(); this.syncSideViews(); this.renderInspector();
        this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
        this.showToast(`已更新复合体「${cpx.name}」`);
      };
      iq('dissolve').onclick = () => this.dissolveComplex(cpx.id);
    }
  }

  glueNodesIntoComplex(nodeIds, customName = '', orientation = 'horizontal') {
    if (!Array.isArray(this.graph.complexes)) this.graph.complexes = [];
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const uniqueIds = [];
    for (const id of nodeIds) {
      if (nodeMap.has(id) && !uniqueIds.includes(id)) uniqueIds.push(id);
    }
    if (uniqueIds.length < 2) { this.showToast('请至少选择 2 个不同的因子进行粘合'); return null; }

    const existing = this.graph.complexes.filter(c => c.memberIds.some(id => uniqueIds.includes(id)));
    const mergedIds = [...uniqueIds];
    for (const ec of existing) {
      for (const id of ec.memberIds) if (nodeMap.has(id) && !mergedIds.includes(id)) mergedIds.push(id);
    }
    const targetGroupId = nodeMap.get(mergedIds[0]).groupId || null;
    for (const id of mergedIds) { nodeMap.get(id).groupId = targetGroupId; nodeMap.get(id).pinned = false; }

    const reuseId = existing[0]?.id || uid('cpx');
    const reuseOri = orientation || existing[0]?.orientation || 'horizontal';
    const defaultName = mergedIds.map(id => nodeMap.get(id).label).join('–');
    const finalName = (customName || '').trim() || (existing.length === 1 && existing[0].name && mergedIds.length === existing[0].memberIds.length ? existing[0].name : defaultName);

    this.graph.complexes = this.graph.complexes.filter(c => !existing.includes(c));
    const cpx = { id: reuseId, name: finalName, memberIds: mergedIds, orientation: reuseOri, note: existing[0]?.note || '' };
    this.graph.complexes.push(cpx);
    pruneComplexes(this.graph);
    this.selectedType = 'complex'; this.selectedId = cpx.id;
    this.commitChange(); this.syncSideViews(); this.renderInspector();
    this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
    this.showToast(`🧩 已粘合复合体「${cpx.name}」（${mergedIds.length} 个因子整体联动）`);
    return cpx;
  }

  removeNodeFromComplex(complexId, nodeId) {
    const cpx = (this.graph.complexes || []).find(c => c.id === complexId);
    if (!cpx) return;
    cpx.memberIds = cpx.memberIds.filter(id => id !== nodeId);
    pruneComplexes(this.graph);
    const stillExists = (this.graph.complexes || []).some(c => c.id === complexId);
    if (!stillExists && this.selectedType === 'complex' && this.selectedId === complexId) this.closeInspector();
    this.commitChange(); this.syncSideViews(); this.renderInspector();
    this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
    this.showToast(stillExists ? '已将该因子移出复合体' : '剩余成员不足 2 个，复合体已自动解散');
  }

  dissolveComplex(complexId) {
    const cpx = (this.graph.complexes || []).find(c => c.id === complexId);
    if (!cpx) return;
    const name = cpx.name;
    this.graph.complexes = (this.graph.complexes || []).filter(c => c.id !== complexId);
    if (this.selectedType === 'complex' && this.selectedId === complexId) this.closeInspector();
    this.commitChange(); this.syncSideViews(); this.renderInspector();
    this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
    this.showToast(`🔓 已解散复合体「${name}」`);
  }

  renderManageLists() {
    const q = (this.q('listSearch').value || '').trim().toLowerCase();
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const groups = this.graph.groups || [];
    const groupEdges = this.graph.groupEdges || [];
    const gMap = new Map(groups.map(g => [g.id, g]));

    // Groups list
    if (this.q('countGroups')) {
      this.q('countGroups').textContent = groups.length;
      const gBox = this.q('groupsList'); gBox.innerHTML = '';
      for (const g of groups) {
        const pal = GROUP_COLORS[g.color] || GROUP_COLORS.emerald;
        const cnt = this.graph.nodes.filter(n => n.groupId === g.id).length;
        const div = document.createElement('div');
        div.className = 'ppath-list-item' + (this.selectedType === 'group' && this.selectedId === g.id ? ' ppath-selected' : '');
        div.innerHTML = `<span class="ppath-item-dot" style="background:${pal.stroke}"></span><span class="ppath-item-main" style="font-weight:700;">${escapeHtml(g.title)}${g.note ? ` <small style="font-weight:400;color:var(--pp-text-muted)">· ${escapeHtml(g.note)}</small>` : ''}</span><span class="ppath-item-tag">${cnt}因子</span><button class="ppath-mini-del" title="解散区块">✕</button>`;
        div.onclick = () => this.selectItem('group', g.id);
        div.querySelector('.ppath-mini-del').onclick = ev => {
          ev.stopPropagation();
          this.graph.nodes.forEach(n => { if (n.groupId === g.id) n.groupId = null; });
          this.graph.groups = groups.filter(x => x.id !== g.id);
          this.graph.groupEdges = groupEdges.filter(ge => ge.source !== g.id && ge.target !== g.id);
          if (this.selectedId === g.id) this.closeInspector();
          this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
        };
        gBox.appendChild(div);
      }

      // Group edge selectors & list
      this.q('countGroupEdges').textContent = groupEdges.length;
      const gOpts = groups.map(g => `<option value="${g.id}">${escapeHtml(g.title)}</option>`).join('');
      const prevSrc = this.q('geSrc').value, prevTgt = this.q('geTgt').value;
      this.q('geSrc').innerHTML = gOpts || '<option value="">请先建区块</option>';
      this.q('geTgt').innerHTML = gOpts || '<option value="">请先建区块</option>';
      if (gMap.has(prevSrc)) this.q('geSrc').value = prevSrc;
      if (gMap.has(prevTgt)) this.q('geTgt').value = prevTgt;
      else if (groups.length >= 2) this.q('geTgt').value = groups[1].id;

      const geBox = this.q('groupEdgesList'); geBox.innerHTML = '';
      for (const ge of groupEdges) {
        const gu = gMap.get(ge.source)?.title || '?', gv = gMap.get(ge.target)?.title || '?';
        const div = document.createElement('div');
        div.className = 'ppath-list-item' + (this.selectedType === 'groupEdge' && this.selectedId === ge.id ? ' ppath-selected' : '');
        div.innerHTML = `<span class="ppath-item-main">📦 ${escapeHtml(gu)} <code class="ppath-mono" style="color:var(--pp-accent)">${escapeHtml(edgeToOperator(ge))}</code> ${escapeHtml(gv)}</span><button class="ppath-mini-del">✕</button>`;
        div.onclick = () => this.selectItem('groupEdge', ge.id);
        div.querySelector('.ppath-mini-del').onclick = ev => {
          ev.stopPropagation();
          this.graph.groupEdges = groupEdges.filter(x => x.id !== ge.id);
          if (this.selectedId === ge.id) this.closeInspector();
          this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
        };
        geBox.appendChild(div);
      }
    }

    // Protein Complexes list & quick glue dropdowns
    if (this.q('countComplexes')) {
      pruneComplexes(this.graph);
      const complexes = this.graph.complexes || [];
      this.q('countComplexes').textContent = complexes.length;
      const nOpts = this.graph.nodes.map(n => `<option value="${n.id}">${escapeHtml(n.label)}</option>`).join('');
      const prevA = this.q('cpxNodeA').value, prevB = this.q('cpxNodeB').value;
      this.q('cpxNodeA').innerHTML = nOpts || '<option value="">无因子</option>';
      this.q('cpxNodeB').innerHTML = nOpts || '<option value="">无因子</option>';
      if (nodeMap.has(prevA)) this.q('cpxNodeA').value = prevA;
      if (nodeMap.has(prevB)) this.q('cpxNodeB').value = prevB;
      else if (this.graph.nodes.length >= 2) this.q('cpxNodeB').value = this.graph.nodes[1].id;

      const cBox = this.q('complexesList'); cBox.innerHTML = '';
      for (const c of complexes) {
        const mNames = c.memberIds.map(id => nodeMap.get(id)?.label || '?').join(' + ');
        const div = document.createElement('div');
        div.className = 'ppath-list-item' + (this.selectedType === 'complex' && this.selectedId === c.id ? ' ppath-selected' : '');
        div.innerHTML = `<span class="ppath-item-dot" style="background:#7c5ce0"></span><span class="ppath-item-main" style="font-weight:700;">🧩 ${escapeHtml(c.name)} <small style="font-weight:400;color:var(--pp-text-muted)">(${escapeHtml(mNames)})</small></span><button class="ppath-mini-del" title="解散复合体">✕</button>`;
        div.onclick = () => this.selectItem('complex', c.id);
        div.querySelector('.ppath-mini-del').onclick = ev => { ev.stopPropagation(); this.dissolveComplex(c.id); };
        cBox.appendChild(div);
      }
    }

    this.q('countNodes').textContent = this.graph.nodes.length;
    const nBox = this.q('nodesList'); nBox.innerHTML = '';
    for (const n of this.graph.nodes.filter(n => !q || n.label.toLowerCase().includes(q) || (n.note || '').toLowerCase().includes(q))) {
      const spec = NODE_TYPES[n.type] || NODE_TYPES.gene;
      const lv = getNodeFocusLevel(n);
      const starTxt = lv === 0 ? '☆' : (lv === 1 ? '★' : (lv === 2 ? '★★' : '★★★'));
      const starCol = lv === 3 ? '#dc2626' : (lv === 2 ? '#ea580c' : (lv === 1 ? '#f59e0b' : ''));
      const div = document.createElement('div');
      div.className = 'ppath-list-item' + (this.selectedType === 'node' && this.selectedId === n.id ? ' ppath-selected' : '');
      div.innerHTML = `<button class="ppath-star-btn ${lv > 0 ? 'ppath-starred' : ''}" style="${starCol ? `color:${starCol} !important;font-size:11px !important;` : ''}" title="循环切换聚焦等级 (0→1→2→3级)">${starTxt}</button><span class="ppath-item-dot" style="background:${spec.stroke}"></span><span class="ppath-item-main" style="${n.italic ? 'font-style:italic;' : ''}font-weight:600;">${escapeHtml(n.label)}</span><span class="ppath-item-tag">${spec.short}</span><button class="ppath-mini-del">✕</button>`;
      div.onclick = () => this.selectItem('node', n.id);
      div.querySelector('.ppath-star-btn').onclick = ev => {
        ev.stopPropagation();
        setNodeFocusLevel(n, (lv + 1) % 4);
        this.commitChange(); this.applyPrefsUI(); this.renderManageLists();
        if (this.selectedType === 'node' && this.selectedId === n.id) this.renderInspector();
        if (this.focusHighlighted || this.graph.layoutMode === 'focus_centric') {
          this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
        } else {
          this.renderSVG();
        }
      };
      div.querySelector('.ppath-mini-del').onclick = ev => {
        ev.stopPropagation();
        this.graph.nodes = this.graph.nodes.filter(x => x.id !== n.id);
        this.graph.edges = this.graph.edges.filter(e => e.source !== n.id && e.target !== n.id);
        if (this.selectedId === n.id) this.closeInspector();
        this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
      };
      nBox.appendChild(div);
    }
    this.q('countEdges').textContent = this.graph.edges.length;
    const eBox = this.q('edgesList'); eBox.innerHTML = '';
    for (const e of this.graph.edges.filter(e => !q || (nodeMap.get(e.source)?.label || '').toLowerCase().includes(q) || (nodeMap.get(e.target)?.label || '').toLowerCase().includes(q) || (e.label || '').toLowerCase().includes(q))) {
      const u = nodeMap.get(e.source)?.label || '?', v = nodeMap.get(e.target)?.label || '?';
      const div = document.createElement('div');
      div.className = 'ppath-list-item' + (this.selectedType === 'edge' && this.selectedId === e.id ? ' ppath-selected' : '');
      div.innerHTML = `<span class="ppath-item-main">${escapeHtml(u)} <code class="ppath-mono" style="color:var(--pp-accent)">${escapeHtml(edgeToOperator(e))}</code> ${escapeHtml(v)}</span>${e.label ? `<span class="ppath-item-tag">${escapeHtml(e.label.slice(0, 9))}</span>` : ''}<button class="ppath-mini-del">✕</button>`;
      div.onclick = () => this.selectItem('edge', e.id);
      div.querySelector('.ppath-mini-del').onclick = ev => {
        ev.stopPropagation();
        this.graph.edges = this.graph.edges.filter(x => x.id !== e.id);
        if (this.selectedId === e.id) this.closeInspector();
        this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
      };
      eBox.appendChild(div);
    }
  }

  updateLayoutUI() {
    const isAuto = this.graph.layoutMode === 'auto';
    this.q('layoutPillText').textContent = isAuto ? `✨ 智能排版：${LAYOUT_META[this.activeLayout]?.short || '垂直层级'}` : `📐 手动排版：${LAYOUT_META[this.activeLayout]?.short || '垂直层级'}`;
    const a = this.lastAnalysis || analyzeTopology(this.graph.nodes, this.graph.edges);
    this.q('layoutAnalysisText').textContent = a.reason;
    this.q('metricsBar').innerHTML = `
      <div class="ppath-metric-box"><div class="ppath-metric-val">${a.N} / ${a.E}</div><div class="ppath-metric-lbl">因子 / 关系</div></div>
      <div class="ppath-metric-box"><div class="ppath-metric-val">${a.depth}</div><div class="ppath-metric-lbl">层级深度</div></div>
      <div class="ppath-metric-box"><div class="ppath-metric-val">${Math.round(a.cycleRatio * 100)}%</div><div class="ppath-metric-lbl">环路占比</div></div>
      <div class="ppath-metric-box"><div class="ppath-metric-val">${a.maxDeg}</div><div class="ppath-metric-lbl">最大枢纽度</div></div>`;
    const box = this.q('layoutOptions'); box.innerHTML = '';
    for (const [key, meta] of Object.entries(LAYOUT_META)) {
      const item = document.createElement('div');
      item.className = 'ppath-layout-option' + (this.graph.layoutMode === key ? ' ppath-active' : '');
      item.innerHTML = `<div style="font-size:14px;">${key === 'auto' ? '✨' : '📐'}</div><div style="flex:1;"><div style="font-weight:700;font-size:12px;display:flex;align-items:center;gap:6px;">${meta.name}${key === a.recommended ? '<span style="font-size:10px;padding:1px 5px;border-radius:4px;background:var(--pp-accent);color:#fff;">当前推荐</span>' : ''}</div><div style="font-size:11px;color:var(--pp-text-secondary);margin-top:2px;line-height:1.4;">${meta.desc}</div></div>`;
      item.onclick = () => {
        this.graph.layoutMode = key; this.graph.nodes.forEach(n => n.pinned = false);
        this.commitChange(); this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
        this.q('layoutPopover').classList.remove('ppath-open');
      };
      box.appendChild(item);
    }
  }

  syncSideViews() {
    this.q('nodeDatalist').innerHTML = this.graph.nodes.map(n => `<option value="${escapeHtml(n.label)}"></option>`).join('');
    const addGrpSel = this.q('addTargetGroup');
    if (addGrpSel) {
      const prev = addGrpSel.value;
      const groups = this.graph.groups || [];
      addGrpSel.innerHTML = '<option value="">无（自由画布）</option>' + groups.map(g => `<option value="${g.id}">📦 ${escapeHtml(g.title)}</option>`).join('');
      if (groups.some(g => g.id === prev)) addGrpSel.value = prev;
    }
    this.q('dslTextarea').value = serializeGraphToDsl(this.graph);
    this.renderManageLists();
    this.updateLayoutUI();
  }

  readFormConfig() {
    return {
      sourceEnd: this.q('formSrcEnd').value,
      targetEnd: this.q('formTgtEnd').value,
      style: this.formLineStyle,
      unknown: this.q('formUnknown').checked
    };
  }

  /* --- Vault Exports --- */
  buildStandaloneSvgString() {
    if (!this.graph.nodes.length && !(this.graph.groups || []).length) return '';
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of this.graph.nodes) {
      const sz = getNodeSize(n);
      x0 = Math.min(x0, n.x - sz.w / 2 - 42); x1 = Math.max(x1, n.x + sz.w / 2 + 42);
      y0 = Math.min(y0, n.y - sz.h / 2 - 52); y1 = Math.max(y1, n.y + sz.h / 2 + 42);
    }
    for (const g of (this.graph.groups || [])) {
      const w = g.w || 220, h = g.h || 120;
      x0 = Math.min(x0, (g.x || 0) - w / 2 - 36); x1 = Math.max(x1, (g.x || 0) + w / 2 + 36);
      y0 = Math.min(y0, (g.y || 0) - h / 2 - 36); y1 = Math.max(y1, (g.y || 0) + h / 2 + 36);
    }
    const pad = 34, vbX = Math.round(x0 - pad), vbY = Math.round(y0 - pad - 24);
    const vbW = Math.round(Math.max(460, x1 - x0 + pad * 2)), vbH = Math.round(y1 - y0 + pad * 2 + 68);
    const dark = this.isDark(), bg = dark ? '#141b17' : '#ffffff', titleCol = dark ? '#e7efe9' : '#1c2920', subCol = dark ? '#93a69c' : '#65756d';
    const proCol = this.graph.monochrome ? titleCol : (dark ? '#40c080' : '#1e7a4c');
    const inhCol = this.graph.monochrome ? titleCol : (dark ? '#ef635d' : '#c83e3b');
    const unkCol = this.graph.monochrome ? titleCol : (dark ? '#f0b44c' : '#b7791f');
    const stripPorts = s => (s || '').replace(/<circle class="ppath-(?:connect|group)-port"[^>]*><\/circle>/g, '').replace(/<circle class="ppath-(?:connect|group)-port"[^>]*\/>/g, '');
    const groupsM = stripPorts(this.q('layerGroups')?.innerHTML);
    const complexesM = this.q('layerComplexes')?.innerHTML || '';
    const edgesM = this.q('layerEdges').innerHTML;
    const nodesM = stripPorts(this.q('layerNodes').innerHTML);
    const gEdgesM = this.q('layerGroupEdges')?.innerHTML || '';
    const ly = vbY + vbH - 22, lx = vbX + 20;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">
  <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${bg}"/>
  <text x="${vbX + 20}" y="${vbY + 26}" font-family="-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="15" font-weight="700" fill="${titleCol}">${escapeXml(this.getDisplayText())}</text>
  <g font-family="-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif">${groupsM}${complexesM}${edgesM}${nodesM}${gEdgesM}</g>
  <g font-family="-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="11" fill="${subCol}">
    <line x1="${lx}" y1="${ly}" x2="${lx + 24}" y2="${ly}" stroke="${proCol}" stroke-width="2"/><path d="M ${lx+31} ${ly} L ${lx+21} ${ly-4} L ${lx+23.5} ${ly} L ${lx+21} ${ly+4} Z" fill="${proCol}"/><text x="${lx+37}" y="${ly+3.8}">直接促进</text>
    <line x1="${lx+95}" y1="${ly}" x2="${lx+121}" y2="${ly}" stroke="${inhCol}" stroke-width="2"/><line x1="${lx+121}" y1="${ly-5}" x2="${lx+121}" y2="${ly+5}" stroke="${inhCol}" stroke-width="2.4" stroke-linecap="round"/><text x="${lx+128}" y="${ly+3.8}">直接抑制</text>
    <line x1="${lx+188}" y1="${ly}" x2="${lx+214}" y2="${ly}" stroke="${proCol}" stroke-width="2" stroke-dasharray="5 3"/><path d="M ${lx+221} ${ly} L ${lx+211} ${ly-4} L ${lx+213.5} ${ly} L ${lx+211} ${ly+4} Z" fill="${proCol}"/><text x="${lx+227}" y="${ly+3.8}">虚线=间接</text>
    <line x1="${lx+295}" y1="${ly}" x2="${lx+328}" y2="${ly}" stroke="${subCol}" stroke-width="2"/><circle cx="${lx+311.5}" cy="${ly}" r="7.5" fill="${bg}" stroke="${unkCol}" stroke-width="1.4"/><text x="${lx+311.5}" y="${ly+3.5}" text-anchor="middle" font-size="10" font-weight="700" fill="${unkCol}">?</text><text x="${lx+335}" y="${ly+3.8}">未知/存疑</text>
  </g>
</svg>`;
  }

  getSiblingPath(ext) {
    const folder = this.file?.parent?.path && this.file.parent.path !== '/' ? this.file.parent.path + '/' : '';
    const base = safeFilename(this.getDisplayText());
    return normalizePath(`${folder}${base}.${ext}`);
  }

  async writeVaultTextFile(path, content) {
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) { await this.app.vault.modify(existing, content); return existing; }
    return await this.app.vault.create(path, content);
  }

  async writeVaultBinaryFile(path, arrayBuffer) {
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) { await this.app.vault.modifyBinary(existing, arrayBuffer); return existing; }
    return await this.app.vault.createBinary(path, arrayBuffer);
  }

  async exportSvgToVault() {
    const s = this.buildStandaloneSvgString();
    if (!s) { new Notice('画布为空，无法导出'); return; }
    const p = this.getSiblingPath('svg');
    const f = await this.writeVaultTextFile(p, s);
    navigator.clipboard?.writeText(`![[${f.name}]]`).catch(() => {});
    new Notice(`已保存 SVG：${f.path}（已复制嵌入链接）`);
  }

  async exportPngToVault() {
    const svgStr = this.buildStandaloneSvgString();
    if (!svgStr) { new Notice('画布为空，无法导出'); return; }
    const doc = new DOMParser().parseFromString(svgStr, 'image/svg+xml').documentElement;
    const w = parseInt(doc.getAttribute('width'), 10) || 800, h = parseInt(doc.getAttribute('height'), 10) || 600, scale = 3;
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = w * scale; canvas.height = h * scale;
      const ctx = canvas.getContext('2d'); ctx.scale(scale, scale); ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      canvas.toBlob(async pngBlob => {
        if (!pngBlob) return;
        const buf = await pngBlob.arrayBuffer();
        const f = await this.writeVaultBinaryFile(this.getSiblingPath('png'), buf);
        navigator.clipboard?.writeText(`![[${f.name}]]`).catch(() => {});
        new Notice(`已保存 3× 高清 PNG：${f.path}（已复制嵌入链接）`);
      }, 'image/png');
    };
    img.src = url;
  }

  async exportCanvasToVault() {
    const f = await this.writeVaultTextFile(this.getSiblingPath('canvas'), exportObsidianCanvasJson(this.graph));
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.openFile(f);
    new Notice(`已生成原生白板：${f.path}`);
  }

  async exportMarkdownToVault() {
    const md = exportObsidianMarkdown(this.graph, this.activeLayout, this.file?.name || '');
    const f = await this.writeVaultTextFile(this.getSiblingPath('md'), md);
    const leaf = this.app.workspace.getLeaf('split');
    await leaf.openFile(f);
    new Notice(`已生成文献笔记：${f.path}`);
  }

  /* --- Tooltips --- */
  showNodeTooltip(ev, n) {
    const tip = this.q('tooltip'), spec = NODE_TYPES[n.type] || NODE_TYPES.gene;
    const hasN = this.hasMatchingVaultNote(n.label);
    const gi = n.geneInfo;
    const giHtml = gi ? `<br/><span style="color:#8ce0b3">${escapeHtml(gi.tair_id)}</span> · ${escapeHtml((gi.protein_name_zh || '').slice(0, 34))}${gi.top_organ_zh ? `<br/>高表达：${escapeHtml(gi.top_organ_zh)} (${gi.max_tpm} TPM)` : ''}` : '';
    const dupCnt = this.graph.nodes.filter(x => x.id !== n.id && x.label.toLowerCase() === n.label.toLowerCase()).length;
    const dupHtml = dupCnt > 0 ? `<br/><span style="color:#f6c768">🔗 另有 ${dupCnt} 处同名因子，点击可合并为跨区块连接</span>` : '';
    tip.innerHTML = `<strong>${escapeHtml(n.label)}</strong> · ${spec.name}${giHtml}${dupHtml}${n.note ? '<br/>' + escapeHtml(n.note) : ''}<br/><span style="opacity:.78">${hasN ? '📖 双击打开基因笔记' : '📝 双击创建基因笔记'}</span>`;
    tip.style.display = 'block'; this.moveTooltip(ev);
  }
  showEdgeTooltip(ev, e) {
    const tip = this.q('tooltip');
    const u = this.graph.nodes.find(x => x.id === e.source)?.label || '?', v = this.graph.nodes.find(x => x.id === e.target)?.label || '?';
    const extra = [e.label, e.note].filter(Boolean).join(' — ');
    tip.innerHTML = `<strong>${escapeHtml(u)} ${escapeHtml(edgeToOperator(e))} ${escapeHtml(v)}</strong><br/>${e.style === 'dashed' ? '间接关系（虚线）' : '直接关系（实线）'}${e.unknown ? ' · 未知(?)' : ''}${extra ? '<br/>' + escapeHtml(extra) : ''}`;
    tip.style.display = 'block'; this.moveTooltip(ev);
  }
  moveTooltip(ev) {
    const tip = this.q('tooltip'), rect = this.q('stageWrap').getBoundingClientRect();
    tip.style.left = Math.min(rect.width - 255, Math.max(8, ev.clientX - rect.left + 12)) + 'px';
    tip.style.top = Math.min(rect.height - 80, Math.max(8, ev.clientY - rect.top + 12)) + 'px';
  }
  hideTooltip() { const tip = this.q('tooltip'); if (tip) tip.style.display = 'none'; }

  /* --- Bind All Scoped UI Events --- */
  bindEvents() {
    this.q('btnToggleSidebar').onclick = () => {
      this.q('sidebar').classList.toggle('ppath-collapsed');
      setTimeout(() => this.fitToView(true), 200);
    };

    this.rootEl.querySelectorAll('.ppath-tab-btn').forEach(btn => {
      btn.onclick = () => {
        this.rootEl.querySelectorAll('.ppath-tab-btn').forEach(b => b.classList.remove('ppath-active'));
        btn.classList.add('ppath-active');
        this.rootEl.querySelectorAll('[data-tab-panel]').forEach(p => {
          p.style.display = p.dataset.tabPanel === btn.dataset.tab ? 'flex' : 'none';
        });
        if (btn.dataset.tab === 'dsl') this.q('dslTextarea').value = serializeGraphToDsl(this.graph);
        if (btn.dataset.tab === 'genehub' && !this.atOnline) this.checkAtStatus(true);
      };
    });

    this.q('presetSelect').onchange = e => {
      const key = e.target.value; e.target.value = '';
      if (!key || !PRESETS[key]) return;
      const p = PRESETS[key];
      this.graph.layoutMode = 'auto';
      applyDslToGraph(this.graph, p.dsl, true);
      this.closeInspector(); this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      this.showToast(`已载入「${p.title}」→ 自动选择：${LAYOUT_META[this.activeLayout].name}`);
    };

    const pop = this.q('layoutPopover'), layoutBtn = this.q('btnLayoutMenu');
    layoutBtn.onclick = ev => { ev.stopPropagation(); this.updateLayoutUI(); pop.classList.toggle('ppath-open'); };
    this.q('btnClosePopover').onclick = ev => { ev.stopPropagation(); pop.classList.remove('ppath-open'); };
    this.registerDomEvent(document, 'click', ev => {
      if (pop.classList.contains('ppath-open') && !pop.contains(ev.target) && !layoutBtn.contains(ev.target)) pop.classList.remove('ppath-open');
    });

    this.q('btnRelayout').onclick = () => {
      this.graph.nodes.forEach(n => n.pinned = false);
      (this.graph.groups || []).forEach(g => g.pinned = false);
      this.commitChange();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      this.showToast(`已按「${LAYOUT_META[this.activeLayout].name}」重新排布全部区块与因子`);
    };

    // Quick input
    const qInp = this.q('quickInput'), qPrev = this.q('quickPreview');
    const updatePreview = () => {
      const val = qInp.value;
      if (!val.trim()) { qPrev.textContent = '输入关系按 Enter 添加；双击画布节点可跳转基因笔记'; return; }
      const parsed = parseDslLine(val);
      if (!parsed) { qPrev.innerHTML = '<span style="color:var(--pp-inhibit)">未识别，请用 ->、-|、-.>、-.|、<->、|-|、|-> 或 -?-</span>'; return; }
      if (!parsed.edges.length) { const n = parsed.nodes[0]; qPrev.innerHTML = `将添加因子 <strong>${escapeHtml(n.label)}</strong>（${NODE_TYPES[n.explicitType || guessNodeType(n.label)].name}）`; return; }
      qPrev.innerHTML = parsed.edges.map(e => `<span><strong>${escapeHtml(e.sourceLabel)}</strong> <code class="ppath-mono" style="color:var(--pp-accent)">${escapeHtml(edgeToOperator(e))}</code> <strong>${escapeHtml(e.targetLabel)}</strong></span>`).join(' ； ');
    };
    const submitQuick = () => {
      const val = qInp.value.trim(); if (!val) return;
      if (!parseDslLine(val) && !/^@/.test(val)) { this.showToast('⚠️ 语法未识别，请检查连接符'); return; }
      const targetGid = this.q('addTargetGroup')?.value || null;
      const res = applyDslToGraph(this.graph, val, false, targetGid);
      qInp.value = ''; updatePreview();
      this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true });
      this.showToast(`已添加 ${res.addedNodes} 个新因子、${res.addedEdges} 条关系`);
    };
    qInp.addEventListener('input', updatePreview);
    qInp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitQuick(); } });
    this.q('btnQuickAdd').onclick = submitQuick;
    this.q('syntaxHints').querySelectorAll('.ppath-hint-tag').forEach(tag => {
      tag.onclick = () => {
        const ins = tag.dataset.insert, pos = qInp.selectionStart ?? qInp.value.length;
        qInp.value = qInp.value.slice(0, pos) + ins + qInp.value.slice(pos);
        qInp.focus(); qInp.setSelectionRange(pos + ins.length, pos + ins.length); updatePreview();
      };
    });

    // Relation presets & style toggle
    this.q('relPresetGrid').querySelectorAll('.ppath-rel-chip').forEach(btn => {
      btn.onclick = () => {
        this.q('relPresetGrid').querySelectorAll('.ppath-rel-chip').forEach(b => b.classList.toggle('ppath-active', b === btn));
        const p = btn.dataset.preset, se = this.q('formSrcEnd'), te = this.q('formTgtEnd'), unk = this.q('formUnknown');
        if (p === 'uni_promote') { se.value = 'none'; te.value = 'arrow'; unk.checked = false; }
        if (p === 'uni_inhibit') { se.value = 'none'; te.value = 'bar'; unk.checked = false; }
        if (p === 'unknown')     { se.value = 'none'; te.value = 'none'; unk.checked = true; }
        if (p === 'bi_promote')  { se.value = 'arrow'; te.value = 'arrow'; unk.checked = false; }
        if (p === 'bi_inhibit')  { se.value = 'bar'; te.value = 'bar'; unk.checked = false; }
        if (p === 'bi_feedback') { se.value = 'bar'; te.value = 'arrow'; unk.checked = false; }
      };
    });
    this.q('styleSegment').querySelectorAll('.ppath-seg-btn').forEach(btn => {
      btn.onclick = () => {
        this.formLineStyle = btn.dataset.style;
        this.q('styleSegment').querySelectorAll('.ppath-seg-btn').forEach(b => b.classList.toggle('ppath-active', b === btn));
      };
    });

    this.q('btnFormAdd').onclick = () => {
      const s = this.q('formSrc').value.trim(), t = this.q('formTgt').value.trim();
      if (!s || !t) { this.showToast('请填写起始因子和目标因子'); return; }
      const st = this.q('formSrcType').value, tt = this.q('formTgtType').value;
      const targetGid = this.q('addTargetGroup')?.value || null;
      const u = findOrCreateNode(this.graph, s, st === 'auto' ? null : st, '', targetGid);
      const v = findOrCreateNode(this.graph, t, tt === 'auto' ? null : tt, '', targetGid);
      const cfg = this.readFormConfig();
      const edge = { id: uid('e'), source: u.id, target: v.id, sourceEnd: cfg.sourceEnd, targetEnd: cfg.targetEnd, style: cfg.style, unknown: cfg.unknown, label: this.q('formEdgeLabel').value.trim(), note: '' };
      this.graph.edges.push(edge);
      this.q('formSrc').value = ''; this.q('formTgt').value = ''; this.q('formEdgeLabel').value = '';
      this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true });
      this.showToast(`已添加 ${u.label} ${edgeToOperator(edge)} ${v.label}`);
    };

    this.q('btnSoloAdd').onclick = () => {
      const name = this.q('soloName').value.trim(); if (!name) return;
      const t = this.q('soloType').value;
      const targetGid = this.q('addTargetGroup')?.value || null;
      findOrCreateNode(this.graph, name, t === 'auto' ? null : t, this.q('soloNote').value.trim(), targetGid);
      this.q('soloName').value = ''; this.q('soloNote').value = '';
      this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true });
      this.showToast(`已添加因子「${name}」`);
    };

    // Two-click clear
    const btnClear = this.q('btnClearAll');
    btnClear.onclick = () => {
      if (btnClear.dataset.armed !== '1') {
        btnClear.dataset.armed = '1'; btnClear.textContent = '再次点击确认清空';
        clearTimeout(this.clearArmTimer);
        this.clearArmTimer = setTimeout(() => { btnClear.dataset.armed = ''; btnClear.textContent = '清空画布'; }, 3000);
        return;
      }
      btnClear.dataset.armed = ''; btnClear.textContent = '清空画布';
      this.graph.nodes = []; this.graph.edges = []; this.graph.groups = []; this.graph.groupEdges = [];
      this.closeInspector(); this.commitChange(); this.syncSideViews(); this.renderSVG();
    };

    // Block management buttons (新建区块、一键拆分区块、添加区块间整体关系)
    this.q('btnCreateGroup').onclick = () => {
      const title = this.q('newGroupTitle').value.trim();
      if (!title) { this.showToast('请输入新区块名称'); return; }
      const note = this.q('newGroupNote').value.trim();
      const g = findOrCreateGroup(this.graph, title, null, note);
      this.q('newGroupTitle').value = ''; this.q('newGroupNote').value = '';
      this.commitChange(); this.syncSideViews();
      this.q('addTargetGroup').value = g.id;
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
      this.selectItem('group', g.id);
      this.showToast(`已新建网络区块「${g.title}」（快速录入已自动指向该区块）`);
    };

    this.q('btnAutoSplitGroups').onclick = () => {
      const loose = this.graph.nodes.filter(n => !n.groupId);
      if (!loose.length) { this.showToast('当前所有节点均已归属区块'); return; }
      const looseIds = new Set(loose.map(n => n.id));
      const looseEdges = this.graph.edges.filter(e => looseIds.has(e.source) && looseIds.has(e.target));
      const comps = findConnectedComponents(loose, looseEdges);
      const startNum = (this.graph.groups || []).length + 1;
      comps.forEach((c, idx) => {
        const g = findOrCreateGroup(this.graph, `调控模块 ${startNum + idx}`, null, `${c.nodes.length} 个因子`);
        c.nodes.forEach(n => { n.groupId = g.id; });
      });
      this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      this.showToast(`⚡ 已自动拆分为 ${comps.length} 个独立网络区块！`);
    };

    this.q('btnAddGroupEdge').onclick = () => {
      const src = this.q('geSrc').value, tgt = this.q('geTgt').value;
      if (!src || !tgt) { this.showToast('请先至少创建两个网络区块'); return; }
      if (src === tgt) { this.showToast('请选择两个不同的网络区块'); return; }
      const op = matchOperator(this.q('geOp').value) || { sourceEnd: 'none', targetEnd: 'arrow', style: 'solid', unknown: false };
      if (!this.graph.groupEdges) this.graph.groupEdges = [];
      const ge = { id: uid('ge'), source: src, target: tgt, sourceEnd: op.sourceEnd, targetEnd: op.targetEnd, style: op.style, unknown: op.unknown, label: this.q('geLabel').value.trim(), note: '' };
      this.graph.groupEdges.push(ge);
      this.q('geLabel').value = '';
      this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
      this.selectItem('groupEdge', ge.id);
      this.showToast('已添加区块间整体关系并自动优化排版');
    };
    if (this.q('btnCreateComplex')) this.q('btnCreateComplex').onclick = () => {
      const a = this.q('cpxNodeA').value, b = this.q('cpxNodeB').value;
      const name = this.q('cpxName').value.trim();
      if (!a || !b || a === b) { this.showToast('请选择两个不同的因子进行粘合'); return; }
      const c = this.glueNodesIntoComplex([a, b], name);
      if (c) this.q('cpxName').value = '';
    };
    this.q('listSearch').oninput = () => this.renderManageLists();

    this.q('btnApplyDsl').onclick = () => {
      applyDslToGraph(this.graph, this.q('dslTextarea').value, true);
      this.closeInspector(); this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true });
      this.showToast('已从源码同步并重新自动排版');
    };
    this.q('btnCopyDsl').onclick = () => {
      navigator.clipboard?.writeText(serializeGraphToDsl(this.graph)).then(() => this.showToast('已复制 PlantPath 源码'));
    };

    // Canvas pan & zoom
    const svg = this.q('svg');
    svg.addEventListener('pointerdown', ev => this.onStagePointerDown(ev));
    svg.addEventListener('wheel', ev => {
      ev.preventDefault();
      const rect = svg.getBoundingClientRect(), mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
      const ns = Math.max(0.22, Math.min(3.2, this.view.scale * (ev.deltaY < 0 ? 1.12 : 0.89)));
      this.view.x = mx - (mx - this.view.x) * (ns / this.view.scale);
      this.view.y = my - (my - this.view.y) * (ns / this.view.scale);
      this.view.scale = ns; this.applyViewportTransform();
    }, { passive: false });

    const zoomBy = f => {
      const rect = svg.getBoundingClientRect(), cx = rect.width / 2, cy = rect.height / 2;
      const ns = Math.max(0.22, Math.min(3.2, this.view.scale * f));
      this.view.x = cx - (cx - this.view.x) * (ns / this.view.scale);
      this.view.y = cy - (cy - this.view.y) * (ns / this.view.scale);
      this.view.scale = ns; this.applyViewportTransform();
    };
    this.q('btnZoomIn').onclick = () => zoomBy(1.22);
    this.q('btnZoomOut').onclick = () => zoomBy(0.82);
    this.q('btnFit').onclick = () => this.fitToView(true);
    this.q('btnConnectMode').onclick = () => {
      this.connectMode = !this.connectMode; this.applyPrefsUI();
      this.showToast(this.connectMode ? '拖线模式已开启：按住因子拖向另一因子即可连线' : '已切换回常规拖拽模式');
    };
    this.q('btnFocusHighlight').onclick = () => {
      const hlCnt = this.graph.nodes.filter(n => getNodeFocusLevel(n) > 0).length;
      if (!hlCnt) { this.showToast('请先点击因子设置 1~3 级聚焦，或在列表中点击 ☆ 标注重点'); return; }
      this.focusHighlighted = !this.focusHighlighted;
      this.applyPrefsUI();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      this.showToast(this.focusHighlighted ? `🎯 已按 ${hlCnt} 个聚焦因子自动居中智能排版（等级越高越居中心）` : '已退出聚光灯聚焦模式并恢复常规排版');
    };
    this.q('btnClearHighlights').onclick = () => {
      this.graph.nodes.forEach(n => setNodeFocusLevel(n, 0));
      this.focusHighlighted = false;
      this.commitChange(); this.applyPrefsUI(); this.renderManageLists(); this.renderInspector();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      this.showToast('已清除全部重点标注');
    };
    this.q('btnEdgeLabels').onclick = () => {
      this.graph.showEdgeLabels = !(this.graph.showEdgeLabels !== false);
      this.applyPrefsUI(); this.renderSVG(); this.commitChange();
    };
    this.q('btnGrid').onclick = () => { this.showGrid = !this.showGrid; this.applyPrefsUI(); };
    this.q('legendToggle').onclick = () => {
      this._userToggledLegend = true;
      const c = this.q('legendContent'), h = c.style.display === 'none';
      c.style.display = h ? 'block' : 'none';
      this.q('legendArrow').textContent = h ? '▾' : '▸';
    };

    const restoreHistory = () => {
      this.graph = JSON.parse(this.historyStack[this.historyPtr]);
      this.closeInspector(); this.applyPrefsUI(); this.updateUndoButtons(); this.syncSideViews(); this.renderSVG();
      this._suppressNextSetData = true; this.requestSave(); setTimeout(() => { this._suppressNextSetData = false; }, 600);
    };
    this.q('btnUndo').onclick = () => { if (this.historyPtr > 0) { this.historyPtr--; restoreHistory(); } };
    this.q('btnRedo').onclick = () => { if (this.historyPtr < this.historyStack.length - 1) { this.historyPtr++; restoreHistory(); } };
    this.q('btnMono').onclick = () => {
      this.graph.monochrome = !this.graph.monochrome;
      this.applyPrefsUI(); this.renderSVG(); this.commitChange();
    };

    // Export modal
    const modal = this.q('exportModal');
    this.q('btnExport').onclick = () => { pop.classList.remove('ppath-open'); modal.classList.add('ppath-open'); };
    this.q('btnCloseExport').onclick = () => modal.classList.remove('ppath-open');
    modal.onclick = e => { if (e.target === modal) modal.classList.remove('ppath-open'); };
    this.q('expSvg').onclick = () => { modal.classList.remove('ppath-open'); this.exportSvgToVault(); };
    this.q('expPng').onclick = () => { modal.classList.remove('ppath-open'); this.exportPngToVault(); };
    this.q('expCanvas').onclick = () => { modal.classList.remove('ppath-open'); this.exportCanvasToVault(); };
    this.q('expMarkdown').onclick = () => { modal.classList.remove('ppath-open'); this.exportMarkdownToVault(); };

    // View-scoped keyboard shortcuts (only active when THIS leaf is focused!)
    this.registerDomEvent(document, 'keydown', ev => {
      if (this.app.workspace.activeLeaf !== this.leaf) return;
      const tag = document.activeElement?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !typing) {
        ev.preventDefault();
        if (ev.shiftKey) this.q('btnRedo').click(); else this.q('btnUndo').click();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y' && !typing) {
        ev.preventDefault(); this.q('btnRedo').click();
      } else if (!typing && (ev.key === 'Delete' || ev.key === 'Backspace') && this.selectedId) {
        ev.preventDefault();
        this.q('inspector').querySelector('[data-ins="del"]')?.click();
      } else if (!typing && ev.key.toLowerCase() === 'f') {
        this.fitToView(true);
      } else if (!typing && ev.key.toLowerCase() === 'h' && this.selectedType === 'node' && this.selectedId) {
        const n = this.graph.nodes.find(x => x.id === this.selectedId);
        if (n) {
          setNodeFocusLevel(n, (getNodeFocusLevel(n) + 1) % 4);
          this.commitChange(); this.applyPrefsUI(); this.renderManageLists(); this.renderInspector();
          if (this.focusHighlighted || this.graph.layoutMode === 'focus_centric') {
            this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
          } else {
            this.renderSVG();
          }
        }
      } else if (ev.key === 'Escape') {
        this.closeInspector(); pop.classList.remove('ppath-open'); modal.classList.remove('ppath-open');
      }
    });

    this.bindAtGeneHubEvents();
  }

  /* =========================================================================
   * AtGeneAtlas Local Arabidopsis Gene Hub Integration
   * ========================================================================= */
  switchSidebarTab(tabName) {
    this.q('sidebar').classList.remove('ppath-collapsed');
    this.rootEl.querySelectorAll('.ppath-tab-btn').forEach(b => b.classList.toggle('ppath-active', b.dataset.tab === tabName));
    this.rootEl.querySelectorAll('[data-tab-panel]').forEach(p => {
      p.style.display = p.dataset.tabPanel === tabName ? 'flex' : 'none';
    });
    if (tabName === 'dsl') this.q('dslTextarea').value = serializeGraphToDsl(this.graph);
    if (tabName === 'genehub' && !this.atOnline) this.checkAtStatus(true);
  }

  async checkAtStatus(silent = false) {
    const dot = this.q('atStatusDot'), txt = this.q('atStatusText'), startBtn = this.q('btnAtStart');
    if (!dot || !txt) return false;
    try {
      const st = await atFetchJson('/api/stats', {}, 2500);
      this.atOnline = true;
      dot.className = 'ppath-at-dot on';
      txt.textContent = `AtGeneAtlas 已连接 (${(st.total_genes || 0).toLocaleString()} 基因)`;
      if (startBtn) startBtn.style.display = 'none';
      return true;
    } catch (_e) {
      this.atOnline = false;
      dot.className = 'ppath-at-dot off';
      txt.textContent = '本地拟南芥库未启动 (127.0.0.1:8765)';
      if (startBtn) startBtn.style.display = 'inline-flex';
      if (!silent) this.showToast('未检测到本地 AtGeneAtlas 服务，可点击“🚀 启动库”一键拉起');
      return false;
    }
  }

  async launchAtBackend() {
    const btn = this.q('btnAtStart'), txt = this.q('atStatusText');
    if (btn) { btn.disabled = true; btn.textContent = '启动中...'; }
    if (txt) txt.textContent = '正在后台启动 AtGeneAtlas...';
    try {
      const cp = require('child_process');
      const child = cp.spawn('python', ['-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', '8765'], {
        cwd: AT_HUB_DIR,
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.unref();
      for (let i = 0; i < 16; i++) {
        await new Promise(r => setTimeout(r, 600));
        if (await this.checkAtStatus(true)) {
          this.showToast('🚀 AtGeneAtlas 本地拟南芥数据库已启动并连接！');
          if (btn) { btn.disabled = false; btn.textContent = '🚀 启动库'; }
          return;
        }
      }
      this.showToast('启动超时，请手动双击 arabidopsis_gene_hub/start_web.bat');
    } catch (_err) {
      this.showToast('请在本地双击 arabidopsis_gene_hub/start_web.bat 启动服务');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🚀 启动库'; }
    }
  }

  async openGeneInHubTab(node) {
    this.switchSidebarTab('genehub');
    this.q('atModeSeg').querySelector('[data-at-mode="single"]').click();
    const query = node.geneInfo?.tair_id || node.label;
    this.q('atSearchInput').value = query;
    const ok = this.atOnline || await this.checkAtStatus(false);
    if (!ok) return;
    const detail = await this.loadAtGeneDetail(query, node);
    if (detail) {
      node.geneInfo = summarizeGeneInfo(detail);
      this.commitChange();
      this.renderInspector();
      this.renderSVG();
    }
  }

  async runAtSearch(query, autoOpen = false) {
    const dd = this.q('atDropdown');
    if (!query.trim()) { dd.classList.remove('ppath-open'); return; }
    try {
      const data = await atFetchJson(`/api/search?q=${encodeURIComponent(query)}&limit=12`);
      const items = data.results || [];
      if (autoOpen && items.length) {
        const first = items[0];
        if (first.tair_id.toUpperCase() === query.toUpperCase() || first.symbol.toUpperCase() === query.toUpperCase() || items.length === 1) {
          dd.classList.remove('ppath-open');
          this.loadAtGeneDetail(first.tair_id);
          return;
        }
      }
      if (!items.length) {
        dd.innerHTML = '<div class="ppath-at-dd-item" style="color:var(--pp-text-muted);">未找到匹配的拟南芥基因</div>';
        dd.classList.add('ppath-open');
        return;
      }
      dd.innerHTML = items.map(it => `
        <div class="ppath-at-dd-item" data-tid="${escapeHtml(it.tair_id)}">
          <div style="display:flex;justify-content:space-between;gap:6px;">
            <strong>${escapeHtml(it.symbol || it.tair_id)}</strong>
            <code class="ppath-mono" style="color:var(--pp-accent);font-size:10.5px;">${escapeHtml(it.tair_id)}</code>
          </div>
          <div style="color:var(--pp-text-secondary);font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.protein_name_zh || it.protein_name || '')}</div>
        </div>`).join('');
      dd.querySelectorAll('.ppath-at-dd-item[data-tid]').forEach(el => {
        el.onclick = () => { dd.classList.remove('ppath-open'); this.loadAtGeneDetail(el.dataset.tid); };
      });
      dd.classList.add('ppath-open');
    } catch (_e) {
      await this.checkAtStatus(false);
    }
  }

  async loadAtGeneDetail(query, linkedNode = null) {
    const area = this.q('atDetailArea');
    area.innerHTML = '<div style="padding:12px 4px;color:var(--pp-text-muted);font-size:11.5px;">🔍 正在检索基因档案与中文注释...</div>';
    try {
      let detail = null;
      try {
        detail = await atFetchJson(`/api/gene/${encodeURIComponent(query)}`);
      } catch (_directErr) {
        const sr = await atFetchJson(`/api/search?q=${encodeURIComponent(query)}&limit=5`);
        if (sr.results?.length) detail = await atFetchJson(`/api/gene/${encodeURIComponent(sr.results[0].tair_id)}`);
      }
      if (!detail) {
        area.innerHTML = `<div style="padding:10px 4px;color:var(--pp-inhibit);font-size:11.5px;">未在拟南芥库中找到「${escapeHtml(query)}」。</div>`;
        return null;
      }
      this.atCurrentDetail = detail;
      this.atShowAllOrgans = false;
      this.atGoTab = 'bp';
      this.renderAtGeneDetail(detail, linkedNode);
      return detail;
    } catch (_e) {
      await this.checkAtStatus(false);
      area.innerHTML = '<div style="padding:10px 4px;color:var(--pp-inhibit);font-size:11.5px;">连接本地 AtGeneAtlas 失败，请点击上方「🚀 启动库」。</div>';
      return null;
    }
  }

  renderAtGeneDetail(d, linkedNode = null) {
    const area = this.q('atDetailArea');
    const bi = !!this.atBilingual;
    const pname = bi && d.protein_name && d.protein_name !== d.protein_name_zh
      ? `${d.protein_name_zh}<div style="font-size:10.5px;color:var(--pp-text-muted);margin-top:2px;">${d.protein_name}</div>`
      : (d.protein_name_zh || d.protein_name || '-');
    const fnText = bi && d.function_cc && d.function_cc !== d.function_cc_zh
      ? `${d.function_cc_zh}<div style="font-size:10.5px;color:var(--pp-text-muted);margin-top:3px;">${d.function_cc}</div>`
      : (d.function_cc_zh || d.function_cc || '暂无功能描述');

    // Organ expression bars (sorted by TPM)
    const organs = [...(d.organ_profile || [])].sort((a, b) => b.tpm - a.tpm);
    const maxTpm = Math.max(1, ...organs.map(o => o.tpm));
    const shownOrgans = this.atShowAllOrgans ? organs : organs.filter(o => o.tpm > 0).slice(0, 8);
    const organBarsHtml = d.has_organ_data ? shownOrgans.map(o => {
      const pct = Math.max(2, Math.round((o.tpm / maxTpm) * 100));
      return `<div class="ppath-bar-row"><span class="ppath-bar-lbl" title="${escapeHtml(o.zh)} (${escapeHtml(o.en)})">${escapeHtml(o.zh)}</span><div class="ppath-bar-track"><div class="ppath-bar-fill" style="width:${pct}%;background:var(--pp-promote);"></div></div><span class="ppath-bar-val">${o.tpm}</span></div>`;
    }).join('') : '<div style="color:var(--pp-text-muted);font-size:11px;">暂无 18 器官 TPM 数据</div>';

    // Root single-cell bars
    const scList = [...(d.root_sc_profile || [])].sort((a, b) => b.avg_expr - a.avg_expr);
    const maxSc = Math.max(0.1, ...scList.map(c => c.avg_expr));
    const scBarsHtml = d.has_sc_data ? scList.map(c => {
      const pct = Math.max(c.avg_expr > 0 ? 3 : 0, Math.round((c.avg_expr / maxSc) * 100));
      return `<div class="ppath-bar-row"><span class="ppath-bar-lbl" title="${escapeHtml(c.celltype)}">${escapeHtml(c.zh)}</span><div class="ppath-bar-track"><div class="ppath-bar-fill" style="width:${pct}%;background:#2c82a8;"></div></div><span class="ppath-bar-val">${c.pct_expr}%</span></div>`;
    }).join('') : '<div style="color:var(--pp-text-muted);font-size:11px;">暂无根尖单细胞数据</div>';

    // GO terms
    const goList = this.atGoTab === 'mf' ? (d.go_mf || []) : (this.atGoTab === 'cc' ? (d.go_cc || []) : (d.go_bp || []));
    const goHtml = goList.length
      ? goList.slice(0, 10).map(g => `<span class="ppath-at-badge" title="${escapeHtml(g.id)} ${escapeHtml(g.term)}">${escapeHtml(g.term_zh || g.term)}</span>`).join('')
      : '<span style="color:var(--pp-text-muted);font-size:11px;">暂无该分类 GO 注释</span>';

    const displayName = d.symbol || d.tair_id;
    area.innerHTML = `
      <div class="ppath-at-section">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin-bottom:4px;">
          <strong style="font-size:14px;color:var(--pp-accent);font-style:italic;">${escapeHtml(displayName)}</strong>
          <code class="ppath-mono" style="font-size:11px;color:var(--pp-text-secondary);">${escapeHtml(d.tair_id)}</code>
        </div>
        <div style="font-size:11.5px;font-weight:600;margin-bottom:5px;line-height:1.4;">${pname}</div>
        ${d.aliases?.length ? `<div style="font-size:10.5px;color:var(--pp-text-muted);margin-bottom:6px;">别名：${escapeHtml(d.aliases.slice(0, 8).join(', '))}</div>` : ''}
        <div class="ppath-field-row" style="margin-bottom:0;flex-wrap:wrap;">
          <button class="ppath-btn ppath-btn-primary" data-at-act="addNode" style="flex:1;">➕ 加入白板</button>
          <button class="ppath-btn" data-at-act="makeNote" style="flex:1;">📝 建基因笔记</button>
          <button class="ppath-btn ppath-btn-icon" data-at-act="openWeb" title="在浏览器打开完整 AtGeneAtlas 器官热图">🌐</button>
        </div>
      </div>

      <div class="ppath-at-section">
        <div class="ppath-at-sec-title"><span>🧬 功能与亚细胞定位</span>${d.chromosome ? `<span style="font-weight:400;color:var(--pp-text-muted);">${escapeHtml(/^chr/i.test(d.chromosome) ? d.chromosome : 'Chr ' + d.chromosome)}</span>` : ''}</div>
        <div style="line-height:1.5;color:var(--pp-text-secondary);margin-bottom:6px;">${fnText}</div>
        ${d.subcellular_tags?.length ? `<div>${d.subcellular_tags.map(t => `<span class="ppath-at-badge">${escapeHtml(formatSubcellTag(t))}</span>`).join('')}</div>` : ''}
      </div>

      <div class="ppath-at-section">
        <div class="ppath-at-sec-title">
          <span>🌿 器官表达 TPM</span>
          ${d.has_organ_data ? `<button class="ppath-mini-del" data-at-act="toggleOrgans" style="font-size:10.5px !important;color:var(--pp-accent) !important;">${this.atShowAllOrgans ? '收起' : '全部18器官'}</button>` : ''}
        </div>
        ${organBarsHtml}
      </div>

      <div class="ppath-at-section">
        <div class="ppath-at-sec-title"><span>🔬 根尖单细胞 (表达比例 %)</span></div>
        ${scBarsHtml}
      </div>

      <div class="ppath-at-section">
        <div class="ppath-at-sec-title">
          <span>🏷 GO 功能分类</span>
          <div style="display:flex;gap:3px;">
            <button class="ppath-mini-del" data-at-go="bp" style="font-size:10.5px !important;${this.atGoTab === 'bp' ? 'color:var(--pp-accent) !important;font-weight:700;' : ''}">BP</button>
            <button class="ppath-mini-del" data-at-go="mf" style="font-size:10.5px !important;${this.atGoTab === 'mf' ? 'color:var(--pp-accent) !important;font-weight:700;' : ''}">MF</button>
            <button class="ppath-mini-del" data-at-go="cc" style="font-size:10.5px !important;${this.atGoTab === 'cc' ? 'color:var(--pp-accent) !important;font-weight:700;' : ''}">CC</button>
          </div>
        </div>
        <div>${goHtml}</div>
      </div>`;

    area.querySelector('[data-at-act="addNode"]').onclick = () => {
      const targetGid = this.q('addTargetGroup')?.value || null;
      const node = linkedNode || findOrCreateNode(this.graph, displayName, null, `${d.tair_id} · ${d.protein_name_zh || ''}`, targetGid);
      node.geneInfo = summarizeGeneInfo(d);
      if (!node.note) node.note = `${d.tair_id} · ${d.top_organ_zh ? '高表达: ' + d.top_organ_zh : ''}`.trim();
      this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true });
      this.selectItem('node', node.id);
      this.showToast(`已将 ${displayName} (${d.tair_id}) 加入调控白板`);
    };
    area.querySelector('[data-at-act="makeNote"]').onclick = () => {
      const node = linkedNode || this.graph.nodes.find(n => n.label.toLowerCase() === displayName.toLowerCase()) || { label: displayName, type: guessNodeType(displayName), note: '' };
      this.openOrCreateGeneNote(node, d);
    };
    area.querySelector('[data-at-act="openWeb"]').onclick = () => {
      window.open(`${AT_API_BASE}/#${encodeURIComponent(d.tair_id)}`, '_blank');
    };
    const togOrg = area.querySelector('[data-at-act="toggleOrgans"]');
    if (togOrg) togOrg.onclick = () => { this.atShowAllOrgans = !this.atShowAllOrgans; this.renderAtGeneDetail(d, linkedNode); };
    area.querySelectorAll('[data-at-go]').forEach(btn => {
      btn.onclick = () => { this.atGoTab = btn.dataset.atGo; this.renderAtGeneDetail(d, linkedNode); };
    });
  }

  async runAtBatchLookup() {
    const raw = this.q('atBatchInput').value || '';
    const queries = raw.split(/[\s,，;；]+/).map(s => s.trim()).filter(Boolean);
    if (!queries.length) { this.showToast('请输入或读取基因列表'); return; }
    const status = this.q('atBatchStatus'), resBox = this.q('atBatchResults'), applyBtn = this.q('btnAtApplyCanvas');
    status.textContent = `正在批量查询 ${queries.length} 个基因...`;
    resBox.innerHTML = '';
    try {
      const data = await atFetchJson('/api/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ queries })
      }, 15000);
      const items = data.results || [];
      this.atBatchResults = items;
      const found = items.filter(x => x.found).length;
      status.textContent = `完成：匹配 ${found} / ${items.length} 个拟南芥基因`;
      applyBtn.style.display = found > 0 ? 'inline-flex' : 'none';
      resBox.innerHTML = items.map((it, idx) => it.found ? `
        <div class="ppath-at-batch-item">
          <div class="ppath-at-batch-head">
            <span><strong>${escapeHtml(it.symbol || it.input)}</strong> <code class="ppath-mono" style="color:var(--pp-accent);font-size:10px;">${escapeHtml(it.tair_id)}</code></span>
            <span style="display:flex;gap:3px;">
              <button class="ppath-mini-del" data-b-view="${escapeHtml(it.tair_id)}" title="查看详情">🔍</button>
              <button class="ppath-mini-del" data-b-add="${idx}" title="加入白板">➕</button>
            </span>
          </div>
          <div style="color:var(--pp-text-secondary);">${escapeHtml(it.protein_name_zh || it.protein_name || '-')}</div>
          <div style="color:var(--pp-text-muted);font-size:10px;margin-top:2px;">高表达：${escapeHtml(it.top_organ_zh || '-')} ${it.max_tpm ? `(${it.max_tpm} TPM)` : ''} ${it.top_root_celltype ? `· 根尖: ${escapeHtml(it.top_root_celltype)}` : ''}</div>
        </div>` : `
        <div class="ppath-at-batch-item" style="opacity:0.6;">
          <strong>${escapeHtml(it.input)}</strong> <span style="color:var(--pp-text-muted);">— 非拟南芥基因或未收录</span>
        </div>`).join('');
      resBox.querySelectorAll('[data-b-view]').forEach(b => {
        b.onclick = () => {
          this.q('atModeSeg').querySelector('[data-at-mode="single"]').click();
          this.q('atSearchInput').value = b.dataset.bView;
          this.loadAtGeneDetail(b.dataset.bView);
        };
      });
      resBox.querySelectorAll('[data-b-add]').forEach(b => {
        b.onclick = () => {
          const it = items[parseInt(b.dataset.bAdd, 10)];
          const lbl = it.symbol || it.tair_id;
          const targetGid = this.q('addTargetGroup')?.value || null;
          const n = findOrCreateNode(this.graph, lbl, null, `${it.tair_id} · ${it.top_organ_zh || ''}`, targetGid);
          n.geneInfo = summarizeGeneInfo(it);
          this.commitChange(); this.syncSideViews();
          this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true });
          this.showToast(`已将 ${lbl} 加入白板`);
        };
      });
    } catch (_e) {
      await this.checkAtStatus(false);
      status.textContent = '批量查询失败，请先启动本地 AtGeneAtlas 服务。';
    }
  }

  bindAtGeneHubEvents() {
    this.atOnline = false;
    this.atBilingual = false;
    this.atBatchResults = [];

    this.q('btnAtRetry').onclick = () => this.checkAtStatus(false);
    this.q('btnAtStart').onclick = () => this.launchAtBackend();

    this.q('atModeSeg').querySelectorAll('.ppath-seg-btn').forEach(btn => {
      btn.onclick = () => {
        this.q('atModeSeg').querySelectorAll('.ppath-seg-btn').forEach(b => b.classList.toggle('ppath-active', b === btn));
        const mode = btn.dataset.atMode;
        this.q('atSinglePane').style.display = mode === 'single' ? 'block' : 'none';
        this.q('atBatchPane').style.display = mode === 'batch' ? 'block' : 'none';
      };
    });

    this.q('btnAtLang').onclick = () => {
      this.atBilingual = !this.atBilingual;
      this.q('btnAtLang').textContent = this.atBilingual ? '中英双语' : '全中文';
      if (this.atCurrentDetail) this.renderAtGeneDetail(this.atCurrentDetail);
    };

    const sInp = this.q('atSearchInput'), dd = this.q('atDropdown');
    let stimer = null;
    sInp.addEventListener('input', () => {
      clearTimeout(stimer);
      stimer = setTimeout(() => this.runAtSearch(sInp.value, false), 150);
    });
    sInp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.runAtSearch(sInp.value, true); }
      else if (e.key === 'Escape') dd.classList.remove('ppath-open');
    });
    this.q('btnAtSearch').onclick = () => this.runAtSearch(sInp.value, true);
    this.registerDomEvent(document, 'click', ev => {
      if (!ev.target.closest('.ppath-at-search-wrap')) dd.classList.remove('ppath-open');
    });

    this.q('atQuickChips').querySelectorAll('[data-at-gene]').forEach(ch => {
      ch.onclick = () => { sInp.value = ch.textContent; this.loadAtGeneDetail(ch.dataset.atGene); };
    });

    this.q('btnAtFillCanvas').onclick = () => {
      const names = this.graph.nodes
        .filter(n => !['signal', 'hormone', 'phenotype', 'metabolite'].includes(n.type))
        .map(n => n.label);
      this.q('atBatchInput').value = names.join('\n');
      if (names.length) this.showToast(`已填入当前白板中的 ${names.length} 个基因/蛋白因子`);
    };
    this.q('btnAtBatchRun').onclick = () => this.runAtBatchLookup();
    this.q('btnAtApplyCanvas').onclick = () => {
      let updated = 0;
      for (const it of (this.atBatchResults || [])) {
        if (!it.found) continue;
        const matches = this.graph.nodes.filter(n =>
          n.label.toLowerCase() === (it.input || '').toLowerCase() ||
          n.label.toLowerCase() === (it.symbol || '').toLowerCase() ||
          n.label.toLowerCase() === (it.tair_id || '').toLowerCase()
        );
        for (const match of matches) {
          match.geneInfo = summarizeGeneInfo(it);
          updated++;
        }
      }
      if (updated) {
        this.commitChange(); this.renderSVG(); this.renderInspector();
        this.showToast(`✨ 已为画布上 ${updated} 个节点补齐拟南芥基因档案与表达数据！`);
      } else {
        this.showToast('当前白板中未找到与批量结果同名的节点');
      }
    };

    // Initial silent connectivity check
    this.checkAtStatus(true);
  }
}

/* ============================================================================
 * 3. OBSIDIAN PLUGIN ENTRYPOINT
 * ============================================================================ */
class PlantPathPlugin extends Plugin {
  async onload() {
    this.registerView(VIEW_TYPE_PLANT_PATH, leaf => new PlantPathView(leaf, this));
    this.registerExtensions(['ppath'], VIEW_TYPE_PLANT_PATH);

    // Left Ribbon Icon
    this.addRibbonIcon('network', '新建植物调控通路白板 (PlantPath)', () => {
      this.createNewPathwayFile();
    });

    // Command Palette Actions
    this.addCommand({
      id: 'create-new-plant-pathway',
      name: '新建植物调控通路白板 (.ppath)',
      callback: () => this.createNewPathwayFile()
    });

    this.addCommand({
      id: 'create-demo-plant-pathway',
      name: '新建经典示例：光周期开花调控白板 (.ppath)',
      callback: () => this.createNewPathwayFile(null, 'flowering')
    });

    // File Explorer Right-Click Menu on Folders
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        const folderPath = file instanceof TFile ? (file.parent?.path || '') : (file?.path || '');
        menu.addItem(item => {
          item
            .setTitle('🌿 新建植物调控通路白板 (.ppath)')
            .setIcon('network')
            .onClick(() => this.createNewPathwayFile(folderPath));
        });
      })
    );
  }

  async createNewPathwayFile(targetFolder = null, presetKey = null) {
    let folder = targetFolder;
    if (folder === null || folder === undefined) {
      const activeFile = this.app.workspace.getActiveFile();
      folder = activeFile?.parent?.path || '';
    }
    const prefix = folder && folder !== '/' ? folder + '/' : '';
    const today = new Date().toISOString().slice(0, 10);
    const baseName = presetKey && PRESETS[presetKey] ? PRESETS[presetKey].title : `植物调控通路 ${today}`;

    let candidate = normalizePath(`${prefix}${baseName}.ppath`);
    let idx = 2;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = normalizePath(`${prefix}${baseName} (${idx++}).ppath`);
    }

    const initialGraph = presetKey && PRESETS[presetKey]
      ? buildGraphFromDsl(baseName, PRESETS[presetKey].dsl)
      : { version: 1, title: baseName, layoutMode: 'auto', monochrome: false, showEdgeLabels: true, nodes: [], edges: [] };

    const file = await this.app.vault.create(candidate, JSON.stringify(initialGraph, null, 2));
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.openFile(file);
    new Notice(`已创建植物调控通路白板：${file.basename}`);
  }
}

module.exports = PlantPathPlugin;
module.exports.PlantPathView = PlantPathView;
module.exports.PlantPathAPI = { parseDslLine, serializeGraphToDsl, analyzeTopology, computeGraphLayout, buildGraphFromDsl, PRESETS };
