import type { PublicItem } from "../timeline";

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

const css = `
*{box-sizing:border-box}
:root{color-scheme:light;background:#f8f3ea;color:#29231d;font-family:"Noto Serif SC","Songti SC",Georgia,serif}
body{margin:0}
a{color:inherit}
header{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:0.85rem max(5vw,1.25rem);border-bottom:1px solid #ded3c4}
header>a{font-size:1.35rem;font-weight:bold;text-decoration:none}
nav{display:flex;gap:1.4rem;font-family:system-ui,sans-serif;font-size:.92rem}
nav a{padding:.55rem 0;text-decoration:none}
nav a:hover,nav a[aria-current]{text-decoration:underline;text-underline-offset:.35em}
main{max-width:76rem;margin:auto;padding:2.4rem max(4vw,1.1rem) 5rem}
h1{font-size:clamp(2rem,7vw,4rem);line-height:1.08;letter-spacing:-.045em;margin:0 0 2rem}
h2{font-size:clamp(1.5rem,4vw,2.4rem);margin:.3rem 0 .7rem}
.chapter{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:clamp(1rem,4vw,3rem);padding:3rem 0;border-top:1px solid #ded3c4}
.chapter:first-of-type{padding-top:1.75rem}.chapter.textual{display:block;max-width:42rem}
.copy{align-self:center;line-height:1.85;overflow-wrap:anywhere}.copy p{white-space:pre-wrap;margin:0 0 1rem}
time,figcaption{font-family:system-ui,sans-serif;font-size:.85rem;color:#625347}
figure{margin:0}.chapter figure+figure{margin-top:1rem}
figcaption{margin-top:.55rem;display:flex;gap:.65rem;flex-wrap:wrap}
.frame{position:relative;overflow:hidden;background:#e7dbca;border-radius:.6rem;line-height:0}
.frame>img{display:block;width:100%;height:auto}
.frame .motion-layer{position:absolute;inset:0;width:100%;height:100%;opacity:0;pointer-events:none;transition:opacity .42s ease-out}
.frame[data-motion]{touch-action:pan-y pinch-zoom}
.hotspot{position:absolute;translate:-50% -50%;display:grid;place-items:center;width:44px;height:44px;cursor:pointer;border:0;background:none;padding:0;color:white}
.hotspot::before{content:"";width:22px;height:22px;border-radius:50%;border:1.5px solid currentColor;background:#27221e77;box-shadow:0 0 0 1px #29231d88;animation:arrive .18s ease-out}
.hotspot::after{content:"";position:absolute;width:4px;height:4px;border-radius:50%;background:currentColor;box-shadow:0 0 2px #29231d}
.hotspot:hover{background:#29231d22;border-radius:50%}
@keyframes arrive{from{opacity:0}to{opacity:1}}
.album{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr));gap:1.4rem}
.album .frame{aspect-ratio:4/3}.album img{height:100%;object-fit:cover}
[hidden]{display:none!important}
@media(max-width:750px){.chapter{grid-template-columns:minmax(0,1fr);padding:1.7rem 0}.copy{grid-row:1}.copy:empty{display:none}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

const browserScript = String.raw`
function activateStory() {
    function showView() {
        const inAlbum = location.hash === "#/album";
        document.getElementById("story")?.toggleAttribute("hidden", inAlbum);
        document.getElementById("album")?.toggleAttribute("hidden", !inAlbum);
        document.querySelectorAll("nav a").forEach((link) => {
            if (link.hash === (inAlbum ? "#/album" : "#/story"))
                link.setAttribute("aria-current", "page");
            else
                link.removeAttribute("aria-current");
        });
        document.title = inAlbum ? "勺子的相册" : "勺子的故事";
    }
    addEventListener("hashchange", showView);
    showView();
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    for (const frame of document.querySelectorAll("[data-motion]")) {
        const overlay = frame.querySelector(".motion-layer");
        const hint = frame.querySelector("button");
        if (!overlay || !hint)
            continue;
        const layer = overlay;
        const button = hint;
        const areaX = Number(frame.dataset.x);
        const areaY = Number(frame.dataset.y);
        const rx = Number(frame.dataset.rx);
        const ry = Number(frame.dataset.ry);
        const angle = Number(frame.dataset.angle) * Math.PI / 180;
        let down;
        let captured = false;
        let timer = 0;
        function blend(level) {
            layer.style.transition = level > 0 ? "none" : "";
            layer.style.opacity = String(level);
            button.style.visibility = captured ? "hidden" : "";
        }
        function reset() {
            down = undefined;
            captured = false;
            blend(0);
        }
        layer.addEventListener("error", () => { layer.hidden = true; button.hidden = true; });
        if (layer.complete && !layer.naturalWidth)
            button.hidden = true;
        button.addEventListener("click", () => {
            if (layer.hidden)
                return;
            clearTimeout(timer);
            blend(reduce.matches ? 0.45 : 1);
            timer = window.setTimeout(reset, reduce.matches ? 130 : 480);
        });
        frame.addEventListener("pointerdown", (event) => {
            if (!event.isPrimary || !layer.complete || layer.hidden || event.target === button || reduce.matches)
                return;
            const rect = frame.getBoundingClientRect();
            const x = ((event.clientX - rect.left) / rect.width - areaX) / rx;
            const y = ((event.clientY - rect.top) / rect.height - areaY) / ry;
            if (Math.hypot(x, y) <= 1)
                down = { id: event.pointerId, x: event.clientX, y: event.clientY };
        });
        frame.addEventListener("pointermove", (event) => {
            if (event.pointerId !== down?.id)
                return;
            const dx = event.clientX - down.x;
            const dy = event.clientY - down.y;
            if (!captured && Math.abs(dy) > Math.abs(dx) + 6 && event.pointerType === "touch")
                return reset();
            if (!captured && Math.hypot(dx, dy) < 7)
                return;
            if (!captured)
                frame.setPointerCapture(event.pointerId);
            captured = true;
            blend(Math.min(1, 0.22 + Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle)) / 36));
        });
        for (const event of ["pointerup", "pointercancel", "lostpointercapture", "pointerleave"]) {
            frame.addEventListener(event, reset);
        }
    }
}
activateStory();
`;

function picture(item: PublicItem, story: boolean, eager = false) {
  const media = escape(item.publicMediaRef ?? "");
  const title = escape(item.title ?? "");
  const date = escape(item.localDate ?? "");
  const motion = story && item.storyMotion;
  const interaction = motion
    ? ` data-motion data-x="${motion.x}" data-y="${motion.y}" data-rx="${motion.rx}" data-ry="${motion.ry}" data-angle="${motion.angle}"` : "";
  const layer = motion ? `<img class="motion-layer" alt="" src="/story-texture/${escape(item.itemId)}.webp" loading="lazy">
    <button class="hotspot" type="button" aria-label="${escape(motion.hint)}" title="${escape(motion.hint)}" style="left:${motion.x * 100}%;top:${motion.y * 100}%"></button>` : "";
  const frame = `<div class="frame"${interaction}><img src="${media}" alt="${title || "勺子的照片"}" ${motion ? 'draggable="false"' : ""} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'}>${layer}</div>`;
  const content = story ? frame : `<a href="/photos/${escape(item.itemId)}">${frame}</a>`;
  return `<figure>${content}${title || date ? `<figcaption>${title ? `<span>${title}</span>` : ""}${date ? `<time datetime="${date}">${date}</time>` : ""}</figcaption>` : ""}</figure>`;
}

