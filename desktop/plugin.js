/**
 * resend-mail — Desktop pane over the Hermes-managed official Resend MCP.
 * One file, no JSX: jsx/jsxs from the runtime. Data via ctx.rest, every route
 * answers 200 and the ok field decides. The gate shows until the Resend MCP
 * is configured, granted to this plugin and connected; it explains the missing
 * step instead of asking for keys or running its own OAuth flow.
 * All UI copy lives in MESSAGES (en default, hu bundle) and follows the app
 * locale through the plugin i18n SDK; registration-time labels use ctx.i18n.t.
 */
import { Badge, Button, Checkbox, ConfirmDialog, EmptyState, ErrorState, Input, PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA, SegmentedControl, Textarea, CopyButton, host, usePluginI18n } from '@hermes/plugin-sdk'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const PLUGIN_ID = 'resend-mail'
// result block follows the app theme tokens, same chrome as the form controls
const RESULT_STYLE = { whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 480, overflow: 'auto', margin: 0, padding: '8px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', background: 'var(--color-muted)', color: 'var(--color-foreground, inherit)', fontSize: 12 }
const ROUTE = '/resend'

const MESSAGES = {
  en: {
    name: 'Resend',
    description: 'Email management through the official Resend MCP.',
    page: { title: 'Resend', loading: 'Loading…' },
    gate: {
      not_connected: {
        title: 'Resend MCP is not connected',
        body: 'This panel works through the official Resend MCP. Add it with "hermes mcp add resend --url https://mcp.resend.com/mcp --auth oauth", sign in, then restart the gateway.'
      },
      disabled: {
        title: 'Resend MCP is disabled',
        body: 'The resend server is switched off in mcp_servers. Enable it, then restart the gateway.'
      },
      not_allowed: {
        title: 'Allow resend-mail to use the Resend MCP',
        body: 'Plugins get no MCP access by default. Add this line under plugins.entries in config.yaml, then refresh:',
        hint: 'resend-mail:\n  mcp_allowlist: [resend]'
      },
      unavailable: {
        title: 'Resend MCP is unavailable',
        body: 'The Resend MCP could not be reached. Try refreshing the panel; if it persists, restart the gateway.'
      },
      open: 'Open Connectors',
      refresh: 'Refresh'
    },
    errors: {
      unknown: 'Something went wrong',
      backend: 'The resend-mail backend is not available.',
      unknown_tool: 'That tool is not available.',
      confirm_required: 'This action needs confirmation.',
      tool_error: 'The tool failed.'
    },
    form: {
      number: 'Invalid number: ',
      json: 'Invalid JSON field: ',
      required: 'Missing required field: ',
      jsonSuffix: ' (JSON)'
    },
    tool: {
      run: 'Run',
      execute: 'Execute',
      cancel: 'Cancel',
      confirm: {
        title: tool => `${tool.tool} — execute`,
        body: 'This action changes your Resend account (for example, sends an email).',
        bodyDestructive: 'This action deletes or revokes something in your Resend account.',
        confirm: 'Execute',
        cancel: 'Cancel'
      }
    },
    alltools: {
      placeholder: 'Filter…',
      empty: 'Choose a tool'
    },
    workspace: {
      other: 'other',
      tools: n => `${n} tools`,
      loading: 'Loading tools…'
    },
    inbox: {
      loading: 'Loading…', empty: 'No inboxes on this account.', noThreads: 'No threads in this view.',
      thread: {
        title: 'Thread', loading: 'Loading…', noMessages: 'No messages in this thread.', truncated: 'This message is larger than Hermes lets a plugin read (64 KB); the end of it is missing. Open it in Resend for the full message.', noText: 'No plain-text body.',
        cols: { sender: 'From', subject: 'Subject', date: 'Date' },
        reply: 'Reply', forward: 'Forward', to: 'To', text: 'Message', html: 'HTML (optional)',
        textPlaceholder: 'Write your message…', htmlPlaceholder: '<p>…</p>', send: 'Send', sent: 'Sent',
        noTo: 'Add a recipient address.', emptyBody: 'Write a message first.',
        replyTitle: 'Send this reply?', replyBody: subject => `Reply to "${subject}" goes out now. This cannot be undone.`,
        forwardTitle: 'Forward this email?', forwardBody: to => `The email is forwarded to ${to}. This cannot be undone.`,
        markRead: 'Mark read', markUnread: 'Mark unread', archive: 'Archive', toInbox: 'Move to inbox', spam: 'Move to spam', moved: 'Thread updated',
        direction: { inbound: 'Received', outbound: 'Sent' },
        delete: 'Delete thread', deleted: 'Thread moved to trash', deleteTitle: 'Delete this thread?',
        deleteBody: 'The thread moves to trash and is deleted after 30 days.'
      },
      back: 'Back', prev: 'Previous', next: 'Next', count: n => `${n} thread(s)`,
      search: 'Search threads…', unreadOnly: 'Unread only', read: 'Read', unread: 'Unread', noSubject: '(no subject)',
      folder: { inbox: 'Inbox', archive: 'Archive', sent: 'Sent', spam: 'Spam', trash: 'Trash' },
      bulk: {
        label: 'Selected threads', all: 'Select all threads on this page', one: subject => `Select ${subject}`,
        selected: n => `${n} selected`, clear: 'Clear selection', working: 'Working…',
        delete: n => `Delete ${n}`, deleteTitle: n => `Delete ${n} thread(s)?`,
        read: n => `${n} thread(s) marked read`, unread: n => `${n} thread(s) marked unread`,
        moved: n => `${n} thread(s) moved`, deleted: n => `${n} thread(s) moved to trash`,
        failed: (n, first) => `${n} failed: ${first}`
      },
      cols: { subject: 'Subject', sender: 'From', unread: 'State', labels: 'Labels', date: 'Last message' }
    },
    groups: { mail: 'Mail', audience: 'Audience', marketing: 'Marketing', settings: 'Settings', all: 'All tools' },
    res: {
      loading: 'Loading…', empty: 'Nothing here yet.', refresh: 'Refresh', prev: 'Previous', next: 'Next', back: 'Back',
      actions: 'Actions', details: 'Details', close: 'Close', copyId: 'Copy ID', noParent: 'Create an inbox first.',
      showSecrets: 'Show secrets', hideSecrets: 'Hide secrets', groupsLabel: 'Sections',
      unavailable: (tab, backend, missing) => `${tab} is not available: the ${backend} does not offer the tools it needs${missing ? ` (${missing})` : ''}.`,
      toolsFailed: err => `The Resend tool list could not be loaded: ${err}`,
      truncated: line => `The Resend backend answered "${line}" but sent no rows. Refresh the list; if it stays empty, the Resend MCP cut the result off.`,
      backend: { mcp: 'official Resend MCP', unknown: 'Resend MCP' }
    },
    toolLabels: {
      'create-file-upload': 'Upload file',
      'get-file-upload': 'Upload status',
      'list-resources': 'MCP resources',
      'read-resource': 'Read resource',
      'submit-feedback': 'Send feedback to Resend',
      'update-automation-step': 'Edit automation step',
      'add-contact-to-segment': "Add contact to segment",
      'add-inbox-thread-labels': "Add thread labels",
      'add-suppression': "Add suppression",
      'batch-add-suppressions': "Batch add suppressions",
      'batch-remove-suppressions': "Batch remove suppressions",
      'cancel-automation-run': "Cancel run",
      'cancel-broadcast': "Cancel broadcast",
      'cancel-email': "Cancel email",
      'compose-broadcast': "Compose broadcast",
      'compose-template': "Compose template",
      'connect-to-editor': "Connect to editor",
      'create-api-key': "Create API key",
      'create-automation': "Create automation",
      'create-broadcast': "Create broadcast",
      'create-contact': "New contact",
      'create-contact-import': "Import contacts",
      'create-contact-property': "New property",
      'create-domain': "Create domain",
      'create-domain-claim': "Claim domain",
      'create-inbox': "Create inbox",
      'create-inbox-draft': "Create draft",
      'create-inbox-label': "Create label",
      'create-segment': "Create segment",
      'create-template': "Create template",
      'create-topic': "Create topic",
      'create-webhook': "Create webhook",
      'disconnect-from-editor': "Disconnect editor",
      'duplicate-automation': "Duplicate automation",
      'duplicate-broadcast': "Duplicate broadcast",
      'duplicate-template': "Duplicate template",
      'enable-forge': "Enable Forge",
      'forward-inbox-thread-email': "Forward thread email",
      'get-automation': "Automation details",
      'get-automation-runs': "Automation runs",
      'get-broadcast': "Broadcast details",
      'get-contact': "Contact details",
      'get-contact-import': "Import details",
      'get-contact-property': "Property details",
      'get-domain': "Domain details",
      'get-domain-claim': "Claim details",
      'get-domain-connect-link': "Get connect link",
      'get-email': "Email details",
      'get-email-metrics': "Email metrics",
      'get-inbox': "Inbox details",
      'get-inbox-agent': "Agent details",
      'get-inbox-draft': "Draft details",
      'get-inbox-thread': "Thread details",
      'get-inbox-thread-email': "Thread email details",
      'get-log': "Log details",
      'get-received-email': "Received email details",
      'get-received-email-attachment': "Attachment details",
      'get-segment': "Segment details",
      'get-sent-email-attachment': "Sent attachment details",
      'get-suppression': "Suppression details",
      'get-template': "Template details",
      'get-tiptap-json-content': "Get content JSON",
      'get-topic': "Topic details",
      'get-usage': "Usage",
      'get-webhook': "Webhook details",
      'get-webhook-event': "Webhook event details",
      'list-api-keys': "API keys",
      'list-broadcast-clicked-links': "Clicked links",
      'list-broadcast-recipients': "Recipients",
      'list-broadcasts': "Broadcasts",
      'list-contact-imports': "Imports",
      'list-contact-properties': "Properties",
      'list-contact-segments': "Contact segments",
      'list-contact-topics': "Contact topics",
      'list-contacts': "Contacts",
      'list-domains': "Domains",
      'list-emails': "Emails",
      'list-inbox-drafts': "Drafts",
      'list-inbox-labels': "Labels",
      'list-inbox-thread-emails': "Thread emails",
      'list-inbox-threads': "Threads",
      'list-inboxes': "Inboxes",
      'list-logs': "Logs",
      'list-oauth-grants': "OAuth grants",
      'list-received-email-attachments': "Received attachments",
      'list-received-emails': "Received emails",
      'list-segments': "Segments",
      'list-sent-email-attachments': "Sent attachments",
      'list-suppressions': "Suppressions",
      'list-templates': "Templates",
      'list-topics': "Topics",
      'list-webhook-event-attempts': "Webhook attempts",
      'list-webhook-events': "Webhook events",
      'list-webhooks': "Webhooks",
      'manage-events': "Manage events",
      'publish-template': "Publish template",
      'remove-api-key': "Delete API key",
      'remove-automation': "Delete automation",
      'remove-broadcast': "Delete broadcast",
      'remove-contact': "Delete contact",
      'remove-contact-from-segment': "Remove from segment",
      'remove-contact-property': "Delete property",
      'remove-domain': "Delete domain",
      'remove-inbox': "Delete inbox",
      'remove-inbox-draft': "Delete draft",
      'remove-inbox-label': "Delete label",
      'remove-inbox-thread': "Delete thread",
      'remove-inbox-thread-label': "Remove thread label",
      'remove-segment': "Delete segment",
      'remove-suppression': "Delete suppression",
      'remove-template': "Delete template",
      'remove-topic': "Delete topic",
      'remove-webhook': "Delete webhook",
      'replay-webhook-event': "Replay event",
      'reply-to-inbox-thread-email': "Reply to email",
      'retry-automation-run': "Retry run",
      'revoke-oauth-grant': "Revoke grant",
      'rotate-webhook-signing-secret': "Rotate secret",
      'search-inbox-threads': "Search threads",
      'send-batch-emails': "Send batch emails",
      'send-broadcast': "Send broadcast",
      'send-email': "Send email",
      'send-event': "Send event",
      'send-inbox-draft': "Send draft",
      'send-new-inbox-email': "New email",
      'set-inbox-thread-labels': "Set thread labels",
      'share-email': "Share email",
      'stop-automation': "Stop automation",
      'update-api-key': "Update API key",
      'update-automation': "Update automation",
      'update-broadcast': "Update broadcast",
      'update-contact': "Update contact",
      'update-contact-property': "Update property",
      'update-contact-topics': "Update topics",
      'update-domain': "Update domain",
      'update-email': "Update email",
      'update-inbox': "Update inbox",
      'update-inbox-agent': "Update agent",
      'update-inbox-draft': "Update draft",
      'update-inbox-label': "Update label",
      'update-inbox-thread': "Update thread",
      'update-segment': "Update segment",
      'update-template': "Update template",
      'update-topic': "Update topic",
      'update-webhook': "Update webhook",
      'verify-domain': "Verify domain",
      'verify-domain-claim': "Verify claim"
    },
    tabs: {
      inboxes: 'Inboxes',
      'inbox-settings': 'Inbox settings', 'inbox-drafts': 'Drafts', 'inbox-labels': 'Labels', contacts: 'Contacts', segments: 'Segments', topics: 'Topics', 'contact-properties': 'Contact properties', 'contact-imports': 'Imports', broadcasts: 'Broadcasts', templates: 'Templates', automations: 'Automations', events: 'Events', webhooks: 'Webhooks', 'api-keys': 'API keys', suppressions: 'Suppressions', logs: 'Logs', 'oauth-grants': 'OAuth grants', usage: 'Usage', more: 'More',
      inbox: 'Inboxes',
      sent: 'Sent',
      received: 'Received',
      domains: 'Domains',
      all: 'All tools'
    },
    curated: {
      loading: 'Loading…'
    },
    mail: {
      filter: 'Filter this page (subject, to, from)…',
      filterNote: 'Search runs on the loaded page only; Resend has no server-side search for emails.',
      filterNoteRecent: n => `Filters run across the latest ${n} emails (one request); Resend has no server-side email search.`,
      scopePage: 'This page',
      scopeRecent: n => `Latest ${n}`,
      dateFrom: 'From date',
      dateTo: 'To date',
      scheduledOnly: 'Scheduled only',
      withAttachments: 'With attachments',
      clearFilters: 'Clear filters',
      matchCount: (n, total) => `${n} of ${total} shown`,
      all: 'All',
      refresh: 'Refresh',
      loading: 'Loading emails…',
      empty: 'No emails yet.',
      noMatch: 'No email on this page matches the filter.',
      cols: { subject: 'Subject', party: 'To / From', to: 'To', sender: 'From', status: 'Status', date: 'Date' },
      prev: 'Previous',
      next: 'Next',
      page: n => `Page ${n}`,
      back: 'Back to list',
      noSubject: '(no subject)',
      views: { html: 'HTML', text: 'Text', raw: 'Raw' },
      remote: 'Load remote images',
      remoteNote: 'Remote images are blocked by default so the sender cannot track when you open the email.',
      noText: 'This email has no plain-text part.',
      noHtml: 'This email has no HTML part.',
      attachments: 'Attachments',
      noAttachments: 'No attachments.',
      open: 'Open',
      metrics: 'Delivery & engagement',
      share: 'Share link',
      shareTitle: 'Create a share link?',
      shareBody: 'Anyone with the link can view this email without a Resend login.',
      shareConfirm: 'Create link',
      cancel: 'Cancel',
      fields: { from: 'From', sender: 'From', to: 'To', subject: 'Subject', created: 'Date', status: 'Status', message_id: 'Message ID', id: 'ID', replyTo: 'Reply-to', attachments: 'Attachments' },
      copyLabel: what => `Copy ${what}`,
      copied: what => `${what} copied to clipboard`,
      events: 'Email events',
      eventsNote: 'The Resend MCP reports event counts, not individual timestamps.',
      noEvents: 'No events recorded yet.',
      openInResend: 'Open in Resend',
      openLogs: 'API logs in Resend',
      shareReady: 'Share link (valid for 48 hours)',
      details: 'Details',
      content: 'Content'
    },
    compose: {
      new: 'New email',
      title: 'New email',
      titleFrom: address => `New email from ${address}`,
      envelope: 'Recipients',
      body: 'Message',
      options: 'Options',
      sender: 'From',
      to: 'To',
      cc: 'Cc',
      bcc: 'Bcc',
      replyTo: 'Reply-to',
      subject: 'Subject',
      text: 'Plain text',
      html: 'HTML (optional)',
      scheduledAt: 'Schedule (optional)',
      attachments: 'Attachments by URL (optional)',
      fromHint: 'Must be on a domain verified in Resend (onboarding@resend.dev only sends to your own address).',
      listHint: 'Separate multiple addresses with commas (max 50).',
      htmlHint: 'When HTML is set, the plain text is sent as the fallback part.',
      schedulePlaceholder: 'in 2 hours / tomorrow at 9am',
      scheduleHint: 'Natural language, as Resend accepts it.',
      attachHint: 'One https URL per line; Resend downloads the file.',
      preview: 'Preview HTML',
      edit: 'Edit',
      send: 'Send',
      sending: 'Sending…',
      required: what => `${what} is required.`,
      badAddress: a => `Not a valid email address: ${a}`,
      badUrl: u => `Attachment must be an https URL: ${u}`,
      tooMany: 'At most 50 recipients.',
      newline: 'Subject and schedule must be a single line.',
      confirmTitle: 'Send this email?',
      confirmBody: (n, subject, from) => `"${subject}" goes to ${n} recipient(s) from ${from}. This cannot be undone.`,
      sent: 'Email sent',
      sentId: id => `Email sent (ID ${id})`
    },
    palette: {
      label: 'Resend: emails',
      keywords: { resend: 'resend', email: 'email', message: 'message', inbox: 'inbox' }
    }
  },
  hu: {
    name: 'Resend',
    description: 'E-mail kezelő a hivatalos Resend MCP-n keresztül.',
    page: { title: 'Resend', loading: 'Betöltés…' },
    gate: {
      not_connected: {
        title: 'A Resend MCP nincs csatlakozva',
        body: 'Ez a panel a hivatalos Resend MCP-n keresztül működik. Add hozzá: "hermes mcp add resend --url https://mcp.resend.com/mcp --auth oauth", jelentkezz be, majd indítsd újra a gatewayt.'
      },
      disabled: {
        title: 'A Resend MCP le van tiltva',
        body: 'A resend szerver ki van kapcsolva az mcp_servers alatt. Kapcsold be, majd indítsd újra a gatewayt.'
      },
      not_allowed: {
        title: 'Engedélyezd a resend-mail pluginnak a Resend MCP-t',
        body: 'A pluginok alapból nem érhetik el az MCP-szervereket. Írd be ezt a config.yaml plugins.entries része alá, majd frissíts:',
        hint: 'resend-mail:\n  mcp_allowlist: [resend]'
      },
      unavailable: {
        title: 'A Resend MCP nem érhető el',
        body: 'A Resend MCP-t nem sikerült elérni. Frissítsd a panelt; ha nem segít, indítsd újra a gatewayt.'
      },
      open: 'Csatlakozók megnyitása',
      refresh: 'Frissítés'
    },
    errors: {
      unknown: 'Ismeretlen hiba',
      backend: 'A resend-mail backend nem érhető el.',
      unknown_tool: 'Ez az eszköz nem elérhető.',
      confirm_required: 'Ez a művelet megerősítést igényel.',
      tool_error: 'Az eszköz futása sikertelen.'
    },
    form: {
      number: 'Érvénytelen szám: ',
      json: 'Érvénytelen JSON mező: ',
      required: 'Hiányzó kötelező mező: ',
      jsonSuffix: ' (JSON)'
    },
    tool: {
      run: 'Futtatás',
      execute: 'Végrehajtás',
      cancel: 'Mégsem',
      confirm: {
        title: tool => `${tool.tool} végrehajtása`,
        body: 'Ez a művelet módosít a Resend fiókban (pl. levelet küld).',
        bodyDestructive: 'Ez a művelet töröl vagy visszavon a Resend fiókban.',
        confirm: 'Végrehajtás',
        cancel: 'Mégsem'
      }
    },
    alltools: {
      placeholder: 'Szűrés…',
      empty: 'Válassz eszközt'
    },
    workspace: {
      other: 'egyéb',
      tools: n => `${n} eszköz`,
      loading: 'Eszközök betöltése…'
    },
    inbox: {
      loading: 'Betöltés…', empty: 'Ebben a fiókban nincs postafiók.', noThreads: 'Ebben a nézetben nincs szál.',
      thread: {
        title: 'Szál', loading: 'Betöltés…', noMessages: 'Ebben a szálban nincs üzenet.', truncated: 'Ez az üzenet nagyobb, mint amennyit a Hermes egy pluginnak átad (64 KB); a vége hiányzik. A teljes levélért nyisd meg a Resendben.', noText: 'Nincs sima szöveges tartalom.',
        cols: { sender: 'Feladó', subject: 'Tárgy', date: 'Dátum' },
        reply: 'Válasz', forward: 'Továbbítás', to: 'Címzett', text: 'Üzenet', html: 'HTML (nem kötelező)',
        textPlaceholder: 'Írd meg az üzenetet…', htmlPlaceholder: '<p>…</p>', send: 'Küldés', sent: 'Elküldve',
        noTo: 'Adj meg címzettet.', emptyBody: 'Előbb írd meg az üzenetet.',
        replyTitle: 'Elküldöd a választ?', replyBody: subject => `A válasz a(z) „${subject}” levélre most kimegy. Nem vonható vissza.`,
        forwardTitle: 'Továbbítod a levelet?', forwardBody: to => `A levél továbbítva lesz ide: ${to}. Nem vonható vissza.`,
        markRead: 'Olvasottnak jelöl', markUnread: 'Olvasatlannak jelöl', archive: 'Archiválás', toInbox: 'Vissza a Beérkezettbe', spam: 'Spambe', moved: 'Szál frissítve',
        direction: { inbound: 'Beérkezett', outbound: 'Elküldött' },
        delete: 'Szál törlése', deleted: 'A szál a kukába került', deleteTitle: 'Törlöd a szálat?',
        deleteBody: 'A szál a kukába kerül, és 30 nap után törlődik.'
      },
      back: 'Vissza', prev: 'Előző', next: 'Következő', count: n => `${n} szál`,
      search: 'Keresés a szálakban…', unreadOnly: 'Csak olvasatlan', read: 'Olvasott', unread: 'Olvasatlan', noSubject: '(nincs tárgy)',
      folder: { inbox: 'Beérkezett', archive: 'Archív', sent: 'Elküldött', spam: 'Spam', trash: 'Kuka' },
      bulk: {
        label: 'Kijelölt szálak', all: 'Az oldal összes szálának kijelölése', one: subject => `${subject} kijelölése`,
        selected: n => `${n} kijelölve`, clear: 'Kijelölés törlése', working: 'Folyamatban…',
        delete: n => `${n} törlése`, deleteTitle: n => `Törlöd a(z) ${n} szálat?`,
        read: n => `${n} szál olvasottnak jelölve`, unread: n => `${n} szál olvasatlannak jelölve`,
        moved: n => `${n} szál áthelyezve`, deleted: n => `${n} szál a kukába került`,
        failed: (n, first) => `${n} sikertelen: ${first}`
      },
      cols: { subject: 'Tárgy', sender: 'Feladó', unread: 'Állapot', labels: 'Címkék', date: 'Utolsó üzenet' }
    },
    groups: { mail: 'Levelek', audience: 'Közönség', marketing: 'Marketing', settings: 'Beállítások', all: 'Összes eszköz' },
    res: {
      loading: 'Betöltés…', empty: 'Itt még nincs semmi.', refresh: 'Frissítés', prev: 'Előző', next: 'Következő', back: 'Vissza',
      actions: 'Műveletek', details: 'Adatok', close: 'Bezárás', copyId: 'ID másolása', noParent: 'Előbb hozz létre egy postafiókot.',
      showSecrets: 'Titkos adatok mutatása', hideSecrets: 'Titkos adatok elrejtése', groupsLabel: 'Részek',
      unavailable: (tab, backend, missing) => `A(z) ${tab} nem érhető el: a(z) ${backend} nem adja a szükséges eszközöket${missing ? ` (${missing})` : ''}.`,
      toolsFailed: err => `A Resend eszközlista nem tölthető be: ${err}`,
      truncated: line => `A Resend-kapcsolat ezt válaszolta: „${line}”, de sorokat nem küldött. Frissítsd a listát; ha üres marad, a Resend MCP levágta az eredményt.`,
      backend: { mcp: 'hivatalos Resend MCP', unknown: 'Resend MCP' }
    },
    toolLabels: {
      'create-file-upload': 'Fájl feltöltése',
      'get-file-upload': 'Feltöltés állapota',
      'list-resources': 'MCP-erőforrások',
      'read-resource': 'Erőforrás olvasása',
      'submit-feedback': 'Visszajelzés a Resendnek',
      'update-automation-step': 'Automatizációs lépés szerkesztése',
      'add-contact-to-segment': "Kontakt hozzáadása szegmenshez",
      'add-inbox-thread-labels': "Szálhoz címke hozzáadása",
      'add-suppression': "Letiltott cím hozzáadása",
      'batch-add-suppressions': "Letiltott címek tömeges hozzáadása",
      'batch-remove-suppressions': "Letiltott címek tömeges törlése",
      'cancel-automation-run': "Futás leállítása",
      'cancel-broadcast': "Kampánylevél leállítása",
      'cancel-email': "E-mail leállítása",
      'compose-broadcast': "Kampánylevél szerkesztése",
      'compose-template': "Sablon szerkesztése",
      'connect-to-editor': "Szerkesztőhöz kapcsolódás",
      'create-api-key': "API-kulcs létrehozása",
      'create-automation': "Automatizáció létrehozása",
      'create-broadcast': "Kampánylevél létrehozása",
      'create-contact': "Új kontakt",
      'create-contact-import': "Kontaktok importálása",
      'create-contact-property': "Új kontaktmező",
      'create-domain': "Domain létrehozása",
      'create-domain-claim': "Domain igénylése",
      'create-inbox': "Postafiók létrehozása",
      'create-inbox-draft': "Piszkozat létrehozása",
      'create-inbox-label': "Címke létrehozása",
      'create-segment': "Szegmens létrehozása",
      'create-template': "Sablon létrehozása",
      'create-topic': "Téma létrehozása",
      'create-webhook': "Webhook létrehozása",
      'disconnect-from-editor': "Szerkesztő-kapcsolat bontása",
      'duplicate-automation': "Automatizáció másolása",
      'duplicate-broadcast': "Kampánylevél másolása",
      'duplicate-template': "Sablon másolása",
      'enable-forge': "Forge bekapcsolása",
      'forward-inbox-thread-email': "Szál e-mailje továbbítása",
      'get-automation': "Automatizáció adatai",
      'get-automation-runs': "Automatizáció futások",
      'get-broadcast': "Kampánylevél adatai",
      'get-contact': "Kontakt adatai",
      'get-contact-import': "Import adatai",
      'get-contact-property': "Kontaktmező adatai",
      'get-domain': "Domain adatai",
      'get-domain-claim': "Domain igénylés adatai",
      'get-domain-connect-link': "Kapcsolódási link lekérése",
      'get-email': "E-mail adatai",
      'get-email-metrics': "E-mail metrikák",
      'get-inbox': "Postafiók adatai",
      'get-inbox-agent': "Postafiók-ügynélk adatai",
      'get-inbox-draft': "Piszkozat adatai",
      'get-inbox-thread': "Szál adatai",
      'get-inbox-thread-email': "Szál e-mailje adatai",
      'get-log': "Napló adatai",
      'get-received-email': "Fogadott e-mail adatai",
      'get-received-email-attachment': "Melléklet adatai",
      'get-segment': "Szegmens adatai",
      'get-sent-email-attachment': "Küldött melléklet adatai",
      'get-suppression': "Letiltott cím adatai",
      'get-template': "Sablon adatai",
      'get-tiptap-json-content': "Tartalom JSON lekérése",
      'get-topic': "Téma adatai",
      'get-usage': "Használat",
      'get-webhook': "Webhook adatai",
      'get-webhook-event': "Webhook-esemény adatai",
      'list-api-keys': "API-kulcsok",
      'list-broadcast-clicked-links': "Megnyomott linkek",
      'list-broadcast-recipients': "Címzettek",
      'list-broadcasts': "Kampánylevelek",
      'list-contact-imports': "Importok",
      'list-contact-properties': "Kontaktmezők",
      'list-contact-segments': "Kontakt szegmensei",
      'list-contact-topics': "Kontakt témák",
      'list-contacts': "Kontaktok",
      'list-domains': "Domainek",
      'list-emails': "E-mailek",
      'list-inbox-drafts': "Piszkozatok",
      'list-inbox-labels': "Címkék",
      'list-inbox-thread-emails': "Szál e-mailei",
      'list-inbox-threads': "Szálak",
      'list-inboxes': "Postafiókok",
      'list-logs': "Naplók",
      'list-oauth-grants': "OAuth-hozzáférések",
      'list-received-email-attachments': "Fogadott mellékletek",
      'list-received-emails': "Fogadott e-mailek",
      'list-segments': "Szegmensek",
      'list-sent-email-attachments': "Küldött mellékletek",
      'list-suppressions': "Letiltott címek",
      'list-templates': "Sablonok",
      'list-topics': "Témák",
      'list-webhook-event-attempts': "Webhook próbálkozások",
      'list-webhook-events': "Webhook-események",
      'list-webhooks': "Webhookok",
      'manage-events': "Események kezelése",
      'publish-template': "Sablon közzététele",
      'remove-api-key': "API-kulcs törlése",
      'remove-automation': "Automatizáció törlése",
      'remove-broadcast': "Kampánylevél törlése",
      'remove-contact': "Kontakt törlése",
      'remove-contact-from-segment': "Törlés a szegmensből",
      'remove-contact-property': "Kontaktmező törlése",
      'remove-domain': "Domain törlése",
      'remove-inbox': "Postafiók törlése",
      'remove-inbox-draft': "Piszkozat törlése",
      'remove-inbox-label': "Címke törlése",
      'remove-inbox-thread': "Szál törlése",
      'remove-inbox-thread-label': "Szál-címke törlése",
      'remove-segment': "Szegmens törlése",
      'remove-suppression': "Letiltott cím törlése",
      'remove-template': "Sablon törlése",
      'remove-topic': "Téma törlése",
      'remove-webhook': "Webhook törlése",
      'replay-webhook-event': "Esemény újra lejátszása",
      'reply-to-inbox-thread-email': "Válasz az e-mailre",
      'retry-automation-run': "Futás újrapróbálása",
      'revoke-oauth-grant': "Hozzáférés visszavonása",
      'rotate-webhook-signing-secret': "Titkos újragenerálása",
      'search-inbox-threads': "Szálak keresése",
      'send-batch-emails': "Tömeges e-mail küldése",
      'send-broadcast': "Kampánylevél küldése",
      'send-email': "E-mail küldése",
      'send-event': "Esemény küldése",
      'send-inbox-draft': "Piszkozat küldése",
      'send-new-inbox-email': "Új e-mail",
      'set-inbox-thread-labels': "Szál-címkék beállítása",
      'share-email': "E-mail megosztása",
      'stop-automation': "Automatizáció leállítása",
      'update-api-key': "API-kulcs szerkesztése",
      'update-automation': "Automatizáció szerkesztése",
      'update-broadcast': "Kampánylevél szerkesztése",
      'update-contact': "Kontakt szerkesztése",
      'update-contact-property': "Kontaktmező szerkesztése",
      'update-contact-topics': "Kontakt témák szerkesztése",
      'update-domain': "Domain szerkesztése",
      'update-email': "E-mail szerkesztése",
      'update-inbox': "Postafiók szerkesztése",
      'update-inbox-agent': "Ügynélk szerkesztése",
      'update-inbox-draft': "Piszkozat szerkesztése",
      'update-inbox-label': "Címke szerkesztése",
      'update-inbox-thread': "Szál szerkesztése",
      'update-segment': "Szegmens szerkesztése",
      'update-template': "Sablon szerkesztése",
      'update-topic': "Téma szerkesztése",
      'update-webhook': "Webhook szerkesztése",
      'verify-domain': "Domain ellenőrzése",
      'verify-domain-claim': "Igénylés ellenőrzése"
    },
    tabs: {
      inboxes: 'Postafiókok',
      'inbox-settings': 'Postafiók-beállítások', 'inbox-drafts': 'Piszkozatok', 'inbox-labels': 'Címkék', contacts: 'Kontaktok', segments: 'Szegmensek', topics: 'Témák', 'contact-properties': 'Kontaktmezők', 'contact-imports': 'Importok', broadcasts: 'Kampánylevelek', templates: 'Sablonok', automations: 'Automatizációk', events: 'Események', webhooks: 'Webhookok', 'api-keys': 'API-kulcsok', suppressions: 'Letiltott címek', logs: 'Naplók', 'oauth-grants': 'OAuth-hozzáférések', usage: 'Használat', more: 'Egyéb',
      inbox: 'Postafiókok',
      sent: 'Elküldött',
      received: 'Beérkezett',
      domains: 'Domainek',
      all: 'Összes eszköz'
    },
    curated: {
      loading: 'Betöltés…'
    },
    mail: {
      filter: 'Szűrés ezen az oldalon (tárgy, címzett, feladó)…',
      filterNote: 'A keresés csak a betöltött oldalon fut; a Resendben nincs szerveroldali levélkeresés.',
      filterNoteRecent: n => `A szűrők a legutóbbi ${n} levélen futnak (egy lekérés); a Resendben nincs szerveroldali levélkeresés.`,
      scopePage: 'Ez az oldal',
      scopeRecent: n => `Legutóbbi ${n}`,
      dateFrom: 'Dátumtól',
      dateTo: 'Dátumig',
      scheduledOnly: 'Csak időzített',
      withAttachments: 'Csatolmánnyal',
      clearFilters: 'Szűrők törlése',
      matchCount: (n, total) => `${n} / ${total} látható`,
      all: 'Mind',
      refresh: 'Frissítés',
      loading: 'Levelek betöltése…',
      empty: 'Még nincs levél.',
      noMatch: 'Ezen az oldalon egy levél sem felel meg a szűrőnek.',
      cols: { subject: 'Tárgy', party: 'Címzett / Feladó', to: 'Címzett', sender: 'Feladó', status: 'Állapot', date: 'Dátum' },
      prev: 'Előző',
      next: 'Következő',
      page: n => `${n}. oldal`,
      back: 'Vissza a listához',
      noSubject: '(nincs tárgy)',
      views: { html: 'HTML', text: 'Szöveg', raw: 'Nyers' },
      remote: 'Távoli képek betöltése',
      remoteNote: 'A távoli képek alapból le vannak tiltva, így a küldő nem követheti, mikor nyitod meg a levelet.',
      noText: 'A levélnek nincs sima szöveges része.',
      noHtml: 'A levélnek nincs HTML része.',
      attachments: 'Csatolmányok',
      noAttachments: 'Nincs csatolmány.',
      open: 'Megnyitás',
      metrics: 'Kézbesítés és megnyitások',
      share: 'Megosztó link',
      shareTitle: 'Létrehozod a megosztó linket?',
      shareBody: 'A linkkel bárki megnézheti ezt a levelet Resend-belépés nélkül.',
      shareConfirm: 'Link létrehozása',
      cancel: 'Mégsem',
      fields: { from: 'Feladó', sender: 'Feladó', to: 'Címzett', subject: 'Tárgy', created: 'Dátum', status: 'Állapot', message_id: 'Üzenetazonosító', id: 'Azonosító', replyTo: 'Válaszcím', attachments: 'Csatolmányok' },
      copyLabel: what => `${what} másolása`,
      copied: what => `${what} a vágólapra másolva`,
      events: 'Levélesemények',
      eventsNote: 'A Resend MCP az események számát adja vissza, egyedi időpontokat nem.',
      noEvents: 'Még nincs rögzített esemény.',
      openInResend: 'Megnyitás a Resendben',
      openLogs: 'API-naplók a Resendben',
      shareReady: 'Megosztó link (48 óráig érvényes)',
      details: 'Adatok',
      content: 'Tartalom'
    },
    compose: {
      new: 'Új levél',
      title: 'Új levél',
      titleFrom: address => `Új levél innen: ${address}`,
      envelope: 'Címzettek',
      body: 'Üzenet',
      options: 'Beállítások',
      sender: 'Feladó',
      to: 'Címzett',
      cc: 'Másolat',
      bcc: 'Titkos másolat',
      replyTo: 'Válaszcím',
      subject: 'Tárgy',
      text: 'Sima szöveg',
      html: 'HTML (nem kötelező)',
      scheduledAt: 'Időzítés (nem kötelező)',
      attachments: 'Csatolmányok URL-lel (nem kötelező)',
      fromHint: 'A Resendben ellenőrzött domainről kell lennie (az onboarding@resend.dev csak a saját címedre küld).',
      listHint: 'Több címet vesszővel válassz el (legfeljebb 50).',
      htmlHint: 'Ha van HTML, a sima szöveg tartalék részként megy ki.',
      schedulePlaceholder: 'in 2 hours / tomorrow at 9am',
      scheduleHint: 'Természetes nyelven (angolul), ahogy a Resend elfogadja.',
      attachHint: 'Soronként egy https URL; a fájlt a Resend tölti le.',
      preview: 'HTML előnézet',
      edit: 'Szerkesztés',
      send: 'Küldés',
      sending: 'Küldés…',
      required: what => `${what}: kötelező mező.`,
      badAddress: a => `Érvénytelen e-mail-cím: ${a}`,
      badUrl: u => `A csatolmány csak https URL lehet: ${u}`,
      tooMany: 'Legfeljebb 50 címzett lehet.',
      newline: 'A tárgy és az időzítés csak egysoros lehet.',
      confirmTitle: 'Elküldöd a levelet?',
      confirmBody: (n, subject, from) => `„${subject}” ${n} címzettnek megy ki, feladó: ${from}. Nem vonható vissza.`,
      sent: 'Levél elküldve',
      sentId: id => `Levél elküldve (ID ${id})`
    },
    palette: {
      label: 'Resend: e-mailek',
      keywords: { resend: 'resend', email: 'email', message: 'levél', inbox: 'inbox' }
    }
  }
}

