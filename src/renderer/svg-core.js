/* ============================================================================
 * src/renderer/svg-core.js
 * Cubic B-Spline Multi-Waypoint Routing, Obstacle-Aware Label Placement,
 * PTM Modification Badges, Subcellular Swimlane Backdrops & Static SVG Builder
 * ============================================================================ */

const svgEl = (tag, attrs = {}, text = null) => {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== null) n.textContent = text;
  return n;
};

function rayPolygonDistance(ux, uy, pts) {
  let minT = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    const ex = x2 - x1, ey = y2 - y1, denom = ux * ey - uy * ex;
    if (Math.abs(denom) < 1e-9) continue;
    const t = (x1 * ey - y1 * ex) / denom, s = (x1 * uy - y1 * ux) / denom;
    if (t > 0 && s >= -1e-6 && s <= 1 + 1e-6 && t < minT) minT = t;
  }
  return isFinite(minT) ? minT : 30;
}

function shapeBorderDistance(node, dx, dy) {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return 24;
  const ux = dx / len, uy = dy / len;
  const { w, h } = getNodeSize(node), a = w / 2, b = h / 2;
  const shape = NODE_TYPES[node.type]?.shape || 'rect';
  if (shape === 'ellipse') return 1 / Math.hypot(ux / a, uy / b);
  if (shape === 'diamond') return rayPolygonDistance(ux, uy, [[0, -b], [a, 0], [0, b], [-a, 0]]);
  if (shape === 'hex') { const c = Math.min(14, a * 0.28); return rayPolygonDistance(ux, uy, [[a, 0], [a - c, b], [-a + c, b], [-a, 0], [-a + c, -b], [a - c, -b]]); }
  if (shape === 'cutrect') { const c = 10; return rayPolygonDistance(ux, uy, [[-a + c, -b], [a - c, -b], [a, -b + c], [a, b - c], [a - c, b], [-a + c, b], [-a, b - c], [-a, -b + c]]); }
  if (shape === 'pill') {
    const r = b, cx = a - r;
    const tSide = Math.abs(uy) > 1e-6 ? r / Math.abs(uy) : Infinity;
    if (Math.abs(ux * tSide) <= cx) return tSide;
    const scx = ux >= 0 ? cx : -cx;
    const B = -2 * (ux * scx), C = scx * scx - r * r, disc = B * B - 4 * C;
    if (disc >= 0) { const t = (-B + Math.sqrt(disc)) / 2; if (t > 0) return t; }
  }
  const tx = Math.abs(ux) > 1e-6 ? a / Math.abs(ux) : Infinity;
  const ty = Math.abs(uy) > 1e-6 ? b / Math.abs(uy) : Infinity;
  return Math.min(tx, ty);
}

function segmentHitsRect(ax, ay, bx, by, rx, ry, rw, rh, pad = 10) {
  const vx = bx - ax, vy = by - ay, lenSq = vx * vx + vy * vy;
  if (lenSq < 1) return false;
  const t = Math.max(0.08, Math.min(0.92, ((rx - ax) * vx + (ry - ay) * vy) / lenSq));
  return Math.abs(ax + t * vx - rx) < rw * 0.5 + pad && Math.abs(ay + t * vy - ry) < rh * 0.5 + pad;
}

function segmentHitsNode(ax, ay, bx, by, node) {
  const { w, h } = getNodeSize(node);
  return segmentHitsRect(ax, ay, bx, by, node.x, node.y, w * 1.08, h * 1.08, 10);
}

