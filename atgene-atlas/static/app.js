// AtGeneAtlas Frontend Application

const FEATURED_GENES = [
  { id: "AT2G36100", sym: "CASP1", role: "内皮层凯氏带膜结构域蛋白 (Endodermis)" },
  { id: "AT5G42180", sym: "PER64", role: "内皮层凯氏带木质化过氧化物酶" },
  { id: "AT1G32450", sym: "NPF7.3", role: "中柱鞘硝酸盐/钾离子转运蛋白 (NRT1.5)" },
  { id: "AT5G22410", sym: "PER60", role: "根毛特异过氧化物酶 (RHS18)" },
  { id: "AT1G33280", sym: "BRN1", role: "根冠发育关键 NAC 转录因子" },
  { id: "AT3G54220", sym: "SCR", role: "皮层/内皮层不对称分裂调控因子" },
  { id: "AT3G11260", sym: "WOX5", role: "根尖静止中心 (QC) 干细胞维持因子" },
  { id: "AT1G65480", sym: "FT", role: "成花素，韧皮部合成并移动至茎尖诱导开花" },
];

const state = {
  dropdownItems: [],
  activeIdx: -1,
  currentGene: null,
  organFilter: "all",
  goTab: "bp",
  batchResults: [],
  bilingual: false, // false = 全中文注释，true = 中英双语对照
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), 2200);
}

// Color interpolation for expression heatmaps (0..1)
function heatColor(ratio, palette = "green") {
  const r = Math.max(0, Math.min(1, ratio));
  if (r <= 0.001) return "#eef3f0";
  if (palette === "blue") {
    const stops = [[232, 244, 252], [56, 189, 248], [3, 105, 161], [12, 74, 110]];
    return interpRGB(stops, Math.pow(r, 0.55));
  }
  if (palette === "rose") {
    const stops = [[253, 242, 248], [244, 114, 182], [190, 24, 93], [112, 26, 117]];
    return interpRGB(stops, Math.pow(r, 0.55));
  }
  const stops = [[226, 245, 234], [74, 222, 128], [21, 128, 61], [6, 78, 59]];
  return interpRGB(stops, Math.pow(r, 0.55));
}

function interpRGB(stops, t) {
  const scaled = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(scaled));
  const f = scaled - i;
  const c0 = stops[i];
  const c1 = stops[i + 1];
  const R = Math.round(c0[0] + (c1[0] - c0[0]) * f);
  const G = Math.round(c0[1] + (c1[1] - c0[1]) * f);
  const B = Math.round(c0[2] + (c1[2] - c0[2]) * f);
  return `rgb(${R},${G},${B})`;
}

// Initialize stats & featured cards
async function init() {
  try {
    const resp = await fetch("/api/stats");
    const st = await resp.json();
    $("#statTotal").textContent = st.total_genes.toLocaleString();
    $("#statOrgan").textContent = st.organ_genes.toLocaleString();
    $("#statSc").textContent = st.sc_genes.toLocaleString();
  } catch (e) {
    console.error(e);
  }

  const grid = $("#featuredGrid");
  grid.innerHTML = FEATURED_GENES.map(
    (g) => `
    <div class="fg-card" data-gene="${g.id}">
      <div class="fg-head">
        <span class="fg-sym">${esc(g.sym)}</span>
        <span class="fg-id">${esc(g.id)}</span>
      </div>
      <div class="fg-role">${esc(g.role)}</div>
    </div>`
  ).join("");

  grid.addEventListener("click", (e) => {
    const card = e.target.closest(".fg-card");
    if (card) loadGene(card.dataset.gene);
  });

  // Check URL hash (#AT2G36100) and listen for hashchange
  const hashGene = location.hash.replace("#", "").trim();
  if (hashGene) {
    loadGene(hashGene);
  }
  window.addEventListener("hashchange", () => {
    const hg = location.hash.replace("#", "").trim();
    if (hg && (!state.currentGene || state.currentGene.tair_id !== hg.toUpperCase())) {
      loadGene(hg);
    }
  });
}

// Mode switching
$$(".nav-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    $$(".nav-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const mode = btn.dataset.mode;
    if (mode === "single") {
      $("#singleMode").style.display = "block";
      $("#batchMode").classList.remove("active");
    } else {
      $("#singleMode").style.display = "none";
      $("#batchMode").classList.add("active");
    }
  });
});

$("#brandHome").addEventListener("click", () => {
  $$(".nav-tab")[0].click();
  $("#detailView").classList.remove("active");
  $("#welcomeView").style.display = "block";
  $("#searchHero").classList.remove("compact");
  location.hash = "";
});

// Language toggle (全中文 / 中英双语)
$("#langToggle").addEventListener("click", () => {
  state.bilingual = !state.bilingual;
  $("#langToggle").textContent = state.bilingual ? "🌐 注释：中英双语" : "🌐 注释：全中文";
  if (state.currentGene) {
    renderIdentity(state.currentGene);
    renderAnnotation(state.currentGene);
    renderOrganExpression(state.currentGene);
    renderSubcellular(state.currentGene);
  }
  if (state.batchResults.length) {
    renderBatchTable(state.batchResults);
  }
});

// Quick example chips
$$(".chip").forEach((c) => {
  c.addEventListener("click", () => {
    loadGene(c.dataset.gene);
  });
});

// Search & Autocomplete
let searchTimer = null;
const searchInput = $("#searchInput");
const dropdown = $("#searchDropdown");
const clearBtn = $("#clearBtn");

searchInput.addEventListener("input", () => {
  const val = searchInput.value.trim();
  clearBtn.classList.toggle("visible", val.length > 0);
  clearTimeout(searchTimer);
  if (!val) {
    closeDropdown();
    return;
  }
  searchTimer = setTimeout(() => runSearch(val), 120);
});

searchInput.addEventListener("keydown", (e) => {
  if (!dropdown.classList.contains("open")) {
    if (e.key === "Enter" && searchInput.value.trim()) {
      runSearch(searchInput.value.trim(), true);
    }
    return;
  }
  if (e.key === "ArrowDown") {
    e.preventDefault();
    state.activeIdx = Math.min(state.dropdownItems.length - 1, state.activeIdx + 1);
    highlightDropdown();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    state.activeIdx = Math.max(0, state.activeIdx - 1);
    highlightDropdown();
  } else if (e.key === "Enter") {
    e.preventDefault();
    const pick = state.dropdownItems[state.activeIdx >= 0 ? state.activeIdx : 0];
    if (pick) {
      loadGene(pick.tair_id);
      closeDropdown();
    }
  } else if (e.key === "Escape") {
    closeDropdown();
  }
});

clearBtn.addEventListener("click", () => {
  searchInput.value = "";
  clearBtn.classList.remove("visible");
  closeDropdown();
  searchInput.focus();
});

$("#searchBtn").addEventListener("click", () => {
  const val = searchInput.value.trim();
  if (val) runSearch(val, true);
});

document.addEventListener("click", (e) => {
  if (!e.target.closest(".search-box-wrap")) {
    closeDropdown();
  }
});

