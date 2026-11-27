// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !window.RadarQuery) {
    app.textContent = 'Dashboard data is unavailable. Generate the output with main.ts and open dashboard/index.html from that output folder.';
    app.setAttribute('aria-busy', 'false');
    return;
  }
  var query = window.RadarQuery;
  var state = query.read(window.location.hash);
  var detailRows = new Map(DATA.rows.map(function (row) { return [row.slug, row]; }));

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  // The model in one function: the page recomputes a row from the snapshot figures and checks the
  // number board.json carries, so the page's code and the board's data are visibly the same arithmetic.
  function impliedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.base_multiple * growthMult * maturity));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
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

  function writeHash() {
    var next = query.write(state);
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  function rows() {
    if (state.tab === 'live') return query.filter(DATA.live, { ...state, scope: 'all' });
    return query.filter(DATA.rows, state);
  }

  function update() {
    writeHash();
    renderResults();
  }

  function field(id, label, input) {
    return el('div', { class: 'field' }, el('label', { for: id, text: label }), input);
  }

  function optionField(id, label, stateKey, options) {
    var select = el('select', { id: id }, options.map(function ([value, text]) {
      return el('option', { value: value, text: text, selected: state[stateKey] === value ? '' : null });
    }));
    select.addEventListener('change', function () {
      state[stateKey] = select.value;
      update();
    });
    return field(id, label, select);
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'Covers the sealed $' + Math.round(DATA.floor_usd / 1e6) + 'M TVL watchlist and ' + DATA.early_size + ' early candidates. Rankings estimate conditional token value using the recorded snapshot.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function controls() {
    var data = DATA.rows.concat(DATA.live);
    var categories = Array.from(new Set(data.map(function (row) { return row.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(data.flatMap(function (row) { return row.chains; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Name, category or chain', value: state.q });
    search.addEventListener('input', function () { state.q = search.value; update(); });
    var scope = optionField('scope', 'Coverage', 'scope', [
      ['all', 'All protocols'], ['watchlist', 'Watchlist'], ['early', 'Early radar']
    ]);
    var tabs = [['pre-token', 'Pre-token'], ['live', 'Live token']].map(function ([tab, label]) {
      return el('button', {
        type: 'button', 'aria-pressed': String(state.tab === tab), 'data-tab': tab, text: label,
        onclick: function () { state.tab = tab; update(); }
      });
    });
    return el('div', { class: 'controls' },
      field('q', 'Search', search),
      optionField('category', 'Category', 'category', [['all', 'All categories']].concat(categories.map(function (c) { return [c, c]; }))),
      optionField('chain', 'Chain', 'chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; }))),
      scope,
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, tabs)),
      el('span', { class: 'count', id: 'result-count', role: 'status' })
    );
  }

  function sortHeader(key, label) {
    var active = state.sort === key;
    return el('th', { scope: 'col', 'aria-sort': active ? (state.dir > 0 ? 'ascending' : 'descending') : null },
      el('button', { type: 'button', 'data-sort': key, onclick: function () {
        state.dir = active ? -state.dir : (key === 'rank' || key === 'name' || key === 'risk' ? 1 : -1);
        state.sort = key;
        update();
        document.querySelector('[data-sort="' + key + '"]').focus();
      } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = query.sort(rows(), state.sort, state.dir);
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = state.chain = state.scope = 'all';
          ['q', 'category', 'chain', 'scope'].forEach(function (id) {
            document.getElementById(id).value = id === 'q' ? '' : 'all';
          });
          update();
          document.getElementById('q').focus(); } })
      ));
    }
    var max = list.reduce(function (highest, row) { return Math.max(highest, row.implied_value_usd); }, 1);
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'num', text: String(r.evidence.risk_score) }),
        el('td', { class: 'num', text: String(r.evidence.confidence_score) }),
        el('td', null, el('span', { class: 'status', text: r.watchlist ? 'Watchlist' : 'Early radar' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Select a protocol for its valuation, evidence and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            sortHeader('risk', 'Risk / 100'),
            sortHeader('confidence', 'Evidence / 100'),
            el('th', { scope: 'col', text: 'Coverage' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var list = rows();
    if (!list.length) {
      return el('div', { class: 'panel empty' }, el('p', { text: 'No live-token protocols match these filters.' }));
    }
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), sortHeader('risk', 'Risk / 100'),
            sortHeader('confidence', 'Evidence / 100'),
            el('th', { scope: 'col', text: 'Coverage' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'BYBLACK uses category-specific market-cap-to-TVL comparable multiples, shrunk toward the snapshot-wide peer median. Each peer ratio is bounded before aggregation.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x ' + 'category multiple' + ' x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') )'
      ),
      el('p', { class: 'sub', text: 'TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. The early radar is every pre-token protocol below the watchlist floor, by TVL, and the live-token protocols are set aside with their market caps shown.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = detailRows.get(slug);
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = row.farm_steps;
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Days since listing' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(impliedOf(row, DATA.model)) + (impliedOf(row, DATA.model) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Valuation scenarios' }),
      el('p', { text: 'Peer multiple ' + row.base_multiple.toFixed(4) + '× across ' + row.evidence.peer_count + ' category and ' + row.evidence.market_peer_count + ' market comparables.' }),
      el('div', { class: 'equation' },
        scenario('Lower quartile stress', row.bear_value_usd),
        scenario('Median estimate', row.implied_value_usd),
        scenario('Upper quartile stress', row.bull_value_usd)
      ),
      el('p', { class: 'sub', text: 'Peer quartiles widen when evidence is thin. These are conditional valuation scenarios.' }),
      factorList('Observed risk', row.evidence.risk_score, row.evidence.risk_factors, '+'),
      factorList('Evidence coverage', row.evidence.confidence_score, row.evidence.confidence_gaps, '−'),
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function scenario(label, value) {
    return el('div', null, el('span', { text: label }), el('b', { class: 'num', text: fmtUsd(value) }));
  }

  function factorList(label, score, factors, sign) {
    return el('div', { class: 'evidence-factors' },
      el('h3', { text: label + ' ' + score + '/100' }),
      factors.length ? el('ul', null, factors.map(function (factor) {
        return el('li', { text: factor.label + ' (' + sign + factor.points + ')' });
      })) : el('p', { class: 'sub', text: 'No factors flagged by this snapshot.' })
    );
  }

  var results = el('div', { id: 'results' });
  var shell = el('div', { class: 'shell' }, header(), lede(), controls(), results, dialog);
  app.appendChild(shell);
  app.setAttribute('aria-busy', 'false');

  function renderResults() {
    results.textContent = '';
    var live = state.tab === 'live';
    document.getElementById('scope').disabled = live;
    document.getElementById('result-count').textContent = rows().length + ' protocols';
    shell.querySelectorAll('[data-tab]').forEach(function (tab) {
      tab.setAttribute('aria-pressed', String(tab.getAttribute('data-tab') === state.tab));
    });
    results.appendChild(live ? liveTable() : boardTable());
    if (!live) results.appendChild(modelPanel());
  }

  renderResults();
  if (state.selected) openDetail(state.selected);
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