export function renderShaozi(items: PublicItem[]) {
  const album = items.filter((item) => item.kind === "photo" && item.publicMediaRef);
  const groups = Map.groupBy(items.filter((item) => item.submissionId), (item) => item.submissionId);
  const chapters: string[] = [];
  for (const group of groups.values()) {
    const photos = group.filter((item) => item.kind === "photo" && item.publicMediaRef).sort((a, b) => a.sortOrder - b.sortOrder);
    if (photos.some((item) => !item.storyReady && !item.hasReplacement)) continue;
    const diaries = group.filter((item) => item.kind === "diary" && item.diaryText).sort((a, b) => a.sortOrder - b.sortOrder);
    if (!photos.length && !diaries.length) continue;
    const illustrations = photos.map((photo, index) => picture(photo, true, chapters.length === 0 && index === 0)).join("");
    chapters.push(`<section class="chapter${photos.length ? "" : " textual"}">${illustrations ? `<div>${illustrations}</div>` : ""}
      <div class="copy">${diaries.map((item) =>
        `${item.localDate ? `<time datetime="${escape(item.localDate)}">${escape(item.localDate)}</time>` : ""}
          ${item.title ? `<h2>${escape(item.title)}</h2>` : ""}<p>${escape(item.diaryText ?? "")}</p>`).join("")}</div>
      </section>`);
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>勺子的故事</title><style>${css}</style></head><body>
    <header><a href="/" aria-label="首页">勺子</a><nav aria-label="主要导航"><a href="#/story">Story</a><a href="#/album">相册</a></nav></header>
    <main><div id="story"><h1>勺子的故事</h1>${chapters.join("") || "<p>故事准备好后会在这里出现。</p>"}</div>
      <div id="album" hidden><h1>勺子的相册</h1>${album.length ? `<div class="album">${album.map((item) => picture(item, false)).join("")}</div>` : "<p>暂无公开照片。</p>"}</div></main>
    <script>${browserScript}</script></body></html>`;
}
