/* Shared logic of the page: search with umlaut folding, facets, sorting, formatting, URL state.
 * Expects window.MOLIRI from moliri.js and window.SITE from config.js. */
(function () {
  const { meta, works } = window.MOLIRI;
  const C = window.SITE;
  const byId = new Map(works.map((w) => [w.id, w]));

  /** Lower case, umlauts and ß spelled out, accents dropped (as moliri.js does). */
  function fold(s) {
    return String(s ?? '')
      .toLowerCase()
      .replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/\s+/g, ' ').trim();
  }

  /** Every term must occur (AND); a hit at the start of a word and in the title counts more. */
  function search(list, query) {
    const terms = fold(query).split(' ').filter(Boolean);
    if (!terms.length) return list;
    const scored = [];
    for (const w of list) {
      let score = 0, ok = true;
      for (const t of terms) {
        const alt = t.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
        const hay = w.search, hayAlt = hay.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
        const i = hay.indexOf(t), j = hayAlt.indexOf(alt);
        if (i < 0 && j < 0) { ok = false; break; }
        const pos = i >= 0 ? i : j;
        score += 1 + (pos === 0 || hay[pos - 1] === ' ' ? 1 : 0);
        if (fold(w.title).includes(t)) score += 2;
        if (w.keywords.some((k) => fold(k).includes(t))) score += 1;
      }
      if (ok) scored.push([score, w]);
    }
    return scored.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  }

  /** Text with <mark> around the search terms (HTML-escaped). */
  function highlight(text, query) {
    const esc = escapeHtml(text ?? '');
    const terms = fold(query).split(' ').filter((t) => t.length > 1);
    if (!terms.length) return esc;
    const src = String(text ?? '');
    const map = []; let folded = '';
    for (let i = 0; i < src.length; i++) {
      const f = fold(src[i]) || (src[i] === ' ' ? ' ' : '');
      for (let k = 0; k < f.length; k++) map.push(i);
      folded += f;
    }
    const marks = new Array(src.length).fill(false);
    for (const t of terms) {
      let p = folded.indexOf(t);
      while (p >= 0) {
        for (let k = p; k < p + t.length; k++) marks[map[k]] = true;
        p = folded.indexOf(t, p + 1);
      }
    }
    let out = '', open = false;
    for (let i = 0; i < src.length; i++) {
      if (marks[i] && !open) { out += '<mark>'; open = true; }
      if (!marks[i] && open) { out += '</mark>'; open = false; }
      out += escapeHtml(src[i]);
    }
    return out + (open ? '</mark>' : '');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
  const SORTS = {
    year: { label: 'Datierung', fn: (a, b) => a.year - b.year || a.numberSort - b.numberSort, value: (w) => w.year },
    title: { label: 'Titel', fn: (a, b) => collator.compare(a.title, b.title) },
    number: { label: C.labels?.number ?? 'Nummer', fn: (a, b) => a.numberSort - b.numberSort || collator.compare(a.number ?? '', b.number ?? '') },
    // ascending = small to large; missing values always last
    size: { label: 'Größe', fn: (a, b) => a.area - b.area, value: (w) => w.area },
  };
  const DEFAULT_SORT = 'year';
  function sort(list, key, dir = 'asc') {
    const s = SORTS[key] ?? SORTS[DEFAULT_SORT];
    const has = s.value ? list.filter((w) => s.value(w) != null) : [...list];
    const missing = s.value ? list.filter((w) => s.value(w) == null) : [];
    has.sort(s.fn);
    return [...(dir === 'desc' ? has.reverse() : has), ...missing];
  }

  /** Facet values with counts over a (pre-filtered) list. */
  const ALL_FACETS = {
    year: { label: 'Jahr', get: (w) => (w.year ? [String(w.year)] : []), numeric: true },
    technique: { label: 'Technik', get: (w) => (w.technique.length ? w.technique : ['Ohne Angabe']) },
    keywords: { label: 'Schlagwort', get: (w) => w.keywords },
    status: { label: 'Status', get: (w) => (w.status ? [w.status] : []) },
    collection: { label: 'Sammlung', get: (w) => w.collections },
    image: { label: 'Abbildung', get: (w) => [w.image ? 'Mit Abbildung' : 'Ohne Abbildung'] },
  };
  const FACET_KEYS = (C.facets ?? Object.keys(ALL_FACETS)).filter((k) => ALL_FACETS[k] && works.some((w) => ALL_FACETS[k].get(w).length));
  const FACETS = Object.fromEntries(FACET_KEYS.map((k) => [k, ALL_FACETS[k]]));

  function facetCounts(list, key) {
    const f = FACETS[key];
    const m = new Map();
    for (const w of list) for (const v of f.get(w)) m.set(v, (m.get(v) ?? 0) + 1);
    const entries = [...m.entries()].map(([value, count]) => ({ value, count }));
    if (f.numeric) entries.sort((a, b) => Number(a.value) - Number(b.value));
    else entries.sort((a, b) => b.count - a.count || collator.compare(a.value, b.value));
    return entries;
  }

  /** Within a facet OR, between facets AND. */
  function applyFilters(list, filters, except) {
    return list.filter((w) => Object.entries(filters).every(([k, vals]) => {
      if (k === except || !vals || !vals.size && !vals.length) return true;
      const set = vals instanceof Set ? vals : new Set(vals);
      return FACETS[k].get(w).some((v) => set.has(v));
    }));
  }

  const fmt = {
    caption: (w) => [w.techniqueText, w.dims?.label].filter(Boolean).join(' · '),
    count: (n, one, many) => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`,
  };

  /** <img> with its colour as placeholder, fixed aspect ratio and lazy loading. */
  function img(w, size = 'thumb', attrs = '') {
    if (!w.image) {
      return `<div class="m-noimg" role="img" aria-label="Keine Abbildung vorhanden" ${attrs}><span>Keine Abbildung</span></div>`;
    }
    const i = w.image;
    return `<img src="${i[size]}" width="${i.w}" height="${i.h}" alt="${escapeHtml(`${w.artist ? w.artist + ': ' : ''}${w.title}`)}"`
      + ` loading="lazy" decoding="async" style="background:${i.avg};aspect-ratio:${i.ratio}" ${attrs}>`;
  }

  /* ---------- URL state (hash), so views can be linked ---------- */
  function readState() {
    const p = new URLSearchParams(location.hash.slice(1));
    const o = {};
    for (const [k, v] of p) o[k] = v;
    return o;
  }
  function writeState(o, replace = true) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) {
      if (v == null || v === '' || (Array.isArray(v) && !v.length) || (v instanceof Set && !v.size)) continue;
      p.set(k, Array.isArray(v) || v instanceof Set ? [...v].join('|') : v);
    }
    const h = '#' + p.toString();
    if (h !== location.hash) history[replace ? 'replaceState' : 'pushState'](null, '', h === '#' ? location.pathname : h);
  }

  /** View transition with fallback. */
  function transition(fn) {
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return document.startViewTransition(fn);
    }
    fn();
  }

  const css = document.createElement('style');
  css.textContent = `.m-noimg{display:grid;place-items:center;aspect-ratio:4/3;background:repeating-linear-gradient(135deg,
    color-mix(in srgb,currentColor 6%,transparent) 0 8px,transparent 8px 16px);color:inherit;opacity:.7;
    font:500 11px/1.2 system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase}`;
  document.head.append(css);

  window.M = {
    meta, works, byId, fold, search, highlight, escapeHtml, sort, SORTS, DEFAULT_SORT, FACETS, FACET_KEYS, facetCounts,
    applyFilters, fmt, img, readState, writeState, transition, collator,
  };
})();
