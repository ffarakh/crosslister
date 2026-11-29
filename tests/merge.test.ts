import { describe, expect, it } from "vitest";
import { mergeAiDraft } from "@/lib/listing/merge";
import { emptyDraft } from "@/lib/listing/types";

function base() {
  const d = emptyDraft();
  d.photos = [{ id: "p1", path: "u/l/p1.jpg" }];
  d.shared.photoIds = ["p1"];
  d.shared.attributes = { Colour: "" };
  return d;
}

describe("merging an AI draft with edits made while it ran", () => {
  it("takes the AI's values for fields the seller didn't touch", () => {
    const before = base();
    const fromAi = structuredClone(before);
    fromAi.shared.title = "AI title";
    fromAi.shared.attributes = { Colour: "Black", Model: "X1" };
    fromAi.ai.provenance = { title: "ai_visible", "attr:Colour": "ai_visible", "attr:Model": "ai_label" };
    fromAi.ai.generatedAt = "now";
    const out = mergeAiDraft(before, structuredClone(before), fromAi);
    expect(out.shared.title).toBe("AI title");
    expect(out.shared.attributes).toEqual({ Colour: "Black", Model: "X1" });
    expect(out.ai.generatedAt).toBe("now");
  });

  it("keeps what the seller typed during the run, and their photos and price", () => {
    const before = base();
    const now = structuredClone(before);
    now.shared.title = "My own title";
    now.shared.attributes.Colour = "Navy";
    now.shared.pricePence = 1999;
    now.photos.push({ id: "p2", path: "u/l/p2.jpg" });
    now.shared.photoIds.push("p2");
    now.ai.provenance = { title: "user", "attr:Colour": "user" };
    const fromAi = structuredClone(before);
    fromAi.shared.title = "AI title";
    fromAi.shared.description = "AI description";
    fromAi.shared.attributes = { Colour: "Black" };
    fromAi.ai.provenance = { title: "ai_visible", description: "ai_visible", "attr:Colour": "ai_visible" };
    const out = mergeAiDraft(before, now, fromAi);
    expect(out.shared.title).toBe("My own title");
    expect(out.ai.provenance.title).toBe("user");
    expect(out.shared.description).toBe("AI description");
    expect(out.shared.attributes.Colour).toBe("Navy");
    expect(out.ai.provenance["attr:Colour"]).toBe("user");
    expect(out.shared.pricePence).toBe(1999);
    expect(out.shared.photoIds).toEqual(["p1", "p2"]);
  });

  it("doesn't bring back a specific the seller deleted during the run", () => {
    const before = base();
    const now = structuredClone(before);
    delete now.shared.attributes.Colour;
    const fromAi = structuredClone(before);
    fromAi.shared.attributes = { Colour: "Black" };
    const out = mergeAiDraft(before, now, fromAi);
    expect("Colour" in out.shared.attributes).toBe(false);
  });
});
