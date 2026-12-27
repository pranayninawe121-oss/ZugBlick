// Split-flap lettering, like the boards that used to hang in German stations.
// Cells are drawn from elapsed time, so redrawing the panel mid-flip never restarts them.

const REEL = ' ABCDEFGHIKLMNOPRSTUVWZ0123456789';
const STEP = 55;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const slots = new Map<string, Slot>();
let timer = 0;

interface Slot {
  text: string;
  before: string;
  start: number;
  done?: boolean;
}

const settles = (index: number) => 160 + index * 38 + ((index * 7919) % 5) * STEP;

function letter(slot: Slot, index: number, now: number): string {
  const goal = slot.text[index] ?? ' ';
  const elapsed = now - slot.start;
  if (calm.matches || goal === slot.before[index] || elapsed >= settles(index)) return goal;
  if (elapsed < 0) return slot.before[index] ?? ' ';
  return REEL[(Math.floor(elapsed / STEP) + index * 11) % REEL.length];
}

function tick() {
  const now = performance.now();
  let busy = false;
  const finished: Slot[] = [];
  for (const node of document.querySelectorAll<HTMLElement>('[data-slot]')) {
    const slot = slots.get(node.dataset.slot!);
    if (!slot || slot.done) continue;
    busy = true;
    // The last pass always writes the final letters, however late a slow device gets here.
    if (now > slot.start + settles(slot.text.length) + STEP * 6) finished.push(slot);
    for (const cell of node.querySelectorAll<HTMLElement>('i')) {
      const next = letter(slot, Number(cell.dataset.i), now);
      if (cell.textContent !== next) {
        cell.textContent = next;
        cell.classList.toggle('a');
        cell.classList.toggle('b', !cell.classList.contains('a'));
      }
    }
  }
  for (const slot of finished) slot.done = true;
  if (!busy) {
    clearInterval(timer);
    timer = 0;
  }
}

/** `id` names the place on the board. Its letters flip when the text there changes. */
export function flaps(id: string, text: string, wait = 0): HTMLElement {
  const now = performance.now();
  let slot = slots.get(id);
  if (!slot || slot.text !== text) {
    if (slots.size > 400) slots.clear();
    slot = { text, before: slot?.text ?? '', start: now + wait };
    slots.set(id, slot);
    if (!calm.matches && !timer) timer = window.setInterval(tick, STEP);
  }
  const root = document.createElement('span');
  root.className = 'flaps';
  root.dataset.slot = id;
  // Screen readers get the plain text, once.
  const plain = document.createElement('span');
  plain.className = 'sr';
  plain.textContent = text;
  root.append(plain);
  let index = 0;
  for (const word of text.split(' ')) {
    const group = document.createElement('span');
    group.className = 'word';
    group.ariaHidden = 'true';
    for (let k = 0; k < word.length; k++) {
      const cell = document.createElement('i');
      cell.dataset.i = String(index);
      cell.textContent = letter(slot, index, now);
      group.append(cell);
      index++;
    }
    index++;
    root.append(group);
  }
  return root;
}