// Convert polyline [P0, P1, ..., Pm] into a smooth Catmull-Rom Cubic Bézier SVG path (M ... C ... C ...)
function buildCatmullRomCubicSpline(pts, tension = 0.22) {
  if (pts.length === 2) {
    return {
      d: `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`,
      pointAt: t => ({ x: pts[0].x + (pts[1].x - pts[0].x) * t, y: pts[0].y + (pts[1].y - pts[0].y) * t })
    };
  }
  const segs = [];
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1 = { x: p1.x + (p2.x - p0.x) * tension, y: p1.y + (p2.y - p0.y) * tension };
    const c2 = { x: p2.x - (p3.x - p1.x) * tension, y: p2.y - (p3.y - p1.y) * tension };
    d += ` C ${c1.x.toFixed(2)} ${c1.y.toFixed(2)}, ${c2.x.toFixed(2)} ${c2.y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
    segs.push({ p1, c1, c2, p2 });
  }
  const pointAt = t => {
    const clamped = Math.max(0, Math.min(1, t));
    const scaled = clamped * segs.length;
    const idx = Math.min(segs.length - 1, Math.floor(scaled));
    const lt = scaled - idx;
    const u = 1 - lt, s = segs[idx];
    return {
      x: u * u * u * s.p1.x + 3 * u * u * lt * s.c1.x + 3 * u * lt * lt * s.c2.x + lt * lt * lt * s.p2.x,
      y: u * u * u * s.p1.y + 3 * u * u * lt * s.c1.y + 3 * u * lt * lt * s.c2.y + lt * lt * lt * s.p2.y,
    };
  };
  return { d, pointAt };
}

function computeEdgeGeometry(edge, nodeMap, allNodes, parallelIndex, parallelCount, edgeWaypoints = null, obstacleRects = []) {
  const u = nodeMap.get(edge.source), v = nodeMap.get(edge.target);
  if (!u || !v || !Number.isFinite(u.x) || !Number.isFinite(u.y) || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return null;

  // Self-loop feedback
  if (u.id === v.id) {
    const { w, h } = getNodeSize(u), offset = parallelIndex * 18;
    const sx = u.x + w * 0.22, sy = u.y - h / 2 - 4, ex = u.x - w * 0.22, ey = u.y - h / 2 - 4;
    const c1x = u.x + w * 0.65 + offset, c1y = u.y - h / 2 - 58 - offset;
    const c2x = u.x - w * 0.65 - offset, c2y = u.y - h / 2 - 58 - offset;
    const l1 = Math.hypot(sx - c1x, sy - c1y) || 1, l2 = Math.hypot(ex - c2x, ey - c2y) || 1;
    const tSrcX = (sx - c1x) / l1, tSrcY = (sy - c1y) / l1, tEndX = (ex - c2x) / l2, tEndY = (ey - c2y) / l2;
    const sPull = edge.sourceEnd === 'arrow' ? 8.5 : 0, ePull = edge.targetEnd === 'arrow' ? 8.5 : 0;
    return {
      d: `M ${(sx - tSrcX * sPull).toFixed(2)} ${(sy - tSrcY * sPull).toFixed(2)} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${(ex - tEndX * ePull).toFixed(2)} ${(ey - tEndY * ePull).toFixed(2)}`,
      srcPt: { x: sx, y: sy, ux: tSrcX, uy: tSrcY }, tgtPt: { x: ex, y: ey, ux: tEndX, uy: tEndY },
      mid: { x: 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * ex, y: 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ey },
      normal: { x: 0, y: -1 },
      pointAt: t => ({ x: u.x, y: u.y - h / 2 - 44 * Math.sin(Math.PI * t) })
    };
  }

  const dx = v.x - u.x, dy = v.y - u.y, dist = Math.hypot(dx, dy);
  if (dist < 1e-3) return null;
  const nx = -dy / dist, ny = dx / dist;

  // Check if we have valid Sugiyama inter-layer dummy-node waypoints for multi-control-point Cubic B-Spline routing!
  const rawWps = (!u.pinned && !v.pinned && edgeWaypoints) ? edgeWaypoints.get(`${u.id}->${v.id}`) : null;
  if (rawWps && rawWps.length >= 1 && parallelCount === 1) {
    // Filter waypoints to ensure monotonic progression between u and v
    const wps = rawWps.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (wps.length >= 1) {
      const firstWp = wps[0], lastWp = wps[wps.length - 1];
      const duX = firstWp.x - u.x, duY = firstWp.y - u.y, duL = Math.hypot(duX, duY) || 1;
      const dvX = lastWp.x - v.x, dvY = lastWp.y - v.y, dvL = Math.hypot(dvX, dvY) || 1;
      const dU = shapeBorderDistance(u, duX, duY) + (edge.sourceEnd === 'bar' ? 5.5 : 3.5);
      const dV = shapeBorderDistance(v, dvX, dvY) + (edge.targetEnd === 'bar' ? 5.5 : 3.5);
      const sx = u.x + (duX / duL) * dU, sy = u.y + (duY / duL) * dU;
      const ex = v.x + (dvX / dvL) * dV, ey = v.y + (dvY / dvL) * dV;
      const tSrcX = -duX / duL, tSrcY = -duY / duL;
      const tEndX = -dvX / dvL, tEndY = -dvY / dvL;
      const sPull = edge.sourceEnd === 'arrow' ? 8.5 : 0, ePull = edge.targetEnd === 'arrow' ? 8.5 : 0;
      const lsx = sx - tSrcX * sPull, lsy = sy - tSrcY * sPull;
      const lex = ex - tEndX * ePull, ley = ey - tEndY * ePull;
      const spline = buildCatmullRomCubicSpline([{ x: lsx, y: lsy }, ...wps, { x: lex, y: ley }], 0.21);
      const mid = spline.pointAt(0.5);
      return {
        d: spline.d,
        srcPt: { x: sx, y: sy, ux: tSrcX, uy: tSrcY },
        tgtPt: { x: ex, y: ey, ux: tEndX, uy: tEndY },
        mid,
        normal: { x: nx, y: ny },
        pointAt: spline.pointAt,
        isSpline: true
      };
    }
  }

  // Multi-blocker obstacle-avoiding spline or parallel-edge curve
  let blockers = [];
  if (parallelCount === 1) {
    blockers = allNodes.filter(w => w.id !== u.id && w.id !== v.id && segmentHitsNode(u.x, u.y, v.x, v.y, w));
    for (const r of obstacleRects) {
      if (r.excludeIds && (r.excludeIds.includes(u.id) || r.excludeIds.includes(v.id))) continue;
      if (segmentHitsRect(u.x, u.y, v.x, v.y, r.x, r.y, r.w, r.h, 8)) blockers.push({ x: r.x, y: r.y, _w: r.w, _h: r.h });
    }
  }

  // If 2+ distinct intermediate obstacles block a long edge, synthesize a 2-waypoint smooth cubic channel bypass!
  if (parallelCount === 1 && blockers.length >= 2 && dist > 220) {
    let avgDot = 0;
    for (const b of blockers) avgDot += (b.x - (u.x + v.x) / 2) * nx + (b.y - (u.y + v.y) / 2) * ny;
    const side = avgDot >= 0 ? -1 : 1;
    const clearance = Math.min(135, Math.max(76, dist * 0.22));
    const wp1 = { x: u.x + dx * 0.30 + nx * side * clearance, y: u.y + dy * 0.30 + ny * side * clearance };
    const wp2 = { x: u.x + dx * 0.70 + nx * side * clearance, y: u.y + dy * 0.70 + ny * side * clearance };
    const duX = wp1.x - u.x, duY = wp1.y - u.y, duL = Math.hypot(duX, duY) || 1;
    const dvX = wp2.x - v.x, dvY = wp2.y - v.y, dvL = Math.hypot(dvX, dvY) || 1;
    const dU = shapeBorderDistance(u, duX, duY) + (edge.sourceEnd === 'bar' ? 5.5 : 3.5);
    const dV = shapeBorderDistance(v, dvX, dvY) + (edge.targetEnd === 'bar' ? 5.5 : 3.5);
    const sx = u.x + (duX / duL) * dU, sy = u.y + (duY / duL) * dU;
    const ex = v.x + (dvX / dvL) * dV, ey = v.y + (dvY / dvL) * dV;
    const tSrcX = -duX / duL, tSrcY = -duY / duL, tEndX = -dvX / dvL, tEndY = -dvY / dvL;
    const sPull = edge.sourceEnd === 'arrow' ? 8.5 : 0, ePull = edge.targetEnd === 'arrow' ? 8.5 : 0;
    const spline = buildCatmullRomCubicSpline([{ x: sx - tSrcX * sPull, y: sy - tSrcY * sPull }, wp1, wp2, { x: ex - tEndX * ePull, y: ey - tEndY * ePull }], 0.22);
    return {
      d: spline.d,
      srcPt: { x: sx, y: sy, ux: tSrcX, uy: tSrcY },
      tgtPt: { x: ex, y: ey, ux: tEndX, uy: tEndY },
      mid: spline.pointAt(0.5),
      normal: { x: nx, y: ny },
      pointAt: spline.pointAt,
      isSpline: true
    };
  }

  let bend = 0;
  if (parallelCount > 1) {
    bend = (parallelIndex - (parallelCount - 1) / 2) * (u.id < v.id ? 1 : -1) * Math.min(72, Math.max(36, dist * 0.22));
  } else if (blockers.length) {
    let avgDot = 0;
    for (const b of blockers) avgDot += (b.x - (u.x + v.x) / 2) * nx + (b.y - (u.y + v.y) / 2) * ny;
    bend = (avgDot >= 0 ? -1 : 1) * Math.min(118, Math.max(62, dist * 0.26));
  }
  const cx = (u.x + v.x) / 2 + nx * bend, cy = (u.y + v.y) / 2 + ny * bend;
  const duX = cx - u.x, duY = cy - u.y, duL = Math.hypot(duX, duY) || 1;
  const dvX = cx - v.x, dvY = cy - v.y, dvL = Math.hypot(dvX, dvY) || 1;
  const dU = shapeBorderDistance(u, duX, duY) + (edge.sourceEnd === 'bar' ? 5.5 : 3.5);
  const dV = shapeBorderDistance(v, dvX, dvY) + (edge.targetEnd === 'bar' ? 5.5 : 3.5);
  const sx = u.x + (duX / duL) * dU, sy = u.y + (duY / duL) * dU;
  const ex = v.x + (dvX / dvL) * dV, ey = v.y + (dvY / dvL) * dV;
  const lS = Math.hypot(sx - cx, sy - cy) || 1, lE = Math.hypot(ex - cx, ey - cy) || 1;
  const tSrcX = (sx - cx) / lS, tSrcY = (sy - cy) / lS, tEndX = (ex - cx) / lE, tEndY = (ey - cy) / lE;
  const sPull = edge.sourceEnd === 'arrow' ? 8.5 : 0, ePull = edge.targetEnd === 'arrow' ? 8.5 : 0;
  const lsx = sx - tSrcX * sPull, lsy = sy - tSrcY * sPull, lex = ex - tEndX * ePull, ley = ey - tEndY * ePull;
  const d = Math.abs(bend) < 0.5 ? `M ${lsx.toFixed(2)} ${lsy.toFixed(2)} L ${lex.toFixed(2)} ${ley.toFixed(2)}` : `M ${lsx.toFixed(2)} ${lsy.toFixed(2)} Q ${cx.toFixed(2)} ${cy.toFixed(2)}, ${lex.toFixed(2)} ${ley.toFixed(2)}`;
  const pointAt = t => ({ x: (1 - t) * (1 - t) * sx + 2 * (1 - t) * t * cx + t * t * ex, y: (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * cy + t * t * ey });
  return { d, srcPt: { x: sx, y: sy, ux: tSrcX, uy: tSrcY }, tgtPt: { x: ex, y: ey, ux: tEndX, uy: tEndY }, mid: { x: 0.25 * sx + 0.5 * cx + 0.25 * ex, y: 0.25 * sy + 0.5 * cy + 0.25 * ey }, normal: { x: nx, y: ny }, pointAt };
}

function computeRectEdgeGeometry(edge, rectMap, allRects, parallelIndex, parallelCount) {
  const u = rectMap.get(edge.source), v = rectMap.get(edge.target);
  if (!u || !v || u.id === v.id) return null;
  const dx = v.x - u.x, dy = v.y - u.y, dist = Math.hypot(dx, dy) || 1, nx = -dy / dist, ny = dx / dist;
  let bend = 0;
  if (parallelCount > 1) {
    bend = (parallelIndex - (parallelCount - 1) / 2) * (u.id < v.id ? 1 : -1) * Math.min(88, Math.max(44, dist * 0.2));
  } else {
    const blockers = allRects.filter(w => {
      if (w.id === u.id || w.id === v.id) return false;
      const t = Math.max(0.1, Math.min(0.9, ((w.x - u.x) * dx + (w.y - u.y) * dy) / (dist * dist)));
      return Math.abs(u.x + t * dx - w.x) < w.w * 0.52 + 12 && Math.abs(u.y + t * dy - w.y) < w.h * 0.52 + 12;
    });
    if (blockers.length) {
      let avgDot = 0;
      for (const b of blockers) avgDot += (b.x - (u.x + v.x) / 2) * nx + (b.y - (u.y + v.y) / 2) * ny;
      bend = (avgDot >= 0 ? -1 : 1) * Math.min(160, Math.max(82, dist * 0.28));
    }
  }
  const cx = (u.x + v.x) / 2 + nx * bend, cy = (u.y + v.y) / 2 + ny * bend;
  const rectRayDist = (box, rx, ry) => {
    const l = Math.hypot(rx, ry) || 1, ux = rx / l, uy = ry / l;
    const tx = Math.abs(ux) > 1e-6 ? (box.w / 2) / Math.abs(ux) : Infinity;
    const ty = Math.abs(uy) > 1e-6 ? (box.h / 2) / Math.abs(uy) : Infinity;
    return Math.min(tx, ty);
  };
  const duX = cx - u.x, duY = cy - u.y, duL = Math.hypot(duX, duY) || 1;
  const dvX = cx - v.x, dvY = cy - v.y, dvL = Math.hypot(dvX, dvY) || 1;
  const dU = rectRayDist(u, duX, duY) + (edge.sourceEnd === 'bar' ? 7 : 4.5);
  const dV = rectRayDist(v, dvX, dvY) + (edge.targetEnd === 'bar' ? 7 : 4.5);
  const sx = u.x + (duX / duL) * dU, sy = u.y + (duY / duL) * dU;
  const ex = v.x + (dvX / dvL) * dV, ey = v.y + (dvY / dvL) * dV;
  const lS = Math.hypot(sx - cx, sy - cy) || 1, lE = Math.hypot(ex - cx, ey - cy) || 1;
  const tSrcX = (sx - cx) / lS, tSrcY = (sy - cy) / lS, tEndX = (ex - cx) / lE, tEndY = (ey - cy) / lE;
  const sPull = edge.sourceEnd === 'arrow' ? 10 : 0, ePull = edge.targetEnd === 'arrow' ? 10 : 0;
  const lsx = sx - tSrcX * sPull, lsy = sy - tSrcY * sPull, lex = ex - tEndX * ePull, ley = ey - tEndY * ePull;
  const d = Math.abs(bend) < 0.5 ? `M ${lsx.toFixed(2)} ${lsy.toFixed(2)} L ${lex.toFixed(2)} ${ley.toFixed(2)}` : `M ${lsx.toFixed(2)} ${lsy.toFixed(2)} Q ${cx.toFixed(2)} ${cy.toFixed(2)}, ${lex.toFixed(2)} ${ley.toFixed(2)}`;
  return { d, srcPt: { x: sx, y: sy, ux: tSrcX, uy: tSrcY }, tgtPt: { x: ex, y: ey, ux: tEndX, uy: tEndY }, mid: { x: 0.25 * sx + 0.5 * cx + 0.25 * ex, y: 0.25 * sy + 0.5 * cy + 0.25 * ey } };
}

// Obstacle-aware edge label placement: avoids nodes, complex header pills/shells, group headers, and placed labels!
function findCleanLabelPos(geom, lw, lh, allNodes, placedLabels, hasUnknown, extraObstacleRects = []) {
  const baseOffsetY = hasUnknown ? 21 : 0;
  const candidates = [{ x: geom.mid.x, y: geom.mid.y + baseOffsetY }];
  if (geom.pointAt && geom.normal) {
    for (const off of [18, -18, 30, -30, 44, -44]) {
      candidates.push({ x: geom.mid.x + geom.normal.x * off, y: geom.mid.y + geom.normal.y * off + baseOffsetY });
    }
    for (const t of [0.35, 0.65, 0.25, 0.75, 0.45, 0.55]) {
      const pt = geom.pointAt(t);
      candidates.push(
        { x: pt.x, y: pt.y },
        { x: pt.x + geom.normal.x * 20, y: pt.y + geom.normal.y * 20 },
        { x: pt.x - geom.normal.x * 20, y: pt.y - geom.normal.y * 20 },
        { x: pt.x + geom.normal.x * 34, y: pt.y + geom.normal.y * 34 },
        { x: pt.x - geom.normal.x * 34, y: pt.y - geom.normal.y * 34 }
      );
    }
  }
  const score = (cx, cy) => {
    let sc = 0;
    for (const n of allNodes) {
      const sz = getNodeSize(n), ox = (lw + sz.w) / 2 + 6 - Math.abs(cx - n.x), oy = (lh + sz.h) / 2 + 6 - Math.abs(cy - n.y);
      if (ox > 0 && oy > 0) sc += ox * oy * 12;
    }
    for (const ob of extraObstacleRects) {
      const ox = (lw + ob.w) / 2 + 5 - Math.abs(cx - ob.x), oy = (lh + ob.h) / 2 + 5 - Math.abs(cy - ob.y);
      if (ox > 0 && oy > 0) sc += ox * oy * (ob.weight || 8);
    }
    for (const pl of placedLabels) {
      const ox = (lw + pl.w) / 2 + 4 - Math.abs(cx - pl.x), oy = (lh + pl.h) / 2 + 4 - Math.abs(cy - pl.y);
      if (ox > 0 && oy > 0) sc += ox * oy * 4;
    }
    return sc;
  };
  let best = candidates[0], bs = Infinity;
  for (const c of candidates) { const sc = score(c.x, c.y); if (sc < bs) { bs = sc; best = c; if (sc === 0) break; } }
  placedLabels.push({ x: best.x, y: best.y, w: lw, h: lh });
  return best;
}

/* --- Shared SVG Primitive Builders (Node Shapes, Halos, PTM Badges, Subcellular Swimlanes) --- */
function buildNodeShapeSVG(node, dark, mono) {
  const { w, h } = getNodeSize(node), a = w / 2, b = h / 2;
  const spec = NODE_TYPES[node.type] || NODE_TYPES.gene;
  const fill = mono ? (dark ? '#1e2722' : '#ffffff') : (dark ? spec.darkFill : spec.fill);
  const stroke = mono ? (dark ? '#cfd9d2' : '#263029') : (dark ? spec.darkStroke : spec.stroke);
  const g = svgEl('g');
  const dashDeg = Array.isArray(node.ptms) && node.ptms.includes('deg');
  const extraDash = dashDeg ? { 'stroke-dasharray': '4 2.5' } : {};
  if (spec.shape === 'ellipse') g.appendChild(svgEl('ellipse', { class: 'ppath-node-shape', cx: 0, cy: 0, rx: a, ry: b, fill, stroke, 'stroke-width': 1.8, ...extraDash }));
  else if (spec.shape === 'diamond') g.appendChild(svgEl('polygon', { class: 'ppath-node-shape', points: `0,${-b} ${a},0 0,${b} ${-a},0`, fill, stroke, 'stroke-width': 1.8, 'stroke-linejoin': 'round', ...extraDash }));
  else if (spec.shape === 'hex') { const c = Math.min(14, a * 0.28); g.appendChild(svgEl('polygon', { class: 'ppath-node-shape', points: `${a},0 ${a-c},${b} ${-a+c},${b} ${-a},0 ${-a+c},${-b} ${a-c},${-b}`, fill, stroke, 'stroke-width': 1.8, 'stroke-linejoin': 'round', ...extraDash })); }
  else if (spec.shape === 'cutrect') { const c = 10; g.appendChild(svgEl('polygon', { class: 'ppath-node-shape', points: `${-a+c},${-b} ${a-c},${-b} ${a},${-b+c} ${a},${b-c} ${a-c},${b} ${-a+c},${b} ${-a},${b-c} ${-a},${-b+c}`, fill, stroke, 'stroke-width': 1.8, 'stroke-linejoin': 'round', ...extraDash })); }
  else if (spec.shape === 'pill') g.appendChild(svgEl('rect', { class: 'ppath-node-shape', x: -a, y: -b, width: w, height: h, rx: b, ry: b, fill, stroke, 'stroke-width': 1.8, ...extraDash }));
  else if (spec.shape === 'double') {
    g.appendChild(svgEl('rect', { class: 'ppath-node-shape', x: -a, y: -b, width: w, height: h, rx: 10, ry: 10, fill, stroke, 'stroke-width': 1.8 }));
    g.appendChild(svgEl('rect', { x: -a + 4, y: -b + 4, width: w - 8, height: h - 8, rx: 7, ry: 7, fill: 'none', stroke, 'stroke-width': 0.9, opacity: 0.6 }));
  } else g.appendChild(svgEl('rect', { class: 'ppath-node-shape', x: -a, y: -b, width: w, height: h, rx: 8, ry: 8, fill, stroke, 'stroke-width': 1.8, ...(spec.shape === 'tag' ? { 'stroke-dasharray': '6 2' } : extraDash) }));
  return { g, textColor: mono ? (dark ? '#edf3ef' : '#1b241e') : (dark ? spec.darkText : spec.text), stroke };
}

function buildHighlightHaloSVG(node, dark, mono) {
  const lv = getNodeFocusLevel(node) || 1;
  const { w, h } = getNodeSize(node), pad = lv >= 3 ? 6.5 : (lv === 2 ? 5.5 : 4.2), a = w / 2 + pad, b = h / 2 + pad;
  const spec = NODE_TYPES[node.type] || NODE_TYPES.gene;
  const palettes = {
    1: { glow: dark ? '#fbbf24' : '#f59e0b', ring: dark ? '#fcd34d' : '#d97706', stars: '★' },
    2: { glow: dark ? '#fb923c' : '#f97316', ring: dark ? '#fdba74' : '#ea580c', stars: '★★' },
    3: { glow: dark ? '#f87171' : '#ef4444', ring: dark ? '#fca5a5' : '#dc2626', stars: '★★★' },
  };
  const pal = palettes[lv] || palettes[1];
  const glowCol = mono ? (dark ? '#e5efe8' : '#1c2920') : pal.glow;
  const ringCol = mono ? (dark ? '#ffffff' : '#111813') : pal.ring;
  const g = svgEl('g', { 'pointer-events': 'none' });
  const makeShape = (extraPad, attrs) => {
    const aa = a + extraPad, bb = b + extraPad;
    if (spec.shape === 'ellipse') return svgEl('ellipse', { cx: 0, cy: 0, rx: aa, ry: bb, ...attrs });
    if (spec.shape === 'diamond') return svgEl('polygon', { points: `0,${-bb} ${aa},0 0,${bb} ${-aa},0`, 'stroke-linejoin': 'round', ...attrs });
    if (spec.shape === 'hex') { const c = Math.min(15, aa * 0.28); return svgEl('polygon', { points: `${aa},0 ${aa-c},${bb} ${-aa+c},${bb} ${-aa},0 ${-aa+c},${-bb} ${aa-c},${-bb}`, 'stroke-linejoin': 'round', ...attrs }); }
    if (spec.shape === 'cutrect') { const c = 11; return svgEl('polygon', { points: `${-aa+c},${-bb} ${aa-c},${-bb} ${aa},${-bb+c} ${aa},${bb-c} ${aa-c},${bb} ${-aa+c},${bb} ${-aa},${bb-c} ${-aa},${-bb+c}`, 'stroke-linejoin': 'round', ...attrs }); }
    const r = spec.shape === 'pill' ? bb : (spec.shape === 'double' ? 12 : 10);
    return svgEl('rect', { x: -aa, y: -bb, width: aa * 2, height: bb * 2, rx: r, ry: r, ...attrs });
  };
  g.appendChild(makeShape(0, { fill: 'none', stroke: glowCol, 'stroke-width': lv >= 3 ? 9 : (lv === 2 ? 7.5 : 6), opacity: 0.34 }));
  g.appendChild(makeShape(0, { fill: 'none', stroke: ringCol, 'stroke-width': lv >= 3 ? 2.8 : 2.2, 'stroke-dasharray': mono ? '5 2' : 'none' }));
  if (lv >= 3) g.appendChild(makeShape(4.5, { fill: 'none', stroke: glowCol, 'stroke-width': 1.4, 'stroke-dasharray': '4 3', opacity: 0.78 }));
  const bw = lv === 1 ? 18 : (lv === 2 ? 26 : 34);
  const badge = svgEl('g', { transform: `translate(${(w / 2 - 2).toFixed(1)},${(-h / 2 - 3).toFixed(1)})` });
  badge.appendChild(svgEl('rect', { x: -bw / 2, y: -8.5, width: bw, height: 17, rx: 8.5, fill: ringCol, stroke: dark ? '#141b17' : '#ffffff', 'stroke-width': 1.4 }));
  badge.appendChild(svgEl('text', { x: 0, y: 3.4, 'text-anchor': 'middle', 'font-size': 9.5, 'font-weight': 800, fill: '#ffffff', 'letter-spacing': '-0.5px' }, pal.stars));
  g.appendChild(badge);
  return g;
}

function buildPtmBadgesSVG(node, dark, mono) {
  const ptms = Array.isArray(node.ptms) ? node.ptms.filter(k => PTM_SPECS[k]) : [];
  if (!ptms.length) return null;
  const { w, h } = getNodeSize(node);
  const g = svgEl('g', { class: 'ppath-ptm-group', 'pointer-events': 'none' });
  let curX = -w / 2 + 6;
  const y = -h / 2 - 2;
  for (const key of ptms.slice(0, 4)) {
    const sp = PTM_SPECS[key];
    const bw = sp.short.length >= 2 ? 21 : 16;
    const fill = mono ? (dark ? '#e2ece6' : '#1e2822') : sp.fill;
    const txtCol = mono ? (dark ? '#141b17' : '#ffffff') : sp.text;
    const bg = svgEl('g', { transform: `translate(${(curX + bw / 2).toFixed(1)},${y.toFixed(1)})` });
    bg.appendChild(svgEl('rect', {
      x: -bw / 2, y: -8, width: bw, height: 16, rx: 8, ry: 8,
      fill, stroke: dark ? '#141b17' : '#ffffff', 'stroke-width': 1.4
    }));
    bg.appendChild(svgEl('text', {
      x: 0, y: 3.6, 'text-anchor': 'middle', 'font-size': 9.2, 'font-weight': 800, fill: txtCol
    }, sp.short));
    g.appendChild(bg);
    curX += bw + 3;
  }
  return g;
}

function buildSubcellSwimlanesSVG(bands, dark, mono) {
  if (!bands || !bands.length) return null;
  const g = svgEl('g', { class: 'ppath-subcell-lanes' });
  for (const b of bands) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const fill = mono ? (dark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.025)') : (dark ? b.darkFill : b.fill);
    const stroke = mono ? (dark ? '#64748b' : '#94a3b8') : (dark ? b.darkStroke : b.stroke);
    const isMembrane = b.key === 'membrane';
    const isNucleus = b.key === 'nucleus';
    g.appendChild(svgEl('rect', {
      x: b.x0, y: b.y0, width: w, height: h,
      rx: isNucleus ? 28 : 14, ry: isNucleus ? 28 : 14,
      fill, stroke,
      'stroke-width': isMembrane ? 2.4 : 1.5,
      'stroke-dasharray': isNucleus ? '9 5' : (b.key === 'extracellular' ? '4 4' : 'none'),
      opacity: 0.92
    }));
    if (isMembrane) {
      // Phospholipid bilayer double-membrane visual line!
      g.appendChild(svgEl('rect', {
        x: b.x0 + 4, y: b.y0 + 4, width: w - 8, height: Math.max(12, h - 8),
        rx: 11, ry: 11, fill: 'none', stroke, 'stroke-width': 1.1, opacity: 0.55
      }));
    }
    if (isNucleus) {
      // Nuclear envelope inner ring!
      g.appendChild(svgEl('rect', {
        x: b.x0 + 5, y: b.y0 + 5, width: w - 10, height: Math.max(16, h - 10),
        rx: 24, ry: 24, fill: 'none', stroke, 'stroke-width': 1.1, 'stroke-dasharray': '9 5', opacity: 0.55
      }));
    }
    g.appendChild(svgEl('text', {
      x: b.x0 + 16, y: b.y0 + 21, 'font-size': 12, 'font-weight': 700, fill: stroke, opacity: 0.9
    }, `🧬 ${b.name}`));
  }
  return g;
}

function getEdgeColorPalette(e, dark, mono) {
  if (mono) {
    const ink = dark ? '#dce6df' : '#222b25';
    return { shaft: ink, srcHead: ink, tgtHead: ink, badge: ink };
  }
  const cPro = dark ? '#40c080' : '#1e7a4c', cInh = dark ? '#ef635d' : '#c83e3b';
  const cMix = dark ? '#9a8fe0' : '#5c5488', cUnk = dark ? '#f0b44c' : '#b7791f', cLine = dark ? '#93a69c' : '#65756d';
  const ends = [e.sourceEnd, e.targetEnd].filter(x => x !== 'none');
  if (!ends.length) return { shaft: cLine, srcHead: cLine, tgtHead: cLine, badge: cUnk };
  if (ends.includes('arrow') && ends.includes('bar')) return { shaft: cMix, srcHead: e.sourceEnd === 'arrow' ? cPro : cInh, tgtHead: e.targetEnd === 'arrow' ? cPro : cInh, badge: cUnk };
  const main = ends.includes('bar') ? cInh : cPro;
  return { shaft: main, srcHead: main, tgtHead: main, badge: e.unknown ? cUnk : main };
}

function appendEndCapSVG(group, x, y, ux, uy, type, color, scale = 1) {
  if (type === 'none') return;
  const deg = Math.atan2(uy, ux) * 180 / Math.PI;
  if (type === 'arrow') group.appendChild(svgEl('path', { class: 'ppath-edge-cap', d: 'M 0 0 L -11.5 -5.2 L -8.8 0 L -11.5 5.2 Z', fill: color, transform: `translate(${x.toFixed(2)},${y.toFixed(2)}) rotate(${deg.toFixed(2)}) scale(${scale})` }));
  else if (type === 'bar') group.appendChild(svgEl('line', { class: 'ppath-edge-cap', x1: 0, y1: -8.5 * scale, x2: 0, y2: 8.5 * scale, stroke: color, 'stroke-width': 2.8 * scale, 'stroke-linecap': 'round', transform: `translate(${x.toFixed(2)},${y.toFixed(2)}) rotate(${deg.toFixed(2)})` }));
}

/* --- Headless / Embed SVG Element Builder (Used by Obsidian ![[xxx.ppath]] Embeds & DataviewJS) --- */
function renderGraphToDetachedSVG(graph, { dark = false, title = '' } = {}) {
  pruneComplexes(graph);
  const needsCoords = graph.nodes.length > 0 && graph.nodes.every(n => !n.x && !n.y);
  let layoutRes = null;
  if (needsCoords || graph.layoutMode === 'subcellular_lanes') {
    layoutRes = computeGraphLayout(graph);
    if (needsCoords) {
      for (const n of graph.nodes) { const p = layoutRes.positions.get(n.id); if (p) { n.x = p.x; n.y = p.y; } }
      for (const g of (graph.groups || [])) { const r = layoutRes.groupRects?.get(g.id); if (r) { g.x = r.x; g.y = r.y; g.w = r.w; g.h = r.h; } }
    }
  } else {
    layoutRes = computeGraphLayout(graph);
  }

  const mono = !!graph.monochrome;
  const canvasBg = dark ? '#141b17' : '#ffffff';
  const rootG = svgEl('g');
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
  const groups = graph.groups || [];
  const collapsedIds = new Set(groups.filter(g => g.collapsed).map(g => g.id));
  const hiddenIds = new Set(graph.nodes.filter(n => n.groupId && collapsedIds.has(n.groupId)).map(n => n.id));
  const obstacleRects = [];

  if (graph.layoutMode === 'subcellular_lanes' && layoutRes?.subcellBands?.length) {
    const lanesG = buildSubcellSwimlanesSVG(layoutRes.subcellBands, dark, mono);
    if (lanesG) rootG.appendChild(lanesG);
  }

  // Groups
  const groupRectMap = new Map();
  for (const grp of groups) {
    const w = Math.max(170, grp.w || 220), h = Math.max(52, grp.h || 120), x = grp.x || 0, y = grp.y || 0;
    const headerH = grp.note ? 44 : 32;
    groupRectMap.set(grp.id, { id: grp.id, x, y, w, h });
    obstacleRects.push({ x, y: y - h / 2 + headerH / 2, w, h: headerH + 6, weight: 9 });
    const pal = GROUP_COLORS[grp.color] || GROUP_COLORS.emerald;
    const fill = mono ? (dark ? 'rgba(30,39,34,0.45)' : 'rgba(246,248,246,0.7)') : (dark ? pal.darkFill : pal.fill);
    const stroke = mono ? (dark ? '#9fb0a5' : '#4a5a50') : (dark ? pal.darkStroke : pal.stroke);
    const textCol = mono ? (dark ? '#e8f0eb' : '#1b241e') : (dark ? pal.darkText : pal.text);
    const gg = svgEl('g', { transform: `translate(${x.toFixed(2)},${y.toFixed(2)})` });
    gg.appendChild(svgEl('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: 14, ry: 14, fill, stroke, 'stroke-width': 1.8, 'stroke-dasharray': grp.collapsed ? 'none' : '8 4' }));
    gg.appendChild(svgEl('text', { x: -w / 2 + 14, y: -h / 2 + 21, 'font-size': 13, 'font-weight': 700, fill: textCol }, grp.title));
    rootG.appendChild(gg);
  }

  // Complexes
  for (const cpx of (graph.complexes || [])) {
    const members = (cpx.memberIds || []).map(id => nodeMap.get(id)).filter(m => m && !hiddenIds.has(m.id));
    if (members.length < 2) continue;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const m of members) {
      const sz = getNodeSize(m);
      minX = Math.min(minX, m.x - sz.w / 2); maxX = Math.max(maxX, m.x + sz.w / 2);
      minY = Math.min(minY, m.y - sz.h / 2); maxY = Math.max(maxY, m.y + sz.h / 2);
    }
    const padX = 11, padTop = 19, padBot = 9;
    const x = minX - padX, y = minY - padTop, w = (maxX - minX) + padX * 2, h = (maxY - minY) + padTop + padBot;
    const stroke = mono ? (dark ? '#a9bab0' : '#4a5a50') : (dark ? '#a78bfa' : '#7c5ce0');
    const fill = mono ? (dark ? 'rgba(180,194,185,0.10)' : 'rgba(38,48,41,0.05)') : (dark ? 'rgba(139,92,246,0.15)' : 'rgba(124,92,224,0.09)');
    const pillFill = mono ? (dark ? '#233028' : '#eef2ef') : (dark ? '#2b2048' : '#f3effd');
    const titleTxt = `🧩 ${cpx.name || members.map(m => m.label).join('–')}`;
    const pillW = Math.min(w + 26, Math.max(76, estimateTextWidth(titleTxt) * 0.8 + 16));
    const cx = x + w / 2;
    obstacleRects.push({ x: cx, y: y - 0.5, w: pillW + 8, h: 22, weight: 12, excludeIds: cpx.memberIds });
    rootG.appendChild(svgEl('rect', { x: x.toFixed(2), y: y.toFixed(2), width: w.toFixed(2), height: h.toFixed(2), rx: 20, ry: 20, fill, stroke, 'stroke-width': 1.9 }));
    rootG.appendChild(svgEl('rect', { x: (cx - pillW / 2).toFixed(2), y: (y - 9.5).toFixed(2), width: pillW.toFixed(2), height: 18, rx: 9, ry: 9, fill: pillFill, stroke, 'stroke-width': 1.2 }));
    rootG.appendChild(svgEl('text', { x: cx.toFixed(2), y: (y + 3).toFixed(2), 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 700, fill: stroke }, titleTxt));
  }

  // Edges
  const visibleNodes = graph.nodes.filter(n => !hiddenIds.has(n.id));
  const placedLabels = [];
  const pairGroups = new Map();
  for (const e of graph.edges) {
    if (hiddenIds.has(e.source) || hiddenIds.has(e.target)) continue;
    const k = e.source < e.target ? `${e.source}__${e.target}` : `${e.target}__${e.source}`;
    if (!pairGroups.has(k)) pairGroups.set(k, []);
    pairGroups.get(k).push(e);
  }
  for (const e of graph.edges) {
    if (hiddenIds.has(e.source) || hiddenIds.has(e.target)) continue;
    const k = e.source < e.target ? `${e.source}__${e.target}` : `${e.target}__${e.source}`;
    const grp = pairGroups.get(k);
    const geom = computeEdgeGeometry(e, nodeMap, visibleNodes, grp.indexOf(e), grp.length, layoutRes?.edgeWaypoints, obstacleRects);
    if (!geom) continue;
    const colors = getEdgeColorPalette(e, dark, mono);
    const g = svgEl('g');
    const shaftAttrs = { d: geom.d, fill: 'none', stroke: colors.shaft, 'stroke-width': 2.2, 'stroke-linecap': 'round' };
    if (e.style === 'dashed') shaftAttrs['stroke-dasharray'] = '7 5';
    g.appendChild(svgEl('path', shaftAttrs));
    appendEndCapSVG(g, geom.srcPt.x, geom.srcPt.y, geom.srcPt.ux, geom.srcPt.uy, e.sourceEnd, colors.srcHead);
    appendEndCapSVG(g, geom.tgtPt.x, geom.tgtPt.y, geom.tgtPt.ux, geom.tgtPt.uy, e.targetEnd, colors.tgtHead);
    if (e.unknown) {
      const bg = svgEl('g', { transform: `translate(${geom.mid.x.toFixed(2)},${geom.mid.y.toFixed(2)})` });
      bg.appendChild(svgEl('circle', { r: 11, fill: canvasBg, stroke: colors.badge, 'stroke-width': 1.7 }));
      bg.appendChild(svgEl('text', { x: 0, y: 4.3, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 800, fill: colors.badge }, '?'));
      g.appendChild(bg);
    }
    const dispLabel = [EDGE_MECHANISMS[e.mechanism]?.badge || '', e.label || ''].filter(Boolean).join(' ');
    if (graph.showEdgeLabels !== false && dispLabel) {
      const txt = dispLabel.length > 18 ? dispLabel.slice(0, 17) + '…' : dispLabel;
      const lw = estimateTextWidth(txt) * 0.8 + 12;
      const lp = findCleanLabelPos(geom, lw, 19, visibleNodes, placedLabels, e.unknown, obstacleRects);
      const lg = svgEl('g', { transform: `translate(${lp.x.toFixed(2)},${lp.y.toFixed(2)})` });
      lg.appendChild(svgEl('rect', { x: -lw / 2, y: -9.5, width: lw, height: 19, rx: 5, fill: canvasBg, stroke: dark ? '#2d3b33' : '#dce4d8', 'stroke-width': 1, opacity: 0.94 }));
      lg.appendChild(svgEl('text', { x: 0, y: 3.6, 'text-anchor': 'middle', 'font-size': 10.5, fill: dark ? '#b8cabf' : '#4a5d51' }, txt));
      g.appendChild(lg);
    }
    rootG.appendChild(g);
  }

  // Nodes
  for (const n of visibleNodes) {
    const g = svgEl('g', { transform: `translate(${n.x.toFixed(2)},${n.y.toFixed(2)})` });
    if (getNodeFocusLevel(n) > 0) g.appendChild(buildHighlightHaloSVG(n, dark, mono));
    const { g: shapeG, textColor } = buildNodeShapeSVG(n, dark, mono);
    g.appendChild(shapeG);
    g.appendChild(svgEl('text', { x: 0, y: 4.5, 'text-anchor': 'middle', 'font-size': 13.2, 'font-weight': 700, 'font-style': n.italic ? 'italic' : 'normal', fill: textColor }, n.label));
    const ptmG = buildPtmBadgesSVG(n, dark, mono);
    if (ptmG) g.appendChild(ptmG);
    rootG.appendChild(g);
  }

  // Group Macro Edges
  const allRects = [...groupRectMap.values()];
  for (const ge of (graph.groupEdges || [])) {
    const geom = computeRectEdgeGeometry(ge, groupRectMap, allRects, 0, 1);
    if (!geom) continue;
    const colors = getEdgeColorPalette(ge, dark, mono);
    const gg = svgEl('g');
    const shaftAttrs = { d: geom.d, fill: 'none', stroke: colors.shaft, 'stroke-width': 3.2, 'stroke-linecap': 'round' };
    if (ge.style === 'dashed') shaftAttrs['stroke-dasharray'] = '9 6';
    gg.appendChild(svgEl('path', shaftAttrs));
    appendEndCapSVG(gg, geom.srcPt.x, geom.srcPt.y, geom.srcPt.ux, geom.srcPt.uy, ge.sourceEnd, colors.srcHead, 1.25);
    appendEndCapSVG(gg, geom.tgtPt.x, geom.tgtPt.y, geom.tgtPt.ux, geom.tgtPt.uy, ge.targetEnd, colors.tgtHead, 1.25);
    rootG.appendChild(gg);
  }

  // Compute viewBox bounds
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of visibleNodes) {
    const sz = getNodeSize(n);
    x0 = Math.min(x0, n.x - sz.w / 2 - 36); x1 = Math.max(x1, n.x + sz.w / 2 + 36);
    y0 = Math.min(y0, n.y - sz.h / 2 - 44); y1 = Math.max(y1, n.y + sz.h / 2 + 36);
  }
  for (const g of groups) {
    const w = g.w || 220, h = g.h || 120;
    x0 = Math.min(x0, (g.x || 0) - w / 2 - 28); x1 = Math.max(x1, (g.x || 0) + w / 2 + 28);
    y0 = Math.min(y0, (g.y || 0) - h / 2 - 28); y1 = Math.max(y1, (g.y || 0) + h / 2 + 28);
  }
  if (layoutRes?.subcellBands?.length) {
    for (const b of layoutRes.subcellBands) {
      x0 = Math.min(x0, b.x0 - 20); x1 = Math.max(x1, b.x1 + 20);
      y0 = Math.min(y0, b.y0 - 20); y1 = Math.max(y1, b.y1 + 20);
    }
  }
  if (!isFinite(x0)) { x0 = -200; y0 = -120; x1 = 200; y1 = 120; }
  const vbW = Math.max(320, Math.round(x1 - x0)), vbH = Math.max(180, Math.round(y1 - y0));
  const svg = svgEl('svg', {
    xmlns: SVG_NS,
    viewBox: `${Math.round(x0)} ${Math.round(y0)} ${vbW} ${vbH}`,
    width: '100%',
    height: '100%',
    style: 'display:block;max-height:460px;font-family:-apple-system,"PingFang SC","Noto Sans CJK SC","Source Han Sans SC","WenQuanYi Micro Hei","Microsoft YaHei",sans-serif;'
  });
  if (title) svg.setAttribute('aria-label', title);
  svg.appendChild(rootG);
  return { svg, bounds: { x0, y0, vbW, vbH } };
}
