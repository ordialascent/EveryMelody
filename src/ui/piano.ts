import { midiToName } from '../notation';

const BLACK = new Set([1, 3, 6, 8, 10]);

/** A clickable on-screen keyboard. */
export function buildPiano(host: HTMLElement, low: number, high: number, onKey: (midi: number) => void) {
  const keys = document.createElement('div');
  keys.className = 'keys';
  const whites: number[] = [];
  for (let m = low; m <= high; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const ww = 100 / whites.length;
  const byMidi = new Map<number, HTMLButtonElement>();
  for (let m = low; m <= high; m++) {
    const b = document.createElement('button');
    b.type = 'button';
    const black = BLACK.has(m % 12);
    b.className = `k ${black ? 'b' : 'w'}`;
    b.setAttribute('aria-label', midiToName(m));
    if (black) {
      const left = whites.filter((w) => w < m).length;
      b.style.left = `calc(${left * ww}% - ${ww * 0.3}%)`;
      b.style.width = `${ww * 0.6}%`;
    } else {
      const i = whites.indexOf(m);
      b.style.left = `${i * ww}%`;
      b.style.width = `${ww}%`;
      if (m % 12 === 0) b.textContent = midiToName(m);
    }
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onKey(m);
    });
    keys.appendChild(b);
    byMidi.set(m, b);
  }
  host.appendChild(keys);
  return {
    flash(m: number) {
      const b = byMidi.get(m);
      if (!b) return;
      b.classList.add('down');
      setTimeout(() => b.classList.remove('down'), 160);
    },
  };
}
