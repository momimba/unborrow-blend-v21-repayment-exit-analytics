# Data dictionary

[Report](REPORT.md) / [Methods](METHODOLOGY.md) / [Dune guide](DASHBOARD.md) / [Reproduction](README.md)

All CSVs are UTF-8 with commas between fields, decimal points and UTC times. Blank means inapplicable or insufficient observations. Zero means an observed absence or zero result. Preserve blanks and use decimal arithmetic for tokens. In Excel, import shares and indices as text to avoid rounding.

## Where to start

| Question | Table and filter |
|---|---|
| How many repayments and how much? | [summary](data/summary.csv), `scope=prior_debt` with `outcome=all/full/partial`. `paid_xlm`, `paid_usdc` and `paid_eurc` are tokens. `paid_usd` uses prices just before execution. |
| How do events map to actions? | [repay_event_bridge](data/repay_event_bridge.csv) assigns each `repay` to its reserve outcome. [repay_action_bridge](data/repay_action_bridge.csv) assigns every event in an action to its position outcome. |
| Can a close involve a flash loan? | [result_by_flash](data/result_by_flash.csv) cross-tabulates all-reserve debt outcomes with a separate flash marker. [outcome_funding](data/outcome_funding.csv) adds liquidation role and sample. |
| How much was repaid in one asset? | [amounts](data/amounts.csv), `category=real`, field `prior_payment_tokens`. Raw turnover `event_tokens` and payoff change `debt_decrease_tokens` are controls. |
| What is a typical loan size? | [loan_size_summary](data/loan_size_summary.csv), `borrow_draw` for a draw or `opening_debt` at opening. [loan_size_bins](data/loan_size_bins.csv) gives ranges, counts, volume and positions. |
| How often does collateral come out? | [closure_windows](data/closure_windows.csv), `cohort=pool` for all or `cohort=pair_G` for the Unborrow structure. Use `matched / denominator` for the close share. `position_pct` counts positions matching at least once. `volume_pct` weights final payments in USD (`matched_usd / eligible_usd`). |
| Which scenarios fit Unborrow? | [scenario_screen](data/scenario_screen.csv) describes payments. [historical_screen](data/historical_screen.csv) adds earlier wallet liquidity. [first_observed_pair](data/first_observed_pair.csv) starts with open positions regardless of later behavior. |

## Units and categories

- `raw_repay_events` and `repay_events` count events. One invocation can emit several. `reserve_legs` counts position-transaction-asset groups. `position_actions` counts position-transaction groups. `transactions` counts distinct transactions. `unique_positions` counts distinct pool keys in that row. A position is a pool and an account or contract key. Reborrowing reuses that key.
- `debt_episodes` counts continuous nonzero debt intervals. `repeat_positions` counts keys observed more than once in the group. `g_positions` and `contract_positions` distinguish classic accounts from contracts. Neither identifies a person or automation.
- `raw` covers all events. `real` and `prior_debt` mean confirmed full or partial reduction of existing debt. `all_repay` includes every action with `repay`. `any_usdc` requires a USDC reduction. `pair` requires USDC-only debt, XLM-only collateral and no other deposit before the action. `pair_G` adds an ordinary G account. `borrow_origin` restricts the history to ordinary draw episodes without acquiring liquidation debt through payment time.
- `full` ends at zero across all reserves. `partial` leaves debt with no increase elsewhere. `rotation` combines increases and decreases in different reserves. `zero_zero` has zero debt at both boundaries. `flash_no_reduction` and `liquidation` capture settlements without confirmed prior-debt repayment. `unclassified` indicates insufficient evidence.
- `pool_same_position` and `pool_other_position` place the pool flash loan on the same or another position. `other_contract_in_tx` denotes an external marker with no flash in this pool. `no_observed_flash` means no marker was observed. On a reserve, `same_position_asset` and `same_position_other_asset` distinguish the flash asset. Simultaneous execution alone cannot establish an economic link.
- Tokens have seven decimals. `*_shares`, `d_supply`, `b_supply` and both share tables use integer dToken or bToken units before dividing by `10⁷`. Indices `d_rate` and `b_rate` use scale `10¹²`. Combine currencies only after valuation. `*_pct` is percent, `*_bp` is basis points. APY levels and utilization are fractions.
- Snapshots, alternative filters, horizons, `all` rows, different levels of detail and distinct-position counts **cannot be added together**. Some aggregates cover very few positions. Consider combining rare categories before any public release.

