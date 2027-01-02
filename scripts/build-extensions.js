// Packs every folder in extensions/ and writes the marketplace list that Paperkiln reads from GitHub Pages.
// The same content always gives the same file, so checksums only change when an extension does.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const { readManifest } = require('../extension-manifest');

const root = path.join(__dirname, '..');
const out = path.join(root, 'docs', 'extensions');
const app = require('../package.json').version;
const filesIn = (dir, prefix = '') => fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.')).sort((a, b) => (a.name < b.name ? -1 : 1))
  .flatMap((e) => (e.isDirectory() ? filesIn(path.join(dir, e.name), prefix + e.name + '/') : [prefix + e.name]));
// Git may check text files out with Windows line endings; the package must not depend on that.
const contentOf = (file) => (/\.(js|json|md|tex|bib|svg|html|css|txt)$/i.test(file) ? Buffer.from(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')) : fs.readFileSync(file));

fs.mkdirSync(out, { recursive: true });
for (const name of fs.readdirSync(out)) if (name.endsWith('.pkext')) fs.rmSync(path.join(out, name));
const extensions = fs.readdirSync(path.join(root, 'extensions')).map((name) => {
  const folder = path.join(root, 'extensions', name);
  const manifest = readManifest(folder, app);
  const zip = new AdmZip();
  for (const file of filesIn(folder)) {
    zip.addFile(file, contentOf(path.join(folder, file)));
    zip.getEntry(file).header.time = new Date(2020, 0, 1);
  }
  const data = zip.toBuffer();
  const file = manifest.id + '-' + manifest.version + '.pkext';
  fs.writeFileSync(path.join(out, file), data);
  const read = (x) => { try { return contentOf(path.join(folder, x)); } catch (_) { return Buffer.alloc(0); } };
  console.log(file, data.length + ' bytes');
  return {
    id: manifest.id, name: manifest.displayName, publisher: manifest.publisher, version: manifest.version, description: manifest.description, homepage: manifest.homepage,
    keywords: JSON.parse(read('package.json')).keywords || [], permissions: manifest.permissions, url: file, sha256: crypto.createHash('sha256').update(data).digest('hex'),
    icon: manifest.icon ? 'data:image/svg+xml;base64,' + read(manifest.icon).toString('base64') : '', readme: read('README.md').toString('utf8'),
  };
});
// Entries written by hand for extensions hosted elsewhere, such as in someone's GitHub release.
const others = path.join(out, 'community.json');
if (fs.existsSync(others)) extensions.push(...JSON.parse(fs.readFileSync(others, 'utf8')));
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ extensions }, null, 2) + '\n');
