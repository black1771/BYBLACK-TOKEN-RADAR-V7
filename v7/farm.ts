import type { SnapshotProtocol } from '../anchored/lib/model.ts';
import { farmResearch } from './farm-research.ts';

type Playbook = {
  inspect: string;
  continueWhen: string;
  stopWhen: string;
  exposure: string;
  exit: string;
};

function playbook(category: string): Playbook {
  if (/lend|cdp|collateral|money market/i.test(category)) return {
    inspect: 'Identify a documented supply market and check the underlying asset, utilization, supply cap and withdrawal liquidity',
    continueWhen: 'a documented supply-only or testnet route fits your limits and fees and withdrawals are clear',
    stopWhen: 'borrowing, leverage or an unverified approval is required for the route',
    exposure: 'Asset depeg, contract exposure and unavailable withdrawals; borrowing adds liquidation risk',
    exit: 'Verify that supply can be withdrawn under a higher-utilization scenario and check approval revocation after exit',
  };
  if (/dex|liquidity manager|amm|exchange/i.test(category)) return {
    inspect: 'Compare a documented quote and the reverse quote for the intended size; inspect both assets and the route',
    continueWhen: 'the published route and a read-only quote fit your fee and price-impact limits',
    stopWhen: 'a pool, routing contract or withdrawal path cannot be verified',
    exposure: 'Price impact and asset risk; providing liquidity adds divergence and withdrawal risk',
    exit: 'Estimate the reverse swap or liquidity withdrawal, including fees and minimum received',
  };
  if (/curator|allocator/i.test(category)) return {
    inspect: 'Identify a managed vault and trace its curator mandate, collateral limits and delegated venues',
    continueWhen: 'the mandate, curator permissions and realized withdrawal assets are identifiable',
    stopWhen: 'the curator can change exposures without a clear disclosure or withdrawal path',
    exposure: 'Manager discretion, delegated market exposure and delayed vault redemptions',
    exit: 'Check whether redemption returns a liquid asset and how a paused underlying venue affects withdrawals',
  };
  if (/yield|vault|farm/i.test(category)) return {
    inspect: 'Find the strategy mandate and inspect underlying venues, share accounting, fees and withdrawal queues',
    continueWhen: 'the strategy, share conversion and withdrawal terms are understandable and within your limits',
    stopWhen: 'yield depends on an undisclosed venue or the redemption queue is unclear',
    exposure: 'Strategy and underlying venue losses, share-price changes and queued exits',
    exit: 'Check redeemable assets, the withdrawal queue and any fee at the planned exit size',
  };
  if (/rwa|real world|stablecoin/i.test(category)) return {
    inspect: 'Check redemption terms, eligible jurisdictions, backing and who controls redemption',
    continueWhen: 'eligibility is documented and redemption is independently understandable',
    stopWhen: 'identity, jurisdiction or redemption requirements are unclear or unsuitable',
    exposure: 'Redemption restrictions, issuer and backing risk, and asset depeg',
    exit: 'Identify the official redemption process, minimum and settlement delay before considering exposure',
  };
  if (/staking|restaking/i.test(category)) return {
    inspect: 'Identify the underlying asset and check validator, slashing, token and unbonding documentation',
    continueWhen: 'the product relationship and withdrawal schedule are documented',
    stopWhen: 'the receipt token or unbonding path cannot be verified',
    exposure: 'Slashing, receipt-token depeg, staking contract risk and unbonding delays',
    exit: 'Check unstaking and secondary liquidity in case unbonding takes longer than expected',
  };
  if (/prediction/i.test(category)) return {
    inspect: 'Read the market resolution source and dispute procedure in the public demo or documentation',
    continueWhen: 'a no-capital route exists and the resolution source and payout terms are documented',
    stopWhen: 'market rules are ambiguous or the demo path requires a live stake',
    exposure: 'Outcome risk, venue and resolution disputes, and thin secondary liquidity',
    exit: 'Check the process for closing before resolution and redeeming a resolved position',
  };
  if (/basis/i.test(category)) return {
    inspect: 'Trace both legs of the basis strategy, funding-rate rules and venue custody using documentation',
    continueWhen: 'an unpaid simulation covers both legs and the unwind sequence is clear',
    stopWhen: 'a hedge leg, margin policy or venue dependency cannot be verified',
    exposure: 'Funding-rate reversal, basis widening, incomplete hedges and venue exposure',
    exit: 'Confirm how both legs are unwound, including collateral release and fees',
  };
  if (/derivative|perp|options/i.test(category)) return {
    inspect: 'Read settlement, margin, funding and dispute rules using a demo or read-only venue view',
    continueWhen: 'a documented demo path requires no leveraged position or live deposit',
    stopWhen: 'access requires a deposit, a leveraged position or an unclear settlement venue',
    exposure: 'A live position can incur funding, liquidation, settlement or counterparty losses',
    exit: 'Verify how a position would close and settle before considering any live use',
  };
  if (/bridge|cross chain/i.test(category)) return {
    inspect: 'Check both networks, canonical asset identifiers, finality and the return route in official documentation',
    continueWhen: 'both endpoints and a no-capital test route are documented',
    stopWhen: 'destination redemption, bridge custody or return fees cannot be verified',
    exposure: 'Bridge and destination contracts, asset mismatch and delayed return',
    exit: 'Estimate the reverse bridge or redemption cost and identify the fallback if finality stalls',
  };
  return {
    inspect: 'Find a documented core action and identify its assets, permissions, fees and failure conditions',
    continueWhen: 'product ownership, the action and its reversal can be confirmed in official materials',
    stopWhen: 'the product or a safe exit cannot be identified from official materials',
    exposure: 'Product-specific contract, asset and exit risk is unverified',
    exit: 'Identify the official unwind route and estimate the full cost before taking exposure',
  };
}

