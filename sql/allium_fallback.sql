-- Allium Snowflake, only if free access is explicitly available. Not run here.
-- Aggregate controls ONLY. Never union this result into the primary event stream.
-- A liquidation may be represented by several asset pairs. Compare tx counts first.
WITH alternate AS (
  SELECT 'repayments' AS source_table, market_address, ledger_close_time, ledger_sequence,
         transaction_hash, unique_id, transaction_successful, event_name, token_symbol AS currency,
         token_decimals AS decimals,raw_amount_str AS raw_value,_updated_at
  FROM stellar.lending.repayments
  UNION ALL
  SELECT 'loans',market_address,ledger_close_time,ledger_sequence,transaction_hash,unique_id,
         transaction_successful,event_name,token_symbol,token_decimals,raw_amount_str,_updated_at
  FROM stellar.lending.loans
  UNION ALL
  SELECT 'flashloans',market_address,ledger_close_time,ledger_sequence,transaction_hash,unique_id,
         transaction_successful,event_name,token_symbol,token_decimals,raw_amount_str,_updated_at
  FROM stellar.lending.flashloans
  UNION ALL
  SELECT 'liquidations',market_address,ledger_close_time,ledger_sequence,transaction_hash,unique_id,
         transaction_successful,event_name,repay_token_symbol,repay_token_decimals,NULL,_updated_at
  FROM stellar.lending.liquidations
), canonical AS (
  SELECT source_table,TO_DATE(ledger_close_time) AS day,transaction_hash,unique_id,event_name,
         currency,decimals,TRY_TO_DECIMAL(raw_value,38,0) AS base_units
  FROM alternate
  WHERE market_address='CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO'
    AND transaction_successful AND ledger_sequence>=64792948
    AND ledger_close_time >= '2026-10-06 01:35:22'::TIMESTAMP_NTZ
    AND ledger_close_time < '2026-12-30 00:00:00'::TIMESTAMP_NTZ
  QUALIFY ROW_NUMBER() OVER (PARTITION BY source_table,transaction_hash,unique_id ORDER BY _updated_at DESC)=1
)
SELECT day,source_table,event_name,currency,decimals,COUNT(*) AS rows_in_source,
       COUNT(DISTINCT transaction_hash) AS transactions,SUM(base_units) AS base_units
FROM canonical GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4;
