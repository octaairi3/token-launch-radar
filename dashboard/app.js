// Launch Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board with search, category / chain / watchlist filters and sortable
// columns, a per-protocol detail view with the fitted model's arithmetic, the size curve
// against its held-out peers and the costed farm plan, a live-token view set apart from the
// ranking, and the model's evidence: its fitted terms and the two held-out tests that kept
// them. No network: every byte it shows is in data.js, and the farm plans are the very
// strings board.json carries, rendered, not re-derived.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', wl: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return Math.max(0, Math.round(days)) + ' days';
  }
  function fmtMult(n) { return 'x' + Number(n).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0'); }
  function fmtOdds(n) { return Math.round(n * 100) + '%'; }
  function fmtSignedUsd(n) { return (n < 0 ? '-' : '+') + fmtUsd(Math.abs(n)); }
  function peersWord(n) { return n === 1 ? '1 peer' : n + ' peers'; }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }
  function svgEl(tag, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') node.textContent = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('wl') === '1') state.wl = true;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.wl) params.set('wl', '1');
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.wl && !r.on_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'value') { av = a.launch_value_usd; bv = b.launch_value_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { text: 'Launch Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index, frozen' }),
        el('span', { text: 'Model ' + DATA.model_version })
      )
    );
  }

  function integrityStrip() {
    var L = DATA.lanes;
    var items = [
      [L.total + ' protocols scanned', 'every one accounted for'],
      [L.ranked + ' ranked pre-token', L.watchlist_covered + ' / ' + L.watchlist_size + ' watchlist covered'],
      [L.live_set_aside + ' live tokens set aside', DATA.summary.value_peers + ' of them price the model'],
      [L.product_set_aside + ' products set aside', 'wrapped, staked, bridged, exchanges'],
      ['Self-check: ' + L.ranked + ' + ' + L.live_set_aside + ' + ' + L.product_set_aside + ' = ' + L.total, 'lanes sum to the snapshot']
    ];
    return el('div', { class: 'strip', 'aria-label': 'Snapshot integrity' },
      items.map(function (it) {
        return el('div', { class: 'strip-item' }, el('b', { text: it[0] }), el('span', { text: it[1] }));
      })
    );
  }

  function lede() {
    var h1 = el('h1', null,
      DATA.board_size + ' pre-token protocols, ranked by ',
      el('em', { text: 'implied value' }),
      '.'
    );
    return el('section', { class: 'lede' },
      el('div', null,
        h1,
        el('p', { text: 'Every protocol here records no token on DefiLlama. The board prices the token each may one day issue in two fitted moves: a launch value from what the market pays per TVL dollar for live tokens of the same size and category, stepped down by launch odds from the peers\u2019 record \u2014 how often protocols like this one already carry a token. Both models are fitted on this snapshot at run time, and every term survived two held-out tests printed below. An implied value is this model\u2019s claim, never a promise, and it never says a token will exist.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.lanes.watchlist_covered + ' / ' + DATA.lanes.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Rows ranked' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Pricing peers fitted' }), el('b', { text: String(DATA.summary.value_peers) })),
        el('div', { class: 'fact' }, el('span', { text: 'Odds peers fitted' }), el('b', { text: String(DATA.summary.odds_peers) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Uncategorised'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSelect = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSelect.addEventListener('change', function () { state.category = catSelect.value; writeHash(); render(); });
    var chainSelect = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; writeHash(); render(); });
    var wlBox = el('input', { type: 'checkbox', id: 'wl', 'aria-label': 'Watchlist only' });
    if (state.wl) wlBox.setAttribute('checked', 'checked');
    wlBox.addEventListener('change', function () { state.wl = wlBox.checked; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token board', onclick: function () { state.tab = 'pre-token'; writeHash(); render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live tokens', onclick: function () { state.tab = 'live'; writeHash(); render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSelect),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSelect),
      el('div', { class: 'field check' }, wlBox, el('label', { class: 'lab', for: 'wl', text: 'Watchlist only' })),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'View' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? visibleRows().length + ' of ' + DATA.board_size + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' \u25bc' : ' \u25b2' }) : null
      )
    );
  }

  function verdictChip(v) {
    return el('span', { class: 'verdict v-' + v.toLowerCase(), text: v });
  }

  function boardTable() {
    var list = sortedRows(visibleRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or widen the filters to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.wl = false; writeHash(); render(); } })
      ));
    }
    var max = 0;
    list.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; });
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var badge = r.on_watchlist
        ? el('span', { class: 'badge wl', text: 'Watchlist' })
        : el('span', { class: 'badge early', text: 'Early' });
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', null, r.name, badge),
          el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'chain unrecorded') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtUsd(r.launch_value_usd) }),
        el('td', { class: 'num', text: fmtOdds(r.launch_odds) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round((r.implied_value_usd / (max || 1)) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, verdictChip(r.verdict))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols by implied value: launch value stepped down by three-year launch odds. Select any row for its fitted arithmetic, its place on the size curve and its costed farm plan.' }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Rank' }),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('value', 'Launch value'),
            sortHeader('odds', 'Odds 3y'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Verdict' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' \u00b7 ' + (r.symbol || 'token live') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_usd && r.tvl_usd ? fmtMult(r.mcap_usd / r.tvl_usd) : 'n/a' }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Set aside, not ranked: these protocols already trade, so their market cap is a fact, not a model. The ' + DATA.summary.value_peers + ' live non-product protocols among them are the peers the value model is fitted on; the board\u2019s detail views plot each protocol against them.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Cap / TVL' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var s = DATA.summary;
    var testBody = el('tbody');
    s.tests.forEach(function (t) {
      testBody.appendChild(el('tr', null,
        el('td', { text: t.name }),
        el('td', { class: 'num', text: t.value_mdale.toFixed(2) + ' (was ' + t.value_mdale_previous.toFixed(2) + ')' }),
        el('td', { class: 'num', text: (t.value_mdale_previous / t.value_mdale).toFixed(2) + 'x closer' }),
        el('td', { class: 'num', text: t.odds_brier.toFixed(3) + ' (base ' + t.odds_brier_base.toFixed(3) + ')' })
      ));
    });
    var cats = DATA.categories.slice(0, 12);
    var catBody = el('tbody');
    cats.forEach(function (c) {
      catBody.appendChild(el('tr', null,
        el('td', { text: c.category }),
        el('td', { class: 'num', text: String(c.live_comparables) }),
        el('td', { class: 'num', text: fmtMult(Math.exp(c.value_offset)) }),
        el('td', { class: 'num', text: String(c.odds_peers) }),
        el('td', { class: 'num', text: (c.odds_offset >= 0 ? '+' : '') + c.odds_offset.toFixed(2) })
      ));
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed: two fitted models, tested held-out twice' }),
      el('p', { class: 'sub', text: 'Nothing here is hardcoded from outside the snapshot: both fits run on this snapshot\u2019s own peers when the program runs, and the held-out record below is recomputed the same way. No protocol name is special-cased and nothing is fetched.' }),
      el('div', { class: 'formula', text: 'launch value = TVL x exp(' + s.value_beta.intercept + ' ' + s.value_beta.size + ' x log10(TVL/10M) ' + (s.value_beta.growth >= 0 ? '+' : '-') + ' ' + Math.abs(s.value_beta.growth) + ' x growth + category offset), clamped to [x0.02, x2.5]' }),
      el('div', { class: 'formula', text: 'launch odds (3y) from a hazard fit on ' + s.odds_peers + ' peers: age exponent ' + s.odds_beta.log_age + ', size ' + (s.odds_beta.size >= 0 ? '+' : '') + s.odds_beta.size + ', growth ' + s.odds_beta.growth + ', plus a shrunk category offset; implied = launch value x odds' }),
      el('p', { class: 'sub', text: 'The value model is a ridge fit of log(cap/TVL) over the ' + s.value_peers + ' live non-product peers: the size term is its spine, because the peers\u2019 median ratio falls from about x0.42 at $5\u20139M of TVL to about x0.03 above $160M, so giants are priced by the size curve and not by a category median alone. The odds model is a complementary-log-log hazard fit of \u201chas a token\u201d over ' + s.odds_peers + ' peers (base rate ' + fmtOdds(s.odds_base_rate) + '): its age exponent below 1 means the longer a protocol has run with no token, the lower its remaining odds, and peers whose TVL was falling had launched more often, so growth enters with the sign the record gives it. Leave-one-out over the pricing peers gives a median pricing error of ' + s.loo_mdale.toFixed(2) + ' log units; every row\u2019s honest range is its implied value x/divided by ' + s.range_factor.toFixed(2) + '.' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'The held-out record: each test fits on one half of the peers and prices or predicts the other. Value error is the median absolute log error against actual market caps; the previous fixed-multiple model is the comparator.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Held-out test' }), el('th', { scope: 'col', text: 'Value error (previous)' }), el('th', { scope: 'col', text: 'Improvement' }), el('th', { scope: 'col', text: 'Odds Brier (base rate)' }))),
          testBody
        )
      ),
      el('p', { class: 'sub', text: 'Terms kept, each only because it improved both tests: ' + s.terms_kept.join('; ') + '. Terms dropped: ' + s.terms_dropped.join('; ') + '.' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Category evidence: pricing peers and odds peers behind the board\u2019s biggest categories, with the shrunk offsets each fit applies.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Pricing peers' }), el('th', { scope: 'col', text: 'Value offset' }), el('th', { scope: 'col', text: 'Odds peers' }), el('th', { scope: 'col', text: 'Odds offset' }))),
          catBody
        )
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); render(); });

  function splitStep(s) {
    var at = s.indexOf(' Cost: ');
    if (at < 0) return { action: s, tail: '' };
    return { action: s.slice(0, at), tail: s.slice(at + 1) };
  }

  function whyRank(row) {
    var sizePriced = row.tvl_usd * row.size_multiple;
    var tilts = [
      { label: 'Category offset (' + peersWord(row.category_comparables) + ' pricing)', delta: row.launch_value_usd - sizePriced },
      { label: 'Launch odds step-down (' + fmtOdds(row.launch_odds) + ' in 3 years)', delta: row.implied_value_usd - row.launch_value_usd }
    ];
    var implieds = DATA.rows.map(function (r) { return r.implied_value_usd; }).sort(function (a, b) { return a - b; });
    var median = implieds[Math.floor(implieds.length / 2)];
    var leader = implieds[implieds.length - 1];
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'Why this rank' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Size-curve pricing (TVL x fitted multiple)' }), el('b', { class: 'num', text: fmtUsd(sizePriced) })),
        tilts.map(function (t) {
          return el('div', null, el('span', { text: t.label }), el('b', { class: 'num', text: fmtSignedUsd(t.delta) }));
        }),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ': this implied value is ' + Math.round((row.implied_value_usd / leader) * 100) + '% of the board leader\u2019s and ' + (row.implied_value_usd / median).toFixed(1) + 'x the board median (' + fmtUsd(median) + '). Honest range from the peers\u2019 leave-one-out error: ' + fmtUsd(row.range_low_usd) + ' to ' + fmtUsd(row.range_high_usd) + '.' })
    );
  }

  function sizeCurve(row) {
    var W = 640, H = 300, L = 52, R = 14, T = 12, B = 34;
    var xMin = 6.7, xMax = 10.45, yMin = -2.3, yMax = 2.6;
    function X(tvl) { return L + (Math.log10(tvl) - xMin) / (xMax - xMin) * (W - L - R); }
    function Y(ratio) { var ly = Math.max(yMin, Math.min(yMax, Math.log10(Math.max(ratio, 1e-9)))); return T + (yMax - ly) / (yMax - yMin) * (H - T - B); }
    var s = DATA.summary.value_beta;
    var pts = [];
    for (var i = 0; i <= 24; i++) {
      var lx = xMin + (xMax - xMin) * i / 24;
      var mult = Math.exp(s.intercept + s.size * (lx - 7));
      pts.push(X(Math.pow(10, lx)).toFixed(1) + ',' + Y(mult).toFixed(1));
    }
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'curve', role: 'img', 'aria-label': 'Size curve: live peers and the fitted multiple' });
    [0.01, 0.1, 1, 10].forEach(function (r) {
      svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: Y(r), y2: Y(r), class: 'grid' }));
      svg.appendChild(svgEl('text', { x: L - 6, y: Y(r) + 3, class: 'axis', 'text-anchor': 'end', text: 'x' + r }));
    });
    [[1e7, '10M'], [1e8, '100M'], [1e9, '1B'], [1e10, '10B']].forEach(function (t) {
      svg.appendChild(svgEl('text', { x: X(t[0]), y: H - 12, class: 'axis', 'text-anchor': 'middle', text: t[1] }));
    });
    svg.appendChild(svgEl('polyline', { points: pts.join(' '), class: 'fitline' }));
    DATA.peer_points.forEach(function (p) {
      svg.appendChild(svgEl('circle', { cx: X(p.tvl_usd), cy: Y(p.ratio), r: 3, class: 'peer' }));
    });
    var mine = row.launch_value_usd / row.tvl_usd;
    var mineX = X(row.tvl_usd);
    svg.appendChild(svgEl('circle', { cx: mineX, cy: Y(mine), r: 7, class: 'mine-ring' }));
    svg.appendChild(svgEl('circle', { cx: mineX, cy: Y(mine), r: 3.5, class: 'mine' }));
    svg.appendChild(svgEl('text', { x: mineX, y: Y(mine) - 12, class: 'mine-label', 'text-anchor': mineX > W - 130 ? 'end' : 'middle', text: row.name }));
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'On the size curve, beside its peers' }),
      svg,
      el('p', { class: 'sub', text: 'Each dot is one of the ' + DATA.summary.value_peers + ' live peers at its market cap per TVL dollar; the line is the fitted size curve. ' + row.name + ' sits at ' + fmtMult(mine) + ' on ' + fmtUsd(row.tvl_usd) + ' of TVL, where the curve prices a protocol of its size. The scatter is the honest picture: peers spread widely around the curve, which is why every row carries a range, not a point.' })
    );
  }

  function oddsDrivers(row) {
    var s = DATA.summary.odds_beta;
    var years = Math.max((row.age_days === null ? 365 : row.age_days) / 365.25, 0.05);
    var parts = [
      { label: 'Age ' + fmtAge(row.age_days) + ' with no token (exponent ' + s.log_age + ')', note: years >= 2 ? 'a long no-token run lowers the remaining odds' : 'a short record leaves more launch runway' },
      { label: 'Size ' + fmtUsd(row.tvl_usd) + ' (term ' + (s.size >= 0 ? '+' : '') + s.size + ')', note: row.tvl_usd >= 1e8 ? 'larger peers launch more often' : 'smaller peers launch less often' },
      { label: '7-day growth ' + fmtPct(row.change_7d) + ' (term ' + s.growth + ')', note: 'peers whose TVL was falling had launched more often in this snapshot' },
      { label: 'Category record (' + row.odds_peers + ' odds peers)', note: 'the shrunk category offset from the peers\u2019 own launch rate' }
    ];
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'Launch odds: ' + fmtOdds(row.launch_odds) + ' inside three years' }),
      el('ul', { class: 'flags' }, parts.map(function (p) { return el('li', null, el('b', { text: p.label + ': ' }), p.note + '.'); })),
      el('p', { class: 'sub', text: 'Odds are the hazard fit\u2019s answer to \u201cgiven no token yet, how often do peers like this launch inside three years\u201d. They step the launch value down to the implied value; they never claim a launch will happen.' })
    );
  }

  function riskFlags(row) {
    var flags = [];
    if (row.category_comparables < 3) {
      flags.push('Thin pricing evidence: the category offset rests on ' + row.category_comparables + ' live comparable' + (row.category_comparables === 1 ? '' : 's') + ', so it is shrunk toward the size curve and the range is wider than the board median row\u2019s.');
    } else {
      flags.push('Pricing evidence: ' + row.category_comparables + ' live comparables behind the category offset, on top of the size curve fitted over ' + DATA.summary.value_peers + ' peers.');
    }
    if (row.age_days === null || row.age_days === undefined) {
      flags.push('Age unrecorded: the odds use a 365-day default exposure, not a measured track record.');
    } else if (row.age_days < 180) {
      flags.push('Young protocol (' + fmtAge(row.age_days) + '): the odds lean on a short record, and young peers\u2019 launch rates are the least settled part of the fit.');
    }
    if (row.change_7d === null || row.change_7d === undefined) {
      flags.push('7-day change unrecorded: both models treat growth as neutral for want of a figure.');
    } else if (row.change_7d < -25) {
      flags.push('TVL fell ' + fmtPct(row.change_7d).replace('+', '') + ' in 7 days: the verdict is WAIT until the fall steadies, whatever the odds say.');
    } else if (row.change_7d < 0) {
      flags.push('TVL fell ' + fmtPct(row.change_7d).replace('+', '') + ' in 7 days: the odds fit reads falling peers as likelier launchers, so treat the odds as the fragile part of this row.');
    }
    if (!row.chains || row.chains.length <= 1) {
      flags.push('Single-chain reach: farming depends on one ecosystem\u2019s venues staying open.');
    }
    if (!row.on_watchlist) {
      flags.push('Below the watchlist floor: an early row with smaller TVL, so the same model error moves its rank further.');
    }
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'Confidence and risk flags' }),
      el('ul', { class: 'flags' }, flags.map(function (f) { return el('li', { text: f }); })),
      el('p', { class: 'sub', text: 'Every flag above is read from this row\u2019s snapshot fields alone; nothing here uses information outside the frozen snapshot.' })
    );
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.on_watchlist ? ' \u00b7 on the watchlist' : ' \u00b7 early, below the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Uncategorised') + ' \u00b7 ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'chain unrecorded') + ' \u00b7 first tracked ' + (row.listed_at || 'unrecorded') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value, step by step' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Size-curve multiple' }), el('b', { class: 'num', text: fmtMult(row.size_multiple) })),
        el('div', null, el('span', { text: 'Category offset (' + peersWord(row.category_comparables) + ')' }), el('b', { class: 'num', text: fmtMult(Math.exp(row.category_offset)) })),
        el('div', null, el('span', { text: 'Launch value if issued' }), el('b', { class: 'num', text: fmtUsd(row.launch_value_usd) })),
        el('div', null, el('span', { text: 'Launch odds, 3 years' }), el('b', { class: 'num', text: fmtOdds(row.launch_odds) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the launch value is what a token issued today might be worth if the protocol\u2019s record stayed as it is; the implied value steps it down by the odds of a launch inside three years. Neither figure predicts that a token will be issued, or when.' })
    ));
    dialog.appendChild(whyRank(row));
    dialog.appendChild(sizeCurve(row));
    dialog.appendChild(oddsDrivers(row));
    dialog.appendChild(riskFlags(row));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan \u2014 verdict ' + row.verdict }),
      el('div', { class: 'verdict-card' },
        verdictChip(row.verdict),
        el('div', { class: 'verdict-facts' },
          el('span', null, 'Capital ', el('b', { class: 'num', text: '$' + row.farm_capital_usd })),
          el('span', null, 'Fees over ' + row.farm_hold_days + ' days ', el('b', { class: 'num', text: 'about $' + row.farm_fees_usd })),
          el('span', null, 'Expected value ', el('b', { class: 'num', text: row.expected_per_dollar + 'x per farm dollar' })),
          el('span', null, 'Odds ', el('b', { class: 'num', text: fmtOdds(row.launch_odds) + ' in 3 years' }))
        )
      ),
      el('p', { class: 'sub', text: 'The verdict reads the odds, the seven-day change and the expected value per farm dollar together: FARM at odds of 50% or better with real expected value, CONSIDER from 38%, WAIT while TVL is falling fast, SKIP below that. The plan below is costed end to end; the final step states the snapshot-based triggers for keeping, growing or unwinding the position.' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var parts = splitStep(s);
        return el('li', null, el('b', { text: parts.action }), parts.tail ? el('span', { class: 'cost', text: parts.tail }) : null);
      })),
      el('p', { class: 'sub', text: 'Costs are planning figures: capital stays in the position, network fees follow the chain\u2019s usual tier, and no step ever pays a third party to claim. Any airdrop remains the protocol\u2019s choice, never a guarantee.' })
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(integrityStrip());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    shell.appendChild(el('p', { class: 'foot', text: 'Source: ' + DATA.source + '. The snapshot is frozen: this page renders offline from data.js alone. \u201cRecords no token\u201d is DefiLlama\u2019s record, not proof a token does not exist.' }));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
