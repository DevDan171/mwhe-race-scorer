# MWHE Race Scorer — v1 System Specification

This document is the source of truth for the first production iteration (v1) of the Windows PC Hub (`apps/laptop`) and Android Station App (`apps/station`).

## 1. MidwestHardEnduro.com (Online App)

Events are created by Admins and Race Directors. An event can contain multiple races.
Each race configures:

1. Included classes and class-to-start-row mappings (a class can occupy multiple rows).
2. Gap between start rows in seconds (60 seconds standard).
3. Row 1 planned start date/time (remaining rows project automatically by row gap).
4. Ordered checkpoints per lap (the final check is the Finish line).
5. Race type: **Timed event** or **Specific lap count**. Both timed events and lap-count events support multiple laps (multiple passes of checkpoints and the Finish line).
6. Rider-to-row assignments and online pre-registrations.

## 2. PC App — Sign-In, Event Loading & Registration

1. Sign in as a Race Director or Admin to view all events on the site.
2. Download event race details, pre-registrations, and the full series rider list locally for offline use.
3. Add, view, and move riders between start rows across **all races** in the downloaded event.
4. Register riders on-site:
   - Existing series rider: look up by series bike number and add to the event.
   - New series rider: register for the series and the event, then upload to the web app when online. Bike numbers must be unique.

## 3. LAN Setup & Phone Linking

1. Offline LAN via a password-protected **GL.iNet GL-SFT1200 Opal** travel router (laptop on a static DHCP IP such as `192.168.8.100`).
2. Per race: **1 Start Phone**, **1 Finish Phone**, and **X Check Phones** (matching the race's checkpoints).
3. Phone connects to the LAN, enters the laptop IP + the unique **6-digit code** displayed on the PC app, selects the **Race**, selects **Start / Check / Finish**, and confirms.
4. Unpairing from a station/race is allowed **only prior to scoring any riders**, with confirmation.
5. The PC app displays which phone is paired to Start, each Checkpoint, and Finish for every race.
6. Phone timestamps are aligned to the **laptop clock measured at pairing** (and verified via RTT midpoint on sync).
7. Both PC and phone apps display their matching semantic version number (`vMAJOR.MINOR.PATCH`).

## 4. Phone App — Start Phone

- Displays Starter role header and lists all rows with assigned riders.
- Tapping **Start Row 1** captures the time to **0.1s** and starts an **automatic countdown** for remaining rows projected from Row 1's actual start.
- Displays prior started rows + times (`0.1s`) and upcoming rows + projected start times.
- Includes **Pause / Resume** countdown and **Manual Override** (sending a row early captures the manual input time).
- On every row start: **blinks green for 2 seconds** and **vibrates twice**.

## 5. Phone App — Check & Finish Phones

- Header clearly displays the paired Checkpoint name or **Finish**.
- Large keypad with Clear / Backspace and a large **Punch** key capturing to **0.1s**.
- Top log shows the last punched rider: **Number, Name, Class, Time (`0.1s`)**, plus a one-tap **Undo last punch** button.
- Rider recognized for that race: flashes green + vibrates once.
- Rider not recognized for that race: flashes red + shows "Not recognized" in the top log while still saving the punch for Punch Review.
- Shows punches taken, punches synced with the laptop, and punches remaining to sync.

## 6. Syncing Phones to the Base Laptop

1. Start phone may sync after all rows are sent; the PC app then shows live **time remaining** for a timed event.
2. The race must conclude prior to syncing checkpoint and finish phones to the laptop base.
3. For a timed event, the default cutoff is a single global **Race End Time = Row 1 actual start + race duration** (editable by Admin/RD). Punches after Race End Time do not count and are highlighted in Punch Review; editing Race End Time immediately recalculates which punches count.
4. Sync feedback on the phone:
   - All synced: green bar around `x/x synced`.
   - Missing punches: red warning to resync.
   - Unable to sync: on-screen list of unsynced punches (`#Number · Time`) so they can be manually entered into the PC app.

## 7. PC App — Punch Review (Per Race)

- Race dropdown selects which race in the event is being reviewed.
- Dedicated, fully **CRUD** and **filterable** rider-by-checkpoint table (`Rider Name, Rider#, Class, Start, Chk 1..N, Finish`, expanding across laps).
- Unregistered or wrong-race riders are **highlighted red** with an **Include / Remove** toggle.
- Missed checks on multi-lap runs are shown chronologically as highlighted **`N/A`** (docking 1 check rather than invalidating subsequent checks on the lap).
- Post-cutoff punches are highlighted and re-scored live if Race End Time is edited.
- **Publish Results** button generates an independent Results snapshot (re-publishable after edits).

## 8. PC App — Results & Print (Per Race)

- Driven strictly by the published snapshot (independent of live Punch Review edits until re-published).
- Views: **Overall Results** and **Class Results**.
- Sorted by **Number of Checks (Desc)** → **Total Time (Asc)**.
- Columns: `Place, Rider#, Rider Name, Class, Chks, Total Time, Start Time, Chk 1..N, Finish` (with segment times + optional per-check split rank like `9:32.8 (3)` and bold fastest split; missed checks highlighted `N/A`).
- **Print Results** produces a clean **landscape** printable layout for Overall and Classes.
