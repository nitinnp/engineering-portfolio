import com.sun.net.httpserver.*;
import java.io.*;
import java.net.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Runs the same handler with real HTTP headers and byte streams but no listening port. */
final class MemoryExchange extends HttpExchange {
    private final Headers request = new Headers();
    private final Headers response = new Headers();
    private final String method;
    private final URI path;
    private final InputStream body;
    private final ByteArrayOutputStream output = new ByteArrayOutputStream();
    private int status;

    MemoryExchange(String method, String path, String text) {
        this.method = method;
        this.path = URI.create(path);
        if (text != null) request.set("Content-Type", "application/json; charset=utf-8");
        body = new ByteArrayInputStream((text == null ? "" : text).getBytes(UTF_8));
    }

    String text() { return output.toString(UTF_8); }
    public String getRequestMethod() { return method; }
    public URI getRequestURI() { return path; }
    public Headers getRequestHeaders() { return request; }
    public Headers getResponseHeaders() { return response; }
    public InputStream getRequestBody() { return body; }
    public OutputStream getResponseBody() { return output; }
    public void sendResponseHeaders(int code, long size) { status = code; }
    public int getResponseCode() { return status; }
    public void close() {}
    public String getProtocol() { return "HTTP/1.1"; }
    public HttpContext getHttpContext() { return null; }
    public InetSocketAddress getRemoteAddress() { return null; }
    public InetSocketAddress getLocalAddress() { return null; }
    public HttpPrincipal getPrincipal() { return null; }
    public Object getAttribute(String key) { return null; }
    public void setAttribute(String key, Object value) { throw new UnsupportedOperationException(); }
    public void setStreams(InputStream in, OutputStream out) { throw new UnsupportedOperationException(); }
}
