import { ContextProvider } from "@lit/context";
import { afterEach, expect, it, vi } from "vitest";
import type { HaButton } from "../../src/components/ha-button";
import type { HaInput } from "../../src/components/input/ha-input";
import {
  apiContext,
  internationalizationContext,
} from "../../src/data/context";
import { VacuumEntityFeature } from "../../src/data/vacuum";
import "../../src/dialogs/more-info/components/vacuum/ha-more-info-view-vacuum-clean-areas";
import type { HomeAssistant } from "../../src/types";

vi.mock("../../src/components/ha-button", () => ({}));
vi.mock("../../src/components/ha-select", () => ({}));
vi.mock("../../src/components/input/ha-input", () => ({}));
afterEach(() => document.body.replaceChildren());

it("uses confirmed room settings and refreshes stale mappings", async () => {
  const profile = (value: number, revision: string) => ({
    name: "Kitchen",
    revision,
    settings: { passes: { value, writable: true, minimum: 1 } },
  });
  let confirm!: (value: ReturnType<typeof profile>) => void;
  const pending = new Promise<ReturnType<typeof profile>>((resolve) => {
    confirm = resolve;
  });
  let segment = "old";
  const callWS = vi.fn(async ({ type }) => {
    if (type === "config/entity_registry/get") {
      return {
        id: "entry",
        options: { vacuum: { area_mapping: { kitchen: [segment] } } },
      };
    }
    if (type === "vacuum/get_room_settings") {
      return { [segment]: profile(1, "original") };
    }
    if (segment === "replacement") throw Error();
    return pending;
  });
  const view = document.createElement("ha-more-info-view-vacuum-clean-areas");
  const callService = vi.fn();
  view.hass = {
    callWS,
    callService,
    localize: (key: string) => key,
    floors: {},
    user: { is_admin: true },
    areas: { kitchen: { area_id: "kitchen", name: "Kitchen" } },
    states: {
      "vacuum.robot": {
        attributes: {
          supported_features:
            VacuumEntityFeature.CLEAN_AREA + VacuumEntityFeature.ROOM_SETTINGS,
        },
      },
    },
  } as unknown as HomeAssistant;
  view.params = { entityId: "vacuum.robot" };
  new ContextProvider(view, { context: apiContext, initialValue: view.hass });
  new ContextProvider(view, {
    context: internationalizationContext,
    initialValue: view.hass,
  });
  document.body.append(view);

  const root = view.shadowRoot!;
  const options = () =>
    root.querySelector<HaButton>("ha-button[data-area-id=kitchen]");
  await vi.waitFor(() => expect(options()).not.toBeNull());
  root.querySelector<HTMLElement>(".area-card")!.click();
  options()!.click();
  const editor = () =>
    root.querySelector("ha-vacuum-room-settings")?.shadowRoot;
  const input = () => editor()?.querySelector<HaInput>("ha-input");
  const edit = (value: string) => {
    input()!.value = value;
    input()!.dispatchEvent(new Event("change"));
  };
  await vi.waitFor(() => expect(input()?.value).toBe("1"));
  edit("0.99999999999999999");
  expect(callWS).toHaveBeenCalledTimes(2);

  edit("2");
  const start = root.querySelector<HaButton>(".footer ha-button")!;
  start.click();
  expect(callService).not.toHaveBeenCalled();
  await view.updateComplete;
  expect(start.disabled).toBe(true);
  confirm(profile(3, "confirmed"));
  await vi.waitFor(() => expect(input()?.value).toBe("3"));
  expect(start.disabled).toBe(false);

  segment = "replacement";
  edit("4");
  expect(callWS).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: "vacuum/set_room_settings",
      revision: "confirmed",
    })
  );
  await vi.waitFor(() =>
    expect(editor()?.querySelector("ha-button")).toBeTruthy()
  );
  editor()!.querySelector<HaButton>("ha-button")!.click();
  await vi.waitFor(() => expect(editor()).toBeUndefined());
  await vi.waitFor(() => expect(options()).not.toBeNull());
  options()!.click();
  await vi.waitFor(() => expect(input()?.dataset.segment).toBe("replacement"));
});
