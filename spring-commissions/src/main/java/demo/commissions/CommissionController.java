package demo.commissions;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/commissions")
public class CommissionController {
    private final CommissionEngine engine;

    public CommissionController(CommissionEngine engine) {
        this.engine = engine;
    }

    @PostMapping(value = "/reconcile", consumes = "application/json")
    @Operation(summary = "Reconcile one broker statement",
            description = "Variance equals paid minus expected in USD cents. Returns count as negative commissions. "
                    + "Any discrepancy requires review, even on a balanced statement. Proposed adjustments "
                    + "reverse the line variance. The API never transfers funds.")
    @ApiResponse(responseCode = "200", description = "Statement reviewed", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Malformed or invalid statement",
            content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "422", description = "Repeated statement reference",
            content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
    public CommissionEngine.Report reconcile(@Valid @RequestBody StatementRequest request) {
        return engine.reconcile(request.lines().stream().map(StatementRequest.Line::toEntry).toList());
    }
}
