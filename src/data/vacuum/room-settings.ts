import type { HomeAssistant } from "../../types";

export type RoomSettingValue = string | number;

export interface RoomSetting {
  value: RoomSettingValue | null;
  writable: boolean;
  options?: {
    value: RoomSettingValue;
    label: string;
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
  registryEntryId: string
) =>
  callWS<Record<string, RoomSettings>>({
    type: "vacuum/get_room_settings",
    entity_id: entityId,
    registry_entry_id: registryEntryId,
  });

export const setRoomSettings = (
  callWS: HomeAssistant["callWS"],
  entityId: string,
  registryEntryId: string,
  areaId: string,
  segmentId: string,
  revision: string,
  settings: Record<string, RoomSettingValue>
) =>
  callWS<RoomSettings>({
    type: "vacuum/set_room_settings",
    entity_id: entityId,
    registry_entry_id: registryEntryId,
    area_id: areaId,
    segment_id: segmentId,
    revision,
    settings,
  });
