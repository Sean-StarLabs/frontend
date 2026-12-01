import { mdiCogOutline, mdiTextureBox } from "@mdi/js";
import type { CSSResultGroup } from "lit";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators";
import {
  getAreasFloorHierarchy,
  type AreasFloorHierarchy,
} from "../../../../common/areas/areas-floor-hierarchy";
import { fireEvent } from "../../../../common/dom/fire_event";
import { computeAreaName } from "../../../../common/entity/compute_area_name";
import { computeFloorName } from "../../../../common/entity/compute_floor_name";

import "../../../../components/ha-alert";
import "../../../../components/ha-button";
import "../../../../components/ha-floor-icon";
import "../../../../components/ha-icon";
import "../../../../components/ha-spinner";
import "../../../../components/ha-svg-icon";
import type { AreaRegistryEntry } from "../../../../data/area/area_registry";
import {
  getExtendedEntityRegistryEntry,
  type ExtEntityRegistryEntry,
} from "../../../../data/entity/entity_registry";
import {
  isSavingRoomSettings,
  observeRoomSettingsWrites,
} from "../../../../data/vacuum/room-settings";
import { VacuumEntityFeature } from "../../../../data/vacuum";
import { supportsFeature } from "../../../../common/entity/supports-feature";
import "./ha-vacuum-room-settings";
import type { HomeAssistant } from "../../../../types";
import { showVacuumSegmentMappingView } from "./show-view-vacuum-segment-mapping";

interface MappedSection {
  floorId: string | null;
  areaIds: string[];
}

