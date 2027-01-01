# Where things live in the apps

The phone, web and desktop apps have the same places, in the same order, with the same names. This page says what goes
where, and how to decide where something new belongs. The reasons are in
[decision D93](decisions.md#d93-one-layout-for-every-app).

## The layout

| Tab | What people come here to do | What it holds |
| --- | --- | --- |
| **Comms** | Talk to someone | Public, private channels and direct messages. Never a repeater |
| **Map** | See a place | People, points, areas, tracks and field test results |
| **Nodes** | See who is out there | **People**, with Message and Test. **Repeaters**, with Check |
| **Device** | Set up the connected radio, or the app | The groups below |

| Device group | Pages |
| --- | --- |
| **This radio** | General, Range and power, Announce my position, Discovery, Screen and light, Radio network, Channels, Use as a repeater, Bluetooth pairing (web and desktop) |
| **People and privacy** | Private messages, Share my location |
| **Tools** | Test a connection, Update firmware, Diagnostics, Radio ID and reset |
| **This app** | App settings, Plugins (web and desktop) |

In the web and desktop apps, the first five pages of **This radio** are sections of one page with one Save button (D63).
On the phone each is a page.

## Rules for placing something

1. **Start from what the person is trying to do.** Something about a person belongs in Comms or on their card. Something
   about a place belongs on the Map.
2. **An action on another radio starts from that radio's card** in Nodes. Setup pages are only about the radio you are
   connected to.
3. **A setting goes by where it is kept:** on the radio under This radio, in the app under This app.
4. **Anything you run to find something out is a tool.**
5. **One name for each thing,** the same in every app and in the docs.
6. **The apps match:** same groups, order and names. Mark what only one app has.
7. **Don't offer what can't work.** Hide it, or say why in one line. A repeater has no Message button.
8. **Reachable in two steps from a tab,** or linked from where the need comes up.

## Before building a feature

Every proposal for something new in an app says these five things, and gets the owner's yes before it is built:

- where it lives, by the rules above
- what it is called
- how someone who has never seen it finds it
- what it replaces or sits next to, if anything
- which docs change with it

If no place fits, say so in the proposal. Don't put it in the nearest page.

## Words

| Say | For | Not |
| --- | --- | --- |
| **Radio** | The hardware, yours or someone else's | board, device, node |
| **Radio ID** | Its random number | Node ID |
| **Repeater** | A radio left somewhere to pass messages on | relay, when one was set up with Use as a repeater |
| **Relay** | The setting that lets an ordinary radio pass messages on, and a team's relay-only role | repeater |
| **Share my location** | Encrypted, to chosen people and private channels | position |
| **Announce my position** | The radio tells everyone in range, or the team | sharing |
| **Location source** | Where the app gets your place: this browser or a USB GPS | Your location |
| **Test once**, **Field test** | One test; repeated tests while you move. Both are in Test a connection | ping |
| **Update firmware** | New firmware, with or without a cable | |

The tabs keep the names **Nodes** and **Device**. Code, the protocol and the reference pages keep **node** for a radio on
the mesh, and **board** when a hardware model is meant. Older guides may still say board or device for your radio; change
it when you edit them. The owner chose "radio" for now and may pick another word later.
