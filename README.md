# Launch Radar — token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/octaairi3/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/octaairi3/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's `token-radar-01` bounty. The program reads the sealed
DefiLlama snapshot, ranks every pre-token protocol it may plausibly launch its own token by
an implied value derived only from the snapshot's figures, and writes a static dashboard a
reader can use to decide what to farm next, with a concrete farm plan for every row.

## Run it

Node 22.18 or later, standard library only, nothing to install:

```
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

In the grader's container the snapshot is mounted at `/input/snapshot.json` and the output
directory is `/output`; both defaults are already those paths. The program writes
`board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` (built with
`buildDossier` from `vendor/makefun-board.ts`). It calls no model, reads no clock and uses
no randomness, so two runs on the same snapshot write the same bytes.

## The implied-value model (`launch-radar-2`, in `lib/model.ts`)

A protocol that records no token has no price, so the board prices the token it may issue
one day from the snapshot's own evidence:

```
implied = round( tvl_usd x category_multiple x growth_mult x maturity_mult x breadth_mult )
```

- **Category multiple** — protocols whose token already trades reveal what the market pays
  per dollar of TVL in each category (`mcap_usd / tvl_usd`). Each ratio is winsorised to
  [0.01, 4] first, so a protocol whose TVL is not its business cannot price a category.
  A category's multiple is the median of its winsorised live ratios, shrunk toward the
  global median by the number of live comparables (prior weight 5) and clamped to
  [0.02, 2.5]. A category with no live comparable uses the global median. No figure is
  hardcoded: the multiples are computed from the snapshot at run time, and every board
  row carries the multiple it was priced with and the number of comparables behind it.
- **Growth** — `1 + clamp(change_7d, -50, 100) / 100 x 0.35`; an unreported change is 0.
- **Maturity** — `0.70 + 0.30 x min(age_days, 1460) / 1460`, age from `listed_at` to the
  snapshot's `as_of` (never the wall clock); an unknown listing day counts as 365 days.
- **Breadth** — `1 + 0.015 x min(chains - 1, 10)`: distribution a launch reaches on day one.

## Who is ranked

Every protocol that records no token (no market cap, no CoinGecko id, no symbol) and passes
the watchlist's own product screen, applied board-wide: not a CEX, Bridge, Canonical
Bridge, Liquid Staking, Liquid Restaking or Restaked BTC category, no version marker at
the end of the name, no whole word *wrapped*, *staked* or *staking*, and no exchange name
at its start — those are products of a token that already trades, or the exchange itself.
All 40 watchlist protocols pass the screen by definition and are covered; the board then
ranks every other qualifying pre-token protocol down to the snapshot's $5M minimum.
Protocols whose token already trades are never ranked; the dashboard's Live view sets the
top 24 aside with their real market caps.

## Farm plans

Each row's plan is generated from the protocol's own record — category playbook (supply
and borrow for lending, liquidity for DEXes, hedged margin for derivatives, and so on),
capital tiered by its TVL ($50–$500), network fees from its first chain's fee tier, a hold
window from its age (30–90 days), a second-chain step when it runs on more than one chain,
and claim-safety and logging steps. Every step states its action, its cost and its time.

## Dashboard

`dashboard/` is a static page (no framework, no network) rendered from `data.js`: a
sortable, searchable board with category, chain and watchlist filters, a per-protocol
detail view showing the model's arithmetic and the farm plan, a live-token view, and the
model's evidence table. `screenshots/` holds three captures of it at 1440x900: the board,
a detail view, and a filtered view.

## License

MIT — see `LICENSE`.

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01) — competition token-radar-01.</sub>
