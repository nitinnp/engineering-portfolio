"""Exercise the REST boundary with deterministic responses. No network access."""

from datetime import datetime, timezone
import sqlite3

from adapter import Request, Response, ROOT, sync_cases, upsert_lead

START = datetime(2026, 1, 1, tzinfo=timezone.utc)
END = datetime(2026, 1, 2, tzinfo=timezone.utc)
NEXT = f"{ROOT}/query/demo-02"


def page(case_id: str, done: bool) -> Response:
    row = {"Id": case_id, "Status": "New", "SystemModstamp": "2026-01-01T09:30:00.000+0000"}
    payload = {"records": [row], "done": done, "totalSize": 2}
    if not done:
        payload["nextRecordsUrl"] = NEXT
    return Response(200, payload)


class SandboxDouble:
    def __init__(self):
        self.leads: dict[str, dict] = {}
        self.calls: list[Request] = []

    def __call__(self, request: Request) -> Response:
        self.calls.append(request)
        if request.method == "PATCH" and request.body:
            exists = request.path in self.leads
            self.leads[request.path] = request.body
            return Response(204) if exists else Response(201, {"success": True})
        if request.method == "GET" and request.path.startswith(f"{ROOT}/query?"):
            return page("DEMO-01", False)
        if request.method == "GET" and request.path == NEXT:
            return page("DEMO-02", True)
        return Response(400)


if __name__ == "__main__":
    send = SandboxDouble()
    for _ in range(2):
        print(upsert_lead(send, "WEB-42", "Sample Co", "Example"))
    print("Lead records", len(send.leads))
    connection = sqlite3.connect(":memory:")
    try:
        print("Cases synchronized", sync_cases(send, connection, START, END))
        print("Next window starts", connection.execute("SELECT stamp FROM cursor").fetchone()[0])
    finally:
        connection.close()
