/* ============================================================================
 * src/core/dsl.js
 * PlantPath Regulatory DSL Parser & Serializer
 * Supports: ->, -|, -.>, -.|, <->, |-|, |->, -?-, ->?,
 *           PTM/Subcellular tags {+P,+Ub,⊗,@质膜},
 *           Literature provenance @文献[Author Year|tier],
 *           @区块, @区块关系, @自由画布, @复合体
 * ============================================================================ */

const EDGE_OPERATORS = [
  { re: /^<-\.\?\|$/,    sourceEnd: 'arrow', targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^<\.\.\?\|$/,   sourceEnd: 'arrow', targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^\|-\.\?>\??$/, sourceEnd: 'bar',   targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^\|-\.>\?$/,    sourceEnd: 'bar',   targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^<-\.\|\?$/,    sourceEnd: 'arrow', targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^<-\?>?\|$/,    sourceEnd: 'arrow', targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^<--?\|\?$/,    sourceEnd: 'arrow', targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^\|--?>\?$/,    sourceEnd: 'bar',   targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^\|-\?->$/,     sourceEnd: 'bar',   targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^<-\.>\?$/,     sourceEnd: 'arrow', targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^<\.\.>\?$/,    sourceEnd: 'arrow', targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^<-\.\?->$/,    sourceEnd: 'arrow', targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^<--?>\?$/,     sourceEnd: 'arrow', targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^<-\?->$/,      sourceEnd: 'arrow', targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^\|-\.\|\?$/,   sourceEnd: 'bar',   targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^\|-\.\?-\|$/,  sourceEnd: 'bar',   targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^\|--?\|\?$/,   sourceEnd: 'bar',   targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^\|-\?-\|$/,    sourceEnd: 'bar',   targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^<-\.>$|^<\.\.>$|^<-\.->$/,       sourceEnd: 'arrow', targetEnd: 'arrow', style: 'dashed', unknown: false },
  { re: /^\|-\.\|$|^\|\.\.\|$|^\|-\.-\|$/, sourceEnd: 'bar',   targetEnd: 'bar',   style: 'dashed', unknown: false },
  { re: /^\|-\.>$|^\|-\.->$|^\|..\>$/,     sourceEnd: 'bar',   targetEnd: 'arrow', style: 'dashed', unknown: false },
  { re: /^<-\.\|$|^<\.\.\|$|^<-\.-\|$/,    sourceEnd: 'arrow', targetEnd: 'bar',   style: 'dashed', unknown: false },
  { re: /^<--?>$|^↔$/,                     sourceEnd: 'arrow', targetEnd: 'arrow', style: 'solid',  unknown: false },
  { re: /^\|--?\|$/,                       sourceEnd: 'bar',   targetEnd: 'bar',   style: 'solid',  unknown: false },
  { re: /^\|--?>$/,                        sourceEnd: 'bar',   targetEnd: 'arrow', style: 'solid',  unknown: false },
  { re: /^<--?\|$/,                        sourceEnd: 'arrow', targetEnd: 'bar',   style: 'solid',  unknown: false },
  { re: /^-\.>\?$|^-\.\?>?$|^\.\.>\?$|^-\.\?->$/,       sourceEnd: 'none', targetEnd: 'arrow', style: 'dashed', unknown: true },
  { re: /^-\.\|\?$|^-\.-\|\?$|^\.\.\|\?$|^-\.\?-\|$/,   sourceEnd: 'none', targetEnd: 'bar',   style: 'dashed', unknown: true },
  { re: /^--?>\?$|^-\?->$/,                sourceEnd: 'none',  targetEnd: 'arrow', style: 'solid',  unknown: true },
  { re: /^--?\|\?$|^-\?-\|$/,              sourceEnd: 'none',  targetEnd: 'bar',   style: 'solid',  unknown: true },
  { re: /^-\.\?-?$|^\.\.\?\.\.?$|^-\.\?-\.$/, sourceEnd: 'none', targetEnd: 'none', style: 'dashed', unknown: true },
  { re: /^--?\?--?$|^\?$/,                 sourceEnd: 'none',  targetEnd: 'none',  style: 'solid',  unknown: true },
  { re: /^-\.>$|^-\.->$|^-\.-?>$|^-->\.$|^\.\.>$/, sourceEnd: 'none', targetEnd: 'arrow', style: 'dashed', unknown: false },
  { re: /^-\.\|$|^-\.-\|$|^\.\.\|$|^--\|\.$/,      sourceEnd: 'none', targetEnd: 'bar',   style: 'dashed', unknown: false },
  { re: /^--?>$|^→$/,                      sourceEnd: 'none',  targetEnd: 'arrow', style: 'solid',  unknown: false },
  { re: /^--?\|$|^⊣$|^┫$/,                 sourceEnd: 'none',  targetEnd: 'bar',   style: 'solid',  unknown: false },
  { re: /^--$/,                            sourceEnd: 'none',  targetEnd: 'none',  style: 'solid',  unknown: false },
  { re: /^-\.-$|^\.\.$/,                   sourceEnd: 'none',  targetEnd: 'none',  style: 'dashed', unknown: false },
];