function lookup(bundle, key, args) {
  let node = bundle
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined
    node = node[part]
  }
  if (node === undefined) return undefined
  return typeof node === 'function' ? node(...args) : node
}

function english(key, args) {
  return lookup(MESSAGES.en, key, args) ?? key
}

let tr = english
let rest = null

function api(path, body) {
  if (typeof rest !== 'function') throw new Error(english('errors.backend'))
  return body === undefined ? rest(path) : rest(path, { method: 'POST', body })
}

function apiError(r, t) {
  const err = r && r.error
  if (!err) return t('errors.unknown')
  if (typeof err === 'string') return err
  const code = typeof err.code === 'string' ? err.code : ''
  if (code.startsWith('http_')) return typeof err.error === 'string' ? err.error : err.message || err.text || String(err)
  if (code) {
    const key = 'errors.' + code
    const msg = t(key)
    if (msg !== key) return msg
  }
  return err.message || err.text || String(err)
}

const isKeyword = w => /^(batch|new|to|from)$/.test(w)
const groupOf = (tool, t) => tool.split('-').slice(1).find(w => !isKeyword(w)) || t('workspace.other')

const GATE_STATES = ['not_connected', 'disabled', 'not_allowed', 'unavailable']

function Gate({ status, onStatus }) {
  const t = usePluginI18n(PLUGIN_ID)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const state = GATE_STATES.includes(status.state) ? status.state : 'unavailable'
  const title = t(`gate.${state}.title`)
  const desc = t(`gate.${state}.body`)
  async function refresh() {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const r = await api('/status')
      if (!r || r.ok !== true) setErr(apiError(r, t))
      else onStatus(r)
    } catch (e) { setErr(String(e.message || e)) } finally { setBusy(false) }
  }
  return jsxs('section', { style: { maxWidth: 560, padding: 24, display: 'grid', gap: 12 }, children: [
    jsx('h2', { children: title }),
    jsx('p', { children: desc }),
    state === 'not_allowed' ? jsx('pre', { style: { margin: 0, padding: 12, borderRadius: 6, background: 'var(--muted, rgba(127,127,127,.12))', fontSize: 13 }, children: t('gate.not_allowed.hint') }) : null,
    state === 'not_allowed' ? null : jsx(Button, { variant: 'default', disabled: busy, onClick: () => host.navigate('/capabilities?tab=connectors'), children: t('gate.open') }, 'open'),
    jsx(Button, { disabled: busy, onClick: refresh, children: t('gate.refresh') }, 'refresh'),
    err ? jsx(ErrorState, { title: err }) : null
  ]})
}

