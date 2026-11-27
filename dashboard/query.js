(function () {
  'use strict';

  const sortable = new Set(['rank', 'name', 'tvl', 'growth', 'age', 'risk', 'confidence', 'implied']);
  const scopes = new Set(['all', 'watchlist', 'early']);

  function read(hash) {
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const sort = params.get('sort');
    const scope = params.get('scope');
    return {
      q: params.get('q') || '',
      category: params.get('category') || 'all',
      chain: params.get('chain') || 'all',
      scope: scopes.has(scope) ? scope : 'all',
      tab: params.get('tab') === 'live' ? 'live' : 'pre-token',
      sort: sortable.has(sort) ? sort : 'rank',
      dir: params.get('dir') === 'desc' ? -1 : 1,
      selected: params.get('p'),
    };
  }

  function write(state) {
    const params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.scope !== 'all') params.set('scope', state.scope);
    if (state.tab === 'live') params.set('tab', 'live');
    if (state.sort !== 'rank') params.set('sort', state.sort);
    if (state.dir < 0) params.set('dir', 'desc');
    if (state.selected) params.set('p', state.selected);
    return params.toString();
  }

  function filter(rows, state) {
    const terms = state.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((row) => {
      if (state.category !== 'all' && (row.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !row.chains.includes(state.chain)) return false;
      if (state.scope === 'watchlist' && !row.watchlist) return false;
      if (state.scope === 'early' && row.watchlist) return false;
      if (!terms.length) return true;
      const searchable = [row.name, row.slug, row.category, ...row.chains].join(' ').toLowerCase();
      return terms.every((term) => searchable.includes(term));
    });
  }

  const values = {
    rank: (row) => row.rank,
    implied: (row) => row.implied_value_usd,
    name: (row) => row.name.toLowerCase(),
    tvl: (row) => row.tvl_usd,
    growth: (row) => row.change_7d,
    age: (row) => row.age_days,
    risk: (row) => row.evidence.risk_score,
    confidence: (row) => row.evidence.confidence_score,
  };

  function sort(rows, key, direction) {
    const value = values[key];
    return rows.slice().sort((left, right) => {
      const a = value(left);
      const b = value(right);
      if (a == null) return b == null ? left.rank - right.rank : 1;
      if (b == null) return -1;
      if (a < b) return -direction;
      if (a > b) return direction;
      return left.rank - right.rank;
    });
  }

  window.RadarQuery = { read, write, filter, sort };
})();