const OP_TOKEN_REGEX = /(\s+(?:<-\.\?\|>|<\.\.\?\||\|-\.\?>\??|\|-\.>\?|<-\.\|\?|<-\?>?\||<--?\|\?|\|--?>\?|\|-\?->|<-\.>\?|<\.\.>\?|<-\.\?->|<--?>\?|<-\?->|\|-\.\|\?|\|-\.\?-\||\|--?\|\?|\|-\?-\||<-\.->|<-\.>|<\.\.>|\|-\.-\||\|-\.\||\|\.\.\||\|-\.->|\|-\.>|\|\.\.>|<-\.-\||<-\.\||<\.\.\||<-->|<->|↔|\|--\||\|-\||\|-->|\|->|<--\||<-\||-\.\?->|-\.>\?|\.\.>\?|-\.\?-\||-\.-\|\?|-\.\|\?|\.\.\|\?|--?>\?|-\?->|--?\|\?|-\?-\||-\.\?-\.|-\.\?-?|\.\.\?\.\.?|--?\?--?|\?|-\.->|-\.>|-->\.|\.\.>|-\.-\||-\.\||\.\.\||--\|\.|-->|->|→|--\||-\||⊣|┫|-\.-|\.\.|--)\s+)/;

function normalizeLine(raw) {
  return String(raw || '')
    .replace(/？/g, '?').replace(/：/g, ':').replace(/【/g, '[').replace(/】/g, ']')
    .replace(/｛/g, '{').replace(/｝/g, '}')
    .replace(/—/g, '--').replace(/－/g, '-').replace(/＞/g, '>').replace(/＜/g, '<').replace(/｜/g, '|').trim();
}

function parseNodeModifiers(modStr) {
  const ptms = [];
  let subcell = null;
  let focusLevel = null;
  if (!modStr) return { ptms, subcell, focusLevel };
  for (const rawTok of modStr.split(/[,，\s]+/)) {
    const tok = rawTok.trim();
    if (!tok) continue;
    if (tok === '★★★' || tok === '*3') focusLevel = 3;
    else if (tok === '★★' || tok === '*2') focusLevel = 2;
    else if (tok === '★' || tok === '*1') focusLevel = 1;
    else if (tok.startsWith('@')) {
      const scKey = SUBCELL_ALIASES[tok.slice(1).toLowerCase()];
      if (scKey) subcell = scKey;
    } else {
      const clean = tok.replace(/^\+/, '');
      if (clean === '⊗' || clean.toLowerCase() === 'deg' || clean === '降解') {
        if (!ptms.includes('deg')) ptms.push('deg');
      } else {
        const matchKey = Object.keys(PTM_SPECS).find(k => k.toLowerCase() === clean.toLowerCase());
        if (matchKey && !ptms.includes(matchKey)) ptms.push(matchKey);
      }
    }
  }
  return { ptms, subcell, focusLevel };
}

