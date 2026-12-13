(function () {
  'use strict';

  const sortable = new Set(['rank', 'name', 'tvl', 'growth', 'age', 'risk', 'confidence', 'implied', 'market-cap']);
  const views = new Set(['radar', 'discovery', 'compare']);
  const scopes = new Set(['all', 'watchlist', 'early']);

  const reviews = new Set(['all', 'elevated_risk', 'limited_category_peers', 'incomplete_snapshot']);

  function read(hash) {
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const sort = params.get('sort');
    const scope = params.get('scope');
    const view = params.get('view');
    const review = params.get('review');
    return {
      view: views.has(view) ? view : 'radar',
      q: params.get('q') || '',
      category: params.get('category') || 'all',
      chain: params.get('chain') || 'all',
      scope: scopes.has(scope) ? scope : 'all',
      review: reviews.has(review) ? review : 'all',
      tab: params.get('tab') === 'live' ? 'live' : 'pre-token',
      sort: sortable.has(sort) ? sort : 'rank',
      dir: params.get('dir') === 'desc' ? -1 : 1,
      selected: params.get('p'),
    };
  }

  function write(state) {
    const params = new URLSearchParams();
    if (views.has(state.view) && state.view !== 'radar') params.set('view', state.view);
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.scope !== 'all') params.set('scope', state.scope);
    if (reviews.has(state.review) && state.review !== 'all') params.set('review', state.review);
    if (state.tab === 'live') params.set('tab', 'live');
    if (state.sort !== 'rank') params.set('sort', state.sort);
    if (state.dir < 0) params.set('dir', 'desc');
    if (state.selected) params.set('p', state.selected);
    return params.toString();
  }

  function filter(rows, state) {
    const query = typeof state.q === 'string' ? state.q : '';
    const category = state.category || 'all';
    const chain = state.chain || 'all';
    const scope = state.scope || 'all';
    const review = state.review || 'all';
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((row) => {
      if (!row || typeof row !== 'object') return false;
      if (category !== 'all' && (row.category || 'Other') !== category) return false;
      const chains = Array.isArray(row.chains) ? row.chains.filter((item) => typeof item === 'string') : [];
      if (chain !== 'all' && !chains.includes(chain)) return false;
      if (scope === 'watchlist' && !row.watchlist) return false;
      if (scope === 'early' && row.watchlist) return false;
      if (review !== 'all' && !row.review?.[review]) return false;
      if (!terms.length) return true;
      const searchable = [row.name, row.slug, row.category, ...chains]
        .filter((value) => typeof value === 'string').join(' ').toLowerCase();
      return terms.every((term) => searchable.includes(term));
    });
  }

  function clearFilters(state) {
    return { ...state, q: '', category: 'all', chain: 'all', scope: 'all', review: 'all' };
  }

  const values = {
    rank: (row) => row.rank,
    implied: (row) => row.implied_value_usd,
    name: (row) => typeof row.name === 'string' ? row.name.toLowerCase() : null,
    tvl: (row) => row.tvl_usd,
    growth: (row) => row.change_7d,
    age: (row) => row.age_days,
    risk: (row) => row.evidence?.risk_score,
    confidence: (row) => row.evidence?.confidence_score,
    'market-cap': (row) => row.mcap_usd,
  };

  function sort(rows, key, direction) {
    const value = values[key] ?? values.rank;
    const dir = direction === -1 ? -1 : 1;
    const textSort = key === 'name';
    const validValue = (candidate) => candidate == null
      || (textSort ? typeof candidate !== 'string' : typeof candidate !== 'number' || !Number.isFinite(candidate))
      ? null : candidate;
    const compareText = (left, right) => left < right ? -1 : left > right ? 1 : 0;
    const compareRank = (left, right) => {
      const a = Number.isFinite(left.rank) ? left.rank : null;
      const b = Number.isFinite(right.rank) ? right.rank : null;
      if (a == null) return b == null ? compareText(left.slug || '', right.slug || '') : 1;
      if (b == null) return -1;
      return compareText(a, b) || compareText(left.slug || '', right.slug || '');
    };
    return rows.slice().sort((left, right) => {
      const a = validValue(value(left));
      const b = validValue(value(right));
      if (a == null) return b == null ? compareRank(left, right) : 1;
      if (b == null) return -1;
      if (a < b) return -dir;
      if (a > b) return dir;
      return compareRank(left, right);
    });
  }

  window.RadarQuery = { read, write, filter, clearFilters, sort };
})();
