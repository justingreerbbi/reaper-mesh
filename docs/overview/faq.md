# Common questions

Short answers for people who are new to Reaper Mesh.

## What is it?

Reaper Mesh lets people text each other with small radios when there is no internet and no cell signal. You write in
an app on your phone or computer, and the radio does the sending. [How Reaper Mesh works](how-it-works.md) has the
full picture.

## What do I need?

Each person needs a [supported board](../boards/README.md) and an app. You need two radios to talk, and a computer to
install the firmware once. [Your first message](../guides/first-message.md) goes through it step by step.

## Can I try it without a radio?

Yes. Open the [web app](https://reapermesh.com/web/) in Chrome, Edge or Brave and choose **Use simulated device**. In
the phone app, tap **Try the demo**.

## Does it cost anything?

The firmware and apps are free, with no accounts and no subscription. You buy the radios.

## How far does it reach?

It depends on hills, buildings and your antenna. Our own tests got answers from 461 m on foot, and 1,521 m from a truck.
[Get more range](../guides/range.md) shows what helps.

## How is it different from Meshtastic and MeshCore?

It has fewer features, fewer boards and far fewer users. It puts more into private messages, and into telling you
exactly how far each message got. The [comparison](comparison.md) lists what each one has and doesn't have.

## Can it talk to Meshtastic or MeshCore?

Only on Public, only with a Heltec V4, and only when you turn it on. See
[Public with Meshtastic and MeshCore](../guides/meshtastic-and-meshcore.md).

## Is it private?

Direct messages and private channels can only be read by the people in them. **Public can be read by anyone nearby.**
Others can always tell that a radio is sending. No outside expert has checked the security yet. See [Security and
privacy](../guides/security.md).

## Can I use it in an emergency?

Don't rely on it. It is a prototype, and radio messages can get lost. Carry another way to call for help.

## Is there an Android app?

Not yet. On a computer you can use the [web app](https://reapermesh.com/web/).

## Does it work outside the US?

No. It only uses the US 915 MHz band for now, which may not be allowed where you are.

## Does the map work without internet?

Yes, if you download the area first. Open **Map layers** and choose **Download this area**. See
[Use the map](../guides/map.md#before-you-lose-signal).

## Do all my radios need the same firmware?

Yes. Update them together. Newer firmware can send private messages that older firmware can't read.

## Can I update a radio without a cable?

Yes, once it has version 0.19.0, which needs the cable one last time. After that the web app in Chrome or Edge and the phone
app can do it over Bluetooth. See [Update without a cable](../guides/flashing-firmware.md#update-without-a-cable).

## Do my messages wait if my phone is off?

The radio keeps the latest 8. When your app connects again, it collects them.

## Can I put it on a radio that runs Meshtastic now?

Yes, if the board is supported. Installing Reaper Mesh replaces what was on it. To go back, install the other firmware
again.

## Something isn't working

Go to [Troubleshooting](../guides/troubleshooting.md).
