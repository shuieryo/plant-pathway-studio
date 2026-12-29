/* ============================================================================
 * src/targets/obsidian-entry.js
 * Native Obsidian Plugin Target:
 *  - PlantPathView (.ppath interactive whiteboard tab/split-pane)
 *  - Native ![[xxx.ppath]] Markdown embed interactive preview
 *  - Native ```plant-pathway Markdown codeblock interactive renderer
 *  - Bidirectional [[Gene.md]] YAML frontmatter `pathways:` Graph View sync
 * ============================================================================ */

const VIEW_TYPE_PLANT_PATH = 'plant-pathway-view';

function upsertPathwayInFrontmatterText(mdContent, pathwayWikiLink) {
  if (!pathwayWikiLink) return mdContent;
  const cleanLink = pathwayWikiLink.trim();
  const fmRe = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/;
  const m = mdContent.match(fmRe);
  if (!m) {
    return `---\npathways:\n  - "${cleanLink}"\n---\n\n${mdContent}`;
  }
  const fmBody = m[1];
  if (fmBody.includes(cleanLink)) return mdContent;
  if (/^pathways:\s*\[\s*\]/m.test(fmBody)) {
    const updatedFm = fmBody.replace(/^pathways:\s*\[\s*\]/m, `pathways:\n  - "${cleanLink}"`);
    return mdContent.replace(fmRe, `---\n${updatedFm}\n---$2`);
  }
  if (/^pathways:/m.test(fmBody)) {
    const updatedFm = fmBody.replace(/^pathways:.*$/m, line => `${line}\n  - "${cleanLink}"`);
    return mdContent.replace(fmRe, `---\n${updatedFm}\n---$2`);
  }
  return mdContent.replace(fmRe, `---\n${fmBody}\npathways:\n  - "${cleanLink}"\n---$2`);
}

function mountInteractiveEmbedCard(hostEl, graph, { title = '', dark = false, onOpenFile = null } = {}) {
  hostEl.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'ppath-embed-card';
  const { svg, bounds } = renderGraphToDetachedSVG(graph, { dark, title });

  const header = document.createElement('div');
  header.className = 'ppath-embed-header';
  header.innerHTML = `
    <div style="display:flex;align-items:center;gap:6px;min-width:0;">
      <span>🌿</span>
      <strong style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(title || graph.title || '植物调控通路')}</strong>
      <span class="ppath-embed-meta">${graph.nodes.length} 因子 · ${graph.edges.length} 关系</span>
    </div>
    <div style="display:flex;gap:5px;flex-shrink:0;">
      <button type="button" class="ppath-embed-btn" data-emb="reset" title="重置缩放">适配</button>
      ${onOpenFile ? '<button type="button" class="ppath-embed-btn ppath-embed-primary" data-emb="open">🌿 打开白板编辑</button>' : ''}
    </div>
  `;

  const stage = document.createElement('div');
  stage.className = 'ppath-embed-stage';
  stage.appendChild(svg);

  // Interactive pan & wheel zoom on embedded SVG viewBox!
  let vb = { x: bounds.x0, y: bounds.y0, w: bounds.vbW, h: bounds.vbH };
  const applyVb = () => svg.setAttribute('viewBox', `${vb.x.toFixed(1)} ${vb.y.toFixed(1)} ${vb.w.toFixed(1)} ${vb.h.toFixed(1)}`);
  stage.addEventListener('wheel', ev => {
    if (!ev.ctrlKey && !ev.altKey && !ev.metaKey) return; // Require Ctrl/Alt+wheel inside scrollable note so normal reading scroll stays smooth!
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 0.86 : 1.16;
    const nw = Math.max(160, Math.min(bounds.vbW * 3, vb.w * factor));
    const nh = Math.max(100, Math.min(bounds.vbH * 3, vb.h * factor));
    vb.x += (vb.w - nw) / 2;
    vb.y += (vb.h - nh) / 2;
    vb.w = nw; vb.h = nh;
    applyVb();
  }, { passive: false });

  let drag = null;
  stage.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    drag = { sx: ev.clientX, sy: ev.clientY, vx: vb.x, vy: vb.y };
    stage.setPointerCapture?.(ev.pointerId);
  });
  stage.addEventListener('pointermove', ev => {
    if (!drag) return;
    const rect = stage.getBoundingClientRect();
    const rx = vb.w / Math.max(1, rect.width), ry = vb.h / Math.max(1, rect.height);
    vb.x = drag.vx - (ev.clientX - drag.sx) * rx;
    vb.y = drag.vy - (ev.clientY - drag.sy) * ry;
    applyVb();
  });
  stage.addEventListener('pointerup', () => { drag = null; });

  header.querySelector('[data-emb="reset"]').onclick = ev => {
    ev.stopPropagation();
    vb = { x: bounds.x0, y: bounds.y0, w: bounds.vbW, h: bounds.vbH };
    applyVb();
  };
  const openBtn = header.querySelector('[data-emb="open"]');
  if (openBtn && onOpenFile) {
    openBtn.onclick = ev => { ev.stopPropagation(); onOpenFile(); };
  }

  card.appendChild(header);
  card.appendChild(stage);
  hostEl.appendChild(card);
}

