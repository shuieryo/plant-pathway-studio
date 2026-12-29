/* ============================================================================
 * src/ui/workbench.js
 * Unified Interactive PlantPath v2.0 Workbench Controller
 * Shared across Native Obsidian Plugin (.ppath) & Standalone Web App (index.html)
 * Features:
 *  - Incremental rAF DOM drag updates (60/120 FPS on 200+ node networks)
 *  - Rubber-band marquee multi-select + Shift/Ctrl click + 'G' 1-click glue complex
 *  - Ctrl+F floating canvas search with smooth pan & zoom focus
 *  - PTM badges (+P/+Ub/+Me/+Ac/+SUMO/⊗), Subcellular Swimlanes (🧬),
 *    Literature Provenance layers & conflict detection (📚), View Snapshots (📸)
 *  - Unified AtGeneAtlas Root + Leaf + Flower scPlantDB single-cell inspector
 * ============================================================================ */

let workbenchSeq = 1;

class PlantPathWorkbench {
  constructor(containerEl, host) {
    this.containerEl = containerEl;
    this.host = host;
    this.instanceId = workbenchSeq++;
    this.graph = this.createEmptyGraph('新建植物调控通路');
    this.selectedType = null;
    this.selectedId = null;
    this.multiSelectedIds = new Set();
    this.activeLayout = 'hierarchical_tb';
    this.lastAnalysis = null;
    this.lastEdgeWaypoints = new Map();
    this.lastSubcellBands = [];
    this.lastObstacleRects = [];
    this.view = { x: 0, y: 0, scale: 1 };
    this.showGrid = true;
    this.connectMode = false;
    this.marqueeMode = false;
    this.focusHighlighted = false;
    this.activePaperFilter = '';
    this.formLineStyle = 'solid';
    this.historyStack = [];
    this.historyPtr = -1;
    this.animFrame = null;
    this._dragRaf = null;
    this._pendingDragMoved = null;
    this.dragState = null;
    this.toastTimer = null;
    this.clearArmTimer = null;
    this.resizeObserver = null;
    this.searchMatches = [];
    this.searchIdx = 0;
    this.atScTab = 'root';

    // Incremental DOM lookup caches
    this._domNodes = new Map();
    this._domEdges = new Map();
    this._domComplexes = new Map();
    this._domGroups = new Map();
    this._incidentEdges = new Map();
  }

  createEmptyGraph(title = '新建植物调控通路') {
    return {
      version: 2,
      title,
      layoutMode: 'auto',
      monochrome: false,
      showEdgeLabels: true,
      nodes: [],
      edges: [],
      groups: [],
      groupEdges: [],
      complexes: [],
      snapshots: []
    };
  }

  q(role) { return this.rootEl?.querySelector(`[data-role="${role}"]`); }
  isDark() { return this.host.isDark ? this.host.isDark() : false; }

  mount() {
    const dlId = `ppath-dl-${this.instanceId}`;
    const exportBtnLabel = this.host.exportButtonLabel || '导出到库';
    const webDocBarHtml = this.host.renderTopDocControls ? this.host.renderTopDocControls() : '';

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'ppath-root';
    this.rootEl.innerHTML = `
      <header class="ppath-topbar">
        <div class="ppath-topbar-left">
          <button class="ppath-btn ppath-btn-icon" data-role="btnToggleSidebar" title="折叠/展开编辑栏">☰</button>
          <div class="ppath-brand"><span class="ppath-brand-badge">🌿</span><span>PlantPath</span></div>
          ${webDocBarHtml}
          <select class="ppath-select-pill" data-role="presetSelect" title="载入植物生物学经典示例">
            <option value="">📚 载入经典示例...</option>
            <option value="br_subcellular">🧬 油菜素内酯 BR 信号 (亚细胞泳道 + 修饰示例)</option>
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
          ${this.host.enableBacklinkSync ? '<button class="ppath-btn" data-role="btnSyncBacklinks" title="将本通路双向链接同步写入所有关联[[基因笔记]]的 frontmatter">🔗 同步双链</button>' : ''}
          <button class="ppath-btn ppath-btn-icon" data-role="btnUndo" title="撤销 (Ctrl+Z)" disabled>↶</button>
          <button class="ppath-btn ppath-btn-icon" data-role="btnRedo" title="重做 (Ctrl+Y)" disabled>↷</button>
          <button class="ppath-btn" data-role="btnMono" title="切换期刊黑白/彩色样式">🎨 彩色</button>
          <button class="ppath-btn ppath-btn-primary" data-role="btnExport">${escapeHtml(exportBtnLabel)}</button>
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
              <div class="ppath-card-title"><span>⚡ 一行速记（边读文献边输）</span><span class="ppath-card-sub">支持链式与修饰</span></div>
              <div class="ppath-field-row" style="margin-bottom:4px;">
                <input type="text" class="ppath-input ppath-mono" data-role="quickInput" placeholder="例: BIN2 -| BZR1{+P,@核} : 磷酸化" autocomplete="off" />
                <button class="ppath-btn ppath-btn-primary" data-role="btnQuickAdd" style="flex-shrink:0;">添加</button>
              </div>
              <div class="ppath-quick-preview" data-role="quickPreview">输入关系按 Enter 添加；支持 {+P,+Ub,⊗,@质膜}</div>
              <div class="ppath-syntax-hints" data-role="syntaxHints">
                <span class="ppath-hint-tag" data-insert=" -> ">-> 直接促</span>
                <span class="ppath-hint-tag" data-insert=" -| ">-| 直接抑</span>
                <span class="ppath-hint-tag" data-insert=" -.> ">-.> 间接促</span>
                <span class="ppath-hint-tag" data-insert=" -.| ">-.| 间接抑</span>
                <span class="ppath-hint-tag" data-insert=" <-> ">&lt;-> 双促</span>
                <span class="ppath-hint-tag" data-insert=" |-| ">|-| 双抑</span>
                <span class="ppath-hint-tag" data-insert=" |-> ">|-> 负反馈</span>
                <span class="ppath-hint-tag" data-insert=" -?- ">-?- 未知</span>
                <span class="ppath-hint-tag" data-insert="{+P}">{+P}</span>
                <span class="ppath-hint-tag" data-insert="{+Ub}">{+Ub}</span>
              </div>
            </div>

            <div class="ppath-card">
              <div class="ppath-card-title"><span>🧬 可视化添加调控关系</span><span class="ppath-card-sub">精准配置线型与文献</span></div>
              <div class="ppath-field-row">
                <div class="ppath-field-col" style="flex:1.35">
                  <label class="ppath-field-label">起始因子 (A)</label>
                  <input type="text" class="ppath-input" data-role="formSrc" list="${dlId}" placeholder="如 HY5 / BIN2" />
                </div>
                <div class="ppath-field-col" style="flex:1">
                  <label class="ppath-field-label">类别</label>
                  <select class="ppath-select" data-role="formSrcType"></select>
                </div>
              </div>
              <div class="ppath-field-row">
                <div class="ppath-field-col" style="flex:1.35">
                  <label class="ppath-field-label">目标因子 (B)</label>
                  <input type="text" class="ppath-input" data-role="formTgt" list="${dlId}" placeholder="如 PIF4 / BZR1" />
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

              <div class="ppath-field-row">
                <div class="ppath-field-col" style="flex:1.2">
                  <label class="ppath-field-label">文献来源（可选）</label>
                  <input type="text" class="ppath-input" data-role="formSourceRef" placeholder="如 Wang 2023" />
                </div>
                <div class="ppath-field-col" style="flex:1">
                  <label class="ppath-field-label">生化机制</label>
                  <select class="ppath-select" data-role="formMechanism">
                    <option value="">常规调控</option>
                    <option value="phosphorylation">+P 磷酸化</option>
                    <option value="dephospho">-P 去磷酸化</option>
                    <option value="ubiquitination">+Ub 泛素化</option>
                    <option value="translocation">⇢ 入核/转位</option>
                    <option value="transcription">ChIP 转录结合</option>
                  </select>
                </div>
              </div>

              <div class="ppath-field-col" style="margin-bottom:9px;">
                <label class="ppath-field-label">实验证据 / 简短标签（可选）</label>
                <input type="text" class="ppath-input" data-role="formEdgeLabel" placeholder="如 ChIP-qPCR / Co-IP / Fig. 3B" />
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

          <!-- Tab: AtGeneAtlas 拟南芥基因速查 (根 + 叶 + 花) -->
          <div class="ppath-sidebar-body" data-tab-panel="genehub" style="display:none;">
            <div class="ppath-at-status">
              <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                <span class="ppath-at-dot off" data-role="atStatusDot"></span>
                <span data-role="atStatusText" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">检测本地拟南芥库...</span>
              </div>
              <div style="display:flex;gap:4px;flex-shrink:0;">
                <button class="ppath-btn" data-role="btnAtStart" style="height:24px !important;min-height:24px !important;font-size:11px !important;padding:0 7px !important;">🚀 启动库</button>
                <button class="ppath-btn ppath-btn-icon" data-role="btnAtRetry" title="重新检测连接" style="width:24px !important;height:24px !important;min-height:24px !important;">↻</button>
                <button class="ppath-btn ppath-btn-icon" data-role="btnAtConfig" title="配置 AtGeneAtlas 服务地址 / Linux & Windows 路径" style="width:24px !important;height:24px !important;min-height:24px !important;">⚙</button>
              </div>
            </div>
            <div data-role="atConfigPanel" class="ppath-card" style="display:none;margin-bottom:8px;padding:8px 10px;">
              <div style="font-size:11px;font-weight:700;margin-bottom:4px;">⚙ AtGeneAtlas 服务地址（支持本地或 Linux 服务器）</div>
              <div class="ppath-field-row" style="margin-bottom:4px;">
                <input type="text" class="ppath-input ppath-mono" data-role="atApiUrlInput" placeholder="http://127.0.0.1:8765" style="font-size:11px;" />
                <button class="ppath-btn ppath-btn-primary" data-role="btnAtApiSave" style="flex-shrink:0;">保存连接</button>
              </div>
              <div style="font-size:10.5px;color:var(--pp-text-muted);line-height:1.45;">
                Linux 启动：<code class="ppath-mono">bash atgene-atlas/start_web.sh</code><br/>
                Windows 启动：双击 <code class="ppath-mono">atgene-atlas/start_web.bat</code>
              </div>
            </div>

            <div class="ppath-segmented" data-role="atModeSeg">
              <button type="button" class="ppath-seg-btn ppath-active" data-at-mode="single">🔍 单基因精查</button>
              <button type="button" class="ppath-seg-btn" data-at-mode="batch">📋 批量注释画布</button>
            </div>

            <div data-role="atSinglePane">
              <div class="ppath-card">
                <div class="ppath-card-title">
                  <span>🌱 AtGeneAtlas 多维图谱</span>
                  <button class="ppath-mini-del" data-role="btnAtLang" style="font-size:10.5px !important;color:var(--pp-accent) !important;">全中文</button>
                </div>
                <div class="ppath-at-search-wrap">
                  <div class="ppath-field-row" style="margin-bottom:4px;">
                    <input type="text" class="ppath-input" data-role="atSearchInput" placeholder="输入 AT编号/基因名，如 AP1 / RBCS1A / WOX5" autocomplete="off" />
                    <button class="ppath-btn ppath-btn-primary" data-role="btnAtSearch" style="flex-shrink:0;">查</button>
                  </div>
                  <div class="ppath-at-dropdown" data-role="atDropdown"></div>
                </div>
                <div class="ppath-syntax-hints" data-role="atQuickChips">
                  <span class="ppath-hint-tag" data-at-gene="AT1G69120">AP1 (花)</span>
                  <span class="ppath-hint-tag" data-at-gene="AT1G67090">RBCS1A (叶)</span>
                  <span class="ppath-hint-tag" data-at-gene="AT1G22710">SUC2 (伴胞)</span>
                  <span class="ppath-hint-tag" data-at-gene="AT2G36100">CASP1 (根)</span>
                  <span class="ppath-hint-tag" data-at-gene="AT1G65480">FT</span>
                </div>
                <div data-role="atDetailArea" style="margin-top:6px;">
                  <div style="font-size:11.5px;color:var(--pp-text-muted);line-height:1.55;padding:6px 2px;">
                    整合本地 33,400+ 拟南芥基因 UniProt 中文功能注释、18 器官 TPM 与 scPlantDB <strong>根 · 叶 · 花</strong> 三大器官单细胞图谱。
                  </div>
                </div>
              </div>
            </div>

            <div data-role="atBatchPane" style="display:none;">
              <div class="ppath-card">
                <div class="ppath-card-title">
                  <span>📋 批量基因注释</span>
                  <button class="ppath-mini-del" data-role="btnAtFillCanvas" style="font-size:11px !important;color:var(--pp-accent) !important;">📥 读取当前画布基因</button>
                </div>
                <textarea class="ppath-textarea ppath-mono" data-role="atBatchInput" rows="4" placeholder="每行一个基因名或 AT 编号（最多200个），写入白板后自动赋能“🧬 亚细胞分层”！"></textarea>
                <div class="ppath-field-row" style="margin-top:6px;margin-bottom:6px;">
                  <button class="ppath-btn ppath-btn-primary" data-role="btnAtBatchRun" style="flex:1;">开始批量注释</button>
                  <button class="ppath-btn" data-role="btnAtApplyCanvas" style="display:none;">✨ 写入白板节点</button>
                </div>
                <div data-role="atBatchStatus" style="font-size:11px;color:var(--pp-text-muted);margin-bottom:6px;"></div>
                <div data-role="atBatchResults"></div>
              </div>
            </div>
          </div>

          <!-- Tab: Manage Blocks, Complexes, Nodes & Edges -->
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
                <span class="ppath-card-sub">也可框选按 G 粘合</span>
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
                支持修饰标签 <code>{+P,+Ub,⊗,@质膜}</code>、文献溯源 <code>@文献[Wang 2023|biochemical]</code> 与 <code>@复合体</code>。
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
              <button class="ppath-btn" data-role="btnMarqueeMode" title="框选多选模式（也可按住 Alt 拖拽框选，或 Ctrl+点击多选，按 G 粘合复合体）">⬚ 框选</button>
              <button class="ppath-btn" data-role="btnConnectMode" title="拖线连箭头模式（也可按住 Shift 拖拽）">🔗 拖线</button>
              <button class="ppath-btn" data-role="btnSubcellToggle" title="一键切换亚细胞区室泳道 Working Model 视图">🧬 亚细胞</button>
              <button class="ppath-btn" data-role="btnFocusHighlight" title="聚光灯聚焦模式：按重点等级居中智能重排">🔦 聚焦</button>
              <button class="ppath-btn" data-role="btnProvMenu" title="文献溯源图层过滤与结论冲突检测">📚 文献</button>
              <button class="ppath-btn" data-role="btnSnapMenu" title="保存或一键切换聚焦视角快照">📸 快照</button>
              <button class="ppath-btn ppath-btn-active" data-role="btnEdgeLabels" title="显示或隐藏连线证据文字">🏷 备注</button>
              <button class="ppath-btn ppath-btn-icon" data-role="btnSearchCanvas" title="画布内搜索基因并平滑聚焦 (Ctrl+F)">🔍</button>
              <button class="ppath-btn ppath-btn-icon" data-role="btnGrid" title="显示/隐藏点阵背景">▦</button>
            </div>
          </div>

          <!-- Ctrl+F Floating Search Bar -->
          <div class="ppath-search-float" data-role="searchFloat" style="display:none;">
            <span style="font-size:12px;">🔍</span>
            <input type="text" class="ppath-input" data-role="canvasSearchInput" placeholder="搜基因 / TAIR / 备注 (Enter)" style="width:175px;height:26px !important;min-height:26px !important;" />
            <span class="ppath-mono" data-role="canvasSearchCount" style="font-size:11px;color:var(--pp-text-muted);min-width:34px;text-align:center;">0/0</span>
            <button class="ppath-btn ppath-btn-icon" data-role="btnSearchPrev" style="width:24px !important;height:24px !important;min-height:24px !important;">▲</button>
            <button class="ppath-btn ppath-btn-icon" data-role="btnSearchNext" style="width:24px !important;height:24px !important;min-height:24px !important;">▼</button>
            <button class="ppath-mini-del" data-role="btnSearchClose">✕</button>
          </div>

          <!-- Literature Provenance Popover -->
          <div class="ppath-float-popover" data-role="provPopover" style="display:none;"></div>

          <!-- View Snapshots Popover -->
          <div class="ppath-float-popover" data-role="snapPopover" style="display:none;"></div>

          <!-- Multi-Select Action Bar -->
          <div class="ppath-multi-bar" data-role="multiBar" style="display:none;">
            <span style="font-weight:700;font-size:12px;color:var(--pp-accent);">已选 <span data-role="multiCount">0</span> 个因子</span>
            <button class="ppath-btn ppath-btn-primary" data-role="btnMultiGlue" title="快捷键 G">🧩 粘合复合体 (G)</button>
            <select class="ppath-select" data-role="multiMoveGroup" style="width:130px !important;height:27px !important;min-height:27px !important;font-size:11.5px !important;"></select>
            <button class="ppath-btn" data-role="btnMultiStar">★ 设重点</button>
            <button class="ppath-btn ppath-btn-danger" data-role="btnMultiDel">删除</button>
            <button class="ppath-mini-del" data-role="btnMultiClear" title="取消多选">✕</button>
          </div>

          <svg class="ppath-svg" data-role="svg" xmlns="http://www.w3.org/2000/svg">
            <g data-role="viewport">
              <g data-role="layerSubcell"></g>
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
            <h3>植物生物学文献调控白板 v2.0</h3>
            <p>支持 <code class="ppath-mono">BIN2 -| BZR1{+P,@核}</code>、按住 <kbd>Alt</kbd> 框选按 <kbd>G</kbd> 粘合蛋白复合体、<kbd>Ctrl+F</kbd> 搜基因定位，以及一键切换「🧬 亚细胞」泳道视图。</p>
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
            <strong style="font-size:14.5px;">${escapeHtml(this.host.exportModalTitle || '导出调控通路')}</strong>
            <button class="ppath-mini-del" data-role="btnCloseExport" style="font-size:15px !important;">✕</button>
          </div>
          <div style="font-size:11.5px;color:var(--pp-text-secondary);margin-bottom:8px;">
            ${escapeHtml(this.host.exportModalSub || '支持导出高清科研矢量图、3× PNG、Obsidian 原生白板与带文献证据表的 Markdown 笔记。')}
          </div>
          <div class="ppath-export-grid">
            <button class="ppath-export-card" data-role="expSvg"><h4>📐 导出矢量 SVG</h4><p>无限清晰，完整包含复合体胶囊、修饰角标与亚细胞泳道，便于 AI/Illustrator 论文精修。</p></button>
            <button class="ppath-export-card" data-role="expPng"><h4>🖼 导出 3× 高清 PNG</h4><p>高分辨率科研配图，适合直接粘贴进文献阅读笔记与组会 PPT。</p></button>
            <button class="ppath-export-card" data-role="expCanvas"><h4>🗂 导出 Obsidian 白板 (.canvas)</h4><p>生成含分组框的原生 JSON Canvas 白板，便于与论文截图混排。</p></button>
            <button class="ppath-export-card" data-role="expMarkdown"><h4>📝 导出 Markdown 文献笔记</h4><p>含 <code>![[嵌入预览]]</code>、文献证据分级表、双向链接 <code>[[Gene]]</code> 与 Mermaid 备份。</p></button>
          </div>
        </div>
      </div>
    `;

    this.containerEl.appendChild(this.rootEl);
    this.initTypeSelects();
    this.bindEvents();
    if (this.host.onMounted) this.host.onMounted(this);

    if (typeof ResizeObserver !== 'undefined') {
      let rt = null;
      this.resizeObserver = new ResizeObserver(() => {
        clearTimeout(rt);
        rt = setTimeout(() => { if (this.graph.nodes.length) this.fitToView(false); }, 90);
      });
      this.resizeObserver.observe(this.q('stageWrap'));
    }
  }

  destroy() {
    if (this.animFrame) cancelAnimationFrame(this.animFrame);
    if (this._dragRaf) cancelAnimationFrame(this._dragRaf);
    if (this.resizeObserver) this.resizeObserver.disconnect();
    clearTimeout(this.toastTimer);
    clearTimeout(this.clearArmTimer);
  }

