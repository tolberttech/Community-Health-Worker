# Community Health Worker app for Liberia

An app for community health workers in towns and villages. It registers households and people, records visits and sick people, follows mothers and children, tracks referrals and gives health talks. It works with no network and sends records later.

> **Not ready for real patients yet.** The health rules (danger signs, limits, visit dates, vaccine ages) follow common WHO and UNICEF practice from general knowledge. They were **not** checked against Liberia's current guides. The Ministry of Health must approve [`public/shared/clinical.js`](public/shared/clinical.js), the disease list in [`public/shared/schema.js`](public/shared/schema.js) and the health talks in [`server/messages.js`](server/messages.js) first.

## Try it

Needs Node.js 22.13 or newer. There is nothing to install.

```sh
npm run seed-demo   # invented people, only into an empty database
npm start           # http://localhost:8080
```

Log in as `demo.chw`, `demo.supervisor` or `demo.admin`. The password is `demo-only-2468`. Never put demo accounts on a real server: the password is public.

## Who does what

| | Health worker | Supervisor | Admin |
|---|---|---|---|
| Patient records | Own households: read and write | Own team: read only | None |
| Referrals | Create and update | Update status and feedback | Totals only |
| Urgent reports | Create, then call or SMS | Mark as seen, add a note | Totals only |
| Tasks | Mark as done | Create | |
| Dashboard | To-do list | Own team | All counties |
| Accounts, health talks, activity log | | | Manage |

The server enforces these rules on every request.

## How it works

- **Phone:** a web app that installs from the browser. The whole app is about 50 KB to download. It has no framework and no build step.
- **Server:** Node.js with its built-in SQLite. No outside packages.
- **Shared rules:** forms and health rules live in `public/shared/`. The phone and the server use the same files.

**Offline and sync.** Each save goes to the phone first. Sync sends only changed answers, 20 records at a time, then photos. A dropped connection can repeat a message with no harm. When two people change different answers on one record, both are kept. When they change the same answer, the last to sync wins and the server keeps the older version. Unfinished forms are saved as drafts.

**Alerts** are worked out on the phone, so they work offline. They show inside the app. There are no push notifications: a phone with no network could not get them. For urgent reports the app offers a call or SMS to the supervisor, with no patient name in the text.

**Privacy**

- Records, photos and drafts on the phone are encrypted (AES-256). The key is locked with the person's password.
- The app locks after 5 minutes without use.
- Turning off an account erases its records from the phone at its next connection.
- Photos lose their hidden camera data before they are saved.
- Password guessing is slowed down, sessions can be ended, and account activity is logged.
- Consent is required to register a household.

## Put it on a server

1. The app **must** use `https`. Phones block offline use, GPS and encryption without it. Put a web server such as Caddy in front:

   ```
   chw.example.org {
     reverse_proxy 127.0.0.1:8080
   }
   ```

2. Create the first admin. The temporary password is shown once.

   ```sh
   npm run create-admin -- mary "Mary Doe"
   TRUST_PROXY=1 npm start
   ```

3. Use an encrypted disk. The server database itself is not encrypted.
4. Run `npm run backup -- /path/to/folder` every day and keep copies somewhere else, encrypted.

| Setting | Default | Use |
|---|---|---|
| `PORT` | `8080` | Port |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DB_PATH` | `data/chw.db` | Database file |
| `TRUST_PROXY` | off | Set to `1` only behind your own proxy, so login limits see the real address |

Run one server process per database.

## Know the limits

- The first login on each phone needs network.
- A forgotten password cannot open records on that phone. Records not yet sent are lost if the old password is not known.
- It needs a recent browser: Chrome 86 or Firefox 78 (both 2020) or later. It was tested only in a current Chromium, not yet on real low-cost phones. Opera Mini and button phones will not work.
- The app is in simple English only.
- It does not connect to DHIS2. Supervisors can save the dashboard as a spreadsheet (CSV).

## Tests

```sh
npm test            # health rules, permissions, sync
npm run test:e2e    # real browser, offline and online; needs Playwright
```
