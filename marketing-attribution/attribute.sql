-- A left join preserves orders with no visit in the selected window.
-- Complete campaign keys outrank incomplete tags and untagged visits.
WITH candidates AS (
    SELECT o.id AS order_id, o.gross_cents - o.refund_cents AS net_cents,
           v.id AS visit_id, COALESCE(v.kind, 'unmatched') AS kind,
           v.source, v.medium, v.campaign,
           ROW_NUMBER() OVER (
               PARTITION BY o.id
               ORDER BY CASE v.kind WHEN 'tagged' THEN 1 WHEN 'incomplete' THEN 2 ELSE 3 END,
                        CASE WHEN :model = 'first' THEN v.occurred END ASC,
                        CASE WHEN :model = 'last' THEN v.occurred END DESC,
                        v.id ASC
           ) AS position
    FROM orders AS o
    LEFT JOIN visit AS v ON v.visitor = o.visitor
                        AND v.occurred BETWEEN o.occurred - :seconds AND o.occurred
)
SELECT order_id, visit_id, kind, source, medium, campaign, net_cents
FROM candidates
WHERE position = 1