function formatNodeModifiers(node) {
  const parts = [];
  if (Array.isArray(node.ptms)) {
    for (const p of node.ptms) {
      if (p === 'deg') parts.push('⊗');
      else if (PTM_SPECS[p]) parts.push('+' + p);
    }
  }
  if (node.subcell && SUBCELL_LANE_MAP[node.subcell]) {
    parts.push('@' + SUBCELL_LANE_MAP[node.subcell].short.split('/')[0]);
  }
  const lv = getNodeFocusLevel(node);
  if (lv > 0) parts.push('★'.repeat(lv));
  return parts.length ? `{${parts.join(',')}}` : '';
}

function parseNodeToken(token) {
  let s = token.trim(), type = null, mods = { ptms: [], subcell: null, focusLevel: null };
  const modMatch = s.match(/^(.*?)\{([^}]+)\}\s*$/);
  if (modMatch) {
    s = modMatch[1].trim();
    mods = parseNodeModifiers(modMatch[2]);
  }
  const m = s.match(/^(.*?)\[([^\]]+)\]\s*$/);
  if (m) {
    s = m[1].trim();
    type = TYPE_ALIASES[m[2].trim().toLowerCase()] || null;
  }
  // Support trailing modifier after [Type] OR [Type] after {mod}
  const modMatch2 = s.match(/^(.*?)\{([^}]+)\}\s*$/);
  if (modMatch2) {
    s = modMatch2[1].trim();
    const m2 = parseNodeModifiers(modMatch2[2]);
    if (m2.ptms.length) mods.ptms = m2.ptms;
    if (m2.subcell) mods.subcell = m2.subcell;
    if (m2.focusLevel != null) mods.focusLevel = m2.focusLevel;
  }
  return { label: s, explicitType: type, ...mods };
}

function matchOperator(opStr) {
  const clean = opStr.trim();
  for (const def of EDGE_OPERATORS) if (def.re.test(clean)) return { ...def };
  return null;
}

function parseEdgeTrailingMeta(rawComment) {
  let comment = (rawComment || '').trim();
  let sourceRef = '', evidenceTier = '', mechanism = '';
  // Parse @文献[Ref|tier] or @ref[Ref|tier]
  const refMatch = comment.match(/@(?:文献|来源|ref)\[([^\]]+)\]/i);
  if (refMatch) {
    const parts = refMatch[1].split('|').map(x => x.trim());
    sourceRef = parts[0] || '';
    if (parts[1]) {
      const tLow = parts[1].toLowerCase();
      if (EVIDENCE_TIERS[tLow]) evidenceTier = tLow;
      else if (/生化|直连|chip|y2h|co-?ip/.test(tLow)) evidenceTier = 'biochemical';
      else if (/遗传|突变/.test(tLow)) evidenceTier = 'genetic';
      else if (/转录组|组学|rna/.test(tLow)) evidenceTier = 'omics';
      else if (/推测|假说/.test(tLow)) evidenceTier = 'putative';
    }
    comment = comment.replace(refMatch[0], '').trim();
  }
  const mechMatch = comment.match(/@(?:机制|mech)\[([^\]]+)\]/i);
  if (mechMatch) {
    const mk = mechMatch[1].trim().toLowerCase();
    if (EDGE_MECHANISMS[mk]) mechanism = mk;
    comment = comment.replace(mechMatch[0], '').trim();
  }
  return { label: comment, sourceRef, evidenceTier, mechanism };
}

function formatEdgeTrailingMeta(e) {
  const base = (e.label || e.note || '').trim();
  const tags = [];
  if (e.mechanism && EDGE_MECHANISMS[e.mechanism]) tags.push(`@机制[${e.mechanism}]`);
  if (e.sourceRef) {
    tags.push(`@文献[${e.sourceRef}${e.evidenceTier ? '|' + e.evidenceTier : ''}]`);
  }
  const combined = [base, ...tags].filter(Boolean).join(' ');
  return combined ? ' : ' + combined : '';
}