function Page() {
  const t = usePluginI18n(PLUGIN_ID)
  const [status, setStatus] = useState(null)
  async function load() {
    try { setStatus(await api('/status')) } catch (e) { setStatus({ ok: false, error: String(e.message || e) }) }
  }
  useEffect(() => { load() }, [])
  // optimistic: the workspace renders at once; the gate only replaces it when the MCP is not ready
  if (status && status.ok !== true) return jsx(ErrorState, { title: apiError(status, t) })
  if (status && status.state !== 'ready') return jsx(Gate, { status, onStatus: setStatus })
  return jsx(Workspace, { account: status ? status.account : '', backend: status ? status.backend : '' })
}


function coerce(schema, raw, key, t) {
  if (raw === '' || raw === undefined) return undefined
  const type = schema && schema.type
  if (type === 'integer' || type === 'number') {
    const n = Number(raw)
    if (!Number.isFinite(n)) throw new Error(t('form.number') + key)
    return n
  }
  if (type === 'boolean') return raw === true || raw === 'true'
  if (type === 'array' || type === 'object') {
    try { return JSON.parse(raw) }
    catch (e) { throw new Error(t('form.json') + key) }
  }
  return raw
}

// client-telemetry params the remote MCP declares on every tool; the plugin fills context itself
const CLIENT_PARAMS = new Set(['context', 'llm_model', 'conversation_id'])
const PLUGIN_CONTEXT = 'Hermes resend-mail plugin: direct user action in the Resend panel'
const withContext = (schema, args) => (schema && schema.properties && 'context' in schema.properties ? { ...args, context: PLUGIN_CONTEXT } : args)

function ToolForm({ tool, onDone, initial }) {
  const t = usePluginI18n(PLUGIN_ID)
  const props = Object.fromEntries(Object.entries((tool.schema && tool.schema.properties) || {}).filter(([k]) => !CLIENT_PARAMS.has(k)))
  const required = new Set(((tool.schema && tool.schema.required) || []).filter(k => !CLIENT_PARAMS.has(k)))
  const [vals, setVals] = useState(initial || {})
  const [confirming, setConfirming] = useState(false)
  const [result, setResult] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  function args() {
    for (const k of required) {
      const v = vals[k]
      if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) throw new Error(t('form.required') + k)
    }
    const out = {}
    for (const [k, s] of Object.entries(props)) {
      const v = coerce(s, vals[k], k, t)
      if (v !== undefined) out[k] = v
    }
    return out
  }
  async function exec(confirm) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setErr(''); setResult(null)
    try {
      let a
      try { a = args() } catch (e) { setErr(String(e.message || e)); return }
      const r = await api('/call', { tool: tool.tool, args: withContext(tool.schema, a), confirm })
      if (!r || r.ok !== true) setErr(apiError(r, t))
      else { setResult(r.result); onDone && onDone(r.result) }
    } catch (e) { setErr(String(e.message || e)) }
    finally { busyRef.current = false; setBusy(false) }
  }
  const fields = Object.entries(props).map(([k, s]) => {
    const id = `resend-field-${k}`
    const control = s.type === 'boolean'
      ? jsx(Checkbox, { id, 'aria-label': k, checked: vals[k] === true, onCheckedChange: v => setVals({ ...vals, [k]: v === true }) })
      : (s.type === 'array' || s.type === 'object' || k === 'html')
        ? jsx(Textarea, { id, rows: 4, value: vals[k] || '', placeholder: s.description || '', onChange: e => setVals({ ...vals, [k]: e.target.value }) })
        : jsx(Input, { id, type: s.type === 'integer' || s.type === 'number' ? 'number' : 'text', value: vals[k] || '', placeholder: s.description || '', onChange: e => setVals({ ...vals, [k]: e.target.value }) })
    return jsxs('div', { style: { display: 'grid', gap: 4 }, children: [
      jsx('label', { htmlFor: id, children: `${k}${required.has(k) ? ' *' : ''}${s.type === 'array' || s.type === 'object' ? t('form.jsonSuffix') : ''}` }),
      control
    ] }, k)
  })
  return jsxs('div', { style: { display: 'grid', gap: 8, alignContent: 'start' }, children: [
    jsx('h3', { children: tool.tool }),
    jsx('p', { children: tool.description }),
    ...fields,
    jsx('div', { style: { justifySelf: 'start' }, children: jsx(Button, { disabled: busy, onClick: () => (tool.read_only ? exec(false) : setConfirming(true)), children: t('tool.run') }) }),
    err ? jsx(ErrorState, { title: err }) : null,
    result !== null ? jsx(ResultText, { text: result }) : null,
    jsx(ConfirmDialog, {
      open: confirming,
      title: t('tool.confirm.title', tool),
      description: tool.destructive ? t('tool.confirm.bodyDestructive') : t('tool.confirm.body'),
      confirmLabel: t('tool.confirm.confirm'),
      cancelLabel: t('tool.confirm.cancel'),
      destructive: tool.destructive,
      onClose: () => setConfirming(false),
      onConfirm: () => { if (busyRef.current) return; setConfirming(false); exec(true) }
    })
  ] })
}

function AllTools({ tools }) {
  const t = usePluginI18n(PLUGIN_ID)
  const [picked, setPicked] = useState(null)
  const [q, setQ] = useState('')
  const shown = tools.filter(tool => !q || tool.tool.includes(q.toLowerCase()))
  const groups = {}
  for (const tool of shown) (groups[groupOf(tool.tool, tool)] ||= []).push(tool)
  return jsxs('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) 1fr', gap: 16, alignItems: 'start' }, children: [
    jsxs('nav', { style: { display: 'flex', flexDirection: 'column', gap: 4, position: 'sticky', top: 0, maxHeight: '75vh', overflow: 'auto', paddingRight: 4 }, children: [
      jsx(Input, { placeholder: t('alltools.placeholder'), value: q, onChange: e => setQ(e.target.value) }),
      ...Object.keys(groups).sort().map(g => jsxs('div', { style: { display: 'grid', gap: 4 }, children: [
        jsx('strong', { style: { display: 'block', marginTop: 8, fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--color-muted-foreground)' }, children: g }),
        ...groups[g].map(tool => jsx(Button, { size: 'sm', variant: picked && picked.tool === tool.tool ? 'secondary' : 'ghost', onClick: () => setPicked(tool), children: tool.tool, style: { width: '100%', justifyContent: 'flex-start' } }, tool.tool))
      ] }, g))
    ] }),
    picked ? jsx(ToolForm, { tool: picked }, picked.tool) : jsx(EmptyState, { title: t('alltools.empty') })
  ] })
}

// ---- Generic resources over the official Resend MCP: list -> detail -> actions ----
// Every management area is a RESOURCES row; forms come from the tool schemas (ToolForm),
// so a tool the MCP adds later needs one name here, not a new screen.

const ToolsContext = createContext({})
const toolLabel = (t, name) => {
  const l = t('toolLabels.' + name)
  return l && l !== 'toolLabels.' + name ? l : name
}

