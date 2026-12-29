/* ============================================================================
 * src/layout/engine.js
 * Topology Analyzer & 7 Layout Engines (TB, LR, Radial, Circular, Force,
 * Tiered Focus-Centric, and Subcellular Compartment Swimlanes)
 * Preserves Sugiyama dummy-node channel waypoints for Cubic B-Spline routing!
 * ============================================================================ */

function findConnectedComponents(nodes, edges) {
  const adj = new Map(nodes.map(n => [n.id, []]));
  for (const e of edges) {
    if (adj.has(e.source) && adj.has(e.target)) {
      adj.get(e.source).push(e.target);
      adj.get(e.target).push(e.source);
    }
  }
  const visited = new Set(), comps = [];
  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    const compIds = new Set(), q = [n.id];
    visited.add(n.id);
    while (q.length) {
      const cur = q.shift(); compIds.add(cur);
      for (const nb of (adj.get(cur) || [])) if (!visited.has(nb)) { visited.add(nb); q.push(nb); }
    }
    comps.push({ nodes: nodes.filter(x => compIds.has(x.id)), edges: edges.filter(e => compIds.has(e.source) && compIds.has(e.target)) });
  }
  return comps.sort((a, b) => b.nodes.length - a.nodes.length);
}

function getDirectedPairs(edges) {
  const pairs = [];
  for (const e of edges) {
    if (e.source === e.target) continue;
    const f = e.targetEnd !== 'none', r = e.sourceEnd !== 'none';
    if (f && !r) pairs.push({ u: e.source, v: e.target, edge: e });
    else if (r && !f) pairs.push({ u: e.target, v: e.source, edge: e });
    else if (f && r) { pairs.push({ u: e.source, v: e.target, edge: e, bi: true }); pairs.push({ u: e.target, v: e.source, edge: e, bi: true }); }
    else pairs.push({ u: e.source, v: e.target, edge: e, undirected: true });
  }
  return pairs;
}

function tarjanSCC(nodeIds, dirPairs) {
  const adj = new Map(nodeIds.map(id => [id, []]));
  for (const p of dirPairs) if (!p.undirected && adj.has(p.u) && adj.has(p.v)) adj.get(p.u).push(p.v);
  let index = 0;
  const idxMap = new Map(), lowMap = new Map(), onStack = new Set(), stack = [], sccs = [];
  function strong(v) {
    idxMap.set(v, index); lowMap.set(v, index); index++; stack.push(v); onStack.add(v);
    for (const w of (adj.get(v) || [])) {
      if (!idxMap.has(w)) { strong(w); lowMap.set(v, Math.min(lowMap.get(v), lowMap.get(w))); }
      else if (onStack.has(w)) lowMap.set(v, Math.min(lowMap.get(v), idxMap.get(w)));
    }
    if (lowMap.get(v) === idxMap.get(v)) {
      const comp = []; let w;
      do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
      sccs.push(comp);
    }
  }
  for (const id of nodeIds) if (!idxMap.has(id)) strong(id);
  return sccs;
}

function computeRanks(nodes, edges) {
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const ids = nodes.map(n => n.id);
  const pairs = getDirectedPairs(edges);
  const outDeg = new Map(ids.map(id => [id, 0])), inDeg = new Map(ids.map(id => [id, 0]));
  for (const p of pairs) {
    if (!outDeg.has(p.u) || !inDeg.has(p.v)) continue;
    outDeg.set(p.u, outDeg.get(p.u) + 1);
    inDeg.set(p.v, inDeg.get(p.v) + 1);
  }
  const orderScore = id => {
    const t = NODE_TYPES[nodeMap.get(id)?.type]?.tier ?? 3;
    return (outDeg.get(id) - inDeg.get(id)) * 3 - t * 2;
  };
  const rem = new Set(ids), left = [], right = [];
  while (rem.size) {
    let sink = null, src = null;
    for (const id of rem) {
      let o = 0, inn = 0;
      for (const p of pairs) if (rem.has(p.u) && rem.has(p.v)) { if (p.u === id) o++; if (p.v === id) inn++; }
      if (o === 0) { sink = id; break; }
      if (inn === 0) src = id;
    }
    if (sink) { right.unshift(sink); rem.delete(sink); continue; }
    if (src) { left.push(src); rem.delete(src); continue; }
    let best = null, bs = -Infinity;
    for (const id of rem) { const sc = orderScore(id); if (sc > bs) { bs = sc; best = id; } }
    left.push(best); rem.delete(best);
  }
  const linPos = new Map([...left, ...right].map((id, i) => [id, i]));
  const dagAdj = new Map(ids.map(id => [id, []])), dagIn = new Map(ids.map(id => [id, 0])), dagEdges = [];
  const seen = new Set();
  for (const p of pairs) {
    if (!linPos.has(p.u) || !linPos.has(p.v)) continue;
    const forward = linPos.get(p.u) < linPos.get(p.v);
    if (p.bi && !forward) continue;
    const u = forward ? p.u : p.v, v = forward ? p.v : p.u;
    const k = `${u}->${v}`;
    if (seen.has(k)) continue;
    seen.add(k);
    dagAdj.get(u).push(v); dagIn.set(v, dagIn.get(v) + 1);
    dagEdges.push({ u, v, reversed: !forward, orig: p.edge });
  }
  const rank = new Map(ids.map(id => [id, 0]));
  const q = ids.filter(id => dagIn.get(id) === 0);
  const inCopy = new Map(dagIn);
  while (q.length) {
    const u = q.shift();
    for (const v of dagAdj.get(u)) {
      if (rank.get(v) < rank.get(u) + 1) rank.set(v, rank.get(u) + 1);
      inCopy.set(v, inCopy.get(v) - 1);
      if (inCopy.get(v) === 0) q.push(v);
    }
  }
  const maxR = Math.max(0, ...rank.values());
  for (const n of nodes) {
    if (n.type === 'phenotype' && dagAdj.get(n.id).length === 0 && dagIn.get(n.id) > 0 && maxR >= 1) {
      let minParent = maxR;
      for (const e of dagEdges) if (e.v === n.id) minParent = Math.max(minParent, rank.get(e.u) + 1);
      rank.set(n.id, Math.max(rank.get(n.id), Math.min(maxR, minParent)));
    }
  }
  const usedRanks = [...new Set(rank.values())].sort((a, b) => a - b);
  const remap = new Map(usedRanks.map((r, i) => [r, i]));
  const layers = Array.from({ length: usedRanks.length }, () => []);
  for (const id of ids) { const nr = remap.get(rank.get(id)); rank.set(id, nr); layers[nr].push(id); }
  return { rank, layers, dagEdges };
}