## Debt, settlement and funding

| File | Row and interpretation |
|---|---|
| [debt_share_supply](data/debt_share_supply.csv) | Per reserve. Ordinary and flash issuance, inbound and outbound transfers, dToken burns and ending shares. Transfers balance. |
| [debt_share_changes](data/debt_share_changes.csv) | Reserve, payment outcome and flash marker. Includes every affected or open reserve on positions with `repay`. `sum_pre` and `sum_post` repeatedly measure outstanding debt at each action. Use `end_state` for ending stock. |
| [asset_funding](data/asset_funding.csv) | Asset, reserve and position outcomes, flash markers and liquidation role. `external_flash_tx` preserves an external marker even with a pool flash loan. |
| [payments_by_origin](data/payments_by_origin.csv) | Episode origin. Ordinary draw, residual flash debt, transferred debt and mixed origin are separate from later funding. |
| [mixed_flash](data/mixed_flash.csv) | Prior-debt reductions alongside flash loans. Only prior debt contributes value. A swap marker cannot verify a route. |
| [payment_routes](data/payment_routes.csv) | Sender category and whether the position received tokens anywhere in the transaction. Ultimate funding remains unknown. |
| [payment_balances](data/payment_balances.csv) | Asset, outcome and prior coverage. `transferred_to_pool` is the actual transfer from the position. `incoming_before_transfer` is the same-token inflow before its first payment. `other_withdraw_emitter` checks whether the sender emitted `withdraw`. |
| [funding_indicators](data/funding_indicators.csv) | Action-level signals may overlap. `no_prior_inflow_all_covered` requires coverage for all paid reserves with no earlier inflow in that transaction. |
| [flash_issuance](data/flash_issuance.csv) | Flash asset, debt outcome, `repay` presence and actual reduction. Includes issues without `repay`. Issuance turnover remains separate. |
| [auction_types](data/auction_types.csv) | Types 0, 1 and 2 mean user liquidation, bad debt and interest. Creation, fills, cancellation and distinct targets and fillers are counted separately. |
| [liquidation_amounts](data/liquidation_amounts.csv) | dToken and bToken transfers per asset. `face_at_fill` values debt at the fill-time index. This amount stays outside repayments. |

## Appendix A — USDC funding before repayment

The [appendix](APPENDIX.md) follows the **last USDC trustline write** for account positions across collateral types. The unit is a transaction-position USDC leg. Each time window includes its upper limit. Counts and token amounts for the `all` row overlap the partial and full rows.

| File | Row and interpretation |
|---|---|
| [usdc_funding](appendix/usdc_funding.csv) | Per outcome. Direct and qualifying counts, percentage of direct payments, USDC applied to debt, distinct account keys, UTC payment dates, medians and counts with zero available before the write. |
| [usdc_funding_funnel](appendix/usdc_funding_funnel.csv) | Selection stages and exclusions. Counts move from events to actions to USDC legs. The final four rows partition all direct payments. |
| [usdc_funding_windows](appendix/usdc_funding_windows.csv) | Cumulative time thresholds. `modifications_in_window` counts any preceding write within the window. Qualifying rows additionally require a positive balance increase crossing the payment threshold. |
| [usdc_funding_sources](appendix/usdc_funding_sources.csv) | Immediate operation type per match at five minutes. Each match contributes once. Source labels cannot identify ultimate ownership. |
| [usdc_funding_groups](appendix/usdc_funding_groups.csv) | Rolling groups by account and adjacent payment gap. All direct payments participate. Any-match and first-payment counts use the same five-minute funding window. |
| [Verification record](appendix/checks.json) | Scope, aggregate ledger fingerprints, reconciled snapshots, exact token amounts and sensitivity to a gross transfer threshold or a flat balance. |

