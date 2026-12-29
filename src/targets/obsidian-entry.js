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
      openPluginSettings: () => self.plugin?.openSettingsTab?.(),
      onUpdateAtApiBase: async (url) => { if (self.plugin) { self.plugin.settings.atApiBase = url; await self.plugin.saveSettings(); } },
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
    return launchAtBackendCrossPlatform(this.app, this.plugin, wb);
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

const DEFAULT_PLANTPATH_SETTINGS = {
  atApiBase: 'http://127.0.0.1:8765',
  atHubDir: '',
  pythonBin: ''
};

/* Cross-platform (Linux / macOS / Windows) auto-discovery for AtGeneAtlas directory & Python 3 interpreter */
function resolveAtHubRuntime(app, plugin) {
  let fs = null, path = null, os = null;
  try { fs = require('fs'); path = require('path'); os = require('os'); }
  catch (_e) { return { platform: detectClientPlatform(), hubDir: '', hasDb: false, pyCandidates: ['python3', 'python'], host: '127.0.0.1', port: '8765' }; }

  const isWin = process.platform === 'win32';
  const home = os.homedir ? os.homedir() : (process.env.HOME || process.env.USERPROFILE || '');
  const vaultBase = app?.vault?.adapter?.basePath || '';
  const pluginCfgDir = plugin?.manifest?.dir ? (vaultBase ? path.join(vaultBase, plugin.manifest.dir) : '') : '';

  const rawDirs = [];
  if (plugin?.settings?.atHubDir?.trim()) rawDirs.push(plugin.settings.atHubDir.trim());
  if (process.env.ATGENE_ATLAS_DIR) rawDirs.push(process.env.ATGENE_ATLAS_DIR.trim());
  if (vaultBase) {
    rawDirs.push(
      path.join(vaultBase, 'atgene-atlas'),
      path.join(vaultBase, 'arabidopsis_gene_hub'),
      path.resolve(vaultBase, '..', 'plant-pathway-studio', 'atgene-atlas'),
      path.resolve(vaultBase, '..', 'atgene-atlas'),
      path.resolve(vaultBase, '..', 'arabidopsis_gene_hub')
    );
  }
  if (pluginCfgDir) {
    rawDirs.push(path.resolve(pluginCfgDir, '..', '..', '..', 'atgene-atlas'));
  }
  if (home) {
    rawDirs.push(
      path.join(home, 'plant-pathway-studio', 'atgene-atlas'),
      path.join(home, 'atgene-atlas'),
      path.join(home, 'arabidopsis_gene_hub'),
      path.join(home, '.local', 'share', 'atgene-atlas'),
      path.join(home, '.gemini', 'antigravity', 'scratch', 'arabidopsis_gene_hub'),
      path.join(home, '.gemini', 'antigravity', 'scratch', 'plant-pathway-studio', 'atgene-atlas')
    );
  }
  if (!isWin) rawDirs.push('/opt/atgene-atlas', '/usr/local/share/atgene-atlas');

  const expandHome = p => (p.startsWith('~/') || p.startsWith('~\\')) && home ? path.join(home, p.slice(2)) : p;
  const seen = new Set(), validDirs = [];
  for (const raw of rawDirs) {
    if (!raw) continue;
    const d = expandHome(raw);
    if (seen.has(d)) continue;
    seen.add(d);
    try {
      if (fs.existsSync(path.join(d, 'app.py'))) {
        validDirs.push({ dir: d, hasDb: fs.existsSync(path.join(d, 'arabidopsis.db')) });
      }
    } catch (_e) { /* ignore permission errors */ }
  }
  const best = validDirs.find(x => x.hasDb) || validDirs[0] || null;
  const hubDir = best ? best.dir : (plugin?.settings?.atHubDir?.trim() ? expandHome(plugin.settings.atHubDir.trim()) : '');
  const hasDb = best ? best.hasDb : false;

  const pyCandidates = [];
  const pushPy = p => { if (p && !pyCandidates.includes(p)) pyCandidates.push(p); };
  if (plugin?.settings?.pythonBin?.trim()) pushPy(expandHome(plugin.settings.pythonBin.trim()));
  if (hubDir) {
    if (isWin) {
      for (const v of ['.venv', 'venv', 'env']) {
        const exe = path.join(hubDir, v, 'Scripts', 'python.exe');
        try { if (fs.existsSync(exe)) pushPy(exe); } catch (_e) {}
      }
    } else {
      for (const v of ['.venv', 'venv', 'env']) {
        for (const b of ['python3', 'python']) {
          const exe = path.join(hubDir, v, 'bin', b);
          try { if (fs.existsSync(exe)) pushPy(exe); } catch (_e) {}
        }
      }
    }
  }
  if (process.env.CONDA_PREFIX) {
    const cpy = isWin ? path.join(process.env.CONDA_PREFIX, 'python.exe') : path.join(process.env.CONDA_PREFIX, 'bin', 'python3');
    try { if (fs.existsSync(cpy)) pushPy(cpy); } catch (_e) {}
  }
  if (isWin) { pushPy('python'); pushPy('py'); pushPy('python3'); }
  else { pushPy('python3'); pushPy('python'); pushPy('/usr/bin/python3'); }

  let host = '127.0.0.1', port = '8765';
  try {
    const u = new URL(getAtApiBase());
    if (u.hostname) host = u.hostname;
    if (u.port) port = u.port;
  } catch (_e) {}

  return { platform: isWin ? 'win' : (process.platform === 'darwin' ? 'mac' : 'linux'), hubDir, hasDb, pyCandidates, host, port };
}

