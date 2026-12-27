package demo.commissions;

import java.util.List;
import org.junit.jupiter.api.Test;
import static demo.commissions.CommissionEngine.*;
import static org.junit.jupiter.api.Assertions.*;

class CommissionEngineTest {
    private final CommissionEngine engine = new CommissionEngine();

    @Test
    void exactReturnAndPremiumClearWithoutActions() {
        Report report = engine.reconcile(List.of(
                new Entry("DEMO-101", Kind.PREMIUM, 1000, 1000, 100),
                new Entry("DEMO-102", Kind.RETURN_PREMIUM, 1000, 1000, -100)));
        assertEquals(Decision.CLEAR, report.decision());
        assertEquals(0, report.absoluteVarianceCents());
        assertTrue(report.lines().stream().allMatch(f -> f.action() == Action.NONE && f.adjustmentCents() == 0));
    }

    @Test
    void applyingCorrectionsResolvesOnlyThoseLines() {
        Report report = engine.reconcile(List.of(
                new Entry("DEMO-101", Kind.PREMIUM, 100000, 1250, 12500),
                new Entry("DEMO-102", Kind.RETURN_PREMIUM, 20000, 1250, -2400)));
        assertEquals(Decision.REVIEW, report.decision());
        assertEquals(100, report.absoluteVarianceCents());
        assertEquals(Action.NONE, report.lines().get(0).action());
        Finding recovery = report.lines().get(1);
        assertEquals(Action.REVIEW_RECOVERY, recovery.action());
        assertEquals(-2500, recovery.paidCents() + recovery.adjustmentCents());
    }

    @Test
    void wrongSignDoesNotLoseTheReversalAmount() {
        Finding finding = engine.reconcile(List.of(
                new Entry("DEMO-101", Kind.PREMIUM, 100000, 1250, -12500))).lines().get(0);
        assertEquals(Action.REVIEW_TOP_UP, finding.action());
        assertEquals(25000, finding.adjustmentCents());
    }

    @Test
    void aggregateExceedsIntegerRangeWithoutLosingCents() {
        Report report = engine.reconcile(List.of(
                new Entry("DEMO-101", Kind.PREMIUM, 1_000_000_000, 10000, -1_000_000_000),
                new Entry("DEMO-102", Kind.RETURN_PREMIUM, 1_000_000_000, 10000, 1_000_000_000)));
        assertEquals(4_000_000_000L, report.absoluteVarianceCents());
        assertEquals(0, report.varianceCents());
        assertEquals(Decision.REVIEW, report.decision());
    }

    @Test
    void roundEachHalfCentBeforeSumming() {
        Report report = engine.reconcile(List.of(
                new Entry("DEMO-101", Kind.PREMIUM, 105, 1000, 11),
                new Entry("DEMO-102", Kind.PREMIUM, 105, 1000, 11)));
        assertEquals(22, report.expectedCents());
        assertEquals(0, report.exceptionCount());
    }

    @Test
    void returnPremiumRoundsAwayFromZeroAndUsesSignedPayment() {
        Report report = engine.reconcile(List.of(new Entry("DEMO-103", Kind.RETURN_PREMIUM, 105, 1000, -12)));
        assertEquals(-11, report.expectedCents());
        assertEquals(-1, report.varianceCents());
        assertEquals(Status.UNDERPAID, report.lines().get(0).status());
    }

    @Test
    void netZeroCanHideTwoSeparateExceptions() {
        Report report = engine.reconcile(List.of(
                new Entry("DEMO-101", Kind.PREMIUM, 100000, 1250, 12400),
                new Entry("DEMO-102", Kind.RETURN_PREMIUM, 20000, 1250, -2400)));
        assertEquals(10000, report.expectedCents());
        assertEquals(10000, report.paidCents());
        assertEquals(0, report.varianceCents());
        assertEquals(2, report.exceptionCount());
        assertEquals(200, report.absoluteVarianceCents());
        assertEquals(Decision.REVIEW, report.decision());
        assertEquals(100, report.lines().get(0).adjustmentCents());
        assertEquals(-100, report.lines().get(1).adjustmentCents());
        assertEquals(Status.UNDERPAID, report.lines().get(0).status());
        assertEquals(Status.OVERPAID, report.lines().get(1).status());
    }

    @Test
    void duplicateReferenceRejectsTheWholeStatement() {
        Entry line = new Entry("DEMO-123", Kind.PREMIUM, 500, 300, 15);
        assertThrows(DuplicateReference.class, () -> engine.reconcile(List.of(line, line)));
    }
}
