/**
 * Op het lokale http-adres (http://192.168.…) laat de browser een paar functies weg.
 * Hier vullen we aan wat RawendOS daar toch nodig heeft.
 */
if (!window.isSecureContext) {
  crypto.randomUUID ??= () => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6]! & 0x0f) | 0x40;
    b[8] = (b[8]! & 0x3f) | 0x80;
    const hex = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };

  if (!navigator.clipboard) {
    const writeText = async (text: string) => {
      // In een open venster moet het tekstvak daarbinnen staan, anders krijgt het geen focus.
      const parent = document.activeElement?.closest('[role="dialog"]') ?? document.body;
      const area = Object.assign(document.createElement('textarea'), { value: text });
      area.style.cssText = 'position:fixed;opacity:0';
      parent.append(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (!ok) throw new Error('Kopiëren lukt niet.');
    };
    const readText = () => Promise.reject(new Error('Plakken met een knop kan alleen via https.'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText, readText }, configurable: true });
  }
}

export {};
