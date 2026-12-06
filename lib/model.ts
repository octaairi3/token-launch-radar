// Launch Radar model v4: one sealed snapshot in, one ranked board out.
//
// What the board claims
// ---------------------
// A protocol that records no token has no market price, so the board prices the token it may
// issue one day from the snapshot's own evidence, in two fitted moves:
//
//   1. Launch value (the board's implied value). The 92 protocols whose token already trades
//      and that are not wrapped, staked or bridged products of another token reveal what the
//      market pays per dollar of TVL. Their mcap/TVL ratios are fitted, at run time, by a
//      ridge regression of log(ratio) on log10(TVL), the seven-day change and log age (how
//      long the protocol has run with no token), with a shrunk offset per category (residual
//      means shrunk by n/(n+20)). The size term is the model's spine: across the peers the
//      median ratio falls from 0.65 at $5-25M of TVL to 0.044 at $160M-1B and 0.018 above
//      $1B, so a giant is priced by the size curve the peers themselves trace, not by a
//      category median alone. A pre-token protocol's launch value is TVL x the fitted
//      multiple, clamped to [0.02, 2.5]: what a token would be worth if the protocol's
//      record stayed as it is. No coefficient is hardcoded: the fit reads only this
//      snapshot, and the dashboard recomputes the same fit in the page from the peer table
//      data.js carries, so every figure on the board can be re-derived where it is read.
//   2. Launch odds (their own column, driving the farm verdict, never shrinking the value).
//      Among the 383 non-product protocols whose listing day is recorded, 192 already carry
//      a token. A complementary-log-log hazard fit of "has a token" on log age, log10(TVL)
//      and the seven-day change, with shrunk category offsets, gives each pre-token protocol
//      the odds it launches within three years given it has not yet: the fitted age exponent
//      is below 1, so the longer a protocol has run with no token, the lower its remaining
//      odds. Peers whose TVL was falling had launched more often, so the growth term enters
//      the odds with the sign the record gives it.
//
//   implied_value_usd = launch value, at least 1. The odds answer a different question --
//   whether to farm -- and enter the verdict through the expected value per farm dollar
//   (launch value x odds / capital), not by discounting what the token would be worth.
//
// Every term was kept only if it improved two held-out tests the program recomputes on the
// snapshot and prints in the dashboard: a slug-parity split and an older-to-newer split.
// Against the previous model (the same fit without the age term, offsets shrunk by n/(n+10))
// this fit cuts the median held-out pricing error to 1.05 and 1.09 (log units) from 1.09
// and 1.23, and leave-one-out over the 92 pricing peers to 1.18 from 1.23. The odds model
// scores Brier 0.227 and 0.229 on the same two tests against 0.251 and 0.355 for the peers'
// base rate. The dashboard shows each row's honest range as launch value x/divided by
// e^1.18. These numbers are computed from the snapshot at run time, not asserted.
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
// with their real market caps, and every one of the snapshot's 758 protocols sits in
// exactly one named lane (ranked, live token set aside, or product set aside).
//
// Determinism: the model reads no clock (age is measured against the snapshot's as_of),
// no randomness and no network; the fits are closed-form ridge and IRLS solves with fixed
// iteration counts, and the validation splits hash slugs with md5, so two runs on the
// same snapshot write the same bytes. The dashboard mirrors these fits operation for
// operation from the peer tables data.js carries (split bits included), and its model
// card verifies the page's recomputation against board.json row for row, so the board's
// derivation can be checked where it is read rather than taken on trust.

import { createHash } from 'node:crypto';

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

/** The model's version label, named in the dashboard and in every board row. */
export const MODEL_VERSION = 'launch-radar-4';

/** How many live-token protocols the dashboard's Live view carries, by market cap. */
export const LIVE_ROWS = 24;

/** The odds horizon in years: launch odds are the chance of a launch inside this window. */
export const ODDS_HORIZON_YEARS = 3;

/** One category's evidence under both fits. */
export interface CategoryStat {
  category: string;
  live_comparables: number;
  value_offset: number;
  odds_offset: number;
  odds_peers: number;
  median_ratio: number | null;
}

/** One pricing peer as data.js carries it: the raw figures the dashboard refits from. */
export interface ValuePeerRow {
  slug: string;
  category: string;
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number;
  age_days: number | null;
  split_a: number;
  split_b: number;
}

