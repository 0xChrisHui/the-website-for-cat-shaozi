import { SITE_IDENTITY } from "@/features/public/site-identity";
import { motionEngineCss, motionEngineScript } from "./motion-engine";
import type { StoryChapter, StoryData, StoryPhoto } from "./model";

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (text: string) => text.replace(/[&<>"']/g, (char) => escapes[char] ?? char);
/** JSON for a script element: nothing in it can close the tag or start a comment. */
const scriptJson = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll("&", "\\u0026");

const css = `
:root{color-scheme:light dark;--bg:#faf7f2;--fg:#2b2622;--muted:#645b52;--line:#e4dccf;--card:#f1ebe0;--accent:#8a4d1f;--accent-fg:#fff;--radius:18px}
@media (prefers-color-scheme:dark){:root{--bg:#1b1815;--fg:#f0eae3;--muted:#b3a89c;--line:#383029;--card:#252019;--accent:#e0a875;--accent-fg:#1b1815}}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:4.5rem}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{animation:none!important;transition:none!important}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.75 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
h1,h2{font-family:var(--public-heading-family,"Songti SC","Noto Serif SC",serif);line-height:1.25;margin:0;font-weight:600}
a{color:var(--accent);text-underline-offset:.2em}a:focus-visible,button:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:6px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
html[data-view=album] #story,html[data-view=story] #album{display:none}
.bar{position:sticky;top:0;z-index:5;display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:.75rem clamp(1rem,4vw,2.5rem);background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
.logo{font:600 1.15rem/1 var(--public-heading-family,"Songti SC","Noto Serif SC",serif);color:var(--fg);text-decoration:none}
.bar nav{display:flex;gap:.25rem}.bar nav a{padding:.5rem .9rem;border-radius:999px;color:var(--fg);text-decoration:none}
.bar nav a[aria-current=page]{background:var(--accent);color:var(--accent-fg)}
main{max-width:1100px;margin:0 auto;padding:0 clamp(1rem,4vw,2.5rem) 5rem}
.cover{display:grid;gap:1.25rem;padding:clamp(2rem,6vw,4.5rem) 0 2rem}
.cover h1{font-size:clamp(2.4rem,7vw,4.5rem)}.lede{margin:0;color:var(--muted);font-size:1.05rem}
.cover-photo{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:var(--radius);background:var(--card)}
@media (max-width:640px){.cover-photo{aspect-ratio:4/5}}
.primary{justify-self:start;padding:.75rem 1.4rem;border-radius:999px;background:var(--accent);color:var(--accent-fg);text-decoration:none;font-weight:600}
.chapter{display:grid;gap:1.1rem;padding:clamp(2.5rem,6vw,4.5rem) 0;border-top:1px solid var(--line)}
.chapter h2{font-size:clamp(1.5rem,3.5vw,2.1rem)}.date{margin:0;color:var(--muted);font-size:.95rem;letter-spacing:.04em}
.text{max-width:38rem}.text p{margin:0 0 1.1em;white-space:pre-line}
.shots{display:grid;gap:1.25rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));align-items:start}
figure{margin:0}figure img{display:block;width:100%;height:auto;border-radius:var(--radius);background:var(--card)}
figcaption{margin-top:.5rem;color:var(--muted);font-size:.9rem}
.empty{padding:4rem 1rem;text-align:center;color:var(--muted);background:var(--card);border-radius:var(--radius);display:grid;gap:.75rem;justify-items:center}
.empty h2{color:var(--fg)}
.album-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:.75rem 1.5rem;padding:clamp(2rem,5vw,3.5rem) 0 1.5rem}
.album-head h1{font-size:clamp(2rem,5vw,3rem)}.count{margin:0;color:var(--muted)}
.grid{list-style:none;margin:0;padding:0;display:grid;gap:.75rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,11rem),1fr))}
.tile{display:block;width:100%;padding:0;border:0;border-radius:14px;overflow:hidden;background:var(--card);cursor:pointer;aspect-ratio:1}
.tile img{width:100%;height:100%;object-fit:cover;display:block}
dialog{width:min(96vw,60rem);max-height:94vh;padding:1rem;border:1px solid var(--line);border-radius:var(--radius);background:var(--bg);color:var(--fg)}
dialog::backdrop{background:rgb(0 0 0/.7)}dialog img{max-height:70vh;width:100%;object-fit:contain}
.viewer-actions{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:1rem}
.viewer-actions button{padding:.6rem 1.1rem;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--fg);font:inherit;cursor:pointer;min-height:2.75rem}
`;

const script = `
(function(){
  var root=document.documentElement, album=document.getElementById('album'), story=document.getElementById('story');
  var data=JSON.parse(document.getElementById('album-data').textContent);
  var titles=JSON.parse(document.getElementById('page-titles').textContent);
  var viewer=document.getElementById('viewer'), img=viewer.querySelector('img'), cap=viewer.querySelector('figcaption'), index=0;
  var diary=viewer.querySelector('.viewer-diary'), diaryTitle=diary.querySelector('h2'), diaryText=diary.querySelector('.text');
  var links=document.querySelectorAll('.bar nav a');
  function sync(focus){
    var isAlbum=location.hash==='#/album';
    root.dataset.view=isAlbum?'album':'story'; document.title=isAlbum?titles.album:titles.story;
    for(var i=0;i<links.length;i++){ var on=(links[i].getAttribute('href')==='#/album')===isAlbum; if(on) links[i].setAttribute('aria-current','page'); else links[i].removeAttribute('aria-current'); }
    if(focus){ var h=(isAlbum?album:story).querySelector('h1'); if(h) h.focus({preventScroll:false}); }
  }
  function show(next){
    if(!data.length) return; index=(next+data.length)%data.length; var p=data[index];
    img.src=p.src; img.alt=p.alt; cap.textContent=[p.dateLabel,p.title].filter(Boolean).join(' · ');
    var writing=p.albumDiary;
    diary.hidden=!writing;
    diaryTitle.textContent=writing?.title ? '日记 · '+writing.title : '日记';
    diaryText.replaceChildren(...(writing?.paragraphs ?? []).map(function(text){
      var paragraph=document.createElement('p'); paragraph.textContent=text; return paragraph;
    }));
  }
  album.addEventListener('click',function(e){
    var tile=e.target.closest('.tile'); if(!tile) return; show(Number(tile.dataset.index)); viewer.showModal();
  });
  viewer.addEventListener('click',function(e){
    var a=e.target.closest('button'); if(!a) { if(e.target===viewer) viewer.close(); return; }
    if(a.dataset.step) show(index+Number(a.dataset.step)); else viewer.close();
  });
  viewer.addEventListener('keydown',function(e){ if(e.key==='ArrowLeft') show(index-1); if(e.key==='ArrowRight') show(index+1); });
  window.addEventListener('hashchange',function(){ sync(true); });
  sync(false);
})();
`;

function photoFigure(photo: StoryPhoto, eager: boolean) {
  const caption = photo.title ? `<figcaption>${esc(photo.title)}</figcaption>` : "";
  if (photo.motion) {
    const image = `<img src="${esc(photo.src)}" alt="${esc(photo.alt)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
    const hotspot = `<button class="hotspot" type="button" aria-label="${esc(photo.motion.hint)}"><span class="hint" aria-hidden="true">${esc(photo.motion.hint)}</span></button>`;
    return `<figure class="motion" data-motion="${esc(JSON.stringify(photo.motion))}"><div class="stage">${image}<canvas aria-hidden="true"></canvas>${hotspot}</div>${caption}</figure>`;
  }
  return `<figure><img src="${esc(photo.src)}" alt="${esc(photo.alt)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">${caption}</figure>`;
}

function chapterHtml(chapter: StoryChapter, index: number) {
  const date = chapter.date && chapter.dateLabel
    ? `<p class="date"><time datetime="${esc(chapter.date)}">${esc(chapter.dateLabel)}</time></p>` : "";
  const heading = `<h2 id="h-${index + 1}"${chapter.title ? "" : ' class="sr-only"'}>${esc(chapter.label)}</h2>`;
  const text = chapter.paragraphs.length
    ? `<div class="text">${chapter.paragraphs.map((paragraph) => `<p>${esc(paragraph)}</p>`).join("")}</div>` : "";
  const shots = chapter.photos.length
    ? `<div class="shots">${chapter.photos.map((photo) => photoFigure(photo, false)).join("")}</div>` : "";
  return `<article class="chapter" id="c-${index + 1}" aria-labelledby="h-${index + 1}">${date}${heading}${text}${shots}</article>`;
}

export function renderStoryDocument(data: StoryData): string {
  const { storyTitle, albumTitle, catName, emptyStory, emptyAlbum } = SITE_IDENTITY;
  const diaryCount = data.chapters.filter((chapter) => chapter.paragraphs.length).length;
  const photoCount = data.chapters.reduce((count, chapter) => count + chapter.photos.length, 0);
  const lede = data.chapters.length ? `<p class="lede">${diaryCount} 篇日记 · ${photoCount} 张照片</p>` : "";
  const cover = data.cover
    ? `<img class="cover-photo" src="${esc(data.cover.src)}" alt="${esc(data.cover.alt)}" fetchpriority="high" decoding="async">` : "";
  const start = data.chapters.length ? '<a class="primary" href="#c-1">开始翻阅</a>' : "";
  const body = data.chapters.length
    ? data.chapters.map(chapterHtml).join("")
    : `<section class="empty" aria-labelledby="empty-title"><h2 id="empty-title">${esc(emptyStory)}</h2><p>新的照片和日记整理好后会出现在这里。</p><a href="#/album">去相册看看</a></section>`;
  const tiles = data.album.map((photo, index) =>
    `<li><button class="tile" type="button" data-index="${index}"><img src="${esc(photo.src)}" alt="${esc(photo.alt)}" loading="lazy" decoding="async"></button></li>`).join("");
  const albumBody = data.album.length
    ? `<ul class="grid">${tiles}</ul>`
    : `<p class="empty">${esc(emptyAlbum)}</p>`;
  const preload = data.cover ? `<link rel="preload" as="image" href="${esc(data.cover.src)}" fetchpriority="high">` : "";

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(storyTitle)}</title>
${preload}
<style>${css}${motionEngineCss}</style>
<script>document.documentElement.dataset.view=location.hash==='#/album'?'album':'story';</script>
</head>
<body>
<header class="bar">
<a class="logo" href="/" aria-label="首页">${esc(catName)}</a>
<nav aria-label="主导航"><a href="#/">故事</a><a href="#/album">相册</a></nav>
</header>
<main id="main">
<div id="story">
<section class="cover" aria-labelledby="story-title">
<h1 id="story-title" tabindex="-1">${esc(storyTitle)}</h1>
${lede}${cover}${start}
</section>
${body}
</div>
<div id="album">
<div class="album-head"><h1 id="album-title" tabindex="-1">${esc(albumTitle)}</h1>${data.album.length ? `<p class="count">共 ${data.album.length} 张</p>` : ""}</div>
${albumBody}
</div>
</main>
<dialog id="viewer" aria-label="照片大图">
<figure><img alt="" src="data:,"><figcaption></figcaption></figure>
<div class="viewer-actions"><button type="button" data-step="-1">上一张</button><button type="button" data-step="1">下一张</button><button type="button">关闭</button></div>
<section class="viewer-diary" hidden><h2></h2><div class="text"></div></section>
</dialog>
<script type="application/json" id="album-data">${scriptJson(data.album)}</script>
<script type="application/json" id="page-titles">${scriptJson({ story: storyTitle, album: albumTitle })}</script>
<script>${script}</script>
<script>${motionEngineScript}</script>
</body>
</html>`;
}
