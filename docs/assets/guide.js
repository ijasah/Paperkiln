/* The extension guide: copy buttons, and a contents list that follows the page. */
(() => {
  'use strict';
  for (const box of document.querySelectorAll('.code')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Copy';
    button.setAttribute('aria-label', 'Copy ' + box.querySelector('figcaption').textContent);
    button.onclick = async () => {
      let done = true;
      try { await navigator.clipboard.writeText(box.querySelector('code').textContent); } catch (_) { done = false; }
      button.textContent = done ? 'Copied' : 'Could not copy';
      setTimeout(() => { button.textContent = 'Copy'; }, 1600);
    };
    box.append(button);
  }

  const menu = document.querySelector('.contents-menu');
  const narrow = matchMedia('(max-width: 960px)');
  const fit = () => { menu.open = !narrow.matches; };
  fit();
  narrow.addEventListener('change', fit);
  menu.addEventListener('click', (e) => { if (narrow.matches && e.target.closest('a')) menu.open = false; });

  const headings = [...document.querySelectorAll('main h2, main h3')];
  const links = new Map([...menu.querySelectorAll('a')].map((a) => [a.hash.slice(1), a]));
  let current = null;
  let waiting = false;
  function follow() {
    waiting = false;
    const end = scrollY > 0 && innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    const at = end ? headings[headings.length - 1] : headings.filter((h) => h.getBoundingClientRect().top < 120).pop();
    const link = at ? links.get(at.id) : null;
    if (link === current) return;
    if (current) current.removeAttribute('aria-current');
    current = link;
    if (!link) return;
    link.setAttribute('aria-current', 'location');
    if (narrow.matches) return;
    const [box, item] = [menu.getBoundingClientRect(), link.getBoundingClientRect()];
    if (item.top < box.top + 40 || item.bottom > box.bottom - 40) menu.scrollTop += item.top - box.top - box.height / 2;
  }
  addEventListener('scroll', () => { if (!waiting) { waiting = true; requestAnimationFrame(follow); } }, { passive: true });
  follow();
})();
