"""Tests for the parsed mail list/detail bridge and the dashboard routes.

Parsers are pinned to the verbatim connector outputs from the contract; the
async functions use a fake core that records the wire names and arguments.
"""
import asyncio
import importlib.util
import json
from pathlib import Path

import pytest

import resend_bridge as rb

EMAIL_ID = "01a28c42-9817-7f2b-a920-ea91702f1041"
MESSAGE_ID = "<010001a28c42990f-83316e63-e2b0-4803-a715-030b19f28230-000000@email.amazonses.com>"

LIST_TEXT = (
    "Found 1 email(s):\n\n"
    "- To: owner@example.net | Subject: \"Hello World\" | Status: opened | "
    f"Sent: 2026-12-19 03:05:04.402000+00 | Message ID: {MESSAGE_ID} | ID: {EMAIL_ID}"
)

DETAIL_TEXT = '''Email Details:
- ID: 01a28c42-9817-7f2b-a920-ea91702f1041
- Message ID: <010001a28c42990f-83316e63-e2b0-4803-a715-030b19f28230-000000@email.amazonses.com>
- From: Resend <onboarding@resend.dev>
- To: owner@example.net
- Subject: Hello World
- Status: opened
- Created: 2026-12-19 03:05:04.402000+00

--- Plain Text Content ---
Congrats on sending your first email!

--- HTML Content ---
<p>Congrats on sending your <strong>first email</strong>!</p><hr /><p style="color:#898989;font-size:12px;">2261 Market Street #5039 - San Francisco, CA 94114</p>
'''

METRICS_TEXT = """Email metrics for 2026-12-13T03:15:00.000Z to 2026-12-19T03:15:00.000Z (daily granularity):

Totals:
- received: 0
- delivered: 1
- complained: 0
- suppressed: 0
- bounced: 0
- bounced_transient: 0
- bounced_permanent: 0
- bounced_undetermined: 0
- opened: 2
- clicked: 0
- unsubscribed: 0
- delivery_delayed: 0
- failed: 0
- sent: 1
- unique_opened: 0
- unique_clicked: 0
- delivery_rate: 100
- open_rate: 0
- click_rate: 0
- bounce_rate: 0
- complaint_rate: 0
- unsubscribe_rate: 0
"""

RECEIVED_DETAIL_TEXT = """Email Details:
- ID: 01a28c42-9817-7f2b-a920-ea91702f1041
- Message ID: <010001a28c42990f-83316e63-e2b0-4803-a715-030b19f28230-000000@email.amazonses.com>
- From: owner@example.net
- To: onboarding@resend.dev
- Subject: Hello World
- Status: delivered
- Created: 2026-12-19 03:05:04.402000+00

--- Headers ---
Received: from mail.example.net by mx.resend.dev

--- Plain Text Content ---
Hello back!

--- HTML Content ---
<p>Hello back!</p>
"""


# --- fakes --------------------------------------------------------------------


class FakeCore:
    """Returns queued payloads in dispatch order; an ERR: entry is a tool error."""

    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls = []

    def dispatch(self, name, args, tool_call_id):
        assert isinstance(tool_call_id, str) and tool_call_id
        self.calls.append((name, args))
        item = self.responses.pop(0) if len(self.responses) > 1 else self.responses[0]
        if isinstance(item, BaseException):
            raise item
        if isinstance(item, str) and item.startswith("ERR:"):
            return json.dumps({"response": {"successful": False, "error": item[4:].strip()}})
        # real connector shape (live probe): response.data = {"data": "<formatted text>"}
        return json.dumps({"response": {"successful": True, "data": {"data": item} if isinstance(item, str) else item}})


def wire(*responses):
    return FakeCore(*responses)


def wire_text(text):
    # FakeCore already wraps a str as the real connector does: response.data = {"data": text}
    return wire(text)


def row(to="owner@example.net", subject="Hello World", status="opened",
        created="2026-12-19 03:05:04.402000+00", message_id=MESSAGE_ID, email_id=EMAIL_ID):
    return {"to": to, "subject": subject, "status": status, "created": created,
            "message_id": message_id, "id": email_id}


