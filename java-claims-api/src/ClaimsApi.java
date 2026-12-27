import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.time.Clock;
import java.util.Map;
import static java.nio.charset.StandardCharsets.UTF_8;

public final class ClaimsApi {
    private final Claims claims;
    ClaimsApi(Clock clock) { claims = new Claims(clock); }

    static HttpServer start(int port, Clock clock) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        server.createContext("/", new ClaimsApi(clock)::handle);
        server.start();
        return server;
    }

    public static void main(String[] args) throws IOException {
        int port = args.length == 0 ? 8080 : Integer.parseInt(args[0]);
        HttpServer server = start(port, Clock.systemUTC());
        Runtime.getRuntime().addShutdownHook(new Thread(() -> server.stop(0)));
        System.out.println("Claims demo listening at http://127.0.0.1:" + server.getAddress().getPort());
    }

    void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            try {
                route(exchange);
            } catch (Claims.Problem problem) {
                send(exchange, problem.status, Map.of("error", problem.getMessage()));
            } catch (RuntimeException unexpected) {
                send(exchange, 500, Map.of("error", "Internal server error"));
            }
        }
    }

    private void route(HttpExchange exchange) throws IOException {
        String path = exchange.getRequestURI().getRawPath();
        String method = exchange.getRequestMethod();
        if (path.equals("/health")) {
            if (!method.equals("GET")) rejectMethod(exchange, "GET");
            send(exchange, 200, Map.of("status", "ok"));
        } else if (path.equals("/claims")) {
            if (!method.equals("POST")) rejectMethod(exchange, "POST");
            Claims.Receipt receipt = claims.submit(body(exchange));
            String reference = receipt.claim().intake().reference();
            exchange.getResponseHeaders().set("Location", "/claims/" + reference);
            send(exchange, receipt.created() ? 201 : 200, fields(receipt.claim()));
        } else if (path.matches("/claims/DEMO-[0-9]{6}")) {
            String reference = path.substring("/claims/".length());
            switch (method) {
                case "GET" -> send(exchange, 200, fields(claims.find(reference)));
                case "PATCH" -> send(exchange, 200, fields(claims.update(reference, body(exchange))));
                default -> rejectMethod(exchange, "GET, PATCH");
            }
        } else {
            throw new Claims.Problem(404, "Route not found");
        }
    }

    private static void rejectMethod(HttpExchange exchange, String allowed) {
        exchange.getResponseHeaders().set("Allow", allowed);
        throw new Claims.Problem(405, "Method not allowed");
    }

    private static Map<String, Object> body(HttpExchange exchange) throws IOException {
        String type = exchange.getRequestHeaders().getFirst("Content-Type");
        if (type == null || !type.split(";", 2)[0].trim().equalsIgnoreCase("application/json")) {
            throw new Claims.Problem(415, "Use application/json");
        }
        byte[] data = exchange.getRequestBody().readNBytes(4097);
        if (data.length > 4096) throw new Claims.Problem(413, "Body exceeds 4096 bytes");
        try {
            return Json.parse(UTF_8.newDecoder().decode(ByteBuffer.wrap(data)).toString());
        } catch (CharacterCodingException ex) {
            throw new Claims.Problem(400, "Expected UTF-8");
        }
    }

    private static Map<String, Object> fields(Claims.Claim claim) {
        Claims.Intake intake = claim.intake();
        return Map.of("reference", intake.reference(), "category", intake.category(),
                "lossDate", intake.lossDate(), "amountCents", intake.amountCents(),
                "status", claim.status(), "revision", claim.revision());
    }

    private static void send(HttpExchange exchange, int status, Map<String, Object> fields)
            throws IOException {
        byte[] data = Json.encode(fields).getBytes(UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, data.length);
        exchange.getResponseBody().write(data);
    }
}