async function runSearch(query, autoOpenExact = false) {
  try {
    const resp = await fetch(`/api/search?q=${encodeURIComponent(query)}&limit=15`);
    const data = await resp.json();
    state.dropdownItems = data.results || [];
    state.activeIdx = -1;

    if (autoOpenExact && state.dropdownItems.length > 0) {
      const first = state.dropdownItems[0];
      if (
        first.tair_id.toUpperCase() === query.toUpperCase() ||
        first.symbol.toUpperCase() === query.toUpperCase() ||
        state.dropdownItems.length === 1
      ) {
        loadGene(first.tair_id);
        closeDropdown();
        return;
      }
    }

    renderDropdown();
  } catch (e) {
    console.error(e);
  }
}

function renderDropdown() {
  if (!state.dropdownItems.length) {
    dropdown.innerHTML = `<div class="dd-item"><span class="dd-desc">未找到匹配的拟南芥基因，请尝试输入 AT 编号或英文基因名</span></div>`;
    dropdown.classList.add("open");
    return;
  }
  dropdown.innerHTML = state.dropdownItems
    .map(
      (g, i) => `
    <div class="dd-item ${i === state.activeIdx ? "active" : ""}" data-idx="${i}">
      <div class="dd-left">
        <div class="dd-top">
          <span class="tair-badge">${esc(g.tair_id)}</span>
          ${g.symbol ? `<span class="symbol-text">${esc(g.symbol)}</span>` : ""}
          ${g.reviewed ? `<span style="font-size:11px;color:#b45309;">★ Swiss-Prot</span>` : ""}
        </div>
        <div class="dd-desc">${esc(g.protein_name_zh || g.protein_name || g.function_snippet || "暂无蛋白名称描述")}</div>
      </div>
      <div class="dd-right">
        ${g.top_organ_zh ? `<span class="mini-tag organ">高表达: ${esc(g.top_organ_zh)}</span>` : ""}
        ${g.top_root_celltype_zh || g.top_root_celltype ? `<span class="mini-tag sc">根: ${esc(g.top_root_celltype_zh || g.top_root_celltype)}</span>` : ""}
        ${g.top_leaf_celltype_zh || g.top_leaf_celltype ? `<span class="mini-tag sc">叶: ${esc(g.top_leaf_celltype_zh || g.top_leaf_celltype)}</span>` : ""}
        ${g.top_flower_celltype_zh || g.top_flower_celltype ? `<span class="mini-tag sc">花: ${esc(g.top_flower_celltype_zh || g.top_flower_celltype)}</span>` : ""}
      </div>
    </div>`
    )
    .join("");
  dropdown.classList.add("open");

  dropdown.querySelectorAll(".dd-item[data-idx]").forEach((el) => {
    el.addEventListener("click", () => {
      const item = state.dropdownItems[Number(el.dataset.idx)];
      if (item) {
        loadGene(item.tair_id);
        closeDropdown();
      }
    });
  });
}

function highlightDropdown() {
  dropdown.querySelectorAll(".dd-item").forEach((el, idx) => {
    el.classList.toggle("active", idx === state.activeIdx);
    if (idx === state.activeIdx) el.scrollIntoView({ block: "nearest" });
  });
}

function closeDropdown() {
  dropdown.classList.remove("open");
}

// Load Gene Detail
async function loadGene(geneId) {
  closeDropdown();
  $$(".nav-tab")[0].click();
  $("#welcomeView").style.display = "none";
  $("#searchHero").classList.add("compact");
  $("#detailView").classList.add("active");
  $("#identityCard").innerHTML = `<p class="empty-hint">正在加载并翻译 ${esc(geneId)} 的中文注释与多维表达数据...</p>`;
  $("#annotationCard").innerHTML = "";
  $("#organCard").innerHTML = "";
  $("#rootScCard").innerHTML = "";
  $("#subcellCard").innerHTML = "";

  try {
    const resp = await fetch(`/api/gene/${encodeURIComponent(geneId)}`);
    if (!resp.ok) {
      $("#identityCard").innerHTML = `<p class="empty-hint">未找到基因 <strong>${esc(geneId)}</strong>，请检查 TAIR 编号或基因简称。</p>`;
      return;
    }
    const g = await resp.json();
    state.currentGene = g;
    state.organFilter = "all";
    state.goTab = "bp";
    searchInput.value = g.symbol ? `${g.tair_id} (${g.symbol})` : g.tair_id;
    clearBtn.classList.add("visible");
    location.hash = g.tair_id;

    renderIdentity(g);
    renderAnnotation(g);
    renderOrganExpression(g);
    renderRootScExpression(g);
    renderSubcellular(g);
  } catch (e) {
    console.error(e);
    $("#identityCard").innerHTML = `<p class="empty-hint">加载失败，请确认本地后端服务正在运行。</p>`;
  }
}

function renderIdentity(g) {
  const ens = g.ensembl;
  const coordStr =
    ens && ens.start && ens.end
      ? `Chr${ens.chr}: ${ens.start.toLocaleString()} - ${ens.end.toLocaleString()} (${ens.strand === 1 ? "+" : "-"})`
      : g.chromosome || "--";

  const aliasesHtml =
    g.aliases && g.aliases.length
      ? `<div class="alias-row"><span>别名 / 同义词：</span>${g.aliases
          .slice(0, 12)
          .map((a) => `<span class="alias-chip">${esc(a)}</span>`)
          .join("")}</div>`
      : "";

  const pnameZh = g.protein_name_zh || g.protein_name || (ens && ens.description) || "拟南芥基因位点";
  const pnameEn = g.protein_name && g.protein_name !== pnameZh ? g.protein_name : "";

  const links = g.links || {};
  $("#identityCard").innerHTML = `
    <div class="gene-header-top">
      <div>
        <div class="gene-id-row">
          <span class="gene-symbol-big">${esc(g.symbol || g.tair_id)}</span>
          <span class="gene-tair-big" id="copyTairBtn" title="点击复制 TAIR 编号">${esc(g.tair_id)} 📋</span>
          ${
            g.reviewed
              ? `<span class="badge-reviewed">★ UniProt Swiss-Prot 已审校</span>`
              : `<span class="badge-unreviewed">UniProt / Araport11 记录</span>`
          }
        </div>
        <div class="protein-fullname">
          ${esc(pnameZh)}
          ${state.bilingual && pnameEn ? `<span class="en-sub">${esc(pnameEn)}</span>` : ""}
        </div>
        ${aliasesHtml}
      </div>
    </div>

    <div class="meta-strip">
      <div class="meta-item">
        <span class="meta-label">基因组位置 (TAIR10)</span>
        <span class="meta-val">${esc(coordStr)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">基因类型</span>
        <span class="meta-val">${esc((ens && ens.biotype) || (g.length > 0 ? "protein_coding" : "--"))}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">蛋白长度</span>
        <span class="meta-val">${g.length ? g.length + " aa" : "--"}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">UniProt ID</span>
        <span class="meta-val">${esc(g.uniprot_id || "--")}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">最高表达器官</span>
        <span class="meta-val">${g.top_organ_zh ? `${esc(g.top_organ_zh)} (${g.max_tpm} TPM)` : "--"}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">根尖单细胞富集</span>
        <span class="meta-val">${esc(g.top_root_celltype_zh || g.top_root_celltype || "未检出")}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">叶片单细胞富集</span>
        <span class="meta-val">${esc(g.top_leaf_celltype_zh || g.top_leaf_celltype || "未检出")}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">花序单细胞富集</span>
        <span class="meta-val">${esc(g.top_flower_celltype_zh || g.top_flower_celltype || "未检出")}</span>
      </div>
    </div>

    <div class="ext-links">
      <a class="ext-btn" href="${links.tair}" target="_blank" rel="noopener">TAIR 官网 ↗</a>
      <a class="ext-btn" href="${links.eplant}" target="_blank" rel="noopener">BAR ePlant ↗</a>
      <a class="ext-btn" href="${links.scplantdb}" target="_blank" rel="noopener">南大 scPlantDB ↗</a>
      <a class="ext-btn" href="${links.ensembl}" target="_blank" rel="noopener">Ensembl Plants ↗</a>
      ${links.uniprot ? `<a class="ext-btn" href="${links.uniprot}" target="_blank" rel="noopener">UniProtKB ↗</a>` : ""}
      <a class="ext-btn" href="${links.ncbi}" target="_blank" rel="noopener">NCBI Gene ↗</a>
    </div>
  `;

  $("#copyTairBtn").addEventListener("click", () => {
    navigator.clipboard?.writeText(g.tair_id);
    showToast(`已复制 ${g.tair_id}`);
  });
}