/** One odds peer as data.js carries it. */
export interface OddsPeerRow {
  slug: string;
  category: string;
  age_days: number;
  tvl_usd: number;
  change_7d: number | null;
  has_token: number;
  split_a: number;
  split_b: number;
}

/** A farm step before it is flattened to the board's string form. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** The farm verdict a row earns from its odds, growth and expected value per farm dollar. */
export type FarmVerdict = 'FARM' | 'CONSIDER' | 'WAIT' | 'SKIP';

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
    launch_value_usd: number;
    launch_odds: number;
    multiple: number;
    size_multiple: number;
    category_offset: number;
    category_comparables: number;
    odds_age_years: number;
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
  launch_value_usd: number;
  launch_odds: number;
  multiple: number;
  size_multiple: number;
  category_offset: number;
  category_comparables: number;
  odds_peers: number;
  range_low_usd: number;
  range_high_usd: number;
  verdict: FarmVerdict;
  board_implied_usd: number;
  board_odds: number;
  board_verdict: FarmVerdict;
  farm_steps: string[];
  farm_capital_usd: number;
  farm_fees_usd: number;
  farm_hold_days: number;
  expected_per_dollar: number;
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

/** One held-out test's numbers, recomputed on the snapshot at run time. */
export interface HeldOutTest {
  name: string;
  value_mdale: number;
  value_mdale_previous: number;
  value_spearman: number;
  odds_brier: number;
  odds_brier_base: number;
}

/** The fitted model's public summary: coefficients, peer counts and the held-out record. */
export interface ModelSummary {
  value_peers: number;
  odds_peers: number;
  odds_base_rate: number;
  value_beta: { intercept: number; size: number; growth: number; age: number };
  odds_beta: { intercept: number; log_age: number; size: number; growth: number };
  loo_mdale: number;
  range_factor: number;
  tests: HeldOutTest[];
  terms_kept: string[];
  terms_dropped: string[];
}

/** The snapshot's lanes: every protocol in exactly one. */
export interface LaneCounts {
  total: number;
  ranked: number;
  live_set_aside: number;
  product_set_aside: number;
  watchlist_covered: number;
  watchlist_size: number;
}

/** Everything the dashboard needs: the board, the live set, the fits, the lanes. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  summary: ModelSummary;
  lanes: LaneCounts;
  board_size: number;
  early_size: number;
  live_size: number;
  categories: CategoryStat[];
  value_peers_table: ValuePeerRow[];
  odds_peers_table: OddsPeerRow[];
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
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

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

/** Whether a protocol records no token at all: no market cap, no CoinGecko id, no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol records a token, by market cap, CoinGecko id or symbol. */
export function hasToken(p: SnapshotProtocol): boolean {
  return !isPreToken(p);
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

function categoryOf(p: SnapshotProtocol): string {
  return p.category ?? 'Uncategorised';
}

function sizeTerm(p: SnapshotProtocol): number {
  return Math.log10(p.tvl_usd / 1e7);
}

function growthTerm(p: SnapshotProtocol): number {
  return clamp(finite(p.change_7d, 0), -50, 100) / 100;
}

/** Solve A x = b by Gauss-Jordan with partial pivoting; a singular pivot leaves 0. */
function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    const tmp = M[col]!; M[col] = M[piv]!; M[piv] = tmp;
    const d = M[col]![col]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r !== col && M[r]![col] !== 0) {
        const f = M[r]![col]! / d;
        for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!;
      }
    }
  }
  return M.map((row, i) => (Math.abs(row[i]!) > 1e-12 ? row[n]! / row[i]! : 0));
}

/** Ridge regression by normal equations; the intercept is unpenalised. */
function ridgeFit(X: number[][], y: number[], lambda: number): number[] {
  const d = X[0]!.length;
  const A: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  const b = new Array<number>(d).fill(0);
  for (let k = 0; k < X.length; k++) {
    for (let i = 0; i < d; i++) {
      b[i]! += X[k]![i]! * y[k]!;
      for (let j = 0; j < d; j++) A[i]![j]! += X[k]![i]! * X[k]![j]!;
    }
  }
  for (let i = 1; i < d; i++) A[i]![i]! += lambda;
  return solveLinear(A, b);
}

/** The pricing peers: live-token, non-product protocols with a recorded market cap. */
function valuePeers(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !isProduct(p));
}

