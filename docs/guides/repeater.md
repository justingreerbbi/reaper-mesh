# Set up a repeater

A repeater is a radio you put somewhere high and leave. It passes messages on, so people who can't hear each other
directly still get them. One switch sets everything a repeater needs.

What has been tried on real radios, and what hasn't, is in [Status](../overview/status.md).

## What you need

| You need | Why |
| --- | --- |
| A radio with firmware `v0.18.0` or newer | Any [supported board](../boards/README.md). Your own radio needs it too if you want to check the repeater |
| Power that lasts | A wall plug, or solar with a battery. These radios don't sleep, so a battery alone runs down |
| Its antenna, attached before you power it | Sending without one can damage the radio |
| A high place with a clear view | Height helps more than anything else. See [Get more range](range.md) |

Reaper Mesh can only send in the US region for now, so a repeater only works there.

## Turn it on

Do this at home, before you put the radio in its place.

1. Connect to the radio, and open **Device → Use as a repeater**.
2. Give it a name that says where it is, such as `Water tower`.
3. If you have a team, choose **who it works for**: your team, or everyone nearby.
4. Check that **Range** matches the radios it will help. A repeater on **Fast** does nothing for radios on
   **Long range**.
5. Press **Use as a repeater**.

Then disconnect and put it in its place. It starts again by itself after a power cut.

## What changes

The radio takes care of these itself, so there is nothing to set:

- It passes messages on, at high power.
- It doesn't take in messages, and the app doesn't let you write from it.
- It doesn't announce itself or its position. When someone nearby presses **Discover**, it answers with
  its name and says that it is a repeater, so their app lists it under **Repeaters** and never offers to message it.
- It uses Reaper Mesh only, not Meshtastic or MeshCore.

You can still change its name, range and screen settings. Your other settings are kept, and come back when you choose
**Stop using as a repeater**.

Its screen shows **REPEATER**, its name, its battery, and how many packets it has passed on. A long message is several
packets. The count starts at zero after each restart.

## Look after it

Nothing needs doing from day to day. If the radio inside stops responding, the repeater starts it again, and restarts
completely if that hasn't helped within 10 minutes.

To see how it is doing without climbing up:

1. Go near enough for your radio to reach it directly.
2. Open the **Nodes** tab and find it under **Repeaters**. If it isn't there, press **Discover**.
3. Press **Check**, then **Test once**.

It tells you its battery, how long it has been running, how much it has passed on, and how well the two radios hear each
other. A short running time means that it restarted, often because of its power. The **Repeaters** list keeps what it
last said. The same page is in **Device → Test a connection**.

If it still shows up under **People**, it has firmware older than `v0.20.0`, or your own radio does. Press **Test** on
its card once, and it moves to **Repeaters**.

## Battery and solar

A Heltec or a T-Beam reports its battery as a percentage. A RAK4631 reports only a **voltage**, measured at the battery
connector of its base board. For one lithium cell, or several side by side:

| Voltage | What it means |
| --- | --- |
| About 4.2 V | Full |
| About 3.65 V or less | Low. The app says so |
| About 3.3 V | Empty |

**It can't tell you that it is charging.** Look at two readings: if the voltage is higher in the afternoon than it was in
the morning, the sun is charging it.

With a solar charge controller, what the radio can see depends on the wiring:

- **The battery's own voltage reaches the battery connector:** the reading follows the battery.
- **The controller feeds a fixed voltage instead:** the reading stays the same until the power is gone, so it says
  nothing about the battery.

> [!WARNING]
> RAKwireless rates the battery connector of its base boards for 4.3 V at most. Measure what your controller puts out
> before you plug it in.

The RAK4631's reading needs firmware `v0.20.0`, and has not been compared with a meter on a real radio yet.

## For a team

A repeater for a team passes your team's messages on but can't read them. If it is stolen, your messages stay private.

It holds no key to answer a check with, so **Check** doesn't work on it. Look at its screen, or see whether messages
still arrive through it.

If you stop using it as a repeater, it stays a relay for the team. To use it as a normal radio again, open **Device →
Radio network** and add it to the team as a member, or choose Open mode.

## Limits

- **Check doesn't pass through other radios.** Yours has to be in direct range of the repeater.
- **You can't change its settings from a distance.** Connect to it with Bluetooth or USB.
- **More repeaters aren't always better.** Each one sends every message again, on air that everyone shares. Start with
  one good spot.

## Updating it

If it runs `v0.19.0` or newer, you can update it over Bluetooth from the ground, without taking it down. Before you put it
up, open **Device → Update firmware** and turn on **Allow without the button**, because nobody can hold its button
up there. Any phone paired with it can then update it. See
[Update without a cable](flashing-firmware.md#update-without-a-cable).

## Privacy

- A repeater can't read private messages, and it keeps no messages.
- If it works for everyone, anyone in direct range can see its name, battery and running time. Choose a name you are
  happy for strangers to read.
- What strangers can see of your messages doesn't change. See
  [Security and privacy](security.md#what-strangers-can-see).

## If something doesn't work

| Problem | Try this |
| --- | --- |
| The page says to update the radio | Install the newest firmware. See [Flashing firmware](flashing-firmware.md) |
| Messages don't get through it | Check that every radio has the same **Range** and the same network: Open mode, or the same team |
| **Check** gets no answer | Move closer. If it stays quiet nearby, check its power and antenna, and that nobody turned it off as a repeater |
| **Check** says it isn't set as a repeater | You may have picked another radio, or someone turned it off. Connect to it and turn it on |
| It is listed under **People** | Update both radios to `v0.20.0`, or press **Test** on its card once |
| Its battery is low | Give it a bigger solar panel or battery, or a wall plug |
| A message to the repeater wasn't delivered | That is normal. Nobody reads messages sent to it |

Why it works this way is in [decision D90](../contributing/decisions.md#d90-one-switch-for-a-repeater) and
[D92](../contributing/decisions.md#d92-a-repeater-says-that-it-is-one).
