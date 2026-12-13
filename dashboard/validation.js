(function () {
  'use strict';

  function errorFactor(logError) {
    if (!Number.isFinite(logError) || logError < 0) return null;
    var factor = Math.exp(logError);
    return Number.isFinite(factor) ? factor : null;
  }

  function summarize(report) {
    if (!report || !report.nested) return null;
    var nested = report.nested;
    var selected = errorFactor(nested.median_absolute_log_error);
    var reference = errorFactor(nested.reference_median_absolute_log_error);
    var coverage = nested.peer_interval_coverage;
    if (selected === null || reference === null || !Number.isFinite(coverage)
      || coverage < 0 || coverage > 1) return null;

    return {
      peer_count: report.peer_count,
      family_count: report.family_count,
      selected_error_factor: selected,
      reference_error_factor: reference,
      interval_coverage_percent: coverage * 100,
    };
  }

  function boardIssues(data, expectedSize) {
    var issues = [];
    var expected = Number.isInteger(expectedSize) && expectedSize > 0 ? expectedSize : 195;
    if (!data || !Array.isArray(data.rows)) return ['ranked rows are missing'];
    if (data.board_size !== expected) issues.push('declared board size must be ' + expected);
    if (data.rows.length !== expected) issues.push('ranked row count must be ' + expected);
    if (!Array.isArray(data.category_validation)) issues.push('category validation references are missing');
    if (!Array.isArray(data.discovery) || !Array.isArray(data.live)) issues.push('dashboard datasets are missing');
    if (!data.review_thresholds || !Number.isFinite(data.review_thresholds.elevatedRisk)
      || !Number.isInteger(data.review_thresholds.minimumCategoryPeers)) issues.push('review filter thresholds are invalid');
    if (!data.validation || typeof data.validation.selected !== 'string' || !Array.isArray(data.validation.candidates)
      || (data.validation.nested && !summarize(data.validation))) issues.push('valuation validation details are invalid');
    if (data.validation && Array.isArray(data.validation.candidates) && data.validation.candidates.some(function (candidate) {
      return !candidate || typeof candidate.model !== 'string' || !Number.isFinite(candidate.median_absolute_log_error);
    })) issues.push('valuation candidate metrics are invalid');
    if (Array.isArray(data.category_validation) && data.category_validation.some(function (entry) {
      return !entry || typeof entry.category !== 'string' || !Number.isFinite(entry.count)
        || !Number.isFinite(entry.range_coverage) || !Number.isFinite(entry.median_absolute_log_error);
    })) issues.push('category validation details are invalid');

    var seen = new Set();
    var required = [
      'name', 'category', 'chains', 'evidence', 'review', 'farm', 'farm_steps',
      'model_evidence', 'valuation', 'risk_indicators'
    ];
    var requiredPaths = [
      'farm.opportunity', 'farm.opportunity_reason', 'farm.first_step', 'farm.stop_when',
      'farm.deployment', 'farm.continue_when', 'farm.exit_condition', 'farm.capital_risk',
      'model_evidence.reliability', 'model_evidence.size_value', 'model_evidence.size_exponent',
      'model_evidence.category_multiplier', 'model_evidence.momentum_multiplier', 'model_evidence.age_multiplier',
      'model_evidence.category_peers', 'model_evidence.market_peers', 'model_evidence.outside_market_peer_tvl',
      'valuation.method', 'valuation.interval_method', 'evidence.peer_count', 'evidence.market_peer_count',
      'evidence.risk_score', 'evidence.confidence_score', 'evidence.risk_factors', 'evidence.confidence_gaps',
      'review.elevated_risk', 'review.downside_percent', 'review.upside_multiple',
      'review.observed_field_count', 'review.observed_field_total'
    ];
    function valueAt(object, path) {
      return path.split('.').reduce(function (value, key) { return value == null ? undefined : value[key]; }, object);
    }
    for (var rowIndex = 0; rowIndex < data.rows.length; rowIndex++) {
      if (!(rowIndex in data.rows)) issues.push('row ' + (rowIndex + 1) + ' is missing');
    }
    data.rows.forEach(function (row, index) {
      var label = 'row ' + (index + 1);
      if (!row || typeof row !== 'object') {
        issues.push(label + ' is not an object');
        return;
      }
      if (!Number.isInteger(row.rank) || row.rank !== index + 1) issues.push(label + ' has an inconsistent rank');
      if (typeof row.slug !== 'string' || !row.slug.trim()) issues.push(label + ' has no protocol identifier');
      else if (seen.has(row.slug)) issues.push(label + ' duplicates protocol ' + row.slug);
      else seen.add(row.slug);
      required.forEach(function (key) {
        if (row[key] === null || row[key] === undefined) issues.push(label + ' is missing ' + key);
      });
      requiredPaths.forEach(function (path) {
        if (valueAt(row, path) === undefined) issues.push(label + ' is missing ' + path);
      });
      ['model_evidence.size_value', 'model_evidence.size_exponent', 'model_evidence.category_multiplier',
        'model_evidence.momentum_multiplier', 'model_evidence.age_multiplier', 'model_evidence.category_peers',
        'model_evidence.market_peers', 'evidence.risk_score', 'evidence.confidence_score',
        'review.downside_percent', 'review.upside_multiple', 'review.observed_field_count',
        'review.observed_field_total'].forEach(function (path) {
        if (!Number.isFinite(valueAt(row, path))) issues.push(label + ' has invalid ' + path);
      });
      ['farm.opportunity', 'farm.opportunity_reason', 'farm.first_step', 'farm.stop_when', 'farm.deployment',
        'farm.continue_when', 'farm.exit_condition', 'farm.capital_risk', 'model_evidence.reliability',
        'valuation.method', 'valuation.interval_method'].forEach(function (path) {
        var value = valueAt(row, path);
        if (typeof value !== 'string' || !value.trim()) issues.push(label + ' has invalid ' + path);
      });
      ['evidence.risk_factors', 'evidence.confidence_gaps'].forEach(function (path) {
        if (!Array.isArray(valueAt(row, path))) issues.push(label + ' has invalid ' + path);
      });
      if (typeof valueAt(row, 'model_evidence.outside_market_peer_tvl') !== 'boolean') {
        issues.push(label + ' has invalid model_evidence.outside_market_peer_tvl');
      }
      if (typeof row.name !== 'string' || !row.name.trim()) issues.push(label + ' has no protocol name');
      if (!Array.isArray(row.chains) || !row.chains.length || row.chains.some(function (chain) { return typeof chain !== 'string' || !chain.trim(); })) {
        issues.push(label + ' has invalid chain details');
      }
      if (!Array.isArray(row.farm_steps) || !row.farm_steps.length || row.farm_steps.some(function (step) { return typeof step !== 'string' || !step.trim(); })) {
        issues.push(label + ' has no actionable farm steps');
      }
      if (!Array.isArray(row.risk_indicators) || row.risk_indicators.some(function (indicator) {
        return !indicator || typeof indicator.label !== 'string' || !indicator.label.trim();
      })) issues.push(label + ' has invalid risk indicators');
      ['implied_value_usd', 'bear_value_usd', 'bull_value_usd'].forEach(function (key) {
        if (!Number.isFinite(row[key])) issues.push(label + ' has invalid ' + key);
      });
      if (row.farm && row.farm.research) {
        if (typeof row.farm.research.note !== 'string' || !row.farm.research.note.trim()
          || typeof row.farm.research.checked_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.farm.research.checked_on)) {
          issues.push(label + ' has incomplete research details');
        }
        if (!Array.isArray(row.farm.research.sources) || !row.farm.research.sources.length) issues.push(label + ' has invalid research sources');
        else row.farm.research.sources.forEach(function (source) {
          if (!source || typeof source.label !== 'string' || !source.label.trim()
            || typeof source.supports !== 'string' || !source.supports.trim()
            || typeof source.url !== 'string' || !/^https:\/\//i.test(source.url)) {
            issues.push(label + ' has a broken research source reference');
          }
        });
      }
    });
    return issues;
  }

  window.RadarValidation = { errorFactor: errorFactor, summarize: summarize, boardIssues: boardIssues };
})();
