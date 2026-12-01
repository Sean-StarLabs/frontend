import { afterEach, expect, it, vi } from "vitest";
import type { HaSelect } from "../../src/components/ha-select";
import type { HaInput } from "../../src/components/input/ha-input";
import "../../src/dialogs/more-info/components/vacuum/ha-more-info-view-vacuum-clean-areas";
import { VacuumEntityFeature } from "../../src/data/vacuum";
import type { HomeAssistant } from "../../src/types";

vi.mock("../../src/components/ha-button", () => ({}));
vi.mock("../../src/components/ha-select", () => ({}));
vi.mock("../../src/components/input/ha-input", () => ({}));
afterEach(() => document.body.replaceChildren());

it.each(["success", "failure", "stale readback"])(
  "handles a room setting save: %s",
  async (result) => {
    const profile = (value: number, revision: string) => ({
      name: "Kitchen",
      revision,
      settings: {
        passes: { value, writable: true, options: [{ value: 2, label: "2" }] },
      },
    });
    let edited = profile(1, "old");
    let staleReads = result === "stale readback" ? 2 : 0;
    let mappingReads = 0;
    const callWS = vi.fn(async ({ type, scope }) => {
      if (type === "config/entity_registry/get") {
        if (++mappingReads === 2 && result === "failure") {
          throw Error("Mapping unavailable");
        }
        return {
          options: { vacuum: { area_mapping: { kitchen: ["a", "b"] } } },
        };
      }
      if (type === "vacuum/set_room_settings") {
        if (result === "failure") throw Error("Save failed");
        edited = profile(2, "new");
        return edited;
      }
      if (scope === "runtime") {
        if (result === "success") return new Promise(vi.fn());
        throw Error("Runtime unavailable");
      }
      const old = profile(1, "old");
      if (edited.revision === "new" && staleReads > 0) {
        return --staleReads ? { a: old, b: old } : { a: old };
      }
      return { a: old, b: edited };
    });
    const view = document.createElement("ha-more-info-view-vacuum-clean-areas");
    view.params = { entityId: "vacuum.robot" };
    view.hass = {
      callWS,
      localize: (key: string) => key,
      user: { is_admin: true },
      floors: {},
      areas: {
        kitchen: { area_id: "kitchen", name: "Kitchen", floor_id: null },
      },
      states: {
        "vacuum.robot": {
          attributes: { supported_features: VacuumEntityFeature.ROOM_SETTINGS },
        },
      },
    } as unknown as HomeAssistant;
    document.body.append(view);
    const root = view.shadowRoot!;
    await vi.waitFor(() => {
      const edit = root.querySelector<HTMLElement>(
        "ha-button[data-area-id=kitchen]"
      );
      expect(edit).not.toBeNull();
      expect(root.querySelector(".footer, .hint, .selectable")).toBeNull();
      edit!.click();
    });
    const editor = root.querySelector("ha-vacuum-room-settings")!.shadowRoot!;
    const control = () =>
      editor.querySelector<HaSelect>("ha-select[data-segment-id=b]");
    await vi.waitFor(() => expect(control()).toBeTruthy());
    control()!.dispatchEvent(
      new CustomEvent("selected", { detail: { value: "2" } })
    );
    await vi.waitFor(() => {
      expect(control()?.value).toBe(result === "failure" ? "1" : "2");
      expect(control()?.disabled).toBe(result !== "success");
      if (result !== "success") {
        expect(
          Array.from(
            editor.querySelectorAll("ha-alert"),
            (alert) => alert.textContent
          ).join(" ")
        ).toContain(result === "failure" ? "Save failed" : "refresh_failed");
      }
    });
    expect(
      callWS.mock.calls
        .map(([msg]) => msg)
        .filter(({ type }) => type === "vacuum/set_room_settings")
    ).toEqual([
      {
        type: "vacuum/set_room_settings",
        entity_id: "vacuum.robot",
        area_id: "kitchen",
        segment_id: "b",
        scope: "saved",
        revision: "old",
        settings: { passes: 2 },
      },
    ]);
    if (result !== "success") {
      const reload = editor.querySelector<HTMLElement>(
        "ha-button:not([data-scope])"
      )!;
      reload.click();
      if (result === "failure") {
        await vi.waitFor(() =>
          expect(
            Array.from(
              editor.querySelectorAll("ha-alert"),
              (alert) => alert.textContent
            ).join(" ")
          ).toContain("Mapping unavailable")
        );
        expect(control()?.disabled).toBe(true);
        reload.click();
      } else {
        await vi.waitFor(() => expect(staleReads).toBe(0));
        expect(control()?.value).toBe("2");
        expect(control()?.disabled).toBe(true);
        await vi.waitFor(() =>
          expect(reload).toHaveProperty("disabled", false)
        );
        reload.click();
      }
      await vi.waitFor(() => expect(control()?.disabled).toBe(false));
    }
  }
);

