/* SitMap dashboard SPA — no build step.
 *
 * It talks only to the same-origin API. Everything it shows is what the server
 * authorises for the signed-in principal: when a call is denied it renders the
 * typed problem `code`, never a guess at why.
 *
 * Two settings are deliberately kept independent, per plan D6:
 *   - dashboard locale (en/ar) drives document direction and localised text;
 *   - content alignment (left/right) is applied on its own, never inferred from
 *     direction. Report bodies and tables keep an LTR base regardless.
 */
'use strict';

const API = '/api/v1';

const state = {
  token: sessionStorage.getItem('sitmap.token') || null,
  session: null,
  locale: localStorage.getItem('sitmap.locale') || 'en',
  alignment: localStorage.getItem('sitmap.alignment') || 'right',
  mapView: 'main',
  catalog: null,
  view: 'reports',
};

// ---------------------------------------------------------------------------
// Small DOM + API helpers
// ---------------------------------------------------------------------------

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return el;
}

function escapeHtml(value) {
  const span = document.createElement('span');
  span.textContent = String(value);
  return span.innerHTML;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

class ApiProblem extends Error {
  constructor(status, problem) {
    super(problem && problem.title ? problem.title : `HTTP ${status}`);
    this.status = status;
    this.problem = problem || { code: 'internal_error' };
  }
}

async function api(path, { method = 'GET', body, signal } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    signal,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = text;
  }
  if (!res.ok) throw new ApiProblem(res.status, typeof parsed === 'object' ? parsed : undefined);
  return parsed;
}

function can(permission) {
  return !!state.session && state.session.access.permissions.includes(permission);
}

/** Localised string from the server catalog; falls back to the key. */
function t(key) {
  return (state.catalog && state.catalog.messages[key]) || key;
}

function problemPanel(err) {
  if (err instanceof ApiProblem) {
    return h('div', { class: 'problem' },
      h('div', {}, h('span', { class: 'code' }, err.problem.code), ` — ${err.problem.title || ''}`),
      err.problem.detail ? h('div', { class: 'muted' }, err.problem.detail) : null,
      Array.isArray(err.problem.errors) && err.problem.errors.length
        ? h('ul', { class: 'plain' }, err.problem.errors.map((e) => h('li', {}, `${e.field}: ${e.message}`)))
        : null,
    );
  }
  return h('div', { class: 'problem' }, String(err && err.message ? err.message : err));
}

// ---------------------------------------------------------------------------
// Locale & shell
// ---------------------------------------------------------------------------

async function loadCatalog() {
  state.catalog = await api(`/i18n/${state.locale}`);
  const html = document.documentElement;
  html.lang = state.locale;
  html.dir = state.catalog.base_direction; // document direction from the catalog…
  document.body.classList.toggle('align-right', state.alignment === 'right');
  document.body.classList.toggle('align-left', state.alignment === 'left');
}

function localizeStatic() {
  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.getAttribute('data-i18n'));
  }
}

const VIEWS = [
  { id: 'reports', label: 'nav.reports' },
  { id: 'map', label: 'nav.overlays' },
  { id: 'products', label: 'nav.products' },
  { id: 'rfis', label: 'nav.rfis' },
  { id: 'dashboards', label: 'ui.dashboards' },
  { id: 'settings', label: 'nav.settings' },
  { id: 'server', label: 'ui.server' },
];

function renderNav() {
  const nav = document.getElementById('nav');
  clear(nav);
  const views = can('access.read') ? [...VIEWS, { id: 'users', label: 'Users' }] : VIEWS;
  const icons = {
    reports: '<svg viewBox="0 0 24 24" fill="none"><path d="M7 3h7l4 4v14H7V3Z" stroke="currentColor" stroke-width="1.8"/><path d="M14 3v5h5M10 12h5M10 16h5" stroke="currentColor" stroke-width="1.8"/></svg>',
    map: '<svg viewBox="0 0 24 24" fill="none"><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z" stroke="currentColor" stroke-width="1.8"/><path d="M9 3v15M15 6v15" stroke="currentColor" stroke-width="1.8"/></svg>',
    products: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 5h16v14H4V5Z" stroke="currentColor" stroke-width="1.8"/><path d="M8 9h8M8 13h8M8 17h5" stroke="currentColor" stroke-width="1.8"/></svg>',
    rfis: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M9.7 9a2.5 2.5 0 1 1 3.7 2.2c-1 .6-1.4 1.2-1.4 2.3M12 17h.01" stroke="currentColor" stroke-width="1.8"/></svg>',
    dashboards: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 13h6V4H4v9ZM14 20h6v-9h-6v9ZM14 7h6V4h-6v3ZM4 20h6v-3H4v3Z" stroke="currentColor" stroke-width="1.8"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8"/><path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.4-2.4 1a7 7 0 0 0-1.7-1L14.5 3h-5l-.3 3.1a7 7 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.5a7 7 0 0 0 0 2l-2 1.5 2 3.4 2.4-1a7 7 0 0 0 1.7 1l.3 3.1h5l.3-3.1a7 7 0 0 0 1.7-1l2.4 1 2-3.4-2-1.5a7 7 0 0 0 .1-1Z" stroke="currentColor" stroke-width="1.4"/></svg>',
    server: '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="6" rx="2" stroke="currentColor" stroke-width="1.8"/><rect x="3" y="14" width="18" height="6" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6" stroke="currentColor" stroke-width="2"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none"><circle cx="9" cy="8" r="3" stroke="currentColor" stroke-width="1.8"/><path d="M3 19c.5-4 2.5-6 6-6s5.5 2 6 6M16 5c2 0 3 1.3 3 3s-1 3-3 3M16 14c3 0 4.5 1.7 5 5" stroke="currentColor" stroke-width="1.8"/></svg>',
  };
  for (const v of views) {
    nav.append(h('button', {
      type: 'button',
      'aria-current': state.view === v.id ? 'page' : null,
      onclick: () => { state.view = v.id; renderNav(); renderView(); },
    }, h('span', { class: 'nav-icon', html: icons[v.id] || '' }), h('span', {}, t(v.label))));
  }
}

