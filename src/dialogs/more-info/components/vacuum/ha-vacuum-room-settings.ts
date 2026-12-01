import { css, html, LitElement, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators";
import { live } from "lit/directives/live";
import type { HASSDomCurrentTargetEvent } from "../../../../common/dom/fire_event";
import type { LocalizeFunc } from "../../../../common/translations/localize";
import "../../../../components/ha-alert";
import "../../../../components/ha-button";
import "../../../../components/input/ha-input";
import type { HaInput } from "../../../../components/input/ha-input";
import "../../../../components/ha-select";
import type {
  HaSelect,
  HaSelectSelectEvent,
} from "../../../../components/ha-select";
import "../../../../components/ha-spinner";
import {
  getRoomSettings,
  isSavingRoomSettings,
  setRoomSettings,
  type RoomSetting,
  type RoomSettings,
  type RoomSettingScope,
  type RoomSettingValue,
} from "../../../../data/vacuum/room-settings";
import type { HomeAssistant } from "../../../../types";

@customElement("ha-vacuum-room-settings")
export class HaVacuumRoomSettings extends LitElement {
  @property({ attribute: false }) public callWS!: HomeAssistant["callWS"];

  @property({ attribute: false }) public localize!: LocalizeFunc;

  @property({ attribute: false }) public entityId!: string;

  @property({ attribute: false }) public areaId!: string;

  @property({ attribute: false }) public reloadMapping!: () => Promise<void>;

  @property({ attribute: false }) public segmentIds: string[] = [];

  @state() private _saved?: Record<string, RoomSettings>;

  @state() private _runtime?: Record<string, RoomSettings>;

  @state() private _busy = false;

  private _reloading = false;

  private _confirmed: Partial<
    Record<RoomSettingScope, { segmentId: string; revision: string }>
  > = {};

  @state() private _scopeWriteErrors: Partial<
    Record<RoomSettingScope, string>
  > = {};

  @state() private _scopeStatus: Partial<
    Record<RoomSettingScope, "loading" | "failed">
  > = {};

  private _requestGeneration = 0;

  @state() private _error?: string;

  @state() private _invalidNumber = false;

  protected updated(changed: PropertyValues<this>) {
    if (changed.has("areaId") || changed.has("entityId")) {
      this._confirmed = {};
      this._busy = false;
      this._reloading = false;
      this._saved = undefined;
      this._runtime = undefined;
      this._load();
    }
  }

  private _label(key: string) {
    return this.localize(
      `ui.dialogs.more_info_control.vacuum.room_settings.${key}`
    );
  }

  private _reload() {
    this._load(true);
  }

  private _loadCurrent(event: HASSDomCurrentTargetEvent<HTMLElement>) {
    const { scope } = event.currentTarget.dataset;
    if (scope === "saved" || scope === "runtime") this._load(true, scope);
  }

  private async _load(reload = false, discardConfirmed?: RoomSettingScope) {
    const generation = ++this._requestGeneration;
    this._error = undefined;
    this._invalidNumber = false;
    this._scopeStatus = { saved: "loading", runtime: "loading" };
    this._scopeWriteErrors = {};
    if (reload) {
      this._reloading = true;
      this._busy = true;
      try {
        await this.reloadMapping();
      } catch (err: any) {
        if (generation === this._requestGeneration) {
          this._scopeStatus = { saved: "failed", runtime: "failed" };
          this._error = err.message || this._label("load_failed");
        }
        return;
      } finally {
        if (generation === this._requestGeneration) {
          this._reloading = false;
          this._busy = false;
        }
      }
    }
    if (generation !== this._requestGeneration) return;
    if (discardConfirmed) delete this._confirmed[discardConfirmed];
    this._loadScope("saved", generation);
    this._loadScope("runtime", generation);
  }

  private async _loadScope(scope: RoomSettingScope, generation: number) {
    try {
      const profiles = await getRoomSettings(this.callWS, this.entityId, scope);
      if (generation !== this._requestGeneration) return;
      this._scopeStatus = { ...this._scopeStatus, [scope]: undefined };
      const confirmed = this._confirmed[scope];
      if (confirmed && this.segmentIds.includes(confirmed.segmentId)) {
        const profile = profiles[confirmed.segmentId];
        if (!profile || profile.revision !== confirmed.revision) {
          this._scopeWriteErrors = {
            ...this._scopeWriteErrors,
            [scope]: this._label("refresh_failed"),
          };
          return;
        }
      }
      delete this._confirmed[scope];
      if (scope === "saved") this._saved = profiles;
      else this._runtime = profiles;
    } catch {
      if (generation === this._requestGeneration) {
        this._scopeStatus = { ...this._scopeStatus, [scope]: "failed" };
        if (this._confirmed[scope]) {
          this._scopeWriteErrors = {
            ...this._scopeWriteErrors,
            [scope]: this._label("refresh_failed"),
          };
        }
      }
    }
  }

  private async _save(
    scope: RoomSettingScope,
    segmentId: string,
    key: string,
    value: RoomSettingValue
  ) {
    const profile = (scope === "saved" ? this._saved : this._runtime)?.[
      segmentId
    ];
    const setting = profile?.settings[key];
    if (
      this._busy ||
      isSavingRoomSettings(this.entityId) ||
      !!this._scopeWriteErrors[scope] ||
      !!this._scopeStatus[scope] ||
      !profile ||
      !setting?.writable ||
      (setting.options &&
        (setting.minimum !== undefined || setting.maximum !== undefined)) ||
      setting.value === value
    ) {
      return;
    }
    const generation = this._requestGeneration;
    this._busy = true;
    this._error = undefined;
    this._invalidNumber = false;
    try {
      const updated = await setRoomSettings(
        this.callWS,
        this.entityId,
        this.areaId,
        segmentId,
        scope,
        profile.revision,
        { [key]: value }
      );
      if (generation !== this._requestGeneration) return;
      this._confirmed[scope] = { segmentId, revision: updated.revision };
      if (scope === "saved") {
        this._saved = { ...this._saved, [segmentId]: updated };
      } else {
        this._runtime = { ...this._runtime, [segmentId]: updated };
      }
      this._scopeStatus = { ...this._scopeStatus, [scope]: "loading" };
      this._loadScope(scope, generation);
    } catch (err: any) {
      if (generation === this._requestGeneration) {
        this._scopeWriteErrors = {
          ...this._scopeWriteErrors,
          [scope]: err.message || this._label("save_failed"),
        };
      }
    } finally {
      if (generation === this._requestGeneration) {
        this._busy = false;
      }
    }
  }

  private _select(
    ev: HaSelectSelectEvent & HASSDomCurrentTargetEvent<HaSelect>
  ) {
    const { scope, segmentId, settingKey } = ev.currentTarget.dataset;
    if (
      (scope !== "saved" && scope !== "runtime") ||
      !segmentId ||
      !settingKey
    ) {
      return;
    }
    const profiles = scope === "saved" ? this._saved : this._runtime;
    const option = profiles?.[segmentId]?.settings[settingKey]?.options?.find(
      (candidate) => JSON.stringify(candidate.value) === ev.detail.value
    );
    if (option) this._save(scope, segmentId, settingKey, option.value);
  }

  private _changeNumber(ev: HASSDomCurrentTargetEvent<HaInput>) {
    const input = ev.currentTarget;
    const { scope, segmentId, settingKey } = input.dataset;
    if (
      (scope !== "saved" && scope !== "runtime") ||
      !segmentId ||
      !settingKey
    ) {
      return;
    }
    const profiles = scope === "saved" ? this._saved : this._runtime;
    const setting = profiles?.[segmentId]?.settings[settingKey];
    if (!setting) return;
    const value = input.value?.trim() ? Number(input.value) : NaN;
    input.value = setting.value == null ? "" : String(setting.value);
    if (
      !Number.isInteger(value) ||
      (setting.minimum !== undefined && value < setting.minimum) ||
      (setting.maximum !== undefined && value > setting.maximum)
    ) {
      this._invalidNumber = true;
      return;
    }
    this._invalidNumber = false;
    this._save(scope, segmentId, settingKey, value);
  }

  private _renderSetting(
    scope: RoomSettingScope,
    segmentId: string,
    key: string,
    setting: RoomSetting
  ) {
    const label = this._label(key) || key;
    const { value } = setting;
    const disabled =
      this._busy ||
      !!this._scopeWriteErrors[scope] ||
      !!this._scopeStatus[scope] ||
      !setting.writable ||
      (!!setting.options &&
        (setting.minimum !== undefined || setting.maximum !== undefined));
    return setting.options
      ? html`<ha-select
          .label=${label}
          .value=${live(value == null ? undefined : JSON.stringify(value))}
          .options=${setting.options.map((option) => ({
            label: option.translation_key
              ? this._label(`options.${option.translation_key}`) || option.label
              : option.label,
            value: JSON.stringify(option.value),
          }))}
          .disabled=${disabled}
          data-scope=${scope}
          data-segment-id=${segmentId}
          data-setting-key=${key}
          @selected=${this._select}
        ></ha-select>`
      : typeof value === "string"
        ? html`<div>${label}: ${value}</div>`
        : html`<ha-input
            type="number"
            label=${label}
            .value=${value == null ? "" : String(value)}
            .min=${setting.minimum}
            .max=${setting.maximum}
            ?disabled=${disabled}
            data-scope=${scope}
            data-segment-id=${segmentId}
            data-setting-key=${key}
            @change=${this._changeNumber}
            ><span slot="end">${setting.unit}</span></ha-input
          >`;
  }

  private _renderScope(
    scope: RoomSettingScope,
    profiles?: Record<string, RoomSettings>
  ) {
    const segments = this.segmentIds.filter((id) => profiles?.[id]);
    const loading =
      this._scopeStatus[scope] === "loading"
        ? html`<p role="status">${this._label(`${scope}_loading`)}</p>`
        : nothing;
    const message =
      this._scopeWriteErrors[scope] ||
      (this._scopeStatus[scope] === "failed"
        ? this._label(`${scope}_load_failed`)
        : undefined);
    const error = message
      ? html`<ha-alert alert-type="error">${message}</ha-alert>`
      : nothing;
    const recover =
      this._confirmed[scope] && !this._busy
        ? html`<ha-button
            appearance="plain"
            data-scope=${scope}
            @click=${this._loadCurrent}
            >${this._label(`${scope}_load_current`)}</ha-button
          >`
        : nothing;
    if (!segments.length || !profiles) {
      return html`${loading}${error}${recover}`;
    }
    const mixed = segments.some((id) =>
      Object.entries(profiles[id].settings).some(([key, setting]) =>
        segments.some(
          (other) => profiles[other].settings[key]?.value !== setting.value
        )
      )
    );
    return html`
      ${loading} ${error} ${recover}
      <h3>${this._label(mixed ? `${scope}_mixed` : scope)}</h3>
      ${segments.map((segmentId) => {
        const profile = profiles[segmentId];
        return html`<fieldset>
          <legend>${profile.name}</legend>
          ${Object.entries(profile.settings).map(([key, setting]) =>
            this._renderSetting(scope, segmentId, key, setting)
          )}
        </fieldset>`;
      })}
    `;
  }

  protected render() {
    const hasSettings = this.segmentIds.some(
      (id) => this._saved?.[id] || this._runtime?.[id]
    );
    const error =
      this._error ??
      (this._invalidNumber ? this._label("invalid_value") : undefined);
    const loading = Object.values(this._scopeStatus).includes("loading");
    const failed = Object.values(this._scopeStatus).includes("failed");
    return html`
      ${error ? html`<ha-alert alert-type="error">${error}</ha-alert>` : nothing}
      ${this._busy && !this._reloading && hasSettings ? html`<small role="status">${this._label("saving")}</small>` : nothing}
      ${(this._busy || loading) && !hasSettings ? html`<ha-spinner></ha-spinner>` : nothing}
      ${!this._busy && !loading && !failed && !error && !hasSettings ? this._label("unavailable") : nothing}
      ${this._renderScope("saved", this._saved)}
      ${this._renderScope("runtime", this._runtime)}
      <ha-button
        appearance="plain"
        .disabled=${this._busy}
        @click=${this._reload}
      >
        ${this._label("reload")}
      </ha-button>
    `;
  }

  static styles = css`
    :host,
    fieldset {
      display: grid;
      gap: var(--ha-space-3);
    }
    fieldset {
      min-inline-size: 0;
      padding: var(--ha-space-3);
      border: 1px solid var(--divider-color);
      border-radius: var(--ha-border-radius-md);
    }
    h3 {
      margin: 0;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-vacuum-room-settings": HaVacuumRoomSettings;
  }
}