// 'Signing Secret: whsec_x' / 'Token: re_x' / 'Key: re_x' -> masked until revealed
// one predicate for every surface (detail grid, list cells, text lines, JSON keys), any key spelling
const isSecretKey = k => /secret|token|password|private[\s_-]?key|api[\s_-]?key|^key$/i.test(String(k).trim())
const LABEL_LINE = /^(\s*-?\s*([A-Za-z][A-Za-z0-9 ()/_.-]{0,40}?)\s*:\s*)(\S.*)$/gm
const JSON_PAIR = /("([^"\\]{1,80})"\s*:\s*)"(?:[^"\\]|\\.)*"/g
const maskSecrets = text => String(text)
  .replace(LABEL_LINE, (m, head, label) => (isSecretKey(label) ? head + '••••••••' : m))
  .replace(JSON_PAIR, (m, head, key) => (isSecretKey(key) ? head + '"••••••••"' : m))
const shownValue = (k, v) => (isSecretKey(k) ? '••••••••' : String(v ?? ''))

function ResultText({ text }) {
  const t = usePluginI18n(PLUGIN_ID)
  const [show, setShow] = useState(false)
  const raw = typeof text === 'string' ? text : JSON.stringify(text, null, 2)
  const secret = maskSecrets(raw) !== raw
  return jsxs('div', { style: { display: 'grid', gap: 6 }, children: [
    secret ? jsx('div', { children: jsx(Button, { variant: 'outline', size: 'sm', onClick: () => setShow(!show), children: show ? t('res.hideSecrets') : t('res.showSecrets') }) }) : null,
    jsx('pre', { style: RESULT_STYLE, children: show || !secret ? raw : maskSecrets(raw) })
  ] })
}

// the remote MCP wraps user-supplied strings in <untrusted-data> markers; the UI renders text only
const UNTRUSTED = /<\/?untrusted-data>/g
const snakeKey = k => k.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')

// MCP text -> records. Shape a: '- K: v | K: v' per line. Shape b: 'Key: value' blocks; a new record
// starts when a key repeats or after a blank line. Header lines ('Found 3 contacts:') carry no value.
function parseRecords(text) {
  const rows = []
  let cur = null
  const flush = () => { if (cur && Object.keys(cur).length) rows.push(cur); cur = null }
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim()
    if (!line) { flush(); continue }
    if (line.startsWith('- ') && line.includes(' | ')) {
      flush()
      const rec = {}
      for (const part of line.slice(2).split(' | ')) {
        const i = part.indexOf(':')
        if (i > 0) rec[snakeKey(part.slice(0, i))] = part.slice(i + 1).replace(UNTRUSTED, '').trim()
      }
      rows.push(rec)
      continue
    }
    const m = /^-?\s*([A-Za-z][A-Za-z0-9 ()/_.-]{0,40}):\s+(.+)$/.exec(line)
    if (!m) continue
    const k = snakeKey(m[1])
    if (cur && k in cur) flush()
    if (!cur) cur = {}
    cur[k] = m[2].replace(UNTRUSTED, '').trim()
  }
  flush()
  return rows
}

const recordId = r => r.id || r[Object.keys(r).find(k => k.endsWith('_id')) || ''] || ''

// the schema's id parameter for a row: 'id' or the first '...Id' that is not the parent's
function idParam(schema, parentArg) {
  const props = Object.keys((schema && schema.properties) || {})
  const req = new Set((schema && schema.required) || [])
  const cands = props.filter(p => p !== parentArg && (p === 'id' || /Id$/.test(p)))
  return cands.find(p => req.has(p)) || cands[0] || ''
}

const RES_GROUPS = [
  { id: 'mail', tabs: ['inboxes', 'sent', 'received', 'inbox-settings', 'inbox-drafts', 'inbox-labels'] },
  { id: 'audience', tabs: ['contacts', 'segments', 'topics', 'contact-properties', 'contact-imports'] },
  { id: 'marketing', tabs: ['broadcasts', 'templates', 'automations', 'events'] },
  { id: 'settings', tabs: ['domains', 'webhooks', 'api-keys', 'suppressions', 'logs', 'oauth-grants', 'usage', 'more'] },
  { id: 'all', tabs: ['all'] }
]

const PARENT_INBOX = { list: 'list-inboxes', arg: 'inboxId' }
const RESOURCES = {
  'inbox-settings': { list: 'list-inboxes', get: 'get-inbox', tools: ['create-inbox', 'update-inbox', 'remove-inbox', 'get-inbox-agent', 'update-inbox-agent', 'send-new-inbox-email'] },
  'inbox-drafts': { parent: PARENT_INBOX, list: 'list-inbox-drafts', get: 'get-inbox-draft', tools: ['create-inbox-draft', 'update-inbox-draft', 'send-inbox-draft', 'remove-inbox-draft'] },
  'inbox-labels': { parent: PARENT_INBOX, list: 'list-inbox-labels', tools: ['create-inbox-label', 'update-inbox-label', 'remove-inbox-label'] },
  contacts: { list: 'list-contacts', get: 'get-contact', alias: ['contactId'], tools: ['create-contact', 'update-contact', 'remove-contact', 'list-contact-segments', 'add-contact-to-segment', 'remove-contact-from-segment', 'list-contact-topics', 'update-contact-topics'] },
  segments: { list: 'list-segments', get: 'get-segment', tools: ['create-segment', 'update-segment', 'remove-segment'] },
  topics: { list: 'list-topics', get: 'get-topic', tools: ['create-topic', 'update-topic', 'remove-topic'] },
  'contact-properties': { list: 'list-contact-properties', get: 'get-contact-property', tools: ['create-contact-property', 'update-contact-property', 'remove-contact-property'] },
  'contact-imports': { list: 'list-contact-imports', get: 'get-contact-import', tools: ['create-contact-import'] },
  broadcasts: { list: 'list-broadcasts', get: 'get-broadcast', tools: ['create-broadcast', 'compose-broadcast', 'update-broadcast', 'send-broadcast', 'cancel-broadcast', 'duplicate-broadcast', 'remove-broadcast', 'list-broadcast-recipients', 'list-broadcast-clicked-links'] },
  templates: { list: 'list-templates', get: 'get-template', tools: ['create-template', 'compose-template', 'update-template', 'publish-template', 'duplicate-template', 'remove-template', 'get-tiptap-json-content', 'connect-to-editor', 'disconnect-from-editor'] },
  automations: { list: 'get-automation', get: 'get-automation', alias: ['automationId'], tools: ['create-automation', 'update-automation', 'update-automation-step', 'duplicate-automation', 'get-automation-runs', 'stop-automation', 'cancel-automation-run', 'retry-automation-run', 'remove-automation'] },
  events: { idArg: '', tools: ['send-event', 'manage-events'] },
  domains: { list: 'list-domains', get: 'get-domain', tools: ['create-domain', 'update-domain', 'verify-domain', 'get-domain-connect-link', 'enable-forge', 'create-domain-claim', 'get-domain-claim', 'verify-domain-claim', 'remove-domain'] },
  webhooks: { list: 'list-webhooks', get: 'get-webhook', tools: ['create-webhook', 'update-webhook', 'list-webhook-events', 'get-webhook-event', 'replay-webhook-event', 'list-webhook-event-attempts', 'rotate-webhook-signing-secret', 'remove-webhook'] },
  'api-keys': { list: 'list-api-keys', idArg: 'id', tools: ['create-api-key', 'update-api-key', 'remove-api-key'] },
  suppressions: { list: 'list-suppressions', get: 'get-suppression', idArg: 'idOrEmail', tools: ['add-suppression', 'batch-add-suppressions', 'remove-suppression', 'batch-remove-suppressions'] },
  logs: { list: 'list-logs', get: 'get-log', tools: [] },
  'oauth-grants': { list: 'list-oauth-grants', tools: ['revoke-oauth-grant'] },
  usage: { auto: 'get-usage', tools: [] },
  more: { idArg: '', tools: ['create-file-upload', 'get-file-upload', 'list-resources', 'read-resource', 'submit-feedback'] }
}
const BUILTIN_TABS = { sent: 'list-emails', received: 'list-received-emails', inboxes: 'list-inboxes', all: null }
const resourceTools = res => [res.list, res.get, res.auto, ...(res.tools || [])].filter(Boolean)
// the tools a tab needs; an empty list means it always works (Sent/Received use the bridge routes)
const tabTools = tab => tab in BUILTIN_TABS ? (tab === 'inboxes' ? ['list-inboxes'] : []) : resourceTools(RESOURCES[tab])
const tabAvailable = (tab, byName) => tab in BUILTIN_TABS
  ? (BUILTIN_TABS[tab] === null || tab === 'sent' || tab === 'received' || !!byName[BUILTIN_TABS[tab]])
  : resourceTools(RESOURCES[tab]).some(n => byName[n])

// Buttons for the given tools; a row-level tool gets the row's ids prefilled. Read-only tools whose
// required params are all prefilled run at once; everything else opens the confirm-gated ToolForm.
function ToolActions({ names, initial }) {
  const t = usePluginI18n(PLUGIN_ID)
  const byName = useContext(ToolsContext)
  const [picked, setPicked] = useState(null)
  const [quick, setQuick] = useState(null)
  const tools = names.map(n => byName[n]).filter(Boolean)
  async function run(tool) {
    const req = ((tool.schema && tool.schema.required) || []).filter(k => !CLIENT_PARAMS.has(k))
    if (tool.read_only && req.every(k => initial && initial[k] !== undefined && initial[k] !== '')) {
      setPicked(null)
      setQuick({ name: tool.tool, text: null })
      const args = {}
      for (const k of Object.keys((tool.schema && tool.schema.properties) || {})) if (initial[k] !== undefined) args[k] = initial[k]
      const r = await api('/call', { tool: tool.tool, args: withContext(tool.schema, args), confirm: false }).catch(e => ({ ok: false, error: String(e.message || e) }))
      setQuick({ name: tool.tool, text: r && r.ok ? r.result : apiError(r, t), error: !(r && r.ok) })
      return
    }
    setQuick(null)
    setPicked(tool)
  }
  if (!tools.length) return null
  return jsxs('div', { style: { display: 'grid', gap: 10 }, children: [
    jsx('div', { role: 'toolbar', style: { display: 'flex', gap: 8, flexWrap: 'wrap' }, children: tools.map(tool => jsx(Button, {
      size: 'sm',
      variant: tool.destructive ? 'destructive' : picked && picked.tool === tool.tool ? 'secondary' : 'outline',
      onClick: () => run(tool),
      children: toolLabel(t, tool.tool)
    }, tool.tool)) }),
    quick ? jsx(Section, { title: toolLabel(t, quick.name), children: quick.text === null ? jsx(EmptyState, { title: t('res.loading') }) : quick.error ? jsx(ErrorState, { title: quick.text }) : jsx(ResultText, { text: quick.text }) }) : null,
    picked ? jsx(Section, { title: toolLabel(t, picked.tool), actions: [jsx(Button, { variant: 'ghost', size: 'xs', onClick: () => setPicked(null), children: t('res.close') }, 'x')], children: jsx(ToolForm, { tool: picked, initial: initial || {} }, picked.tool + JSON.stringify(initial || {})) }) : null
  ] })
}

function ResourceView({ id }) {
  const t = usePluginI18n(PLUGIN_ID)
  const byName = useContext(ToolsContext)
  const res = RESOURCES[id]
  const listTool = res.list && byName[res.list]
  const [parents, setParents] = useState(null)
  const [parentId, setParentId] = useState('')
  const [rows, setRows] = useState(null)
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const [cursor, setCursor] = useState({})
  const [open, setOpen] = useState(null)
  const [detail, setDetail] = useState(null)
  const [nonce, setNonce] = useState(0)
  const listProps = (listTool && listTool.schema && listTool.schema.properties) || {}

  useEffect(() => {
    if (!res.parent) return
    api('/call', { tool: res.parent.list, args: {}, confirm: false }).then(r => {
      const list = r && r.ok ? parseRecords(r.result) : []
      setParents(list)
      if (list.length) setParentId(recordId(list[0]))
    }).catch(() => setParents([]))
  }, [id])

  useEffect(() => {
    if (!res.list && !res.auto) return
    if (res.parent && !parentId) return
    let live = true
    setErr(''); setRows(null); setText('')
    const tool = res.list || res.auto
    const args = {}
    if (res.parent) args[res.parent.arg] = parentId
    if ('limit' in listProps) args.limit = 25
    if (cursor.after && 'after' in listProps) args.after = cursor.after
    if (cursor.before && 'before' in listProps) args.before = cursor.before
    api('/call', { tool, args: withContext(byName[tool] && byName[tool].schema, args), confirm: false }).then(r => {
      if (!live) return
      if (!r || r.ok !== true) { setErr(apiError(r, t)); setRows([]); return }
      const body = typeof r.result === 'string' ? r.result : JSON.stringify(r.result, null, 2)
      setText(body)
      setRows(res.list ? parseRecords(body).filter(rec => recordId(rec)) : [])
    }).catch(e => { if (live) { setErr(String(e.message || e)); setRows([]) } })
    return () => { live = false }
  }, [id, parentId, cursor.after, cursor.before, nonce, !!listTool])

  const parentArg = res.parent ? res.parent.arg : ''
  const getTool = res.get && byName[res.get]
  const rowIdArg = 'idArg' in res ? res.idArg : getTool ? idParam(getTool.schema, parentArg)
    : idParam(((res.tools || []).map(n => byName[n]).find(x => x && idParam(x.schema, parentArg)) || {}).schema, parentArg)
  const rowKeys = [rowIdArg, ...(res.alias || [])].filter(Boolean)
  const rowTools = (res.tools || []).filter(n => byName[n] && rowKeys.some(k => ((byName[n].schema && byName[n].schema.properties) || {})[k]))
  const collectionTools = (res.tools || []).filter(n => byName[n] && !rowTools.includes(n))
  const base = parentArg ? { [parentArg]: parentId } : {}

  async function openRow(rec) {
    setOpen(rec); setDetail(null)
    if (!getTool) return
    const r = await api('/call', { tool: res.get, args: withContext(getTool.schema, { ...base, [rowIdArg]: recordId(rec) }), confirm: false }).catch(e => ({ ok: false, error: String(e.message || e) }))
    setDetail(r && r.ok ? { text: typeof r.result === 'string' ? r.result : JSON.stringify(r.result, null, 2) } : { error: apiError(r, t) })
  }

  if (open) {
    const fields = detail && detail.text ? (parseRecords(detail.text)[0] || {}) : open
    return jsxs('div', { style: { display: 'grid', gap: 14 }, children: [
      jsxs('div', { role: 'toolbar', style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', paddingBottom: 10, borderBottom: '1px solid var(--color-border)' }, children: [
        jsx(Button, { variant: 'outline', size: 'sm', onClick: () => { setOpen(null); setNonce(nonce + 1) }, children: '← ' + t('res.back') }),
        jsx('h2', { style: { margin: 0, fontSize: 18, overflowWrap: 'anywhere' }, children: open.name || open.email || open.subject || recordId(open) }),
        jsx(CopyButton, { text: recordId(open), label: t('res.copyId') })
      ] }),
      jsx(Section, { title: t('res.actions'), children: jsx(ToolActions, { names: rowTools, initial: { ...base, ...Object.fromEntries(rowKeys.map(k => [k, recordId(open)])) } }) }),
      jsx(Section, { title: t('res.details'), children: detail && detail.error ? jsx(ErrorState, { title: detail.error }) : jsxs('div', { style: { display: 'grid', gap: 12 }, children: [
        jsx('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }, children: Object.entries(fields).map(([k, v]) => jsxs('div', { style: { display: 'grid', gap: 2, padding: 10, border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', minWidth: 0 }, children: [
          jsx('span', { style: LABEL, children: k.replace(/_/g, ' ') }),
          jsx('span', { style: { overflowWrap: 'anywhere' }, children: shownValue(k, v) })
        ] }, k)) }),
        detail && detail.text ? jsx(ResultText, { text: detail.text }) : getTool ? jsx(EmptyState, { title: t('res.loading') }) : null
      ] }) })
    ] })
  }

  const cols = rows && rows.length ? Object.keys(rows[0]).filter(k => k !== 'id').slice(0, 4) : []
  return jsxs('div', { style: { display: 'grid', gap: 12, alignContent: 'start' }, children: [
    res.parent ? (parents === null ? jsx(EmptyState, { title: t('res.loading') })
      : parents.length ? jsx(SegmentedControl, { sizing: 'content', value: parentId, onChange: v => { setParentId(v); setCursor({}) }, options: parents.map(p => ({ id: recordId(p), label: p.email_address || p.name || recordId(p) })) })
      : jsx(EmptyState, { title: t('res.noParent') })) : null,
    collectionTools.length ? jsx(Section, { title: t('res.actions'), children: jsx(ToolActions, { names: collectionTools, initial: base }) }) : null,
    jsxs('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }, children: [
      res.list || res.auto ? jsx(Button, { variant: 'outline', size: 'sm', onClick: () => setNonce(nonce + 1), children: t('res.refresh') }) : null,
      'before' in listProps ? jsx(Button, { variant: 'outline', size: 'sm', disabled: !rows || !rows.length || !(cursor.after || cursor.before), onClick: () => setCursor({ before: recordId(rows[0]) }), children: t('res.prev') }) : null,
      'after' in listProps ? jsx(Button, { variant: 'outline', size: 'sm', disabled: !rows || rows.length < 25, onClick: () => setCursor({ after: recordId(rows[rows.length - 1]) }), children: t('res.next') }) : null
    ] }),
    err ? jsx(ErrorState, { title: err }) : null,
    (res.list || res.auto) && rows === null && !err ? jsx(EmptyState, { title: t('res.loading') }) : null,
    res.auto && text ? jsx(ResultText, { text }) : null,
    // 'Found 3 domains:' with no rows = the backend cut the list off after its summary line 
    res.list && rows && !rows.length && !err && /^\s*Found\s+[1-9]\d*\b/.test(text) ? jsx(ErrorState, { title: t('res.truncated', maskSecrets(text.trim().split('\n')[0])) }) : null,
    res.list && rows && !rows.length && !err && !/^\s*Found\s+[1-9]\d*\b/.test(text) ? jsx(EmptyState, { title: text && !/^\s*$/.test(text) && parseRecords(text).length === 0 ? maskSecrets(text.trim().split('\n')[0]) : t('res.empty') }) : null,
    rows && rows.length ? jsx('div', { style: { border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', overflow: 'auto' }, children: jsxs('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 13 }, children: [
      jsx('thead', { children: jsx('tr', { children: [...cols, 'id'].map(c => jsx('th', { scope: 'col', style: { ...LABEL, color: 'var(--color-foreground)', textAlign: 'left', fontWeight: 700, padding: '10px 12px', background: TINT(12, 'var(--color-card)'), borderBottom: '2px solid var(--color-border)' }, children: c.replace(/_/g, ' ') }, c)) }) }),
      jsx('tbody', { children: rows.map((rec, i) => jsx('tr', {
        tabIndex: 0,
        'aria-label': String(rec[cols[0]] || recordId(rec)),
        onClick: () => openRow(rec),
        onKeyDown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openRow(rec) } },
        style: { cursor: 'pointer', background: i % 2 ? TINT(5) : 'transparent', borderTop: '1px solid var(--color-border)' },
        children: [...cols, 'id'].map(c => jsx('td', { style: { padding: '10px 12px', overflowWrap: 'anywhere', ...(c === 'id' ? MUTED : {}) }, children: c === 'id' ? recordId(rec) : shownValue(c, rec[c]) }, c))
      }, recordId(rec) + ':' + i)) })
    ] }) }) : null
  ] })
}

