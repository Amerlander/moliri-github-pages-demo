/* Reads the data a Moliri public share delivers (index.json, format moliri-public-share/1, see
 * docs/public-share-format.md in the Moliri repository) and turns it into the works this page
 * shows, by the field names in config.js. What config.js leaves out or empty comes from the
 * share's website settings in Moliri (`site` in index.json). Then it starts core.js and app.js.
 *
 * Nothing here knows Anna Heise: another collection only needs other settings. */
(function () {
  'use strict';

  // Without a config.js the data lies next to the page, as Moliri deploys it to Cloudflare Pages.
  const C = (window.SITE = window.SITE ?? { dataUrl: 'daten/index.json' });
  let F = {};
  let EVENTS = new Map();
  let TYPES = [];

  const filled = (v) => v != null && v !== '' && !(Array.isArray(v) && !v.length);

  /** config.js first, then the share's settings from index.json: per value, per role, per field. */
  function withSite(site) {
    if (!site || typeof site !== 'object') return;
    for (const k of ['title', 'subtitle', 'artist']) if (!filled(C[k]) && filled(site[k])) C[k] = site[k];
    C.fields = { ...(site.fields ?? {}), ...Object.fromEntries(Object.entries(C.fields ?? {}).filter(([, v]) => filled(v))) };
    C.values = { ...(site.values ?? {}), ...(C.values ?? {}) };
    if (!filled(C.facets) && Array.isArray(site.facets)) C.facets = site.facets;
    C.labels = { ...(site.labels ?? {}), ...Object.fromEntries(Object.entries(C.labels ?? {}).filter(([, v]) => filled(v))) };
  }

  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

  function fold(s) {
    return String(s ?? '')
      .toLowerCase()
      .replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/\s+/g, ' ').trim();
  }

  const clean = (v) => {
    if (v == null) return null;
    const s = String(v).replace(/\s+/g, ' ').trim();
    return s || null;
  };

  /** Moliri dates are YYYY-MM-DD with 00 for an unknown month or day. */
  function dating(v) {
    const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(String(v ?? ''));
    if (!m) return { year: null, label: clean(v) };
    const year = Number(m[1]);
    const month = Number(m[2] ?? 0);
    const day = Number(m[3] ?? 0);
    if (!month) return { year, label: String(year) };
    if (!day) return { year, label: `${MONTHS[month - 1]} ${year}` };
    return { year, label: `${day}. ${MONTHS[month - 1]} ${year}` };
  }

  /** A multi-value field: lines, semicolons or commas; first letter upper case, duplicates once. */
  function list(v, seps = /[\n;,]/) {
    if (v == null) return [];
    const seen = new Map();
    for (const part of (Array.isArray(v) ? v : String(v).split(seps))) {
      const s = clean(typeof part === 'object' && part ? part.label ?? part.name ?? '' : part);
      if (!s) continue;
      const nice = s.charAt(0).toUpperCase() + s.slice(1);
      if (!seen.has(fold(nice))) seen.set(fold(nice), nice);
    }
    return [...seen.values()];
  }

  /** A value through config.values (null hides it). */
  /** A multi-value field with each value through config.values (null drops it), then as list(). */
  function mappedList(field, v, seps = /[\n;,]/) {
    if (v == null) return [];
    const parts = (Array.isArray(v) ? v : String(v).split(seps)).map((p) => (typeof p === 'object' && p ? p.label ?? p.name ?? '' : p));
    return list(parts.map((p) => mapped(field, clean(p))).filter((p) => p != null), seps);
  }

  function mapped(field, v) {
    const table = C.values?.[field];
    if (!table || v == null) return v;
    return Object.prototype.hasOwnProperty.call(table, v) ? table[v] : v;
  }

  const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const numDe = (v) => String(Math.round(v * 10) / 10).replace('.', ',');

  function dims(h, w, d) {
    const vals = [h, w, d].filter((x) => x);
    if (!vals.length) return null;
    return { h, w, d, label: vals.map(numDe).join(' × ') + ' cm' };
  }

  function picture(cell, base) {
    if (!cell || typeof cell !== 'object' || !cell.images) return null;
    const sizes = Object.keys(cell.images).filter((s) => /^\d+$/.test(s)).sort((a, b) => a - b);
    if (!sizes.length) return null;
    const url = (s) => new URL(cell.images[s], base).href;
    const small = url(sizes[0]);
    const large = url(sizes.at(-1));
    const w = cell.width ?? 4;
    const h = cell.height ?? 3;
    return {
      thumb: small, small, tiny: small, large, w, h, ratio: Math.round((w / h) * 10000) / 10000, avg: cell.color ?? '#d8d4cc',
      tiles: tiles(cell, base),
    };
  }

  /** The picture's tile pyramid for deep zoom: an IIIF info.json (its relative `id` is resolved
   * against the folder that holds `assets/`, when the page opens it) or an older Deep Zoom .dzi.
   * That folder is the one of index.json, or another address when the pictures lie elsewhere. */
  function tiles(cell, base) {
    if (typeof cell.iiif === 'string' && cell.iiif) {
      const iiif = new URL(cell.iiif, base);
      const root = /\/assets\/[^/]+\/iiif\/info\.json$/.test(iiif.pathname) ? new URL('../../../', iiif) : base;
      return { iiif: iiif.href, base: root.href };
    }
    if (typeof cell.dzi === 'string' && cell.dzi) return { dzi: new URL(cell.dzi, base).href };
    return null;
  }

  /** An event's date as the page shows it: the link's own, else the event's written date or its range. */
  function eventDate(link, e) {
    const from = link.date_from ?? (link.date_to ? null : e.date_from);
    const to = link.date_from || link.date_to ? link.date_to : e.date_to;
    if (!link.date_from && !link.date_to && clean(e.date_text)) return clean(e.date_text);
    const a = from ? dating(from).label : null;
    const b = to ? dating(to).label : null;
    if (a && b && a !== b) return `${a} – ${b}`;
    return a ?? (b ? `bis ${b}` : null);
  }

  /** The events of a work by type, in the order of `event_types`: what the object page lists. */
  function eventsOf(o) {
    if (!Array.isArray(o.events) || !EVENTS.size) return [];
    const groups = new Map(TYPES.map(([key, label]) => [key, { type: key, label, items: [] }]));
    for (const link of o.events) {
      const e = EVENTS.get(link.event_id);
      if (!e) continue;
      if (!groups.has(e.type)) groups.set(e.type, { type: e.type, label: e.type, items: [] });
      groups.get(e.type).items.push({
        id: e.event_id,
        date: eventDate(link, e),
        title: clean(e.title),
        place: clean(e.place?.label),
        role: clean(link.role),
      });
    }
    return [...groups.values()].filter((g) => g.items.length);
  }

  function work(o, base) {
    const f = o.fields ?? {};
    const date = dating(f[F.date]);
    const technique = mappedList(F.technique, f[F.technique]);
    const keywords = mappedList(F.keywords, f[F.keywords]);
    const description = F.description && f[F.description] != null ? String(f[F.description]).trim() || null : null;
    const status = clean(mapped(F.status, clean(f[F.status])));
    const d = dims(num(f[F.height]), num(f[F.width]), num(f[F.depth]));
    const title = clean(f[F.title]) ?? 'Ohne Titel';
    const number = clean(f[F.number]);
    const w = {
      id: o.object_id,
      title,
      artist: clean(f[F.artist]) ?? C.artist ?? '',
      year: date.year,
      dateLabel: date.label,
      technique,
      techniqueText: technique.join(', ') || null,
      keywords,
      description,
      status,
      collections: mappedList(F.collection, f[F.collection]),
      number,
      numberSort: Number(/\d+/.exec(number ?? '')?.[0] ?? 1e9),
      dims: d,
      area: d && d.h && d.w ? Math.round(d.h * d.w) / 10000 : null,
      image: picture(f[F.image], base),
      similar: Array.isArray(o.similar) ? o.similar : [],
      similarBasis: o.similar_basis ?? null,
      uri: o.uri ?? null,
      events: eventsOf(o),
    };
    w.search = fold([title, description, w.techniqueText, keywords.join(' '), number, date.label, w.collections.join(' ')].filter(Boolean).join(' '));
    return w;
  }

  function showError(text) {
    document.querySelector('#list').innerHTML = `<div class="empty"><p class="empty-title">Die Sammlung konnte nicht geladen werden</p><p>${text}</p></div>`;
  }

  function load(src) {
    return new Promise((resolve, reject) => {
      const s = Object.assign(document.createElement('script'), { src, async: false });
      s.onload = resolve;
      s.onerror = reject;
      document.body.append(s);
    });
  }

  async function start() {
    const url = new URL(C.dataUrl, location.href);
    let doc;
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      doc = await r.json();
    } catch (e) {
      showError(`Keine Daten unter ${url.href} (${e.message}).`);
      return;
    }
    if (!/^moliri-public-share\/1$/.test(doc.format ?? '')) {
      showError('Die Daten haben ein unbekanntes Format.');
      return;
    }
    withSite(doc.site);
    F = C.fields ?? {};
    // Events (newer index.json only): each once at the top, the work names its own.
    EVENTS = new Map((Array.isArray(doc.events) ? doc.events : []).map((e) => [e.event_id, e]));
    TYPES = doc.event_types && typeof doc.event_types === 'object' ? Object.entries(doc.event_types) : [];
    const works = doc.projects.flatMap((p) => p.objects.map((o) => work(o, url)));
    const years = works.map((w) => w.year).filter(Boolean);
    window.MOLIRI = {
      meta: {
        title: C.title ?? doc.share?.name ?? '',
        subtitle: C.subtitle ?? null,
        count: works.length,
        years: years.length ? [Math.min(...years), Math.max(...years)] : null,
        updated: doc.generated_at ?? null,
      },
      works,
    };
    await load('core.js');
    await load('app.js');
  }

  start();
})();
