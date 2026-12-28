// The logo: the app's name as a train, one letter in each window.
// Colours come from the theme in style.css, so the windows light up at night.

const NS = 'http://www.w3.org/2000/svg';
const WINDOW = 20;
const GAP = 4;
const PAD = 8;
const NOSE = 60;
const TAIL = 18;
const JOINT = 3;
const HEIGHT = 46;

function shape(tag: string, attrs: Record<string, string | number>, text = ''): SVGElement {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.textContent = text;
  return node;
}

/** The last carriage gets the nose. The first runs off the left edge, as if still arriving. */
export function trainLogo(cars: string[]): SVGSVGElement {
  const parts: SVGElement[] = [];
  let x = 0;
  cars.forEach((word, n) => {
    const letters = [...word.toUpperCase()];
    const first = n === 0;
    const front = n === cars.length - 1;
    const start = x;
    const glass = start + (first ? TAIL : PAD);
    const seats = glass + letters.length * (WINDOW + GAP) - GAP;
    const end = seats + (front ? NOSE : PAD);

    for (const at of [start + (first ? 24 : 14), front ? end - 44 : end - 14])
      for (const side of [-5, 5]) parts.push(shape('circle', { class: 'wheel', cx: at + side, cy: 39.5, r: 3.5 }));
    if (!front) parts.push(shape('rect', { class: 'wheel', x: end - 1, y: 9, width: JOINT + 2, height: 24 }));

    const back = first ? `M${start} 37V3` : `M${start + 3} 37Q${start} 37 ${start} 34V6Q${start} 3 ${start + 3} 3`;
    parts.push(shape('path', {
      class: 'coach',
      d: front
        ? `${back}H${end - 56}C${end - 34} 3 ${end - 14} 16 ${end - 3} 28C${end + 1} 32 ${end - 1} 37 ${end - 7} 37Z`
        : `${back}H${end - 3}Q${end} 3 ${end} 6V34Q${end} 37 ${end - 3} 37Z`,
    }));
    parts.push(shape('rect', { class: 'stripe', x: start, y: 32, width: front ? end - start - 14 : end - start, height: 1.6 }));

    letters.forEach((char, i) => {
      const left = glass + i * (WINDOW + GAP);
      parts.push(shape('rect', { class: 'window', x: left, y: 7, width: WINDOW, height: 21, rx: 3.5 }));
      parts.push(shape('text', { x: left + WINDOW / 2, y: 23.4 }, char));
    });
    if (front) {
      parts.push(shape('path', { class: 'screen', d: `M${end - 51} 8H${end - 47}C${end - 35} 9 ${end - 24} 15 ${end - 16} 22H${end - 45}Q${end - 51} 22 ${end - 51} 16Z` }));
      parts.push(shape('ellipse', { class: 'lamp', cx: end - 10, cy: 28.5, rx: 4, ry: 1.7, transform: `rotate(28 ${end - 10} 28.5)` }));
    }
    x = end + JOINT;
  });
  const svg = shape('svg', { viewBox: `0 0 ${x - JOINT + 2} ${HEIGHT}`, 'aria-hidden': 'true', class: 'logo' }) as SVGSVGElement;
  svg.append(...parts);
  return svg;
}
