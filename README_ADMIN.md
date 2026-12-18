# Echo Air Group Admin & Platform

## Production hardening and operations

- The API requires `JWT_SECRET`; it will not start with a built-in fallback. Keep the existing secret in Render and never commit it.
- Browser API access defaults to the production GitHub Pages origin, `https://echoairgroup.github.io`. Set `CORS_ALLOWED_ORIGINS` in Render only when adding another trusted website origin; separate origins with commas.
- Login and registration requests are limited to 15 attempts per IP in a 15-minute window. This limiter is per running API process; use an edge or shared-store limiter before scaling to multiple instances.
- API responses include baseline browser security headers. PostgreSQL TLS certificate validation is enabled.
- `GET /api/health` checks both API readiness and a live database query. Configure this path as the Render web service health-check path in the Render Dashboard.
- Backend CI refreshes the npm lockfile on direct branch pushes, installs with `npm ci`, checks JavaScript syntax, and runs the backend and website regression tests.

### Storage and backups

- Livery downloads remain on GitHub Releases; the Neon database stores their metadata rather than the multi-gigabyte files.
- Website-content images and pilot avatars are currently stored in PostgreSQL `bytea` columns. Keep these uploads small. Neon Object Storage is available on the production branch but no bucket is currently configured; a migration to object storage needs bucket credentials, a tested upload/download path and a backfill plan before it can replace the existing storage.
- The production Neon branch could not be protected because branch protection is not available on the current Neon plan. Treat schema changes as reviewed migrations and maintain an external backup before running risky changes. A six-hour database history window is not a substitute for an independent backup.


The admin dashboard is available at `admin.html`. It uses the same Echo Air Group pilot login as the Pilot Dashboard.

## Root administrator setup

Admin access is intentionally disabled until at least one root administrator is configured.

In the Render dashboard, open the **production** `Echo-Air-Group-api` service and go to **Environment**. Configure:

- **Key:** `ADMIN_USERNAMES`
- **Value:** one or more existing Echo pilot usernames, separated by commas.

For example: `pilotone,pilottwo,flightlead`. These accounts become root administrators. Each person signs in with their own existing Echo username and password; never share passwords.

Root administrators can open the **Admin roles** section and assign scoped roles to other existing Echo pilot accounts. Each delegated administrator then signs in through `admin.html` with their own Pilot Dashboard credentials. Available roles:

| Role | Access |
|---|---|
| `admin` | Platform overview, system monitoring, operations, fleet, audit, notifications, Academy, website content and application inbox |
| `operations_manager` | Platform overview, live system monitoring, pilot activity, fleet data, audit log, flight-plan management and community event management |
| `academy_manager` | Academy course management, teaching assessments, examiner reviews and learning overview |
| `academy_instructor` | Review practical training flights and provide instructor feedback |
| `academy_examiner` | Independently verify passed theory exams or require a retake |
| `analyst` | Read-only overview, monitoring, pilot activity, fleet and audit log |
| `viewer` | Read-only overview, operations, fleet and Academy |

The root username allowlist is the bootstrap mechanism. Do not remove the final root administrator until another root account has been configured.

## Platform modules

- **Live system status:** backend process, Neon database, Discord bot and NewSky synchronization status.
- **Fleet intelligence:** aircraft seen in imported NewSky flight records. Registration and activity are automatically derived. Home base is inferred from the most frequent departure airport in the last 180 days.
- **Pilot activity:** shows each pilot's imported flight count, most recent flight and whether they flew during the last 30 days.
- **Routes flown:** historical map and flight list for imported flights in the last 30 days. The homepage and Routes page use real airport coordinates from the API and OpenStreetMap tiles; the maps show completed flight history, not live aircraft positions. OpenStreetMap attribution is displayed on the map.
- **Discord status:** the homepage reflects the live Discord Gateway connection. If Discord rate-limits the Render server, the status reports the cooldown and keeps automatic reconnection enabled; it is not shown as connected until the Gateway READY event is received.
- **Audit log:** records successful administrator changes, actor, action and timestamp. It avoids storing passwords or applicant form contents.
- **Notifications:** lets administrators create and manage operational notices.
- **Pilot profiles:** pilots can edit their public display name, profile photo and short bio. Flight totals, rank and achievements are calculated from imported NewSky records and cannot be edited manually.
- **Pilot achievements:** badges are awarded automatically for flight milestones, hours, distance, routes, airports, aircraft variety and consistent ratings. Public profiles compare each pilot with nearby leaderboard positions.
- **Aviation Academy:** existing pilot accounts can complete interactive lessons and theory exams, record a NewSky-linked practice flight, track personal progress and earn certificates. A theory pass must be verified by an authorised examiner before the course certificate is issued. An instructor reviews practical flight logs and records feedback. There is no separate Academy account.

### NewSky data limitations

Fleet information is generated from aircraft actually present in imported NewSky flight records. NewSky's published API currently marks its fleet scope as not used, so aircraft that have never appeared in imported flights cannot be discovered through that API. Aircraft types are shown only when present or safely recognizable in source data. Photographs are optional external lookups by known registration; when no reliable photograph is available the aircraft card remains usable without one. The displayed home base is an inference, not an official airline assignment.

The route map uses completed/imported flights with both departure and arrival identifiers. It is historical activity, not live aircraft tracking. All activity calculations are based on the data already synchronized into the Echo database.


