-- Aggregate orders before joining spend to avoid multiplying costs.
-- UNION retains both unpaid channels and campaigns without orders.
WITH revenue AS (
    SELECT source, medium, campaign, COUNT(*) AS orders, SUM(net_cents) AS net_cents
    FROM attributed
    WHERE kind = 'tagged'
    GROUP BY source, medium, campaign
), campaign_keys AS (
    SELECT source, medium, campaign FROM revenue
    UNION
    SELECT source, medium, campaign FROM spend
)
SELECT k.source, k.medium, k.campaign, COALESCE(r.orders, 0) AS orders,
       COALESCE(r.net_cents, 0) AS net_cents, s.cents AS spend_cents,
       ROUND(1.0 * COALESCE(r.net_cents, 0) / NULLIF(s.cents, 0), 2) AS roas
FROM campaign_keys AS k
LEFT JOIN revenue AS r USING (source, medium, campaign)
LEFT JOIN spend AS s USING (source, medium, campaign)
ORDER BY net_cents DESC, k.source, k.medium, k.campaign
