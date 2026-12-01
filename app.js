/* Catalogue page: search, facets, sorting, three views, object page with similar works. */
(function () {
  'use strict';

  const { works, meta } = M;
  const C = window.SITE;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = M.escapeHtml;

  const FACET_KEYS = M.FACET_KEYS;
  const VIEWS = ['grid', 'list', 'table'];
  const COLLAPSED_LIMIT = 8;
  const NUMBER_LABEL = C.labels?.number ?? 'Nummer';
  const SIMILAR_LABEL = C.labels?.similar ?? 'Ähnliche Werke';
  const DEFAULT_SORT = M.DEFAULT_SORT;

  const state = { q: '', sort: 'rel', dir: 'asc', view: 'grid', id: null, filters: {} };
  const expanded = new Set(); // facets with "show all"
  let current = { searched: works, list: works };

  /* ---------- State <-> URL ---------- */
  function storedView() {
    try { return localStorage.getItem('moliri-site-view'); } catch { return null; }
  }
  function storeView(v) {
    try { localStorage.setItem('moliri-site-view', v); } catch { /* no storage */ }
  }

  function fromHash() {
    const h = M.readState();
    state.q = h.q ?? '';
    state.sort = h.sort === 'rel' || (h.sort && h.sort in M.SORTS) ? h.sort : 'rel';
    state.dir = h.dir === 'desc' ? 'desc' : 'asc';
    state.view = VIEWS.includes(h.view) ? h.view : (VIEWS.includes(storedView()) ? storedView() : 'grid');
    state.id = h.id && M.byId.has(Number(h.id)) ? Number(h.id) : null;
    for (const k of FACET_KEYS) state.filters[k] = new Set(h[k] ? h[k].split('|') : []);
  }

  function hashObj(extra = {}) {
    const o = {
      q: state.q.trim(),
      sort: state.sort === 'rel' ? '' : state.sort,
      dir: state.dir === 'desc' ? 'desc' : '',
      view: state.view === 'grid' ? '' : state.view,
    };
    for (const k of FACET_KEYS) o[k] = state.filters[k];
    o.id = state.id ?? '';
    return Object.assign(o, extra);
  }

  function hrefFor(id) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(hashObj({ id }))) {
      const val = v instanceof Set ? [...v].join('|') : v;
      if (val !== '' && val != null) p.set(k, val);
    }
    return '#' + p.toString();
  }

  const sync = (push = false) => M.writeState(hashObj(), !push);

  /* ---------- Computing the list ---------- */
  function compute() {
    const hasQuery = state.q.trim() !== '';
    const searched = M.search(works, state.q); // by relevance
    const filtered = M.applyFilters(searched, state.filters);
    let list;
    if (state.sort === 'rel' && hasQuery) {
      list = state.dir === 'desc' ? [...filtered].reverse() : filtered;
    } else {
      list = M.sort(filtered, state.sort === 'rel' ? DEFAULT_SORT : state.sort, state.dir);
    }
    return { searched, list };
  }

  const activeFilterCount = () => FACET_KEYS.reduce((n, k) => n + state.filters[k].size, 0);

  /* ---------- Masthead ---------- */
  function renderMasthead() {
    document.title = [meta.title, meta.subtitle].filter(Boolean).join(' · ');
    $('#collection-name').textContent = meta.title;
    $('#collection-meta').innerHTML = [
      meta.subtitle && esc(meta.subtitle),
      M.fmt.count(meta.count, 'Werk', 'Werke'),
      meta.years && `${meta.years[0]}–${meta.years[1]}`,
    ].filter(Boolean).map((s) => `<span>${s}</span>`).join('');
    const updated = meta.updated ? new Date(meta.updated) : null;
    $('#foot-meta').textContent = [
      meta.title,
      updated && !isNaN(updated) ? `Datenstand ${updated.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}` : null,
    ].filter(Boolean).join(' — ');
  }

  /* ---------- Facets ---------- */
  function buildFacetShells() {
    $('#facets').innerHTML = FACET_KEYS.map((k) => `
      <details class="facet" data-key="${k}" open>
        <summary><span>${esc(M.FACETS[k].label)}</span><span class="facet-sel" data-sel="${k}"></span></summary>
        <div class="facet-body" data-body="${k}"></div>
      </details>`).join('');
  }

  function facetEntries(key) {
    const base = M.applyFilters(current.searched, state.filters, key);
    const entries = M.facetCounts(base, key);
    for (const v of state.filters[key]) {
      if (!entries.some((e) => e.value === v)) entries.push({ value: v, count: 0 });
    }
    return entries;
  }

  function renderFacets() {
    const act = document.activeElement;
    const focusKey = act?.dataset?.facet, focusVal = act?.dataset?.value, focusMore = act?.dataset?.more;

    for (const key of FACET_KEYS) {
      const body = $(`[data-body="${key}"]`);
      const sel = state.filters[key];
      $(`[data-sel="${key}"]`).textContent = sel.size ? `${sel.size} gewählt` : '';
      const entries = facetEntries(key);

      if (key === 'year') {
        const max = Math.max(1, ...entries.map((e) => e.count));
        body.innerHTML = `<div class="years" role="group" aria-label="Jahr">${entries.map((e) => `
          <button type="button" class="year" data-facet="year" data-value="${esc(e.value)}"
                  aria-pressed="${sel.has(e.value)}" aria-label="${esc(e.value)}, ${e.count} Werke" title="${esc(e.value)}: ${e.count}">
            <span class="year-bar" style="--h:${(e.count / max).toFixed(3)}"></span>
            <span class="year-label">${esc(e.value.slice(2))}</span>
          </button>`).join('')}</div>
          <p class="years-range">${entries.length ? `${esc(entries[0].value)} – ${esc(entries.at(-1).value)}` : 'Keine Jahre'}</p>`;
        continue;
      }

      const showAll = expanded.has(key) || entries.length <= COLLAPSED_LIMIT + 2;
      // chosen values stay visible
      const visible = showAll ? entries : entries.filter((e, i) => i < COLLAPSED_LIMIT || sel.has(e.value));
      body.innerHTML = `<ul class="facet-list">${visible.map((e) => {
        const id = `f-${key}-${M.fold(e.value).replace(/[^a-z0-9]+/g, '-')}`;
        return `<li><input type="checkbox" id="${id}" data-facet="${key}" data-value="${esc(e.value)}" ${sel.has(e.value) ? 'checked' : ''}>
          <label for="${id}"><span class="facet-label">${esc(e.value)}</span><span class="facet-count">${e.count}</span></label></li>`;
      }).join('')}</ul>${entries.length > visible.length || (expanded.has(key) && entries.length > COLLAPSED_LIMIT + 2)
        ? `<button type="button" class="link-btn facet-more" data-more="${key}">${expanded.has(key) ? 'Weniger anzeigen' : `Alle ${entries.length} anzeigen`}</button>` : ''}`;
    }

    if (focusMore) $(`[data-more="${focusMore}"]`)?.focus();
    else if (focusKey) $$(`[data-facet="${focusKey}"]`).find((el) => el.dataset.value === focusVal)?.focus();

    const n = activeFilterCount();
    $('#reset-facets').hidden = n === 0;
    const badge = $('#filter-badge');
    badge.hidden = n === 0;
    badge.textContent = n;
  }

  /* ---------- Chips ---------- */
  function renderChips() {
    const chips = [];
    if (state.q.trim()) chips.push(`<button type="button" class="chip" data-chip="q"><span class="chip-key">Suche</span> „${esc(state.q.trim())}“<span class="chip-x" aria-hidden="true">×</span><span class="visually-hidden"> entfernen</span></button>`);
    for (const k of FACET_KEYS) {
      for (const v of state.filters[k]) {
        chips.push(`<button type="button" class="chip" data-chip="${k}" data-value="${esc(v)}"><span class="chip-key">${esc(M.FACETS[k].label)}</span> ${esc(v)}<span class="chip-x" aria-hidden="true">×</span><span class="visually-hidden"> entfernen</span></button>`);
      }
    }
    if (chips.length > 1) chips.push('<button type="button" class="link-btn" data-chip="all">Alle zurücksetzen</button>');
    $('#chips').innerHTML = chips.join('');
    $('#chips').hidden = !chips.length;
  }

  /* ---------- Results ---------- */
  function renderToolbar() {
    const hasQuery = state.q.trim() !== '';
    const sel = $('#sort');
    sel.innerHTML = `<option value="rel" ${hasQuery ? '' : 'disabled'}>Relevanz</option>`
      + Object.entries(M.SORTS).map(([k, s]) => `<option value="${k}">${esc(s.label)}</option>`).join('');
    sel.value = state.sort === 'rel' && !hasQuery ? DEFAULT_SORT : state.sort;
    $('#dir').classList.toggle('is-desc', state.dir === 'desc');
    $('#dir').setAttribute('aria-pressed', state.dir === 'desc');
    for (const b of $$('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === state.view);
    const n = current.list.length;
    $('#count').innerHTML = n === works.length
      ? `<strong>${n}</strong> Werke`
      : `<strong>${n}</strong> von ${works.length} Werken`;
  }

  const hl = (s) => M.highlight(s ?? '', state.q);
  const vt = (w) => `view-transition-name: w${w.id}`;

  function mediaStyle(w) {
    const i = w.image;
    return i ? `--avg:${i.avg};--w:${i.w}` : '';
  }

  function renderGrid(list) {
    return `<ol class="grid" role="list">${list.map((w) => `
      <li class="card" style="${vt(w)}">
        <a class="card-link" href="${hrefFor(w.id)}" data-id="${w.id}">
          <div class="card-media" style="${mediaStyle(w)}">${M.img(w, 'thumb')}</div>
          <div class="card-body">
            <p class="card-artist">${esc(w.dateLabel ?? '')}</p>
            <h2 class="card-title">${hl(w.title)}</h2>
            <p class="card-meta">${hl(M.fmt.caption(w))}</p>
          </div>
        </a>
      </li>`).join('')}</ol>`;
  }

  function renderList(list) {
    return `<ol class="rows" role="list">${list.map((w) => `
      <li class="row" style="${vt(w)}">
        <a class="row-link" href="${hrefFor(w.id)}" data-id="${w.id}">
          <div class="row-media" style="${mediaStyle(w)}">${M.img(w, 'small')}</div>
          <div class="row-main">
            <p class="row-artist">${esc(w.dateLabel ?? '')}</p>
            <h2 class="row-title">${hl(w.title)}</h2>
            <p class="row-tech">${hl(w.description ?? w.keywords.join(', '))}</p>
          </div>
          <dl class="row-facts">
            <div><dt>Technik</dt><dd>${hl(w.techniqueText ?? '—')}</dd></div>
            <div><dt>Maße</dt><dd>${esc(w.dims?.label ?? '—')}</dd></div>
            <div><dt>${esc(NUMBER_LABEL)}</dt><dd>${hl(w.number ?? '—')}</dd></div>
          </dl>
        </a>
      </li>`).join('')}</ol>`;
  }

  const TABLE_COLS = [
    { key: null, label: 'Abb.', cls: 'col-img' },
    { key: 'title', label: 'Titel' },
    { key: 'year', label: 'Datierung', cls: 'col-acq' },
    { key: null, label: 'Technik', cls: 'col-genre' },
    { key: 'size', label: 'Maße', cls: 'col-dims' },
    { key: 'number', label: NUMBER_LABEL, cls: 'col-inv' },
  ];

  function renderTable(list) {
    const sortKey = state.sort === 'rel' && !state.q.trim() ? DEFAULT_SORT : state.sort;
    const head = TABLE_COLS.map((c) => {
      if (!c.key) return `<th scope="col" class="${c.cls ?? ''}">${esc(c.label)}</th>`;
      const active = sortKey === c.key;
      const aria = active ? `aria-sort="${state.dir === 'desc' ? 'descending' : 'ascending'}"` : '';
      return `<th scope="col" class="${c.cls ?? ''}" ${aria}><button type="button" class="th-btn" data-sort="${c.key}">${esc(c.label)}<span class="th-arrow" aria-hidden="true">${active ? (state.dir === 'desc' ? '↓' : '↑') : ''}</span></button></th>`;
    }).join('');
    const rows = list.map((w) => `
      <tr data-id="${w.id}">
        <td class="col-img"><div class="cell-media" style="${mediaStyle(w)}">${M.img(w, 'tiny')}</div></td>
        <td class="col-title"><a href="${hrefFor(w.id)}" data-id="${w.id}">${hl(w.title)}</a></td>
        <td class="col-acq">${esc(w.dateLabel ?? '—')}</td>
        <td class="col-genre">${hl(w.techniqueText ?? '—')}</td>
        <td class="col-dims">${esc(w.dims?.label ?? '—')}</td>
        <td class="col-inv">${hl(w.number ?? '')}</td>
      </tr>`).join('');
    return `<div class="table-wrap"><table class="table"><caption class="visually-hidden">Werke, ${list.length} Einträge</caption><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function renderEmpty() {
    const counts = new Map();
    for (const w of works) for (const k of w.keywords) counts.set(k, (counts.get(k) ?? 0) + 1);
    const picks = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k);
    const hasFilters = activeFilterCount() > 0;
    return `<div class="empty">
      <p class="empty-title">Keine Werke gefunden</p>
      <p>${state.q.trim() ? `Für „${esc(state.q.trim())}“ gibt es ${hasFilters ? 'mit den gewählten Filtern ' : ''}keine Treffer.` : 'Die gewählten Filter schließen alle Werke aus.'}</p>
      <div class="empty-actions">
        ${hasFilters ? '<button type="button" class="btn" data-empty="filters">Filter zurücksetzen</button>' : ''}
        ${state.q.trim() ? '<button type="button" class="btn" data-empty="q">Suche löschen</button>' : ''}
      </div>
      ${picks.length ? `<p class="empty-hint">Oder suche nach ${picks.map((k) => `<button type="button" class="link-btn" data-suggest="${esc(k)}">${esc(k)}</button>`).join(', ')}.</p>` : ''}
    </div>`;
  }

  function renderResults() {
    const list = current.list;
    const html = !list.length ? renderEmpty()
      : state.view === 'list' ? renderList(list)
        : state.view === 'table' ? renderTable(list)
          : renderGrid(list);
    $('#list').innerHTML = html;
    $('#list').dataset.view = state.view;
  }

  function render() {
    current = compute();
    renderFacets();
    renderChips();
    renderToolbar();
    renderResults();
    $('#drawer-apply').textContent = `${current.list.length} ${current.list.length === 1 ? 'Werk' : 'Werke'} anzeigen`;
  }

  /** Larger changes (sorting, view, filters) with a view transition. */
  function update(fn, { push = false, animate = true } = {}) {
    const run = () => { fn(); render(); sync(push); };
    const t = animate ? M.transition(run) : run();
    return t?.updateCallbackDone?.catch(() => {}) ?? Promise.resolve();
  }

  /* ---------- Object page ---------- */
  const dialog = $('#detail');
  let returnFocusId = null;

  function navList() {
    return current.list.some((w) => w.id === state.id) ? current.list : M.sort(works, DEFAULT_SORT);
  }

  function row(label, value) {
    if (value == null || value === '' || (Array.isArray(value) && !value.length)) return '';
    const v = Array.isArray(value) ? value.map((x) => `<span class="dd-line">${x}</span>`).join('') : value;
    return `<div class="tomb-row"><dt>${esc(label)}</dt><dd>${v}</dd></div>`;
  }

  const facetLink = (key, value) => (M.FACETS[key]
    ? `<button type="button" class="link-btn" data-filter="${key}" data-value="${esc(value)}">${esc(value)}</button>`
    : esc(value));

  /** Similar works from Moliri's index (images, else texts); without any: works sharing keywords. */
  function similarOf(w) {
    const fromIndex = w.similar.map((s) => M.byId.get(s.object_id)).filter(Boolean);
    if (fromIndex.length) return fromIndex;
    if (!w.keywords.length) return [];
    const mine = new Set(w.keywords);
    return works
      .filter((x) => x.id !== w.id)
      .map((x) => [x.keywords.filter((k) => mine.has(k)).length, x])
      .filter(([n]) => n > 0)
      .sort((a, b) => b[0] - a[0] || a[1].year - b[1].year)
      .slice(0, 12)
      .map(([, x]) => x);
  }

  /** The work's events, a section per type (exhibitions, provenance …): date, title, place, role. */
  function eventsHtml(w) {
    return (w.events ?? []).map((g) => `
      <section class="object-events">
        <h3>${esc(g.label)}</h3>
        <ul role="list">${g.items.map((x) => `
          <li>${[x.date, [x.title, x.place].filter(Boolean).join(', ')].filter(Boolean).map(esc).join(' · ')}${x.role ? ` <span class="event-role">${esc(x.role)}</span>` : ''}</li>`).join('')}
        </ul>
      </section>`).join('');
  }

  function renderDetail() {
    const w = M.byId.get(state.id);
    if (!w) return;
    const list = navList();
    const idx = list.findIndex((x) => x.id === w.id);
    $('#detail-pos').textContent = `${idx + 1} von ${list.length}`;
    $('#prev').disabled = idx <= 0;
    $('#next').disabled = idx >= list.length - 1;

    closeZoom();
    const i = w.image;
    const figure = i
      ? `<figure class="object-figure" style="--avg:${i.avg}">
           <div class="object-mat"><img src="${i.large}" width="${i.w}" height="${i.h}" alt="${esc(`${w.artist ? w.artist + ': ' : ''}${w.title}`)}"
             style="--w:${i.w};aspect-ratio:${i.ratio};background:${i.avg}"></div>
           ${i.tiles ? ZOOM_HTML : ''}
         </figure>`
      : `<figure class="object-figure is-empty"><div class="object-mat">${M.img(w)}</div></figure>`;

    const similar = similarOf(w);
    const similarHtml = similar.length ? `
      <section class="more" aria-labelledby="more-title">
        <h3 id="more-title">${esc(SIMILAR_LABEL)}</h3>
        <ol class="more-strip" role="list">${similar.map((x) => `
          <li><a href="${hrefFor(x.id)}" data-id="${x.id}" class="more-item">
            <div class="more-media" style="${mediaStyle(x)}">${M.img(x, 'small')}</div>
            <span class="more-title">${esc(x.title)}</span>
            <span class="more-year">${esc(x.dateLabel ?? '')}</span>
          </a></li>`).join('')}</ol>
      </section>` : '';

    $('#detail-body').innerHTML = `
      <article class="object">
        ${figure}
        <div class="object-text">
          ${w.artist ? `<p class="object-artist">${esc(w.artist)}</p>` : ''}
          <h2 class="object-title" id="detail-title">${esc(w.title)}</h2>
          <p class="object-genre">${esc([w.dateLabel, w.techniqueText].filter(Boolean).join(' · '))}</p>
          ${w.description ? `<p class="object-description">${esc(w.description).replace(/\n/g, '<br>')}</p>` : ''}
          <dl class="tomb">
            ${row('Titel', esc(w.title))}
            ${row('Datierung', w.dateLabel && esc(w.dateLabel))}
            ${row('Technik / Material', w.technique.map((t) => facetLink('technique', t)))}
            ${row('Maße', w.dims && esc(w.dims.label))}
            ${row('Schlagworte', w.keywords.map((k) => facetLink('keywords', k)))}
            ${row('Status', w.status && facetLink('status', w.status))}
            ${row('Sammlung', w.collections.map((c) => facetLink('collection', c)))}
            ${row(NUMBER_LABEL, w.number && esc(w.number))}
          </dl>
          ${eventsHtml(w)}
        </div>
      </article>
      ${similarHtml}`;
    $('#detail-body').scrollTop = 0;
    dialog.scrollTop = 0;
    if (i?.tiles) openZoom(i.tiles);
  }

  /* ---------- Deep zoom (pictures with a tile pyramid) ---------- */
  // OpenSeadragon is loaded only when a picture brings tiles; until it draws, the still stays.
  const OSD_SRC = 'https://cdn.jsdelivr.net/npm/openseadragon@6.0.1/build/openseadragon/openseadragon.min.js';
  const OSD_SRI = 'sha384-EH6BstMnc9JdYy6xGxi6CsCbsjzfJyQitRv8xrtbIgOI1t4tK6fKUN1D/GrSIpPW';
  const ZOOM_HTML = `<div class="object-zoom"></div>
    <div class="zoom-ctrl">
      <button type="button" class="icon-btn" data-zoom="in" aria-label="Vergrößern" title="Vergrößern">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
      </button>
      <button type="button" class="icon-btn" data-zoom="out" aria-label="Verkleinern" title="Verkleinern">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>
      </button>
      <button type="button" class="icon-btn" data-zoom="home" aria-label="Ganzes Bild" title="Ganzes Bild">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>
      </button>
    </div>`;
  let osd = null;
  let viewer = null;
  let zoomRun = 0;

  function loadOpenSeadragon() {
    osd ??= new Promise((resolve, reject) => {
      const s = Object.assign(document.createElement('script'), { src: OSD_SRC, integrity: OSD_SRI, crossOrigin: 'anonymous' });
      s.onload = () => resolve(window.OpenSeadragon);
      s.onerror = () => { osd = null; s.remove(); reject(new Error('OpenSeadragon')); };
      document.head.append(s);
    });
    return osd;
  }

  /** What the viewer opens: the .dzi's address, or the IIIF info.json with its `id` made absolute. */
  async function tileSource(t) {
    if (t.dzi) return t.dzi;
    const r = await fetch(t.iiif);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const info = await r.json();
    const key = info.id != null ? 'id' : '@id';
    info[key] = new URL(info[key] ?? '.', t.base).href.replace(/\/$/, '');
    return info;
  }

  function closeZoom() {
    zoomRun++;
    viewer?.destroy();
    viewer = null;
  }

  async function openZoom(tiles) {
    const run = zoomRun;
    let OSD, source;
    try {
      [OSD, source] = await Promise.all([loadOpenSeadragon(), tileSource(tiles)]);
    } catch {
      return; // no tiles to be had: the still stays
    }
    const host = $('#detail-body .object-zoom');
    if (run !== zoomRun || !host || !dialog.open) return;
    const figure = host.parentElement;
    const still = figure.querySelector('.object-mat img').getBoundingClientRect();
    const box = figure.getBoundingClientRect();
    const v = OSD({
      element: host,
      tileSources: source,
      drawer: 'canvas', // the WebGL drawer raises no tile-drawn
      showNavigationControl: false,
      // At first the picture lies where the still lay; zoomed in, it fills the whole panel.
      viewportMargins: {
        left: Math.max(0, still.left - box.left), right: Math.max(0, box.right - still.right),
        top: Math.max(0, still.top - box.top), bottom: Math.max(0, box.bottom - still.bottom),
      },
      visibilityRatio: 1,
      constrainDuringPan: true,
      maxZoomPixelRatio: 2,
      animationTime: 0.8,
    });
    viewer = v;
    v.addHandler('open', () => { v.viewport.minZoomLevel = v.viewport.getHomeZoom(); });
    v.addOnceHandler('tile-drawn', () => { if (viewer === v) figure.classList.add('is-zoomable'); });
  }

  $('#detail-body').addEventListener('click', (e) => {
    const b = e.target.closest('[data-zoom]');
    if (!b || !viewer) return;
    const vp = viewer.viewport;
    if (b.dataset.zoom === 'home') vp.goHome();
    else vp.zoomBy(b.dataset.zoom === 'in' ? 1.6 : 1 / 1.6);
    vp.applyConstraints();
  });

  function openDetail(id, { push = true } = {}) {
    if (!M.byId.has(id)) return;
    if (!dialog.open) returnFocusId = id;
    state.id = id;
    sync(push && !dialog.open);
    renderDetail();
    if (!dialog.open) {
      document.documentElement.classList.add('has-dialog');
      dialog.showModal();
      $('#detail-close').focus();
    }
  }

  function step(delta) {
    const list = navList();
    const idx = list.findIndex((x) => x.id === state.id);
    const next = list[idx + delta];
    if (next) {
      state.id = next.id;
      sync();
      M.transition(renderDetail);
    }
  }

  function closeDetail() {
    if (dialog.open) dialog.close();
  }

  dialog.addEventListener('close', () => {
    closeZoom();
    document.documentElement.classList.remove('has-dialog');
    const id = state.id;
    state.id = null;
    sync();
    const target = $$(`#list [data-id="${returnFocusId ?? id}"]`).find((el) => el.matches('a'));
    target?.focus({ preventScroll: false });
    returnFocusId = null;
  });

  dialog.addEventListener('click', (e) => { if (e.target === dialog) closeDetail(); });
  $('#detail-close').addEventListener('click', closeDetail);
  $('#prev').addEventListener('click', () => step(-1));
  $('#next').addEventListener('click', () => step(1));
  dialog.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea, .object-zoom')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  });
  $('#detail-body').addEventListener('click', (e) => {
    const link = e.target.closest('a[data-id]');
    if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      state.id = Number(link.dataset.id);
      sync();
      M.transition(renderDetail);
      return;
    }
    const filter = e.target.closest('[data-filter]');
    if (filter) {
      returnFocusId = null;
      closeDetail();
      update(() => {
        for (const k of FACET_KEYS) state.filters[k].clear();
        state.filters[filter.dataset.filter] = new Set([filter.dataset.value]);
      });
    }
  });

  let toastTimer;
  $('#copy-link').addEventListener('click', async () => {
    const url = location.href;
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch {
      const ta = Object.assign(document.createElement('textarea'), { value: url });
      dialog.append(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    const t = $('#toast');
    t.textContent = ok ? 'Link kopiert' : 'Kopieren nicht möglich';
    t.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-visible'), 1800);
  });

  /* ---------- Events: list ---------- */
  const qInput = $('#q');
  qInput.addEventListener('input', () => {
    const had = state.q.trim() !== '';
    state.q = qInput.value;
    const has = state.q.trim() !== '';
    // The first search term switches to relevance, clearing it back.
    if (has && !had && state.sort === DEFAULT_SORT) state.sort = 'rel';
    render();
    sync();
  });
  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    $('#results').focus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !dialog.open && !e.target.closest('input, select, textarea')) {
      e.preventDefault();
      qInput.focus();
      qInput.select();
    }
    if (e.key === 'Escape' && document.body.classList.contains('drawer-open')) closeDrawer();
  });

  $('#facets').addEventListener('change', (e) => {
    const el = e.target.closest('[data-facet]');
    if (!el) return;
    update(() => {
      const set = state.filters[el.dataset.facet];
      el.checked ? set.add(el.dataset.value) : set.delete(el.dataset.value);
    });
  });
  $('#facets').addEventListener('click', (e) => {
    const year = e.target.closest('button[data-facet]');
    if (year) {
      update(() => {
        const set = state.filters[year.dataset.facet];
        set.has(year.dataset.value) ? set.delete(year.dataset.value) : set.add(year.dataset.value);
      });
      return;
    }
    const more = e.target.closest('[data-more]');
    if (more) {
      const k = more.dataset.more;
      expanded.has(k) ? expanded.delete(k) : expanded.add(k);
      renderFacets();
    }
  });
  $('#reset-facets').addEventListener('click', () => update(() => { for (const k of FACET_KEYS) state.filters[k].clear(); }));

  $('#chips').addEventListener('click', (e) => {
    const c = e.target.closest('[data-chip]');
    if (!c) return;
    update(() => {
      const k = c.dataset.chip;
      if (k === 'all') {
        for (const f of FACET_KEYS) state.filters[f].clear();
        state.q = '';
      } else if (k === 'q') state.q = '';
      else state.filters[k].delete(c.dataset.value);
      if (!state.q.trim() && state.sort === 'rel') state.sort = DEFAULT_SORT;
      qInput.value = state.q;
    }).then(() => ($('#chips button') ?? qInput).focus());
  });

  $('#sort').addEventListener('change', (e) => update(() => { state.sort = e.target.value; }));
  $('#dir').addEventListener('click', () => update(() => { state.dir = state.dir === 'desc' ? 'asc' : 'desc'; }));
  for (const b of $$('[data-view]')) {
    b.addEventListener('click', () => update(() => { state.view = b.dataset.view; storeView(state.view); }));
  }

  $('#list').addEventListener('click', (e) => {
    const th = e.target.closest('[data-sort]');
    if (th) {
      update(() => {
        const sortKey = state.sort === 'rel' && !state.q.trim() ? DEFAULT_SORT : state.sort;
        if (sortKey === th.dataset.sort) state.dir = state.dir === 'desc' ? 'asc' : 'desc';
        else { state.sort = th.dataset.sort; state.dir = 'asc'; }
      }).then(() => $(`[data-sort="${th.dataset.sort}"]`)?.focus());
      return;
    }
    const link = e.target.closest('a[data-id]');
    if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
      e.preventDefault();
      openDetail(Number(link.dataset.id));
      return;
    }
    const tr = e.target.closest('tr[data-id]');
    if (tr && !e.target.closest('a, button')) openDetail(Number(tr.dataset.id));

    const empty = e.target.closest('[data-empty]');
    if (empty) {
      update(() => {
        if (empty.dataset.empty === 'filters') for (const f of FACET_KEYS) state.filters[f].clear();
        else { state.q = ''; qInput.value = ''; if (state.sort === 'rel') state.sort = DEFAULT_SORT; }
      });
    }
    const sug = e.target.closest('[data-suggest]');
    if (sug) {
      update(() => {
        for (const f of FACET_KEYS) state.filters[f].clear();
        state.q = sug.dataset.suggest;
        qInput.value = state.q;
        state.sort = 'rel';
      });
    }
  });

  /* ---------- Filter drawer on phones ---------- */
  const drawerBackdrop = $('#drawer-backdrop');
  function openDrawer() {
    document.body.classList.add('drawer-open');
    drawerBackdrop.hidden = false;
    $('#filter-toggle').setAttribute('aria-expanded', 'true');
    $('#drawer-close').focus();
  }
  function closeDrawer() {
    document.body.classList.remove('drawer-open');
    drawerBackdrop.hidden = true;
    $('#filter-toggle').setAttribute('aria-expanded', 'false');
    $('#filter-toggle').focus();
  }
  $('#filter-toggle').addEventListener('click', openDrawer);
  $('#drawer-close').addEventListener('click', closeDrawer);
  $('#drawer-apply').addEventListener('click', closeDrawer);
  drawerBackdrop.addEventListener('click', closeDrawer);

  /* ---------- Back and forward in the browser ---------- */
  window.addEventListener('popstate', () => {
    fromHash();
    qInput.value = state.q;
    render();
    if (state.id) openDetail(state.id, { push: false });
    else closeDetail();
  });

  /* ---------- Start ---------- */
  fromHash();
  qInput.value = state.q;
  renderMasthead();
  buildFacetShells();
  render();
  if (state.id) openDetail(state.id, { push: false });
})();
