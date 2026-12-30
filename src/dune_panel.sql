, dated AS (
 SELECT tid,max(ts) AS instant FROM ev GROUP BY tid
), movements_by_tx AS (
 SELECT tid,pos,dx,du,de,0 AS dcx,0 AS dcu,0 AS dce,0 AS dsx,0 AS dsu,0 AS dse,
       CASE WHEN greatest(x_before,u_before,e_before)=0 AND greatest(x_after,u_after,e_after)>0 THEN 1 ELSE 0 END AS opened,
       CASE WHEN greatest(x_before,u_before,e_before)>0 AND greatest(x_after,u_after,e_after)=0 THEN 1 ELSE 0 END AS ended,
       CASE WHEN payment='full' AND repay_events>0 THEN 1 ELSE 0 END AS closed_by_payment,
       CASE WHEN payment='partial' AND repay_events>0 THEN 1 ELSE 0 END AS paid_part
 FROM labeled
 UNION ALL
 SELECT tid,pos,0,0,0,dcx,dcu,dce,dsx,dsu,dse,0,0,0,0 FROM asset_moves
), shifts AS (
 SELECT tid,pos,sum(dx) AS dx,sum(du) AS du,sum(de) AS de,
       sum(dcx) AS dcx,sum(dcu) AS dcu,sum(dce) AS dce,
       sum(dsx) AS dsx,sum(dsu) AS dsu,sum(dse) AS dse,
       max(opened) AS opened,max(ended) AS ended,max(closed_by_payment) AS closed_by_payment,max(paid_part) AS paid_part
 FROM movements_by_tx GROUP BY 1,2
), inventory AS (
 SELECT tid,pos,instant,ended,closed_by_payment,paid_part,
       sum(dx) OVER w AS x,sum(du) OVER w AS u,sum(de) OVER w AS e,
       sum(dcx) OVER w AS cx,sum(dcu) OVER w AS cu,sum(dce) OVER w AS ce,
       sum(dsx) OVER w AS sx,sum(dsu) OVER w AS su,sum(dse) OVER w AS se,
       sum(opened) OVER w AS episode,
       lead(instant) OVER (PARTITION BY pos ORDER BY tid) AS next_update
 FROM shifts JOIN dated USING (tid)
 WINDOW w AS (PARTITION BY pos ORDER BY tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
), dated_states AS (
 SELECT i.*,
       min(CASE WHEN ended=1 THEN instant END) OVER w2 AS episode_end,
       min(CASE WHEN closed_by_payment=1 THEN instant END) OVER w2 AS close_at,
       min(CASE WHEN paid_part=1 THEN instant END) OVER w2 AS next_partial
 FROM inventory i
 WINDOW w2 AS (PARTITION BY pos,episode ORDER BY tid ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING)
), midnight_grid AS (
 SELECT TIMESTAMP '2026-10-07 00:00:00 UTC' + INTERVAL '1' DAY * n AS anchor
 FROM UNNEST(sequence(0,83)) AS days(n)
), snapshots AS (
 SELECT anchor,pos,u,episode_end,close_at,next_partial,
        (x=0 AND u>0 AND e=0 AND cx>0 AND cu=0 AND ce=0 AND sx=0 AND su=0 AND se=0 AND substr(pos,1,1)='G') AS strict_pair
 FROM midnight_grid JOIN dated_states
   ON instant<=anchor AND (next_update IS NULL OR next_update>anchor)
 WHERE greatest(x,u,e)>0
)
