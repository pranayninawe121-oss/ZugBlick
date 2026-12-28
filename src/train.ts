// The logo: a high-speed train at night, beside the app's name in wide capitals.
// The emblem is public/icon.svg, so the app and its icon on the phone always match.

export function logo(name: string): HTMLElement {
  const root = document.createElement('span');
  root.className = 'logo';
  root.ariaHidden = 'true';
  const emblem = document.createElement('img');
  emblem.src = './icon.svg';
  emblem.alt = '';
  emblem.width = emblem.height = 42;
  const word = document.createElement('span');
  word.className = 'wordmark';
  word.textContent = name;
  root.append(emblem, word);
  return root;
}
