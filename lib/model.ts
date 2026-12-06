// Launch Radar model: one sealed snapshot in, one ranked board out.
//
// What the board claims
// ---------------------
// A protocol that records no token has no market price, so the board prices the token it may
// issue one day from the snapshot's own evidence, in four moves:
//
//   1. Category multiple. Protocols whose token already trades reveal what the market pays
//      per dollar of TVL in each category: ratio = mcap_usd / tvl_usd. Each ratio is first
//      winsorised to [0.01, 4]: a protocol whose TVL is not its business (a prediction
//      market's collateral pool, say) must not price a whole category. A category's multiple
//      is the median of its winsorised live ratios, shrunk toward the global median by the
//      number of live comparables (prior weight 5) and clamped to [0.02, 2.5], so a category
//      with one comparable leans mostly on the market-wide figure. A category with no live
//      comparable uses the global median. The multiple is a fact about the snapshot,
//      computed at run time: no figure and no protocol name is hardcoded anywhere here.
//   2. Growth. Seven-day TVL growth tilts the multiple: growth_mult = 1 + clamp(change_7d,
//      -50, 100) / 100 x 0.35. An unreported change counts as 0.
//   3. Maturity. A protocol that has run longer with no token has more record to price:
//      maturity_mult = 0.70 + 0.30 x min(age_days, 1460) / 1460, age measured from
//      listed_at to the snapshot's as_of. An unknown listing day counts as 365 days.
//   4. Breadth. Each extra chain is distribution a launch can reach on day one:
//      breadth_mult = 1 + 0.015 x min(chains - 1, 10).
//
//   implied_value_usd = round(tvl_usd x category_multiple x growth_mult x maturity_mult
//                             x breadth_mult), at least 1.
//
// Who is ranked
// -------------
// Every protocol that records no token (no market cap, no CoinGecko id, no symbol) and is a
// plausible launch candidate of its own: the board applies the watchlist's own product
// screen to every row, not just to the watchlist. A row is out when its category is CEX,
// Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking or Restaked BTC, when its name
// ends in a version marker, carries the whole word wrapped, staked or staking, or begins
// with an exchange's name: those are wrapped, staked or bridged products of a token that
// already trades, or the exchange itself, never a launch still to come. Every watchlist
// slug passes the screen by the watchlist's own definition, so coverage is complete, and
// the board then ranks every remaining pre-token protocol in the snapshot, from the
// $50,000,000 floor down to the $5,000,000 snapshot minimum: the radar's early rows.
// Protocols whose token already trades are never ranked; the dashboard sets them aside
// with their real market caps.
//
// Determinism: the model reads no clock (age is measured against the snapshot's as_of),
// no randomness and no network, so two runs on the same snapshot write the same bytes.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated in the dashboard so a reader can re-derive every row. */
export interface ModelConstants {
  prior_weight: number;
  ratio_floor: number;
  ratio_cap: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_max_extra: number;
}

export const MODEL: ModelConstants = {
  prior_weight: 5,
  ratio_floor: 0.01,
  ratio_cap: 4,
  multiple_floor: 0.02,
  multiple_cap: 2.5,
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1460,
  unknown_age_days: 365,
  breadth_per_chain: 0.015,
  breadth_max_extra: 10,
};

/** The model's version label, named in the dashboard and in every board row. */
export const MODEL_VERSION = 'launch-radar-2';

/** How many live-token protocols the dashboard's Live view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One category's evidence: how many live comparables, and the multiple they produce. */
export interface CategoryStat {
  category: string;
  live_comparables: number;
  median_ratio: number | null;
  multiple: number;
}

