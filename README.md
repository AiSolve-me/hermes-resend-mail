# Resend Mail

A Hermes Desktop pane that turns [Resend](https://resend.com) into a mail client and
account console: inboxes with threads, sent and received mail, compose, and a
dedicated screen for every management tool the official Resend MCP offers
(contacts, segments, broadcasts, templates, automations, domains, webhooks, API
keys, suppressions, logs and more).

The plugin does not reimplement Resend and does not host an MCP server. It drives
the Resend tools that Hermes already has:

1. **Official Resend MCP (preferred).** If Hermes has an MCP server named `resend`
   configured and enabled (`mcp_servers.resend`, for example the remote server
   `https://mcp.resend.com/mcp` with OAuth), the pane uses it. This is the full
   tool set, including inboxes, threads, drafts and labels.
2. **Hosted Resend connector (fallback).** Otherwise it uses the built-in
   `resend_mcp` connector from Capabilities > Connectors.

The plugin only reads that configuration; it never creates, edits or removes an
MCP server entry, and it never handles an API key or runs an OAuth flow itself.

## Layout

- **`desktop/plugin.js`**: an uncompiled, standalone ESM disk plugin (Hermes Desktop
  SDK + React, no npm build).
- **`resend_bridge.py`**: backend selection, tool listing, the confirmation gate and
  dispatch to the MCP server or the connector.
- **`dashboard/`**: the Dashboard API routes (`/status`, `/tools`, `/call`,
  `/emails`, `/emails/{id}`) behind the `/resend` pane.
- **`docs/tool-inventory.txt`**: the canonical tool names the bridge accepts (147).

## What it does

The pane follows the app language (English and Hungarian bundles).

| Group | Tabs |
| --- | --- |
| Mail | Inboxes (default), Sent, Received, Inbox settings, Drafts, Labels |
| Audience | Contacts, Segments, Topics, Contact properties, Imports |
| Marketing | Broadcasts, Templates, Automations, Events |
| Settings | Domains, Webhooks, API keys, Suppressions, Logs, OAuth grants, Usage, More |
| All tools | Schema-driven runner for every tool |

- **Inboxes**: inbox picker with unread counts, thread list with folder, unread and
  search filters, paging, refresh, multi-select bulk actions (mark read/unread,
  archive, spam, delete). Opening a thread marks it read and shows the newest message
  with formatted headers and an HTML / Text / Raw switch. Reply, forward, labels and
  "New email" from the selected inbox.
- **Sent / Received**: lists with filters (text, status, date range, scheduled or
  with attachments), detail with events, attachments, share link, reschedule or
  cancel a scheduled email; compose and batch send.
- **Management tabs**: list, detail and per-item actions built from each tool's input
  schema, so new Resend tools need one table entry, not a new screen.
- A tab whose tools the current backend does not offer stays visible and says which
  tools are missing (for example the inbox tools with the hosted connector).

## Safety

- **Writes need confirmation, enforced by the bridge.** Any tool whose name does not
  start with `list-`, `get-` or `search-` is refused with `error_code:
  confirm_required` unless the call carries an explicit confirmation, and only names
  in `docs/tool-inventory.txt` are dispatched. The pane asks in a dialog before every
  send, delete or change; marking a thread read/unread or moving it between folders
  is one click because it is reversible.
- **Email HTML is isolated.** It renders only in an `<iframe sandbox="">` with a
  restrictive CSP; remote images load only after the user allows them.
- **Secrets are masked.** Signing secrets, tokens, passwords and API keys in tool
  results are hidden until the user reveals them.
- **No credentials in the plugin.** Authentication belongs to the MCP server entry or
  the connector in Hermes.

## Disclosure

- **Network:** every action calls Resend through the MCP server or connector Hermes
  already has (`mcp_servers.resend`, for example `https://mcp.resend.com/mcp`, or the
  hosted `resend_mcp` connector). The plugin opens no other network connection;
  email HTML is shown in a sandbox that blocks remote content until the user allows
  images.
- **Sends and changes mail on request:** sending, replying, forwarding, deleting
  threads and every other write tool run only after the user confirms them in the
  pane; opening an unread thread marks it read.
- **No credentials, files or background work:** the plugin stores no secrets, reads
  no files outside its own directory, runs no shell commands and starts no
  background processes. It keeps no telemetry.
- **Hermes internals:** the bridge reaches the configured MCP server and the hosted
  connector through Hermes modules that are not yet part of the public plugin API
  (`tools.mcp.*`, `tools.connectors.*`, `hermes_cli.mcp_config`); a public seam has
  been requested upstream.

## Requirements

- A Resend account (a verified domain to send to addresses other than your own).
- Hermes Agent **>= 0.22.6**.
- Either the official Resend MCP configured as `mcp_servers.resend`, or the
  `resend_mcp` connector connected under **Capabilities > Connectors**.

## Install

```bash
git clone https://github.com/AiSolve-me/hermes-resend-mail.git ~/.hermes/plugins/resend-mail
hermes plugins enable resend-mail
hermes gateway restart
```

A symlink to a normal checkout works too
(`ln -s /path/to/hermes-resend-mail ~/.hermes/plugins/resend-mail`). Open the pane at
`/resend`. The plugin is not in the official Hermes catalog yet.

To add the official Resend MCP (optional, recommended for inboxes):

```bash
hermes mcp add resend --url https://mcp.resend.com/mcp --auth oauth
```

## Gate states

| State | Meaning |
| --- | --- |
| `ready` | The selected backend is connected; the pane shows the tools. |
| `not_connected` | The MCP server or connector needs to be connected. |
| `disabled` | The connector is disabled in the app. |
| `unavailable` | The Hermes core could not be reached; retry. |

From every non-`ready` state the pane offers **Open Connectors** and **Refresh**.

## Limitations

- The hosted connector returns only the first line of most list results, so most
  management lists are empty there (the tab says so); the official MCP returns full
  lists.
- Resend has no server-side search for sent or received email; those filters run on
  the loaded page or the latest 100.
- Installing, enabling or switching the backend needs a gateway restart.

## Development and tests

```bash
env -u PYTHONPATH /usr/local/lib/hermes-agent/venv/bin/python3 -m pytest -q
node --test desktop/tests/*.test.mjs
HERMES_DESKTOP_SRC=/path/to/hermes-agent/apps/desktop/src \
  node desktop/tests/check-disk-plugin.mjs desktop/plugin.js
```

## License

MIT. See `LICENSE`.