function renderShell() {
  document.getElementById('principal').textContent =
    `${state.session.user.display_name} · ${state.session.access.clearance}`;
  document.getElementById('locale').value = state.locale;
  document.getElementById('alignment').value = state.alignment;
  localizeStatic();
  renderNav();
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

let currentReportId = null;
let activeMap = null;
let viewVersion = 0;

async function renderView() {
  const version = ++viewVersion;
  activeMap?.remove();
  activeMap = null;
  const main = document.getElementById('main');
  clear(main);
  try {
    if (state.view === 'reports') await viewReports(main);
    else if (state.view === 'map') await viewMap(main, version);
    else if (state.view === 'products') await viewProducts(main);
    else if (state.view === 'rfis') await viewRfis(main);
    else if (state.view === 'dashboards') await viewDashboards(main);
    else if (state.view === 'settings') await viewSettings(main);
    else if (state.view === 'server') await viewServer(main);
    else if (state.view === 'users') await viewUsers(main);
  } catch (err) {
    if (version === viewVersion) main.append(problemPanel(err));
  }
}

async function viewReports(main) {
  if (currentReportId) return viewReportDetail(main, currentReportId);

  const { items: reports } = await api('/reports?limit=50');
  const panel = h('div', { class: 'panel' },
    h('h2', {}, t('nav.reports')),
    h('p', { class: 'muted' }, `${reports.length} ${t('ui.inScope')}`),
  );
  const table = h('table', {},
    h('thead', {}, h('tr', {},
      h('th', {}, t('report.revision')),
      h('th', {}, t('ui.id')),
      h('th', {}, t('report.classification')),
      h('th', {}, t('report.reliability')),
      h('th', {}, t('report.credibility')),
      h('th', {}, t('ui.status')),
      h('th', {}, t('report.location')),
    )),
  );
  const tbody = h('tbody', {});
  if (reports.length === 0) {
    tbody.append(h('tr', {}, h('td', { colspan: '7', class: 'muted' }, t('ui.noReports'))));
  }
  for (const r of reports) {
    const loc = r.location && r.location.kind !== 'unplaced'
      ? `${r.location.place_name || ''} ${r.location.latitude ?? ''}${r.location.longitude !== undefined ? ', ' + r.location.longitude : ''}`.trim()
      : t('ui.unplaced');
    tbody.append(h('tr', { onclick: () => { currentReportId = r.id; renderView(); } },
      h('td', {}, `r${r.revision}`),
      h('td', {}, r.id),
      h('td', {}, r.handling.classification),
      h('td', {}, r.handling.reliability),
      h('td', {}, r.handling.credibility),
      h('td', {}, h('span', { class: `badge ${r.status === 'published' ? 'pub' : 'pending'}` }, r.status)),
      h('td', {}, loc),
    ));
  }
  table.append(tbody);
  panel.append(table);
  main.append(panel);
}

async function viewReportDetail(main, id) {
  const report = await api(`/reports/${id}`);
  const back = h('button', { class: 'ghost', onclick: () => { currentReportId = null; renderView(); } }, `← ${t('nav.reports')}`);

  const provenance = h('div', { class: 'panel' },
    h('h2', {}, `${t('nav.reports')} · ${report.id}`),
    h('div', { class: 'grid' },
      stat(t('report.classification'), report.handling.classification),
      stat(t('report.reliability'), report.handling.reliability),
      stat(t('report.credibility'), report.handling.credibility),
      stat(t('report.revision'), `r${report.revision}`),
      stat(t('ui.status'), report.status),
      stat(t('ui.criticality'), report.handling.criticality),
    ),
    h('h3', {}, t('ui.original')),
    h('pre', { class: 'render' }, report.provenance.original_text),
  );
  main.append(h('div', { class: 'row' }, back), provenance);

  // --- Render: direction and alignment as independent controls ---
  const renderPanel = h('div', { class: 'panel' }, h('h3', {}, t('ui.render')));
  const dirSel = h('select', {}, h('option', { value: 'ltr' }, 'ltr'), h('option', { value: 'rtl' }, 'rtl'));
  const alignSel = h('select', {}, h('option', { value: 'left' }, 'left'), h('option', { value: 'right' }, 'right'));
  const langSel = h('select', {}, h('option', { value: 'en' }, 'en'), h('option', { value: 'ar' }, 'ar'));
  alignSel.value = state.alignment;
  const out = h('div', {});
  const doRender = async () => {
    clear(out);
    try {
      const r = await api(`/reports/${id}/render`, {
        method: 'POST',
        body: { base_direction: dirSel.value, alignment: alignSel.value, language: langSel.value, format: 'markdown' },
      });
      out.append(
        h('div', { class: 'row' },
          h('span', { class: 'badge' }, `${r.base_direction} · ${r.alignment}`),
          h('span', { class: 'badge' }, r.is_translation ? t('report.translation.marked') : t('ui.original')),
          h('span', { class: 'badge' }, `r${r.revision}`),
        ),
        h('pre', { class: 'render' }, r.body),
        h('div', { class: 'muted' }, `${t('ui.isolated')}: ${r.isolated_spans.map((s) => `${s.kind}(${s.text})`).join(', ') || '—'}`),
        h('ul', { class: 'plain' }, r.limitations.map((l) => h('li', { class: 'muted' }, l))),
      );
    } catch (err) {
      out.append(problemPanel(err));
    }
  };
  const renderBtn = h('button', { onclick: doRender }, t('ui.render'));
  renderPanel.append(h('div', { class: 'row' },
    labelled('base_direction', dirSel), labelled('alignment', alignSel), labelled('language', langSel), renderBtn,
  ), out);
  main.append(renderPanel);
  if (can('report.read')) doRender();

  // --- Translations ---
  const trPanel = h('div', { class: 'panel' }, h('h3', {}, t('report.translation.marked')));
  const trList = h('div', {});
  const loadTr = async () => {
    clear(trList);
    try {
      const tr = await api(`/reports/${id}/translations`);
      if (tr.translations.length === 0) trList.append(h('p', { class: 'muted' }, t('ui.noTranslations')));
      for (const x of tr.translations) {
        trList.append(h('div', { class: 'stat' },
          h('div', { class: 'k' }, `${x.language} · ${x.translator || 'human'} · r${x.source_revision}`),
          h('div', {}, x.text),
        ));
      }
    } catch (err) { trList.append(problemPanel(err)); }
  };
  trPanel.append(trList);
  if (can('report.translate')) {
    const lang = h('select', {}, h('option', { value: 'ar' }, 'ar'), h('option', { value: 'en' }, 'en'));
    const text = h('textarea', { rows: '2' });
    const addBtn = h('button', { onclick: async () => {
      try {
        await api(`/reports/${id}/translations`, { method: 'POST', body: { language: lang.value, text: text.value, translator: 'human:dev' } });
        text.value = '';
        await loadTr();
      } catch (err) { trList.append(problemPanel(err)); }
    } }, t('ui.addTranslation'));
    trPanel.append(h('div', { class: 'row' }, lang, text), addBtn);
  }
  main.append(trPanel);
  await loadTr();

  // --- Location (operator) ---
  if (can('location.edit')) {
    const lat = h('input', { type: 'number', step: '0.0001', placeholder: 'latitude' });
    const lon = h('input', { type: 'number', step: '0.0001', placeholder: 'longitude' });
    const note = h('input', { placeholder: t('ui.basisNote') });
    const save = h('button', { onclick: async () => {
      try {
        await api(`/reports/${id}/anchor`, { method: 'PUT', body: {
          kind: 'exact', latitude: Number(lat.value), longitude: Number(lon.value), basis_note: note.value || 'set from dashboard',
        } });
        renderView();
      } catch (err) { main.append(problemPanel(err)); }
    } }, t('report.location'));
    main.append(h('div', { class: 'panel' },
      h('h3', {}, t('report.location')),
      h('div', { class: 'row' }, labelled('latitude', lat), labelled('longitude', lon), labelled('basis_note', note), save),
    ));
  }
}

async function viewMap(main, version) {
  const analyst = state.mapView === 'analyst';
  const [overlays, resources, symbols] = await Promise.all([
    api('/overlays'), api('/presentation/resources'), api('/symbols/catalog'),
  ]);
  const catalogEntries = symbols.app6_available ? symbols.catalog.entries : [];
  const activeSidcs = new Set(catalogEntries.map((entry) => entry.sidc));
  const overlayLabel = (object) => {
    if (object.kind === 'text') return object.text;
    if (object.kind === 'symbol' && (object.preset_id || activeSidcs.has(object.sidc))) {
      return object.label || object.sidc;
    }
    return null;
  };
  const reports = [];
  const query = new URLSearchParams({ limit: '50' });
  if (!analyst) query.set('status', 'published');
  do {
    if (version !== viewVersion) return;
    const page = await api(`/reports?${query}`);
    reports.push(...page.items);
    if (!page.next_cursor) break;
    query.set('cursor', page.next_cursor);
  } while (true);
  if (version !== viewVersion) return;

  const mapControls = h('div', { class: 'row', role: 'group', 'aria-label': t('nav.overlays') },
    ['main', 'analyst'].map((view) => h('button', {
      type: 'button',
      class: state.mapView === view ? null : 'ghost',
      'aria-pressed': String(state.mapView === view),
      onclick: () => {
        if (state.mapView === view) return;
        state.mapView = view;
        renderView();
      },
    }, t(`map.${view}`))),
  );
  const panel = h('div', { class: 'panel' },
    h('h2', {}, t(analyst ? 'map.analyst' : 'map.main')),
    mapControls,
    h('p', { class: 'muted' }, resources.map_tiles_url
      ? `${t('ui.tiles')}: ${resources.map_tiles_url}`
      : t('ui.noTiles')),
  );

  const placed = reports.filter((r) => r.location && r.location.kind !== 'unplaced'
    && Number.isFinite(r.location.latitude) && Number.isFinite(r.location.longitude));

  const colour = { PUBLIC: '#35c48a', INTERNAL: '#4c8dff', CONFIDENTIAL: '#e0a33a', RESTRICTED: '#e0564a' };
  const mapElement = h('div', { class: 'map', id: 'sitmap-map' });
  panel.append(mapElement);
  main.append(panel);

  if (resources.map_tiles_url && typeof window.L !== 'undefined') {
    const latLngs = [];
    const map = window.L.map(mapElement, { attributionControl: true });
    activeMap = map;
    const attribution = resources.map_tiles_url.startsWith('https://tile.openstreetmap.org/')
      || resources.map_tiles_url.startsWith('http://127.0.0.1:18090/tile/')
      ? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      : 'Owner-provided local raster tiles';
    window.L.tileLayer(resources.map_tiles_url, {
      maxZoom: 18,
      minZoom: 1,
      attribution,
    }).addTo(map);

    for (const layer of overlays) {
      if (!layer.visible) continue;
      for (const object of layer.objects) {
        if (object.kind === 'polygon' && object.positions.length >= 3) {
          const positions = object.positions.map((p) => [p.latitude, p.longitude]);
          latLngs.push(...positions);
          window.L.polygon(positions, {
            color: '#4c8dff',
            weight: 1.5,
            fillColor: '#4c8dff',
            fillOpacity: 0.12,
          }).addTo(map);
        } else if (overlayLabel(object) && object.positions[0]) {
          const position = [object.positions[0].latitude, object.positions[0].longitude];
          latLngs.push(position);
          window.L.marker(position, {
            icon: window.L.divIcon({
              className: 'map-text-marker',
              html: `<span>${escapeHtml(overlayLabel(object).slice(0, 40))}</span>`,
              iconSize: null,
            }),
          }).addTo(map);
        }
      }
    }

    placed.forEach((r) => {
      const position = [r.location.latitude, r.location.longitude];
      latLngs.push(position);
      const approximate = r.location.kind === 'town';
      const radius = r.location.uncertainty_radius_m;
      if (analyst && approximate && Number.isFinite(radius) && radius > 0) {
        const area = window.L.circle(position, {
          radius, color: '#e0a33a', fillOpacity: 0.1, interactive: false,
        }).addTo(map);
        const bounds = area.getBounds();
        latLngs.push(bounds.getSouthWest(), bounds.getNorthEast());
      }
      window.L.circleMarker(position, {
        radius: 6,
        color: '#0a0e17',
        weight: approximate ? 2 : 1,
        dashArray: approximate ? '3 3' : undefined,
        fillColor: colour[r.handling.classification] || '#97a3b8',
        fillOpacity: 1,
      }).bindPopup(`<strong>${escapeHtml(r.id)}</strong><br>${escapeHtml(t(`map.anchor.${r.location.kind}`))}<br>${escapeHtml(r.provenance.original_text)}`).addTo(map);
    });

    if (latLngs.length) {
      map.fitBounds(window.L.latLngBounds(latLngs), { padding: [30, 30], maxZoom: 12 });
    } else {
      map.setView([30, 15], 4);
    }
  } else {
    // Preserve the dependency-free schematic while no owner raster tile origin is configured.
    const W = 1000;
    const H = 420;
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'map-schematic');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const points = [];
    for (const r of placed) points.push([r.location.longitude, r.location.latitude]);
    for (const layer of overlays.filter((item) => item.visible)) {
      for (const object of layer.objects) {
        for (const point of object.positions) points.push([point.longitude, point.latitude]);
      }
    }
    let minLon = -10, maxLon = 30, minLat = 20, maxLat = 40;
    if (points.length) {
      [minLon, minLat] = points[0];
      [maxLon, maxLat] = points[0];
      for (const [lon, lat] of points) {
        minLon = Math.min(minLon, lon);
        maxLon = Math.max(maxLon, lon);
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
      }
      const padX = Math.max(1, (maxLon - minLon) * 0.15);
      const padY = Math.max(1, (maxLat - minLat) * 0.15);
      minLon -= padX;
      maxLon += padX;
      minLat -= padY;
      maxLat += padY;
    }
    const px = (lon) => ((lon - minLon) / (maxLon - minLon)) * W;
    const py = (lat) => H - ((lat - minLat) / (maxLat - minLat)) * H;
    const add = (name, attrs) => {
      const el = document.createElementNS(svgNS, name);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      svg.append(el);
      return el;
    };
    for (const layer of overlays) {
      if (!layer.visible) continue;
      for (const object of layer.objects) {
        if (object.kind === 'polygon' && object.positions.length >= 2) {
          add('polygon', {
            points: object.positions.map((p) => `${px(p.longitude)},${py(p.latitude)}`).join(' '),
            fill: 'rgba(76,141,255,0.12)', stroke: '#4c8dff', 'stroke-width': '1.5',
          });
        } else if (overlayLabel(object) && object.positions[0]) {
          const tx = add('text', { x: px(object.positions[0].longitude), y: py(object.positions[0].latitude), fill: '#97a3b8', 'font-size': '12' });
          tx.textContent = overlayLabel(object).slice(0, 40);
        }
      }
    }
    placed.forEach((r, i) => {
      add('circle', {
        cx: px(r.location.longitude), cy: py(r.location.latitude), r: '5',
        fill: colour[r.handling.classification] || '#97a3b8', stroke: '#0a0e17', 'stroke-width': '1',
      });
      const label = add('text', { x: px(r.location.longitude) + 8, y: py(r.location.latitude) + 4, fill: '#e6ecf5', 'font-size': '11' });
      label.textContent = `r${i + 1} · ${t(`map.anchor.${r.location.kind}`)}`;
    });
    mapElement.append(svg);
  }

  panel.append(h('p', { class: 'tile-note' }, t('ui.mapNote')));

  if (analyst) {
    const priority = { immediate: 0, priority: 1, routine: 2 };
    const unplaced = reports.filter((r) => r.location.kind === 'unplaced')
      .sort((a, b) => priority[a.handling.criticality] - priority[b.handling.criticality]);
    const queue = h('section', { class: 'panel' }, h('h3', {}, t('map.queue')));
    if (unplaced.length === 0) queue.append(h('p', { class: 'muted' }, t('map.queueEmpty')));
    else queue.append(h('ul', { class: 'plain' }, unplaced.map((r) => h('li', { class: 'row' },
      h('button', { type: 'button', class: 'ghost', onclick: () => {
        currentReportId = r.id;
        state.view = 'reports';
        renderNav();
        renderView();
      } }, r.id),
      h('span', { class: 'badge' }, t(`map.priority.${r.handling.criticality}`)),
    ))));
    main.append(queue);
  }

  const list = h('div', { class: 'panel' }, h('h3', {}, `${t('nav.overlays')} (${overlays.length})`));
  if (overlays.length === 0) list.append(h('p', { class: 'muted' }, t('ui.noOverlays')));
  const ul = h('ul', { class: 'plain' });
  for (const layer of overlays) {
    ul.append(h('li', {},
      h('span', { class: `badge ${layer.visible ? 'pub' : 'pending'}` }, layer.visible ? t('overlay.visible') : t('overlay.hidden')),
      ` ${layer.name} · ${layer.objects.length} ${t('ui.objects')}`,
    ));
  }
  list.append(ul);
  list.append(h('p', { class: 'muted' }, t(symbols.app6_available ? 'symbols.available' : 'symbols.planned')));
  if (can('overlay.edit')) {
    const layerSelect = h('select', { 'aria-label': t('nav.overlays') },
      overlays.length ? overlays.map((layer) => h('option', { value: layer.id }, layer.name))
        : h('option', { value: '' }, t('symbols.newLayer')));
    const choices = [
      ...symbols.presets.map((preset) => ({ label: preset.label, preset_id: preset.id })),
      ...catalogEntries.map((entry) => ({ label: entry.label || entry.sidc, sidc: entry.sidc })),
    ];
    const symbolSelect = h('select', { 'aria-label': t('symbols.add') },
      choices.map((choice, index) => h('option', { value: index },
        choice.preset_id ? choice.label : `APP-6 · ${choice.label}`)));
    const latitude = h('input', { type: 'number', step: 'any', required: true, min: -90, max: 90, placeholder: 'Latitude', 'aria-label': 'Latitude' });
    const longitude = h('input', { type: 'number', step: 'any', required: true, min: -180, max: 180, placeholder: 'Longitude', 'aria-label': 'Longitude' });
    const add = h('button', { type: 'submit' }, t('symbols.add'));
    list.append(h('form', { class: 'row', onsubmit: async (event) => {
      event.preventDefault();
      add.disabled = true;
      try {
        if (!layerSelect.value) {
          const layer = await api('/overlays', { method: 'POST', body: { name: t('symbols.newLayer') } });
          layerSelect.append(h('option', { value: layer.id }, layer.name));
          layerSelect.value = layer.id;
        }
        await api(`/overlays/${layerSelect.value}/objects`, {
          method: 'POST',
          body: { kind: 'symbol', ...choices[symbolSelect.value],
            positions: [{ latitude: latitude.valueAsNumber, longitude: longitude.valueAsNumber }] },
        });
        renderView();
      } catch (error) {
        list.append(problemPanel(error));
      } finally {
        add.disabled = false;
      }
    } }, layerSelect, symbolSelect, latitude, longitude, add));
  }
  main.append(list);
}