@customElement("ha-more-info-view-vacuum-clean-areas")
export class HaMoreInfoViewVacuumCleanAreas extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @property({ attribute: false }) public params!: { entityId: string };

  @state() private _mappedHierarchy?: AreasFloorHierarchy;

  @state() private _areaMapping: Record<string, string[]> = {};

  @state() private _editingArea?: string;

  @query("ha-vacuum-room-settings") private _roomSettings?: HTMLElement;

  private _unobserveRoomSettings?: () => void;

  private get _savingRoomSettings() {
    return isSavingRoomSettings(this.params.entityId);
  }

  public connectedCallback() {
    super.connectedCallback();
    this._unobserveRoomSettings = observeRoomSettingsWrites(() =>
      this.requestUpdate()
    );
  }

  public disconnectedCallback() {
    this._unobserveRoomSettings?.();
    super.disconnectedCallback();
  }

  @state() private _selectedAreaIds: string[] = [];

  @state() private _loading = true;

  @state() private _error?: string;

  @state() private _submitting = false;

  protected firstUpdated() {
    this._loadAreas();
  }

  private _reloadMapping = async () => {
    await this._loadAreas(true);
    await this.updateComplete;
  };

  private async _loadAreas(reload = false) {
    if (!this.params.entityId) return;
    if (!reload) this._loading = true;
    this._error = undefined;

    try {
      const entry: ExtEntityRegistryEntry =
        await getExtendedEntityRegistryEntry(
          this.hass.callWS,
          this.params.entityId
        );

      const areaMapping = entry?.options?.vacuum?.area_mapping || {};
      this._areaMapping = areaMapping;
      this._selectedAreaIds = this._selectedAreaIds.filter(
        (id) => id in areaMapping
      );
      if (this._editingArea && !(this._editingArea in areaMapping)) {
        this._editingArea = undefined;
      }
      const mappedAreaIds = new Set(Object.keys(areaMapping));
      const mappedAreas = Object.values(this.hass.areas).filter((area) =>
        mappedAreaIds.has(area.area_id)
      );
      this._mappedHierarchy = getAreasFloorHierarchy(
        Object.values(this.hass.floors),
        mappedAreas
      );
    } catch (err: any) {
      if (reload) throw err;
      this._error = err.message || "Failed to load areas";
    } finally {
      this._loading = false;
    }
  }

  private _toggleArea(ev: Event) {
    const areaId = (ev.currentTarget as HTMLElement).dataset.areaId!;
    const index = this._selectedAreaIds.indexOf(areaId);
    if (index >= 0) {
      this._selectedAreaIds = this._selectedAreaIds.filter(
        (id) => id !== areaId
      );
    } else {
      this._selectedAreaIds = [...this._selectedAreaIds, areaId];
    }
  }

  private get _supportsAreaCleaning() {
    const entity = this.hass.states[this.params.entityId];
    return !!entity && supportsFeature(entity, VacuumEntityFeature.CLEAN_AREA);
  }

  private async _startCleaning() {
    if (
      !this._supportsAreaCleaning ||
      this._savingRoomSettings ||
      this._selectedAreaIds.length === 0
    ) {
      return;
    }
    this._submitting = true;

    try {
      await this.hass.callService("vacuum", "clean_area", {
        entity_id: this.params.entityId,
        cleaning_area_id: this._selectedAreaIds,
      });
      this._selectedAreaIds = [];
      fireEvent(this, "close-child-view");
    } catch (err: any) {
      this._error = err.message || "Failed to start cleaning";
    } finally {
      this._submitting = false;
    }
  }

  private _openSegmentMapping() {
    showVacuumSegmentMappingView(
      this,
      this.hass.localize,
      this.params.entityId
    );
  }

  private _getMappedSections(): MappedSection[] {
    if (!this._mappedHierarchy) return [];
    const sections: MappedSection[] = this._mappedHierarchy.floors
      .filter((floor) => floor.areas.length > 0)
      .map((floor) => ({ floorId: floor.id, areaIds: floor.areas }));
    if (this._mappedHierarchy.areas.length > 0) {
      sections.push({ floorId: null, areaIds: this._mappedHierarchy.areas });
    }
    return sections;
  }

  private _renderSection(section: MappedSection, showLabel: boolean) {
    const floor = section.floorId ? this.hass.floors[section.floorId] : null;
    const label = showLabel
      ? floor
        ? computeFloorName(floor)
        : this.hass.localize("ui.dialogs.more_info_control.vacuum.other_areas")
      : null;

    return html`
      <div class="section">
        ${
          label
            ? html`<div class="section-header">
                ${
                  floor
                    ? html`<ha-floor-icon .floor=${floor}></ha-floor-icon>`
                    : nothing
                }
                <span class="section-name">${label}</span>
              </div>`
            : nothing
        }
        <div class="area-grid">
          ${section.areaIds.map((areaId) => this._renderAreaCard(areaId))}
        </div>
      </div>
    `;
  }

  private async _editArea(ev: Event) {
    const { areaId } = (ev.currentTarget as HTMLElement).dataset;
    this._editingArea = areaId === this._editingArea ? undefined : areaId;
    if (this._editingArea) {
      await this.updateComplete;
      this._roomSettings?.focus();
    }
  }

  private _renderAreaCard(areaId: string) {
    const area: AreaRegistryEntry | undefined = this.hass.areas[areaId];
    if (!area) return nothing;

    const selectionIndex = this._selectedAreaIds.indexOf(areaId);
    const isSelected = selectionIndex >= 0;

    const card = html`
      <div
        class="area-card ${this._supportsAreaCleaning ? "selectable" : ""} ${isSelected ? "selected" : ""}"
        data-area-id=${areaId}
        @click=${this._supportsAreaCleaning ? this._toggleArea : nothing}
      >
        ${
          isSelected
            ? html`<span class="badge">${selectionIndex + 1}</span>`
            : nothing
        }
        <div class="area-icon">
          ${
            area.icon
              ? html`<ha-icon .icon=${area.icon}></ha-icon>`
              : html`<ha-svg-icon .path=${mdiTextureBox}></ha-svg-icon>`
          }
        </div>
        <div class="area-name">${computeAreaName(area)}</div>
      </div>
    `;
    const entity = this.hass.states[this.params.entityId];
    if (
      !entity ||
      !this.hass.user?.is_admin ||
      !supportsFeature(entity, VacuumEntityFeature.ROOM_SETTINGS)
    ) {
      return card;
    }
    return html`<div class="area-settings">
      ${card}
      <ha-button
        appearance="plain"
        .disabled=${this._savingRoomSettings}
        .ariaLabel=${this.hass.localize("ui.dialogs.more_info_control.vacuum.room_settings.edit", { area: computeAreaName(area) })}
        data-area-id=${areaId}
        .ariaPressed=${String(this._editingArea === areaId)}
        @click=${this._editArea}
      >
        ${this.hass.localize("ui.dialogs.more_info_control.vacuum.room_settings.settings")}
      </ha-button>
    </div>`;
  }

  protected render() {
    if (this._loading) {
      return html`
        <div class="center">
          <ha-spinner></ha-spinner>
        </div>
      `;
    }

    if (this._error) {
      return html`
        <div class="content">
          <ha-alert alert-type="error">${this._error}</ha-alert>
        </div>
      `;
    }

    const sections = this._getMappedSections();

    if (sections.length === 0) {
      return html`
        <div class="content empty-content">
          <div class="empty">
            <ha-svg-icon .path=${mdiTextureBox}></ha-svg-icon>
            <p class="empty-title">
              ${this.hass.localize(
                "ui.dialogs.more_info_control.vacuum.no_areas_header"
              )}
            </p>
            <p>
              ${this.hass.localize(
                this.hass.user?.is_admin
                  ? this._supportsAreaCleaning
                    ? "ui.dialogs.more_info_control.vacuum.no_areas_text"
                    : "ui.dialogs.more_info_control.vacuum.room_settings.no_areas"
                  : "ui.dialogs.more_info_control.vacuum.no_areas_text_non_admin"
              )}
            </p>
            ${
              this.hass.user?.is_admin
                ? html`
                    <ha-button
                      appearance="plain"
                      size="s"
                      @click=${this._openSegmentMapping}
                    >
                      <ha-svg-icon
                        slot="start"
                        .path=${mdiCogOutline}
                      ></ha-svg-icon>
                      ${this.hass.localize(
                        "ui.dialogs.more_info_control.vacuum.configure"
                      )}
                    </ha-button>
                  `
                : nothing
            }
          </div>
        </div>
      `;
    }

    const showFloorLabels = sections.length > 1;

    return html`
      <div class="content">
        ${sections.map((section) =>
          this._renderSection(section, showFloorLabels)
        )}
        ${
          this._editingArea
            ? html`<ha-vacuum-room-settings
                tabindex="-1"
                role="region"
                aria-label=${this.hass.localize(
                  "ui.dialogs.more_info_control.vacuum.room_settings.edit",
                  {
                    area: this.hass.areas[this._editingArea]
                      ? computeAreaName(this.hass.areas[this._editingArea])
                      : this._editingArea,
                  }
                )}
                .callWS=${this.hass.callWS}
                .localize=${this.hass.localize}
                .entityId=${this.params.entityId}
                .areaId=${this._editingArea}
                .segmentIds=${this._areaMapping[this._editingArea]}
                .reloadMapping=${this._reloadMapping}
              ></ha-vacuum-room-settings>`
            : nothing
        }
        ${
          this._supportsAreaCleaning
            ? html`<p class="hint">
                ${this.hass.localize(
                  "ui.dialogs.more_info_control.vacuum.clean_areas_order_hint"
                )}
              </p>`
            : nothing
        }
      </div>

      ${
        this._supportsAreaCleaning
          ? html`<div class="footer">
              <ha-button
                @click=${this._startCleaning}
                .disabled=${this._savingRoomSettings || this._selectedAreaIds.length === 0 || this._submitting}
              >
                ${this.hass.localize(
                  "ui.dialogs.more_info_control.vacuum.start_cleaning_areas"
                )}
                ${
                  this._selectedAreaIds.length > 0
                    ? ` (${this._selectedAreaIds.length})`
                    : nothing
                }
              </ha-button>
            </div>`
          : nothing
      }
    `;
  }

  static styles: CSSResultGroup = css`
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
    }

    .center {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: var(--ha-space-8);
    }

    .content {
      flex: 1;
      overflow-y: auto;
      padding: var(--ha-space-4);
      display: flex;
      flex-direction: column;
      gap: var(--ha-space-4);
    }

    .empty-content {
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .empty {
      --mdc-icon-size: 48px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      color: var(--secondary-text-color);
      padding: var(--ha-space-8) var(--ha-space-4);
      max-width: 420px;
    }

    .empty ha-button {
      --mdc-icon-size: 18px;
    }

    .empty .empty-title {
      font-size: var(--ha-font-size-l);
      font-weight: var(--ha-font-weight-medium);
      color: var(--primary-text-color);
      margin: var(--ha-space-3) 0 var(--ha-space-2);
    }

    .empty p {
      margin: 0 0 var(--ha-space-4);
    }

    .section-header {
      display: flex;
      align-items: center;
      gap: var(--ha-space-2);
      margin-bottom: var(--ha-space-2);
      color: var(--secondary-text-color);
      --mdc-icon-size: 20px;
    }

    .section-name {
      font-size: var(--ha-font-size-m);
      font-weight: var(--ha-font-weight-medium);
    }

    .area-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
      gap: var(--ha-space-3);
    }

    .area-card {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--ha-space-2);
      padding: 12px;
      border-radius: var(--ha-card-border-radius, var(--ha-border-radius-lg));
      background: var(--card-background-color, #fff);
      border: 1px solid var(--divider-color);
      user-select: none;
      -webkit-tap-highlight-color: transparent;
      overflow: hidden;
      min-height: 80px;
      color: var(--primary-text-color);
    }

    .area-card::before {
      content: "";
      display: block;
      inset: 0;
      position: absolute;
      background-color: transparent;
      pointer-events: none;
      opacity: 0.2;
      transition:
        background-color 180ms ease-in-out,
        opacity 180ms ease-in-out;
    }

    .area-card.selectable {
      cursor: pointer;
    }

    .area-card.selectable:hover::before {
      background-color: var(--divider-color);
    }

    .area-card.selected::before {
      background-color: var(--primary-color);
    }

    .area-card .badge {
      position: absolute;
      top: 6px;
      inset-inline-end: 6px;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background-color: var(--primary-color);
      color: var(--text-primary-color);
      font-size: var(--ha-font-size-xs);
      font-weight: var(--ha-font-weight-medium);
      z-index: 1;
    }

    .area-icon {
      --mdc-icon-size: 28px;
      color: var(--secondary-text-color);
    }

    .area-card.selected .area-icon {
      color: var(--primary-color);
    }

    .area-name {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: var(--ha-space-8);
      font-size: var(--ha-font-size-m);
      font-weight: var(--ha-font-weight-normal);
      text-align: center;
      line-height: var(--ha-line-height-condensed);
      word-break: break-word;
    }

    .hint {
      margin: 0;
      text-align: center;
      font-size: var(--ha-font-size-s);
      color: var(--secondary-text-color);
    }

    .footer {
      display: flex;
      justify-content: flex-end;
      padding: var(--ha-space-4);
      border-top: 1px solid var(--divider-color);
      background: var(
        --ha-dialog-surface-background,
        var(--mdc-theme-surface, #fff)
      );
      position: sticky;
      bottom: 0;
      z-index: 10;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-more-info-view-vacuum-clean-areas": HaMoreInfoViewVacuumCleanAreas;
  }
}