  loadGraphData(rawObjectOrText, resetHistory = true) {
    let loaded = null;
    if (typeof rawObjectOrText === 'object' && rawObjectOrText !== null && Array.isArray(rawObjectOrText.nodes)) {
      const obj = rawObjectOrText;
      loaded = {
        version: 2,
        title: this.host.getDisplayTitle ? this.host.getDisplayTitle(obj.title) : (obj.title || '植物调控通路'),
        layoutMode: obj.layoutMode || 'auto',
        monochrome: !!obj.monochrome,
        showEdgeLabels: obj.showEdgeLabels !== false,
        nodes: obj.nodes,
        edges: obj.edges || [],
        groups: Array.isArray(obj.groups) ? obj.groups : [],
        groupEdges: Array.isArray(obj.groupEdges) ? obj.groupEdges : [],
        complexes: Array.isArray(obj.complexes) ? obj.complexes : [],
        snapshots: Array.isArray(obj.snapshots) ? obj.snapshots : []
      };
    } else if (typeof rawObjectOrText === 'string' && rawObjectOrText.trim()) {
      const text = rawObjectOrText.trim();
      try {
        const obj = JSON.parse(text);
        if (obj && Array.isArray(obj.nodes)) return this.loadGraphData(obj, resetHistory);
      } catch (_e) {
        loaded = buildGraphFromDsl(this.host.getDisplayTitle ? this.host.getDisplayTitle() : '植物调控通路', text);
      }
    }
    if (!loaded) loaded = this.createEmptyGraph(this.host.getDisplayTitle ? this.host.getDisplayTitle() : '新建植物调控通路');
    if (this.animFrame) { cancelAnimationFrame(this.animFrame); this.animFrame = null; }
    pruneComplexes(loaded);
    this.graph = loaded;
    this.selectedType = null;
    this.selectedId = null;
    this.multiSelectedIds.clear();
    this.activePaperFilter = '';
    if (resetHistory || this.historyStack.length === 0) {
      this.historyStack = [JSON.stringify(this.graph)];
      this.historyPtr = 0;
    }
    this.applyPrefsUI();
    this.updateUndoButtons();
    this.syncSideViews();
    const needsCoords = this.graph.nodes.length > 0 && this.graph.nodes.every(n => !n.x && !n.y);
    if (needsCoords || this.graph.layoutMode === 'subcellular_lanes') {
      this.runAutoLayout({ respectPinned: !needsCoords, animate: false, fitAfter: true, notifySwitch: false, save: false });
    } else {
      const layoutRes = computeGraphLayout(this.graph);
      this.lastAnalysis = layoutRes.analysis;
      this.lastEdgeWaypoints = layoutRes.edgeWaypoints || new Map();
      this.lastSubcellBands = layoutRes.subcellBands || [];
      this.activeLayout = this.graph.layoutMode === 'auto' ? layoutRes.analysis.recommended : this.graph.layoutMode;
      this.updateLayoutUI();
      this.renderSVG();
      setTimeout(() => this.fitToView(false), 30);
    }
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
    this.q('btnMarqueeMode')?.classList.toggle('ppath-btn-active', this.marqueeMode);
    this.q('btnSubcellToggle')?.classList.toggle('ppath-btn-active', this.graph.layoutMode === 'subcellular_lanes');
    this.q('btnEdgeLabels').classList.toggle('ppath-btn-active', this.graph.showEdgeLabels !== false);
    const hlCnt = this.graph.nodes.filter(n => getNodeFocusLevel(n) > 0).length;
    const fBtn = this.q('btnFocusHighlight');
    if (fBtn) {
      fBtn.classList.toggle('ppath-btn-active', this.focusHighlighted && hlCnt > 0);
      fBtn.textContent = hlCnt > 0 ? `🔦 聚焦 (${hlCnt})` : '🔦 聚焦';
    }
    const provBtn = this.q('btnProvMenu');
    if (provBtn) {
      const papers = this.getDistinctPapers();
      provBtn.classList.toggle('ppath-btn-active', !!this.activePaperFilter);
      provBtn.textContent = this.activePaperFilter ? `📚 ${this.activePaperFilter.slice(0, 8)}` : (papers.length ? `📚 文献 (${papers.length})` : '📚 文献');
    }
    const snapBtn = this.q('btnSnapMenu');
    if (snapBtn) {
      const scnt = (this.graph.snapshots || []).length;
      snapBtn.textContent = scnt > 0 ? `📸 快照 (${scnt})` : '📸 快照';
    }
    const clrHl = this.q('btnClearHighlights');
    if (clrHl) clrHl.style.display = hlCnt > 0 ? 'inline-block' : 'none';
    this.updateMultiBarUI();
  }

  updateMultiBarUI() {
    const bar = this.q('multiBar');
    if (!bar) return;
    const cnt = this.multiSelectedIds.size;
    if (cnt < 2) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    this.q('multiCount').textContent = cnt;
    const sel = this.q('multiMoveGroup');
    const groups = this.graph.groups || [];
    sel.innerHTML = '<option value="__keep">📦 批量移入区块...</option><option value="">移至自由画布</option>' + groups.map(g => `<option value="${g.id}">📦 ${escapeHtml(g.title)}</option>`).join('');
  }

  commitChange(save = true) {
    const snap = JSON.stringify(this.graph);
    this.historyStack = this.historyStack.slice(0, this.historyPtr + 1);
    this.historyStack.push(snap);
    if (this.historyStack.length > 50) this.historyStack.shift();
    this.historyPtr = this.historyStack.length - 1;
    this.updateUndoButtons();
    if (save && this.host.onSaveGraph) this.host.onSaveGraph(this.graph);
  }

  updateUndoButtons() {
    this.q('btnUndo').disabled = this.historyPtr <= 0;
    this.q('btnRedo').disabled = this.historyPtr >= this.historyStack.length - 1;
  }

  showToast(msg) {
    const t = this.q('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('ppath-show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove('ppath-show'), 3400);
  }

  /* --- Layout & Animation --- */
  runAutoLayout({ respectPinned = true, animate = true, fitAfter = true, notifySwitch = true, save = true } = {}) {
    if (this.animFrame) { cancelAnimationFrame(this.animFrame); this.animFrame = null; }
    const prevLayout = this.activeLayout;
    const hasFocus = this.graph.nodes.some(n => getNodeFocusLevel(n) > 0);
    const forceFocusLayout = this.focusHighlighted && hasFocus;
    const { positions, groupRects, activeMode, analysis, edgeWaypoints, subcellBands } = computeGraphLayout(this.graph, forceFocusLayout ? 'focus_centric' : null);
    this.activeLayout = activeMode;
    this.lastAnalysis = analysis;
    this.lastEdgeWaypoints = edgeWaypoints || new Map();
    this.lastSubcellBands = subcellBands || [];

    const groups = this.graph.groups || [];
    const gStarts = new Map(), starts = new Map();
    for (const g of groups) gStarts.set(g.id, { x: g.x || 0, y: g.y || 0, w: g.w || 220, h: g.h || 120 });
    for (const n of this.graph.nodes) starts.set(n.id, { x: n.x || 0, y: n.y || 0 });
    const { targets, gTargets, waypoints } = this.reconcileLayoutWithAnchors({
      positions, groupRects, edgeWaypoints: this.lastEdgeWaypoints, respectPinned, lanesMode: activeMode === 'subcellular_lanes'
    });
    this.lastEdgeWaypoints = waypoints;

    if (notifySwitch && this.graph.layoutMode === 'auto' && prevLayout !== activeMode && this.graph.nodes.length >= 3) {
      this.showToast(`✨ 已自动切换为「${LAYOUT_META[activeMode]?.name || activeMode}」：${analysis.reason}`);
    }
    this.updateLayoutUI();
    this.applyPrefsUI();

    const animNodes = [...this.graph.nodes], animGroups = [...groups];
    const finish = () => {
      for (const n of animNodes) { const t = targets.get(n.id); if (t) { n.x = t.x; n.y = t.y; } }
      for (const g of animGroups) { const t = gTargets.get(g.id); if (t) { g.x = t.x; g.y = t.y; g.w = t.w; g.h = t.h; } }
      this.renderSVG();
      if (fitAfter) this.fitToView(animate);
      if (save && this.host.onSaveGraph) this.host.onSaveGraph(this.graph);
    };

    if (!animate || (animNodes.length === 0 && animGroups.length === 0)) { finish(); return; }
    const t0 = performance.now(), dur = 340;
    const step = now => {
      const p = Math.min(1, (now - t0) / dur), ease = 1 - Math.pow(1 - p, 3);
      for (const n of animNodes) {
        const s = starts.get(n.id), t = targets.get(n.id);
        if (s && t) { n.x = s.x + (t.x - s.x) * ease; n.y = s.y + (t.y - s.y) * ease; }
      }
      for (const g of animGroups) {
        const s = gStarts.get(g.id), t = gTargets.get(g.id);
        if (s && t) {
          g.x = s.x + (t.x - s.x) * ease; g.y = s.y + (t.y - s.y) * ease;
          g.w = s.w + (t.w - s.w) * ease; g.h = s.h + (t.h - s.h) * ease;
        }
      }
      this.renderSVG();
      if (p < 1) this.animFrame = requestAnimationFrame(step);
      else { this.animFrame = null; finish(); }
    };
    this.animFrame = requestAnimationFrame(step);
  }

