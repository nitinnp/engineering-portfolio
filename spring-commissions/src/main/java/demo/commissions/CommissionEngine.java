package demo.commissions;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;

/** Deterministic calculation for one validated, USD-denominated broker statement. */
public final class CommissionEngine {
    public enum Kind { PREMIUM, RETURN_PREMIUM }
    public enum Status { MATCHED, UNDERPAID, OVERPAID }
    public enum Action { NONE, REVIEW_TOP_UP, REVIEW_RECOVERY }
    public enum Decision { CLEAR, REVIEW }

    public record Entry(String reference, Kind kind, long premiumCents, int rateBps, long paidCents) {}
    public record Finding(String reference, long expectedCents, long paidCents,
                           long varianceCents, Status status, Action action, long adjustmentCents) {}
    public record Report(long expectedCents, long paidCents, long varianceCents,
                         int exceptionCount, long absoluteVarianceCents, Decision decision,
                         List<Finding> lines) {}

    public static final class DuplicateReference extends RuntimeException {}

    public Report reconcile(List<Entry> entries) {
        var seen = new HashSet<String>();
        var findings = new ArrayList<Finding>(entries.size());
        long expectedTotal = 0;
        long paidTotal = 0;
        long absoluteVariance = 0;
        int exceptions = 0;

        for (Entry entry : entries) {
            if (!seen.add(entry.reference())) throw new DuplicateReference();
            long expected = expectedCents(entry);
            long variance = Math.subtractExact(entry.paidCents(), expected);
            Status status = variance < 0 ? Status.UNDERPAID
                    : variance > 0 ? Status.OVERPAID : Status.MATCHED;
            if (status != Status.MATCHED) exceptions++;
            Action action = switch (status) {
                case MATCHED -> Action.NONE;
                case UNDERPAID -> Action.REVIEW_TOP_UP;
                case OVERPAID -> Action.REVIEW_RECOVERY;
            };
            // Never offset one line's proposed correction against another.
            findings.add(new Finding(entry.reference(), expected, entry.paidCents(), variance,
                    status, action, Math.negateExact(variance)));
            absoluteVariance = Math.addExact(absoluteVariance, Math.absExact(variance));
            expectedTotal = Math.addExact(expectedTotal, expected);
            paidTotal = Math.addExact(paidTotal, entry.paidCents());
        }
        return new Report(expectedTotal, paidTotal, Math.subtractExact(paidTotal, expectedTotal),
                exceptions, absoluteVariance, exceptions == 0 ? Decision.CLEAR : Decision.REVIEW,
                List.copyOf(findings));
    }

    private static long expectedCents(Entry entry) {
        // Round each posted commission independently before aggregating the statement.
        long magnitude = BigDecimal.valueOf(entry.premiumCents())
                .multiply(BigDecimal.valueOf(entry.rateBps(), 4))
                .setScale(0, RoundingMode.HALF_UP)
                .longValueExact();
        return entry.kind() == Kind.RETURN_PREMIUM ? -magnitude : magnitude;
    }
}
