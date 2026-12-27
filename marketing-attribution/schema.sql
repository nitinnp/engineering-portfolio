CREATE TABLE visit (
    id TEXT PRIMARY KEY,
    visitor TEXT NOT NULL,
    occurred INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('tagged', 'incomplete', 'untagged')),
    source TEXT NOT NULL,
    medium TEXT NOT NULL,
    campaign TEXT NOT NULL
);

CREATE INDEX visitor_timeline ON visit(visitor, occurred);
CREATE TABLE orders (
    id TEXT PRIMARY KEY,
    visitor TEXT NOT NULL,
    occurred INTEGER NOT NULL,
    gross_cents INTEGER NOT NULL CHECK (gross_cents > 0),
    refund_cents INTEGER NOT NULL CHECK (refund_cents BETWEEN 0 AND gross_cents)
);

-- One total per campaign key for the supplied reporting period.
CREATE TABLE spend (
    source TEXT NOT NULL,
    medium TEXT NOT NULL,
    campaign TEXT NOT NULL,
    cents INTEGER NOT NULL CHECK (cents >= 0),
    PRIMARY KEY (source, medium, campaign)
);