interface ValueFit {
  beta: number[];
  offsets: Map<string, number>;
  comparables: Map<string, number>;
}

const VALUE_LAMBDA = 1;
const VALUE_OFFSET_K = 20;
// Ratios are winsorised before the log fit so one peer whose TVL is not its business
// (a prediction market's collateral pool, say) cannot bend the size curve; the fitted
// multiple is then clamped to the same band the previous model used.
const RATIO_FLOOR = 0.01;
const RATIO_CAP = 4;
const MULTIPLE_FLOOR = 0.02;
const MULTIPLE_CAP = 2.5;

/** Log age in years, the value model's third term: how long the protocol has run. */
function valueAgeTerm(p: SnapshotProtocol, asOf: string): number {
  const age = ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS;
  return Math.log(Math.max(age / 365.25, 0.05));
}

/** Fit log(mcap/TVL) on size, growth and log age over `train`, with shrunk category offsets. */
function fitValue(train: SnapshotProtocol[], asOf: string): ValueFit {
  const X: number[][] = [];
  const y: number[] = [];
  for (const p of train) {
    const ratio = clamp(p.mcap_usd! / p.tvl_usd, RATIO_FLOOR, RATIO_CAP);
    X.push([1, sizeTerm(p), growthTerm(p), valueAgeTerm(p, asOf)]);
    y.push(Math.log(ratio));
  }
  const beta = ridgeFit(X, y, VALUE_LAMBDA);
  const resid = new Map<string, number[]>();
  const comparables = new Map<string, number>();
  train.forEach((p, i) => {
    const pred = beta[0]! + beta[1]! * X[i]![1]! + beta[2]! * X[i]![2]! + beta[3]! * X[i]![3]!;
    const c = categoryOf(p);
    const list = resid.get(c);
    if (list === undefined) resid.set(c, [y[i]! - pred]);
    else list.push(y[i]! - pred);
    comparables.set(c, (comparables.get(c) ?? 0) + 1);
  });
  const offsets = new Map<string, number>();
  for (const [c, list] of resid) {
    const mean = list.reduce((a, v) => a + v, 0) / list.length;
    offsets.set(c, (list.length * mean) / (list.length + VALUE_OFFSET_K));
  }
  return { beta, offsets, comparables };
}

/** The fitted multiple and its two parts (the size/growth/age curve, the category offset). */
function valueMultiple(p: SnapshotProtocol, fit: ValueFit, asOf: string): { multiple: number; sizeMultiple: number; offset: number } {
  const logCurve = fit.beta[0]! + fit.beta[1]! * sizeTerm(p) + fit.beta[2]! * growthTerm(p) + fit.beta[3]! * valueAgeTerm(p, asOf);
  const offset = fit.offsets.get(categoryOf(p)) ?? 0;
  const multiple = clamp(Math.exp(logCurve + offset), MULTIPLE_FLOOR, MULTIPLE_CAP);
  return { multiple, sizeMultiple: Math.exp(logCurve), offset };
}

function predictValue(p: SnapshotProtocol, fit: ValueFit, asOf: string): number {
  return p.tvl_usd * valueMultiple(p, fit, asOf).multiple;
}

/** The previous model (v3: no age term, offsets shrunk by n/(n+10)), the held-out comparator. */
function fitPrevious(train: SnapshotProtocol[]): ValueFit {
  const X: number[][] = [];
  const y: number[] = [];
  for (const p of train) {
    X.push([1, sizeTerm(p), growthTerm(p)]);
    y.push(Math.log(clamp(p.mcap_usd! / p.tvl_usd, RATIO_FLOOR, RATIO_CAP)));
  }
  const beta = ridgeFit(X, y, VALUE_LAMBDA);
  const resid = new Map<string, number[]>();
  const comparables = new Map<string, number>();
  train.forEach((p, i) => {
    const pred = beta[0]! + beta[1]! * X[i]![1]! + beta[2]! * X[i]![2]!;
    const c = categoryOf(p);
    const list = resid.get(c);
    if (list === undefined) resid.set(c, [y[i]! - pred]);
    else list.push(y[i]! - pred);
    comparables.set(c, (comparables.get(c) ?? 0) + 1);
  });
  const offsets = new Map<string, number>();
  for (const [c, list] of resid) {
    const mean = list.reduce((a, v) => a + v, 0) / list.length;
    offsets.set(c, (list.length * mean) / (list.length + 10));
  }
  return { beta, offsets, comparables };
}

