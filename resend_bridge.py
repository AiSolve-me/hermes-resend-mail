"""Bridge between the resend-mail Desktop pane and the official Resend MCP.

Public plugin API only: the server entry and the plugin's mcp_allowlist are read
with hermes_cli.config, the connected tools with ctx.inventory(), and every call
goes through ctx.call_mcp; input schemas ship in docs/tool-schemas.json. This module never configures, starts or authenticates
a server; the operator adds mcp_servers.resend and grants it to the plugin.
"""
from __future__ import annotations

import asyncio
import json
import re
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any

BACKEND_MCP = "resend"  # mcp_servers key of the official Resend MCP
PLUGIN_ID = "resend-mail"
MCP_PREFIX = f"mcp__{BACKEND_MCP}__"
_MCP_SKIP = {"get-more-tools"}  # canonical (hyphen) form, compared after _mcp_tool_name
INVENTORY_PATH = Path(__file__).resolve().parent / "docs" / "tool-inventory.txt"
SCHEMAS_PATH = INVENTORY_PATH.with_name("tool-schemas.json")  # input schemas of the inventory tools
CALL_TIMEOUT = 60.0
NAME_RE = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*\Z")
READ_ONLY = re.compile(r"^(list|get|search)-")
DESTRUCTIVE = re.compile(r"^(remove|cancel|revoke|rotate|batch-remove|stop)-")
GRANT_HINT = f"plugins.entries.{PLUGIN_ID}.mcp_allowlist: [{BACKEND_MCP}]"

_ctx = None  # the PluginContext Hermes passes to register(); set by __init__.register


def set_context(ctx) -> None:
    global _ctx
    _ctx = ctx


def _core() -> SimpleNamespace:
    """The only seam into Hermes, all public plugin API; tests pass a fake instead.

    config: hermes_cli.config.load_config; tools: ctx.inventory() (registered tool
    names and descriptions, also under plugins.isolation: host); calls: ctx.call_mcp
    (operator allowlist, timeout, Hermes' native MCP client).
    """
    from hermes_cli.config import load_config

    ctx = _ctx
    return SimpleNamespace(
        config=lambda: load_config() or {},
        tools=lambda: [] if ctx is None else [(t.name, t.description or "") for t in ctx.inventory().tools],
        call_mcp=None if ctx is None else ctx.call_mcp,
    )