def render_list(rows, header="Found 2 email(s):"):
    """Render rows in the connector's display order/keys."""
    display = {"created": "Sent", "message_id": "Message ID", "id": "ID"}
    lines = [header, ""]
    for item in rows:
        parts = []
        for key, value in item.items():
            parts.append(f"{display.get(key, key.capitalize())}: {value}")
        lines.append("- " + " | ".join(parts))
    return "\n".join(lines)


# --- parse_list ---------------------------------------------------------------


def test_parse_list_parses_verbatim_line():
    items = rb.parse_list(LIST_TEXT)
    assert items == [{
        "to": "owner@example.net",
        "subject": "Hello World",  # surrounding quotes stripped
        "status": "opened",
        "created_at": "2026-12-19 03:05:04.402000+00",
        "message_id": MESSAGE_ID,  # angle brackets kept
        "id": EMAIL_ID,
    }]


def test_parse_list_empty_results():
    assert rb.parse_list("No emails found.") == []
    assert rb.parse_list("No received emails found.") == []
    assert rb.parse_list("No attachments found for this email.") == []
    assert rb.parse_list("") == []
    assert rb.parse_list(None) == []


def test_parse_list_skips_lines_without_id():
    text = (
        "Found 2 email(s):\n\n"
        "- To: a@b.c | Subject: no id | Status: sent | Sent: 2026-12-01 00:00:00+00\n"
        f"- To: d@e.f | Subject: \"Second\" | Status: delivered | Created: 2026-12-02 00:00:00+00 | ID: {EMAIL_ID}\n"
    )
    items = rb.parse_list(text)
    assert len(items) == 1
    assert items[0]["subject"] == "Second"
    assert items[0]["id"] == EMAIL_ID


def test_parse_list_keeps_unknown_keys_snake_cased():
    text = f"- To: a@b.c | Reply-To: x@y.z | ID: {EMAIL_ID}\n"
    assert rb.parse_list(text) == [{"to": "a@b.c", "reply_to": "x@y.z", "id": EMAIL_ID}]


# --- parse_detail -------------------------------------------------------------


def test_parse_detail_fields_sections_text_html_raw():
    detail = rb.parse_detail(DETAIL_TEXT)
    assert detail["fields"] == {
        "id": EMAIL_ID,
        "message_id": MESSAGE_ID,
        "from": "Resend <onboarding@resend.dev>",
        "to": "owner@example.net",
        "subject": "Hello World",
        "status": "opened",
        "created": "2026-12-19 03:05:04.402000+00",
    }
    assert detail["sections"]["plain_text_content"] == "Congrats on sending your first email!"
    assert detail["sections"]["html_content"] == (
        '<p>Congrats on sending your <strong>first email</strong>!</p>'
        '<hr /><p style="color:#898989;font-size:12px;">'
        "2261 Market Street #5039 - San Francisco, CA 94114</p>"
    )
    assert detail["text"] == detail["sections"]["plain_text_content"]
    assert detail["html"] == detail["sections"]["html_content"]
    assert detail["raw"] == DETAIL_TEXT


def test_parse_detail_keeps_inner_colons_and_unknown_sections():
    detail = rb.parse_detail(RECEIVED_DETAIL_TEXT)
    assert detail["fields"]["message_id"] == MESSAGE_ID
    assert detail["sections"]["headers"] == "Received: from mail.example.net by mx.resend.dev"
    assert detail["text"] == "Hello back!"


def test_parse_detail_empty():
    detail = rb.parse_detail("")
    assert detail == {"fields": {}, "sections": {}, "text": "", "html": "", "raw": ""}


# --- parse_kv -----------------------------------------------------------------


def test_parse_kv_metrics_numbers():
    metrics = rb.parse_kv(METRICS_TEXT)
    assert metrics["received"] == 0
    assert metrics["delivered"] == 1
    assert metrics["opened"] == 2
    assert metrics["sent"] == 1
    assert metrics["delivery_rate"] == 100
    assert all(isinstance(metrics[k], int) for k in ("received", "delivered", "opened", "delivery_rate"))
    assert isinstance(metrics["open_rate"], int)