function parseDslLine(rawLine) {
  let line = normalizeLine(rawLine);
  if (!line || line.startsWith('#') || line.startsWith('//') || line.startsWith('@')) return null;
  line = line.replace(/^[-*•]\s+/, '');
  let comment = '';
  const colonIdx = line.indexOf(':');
  if (colonIdx > 0) { comment = line.slice(colonIdx + 1).trim(); line = line.slice(0, colonIdx).trim(); }
  const parts = line.split(OP_TOKEN_REGEX).filter(p => p.trim() !== '');
  if (!parts.length) return null;
  if (parts.length === 1) {
    const nd = parseNodeToken(parts[0]);
    return nd.label ? { nodes: [{ ...nd, note: comment }], edges: [] } : null;
  }
  const meta = parseEdgeTrailingMeta(comment);
  const nodes = [], edges = [];
  for (let i = 0; i < parts.length; i += 2) {
    const nd = parseNodeToken(parts[i]);
    if (!nd.label) return null;
    nodes.push(nd);
    if (i + 2 < parts.length) {
      const op = matchOperator(parts[i + 1]), nextNd = parseNodeToken(parts[i + 2]);
      if (!op || !nextNd.label) return null;
      edges.push({
        sourceLabel: nd.label,
        targetLabel: nextNd.label,
        sourceEnd: op.sourceEnd,
        targetEnd: op.targetEnd,
        style: op.style,
        unknown: op.unknown,
        label: i + 3 >= parts.length ? meta.label : '',
        sourceRef: i + 3 >= parts.length ? meta.sourceRef : '',
        evidenceTier: i + 3 >= parts.length ? meta.evidenceTier : '',
        mechanism: i + 3 >= parts.length ? meta.mechanism : '',
      });
    }
  }
  return { nodes, edges };
}

function edgeToOperator(e) {
  const d = e.style === 'dashed', q = e.unknown ? '?' : '', s = e.sourceEnd || 'none', t = e.targetEnd || 'none';
  if (s === 'none' && t === 'arrow') return d ? (q ? '-.>?' : '-.>') : (q ? '->?' : '->');
  if (s === 'none' && t === 'bar')   return d ? (q ? '-.|?' : '-.|') : (q ? '-|?' : '-|');
  if (s === 'none' && t === 'none')  return d ? '-.?-' : (q ? '-?-' : '--');
  if (s === 'arrow' && t === 'arrow') return d ? (q ? '<-.>?' : '<-.>') : (q ? '<->?' : '<->');
  if (s === 'bar' && t === 'bar')     return d ? (q ? '|-.|?' : '|-.|') : (q ? '|-|?' : '|-|');
  if (s === 'bar' && t === 'arrow')   return d ? (q ? '|-.>?' : '|-.>') : (q ? '|->?' : '|->');
  if (s === 'arrow' && t === 'bar')   return d ? (q ? '<-.|?' : '<-.|') : (q ? '<-|?' : '<-|');
  return '->';
}