async function viewProducts(main) {
  const products = await api('/products');
  const panel = h('div', { class: 'panel' }, h('h2', {}, t('nav.products')));
  if (can('product.generate')) {
    const type = h('select', {},
      ...[ 'daily_sitrep', 'weekly_trends', 'selected_area_assessment', 'early_warning_bulletin', 'intelligence_gaps_register' ]
        .map((x) => h('option', { value: x }, x)));
    const area = h('select', { 'aria-label': t('product.area') },
      h('option', { value: '' }, t('product.noArea')));
    const boundaries = [];
    if (can('overlay.read')) {
      const layers = await api('/overlays');
      for (const layer of layers) {
        for (const polygon of layer.objects.filter((object) => object.kind === 'polygon')) {
          area.append(h('option', { value: boundaries.length }, `${layer.name} · ${polygon.id}`));
          boundaries.push({ layer_id: layer.id, object_id: polygon.id });
        }
      }
    }
    const gen = h('button', { onclick: async () => {
      try {
        const scope = {
          period_start: '2026-11-01T00:00:00Z', period_end: '2026-11-30T23:59:59Z', layer: 'training-libya',
          area_overlay: boundaries[area.value],
        };
        await api('/products', { method: 'POST', body: { type: type.value, scope } });
        renderView();
      } catch (err) { main.append(problemPanel(err)); }
    } }, t('ui.generate'));
    panel.append(h('div', { class: 'row' }, type, boundaries.length ? area : null, gen));
  }
  const table = h('table', {}, h('thead', {}, h('tr', {},
    h('th', {}, 'id'), h('th', {}, 'type'), h('th', {}, t('ui.status')), h('th', {}, t('ui.approved')), h('th', {}, t('ui.actions')),
  )));
  const tbody = h('tbody', {});
  if (products.length === 0) tbody.append(h('tr', {}, h('td', { colspan: '5', class: 'muted' }, t('ui.noProducts'))));
  for (const p of products) {
    const actions = [];
    if (can('product.review')) actions.push(h('button', { class: 'ghost', onclick: async (e) => {
      e.stopPropagation();
      try { await api(`/products/${p.id}/review`, { method: 'PUT', body: { note: 'Reviewed from dashboard' } }); renderView(); }
      catch (err) { main.append(problemPanel(err)); }
    } }, t('ui.review')));
    if (can('product.approve') && !p.approved) actions.push(h('button', { onclick: async (e) => {
      e.stopPropagation();
      try { await api(`/products/${p.id}/approve`, { method: 'POST', body: { version: p.version, note: 'Approved from dashboard' } }); renderView(); }
      catch (err) { main.append(problemPanel(err)); }
    } }, t('ui.approve')));
    tbody.append(h('tr', {},
      h('td', {}, p.id), h('td', {}, p.type),
      h('td', {}, h('span', { class: `badge ${p.approved ? 'pub' : 'pending'}` }, p.status)),
      h('td', {}, p.approved ? '✓' : '—'),
      h('td', {}, h('div', { class: 'row' }, actions)),
    ));
  }
  table.append(tbody);
  panel.append(table);
  main.append(panel);
}