function uniqueChains(rawChains: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of rawChains) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(trimmed);
  }
  return unique;
}

function validateFarmSteps(steps: readonly string[], slug: string): string[] {
  if (steps.length < 3 || steps.length > 12) {
    throw new Error(`farmPlan for ${slug} produced ${steps.length} steps; expected 3-12`);
  }
  return steps.map((step, index) => {
    const trimmed = step.trim();
    if (trimmed.length < 20 || trimmed.length > 600) {
      throw new Error(`farmPlan for ${slug} step ${index + 1} has length ${trimmed.length} outside 20..600`);
    }
    return trimmed;
  });
}

export interface FarmPlanSummary {
  total: number;
  researched_count: number;
  conflict_count: number;
  recorded_network_count: number;
  verify_deployment_count: number;
}

/**
 * Summarize farm plan coverage, protocol-specific research, and deployment readiness.
 */
export function summarizeFarmPlans(plans: readonly ReturnType<typeof farmPlan>[]): FarmPlanSummary {
  let researchedCount = 0;
  let conflictCount = 0;
  let recordedNetworkCount = 0;
  let verifyDeploymentCount = 0;
  for (const plan of plans) {
    if (plan.research) {
      researchedCount++;
      if (plan.research.status === 'token-record conflict') conflictCount++;
    }
    if (plan.opportunity === 'Research only') recordedNetworkCount++;
    else verifyDeploymentCount++;
  }
  return {
    total: plans.length,
    researched_count: researchedCount,
    conflict_count: conflictCount,
    recorded_network_count: recordedNetworkCount,
    verify_deployment_count: verifyDeploymentCount,
  };
}

/**
 * Build a deterministic, no-capital-first farm research plan for a snapshot protocol.
 */
export function farmPlan(row: SnapshotProtocol) {
  const name = (row.name.trim() || row.slug).slice(0, 100);
  const category = row.category ?? 'Unclassified';
  const guide = playbook(category);
  const researched = farmResearch(row);
  const chains = uniqueChains(row.chains);
  const deployment = chains.length
    ? 'Recorded networks: ' + chains.slice(0, 3).join(', ').slice(0, 105) + (chains.length > 3 ? ' and others' : '')
    : 'No network was recorded';
  const firstStep = guide.inspect + ' for ' + name + '.';
  const continueWhen = 'Continue review only if ' + guide.continueWhen + '.';
  const stopWhen = 'Stop if ' + guide.stopWhen + '.';
  const steps = validateFarmSteps(researched?.steps ?? [
    firstStep + ' ' + deployment + '. Cost: $0 for research. Time: 15–30 minutes.',
    'For ' + name + ', verify whether official documentation lists a task or points program. ' + continueWhen
      + ' Cost: $0 for verification. Time: 10–15 minutes.',
    'Before any ' + name + ' exposure, ' + guide.exit.charAt(0).toLowerCase() + guide.exit.slice(1) + '. ' + stopWhen
      + ' Cost: execution fees unknown. Time: 10–20 minutes for exit review.',
  ], row.slug);
  return {
    category,
    first_step: firstStep,
    time_minutes: [15, 30],
    research_cost_usd: 0,
    mainnet_cost_usd: null,
    campaign_status: 'unknown',
    opportunity: chains.length ? 'Research only' : 'Verify deployment first',
    opportunity_reason: chains.length
      ? 'A network is recorded and a no-capital research step is available. Reward eligibility is unverified.'
      : 'The snapshot does not identify a network or a reward campaign.',
    deployment: deployment + '. Confirm the route on the selected network.',
    capital_risk: guide.exposure + '.',
    continue_when: continueWhen,
    stop_when: stopWhen,
    exit_condition: guide.exit + '.',
    research: researched ? {
      checked_on: researched.checked_on,
      status: researched.status,
      note: researched.note,
      sources: researched.sources,
    } : null,
    steps,
  };
}
