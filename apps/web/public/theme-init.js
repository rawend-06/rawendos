// Draait vóór de app: kiest meteen het juiste thema (licht, donker of zoals het toestel).
(function () {
  var pref = 'system';
  try {
    pref = localStorage.getItem('rawendos-theme') || 'system';
  } catch (e) {}
  var dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.style.colorScheme = dark ? 'dark' : 'light';
})();