function serializeGraphToDsl(graph) {
  const lines = [], nodeMap = new Map((graph.nodes || []).map(n => [n.id, n])), declared = new Set();
  const fmtNode = n => {
    if (!declared.has(n.id)) {
      declared.add(n.id);
      return `${n.label}[${NODE_TYPES[n.type]?.short || '基因'}]${formatNodeModifiers(n)}`;
    }
    return n.label;
  };
  const fmtEdge = e => {
    const u = nodeMap.get(e.source), v = nodeMap.get(e.target);
    if (!u || !v) return null;
    let op = edgeToOperator(e), src = u, tgt = v;
    if (e.sourceEnd !== 'none' && e.targetEnd === 'none') {
      src = v; tgt = u; op = edgeToOperator({ ...e, sourceEnd: 'none', targetEnd: e.sourceEnd });
    }
    return `${fmtNode(src)} ${op} ${fmtNode(tgt)}${formatEdgeTrailingMeta(e)}`;
  };

  const groups = graph.groups || [];
  const emittedEdges = new Set(), emittedNodes = new Set();

  for (const g of groups) {
    lines.push(`@区块 ${g.title} [${g.color || 'emerald'}]${g.note ? ' : ' + g.note : ''}`);
    const gNodeIds = new Set(graph.nodes.filter(n => n.groupId === g.id).map(n => n.id));
    for (const e of graph.edges) {
      if (gNodeIds.has(e.source) && gNodeIds.has(e.target)) {
        const s = fmtEdge(e);
        if (s) { lines.push(s); emittedEdges.add(e.id); emittedNodes.add(e.source); emittedNodes.add(e.target); }
      }
    }
    for (const n of graph.nodes) {
      if (n.groupId === g.id && !emittedNodes.has(n.id)) {
        lines.push(`${fmtNode(n)}${n.note ? ' : ' + n.note : ''}`);
        emittedNodes.add(n.id);
      }
    }
    lines.push('');
  }

  const looseLines = [];
  for (const e of graph.edges) {
    if (emittedEdges.has(e.id)) continue;
    const s = fmtEdge(e);
    if (s) { looseLines.push(s); emittedNodes.add(e.source); emittedNodes.add(e.target); }
  }
  for (const n of graph.nodes) {
    if (!emittedNodes.has(n.id)) looseLines.push(`${fmtNode(n)}${n.note ? ' : ' + n.note : ''}`);
  }
  if (looseLines.length) {
    if (groups.length) lines.push('@自由画布');
    lines.push(...looseLines, '');
  }

  const gEdges = graph.groupEdges || [];
  if (gEdges.length) {
    const gMap = new Map(groups.map(g => [g.id, g]));
    lines.push('@区块关系');
    for (const ge of gEdges) {
      const gu = gMap.get(ge.source), gv = gMap.get(ge.target);
      if (!gu || !gv) continue;
      let op = edgeToOperator(ge), src = gu, tgt = gv;
      if (ge.sourceEnd !== 'none' && ge.targetEnd === 'none') {
        src = gv; tgt = gu; op = edgeToOperator({ ...ge, sourceEnd: 'none', targetEnd: ge.sourceEnd });
      }
      const note = (ge.label || ge.note || '').trim();
      lines.push(`${src.title} ${op} ${tgt.title}${note ? ' : ' + note : ''}`);
    }
  }

  const complexes = graph.complexes || [];
  if (complexes.length) {
    lines.push('');
    for (const c of complexes) {
      const mLabels = (c.memberIds || []).map(id => nodeMap.get(id)?.label).filter(Boolean);
      if (mLabels.length >= 2) {
        const oriTag = c.orientation === 'vertical' ? ' [vertical]' : '';
        lines.push(`@复合体 ${c.name || mLabels.join('–')}${oriTag} : ${mLabels.join(' + ')}`);
      }
    }
  }
  return lines.join('\n').trim();
}

function findOrCreateNode(graph, label, explicitType = null, note = '', groupId = null) {
  const scope = groupId || null;
  let ex = graph.nodes.find(n => n.label.toLowerCase() === label.toLowerCase() && (n.groupId || null) === scope);
  if (ex) {
    if (explicitType) { ex.type = explicitType; ex.italic = NODE_TYPES[explicitType].italic; }
    if (note && !ex.note) ex.note = note;
    return ex;
  }
  const type = explicitType || guessNodeType(label);
  const node = { id: uid('n'), label, type, italic: NODE_TYPES[type].italic, note, x: 0, y: 0, pinned: false, groupId: scope, ptms: [], subcell: null };
  graph.nodes.push(node);
  return node;
}

function findOrCreateGroup(graph, title, color = null, note = '') {
  if (!graph.groups) graph.groups = [];
  let g = graph.groups.find(x => x.title.toLowerCase() === title.toLowerCase());
  if (g) {
    if (color && GROUP_COLORS[color]) g.color = color;
    if (note && !g.note) g.note = note;
    return g;
  }
  const pickedColor = (color && GROUP_COLORS[color]) ? color : GROUP_COLOR_KEYS[graph.groups.length % GROUP_COLOR_KEYS.length];
  g = { id: uid('grp'), title, note, color: pickedColor, layoutMode: 'auto', collapsed: false, x: 0, y: 0, w: 220, h: 120, pinned: false };
  graph.groups.push(g);
  return g;
}

