// The watch page as a vertical feed (Shorts / TikTok style): /videos/<id>
// opens on that video and a swipe moves to the next. The page is rendered
// on the server with every slide in it, so it works as plain links before
// the script runs; the script plays whichever slide is on screen, loads only
// it and the next two, and keeps the address bar on the video being watched.
// Always dark: text sits on video, as in every vertical-video app.
import rail from '../tools/videos/rail.cjs';

const esc = rail.esc;

function storyHref(v) {
    if (!v.story) return null;
    const [sport, slug] = v.story.split('/');
    return `/${sport}/stories/${slug}`;
}

function slideHtml(v, first) {
    const media = `/media/${esc(v.id)}`;
    const story = storyHref(v);
    const H = first ? 'h1' : 'h2';
    return `<section class="vf-slide" data-id="${esc(v.id)}" data-title="${esc(v.title)}" aria-label="${esc(v.title)}">
<div class="vf-stage">
<video class="vf-video" playsinline loop width="1080" height="1920" aria-label="${esc(v.title)}"` +
        (first
            ? ` controls preload="metadata" src="${media}.mp4"${v.poster ? ` poster="${media}.jpg"` : ''}`
            : ` muted preload="none" data-src="${media}.mp4"${v.poster ? ` data-poster="${media}.jpg"` : ''}`) +
        `></video>
<button class="vf-tap" type="button" aria-label="Play or pause" hidden></button>
<span class="vf-paused" aria-hidden="true"></span>
<div class="vf-info">
<p class="vf-eyebrow">${esc(rail.SPORT_LABEL[v.sport])} · <time datetime="${esc(v.date)}">${esc(rail.prettyDate(v.date))}</time></p>
<${H} class="vf-title">${esc(v.title)}</${H}>
<p class="vf-actions">${story ? `<a class="vf-btn vf-btn--primary" href="${esc(story)}">Read the story</a>` : ''}` +
        (v.tiktokUrl ? `<a class="vf-btn" href="${esc(v.tiktokUrl)}">On TikTok</a>` : '<a class="vf-btn" href="/follow">Follow on TikTok</a>') +
        `</p>
</div>
<span class="vf-progress" aria-hidden="true"><span></span></span>
</div>
</section>`;
}

export function feedHtml(slides) {
    return `<div class="vf">
<header class="vf-top"><a class="vf-brand" href="/"><img src="/assets/icon.svg" alt="" width="24" height="24">SportStrata</a>` +
        `<span class="vf-top-right"><button class="vf-mute" type="button" aria-pressed="false" hidden>Tap for sound</button><a class="vf-all" href="/videos">All videos</a></span></header>
${slides.map((v, i) => slideHtml(v, i === 0)).join('\n')}
<section class="vf-slide vf-end" aria-label="You're caught up">
<div class="vf-end-inner"><h2>You're caught up</h2><p>Every number in these videos comes from a SportStrata data story, with its source listed there.</p>
<p class="vf-actions"><a class="vf-btn vf-btn--primary" href="/stories">Read the stories</a><a class="vf-btn" href="/videos">All videos</a><a class="vf-btn" href="/follow">Follow on TikTok</a></p></div>
</section>
<nav class="vf-nav" aria-label="Videos"><button type="button" data-vf-go="-1" aria-label="Previous video" hidden>&#8593;</button><button type="button" data-vf-go="1" aria-label="Next video" hidden>&#8595;</button></nav>
</div>`;
}

