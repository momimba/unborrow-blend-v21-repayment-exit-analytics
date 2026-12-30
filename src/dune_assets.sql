, auction_assets AS (
 -- A type-0 liquidation moves bTokens. Interest auction lots are not deposits.
 SELECT e.ledger,e.tid,e.pos AS victim,
        json_extract_scalar(e.payload,'$.vec[0].address') AS filler,
        json_extract_scalar(item,'$.key.address') AS token,
        CAST(json_extract_scalar(item,'$.val.i128') AS decimal(38,0)) AS moved
 FROM ev e
 CROSS JOIN UNNEST(CAST(json_extract(e.payload,'$.vec[2].map[2].val.map') AS ARRAY(JSON))) AS m(item)
 WHERE e.k='fill_auction' AND e.kind=0
   AND json_extract_scalar(e.payload,'$.vec[2].map[2].key.symbol')='lot'
), asset_events AS (
 -- Preserve real repeated events. Repay also creates a row with zero bToken change.
 SELECT ledger,tid,pos,token,
   CASE WHEN k='supply_collateral' THEN units WHEN k='withdraw_collateral' THEN -units ELSE 0 END AS dc,
   CASE WHEN k='supply' THEN units WHEN k='withdraw' THEN -units ELSE 0 END AS ds
 FROM ev WHERE k IN ('supply','withdraw','supply_collateral','withdraw_collateral','repay')
 UNION ALL
 SELECT ledger,tid,victim,token,-moved,0 FROM auction_assets
 UNION ALL
 SELECT ledger,tid,filler,token,moved,0 FROM auction_assets
), asset_moves AS (
 SELECT ledger,tid,pos,
   sum(CASE WHEN idx=0 THEN dc ELSE 0 END) AS dcx,
   sum(CASE WHEN idx=1 THEN dc ELSE 0 END) AS dcu,
   sum(CASE WHEN idx=2 THEN dc ELSE 0 END) AS dce,
   sum(CASE WHEN idx=0 THEN ds ELSE 0 END) AS dsx,
   sum(CASE WHEN idx=1 THEN ds ELSE 0 END) AS dsu,
   sum(CASE WHEN idx=2 THEN ds ELSE 0 END) AS dse
 FROM asset_events JOIN tokens USING(token)
 GROUP BY 1,2,3
), asset_states AS (
 SELECT m.*,sum(dcx) OVER w AS cx1,sum(dcu) OVER w AS cu1,sum(dce) OVER w AS ce1,
    sum(dsx) OVER w AS sx1,sum(dsu) OVER w AS su1,sum(dse) OVER w AS se1
 FROM asset_moves m
 WINDOW w AS (PARTITION BY pos ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
), portfolio AS (
 SELECT a.*,cx1-dcx AS cx0,cu1-dcu AS cu0,ce1-dce AS ce0,
             sx1-dsx AS sx0,su1-dsu AS su0,se1-dse AS se0
 FROM asset_states a
)