function renderAnnotation(g) {
  const cleanFuncZh = (g.function_cc_zh || g.function_cc || "").replace(/\.{2,}/g, "。");
  const cleanFuncEn = (g.function_cc || "").replace(/\.{2,}/g, ".");
  const funcHtml = cleanFuncZh
    ? `<div class="callout-box" style="margin-top:0;margin-bottom:16px;">
        <strong>功能描述（中文注释）：</strong><br/>${esc(cleanFuncZh)}
        ${state.bilingual && cleanFuncEn && cleanFuncEn !== cleanFuncZh ? `<span class="en-sub">${esc(cleanFuncEn)}</span>` : ""}
      </div>`
    : `<p class="empty-hint" style="margin-bottom:12px;">UniProt 暂无详细手工审校功能段落，可查看下方 Gene Ontology (GO) 注释或点击上方 TAIR / Ensembl 链接。</p>`;

  const bpCount = g.go_bp.length;
  const mfCount = g.go_mf.length;
  const ccCount = g.go_cc.length;

  $("#annotationCard").innerHTML = `
    <div class="card-title">
      <span>🧬 功能注释与 Gene Ontology (GO)</span>
      <span class="card-subtitle">来源：UniProtKB UP000006548 & Ensembl Plants（已自动译为中文并本地缓存）</span>
    </div>
    ${funcHtml}
    <div class="go-tabs">
      <button class="go-tab active" data-go="bp">生物学过程 BP (${bpCount})</button>
      <button class="go-tab" data-go="mf">分子功能 MF (${mfCount})</button>
      <button class="go-tab" data-go="cc">细胞组分 CC (${ccCount})</button>
    </div>
    <div class="go-list" id="goListBox"></div>
  `;

  const renderGoList = (tab) => {
    const items = tab === "bp" ? g.go_bp : tab === "mf" ? g.go_mf : g.go_cc;
    const box = $("#goListBox");
    if (!items.length) {
      box.innerHTML = `<span class="empty-hint">该分类下暂无 GO 注释条目</span>`;
      return;
    }
    box.innerHTML = items
      .map((item) => {
        const href = item.id ? `https://www.ebi.ac.uk/QuickGO/term/${item.id}` : "#";
        const zh = item.term_zh || item.term;
        const label = state.bilingual && item.term && item.term !== zh ? `${zh} (${item.term})` : zh;
        return `<a class="go-tag" href="${href}" target="_blank" rel="noopener" title="${esc(item.term)}">
          <span>${esc(label)}</span>
          ${item.id ? `<span class="go-id">${esc(item.id)}</span>` : ""}
        </a>`;
      })
      .join("");
  };

  renderGoList("bp");
  $("#annotationCard")
    .querySelectorAll(".go-tab")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        $("#annotationCard").querySelectorAll(".go-tab").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        renderGoList(btn.dataset.go);
      });
    });
}

function buildWholePlantSVG(organProfile) {
  const byKey = Object.fromEntries(organProfile.map((o) => [o.key, o.tpm]));
  const maxTpm = Math.max(...organProfile.map((o) => o.tpm), 1);
  const c = (key) => heatColor((byKey[key] || 0) / maxTpm, "green");
  const t = (key, label) => `${label}: ${(byKey[key] || 0).toFixed(1)} TPM`;

  return `
    <svg viewBox="0 0 260 330" width="245" height="310" xmlns="http://www.w3.org/2000/svg">
      <!-- Soil line -->
      <line x1="20" y1="215" x2="240" y2="215" stroke="#c8d6cc" stroke-dasharray="4 4" stroke-width="1.5"/>
      <text x="234" y="210" text-anchor="end" font-size="10" fill="#7b9083">地表</text>

      <!-- Flower (top) -->
      <g>
        <title>${t("flower", "花 Flower")}</title>
        <circle cx="130" cy="40" r="10" fill="${c("petal")}" stroke="#2f523e" stroke-width="1.2"/>
        <circle cx="117" cy="50" r="10" fill="${c("petal")}" stroke="#2f523e" stroke-width="1.2"/>
        <circle cx="143" cy="50" r="10" fill="${c("petal")}" stroke="#2f523e" stroke-width="1.2"/>
        <circle cx="130" cy="60" r="10" fill="${c("petal")}" stroke="#2f523e" stroke-width="1.2"/>
        <circle cx="130" cy="50" r="6" fill="${c("stamen")}" stroke="#2f523e" stroke-width="1"/>
        <text x="164" y="47" font-size="11" fill="#355243">花 / 花粉</text>
      </g>

      <!-- Silique (branch right) -->
      <g>
        <title>${t("silique", "角果 Silique")}</title>
        <path d="M130 98 Q158 84 186 72" stroke="#3c624d" stroke-width="2" fill="none"/>
        <ellipse cx="188" cy="70" rx="22" ry="6" transform="rotate(-24 188 70)" fill="${c("silique")}" stroke="#2f523e" stroke-width="1.3"/>
        <text x="200" y="92" font-size="11" fill="#355243">角果</text>
      </g>

      <!-- Seed icon (top left) -->
      <g>
        <title>${t("dry_seed", "成熟种子 Dry seed")}</title>
        <ellipse cx="64" cy="64" rx="13" ry="9" fill="${c("dry_seed")}" stroke="#2f523e" stroke-width="1.3"/>
        <ellipse cx="78" cy="76" rx="11" ry="8" fill="${c("embryo_seed")}" stroke="#2f523e" stroke-width="1.3"/>
        <text x="38" y="98" font-size="11" fill="#355243">种子/胚</text>
      </g>

      <!-- Main Stem -->
      <g>
        <title>${t("stem", "茎 Stem")}</title>
        <rect x="125" y="65" width="10" height="120" rx="4" fill="${c("stem")}" stroke="#2f523e" stroke-width="1.2"/>
      </g>

      <!-- Cauline leaf -->
      <g>
        <title>${t("cauline_leaf", "茎生叶 Cauline leaf")}</title>
        <path d="M125 118 C95 108, 72 118, 66 132 C84 138, 108 134, 125 126 Z" fill="${c("cauline_leaf")}" stroke="#2f523e" stroke-width="1.2"/>
        <text x="24" y="135" font-size="11" fill="#355243">茎生叶</text>
      </g>

      <!-- Shoot apex -->
      <g>
        <title>${t("shoot_apex", "茎尖分生区 Shoot apex")}</title>
        <circle cx="130" cy="182" r="9" fill="${c("shoot_apex")}" stroke="#2f523e" stroke-width="1.3"/>
      </g>

      <!-- Rosette Leaves -->
      <g>
        <title>${t("rosette_leaf", "莲座叶 Rosette leaf")}</title>
        <path d="M123 190 C90 165, 45 170, 32 190 C55 208, 96 208, 123 197 Z" fill="${c("rosette_leaf")}" stroke="#2f523e" stroke-width="1.3"/>
        <path d="M137 190 C170 165, 215 170, 228 190 C205 208, 164 208, 137 197 Z" fill="${c("rosette_leaf")}" stroke="#2f523e" stroke-width="1.3"/>
        <text x="176" y="166" font-size="11" fill="#355243">莲座叶</text>
      </g>

      <!-- Hypocotyl -->
      <g>
        <title>${t("hypocotyl", "下胚轴 Hypocotyl")}</title>
        <rect x="126" y="196" width="8" height="22" fill="${c("hypocotyl")}" stroke="#2f523e" stroke-width="1.1"/>
      </g>

      <!-- Adult Root & Lateral Roots -->
      <g>
        <title>${t("root", "成熟根 Adult root")}</title>
        <path d="M126 218 L134 218 L133 288 L127 288 Z" fill="${c("root")}" stroke="#2f523e" stroke-width="1.2"/>
        <path d="M127 236 Q96 244 74 260 Q98 256 127 244 Z" fill="${c("root")}" stroke="#2f523e" stroke-width="1"/>
        <path d="M133 246 Q164 254 186 270 Q162 266 133 254 Z" fill="${c("root")}" stroke="#2f523e" stroke-width="1"/>
        <path d="M128 264 Q102 276 86 292 Q108 286 128 272 Z" fill="${c("root")}" stroke="#2f523e" stroke-width="1"/>
        <text x="170" y="246" font-size="11" fill="#355243">成熟根</text>
      </g>

      <!-- Root Tip -->
      <g>
        <title>${t("root_tip", "根尖 Root tip")}</title>
        <path d="M126 286 L134 286 L130 318 Z" fill="${c("root_tip")}" stroke="#2f523e" stroke-width="1.3"/>
        <circle cx="130" cy="300" r="8" fill="${c("root_tip")}" fill-opacity="0.7" stroke="#2f523e" stroke-width="1.2"/>
        <text x="148" y="308" font-size="11" font-weight="600" fill="#124d31">根尖 Root tip</text>
      </g>
    </svg>
  `;
}

