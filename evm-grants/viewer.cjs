"use strict";

// The server supplies a verified viewer address. Never accept an identity from a query string.
function createViewer(registry, catalog, clock = () => Math.floor(Date.now() / 1000)) {
  return async function preview(id, viewer) {
    const locked = { status: "locked" };
    const unavailable = { status: "unavailable" };
    if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,47}$/.test(id) ||
        typeof viewer !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(viewer) ||
        /^0x0{40}$/.test(viewer)) return locked;
    try {
      // A new read is required on every request. Do not cache a previous grant.
      const [active, deadline] = await registry.checkGrant(id, viewer);
      if (active === false) return locked;
      const now = clock();
      if (active !== true || typeof deadline !== "bigint" || deadline < 0n ||
          deadline > BigInt(Number.MAX_SAFE_INTEGER) || !Number.isSafeInteger(now) ||
          now < 0) return unavailable;
      if (BigInt(now) >= deadline) return locked;
      // Read publication state after the async call so a concurrent withdrawal takes effect.
      const file = catalog.get(id);
      if (file?.published !== true || typeof file.body !== "string") return locked;
      return { status: "open", body: file.body, until: Number(deadline) };
    } catch {
      return unavailable;
    }
  };
}

module.exports = { createViewer };
