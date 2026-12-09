'use strict';
let start;
document.addEventListener('pointerdown', event => {
  if (event.button !== 0) { window.selection.finish(null); return; }
  start = { x: event.clientX, y: event.clientY };
  document.body.setPointerCapture(event.pointerId);
});
document.addEventListener('pointerup', event => {
  if (!start) return;
  window.selection.finish({ start, end: { x: event.clientX, y: event.clientY } }); start = null;
});
document.addEventListener('pointercancel', () => window.selection.finish(null));
document.addEventListener('contextmenu', event => event.preventDefault());
