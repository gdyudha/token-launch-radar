// Token Launch Radar — valuation model (radar-2, comps-calibrated).
//
// The board ranks pre-token protocols by an implied value that follows only
// from the sealed snapshot's own figures. Nothing is hardcoded by name: the
// same function scores every row, and every number below is computed from
// the snapshot at run time, so the board changes if the snapshot changes.
//
//   implied = tvl_usd x compMultiple x growthFactor x maturityFactor x breadthFactor
//
//   compMultiple   — what the market pays per dollar of TVL for live-token
//                    protocols in the same category. For each category the
//                    median market-cap / TVL of its live-token protocols is
//                    blended with the global median (shrinkage, so a category
//                    with few live tokens cannot set a wild multiple), then
//                    clamped to [0.05, 1.00]. A category with no live tokens
//                    falls back to the global median.
//   growthFactor   — the protocol's 7-day TVL change, clamped to [-50, +150]
//                    per cent, mapped to [0.70, 1.90]: 1 + 0.6 x clamped/100.
//                    A protocol with no reported change is treated as flat.
//   maturityFactor — how long the protocol has run with no token: age in days
//                    from listed_at to the snapshot's as_of date, mapped to
//                    [0.75, 1.00] over four years. Unknown age counts as 1 year.
//   breadthFactor  — multi-chain reach: 1 + 0.03 x ln(chains). A protocol on
//                    one chain scores 1.00; the widest in the snapshot ~1.09.
//
// Live-token protocols never enter the ranked board. They are kept apart as
// the comparables the model is calibrated on, and the dashboard shows them
// in a separate "Live token" reference table with the market's own values.
// Centralised exchanges, bridges and wrapped or staked products never enter
// the board either: the snapshot's own watchlist rule is applied to every
// row added below the floor, because their TVL is custodial or pass-through
// value, not protocol value a token would price.
//
// Language rule from the snapshot: a protocol "records no token" — the
// snapshot is not proof that it has none, so the board never claims a
// protocol has no token, only that its DefiLlama record carries none.

/** One protocol entry: exactly the ten fields the sealed snapshot carries. */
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

/** The whole sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** One ranked board row. Extra keys are allowed by the gate. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  comp_multiple: number;
  growth_factor: number;
  maturity_factor: number;
  breadth_factor: number;
  is_watchlist: boolean;
}

/** A live-token protocol shown apart as a comparable, never ranked. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  mcap_per_tvl: number;
}

/** One category's comparable multiple, for the dashboard's method section. */
export interface CategoryComp {
  category: string;
  live_count: number;
  median_mcap_per_tvl: number | null;
  comp_multiple: number;
}

/** Everything the dashboard needs, written out as data.js by main.ts. */
export interface RadarData {
  meta: {
    as_of: string;
    source: string;
    floor_usd: number;
    protocols_scanned: number;
    watchlist_size: number;
    board_rows: number;
    early_rows: number;
    model_version: string;
    global_comp_multiple: number;
    generated_by: string;
  };
  rows: BoardRow[];
  live: LiveRow[];
  category_comps: CategoryComp[];
}

export const MODEL_VERSION = 'radar-2 comps-calibrated';

/** How many pre-token protocols below the watchlist floor the board carries, by TVL. */
export const EARLY_ROWS = 200;

/** How many live-token protocols the Live token reference table carries, by market cap. */
export const LIVE_ROWS = 24;

