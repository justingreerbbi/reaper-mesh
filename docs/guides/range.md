# Get more range

LoRa radio works best when the two antennas can "see" each other. Where you put the radio matters more than any
setting. Try these in order.

## 1. Put it higher and in the open

- Get above what's in the way: a hill, a roof, an upstairs window.
- Hold the radio away from your body, and out of a pocket or metal box.
- In a car, put the antenna outside. Metal and coated glass block a lot of the signal.
- Keep the antenna upright, the same way as the other person's.

## 2. Use a proper 915 MHz antenna

The small antenna in the box is often the weakest part. Check that yours is made for **915 MHz**, and that it is
screwed on all the way. Never send without one, because that can damage the radio.

## 3. Check the settings

| Setting | Choose | Why |
| --- | --- | --- |
| **Range** | **Long range** | It reaches much farther than Fast, but messages take longer. Everyone in the group needs the same one |
| **Transmit power** | **High** | This is the default. Your board's [page](../boards/README.md) has the real numbers |
| **Boost** | **Off** with Long range | It gives a T-Beam about 3 dB more, but limits how much it may send, so long messages won't finish |

They are in **Device → Range and power**.

## 4. Put a radio in between

A radio with **Relay** on passes messages along, so a third radio on high ground can join two people who can't hear each
other. It needs the same **Range** and **radio network** as yours.

For a radio that you leave there, one switch does it all: [Set up a repeater](repeater.md). A radio someone carries only
needs **Relay**, in **Device → Range and power**.

Find each other in **Nodes** while you are still close. **Discover** only reaches radios yours can hear directly, and
doesn't pass through the one in between.

A message can pass through up to 5 radios on **Long range** and 7 on **Fast**. There is nothing to set. Each radio on the
way adds time and another chance to lose the message, so a few well-placed radios work better than a long row. Public
and private channels are sent once and never repeated, so they lose more over a long way.

Relaying has been tested with three radios on a desk, not yet with radios far apart. More than one radio in between has
only been tried in simulation.

### It learns the best route

You don't have to set anything up. The first private message to someone goes through every radio in reach, and finds
the way. The next ones go only through the radios they need. That leaves more room on the air for everyone.

- To see it, tap a private message you sent. It says **learned route**, and whether it went straight there or through
  other radios.
- If a radio on the way is switched off or moves, the message goes through every radio again. It can take a few
  seconds longer.
- A route is learned again after 15 minutes, because people move.
- Public and private channels always go through every radio.

Every radio needs firmware `v0.15.0` or newer. This has been tested in simulation, and on a desk with one real relay
between two radios.

### See the route a message took

You can see the name of each radio that passed on a private message. This is off until you turn it on:

1. Open **Device**, then **Private messages**, and turn on **Show the route of my private messages**. Or tap a private
   message you sent, and choose **Show routes**.
2. Send a private message.
3. Tap it once it has arrived. It shows the way, such as **You → Relay Ridge → Alpha 1**.

The [phone app guide](phone-app.md#reactions) has a picture of it.

- **A radio you haven't met** is one that your app has no name for yet.
- It may say that the route isn't known. The message still arrived, but its answer came back without the route. In a
  simulated busy network this happened to about one message in six.
- After a route is learned, you see the way the answer came back. That is nearly always the way the message went.
- The first message to someone new has no route to show. Public and private channels never do.
- **Every radio needs firmware `v0.17.0`**, theirs and the ones between you. Older radios drop messages that ask for
  their route.
- It tells people nearby a little more. [What that is](security.md#what-strangers-can-see)

This has been tested in simulation, and on a desk with one real relay between two radios.

## Measure it

**Test once** tells you how well two radios hear each other right now. The field test repeats that while you move, and
shows where your radio still gets an answer.

1. Leave the other radio on, somewhere high. Give it a fixed position, so the app can work out the distance.
2. Turn **Boost** off on both.
3. Open **Device → Test a connection**, pick the other radio and press **Start field test**.
4. Walk or drive away. Nobody has to be at the other radio.
5. Look at the farthest answer, on the page or on the map.

<p align="center">
  <img src="../assets/screenshots/phone-field-test.png" alt="Two phone screens: the Device page with its groups of settings, and Test a connection showing how a repeater is doing." width="55%">
</p>

The [web portal guide](web-portal.md#field-test) explains each number. Both radios need firmware `v0.13.0` or later.

## What to expect

The project's own tests got answers from **461 m** on foot, and from **1,521 m** in a truck, with the other radio 25
feet up in a tree. Your result can be much better or much worse. The full list is in
[Status](../overview/status.md#field-qualification).

## If it's still short

| What you see | Try this |
| --- | --- |
| It works close up and fails across the street | Check that the antenna is tight and made for 915 MHz. Try another one |
| They hear you, but you don't hear them | Their radio may send with less power. Raise it, or give it the better antenna |
| Messages are slow | That is normal on Long range. A long message can take many seconds |
| Nothing at all | See [Troubleshooting](troubleshooting.md#messages-dont-arrive) |