function renderOrganExpression(g) {
  const maxTpm = Math.max(...g.organ_profile.map((o) => o.tpm), 0.1);
  const svgHtml = buildWholePlantSVG(g.organ_profile);

  const tisZh = g.tissue_specificity_zh || g.tissue_specificity;
  const devZh = g.dev_stage_zh || g.dev_stage;
  const tissueNote =
    tisZh || devZh
      ? `<div class="callout-box">
          ${
            tisZh
              ? `<div><strong>组织特异性（文献审校注释）：</strong>${esc(tisZh)}${
                  state.bilingual && g.tissue_specificity && g.tissue_specificity !== tisZh
                    ? `<span class="en-sub">${esc(g.tissue_specificity)}</span>`
                    : ""
                }</div>`
              : ""
          }
          ${
            devZh
              ? `<div style="margin-top:8px;"><strong>发育时期（文献审校注释）：</strong>${esc(devZh)}${
                  state.bilingual && g.dev_stage && g.dev_stage !== devZh
                    ? `<span class="en-sub">${esc(g.dev_stage)}</span>`
                    : ""
                }</div>`
              : ""
          }
        </div>`
      : "";

  $("#organCard").innerHTML = `
    <div class="card-title">
      <span>🌿 全株器官组织表达位置 (Whole-Plant Organ Atlas)</span>
      <div class="filter-pills" id="organFilters">
        <button class="fpill active" data-grp="all">全部 (18)</button>
        <button class="fpill" data-grp="root">根系</button>
        <button class="fpill" data-grp="leaf">叶片</button>
        <button class="fpill" data-grp="stem">茎/下胚轴</button>
        <button class="fpill" data-grp="flower">花器官</button>
        <button class="fpill" data-grp="seed">角果/种子</button>
      </div>
    </div>
    ${
      g.has_organ_data
        ? `<div class="expr-grid">
            <div class="svg-panel">
              ${svgHtml}
              <div class="legend-bar">
                <span>0 TPM</span>
                <div class="legend-gradient"></div>
                <span>${maxTpm.toFixed(1)} TPM</span>
              </div>
              <div class="svg-caption">悬停各器官查看精确 TPM · 数据源自 E-MTAB-7978 (Nature 2020)</div>
            </div>
            <div>
              <div class="bar-list" id="organBarList"></div>
            </div>
          </div>`
        : `<p class="empty-hint">该基因在 E-MTAB-7978 全株 RNA-seq 图谱中未检测到显著表达（TPM = 0 或未收录）。</p>`
    }
    ${tissueNote}
  `;

  if (!g.has_organ_data) return;

  const drawBars = (grp) => {
    let list = g.organ_profile;
    if (grp !== "all") {
      if (grp === "seed") {
        list = list.filter((x) => x.group === "seed" || x.group === "silique");
      } else {
        list = list.filter((x) => x.group === grp);
      }
    }
    const sorted = [...list].sort((a, b) => b.tpm - a.tpm);
    $("#organBarList").innerHTML = sorted
      .map((item) => {
        const pct = maxTpm > 0 ? Math.max(item.tpm > 0 ? 2 : 0, (item.tpm / maxTpm) * 100) : 0;
        return `
        <div class="bar-row">
          <div class="bar-label" title="${esc(item.zh)} (${esc(item.en)})">${esc(item.zh)} <small>${esc(item.en)}</small></div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
          <div class="bar-val">${item.tpm.toFixed(1)} TPM</div>
        </div>`;
      })
      .join("");
  };

  drawBars("all");
  $("#organFilters")
    .querySelectorAll(".fpill")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        $("#organFilters").querySelectorAll(".fpill").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        drawBars(btn.dataset.grp);
      });
    });
}