async function viewRfis(main) {
  const rfis = await api('/rfis');
  const panel = h('div', { class: 'panel' }, h('h2', {}, t('nav.rfis')));
  const ul = h('ul', { class: 'plain' });
  const renderRfis = () => {
    clear(ul);
    if (rfis.length === 0) ul.append(h('li', { class: 'muted' }, t('ui.noRfis')));
    for (const r of rfis) {
      ul.append(h('li', {},
        h('span', { class: `badge ${r.answer && r.answer.approved ? 'pub' : 'pending'}` }, r.answer ? (r.answer.approved ? 'approved' : 'answered') : r.status),
        ` ${r.question}`,
        r.coordinates
          ? h('span', { class: 'muted' }, ` · ${t('rfi.form.coordinates')}: ${r.coordinates.latitude}, ${r.coordinates.longitude}`)
          : null,
      ));
    }
  };

  if (can('rfi.create')) {
    const question = h('textarea', { id: 'rfi-question', rows: '3', required: true });
    const latitude = h('input', {
      id: 'rfi-latitude', type: 'number', step: 'any', min: '-90', max: '90',
      placeholder: 'e.g. 30.7555',
      'aria-describedby': 'rfi-coordinate-hint',
    });
    const longitude = h('input', {
      id: 'rfi-longitude', type: 'number', step: 'any', min: '-180', max: '180',
      placeholder: 'e.g. 20.2263',
      'aria-describedby': 'rfi-coordinate-hint',
    });
    const priority = h('select', { id: 'rfi-priority' },
      h('option', { value: 'routine' }, t('rfi.priority.routine')),
      h('option', { value: 'priority' }, t('rfi.priority.priority')),
      h('option', { value: 'urgent' }, t('rfi.priority.urgent')),
    );
    const submit = h('button', { type: 'submit' }, t('rfi.form.raise'));
    const feedback = h('div', { 'aria-live': 'polite' });
    panel.append(h('form', {
      class: 'rfi-form',
      onsubmit: async (event) => {
        event.preventDefault();
        const hasLatitude = latitude.value !== '';
        const hasLongitude = longitude.value !== '';
        if (hasLatitude !== hasLongitude) {
          feedback.className = 'error';
          feedback.textContent = t('rfi.form.coordinatePairRequired');
          (hasLatitude ? longitude : latitude).focus();
          return;
        }
        submit.disabled = true;
        clear(feedback);
        try {
          const body = { question: question.value.trim(), priority: priority.value };
          if (hasLatitude && hasLongitude) {
            body.coordinates = { latitude: Number(latitude.value), longitude: Number(longitude.value) };
          }
          const created = await api('/rfis', {
            method: 'POST',
            body,
          });
          rfis.unshift(created);
          renderRfis();
          question.value = '';
          latitude.value = '';
          longitude.value = '';
          feedback.className = 'ok';
          feedback.textContent = t('rfi.form.created');
        } catch (err) {
          feedback.className = '';
          feedback.append(problemPanel(err));
        } finally {
          submit.disabled = false;
        }
      },
    },
    h('div', { class: 'rfi-form-fields' },
      h('div', {}, h('label', { for: 'rfi-question' }, t('rfi.form.question')), question),
      h('div', {}, h('label', { for: 'rfi-priority' }, t('rfi.form.priority')), priority),
      h('div', { class: 'rfi-coordinate-fields' },
        h('div', {}, h('label', { for: 'rfi-latitude' }, t('rfi.form.latitude')), latitude),
        h('div', {}, h('label', { for: 'rfi-longitude' }, t('rfi.form.longitude')), longitude),
      ),
    ),
    h('p', { id: 'rfi-coordinate-hint', class: 'muted rfi-form-hint' }, t('rfi.form.coordinatesHint')),
    submit,
    feedback,
    ));
  }

  renderRfis();
  panel.append(ul);
  main.append(panel);
}

