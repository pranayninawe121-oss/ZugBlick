// The logo: the app's name in the station typeface, with a long, low train running beneath it.
// Colours come from the theme in style.css.

const NS = 'http://www.w3.org/2000/svg';

function shape(tag: string, attrs: Record<string, string | number>): SVGElement {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

/** A high-speed train seen from the side. Real ones are about this long for their height. */
function train(): SVGElement {
  const svg = shape('svg', { viewBox: '0 0 176 9', class: 'liner', 'aria-hidden': 'true' });
  svg.append(
    shape('path', { class: 'hull', d: 'M2 0H142C156 0 168 4 175 7.200Q176 9 173 9H2Q0 9 0 7V2Q0 0 2 0Z' }),
    shape('path', { class: 'glass', d: 'M6 2.900H137', 'stroke-width': 2.1, 'stroke-dasharray': '7 2.500' }),
    shape('path', { class: 'cab', d: 'M144.500 1.700C153 1.900 159 3.600 162.500 5H148Z' }),
  );
  return svg;
}

export function logo(name: string): HTMLElement {
  const root = document.createElement('span');
  root.className = 'logo';
  root.ariaHidden = 'true';
  const word = document.createElement('span');
  word.className = 'wordmark';
  word.textContent = name;
  root.append(word, train());
  return root;
}
