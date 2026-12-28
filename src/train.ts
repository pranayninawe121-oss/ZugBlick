// The logo: a high-speed train at night, beside the app's name in letters drawn for it.
// The emblem is public/icon.svg, so the app and its icon on the phone always match.

const NS = 'http://www.w3.org/2000/svg';

/** ZUGBLICK in one even line, like track, with where each letter starts. Capitals are 20 high. */
const LETTERS: [number, string][] = [
  [0, 'M0 0H22L0 20H22'],
  [30.5, 'M0 0V13Q0 20 7 20H15Q22 20 22 13V0'],
  [61, 'M22 0H8Q0 0 0 8V12Q0 20 8 20H22V10.500H12'],
  [91.5, 'M7 10H15Q19.500 10 19.500 5T15 0H0V20H15.500Q21 20 21 15T15.500 10'],
  [121, 'M0 0V13Q0 20 7 20H17'],
  [146.5, 'M0 0V20'],
  [155, 'M20 0H8Q0 0 0 8V12Q0 20 8 20H20'],
  [183.5, 'M0 0V20M20 0L4 10L20 20M0 10H5'],
];

function wordmark(): SVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'wordmark');
  svg.setAttribute('viewBox', '-3 -3 214 26');
  const lean = document.createElementNS(NS, 'g');
  lean.setAttribute('transform', 'translate(4.250 0) skewX(-12)');
  for (const [x, d] of LETTERS) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('transform', `translate(${x} 0)`);
    path.setAttribute('d', d);
    lean.append(path);
  }
  svg.append(lean);
  return svg;
}

export function logo(): HTMLElement {
  const root = document.createElement('span');
  root.className = 'logo';
  root.ariaHidden = 'true';
  const emblem = document.createElement('img');
  emblem.src = './icon.svg';
  emblem.alt = '';
  emblem.width = emblem.height = 42;
  root.append(emblem, wordmark());
  return root;
}