function buildRootCrossSectionSVG(scProfile) {
  const byCt = Object.fromEntries(scProfile.map((x) => [x.celltype, x]));
  const maxE = Math.max(...scProfile.map((x) => x.avg_expr), 0.1);
  const c = (ct) => heatColor((byCt[ct]?.avg_expr || 0) / maxE, "blue");
  const tip = (ct, zh) => {
    const o = byCt[ct] || { avg_expr: 0, pct_expr: 0 };
    return `${zh} (${ct}): Avg=${o.avg_expr.toFixed(3)}, ${o.pct_expr.toFixed(1)}% cells`;
  };

  return `
    <svg viewBox="0 0 260 280" width="245" height="265" xmlns="http://www.w3.org/2000/svg">
      <!-- Root Hairs protruding from Epidermis -->
      <g>
        <title>${tip("Root hair", "根毛细胞")}</title>
        <path d="M52 110 C22 104, 14 96, 16 90 C28 92, 42 96, 56 100 Z" fill="${c("Root hair")}" stroke="#1e3a5f" stroke-width="1.2"/>
        <path d="M208 110 C238 104, 246 96, 244 90 C232 92, 218 96, 204 100 Z" fill="${c("Root hair")}" stroke="#1e3a5f" stroke-width="1.2"/>
        <path d="M58 148 C30 154, 18 164, 22 170 C36 168, 48 162, 64 156 Z" fill="${c("Root hair")}" stroke="#1e3a5f" stroke-width="1.2"/>
        <text x="16" y="82" font-size="10.5" fill="#1e3a5f">根毛</text>
      </g>

      <!-- Concentric Root Cross-Section -->
      <!-- Epidermis (Non-hair) -->
      <g>
        <title>${tip("Non-hair", "非根毛表皮")}</title>
        <circle cx="130" cy="118" r="82" fill="${c("Non-hair")}" stroke="#1e3a5f" stroke-width="1.5"/>
      </g>
      <!-- Cortex -->
      <g>
        <title>${tip("Root cortex", "皮层")}</title>
        <circle cx="130" cy="118" r="65" fill="${c("Root cortex")}" stroke="#1e3a5f" stroke-width="1.3"/>
      </g>
      <!-- Endodermis (Casparian strip ring dashed) -->
      <g>
        <title>${tip("Root endodermis", "内皮层")}</title>
        <circle cx="130" cy="118" r="49" fill="${c("Root endodermis")}" stroke="#991b1b" stroke-width="1.8" stroke-dasharray="4 2"/>
      </g>
      <!-- Pericycle -->
      <g>
        <title>${tip("Pericycle", "中柱鞘")}</title>
        <circle cx="130" cy="118" r="35" fill="${c("Pericycle")}" stroke="#1e3a5f" stroke-width="1.3"/>
      </g>
      <!-- Procambium / Stele center -->
      <g>
        <title>${tip("Root procambium", "原形成层")}</title>
        <circle cx="130" cy="118" r="21" fill="${c("Root procambium")}" stroke="#1e3a5f" stroke-width="1.3"/>
        <text x="130" y="122" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">原形成层</text>
      </g>

      <!-- Layer labels -->
      <text x="130" y="48" text-anchor="middle" font-size="9.5" font-weight="600" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">表皮</text>
      <text x="130" y="64" text-anchor="middle" font-size="9.5" font-weight="600" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">皮层</text>
      <text x="130" y="80" text-anchor="middle" font-size="9.5" font-weight="700" fill="#991b1b" paint-order="stroke" stroke="#ffffff" stroke-width="2.8">内皮层</text>
      <text x="130" y="95" text-anchor="middle" font-size="9.5" font-weight="600" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">中柱鞘</text>

      <!-- Bottom badges: Root cap & G2/M phase -->
      <g>
        <title>${tip("Root cap", "根冠")}</title>
        <path d="M52 214 Q130 256 208 214 L196 204 Q130 236 64 204 Z" fill="${c("Root cap")}" stroke="#1e3a5f" stroke-width="1.3"/>
        <text x="130" y="232" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">根冠</text>
      </g>
      <g>
        <title>${tip("G2/M phase", "G2/M 分裂期")}</title>
        <rect x="66" y="248" width="128" height="24" rx="12" fill="${c("G2/M phase")}" stroke="#1e3a5f" stroke-width="1.2"/>
        <text x="130" y="264" text-anchor="middle" font-size="10.5" font-weight="600" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">G2/M 分裂期细胞</text>
      </g>
    </svg>
  `;
}

function buildLeafCrossSectionSVG(scProfile) {
  const byCt = Object.fromEntries((scProfile || []).map((x) => [x.celltype, x]));
  const maxE = Math.max(...(scProfile || []).map((x) => x.avg_expr), 0.1);
  const c = (ct) => heatColor((byCt[ct]?.avg_expr || 0) / maxE, "green");
  const tip = (ct, zh) => {
    const o = byCt[ct] || { avg_expr: 0, pct_expr: 0 };
    return `${zh} (${ct}): Avg=${o.avg_expr.toFixed(3)}, ${o.pct_expr.toFixed(1)}% cells`;
  };
  return `
    <svg viewBox="0 0 260 250" width="245" height="236" xmlns="http://www.w3.org/2000/svg">
      <!-- Upper Epidermis (Leaf pavement cell) -->
      <g>
        <title>${tip("Leaf pavement cell", "叶表皮铺路细胞")}</title>
        <rect x="14" y="24" width="232" height="24" rx="8" fill="${c("Leaf pavement cell")}" stroke="#1f4d36" stroke-width="1.3"/>
        <text x="130" y="40" text-anchor="middle" font-size="10" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">上表皮铺路细胞 (Pavement)</text>
      </g>
      <!-- Palisade & Spongy Mesophyll -->
      <g>
        <title>${tip("Mesophyll", "叶肉细胞")}</title>
        <rect x="14" y="52" width="232" height="126" rx="10" fill="${c("Mesophyll")}" fill-opacity="0.35" stroke="#2d6a4f" stroke-width="1.2" stroke-dasharray="4 3"/>
        <rect x="24" y="60" width="32" height="46" rx="10" fill="${c("Mesophyll")}" stroke="#1f4d36" stroke-width="1.2"/>
        <rect x="62" y="60" width="32" height="46" rx="10" fill="${c("Mesophyll")}" stroke="#1f4d36" stroke-width="1.2"/>
        <rect x="166" y="60" width="32" height="46" rx="10" fill="${c("Mesophyll")}" stroke="#1f4d36" stroke-width="1.2"/>
        <rect x="204" y="60" width="32" height="46" rx="10" fill="${c("Mesophyll")}" stroke="#1f4d36" stroke-width="1.2"/>
        <circle cx="44" cy="142" r="17" fill="${c("Mesophyll")}" stroke="#1f4d36" stroke-width="1.2"/>
        <circle cx="214" cy="142" r="17" fill="${c("Mesophyll")}" stroke="#1f4d36" stroke-width="1.2"/>
        <text x="44" y="87" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.4">叶肉</text>
      </g>
      <!-- Central Leaf Vein (Vascular + Companion + Sieve) -->
      <g>
        <title>${tip("Vascular tissue", "叶脉维管组织")}</title>
        <circle cx="130" cy="116" r="44" fill="${c("Vascular tissue")}" stroke="#1f4d36" stroke-width="1.6"/>
        <text x="130" y="88" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.4">叶脉维管</text>
      </g>
      <g>
        <title>${tip("Companion cell", "韧皮部伴胞")}</title>
        <rect x="96" y="106" width="68" height="22" rx="10" fill="${c("Companion cell")}" stroke="#14532d" stroke-width="1.4"/>
        <text x="130" y="120" text-anchor="middle" font-size="9.2" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.4">韧皮部伴胞</text>
      </g>
      <g>
        <title>${tip("Sieve element", "韧皮部筛管分子")}</title>
        <rect x="104" y="132" width="52" height="18" rx="8" fill="${c("Sieve element")}" stroke="#14532d" stroke-width="1.2"/>
        <text x="130" y="144" text-anchor="middle" font-size="8.8" font-weight="600" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.2">筛管分子</text>
      </g>
      <!-- Lower Epidermis + Guard Cells (Stoma) -->
      <g>
        <title>${tip("Leaf pavement cell", "叶表皮铺路细胞")}</title>
        <rect x="14" y="184" width="76" height="22" rx="7" fill="${c("Leaf pavement cell")}" stroke="#1f4d36" stroke-width="1.2"/>
        <rect x="170" y="184" width="76" height="22" rx="7" fill="${c("Leaf pavement cell")}" stroke="#1f4d36" stroke-width="1.2"/>
      </g>
      <g>
        <title>${tip("Leaf guard cell", "气孔保卫细胞")}</title>
        <ellipse cx="114" cy="195" rx="18" ry="11" fill="${c("Leaf guard cell")}" stroke="#14532d" stroke-width="1.5"/>
        <ellipse cx="146" cy="195" rx="18" ry="11" fill="${c("Leaf guard cell")}" stroke="#14532d" stroke-width="1.5"/>
        <ellipse cx="130" cy="195" rx="4" ry="7" fill="#ffffff" stroke="#14532d" stroke-width="1"/>
        <text x="130" y="224" text-anchor="middle" font-size="10" font-weight="700" fill="#14532d">气孔保卫细胞 (Guard cell)</text>
      </g>
    </svg>
  `;
}

