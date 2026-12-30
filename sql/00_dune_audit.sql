-- DuneSQL. Compare source_rows, distinct_xdr_in_tx and max_copies with event_profile.csv.
-- Identical XDR inside a single transaction is not sufficient evidence of a duplicate.
-- Run on free compute only, after reviewing visibility and the time/credit cap.
WITH e AS (
 SELECT closed_at_date AS day, ledger_sequence, transaction_hash, transaction_id,
        successful, in_successful_contract_call, type, contract_event_xdr,
        json_extract_scalar(topics_decoded, '$[0].symbol') AS event_name,
        json_extract_scalar(topics_decoded, '$[1].address') AS token,
        try_cast(json_extract_scalar(topics_decoded, '$[1].u32') AS integer) AS auction_type,
        try_cast(json_extract_scalar(data_decoded, '$.vec[0].i128') AS decimal(38,0)) AS tokens,
        try_cast(json_extract_scalar(data_decoded, '$.vec[1].i128') AS decimal(38,0)) AS units,
        try_cast(json_extract_scalar(data_decoded, '$.u32') AS integer) AS new_status,
        json_extract_scalar(data_decoded, '$.vec[2].map[0].key.symbol') AS first_map_key,
        json_extract_scalar(data_decoded, '$.vec[2].map[2].key.symbol') AS third_map_key,
        json_extract_scalar(topics_decoded, '$[2].address') AS position_key
 FROM stellar.history_contract_events
 WHERE contract_id = 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO'
   AND closed_at_date BETWEEN DATE '2026-09-30' AND DATE '2026-12-29'
), copies AS (
 SELECT day,ledger_sequence,transaction_hash,event_name,auction_type,contract_event_xdr,
        tokens,units,token,new_status,first_map_key,third_map_key,position_key,transaction_id,count(*) AS multiplicity
 FROM e
 WHERE successful AND in_successful_contract_call AND type = 1
 GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12,13,14
)
SELECT day, CASE WHEN ledger_sequence < 64792948 THEN 'pre' ELSE 'scope' END AS period,
       event_name,CASE WHEN event_name LIKE '%auction' THEN auction_type END AS auction_type,
       CASE WHEN event_name='set_status' THEN new_status END AS new_status,
       min(ledger_sequence) AS first_ledger, max(ledger_sequence) AS last_ledger,
       count(DISTINCT transaction_hash) AS transactions, sum(multiplicity) AS source_rows,
       count(*) AS distinct_xdr_in_tx, max(multiplicity) AS max_copies,
       count_if(contract_event_xdr IS NULL OR event_name IS NULL
          OR transaction_hash IS NULL OR transaction_id IS NULL
          OR transaction_id < ledger_sequence*4294967296+4096
          OR transaction_id >= (ledger_sequence+1)*4294967296 OR mod(transaction_id,4096)<>0
          OR (event_name IN ('borrow','repay','withdraw_collateral','supply_collateral','supply','withdraw','flash_loan')
              AND (token IS NULL OR tokens IS NULL OR units IS NULL OR position_key IS NULL OR token NOT IN
               ('CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',
                'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
                'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV')))
          OR (event_name='fill_auction' AND (auction_type IS NULL OR first_map_key IS DISTINCT FROM 'bid'
              OR third_map_key IS DISTINCT FROM 'lot'))) AS invalid_rows
FROM copies
GROUP BY 1,2,3,4,5
ORDER BY 1,6,3;
