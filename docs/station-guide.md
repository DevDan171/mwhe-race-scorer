# Station setup and race day

This is for the person running the race, not for a programmer. The laptop is the hub. Each checkpoint gets one Android phone. The phones and the laptop join the travel router's Wi-Fi. That network has no internet, and it does not need any.

The phone app is MWHE Station. The laptop app is MWHE Race Scorer. They have to be the same version. A phone on a different version can still send punches it already saved, but it is not allowed to go live.

## Before the weekend

1. Install MWHE Race Scorer on the laptop. The steps are in [install-windows.md](install-windows.md).
2. On each phone, download `mwhe-station-<version>.apk` from the same GitHub release as the laptop installer. Android will ask you to allow installs from the browser or Files. That is expected. There is no Play Store listing. Phones that still have the 0.3.0 test build must uninstall that app once, then install the signed 0.4.0 APK. Android will not update a debug test build in place, and two debug builds cannot update each other.
3. The phone needs Android 8 or newer.
4. Set the phone's date and time to automatic, from the network or from GPS. The punch time is the phone's own clock. The laptop does not replace it.
5. Charge the phones. Bring a battery pack for a check that sits out all day.

## Saturday morning, at the trailer

1. Turn on the travel router. Join the laptop and the phones to its Wi-Fi. Do not join a phone hotspot.
2. On the laptop, import the event if it is not already there. Register day-of riders before you send people to the checks. A phone learns about a new rider the next time it syncs.
3. Open **Stations**. The laptop listens for phones on port 8788. The screen lists the addresses, such as `http://192.168.4.20:8788`, and a 6-digit code. If more than one address is listed, use the one that belongs to the travel router.
4. On the phone, **Find laptops** and pick this laptop, then pick Start, a check, or Finish. Finish is the last check on the course. The laptop asks you to **Approve** or **Deny**. Or, on the phone, **Enter code**, type the laptop address and the 6-digit code, and pick the station. A code approves that phone. The phone shows the role and waits for **Pair** before it locks.
5. The phone shows how far its clock is from the laptop. If it says the clock is off by 2 seconds or more, fix the phone's time before **Go live**. Two seconds is the default warning. You can change it on the Stations screen. The punch is still saved either way. The laptop flags it for review.
6. **Go live** on the phone. The screen stays on. Android shows a notification, "MWHE Station is recording", so it is less likely to close the app. Leave that notification alone.
7. If the phone says the versions do not match, do not go live. Install the APK that matches the laptop.

## Start station and finish station

A phone is locked to one job when you confirm: **Start**, a **Check**, or **Finish**. To change the station, the race, or the laptop, open the menu (☰) and use **Reset**. While recording, **Back**, **Home**, and **Change station** ask before they leave. Type RESET after a sync. If punches have not reached the laptop, reset stays locked until they sync. If the laptop is gone, **Full reset** saves an archive on the phone and then asks for ERASE. Reset keeps that archive and the same phone id. Pair again with **Find laptops** or the 6-digit code. On the laptop, **Forget phone** and type FORGET. That kills the old code and keeps punches already received. The forgotten phone says so and does not delete its punches.

**Start.** The laptop sends the row plan: row number, class, rider numbers, and the scheduled time. No rider names. The phone shows **Up next**, then **START ROW N**. One tap sends that row and advances the queue. **Upcoming** lists the rows after it. **Sent** lists rows already started, newest first, with Undo on the latest one only. **Late starter** is collapsed: type a number and press **Start**. That rider's own start overrides their row. Undo voids the last start. It stays on the phone and syncs when the phone can see the laptop again. A change to race setup on the laptop reaches the phone at the next sync.

**Finish.** The finish is the last checkpoint on the course. The phone is the same keypad as a check, with **Finish** on the button. On a lap race a rider can pass the finish once per lap. Every pass is saved. The laptop decides which ones count.

**Checks and the finish on a lap race.** A rider can be punched at the same check on each lap. The phone still asks before a second punch inside the double-tap window (60 seconds unless you change it). The laptop also flags a repeat of the same check that is closer than 2 minutes, so it can be reviewed. It does not throw the time away.

## Updating a phone

When the phone is not recording, it looks for a newer signed release. On the race Wi-Fi it asks the laptop. The laptop has to have downloaded that APK earlier, while it still had internet. When the phone itself has internet, it also looks at the GitHub release. It does not ask while you are punched in and the station is live.

If a newer version is there, the phone shows **Download update**. You tap it, then you tap **Install** on the Android screen. The app does not install itself. If the download is bad, or the check cannot reach the laptop or GitHub, the phone stays quiet.

A debug test build says so on the setup screen and does not offer an update. Uninstall it and install the signed APK from the release.

## At the check

- Type the rider number on the big keypad and press **Punch**. The punch is saved on the phone before anything else happens. A saved number flashes green for under a second and leaves a one-line **Last:** note. A problem flashes red and does not wait for OK. You can type the next number immediately. The punch is still saved when the number is not on the roster. The menu (☰) holds Sync now, Practice, the roster, and reset. **Back** and **Home** ask before they stop recording. **Leave** stops recording and returns to Go live. The screen stays awake while the station is live, and it can sleep again after Leave or after the race ends. Reset stays locked while a real punch has not reached the laptop. **Sync, then reset** still requires the word RESET. Practice punches do not hold reset.

A late starter on Start joins the last row of their class and takes that row's start time. The phone shows the rider, the row, and that time. An unknown number flashes red and is not added.

Version 0.6.0 adds a step bar on the laptop (Import, Rows, Phones, Start, End, Results), a ready board for phones, and a post-race review. A late starter whose class has no row keeps the time they were keyed in, and the director corrects it after the race. The volunteer types the 6-digit code and the laptop chooses the job. Print quick cards from the Phones step.

- If the number is not on the roster, the phone says so and saves the punch anyway. Do not turn the rider around. Fix the roster on the laptop later.
- If the same number is punched again within 60 seconds, the phone asks before it saves a second punch. 60 seconds is the default. The checker can change it on the phone. Set it to 0 to turn the question off.
- **Undo last punch** voids that punch. It stays in the file. The laptop will not score it.
- **Roster** on the phone is name, number, and class only. Birthdays, phone numbers, email, and emergency contacts are not on the phone.

## Getting punches back to the laptop

When the phone can see the travel router, open the menu (☰) and press **Sync now**, or open **Sync** and press **Sync with the laptop**. The phone sends every punch. The laptop sends roster changes the phone does not have yet. Syncing twice does not double the punches. There is no QR or paste path. Punches stay on the phone until it can reach the laptop.

## If the network dies

Punches are stored on each phone and sync when the phone is back in range. If the travel router fails, start a phone hotspot or a spare router, put the laptop and the phones on it, and use **Find laptops** again. Keep paper backup sheets at the key checks. Enter those times on the laptop under **Paper backup**.

## After the race

Open **Scoring** on the laptop. Phone punches and paper punches are in one list. A paper sheet is entered under **Paper backup**: number, check, and the time written on the sheet. Void a punch there if a checker recorded a mistake and the phone already left.

A punch after the rider's time limit is stored and is not scored. That rule was already in the scoring engine. Lap counts are not enforced.

Emergency contacts stay on the laptop. They are not in the station sync, the results, or the logs.