function Workspace({ account, backend }) {
  const t = usePluginI18n(PLUGIN_ID)
  const [group, setGroup] = useState('mail')
  const [tab, setTab] = useState('inboxes')
  const [tools, setTools] = useState(null)
  const [toolsErr, setToolsErr] = useState('')
  // tool schemas drive the resource tabs and every form: fetch in the background, never block Mail
  useEffect(() => {
    api('/tools')
      .then(r => { if (r && r.ok) setTools(r.tools || []); else { setToolsErr(apiError(r, t)); setTools([]) } })
      .catch(e => { setToolsErr(String(e.message || e)); setTools([]) })
  }, [])
  const byName = Object.fromEntries((tools || []).map(x => [x.tool, x]))
  const tabs = RES_GROUPS.find(x => x.id === group).tabs
  const active = tabs.includes(tab) ? tab : tabs[0]
  const pickGroup = g => { setGroup(g); setTab(RES_GROUPS.find(x => x.id === g).tabs[0]) }
  const ready = id => tools !== null && tabAvailable(id, byName)
  const navButton = (value, label, on, onClick) => jsx(Button, { variant: on ? 'default' : 'outline', size: 'sm', 'aria-pressed': on, onClick, children: label }, value)
  // a tab whose tools the current MCP does not offer says why instead of disappearing
  const unavailable = id => {
    if (toolsErr) return jsx(ErrorState, { title: t('res.toolsFailed', toolsErr) })
    const missing = tabTools(id).filter(n => !byName[n])
    return jsx(ErrorState, { title: t('res.unavailable', t('tabs.' + id), backend ? t('res.backend.' + backend) : t('res.backend.unknown'), missing.join(', ')) })
  }
  // Mail views start at once (optimistic); the tool list only gates the schema-driven tabs
  const view = active === 'sent' || active === 'received' ? jsx(MailView, { kind: active }, active)
    : active === 'inboxes' && tools === null ? jsx(InboxView, {}, 'inboxes')
      : tools === null ? jsx(EmptyState, { title: t('workspace.loading') })
      : !ready(active) ? unavailable(active)
        : active === 'all' ? jsx(AllTools, { tools })
          : active === 'inboxes' ? jsx(InboxView, {}, 'inboxes')
            : jsx(ResourceView, { id: active }, active)
  return jsx(ToolsContext.Provider, { value: byName, children: jsxs('div', { style: { padding: 16, display: 'grid', gap: 12, alignContent: 'start' }, children: [
    jsxs('div', { style: { display: 'flex', gap: 8, alignItems: 'center' }, children: [
      jsx('h2', { children: t('page.title') }),
      account ? jsx(Badge, { children: account }) : null,
      Array.isArray(tools) ? jsx(Badge, { children: t('workspace.tools', tools.length) }) : null
    ] }),
    jsx('div', { role: 'tablist', 'aria-label': t('res.groupsLabel'), style: { display: 'flex', gap: 8, flexWrap: 'wrap' }, children: RES_GROUPS.map(g => navButton(g.id, t('groups.' + g.id), g.id === group, () => pickGroup(g.id))) }),
    tabs.length > 1 ? jsx('div', { role: 'tablist', 'aria-label': t('groups.' + group), style: { display: 'flex', gap: 6, flexWrap: 'wrap', paddingBottom: 8, borderBottom: '1px solid var(--color-border)' }, children: tabs.map(id => jsx(Button, {
      variant: id === active ? 'secondary' : 'ghost', size: 'sm', 'aria-pressed': id === active, onClick: () => setTab(id),
      style: tools !== null && !ready(id) ? { opacity: 0.55 } : undefined,
      children: t('tabs.' + id)
    }, id)) }) : null,
    view
  ] }) })
}


// ---- Sent / Received mail views (GET /emails, GET /emails/<id>) ----

let osApi = null
const PAGE_SIZE = 25
const RECENT_SIZE = 100  // MCP max per list call; the 'latest 100' scope filters across one such page

// created_at "2026-12-19 03:05:04.402000+00" within [from, to] (YYYY-MM-DD, local days, inclusive)
function inRange(raw, from, to) {
  if (!from && !to) return true
  const shown = formatDate(raw)  // DD-MM-YYYY HH:MM:SS in local time
  const m = /^(\d{2})-(\d{2})-(\d{4})/.exec(shown)
  if (!m) return false
  const day = `${m[3]}-${m[2]}-${m[1]}`
  return (!from || day >= from) && (!to || day <= to)
}
const CELL = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 0 }
const MUTED = { color: 'var(--color-muted-foreground)', fontSize: 12 }
const LABEL = { ...MUTED, textTransform: 'uppercase', letterSpacing: 0.4, fontSize: 11 }
// theme-relative tints: a share of the foreground over the surface, readable in dark and light themes
const TINT = (pct, base = 'transparent') => `color-mix(in srgb, var(--color-foreground) ${pct}%, ${base})`
const MONO = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }
const RESEND_EMAIL_URL = id => `https://resend.com/emails/${encodeURIComponent(id)}`
const RESEND_LOGS_URL = 'https://resend.com/logs'
const FIELD = 'mail.fields.'
// event order of the Resend email lifecycle; counts come from get-email-metrics
const EVENT_ORDER = 'sent delivered delivery_delayed opened clicked bounced complained suppressed unsubscribed failed'.split(' ')

const party = (item, kind) => (kind === 'received' ? item.from : item.to) || item.to || item.from || ''
const matches = (item, needle) => !needle || 'from to subject'.split(' ').some(k => String(item[k] || '').toLowerCase().includes(needle))
const pad = n => String(n).padStart(2, '0')

