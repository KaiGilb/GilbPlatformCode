import { describe, expect, it } from "vitest";
import * as unit from "./index";

describe("the unit's exports", () => {
  it("are exactly this list", () => {
    expect(Object.keys(unit).sort()).toEqual(["FILE_RESOURCE_URL", "downloadFileOutcome", "downloadFileToDisk", "fileFetchMessage", "gilbPlatformFileViewHost"]);
  });
});
