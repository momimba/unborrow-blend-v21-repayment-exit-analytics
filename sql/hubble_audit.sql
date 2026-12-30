-- GoogleSQL | Hubble. Contingency only, not executed or required by this study.
-- Check free Sandbox availability + dry run first. Never authorize a paid scan.
-- JSON_VALUE handles STRING or JSON, TO_JSON_STRING also supports a nested topics array.
WITH src AS (
  SELECT DATE(closed_at, 'UTC') AS utc_day, ledger_sequence, transaction_hash,
         contract_event_xdr, TO_JSON_STRING(topics_decoded) AS j,
         TO_JSON_STRING(data_decoded) AS payload
  FROM `crypto-stellar.crypto_stellar.history_contract_events`
  WHERE closed_at >= TIMESTAMP('2026-10-06 01:35:22+00')
    AND closed_at < TIMESTAMP('2026-12-30 00:00:00+00')
    AND ledger_sequence >= 64792948
    AND contract_id = 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO'
    AND successful AND in_successful_contract_call AND type=1
), e AS (
  SELECT utc_day, ledger_sequence, transaction_hash,contract_event_xdr,
     COALESCE(JSON_VALUE(j,'$'),j) AS topics, COALESCE(JSON_VALUE(payload,'$'),payload) AS body_json
  FROM src
), decoded AS (
  SELECT utc_day,transaction_hash,contract_event_xdr,
      JSON_VALUE(topics,'$[0].symbol') AS event_name,
      CASE JSON_VALUE(topics,'$[1].address')
         WHEN 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA' THEN 'XLM'
         WHEN 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75' THEN 'USDC'
         WHEN 'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV' THEN 'EURC' END AS asset,
      SAFE_CAST(JSON_VALUE(topics,'$[1].u32') AS INT64) AS auction_type,
      SAFE_CAST(JSON_VALUE(body_json,'$.vec[0].i128') AS BIGNUMERIC) AS amount_raw
  FROM e
)
SELECT utc_day,event_name,asset,auction_type,COUNT(*) AS events,
       COUNT(DISTINCT TO_JSON_STRING(STRUCT(transaction_hash,contract_event_xdr))) AS distinct_xdr_in_tx,
       COUNT(DISTINCT transaction_hash) AS transactions,
       SUM(IF(event_name IN ('repay','borrow','flash_loan','withdraw_collateral'),amount_raw,NULL)) AS base_units
FROM decoded
GROUP BY utc_day,event_name,asset,auction_type ORDER BY 1,2,3,4;