async function viewDashboards(main) {
  const reportPage = await api('/reports?layer=training-libya&limit=50');
  const reports = reportPage.items || [];
  const total = reports.length;
  const located = reports.filter((report) => report.location
    && Number.isFinite(report.location.latitude)
    && Number.isFinite(report.location.longitude)).length;
  const locationCoverage = total ? Math.round((located / total) * 100) : 0;
  const strongGrades = reports.filter((report) => ['A', 'B', 'C'].includes(report.handling.reliability)).length;
  const qualityShare = total ? Math.round((strongGrades / total) * 100) : 0;
  const priorityCount = reports.filter((report) => ['priority', 'immediate'].includes(report.handling.criticality)).length;
  const publishedCount = reports.filter((report) => report.status === 'published').length;
  const trainingChip = h('span', { class: 'badge dashboard-training' }, t('dashboard.training'));
  const heading = h('div', { class: 'dashboard-heading' },
    h('div', {},
      h('p', { class: 'dashboard-eyebrow' }, t('dashboard.subtitle')),
      h('h2', {}, t('dashboard.title')),
      h('p', { class: 'muted' }, t('dashboard.sampleNotice')),
    ),
    trainingChip,
  );
  const overview = h('section', { class: 'dashboard-kpis', 'aria-label': t('dashboard.overview') },
    stat(t('dashboard.reportsInScope'), total),
    stat(t('dashboard.locatedReports'), `${located} / ${total}`),
    stat(t('dashboard.priorityQueue'), priorityCount),
    stat(t('dashboard.publishedReports'), publishedCount),
  );
  overview.children[0].classList.add('dashboard-kpi', 'kpi-cyan');
  overview.children[1].classList.add('dashboard-kpi', 'kpi-blue');
  overview.children[2].classList.add('dashboard-kpi', 'kpi-amber');
  overview.children[3].classList.add('dashboard-kpi', 'kpi-violet');

  const reliabilityRows = ['A', 'B', 'C', 'D', 'E', 'F'].map((key) => ({
    key,
    count: reports.filter((report) => report.handling.reliability === key).length,
  }));
  const maxReliability = Math.max(1, ...reliabilityRows.map((row) => row.count));
  const reliabilityChart = h('div', { class: 'grade-chart', role: 'img', 'aria-label': t('dashboard.reliabilityChart') },
    reliabilityRows.map((row) => h('div', { class: 'grade-row' },
      h('span', { class: 'grade-label' }, row.key),
      h('div', { class: 'grade-track' },
        h('span', { class: `grade-fill grade-${row.key.toLowerCase()}`, style: `width:${Math.round((row.count / maxReliability) * 100)}%` }),
      ),
      h('span', { class: 'grade-count' }, row.count),
    )),
  );
  const gauge = (label, value, detail, tone) => h('div', { class: `gauge-card ${tone}` },
    h('div', { class: 'gauge-ring', style: `--gauge-value:${value}` },
      h('div', { class: 'gauge-center' },
        h('strong', {}, `${value}%`),
        h('span', {}, t('dashboard.ofRecords')),
      ),
    ),
    h('div', { class: 'gauge-copy' },
      h('strong', {}, label),
      h('span', { class: 'muted' }, detail),
    ),
  );
  const analytics = h('section', { class: 'dashboard-analytics' },
    h('article', { class: 'panel dashboard-panel activity-panel' },
      h('div', { class: 'dashboard-panel-heading' },
        h('div', {}, h('h3', {}, t('dashboard.activity')), h('p', { class: 'muted' }, t('dashboard.activityRange'))),
        h('span', { class: 'badge' }, `${reports.length} ${t('dashboard.reportsLoaded')}`),
      ),
      activityChart(reports),
    ),
    h('article', { class: 'panel dashboard-panel quality-panel' },
      h('div', { class: 'dashboard-panel-heading' },
        h('div', {}, h('h3', {}, t('dashboard.sourceReliability')), h('p', { class: 'muted' }, t('ui.notProbabilities'))),
      ),
      reliabilityChart,
      h('div', { class: 'gauge-grid' },
        gauge(t('dashboard.strongGrades'), qualityShare, t('dashboard.strongGradesNote'), 'gauge-teal'),
        gauge(t('dashboard.locationCoverage'), locationCoverage, t('dashboard.locationCoverageNote'), 'gauge-blue'),
      ),
    ),
  );
  const classificationCounts = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'].map((key) => ({
    key,
    count: reports.filter((report) => report.handling.classification === key).length,
  }));
  const classificationTotal = Math.max(1, reports.length);
  const classificationPanel = h('article', { class: 'panel dashboard-panel classification-panel' },
    h('div', { class: 'dashboard-panel-heading' },
      h('div', {}, h('h3', {}, t('dashboard.classificationMix')), h('p', { class: 'muted' }, t('dashboard.latestRecords'))),
    ),
    h('div', { class: 'classification-stack', role: 'img', 'aria-label': t('dashboard.classificationChart') },
      classificationCounts.map((row) => row.count
        ? h('span', { class: `classification-segment classification-${row.key.toLowerCase()}`, style: `width:${(row.count / classificationTotal) * 100}%` })
        : null),
    ),
    h('div', { class: 'classification-legend' }, classificationCounts.map((row) =>
      h('span', {}, h('i', { class: `legend-dot classification-${row.key.toLowerCase()}` }), row.key, h('strong', {}, row.count)),
    )),
  );
  const recent = h('article', { class: 'panel dashboard-panel recent-panel' },
    h('div', { class: 'dashboard-panel-heading' },
      h('div', {}, h('h3', {}, t('dashboard.recentReports')), h('p', { class: 'muted' }, t('dashboard.latestRecords'))),
      h('button', { class: 'ghost', onclick: () => { state.view = 'reports'; currentReportId = null; renderNav(); renderView(); } }, t('dashboard.viewReports')),
    ),
    recentReportsTable(reports.slice(0, 5)),
  );

  main.append(
    heading,
    overview,
    analytics,
    h('section', { class: 'dashboard-bottom' }, classificationPanel, recent),
  );
}

