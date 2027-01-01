// Renders assets/icon.svg to the PNG, ICO and ICNS files the installers use.
// Run with: npm run icons
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'assets');
const svg = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8');

// At taskbar sizes the door gets a little smaller and the fold a little bigger, so both stay crisp.
function artwork(size) {
  if (size > 32) return svg;
  return svg.replace('M184 44H642L920 322V908', 'M184 24H590L940 374V908').replace('M642 44L920 322H714A72 72 0 0 1 642 250Z', 'M590 24L940 374H660A70 70 0 0 1 590 304Z')
    .replace('A80 80 0 0 1 184 44Z', 'A80 80 0 0 1 184 24Z').replace('A72 72 0 0 1 104 908V124', 'A72 72 0 0 1 84 908V124').replace('A72 72 0 0 1 848 980H720', 'A72 72 0 0 1 868 980H720').replace('980H176A', '980H156A').replace('V124A80 80', 'V124A100 100');
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const render = async (size) => Buffer.from(await win.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = 'data:image/svg+xml;base64,${Buffer.from(artwork(size)).toString('base64')}';
    image.width = image.height = ${size};
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} });
    canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
    return canvas.toDataURL('image/png').split(',')[1];
  })()`), 'base64');

  const images = new Map();
  for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256, 512, 1024]) images.set(size, await render(size));
  fs.writeFileSync(path.join(dir, 'icon.png'), images.get(1024));

  const icoSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + icoSizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(icoSizes.length, 4);
  let offset = header.length;
  icoSizes.forEach((size, i) => {
    const at = 6 + i * 16;
    header[at] = header[at + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(images.get(size).length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += images.get(size).length;
  });
  fs.writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([header, ...icoSizes.map((size) => images.get(size))]));

  const entries = [['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]].map(([type, size]) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(images.get(size).length + 8, 4);
    return Buffer.concat([head, images.get(size)]);
  });
  const body = Buffer.concat(entries);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(path.join(dir, 'icon.icns'), Buffer.concat([head, body]));

  if (process.env.ICON_SHEET) {
    const sheet = await win.webContents.executeJavaScript(`(async () => {
      const list = ${JSON.stringify([...images].filter(([s]) => s <= 256).map(([s, b]) => [s, b.toString('base64')]))};
      const c = Object.assign(document.createElement('canvas'), { width: 760, height: 560 }); const g = c.getContext('2d');
      for (const [row, color] of [[0, '#1b1c1e'], [1, '#f3f3f5']]) { g.fillStyle = color; g.fillRect(0, row * 280, 760, 280); let x = 12;
        for (const [s, b] of list) { const i = new Image(); i.src = 'data:image/png;base64,' + b; await i.decode(); g.drawImage(i, x, row * 280 + 12); x += s + 12; } }
      return c.toDataURL().split(',')[1];
    })()`);
    fs.writeFileSync(process.env.ICON_SHEET, Buffer.from(sheet, 'base64'));
  }
  app.exit(0);
});
