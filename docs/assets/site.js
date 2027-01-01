(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const motion = document.documentElement.classList.contains('motion');
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const span = (p, a, b) => clamp((p - a) / (b - a));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);
  const inOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const rgb = (a, b, t) => 'rgb(' + a.map((v, i) => Math.round(mix(v, b[i], t))).join(',') + ')';

  // Latest release. The links already point at the releases page if this fails.
  fetch('https://api.github.com/repos/ijasah/Paperkiln/releases/latest').then((r) => (r.ok ? r.json() : Promise.reject())).then((release) => {
    const asset = release.assets.find((a) => /-win-x64\.exe$/i.test(a.name));
    if (!asset) return;
    $$('[data-download]').forEach((a) => { a.href = asset.browser_download_url; });
    $$('[data-version]').forEach((el) => { el.textContent = release.tag_name + ', ' + Math.round(asset.size / 1e6) + ' MB'; });
  }).catch(() => {});

  // Inline crops for narrow screens and reduced motion: "x, y, width" in a 1440 x 852 capture.
  $$('.crop').forEach((crop) => {
    const [x, y, w] = crop.dataset.region.split(',').map(Number);
    const img = $('img', crop);
    img.style.width = (1440 / w) * 100 + '%';
    img.style.left = (-x / w) * 100 + '%';
    img.style.top = (-y / (w * 0.75)) * 100 + '%';
  });

  const compare = $('.compare');
  const range = $('input', compare);
  let touched = false;
  const setCut = (v) => compare.style.setProperty('--cut', v + '%');
  range.addEventListener('input', () => { touched = true; setCut(range.value); });

  const nav = $('.nav');
  const nights = $$('[data-night]');

  // ---------------------------------------------------------------- opening
  const INK = [13, 15, 21];
  const COLORS = { t: [235, 237, 245], c: [139, 166, 255], g: [112, 119, 138] };
  const EMBER = [255, 138, 53], PAPER = [243, 245, 249];
  // Each source token and the glyph indexes it becomes. No index means TeX consumes it.
  const SOURCE = [
    ['u', 't', 0], ['(', 't', 1], ['x', 't', 2], [',', 't', 3], ['t', 't', 4], [')', 't', 5], [' '], ['=', 't', 6], [' '],
    ['|'], ['\\sum', 'c', 8], ['_', 'g'], ['{', 'g'], ['n', 't', 9], ['=', 't', 10], ['1', 't', 11], ['}', 'g'], ['^', 'g'], ['{', 'g'], ['\\infty', 'c', 7], ['}', 'g'], [' '],
    ['|'], ['b', 't', 12], ['_', 'g'], ['n', 't', 13], [' '], ['e', 't', 14], ['^', 'g'], ['{', 'g'], ['-', 't', 15], ['k', 't', 16], [' '], ['n', 't', 17], ['^', 'g'], ['2', 't', 18], [' '], ['t', 't', 19], ['}', 'g'], [' '],
    ['\\', 'g'], ['s', 'c', 20], ['i', 'c', 21], ['n', 'c', 22], ['(', 't', 23], ['n', 't', 24], ['x', 't', 25], [')', 't', 26],
  ];
  const PT = 477 / 595.276, EQ = { x: 777 + 297.5 * PT, y: 102 + 331.5 * PT, w: 139 * PT };
  const glyphs = window.EQUATION.map((g) => ({ path: new Path2D(g.d), cx: g.x + (g.b[0] + g.b[2]) / 2, cy: g.y + (g.b[1] + g.b[3]) / 2, ox: (g.b[0] + g.b[2]) / 2, oy: (g.b[1] + g.b[3]) / 2, h: g.b[3] - g.b[1] }));
  const opening = $('.opening'), stage = $('.stage'), canvas = $('#type'), ctx = canvas.getContext('2d');
  const intro = $('.intro'), landing = $('.landing'), shot = new Image(), sheet = new Image();
  sheet.src = 'assets/page.webp?v=0bdb8415';
  if (motion) { shot.src = 'assets/split-dark.webp?v=dfa2e989'; shot.decode().catch(() => {}); sheet.decode().catch(() => {}); }
  // The kiln door: an arch standing on the bottom edge. It opens until it covers the whole screen.
  let door = { r: 0, open: false };
  const behindDoor = (x, y) => {
    if (door.open) return true;
    const dx = Math.abs(x - W / 2), cy = H - door.r;
    return y > cy ? dx < door.r : dx * dx + (y - cy) * (y - cy) < door.r * door.r;
  };
  const doorPath = (c, x, base, r, legs = r) => { c.beginPath(); c.moveTo(x - r, base + 4); c.lineTo(x - r, base - legs); c.arc(x, base - legs, r, Math.PI, 0); c.lineTo(x + r, base + 4); c.closePath(); };
  let W = 0, H = 0, tokens = [], fontSize = 20, cam = {}, began = 0;

  function measureOpening() {
    W = stage.clientWidth; H = stage.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pad = parseFloat(getComputedStyle(intro).paddingLeft) + Math.max(0, (W - 1360) / 2);
    const lines = [[]];
    const wrap = W < 900;
    SOURCE.forEach(([text, kind, glyph]) => {
      if (text === '|') { if (wrap) lines.push([]); return; }
      lines[lines.length - 1].push({ text, kind, glyph });
    });
    const longest = Math.max(...lines.map((l) => l.reduce((n, t) => n + t.text.length, 0)));
    ctx.font = '400 100px "Sans Code", Consolas, monospace';
    const advance = ctx.measureText('0').width / 100;
    fontSize = Math.min((W - pad * 2) / (longest * advance), wrap ? 25 : 37);
    const step = fontSize * advance, leading = fontSize * 1.65;
    const bottom = intro.offsetTop + intro.offsetHeight;
    const top = Math.max(bottom + 14, mix(bottom, H, 0.46) - (lines.length * leading) / 2);
    tokens = [];
    lines.forEach((line, row) => {
      let col = 0;
      line.forEach((t) => {
        if (t.text !== ' ') tokens.push({ ...t, n: tokens.length, x: pad + (col + t.text.length / 2) * step, y: top + (row + 0.5) * leading });
        col += t.text.length;
      });
    });
    const s0 = Math.min((W * (wrap ? 0.86 : 0.64)) / EQ.w, 11);
    const roof = clamp(H * 0.105, 76, 116) + landing.querySelector('h2').offsetHeight + clamp(H * 0.045, 20, 44);
    const s1 = Math.min((W * (wrap ? 0.94 : 0.86)) / 1280, (H - roof - 28) / 800);
    const endY = wrap ? landing.offsetHeight + 36 + 400 * s1 : roof + 400 * s1;
    cam = { s0, s1, endY, door: Math.max(W / 2, (W * W / 4 + H * H) / (2 * H)) + 24 };
  }

  function drawOpening(p, now) {
    const leave = span(p, 0.02, 0.15);
    intro.style.opacity = 1 - leave;
    intro.style.transform = 'translateY(' + -70 * leave + 'px)';
    intro.style.visibility = leave >= 1 ? 'hidden' : '';
    // One continuous pull back: equation, page, window.
    const pull = inOut(span(p, 0.38, 0.88));
    const s = cam.s0 * Math.pow(cam.s1 / cam.s0, pull);
    const k = (1 / cam.s1 - 1 / s) / (1 / cam.s1 - 1 / cam.s0);
    const fx = mix(640, EQ.x, k), fy = mix(400, EQ.y, k);
    const ox = W / 2 - fx * s, oy = mix(cam.endY, H * 0.5, k) - fy * s;
    const sheetAlpha = span(p, 0.4, 0.455), shotAlpha = smooth(span(p, 0.7, 0.8));
    const arrive = smooth(span(p, 0.84, 0.94));
    landing.style.opacity = arrive;
    landing.style.transform = 'translateY(' + 24 * (1 - arrive) + 'px)';

    const typesetting = p < 0.47;
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#10131c';
    ctx.fillRect(0, 0, W, H);
    const opened = span(p, 0.2, 0.39);
    if (opened < 1) {
      // Firelight on the floor, before the door opens and around it while it does.
      const breath = Math.sin(now / 900) * 0.025 + Math.sin(now / 370) * 0.012;
      const heatUp = mix(0.3, 0.75, span(p, 0.03, 0.24)) + breath, reach = Math.max(W * 0.42, H * 0.5) * mix(0.9, 1.35, span(p, 0.03, 0.3));
      ctx.save();
      ctx.translate(W / 2, H);
      ctx.scale(1, 0.62);
      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, reach);
      glow.addColorStop(0, 'rgba(255,150,70,' + heatUp + ')');
      glow.addColorStop(0.35, 'rgba(240,92,34,' + heatUp * 0.42 + ')');
      glow.addColorStop(1, 'rgba(240,92,34,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(-reach, -reach, reach * 2, reach);
      ctx.restore();
    }
    if (typesetting && p < 0.4) drawTokens(p, now, ox, oy, s, false);

    door = { r: Math.pow(opened, 1.35) * cam.door, open: opened >= 1 };
    if (!opened) return;
    ctx.save();
    ctx.globalAlpha = 1;
    if (door.open) { ctx.beginPath(); ctx.rect(0, 0, W, H); } else doorPath(ctx, W / 2, H, door.r);
    if (!door.open) { ctx.shadowColor = 'rgb(255,120,40)'; ctx.shadowBlur = 70; }
    // Straight out of the fire the sheet is still glowing; it cools to paper white as the door opens.
    ctx.fillStyle = rgb([255, 190, 104], PAPER, smooth(span(opened, 0.12, 0.8)));
    ctx.fill();
    ctx.shadowColor = 'transparent';
    if (!door.open) { ctx.lineWidth = 3; ctx.strokeStyle = rgb(EMBER, [255, 214, 150], 0.4); ctx.stroke(); }
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    if (sheetAlpha > 0 && sheet.complete && sheet.naturalWidth) {
      ctx.globalAlpha = sheetAlpha;
      ctx.shadowColor = 'rgba(12,20,48,0.16)';
      ctx.shadowBlur = 22;
      const bottom = mix(674.6, 669, shotAlpha);
      ctx.drawImage(sheet, 0, 0, sheet.naturalWidth, sheet.naturalHeight * bottom / 674.6, ox + 777 * s, oy + 102 * s, 477 * s, bottom * s);
      ctx.shadowColor = 'transparent';
    }
    if (typesetting) drawTokens(p, now, ox, oy, s, true, 1 - span(p, 0.455, 0.47));
    if (shotAlpha > 0 && shot.complete && shot.naturalWidth) {
      // The window fades in around the page, and the page already sits where the app shows it.
      const x = ox, y = oy, w = 1280 * s, h = 800 * s;
      ctx.globalAlpha = shotAlpha;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 10 * s);
      if (shotAlpha === 1) {
        ctx.shadowColor = 'rgba(12,20,48,0.34)';
        ctx.shadowBlur = 60;
        ctx.shadowOffsetY = 22;
        ctx.fillStyle = '#111213';
        ctx.fill();
        ctx.shadowColor = 'transparent';
      }
      ctx.clip();
      ctx.drawImage(shot, x, y, w, h);
    }
    ctx.restore();
  }

  function drawTokens(p, now, ox, oy, s, onPaper, fade = 1) {
    const typed = began ? (now - began) / 24 : 0;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '400 ' + fontSize + 'px "Sans Code", Consolas, monospace';
    let caret = null;
    for (const t of tokens) {
      if (t.n > typed) break;
      caret = t;
      const e = inOut(span(p, 0.1 + (t.n / tokens.length) * 0.12, 0.25 + (t.n / tokens.length) * 0.12));
      if (t.glyph === undefined) {
        // Markup falls away: it instructs the typesetter and never reaches the page.
        const gone = span(p, 0.08 + (t.n % 5) * 0.012, 0.19 + (t.n % 5) * 0.012);
        if (gone >= 1) continue;
        ctx.save();
        ctx.globalAlpha = 1 - gone;
        ctx.translate(t.x, t.y + gone * gone * 130);
        ctx.rotate(gone * ((t.n % 2) * 2 - 1) * 0.7);
        ctx.fillStyle = rgb(COLORS.g, COLORS.g, 0);
        ctx.fillText(t.text, 0, 0);
        ctx.restore();
        continue;
      }
      const g = glyphs[t.glyph];
      const gx = ox + (777 + g.cx * PT) * s, gy = oy + (102 + g.cy * PT) * s;
      const x = mix(t.x, gx, e), y = mix(t.y, gy, e) - Math.sin(e * Math.PI) * (26 + (t.n % 4) * 16);
      const scale = mix(fontSize * 0.055, s * PT, e);
      const swap = smooth(span(e, 0.3, 0.62));
      // Each character glows while it is being fired, and cools into ink.
      const heat = Math.pow(Math.sin(e * Math.PI), 0.8);
      const color = rgb(onPaper ? INK : COLORS[t.kind], onPaper ? [214, 78, 16] : [255, 170, 92], heat);
      ctx.shadowColor = 'rgba(255,110,30,' + (onPaper ? 0 : heat) + ')';
      ctx.shadowBlur = onPaper ? 0 : 26 * heat;
      ctx.fillStyle = color;
      if (swap < 1) {
        ctx.save();
        ctx.globalAlpha = (1 - swap) * fade;
        ctx.translate(x, y);
        const squeeze = mix(1, t.text.length > 1 ? 0.35 : 1, swap), grow = mix(1, 1.5, e);
        ctx.scale(squeeze * grow, grow);
        ctx.fillText(t.text, 0, 0);
        ctx.restore();
      }
      if (swap > 0) {
        ctx.save();
        ctx.globalAlpha = swap * fade;
        ctx.translate(x - g.ox * scale, y - g.oy * scale);
        ctx.scale(scale, scale);
        ctx.fill(g.path);
        ctx.restore();
      }
    }
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    if (!onPaper && p < 0.06 && caret && (typed < tokens.length || now % 1100 < 600)) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ff9a4d';
      ctx.fillRect(caret.x + (caret.text.length / 2) * fontSize * 0.6 + 3, caret.y - fontSize * 0.62, 2, fontSize * 1.2);
    }
  }

  // ---------------------------------------------------------------- agent
  // Camera stops over the captures: image, then the region's x, y and width in capture pixels.
  const STOPS = [[0, 241, 143, 1199], [1, 840, 46, 600], [2, 840, 385, 600], [2, 0, 0, 1440]];
  const steps = $$('.steps li'), screen = $('.screen'), shots = $$('.screen img');
  function drawAgent() {
    if (!screen.offsetWidth) return;
    const mid = innerHeight / 2;
    const centers = steps.map((li) => { const r = li.getBoundingClientRect(); return r.top + r.height / 2; });
    if (centers[0] > innerHeight * 2 || centers[3] < -innerHeight) return;
    let at = 0;
    while (at < 2 && centers[at + 1] < mid) at++;
    const raw = clamp((mid - centers[at]) / (centers[at + 1] - centers[at]));
    const t = inOut(span(raw, 0.3, 0.75));
    const near = clamp(Math.round(at + raw), 0, 3);
    steps.forEach((li, i) => li.classList.toggle('now', i === near));
    const a = STOPS[at], b = STOPS[at + 1];
    const opener = inOut(span(mid - centers[0], -innerHeight * 0.55, -innerHeight * 0.05));
    let x = mix(a[1], b[1], t), y = mix(a[2], b[2], t), w = mix(a[3], b[3], t);
    if (at === 0 && raw === 0) { x *= opener; y *= opener; w = mix(1440, w, opener); }
    const unit = screen.offsetWidth / 1440, z = 1440 / w;
    shots.forEach((img, i) => {
      img.style.transform = 'translate3d(' + -x * unit * z + 'px,' + -y * unit * z + 'px,0) scale(' + z + ')';
      const alpha = a[0] === b[0] ? (i === a[0] ? 1 : 0) : i === a[0] ? 1 : i === b[0] ? smooth(span(t, 0.25, 0.75)) : 0;
      img.style.opacity = alpha;
    });
  }

  // ---------------------------------------------------------------- templates, themes, contents
  const sheets = $('.sheets'), cards = $$('.sheets li'), rows = $$('.toc .row');
  function drawSheets() {
    const r = sheets.getBoundingClientRect();
    if (r.top > innerHeight * 1.3 || r.bottom < -100) return;
    const t = inOut(span(innerHeight - r.top, innerHeight * 0.02, innerHeight * 0.62));
    const home = cards[0].offsetParent === sheets ? 0 : sheets.offsetLeft;
    cards.forEach((card, i) => {
      const dx = sheets.offsetWidth / 2 - (card.offsetLeft - home + card.offsetWidth / 2);
      const dy = -card.offsetTop + cards[0].offsetTop;
      const lag = 1 - t;
      card.style.transform = lag ? 'translate3d(' + dx * lag + 'px,' + (dy * lag + 50 * lag) + 'px,0) rotate(' + (i - 2.5) * 7 * lag + 'deg)' : 'none';
      card.style.zIndex = i;
      $('h3', card).style.opacity = span(t, 0.7, 1);
    });
  }
  function drawThemes() {
    if (touched) return;
    const r = compare.getBoundingClientRect();
    const t = span(innerHeight - r.top, innerHeight * 0.35, innerHeight * 0.35 + r.height);
    const v = mix(96, 42, smooth(t));
    setCut(v);
    range.value = v;
  }
  function drawRows() {
    rows.forEach((row) => {
      const top = row.getBoundingClientRect().top;
      row.style.setProperty('--run', smooth(span(innerHeight - top, 20, innerHeight * 0.3)));
    });
  }

  // ---------------------------------------------------------------- closing: the finished page comes out of the kiln
  const kiln = $('#kiln'), kx = kiln.getContext('2d'), download = $('.download');
  function drawKiln(now) {
    const r = download.getBoundingClientRect();
    if (r.top > innerHeight || r.bottom < 0) return;
    const w = kiln.clientWidth, h = kiln.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    if (kiln.width !== Math.round(w * dpr) || kiln.height !== Math.round(h * dpr)) { kiln.width = Math.round(w * dpr); kiln.height = Math.round(h * dpr); }
    kx.setTransform(dpr, 0, 0, dpr, 0, 0);
    kx.clearRect(0, 0, w, h);
    const t = motion ? smooth(span(innerHeight - r.top, innerHeight * 0.3, Math.min(r.height, innerHeight) * 0.98)) : 1;
    const wide = w >= 900, needs = $('.needs').offsetTop;
    const size = wide ? Math.min(w * 0.165, 250) : Math.min(w * 0.27, 120);
    const x = wide ? w * 0.79 : w / 2, base = needs - (wide ? 64 : 48), legs = size * 1.15;
    const flicker = motion ? Math.sin(now / 900) * 12 + Math.sin(now / 370) * 6 : 0;
    const fire = kx.createRadialGradient(x, base, 0, x, base, size + legs);
    fire.addColorStop(0, '#ffe2a3');
    fire.addColorStop(0.45, '#ffa449');
    fire.addColorStop(1, '#f4581c');
    kx.save();
    kx.shadowColor = 'rgba(255,112,34,0.55)';
    kx.shadowBlur = ((wide ? 110 : 60) + flicker) * dpr;
    kx.fillStyle = fire;
    doorPath(kx, x, base - 4, size, legs);
    kx.fill();
    kx.restore();
    if (!sheet.complete || !sheet.naturalWidth) return;
    const pw = size * 1.34, ph = pw * sheet.naturalHeight / sheet.naturalWidth;
    kx.save();
    doorPath(kx, x, base - 4, size, legs);
    kx.clip();
    kx.shadowColor = 'rgba(150,40,0,0.45)';
    kx.shadowBlur = 40 * dpr;
    kx.imageSmoothingQuality = 'high';
    kx.drawImage(sheet, x - pw / 2, base - mix(size * 0.1, size * 1.62, t), pw, ph);
    kx.restore();
  }

  const navParts = $$('.nav > *').map((el) => ({ el, at: 0 }));
  const measureNav = () => navParts.forEach((n) => { const r = n.el.getBoundingClientRect(); n.at = r.left + r.width / 2; });
  function paintNav() {
    const inOpening = motion && opening.getBoundingClientRect().bottom > 64;
    const dark = nights.some((n) => { const r = n.getBoundingClientRect(); return r.top <= 32 && r.bottom > 32; });
    nav.classList.toggle('bar', !inOpening || shown > 0.4);
    nav.classList.toggle('bar-night', !inOpening && dark);
    navParts.forEach((n) => n.el.classList.toggle('on-night', inOpening ? !behindDoor(n.at, 32) : dark));
  }

  let shown = 0;
  const target = () => clamp(-opening.getBoundingClientRect().top / (opening.offsetHeight - innerHeight));

  if (!motion) {
    setCut(50);
    paintNav();
    sheet.addEventListener('load', () => drawKiln(0));
    drawKiln(0);
    addEventListener('scroll', paintNav, { passive: true });
    addEventListener('resize', () => drawKiln(0));
    new IntersectionObserver(() => drawKiln(0)).observe(download);
    return;
  }

  function frame(now) {
    const goal = target();
    shown = Math.abs(goal - shown) < 0.0003 ? goal : mix(shown, goal, 0.14);
    if (opening.getBoundingClientRect().bottom > 0) drawOpening(shown, now);
    drawAgent();
    drawSheets();
    drawThemes();
    drawRows();
    drawKiln(now);
    paintNav();
    requestAnimationFrame(frame);
  }
  const start = () => {
    measureOpening();
    measureNav();
    shown = target();
    began = performance.now() + 250;
    requestAnimationFrame(frame);
  };
  Promise.race([Promise.all([document.fonts.load('20px "Sans Code"'), document.fonts.load('40px "LM Roman"'), document.fonts.load('16px "Sans Flex"')]), new Promise((r) => setTimeout(r, 1500))]).then(start, start);
  let width = innerWidth;
  addEventListener('resize', () => { measureNav(); if (innerWidth !== width || innerWidth > 899) { width = innerWidth; measureOpening(); } });
})();