def _schemas() -> dict:
    try:
        return json.loads(SCHEMAS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _server_cfg(cfg: dict) -> Any:
    servers = cfg.get("mcp_servers") or (cfg.get("mcp") or {}).get("servers") or {}
    return servers.get(BACKEND_MCP) if isinstance(servers, dict) else None


def _allowed(cfg: dict) -> bool:
    entry = ((cfg.get("plugins") or {}).get("entries") or {}).get(PLUGIN_ID) or {}
    allow = entry.get("mcp_allowlist") if isinstance(entry, dict) else None
    return isinstance(allow, list) and BACKEND_MCP in [str(x) for x in allow]


def _fail(code: str, message: str) -> dict:
    return {"ok": False, "error_code": code, "error": message}


# --- parsing ------------------------------------------------------------------

_SECTION_RE = re.compile(r"^\s*---\s*(?P<name>.*?)\s*---\s*$")
_TIME_KEYS = {"sent", "created", "received"}
_SCHEDULED_RE = re.compile(r"\s*\(Scheduled:\s*([^)]*)\)\s*$")
# list header from resend-mcp: "Found 25 email(s) (more available):"
_MORE_RE = re.compile(r"^Found \d+ .*\(more available\)", re.MULTILINE)
# the remote server appends a trailing {"conversation_id": ...} block to every text result
_CONVERSATION_TAIL = re.compile(r"\n?\{\"conversation_id\":\s*\"[^\"]*\"\}\s*\Z")


def _snake(key: str) -> str:
    """'Message ID' -> 'message_id', 'Subject' -> 'subject'."""
    return re.sub(r"[^a-z0-9]+", "_", key.strip().lower()).strip("_")


def _strip_quotes(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def _number(value: str) -> Any:
    """int/float when the text is numeric, else the stripped string."""
    try:
        return int(value)
    except ValueError:
        pass
    try:
        return float(value)
    except ValueError:
        return value


def parse_list(text: str | None) -> list[dict[str, Any]]:
    """Parse the Resend MCP's human list into rows of snake_case key/value pairs.

    Each '- Key: value | Key: value' line is split on ' | ' and keyed by snake_case;
    lines without an ID (or the 'No ... found.' empty result) are dropped.
    """
    items, _ = parse_list_counted(text)
    return items


# split on " | " only outside double quotes, so a subject containing " | " stays whole
_FIELD_SPLIT = re.compile(r' \| (?=(?:[^"]*"[^"]*")*[^"]*$)')


def parse_list_counted(text: str | None) -> tuple[list[dict[str, Any]], int]:
    """parse_list plus the number of '- ' rows that could not be parsed (no ID)."""
    if not text or not text.strip():
        return [], 0
    stripped = text.strip()
    if stripped.lower().startswith("no ") and stripped.endswith("."):
        return [], 0
    items: list[dict[str, Any]] = []
    skipped = 0
    for line in text.splitlines():
        if not line.startswith("- "):
            continue
        fields: dict[str, Any] = {}
        for part in _FIELD_SPLIT.split(line[2:]):
            key, sep, value = part.partition(":")
            if not sep:
                continue
            key = _snake(key)
            if key in _TIME_KEYS:
                key = "created_at"
                # sent rows carry a schedule inline: "Sent: <ts> (Scheduled: <ts>)"
                sched = _SCHEDULED_RE.search(value)
                if sched:
                    fields["scheduled_at"] = sched.group(1).strip()
                    value = value[:sched.start()]
            if key == "attachments":
                fields[key] = int(value) if value.strip().isdigit() else value.strip()
                continue
            fields[key] = _strip_quotes(value) if key == "subject" else value.strip()
        if "id" not in fields:
            skipped += 1
            continue
        items.append(fields)
    return items, skipped


def parse_detail(text: str | None) -> dict[str, Any]:
    """Split 'Email Details' into fields, '--- X ---' sections, text/html and the raw text.

    Field values keep inner colons ('Message ID: <a:b>'); sections keep their body.
    """
    raw = "" if text is None else str(text)
    fields: dict[str, Any] = {}
    sections: dict[str, list[str]] = {}
    current: str | None = None
    for line in raw.splitlines():
        match = _SECTION_RE.match(line)
        if match:
            current = _snake(match.group("name"))
            sections.setdefault(current, [])
            continue
        if current is None:
            if line.startswith("- "):
                key, sep, value = line[2:].partition(":")
                if sep:
                    fields[_snake(key)] = value.strip()
        else:
            sections[current].append(line)
    bodies = {name: "\n".join(lines).strip() for name, lines in sections.items()}
    return {
        "fields": fields,
        "sections": bodies,
        "text": bodies.get("plain_text_content", ""),
        "html": bodies.get("html_content", ""),
        "raw": raw,
    }


def parse_kv(text: str | None) -> dict[str, Any]:
    """Parse '- key: value' lines (the metrics block) with numeric values."""
    out: dict[str, Any] = {}
    if not text:
        return out
    for line in str(text).splitlines():
        if not line.startswith("- "):
            continue
        key, sep, value = line[2:].partition(":")
        if not sep:
            continue
        out[_snake(key)] = _number(value.strip())
    return out


def _inventory() -> list[str]:
    """Canonical hyphen tool names, one per line; missing names are simply absent."""
    try:
        text = INVENTORY_PATH.read_text(encoding="utf-8")
    except OSError:
        return []  # fail closed: no inventory, no tool passes the gate (and no server path in the reply)
    return [line.strip() for line in text.splitlines() if line.strip()]


def status(core=None) -> dict:
    """Readiness of the official Resend MCP for this plugin, read-only.

    not_connected: no mcp_servers.resend, or Hermes has not connected it yet;
    disabled: the server entry is switched off; not_allowed: the operator has not
    granted it in the plugin's mcp_allowlist; unavailable: the plugin context or
    the config could not be read.
    """
    core = core or _core()
    base = {"ok": True, "backend": "mcp"}
    if core.call_mcp is None:
        return {**base, "state": "unavailable", "error": "The resend-mail plugin is not loaded in this Hermes process."}
    try:
        cfg = core.config()
        server = _server_cfg(cfg)
        if not isinstance(server, dict):
            return {**base, "state": "not_connected"}
        if server.get("enabled") is False or server.get("disabled") is True:
            return {**base, "state": "disabled"}
        if not _allowed(cfg):
            return {**base, "state": "not_allowed", "grant": GRANT_HINT}
        if not any(name.startswith(MCP_PREFIX) for name, _ in core.tools()):
            return {**base, "state": "not_connected"}
    except Exception as exc:  # config or registry unreadable
        return {**base, "state": "unavailable", "error": str(exc) or type(exc).__name__}
    return {**base, "state": "ready"}


TOOLS_TTL = 600.0  # the tool set rarely changes
_tools_cache: dict[str, Any] = {}  # {"at": monotonic, "value": result}


def list_tools(core=None, *, now=time.monotonic) -> dict:
    """Describe the Resend MCP tools Hermes connected; the real core is cached for TOOLS_TTL."""
    if core is not None:
        return _mcp_tools(core)
    cached = _tools_cache.get("value")
    if cached is not None and now() - _tools_cache["at"] < TOOLS_TTL:
        return cached
    result = _mcp_tools(_core())
    if result.get("tools"):  # never cache an empty describe
        _tools_cache.update(at=now(), value=result)
    return result


def _mcp_tool_name(name: str) -> str:
    """Registry name back to the canonical Resend name: mcp__resend__list_emails -> list-emails."""
    return name[len(MCP_PREFIX):].replace("_", "-")


def _mcp_tools(core) -> dict:
    """The Resend tools Hermes has connected, with their shipped input schemas."""
    schemas = _schemas()
    tools = []
    for name, description in core.tools():
        if not name.startswith(MCP_PREFIX):
            continue
        tool = _mcp_tool_name(name)
        if tool in _MCP_SKIP:  # a client pagination helper, not a Resend tool
            continue
        tools.append({
            "tool": tool,
            "description": description,
            "schema": schemas.get(tool) or {"type": "object", "properties": {}},
            "read_only": bool(READ_ONLY.match(tool)),
            "destructive": bool(DESTRUCTIVE.match(tool)),
        })
    tools.sort(key=lambda t: t["tool"])
    return {"ok": True, "tools": tools}


def _text(data: Any) -> str | None:
    """Unwrap a {"result": "<text>"} / {"data": "<text>"} envelope to the text string.
    Returns None for any other shape so callers report it instead of showing an empty success.
    """
    for _ in range(4):
        if isinstance(data, str):
            return data
        if not isinstance(data, dict) or ("data" not in data and "result" not in data):
            return None
        data = data["data"] if "data" in data else data["result"]
    return data if isinstance(data, str) else None


UNEXPECTED = "The Resend MCP returned an unexpected response format."


class TruncatedText(str):
    """Text salvaged from a ctx.call_mcp answer that Hermes cut at its 64 KB plugin limit."""


TRUNCATED_NOTE = ("The Resend MCP answer was cut at Hermes' 64 KB plugin limit; the end of this email "
                  "(usually the HTML tail) is missing. Open it in Resend for the full message.")
_RESULT_HEAD = re.compile(r'\s*\{\s*"result"\s*:\s*"')
_CUT_MARKER = "\u2026 [truncated]"


def _salvage(raw: str) -> str | None:
    """Text of a ctx.call_mcp result that was cut mid-JSON ({"result": "...<cut>).

    ctx.call_mcp truncates at ~64 KB before parsing, so a large email arrives as the
    escaped JSON prefix; decode the string part that survived.
    """
    head = _RESULT_HEAD.match(raw)
    if head is None:
        return None
    body = raw[head.end():]
    if body.endswith(_CUT_MARKER):
        body = body[: -len(_CUT_MARKER)]
    decoder = json.JSONDecoder()
    for trim in range(7):  # an escape (backslash pair, \uXXXX) may be cut in half
        try:
            return decoder.raw_decode('"' + body[: len(body) - trim] + '"')[0]
        except ValueError:
            continue
    return None


async def _invoke(tool: str, args: dict[str, Any], core: SimpleNamespace) -> tuple[Any, str | None]:
    """Call one canonical tool through ctx.call_mcp; (data, None) or (None, error), never a raise."""
    if core.call_mcp is None:
        return None, "The resend-mail plugin is not loaded in this Hermes process."
    try:
        env = await asyncio.to_thread(core.call_mcp, BACKEND_MCP, tool, dict(args or {}), CALL_TIMEOUT)
    except PermissionError:
        return None, f"resend-mail may not call the Resend MCP yet. Add {GRANT_HINT} to config.yaml."
    except Exception as exc:
        return None, str(exc) or type(exc).__name__
    if not isinstance(env, dict):
        return None, UNEXPECTED
    if env.get("ok") is not True:
        return None, str(env.get("error") or "Tool call failed.")
    result = env.get("result")
    if env.get("truncated") and isinstance(result, str):
        salvaged = _salvage(result)
        if salvaged is not None:
            return TruncatedText(_CONVERSATION_TAIL.sub("", salvaged)), None
    text = _text(result)
    if text is not None:
        return _CONVERSATION_TAIL.sub("", text), None
    if isinstance(result, (dict, list)):
        return result, None  # structured content, not formatted text
    return None, UNEXPECTED


async def call(tool: str, args: dict[str, Any], *, confirm: bool, core=None) -> dict:
    """Call one canonical tool on the Resend MCP.

    The write gate is enforced here, not in the pane: a tool outside READ_ONLY
    needs an explicit confirm, and a name that is not a canonical inventory entry
    never reaches the MCP at all.
    """
    core = core or _core()
    if not NAME_RE.fullmatch(tool or ""):
        return _fail("unknown_tool", f"Unknown Resend tool: {tool}")
    if tool not in _inventory():
        return _fail("unknown_tool", f"Unknown Resend tool: {tool}")
    if not READ_ONLY.match(tool) and not confirm:
        return _fail("confirm_required", f"{tool} changes data; confirmation required.")
    data, error = await _invoke(tool, args, core)
    if error is not None:
        return _fail("tool_error", error)
    if isinstance(data, TruncatedText):
        return {"ok": True, "result": str(data), "truncated": True, "warning": TRUNCATED_NOTE}
    text = _text(data)
    return {"ok": True, "result": text if text is not None else data}


MAX_PAGE = 100
METRICS_TOOL = "get-email-metrics"
EMAIL_ID_RE = re.compile(r"[A-Za-z0-9-]{1,100}\Z")
EMAIL_KINDS = ("sent", "received")


def _email_tool(kind: str, verb: str) -> str:
    """Canonical tool for a kind: 'list' / 'get' / 'list-attachments'."""
    table = {
        "list": {"sent": "list-emails", "received": "list-received-emails"},
        "get": {"sent": "get-email", "received": "get-received-email"},
        "attachments": {"sent": "list-sent-email-attachments", "received": "list-received-email-attachments"},
    }
    return table[verb][kind]


async def list_emails(
    kind: str,
    limit: int = 25,
    after: str | None = None,
    before: str | None = None,
    core=None,
) -> dict:
    """List one page of sent or received emails.

    Read-only, so no confirmation is needed. Below the MCP's 100-row cap it
    asks for limit+1 rows; has_more also honours the '(more available)' header.
    """
    if kind not in EMAIL_KINDS:
        return _fail("bad_kind", f"Unknown email kind: {kind}")
    core = core or _core()
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = 25
    limit = max(1, min(limit, MAX_PAGE))
    args: dict[str, Any] = {"limit": min(limit + 1, MAX_PAGE)}
    if after is not None:
        args["after"] = after
    if before is not None:
        args["before"] = before
    data, error = await _invoke(_email_tool(kind, "list"), args, core)
    if error is not None:
        return _fail("tool_error", error)
    text = _text(data)
    if text is None:
        return _fail("unexpected_shape", UNEXPECTED)
    items, skipped = parse_list_counted(text)
    page = items[:limit]
    # Resend cursor paging: after=<last id on page> -> next page, before=<first id> -> previous page
    return {
        "ok": True,
        "items": page,
        "has_more": len(items) + skipped > limit or bool(_MORE_RE.search(text)),
        "next_after": page[-1]["id"] if page else None,
        "prev_before": page[0]["id"] if page else None,
        "warnings": [f"{skipped} row(s) could not be read from the Resend response."] if skipped else [],
    }


async def get_email(kind: str, email_id: str, core=None) -> dict:
    """Fetch one email plus its attachments, and metrics for sent mail.

    Attachment and metrics failures are reported in 'warnings' and never fail
    the call; a missing detail tool is a real error.
    """
    if kind not in EMAIL_KINDS:
        return _fail("bad_kind", f"Unknown email kind: {kind}")
    if not EMAIL_ID_RE.fullmatch(email_id or ""):
        return _fail("bad_id", "Invalid email id.")
    core = core or _core()
    data, error = await _invoke(_email_tool(kind, "get"), {"id": email_id}, core)
    if error is not None:
        return _fail("tool_error", error)
    detail_text = _text(data)
    if detail_text is None:
        return _fail("unexpected_shape", UNEXPECTED)
    email = parse_detail(detail_text)

    warnings: list[str] = [TRUNCATED_NOTE] if isinstance(data, TruncatedText) else []
    attachments_data, attachment_error = await _invoke(_email_tool(kind, "attachments"), {"emailId": email_id}, core
    )
    attachments_text = None if attachment_error is not None else _text(attachments_data)
    if attachments_text is None:
        warnings.append(f"attachments unavailable: {attachment_error or UNEXPECTED}")
        attachments: list[Any] = []
    else:
        attachments = parse_list(attachments_text)

    metrics: Any = None
    if kind == "sent":
        metrics_data, metrics_error = await _invoke(METRICS_TOOL, {"emailId": [email_id]}, core
        )
        metrics_text = None if metrics_error is not None else _text(metrics_data)
        if metrics_text is None:
            warnings.append(f"metrics unavailable: {metrics_error or UNEXPECTED}")
        else:
            metrics = parse_kv(metrics_text)

    return {
        "ok": True,
        "email": email,
        "attachments": attachments,
        "metrics": metrics,
        "warnings": warnings,
    }