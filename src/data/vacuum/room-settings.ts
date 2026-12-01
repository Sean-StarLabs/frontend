import type { HomeAssistant } from "../../types";

export type RoomSettingScope = "saved" | "runtime";
export type RoomSettingValue = string | number;

export interface RoomSetting {
  value: RoomSettingValue | null;
  writable: boolean;
  options?: {
    value: RoomSettingValue;
    label: string;
    translation_key?: string;
  }[];
  minimum?: number;
  maximum?: number;
  unit?: string;
}

export interface RoomSettings {
  name: string;
  revision: string;
  settings: Record<string, RoomSetting>;
}

export const getRoomSettings = (
  callWS: HomeAssistant["callWS"],
  entityId: string,
  scope: RoomSettingScope
) =>
  callWS<Record<string, RoomSettings>>({
    type: "vacuum/get_room_settings",
    entity_id: entityId,
    scope,
  });

const saving = new Set<string>();
const changes = new EventTarget();

export const isSavingRoomSettings = (entityId: string) => saving.has(entityId);

export const observeRoomSettingsWrites = (callback: EventListener) => {
  changes.addEventListener("change", callback);
  return () => changes.removeEventListener("change", callback);
};

export const setRoomSettings = async (
  callWS: HomeAssistant["callWS"],
  entityId: string,
  areaId: string,
  segmentId: string,
  scope: RoomSettingScope,
  revision: string,
  settings: Record<string, RoomSettingValue>
) => {
  saving.add(entityId);
  changes.dispatchEvent(new Event("change"));
  try {
    return await callWS<RoomSettings>({
      type: "vacuum/set_room_settings",
      entity_id: entityId,
      area_id: areaId,
      segment_id: segmentId,
      scope,
      revision,
      settings,
    });
  } finally {
    saving.delete(entityId);
    changes.dispatchEvent(new Event("change"));
  }
};