class PlantPathView extends TextFileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this._suppressNextSetData = false;
    this._backlinkTimer = null;
    this.workbench = null;
  }

  getViewType() { return VIEW_TYPE_PLANT_PATH; }
  getDisplayText() { return this.file ? this.file.basename : 'PlantPath 白板'; }
  getIcon() { return 'network'; }

  // Proxy key properties so external callers & tests can inspect view.graph, view.activeLayout, etc. directly!
  get graph() { return this.workbench ? this.workbench.graph : null; }
  set graph(v) { if (this.workbench) this.workbench.graph = v; }
  get rootEl() { return this.workbench ? this.workbench.rootEl : null; }
  get activeLayout() { return this.workbench ? this.workbench.activeLayout : 'hierarchical_tb'; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass('ppath-view-content');
    const self = this;

    const hostAdapter = {
      exportButtonLabel: '导出到库',
      exportModalTitle: '导出到 Obsidian 仓库',
      exportModalSub: '文件将直接保存到当前白板同目录，导出图片后自动复制 ![[嵌入链接]] 到剪贴板（也可直接在笔记中写 ![[本白板.ppath]] 原生交互嵌入！）。',
      enableBacklinkSync: true,
      isDark: () => document.body.classList.contains('theme-dark'),
      getDisplayTitle: (fallback) => self.file ? self.file.basename : (fallback || 'PlantPath 白板'),
      getFileName: () => self.file ? self.file.name : '',
      isViewActive: () => !self.app?.workspace?.activeLeaf || self.app.workspace.activeLeaf === self.leaf,
      registerDocEvent: (target, ev, cb) => self.registerDomEvent(target, ev, cb),
      onSaveGraph: () => {
        self._suppressNextSetData = true;
        self.requestSave();
        setTimeout(() => { self._suppressNextSetData = false; }, 600);
        clearTimeout(self._backlinkTimer);
        self._backlinkTimer = setTimeout(() => self.syncBacklinksToExistingNotes(true), 1400);
      },
      hasVaultNote: (label) => {
        if (!self.app?.metadataCache) return false;
        return !!self.app.metadataCache.getFirstLinkpathDest(label, self.file ? self.file.path : '');
      },
      openOrCreateGeneNote: (node, detail) => self.openOrCreateGeneNote(node, detail),
      syncBacklinks: (_graph, silent) => self.syncBacklinksToExistingNotes(silent),
      launchAtBackend: (wb) => self.launchAtBackend(wb),
      exportSvg: (svgStr) => self.exportSvgToVault(svgStr),
      exportPng: (svgStr) => self.exportPngToVault(svgStr),
      exportCanvas: (jsonStr) => self.exportCanvasToVault(jsonStr),
      exportMarkdown: (mdStr) => self.exportMarkdownToVault(mdStr),
    };

    this.workbench = new PlantPathWorkbench(this.contentEl, hostAdapter);
    this.workbench.mount();
    this.registerEvent(this.app.workspace.on('css-change', () => this.workbench?.renderSVG()));
  }

  async onClose() {
    clearTimeout(this._backlinkTimer);
    if (this.workbench) this.workbench.destroy();
  }

  getViewData() {
    if (!this.workbench) return '';
    this.workbench.graph.title = this.file ? this.file.basename : (this.workbench.graph.title || '植物调控通路');
    return JSON.stringify(this.workbench.graph, null, 2);
  }

  setViewData(data, clear) {
    if (this._suppressNextSetData) { this._suppressNextSetData = false; return; }
    if (this.workbench) this.workbench.loadGraphData(data, clear);
  }

  clear() {
    if (this.workbench) this.workbench.graph = this.workbench.createEmptyGraph();
  }

  /* --- Bidirectional [[Gene.md]] Frontmatter `pathways:` Sync --- */
  async ensureNoteHasPathwayBacklink(tfile) {
    if (!this.file || !tfile) return false;
    const wikiLink = `[[${this.file.name}]]`;
    if (this.app.fileManager?.processFrontMatter) {
      let changed = false;
      await this.app.fileManager.processFrontMatter(tfile, fm => {
        if (!Array.isArray(fm.pathways)) {
          fm.pathways = fm.pathway ? [String(fm.pathway)] : [];
          delete fm.pathway;
        }
        if (!fm.pathways.includes(wikiLink)) {
          fm.pathways.push(wikiLink);
          changed = true;
        }
      });
      return changed;
    }
    if (this.app.vault?.read && this.app.vault?.modify) {
      const oldTxt = await this.app.vault.read(tfile);
      const newTxt = upsertPathwayInFrontmatterText(oldTxt, wikiLink);
      if (newTxt !== oldTxt) { await this.app.vault.modify(tfile, newTxt); return true; }
    }
    return false;
  }

  async syncBacklinksToExistingNotes(silent = true) {
    if (!this.file || !this.app?.metadataCache || !this.workbench) return 0;
    const srcPath = this.file.path;
    const seenFiles = new Set();
    let updatedCount = 0;
    for (const n of this.workbench.graph.nodes) {
      const dest = this.app.metadataCache.getFirstLinkpathDest(n.label, srcPath);
      if (dest && !seenFiles.has(dest.path)) {
        seenFiles.add(dest.path);
        try {
          if (await this.ensureNoteHasPathwayBacklink(dest)) updatedCount++;
        } catch (_e) { /* ignore locked file */ }
      }
    }
    if (!silent) {
      new Notice(seenFiles.size
        ? `🔗 已同步双向链接至 ${seenFiles.size} 篇关联基因笔记（新增写入 ${updatedCount} 篇）`
        : '当前仓库中暂无与画布因子同名的基因笔记（双击任意因子即可一键创建）');
    }
    return updatedCount;
  }

  async openOrCreateGeneNote(node, prefetchedDetail = null) {
    const srcPath = this.file ? this.file.path : '';
    const existing = this.app?.metadataCache?.getFirstLinkpathDest(node.label, srcPath);
    if (existing) {
      await this.ensureNoteHasPathwayBacklink(existing).catch(() => {});
      const leaf = this.app.workspace.getLeaf('split');
      await leaf.openFile(existing);
      return;
    }
    let detail = prefetchedDetail;
    if (!detail && !['signal', 'hormone', 'phenotype', 'metabolite'].includes(node.type)) {
      try {
        const q = node.geneInfo?.tair_id || node.label;
        try { detail = await atFetchJson(`/api/gene/${encodeURIComponent(q)}`, {}, 3500); }
        catch (_e) {
          const sr = await atFetchJson(`/api/search?q=${encodeURIComponent(q)}&limit=3`, {}, 3500);
          if (sr.results?.length && (sr.results[0].symbol?.toUpperCase() === q.toUpperCase() || sr.results[0].tair_id?.toUpperCase() === q.toUpperCase())) {
            detail = await atFetchJson(`/api/gene/${encodeURIComponent(sr.results[0].tair_id)}`, {}, 3500);
          }
        }
        if (detail) {
          node.geneInfo = summarizeGeneInfo(detail);
          this.workbench?.commitChange();
        }
      } catch (_offline) { /* offline fallback */ }
    }

    const folder = this.file?.parent?.path && this.file.parent.path !== '/' ? this.file.parent.path + '/' : '';
    const targetPath = normalizePath(`${folder}${safeFilename(node.label)}.md`);
    const pathwayLink = this.file ? `[[${this.file.name}]]` : '';
    const content = formatRichGeneNote(node, detail, pathwayLink);
    const created = await this.app.vault.create(targetPath, content);
    const leaf = this.app.workspace.getLeaf('split');
    await leaf.openFile(created);
    this.workbench?.renderSVG();
    new Notice(detail ? `已创建含根/叶/花单细胞图谱与双链索引的基因笔记：${created.basename}` : `已创建并关联基因笔记：${created.basename}`);
  }

  async launchAtBackend(wb) {
    const btn = wb.q('btnAtStart'), txt = wb.q('atStatusText');
    if (btn) { btn.disabled = true; btn.textContent = '启动中...'; }
    if (txt) txt.textContent = '正在后台启动 AtGeneAtlas...';
    try {
      const cp = require('child_process');
      const child = cp.spawn('python', ['-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', '8765'], {
        cwd: AT_HUB_DIR, detached: true, stdio: 'ignore', windowsHide: true
      });
      child.unref();
      for (let i = 0; i < 16; i++) {
        await new Promise(r => setTimeout(r, 600));
        if (await wb.checkAtStatus(true)) {
          wb.showToast('🚀 AtGeneAtlas 本地拟南芥数据库已启动并连接！');
          return;
        }
      }
      wb.showToast('启动超时，请手动双击 arabidopsis_gene_hub/start_web.bat');
    } catch (_err) {
      wb.showToast('请在本地双击 arabidopsis_gene_hub/start_web.bat 启动服务');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🚀 启动库'; }
    }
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

  async exportSvgToVault(s) {
    if (!s) { new Notice('画布为空，无法导出'); return; }
    const f = await this.writeVaultTextFile(this.getSiblingPath('svg'), s);
    navigator.clipboard?.writeText(`![[${f.name}]]`).catch(() => {});
    new Notice(`已保存 SVG：${f.path}（已复制嵌入链接）`);
  }

  async exportPngToVault(svgStr) {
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

  async exportCanvasToVault(jsonStr) {
    const f = await this.writeVaultTextFile(this.getSiblingPath('canvas'), jsonStr);
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.openFile(f);
    new Notice(`已生成原生白板：${f.path}`);
  }

  async exportMarkdownToVault(mdStr) {
    const f = await this.writeVaultTextFile(this.getSiblingPath('md'), mdStr);
    const leaf = this.app.workspace.getLeaf('split');
    await leaf.openFile(f);
    new Notice(`已生成文献笔记：${f.path}`);
  }
}

class PlantPathPlugin extends Plugin {
  async onload() {
    this._activeEmbeds = new Set();

    this.registerView(VIEW_TYPE_PLANT_PATH, leaf => new PlantPathView(leaf, this));
    this.registerExtensions(['ppath'], VIEW_TYPE_PLANT_PATH);

    this.addRibbonIcon('network', '新建植物调控通路白板 (PlantPath)', () => this.createNewPathwayFile());

    this.addCommand({
      id: 'create-new-plant-pathway',
      name: '新建植物调控通路白板 (.ppath)',
      callback: () => this.createNewPathwayFile()
    });

    this.addCommand({
      id: 'create-subcell-demo-plant-pathway',
      name: '新建示例：油菜素内酯 BR 亚细胞转导通路 (.ppath)',
      callback: () => this.createNewPathwayFile(null, 'br_subcellular')
    });

    this.addCommand({
      id: 'create-demo-plant-pathway',
      name: '新建示例：光周期开花调控白板 (.ppath)',
      callback: () => this.createNewPathwayFile(null, 'flowering')
    });

    // 1. Native ```plant-pathway Markdown Codeblock Interactive Renderer!
    if (typeof this.registerMarkdownCodeBlockProcessor === 'function') {
      this.registerMarkdownCodeBlockProcessor('plant-pathway', (source, el) => {
        const dark = document.body.classList.contains('theme-dark');
        const graph = buildGraphFromDsl('文献内嵌调控通路', source);
        mountInteractiveEmbedCard(el, graph, { title: '植物调控通路', dark });
      });
    }

    // 2. Native ![[xxx.ppath]] Markdown Embed Post-Processor & Live Refresh!
    if (typeof this.registerMarkdownPostProcessor === 'function') {
      this.registerMarkdownPostProcessor((el, ctx) => {
        this.hydratePpathEmbedsInElement(el, ctx?.sourcePath || '');
      });
    }

    // Live-refresh any rendered ![[xxx.ppath]] embeds whenever a .ppath file changes on disk
    if (this.app.vault?.on) {
      this.registerEvent(this.app.vault.on('modify', file => {
        if (file && file.extension === 'ppath') this.refreshEmbedsForFile(file);
      }));
    }

    // File Explorer Right-Click Menu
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

  async hydratePpathEmbedsInElement(containerEl, sourcePath = '') {
    const candidates = containerEl.matches?.('.internal-embed')
      ? [containerEl]
      : Array.from(containerEl.querySelectorAll?.('.internal-embed') || []);
    for (const emb of candidates) {
      const src = (emb.getAttribute('src') || emb.getAttribute('data-src') || '').split('#')[0].trim();
      if (!src || !src.toLowerCase().endsWith('.ppath')) continue;
      if (emb.dataset.ppathHydrated === '1') continue;
      emb.dataset.ppathHydrated = '1';
      await this.renderSinglePpathEmbed(emb, src, sourcePath);
    }
  }

  async renderSinglePpathEmbed(embedEl, linkText, sourcePath = '') {
    let targetFile = this.app.metadataCache?.getFirstLinkpathDest?.(linkText, sourcePath)
      || this.app.vault?.getAbstractFileByPath?.(normalizePath(linkText));
    if (!targetFile) return;
    try {
      const raw = await (this.app.vault.cachedRead ? this.app.vault.cachedRead(targetFile) : this.app.vault.read(targetFile));
      let graph = null;
      try {
        const obj = JSON.parse(raw);
        if (obj && Array.isArray(obj.nodes)) graph = obj;
      } catch (_e) {
        graph = buildGraphFromDsl(targetFile.basename || linkText, raw);
      }
      if (!graph) return;
      const dark = document.body.classList.contains('theme-dark');
      embedEl.classList.add('ppath-native-embed');
      mountInteractiveEmbedCard(embedEl, graph, {
        title: targetFile.basename || graph.title || linkText,
        dark,
        onOpenFile: () => {
          const leaf = this.app.workspace.getLeaf('tab');
          leaf.openFile(targetFile);
        }
      });
      this._activeEmbeds.add({ embedEl, filePath: targetFile.path, linkText, sourcePath });
    } catch (_err) { /* ignore unreadable file */ }
  }

  async refreshEmbedsForFile(tfile) {
    for (const rec of [...this._activeEmbeds]) {
      if (!rec.embedEl.isConnected) { this._activeEmbeds.delete(rec); continue; }
      if (rec.filePath === tfile.path) {
        rec.embedEl.dataset.ppathHydrated = '';
        await this.renderSinglePpathEmbed(rec.embedEl, rec.linkText, rec.sourcePath);
      }
    }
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
      ? buildGraphFromDsl(baseName, PRESETS[presetKey].dsl, PRESETS[presetKey].layoutMode || 'auto')
      : { version: 2, title: baseName, layoutMode: 'auto', monochrome: false, showEdgeLabels: true, nodes: [], edges: [], groups: [], groupEdges: [], complexes: [], snapshots: [] };

    const file = await this.app.vault.create(candidate, JSON.stringify(initialGraph, null, 2));
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.openFile(file);
    new Notice(`已创建植物调控通路白板：${file.basename}`);
  }
}

module.exports = PlantPathPlugin;
module.exports.PlantPathView = PlantPathView;
module.exports.PlantPathWorkbench = PlantPathWorkbench;
module.exports.PlantPathAPI = {
  parseDslLine, serializeGraphToDsl, analyzeTopology, computeGraphLayout,
  buildGraphFromDsl, renderGraphToDetachedSVG, mountInteractiveEmbedCard,
  upsertPathwayInFrontmatterText, PRESETS, PTM_SPECS, SUBCELL_LANES
};
