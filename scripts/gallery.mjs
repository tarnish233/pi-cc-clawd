import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { load } from "../tests/helpers.mjs";

const { SPRITE_NAMES, FOOTER_MAX_CANVAS_ROWS, spriteMetadata, spriteFrame, spriteFrameMs } = await load("sprite-catalog.ts");
const { encodeRgbaPng } = await load("png.ts");
const { CLAWD_COLUMNS, CLAWD_ROWS, STAGE_ROWS, SOURCE_COLUMNS, SOURCE_ROWS } = await load("sprite.ts");

// A representative 1:2 terminal cell, the same aspect and stage fit as Kitty.
const cell = { w: 9, h: 18 };
const width = CLAWD_COLUMNS * cell.w;
const footerHeight = CLAWD_ROWS * cell.h;
const bodyScale = Math.min(width / SOURCE_COLUMNS, footerHeight / SOURCE_ROWS);
const clips = SPRITE_NAMES.map(name => {
	const meta = spriteMetadata(name);
	const stage = meta.height > FOOTER_MAX_CANVAS_ROWS;
	const rows = stage ? STAGE_ROWS : CLAWD_ROWS;
	const frames = Array.from({ length: meta.frameCount }, (_, i) => {
		const png = encodeRgbaPng(spriteFrame(name, i).pixels, width, rows * cell.h, stage ? bodyScale : undefined);
		return [png.toString("base64"), spriteFrameMs(meta, i)];
	});
	return { name, origin: meta.origin, category: meta.category, rows, frames, url: meta.url, clawd400: meta.clawd400 };
});

const data = JSON.stringify(clips).replaceAll("<", "\\u003c");
const escaped = file => readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const output = resolve(process.argv[2] ?? resolve(tmpdir(), "pi-cc-clawd-gallery.html"));
writeFileSync(output, `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>pi-cc-clawd · 动画图库</title>
<style>
:root{color-scheme:dark;font:16px system-ui;background:#1b1e21;color:#ece5df}body{max-width:1000px;margin:2rem auto;padding:0 1rem}
h1{margin-bottom:.35rem}p,small{color:#aba5a1}a{color:#e7a58f}input,select,button{font:inherit;border:1px solid #61636c;border-radius:6px;padding:.4em .65em;background:#262a2e;color:inherit}
.controls{display:flex;flex-wrap:wrap;gap:.6rem;align-items:baseline;margin:1rem 0}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:.75rem}
article{border:1px solid #393d41;border-radius:9px;padding:.65rem;display:grid;gap:.45rem}article[hidden]{display:none}article strong{overflow-wrap:anywhere}
.frame{display:flex;align-items:flex-end;justify-content:center;height:72px;border-bottom:1px solid #3a4248;background:#22272c}.frame img{image-rendering:pixelated}
footer{display:flex;flex-wrap:wrap;gap:.5em;align-items:center}button{cursor:pointer}code{color:#e7a58f}pre{white-space:pre-wrap;color:#aba5a1}
</style>
<h1>pi-cc-clawd · 动画图库</h1>
<p>一次只播放一个动画。Pi 中可用 <code>/clawd play 动画名</code>，或按 Clawd 400 的原名和编号播放，例如 <code>/clawd play #200</code>。</p>
<div class="controls"><input id="query" type="search" aria-label="搜索动画" placeholder="搜索名称、类别或编号">
<select id="origin" aria-label="素材来源"><option value="">全部来源</option><option value="official">官方</option><option value="community">社区</option><option value="original">原创</option></select>
<small id="count" role="status"></small></div>
<main></main>
<p>社区素材：<a href="https://github.com/khiqwq/clawd-400">Clawd 400 by 风花叶</a>（<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>），以及 <a href="https://github.com/Tespera/clawd-crab">Tespera</a> 的 Reading 和 Sign。Clawd 角色及官方素材归 Anthropic。</p>
<details><summary>素材署名与许可全文</summary><pre>${escaped("../NOTICE")}

${escaped("../assets/LICENSE-TESPERA.txt")}</pre></details>
<script type="application/json" id="clips">${data}</script>
<script>
const clips = JSON.parse(document.querySelector('#clips').textContent);
const [query, origin, count, grid] = ['#query', '#origin', '#count', 'main'].map(id => document.querySelector(id));
const labels = { official: '官方', community: '社区', original: '原创' };
const sourceNumber = source => '#' + String(source.id).padStart(3, '0');
let playing;
function stop() {
  if (!playing) return;
  clearTimeout(playing.timer);
  playing.button.textContent = '播放';
  playing.img.src = playing.poster;
  playing = undefined;
}
function make(tag, text, parent) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  parent.appendChild(node);
  return node;
}
const cards = clips.map(clip => {
  const card = make('article', null, grid);
  const frame = make('div', null, card); frame.className = 'frame';
  const img = make('img', null, frame); img.width = ${width}; img.height = clip.rows * ${cell.h};
  img.alt = clip.name;
  make('strong', clip.name, card);
  make('small', labels[clip.origin] + ' · ' + clip.category + ' · 8×' + clip.rows, card);
  if (clip.clawd400) make('small', sourceNumber(clip.clawd400) + ' · ' + clip.clawd400.slug, card);
  const controls = make('footer', null, card);
  const button = make('button', '播放', controls); button.type = 'button';
  if (clip.url) {
    const link = make('a', '来源', controls); link.href = clip.url; link.target = '_blank'; link.rel = 'noreferrer';
  }
  const png = frameIndex => 'data:image/png;base64,' + clip.frames[frameIndex][0];
  const poster = png(Math.floor(clip.frames.length / 2));
  img.src = poster;
  button.addEventListener('click', () => {
    const toggling = playing?.button === button;
    stop();
    if (toggling) return;
    playing = { img, button, poster, timer: undefined };
    button.textContent = '暂停';
    let i = 0;
    const draw = () => {
      img.src = png(i);
      const delay = clip.frames[i][1];
      i = (i + 1) % clip.frames.length;
      playing.timer = setTimeout(draw, delay);
    };
    draw();
  });
  return card;
});
function filter() {
  stop();
  const term = query.value.trim().toLowerCase();
  let shown = 0;
  for (const [i, clip] of clips.entries()) {
    const { name, category, clawd400 } = clip;
    const keywords = [name, category, ...(clawd400 ? [clawd400.slug, sourceNumber(clawd400), '#' + clawd400.id] : [])];
    const matches = (!origin.value || clip.origin === origin.value) && keywords.some(value => value.toLowerCase().includes(term));
    cards[i].hidden = !matches;
    if (matches) shown++;
  }
  count.textContent = shown + ' / ' + clips.length + ' 组';
}
query.addEventListener('input', filter); origin.addEventListener('change', filter); filter();
</script>
</html>
`);
console.log(`Saved ${clips.length} animations: ${output}`);