function applyDslToGraph(graph, dslText, replace = false, defaultGroupId = null) {
  if (!graph.groups) graph.groups = [];
  if (!graph.groupEdges) graph.groupEdges = [];
  if (!graph.complexes) graph.complexes = [];
  if (!graph.snapshots) graph.snapshots = [];
  const oldPos = new Map((graph.nodes || []).map(n => [
    n.label.toLowerCase(),
    { x: n.x, y: n.y, pinned: n.pinned, locked: !!n.locked, note: n.note, italic: n.italic, geneInfo: n.geneInfo, highlighted: !!n.highlighted, focusLevel: getNodeFocusLevel(n), ptms: n.ptms || [], subcell: n.subcell || null }
  ]));
  if (replace) { graph.nodes = []; graph.edges = []; graph.groups = []; graph.groupEdges = []; graph.complexes = []; }
  let addedNodes = 0, addedEdges = 0, currentGroupId = defaultGroupId || null, inGroupEdgeMode = false;

  for (const raw of String(dslText || '').split(/\r?\n/)) {
    const norm = normalizeLine(raw);
    if (!norm || norm.startsWith('#') || norm.startsWith('//')) continue;

    const cpxM = norm.match(/^@(?:复合体|互作|complex)\s+(.+)$/i);
    if (cpxM) {
      let rest = cpxM[1].trim(), cName = '', ori = 'horizontal', membersStr = rest;
      const cIdx = rest.indexOf(':');
      if (cIdx > 0) { cName = rest.slice(0, cIdx).trim(); membersStr = rest.slice(cIdx + 1).trim(); }
      if (/\[vertical\]|\[竖排\]|\[纵向\]/i.test(cName)) { ori = 'vertical'; cName = cName.replace(/\[(vertical|竖排|纵向)\]/gi, '').trim(); }
      const rawMembers = membersStr.split(/\s*\+\s*|\s*,\s*|\s*、\s*/).map(s => s.trim()).filter(Boolean);
      const memberNodes = [];
      for (const rm of rawMembers) {
        const parsedTok = parseNodeToken(rm);
        if (!parsedTok.label) continue;
        let nd = graph.nodes.find(x => x.label.toLowerCase() === parsedTok.label.toLowerCase() && (x.groupId || null) === (currentGroupId || null))
          || graph.nodes.find(x => x.label.toLowerCase() === parsedTok.label.toLowerCase());
        if (!nd) { nd = findOrCreateNode(graph, parsedTok.label, parsedTok.explicitType, '', currentGroupId); addedNodes++; }
        if (!memberNodes.some(x => x.id === nd.id)) memberNodes.push(nd);
      }
      if (memberNodes.length >= 2) {
        const targetGid = memberNodes[0].groupId || null;
        memberNodes.forEach(m => { m.groupId = targetGid; });
        const mIds = memberNodes.map(m => m.id);
        graph.complexes = graph.complexes.filter(c => !c.memberIds.some(id => mIds.includes(id)));
        graph.complexes.push({ id: uid('cpx'), name: cName || memberNodes.map(m => m.label).join('–'), memberIds: mIds, orientation: ori, note: '' });
      }
      continue;
    }

    if (/^@(区块关系|模块关系|group-?edges?)/i.test(norm)) { inGroupEdgeMode = true; currentGroupId = null; continue; }
    if (/^@(自由画布|未分组|ungrouped)/i.test(norm)) { inGroupEdgeMode = false; currentGroupId = null; continue; }

    const gm = norm.match(/^@(?:区块|模块|group)\s+(.+)$/i);
    if (gm) {
      inGroupEdgeMode = false;
      let rest = gm[1].trim(), gNote = '', gColor = null;
      const cIdx = rest.indexOf(':');
      if (cIdx > 0) { gNote = rest.slice(cIdx + 1).trim(); rest = rest.slice(0, cIdx).trim(); }
      const cm = rest.match(/^(.*?)\[([^\]]+)\]\s*$/);
      if (cm) { rest = cm[1].trim(); gColor = cm[2].trim().toLowerCase(); }
      if (rest) { const g = findOrCreateGroup(graph, rest, gColor, gNote); currentGroupId = g.id; }
      continue;
    }

    const parsed = parseDslLine(raw);
    if (!parsed) continue;

    if (inGroupEdgeMode) {
      for (const pe of parsed.edges) {
        const gu = findOrCreateGroup(graph, pe.sourceLabel);
        const gv = findOrCreateGroup(graph, pe.targetLabel);
        const dup = graph.groupEdges.find(e => e.source === gu.id && e.target === gv.id && e.sourceEnd === pe.sourceEnd && e.targetEnd === pe.targetEnd && e.style === pe.style && e.unknown === pe.unknown);
        if (dup) { if (pe.label) dup.label = pe.label; }
        else {
          graph.groupEdges.push({ id: uid('ge'), source: gu.id, target: gv.id, sourceEnd: pe.sourceEnd, targetEnd: pe.targetEnd, style: pe.style, unknown: pe.unknown, label: pe.label || '', note: '' });
          addedEdges++;
        }
      }
      continue;
    }

    for (const pn of parsed.nodes) {
      const before = graph.nodes.length;
      const n = findOrCreateNode(graph, pn.label, pn.explicitType, pn.note || '', currentGroupId);
      if (pn.ptms && pn.ptms.length) {
        n.ptms = Array.from(new Set([...(n.ptms || []), ...pn.ptms]));
      }
      if (pn.subcell) n.subcell = pn.subcell;
      if (pn.focusLevel != null) setNodeFocusLevel(n, pn.focusLevel);
      if (graph.nodes.length > before) {
        addedNodes++;
        const prev = oldPos.get(pn.label.toLowerCase());
        if (prev) {
          n.x = prev.x; n.y = prev.y; n.pinned = prev.pinned; n.locked = !!prev.locked;
          if (!n.note) n.note = prev.note;
          if (prev.geneInfo) n.geneInfo = prev.geneInfo;
          if (pn.focusLevel == null && prev.focusLevel) setNodeFocusLevel(n, prev.focusLevel);
          if ((!n.ptms || !n.ptms.length) && prev.ptms?.length) n.ptms = [...prev.ptms];
          if (!n.subcell && prev.subcell) n.subcell = prev.subcell;
        }
      }
    }
    for (const pe of parsed.edges) {
      const u = findOrCreateNode(graph, pe.sourceLabel, null, '', currentGroupId);
      const v = findOrCreateNode(graph, pe.targetLabel, null, '', currentGroupId);
      const dup = graph.edges.find(e => e.source === u.id && e.target === v.id && e.sourceEnd === pe.sourceEnd && e.targetEnd === pe.targetEnd && e.style === pe.style && e.unknown === pe.unknown && (e.sourceRef || '') === (pe.sourceRef || ''));
      if (dup) {
        if (pe.label) dup.label = pe.label;
        if (pe.sourceRef) dup.sourceRef = pe.sourceRef;
        if (pe.evidenceTier) dup.evidenceTier = pe.evidenceTier;
        if (pe.mechanism) dup.mechanism = pe.mechanism;
      } else {
        graph.edges.push({
          id: uid('e'), source: u.id, target: v.id,
          sourceEnd: pe.sourceEnd, targetEnd: pe.targetEnd, style: pe.style, unknown: pe.unknown,
          label: pe.label || '', note: '',
          sourceRef: pe.sourceRef || '', evidenceTier: pe.evidenceTier || '', mechanism: pe.mechanism || ''
        });
        addedEdges++;
      }
    }
  }
  return { addedNodes, addedEdges };
}

function buildGraphFromDsl(title, dslText, layoutMode = 'auto') {
  const graph = { version: 2, title, layoutMode, monochrome: false, showEdgeLabels: true, nodes: [], edges: [], groups: [], groupEdges: [], complexes: [], snapshots: [] };
  applyDslToGraph(graph, dslText, true);
  const { positions, groupRects } = computeGraphLayout(graph);
  for (const n of graph.nodes) { const p = positions.get(n.id); if (p) { n.x = p.x; n.y = p.y; } }
  for (const g of graph.groups) { const r = groupRects?.get(g.id); if (r) { g.x = r.x; g.y = r.y; g.w = r.w; g.h = r.h; } }
  return graph;
}
