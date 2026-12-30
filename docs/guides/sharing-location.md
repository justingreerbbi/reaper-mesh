# Share your location

There are two ways to show people where you are. Both are off until you turn them on.

| | Who can see it | Where |
| --- | --- | --- |
| **Share my location** | Only the people and private channels you choose | **Device → Share my location** |
| **Position** | Anyone in range, or your whole team if your radio is on one | **Device → Position** in the phone app, **Device → General → Position** in the web app |

If you aren't sure, use **Share my location**.

## Share with people you choose

1. Open **Device → Share my location**.
2. Turn on up to four people or private channels.
3. Choose how exact it is: **Exact**, **About 100 m** or **About 1 km**.
4. Choose for how long: **1 hour**, **8 hours** or **Until I stop**.
5. Select **Start sharing**.

You can only choose people you have written with, or whose code you scanned. Public can't be chosen.

They see you on their map and in **Nodes**. Your place updates as you move, about every 5 minutes at most on Long range. It
updates only while the app is open on screen and connected to your radio.

**Stop sharing** takes you off their maps. Anyone who received your location can keep what they already have.

> [!NOTE]
> This has been tested in simulation, not yet between real radios.

## Let your radio announce it

Use this for a radio that stays in one place, such as a relay, or when everyone nearby may know where you are.

1. Open **Position** and choose a fixed point, or your phone's or browser's location.
2. Choose how exact it is, turn on sharing and save.
3. In **Discovery**, turn on automatic announcements if you want it sent regularly.

In Open mode, anyone in range can read it, even if your channels are private. Turning it off also erases the place from your
radio.

Starting **Share my location** turns this off for that radio, so you don't show your place openly by mistake.

## Good to know

- **The radio's own GPS isn't used,** even on boards that have one. The place comes from your phone, your computer or a
  point you set.
- **Rounding hides where you are inside a square.** Someone can still notice when you move into the next one.
- **On a channel, every member sees it,** including people who join later while you are still sharing.

More about what others can see is in [Security and privacy](security.md#what-strangers-can-see).
