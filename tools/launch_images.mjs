// Draws the picture iPhones show while the app opens, one for each screen size, and lists them in index.html.
// Needs Playwright. Run it after changing the icon or the background colors.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');

const SIZES = [[375, 667, 2], [414, 896, 2], [375, 812, 3], [390, 844, 3], [393, 852, 3], [402, 874, 3], [414, 896, 3], [420, 912, 3], [428, 926, 3], [430, 932, 3], [440, 956, 3]];
const GROUND = {light: '#ffffff', dark: '#080a09'}, root = new URL('../', import.meta.url), icon = await readFile(new URL('icons/icon.svg', root), 'utf8');
await mkdir(new URL('icons/launch/', root), {recursive: true});
const browser = await chromium.launch(), lines = [];
for (const [size, name] of [[180, 'apple-touch-icon'], [192, 'icon-192'], [512, 'icon-512']]) {
  const page = await browser.newPage({viewport: {width: size, height: size}});
  await page.setContent(`<body style="margin:0">${icon}</body>`);
  await page.screenshot({path: new URL(`icons/${name}.png`, root).pathname});
  await page.close();
}
for (const [w, h, dpr] of SIZES) {
  const page = await browser.newPage({viewport: {width: w, height: h}, deviceScaleFactor: dpr});
  for (const [look, ground] of Object.entries(GROUND)) {
    await page.setContent(`<body style="margin:0;height:100vh;display:grid;place-items:center;background:${ground}"><div style="width:92px;height:92px;border-radius:22px;overflow:hidden">${icon}</div>`);
    const file = `icons/launch/${w}x${h}@${dpr}-${look}.png`;
    await page.screenshot({path: new URL(file, root).pathname});
    lines.push(`<link rel="apple-touch-startup-image" href="${file}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait) and (prefers-color-scheme: ${look})">`);
  }
  await page.close();
}
await browser.close();
const page = new URL('index.html', root), html = (await readFile(page, 'utf8')).replace(/<link rel="apple-touch-startup-image".*\n/g, '');
await writeFile(page, html.replace(/(<link rel="apple-touch-icon".*\n)/, `$1${lines.join('\n')}\n`));