def test_parse_kv_keeps_non_numeric_as_string():
    metrics = rb.parse_kv("Totals:\n- label: 1.5x\n- rate: 0.5\n")
    assert metrics["label"] == "1.5x"
    assert metrics["rate"] == 0.5
    assert isinstance(metrics["rate"], float)


# --- list_emails --------------------------------------------------------------


def test_list_emails_asks_limit_plus_one_and_reports_page():
    core = wire(
        render_list([row(), row(email_id="01a28c42-0000-0000-0000-000000000002"),
                     row(email_id="01a28c42-0000-0000-0000-000000000003")]),
        None,
    )
    out = asyncio.run(rb.list_emails("sent", limit=2, core=core))
    assert core.calls == [("connectors__resend_mcp__LIST_EMAILS", {"limit": 3})]
    assert out["ok"] is True
    assert [item["id"] for item in out["items"]] == [
        EMAIL_ID, "01a28c42-0000-0000-0000-000000000002",
    ]
    assert out["has_more"] is True
    assert out["next_after"] == "01a28c42-0000-0000-0000-000000000002"
    assert out["prev_before"] == EMAIL_ID


def test_list_emails_has_more_false_when_page_is_exact():
    core = wire(render_list([row(), row(email_id="01a28c42-0000-0000-0000-000000000002")]), None)
    out = asyncio.run(rb.list_emails("sent", limit=2, core=core))
    assert out["has_more"] is False
    assert out["next_after"] == "01a28c42-0000-0000-0000-000000000002"
    assert out["prev_before"] == EMAIL_ID


def test_list_emails_empty_page():
    core = wire_text("No emails found.")
    out = asyncio.run(rb.list_emails("sent", limit=5, core=core))
    assert out == {"ok": True, "items": [], "has_more": False,
                   "next_after": None, "prev_before": None, "warnings": []}
    assert core.calls == [("connectors__resend_mcp__LIST_EMAILS", {"limit": 6})]


def test_list_emails_received_uses_received_tool():
    core = wire_text("No received emails found.")
    out = asyncio.run(rb.list_emails("received", limit=1, after="a1", before="b1", core=core))
    assert core.calls == [("connectors__resend_mcp__LIST_RECEIVED_EMAILS",
                          {"limit": 2, "after": "a1", "before": "b1"})]
    assert out["items"] == [] and out["ok"] is True


def test_list_emails_clamps_limit():
    core = wire(render_list([row() for _ in range(3)]), None)
    out = asyncio.run(rb.list_emails("sent", limit=0, core=core))
    assert core.calls[0][1]["limit"] == 2
    assert len(out["items"]) == 1
    assert out["has_more"] is True

    core = wire(render_list([row() for _ in range(3)]), None)
    asyncio.run(rb.list_emails("sent", limit=500, core=core))
    assert core.calls[0][1]["limit"] == 100  # connector max is 100


def test_list_emails_bad_kind_and_tool_error():
    core = wire()
    out = asyncio.run(rb.list_emails("archive", core=core))
    assert out["error_code"] == "bad_kind"
    assert core.calls == []

    core = wire("ERR: ACCOUNT_NOT_CONNECTED")
    out = asyncio.run(rb.list_emails("sent", core=core))
    assert out == {"ok": False, "error_code": "tool_error", "error": "ACCOUNT_NOT_CONNECTED"}


# --- get_email ----------------------------------------------------------------