it("recovers saved settings without releasing the current clean confirmation", async ({
  onTestFinished,
}) => {
  const profile = (value: number, revision: string) => ({
    name: "Kitchen",
    revision,
    settings: {
      passes: { value, writable: true, options: [{ value: 2, label: "2" }] },
    },
  });
  const old = profile(1, "old");
  const confirmed = profile(2, "confirmed");
  let finishRead!: (profiles: { a: typeof old }) => void;
  const pendingRead = new Promise<{ a: typeof old }>((resolve) => {
    finishRead = resolve;
  });
  let savedReads = 0;
  const callWS = vi.fn(async ({ type, scope }) => {
    if (type === "vacuum/set_room_settings") return confirmed;
    if (scope === "saved") {
      switch (++savedReads) {
        case 2:
          return pendingRead;
        case 3:
          return { a: profile(3, "current") };
      }
    }
    return { a: old };
  });
  const editor = document.createElement("ha-vacuum-room-settings");
  editor.callWS = callWS as unknown as HomeAssistant["callWS"];
  editor.entityId = "vacuum.robot";
  editor.areaId = "kitchen";
  editor.segmentIds = ["a"];
  editor.localize = (key) => key;
  editor.reloadMapping = vi.fn(async () => undefined);
  onTestFinished(() => editor.remove());
  document.body.append(editor);
  const root = editor.shadowRoot!;
  const select = (scope: string) =>
    root.querySelector<HaSelect>(`ha-select[data-scope=${scope}]`)!;
  const edit = (scope: string) =>
    select(scope).dispatchEvent(
      new CustomEvent("selected", { detail: { value: "2" } })
    );
  await vi.waitFor(() => expect(select("runtime")?.disabled).toBe(false));
  edit("saved");
  await vi.waitFor(() => {
    expect(savedReads).toBe(2);
    expect(select("runtime").disabled).toBe(false);
  });
  edit("runtime");
  await vi.waitFor(() => expect(select("runtime").value).toBe("2"));
  const reload = root.querySelector("ha-button:not([data-scope])");
  expect(reload).toHaveProperty("disabled", false);
  root.querySelector<HTMLElement>("ha-button[data-scope=saved]")!.click();
  await vi.waitFor(() => expect(select("saved").value).toBe("3"));
  finishRead({ a: old });
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  await editor.updateComplete;
  expect(select("saved").value).toBe("3");
  expect(select("runtime").value).toBe("2");
  expect(select("runtime").disabled).toBe(true);
});

it("preserves a numeric edit when current clean settings arrive", async () => {
  const saved = {
    a: {
      name: "Kitchen",
      revision: "old",
      settings: {
        water: { value: 10, writable: true, minimum: 0, maximum: 100 },
      },
    },
  };
  let finishRuntime!: (profiles: typeof saved) => void;
  const runtime = new Promise<typeof saved>((resolve) => {
    finishRuntime = resolve;
  });
  const editor = document.createElement("ha-vacuum-room-settings");
  editor.callWS = vi.fn(({ scope }) =>
    scope === "saved" ? Promise.resolve(saved) : runtime
  ) as unknown as HomeAssistant["callWS"];
  editor.entityId = "vacuum.robot";
  editor.areaId = "kitchen";
  editor.segmentIds = ["a"];
  editor.localize = (key) => key;
  document.body.append(editor);

  const input = () =>
    editor.shadowRoot!.querySelector<HaInput>("ha-input[data-scope=saved]");
  await vi.waitFor(() => expect(input()?.value).toBe("10"));
  input()!.value = "25";
  finishRuntime(saved);
  await vi.waitFor(() =>
    expect(
      editor.shadowRoot!.querySelector("ha-input[data-scope=runtime]")
    ).not.toBeNull()
  );
  expect(input()!.value).toBe("25");
});
