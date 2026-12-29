/* ============================================================================
 * src/targets/dataview-entry.js
 * Obsidian DataviewJS View Script (Scripts/plant-pathway.js)
 * Powered by the Unified PlantPath v2.0 Core Engine!
 * Supports: @区块, @区块关系, @复合体, {+P,+Ub,@质膜}, 7 layouts & cubic B-splines!
 * ============================================================================ */

(async function () {
  const opts = (typeof input === 'object' && input !== null) ? input : {};
  const container = dv.container;
  container.innerHTML = '';

  let dslSource = opts.code || '';
  if (!dslSource) {
    const curFile = app.vault.getAbstractFileByPath(dv.currentFilePath);
    if (curFile) {
      const mdText = await app.vault.cachedRead(curFile);
      const blocks = [];
      const re = /```plant-pathway([^\r\n]*)\r?\n([\s\S]*?)```/g;
      let m;
      while ((m = re.exec(mdText)) !== null) {
        const metaStr = (m[1] || '').trim();
        const idMatch = metaStr.match(/id\s*=\s*([^\s]+)/);
        blocks.push({ id: idMatch ? idMatch[1].replace(/["']/g, '') : '', code: m[2] });
      }
      if (opts.id) {
        const found = blocks.find(b => b.id === opts.id);
        dslSource = found ? found.code : '';
      } else {
        const idx = Number.isInteger(opts.index) ? opts.index : 0;
        dslSource = blocks[idx] ? blocks[idx].code : '';
      }
    }
  }

  if (!dslSource || !dslSource.trim()) {
    container.innerHTML = '<div style="padding:12px 14px;border:1px dashed #94a3b8;border-radius:8px;color:#64748b;font-size:12.5px;">🌿 未在当前笔记中找到 <code>```plant-pathway</code> 代码块。</div>';
    return;
  }

  const dark = document.body.classList.contains('theme-dark');
  const graph = buildGraphFromDsl(opts.title || '植物调控通路', dslSource, opts.layout || 'auto');
  if (opts.mono) graph.monochrome = true;

  const wrap = document.createElement('div');
  wrap.style.cssText = `border:1px solid ${dark ? '#2b3930' : '#d8e2dc'};border-radius:12px;overflow:hidden;background:${dark ? '#141b17' : '#fafbf8'};margin:8px 0;`;

  const bar = document.createElement('div');
  bar.style.cssText = `display:flex;justify-content:space-between;align-items:center;padding:7px 12px;border-bottom:1px solid ${dark ? '#243028' : '#e4ece6'};font-size:12px;background:${dark ? '#1a231e' : '#f2f6f3'};`;

  const layoutSelect = document.createElement('select');
  layoutSelect.style.cssText = 'font-size:11.5px;padding:2px 6px;border-radius:6px;';
  for (const [k, meta] of Object.entries(LAYOUT_META)) {
    const o = document.createElement('option');
    o.value = k; o.textContent = meta.short;
    if (graph.layoutMode === k) o.selected = true;
    layoutSelect.appendChild(o);
  }

  const titleSpan = document.createElement('div');
  titleSpan.innerHTML = `🌿 <strong>${escapeHtml(opts.title || '植物调控通路')}</strong> <span style="opacity:0.68;margin-left:6px;">${graph.nodes.length} 因子 · ${graph.edges.length} 关系</span>`;
  bar.appendChild(titleSpan);
  bar.appendChild(layoutSelect);

  const stage = document.createElement('div');
  stage.style.cssText = `width:100%;min-height:${opts.height || 380}px;display:flex;align-items:center;justify-content:center;padding:8px;box-sizing:border-box;`;

  const renderView = () => {
    stage.innerHTML = '';
    const { svg } = renderGraphToDetachedSVG(graph, { dark, title: opts.title || '' });
    svg.style.maxHeight = `${opts.height || 460}px`;
    stage.appendChild(svg);
  };

  layoutSelect.onchange = () => {
    graph.layoutMode = layoutSelect.value;
    const res = computeGraphLayout(graph);
    for (const n of graph.nodes) { const p = res.positions.get(n.id); if (p) { n.x = p.x; n.y = p.y; } }
    for (const g of (graph.groups || [])) { const r = res.groupRects?.get(g.id); if (r) { g.x = r.x; g.y = r.y; g.w = r.w; g.h = r.h; } }
    renderView();
  };

  wrap.appendChild(bar);
  wrap.appendChild(stage);
  container.appendChild(wrap);
  renderView();
})();
