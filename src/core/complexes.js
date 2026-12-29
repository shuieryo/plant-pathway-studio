/* ============================================================================
 * src/core/complexes.js
 * Protein Complex / Physical Interaction Adhesion Helpers
 * ============================================================================ */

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
  return { offsets, innerW, innerH, boxW: Math.round(innerW + 26), boxH: Math.round(innerH + 36) };
}