function buildFlowerMeristemSVG(scProfile) {
  const byCt = Object.fromEntries((scProfile || []).map((x) => [x.celltype, x]));
  const maxE = Math.max(...(scProfile || []).map((x) => x.avg_expr), 0.1);
  const c = (ct) => heatColor((byCt[ct]?.avg_expr || 0) / maxE, "rose");
  const tip = (ct, zh) => {
    const o = byCt[ct] || { avg_expr: 0, pct_expr: 0 };
    return `${zh} (${ct}): Avg=${o.avg_expr.toFixed(3)}, ${o.pct_expr.toFixed(1)}% cells`;
  };
  return `
    <svg viewBox="0 0 260 260" width="245" height="245" xmlns="http://www.w3.org/2000/svg">
      <!-- Sepal / Bract Mesophyll Primordia (left & right) -->
      <g>
        <title>${tip("Mesophyll", "花萼/苞片叶肉")}</title>
        <path d="M56 154 C22 126, 22 68, 62 46 C54 88, 58 124, 74 148 Z" fill="${c("Mesophyll")}" stroke="#831843" stroke-width="1.3"/>
        <path d="M204 154 C238 126, 238 68, 198 46 C206 88, 202 124, 186 148 Z" fill="${c("Mesophyll")}" stroke="#831843" stroke-width="1.3"/>
        <text x="34" y="42" font-size="9.5" fill="#831843">花萼叶肉</text>
      </g>
      <!-- Epidermis outer dome -->
      <g>
        <title>${tip("Shoot system epidermis", "花序表皮细胞")}</title>
        <path d="M64 158 C64 78, 196 78, 196 158 L182 158 C182 96, 78 96, 78 158 Z" fill="${c("Shoot system epidermis")}" stroke="#831843" stroke-width="1.4"/>
        <text x="130" y="92" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">花序表皮 (L1)</text>
      </g>
      <!-- Flower Meristem core dome -->
      <g>
        <title>${tip("Flower meristem", "花分生组织")}</title>
        <ellipse cx="130" cy="126" rx="46" ry="26" fill="${c("Flower meristem")}" stroke="#9d174d" stroke-width="1.6"/>
        <text x="130" y="130" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.6">花分生组织</text>
      </g>
      <!-- Pedicel / Inflorescence Cortex & Stele -->
      <g>
        <title>${tip("Cortex", "花序皮层细胞")}</title>
        <rect x="68" y="156" width="124" height="54" rx="10" fill="${c("Cortex")}" stroke="#831843" stroke-width="1.3"/>
        <text x="84" y="186" text-anchor="middle" font-size="9" font-weight="600" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.3">皮层</text>
      </g>
      <g>
        <title>${tip("Phloem", "花序韧皮部")}</title>
        <rect x="102" y="162" width="26" height="20" rx="5" fill="${c("Phloem")}" stroke="#831843" stroke-width="1.2"/>
        <text x="115" y="175" text-anchor="middle" font-size="8.5" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.2">韧皮</text>
      </g>
      <g>
        <title>${tip("Xylem", "花序木质部")}</title>
        <rect x="132" y="162" width="26" height="20" rx="5" fill="${c("Xylem")}" stroke="#831843" stroke-width="1.2"/>
        <text x="145" y="175" text-anchor="middle" font-size="8.5" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.2">木质</text>
      </g>
      <g>
        <title>${tip("Vascular cambium", "维管形成层")}</title>
        <rect x="102" y="186" width="56" height="19" rx="5" fill="${c("Vascular cambium")}" stroke="#831843" stroke-width="1.2"/>
        <text x="130" y="199" text-anchor="middle" font-size="8.8" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.2">维管形成层</text>
      </g>
      <!-- Cell Cycle S & G2/M badges -->
      <g>
        <title>${tip("S phase", "S 期复制细胞")}</title>
        <rect x="34" y="222" width="90" height="24" rx="12" fill="${c("S phase")}" stroke="#831843" stroke-width="1.2"/>
        <text x="79" y="238" text-anchor="middle" font-size="9.5" font-weight="600" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.4">S 期细胞</text>
      </g>
      <g>
        <title>${tip("G2/M phase", "G2/M 分裂期细胞")}</title>
        <rect x="136" y="222" width="90" height="24" rx="12" fill="${c("G2/M phase")}" stroke="#831843" stroke-width="1.2"/>
        <text x="181" y="238" text-anchor="middle" font-size="9.5" font-weight="600" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.4">G2/M 分裂期</text>
      </g>
    </svg>
  `;
}