  /* --- Anchor-aware layout reconciliation ---
   * Hard-locked nodes (🔒 固定坐标, n.locked) NEVER move on any re-layout.
   * Soft-pinned nodes (dragged, n.pinned) are respected only when respectPinned=true.
   * Each block (and each free-canvas connected component) is moved as one RIGID unit
   * so its internal layout stays intact and lines up with its anchors; then local
   * collisions with anchors are pushed apart, block frames are re-fitted around their
   * members, and overlapping blocks are separated (anchored blocks never yield). */
  reconcileLayoutWithAnchors({ positions, groupRects, edgeWaypoints, respectPinned, lanesMode }) {
    const nodes = this.graph.nodes, groups = this.graph.groups || [];
    const groupById = new Map(groups.map(g => [g.id, g]));
    const nodeById = new Map(nodes.map(n => [n.id, n]));
    const isAnchor = n => !!n.locked || (respectPinned && !!n.pinned);
    const isGroupAnchor = g => !!g.locked || (respectPinned && !!g.pinned);

    const targets = new Map();
    for (const n of nodes) { const p = positions.get(n.id) || { x: n.x || 0, y: n.y || 0 }; targets.set(n.id, { x: p.x, y: p.y }); }

    // 1. Build rigid units: one per block + one per free-canvas connected component
    const units = new Map(), unitOf = new Map();
    const unitFor = key => { if (!units.has(key)) units.set(key, { key, groupId: null, nodes: [], dx: 0, dy: 0, tx: 0, ty: 0, anchored: false }); return units.get(key); };
    const freeNodes = [];
    for (const n of nodes) {
      if (n.groupId && groupById.has(n.groupId)) { unitFor('g:' + n.groupId).nodes.push(n); unitOf.set(n.id, 'g:' + n.groupId); }
      else freeNodes.push(n);
    }
    const parent = new Map(freeNodes.map(n => [n.id, n.id]));
    const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const unite = (a, b) => { if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b)); };
    for (const e of this.graph.edges) unite(e.source, e.target);
    for (const c of (this.graph.complexes || [])) { const ids = c.memberIds || []; for (let i = 1; i < ids.length; i++) unite(ids[0], ids[i]); }
    for (const n of freeNodes) { const k = 'f:' + find(n.id); unitFor(k).nodes.push(n); unitOf.set(n.id, k); }
    for (const g of groups) unitFor('g:' + g.id).groupId = g.id;

    // 2. Align each unit to its anchors (1 anchor = pure rigid shift; 2+ anchors = monotonic piecewise stretch)
    const cpxById = new Map((this.graph.complexes || []).map(c => [c.id, c]));
    const cpxOf = new Map();
    for (const c of (this.graph.complexes || [])) for (const id of (c.memberIds || [])) cpxOf.set(id, c.id);
    const interpAxisShift = (val, rawSamples) => {
      const sorted = [...rawSamples].sort((a, b) => a.p - b.p), clusters = [];
      for (const s of sorted) {
        const last = clusters[clusters.length - 1];
        if (last && Math.abs(s.p - last.pAvg) < 24) {
          last.n++; last.pSum += s.p; last.tSum += s.t;
          last.pAvg = last.pSum / last.n; last.tAvg = last.tSum / last.n;
        } else clusters.push({ n: 1, pSum: s.p, tSum: s.t, pAvg: s.p, tAvg: s.t });
      }
      if (clusters.length === 1) return clusters[0].tAvg - clusters[0].pAvg;
      for (let i = 0; i + 1 < clusters.length; i++) if (clusters[i + 1].tAvg < clusters[i].tAvg + 1) return null;
      if (val <= clusters[0].pAvg) return clusters[0].tAvg - clusters[0].pAvg;
      const top = clusters[clusters.length - 1];
      if (val >= top.pAvg) return top.tAvg - top.pAvg;
      for (let i = 0; i + 1 < clusters.length; i++) {
        const a = clusters[i], b = clusters[i + 1];
        if (val <= b.pAvg) {
          const r = (val - a.pAvg) / Math.max(1, b.pAvg - a.pAvg);
          return (a.tAvg + r * (b.tAvg - a.tAvg)) - val;
        }
      }
      return 0;
    };

    let anyAnchor = false;
    for (const u of units.values()) {
      const anchors = u.nodes.filter(isAnchor);
      const g = u.groupId ? groupById.get(u.groupId) : null;
      u.anchored = anchors.length > 0 || !!(g && isGroupAnchor(g));
      if (u.anchored) anyAnchor = true;
      if (lanesMode) {
        u.dx = 0; u.dy = 0; u.tx = 0; u.ty = 0;
        for (const a of anchors) targets.set(a.id, { x: a.x || 0, y: a.y || 0 });
        continue;
      }
      if (anchors.length <= 1) {
        let dx = 0, dy = 0;
        if (anchors.length === 1) {
          const a = anchors[0], t = targets.get(a.id);
          dx = (a.x || 0) - t.x; dy = (a.y || 0) - t.y;
        } else if (g && isGroupAnchor(g)) {
          const tr = groupRects?.get(g.id) || g;
          dx = (g.x || 0) - (tr.x || 0); dy = (g.y || 0) - (tr.y || 0);
        }
        u.dx = dx; u.dy = dy; u.tx = dx; u.ty = dy;
        if (dx || dy) for (const n of u.nodes) { const t = targets.get(n.id); t.x += dx; t.y += dy; }
      } else {
        u.warped = true;
        const autoPos = new Map(u.nodes.map(n => [n.id, { ...targets.get(n.id) }]));
        const xs = anchors.map(a => ({ p: autoPos.get(a.id).x, t: a.x || 0 }));
        const ys = anchors.map(a => ({ p: autoPos.get(a.id).y, t: a.y || 0 }));
        const shiftAt = (px, py) => {
          let sx = interpAxisShift(px, xs), sy = interpAxisShift(py, ys);
          if (sx === null || sy === null) {
            let wx = 0, wy = 0, ws = 0;
            for (const a of anchors) {
              const ap = autoPos.get(a.id), d2 = (px - ap.x) ** 2 + (py - ap.y) ** 2;
              const w = 1 / (d2 + 900);
              wx += w * ((a.x || 0) - ap.x); wy += w * ((a.y || 0) - ap.y); ws += w;
            }
            if (sx === null) sx = wx / ws;
            if (sy === null) sy = wy / ws;
          }
          return { sx, sy };
        };
        const handled = new Set();
        for (const n of u.nodes) {
          if (handled.has(n.id)) continue;
          const cid = cpxOf.get(n.id);
          const ids = cid ? (cpxById.get(cid).memberIds || []).filter(id => autoPos.has(id)) : [n.id];
          ids.forEach(id => handled.add(id));
          let cx = 0, cy = 0;
          for (const id of ids) { cx += autoPos.get(id).x; cy += autoPos.get(id).y; }
          const { sx, sy } = shiftAt(cx / ids.length, cy / ids.length);
          for (const id of ids) { const t = targets.get(id); t.x += sx; t.y += sy; }
        }
      }
      for (const a of anchors) targets.set(a.id, { x: a.x || 0, y: a.y || 0 });
    }

    // 3. Local collision resolution: rigid bodies (complexes stay glued), anchors never move
    const pushedIds = new Set();
    if (anyAnchor) {
      const bodies = [], seen = new Set();
      for (const n of nodes) {
        if (seen.has(n.id)) continue;
        const cid = cpxOf.get(n.id);
        const ids = cid ? (cpxById.get(cid).memberIds || []).filter(id => nodeById.has(id)) : [n.id];
        ids.forEach(id => seen.add(id));
        bodies.push({ ids, unit: unitOf.get(n.id), anchored: ids.some(id => isAnchor(nodeById.get(id))) });
      }
      const PAD = 14;
      const box = b => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const id of b.ids) {
          const t = targets.get(id), sz = getNodeSize(nodeById.get(id));
          x0 = Math.min(x0, t.x - sz.w / 2 - PAD); x1 = Math.max(x1, t.x + sz.w / 2 + PAD);
          y0 = Math.min(y0, t.y - sz.h / 2 - PAD); y1 = Math.max(y1, t.y + sz.h / 2 + PAD);
        }
        return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
      };
      const moveBody = (b, mx, my) => { for (const id of b.ids) { const t = targets.get(id); t.x += mx; t.y += my; pushedIds.add(id); } };
      for (let it = 0; it < 48; it++) {
        let moved = false;
        for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
          const A = bodies[i], B = bodies[j];
          if (A.anchored && B.anchored) continue;
          if (!lanesMode && A.unit !== B.unit) continue;
          const a = box(A), b = box(B);
          const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
          if (ox <= 0 || oy <= 0) continue;
          const alongX = lanesMode || ox < oy;
          const sign = alongX ? (b.cx >= a.cx ? 1 : -1) : (b.cy >= a.cy ? 1 : -1);
          const amt = (alongX ? ox : oy) + 1;
          const mvA = A.anchored ? 0 : (B.anchored ? 1 : 0.5), mvB = 1 - mvA;
          if (alongX) { if (mvA) moveBody(A, -sign * amt * mvA, 0); if (mvB) moveBody(B, sign * amt * mvB, 0); }
          else { if (mvA) moveBody(A, 0, -sign * amt * mvA); if (mvB) moveBody(B, 0, sign * amt * mvB); }
          moved = true;
        }
        if (!moved) break;
      }
    }

    // 4. Re-fit every block frame around its final member positions
    const gTargets = new Map();
    for (const g of groups) {
      const u = units.get('g:' + g.id);
      const members = u ? u.nodes : [];
      if (!g.collapsed && members.length) gTargets.set(g.id, fitGroupRectToMembers(g, members, targets));
      else {
        const tr = groupRects?.get(g.id) || { x: g.x || 0, y: g.y || 0, w: g.w || 220, h: g.h || 120 };
        gTargets.set(g.id, { x: (tr.x || 0) + (u ? u.dx : 0), y: (tr.y || 0) + (u ? u.dy : 0), w: tr.w, h: tr.h });
      }
    }

    // 5. Separate overlapping blocks / free components (anchored units never yield)
    if (!lanesMode && anyAnchor) this.separateUnits([...units.values()], targets, gTargets, u => u.anchored);

    // 6. Keep Sugiyama waypoints valid: translate with their unit, drop if endpoints were pushed apart
    const waypoints = new Map();
    for (const [k, pts] of (edgeWaypoints || new Map())) {
      const [sId, tId] = k.split('->');
      if (!nodeById.has(sId) || !nodeById.has(tId)) { waypoints.set(k, pts); continue; }
      if (pushedIds.has(sId) || pushedIds.has(tId)) continue;
      const us = units.get(unitOf.get(sId)), ut = units.get(unitOf.get(tId));
      if (!us || !ut || us.warped || ut.warped) continue;
      if (Math.abs(us.tx - ut.tx) > 0.5 || Math.abs(us.ty - ut.ty) > 0.5) continue;
      waypoints.set(k, (us.tx || us.ty) ? pts.map(p => ({ x: p.x + us.tx, y: p.y + us.ty })) : pts);
    }
    return { targets, gTargets, waypoints };
  }

  /* Push overlapping units apart (block frames or free-component bounding boxes). */
  separateUnits(units, targets, gTargets, isFixed, GAP = 40) {
    const nodeById = new Map(this.graph.nodes.map(n => [n.id, n]));
    const rectOf = u => {
      if (u.groupId && gTargets.has(u.groupId)) { const r = gTargets.get(u.groupId); return { x0: r.x - r.w / 2, x1: r.x + r.w / 2, y0: r.y - r.h / 2, y1: r.y + r.h / 2 }; }
      if (!u.nodes.length) return null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of u.nodes) {
        const t = targets.get(n.id), sz = getNodeSize(nodeById.get(n.id) || n);
        x0 = Math.min(x0, t.x - sz.w / 2 - 12); x1 = Math.max(x1, t.x + sz.w / 2 + 12);
        y0 = Math.min(y0, t.y - sz.h / 2 - 18); y1 = Math.max(y1, t.y + sz.h / 2 + 12);
      }
      return { x0, y0, x1, y1 };
    };
    const moveUnit = (u, mx, my) => {
      for (const n of u.nodes) { const t = targets.get(n.id); t.x += mx; t.y += my; }
      if (u.groupId && gTargets.has(u.groupId)) { const r = gTargets.get(u.groupId); r.x += mx; r.y += my; }
      u.tx = (u.tx || 0) + mx; u.ty = (u.ty || 0) + my;
    };
    const list = units.filter(u => u.nodes.length || (u.groupId && gTargets.has(u.groupId)));
    for (let it = 0; it < 80; it++) {
      let moved = false;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const A = list[i], B = list[j];
        const fa = isFixed(A), fb = isFixed(B);
        if (fa && fb) continue;
        const a = rectOf(A), b = rectOf(B);
        if (!a || !b) continue;
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + GAP, oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + GAP;
        if (ox <= 0 || oy <= 0) continue;
        const acx = (a.x0 + a.x1) / 2, bcx = (b.x0 + b.x1) / 2, acy = (a.y0 + a.y1) / 2, bcy = (b.y0 + b.y1) / 2;
        const alongX = ox < oy;
        const sign = alongX ? (bcx >= acx ? 1 : -1) : (bcy >= acy ? 1 : -1);
        const amt = (alongX ? ox : oy) + 1;
        const mvA = fa ? 0 : (fb ? 1 : 0.5), mvB = 1 - mvA;
        if (alongX) { if (mvA) moveUnit(A, -sign * amt * mvA, 0); if (mvB) moveUnit(B, sign * amt * mvB, 0); }
        else { if (mvA) moveUnit(A, 0, -sign * amt * mvA); if (mvB) moveUnit(B, 0, sign * amt * mvB); }
        moved = true;
      }
      if (!moved) break;
    }
  }

  /* Re-fit given blocks tightly around their members' CURRENT positions (used live while dragging). */
  fitGroupsToMembers(groupIds) {
    if (this.activeLayout === 'subcellular_lanes') return [];
    const out = [];
    for (const gid of groupIds) {
      const g = (this.graph.groups || []).find(x => x.id === gid);
      if (!g || g.collapsed) continue;
      const members = this.graph.nodes.filter(n => n.groupId === gid);
      if (!members.length) continue;
      const r = fitGroupRectToMembers(g, members);
      g.x = r.x; g.y = r.y; g.w = r.w; g.h = r.h;
      out.push(gid);
    }
    return out;
  }

  /* After a manual drag: keep the dragged item & any 🔒-locked items put, push aside
   * any sibling nodes they landed on, re-fit affected blocks, and smoothly slide
   * overlapping neighboring blocks / free-canvas components out of the way. */
  settleBlocksAfterManualEdit(activeGroupIds = [], activeNodeIds = []) {
    if (this.activeLayout === 'subcellular_lanes') return false;
    const nodes = this.graph.nodes, groups = this.graph.groups || [];
    const groupById = new Map(groups.map(g => [g.id, g]));
    const nodeById = new Map(nodes.map(n => [n.id, n]));
    const activeGrps = new Set(activeGroupIds), activeNds = new Set(activeNodeIds);
    const targets = new Map(nodes.map(n => [n.id, { x: n.x || 0, y: n.y || 0 }]));

    // 1. Build units (blocks + free-canvas connected components)
    const units = new Map(), unitOf = new Map(), freeNodes = [];
    const unitFor = key => { if (!units.has(key)) units.set(key, { key, groupId: null, nodes: [], tx: 0, ty: 0 }); return units.get(key); };
    for (const g of groups) unitFor('g:' + g.id).groupId = g.id;
    for (const n of nodes) {
      if (n.groupId && groupById.has(n.groupId)) { unitFor('g:' + n.groupId).nodes.push(n); unitOf.set(n.id, 'g:' + n.groupId); }
      else freeNodes.push(n);
    }
    const parent = new Map(freeNodes.map(n => [n.id, n.id]));
    const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const unite = (a, b) => { if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b)); };
    for (const e of this.graph.edges) unite(e.source, e.target);
    for (const c of (this.graph.complexes || [])) { const ids = c.memberIds || []; for (let i = 1; i < ids.length; i++) unite(ids[0], ids[i]); }
    for (const n of freeNodes) { const k = 'f:' + find(n.id); unitFor(k).nodes.push(n); unitOf.set(n.id, k); }

    // 2. Resolve direct sibling collisions inside affected units (🔒 locked > dragged > free)
    let localNudged = false;
    if (activeNds.size) {
      const cpxById = new Map((this.graph.complexes || []).map(c => [c.id, c]));
      const cpxOf = new Map();
      for (const c of (this.graph.complexes || [])) for (const id of (c.memberIds || [])) cpxOf.set(id, c.id);
      const bodies = [], seen = new Set();
      for (const n of nodes) {
        if (seen.has(n.id)) continue;
        const cid = cpxOf.get(n.id);
        const ids = cid ? (cpxById.get(cid).memberIds || []).filter(id => nodeById.has(id)) : [n.id];
        ids.forEach(id => seen.add(id));
        const prio = ids.some(id => nodeById.get(id).locked) ? 2 : (ids.some(id => activeNds.has(id)) ? 1 : 0);
        bodies.push({ ids, unit: unitOf.get(n.id), prio });
      }
      const PAD = 10;
      const box = b => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const id of b.ids) {
          const t = targets.get(id), sz = getNodeSize(nodeById.get(id));
          x0 = Math.min(x0, t.x - sz.w / 2 - PAD); x1 = Math.max(x1, t.x + sz.w / 2 + PAD);
          y0 = Math.min(y0, t.y - sz.h / 2 - PAD); y1 = Math.max(y1, t.y + sz.h / 2 + PAD);
        }
        return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
      };
      const moveBody = (b, mx, my) => { for (const id of b.ids) { const t = targets.get(id); t.x += mx; t.y += my; } localNudged = true; };
      for (let it = 0; it < 36; it++) {
        let moved = false;
        for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
          const A = bodies[i], B = bodies[j];
          if (A.unit !== B.unit || (A.prio === 2 && B.prio === 2)) continue;
          const a = box(A), b = box(B);
          const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
          if (ox <= 0 || oy <= 0) continue;
          const alongX = ox < oy, sign = alongX ? (b.cx >= a.cx ? 1 : -1) : (b.cy >= a.cy ? 1 : -1), amt = (alongX ? ox : oy) + 1;
          const mvA = A.prio > B.prio ? 0 : (B.prio > A.prio ? 1 : 0.5), mvB = 1 - mvA;
          if (alongX) { if (mvA) moveBody(A, -sign * amt * mvA, 0); if (mvB) moveBody(B, sign * amt * mvB, 0); }
          else { if (mvA) moveBody(A, 0, -sign * amt * mvA); if (mvB) moveBody(B, 0, sign * amt * mvB); }
          moved = true;
        }
        if (!moved) break;
      }
    }

    // 3. Re-fit block frames around updated targets, then separate overlapping units
    const gTargets = new Map();
    for (const g of groups) {
      const u = units.get('g:' + g.id), members = u ? u.nodes : [];
      if (!g.collapsed && members.length && (activeGrps.has(g.id) || localNudged)) gTargets.set(g.id, fitGroupRectToMembers(g, members, targets));
      else gTargets.set(g.id, { x: g.x || 0, y: g.y || 0, w: g.w || 220, h: g.h || 120 });
    }
    const unitList = [...units.values()];
    if (unitList.length >= 2) {
      this.separateUnits(unitList, targets, gTargets, u =>
        (u.groupId && (activeGrps.has(u.groupId) || !!groupById.get(u.groupId)?.locked))
        || u.nodes.some(n => n.locked || activeNds.has(n.id)), 36);
    }

    let anyDiff = false;
    for (const n of nodes) { const t = targets.get(n.id); if (Math.hypot(t.x - n.x, t.y - n.y) > 0.5) { anyDiff = true; n.pinned = true; } }
    for (const g of groups) { const t = gTargets.get(g.id); if (Math.hypot(t.x - (g.x || 0), t.y - (g.y || 0)) > 0.5 || Math.abs(t.w - (g.w || 0)) > 0.5 || Math.abs(t.h - (g.h || 0)) > 0.5) { anyDiff = true; g.pinned = true; } }
    if (!anyDiff) return false;

    const animNodes = [...nodes], animGroups = [...groups];
    const sN = new Map(animNodes.map(n => [n.id, { x: n.x, y: n.y }]));
    const sG = new Map(animGroups.map(g => [g.id, { x: g.x || 0, y: g.y || 0, w: g.w || 220, h: g.h || 120 }]));
    if (this.animFrame) { cancelAnimationFrame(this.animFrame); this.animFrame = null; }
    const t0 = performance.now(), dur = 240;
    const step = now => {
      const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      for (const n of animNodes) { const s = sN.get(n.id), t = targets.get(n.id); if (s && t) { n.x = s.x + (t.x - s.x) * e; n.y = s.y + (t.y - s.y) * e; } }
      for (const g of animGroups) { const s = sG.get(g.id), t = gTargets.get(g.id); if (s && t) { g.x = s.x + (t.x - s.x) * e; g.y = s.y + (t.y - s.y) * e; g.w = s.w + (t.w - s.w) * e; g.h = s.h + (t.h - s.h) * e; } }
      this.renderSVG();
      if (p < 1) this.animFrame = requestAnimationFrame(step);
      else { this.animFrame = null; this.commitChange(); }
    };
    this.animFrame = requestAnimationFrame(step);
    return true;
  }

  /* Build one block (group) frame <g>; reused by full render AND live drag-resize. */
  _buildGroupEl(grp, { dark, mono, canvasBg }) {
    const w = Math.max(170, grp.w || 220), h = Math.max(52, grp.h || 120);
    const x = grp.x || 0, y = grp.y || 0;
    const headerH = grp.note ? 44 : 32;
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
    gg.appendChild(svgEl('rect', { class: 'ppath-group-box', x: -w / 2, y: -h / 2, width: w, height: h, rx: 14, ry: 14, fill, stroke, 'stroke-width': 1.8, 'stroke-dasharray': grp.collapsed ? 'none' : '8 4' }));
    gg.appendChild(svgEl('rect', { x: -w / 2, y: -h / 2, width: w, height: Math.min(headerH, h), rx: 14, ry: 14, fill: headerFill, stroke: 'none' }));
    if (!grp.collapsed) gg.appendChild(svgEl('line', { x1: -w / 2 + 8, y1: -h / 2 + headerH, x2: w / 2 - 8, y2: -h / 2 + headerH, stroke, 'stroke-width': 0.9, opacity: 0.35 }));
    gg.appendChild(svgEl('text', { x: -w / 2 + 14, y: -h / 2 + 21, 'font-size': 13, 'font-weight': 700, fill: textCol, 'pointer-events': 'none' }, `${grp.title}${grp.collapsed ? ` (${memberCount})` : ''}`));
    if (grp.note && grp.note.trim()) {
      const noteStr = grp.note.length > 26 ? grp.note.slice(0, 25) + '…' : grp.note;
      gg.appendChild(svgEl('text', { x: -w / 2 + 14, y: -h / 2 + 37, 'font-size': 10.5, fill: textCol, opacity: 0.78, 'pointer-events': 'none' }, noteStr));
    }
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
    const gPort = svgEl('circle', { class: 'ppath-group-port', cx: 0, cy: h / 2 + 1, r: 6.5, fill: stroke, stroke: '#fff', 'stroke-width': 2 });
    gPort.addEventListener('pointerdown', ev => { ev.stopPropagation(); this.startGroupEdgeDrag(ev, grp); });
    gg.appendChild(gPort);
    gg.addEventListener('pointerdown', ev => this.onGroupPointerDown(ev, grp));
    if (grp.locked) {
      gg.appendChild(svgEl('text', { x: w / 2 - 38, y: -h / 2 + 21, 'font-size': 11, 'text-anchor': 'middle', 'pointer-events': 'none' }, '🔒'));
    }
    return { gg, rect: { id: grp.id, x, y, w, h }, headerRect: { x, y: y - h / 2 + headerH / 2, w, h: headerH + 8, weight: 9 } };
  }

  /* --- Full SVG Render + DOM Index Population for Incremental Drag --- */
  renderSVG() {
    this.hideTooltip();
    const subcellLayer = this.q('layerSubcell');
    const groupsLayer = this.q('layerGroups'), complexesLayer = this.q('layerComplexes'), groupEdgesLayer = this.q('layerGroupEdges');
    const edgesLayer = this.q('layerEdges'), nodesLayer = this.q('layerNodes');
    if (!edgesLayer || !nodesLayer) return;
    if (subcellLayer) subcellLayer.innerHTML = '';
    if (groupsLayer) groupsLayer.innerHTML = '';
    if (complexesLayer) complexesLayer.innerHTML = '';
    if (groupEdgesLayer) groupEdgesLayer.innerHTML = '';
    edgesLayer.innerHTML = ''; nodesLayer.innerHTML = '';

    this._domNodes.clear();
    this._domEdges.clear();
    this._domComplexes.clear();
    this._domGroups.clear();
    this._incidentEdges.clear();

    const groups = this.graph.groups || [];
    const groupEdges = this.graph.groupEdges || [];
    this.q('emptyGuide').style.display = (this.graph.nodes.length || groups.length) ? 'none' : 'block';

    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const dark = this.isDark(), mono = !!this.graph.monochrome;
    const canvasBg = dark ? '#141b17' : '#fafbf8';
    const placedLabels = [];
    const obstacleRects = [];

    const collapsedGroupIds = new Set(groups.filter(g => g.collapsed).map(g => g.id));
    const hiddenNodeIds = new Set(this.graph.nodes.filter(n => n.groupId && collapsedGroupIds.has(n.groupId)).map(n => n.id));
    const highlightedIds = new Set(this.graph.nodes.filter(n => getNodeFocusLevel(n) > 0).map(n => n.id));
    const focusActive = this.focusHighlighted && highlightedIds.size > 0;
    const paperFilter = this.activePaperFilter || '';
    const paperFocusNodeIds = new Set();
    if (paperFilter) {
      for (const e of this.graph.edges) {
        if ((e.sourceRef || '') === paperFilter) { paperFocusNodeIds.add(e.source); paperFocusNodeIds.add(e.target); }
      }
    }

    // 0. Subcellular Compartment Swimlanes Backdrop
    if (subcellLayer && this.activeLayout === 'subcellular_lanes' && this.lastSubcellBands?.length) {
      const lanesG = buildSubcellSwimlanesSVG(this.lastSubcellBands, dark, mono);
      if (lanesG) subcellLayer.appendChild(lanesG);
    }

    // 1. Network Blocks (Groups)
    const groupRectMap = new Map();
    if (this.activeLayout !== 'subcellular_lanes') {
      const gctx = { dark, mono, canvasBg };
      for (const grp of groups) {
        const { gg, rect, headerRect } = this._buildGroupEl(grp, gctx);
        groupRectMap.set(grp.id, rect);
        obstacleRects.push(headerRect);
        if (groupsLayer) groupsLayer.appendChild(gg);
        this._domGroups.set(grp.id, gg);
      }
    }

    // 1.5 Protein Complexes (record header pills as obstacles so edge labels NEVER collide with them!)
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
        const cpxDimmed = (focusActive && !members.some(m => highlightedIds.has(m.id))) || (paperFilter && !members.some(m => paperFocusNodeIds.has(m.id)));
        const isSel = this.selectedType === 'complex' && this.selectedId === cpx.id;
        const fill = mono ? (dark ? 'rgba(180,194,185,0.10)' : 'rgba(38,48,41,0.05)') : (dark ? 'rgba(139,92,246,0.15)' : 'rgba(124,92,224,0.09)');
        const stroke = mono ? (dark ? '#a9bab0' : '#4a5a50') : (dark ? '#a78bfa' : '#7c5ce0');
        const pillFill = mono ? (dark ? '#233028' : '#eef2ef') : (dark ? '#2b2048' : '#f3effd');

        const titleTxt = `🧩 ${cpx.name || members.map(m => m.label).join('–')}`;
        const pillW = Math.min(w + 26, Math.max(76, estimateTextWidth(titleTxt) * 0.8 + 16));
        const cx = x + w / 2;

        // Register BOTH the complex top title pill and bottom rim in obstacleRects!
        obstacleRects.push({ x: cx, y: y - 1, w: pillW + 10, h: 24, weight: 14, excludeIds: cpx.memberIds });
        obstacleRects.push({ x: cx, y: y + h / 2, w: w + 6, h: h + 6, weight: 6, excludeIds: cpx.memberIds });

        const cg = svgEl('g', {
          class: 'ppath-svg-complex' + (isSel ? ' ppath-selected' : '') + (cpxDimmed ? ' ppath-dimmed' : ''),
          ...(cpxDimmed ? { opacity: '0.22' } : {})
        });
        const shell = svgEl('rect', { class: 'ppath-complex-shell', x: x.toFixed(2), y: y.toFixed(2), width: w.toFixed(2), height: h.toFixed(2), rx: 20, ry: 20, fill, stroke, 'stroke-width': isSel ? 2.6 : 1.9 });
        cg.appendChild(shell);
        const clasps = [];
        for (let i = 0; i < members.length - 1; i++) {
          const a = members[i], b = members[i + 1];
          const cl = svgEl('circle', { cx: ((a.x + b.x) / 2).toFixed(2), cy: ((a.y + b.y) / 2).toFixed(2), r: 6.5, fill: stroke, opacity: 0.24, 'pointer-events': 'none' });
          cg.appendChild(cl);
          clasps.push(cl);
        }
        const pillRect = svgEl('rect', { x: (cx - pillW / 2).toFixed(2), y: (y - 9.5).toFixed(2), width: pillW.toFixed(2), height: 18, rx: 9, ry: 9, fill: pillFill, stroke, 'stroke-width': 1.2 });
        const pillText = svgEl('text', { x: cx.toFixed(2), y: (y + 3).toFixed(2), 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 700, fill: stroke, 'pointer-events': 'none' }, titleTxt);
        cg.appendChild(pillRect);
        cg.appendChild(pillText);
        cg.addEventListener('pointerdown', ev => this.onComplexPointerDown(ev, cpx));
        complexesLayer.appendChild(cg);
        this._domComplexes.set(cpx.id, { cg, shell, pillRect, pillText, pillW, clasps, cpx });
      }
    }
    this.lastObstacleRects = obstacleRects;

    // 2. Node-to-Node Edges (Cubic B-Spline multi-waypoint + obstacle-aware labels)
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
      const pIdx = grp.indexOf(e), pLen = grp.length;
      const geom = computeEdgeGeometry(e, nodeMap, visibleNodes, pIdx, pLen, this.lastEdgeWaypoints, obstacleRects);
      if (!geom) continue;
      const colors = getEdgeColorPalette(e, dark, mono);
      const edgeDimmed = (focusActive && !highlightedIds.has(e.source) && !highlightedIds.has(e.target))
        || (paperFilter && (e.sourceRef || '') !== paperFilter);
      const g = svgEl('g', {
        class: 'ppath-svg-edge' + (this.selectedType === 'edge' && this.selectedId === e.id ? ' ppath-selected' : '') + (edgeDimmed ? ' ppath-dimmed' : ''),
        ...(edgeDimmed ? { opacity: '0.18' } : {})
      });
      const hit = svgEl('path', { class: 'ppath-edge-hit', d: geom.d });
      const shaftAttrs = { class: 'ppath-edge-shaft', d: geom.d, fill: 'none', stroke: colors.shaft, 'stroke-width': paperFilter && (e.sourceRef || '') === paperFilter ? 2.9 : 2.2, 'stroke-linecap': 'round' };
      if (e.style === 'dashed') shaftAttrs['stroke-dasharray'] = '7 5';
      else if (e.mechanism === 'translocation') shaftAttrs['stroke-dasharray'] = '10 4 2 4';
      const shaft = svgEl('path', shaftAttrs);
      const capsG = svgEl('g');
      appendEndCapSVG(capsG, geom.srcPt.x, geom.srcPt.y, geom.srcPt.ux, geom.srcPt.uy, e.sourceEnd, colors.srcHead);
      appendEndCapSVG(capsG, geom.tgtPt.x, geom.tgtPt.y, geom.tgtPt.ux, geom.tgtPt.uy, e.targetEnd, colors.tgtHead);
      g.appendChild(hit);
      g.appendChild(shaft);
      g.appendChild(capsG);

      let unkG = null;
      if (e.unknown) {
        unkG = svgEl('g', { transform: `translate(${geom.mid.x.toFixed(2)},${geom.mid.y.toFixed(2)})` });
        unkG.appendChild(svgEl('circle', { r: 11, fill: canvasBg, stroke: colors.badge, 'stroke-width': 1.7 }));
        unkG.appendChild(svgEl('text', { x: 0, y: 4.3, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 800, fill: colors.badge }, '?'));
        g.appendChild(unkG);
      }

      let lblG = null;
      const mechBadge = EDGE_MECHANISMS[e.mechanism]?.badge || '';
      const rawLbl = [mechBadge, e.label || '', (paperFilter && e.sourceRef) ? `[${e.sourceRef}]` : ''].filter(Boolean).join(' ');
      if (this.graph.showEdgeLabels !== false && rawLbl) {
        const txt = rawLbl.length > 18 ? rawLbl.slice(0, 17) + '…' : rawLbl;
        const lw = estimateTextWidth(txt) * 0.8 + 12;
        const lp = findCleanLabelPos(geom, lw, 19, visibleNodes, placedLabels, e.unknown, obstacleRects);
        lblG = svgEl('g', { transform: `translate(${lp.x.toFixed(2)},${lp.y.toFixed(2)})` });
        const tierCol = e.evidenceTier && EVIDENCE_TIERS[e.evidenceTier] ? EVIDENCE_TIERS[e.evidenceTier].color : (dark ? '#2d3b33' : '#dce4d8');
        lblG.appendChild(svgEl('rect', { x: -lw / 2, y: -9.5, width: lw, height: 19, rx: 5, fill: canvasBg, stroke: tierCol, 'stroke-width': e.evidenceTier ? 1.4 : 1, opacity: 0.95 }));
        lblG.appendChild(svgEl('text', { x: 0, y: 3.6, 'text-anchor': 'middle', 'font-size': 10.5, fill: dark ? '#b8cabf' : '#4a5d51' }, txt));
        g.appendChild(lblG);
      }

      g.addEventListener('pointerdown', ev => { ev.stopPropagation(); this.selectItem('edge', e.id); });
      g.addEventListener('mouseenter', ev => this.showEdgeTooltip(ev, e));
      g.addEventListener('mousemove', ev => this.moveTooltip(ev));
      g.addEventListener('mouseleave', () => this.hideTooltip());
      edgesLayer.appendChild(g);

      this._domEdges.set(e.id, { g, hit, shaft, capsG, unkG, lblG, edge: e, colors, pIdx, pLen });
      if (!this._incidentEdges.has(e.source)) this._incidentEdges.set(e.source, new Set());
      if (!this._incidentEdges.has(e.target)) this._incidentEdges.set(e.target, new Set());
      this._incidentEdges.get(e.source).add(e.id);
      this._incidentEdges.get(e.target).add(e.id);
    }

    // 3. Visible Nodes
    const usedTypes = new Set();
    const searchMatchIds = new Set(this.searchMatches.map(m => m.id));
    for (const n of visibleNodes) {
      usedTypes.add(n.type);
      const { w, h } = getNodeSize(n);
      const nodeDimmed = (focusActive && getNodeFocusLevel(n) === 0)
        || (paperFilter && !paperFocusNodeIds.has(n.id));
      const isMulti = this.multiSelectedIds.has(n.id);
      const isSearchHit = searchMatchIds.has(n.id);
      const g = svgEl('g', {
        class: 'ppath-svg-node'
          + (this.selectedType === 'node' && this.selectedId === n.id ? ' ppath-selected' : '')
          + (isMulti ? ' ppath-multi-selected' : '')
          + (getNodeFocusLevel(n) > 0 ? ' ppath-highlighted' : '')
          + (nodeDimmed ? ' ppath-dimmed' : ''),
        'data-node-id': n.id,
        transform: `translate(${n.x.toFixed(2)},${n.y.toFixed(2)})`,
        ...(nodeDimmed ? { opacity: '0.20' } : {})
      });
      if (isMulti || isSearchHit) {
        g.appendChild(svgEl('rect', {
          x: -w / 2 - 5, y: -h / 2 - 5, width: w + 10, height: h + 10, rx: 12, ry: 12,
          fill: 'none', stroke: isSearchHit ? '#0284c7' : '#10b981', 'stroke-width': 2.4, 'stroke-dasharray': isMulti ? '5 3' : 'none', 'pointer-events': 'none'
        }));
      }
      if (getNodeFocusLevel(n) > 0) g.appendChild(buildHighlightHaloSVG(n, dark, mono));
      const { g: shapeG, textColor, stroke } = buildNodeShapeSVG(n, dark, mono);
      g.appendChild(shapeG);
      g.appendChild(svgEl('text', { x: 0, y: 4.5, 'text-anchor': 'middle', 'font-size': 13.2, 'font-weight': 700, 'font-style': n.italic ? 'italic' : 'normal', fill: textColor, 'pointer-events': 'none' }, n.label));

      // PTM badges (+P, +Ub, +Me, ⊗, ...)
      const ptmG = buildPtmBadgesSVG(n, dark, mono);
      if (ptmG) g.appendChild(ptmG);

      if (n.locked) {
        const lk = svgEl('g', { transform: `translate(${(-w / 2 + 2).toFixed(1)},${(-h / 2 - 2).toFixed(1)})`, 'pointer-events': 'none' });
        lk.appendChild(svgEl('circle', { r: 8, fill: canvasBg, stroke, 'stroke-width': 1.2 }));
        lk.appendChild(svgEl('text', { x: 0, y: 3.6, 'text-anchor': 'middle', 'font-size': 9.5 }, '🔒'));
        g.appendChild(lk);
      } else if (n.pinned) g.appendChild(svgEl('circle', { cx: w / 2 - 6, cy: -h / 2 + 6, r: 3.5, fill: stroke, stroke: canvasBg, 'stroke-width': 1.2 }));
      if (n.note && n.note.trim() && !(n.ptms?.length)) g.appendChild(svgEl('circle', { cx: -w / 2 + 7, cy: -h / 2 + 7, r: 3.2, fill: dark ? '#f0b44c' : '#d97706', stroke: canvasBg, 'stroke-width': 1 }));
      if (this.host.hasVaultNote && this.host.hasVaultNote(n.label)) g.appendChild(svgEl('circle', { cx: w / 2 - 7, cy: h / 2 - 7, r: 3.5, fill: dark ? '#52b788' : '#2d6a4f', stroke: canvasBg, 'stroke-width': 1.2 }));

      const port = svgEl('circle', { class: 'ppath-connect-port', cx: 0, cy: h / 2 + 1, r: 5.5, fill: 'var(--pp-accent)', stroke: '#fff', 'stroke-width': 1.8 });
      port.addEventListener('pointerdown', ev => { ev.stopPropagation(); this.startEdgeDrag(ev, n); });
      g.appendChild(port);

      g.addEventListener('pointerdown', ev => this.onNodePointerDown(ev, n));
      g.addEventListener('dblclick', ev => { ev.stopPropagation(); if (this.host.openOrCreateGeneNote) this.host.openOrCreateGeneNote(n); });
      g.addEventListener('mouseenter', ev => this.showNodeTooltip(ev, n));
      g.addEventListener('mousemove', ev => this.moveTooltip(ev));
      g.addEventListener('mouseleave', () => this.hideTooltip());
      nodesLayer.appendChild(g);
      this._domNodes.set(n.id, g);
    }

    // 4. Block-to-Block Macro Edges
    if (this.activeLayout !== 'subcellular_lanes') {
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
        const colors = getEdgeColorPalette(ge, dark, mono);
        const gg = svgEl('g', { class: 'ppath-svg-group-edge' + (this.selectedType === 'groupEdge' && this.selectedId === ge.id ? ' ppath-selected' : '') });
        gg.appendChild(svgEl('path', { class: 'ppath-edge-hit', d: geom.d }));
        const shaftAttrs = { class: 'ppath-edge-shaft', d: geom.d, fill: 'none', stroke: colors.shaft, 'stroke-width': 3.3, 'stroke-linecap': 'round' };
        if (ge.style === 'dashed') shaftAttrs['stroke-dasharray'] = '9 6';
        gg.appendChild(svgEl('path', shaftAttrs));
        appendEndCapSVG(gg, geom.srcPt.x, geom.srcPt.y, geom.srcPt.ux, geom.srcPt.uy, ge.sourceEnd, colors.srcHead, 1.25);
        appendEndCapSVG(gg, geom.tgtPt.x, geom.tgtPt.y, geom.tgtPt.ux, geom.tgtPt.uy, ge.targetEnd, colors.tgtHead, 1.25);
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

  /* --- 60/120 FPS Incremental rAF DOM Update During Drag (Zero DOM Rebuild!) --- */
  scheduleIncrementalDragUpdate(movedNodeIds, movedGroupIds = []) {
    if (!this._pendingDragMoved) this._pendingDragMoved = { nodes: new Set(), groups: new Set(), resized: new Set() };
    for (const id of movedNodeIds) this._pendingDragMoved.nodes.add(id);
    for (const gid of movedGroupIds) this._pendingDragMoved.groups.add(gid);
    // Blocks follow their members: re-fit any block whose member just moved
    const owners = new Set();
    const nodeMap = this._dragNodeMap || new Map(this.graph.nodes.map(n => [n.id, n]));
    for (const id of movedNodeIds) { const n = nodeMap.get(id); if (n && n.groupId && !movedGroupIds.includes(n.groupId)) owners.add(n.groupId); }
    for (const gid of this.fitGroupsToMembers(owners)) { this._pendingDragMoved.groups.add(gid); this._pendingDragMoved.resized.add(gid); }
    if (this._dragRaf) return;
    this._dragRaf = requestAnimationFrame(() => {
      this._dragRaf = null;
      this.flushIncrementalDragUpdate();
    });
  }

  flushIncrementalDragUpdate() {
    const batch = this._pendingDragMoved;
    this._pendingDragMoved = null;
    if (!batch) return;
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));

    // 1. Move / live-resize group containers (frame always hugs its members)
    const gctx = { dark: this.isDark(), mono: !!this.graph.monochrome, canvasBg: this.isDark() ? '#141b17' : '#fafbf8' };
    for (const gid of batch.groups) {
      const grp = (this.graph.groups || []).find(g => g.id === gid);
      const old = this._domGroups.get(gid);
      if (!grp || !old) continue;
      if (batch.resized && batch.resized.has(gid)) {
        const { gg } = this._buildGroupEl(grp, gctx);
        old.replaceWith(gg);
        this._domGroups.set(gid, gg);
      } else old.setAttribute('transform', `translate(${(grp.x || 0).toFixed(2)},${(grp.y || 0).toFixed(2)})`);
    }

    // 2. Move node <g> transforms directly
    const affectedEdgeIds = new Set();
    for (const nid of batch.nodes) {
      const n = nodeMap.get(nid);
      const ng = this._domNodes.get(nid);
      if (n && ng) ng.setAttribute('transform', `translate(${n.x.toFixed(2)},${n.y.toFixed(2)})`);
      const inc = this._incidentEdges.get(nid);
      if (inc) for (const eid of inc) affectedEdgeIds.add(eid);
    }

    // 3. Update any complex shell containing a moved node
    for (const [cid, entry] of this._domComplexes) {
      if (!entry.cpx.memberIds.some(id => batch.nodes.has(id))) continue;
      const members = entry.cpx.memberIds.map(id => nodeMap.get(id)).filter(Boolean);
      if (members.length < 2) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const m of members) {
        const sz = getNodeSize(m);
        minX = Math.min(minX, m.x - sz.w / 2); maxX = Math.max(maxX, m.x + sz.w / 2);
        minY = Math.min(minY, m.y - sz.h / 2); maxY = Math.max(maxY, m.y + sz.h / 2);
      }
      const x = minX - 11, y = minY - 19, w = (maxX - minX) + 22, h = (maxY - minY) + 28, cx = x + w / 2;
      entry.shell.setAttribute('x', x.toFixed(2));
      entry.shell.setAttribute('y', y.toFixed(2));
      entry.shell.setAttribute('width', w.toFixed(2));
      entry.shell.setAttribute('height', h.toFixed(2));
      entry.pillRect.setAttribute('x', (cx - entry.pillW / 2).toFixed(2));
      entry.pillRect.setAttribute('y', (y - 9.5).toFixed(2));
      entry.pillText.setAttribute('x', cx.toFixed(2));
      entry.pillText.setAttribute('y', (y + 3).toFixed(2));
      for (let i = 0; i < entry.clasps.length && i < members.length - 1; i++) {
        entry.clasps[i].setAttribute('cx', ((members[i].x + members[i + 1].x) / 2).toFixed(2));
        entry.clasps[i].setAttribute('cy', ((members[i].y + members[i + 1].y) / 2).toFixed(2));
      }
    }

    // 4. Recompute geometry ONLY for incident edges!
    const visibleNodes = this.graph.nodes;
    for (const eid of affectedEdgeIds) {
      const rec = this._domEdges.get(eid);
      if (!rec) continue;
      const geom = computeEdgeGeometry(rec.edge, nodeMap, visibleNodes, rec.pIdx, rec.pLen, null, []);
      if (!geom) continue;
      rec.hit.setAttribute('d', geom.d);
      rec.shaft.setAttribute('d', geom.d);
      rec.capsG.innerHTML = '';
      appendEndCapSVG(rec.capsG, geom.srcPt.x, geom.srcPt.y, geom.srcPt.ux, geom.srcPt.uy, rec.edge.sourceEnd, rec.colors.srcHead);
      appendEndCapSVG(rec.capsG, geom.tgtPt.x, geom.tgtPt.y, geom.tgtPt.ux, geom.tgtPt.uy, rec.edge.targetEnd, rec.colors.tgtHead);
      if (rec.unkG) rec.unkG.setAttribute('transform', `translate(${geom.mid.x.toFixed(2)},${geom.mid.y.toFixed(2)})`);
      if (rec.lblG) {
        const ly = rec.edge.unknown ? geom.mid.y + 20 : geom.mid.y;
        rec.lblG.setAttribute('transform', `translate(${geom.mid.x.toFixed(2)},${ly.toFixed(2)})`);
      }
    }
  }

  applyViewportTransform() {
    const vp = this.q('viewport');
    if (vp) vp.setAttribute('transform', `translate(${this.view.x.toFixed(2)},${this.view.y.toFixed(2)}) scale(${this.view.scale.toFixed(4)})`);
  }

  panZoomToNode(node, targetScale = 1.15) {
    const svg = this.q('svg');
    if (!svg || !node) return;
    const rect = svg.getBoundingClientRect();
    const sc = Math.max(this.view.scale, targetScale);
    const target = { x: rect.width / 2 - node.x * sc, y: rect.height / 2 - node.y * sc, scale: sc };
    const s = { ...this.view }, t0 = performance.now();
    const step = now => {
      const p = Math.min(1, (now - t0) / 240), e = 1 - Math.pow(1 - p, 3);
      this.view.x = s.x + (target.x - s.x) * e;
      this.view.y = s.y + (target.y - s.y) * e;
      this.view.scale = s.scale + (target.scale - s.scale) * e;
      this.applyViewportTransform();
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  fitToView(smooth = false) {
    const svg = this.q('svg');
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (!this.graph.nodes.length && !(this.graph.groups || []).length) {
      this.view = { x: rect.width / 2, y: rect.height / 2, scale: 1 };
      this.applyViewportTransform();
      return;
    }
    const legendContent = this.q('legendContent');
    if (rect.width < 600 && legendContent && !this._userToggledLegend) {
      legendContent.style.display = 'none';
      const arr = this.q('legendArrow'); if (arr) arr.textContent = '▸';
    }
    const legendBox = legendContent?.parentElement;
    const padTop = 58, padBottom = (legendBox ? legendBox.offsetHeight : 36) + 24, padX = 48;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of this.graph.nodes) {
      const sz = getNodeSize(n);
      x0 = Math.min(x0, n.x - sz.w / 2 - 20); x1 = Math.max(x1, n.x + sz.w / 2 + 20);
      y0 = Math.min(y0, n.y - sz.h / 2 - 30); y1 = Math.max(y1, n.y + sz.h / 2 + 20);
    }
    if (this.activeLayout === 'subcellular_lanes' && this.lastSubcellBands?.length) {
      for (const b of this.lastSubcellBands) {
        x0 = Math.min(x0, b.x0 - 16); x1 = Math.max(x1, b.x1 + 16);
        y0 = Math.min(y0, b.y0 - 16); y1 = Math.max(y1, b.y1 + 16);
      }
    } else {
      for (const g of (this.graph.groups || [])) {
        const w = g.w || 220, h = g.h || 120;
        x0 = Math.min(x0, (g.x || 0) - w / 2 - 20); x1 = Math.max(x1, (g.x || 0) + w / 2 + 20);
        y0 = Math.min(y0, (g.y || 0) - h / 2 - 20); y1 = Math.max(y1, (g.y || 0) + h / 2 + 20);
      }
    }
    const availW = Math.max(120, rect.width - padX * 2);
    const availH = Math.max(120, rect.height - padTop - padBottom);
    const scale = Math.min(1.22, Math.max(0.24, Math.min(availW / Math.max(120, x1 - x0), availH / Math.max(100, y1 - y0))));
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

  /* --- Pan, Zoom, Marquee Multi-Select & Rigid Drag --- */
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
    if (ev.ctrlKey || ev.metaKey) {
      if (this.multiSelectedIds.has(node.id)) this.multiSelectedIds.delete(node.id);
      else {
        if (this.selectedType === 'node' && this.selectedId && this.selectedId !== node.id) this.multiSelectedIds.add(this.selectedId);
        this.multiSelectedIds.add(node.id);
      }
      this.updateMultiBarUI();
      this.renderSVG();
      return;
    }
    if (this.connectMode || ev.shiftKey) { this.startEdgeDrag(ev, node); return; }
    const startW = this.clientToWorld(ev.clientX, ev.clientY);
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    let batchMembers = null;
    if (this.multiSelectedIds.has(node.id) && this.multiSelectedIds.size >= 2) {
      batchMembers = [...this.multiSelectedIds].map(id => nodeMap.get(id)).filter(Boolean).map(n => ({ n, ox: n.x - startW.x, oy: n.y - startW.y }));
    } else {
      const cpx = getNodeComplex(this.graph, node.id);
      if (cpx) batchMembers = (cpx.memberIds || []).map(id => nodeMap.get(id)).filter(Boolean).map(n => ({ n, ox: n.x - startW.x, oy: n.y - startW.y }));
    }
    this.dragState = { kind: 'node', node, batchMembers, sx: ev.clientX, sy: ev.clientY, ox: node.x - startW.x, oy: node.y - startW.y, moved: false };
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

  drawMarqueeBox(x1, y1, x2, y2) {
    const layer = this.q('layerDraft');
    layer.innerHTML = '';
    const rx = Math.min(x1, x2), ry = Math.min(y1, y2), rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
    layer.appendChild(svgEl('rect', {
      class: 'ppath-marquee-rect',
      x: rx.toFixed(1), y: ry.toFixed(1), width: rw.toFixed(1), height: rh.toFixed(1),
      rx: 6, ry: 6, fill: 'rgba(16,185,129,0.12)', stroke: '#10b981', 'stroke-width': 1.8 / Math.max(0.4, this.view.scale), 'stroke-dasharray': '6 3', 'pointer-events': 'none'
    }));
  }

  onStagePointerDown(ev) {
    if (ev.button !== 0) return;
    if (this.marqueeMode || ev.altKey) {
      const p = this.clientToWorld(ev.clientX, ev.clientY);
      this.dragState = { kind: 'marquee', sx: ev.clientX, sy: ev.clientY, wx0: p.x, wy0: p.y, wx1: p.x, wy1: p.y, moved: false };
      this._bindDragWindow();
      return;
    }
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
    } else if (ds.kind === 'marquee') {
      if (Math.hypot(ev.clientX - ds.sx, ev.clientY - ds.sy) > 3) ds.moved = true;
      const w = this.clientToWorld(ev.clientX, ev.clientY);
      ds.wx1 = w.x; ds.wy1 = w.y;
      this.drawMarqueeBox(ds.wx0, ds.wy0, ds.wx1, ds.wy1);
    } else if (ds.kind === 'node') {
      if (Math.hypot(ev.clientX - ds.sx, ev.clientY - ds.sy) > 4) ds.moved = true;
      if (ds.moved) {
        const w = this.clientToWorld(ev.clientX, ev.clientY);
        if (ds.batchMembers && ds.batchMembers.length >= 2) {
          const movedIds = [];
          for (const m of ds.batchMembers) {
            m.n.x = Math.round(w.x + m.ox); m.n.y = Math.round(w.y + m.oy); m.n.pinned = true;
            movedIds.push(m.n.id);
          }
          this.scheduleIncrementalDragUpdate(movedIds);
        } else {
          ds.node.x = Math.round(w.x + ds.ox); ds.node.y = Math.round(w.y + ds.oy); ds.node.pinned = true;
          this.scheduleIncrementalDragUpdate([ds.node.id]);
        }
      }
    } else if (ds.kind === 'complex') {
      if (Math.hypot(ev.clientX - ds.sx, ev.clientY - ds.sy) > 4) ds.moved = true;
      if (ds.moved) {
        const w = this.clientToWorld(ev.clientX, ev.clientY);
        const movedIds = [];
        for (const m of ds.members) {
          m.n.x = Math.round(w.x + m.ox); m.n.y = Math.round(w.y + m.oy); m.n.pinned = true;
          movedIds.push(m.n.id);
        }
        this.scheduleIncrementalDragUpdate(movedIds);
      }
    } else if (ds.kind === 'group') {
      if (Math.hypot(ev.clientX - ds.sx, ev.clientY - ds.sy) > 4) ds.moved = true;
      if (ds.moved) {
        const w = this.clientToWorld(ev.clientX, ev.clientY);
        ds.grp.x = Math.round(w.x + ds.ox); ds.grp.y = Math.round(w.y + ds.oy); ds.grp.pinned = true;
        const movedIds = [];
        for (const m of ds.members) { m.n.x = Math.round(w.x + m.ox); m.n.y = Math.round(w.y + m.oy); movedIds.push(m.n.id); }
        this.scheduleIncrementalDragUpdate(movedIds, [ds.grp.id]);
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
    if (this._dragRaf) { cancelAnimationFrame(this._dragRaf); this._dragRaf = null; }
    this.flushIncrementalDragUpdate();
    const ds = this.dragState; this.dragState = null;
    if (!ds) return;
    if (ds.kind === 'pan' && !ds.moved) {
      this.multiSelectedIds.clear();
      this.updateMultiBarUI();
      this.closeInspector();
    } else if (ds.kind === 'marquee') {
      this.q('layerDraft').innerHTML = '';
      if (ds.moved) {
        const x0 = Math.min(ds.wx0, ds.wx1), x1 = Math.max(ds.wx0, ds.wx1);
        const y0 = Math.min(ds.wy0, ds.wy1), y1 = Math.max(ds.wy0, ds.wy1);
        this.multiSelectedIds.clear();
        for (const n of this.graph.nodes) {
          if (n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1) this.multiSelectedIds.add(n.id);
        }
        if (this.multiSelectedIds.size === 1) {
          const onlyId = [...this.multiSelectedIds][0];
          this.multiSelectedIds.clear();
          this.selectItem('node', onlyId);
        } else {
          this.updateMultiBarUI();
          this.renderSVG();
          if (this.multiSelectedIds.size >= 2) this.showToast(`已框选 ${this.multiSelectedIds.size} 个因子 · 按 G 可一键粘合为蛋白复合体`);
        }
      }
    } else if (ds.kind === 'complex') {
      if (ds.moved) {
        const gids = this.fitGroupsToMembers(new Set(ds.members.map(m => m.n.groupId).filter(Boolean)));
        this.renderSVG(); this.commitChange(); this.settleBlocksAfterManualEdit(gids, ds.members.map(m => m.n.id));
        this.showToast(`已整体移动复合体「${ds.cpx.name}」`);
      }
      else this.selectItem('complex', ds.cpx.id);
    } else if (ds.kind === 'group') {
      if (ds.moved) { this.renderSVG(); this.commitChange(); this.settleBlocksAfterManualEdit([ds.grp.id]); this.showToast(`已整体移动区块「${ds.grp.title}」`); }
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
      }
    } else if (ds.kind === 'node') {
      if (ds.moved) {
        const movedNodes = (ds.batchMembers && ds.batchMembers.length >= 2) ? ds.batchMembers.map(m => m.n) : [ds.node];
        const gids = this.fitGroupsToMembers(new Set(movedNodes.map(n => n.groupId).filter(Boolean)));
        this.renderSVG(); this.commitChange(); this.settleBlocksAfterManualEdit(gids, movedNodes.map(n => n.id));
      }
      else {
        this.multiSelectedIds.clear();
        this.updateMultiBarUI();
        this.selectItem('node', ds.node.id);
      }
    } else if (ds.kind === 'edge') {
      this.q('layerDraft').innerHTML = '';
      const w = this.clientToWorld(ev.clientX, ev.clientY);
      const target = this.graph.nodes.find(n => { const sz = getNodeSize(n); return Math.abs(w.x - n.x) <= sz.w / 2 + 10 && Math.abs(w.y - n.y) <= sz.h / 2 + 10; });
      if (target) {
        const cfg = this.readFormConfig();
        const edge = { id: uid('e'), source: ds.srcNode.id, target: target.id, sourceEnd: cfg.sourceEnd, targetEnd: cfg.targetEnd, style: cfg.style, unknown: cfg.unknown, label: '', note: '', sourceRef: '', evidenceTier: '', mechanism: '' };
        this.graph.edges.push(edge);
        this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
        this.selectItem('edge', edge.id);
      }
    }
  }

  /* --- Literature Provenance & Conflict Detection + View Snapshots --- */
  getDistinctPapers() {
    const map = new Map();
    for (const e of this.graph.edges) {
      const ref = (e.sourceRef || '').trim();
      if (ref) map.set(ref, (map.get(ref) || 0) + 1);
    }
    return [...map.entries()].map(([ref, count]) => ({ ref, count }));
  }

  detectRegulatoryConflicts() {
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const byPair = new Map();
    for (const e of this.graph.edges) {
      const u = nodeMap.get(e.source)?.label, v = nodeMap.get(e.target)?.label;
      if (!u || !v) continue;
      const key = `${u.toLowerCase()}->${v.toLowerCase()}`;
      if (!byPair.has(key)) byPair.set(key, { u, v, pro: [], inh: [] });
      if (e.targetEnd === 'arrow') byPair.get(key).pro.push(e);
      else if (e.targetEnd === 'bar') byPair.get(key).inh.push(e);
    }
    const conflicts = [];
    for (const item of byPair.values()) {
      if (item.pro.length && item.inh.length) conflicts.push(item);
    }
    return conflicts;
  }

  renderProvenancePopover() {
    const pop = this.q('provPopover');
    const papers = this.getDistinctPapers();
    const conflicts = this.detectRegulatoryConflicts();
    pop.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong style="font-size:12.5px;">📚 文献溯源图层 (${papers.length})</strong>
        <button class="ppath-mini-del" data-prov-close="1">✕</button>
      </div>
      ${conflicts.length ? `<div style="background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.35);border-radius:7px;padding:6px 8px;margin-bottom:7px;font-size:11px;color:#dc2626;">
        <strong>⚡ 检测到 ${conflicts.length} 处文献调控冲突：</strong>
        ${conflicts.map(c => `<div style="margin-top:2px;">• <b>${escapeHtml(c.u)} → ${escapeHtml(c.v)}</b>：促进 (${escapeHtml(c.pro.map(e => e.sourceRef || '未注').join(','))}) vs 抑制 (${escapeHtml(c.inh.map(e => e.sourceRef || '未注').join(','))})</div>`).join('')}
      </div>` : ''}
      ${papers.length ? `
        <div class="ppath-list-item ${!this.activePaperFilter ? 'ppath-selected' : ''}" data-paper="">
          <span class="ppath-item-main" style="font-weight:700;">🌐 显示全部文献通路</span>
          <span class="ppath-item-tag">${this.graph.edges.length}条</span>
        </div>
        ${papers.map(p => `
          <div class="ppath-list-item ${this.activePaperFilter === p.ref ? 'ppath-selected' : ''}" data-paper="${escapeHtml(p.ref)}" style="margin-top:3px;">
            <span class="ppath-item-main">📄 ${escapeHtml(p.ref)}</span>
            <span class="ppath-item-tag">${p.count}条</span>
          </div>`).join('')}
      ` : '<div style="font-size:11.5px;color:var(--pp-text-muted);line-height:1.5;">点击任意调控边，在右侧面板填写「文献来源（如 Wang 2023）」，即可在此按论文分层高亮与对比冲突。</div>'}
    `;
    pop.querySelector('[data-prov-close]').onclick = () => { pop.style.display = 'none'; };
    pop.querySelectorAll('[data-paper]').forEach(el => {
      el.onclick = () => {
        this.activePaperFilter = el.dataset.paper || '';
        this.applyPrefsUI();
        this.renderProvenancePopover();
        this.renderSVG();
      };
    });
  }

  renderSnapshotsPopover() {
    const pop = this.q('snapPopover');
    if (!this.graph.snapshots) this.graph.snapshots = [];
    const snaps = this.graph.snapshots;
    pop.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong style="font-size:12.5px;">📸 聚焦与排版视角快照 (${snaps.length})</strong>
        <button class="ppath-mini-del" data-snap-close="1">✕</button>
      </div>
      <div style="display:flex;gap:5px;margin-bottom:7px;">
        <input type="text" class="ppath-input" data-role="snapNameInput" placeholder="快照名，如 以WUS为主核" style="flex:1;height:26px !important;min-height:26px !important;" />
        <button class="ppath-btn ppath-btn-primary" data-role="btnSaveSnap" style="height:26px !important;min-height:26px !important;">💾 保存</button>
      </div>
      <div>
        ${snaps.length ? snaps.map(s => `
          <div class="ppath-list-item" data-snap-id="${s.id}" style="margin-bottom:4px;">
            <span class="ppath-item-main" style="font-weight:600;">🎯 ${escapeHtml(s.name)} <small style="color:var(--pp-text-muted);font-weight:400;">· ${escapeHtml(LAYOUT_META[s.layoutMode]?.short || '智能')}</small></span>
            <button class="ppath-mini-del" data-snap-del="${s.id}">✕</button>
          </div>`).join('') : '<div style="font-size:11px;color:var(--pp-text-muted);">可将不同的主核聚焦组合、亚细胞视图或文献过滤状态保存为快照，组会汇报一键切换。</div>'}
      </div>
    `;
    pop.querySelector('[data-snap-close]').onclick = () => { pop.style.display = 'none'; };
    pop.querySelector('[data-role="btnSaveSnap"]').onclick = () => {
      const inp = pop.querySelector('[data-role="snapNameInput"]');
      const focusNodes = this.graph.nodes.filter(n => getNodeFocusLevel(n) > 0);
      const defaultName = focusNodes.length ? `聚焦 ${focusNodes.map(n => n.label).slice(0, 2).join('/')}` : `${LAYOUT_META[this.activeLayout]?.short || '全局'}视角 ${snaps.length + 1}`;
      const name = inp.value.trim() || defaultName;
      const focusById = {};
      for (const n of this.graph.nodes) if (getNodeFocusLevel(n) > 0) focusById[n.id] = getNodeFocusLevel(n);
      snaps.push({
        id: uid('snap'),
        name,
        layoutMode: this.graph.layoutMode,
        focusHighlighted: this.focusHighlighted,
        activePaperFilter: this.activePaperFilter,
        focusById,
      });
      this.commitChange();
      this.applyPrefsUI();
      this.renderSnapshotsPopover();
      this.showToast(`📸 已保存视角快照「${name}」`);
    };
    pop.querySelectorAll('[data-snap-id]').forEach(el => {
      el.onclick = ev => {
        if (ev.target.dataset?.snapDel) return;
        const s = snaps.find(x => x.id === el.dataset.snapId);
        if (!s) return;
        this.graph.layoutMode = s.layoutMode || 'auto';
        this.focusHighlighted = !!s.focusHighlighted;
        this.activePaperFilter = s.activePaperFilter || '';
        for (const n of this.graph.nodes) {
          setNodeFocusLevel(n, s.focusById?.[n.id] || 0);
          n.pinned = !!n.locked;
        }
        this.commitChange();
        this.applyPrefsUI();
        this.renderManageLists();
        this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
        this.showToast(`📸 已切换至视角「${s.name}」`);
      };
    });
    pop.querySelectorAll('[data-snap-del]').forEach(btn => {
      btn.onclick = ev => {
        ev.stopPropagation();
        this.graph.snapshots = snaps.filter(x => x.id !== btn.dataset.snapDel);
        this.commitChange();
        this.applyPrefsUI();
        this.renderSnapshotsPopover();
      };
    });
  }

  /* --- Ctrl+F Canvas Search --- */
  toggleCanvasSearch(forceOpen = null) {
    const bar = this.q('searchFloat');
    const open = forceOpen !== null ? forceOpen : bar.style.display === 'none';
    bar.style.display = open ? 'flex' : 'none';
    if (open) {
      const inp = this.q('canvasSearchInput');
      inp.focus(); inp.select();
      this.runCanvasSearch(inp.value, false);
    } else {
      this.searchMatches = [];
      this.renderSVG();
    }
  }

  runCanvasSearch(query, jump = true) {
    const q = (query || '').trim().toLowerCase();
    if (!q) {
      this.searchMatches = [];
      this.q('canvasSearchCount').textContent = '0/0';
      this.renderSVG();
      return;
    }
    this.searchMatches = this.graph.nodes.filter(n =>
      n.label.toLowerCase().includes(q)
      || (n.note || '').toLowerCase().includes(q)
      || (n.geneInfo?.tair_id || '').toLowerCase().includes(q)
      || (n.geneInfo?.protein_name_zh || '').toLowerCase().includes(q)
    );
    this.searchIdx = 0;
    this.q('canvasSearchCount').textContent = this.searchMatches.length ? `1/${this.searchMatches.length}` : '0/0';
    this.renderSVG();
    if (jump && this.searchMatches.length) this.focusSearchMatch(0);
  }

  focusSearchMatch(idx) {
    if (!this.searchMatches.length) return;
    this.searchIdx = ((idx % this.searchMatches.length) + this.searchMatches.length) % this.searchMatches.length;
    this.q('canvasSearchCount').textContent = `${this.searchIdx + 1}/${this.searchMatches.length}`;
    const target = this.searchMatches[this.searchIdx];
    this.selectItem('node', target.id);
    this.panZoomToNode(target, 1.16);
  }

  /* --- Inspector, Complex Operations & Merge/Split Bridge --- */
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
    keepNode.pinned = !!keepNode.locked;
    this.commitChange(); this.syncSideViews();
    this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
    this.selectItem('node', keepNode.id);
    this.showToast(`🔗 已将「${keepNode.label}」合并为跨区块共享桥接节点`);
  }

  splitBridgeNode(bridgeNode) {
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const incident = this.graph.edges.filter(e => e.source === bridgeNode.id || e.target === bridgeNode.id);
    const scopes = new Set();
    for (const e of incident) {
      const other = nodeMap.get(e.source === bridgeNode.id ? e.target : e.source);
      if (other) scopes.add(other.groupId || null);
    }
    const scopeList = [...scopes];
    if (scopeList.length < 2) { this.showToast('当前节点未连接多个不同区块'); return; }
    bridgeNode.groupId = scopeList[0];
    bridgeNode.pinned = !!bridgeNode.locked;
    const clones = new Map([[scopeList[0], bridgeNode]]);
    for (let i = 1; i < scopeList.length; i++) {
      const sc = scopeList[i];
      const clone = { ...JSON.parse(JSON.stringify(bridgeNode)), id: uid('n'), groupId: sc, pinned: false };
      this.graph.nodes.push(clone);
      clones.set(sc, clone);
    }
    for (const e of incident) {
      const other = nodeMap.get(e.source === bridgeNode.id ? e.target : e.source);
      const targetClone = clones.get(other ? (other.groupId || null) : scopeList[0]) || bridgeNode;
      if (e.source === bridgeNode.id) e.source = targetClone.id;
      if (e.target === bridgeNode.id) e.target = targetClone.id;
    }
    this.commitChange(); this.syncSideViews();
    this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
    this.selectItem('node', bridgeNode.id);
    this.showToast(`✂️ 已拆回 ${scopeList.length} 个独立表示节点`);
  }

  glueNodesIntoComplex(nodeIds, customName = '', orientation = 'horizontal') {
    if (!Array.isArray(this.graph.complexes)) this.graph.complexes = [];
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const uniqueIds = [];
    for (const id of nodeIds) if (nodeMap.has(id) && !uniqueIds.includes(id)) uniqueIds.push(id);
    if (uniqueIds.length < 2) { this.showToast('请至少选择 2 个不同的因子进行粘合'); return null; }

    const existing = this.graph.complexes.filter(c => c.memberIds.some(id => uniqueIds.includes(id)));
    const mergedIds = [...uniqueIds];
    for (const ec of existing) for (const id of ec.memberIds) if (nodeMap.has(id) && !mergedIds.includes(id)) mergedIds.push(id);
    const targetGroupId = nodeMap.get(mergedIds[0]).groupId || null;
    for (const id of mergedIds) { nodeMap.get(id).groupId = targetGroupId; nodeMap.get(id).pinned = !!nodeMap.get(id).locked; }

    const reuseId = existing[0]?.id || uid('cpx');
    const reuseOri = orientation || existing[0]?.orientation || 'horizontal';
    const defaultName = mergedIds.map(id => nodeMap.get(id).label).join('–');
    const finalName = (customName || '').trim() || (existing.length === 1 && existing[0].name && mergedIds.length === existing[0].memberIds.length ? existing[0].name : defaultName);

    this.graph.complexes = this.graph.complexes.filter(c => !existing.includes(c));
    const cpx = { id: reuseId, name: finalName, memberIds: mergedIds, orientation: reuseOri, note: existing[0]?.note || '' };
    this.graph.complexes.push(cpx);
    pruneComplexes(this.graph);
    this.multiSelectedIds.clear();
    this.updateMultiBarUI();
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
      const inferredLane = SUBCELL_LANE_MAP[inferNodeSubcellLane({ ...n, subcell: null })]?.short || '细胞质';
      const subcellOpts = `<option value="" ${!n.subcell ? 'selected' : ''}>自动推断 (${escapeHtml(inferredLane)})</option>`
        + SUBCELL_LANES.map(l => `<option value="${l.key}" ${n.subcell === l.key ? 'selected' : ''}>🧬 ${escapeHtml(l.short)}</option>`).join('');
      const hasNote = this.host.hasVaultNote ? this.host.hasVaultNote(n.label) : false;
      const gi = n.geneInfo;

      const sameNameOthers = this.graph.nodes.filter(x => x.id !== n.id && x.label.toLowerCase() === n.label.toLowerCase());
      const dupCardHtml = sameNameOthers.length ? `
        <div class="ppath-mini-gene-card" style="border-color:var(--pp-accent);">
          <div style="font-weight:700;color:var(--pp-accent);margin-bottom:4px;">🔗 检测到 ${sameNameOthers.length} 处同名因子</div>
          ${sameNameOthers.map(o => {
            const loc = o.groupId && gMap.has(o.groupId) ? `📦 ${gMap.get(o.groupId).title}` : '自由画布';
            return `<div style="display:flex;align-items:center;justify-content:space-between;gap:5px;margin-top:4px;">
              <span style="color:var(--pp-text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">位于：${escapeHtml(loc)}</span>
              <button class="ppath-btn ppath-btn-primary" data-merge-id="${o.id}" style="height:23px !important;min-height:23px !important;font-size:10.5px !important;padding:0 7px !important;">合并桥接</button>
            </div>`;
          }).join('')}
        </div>` : '';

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
          <button class="ppath-btn" data-ins="splitBridge" style="height:23px !important;min-height:23px !important;font-size:10.5px !important;padding:0 7px !important;">✂️ 拆回独立</button>
        </div>` : '';

      const geneMiniCard = gi ? `
        <div class="ppath-mini-gene-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px;">
            <strong style="color:var(--pp-accent)">${escapeHtml(gi.tair_id || '')}</strong>
            <span style="font-size:10px;color:var(--pp-text-muted);">${escapeHtml(gi.top_organ_zh || '')}${gi.max_tpm ? ` (${gi.max_tpm} TPM)` : ''}</span>
          </div>
          <div style="color:var(--pp-text-primary);font-weight:600;margin-bottom:2px;">${escapeHtml(gi.protein_name_zh || '')}</div>
          <div style="font-size:10px;color:var(--pp-text-muted);">${[gi.top_root_celltype ? `根:${gi.top_root_celltype}` : '', gi.top_leaf_celltype ? `叶:${gi.top_leaf_celltype}` : '', gi.top_flower_celltype ? `花:${gi.top_flower_celltype}` : ''].filter(Boolean).map(escapeHtml).join(' · ')}</div>
        </div>` : '';

      const lv = getNodeFocusLevel(n);
      const curPtms = new Set(n.ptms || []);
      const ptmChipsHtml = Object.values(PTM_SPECS).map(sp => {
        const on = curPtms.has(sp.key);
        return `<button type="button" class="ppath-ptm-chip ${on ? 'ppath-active' : ''}" data-ptm="${sp.key}" style="${on ? `background:${sp.fill};color:#fff;border-color:${sp.fill};` : ''}" title="${escapeHtml(sp.name)}">${sp.key === 'deg' ? '⊗降解' : '+' + sp.short}</button>`;
      }).join('');

      const myCpx = getNodeComplex(this.graph, n.id);
      const otherCandidates = this.graph.nodes.filter(x => x.id !== n.id && (!myCpx || !myCpx.memberIds.includes(x.id)));
      const cpxCandOpts = otherCandidates.map(x => `<option value="${x.id}">${escapeHtml(x.label)}</option>`).join('');
      const complexCardHtml = myCpx ? `
        <div class="ppath-mini-gene-card" style="border-color:#7c5ce0;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:5px;margin-bottom:4px;">
            <strong style="color:#7c5ce0;">🧩 ${escapeHtml(myCpx.name)}</strong>
            <div style="display:flex;gap:4px;">
              <button class="ppath-btn" data-ins="cpxEdit" style="height:22px !important;min-height:22px !important;font-size:10px !important;padding:0 6px !important;">编辑</button>
              <button class="ppath-btn" data-ins="cpxOrient" style="height:22px !important;min-height:22px !important;font-size:10px !important;padding:0 6px !important;">${myCpx.orientation === 'vertical' ? '↕ 竖排' : '⇄ 横排'}</button>
            </div>
          </div>
          ${otherCandidates.length ? `<div style="display:flex;gap:4px;margin-bottom:5px;">
            <select class="ppath-select" data-ins="cpxAddSel" style="flex:1;height:24px !important;font-size:11px !important;">${cpxCandOpts}</select>
            <button class="ppath-btn ppath-btn-primary" data-ins="cpxAddBtn" style="height:24px !important;min-height:24px !important;font-size:10.5px !important;padding:0 7px !important;">+ 粘入</button>
          </div>` : ''}
          <div style="display:flex;gap:5px;">
            <button class="ppath-btn" data-ins="cpxLeave" style="flex:1;height:22px !important;min-height:22px !important;font-size:10.5px !important;">移出</button>
            <button class="ppath-btn ppath-btn-danger" data-ins="cpxDissolve" style="flex:1;height:22px !important;min-height:22px !important;font-size:10.5px !important;">🔓 解散</button>
          </div>
        </div>` : (otherCandidates.length ? `
        <div class="ppath-mini-gene-card" style="border-color:rgba(124,92,224,0.45);">
          <div style="font-weight:700;color:#7c5ce0;margin-bottom:4px;">🧩 粘合为蛋白复合体</div>
          <div style="display:flex;gap:4px;">
            <select class="ppath-select" data-ins="cpxGlueSel" style="flex:1;height:24px !important;font-size:11px !important;">${cpxCandOpts}</select>
            <button class="ppath-btn ppath-btn-primary" data-ins="cpxGlueBtn" style="height:24px !important;min-height:24px !important;font-size:10.5px !important;padding:0 8px !important;">🔗 粘合</button>
          </div>
        </div>` : '');

      box.innerHTML = `
        <div class="ppath-inspector-head"><div class="ppath-inspector-title">🧬 编辑调控因子</div><button class="ppath-mini-del" data-ins="close">✕</button></div>
        <div class="ppath-field-col" style="margin-bottom:7px;">
          <label class="ppath-field-label">🎯 聚焦重点等级（等级越高越居整体中心）</label>
          <div class="ppath-segmented" data-ins="focusLevelSeg">
            <button type="button" class="ppath-seg-btn ${lv === 0 ? 'ppath-active' : ''}" data-flv="0">普通</button>
            <button type="button" class="ppath-seg-btn ${lv === 1 ? 'ppath-active' : ''}" data-flv="1" style="${lv === 1 ? 'background:#d97706 !important;' : ''}">★ 1级</button>
            <button type="button" class="ppath-seg-btn ${lv === 2 ? 'ppath-active' : ''}" data-flv="2" style="${lv === 2 ? 'background:#ea580c !important;' : ''}">★★ 2级</button>
            <button type="button" class="ppath-seg-btn ${lv === 3 ? 'ppath-active' : ''}" data-flv="3" style="${lv === 3 ? 'background:#dc2626 !important;' : ''}">★★★ 主核</button>
          </div>
        </div>
        <div class="ppath-field-col" style="margin-bottom:7px;">
          <label class="ppath-field-label">⚗️ 蛋白翻译后修饰 / 状态角标</label>
          <div class="ppath-ptm-bar" data-ins="ptmBar">${ptmChipsHtml}</div>
        </div>
        ${complexCardHtml}
        ${dupCardHtml}
        ${bridgeCardHtml}
        ${geneMiniCard}
        <div class="ppath-field-col" style="margin-bottom:6px;"><label class="ppath-field-label">名称</label><input type="text" class="ppath-input" data-ins="label" value="${escapeHtml(n.label)}" /></div>
        <div class="ppath-field-row">
          <div class="ppath-field-col"><label class="ppath-field-label">类别</label><select class="ppath-select" data-ins="type">${typeOpts}</select></div>
          <div class="ppath-field-col"><label class="ppath-field-label">亚细胞区室</label><select class="ppath-select" data-ins="subcell">${subcellOpts}</select></div>
        </div>
        <div class="ppath-field-col" style="margin-bottom:6px;"><label class="ppath-field-label">所属区块</label><select class="ppath-select" data-ins="groupId">${groupOpts}</select></div>
        <label class="ppath-checkbox-row"><input type="checkbox" data-ins="italic" ${n.italic ? 'checked' : ''} /><span>斜体显示（如 <i>FT</i>）</span></label>
        <label class="ppath-checkbox-row" style="margin-bottom:6px;"><input type="checkbox" data-ins="pinned" ${n.locked ? 'checked' : ''} /><span>🔒 固定坐标（重排 / 切换排版时保持不动）</span></label>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">文献注释 / 基因 ID</label><textarea class="ppath-textarea" data-ins="note" rows="2" placeholder="如 AT1G65480...">${escapeHtml(n.note || '')}</textarea></div>
        <button class="ppath-btn" data-ins="atLookup" style="width:100%;margin-bottom:5px;">🔬 ${gi ? '查看根/叶/花单细胞图谱' : '查拟南芥基因档案 (AtGeneAtlas)'}</button>
        ${this.host.openOrCreateGeneNote ? `<button class="ppath-btn" data-ins="openNote" style="width:100%;margin-bottom:6px;">${hasNote ? '📖 打开基因笔记 [[' + escapeHtml(n.label) + ']]' : '📝 创建基因笔记 [[' + escapeHtml(n.label) + ']]'}</button>` : ''}
        <div class="ppath-field-row" style="margin-bottom:0;">
          <button class="ppath-btn ppath-btn-primary" data-ins="save" style="flex:1;">保存修改</button>
          <button class="ppath-btn ppath-btn-danger" data-ins="del">删除</button>
        </div>`;
      box.classList.add('ppath-open');
      const iq = r => box.querySelector(`[data-ins="${r}"]`);
      iq('close').onclick = () => this.closeInspector();
      iq('type').onchange = e => { iq('italic').checked = NODE_TYPES[e.target.value].italic; };
      iq('atLookup').onclick = () => this.openGeneInHubTab(n);
      if (iq('openNote')) iq('openNote').onclick = () => this.host.openOrCreateGeneNote(n);

      iq('ptmBar').querySelectorAll('[data-ptm]').forEach(btn => {
        btn.onclick = () => {
          const k = btn.dataset.ptm;
          if (!Array.isArray(n.ptms)) n.ptms = [];
          if (n.ptms.includes(k)) n.ptms = n.ptms.filter(x => x !== k);
          else n.ptms.push(k);
          this.commitChange(); this.syncSideViews(); this.renderInspector(); this.renderSVG();
        };
      });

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
        };
      });
      box.querySelectorAll('[data-merge-id]').forEach(btn => {
        btn.onclick = () => {
          const other = this.graph.nodes.find(x => x.id === btn.dataset.mergeId);
          if (other) this.mergeDuplicateNode(n, other, true);
        };
      });
      if (iq('splitBridge')) iq('splitBridge').onclick = () => this.splitBridgeNode(n);
      if (iq('cpxGlueBtn')) iq('cpxGlueBtn').onclick = () => { const tid = iq('cpxGlueSel')?.value; if (tid) this.glueNodesIntoComplex([n.id, tid]); };
      if (iq('cpxAddBtn')) iq('cpxAddBtn').onclick = () => { const tid = iq('cpxAddSel')?.value; if (tid && myCpx) this.glueNodesIntoComplex([...myCpx.memberIds, tid], myCpx.name, myCpx.orientation); };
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
        const prevGid = n.groupId || '', prevSub = n.subcell || '';
        const nextGid = iq('groupId').value || null, nextSub = iq('subcell').value || null;
        n.label = lbl; n.type = iq('type').value; n.groupId = nextGid; n.subcell = nextSub;
        n.italic = iq('italic').checked; n.locked = iq('pinned').checked; n.pinned = n.locked ? true : n.pinned; n.note = iq('note').value.trim();
        this.commitChange(); this.syncSideViews();
        if (prevGid !== (nextGid || '') || (this.activeLayout === 'subcellular_lanes' && prevSub !== (nextSub || ''))) {
          this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
        } else this.renderSVG();
        this.showToast(`已更新因子「${n.label}」`);
      };
      iq('del').onclick = () => {
        this.graph.nodes = this.graph.nodes.filter(x => x.id !== n.id);
        this.graph.edges = this.graph.edges.filter(e => e.source !== n.id && e.target !== n.id);
        pruneComplexes(this.graph);
        this.closeInspector(); this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
      };
    } else if (this.selectedType === 'edge') {
      const e = this.graph.edges.find(x => x.id === this.selectedId);
      if (!e) { this.closeInspector(); return; }
      const u = this.graph.nodes.find(x => x.id === e.source)?.label || '?';
      const v = this.graph.nodes.find(x => x.id === e.target)?.label || '?';
      const mechOpts = Object.entries(EDGE_MECHANISMS).map(([k, m]) => `<option value="${k}" ${(e.mechanism || '') === k ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('');
      const tierOpts = Object.entries(EVIDENCE_TIERS).map(([k, t]) => `<option value="${k}" ${(e.evidenceTier || '') === k ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('');
      box.innerHTML = `
        <div class="ppath-inspector-head"><div class="ppath-inspector-title">🔗 编辑调控关系</div><button class="ppath-mini-del" data-ins="close">✕</button></div>
        <div style="font-size:12.5px;font-weight:700;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;">
          <span>${escapeHtml(u)} <span style="color:var(--pp-accent)">${escapeHtml(edgeToOperator(e))}</span> ${escapeHtml(v)}</span>
          <button class="ppath-btn" data-ins="rev" style="height:24px !important;font-size:11px !important;">⇄ 反转方向</button>
        </div>
        <div class="ppath-field-row">
          <div class="ppath-field-col"><label class="ppath-field-label">${escapeHtml(u)} 端</label><select class="ppath-select" data-ins="srcEnd"><option value="none" ${e.sourceEnd==='none'?'selected':''}>无</option><option value="arrow" ${e.sourceEnd==='arrow'?'selected':''}>促进箭头 ◀</option><option value="bar" ${e.sourceEnd==='bar'?'selected':''}>抑制横杠 ┣</option></select></div>
          <div class="ppath-field-col"><label class="ppath-field-label">${escapeHtml(v)} 端</label><select class="ppath-select" data-ins="tgtEnd"><option value="arrow" ${e.targetEnd==='arrow'?'selected':''}>促进箭头 ▶</option><option value="bar" ${e.targetEnd==='bar'?'selected':''}>抑制横杠 ┫</option><option value="none" ${e.targetEnd==='none'?'selected':''}>无</option></select></div>
        </div>
        <div class="ppath-field-row">
          <div class="ppath-field-col"><label class="ppath-field-label">作用线型</label><select class="ppath-select" data-ins="style"><option value="solid" ${e.style==='solid'?'selected':''}>━━ 实线（直接）</option><option value="dashed" ${e.style==='dashed'?'selected':''}>╌╌ 虚线（间接）</option></select></div>
          <div class="ppath-field-col"><label class="ppath-field-label">生化/转位机制</label><select class="ppath-select" data-ins="mechanism">${mechOpts}</select></div>
        </div>
        <label class="ppath-checkbox-row" style="margin-bottom:7px;"><input type="checkbox" data-ins="unknown" ${e.unknown ? 'checked' : ''} /><span>标为 <strong>“?”</strong>（未知 / 待验证关系）</span></label>
        <div class="ppath-field-row">
          <div class="ppath-field-col"><label class="ppath-field-label">📚 文献来源</label><input type="text" class="ppath-input" data-ins="sourceRef" value="${escapeHtml(e.sourceRef || '')}" placeholder="如 Wang 2023" /></div>
          <div class="ppath-field-col"><label class="ppath-field-label">证据等级</label><select class="ppath-select" data-ins="evidenceTier">${tierOpts}</select></div>
        </div>
        <div class="ppath-field-col" style="margin-bottom:8px;"><label class="ppath-field-label">线上简短标签（实验方法）</label><input type="text" class="ppath-input" data-ins="label" value="${escapeHtml(e.label || '')}" placeholder="如 Y2H / ChIP-qPCR" /></div>
        <div class="ppath-field-row" style="margin-bottom:0;">
          <button class="ppath-btn ppath-btn-primary" data-ins="save" style="flex:1;">保存修改</button>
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
        e.sourceEnd = iq('srcEnd').value; e.targetEnd = iq('tgtEnd').value; e.style = iq('style').value;
        e.mechanism = iq('mechanism').value; e.unknown = iq('unknown').checked;
        e.sourceRef = iq('sourceRef').value.trim(); e.evidenceTier = iq('evidenceTier').value;
        e.label = iq('label').value.trim();
        this.commitChange(); this.applyPrefsUI(); this.syncSideViews(); this.renderSVG(); this.renderInspector();
        this.showToast('已更新调控关系与文献溯源');
      };
      iq('del').onclick = () => {
        this.graph.edges = this.graph.edges.filter(x => x.id !== e.id);
        this.closeInspector(); this.commitChange(); this.applyPrefsUI(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
      };
    } else if (this.selectedType === 'group') {
      const grp = (this.graph.groups || []).find(x => x.id === this.selectedId);
      if (!grp) { this.closeInspector(); return; }
      const colorOpts = Object.entries(GROUP_COLORS).map(([k, v]) => `<option value="${k}" ${grp.color === k ? 'selected' : ''}>${v.name}</option>`).join('');
      const layoutOpts = Object.entries(LAYOUT_META).filter(([k]) => k !== 'subcellular_lanes').map(([k, v]) => `<option value="${k}" ${(grp.layoutMode || 'auto') === k ? 'selected' : ''}>${v.short}</option>`).join('');
      box.innerHTML = `
        <div class="ppath-inspector-head"><div class="ppath-inspector-title">📦 编辑网络区块</div><button class="ppath-mini-del" data-ins="close">✕</button></div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">区块名称</label><input type="text" class="ppath-input" data-ins="title" value="${escapeHtml(grp.title)}" /></div>
        <div class="ppath-field-row">
          <div class="ppath-field-col"><label class="ppath-field-label">配色</label><select class="ppath-select" data-ins="color">${colorOpts}</select></div>
          <div class="ppath-field-col"><label class="ppath-field-label">内部排版</label><select class="ppath-select" data-ins="layoutMode">${layoutOpts}</select></div>
        </div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">区块备注</label><input type="text" class="ppath-input" data-ins="note" value="${escapeHtml(grp.note || '')}" /></div>
        <label class="ppath-checkbox-row" style="margin-bottom:8px;"><input type="checkbox" data-ins="collapsed" ${grp.collapsed ? 'checked' : ''} /><span>折叠为紧凑模块卡片</span></label>
        <div class="ppath-field-row" style="margin-bottom:0;">
          <button class="ppath-btn ppath-btn-primary" data-ins="save" style="flex:1;">保存区块</button>
          <button class="ppath-btn ppath-btn-danger" data-ins="del">解散</button>
        </div>`;
      box.classList.add('ppath-open');
      const iq = r => box.querySelector(`[data-ins="${r}"]`);
      iq('close').onclick = () => this.closeInspector();
      iq('save').onclick = () => {
        const title = iq('title').value.trim(); if (!title) return;
        grp.title = title; grp.color = iq('color').value; grp.layoutMode = iq('layoutMode').value; grp.note = iq('note').value.trim(); grp.collapsed = iq('collapsed').checked;
        this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
      };
      iq('del').onclick = () => {
        this.graph.nodes.forEach(n => { if (n.groupId === grp.id) n.groupId = null; });
        this.graph.groups = (this.graph.groups || []).filter(x => x.id !== grp.id);
        this.graph.groupEdges = (this.graph.groupEdges || []).filter(ge => ge.source !== grp.id && ge.target !== grp.id);
        this.closeInspector(); this.commitChange(); this.syncSideViews();
        this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
      };
    } else if (this.selectedType === 'groupEdge') {
      const ge = (this.graph.groupEdges || []).find(x => x.id === this.selectedId);
      if (!ge) { this.closeInspector(); return; }
      const gMap = new Map((this.graph.groups || []).map(g => [g.id, g]));
      const gu = gMap.get(ge.source)?.title || '?', gv = gMap.get(ge.target)?.title || '?';
      box.innerHTML = `
        <div class="ppath-inspector-head"><div class="ppath-inspector-title">🔗 编辑区块间关系</div><button class="ppath-mini-del" data-ins="close">✕</button></div>
        <div style="font-size:12.5px;font-weight:700;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;">
          <span>📦 ${escapeHtml(gu)} <span style="color:var(--pp-accent)">${escapeHtml(edgeToOperator(ge))}</span> ${escapeHtml(gv)}</span>
          <button class="ppath-btn" data-ins="rev" style="height:24px !important;font-size:11px !important;">⇄ 反转</button>
        </div>
        <div class="ppath-field-row">
          <div class="ppath-field-col"><label class="ppath-field-label">源端</label><select class="ppath-select" data-ins="srcEnd"><option value="none" ${ge.sourceEnd==='none'?'selected':''}>无</option><option value="arrow" ${ge.sourceEnd==='arrow'?'selected':''}>促进 ◀</option><option value="bar" ${ge.sourceEnd==='bar'?'selected':''}>抑制 ┣</option></select></div>
          <div class="ppath-field-col"><label class="ppath-field-label">目标端</label><select class="ppath-select" data-ins="tgtEnd"><option value="arrow" ${ge.targetEnd==='arrow'?'selected':''}>促进 ▶</option><option value="bar" ${ge.targetEnd==='bar'?'selected':''}>抑制 ┫</option><option value="none" ${ge.targetEnd==='none'?'selected':''}>无</option></select></div>
        </div>
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">作用线型</label><select class="ppath-select" data-ins="style"><option value="solid" ${ge.style==='solid'?'selected':''}>━━ 实线（直接）</option><option value="dashed" ${ge.style==='dashed'?'selected':''}>╌╌ 虚线（间接）</option></select></div>
        <label class="ppath-checkbox-row" style="margin-bottom:7px;"><input type="checkbox" data-ins="unknown" ${ge.unknown ? 'checked' : ''} /><span>标为 “?” 未知</span></label>
        <div class="ppath-field-col" style="margin-bottom:8px;"><label class="ppath-field-label">关系说明</label><input type="text" class="ppath-input" data-ins="label" value="${escapeHtml(ge.label || '')}" /></div>
        <div class="ppath-field-row" style="margin-bottom:0;">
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
        this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false, notifySwitch: false });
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
        <div class="ppath-field-col" style="margin-bottom:7px;"><label class="ppath-field-label">复合体名称</label><input type="text" class="ppath-input" data-ins="name" value="${escapeHtml(cpx.name || '')}" /></div>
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
        <div class="ppath-field-col" style="margin-bottom:8px;"><label class="ppath-field-label">互作机制备注</label><textarea class="ppath-textarea" data-ins="note" rows="2" placeholder="如 E3 泛素连接酶复合体、Co-IP 验证...">${escapeHtml(cpx.note || '')}</textarea></div>
        <div class="ppath-field-row" style="margin-bottom:0;">
          <button class="ppath-btn ppath-btn-primary" data-ins="save" style="flex:1;">保存修改</button>
          <button class="ppath-btn ppath-btn-danger" data-ins="dissolve">🔓 解散</button>
        </div>`;
      box.classList.add('ppath-open');
      const iq = r => box.querySelector(`[data-ins="${r}"]`);
      iq('close').onclick = () => this.closeInspector();
      box.querySelectorAll('[data-cpx-rm]').forEach(btn => { btn.onclick = () => this.removeNodeFromComplex(cpx.id, btn.dataset.cpxRm); });
      if (iq('addBtn')) iq('addBtn').onclick = () => { const tid = iq('addSel')?.value; if (tid) this.glueNodesIntoComplex([...cpx.memberIds, tid], iq('name').value.trim() || cpx.name, iq('ori').value); };
      iq('save').onclick = () => {
        cpx.name = iq('name').value.trim() || members.map(m => m.label).join('–');
        cpx.orientation = iq('ori').value === 'vertical' ? 'vertical' : 'horizontal';
        cpx.note = iq('note').value.trim();
        this.commitChange(); this.syncSideViews(); this.renderInspector();
        this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      };
      iq('dissolve').onclick = () => this.dissolveComplex(cpx.id);
    }
  }

  renderManageLists() {
    const q = (this.q('listSearch').value || '').trim().toLowerCase();
    const nodeMap = new Map(this.graph.nodes.map(n => [n.id, n]));
    const groups = this.graph.groups || [];
    const groupEdges = this.graph.groupEdges || [];
    const gMap = new Map(groups.map(g => [g.id, g]));

    if (this.q('countGroups')) {
      this.q('countGroups').textContent = groups.length;
      const gBox = this.q('groupsList'); gBox.innerHTML = '';
      for (const g of groups) {
        const pal = GROUP_COLORS[g.color] || GROUP_COLORS.emerald;
        const cnt = this.graph.nodes.filter(n => n.groupId === g.id).length;
        const div = document.createElement('div');
        div.className = 'ppath-list-item' + (this.selectedType === 'group' && this.selectedId === g.id ? ' ppath-selected' : '');
        div.innerHTML = `<span class="ppath-item-dot" style="background:${pal.stroke}"></span><span class="ppath-item-main" style="font-weight:700;">${escapeHtml(g.title)}${g.note ? ` <small style="font-weight:400;color:var(--pp-text-muted)">· ${escapeHtml(g.note)}</small>` : ''}</span><span class="ppath-item-tag">${cnt}因子</span><button class="ppath-mini-del">✕</button>`;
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
        div.innerHTML = `<span class="ppath-item-dot" style="background:#7c5ce0"></span><span class="ppath-item-main" style="font-weight:700;">🧩 ${escapeHtml(c.name)} <small style="font-weight:400;color:var(--pp-text-muted)">(${escapeHtml(mNames)})</small></span><button class="ppath-mini-del">✕</button>`;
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
      const ptmTxt = (n.ptms || []).length ? ` <small style="color:#ea580c;font-weight:700;">${escapeHtml(n.ptms.map(p => p === 'deg' ? '⊗' : '+' + p).join(''))}</small>` : '';
      const div = document.createElement('div');
      div.className = 'ppath-list-item' + (this.selectedType === 'node' && this.selectedId === n.id ? ' ppath-selected' : '');
      div.innerHTML = `<button class="ppath-star-btn ${lv > 0 ? 'ppath-starred' : ''}" style="${starCol ? `color:${starCol} !important;font-size:11px !important;` : ''}">${starTxt}</button><span class="ppath-item-dot" style="background:${spec.stroke}"></span><span class="ppath-item-main" style="${n.italic ? 'font-style:italic;' : ''}font-weight:600;">${escapeHtml(n.label)}${ptmTxt}</span><span class="ppath-item-tag">${spec.short}</span><button class="ppath-mini-del">✕</button>`;
      div.onclick = () => this.selectItem('node', n.id);
      div.querySelector('.ppath-star-btn').onclick = ev => {
        ev.stopPropagation();
        setNodeFocusLevel(n, (lv + 1) % 4);
        this.commitChange(); this.applyPrefsUI(); this.renderManageLists();
        if (this.selectedType === 'node' && this.selectedId === n.id) this.renderInspector();
        if (this.focusHighlighted || this.graph.layoutMode === 'focus_centric') this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
        else this.renderSVG();
      };
      div.querySelector('.ppath-mini-del').onclick = ev => {
        ev.stopPropagation();
        this.graph.nodes = this.graph.nodes.filter(x => x.id !== n.id);
        this.graph.edges = this.graph.edges.filter(e => e.source !== n.id && e.target !== n.id);
        pruneComplexes(this.graph);
        if (this.selectedId === n.id) this.closeInspector();
        this.commitChange(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
      };
      nBox.appendChild(div);
    }

    this.q('countEdges').textContent = this.graph.edges.length;
    const eBox = this.q('edgesList'); eBox.innerHTML = '';
    for (const e of this.graph.edges.filter(e => !q || (nodeMap.get(e.source)?.label || '').toLowerCase().includes(q) || (nodeMap.get(e.target)?.label || '').toLowerCase().includes(q) || (e.label || '').toLowerCase().includes(q) || (e.sourceRef || '').toLowerCase().includes(q))) {
      const u = nodeMap.get(e.source)?.label || '?', v = nodeMap.get(e.target)?.label || '?';
      const div = document.createElement('div');
      div.className = 'ppath-list-item' + (this.selectedType === 'edge' && this.selectedId === e.id ? ' ppath-selected' : '');
      div.innerHTML = `<span class="ppath-item-main">${escapeHtml(u)} <code class="ppath-mono" style="color:var(--pp-accent)">${escapeHtml(edgeToOperator(e))}</code> ${escapeHtml(v)}</span>${e.sourceRef ? `<span class="ppath-item-tag">📄${escapeHtml(e.sourceRef.slice(0, 8))}</span>` : (e.label ? `<span class="ppath-item-tag">${escapeHtml(e.label.slice(0, 8))}</span>` : '')}<button class="ppath-mini-del">✕</button>`;
      div.onclick = () => this.selectItem('edge', e.id);
      div.querySelector('.ppath-mini-del').onclick = ev => {
        ev.stopPropagation();
        this.graph.edges = this.graph.edges.filter(x => x.id !== e.id);
        if (this.selectedId === e.id) this.closeInspector();
        this.commitChange(); this.applyPrefsUI(); this.syncSideViews(); this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
      };
      eBox.appendChild(div);
    }
  }

  updateLayoutUI() {
    const isAuto = this.graph.layoutMode === 'auto';
    this.q('layoutPillText').textContent = isAuto ? `✨ 智能排版：${LAYOUT_META[this.activeLayout]?.short || '垂直层级'}` : `📐 ${LAYOUT_META[this.activeLayout]?.short || '垂直层级'}`;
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
      item.innerHTML = `<div style="font-size:14px;">${key === 'auto' ? '✨' : (key === 'subcellular_lanes' ? '🧬' : '📐')}</div><div style="flex:1;"><div style="font-weight:700;font-size:12px;display:flex;align-items:center;gap:6px;">${meta.name}${key === a.recommended ? '<span style="font-size:10px;padding:1px 5px;border-radius:4px;background:var(--pp-accent);color:#fff;">当前推荐</span>' : ''}</div><div style="font-size:11px;color:var(--pp-text-secondary);margin-top:2px;line-height:1.4;">${meta.desc}</div></div>`;
      item.onclick = () => {
        this.graph.layoutMode = key; this.graph.nodes.forEach(n => n.pinned = !!n.locked);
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
      unknown: this.q('formUnknown').checked,
      sourceRef: this.q('formSourceRef')?.value.trim() || '',
      mechanism: this.q('formMechanism')?.value || ''
    };
  }

  buildStandaloneSvgString() {
    if (!this.graph.nodes.length && !(this.graph.groups || []).length) return '';
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of this.graph.nodes) {
      const sz = getNodeSize(n);
      x0 = Math.min(x0, n.x - sz.w / 2 - 42); x1 = Math.max(x1, n.x + sz.w / 2 + 42);
      y0 = Math.min(y0, n.y - sz.h / 2 - 52); y1 = Math.max(y1, n.y + sz.h / 2 + 42);
    }
    if (this.activeLayout === 'subcellular_lanes' && this.lastSubcellBands?.length) {
      for (const b of this.lastSubcellBands) {
        x0 = Math.min(x0, b.x0 - 28); x1 = Math.max(x1, b.x1 + 28);
        y0 = Math.min(y0, b.y0 - 28); y1 = Math.max(y1, b.y1 + 28);
      }
    } else {
      for (const g of (this.graph.groups || [])) {
        const w = g.w || 220, h = g.h || 120;
        x0 = Math.min(x0, (g.x || 0) - w / 2 - 36); x1 = Math.max(x1, (g.x || 0) + w / 2 + 36);
        y0 = Math.min(y0, (g.y || 0) - h / 2 - 36); y1 = Math.max(y1, (g.y || 0) + h / 2 + 36);
      }
    }
    const pad = 34, vbX = Math.round(x0 - pad), vbY = Math.round(y0 - pad - 24);
    const vbW = Math.round(Math.max(460, x1 - x0 + pad * 2)), vbH = Math.round(y1 - y0 + pad * 2 + 68);
    const dark = this.isDark(), bg = dark ? '#141b17' : '#ffffff', titleCol = dark ? '#e7efe9' : '#1c2920', subCol = dark ? '#93a69c' : '#65756d';
    const proCol = this.graph.monochrome ? titleCol : (dark ? '#40c080' : '#1e7a4c');
    const inhCol = this.graph.monochrome ? titleCol : (dark ? '#ef635d' : '#c83e3b');
    const unkCol = this.graph.monochrome ? titleCol : (dark ? '#f0b44c' : '#b7791f');
    const stripPorts = s => (s || '').replace(/<circle class="ppath-(?:connect|group)-port"[^>]*><\/circle>/g, '').replace(/<circle class="ppath-(?:connect|group)-port"[^>]*\/>/g, '');
    const subcellM = this.q('layerSubcell')?.innerHTML || '';
    const groupsM = stripPorts(this.q('layerGroups')?.innerHTML);
    const complexesM = this.q('layerComplexes')?.innerHTML || '';
    const edgesM = this.q('layerEdges').innerHTML;
    const nodesM = stripPorts(this.q('layerNodes').innerHTML);
    const gEdgesM = this.q('layerGroupEdges')?.innerHTML || '';
    const ly = vbY + vbH - 22, lx = vbX + 20;
    const dispTitle = this.host.getDisplayTitle ? this.host.getDisplayTitle(this.graph.title) : (this.graph.title || 'PlantPath');
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">
  <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${bg}"/>
  <text x="${vbX + 20}" y="${vbY + 26}" font-family="-apple-system, 'PingFang SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'WenQuanYi Micro Hei', 'Microsoft YaHei', sans-serif" font-size="15" font-weight="700" fill="${titleCol}">${escapeXml(dispTitle)}</text>
  <g font-family="-apple-system, 'PingFang SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'WenQuanYi Micro Hei', 'Microsoft YaHei', sans-serif">${subcellM}${groupsM}${complexesM}${edgesM}${nodesM}${gEdgesM}</g>
  <g font-family="-apple-system, 'PingFang SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'WenQuanYi Micro Hei', 'Microsoft YaHei', sans-serif" font-size="11" fill="${subCol}">
    <line x1="${lx}" y1="${ly}" x2="${lx + 24}" y2="${ly}" stroke="${proCol}" stroke-width="2"/><path d="M ${lx+31} ${ly} L ${lx+21} ${ly-4} L ${lx+23.5} ${ly} L ${lx+21} ${ly+4} Z" fill="${proCol}"/><text x="${lx+37}" y="${ly+3.8}">直接促进</text>
    <line x1="${lx+95}" y1="${ly}" x2="${lx+121}" y2="${ly}" stroke="${inhCol}" stroke-width="2"/><line x1="${lx+121}" y1="${ly-5}" x2="${lx+121}" y2="${ly+5}" stroke="${inhCol}" stroke-width="2.4" stroke-linecap="round"/><text x="${lx+128}" y="${ly+3.8}">直接抑制</text>
    <line x1="${lx+188}" y1="${ly}" x2="${lx+214}" y2="${ly}" stroke="${proCol}" stroke-width="2" stroke-dasharray="5 3"/><path d="M ${lx+221} ${ly} L ${lx+211} ${ly-4} L ${lx+213.5} ${ly} L ${lx+211} ${ly+4} Z" fill="${proCol}"/><text x="${lx+227}" y="${ly+3.8}">虚线=间接</text>
    <line x1="${lx+295}" y1="${ly}" x2="${lx+328}" y2="${ly}" stroke="${subCol}" stroke-width="2"/><circle cx="${lx+311.5}" cy="${ly}" r="7.5" fill="${bg}" stroke="${unkCol}" stroke-width="1.4"/><text x="${lx+311.5}" y="${ly+3.5}" text-anchor="middle" font-size="10" font-weight="700" fill="${unkCol}">?</text><text x="${lx+335}" y="${ly+3.8}">未知/存疑</text>
  </g>
</svg>`;
  }

  /* --- Tooltips --- */
  showNodeTooltip(ev, n) {
    const tip = this.q('tooltip'), spec = NODE_TYPES[n.type] || NODE_TYPES.gene;
    const gi = n.geneInfo;
    const scInfo = gi ? [gi.top_root_celltype ? `根:${gi.top_root_celltype}` : '', gi.top_leaf_celltype ? `叶:${gi.top_leaf_celltype}` : '', gi.top_flower_celltype ? `花:${gi.top_flower_celltype}` : ''].filter(Boolean).join(' · ') : '';
    const giHtml = gi ? `<br/><span style="color:#8ce0b3">${escapeHtml(gi.tair_id)}</span> · ${escapeHtml((gi.protein_name_zh || '').slice(0, 34))}${gi.top_organ_zh ? `<br/>高表达：${escapeHtml(gi.top_organ_zh)} (${gi.max_tpm} TPM)` : ''}${scInfo ? `<br/>单细胞：${escapeHtml(scInfo)}` : ''}` : '';
    const ptmHtml = (n.ptms || []).length ? `<br/>修饰：${escapeHtml(n.ptms.map(k => PTM_SPECS[k]?.name || k).join(', '))}` : '';
    tip.innerHTML = `<strong>${escapeHtml(n.label)}</strong> · ${spec.name}${ptmHtml}${giHtml}${n.note ? '<br/>' + escapeHtml(n.note) : ''}`;
    tip.style.display = 'block'; this.moveTooltip(ev);
  }
  showEdgeTooltip(ev, e) {
    const tip = this.q('tooltip');
    const u = this.graph.nodes.find(x => x.id === e.source)?.label || '?', v = this.graph.nodes.find(x => x.id === e.target)?.label || '?';
    const refStr = e.sourceRef ? `<br/>📚 文献：${escapeHtml(e.sourceRef)}${e.evidenceTier ? ` (${escapeHtml(EVIDENCE_TIERS[e.evidenceTier]?.name || '')})` : ''}` : '';
    tip.innerHTML = `<strong>${escapeHtml(u)} ${escapeHtml(edgeToOperator(e))} ${escapeHtml(v)}</strong><br/>${e.style === 'dashed' ? '间接关系' : '直接关系'}${e.mechanism ? ' · ' + escapeHtml(EDGE_MECHANISMS[e.mechanism]?.name || '') : ''}${refStr}${e.label ? '<br/>' + escapeHtml(e.label) : ''}`;
    tip.style.display = 'block'; this.moveTooltip(ev);
  }
  moveTooltip(ev) {
    const tip = this.q('tooltip'), rect = this.q('stageWrap').getBoundingClientRect();
    tip.style.left = Math.min(rect.width - 265, Math.max(8, ev.clientX - rect.left + 12)) + 'px';
    tip.style.top = Math.min(rect.height - 90, Math.max(8, ev.clientY - rect.top + 12)) + 'px';
  }
  hideTooltip() { const tip = this.q('tooltip'); if (tip) tip.style.display = 'none'; }

  /* --- Scoped Event Bindings --- */
  bindDocEvent(target, ev, cb) {
    if (this.host.registerDocEvent) this.host.registerDocEvent(target, ev, cb);
    else target.addEventListener(ev, cb);
  }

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
      this.graph.layoutMode = p.layoutMode || 'auto';
      this.focusHighlighted = false;
      this.activePaperFilter = '';
      applyDslToGraph(this.graph, p.dsl, true);
      this.closeInspector(); this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      this.showToast(`已载入「${p.title}」→ ${LAYOUT_META[this.activeLayout]?.name || ''}`);
    };

    if (this.q('btnSyncBacklinks') && this.host.syncBacklinks) {
      this.q('btnSyncBacklinks').onclick = () => this.host.syncBacklinks(this.graph, false);
    }

    const pop = this.q('layoutPopover'), layoutBtn = this.q('btnLayoutMenu');
    layoutBtn.onclick = ev => { ev.stopPropagation(); this.updateLayoutUI(); pop.classList.toggle('ppath-open'); };
    this.q('btnClosePopover').onclick = ev => { ev.stopPropagation(); pop.classList.remove('ppath-open'); };
    this.bindDocEvent(document, 'click', ev => {
      if (pop.classList.contains('ppath-open') && !pop.contains(ev.target) && !layoutBtn.contains(ev.target)) pop.classList.remove('ppath-open');
    });

    this.q('btnRelayout').onclick = () => {
      this.graph.nodes.forEach(n => n.pinned = !!n.locked);
      (this.graph.groups || []).forEach(g => g.pinned = !!g.locked);
      this.commitChange();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      this.showToast(`已按「${LAYOUT_META[this.activeLayout]?.name || ''}」重新排布`);
    };

    // Quick Add
    const qInp = this.q('quickInput'), qPrev = this.q('quickPreview');
    const updatePreview = () => {
      const val = qInp.value;
      if (!val.trim()) { qPrev.textContent = '输入关系按 Enter 添加；支持 {+P,+Ub,⊗,@质膜}'; return; }
      const parsed = parseDslLine(val);
      if (!parsed) { qPrev.innerHTML = '<span style="color:var(--pp-inhibit)">未识别，请用 ->、-|、-.>、-.|、<->、|-|、|-> 或 -?-</span>'; return; }
      if (!parsed.edges.length) { const n = parsed.nodes[0]; qPrev.innerHTML = `将添加因子 <strong>${escapeHtml(n.label)}</strong>`; return; }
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
      const edge = { id: uid('e'), source: u.id, target: v.id, sourceEnd: cfg.sourceEnd, targetEnd: cfg.targetEnd, style: cfg.style, unknown: cfg.unknown, label: this.q('formEdgeLabel').value.trim(), note: '', sourceRef: cfg.sourceRef, evidenceTier: cfg.sourceRef ? 'biochemical' : '', mechanism: cfg.mechanism };
      this.graph.edges.push(edge);
      this.q('formSrc').value = ''; this.q('formTgt').value = ''; this.q('formEdgeLabel').value = '';
      this.commitChange(); this.applyPrefsUI(); this.syncSideViews();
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
    };

    const btnClear = this.q('btnClearAll');
    btnClear.onclick = () => {
      if (btnClear.dataset.armed !== '1') {
        btnClear.dataset.armed = '1'; btnClear.textContent = '再次点击确认清空';
        clearTimeout(this.clearArmTimer);
        this.clearArmTimer = setTimeout(() => { btnClear.dataset.armed = ''; btnClear.textContent = '清空画布'; }, 3000);
        return;
      }
      btnClear.dataset.armed = ''; btnClear.textContent = '清空画布';
      this.graph.nodes = []; this.graph.edges = []; this.graph.groups = []; this.graph.groupEdges = []; this.graph.complexes = [];
      this.multiSelectedIds.clear(); this.updateMultiBarUI();
      this.closeInspector(); this.commitChange(); this.syncSideViews(); this.renderSVG();
    };

    this.q('btnCreateGroup').onclick = () => {
      const title = this.q('newGroupTitle').value.trim();
      if (!title) { this.showToast('请输入新区块名称'); return; }
      const g = findOrCreateGroup(this.graph, title, null, this.q('newGroupNote').value.trim());
      this.q('newGroupTitle').value = ''; this.q('newGroupNote').value = '';
      this.commitChange(); this.syncSideViews();
      this.q('addTargetGroup').value = g.id;
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
      this.selectItem('group', g.id);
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
      this.showToast(`⚡ 已自动拆分为 ${comps.length} 个独立网络区块`);
    };

    this.q('btnAddGroupEdge').onclick = () => {
      const src = this.q('geSrc').value, tgt = this.q('geTgt').value;
      if (!src || !tgt || src === tgt) { this.showToast('请选择两个不同的网络区块'); return; }
      const op = matchOperator(this.q('geOp').value) || { sourceEnd: 'none', targetEnd: 'arrow', style: 'solid', unknown: false };
      if (!this.graph.groupEdges) this.graph.groupEdges = [];
      const ge = { id: uid('ge'), source: src, target: tgt, sourceEnd: op.sourceEnd, targetEnd: op.targetEnd, style: op.style, unknown: op.unknown, label: this.q('geLabel').value.trim(), note: '' };
      this.graph.groupEdges.push(ge);
      this.q('geLabel').value = '';
      this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true, notifySwitch: false });
      this.selectItem('groupEdge', ge.id);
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

    // Canvas Floating Bar & Multi-Select Bar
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

    this.q('btnMarqueeMode').onclick = () => {
      this.marqueeMode = !this.marqueeMode;
      if (this.marqueeMode) this.connectMode = false;
      this.applyPrefsUI();
      this.showToast(this.marqueeMode ? '⬚ 框选模式已开启：拖拽画布框选多个因子，按 G 一键粘合为复合体' : '已退出框选模式');
    };
    this.q('btnConnectMode').onclick = () => {
      this.connectMode = !this.connectMode;
      if (this.connectMode) this.marqueeMode = false;
      this.applyPrefsUI();
      this.showToast(this.connectMode ? '🔗 拖线模式已开启：按住因子拖向另一因子即可连线' : '已切换回常规拖拽模式');
    };
    this.q('btnSubcellToggle').onclick = () => {
      this.graph.layoutMode = this.graph.layoutMode === 'subcellular_lanes' ? 'auto' : 'subcellular_lanes';
      this.graph.nodes.forEach(n => n.pinned = !!n.locked);
      this.commitChange(); this.applyPrefsUI();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
      this.showToast(this.graph.layoutMode === 'subcellular_lanes' ? '🧬 已切换为「亚细胞区室泳道分层」Working Model 视图' : '已恢复常规拓扑排版');
    };
    this.q('btnFocusHighlight').onclick = () => {
      const hlCnt = this.graph.nodes.filter(n => getNodeFocusLevel(n) > 0).length;
      if (!hlCnt) { this.showToast('请先点击因子设置 1~3 级聚焦，或在列表中点击 ☆ 标注重点'); return; }
      this.focusHighlighted = !this.focusHighlighted;
      this.applyPrefsUI();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
    };
    this.q('btnClearHighlights').onclick = () => {
      this.graph.nodes.forEach(n => setNodeFocusLevel(n, 0));
      this.focusHighlighted = false;
      this.commitChange(); this.applyPrefsUI(); this.renderManageLists(); this.renderInspector();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
    };

    // Provenance & Snapshots Popovers
    this.q('btnProvMenu').onclick = ev => {
      ev.stopPropagation();
      const pp = this.q('provPopover');
      this.q('snapPopover').style.display = 'none';
      const show = pp.style.display === 'none';
      if (show) this.renderProvenancePopover();
      pp.style.display = show ? 'block' : 'none';
    };
    this.q('btnSnapMenu').onclick = ev => {
      ev.stopPropagation();
      const sp = this.q('snapPopover');
      this.q('provPopover').style.display = 'none';
      const show = sp.style.display === 'none';
      if (show) this.renderSnapshotsPopover();
      sp.style.display = show ? 'block' : 'none';
    };

    // Multi-Select Bar Actions
    this.q('btnMultiGlue').onclick = () => this.glueNodesIntoComplex([...this.multiSelectedIds]);
    this.q('multiMoveGroup').onchange = e => {
      const val = e.target.value;
      if (val === '__keep') return;
      for (const n of this.graph.nodes) if (this.multiSelectedIds.has(n.id)) { n.groupId = val || null; n.pinned = !!n.locked; }
      this.multiSelectedIds.clear(); this.updateMultiBarUI();
      this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
    };
    this.q('btnMultiStar').onclick = () => {
      for (const n of this.graph.nodes) if (this.multiSelectedIds.has(n.id)) setNodeFocusLevel(n, (getNodeFocusLevel(n) + 1) % 4);
      this.commitChange(); this.applyPrefsUI(); this.renderManageLists(); this.renderSVG();
    };
    this.q('btnMultiDel').onclick = () => {
      const delSet = new Set(this.multiSelectedIds);
      this.graph.nodes = this.graph.nodes.filter(n => !delSet.has(n.id));
      this.graph.edges = this.graph.edges.filter(e => !delSet.has(e.source) && !delSet.has(e.target));
      pruneComplexes(this.graph);
      this.multiSelectedIds.clear(); this.updateMultiBarUI();
      this.closeInspector(); this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: false });
    };
    this.q('btnMultiClear').onclick = () => { this.multiSelectedIds.clear(); this.updateMultiBarUI(); this.renderSVG(); };

    // Canvas Search Bar
    this.q('btnSearchCanvas').onclick = () => this.toggleCanvasSearch();
    this.q('btnSearchClose').onclick = () => this.toggleCanvasSearch(false);
    this.q('canvasSearchInput').addEventListener('input', e => this.runCanvasSearch(e.target.value, true));
    this.q('canvasSearchInput').addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.focusSearchMatch(e.shiftKey ? this.searchIdx - 1 : this.searchIdx + 1); }
      else if (e.key === 'Escape') { e.preventDefault(); this.toggleCanvasSearch(false); }
    });
    this.q('btnSearchPrev').onclick = () => this.focusSearchMatch(this.searchIdx - 1);
    this.q('btnSearchNext').onclick = () => this.focusSearchMatch(this.searchIdx + 1);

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
      this.multiSelectedIds.clear();
      this.closeInspector(); this.applyPrefsUI(); this.updateUndoButtons(); this.syncSideViews(); this.renderSVG();
      if (this.host.onSaveGraph) this.host.onSaveGraph(this.graph);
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
    this.q('expSvg').onclick = () => { modal.classList.remove('ppath-open'); this.host.exportSvg(this.buildStandaloneSvgString(), this); };
    this.q('expPng').onclick = () => { modal.classList.remove('ppath-open'); this.host.exportPng(this.buildStandaloneSvgString(), this); };
    this.q('expCanvas').onclick = () => { modal.classList.remove('ppath-open'); this.host.exportCanvas(exportObsidianCanvasJson(this.graph), this); };
    this.q('expMarkdown').onclick = () => { modal.classList.remove('ppath-open'); this.host.exportMarkdown(exportObsidianMarkdown(this.graph, this.activeLayout, this.host.getFileName ? this.host.getFileName() : ''), this); };

    // Scoped Keyboard Shortcuts (Ctrl+F, G glue, H focus, F fit, Undo/Redo, Delete)
    this.bindDocEvent(document, 'keydown', ev => {
      if (this.host.isViewActive && !this.host.isViewActive()) return;
      const tag = document.activeElement?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        this.toggleCanvasSearch(true);
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !typing) {
        ev.preventDefault();
        if (ev.shiftKey) this.q('btnRedo').click(); else this.q('btnUndo').click();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y' && !typing) {
        ev.preventDefault(); this.q('btnRedo').click();
      } else if (!typing && ev.key.toLowerCase() === 'g' && this.multiSelectedIds.size >= 2) {
        ev.preventDefault();
        this.glueNodesIntoComplex([...this.multiSelectedIds]);
      } else if (!typing && (ev.key === 'Delete' || ev.key === 'Backspace')) {
        if (this.multiSelectedIds.size >= 2) { ev.preventDefault(); this.q('btnMultiDel').click(); }
        else if (this.selectedId) { ev.preventDefault(); this.q('inspector').querySelector('[data-ins="del"],[data-ins="dissolve"]')?.click(); }
      } else if (!typing && ev.key.toLowerCase() === 'f') {
        this.fitToView(true);
      } else if (!typing && ev.key.toLowerCase() === 'h' && this.selectedType === 'node' && this.selectedId) {
        const n = this.graph.nodes.find(x => x.id === this.selectedId);
        if (n) {
          setNodeFocusLevel(n, (getNodeFocusLevel(n) + 1) % 4);
          this.commitChange(); this.applyPrefsUI(); this.renderManageLists(); this.renderInspector();
          if (this.focusHighlighted || this.graph.layoutMode === 'focus_centric') this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
          else this.renderSVG();
        }
      } else if (ev.key === 'Escape') {
        this.multiSelectedIds.clear(); this.updateMultiBarUI();
        this.toggleCanvasSearch(false);
        this.closeInspector();
        pop.classList.remove('ppath-open');
        modal.classList.remove('ppath-open');
        this.q('provPopover').style.display = 'none';
        this.q('snapPopover').style.display = 'none';
      }
    });

    this.bindAtGeneHubEvents();
  }

  /* --- AtGeneAtlas Integration (Root + Leaf + Flower Single-Cell Tabs!) --- */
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
      txt.textContent = `AtGeneAtlas 已连接 (${(st.total_genes || 0).toLocaleString()} 基因 · 根/叶/花单细胞)`;
      if (startBtn) startBtn.style.display = 'none';
      return true;
    } catch (_e) {
      this.atOnline = false;
      dot.className = 'ppath-at-dot off';
      txt.textContent = '本地拟南芥库未启动 (127.0.0.1:8765)';
      if (startBtn) startBtn.style.display = 'inline-flex';
      if (!silent) this.showToast('未检测到本地 AtGeneAtlas 服务，可点击“🚀 启动库”');
      return false;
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
    area.innerHTML = '<div style="padding:12px 4px;color:var(--pp-text-muted);font-size:11.5px;">🔍 正在检索基因档案与根/叶/花单细胞图谱...</div>';
    try {
      let detail = null;
      try { detail = await atFetchJson(`/api/gene/${encodeURIComponent(query)}`); }
      catch (_directErr) {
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
      // Smart initial SC organ tab
      const topOrg = (detail.top_organ_en || '').toLowerCase();
      if ((topOrg.includes('flower') || topOrg.includes('petal') || topOrg.includes('stamen') || topOrg.includes('sepal') || topOrg.includes('carpel')) && detail.has_flower_sc_data) this.atScTab = 'flower';
      else if ((topOrg.includes('leaf') || topOrg.includes('cotyledon')) && detail.has_leaf_sc_data) this.atScTab = 'leaf';
      else if (detail.has_sc_data) this.atScTab = 'root';
      else if (detail.has_flower_sc_data) this.atScTab = 'flower';
      else if (detail.has_leaf_sc_data) this.atScTab = 'leaf';
      this.renderAtGeneDetail(detail, linkedNode);
      return detail;
    } catch (_e) {
      await this.checkAtStatus(false);
      area.innerHTML = '<div style="padding:10px 4px;color:var(--pp-inhibit);font-size:11.5px;">连接本地 AtGeneAtlas 失败，请启动本地服务。</div>';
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

    const organs = [...(d.organ_profile || [])].sort((a, b) => b.tpm - a.tpm);
    const maxTpm = Math.max(1, ...organs.map(o => o.tpm));
    const shownOrgans = this.atShowAllOrgans ? organs : organs.filter(o => o.tpm > 0).slice(0, 6);
    const organBarsHtml = d.has_organ_data ? shownOrgans.map(o => {
      const pct = Math.max(2, Math.round((o.tpm / maxTpm) * 100));
      return `<div class="ppath-bar-row"><span class="ppath-bar-lbl" title="${escapeHtml(o.zh)} (${escapeHtml(o.en)})">${escapeHtml(o.zh)}</span><div class="ppath-bar-track"><div class="ppath-bar-fill" style="width:${pct}%;background:var(--pp-promote);"></div></div><span class="ppath-bar-val">${o.tpm}</span></div>`;
    }).join('') : '<div style="color:var(--pp-text-muted);font-size:11px;">暂无 18 器官 TPM 数据</div>';

    // 3-Organ Single-Cell Profile (Root / Leaf / Flower)
    const scMap = {
      root: { list: d.root_sc_profile || [], has: !!d.has_sc_data, col: '#2c82a8', empty: '根尖未检出' },
      leaf: { list: d.leaf_sc_profile || [], has: !!d.has_leaf_sc_data, col: '#15803d', empty: '莲座叶未检出' },
      flower: { list: d.flower_sc_profile || [], has: !!d.has_flower_sc_data, col: '#be185d', empty: '花序未检出' },
    };
    const curSc = scMap[this.atScTab] || scMap.root;
    const sortedSc = [...curSc.list].sort((a, b) => b.avg_expr - a.avg_expr);
    const maxSc = Math.max(0.05, ...sortedSc.map(c => c.avg_expr));
    const scBarsHtml = curSc.has ? sortedSc.map(c => {
      const pct = Math.max(c.avg_expr > 0 ? 3 : 0, Math.round((c.avg_expr / maxSc) * 100));
      return `<div class="ppath-bar-row"><span class="ppath-bar-lbl" title="${escapeHtml(c.celltype)}">${escapeHtml(c.zh)}</span><div class="ppath-bar-track"><div class="ppath-bar-fill" style="width:${pct}%;background:${curSc.col};"></div></div><span class="ppath-bar-val">${c.pct_expr}%</span></div>`;
    }).join('') : `<div style="color:var(--pp-text-muted);font-size:11px;">${curSc.empty}</div>`;

    const goList = this.atGoTab === 'mf' ? (d.go_mf || []) : (this.atGoTab === 'cc' ? (d.go_cc || []) : (d.go_bp || []));
    const goHtml = goList.length
      ? goList.slice(0, 8).map(g => `<span class="ppath-at-badge" title="${escapeHtml(g.id)} ${escapeHtml(g.term)}">${escapeHtml(g.term_zh || g.term)}</span>`).join('')
      : '<span style="color:var(--pp-text-muted);font-size:11px;">暂无该分类 GO 注释</span>';

    const displayName = d.symbol || d.tair_id;
    area.innerHTML = `
      <div class="ppath-at-section">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin-bottom:4px;">
          <strong style="font-size:14px;color:var(--pp-accent);font-style:italic;">${escapeHtml(displayName)}</strong>
          <code class="ppath-mono" style="font-size:11px;color:var(--pp-text-secondary);">${escapeHtml(d.tair_id)}</code>
        </div>
        <div style="font-size:11.5px;font-weight:600;margin-bottom:5px;line-height:1.4;">${pname}</div>
        <div class="ppath-field-row" style="margin-bottom:0;flex-wrap:wrap;">
          <button class="ppath-btn ppath-btn-primary" data-at-act="addNode" style="flex:1;">➕ 加入白板</button>
          ${this.host.openOrCreateGeneNote ? '<button class="ppath-btn" data-at-act="makeNote" style="flex:1;">📝 建基因笔记</button>' : ''}
          <button class="ppath-btn ppath-btn-icon" data-at-act="openWeb" title="在浏览器打开完整根/叶/花单细胞解剖热图">🌐</button>
        </div>
      </div>

      <div class="ppath-at-section">
        <div class="ppath-at-sec-title"><span>🧬 功能与亚细胞定位</span></div>
        <div style="line-height:1.5;color:var(--pp-text-secondary);margin-bottom:6px;">${fnText}</div>
        ${d.subcellular_tags?.length ? `<div>${d.subcellular_tags.map(t => `<span class="ppath-at-badge">📍 ${escapeHtml(formatSubcellTag(t))}</span>`).join('')}</div>` : ''}
      </div>

      <div class="ppath-at-section">
        <div class="ppath-at-sec-title">
          <span>🌿 器官表达 TPM</span>
          ${d.has_organ_data ? `<button class="ppath-mini-del" data-at-act="toggleOrgans" style="font-size:10.5px !important;color:var(--pp-accent) !important;">${this.atShowAllOrgans ? '收起' : '全部18器官'}</button>` : ''}
        </div>
        ${organBarsHtml}
      </div>

      <div class="ppath-at-section">
        <div class="ppath-at-sec-title" style="margin-bottom:5px;">
          <span>🔬 单细胞图谱 (scPlantDB)</span>
          <div style="display:flex;gap:3px;">
            <button class="ppath-mini-del" data-at-sc="root" style="font-size:10.5px !important;${this.atScTab==='root'?'color:#2c82a8 !important;font-weight:800;':''}">🌱根</button>
            <button class="ppath-mini-del" data-at-sc="leaf" style="font-size:10.5px !important;${this.atScTab==='leaf'?'color:#15803d !important;font-weight:800;':''}">🍃叶</button>
            <button class="ppath-mini-del" data-at-sc="flower" style="font-size:10.5px !important;${this.atScTab==='flower'?'color:#be185d !important;font-weight:800;':''}">🌸花</button>
          </div>
        </div>
        ${scBarsHtml}
      </div>

      <div class="ppath-at-section">
        <div class="ppath-at-sec-title">
          <span>🏷 GO 分类</span>
          <div style="display:flex;gap:3px;">
            <button class="ppath-mini-del" data-at-go="bp" style="font-size:10.5px !important;${this.atGoTab==='bp'?'color:var(--pp-accent) !important;font-weight:700;':''}">BP</button>
            <button class="ppath-mini-del" data-at-go="mf" style="font-size:10.5px !important;${this.atGoTab==='mf'?'color:var(--pp-accent) !important;font-weight:700;':''}">MF</button>
            <button class="ppath-mini-del" data-at-go="cc" style="font-size:10.5px !important;${this.atGoTab==='cc'?'color:var(--pp-accent) !important;font-weight:700;':''}">CC</button>
          </div>
        </div>
        <div>${goHtml}</div>
      </div>`;

    area.querySelector('[data-at-act="addNode"]').onclick = () => {
      const targetGid = this.q('addTargetGroup')?.value || null;
      const node = linkedNode || findOrCreateNode(this.graph, displayName, null, `${d.tair_id} · ${d.protein_name_zh || ''}`, targetGid);
      node.geneInfo = summarizeGeneInfo(d);
      this.commitChange(); this.syncSideViews();
      this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true });
      this.selectItem('node', node.id);
    };
    if (area.querySelector('[data-at-act="makeNote"]')) {
      area.querySelector('[data-at-act="makeNote"]').onclick = () => {
        const node = linkedNode || this.graph.nodes.find(n => n.label.toLowerCase() === displayName.toLowerCase()) || { label: displayName, type: guessNodeType(displayName), note: '' };
        this.host.openOrCreateGeneNote(node, d);
      };
    }
    area.querySelector('[data-at-act="openWeb"]').onclick = () => window.open(`${getAtApiBase()}/#${encodeURIComponent(d.tair_id)}`, '_blank');
    const togOrg = area.querySelector('[data-at-act="toggleOrgans"]');
    if (togOrg) togOrg.onclick = () => { this.atShowAllOrgans = !this.atShowAllOrgans; this.renderAtGeneDetail(d, linkedNode); };
    area.querySelectorAll('[data-at-sc]').forEach(btn => { btn.onclick = () => { this.atScTab = btn.dataset.atSc; this.renderAtGeneDetail(d, linkedNode); }; });
    area.querySelectorAll('[data-at-go]').forEach(btn => { btn.onclick = () => { this.atGoTab = btn.dataset.atGo; this.renderAtGeneDetail(d, linkedNode); }; });
  }

  async runAtBatchLookup() {
    const raw = this.q('atBatchInput').value || '';
    const queries = raw.split(/[\s,，;；]+/).map(s => s.trim()).filter(Boolean);
    if (!queries.length) { this.showToast('请输入或读取基因列表'); return; }
    const status = this.q('atBatchStatus'), resBox = this.q('atBatchResults'), applyBtn = this.q('btnAtApplyCanvas');
    status.textContent = `正在批量查询 ${queries.length} 个基因...`;
    resBox.innerHTML = '';
    try {
      const data = await atFetchJson('/api/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ queries }) }, 15000);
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
              <button class="ppath-mini-del" data-b-view="${escapeHtml(it.tair_id)}">🔍</button>
              <button class="ppath-mini-del" data-b-add="${idx}">➕</button>
            </span>
          </div>
          <div style="color:var(--pp-text-secondary);">${escapeHtml(it.protein_name_zh || it.protein_name || '-')}</div>
          <div style="color:var(--pp-text-muted);font-size:10px;margin-top:2px;">${[it.top_organ_zh ? `高表达:${it.top_organ_zh}` : '', it.top_root_celltype_zh || it.top_root_celltype ? `根:${it.top_root_celltype_zh || it.top_root_celltype}` : '', it.top_leaf_celltype_zh || it.top_leaf_celltype ? `叶:${it.top_leaf_celltype_zh || it.top_leaf_celltype}` : '', it.top_flower_celltype_zh || it.top_flower_celltype ? `花:${it.top_flower_celltype_zh || it.top_flower_celltype}` : ''].filter(Boolean).map(escapeHtml).join(' · ')}</div>
        </div>` : `<div class="ppath-at-batch-item" style="opacity:0.6;"><strong>${escapeHtml(it.input)}</strong> — 未收录</div>`).join('');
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
          const n = findOrCreateNode(this.graph, lbl, null, `${it.tair_id} · ${it.top_organ_zh || ''}`, this.q('addTargetGroup')?.value || null);
          n.geneInfo = summarizeGeneInfo(it);
          this.commitChange(); this.syncSideViews();
          this.runAutoLayout({ respectPinned: true, animate: true, fitAfter: true });
        };
      });
    } catch (_e) {
      await this.checkAtStatus(false);
      status.textContent = '批量查询失败，请启动本地 AtGeneAtlas 服务。';
    }
  }

  bindAtGeneHubEvents() {
    this.atOnline = false;
    this.atBilingual = false;
    this.atBatchResults = [];
    this.q('btnAtRetry').onclick = () => this.checkAtStatus(false);
    this.q('btnAtStart').onclick = () => {
      if (this.host.launchAtBackend) this.host.launchAtBackend(this);
      else this.showToast(getPlatformStartHint());
    };
    if (this.q('btnAtConfig')) {
      this.q('btnAtConfig').onclick = () => {
        if (this.host.openPluginSettings) {
          this.host.openPluginSettings();
          return;
        }
        const panel = this.q('atConfigPanel');
        if (!panel) return;
        const open = panel.style.display === 'none';
        panel.style.display = open ? 'block' : 'none';
        if (open && this.q('atApiUrlInput')) this.q('atApiUrlInput').value = getAtApiBase();
      };
    }
    if (this.q('btnAtApiSave')) {
      this.q('btnAtApiSave').onclick = async () => {
        const nextUrl = setAtApiBase(this.q('atApiUrlInput')?.value, true);
        if (this.host.onUpdateAtApiBase) await this.host.onUpdateAtApiBase(nextUrl);
        if (this.q('atConfigPanel')) this.q('atConfigPanel').style.display = 'none';
        const ok = await this.checkAtStatus(false);
        this.showToast(ok ? `✅ 已连接 AtGeneAtlas：${nextUrl}` : `已保存地址 ${nextUrl}（当前未检测到在线服务）`);
      };
    }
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
    sInp.addEventListener('input', () => { clearTimeout(stimer); stimer = setTimeout(() => this.runAtSearch(sInp.value, false), 150); });
    sInp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); this.runAtSearch(sInp.value, true); } else if (e.key === 'Escape') dd.classList.remove('ppath-open'); });
    this.q('btnAtSearch').onclick = () => this.runAtSearch(sInp.value, true);
    this.bindDocEvent(document, 'click', ev => { if (!ev.target.closest('.ppath-at-search-wrap')) dd.classList.remove('ppath-open'); });
    this.q('atQuickChips').querySelectorAll('[data-at-gene]').forEach(ch => { ch.onclick = () => { sInp.value = ch.dataset.atGene; this.loadAtGeneDetail(ch.dataset.atGene); }; });
    this.q('btnAtFillCanvas').onclick = () => {
      const names = this.graph.nodes.filter(n => !['signal', 'hormone', 'phenotype', 'metabolite'].includes(n.type)).map(n => n.label);
      this.q('atBatchInput').value = names.join('\n');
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
        for (const match of matches) { match.geneInfo = summarizeGeneInfo(it); updated++; }
      }
      if (updated) {
        this.commitChange();
        if (this.activeLayout === 'subcellular_lanes') this.runAutoLayout({ respectPinned: false, animate: true, fitAfter: true, notifySwitch: false });
        else this.renderSVG();
        this.renderInspector();
        this.showToast(`✨ 已为 ${updated} 个节点写入拟南芥基因与亚细胞定位数据`);
      }
    };
    this.checkAtStatus(true);
  }
}