function analyzeTopology(nodes, edges) {
  const N = nodes.length, E = edges.length;
  if (N === 0) return { recommended: 'hierarchical_tb', reason: '等待加入基因或调控因子...', N: 0, E: 0, depth: 0, maxWidth: 0, cycleRatio: 0, maxDeg: 0, components: 0 };
  const comps = findConnectedComponents(nodes, edges);
  const pairs = getDirectedPairs(edges);
  const sccs = tarjanSCC(nodes.map(n => n.id), pairs);
  const cycleNodes = sccs.filter(c => c.length > 1).reduce((s, c) => s + c.length, 0);
  const selfLoops = edges.filter(e => e.source === e.target).length;
  const biEdges = edges.filter(e => e.sourceEnd !== 'none' && e.targetEnd !== 'none').length;
  const cycleRatio = (cycleNodes + Math.min(N, biEdges * 1.4 + selfLoops)) / Math.max(1, N);

  const deg = new Map(nodes.map(n => [n.id, 0]));
  for (const e of edges) if (e.source !== e.target && deg.has(e.source) && deg.has(e.target)) { deg.set(e.source, deg.get(e.source) + 1); deg.set(e.target, deg.get(e.target) + 1); }
  const degArr = [...deg.values()].sort((a, b) => b - a);
  const maxDeg = degArr[0] || 0, secondDeg = degArr[1] || 0;
  const hubDominance = N >= 5 ? maxDeg / (N - 1) : 0;

  const { layers } = computeRanks(nodes, edges);
  const depth = layers.length, maxWidth = Math.max(1, ...layers.map(l => l.length));
  const avgDeg = (2 * E) / Math.max(1, N);

  let recommended = 'hierarchical_tb', reason = '信号层级清晰，采用经典自上而下垂直通路排版。';
  if (N <= 3) {
    recommended = N === 3 && cycleRatio >= 0.8 ? 'circular' : 'hierarchical_tb';
    reason = recommended === 'circular' ? '三因子相互反馈回路，采用对称环形排版。' : '精简因子结构，采用清晰垂直层级排版。';
  } else if (cycleRatio >= 0.58 && N <= 13 && depth <= 4) {
    recommended = 'circular';
    reason = `检测到高占比反馈/互抑回路（环路指标 ${Math.round(cycleRatio * 100)}%），自动切换环形对称排版。`;
  } else if (N >= 6 && hubDominance >= 0.56 && maxDeg >= secondDeg * 1.75 && depth <= 3) {
    recommended = 'radial';
    const hubNode = nodes.find(n => deg.get(n.id) === maxDeg);
    reason = `检测到核心调控枢纽「${hubNode?.label || ''}」（连接度 ${maxDeg}），自动切换核心放射排版。`;
  } else if (N >= 11 && (avgDeg >= 2.75 || (cycleRatio >= 0.42 && maxWidth >= 5))) {
    recommended = 'force';
    reason = `多通路高度交叉互作（平均度 ${avgDeg.toFixed(1)}），自动切换力导向网状排版以减少交叉。`;
  } else if (depth >= 6 && depth / maxWidth >= 2.1) {
    recommended = 'hierarchical_lr';
    reason = `检测到 ${depth} 级长链信号转导级联，自动切换横向通路排版充分利用宽屏视野。`;
  } else {
    recommended = 'hierarchical_tb';
    reason = `包含 ${depth} 个信号层级（最大同层宽度 ${maxWidth}），采用植物信号通路标准垂直层级排版。`;
  }
  return { recommended, reason, N, E, depth, maxWidth, cycleRatio, maxDeg, components: comps.length };
}

function resolveBoxCollisions(nodes, positions, pad = 28) {
  const pos = new Map([...positions.entries()].map(([k, v]) => [k, { x: v.x, y: v.y }]));
  const sizes = new Map(nodes.map(n => [n.id, getNodeSize(n)]));
  for (let iter = 0; iter < 30; iter++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j], pa = pos.get(a.id), pb = pos.get(b.id);
      if (!pa || !pb) continue;
      const sa = sizes.get(a.id), sb = sizes.get(b.id);
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const ox = (sa.w + sb.w) / 2 + pad - Math.abs(dx), oy = (sa.h + sb.h) / 2 + pad - Math.abs(dy);
      if (ox > 0 && oy > 0) {
        moved = true;
        if (ox < oy) { const p = (ox / 2 + 1) * (dx >= 0 ? 1 : -1); pa.x -= p; pb.x += p; }
        else { const p = (oy / 2 + 1) * (dy >= 0 ? 1 : -1); pa.y -= p; pb.y += p; }
      }
    }
    if (!moved) break;
  }
  return pos;
}

