import type { NavGrid } from './navgrid';
import { EDGE_DROP } from './navgrid';

/** Extra per-node cost hook (danger map, flank avoidance, ...). Must return >= 0. */
export type CostFn = (node: number) => number;

/**
 * A* pathfinder over a NavGrid. All working buffers are allocated once and reused,
 * so a search allocates only the returned path.
 */
export class Pathfinder {
  private g: Float32Array;
  private from: Int32Array;
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private heap: Int32Array;
  private f: Float32Array;
  private heapSize = 0;
  private gen = 1;
  searches = 0;
  expanded = 0;

  constructor(private nav: NavGrid) {
    const n = nav.count;
    this.g = new Float32Array(n); this.from = new Int32Array(n);
    this.stamp = new Uint32Array(n); this.closed = new Uint32Array(n);
    this.heap = new Int32Array(n * 4); this.f = new Float32Array(n);
  }

  /**
   * Returns node ids from start to goal (inclusive) or null when unreachable.
   * maxExpand bounds the cost of a single search (mobile friendly).
   */
  find(start: number, goal: number, extraCost?: CostFn, maxExpand = 6000): number[] | null {
    const nav = this.nav;
    if (start < 0 || goal < 0) return null;
    this.searches++;
    if (start === goal) return [start];
    const gen = ++this.gen;
    this.heapSize = 0;
    const gx = nav.x[goal], gy = nav.y[goal], gz = nav.z[goal];
    const h = (i: number) => Math.hypot(nav.x[i] - gx, (nav.y[i] - gy) * 1.5, nav.z[i] - gz);
    this.stamp[start] = gen; this.g[start] = 0; this.from[start] = -1;
    this.push(start, h(start));
    let expanded = 0;
    while (this.heapSize > 0) {
      const u = this.pop();
      if (u === goal) break;
      if (this.closed[u] === gen) continue;
      this.closed[u] = gen;
      if (++expanded > maxExpand) { this.expanded += expanded; return null; }
      const gu = this.g[u];
      for (let e = nav.edgeStart[u]; e < nav.edgeStart[u + 1]; e++) {
        const v = nav.edgeTo[e];
        if (this.closed[v] === gen) continue;
        let c = nav.edgeCost[e];
        if (extraCost) c += extraCost(v) * (nav.edgeKind[e] === EDGE_DROP ? 1.5 : 1) * c;
        const ng = gu + c;
        if (this.stamp[v] !== gen || ng < this.g[v]) {
          this.stamp[v] = gen; this.g[v] = ng; this.from[v] = u;
          this.push(v, ng + h(v));
        }
      }
    }
    this.expanded += expanded;
    if (this.stamp[goal] !== gen) return null;
    const path: number[] = [];
    for (let c = goal; c >= 0; c = this.from[c]) path.push(c);
    path.reverse();
    return path[0] === start ? path : null;
  }

  /** Remove intermediate nodes where a straight walk is possible (string pulling). */
  smooth(path: number[]): number[] {
    if (path.length <= 2) return path.slice();
    const nav = this.nav;
    const out = [path[0]];
    let i = 0;
    while (i < path.length - 1) {
      let j = Math.min(path.length - 1, i + 14);
      for (; j > i + 1; j--) {
        if (this.hasDropBetween(path, i, j)) continue;
        if (nav.walkable(path[i], path[j])) break;
      }
      out.push(path[j]);
      i = j;
    }
    return out;
  }

  private hasDropBetween(path: number[], i: number, j: number): boolean {
    const nav = this.nav;
    for (let k = i; k < j; k++) if (Math.abs(nav.y[path[k + 1]] - nav.y[path[k]]) > 0.7) return true;
    return false;
  }

  private push(node: number, f: number) {
    let i = this.heapSize++;
    if (i >= this.heap.length) {
      const nh = new Int32Array(this.heap.length * 2); nh.set(this.heap); this.heap = nh;
    }
    this.f[node] = f;
    // duplicates allowed (lazy deletion); store f snapshot via parallel array
    const heap = this.heap, fs = this.fsnap;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (fs[p] <= f) break;
      heap[i] = heap[p]; fs[i] = fs[p]; i = p;
    }
    heap[i] = node; fs[i] = f;
  }

  private fsnapBuf = new Float32Array(1024);
  private get fsnap(): Float32Array {
    if (this.fsnapBuf.length < this.heap.length) {
      const n = new Float32Array(this.heap.length); n.set(this.fsnapBuf); this.fsnapBuf = n;
    }
    return this.fsnapBuf;
  }

  private pop(): number {
    const heap = this.heap, fs = this.fsnap;
    const top = heap[0];
    const n = --this.heapSize;
    if (n > 0) {
      const node = heap[n], f = fs[n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        if (l >= n) break;
        const c = r < n && fs[r] < fs[l] ? r : l;
        if (fs[c] >= f) break;
        heap[i] = heap[c]; fs[i] = fs[c]; i = c;
      }
      heap[i] = node; fs[i] = f;
    }
    return top;
  }
}