/**
 * The snapshot's own watchlist rule, applied to every row the board adds
 * below the floor. A centralised exchange, a bridge, a wrapped or staked
 * product, a version-marked copy or an exchange-named product is not a
 * protocol whose token launch the radar can price: an exchange's TVL is
 * custodial balances, a bridge's TVL is value passing through, and a
 * wrapped or staked product already belongs to a token that trades. The
 * watchlist already passed this rule, so it only filters the early rows.
 */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function excludedByHouseRule(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (/ (V|v)?\d+(\.\d+)*$/.test(p.name)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  return EXCHANGE_NAMES.some((name) => p.name.startsWith(name));
}

const GROWTH_WEIGHT = 0.6;
const GROWTH_FLOOR = -50;
const GROWTH_CAP = 150;
const MATURITY_FLOOR = 0.75;
const MATURITY_RANGE = 0.25;
const MATURITY_DAYS = 1460;
const UNKNOWN_AGE_DAYS = 365;
const BREADTH_WEIGHT = 0.03;
const COMP_FLOOR = 0.05;
const COMP_CAP = 1.0;
const CATEGORY_BLEND = 0.65; // weight of a category's own median vs the global median
const CATEGORY_MIN_LIVE = 4; // live-token protocols needed before a category sets its own median

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function daysBetween(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split('-').map(Number);
  const [ty, tm, td] = toYmd.split('-').map(Number);
  const from = Date.UTC(fy!, fm! - 1, fd!);
  const to = Date.UTC(ty!, tm! - 1, td!);
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

/** A protocol records no token when DefiLlama carries neither id nor symbol for it. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** Parse and lightly validate the sealed snapshot. Throws on a bad document. */
export function parseSnapshot(text: string): Snapshot {
  const doc = JSON.parse(text) as Snapshot;
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist)) {
    throw new Error('snapshot: not a snapshot document');
  }
  if (typeof doc.as_of !== 'string' || typeof doc.floor_usd !== 'number') {
    throw new Error('snapshot: missing as_of or floor_usd');
  }
  for (const p of doc.protocols) {
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number') {
      throw new Error('snapshot: a protocol entry is malformed');
    }
  }
  return doc;
}

/** The comparable multiple for one category, from the live-token protocols in the snapshot. */
export function compMultiple(
  category: string | null,
  byCategory: Map<string, number[]>,
  globalMedian: number,
): number {
  const values = category === null ? undefined : byCategory.get(category);
  const catMedian = values !== undefined && values.length >= CATEGORY_MIN_LIVE ? median(values) : null;
  const blended = catMedian === null ? globalMedian : CATEGORY_BLEND * catMedian + (1 - CATEGORY_BLEND) * globalMedian;
  return clamp(blended, COMP_FLOOR, COMP_CAP);
}

/** Score one pre-token protocol. Pure function of the snapshot's figures. */
export function scoreProtocol(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  byCategory: Map<string, number[]>,
  globalMedian: number,
): BoardRow {
  const comp = compMultiple(p.category, byCategory, globalMedian);
  const growth = clamp(p.change_7d ?? 0, GROWTH_FLOOR, GROWTH_CAP);
  const growthFactor = 1 + (GROWTH_WEIGHT * growth) / 100;
  const ageDays = p.listed_at === null ? null : daysBetween(p.listed_at, snapshot.as_of.slice(0, 10));
  const ageForFactor = ageDays ?? UNKNOWN_AGE_DAYS;
  const maturityFactor = MATURITY_FLOOR + MATURITY_RANGE * (Math.min(ageForFactor, MATURITY_DAYS) / MATURITY_DAYS);
  const breadthFactor = 1 + BREADTH_WEIGHT * Math.log(Math.max(1, p.chains.length));
  const implied = Math.max(1, Math.round(p.tvl_usd * comp * growthFactor * maturityFactor * breadthFactor));
  return {
    slug: p.slug,
    name: p.name,
    rank: 0,
    implied_value_usd: implied,
    farm_steps: farmSteps(p),
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    age_days: ageDays,
    comp_multiple: Math.round(comp * 1000) / 1000,
    growth_factor: Math.round(growthFactor * 1000) / 1000,
    maturity_factor: Math.round(maturityFactor * 1000) / 1000,
    breadth_factor: Math.round(breadthFactor * 1000) / 1000,
    is_watchlist: snapshot.watchlist.includes(p.slug),
  };
}

