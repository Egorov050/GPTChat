export function animatePlaceholder(input, { paused = () => false, reduced = () => false, schedule = setTimeout, cancel = clearTimeout } = {}) {
  const phrases = ['Спросите ChatGPT', 'Прикрепить снимок: ⌘⌥1', 'Выделить область: ⌘⌥2'];
  let phrase = 0, position = 0, deleting = false, timer;
  const stop = () => { if (timer !== undefined) cancel(timer); timer = undefined; };
  function tick() {
    timer = undefined;
    if (input.value || paused() || reduced()) return;
    const text = Array.from(phrases[phrase]);
    position += deleting ? -1 : 1;
    input.placeholder = text.slice(0, position).join('');
    let delay = deleting ? 28 : 65;
    if (!deleting && position === text.length) { deleting = true; delay = 1800; }
    else if (deleting && position === 0) { deleting = false; phrase = (phrase + 1) % phrases.length; delay = 280; }
    timer = schedule(tick, delay);
  }
  function refresh() {
    if (reduced()) { stop(); input.placeholder = phrases[0]; return; }
    if (input.value || paused()) { stop(); return; }
    if (timer === undefined) timer = schedule(tick, 100);
  }
  input.placeholder = '';
  refresh();
  return { refresh, stop };
}