function renderRootScExpression(g) {
  const specs = {
    root: {
      label: "🌱 根尖单细胞 (SRP285040)",
      sub: "来源：南京大学 scPlantDB · SRP285040 (拟南芥根尖, 1,206 细胞, 8 类细胞)",
      caption: "拟南芥根横切同心层解剖热图（红色虚线为内皮层凯氏带）",
      grad: "linear-gradient(90deg,#e8f4fc,#38bdf8,#0369a1,#0c4a6e)",
      barColor: "linear-gradient(90deg,#38bdf8,#0284c7)",
      has: !!g.has_sc_data,
      profile: g.root_sc_profile || [],
      topZh: g.top_root_celltype_zh || g.top_root_celltype || "",
      buildSvg: buildRootCrossSectionSVG,
    },
    leaf: {
      label: "🍃 叶片单细胞 (DRP009643)",
      sub: "来源：南京大学 scPlantDB · DRP009643 (3–4 周龄成熟莲座叶, 15,400 细胞, 6 类细胞)",
      caption: "拟南芥叶片横切解剖热图（上/下表皮、叶肉、叶脉维管、伴胞与保卫细胞）",
      grad: "linear-gradient(90deg,#e2f5ea,#4ade80,#15803d,#064e3b)",
      barColor: "linear-gradient(90deg,#34d399,#15803d)",
      has: !!g.has_leaf_sc_data,
      profile: g.leaf_sc_profile || [],
      topZh: g.top_leaf_celltype_zh || g.top_leaf_celltype || "",
      buildSvg: buildLeafCrossSectionSVG,
    },
    flower: {
      label: "🌸 花序单细胞 (SRP320285)",
      sub: "来源：南京大学 scPlantDB · SRP320285 (花发育 4–5 期花序, 15,662 细胞, 9 类细胞)",
      caption: "拟南芥花序与花分生组织解剖热图（花分生组织穹顶、表皮 L1、维管与细胞周期）",
      grad: "linear-gradient(90deg,#fdf2f8,#f472b6,#be185d,#701a75)",
      barColor: "linear-gradient(90deg,#f472b6,#be185d)",
      has: !!g.has_flower_sc_data,
      profile: g.flower_sc_profile || [],
      topZh: g.top_flower_celltype_zh || g.top_flower_celltype || "",
      buildSvg: buildFlowerMeristemSVG,
    },
  };

  // Pick initial tab smartly based on top expressing organ or data availability
  let activeTab = state.scOrganTab || "root";
  if (!state.scOrganTabManual) {
    const topOrg = (g.top_organ_en || "").toLowerCase();
    if ((topOrg.includes("flower") || topOrg.includes("petal") || topOrg.includes("stamen") || topOrg.includes("carpel") || topOrg.includes("sepal") || topOrg.includes("pollen")) && specs.flower.has) {
      activeTab = "flower";
    } else if ((topOrg.includes("leaf") || topOrg.includes("cotyledon")) && specs.leaf.has) {
      activeTab = "leaf";
    } else if (specs.root.has) {
      activeTab = "root";
    } else if (specs.flower.has) {
      activeTab = "flower";
    } else if (specs.leaf.has) {
      activeTab = "leaf";
    }
  }

  const drawTab = (tabKey) => {
    state.scOrganTab = tabKey;
    const sp = specs[tabKey];
    const maxAvg = Math.max(...sp.profile.map((x) => x.avg_expr), 0.05);
    $("#rootScCard").innerHTML = `
      <div class="card-title" style="flex-wrap:wrap;gap:8px;">
        <div>
          <span>🔬 统一单细胞表达图谱 (scPlantDB Multi-Organ Single-Cell Atlas)</span>
          <div class="card-subtitle" style="margin-top:2px;">${esc(sp.sub)}</div>
        </div>
        <div class="filter-pills" id="scOrganTabs">
          ${Object.entries(specs)
            .map(
              ([k, v]) =>
                `<button class="fpill ${k === tabKey ? "active" : ""}" data-sctab="${k}">${esc(v.label)}${
                  v.topZh ? ` · <strong>${esc(v.topZh)}</strong>` : ""
                }</button>`
            )
            .join("")}
        </div>
      </div>
      ${
        sp.has
          ? `<div class="expr-grid">
              <div class="svg-panel">
                ${sp.buildSvg(sp.profile)}
                <div class="legend-bar">
                  <span>低表达</span>
                  <div class="legend-gradient" style="background:${sp.grad};"></div>
                  <span>Avg ${maxAvg.toFixed(2)}</span>
                </div>
                <div class="svg-caption">${esc(sp.caption)}</div>
              </div>
              <div class="bar-list">
                ${[...sp.profile]
                  .sort((a, b) => b.avg_expr - a.avg_expr)
                  .map((x) => {
                    const pct = maxAvg > 0 ? Math.max(x.avg_expr > 0 ? 2 : 0, (x.avg_expr / maxAvg) * 100) : 0;
                    return `
                    <div class="sc-row">
                      <div class="bar-label">${esc(x.zh)} <small>${esc(x.celltype)}</small></div>
                      <div class="bar-track"><div class="bar-fill sc-fill" style="width:${pct.toFixed(1)}%;background:${sp.barColor};"></div></div>
                      <div class="sc-metrics">Avg ${x.avg_expr.toFixed(2)} · ${x.pct_expr.toFixed(1)}%</div>
                    </div>`;
                  })
                  .join("")}
              </div>
            </div>`
          : `<p class="empty-hint">该基因在当前器官单细胞数据集中未检出表达，可点击右上角切换查看其他器官单细胞分布。</p>`
      }
    `;
    $("#scOrganTabs")
      ?.querySelectorAll(".fpill")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          state.scOrganTabManual = true;
          drawTab(btn.dataset.sctab);
        });
      });
  };

  state.scOrganTabManual = false;
  drawTab(activeTab);
}

function buildSubcellSVG(tags) {
  const active = new Set(tags.map((t) => t.en));
  const fill = (name, base = "#f1f5f9") => (active.has(name) ? "#0284c7" : base);
  const stroke = (name) => (active.has(name) ? "#0c4a6e" : "#94a3b8");
  const op = (name) => (active.has(name) ? "0.88" : "0.45");

  return `
    <svg viewBox="0 0 260 212" width="245" height="200" xmlns="http://www.w3.org/2000/svg">
      <!-- Top Label for Wall & Membrane -->
      <text x="130" y="13" text-anchor="middle" font-size="10" font-weight="600" fill="#334155">细胞壁 (外层) / 质膜 (内框)</text>
      <!-- Cell Wall -->
      <rect x="12" y="22" width="236" height="178" rx="22" fill="${fill("Cell wall", "#e2f0e6")}" fill-opacity="${op("Cell wall")}" stroke="${stroke("Cell wall")}" stroke-width="5"/>
      <!-- Plasma Membrane & Cytoplasm -->
      <rect x="22" y="32" width="216" height="158" rx="16" fill="${fill("Cytoplasm", "#f8fafc")}" fill-opacity="${active.has("Cytoplasm") ? "0.35" : "1"}" stroke="${stroke("Plasma membrane")}" stroke-width="${active.has("Plasma membrane") ? "4" : "1.5"}"/>
      <!-- Vacuole -->
      <path d="M115 54 C150 44, 218 54, 222 96 C225 138, 198 172, 148 170 C118 168, 108 144, 112 106 Z" fill="${fill("Vacuole", "#e0f2fe")}" fill-opacity="${op("Vacuole")}" stroke="${stroke("Vacuole")}" stroke-width="1.3"/>
      <text x="166" y="116" text-anchor="middle" font-size="10" fill="#1e293b">液泡</text>
      <!-- Nucleus -->
      <circle cx="72" cy="94" r="30" fill="${fill("Nucleus", "#ede9fe")}" fill-opacity="${op("Nucleus")}" stroke="${stroke("Nucleus")}" stroke-width="1.6"/>
      <circle cx="72" cy="94" r="10" fill="#475569" fill-opacity="0.35"/>
      <text x="72" y="98" text-anchor="middle" font-size="10" font-weight="600" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.5">细胞核</text>
      <!-- Chloroplast -->
      <ellipse cx="64" cy="156" rx="24" ry="13" fill="${fill("Chloroplast", "#dcfce7")}" fill-opacity="${op("Chloroplast")}" stroke="${stroke("Chloroplast")}" stroke-width="1.4"/>
      <text x="64" y="160" text-anchor="middle" font-size="9.5" fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="2.2">叶绿体</text>
      <!-- Mitochondrion -->
      <ellipse cx="122" cy="164" rx="18" ry="9" fill="${fill("Mitochondrion", "#fee2e2")}" fill-opacity="${op("Mitochondrion")}" stroke="${stroke("Mitochondrion")}" stroke-width="1.3"/>
      <text x="122" y="167" text-anchor="middle" font-size="8.5" fill="#0f172a">线粒体</text>
      <!-- ER / Golgi -->
      <path d="M98 72 Q108 64 118 72 Q108 80 98 72" fill="${fill("Endoplasmic reticulum", "#fef3c7")}" stroke="${stroke("Endoplasmic reticulum")}" stroke-width="1.3"/>
      <rect x="192" y="152" width="28" height="14" rx="5" fill="${fill("Golgi apparatus", "#fae8ff")}" fill-opacity="${op("Golgi apparatus")}" stroke="${stroke("Golgi apparatus")}" stroke-width="1.2"/>
      <text x="206" y="162" text-anchor="middle" font-size="8.5" fill="#0f172a">高尔基体</text>
    </svg>
  `;
}

