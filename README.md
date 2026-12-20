# Resend Mail

A Hermes Desktop pane that turns [Resend](https://resend.com) into a mail client and
account console: inboxes with threads, sent and received mail, compose, and a
dedicated screen for every management tool the official Resend MCP offers
(contacts, segments, broadcasts, templates, automations, domains, webhooks, API
keys, suppressions, logs and more).

The plugin does not reimplement Resend and does not host an MCP server. It drives
the official Resend MCP that Hermes already has (`mcp_servers.resend`, for example
the remote server `https://mcp.resend.com/mcp` with OAuth), through the public
plugin API only: `ctx.call_mcp` for every call, `ctx.inventory()` for the connected
tools and `hermes_cli.config` to read the server entry and the plugin's grant. It
never creates, edits or removes an MCP server entry, and it never handles an API
key or runs an OAuth flow itself.

## Layout

- **`desktop/plugin.js`**: an uncompiled, standalone ESM disk plugin (Hermes Desktop
  SDK + React, no npm build).
- **`resend_bridge.py`**: readiness check, tool listing, the confirmation gate and
  calls through `ctx.call_mcp`.
- **`dashboard/`**: the Dashboard API routes (`/status`, `/tools`, `/call`,
  `/emails`, `/emails/{id}`) behind the `/resend` pane.
- **`docs/tool-inventory.txt`**: the canonical tool names the bridge accepts (147);
  **`docs/tool-schemas.json`**: their input schemas, which the forms are built from.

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
- A tab whose tools the connected MCP does not offer stays visible and says which
  tools are missing.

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
- **No credentials in the plugin.** Authentication belongs to the MCP server entry in
  Hermes; the plugin gets MCP access only through the operator's `mcp_allowlist`
  grant (default: none).

## Disclosure

- **Network:** every action calls Resend through `ctx.call_mcp` on the MCP server
  the operator configured (`mcp_servers.resend`, for example
  `https://mcp.resend.com/mcp`) and granted to this plugin. The plugin opens no
  other network connection; email HTML is shown in a sandbox that blocks remote
  content until the user allows images.
- **Sends and changes mail on request:** sending, replying, forwarding, deleting
  threads and every other write tool run only after the user confirms them in the
  pane; opening an unread thread marks it read.
- **No credentials, files or background work:** the plugin stores no secrets, reads
  no files outside its own directory, runs no shell commands and starts no
  background processes. It keeps no telemetry.
- **Public plugin API only:** `ctx.call_mcp`, `ctx.inventory()` and
  `hermes_cli.config`; no Hermes internals, no core patching.

## Requirements

- A Resend account (a verified domain to send to addresses other than your own).
- Hermes Agent **>= 0.22.6**.
- The official Resend MCP configured as `mcp_servers.resend` and granted to the
  plugin (see Install).

## Install

```bash
hermes plugins install resend-mail        # or: git clone https://github.com/AiSolve-me/hermes-resend-mail.git ~/.hermes/plugins/resend-mail
hermes plugins enable resend-mail
hermes mcp add resend --url https://mcp.resend.com/mcp --auth oauth   # skip if you already have it
hermes config set plugins.entries.resend-mail.mcp_allowlist '["resend"]'
hermes gateway restart
```

The `mcp_allowlist` line is the operator's grant: plugins have no MCP access by
default, and this gives resend-mail the same access to the `resend` server the model
has. Open the pane at `/resend`.

## Gate states

| State | Meaning |
| --- | --- |
| `ready` | The Resend MCP is configured, granted and connected. |
| `not_connected` | No `mcp_servers.resend` entry, or Hermes has not connected it yet (restart the gateway after adding it). |
| `disabled` | The `resend` server entry is switched off. |
| `not_allowed` | The plugin has no `mcp_allowlist` grant for `resend`; the pane shows the line to add. |
| `unavailable` | The plugin context or the config could not be read; retry. |

Every non-`ready` state offers **Refresh**; all but `not_allowed` also offer **Open Connectors**.

## Limitations

- Resend has no server-side search for sent or received email; those filters run on
  the loaded page or the latest 100.
- Installing or enabling the plugin, or adding the MCP server, needs a gateway restart.
- A tool Resend adds later shows up with an empty form until `docs/tool-inventory.txt`
  and `docs/tool-schemas.json` list it.

## Development and tests

Point the tests at a hermes-agent checkout (with `node_modules` installed); no host
path is hard-coded:

```bash
export HERMES_AGENT_DIR=/path/to/hermes-agent              # pytest imports hermes_cli from here
export HERMES_DESKTOP_SRC=$HERMES_AGENT_DIR/apps/desktop/src  # react/jsdom from $HERMES_AGENT_DIR/node_modules
"$HERMES_AGENT_DIR/venv/bin/python3" -m pytest -q          # or any Python that can import hermes_cli
node --test desktop/tests/*.test.mjs                       # HERMES_NODE_MODULES overrides the node_modules dir
node desktop/tests/check-disk-plugin.mjs desktop/plugin.js
```

## License

MIT. See `LICENSE`.