function trySpawnPythonUvicorn(cp, pyBin, hubDir, host, port) {
  return new Promise(resolve => {
    try {
      const child = cp.spawn(pyBin, ['-m', 'uvicorn', 'app:app', '--host', host, '--port', String(port)], {
        cwd: hubDir, detached: true, stdio: 'ignore', windowsHide: true
      });
      let failed = false;
      child.once('error', () => { failed = true; resolve(false); });
      setTimeout(() => {
        if (!failed) {
          try { child.unref(); } catch (_e) {}
          resolve(true);
        }
      }, 280);
    } catch (_e) {
      resolve(false);
    }
  });
}

async function launchAtBackendCrossPlatform(app, plugin, wb = null) {
  const btn = wb?.q?.('btnAtStart'), txt = wb?.q?.('atStatusText');
  const notify = msg => { if (wb) wb.showToast(msg); else new Notice(msg); };
  if (btn) { btn.disabled = true; btn.textContent = '启动中...'; }
  if (txt) txt.textContent = '正在后台启动 AtGeneAtlas...';
  try {
    const rt = resolveAtHubRuntime(app, plugin);
    const scriptHint = rt.platform === 'win'
      ? '请双击 atgene-atlas/start_web.bat 或在插件设置中指定目录'
      : '请在终端运行 bash atgene-atlas/start_web.sh 或在插件设置中指定目录';
    if (!rt.hubDir) {
      notify(`未自动定位到 atgene-atlas 目录，${scriptHint}`);
      return false;
    }
    const cp = require('child_process');
    let spawned = false;
    for (const pyBin of rt.pyCandidates) {
      if (await trySpawnPythonUvicorn(cp, pyBin, rt.hubDir, rt.host, rt.port)) {
        spawned = true;
        for (let i = 0; i < 14; i++) {
          await new Promise(r => setTimeout(r, 550));
          const ok = wb ? await wb.checkAtStatus(true) : await atFetchJson('/api/stats', {}, 2000).then(() => true).catch(() => false);
          if (ok) {
            notify(`🚀 AtGeneAtlas 已通过 ${pyBin} 启动并连接！`);
            return true;
          }
        }
      }
    }
    notify(spawned ? `启动超时（可能缺少 uvicorn 依赖或 arabidopsis.db），${scriptHint}` : `未找到可用的 Python3 环境，${scriptHint}`);
    return false;
  } catch (_err) {
    notify(getPlatformStartHint());
    return false;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🚀 启动库'; }
  }
}

class PlantPathSettingTab extends (typeof PluginSettingTab !== 'undefined' ? PluginSettingTab : class {}) {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    const rt = resolveAtHubRuntime(this.app, this.plugin);
    const osLabel = rt.platform === 'linux' ? '🐧 Linux' : (rt.platform === 'mac' ? '🍎 macOS' : '🪟 Windows');