function activityChart(reports) {
  const now = Date.now();
  const start = now - 30 * 24 * 60 * 60 * 1000;
  const buckets = Array.from({ length: 5 }, (_, index) => ({
    start: start + index * ((now - start) / 5),
    count: 0,
  }));
  for (const report of reports) {
    const time = Date.parse(report.provenance.event_time || report.created_at);
    if (!Number.isFinite(time) || time < start || time > now) continue;
    const index = Math.min(buckets.length - 1, Math.floor(((time - start) / (now - start)) * buckets.length));
    buckets[index].count += 1;
  }
  const max = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const formatter = new Intl.DateTimeFormat(state.locale, { month: 'short', day: 'numeric' });
  return h('div', { class: 'activity-bars', role: 'img', 'aria-label': t('dashboard.activityChart') },
    buckets.map((bucket) => {
      const end = bucket.start + ((now - start) / buckets.length);
      return h('div', { class: 'activity-bar' },
        h('div', { class: 'activity-bar-value' }, bucket.count),
        h('div', { class: 'activity-bar-track' },
          h('span', { style: `height:${bucket.count ? Math.max(8, (bucket.count / max) * 100) : 0}%` }),
        ),
        h('span', { class: 'activity-bar-label' }, formatter.format(new Date(bucket.start)), '–', formatter.format(new Date(end))),
      );
    }),
  );
}

