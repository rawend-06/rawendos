const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * Drukt een stukje HTML af via een onzichtbaar kader, zonder de pagina zelf te verlaten.
 * `body` moet al veilige HTML zijn (uit de editor of met `esc` opgebouwd).
 */
export function printHtml(title: string, body: string) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    body{font:14px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:#0a163c;margin:24px 32px}
    h1{font-size:22px;margin:0 0 4px} h2{font-size:17px;margin:18px 0 6px} h3{font-size:15px;margin:14px 0 4px}
    .muted{color:#56628a;font-size:12.5px} ul,ol{padding-left:22px} li{margin:2px 0}
    ul[data-type="taskList"]{list-style:none;padding-left:4px} ul[data-type="taskList"] li{display:flex;gap:8px}
    ul[data-type="taskList"] li>label{flex:none} ul[data-type="taskList"] p{margin:0}
    .box{display:inline-block;width:12px;height:12px;border:1.5px solid #333;border-radius:3px;margin-right:8px;vertical-align:-1px}
    .row{padding:6px 0;border-bottom:1px solid #e3e7f2} .time{display:inline-block;width:110px;font-variant-numeric:tabular-nums;color:#56628a}
    @page{margin:14mm}
  </style></head><body>${body}</body></html>`);
  doc.close();
  const run = () => {
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 1000);
  };
  // Even wachten tot het kader is opgebouwd.
  setTimeout(run, 150);
}

export { esc };

/** Tekst als bestand laten downloaden. */
export function downloadText(name: string, text: string, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Veilige bestandsnaam uit een titel. */
export const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'notitie';
