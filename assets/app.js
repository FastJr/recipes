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
  // Reader's own tags: { recipeId: ["tag", ...] }. Kept in this browser only, like swaps.
  const myTags = (() => { const t = store.get('rb-mytags', {}); return t && typeof t === 'object' && !Array.isArray(t) ? t : {}; })();
  let tagging = false;    // whether the add-tag editor is open on the current recipe
  const NO_FILTER = { q: '', meal: '', kind: '', tag: '', fav: false, quick: false };
  const filt = Object.assign({ sort: 'new' }, NO_FILTER);
  const state = {};       // per-recipe: servings, ticked ingredients, done steps
  // Timers survive reloads: key "recipe:step" -> { rid, n, label, rtitle, dur, end, left, done } (ms).
  // Running: end is set. Paused: end is 0 and left holds what remains. Done: done is true.
  const timers = (() => { const t = store.get('rb-timers', {}); return t && typeof t === 'object' && !Array.isArray(t) ? t : {}; })();
  const ringing = {};     // key -> time to stop repeating the alarm (in memory only)
  let homeY = 0, lastRandom = '', wake = null, audio = null, baseTitle = '', back = null, pendingStep = 0;
  const STAGES = { prep: 'Prep', cook: 'Cook', finish: 'Finish' };
  const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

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
  const clock = (s) => {
    s = Math.max(0, Math.ceil(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
    return h ? h + ':' + String(m).padStart(2, '0') + ':' + sec : m + ':' + sec;
  };
  const day = (s) => {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };
  const bigTime = (t) => { const m = String(t).match(/^(\S+)\s+(.+)$/); return m ? esc(m[1]) + '<small>' + esc(m[2]) + '</small>' : esc(t); };
  const heart = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/></svg>';

  // ---------- data helpers ----------
  // Tags are lowercase words; the book's own tags come first, then any the reader added on this device.
  const normTag = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 24);
  const bookTags = (r) => (Array.isArray(r.tags) ? r.tags : []).map(normTag).filter(Boolean);
  const ownTags = (id) => (Array.isArray(myTags[id]) ? myTags[id] : []).map(normTag).filter(Boolean);
  const allTags = (r) => [...new Set([...bookTags(r), ...ownTags(r.id)])];
  // Every tag in use with its recipe count, most used first.
  const tagCounts = () => {
    const c = {};
    book.forEach((r) => allTags(r).forEach((t) => { c[t] = (c[t] || 0) + 1; }));
    return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  function setOwnTags(id, tags) {
    const clean = [...new Set(tags.map(normTag).filter(Boolean))].slice(0, 20);
    if (clean.length) myTags[id] = clean; else delete myTags[id];
    store.set('rb-mytags', myTags);
  }
  const hay = (r) => [r.title, r.short, r.kind, (r.meal || []).join(' '), allTags(r).join(' '), r.source && r.source.name,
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
  const gid = (g) => (g && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(g.id || '') ? g.id : '');
  // "Chili spice mix" reads as "chili spice mix" mid-sentence; leave names like "BBQ rub" alone.
  const midSentence = (name) => (/^[A-Z][^A-Z]/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name);
  // Escape recipe text, then turn [[group-id]] or [[group-id|words]] into a button that jumps to that group.
  function rich(r, text) {
    return esc(text).replace(/\[\[([a-z0-9-]+)(?:\|([^\]]+))?\]\]/g, (m, id, words) => {
      const g = (r.groups || []).find((x) => gid(x) === id);
      if (!g) return words || '';
      return `<button type="button" class="ref" data-ref="${id}">${words || esc(midSentence(g.name))}</button>`;
    });
  }
  const tipsHtml = (r, tips) => (Array.isArray(tips) ? tips : [])
    .filter((t) => Array.isArray(t) && t.length === 2)
    .map((t) => `<details class="tip"><summary>${esc(t[0])}</summary><p>${rich(r, t[1])}</p></details>`).join('');

  function matches() {
    const term = filt.q.trim().toLowerCase();
    const out = book.filter((r) =>
      (!term || term.split(/\s+/).every((w) => hay(r).includes(w))) &&
      (!filt.meal || (r.meal || []).includes(filt.meal)) &&
      (!filt.tag || allTags(r).includes(filt.tag)) &&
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
    baseTitle = document.title = site.title;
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
    const tags = tagCounts();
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
      </select></div>` +
      (tags.length ? `<div class="frow tagrow"><span class="flab" aria-hidden="true">Tags</span>${tags.map(([t, c]) => chip('tagf', esc(t), t, filt.tag === t, c)).join('')}</div>` : '');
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
    const filtered = filt.q.trim() || filt.meal || filt.tag || filt.kind || filt.fav || filt.quick;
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
    baseTitle = document.title = `${r.title} · ${site.title}`;
    accent(r) ? app.style.setProperty('--accent', accent(r)) : app.style.removeProperty('--accent');
    const s = st(r.id), base = r.serves || 4, serves = s.serves || base, k = serves / base;
    const video = r.source && r.source.video ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(r.source.video) : '';
    const sizes = [...new Set([base / 2, base, base * 1.5, base * 2].map(Math.round))].filter((n) => n > 0);
    const t = r.time || {};
    const makes = typeof r.makes === 'string' && r.makes.trim() ? r.makes.trim() : '';
    const sizeLab = makes ? 'Makes' : 'Serves';
    const facts = [[sizeLab, makes ? `${serves} ${makes}` : String(serves)], ...(r.facts || (t.total == null ? [] : t.active == null || t.active === t.total ? [['Time', mins(t.total)]] : [['Hands-on', mins(t.active)], ['Total', mins(t.total)]]))];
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
        ${tagsHtml(r)}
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
          <div><span class="lab" id="l-s">${sizeLab}</span><div class="seg" role="group" aria-labelledby="l-s">${sizes.map((v) => `<button type="button" data-serve="${v}" aria-pressed="${v === serves}">${v}</button>`).join('')}</div></div>
          <div><span class="lab" id="l-u">Units</span><div class="seg" role="group" aria-labelledby="l-u"><button type="button" data-units="m" aria-pressed="${units === 'm'}">Metric</button><button type="button" data-units="us" aria-pressed="${units === 'us'}">US</button></div></div>
        </div>
        ${r.estNote ? `<p class="est">${esc(r.estNote)}</p>` : ''}
        ${swapCount ? `<div class="swaps-on" role="status"><p><b>${swapCount} ${swapCount === 1 ? 'swap' : 'swaps'}</b> saved on this device only. The steps still use the original names.</p><button type="button" class="btn line" data-swap-clear="1">Undo all swaps</button></div>` : ''}
        ${(r.groups || []).map((g, gi) => `<div class="grp${g.mix ? ' mix' : ''}"${gid(g) ? ` id="grp-${gid(g)}"` : ''}>${g.name ? `<h3>${esc(g.name)}${g.mix ? ' <span class="mixtag">Mix in a bowl</span>' : ''}</h3>` : ''}<ul>${g.items.map((i, ii) => {
          const key = gi + '-' + ii, v = shown(r, i, key, k), sub = subOf(r.id, key, i.item);
          const body = !v
            ? `<span class="gone">${esc(i.item)}</span> <span class="subtag">left out</span>`
            : `${v.text ? `<span class="amt">${esc(v.text)}</span> ` : ''}${esc(v.item)}${v.note ? ` <span class="note">${esc(v.note)}</span>` : ''}${!sub && i.said ? '<span class="said">in video</span>' : ''}${v.was ? ` <span class="subtag">instead of ${esc(v.was)}</span>` : ''}`;
          return `<li class="${sub ? 'swapped' : ''}"><div class="irow"><label><input type="checkbox" id="g-${key}" data-got="${key}"${s.got.has(key) ? ' checked' : ''}${v ? '' : ' disabled'}><span>${body}</span></label>
            <button type="button" class="swap" data-swap="${key}" aria-expanded="${editing === key}" aria-label="${sub ? 'Change swap for' : 'Swap'} ${esc(i.item)}">${sub ? 'Swapped' : 'Swap'}</button></div>
            ${editing === key ? swapEditor(r, i, key, k, sub) : ''}</li>`;
        }).join('')}</ul>${tipsHtml(r, g.tips)}</div>`).join('')}
        <button type="button" class="btn line copy-list" data-copy="list">Copy shopping list</button>
      </aside>
      <div class="method">${(r.phases || []).map((p) => { const name = p.name || STAGES[p.stage] || ''; return `${name ? `<h2 class="stage">${esc(name)}</h2>` : ''}<ol>${p.steps.map((x) => {
        n++;
        const key = String(n), done = s.done.has(key), tk = r.id + ':' + key;
        return `<li class="step${done ? ' done' : ''}" id="step-${n}"><span class="num" aria-hidden="true">${n}</span><div>
          <h3>${esc(x.title)}</h3><p>${rich(r, x.text)}</p>
          ${tipsHtml(r, x.tips)}
          <div class="act">
            ${Number(x.timer) > 0 ? `<div class="tmr" data-tk="${esc(tk)}" data-mins="${Number(x.timer)}" data-label="${esc(x.title)}" data-n="${n}"></div>` : ''}
            ${video && x.t != null ? `<a class="watch" href="${video}&t=${Number(x.t) | 0}s" rel="noopener">Watch at ${clock(Number(x.t) | 0)}</a>` : ''}
            <label><input type="checkbox" id="d-${key}" data-done="${key}"${done ? ' checked' : ''}> Done</label>
          </div></div></li>`;
      }).join('')}</ol>`; }).join('')}</div>
    </div></section>
    ${r.notes && r.notes.length ? `<section class="band notes"><div class="wrap"><h2>Notes</h2><div class="grid">${r.notes.map((x) => `<div><h3>${esc(x[0])}</h3><p>${rich(r, x[1])}</p></div>`).join('')}</div></div></section>` : ''}
    ${book.length > 1 ? `<section class="band next"><span>Something else?</span>
      ${meal ? `<button type="button" class="btn line" data-rand="${meal}">Another ${esc(meal)}</button>` : ''}
      <button type="button" class="btn line" data-rand="">Surprise me</button></section>` : ''}`;
    paintTimers();
  }

  // Meal categories, the book's tags, then the reader's own tags (removable), and the add-tag editor.
  function tagsHtml(r) {
    const own = ownTags(r.id).filter((t) => !bookTags(r).includes(t));
    const link = (attr, x) => `<a href="#" data-${attr}="${esc(x)}">${esc(x)}</a>`;
    const used = allTags(r);
    const ideas = tagCounts().map(([t]) => t).filter((t) => !used.includes(t)).slice(0, 10);
    return `<div class="tags">${(r.meal || []).map((x) => link('tagmeal', x)).join('')}${bookTags(r).map((x) => link('tag', x)).join('')}${own.map((x) =>
      `<span class="mytag">${link('tag', x)}<button type="button" data-untag="${esc(x)}" aria-label="Remove tag ${esc(x)}">×</button></span>`).join('')}<button type="button" class="addtag" data-tag-add="1" aria-expanded="${tagging}">+ Tag</button></div>
      ${tagging ? `<div class="tag-ed">
        <label for="tg-in">Add a tag</label>
        <div class="tag-in"><input id="tg-in" type="text" autocomplete="off" maxlength="24" placeholder="e.g. holiday"><button type="button" class="btn go" data-tag-save="1">Add</button></div>
        ${ideas.length ? `<div class="ideas" aria-label="Tags already in the book">${ideas.map((x) => `<button type="button" class="chip" data-tag-pick="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}
        <p class="hint">Your tags are saved on this device only and work in the home page tag filter. To add one to the book for everyone, ask Claude.</p>
        <button type="button" class="btn line" data-tag-done="1">Done</button>
      </div>` : ''}`;
  }

  function addOwnTag(r, t) {
    t = normTag(t);
    const f = $('#tg-in');
    if (!t) { if (f) { f.focus(); f.setAttribute('aria-invalid', 'true'); } return; }
    if (!allTags(r).includes(t)) setOwnTags(r.id, [...ownTags(r.id), t]);
    redraw(r, '#tg-in');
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
    const lines = [`${r.title} (${typeof r.makes === 'string' && r.makes.trim() ? 'makes ' + (s.serves || r.serves || 4) + ' ' + r.makes.trim() : 'serves ' + (s.serves || r.serves || 4)})`];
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
  const saveTimers = () => store.set('rb-timers', timers);
  const remaining = (tm, now) => (tm.done ? 0 : tm.end ? Math.max(0, tm.end - now) : Math.max(0, tm.left || 0));
  const tState = (tm) => (!tm ? 'idle' : tm.done ? 'done' : tm.end ? 'run' : 'pause');
  const durLabel = (m) => (m < 60 ? frac(m) + ' min' : mins(Math.round(m)));

  function audioOn() {
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) { /* no audio */ }
  }
  function beep() {
    try {
      audioOn();
      [0, .35, .7].forEach((at) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(.25, audio.currentTime + at);
        g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + at + .25);
        o.start(audio.currentTime + at); o.stop(audio.currentTime + at + .26);
      });
    } catch (e) { /* no audio available */ }
    try { navigator.vibrate && navigator.vibrate([300, 150, 300]); } catch (e) { /* fine */ }
  }
  function askNotify() {
    try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); } catch (e) { /* fine */ }
  }
  function notify(tm) {
    try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(`${tm.label}: time’s up`, { body: tm.rtitle || '' }); } catch (e) { /* fine */ }
  }

  function timerAct(act, key, box) {
    const now = Date.now(), tm = timers[key], r = current();
    if (act === 'start') {
      const m = Number(box.dataset.mins);
      if (!(m > 0)) return;
      timers[key] = { rid: r ? r.id : '', n: Number(box.dataset.n) || 0, label: box.dataset.label || 'Timer', rtitle: r ? r.title : '', dur: m * 60000, end: now + m * 60000, left: 0, done: false };
      audioOn(); askNotify();
    } else if (!tm) return;
    else if (act === 'pause' && tm.end) { tm.left = tm.end - now; tm.end = 0; }
    else if (act === 'resume' && !tm.end && !tm.done) { tm.end = now + tm.left; tm.left = 0; audioOn(); }
    else if (act === 'add') {
      if (tm.done) { tm.done = false; tm.end = now + 60000; delete ringing[key]; }
      else if (tm.end) tm.end += 60000; else tm.left += 60000;
      tm.dur += 60000;
    } else if (act === 'reset') { delete timers[key]; delete ringing[key]; }
    saveTimers();
    paintTimers();
  }

  // Controls for one timer. Compact is the bottom tray version.
  function timerHtml(tm, mins_, compact) {
    const st_ = tState(tm);
    const btn = (t, label, cls) => `<button type="button" class="tb${cls ? ' ' + cls : ''}" data-t="${t}">${label}</button>`;
    if (st_ === 'idle') return btn('start', `Start ${esc(durLabel(mins_))} timer`, 'tstart');
    const time = `<span class="tmr-t" aria-live="off">${st_ === 'done' ? 'Time’s up' : ''}</span>`;
    const bar = compact ? '' : '<span class="tbar" aria-hidden="true"><i></i></span>';
    if (st_ === 'done') return `${time}${btn('add', '+1 min')}${btn('reset', compact ? '✕' : 'Done', compact ? 'tx' : '')}`;
    return `${time}${bar}${st_ === 'run' ? btn('pause', 'Pause') : btn('resume', 'Resume', 'tgo')}${compact ? '' : btn('add', '+1 min')}${btn('reset', compact ? '✕' : 'Reset', compact ? 'tx' : '')}`;
  }

  function paintBox(box, now) {
    const tm = timers[box.dataset.tk], state = tState(tm);
    if (box.dataset.state !== state) {
      const had = box.contains(document.activeElement);
      box.dataset.state = state;
      box.innerHTML = timerHtml(tm, Number(box.dataset.mins), box.classList.contains('tcompact'));
      if (box.classList.contains('tcompact')) box.querySelectorAll('.tx').forEach((x) => x.setAttribute('aria-label', 'Clear ' + (tm ? tm.label : '') + ' timer'));
      if (had) { const f = box.querySelector('button'); if (f) f.focus({ preventScroll: true }); }
    }
    if (!tm) return;
    const t = box.querySelector('.tmr-t');
    if (t && state !== 'done') t.textContent = clock(remaining(tm, now) / 1000) + (state === 'pause' ? ' paused' : '');
    const bar = box.querySelector('.tbar i');
    if (bar) bar.style.width = Math.min(100, 100 * (1 - remaining(tm, now) / tm.dur)) + '%';
  }

  function paintTray() {
    const tray = $('#tray');
    if (!tray) return;
    const keys = Object.keys(timers);   // order started; re-sorting every tick would steal focus
    const sig = keys.join('|');
    if (tray.dataset.sig !== sig) {
      tray.dataset.sig = sig;
      tray.hidden = !keys.length;
      tray.innerHTML = keys.map((k) => {
        const tm = timers[k];
        return `<div class="ti" data-tk="${esc(k)}"><button type="button" class="tlab" data-goto="${esc(k)}"><b>${esc(tm.label)}</b><small>${esc(tm.rtitle)}</small></button><div class="tmr tcompact" data-tk="${esc(k)}" data-mins="${tm.dur / 60000}"></div></div>`;
      }).join('');
    }
  }

  function paintTimers() {
    const now = Date.now();
    paintTray();
    document.querySelectorAll('.tmr').forEach((box) => paintBox(box, now));
    const run = Object.values(timers).filter((tm) => tm.end && !tm.done).sort((a, b) => a.end - b.end)[0];
    const up = Object.values(timers).some((tm) => tm.done);
    document.title = up ? '⏰ Time’s up · ' + baseTitle : run ? clock(remaining(run, now) / 1000) + ' · ' + baseTitle : baseTitle;
  }

  function goToStep(key) {
    const tm = timers[key];
    if (!tm) return;
    if (current() && current().id === tm.rid) {
      const el = document.getElementById('step-' + tm.n);
      if (el) { el.scrollIntoView({ behavior: smooth(), block: 'center' }); flashEl(el); }
    } else if (book.some((r) => r.id === tm.rid)) { pendingStep = tm.n; location.hash = tm.rid; }
  }

  // Ring a finished timer every few seconds for a minute, or until it is dismissed.
  // A timer that finished while the page was closed just shows as done, silently.
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const key in timers) {
      const tm = timers[key];
      if (!tm.done && tm.end && now >= tm.end) {
        tm.done = true; changed = true;
        if (now - tm.end < 120000) { ringing[key] = { until: now + 60000, last: 0 }; notify(tm); }
      }
      const ring = ringing[key];
      if (ring && tm.done && now < ring.until && now - ring.last >= 5000) { ring.last = now; beep(); }
      else if (ring && now >= ring.until) delete ringing[key];
    }
    if (changed) saveTimers();
    if (Object.keys(timers).length || document.querySelector('.tmr[data-state]:not([data-state=idle])')) paintTimers();
  }, 500);

  // ---------- jumping to an ingredient group and back ----------
  function flashEl(el) {
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1800);
  }
  function jumpTo(id, btn) {
    const target = document.getElementById('grp-' + id);
    if (!target) return;
    const rect = target.getBoundingClientRect(), pane = $('.ing'), step = btn.closest('.step');
    const box = pane ? pane.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    flashEl(target);
    // Already in view (often true for the sticky ingredient panel on wide screens): just highlight it.
    if (rect.top >= Math.max(0, box.top) && rect.bottom <= Math.min(innerHeight, box.bottom)) return;
    back = { y: scrollY, paneY: pane ? pane.scrollTop : 0, ref: [...document.querySelectorAll('.ref')].indexOf(btn), down: rect.top < 0, label: step ? 'Back to step ' + step.id.slice(5) : 'Back', armed: false, moved: false };
    target.scrollIntoView({ behavior: smooth(), block: 'start' });
    showBack();
    setTimeout(() => { if (back) { back.armed = true; back.moved = Math.abs(scrollY - back.y) > 60; } }, 900);
  }
  function showBack() {
    const b = $('#goback');
    if (!b || !back) return;
    b.innerHTML = `<span aria-hidden="true">${back.down ? '↓' : '↑'}</span> ${esc(back.label)}`;
    b.hidden = false;
  }
  function hideBack() { back = null; const b = $('#goback'); if (b) b.hidden = true; }
  function goBack() {
    if (!back) return hideBack();
    const { y, paneY, ref } = back;
    hideBack();
    const pane = $('.ing');
    if (pane) pane.scrollTop = paneY;
    scrollTo({ top: y, behavior: smooth() });
    const btn = document.querySelectorAll('.ref')[ref];
    if (btn) { btn.focus({ preventScroll: true }); flashEl(btn); }
  }

  // Fixed dock at the bottom of the screen: the "back" arrow above the running-timers tray.
  (() => {
    const dock = document.createElement('div');
    dock.className = 'dock';
    dock.innerHTML = '<button type="button" id="goback" class="goback" hidden></button><div id="tray" class="tray" role="region" aria-label="Running timers" hidden></div>';
    document.body.appendChild(dock);
  })();

  // ---------- routing and events ----------
  function route(restore) {
    const r = current();
    editing = '';
    tagging = false;
    hideBack();
    if (r) {
      drawRecipe(r);
      const step = pendingStep && document.getElementById('step-' + pendingStep);
      pendingStep = 0;
      if (step) step.scrollIntoView({ block: 'center' }); else scrollTo(0, 0);
    }
    else { drawHome(); scrollTo(0, restore ? homeY : 0); }
  }

  function flash(btn, text) {
    const old = btn.textContent;
    btn.textContent = text;
    setTimeout(() => { btn.textContent = old; }, 1600);
  }

  document.addEventListener('click', async (e) => {
    const tag = e.target.closest('[data-tag],[data-tagmeal]');
    if (tag) {
      e.preventDefault();
      Object.assign(filt, NO_FILTER, tag.dataset.tagmeal ? { meal: tag.dataset.tagmeal } : { tag: tag.dataset.tag });
      q.value = '';
      if (current()) location.hash = ''; else { drawFilters(); drawList(); }
      return;
    }
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset, r = current();
    if (d.t) { const box = b.closest('[data-tk]'); if (box) timerAct(d.t, box.dataset.tk, box); }
    else if (d.goto) goToStep(d.goto);
    else if (d.ref && r) jumpTo(d.ref, b);
    else if (b.id === 'goback') goBack();
    else if (d.rand != null) random(d.rand);
    else if (d.swap && r) { editing = editing === d.swap ? '' : d.swap; redraw(r, editing ? '#sw-to' : `[data-swap="${d.swap}"]`); }
    else if (d.pick && r) { const f = $('#sw-to'); if (f) { f.value = d.pick; f.removeAttribute('aria-invalid'); f.focus(); } }
    else if (d.swapSave && r) saveSwap(r, d.swapSave, 'to');
    else if (d.swapOut && r) saveSwap(r, d.swapOut, 'out');
    else if (d.swapReset && r) saveSwap(r, d.swapReset, 'reset');
    else if (d.swapCancel && r) { const key = editing; editing = ''; redraw(r, `[data-swap="${key}"]`); }
    else if (d.swapClear && r) { delete subs[r.id]; store.set('rb-subs', subs); editing = ''; redraw(r, '.ing'); }
    else if (d.meal != null) { filt.meal = d.meal; drawFilters(); drawList(); }
    else if (d.tagf != null) { filt.tag = filt.tag === d.tagf ? '' : d.tagf; drawFilters(); drawList(); }
    else if (d.tagAdd && r) { tagging = !tagging; redraw(r, tagging ? '#tg-in' : '[data-tag-add]'); }
    else if (d.tagSave && r) addOwnTag(r, ($('#tg-in') || {}).value);
    else if (d.tagPick && r) addOwnTag(r, d.tagPick);
    else if (d.tagDone && r) { tagging = false; redraw(r, '[data-tag-add]'); }
    else if (d.untag && r) { setOwnTags(r.id, ownTags(r.id).filter((t) => t !== d.untag)); redraw(r, '[data-tag-add]'); }
    else if (d.kind != null) { filt.kind = filt.kind === d.kind ? '' : d.kind; drawFilters(); drawList(); }
    else if (d.quick) { filt.quick = !filt.quick; drawFilters(); drawList(); }
    else if (d.fav === '1') { filt.fav = !filt.fav; drawFilters(); drawList(); }
    else if (d.fav) {
      favs.has(d.fav) ? favs.delete(d.fav) : favs.add(d.fav);
      saveFavs();
      if (r) drawRecipe(r); else { drawFilters(); drawList(); }
    }
    else if (d.clear) { Object.assign(filt, NO_FILTER); q.value = ''; drawFilters(); drawList(); }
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
    if (e.target.closest && e.target.closest('.tag-ed')) {
      const r = current();
      if (!r) return;
      if (e.key === 'Enter' && e.target.id === 'tg-in') { e.preventDefault(); addOwnTag(r, e.target.value); }
      else if (e.key === 'Escape') { tagging = false; redraw(r, '[data-tag-add]'); }
      return;
    }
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
  addEventListener('scroll', () => {
    if (!current()) homeY = scrollY;
    if (back && back.armed && Math.abs(scrollY - back.y) < 60 && back.moved) hideBack();
  }, { passive: true });
  // Tips are closed drop-downs on screen; open them all for printing.
  addEventListener('beforeprint', () => document.querySelectorAll('details.tip:not([open])').forEach((x) => { x.open = true; x.dataset.printOpen = '1'; }));
  addEventListener('afterprint', () => document.querySelectorAll('details[data-print-open]').forEach((x) => { x.open = false; delete x.dataset.printOpen; }));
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
