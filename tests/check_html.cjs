// 公開ファイルの検査: 外部参照なし・script の構文
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const bad = html.match(/\s(src|href)=["']?(https?:)?\/\/[^"'\s>]+/gi) || [];
if (bad.length) { console.error('外部参照があります:', bad); process.exit(1); }
if (/@import|url\(\s*["']?https?:/i.test(html)) { console.error('CSS に外部参照があります'); process.exit(1); }
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (scripts.length !== 5) { console.error('script の数が想定と違います: ' + scripts.length); process.exit(1); }
scripts.forEach((s, i) => new vm.Script(s, { filename: 'script' + i }));
console.log('check_html: OK（外部参照なし、script ' + scripts.length + ' 個の構文OK）');