function recentReportsTable(reports) {
  const table = h('table', { class: 'dashboard-table' },
    h('thead', {}, h('tr', {},
      h('th', {}, t('ui.id')),
      h('th', {}, t('ui.criticality')),
      h('th', {}, t('ui.status')),
      h('th', {}, t('report.classification')),
      h('th', {}, t('report.location')),
    )),
  );
  const body = h('tbody', {});
  if (!reports.length) {
    body.append(h('tr', {}, h('td', { colspan: '5', class: 'muted' }, t('dashboard.noReports'))));
  }
  for (const report of reports) {
    const place = report.location?.place_name || (report.location?.kind === 'exact'
      ? `${report.location.latitude.toFixed(2)}, ${report.location.longitude.toFixed(2)}`
      : t('ui.unplaced'));
    body.append(h('tr', { onclick: () => { state.view = 'reports'; currentReportId = report.id; renderNav(); renderView(); } },
      h('td', { class: 'dashboard-report-id' }, report.id),
      h('td', {}, h('span', { class: `badge criticality-${report.handling.criticality}` }, t(`dashboard.${report.handling.criticality}`))),
      h('td', {}, h('span', { class: `badge ${report.status === 'published' ? 'pub' : 'pending'}` }, report.status.replace('_', ' '))),
      h('td', {}, report.handling.classification),
      h('td', { class: 'dashboard-place' }, place),
    ));
  }
  table.append(body);
  return table;
}

async function viewSettings(main) {
  const panel = h('div', { class: 'panel' }, h('h2', {}, t('nav.settings')));
  let settings;
  try {
    settings = await api('/settings/display');
  } catch (err) {
    main.append(problemPanel(err));
    return;
  }
  panel.append(h('p', { class: 'muted' }, `${t('ui.category')}: display`));
  for (const [k, v] of Object.entries(settings.values)) {
    panel.append(h('div', { class: 'stat' }, h('div', { class: 'k' }, k), h('div', {}, String(v))));
  }
  if (can('settings.write')) {
    const align = h('select', {}, h('option', { value: 'left' }, 'left'), h('option', { value: 'right' }, 'right'));
    align.value = settings.values.alignment || 'right';
    const save = h('button', { onclick: async () => {
      try {
        const next = await api('/settings/display', { method: 'PUT', body: { values: { alignment: align.value } } });
        state.alignment = next.values.alignment || align.value;
        localStorage.setItem('sitmap.alignment', state.alignment);
        document.body.classList.toggle('align-right', state.alignment === 'right');
        renderShell();
        renderView();
      } catch (err) { main.append(problemPanel(err)); }
    } }, t('ui.save'));
    panel.append(h('div', { class: 'row' }, labelled('alignment', align), save));
  }
  main.append(panel);
}