export const FEED_CSS = `*{box-sizing:border-box;margin:0;padding:0}
[hidden]{display:none!important}
html,body{height:100%;background:#000;color:#fff;font-family:var(--font-sans);-webkit-text-size-adjust:100%}
.vf{height:100dvh;overflow-y:auto;scroll-snap-type:y mandatory;overscroll-behavior-y:contain;scrollbar-width:none}
.vf::-webkit-scrollbar{display:none}
.vf-slide{height:100dvh;scroll-snap-align:start;scroll-snap-stop:always;display:grid;place-items:center;position:relative}
.vf-stage{position:relative;height:100%;aspect-ratio:9/16;max-width:100%;background:#000;overflow:hidden}
@media (max-aspect-ratio:9/16){.vf-stage{height:auto;width:100%}}
.vf-video{display:block;width:100%;height:100%;object-fit:cover;background:#000}
.vf-tap{position:absolute;inset:0;width:100%;height:100%;background:none;border:0;cursor:pointer}
.vf-tap:focus-visible{outline:2px solid var(--accent);outline-offset:-4px}
.vf-paused{display:none;position:absolute;top:50%;left:50%;width:4.5rem;height:4.5rem;margin:-2.25rem 0 0 -2.25rem;border-radius:var(--radius-full);background:rgba(0,0,0,.55);pointer-events:none}
.vf-paused::after{content:"";position:absolute;left:1.75rem;top:1.35rem;border-left:1.5rem solid #fff;border-top:.9rem solid transparent;border-bottom:.9rem solid transparent}
.is-paused .vf-paused{display:block}
.vf-info{position:absolute;left:0;right:0;bottom:0;padding:var(--space-16) var(--space-4) calc(var(--space-6) + env(safe-area-inset-bottom));background:linear-gradient(transparent,rgba(0,0,0,.8));pointer-events:none}
.vf-info a{pointer-events:auto}
.vf-eyebrow{font-size:var(--text-xs);font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:rgba(255,255,255,.8)}
.vf-title{font-size:var(--text-lg);line-height:1.25;font-weight:700;margin-top:var(--space-1);text-shadow:0 1px 3px rgba(0,0,0,.6)}
.vf-actions{display:flex;flex-wrap:wrap;gap:var(--space-2);margin-top:var(--space-3)}
.vf-btn{display:inline-flex;align-items:center;min-height:44px;padding:0 var(--space-4);border-radius:var(--radius-full);border:1px solid rgba(255,255,255,.5);background:rgba(0,0,0,.35);color:#fff;text-decoration:none;font-weight:600;font-size:var(--text-sm)}
.vf-btn--primary{background:var(--accent);border-color:var(--accent);color:var(--bg-base)}
.vf-btn:focus-visible,.vf-top a:focus-visible,.vf-top button:focus-visible,.vf-nav button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.vf-progress{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,.2)}
.vf-progress span{display:block;height:100%;background:#fff;transform-origin:left;transform:scaleX(0)}
.vf-top{position:fixed;top:0;left:0;right:0;z-index:2;display:flex;justify-content:space-between;align-items:center;gap:var(--space-2);padding:calc(var(--space-3) + env(safe-area-inset-top)) var(--space-4) var(--space-3);background:linear-gradient(rgba(0,0,0,.6),transparent)}
.vf-brand{display:inline-flex;align-items:center;gap:var(--space-2);color:#fff;text-decoration:none;font-weight:700;min-height:44px}
.vf-top-right{display:flex;align-items:center;gap:var(--space-2)}
.vf-all,.vf-mute{display:inline-flex;align-items:center;min-height:44px;padding:0 var(--space-3);border-radius:var(--radius-full);border:1px solid rgba(255,255,255,.4);background:rgba(0,0,0,.35);color:#fff;font:inherit;font-size:var(--text-sm);font-weight:600;text-decoration:none;cursor:pointer}
.vf-mute[aria-pressed="false"]{background:#fff;color:#000;border-color:#fff}
.vf-end-inner{max-width:24rem;padding:var(--space-6);text-align:center}
.vf-end-inner h2{font-size:var(--text-2xl)}
.vf-end-inner p{color:rgba(255,255,255,.8);margin-top:var(--space-2)}
.vf-end .vf-actions{justify-content:center}
.vf-nav{display:none}
@media (min-width:800px) and (hover:hover){.vf-nav{display:flex;flex-direction:column;gap:var(--space-2);position:fixed;right:var(--space-6);top:50%;transform:translateY(-50%);z-index:2}
.vf-nav button{width:48px;height:48px;border-radius:var(--radius-full);border:1px solid rgba(255,255,255,.4);background:rgba(255,255,255,.12);color:#fff;font-size:var(--text-xl);cursor:pointer}
.vf-nav button:hover{background:rgba(255,255,255,.25)}
.vf-title{font-size:var(--text-xl)}}`;