    containerEl.createEl('h2', { text: '🌿 PlantPath 植物调控通路与基因库设置' });
    const infoBox = containerEl.createDiv({ cls: 'setting-item-description' });
    infoBox.style.cssText = 'padding:10px 12px;margin-bottom:14px;border-radius:8px;background:var(--background-secondary);line-height:1.6;';
    infoBox.innerHTML =
      `<div><strong>当前运行平台</strong>：${osLabel}</div>` +
      `<div><strong>自动探测 AtGeneAtlas 目录</strong>：<code>${escapeHtml(rt.hubDir || '（未探测到，可在下方手动填写或连接远程 Linux 服务器）')}</code> ${rt.hubDir ? (rt.hasDb ? '✅ 已检测到 arabidopsis.db' : '⚠️ 未构建 arabidopsis.db') : ''}</div>` +
      `<div><strong>候选 Python 解释器</strong>：<code>${escapeHtml(rt.pyCandidates.slice(0, 3).join('  →  '))}</code></div>`;

    new Setting(containerEl)
      .setName('AtGeneAtlas 服务地址 (API URL)')
      .setDesc('默认连接本机 http://127.0.0.1:8765；也可填写实验室 Linux 服务器地址（例如 http://192.168.1.100:8765）实现多台电脑共享基因与单细胞数据库。')
      .addText(text => text
        .setPlaceholder('http://127.0.0.1:8765')
        .setValue(this.plugin.settings.atApiBase || 'http://127.0.0.1:8765')
        .onChange(async val => {
          this.plugin.settings.atApiBase = setAtApiBase(val, true);
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('本地 atgene-atlas 目录路径（可选）')
      .setDesc(rt.platform === 'win'
        ? '留空将自动搜索常见目录；也可指定绝对路径，如 D:\\plant-pathway-studio\\atgene-atlas'
        : '留空将自动搜索 ~/plant-pathway-studio/atgene-atlas、~/atgene-atlas 等；也可指定如 /home/user/plant-pathway-studio/atgene-atlas')
      .addText(text => text
        .setPlaceholder(rt.platform === 'win' ? '留空自动探测' : '~/plant-pathway-studio/atgene-atlas')
        .setValue(this.plugin.settings.atHubDir || '')
        .onChange(async val => {
          this.plugin.settings.atHubDir = val.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Python3 可执行文件路径（可选）')
      .setDesc(rt.platform === 'win'
        ? '留空自动优先使用目录内 .venv\\Scripts\\python.exe 或系统 python'
        : '留空自动优先使用目录内 .venv/bin/python3、conda 环境或系统 python3（适配 Ubuntu/Debian/Fedora/Arch）')
      .addText(text => text
        .setPlaceholder(rt.platform === 'win' ? 'python' : 'python3 或 ~/miniforge3/bin/python3')
        .setValue(this.plugin.settings.pythonBin || '')
        .onChange(async val => {
          this.plugin.settings.pythonBin = val.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('连接检测与一键启动')
      .setDesc(rt.platform === 'win'
        ? '测试当前 API 是否在线，或从本地目录后台拉起 uvicorn 服务（也可双击 start_web.bat）'
        : '测试当前 API 是否在线，或从本地目录后台拉起 uvicorn 服务（也可在终端运行 bash atgene-atlas/start_web.sh）')
      .addButton(btn => btn
        .setButtonText('🔍 测试连接')
        .onClick(async () => {
          try {
            const st = await atFetchJson('/api/stats', {}, 3000);
            new Notice(`✅ 连接成功！收录基因 ${st.total_genes} 个，单细胞覆盖 ${st.sc_genes} 个`);
          } catch (_e) {
            new Notice(`❌ 无法连接 ${getAtApiBase()}，请点击右侧“后台启动”或在终端运行启动脚本`);
          }
        }))
      .addButton(btn => btn
        .setCta()
        .setButtonText('🚀 后台启动服务')
        .onClick(async () => {
          await launchAtBackendCrossPlatform(this.app, this.plugin, null);
          this.display();
        }));
  }
}

class PlantPathPlugin extends Plugin {
  async onload() {
    this._activeEmbeds = new Set();
    await this.loadSettings();
    if (typeof PluginSettingTab !== 'undefined') {
      this.addSettingTab(new PlantPathSettingTab(this.app, this));
    }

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

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_PLANTPATH_SETTINGS, await this.loadData());
    setAtApiBase(this.settings.atApiBase || DEFAULT_PLANTPATH_SETTINGS.atApiBase, true);
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  openSettingsTab() {
    if (this.app?.setting) {
      this.app.setting.open();
      this.app.setting.openTabById(this.manifest.id);
    }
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
