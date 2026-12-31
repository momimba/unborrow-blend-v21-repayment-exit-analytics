# Sources and verification limits

[Report](REPORT.md) / [Methods](METHODOLOGY.md) / [Reproduction](README.md)

## Data catalogues and access

| Source | Use | Verification boundary |
|---|---|---|
| [Dune Stellar](https://dune.com/docs/data-catalog/stellar/overview) | Starting point. The [event](https://docs.dune.com/data-catalog/stellar/history_contract_events) and [contract data](https://docs.dune.com/data-catalog/stellar/contract_data) schemas informed the SQL. | No saved, submitted or published queries. Calculations ran locally. Live schema and coverage require separate checks before future use. |
| [SDF Hubble](https://developers.stellar.org/docs/data/analytics/hubble) | Fallback for auditing Stellar events. | Public BigQuery data can still incur charges. The [GoogleSQL control](sql/hubble_audit.sql) was left unexecuted. |
| [Allium loans](https://docs.allium.so/historical-data/supported-blockchains/other-ecosystems/stellar/lending/loans) | Reviewed the schemas for loans, [repayments](https://docs.allium.so/historical-data/supported-blockchains/other-ecosystems/stellar/lending/repayments), [flash loans](https://docs.allium.so/historical-data/supported-blockchains/other-ecosystems/stellar/lending/flashloans) and [liquidations](https://docs.allium.so/historical-data/supported-blockchains/other-ecosystems/stellar/lending/liquidations). | Event rows require additional state evidence to establish zero debt. Free execution for a specific account was unconfirmed. The [Snowflake fallback](sql/allium_fallback.sql) was left unexecuted. No rows were added. |
| [Lendwise GraphQL](https://lendwise.fi/docs/api/graphql) | Anonymous [API](https://lendwise.fi/docs/api/) reads limited to rates, supply, debt and utilization. See [aggregation methods](https://lendwise.fi/docs/guide/methodology). | An independent market data provider covering the same network. No contribution to repayment counts. Gap filling requested only missing observations. |

## Primary evidence

1. [Fixed V2.1 contract](https://stellar.expert/explorer/public/contract/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO) and [Blend launch discussion 64](https://github.com/blend-capital/blend-contracts-v2/discussions/64). Compare the community time with the pool and Backstop logs. Horizon gives timestamps and headers for the [first event](https://horizon.stellar.org/ledgers/64698893), [first Active status](https://horizon.stellar.org/ledgers/64792948), [first borrow](https://horizon.stellar.org/ledgers/64792975) and [announced time](https://horizon.stellar.org/ledgers/64793964). [XDR](checks/activation.json) verifies event content.
2. [Stellar Index OpenAPI](https://docs.stellarindex.io/stellar-index.v1.yaml) and [repository](https://github.com/Stellar-Index/StellarIndex). A secondary locator for pool ledgers and the oracle publication schedule. The v1 API uses cursor pagination and may change.
3. [Stellar Development Foundation archive description](https://stellar.org/blog/developers/rpc-now-with-infinite-scroll). Anonymous public GETs from `aws-public-blockchain.s3.amazonaws.com/v1.1/stellar/ledgers/pubnet/` use ranges of 64,000 ledgers. See [path construction](src/source.cjs) and [metadata checks](src/extract.cjs). No AWS login or infrastructure provisioning was needed.
4. Gateway.fm public Mainnet RPC. Check the actual window with [getHealth](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getHealth), then use [getEvents](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getEvents) and [getLedgerEntries](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries). After ledger 66248350, a stale index page prompted a switch to RPC for pool discovery. RPC price updates begin at 66248427. [Range assembly](src/increment.cjs) checks boundaries and prevents overlap. The archive supplies execution evidence for every repayment. Midnight falls between [66259458](https://horizon.stellar.org/ledgers/66259458) and [66259459](https://horizon.stellar.org/ledgers/66259459). We took pre-state from the first subsequent writes for [XLM at 66259460](https://horizon.stellar.org/ledgers/66259460), [USDC at 66259459](https://horizon.stellar.org/ledgers/66259459) and [EURC at 66262434](https://horizon.stellar.org/ledgers/66262434). Control snapshots were taken on [24 December](https://horizon.stellar.org/ledgers/66172327) and [26 December](https://horizon.stellar.org/ledgers/66197951).
5. [Oracle aggregator](https://stellar.expert/explorer/public/contract/CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS) and [Reflector](https://stellar.expert/explorer/public/contract/CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN). We checked the unchanged instance configuration and price-update events. The selected values precede their associated actions.

## Appendix A evidence

[USDC funding before repayment](APPENDIX.md) uses the [original research revision](https://github.com/momimba/unborrow-blend-v21-repayment-exit-analytics/tree/37556c14a6daa8606d3f07ab5d463c5cf4a77320) and the pool discovery and XDR sources above. [Selection and aggregation](src/usdc_funding.cjs) are separate from [trustline reconstruction](src/usdc_history.cjs).

The new index run flagged one stale page. All 43,827 historical ledger entries through the cutoff matched the retained study inventory, including event counts and topic digests. The replay accepts only this exact fingerprint. Later events are outside the observation period. An unindexed event absent from both inventories remains a coverage risk.

The [verification record](appendix/checks.json) includes five aggregate SHA-256 digests. Each input is a sequence of UTF-8 lines in ascending ledger order with no trailing newline.

1. The locator covers every pool event ledger from initialization through the cutoff. Each line is a compact JSON array of ledger number, close time in seconds, sorted event count pairs and the transaction/topic digest.
2. The repayment proof covers every ledger containing a repayment during the study. Each line contains its number, header hash and transaction/topic digest separated by colons.
3. The preceding ledger proof covers distinct ledgers reached through account trustlines. Each line contains its number and header hash separated by a colon.
4. The repayment metadata digest covers each transaction containing a repayment once, in application order. Each line contains the ledger number, zero-based transaction ordinal and SHA-256 of the binary `TransactionResultMetaV1`, separated by colons.
5. The preceding XDR digest uses the ledger number and SHA-256 of the uncompressed `LedgerCloseMetaBatch`, separated by a colon. It covers the actual trustline changes.

The metadata digests allow byte comparisons against the archive used here. Replaying a private cache still depends on how that cache was obtained. Use a fresh network replay for independent verification.

Classic labels use the successful operation result. Soroban labels use the outer Mainnet envelope, function and relevant events. See [Circle's Stellar contracts](https://developers.circle.com/cctp/references/stellar-contracts) for the CCTP forwarder and the [HOT Stellar client](https://github.com/hot-dao/omni-sdk/blob/ead5c13236a03a911f77a6c7b383482872b88ce7/src/bridge-stellar/index.ts) for the withdrawal contract. An unknown operation label cannot remove an otherwise qualifying balance change.

## Rate comparisons

- Review of [Lendwise Blend calculations](https://github.com/lendwise-fi/lendwise/blob/65072b13db1792eecf3ae5330cf4dbc8ec1cb4bd/src/lib/protocols/blend/common/apy-history.ts) and [time bounds](https://github.com/lendwise-fi/lendwise/blob/65072b13db1792eecf3ae5330cf4dbc8ec1cb4bd/src/lib/protocols/stellar/hubble-history.ts). Rates are compared using consistent compounding.
- The [hourly Hubble snapshots released by Lendwise](https://github.com/lendwise-fi/lendwise/tree/65072b13db1792eecf3ae5330cf4dbc8ec1cb4bd/docs/data/stellar-history) provide a separate launch check. The original V2.1 CSV has SHA-256 `00eeb9d3dbd73b92d89e8ca9011a7b597092dcf2929dad7ac1f624a9b75073bc`. It contains reserve metrics. No personal BigQuery run was necessary.

## Contract and serialization rules

Transaction identifiers follow [SEP-35](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0035.md) and the [Stellar ETL implementation](https://github.com/stellar/stellar-etl/blob/7e3fc9af95359dad6ba939fa88791f49cdf531ae/internal/transform/contract_events.go). [Dune](https://docs.dune.com/data-catalog/stellar/history_contract_events) exposes a `bigint`. Query 00 checks its structure.

- Blend V2 at revision `c19abee5b9be4f49e0cda9057e87d343e5dcc095`. See [event topics and payloads](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/events.rs), [actions](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/pool/actions.rs) and [net transfers](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/pool/submit.rs).
- [Status rules](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/pool/pool.rs), [reserves](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/pool/reserve.rs), [interest accrual](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/pool/interest.rs) and [health factor](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/pool/health_factor.rs).
- [Liquidation mechanics](https://docs.blend.capital/tech-docs/core-contracts/lending-pool/liquidation-management) and [auction implementation](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/auctions/auction.rs).
- [Price aggregation](https://github.com/blend-capital/oracle-aggregator/blob/b97e0a83283e585ca92016c9388320f210268cf1/src/price_data.rs) and [APY in the Blend SDK](https://github.com/blend-capital/blend-sdk-js/blob/8d4d8799fc831096a28fd4dd76c33a764dfd086d/src/pool/reserve.ts).
- [Stellar ETL event encoding](https://github.com/stellar/stellar-etl/blob/7e3fc9af95359dad6ba939fa88791f49cdf531ae/internal/transform/contract_events.go), [Stellar XDR JSON](https://github.com/stellar/go-stellar-xdr-json) and the [second decoder](src/xdr_check/src/main.rs) explain the projection fields. Executed state changes establish the debt outcome.

## Dealer Economics

The separate **Unborrow Dealer Economics** benchmark covered 10 snapshots from 29 December 2026 at 08:50 UTC to 30 December at 09:31 UTC. It priced six hypothetical debts of 50, 100, 500, 1,000, 5,000 and 10,000 USDC. The sizes share each snapshot. Its two-sale staging model starts at a health factor of 1.50. The [historical exit analysis](strict/METHOD.md) uses each position’s own state and prices, with three modeled sales per position. No benchmark quote enters the repayment tables or reprices a historical exit.

In the separate archive, `data/scenarios.csv` (base case) and `data/summary.csv` give the direct Classic comparisons. The model assumes six hours of funding, 1 bp of rebalancing cost and a Testnet Guard fee proxy. Borrower premiums measure extra cost over staging in basis points of debt. Dealer profit deducts funding, rebalancing and hedge costs. In `data/delay.csv`, 234 of 240 scenarios met the 15-second timing tolerance. Each compares the dealer hedge and the borrower’s second sale on the same later bid book, including a zero-delay control.

The benchmark is identified by `unborrow-dealer-liquidity-2026-12-29.zip`, SHA-256 `b2619ccc980cf04944386308304d8dc1d796c1d916ef4d4261da6d9617f04003`. Its own `python3 -B verify.py` reproduces the saved CSVs offline. Only the aggregate findings are quoted here.

## Earlier Unborrow study

The comparison uses local revision `2d80c667ca987d04a680eda055b18244e30f4e4e`, public aggregates and implemented criteria. The original study ran only the offline `node docs/market-fit/replay.mjs` check in the project working tree. It used no online scanner, quote requests, signing tests or private borrower files. The following SHA-256 values identify the original files. The files themselves are excluded.

| Repository path | SHA-256 |
|---|---|
| `docs/market-fit.md` | `7f77e7421f8c8122ec3d6e3461d8d085223c8a63ec667387856b16969ba626e3` |
| `docs/market-fit/method.md` | `011bad5b4caf142c8ad7e1f63b14c8c203ff800d59f0b422c457e0556d5d720b` |
| `docs/market-fit/history.json` | `cc1528fb47f71ee40723c181541bba34770fdf0a9977db447ed81d7aa33dd7dc` |
| `docs/market-fit/snapshot.json` | `cef2fcc769b4017c75ead9f66bae5ae442d2054a617c2cc73836cb1385c93429` |
| `docs/market-fit/model.mjs` | `696f40bfc6e84e550ef5f7094ebbf82f9230d4ad94d5a7a78c3d2599e9286694` |

No position-level results, borrower addresses, borrower hashes or transaction IDs are included. Reproducible sources contain only public infrastructure identifiers for the pool, reserves, USDC issuer, oracle and Backstop.