/** A farm step before it is flattened to the board's string form. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row, with the model's whole audit trail. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    version: string;
    category_multiple: number;
    category_comparables: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's view of one board row: everything the page renders, farm plan included. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  category_multiple: number;
  category_comparables: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  farm_steps: string[];
  farm_capital_usd: number;
}

/** A live-token protocol: it already trades, so the page shows the market's value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** Everything the dashboard needs: the board, the live set, the category evidence, the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_median_ratio: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  categories: CategoryStat[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A whole day count from listed_at to as_of, clamped at zero; null when a date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers, the list sorted on a copy so callers keep theirs. */
export function median(values: number[]): number {
  const sorted = values.slice().sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The category evidence: for every category, the live-token protocols' mcap/TVL ratios and
 * the shrunk, clamped multiple a pre-token protocol of that category is priced with.
 */
export function categoryStats(snapshot: Snapshot, model: ModelConstants = MODEL): { stats: Map<string, CategoryStat>; globalMedian: number } {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const raw = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const ratio = Math.min(model.ratio_cap, Math.max(model.ratio_floor, raw));
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = ratiosByCategory.get(key);
    if (list === undefined) ratiosByCategory.set(key, [ratio]);
    else list.push(ratio);
  }
  const globalMedian = all.length > 0 ? median(all) : 0.2;
  const stats = new Map<string, CategoryStat>();
  const categories = new Set<string>();
  for (const p of snapshot.protocols) categories.add(p.category ?? 'Uncategorised');
  for (const category of categories) {
    const ratios = ratiosByCategory.get(category) ?? [];
    const med = ratios.length > 0 ? median(ratios) : null;
    const shrunk = med === null ? globalMedian : (ratios.length * med + model.prior_weight * globalMedian) / (ratios.length + model.prior_weight);
    const multiple = round4(Math.min(model.multiple_cap, Math.max(model.multiple_floor, shrunk)));
    stats.set(category, { category, live_comparables: ratios.length, median_ratio: med === null ? null : round4(med), multiple });
  }
  return { stats, globalMedian: round4(globalMedian) };
}

