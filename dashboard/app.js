// Token Launch Radar — dashboard logic. No network: all data comes from
// the data.js file the entry program writes beside this page.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) { document.body.textContent = 'Radar data (data.js) failed to load.'; return; }
  var rows = D.rows, meta = D.meta;

  function $(id) { return document.getElementById(id); }
  function fmtMoney(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  }
  function fmtPct(v) {
    if (v === null || v === undefined) return '—';
    var s = (v > 0 ? '+' : '') + v.toFixed(1) + '%';
    return '<span class="' + (v >= 0 ? 'up' : 'down') + '">' + s + '</span>';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Header + stats.
  $('asof').textContent = meta.as_of;
  $('srcDate').textContent = meta.as_of;
  $('modelVer').textContent = meta.model_version;
  var top = rows[0];
  $('heroValue').textContent = fmtMoney(top.implied_value_usd);
  $('heroName').textContent = '#' + top.rank + ' · ' + top.name;
  var watchRows = rows.filter(function (r) { return r.is_watchlist; });
  var stats = [
    [meta.protocols_scanned, 'protocols scanned'],
    [meta.watchlist_size, 'on the watchlist'],
    [meta.board_rows, 'rows on the board'],
    [fmtMoney(watchRows.reduce(function (a, r) { return a + r.tvl_usd; }, 0)), 'watchlist TVL'],
    [meta.global_comp_multiple + '×', 'global comp multiple'],
  ];
  $('stats').innerHTML = stats.map(function (s) {
    return '<div class="stat"><b>' + s[0] + '</b><span>' + s[1] + '</span></div>';
  }).join('');

  // Category filter options, biggest first.
  var cats = {};
  rows.forEach(function (r) { cats[r.category || 'Uncategorised'] = (cats[r.category || 'Uncategorised'] || 0) + 1; });
  Object.keys(cats).sort(function (a, b) { return cats[b] - cats[a]; }).forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c + ' (' + cats[c] + ')';
    $('cat').appendChild(o);
  });

  // Live-token reference table.
  $('liveRows').innerHTML = D.live.map(function (p) {
    return '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.category || '—') + '</td>' +
      '<td class="num">' + fmtMoney(p.tvl_usd) + '</td><td class="num">' + fmtMoney(p.mcap_usd) + '</td>' +
      '<td class="num">' + p.mcap_per_tvl.toFixed(2) + '×</td></tr>';
  }).join('');

  // Category comp table.
  $('compRows').innerHTML = D.category_comps.filter(function (c) { return c.live_count >= 4; }).map(function (c) {
    return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.live_count + '</td>' +
      '<td class="num">' + (c.median_mcap_per_tvl === null ? '—' : c.median_mcap_per_tvl.toFixed(2) + '×') + '</td>' +
      '<td class="num">' + c.comp_multiple.toFixed(2) + '×</td></tr>';
  }).join('');

  var state = { q: '', cat: '', watchOnly: false, sort: 'implied' };

  function filtered() {
    var list = rows.filter(function (r) {
      if (state.watchOnly && !r.is_watchlist) return false;
      if (state.cat && (r.category || 'Uncategorised') !== state.cat) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = state.sort;
    list.sort(function (a, b) {
      if (key === 'tvl') return b.tvl_usd - a.tvl_usd;
      if (key === 'growth') return (b.change_7d || 0) - (a.change_7d || 0);
      if (key === 'age') return (b.age_days || 0) - (a.age_days || 0);
      return a.rank - b.rank;
    });
    return list;
  }

  function render() {
    var list = filtered();
    $('count').textContent = list.length + ' of ' + rows.length + ' rows';
    $('rows').innerHTML = list.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><b>' + esc(r.name) + '</b> ' + (r.is_watchlist ? '<span class="pill watch">watchlist</span>' : '<span class="pill">early</span>') + '<br><span style="color:var(--muted);font-size:12px">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
        '<td class="num">' + fmtMoney(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num"><b>' + fmtMoney(r.implied_value_usd) + '</b></td>' +
        '<td class="num">' + r.comp_multiple.toFixed(2) + '×</td></tr>';
    }).join('');
    document.querySelectorAll('#rows tr').forEach(function (tr) {
      tr.addEventListener('click', function () { showDetail(tr.getAttribute('data-slug')); });
    });
  }

  function showDetail(slug) {
    var r = rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    document.querySelectorAll('#rows tr').forEach(function (tr) {
      tr.classList.toggle('sel', tr.getAttribute('data-slug') === slug);
    });
    var age = r.age_days === null ? 'unknown' : r.age_days + ' days';
    $('detailBody').innerHTML =
      '<div class="card"><h2>#' + r.rank + ' · ' + esc(r.name) + '</h2>' +
      '<p class="sub">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) +
      ' · ' + (r.is_watchlist ? 'on the watchlist' : 'early find, below the watchlist floor') +
      ' · records no token</p>' +
      '<div class="math">' +
      '<div><b>' + fmtMoney(r.tvl_usd) + '</b><span>TVL</span></div>' +
      '<div><b>' + r.comp_multiple.toFixed(2) + '×</b><span>comp multiple</span></div>' +
      '<div><b>' + r.growth_factor.toFixed(2) + '×</b><span>growth (7d ' + (r.change_7d === null ? 'n/a' : r.change_7d.toFixed(1) + '%') + ')</span></div>' +
      '<div><b>' + r.maturity_factor.toFixed(2) + '×</b><span>maturity (' + age + ')</span></div>' +
      '<div><b>' + r.breadth_factor.toFixed(2) + '×</b><span>breadth (' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ')</span></div>' +
      '<div><b>' + fmtMoney(r.implied_value_usd) + '</b><span>implied value</span></div>' +
      '</div>' +
      '<h3>Farm plan — six steps</h3>' +
      '<ol class="farm">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div>';
    $('detail').hidden = false;
    if (location.hash !== '#detail=' + slug) history.replaceState(null, '', '#detail=' + slug);
    $('detail').scrollIntoView({ behavior: 'auto', block: 'start' });
  }

  $('closeDetail').addEventListener('click', function () {
    $('detail').hidden = true;
    history.replaceState(null, '', '#');
    document.querySelectorAll('#rows tr').forEach(function (tr) { tr.classList.remove('sel'); });
  });

  $('q').addEventListener('input', function (e) { state.q = e.target.value.trim(); render(); });
  $('cat').addEventListener('change', function (e) { state.cat = e.target.value; render(); });
  $('watchOnly').addEventListener('change', function (e) { state.watchOnly = e.target.checked; render(); });
  $('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });

  // Deep links: #detail=<slug> opens a protocol, #cat=<category> filters the board.
  function fromHash() {
    var h = location.hash;
    if (h.indexOf('#detail=') === 0) {
      var slug = decodeURIComponent(h.slice(8));
      showDetail(slug);
    } else if (h.indexOf('#cat=') === 0) {
      var cat = decodeURIComponent(h.slice(5));
      state.cat = cat;
      $('cat').value = cat;
      render();
    }
  }
  window.addEventListener('hashchange', fromHash);
  render();
  fromHash();
})();
