// src/app.html に部品を埋め込んで public/index.html（公開する1ファイル）を作る
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');
const parts = { ICONS: 'src/icons.js', CARDS: 'src/cards.js', ENGINE: 'src/engine.js', NET: 'src/net.js' };
let out = read('src/app.html');
for (const [k, f] of Object.entries(parts)) {
  const code = read(f);
  if (/<\/script/i.test(code)) throw new Error(f + ' に </script が含まれています');
  const mark = '/*__' + k + '__*/';
  if (out.split(mark).length !== 2) throw new Error('テンプレートの ' + mark + ' が1つではありません');
  out = out.replace(mark, () => code);
}
fs.mkdirSync(path.join(__dirname, 'public'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'public', 'index.html'), out);
console.log('built public/index.html (' + out.length + ' chars)');