/**
 * Build the ranked board: every watchlist protocol, plus the EARLY_ROWS
 * pre-token protocols below the floor with the most TVL — the early rows the
 * radar exists to find. Ranks are 1..N by implied value, ties broken by TVL
 * then slug so the order is deterministic.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; data: RadarData } {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.tvl_usd > 0);
  const globalMedian = median(live.map((p) => p.mcap_usd! / p.tvl_usd)) ?? 0.2;
  const byCategory = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? '(none)';
    const arr = byCategory.get(key);
    if (arr) arr.push(p.mcap_usd! / p.tvl_usd);
    else byCategory.set(key, [p.mcap_usd! / p.tvl_usd]);
  }

  const watchSet = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlistRows: BoardRow[] = [];
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) watchlistRows.push(scoreProtocol(p, snapshot, byCategory, globalMedian));
  }
  const below = snapshot.protocols
    .filter((p) => isPreToken(p) && !watchSet.has(p.slug) && !excludedByHouseRule(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, EARLY_ROWS);
  const board = [...watchlistRows, ...below.map((p) => scoreProtocol(p, snapshot, byCategory, globalMedian))];
  board.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.tvl_usd - a.tvl_usd ||
      (a.slug < b.slug ? -1 : 1),
  );
  board.forEach((row, i) => {
    row.rank = i + 1;
  });

  const liveRows: LiveRow[] = live
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      mcap_per_tvl: Math.round((p.mcap_usd! / p.tvl_usd) * 1000) / 1000,
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS);

  const categoryComps: CategoryComp[] = [...byCategory.entries()]
    .map(([category, values]) => ({
      category,
      live_count: values.length,
      median_mcap_per_tvl: median(values) === null ? null : Math.round(median(values)! * 1000) / 1000,
      comp_multiple: compMultiple(category, byCategory, globalMedian),
    }))
    .sort((a, b) => b.live_count - a.live_count || (a.category < b.category ? -1 : 1));

  const data: RadarData = {
    meta: {
      as_of: snapshot.as_of,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      protocols_scanned: snapshot.protocols.length,
      watchlist_size: snapshot.watchlist.length,
      board_rows: board.length,
      early_rows: below.length,
      model_version: MODEL_VERSION,
      global_comp_multiple: Math.round(globalMedian * 1000) / 1000,
      generated_by: 'main.ts (Node 22, standard library only)',
    },
    rows: board,
    live: liveRows,
    category_comps: categoryComps,
  };
  return { board, data };
}

/** Gate-shape validation of a finished board. Returns the first problem, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, need 100 to 4000`;
  const ranks = new Set<number>();
  const slugs = new Set<string>();
  const bySlug = new Set(snapshot.protocols.map((p) => p.slug));
  let prev: number | null = null;
  for (const row of board) {
    if (!bySlug.has(row.slug)) return `row ${row.slug} is not a snapshot protocol`;
    if (slugs.has(row.slug)) return `row ${row.slug} appears twice`;
    slugs.add(row.slug);
    if (!Number.isInteger(row.rank) || row.rank < 1) return `row ${row.slug} has rank ${row.rank}`;
    if (ranks.has(row.rank)) return `rank ${row.rank} appears twice`;
    ranks.add(row.rank);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      return `row ${row.slug} has implied value ${row.implied_value_usd}`;
    }
    if (prev !== null && row.implied_value_usd > prev) return 'implied values rise with rank';
    prev = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.slug} has ${row.farm_steps.length} farm steps, need 3 to 12`;
    }
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug} has a farm step of ${len} characters, need 20 to 600`;
    }
  }
  for (let r = 1; r <= board.length; r++) {
    if (!ranks.has(r)) return `rank ${r} is missing`;
  }
  for (const slug of snapshot.watchlist) {
    if (!slugs.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

/** The dashboard's data file: one script tag's worth, no network. */
export function dataScript(data: RadarData): string {
  return `window.RADAR = ${JSON.stringify(data)};\n`;
}

// ---------------------------------------------------------------------------
// Farm plans. Each plan is concrete: what to do, what it costs, how long it
// takes. Steps are built from the protocol's own record — its name, its
// first chain, its category — so no two protocols share an identical plan
// and a plan never names a feature the snapshot does not support.
// ---------------------------------------------------------------------------

