// Chungus Delights. One page, two views: the home list (no hash) and a recipe (#recipe-id).
// Data comes from book.json, which tools/build.py bundles from recipes/*.json.
(() => {
  const $ = (s) => document.querySelector(s);
  const app = $('#app'), q = $('#q'), brand = $('#brand'), foot = $('#foot');

  // Everything from book.json is treated as text and escaped before it joins HTML.
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  const MEALS = ['breakfast', 'lunch', 'dinner', 'side', 'snack', 'dessert', 'baking', 'drink', 'sauce'];
  const KINDS = { family: 'Family', personal: 'Personal', video: 'Video', web: 'Web', book: 'Cookbook' };
  const QUICK = 45; // minutes, for the "quick" filter

  // Per-device conveniences only. The site works without storage.
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };

  let site = {}, book = [];
  let units = store.get('rb-units', 'm');
  const favs = new Set(store.get('rb-favs', []));
  // Ingredient swaps: { recipeId: { "group-item": { to, amt, out } } }. Kept in this browser only,
  // so they never change the recipe for anyone else.
  const subs = store.get('rb-subs', {});
  let editing = '';       // ingredient key whose swap editor is open, on the current recipe
  const filt = { q: '', meal: '', kind: '', fav: false, quick: false, sort: 'new' };
  const state = {};       // per-recipe: servings, ticked ingredients, done steps
  const timers = {};      // key -> { end, done }
  let homeY = 0, lastRandom = '', wake = null, audio = null;

  // ---------- formatting ----------
  const FR = [[0, ''], [.125, '⅛'], [.25, '¼'], [1 / 3, '⅓'], [.5, '½'], [2 / 3, '⅔'], [.75, '¾'], [1, '']];
  const frac = (x) => {
    let w = Math.floor(x + 1e-9), r = x - w, best = FR[0], d = 9;
    for (const f of FR) { const e = Math.abs(r - f[0]); if (e < d) { d = e; best = f; } }
    if (best[0] === 1) { w++; best = FR[0]; }
    return w ? (best[1] ? w + best[1] : String(w)) : (best[1] || '0');
  };
  const trim = (x) => String(+x.toFixed(x < 10 ? 2 : 1));
  const rnd = (x) => (x < 20 ? Math.round(x) : x < 200 ? Math.round(x / 5) * 5 : Math.round(x / 10) * 10);
  const MEASURES = ['g', 'kg', 'ml', 'L', 'oz', 'lb', 'qt', 'cup', 'tbsp', 'tsp'];

  // Scale an amount [quantity, unit] by k and print it in sensible kitchen terms.
  function amt(a, k) {
    if (!a) return '';
    let [x, u] = a;
    x *= k;
    if (u === 'cup' && x < .25) { x *= 16; u = 'tbsp'; }
    if (u === 'tbsp' && x < 1) { x *= 3; u = 'tsp'; }
    if (u === 'tsp' && x >= 6) { x /= 3; u = 'tbsp'; }
    if (u === 'g' && x >= 1000) return trim(x / 1000) + ' kg';
    if (u === 'ml' && x >= 1000) return trim(x / 1000) + ' L';
    if (u === 'L' && x < 1) return rnd(x * 1000) + ' ml';
    if (u === 'lb' && x < 1) { x *= 16; u = 'oz'; }
    if (u === 'g' || u === 'ml') return rnd(x) + ' ' + u;
    if (u === 'oz') return Math.round(x * 2) / 2 + ' oz';
    if (u === 'lb' || u === 'kg' || u === 'L' || u === 'qt') return trim(x) + ' ' + u;
    if (u === 'cup') return frac(x) + (x > 1 ? ' cups' : ' cup');
    if (MEASURES.includes(u)) return frac(x) + ' ' + u;
    const n = Math.max(.5, Math.round(x * 2) / 2);      // countable things: cloves, eggs
    return frac(n) + (u ? ' ' + u + (n > 1 ? 's' : '') : '');
  }

  const mins = (m) => {
    if (m == null) return '';
    if (m < 60) return m + ' min';
    if (m < 1440) { const h = Math.floor(m / 60), r = m % 60; return h + ' h' + (r ? ' ' + r + ' min' : ''); }
    const d = Math.floor(m / 1440), h = Math.round((m % 1440) / 60);
    return d + (d > 1 ? ' days' : ' day') + (h ? ' ' + h + ' h' : '');
  };
  const clock = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  const day = (s) => {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };
  const bigTime = (t) => { const m = String(t).match(/^(\S+)\s+(.+)$/); return m ? esc(m[1]) + '<small>' + esc(m[2]) + '</small>' : esc(t); };
  const heart = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/></svg>';

  // ---------- data helpers ----------
  const hay = (r) => [r.title, r.short, r.kind, (r.meal || []).join(' '), (r.tags || []).join(' '), r.source && r.source.name,
    ...(r.groups || []).flatMap((g) => g.items.map((i) => i.item))].join(' ').toLowerCase();
  const kindLine = (r) => (KINDS[r.kind] || 'Recipe') + (r.source && r.source.name ? ' · ' + r.source.name : '');
  const st = (id) => state[id] || (state[id] = { serves: null, got: new Set(), done: new Set() });
  const hashId = () => { try { return decodeURIComponent(location.hash.slice(1)); } catch (e) { return ''; } };
  const current = () => book.find((r) => r.id === hashId());
  const mealsPresent = () => MEALS.filter((m) => book.some((r) => (r.meal || []).includes(m)));
  const saveFavs = () => store.set('rb-favs', [...favs]);
  const subsFor = (id) => (subs[id] && typeof subs[id] === 'object' ? subs[id] : {});
  // A swap only applies while the ingredient at that spot is still the one it was made for,
  // so editing a recipe later can't attach an old swap to a different ingredient.
  const subOf = (id, key, item) => { const x = subsFor(id)[key]; return x && x.of === item && (x.out || x.to) ? x : null; };
  function setSub(id, key, val) {
    const all = Object.assign({}, subsFor(id));
    if (val) all[key] = val; else delete all[key];
    if (Object.keys(all).length) subs[id] = all; else delete subs[id];
    store.set('rb-subs', subs);
  }
  // The amount and name an ingredient shows, after any swap. Returns null when it is left out.
  function shown(r, i, key, k) {
    const base = amt(units === 'us' && i.us ? i.us : i.m, i.fixed ? 1 : k), sub = subOf(r.id, key, i.item);
    if (!sub) return { text: base, item: i.item, note: i.note };
    if (sub.out) return null;
    return { text: sub.amt || base, item: sub.to, was: i.item };
  }
  // A recipe's own accent colour, only if it is a plain hex value.
  const accent = (r) => (/^#[0-9a-f]{6}$/i.test(r.accent || '') ? r.accent : '');

  function matches() {
    const term = filt.q.trim().toLowerCase();
    const out = book.filter((r) =>
      (!term || term.split(/\s+/).every((w) => hay(r).includes(w))) &&
      (!filt.meal || (r.meal || []).includes(filt.meal)) &&
      (!filt.kind || r.kind === filt.kind) &&
      (!filt.fav || favs.has(r.id)) &&
      (!filt.quick || (r.time && r.time.total <= QUICK)));
    const by = {
      new: (a, b) => String(b.added).localeCompare(String(a.added)) || a.title.localeCompare(b.title),
      az: (a, b) => a.title.localeCompare(b.title),
      quick: (a, b) => ((a.time && a.time.total) ?? 1e9) - ((b.time && b.time.total) ?? 1e9),
    };
    return out.sort(by[filt.sort] || by.new);
  }

  function random(meal) {
    let pool = book.filter((r) => !meal || (r.meal || []).includes(meal));
    const cur = current();
    if (pool.length > 1) pool = pool.filter((r) => r.id !== lastRandom && (!cur || r.id !== cur.id));
    if (!pool.length) return;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    lastRandom = pick.id;
    location.hash = pick.id;
  }

  // ---------- home ----------
  function drawHome() {
    document.title = site.title;
    app.style.removeProperty('--accent');
    const meals = mealsPresent();
    app.innerHTML = `
    <section class="band hero"><div class="wrap hero-g">
      <div><h1>What should I make?</h1>${site.tagline ? `<p>${esc(site.tagline)}</p>` : ''}</div>
      <div class="spin-b">
        <button type="button" class="btn go" data-rand="">Surprise me</button>
        ${meals.map((m) => `<button type="button" class="btn ghost" data-rand="${m}">${cap(m)}</button>`).join('')}
      </div>
    </div></section>
    <section class="band"><div class="wrap">
      <div class="filters" id="filters"></div>
      <p class="count" id="count" aria-live="polite"></p>
      <div class="cards" id="list"></div>
    </div></section>`;
    drawFilters();
    drawList();
  }

  function drawFilters() {
    const el = $('#filters');
    if (!el) return;
    const n = (fn) => book.filter(fn).length;
    const chip = (attr, val, label, on, count) =>
      `<button type="button" class="chip" data-${attr}="${val}" aria-pressed="${on}">${esc(label)}${count != null ? ` <small>${count}</small>` : ''}</button>`;
    const kinds = Object.keys(KINDS).filter((k) => book.some((r) => r.kind === k));
    const hasQuick = book.some((r) => r.time && r.time.total <= QUICK);
    const kept = [...el.querySelectorAll('.frow')].map((row) => row.scrollLeft);
    el.innerHTML =
      '<div class="frow">' +
      chip('meal', '', 'All', !filt.meal, book.length) +
      mealsPresent().map((m) => chip('meal', m, cap(m), filt.meal === m, n((r) => (r.meal || []).includes(m)))).join('') +
      '</div><div class="frow">' +
      (kinds.length > 1 ? kinds.map((k) => chip('kind', k, KINDS[k], filt.kind === k, n((r) => r.kind === k))).join('') : '') +
      (hasQuick ? chip('quick', '1', `Under ${QUICK} min`, filt.quick) : '') +
      chip('fav', '1', 'Favorites', filt.fav, favs.size) +
      `<label class="sr" for="sort">Sort</label><select id="sort">
        <option value="new"${filt.sort === 'new' ? ' selected' : ''}>Newest first</option>
        <option value="az"${filt.sort === 'az' ? ' selected' : ''}>A to Z</option>
        <option value="quick"${filt.sort === 'quick' ? ' selected' : ''}>Quickest first</option>
      </select></div>`;
    el.querySelectorAll('.frow').forEach((row, i) => { row.scrollLeft = kept[i] || 0; });
  }

  function card(r) {
    const t = r.time || {};
    return `<article class="card"${accent(r) ? ` style="--accent:${accent(r)}"` : ''}>
      ${r.image ? `<img src="${esc(r.image)}" alt="" loading="lazy">` : ''}
      <button type="button" class="fav" data-fav="${esc(r.id)}" aria-pressed="${favs.has(r.id)}" aria-label="Favorite ${esc(r.title)}">${heart}</button>
      <div class="card-b">
        <div class="kind">${esc(kindLine(r))}</div>
        <h2><a href="#${esc(encodeURIComponent(r.id))}">${esc(r.title)}</a></h2>
        <p>${esc(r.short)}</p>
        <div class="meta">
          ${(r.meal || []).length ? `<span>${esc(r.meal.map(cap).join(', '))}</span>` : ''}
          ${t.active != null ? `<span class="nw">${esc(mins(t.active))} hands-on</span>` : ''}
          ${t.total != null && t.total !== t.active ? `<span class="nw">${esc(mins(t.total))} total</span>` : ''}
        </div>
      </div>
    </article>`;
  }

  function drawList() {
    const list = $('#list'), count = $('#count');
    if (!list) return;
    const found = matches();
    const filtered = filt.q.trim() || filt.meal || filt.kind || filt.fav || filt.quick;
    count.textContent = !book.length ? '' : filtered
      ? `${found.length} of ${book.length} ${book.length === 1 ? 'recipe' : 'recipes'}`
      : `${book.length} ${book.length === 1 ? 'recipe' : 'recipes'}`;
    if (!book.length) list.innerHTML = '<div class="empty">The book is empty. The first recipe will show up here.</div>';
    else if (!found.length) list.innerHTML = `<div class="empty">${filt.fav && !favs.size ? 'No favorites yet. Tap the heart on a recipe to keep it here.' : 'Nothing matches that.'}<br><button type="button" class="btn line" data-clear="1">Clear filters</button></div>`;
    else list.innerHTML = found.map(card).join('');
  }

  // ---------- recipe ----------
  function sourceLine(r) {
    const s = r.source || {};
    const url = s.url || (s.video ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(s.video) : '');
    const label = s.title ? `${s.name ? s.name + ': ' : ''}“${s.title}”` : s.name;
    const bits = [];
    if (label) bits.push('From ' + (url ? `<a href="${esc(url)}" rel="noopener">${esc(label)}</a>` : esc(label)));
    if (s.published) bits.push(`<span class="nw">${esc(day(s.published))}</span>`);
    if (r.added) bits.push(`<span class="nw">added ${esc(day(r.added))}</span>`);
    return bits.join(' · ');
  }

  function drawRecipe(r) {
    document.title = `${r.title} · ${site.title}`;
    accent(r) ? app.style.setProperty('--accent', accent(r)) : app.style.removeProperty('--accent');
    const s = st(r.id), base = r.serves || 4, serves = s.serves || base, k = serves / base;
    const video = r.source && r.source.video ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(r.source.video) : '';
    const sizes = [...new Set([base / 2, base, base * 1.5, base * 2].map(Math.round))].filter((n) => n > 0);
    const t = r.time || {};
    const facts = [['Serves', String(serves)], ...(r.facts || (t.total == null ? [] : t.active == null || t.active === t.total ? [['Time', mins(t.total)]] : [['Hands-on', mins(t.active)], ['Total', mins(t.total)]]))];
    const meal = (r.meal || [])[0];
    const swapCount = (r.groups || []).reduce((c, g, gi) => c + g.items.filter((i, ii) => subOf(r.id, gi + '-' + ii, i.item)).length, 0);
    let n = 0;

    app.innerHTML = `
    <section class="band head"><div class="wrap">
      <a class="back" href="#">All recipes</a>
      <div class="hg"><div>
        <h1>${esc(r.title)}</h1>
        <p class="sum">${esc(r.short)}</p>
        ${r.story ? `<p class="story">${esc(r.story)}</p>` : ''}
        <p class="src">${sourceLine(r)}</p>
        <div class="tags">${[...(r.meal || []), ...(r.tags || [])].map((x) => `<a href="#" data-tag="${esc(x)}">${esc(x)}</a>`).join('')}</div>
        <div class="acts">
          <button type="button" class="btn line" data-fav="${esc(r.id)}" aria-pressed="${favs.has(r.id)}">${favs.has(r.id) ? 'Favorited' : 'Favorite'}</button>
          <button type="button" class="btn line" data-copy="link">Copy link</button>
          <button type="button" class="btn line" data-print="1">Print</button>
          ${'wakeLock' in navigator ? `<button type="button" class="btn line" data-wake="1" aria-pressed="${!!wake}">Keep screen on</button>` : ''}
        </div>
      </div>
      <dl class="facts">${facts.map((f) => `<div><dt>${esc(f[0])}</dt><dd>${String(f[1]).split(' / ').map((x) => `<span class="nw">${esc(x)}</span>`).join(' / ')}</dd></div>`).join('')}</dl>
      </div>
      ${r.image ? `<img class="photo" src="${esc(r.image)}" alt="">` : ''}
    </div></section>
    ${r.plan ? `<section class="band plan" aria-label="Plan"><div class="wrap days">${r.plan.map((d) => `<div><h2>${esc(d.day)}</h2><ol>${d.items.map((i) => `<li><b class="big">${bigTime(i[0])}</b><span>${esc(i[1])}</span></li>`).join('')}</ol></div>`).join('')}</div></section>` : ''}
    <section class="band"><div class="wrap cols">
      <aside class="ing" aria-label="Ingredients">
        <div class="ctl">
          <div><span class="lab" id="l-s">Serves</span><div class="seg" role="group" aria-labelledby="l-s">${sizes.map((v) => `<button type="button" data-serve="${v}" aria-pressed="${v === serves}">${v}</button>`).join('')}</div></div>
          <div><span class="lab" id="l-u">Units</span><div class="seg" role="group" aria-labelledby="l-u"><button type="button" data-units="m" aria-pressed="${units === 'm'}">Metric</button><button type="button" data-units="us" aria-pressed="${units === 'us'}">US</button></div></div>
        </div>
        ${r.estNote ? `<p class="est">${esc(r.estNote)}</p>` : ''}
        ${swapCount ? `<div class="swaps-on" role="status"><p><b>${swapCount} ${swapCount === 1 ? 'swap' : 'swaps'}</b> saved on this device only. The steps still use the original names.</p><button type="button" class="btn line" data-swap-clear="1">Undo all swaps</button></div>` : ''}
        ${(r.groups || []).map((g, gi) => `${g.name ? `<h3>${esc(g.name)}</h3>` : ''}<ul>${g.items.map((i, ii) => {
          const key = gi + '-' + ii, v = shown(r, i, key, k), sub = subOf(r.id, key, i.item);
          const body = !v
            ? `<span class="gone">${esc(i.item)}</span> <span class="subtag">left out</span>`
            : `${v.text ? `<span class="amt">${esc(v.text)}</span> ` : ''}${esc(v.item)}${v.note ? ` <span class="note">${esc(v.note)}</span>` : ''}${!sub && i.said ? '<span class="said">in video</span>' : ''}${v.was ? ` <span class="subtag">instead of ${esc(v.was)}</span>` : ''}`;
          return `<li class="${sub ? 'swapped' : ''}"><div class="irow"><label><input type="checkbox" id="g-${key}" data-got="${key}"${s.got.has(key) ? ' checked' : ''}${v ? '' : ' disabled'}><span>${body}</span></label>
            <button type="button" class="swap" data-swap="${key}" aria-expanded="${editing === key}" aria-label="${sub ? 'Change swap for' : 'Swap'} ${esc(i.item)}">${sub ? 'Swapped' : 'Swap'}</button></div>
            ${editing === key ? swapEditor(r, i, key, k, sub) : ''}</li>`;
        }).join('')}</ul>`).join('')}
        <button type="button" class="btn line copy-list" data-copy="list">Copy shopping list</button>
      </aside>
      <div class="method">${(r.phases || []).map((p) => `${p.name ? `<h2>${esc(p.name)}</h2>` : ''}<ol>${p.steps.map((x) => {
        n++;
        const key = String(n), done = s.done.has(key), tk = r.id + ':' + key;
        return `<li class="step${done ? ' done' : ''}"><span class="num" aria-hidden="true">${n}</span><div>
          <h3>${esc(x.title)}</h3><p>${esc(x.text)}</p>
          <div class="act">
            ${x.timer ? `<button type="button" class="timer" data-timer="${esc(tk)}" data-mins="${Number(x.timer)}"></button>` : ''}
            ${video && x.t != null ? `<a class="watch" href="${video}&t=${Number(x.t) | 0}s" rel="noopener">Watch at ${clock(Number(x.t) | 0)}</a>` : ''}
            <label><input type="checkbox" id="d-${key}" data-done="${key}"${done ? ' checked' : ''}> Done</label>
          </div></div></li>`;
      }).join('')}</ol>`).join('')}</div>
    </div></section>
    ${r.notes && r.notes.length ? `<section class="band notes"><div class="wrap"><h2>Notes</h2><div class="grid">${r.notes.map((x) => `<div><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}</div></div></section>` : ''}
    ${book.length > 1 ? `<section class="band next"><span>Something else?</span>
      ${meal ? `<button type="button" class="btn line" data-rand="${meal}">Another ${esc(meal)}</button>` : ''}
      <button type="button" class="btn line" data-rand="">Surprise me</button></section>` : ''}`;
    paintTimers();
  }

  // The inline form under an ingredient for swapping it or leaving it out.
  function swapEditor(r, i, key, k, sub) {
    const base = amt(units === 'us' && i.us ? i.us : i.m, i.fixed ? 1 : k);
    const ideas = (Array.isArray(i.subs) ? i.subs : []).filter((x) => typeof x === 'string' && x.trim());
    return `<div class="swap-ed">
      <label for="sw-to">Use instead of ${esc(i.item)}</label>
      <input id="sw-to" type="text" autocomplete="off" maxlength="80" value="${esc(sub && sub.to ? sub.to : '')}" placeholder="e.g. ground beef">
      ${ideas.length ? `<div class="ideas" aria-label="Suggestions">${ideas.map((x) => `<button type="button" class="chip" data-pick="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}
      <label for="sw-amt">Amount <small>optional</small></label>
      <input id="sw-amt" type="text" autocomplete="off" maxlength="30" value="${esc(sub && sub.amt ? sub.amt : '')}" placeholder="${base ? esc(base) + ', as the recipe says' : 'as the recipe says'}">
      <p class="hint">Only you see this, on this device. Leave the amount blank to keep the recipe's, which still scales with servings.</p>
      <div class="swap-b">
        <button type="button" class="btn go" data-swap-save="${key}">Swap</button>
        <button type="button" class="btn line" data-swap-out="${key}">Leave it out</button>
        ${sub ? `<button type="button" class="btn line" data-swap-reset="${key}">Use the original</button>` : ''}
        <button type="button" class="btn line" data-swap-cancel="1">Cancel</button>
      </div>
    </div>`;
  }

  // Redraw the recipe without the ingredient panel jumping back to the top, then put focus somewhere sensible.
  function redraw(r, focus) {
    const pane = $('.ing'), y = pane ? pane.scrollTop : 0;
    drawRecipe(r);
    const p2 = $('.ing');
    if (p2) p2.scrollTop = y;
    const el = focus && $(focus);
    if (el) el.focus({ preventScroll: true });
  }

  function saveSwap(r, key, how) {
    const [gi, ii] = key.split('-').map(Number), i = ((r.groups || [])[gi] || { items: [] }).items[ii];
    if (!i) return;
    if (how === 'out') setSub(r.id, key, { of: i.item, out: true });
    else if (how === 'reset') setSub(r.id, key, null);
    else {
      const to = ($('#sw-to') || {}).value || '', am = ($('#sw-amt') || {}).value || '';
      if (!to.trim()) { const f = $('#sw-to'); if (f) { f.focus(); f.setAttribute('aria-invalid', 'true'); } return; }
      setSub(r.id, key, { of: i.item, to: to.trim().slice(0, 80), amt: am.trim().slice(0, 30) });
    }
    editing = '';
    redraw(r, `[data-swap="${key}"]`);
  }

  function shoppingList(r) {
    const s = st(r.id), k = (s.serves || r.serves || 4) / (r.serves || 4);
    const lines = [`${r.title} (serves ${s.serves || r.serves || 4})`];
    (r.groups || []).forEach((g, gi) => {
      lines.push('', g.name || 'Ingredients');
      g.items.forEach((i, ii) => {
        const v = shown(r, i, gi + '-' + ii, k);
        if (v) lines.push('- ' + (v.text ? v.text + ' ' : '') + v.item);
      });
    });
    return lines.join('\n');
  }

  // ---------- timers ----------
  function beep() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      [0, .35, .7].forEach((at) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(.25, audio.currentTime + at);
        g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + at + .25);
        o.start(audio.currentTime + at); o.stop(audio.currentTime + at + .26);
      });
    } catch (e) { /* no audio available */ }
  }
  function paintTimers() {
    const now = Date.now();
    for (const el of document.querySelectorAll('[data-timer]')) {
      const tm = timers[el.dataset.timer], m = Number(el.dataset.mins);
      el.classList.toggle('on', !!tm && !tm.done);
      el.classList.toggle('done', !!tm && tm.done);
      el.textContent = !tm ? `Start ${frac(m)}-minute timer`
        : tm.done ? 'Time’s up. Reset' : `${clock(Math.max(0, (tm.end - now) / 1000))} left. Cancel`;
    }
  }
  setInterval(() => {
    const now = Date.now();
    let live = false;
    for (const key in timers) {
      const tm = timers[key];
      if (!tm.done && now >= tm.end) { tm.done = true; beep(); }
      live = true;
    }
    if (live) paintTimers();
  }, 500);

  // ---------- routing and events ----------
  function route(restore) {
    const r = current();
    editing = '';
    if (r) { drawRecipe(r); scrollTo(0, 0); }
    else { drawHome(); scrollTo(0, restore ? homeY : 0); }
  }

  function flash(btn, text) {
    const old = btn.textContent;
    btn.textContent = text;
    setTimeout(() => { btn.textContent = old; }, 1600);
  }

  document.addEventListener('click', async (e) => {
    const tag = e.target.closest('[data-tag]');
    if (tag) { e.preventDefault(); Object.assign(filt, { q: tag.dataset.tag, meal: '', kind: '', fav: false, quick: false }); q.value = filt.q; location.hash = ''; return; }
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset, r = current();
    if (d.rand != null) random(d.rand);
    else if (d.swap && r) { editing = editing === d.swap ? '' : d.swap; redraw(r, editing ? '#sw-to' : `[data-swap="${d.swap}"]`); }
    else if (d.pick && r) { const f = $('#sw-to'); if (f) { f.value = d.pick; f.removeAttribute('aria-invalid'); f.focus(); } }
    else if (d.swapSave && r) saveSwap(r, d.swapSave, 'to');
    else if (d.swapOut && r) saveSwap(r, d.swapOut, 'out');
    else if (d.swapReset && r) saveSwap(r, d.swapReset, 'reset');
    else if (d.swapCancel && r) { const key = editing; editing = ''; redraw(r, `[data-swap="${key}"]`); }
    else if (d.swapClear && r) { delete subs[r.id]; store.set('rb-subs', subs); editing = ''; redraw(r, '.ing'); }
    else if (d.meal != null) { filt.meal = d.meal; drawFilters(); drawList(); }
    else if (d.kind != null) { filt.kind = filt.kind === d.kind ? '' : d.kind; drawFilters(); drawList(); }
    else if (d.quick) { filt.quick = !filt.quick; drawFilters(); drawList(); }
    else if (d.fav === '1') { filt.fav = !filt.fav; drawFilters(); drawList(); }
    else if (d.fav) {
      favs.has(d.fav) ? favs.delete(d.fav) : favs.add(d.fav);
      saveFavs();
      if (r) drawRecipe(r); else { drawFilters(); drawList(); }
    }
    else if (d.clear) { Object.assign(filt, { q: '', meal: '', kind: '', fav: false, quick: false }); q.value = ''; drawFilters(); drawList(); }
    else if (d.serve && r) { st(r.id).serves = +d.serve; drawRecipe(r); }
    else if (d.units && r) { units = d.units; store.set('rb-units', units); drawRecipe(r); }
    else if (d.copy && r) {
      const text = d.copy === 'link' ? location.href : shoppingList(r);
      try { await navigator.clipboard.writeText(text); flash(b, 'Copied'); } catch (err) { flash(b, 'Couldn’t copy'); }
    }
    else if (d.print) { try { window.print(); } catch (err) { /* blocked in some viewers */ } }
    else if (d.wake) {
      try {
        if (wake) { await wake.release(); wake = null; }
        else { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
      } catch (err) { wake = null; }
      b.setAttribute('aria-pressed', String(!!wake));
    }
    else if (d.timer) {
      const tm = timers[d.timer];
      if (tm) delete timers[d.timer];
      else {
        timers[d.timer] = { end: Date.now() + Number(d.mins) * 60000, done: false };
        try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (err) { /* fine */ }
      }
      paintTimers();
    }
  });

  document.addEventListener('change', (e) => {
    const c = e.target, r = current();
    if (c.id === 'sort') { filt.sort = c.value; drawList(); return; }
    if (!r) return;
    const s = st(r.id);
    if (c.dataset.got != null) c.checked ? s.got.add(c.dataset.got) : s.got.delete(c.dataset.got);
    if (c.dataset.done != null) {
      c.checked ? s.done.add(c.dataset.done) : s.done.delete(c.dataset.done);
      c.closest('.step').classList.toggle('done', c.checked);
    }
  });

  // Enter saves a swap, Escape closes the editor.
  document.addEventListener('keydown', (e) => {
    if (!e.target.closest || !e.target.closest('.swap-ed')) return;
    const r = current();
    if (!r || !editing) return;
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); saveSwap(r, editing, 'to'); }
    else if (e.key === 'Escape') { const key = editing; editing = ''; redraw(r, `[data-swap="${key}"]`); }
  });

  q.addEventListener('input', () => {
    filt.q = q.value;
    if (current()) location.hash = ''; else drawList();
  });
  brand.addEventListener('click', (e) => { e.preventDefault(); if (current()) location.hash = ''; else scrollTo(0, 0); });
  document.addEventListener('click', (e) => { if (e.target.closest('a.back')) { e.preventDefault(); location.hash = ''; } });
  addEventListener('scroll', () => { if (!current()) homeY = scrollY; }, { passive: true });
  addEventListener('hashchange', () => route(true));
  document.addEventListener('visibilitychange', async () => {
    // The browser drops the screen lock when the tab is hidden; take it again on return.
    if (document.visibilityState === 'visible' && wake === null && $('[data-wake][aria-pressed=true]')) {
      try { wake = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }
    }
  });

  fetch('book.json').then((res) => { if (!res.ok) throw new Error(res.status); return res.json(); }).then((d) => {
    site = Object.assign({ title: 'Chungus Delights', tagline: '' }, d.site);
    book = Array.isArray(d.recipes) ? d.recipes : [];
    brand.textContent = site.title;
    foot.textContent = site.footer || '';
    route(false);
  }).catch(() => {
    app.innerHTML = '<div class="band"><p class="wrap loading">The recipes couldn’t be loaded. Try reloading the page.</p></div>';
  });
})();
