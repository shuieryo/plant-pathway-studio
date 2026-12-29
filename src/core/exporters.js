/* ============================================================================
 * src/core/exporters.js
 * JSON Canvas (.canvas) & Structured Markdown Literature Note Exporters
 * ============================================================================ */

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
      const sz = getNodeSize(n), w = Math.max(150, Math.round(sz.w * 1.25)), h = n.note ? 94 : 68;
      const spec = NODE_TYPES[n.type] || NODE_TYPES.gene;
      const ptmStr = Array.isArray(n.ptms) && n.ptms.length ? ` [${n.ptms.map(p => PTM_SPECS[p]?.short || p).join(',')}]` : '';
      return {
        id: n.id, type: 'text',
        x: Math.round(n.x * scale - w / 2), y: Math.round(n.y * scale - h / 2),
        width: w, height: h, color: typeColorMap[n.type] || '4',
        text: `${n.italic ? `*${n.label}*` : `**${n.label}**`}${ptmStr}\n\`${spec.name}\`${n.note ? '\n' + n.note : ''}`
      };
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
    if (e.mechanism && EDGE_MECHANISMS[e.mechanism]?.badge) tags.push(EDGE_MECHANISMS[e.mechanism].badge);
    if (e.sourceRef) tags.push(e.sourceRef);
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
    const tierName = EVIDENCE_TIERS[e.evidenceTier]?.name || '-';
    return `| [[${u}]] | \`${edgeToOperator(e)}\` | [[${v}]] | ${e.style === 'dashed' ? '间接（虚线）' : '直接（实线）'}${EDGE_MECHANISMS[e.mechanism]?.badge ? ' · ' + EDGE_MECHANISMS[e.mechanism].badge : ''} | ${e.sourceRef || '-'} | ${tierName} | ${e.label || e.note || '-'} |`;
  });
  const embedLine = ppathFileName ? `\n## 交互式通路嵌入预览\n\n![[${ppathFileName}]]\n` : '';
  return `# ${graph.title || '植物调控通路文献笔记'}

> 关联交互白板：${ppathFileName ? `[[${ppathFileName}]]` : 'PlantPath'} · 自动排版：${LAYOUT_META[activeLayout]?.name || activeLayout}
${embedLine}
## 调控关系与文献证据表

| 因子 A | 关系 | 因子 B | 作用机制 | 文献来源 | 证据等级 | 备注说明 |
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
