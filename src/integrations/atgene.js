/* ============================================================================
 * src/integrations/atgene.js
 * AtGeneAtlas Arabidopsis Database Client (Cross-Platform: Linux / macOS / Windows)
 * ============================================================================ */

const AT_API_STORAGE_KEY = 'plant_pathway_at_api_base';
let AT_API_BASE = (function () {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = (localStorage.getItem(AT_API_STORAGE_KEY) || '').trim().replace(/\/+$/, '');
      if (saved) return saved;
    }
  } catch (_e) { /* ignore storage restrictions */ }
  return 'http://127.0.0.1:8765';
})();

function getAtApiBase() {
  return AT_API_BASE;
}

function setAtApiBase(url, persistLocal = false) {
  const clean = String(url || '').trim().replace(/\/+$/, '') || 'http://127.0.0.1:8765';
  AT_API_BASE = clean;
  if (persistLocal) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(AT_API_STORAGE_KEY, clean);
    } catch (_e) { /* ignore */ }
  }
  return AT_API_BASE;
}

function detectClientPlatform() {
  try {
    if (typeof process !== 'undefined' && process && process.platform) {
      if (process.platform === 'linux') return 'linux';
      if (process.platform === 'darwin') return 'mac';
      if (process.platform === 'win32') return 'win';
    }
  } catch (_e) { /* browser context */ }
  const ua = (typeof navigator !== 'undefined' && (navigator.platform || navigator.userAgent) || '').toLowerCase();
  if (ua.includes('linux')) return 'linux';
  if (ua.includes('mac')) return 'mac';
  return 'win';
}

function getPlatformStartHint() {
  const pf = detectClientPlatform();
  if (pf === 'linux' || pf === 'mac') {
    return '请在终端运行: bash atgene-atlas/start_web.sh';
  }
  return '请双击运行 atgene-atlas/start_web.bat（Linux 请运行 bash atgene-atlas/start_web.sh）';
}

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
    top_root_celltype: detail.top_root_celltype_zh || detail.top_root_celltype || '',
    top_leaf_celltype: detail.top_leaf_celltype_zh || detail.top_leaf_celltype || '',
    top_flower_celltype: detail.top_flower_celltype_zh || detail.top_flower_celltype || '',
    subcellular_tags: (detail.subcellular_tags || []).map(formatSubcellTag).filter(Boolean),
    uniprot_id: detail.uniprot_id || '',
    function_snippet: (detail.function_cc_zh || detail.function_cc || '').slice(0, 140),
  };
}

function formatRichGeneNote(node, detail, pathwayLink) {
  const spec = NODE_TYPES[node.type] || NODE_TYPES.gene;
  const pwArrayLine = pathwayLink ? `\n  - "${pathwayLink}"` : '';
  if (!detail) {
    return `---
type: ${spec.name}
tags:
  - 植物生物学
  - 调控因子
pathways:${pwArrayLine || ' []'}
---

# ${node.label}

- **类别**：${spec.name}
- **所属通路白板**：${pathwayLink || '-'}
- **修饰/定位**：${[...(node.ptms || []).map(p => PTM_SPECS[p]?.name || p), node.subcell ? SUBCELL_LANE_MAP[node.subcell]?.name : ''].filter(Boolean).join(' · ') || '-'}
- **备注**：${node.note || '（待补充）'}

## 上游调控因子

- 

## 下游靶标与生物学功能

- 

## 相关文献摘录

- 
`;
  }

  const fmtScTable = (profile) => (profile || [])
    .filter(x => x.pct_expr > 0 || x.avg_expr > 0)
    .sort((a, b) => b.avg_expr - a.avg_expr)
    .map(x => `| ${x.zh} (${x.celltype}) | ${x.avg_expr} | ${x.pct_expr}% |`)
    .join('\n');

  const organRows = (detail.organ_profile || [])
    .filter(x => x.tpm > 0)
    .sort((a, b) => b.tpm - a.tpm)
    .slice(0, 12)
    .map(x => `| ${x.zh} (${x.en}) | ${x.tpm} |`)
    .join('\n');

  const rootRows = fmtScTable(detail.root_sc_profile);
  const leafRows = fmtScTable(detail.leaf_sc_profile);
  const flowerRows = fmtScTable(detail.flower_sc_profile);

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
top_root_sc: "${detail.top_root_celltype_zh || detail.top_root_celltype || ''}"
top_leaf_sc: "${detail.top_leaf_celltype_zh || detail.top_leaf_celltype || ''}"
top_flower_sc: "${detail.top_flower_celltype_zh || detail.top_flower_celltype || ''}"
subcellular: [${(detail.subcellular_tags || []).map(t => `"${formatSubcellTag(t)}"`).filter(Boolean).join(', ')}]
pathways:${pwArrayLine || ' []'}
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

## 2. 18 器官转录组表达（E-MTAB-7978 TPM）

${organRows ? `| 器官组织 | TPM |\n|---|---|\n${organRows}` : '暂无组织表达数据'}

## 3. 统一单细胞表达图谱（scPlantDB 根 · 叶 · 花）

### 🌱 根尖单细胞（SRP285040）
${rootRows ? `| 细胞类型 | 平均表达量 | 表达比例 |\n|---|---|---|\n${rootRows}` : '未检出'}

### 🍃 成熟莲座叶单细胞（DRP009643）
${leafRows ? `| 细胞类型 | 平均表达量 | 表达比例 |\n|---|---|---|\n${leafRows}` : '未检出'}

### 🌸 花序发育单细胞（SRP320285）
${flowerRows ? `| 细胞类型 | 平均表达量 | 表达比例 |\n|---|---|---|\n${flowerRows}` : '未检出'}

## 4. GO 功能分类

**生物学过程 (BP)**
${goBp || '- 暂无'}

**分子功能 (MF)**
${goMf || '- 暂无'}

## 5. 外部权威数据库

- [TAIR](${links.tair || ''}) · [ePlant](${links.eplant || ''}) · [Ensembl Plants](${links.ensembl || ''})${links.uniprot ? ` · [UniProt](${links.uniprot})` : ''} · [本地 AtGeneAtlas](${getAtApiBase()}/#${detail.tair_id})

## 6. 文献阅读记录

- 
`;
}
