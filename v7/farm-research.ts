import type { SnapshotProtocol } from '../anchored/lib/model.ts';

export interface ResearchSource {
  label: string;
  url: string;
  supports: string;
}

export interface FarmResearch {
  checked_on: string;
  status: 'protocol-specific research' | 'token-record conflict';
  note: string;
  sources: ResearchSource[];
  steps: [string, string, string];
}

const researchBySlug: Record<string, FarmResearch> = {
  'steakhouse-financial': {
    checked_on: '2026-12-12',
    status: 'protocol-specific research',
    note: 'Official materials describe a vault curator. Vault activity is not evidence of a Steakhouse token or reward campaign.',
    sources: [
      { label: 'Steakhouse vault setup and controls', url: 'https://www.steakhouse.financial/docs/risk-management/monitoring/vault-setup-and-controls', supports: 'Describes the 7-day action timelock, depositor guardian and veto controls.' },
      { label: 'Steakhouse current product lines', url: 'https://www.steakhouse.financial/docs/products/vault-products/current', supports: 'Distinguishes Prime, High Yield and Turbo vault families, including different collateral and timelock profiles.' },
    ],
    steps: [
      'Read the official vault setup page and note the vault owner, timelock, guardian and veto process. Do not connect a wallet. Cost: $0. Time: 15–20 minutes.',
      'Use the official product page to choose one named vault and record its asset, network, curator and published terms. If no exact deployment matches the snapshot networks, stop. Cost: $0. Time: 10–15 minutes.',
      'Compare the published vault address and withdrawal terms with the relevant chain explorer; record any queue, fee or liquidity limit. Do not deposit to qualify for an unverified campaign. Cost: $0. Time: 10–15 minutes.',
    ],
  },
  veda: {
    checked_on: '2026-12-12',
    status: 'protocol-specific research',
    note: 'Veda documentation describes vault infrastructure and vault-share tokens. Those receipt tokens represent vault assets and do not establish a Veda network token or rewards campaign.',
    sources: [
      { label: 'Veda vault architecture and asset flow', url: 'https://docs.veda.tech/architecture-and-flow-of-funds', supports: 'Documents Teller deposits and withdrawals, manager permissions, vault shares and queued exits.' },
      { label: 'Veda terms and vault-token definition', url: 'https://www.veda.tech/terms', supports: 'Defines vault tokens as interests in vault assets issued by an individual vault.' },
    ],
    steps: [
      'Read Veda’s flow-of-funds page and identify the named partner vault, Teller, underlying assets and approved strategy actions. Veda is infrastructure; do not assume a direct user campaign. Cost: $0. Time: 15–20 minutes.',
      'For a vault deployed on a recorded network, compare the official deployment details with the chain explorer and record the vault-share token address. Treat that receipt token as a claim on vault assets, not as a Veda token. Cost: $0. Time: 10–15 minutes.',
      'Check the vault-specific redemption terms for share locks, withdrawal queue maturity, solver window and fees. Stop if the partner deployment or exit terms cannot be matched. Cost: $0. Time: 10–15 minutes.',
    ],
  },
  usdd: {
    checked_on: '2026-12-12',
    status: 'token-record conflict',
    note: 'The official USDD guide documents minting USDD against collateral. The sealed DefiLlama row has no token fields, so this is an identity/data conflict, not a credible unissued-token lead.',
    sources: [
      { label: 'USDD official getting-started guide', url: 'https://docs.usdd.io/user-guide/getting-started', supports: 'Documents existing USDD vault minting, payback and collateral withdrawal actions.' },
    ],
    steps: [
      'Read the official USDD guide and record the collateral vault, mint and repayment actions. Its documented USDD unit conflicts with the snapshot’s empty token fields; do not treat this record as a new-token opportunity. Cost: $0. Time: 10–15 minutes.',
      'Compare the guide’s named networks and contract references with the snapshot and the official chain explorer. Record the mismatch; do not submit a mint transaction to test it. Cost: $0. Time: 10–15 minutes.',
      'Check official documentation for a separate, named reward campaign. If none is published, mark campaign status unknown and stop; do not infer an airdrop from stablecoin use. Cost: $0. Time: 10 minutes.',
    ],
  },
  'bittensor-dtao': {
    checked_on: '2026-12-12',
    status: 'token-record conflict',
    note: 'Official Bittensor documentation says subnet alpha tokens have existed since the dTAO upgrade. The snapshot row names the token mechanism, so resolve the indexed entity before treating it as an unissued-token project.',
    sources: [
      { label: 'Bittensor emissions and subnet alpha tokens', url: 'https://www.bittensor.com/docs/concepts/emissions', supports: 'States that subnet alpha tokens date from the dTAO upgrade and explains their issuance.' },
    ],
    steps: [
      'Read the official emissions page and distinguish network TAO from a subnet alpha token. Record which Bittensor entity the DefiLlama slug describes before considering any launch thesis. Cost: $0. Time: 10–15 minutes.',
      'Select one subnet only if the protocol identity is clear, then verify its alpha-token pool and current terms using official Bittensor documentation. Do not stake TAO as a speculative farming step. Cost: $0. Time: 10–15 minutes.',
      'Compare the subnet identifier and token address with the official explorer. If the snapshot row still cannot be matched to one unissued project, mark it identity-ambiguous and stop. Cost: $0. Time: 10–15 minutes.',
    ],
  },
};

export function farmResearch(row: SnapshotProtocol): FarmResearch | null {
  const note = researchBySlug[row.slug];
  if (!note) return null;
  return {
    ...note,
    sources: note.sources.map(source => ({ ...source })),
    steps: [...note.steps] as [string, string, string],
  };
}
