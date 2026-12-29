/* ============================================================================
 * src/targets/web-entry.js
 * Standalone Zero-Dependency Browser Web App Host for PlantPath v2.0
 * Provides multi-document localStorage management, .ppath file import/save,
 * dark/light theme toggle, and browser file downloads.
 * ============================================================================ */

(function () {
  const STORAGE_KEY = 'plantpath_v2_docs';
  const ACTIVE_KEY = 'plantpath_v2_active_id';
  const THEME_KEY = 'plantpath_v2_dark';

  function loadStoredDocs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length) return arr;
      }
    } catch (_e) {}
    const demo = buildGraphFromDsl(PRESETS.flowering.title, PRESETS.flowering.dsl);
    demo.id = 'doc_default';
    return [demo];
  }

  let docs = loadStoredDocs();
  let activeDocId = localStorage.getItem(ACTIVE_KEY) || docs[0].id;
  if (!docs.some(d => d.id === activeDocId)) activeDocId = docs[0].id;

  let isDarkTheme = localStorage.getItem(THEME_KEY) === '1';
  document.body.classList.toggle('theme-dark', isDarkTheme);
  document.body.classList.toggle('theme-light', !isDarkTheme);

  function saveDocs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(docs));
      localStorage.setItem(ACTIVE_KEY, activeDocId);
    } catch (_e) {}
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function getActiveDoc() {
    return docs.find(d => d.id === activeDocId) || docs[0];
  }

  let wb = null;

  const webHost = {
    exportButtonLabel: '导出 / Obsidian',
    exportModalTitle: '导出通路或导入 Obsidian',
    exportModalSub: '可下载高清矢量 SVG、3× PNG、Obsidian 原生 .canvas 白板、Markdown 文献笔记，或保存为 .ppath 文件放入 Obsidian 仓库直接交互编辑。',
    enableBacklinkSync: false,
    isDark: () => document.body.classList.contains('theme-dark'),
    getDisplayTitle: (fallback) => getActiveDoc()?.title || fallback || 'PlantPath 通路',
    getFileName: () => `${safeFilename(getActiveDoc()?.title || '植物调控通路')}.ppath`,
    renderTopDocControls: () => `
      <select class="ppath-select-pill" data-role="webDocSelect" title="切换本地保存的文献通路图"></select>
      <button class="ppath-btn" data-role="btnWebNewDoc" title="新建空白文献通路">＋ 新建</button>
      <button class="ppath-btn" data-role="btnWebSavePpath" title="下载 .ppath 文件（可直接放入 Obsidian 用插件打开）">💾 .ppath</button>
      <button class="ppath-btn ppath-btn-icon" data-role="btnWebTheme" title="切换深色/浅色主题">${isDarkTheme ? '☀️' : '🌙'}</button>
    `,
    onSaveGraph: (graph) => {
      const idx = docs.findIndex(d => d.id === activeDocId);
      const copy = JSON.parse(JSON.stringify(graph));
      copy.id = activeDocId;
      if (idx >= 0) docs[idx] = copy; else docs.push(copy);
      saveDocs();
    },
    openOrCreateGeneNote: async (node, detail) => {
      let d = detail;
      if (!d && !['signal', 'hormone', 'phenotype', 'metabolite'].includes(node.type)) {
        try { d = await atFetchJson(`/api/gene/${encodeURIComponent(node.geneInfo?.tair_id || node.label)}`, {}, 3000); } catch (_e) {}
      }
      const md = formatRichGeneNote(node, d, `[[${safeFilename(getActiveDoc()?.title)}.ppath]]`);
      downloadBlob(`${safeFilename(node.label)}.md`, new Blob([md], { type: 'text/markdown;charset=utf-8' }));
      wb?.showToast(`📝 已生成并下载基因笔记：${safeFilename(node.label)}.md`);
    },
    exportSvg: (svgStr) => {
      if (!svgStr) return;
      downloadBlob(`${safeFilename(getActiveDoc()?.title)}.svg`, new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
      wb?.showToast('已下载矢量 SVG 文件');
    },
    exportPng: (svgStr) => {
      if (!svgStr) return;
      const doc = new DOMParser().parseFromString(svgStr, 'image/svg+xml').documentElement;
      const w = parseInt(doc.getAttribute('width'), 10) || 800, h = parseInt(doc.getAttribute('height'), 10) || 600, scale = 3;
      const url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = w * scale; canvas.height = h * scale;
        const ctx = canvas.getContext('2d'); ctx.scale(scale, scale); ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        canvas.toBlob(b => { if (b) downloadBlob(`${safeFilename(getActiveDoc()?.title)}.png`, b); }, 'image/png');
      };
      img.src = url;
    },
    exportCanvas: (jsonStr) => {
      downloadBlob(`${safeFilename(getActiveDoc()?.title)}.canvas`, new Blob([jsonStr], { type: 'application/json;charset=utf-8' }));
      wb?.showToast('已下载 Obsidian .canvas 白板文件');
    },
    exportMarkdown: (mdStr) => {
      downloadBlob(`${safeFilename(getActiveDoc()?.title)}.md`, new Blob([mdStr], { type: 'text/markdown;charset=utf-8' }));
      wb?.showToast('已下载 Markdown 文献笔记');
    },
    onMounted: (instance) => {
      const refreshDocSelect = () => {
        const sel = instance.q('webDocSelect');
        if (!sel) return;
        sel.innerHTML = docs.map(d => `<option value="${d.id}" ${d.id === activeDocId ? 'selected' : ''}>📄 ${escapeHtml(d.title || '未命名通路')}</option>`).join('');
      };
      refreshDocSelect();
      instance.q('webDocSelect').onchange = e => {
        activeDocId = e.target.value;
        saveDocs();
        instance.loadGraphData(getActiveDoc(), true);
      };
      instance.q('btnWebNewDoc').onclick = () => {
        const newId = uid('doc');
        const g = instance.createEmptyGraph(`植物调控通路 ${docs.length + 1}`);
        g.id = newId;
        docs.push(g);
        activeDocId = newId;
        saveDocs();
        refreshDocSelect();
        instance.loadGraphData(g, true);
      };
      instance.q('btnWebSavePpath').onclick = () => {
        const data = JSON.stringify(instance.graph, null, 2);
        downloadBlob(`${safeFilename(instance.graph.title || 'plant_pathway')}.ppath`, new Blob([data], { type: 'application/json;charset=utf-8' }));
        instance.showToast('💾 已下载 .ppath 文件（拖入 Obsidian 仓库即可直接交互编辑）');
      };
      instance.q('btnWebTheme').onclick = () => {
        isDarkTheme = !isDarkTheme;
        localStorage.setItem(THEME_KEY, isDarkTheme ? '1' : '0');
        document.body.classList.toggle('theme-dark', isDarkTheme);
        document.body.classList.toggle('theme-light', !isDarkTheme);
        instance.q('btnWebTheme').textContent = isDarkTheme ? '☀️' : '🌙';
        instance.renderSVG();
      };
    }
  };

  const appRoot = document.getElementById('app');
  wb = new PlantPathWorkbench(appRoot, webHost);
  wb.mount();
  wb.loadGraphData(getActiveDoc(), true);
  window.PlantPathWeb = wb;
})();