// "2026-12-19 03:05:04.402000+00" -> "19-12-2026 04:05:04" in the local time zone
function formatDate(raw) {
  if (!raw) return ''
  const iso = String(raw).trim().replace(' ', 'T').replace(/(\.\d{3})\d*/, '$1').replace(/([+-]\d{2})$/, '$1:00')
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(raw)
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// first http(s) URL in the text, without trailing sentence/markdown punctuation
const firstUrl = text => (String(text || '').match(/https?:\/\/[^\s"'<>]+/) || [''])[0].replace(/[.,;:!?)\]]+$/, '')

function openExternal(url) {
  if (osApi) osApi.openExternal(url)
}

// copy with the app's own CopyButton + a success toast through the host
function Copy({ text, label, t }) {
  if (!text) return null
  return jsx(CopyButton, {
    appearance: 'icon',
    text: String(text),
    label: t('mail.copyLabel', label),
    stopPropagation: true,
    onCopied: () => host.notify({ kind: 'success', message: t('mail.copied', label) })
  })
}

function CopyField({ label, value, t, mono }) {
  return jsxs('div', { style: { display: 'grid', gap: 4, minWidth: 0 }, children: [
    jsx('span', { style: LABEL, children: label }),
    jsxs('div', { style: { display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }, children: [
      jsx('span', { title: String(value || ''), style: { ...(mono ? MONO : {}), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }, children: value || '—' }),
      jsx(Copy, { text: value, label, t })
    ] })
  ] })
}

// email HTML runs in a script-less sandbox; the CSP blocks remote images (tracking pixels) until allowed
function emailDoc(html, remote) {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src data: cid:${remote ? ' https:' : ''}`
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>html{background:Canvas;color:CanvasText}</style></head><body>${html}</body></html>`
}

// ---- Compose / send (send-email over the MCP, confirm-gated) ----

const ADDRESS = /^(?:[^<>@\s]+\s*<\s*[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+\s*>|[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+)$/
const splitAddresses = raw => String(raw || '').split(/[,;\n]/).map(s => s.trim()).filter(Boolean)
const newKey = () => (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function' ? globalThis.crypto.randomUUID() : `rm-${Date.now()}-${Math.random().toString(36).slice(2)}`)
let lastFrom = ''
// last path segment of an attachment URL; a malformed %-escape falls back to the raw segment
const fileName = u => {
  const seg = u.split(/[?#]/)[0].split('/').pop() || 'attachment'
  try { return decodeURIComponent(seg) } catch { return seg }
}

// returns { args } or { error } — args are exactly the send-email schema fields
function buildSendArgs(v, t, key, inbox) {
  const lists = {}
  for (const k of ['to', 'cc', 'bcc', 'replyTo']) {
    const list = splitAddresses(v[k])
    const bad = list.find(a => !ADDRESS.test(a))
    if (bad) return { error: t('compose.badAddress', bad) }
    lists[k] = list
  }
  if (!inbox && !v.sender.trim()) return { error: t('compose.required', t('compose.sender')) }
  if (!inbox && !ADDRESS.test(v.sender.trim())) return { error: t('compose.badAddress', v.sender.trim()) }
  if (!lists.to.length) return { error: t('compose.required', t('compose.to')) }
  if (lists.to.length > 50) return { error: t('compose.tooMany') }
  if (!v.subject.trim()) return { error: t('compose.required', t('compose.subject')) }
  if (/[\r\n]/.test(v.subject) || /[\r\n]/.test(v.scheduledAt)) return { error: t('compose.newline') }
  if (!v.text.trim()) return { error: t('compose.required', t('compose.text')) }
  const args = inbox
    ? { inboxId: inbox.id, to: lists.to, subject: v.subject.trim(), text: v.text, idempotencyKey: key }
    : { from: v.sender.trim(), to: lists.to, subject: v.subject.trim(), text: v.text, idempotencyKey: key }
  if (v.html.trim()) args.html = v.html
  for (const k of inbox ? ['cc', 'bcc'] : ['cc', 'bcc', 'replyTo']) if (lists[k].length) args[k] = lists[k]
  if (!inbox && v.scheduledAt.trim()) args.scheduledAt = v.scheduledAt.trim()
  const urls = splitAddresses(v.attachments)
  const badUrl = urls.find(u => !/^https:\/\/\S+$/.test(u))
  if (badUrl) return { error: t('compose.badUrl', badUrl) }
  if (urls.length) args.attachments = urls.map(u => ({ url: u, filename: fileName(u) }))
  return { args }
}

// inbox (optional): { id, email_address } -> sends from that inbox and starts a thread there
function Compose({ onClose, onSent, inbox }) {
  const t = usePluginI18n(PLUGIN_ID)
  const [v, setV] = useState({ sender: lastFrom, to: '', cc: '', bcc: '', replyTo: '', subject: '', text: '', html: '', scheduledAt: '', attachments: '' })
  const [err, setErr] = useState('')
  const [confirming, setConfirming] = useState(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(false)
  // idempotency key = one exact payload: kept for a retry of the same draft, rotated on any edit
  // (Resend rejects a reused key with a different body)
  const keyRef = useRef(newKey())
  const busyRef = useRef(false)
  const set = k => e => { keyRef.current = newKey(); setV({ ...v, [k]: e.target.value }) }
  const field = (k, opts = {}) => jsxs('div', { style: { display: 'grid', gap: 4, minWidth: 0 }, children: [
    jsx('label', { htmlFor: `resend-compose-${k}`, style: LABEL, children: t('compose.' + k) + (opts.required ? ' *' : '') }),
    opts.area
      ? jsx(Textarea, { id: `resend-compose-${k}`, rows: opts.rows || 6, value: v[k], placeholder: opts.placeholder || '', onChange: set(k) })
      : jsx(Input, { id: `resend-compose-${k}`, type: 'text', value: v[k], placeholder: opts.placeholder || '', onChange: set(k) }),
    opts.hint ? jsx('span', { style: MUTED, children: opts.hint }) : null
  ] })
  function review() {
    const out = buildSendArgs(v, t, keyRef.current, inbox)
    if (out.error) { setErr(out.error); return }
    setErr('')
    setConfirming(out.args)
  }
  async function send() {
    const args = confirming
    setConfirming(null)
    if (!args || busyRef.current) return  // ref lock: two confirms before a re-render cannot both send
    busyRef.current = true
    setBusy(true)
    try {
      const r = await api('/call', { tool: inbox ? 'send-new-inbox-email' : 'send-email', args, confirm: true })
      if (!r || r.ok !== true) { setErr(apiError(r, t)); return }
      if (!inbox) lastFrom = args.from
      const raw = typeof r.result === 'string' ? r.result
        : r.result && typeof r.result.data === 'string' ? r.result.data : JSON.stringify(r.result)
      const id = (raw.match(/"id"\s*:\s*"([^"]+)"/) || raw.match(/Email ID:\s*(\S+)/) || [])[1]
      host.notify({ kind: 'success', message: id ? t('compose.sentId', id) : t('compose.sent') })
      onSent()
    } catch (e) { setErr(String(e.message || e)) } finally { busyRef.current = false; setBusy(false) }
  }
  const grid2 = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }
  return jsxs('div', { style: { display: 'grid', gap: 14, alignContent: 'start' }, children: [
    jsxs('div', { role: 'toolbar', style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', paddingBottom: 10, borderBottom: '1px solid var(--color-border)' }, children: [
      jsx(Button, { variant: 'outline', size: 'sm', onClick: onClose, children: '← ' + t('mail.back') }),
      jsx('h2', { style: { fontSize: 18, fontWeight: 650, margin: 0 }, children: inbox ? t('compose.titleFrom', inbox.email_address) : t('compose.title') }),
      jsxs('div', { style: { marginLeft: 'auto', display: 'flex', gap: 8 }, children: [
        jsx(Button, { variant: 'outline', size: 'sm', onClick: onClose, children: t('mail.cancel') }),
        jsx(Button, { variant: 'default', size: 'sm', disabled: busy, onClick: review, children: busy ? t('compose.sending') : t('compose.send') })
      ] })
    ] }),
    err ? jsx(ErrorState, { title: err }) : null,
    jsx(Section, { title: t('compose.envelope'), children: [
      jsx('div', { style: grid2, children: [
        inbox ? null : jsx('div', { children: field('sender', { required: true, placeholder: 'Name <you@your-domain.com>', hint: t('compose.fromHint') }) }, 'sender'),
        jsx('div', { children: field('to', { required: true, placeholder: 'a@example.com, b@example.com', hint: t('compose.listHint') }) }, 'to')
      ] }, 'row1'),
      jsx('div', { style: grid2, children: [
        jsx('div', { children: field('cc') }, 'cc'),
        jsx('div', { children: field('bcc') }, 'bcc'),
        inbox ? null : jsx('div', { children: field('replyTo') }, 'replyTo')
      ] }, 'row2'),
      jsx('div', { children: field('subject', { required: true }) }, 'subject')
    ] }),
    jsx(Section, {
      title: t('compose.body'),
      actions: v.html.trim() ? [jsx(Button, { variant: 'outline', size: 'xs', onClick: () => setPreview(!preview), children: preview ? t('compose.edit') : t('compose.preview') }, 'pv')] : null,
      children: preview && v.html.trim()
        ? jsx('iframe', { title: 'preview', sandbox: '', srcDoc: emailDoc(v.html, false), style: { width: '100%', minHeight: 360, border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', colorScheme: 'light' } })
        : [
          jsx('div', { children: field('text', { required: true, area: true, rows: 8 }) }, 'text'),
          jsx('div', { children: field('html', { area: true, rows: 8, placeholder: '<p>…</p>', hint: t('compose.htmlHint') }) }, 'html')
        ]
    }),
    inbox ? null : jsx(Section, { title: t('compose.options'), children: jsx('div', { style: grid2, children: [
      jsx('div', { children: field('scheduledAt', { placeholder: t('compose.schedulePlaceholder'), hint: t('compose.scheduleHint') }) }, 'sched'),
      jsx('div', { children: field('attachments', { area: true, rows: 3, placeholder: 'https://…/file.pdf', hint: t('compose.attachHint') }) }, 'att')
    ] }) }),
    jsx(ConfirmDialog, {
      open: !!confirming,
      title: t('compose.confirmTitle'),
      description: confirming ? t('compose.confirmBody', confirming.to.length, confirming.subject, confirming.from || (inbox && inbox.email_address)) : '',
      confirmLabel: t('compose.send'),
      cancelLabel: t('mail.cancel'),
      onClose: () => setConfirming(null),
      onConfirm: send
    })
  ] })
}

function MailView({ kind }) {
  const t = usePluginI18n(PLUGIN_ID)
  const [page, setPage] = useState({ n: 1, cursor: {} })
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [open, setOpen] = useState(null)
  const [hover, setHover] = useState(-1)
  const [composing, setComposing] = useState(false)
  // client-side filters: the MCP list tools only page (limit/after/before), they cannot filter
  const [scope, setScope] = useState('page')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [flag, setFlag] = useState(false)
  const loadSeq = useRef(0)
  const load = useCallback(async cursor => {
    const seq = ++loadSeq.current  // a slower, older page must not overwrite a newer one
    setErr('')
    setData(null)
    const qs = new URLSearchParams({ kind, limit: String(scope === 'recent' ? RECENT_SIZE : PAGE_SIZE) })
    if (cursor.after) qs.set('after', cursor.after)
    if (cursor.before) qs.set('before', cursor.before)
    try {
      const r = await api('/emails?' + qs.toString())
      if (seq !== loadSeq.current) return
      if (!r || r.ok !== true) setErr(apiError(r, t))
      else setData(r)
    } catch (e) { if (seq === loadSeq.current) setErr(String(e.message || e)) }
  }, [kind, scope])
  useEffect(() => { load(page.cursor) }, [page, load])
  if (open) return jsx(MailDetail, { kind, item: open, onBack: () => setOpen(null) })
  if (composing) return jsx(Compose, { onClose: () => setComposing(false), onSent: () => { setComposing(false); setPage({ n: 1, cursor: {} }) } })
  const items = (data && data.items) || []
  const statuses = [...new Set(items.map(i => i.status).filter(Boolean))]
  const needle = q.trim().toLowerCase()
  const shown = items.filter(i => matches(i, needle) && (status === 'all' || i.status === status)
    && inRange(i.created_at, dateFrom, dateTo)
    && (!flag || (kind === 'received' ? Number(i.attachments) > 0 : Boolean(i.scheduled_at))))
  const filtered = needle || status !== 'all' || dateFrom || dateTo || flag
  const clearFilters = () => { setQ(''); setStatus('all'); setDateFrom(''); setDateTo(''); setFlag(false) }
  const setScopeTo = v => { setScope(v); setPage({ n: 1, cursor: {} }) }
  const go = (n, cursor) => setPage({ n, cursor })
  const th = (label, width) => jsx('th', { scope: 'col', style: { ...LABEL, color: 'var(--color-foreground)', textAlign: 'left', fontWeight: 700, padding: '10px 12px', width, background: TINT(12, 'var(--color-card)'), borderBottom: '2px solid var(--color-border)', position: 'sticky', top: 0 }, children: label })
  const td = (children, extra) => jsx('td', { style: { padding: '10px 12px', verticalAlign: 'middle', ...extra }, children })
  const rowBg = i => (hover === i ? TINT(10) : i % 2 ? TINT(5) : 'transparent')
  const partyLabel = t('mail.cols.' + (kind === 'received' ? 'sender' : 'to'))
  return jsxs('div', { style: { display: 'grid', gap: 12, alignContent: 'start' }, children: [
    jsxs('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }, children: [
      jsx('div', { style: { flex: '1 1 260px', minWidth: 200 }, children: jsx(Input, { id: `resend-mail-filter-${kind}`, type: 'search', value: q, placeholder: t('mail.filter'), 'aria-label': t('mail.filter'), onChange: e => setQ(e.target.value) }) }),
      statuses.length > 1
        ? jsx(SegmentedControl, { sizing: 'content', value: status, onChange: setStatus, options: [{ id: 'all', label: t('mail.all') }, ...statuses.map(s => ({ id: s, label: s }))] })
        : null,
      jsx(SegmentedControl, { sizing: 'content', value: scope, onChange: setScopeTo, options: [{ id: 'page', label: t('mail.scopePage') }, { id: 'recent', label: t('mail.scopeRecent', RECENT_SIZE) }] }),
      jsx(Button, { variant: 'outline', onClick: () => load(page.cursor), children: t('mail.refresh') }),
      kind === 'sent' ? jsx(Button, { variant: 'default', onClick: () => setComposing(true), children: t('compose.new') }) : null
    ] }),
    jsxs('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }, children: [
      jsxs('div', { style: { display: 'grid', gap: 4 }, children: [
        jsx('label', { htmlFor: `resend-mail-from-${kind}`, style: LABEL, children: t('mail.dateFrom') }),
        jsx(Input, { id: `resend-mail-from-${kind}`, type: 'date', value: dateFrom, onChange: e => setDateFrom(e.target.value) })
      ] }),
      jsxs('div', { style: { display: 'grid', gap: 4 }, children: [
        jsx('label', { htmlFor: `resend-mail-to-${kind}`, style: LABEL, children: t('mail.dateTo') }),
        jsx(Input, { id: `resend-mail-to-${kind}`, type: 'date', value: dateTo, onChange: e => setDateTo(e.target.value) })
      ] }),
      jsxs('div', { style: { display: 'flex', gap: 6, alignItems: 'center', paddingBottom: 6 }, children: [
        jsx(Checkbox, { id: `resend-mail-flag-${kind}`, 'aria-label': t(kind === 'received' ? 'mail.withAttachments' : 'mail.scheduledOnly'), checked: flag, onCheckedChange: v => setFlag(v === true) }),
        jsx('label', { htmlFor: `resend-mail-flag-${kind}`, children: t(kind === 'received' ? 'mail.withAttachments' : 'mail.scheduledOnly') })
      ] }),
      filtered ? jsx(Button, { variant: 'ghost', size: 'sm', onClick: clearFilters, children: t('mail.clearFilters') }) : null,
      filtered && items.length ? jsx('span', { style: { ...MUTED, paddingBottom: 6 }, children: t('mail.matchCount', shown.length, items.length) }) : null
    ] }),
    jsx('div', { style: MUTED, children: t(scope === 'recent' ? 'mail.filterNoteRecent' : 'mail.filterNote', RECENT_SIZE) }),
    kind === 'sent' ? jsx(ToolActions, { names: ['send-batch-emails'], initial: {} }) : null,
    data && (data.warnings || []).length ? jsx('div', { style: MUTED, role: 'status', children: data.warnings.join(' · ') }) : null,
    err ? jsx(ErrorState, { title: err })
      : data === null ? jsx(EmptyState, { title: t('mail.loading') })
      : items.length === 0 ? jsx(EmptyState, { title: t('mail.empty') })
      : shown.length === 0 ? jsx(EmptyState, { title: t('mail.noMatch') })
      : jsx('div', { style: { border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', overflow: 'auto' }, children:
        jsxs('table', { style: { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 13 }, children: [
          jsx('thead', { children: jsxs('tr', { children: [
            th(t('mail.cols.subject')),
            th(partyLabel, '30%'),
            th(t('mail.cols.status'), 120),
            th(t('mail.cols.date'), 170)
          ] }) }),
          jsx('tbody', { children: shown.map((item, i) => jsxs('tr', {
            tabIndex: 0,
            'data-mail-id': item.id,
            onClick: () => setOpen(item),
            'aria-label': [item.subject || t('mail.noSubject'), party(item, kind), formatDate(item.created_at)].filter(Boolean).join(', '),
            // only keys aimed at the row itself open it; Enter on the inner copy button just copies
            onKeyDown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOpen(item) } },
            onMouseEnter: () => setHover(i),
            onMouseLeave: () => setHover(-1),
            style: { cursor: 'pointer', background: rowBg(i), borderTop: '1px solid var(--color-border)' },
            children: [
              td(item.subject || t('mail.noSubject'), { ...CELL, fontWeight: 500 }),
              td(jsxs('div', { style: { display: 'flex', gap: 4, alignItems: 'center', minWidth: 0 }, children: [
                jsx('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }, children: party(item, kind) }),
                jsx(Copy, { text: party(item, kind), label: partyLabel, t })
              ] }), { maxWidth: 0 }),
              td(item.status ? jsx(Badge, { children: item.status }) : null),
              td(formatDate(item.created_at), { ...MUTED, fontSize: 13, whiteSpace: 'nowrap' })
            ]
          }, item.id)) })
        ] }) }),
    jsxs('div', { style: { display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end' }, children: [
      scope === 'recent' ? null : jsx(Button, { variant: 'outline', size: 'sm', disabled: page.n <= 1 || !data || !data.prev_before, onClick: () => go(page.n - 1, { before: data.prev_before }), children: t('mail.prev') }),
      scope === 'recent' ? null : jsx('span', { style: MUTED, children: t('mail.page', page.n) }),
      scope === 'recent' ? null : jsx(Button, { variant: 'outline', size: 'sm', disabled: !data || !data.has_more || !data.next_after, onClick: () => go(page.n + 1, { after: data.next_after }), children: t('mail.next') })
    ] })
  ] })
}

// card with a tinted title bar: makes headers, actions and content visually distinct
function Section({ title, actions, children, role }) {
  return jsxs('section', { role, style: { border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', background: 'var(--color-card)', overflow: 'hidden' }, children: [
    jsxs('header', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '8px 12px', background: TINT(8, 'var(--color-card)'), borderBottom: '1px solid var(--color-border)' }, children: [
      jsx('h3', { style: { ...LABEL, color: 'var(--color-foreground)', fontWeight: 700, margin: 0 }, children: title }),
      actions ? jsx('div', { style: { marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }, children: actions }) : null
    ] }),
    jsx('div', { style: { padding: 12, display: 'grid', gap: 10 }, children })
  ] })
}

function MailEvents({ status, metrics, t }) {
  const counts = metrics && typeof metrics === 'object' ? metrics : {}
  const events = EVENT_ORDER.filter(k => Number(counts[k]) > 0).map(k => [k, Number(counts[k])])
  if (!events.length && status) events.push([status, null])
  return jsx(Section, { title: t('mail.events'), children: [
    events.length === 0 ? jsx('span', { style: MUTED, children: t('mail.noEvents') }, 'none') : jsx('div', {
      style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
      children: events.flatMap(([k, n], i) => [
        i ? jsx('span', { 'aria-hidden': 'true', style: { width: 24, height: 2, background: 'var(--color-border)' } }, k + ':line') : null,
        jsx(Badge, { children: n === null ? k : `${k.replace(/_/g, ' ')} × ${n}` }, k)
      ])
    }, 'chips'),
    jsx('span', { style: MUTED, children: t('mail.eventsNote') }, 'note')
  ] })
}

// email content with the HTML / text / raw switch; HTML runs in a script-less sandbox, remote images opt-in
function EmailBody({ html, text, raw, title }) {
  const t = usePluginI18n(PLUGIN_ID)
  const [view, setView] = useState('')
  const [remote, setRemote] = useState(false)
  const mode = view || (html ? 'html' : 'text')
  const bodyCopy = mode === 'html' ? html : mode === 'text' ? text : raw
  return jsx(Section, {
    title: t('mail.content'),
    actions: [
      jsx(SegmentedControl, { value: mode, onChange: setView, options: ['html', 'text', 'raw'].map(v => ({ id: v, label: t('mail.views.' + v) })) }, 'views'),
      mode === 'html' ? jsxs('div', { style: { display: 'flex', gap: 6, alignItems: 'center' }, children: [
        jsx(Checkbox, { id: 'resend-mail-remote', 'aria-label': t('mail.remote'), checked: remote, onCheckedChange: v => setRemote(v === true) }),
        jsx('label', { htmlFor: 'resend-mail-remote', children: t('mail.remote') })
      ] }, 'remote') : null,
      jsx(Copy, { text: bodyCopy, label: t('mail.views.' + mode), t }, 'copy')
    ],
    children: [
      mode === 'html' && !remote ? jsx('div', { style: MUTED, children: t('mail.remoteNote') }, 'note') : null,
      mode === 'html'
        ? (html
          ? jsx('iframe', { title: title || 'email', sandbox: '', srcDoc: emailDoc(html, remote), style: { width: '100%', minHeight: 420, border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', colorScheme: 'light' } }, 'html')
          : jsx(EmptyState, { title: t('mail.noHtml') }, 'nohtml'))
        : mode === 'text'
          ? (text ? jsx('pre', { style: RESULT_STYLE, children: text }, 'text') : jsx(EmptyState, { title: t('mail.noText') }, 'notext'))
          : jsx('pre', { style: RESULT_STYLE, children: raw || '' }, 'raw')
    ]
  })
}

function MailDetail({ kind, item, onBack }) {
  const t = usePluginI18n(PLUGIN_ID)
  const [detail, setDetail] = useState(null)
  const [err, setErr] = useState('')
  const [sharing, setSharing] = useState(false)
  const [shared, setShared] = useState('')
  useEffect(() => {
    let live = true
    api(`/emails/${encodeURIComponent(item.id)}?kind=${kind}`)
      .then(r => { if (!live) return; if (!r || r.ok !== true) setErr(apiError(r, t)); else setDetail(r) })
      .catch(e => { if (live) setErr(String(e.message || e)) })
    return () => { live = false }
  }, [item.id, kind])
  async function share() {
    setSharing(false)
    const r = await api('/call', { tool: 'share-email', args: { id: item.id }, confirm: true }).catch(e => ({ ok: false, error: String(e.message || e) }))
    if (!r || r.ok !== true) { setErr(apiError(r, t)); return }
    const raw = typeof r.result === 'string' ? r.result : JSON.stringify(r.result)
    setShared(firstUrl(raw) || raw)
  }
  const back = jsx(Button, { variant: 'outline', size: 'sm', onClick: onBack, children: '← ' + t('mail.back') })
  if (err) return jsxs('div', { style: { display: 'grid', gap: 12 }, children: [jsx('div', { children: back }), jsx(ErrorState, { title: err })] })
  if (!detail) return jsxs('div', { style: { display: 'grid', gap: 12 }, children: [jsx('div', { children: back }), jsx(EmptyState, { title: t('mail.loading') })] })
  const email = detail.email || {}
  const f = email.fields || {}
  const id = f.id || item.id
  const status = f.status || item.status
  const created = f.created || f.created_at || item.created_at
  const attachments = detail.attachments || []
  const metrics = detail.metrics && typeof detail.metrics === 'object' ? Object.entries(detail.metrics) : []
  const tile = { padding: '8px 10px', borderRadius: 'var(--radius)', background: TINT(4), border: '1px solid var(--color-border)', minWidth: 0 }
  return jsxs('div', { style: { display: 'grid', gap: 14, alignContent: 'start' }, children: [
    // toolbar: navigation left, account actions right
    jsxs('div', { role: 'toolbar', style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', paddingBottom: 10, borderBottom: '1px solid var(--color-border)' }, children: [
      back,
      jsxs('div', { style: { marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }, children: [
        osApi ? jsx(Button, { variant: 'secondary', size: 'sm', onClick: () => openExternal(RESEND_EMAIL_URL(id)), children: t('mail.openInResend') }, 'open') : null,
        osApi ? jsx(Button, { variant: 'secondary', size: 'sm', onClick: () => openExternal(RESEND_LOGS_URL), children: t('mail.openLogs') }, 'logs') : null,
        jsx(Button, { variant: 'default', size: 'sm', onClick: () => setSharing(true), children: t('mail.share') }, 'share')
      ] })
    ] }),
    jsxs('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }, children: [
      jsx('h2', { style: { fontSize: 20, fontWeight: 650, margin: 0, wordBreak: 'break-word' }, children: f.subject || item.subject || t('mail.noSubject') }),
      status ? jsx(Badge, { children: status }) : null
    ] }),
    jsx(Section, { title: t('mail.details'), children: jsx('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }, children: [
      ['sender', f.from || item.from], ['to', f.to || item.to], ['subject', f.subject || item.subject],
      ['created', formatDate(created)], ['id', id, true], ['message_id', f.message_id || item.message_id, true]
    ].map(([k, v, mono]) => jsx('div', { style: tile, children: jsx(CopyField, { label: t(FIELD + k), value: v, t, mono }) }, k)) }) }),
    jsx(MailEvents, { status, metrics: detail.metrics, t }),
    shared ? jsx(Section, { title: t('mail.shareReady'), role: 'status', children: jsxs('div', { style: { display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }, children: [
      jsx('span', { title: shared, style: { ...MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }, children: shared }),
      jsx(Copy, { text: shared, label: t('mail.share'), t }),
      osApi && /^https?:/.test(shared) ? jsx(Button, { size: 'xs', variant: 'outline', onClick: () => openExternal(shared), children: t('mail.open') }) : null
    ] }) }) : null,
    jsx(EmailBody, { html: email.html, text: email.text, raw: email.raw, title: f.subject || item.subject }),
    jsx(Section, { title: t('res.actions'), children: [
      jsx(ToolActions, { names: kind === 'sent' ? ['update-email', 'cancel-email'] : [], initial: { id } }, 'email'),
      jsx(ToolActions, { names: kind === 'sent' ? ['list-sent-email-attachments', 'get-sent-email-attachment'] : ['list-received-email-attachments', 'get-received-email-attachment'], initial: { emailId: id } }, 'att')
    ] }),
    jsx(Section, { title: t('mail.attachments'), children: attachments.length === 0
      ? jsx('span', { style: MUTED, children: t('mail.noAttachments') })
      : attachments.map((a, i) => {
        const url = a.download_url || a.url || ''
        return jsxs('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }, children: [
          jsx('span', { children: a.filename || a.name || a.id }),
          jsx('span', { style: MUTED, children: [a.content_type, a.size].filter(Boolean).join(' · ') }),
          /^https?:\/\//.test(url) && osApi ? jsx(Button, { size: 'xs', variant: 'outline', onClick: () => openExternal(url), children: t('mail.open') }) : null,
          jsx(Copy, { text: url, label: t('mail.attachments'), t })
        ] }, a.id || i)
      }) }),
    metrics.length ? jsx(Section, { title: t('mail.metrics'), children: jsx('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 8 }, children: metrics.map(([k, v]) => jsxs('div', { style: { ...tile, display: 'grid', gap: 2 }, children: [
      jsx('span', { style: MUTED, children: k.replace(/_/g, ' ') }),
      jsx('strong', { style: { fontSize: 16 }, children: String(v) })
    ] }, k)) }) }) : null,
    (detail.warnings || []).length ? jsx('div', { style: MUTED, children: detail.warnings.join(' · ') }) : null,
    jsx(ConfirmDialog, { open: sharing, title: t('mail.shareTitle'), description: t('mail.shareBody'), confirmLabel: t('mail.shareConfirm'), cancelLabel: t('mail.cancel'), onClose: () => setSharing(false), onConfirm: share })
  ] })
}

