import { expect, test } from "bun:test";
import { catalogueRefreshCommandOptions } from "./command.ts";

test("refresh --if-stale maps to a non-forced authority refresh", () => {
  expect(catalogueRefreshCommandOptions(["refresh", "--if-stale"])).toEqual({ force: false });
  expect(catalogueRefreshCommandOptions(["refresh"])).toEqual({ force: true });
});
