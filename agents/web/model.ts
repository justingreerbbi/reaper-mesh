import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import type { Precision } from '../../packages/protocol/private-location.ts';
import {
  changedSections,
  configFrom,
  draftFrom,
  normalizeDraft,
  rebaseDraft,
  writableConfig,
  type Section,
  type SettingsDraft,
} from './settings-draft.ts';

/** UI drafts/history only. The shared core owns all connection and protocol state. */
export class ConfigModel {
  readonly adapter: SerialAdapter;
  /** One draft of every setting on the General page. A save writes it as one configuration. */
  draft: SettingsDraft = { region: 'UNSET', label: '' };
  /** What the device held when the draft was last loaded from it. */
  saved: SettingsDraft = this.draft;
  /** Whether this device was chosen to follow this browser: kept per device, and set by the app. */
  followsBrowser = false;
  /** How exact a position this device announces: kept and set the same way. */
  positionPrecision: Precision = 0;
  baseRevision = -1;
  #baseDevice: string | undefined;
  #baseBoot: string | undefined;
  dirty = false;
  get history() {
    return this.adapter.connection.commands.history.map(entry => ({
      id: entry.command.id,
      label: entry.command.config.radio ? 'Radio/channel settings' : entry.command.config.label,
    }));
  }

  constructor(adapter = new SerialAdapter()) {
    this.adapter = adapter;
  }
  get stale() {
    const sync = this.adapter.connection.sync;
    return (
      this.baseRevision >= 0 &&
      (sync.revision !== this.baseRevision ||
        sync.boot !== this.#baseBoot ||
        this.adapter.connection.device !== this.#baseDevice)
    );
  }
  get pending() {
    return this.history.some(
      entry => this.adapter.connection.commands.status(entry.id).outcome === 'pending',
    );
  }
  /** The sections with unsaved edits, in page order. */
  get changed(): Section[] {
    return this.dirty ? changedSections(this.draft, this.saved) : [];
  }
  refresh() {
    const { sync, device } = this.adapter.connection;
    if (this.pending || sync.state !== 'ready' || !sync.config) return;
    if (!this.dirty) {
      this.reset();
      return;
    }
    // The same device moved on, by a restart or by a save from another page or another app. Edits that it didn't
    // touch carry over; ones it did stay stale until they are discarded.
    if (!this.stale || device !== this.#baseDevice) return;
    const latest = draftFrom(sync.config, this.followsBrowser, this.positionPrecision);
    const rebased = rebaseDraft(this.draft, this.saved, latest);
    if (!rebased) return;
    this.saved = latest;
    this.baseRevision = sync.revision;
    this.#baseBoot = sync.boot;
    this.edit(rebased);
  }
  /** Replaces the draft. Putting every value back to the device's leaves nothing to save. */
  edit(draft: SettingsDraft) {
    this.draft = normalizeDraft({ ...draft });
    this.dirty = changedSections(this.draft, this.saved).length > 0;
  }
  reset() {
    const { sync, device } = this.adapter.connection;
    if (sync.state !== 'ready' || !sync.config) throw new Error('connect and synchronize first');
    this.draft = this.saved = draftFrom(sync.config, this.followsBrowser, this.positionPrecision);
    this.baseRevision = sync.revision;
    this.#baseBoot = sync.boot;
    this.#baseDevice = device;
    this.dirty = false;
  }
  save() {
    if (!this.dirty) throw new Error('no configuration changes');
    if (this.stale) throw new Error('device changed; load its latest configuration before saving');
    if (this.pending) throw new Error('wait for the pending command');
    const { connection } = this.adapter;
    const id = this.adapter.configure(
      configFrom(this.draft, writableConfig(connection), {
        boost: connection.supportsTxBoost,
        led: connection.supportsLed,
        otherNetworks: connection.supportsOtherNetworks,
        presets: connection.supportsPresets,
      }),
    );
    this.dirty = false;
    return id;
  }
  forget(id: string) {
    this.adapter.connection.forget(id);
  }
}