function layoutHierarchicalComponent(nodes, edges, horizontal = false) {
  if (nodes.length === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const { rank, layers, dagEdges } = computeRanks(nodes, edges);
  let dSeq = 0;
  const layerNodes = layers.map(l => [...l]);
  const adjDown = new Map(), adjUp = new Map();
  const dummyChains = []; // Retain Sugiyama dummy-node chains for multi-point cubic B-spline routing!
  const ens = id => { if (!adjDown.has(id)) adjDown.set(id, []); if (!adjUp.has(id)) adjUp.set(id, []); };
  nodes.forEach(n => ens(n.id));
  for (const de of dagEdges) {
    const ru = rank.get(de.u), rv = rank.get(de.v);
    if (ru >= rv) continue;
    let prev = de.u;
    const chain = [];
    for (let r = ru + 1; r < rv; r++) {
      const dId = '__d' + (dSeq++); ens(dId); layerNodes[r].push(dId);
      chain.push({ dId, r });
      adjDown.get(prev).push(dId); adjUp.get(dId).push(prev); prev = dId;
    }
    adjDown.get(prev).push(de.v); adjUp.get(de.v).push(prev);
    if (chain.length > 0) dummyChains.push({ u: de.u, v: de.v, reversed: de.reversed, chain });
  }
  const countPairCross = (uL, lL) => {
    const posL = new Map(lL.map((id, i) => [id, i])), ep = [];
    uL.forEach((u, ui) => { for (const v of (adjDown.get(u) || [])) if (posL.has(v)) ep.push([ui, posL.get(v)]); });
    let c = 0;
    for (let i = 0; i < ep.length; i++) for (let j = i + 1; j < ep.length; j++) if ((ep[i][0] - ep[j][0]) * (ep[i][1] - ep[j][1]) < 0) c++;
    return c;
  };
  const totCross = arr => { let c = 0; for (let r = 0; r < arr.length - 1; r++) c += countPairCross(arr[r], arr[r + 1]); return c; };
  let bestOrder = layerNodes.map(l => [...l]), bestCross = totCross(bestOrder);
  for (let iter = 0; iter < 12; iter++) {
    for (let r = 1; r < layerNodes.length; r++) {
      const pm = new Map(layerNodes[r - 1].map((id, i) => [id, i])), ci = new Map(layerNodes[r].map((id, i) => [id, i]));
      layerNodes[r].sort((a, b) => {
        const pa = (adjUp.get(a) || []).filter(x => pm.has(x)), pb = (adjUp.get(b) || []).filter(x => pm.has(x));
        const ba = pa.length ? pa.reduce((s, x) => s + pm.get(x), 0) / pa.length : ci.get(a);
        const bb = pb.length ? pb.reduce((s, x) => s + pm.get(x), 0) / pb.length : ci.get(b);
        return ba !== bb ? ba - bb : ci.get(a) - ci.get(b);
      });
    }
    for (let r = layerNodes.length - 2; r >= 0; r--) {
      const nm = new Map(layerNodes[r + 1].map((id, i) => [id, i])), ci = new Map(layerNodes[r].map((id, i) => [id, i]));
      layerNodes[r].sort((a, b) => {
        const na = (adjDown.get(a) || []).filter(x => nm.has(x)), nb = (adjDown.get(b) || []).filter(x => nm.has(x));
        const ba = na.length ? na.reduce((s, x) => s + nm.get(x), 0) / na.length : ci.get(a);
        const bb = nb.length ? nb.reduce((s, x) => s + nm.get(x), 0) / nb.length : ci.get(b);
        return ba !== bb ? ba - bb : ci.get(a) - ci.get(b);
      });
    }
    for (let r = 0; r < layerNodes.length; r++) for (let i = 0; i < layerNodes[r].length - 1; i++) {
      const bef = (r > 0 ? countPairCross(layerNodes[r - 1], layerNodes[r]) : 0) + (r < layerNodes.length - 1 ? countPairCross(layerNodes[r], layerNodes[r + 1]) : 0);
      [layerNodes[r][i], layerNodes[r][i + 1]] = [layerNodes[r][i + 1], layerNodes[r][i]];
      const aft = (r > 0 ? countPairCross(layerNodes[r - 1], layerNodes[r]) : 0) + (r < layerNodes.length - 1 ? countPairCross(layerNodes[r], layerNodes[r + 1]) : 0);
      if (aft >= bef) [layerNodes[r][i], layerNodes[r][i + 1]] = [layerNodes[r][i + 1], layerNodes[r][i]];
    }
    const c = totCross(layerNodes);
    if (c < bestCross) { bestCross = c; bestOrder = layerNodes.map(l => [...l]); }
    if (bestCross === 0 && iter >= 2) break;
  }
  const getSpan = id => id.startsWith('__d') ? 32 : (horizontal ? getNodeSize(nodeMap.get(id)).h : getNodeSize(nodeMap.get(id)).w);
  const gapIn = horizontal ? 46 : 62, gapBet = horizontal ? 188 : 126;
  const sec = new Map();
  for (const layer of bestOrder) {
    const sp = layer.map(getSpan);
    let cur = -(sp.reduce((a, b) => a + b, 0) + Math.max(0, layer.length - 1) * gapIn) / 2;
    layer.forEach((id, i) => { sec.set(id, cur + sp[i] / 2); cur += sp[i] + gapIn; });
  }
  const maxWLen = bestOrder.reduce((m, l) => Math.max(m, l.length), 0);
  for (let pass = 0; pass < 10; pass++) {
    const down = pass % 2 === 0;
    for (let r = down ? 1 : bestOrder.length - 2; r !== (down ? bestOrder.length : -1); r += (down ? 1 : -1)) {
      const layer = bestOrder[r];
      for (const id of layer) {
        const nb = [...(adjUp.get(id) || []), ...(adjDown.get(id) || [])].filter(x => sec.has(x));
        if (nb.length) sec.set(id, sec.get(id) * 0.35 + (nb.reduce((s, x) => s + sec.get(x), 0) / nb.length) * 0.65);
      }
      for (let i = 1; i < layer.length; i++) {
        const md = (getSpan(layer[i - 1]) + getSpan(layer[i])) / 2 + gapIn;
        if (sec.get(layer[i]) < sec.get(layer[i - 1]) + md) sec.set(layer[i], sec.get(layer[i - 1]) + md);
      }
      if (layer.length === maxWLen && layer.length > 0) {
        const mid = (sec.get(layer[0]) - getSpan(layer[0]) / 2 + sec.get(layer[layer.length - 1]) + getSpan(layer[layer.length - 1]) / 2) / 2;
        layer.forEach(id => sec.set(id, sec.get(id) - mid));
      }
    }
  }
  const positions = new Map(), dummyPos = new Map(), totP = (bestOrder.length - 1) * gapBet;
  bestOrder.forEach((layer, r) => {
    const pri = r * gapBet - totP / 2;
    layer.forEach(id => {
      const pt = horizontal ? { x: pri, y: sec.get(id) } : { x: sec.get(id), y: pri };
      if (!id.startsWith('__d')) positions.set(id, pt);
      else dummyPos.set(id, pt);
    });
  });
  // Export exact Sugiyama inter-layer waypoints keyed by directed pair u->v
  const waypoints = new Map();
  for (const dc of dummyChains) {
    const pts = dc.chain.map(c => dummyPos.get(c.dId)).filter(Boolean);
    if (!pts.length) continue;
    waypoints.set(`${dc.u}->${dc.v}`, pts);
    waypoints.set(`${dc.v}->${dc.u}`, [...pts].reverse());
  }
  positions._waypoints = waypoints;
  return positions;
}

function layoutSubcellularLanesComponent(nodes, edges) {
  if (!nodes.length) return new Map();
  // Group nodes into biological subcellular swimlanes (0..5)
  const laneBuckets = new Map(SUBCELL_LANES.map(l => [l.key, []]));
  for (const n of nodes) {
    const lk = inferNodeSubcellLane(n);
    (laneBuckets.get(lk) || laneBuckets.get('cytoplasm')).push(n);
  }
  const activeLanes = SUBCELL_LANES.filter(l => (laneBuckets.get(l.key) || []).length > 0);
  // Within each compartment lane, compute internal sub-ranks so intra-compartment cascades (e.g. BRI1 -> BAK1 -> BSK1 or TF -> Gene) flow cleanly!
  const subRows = [];
  const laneBandMeta = [];
  for (const lane of activeLanes) {
    const lNodes = laneBuckets.get(lane.key);
    const lIds = new Set(lNodes.map(n => n.id));
    const lEdges = edges.filter(e => lIds.has(e.source) && lIds.has(e.target));
    const { layers } = lNodes.length > 1 ? computeRanks(lNodes, lEdges) : { layers: [lNodes.map(n => n.id)] };
    // Cap internal sub-rows per compartment to at most 2 rows so compartments stay compact like a Cell Working Model
    let rows = layers;
    if (rows.length > 2) {
      const r0 = [], r1 = [];
      rows.forEach((arr, idx) => { if (idx < Math.ceil(rows.length / 2)) r0.push(...arr); else r1.push(...arr); });
      rows = [r0, r1].filter(r => r.length);
    }
    const startRow = subRows.length;
    rows.forEach(r => subRows.push(r));
    laneBandMeta.push({ lane, startRow, endRow: subRows.length - 1 });
  }

  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const adj = new Map(nodes.map(n => [n.id, []]));
  for (const e of edges) {
    if (adj.has(e.source) && adj.has(e.target) && e.source !== e.target) {
      adj.get(e.source).push(e.target);
      adj.get(e.target).push(e.source);
    }
  }

  // Barycenter horizontal ordering across subRows
  const gapX = 58;
  const xPos = new Map();
  for (const row of subRows) {
    const spans = row.map(id => getNodeSize(nodeMap.get(id)).w);
    let cur = -(spans.reduce((a, b) => a + b, 0) + Math.max(0, row.length - 1) * gapX) / 2;
    row.forEach((id, i) => { xPos.set(id, cur + spans[i] / 2); cur += spans[i] + gapX; });
  }
  for (let pass = 0; pass < 8; pass++) {
    for (const row of subRows) {
      row.sort((a, b) => (xPos.get(a) || 0) - (xPos.get(b) || 0));
      for (const id of row) {
        const nbs = (adj.get(id) || []).filter(x => xPos.has(x));
        if (nbs.length) {
          const avg = nbs.reduce((s, x) => s + xPos.get(x), 0) / nbs.length;
          xPos.set(id, xPos.get(id) * 0.35 + avg * 0.65);
        }
      }
      row.sort((a, b) => (xPos.get(a) || 0) - (xPos.get(b) || 0));
      for (let i = 1; i < row.length; i++) {
        const minD = (getNodeSize(nodeMap.get(row[i - 1])).w + getNodeSize(nodeMap.get(row[i])).w) / 2 + gapX;
        if (xPos.get(row[i]) < xPos.get(row[i - 1]) + minD) xPos.set(row[i], xPos.get(row[i - 1]) + minD);
      }
      if (row.length) {
        const mid = (xPos.get(row[0]) + xPos.get(row[row.length - 1])) / 2;
        row.forEach(id => xPos.set(id, xPos.get(id) - mid));
      }
    }
  }

  // Assign Y coordinates per compartment band with distinct visual breathing room
  const rowY = [];
  let cursorY = 0;
  const bands = [];
  for (const bm of laneBandMeta) {
    const bandTop = cursorY;
    cursorY += 34; // top padding inside compartment
    for (let r = bm.startRow; r <= bm.endRow; r++) {
      rowY[r] = cursorY + 24;
      cursorY += (r < bm.endRow ? 94 : 52);
    }
    const bandBot = cursorY + 14;
    bands.push({ ...bm.lane, y0: bandTop, y1: bandBot });
    cursorY = bandBot + 16;
  }
  const totalH = cursorY - 16;
  const shiftY = totalH / 2;

  const positions = new Map();
  let minX = Infinity, maxX = -Infinity;
  subRows.forEach((row, rIdx) => {
    const y = Math.round(rowY[rIdx] - shiftY);
    for (const id of row) {
      const x = Math.round(xPos.get(id) || 0);
      const sz = getNodeSize(nodeMap.get(id));
      minX = Math.min(minX, x - sz.w / 2);
      maxX = Math.max(maxX, x + sz.w / 2);
      positions.set(id, { x, y });
    }
  });
  const bandW = Math.max(540, (isFinite(maxX - minX) ? (maxX - minX) : 400) + 150);
  positions._subcellBands = bands.map(b => ({
    ...b,
    y0: Math.round(b.y0 - shiftY),
    y1: Math.round(b.y1 - shiftY),
    x0: Math.round(-bandW / 2),
    x1: Math.round(bandW / 2),
  }));
  return positions;
}

function layoutRadialComponent(nodes, edges) {
  if (nodes.length === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  const adj = new Map(nodes.map(n => [n.id, new Set()]));
  for (const e of edges) if (e.source !== e.target && adj.has(e.source) && adj.has(e.target)) { adj.get(e.source).add(e.target); adj.get(e.target).add(e.source); }
  let hub = nodes[0], bs = -1;
  for (const n of nodes) { const sc = adj.get(n.id).size * 10 + (n.type === 'tf' || n.type === 'hormone' ? 4 : 0); if (sc > bs) { bs = sc; hub = n; } }
  const dist = new Map([[hub.id, 0]]), par = new Map(), q = [hub.id];
  while (q.length) {
    const u = q.shift();
    for (const v of adj.get(u)) if (!dist.has(v)) { dist.set(v, dist.get(u) + 1); par.set(v, u); q.push(v); }
  }
  const maxR = Math.max(1, ...dist.values());
  const rings = Array.from({ length: maxR + 1 }, () => []);
  for (const n of nodes) rings[dist.get(n.id) ?? maxR].push(n);
  const pos = new Map([[hub.id, { x: 0, y: 0 }]]), ang = new Map([[hub.id, 0]]);
  if (rings[1]?.length) {
    const isUp = id => edges.some(e => e.source === id && e.target === hub.id && e.targetEnd !== 'none' && e.sourceEnd === 'none');
    const isDn = id => edges.some(e => e.source === hub.id && e.target === id && e.targetEnd !== 'none' && e.sourceEnd === 'none');
    const up = rings[1].filter(n => isUp(n.id)), dn = rings[1].filter(n => isDn(n.id) && !isUp(n.id)), oth = rings[1].filter(n => !isUp(n.id) && !isDn(n.id));
    const ord = [...up, ...oth, ...dn], rx = Math.max(185, ord.length * 31), ry = Math.max(140, ord.length * 24);
    const startA = -Math.PI / 2 - ((up.length - 1) * (Math.PI * 2 / ord.length)) / 2;
    ord.forEach((n, i) => { const a = startA + (i * Math.PI * 2) / ord.length; ang.set(n.id, a); pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
  }
  for (let r = 2; r < rings.length; r++) {
    const rx = 185 + (r - 1) * 155, ry = 140 + (r - 1) * 122;
    const des = rings[r].sort((a, b) => (ang.get(par.get(a.id)) ?? 0) - (ang.get(par.get(b.id)) ?? 0)).map(n => ({ n, a: ang.get(par.get(n.id)) ?? 0 }));
    const minStep = Math.max(0.32, (Math.PI * 2) / Math.max(rings[r].length * 1.4, 8));
    for (let i = 1; i < des.length; i++) if (des[i].a - des[i - 1].a < minStep) des[i].a = des[i - 1].a + minStep;
    des.forEach(({ n, a }) => { ang.set(n.id, a); pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
  }
  return resolveBoxCollisions(nodes, pos, 28);
}

function layoutCircularComponent(nodes, edges) {
  const n = nodes.length;
  if (n === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  const adj = new Map(nodes.map(x => [x.id, new Set()]));
  for (const e of edges) if (e.source !== e.target && adj.has(e.source) && adj.has(e.target)) { adj.get(e.source).add(e.target); adj.get(e.target).add(e.source); }
  const rem = new Set(nodes.map(x => x.id));
  let cur = [...nodes].sort((a, b) => (NODE_TYPES[a.type]?.tier ?? 3) - (NODE_TYPES[b.type]?.tier ?? 3) || adj.get(b.id).size - adj.get(a.id).size)[0].id;
  const ord = [cur]; rem.delete(cur);
  while (rem.size) {
    let nxt = [...adj.get(cur)].filter(x => rem.has(x)).sort((a, b) => adj.get(b).size - adj.get(a.id)?.size || 0)[0] || [...rem][0];
    ord.push(nxt); rem.delete(nxt); cur = nxt;
  }
  const nodeMap = new Map(nodes.map(x => [x.id, x]));
  const avgW = nodes.reduce((s, x) => s + getNodeSize(x).w, 0) / n;
  const rBase = Math.max(138, (n * (avgW * 0.72 + 42)) / (2 * Math.PI));
  const pos = new Map();
  ord.forEach((id, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; pos.set(id, { x: Math.cos(a) * rBase * 1.18, y: Math.sin(a) * rBase * 0.94 }); });
  return resolveBoxCollisions(ord.map(id => nodeMap.get(id)), pos, 26);
}

function layoutForceComponent(nodes, edges) {
  const n = nodes.length;
  if (n === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  const seed = layoutHierarchicalComponent(nodes, edges, false);
  const pos = new Map([...seed.entries()].filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, { x: v.x * 0.85, y: v.y * 0.85 }]));
  const { rank, layers } = computeRanks(nodes, edges);
  const depth = Math.max(1, layers.length), k = 152;
  for (let it = 0; it < 180; it++) {
    const temp = (1 - it / 180) * 34 + 1.5;
    const disp = new Map(nodes.map(nd => [nd.id, { x: 0, y: 0 }]));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const u = nodes[i], v = nodes[j], pu = pos.get(u.id), pv = pos.get(v.id);
      const dx = pu.x - pv.x, dy = pu.y - pv.y, dist = Math.hypot(dx, dy) || 0.5;
      const minSep = (getNodeSize(u).w + getNodeSize(v).w) * 0.48 + 34;
      const rep = (k * k * 0.50) / dist + (dist < minSep ? (minSep - dist) * 5.0 : 0);
      const fx = (dx / dist) * rep, fy = (dy / dist) * rep;
      disp.get(u.id).x += fx; disp.get(u.id).y += fy; disp.get(v.id).x -= fx; disp.get(v.id).y -= fy;
    }
    for (const e of edges) {
      if (e.source === e.target) continue;
      const pu = pos.get(e.source), pv = pos.get(e.target);
      if (!pu || !pv) continue;
      const dx = pv.x - pu.x, dy = pv.y - pu.y, dist = Math.hypot(dx, dy) || 0.5;
      const ideal = k * 0.88;
      const force = ((dist - ideal) * 0.72) + (dist > ideal * 1.6 ? (dist - ideal * 1.6) * 0.9 : 0);
      disp.get(e.source).x += (dx / dist) * force; disp.get(e.source).y += (dy / dist) * force;
      disp.get(e.target).x -= (dx / dist) * force; disp.get(e.target).y -= (dy / dist) * force;
    }
    for (const nd of nodes) {
      const p = pos.get(nd.id), d = disp.get(nd.id), r = rank.get(nd.id) || 0;
      d.y += (((r / Math.max(1, depth - 1)) - 0.5) * Math.max(180, depth * 58) - p.y) * 0.16;
      d.x += -p.x * 0.11;
      const len = Math.hypot(d.x, d.y) || 1, step = Math.min(len, temp);
      p.x += (d.x / len) * step; p.y += (d.y / len) * step;
    }
  }
  return resolveBoxCollisions(nodes, pos, 32);
}

function layoutFocusCentricComponent(nodes, edges) {
  const focusNodes = nodes.filter(n => getNodeFocusLevel(n) > 0);
  if (!focusNodes.length) return layoutRadialComponent(nodes, edges);
  if (nodes.length === 1) return new Map([[nodes[0].id, { x: 0, y: 0 }]]);

  const adj = new Map(nodes.map(n => [n.id, new Set()]));
  for (const e of edges) {
    if (e.source !== e.target && adj.has(e.source) && adj.has(e.target)) {
      adj.get(e.source).add(e.target);
      adj.get(e.target).add(e.source);
    }
  }

  if (focusNodes.length === 1) {
    const center = focusNodes[0];
    const dist = new Map([[center.id, 0]]), par = new Map(), q = [center.id];
    while (q.length) {
      const u = q.shift();
      for (const v of adj.get(u)) if (!dist.has(v)) { dist.set(v, dist.get(u) + 1); par.set(v, u); q.push(v); }
    }
    const maxR = Math.max(1, ...dist.values());
    const rings = Array.from({ length: maxR + 1 }, () => []);
    for (const n of nodes) rings[dist.get(n.id) ?? maxR].push(n);

    const pos = new Map([[center.id, { x: 0, y: 0 }]]), ang = new Map([[center.id, 0]]);
    if (rings[1]?.length) {
      const isUp = id => edges.some(e => e.source === id && e.target === center.id && e.targetEnd !== 'none' && e.sourceEnd === 'none');
      const isDn = id => edges.some(e => e.source === center.id && e.target === id && e.targetEnd !== 'none' && e.sourceEnd === 'none');
      const up = rings[1].filter(n => isUp(n.id)), dn = rings[1].filter(n => isDn(n.id) && !isUp(n.id)), oth = rings[1].filter(n => !isUp(n.id) && !isDn(n.id));
      const ord = [...up, ...oth, ...dn];
      const rx = Math.max(188, ord.length * 32), ry = Math.max(142, ord.length * 24);
      const startA = -Math.PI / 2 - ((up.length - 1) * (Math.PI * 2 / ord.length)) / 2;
      ord.forEach((n, i) => {
        const a = startA + (i * Math.PI * 2) / ord.length;
        ang.set(n.id, a);
        pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry });
      });
    }
    for (let r = 2; r < rings.length; r++) {
      const rx = 188 + (r - 1) * 160, ry = 142 + (r - 1) * 124;
      const des = rings[r].sort((a, b) => (ang.get(par.get(a.id)) ?? 0) - (ang.get(par.get(b.id)) ?? 0)).map(n => ({ n, a: ang.get(par.get(n.id)) ?? 0 }));
      const minStep = Math.max(0.32, (Math.PI * 2) / Math.max(rings[r].length * 1.4, 8));
      for (let i = 1; i < des.length; i++) if (des[i].a - des[i - 1].a < minStep) des[i].a = des[i - 1].a + minStep;
      des.forEach(({ n, a }) => { ang.set(n.id, a); pos.set(n.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
    }
    const resolved = resolveBoxCollisions(nodes, pos, 28);
    const cp = resolved.get(center.id) || { x: 0, y: 0 };
    for (const p of resolved.values()) { p.x = Math.round(p.x - cp.x); p.y = Math.round(p.y - cp.y); }
    return resolved;
  }

  const focusIds = new Set(focusNodes.map(n => n.id));
  const bfsFrom = startId => {
    const d = new Map([[startId, 0]]), q = [startId];
    while (q.length) {
      const u = q.shift();
      for (const v of adj.get(u)) if (!d.has(v)) { d.set(v, d.get(u) + 1); q.push(v); }
    }
    return d;
  };
  const distMaps = new Map(focusNodes.map(f => [f.id, bfsFrom(f.id)]));
  const clusters = new Map(focusNodes.map(f => [f.id, []]));

  for (const n of nodes) {
    if (focusIds.has(n.id)) continue;
    let bestF = focusNodes[0], bestScore = Infinity;
    for (const f of focusNodes) {
      const rawD = distMaps.get(f.id).get(n.id) ?? 99;
      const sc = rawD - getNodeFocusLevel(f) * 0.15;
      if (sc < bestScore) { bestScore = sc; bestF = f; }
    }
    clusters.get(bestF.id).push(n);
  }

  const tierLevels = [...new Set(focusNodes.map(f => getNodeFocusLevel(f)))].sort((a, b) => b - a);
  const tiers = tierLevels.map(lv => focusNodes.filter(f => getNodeFocusLevel(f) === lv));
  const clusterRadius = f => {
    const cnt = clusters.get(f.id).length;
    return cnt === 0 ? 74 : Math.min(200, 118 + cnt * 15);
  };

  const pos = new Map();
  let curRingR = 0;

  tiers.forEach((tier, tIdx) => {
    if (tIdx === 0 && tier.length === 1) {
      pos.set(tier[0].id, { x: 0, y: 0 });
      curRingR = clusterRadius(tier[0]) + 70;
    } else if (tIdx === 0 && tier.length === 2) {
      const sep = Math.max(185, (clusterRadius(tier[0]) + clusterRadius(tier[1])) * 0.72);
      pos.set(tier[0].id, { x: -sep, y: 0 });
      pos.set(tier[1].id, { x: sep, y: 0 });
      curRingR = sep + Math.max(clusterRadius(tier[0]), clusterRadius(tier[1])) + 55;
    } else {
      const maxSubR = Math.max(...tier.map(clusterRadius));
      const ringR = tIdx === 0
        ? Math.max(200, (tier.length * (maxSubR * 1.15)) / Math.PI)
        : Math.max(curRingR + maxSubR * 0.78, 255 + (tIdx - 1) * 195);
      const rx = ringR * 1.16, ry = ringR * 0.90;
      const phase = tIdx % 2 === 0 ? -Math.PI / 2 : -Math.PI / 2 + Math.PI / Math.max(2, tier.length);
      tier.forEach((f, i) => {
        const a = phase + (i * Math.PI * 2) / tier.length;
        pos.set(f.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry });
      });
      curRingR = ringR + maxSubR + 55;
    }
  });

  for (const f of focusNodes) {
    const sats = clusters.get(f.id);
    if (!sats.length) continue;
    const cp = pos.get(f.id);
    const isOrigin = Math.hypot(cp.x, cp.y) < 10;
    sats.sort((a, b) => (distMaps.get(f.id).get(a.id) ?? 9) - (distMaps.get(f.id).get(b.id) ?? 9));

    if (isOrigin) {
      const rx = Math.max(150, sats.length * 26), ry = Math.max(118, sats.length * 20);
      sats.forEach((s, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / sats.length;
        pos.set(s.id, { x: cp.x + Math.cos(a) * rx, y: cp.y + Math.sin(a) * ry });
      });
    } else {
      const outA = Math.atan2(cp.y, cp.x);
      const spread = sats.length === 1 ? 0 : Math.min(Math.PI * 1.25, 0.55 + (sats.length - 1) * 0.34);
      const rad = Math.max(132, 112 + sats.length * 12);
      sats.forEach((s, i) => {
        const frac = sats.length === 1 ? 0 : (i / (sats.length - 1) - 0.5);
        const a = outA + frac * spread;
        const dBoost = Math.max(0, ((distMaps.get(f.id).get(s.id) ?? 1) - 1)) * 52;
        pos.set(s.id, { x: cp.x + Math.cos(a) * (rad + dBoost), y: cp.y + Math.sin(a) * (rad + dBoost) * 0.86 });
      });
    }
  }

  const resolved = resolveBoxCollisions(nodes, pos, 28);
  if (tiers[0].length === 1) {
    const mp = resolved.get(tiers[0][0].id) || { x: 0, y: 0 };
    for (const p of resolved.values()) { p.x = Math.round(p.x - mp.x); p.y = Math.round(p.y - mp.y); }
  }
  return resolved;
}

function runSingleComponentLayout(nodes, edges, mode) {
  if (nodes.length === 1 && mode !== 'subcellular_lanes') return new Map([[nodes[0].id, { x: 0, y: 0 }]]);
  if (mode === 'subcellular_lanes') return layoutSubcellularLanesComponent(nodes, edges);
  if (mode === 'focus_centric') return layoutFocusCentricComponent(nodes, edges);
  if (mode === 'hierarchical_tb') return layoutHierarchicalComponent(nodes, edges, false);
  if (mode === 'hierarchical_lr') return layoutHierarchicalComponent(nodes, edges, true);
  if (mode === 'radial') return layoutRadialComponent(nodes, edges);
  if (mode === 'circular') return layoutCircularComponent(nodes, edges);
  return layoutForceComponent(nodes, edges);
}

function runLayoutWithComplexes(nodes, edges, mode, complexes = []) {
  if (!nodes.length) return new Map();
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const activeComplexes = [];
  const memberToSuper = new Map();
  for (const c of (complexes || [])) {
    const members = (c.memberIds || []).map(id => nodeMap.get(id)).filter(Boolean);
    if (members.length >= 2) {
      const superId = `__cpx_${c.id}`;
      const geom = computeComplexDockGeometry(members, c.orientation || 'horizontal');
      const maxFocus = members.reduce((m, n) => Math.max(m, getNodeFocusLevel(n)), 0);
      const primarySubcell = members.find(m => m.subcell)?.subcell || inferNodeSubcellLane(members[0]);
      const superNode = {
        id: superId,
        label: c.name || members.map(m => m.label).join('–'),
        type: 'protein',
        subcell: primarySubcell,
        focusLevel: maxFocus,
        highlighted: maxFocus > 0,
        _overrideSize: { w: geom.boxW, h: geom.boxH }
      };
      activeComplexes.push({ c, members, superId, superNode, geom });
      for (const m of members) memberToSuper.set(m.id, superId);
    }
  }
  if (!activeComplexes.length) return runSingleComponentLayout(nodes, edges, mode);

  const macroNodes = [];
  for (const n of nodes) if (!memberToSuper.has(n.id)) macroNodes.push(n);
  for (const ac of activeComplexes) macroNodes.push(ac.superNode);

  const macroEdges = [], seenEdge = new Set();
  for (const e of edges) {
    const su = memberToSuper.get(e.source) || e.source;
    const sv = memberToSuper.get(e.target) || e.target;
    if (su === sv) continue;
    const k = `${su}->${sv}:${e.sourceEnd}:${e.targetEnd}`;
    if (seenEdge.has(k)) continue;
    seenEdge.add(k);
    macroEdges.push({ ...e, source: su, target: sv });
  }

  const macroPos = runSingleComponentLayout(macroNodes, macroEdges, mode);
  const out = new Map();
  for (const n of nodes) {
    if (!memberToSuper.has(n.id)) out.set(n.id, macroPos.get(n.id) || { x: 0, y: 0 });
  }
  for (const ac of activeComplexes) {
    const cp = macroPos.get(ac.superId) || { x: 0, y: 0 };
    for (const m of ac.members) {
      const off = ac.geom.offsets.get(m.id) || { dx: 0, dy: 0 };
      out.set(m.id, { x: Math.round(cp.x + off.dx), y: Math.round(cp.y + off.dy) });
    }
  }
  if (macroPos._subcellBands) out._subcellBands = macroPos._subcellBands;
  if (macroPos._waypoints) {
    const expandedWp = new Map();
    for (const e of edges) {
      const su = memberToSuper.get(e.source) || e.source;
      const sv = memberToSuper.get(e.target) || e.target;
      if (su === sv) continue;
      const wps = macroPos._waypoints.get(`${su}->${sv}`);
      if (wps) expandedWp.set(`${e.source}->${e.target}`, wps);
    }
    out._waypoints = expandedWp;
  }
  return out;
}

function computeGroupBoxFromNodes(group, memberNodes, posMap) {
  const titleW = estimateTextWidth(group.title || '网络区块') + 76;
  const noteW = group.note ? estimateTextWidth(group.note) * 0.8 + 44 : 0;
  const headerH = group.note ? 48 : 34;
  if (group.collapsed || !memberNodes.length) {
    const w = Math.max(196, Math.min(310, Math.round(Math.max(titleW, noteW))));
    const h = group.collapsed ? (group.note ? 68 : 54) : 96;
    return { w, h, headerH, minX: -w / 2, minY: -h / 2, localRel: new Map(), wpShift: { dx: 0, dy: 0 } };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of memberNodes) {
    const p = posMap.get(n.id) || { x: 0, y: 0 }, sz = getNodeSize(n);
    minX = Math.min(minX, p.x - sz.w / 2); maxX = Math.max(maxX, p.x + sz.w / 2);
    minY = Math.min(minY, p.y - sz.h / 2); maxY = Math.max(maxY, p.y + sz.h / 2);
  }
  const padX = 28, padBottom = 26, padTop = headerH + 22;
  const innerW = maxX - minX, innerH = maxY - minY;
  const w = Math.max(Math.round(innerW + padX * 2), Math.round(Math.max(titleW, noteW, 180)));
  const h = Math.round(innerH + padTop + padBottom);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const localRel = new Map();
  const bodyOffsetY = (padTop - padBottom) / 2;
  for (const n of memberNodes) {
    const p = posMap.get(n.id) || { x: 0, y: 0 };
    localRel.set(n.id, { x: Math.round(p.x - cx), y: Math.round(p.y - cy + bodyOffsetY) });
  }
  return { w, h, headerH, localRel, wpShift: { dx: -cx, dy: -cy + bodyOffsetY } };
}

/* Fit a block (group) rectangle tightly around its CURRENT member positions,
 * using exactly the same paddings / header metrics as the auto-layout engine,
 * so manual drags and auto-layout produce visually identical block frames. */
function fitGroupRectToMembers(group, memberNodes, posMap = null) {
  const pm = posMap || new Map(memberNodes.map(n => [n.id, { x: n.x || 0, y: n.y || 0 }]));
  const box = computeGroupBoxFromNodes(group, memberNodes, pm);
  if (group.collapsed || !memberNodes.length) {
    return { x: group.x || 0, y: group.y || 0, w: box.w, h: box.h };
  }
  return { x: -box.wpShift.dx, y: -box.wpShift.dy, w: box.w, h: box.h };
}

function layoutMacroBlocks(blocks, macroEdges, macroMode) {
  if (blocks.length === 0) return new Map();
  if (blocks.length === 1) return new Map([[blocks[0].id, { x: 0, y: 0 }]]);
  const proxyNodes = blocks.map(b => ({ id: b.id, label: b.title || b.id, type: 'gene' }));
  let pos = new Map();
  if (macroMode === 'focus_centric') {
    const sorted = [...blocks].sort((a, b) => (b.focusLevel || 0) - (a.focusLevel || 0));
    const topLv = sorted[0]?.focusLevel || 0;
    const topBlocks = sorted.filter(b => (b.focusLevel || 0) === topLv && topLv > 0);
    const restBlocks = sorted.filter(b => !topBlocks.includes(b));
    if (topBlocks.length === 1) {
      pos.set(topBlocks[0].id, { x: 0, y: 0 });
      const baseR = Math.max(topBlocks[0].w, topBlocks[0].h) * 0.58 + 150;
      restBlocks.forEach((b, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / Math.max(1, restBlocks.length);
        const r = baseR + Math.max(b.w, b.h) * 0.42;
        pos.set(b.id, { x: Math.cos(a) * r * 1.15, y: Math.sin(a) * r * 0.92 });
      });
    } else if (topBlocks.length >= 2) {
      const rIn = Math.max(210, Math.max(...topBlocks.map(b => b.w)) * 0.68);
      topBlocks.forEach((b, i) => {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / topBlocks.length;
        pos.set(b.id, { x: Math.cos(a) * rIn * 1.15, y: Math.sin(a) * rIn * 0.88 });
      });
      const rOut = rIn + Math.max(...blocks.map(b => Math.max(b.w, b.h))) * 0.85 + 90;
      restBlocks.forEach((b, i) => {
        const a = (i * Math.PI * 2) / Math.max(1, restBlocks.length);
        pos.set(b.id, { x: Math.cos(a) * rOut * 1.15, y: Math.sin(a) * rOut * 0.9 });
      });
    } else {
      const n = blocks.length, rx = Math.max(260, n * 90), ry = Math.max(200, n * 68);
      blocks.forEach((b, i) => { const a = -Math.PI / 2 + (i * Math.PI * 2) / n; pos.set(b.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
    }
  } else if (macroMode === 'circular') {
    const n = blocks.length;
    const maxW = Math.max(...blocks.map(b => b.w)), maxH = Math.max(...blocks.map(b => b.h));
    const rx = Math.max(240, (n * (maxW * 0.65)) / (2 * Math.PI) + maxW * 0.45);
    const ry = Math.max(190, (n * (maxH * 0.65)) / (2 * Math.PI) + maxH * 0.45);
    blocks.forEach((b, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; pos.set(b.id, { x: Math.cos(a) * rx, y: Math.sin(a) * ry }); });
  } else {
    const horiz = macroMode === 'hierarchical_lr';
    const { layers } = computeRanks(proxyNodes, macroEdges);
    const gapIn = 78, gapBet = 92;
    const blockMap = new Map(blocks.map(b => [b.id, b]));
    let priCursor = 0;
    for (const layer of layers) {
      const spans = layer.map(id => horiz ? blockMap.get(id).h : blockMap.get(id).w);
      const thick = Math.max(...layer.map(id => horiz ? blockMap.get(id).w : blockMap.get(id).h));
      const totalSec = spans.reduce((a, b) => a + b, 0) + Math.max(0, layer.length - 1) * gapIn;
      let secCursor = -totalSec / 2;
      const priCenter = priCursor + thick / 2;
      layer.forEach((id, i) => {
        const secCenter = secCursor + spans[i] / 2;
        pos.set(id, horiz ? { x: priCenter, y: secCenter } : { x: secCenter, y: priCenter });
        secCursor += spans[i] + gapIn;
      });
      priCursor += thick + gapBet;
    }
  }
  const pad = 64;
  for (let iter = 0; iter < 40; iter++) {
    let moved = false;
    for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i], b = blocks[j], pa = pos.get(a.id), pb = pos.get(b.id);
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const ox = (a.w + b.w) / 2 + pad - Math.abs(dx), oy = (a.h + b.h) / 2 + pad - Math.abs(dy);
      if (ox > 0 && oy > 0) {
        moved = true;
        if (ox < oy) { const p = (ox / 2 + 2) * (dx >= 0 ? 1 : -1); pa.x -= p; pb.x += p; }
        else { const p = (oy / 2 + 2) * (dy >= 0 ? 1 : -1); pa.y -= p; pb.y += p; }
      }
    }
    if (!moved) break;
  }
  if (macroMode === 'focus_centric') {
    const sorted = [...blocks].sort((a, b) => (b.focusLevel || 0) - (a.focusLevel || 0));
    const topLv = sorted[0]?.focusLevel || 0;
    const topBlocks = sorted.filter(b => (b.focusLevel || 0) === topLv && topLv > 0);
    if (topBlocks.length === 1) {
      const tp = pos.get(topBlocks[0].id) || { x: 0, y: 0 };
      for (const p of pos.values()) { p.x = Math.round(p.x - tp.x); p.y = Math.round(p.y - tp.y); }
      return pos;
    }
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of blocks) {
    const p = pos.get(b.id);
    x0 = Math.min(x0, p.x - b.w / 2); x1 = Math.max(x1, p.x + b.w / 2);
    y0 = Math.min(y0, p.y - b.h / 2); y1 = Math.max(y1, p.y + b.h / 2);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  for (const p of pos.values()) { p.x = Math.round(p.x - cx); p.y = Math.round(p.y - cy); }
  return pos;
}

function computeGraphLayout(graph, overrideMode = null) {
  pruneComplexes(graph);
  const groups = graph.groups || [];
  const groupEdges = graph.groupEdges || [];
  const complexes = graph.complexes || [];
  const requestedMode = overrideMode || graph.layoutMode || 'auto';

  // Global Subcellular Compartment Swimlanes layout overrides block boundaries to show unified cell anatomy!
  if (requestedMode === 'subcellular_lanes' && graph.nodes.length > 0) {
    const pos = runLayoutWithComplexes(graph.nodes, graph.edges, 'subcellular_lanes', complexes);
    const analysis = analyzeTopology(graph.nodes, graph.edges);
    analysis.reason = '已按「胞外/细胞壁 → 质膜 → 细胞质 → 叶绿体/线粒体 → 细胞核 → 表型」亚细胞区室泳道分层排布。';
    return { positions: pos, groupRects: new Map(), activeMode: 'subcellular_lanes', analysis, edgeWaypoints: pos._waypoints || new Map(), subcellBands: pos._subcellBands || [] };
  }

  // Two-level compound layout when network blocks exist!
  if (groups.length > 0) {
    const macroBlocks = [];
    const groupData = new Map();
    const edgeWaypoints = new Map();

    for (const g of groups) {
      const mNodes = graph.nodes.filter(n => n.groupId === g.id);
      const mIdSet = new Set(mNodes.map(n => n.id));
      const mEdges = graph.edges.filter(e => mIdSet.has(e.source) && mIdSet.has(e.target));
      const gAnalysis = analyzeTopology(mNodes, mEdges);
      const maxFocus = mNodes.reduce((m, n) => Math.max(m, getNodeFocusLevel(n)), 0);
      const useFocusInGroup = requestedMode === 'focus_centric' && maxFocus > 0;
      const gMode = useFocusInGroup ? 'focus_centric' : ((!g.layoutMode || g.layoutMode === 'auto') ? gAnalysis.recommended : g.layoutMode);
      const internalPos = mNodes.length ? runLayoutWithComplexes(mNodes, mEdges, gMode, complexes) : new Map();
      const box = computeGroupBoxFromNodes(g, mNodes, internalPos);
      groupData.set(g.id, { group: g, mNodes, box, internalMode: gMode, internalWp: internalPos._waypoints || null });
      macroBlocks.push({ id: g.id, title: g.title, w: box.w, h: box.h, isGroup: true, focusLevel: maxFocus });
    }

    const ungroupedNodes = graph.nodes.filter(n => !n.groupId || !groupData.has(n.groupId));
    const ungroupedIds = new Set(ungroupedNodes.map(n => n.id));
    const ungroupedEdges = graph.edges.filter(e => ungroupedIds.has(e.source) && ungroupedIds.has(e.target));
    const looseBindEdges = [...ungroupedEdges];
    for (const c of complexes) {
      const ms = (c.memberIds || []).filter(id => ungroupedIds.has(id));
      for (let i = 1; i < ms.length; i++) looseBindEdges.push({ source: ms[0], target: ms[i], sourceEnd: 'none', targetEnd: 'none' });
    }
    const looseComps = findConnectedComponents(ungroupedNodes, looseBindEdges);
    const looseData = new Map();
    looseComps.forEach((comp, idx) => {
      const cId = `__loose_${idx}`;
      const cIds = new Set(comp.nodes.map(n => n.id));
      const realEdges = ungroupedEdges.filter(e => cIds.has(e.source) && cIds.has(e.target));
      const cAn = analyzeTopology(comp.nodes, realEdges);
      const cPos = runLayoutWithComplexes(comp.nodes, realEdges, cAn.recommended, complexes);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of comp.nodes) {
        const p = cPos.get(n.id), sz = getNodeSize(n);
        x0 = Math.min(x0, p.x - sz.w / 2); x1 = Math.max(x1, p.x + sz.w / 2);
        y0 = Math.min(y0, p.y - sz.h / 2); y1 = Math.max(y1, p.y + sz.h / 2);
      }
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const rel = new Map();
      for (const n of comp.nodes) { const p = cPos.get(n.id); rel.set(n.id, { x: Math.round(p.x - cx), y: Math.round(p.y - cy) }); }
      looseData.set(cId, { comp, rel, wp: cPos._waypoints || null, shift: { dx: -cx, dy: -cy } });
      const looseFocus = comp.nodes.reduce((m, n) => Math.max(m, getNodeFocusLevel(n)), 0);
      macroBlocks.push({ id: cId, title: cId, w: Math.max(120, Math.round(x1 - x0)), h: Math.max(60, Math.round(y1 - y0)), isGroup: false, focusLevel: looseFocus });
    });

    const macroEdges = [...groupEdges];
    const nodeToMacro = new Map();
    for (const [gid, gd] of groupData) gd.mNodes.forEach(n => nodeToMacro.set(n.id, gid));
    for (const [cid, ld] of looseData) ld.comp.nodes.forEach(n => nodeToMacro.set(n.id, cid));
    for (const e of graph.edges) {
      const mu = nodeToMacro.get(e.source), mv = nodeToMacro.get(e.target);
      if (mu && mv && mu !== mv) macroEdges.push({ source: mu, target: mv, sourceEnd: e.sourceEnd, targetEnd: e.targetEnd });
    }
    const macroNodes = macroBlocks.map(b => ({ id: b.id, label: b.title, type: 'gene' }));
    const macroAnalysis = analyzeTopology(macroNodes, macroEdges);
    const activeMode = requestedMode === 'auto'
      ? (macroAnalysis.recommended === 'force' || macroAnalysis.recommended === 'radial' ? 'hierarchical_tb' : macroAnalysis.recommended)
      : requestedMode;
    const macroPos = layoutMacroBlocks(macroBlocks, macroEdges, activeMode);

    const positions = new Map(), groupRects = new Map();
    for (const [gid, gd] of groupData) {
      const mp = macroPos.get(gid) || { x: 0, y: 0 };
      groupRects.set(gid, { x: mp.x, y: mp.y, w: gd.box.w, h: gd.box.h, headerH: gd.box.headerH });
      for (const [nid, rel] of gd.box.localRel) positions.set(nid, { x: mp.x + rel.x, y: mp.y + rel.y });
      if (gd.internalWp) {
        for (const [k, pts] of gd.internalWp) {
          edgeWaypoints.set(k, pts.map(pt => ({ x: Math.round(mp.x + pt.x + gd.box.wpShift.dx), y: Math.round(mp.y + pt.y + gd.box.wpShift.dy) })));
        }
      }
    }
    for (const [cid, ld] of looseData) {
      const mp = macroPos.get(cid) || { x: 0, y: 0 };
      for (const [nid, rel] of ld.rel) positions.set(nid, { x: mp.x + rel.x, y: mp.y + rel.y });
      if (ld.wp) {
        for (const [k, pts] of ld.wp) {
          edgeWaypoints.set(k, pts.map(pt => ({ x: Math.round(mp.x + pt.x + ld.shift.dx), y: Math.round(mp.y + pt.y + ld.shift.dy) })));
        }
      }
    }
    const baseAn = analyzeTopology(graph.nodes, graph.edges);
    baseAn.reason = `双层模块化排版（${groups.length} 个独立区块 + ${groupEdges.length} 条区块间关系），各区块内部自动择优、宏观采用${LAYOUT_META[activeMode]?.short || '层级'}排布。`;
    return { positions, groupRects, activeMode, analysis: baseAn, edgeWaypoints, subcellBands: [] };
  }

  // Standard single-level layout when no network blocks are defined
  const analysis = analyzeTopology(graph.nodes, graph.edges);
  const activeMode = requestedMode === 'auto' ? analysis.recommended : requestedMode;
  if (!graph.nodes.length) return { positions: new Map(), groupRects: new Map(), activeMode, analysis, edgeWaypoints: new Map(), subcellBands: [] };

  if (activeMode === 'focus_centric' && graph.nodes.some(n => getNodeFocusLevel(n) > 0)) {
    const positions = runLayoutWithComplexes(graph.nodes, graph.edges, 'focus_centric', complexes);
    return { positions, groupRects: new Map(), activeMode, analysis, edgeWaypoints: new Map(), subcellBands: [] };
  }

  const bindEdges = [...graph.edges];
  for (const c of complexes) {
    const ms = c.memberIds || [];
    for (let i = 1; i < ms.length; i++) bindEdges.push({ source: ms[0], target: ms[i], sourceEnd: 'none', targetEnd: 'none' });
  }
  const comps = findConnectedComponents(graph.nodes, bindEdges);
  const compLayouts = comps.map(comp => {
    const cIds = new Set(comp.nodes.map(n => n.id));
    const realEdges = graph.edges.filter(e => cIds.has(e.source) && cIds.has(e.target));
    const pos = runLayoutWithComplexes(comp.nodes, realEdges, activeMode, complexes);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of comp.nodes) {
      const p = pos.get(n.id), sz = getNodeSize(n);
      minX = Math.min(minX, p.x - sz.w / 2); maxX = Math.max(maxX, p.x + sz.w / 2);
      minY = Math.min(minY, p.y - sz.h / 2); maxY = Math.max(maxY, p.y + sz.h / 2);
    }
    return { pos, minX, minY, width: maxX - minX, height: maxY - minY, wp: pos._waypoints || null };
  });
  const positions = new Map(), edgeWaypoints = new Map(), gap = 88, maxRowW = Math.max(900, compLayouts[0].width * 1.45);
  let curX = 0, curY = 0, rowH = 0;
  for (const cl of compLayouts) {
    if (curX > 0 && curX + cl.width > maxRowW) { curX = 0; curY += rowH + gap; rowH = 0; }
    const sx = curX - cl.minX, sy = curY - cl.minY;
    for (const [id, p] of cl.pos) positions.set(id, { x: Math.round(p.x + sx), y: Math.round(p.y + sy) });
    if (cl.wp) {
      for (const [k, pts] of cl.wp) edgeWaypoints.set(k, pts.map(pt => ({ x: Math.round(pt.x + sx), y: Math.round(pt.y + sy) })));
    }
    curX += cl.width + gap; rowH = Math.max(rowH, cl.height);
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of positions.values()) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  for (const p of positions.values()) { p.x = Math.round(p.x - cx); p.y = Math.round(p.y - cy); }
  for (const [k, pts] of edgeWaypoints) edgeWaypoints.set(k, pts.map(pt => ({ x: Math.round(pt.x - cx), y: Math.round(pt.y - cy) })));
  return { positions, groupRects: new Map(), activeMode, analysis, edgeWaypoints, subcellBands: [] };
}
