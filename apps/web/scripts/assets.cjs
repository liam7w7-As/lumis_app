const { mkdirSync, copyFileSync, cpSync } = require('node:fs');
const path = require('node:path');

function prepareAssets() {
  const mobile = path.resolve(__dirname, '../../mobile/assets');
  const target = path.resolve(__dirname, '../public/brand');
  mkdirSync(target, { recursive: true });
  copyFileSync(path.join(mobile, 'brand/lumis-logo.png'), path.join(target, 'lumis-logo.png'));
  copyFileSync(path.join(mobile, 'brand/lumis-assistant.webp'), path.join(target, 'lumis-assistant.webp'));
  for (const weight of ['Regular', 'Medium', 'SemiBold', 'Bold']) {
    copyFileSync(path.join(mobile, `fonts/Poppins-${weight}.ttf`), path.join(target, `Poppins-${weight}.ttf`));
  }
  copyFileSync(path.join(mobile, 'fonts/Prompt-Regular.ttf'), path.join(target, 'Prompt-Regular.ttf'));
  for (const key of ['facebook','instagram','tiktok','linkedin','web','map']) copyFileSync(path.join(mobile, `pdf/${key}.png`), path.join(target, `${key}.png`));
  const pdf = path.resolve(__dirname, '../public/pdf');
  mkdirSync(pdf, { recursive: true });
  const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'));
  for (const name of ['pdf.mjs','pdf.worker.mjs']) copyFileSync(path.join(pdfjs, 'build', name), path.join(pdf, name));
  for (const name of ['wasm','cmaps','standard_fonts']) cpSync(path.join(pdfjs,name),path.join(pdf,name),{recursive:true});
}
module.exports = { prepareAssets };
