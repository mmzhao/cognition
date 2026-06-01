/**
 * The entire frontend: one self-contained HTML page served at `GET /`.
 * It polls `GET /api/state` every few seconds and renders three tables, and
 * posts to `POST /api/repos` to register a repo. No build step, no deps.
 *
 * The embedded script avoids backticks so it can live inside this template string.
 */
export const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Cognition — Devin issue tracker</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 14px/1.5 system-ui, sans-serif; margin: 2rem; max-width: 1100px; }
  h1 { font-size: 1.4rem; }
  h2 { font-size: 1.05rem; margin-top: 2rem; }
  table { border-collapse: collapse; width: 100%; margin-top: .5rem; }
  th, td { text-align: left; padding: .4rem .6rem; border-bottom: 1px solid #8884; }
  th { font-weight: 600; }
  code { font-family: ui-monospace, monospace; }
  .pill { padding: .1rem .5rem; border-radius: 999px; font-size: .8rem; border: 1px solid #8886; }
  .muted { color: #8889; }
  form { margin-top: .5rem; display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; }
  input { padding: .35rem .5rem; font: inherit; }
  button { padding: .35rem .8rem; font: inherit; cursor: pointer; }
  button:disabled { opacity: .5; cursor: default; }
  a { color: inherit; }
  #controls { margin: .75rem 0; display: flex; gap: .5rem; align-items: center; }
  td input { padding: .2rem .35rem; font: inherit; }
  td button { padding: .2rem .5rem; font: inherit; }
  .reply { width: 11rem; }
  .rowact, .repoact { display: inline-flex; gap: .3rem; align-items: center; flex-wrap: wrap; }
  td.actions { white-space: nowrap; }
</style>
</head>
<body>
<h1>Devin issue tracker <span id="updated" class="muted"></span></h1>

<div id="controls">
  <button id="poll-now" type="button">Poll now</button>
  <button id="toggle-auto" type="button">Auto-poll: …</button>
  <span id="poll-status" class="muted"></span>
</div>

<h2>Sessions</h2>
<table><thead><tr><th>Repo</th><th>Issue</th><th>Status</th><th>PR</th><th>Last message</th><th>Actions</th></tr></thead>
<tbody id="sessions"></tbody></table>

<h2>Repos</h2>
<form id="add-repo">
  <input name="owner" placeholder="owner" required />
  <input name="name" placeholder="repo" required />
  <input name="max" type="number" min="1" placeholder="max concurrent" required style="width:9rem" />
  <button type="submit">Add repo</button>
  <span id="add-error" style="color:#c33"></span>
</form>
<table><thead><tr><th>Repo</th><th>Running / Max</th><th>Enabled</th><th>Last polled</th><th>Actions</th></tr></thead>
<tbody id="repos"></tbody></table>

<h2>Issues</h2>
<table><thead><tr><th>Repo</th><th>Issue</th><th>Title</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead>
<tbody id="issues"></tbody></table>

<script>
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
function gh(o,n){ return 'https://github.com/' + o + '/' + n; }
function when(t){ return t ? new Date(t).toLocaleString() : '—'; }
function pill(s){ return '<span class="pill">' + esc(s) + '</span>'; }
function trunc(s,n){ s = String(s); return s.length > n ? s.slice(0,n) + '…' : s; }
// One friendly label per session, collapsing our status + Devin's raw status_detail.
function sessionLabel(s){
  if (s.archived) return s.status === 'completed' ? 'Merged' : 'Closed';
  switch (s.status) {
    case 'running': return 'Working';
    case 'awaiting_review': return 'Awaiting review';
    case 'blocked': return 'Needs input';
    case 'failed': return 'Failed';
    case 'completed': return 'Merged';
    default: return s.status;
  }
}
function prLink(s){
  return s.pr_number != null
    ? '<a href="' + gh(s.owner, s.name) + '/pull/' + s.pr_number + '" target="_blank" rel="noopener">#' + s.pr_number + (s.pr_state ? ' (' + esc(s.pr_state) + ')' : '') + '</a>'
    : '<span class="muted">—</span>';
}
function statusPill(s){
  var raw = s.status + (s.status_detail ? ' / ' + s.status_detail : '');
  return '<span class="pill" title="' + esc(raw) + '">' + esc(sessionLabel(s)) + '</span>';
}
function lastMsg(s){
  return s.last_message
    ? '<span title="' + esc(s.last_message) + '">' + esc(trunc(s.last_message, 80)) + '</span>'
    : '<span class="muted">—</span>';
}

var latestPolling = { autoPoll: true, polling: false };

function render(state){
  document.getElementById('updated').textContent = '· updated ' + new Date().toLocaleTimeString();

  latestPolling = state.polling || latestPolling;
  document.getElementById('toggle-auto').textContent =
    'Auto-poll: ' + (latestPolling.autoPoll ? 'ON' : 'OFF');
  document.getElementById('poll-status').textContent =
    latestPolling.polling ? 'polling…' : '';

  document.getElementById('repos').innerHTML = state.repos.map(function(r){
    var actions = '<span class="repoact" data-id="' + esc(r.id) + '" data-enabled="' + (r.enabled ? '1' : '0') + '">'
      + '<button data-action="toggle">' + (r.enabled ? 'Disable' : 'Enable') + '</button>'
      + '<input class="maxin" type="number" min="1" value="' + r.max_concurrent_sessions + '" style="width:4rem" />'
      + '<button data-action="setmax">Save</button>'
      + '<button data-action="remove">Remove</button></span>';
    return '<tr><td><a href="' + gh(r.owner, r.name) + '" target="_blank" rel="noopener">' + esc(r.owner + '/' + r.name) + '</a></td>'
      + '<td>' + r.running + ' / ' + r.max_concurrent_sessions + '</td>'
      + '<td>' + (r.enabled ? 'yes' : 'no') + '</td>'
      + '<td class="muted">' + when(r.last_polled_at) + '</td>'
      + '<td class="actions">' + actions + '</td></tr>';
  }).join('') || '<tr><td colspan="5" class="muted">No repos yet — add one above.</td></tr>';

  document.getElementById('issues').innerHTML = state.issues.map(function(i){
    var url = gh(i.owner, i.name) + '/issues/' + i.external_id;
    var actions = i.retryable
      ? '<span class="issueact" data-id="' + esc(i.id) + '"><button data-action="retry">Retry</button></span>'
      : '<span class="muted">—</span>';
    return '<tr><td>' + esc(i.owner + '/' + i.name) + '</td>'
      + '<td><a href="' + url + '" target="_blank" rel="noopener">#' + esc(i.external_id) + '</a></td>'
      + '<td>' + esc(i.title) + '</td>'
      + '<td>' + pill(i.status) + '</td>'
      + '<td class="muted">' + when(i.updated_at) + '</td>'
      + '<td class="actions">' + actions + '</td></tr>';
  }).join('') || '<tr><td colspan="6" class="muted">No issues yet.</td></tr>';

  document.getElementById('sessions').innerHTML = state.sessions.map(function(s){
    var actions = '<a href="' + esc(s.devin_url) + '" target="_blank" rel="noopener">open</a>';
    if (!s.archived) {
      actions += ' <span class="rowact" data-id="' + esc(s.id) + '">'
        + '<button data-action="archive">Archive</button></span>';
    }
    return '<tr><td>' + esc(s.owner + '/' + s.name) + '</td>'
      + '<td>#' + esc(s.external_id) + '</td>'
      + '<td>' + statusPill(s) + '</td>'
      + '<td>' + prLink(s) + '</td>'
      + '<td>' + lastMsg(s) + '</td>'
      + '<td class="actions">' + actions + '</td></tr>';
  }).join('') || '<tr><td colspan="6" class="muted">No sessions yet.</td></tr>';
}

function refresh(){
  fetch('/api/state').then(function(r){ return r.json(); }).then(render).catch(function(){});
}

document.getElementById('poll-now').addEventListener('click', function(){
  var btn = this;
  btn.disabled = true;
  fetch('/api/poll', { method: 'POST' })
    .then(function(){ refresh(); })
    .catch(function(){})
    .then(function(){ setTimeout(function(){ btn.disabled = false; }, 1000); });
});

document.getElementById('toggle-auto').addEventListener('click', function(){
  fetch('/api/polling', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: !latestPolling.autoPoll })
  }).then(function(r){ return r.json(); })
    .then(function(s){ latestPolling = s; refresh(); })
    .catch(function(){});
});

