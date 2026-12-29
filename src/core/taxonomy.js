/* ============================================================================
 * src/core/taxonomy.js
 * Plant Biology Taxonomy, PTM Modifications, Subcellular Compartments & Presets
 * ============================================================================ */

const SVG_NS = 'http://www.w3.org/2000/svg';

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
const TYPE_ALIAS = TYPE_ALIASES;

// Post-Translational Modification (PTM) & State Badges
const PTM_SPECS = {
  P:    { key: 'P',    short: 'P',   name: '磷酸化 (+P)',     fill: '#ea580c', text: '#ffffff' },
  Ub:   { key: 'Ub',   short: 'Ub',  name: '泛素化 (+Ub)',    fill: '#7c3aed', text: '#ffffff' },
  Me:   { key: 'Me',   short: 'Me',  name: '甲基化 (+Me)',    fill: '#0d9488', text: '#ffffff' },
  Ac:   { key: 'Ac',   short: 'Ac',  name: '乙酰化 (+Ac)',    fill: '#2563eb', text: '#ffffff' },
  SUMO: { key: 'SUMO', short: 'Su',  name: 'SUMO化 (+SUMO)', fill: '#db2777', text: '#ffffff' },
  deg:  { key: 'deg',  short: '⊗',   name: '蛋白降解 (⊗)',    fill: '#dc2626', text: '#ffffff' },
};

// Subcellular Compartment Swimlanes (top -> bottom biological signaling order)
const SUBCELL_LANES = [
  { key: 'extracellular', order: 0, name: '胞外 / 环境刺激 / 细胞壁', short: '胞外/壁', fill: 'rgba(224,242,254,0.34)', stroke: '#38bdf8', darkFill: 'rgba(14,116,144,0.14)', darkStroke: '#38bdf8' },
  { key: 'membrane',      order: 1, name: '质膜 (Plasma Membrane)', short: '质膜',   fill: 'rgba(254,243,199,0.42)', stroke: '#d97706', darkFill: 'rgba(180,83,9,0.16)',  darkStroke: '#fbbf24' },
  { key: 'cytoplasm',     order: 2, name: '细胞质 (Cytoplasm)',      short: '细胞质', fill: 'rgba(241,245,249,0.45)', stroke: '#64748b', darkFill: 'rgba(51,65,85,0.18)',   darkStroke: '#94a3b8' },
  { key: 'organelle',     order: 3, name: '叶绿体 / 线粒体 / 液泡',   short: '细胞器', fill: 'rgba(220,252,231,0.38)', stroke: '#16a34a', darkFill: 'rgba(21,128,61,0.15)',  darkStroke: '#4ade80' },
  { key: 'nucleus',       order: 4, name: '细胞核 (Nucleus)',        short: '细胞核', fill: 'rgba(237,233,254,0.44)', stroke: '#7c3aed', darkFill: 'rgba(109,40,217,0.16)', darkStroke: '#a78bfa' },
  { key: 'output',        order: 5, name: '生理表型 / 发育输出',      short: '表型',   fill: 'rgba(241,246,228,0.42)', stroke: '#5d8225', darkFill: 'rgba(63,98,18,0.16)',   darkStroke: '#a3e635' },
];
const SUBCELL_LANE_MAP = Object.fromEntries(SUBCELL_LANES.map(l => [l.key, l]));
const SUBCELL_ALIASES = {
  '胞外': 'extracellular', '细胞壁': 'extracellular', '环境': 'extracellular', 'extracellular': 'extracellular', 'wall': 'extracellular',
  '质膜': 'membrane', '细胞膜': 'membrane', '膜': 'membrane', 'membrane': 'membrane', 'pm': 'membrane',
  '细胞质': 'cytoplasm', '胞质': 'cytoplasm', '内质网': 'cytoplasm', '高尔基体': 'cytoplasm', 'cytoplasm': 'cytoplasm', 'cytosol': 'cytoplasm',
  '叶绿体': 'organelle', '线粒体': 'organelle', '液泡': 'organelle', '过氧化物酶体': 'organelle', '细胞器': 'organelle', 'chloroplast': 'organelle', 'organelle': 'organelle',
  '细胞核': 'nucleus', '核': 'nucleus', '染色质': 'nucleus', 'nucleus': 'nucleus',
  '表型': 'output', 'output': 'output',
};

