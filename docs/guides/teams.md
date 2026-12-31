# Set up a team

A team is a private radio network. Radios outside it can't read what you send, send to you, or pass your messages on.
Even your **Public** channel and the positions you announce stay inside the team.

You don't need a team to have private conversations. [Private channels](private-channels.md) and
[direct messages](direct-messages.md) are private without one.

| | Open mode | A team |
| --- | --- | --- |
| Who can talk to you | Any Reaper Mesh radio nearby | Only radios on your team |
| Who can read Public | Anyone nearby | Only your team |
| Who can relay for you | Any radio nearby | Only your team's radios and relays |
| Setup | One choice | Every radio needs the team's code |

> [!NOTE]
> Teams worked with three radios on a desk before version 0.14.0. They haven't been tried on real radios since, so test
> yours at home first.

## Before you start

Each radio must agree to the change. Connect over USB, or hold the radio's **main button for 5 seconds**, which allows
it for 2 minutes over Bluetooth.

## Create the team

1. Connect to your radio and open **Device → Radio network**.
2. Create a team and give it a name.
3. Choose **Add this radio to the team**.

## Add the others

1. Open **Device → Radio network** and show the team's QR code.
2. The other person opens the same page on their own app, scans the code and joins.
3. They choose **Add this radio to the team**.

Show the code in person. **Anyone who has it can join and read your team's messages.**

Everyone also needs the same **Range** setting.

## Add a relay

A relay passes your team's messages on, but can't read them. It suits a radio you leave somewhere on its own.

1. Connect to that radio with an app that has your team. If it doesn't, scan the team's code first.
2. Open **Device → Use as a repeater**, name it, and choose your team under **Who it works for**.
3. Press **Use as a repeater**.

It needs firmware `v0.18.0`. Where to put it and how to look after it are in [Set up a repeater](repeater.md).

## Keep it working

- **After a radio restarts, connect an app to it.** A member's radio forgets the team key when it loses power, and the app
  gives it back. A relay keeps working by itself.
- **Keys change by themselves** every 24 hours, unless you choose another time. This needs one app on the team to be
  open and connected. The other radios follow when they hear it.
- **A radio that was away for a long time** may need to be added again. The app says so.

## If you lose a radio, or someone leaves

You can't remove one member yet. Start again instead:

1. Create a new team.
2. Add every radio you keep.
3. Make new private channels too, if the person had their codes.

A lost relay can't read your messages. A lost member's radio forgets the team key without power, but the phone or
browser that went with it still has it. If you lost that too, make a new team.

## Go back to Open mode

Open **Device → Radio network** and choose **Use Open mode**. Do this on every radio.

How teams protect you, and their limits, are in [Security and privacy](security.md#team-networks).