function renderSubcellular(g) {
  const tags = g.subcellular_tags || [];
  const pillsHtml = tags.length
    ? `<div class="subcell-pills">${tags
        .map((t) => `<span class="subcell-pill">📍 ${esc(t.zh)} (${esc(t.en)})</span>`)
        .join("")}</div>`
    : `<p class="empty-hint">暂无明确的亚细胞区室标签。</p>`;

  const locZh = g.subcellular_loc_zh || g.subcellular_loc;
  const locText = locZh
    ? `<div class="callout-box" style="margin-top:8px;"><strong>亚细胞定位详述（中文注释）：</strong><br/>${esc(locZh)}${
        state.bilingual && g.subcellular_loc && g.subcellular_loc !== locZh
          ? `<span class="en-sub">${esc(g.subcellular_loc)}</span>`
          : ""
      }</div>`
    : "";

  $("#subcellCard").innerHTML = `
    <div class="card-title">
      <span>🧫 亚细胞定位信息 (Subcellular Localization)</span>
      <span class="card-subtitle">来源：UniProt Subcellular Location & GO Cellular Component</span>
    </div>
    <div class="expr-grid">
      <div class="svg-panel">
        ${buildSubcellSVG(tags)}
        <div class="svg-caption">蓝色高亮区域表示已注释的亚细胞定位区室</div>
      </div>
      <div>
        ${pillsHtml}
        ${locText}
      </div>
    </div>
  `;
}

// Batch Lookup Logic
$("#batchDemoBtn").addEventListener("click", () => {
  $("#batchInput").value = [
    "AT2G36100",
    "AT5G42180",
    "AT1G32450",
    "AT5G22410",
    "AT3G44550",
    "AT1G33280",
    "AT5G06150",
    "AT3G09220",
    "WOX5",
    "FT",
  ].join("\n");
});

$("#batchRunBtn").addEventListener("click", async () => {
  const raw = $("#batchInput").value;
  const queries = raw
    .split(/[\s,;，；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!queries.length) {
    showToast("请先输入至少一个基因编号或名称");
    return;
  }
  $("#batchStatus").textContent = `正在查询 ${queries.length} 个基因...`;
  try {
    const resp = await fetch("/api/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries }),
    });
    const data = await resp.json();
    state.batchResults = data.results || [];
    const foundCount = state.batchResults.filter((x) => x.found).length;
    $("#batchStatus").textContent = `共查询 ${state.batchResults.length} 个，成功匹配 ${foundCount} 个`;
    $("#batchExportBtn").style.display = state.batchResults.length ? "inline-block" : "none";
    renderBatchTable(state.batchResults);
  } catch (e) {
    console.error(e);
    $("#batchStatus").textContent = "查询失败";
  }
});

function renderBatchTable(rows) {
  $("#batchTableWrap").innerHTML = `
    <table class="batch-table">
      <thead>
        <tr>
          <th>输入</th>
          <th>TAIR ID</th>
          <th>基因名</th>
          <th>蛋白名称 / 注释</th>
          <th>最高表达器官 (TPM)</th>
          <th>根/叶/花单细胞富集</th>
          <th>亚细胞定位</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map((r) => {
            if (!r.found) {
              return `<tr><td>${esc(r.input)}</td><td colspan="6" style="color:var(--text-soft);">未匹配到记录</td></tr>`;
            }
            const sub = (r.subcellular_tags || []).map((t) => t.zh).join(" / ") || "--";
            const pnameDisp = r.protein_name_zh || r.protein_name || "--";
            const pnameShort = pnameDisp.length > 60 ? pnameDisp.slice(0, 60) + "…" : pnameDisp;
            return `<tr>
              <td><code>${esc(r.input)}</code></td>
              <td><span class="link-gene" data-gene="${esc(r.tair_id)}">${esc(r.tair_id)}</span></td>
              <td><strong>${esc(r.symbol || "--")}</strong></td>
              <td title="${esc(r.protein_name || "")}">${esc(pnameShort)}</td>
              <td>${r.top_organ_zh ? `${esc(r.top_organ_zh)} (${r.max_tpm})` : "--"}</td>
              <td>${
                [
                  r.top_root_celltype_zh || r.top_root_celltype ? `根:${r.top_root_celltype_zh || r.top_root_celltype}` : "",
                  r.top_leaf_celltype_zh || r.top_leaf_celltype ? `叶:${r.top_leaf_celltype_zh || r.top_leaf_celltype}` : "",
                  r.top_flower_celltype_zh || r.top_flower_celltype ? `花:${r.top_flower_celltype_zh || r.top_flower_celltype}` : "",
                ]
                  .filter(Boolean)
                  .map(esc)
                  .join(" · ") || "--"
              }</td>
              <td>${esc(sub)}</td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>
  `;

  $("#batchTableWrap")
    .querySelectorAll(".link-gene")
    .forEach((el) => {
      el.addEventListener("click", () => loadGene(el.dataset.gene));
    });
}

$("#batchExportBtn").addEventListener("click", () => {
  if (!state.batchResults.length) return;
  const header = ["Input", "TAIR_ID", "Symbol", "Protein_Name_ZH", "Protein_Name_EN", "Top_Organ_ZH", "Max_TPM", "Top_Root_Celltype", "Top_Leaf_Celltype", "Top_Flower_Celltype", "Subcellular_ZH"];
  const lines = [header.join(",")];
  for (const r of state.batchResults) {
    const sub = (r.subcellular_tags || []).map((t) => t.zh).join("; ");
    const vals = [
      r.input || "",
      r.tair_id || "",
      r.symbol || "",
      r.protein_name_zh || "",
      r.protein_name || "",
      r.top_organ_zh || "",
      r.max_tpm ?? "",
      r.top_root_celltype_zh || r.top_root_celltype || "",
      r.top_leaf_celltype_zh || r.top_leaf_celltype || "",
      r.top_flower_celltype_zh || r.top_flower_celltype || "",
      sub,
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
    lines.push(vals.join(","));
  }
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "arabidopsis_genes_annotation.csv";
  a.click();
  URL.revokeObjectURL(url);
  showToast("已导出 CSV 表格");
});

init();
