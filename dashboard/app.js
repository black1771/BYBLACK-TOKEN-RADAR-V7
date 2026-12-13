// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !window.RadarQuery || !window.RadarElite || !window.RadarScenario
    || !window.RadarValidation || typeof window.RadarValidation.boardIssues !== 'function') {
    app.textContent = 'Dashboard data is unavailable. Generate the output with main.ts and open dashboard/index.html from that output folder.';
    app.setAttribute('aria-busy', 'false');
    return;
  }
  var integrityIssues = window.RadarValidation.boardIssues(DATA, 195);
  if (integrityIssues.length) {
    app.textContent = 'Dashboard data failed integrity checks (' + integrityIssues.length
      + '). Regenerate the V7 package before using this board.';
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

  function writeHash() {
    var next = query.write(state);
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  function rows() {
    if (state.tab === 'live') return query.filter(DATA.live, { ...state, scope: 'all', review: 'all' });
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
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'BYBLACK / TOKEN RADAR' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.edition })
      )
    );
  }

  function lede() {
    var top = DATA.rows[0];
    return el('section', { class: 'lede elite-lede' },
      el('div', null,
        el('p', { class: 'eyebrow', text: DATA.edition }),
        el('h1', { text: 'Token Launch Radar' }),
        el('p', { text: 'Explore conditional launch values and compare what it would cost to investigate a farm opportunity.' }),
        el('p', { class: 'snapshot-caveat', text: 'Candidate status means the snapshot records no token fields. It does not prove that a token does not exist.' })
      ),
      el('div', { class: 'hero-stats' },
        metric('Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size),
        metric('Ranked candidates', DATA.board_size),
        metric('Snapshot decisions', DATA.discovery.length)
      ),
      el('div', { class: 'leading-decision' },
        el('div', null,
          el('span', { class: 'eyebrow', text: 'Top conditional valuation' }),
          el('strong', { text: top.name + ' · ' + fmtUsd(top.implied_value_usd) }),
          el('p', { class: 'sub', text: 'Conditional range ' + fmtUsd(top.bear_value_usd) + '–' + fmtUsd(top.bull_value_usd) }),
          el('p', { class: 'sub', text: top.model_evidence.reliability + ' · Launch probability and campaign eligibility unknown' })
        ),
        el('button', { type: 'button', class: 'button', text: 'Review opportunity', onclick: function () { openDetail(top.slug); } })
      )
    );
  }

  function metric(label, value) {
    return el('div', { class: 'hero-metric' }, el('span', { text: label }), el('b', { text: String(value) }));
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
    var thresholds = DATA.review_thresholds;
    var review = optionField('review', 'Review flags', 'review', [
      ['all', 'All assessments'],
      ['elevated_risk', 'Risk score ≥ ' + thresholds.elevatedRisk],
      ['limited_category_peers', 'Fewer than ' + thresholds.minimumCategoryPeers + ' category peers'],
      ['incomplete_snapshot', 'Missing snapshot signals']
    ]);
    var tabs = [['pre-token', 'No token recorded'], ['live', 'Token recorded']].map(function ([tab, label]) {
      return el('button', {
        type: 'button', 'aria-pressed': String(state.tab === tab), 'data-tab': tab, text: label,
        onclick: function () { state.tab = tab; update(); }
      });
    });
    return el('div', { class: 'controls' },
      field('q', 'Search', search),
      optionField('category', 'Category', 'category', [['all', 'All categories']].concat(categories.map(function (c) { return [c, c]; }))),
      optionField('chain', 'Chain', 'chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; }))),
      scope, review,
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
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state = query.clearFilters(state);
          ['q', 'category', 'chain', 'scope', 'review'].forEach(function (id) {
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
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
          el('small', { class: 'sub value-range', text: fmtUsd(r.bear_value_usd) + ' – ' + fmtUsd(r.bull_value_usd) })
        )),
        el('td', { class: 'num' }, el('span', { class: 'risk-score' + (r.review.elevated_risk ? ' risk-elevated' : ''), text: String(r.evidence.risk_score) })),
        el('td', { class: 'num', text: String(r.evidence.confidence_score) }),
        el('td', null,
          el('span', { class: 'status', text: r.watchlist ? 'Watchlist' : 'Early radar' }),
          r.farm.research && r.farm.research.status === 'token-record conflict'
            ? el('span', { class: 'status status-conflict', text: 'Token evidence conflict' }) : null
        )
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
    var keys = ['name', 'tvl', 'growth', 'market-cap'];
    var list = keys.includes(state.sort) ? query.sort(rows(), state.sort, state.dir) : rows();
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
          el('caption', { class: 'sub', text: 'A positive market cap is recorded for these protocols. They are shown separately from candidates with no token fields recorded.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), sortHeader('name', 'Protocol'), sortHeader('tvl', 'TVL'), sortHeader('growth', '7d'), sortHeader('market-cap', 'Market cap'),
            el('th', { scope: 'col', text: 'Coverage' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var report = DATA.validation;
    var validation = window.RadarValidation.summarize(report);
    var methods = {
      reference: 'TVL × blended category and market multiple × momentum multiplier × maturity multiplier.',
      'global-multiple': 'TVL × the market median peer multiple.',
      'robust-size': 'A robust log–log TVL fit with category residuals shrunk toward the market.',
      'robust-size-momentum': 'The robust category-adjusted TVL fit × a bounded seven-day TVL momentum multiplier.',
      'robust-size-momentum-age': 'The robust category-adjusted TVL fit × bounded seven-day TVL momentum × a bounded age multiplier.'
    };
    var candidateRows = report.candidates.map(function (candidate) {
      var factor = window.RadarValidation.errorFactor(candidate.median_absolute_log_error);
      return el('li', { text: candidate.model + ' · ' + candidate.median_absolute_log_error.toFixed(3)
        + (factor === null ? '' : ' log error (' + factor.toFixed(2) + '× ratio factor)') });
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'Valuation and validation' }),
      el('p', { text: 'Selected model: ' + report.selected + ' · ' + report.peer_count + ' live peers in ' + report.family_count + ' groups.' }),
      el('p', { class: 'sub', text: methods[report.selected] }),
      report.nested ? el('div', null,
        el('p', { class: 'sub', text: 'Median absolute log error by candidate (lower is better)' }),
        el('ul', null, candidateRows),
        el('p', { text: 'Nested holdout: ' + validation.peer_count + ' live peers in ' + validation.family_count
          + ' linked-token/version groups. Median absolute log error corresponds to a ' + validation.selected_error_factor.toFixed(2)
          + '× multiplicative ratio factor; reference model: ' + validation.reference_error_factor.toFixed(2)
          + '×. Peer interval coverage: ' + validation.interval_coverage_percent.toFixed(1) + '%.' }),
        el('p', { class: 'sub', text: 'Candidate scores above use cross-validation for model selection; nested holdout repeats selection inside each training fold. Both evaluate current peer market caps, not launch outcomes.' })
      ) : el('p', { class: 'sub', text: 'The reference model is used when fewer than ' + report.minimum_families + ' peer groups are available.' }),
      el('p', { class: 'sub', text: 'Validation holds out peers whose token market caps are recorded and measures those current market caps. It does not test future launches. Risk scores summarize snapshot signals on a 0–100 scale.' })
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
    var model = row.model_evidence;
    var categoryValidation = DATA.category_validation.find(function (entry) { return entry.category === row.category; });
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-decision' },
      el('h3', { text: 'First farm decision' }),
      el('p', { class: 'eyebrow', text: row.farm.opportunity }),
      row.farm.research ? el('p', {
        class: row.farm.research.status === 'token-record conflict' ? 'research-conflict' : 'research-note',
        text: row.farm.research.note + ' Checked ' + row.farm.research.checked_on + '.'
      }) : null,
      el('p', { class: 'sub', text: row.farm.opportunity_reason }),
      el('p', { text: row.farm.first_step }),
      el('p', { class: 'sub', text: '15–30 minutes · $0 for research · Mainnet costs and campaign eligibility unknown' }),
      el('p', { class: 'sub', text: row.farm.stop_when }),
      el('div', { class: 'detail-actions' },
        el('button', { type: 'button', class: 'button', text: 'Use in scenario A', onclick: function () { compareFromDetail(0, row.slug); } }),
        el('button', { type: 'button', class: 'button', text: 'Use in scenario B', onclick: function () { compareFromDetail(1, row.slug); } })
      )
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Conditional token value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Days since listing' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model: ' + row.valuation.method + '. Launch probability is unavailable from this snapshot.' }),
      el('dl', { class: 'factor-grid' },
        metric('TVL curve value', fmtUsd(model.size_value)),
        metric('Size exponent', model.size_exponent.toFixed(3)),
        metric('Category factor', model.category_multiplier.toFixed(3) + '×'),
        metric('Momentum factor', model.momentum_multiplier.toFixed(3) + '×'),
        metric('Age factor', model.age_multiplier.toFixed(3) + '×'),
        metric('Category / market peers', model.category_peers + ' / ' + model.market_peers)
      ),
      el('p', { class: 'sub', text: model.reliability
        + (model.outside_market_peer_tvl ? ' · Extrapolation beyond market peer TVL' : '')
        + (model.market_peer_tvl_min === null ? '' : ' · Peer TVL ' + fmtUsd(model.market_peer_tvl_min) + '–' + fmtUsd(model.market_peer_tvl_max)) + '.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Valuation scenarios' }),
      el('p', { text: row.evidence.peer_count + ' category and ' + row.evidence.market_peer_count + ' market comparables.' }),
      el('div', { class: 'equation' },
        scenario('Lower estimate', row.bear_value_usd),
        scenario('Point estimate', row.implied_value_usd),
        scenario('Upper estimate', row.bull_value_usd)
      ),
      el('p', { class: 'sub', text: 'Range method: ' + row.valuation.interval_method + '. Launch outcome coverage is unknown.' }),
      categoryValidation ? el('p', { class: 'sub', text: 'Held-out live category peers: ' + categoryValidation.count
        + ' · range coverage ' + Math.round(categoryValidation.count * categoryValidation.range_coverage)
        + '/' + categoryValidation.count + ' · median log error ' + categoryValidation.median_absolute_log_error.toFixed(3) + '.' }) : null,
      el('h3', { text: 'Risk indicators' }),
      el('p', { class: 'sub', text: 'Scenario downside is the gap from the point estimate to the lower estimate. It describes valuation uncertainty.' }),
      el('dl', { class: 'review-metrics' },
        el('div', null, el('dt', { text: 'Scenario downside' }), el('dd', { text: Math.round(row.review.downside_percent) + '%' })),
        el('div', null, el('dt', { text: 'Upper / point' }), el('dd', { text: row.review.upside_multiple.toFixed(1) + '×' })),
        el('div', null, el('dt', { text: 'Snapshot signals available' }), el('dd', { text: row.review.observed_field_count + '/' + row.review.observed_field_total }))
      ),
      el('ul', { class: 'indicator-list' }, row.risk_indicators.map(function (indicator) {
        var value = indicator.value === null ? 'Unavailable in snapshot'
          : indicator.unit === 'usd' ? fmtUsd(indicator.value)
            : indicator.unit === 'percent' ? fmtPct(indicator.value) : String(indicator.value);
        return el('li', null, el('span', { text: indicator.label }), el('b', { text: value }));
      })),
      factorList('Observed risk', row.evidence.risk_score, row.evidence.risk_factors, '+'),
      factorList('Evidence coverage', row.evidence.confidence_score, row.evidence.confidence_gaps, '−'),
      el('h3', { text: 'Farm plan' }),
      el('ul', { class: 'farm-conditions' },
        el('li', { text: row.farm.deployment }),
        el('li', { text: row.farm.continue_when }),
        el('li', { text: row.farm.stop_when }),
        el('li', { text: row.farm.exit_condition }),
        el('li', { text: row.farm.capital_risk })
      ),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (row.farm.research && row.farm.research.sources.length) {
      dialog.appendChild(el('section', { class: 'detail-section research-sources' },
        el('h3', { text: 'Official research sources' }),
        el('ul', null, row.farm.research.sources.map(function (source) {
          return el('li', null,
            el('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer', text: source.label }),
            el('p', { class: 'sub', text: source.supports })
          );
        }))
      ));
    }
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

  function compareFromDetail(slot, slug) {
    comparison.choose(slot, slug);
    if (dialog.open) dialog.close();
    state.selected = null;
    selectView('compare');
  }

  var results = el('div', { id: 'results' });
  var ranking = el('section', { id: 'radar-pane' }, controls(), results);
  var ledger = window.RadarElite.discovery(DATA, el, fmtUsd, openDetail);
  var comparison = window.RadarElite.simulator(DATA, el, function (amount) {
    return amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  });
  var panes = { radar: ranking, discovery: ledger, compare: comparison.element };
  var navEntries = [['radar', 'Rankings'], ['discovery', 'Candidate decisions'], ['compare', 'Farm comparison']];
  var nav = el('nav', { class: 'workspace-nav', 'aria-label': 'Radar views' },
    navEntries.map(function ([view, label]) {
      return el('button', { type: 'button', 'data-view': view, text: label,
        onclick: function () { selectView(view); } });
    })
  );
  function selectView(view) {
    state.view = view;
    for (var key of Object.keys(panes)) panes[key].hidden = key !== view;
    nav.querySelectorAll('[data-view]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.view === view));
    });
    writeHash();
  }
  var shell = el('div', { class: 'shell' }, header(), lede(), nav, ranking, ledger, comparison.element, dialog);
  app.appendChild(shell);
  app.setAttribute('aria-busy', 'false');

  function renderResults() {
    results.textContent = '';
    var live = state.tab === 'live';
    document.getElementById('scope').disabled = live;
    document.getElementById('review').disabled = live;
    document.getElementById('result-count').textContent = rows().length + ' protocols';
    shell.querySelectorAll('[data-tab]').forEach(function (tab) {
      tab.setAttribute('aria-pressed', String(tab.getAttribute('data-tab') === state.tab));
    });
    results.appendChild(live ? liveTable() : boardTable());
    if (!live) results.appendChild(modelPanel());
  }

  renderResults();
  selectView(state.view);
  if (state.selected) openDetail(state.selected);
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
