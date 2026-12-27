package demo.commissions;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
class CommissionApiTest {
    private static final String ENDPOINT = "/api/v1/commissions/reconcile";
    private static final String LINE = """
            {"reference":"DEMO-101","kind":"PREMIUM","premiumCents":100000,"rateBps":1250,"paidCents":12400}
            """;
    @Autowired private MockMvc mvc;

    private ResultActions submit(String lines) throws Exception {
        return mvc.perform(post(ENDPOINT).contentType(MediaType.APPLICATION_JSON)
                .content("{\"lines\":[" + lines + "]}"));
    }

    @Test
    void balancedStatementReturnsBothProposedAdjustments() throws Exception {
        String reversal = """
                {"reference":"DEMO-102","kind":"RETURN_PREMIUM","premiumCents":20000,"rateBps":1250,"paidCents":-2400}
                """;
        submit(LINE + "," + reversal).andExpect(status().isOk())
                .andExpect(jsonPath("$.decision").value("REVIEW"))
                .andExpect(jsonPath("$.varianceCents").value(0))
                .andExpect(jsonPath("$.absoluteVarianceCents").value(200))
                .andExpect(jsonPath("$.lines[0].action").value("REVIEW_TOP_UP"))
                .andExpect(jsonPath("$.lines[0].adjustmentCents").value(100))
                .andExpect(jsonPath("$.lines[1].action").value("REVIEW_RECOVERY"))
                .andExpect(jsonPath("$.lines[1].adjustmentCents").value(-100));
    }

    @Test
    void recheckingCorrectedStatementReturnsClear() throws Exception {
        submit(LINE.replace("12400", "12500")).andExpect(status().isOk())
                .andExpect(jsonPath("$.decision").value("CLEAR"))
                .andExpect(jsonPath("$.absoluteVarianceCents").value(0))
                .andExpect(jsonPath("$.lines[0].action").value("NONE"))
                .andExpect(jsonPath("$.lines[0].adjustmentCents").value(0));
    }

    @Test
    void reportsUnderpaymentInIntegerCents() throws Exception {
        submit(LINE).andExpect(status().isOk())
                .andExpect(jsonPath("$.expectedCents").value(12500))
                .andExpect(jsonPath("$.varianceCents").value(-100))
                .andExpect(jsonPath("$.exceptionCount").value(1))
                .andExpect(jsonPath("$.lines[0].status").value("UNDERPAID"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "null", "{}", "{\"kind\":\"UNKNOWN\"}", "{\"unknown\":5}"})
    void malformedOrIncompleteLinesReturnProblemDetails(String lines) throws Exception {
        submit(lines).andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    void invalidRatePointsToNestedField() throws Exception {
        submit(LINE.replace("1250", "10001")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fields[0]").value("lines[0].rateBps"));
    }

    @Test
    void noSilentTruncationOfFractionalCents() throws Exception {
        submit(LINE.replace("12400", "12400.5")).andExpect(status().isBadRequest());
    }

    @Test
    void rejectsDuplicatePostingWithoutReturningPartialResults() throws Exception {
        submit(LINE + "," + LINE).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.status").value(422))
                .andExpect(jsonPath("$.lines").doesNotExist());
    }

    @Test
    void generatedOpenApiDescribesTheOperation() throws Exception {
        mvc.perform(get("/v3/api-docs")).andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['" + ENDPOINT + "'].post.requestBody").exists())
                .andExpect(jsonPath("$.paths['" + ENDPOINT + "'].post.responses['422']").exists());
    }
}