document.getElementById('add-repo').addEventListener('submit', function(e){
  e.preventDefault();
  var f = e.target;
  document.getElementById('add-error').textContent = '';
  fetch('/api/repos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      owner: f.owner.value.trim(),
      name: f.name.value.trim(),
      max_concurrent_sessions: Number(f.max.value)
    })
  }).then(function(r){
    if (!r.ok) { return r.json().then(function(j){ throw new Error(j.error || 'failed'); }); }
    f.reset(); refresh();
  }).catch(function(err){ document.getElementById('add-error').textContent = err.message; });
});

// Session row actions (delegated: the tbody persists across re-renders).
document.getElementById('sessions').addEventListener('click', function(e){
  var btn = e.target.closest('button'); if (!btn) return;
  var wrap = btn.closest('.rowact'); if (!wrap) return;
  if (btn.getAttribute('data-action') === 'archive') {
    if (!confirm('Archive this session? Devin stops responding to its PR, and the PR is closed if still open.')) return;
    btn.disabled = true;
    fetch('/api/sessions/' + wrap.getAttribute('data-id') + '/archive', { method: 'POST' })
      .then(function(){ refresh(); })
      .catch(function(){})
      .then(function(){ btn.disabled = false; });
  }
});

// Issue row actions (Retry, shown only when the issue's latest session is archived).
document.getElementById('issues').addEventListener('click', function(e){
  var btn = e.target.closest('button'); if (!btn) return;
  var wrap = btn.closest('.issueact'); if (!wrap) return;
  if (btn.getAttribute('data-action') === 'retry') {
    if (!confirm('Retry this issue? A fresh Devin session will start next cycle.')) return;
    btn.disabled = true;
    fetch('/api/issues/' + wrap.getAttribute('data-id') + '/rerun', { method: 'POST' })
      .then(function(){ refresh(); })
      .catch(function(){})
      .then(function(){ btn.disabled = false; });
  }
});

// Repo row actions.
function patchRepo(id, body){
  fetch('/api/repos/' + id, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }).then(function(r){ if (!r.ok) throw new Error(); refresh(); })
    .catch(function(){ alert('update failed'); });
}
document.getElementById('repos').addEventListener('click', function(e){
  var btn = e.target.closest('button'); if (!btn) return;
  var wrap = btn.closest('.repoact'); if (!wrap) return;
  var id = wrap.getAttribute('data-id');
  var action = btn.getAttribute('data-action');
  if (action === 'toggle') {
    patchRepo(id, { enabled: wrap.getAttribute('data-enabled') !== '1' });
  } else if (action === 'setmax') {
    var v = Number(wrap.querySelector('.maxin').value);
    if (v >= 1) patchRepo(id, { max_concurrent_sessions: v });
  } else if (action === 'remove') {
    if (!confirm('Remove this repo? Its issues/sessions are deleted and live Devin sessions archived.')) return;
    fetch('/api/repos/' + id, { method: 'DELETE' }).then(function(){ refresh(); }).catch(function(){});
  }
});

refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>`;