## Sizes, repeats and timing

| File | Row and interpretation |
|---|---|
| [loan_episodes](data/loan_episodes.csv) | Episode starts, endings and open intervals by group. Duration uses closed intervals only. |
| [series](data/series.csv) | Calendar month or week starting Monday. Edge periods are partial. `payments_usd` and `closures_usd` reconcile to pool totals at each time grain. |
| [closure_windows](data/closure_windows.csv) | Window and cohort. `censored` means incomplete observation. `matched_to_cutoff` includes every match visible by cutoff. `matched` requires a complete window. `same_tx_net` additionally requires a bToken decrease. |
| [closure_age](data/closure_age.csv) | Age at closing. The upper endpoint is included. The final group exceeds 30 days. |
| [closure_sensitivity](data/closure_sensitivity.csv) | Alternative filters for age, final payment size, account type and auction history. `age_gt_5m_at_least_1usd` is a descriptive sensitivity check. |
| [closure_patterns](data/closure_patterns.csv) | Withdrawal, earlier partial repayment, closing and flash combinations. Temporal order cannot establish causality. |
| [concentration](data/concentration.csv) | Shares of the largest and three largest positions by count and USD, ranked independently. Includes value excluding the largest USD position. |

In `loan_size_*`, amounts and quantiles use the reserve asset. `borrow_draw` is an individual draw. `opening_debt` is the balance after opening with a regular draw. `cumulative_draws_per_episode` totals ordinary draws of that asset within such an episode. `prepayment_debt` is debt in the reserve before each payment. `payment` is the credited amount. `full_payoff` is the obligation immediately before a full close. `opening_pair_G` and `full_pair_G` apply the pair filter at different instants and can cover different groups. Lower bounds are inclusive. `band_order` specifies numeric order.

## Exit feasibility

| File | Row and interpretation |
|---|---|
| [prefunding](data/prefunding.csv) | Single-pair accounts at payment, observed at transaction start and 5 or 60 minutes earlier. Separates unopened episodes, changed composition, unknown states, balance coverage and constraints combined with zero USDC. |
| [wallet_states](data/wallet_states.csv) | USDC trustline at each snapshot. `covers` uses full payoff at payment time. A missing line differs from a zero balance. |
| [prefunding_routes](data/prefunding_routes.csv) | Observed types of USDC trustline increases over 5 or 60 minutes. `payment_usdc` refers to the subsequent payment. |
| [historical_screen](data/historical_screen.csv) | `threshold_and_fee` requires formal signing capacity and a fee reserve. `below_oracle_with_wallet` indicates a gap even with free XLM. `stable_both_horizons` requires both horizons with no position changes. `stable_both_status_1` also requires Active status. Both lookbacks may describe the same actions. |
| [open_midnights](data/open_midnights.csv) | At 00:00 UTC each day, count all open positions, USDC positions, single-pair G accounts and structural constraints. `new_positions` counts first appearances in the pair at these snapshots. |
| [first_observed_pair](data/first_observed_pair.csv) | First qualifying midnight per key. `entry` is set then. At `horizon_days` the exclusive outcomes are full repayment, partial only, another zero-debt exit or open debt without payment. Liquidation and flash flags can overlap. `full_still_pair` requires the same closing structure. `full_pair_with_visible_out_5m` includes a subsequent withdrawal with sufficient follow-up. |

The first four tables here and `scenario_screen` select on payment. The last two start from open positions. External wallet balances were outside that alternative denominator. It cannot establish a funding shortfall or demand.

[price_sensitivity](data/price_sensitivity.csv) counts unchanged full-close positions still short if available XLM sold for 0, 25, 100, 500, 1,000 or 2,000 bp more USDC per XLM than the oracle rate. Both lookbacks are tested together. This hypothetical check leaves collateral values unchanged and executes no trade.

## Historical controls and coverage

