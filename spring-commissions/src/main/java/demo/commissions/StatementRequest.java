package demo.commissions;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.List;

public record StatementRequest(
        @NotNull @Size(min = 1, max = 500) List<@NotNull @Valid Line> lines) {

    public record Line(
            @Schema(example = "DEMO-101") @NotNull @Pattern(regexp = "DEMO-[0-9]{3,8}") String reference,
            @Schema(example = "PREMIUM") @NotNull CommissionEngine.Kind kind,
            @Schema(example = "100000", description = "Unsigned premium magnitude in USD cents")
            @NotNull @Min(1) @Max(1_000_000_000) Long premiumCents,
            @Schema(example = "1250", description = "Basis points. 1250 represents 12.50 percent")
            @NotNull @Min(0) @Max(10_000) Integer rateBps,
            @Schema(example = "12400", description = "Signed amount actually paid to the broker in cents")
            @NotNull @Min(-1_000_000_000) @Max(1_000_000_000) Long paidCents) {

        CommissionEngine.Entry toEntry() {
            return new CommissionEngine.Entry(reference, kind, premiumCents, rateBps, paidCents);
        }
    }
}
