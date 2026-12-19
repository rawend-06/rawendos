/**
 * Houdt in `--keyboard` bij hoeveel het schermtoetsenbord bedekt. Op iPhone schuift een venster
 * onderaan anders achter het toetsenbord. (Android maakt de pagina zelf kleiner; dan blijft dit 0.)
 */
export function watchKeyboard() {
  const view = window.visualViewport;
  if (!view) return;
  const update = () => {
    const covered = view.scale > 1.05 ? 0 : window.innerHeight - view.height - view.offsetTop;
    // Minder dan 80px is de adresbalk, geen toetsenbord.
    document.documentElement.style.setProperty('--keyboard', `${covered > 80 ? Math.round(covered) : 0}px`);
  };
  view.addEventListener('resize', update);
  view.addEventListener('scroll', update);
}
