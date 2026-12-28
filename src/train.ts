// The logo: a high-speed train above a single rail, cut out of a plain circle in three flowing
// shapes, and the app's name beside it. One colour, taken from the text, so it works by day and by night.
// public/icon.svg shows the same train on a square, for the phone's Home Screen and browser tabs.

const NS = 'http://www.w3.org/2000/svg';

const TRAIN = 'M-2 17.5C20 15.5 45 21 58.5 40.5C61 44.5 59 47.3 54.5 47C36 45.5 18 45 -2 47Z';
const RAIL = 'M-2 52C20 49.8 42 50.2 66 53V56C42 53.2 20 52.8 -2 55Z';
const WINDOWS = 'M-2 24.5C18 23 37.5 26 50.8 37C34 34 16 32.5 -2 33.5Z';
/** "Zugblick" set in Inter Tight Semibold, as outlines, so it needs no font of its own. */
const NAME = 'M3.9 0V-8.2L41.2 -61.7H3.7V-72.8H57.6V-64.5L20.3 -11.1H57.8V0ZM98.8 -22.9V-54.6H111.7V0H99.2V-9.7H98.6Q96.8 -5.1 92.6 -2.2Q88.4 0.7 82.2 0.7Q76.9 0.7 72.8 -1.7Q68.7 -4.1 66.4 -8.7Q64.1 -13.3 64.1 -19.8V-54.6H76.9V-21.8Q76.9 -16.6 79.8 -13.6Q82.6 -10.5 87.2 -10.5Q90.1 -10.5 92.7 -11.9Q95.4 -13.3 97.1 -16Q98.8 -18.8 98.8 -22.9ZM142.6 21.6Q132.2 21.6 126.2 17.6Q120.3 13.5 118.5 7.8L130.1 5Q130.9 6.6 132.4 8.2Q133.9 9.8 136.4 10.8Q138.9 11.9 142.8 11.9Q148.3 11.9 151.9 9.2Q155.5 6.6 155.5 0.5V-9.8H154.8Q153.8 -7.8 151.9 -5.7Q150 -3.6 146.9 -2.2Q143.8 -0.8 139.1 -0.8Q132.8 -0.8 127.7 -3.8Q122.6 -6.7 119.6 -12.6Q116.6 -18.6 116.6 -27.4Q116.6 -36.4 119.6 -42.6Q122.6 -48.8 127.7 -52.1Q132.8 -55.3 139.1 -55.3Q144 -55.3 147.1 -53.7Q150.2 -52.1 152.1 -49.8Q153.9 -47.5 154.9 -45.5H155.6V-54.6H168.2V0.9Q168.2 7.9 164.8 12.5Q161.5 17.1 155.7 19.3Q149.9 21.6 142.6 21.6ZM142.7 -10.9Q148.8 -10.9 152.2 -15.3Q155.5 -19.7 155.5 -27.5Q155.5 -32.7 154 -36.6Q152.6 -40.4 149.7 -42.6Q146.8 -44.7 142.7 -44.7Q138.4 -44.7 135.5 -42.5Q132.6 -40.2 131.2 -36.4Q129.7 -32.5 129.7 -27.5Q129.7 -22.5 131.2 -18.8Q132.7 -15 135.6 -13Q138.5 -10.9 142.7 -10.9ZM204.4 1Q199.7 1 196.6 -0.6Q193.5 -2.2 191.7 -4.4Q189.8 -6.6 188.8 -8.6H188V0H175.4V-72.8H188.3V-45.5H188.8Q189.8 -47.5 191.6 -49.8Q193.4 -52.1 196.5 -53.7Q199.6 -55.3 204.4 -55.3Q210.7 -55.3 215.8 -52.1Q220.9 -48.8 223.9 -42.6Q226.9 -36.3 226.9 -27.2Q226.9 -18.2 224 -11.9Q221 -5.6 215.9 -2.3Q210.9 1 204.4 1ZM200.9 -9.6Q205.1 -9.6 208 -11.9Q210.8 -14.2 212.3 -18.2Q213.8 -22.2 213.8 -27.2Q213.8 -32.3 212.3 -36.3Q210.9 -40.2 208 -42.5Q205.2 -44.7 200.9 -44.7Q196.7 -44.7 193.9 -42.6Q191 -40.4 189.5 -36.5Q188 -32.6 188 -27.2Q188 -22 189.5 -18Q191 -14 193.9 -11.8Q196.8 -9.6 200.9 -9.6ZM244.7 -72.8V0H231.8V-72.8ZM251.9 0V-54.6H264.8V0ZM258.4 -62.3Q255.3 -62.3 253.1 -64.3Q250.9 -66.4 250.9 -69.3Q250.9 -72.2 253.1 -74.2Q255.3 -76.3 258.4 -76.3Q261.4 -76.3 263.6 -74.2Q265.8 -72.2 265.8 -69.3Q265.8 -66.4 263.6 -64.3Q261.4 -62.3 258.4 -62.3ZM295.8 1.1Q287.7 1.1 281.8 -2.5Q276 -6.1 272.8 -12.4Q269.7 -18.8 269.7 -27Q269.7 -35.4 272.9 -41.8Q276.1 -48.1 281.9 -51.7Q287.8 -55.3 295.8 -55.3Q302.4 -55.3 307.5 -52.8Q312.7 -50.4 315.7 -46Q318.8 -41.6 319.2 -35.6H306.9Q306.4 -38.3 305 -40.4Q303.6 -42.5 301.3 -43.7Q299 -44.9 295.9 -44.9Q292 -44.9 289 -42.8Q286 -40.7 284.4 -36.7Q282.7 -32.8 282.7 -27.2Q282.7 -21.7 284.4 -17.7Q286 -13.6 289 -11.4Q291.9 -9.3 295.9 -9.3Q300.2 -9.3 303.1 -11.8Q306.1 -14.3 306.9 -18.7H319.2Q318.8 -12.9 315.8 -8.4Q312.8 -4 307.8 -1.4Q302.7 1.1 295.8 1.1ZM335.7 -17.1 335.6 -32.7H337.7L357.3 -54.6H372.3L348.2 -27.7H345.5ZM324 0V-72.8H336.8V0ZM358.2 0 340.4 -24.8 349.1 -33.9 373.6 0Z';

function draw(tag: string, attrs: Record<string, string | number>, ...children: SVGElement[]): SVGElement {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}

function emblem(): SVGElement {
  const circle = (attrs: Record<string, string>) => draw('circle', { cx: 32, cy: 32, r: 31, ...attrs });
  return draw('svg', { viewBox: '1 1 62 62', class: 'emblem' },
    draw('mask', { id: 'train-cut' }, circle({ fill: '#fff' }), draw('path', { d: TRAIN + RAIL, fill: '#000' })),
    draw('clipPath', { id: 'train-disc' }, circle({})),
    circle({ mask: 'url(#train-cut)' }),
    draw('path', { d: WINDOWS, 'clip-path': 'url(#train-disc)' }));
}

/** `byline` stands in small letters under the name. */
export function logo(byline: string): HTMLElement {
  const root = document.createElement('span');
  root.className = 'logo';
  root.ariaHidden = 'true';
  const text = document.createElement('span');
  const by = document.createElement('small');
  by.textContent = byline;
  text.append(draw('svg', { viewBox: '2 -76 369 98', class: 'wordmark' }, draw('path', { d: NAME })), by);
  root.append(emblem(), text);
  return root;
}
