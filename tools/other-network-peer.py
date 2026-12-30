"""One Meshtastic or MeshCore board on USB, for tools/hardware-other-networks.ts.

Takes text lines on stdin and sends each on that network's default public channel. Prints one JSON
line when ready, and one for each public message heard. `setup` first sets the US defaults, the
lowest power, no repeats and no location sharing, because strangers share these channels.
Needs `pip install meshtastic` or `pip install meshcore`, in an environment of its own.
"""

import asyncio
import json
import sys
import time

TEST_NAME = "RM test"


def say(**fields):
    print(json.dumps(fields), flush=True)


def meshtastic_peer(port, setup):
    import meshtastic.serial_interface
    from meshtastic.protobuf import config_pb2
    from pubsub import pub

    board = meshtastic.serial_interface.SerialInterface(port)
    node = board.localNode
    lora = config_pb2.Config.LoRaConfig
    if setup:
        # Location first: a board only starts sending once its region is set, by which time it
        # must not have a position to share.
        position = node.localConfig.position
        position.gps_mode = config_pb2.Config.PositionConfig.GpsMode.DISABLED
        position.fixed_position = False
        position.position_broadcast_smart_enabled = False
        node.writeConfig("position")
        time.sleep(12)  # It restarts to use new settings.
        board.close()
        board = meshtastic.serial_interface.SerialInterface(port)
        node = board.localNode
        node.setOwner(TEST_NAME, "RMT")
        time.sleep(3)
        radio = node.localConfig.lora
        radio.use_preset = True
        radio.modem_preset = lora.ModemPreset.LONG_FAST
        radio.tx_power = 2
        radio.hop_limit = 1
        radio.region = lora.RegionCode.US
        node.writeConfig("lora")
        time.sleep(12)
        board.close()
        board = meshtastic.serial_interface.SerialInterface(port)
        node = board.localNode
    radio, position = node.localConfig.lora, node.localConfig.position
    if radio.region != lora.RegionCode.US or radio.modem_preset != lora.ModemPreset.LONG_FAST:
        raise SystemExit("The Meshtastic board is not on US Long Fast. Run setup first.")
    if position.gps_mode == config_pb2.Config.PositionConfig.GpsMode.ENABLED:
        raise SystemExit("The Meshtastic board's GPS is on. Run setup first.")

    def heard(packet, interface):
        if packet.get("channel", 0) == 0:
            say(
                heard=packet["decoded"].get("text", ""),
                snr=packet.get("rxSnr"),
                rssi=packet.get("rxRssi"),
            )

    pub.subscribe(heard, "meshtastic.receive.text")
    say(ready=True, name=board.getLongName(), power=radio.tx_power)
    if not setup:
        for line in sys.stdin:
            # No hops, so other boards don't repeat it.
            board.sendText(line.strip(), hopLimit=0)
            say(sent=line.strip())
    board.close()


async def meshcore_peer(port, setup):
    from meshcore import EventType, MeshCore

    board = await MeshCore.create_serial(port, 115200)
    if board is None:
        raise SystemExit("The MeshCore board did not answer.")
    if setup:
        for reply in (
            await board.commands.set_radio(910.525, 62.5, 7, 5),
            await board.commands.set_tx_power(2),
            await board.commands.set_name(TEST_NAME),
            await board.commands.set_time(int(time.time())),
        ):
            if reply.type == EventType.ERROR:
                raise SystemExit(f"MeshCore refused a setting: {reply.payload}")
        await board.commands.reboot()
        await asyncio.sleep(4)
        await board.disconnect()
        board = await MeshCore.create_serial(port, 115200)
        if board is None:
            raise SystemExit("The MeshCore board did not come back.")
    await board.commands.set_time(int(time.time()))
    info = (await board.commands.send_appstart()).payload
    if (info["radio_freq"], info["radio_bw"], info["radio_sf"]) != (910.525, 62.5, 7):
        raise SystemExit("The MeshCore board is not on the US defaults. Run setup first.")
    if info.get("adv_loc_policy"):
        raise SystemExit("The MeshCore board shares its location.")
    channel = (await board.commands.get_channel(0)).payload

    async def heard(event):
        if event.payload.get("channel_idx") == 0:
            say(heard=event.payload["text"], snr=event.payload.get("SNR"))

    board.subscribe(EventType.CHANNEL_MSG_RECV, heard)
    await board.start_auto_message_fetching()
    say(
        ready=True, name=info["name"], power=info["tx_power"], channel=channel.get("channel_name")
    )
    while not setup:
        line = await asyncio.to_thread(sys.stdin.readline)
        if not line:
            break
        reply = await board.commands.send_chan_msg(0, line.strip())
        if reply.type == EventType.ERROR:
            say(error=str(reply.payload))
        else:
            say(sent=line.strip())
    await board.disconnect()


network, serial_port = sys.argv[1:3]
first_setup = sys.argv[3:] == ["setup"]
if network == "meshtastic":
    meshtastic_peer(serial_port, first_setup)
elif network == "meshcore":
    asyncio.run(meshcore_peer(serial_port, first_setup))
else:
    raise SystemExit("usage: other-network-peer.py meshtastic|meshcore PORT [setup]")
