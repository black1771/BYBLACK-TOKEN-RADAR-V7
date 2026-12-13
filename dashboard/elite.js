(function () {
  'use strict';

  const statuses = {
    watchlist: 'Official watchlist',
    ranked: 'Ranked early candidate',
    live: 'Market cap recorded',
    'token-recorded': 'Token identified',
    'threshold-review': 'Threshold review',
    token_conflict: 'Token-record conflict',
    excluded: 'Excluded',
  };

  function discovery(data, el, usd, open) {
    let page = 0;
    const size = 30;
    const results = el('div', { class: 'ledger-results' });
    const search = el('input', { id: 'ledger-search', type: 'search', placeholder: 'Protocol, category or chain' });
    const filter = el('select', { id: 'ledger-status' }, [
      el('option', { value: '', text: 'All decisions' }),
      ...Object.entries(statuses).map(([value, label]) => el('option', { value, text: label })),
    ]);
    const count = el('span', { role: 'status', class: 'sub' });
    const previous = el('button', { type: 'button', class: 'button', text: 'Previous page' });
    const next = el('button', { type: 'button', class: 'button', text: 'Next page' });
    const threshold = data.discovery.filter(row => row.status === 'threshold-review').length;
    const earlyPool = data.discovery.filter(row => row.early_selection);
    const earlyLimit = earlyPool[0]?.early_selection.limit ?? 0;
    const earlySelected = earlyPool.filter(row => row.early_selection.selected).length;
    const cutoffTvl = earlyPool[0]?.early_selection.cutoff_tvl_usd ?? null;
    function render() {
      const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const rows = data.discovery.filter(row => {
        if (filter.value === 'token_conflict') {
          if (row.token_evidence_review?.status !== 'token-record conflict') return false;
        } else if (filter.value && filter.value !== row.status) return false;
        const index = [row.name, row.slug, row.category, ...row.chains].join(' ').toLowerCase();
        return terms.every(term => index.includes(term));
      });
      const start = page * size;
      const visible = rows.slice(start, start + size);
      count.textContent = rows.length
        ? (start + 1) + '–' + (start + visible.length) + ' of ' + rows.length + ' records'
        : 'No matching records';
      previous.disabled = page === 0;
      next.disabled = start + size >= rows.length;
      results.replaceChildren(...visible.map(row => el('article', { class: 'ledger-row' },
        el('div', null,
          el('span', { class: 'eyebrow', text: statuses[row.status] }),
          el('h3', { text: row.name }),
          el('p', { class: 'sub', text: [row.category || 'Unclassified', usd(row.tvl_usd), ...row.chains].join(' · ') }),
          row.early_selection ? el('p', { class: 'sub', text:
            'Early pool #' + row.early_selection.pool_position + ' of ' + row.early_selection.pool_size +
            ' by TVL; top ' + row.early_selection.limit + ' selected, cutoff ' +
            usd(row.early_selection.cutoff_tvl_usd) + '. ' +
            (row.early_selection.selected ? 'Included in the early radar.' : 'Outside the selection cap.')
          }) : null,
          row.rank === null ? null : el('button', { type: 'button', class: 'button text-button', text: 'Open rank #' + row.rank, onclick: () => open(row.slug) })
        ),
        el('div', null,
          el('p', { text: row.reason }),
          el('p', { class: 'sub', text: row.token_record }),
          row.token_evidence_review ? el('div', { class: row.token_evidence_review.status === 'token-record conflict' ? 'research-conflict' : 'research-note' },
            el('p', { text: row.token_evidence_review.note + ' Checked ' + row.token_evidence_review.checked_on + '.' }),
            row.token_evidence_review.sources.map(source => el('p', { class: 'sub' },
              el('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer', text: source.label }),
              el('span', { text: ' — ' + source.supports })
            ))
          ) : null,
          row.candidate_review ? el('p', { class: 'review-note', text: row.candidate_review }) : null,
          row.review ? el('p', { class: 'review-note', text: row.review }) : null
        )
      )));
    }
    function reset() {
      page = 0;
      render();
    }
    search.addEventListener('input', reset);
    filter.addEventListener('change', reset);
    previous.addEventListener('click', () => { page--; render(); });
    next.addEventListener('click', () => { page++; render(); });
    render();
    return el('section', { class: 'workspace-pane', 'aria-labelledby': 'ledger-heading' },
      el('div', { class: 'pane-head' },
        el('h2', { id: 'ledger-heading', text: 'Candidate decisions' }),
        el('p', { class: 'sub', text: data.discovery.length + ' snapshot records · ' + threshold +
          ' reviews above the TVL threshold · ' + earlyPool.length + ' eligible below-floor candidates · ' +
          earlySelected + '/' + earlyLimit + ' selected · TVL cut line ' + usd(cutoffTvl)
        })
      ),
      el('div', { class: 'secondary-controls' },
        el('label', null, 'Search records', search),
        el('label', null, 'Decision', filter),
        el('button', { type: 'button', class: 'button', text: 'Review threshold exclusions', onclick: () => { filter.value = 'threshold-review'; reset(); } }),
        el('button', { type: 'button', class: 'button', text: 'Review token-record conflicts', onclick: () => { filter.value = 'token_conflict'; reset(); } })
      ),
      results,
      el('div', { class: 'pagination' }, previous, count, next)
    );
  }

  function simulator(data, el, usd) {
    const inputs = [
      ['capital', 'Capital at risk ($)', 0, 1],
      ['fees', 'Total entry and exit fees ($)', 0, 0.01],
      ['minutes', 'Time (minutes)', 30, 1],
      ['hourly', 'Time cost ($/hour)', 0, 0.01],
      ['reward', 'Hypothetical reward ($)', 0, 0.01],
      ['lossPercent', 'Stress loss (% of capital)', 0, 0.1],
    ];
    const rows = new Map(data.rows.map(row => [row.slug, row]));
    const summaries = [];
    const headline = el('p', { id: 'comparison-summary', class: 'comparison-summary', role: 'status' });
    const updateHeadline = () => {
      if (!summaries[0] || !summaries[1]) {
        headline.textContent = 'Enter valid inputs for both scenarios to compare.';
        return;
      }
      const difference = Math.abs(summaries[0].stressNet - summaries[1].stressNet);
      const better = summaries[0].stressNet > summaries[1].stressNet ? 0 : 1;
      const label = better === 0 ? 'Scenario A' : 'Scenario B';
      const noRewardDelta = Math.abs(summaries[0].noReward - summaries[1].noReward);
      const noRewardBetter = summaries[0].noReward > summaries[1].noReward ? 'A' : 'B';
      headline.textContent = (difference < 0.005 ? 'Both scenarios have the same stressed result.'
        : label + ' has a ' + usd(difference) + ' higher stressed result. The other would need ' + usd(difference) + ' more reward to tie.')
        + (noRewardDelta < 0.005 ? ' Same no-reward cost.' : ' Without rewards, ' + noRewardBetter + ' costs ' + usd(noRewardDelta) + ' less.');
    };

    function scenario(slot) {
      const select = el('select', { id: 'compare-protocol-' + slot }, data.rows.map((row, i) =>
        el('option', { value: row.slug, text: '#' + row.rank + ' ' + row.name, selected: i === slot ? '' : null })));
      const fields = Object.fromEntries(inputs.map(([id, , value, step]) => [id,
        el('input', { id: 'scenario-' + slot + '-' + id, type: 'number', min: 0, step, value, required: '',
          max: id === 'lossPercent' ? 100 : null })]));
      const summary = el('div', { class: 'scenario-protocol' });
      const outcome = el('dl', { class: 'scenario-outcome' });
      const metric = (label, value) => el('div', null, el('dt', { text: label }), el('dd', { text: usd(value) }));
      function render() {
        const protocol = rows.get(select.value);
        summary.replaceChildren(
          el('strong', { text: protocol.name }),
          el('span', { class: 'sub', text: protocol.farm.category + ' · ' + protocol.farm.deployment }),
          el('span', { class: 'sub', text: protocol.farm.capital_risk }),
          el('b', { text: 'Conditional token value ' + usd(protocol.implied_value_usd) })
        );
        const parameters = Object.fromEntries(Object.entries(fields).map(([id, field]) => [id, field.valueAsNumber]));
        const value = window.RadarScenario.calculate(parameters);
        summaries[slot] = value;
        outcome.replaceChildren(...(value ? [
          metric('Without reward', value.noReward),
          metric('With hypothetical reward', value.rewardNet),
          metric('Capital loss in stress', value.capitalLoss),
          metric('Stress result without reward', value.noRewardStress),
          metric('Stress result with reward', value.stressNet),
          metric('Reward to break even without loss', value.breakEvenNoLoss),
          metric('Reward to break even in stress', value.breakEven),
        ] : [el('div', { class: 'review-note', text: 'Enter nonnegative values and a capital-loss percentage from 0 to 100.' })]));
        updateHeadline();
      }
      select.addEventListener('change', render);
      Object.values(fields).forEach(field => field.addEventListener('input', render));
      render();
      return {
        choose(slug) {
          if (rows.has(slug)) {
            select.value = slug;
            render();
          }
        },
        card: el('fieldset', { class: 'scenario-card' },
          el('legend', { text: slot === 0 ? 'Scenario A' : 'Scenario B' }),
          el('label', null, 'Protocol', select),
          summary,
          el('div', { class: 'scenario-inputs' }, inputs.map(([id, label]) => el('label', null, label, fields[id]))),
          outcome
        ),
      };
    }

    const a = scenario(0);
    const b = scenario(1);
    return {
      choose: (slot, slug) => (slot === 0 ? a : b).choose(slug),
      element: el('section', { class: 'workspace-pane', 'aria-labelledby': 'compare-heading' },
        el('div', { class: 'pane-head' },
          el('h2', { id: 'compare-heading', text: 'Compare farm scenarios' }),
          el('p', { class: 'sub', text: 'Inputs are your assumptions. Zero is the starting value for unspecified fees, reward and capital. Campaign eligibility is unknown.' })
        ),
        headline,
        el('div', { class: 'scenario-grid' }, a.card, b.card)
      ),
    };
  }

  window.RadarElite = { discovery, simulator };
})();
