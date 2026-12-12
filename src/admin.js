// Dashboard admin ala phpMyAdmin/Mongo Compass — satu file HTML,
// tanpa aset eksternal, tanpa framework. JS murni + fetch ke REST API.
export function landingHtml (storeKind = 'memory') {
  return '<!doctype html><html lang="id"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>json-server modern</title>' +
    '<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0}' +
    '.card{max-width:560px;padding:2rem}a{color:#38bdf8}code{background:#1e293b;padding:.15rem .4rem;border-radius:.35rem}</style></head><body>' +
    '<main class="card"><h1>json-server modern</h1>' +
    '<p>Store aktif: <code>' + storeKind + '</code></p>' +
    '<p>REST API di <code>/api/:collection</code> — dashboard di <a href="/admin">/admin</a>, ' +
    'export database di <a href="/db">/db</a>, status di <a href="/health">/health</a>.</p>' +
    '<p>Kirim request dengan header <code>Accept: application/json</code> ke <code>/</code> untuk mendapatkan seluruh database dalam format JSON.</p>' +
    '</main></body></html>'
}

export function dashboardHtml () {
  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Admin — json-server modern</title>
<style>
:root{--bg:#0f172a;--panel:#111c33;--line:#24314d;--txt:#e2e8f0;--dim:#94a3b8;--acc:#38bdf8;--ok:#34d399;--bad:#f87171}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--txt)}
header{display:flex;gap:.75rem;align-items:center;padding:.8rem 1.2rem;border-bottom:1px solid var(--line);flex-wrap:wrap}
header h1{font-size:1.05rem;margin:0}header .sp{flex:1}
button,input,select,textarea{background:#1e293b;color:var(--txt);border:1px solid var(--line);border-radius:.5rem;padding:.45rem .7rem;font:inherit}
button{cursor:pointer}button:hover{border-color:var(--acc)}button.primary{background:#0369a1;border-color:#0369a1}
button.danger{background:#7f1d1d;border-color:#7f1d1d}button.small{padding:.25rem .55rem;font-size:.85rem}
.layout{display:grid;grid-template-columns:260px 1fr;min-height:calc(100vh - 57px)}
aside{border-right:1px solid var(--line);padding:1rem;overflow:auto}
aside h2{font-size:.85rem;text-transform:uppercase;color:var(--dim);letter-spacing:.05em}
aside .col{display:flex;justify-content:space-between;width:100%;text-align:left;margin:.25rem 0;background:transparent}
aside .col.active{background:#1e293b;border-color:var(--acc)}
.badge{background:#1e293b;border-radius:999px;padding:.05rem .5rem;font-size:.8rem;color:var(--dim)}
main{padding:1.2rem;overflow:auto}table{border-collapse:collapse;width:100%;font-size:.92rem}
th,td{border-bottom:1px solid var(--line);padding:.5rem .6rem;text-align:left;vertical-align:top;word-break:break-word}
th{color:var(--dim);font-weight:600}tr:hover td{background:#16223d}
.toolbar{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin-bottom:1rem}
.toolbar .sp{flex:1}.muted{color:var(--dim);font-size:.9rem}code{background:#1e293b;padding:.1rem .35rem;border-radius:.3rem}
dialog{background:var(--panel);color:var(--txt);border:1px solid var(--line);border-radius:.8rem;width:min(640px,94vw)}
dialog::backdrop{background:rgba(0,0,0,.6)}dialog label{display:block;margin:.7rem 0 .25rem;color:var(--dim)}
dialog input,dialog textarea{width:100%}#toast{position:fixed;right:1rem;bottom:1rem;background:#14532d;border:1px solid var(--ok);padding:.6rem 1rem;border-radius:.6rem;display:none}
#toast.err{background:#7f1d1d;border-color:var(--bad)}
@media(max-width:760px){.layout{grid-template-columns:1fr}aside{border-right:0;border-bottom:1px solid var(--line)}}
</style>
</head>
<body>
<header>
  <h1>&#128451; Admin &mdash; json-server modern</h1>
  <span class="badge" id="storeBadge">…</span>
  <span class="sp"></span>
  <input id="apiKey" type="password" placeholder="API key master (opsional)" size="20">
  <span id="authLoggedOut">
    <input id="adminUser" placeholder="Username admin" size="13">
    <input id="adminPass" type="password" placeholder="Password admin" size="15">
    <button id="loginBtn" class="primary">Login</button>
  </span>
  <span id="authLoggedIn" hidden>
    <span class="badge" id="authName"></span>
    <button id="logoutBtn">Logout</button>
  </span>
  <button id="exportBtn" title="Unduh seluruh database JSON">Export</button>
  <label class="small" style="cursor:pointer">Import <input id="importFile" type="file" accept=".json,application/json" hidden></label>
</header>
<div class="layout">
  <aside>
    <h2>Collections</h2>
    <div id="colList"></div>
    <div style="display:flex;gap:.4rem;margin-top:.8rem">
      <input id="newCol" placeholder="nama_collection" style="flex:1;min-width:0">
      <button id="addColBtn" class="primary">+ Buat</button>
    </div>
    <p class="muted" id="stats"></p>
  </aside>
  <main>
    <div class="toolbar">
      <strong id="colTitle">Pilih collection</strong>
      <span class="sp"></span>
      <input id="search" placeholder="Cari… (_search)" size="20">
      <button id="prevBtn" class="small">&larr; Prev</button>
      <span class="muted" id="pageInfo"></span>
      <button id="nextBtn" class="small">Next &rarr;</button>
      <button id="newBtn" class="primary">+ Record baru</button>
      <button id="dropBtn" class="danger">Drop collection</button>
    </div>
    <div id="tableWrap"><p class="muted">Belum ada collection dipilih.</p></div>
    <p class="muted">Tips: klik cell untuk menyalin JSON baris. Edit membuka form field; nilai JSON (object/array) ditulis sebagai JSON text.</p>
  </main>
</div>

<dialog id="editor">
  <h3 id="editorTitle" style="margin-top:0">Record</h3>
  <div id="fields"></div>
  <label>JSON lengkap (menimpa form di atas bila diisi)</label>
  <textarea id="jsonText" rows="7" spellcheck="false" placeholder='Kosongkan untuk memakai form di atas, atau isi JSON lengkap, mis. {"name": "Andi", "age": 29}'></textarea>
  <div style="display:flex;gap:.5rem;justify-content:flex-end;margin-top:1rem">
    <button id="cancelBtn">Batal</button>
    <button id="saveBtn" class="primary">Simpan</button>
  </div>
</dialog>
<div id="toast"></div>

<script>
var state = { collections: [], current: null, page: 1, limit: 20, meta: null, editing: null, docs: [] };
var $ = function (id) { return document.getElementById(id) };
function esc (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
function key () { return localStorage.getItem('apiKey') || '' }
function headers (json) {
  var h = {};
  if (key()) h['x-api-key'] = key();
  if (json) h['Content-Type'] = 'application/json';
  return h;
}
function toast (msg, isErr) {
  var t = $('toast'); t.textContent = msg; t.className = isErr ? 'err' : ''; t.style.display = 'block';
  setTimeout(function () { t.style.display = 'none' }, 3200);
}
async function api (path, opts) {
  opts = opts || {};
  var res = await fetch(path, { method: opts.method || 'GET', headers: headers(!!opts.body), body: opts.body ? JSON.stringify(opts.body) : undefined });
  var data = null;
  try { data = await res.json() } catch (e) {}
  if (!res.ok) throw new Error((data && (data.error || data.message)) || ('HTTP ' + res.status));
  return data;
}
var storeName = '';
async function loadCollections () {
  var data = await api('/api');
  storeName = data.store || '';
  $('storeBadge').textContent = 'store: ' + storeName;
  state.collections = data.collections || [];
  var total = state.collections.reduce(function (a, c) { return a + c.count }, 0);
  $('stats').textContent = state.collections.length + ' collection, ' + total + ' dokumen.';
  var wrap = $('colList'); wrap.innerHTML = '';
  state.collections.forEach(function (c) {
    var b = document.createElement('button');
    b.className = 'col' + (c.name === state.current ? ' active' : '');
    b.innerHTML = '<span>' + esc(c.name) + '</span><span class="badge">' + c.count + '</span>';
    b.onclick = function () { select(c.name) };
    wrap.appendChild(b);
  });
  if (!state.current && state.collections.length) select(state.collections[0].name);
}
function select (name) { state.current = name; state.page = 1; loadCollections().then(loadDocs) }
async function loadDocs () {
  if (!state.current) return;
  $('colTitle').textContent = state.current;
  var q = $('search').value.trim();
  var path = '/api/' + encodeURIComponent(state.current) + '?_page=' + state.page + '&_limit=' + state.limit + (q ? '&_search=' + encodeURIComponent(q) : '');
  var data = await api(path);
  state.docs = data.data || []; state.meta = data.meta || {};
  $('pageInfo').textContent = 'halaman ' + (state.meta.page || 1) + '/' + (state.meta.pages || 1) + ' — ' + (state.meta.total || 0) + ' baris';
  renderTable();
}
function renderTable () {
  var wrap = $('tableWrap');
  if (!state.docs.length) { wrap.innerHTML = '<p class="muted">Tidak ada dokumen. Klik "+ Record baru".</p>'; return; }
  var cols = [];
  state.docs.forEach(function (d) { Object.keys(d).forEach(function (k) { if (cols.indexOf(k) < 0 && cols.length < 10) cols.push(k) }) });
  var html = '<table><thead><tr>' + cols.map(function (c) { return '<th>' + esc(c) + '</th>' }).join('') + '<th>Aksi</th></tr></thead><tbody>';
  state.docs.forEach(function (d, i) {
    html += '<tr>';
    cols.forEach(function (c) {
      var v = d[c];
      html += '<td title="' + esc(JSON.stringify(v)) + '">' + esc(typeof v === 'object' && v !== null ? JSON.stringify(v) : v) + '</td>';
    });
    html += '<td style="white-space:nowrap"><button class="small" data-edit="' + i + '">Edit</button> <button class="small danger" data-del="' + i + '">Hapus</button></td></tr>';
  });
  html += '</tbody></table>';
  wrap.innerHTML = html;
  wrap.querySelectorAll('[data-edit]').forEach(function (b) { b.onclick = function () { openEditor(state.docs[+b.dataset.edit]) } });
  wrap.querySelectorAll('[data-del]').forEach(function (b) {
    b.onclick = async function () {
      var d = state.docs[+b.dataset.del];
      if (!confirm('Hapus dokumen id=' + d.id + '?')) return;
      try { await api('/api/' + encodeURIComponent(state.current) + '/' + encodeURIComponent(d.id), { method: 'DELETE' }); toast('Terhapus'); loadCollections().then(loadDocs) }
      catch (e) { toast(e.message, true) }
    };
  });
}
function coerce (raw) {
  var t = raw.trim();
  if (t === '' ) return '';
  if (t[0] === '{' || t[0] === '[') { try { return JSON.parse(t) } catch (e) { return raw } }
  if (t === 'true') return true; if (t === 'false') return false; if (t === 'null') return null;
  var n = Number(t);
  return (t !== '' && Number.isFinite(n) && String(n) === t) ? n : raw;
}
function openEditor (doc) {
  state.editing = doc || null;
  $('editorTitle').textContent = doc ? ('Edit record id=' + doc.id) : 'Record baru';
  var keys = {};
  state.docs.forEach(function (d) { Object.keys(d).forEach(function (k) { keys[k] = true }) });
  if (doc) Object.keys(doc).forEach(function (k) { keys[k] = true });
  delete keys.createdAt; delete keys.updatedAt;
  var fields = $('fields'); fields.innerHTML = '';
  Object.keys(keys).forEach(function (k) {
    var lab = document.createElement('label'); lab.textContent = k;
    var inp = document.createElement('input');
    inp.name = k; inp.value = doc && k in doc ? (typeof doc[k] === 'object' ? JSON.stringify(doc[k]) : doc[k]) : '';
    if (k === 'id') inp.disabled = !!doc;
    inp.oninput = function () { $('jsonText').value = '' };
    fields.appendChild(lab); fields.appendChild(inp);
  });
  $('jsonText').value = doc ? JSON.stringify(doc, null, 2) : '';
  $('editor').showModal();
}
async function saveEditor () {
  var body = {};
  try {
    var jt = $('jsonText').value.trim();
    if (jt) { body = JSON.parse(jt) }
    else {
      $('fields').querySelectorAll('input').forEach(function (i) { if (i.name) body[i.name] = coerce(i.value) });
      if (state.editing && state.editing.id != null) body.id = state.editing.id;
      else if (body.id === '') delete body.id;
    }
  } catch (e) { toast('JSON tidak valid: ' + e.message, true); return }
  try {
    if (state.editing) await api('/api/' + encodeURIComponent(state.current) + '/' + encodeURIComponent(state.editing.id), { method: 'PATCH', body: body });
    else await api('/api/' + encodeURIComponent(state.current), { method: 'POST', body: body });
    $('editor').close(); toast('Tersimpan'); loadCollections().then(loadDocs);
  } catch (e) { toast(e.message, true) }
}
$('saveBtn').onclick = saveEditor;
$('cancelBtn').onclick = function () { $('editor').close() };
$('newBtn').onclick = function () { if (state.current) openEditor(null); else toast('Buat collection dulu', true) };
$('addColBtn').onclick = async function () {
  var name = $('newCol').value.trim(); if (!name) return;
  try { await api('/api/_collections', { method: 'POST', body: { name: name } }); $('newCol').value = ''; select(name); toast('Collection dibuat') }
  catch (e) { toast(e.message, true) }
};
$('dropBtn').onclick = async function () {
  if (!state.current || !confirm('Drop collection "' + state.current + '" beserta isinya?')) return;
  try { await api('/api/_collections/' + encodeURIComponent(state.current), { method: 'DELETE' }); state.current = null; $('tableWrap').innerHTML = '<p class="muted">Collection di-drop.</p>'; loadCollections() }
  catch (e) { toast(e.message, true) }
};
$('prevBtn').onclick = function () { if (state.page > 1) { state.page--; loadDocs() } };
$('nextBtn').onclick = function () { if (state.meta && state.page < state.meta.pages) { state.page++; loadDocs() } };
var searchTimer;
$('search').oninput = function () { clearTimeout(searchTimer); searchTimer = setTimeout(function () { state.page = 1; loadDocs() }, 300) };
$('apiKey').value = key();
$('apiKey').onchange = function () { localStorage.setItem('apiKey', this.value.trim()); loadCollections() };
$('exportBtn').onclick = async function () {
  try {
    var db = await api('/db');
    var blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'database.json'; a.click();
  } catch (e) { toast(e.message, true) }
};
$('importFile').onchange = async function () {
  var f = this.files[0]; if (!f) return;
  try {
    var data = JSON.parse(await f.text());
    await api('/api/_import', { method: 'POST', body: { mode: 'replace', data: data } });
    toast('Import berhasil'); state.current = null; loadCollections();
  } catch (e) { toast(e.message, true) }
  this.value = '';
};
async function checkMe () {
  try {
    var res = await fetch('/api/_auth/me');
    if (!res.ok) throw new Error('unauthorized');
    var me = await res.json();
    if (!me.authConfigured) { $('authLoggedOut').hidden = true; $('authLoggedIn').hidden = true; localStorage.removeItem('adminAuthed'); return true; }
    $('authLoggedOut').hidden = true;
    $('authLoggedIn').hidden = false;
    $('authName').textContent = (((me.user && me.user.username) || 'admin') + ' (via ' + (me.via || '') + ')');
    localStorage.setItem('adminAuthed', '1');
    return true;
  } catch (e) {
    $('authLoggedOut').hidden = false;
    $('authLoggedIn').hidden = true;
    localStorage.removeItem('adminAuthed');
    return false;
  }
}
$('loginBtn').onclick = async function () {
  try {
    var res = await fetch('/api/_auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('adminUser').value.trim(), password: $('adminPass').value }) });
    var data = await res.json().catch(function () { return {} });
    if (!res.ok) throw new Error(data.error || 'Login gagal');
    $('adminPass').value = '';
    toast('Login berhasil sebagai ' + (data.user && data.user.username));
    await checkMe();
    loadCollections().then(loadDocs);
  } catch (e) { toast(e.message, true) }
};
$('adminPass').onkeydown = function (e) { if (e.key === 'Enter') $('loginBtn').click() };
$('logoutBtn').onclick = async function () {
  try { await fetch('/api/_auth/logout', { method: 'POST' }) } catch (e) {}
  localStorage.removeItem('adminAuthed');
  location.reload();
};
checkMe().then(function () { return loadCollections() }).then(loadDocs).catch(function (e) { toast(e.message, true) });
</script>
</body>
</html>`
}
