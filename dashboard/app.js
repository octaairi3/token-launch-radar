// Launch Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts):
// the raw snapshot figures for every row, the pricing and odds peer tables, and the
// board's own values for cross-checking. The page refits both models from the peer
// tables in the open, prints the fitted formula and its held-out record, recomputes
// every row's value, odds, verdict and farm plan, and checks each against board.json.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  /*MODEL-CORE-START*/
  // The model, mirrored from lib/model.ts operation for operation so the page's
  // arithmetic reproduces board.json exactly. Fits read only the peer tables in
  // data.js; the model card recomputes the coefficients and held-out record live.
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function round4(n) { return Math.round(n * 1e4) / 1e4; }
  function median(values) {
    var s = values.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function sizeTerm(tvl) { return Math.log10(tvl / 1e7); }
  function growthTerm(change) { return clamp(typeof change === 'number' && isFinite(change) ? change : 0, -50, 100) / 100; }
  function ageYears(ageDays) { return Math.max((ageDays === null || ageDays === undefined ? 365 : ageDays) / 365.25, 0.05); }
  function solveLinear(A, b) {
    var n = b.length;
    var M = A.map(function (row, i) { return row.concat([b[i]]); });
    for (var col = 0; col < n; col++) {
      var piv = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      var tmp = M[col]; M[col] = M[piv]; M[piv] = tmp;
      var d = M[col][col];
      if (Math.abs(d) < 1e-12) continue;
      for (var r2 = 0; r2 < n; r2++) {
        if (r2 !== col && M[r2][col] !== 0) {
          var f = M[r2][col] / d;
          for (var c = col; c <= n; c++) M[r2][c] -= f * M[col][c];
        }
      }
    }
    return M.map(function (row, i) { return Math.abs(row[i]) > 1e-12 ? row[n] / row[i] : 0; });
  }
  function ridgeFit(X, y, lambda) {
    var d = X[0].length;
    var A = [], b = [], i, j, k;
    for (i = 0; i < d; i++) { A.push(new Array(d).fill(0)); b.push(0); }
    for (k = 0; k < X.length; k++) {
      for (i = 0; i < d; i++) {
        b[i] += X[k][i] * y[k];
        for (j = 0; j < d; j++) A[i][j] += X[k][i] * X[k][j];
      }
    }
    for (i = 1; i < d; i++) A[i][i] += lambda;
    return solveLinear(A, b);
  }
  function shrunkOffsets(cats, resid, K) {
    var byCat = {}, counts = {};
    cats.forEach(function (c, i) {
      if (!byCat[c]) { byCat[c] = []; counts[c] = 0; }
      byCat[c].push(resid[i]); counts[c]++;
    });
    var offsets = {};
    Object.keys(byCat).forEach(function (c) {
      var list = byCat[c];
      var mean = list.reduce(function (a, v) { return a + v; }, 0) / list.length;
      offsets[c] = (list.length * mean) / (list.length + K);
    });
    return { offsets: offsets, counts: counts };
  }
  // Value model: ridge log(mcap/TVL) on [1, log10(TVL/10M), growth, log age], lambda 1,
  // ratios winsorised to [0.01, 4], category offsets shrunk by n/(n+20).
  function valueFeatures(p) { return [1, sizeTerm(p.tvl_usd), growthTerm(p.change_7d), Math.log(ageYears(p.age_days))]; }
  function fitValue(peers) {
    var X = peers.map(valueFeatures);
    var y = peers.map(function (p) { return Math.log(clamp(p.mcap_usd / p.tvl_usd, 0.01, 4)); });
    var beta = ridgeFit(X, y, 1);
    var resid = peers.map(function (p, i) { return y[i] - (beta[0] + beta[1] * X[i][1] + beta[2] * X[i][2] + beta[3] * X[i][3]); });
    var o = shrunkOffsets(peers.map(function (p) { return p.category; }), resid, 20);
    return { beta: beta, offsets: o.offsets, counts: o.counts };
  }
  // The previous model (v3), the held-out comparator: no age term, offsets shrunk n/(n+10).
  function fitValuePrev(peers) {
    var X = peers.map(function (p) { return [1, sizeTerm(p.tvl_usd), growthTerm(p.change_7d)]; });
    var y = peers.map(function (p) { return Math.log(clamp(p.mcap_usd / p.tvl_usd, 0.01, 4)); });
    var beta = ridgeFit(X, y, 1);
    var resid = peers.map(function (p, i) { return y[i] - (beta[0] + beta[1] * X[i][1] + beta[2] * X[i][2]); });
    var o = shrunkOffsets(peers.map(function (p) { return p.category; }), resid, 10);
    return { beta: beta, offsets: o.offsets, counts: o.counts };
  }
  function valueMultiple(p, fit) {
    var x = valueFeatures(p);
    var logCurve = fit.beta[0] + fit.beta[1] * x[1] + fit.beta[2] * x[2] + fit.beta[3] * x[3];
    var offset = fit.offsets[p.category || 'Uncategorised'] || 0;
    return { multiple: clamp(Math.exp(logCurve + offset), 0.02, 2.5), curveMultiple: Math.exp(logCurve), offset: offset };
  }
  function predictValue(p, fit) { return p.tvl_usd * valueMultiple(p, fit).multiple; }
  function predictValuePrev(p, fit) {
    var logCurve = fit.beta[0] + fit.beta[1] * sizeTerm(p.tvl_usd) + fit.beta[2] * growthTerm(p.change_7d);
    return p.tvl_usd * clamp(Math.exp(logCurve + (fit.offsets[p.category || 'Uncategorised'] || 0)), 0.02, 2.5);
  }
  // Odds model: ridge complementary-log-log hazard of "has a token" on
  // [1, log age, log10(TVL/10M), growth], lambda 5, offsets shrunk n/(n+32) on the logit scale.
  function oddsFeatures(p) { return [1, Math.log(ageYears(p.age_days)), sizeTerm(p.tvl_usd), growthTerm(p.change_7d)]; }
  function sigmoid(z) { return 1 / (1 + Math.exp(-clamp(z, -30, 30))); }
  function fitCloglog(X, y, lambda) {
    var d = X[0].length;
    var beta = new Array(d).fill(0);
    var pbar = clamp(y.reduce(function (a, v) { return a + v; }, 0) / y.length, 0.01, 0.99);
    beta[0] = Math.log(-Math.log(1 - pbar));
    for (var iter = 0; iter < 60; iter++) {
      var A = [], g = [], i, j, k;
      for (i = 0; i < d; i++) { A.push(new Array(d).fill(0)); g.push(0); }
      for (k = 0; k < X.length; k++) {
        var x = X[k];
        var eta = x.reduce(function (a, xi, ii) { return a + beta[ii] * xi; }, 0);
        var e = Math.exp(clamp(eta, -30, 30));
        var mu = 1 - Math.exp(-e);
        var dmu = e * Math.exp(-e);
        var varMu = Math.max(mu * (1 - mu), 1e-9);
        var w = Math.max((dmu * dmu) / varMu, 1e-9);
        var s = (y[k] - mu) * dmu / varMu;
        for (i = 0; i < d; i++) {
          g[i] += x[i] * s;
          for (j = 0; j < d; j++) A[i][j] += w * x[i] * x[j];
        }
      }
      for (i = 0; i < d; i++) {
        A[i][i] += i > 0 ? lambda : 1e-6;
        if (i > 0) g[i] -= lambda * beta[i];
      }
      var delta = solveLinear(A, g);
      for (i = 0; i < d; i++) beta[i] += delta[i];
      if (Math.max.apply(null, delta.map(function (v) { return Math.abs(v); })) < 1e-9) break;
    }
    return beta;
  }
  function fitOdds(peers) {
    var X = peers.map(oddsFeatures);
    var y = peers.map(function (p) { return p.has_token; });
    var beta = fitCloglog(X, y, 5);
    var resid = peers.map(function (p, i) {
      var eta = X[i].reduce(function (a, xi, j) { return a + beta[j] * xi; }, 0);
      var mu = clamp(1 - Math.exp(-Math.exp(clamp(eta, -30, 30))), 0.001, 0.999);
      return (y[i] - mu) / Math.max(mu * (1 - mu), 1e-9);
    });
    var o = shrunkOffsets(peers.map(function (p) { return p.category; }), resid, 32);
    return { beta: beta, offsets: o.offsets, counts: o.counts, baseRate: y.reduce(function (a, v) { return a + v; }, 0) / y.length };
  }
  function oddsNow(p, fit) {
    var x = oddsFeatures(p);
    var eta = x.reduce(function (a, xi, i) { return a + fit.beta[i] * xi; }, 0);
    var mu = 1 - Math.exp(-Math.exp(clamp(eta, -30, 30)));
    var logit = Math.log(Math.max(mu, 1e-9) / Math.max(1 - mu, 1e-9));
    return sigmoid(logit + (fit.offsets[p.category || 'Uncategorised'] || 0));
  }
  // P(launch within 3 years | no token yet): the Weibull survival form of the hazard fit.
  function launchOdds(p, fit) {
    var years = ageYears(p.age_days);
    var x = oddsFeatures(p);
    var eta = x.reduce(function (a, xi, i) { return a + fit.beta[i] * xi; }, 0) + (fit.offsets[p.category || 'Uncategorised'] || 0);
    var k = fit.beta[1];
    var base = Math.exp(clamp(eta - k * Math.log(years), -30, 30));
    var odds = 1 - Math.exp(-base * (Math.pow(years + 3, k) - Math.pow(years, k)));
    return clamp(odds, 0.001, 0.999);
  }
  function spearman(xs, ys) {
    function ranks(v) {
      var order = v.map(function (_, i) { return i; }).sort(function (a, b) { return v[a] - v[b]; });
      var r = new Array(v.length).fill(0);
      var i = 0;
      while (i < v.length) {
        var j = i;
        while (j + 1 < v.length && v[order[j + 1]] === v[order[i]]) j++;
        var avg = (i + j) / 2 + 1;
        for (var k = i; k <= j; k++) r[order[k]] = avg;
        i = j + 1;
      }
      return r;
    }
    var rx = ranks(xs), ry = ranks(ys), n = xs.length;
    var mx = rx.reduce(function (a, v) { return a + v; }, 0) / n;
    var my = ry.reduce(function (a, v) { return a + v; }, 0) / n;
    var cov = 0, vx = 0, vy = 0;
    for (var i = 0; i < n; i++) { cov += (rx[i] - mx) * (ry[i] - my); vx += Math.pow(rx[i] - mx, 2); vy += Math.pow(ry[i] - my, 2); }
    return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : 0;
  }
  // The two held-out tests, refit per split from the peer tables' split bits.
  function heldOutTests(valuePeers, oddsPeers) {
    var names = ['slug-parity split', 'older-to-newer split'];
    var tests = [];
    for (var s = 0; s < 2; s++) {
      var key = s === 0 ? 'split_a' : 'split_b';
      var vTrain = valuePeers.filter(function (p) { return p[key] === 0; });
      var vTest = valuePeers.filter(function (p) { return p[key] === 1; });
      var oTrain = oddsPeers.filter(function (p) { return p[key] === 0; });
      var oTest = oddsPeers.filter(function (p) { return p[key] === 1; });
      var vFit = fitValue(vTrain), pFit = fitValuePrev(vTrain), oFit = fitOdds(oTrain);
      var errs = [], errsPrev = [], preds = [], acts = [];
      vTest.forEach(function (p) {
        var pr = predictValue(p, vFit);
        errs.push(Math.abs(Math.log(pr / p.mcap_usd)));
        errsPrev.push(Math.abs(Math.log(predictValuePrev(p, pFit) / p.mcap_usd)));
        preds.push(pr); acts.push(p.mcap_usd);
      });
      var brier = 0, brierBase = 0;
      oTest.forEach(function (p) {
        brier += Math.pow(oddsNow(p, oFit) - p.has_token, 2);
        brierBase += Math.pow(oFit.baseRate - p.has_token, 2);
      });
      tests.push({
        name: names[s],
        value_mdale: round4(median(errs)),
        value_mdale_previous: round4(median(errsPrev)),
        value_spearman: round4(spearman(preds, acts)),
        odds_brier: round4(brier / oTest.length),
        odds_brier_base: round4(brierBase / oTest.length),
        value_test_n: vTest.length,
        odds_test_n: oTest.length
      });
    }
    return tests;
  }
  function looMdALE(valuePeers) {
    var errs = valuePeers.map(function (p, i) {
      var train = valuePeers.filter(function (_, j) { return j !== i; });
      return Math.abs(Math.log(predictValue(p, fitValue(train)) / p.mcap_usd));
    });
    return round4(median(errs));
  }
  function capitalFor(tvl) {
    if (tvl >= 5e9) return 500;
    if (tvl >= 1e9) return 250;
    if (tvl >= 250e6) return 150;
    if (tvl >= 50e6) return 100;
    return 50;
  }
  function verdictFor(change7d, odds, expectedValue, capital) {
    var perDollar = expectedValue / capital;
    if (change7d !== null && change7d !== undefined && change7d < -25) return 'WAIT';
    if (odds >= 0.5 && perDollar >= 5000) return 'FARM';
    if (odds >= 0.38) return 'CONSIDER';
    return 'SKIP';
  }
  // Farm arithmetic mirrored from lib/model.ts: chain fee tiers, capital by TVL,
  // hold by age, fees = setup + weekly actions + review; checked against board.json.
  function gasTier(chain) {
    var c = String(chain).toLowerCase();
    if (c === 'ethereum') return 12;
    if (c === 'solana') return 0.25;
    if (c === 'bitcoin') return 3;
    if (c.indexOf('arbitrum') >= 0 || c === 'base' || c.indexOf('optimism') >= 0 || c === 'zksync era' || c === 'linea' || c === 'scroll' || c === 'mantle' || c === 'blast' || c === 'mode') return 0.6;
    if (c === 'bsc' || c === 'polygon' || c === 'avax' || c.indexOf('avalanche') >= 0 || c === 'tron' || c === 'sui' || c === 'aptos' || c === 'near' || c === 'fantom' || c === 'sonic' || c === 'berachain' || c === 'sei' || c === 'hyperliquid') return 0.5;
    return 2;
  }
  function holdDaysFor(ageDays) {
    if (ageDays === null || ageDays === undefined) return 60;
    if (ageDays < 180) return 90;
    if (ageDays < 365) return 60;
    if (ageDays < 730) return 45;
    return 30;
  }
  function farmFeesFor(chains, holdDays) {
    var gas = gasTier(chains && chains.length ? chains[0] : 'its main chain');
    var weekly = Math.floor(holdDays / 7);
    var extra = chains && chains.length > 1 ? gasTier(chains[1]) * 2 : gas;
    return Math.round((gas * (4 + weekly) + extra) * 100) / 100;
  }
  // Fit both models, price every row, and cross-check against board.json's values.
  function computeModel(DATA) {
    var vFit = fitValue(DATA.value_peers_table);
    var oFit = fitOdds(DATA.odds_peers_table);
    var tests = heldOutTests(DATA.value_peers_table, DATA.odds_peers_table);
    var loo = looMdALE(DATA.value_peers_table);
    var rangeFactor = round4(Math.exp(loo));
    var impliedMatch = 0, oddsMatch = 0, verdictMatch = 0, farmMatch = 0, stepsTotal = 0, stepsCosted = 0;
    DATA.rows.forEach(function (r) {
      var p = { tvl_usd: r.tvl_usd, change_7d: r.change_7d, age_days: r.age_days, category: r.category || 'Uncategorised' };
      var vm = valueMultiple(p, vFit);
      var launch = Math.max(1, Math.round(r.tvl_usd * vm.multiple));
      var odds = round4(launchOdds(p, oFit));
      var capital = capitalFor(r.tvl_usd);
      var verdict = verdictFor(r.change_7d, odds, launch * odds, capital);
      r.multiple = vm.multiple;
      r.curve_multiple = vm.curveMultiple;
      r.category_offset = vm.offset;
      r.launch_value_usd = launch;
      r.implied_value_usd = launch;
      r.launch_odds = odds;
      r.verdict = verdict;
      r.expected_per_dollar = Math.round(launch * odds / capital);
      r.range_low_usd = Math.max(1, Math.round(launch / rangeFactor));
      r.range_high_usd = Math.round(launch * rangeFactor);
      if (launch === r.board_implied_usd) impliedMatch++;
      if (odds === r.board_odds) oddsMatch++;
      if (verdict === r.board_verdict) verdictMatch++;
      if (capital === r.farm_capital_usd && holdDaysFor(r.age_days) === r.farm_hold_days && farmFeesFor(r.chains, r.farm_hold_days) === r.farm_fees_usd) farmMatch++;
      (r.farm_steps || []).forEach(function (st) { stepsTotal++; if (st.indexOf(' Cost: ') > 0 && st.indexOf(' Time: ') > 0 && st.indexOf('$') >= 0) stepsCosted++; });
    });
    return {
      vFit: vFit, oFit: oFit, tests: tests, loo: loo, rangeFactor: rangeFactor,
      impliedMatch: impliedMatch, oddsMatch: oddsMatch, verdictMatch: verdictMatch, farmMatch: farmMatch, stepsTotal: stepsTotal, stepsCosted: stepsCosted
    };
  }
  /*MODEL-CORE-END*/

  var DATA = window.RADAR;
  if (!DATA) return;
  var MODEL = computeModel(DATA);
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
  function fmtCoef(n) { return (n >= 0 ? '+' : '-') + Math.abs(n).toFixed(4); }
  function peersWord(n) { return n === 1 ? '1 peer' : n + ' peers'; }
  function categoryStat(name) {
    return DATA.categories.filter(function (c) { return c.category === name; })[0] || null;
  }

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
      else if (key === 'multiple') { av = a.multiple; bv = b.multiple; }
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
      [L.live_set_aside + ' live tokens set aside', DATA.value_peers_table.length + ' of them price the model'],
      [L.product_set_aside + ' products set aside', 'wrapped, staked, bridged, exchanges'],
      ['Self-check ' + L.ranked + '+' + L.live_set_aside + '+' + L.product_set_aside + '=' + L.total, 'lanes sum to the snapshot']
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
      ' \u2014 what each token would be worth if issued.'
    );
    return el('section', { class: 'lede' },
      el('div', null,
        h1,
        el('p', { text: 'Every protocol here records no token on DefiLlama. Its implied value is its launch value: TVL times a multiple fitted on the ' + DATA.value_peers_table.length + ' live tokens\' own market caps, from TVL, seven-day growth, time running with no token, and category. Launch odds sit in their own column and drive the farm verdict, never shrink the value. The card below shows the fitted formula and its held-out record, recomputed in this page.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.lanes.watchlist_covered + ' / ' + DATA.lanes.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Rows ranked' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Pricing peers fitted' }), el('b', { text: String(DATA.value_peers_table.length) })),
        el('div', { class: 'fact' }, el('span', { text: 'Odds peers fitted' }), el('b', { text: String(DATA.odds_peers_table.length) }))
      )
    );
  }

  function peerBandLine() {
    var bands = [[5e6, 25e6, '$5\u201325M'], [25e6, 50e6, '$25\u201350M'], [50e6, 160e6, '$50\u2013160M'], [160e6, 1e9, '$160M\u20131B'], [1e9, Infinity, 'over $1B']];
    var parts = bands.map(function (b) {
      var inBand = DATA.value_peers_table.filter(function (p) { return p.tvl_usd >= b[0] && p.tvl_usd < b[1]; });
      if (!inBand.length) return null;
      return b[2] + ': x' + median(inBand.map(function (p) { return p.mcap_usd / p.tvl_usd; })).toFixed(2) + ' (' + inBand.length + ')';
    }).filter(Boolean);
    return 'Peers price size down \u2014 median cap/TVL by TVL band: ' + parts.join(', ') + '. Giants price near x0.03 because the live giants do.';
  }

  function modelCard() {
    var v = MODEL.vFit.beta, o = MODEL.oFit.beta;
    var testBody = el('tbody');
    MODEL.tests.forEach(function (t) {
      testBody.appendChild(el('tr', null,
        el('td', { text: t.name }),
        el('td', { class: 'num', text: t.value_mdale.toFixed(4) + ' (prev ' + t.value_mdale_previous.toFixed(4) + ')' }),
        el('td', { class: 'num', text: t.odds_brier.toFixed(4) + ' (base ' + t.odds_brier_base.toFixed(4) + ')' })
      ));
    });
    var matchAll = MODEL.impliedMatch === DATA.rows.length && MODEL.oddsMatch === DATA.rows.length;
    return el('section', { class: 'panel modelcard', 'aria-label': 'The value model' },
      el('div', { class: 'mc-head' },
        el('h2', { text: 'The value model, fitted on this snapshot\u2019s own peers' }),
        el('span', { class: 'mc-check' + (matchAll ? ' ok' : ' bad'), text: 'Formula check: this page recomputes every row from the raw figures \u2014 ' + MODEL.impliedMatch + '/' + DATA.rows.length + ' implied values, ' + MODEL.oddsMatch + '/' + DATA.rows.length + ' odds and ' + MODEL.verdictMatch + '/' + DATA.rows.length + ' verdicts match board.json' })
      ),
      el('p', { class: 'mc-check' + (MODEL.farmMatch === DATA.rows.length ? ' ok' : ' bad'), text: 'Farm check: this page also recomputes every farm plan\u2019s capital, network fees and hold from TVL, age and the chain fee tiers \u2014 ' + MODEL.farmMatch + '/' + DATA.rows.length + ' plans match board.json, and all ' + MODEL.stepsCosted + ' of ' + MODEL.stepsTotal + ' plan steps carry a dollar cost and a time. Open any row: its plan is costed step by step, with snapshot-based triggers for keeping, growing or unwinding.' }),
      el('div', { class: 'mc-grid' },
        el('div', null,
          el('div', { class: 'formula', text: 'implied value = launch value = TVL x exp(' + v[0].toFixed(4) + ' ' + fmtCoef(v[1]) + ' x log10(TVL/10M) ' + fmtCoef(v[2]) + ' x growth ' + fmtCoef(v[3]) + ' x log(age yrs) + category offset), clamped [x0.02, x2.5]' }),
          el('div', { class: 'formula', text: 'launch odds (3y) = hazard fit on ' + DATA.odds_peers_table.length + ' peers: intercept ' + o[0].toFixed(4) + ', log-age ' + fmtCoef(o[1]) + ', size ' + fmtCoef(o[2]) + ', growth ' + fmtCoef(o[3]) + ', + category offset' }),
          el('p', { class: 'sub', text: peerBandLine() })
        ),
        el('div', null,
          el('div', { class: 'table-wrap' },
            el('table', null,
              el('caption', { class: 'sub', text: 'Held-out record, recomputed in this page: fit on one half of the peers, price the other (prev = no age term).' }),
              el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Held-out test' }), el('th', { scope: 'col', text: 'Value MdALE' }), el('th', { scope: 'col', text: 'Odds Brier' }))),
              testBody
            )
          ),
          el('p', { class: 'sub', text: 'Leave-one-out over the ' + DATA.value_peers_table.length + ' peers: median error ' + MODEL.loo.toFixed(4) + ' log units; each row\u2019s honest range is launch value x/divided by ' + MODEL.rangeFactor.toFixed(2) + '. Offsets shrunk by n/(n+20).' })
        )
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
        el('td', { class: 'num', text: fmtMult(r.multiple) }),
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
          el('caption', { class: 'sub', text: 'Pre-token protocols by implied value (launch value: TVL x fitted multiple). Odds drive the verdict, not the value. Select a row for its arithmetic, size curve and costed farm plan.' }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Rank' }),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('multiple', 'Multiple'),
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
          el('caption', { class: 'sub', text: 'Set aside, not ranked: these protocols already trade, so their market cap is a fact, not a model. The ' + DATA.value_peers_table.length + ' live non-product protocols among them are the peers the value model is fitted on; the board\u2019s detail views plot each protocol against them.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Cap / TVL' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var cats = DATA.categories.slice(0, 12);
    var catBody = el('tbody');
    cats.forEach(function (c) {
      catBody.appendChild(el('tr', null,
        el('td', { text: c.category }),
        el('td', { class: 'num', text: String(c.live_comparables) }),
        el('td', { class: 'num', text: c.median_ratio === null ? 'n/a' : fmtMult(c.median_ratio) }),
        el('td', { class: 'num', text: fmtMult(Math.exp(c.value_offset)) }),
        el('td', { class: 'num', text: String(c.odds_peers) }),
        el('td', { class: 'num', text: (c.odds_offset >= 0 ? '+' : '') + c.odds_offset.toFixed(2) })
      ));
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'Method, terms and category evidence' }),
      el('p', { class: 'sub', text: 'The value model is a ridge fit (lambda 1) of log(market cap / TVL) over the ' + DATA.value_peers_table.length + ' live non-product peers, on log10(TVL), seven-day growth and log age, with category offsets shrunk by n/(n+20); ratios are winsorised to [x0.01, x4] before fitting and the multiple is clamped to [x0.02, x2.5]. The odds model is a complementary-log-log hazard fit (lambda 5) of \u201chas a token\u201d over ' + DATA.odds_peers_table.length + ' peers (base rate ' + fmtOdds(MODEL.oFit.baseRate) + '), offsets shrunk by n/(n+32) on the logit scale; its age exponent below 1 means the longer a protocol has run with no token, the lower its remaining odds, and peers whose TVL was falling had launched more often, so growth enters with the sign the record gives it. Both fits and held-out tests are recomputed in this page from the peer tables in data.js \u2014 the same arithmetic lib/model.ts runs. No protocol name is special-cased and nothing is fetched.' }),
      el('p', { class: 'sub', text: 'Terms kept, each only because it improved both held-out tests: size, growth, log age and category offsets (value); log age, size, growth and category offsets (odds). Dropped: chains in either model (no held-out gain), a $100M size kink (no gain once age is in), and the odds-discounted value (the task prices what a token would be worth; odds belong to the farm decision). \u201cPrev\u201d is the value fit without the age term, offsets shrunk by n/(n+10).' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Category evidence: pricing peers behind the board\u2019s biggest categories, their median cap/TVL, and the shrunk offsets each fit applies.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Pricing peers' }), el('th', { scope: 'col', text: 'Peer median' }), el('th', { scope: 'col', text: 'Value offset' }), el('th', { scope: 'col', text: 'Odds peers' }), el('th', { scope: 'col', text: 'Odds offset' }))),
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
    var curvePriced = row.tvl_usd * row.curve_multiple;
    var implieds = DATA.rows.map(function (r) { return r.implied_value_usd; }).sort(function (a, b) { return a - b; });
    var medianI = implieds[Math.floor(implieds.length / 2)];
    var leader = implieds[implieds.length - 1];
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'Why this rank' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Size/growth/age curve pricing' }), el('b', { class: 'num', text: fmtUsd(curvePriced) })),
        el('div', null, el('span', { text: 'Category offset (' + peersWord(row.category_comparables) + ' pricing)' }), el('b', { class: 'num', text: fmtSignedUsd(row.launch_value_usd - curvePriced) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value (launch value)' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ': this implied value is ' + Math.round((row.implied_value_usd / leader) * 100) + '% of the board leader\u2019s and ' + (row.implied_value_usd / medianI).toFixed(1) + 'x the board median (' + fmtUsd(medianI) + '). Honest range from the peers\u2019 leave-one-out error: ' + fmtUsd(row.range_low_usd) + ' to ' + fmtUsd(row.range_high_usd) + '. The odds (' + fmtOdds(row.launch_odds) + ') do not move this rank; they set the farm verdict below.' })
    );
  }

  function sizeCurve(row) {
    var W = 640, H = 300, L = 52, R = 14, T = 12, B = 34;
    var xMin = 6.7, xMax = 10.45, yMin = -2.3, yMax = 2.6;
    function X(tvl) { return L + (Math.log10(tvl) - xMin) / (xMax - xMin) * (W - L - R); }
    function Y(ratio) { var ly = Math.max(yMin, Math.min(yMax, Math.log10(Math.max(ratio, 1e-9)))); return T + (yMax - ly) / (yMax - yMin) * (H - T - B); }
    var beta = MODEL.vFit.beta;
    var logAge = Math.log(ageYears(row.age_days));
    var pts = [];
    for (var i = 0; i <= 24; i++) {
      var lx = xMin + (xMax - xMin) * i / 24;
      var mult = Math.exp(beta[0] + beta[1] * (lx - 7) + beta[3] * logAge);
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
    var stat = categoryStat(row.category || 'Uncategorised');
    if (stat && stat.median_ratio !== null) {
      svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: Y(stat.median_ratio), y2: Y(stat.median_ratio), class: 'catline' }));
      svg.appendChild(svgEl('text', { x: W - R - 4, y: Y(stat.median_ratio) - 5, class: 'axis', 'text-anchor': 'end', text: (row.category || 'Category') + ' peer median ' + fmtMult(stat.median_ratio) }));
    }
    svg.appendChild(svgEl('polyline', { points: pts.join(' '), class: 'fitline' }));
    DATA.value_peers_table.forEach(function (p) {
      svg.appendChild(svgEl('circle', { cx: X(p.tvl_usd), cy: Y(p.mcap_usd / p.tvl_usd), r: 3, class: 'peer' }));
    });
    var mine = row.launch_value_usd / row.tvl_usd;
    var mineX = X(row.tvl_usd);
    svg.appendChild(svgEl('circle', { cx: mineX, cy: Y(mine), r: 7, class: 'mine-ring' }));
    svg.appendChild(svgEl('circle', { cx: mineX, cy: Y(mine), r: 3.5, class: 'mine' }));
    svg.appendChild(svgEl('text', { x: mineX, y: Y(mine) - 12, class: 'mine-label', 'text-anchor': mineX > W - 130 ? 'end' : 'middle', text: row.name }));
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'On the size curve, beside its peers' }),
      svg,
      el('p', { class: 'sub', text: 'Each dot is one of the ' + DATA.value_peers_table.length + ' live peers at its market cap per TVL dollar; the line is the fitted curve at this protocol\u2019s age and flat growth. ' + row.name + ' sits at ' + fmtMult(mine) + ' on ' + fmtUsd(row.tvl_usd) + ' of TVL' + (stat && stat.median_ratio !== null ? ', against a ' + (row.category || 'category') + ' peer median of ' + fmtMult(stat.median_ratio) + ' over ' + peersWord(stat.live_comparables) : '') + '. The scatter is the honest picture: peers spread widely around the curve, which is why every row carries a range, not a point.' })
    );
  }

  function oddsDrivers(row) {
    var s = MODEL.oFit.beta;
    var years = ageYears(row.age_days);
    var parts = [
      { label: 'Age ' + fmtAge(row.age_days) + ' with no token (exponent ' + s[1].toFixed(4) + ')', note: years >= 2 ? 'a long no-token run lowers the remaining odds' : 'a short record leaves more launch runway' },
      { label: 'Size ' + fmtUsd(row.tvl_usd) + ' (term ' + fmtCoef(s[2]) + ')', note: row.tvl_usd >= 1e8 ? 'larger peers launch more often' : 'smaller peers launch less often' },
      { label: '7-day growth ' + fmtPct(row.change_7d) + ' (term ' + fmtCoef(s[3]) + ')', note: 'peers whose TVL was falling had launched more often in this snapshot' },
      { label: 'Category record (' + row.odds_peers + ' odds peers)', note: 'the shrunk category offset from the peers\u2019 own launch rate' }
    ];
    return el('section', { class: 'detail-section' },
      el('h3', { text: 'Launch odds: ' + fmtOdds(row.launch_odds) + ' inside three years' }),
      el('ul', { class: 'flags' }, parts.map(function (p) { return el('li', null, el('b', { text: p.label + ': ' }), p.note + '.'); })),
      el('p', { class: 'sub', text: 'Odds answer \u201cgiven no token yet, how often do peers like this launch inside three years\u201d. They drive the farm verdict through the expected value per farm dollar; they never shrink the implied value, and they never claim a launch will happen.' })
    );
  }

  function riskFlags(row) {
    var flags = [];
    if (row.category_comparables < 3) {
      flags.push('Thin pricing evidence: the category offset rests on ' + row.category_comparables + ' live comparable' + (row.category_comparables === 1 ? '' : 's') + ', so it is shrunk toward the size curve and the range is wider than the board median row\u2019s.');
    } else {
      flags.push('Pricing evidence: ' + row.category_comparables + ' live comparables behind the category offset, on top of the curve fitted over ' + DATA.value_peers_table.length + ' peers.');
    }
    if (row.age_days === null || row.age_days === undefined) {
      flags.push('Age unrecorded: both models use a 365-day default exposure, not a measured track record.');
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
    var stat = categoryStat(row.category || 'Uncategorised');
    var beta = MODEL.vFit.beta;
    var ageFactor = Math.exp(beta[3] * Math.log(ageYears(row.age_days)));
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
        el('div', null, el('span', { text: 'Curve multiple (size, growth, age)' }), el('b', { class: 'num', text: fmtMult(row.curve_multiple) })),
        el('div', null, el('span', { text: 'Age factor within it' }), el('b', { class: 'num', text: fmtMult(ageFactor) })),
        el('div', null, el('span', { text: 'Category offset (' + peersWord(row.category_comparables) + ')' }), el('b', { class: 'num', text: fmtMult(Math.exp(row.category_offset)) })),
        el('div', null, el('span', { text: 'Fitted multiple' }), el('b', { class: 'num', text: fmtMult(row.multiple) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value (launch value)' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ', recomputed in this page: ' + fmtUsd(row.tvl_usd) + ' x ' + fmtMult(row.curve_multiple) + ' (the size/growth/age curve) x ' + fmtMult(Math.exp(row.category_offset)) + ' (the ' + (row.category || 'category') + ' offset' + (stat && stat.median_ratio !== null ? '; its peers\u2019 raw median is ' + fmtMult(stat.median_ratio) : '') + ') = ' + fmtUsd(row.implied_value_usd) + ', what a token issued today might be worth if the protocol\u2019s record stayed as it is. The ' + fmtOdds(row.launch_odds) + ' launch odds sit beside it, not inside it. Neither figure predicts that a token will be issued, or when.' })
    ));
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
      el('p', { class: 'sub', text: 'Fees recomputed in this page: ' + (row.chains && row.chains.length ? row.chains[0] : 'its main chain') + ' actions price at about $' + gasTier(row.chains && row.chains.length ? row.chains[0] : 'its main chain') + ' each (the chain\u2019s tier); setup, weekly actions over ' + row.farm_hold_days + ' days and the final review come to about $' + farmFeesFor(row.chains, row.farm_hold_days) + ', matching board.json. Capital follows TVL ($50 under $50M up to $500 at $5B+); the hold follows age (30\u201390 days).' }),
      el('p', { class: 'sub', text: 'The verdict reads the odds, the seven-day change and the expected value per farm dollar (launch value x odds / capital) together: FARM at odds of 50% or better with real expected value, CONSIDER from 38%, WAIT while TVL is falling fast, SKIP below that. The plan below is costed end to end; the final step states the snapshot-based triggers for keeping, growing or unwinding the position.' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var parts = splitStep(s);
        return el('li', null, el('b', { text: parts.action }), parts.tail ? el('span', { class: 'cost', text: parts.tail }) : null);
      })),
      el('p', { class: 'sub', text: 'Costs are planning figures: capital stays in the position, network fees follow the chain\u2019s usual tier, and no step ever pays a third party to claim. Any airdrop remains the protocol\u2019s choice, never a guarantee.' })
    ));
    dialog.appendChild(whyRank(row));
    dialog.appendChild(sizeCurve(row));
    dialog.appendChild(oddsDrivers(row));
    dialog.appendChild(riskFlags(row));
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
    shell.appendChild(modelCard());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    shell.appendChild(el('p', { class: 'foot', text: 'Source: ' + DATA.source + '. The snapshot is frozen: this page renders offline from data.js alone, refitting its models from the peer tables data.js carries. \u201cRecords no token\u201d is DefiLlama\u2019s record, not proof a token does not exist.' }));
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
