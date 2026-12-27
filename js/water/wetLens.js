let lens, submerged = false;

export function syncWetLens(active) {
  if (active === submerged || typeof document === 'undefined') return;
  submerged = active;
  if (!lens) {
    lens = document.createElement('div');
    lens.id = 'wet-lens';
    lens.setAttribute('aria-hidden', 'true');
    document.getElementById('game-canvas').after(lens);
  }
  lens.replaceChildren();
  lens.classList.toggle('immersed', active);
  if (active) return;

  // Only build on surfacing. The compositor handles motion without a frame loop.
  for (let i = 0; i < 32; i++) {
    const bead = document.createElement('i');
    const size = 4 + Math.random() ** 2 * 22;
    bead.style.left = ((i + Math.random()) * 100 / 32) + '%';
    bead.style.top = Math.random() * 85 + '%';
    bead.style.width = size + 'px';
    bead.style.animationDuration = (1.1 + 12 / size + Math.random()) + 's';
    bead.style.animationDelay = Math.random() * .85 + 's';
    bead.style.setProperty('--drift', (Math.random() - .5) * 36 + 'px');
    bead.onanimationend = () => bead.remove();
    lens.append(bead);
  }
}

export function resetWetLens() {
  lens?.remove();
  lens = null;
  submerged = false;
}
