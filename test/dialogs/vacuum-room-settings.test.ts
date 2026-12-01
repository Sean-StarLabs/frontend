import { afterEach, expect, it, vi } from "vitest";
import type { HaInput } from "../../src/components/input/ha-input";
import "../../src/dialogs/more-info/components/vacuum/ha-vacuum-room-settings";
import type { HomeAssistant } from "../../src/types";

vi.mock("../../src/components/input/ha-input", () => ({}));
afterEach(() => document.body.replaceChildren());

it("rejects inexact integers and saves the confirmed value", async () => {
  const profile = (value: number, revision: string) => ({
    name: "Kitchen",
    revision,
    settings: { passes: { value, writable: true, minimum: 1 } },
  });
  const callWS = vi
    .fn()
    .mockResolvedValueOnce({ kitchen: profile(1, "old") })
    .mockResolvedValueOnce(profile(2, "new"));
  const editor = Object.assign(
    document.createElement("ha-vacuum-room-settings"),
    {
      hass: {
        callWS,
        localize: (key: string) => key,
      } as unknown as HomeAssistant,
      entityId: "vacuum.robot",
      registryEntryId: "entry",
      areaId: "area",
      segmentIds: ["kitchen"],
    }
  );
  document.body.append(editor);
  const input = () => editor.shadowRoot!.querySelector<HaInput>("ha-input");
  await vi.waitFor(() => expect(input()?.value).toBe("1"));

  for (const value of ["0.99999999999999999", "9007199254740993", "0"]) {
    input()!.value = value;
    input()!.dispatchEvent(new Event("change"));
    expect(input()!.value).toBe("1");
  }
  await editor.updateComplete;
  expect(callWS).toHaveBeenCalledTimes(1);
  expect(editor.shadowRoot!.textContent).toContain("invalid_value");

  input()!.value = "2";
  input()!.dispatchEvent(new Event("change"));
  await vi.waitFor(() => expect(input()?.value).toBe("2"));
  expect(callWS).toHaveBeenLastCalledWith({
    type: "vacuum/set_room_settings",
    entity_id: "vacuum.robot",
    registry_entry_id: "entry",
    area_id: "area",
    segment_id: "kitchen",
    revision: "old",
    settings: { passes: 2 },
  });
});