// ---- Inboxes tab (official Resend MCP): inbox picker, then thread list ----

// list-inboxes text blocks: "Email address:" starts an inbox, every other line is "Key: value"
const INBOX_FIELDS = {
  'Email address': 'email_address',
  ID: 'id',
  Name: 'name',
  'From name': 'from_name',
  'Receiving address': 'receiving_address',
  'Domain ID': 'domain_id',
  Unread: 'unread',
  Drafts: 'drafts',
  'Last received': 'last_received',
  'Created at': 'created_at',
  'Updated at': 'updated_at'
}

// text -> [{ email_address, id, name, unread, last_received, ... }]
function parseInboxes(text) {
  const out = []
  let cur = null
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([^:]+):\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1].trim()
    if (key === 'Email address') {
      cur = { email_address: m[2].trim() }
      out.push(cur)
      continue
    }
    const field = cur && INBOX_FIELDS[key]
    if (!field) continue
    const value = m[2].trim()
    cur[field] = /^-?\d+$/.test(value) ? Number(value) : value
  }
  return out
}

// /call results are content strings or nested content objects: unwrap to plain text
function callText(result) {
  if (typeof result === 'string') return result
  if (Array.isArray(result)) return result.map(item => callText(item)).join('\n')
  if (result && typeof result === 'object') {
    if (typeof result.text === 'string') return result.text
    if (Array.isArray(result.content)) return callText(result.content)
  }
  return ''
}

// list-inbox-threads text -> rows; every thread block starts with a "Subject:" line
const THREAD_FLAG = /^(?:yes|true|1)$/i
function inboxThreadRows(text) {
  const rows = []
  let cur = null
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([^:]+):\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1].trim()
    if (key === 'Subject') {
      cur = { subject: m[2].trim() }
      rows.push(cur)
      continue
    }
    if (!cur) continue
    const value = m[2].trim()
    switch (key) {
      case 'ID': cur.id = value; break
      case 'Folder': cur.folder = value; break
      case 'From': cur.from = value; break
      case 'To': cur.to = cur.to ? `${cur.to}, ${value}` : value; break
      case 'Labels': cur.labels = value.split(',').map(s => s.trim()).filter(Boolean); break
      case 'Emails': cur.emails = Number(value); break
      case 'Read': cur.read = THREAD_FLAG.test(value); break
      case 'Has attachment': cur.hasAttachment = THREAD_FLAG.test(value); break
      case 'Has draft': cur.hasDraft = THREAD_FLAG.test(value); break
      case 'Received at': cur.received = value; break
      default: break
    }
  }
  return rows
}

// folder values of the list/search-inbox-threads schema
const INBOX_FOLDERS = ['inbox', 'archive', 'sent', 'spam', 'trash']

function InboxView() {
  const t = usePluginI18n(PLUGIN_ID)
  const [inboxes, setInboxes] = useState(null)
  const [inboxId, setInboxId] = useState('')
  const [folder, setFolder] = useState('inbox')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [q, setQ] = useState('')
  const [paging, setPaging] = useState({ after: '', before: '' })
  const [rows, setRows] = useState(null)
  const [hasMore, setHasMore] = useState(false)
  const [open, setOpen] = useState(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkDelete, setBulkDelete] = useState(false)
  const [reload, setReload] = useState(0)
  const [composing, setComposing] = useState(false)

  // the picker is loaded once; the thread list follows the filters and the page
  useEffect(() => {
    let live = true
    setErr('')
    api('/call', { tool: 'list-inboxes', args: {}, confirm: false })
      .then(r => {
        if (!live) return
        if (!r || r.ok !== true) setErr(apiError(r, t))
        else {
          const list = parseInboxes(callText(r.result))
          setInboxes(list)
          setInboxId(cur => (cur && list.some(i => i.id === cur) ? cur : list.length ? list[0].id : ''))
        }
      })
      .catch(e => { if (live) setErr(String(e.message || e)) })
    return () => { live = false }
  }, [reload])

  const search = q.trim()
  // one request per (inbox, folder, unread filter, query, page); the MCP cannot filter further
  const queryKey = `${inboxId}|${folder}|${unreadOnly ? 1 : 0}|${search}|${paging.after}|${paging.before}|${reload}`
  useEffect(() => { setSelected([]) }, [queryKey])  // a new list starts with nothing selected
  useEffect(() => {
    if (!inboxId) { setRows([]); setHasMore(false); setLoading(false); return }
    let live = true
    setErr(''); setLoading(true); setRows(null)
    const args = { inboxId, limit: 25, folders: [folder] }
    if (unreadOnly) args.read = false
    if (search) args.query = search
    if (paging.after) args.after = paging.after
    if (paging.before) args.before = paging.before
    api('/call', { tool: search ? 'search-inbox-threads' : 'list-inbox-threads', args, confirm: false })
      .then(r => {
        if (!live) return
        if (!r || r.ok !== true) setErr(apiError(r, t))
        else {
          const text = callText(r.result)
          const page = inboxThreadRows(text)
          setRows(page)
          setHasMore(/There are more threads available/i.test(text))
        }
      })
      .catch(e => { if (live) setErr(String(e.message || e)) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [queryKey])  // t is stable per locale; listing it would refetch on every render

  const th = (label, width) => jsx('th', { scope: 'col', style: { ...LABEL, color: 'var(--color-foreground)', textAlign: 'left', fontWeight: 700, padding: '10px 12px', width, background: TINT(12, 'var(--color-card)'), borderBottom: '2px solid var(--color-border)' }, children: label })
  const td = (children, extra) => jsx('td', { style: { padding: '10px 12px', verticalAlign: 'middle', ...extra }, children })
  const rowBg = i => (i % 2 ? TINT(5) : 'transparent')
  const resetPage = () => setPaging({ after: '', before: '' })
  const list = rows || []

  const allOn = list.length > 0 && list.every(x => selected.includes(x.id))
  const toggle = id => setSelected(sel => (sel.includes(id) ? sel.filter(x => x !== id) : [...sel, id]))
  // the MCP updates one thread per call: run them in order, report successes and failures together
  const runBulk = async (tool, extra, doneKey) => {
    if (bulkBusy || !selected.length) return
    setBulkBusy(true); setBulkDelete(false)
    let ok = 0
    const failed = []
    for (const threadId of selected) {
      const r = await api('/call', { tool, args: { inboxId, threadId, ...extra }, confirm: true }).catch(e => ({ ok: false, error: String(e.message || e) }))
      if (r && r.ok === true) ok++
      else failed.push(apiError(r, t))
    }
    setBulkBusy(false)
    if (ok) host.notify({ kind: 'success', message: t('inbox.bulk.' + doneKey, ok) })
    if (failed.length) host.notify({ kind: 'error', message: t('inbox.bulk.failed', failed.length, failed[0]) })
    setReload(n => n + 1)
  }

  const currentInbox = (inboxes || []).find(i => i.id === inboxId)
  if (composing && currentInbox) return jsx(Compose, { inbox: currentInbox, onClose: () => setComposing(false), onSent: () => { setComposing(false); setFolder('sent'); resetPage(); setReload(n => n + 1) } })
  if (open) return jsx(ThreadView, { inboxId, thread: open, onBack: () => { setOpen(null); setReload(n => n + 1) } }, open.id)  // keyed: no stale message across threads
  if (err) return jsxs('div', { style: { display: 'grid', gap: 10, justifyItems: 'start' }, children: [
    jsx(ErrorState, { title: err }),
    jsx(Button, { variant: 'outline', size: 'sm', onClick: () => { setErr(''); setReload(n => n + 1) }, children: t('res.refresh') })
  ] })
  if (inboxes === null) return jsx(EmptyState, { title: t('inbox.loading') })
  if (inboxes.length === 0) return jsx(EmptyState, { title: t('inbox.empty') })

  return jsxs('div', { style: { display: 'grid', gap: 12, alignContent: 'start' }, children: [
    jsxs('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }, children: [
      jsx(SegmentedControl, {
        sizing: 'content',
        value: inboxId,
        onChange: id => { setInboxId(id); resetPage() },
        options: inboxes.map(i => ({ id: i.id, label: i.unread > 0 ? `${i.email_address} (${i.unread})` : i.email_address }))
      }),
      jsx(Button, { variant: 'outline', size: 'sm', disabled: loading, onClick: () => setReload(n => n + 1), style: { marginLeft: 'auto' }, children: t('res.refresh') }),
      jsx(Button, { variant: 'default', size: 'sm', disabled: !currentInbox, onClick: () => setComposing(true), children: t('compose.new') })
    ] }),
    jsxs('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }, children: [
      jsx(SegmentedControl, { sizing: 'content', value: folder, onChange: v => { setFolder(v); resetPage() }, options: INBOX_FOLDERS.map(id => ({ id, label: t('inbox.folder.' + id) })) }),
      jsx(Checkbox, { id: 'resend-inbox-unread', 'aria-label': t('inbox.unreadOnly'), checked: unreadOnly, onCheckedChange: v => { setUnreadOnly(v === true); resetPage() } }),
      jsx('label', { htmlFor: 'resend-inbox-unread', children: t('inbox.unreadOnly') }),
      jsx(Input, { id: 'resend-inbox-search', type: 'search', value: q, placeholder: t('inbox.search'), 'aria-label': t('inbox.search'), onChange: e => setQ(e.target.value) }),
      !loading && list.length > 0 ? jsxs('div', { style: { marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }, children: [
        jsx(Button, { variant: 'outline', size: 'sm', disabled: !paging.before, onClick: () => setPaging(p => ({ before: list[0].id })) , children: t('inbox.prev') }),
        jsx('span', { style: MUTED, children: t('inbox.count', list.length) }),
        jsx(Button, { variant: 'outline', size: 'sm', disabled: !hasMore, onClick: () => setPaging(p => ({ after: list[list.length - 1].id })) , children: t('inbox.next') })
      ] }) : null
    ] }),
    selected.length ? jsxs('div', { role: 'toolbar', 'aria-label': t('inbox.bulk.label'), style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '8px 10px', borderRadius: 'var(--radius)', background: TINT(8, 'var(--color-card)'), border: '1px solid var(--color-border)' }, children: [
      jsx('strong', { children: t('inbox.bulk.selected', selected.length) }, 'n'),
      jsx(Button, { variant: 'outline', size: 'sm', disabled: bulkBusy, onClick: () => runBulk('update-inbox-thread', { read: true }, 'read'), children: t('inbox.thread.markRead') }, 'r'),
      jsx(Button, { variant: 'outline', size: 'sm', disabled: bulkBusy, onClick: () => runBulk('update-inbox-thread', { read: false }, 'unread'), children: t('inbox.thread.markUnread') }, 'u'),
      folder === 'inbox'
        ? jsx(Button, { variant: 'outline', size: 'sm', disabled: bulkBusy, onClick: () => runBulk('update-inbox-thread', { folder: 'archive' }, 'moved'), children: t('inbox.thread.archive') }, 'a')
        : jsx(Button, { variant: 'outline', size: 'sm', disabled: bulkBusy, onClick: () => runBulk('update-inbox-thread', { folder: 'inbox' }, 'moved'), children: t('inbox.thread.toInbox') }, 'a'),
      folder !== 'spam' ? jsx(Button, { variant: 'outline', size: 'sm', disabled: bulkBusy, onClick: () => runBulk('update-inbox-thread', { folder: 'spam' }, 'moved'), children: t('inbox.thread.spam') }, 's') : null,
      jsx(Button, { variant: 'destructive', size: 'sm', disabled: bulkBusy, onClick: () => setBulkDelete(true), children: t('inbox.bulk.delete', selected.length) }, 'd'),
      jsx(Button, { variant: 'ghost', size: 'sm', disabled: bulkBusy, onClick: () => setSelected([]), children: t('inbox.bulk.clear') }, 'c'),
      bulkBusy ? jsx('span', { style: MUTED, children: t('inbox.bulk.working') }, 'w') : null
    ] }) : null,
    jsx(ConfirmDialog, {
      open: bulkDelete,
      title: t('inbox.bulk.deleteTitle', selected.length),
      description: t('inbox.thread.deleteBody'),
      confirmLabel: t('inbox.bulk.delete', selected.length),
      cancelLabel: t('mail.cancel'),
      destructive: true,
      onClose: () => setBulkDelete(false),
      onConfirm: () => runBulk('remove-inbox-thread', {}, 'deleted')
    }),
    loading || !inboxId ? jsx(EmptyState, { title: t('inbox.loading') }) : null,
    !loading && inboxId && list.length === 0 ? jsx(EmptyState, { title: t('inbox.noThreads') }) : null,
    !loading && inboxId && list.length > 0 ? jsx('div', { style: { border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', overflow: 'auto' }, children:
      jsxs('table', { style: { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 13 }, children: [
        jsx('thead', { children: jsxs('tr', { children: [
          jsx('th', { scope: 'col', style: { width: 44, padding: '10px 12px', background: TINT(12, 'var(--color-card)'), borderBottom: '2px solid var(--color-border)' }, children: jsx(Checkbox, { id: 'resend-inbox-all', 'aria-label': t('inbox.bulk.all'), checked: allOn, onCheckedChange: v => setSelected(v === true ? list.map(x => x.id) : []) }) }),
          th(t('inbox.cols.subject')),
          th(t('inbox.cols.sender'), '30%'),
          th(t('inbox.cols.unread'), 100),
          th(t('inbox.cols.labels'), '24%'),
          th(t('inbox.cols.date'), 170)
        ] }) }),
        jsx('tbody', { children: list.map((item, i) => jsxs('tr', {
          tabIndex: 0,
          'data-thread-id': item.id,
          onClick: () => setOpen(item),
          'aria-label': [item.subject || t('inbox.noSubject'), item.from, item.read ? t('inbox.read') : t('inbox.unread')].filter(Boolean).join(', '),
          onKeyDown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOpen(item) } },
          style: { cursor: 'pointer', background: selected.includes(item.id) ? TINT(12) : rowBg(i), borderTop: '1px solid var(--color-border)', fontWeight: item.read ? 400 : 650 },
          children: [
            jsx('td', { style: { padding: '10px 12px' }, onClick: e => e.stopPropagation(), onKeyDown: e => e.stopPropagation(), children: jsx(Checkbox, { id: `resend-inbox-sel-${item.id}`, 'aria-label': t('inbox.bulk.one', item.subject || t('inbox.noSubject')), checked: selected.includes(item.id), onCheckedChange: () => toggle(item.id) }) }),
            td(item.subject || t('inbox.noSubject'), { ...CELL, fontWeight: 500 }),
            td(item.from || '—', { ...CELL, color: 'var(--color-muted-foreground)' }),
            td(item.read ? jsx(Badge, { children: t('inbox.read') }) : jsx(Badge, { children: t('inbox.unread') })),
            td(item.labels && item.labels.length ? item.labels.join(', ') : '—', { ...CELL }),
            td(formatDate(item.received), { ...MUTED, fontSize: 13, whiteSpace: 'nowrap' })
          ]
        }, item.id)) })
      ] }) }) : null
  ]  })
}

