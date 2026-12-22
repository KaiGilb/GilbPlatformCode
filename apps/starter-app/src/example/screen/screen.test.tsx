// Everything here is stated in the /** */ comment above PlantScreen in index.tsx; the tests reach the screen only through it.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PlantScreen } from ".";

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
async function add(name: string, pot: string) {
  const user = userEvent.setup();
  await user.clear(field("Name"));
  await user.clear(field("Pot size (cm)"));
  if (name) await user.type(field("Name"), name);
  if (pot) await user.type(field("Pot size (cm)"), pot);
  await user.click(screen.getByRole("button", { name: "Add plant" }));
}
const attrs = (els: HTMLElement[], a: string, b: string) => els.map((e) => [e.getAttribute(a), e.getAttribute(b)]);
const items = () => attrs(screen.queryAllByTestId("plant-item"), "data-name", "data-pot-cm");
const alerts = () => attrs(screen.queryAllByRole("alert"), "data-code", "data-field");

describe("PlantScreen", () => {
  it("shows plant-empty and no plant-list or largest-plant with no plants", () => {
    render(<PlantScreen />);
    expect(screen.getByTestId("plant-empty")).toBeTruthy();
    expect(screen.queryByTestId("plant-list")).toBeNull();
    expect(screen.queryByTestId("largest-plant")).toBeNull();
  });

  it("adds a plant, empties both fields and swaps plant-empty for plant-list", async () => {
    render(<PlantScreen />);
    await add("Fern", "12");
    expect(items()).toEqual([["Fern", "12"]]);
    expect(screen.queryByTestId("plant-empty")).toBeNull();
    expect(screen.getByTestId("plant-list")).toBeTruthy();
    expect([field("Name").value, field("Pot size (cm)").value]).toEqual(["", ""]);
  });

  it("lists plants in the order added; largest-plant names the first of the biggest pots", async () => {
    render(<PlantScreen />);
    const plants = [["Cactus", "8"], ["Fern", "12"], ["Ivy", "12"]];
    for (const [name, pot] of plants) await add(name, pot);
    expect(items()).toEqual(plants);
    screen.getAllByTestId("plant-item").forEach((item, i) => {
      expect(plants.map(([name]) => name).filter((name) => item.textContent?.includes(name))).toEqual([plants[i][0]]);
      expect(item.textContent).toContain(plants[i][1]);
    });
    expect(screen.getByTestId("largest-plant").getAttribute("data-name")).toBe("Fern");
    expect(screen.getByTestId("largest-plant").textContent).toContain("Fern");
  });

  it("shows one alert for each problem in problem order, and keeps the list and the fields", async () => {
    render(<PlantScreen />);
    await add("", "");
    expect(alerts()).toEqual([["required", "name"], ["required", "potCm"]]);
    await add("Fern", "abc");
    expect(alerts()).toEqual([["not-a-number", "potCm"]]);
    expect([field("Name").value, field("Pot size (cm)").value]).toEqual(["Fern", "abc"]);
    expect(items()).toEqual([]);
  });

  it("replaces the alerts at each click and leaves none after a plant is added", async () => {
    render(<PlantScreen />);
    await add("Fern", "4");
    expect(alerts()).toEqual([["too-small", "potCm"]]);
    await add("Fern", "5");
    expect(alerts()).toEqual([]);
  });
});