def test_get_email_sent_parses_detail_attachments_and_metrics():
    core = wire(DETAIL_TEXT, "No attachments found for this email.", METRICS_TEXT)
    out = asyncio.run(rb.get_email("sent", EMAIL_ID, core=core))
    assert out["ok"] is True
    assert out["warnings"] == []
    assert out["email"]["fields"]["id"] == EMAIL_ID
    assert out["email"]["fields"]["status"] == "opened"
    assert out["email"]["text"] == "Congrats on sending your first email!"
    assert out["email"]["html"].startswith("<p>Congrats")
    assert out["email"]["raw"] == DETAIL_TEXT
    assert out["attachments"] == []
    assert out["metrics"]["opened"] == 2
    assert out["metrics"]["delivery_rate"] == 100
    assert core.calls == [
        ("connectors__resend_mcp__GET_EMAIL", {"id": EMAIL_ID}),
        ("connectors__resend_mcp__LIST_SENT_EMAIL_ATTACHMENTS", {"emailId": EMAIL_ID}),
        ("connectors__resend_mcp__GET_EMAIL_METRICS", {"emailId": [EMAIL_ID]}),
    ]


def test_get_email_received_uses_received_tools_and_no_metrics():
    core = wire(RECEIVED_DETAIL_TEXT, "No attachments found for this email.")
    out = asyncio.run(rb.get_email("received", EMAIL_ID, core=core))
    assert out["ok"] is True
    assert out["metrics"] is None
    assert out["email"]["fields"]["from"] == "owner@example.net"
    assert out["email"]["sections"]["headers"].startswith("Received: from mail.example.net")
    assert [call[0] for call in core.calls] == [
        "connectors__resend_mcp__GET_RECEIVED_EMAIL",
        "connectors__resend_mcp__LIST_RECEIVED_EMAIL_ATTACHMENTS",
    ]


def test_get_email_attachments_and_metrics_failures_become_warnings():
    core = wire(DETAIL_TEXT, "ERR: attachments unavailable", "ERR: metrics unavailable")
    out = asyncio.run(rb.get_email("sent", EMAIL_ID, core=core))
    assert out["ok"] is True
    assert out["email"]["fields"]["id"] == EMAIL_ID
    assert out["attachments"] == []
    assert out["metrics"] is None
    assert len(out["warnings"]) == 2
    assert all("unavailable" in warning for warning in out["warnings"])


def test_get_email_parses_attachment_rows():
    core = wire(
        DETAIL_TEXT,
        f"- Filename: invoice.pdf | Size: 1200 | Type: application/pdf | ID: att-1\n"
        f"- Filename: notes.txt | Size: 12 | Type: text/plain | ID: att-2\n",
        METRICS_TEXT,
    )
    out = asyncio.run(rb.get_email("sent", EMAIL_ID, core=core))
    assert [item["id"] for item in out["attachments"]] == ["att-1", "att-2"]
    assert out["attachments"][0]["filename"] == "invoice.pdf"
    assert out["attachments"][0]["size"] == "1200"


def test_get_email_bad_id_and_bad_kind():
    for bad_id in ["", "bad id!", "a" * 101, "id:with:colons"]:
        core = wire()
        out = asyncio.run(rb.get_email("sent", bad_id, core=core))
        assert out["error_code"] == "bad_id", bad_id
        assert core.calls == []

    core = wire()
    out = asyncio.run(rb.get_email("archive", EMAIL_ID, core=core))
    assert out["error_code"] == "bad_kind"
    assert core.calls == []


def test_get_email_detail_error_is_tool_error():
    core = wire("ERR: ACCOUNT_NOT_CONNECTED")
    out = asyncio.run(rb.get_email("sent", EMAIL_ID, core=core))
    assert out == {"ok": False, "error_code": "tool_error", "error": "ACCOUNT_NOT_CONNECTED"}


# --- routes -------------------------------------------------------------------