/** Whether a protocol records no token at all: no market cap, no CoinGecko id, no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const PRODUCT_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/** Whether a protocol is a wrapped, staked or bridged product of a traded token, or an exchange. */
export function isProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (VERSIONED.test(p.name)) return true;
  if (PRODUCT_WORD.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

/** Whether the board may rank a protocol: pre-token and not a product of a traded token. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isProduct(p);
}

/** The four multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  stat: CategoryStat,
  model: ModelConstants,
): { implied: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(protocol.change_7d, 0)));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const extraChains = Math.min(Math.max(protocol.chains.length - 1, 0), model.breadth_max_extra);
  const breadthMult = 1 + model.breadth_per_chain * extraChains;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * stat.multiple * growthMult * maturityMult * breadthMult));
  return { implied, growthMult, maturityMult, breadthMult, age };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n and a farm plan each. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const { stats } = categoryStats(snapshot, model);
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => {
    const stat = stats.get(p.category ?? 'Uncategorised')!;
    const v = impliedValue(p, snapshot.as_of, stat, model);
    return { p, stat, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    on_watchlist: watchlist.has(s.p.slug),
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      version: MODEL_VERSION,
      category_multiple: s.stat.multiple,
      category_comparables: s.stat.live_comparables,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      breadth_multiplier: round4(s.breadthMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age, s.implied).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and review it weekly.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The second chain a protocol names, when it has one. */
function secondChainOf(p: SnapshotProtocol): string | null {
  return p.chains.length > 1 ? p.chains[1]! : null;
}

/** A typical per-action network fee for a chain, in dollars: a planning figure, by chain family. */
export function gasUsd(chain: string): number {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 12;
  if (c === 'solana') return 0.25;
  if (c === 'bitcoin') return 3;
  if (c.includes('arbitrum') || c === 'base' || c.includes('optimism') || c === 'zksync era' || c === 'linea' || c === 'scroll' || c === 'mantle' || c === 'blast' || c === 'mode') return 0.6;
  if (c === 'bsc' || c === 'polygon' || c === 'avax' || c.includes('avalanche') || c === 'tron' || c === 'sui' || c === 'aptos' || c === 'near' || c === 'fantom' || c === 'sonic' || c === 'berachain' || c === 'sei' || c === 'hyperliquid') return 0.5;
  return 2;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
export function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 60;
  if (age < 180) return 90;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/** The category's core action, in words a farmer can follow. */
function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC as collateral to ${name} on ${chain}, then borrow about $${Math.round(capital / 2)} against it and re-supply the borrowed half, keeping the health factor above 2.0`;
  if (c.includes('dex') || c.includes('swap')) return `Provide $${capital} split evenly between USDC and the pool's paired asset in ${name}'s highest-volume pool on ${chain}, inside the active tick range if it is concentrated`;
  if (c.includes('derivative') || c.includes('perpetual')) return `Deposit $${capital} of USDC as margin on ${name} and trade a hedged pair (long spot, short perp of the same size) so volume accrues without directional risk`;
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged')) return `Deposit $${capital} of USDC into ${name}'s main yield vault on ${chain} at its standard leverage setting and keep the vault shares in the farm wallet`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager')) return `Deposit $${capital} of USDC into a ${name} curated vault on ${chain} with an established curator and keep the vault shares unmoved`;
  if (c.includes('restak') || c.includes('staking')) return `Stake $${capital} worth of the chain's staking asset through ${name} on ${chain} and hold the liquid receipt token in the farm wallet`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s tokenised real-world asset on ${chain} after its onboarding check and hold the asset to term`;
  if (c.includes('stable') || c.includes('algo')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the farm wallet rather than spending it`;
  if (c.includes('prediction')) return `Fund $${capital} and take small positions on both sides of ${name}'s most liquid market so the account shows real trading history`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} for a position you actually hold and keep the policy to expiry`;
  if (c.includes('launchpad')) return `Register the farm wallet on ${name} and commit $${capital} to its next public sale allocation round on ${chain}`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${capital} of USDC from Ethereum to ${chain} through ${name}, then use the bridged funds in one app on the far side`;
  if (c.includes('privacy')) return `Deposit $${capital} of USDC into ${name}'s shielded pool on ${chain} and make one private transfer to a second wallet you own`;
  if (c.includes('options')) return `Deposit $${capital} of USDC into a ${name} options vault on ${chain} for one full weekly epoch and let it settle`;
  if (c.includes('index')) return `Buy $${capital} of a ${name} index basket on ${chain} and hold the basket token in the farm wallet`;
  if (c.includes('payments') || c.includes('card')) return `Activate a ${name} account, load $${capital} and make three ordinary payments with it in the first month`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} through its main app and keep the position open and untouched`;
}

/** The category's recurring action: what to repeat so the wallet reads as a real user. */
function weeklyAction(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp')) return `Rebalance the ${name} position once a week: repay a slice, borrow again, and keep the health factor above 2.0`;
  if (c.includes('dex') || c.includes('swap')) return `Swap about $25 through ${name} once a week and re-centre the liquidity position if the price has drifted out of range`;
  if (c.includes('derivative') || c.includes('perpetual')) return `Roll the hedge on ${name} once a week so the pair stays delta-neutral and the trading volume keeps accruing`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge about $25 back or forth through ${name} once a week, alternating direction, so both chains show activity`;
  return `Make one qualifying action on ${name} each week, such as a deposit, a withdrawal of a small slice, a claim or a governance vote`;
}