| File | Purpose |
|---|---|
| [activation](data/activation.csv), [status](data/status.csv) | Launch milestones and transaction-ordered status periods, including setup before borrowing. |
| [staging_model](data/staging_model.csv) | Modeled staged repayment. `blocked_unchanged` requires a constrained G close with unchanged position since the snapshot. `short_both` is the narrower two-horizon group. `zero_in_model` and sale counts belong only to the model. |
| [event_catalog](data/event_catalog.csv), [coverage_daily](data/coverage_daily.csv) | Indexed and XDR-verified events by type and day after activation. |
| [event_profile](data/event_profile.csv) | Daily Dune control including setup. `source_rows` retains identical events in the same transaction. `distinct_xdr_in_tx` counts distinct transaction-payload combinations. No external keys are exported. |
| [rpc_coverage](data/rpc_coverage.csv) | RPC against XDR events. Exclude `end_exclusive`. `discovery_source` names the discovery source. `indexed_ledgers` counts archive ledgers with pool events. `mismatched_or_only_index` checks time, type, transaction and multiplicity. Later replays may lack this file after retention expires. |
| [transfer_check](data/transfer_check.csv) | Compares declared flows, actual token transfers and pool cash changes. |
| [end_state](data/end_state.csv) | Final position and reserve dToken and bToken totals. Includes the independent cutoff check for the last 29 December ledger when available. |
| [state_links](data/state_links.csv) | Consecutive changes to a given record. `indexed_writes` includes initialization. `scope_writes` starts at activation. `direct_links` plus `extra_links` equals `prestate_comparisons`. Several unchanged writes can bridge one extra link. |
| [market_fit_windows](data/market_fit_windows.csv), [market_fit_reconciliation](data/market_fit_reconciliation.csv) | Original inclusive ledger windows. Prior measures, replay and differences. `activation_delta` isolates the interval between possible start times. |
| [snapshot_comparison](data/snapshot_comparison.csv), [reserve_checkpoints](data/reserve_checkpoints.csv) | V2.1 snapshots on 24 and 26 December. `prior_screen_wallet_*` comes from published aggregates. `later_*` stays within the same episode. Value and utilization use that ledger. |

## Independent market checks

| File | Purpose |
|---|---|
| [lendwise_availability](data/lendwise_availability.csv) | Lendwise catalogue intervals by side and asset. Blend permission statuses are separate. |
| [lendwise_daily](data/lendwise_daily.csv) | Date and reserve, external APY components, utilization, supply, debt and the USD difference. `observed` requires both sides. |
| [lendwise_launch_check](data/lendwise_launch_check.csv) | Opening hour and asset in the published 6–8 October Lendwise archive. End-of-hour comparison of token units, utilization and rates. |
| [lendwise_hourly_check](data/lendwise_hourly_check.csv) | Selected GraphQL hours versus the mean of six samples. `local_liquidity_proxy_usd` is supply less debt. It cannot establish execution capacity. |
| [market_daily_check](data/market_daily_check.csv) | Reserve and day. `paired_full_day` requires 144 local points, 24 hours on each Lendwise side and a full listing day. `comparison` explains exclusion or shows `paired`. Amounts use reserve tokens. `diff_liquidity_pct` divides the gap by external supply less debt. `blend_weekly_supply_apy` compares compounding methods. |
| [rate_spikes](data/rate_spikes.csv) | USDC days missed by the initial high-rate filter. Counts points with utilization above 95% and reports the peak. These observations are already included in the daily series. |

[verify.py](src/verify.py) checks consistency. [coverage.json](checks/coverage.json) records boundaries, counts and outcomes. [sql.json](checks/sql.json) captures the local SQL run. Additional controls cover [activation](checks/activation.json), [reserves](checks/reserves.json) and the [oracle](checks/oracle.json).

## Historical exit analysis

[Observed totals](strict/metrics.json), [nine scenarios](strict/scenarios.csv) and [ten dealer assumptions](strict/dealer.csv) use the same two closes. The [method](strict/METHOD.md) defines the common endpoint. Rows are alternatives. Never sum them or add them to historical repayment volume. Signs in `over_stage_xlm` and `over_self_xlm` are from the borrower's perspective. Positive means more free XLM than the comparator.
