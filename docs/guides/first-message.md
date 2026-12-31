# Your first message with two radios

This guide takes you from two new boards to two people texting each other with no internet. Allow about half an
hour. You need no account and no programming.

To look around first without any hardware, open the [web app](https://reapermesh.com/web/) in Chrome, Edge or Brave
and choose **Use simulated device**.

## Let the app show you

The first time you open the app, it offers to show you the way. Choose **Show me how** and a small card names one step
at a time: connect, set up, say hello, go private. You keep using the app as normal while it is there. It works in the
demo too.

<p align="center">
  <img src="../assets/screenshots/walkthrough.png" alt="The web app with the walkthrough's card above the messages, on step 3 of 4: Say hello." width="100%">
</p>
<p align="center"><sub>The demo, with made-up people.</sub></p>

**Skip** ends it, and the app won't ask again. To bring it back, open **Device → This app → Getting started** and
choose **Show the steps**.

The rest of this page has the same steps in more detail.

## What you need

- **Two boards** from the [board list](../boards/README.md), in their **915 MHz** version. For a first pair, choose
  ones marked **Supported**. They have a screen, which makes pairing a phone easier.
- **An antenna for each board**, screwed on before you plug it in. Sending without one can damage the radio.
- **A USB data cable.** Some cables only charge, and those won't work.
- **A computer** with Chrome, Edge or Brave, to install the firmware.
- **An app for each person.** For now, use the web app for both, each on their own computer. The [iPhone
  app](phone-app.md) in the App Store is older than this firmware, and can't swap direct messages with it until its
  update is out. The Android app isn't out yet. The web app talks to one board at a time.

Reaper Mesh works in the US 915 MHz band only for now.

## 1. Install the firmware on both boards

1. Plug the first board into the computer.
2. Open the [firmware installer](https://reapermesh.com/flash/) and choose your board.
3. Select **Connect and install**, pick the board's port in the list, and leave it plugged in for about a minute.
4. Do the same with the second board.

This replaces whatever was on the board. If the board isn't in the list or the install stops, see
[If something goes wrong](flashing-firmware.md#if-something-goes-wrong).

## 2. Set up each board

A new board stays silent until you set it up. Do this for both, one at a time:

1. Open the [web app](https://reapermesh.com/web/) and choose **Connect over USB**. Pick the board.
2. On the **Device** tab, follow **Finish setting up**:
   - **Region:** choose **US**.
   - **Radio mode:** choose **Mesh**, so the board can send and receive.
   - **Device name:** give each board a name its owner will recognize, such as "Sam".
   - Select **Save**.
   - **Radio network:** choose **Use Open mode**. Any Reaper Mesh radio nearby can then talk to yours. You can make a
     private [team](teams.md) later.
3. In **Device → General → Discovery**, turn on replies and save. This lets the other person find your board.

Leave **Range** on **Long range** on both boards. Boards with different range settings can't hear each other.

## 3. Connect a phone, if you use one

1. In the web app, select **Disconnect**. The board can stay plugged in for power, or run from its battery.
2. Hold the board's **main button for 5 seconds**. Its [page](../boards/README.md) says which button that is.
3. In the phone app, tap **Search for devices** and pick the name on the board's screen, such as Reaper-1A2B.
4. Type the 6-digit passkey from the board's screen.

No screen on your board? [Using the phone app](phone-app.md#pair-your-radio) has the steps.

## 4. Say hello on Public

1. Put the boards a few steps apart, each connected to its own app.
2. In **Comms**, open **Public**, type a message and send it.
3. It should appear on the other person's screen within a few seconds.

Your copy says **Broadcast sent**, which means your radio sent it. Nobody confirms a message on Public, because a reply
from every listener would fill the air. Anyone nearby can read Public, so don't put anything private there.

## 5. Send a private message

1. Open **Nodes** and select **Discover**. The other person's name should appear within about ten seconds.
2. Select **Message** next to their name, and write to them.
3. Keep both apps open. The first message waits a moment while the two apps swap keys, then goes out by itself.

| You see | It means |
| --- | --- |
| **Reached their radio** | The other radio has the whole message |
| **Delivered** | The other person's app has opened it. It doesn't mean they have read it |

Only the two of you can read direct messages. There is nothing to turn on.

## If it doesn't work

| Problem | Try this |
| --- | --- |
| The computer doesn't list the board | Use another USB cable, because many only charge. Close anything else using the board |
| Nothing arrives | Check that both boards have region **US**, mode **Mesh**, the same **Range** and the same **radio network** |
| The other person isn't in **Nodes** | Turn on discovery replies on their board, wait 30 seconds and select **Discover** again |
| A direct message says it is waiting for a key | The other person's app has to be open and connected to their radio |
| It says *Sent, but not confirmed* | The other radio didn't answer. Move closer, check its antenna, and use **Send again** |

## Next

- [Make a private channel](private-channels.md) for your group.
- [Learn the phone app](phone-app.md) or the [web app](web-portal.md).
- [Get more range](range.md), and measure how far you can go.
- [Share your location](sharing-location.md) and [use the map](map.md).

Stuck? See [Troubleshooting](troubleshooting.md).
