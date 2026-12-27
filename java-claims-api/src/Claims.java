import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/** Single-process ledger. Synchronization keeps duplicate checks and writes atomic. */
final class Claims {
    enum Category { AUTO, HOME, TRAVEL }

    enum Status {
        RECEIVED, IN_REVIEW, CLOSED;

        boolean canAdvanceTo(Status next) {
            return (this == RECEIVED && next == IN_REVIEW)
                || (this == IN_REVIEW && next == CLOSED);
        }
    }

    record Intake(String reference, Category category, LocalDate lossDate, long amountCents) {}
    record Claim(Intake intake, Status status, long revision) {}
    record Receipt(Claim claim, boolean created) {}

    static final class Problem extends RuntimeException {
        final int status;
        Problem(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private final Map<String, Claim> claims = new HashMap<>();
    private final Clock clock;

    Claims(Clock clock) { this.clock = clock; }

    synchronized Receipt submit(Map<String, Object> input) {
        if (!input.keySet().equals(Set.of("reference", "category", "lossDate", "amountCents"))) {
            throw new Problem(422, "Provide exactly reference, category, lossDate and amountCents");
        }

        String reference = string(input, "reference");
        if (!reference.matches("DEMO-[0-9]{6}")) {
            throw new Problem(422, "Use a synthetic reference like DEMO-000001");
        }

        Category category;
        try {
            category = Category.valueOf(string(input, "category"));
        } catch (IllegalArgumentException ex) {
            throw new Problem(422, "category must be AUTO, HOME or TRAVEL");
        }

        LocalDate lossDate;
        String date = string(input, "lossDate");
        try {
            lossDate = LocalDate.parse(date);
        } catch (DateTimeParseException ex) {
            throw new Problem(422, "lossDate must be a valid YYYY-MM-DD date");
        }
        if (!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") ||
                lossDate.getYear() < 2000 || lossDate.isAfter(LocalDate.now(clock))) {
            throw new Problem(422, "lossDate must be from 2000-01-01 through today UTC");
        }

        if (!(input.get("amountCents") instanceof Long cents) || cents < 1 || cents > 100_000_000L) {
            throw new Problem(422, "amountCents must be an integer from 1 to 100000000");
        }

        Intake intake = new Intake(reference, category, lossDate, cents);
        Claim existing = claims.get(reference);
        if (existing != null) {
            if (!existing.intake().equals(intake)) {
                throw new Problem(409, "Reference already belongs to a different submission");
            }
            return new Receipt(existing, false);
        }

        Claim claim = new Claim(intake, Status.RECEIVED, 1);
        claims.put(reference, claim);
        return new Receipt(claim, true);
    }

    synchronized Claim find(String reference) {
        Claim current = claims.get(reference);
        if (current == null) throw new Problem(404, "Claim not found");
        return current;
    }

    synchronized Claim update(String reference, Map<String, Object> input) {
        Claim current = find(reference);
        boolean conditional = input.containsKey("expectedRevision");
        Set<String> required = conditional ? Set.of("status", "expectedRevision") : Set.of("status");
        if (!input.keySet().equals(required)) {
            throw new Problem(422, "Provide status and optionally expectedRevision");
        }
        // Check and write under the same lock. A stale screen must reload even
        // if its requested status happens to match the current status.
        if (conditional) {
            if (!(input.get("expectedRevision") instanceof Long expected) || expected < 1) {
                throw new Problem(422, "expectedRevision must be a positive integer");
            }
            if (expected != current.revision()) {
                throw new Problem(409, "Claim changed. Read the latest revision and review again");
            }
        }
        Status next;
        try {
            next = Status.valueOf(string(input, "status"));
        } catch (IllegalArgumentException ex) {
            throw new Problem(422, "Unknown claim status");
        }
        if (current.status() == next) return current;
        if (!current.status().canAdvanceTo(next)) {
            throw new Problem(409, "Expected RECEIVED to IN_REVIEW to CLOSED");
        }
        Claim updated = new Claim(current.intake(), next, current.revision() + 1);
        claims.put(reference, updated);
        return updated;
    }

    private static String string(Map<String, Object> input, String key) {
        if (input.get(key) instanceof String value) return value;
        throw new Problem(422, key + " must be a string");
    }
}