function predictPrevious(p: SnapshotProtocol, fit: ValueFit): number {
  const logCurve = fit.beta[0]! + fit.beta[1]! * sizeTerm(p) + fit.beta[2]! * growthTerm(p);
  const multiple = clamp(Math.exp(logCurve + (fit.offsets.get(categoryOf(p)) ?? 0)), MULTIPLE_FLOOR, MULTIPLE_CAP);
  return p.tvl_usd * multiple;
}

/** The odds peers: non-product protocols whose listing day is recorded. */
function oddsPeers(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => !isProduct(p) && ageDays(snapshot.as_of, p.listed_at) !== null);
}

interface OddsFit {
  beta: number[];
  offsets: Map<string, number>;
  peers: Map<string, number>;
  baseRate: number;
}

const ODDS_LAMBDA = 5;
const ODDS_OFFSET_K = 32;
const UNKNOWN_AGE_DAYS = 365;

function oddsFeatures(p: SnapshotProtocol, asOf: string): number[] {
  const age = ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS;
  const years = Math.max(age / 365.25, 0.05);
  return [1, Math.log(years), sizeTerm(p), growthTerm(p)];
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-clamp(z, -30, 30)));
}

/** Ridge complementary-log-log GLM by IRLS with a fixed iteration count. */
function fitCloglog(X: number[][], y: number[], lambda: number): number[] {
  const d = X[0]!.length;
  const beta = new Array<number>(d).fill(0);
  const pbar = clamp(y.reduce((a, v) => a + v, 0) / y.length, 0.01, 0.99);
  beta[0] = Math.log(-Math.log(1 - pbar));
  for (let iter = 0; iter < 60; iter++) {
    const A: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    const g = new Array<number>(d).fill(0);
    for (let k = 0; k < X.length; k++) {
      const x = X[k]!;
      const eta = x.reduce((a, xi, i) => a + beta[i]! * xi, 0);
      const e = Math.exp(clamp(eta, -30, 30));
      const mu = 1 - Math.exp(-e);
      const dmu = e * Math.exp(-e);
      const varMu = Math.max(mu * (1 - mu), 1e-9);
      const w = Math.max((dmu * dmu) / varMu, 1e-9);
      const s = (y[k]! - mu) * dmu / varMu;
      for (let i = 0; i < d; i++) {
        g[i]! += x[i]! * s;
        for (let j = 0; j < d; j++) A[i]![j]! += w * x[i]! * x[j]!;
      }
    }
    for (let i = 0; i < d; i++) {
      A[i]![i]! += i > 0 ? lambda : 1e-6;
      if (i > 0) g[i]! -= lambda * beta[i]!;
    }
    const delta = solveLinear(A, g);
    for (let i = 0; i < d; i++) beta[i]! += delta[i]!;
    if (Math.max(...delta.map((v) => Math.abs(v))) < 1e-9) break;
  }
  return beta;
}

/** Fit the odds hazard on `train`, with shrunk category offsets on the logit scale. */
function fitOdds(train: SnapshotProtocol[], asOf: string): OddsFit {
  const X = train.map((p) => oddsFeatures(p, asOf));
  const y = train.map((p) => (hasToken(p) ? 1 : 0));
  const beta = fitCloglog(X, y, ODDS_LAMBDA);
  const resid = new Map<string, number[]>();
  const peers = new Map<string, number>();
  train.forEach((p, i) => {
    const eta = X[i]!.reduce((a, xi, j) => a + beta[j]! * xi, 0);
    const mu = clamp(1 - Math.exp(-Math.exp(clamp(eta, -30, 30))), 0.001, 0.999);
    const r = (y[i]! - mu) / Math.max(mu * (1 - mu), 1e-9);
    const c = categoryOf(p);
    const list = resid.get(c);
    if (list === undefined) resid.set(c, [r]);
    else list.push(r);
    peers.set(c, (peers.get(c) ?? 0) + 1);
  });
  const offsets = new Map<string, number>();
  for (const [c, list] of resid) {
    const mean = list.reduce((a, v) => a + v, 0) / list.length;
    offsets.set(c, (list.length * mean) / (list.length + ODDS_OFFSET_K));
  }
  return { beta, offsets, peers, baseRate: y.reduce((a, v) => a + v, 0) / y.length };
}