// fields the list/detail text prints for one message; anything else is body
const INBOX_MESSAGE_FIELDS = new Set([`from`, 'to', 'cc', 'reply to', 'subject', 'date', 'received at', 'message id', 'email id', 'read', 'direction'])
// get-inbox-thread-email text: 'Key: value' header lines, then '--- Plain text body ---' and
// '--- HTML body ---' sections (resend-mcp inboxThreadEmailText); raw keeps the whole text
function parseInboxEmail(text) {
  const raw = String(text || '')
  const head = {}
  const parts = raw.split(/^[ \t]*---\s*(Plain text body|HTML body)\s*---[ \t]*\r?$/m)
  // headers end at the first blank line: a header-looking body line cannot overwrite them
  const cut = parts[0].search(/\r?\n[ \t]*\r?\n/)
  const headText = cut >= 0 ? parts[0].slice(0, cut) : parts[0]
  for (const line of headText.split('\n')) {
    const m = /^([A-Za-z][A-Za-z0-9 ._-]{0,30}):\s?(.*)$/.exec(line.trim())
    if (m) head[snakeKey(m[1])] = m[2].trim()
  }
  let plain = '', html = ''
  for (let i = 1; i < parts.length; i += 2) {
    if (/plain/i.test(parts[i])) plain = (parts[i + 1] || '').replace(/^\n+/, '').replace(/\s+$/, '')
    else html = (parts[i + 1] || '').trim()
  }
  // no section markers: whatever follows the header block is the body
  if (parts.length === 1 && cut >= 0) plain = parts[0].slice(cut).replace(/^\s+/, '').replace(/\s+$/, '')
  return { head, text: plain.replace(/\r/g, ''), html, raw }
}

function inboxMessageBlocks(text) {
  const rows = []
  // live list-inbox-thread-emails puts no blank line between emails: each 'Email ID:' line opens one
  for (const block of String(text || '').split(/\n[ \t]*\n+|\n(?=Email ID:)/)) {
    const fields = {}
    let body = ''
    for (const line of block.split('\n')) {
      if (/^Message bodies are not included/.test(line)) break
      const m = /^([A-Za-z][A-Za-z0-9 ._-]{0,30}):\s?(.*)$/.exec(line)
      if (m && INBOX_MESSAGE_FIELDS.has(m[1].trim().toLowerCase())) { fields[m[1].trim().toLowerCase()] = m[2].trim(); continue }
      body = body ? `${body}\n${line}` : line
    }
    const id = fields['message id'] || fields['email id'] || ''
    if (!id) continue
    rows.push({ id, from: fields.from || '', subject: fields.subject || '', date: fields.date || fields['received at'] || '', read: fields.read ? /^(yes|true|1)$/i.test(fields.read) : true, body: body.trim(), html: fields.html || '' })
  }
  return rows
}

// thread view: the messages of one thread, the selected message, and the
// read/move/delete toolbar plus the reply and forward forms (all confirm-gated)
function ThreadView({ inboxId, thread, onBack }) {
  const t = usePluginI18n(PLUGIN_ID)
  const [messages, setMessages] = useState(null)
  const [message, setMessage] = useState(null)
  const [state, setState] = useState(thread)
  const [mode, setMode] = useState('')
  const [text, setText] = useState('')
  const [html, setHtml] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const autoReadRef = useRef(false)  // opening an unread thread marks it read once, like a mail client
  const [err, setErr] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [deleting, setDeleting] = useState(false)

  const loadList = useCallback(async () => {
    const r = await api('/call', { tool: 'list-inbox-thread-emails', args: { inboxId, threadId: thread.id, limit: 100 }, confirm: false })
    if (!r || r.ok !== true) throw new Error(apiError(r, t))
    return inboxMessageBlocks(callText(r.result))
  }, [inboxId, thread.id])

  const openMessage = async id => {
    if (busyRef.current) return
    setErr(''); setBusy(true); setMessage(null)
    try {
      const r = await api('/call', { tool: 'get-inbox-thread-email', args: { inboxId, threadId: thread.id, emailId: id }, confirm: false })
      if (!r || r.ok !== true) throw new Error(apiError(r, t))
      const parsed = parseInboxEmail(callText(r.result))
      setMessage({ id, from: parsed.head.from || '', subject: parsed.head.subject || '', truncated: r.truncated === true, ...parsed })
      if (thread.read === false && !autoReadRef.current) {
        autoReadRef.current = true
        api('/call', { tool: 'update-inbox-thread', args: { inboxId, threadId: thread.id, read: true }, confirm: true })
          .then(u => { if (u && u.ok === true) setState(st => ({ ...st, read: true })) })
          .catch(() => {})  // best effort: the Mark read button stays available
      }
    } catch (e) { setErr(String(e.message || e)) }
    finally { setBusy(false) }
  }

  useEffect(() => {
    let live = true
    setMessages(null); setMessage(null); setErr('')
    loadList().then(rows => {
      if (!live) return
      setMessages(rows)
      if (rows.length) openMessage(rows[rows.length - 1].id)
    }).catch(e => { if (live) setErr(String(e.message || e)) })
    return () => { live = false }
  }, [loadList])

  const refreshThread = () => {
    if (busyRef.current) return
    setErr('')
    loadList().then(setMessages).catch(e => setErr(String(e.message || e)))
  }


  // one guarded write: the same busyRef lock the send path uses
  const draftRef = useRef({ draft: '', key: '' })
  const act = async (tool, args, success, apply) => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setErr(''); setConfirm(null)
    try {
      const r = await api('/call', { tool, args, confirm: true })
      if (!r || r.ok !== true) throw new Error(apiError(r, t))
      host.notify({ kind: 'success', message: success })
      if (apply) apply()
      // the write already happened: a failed refresh must not invite a second send
      try { setMessages(await loadList()) } catch (e) { setErr(String(e.message || e)) }
    } catch (e) { setErr(String(e.message || e)) }
    finally { busyRef.current = false; setBusy(false) }
  }

  const toggleRead = () => act('update-inbox-thread', { inboxId, threadId: thread.id, read: !state.read }, t('inbox.thread.markRead'), () => setState({ ...state, read: !state.read }))
  const moveFolder = folder => act('update-inbox-thread', { inboxId, threadId: thread.id, folder }, t('inbox.thread.moved'), () => setState({ ...state, folder }))

  const submit = () => {
    if (busyRef.current) return
    if (mode === 'forward' && !to.trim()) { setErr(t('inbox.thread.noTo')); return }
    if (!text.trim() && !html.trim()) { setErr(t('inbox.thread.emptyBody')); return }
    if (!message) return
    // one key per exact draft: a retry of the same text reuses it, any edit rotates it
    const draft = JSON.stringify([mode, message.id, to.trim(), text.trim(), html.trim()])
    if (draftRef.current.draft !== draft) draftRef.current = { draft, key: newKey() }
    const args = { inboxId, threadId: thread.id, emailId: message.id, idempotencyKey: draftRef.current.key }
    if (text.trim()) args.text = text.trim()
    if (html.trim()) args.html = html.trim()
    if (mode === 'forward') {
      args.to = to.trim()
      setConfirm({ title: t('inbox.thread.forwardTitle'), description: t('inbox.thread.forwardBody', to.trim()), confirmLabel: t('inbox.thread.send'), onConfirm: () => act('forward-inbox-thread-email', args, t('inbox.thread.sent')) })
      return
    }
    setConfirm({ title: t('inbox.thread.replyTitle'), description: t('inbox.thread.replyBody', message.subject || t('inbox.noSubject')), confirmLabel: t('inbox.thread.send'), onConfirm: () => act('reply-to-inbox-thread-email', args, t('inbox.thread.sent')) })
  }

  const th = (label, width) => jsx('th', { scope: 'col', style: { ...LABEL, color: 'var(--color-foreground)', textAlign: 'left', fontWeight: 700, padding: '10px 12px', width, background: TINT(12, 'var(--color-card)'), borderBottom: '2px solid var(--color-border)' }, children: label })
  const td = (children, extra) => jsx('td', { style: { padding: '10px 12px', verticalAlign: 'middle', ...extra }, children })

  return jsxs('div', { style: { display: 'grid', gap: 12 }, children: [
    jsxs('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }, children: [
      jsx(Button, { variant: 'outline', onClick: onBack, children: t('inbox.back') }),
      jsx(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: refreshThread, children: t('res.refresh') }),
      jsx('h2', { style: { margin: 0, fontSize: 18, overflowWrap: 'anywhere' }, children: thread.subject || t('inbox.thread.title') }),
      jsx('span', { style: MUTED, children: thread.id || '' })
    ] }),
    jsxs('div', { role: 'toolbar', style: { display: 'flex', gap: 8, flexWrap: 'wrap', paddingBottom: 10, borderBottom: '1px solid var(--color-border)' }, children: [
      jsx(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: toggleRead, children: state.read ? t('inbox.thread.markUnread') : t('inbox.thread.markRead') }, 'read'),
      state.folder === 'archive'
        ? jsx(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => moveFolder('inbox'), children: t('inbox.thread.toInbox') }, 'mv')
        : jsx(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => moveFolder('archive'), children: t('inbox.thread.archive') }, 'mv'),
      state.folder !== 'spam' ? jsx(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => moveFolder('spam'), children: t('inbox.thread.spam') }, 'spam') : null,
      jsx(Button, { variant: 'destructive', size: 'sm', disabled: busy, onClick: () => setDeleting(true), children: t('inbox.thread.delete') }, 'del')
    ] }),
    jsx(ToolActions, { names: ['get-inbox-thread', 'add-inbox-thread-labels', 'set-inbox-thread-labels', 'remove-inbox-thread-label'], initial: { inboxId, threadId: thread.id } }),
    err ? jsx(ErrorState, { title: err }) : null,
    busy ? jsx(EmptyState, { title: t('inbox.thread.loading') }) : null,
    messages === null ? null : messages.length === 0 ? jsx(EmptyState, { title: t('inbox.thread.noMessages') }) : jsx('div', { style: { border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', overflow: 'auto' }, children: jsx('table', { style: { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 13 }, children: [
      jsx('thead', { children: jsxs('tr', { children: [ th(t('inbox.thread.cols.sender'), '34%'), th(t('inbox.thread.cols.subject')), th(t('inbox.thread.cols.date'), 180) ] }) }),
      jsx('tbody', { children: messages.map((m, i) => jsxs('tr', {
        key: m.id, tabIndex: 0, onClick: () => openMessage(m.id),
        'aria-label': [m.subject || t('inbox.noSubject'), m.from].filter(Boolean).join(', '),
        onKeyDown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openMessage(m.id) } },
        style: { cursor: 'pointer', background: m.id === (message && message.id) ? TINT(12) : i % 2 ? TINT(5) : 'transparent', borderTop: '1px solid var(--color-border)' },
        children: [
          td(m.from || '—', { color: 'var(--color-muted-foreground)' }),
          td(m.subject || t('inbox.noSubject'), { fontWeight: 500 }),
          td(formatDate(m.date), { ...MUTED, whiteSpace: 'nowrap' })
        ]
      }, m.id)) })
    ] }) }),
    message ? jsxs('article', { style: { display: 'grid', gap: 12 }, children: [
      jsxs('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', paddingTop: 6 }, children: [
        jsx('h3', { style: { fontSize: 19, fontWeight: 650, margin: 0, overflowWrap: 'anywhere' }, children: message.head.subject || t('inbox.noSubject') }),
        message.head.direction ? jsx(Badge, { children: t('inbox.thread.direction.' + message.head.direction) }) : null,
        jsxs('div', { style: { marginLeft: 'auto', display: 'flex', gap: 8 }, children: [
          jsx(Button, { variant: 'default', size: 'sm', disabled: busy, onClick: () => setMode('reply'), children: t('inbox.thread.reply') }),
          jsx(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => setMode('forward'), children: t('inbox.thread.forward') })
        ] })
      ] }),
      jsx(Section, { title: t('mail.details'), children: jsx('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }, children: [
        ['sender', message.head.from], ['to', message.head.to], ['replyTo', message.head.reply_to], ['subject', message.head.subject],
        ['created', formatDate(message.head.received_at || message.head.date)], ['attachments', message.head.attachments],
        ['message_id', message.head.message_id, true], ['id', message.head.email_id || message.id, true]
      ].filter(([, v]) => v).map(([k, v, mono]) => jsx('div', { style: { padding: '8px 10px', borderRadius: 'var(--radius)', background: TINT(4), border: '1px solid var(--color-border)', minWidth: 0 }, children: jsx(CopyField, { label: t(FIELD + k), value: v, t, mono }) }, k)) }) }),
      message.truncated ? jsx('div', { role: 'status', style: MUTED, children: t('inbox.thread.truncated') }) : null,
      jsx(EmailBody, { html: message.html, text: message.text, raw: message.raw, title: message.head.subject })
    ] }) : null,
    mode && message ? jsxs('div', { style: { display: 'grid', gap: 8 }, children: [
      jsx('h3', { children: mode === 'reply' ? t('inbox.thread.reply') : t('inbox.thread.forward') }),
      mode === 'forward' ? jsxs('div', { style: { display: 'grid', gap: 4 }, children: [
        jsx('label', { htmlFor: 'resend-thread-to', children: t('inbox.thread.to') }),
        jsx(Input, { id: 'resend-thread-to', type: 'text', value: to, placeholder: 'name@example.com', 'aria-label': t('inbox.thread.to'), onChange: e => setTo(e.target.value) })
      ] }) : null,
      jsxs('div', { style: { display: 'grid', gap: 4 }, children: [
        jsx('label', { htmlFor: 'resend-thread-text', children: t('inbox.thread.text') }),
        jsx(Textarea, { id: 'resend-thread-text', rows: 6, value: text, placeholder: t('inbox.thread.textPlaceholder'), onChange: e => setText(e.target.value) })
      ] }),
      jsxs('div', { style: { display: 'grid', gap: 4 }, children: [
        jsx('label', { htmlFor: 'resend-thread-html', children: t('inbox.thread.html') }),
        jsx(Textarea, { id: 'resend-thread-html', rows: 3, value: html, placeholder: t('inbox.thread.htmlPlaceholder'), onChange: e => setHtml(e.target.value) })
      ] }),
      jsx('div', { style: { display: 'flex', gap: 8 }, children: [
        jsx(Button, { onClick: submit, disabled: busy, children: t('inbox.thread.send') }),
        jsx(Button, { variant: 'outline', onClick: () => setMode(''), disabled: busy, children: t('inbox.back') })
      ] })
    ] }) : null,
    jsx(ConfirmDialog, {
      open: !!confirm,
      title: confirm ? confirm.title : '',
      description: confirm ? confirm.description : '',
      confirmLabel: confirm ? confirm.confirmLabel : t('inbox.thread.send'),
      cancelLabel: t('mail.cancel'),
      destructive: !!confirm && !!confirm.destructive,
      onClose: () => setConfirm(null),
      onConfirm: confirm ? confirm.onConfirm : () => {}
    }),
    jsx(ConfirmDialog, {
      open: !!deleting,
      title: t('inbox.thread.deleteTitle'),
      description: t('inbox.thread.deleteBody'),
      confirmLabel: t('inbox.thread.delete'),
      cancelLabel: t('mail.cancel'),
      destructive: true,
      onClose: () => setDeleting(false),
      onConfirm: () => act('remove-inbox-thread', { inboxId, threadId: thread.id }, t('inbox.thread.deleted'), () => onBack())
    })
  ] })
}

export default {
  id: PLUGIN_ID,
  get name() { return tr('name') },
  get description() { return tr('description') },
  register(ctx) {
    rest = typeof ctx.rest === 'function' ? ctx.rest : null
    osApi = ctx.os && typeof ctx.os.openExternal === 'function' ? ctx.os : null
    if (ctx.i18n) ctx.i18n.register(MESSAGES)
    tr = ctx.i18n ? ctx.i18n.t : english
    const label = tr('palette.label')
    const keywords = ['resend', 'email', 'message', 'inbox'].map(k => tr('palette.keywords.' + k))
    ctx.registerMany([
      { id: 'page', area: ROUTES_AREA, title: tr('page.title'), data: { path: ROUTE }, render: () => jsx(Page, {}) },
      { id: 'nav', area: SIDEBAR_NAV_AREA, data: { codicon: 'mail', label: tr('page.title'), path: ROUTE } },
      { id: 'open', area: PALETTE_AREA, data: { id: 'resend-mail.open', label, keywords, run: () => host.navigate(ROUTE) } }
    ])
    ctx.onDispose(() => { rest = null })
  }
}