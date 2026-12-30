# Dune dashboard preparation

[Local dashboard](index.html) / [Results](REPORT.md) / [Methods](METHODOLOGY.md) / [Data dictionary](DATA.md)

No queries were sent to Dune. There is no public dashboard, saved draft or custom table upload. The local dashboard and replay work without Dune credentials.

## Before any transfer

1. Confirm suitable visibility and free execution with a hard limit. Avoid paid runs. Defer creation in public workspaces until after review.
2. Check the [live schema](https://docs.dune.com/data-catalog/stellar/history_contract_events). Expect `transaction_id` as an execution-ordered bigint, `transaction_hash`, `contract_event_xdr`, `ledger_sequence`, `closed_at_date`, `closed_at`, success flags, `type=1` and JSON in `topics_decoded` and `data_decoded`. Use the hash for matching only. Final queries return aggregates. Avoid displaying or saving intermediate CTEs with position keys.
3. Compare [00](sql/00_dune_audit.sql) to the [XDR profile](data/event_profile.csv) for the same days. Check event type, auction class, status, ledger range, transaction count, `source_rows`, `distinct_xdr_in_tx` and `max_copies`. Expect `invalid_rows=0`. One transaction can contain several legitimate identical withdrawals. If multiplicity differs, stop. Deduplicating identical XDR or halving counts would distort positions.
4. Check [09](sql/09_dune_balances.sql), [13](sql/13_dune_asset_check.sql) and [16](sql/16_dune_debt_share_supply.sql). Investigate negative balances, inconsistent dToken or bToken totals, unknown reserves, new auction types or write-offs before charting. Then check headline totals, groups and windows.
5. Read history **from ledger 64792948** even for a December chart. Apply date filters after computing cumulative state. Filtering by asset before computing total debt would bias full-close counts. The exclusive observation end is `2026-12-30 00:00:00 UTC`. Move the boundary only after checking pool composition and history again.

## Queries and views

Each SQL file stands alone. Divide Dune token amounts ending in `*_base_units` by `10⁷`. Converting shares to token debt requires the relevant index.

| File | View | Control |
|---|---|---|
| [00 Audit](sql/00_dune_audit.sql) | Private completeness and types check | [Profile](data/event_profile.csv) and [activation](checks/activation.json) |
| [01 Reserves](sql/01_dune_legs.sql) | Payments by asset beside raw `repay` turnover | [Amounts](data/amounts.csv). `legs_needing_rate` needs XDR pricing for same-asset mint and burn. |
| [02 Actions](sql/02_dune_positions.sql) | `payment × debt_result × pool_flash` matrix | [Actions](data/repay_action_bridge.csv). Position sets overlap. |
| [03 Weeks](sql/03_dune_weekly.sql) | Weekly bars of full and partial payments | [Series](data/series.csv), `grain=week`, Monday UTC. |
| [04 Sizes](sql/04_dune_draws.sql) | Draw counts and volume by token and size | [Bins](data/loan_size_bins.csv), `borrow_draw`. Add zeros for missing bins only after the audit. |
| [05 Nearby withdrawals](sql/05_dune_withdrawals.sql) | Same transaction and broad ±300 second association | Diagnostic allowing a new draw and different asset. Use 10 for the primary measure. |
| [06 Duration](sql/06_dune_episodes.sql) | Time from opening to zero | [Age](data/closure_age.csv), `cohort=pool`. Group 0 signals incomplete history. |
| [07 Auctions](sql/07_dune_auctions.sql) | Fills and transactions by kind | [Auctions](data/auction_types.csv). User liquidation is kind 0. SQL flash markers cover the pool. |
| [08 Prior work](sql/08_dune_market_fit.sql) | Reconcile four windows | [Windows](data/market_fit_windows.csv), excluding `activation_delta`. Two subperiods partition the first. |
| [09 Debt](sql/09_dune_balances.sql) | Four balance checkpoints | [Snapshots](checks/reserves.json) and [cutoff](data/end_state.csv) |
| [10 Collateral](sql/10_dune_exit_windows.sql) | Immediate, 5-minute, hourly and daily windows | [Windows](data/closure_windows.csv), `cohort=pool`. XDR adds stricter prior collateral and bToken tests. |
| [11 Origin](sql/11_dune_payment_origin.sql) | How debt arose before payment | [Episodes](data/payments_by_origin.csv) |
| [12 Single pair](sql/12_dune_single_pair.sql) | Only USDC debt and XLM collateral, no other deposits | [Summary](data/summary.csv), `scope=pair_G` with `address_type=G`. |
| [13 Deposits](sql/13_dune_asset_check.sql) | Ending bToken supply and sign checks | [End state](data/end_state.csv) |
| [14 Open positions](sql/14_dune_open_pairs.sql) | Midnight stock and newly observed pairs | [Midnights](data/open_midnights.csv). Never sum stocks across dates. |
| [15 Follow-up](sql/15_dune_followup.sql) | First entry once per position, outcomes at 1, 7 and 30 days | [Horizons](data/first_observed_pair.csv), `entry=all`. Loans open only between midnights fall outside this sample. |
| [16 Share flows](sql/16_dune_debt_share_supply.sql) | dToken changes per reserve | [Flows](data/debt_share_supply.csv), exact integers. |
| [17 Other contracts](sql/17_dune_external_flash.sql) | Optional external flash markers | [Funding](data/outcome_funding.csv), `scope=pool`. Scanning other contracts may be expensive. Require a confirmed free limit. |
| [18 XLM withdrawals](sql/18_dune_pair_withdrawals.sql) | Single-pair G closes with immediate or later release of prior collateral | [Windows](data/closure_windows.csv), `cohort=pair_G`. Check net XLM decreases. |
| [19 Headlines](sql/19_dune_headline.sql) | Period totals and distinct positions | [Summary](data/summary.csv) and [actions](data/repay_action_bridge.csv). The flash flag is pool-specific. Full and partial position counts overlap. |
| [20 Quantiles](sql/20_dune_quantiles.sql) | Exact P10, P25, median, P75 and P90 in token units | [Distributions](data/loan_size_summary.csv). `priced` counts known token amounts. With positive `need_reserve_rate`, quantiles cover only unmixed repayments pending XDR supplementation. |

## Layout and labels

1. **Repayments.** Show token amounts, counts and the share of `repay` actions. Use the overall distinct position count. Compare categories with the [matrix](charts/01-funding.svg). A flash loan can occur under any debt outcome. `no_pool_flash` indicates only that this pool emitted no flash event.
2. **Timing and sizes.** Separate [weekly actions](charts/02-weekly.svg) from [size distributions](charts/03-usdc-sizes.svg). Values across currencies require prices. Distinguish the final payment from the original loan.
3. **Collateral.** Show matched and eligible counts beside percentages. The first [observation](charts/04-withdrawals.svg) covers the same transaction. Later windows include it and each has a separate denominator.
4. **Exit feasibility.** Separate position structure, withdrawal constraints, USDC and wallet checks. The [pre-close screen](charts/05-unborrow.svg) conditions on repayment. The [open cohort](charts/07-open-positions.svg) also includes unpaid debt. Neither measures demand.
5. **Market context.** [Rates and utilization](charts/06-rates.svg) describe reserves. Include time, source, compounding and gaps. Rate spikes alone cannot explain individual decisions.

## Local-only controls

Pre-action reserve indices, wallets, permissions, price and order checks, token flows, Lendwise and `Positions` reconciliation use the [local implementation](src/report.cjs). Dune queries assume a complete event history and zero debt before launch. The [SQL record](checks/sql.json) documents local verification on projected XDR fields. The queries remain untested on Dune itself. Keep panels offline when private handling or zero price cannot be confirmed.

The [Hubble GoogleSQL control](sql/hubble_audit.sql) and [Allium Snowflake fallback](sql/allium_fallback.sql) offer separate comparisons. Do not append rows to the primary history. Check Allium protocol and market coverage, network name, exact asset identifiers and liquidation structure. Confirm table availability and costs before a possible run. No remote queries were run against either warehouse.