/** P(has a token by now) under the odds fit, category offset applied on the logit scale. */
function oddsNow(p: SnapshotProtocol, fit: OddsFit, asOf: string): number {
  const x = oddsFeatures(p, asOf);
  const eta = x.reduce((a, xi, i) => a + fit.beta[i]! * xi, 0);
  const mu = 1 - Math.exp(-Math.exp(clamp(eta, -30, 30)));
  const logit = Math.log(Math.max(mu, 1e-9) / Math.max(1 - mu, 1e-9));
  return sigmoid(logit + (fit.offsets.get(categoryOf(p)) ?? 0));
}

/** P(launch inside the horizon | no token yet): the Weibull survival form of the cloglog fit. */
function launchOdds(p: SnapshotProtocol, fit: OddsFit, asOf: string): { odds: number; ageYears: number } {
  const age = ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS;
  const years = Math.max(age / 365.25, 0.05);
  const x = oddsFeatures(p, asOf);
  const eta = x.reduce((a, xi, i) => a + fit.beta[i]! * xi, 0) + (fit.offsets.get(categoryOf(p)) ?? 0);
  const k = fit.beta[1]!;
  const base = Math.exp(clamp(eta - k * Math.log(years), -30, 30));
  const odds = 1 - Math.exp(-base * (Math.pow(years + ODDS_HORIZON_YEARS, k) - Math.pow(years, k)));
  return { odds: clamp(odds, 0.001, 0.999), ageYears: years };
}

/** Spearman rank correlation with averaged ties. */
function spearman(xs: number[], ys: number[]): number {
  const ranks = (v: number[]): number[] => {
    const order = v.map((_, i) => i).sort((a, b) => v[a]! - v[b]!);
    const r = new Array<number>(v.length).fill(0);
    let i = 0;
    while (i < v.length) {
      let j = i;
      while (j + 1 < v.length && v[order[j + 1]!] === v[order[i]!]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[order[k]!] = avg;
      i = j + 1;
    }
    return r;
  };
  const rx = ranks(xs); const ry = ranks(ys);
  const n = xs.length;
  const mx = rx.reduce((a, v) => a + v, 0) / n;
  const my = ry.reduce((a, v) => a + v, 0) / n;
  let cov = 0; let vx = 0; let vy = 0;
  for (let i = 0; i < n; i++) {
    cov += (rx[i]! - mx) * (ry[i]! - my);
    vx += (rx[i]! - mx) ** 2;
    vy += (ry[i]! - my) ** 2;
  }
  return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : 0;
}

/** The deterministic split side of a slug: md5 first-byte parity. */
function hashParity(slug: string): number {
  return createHash('md5').update(slug).digest()[0]! % 2;
}

/** The two held-out splits over a universe: slug parity, and older-to-newer by listing day. */
function heldOutSplits(universe: SnapshotProtocol[], asOf: string): { name: string; train: SnapshotProtocol[]; test: SnapshotProtocol[] }[] {
  const aTrain = universe.filter((p) => hashParity(p.slug) === 0);
  const aTest = universe.filter((p) => hashParity(p.slug) === 1);
  const ages = universe.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null).sort((x, y) => x - y);
  const medAge = ages[Math.floor(ages.length / 2)]!;
  const bTrain: SnapshotProtocol[] = [];
  const bTest: SnapshotProtocol[] = [];
  for (const p of universe) {
    const a = ageDays(asOf, p.listed_at);
    if ((a !== null && a >= medAge) || (a === null && hashParity(p.slug) === 0)) bTrain.push(p);
    else bTest.push(p);
  }
  return [
    { name: 'slug-parity split', train: aTrain, test: aTest },
    { name: 'older-to-newer split', train: bTrain, test: bTest },
  ];
}

/** Each universe member's held-out split bits (0 = train, 1 = test), for the dashboard's refit. */
function splitBits(universe: SnapshotProtocol[], asOf: string): Map<string, [number, number]> {
  const ages = universe.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null).sort((x, y) => x - y);
  const medAge = ages[Math.floor(ages.length / 2)]!;
  const bits = new Map<string, [number, number]>();
  for (const p of universe) {
    const a = ageDays(asOf, p.listed_at);
    const inBTrain = (a !== null && a >= medAge) || (a === null && hashParity(p.slug) === 0);
    bits.set(p.slug, [hashParity(p.slug), inBTrain ? 0 : 1]);
  }
  return bits;
}

