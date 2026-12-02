import type { Melody } from '../codec/melody';
import { midiToName } from '../notation';

const SVG = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

/** A read-only piano roll: x = time in beats, y = pitch. */
export class PianoRoll {
  private rects: SVGRectElement[] = [];
  private starts: number[] = [];
  private head: SVGLineElement | null = null;
  private pxPerBeat = 44;
  private gutter = 34;
  private active: number | null = null;

  constructor(
    private host: HTMLElement,
    private onHover: (note: number | null) => void,
  ) {}

  set(melody: Melody) {
    this.host.innerHTML = '';
    this.rects = [];
    this.starts = [];
    const notes = melody.filter((e) => e.pitch !== null) as { pitch: number; dur: number }[];
    const total = melody.reduce((a, e) => a + e.dur, 0);
    const hostW = this.host.clientWidth || 800;
    const height = 180;
    if (notes.length === 0) {
      const svg = el('svg', { width: hostW, height, viewBox: `0 0 ${hostW} ${height}` });
      const t = el('text', { x: hostW / 2, y: height / 2, 'text-anchor': 'middle', class: 'empty' }, svg);
      t.textContent = 'No notes yet: play the piano below, type a name, or pick an example.';
      this.host.appendChild(svg);

      return;
    }
    let lo = Math.min(...notes.map((n) => n.pitch));
    let hi = Math.max(...notes.map((n) => n.pitch));
    while (hi - lo < 12) {
      hi++;
      if (hi - lo < 12) lo--;
    }
    lo -= 1;
    hi += 1;
    const rows = hi - lo + 1;
    const rowH = Math.max(4, Math.min(14, (height - 16) / rows));
    const h = rows * rowH + 16;
    this.pxPerBeat = Math.max(18, Math.min(60, (hostW - this.gutter - 16) / Math.max(total, 1)));
    const w = Math.max(hostW, this.gutter + total * this.pxPerBeat + 16);
    const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}` });
    const y = (p: number) => 8 + (hi - p) * rowH;
    const x = (b: number) => this.gutter + b * this.pxPerBeat;

    for (let p = lo; p <= hi; p++) {
      if (p % 12 === 0) {
        el('rect', { x: 0, y: y(p), width: w, height: rowH, class: 'lane-c' }, svg);
        const t = el('text', { x: 4, y: y(p) + rowH - 2, class: 'label' }, svg);
        t.textContent = midiToName(p);
      }
    }
    const step = total > 64 ? 4 : 1;
    for (let b = 0; b <= Math.ceil(total); b += step) {
      el('line', { x1: x(b), x2: x(b), y1: 4, y2: h - 4, class: b % 4 === 0 ? 'grid bar' : 'grid' }, svg);
    }
    let beat = 0;
    for (const e of melody) {
      if (e.pitch !== null) {
        const idx = this.rects.length;
        const r = el('rect', {
          x: x(beat) + 1,
          y: y(e.pitch) + 0.5,
          width: Math.max(3, e.dur * this.pxPerBeat - 2),
          height: Math.max(3, rowH - 1),
          class: 'n',
        }, svg) as SVGRectElement;
        const title = el('title', {}, r);
        title.textContent = `${midiToName(e.pitch)}, ${+e.dur.toFixed(3)} beat${e.dur === 1 ? '' : 's'}`;
        r.addEventListener('mouseenter', () => this.onHover(idx));
        r.addEventListener('mouseleave', () => this.onHover(null));
        this.rects.push(r);
        this.starts.push(beat);
      }
      beat += e.dur;
    }
    this.head = el('line', { x1: -10, x2: -10, y1: 0, y2: h, class: 'head' }, svg) as SVGLineElement;
    this.host.appendChild(svg);

  }

  highlight(note: number | null) {
    if (this.active !== null) this.rects[this.active]?.classList.remove('active');
    this.active = note;
    if (note !== null) this.rects[note]?.classList.add('active');
  }

  /** Move the playhead; returns the index of the note under it. */
  playhead(beat: number | null): number | null {
    if (!this.head) return null;
    if (beat === null) {
      this.head.setAttribute('x1', '-10');
      this.head.setAttribute('x2', '-10');
      for (const r of this.rects) r.classList.remove('playing');
      return null;
    }
    const px = this.gutter + beat * this.pxPerBeat;
    this.head.setAttribute('x1', String(px));
    this.head.setAttribute('x2', String(px));
    let cur: number | null = null;
    for (let i = 0; i < this.starts.length; i++) if (this.starts[i] <= beat) cur = i;
    this.rects.forEach((r, i) => r.classList.toggle('playing', i === cur));
    // Keep the playhead visible.
    const view = this.host;
    if (px > view.scrollLeft + view.clientWidth - 40 || px < view.scrollLeft) view.scrollLeft = px - 60;
    return cur;
  }
}
