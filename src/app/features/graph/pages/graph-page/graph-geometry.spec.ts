import { bounds, layoutStraightLinks } from './graph-geometry';

describe('Straight graph links', () => {
  const node = (id: string, x: number, y: number) =>
    ({ id, x, y, radius: 29, title: 'Persona vinculada', subtitle: 'Descripción' });
  const connect = (sourceId: string, targetId: string) => ({ sourceId, targetId });

  function verify(nodes: ReturnType<typeof node>[], links: ReturnType<typeof connect>[]) {
    layoutStraightLinks(nodes, links);
    for (const [i, current] of nodes.entries()) {
      const box = bounds(current);
      for (const other of nodes.slice(i + 1)) {
        const b = bounds(other);
        expect(box.right <= b.left || box.left >= b.right ||
          box.top >= b.bottom || box.bottom <= b.top).toBe(true);
      }
      for (const link of links) {
        const a = nodes.find(n => n.id === link.sourceId)!;
        const b = nodes.find(n => n.id === link.targetId)!;
        if (a === current || b === current) continue;
        // Separating axes: x, y or the normal to the straight segment.
        const sides = [box.left, box.right].flatMap(x => [box.top, box.bottom].map(y =>
          (a.y - b.y) * (x - a.x) + (b.x - a.x) * (y - a.y)));
        expect(Math.min(...sides) >= 0 || Math.max(...sides) <= 0 ||
          Math.max(a.x, b.x) <= box.left || Math.min(a.x, b.x) >= box.right ||
          Math.max(a.y, b.y) <= box.top || Math.min(a.y, b.y) >= box.bottom).toBe(true);
      }
    }
  }

  it('keeps the root and the first clear connection fixed', () => {
    const nodes = [node('root', 0, 0), node('person', 320, 0), node('vehicle', 650, 0)];
    verify(nodes, [connect('root', 'person'), connect('root', 'vehicle')]);
    expect(nodes[0].x).toBe(0);
    expect(nodes[1].x).toBe(320);
    expect(nodes[2].y === 0).toBe(false);
  });

  it('keeps new captions off prior links and handles shared and reciprocal links', () => {
    const nodes = [node('root', 0, 0), node('a', 650, 0), node('b', 320, -50), node('c', 320, -50)];
    verify(nodes, [connect('root', 'a'), connect('root', 'b'), connect('a', 'c'),
      connect('b', 'c'), connect('c', 'b')]);
  });

  it('separates two expanded groups of eight links', () => {
    const nodes = [node('root', 0, 0)];
    const links: ReturnType<typeof connect>[] = [];
    for (let i = 0; i < 16; i++) {
      const parent = i < 8 ? nodes[0] : nodes[1];
      const angle = (i % 8) * Math.PI / 4;
      nodes.push(node(String(i), parent.x + 320 * Math.cos(angle), parent.y + 320 * Math.sin(angle)));
      links.push(connect(parent.id, String(i)));
    }
    verify(nodes, links);
    expect(links.length).toBe(16);
  });
});