## Operations Center and Community

The website now includes two linked modules, available from the shared navigation:

- **Operations Center:** public counts, recent completed flights, a published dispatch schedule, pilot assignments and a staff-only planning workspace. Public recent flights show only the imported NewSky records; the planned schedule is stored separately.
- **Flight planning:** root administrators, delegated `admin` users and `operations_manager` users can create, edit, publish and cancel planned flights. Plans support a pilot-slot capacity, a planned/boarding status, optional aircraft and callsign details, and internal staff notes. Pilots can join open plans and release their own assignments. Slot counts are protected by row-level transactions; the configured capacity cannot be reduced below the number of current assignments. A plan never increments a pilot's actual flight totals.
- **Community calendar:** authenticated pilots can RSVP as attending or interested, review their own registrations and cancel an RSVP. Event capacity is enforced server-side with a locked event row to avoid overbooking.
- **Event management:** root administrators, delegated `admin` users and `operations_manager` users can publish, edit and delete events. Event changes are written to the platform audit log.
- **Announcements:** the Community page displays only explicitly published News and Announcement website items. Internal administrator notifications remain private.
- **Pilot spotlight:** a top-three snapshot is calculated from imported completed flights over the last 30 days. It is not manually editable.

Route Centre's aircraft selector is sourced from the 13 aircraft variants published in `fleet.html`. The selected ICAO type is used for SimBrief dispatch. By default, route candidates use all completed Echo Air Group airport pairs. Pilots can optionally enable **Only generate from airports with an available aircraft**; when enabled, the generator only uses a departure airport with an aircraft whose Operations station was explicitly confirmed in the last 24 hours. The generated result includes the exact registration, aircraft model, airport and verification timestamp, and the SimBrief aircraft type is preselected from that aircraft.

Authorised Operations staff manage these station checks in the **Aircraft stations** section of Operations Center. Only aircraft registrations observed in imported NewSky flight records can be selected. Mark an aircraft as available only after checking its actual current airport; the position automatically stops qualifying after 24 hours. This is a manual Operations verification, not live tracking, and it does not reserve the aircraft or confirm that it is physically present.

NewSky's published API scope table lists `flights` for flight-related endpoints and `map` for the live map; its `fleet` scope is currently marked as not used. The completed-flight sync uses NewSky's `flights/bydate` endpoint, but this does not provide a structured parked-aircraft position feed. The official ECV live map remains available at `https://newsky.app/map/ecv`; Route Centre does not infer a parked location from historical flights or an airborne destination.

## Website content management

The existing Website Content tools remain available to root administrators and delegated `admin` accounts:

- Create, edit, publish and delete website items.
- Upload JPG, PNG or WebP images (maximum 2 MB each).
- Show content on one page or across all pages.
- Import up to 50 website items from a JSON file.
- Update the Discord invite centrally; website links and the booking QR code refresh from the saved setting.

The server creates the `site_items` and `site_settings` tables in Neon at startup. Uploaded images are stored in the database; imported JSON items can include an HTTPS `imageUrl`.

## Applications inbox & Forminit

Pilot and manager application forms keep their existing visual layout and fields. Their submission is sent to Forminit using form ID `lzhwmmwkoq5` and is also copied to the private Neon Applications inbox when the API is available.

For browser submissions, the Forminit form must be set to **Public** authentication mode. Configure the Forminit field blocks to match the existing form fields; the website maps sender fields (first name, last name and email) and text, select, number, phone and URL fields to Forminit's documented `fi-*` names.

New submissions appear in the Applications tab. The inbox supports search, filtering by type and status, viewing submitted answers, private admin notes, status updates, deletion and CSV export. Keep access restricted because application data is personal information.

Only submissions made after the Forminit and inbox integration is deployed are captured in this dashboard. Historical FormSubmit emails are not automatically imported.

## JSON import shape

```json
{
  "items": [
    {
      "title": "New route announced",
      "description": "We have added a new route to our network.",
      "category": "route",
      "targetPage": "routes.html",
      "linkUrl": "routes.html",
      "imageUrl": "https://example.com/route.webp",
      "published": true
    }
  ]
}
```

Supported categories: `news`, `aircraft`, `route`, `team`, `announcement`, `gallery`, `other`.

Supported display targets include `all`, `index.html`, `about.html`, `fleet.html`, `routes.html`, `team.html`, `join.html`, `manual.html`, `contact.html`, `booking.html`, `ranking.html`, `pilot.html`, `manager.html`, `server.html`, `legal.html`, `privacy.html`, `operations-center.html` and `community.html`.


## Production database compute budget

- The production Echo Air Group API uses GitHub Actions as the single scheduled NewSky sync source (every 15 minutes). Set `ENABLE_IN_PROCESS_NEWSKY_SCHEDULER=false` on the production Render service so its fallback timer does not make extra database requests.
- The scheduled backend liveness workflow runs every six hours and calls `/api/liveness`, which does not connect to Postgres. Use `/api/health` only when a real database readiness check is needed.
- Public homepage/status/route widgets refresh their database-backed data every 15 minutes, not every minute, and only while visible.
- Production Neon compute is capped at 0.5 CU maximum and retains scale-to-zero after the Free plan's five-minute idle window.
