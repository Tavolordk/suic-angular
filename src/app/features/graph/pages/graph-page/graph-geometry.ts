interface Point { x: number; y: number }
interface Vertex extends Point { id: string; radius: number; title: string; subtitle: string }
interface Box { left: number; right: number; top: number; bottom: number }

let context: CanvasRenderingContext2D | null | undefined;
function textWidth(value: string, size: number): number {
  if (context === undefined) {
    context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  }
  if (!context) return value.length * size * 0.8;
  context.font = '700 ' + size + 'px sans-serif';
  return context.measureText(value).width * 1.1;
}

// Reserve the selected state, halo and both SVG text baselines even before selection.
export function bounds(node: Vertex): Box {
  const half = Math.max(node.radius + 22, textWidth(node.title, 10.5) / 2 + 16,
    textWidth(node.subtitle, 8) / 2 + 16);
  return { left: node.x - half, right: node.x + half,
    top: node.y - node.radius - 22, bottom: node.y + node.radius + 42 };
}

// Clip the segment against the open rectangle. Travel along its padded boundary is safe.
function crosses(a: Point, b: Point, box: Box): boolean {
  if (Math.max(a.x, b.x) <= box.left || Math.min(a.x, b.x) >= box.right ||
      Math.max(a.y, b.y) <= box.top || Math.min(a.y, b.y) >= box.bottom) return false;
  let start = 0;
  let end = 1;
  for (const axis of ['x', 'y'] as const) {
    const low = axis === 'x' ? box.left : box.top;
    const high = axis === 'x' ? box.right : box.bottom;
    const delta = b[axis] - a[axis];
    if (!delta) {
      if (a[axis] <= low || a[axis] >= high) return false;
      continue;
    }
    const t1 = (low - a[axis]) / delta;
    const t2 = (high - a[axis]) / delta;
    start = Math.max(start, Math.min(t1, t2));
    end = Math.min(end, Math.max(t1, t2));
    if (end - start < 1e-9) return false;
  }
  return true;
}

interface Connection { sourceId: string; targetId: string }
interface Placed extends Point { box: Box }
interface Segment { a: Placed; b: Placed }

function fits(candidate: Placed, anchors: Placed[], placed: Placed[], segments: Segment[]): boolean {
  const box = candidate.box;
  for (const other of placed) {
    const r = other.box;
    if (Math.hypot(candidate.x - other.x, candidate.y - other.y) < 190 ||
        (box.left < r.right + 8 && box.right > r.left - 8 &&
         box.top < r.bottom + 8 && box.bottom > r.top - 8)) return false;
    // Every incident link must clear third parties, including on shared branches.
    for (const anchor of anchors) {
      if (other !== anchor && crosses(anchor, candidate, r)) return false;
    }
  }
  // A newly placed label must also stay off every earlier segment.
  return !segments.some(({ a, b }) => crosses(a, b, box));
}

function locate(node: Vertex, parent: Placed, anchors: Placed[], placed: Placed[],
                segments: Segment[], angle: number, distance: number, half: number): Placed | undefined {
  // Prefer a short extension. Change direction when a longer ray is still obstructed.
  for (let ring = 0; ring < 14; ring++) {
    const radius = distance + ring * 85;
    const steps = ring < 2 ? 8 : 72;
    for (let step = 0; step <= steps; step++) {
      const theta = angle + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * Math.PI / 36;
      const x = parent.x + radius * Math.cos(theta);
      const y = parent.y + radius * Math.sin(theta);
      const candidate = { x, y, box: { left: x - half, right: x + half,
        top: y - node.radius - 22, bottom: y + node.radius + 42 } };
      if (fits(candidate, anchors, placed, segments)) return candidate;
    }
  }
  return undefined;
}

/** Run after identity reconciliation. Only coordinates change, never the link set. */
export function layoutStraightLinks(nodes: Vertex[], links: Connection[]): void {
  if (nodes.length < 2) return;
  const neighbors = new Map(nodes.map(node => [node.id, new Set<string>()] as const));
  for (const link of links) {
    neighbors.get(link.sourceId)?.add(link.targetId);
    neighbors.get(link.targetId)?.add(link.sourceId);
  }
  const shapes = nodes.map(bounds);
  const root = nodes[0];
  // Retry with more separation if a crowded hub has no clear direction left.
  for (let scale = 1; scale <= 6; scale *= 1.25) {
    const origin = { x: root.x, y: root.y, box: shapes[0] };
    const placed: Placed[] = [origin];
    const segments: Segment[] = [];
    const positions = new Map([[root.id, origin]]);
    for (let i = 1; i < nodes.length; i++) {
      const node = nodes[i];
      const adjacent = neighbors.get(node.id)!;
      const anchors: Placed[] = [];
      let base = root;
      for (const id of adjacent) {
        const point = positions.get(id);
        if (!point) continue;
        if (!anchors.length) base = nodes[placed.indexOf(point)];
        anchors.push(point);
      }
      const dx = node.x - base.x, dy = node.y - base.y;
      const candidate = locate(node, anchors[0] ?? origin, anchors, placed, segments,
        Math.atan2(dy, dx), Math.max(200, Math.hypot(dx, dy)) * scale,
        (shapes[i].right - shapes[i].left) / 2);
      if (!candidate) break;
      placed.push(candidate);
      positions.set(node.id, candidate);
      for (const a of anchors) segments.push({ a, b: candidate });
    }
    if (placed.length !== nodes.length) continue;
    placed.forEach(({ x, y }, i) => {
      if (Math.abs(nodes[i].x - x) > 1e-6) nodes[i].x = x;
      if (Math.abs(nodes[i].y - y) > 1e-6) nodes[i].y = y;
    });
    return;
  }

  // Exceptional case: hubs connected to many of the same neighbors can block
  // every candidate. A convex polygon puts each vertex outside all other chords.
  // Fit its radius to the actual links, keeping the root at its original position.
  const step = 2 * Math.PI / nodes.length;
  const unit = nodes.map((_, i) => ({ x: Math.cos(step * i), y: Math.sin(step * i) }));
  const indices = new Map(nodes.map((node, i) => [node.id, i] as const));
  const margin = Math.max(100, ...shapes.map(b => Math.hypot(b.right - b.left, b.bottom - b.top) / 2 + 10));
  let radius = margin / Math.sin(step / 2);
  for (const link of links) {
    const from = indices.get(link.sourceId);
    const to = indices.get(link.targetId);
    if (from === undefined || to === undefined || from === to) continue;
    const a = unit[from], b = unit[to];
    const dx = b.x - a.x, dy = b.y - a.y;
    unit.forEach((point, i) => {
      if (i === from || i === to) return;
      const t = Math.max(0, Math.min(1,
        ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
      const gap = Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
      radius = Math.max(radius, margin / gap);
    });
  }
  nodes.forEach((node, i) => {
    node.x = root.x + (unit[i].x - 1) * radius;
    node.y = root.y + unit[i].y * radius;
  });
}