// Plain ES5 so it runs in TikTok's and Instagram's in-app browsers.
export const FEED_JS = `(function(){
var feed=document.querySelector('.vf');if(!feed||!('IntersectionObserver' in window))return;
var slides=[].slice.call(feed.querySelectorAll('.vf-slide[data-id]'));
var all=[].slice.call(feed.querySelectorAll('.vf-slide'));
var reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
var muteBtn=document.querySelector('.vf-mute');
var sound=false,current=null;
function vid(s){return s&&s.querySelector('video');}
function load(s){var v=vid(s);if(!v)return;
if(v.getAttribute('data-poster')){v.poster=v.getAttribute('data-poster');v.removeAttribute('data-poster');}
if(v.getAttribute('data-src')){v.src=v.getAttribute('data-src');v.removeAttribute('data-src');v.preload='auto';}}
function setSound(on){sound=on;slides.forEach(function(s){vid(s).muted=!on;});
muteBtn.setAttribute('aria-pressed',on?'true':'false');muteBtn.textContent=on?'Sound on':'Tap for sound';}
function play(s){var v=vid(s);s.classList.remove('is-paused');var p=v.play();
if(p&&p.catch)p.catch(function(){if(!v.muted){setSound(false);v.play().catch(function(){s.classList.add('is-paused');});}else s.classList.add('is-paused');});}
function activate(s){if(current===s)return;
if(current&&vid(current))vid(current).pause();current=s;
if(!s.getAttribute('data-id'))return;
var i=slides.indexOf(s);load(s);load(slides[i+1]);load(slides[i+2]);
if(reduce)s.classList.add('is-paused');else play(s);
var url='/videos/'+s.getAttribute('data-id');
if(location.pathname!==url&&history.replaceState)history.replaceState(null,'',url);
document.title=s.getAttribute('data-title')+' | SportStrata video';
var c=document.querySelector('link[rel=canonical]');if(c)c.href='https://sportstrata.cc'+url;}
function toggle(s){var v=vid(s);if(!v)return;if(v.paused)play(s);else{v.pause();s.classList.add('is-paused');}}
function go(d){var i=all.indexOf(current)+d;if(all[i])all[i].scrollIntoView({behavior:reduce?'auto':'smooth'});}
var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting)activate(e.target);});},{root:feed,threshold:0.6});
slides.forEach(function(s){var v=vid(s);v.removeAttribute('controls');v.muted=true;
var t=s.querySelector('.vf-tap');t.hidden=false;t.addEventListener('click',function(){toggle(s);});
var bar=s.querySelector('.vf-progress span');
v.addEventListener('timeupdate',function(){if(v.duration)bar.style.transform='scaleX('+(v.currentTime/v.duration)+')';});});
all.forEach(function(s){io.observe(s);});
muteBtn.hidden=false;
muteBtn.addEventListener('click',function(){setSound(!sound);if(sound&&current&&vid(current))play(current);});
[].slice.call(document.querySelectorAll('[data-vf-go]')).forEach(function(b){b.hidden=false;
b.addEventListener('click',function(){go(Number(b.getAttribute('data-vf-go')));});});
document.addEventListener('keydown',function(e){if(e.metaKey||e.ctrlKey||e.altKey)return;
var k=e.key,onCtl=e.target&&e.target.closest&&e.target.closest('a,button');
if(k==='ArrowDown'||k==='j'){e.preventDefault();go(1);}
else if(k==='ArrowUp'||k==='k'){e.preventDefault();go(-1);}
else if(k==='m'){muteBtn.click();}
else if(k===' '&&!onCtl){e.preventDefault();toggle(current);}});
})();`;
