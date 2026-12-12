// Charts from numbers, drawn as SVG on the server (analyse_data in sheets.js): bars, lines and pies, in the colours
// of his room, with labels she can read on a phone. Nothing from the numbers is ever put into the SVG as markup:
// every label is escaped.
const W = 640;
const H = 400;
const PAD = { l: 64, r: 18, t: 54, b: 72 };
const COLOURS = ['#9f7a43', '#3d5c4a', '#8c3d38', '#5b7fa6', '#c3a16a', '#7a5c8c', '#4f8a8b', '#b8693d'];
const esc = (s) =>
  String(s ?? '')
    .slice(0, 80)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const fmt = (n) => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${+(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${+(n / 1e3).toFixed(1)}k`;
  return `${+n.toFixed(a < 10 ? 2 : a < 100 ? 1 : 0)}`;
};
// A tidy top for the axis: 1, 2, 2.5 or 5 times a power of ten.
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= v);
}

function clean(spec) {
  const type = ['bar', 'line', 'pie'].includes(spec?.type) ? spec.type : 'bar';
  const labels = (Array.isArray(spec?.labels) ? spec.labels : []).slice(0, 60).map((x) => String(x ?? ''));
  const series = (Array.isArray(spec?.series) ? spec.series : spec?.values ? [{ name: spec.name || '', values: spec.values }] : [])
    .slice(0, 6)
    .map((s) => ({ name: String(s?.name ?? ''), values: (Array.isArray(s?.values) ? s.values : []).slice(0, labels.length || 60).map((v) => (Number.isFinite(+v) ? +v : 0)) }))
    .filter((s) => s.values.length);
  return { type, title: String(spec?.title ?? ''), labels: labels.length ? labels : (series[0]?.values || []).map((_, i) => String(i + 1)), series };
}

export function chartSvg(raw) {
  const s = clean(raw);
  if (!s.series.length) return null;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="Georgia, serif" font-size="13" fill="#241d18"><rect width="${W}" height="${H}" rx="14" fill="#fbf8f3"/>`];
  if (s.title) out.push(`<text x="${W / 2}" y="30" text-anchor="middle" font-size="17" font-weight="600">${esc(s.title)}</text>`);
  if (s.type === 'pie') return pie(s, out);
  const x0 = PAD.l;
  const y0 = PAD.t;
  const pw = W - PAD.l - PAD.r;
  const ph = H - PAD.t - PAD.b;
  const all = s.series.flatMap((x) => x.values);
  const lo = Math.min(0, ...all);
  const hi = niceMax(Math.max(...all.map(Math.abs), 0) || 1);
  const top = Math.max(...all) > 0 ? hi : 0;
  const bottom = lo < 0 ? -niceMax(-lo) : 0;
  const y = (v) => y0 + ph - ((v - bottom) / (top - bottom || 1)) * ph;
  // grid and axis numbers
  for (let i = 0; i <= 4; i++) {
    const v = bottom + ((top - bottom) * i) / 4;
    out.push(`<line x1="${x0}" x2="${x0 + pw}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${v === 0 ? '#5b5047' : '#e6ddd0'}" stroke-width="1"/>`);
    out.push(`<text x="${x0 - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="#6f655b">${esc(fmt(v))}</text>`);
  }
  const n = s.labels.length;
  const step = pw / Math.max(1, n);
  const every = Math.ceil(n / 12);
  s.labels.forEach((l, i) => {
    if (i % every) return;
    const cx = x0 + step * (i + 0.5);
    const tilt = n > 6;
    out.push(`<text x="${cx.toFixed(1)}" y="${y0 + ph + 18}" font-size="12" fill="#5b5047" ${tilt ? `text-anchor="end" transform="rotate(-35 ${cx.toFixed(1)} ${y0 + ph + 18})"` : 'text-anchor="middle"'}>${esc(l.slice(0, 18))}</text>`);
  });
  if (s.type === 'bar') {
    const k = s.series.length;
    const bw = Math.max(2, (step * 0.72) / k);
    s.series.forEach((ser, j) =>
      ser.values.forEach((v, i) => {
        const bx = x0 + step * i + step * 0.14 + bw * j;
        const a = y(Math.max(0, v));
        const b = y(Math.min(0, v));
        out.push(`<rect x="${bx.toFixed(1)}" y="${a.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, b - a).toFixed(1)}" rx="3" fill="${COLOURS[j % COLOURS.length]}"/>`);
      }),
    );
  } else {
    s.series.forEach((ser, j) => {
      const pts = ser.values.map((v, i) => `${(x0 + step * (i + 0.5)).toFixed(1)},${y(v).toFixed(1)}`);
      out.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${COLOURS[j % COLOURS.length]}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`);
      if (ser.values.length <= 24) for (const p of pts) out.push(`<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="3.5" fill="${COLOURS[j % COLOURS.length]}"/>`);
    });
  }
  legend(s, out);
  out.push('</svg>');
  return out.join('');
}

function legend(s, out) {
  if (s.series.length < 2 && !s.series[0]?.name) return;
  let x = PAD.l;
  for (const [j, ser] of s.series.entries()) {
    out.push(`<rect x="${x}" y="${H - 22}" width="12" height="12" rx="3" fill="${COLOURS[j % COLOURS.length]}"/><text x="${x + 18}" y="${H - 12}" font-size="12">${esc(ser.name.slice(0, 24))}</text>`);
    x += 30 + Math.min(24, ser.name.length) * 7;
  }
}

function pie(s, out) {
  const vals = s.series[0].values.map((v) => Math.max(0, v));
  const total = vals.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const cx = 210;
  const cy = 220;
  const r = 140;
  let a = -Math.PI / 2;
  vals.forEach((v, i) => {
    const da = (v / total) * Math.PI * 2;
    const col = COLOURS[i % COLOURS.length];
    if (da >= Math.PI * 2 - 1e-6) out.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}"/>`);
    else if (da > 0) {
      const p = (t) => `${(cx + r * Math.cos(t)).toFixed(1)},${(cy + r * Math.sin(t)).toFixed(1)}`;
      out.push(`<path d="M${cx},${cy} L${p(a)} A${r},${r} 0 ${da > Math.PI ? 1 : 0} 1 ${p(a + da)} Z" fill="${col}" stroke="#fbf8f3" stroke-width="2"/>`);
    }
    a += da;
  });
  const shown = vals.map((v, i) => ({ v, i })).slice(0, 10);
  shown.forEach(({ v, i }, k) => {
    const y = 90 + k * 26;
    out.push(`<rect x="390" y="${y - 11}" width="14" height="14" rx="3" fill="${COLOURS[i % COLOURS.length]}"/><text x="412" y="${y + 1}" font-size="13">${esc((s.labels[i] || '').slice(0, 22))} · ${Math.round((v / total) * 100)}%</text>`);
  });
  out.push('</svg>');
  return out.join('');
}
