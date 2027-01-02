// Run `node docs/stamp.js` after changing anything in docs/assets.
// It adds each file's hash to its address, so browsers never mix a new page with old cached files.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Line endings differ between checkouts, so they don't count as a change in text files.
const hash = (file) => {
  const data = fs.readFileSync(path.join(__dirname, file));
  const content = /\.(js|css|svg)$/.test(file) ? data.toString('utf8').replace(/\r\n/g, '\n') : data;
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);
};
// site.js goes first because the page carries its hash. Fonts keep plain addresses, which must match the ones in site.css.
for (const file of ['assets/site.js', 'index.html', 'extensions/index.html']) {
  const target = path.join(__dirname, file);
  const text = fs.readFileSync(target, 'utf8');
  fs.writeFileSync(target, text.replace(/(["'])((?:\.\.\/)?)(assets\/[\w-]+\.(?:webp|svg|css|js))(?:\?v=\w+)?\1/g, (_, quote, up, asset) => `${quote}${up}${asset}?v=${hash(asset)}${quote}`));
}