function money(tvl: number): string {
  if (tvl >= 1_000_000_000) return `$${(tvl / 1_000_000_000).toFixed(2)}B`;
  if (tvl >= 1_000_000) return `$${(tvl / 1_000_000).toFixed(1)}M`;
  return `$${Math.round(tvl / 1000)}K`;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function chainsText(p: SnapshotProtocol): string {
  if (p.chains.length <= 1) return chainOf(p);
  if (p.chains.length === 2) return `${p.chains[0]} and ${p.chains[1]}`;
  return `${p.chains[0]}, ${p.chains[1]} and ${p.chains.length - 2} more`;
}

function step(text: string): string {
  return text;
}

/** Category-specific opening moves; the generic set covers the rest. */
function openers(p: SnapshotProtocol): string[] {
  const name = p.name;
  const chain = chainOf(p);
  const cat = p.category ?? '';
  const tvl = money(p.tvl_usd);
  switch (cat) {
    case 'Lending':
      return [
        step(`Open ${name} on ${chain} and connect a wallet you control; deposit $25–$100 of a stablecoin as a supply position so the protocol records you as a user — about 15 minutes, $1–$3 in gas.`),
        step(`Borrow $10 against that deposit and repay it the same week, so your address shows both sides of the market — about 10 minutes, $1–$2 in gas plus a few cents of interest.`),
      ];
    case 'Dexs':
      return [
        step(`Swap $25–$100 through ${name} on ${chain} in two trades a week apart, using a pair with deep liquidity, so your address shows repeat volume — about 10 minutes per trade, $1–$4 in gas each.`),
        step(`Add $25–$50 to one of ${name}'s pools for at least 14 days and keep the position receipt; withdrawing early can erase the activity — about 15 minutes to open, $1–$3 in gas.`),
      ];
    case 'Yield':
    case 'Yield Aggregator':
      return [
        step(`Deposit $25–$100 into one of ${name}'s vaults on ${chain} and leave it for at least 30 days, compounding the yield instead of withdrawing — about 15 minutes, $1–$3 in gas.`),
        step(`Try a second vault on ${chain} with $10–$25 after the first week, so your address shows more than one product — about 10 minutes, $1–$2 in gas.`),
      ];
    case 'RWA':
      return [
        step(`Open ${name} on ${chain}, finish whatever identity check it asks for, and buy $25–$100 of its tokenised asset; real-world-asset protocols usually only count verified holders — about 30 minutes plus the check, $2–$5 in gas.`),
        step(`Hold the position for at least 30 days and collect at least one yield payout on-chain, so the holding is a real position and not a same-day flip — no extra cost beyond gas.`),
      ];
    case 'CDP':
    case 'CDP Manager':
      return [
        step(`Open a vault on ${name} (${chain}) with $50–$100 of collateral and mint $10–$25 of its stable asset, keeping the ratio above 200% so it never liquidates — about 20 minutes, $2–$4 in gas.`),
        step(`Repay half the minted amount after two weeks and mint again, so the vault shows activity across time instead of one open-and-close — about 10 minutes, $1–$3 in gas.`),
      ];
    case 'Liquid Staking':
    case 'Liquid Restaking':
    case 'Restaking':
    case 'Restaked BTC':
    case 'Staking Pool':
      return [
        step(`Stake $25–$100 through ${name} on ${chain} and keep the liquid staking receipt token in the same wallet — moving it to another wallet can split your history — about 10 minutes, $1–$3 in gas.`),
        step(`After a week, stake a second smaller amount ($10–$25) or restake the receipt where ${name} supports it, so the address shows continued use — about 10 minutes, $1–$2 in gas.`),
      ];
    case 'Bridge':
    case 'Canonical Bridge':
    case 'Cross Chain Bridge':
      return [
        step(`Bridge $25–$100 into ${chain} through ${name} and back again a week later, keeping the same wallet on both sides — about 15 minutes per crossing, $2–$6 in gas and bridge fees.`),
        step(`Use a second route or destination chain the following week, so your history shows more than one corridor — about 15 minutes, $2–$6 in fees.`),
      ];
    case 'Chain':
      return [
        step(`Bridge $25–$100 onto ${name}'s chain and use its native app or a dapp on it within the same week, so the address is active on the chain itself — about 20 minutes, $2–$5 in fees.`),
        step(`Make at least one transaction a week for a month on ${name}'s chain (a swap, a stake or a transfer) to build a steady on-chain record — about 10 minutes a week, $1–$3 in gas each.`),
      ];
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return [
        step(`Deposit $25–$100 into one of ${name}'s curated vaults on ${chain} and read the vault's strategy and fee page first, so you know what the curator does with it — about 20 minutes, $1–$3 in gas.`),
        step(`Leave the deposit for at least 30 days, then add $10–$25 more, so the vault sees a returning depositor rather than a one-off — about 10 minutes, $1–$2 in gas.`),
      ];
    case 'Basis Trading':
      return [
        step(`Open a $25–$100 position in one of ${name}'s basis strategies on ${chain} after reading its funding and risk notes; basis returns come from funding rates, not price — about 20 minutes, $1–$3 in gas.`),
        step(`Hold the position through at least one full funding cycle (about a week) and record the entry and exit prices, so you can tell whether the strategy paid — no extra cost beyond gas.`),
      ];
    case 'Payments':
      return [
        step(`Pay or receive $10–$25 through ${name} on ${chain} once a week for a month, using the same wallet each time, so the address shows repeat payment use — about 5 minutes per payment, under $1 in fees each.`),
        step(`If ${name} offers a card or payout account, set it up and make one real purchase with it — a payment rail only counts wallets that actually transact — about 20 minutes, no extra cost.`),
      ];
    case 'Derivatives':
    case 'Leveraged Farming':
    case 'Options Vault':
      return [
        step(`Open a small $10–$25 position on ${name} (${chain}) at low leverage (2x or less) and set a stop-loss before you open it; leveraged products can liquidate a careless position — about 20 minutes, $1–$3 in gas.`),
        step(`Close the position after a week and open one more the next week, so the record shows repeated use without reckless size — about 10 minutes per trade, $1–$3 in gas each.`),
      ];
    default:
      return [
        step(`Open ${name} on ${chain} and connect a wallet you control; make one real $25–$100 interaction — a deposit, a swap or a stake, whichever the app offers first — about 15 minutes, $1–$3 in gas.`),
        step(`Repeat the same kind of interaction a week later with $10–$25, so your address shows use across time and not a single visit — about 10 minutes, $1–$2 in gas.`),
      ];
  }
}

function closers(p: SnapshotProtocol): string[] {
  const name = p.name;
  const chain = chainOf(p);
  const chg = p.change_7d;
  const trend =
    chg === null
      ? 'its 7-day change is unreported, so treat the trend as unknown'
      : chg >= 0
        ? `its TVL rose ${chg.toFixed(1)}% in the last 7 days`
        : `its TVL fell ${Math.abs(chg).toFixed(1)}% in the last 7 days`;
  return [
    step(`Keep a simple log for ${name}: dates, amounts and transaction hashes, and check the position once a week; ${trend}, so re-check the thesis monthly before adding more — about 5 minutes a week, $0.`),
    step(`Before adding size, check three things on ${chain}: the protocol is still live, your funds are still in the position, and no token has launched yet that changes the farming math — about 15 minutes, $0.`),
    step(`Set a personal cap for ${name} — for example no more than $100 until a token launches — and never deposit money you need for living costs; a farm is a lottery ticket, not income — $0, and the most important step.`),
  ];
}

/** Six concrete farm steps for one protocol, built from its own record. */
export function farmSteps(p: SnapshotProtocol): string[] {
  const name = p.name;
  const chains = chainsText(p);
  const tvl = money(p.tvl_usd);
  const middle = step(
    `Use ${name} on ${chains} for a second product or feature — a different pool, vault or market — with $10–$25, so the address is not a single-feature user; ${name} holds ${tvl} in total value locked, so pick a market with real depth — about 15 minutes, $1–$3 in gas.`,
  );
  return [...openers(p), middle, ...closers(p)];
}