def _api():
    spec = importlib.util.spec_from_file_location(
        "rm_api_mail", Path(rb.__file__).parent / "dashboard" / "plugin_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_router_email_routes_pass_query_args_to_the_bridge(monkeypatch):
    api = _api()
    bridge = api._bridge()
    seen = {}

    async def fake_list(kind, limit=25, after=None, before=None, core=None):
        seen["list"] = (kind, limit, after, before)
        return {"ok": True, "items": [], "has_more": False,
                "next_after": None, "prev_before": None}

    async def fake_get(kind, email_id, core=None):
        seen["get"] = (kind, email_id)
        return {"ok": True, "email": {"fields": {}, "sections": {}, "text": "",
                                     "html": "", "raw": ""},
                "attachments": [], "metrics": None, "warnings": []}

    monkeypatch.setattr(bridge, "list_emails", fake_list)
    monkeypatch.setattr(bridge, "get_email", fake_get)

    assert asyncio.run(api.get_emails("received", 7, after="a1", before="b1"))["ok"] is True
    assert seen["list"] == ("received", 7, "a1", "b1")
    assert asyncio.run(api.get_email_route(EMAIL_ID, "sent"))["ok"] is True
    assert seen["get"] == ("sent", EMAIL_ID)

# --- audit follow-ups: no silent empty success, quote-aware split, unparsed rows reported ---

def test_list_emails_non_text_payload_is_an_error_not_an_empty_list():
    core = wire({"emails": [{"id": "x"}]})  # structured data the connector never sent before
    out = asyncio.run(rb.list_emails("sent", core=core))
    assert out == {"ok": False, "error_code": "unexpected_shape", "error": rb.UNEXPECTED}


def test_get_email_non_text_detail_is_an_error():
    core = wire({"email": {"id": EMAIL_ID}})
    out = asyncio.run(rb.get_email("sent", EMAIL_ID, core=core))
    assert out["error_code"] == "unexpected_shape"


def test_parse_list_keeps_a_pipe_inside_a_quoted_subject():
    line = f'- To: a@b.c | Subject: "Q4 | results" | Status: sent | ID: {EMAIL_ID}'
    item = rb.parse_list(line)[0]
    assert item["subject"] == "Q4 | results"
    assert item["status"] == "sent" and item["id"] == EMAIL_ID


def test_list_emails_reports_unreadable_rows_and_counts_them_for_has_more():
    text = "Found 2 email(s):\n\n- To: a@b.c | Subject: \"ok\" | ID: " + EMAIL_ID + "\n- garbage row without id"
    out = asyncio.run(rb.list_emails("sent", limit=1, core=wire(text)))
    assert [i["id"] for i in out["items"]] == [EMAIL_ID]
    assert out["has_more"] is True
    assert out["warnings"] == ["1 row(s) could not be read from the connector response."]


# --- filters support: scheduled + attachments parsed, 100-row requests, '(more available)' header ---

def test_parse_list_splits_inline_schedule_from_sent_time():
    line = f'- To: a@b.c | Subject: "S" | Status: scheduled | Sent: 2026-12-19 03:05:04+00 (Scheduled: 2026-12-20 09:00:00+00) | Message ID: <m> | ID: {EMAIL_ID}'
    item = rb.parse_list(line)[0]
    assert item["created_at"] == "2026-12-19 03:05:04+00"
    assert item["scheduled_at"] == "2026-12-20 09:00:00+00"


def test_parse_list_received_row_with_attachment_count():
    line = f'- From: x@y.z | To: me@b.c | Subject: "R" | Message ID: <m> | Received: 2026-12-19 03:05:04+00 | Attachments: 2 | ID: {EMAIL_ID}'
    item = rb.parse_list(line)[0]
    assert item["from"] == "x@y.z" and item["attachments"] == 2 and item["created_at"] == "2026-12-19 03:05:04+00"


def test_list_emails_100_uses_the_more_available_header():
    rows = "\n".join(f'- To: a@b.c | Subject: "s{i}" | ID: id-{i:03d}' for i in range(100))
    core = wire(f"Found 100 email(s) (more available):\n\n{rows}")
    out = asyncio.run(rb.list_emails("sent", limit=100, core=core))
    assert core.calls[0][1]["limit"] == 100
    assert len(out["items"]) == 100 and out["has_more"] is True


def test_list_emails_100_without_header_has_no_more():
    rows = "\n".join(f'- To: a@b.c | Subject: "s{i}" | ID: id-{i:03d}' for i in range(100))
    out = asyncio.run(rb.list_emails("sent", limit=100, core=wire(f"Found 100 email(s):\n\n{rows}")))
    assert len(out["items"]) == 100 and out["has_more"] is False
