// /admin/videos — the owner's video studio (D-225). A plain page: it holds no
// secret and lists nothing until the owner types the admin key, which stays in
// this tab's sessionStorage and goes out only as the X-Admin-Key header to
// /api/admin/videos. Downloads are the original uploaded bytes, no watermark,
// named sportstrata-<id>.mp4.
const PAGE = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Video studio | SportStrata admin</title>
<link rel="icon" href="/assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/css/variables.css">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg-base);color:var(--text-primary);font-family:var(--font-sans);line-height:1.45}
main{max-width:80rem;margin:0 auto;padding:var(--space-6) var(--space-4) var(--space-16)}
h1{font-size:var(--text-2xl);font-weight:700}
.sub{color:var(--text-secondary);font-size:var(--text-sm);margin-top:var(--space-1)}
button,input,select,textarea{font:inherit;color:inherit}
.btn{min-height:40px;padding:0 var(--space-3);border:1px solid var(--border-mid);border-radius:var(--radius);background:var(--bg-surface);cursor:pointer;font-weight:600;font-size:var(--text-sm)}
.btn:hover{border-color:var(--accent)}
.btn--primary{background:var(--accent);border-color:var(--accent);color:var(--text-on-accent)}
.btn--danger{color:var(--color-loss)}
.btn:disabled{opacity:.5;cursor:default}
input[type=text],input[type=password],input[type=url],select,textarea{min-height:40px;padding:0 var(--space-3);border:1px solid var(--border-mid);border-radius:var(--radius);background:var(--bg-surface)}
textarea{padding:var(--space-2) var(--space-3);min-height:6rem;width:100%}
.row{display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center}
.bar{position:sticky;top:0;z-index:2;background:var(--bg-base);padding:var(--space-3) 0;border-bottom:1px solid var(--border-default);margin:var(--space-4) 0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(15rem,1fr));gap:var(--space-4)}
.card{border:1px solid var(--border-default);border-radius:var(--radius);background:var(--bg-surface);overflow:hidden;display:flex;flex-direction:column}
.card.sel{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.thumb{position:relative;aspect-ratio:9/16;max-height:22rem;background:var(--bg-raised);cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:var(--text-sm)}
.thumb img{width:100%;height:100%;object-fit:cover}
.thumb input{position:absolute;top:var(--space-2);left:var(--space-2);width:22px;height:22px;accent-color:var(--accent)}
.body{padding:var(--space-3);display:grid;gap:var(--space-2);flex:1}
.title{font-weight:600;font-size:var(--text-sm)}
.tags{display:flex;flex-wrap:wrap;gap:var(--space-1)}
.tag{font-size:var(--text-2xs);font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:2px 6px;border-radius:var(--radius);border:1px solid var(--border-mid);color:var(--text-secondary)}
.tag--footage{color:var(--color-pts);border-color:currentColor}
.tag--public{color:var(--color-win);border-color:currentColor}
.tag--posted{color:var(--accent);border-color:currentColor}
.meta{font-size:var(--text-xs);color:var(--text-muted)}
.acts{display:flex;flex-wrap:wrap;gap:var(--space-1)}
.acts .btn{min-height:34px;font-size:var(--text-xs)}
.status{min-height:1.4em;font-size:var(--text-sm);color:var(--text-secondary)}
.err{color:var(--color-error)}
dialog{margin:auto;border:1px solid var(--border-mid);border-radius:var(--radius);background:var(--bg-surface);color:var(--text-primary);padding:var(--space-4);max-width:min(36rem,94vw)}
dialog::backdrop{background:rgba(0,0,0,.6)}
dialog video{max-height:78vh;max-width:100%;display:block;margin:0 auto;background:#000}
.form{display:grid;gap:var(--space-3);min-width:min(30rem,88vw)}
.form label{display:grid;gap:var(--space-1);font-size:var(--text-sm);font-weight:600}
.hint{font-size:var(--text-xs);color:var(--text-muted);font-weight:400}
.hidden{display:none!important}
</style>
</head>
<body>
<main>
<h1>Video studio</h1>
<p class="sub">Data videos are rendered from published stories. Footage clips are private: they are never served on the public site.</p>

<form id="login" class="row" style="margin-top:var(--space-6)">
<input id="key" type="password" placeholder="Admin key" autocomplete="current-password" required style="min-width:18rem">
<button class="btn btn--primary">Open studio</button>
</form>

<section id="app" class="hidden">
<div class="bar row">
<select id="filter" aria-label="Filter">
<option value="todo">Not posted yet</option>
<option value="all">All videos</option>
<option value="data">Data videos</option>
<option value="footage">Footage clips</option>
<option value="posted">Posted</option>
<option value="archived">Archived</option>
</select>
<button class="btn" id="selAll" type="button">Select all shown</button>
<button class="btn btn--primary" id="dlSel" type="button" disabled>Download selected</button>
<button class="btn" id="capSel" type="button" disabled>Copy captions</button>
<button class="btn" id="upload" type="button">Upload a clip</button>
<button class="btn" id="refresh" type="button">Refresh</button>
<button class="btn" id="logout" type="button">Lock</button>
<span class="status" id="status" role="status"></span>
</div>
<div class="grid" id="grid"></div>
</section>
</main>

<dialog id="player"><video id="pv" controls playsinline></video><div class="row" style="margin-top:var(--space-3);justify-content:flex-end"><button class="btn" id="pclose" type="button">Close</button></div></dialog>

<dialog id="up">
<form class="form" id="upform" method="dialog">
<strong>Upload a clip</strong>
<label>Video file (mp4)<input type="file" id="uf" accept="video/mp4" required></label>
<label>Title<input type="text" id="ut" maxlength="140" required></label>
<label>Kind<select id="uk"><option value="footage">Footage (private, download only)</option><option value="data">Data video (I own every frame)</option></select></label>
<label>Sport<select id="us"><option value="">—</option><option>nfl</option><option>ncaaf</option><option>nba</option><option>ncaab</option><option>mlb</option><option>wnba</option></select></label>
<label>Source link <span class="hint">where the footage came from, for your records</span><input type="url" id="usrc" placeholder="https://"></label>
<label>Caption<textarea id="uc" maxlength="2200"></textarea></label>
<div class="row" style="justify-content:flex-end"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn btn--primary" id="ugo" value="ok">Upload</button></div>
</form>
</dialog>

<script>
(function () {
  var API = '/api/admin/videos';
  var KEY_STORE = 'ss_admin_key';
  var videos = [], selected = new Set(), thumbs = {};
  var $ = function (id) { return document.getElementById(id); };
  function key() { try { return sessionStorage.getItem(KEY_STORE) || ''; } catch (_) { return ''; } }
  function setKey(k) { try { k ? sessionStorage.setItem(KEY_STORE, k) : sessionStorage.removeItem(KEY_STORE); } catch (_) {} }
  function status(msg, bad) { var s = $('status'); s.textContent = msg || ''; s.className = 'status' + (bad ? ' err' : ''); }
  function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ 'X-Admin-Key': key() }, opts.headers || {});
    return fetch(API + path, opts).then(function (r) {
      if (r.status === 401) { setKey(''); show(false); throw new Error('Wrong key'); }
      return r;
    });
  }
  function jsonOrThrow(r) { return r.json().then(function (b) { if (!r.ok) throw new Error((b && (b.problems || []).join('; ')) || (b && b.error) || ('HTTP ' + r.status)); return b; }); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function show(on) { $('login').classList.toggle('hidden', on); $('app').classList.toggle('hidden', !on); }

  function load() {
    status('Loading…');
    return api('').then(jsonOrThrow).then(function (b) { videos = b.videos || []; render(); status(videos.length + ' video' + (videos.length === 1 ? '' : 's')); })
      .catch(function (e) { status(e.message, true); });
  }

  function visible() {
    var f = $('filter').value;
    return videos.filter(function (v) {
      if (f === 'all') return v.status !== 'archived';
      if (f === 'archived') return v.status === 'archived';
      if (f === 'posted') return v.status === 'posted';
      if (f === 'data' || f === 'footage') return v.kind === f && v.status !== 'archived';
      return v.status === 'ready';
    });
  }

  function syncBar() {
    var n = selected.size;
    $('dlSel').disabled = !n; $('capSel').disabled = !n;
    $('dlSel').textContent = n ? 'Download selected (' + n + ')' : 'Download selected';
  }

  function loadThumb(v, box) {
    if (!v.posterBytes) { box.insertBefore(el('span', null, v.bytes ? 'Preview' : 'No file yet'), box.firstChild); return; }
    var put = function (url) { var img = el('img'); img.alt = ''; img.src = url; box.insertBefore(img, box.firstChild); };
    if (thumbs[v.id]) return put(thumbs[v.id]);
    api('/' + v.id + '/poster').then(function (r) { return r.ok ? r.blob() : null; })
      .then(function (b) { if (b) { thumbs[v.id] = URL.createObjectURL(b); put(thumbs[v.id]); } }).catch(function () {});
  }

  function render() {
    var grid = $('grid'); grid.textContent = '';
    var list = visible();
    if (!list.length) { grid.appendChild(el('p', 'sub', 'Nothing here.')); }
    list.forEach(function (v) {
      var card = el('article', 'card' + (selected.has(v.id) ? ' sel' : ''));
      var box = el('div', 'thumb');
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = selected.has(v.id); cb.setAttribute('aria-label', 'Select ' + v.title);
      cb.addEventListener('click', function (e) { e.stopPropagation(); cb.checked ? selected.add(v.id) : selected.delete(v.id); card.classList.toggle('sel', cb.checked); syncBar(); });
      box.appendChild(cb);
      box.addEventListener('click', function () { if (v.bytes) preview(v); });
      loadThumb(v, box);
      card.appendChild(box);
      var body = el('div', 'body');
      body.appendChild(el('div', 'title', v.title));
      var tags = el('div', 'tags');
      tags.appendChild(el('span', 'tag' + (v.kind === 'footage' ? ' tag--footage' : ''), v.kind));
      tags.appendChild(el('span', 'tag' + (v.visibility === 'public' ? ' tag--public' : ''), v.visibility));
      tags.appendChild(el('span', 'tag' + (v.status === 'posted' ? ' tag--posted' : ''), v.status));
      if (v.sport) tags.appendChild(el('span', 'tag', v.sport));
      body.appendChild(tags);
      var bits = [v.date, v.durationSec ? Math.round(v.durationSec) + 's' : '', v.bytes ? (v.bytes / 1048576).toFixed(1) + ' MB' : 'no file'].filter(Boolean);
      body.appendChild(el('div', 'meta', bits.join(' · ')));
      var acts = el('div', 'acts');
      function act(label, fn, cls) { var b = el('button', 'btn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; b.addEventListener('click', fn); acts.appendChild(b); return b; }
      act('Download', function () { download([v]); }, 'btn--primary').disabled = !v.bytes;
      act('Copy caption', function () { copy(v.caption || v.title); });
      act(v.status === 'posted' ? 'Edit TikTok link' : 'Mark posted', function () { markPosted(v); });
      if (v.kind === 'data') act(v.visibility === 'public' ? 'Hide from site' : 'Show on site', function () { patch(v, { visibility: v.visibility === 'public' ? 'private' : 'public' }); });
      if (v.visibility === 'public' && v.kind === 'data') { var a = el('a', 'btn', 'View page'); a.href = '/videos/' + v.id; a.target = '_blank'; a.rel = 'noopener'; a.style.display = 'inline-flex'; a.style.alignItems = 'center'; acts.appendChild(a); }
      act(v.status === 'archived' ? 'Unarchive' : 'Archive', function () { patch(v, { status: v.status === 'archived' ? 'ready' : 'archived' }); });
      act('Delete', function () { if (confirm('Delete "' + v.title + '" for good?')) api('/' + v.id, { method: 'DELETE' }).then(jsonOrThrow).then(function () { selected.delete(v.id); load(); }).catch(function (e) { status(e.message, true); }); }, 'btn--danger');
      body.appendChild(acts);
      if (v.sourceUrl) { var s = el('a', 'meta', 'Source'); s.href = v.sourceUrl; s.target = '_blank'; s.rel = 'noopener noreferrer'; body.appendChild(s); }
      card.appendChild(body);
      grid.appendChild(card);
    });
    syncBar();
  }

  function patch(v, fields) {
    return api('/' + v.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) })
      .then(jsonOrThrow).then(function () { return load(); }).catch(function (e) { status(e.message, true); });
  }

  function markPosted(v) {
    var url = prompt('TikTok link for "' + v.title + '"\\n(https://www.tiktok.com/@account/video/123…). Leave blank to just mark it posted.', v.tiktokUrl || '');
    if (url === null) return;
    url = url.trim().split('?')[0];
    patch(v, url ? { tiktokUrl: url, status: 'posted' } : { status: 'posted' });
  }

  function copy(text) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { status('Caption copied'); }, function () { prompt('Copy the caption:', text); });
  }

  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function download(list) {
    list = list.filter(function (v) { return v.bytes; });
    var i = 0;
    function next() {
      if (i >= list.length) { status(list.length > 1 ? 'Downloaded ' + list.length + ' videos' : 'Downloaded'); return; }
      var v = list[i++];
      status('Downloading ' + i + ' of ' + list.length + ': ' + v.title);
      return api('/' + v.id + '/file').then(function (r) { if (!r.ok) throw new Error('Download failed: ' + v.title); return r.blob(); })
        .then(function (b) { saveBlob(b, 'sportstrata-' + v.id + '.mp4'); return new Promise(function (res) { setTimeout(res, 600); }); })
        .then(next).catch(function (e) { status(e.message, true); });
    }
    next();
  }

  function preview(v) {
    status('Loading preview…');
    api('/' + v.id + '/file').then(function (r) { return r.blob(); }).then(function (b) {
      var pv = $('pv'); if (pv.src) URL.revokeObjectURL(pv.src); pv.src = URL.createObjectURL(b); $('player').showModal(); pv.play().catch(function () {}); status('');
    }).catch(function (e) { status(e.message, true); });
  }

  function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60); }

  $('login').addEventListener('submit', function (e) { e.preventDefault(); setKey($('key').value.trim()); $('key').value = ''; show(true); load(); });
  $('logout').addEventListener('click', function () { setKey(''); videos = []; selected.clear(); show(false); });
  $('refresh').addEventListener('click', load);
  $('filter').addEventListener('change', render);
  $('selAll').addEventListener('click', function () { visible().forEach(function (v) { if (v.bytes) selected.add(v.id); }); render(); });
  $('dlSel').addEventListener('click', function () { download(videos.filter(function (v) { return selected.has(v.id); })); });
  $('capSel').addEventListener('click', function () { copy(videos.filter(function (v) { return selected.has(v.id); }).map(function (v) { return v.title + '\\n' + (v.caption || ''); }).join('\\n\\n———\\n\\n')); });
  $('pclose').addEventListener('click', function () { var pv = $('pv'); pv.pause(); $('player').close(); });
  $('upload').addEventListener('click', function () { $('upform').reset(); $('up').showModal(); });
  $('up').addEventListener('close', function () {
    if ($('up').returnValue !== 'ok') return;
    var f = $('uf').files[0]; if (!f) return;
    var today = new Date().toISOString().slice(0, 10);
    var kind = $('uk').value;
    var id = (kind === 'footage' ? 'clip-' : 'video-') + today + '-' + (slug($('ut').value) || 'untitled') + '-' + Math.random().toString(36).slice(2, 6);
    var meta = { kind: kind, visibility: 'private', title: $('ut').value.trim(), caption: $('uc').value, date: today };
    if ($('us').value) meta.sport = $('us').value;
    if ($('usrc').value.trim() && kind === 'footage') meta.sourceUrl = $('usrc').value.trim();
    status('Uploading ' + f.name + '…');
    api('/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) }).then(jsonOrThrow)
      .then(function () { return api('/' + id + '/file', { method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: f }); }).then(jsonOrThrow)
      .then(function () { status('Uploaded'); return load(); })
      .catch(function (e) { status(e.message, true); });
  });

  if (key()) { show(true); load(); }
})();
</script>
</body>
</html>`;

export function onRequestGet() {
    return new Response(PAGE, {
        headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'x-robots-tag': 'noindex, nofollow',
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'no-referrer',
        },
    });
}
