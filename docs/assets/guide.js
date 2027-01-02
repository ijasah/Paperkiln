/* The extension guide: contents that follow the page, search, code tabs, copy buttons and the small editor on the cover. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const make = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };

  // ---------------------------------------------------------------------------
  // Code
  // ---------------------------------------------------------------------------
  for (const box of $$('.code')) {
    const button = make('button', { type: 'button', className: 'copy', textContent: 'Copy' });
    button.setAttribute('aria-label', 'Copy ' + $('figcaption', box).textContent);
    button.onclick = async () => {
      let done = true;
      try { await navigator.clipboard.writeText($('code', box).textContent); } catch (_) { done = false; }
      button.textContent = done ? 'Copied' : 'Could not copy';
      setTimeout(() => { button.textContent = 'Copy'; }, 1600);
    };
    box.append(button);
  }

  $$('.tabs').forEach((group, g) => {
    const panels = $$('.code', group);
    const tabs = panels.map((panel, i) => {
      const tab = make('button', { type: 'button', id: `tab-${g}-${i}`, textContent: $('figcaption', panel).textContent });
      tab.setAttribute('role', 'tab');
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      tab.onclick = () => choose(i);
      tab.onkeydown = (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        choose(next);
        tabs[next].focus();
      };
      return tab;
    });
    const choose = (at) => tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === at));
      tab.tabIndex = i === at ? 0 : -1;
      panels[i].hidden = i !== at;
    });
    const list = make('div', { className: 'tablist' }, ...tabs);
    list.setAttribute('role', 'tablist');
    group.prepend(list);
    group.classList.add('live');
    choose(0);
  });

  // ---------------------------------------------------------------------------
  // Contents
  // ---------------------------------------------------------------------------
  const menu = $('.contents-menu');
  const narrow = matchMedia('(max-width: 960px)');
  const headings = $$('main h2, main h3');
  const links = new Map($$('a', menu).map((a) => [a.hash.slice(1), a]));
  const cover = $('.cover');
  let current = null;
  let chosen = null; // what was clicked stays marked until the reader scrolls on
  let waiting = false;

  const fit = () => { menu.open = !narrow.matches; };
  fit();
  narrow.addEventListener('change', fit);
  menu.classList.add('live');
  menu.addEventListener('click', (e) => {
    const link = e.target.closest('a');
    if (!link) return;
    chosen = link;
    if (narrow.matches) menu.open = false;
    follow();
  });
  document.addEventListener('click', (e) => { if (narrow.matches && menu.open && !menu.contains(e.target)) menu.open = false; });
  for (const event of ['wheel', 'touchmove', 'keydown', 'pointerdown']) {
    addEventListener(event, (e) => { if (!menu.contains(e.target)) chosen = null; }, { passive: true });
  }

  function follow() {
    waiting = false;
    document.body.classList.toggle('at-top', cover.getBoundingClientRect().bottom > 64);
    // The reading line is near the top, and moves down over the last screen so the final parts get their turn.
    const left = document.documentElement.scrollHeight - innerHeight - scrollY;
    const line = 140 + Math.max(0, 1 - left / innerHeight) * (innerHeight - 140);
    const at = headings.filter((h) => h.getBoundingClientRect().top < line).pop();
    const link = chosen || (at ? links.get(at.id) : null);
    if (link === current) return;
    if (current) current.removeAttribute('aria-current');
    current = link;
    const part = link && link.closest('.contents-menu nav > ul > li');
    for (const li of $$('nav > ul > li', menu)) li.classList.toggle('open', li === part);
    if (link) link.setAttribute('aria-current', 'location');
    $('.here', menu).textContent = link ? link.textContent : '';
  }
  const later = () => { if (!waiting) { waiting = true; requestAnimationFrame(follow); } };
  addEventListener('scroll', later, { passive: true });
  addEventListener('resize', later);
  addEventListener('hashchange', () => { if (chosen && chosen.hash !== location.hash) { chosen = null; later(); } });
  follow();

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------
  const box = $('.search');
  const input = $('input', box);
  const list = $('ul', box);
  const none = $('p', box);
  const clean = (s) => s.replace(/\s+/g, ' ').trim();
  const entries = [];
  let part = '';
  let entry = null;
  for (const node of $('main').children) {
    if (/^H[23]$/.test(node.tagName)) {
      const title = node.textContent.replace(/^\d+\. /, '');
      if (node.tagName === 'H2') part = title;
      entry = { title, part: node.tagName === 'H2' ? '' : part, id: node.id, text: '' };
      entries.push(entry);
    } else if (node.matches('.api')) {
      for (const row of node.children) entries.push({ title: clean($('dt > a', row).textContent), part: 'API', id: row.id, text: clean($('dd', row).textContent), fn: true });
    } else if (entry && node.tagName !== 'FOOTER') entry.text += ' ' + clean([...(node.matches('.table') ? $$('td', node) : [node])].map((n) => n.textContent).join(' '));
  }
  let found = [];
  let at = 0;

  function mark(next) {
    at = next;
    $$('li', list).forEach((li, i) => li.setAttribute('aria-selected', String(i === at)));
    const li = list.children[at];
    if (li) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  }
  function search() {
    const words = clean(input.value.toLowerCase()).split(' ').filter(Boolean);
    const score = (e) => {
      const title = e.title.toLowerCase();
      const all = title + ' ' + e.text.toLowerCase();
      if (!words.every((w) => all.includes(w))) return 0;
      return 1 + words.reduce((n, w) => n + (title.split(/[^a-z]+/).some((t) => t.startsWith(w)) ? 6 : title.includes(w) ? 4 : 0), 0) + (e.fn ? 0 : 1);
    };
    found = words.length
      ? entries.map((e) => [score(e), e]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, 12).map(([, e]) => e)
      : entries.filter((e) => !e.part);
    list.replaceChildren(...found.map((e, i) => {
      const where = words.length ? e.text.toLowerCase().indexOf(words.find((w) => e.text.toLowerCase().includes(w))) : 0;
      const from = where > 50 ? e.text.indexOf(' ', where - 30) + 1 : 0;
      const li = make('li', { id: 'result-' + i }, make('div', {}, make('b', { textContent: e.title, className: e.fn ? 'fn' : '' }), make('small', { textContent: e.part })), make('p', { textContent: (from ? '\u2026' : '') + clean(e.text.slice(from, from + 160)) }));
      li.setAttribute('role', 'option');
      li.onclick = () => go(i);
      li.onpointermove = () => { if (at !== i) mark(i); };
      return li;
    }));
    list.hidden = !found.length;
    none.hidden = Boolean(found.length);
    none.textContent = `Nothing in the guide mentions \u201c${input.value.trim()}\u201d.`;
    mark(0);
  }
  function go(i) {
    if (!found[i]) return;
    box.close();
    chosen = null;
    location.hash = found[i].id;
  }
  function openSearch() {
    if (box.open) return;
    input.value = '';
    box.showModal();
    search();
    input.focus();
  }
  const button = $('.find');
  button.hidden = false;
  button.setAttribute('aria-label', 'Search the guide');
  if (/Mac/.test(navigator.platform)) $('kbd', button).textContent = '\u2318 K';
  button.onclick = openSearch;
  input.oninput = search;
  input.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && found.length) { e.preventDefault(); mark((at + step + found.length) % found.length); } else if (e.key === 'Enter') { e.preventDefault(); go(at); } else if (e.key === 'Escape') { e.preventDefault(); box.close(); }
  };
  box.onclick = (e) => { if (e.target === box) box.close(); };
  addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) { e.preventDefault(); openSearch(); }
  });

  // ---------------------------------------------------------------------------
  // The small editor: the same count as main.js in "Your first extension"
  // ---------------------------------------------------------------------------
  const demo = $('#demo');
  const text = $('textarea', demo);
  const paint = $('pre', demo);
  const count = $('.demo-status button', demo);
  const note = $('.demo-note', demo);
  const GOAL = 50;
  let timer = 0;
  const words = () => text.value.split(/\s+/).filter(Boolean).length;
  function update() {
    paint.replaceChildren(...text.value.split(/(\\[a-zA-Z]+)/).map((s, i) => (i % 2 ? make('span', { className: /^\\(begin|end)$/.test(s) ? 'b' : 'c', textContent: s }) : s)), '\n');
    paint.scrollTop = text.scrollTop;
    count.textContent = `${words()} / ${GOAL}`;
  }
  text.oninput = update;
  text.onscroll = () => { paint.scrollTop = text.scrollTop; };
  count.onclick = () => {
    const left = GOAL - words();
    $('span', note).textContent = left > 0 ? `${left} words to go.` : 'You reached your goal.';
    note.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { note.hidden = true; }, 5000);
  };
  demo.hidden = false;
  update();
})();
