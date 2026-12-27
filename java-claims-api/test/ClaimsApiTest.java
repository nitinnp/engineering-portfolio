import com.sun.net.httpserver.HttpServer;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import static java.net.http.HttpRequest.BodyPublishers.*;

public final class ClaimsApiTest {
    private final HttpClient client;
    private final ClaimsApi handler;
    private final String base;
    private int requests;

    private ClaimsApiTest(HttpServer server, Clock clock) {
        handler = new ClaimsApi(clock);
        client = server == null ? null : HttpClient.newHttpClient();
        base = server == null ? null : "http://127.0.0.1:" + server.getAddress().getPort();
    }

    public static void main(String[] args) throws Exception {
        Clock clock = Clock.fixed(Instant.parse("2026-01-01T00:00:00Z"), ZoneOffset.UTC);
        boolean live = args.length > 0 && args[0].equals("test-http");
        HttpServer server = live ? ClaimsApi.start(0, clock) : null;
        try {
            ClaimsApiTest test = new ClaimsApiTest(server, clock);
            test.run();
            System.out.println("PASS: " + test.requests + (live ? " loopback requests" : " in-memory requests") + " and JSON checks");
        } finally {
            if (server != null) server.stop(0);
        }
    }

    private void run() throws Exception {
        String path = "/claims/DEMO-000001";
        String intake = """
                {"reference":"DEMO-000001", "category":"AUTO",
                 "lossDate":"2025-03-05", "amountCents":12450}
                """;
        String review = "{\"status\":\"IN_REVIEW\"}";
        String close = "{\"status\":\"CLOSED\"}";
        expect("GET", "/health", null, 200, "ok");
        expect("GET", path, null, 404, null);
        expect("POST", "/claims", intake, 201, "RECEIVED");
        expect("GET", path, null, 200, "RECEIVED");
        expect("POST", "/claims", intake.replace("12450", "12451"), 409, null);
        expect("PATCH", path, close, 409, null);
        expect("PATCH", path, review, 200, "IN_REVIEW");
        expect("PATCH", path, review, 200, "IN_REVIEW");
        expect("POST", "/claims", intake, 200, "IN_REVIEW");
        expect("PATCH", path, close, 200, "CLOSED");
        expect("PATCH", path, review, 409, null);
        expect("GET", path, null, 200, "CLOSED");
        expect("DELETE", path, null, 405, null);
        expect("PATCH", path, "{\"status\":\"INVALID\"}", 422, null);
        expect("POST", "/claims", intake.replace("12450", "0"), 422, null);
        expect("POST", "/claims", intake.replace("12450", "\"100\""), 422, null);
        expect("POST", "/claims", intake.replace("2025-03-05", "2025-02-29"), 422, null);
        expect("POST", "/claims", intake.replace("2025-03-05", "2026-01-02"), 422, null);
        expect("POST", "/claims", intake.replace("AUTO", "OTHER"), 422, null);
        expect("POST", "/claims", intake.replace("DEMO-", "OTHER-"), 422, null);
        expect("POST", "/claims", intake.replace("}", ",\"extra\":1}"), 422, null);
        expect("POST", "/claims", "{}", 422, null);
        expect("POST", "/claims", null, 415, null);
        expect("POST", "/claims", " ".repeat(4097), 413, null);
        for (String invalid : new String[]{"{", "{\"a\":1,\"a\":2}", "{}{}", "{\"a\":01}", "[]", "{\"a\":1,}"}) {
            expect("POST", "/claims", invalid, 400, null);
        }
        conditionalTransitions(intake);
        Map<String, Object> escaped = Map.of("key", "one\n\"two\"\\three", "amount", 10L);
        check(Json.parse(Json.encode(escaped)).equals(escaped), "JSON round trip");
    }

    private void conditionalTransitions(String intake) throws Exception {
        String second = intake.replace("000001", "000002");
        String path = "/claims/DEMO-000002";
        String review = "{\"status\":\"IN_REVIEW\",\"expectedRevision\":1}";
        String close = "{\"status\":\"CLOSED\",\"expectedRevision\":2}";
        revision(expect("POST", "/claims", second, 201, "RECEIVED"), 1);
        expect("PATCH", path, review.replace(":1", ":0"), 422, null);
        expect("PATCH", path, review.replace(":1", ":\"1\""), 422, null);
        expect("PATCH", path, "{\"expectedRevision\":1}", 422, null);
        revision(expect("PATCH", path, review, 200, "IN_REVIEW"), 2);
        expect("PATCH", path, close.replace(":2", ":1"), 409, null);
        revision(expect("GET", path, null, 200, "IN_REVIEW"), 2);
        revision(expect("PATCH", path, review.replace(":1", ":2"), 200, "IN_REVIEW"), 2);
        revision(expect("PATCH", path, close, 200, "CLOSED"), 3);
        expect("PATCH", path, close, 409, null);
        revision(expect("POST", "/claims", second, 200, "CLOSED"), 3);
    }

    private static void revision(Map<String, Object> data, long expected) {
        check(Long.valueOf(expected).equals(data.get("revision")), "Revision " + data);
    }

    record Reply(int statusCode, String body, HttpHeaders headers) {}

    private Reply send(String method, String path, String body) throws Exception {
        if (client == null) {
            MemoryExchange exchange = new MemoryExchange(method, path, body);
            handler.handle(exchange);
            HttpHeaders headers = HttpHeaders.of(exchange.getResponseHeaders(), (name, value) -> true);
            return new Reply(exchange.getResponseCode(), exchange.text(), headers);
        }
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(5));
        if (body != null) request.header("Content-Type", "application/json; charset=utf-8");
        request.method(method, body == null ? noBody() : ofString(body));
        HttpResponse<String> response = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        return new Reply(response.statusCode(), response.body(), response.headers());
    }

    private Map<String, Object> expect(String method, String path, String body, int code, String status) throws Exception {
        Reply response = send(method, path, body);
        requests++;
        check(response.statusCode() == code, method + " " + path + " expected " + code + " got " + response);
        check(response.headers().firstValue("Content-Type").orElse("").startsWith("application/json"), "Content-Type");
        Map<String, Object> data = Json.parse(response.body());
        if (status != null) check(status.equals(data.get("status")), response.body());
        if (code >= 400) check(data.containsKey("error"), response.body());
        if (code == 201) {
            check(response.headers().firstValue("Location").orElse("").equals("/claims/" + Json.parse(body).get("reference")), "Location");
            check(Long.valueOf(12450).equals(data.get("amountCents")), "Amount");
        }
        if (code == 405) check(response.headers().firstValue("Allow").orElse("").equals("GET, PATCH"), "Allow");
        return data;
    }

    private static void check(boolean condition, String detail) {
        if (!condition) throw new AssertionError(detail);
    }
}
