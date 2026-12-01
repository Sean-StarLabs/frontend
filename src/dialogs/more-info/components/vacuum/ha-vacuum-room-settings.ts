import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import { live } from "lit/directives/live";
import { consume } from "../../../../common/decorators/consume";
import type { HASSDomCurrentTargetEvent } from "../../../../common/dom/fire_event";
import type {
  HaSelect,
  HaSelectSelectEvent,
} from "../../../../components/ha-select";
import {
  apiContext,
  internationalizationContext,
} from "../../../../data/context";
import "../../../../components/ha-alert";
import "../../../../components/ha-button";
import "../../../../components/input/ha-input";
import "../../../../components/ha-select";
import type { HaInput } from "../../../../components/input/ha-input";
import {
  getRoomSettings,
  type RoomSetting,
  type RoomSettings,
  type RoomSettingValue,
} from "../../../../data/vacuum/room-settings";
import type {
  HomeAssistantApi,
  HomeAssistantInternationalization,
} from "../../../../types";

@customElement("ha-vacuum-room-settings")
export class HaVacuumRoomSettings extends LitElement {
  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  @state()
  @consume({ context: internationalizationContext, subscribe: true })
  private _i18n!: HomeAssistantInternationalization;

  @property({ attribute: false }) public entityId!: string;

  @property({ attribute: false }) public registryEntryId!: string;

  @property({ attribute: false }) public saveSettings!: (
    segmentId: string,
    revision: string,
    settings: Record<string, RoomSettingValue>
  ) => Promise<RoomSettings>;

  @property({ attribute: false }) public reloadAreas!: () => void;

  @property({ type: Boolean }) public disabled = false;

  @property({ attribute: false }) public segmentIds!: string[];

  @state() private _profiles?: Record<string, RoomSettings>;

  @state() private _busy = false;

  @state() private _error = "";

  protected firstUpdated() {
    this._load();
  }

  private _label(key: string) {
    return this._i18n.localize(
      `ui.dialogs.more_info_control.vacuum.room_settings.${key}`
    );
  }

  private async _load() {
    try {
      this._profiles = await getRoomSettings(
        this._api.callWS,
        this.entityId,
        this.registryEntryId
      );
    } catch {
      this._error = this._label("load_failed");
    }
  }

  private async _save(segmentId: string, key: string, value: RoomSettingValue) {
    if (this.disabled || this._busy || !this.isConnected) return;
    this._busy = true;
    this._error = "";
    try {
      const profile = await this.saveSettings(
        segmentId,
        this._profiles![segmentId].revision,
        { [key]: value }
      );
      this._profiles = { ...this._profiles, [segmentId]: profile };
    } catch {
      this._profiles = undefined;
      this._error = this._label("save_failed");
    } finally {
      this._busy = false;
    }
  }

  private _optionChanged(
    event: HaSelectSelectEvent & HASSDomCurrentTargetEvent<HaSelect>
  ) {
    const { segment, key } = event.currentTarget.dataset;
    const setting = this._profiles?.[segment!]?.settings[key!];
    const option = setting?.options?.find(
      (item) => JSON.stringify(item.value) === event.detail.value
    );
    if (setting?.writable && option && option.value !== setting.value) {
      this._save(segment!, key!, option.value);
    }
  }

  private _numberChanged(event: HASSDomCurrentTargetEvent<HaInput>) {
    const input = event.currentTarget;
    const { segment, key } = input.dataset;
    const setting = this._profiles?.[segment!]?.settings[key!];
    if (!setting?.writable) return;
    const raw = (input.value ?? "").trim();
    const value = Number(raw);
    input.value = setting.value == null ? "" : String(setting.value);
    if (
      !/^-?\d+$/.test(raw) ||
      !Number.isSafeInteger(value) ||
      (setting.minimum !== undefined && value < setting.minimum) ||
      (setting.maximum !== undefined && value > setting.maximum)
    ) {
      this._error = this._label("invalid_value");
      return;
    }
    if (value !== setting.value) this._save(segment!, key!, value);
    else this._error = "";
  }

  private _renderSetting(segmentId: string, key: string, setting: RoomSetting) {
    const label = this._label(key) || key;
    const { value, options } = setting;
    const disabled = this.disabled || this._busy || !setting.writable;
    if (options) {
      return html`<ha-select
        .label=${label}
        .value=${live(value == null ? undefined : JSON.stringify(value))}
        .options=${options.map((option) => ({
          label: option.label,
          value: JSON.stringify(option.value),
        }))}
        .disabled=${disabled}
        data-segment=${segmentId}
        data-key=${key}
        @selected=${this._optionChanged}
      ></ha-select>`;
    }
    return html`<ha-input
      type="number"
      label=${label}
      .value=${value == null ? "" : String(value)}
      .min=${setting.minimum}
      .max=${setting.maximum}
      ?disabled=${disabled}
      data-segment=${segmentId}
      data-key=${key}
      @change=${this._numberChanged}
      .inputSuffix=${setting.unit}
    ></ha-input>`;
  }

  protected render() {
    const segments = this.segmentIds.filter((id) =>
      Object.prototype.hasOwnProperty.call(this._profiles ?? {}, id)
    );
    return html`
      <h3>${this._label("title")}</h3>
      ${
        this._error
          ? html`<ha-alert alert-type="error">${this._error}</ha-alert>`
          : nothing
      }
      ${
        !this._profiles && this._error && !this._busy
          ? html`<ha-button @click=${this.reloadAreas}
              >${this._label("reload")}</ha-button
            >`
          : nothing
      }
      ${segments.map((id) => {
        const profile = this._profiles![id];
        return html`<fieldset>
          <legend>${profile.name}</legend>
          ${Object.entries(profile.settings).map(([key, setting]) =>
            this._renderSetting(id, key, setting)
          )}
        </fieldset>`;
      })}
      ${this._profiles && !segments.length ? this._label("unavailable") : nothing}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-vacuum-room-settings": HaVacuumRoomSettings;
  }
}
