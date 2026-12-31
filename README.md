# Unborrow: Blend V2.1 Repayment & Exit Analytics

**Stellar Mainnet, Blend Fixed V2.1**  
6 October through 29 December 2026 UTC. Complete historical window.

[Open the dashboard](https://momimba.github.io/unborrow-blend-v21-repayment-exit-analytics/) / [Read the report](REPORT.md) / [Appendix A](https://momimba.github.io/unborrow-blend-v21-repayment-exit-analytics/appendix.html) / [Historical exit analysis](strict/METHOD.md)

Of 12,130 position actions containing `repay`, **387 reduced existing debt**. They covered 50 distinct pool positions and an estimated **842,004.48 USD** at historical oracle prices. There were 168 full closes and 219 partial repayments. One position accounted for 58.5% of the USD value of full closes.

A full close requires a burn against previous debt and zero debt shares across every reserve after execution. A flash loan can finance a genuine repayment. Position keys do not count individual borrowers. Two single-pair closes totaling 3,707.53 USDC met the strict funding screen. The history cannot establish demand for a dealer-funded exit. The [comparison](REPORT.md#dealer-economics) uses a separate set of indicative quotes from [Dealer Economics](https://github.com/momimba/unborrow-dealer-economics), collected on 29–30 December 2026.

**USDC funding before repayment.** In [79 of 125 direct USDC repayments (63.2%)](APPENDIX.md), a balance increase covered a shortfall within the preceding five minutes. These included 64 partial repayments and 15 full closes. The sample covers 32 accounts and successful payments only. A Mainnet pilot would need to measure willingness to pay and independent dealer margins.

<picture>
  <source media="(max-width: 700px)" srcset="charts/mobile/04-withdrawals.svg">
  <img src="charts/04-withdrawals.svg" alt="Collateral was withdrawn in 55 of 168 closing transactions pool-wide. Including the next five minutes gives 87 of 168. Among ten single-pair account closes, the corresponding counts are zero and nine.">
</picture>

## Reading the release

| Material | Purpose |
|---|---|
| [Dashboard](index.html) | Six views, seven filters, local fonts and embedded aggregate data. For offline use, open `index.html` from a local copy of the repository. No account or server is required. |
| [Report](REPORT.md) and [browser edition](report.html) | Repayments, financing, collateral releases, repeat activity and reconciliation with `docs/market-fit.md`. |
| [Appendix A](APPENDIX.md) and [browser edition](appendix.html) | How accounts obtained USDC before repayment, with [five aggregate CSVs](appendix/) and a [separate archive replay](src/replay_usdc.cjs). |
| [Historical exit analysis](strict/METHOD.md) and [browser edition](strict/method.html) | Two closes with observed funding. Equal-endpoint scenarios, slippage, dealer break-even and Guard limits. |
| [Methods](METHODOLOGY.md) and [sources](SOURCES.md) | Execution order, shares, prices, checks, versions, original study hashes and limitations. |
| [Data dictionary](DATA.md) | Guide to the 54 base tables, five Appendix A tables and separate strict scenario files. |
| [Dune preparation](DASHBOARD.md) | 21 DuneSQL files, seven figure pairs and separate fallback checks for Hubble and Allium. No live SQL runs. |
| [Coverage](checks/coverage.json) | Activation, exact cutoff, `cut.complete`, integrity counts and comparison results. |
| [License](LICENSE) and [notice](NOTICE) | Apache-2.0 scope, font terms, attribution and exclusions. |

## Verify offline

From the extracted directory, use Python 3.11 or later with the standard library. Run without `-O`. The `-B` flag avoids writing Python cache files.

```sh
python3 -B verify.py
python3 -B src/strict_checks.py
python3 -B src/render.py --out ../blend-render-copy
python3 -B ../blend-render-copy/src/verify.py
```

Use a fresh destination outside the release. The root verifier requires `SHA256SUMS`. It checks the complete manifest, prior study baseline, dates, event-to-action counts, decimal totals, prices, statuses, comparison tables, strict scenarios, links, privacy rules and byte-for-byte regeneration of public views. The source verifier also works on an unpackaged rebuild without a manifest. On macOS, `shasum -a 256 -c SHA256SUMS` checks the manifest independently. On Linux use `sha256sum -c SHA256SUMS`.

The original strict ZIP had SHA-256 `d2f5695a49980ed52cbf5e3efd484acfcd5da47da1aa5237e8db5fd064e5d221`. [Baseline hashes](src/baseline.json) pin its 143 unchanged files, including data, historical checks, SQL, replay code and economic model. The appendix is separate. Offline checks reconcile its totals, compare its denominator with the base tables and regenerate the pages. They do not download ledger history.

## Reproduce Appendix A from the public archive

Use Node.js 22.18 or newer with Zstandard. No Python, Rust, price feed, API key or wallet is needed for this calculation. Run from a clean copy. Allow several GB of public downloads and time for thousands of ledger reads. Use a new output directory outside this repository.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
node src/replay_usdc.cjs --network --out ../funding-replay
diff -ru appendix ../funding-replay
```

The replay calculates the denominator and numerator without reading the published appendix results. It should report **79 of 125 direct USDC repayments**. An empty diff confirms byte-for-byte agreement across the five CSVs and `checks.json`.

For resumable downloads, supply a new private directory (mode `0700`). Use a new output directory for each run. After an interrupted download, repeat the network command with the same cache.

```sh
node src/replay_usdc.cjs --network --scratch ../private-funding-cache --out ../funding-online
node src/replay_usdc.cjs --cached --scratch ../private-funding-cache --out ../funding-offline
diff -ru appendix ../funding-offline
```

The default temporary cache is removed on exit. A retained cache contains public XDR, including account-level details. Keep it private and outside the release. Only aggregate outputs belong in `appendix/`.

The appendix command checks the complete pre-cutoff event inventory, then processes every ledger containing a `repay` event. A stale page flag is reported. The historical inventory must still match exactly. If discovery, trustline history or ledger verification fails, investigate before using any partial results. The [source register](SOURCES.md) describes the checks.

## Local review and GitHub Pages

Open `index.html` locally or run the following command from this directory and open `http://localhost:8775/`.

```sh
python3 -m http.server 8775 --bind 127.0.0.1
```

GitHub Pages serves the dashboard from the root of `main`. Keep `index.html`, `.nojekyll`, linked pages and their relative paths together. Links work below a project prefix. The dashboard starts in the dark research palette and offers a light theme. It has no wallet, analytics beacon, remote font call or live data request. External references open only by choice. Small aggregate groups still merit publication review.

## Independent replay from public sources

This section rebuilds the **base study**. As with the historical exit supplement, the base renderer copies the Appendix A aggregates for display. Use the independent command above to recalculate them.

This optional, network-intensive step needs Node.js 22.18 or newer with built-in Zstandard, Python, Cargo/Rust and access to the [public sources](SOURCES.md). The reference environment used Node 22.22.0, Python 3.14 and Rust 1.100.1. Dependencies are fixed by `package-lock.json`, `requirements.txt` and `src/xdr_check/Cargo.lock`. Use an interpreter with available wheels and work in a separate copy.

```sh
npm ci --ignore-scripts --no-audit --no-fund
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
cargo build --locked --manifest-path src/xdr_check/Cargo.toml
npm test
.venv/bin/python -B src/reproduce.py --network --out ../blend-replay
```

`--network` enables public reads. The replay needs no payment credentials, Dune account, BigQuery project or private database. It signs or submits no transactions, runs no paid SQL and publishes nothing. A full replay may require tens of thousands of anonymous archive reads, roughly 8–12 GB of traffic, 15–20 GB of free space and several hours. Actual usage varies with ledger size and network service.

1. Recheck adjacent headers at the recorded final ledger. Rebuild the Stellar Index locator from pool inception and check counts, pages and multiplicity, excluding later events. In the archived run, RPC covered the tail after a stale index page. A current index may cover the entire range. The selected ledger set and checksum must still match. No source rows are stacked.
2. Read every relevant archived ledger. Verify SHA-256, application order and success, event types and payloads. Raw binary metadata remains in private temporary storage. Position key lists are excluded from export. Analytics and SQL comparisons run in memory. Output contains aggregates and public parameters.
3. Select Reflector rounds available before each action. Recover the necessary USDC trustline and account changes using ledger numbers without sending borrower addresses. Read Lendwise separately by market. The Hubble launch comparison uses a previously published Lendwise file.
4. Compare executed states against event replay. Use `stellar-xdr` for independent normalization checks and SQLGlot with DuckDB for local tests of every DuneSQL file on an anonymized projection. No external SQL service is called.
5. Check the ledger-sequence checksum and deterministic tables against the release. A primary-data mismatch aborts the run. Third-party daily and hourly series can be backfilled. Compare them separately.

The default temporary directory is removed on normal completion. To resume an interrupted connection use `--scratch` with a new, empty, private directory of mode `0700` outside the output. It contains raw public ledger data and must remain private. Reuse that cache with a new output directory to avoid repeated downloads.

```sh
.venv/bin/python -B src/reproduce.py --network --scratch ../private-blend-cache --out ../blend-fresh
.venv/bin/python -B src/reproduce.py --cached --scratch ../private-blend-cache --out ../blend-rechecked
```

The second command uses the full cache without HTTP. Remove the private cache after verification. Final share totals can be reconstructed after RPC expiry. `cut.pool_entry_check.reserves[].first_write_after` records the first reserve writes after midnight. Read their pre-state. Optional `--recent` requests separate RPC event checks while `getHealth` covers the range. On a later replay `rpc_coverage` may be absent. The release preserves the original control. The strict supplement stays fixed during a full-period replay. Its separate bounded replay is described in the [historical exit analysis](strict/METHOD.md).

If an external schema, oracle configuration, available history or counts diverge, treat a partial result as incomplete. This code is specific to one pool and fixed window.

## Focused checks

- `python3 -B src/dune_queries.py` regenerates queries 01–20 from shared templates. Query 00 and the Hubble and Allium controls are standalone. See the [transfer guide](DASHBOARD.md).
- `.venv/bin/python -B tests/sql_edges.py` runs ten synthetic cases separately from Mainnet, including full repayment with a same-asset flash loan and clearing one reserve while another still carries debt.
- `node --test tests/*.test.cjs` checks arithmetic and classification including mixed-asset flash, liquidation transfers, repeated identical events and incomplete follow-up.
- `node tests/ui.cjs` uses Playwright 1.66.0 and local Chromium for interface checks. Install these separately if needed. They are unnecessary for calculations and ordinary viewing.
- `python3 -B src/bundle.py ../blend-checked.zip` refreshes the manifest, writes a new local ZIP and verifies the extracted archive. Raw data and installed dependencies stay outside. Use the original directory name and the same compression environment to reproduce the ZIP byte for byte.

## Rights

Original text, original illustrations, code and aggregate arrangement are covered by the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for third-party data, marks, source attribution and the separate [SIL Open Font License 1.1](assets/fonts/OFL.txt).