// Edge Biochemical Mechanism & Literature Evidence Tiers
const EDGE_MECHANISMS = {
  '':                { name: '常规调控',       badge: '' },
  'translocation':   { name: '入核 / 跨膜转位', badge: '⇢转位' },
  'phosphorylation': { name: '磷酸化修饰',     badge: '+P' },
  'dephospho':       { name: '去磷酸化',       badge: '-P' },
  'ubiquitination':  { name: '泛素化 / 降解',  badge: '+Ub' },
  'transcription':   { name: '直接转录结合',   badge: 'ChIP' },
};

const EVIDENCE_TIERS = {
  '':              { name: '未分级',           color: '#64748b' },
  'biochemical':   { name: '生化直连 (Y2H/ChIP/Co-IP)', color: '#15803d' },
  'genetic':       { name: '遗传上位性 / 突变体',       color: '#2563eb' },
  'omics':         { name: '转录组 / 组学关联',         color: '#d97706' },
  'putative':      { name: '推测 / 综述假说',           color: '#9333ea' },
};

const LAYOUT_META = {
  auto:              { name: '智能自动排版',           short: '智能自动',   desc: '根据因子数量、信号级联深度、核心枢纽度与反馈环路占比，动态选择最优排版。' },
  subcellular_lanes: { name: '🧬 亚细胞区室泳道分层',   short: '亚细胞分层', desc: '结合 AtGeneAtlas 亚细胞定位，按「胞外→质膜→细胞质→叶绿体/线粒体→细胞核→表型」生成顶刊 Working Model。' },
  focus_centric:     { name: '🎯 中心聚焦排版',        short: '中心聚焦',   desc: '以重点标注的因子为中心智能排布：等级越高越居全局中心，多个重点因子各自形成局部星团中心。' },
  hierarchical_tb:   { name: '垂直层级通路 (TB)',       short: '垂直层级',   desc: '经典植物信号通路排版（环境→激素→蛋白/TF→基因→表型），自上而下清晰呈现因果链。' },
  hierarchical_lr:   { name: '横向通路流 (LR)',         short: '横向流程',   desc: '适合多级长链信号级联，自左向右充分利用宽屏空间，避免画面过于细长。' },
  radial:            { name: '核心枢纽放射排版',        short: '枢纽放射',   desc: '适合围绕核心转录因子或激素展开的多靶基因网络，突出中心枢纽且无重叠。' },
  circular:          { name: '环形反馈排版',            short: '环形反馈',   desc: '适合生物钟振荡器、相互抑制开关等强反馈回路，对称呈现双向拮抗关系。' },
  force:             { name: '力导向网状排版',          short: '力导向网状', desc: '适合复杂多激素交叉互作网络，平衡连线长度、减少交叉并保留生物学流向感。' },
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

const PRESETS = {
  br_subcellular: {
    title: '油菜素内酯 BR 跨膜-入核信号转导 (亚细胞泳道 + 修饰示例)',
    layoutMode: 'subcellular_lanes',
    dsl: `BR[激素]{@胞外} -> BRI1[蛋白]{+P,@质膜} : 胞外结合激活自磷酸化 @文献[Wang 2001|biochemical]
BRI1[蛋白]{+P,@质膜} -> BAK1[蛋白]{+P,@质膜} : 受体共激酶异源二聚化 @文献[Li 2002|biochemical]
BAK1[蛋白]{+P,@质膜} -> BSK1[蛋白]{+P,@质膜} : 质膜激酶接力
BSK1[蛋白]{+P,@质膜} -> BSU1[蛋白]{@细胞质} : 激活磷酸酶
BSU1[蛋白]{@细胞质} -| BIN2[蛋白]{+Ub,⊗,@细胞质} : 去磷酸化失活并促降解 @文献[Kim 2009|biochemical]
BIN2[蛋白]{@细胞质} -| BZR1[TF]{+P,@细胞核} : 磷酸化阻滞入核 @文献[He 2002|biochemical]
PP2A[蛋白]{@细胞质} -> BZR1[TF]{@细胞核} : 去磷酸化促入核转位 @文献[Tang 2011|biochemical]
BZR1[TF]{@细胞核} -> PRE1[基因]{@细胞核} -> 细胞伸长与生长[表型]{@表型}
BZR1[TF]{@细胞核} -| CPD[基因]{@细胞核} : 负反馈抑制BR合成

@复合体 BRI1–BAK1 受体复合体 : BRI1 + BAK1`
  },
  flowering: {
    title: '拟南芥光周期与春化开花调控',
    dsl: `长日照[环境] -> GI[蛋白] -> CO[TF] -> FT[基因] -> 开花[表型]
春化低温[环境] -.| FLC[基因]{+Me} : 表观沉默 H3K27me3 @文献[Bastow 2004|biochemical]
FLC[基因] -| FT[基因] : 直接结合内含子 @文献[Helliwell 2006|biochemical]
FLC[基因] -| SOC1[TF]
FT[基因] -> SOC1[TF] -> 开花[表型]
DELLA[蛋白] -| CO[TF] : 蛋白互作抑制活性 @文献[Xu 2016|biochemical]
SVP[TF] -?- FLC[基因] : 复合体协同待验证`
  },
  abi5_hub: {
    title: 'ABA 核心转录因子 ABI5 抗旱枢纽',
    dsl: `ABA[激素] -.> SnRK2[蛋白]{+P} -> ABI5[TF]{+P} : 磷酸化激活
AFP1[蛋白] -| ABI5[TF]{+Ub} : 泛素化降解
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
    dsl: `干旱胁迫[环境] -> ABA[激素] -> PYR/PYL[蛋白] -| PP2C[蛋白] -| SnRK2[蛋白]{+P} -> SLAC1[蛋白]{+P} -> 气孔关闭[表型]`
  },
  crosstalk: {
    title: '茎尖分生组织与多激素交叉调控网',
    dsl: `WUS[TF] |-> CLV3[蛋白] : WUS激活CLV3，CLV3经受体抑制WUS
CLV3[蛋白] -> CLV1[蛋白] -| WUS[TF]
CK[激素] -> ARR1[TF] -> WUS[TF]
WUS[TF] -| ARR7[蛋白] -| CK[激素]
Auxin[激素] -> MP/ARF5[TF] -| ARR7[蛋白]
MP/ARF5[TF] -> PIN1[蛋白] <-> Auxin[激素] : 极性运输正反馈
GA[激素] -| DELLA[蛋白]{+Ub,⊗} -| STM[TF]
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
春化低温[环境] -.| FLC[基因]{+Me} : 组蛋白甲基化
SVP[TF] -?- FLC[基因] : 复合体协同待验证

@区块 赤霉素 GA 模块 [amber] : 蛋白降解解除抑制
GA[激素] -> GID1[蛋白] -| DELLA[蛋白]{+Ub,⊗}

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

let uidSeq = 1;
const uid = (p = 'id') => `${p}_${Date.now().toString(36)}_${(uidSeq++).toString(36)}`;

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

function guessNodeType(label) {
  const s = label.trim(), u = s.toUpperCase();
  if (/^(ABA|IAA|GA|GA3|JA|JA-ILE|SA|ET|ETHYLENE|BR|CK|CYTOKININ|AUXIN|SL|STRIGOLACTONE|生长素|脱落酸|赤霉素|茉莉酸|水杨酸|乙烯|油菜素内酯|细胞分裂素|独脚金内酯)$/.test(u)) return 'hormone';
  if (/^(ROS|H2O2|CA2\+|NO|CGMP|ATP|NADPH|SUCROSE|GLUCOSE|活性氧|钙离子|蔗糖|一氧化氮)$/.test(u)) return 'metabolite';
  if (/^(MIR\d+|MIRNA|LNCRNA|TAS\d+|SI-?RNA)/i.test(s)) return 'ncrna';
  if (/(干旱|高盐|低温|高温|冷害|热激|光照|蓝光|红光|远红光|紫外|光周期|短日照|长日照|春化|病原|虫害|缺氮|缺磷|胁迫|逆境|LIGHT|DROUGHT|SALT|COLD|HEAT|SHADE|UV-B)/i.test(s)) return 'signal';
  if (/(开花|萌发|休眠|衰老|气孔|抗旱|抗寒|抗盐|抗病|根发育|侧根|下胚轴|伸长|分蘖|叶绿素|光合|结实|发育|生长|木质素|花青素|维持|FLOWERING|STOMATAL|GERMINATION|SENESCENCE|GROWTH|RESISTANCE)/i.test(s)) return 'phenotype';
  if (/^(HY5|PIF\d*|ABI[345]|MYB\d*|WRKY\d*|NAC\d*|bHLH\d*|bZIP\d*|ARF\d*|MP\/ARF5|ERF\d*|DREB\d*|CBF\d*|ICE\d*|CO|SOC1|FLC|SVP|CCA1|LHY|CCA1\/LHY|TOC1|PRR\d*|ELF\d*|LUX|WUS|STM|BZR1|BES1|EIN3|MYC\d*|JAZ\d*|SPL\d*|TCP\d*|AP\d+|AG|SEP\d*|LFY|ARR\d+)$/i.test(s)) return 'tf';
  if (/^(COP1|SPA\d*|DELLA|GAI|RGA|PYR\d*|PYL\d*|PYR\/PYL|PP2C|PP2A|ABI[12]|SnRK2|OST1|MPK\d*|MAPK|TIR1|COI1|GID1|BRI1|BAK1|BSK\d*|BSU\d*|BIN2|FLS2|CLV\d*|CRN|SLAC1|PIN\d*|CRY\d*|PHY[A-E]|UVR8|GI|EC|E3|AFP\d*)/i.test(s)) return 'protein';
  return 'gene';
}

function inferNodeSubcellLane(node) {
  if (node.subcell && SUBCELL_LANE_MAP[node.subcell]) return node.subcell;
  // Use AtGeneAtlas subcellular_tags if annotated!
  const tags = node.geneInfo?.subcellular_tags || [];
  if (tags.length) {
    const joined = tags.map(t => typeof t === 'string' ? t : (t.zh || t.en || '')).join(' ').toLowerCase();
    if (/质膜|plasma membrane|cell membrane/.test(joined)) return 'membrane';
    if (/胞外|细胞壁|extracellular|secreted|cell wall|apoplast/.test(joined)) return 'extracellular';
    if (/叶绿体|线粒体|液泡|过氧化物|chloroplast|plastid|mitochondri|vacuol|peroxisom/.test(joined)) return 'organelle';
    if (/细胞核|nucleus|nuclear|chromatin/.test(joined)) return 'nucleus';
    if (/细胞质|内质网|高尔基|cytoplasm|cytosol|endoplasmic|golgi/.test(joined)) return 'cytoplasm';
  }
  // Smart biological heuristics by factor name & type
  const lbl = (node.label || '').toUpperCase();
  if (node.type === 'signal') return 'extracellular';
  if (node.type === 'phenotype') return 'output';
  if (/^(BRI1|BAK1|FLS2|EFR|CERK1|CLV1|CLV2|CRN|ERECTA|TMK\d*|FER|PIN\d*|AUX1|LAX\d*|SLAC1|KAT1|AHA\d*|RBOHD|BSK\d*|CBL\d*)$/.test(lbl)) return 'membrane';
  if (/^(CLV3|EPF\d*|RALF\d*|CEP\d*|PSK)$/.test(lbl)) return 'extracellular';
  if (/^(RBCS\w*|CAB\d*|LHCB\w*|GUN\d*|PORA)$/.test(lbl)) return 'organelle';
  if (node.type === 'tf' || node.type === 'gene' || node.type === 'ncrna') return 'nucleus';
  if (node.type === 'hormone' || node.type === 'metabolite') return 'cytoplasm';
  return 'cytoplasm';
}

function estimateTextWidth(str) {
  let w = 0;
  for (const ch of String(str || '')) w += ch.charCodeAt(0) > 255 ? 13.6 : (/[A-Z0-9]/.test(ch) ? 8.6 : 7.3);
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
  const ptmExtra = Array.isArray(node.ptms) && node.ptms.length ? Math.min(20, node.ptms.length * 6) : 0;
  const w = Math.max(92, Math.min(216, Math.round(textW + padX + ptmExtra)));
  const h = shape === 'diamond' ? Math.max(48, Math.min(68, Math.round(w * 0.44))) : (shape === 'ellipse' ? 46 : 42);
  return { w, h };
}

function escapeHtml(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function escapeXml(s) { return escapeHtml(s).replace(/'/g, '&apos;'); }
function safeFilename(s) { return String(s || '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'plant_pathway'; }
