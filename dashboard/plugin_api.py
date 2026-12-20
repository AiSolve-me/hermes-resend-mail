"""resend-mail dashboard API: thin routes over resend_bridge; every route answers 200 + {ok,...}.

Read-only routes: /status, /tools, /call and the mail endpoints /emails and
/emails/{email_id}. Connection setup, enabling and OAuth are not this plugin's
job — the user connects the built-in Resend connector under Capabilities >
Connectors in the Hermes app.
"""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import asyncio
import logging

from fastapi import APIRouter
from pydantic import BaseModel

_BRIDGE = Path(__file__).resolve().parent.parent / "resend_bridge.py"


def _bridge():
    # loaded by path: the dashboard module has no package context
    mod = sys.modules.get("resend_mail_bridge")
    if mod is None or getattr(mod, "__file__", None) != str(_BRIDGE):
        spec = importlib.util.spec_from_file_location("resend_mail_bridge", _BRIDGE)
        mod = importlib.util.module_from_spec(spec)
        sys.modules["resend_mail_bridge"] = mod
        spec.loader.exec_module(mod)
    return mod


router = APIRouter()


class CallBody(BaseModel):
    tool: str
    args: dict = {}
    confirm: bool = False


log = logging.getLogger(__name__)


def _failed(exc: Exception) -> dict:
    # the pane contract: every route answers 200 and the ok field decides
    log.exception("resend-mail bridge failed")
    return {"ok": False, "error_code": "bridge_error", "error": str(exc) or type(exc).__name__}


@router.get("/status")
async def get_status():
    try:  # the MCP registration can block on the network: keep it off the event loop
        return await asyncio.to_thread(_bridge().status)
    except Exception as exc:
        return _failed(exc)


@router.get("/tools")
async def get_tools():
    try:
        return await asyncio.to_thread(_bridge().list_tools)
    except Exception as exc:
        return _failed(exc)


@router.post("/call")
async def post_call(body: CallBody):
    try:
        return await _bridge().call(body.tool, body.args, confirm=body.confirm)
    except Exception as exc:
        return _failed(exc)


@router.get("/emails")
async def get_emails(
    kind: str = "sent",
    limit: int = 25,
    after: str | None = None,
    before: str | None = None,
):
    """One page of sent or received emails; the bridge clamps limit and pages."""
    try:
        return await _bridge().list_emails(kind, limit=limit, after=after, before=before)
    except Exception as exc:
        return _failed(exc)


@router.get("/emails/{email_id}")
async def get_email_route(email_id: str, kind: str = "sent"):
    """One email with its attachments and, for sent mail, its metrics."""
    try:
        return await _bridge().get_email(kind, email_id)
    except Exception as exc:
        return _failed(exc)