async function viewServer(main) {
  const [caps, resources] = await Promise.all([api('/server/capabilities'), api('/presentation/resources')]);
  const panel = h('div', { class: 'panel' },
    h('h2', {}, t('ui.server')),
    h('p', { class: 'muted' }, `API ${caps.server.api_version} · ${caps.server.node_version} · up ${caps.server.uptime_seconds}s`),
  );
  const table = h('table', {}, h('thead', {}, h('tr', {},
    h('th', {}, t('ui.capability')), h('th', {}, t('ui.state')), h('th', {}, t('ui.detail')),
  )));
  const tb = h('tbody', {});
  const cls = (s) => (s === 'configured' ? 'pub' : s === 'in_memory' ? 'pending' : '');
  for (const c of caps.capabilities) {
    tb.append(h('tr', { style: 'cursor:default' },
      h('td', {}, c.key),
      h('td', {}, h('span', { class: `badge ${cls(c.state)}` }, c.state)),
      h('td', { class: 'muted' }, c.detail),
    ));
  }
  table.append(tb);
  panel.append(table);
  panel.append(h('h3', {}, t('ui.locales')), h('div', { class: 'row' }, resources.locales.map((l) => h('span', { class: 'badge' }, l))));
  main.append(panel);
}

async function viewUsers(main) {
  const [principals, roles] = await Promise.all([api('/access/principals'), api('/access/roles')]);
  const panel = h('div', { class: 'panel' },
    h('h2', {}, 'User management'),
    h('p', { class: 'muted' }, 'New registrations receive read-only viewer access. Manage account status and roles here.'),
  );
  const table = h('table', {}, h('thead', {}, h('tr', {},
    h('th', {}, 'Username / ID'), h('th', {}, 'Display name'), h('th', {}, 'Roles'),
    h('th', {}, 'Clearance'), h('th', {}, 'Status'), h('th', {}, 'Actions'),
  )));
  const body = h('tbody', {});
  for (const principal of principals) {
    const roleSelect = h('select', { multiple: true, size: Math.min(roles.length, 5), 'aria-label': `Roles for ${principal.id}` },
      roles.map((role) => h('option', { value: role.name, selected: principal.roles.includes(role.name) }, role.name)),
    );
    const clearanceSelect = h('select', { 'aria-label': `Clearance for ${principal.id}` },
      ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'].map((clearance) =>
        h('option', { value: clearance, selected: principal.clearance === clearance }, clearance)),
    );
    const save = h('button', { type: 'button', onclick: async () => {
      try {
        const selectedRoles = [...roleSelect.selectedOptions].map((option) => option.value);
        const permissions = [...new Set(selectedRoles.flatMap((name) =>
          (roles.find((role) => role.name === name) || { permissions: [] }).permissions))];
        await api(`/access/principals/${principal.id}`, {
          method: 'PUT',
          body: { roles: selectedRoles, permissions, clearance: clearanceSelect.value },
        });
        await renderView();
      } catch (err) {
        panel.append(problemPanel(err));
      }
    } }, 'Save roles');
    const statusButton = h('button', {
      type: 'button',
      class: 'ghost',
      disabled: principal.id === state.session.user.id,
      onclick: async () => {
        try {
          await api(`/access/principals/${principal.id}`, { method: 'PUT', body: { active: !principal.active } });
          await renderView();
        } catch (err) {
          panel.append(problemPanel(err));
        }
      },
    }, principal.active ? 'Deactivate' : 'Activate');
    body.append(h('tr', { style: 'cursor:default' },
      h('td', {}, principal.id),
      h('td', {}, principal.display_name),
      h('td', {}, roleSelect, save),
      h('td', {}, clearanceSelect),
      h('td', {}, principal.active ? 'Active' : 'Inactive'),
      h('td', {}, statusButton),
    ));
  }
  table.append(body);
  panel.append(table);
  main.append(panel);
}

function stat(k, v) {
  return h('div', { class: 'stat' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, String(v)));
}
function labelled(text, control) {
  return h('div', { style: 'min-width:140px' }, h('label', {}, text), control);
}

// ---------------------------------------------------------------------------
// Auth + boot
// ---------------------------------------------------------------------------

function showApp() {
  renderShell();
  renderView();
}

function showLogin() {
  window.location.replace('/login');
}

async function signIn(username, password) {
  const session = await api('/auth/session', { method: 'POST', body: { username, password } });
  state.token = session.token;
  state.session = session;
  sessionStorage.setItem('sitmap.token', session.token);
  return session;
}

async function signOut() {
  const revocation = api('/auth/session', { method: 'DELETE', signal: AbortSignal.timeout(3000) });
  ++viewVersion;
  activeMap?.remove();
  activeMap = null;
  currentReportId = null;
  state.mapView = 'main';
  state.token = null;
  state.session = null;
  sessionStorage.removeItem('sitmap.token');
  await revocation.catch(() => {});
  showLogin();
}

function wireShell() {
  document.getElementById('locale').addEventListener('change', async (e) => {
    state.locale = e.target.value;
    localStorage.setItem('sitmap.locale', state.locale);
    await loadCatalog();
    renderShell();
    renderView();
  });
  document.getElementById('alignment').addEventListener('change', (e) => {
    state.alignment = e.target.value;
    localStorage.setItem('sitmap.alignment', state.alignment);
    document.body.classList.toggle('align-right', state.alignment === 'right');
    document.body.classList.toggle('align-left', state.alignment === 'left');
  });
  document.getElementById('signout').addEventListener('click', signOut);
}

async function boot() {
  wireShell();
  try {
    await loadCatalog();
  } catch {
    // The catalog needs a session; until then fall back to the login form.
  }
  if (state.token) {
    try {
      const me = await api('/auth/session/me');
      state.session = { ...me, token: state.token };
      await loadCatalog(); // now authenticated, so the catalog resolves
      showApp();
      return;
    } catch {
      state.token = null;
      sessionStorage.removeItem('sitmap.token');
    }
  }
  showLogin();
}

boot();
