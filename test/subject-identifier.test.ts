import { describe, expect, test } from "bun:test";
import { manifest } from "../manifest.ts";

describe("personal_data subject_identifier", () => {
  test("every contact entry names what its subject column holds: an email address", () => {
    const entries = ((manifest as { personal_data?: Array<Record<string, unknown>> }).personal_data ?? []).filter((e) => e["subject_kind"] === "contact");
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e["subject_identifier"]).toBe("email");
      expect(String(e["subject_column"])).toMatch(/email/);
    }
  });
  test("a table with no personal data carries no subject_identifier", () => {
    const none = ((manifest as { personal_data?: Array<Record<string, unknown>> }).personal_data ?? []).filter((e) => e["no_personal_data"] === true);
    for (const e of none) expect(e["subject_identifier"]).toBeUndefined();
  });
});