/** A dollar figure in the board's short form, for farm-plan text. */
function fmtUsdShort(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time, derived from
 * the protocol's own record (category, chains, TVL, age) and its modeled implied value,
 * never from a list of names. The plan states its capital, its network fees from the
 * chain's fee tier, its calendar, and the snapshot-based triggers for its final review.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, implied: number): FarmStep[] {
  const chain = chainOf(p);
  const second = secondChainOf(p);
  const capital = capitalFor(p);
  const gas = gasUsd(chain);
  const hold = holdDaysFor(age);
  const steps: FarmStep[] = [
    {
      text: `Set up a fresh wallet for ${p.name} alone, fund it with $${capital} of USDC plus $${Math.max(2, Math.round(gas * 4))} of ${chain} gas money, and keep its seed phrase offline`,
      cost: `about $${gas} per transaction on ${chain}`,
      time: '10 minutes',
    },
    {
      text: coreAction(p, capital, chain),
      cost: `$${capital} of capital and about $${gas} of network fees`,
      time: '20 minutes to set up',
    },
    {
      text: weeklyAction(p, chain),
      cost: `about $${gas} of network fees a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days without emptying it, so the wallet appears in several weekly snapshots rather than one`,
      cost: `the $${capital} stays committed and earns the protocol's own yield meanwhile`,
      time: `${hold} days`,
    },
  ];
  if (second !== null) {
    steps.push({
      text: `Repeat the core action with $50 on ${second}, where ${p.name} also runs, so the wallet is active on more than one of its chains`,
      cost: `$50 of extra capital and about $${gasUsd(second)} of network fees`,
      time: '15 minutes',
    });
  } else {
    steps.push({
      text: `Grow the position once, by about a quarter, after the first month, so the wallet's history shows a returning user rather than a one-day visitor`,
      cost: `about $${Math.round(capital / 4)} of extra capital and $${gas} of network fees`,
      time: '10 minutes',
    });
  }
  steps.push(
    {
      text: `Check ${p.name}'s own announcements and points or rewards page every week, and claim only from a link the protocol itself publishes`,
      cost: 'nothing to check, and never pay anyone to claim for you',
      time: '5 minutes a week',
    },
    {
      text: `Keep a farm log with the wallet address, every date, amount and transaction hash, and set a calendar reminder for the ${hold}-day review to keep, grow or unwind the position`,
      cost: 'nothing but the log itself',
      time: '10 minutes',
    },
    {
      text: `At the ${hold}-day review, judge the position on this snapshot's own terms: keep farming while ${p.name}'s TVL holds above ${fmtUsdShort(p.tvl_usd / 2)} (half its snapshot TVL) and its 7-day change stays above -25%; grow the position by a quarter if TVL has risen since the snapshot; unwind if TVL halves, the protocol announces a token with no user allocation, or the venue closes. The modeled implied value behind this plan is ${fmtUsdShort(implied)} on $${capital} of capital, about ${Math.round(implied / capital)}x per farm dollar`,
      cost: 'nothing to review; unwinding costs the usual network fee',
      time: `${hold} days, then weekly`,
    },
  );
  return steps;
}

/** The live-token protocols, by market cap, for the dashboard's Live view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

/** A board row's form for data.js: the page renders the farm plan, it does not re-derive it. */
export function radarRow(row: BoardRow): RadarRow {
  const proto: SnapshotProtocol = {
    slug: row.slug, name: row.name, category: row.category, chains: row.chains, tvl_usd: row.tvl_usd,
    change_7d: row.change_7d, mcap_usd: row.mcap_usd, listed_at: row.listed_at, gecko_id: row.gecko_id, symbol: row.symbol,
  };
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    on_watchlist: row.on_watchlist,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    category_comparables: row.model.category_comparables,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    farm_steps: row.farm_steps,
    farm_capital_usd: capitalFor(proto),
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const { stats, globalMedian } = categoryStats(snapshot, model);
  const early = board.filter((r) => !r.on_watchlist).length;
  const boardCategories = new Set(board.map((r) => r.category ?? 'Uncategorised'));
  const categories = [...stats.values()]
    .filter((s) => boardCategories.has(s.category))
    .sort((a, b) => b.live_comparables - a.live_comparables || (a.category < b.category ? -1 : 1));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_median_ratio: globalMedian,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    categories,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, values, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows, under the 100-row floor`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) {
    if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters once trimmed`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
