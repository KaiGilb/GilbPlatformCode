import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { ZOOM_STEPS, useImageZoom } from "./useImageZoom";

describe("useImageZoom", () => {
  it("the steps are 0.25 up to 4, with 1.5 among them", () => {
    expect(ZOOM_STEPS).toEqual([0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]);
  });

  it("starts at fit: scale null, 100 percent", () => {
    const { result } = renderHook(() => useImageZoom());
    expect(result.current.scale).toBeNull();
    expect(result.current.percent).toBe(100);
  });

  it("stepZoom(1) from fit scale 1 goes to 1.5", () => {
    const { result } = renderHook(() => useImageZoom());
    act(() => result.current.setFitScale(1));
    act(() => result.current.stepZoom(1));
    expect(result.current.scale).toBe(1.5);
    expect(result.current.percent).toBe(150);
  });

  it("stepZoom(-1) from 0.25 stays at 0.25 (no smaller step)", () => {
    const { result } = renderHook(() => useImageZoom());
    act(() => result.current.setScale(0.25));
    act(() => result.current.stepZoom(-1));
    expect(result.current.scale).toBe(0.25);
  });

  it("stepZoom(1) from 4 stays at 4", () => {
    const { result } = renderHook(() => useImageZoom());
    act(() => result.current.setScale(4));
    act(() => result.current.stepZoom(1));
    expect(result.current.scale).toBe(4);
  });

  it("steps start from what the person sees: fit shown at 0.6 steps up to 0.75 and down to 0.5", () => {
    const up = renderHook(() => useImageZoom());
    act(() => up.result.current.setFitScale(0.6));
    act(() => up.result.current.stepZoom(1));
    expect(up.result.current.scale).toBe(0.75);
    const down = renderHook(() => useImageZoom());
    act(() => down.result.current.setFitScale(0.6));
    act(() => down.result.current.stepZoom(-1));
    expect(down.result.current.scale).toBe(0.5);
  });

  it("percent rounds", () => {
    const { result } = renderHook(() => useImageZoom());
    act(() => result.current.setFitScale(0.3333));
    expect(result.current.percent).toBe(33);
    act(() => result.current.setFitScale(0.666));
    expect(result.current.percent).toBe(67);
  });

  it("an own scale beats the fit scale", () => {
    const { result } = renderHook(() => useImageZoom());
    act(() => result.current.setFitScale(0.3));
    act(() => result.current.setScale(2));
    expect(result.current.percent).toBe(200);
  });
});
