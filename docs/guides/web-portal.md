# Web portal

The web portal is the Reaper Mesh app that runs in your browser. It connects to one board over
USB or Bluetooth and gives you messaging, a map, the list of nodes heard and every device
setting. It looks and works like the Reaper Mesh mobile app, and either can read the other's
QR codes.

Open it at **<https://reapermesh.com/web/>**, published from the latest `main` (D54). Use
Chrome, Edge or Brave: USB needs Web Serial and Bluetooth needs Web Bluetooth, which Safari and
Firefox do not have. Your messages, keys and settings stay in your browser; the site only serves
the app.

To run it from source:

```sh
npm ci --ignore-scripts
npm run dev:web
```

Open the address it prints (normally <http://127.0.0.1:5173/>). `npm run build:web` builds a
static copy into `dist/web/`.

## The tabs

| Tab | What's there |
| --- | --- |
| **Comms** | Channels and direct messages with real delivery states, and two-tap brevity phrases |
| **Map** | Nodes, your position, points and areas, measuring, shared items, MGRS or decimal readout |
| **Nodes** | Everyone heard, when, how far away, and discovery |
| **Device** | Live status and every device setting |

The tabs sit on a rail down the left side, or along the bottom on a narrow screen. Night (dark)
is the default theme; switch to Day in **Device → App settings**.

## Connecting

- **The first time you open it,** it offers [a short walkthrough](first-message.md#let-the-app-show-you). **Skip** ends
  it for good.
- **Connect over USB** or **Connect over Bluetooth** opens the browser's device chooser.
  Bluetooth needs the board paired first (see [Bluetooth](#bluetooth)). If nothing answers, the
  page says so and links to the firmware installer.
- **Your radios** lists boards you have used before. Select one to reconnect without the
  chooser. The trash button forgets it. Two boards of the same type can look identical to the
  browser, so the portal checks who answered, and leaves a board that is not the one you selected.
- The line at the bottom says which version you are using, then the commit it was built from and its
  date. The website updates between releases, so quote the whole line when you report a problem. It is
  also in **Device → App settings**, under About.
- **Use simulated radio** needs no hardware. **Open without a radio** shows saved messages
  and the map.
- **Rejoin on load** (on by default) reconnects to the last board when the page opens. Opening
  a USB port restarts some boards (the Heltec's CP2102 does), so turn this off if that matters.
- **Reloading keeps your place:** the tab, the Device page or channel, and the conversation you had
  open. A new window or the reopened desktop app starts there too, once a device is connected. A page
  showing a QR code comes back as the page before it, because the code can hold a key. Typed drafts,
  unsaved settings and the map's position are not kept.

If the link drops, you stay in the app. A banner shows while the portal retries after 2, 4, 8,
15 and 30 seconds, or at once when you plug the cable back in. It rejoins only the board you were
using; if another one is plugged in, the banner says so. **Nothing is resent**: messages
and saves with an unknown result are only *checked*. **Disconnect** returns to the connect
screen.

## Comms

- **Channels** come first, then **direct** conversations. A lock marks an encrypted one, and the open
  conversation says who can read it. Search and the All, Channels and Direct filters narrow the list.
- **Sent messages** show a delivery icon; select one to see its state in words. *Transmitted*
  is not delivery. For a direct message, *reached their radio* means the destination board received it, and
  *delivered* means the other person's app opened it, not that they read it.
- **Copy** and, when it was not confirmed, **Send again** are with the delivery state. Sending again
  makes a new message.
- A message with an **unknown** outcome has a **Check** button, and is checked once on each
  connection. Checking never sends it again.
- **React** to a message with the smiley beside it: 👍 👎 ❤️ 😂 ‼️ or ❓. Select your reaction again to take it back. Rest
  on one to see who chose it. A reaction is as private as the message it is on, and works like it does in the
  [phone app](phone-app.md#reactions) (D84).
- **Brevity phrases** (Need help, Received, Moving, Holding, At rally, All clear) sit above the
  message box. Press once to arm and again to send. An armed phrase disarms after 3 seconds.
- **Enter** sends; **Shift+Enter** adds a line. The byte counter appears within 200 bytes of the
  limit (1,024 bytes, 958 in a direct message, 907 on a private channel, 951 if you sign on Public). Drafts are kept per
  conversation until you reload. You can keep typing the next message while the last one is still going to the board.
- **Order.** Messages are listed in the order this browser learned of them, sent and received
  together.
- **Deleting** a message or conversation removes it from this browser only; a message already
  queued may still go out. Deleting a *channel* conversation removes the channel from the board
  too. Public cannot be deleted.
- **Direct messages are always private** (D73), including phrases and shared map items. If the other person's key
  hasn't arrived, the message waits with **Cancel**, and **Scan their code** and **Ask again** are above the
  message box. If someone uses a new key as them, a notice there offers
  **Use new key…** and **Keep old key**. Until you choose, messages go to the key you know. See
  [Private direct messages](direct-messages.md). You can only message a node that has been heard.
- An encrypted message that cannot be read says why, and is never shown unless it
  authenticated. An unencrypted message on a private channel is hidden until you select **Show**.
  Messages from before the key stay as they were.
- **Signed or not** is next to the time of each message you receive on a channel (D79). Rest on it to see what it
  means. A message that isn't signed with the sender's key says *This may not be from …*. On Public, **Get their
  key** asks for the key that a signature needs.
- **Written …** next to the time means the message was written well before it arrived.
- **Without a key,** sending is off on a private channel until you scan its code (D81).
- **Notices** above the list say when a board still needs setting up and when messages were missed.
  Above the message box, one says when someone on the channel uses a different key.

## Channels

New to channels? [Private channels](private-channels.md) has the steps. This is what each page holds.

The **+** at the top of Comms starts a channel. **Create a channel** asks for its name, shows its QR code for the
others to scan, and then **Open conversation** goes to it. **Join with a code** opens the scanner and then the
channel's conversation. Back returns to Comms at any step. Without a radio both are off. With all 8 slots in
use only joining is on, because a code may be for a channel you already have.

For everything else, open **Device → Channels**.

- **New channel** takes a name of up to 8 letters, digits, `-` or `_`, and gets a random channel
  ID and key. The name can't be changed later.
- **Share** shows the channel's QR code (always dark on white), with **Download QR code**,
  **Copy as text** and, where supported, **Share QR code**. If the code includes the key, the
  page warns you: anyone with the code can read the channel. An encrypted channel cannot be shared
  while this browser lacks its key.
- **Scan a channel QR code** reads a code with the camera, from an image file, or pasted as
  text, with or without the message around it, and tells you whether it is encrypted before anything changes. If its key
  differs from yours, it asks before replacing yours, and says whether the code's key is newer or older.
- A channel's page shows whether it is encrypted, and has **Remove channel from radio**. Removing
  keeps its history and key in this browser, so rejoining restores them. A channel with a key is
  always encrypted. One without a key can't be used. It has **Create a key**, unless other people already encrypt it.
  Then it asks you to scan their code.
- **Public** is permanent and always open: anyone nearby can read it. It has no key or code. **Sign what I send on
  Public** is off by default. See [Security and privacy](security.md#sign-what-you-send-on-public).
- **Meshtastic and MeshCore.** On a Heltec V4, **Device → Range and power** has a switch to send and receive Public
  on both networks. It is off by default, and you may miss messages while it is on. See
  [Public with Meshtastic and MeshCore](meshtastic-and-meshcore.md).

Codes are `RMCH1` invites and `RMKEY1` key bundles. The scanner also reads a person's `RMID1` code and
your own `RMPRIV1` private key. See [Security and privacy](security.md).

## Map

The map fills the tab with tools floating over it. Tiles load from Esri's Dark, Topo and
Satellite services. Areas you [downloaded](map.md#before-you-lose-signal) take their place when there is no internet, and
nodes and messages keep working without any map. A browser that has opened the published portal once can open it again
without internet.

- **Left column:** drop a point at the crosshair, measure, draw an area, layers and map downloads, saved items,
  track. **Right column:** zoom, follow my position, fit everything, full screen (Escape leaves).
- **Readout:** the crosshair's coordinate in MGRS or decimal degrees. Select it to switch. While
  following, it also shows heading, speed and elevation.
- **Right-click or long-press** the map to add a point or start an area there.
- **Markers:** a node not heard for 15 minutes is dimmed (which does not mean it is offline).
  Select one for its last report, range and bearing.
- **Your position** is marked with its age once it is more than 2 minutes old.
- **Items** have Share, Edit and Details. Saving is local and works without a connection.
- **Share** always asks which conversation to send to, and says who can read each one. Received items appear as cards in
  the conversation with **Add to map** and **Dismiss**; nothing changes your map until you accept.

Your location is asked for only when you follow your position, record a track, share it, or choose **This
browser** in **Device → Announce my position**, and stays on this computer otherwise. Plugins can add new item types; see
[Plugins](plugins.md). The sharing format is in [Shared map items](../reference/map-sharing.md).

### Following, trails and tracks

These match the mobile app (D59), adapted for a browser and for a laptop in a vehicle.

- **Follow my position** keeps the map centred on you; select it again or drag the map to stop.
  The map stays north up, and your dot shows an arrow for the way you face or travel. The readout
  shows heading, speed and elevation. On a laptop the heading comes from your direction of travel
  while moving; on a phone or tablet, from its compass. A heading in amber needs the compass
  calibrated. Elevation shows only with a USB GPS, because browsers report a height that can be
  tens of metres off.
- **Trails.** Each node that reports positions leaves a trail of the last hour, fading with age.
  Hide them with the Devices layer.
- **Track** (footprints button) records where this computer goes: **Start**, **Stop**, save as GPX,
  and clear. One track is kept; starting a new one replaces it. It records only while the page is
  open. In a browser, keep the tab in front, because browsers may pause location in a hidden tab.
  A track left recording when the page closes is kept, stopped. While you stay put it adds no
  points. After 20,000 points it keeps every second one and carries on, and it warns you if browser
  storage is full and the newest points are not saved.
- **Keep screen on** (App settings) keeps the screen, and in the desktop app the computer, awake while
  following or recording.

### USB GPS

Most laptops have no GPS, and their Wi-Fi location has no speed or heading. For a laptop in a
vehicle, plug in a USB GPS receiver that sends NMEA (nearly all do), then in **App settings →
location** choose **USB GPS** and **Connect GPS receiver**. Pick the receiver's port, which is not
the radio's. The portal finds its speed (4800 to 115200 baud), remembers it, reconnects on the next
visit, and picks it up again if the cable is pulled and replugged. The GPS then feeds following,
tracks and **Device → Announce my position → This browser**. It needs Chrome, Edge or the desktop app.

## Nodes

Every radio yours has heard, in two lists:

- **People**, with name, ID, how long ago, and distance and bearing when they report a position. **Message** opens a
  direct conversation. **Test** opens [Test a connection](#test-a-connection) with that radio picked.
- **Repeaters**, with what each one last said: battery, running time and packets passed on. **Check** asks again. There is
  no Message button, because nobody reads what is sent to a repeater. They aren't listed in Comms either. See
  [Set up a repeater](repeater.md#look-after-it).

**Discover** asks nearby radios to identify themselves. They answer only if they have replies turned on, and a repeater
always does. The trash button forgets a radio until it is heard again; its messages stay.

## Device settings

The Device tab shows the board's link state, radio, power, nodes heard, packet counts and memory,
then a list in four groups. The phone app has the same groups, names and order. Where everything lives, and why, is in
[Where things live in the apps](../contributing/app-layout.md).

| Group | Page | What it holds |
| --- | --- | --- |
| **This radio** | **General** | Every setting stored on the radio, in sections (below). **Range and power**, **Announce my position**, **Discovery** and **Screen and light** open it at that section |
| | **Radio network** | Open mode or a team, adding this radio as a member or relay, and key rotation. See [Set up a team](teams.md) |
| | **Channels** | See [Channels](#channels) |
| | **Use as a repeater** | Makes this radio a repeater with one switch, and shows how it is doing. See [Set up a repeater](repeater.md) |
| | **Bluetooth pairing** | Start pairing over USB, see the passkey, pair this browser |
| **People and privacy** | **Private messages** | Your code for others to scan, scanning theirs, and copying your private key to your other device. See [Private direct messages](direct-messages.md) |
| | **Share my location** | Your place, encrypted, for chosen people and private channels. See [Sharing your location](#sharing-your-location) |
| **Tools** | **Test a connection** | One test, or a field test while you move. See [Test a connection](#test-a-connection) |
| | **Update firmware** | Checks for new firmware and sends it to this radio over Bluetooth or USB. See [Update without a cable](flashing-firmware.md#update-without-a-cable). It also opens the [firmware installer](flashing-firmware.md#install-from-your-browser), which needs the USB port, so the portal disconnects |
| | **Diagnostics** | Technical status |
| | **Radio ID and reset** | [A new random ID, or erasing the radio](security.md#new-id-or-erase-a-radio) |
| **This app** | **App settings** | Theme, units, coordinate format, bearings in degrees or mils, true or magnetic heading, keeping the screen on, message notifications, the location source (this browser or a USB GPS), Rejoin on load, your radios, PIN lock, erasing local data, exporting or resetting saved history, the getting started steps, and which version this is |
| | **Plugins** | JSON plugins |

One rule covers saving. **General is the only page with a Save button.** Everything on it waits for
Save, and one save writes all of it. Every other page acts at once: a button there does its job when
you press it, and a preference in App settings is kept as soon as you change it.

### General

General holds the board's settings in five sections, in the order a new board needs them. The row
of buttons at the top jumps to a section.

| Section | Settings |
| --- | --- |
| **Name and region** | Radio name and region. Only US is implemented; any other region turns the radio off |
| **Range and power** | Mode (Off, Listen, Mesh), transmit power, boost (on boards that have it), relay and range. **Range** is Long range or Fast, and every board in a group needs the same one. It also links to **Radio network** |
| **Announce my position** | Off, a fixed point, or this browser's location, whether to share it, and how exact: exact, about 100 m or about 1 km. **Off** also erases the place from the board |
| **Discovery** | Automatic announcements and replies, each off by default, every 1, 5 or 15 minutes or hourly |
| **Screen and light** | Screen timeout, wake on message, and the status light |

Nothing changes on the board until you select **Save**. The bar at the bottom of the page always
says where things stand:

- **Everything on this page is saved on the radio** when there is nothing to save.
- **Not saved yet**, with the sections you changed. Each of those sections is also marked
  **Edited**. Putting a value back removes the mark.
- **Saving to the radio**, then **Saved to the radio** once the board confirms it, or the reason
  it did not save.

**Discard** puts every section back to what the board holds. Unsaved changes stay if you leave the
page or the tab, and the Device list shows **Unsaved changes** on General until you save or discard
them. They also survive a change made elsewhere, such as adding a channel, unless that change
touched a section you are editing; then the bar asks you to discard. While a Position change is
waiting, the portal stops sending this browser's location to the board.

Region and radio mode are in one draft, so a new board can go to US and Mesh in a single save.
Mesh and Listen need the US region; choosing any other region sets the mode to Off as you choose
it.

### Setting up a new board

A board that has no region, whose radio is not in Mesh, or that has no radio network cannot take
part in the mesh yet. While
that is so, the Device tab shows a **Finish setting up** card with the steps in order, a tick on
each one that is done, and the place to do it one click away:

1. **Region** (General, Name and region).
2. **Radio mode** (General, Range and power). Choose **Mesh**, and turn **Relay** on for a board that should
   forward other nodes' messages. For one you leave somewhere, use [Use as a repeater](repeater.md) instead.
3. **Radio network** (its own page). A board sends nothing until one is chosen.
4. **Radio name** (General, Name and region).

Steps 1, 2 and 4 are one save. The card goes away when the board has a region, is in Mesh and has
a radio network.
**Hide** removes it for a board you mean to leave in Listen; that is remembered in this browser for
that board.

### Sharing your location

There are two ways, and they don't mix:

- **Device → Share my location** sends it encrypted to up to four people and private channels you choose. Pick
  how exact it is and for how long, then **Start sharing**. The map and the Device page say while it is on.
  It updates after you move, about every 5 minutes at most on Long range, while the portal is open and connected.
  **Stop sharing** takes you off their maps. Starting turns off the open way for that board.
- **Device → Announce my position** puts it in the board's announcements. In Open mode anyone in range can read it. On a
  team, everyone on the team can.

People you can choose are those you have written with or checked by their code. Public can't be chosen.
Someone who shares with you appears on the map and in **Nodes**, marked as shared privately.

### Following this browser

**Announce my position → This browser** saves your browser's location to the board as its fixed position, turns sharing on, and
keeps updating it while the page is open. To spare the board's flash, it updates only after you move 25 m, no more
often than once per beacon interval, and ignores fixes worse than 100 m. **How exact** starts at about 1 km, and the
place is rounded before the board gets it. In Open mode anyone in range can read it, even if your channels are
encrypted. To share it with chosen people only, see [Sharing your location](#sharing-your-location).

The choice is for that board only. This browser remembers it for each board, and following starts
when the board confirms the save. Connecting another board, such as a new repeater, writes nothing
to it and leaves its sharing as it was, until you choose **This browser** on that board too. Saving
**Off** or **Fixed point** stops it for that board. So does turning sharing off in another app: off
wins, and the portal says that it stopped. Erasing local data forgets it for every
board.

### Test a connection

**Device → Test a connection** tests the link between your radio and one other. Pick it, then:

- **Test once** sends one short test and shows how well the two hear each other. A repeater also says how it is doing.
  It has to be in direct reach, and tries three times before it says that there was no answer.
- **Start field test** repeats it while you move, to find how far your radio reaches.

### Field test

Choose the other radio and press **Start field test**, then walk or drive. The portal sends a small test every few seconds, whichever tab is open,
and nobody has to be at the other board. Both boards need firmware `v0.13.0` or later, the same range
setting and the same radio network, and the other board must be in Mesh mode.

- **Answered** is the share of tests that came back, with the last ten apart, and **Farthest answered**
  is the longest distance that worked. Distances need this computer's location and a position from the
  other board, so give a fixed board a fixed position first.
- Each result shows how well each board heard the other: signal strength in dBm, and how far above or
  below the noise in dB. Long range still works several dB below the noise.
- With **Boost** on for either board, tests on Long range can be about 35 seconds apart, and the page
  says so. Turn Boost off on both boards for a field test.
- **Show on map** marks answered tests as green dots and unanswered ones as red rings. **Save CSV** has
  every result. The map's layers menu hides them.
- If the link to your board drops, the test waits and carries on when it returns. Tests are not
  messages: they never appear in Comms, and other boards do not relay them.
- The last test is kept in this browser until you clear it or start another.

## Notifications

With **App settings → Message notifications** set to **Sender only** (the default) or **Full text**,
a message that arrives while the portal is in the background shows a notification. The browser
asks permission the first time you choose a setting. Selecting a notification opens its
conversation. Nothing arrives while the page is closed, because there is no push service, and
nothing about notifications leaves this computer.

## Bluetooth

USB and Bluetooth reach the same board and share its history. To pair:

1. Connect over USB, open **Device → Bluetooth pairing** and select **Start pairing**, or hold the
   board's main button for 5 seconds.
2. Select **Pair this browser** (or pair a phone from the phone), then enter the passkey shown
   on the board's screen.

Web Bluetooth needs HTTPS or localhost. Chrome and Edge include it; Brave may need it enabled in
`brave://flags`. Details: [Bluetooth link](../reference/bluetooth.md).

## Under the hood

For technical readers: how the portal keeps state correct.

- **Saves are revision-checked.** General keeps one draft of the board's settings and writes it
  as one configuration, so a save is all or nothing. If the board's settings change while you are
  editing, sections you have not touched follow the board, and a change to a section you are
  editing blocks saving until you discard your edits. A save is only confirmed once the board
  reports it committed. An unknown save is queried once per connection and never resubmitted.
- **Messages are journaled before they are sent.** The USB identity, request counters and
  bounded history are saved to browser storage before each command, so a reload restores
  unfinished work as unknown and never resumes a partial send.
- **History limits.** The browser keeps a rolling 160 sent messages. Up to 32 *unresolved*
  messages (unknown outcomes or unacknowledged direct messages) are protected; at that limit the
  composer asks you to check or delete one. It never drops uncertain work silently. The journal
  is capped at 1 MiB, and received history at 192 messages per device. Past that, the oldest
  message of the busiest conversation goes first, so one busy channel does not push out a quiet
  one.
- **One writer at a time.** A Web Lock lets only one tab write; a second tab is read-only.
  Clearing browser data creates a new identity, which can use another of the board's owner
  slots.
- **Deletion is local.** Deleting removes messages from this browser and leaves small
  identity-only records so the board's inbox does not download them again. The read and deleted
  records are bounded: those for messages this browser no longer holds go first, and deletions
  last. It never cancels
  radio work, erases the board's inbox or removes anyone else's copy.
- **Unread counts are local.** Reading sends no receipt. The browser title shows `(N) Reaper
  Mesh` for unread messages.
- **No invented data.** The board has no clock, so times are when this browser first saw a
  message. All content is shown as text, never HTML.
- **With a PIN,** the map, tracks, field tests and heard places are encrypted too (D82).
- **Storage keys** are namespaced `reaper-mesh.*` in local storage, for example
  `reaper-mesh.message-ui.v1` and `reaper-mesh.nodes.v1.*`.

The code lives in `agents/web/`: `main.ts` wires the UI modules and runs the render loop,
`app-state.ts` holds shared state, and each area has a `*-ui.ts` module. The General page's
draft (what is pending, and what a save writes) is in `settings-draft.ts` and `model.ts`, which
have no interface code. Protocol and recovery logic is in `packages/agent-core/`, not the UI. The simulated radio is
`packages/simulator/field-device.ts`.