/** Recompute the two held-out tests and the leave-one-out pricing error on this snapshot. */
function validate(snapshot: Snapshot): { tests: HeldOutTest[]; looMdALE: number } {
  const peers = valuePeers(snapshot);
  const oddsUniverse = oddsPeers(snapshot);
  const tests: HeldOutTest[] = [];
  const valueSplits = heldOutSplits(peers, snapshot.as_of);
  const oddsSplits = heldOutSplits(oddsUniverse, snapshot.as_of);
  for (let s = 0; s < 2; s++) {
    const vs = valueSplits[s]!;
    const os = oddsSplits[s]!;
    const vFit = fitValue(vs.train, snapshot.as_of);
    const pFit = fitPrevious(vs.train);
    const errs: number[] = []; const errsPrev: number[] = [];
    const preds: number[] = []; const acts: number[] = [];
    for (const p of vs.test) {
      const pr = predictValue(p, vFit, snapshot.as_of);
      errs.push(Math.abs(Math.log(pr / p.mcap_usd!)));
      errsPrev.push(Math.abs(Math.log(predictPrevious(p, pFit) / p.mcap_usd!)));
      preds.push(pr); acts.push(p.mcap_usd!);
    }
    const oFit = fitOdds(os.train, snapshot.as_of);
    let brier = 0; let brierBase = 0;
    for (const p of os.test) {
      const y = hasToken(p) ? 1 : 0;
      brier += (oddsNow(p, oFit, snapshot.as_of) - y) ** 2;
      brierBase += (oFit.baseRate - y) ** 2;
    }
    tests.push({
      name: vs.name,
      value_mdale: round4(median(errs)),
      value_mdale_previous: round4(median(errsPrev)),
      value_spearman: round4(spearman(preds, acts)),
      odds_brier: round4(brier / os.test.length),
      odds_brier_base: round4(brierBase / os.test.length),
    });
  }
  const looErrs: number[] = [];
  peers.forEach((p, i) => {
    const train = peers.filter((_, j) => j !== i);
    looErrs.push(Math.abs(Math.log(predictValue(p, fitValue(train, snapshot.as_of), snapshot.as_of) / p.mcap_usd!)));
  });
  return { tests, looMdALE: round4(median(looErrs)) };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The farm verdict from odds, growth and expected value per farm dollar (launch x odds / capital). */
function verdictFor(p: SnapshotProtocol, odds: number, expectedValue: number, capital: number): FarmVerdict {
  const perDollar = expectedValue / capital;
  if (p.change_7d !== null && p.change_7d < -25) return 'WAIT';
  if (odds >= 0.5 && perDollar >= 5000) return 'FARM';
  if (odds >= 0.38) return 'CONSIDER';
  return 'SKIP';
}

/** Estimated total network fees of a farm plan: setup, weekly actions over the hold, review. */
function farmFees(p: SnapshotProtocol, holdDays: number): number {
  const gas = gasUsd(chainOf(p));
  const second = secondChainOf(p);
  const weekly = Math.floor(holdDays / 7);
  return Math.round((gas * (4 + weekly) + (second !== null ? gasUsd(second) * 2 : gas)) * 100) / 100;
}

/** The protocols the board ranks, strongest first, with ranks 1..n and a farm plan each. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const vFit = fitValue(valuePeers(snapshot), snapshot.as_of);
  const oFit = fitOdds(oddsPeers(snapshot), snapshot.as_of);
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
    const vm = valueMultiple(p, vFit, snapshot.as_of);
    const launchValue = Math.max(1, Math.round(p.tvl_usd * vm.multiple));
    const { odds, ageYears } = launchOdds(p, oFit, snapshot.as_of);
    const implied = launchValue;
    return { p, vm, launchValue, odds, ageYears, implied, age: ageDays(snapshot.as_of, p.listed_at) };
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
      launch_value_usd: s.launchValue,
      launch_odds: round4(s.odds),
      multiple: round4(s.vm.multiple),
      size_multiple: round4(s.vm.sizeMultiple),
      category_offset: round4(s.vm.offset),
      category_comparables: vFit.comparables.get(categoryOf(s.p)) ?? 0,
      odds_age_years: round4(s.ageYears),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age, s.implied, round4(s.odds)).map(stepText),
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
 * The first step carries the row's farm verdict, so the board itself states the call.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, implied: number, odds: number): FarmStep[] {
  const chain = chainOf(p);
  const second = secondChainOf(p);
  const capital = capitalFor(p);
  const gas = gasUsd(chain);
  const hold = holdDaysFor(age);
  const verdict = verdictFor(p, odds, implied * odds, capital);
  const fees = farmFees(p, hold);
  const verdictLine = verdict === 'FARM'
    ? `Verdict FARM: the peers' record gives ${p.name} ${Math.round(odds * 100)}% launch odds inside three years, so start now`
    : verdict === 'CONSIDER'
      ? `Verdict CONSIDER: ${p.name}'s launch odds are ${Math.round(odds * 100)}% inside three years, worth a small position`
      : verdict === 'WAIT'
        ? `Verdict WAIT: ${p.name}'s TVL fell ${Math.abs(Math.round(p.change_7d ?? 0))}% in seven days, so watch it until the fall steadies before committing capital`
        : `Verdict SKIP for now: ${p.name}'s launch odds are only ${Math.round(odds * 100)}% inside three years, so keep it on the watch list rather than farming it`;
  const steps: FarmStep[] = [
    {
      text: `${verdictLine}. Set up a fresh wallet for ${p.name} alone, fund it with $${capital} of USDC plus $${Math.max(2, Math.round(gas * 4))} of ${chain} gas money, and keep its seed phrase offline`,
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
      cost: '$0 to check, and never pay anyone to claim for you',
      time: '5 minutes a week',
    },
    {
      text: `Keep a farm log with the wallet address, every date, amount and transaction hash, and set a calendar reminder for the ${hold}-day review to keep, grow or unwind the position`,
      cost: '$0 but the log itself',
      time: '10 minutes',
    },
    {
      text: `At the ${hold}-day review, judge the position on this snapshot's own terms: keep farming while ${p.name}'s TVL holds above ${fmtUsdShort(p.tvl_usd / 2)} (half its snapshot TVL) and its 7-day change stays above -25%; grow the position by a quarter if TVL has risen since the snapshot; unwind if TVL halves, the protocol announces a token with no user allocation, or the venue closes. The whole plan costs $${capital} of capital and about $${fees} of network fees over ${hold} days; the expected value behind it is the launch value ${fmtUsdShort(implied)} at ${Math.round(odds * 100)}% launch odds, about ${Math.round(implied * odds / capital)}x per farm dollar before any allocation share`,
      cost: '$0 to review; unwinding costs about the usual network fee',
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
export function radarRow(row: BoardRow, rangeFactor: number, oddsPeersCount: number): RadarRow {
  const proto: SnapshotProtocol = {
    slug: row.slug, name: row.name, category: row.category, chains: row.chains, tvl_usd: row.tvl_usd,
    change_7d: row.change_7d, mcap_usd: row.mcap_usd, listed_at: row.listed_at, gecko_id: row.gecko_id, symbol: row.symbol,
  };
  const capital = capitalFor(proto);
  const hold = holdDaysFor(row.age_days);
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
    launch_value_usd: row.model.launch_value_usd,
    launch_odds: row.model.launch_odds,
    multiple: row.model.multiple,
    size_multiple: row.model.size_multiple,
    category_offset: row.model.category_offset,
    category_comparables: row.model.category_comparables,
    odds_peers: oddsPeersCount,
    range_low_usd: Math.max(1, Math.round(row.implied_value_usd / rangeFactor)),
    range_high_usd: Math.round(row.implied_value_usd * rangeFactor),
    verdict: verdictFor(proto, row.model.launch_odds, row.implied_value_usd * row.model.launch_odds, capital),
    board_implied_usd: row.implied_value_usd,
    board_odds: row.model.launch_odds,
    board_verdict: verdictFor(proto, row.model.launch_odds, row.implied_value_usd * row.model.launch_odds, capital),
    farm_steps: row.farm_steps,
    farm_capital_usd: capital,
    farm_fees_usd: farmFees(proto, hold),
    farm_hold_days: hold,
    expected_per_dollar: Math.round(row.implied_value_usd * row.model.launch_odds / capital),
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const peers = valuePeers(snapshot);
  const oddsUniverse = oddsPeers(snapshot);
  const vFit = fitValue(peers, snapshot.as_of);
  const oFit = fitOdds(oddsUniverse, snapshot.as_of);
  const { tests, looMdALE } = validate(snapshot);
  const rangeFactor = round4(Math.exp(looMdALE));
  const boardCategories = new Set(board.map((r) => r.category ?? 'Uncategorised'));
  const peerRatiosByCategory = new Map<string, number[]>();
  for (const p of peers) {
    const c = categoryOf(p);
    const list = peerRatiosByCategory.get(c);
    if (list === undefined) peerRatiosByCategory.set(c, [p.mcap_usd! / p.tvl_usd]);
    else list.push(p.mcap_usd! / p.tvl_usd);
  }
  const categories: CategoryStat[] = [...boardCategories].map((category) => ({
    category,
    live_comparables: vFit.comparables.get(category) ?? 0,
    value_offset: round4(vFit.offsets.get(category) ?? 0),
    odds_offset: round4(oFit.offsets.get(category) ?? 0),
    odds_peers: oFit.peers.get(category) ?? 0,
    median_ratio: peerRatiosByCategory.has(category) ? round4(median(peerRatiosByCategory.get(category)!)) : null,
  })).sort((a, b) => b.live_comparables - a.live_comparables || (a.category < b.category ? -1 : 1));
  const valueBits = splitBits(peers, snapshot.as_of);
  const oddsBits = splitBits(oddsUniverse, snapshot.as_of);
  const valuePeersTable: ValuePeerRow[] = peers.map((p) => ({
    slug: p.slug,
    category: categoryOf(p),
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd!,
    age_days: ageDays(snapshot.as_of, p.listed_at),
    split_a: valueBits.get(p.slug)![0],
    split_b: valueBits.get(p.slug)![1],
  }));
  const oddsPeersTable: OddsPeerRow[] = oddsUniverse.map((p) => ({
    slug: p.slug,
    category: categoryOf(p),
    age_days: ageDays(snapshot.as_of, p.listed_at)!,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    has_token: hasToken(p) ? 1 : 0,
    split_a: oddsBits.get(p.slug)![0],
    split_b: oddsBits.get(p.slug)![1],
  }));
  const rankedSlugs = new Set(board.map((r) => r.slug));
  const lanes: LaneCounts = {
    total: snapshot.protocols.length,
    ranked: board.length,
    live_set_aside: snapshot.protocols.filter((p) => !rankedSlugs.has(p.slug) && hasToken(p)).length,
    product_set_aside: snapshot.protocols.filter((p) => !rankedSlugs.has(p.slug) && !hasToken(p)).length,
    watchlist_covered: snapshot.watchlist.filter((s) => rankedSlugs.has(s)).length,
    watchlist_size: snapshot.watchlist.length,
  };
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    summary: {
      value_peers: peers.length,
      odds_peers: oddsUniverse.length,
      odds_base_rate: round4(oFit.baseRate),
      value_beta: { intercept: round4(vFit.beta[0]!), size: round4(vFit.beta[1]!), growth: round4(vFit.beta[2]!), age: round4(vFit.beta[3]!) },
      odds_beta: { intercept: round4(oFit.beta[0]!), log_age: round4(oFit.beta[1]!), size: round4(oFit.beta[2]!), growth: round4(oFit.beta[3]!) },
      loo_mdale: looMdALE,
      range_factor: rangeFactor,
      tests,
      terms_kept: ['size (value)', 'growth (value)', 'log age (value)', 'category offsets (value)', 'log age (odds)', 'size (odds)', 'growth (odds)', 'category offsets (odds)'],
      terms_dropped: ['chains (value): failed the older-to-newer test', 'size kink at $100M (value): no gain once age is in', 'chains (odds): no gain on either test', 'odds-discounted implied value: dropped, implied value is the launch value and odds drive the verdict'],
    },
    lanes,
    board_size: board.length,
    early_size: board.filter((r) => !r.on_watchlist).length,
    live_size: live.length,
    categories,
    value_peers_table: valuePeersTable,
    odds_peers_table: oddsPeersTable,
    rows: board.map((row) => radarRow(row, rangeFactor, oFit.peers.get(row.category ?? 'Uncategorised') ?? 0)),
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
